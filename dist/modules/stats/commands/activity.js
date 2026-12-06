/**
 * Activity.
 *
 * Seven views over the tracked counters, each rendered as a single image:
 * the server overview, one member, messages, voice, one channel, reactions
 * and member growth. Periods are 1, 7 or 30 days.
 *
 * Every query groups by day so a chart is one round trip, and every
 * leaderboard is a single ordered query rather than a fetch-then-sort.
 */
import { premiumOff, starText } from '../../../core/premium.js';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits, StringSelectMenuBuilder } from 'discord.js';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { interactionPremium } from '../../../core/premiumgate.js';
import { UsageError } from '../../../core/errors.js';
import { db, getGuildConfig, invalidateGuild, schema } from '../../../db/index.js';
import { readCommandOptions } from '../../../core/options.js';
import { extraReply, idsHaveExtra, interactionHasExtra, needExtra } from '../../../core/extras.js';
import { renderTopStatsAvatars, renderTopStatsBars, renderTopStatsCompact, renderTopStatsLight, renderTopStatsMidnight, renderTopStatsPodium, tidyName } from '../statlayouts.js';
import { renderActivity, renderTopStats, renderUserChart, renderUserStats } from './activity-render.js';
import { renderMemberBoard, renderMessagesBoard, renderServerBoard, renderVoiceBoard } from '../boards.js';
import { cid } from '../../../core/client.js';
import { fetchAvatar } from '../../../core/render.js';
import { redis } from '../../../core/cache.js';
import { emoji } from '../../../core/emoji.js';
const PERIODS = { '1d': 1, '7d': 7, '14d': 14, '30d': 30, '90d': 90, '180d': 180 };
/** The order the clock button steps through. */
const PERIOD_ORDER = ['1d', '7d', '14d', '30d'];
/** Premium adds three and six months to the lookback (the clock button steps through them too). */
const PREMIUM_PERIODS = new Set(['90d', '180d']);
const PREMIUM_ORDER = [...PERIOD_ORDER, '90d', '180d'];
const nextPeriod = (key, premium) => {
    const order = premium ? PREMIUM_ORDER : PERIOD_ORDER;
    return order[(order.indexOf(key) + 1) % order.length];
};
const fmt = (v) => Math.round(v).toLocaleString('en-GB');
const fmtDuration = (seconds) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m`;
};
/** A big voice total for a tile: whole hours once it is 100 or more, so it fits ("312h", "48h 5m"). */
const fmtTotal = (seconds) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return h >= 100 || (h && !m) ? `${h.toLocaleString('en-GB')}h` : fmtDuration(seconds);
};
const fmtDelta = (v) => (v === 0 ? '0' : `${v > 0 ? '+' : ''}${fmt(v)}`);
/** Seconds as hours with one decimal, the way the overview card shows voice. */
const fmtHours = (seconds) => `${(Math.round(seconds / 360) / 10).toLocaleString('en-GB')} h`;
/** A lookback window from its key (`7d`, `14d`…). */
function periodFrom(key) {
    const days = PERIODS[key];
    const dates = [];
    for (let i = days; i >= 0; i -= 1) {
        dates.push(new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10));
    }
    return { key, days, since: dates[0], dates };
}
/** Reads `7d`/`14d`/`30d`/`1d` from the arguments, defaulting to `fallback`. */
function period(ctx, fallback = '7d') {
    return periodFrom(ctx.args.find((a) => PERIODS[a.toLowerCase()])?.toLowerCase() ?? fallback);
}
const periodLabel = (key) => ({ '1d': 'Last 24 hours', '7d': 'Last 7 days', '14d': 'Last 14 days', '30d': 'Last 30 days', '90d': 'Last 90 days', '180d': 'Last 6 months' }[key] ?? key);
/** period(), but 90d and 180d only for premium; anyone else asking for them gets 30 days. */
async function periodFor(ctx, fallback = '7d') {
    const p = period(ctx, fallback);
    if (PREMIUM_PERIODS.has(p.key) && !(await ctx.premium()).any)
        return periodFrom('30d');
    return p;
}
/**
 * The looks the overview card comes in. A server picks one with `/server stats config`; it is kept
 * in guilds.stats_card with the lookback the card opens on.
 */
export const LAYOUTS = {
    // The board is what a server gets until it picks another (hesis, 2026-11-27).
    board: { label: 'Board', hint: 'Sea-green board: messages with the chart, voice, members, top members and channels, busiest hour' },
    bounty: { label: 'Classic', hint: 'Near-black card with the activity chart and three top-5 lists' },
    // Every other look comes with Premium (the `stats.layouts` extra in core/extras.js).
    compact: { label: 'Compact', hint: 'Small grey card: numbered top 3 for messages and voice', premium: true },
    avatars: { label: 'Avatars', hint: 'Graphite card: top 3 with profile pictures, the leader lit up', premium: true },
    podium: { label: 'Podium', hint: 'Gold, silver and bronze podiums for messages and voice, top channels below', premium: true },
    bars: { label: 'Bars', hint: 'Top 5 members and channels, each with a bar measured against the leader', premium: true },
    midnight: { label: 'Midnight', hint: 'Deep violet: server totals, top member and channel, then the top 3', premium: true },
    light: { label: 'Light', hint: 'White card: people and channels side by side for messages and voice', premium: true },
};
/** The looks drawn by statlayouts.js, how many rows each list shows, and whether people get pictures. */
const TOP_LAYOUTS = {
    compact: { draw: renderTopStatsCompact, rows: 3, faces: false },
    avatars: { draw: renderTopStatsAvatars, rows: 3, faces: true },
    podium: { draw: renderTopStatsPodium, rows: 3, faces: true, totals: false },
    bars: { draw: renderTopStatsBars, rows: 5, faces: true },
    midnight: { draw: renderTopStatsMidnight, rows: 3, faces: true, totals: true },
    light: { draw: renderTopStatsLight, rows: 3, faces: true },
};
/** The lookbacks a server can open on (the Premium ones stay a per-click choice). */
const DEFAULT_PERIODS = ['1d', '7d', '14d', '30d'];
/** A server's saved choices, with anything missing or unknown read as the default. */
async function statsConfig(guildId) {
    const saved = (await getGuildConfig(guildId).catch(() => null))?.statsCard ?? {};
    return {
        layout: LAYOUTS[saved.layout] ? saved.layout : 'board',
        period: DEFAULT_PERIODS.includes(saved.period) ? saved.period : null,
        // Who picked the layout: a Premium look stays while they, or the server, still have Premium.
        by: typeof saved.by === 'string' ? saved.by : null,
    };
}
/** Short date labels for the chart axis. */
const dayLabels = (dates) => dates.map((d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' }));
/** Fills missing days with zero so the chart has a point for every day. */
function series(rows, dates) {
    const byDay = new Map(rows.map((r) => [String(r.day).slice(0, 10), Number(r.total)]));
    return dates.map((d) => byDay.get(d) ?? 0);
}
/** Sum of the earlier half against the later half, for the delta badges. */
function halfDelta(points) {
    const mid = Math.floor(points.length / 2);
    const early = points.slice(0, mid).reduce((a, b) => a + b, 0);
    const late = points.slice(mid).reduce((a, b) => a + b, 0);
    return late - early;
}
async function send(ctx, png) {
    const note = await ensureHistory(ctx);
    return ctx.send({
        content: note ?? undefined,
        files: [new AttachmentBuilder(png, { name: 'activity.png' })],
    });
}
/**
 * Sends one of the switchable views with its dropdown and buttons.
 *
 * The history note goes out as its own message: a message with text turns
 * into a card, and the buttons below could not then swap the picture.
 */
async function sendView(ctx, view, p) {
    const png = await VIEWS[view].build(ctx, p);
    const note = await ensureHistory(ctx);
    const sent = await ctx.send({
        files: [new AttachmentBuilder(png, { name: 'activity.png' })],
        components: controls(ctx.author.id, view, p.key),
    });
    if (note)
        await ctx.channel.send(note).catch(() => undefined);
    return sent;
}
/**
 * Starts a one-off history backfill the first time a server looks at its
 * stats, so the cards are not all zeroes on day one.
 *
 * Runs in the background and never blocks the card: the first view shows
 * whatever exists, with a note that history is on its way. Marked done in
 * Redis so it happens once per server. The backfill itself is idempotent —
 * it wipes and recounts its window — so a repeat after a cache flush is
 * harmless.
 */
async function ensureHistory(ctx) {
    const key = `bounty:activity:backfilled:${ctx.guild.id}`;
    const done = await redis.get(key).catch(() => '1');
    if (done)
        return null;
    if (ctx.client.activity.isBackfilling(ctx.guild.id)) {
        return `${emoji('clock_violet')} Still pulling in this server’s history — check back in a few minutes.`;
    }
    void ctx.client.activity.backfill(ctx.guild, 30)
        .then(() => redis.set(key, String(Date.now())).catch(() => undefined))
        .catch(() => undefined);
    return `${emoji('sparkle2_pink')} First look, so I’m reading back through the last 30 days of messages now. `
        + 'Run this again in a few minutes and the history will be filled in.';
}
/** A display name for an id, without failing when someone has left. */
async function nameOf(ctx, userId) {
    const member = ctx.guild.members.cache.get(userId)
        ?? await ctx.guild.members.fetch(userId).catch(() => null);
    if (member)
        return member.displayName;
    const user = await ctx.client.users.fetch(userId).catch(() => null);
    return user?.username ?? 'Unknown';
}
async function rankRows(ctx, rows, format = fmt) {
    return Promise.all(rows.map(async (r, i) => ({
        rank: i + 1,
        name: await nameOf(ctx, r.id),
        value: format(Number(r.total)),
        raw: Number(r.total),
    })));
}
/** rankRows, with each person's picture for the layouts that show one. */
async function rankPeople(ctx, rows, format = fmt) {
    return Promise.all(rows.map(async (r, i) => {
        const member = ctx.guild.members.cache.get(r.id) ?? await ctx.guild.members.fetch(r.id).catch(() => null);
        const user = member?.user ?? await ctx.client.users.fetch(r.id).catch(() => null);
        const url = (member ?? user)?.displayAvatarURL({ size: 128, extension: 'png' });
        return {
            rank: i + 1, name: member?.displayName ?? user?.username ?? 'Unknown', value: format(Number(r.total)), raw: Number(r.total),
            avatar: url ? await fetchImage(url) : null,
        };
    }));
}
const guildIcon = async (ctx) => {
    const url = ctx.guild.iconURL({ size: 128, extension: 'png' });
    return url ? fetchAvatar(url) : null;
};
/* -------------------------------------------------------------- queries */
async function messagesByDay(guildId, since, extra) {
    return db.select({
        day: schema.activityMessages.day,
        total: sql `sum(${schema.activityMessages.count})`,
    }).from(schema.activityMessages)
        .where(and(eq(schema.activityMessages.guildId, guildId), gte(schema.activityMessages.day, since), extra))
        .groupBy(schema.activityMessages.day);
}
async function voiceByDay(guildId, since, extra) {
    return db.select({
        day: schema.activityVoice.day,
        total: sql `sum(${schema.activityVoice.seconds})`,
    }).from(schema.activityVoice)
        .where(and(eq(schema.activityVoice.guildId, guildId), gte(schema.activityVoice.day, since), extra))
        .groupBy(schema.activityVoice.day);
}
async function memberEvents(guildId, since, type) {
    return db.select({
        day: schema.activityMembers.day,
        total: sql `count(*)`,
    }).from(schema.activityMembers)
        .where(and(eq(schema.activityMembers.guildId, guildId), eq(schema.activityMembers.eventType, type), gte(schema.activityMembers.day, since)))
        .groupBy(schema.activityMembers.day);
}
async function topMessagers(guildId, since, limit = 5) {
    return db.select({
        id: schema.activityMessages.userId,
        total: sql `sum(${schema.activityMessages.count})`,
    }).from(schema.activityMessages)
        .where(and(eq(schema.activityMessages.guildId, guildId), gte(schema.activityMessages.day, since)))
        .groupBy(schema.activityMessages.userId)
        .orderBy(desc(sql `sum(${schema.activityMessages.count})`))
        .limit(limit);
}
async function topChannels(guildId, since, limit = 5) {
    return db.select({
        id: schema.activityMessages.channelId,
        total: sql `sum(${schema.activityMessages.count})`,
    }).from(schema.activityMessages)
        .where(and(eq(schema.activityMessages.guildId, guildId), gte(schema.activityMessages.day, since)))
        .groupBy(schema.activityMessages.channelId)
        .orderBy(desc(sql `sum(${schema.activityMessages.count})`))
        .limit(limit);
}
async function topVoice(guildId, since, limit = 5) {
    return db.select({
        id: schema.activityVoice.userId,
        total: sql `sum(${schema.activityVoice.seconds})`,
    }).from(schema.activityVoice)
        .where(and(eq(schema.activityVoice.guildId, guildId), gte(schema.activityVoice.day, since)))
        .groupBy(schema.activityVoice.userId)
        .orderBy(desc(sql `sum(${schema.activityVoice.seconds})`))
        .limit(limit);
}
/** Voice time by channel. Counted since the update that added it, so older time is not in here. */
async function topVoiceChannels(guildId, since, limit = 3) {
    const C = schema.activityVoiceChannels;
    return db.select({ id: C.channelId, total: sql `sum(${C.seconds})` }).from(C)
        .where(and(eq(C.guildId, guildId), gte(C.day, since)))
        .groupBy(C.channelId)
        .orderBy(desc(sql `sum(${C.seconds})`))
        .limit(limit)
        // A database that has not had the new table created yet must not take the card down.
        .catch(() => []);
}
const voiceChannelRows = (ctx, rows) => rows.map((r, i) => ({
    rank: i + 1,
    name: tidyName(ctx.guild.channels.cache.get(r.id)?.name ?? 'deleted channel'),
    value: fmtDuration(Number(r.total)),
    raw: Number(r.total),
}));
const channelRows = (ctx, rows) => rows.map((r, i) => ({
    rank: i + 1,
    // Dividers the card font lacks (│ ┃ ・) are swapped for ones it has, on every layout.
    name: `#${tidyName(ctx.guild.channels.cache.get(r.id)?.name ?? 'deleted')}`,
    value: fmt(Number(r.total)),
    raw: Number(r.total),
}));
/* ---------------------------------------------------------------- views */
/** Every layout but bounty: the top of everything, no chart (statlayouts.js draws them). */
async function buildTopThree(ctx, p, layout) {
    const look = TOP_LAYOUTS[layout] ?? TOP_LAYOUTS.compact;
    const n = look.rows;
    const [members, channels, voice, voiceChannels, msgDays, voiceDays] = await Promise.all([
        topMessagers(ctx.guild.id, p.since, n),
        topChannels(ctx.guild.id, p.since, n),
        topVoice(ctx.guild.id, p.since, n),
        topVoiceChannels(ctx.guild.id, p.since, n),
        // Only the looks with a totals row pay for the two extra sums.
        look.totals ? messagesByDay(ctx.guild.id, p.since) : [],
        look.totals ? voiceByDay(ctx.guild.id, p.since) : [],
    ]);
    const people = look.faces ? rankPeople : rankRows;
    const sum = (rows) => rows.reduce((a, r) => a + Number(r.total ?? 0), 0);
    const data = {
        title: ctx.guild.name,
        avatar: await guildIcon(ctx),
        lookback: periodLabel(p.key),
        view: 'Overview',
        span: SHORT[p.key] ?? p.key,
        messages: { users: await people(ctx, members), channels: channelRows(ctx, channels) },
        voice: { users: await people(ctx, voice, fmtDuration), channels: voiceChannelRows(ctx, voiceChannels) },
        totals: look.totals ? { messages: fmt(sum(msgDays)), voice: fmtTotal(sum(voiceDays)) } : undefined,
    };
    return look.draw(data);
}
/**
 * The server at a glance, in the layout the server picked (`force` draws one regardless, for the
 * preview in the config panel).
 */
async function buildOverview(ctx, p, force = null) {
    let layout = force;
    if (!layout) {
        const saved = await statsConfig(ctx.guild.id);
        layout = LAYOUTS[saved.layout].premium && !(await idsHaveExtra(saved.by, ctx.guild.id, 'stats.layouts')) ? 'board' : saved.layout;
    }
    if (layout === 'board')
        return buildServerBoard(ctx, p);
    if (layout !== 'bounty')
        return buildTopThree(ctx, p, layout);
    const [members, channels, voice, msgDays, voiceDays] = await Promise.all([
        topMessagers(ctx.guild.id, p.since, 5),
        topChannels(ctx.guild.id, p.since, 5),
        topVoice(ctx.guild.id, p.since, 5),
        messagesByDay(ctx.guild.id, p.since),
        voiceByDay(ctx.guild.id, p.since),
    ]);
    return renderTopStats({
        title: ctx.guild.name,
        avatar: await guildIcon(ctx),
        created: ctx.guild.createdAt,
        lookback: periodLabel(p.key),
        messages: { users: await rankRows(ctx, members), channels: channelRows(ctx, channels) },
        voice: { users: await rankRows(ctx, voice, fmtHours) },
        chart: {
            labels: dayLabels(p.dates),
            messages: series(msgDays, p.dates),
            voice: series(voiceDays, p.dates).map((sec) => sec / 3600),
        },
    });
}
/* ------------------------------------------------------------ the boards */
const usDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const WORDS = { '1d': '24 hours', '7d': '7 days', '14d': '14 days', '30d': '30 days', '90d': '90 days', '180d': '6 months' };
/** People who sent a message in the window. */
async function activeMembers(guildId, since) {
    const A = schema.activityMessages;
    const [row] = await db.select({ n: sql `count(distinct ${A.userId})` }).from(A).where(and(eq(A.guildId, guildId), gte(A.day, since)));
    return Number(row?.n ?? 0);
}
/** People who spent time in voice in the window. */
async function voiceMembers(guildId, since) {
    const V = schema.activityVoice;
    const [row] = await db.select({ n: sql `count(distinct ${V.userId})` }).from(V).where(and(eq(V.guildId, guildId), gte(V.day, since)));
    return Number(row?.n ?? 0);
}
/** Messages by hour of the day (UTC) over the window: 24 numbers, or null while nothing has been counted by the hour. */
async function hoursOf(guildId, since) {
    const H = schema.activityHours;
    const rows = await db.select({ hour: H.hour, total: sql `sum(${H.count})` }).from(H)
        .where(and(eq(H.guildId, guildId), gte(H.day, since))).groupBy(H.hour).catch(() => []);
    if (!rows.length)
        return null;
    const out = new Array(24).fill(0);
    for (const r of rows)
        out[Number(r.hour)] = Number(r.total);
    return out;
}
/** What every server board starts with. */
async function boardHead(ctx, p, title, serverFirst = false) {
    const members = ctx.guild.memberCount ?? null;
    const count = members == null ? [] : [[fmtUS(members), true], [` member${members === 1 ? '' : 's'}`]];
    return {
        icon: await guildIcon(ctx),
        title,
        sub: serverFirst ? [['Server stats  •  '], ...count] : [[`${tidyName(ctx.guild.name)}  •  `], ...count],
        range: p.dates.length > 1 ? `${usDay(p.dates[0])} — ${usDay(p.dates.at(-1))}` : usDay(p.dates[0]),
        lookback: WORDS[p.key] ?? p.key,
        dates: p.dates,
    };
}
const fmtUS = (v) => Math.round(Number(v) || 0).toLocaleString('en-US');
async function buildServerBoard(ctx, p) {
    const gid = ctx.guild.id;
    const [members, channels, msgDays, voiceDays, active, inVoice, hours, week] = await Promise.all([
        topMessagers(gid, p.since, 3), topChannels(gid, p.since, 2), messagesByDay(gid, p.since), voiceByDay(gid, p.since),
        activeMembers(gid, p.since), voiceMembers(gid, p.since), hoursOf(gid, p.since), messagesByDay(gid, sinceDays(7)),
    ]);
    const messages = series(msgDays, p.dates);
    const people = await rankPeople(ctx, members);
    return renderServerBoard({
        ...await boardHead(ctx, p, tidyName(ctx.guild.name), true),
        messages,
        today: messages.at(-1) ?? 0,
        last7: week.reduce((n, r) => n + Number(r.total), 0),
        voice: series(voiceDays, p.dates).map((sec) => sec / 3600),
        voiceMembers: inVoice,
        members: ctx.guild.memberCount ?? null,
        active,
        topMembers: people.map((r) => ({ name: r.name, avatar: r.avatar, value: r.raw })),
        topChannels: channels.map((r) => ({ name: ctx.guild.channels.cache.get(r.id)?.name ?? 'deleted-channel', value: Number(r.total) })),
        hours,
    });
}
async function buildMessages(ctx, p) {
    const gid = ctx.guild.id;
    const [msgDays, active, hours] = await Promise.all([messagesByDay(gid, p.since), activeMembers(gid, p.since), hoursOf(gid, p.since)]);
    return renderMessagesBoard({ ...await boardHead(ctx, p, 'Message Activity'), messages: series(msgDays, p.dates), active, hours });
}
async function buildVoice(ctx, p) {
    const gid = ctx.guild.id;
    const [voiceDays, inVoice, top] = await Promise.all([voiceByDay(gid, p.since), voiceMembers(gid, p.since), topVoice(gid, p.since, 1)]);
    const [lead] = await rankPeople(ctx, top);
    return renderVoiceBoard({
        ...await boardHead(ctx, p, 'Voice Activity'),
        voice: series(voiceDays, p.dates).map((sec) => sec / 3600),
        voiceMembers: inVoice,
        top: lead ? { name: lead.name, avatar: lead.avatar, hours: lead.raw / 3600 } : null,
    });
}
/** The message counts worth marking, in order. */
const MILESTONES = [100, 250, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000];
/** One member's board: their messages on a calendar, where they rank, voice, channels and the next milestone. */
async function buildMemberBoard(ctx, member, key) {
    const p = periodFrom(key);
    const gid = ctx.guild.id;
    const A = schema.activityMessages;
    const V = schema.activityVoice;
    // The calendar is the last five weeks, Monday first, whatever the lookback.
    const todayDate = new Date(`${p.dates.at(-1)}T00:00:00Z`);
    const calStart = new Date(todayDate.getTime() - (((todayDate.getUTCDay() + 6) % 7) + 28) * 86_400_000).toISOString().slice(0, 10);
    const widest = [calStart, p.since, sinceDays(7)].sort()[0];
    const mine = and(eq(A.guildId, gid), eq(A.userId, member.id));
    const [days, [allTime], voiceDays, [longest], channels, [server]] = await Promise.all([
        db.select({ day: A.day, total: sql `sum(${A.count})` }).from(A).where(and(mine, gte(A.day, widest))).groupBy(A.day),
        db.select({ n: sql `coalesce(sum(${A.count}), 0)` }).from(A).where(mine),
        voiceByDay(gid, p.since, eq(V.userId, member.id)),
        db.select({ n: sql `coalesce(max(${V.longest}), 0)` }).from(V).where(and(eq(V.guildId, gid), eq(V.userId, member.id), gte(V.day, p.since))),
        db.select({ id: A.channelId, total: sql `sum(${A.count})` }).from(A).where(and(mine, gte(A.day, p.since)))
            .groupBy(A.channelId).orderBy(desc(sql `sum(${A.count})`)).limit(3),
        db.select({ n: sql `coalesce(sum(${A.count}), 0)` }).from(A).where(and(eq(A.guildId, gid), gte(A.day, p.since))),
    ]);
    const byDay = new Map(days.map((r) => [String(r.day).slice(0, 10), Number(r.total)]));
    const inWindow = p.dates.map((d) => byDay.get(d) ?? 0);
    const total = inWindow.reduce((a, b) => a + b, 0);
    const activeDays = inWindow.filter((n) => n > 0).length;
    const voice = series(voiceDays, p.dates).map((sec) => sec / 3600);
    const voiceHours = voice.reduce((a, b) => a + b, 0);
    // The streak runs back from today (or from yesterday, when today has nothing yet); the best is the longest run fetched.
    const every = [];
    for (let t = new Date(`${widest}T00:00:00Z`).getTime(); t <= todayDate.getTime(); t += 86_400_000)
        every.push(byDay.get(new Date(t).toISOString().slice(0, 10)) ?? 0);
    let best = 0, run = 0;
    for (const n of every) {
        run = n > 0 ? run + 1 : 0;
        best = Math.max(best, run);
    }
    let streak = 0;
    for (let i = every.length - (every.at(-1) > 0 ? 1 : 2); i >= 0 && every[i] > 0; i -= 1)
        streak += 1;
    const calendar = [];
    for (let t = new Date(`${calStart}T00:00:00Z`).getTime(); t <= todayDate.getTime(); t += 86_400_000) {
        const date = new Date(t).toISOString().slice(0, 10);
        calendar.push({ date, n: byDay.get(date) ?? 0 });
    }
    // Ranks among the people who were active in the window.
    const moreDays = db.select({ id: A.userId }).from(A).where(and(eq(A.guildId, gid), gte(A.day, p.since)))
        .groupBy(A.userId).having(sql `count(distinct ${A.day}) > ${activeDays}`).as('more_days');
    const [msgRank, voiceRank, [dayRank], of] = await Promise.all([
        rankOf(A, A.count, gid, p.since, total),
        rankOf(V, V.seconds, gid, p.since, Math.round(voiceHours * 3600)),
        activeDays > 0 ? db.select({ n: sql `count(*)` }).from(moreDays) : [null],
        activeMembers(gid, p.since),
    ]);
    const all = Number(allTime?.n ?? 0);
    const next = MILESTONES.find((m) => m > all) ?? Math.ceil((all + 1) / 10_000_000) * 10_000_000;
    const longestSec = Number(longest?.n ?? 0);
    return renderMemberBoard({
        icon: await fetchAvatar(member.displayAvatarURL({ size: 256, extension: 'png' })).catch(() => null),
        title: tidyName(member.displayName),
        sub: member.joinedAt ? [['Member stats  •  joined '], [member.joinedAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }), true]] : [['Member stats']],
        range: p.dates.length > 1 ? `${usDay(p.dates[0])} — ${usDay(p.dates.at(-1))}` : usDay(p.dates[0]),
        lookback: WORDS[p.key] ?? p.key,
        days: p.dates.length,
        total,
        today: inWindow.at(-1) ?? 0,
        last7: every.slice(-7).reduce((a, b) => a + b, 0),
        share: Number(server?.n ?? 0) > 0 ? total / Number(server.n) : 0,
        calendar, active: activeDays, streak, best,
        rank: { messages: msgRank, voice: voiceRank, activeDays: dayRank ? Number(dayRank.n) + 1 : null, of },
        voiceHours,
        // Stretches are only known for time counted since the longest-session update.
        longest: longestSec > 0 ? longestSec / 3600 : voiceHours > 0 ? null : 0,
        voice,
        channels: channels.map((r) => ({ name: ctx.guild.channels.cache.get(r.id)?.name ?? 'deleted-channel', value: Number(r.total) })),
        milestone: { total: all, next, perDay: total / Math.max(p.dates.length, 1) },
    });
}
async function buildMessagesClassic(ctx, p) {
    const [msgs, members, channels] = await Promise.all([
        messagesByDay(ctx.guild.id, p.since),
        topMessagers(ctx.guild.id, p.since),
        topChannels(ctx.guild.id, p.since),
    ]);
    const points = series(msgs, p.dates);
    const total = points.reduce((a, b) => a + b, 0);
    return renderActivity({
        title: 'Messages',
        chartTitle: 'Messages per day',
        subtitle: ctx.guild.name,
        period: periodLabel(p.key),
        avatar: await guildIcon(ctx),
        boxes: [
            { label: 'Total', value: fmt(total), delta: fmtDelta(halfDelta(points)) },
            { label: 'Per day', value: fmt(total / p.dates.length) },
            { label: 'Busiest day', value: fmt(Math.max(...points, 0)) },
        ],
        chart: { labels: dayLabels(p.dates), series: [{ label: 'Messages', points }] },
        lists: [
            { title: 'Top members', rows: await rankRows(ctx, members) },
            { title: 'Top channels', rows: channelRows(ctx, channels) },
        ],
    });
}
async function buildVoiceClassic(ctx, p) {
    const [voice, members] = await Promise.all([
        voiceByDay(ctx.guild.id, p.since),
        topVoice(ctx.guild.id, p.since, 8),
    ]);
    const points = series(voice, p.dates);
    const total = points.reduce((a, b) => a + b, 0);
    return renderActivity({
        title: 'Voice',
        chartTitle: 'Hours in voice per day',
        subtitle: ctx.guild.name,
        period: periodLabel(p.key),
        avatar: await guildIcon(ctx),
        boxes: [
            { label: 'Total time', value: fmtDuration(total) },
            { label: 'Per day', value: fmtDuration(total / p.dates.length) },
            { label: 'People', value: fmt(members.length) },
        ],
        // Charted in hours: seconds would make the axis unreadable.
        chart: {
            labels: dayLabels(p.dates),
            series: [{ label: 'Hours', points: points.map((s) => Math.round((s / 3600) * 10) / 10) }],
        },
        lists: [{ title: 'Most time in voice', rows: await rankRows(ctx, members, fmtDuration) }],
    });
}
async function buildReactions(ctx, p) {
    const [byDay, top] = await Promise.all([
        db.select({
            day: schema.activityReactions.day,
            total: sql `sum(${schema.activityReactions.count})`,
        }).from(schema.activityReactions)
            .where(and(eq(schema.activityReactions.guildId, ctx.guild.id), gte(schema.activityReactions.day, p.since)))
            .groupBy(schema.activityReactions.day),
        db.select({
            id: schema.activityReactions.userId,
            total: sql `sum(${schema.activityReactions.count})`,
        }).from(schema.activityReactions)
            .where(and(eq(schema.activityReactions.guildId, ctx.guild.id), gte(schema.activityReactions.day, p.since)))
            .groupBy(schema.activityReactions.userId)
            .orderBy(desc(sql `sum(${schema.activityReactions.count})`))
            .limit(8),
    ]);
    const points = series(byDay, p.dates);
    const total = points.reduce((a, b) => a + b, 0);
    return renderActivity({
        title: 'Reactions',
        chartTitle: 'Reactions per day',
        subtitle: ctx.guild.name,
        period: periodLabel(p.key),
        avatar: await guildIcon(ctx),
        boxes: [
            { label: 'Total', value: fmt(total), delta: fmtDelta(halfDelta(points)) },
            { label: 'Per day', value: fmt(total / p.dates.length) },
        ],
        chart: { labels: dayLabels(p.dates), series: [{ label: 'Reactions', points }] },
        lists: [{ title: 'Top reactors', rows: await rankRows(ctx, top) }],
    });
}
async function buildGrowth(ctx, p) {
    const [joins, leaves] = await Promise.all([
        memberEvents(ctx.guild.id, p.since, 'join'),
        memberEvents(ctx.guild.id, p.since, 'leave'),
    ]);
    const joinPts = series(joins, p.dates);
    const leavePts = series(leaves, p.dates);
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    const net = sum(joinPts) - sum(leavePts);
    return renderActivity({
        title: 'Member growth',
        chartTitle: 'Joins and leaves',
        subtitle: ctx.guild.name,
        period: periodLabel(p.key),
        avatar: await guildIcon(ctx),
        boxes: [
            { label: 'Joined', value: fmt(sum(joinPts)) },
            { label: 'Left', value: fmt(sum(leavePts)) },
            { label: 'Net', value: fmtDelta(net) },
            { label: 'Members now', value: fmt(ctx.guild.memberCount) },
        ],
        // Two lines: light grey for joins, darker grey for leaves.
        chart: {
            labels: dayLabels(p.dates),
            series: [
                { label: 'Joins', points: joinPts, colour: '#c9d6dc' },
                { label: 'Leaves', points: leavePts, colour: '#7d8b92' },
            ],
        },
    });
}
/** The views the dropdown switches between. `fallback` is the window when none is typed. */
const VIEWS = {
    overview: { label: 'Overview', hint: 'Figures, the activity chart and the top lists', build: buildOverview, fallback: '30d' },
    messages: { label: 'Messages', hint: 'Messages per day, top members and channels', build: buildMessages, fallback: '30d' },
    voice: { label: 'Voice', hint: 'Time in voice per day and who spends the most', build: buildVoice, fallback: '30d' },
    reactions: { label: 'Reactions', hint: 'Reactions per day and the top reactors', build: buildReactions, fallback: '7d' },
    growth: { label: 'Growth', hint: 'Joins against leaves', build: buildGrowth, fallback: '7d' },
};
/* ----------------------------------------------------------- user card */
const USER_NS = 'actuser';
/** The first day of a window that ends today: `1` is today alone, `14` is today and the 13 days before. */
const sinceDays = (days) => new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);

async function fetchImage(url) {
    if (!url)
        return null;
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
        return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
    }
    catch {
        return null;
    }
}

/** How many members out of the tracked ones beat `mine` in the window; null when `mine` is zero. */
async function rankOf(table, valueCol, guildId, since, mine) {
    if (!(mine > 0))
        return null;
    const beaten = db.select({ id: table.userId }).from(table)
        .where(and(eq(table.guildId, guildId), gte(table.day, since)))
        .groupBy(table.userId)
        .having(sql `sum(${valueCol}) > ${mine}`)
        .as('beaten');
    const [row] = await db.select({ n: sql `count(*)` }).from(beaten);
    return Number(row?.n ?? 0) + 1;
}

/**
 * One member, laid out like Statbot's user card. The 1d / 7d / 14d totals are
 * UTC days ending today; the rank, top channel and chart follow the lookback.
 */
async function buildUser(ctx, member, key, mode = 'card') {
    if (mode !== 'chart')
        return buildMemberBoard(ctx, member, key);
    const p = periodFrom(key);
    const guildId = ctx.guild.id;
    const A = schema.activityMessages;
    const V = schema.activityVoice;
    const [s1, s7, s14] = [sinceDays(1), sinceDays(7), sinceDays(14)];
    const widest = [s1, s7, s14, p.since].sort()[0];
    const mine = (col, day) => sql `coalesce(sum(${col}) filter (where ${day}), 0)`;
    const [[msgTotals], [voiceTotals], msgDays, voiceDays, channels] = await Promise.all([
        db.select({
            d1: mine(A.count, sql `${A.day} >= ${s1}`), d7: mine(A.count, sql `${A.day} >= ${s7}`),
            d14: mine(A.count, sql `${A.day} >= ${s14}`), lookback: mine(A.count, sql `${A.day} >= ${p.since}`),
        }).from(A).where(and(eq(A.guildId, guildId), eq(A.userId, member.id), gte(A.day, widest))),
        db.select({
            d1: mine(V.seconds, sql `${V.day} >= ${s1}`), d7: mine(V.seconds, sql `${V.day} >= ${s7}`),
            d14: mine(V.seconds, sql `${V.day} >= ${s14}`), lookback: mine(V.seconds, sql `${V.day} >= ${p.since}`),
        }).from(V).where(and(eq(V.guildId, guildId), eq(V.userId, member.id), gte(V.day, widest))),
        messagesByDay(guildId, p.since, eq(A.userId, member.id)),
        voiceByDay(guildId, p.since, eq(V.userId, member.id)),
        db.select({ id: A.channelId, total: sql `sum(${A.count})` }).from(A)
            .where(and(eq(A.guildId, guildId), eq(A.userId, member.id), gte(A.day, p.since)))
            .groupBy(A.channelId).orderBy(desc(sql `sum(${A.count})`)).limit(1),
    ]);
    const [msgRank, voiceRank] = await Promise.all([
        rankOf(A, A.count, guildId, p.since, Number(msgTotals?.lookback ?? 0)),
        rankOf(V, V.seconds, guildId, p.since, Number(voiceTotals?.lookback ?? 0)),
    ]);
    const role = member.roles?.highest && member.roles.highest.id !== guildId ? member.roles.highest : null;
    const top = channels[0];
    const card = {
        avatar: await fetchAvatar(member.displayAvatarURL({ size: 256, extension: 'png' })),
        name: member.displayName,
        username: member.user.username,
        role: role ? { name: role.name, icon: await fetchImage(role.iconURL({ size: 64, extension: 'png' })) } : null,
        created: member.user.createdAt,
        joined: member.joinedAt,
        rank: { message: msgRank, voice: voiceRank },
        messages: { '1d': Number(msgTotals?.d1 ?? 0), '7d': Number(msgTotals?.d7 ?? 0), '14d': Number(msgTotals?.d14 ?? 0) },
        voice: { '1d': Number(voiceTotals?.d1 ?? 0) / 3600, '7d': Number(voiceTotals?.d7 ?? 0) / 3600, '14d': Number(voiceTotals?.d14 ?? 0) / 3600 },
        channel: top ? { name: ctx.guild.channels.cache.get(top.id)?.name ?? 'deleted-channel', count: Number(top.total) } : null,
        chart: { messages: series(msgDays, p.dates), voice: series(voiceDays, p.dates).map((sec) => sec / 3600) },
        lookback: periodLabel(key),
    };
    return mode === 'chart' ? renderUserChart(card) : renderUserStats(card);
}

/** Chart, clock and refresh: the same three buttons Statbot puts under its user card. */
/**
 * Four icon buttons under a member's board (hesis, 2026-11-27, from a screenshot of another bot's row): refresh,
 * the chart, the board, and the lookback. The one for what is showing is greyed out.
 */
function userControls(owner, target, key, mode) {
    const id = (action) => cid.build(USER_NS, action, owner, target, key, mode);
    const b = (action, icon, off = false) => new ButtonBuilder().setCustomId(id(action)).setEmoji(emoji(icon)).setStyle(ButtonStyle.Secondary).setDisabled(off);
    return [new ActionRowBuilder().addComponents(b('refresh', 'gi_reset'), b('chart', 'gi_stats', mode === 'chart'), b('board', 'gi_layout', mode !== 'chart'), b('clock', 'gi_clock'))];
}

/* ------------------------------------------------------------- controls */
const NAV_NS = 'actstats';
/**
 * The dropdown, then the clock and refresh buttons. The clock steps the
 * lookback through 1, 7, 14 and 30 days. Every id carries who ran the
 * command, the view and the window, so a click needs no stored state.
 */
const VIEW_ICONS = { overview: 'gi_stats', messages: 'gi_chat', voice: 'gi_music', reactions: 'gi_heart', growth: 'gi_users' };
const SHORT = { '1d': '24 hours', '7d': '7 days', '14d': '14 days', '30d': '30 days', '90d': '90 days', '180d': '6 months' };
/** A select option's emoji has to be an object, not the `<:name:id>` text. */
function emojiObject(value) {
    const custom = String(value).match(/^<(a?):(\w+):(\d+)>$/);
    return custom ? { id: custom[3], name: custom[2], animated: custom[1] === 'a' } : { name: String(value) };
}
/**
 * The view menu, then the lookback (the clock: 1, 7, 14, 30 days, and 90 / 180 with Premium) and refresh.
 * Every id carries who ran the command, the view and the window, so a click needs no stored state.
 */
function controls(owner, view, key) {
    const id = (action) => cid.build(NAV_NS, action, owner, view, key);
    const b = (action, icon, off = false) => new ButtonBuilder().setCustomId(id(action)).setEmoji(emoji(icon)).setStyle(ButtonStyle.Secondary).setDisabled(off);
    // Refresh, the next chart (messages, voice, reactions, growth), back to the board, and the lookback.
    return [new ActionRowBuilder().addComponents(b('refresh', 'gi_reset'), b('chart', 'gi_stats'), b('board', 'gi_layout', view === 'overview'), b('clock', 'gi_clock'))];
}
/** The order the chart button steps through. */
const CHART_ORDER = ['messages', 'voice', 'reactions', 'growth'];
/* --------------------------------------------------------------- config */
const CFG_NS = 'actcfg';
const STATS_CONFIG_OPTIONS = [
    { name: 'layout', description: premiumOff() ? 'How the server stats card looks' : 'How the server stats card looks (every layout but Rival is Premium)', choices: Object.entries(LAYOUTS).map(([value, l]) => ({ name: l.premium ? starText(`${l.label} (Premium)`) : l.label, value })), aliases: ['style', 'look'] },
    { name: 'period', description: 'The lookback the card opens on', choices: DEFAULT_PERIODS.map((value) => ({ name: SHORT[value], value })), aliases: ['lookback', 'days'] },
];
/** Saves a server's layout and/or opening lookback and returns what is now in force. */
async function saveStatsConfig(guildId, patch) {
    const next = { ...await statsConfig(guildId), ...patch };
    // getGuildConfig creates the server's row when it has none yet, so the update has something to hit.
    await getGuildConfig(guildId);
    await db.update(schema.guilds).set({ statsCard: { layout: next.layout, period: next.period, by: next.by ?? null }, updatedAt: new Date() })
        .where(eq(schema.guilds.id, guildId));
    await invalidateGuild(guildId).catch(() => undefined);
    return next;
}
const openingPeriod = (cfg) => cfg.period ?? VIEWS.overview.fallback;
/** Two menus: the layout, and the lookback the card opens on. The current choice is the one shown. */
function configControls(owner, cfg) {
    const layout = new StringSelectMenuBuilder()
        .setCustomId(cid.build(CFG_NS, 'layout', owner))
        .addOptions(Object.entries(LAYOUTS).map(([id, l]) => ({ label: `Layout: ${l.label}${l.premium && !premiumOff() ? ' ⭐' : ''}`, value: id, description: `${l.premium && !premiumOff() ? 'Premium · ' : ''}${l.hint}`.slice(0, 100), emoji: emojiObject(emoji('gi_layout')), default: id === cfg.layout })));
    const period = new StringSelectMenuBuilder()
        .setCustomId(cid.build(CFG_NS, 'period', owner))
        .addOptions(DEFAULT_PERIODS.map((key) => ({ label: `Opens on: ${SHORT[key]}`, value: key, emoji: emojiObject(emoji('gi_clock')), default: key === openingPeriod(cfg) })));
    return [new ActionRowBuilder().addComponents(layout), new ActionRowBuilder().addComponents(period)];
}
/** The config panel: the card exactly as `/server stats` will draw it, with the two menus under it. */
async function configPanel(ctx, owner, cfg) {
    const png = await buildOverview(ctx, periodFrom(openingPeriod(cfg)), cfg.layout);
    return { files: [new AttachmentBuilder(png, { name: 'activity.png' })], components: configControls(owner, cfg) };
}
const runServerStats = async (ctx) => sendView(ctx, 'overview', await periodFor(ctx, (await statsConfig(ctx.guild.id)).period ?? VIEWS.overview.fallback));
const statsConfigCommand = {
    name: 'config', aliases: ['layout', 'style', 'setup'], module: 'Utility',
    description: 'Pick the layout of the server stats card and the lookback it opens on',
    usage: 'server stats config [rival|compact|avatars|podium|bars|midnight|light] [1d|7d|14d|30d]',
    examples: ['server stats config', 'server stats config podium', 'server stats config bars 30d'],
    userPermissions: [PermissionFlagsBits.ManageGuild],
    slashOptions: STATS_CONFIG_OPTIONS,
    execute: async (ctx) => {
        const o = await readCommandOptions(ctx, STATS_CONFIG_OPTIONS);
        // Typed without flags: `server stats config compact 30d`.
        const words = ctx.interaction?.isChatInputCommand?.() ? [] : ctx.args.map((a) => String(a).toLowerCase()).filter((a) => !a.startsWith('--'));
        const layout = o.layout ?? words.find((w) => LAYOUTS[w]);
        const period = o.period ?? words.find((w) => DEFAULT_PERIODS.includes(w));
        const unknown = words.find((w) => !LAYOUTS[w] && !PERIODS[w]);
        if (unknown && !layout && !period)
            throw new UsageError(`There is no layout called "${unknown}".`, `Pick one of: ${Object.keys(LAYOUTS).join(', ')}. The lookback can be ${DEFAULT_PERIODS.join(', ')}.`);
        if (layout && LAYOUTS[layout].premium)
            await needExtra(ctx, 'stats.layouts');
        const cfg = layout || period
            ? await saveStatsConfig(ctx.guild.id, { ...(layout ? { layout, by: ctx.author.id } : {}), ...(period ? { period } : {}) })
            : await statsConfig(ctx.guild.id);
        return ctx.send(await configPanel(ctx, ctx.author.id, cfg));
    },
};
/**
 * `server stats` and `server stats config`, mounted under the server command (stats.js). A function,
 * not a constant: the registry would take an exported command object for a command of its own.
 */
export function serverStatsGroup() {
    return {
        name: 'stats', aliases: ['topstats'], module: 'Utility',
        description: 'Top members, channels and voice, with buttons to switch view',
        usage: 'server stats [1d|7d|14d|30d] (premium: 90d, 180d)',
        examples: ['server stats', 'server stats 30d', 'server stats config'],
        cooldown: { uses: 3, windowMs: 20_000, scope: 'guild' },
        // On the slash menu the card itself is `/server stats view`, beside `/server stats config`.
        slashRunName: 'view',
        execute: runServerStats,
        subcommands: { config: statsConfigCommand },
    };
}
export function registerActivityNav(client) {
    client.registerComponent({
        namespace: CFG_NS,
        async execute(interaction, [action, owner]) {
            if (!interaction.guild || !interaction.isStringSelectMenu())
                return;
            if (interaction.user.id !== owner || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
                await interaction.reply({
                    content: `${emoji('warn2_amber')} Only whoever opened this, with Manage Server, can change the stats layout.`,
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }
            const value = interaction.values[0];
            const patch = action === 'layout' && LAYOUTS[value] ? { layout: value, by: interaction.user.id }
                : action === 'period' && DEFAULT_PERIODS.includes(value) ? { period: value } : null;
            if (!patch)
                return;
            if (patch.layout && LAYOUTS[patch.layout].premium && !(await interactionHasExtra(interaction, 'stats.layouts'))) {
                await interaction.reply(extraReply('stats.layouts'));
                return;
            }
            await interaction.deferUpdate();
            const cfg = await saveStatsConfig(interaction.guild.id, patch);
            await interaction.editReply({ ...await configPanel({ guild: interaction.guild, client: interaction.client }, owner, cfg), attachments: [] });
            await interaction.followUp({
                content: `${emoji('check2_green')} Saved. \`/server stats\` now uses the **${LAYOUTS[cfg.layout].label}** layout and opens on the last **${SHORT[openingPeriod(cfg)]}**.`,
                flags: MessageFlags.Ephemeral,
            }).catch(() => undefined);
        },
    });
    client.registerComponent({
        namespace: USER_NS,
        async execute(interaction, [action, owner, target, key, mode]) {
            if (!interaction.guild)
                return;
            if (interaction.user.id !== owner) {
                await interaction.reply({
                    content: `${emoji('warn2_amber')} These controls belong to whoever ran the command. Run it yourself to get your own.`,
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }
            const member = await interaction.guild.members.fetch(target).catch(() => null);
            if (!member) {
                await interaction.reply({ content: `${emoji('warn2_amber')} That member is no longer in this server.`, flags: MessageFlags.Ephemeral });
                return;
            }
            let window = PERIODS[key] ? key : '14d';
            let view = mode === 'chart' ? 'chart' : 'card';
            if (action === 'clock')
                window = nextPeriod(window, await interactionPremium(interaction));
            else if (action === 'chart')
                view = 'chart';
            else if (action === 'board')
                view = 'card';
            await interaction.deferUpdate();
            const png = await buildUser({ guild: interaction.guild, client: interaction.client }, member, window, view);
            await interaction.editReply({
                files: [new AttachmentBuilder(png, { name: 'activity.png' })],
                attachments: [],
                components: userControls(owner, target, window, view),
            });
        },
    });
    client.registerComponent({
        namespace: NAV_NS,
        async execute(interaction, [action, owner, view, key]) {
            if (!interaction.guild)
                return;
            if (interaction.user.id !== owner) {
                await interaction.reply({
                    content: `${emoji('warn2_amber')} These controls belong to whoever ran the command. Run it yourself to get your own.`,
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }
            let current = VIEWS[view] ? view : 'overview';
            let window = PERIODS[key] ? key : VIEWS[current].fallback;
            if (action === 'view' && interaction.isStringSelectMenu() && VIEWS[interaction.values[0]]) {
                current = interaction.values[0];
            }
            else if (action === 'clock') {
                window = nextPeriod(window, await interactionPremium(interaction));
            }
            else if (action === 'chart') {
                current = CHART_ORDER[(CHART_ORDER.indexOf(current) + 1) % CHART_ORDER.length];
            }
            else if (action === 'board') {
                current = 'overview';
            }
            await interaction.deferUpdate();
            const png = await VIEWS[current].build({ guild: interaction.guild, client: interaction.client }, periodFrom(window));
            await interaction.editReply({
                files: [new AttachmentBuilder(png, { name: 'activity.png' })],
                attachments: [],
                components: controls(owner, current, window),
            });
        },
    });
}
/* ------------------------------------------------------------- commands */
/**
 * `stats` since 2026-11-27 (hesis: "put it under stats not community, like /stats user, /stats server, /stats
 * voice"); it was `activity`, which still works when typed. `,stats` alone is the server board.
 */
export const activity = defineCommand({
    name: 'stats',
    aliases: ['activity', 'serverstats', 'activitystats'],
    module: 'Utility',
    description: 'Server, member, message and voice stats, each drawn as one board',
    usage: 'stats [server|user|messages|voice] [1d|7d|14d|30d]',
    examples: ['stats server', 'stats user @someone 30d', 'stats voice', 'stats messages 7d'],
    // Typed alone it is the server board; on the slash menu that is `/stats server`, so no `/stats run`.
    execute: runServerStats,
    slashRun: false,
    cooldown: { uses: 3, windowMs: 20_000, scope: 'guild' },
    subcommands: {
        backfill: {
            name: 'backfill', aliases: ['rebuild', 'history'], module: 'Utility',
            description: 'Read back through past messages to fill in the stats',
            usage: 'stats backfill [days]',
            examples: ['stats backfill 30'],
            userPermissions: [PermissionFlagsBits.ManageGuild],
            botPermissions: [PermissionFlagsBits.ReadMessageHistory],
            cooldown: { uses: 1, windowMs: 10 * 60_000, scope: 'guild' },
            execute: async (ctx) => {
                const days = Math.min(Math.max(Number.parseInt(ctx.args[0] ?? '30', 10) || 30, 1), (await ctx.premium()).any ? 180 : 90);
                if (ctx.client.activity.isBackfilling(ctx.guild.id)) {
                    throw new UsageError('A backfill is already running for this server.');
                }
                await ctx.reply(`${emoji('clock_violet')} Reading back through **${days}** days — progress below.`);
                // A plain channel message, not the interaction: a big server can take
                // longer than the fifteen minutes an interaction token lives for.
                const status = await ctx.channel.send(`${emoji('search_blue')} Starting…`).catch(() => null);
                let lastEdit = 0;
                try {
                    const result = await ctx.client.activity.backfill(ctx.guild, days, (done, total, counted) => {
                        // Edit at most every few seconds; Discord rate-limits message edits.
                        if (Date.now() - lastEdit < 3000 && done !== total)
                            return;
                        lastEdit = Date.now();
                        void status?.edit(`${emoji('search_blue')} Channel **${done}** of **${total}** · `
                            + `**${counted.toLocaleString('en-GB')}** messages counted so far`).catch(() => undefined);
                    });
                    await redis.set(`bounty:activity:backfilled:${ctx.guild.id}`, String(Date.now())).catch(() => undefined);
                    await status?.edit([
                        `${emoji('check2_green')} **History rebuilt** — last ${days} days`,
                        `${emoji('chart_green')} **${result.messages.toLocaleString('en-GB')}** messages across **${result.channels}** channels`,
                        `${emoji('invite_pink')} **${result.joins.toLocaleString('en-GB')}** joins from the member list`,
                        result.skipped
                            ? `-# ${result.skipped} very busy channel${result.skipped === 1 ? ' was' : 's were'} capped at 10,000 messages`
                            : null,
                        '-# Voice time and people who left cannot be recovered — Discord keeps no record of them.',
                    ].filter(Boolean).join('\n')).catch(() => undefined);
                }
                catch (err) {
                    await status?.edit(`${emoji('warn2_amber')} **Backfill stopped** — ${err.message}`)
                        .catch(() => undefined);
                }
                return undefined;
            },
        },
        server: {
            name: 'server', aliases: ['overview'], module: 'Utility',
            description: 'The server board: messages, voice, members, top members and channels, busiest hour',
            usage: 'stats server [1d|7d|14d|30d] (premium: 90d, 180d)',
            execute: runServerStats,
        },
        user: {
            name: 'user', aliases: ['member'], module: 'Utility',
            description: 'One member: a calendar of their messages, their ranks, voice, channels and next milestone',
            usage: 'stats user [user] [1d|7d|14d|30d] (premium: 90d, 180d)',
            execute: async (ctx) => {
                const p = await periodFor(ctx, '30d');
                const member = await ctx.resolveMember(0).catch(() => null)
                    ?? ctx.member;
                const png = await buildUser(ctx, member, p.key);
                const note = await ensureHistory(ctx);
                const sent = await ctx.send({
                    files: [new AttachmentBuilder(png, { name: 'activity.png' })],
                    components: userControls(ctx.author.id, member.id, p.key, 'card'),
                });
                if (note)
                    await ctx.channel.send(note).catch(() => undefined);
                return sent;
            },
        },
        messages: {
            name: 'messages', aliases: ['msgs'], module: 'Utility',
            description: 'Messages against the daily average, the busiest and quietest day and hour',
            usage: 'stats messages [1d|7d|14d|30d] (premium: 90d, 180d)',
            execute: async (ctx) => sendView(ctx, 'messages', await periodFor(ctx, VIEWS.messages.fallback)),
        },
        voice: {
            name: 'voice', aliases: ['vc'], module: 'Utility',
            description: 'Hours in voice, days with voice, the top member and the busiest days',
            usage: 'stats voice [1d|7d|14d|30d] (premium: 90d, 180d)',
            execute: async (ctx) => sendView(ctx, 'voice', await periodFor(ctx, VIEWS.voice.fallback)),
        },
        channel: {
            name: 'channel', module: 'Utility',
            description: 'Activity in one channel',
            usage: 'stats channel <#channel> [1d|7d|30d] (premium: 90d, 180d)',
            execute: async (ctx) => {
                const p = await periodFor(ctx);
                const id = ctx.args[0]?.match(/\d{17,20}/)?.[0] ?? ctx.channel.id;
                const channel = ctx.guild.channels.cache.get(id);
                if (!channel)
                    throw new UsageError('That channel is not in this server.');
                const whereChannel = eq(schema.activityMessages.channelId, id);
                const [msgs, members] = await Promise.all([
                    messagesByDay(ctx.guild.id, p.since, whereChannel),
                    db.select({
                        id: schema.activityMessages.userId,
                        total: sql `sum(${schema.activityMessages.count})`,
                    }).from(schema.activityMessages)
                        .where(and(eq(schema.activityMessages.guildId, ctx.guild.id), whereChannel, gte(schema.activityMessages.day, p.since)))
                        .groupBy(schema.activityMessages.userId)
                        .orderBy(desc(sql `sum(${schema.activityMessages.count})`))
                        .limit(8),
                ]);
                const points = series(msgs, p.dates);
                const total = points.reduce((a, b) => a + b, 0);
                const png = await renderActivity({
                    title: `#${channel.name}`,
                    chartTitle: 'Messages per day',
                    subtitle: ctx.guild.name,
                    period: periodLabel(p.key),
                    avatar: await guildIcon(ctx),
                    boxes: [
                        { label: 'Messages', value: fmt(total), delta: fmtDelta(halfDelta(points)) },
                        { label: 'Per day', value: fmt(total / p.dates.length) },
                        { label: 'Posters', value: fmt(members.length) },
                    ],
                    chart: { labels: dayLabels(p.dates), series: [{ label: 'Messages', points }] },
                    lists: [{ title: 'Most active here', rows: await rankRows(ctx, members) }],
                });
                return send(ctx, png);
            },
        },
        reactions: {
            name: 'reactions', aliases: ['reacts'], module: 'Utility',
            description: 'Who reacts the most',
            usage: 'stats reactions [1d|7d|14d|30d] (premium: 90d, 180d)',
            execute: async (ctx) => sendView(ctx, 'reactions', await periodFor(ctx, VIEWS.reactions.fallback)),
        },
        growth: {
            name: 'growth', module: 'Utility',
            description: 'Joins against leaves over time',
            usage: 'stats growth [1d|7d|14d|30d] (premium: 90d, 180d)',
            execute: async (ctx) => sendView(ctx, 'growth', await periodFor(ctx, VIEWS.growth.fallback)),
        },
    },
});
//# sourceMappingURL=activity.js.map