/**
 * `,server info`, `,server members`, `,server joins`, `,server growth`, `,counters …`
 *
 * Everything time-based reads the member_events ledger rather than counting
 * members live, because Discord will not tell you who joined yesterday — only
 * who is here now.
 */
import { premiumOff } from '../../../core/premium.js';
import { headcount } from '../../../core/members.js';
import { ChannelType, Events, GuildVerificationLevel, PermissionFlagsBits, Routes } from 'discord.js';
import { and, count, desc, eq, gte, sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { db, schema } from '../../../db/index.js';
import { card, statBlock, ts } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { logger } from '../../../core/logger.js';
import { consume } from '../../../core/cache.js';
import { fakePermsGroup } from '../../moderation/fakeperms.js';
import { automodGroup } from '../../moderation/automod.js';
import { autoresponderGroup } from '../../utility/autoresponder.js';
import { addShortcuts } from '../../../core/registry.js';
import { premiumHint } from '../../../core/premiumgate.js';
import * as premiumStats from '../premiumstats.js';
import { serverStatsGroup } from './activity.js';
/** Counts joins and leaves inside a window, in one round trip. */
async function windowCounts(guildId, since) {
    const [row] = await db
        .select({
        joins: sql `count(*) filter (where ${schema.memberEvents.kind} = 'join')`,
        leaves: sql `count(*) filter (where ${schema.memberEvents.kind} = 'leave')`,
    })
        .from(schema.memberEvents)
        .where(and(eq(schema.memberEvents.guildId, guildId), gte(schema.memberEvents.at, since)));
    const joins = Number(row?.joins ?? 0);
    const leaves = Number(row?.leaves ?? 0);
    return { joins, leaves, net: joins - leaves };
}
const startOfToday = () => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
};
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000);
const serverinfoCmd = defineCommand({
    name: 'info',
    aliases: ['si', 'guildinfo', 'serverinfo'],
    module: 'Utility',
    description: 'Full report on the server',
    cooldown: { uses: 3, windowMs: 10_000 },
    execute: async (ctx) => {
        const guild = ctx.guild;
        const members = await guild.members.fetch().catch(() => guild.members.cache);
        const humans = members.filter((m) => !m.user.bot).size;
        const bots = members.size - humans;
        const online = members.filter((m) => m.presence && m.presence.status !== 'offline').size;
        const channels = guild.channels.cache;
        const text = channels.filter((c) => c.type === ChannelType.GuildText).size;
        const voice = channels.filter((c) => c.type === ChannelType.GuildVoice).size;
        const categories = channels.filter((c) => c.type === ChannelType.GuildCategory).size;
        const today = await windowCounts(guild.id, startOfToday());
        const week = await windowCounts(guild.id, daysAgo(7));
        const { any: premium } = await ctx.premium();
        return ctx.send({
            title: guild.name,
            thumbnail: guild.iconURL({ size: 256 }) ?? undefined,
            image: guild.bannerURL({ size: 1024 }) ?? undefined,
            description: guild.description ?? undefined,
            fields: [
                { name: 'Owner', value: `<@${guild.ownerId}>`, inline: true },
                { name: 'Created', value: ts(guild.createdAt, 'D'), inline: true },
                { name: 'ID', value: `\`${guild.id}\``, inline: true },
                {
                    name: `Members · ${guild.memberCount.toLocaleString('en-GB')}`,
                    value: `${humans.toLocaleString('en-GB')} people · ${bots} bots · ${online} online`,
                    inline: false,
                },
                {
                    name: 'Recent movement',
                    value: `Today: **+${today.joins}** joined, **−${today.leaves}** left (net ${signed(today.net)})\n` +
                        `This week: **+${week.joins}** joined, **−${week.leaves}** left (net ${signed(week.net)})`,
                },
                {
                    name: `Channels · ${channels.size}`,
                    value: `${text} text · ${voice} voice · ${categories} categories`,
                    inline: true,
                },
                { name: 'Roles', value: String(guild.roles.cache.size - 1), inline: true },
                { name: 'Emojis', value: `${guild.emojis.cache.size} · ${guild.stickers.cache.size} stickers`, inline: true },
                {
                    name: 'Boosts',
                    value: `${guild.premiumSubscriptionCount ?? 0} · tier ${guild.premiumTier}`,
                    inline: true,
                },
                { name: 'Verification', value: GuildVerificationLevel[guild.verificationLevel], inline: true },
                { name: 'Vanity', value: guild.vanityURLCode ? `.gg/${guild.vanityURLCode}` : 'None', inline: true },
                premium
                    ? premiumStats.healthField(guild, members)
                    : { name: '\u200b', value: premiumHint('server health: slots used, boost progress, new accounts, safety settings') },
            ],
            footer: `Movement counts start from when Rival joined`,
        });
    },
});
const membercountCmd = defineCommand({
    name: 'members',
    aliases: ['mc', 'membercount'],
    module: 'Utility',
    description: 'Member count with today\'s joins and leaves',
    cooldown: { uses: 4, windowMs: 8000 },
    execute: async (ctx) => {
        const guild = ctx.guild;
        const today = await windowCounts(guild.id, startOfToday());
        const week = await windowCounts(guild.id, daysAgo(7));
        const month = await windowCounts(guild.id, daysAgo(30));
        const heads = await headcount(guild);
        const { any: premium } = await ctx.premium();
        const extra = premium
            ? await premiumStats.memberInsights(guild)
            : [{ name: '\u200b', value: premiumHint('90-day and yearly trends, retention, peak join hours, new-account joins, next milestone') }];
        return ctx.send({
            title: `${guild.memberCount.toLocaleString('en-GB')} members`,
            thumbnail: guild.iconURL({ size: 128 }) ?? undefined,
            fields: [
                { name: 'Today', value: `+${today.joins} / −${today.leaves}\n**${signed(today.net)}**`, inline: true },
                { name: '7 days', value: `+${week.joins} / −${week.leaves}\n**${signed(week.net)}**`, inline: true },
                { name: '30 days', value: `+${month.joins} / −${month.leaves}\n**${signed(month.net)}**`, inline: true },
                {
                    name: 'Breakdown',
                    value: (heads ? `${heads.humans.toLocaleString('en-GB')} people · ${heads.bots.toLocaleString('en-GB')} bots\n` : '') +
                        `${guild.premiumSubscriptionCount ?? 0} boosting`,
                },
                ...extra,
            ],
        });
    },
    subcommands: {
        today: {
            name: 'today', module: 'Utility',
            description: 'Just today\'s numbers',
            execute: async (ctx) => joinWindow(ctx, startOfToday(), 'today'),
        },
        week: {
            name: 'week', aliases: ['7d'], module: 'Utility',
            description: 'The last seven days',
            execute: async (ctx) => joinWindow(ctx, daysAgo(7), 'in the last 7 days'),
        },
        month: {
            name: 'month', aliases: ['30d'], module: 'Utility',
            description: 'The last thirty days',
            execute: async (ctx) => joinWindow(ctx, daysAgo(30), 'in the last 30 days'),
        },
    },
});
const joinsCmd = defineCommand({
    name: 'joins',
    aliases: ['joined', 'newmembers'],
    module: 'Utility',
    description: 'Who joined recently',
    execute: async (ctx) => {
        const since = startOfToday();
        if ((await ctx.premium()).any) {
            // Premium: the last 7 days, 40 rows, with how old each account is.
            const rows = await premiumStats.joinRows(ctx.guild, 'join', daysAgo(7));
            if (!rows.length)
                return ctx.warn('Nobody has joined in the last 7 days.');
            const fresh = rows.filter((r) => new Date(r.at).getTime() - premiumStats.createdAt(r.userId) < 7 * 86_400_000).length;
            return ctx.send({
                title: `${rows.length}${rows.length === 40 ? '+' : ''} joined in the last 7 days`,
                description: `${rows.map(premiumStats.joinLine).join('\n')}\n\n-# ${premiumOff() ? '' : `${emoji('crown')} Premium · `}${fresh} on accounts under a week old`.slice(0, 4000),
            });
        }
        const rows = await db.select().from(schema.memberEvents)
            .where(and(eq(schema.memberEvents.guildId, ctx.guild.id), eq(schema.memberEvents.kind, 'join'), gte(schema.memberEvents.at, since)))
            .orderBy(desc(schema.memberEvents.at))
            .limit(15);
        if (!rows.length)
            return ctx.warn('Nobody has joined today.');
        return ctx.send({
            title: `${rows.length} joined today`,
            description: rows.map((r) => `<@${r.userId}> · ${ts(r.at)}`).join('\n'),
            footer: rows.length === 15 ? 'Showing the 15 most recent' : undefined,
            fields: [{ name: '\u200b', value: premiumHint('the whole week, 40 at a time, with account ages and new-account flags') }],
        });
    },
    subcommands: {
        leaves: {
            name: 'leaves', aliases: ['left'], module: 'Utility',
            description: 'Who left today',
            execute: async (ctx) => {
                if ((await ctx.premium()).any) {
                    const rows = await premiumStats.joinRows(ctx.guild, 'leave', daysAgo(7));
                    if (!rows.length)
                        return ctx.ok('Nobody has left in the last 7 days.');
                    const stayed = await premiumStats.stayedFor(ctx.guild.id, rows);
                    return ctx.send({
                        title: `${rows.length}${rows.length === 40 ? '+' : ''} left in the last 7 days`,
                        description: `${rows.map((r) => {
                            const t = stayed.get(`${r.userId}:${new Date(r.at).getTime()}`);
                            return `<@${r.userId}> · ${ts(r.at)}${t != null ? ` · stayed ${premiumStats.ageWords(t)}` : ''}`;
                        }).join('\n')}\n\n-# ${premiumOff() ? 'H' : `${emoji('crown')} Premium · h`}ow long each person stayed`.slice(0, 4000),
                    });
                }
                const rows = await db.select().from(schema.memberEvents)
                    .where(and(eq(schema.memberEvents.guildId, ctx.guild.id), eq(schema.memberEvents.kind, 'leave'), gte(schema.memberEvents.at, startOfToday())))
                    .orderBy(desc(schema.memberEvents.at))
                    .limit(15);
                if (!rows.length)
                    return ctx.ok('Nobody has left today.');
                return ctx.send({
                    title: `${rows.length} left today`,
                    description: rows.map((r) => `<@${r.userId}> · ${ts(r.at)}`).join('\n'),
                });
            },
        },
    },
});
const growthCmd = defineCommand({
    name: 'growth',
    aliases: ['graph', 'membergraph'],
    module: 'Utility',
    description: 'Day by day growth for the last two weeks',
    cooldown: { uses: 2, windowMs: 15_000 },
    execute: async (ctx) => {
        if ((await ctx.premium()).any)
            return ctx.send(await premiumStats.growthMessage(ctx));
        const rows = await db
            .select({
            day: sql `date_trunc('day', ${schema.memberEvents.at})::date::text`,
            joins: sql `count(*) filter (where ${schema.memberEvents.kind} = 'join')`,
            leaves: sql `count(*) filter (where ${schema.memberEvents.kind} = 'leave')`,
        })
            .from(schema.memberEvents)
            .where(and(eq(schema.memberEvents.guildId, ctx.guild.id), gte(schema.memberEvents.at, daysAgo(14))))
            .groupBy(sql `1`)
            .orderBy(sql `1`);
        if (!rows.length)
            return ctx.warn('Not enough history yet. Check back tomorrow.');
        const peak = Math.max(...rows.map((r) => Math.max(Number(r.joins), Number(r.leaves))), 1);
        // A text bar chart beats an image here: it renders on mobile, costs no
        // upload, and stays readable when the server is quiet.
        const lines = rows.map((r) => {
            const j = Number(r.joins);
            const l = Number(r.leaves);
            const bar = '█'.repeat(Math.round((j / peak) * 12)) || '·';
            return `\`${r.day.slice(5)}\` ${bar} **+${j}** −${l}`;
        });
        const totals = rows.reduce((acc, r) => ({ joins: acc.joins + Number(r.joins), leaves: acc.leaves + Number(r.leaves) }), { joins: 0, leaves: 0 });
        return ctx.send({
            title: 'Growth, last 14 days',
            description: lines.join('\n'),
            fields: [{
                    name: 'Total',
                    value: `+${totals.joins} joined, −${totals.leaves} left, net ${signed(totals.joins - totals.leaves)}\n${premiumHint('30 days drawn as a chart with the member line')}`,
                }],
        });
    },
});
const boostersCmd = defineCommand({
    name: 'boosters',
    aliases: ['boosts', 'nitro'],
    module: 'Utility',
    description: 'Everyone boosting the server',
    execute: async (ctx) => {
        const members = await ctx.guild.members.fetch().catch(() => ctx.guild.members.cache);
        const list = members.filter((m) => m.premiumSince)
            .sort((a, b) => (a.premiumSinceTimestamp ?? 0) - (b.premiumSinceTimestamp ?? 0));
        if (!list.size)
            return ctx.warn('Nobody is boosting right now.');
        return ctx.send({
            title: `${list.size} booster${list.size === 1 ? '' : 's'} · tier ${ctx.guild.premiumTier}`,
            description: list.first(20)
                .map((m, i) => `\`${i + 1}.\` ${m} — since ${ts(m.premiumSince, 'D')}`)
                .join('\n'),
            footer: list.size > 20 ? `Showing the 20 longest running` : undefined,
        });
    },
});
/* ------------------------------------------------------- live counters */
/**
 * What a counter can show. `template` is the default channel name, and its
 * emoji has to be plain unicode: channel names cannot hold custom emoji.
 */
const COUNTERS = {
    members: { label: 'Members', template: '👥 Members: {count}' },
    humans: { label: 'Humans', template: '🧑 Humans: {count}' },
    bots: { label: 'Bots', template: '🤖 Bots: {count}' },
    online: { label: 'Online', template: '🟢 Online: {count}' },
    voice: { label: 'In voice', template: '🔊 In voice: {count}' },
    boosters: { label: 'Boosts', template: '🚀 Boosts: {count}' },
    channels: { label: 'Channels', template: '💬 Channels: {count}' },
    roles: { label: 'Roles', template: '🎭 Roles: {count}' },
    joins_today: { label: 'Joined today', template: '📈 Joined today: {count}' },
    // Premium counters.
    messages_today: { label: 'Messages today', template: '💬 Messages today: {count}', premium: true },
    joins_week: { label: 'Joined this week', template: '📅 Joined this week: {count}', premium: true },
    leaves_today: { label: 'Left today', template: '📉 Left today: {count}', premium: true },
    emojis: { label: 'Emojis', template: '😀 Emojis: {count}', premium: true },
};
const KIND_ALIASES = {
    member: 'members', all: 'members', total: 'members', human: 'humans', people: 'humans', users: 'humans',
    bot: 'bots', status: 'online', vc: 'voice', invoice: 'voice', boosts: 'boosters', boost: 'boosters',
    booster: 'boosters', channel: 'channels', role: 'roles', joins: 'joins_today', joined: 'joins_today', today: 'joins_today',
    messages: 'messages_today', msgs: 'messages_today', week: 'joins_week', weekly: 'joins_week', leaves: 'leaves_today', left: 'leaves_today', emoji: 'emojis',
};
const parseKind = (raw) => {
    const word = String(raw ?? '').toLowerCase().replace(/-/g, '_');
    const kind = KIND_ALIASES[word] ?? word;
    return kind in COUNTERS ? kind : null;
};
const KIND_LIST = Object.keys(COUNTERS).filter((k) => !COUNTERS[k].premium).join(', ');
const PREMIUM_KIND_LIST = Object.keys(COUNTERS).filter((k) => COUNTERS[k].premium).join(', ');
/** Premium counters need a premium person or server; free ones never change. */
async function assertKinds(ctx, kinds) {
    const locked = kinds.filter((k) => COUNTERS[k]?.premium);
    if (locked.length && !(await ctx.premium()).any)
        throw new UsageError(`${locked.map((k) => `\`${k}\``).join(', ')} ${locked.length === 1 ? 'is a' : 'are'} rival Premium counter${locked.length === 1 ? '' : 's'}.`, 'Get it with `/premium buy`. Premium also raises the limit from 10 to 20 counters.');
}
const maxCounters = async (ctx) => ((await ctx.premium()).any ? 20 : 10);
const SETUP_DEFAULT = ['members', 'online', 'boosters'];
const CATEGORY_NAME = '📊 Server Stats';
/** Often enough to spend Discord's whole allowance: two renames per channel per ten minutes. */
const REFRESH_MS = 5 * 60_000;
/** Shown to everyone but joinable by nobody. */
const locked = (guild) => [{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect] }];
const nameFor = (template, value) => template.replace('{count}', value.toLocaleString('en-GB')).slice(0, 100);
const channelIdOf = (raw) => raw?.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw ?? '') ? raw : null);
/** A name for the channel. Without {count} the number goes on the end. */
function cleanTemplate(raw, kind) {
    const typed = (raw ?? '').trim();
    if (!typed || typed.toLowerCase() === 'default')
        return COUNTERS[kind].template;
    const template = typed.includes('{count}') ? typed : `${typed}: {count}`;
    if (template.length > 64)
        throw new UsageError('Keep the name under 64 characters.', 'Put {count} where the number goes.');
    return template;
}
const guildCounters = (guildId) => db.select().from(schema.counterChannels)
    .where(eq(schema.counterChannels.guildId, guildId));
/** The category the counters already live in, or a new one at the top. */
async function statsCategory(guild, rows) {
    for (const row of rows) {
        const parent = guild.channels.cache.get(row.channelId)?.parent;
        if (parent)
            return parent;
    }
    return guild.channels.create({
        name: CATEGORY_NAME, type: ChannelType.GuildCategory, position: 0,
        permissionOverwrites: locked(guild), reason: 'Live server stats',
    });
}
/** Created with the real number in its name, not a 0 that waits for the next refresh. */
async function createCounter(guild, kind, template, parent) {
    const value = await counterValue(guild, kind);
    const channel = await guild.channels.create({
        name: nameFor(template, value), type: ChannelType.GuildVoice, parent: parent?.id,
        permissionOverwrites: locked(guild), reason: 'Live server stats',
    });
    await db.insert(schema.counterChannels).values({ channelId: channel.id, guildId: guild.id, kind, template, lastValue: value });
    return channel;
}
/** Removes the stats category once the last counter in it is gone. */
async function dropEmptyCategory(parent) {
    if (parent?.name === CATEGORY_NAME && parent.children.cache.size === 0) {
        await parent.delete('Live server stats removed').catch(() => undefined);
    }
}
async function counterStatus(ctx) {
    const p = ctx.guildConfig.prefix;
    const MAX_COUNTERS = await maxCounters(ctx);
    const premium = (await ctx.premium()).any;
    const rows = await guildCounters(ctx.guild.id);
    const list = rows.length
        ? rows.map((r) => `${emoji('chevron')} <#${r.channelId}> · ${COUNTERS[r.kind]?.label ?? r.kind} · updated ${ts(r.updatedAt)}`).join('\n')
        : `-# None yet. \`${p}counters setup\` makes a **Server Stats** category with members, online and boosts.`;
    return ctx.send(card({
        sections: [
            statBlock(`## ${emoji('chart')}  Live server stats`, '-# Voice channels nobody can join, whose names keep a live count.'),
            statBlock(`**Counters** · ${rows.length}/${MAX_COUNTERS}`, list),
            statBlock(`\`${p}counters setup [stats]\` · make the category in one go`, `\`${p}counters add <stat> [name]\` · add one more`, `\`${p}counters rename <#channel> <name>\` · {count} is where the number goes`, `\`${p}counters refresh\` · update now`, `\`${p}counters remove <#channel>\` · \`${p}counters clear\``),
            `-# Stats: ${KIND_LIST}. They update every 5 minutes, since Discord allows two renames per channel every 10 minutes.`,
            premium ? `-# ${premiumOff() ? 'More counters' : `${emoji('crown')} Premium counters`}: ${PREMIUM_KIND_LIST}` : premiumHint(`20 counters and ${PREMIUM_KIND_LIST}`),
        ],
    }));
}
export const counters = defineCommand({
    name: 'counters',
    aliases: ['counter', 'statschannels', 'livestats', 'statchannels'],
    module: 'Utility',
    description: 'Locked voice channels that show live server stats',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    botPermissions: [PermissionFlagsBits.ManageChannels],
    execute: counterStatus,
    subcommands: {
        setup: {
            name: 'setup', aliases: ['quick', 'all'], module: 'Utility',
            description: 'Make a Server Stats category full of live counters',
            usage: 'counters setup [stats]',
            examples: ['counters setup', 'counters setup members humans bots online voice'],
            optionHints: { stats: 'Which to show, like: members online boosters. Empty gives those three' },
            execute: async (ctx) => {
                const asked = ctx.args.flatMap((a) => a.split(',')).map((a) => a.trim()).filter(Boolean);
                const kinds = asked.length
                    ? asked.map((word) => {
                        const kind = parseKind(word);
                        if (!kind)
                            throw new UsageError(`\`${word}\` is not something I can count.`, `Pick from: ${KIND_LIST} · ${premiumOff() ? '' : 'Premium: '}${PREMIUM_KIND_LIST}`);
                        return kind;
                    })
                    : SETUP_DEFAULT;
                await assertKinds(ctx, kinds);
                const MAX_COUNTERS = await maxCounters(ctx);
                const rows = await guildCounters(ctx.guild.id);
                const have = new Set(rows.map((r) => r.kind));
                const todo = [...new Set(kinds)].filter((k) => !have.has(k));
                if (!todo.length)
                    return ctx.warn(`Those counters already exist. See them with \`${ctx.guildConfig.prefix}counters\`.`);
                if (rows.length + todo.length > MAX_COUNTERS) {
                    throw new UsageError(`That would make more than ${MAX_COUNTERS} counters.`, `Remove some first with \`${ctx.guildConfig.prefix}counters remove\`.`);
                }
                const parent = await statsCategory(ctx.guild, rows);
                const made = [];
                for (const kind of todo)
                    made.push(await createCounter(ctx.guild, kind, COUNTERS[kind].template, parent));
                return ctx.send(card({
                    sections: [
                        statBlock(`## ${emoji('chart')}  Server stats are live`, `-# In ${parent}. Everyone can see them, nobody can join them.`),
                        made.map((c) => `${emoji('check2')} ${c}`).join('\n'),
                        `-# They update every 5 minutes. Rename one with \`${ctx.guildConfig.prefix}counters rename\`, add more with \`${ctx.guildConfig.prefix}counters add\`.`,
                    ],
                }));
            },
        },
        add: {
            name: 'add', aliases: ['create', 'new'], module: 'Utility',
            description: 'Add one counter channel',
            usage: 'counters add <stat> [name]',
            examples: ['counters add members', 'counters add online 🟢 Online now: {count}'],
            optionHints: { stat: KIND_LIST, name: 'Channel name. {count} is where the number goes' },
            execute: async (ctx) => {
                const kind = parseKind(ctx.args[0]);
                if (!kind)
                    throw new UsageError('Pick what to count.', `One of: ${KIND_LIST} · ${premiumOff() ? '' : 'Premium: '}${PREMIUM_KIND_LIST}`);
                await assertKinds(ctx, [kind]);
                const MAX_COUNTERS = await maxCounters(ctx);
                const rows = await guildCounters(ctx.guild.id);
                if (rows.length >= MAX_COUNTERS) {
                    throw new UsageError(`${MAX_COUNTERS} counters is the limit.`, `Remove one with \`${ctx.guildConfig.prefix}counters remove\`.`);
                }
                const template = cleanTemplate(ctx.rest(1), kind);
                const channel = await createCounter(ctx.guild, kind, template, await statsCategory(ctx.guild, rows));
                return ctx.ok(`Created ${channel}. It updates every 5 minutes.`);
            },
        },
        rename: {
            name: 'rename', aliases: ['name', 'template'], module: 'Utility',
            description: 'Change what a counter channel is called',
            usage: 'counters rename <#channel> <name>',
            examples: ['counters rename #members 👥 Family: {count}'],
            optionHints: { name: 'The new name. {count} is where the number goes, "default" resets it' },
            execute: async (ctx) => {
                const id = channelIdOf(ctx.args[0]);
                const [row] = id ? await db.select().from(schema.counterChannels)
                    .where(and(eq(schema.counterChannels.guildId, ctx.guild.id), eq(schema.counterChannels.channelId, id))).limit(1) : [];
                if (!row)
                    throw new UsageError('Name a counter channel.', `See them with \`${ctx.guildConfig.prefix}counters\`.`);
                if (!ctx.rest(1))
                    throw new UsageError('Give the new name.', 'Put {count} where the number goes, or "default".');
                const template = cleanTemplate(ctx.rest(1), row.kind);
                const value = await counterValue(ctx.guild, row.kind);
                const bucket = await consume(`bounty:counter:${row.channelId}`, 2, 10 * 60_000);
                // Rate limited: save it with no last value, so the first refresh
                // after the limit lifts applies the new name.
                await db.update(schema.counterChannels).set({ template, lastValue: bucket.limited ? null : value, updatedAt: new Date() })
                    .where(eq(schema.counterChannels.channelId, row.channelId));
                if (bucket.limited) {
                    return ctx.ok(`Saved. Discord only allows two renames every 10 minutes, so <#${row.channelId}> changes ${ts(Date.now() + bucket.retryAfterMs)}.`);
                }
                await ctx.guild.channels.cache.get(row.channelId)?.setName(nameFor(template, value), 'Live server stats');
                return ctx.ok(`Renamed <#${row.channelId}>.`);
            },
        },
        refresh: {
            name: 'refresh', aliases: ['update', 'sync'], module: 'Utility',
            description: 'Update the counters now instead of waiting',
            execute: async (ctx) => {
                const result = await refreshCounters(ctx.client, ctx.guild.id);
                if (!result.total)
                    return ctx.warn(`There are no counters yet. Make some with \`${ctx.guildConfig.prefix}counters setup\`.`);
                const parts = [
                    result.updated ? `Updated ${result.updated}.` : null,
                    result.same ? `${result.same} already showed the right number.` : null,
                    result.waiting ? `${result.waiting} hit Discord's limit of two renames per 10 minutes and will catch up on their own.` : null,
                ];
                return ctx.ok(parts.filter(Boolean).join(' ') || 'Nothing needed changing.');
            },
        },
        remove: {
            name: 'remove', aliases: ['delete'], module: 'Utility',
            description: 'Delete a counter channel',
            usage: 'counters remove <#channel>',
            execute: async (ctx) => {
                const id = channelIdOf(ctx.args[0]);
                if (!id)
                    throw new UsageError('Name the counter channel.');
                const deleted = await db.delete(schema.counterChannels).where(and(eq(schema.counterChannels.guildId, ctx.guild.id), eq(schema.counterChannels.channelId, id))).returning();
                if (!deleted.length)
                    throw new UsageError('That is not a counter channel.', `See them with \`${ctx.guildConfig.prefix}counters\`.`);
                const channel = ctx.guild.channels.cache.get(id);
                const parent = channel?.parent;
                await channel?.delete('Counter removed').catch(() => undefined);
                await dropEmptyCategory(parent);
                return ctx.ok('Counter removed.');
            },
        },
        clear: {
            name: 'clear', aliases: ['reset', 'removeall', 'deleteall'], module: 'Utility',
            description: 'Delete every counter channel',
            execute: async (ctx) => {
                const rows = await guildCounters(ctx.guild.id);
                if (!rows.length)
                    return ctx.warn('There are no counter channels to remove.');
                const parents = new Set();
                for (const row of rows) {
                    const channel = ctx.guild.channels.cache.get(row.channelId);
                    if (channel?.parent)
                        parents.add(channel.parent);
                    await channel?.delete('Live server stats cleared').catch(() => undefined);
                }
                await db.delete(schema.counterChannels).where(eq(schema.counterChannels.guildId, ctx.guild.id));
                for (const parent of parents)
                    await dropEmptyCategory(parent);
                return ctx.ok(`Removed ${rows.length} counter channel${rows.length === 1 ? '' : 's'}.`);
            },
        },
        list: {
            name: 'list', module: 'Utility',
            description: 'Show every counter channel',
            execute: counterStatus,
        },
    },
});
/* --------------------------------------------------------- background */
/** Gives up waiting on a rename; Discord may still apply it later. */
const within = (promise, ms) => Promise.race([
    promise.then(() => true, () => false),
    new Promise((resolve) => setTimeout(() => resolve(false), ms).unref()),
]);
/**
 * Refreshes counter channels, for every server or just one. Renames are the
 * tightest limit Discord has on channels, so a channel is only touched when
 * its number actually moved.
 */
export async function refreshCounters(client, onlyGuildId) {
    const rows = await db.select().from(schema.counterChannels)
        .where(onlyGuildId ? eq(schema.counterChannels.guildId, onlyGuildId) : undefined).catch(() => []);
    const result = { total: rows.length, updated: 0, same: 0, waiting: 0 };
    // One lookup per server and stat per pass, however many channels show it.
    const values = new Map();
    for (const row of rows) {
        const guild = client.guilds.cache.get(row.guildId);
        if (!guild?.available)
            continue;
        const channel = guild.channels.cache.get(row.channelId);
        if (!channel) {
            // Deleted by hand: stop tracking it.
            await db.delete(schema.counterChannels).where(eq(schema.counterChannels.channelId, row.channelId)).catch(() => undefined);
            continue;
        }
        const memo = `${guild.id}:${row.kind}`;
        if (!values.has(memo))
            values.set(memo, await counterValue(guild, row.kind).catch(() => null));
        const value = values.get(memo);
        if (value == null)
            continue;
        if (row.lastValue === value) {
            result.same += 1;
            continue;
        }
        const bucket = await consume(`bounty:counter:${row.channelId}`, 2, 10 * 60_000);
        if (bucket.limited) {
            result.waiting += 1;
            continue;
        }
        // A rename that hits Discord's limit would otherwise hold up every other server.
        if (!(await within(channel.setName(nameFor(row.template, value), 'Live server stats'), 15_000)))
            continue;
        result.updated += 1;
        await db.update(schema.counterChannels)
            .set({ lastValue: value, updatedAt: new Date() })
            .where(eq(schema.counterChannels.channelId, row.channelId))
            .catch(() => undefined);
    }
    return result;
}
/** Runs the refresh shortly after startup, then every five minutes. */
export function startCounters(client) {
    const run = () => void refreshCounters(client).catch((err) => logger.warn({ err }, 'counter refresh failed'));
    client.once(Events.ClientReady, () => setTimeout(run, 30_000).unref());
    setInterval(run, REFRESH_MS).unref();
}
/**
 * Bot accounts per server. Telling bots from people needs the full member
 * list, and only 200 members are kept in memory, so it is fetched at most
 * every half hour; humans are then the member count minus this.
 */
const botTally = new Map();
async function botCount(guild) {
    const known = botTally.get(guild.id);
    if (known && Date.now() - known.at < 30 * 60_000)
        return known.bots;
    const members = await guild.members.fetch().catch(() => null);
    const bots = members ? members.filter((m) => m.user.bot).size : (known?.bots ?? 0);
    botTally.set(guild.id, { bots, at: Date.now() });
    return bots;
}
/**
 * Online, idle and do-not-disturb members. Presences are not cached at all,
 * so this asks Discord for the server's own approximate count instead.
 */
async function onlineCount(guild) {
    const data = await guild.client.rest.get(Routes.guild(guild.id), { query: new URLSearchParams({ with_counts: 'true' }) });
    return data.approximate_presence_count ?? 0;
}
async function counterValue(guild, kind) {
    switch (kind) {
        case 'members': return guild.memberCount;
        case 'humans': return Math.max(guild.memberCount - await botCount(guild), 0);
        case 'bots': return botCount(guild);
        case 'boosters': return guild.premiumSubscriptionCount ?? 0;
        case 'online': return onlineCount(guild);
        case 'voice': return guild.voiceStates.cache.filter((v) => v.channelId).size;
        case 'channels': return guild.channels.cache.filter((c) => !c.isThread() && c.type !== ChannelType.GuildCategory).size;
        case 'roles': return guild.roles.cache.size - 1;
        case 'messages_today': {
            const [row] = await db.select({ n: sql `coalesce(sum(${schema.activityMessages.count}), 0)` }).from(schema.activityMessages)
                .where(and(eq(schema.activityMessages.guildId, guild.id), eq(schema.activityMessages.day, new Date().toISOString().slice(0, 10))));
            return Number(row?.n ?? 0);
        }
        case 'joins_week':
        case 'leaves_today': {
            const kindOf = kind === 'joins_week' ? 'join' : 'leave';
            const since = kind === 'joins_week' ? daysAgo(7) : startOfToday();
            const [row] = await db.select({ n: count() }).from(schema.memberEvents).where(and(eq(schema.memberEvents.guildId, guild.id), eq(schema.memberEvents.kind, kindOf), gte(schema.memberEvents.at, since)));
            return Number(row?.n ?? 0);
        }
        case 'emojis': return guild.emojis.cache.size;
        case 'joins_today': {
            const [row] = await db.select({ n: count() }).from(schema.memberEvents).where(and(eq(schema.memberEvents.guildId, guild.id), eq(schema.memberEvents.kind, 'join'), gte(schema.memberEvents.at, startOfToday())));
            return Number(row?.n ?? 0);
        }
    }
    return 0;
}
/* ----------------------------------------------------------- helpers */
async function joinWindow(ctx, since, label) {
    const { joins: j, leaves, net } = await windowCounts(ctx.guild.id, since);
    return ctx.send({
        title: `Movement ${label}`,
        description: `**+${j}** joined\n**−${leaves}** left\n**${signed(net)}** net change\n\n` +
            `The server is on **${ctx.guild.memberCount.toLocaleString('en-GB')}** members.`,
    });
}
const signed = (n) => (n > 0 ? `+${n}` : String(n));
/** The old typed names keep working: `,serverinfo`, `,si`, `,membercount`, `,mc`. */
addShortcuts({
    serverinfo: 'server info', si: 'server info', guildinfo: 'server info',
    membercount: 'server members', mc: 'server members', members: 'server members',
});
/** Server activity views under one parent, to keep clear of the slash cap. */
export const server = defineCommand({
    name: 'server',
    aliases: ['srv'],
    module: 'Utility',
    description: 'Server info, members, growth, stats, fake permissions, automod and autoresponders',
    subcommands: {
        info: serverinfoCmd,
        members: membercountCmd,
        growth: { ...growthCmd, name: 'growth' },
        joins: { ...joinsCmd, name: 'joins' },
        boosters: { ...boostersCmd, name: 'boosters' },
        // The activity overview and its layout: `server stats`, `server stats config`.
        stats: serverStatsGroup(),
        fakeperms: fakePermsGroup,
        automod: automodGroup,
        autoresponder: autoresponderGroup,
    },
});
//# sourceMappingURL=stats.js.map