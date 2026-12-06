/**
 * bounty in numbers: every count worth showing, across every server, grouped by area.
 *
 * One function, `botwideStats(client)`, feeds both places that show them:
 *   - `/bot info` in Discord (the dropdown has one entry per area: modules/utility/botinfo.js)
 *   - rival.cx/status (the website reads /api/public/stats/all: modules/dashboard/server.js)
 *
 * Shape of the answer:
 *   { generatedAt, since, areas: [ { id, label, icon, headline: { label, value },
 *       stats:   [ { label, value, unit?, note? } ],   plain counts
 *       records: [ { label, value, unit?, note? } ],   the biggest one ever ("top")
 *       top?:    { title, rows: [ { name, value, tag? } ] },   a ranked list
 *       split?:  { title, rows: [ { name, value } ] },         the same total cut another way
 *       series?: { title, points: [ { day, value } ] } } ] }   one number per day
 *
 * Rules:
 *   - Totals only. No server, channel or person is ever named: a record says how big, and when.
 *   - Every query stands alone. One that fails or times out leaves its numbers out; the rest still show.
 *   - The whole set is worked out at most once every five minutes (some of these sums read big tables).
 *   - `value` is always a plain number; whoever shows it does the formatting.
 */
import { sql } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { logger } from '../../core/logger.js';
import { flatten } from '../utility/commands/browser.js';

const TTL = 5 * 60_000;
const QUERY_MS = 9_000;
let cache = null;
let working = null;

const n = (v) => { const x = Number(v ?? 0); return Number.isFinite(x) ? x : 0; };
const dayText = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
const longDay = (v) => {
    const d = new Date(`${dayText(v)}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

/** Rows of one query, or null if it failed or took too long. */
async function rows(query, what) {
    let timer;
    try {
        const out = await Promise.race([
            db.execute(query),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), QUERY_MS); }),
        ]);
        return out?.rows ?? (Array.isArray(out) ? out : []);
    }
    catch (err) {
        logger.debug({ err: err?.message, what }, 'a bot-wide stat could not be read');
        return null;
    }
    finally {
        clearTimeout(timer);
    }
}
const one = async (query, what) => (await rows(query, what))?.[0] ?? null;

/** Keeps only the entries that have something to say, so a failed query leaves no "0". */
/**
 * `more` is `{ unit, note }`: a unit follows the number ("42 minutes"), a note says when or which
 * ("4 Nov 2026", "play"). A plain string is a note.
 */
const stat = (label, value, more) => {
    if (value === null || value === undefined)
        return null;
    const extra = typeof more === 'string' ? { note: more } : more ?? {};
    return { label, value: n(value), ...(extra.unit ? { unit: extra.unit } : {}), ...(extra.note ? { note: extra.note } : {}) };
};
const list = (...items) => items.filter(Boolean);

/* ---------------------------------------------------------------- areas */

async function commandsArea(client) {
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
    const [total, perDay, best, used] = await Promise.all([
        one(sql`select coalesce(sum(commands), 0) as total, count(*) as people, min(first_used_at) as since from usage_totals`, 'commands total'),
        rows(sql`select day, sum(commands) as n from usage_daily where day >= ${from}::date group by day order by day`, 'commands per day'),
        one(sql`select day, sum(commands) as n from usage_daily group by day order by n desc limit 1`, 'commands best day'),
        rows(sql`select command, sum(uses) as n, count(*) as people from usage_commands group by command order by n desc limit 3000`, 'commands by name'),
    ]);
    // Which module each command belongs to, from the commands that are loaded right now.
    const moduleOf = new Map();
    let catalogue = 0;
    try {
        const all = flatten(client);
        catalogue = all.length;
        for (const c of all) {
            moduleOf.set(c.path, c.module);
            const head = c.path.split(' ')[0];
            if (!moduleOf.has(`^${head}`))
                moduleOf.set(`^${head}`, c.module);
        }
    }
    catch { /* the card still shows the counts without the module split */ }
    const modules = new Map();
    for (const r of used ?? []) {
        const path = String(r.command);
        const mod = moduleOf.get(path) ?? moduleOf.get(`^${path.split(' ')[0]}`) ?? 'Other';
        modules.set(mod, (modules.get(mod) ?? 0) + n(r.n));
    }
    const days = new Map((perDay ?? []).map((r) => [dayText(r.day), n(r.n)]));
    const points = perDay ? Array.from({ length: 30 }, (_, i) => {
        const day = new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10);
        return { day, value: days.get(day) ?? 0 };
    }) : null;
    const week = points ? points.slice(-7).reduce((sum, p) => sum + p.value, 0) : null;
    const topOne = used?.[0];
    return {
        id: 'commands', label: 'Commands', icon: 'terminal',
        since: total?.since ? dayText(total.since) : null,
        headline: total ? { label: 'commands run', value: n(total.total) } : null,
        stats: list(
            stat('Commands run', total?.total),
            stat('Today', points ? days.get(today) ?? 0 : null),
            stat('Last 7 days', week),
            stat('People who have used rival', total?.people),
            stat('Different commands used', used ? used.length : null),
            catalogue ? stat('Commands to choose from', catalogue) : null,
        ),
        records: list(
            best ? stat('Busiest day', best.n, longDay(best.day)) : null,
            topOne ? stat('Most used command', topOne.n, String(topOne.command)) : null,
        ),
        top: used?.length ? { title: 'Most used commands', rows: used.slice(0, 50).map((r) => ({ name: String(r.command), value: n(r.n), tag: moduleOf.get(String(r.command)) ?? moduleOf.get(`^${String(r.command).split(' ')[0]}`) ?? null })) } : null,
        split: modules.size ? { title: 'By category', rows: [...modules].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value) } : null,
        series: points ? { title: 'Commands a day, last 30 days', points } : null,
    };
}

async function ticketsArea() {
    const [t, busiest, panels] = await Promise.all([
        one(sql`select count(*) as total,
                count(*) filter (where status in ('open', 'claimed')) as open,
                count(*) filter (where status in ('closed', 'deleted')) as closed,
                count(*) filter (where claimed_by is not null) as claimed,
                coalesce(sum(message_count), 0) as messages,
                coalesce(max(message_count), 0) as longest,
                count(distinct guild_id) as servers,
                count(distinct owner_id) as people,
                avg(extract(epoch from (closed_at - opened_at))) filter (where closed_at is not null) as close_secs
            from tickets`, 'tickets'),
        one(sql`select max(c) as most from (select count(*) as c from tickets group by guild_id) g`, 'tickets per server'),
        one(sql`select count(*) as panels from ticket_panels`, 'ticket panels'),
    ]);
    const day = await one(sql`select opened_at::date as day, count(*) as n from tickets group by 1 order by n desc limit 1`, 'tickets best day');
    const mins = t?.close_secs != null ? Math.round(n(t.close_secs) / 60) : null;
    return {
        id: 'tickets', label: 'Tickets', icon: 'ticket',
        headline: t ? { label: 'tickets opened', value: n(t.total) } : null,
        stats: list(
            stat('Tickets opened', t?.total),
            stat('Open right now', t?.open),
            stat('Closed', t?.closed),
            stat('Claimed by staff', t?.claimed),
            stat('Messages sent in tickets', t?.messages),
            stat('People who have opened one', t?.people),
            stat('Servers using tickets', t?.servers),
            stat('Ticket panels set up', panels?.panels),
            mins !== null ? stat('Average time to close', mins, { unit: 'minutes' }) : null,
        ),
        records: list(
            busiest?.most != null ? stat('Most tickets in one server', busiest.most) : null,
            t && n(t.longest) ? stat('Longest ticket', t.longest, { unit: 'messages' }) : null,
            day ? stat('Most opened in a day', day.n, longDay(day.day)) : null,
        ),
    };
}

async function giveawaysArea() {
    const [g, entries, biggestServer] = await Promise.all([
        one(sql`select count(*) as total,
                count(*) filter (where status = 'running') as running,
                count(*) filter (where status = 'ended') as ended,
                coalesce(sum(entry_count), 0) as entries,
                coalesce(max(entry_count), 0) as biggest,
                coalesce(sum(jsonb_array_length(winner_ids)), 0) as winners,
                coalesce(max(winner_count), 0) as most_winners,
                count(distinct guild_id) as servers,
                count(distinct host_id) as hosts
            from giveaways`, 'giveaways'),
        one(sql`select count(*) as entries, count(distinct user_id) as people from giveaway_entries`, 'giveaway entries'),
        one(sql`select max(c) as most from (select count(*) as c from giveaways group by guild_id) g`, 'giveaways per server'),
    ]);
    // The running total on each giveaway and the entry rows can differ after a clean-up; show the larger.
    const total = g || entries ? Math.max(n(g?.entries), n(entries?.entries)) : null;
    return {
        id: 'giveaways', label: 'Giveaways', icon: 'gift',
        headline: total !== null ? { label: 'giveaway entries', value: total } : null,
        stats: list(
            stat('Giveaways started', g?.total),
            stat('Running right now', g?.running),
            stat('Finished', g?.ended),
            stat('Entries', total),
            stat('People who have entered', entries?.people),
            stat('Winners drawn', g?.winners),
            stat('Servers that have hosted one', g?.servers),
        ),
        records: list(
            g && n(g.biggest) ? stat('Most entries in one giveaway', g.biggest) : null,
            g && n(g.most_winners) ? stat('Most winners in one giveaway', g.most_winners) : null,
            biggestServer?.most != null ? stat('Most giveaways in one server', biggestServer.most) : null,
        ),
    };
}

const CASE_LABEL = {
    ban: 'Bans', hardban: 'Hard bans', softban: 'Soft bans', kick: 'Kicks', timeout: 'Timeouts', jail: 'Jails', warn: 'Warnings',
    purge: 'Purges', lockdown: 'Lockdowns', unban: 'Unbans', untimeout: 'Timeouts lifted', unjail: 'Releases from jail', unwarn: 'Warnings removed',
};
async function moderationArea() {
    const [kinds, most, day] = await Promise.all([
        rows(sql`select kind::text as kind, count(*) as n from mod_cases group by kind order by n desc`, 'cases by kind'),
        one(sql`select max(c) as most, count(*) as servers from (select count(*) as c from mod_cases group by guild_id) g`, 'cases per server'),
        one(sql`select created_at::date as day, count(*) as n from mod_cases group by 1 order by n desc limit 1`, 'cases best day'),
    ]);
    const total = kinds ? kinds.reduce((sum, r) => sum + n(r.n), 0) : null;
    return {
        id: 'moderation', label: 'Moderation', icon: 'shield',
        headline: total !== null ? { label: 'moderation cases', value: total } : null,
        stats: list(
            stat('Cases logged', total),
            stat('Servers with cases', most?.servers),
        ),
        records: list(
            most?.most != null ? stat('Most cases in one server', most.most) : null,
            day ? stat('Most in a day', day.n, longDay(day.day)) : null,
        ),
        split: kinds?.length ? { title: 'By action', rows: kinds.map((r) => ({ name: CASE_LABEL[r.kind] ?? r.kind, value: n(r.n) })) } : null,
    };
}

async function activityArea() {
    const [msgs, voice, joins] = await Promise.all([
        one(sql`with d as (select day, sum(count) as n from activity_messages group by day)
            select coalesce(sum(n), 0) as total, coalesce(max(n), 0) as best, (select day from d order by n desc limit 1) as best_day, count(*) as days from d`, 'messages'),
        one(sql`with d as (select day, sum(seconds) as n from activity_voice group by day)
            select coalesce(sum(n), 0) as total, coalesce(max(n), 0) as best, (select day from d order by n desc limit 1) as best_day from d`, 'voice'),
        one(sql`select count(*) filter (where kind = 'join') as joins, count(*) filter (where kind = 'leave') as leaves from member_events`, 'joins'),
    ]);
    const hours = (secs) => Math.round(n(secs) / 3600);
    return {
        id: 'activity', label: 'Server activity', icon: 'activity',
        headline: msgs ? { label: 'messages counted', value: n(msgs.total) } : null,
        stats: list(
            stat('Messages counted', msgs?.total),
            voice ? stat('Hours spent in voice', hours(voice.total)) : null,
            stat('Members welcomed', joins?.joins),
            stat('Members who left', joins?.leaves),
            stat('Days of history', msgs?.days),
        ),
        records: list(
            msgs && n(msgs.best) ? stat('Most messages in a day', msgs.best, longDay(msgs.best_day)) : null,
            voice && n(voice.best) ? stat('Most voice time in a day', hours(voice.best), { unit: 'hours', note: longDay(voice.best_day) }) : null,
        ),
    };
}

async function levelsArea() {
    const lv = await one(sql`select count(*) as members, coalesce(sum(xp::bigint), 0) as xp, coalesce(sum(messages::bigint), 0) as messages,
                coalesce(max(level), 0) as top_level, coalesce(max(xp), 0) as top_xp, count(distinct guild_id) as servers from level_users`, 'levels');
    return {
        id: 'levels', label: 'Levels', icon: 'trophy',
        headline: lv ? { label: 'XP earned', value: n(lv.xp) } : null,
        stats: list(
            stat('XP earned', lv?.xp),
            stat('Members with a level', lv?.members),
            stat('Servers with levels on', lv?.servers),
        ),
        records: list(
            lv && n(lv.top_level) ? stat('Highest level reached', lv.top_level) : null,
            lv && n(lv.top_xp) ? stat('Most XP held by one member', lv.top_xp) : null,
        ),
    };
}

/**
 * The economy's totals, in one query. `people` counts a person once however many servers they play in;
 * a balance is one person's coins in one server. Pets, businesses and prestige live in the items column.
 */
const ECONOMY_TOTALS = sql`select count(*) as accounts, count(distinct user_id) as people, count(distinct guild_id) as servers,
        coalesce(sum(wallet::bigint), 0) as wallets, coalesce(sum(bank::bigint), 0) as banks,
        coalesce(sum(total_earned::bigint), 0) as earned, coalesce(sum(total_gambled::bigint), 0) as gambled,
        coalesce(max(wallet::bigint + bank::bigint), 0) as richest, coalesce(max(streak), 0) as streak,
        coalesce(max(bank_limit), 0) as biggest_bank,
        count(*) filter (where jsonb_exists(items, 'pet_name')) as pets,
        count(*) filter (where jsonb_exists(items, 'biz_level')) as businesses,
        coalesce(max(case when jsonb_typeof(items->'biz_level') = 'number' then (items->>'biz_level')::numeric end), 0) as top_business,
        count(*) filter (where jsonb_exists(items, 'job')) as jobs,
        count(*) filter (where jsonb_exists(items, 'prestige')) as prestiged,
        coalesce(max(case when jsonb_typeof(items->'prestige') = 'number' then (items->>'prestige')::numeric end), 0) as top_prestige
    from economy_users`;

async function economyArea() {
    const eco = await one(ECONOMY_TOTALS, 'economy');
    const coins = eco ? n(eco.wallets) + n(eco.banks) : null;
    return {
        id: 'economy', label: 'Economy', icon: 'coins',
        headline: eco ? { label: 'coins out there', value: coins } : null,
        stats: list(
            stat('Coins out there', coins),
            stat('Coins earned, all time', eco?.earned),
            stat('Coins bet in the casino', eco?.gambled),
            stat('People with a wallet', eco?.people),
            stat('Servers with an economy going', eco?.servers),
            stat('Pets adopted', eco?.pets),
            stat('Businesses owned', eco?.businesses),
            stat('People with a job', eco?.jobs),
            stat('People who have prestiged', eco?.prestiged),
        ),
        records: list(
            eco && n(eco.richest) ? stat('Largest balance', eco.richest, { unit: 'coins' }) : null,
            eco && n(eco.streak) ? stat('Longest daily streak', eco.streak, { unit: 'days' }) : null,
            eco && n(eco.biggest_bank) > 25_000 ? stat('Biggest bank', eco.biggest_bank, { unit: 'coins of room' }) : null,
            eco && n(eco.top_business) ? stat('Highest business level', eco.top_business) : null,
            eco && n(eco.top_prestige) ? stat('Highest prestige', eco.top_prestige) : null,
        ),
        ...(eco && coins ? { split: { title: 'Where the coins are', rows: [{ name: 'In wallets', value: n(eco.wallets) }, { name: 'In banks', value: n(eco.banks) }] } } : {}),
    };
}

/**
 * The leaderboard across every server, for `economy global`: the ten largest totals (a person's coins
 * in every server added up), the economy's totals, and where `userId` stands. Unlike the areas above
 * this one carries user IDs, so it is only ever shown by that command, never by the website. Whether a
 * person asked to be hidden comes with each row. The top ten and the totals are kept for two minutes.
 */
let boardCache = null;
export async function economyBoard(userId = null) {
    if (!boardCache || Date.now() - boardCache.at > 2 * 60_000) {
        const [top, eco] = await Promise.all([
            rows(sql`select user_id, sum(wallet::bigint + bank::bigint) as total, count(*) as servers, bool_or(jsonb_exists(items, 'anon')) as hidden
                     from economy_users group by user_id having sum(wallet::bigint + bank::bigint) > 0 order by total desc, user_id limit 10`, 'economy top'),
            one(ECONOMY_TOTALS, 'economy totals'),
        ]);
        if (!top || !eco)
            return boardCache?.body ?? null;
        boardCache = {
            at: Date.now(),
            body: {
                top: top.map((r) => ({ userId: String(r.user_id), total: n(r.total), servers: n(r.servers), hidden: r.hidden === true || r.hidden === 't' })),
                totals: {
                    coins: n(eco.wallets) + n(eco.banks), wallets: n(eco.wallets), banks: n(eco.banks), earned: n(eco.earned), gambled: n(eco.gambled),
                    players: n(eco.people), servers: n(eco.servers), richest: n(eco.richest), streak: n(eco.streak), prestige: n(eco.top_prestige),
                },
            },
        };
    }
    let me = null;
    if (userId && /^\d{17,20}$/.test(String(userId))) {
        const mine = await one(sql`with totals as (select user_id, sum(wallet::bigint + bank::bigint) as total, bool_or(jsonb_exists(items, 'anon')) as hidden from economy_users group by user_id)
                 select t.total, t.hidden, (select count(*) from totals o where o.total > t.total) + 1 as rank from totals t where t.user_id = ${String(userId)}`, 'economy rank');
        if (mine)
            me = { total: n(mine.total), rank: n(mine.rank), hidden: mine.hidden === true || mine.hidden === 't' };
    }
    return { ...boardCache.body, me };
}

async function communityArea() {
    const [star, polls, votes, sugg, count, confess, bdays] = await Promise.all([
        one(sql`select count(*) as posts, coalesce(max(star_count), 0) as most from starboard_entries`, 'starboard'),
        one(sql`select count(*) as polls, count(*) filter (where status = 'open') as open from polls`, 'polls'),
        one(sql`select count(*) as votes from poll_votes`, 'poll votes'),
        one(sql`select count(*) as total, coalesce(max(upvotes), 0) as most from suggestions`, 'suggestions'),
        one(sql`select count(*) as servers, coalesce(max(record), 0) as record, coalesce(sum(current::bigint), 0) as now from counting_configs`, 'counting'),
        one(sql`select count(*) as servers from confession_configs`, 'confessions'),
        one(sql`select count(*) as total from birthdays`, 'birthdays'),
    ]);
    return {
        id: 'community', label: 'Community', icon: 'star',
        headline: star ? { label: 'messages on a starboard', value: n(star.posts) } : null,
        stats: list(
            stat('Messages on a starboard', star?.posts),
            stat('Polls run', polls?.polls),
            stat('Poll votes', votes?.votes),
            stat('Suggestions posted', sugg?.total),
            stat('Servers counting together', count?.servers),
            stat('Servers with confessions', confess?.servers),
            stat('Birthdays saved', bdays?.total),
        ),
        records: list(
            star && n(star.most) ? stat('Most stars on one message', star.most) : null,
            count && n(count.record) ? stat('Highest count reached', count.record) : null,
            sugg && n(sugg.most) ? stat('Most upvotes on a suggestion', sugg.most) : null,
        ),
    };
}

async function toolsArea() {
    const [r] = await Promise.all([
        one(sql`select
                (select count(*) from tags) as tags,
                (select count(*) from autoresponders) as responders,
                (select count(*) from saved_embeds) as embeds,
                (select count(*) from reaction_roles) as reaction_roles,
                (select count(*) from role_menus) as role_menus,
                (select count(*) from command_aliases) as aliases,
                (select count(*) from reminders) as reminders,
                (select count(*) from saved_messages) as saved,
                (select count(*) from todos) as todos,
                (select count(*) from sticky_messages) as sticky,
                (select count(*) from counter_channels) as counters,
                (select count(*) from feeds) as feeds`, 'tools'),
    ]);
    const vm = await one(sql`select (select count(*) from vm_channels) as rooms, (select count(*) from vm_configs) as servers`, 'voicemaster');
    return {
        id: 'tools', label: 'Utility', icon: 'wrench',
        headline: r ? { label: 'things set up with utility commands', value: ['tags', 'responders', 'embeds', 'reaction_roles', 'role_menus', 'aliases', 'sticky', 'counters', 'feeds'].reduce((sum, k) => sum + n(r[k]), 0) } : null,
        stats: list(
            stat('Tags', r?.tags),
            stat('Autoresponders', r?.responders),
            stat('Saved embeds', r?.embeds),
            stat('Reaction roles', r ? n(r.reaction_roles) + n(r.role_menus) : null),
            stat('Command aliases', r?.aliases),
            stat('Reminders waiting', r?.reminders),
            stat('Saved messages', r?.saved),
            stat('To-do items', r?.todos),
            stat('Sticky messages', r?.sticky),
            stat('Counter channels', r?.counters),
            stat('Social feeds', r?.feeds),
            stat('Voice rooms open right now', vm?.rooms),
            stat('Servers with VoiceMaster', vm?.servers),
        ),
        records: [],
    };
}

function serversArea(client) {
    const all = [...client.guilds.cache.values()];
    const members = all.reduce((sum, g) => sum + (g.memberCount ?? 0), 0);
    const biggest = all.reduce((max, g) => Math.max(max, g.memberCount ?? 0), 0);
    return {
        id: 'servers', label: 'Servers', icon: 'server',
        headline: { label: 'servers', value: all.length },
        stats: list(
            stat('Servers', all.length),
            stat('Members between them', members),
            stat('Average server size', all.length ? Math.round(members / all.length) : 0, { unit: 'members' }),
            stat('Servers with 1,000 or more members', all.filter((g) => (g.memberCount ?? 0) >= 1000).length),
            stat('Verified or partnered servers', all.filter((g) => g.verified || g.partnered).length),
        ),
        records: list(biggest ? stat('Largest server', biggest, { unit: 'members' }) : null),
    };
}

/* ---------------------------------------------------------------- the whole set */

async function build(client) {
    const areas = await Promise.all([
        commandsArea(client), ticketsArea(), giveawaysArea(), moderationArea(),
        activityArea(), levelsArea(), economyArea(), communityArea(), toolsArea(),
    ].map((p) => p.catch((err) => { logger.warn({ err: err?.message }, 'a bot-wide stats area failed'); return null; })));
    const out = [serversArea(client), ...areas].filter(Boolean)
        // An area whose every query failed has nothing to show.
        .filter((a) => a.stats.length || a.records.length)
        .map((a) => ({ ...a, records: a.records ?? [] }));
    // Servers go second, after commands, so the first thing shown is what people do with the bot.
    const order = ['commands', 'servers', 'tickets', 'giveaways', 'moderation', 'activity', 'levels', 'economy', 'community', 'tools'];
    out.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    return { generatedAt: new Date().toISOString(), since: out.find((a) => a.id === 'commands')?.since ?? null, areas: out };
}

/** Every area, at most five minutes old. Never throws: with the database out it still returns the server counts. */
export async function botwideStats(client) {
    if (cache && Date.now() - cache.at < TTL)
        return cache.body;
    working ??= build(client)
        .then((body) => { cache = { at: Date.now(), body }; return body; })
        .catch((err) => {
            logger.warn({ err: err?.message }, 'bot-wide stats could not be built');
            return cache?.body ?? { generatedAt: new Date().toISOString(), since: null, areas: [serversArea(client)] };
        })
        .finally(() => { working = null; });
    return working;
}
