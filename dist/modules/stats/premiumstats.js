/**
 * Premium extras for the server stats commands (`,server info/members/growth/joins`).
 *
 * Nothing here is a command. stats.js asks `await ctx.premium()` and, for premium people or servers, adds:
 *   - members: 90-day and yearly movement, how many recent joiners stayed, the busiest hour and weekday
 *     for joins, new-account joins, the daily average and when the next member milestone lands
 *   - growth:  30 days instead of 14, drawn as a chart (member line, join and leave bars)
 *   - joins:   40 rows instead of 15, each with the account's age and a flag on brand-new accounts;
 *              leaves show how long the person stayed
 *   - info:    a server health block (slots used, boost progress, online share, bot share, safety settings)
 *
 * Everything reads the member_events ledger bounty already keeps, so it costs no new tracking.
 */
import { premiumOff } from '../../core/premium.js';
import { AttachmentBuilder, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { ts } from '../../core/branding.js';
import { emoji } from '../../core/emoji.js';
import { renderGrowthChart } from '../../core/growthchart.js';

const DAY = 86_400_000;
export const daysAgo = (n) => new Date(Date.now() - n * DAY);
const n = (v) => Number(v ?? 0);
const fmt = (v) => Math.round(v).toLocaleString('en-GB');
const signed = (v) => (v > 0 ? `+${fmt(v)}` : fmt(v));
/** When a Discord account was made, read straight out of its ID. */
export const createdAt = (id) => Number(BigInt(id) >> 22n) + 1_420_070_400_000;
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MILESTONES = [50, 100, 250, 500, 1000, 2500, 5000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000];
const ev = schema.memberEvents;

/** How long ago, said simply: "3 days", "5 months", "2 years". */
export function ageWords(ms) {
    const d = Math.floor(ms / DAY);
    if (d < 1)
        return `${Math.max(1, Math.floor(ms / 3_600_000))}h`;
    if (d < 60)
        return `${d}d`;
    if (d < 730)
        return `${Math.floor(d / 30.4)}mo`;
    return `${Math.floor(d / 365.25)}y`;
}

async function windowCounts(guildId, since) {
    const [row] = await db.select({
        joins: sql `count(*) filter (where ${ev.kind} = 'join')`,
        leaves: sql `count(*) filter (where ${ev.kind} = 'leave')`,
    }).from(ev).where(and(eq(ev.guildId, guildId), gte(ev.at, since)));
    return { joins: n(row?.joins), leaves: n(row?.leaves), net: n(row?.joins) - n(row?.leaves) };
}

/* ------------------------------------------------------------ members */

/** The extra fields `,server members` gets with premium. */
export async function memberInsights(guild) {
    const since30 = daysAgo(30);
    const since90 = daysAgo(90);
    const [q90, q365, month, joins30, leaves30, hours, weekdays, joins7] = await Promise.all([
        windowCounts(guild.id, since90),
        windowCounts(guild.id, daysAgo(365)),
        windowCounts(guild.id, since30),
        db.select({ userId: ev.userId, at: ev.at }).from(ev).where(and(eq(ev.guildId, guild.id), eq(ev.kind, 'join'), gte(ev.at, since30))),
        db.select({ userId: ev.userId, at: ev.at }).from(ev).where(and(eq(ev.guildId, guild.id), eq(ev.kind, 'leave'), gte(ev.at, since30))),
        db.select({ k: sql `extract(hour from ${ev.at})::int`, c: sql `count(*)` }).from(ev)
            .where(and(eq(ev.guildId, guild.id), eq(ev.kind, 'join'), gte(ev.at, since90))).groupBy(sql `1`),
        db.select({ k: sql `extract(isodow from ${ev.at})::int`, c: sql `count(*)` }).from(ev)
            .where(and(eq(ev.guildId, guild.id), eq(ev.kind, 'join'), gte(ev.at, since90))).groupBy(sql `1`),
        db.select({ userId: ev.userId, at: ev.at }).from(ev).where(and(eq(ev.guildId, guild.id), eq(ev.kind, 'join'), gte(ev.at, daysAgo(7)))),
    ]);

    // Stayed: joined in the last 30 days and did not leave after joining.
    const lastLeave = new Map();
    for (const l of leaves30)
        lastLeave.set(l.userId, Math.max(lastLeave.get(l.userId) ?? 0, new Date(l.at).getTime()));
    const joiners = new Map();
    for (const j of joins30)
        joiners.set(j.userId, Math.max(joiners.get(j.userId) ?? 0, new Date(j.at).getTime()));
    let stayed = 0;
    for (const [id, at] of joiners)
        if (!((lastLeave.get(id) ?? 0) > at))
            stayed++;
    const retention = joiners.size ? Math.round((stayed / joiners.size) * 100) : null;

    const top = (rows) => rows.reduce((best, r) => (n(r.c) > n(best?.c) ? r : best), null);
    const hour = top(hours);
    const day = top(weekdays);
    const fresh = joins7.filter((j) => new Date(j.at).getTime() - createdAt(j.userId) < 7 * DAY).length;

    const perDay = month.net / 30;
    const next = MILESTONES.find((m) => m > guild.memberCount);
    let milestone = next ? `**${fmt(next)}** members: ` : null;
    if (milestone)
        milestone += perDay > 0.05 ? `about ${ts(new Date(Date.now() + ((next - guild.memberCount) / perDay) * DAY), 'D')} at this pace` : 'not on the way yet at this pace';

    return [
        { name: `${emoji('crown')} 90 days`, value: `+${fmt(q90.joins)} / −${fmt(q90.leaves)}\n**${signed(q90.net)}**`, inline: true },
        { name: `${emoji('crown')} 1 year`, value: `+${fmt(q365.joins)} / −${fmt(q365.leaves)}\n**${signed(q365.net)}**`, inline: true },
        { name: `${emoji('crown')} Daily average`, value: `**${signed(Math.round(perDay * 10) / 10)}** a day\n-# last 30 days`, inline: true },
        {
            name: premiumOff() ? 'Insights' : `${emoji('crown')} Premium insights`,
            value: [
                retention === null ? 'Retention: nobody joined in the last 30 days' : `**${retention}%** of the ${fmt(joiners.size)} people who joined in the last 30 days are still here`,
                hour ? `Busiest hour for joins: **${String(hour.k).padStart(2, '0')}:00 UTC** · busiest day: **${WEEKDAYS[(n(day?.k) || 1) - 1]}**` : null,
                `New accounts (under a week old) joining this week: **${fresh}**${fresh >= 5 ? ` ${emoji('warn2_amber')}` : ''}`,
                milestone ? `Next milestone · ${milestone}` : null,
            ].filter(Boolean).join('\n'),
        },
    ];
}

/* ------------------------------------------------------------- growth */

/** `,server growth` for premium: 30 days as a chart, with the member count worked back from today. */
export async function growthChart(guild, days = 30) {
    const first = new Date(Date.now() - (days - 1) * DAY);
    first.setUTCHours(0, 0, 0, 0);
    const rows = await db.select({
        day: sql `date_trunc('day', ${ev.at})::date::text`,
        joins: sql `count(*) filter (where ${ev.kind} = 'join')`,
        leaves: sql `count(*) filter (where ${ev.kind} = 'leave')`,
    }).from(ev).where(and(eq(ev.guildId, guild.id), gte(ev.at, first))).groupBy(sql `1`).orderBy(sql `1`);
    const byDay = new Map(rows.map((r) => [r.day, { joins: n(r.joins), leaves: n(r.leaves) }]));
    const dates = [];
    for (let i = days - 1; i >= 0; i--)
        dates.push(new Date(Date.now() - i * DAY).toISOString().slice(0, 10));
    // End-of-day member counts, walking back from today's real count.
    let members = guild.memberCount;
    const series = [];
    for (let i = dates.length - 1; i >= 0; i--) {
        const d = byDay.get(dates[i]) ?? { joins: 0, leaves: 0 };
        series.unshift({ date: dates[i], ...d, members });
        members -= d.joins - d.leaves;
    }
    const totals = series.reduce((a, d) => ({ joins: a.joins + d.joins, leaves: a.leaves + d.leaves }), { joins: 0, leaves: 0 });
    const best = series.reduce((a, d) => (d.joins - d.leaves > a.joins - a.leaves ? d : a), series[0]);
    const png = await renderGrowthChart({
        title: `${guild.name} · growth`,
        subtitle: `Last ${days} days · +${fmt(totals.joins)} joined · −${fmt(totals.leaves)} left · net ${signed(totals.joins - totals.leaves)}`,
        days: series.map((d) => ({ label: new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }), joins: d.joins, leaves: d.leaves, members: d.members })),
    });
    return { png, totals, best, hasData: rows.length > 0 };
}

/** The chart as a ready message (Components V2 card with the image). */
export async function growthMessage(ctx) {
    const { png, totals, best, hasData } = await growthChart(ctx.guild, 30);
    const card = new ContainerBuilder()
        .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://growth.png')))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent([
            hasData ? `${emoji('chart')} **${signed(totals.joins - totals.leaves)}** in 30 days · best day ${best && best.joins - best.leaves > 0 ? `**${new Date(`${best.date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}** (${signed(best.joins - best.leaves)})` : 'none yet'}` : `${emoji('chart')} Not much history yet. The chart fills in as people join and leave.`,
            premiumOff() ? '-# Growth chart · counts start from when rival joined' : `-# ${emoji('crown')} Premium growth chart · counts start from when rival joined`,
        ].join('\n')));
    return { flags: MessageFlags.IsComponentsV2, components: [card], files: [new AttachmentBuilder(png, { name: 'growth.png' })], allowedMentions: { parse: [] } };
}

/* -------------------------------------------------------------- joins */

/** `,server joins` for premium: 40 rows, account age, new-account flags. */
export async function joinRows(guild, kind = 'join', since) {
    return db.select().from(ev).where(and(eq(ev.guildId, guild.id), eq(ev.kind, kind), gte(ev.at, since))).orderBy(desc(ev.at)).limit(40);
}
export function joinLine(r) {
    const age = new Date(r.at).getTime() - createdAt(r.userId);
    const flag = age < 7 * DAY ? ` ${emoji('warn2_amber')} **new account**` : '';
    return `<@${r.userId}> · ${ts(r.at)} · account ${ageWords(age)} old${flag}`;
}
/** How long someone who left had been here (their last join before leaving). */
export async function stayedFor(guildId, rows) {
    const ids = [...new Set(rows.map((r) => r.userId))];
    if (!ids.length)
        return new Map();
    const joins = await db.select({ userId: ev.userId, at: ev.at }).from(ev)
        .where(and(eq(ev.guildId, guildId), eq(ev.kind, 'join'), sql `${ev.userId} in (${sql.join(ids.map((id) => sql `${id}`), sql `, `)})`));
    const out = new Map();
    for (const r of rows) {
        const left = new Date(r.at).getTime();
        const before = joins.filter((j) => j.userId === r.userId && new Date(j.at).getTime() <= left).map((j) => new Date(j.at).getTime());
        if (before.length)
            out.set(`${r.userId}:${left}`, left - Math.max(...before));
    }
    return out;
}

/* --------------------------------------------------------------- info */

const EMOJI_SLOTS = [50, 100, 150, 250];
const STICKER_SLOTS = [5, 15, 30, 60];
const BOOSTS_FOR = [0, 2, 7, 14];

/** The server health block `,server info` gets with premium. */
export function healthField(guild, members) {
    const tier = guild.premiumTier ?? 0;
    const boosts = guild.premiumSubscriptionCount ?? 0;
    const emojiSlots = EMOJI_SLOTS[tier] ?? 50;
    const animated = guild.emojis.cache.filter((e) => e.animated).size;
    const still = guild.emojis.cache.size - animated;
    const nextTier = tier < 3 ? `${Math.max(BOOSTS_FOR[tier + 1] - boosts, 0)} more for level ${tier + 1}` : 'max level';
    const total = members.size || guild.memberCount;
    const bots = members.filter((m) => m.user.bot).size;
    const online = members.filter((m) => m.presence && m.presence.status !== 'offline').size;
    const freshCount = members.filter((m) => !m.user.bot && m.joinedTimestamp && m.joinedTimestamp - createdAt(m.id) < 7 * DAY).size;
    const noAvatar = members.filter((m) => !m.user.bot && !m.user.avatar).size;
    const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '0%');
    return {
        name: `${emoji('crown')} Server health`,
        value: [
            `Emoji slots: **${still}/${emojiSlots}** still · **${animated}/${emojiSlots}** animated · stickers **${guild.stickers.cache.size}/${STICKER_SLOTS[tier] ?? 5}**`,
            `Boosts: **${boosts}** · level ${tier} · ${nextTier}`,
            `Online now: **${pct(online, total)}** · bots: **${pct(bots, total)}** · no avatar: **${fmt(noAvatar)}** · joined on a week-old account: **${fmt(freshCount)}**`,
            `Roles **${guild.roles.cache.size - 1}/250** · channels **${guild.channels.cache.size}/500** · 2FA for mods: **${guild.mfaLevel ? 'on' : 'off'}** · content filter: **${['off', 'no roles', 'everyone'][guild.explicitContentFilter] ?? 'off'}**`,
        ].join('\n'),
    };
}
