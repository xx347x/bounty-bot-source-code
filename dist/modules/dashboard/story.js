/**
 * The numbers behind the website's recap (rival.cx's story of rival so far, and of one person's time with it;
 * hesis, 2026-12-05: "go through how old we are, how we have grown… if they're logged in, make it about them").
 *
 *   publicStory(client)      GET /api/public/story   rival itself. Totals only: nobody is named.
 *   myStory(client, userId)  GET /api/story          one person's own numbers, only for a request the website signed
 *                                                    for that person (never an ID sent in the address or the body).
 *   noteOpen(viewer, …)      POST /api/story/open    counts one person as having opened the recap, once however often
 *                                                    they come back. The count is in publicStory as `opened`.
 *
 * Everything here is read from what rival already keeps: the usage counters (`/settings usage`), the activity
 * counters behind `/stats`, the level table, and the servers it is in. Nothing is estimated: a number that can't be
 * read is left out (null) and the page drops that slide.
 */
import { sql } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { logger } from '../../core/logger.js';

const rowsOf = (out) => out?.rows ?? (Array.isArray(out) ? out : []);
const num = (v) => (v === null || v === undefined ? null : Number(v));
const dayOf = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
/** One query that never takes the whole answer down with it. */
async function ask(query, label) {
    try {
        return rowsOf(await db.execute(query));
    }
    catch (err) {
        logger.debug({ err: err?.message, label }, 'story: a number could not be read');
        return null;
    }
}

/* ------------------------------------------------------------------ rival */
let kept = null;
const KEEP_MS = 5 * 60_000;

export async function publicStory(client) {
    // The totals are kept five minutes; how many have opened the recap is read on its own (kept 20 seconds), so a new
    // opener shows up without the heavier sums being run again.
    if (kept && Date.now() - kept.at < KEEP_MS)
        return { ...kept.data, opened: await openedCount() };
    // The servers rival is in today, by the day it joined each: [["2026-09-20", 3], …], oldest first. A server it has
    // since left is not in here, so the line is "the servers rival is in now", never "every server it was ever in".
    const byDay = new Map();
    let members = 0;
    for (const g of client.guilds.cache.values()) {
        members += g.memberCount ?? 0;
        if (!g.joinedTimestamp)
            continue;
        const day = new Date(g.joinedTimestamp).toISOString().slice(0, 10);
        byDay.set(day, (byDay.get(day) ?? 0) + 1);
    }
    const [first, busiest, top, voice, opened] = await Promise.all([
        ask(sql `select min(first_used_at) as first, count(*)::int as people, coalesce(sum(commands), 0)::bigint as commands from usage_totals`, 'first'),
        ask(sql `select day::text as day, sum(commands)::bigint as commands from usage_daily group by day order by 2 desc limit 1`, 'busiest'),
        ask(sql `select command, sum(uses)::bigint as uses from usage_commands group by command order by 2 desc limit 5`, 'top'),
        ask(sql `select coalesce(sum(seconds), 0)::bigint as seconds from activity_voice`, 'voice'),
        openedCount(),
    ]);
    const data = {
        at: Date.now(),
        born: client.user?.createdTimestamp ?? null,
        servers: client.guilds.cache.size,
        members,
        joins: [...byDay].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
        firstCommandAt: first?.[0]?.first ? new Date(first[0].first).getTime() : null,
        people: num(first?.[0]?.people),
        commandsRun: num(first?.[0]?.commands),
        busiestDay: busiest?.[0] ? { day: dayOf(busiest[0].day), commands: Number(busiest[0].commands) } : null,
        topCommands: (top ?? []).map((r) => ({ command: String(r.command), uses: Number(r.uses) })),
        voiceSeconds: num(voice?.[0]?.seconds),
        // People who have opened the recap, and since when they have been counted (null when it can't be read).
        opened,
    };
    kept = { at: Date.now(), data };
    return data;
}

/* ------------------------------------------------------------- one person */
const mine = new Map();
const MINE_MS = 3 * 60_000;

export async function myStory(client, userId) {
    const had = mine.get(userId);
    if (had && Date.now() - had.at < MINE_MS)
        return had.data;
    // Counts still waiting in memory are written first, so the numbers are current.
    await client.usage?.flush?.().catch(() => undefined);
    const [total, top, best, days, rank, messages, voice, level] = await Promise.all([
        ask(sql `select commands, first_used_at from usage_totals where user_id = ${userId}`, 'total'),
        ask(sql `select command, uses from usage_commands where user_id = ${userId} order by uses desc, command limit 5`, 'top'),
        ask(sql `select day::text as day, commands from usage_daily where user_id = ${userId} order by commands desc, day desc limit 1`, 'best'),
        ask(sql `select day::text as day from usage_daily where user_id = ${userId} order by day desc limit 400`, 'days'),
        ask(sql `select count(*)::int as people, count(*) filter (where commands < (select commands from usage_totals where user_id = ${userId}))::int as behind from usage_totals`, 'rank'),
        ask(sql `select guild_id, sum(count)::bigint as n from activity_messages where user_id = ${userId} group by guild_id order by 2 desc limit 50`, 'messages'),
        ask(sql `select coalesce(sum(seconds), 0)::bigint as seconds, coalesce(max(longest), 0)::int as longest, count(distinct day)::int as days from activity_voice where user_id = ${userId}`, 'voice'),
        ask(sql `select guild_id, level, xp from level_users where user_id = ${userId} order by xp desc limit 1`, 'level'),
    ]);
    // The longest run of days in a row with at least one command (the newest 400 days of use).
    let longest = 0;
    if (days?.length) {
        const list = days.map((d) => Date.parse(`${dayOf(d.day)}T00:00:00Z`)).sort((a, b) => a - b);
        let run = 1;
        longest = 1;
        for (let i = 1; i < list.length; i += 1) {
            run = list[i] - list[i - 1] === 86_400_000 ? run + 1 : 1;
            longest = Math.max(longest, run);
        }
    }
    const server = (id) => {
        const g = client.guilds.cache.get(id);
        return g ? { id: g.id, name: g.name, icon: g.icon ?? null } : null;
    };
    const commands = num(total?.[0]?.commands) ?? 0;
    const messageRows = (messages ?? []).map((r) => ({ id: String(r.guild_id), n: Number(r.n) }));
    const topServer = messageRows.map((r) => ({ ...r, server: server(r.id) })).find((r) => r.server) ?? null;
    const lvl = level?.[0] ? { level: Number(level[0].level), xp: Number(level[0].xp), server: server(String(level[0].guild_id)) } : null;
    const data = {
        at: Date.now(),
        commands,
        firstUsed: total?.[0]?.first_used_at ? new Date(total[0].first_used_at).getTime() : null,
        top: (top ?? []).map((r) => ({ command: String(r.command), uses: Number(r.uses) })),
        bestDay: best?.[0] ? { day: dayOf(best[0].day), commands: Number(best[0].commands) } : null,
        daysUsed: days?.length ?? 0,
        longestStreak: longest,
        // How many of the people who have run a command have run fewer than this person (null when it can't be said).
        behind: commands > 0 && rank?.[0] ? { people: Number(rank[0].people), behind: Number(rank[0].behind) } : null,
        messages: messages ? messageRows.reduce((n, r) => n + r.n, 0) : null,
        messageServers: messages ? messageRows.length : null,
        topServer: topServer ? { ...topServer.server, messages: topServer.n } : null,
        voiceSeconds: num(voice?.[0]?.seconds),
        voiceLongest: num(voice?.[0]?.longest),
        voiceDays: num(voice?.[0]?.days),
        level: lvl && lvl.server && lvl.level > 0 ? lvl : null,
    };
    mine.set(userId, { at: Date.now(), data });
    if (mine.size > 2000)
        mine.delete(mine.keys().next().value);
    return data;
}

/* --------------------------------------------------------------- who opened */
/**
 * People who have opened the recap (hesis: "the amount of people who have opened their wrapped… so we don't lose track
 * or lie"). One row per person in recap_opens, so the count is people, not visits: someone coming back only moves
 * their own `opens` and `last_at`. Counting started when the table was made, 5 December 2026, an hour or so after the
 * recap went up; nobody from before that is in it and none is added by guess.
 *
 * A logged-in person is their Discord ID (the website signs the request for them). Without a login it is the random
 * id that browser keeps, and since nothing proves a browser is a new person, new ones are held to NEW_PER_PLACE a day
 * from one connection (the site sends a keyed hash of the address, never the address) and NEW_PER_HOUR in all. Past
 * either limit the open is simply not counted; the person still sees the recap.
 */
const USER = /^\d{17,20}$/;
const BROWSER = /^w[0-9a-f]{19}$/;
const PLACE = /^[0-9a-f]{16,64}$/;
const NEW_PER_PLACE = 25;
const NEW_PER_HOUR = 4000;
const DAY_MS = 86_400_000;
const newFrom = new Map();
let newAll = [];
let keptOpened = null;

async function openedCount() {
    if (keptOpened && Date.now() - keptOpened.at < 20_000)
        return keptOpened.data;
    const rows = await ask(sql `select count(*)::int as people, min(first_at) as since from recap_opens`, 'opened');
    const data = rows ? { count: Number(rows[0]?.people ?? 0), since: rows[0]?.since ? new Date(rows[0].since).getTime() : null } : null;
    keptOpened = { at: Date.now(), data };
    return data;
}

export async function noteOpen(viewer, { place = null } = {}) {
    const id = String(viewer ?? '');
    const browser = BROWSER.test(id);
    if (!USER.test(id) && !browser)
        return null;
    try {
        const had = rowsOf(await db.execute(sql `update recap_opens set opens = opens + 1, last_at = now() where viewer = ${id} returning 1`)).length > 0;
        if (!had) {
            if (browser) {
                const now = Date.now();
                newAll = newAll.filter((t) => now - t < 3_600_000);
                const key = PLACE.test(String(place ?? '')) ? String(place) : 'unknown';
                const times = (newFrom.get(key) ?? []).filter((t) => now - t < DAY_MS);
                if (newAll.length >= NEW_PER_HOUR || times.length >= NEW_PER_PLACE)
                    return { counted: false, ...(await openedCount() ?? { count: null, since: null }) };
                times.push(now);
                newFrom.set(key, times);
                newAll.push(now);
                if (newFrom.size > 20_000)
                    for (const [k, v] of newFrom)
                        if (!v.some((t) => now - t < DAY_MS))
                            newFrom.delete(k);
            }
            await db.execute(sql `insert into recap_opens (viewer) values (${id}) on conflict (viewer) do update set opens = recap_opens.opens + 1, last_at = now()`);
            keptOpened = null;
        }
        return { counted: true, first: !had, ...(await openedCount() ?? { count: null, since: null }) };
    }
    catch (err) {
        logger.debug({ err: err?.message }, 'story: an open could not be counted');
        return null;
    }
}
