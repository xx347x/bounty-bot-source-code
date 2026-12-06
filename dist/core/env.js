/**
 * Load `.env`, then let it actually win — and do it before anything else in
 * the bot has a chance to read `process.env`.
 *
 * This must be the *first* import in `index.js`, as a bare `import
 * './core/env.js'` with no named imports — exactly how `import
 * 'dotenv/config'` used to be used. That's not a style preference: ES
 * modules evaluate the entire import graph before the importing module's
 * own body runs, in the order imports are declared. `index.js` imports
 * `BountyClient` from `core/client.js`, which (through a long chain) reaches
 * `core/cache.js` and `db/index.js` — both of which read `process.env` at
 * their own module *top level* (`new Redis(process.env.REDIS_URL, ...)`,
 * `new pg.Pool({ connectionString: process.env.DATABASE_URL })`), not inside
 * a function. If this file's config-loading isn't the very first import,
 * every one of those modules finishes evaluating — Redis and Postgres
 * already mid-connection-attempt with whatever `process.env` looked like
 * beforehand — before this ever runs. On a host that only sets
 * `DATABASE_URL`/`REDIS_URL` via `.env` (nothing pre-existing in the real
 * process environment), that means both connect with `undefined`, which
 * `pg`/`ioredis` quietly resolve to `localhost` — the exact
 * `ECONNREFUSED 127.0.0.1`/`::1` crash this was rewritten to fix.
 *
 * The override logic itself: `dotenv.config()` alone only fills a variable
 * that isn't already present in `process.env` — by design, it never
 * overwrites one. Most game/bot-hosting panels (this one included, per the
 * setup doc) inject whatever you type into their Variables/Environment tab
 * as a real process env var *before* Node even starts. Once a key like
 * `SPOTIFY_CLIENT_ID` has ever been set that way, plain `dotenv.config()` means
 * re-editing `.env` and restarting silently does nothing — the panel's
 * older value keeps winning with no error anywhere. So: after the normal
 * load, go back over what `.env` itself actually parsed to, and for every
 * key it gives a *non-empty* value for, force that value into
 * `process.env`. Required settings this project documents as "set on the
 * panel, not in `.env`" (`DISCORD_TOKEN`, `DATABASE_URL`, `REDIS_URL`) ship
 * blank in the `.env` template, so an unedited blank line here can never
 * wipe out a value the panel set for one of those — only a key the file
 * actually has a value for gets forced.
 */
import dotenv from 'dotenv';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
/**
 * Where the settings file is. Hosts start bounty from different folders, and files uploaded from a phone
 * often lose the dot, gain ".txt", or come out as "env 3" / "env_3" / ".env (1)" when the phone already
 * has a file of that name. So this looks in the folder bounty was started from, the bot's own folder (the
 * one holding dist/) and dist/ itself, for any file named like that, and uses the one changed most
 * recently: the file you just uploaded wins over an older one left behind (2026-11-23, hesis: "it doesn't
 * read the file if I just update it", after uploading a file his phone had named env_3). It says in the
 * console which file it read, and which others it found and left alone.
 * Never matches ai.env, keys.env or .env.example.
 */
const BOT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENV_NAME = /^\.?env(?:[\s._-]*\(?\d{1,3}\)?)?(?:\.txt)?$/i;
const ENV_DIRS = [...new Set([process.cwd(), BOT_ROOT, join(BOT_ROOT, 'dist')])];
function envFiles() {
    const found = [];
    for (const dir of ENV_DIRS) {
        let names = [];
        try { names = readdirSync(dir); } catch { continue; }
        for (const name of names) {
            if (!ENV_NAME.test(name))
                continue;
            const path = join(dir, name);
            try {
                const st = statSync(path);
                if (st.isFile())
                    found.push({ path, at: st.mtimeMs });
            }
            catch { /* gone between the listing and the look */ }
        }
    }
    // Newest first; on a tie, the earlier folder and a plain ".env" first.
    return found.sort((a, b) => b.at - a.at || Number(!/[\\/]\.env$/.test(a.path)) - Number(!/[\\/]\.env$/.test(b.path)));
}
const ENV_FOUND = envFiles();
const ENV_FILE = ENV_FOUND[0]?.path ?? null;
const ENV_DIR = ENV_FILE ? dirname(ENV_FILE) : process.cwd();
const { parsed: dotenvValues = {} } = ENV_FILE ? dotenv.config({ path: ENV_FILE }) : { parsed: {} };
/**
 * A second reading, one line at a time (2026-11-26: bounty read 17 of the 32 settings in hesis's .env. REDIS_URL
 * and every key from SPOTIFY_CLIENT_ID down were lost, so Redis, Spotify, YouTube, Twitch, Genius, Last.fm and
 * Valorant all said "not set" with their keys right there in the file). dotenv lets a quoted value run over
 * several lines, so one quote opened and not closed on its own line swallows every line up to the next quote,
 * keys and all; and it reads a value starting with # (a colour like #0b0b0c) as a comment, so as empty.
 * Here each KEY=value line stands on its own. That reading is used whenever dotenv lost the key, left it empty,
 * or gave it a different one-line value, unless dotenv's value is a real multi-line value (a PEM key): one
 * with no KEY= line inside it. Only names and line numbers are ever printed, never a value.
 */
function readLines(file) {
    const out = new Map();
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { return out; }
    text.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
        const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=(.*)$/.exec(raw);
        if (!m)
            return;
        let value = m[2].trim();
        let note = null;
        const q = value[0];
        if (q === '"' || q === "'" || q === '`') {
            const end = value.indexOf(q, 1);
            if (end > 0)
                value = value.slice(1, end);
            else {
                value = value.slice(1).trim();
                note = 'opens a quote it never closes';
            }
            if (q === '"')
                value = value.replace(/\\n/g, '\n');
        }
        else {
            // A # after a space starts a comment; a # at the very start is part of the value (#0b0b0c).
            value = value.replace(/\s+#.*$/, '').trim();
            if (/^[^"'`]*["'`]$/.test(value)) {
                value = value.slice(0, -1).trim();
                note = 'ends with a quote it never opens';
            }
        }
        out.set(m[1], { value, line: i + 1, note });
    });
    return out;
}
const RAN_ON = /\n\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=/;
const envRescued = [];
for (const [key, { value, line, note }] of ENV_FILE ? readLines(ENV_FILE) : []) {
    const had = dotenvValues[key];
    if (value === '' || had === value)
        continue;
    if (typeof had === 'string' && had.includes('\n') && !RAN_ON.test(had))
        continue;
    dotenvValues[key] = value;
    envRescued.push({ key, line, note, lost: had === undefined });
}
if (ENV_FILE) {
    console.log(`[env] read ${Object.keys(dotenvValues).length} settings from ${ENV_FILE}`);
    if (envRescued.length) {
        console.log(`[env] ${envRescued.length} of them only line by line (the usual reader ${envRescued.some((r) => r.lost) ? 'lost' : 'misread'} them): ${envRescued.map((r) => r.key).join(', ')}`);
        for (const r of envRescued.filter((x) => x.note))
            console.log(`[env] line ${r.line} (${r.key}) ${r.note}: tidy it so other tools read it too`);
    }
    if (ENV_FOUND.length > 1)
        console.log(`[env] also found ${ENV_FOUND.slice(1).map((f) => f.path).join(', ')}: older, so not used. Delete ${ENV_FOUND.length > 2 ? 'them' : 'it'} to avoid mix-ups.`);
}
else
    console.log(`[env] no .env file found (looked in ${ENV_DIRS.join(', ')}). Put .env next to package.json.`);
// `npm run local -- --offline` points the bot at local databases on purpose;
// the live ones in .env must not override that.
const OFFLINE_KEEP = new Set(process.env.BOUNTY_OFFLINE ? ['DATABASE_URL', 'REDIS_URL'] : []);
for (const [envKey, envValue] of Object.entries(dotenvValues)) {
    if (envValue !== '' && !OFFLINE_KEEP.has(envKey))
        process.env[envKey] = envValue;
}
/**
 * ai.env: the AI keys and developer IDs, kept in their own file so updates can ship them without
 * replacing your .env (and your DATABASE_URL, tokens and Stripe key with it). Anything also set in
 * .env wins.
 */
try {
    const extra = dotenv.parse(readFileSync(join(ENV_DIR, 'ai.env')));
    for (const [envKey, envValue] of Object.entries(extra)) {
        if (envValue !== '' && !(envKey in dotenvValues && dotenvValues[envKey] !== ''))
            process.env[envKey] = envValue;
    }
}
catch { /* no ai.env: fine */ }
/**
 * keys.env: your own keys (Spotify, Reddit…), kept in a file no bounty update ever ships, so uploading a
 * new version (which carries a .env) never wipes them. Anything also set in .env wins.
 */
try {
    const own = dotenv.parse(readFileSync(join(ENV_DIR, 'keys.env')));
    let used = 0;
    for (const [envKey, envValue] of Object.entries(own)) {
        if (envValue !== '' && !(envKey in dotenvValues && dotenvValues[envKey] !== '')) {
            process.env[envKey] = envValue;
            used++;
        }
    }
    console.log(`[env] read ${used} key${used === 1 ? '' : 's'} from keys.env`);
}
catch { /* no keys.env: fine */ }
/**
 * DATABASE_URL is pasted by hand into bounty/.env. On 2026-10-19 a pasted
 * Supabase string no longer began with postgresql://, and bounty refused to
 * start. This cleans up the usual paste slips:
 * - "DATABASE_URL=" or other text pasted again in front of the address
 * - a new address pasted after the old one instead of over it (the last wins)
 * - stray quotes or spaces after it
 * - the [ ] of Supabase's [YOUR-PASSWORD] kept around the real password
 * - a password with / ? # or a bare % in it, which would break the address
 *   (encoded, as Supabase's page asks)
 * It prints what it fixed, never the value.
 */
export function cleanDatabaseUrl(raw) {
    let value = String(raw ?? '').trim();
    const fixes = [];
    const starts = [...value.matchAll(/postgres(?:ql)?:\/\//gi)].map((m) => m.index);
    if (starts.length && starts.at(-1) > 0) {
        fixes.push(starts.length > 1 ? 'had two addresses in it; using the last one' : 'had extra text before postgresql://; dropped it');
        value = value.slice(starts.at(-1));
    }
    const trimmed = value.replace(/["'`>\s]+$/, '');
    if (trimmed !== value) {
        fixes.push('had quotes or spaces after it; dropped them');
        value = trimmed;
    }
    // The password runs to the last @ that is followed by a host.
    const parts = value.match(/^(postgres(?:ql)?:\/\/[^:@/?#\s]+:)(.*)@([A-Za-z0-9.-]+(?::\d+)?(?:[/?][^@]*)?)$/i);
    if (parts) {
        let [, head, password, rest] = parts;
        if (password === '[YOUR-PASSWORD]') {
            fixes.push('still has [YOUR-PASSWORD] in it: put your Supabase database password there instead');
        }
        else if (/^\[.+\]$/.test(password)) {
            password = password.slice(1, -1);
            fixes.push('had [ ] around the password; removed them');
        }
        if (/[/?#]|%(?![0-9A-Fa-f]{2})/.test(password)) {
            password = encodeURIComponent(password);
            fixes.push('had symbols in the password that break the address; encoded them');
        }
        value = `${head}${password}@${rest}`;
    }
    return { value, fixes };
}
/** A postgres:// address with a host: something pg can at least try. */
function usableAddress(value) {
    try {
        const url = new URL(value);
        return /^postgres(ql)?:$/i.test(url.protocol) && Boolean(url.hostname);
    }
    catch {
        return false;
    }
}
const hasHost = (value) => /@[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::\d+)?(?:[/?]|$)/.test(value);
/**
 * dotenv ends an unquoted value at the first # (it starts a comment), so a
 * password with # in it reaches bounty cut short. A line break pasted into
 * the address leaves the rest on the next line, which dotenv drops. On
 * 2026-10-19 the live DATABASE_URL arrived as 58 characters with no host,
 * from one of these two. So the DATABASE_URL line is read from .env again
 * as written: to the end of the line, plus the lines after it while the
 * address still has no @host and the line is not a setting or comment of
 * its own. The last DATABASE_URL line wins, as in dotenv.
 */
function databaseUrlAsWritten() {
    let text;
    try {
        text = readFileSync(ENV_FILE ?? '.env', 'utf8');
    }
    catch {
        return null;
    }
    const lines = text.split(/\r?\n/);
    let found = null;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].match(/^\s*(?:export\s+)?DATABASE_URL\s*=(.*)$/);
        if (!line)
            continue;
        let value = line[1].trim();
        let joined = 0;
        for (let j = i + 1; j < lines.length && !hasHost(value); j++) {
            const next = lines[j].trim();
            // A new postgres:// address only continues an empty value; after a
            // started one it is an old address left behind, not the rest.
            if (!next || next.startsWith('#') || /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_.]*\s*=/.test(next) || (value && /postgres(?:ql)?:\/\//i.test(next)))
                break;
            value += next;
            joined++;
        }
        found = { value, hash: line[1].includes('#'), joined };
    }
    return found;
}
/** What an unusable address looks like, without its password. */
function safeShape(value) {
    const parts = value.match(/^(postgres(?:ql)?:\/\/)([^:@/]*)(?::(.*))?$/i);
    if (!parts)
        return `${value.length} characters, not starting with postgresql://`;
    const [, scheme, user, rest = ''] = parts;
    const shownUser = /^postgres(\.[a-z0-9]+)?$|^neondb_owner$/i.test(user) ? user : `<${user.length} characters>`;
    const at = rest.lastIndexOf('@');
    return at >= 0
        ? `${scheme}${shownUser}:<password, ${at} characters>@${rest.slice(at + 1)}`
        : `${scheme}${shownUser}:<${rest.length} characters>, with no @ and host after the password`;
}
{
    let { value, fixes } = cleanDatabaseUrl(process.env.DATABASE_URL);
    if (!usableAddress(value)) {
        const written = databaseUrlAsWritten();
        if (written) {
            const again = cleanDatabaseUrl(written.value);
            if (usableAddress(again.value)) {
                value = again.value;
                fixes = [
                    ...(written.hash ? ['has a # in the password, which .env treats as the start of a comment; read the whole line instead'] : []),
                    ...(written.joined ? [`was split over ${written.joined + 1} lines; joined them`] : []),
                    ...again.fixes,
                ];
            }
            else {
                fixes.push(`in .env still isn't a usable address (${safeShape(again.value)}${written.hash ? '; the line has a # in it' : ''}${written.joined ? `; it runs over ${written.joined + 1} lines` : ''})`);
            }
        }
    }
    for (const fix of fixes)
        console.log(`[env] DATABASE_URL ${fix}`);
    if (value)
        process.env.DATABASE_URL = value;
}
// The website has moved: goodbot.lol, then bounty.rocks and bounty.boats, then bounty.rest, and since
// 5 December 2026 rival.cx (bounty.rest was lost with the old domain account). A host still set to an old
// address would send dashboard logins and every link to a dead site, so follow the move here rather than
// in each reader.
if (/^https?:\/\/(www\.)?(goodbot\.lol|bounty\.(rocks|boats|rest))\/*$/i.test(process.env.PUBLIC_URL ?? '')) {
    console.log(`[env] PUBLIC_URL was ${process.env.PUBLIC_URL}, which has moved; using https://rival.cx`);
    process.env.PUBLIC_URL = 'https://rival.cx';
}

if (!process.env.DISCORD_TOKEN)
    console.log('[env] DISCORD_TOKEN is empty: paste your bot token after DISCORD_TOKEN= in .env (Discord Developer Portal > your app > Bot > Reset Token), then restart.');
