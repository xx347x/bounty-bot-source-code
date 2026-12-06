import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import * as schema from './schema.js';
import { forget, key, remember, TTL } from '../core/cache.js';
import { logger } from '../core/logger.js';
import { isDatabaseOutage } from '../core/outage.js';
/* ------------------------------------------------------ connection */
// A hung query must not hold a connection hostage during a voice join storm.
const STATEMENT_TIMEOUT_MS = 8_000;
/**
 * Pool settings for whatever DATABASE_URL points at.
 *
 * On 2026-10-18 bounty moved from Neon to Supabase, which differs in ways
 * that would each stop it connecting from PebbleHost:
 * - its direct address (db.<ref>.supabase.co) is IPv6 only; the Session
 *   pooler (<region>.pooler.supabase.com:5432) works from anywhere
 * - the Transaction pooler, port 6543 on the same host, drops session state,
 *   so it is moved to the session port with the same login
 * - the free plan's session pooler takes about 15 connections, not 20
 * - its certificates come from Supabase's own root, which Node doesn't know,
 *   so the connection is encrypted without checking that root (an sslmode in
 *   the URL would override this and fail, so it is dropped)
 * - the statement timeout is SET after connecting rather than sent as a
 *   startup parameter, which poolers may refuse
 */
export function connectionSettings(raw) {
    const plain = { connectionString: raw, max: Number(process.env.PG_POOL_MAX ?? 20), statement_timeout: STATEMENT_TIMEOUT_MS, supabase: false };
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        return plain;
    }
    if (!/\.supabase\.(co|com)$/i.test(url.hostname))
        return plain;
    const notes = [];
    if (/^db\.[^.]+\.supabase\.co$/i.test(url.hostname))
        notes.push('DATABASE_URL is Supabase\'s direct connection, which needs IPv6. If it fails to connect, use the "Session pooler" connection string from Supabase → Connect instead.');
    let changed = false;
    if (/\.pooler\.supabase\.com$/i.test(url.hostname) && url.port === '6543') {
        url.port = '5432';
        changed = true;
        notes.push('DATABASE_URL is Supabase\'s Transaction pooler (port 6543); using its Session pooler on port 5432 instead.');
    }
    for (const param of ['sslmode', 'ssl', 'uselibpqcompat', 'pgbouncer']) {
        if (url.searchParams.has(param)) {
            url.searchParams.delete(param);
            changed = true;
        }
    }
    return {
        connectionString: changed ? url.toString() : raw,
        max: Number(process.env.PG_POOL_MAX ?? 10),
        ssl: { rejectUnauthorized: false },
        supabase: true,
        notes,
    };
}
const { supabase: onSupabase, notes: connectionNotes = [], ...poolSettings } = connectionSettings(process.env.DATABASE_URL);
for (const note of connectionNotes)
    logger.warn(note);
/**
 * An address pg can't even read (cut short by a # in the password, which
 * .env treats as a comment, or a broken paste) throws "Invalid URL" on every
 * query, which isn't an outage and so stopped startup. Checked once with
 * pg's own parser; if it fails, the database counts as down until the
 * address is fixed and bounty restarted.
 */
const unusableUrl = (() => {
    try {
        new pg.Client({ connectionString: poolSettings.connectionString });
        return false;
    }
    catch {
        return true;
    }
})();
if (unusableUrl)
    logger.error('DATABASE_URL is not an address Postgres can read (often a # or / in the password, or a paste that was cut off). Running on default settings until it is fixed in bounty/.env and rival is restarted.');
const pool = new pg.Pool({
    ...poolSettings,
    idleTimeoutMillis: 30_000,
    // Awaited before the connection is handed out. A failed SET only costs
    // the timeout, never the connection.
    onConnect: onSupabase
        ? (client) => client.query(`SET statement_timeout = ${STATEMENT_TIMEOUT_MS}`).catch(() => undefined)
        : undefined,
});
pool.on('error', (err) => {
    if (isDatabaseOutage(err))
        noteOutage(err);
    else
        logger.error({ err }, 'postgres pool error');
});
/* ------------------------------------------------------ outage handling */
/**
 * After an outage error (a spent quota, a dropped connection) the pool answers
 * every query with DB_DOWN for a minute instead of asking the database again:
 * nothing gained by hammering it from every message, and on a metered plan it
 * only costs more. One log line every ten minutes says it is happening.
 */
const PAUSE_MS = 60_000;
let downUntil = 0;
let lastOutageLog = 0;
export const databaseDown = () => unusableUrl || Date.now() < downUntil;
function noteOutage(err) {
    downUntil = Date.now() + PAUSE_MS;
    if (Date.now() - lastOutageLog > 10 * 60_000) {
        lastOutageLog = Date.now();
        logger.warn({ code: err?.code, reason: String(err?.message ?? err).slice(0, 200) }, 'database unavailable; commands run on cached settings and defaults, retrying every minute');
    }
}
/** Answers a pool call with DB_DOWN, by callback or promise like pg does. */
function refuse(args) {
    const err = Object.assign(new Error('The database is unavailable right now.'), { code: 'DB_DOWN' });
    const callback = typeof args.at(-1) === 'function' ? args.at(-1) : null;
    if (callback) {
        queueMicrotask(() => callback(err));
        return undefined;
    }
    return Promise.reject(err);
}
const realQuery = pool.query.bind(pool);
pool.query = (...args) => {
    if (databaseDown())
        return refuse(args);
    const result = realQuery(...args);
    result?.catch?.((err) => { if (isDatabaseOutage(err)) noteOutage(err); });
    return result;
};
// Transactions take a client straight from the pool; with an unreadable
// address that would throw "Invalid URL" instead of an outage.
const realConnect = pool.connect.bind(pool);
pool.connect = (...args) => (unusableUrl ? refuse(args) : realConnect(...args));
/**
 * Asks the database for real (`select 1`, 8 seconds at most) whether it answers. The status channel uses this
 * before saying "Saved settings are back": the end of the one-minute pause above is not the database coming back,
 * and on 2026-11-30 that posted "back" and "unavailable" every half hour through one long Neon outage.
 */
export async function databaseAnswers() {
    if (unusableUrl)
        return false;
    const timer = new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('timeout exceeded when trying to connect'), { code: 'ETIMEDOUT' })), 8_000).unref?.());
    try {
        await Promise.race([realQuery('select 1'), timer]);
        return true;
    }
    catch (err) {
        if (isDatabaseOutage(err))
            noteOutage(err);
        return false;
    }
}
export const db = drizzle(pool, { schema });
/** The pool itself, for the one-off copy from the old database (mergeold.js), which needs plain SQL. */
export const rawPool = pool;
export { schema };
/**
 * The last config row seen for each server and user, so an outage keeps
 * their prefix and settings rather than dropping to the defaults. Bounded.
 */
const lastGood = new Map();
function keep(cacheKey, row) {
    if (row) {
        lastGood.delete(cacheKey);
        lastGood.set(cacheKey, row);
        if (lastGood.size > 5000)
            lastGood.delete(lastGood.keys().next().value);
    }
    return row;
}
/** What a brand-new server row holds (the column defaults in schema.js). */
const guildDefaults = (id) => ({
    id, prefix: ',', embedColor: '2B2D31', footerText: null, footerIconUrl: null, timestampStyle: 'relative',
    locale: 'en-GB', premiumUntil: null, showOnSite: true, aiChannelId: null, blacklisted: false, blacklistReason: null,
    disabledModules: [], commandOverrides: {}, fakePermissions: {}, statsCard: null, joinedAt: new Date(), updatedAt: new Date(),
});
const userDefaults = (id) => ({
    id, embedColor: null, lastfmUsername: null, lastfmSessionKey: null, bioSlug: null, timezone: null,
    blacklisted: false, blacklistReason: null, historyOptOut: false, ghostMode: false, mediaConsent: true,
    firstSeenAt: new Date(), lastSeenAt: new Date(),
});
/* -------------------------------------------- cached config accessors */
/** Guild config, memoised for 15 minutes. Every message dispatch hits this. */
export async function getGuildConfig(guildId) {
    try {
        return keep(`g:${guildId}`, await remember(key.guild(guildId), TTL.guildConfig, async () => {
            const [row] = await db.select().from(schema.guilds).where(eq(schema.guilds.id, guildId)).limit(1);
            if (row)
                return row;
            const [created] = await db.insert(schema.guilds)
                .values({ id: guildId })
                .onConflictDoUpdate({ target: schema.guilds.id, set: { updatedAt: new Date() } })
                .returning();
            return created;
        }));
    }
    catch (err) {
        // Database out: carry on with the last settings seen, or the defaults.
        if (!isDatabaseOutage(err))
            throw err;
        return lastGood.get(`g:${guildId}`) ?? guildDefaults(guildId);
    }
}
export async function getUserConfig(userId) {
    try {
        return keep(`u:${userId}`, await remember(key.user(userId), TTL.userConfig, async () => {
            const [row] = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
            if (row)
                return row;
            const [created] = await db.insert(schema.users)
                .values({ id: userId })
                .onConflictDoUpdate({ target: schema.users.id, set: { lastSeenAt: new Date() } })
                .returning();
            return created;
        }));
    }
    catch (err) {
        if (!isDatabaseOutage(err))
            throw err;
        return lastGood.get(`u:${userId}`) ?? userDefaults(userId);
    }
}
/** Custom `,alias add` table, shaped for the resolver. */
export async function getGuildAliases(guildId) {
    try {
        const rows = await remember(key.aliases(guildId), TTL.aliases, async () => db.select({ alias: schema.commandAliases.alias, target: schema.commandAliases.target })
            .from(schema.commandAliases)
            .where(eq(schema.commandAliases.guildId, guildId)));
        return new Map(rows.map((r) => [r.alias, r.target]));
    }
    catch (err) {
        // No aliases while the database is out; built-in names still work.
        if (!isDatabaseOutage(err))
            throw err;
        return new Map();
    }
}
export const invalidateGuild = (guildId) => forget(key.guild(guildId), key.aliases(guildId));
export const invalidateUser = (userId) => forget(key.user(userId));
/**
 * Applies any pending migrations at boot.
 *
 * Uses the SQL files in `drizzle/`, generated by `npm run db:generate`, rather
 * than drizzle-kit — which is a dev dependency and not present in production.
 * This means a fresh deploy creates its own tables with no manual step.
 */
export async function runMigrations() {
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    try {
        await migrate(db, { migrationsFolder: process.env.MIGRATIONS_DIR ?? './drizzle' });
    }
    catch (err) {
        // A database that is out must not keep bounty offline too: start
        // without it, and the migrations run on the next start once it is back.
        if (!isDatabaseOutage(err))
            throw err;
        const pgCode = String(err?.cause?.code ?? err?.code ?? '');
        if (pgCode === '28P01' || /password authentication failed/i.test(String(err?.cause?.message ?? err?.message ?? '')))
            logger.error('DATABASE_URL has the wrong password (Postgres said "password authentication failed"). Copy the current connection string from your database host (Neon: Dashboard → Connect) into DATABASE_URL, then restart. rival is starting without its database until then.');
        noteOutage(err);
        logger.warn({ code: err?.code }, 'database unavailable at startup; starting without it, migrations run on the next start');
        return;
    }
    logger.info('database schema up to date');
    if (onSupabase)
        await closeDataApi();
}
/**
 * Supabase serves every table in `public` over its REST API to anyone with
 * the project's anon key, unless row level security is on. bounty never uses
 * that API. Turning RLS on with no policies shuts the API out, and bounty
 * owns the tables, so its own queries are unaffected. Runs after every
 * migration, so new tables are covered too.
 */
async function closeDataApi() {
    try {
        await pool.query(`DO $$
DECLARE t regclass;
BEGIN
    FOR t IN SELECT c.oid::regclass FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
    LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    END LOOP;
END $$`);
    }
    catch (err) {
        logger.warn({ code: err?.code, reason: String(err?.message ?? err).slice(0, 200) }, 'could not turn on row level security for Supabase\'s API');
    }
}
export async function shutdownDb() {
    await pool.end().catch(() => undefined);
}
/**
 * Makes sure every server bounty is in has its row in `guilds`. Nearly every other table points at that row, so
 * without it saves for that server fail ("violates foreign key constraint …_guild_id_guilds_id_fk"). Rows were only
 * made when a server's settings were first read, which the cache can skip for a while: after the move to a new,
 * empty database (2026-11-30) servers whose settings were still cached had no row, and their invite counts,
 * activity and the rest were lost. Adds missing rows only; never changes one.
 */
export async function ensureGuildRows(ids) {
    const list = [...new Set(ids)].filter(Boolean);
    let added = 0;
    for (let i = 0; i < list.length; i += 500) {
        const rows = await db.insert(schema.guilds).values(list.slice(i, i + 500).map((id) => ({ id })))
            .onConflictDoNothing().returning({ id: schema.guilds.id });
        added += rows.length;
    }
    return added;
}
//# sourceMappingURL=index.js.map
