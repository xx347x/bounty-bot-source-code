/**
 * Live counters for rival.cx/stats (hesis, 2026-11-23: "I wanna see the numbers go up, live, on the
 * website, no refreshing"). Served at /api/public/stats/live and asked for every few seconds by the site.
 *
 * The all-time totals in botwide.js are worked out every five minutes, which is too slow to watch. These
 * two are kept exact without touching the database on each request:
 *
 *   commands run       = what the database held when it was last read
 *                        + what has been written since (usage.js tells us after each write)
 *                        + what is still waiting in memory to be written
 *   messages counted   = the same, for the activity engine's message counters
 *
 * The database is read once at the first request and again every ten minutes to stay honest; a value
 * never goes down between two answers. Everything else here (servers, members, people in voice, music
 * playing) is read from what the bot already holds in memory.
 */
import { sql } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { logger } from '../../core/logger.js';

const REBASE_MS = 10 * 60_000;
const counters = {
    commands: { base: null, written: 0, at: 0, loading: null, query: sql`select coalesce(sum(commands), 0)::bigint as n from usage_totals` },
    messages: { base: null, written: 0, at: 0, loading: null, query: sql`select coalesce(sum(count), 0)::bigint as n from activity_messages` },
};
/** The last answer's values, so nothing ever counts backwards on the page. */
const last = { commands: 0, messages: 0 };

/** usage.js and the activity engine call this after a successful write of `n` counts. */
export function noteWritten(kind, n) {
    const c = counters[kind];
    if (c && Number.isFinite(n) && n > 0)
        c.written += n;
}

async function base(kind) {
    const c = counters[kind];
    if (c.base !== null && Date.now() - c.at < REBASE_MS)
        return c.base + c.written;
    c.loading ??= (async () => {
        const writtenBefore = c.written;
        try {
            const out = await db.execute(c.query);
            const row = out?.rows?.[0] ?? (Array.isArray(out) ? out[0] : null);
            // What was written while the query ran may or may not be in it; count it once at most.
            c.base = Number(row?.n ?? 0);
            c.written = Math.max(0, c.written - writtenBefore);
            c.at = Date.now();
        }
        catch (err) {
            logger.debug({ err: err?.message, kind }, 'live counter could not be read');
        }
        finally {
            c.loading = null;
        }
    })();
    await c.loading;
    return c.base === null ? null : c.base + c.written;
}

const sumMap = (map) => {
    let n = 0;
    for (const v of map?.values?.() ?? [])
        n += Number(v) || 0;
    return n;
};

/**
 * The real pace (hesis, 2026-11-27: "do the real pace thing"): how many messages were counted in the last minute,
 * worked out from the exact total itself. The total is sampled every 5 seconds from the first request on, and the
 * pace is the newest total minus the one from about a minute before, scaled to exactly 60 seconds. Null until a
 * minute of samples exists (just after a restart), so nothing is ever estimated.
 */
const SAMPLE_MS = 5_000;
const samples = [];
let sampler = null;
async function totals(client) {
    const [commandsBase, messagesBase] = await Promise.all([base('commands'), base('messages')]);
    // Counted but not written yet: still in memory, and already real.
    const commandsWaiting = sumMap(client.usage?.pending);
    const messagesWaiting = sumMap(client.activity?.messages);
    const commands = commandsBase === null ? null : Math.max(last.commands, commandsBase + commandsWaiting);
    const messages = messagesBase === null ? null : Math.max(last.messages, messagesBase + messagesWaiting);
    if (commands !== null)
        last.commands = commands;
    if (messages !== null) {
        last.messages = messages;
        const now = Date.now();
        if (!samples.length || now - samples[samples.length - 1].at >= SAMPLE_MS - 500)
            samples.push({ at: now, messages });
        while (samples.length && now - samples[0].at > 120_000)
            samples.shift();
    }
    return { commands, messages };
}
function perMinute() {
    const newest = samples[samples.length - 1];
    if (!newest)
        return null;
    let then = null;
    for (const s of samples)
        if (newest.at - s.at >= 60_000)
            then = s;
    if (!then)
        return null;
    return Math.max(0, Math.round(((newest.messages - then.messages) * 60_000) / (newest.at - then.at)));
}

let cache = null;
export async function liveStats(client) {
    if (cache && Date.now() - cache.at < 1_500)
        return cache.body;
    if (!sampler) {
        sampler = setInterval(() => { totals(client).catch(() => undefined); }, SAMPLE_MS);
        sampler.unref?.();
    }
    const { commands, messages } = await totals(client);
    let inVoice = 0;
    for (const g of client.guilds.cache.values())
        inVoice += g.voiceStates?.cache?.filter?.((v) => v.channelId && !v.member?.user?.bot).size ?? 0;
    const body = {
        at: Date.now(),
        commands,
        messages,
        messagesPerMinute: perMinute(),
        servers: client.guilds.cache.size,
        members: client.guilds.cache.reduce((n, g) => n + (g.memberCount ?? 0), 0),
        inVoice,
        music: client.music?.players?.size ?? client.music?.queues?.size ?? 0,
        ping: Math.round(client.ws?.ping ?? -1),
        uptime: Math.round(process.uptime()),
    };
    cache = { at: Date.now(), body };
    return body;
}
