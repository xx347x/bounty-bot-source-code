/**
 * Leveling.
 *
 * XP per message, with a cooldown so spamming does not farm it. The curve is
 * the standard one: level N needs 5·N² + 50·N + 100 XP, which starts gentle
 * and stretches out, so early levels come fast and later ones mean something.
 *
 * Rank cards are drawn as an embed with a text progress bar rather than a
 * generated image — an image needs a canvas library that will not install on a
 * small host, and the bar reads fine on mobile.
 */
import { Events, PermissionFlagsBits } from 'discord.js';
import { and, desc, eq, sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { progressBar } from '../../../core/branding.js';
import { forget, remember, TTL } from '../../../core/cache.js';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';
import { hasLayout, renderLayout } from '../../../core/layout.js';
import { substitute } from '../../greetings/engine.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../../../core/emoji.js';
/** XP needed to go from `level` to the next. */
const xpForLevel = (level) => 5 * level * level + 50 * level + 100;
/** Total XP to reach a level from zero. */
function totalXpForLevel(level) {
    let total = 0;
    for (let i = 0; i < level; i += 1)
        total += xpForLevel(i);
    return total;
}
/** Given total XP, what level and how far into it. */
function levelFromXp(xp) {
    let level = 0;
    let remaining = xp;
    while (remaining >= xpForLevel(level)) {
        remaining -= xpForLevel(level);
        level += 1;
    }
    return { level, into: remaining, needed: xpForLevel(level) };
}
export class LevelEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.MessageCreate, (message) => {
            if (!message.inGuild() || message.author.bot)
                return;
            void this.onMessage(message).catch((err) => logger.warn({ err }, 'leveling failed'));
        });
    }
    async onMessage(message) {
        const config = await this.config(message.guildId);
        if (!config?.enabled)
            return;
        if (config.noXpChannelIds.includes(message.channelId))
            return;
        if (message.member?.roles.cache.some((r) => config.noXpRoleIds.includes(r.id)))
            return;
        const [existing] = await db.select().from(schema.levelUsers).where(and(eq(schema.levelUsers.guildId, message.guildId), eq(schema.levelUsers.userId, message.author.id))).limit(1);
        // Cooldown: a message inside the window still counts toward the total
        // message tally but earns no XP.
        if (existing?.lastMessageAt &&
            Date.now() - existing.lastMessageAt.getTime() < config.cooldownSeconds * 1000) {
            await db.update(schema.levelUsers).set({ messages: sql `${schema.levelUsers.messages} + 1` })
                .where(and(eq(schema.levelUsers.guildId, message.guildId), eq(schema.levelUsers.userId, message.author.id)));
            return;
        }
        const gain = config.xpPerMessage + Math.floor(Math.random() * 10);
        const before = existing?.xp ?? 0;
        const after = before + gain;
        await db.insert(schema.levelUsers)
            .values({ guildId: message.guildId, userId: message.author.id, xp: after, messages: 1, lastMessageAt: new Date(), level: levelFromXp(after).level })
            .onConflictDoUpdate({
            target: [schema.levelUsers.guildId, schema.levelUsers.userId],
            set: {
                xp: after, messages: sql `${schema.levelUsers.messages} + 1`,
                lastMessageAt: new Date(), level: levelFromXp(after).level,
            },
        });
        const oldLevel = levelFromXp(before).level;
        const newLevel = levelFromXp(after).level;
        if (newLevel > oldLevel)
            await this.onLevelUp(message, config, newLevel);
    }
    async onLevelUp(message, config, level) {
        // Award any role for this level, and handle stack-vs-replace.
        const roles = await db.select().from(schema.levelRoles)
            .where(eq(schema.levelRoles.guildId, message.guildId));
        // Every level role at or below this level, so a role added after someone passed its level, or a
        // jump of several levels at once, still lands. Stacking gives them all; replacing gives the highest.
        const me = message.guild.members.me;
        const usable = (r) => {
            const role = message.guild.roles.cache.get(r.roleId);
            return role && !role.managed && me && me.roles.highest.comparePositionTo(role) > 0 ? role : null;
        };
        const reached = roles.filter((r) => r.level <= level).sort((a, b) => a.level - b.level);
        if (reached.length && message.member) {
            const keep = config.stackRoles ? reached : reached.slice(-1);
            const give = keep.map(usable).filter((role) => role && !message.member.roles.cache.has(role.id));
            if (give.length)
                await message.member.roles.add(give, `Reached level ${level}`).catch(() => undefined);
            // Replace mode: strip the lower level roles.
            if (!config.stackRoles) {
                const top = keep[0]?.roleId;
                const lower = roles.filter((r) => r.roleId !== top && r.level < level).map((r) => r.roleId);
                const toRemove = message.member.roles.cache.filter((r) => lower.includes(r.id));
                if (toRemove.size)
                    await message.member.roles.remove([...toRemove.values()], 'Level role replaced').catch(() => undefined);
            }
        }
        if (!config.announce)
            return;
        const fill = (s) => substitute(s.replaceAll('{level}', String(level)), { member: message.member, inviterId: null, code: null });
        const text = fill(config.announceMessage);
        const target = config.announceChannelId
            ? message.guild.channels.cache.get(config.announceChannelId)
            : message.channel;
        await target?.send(hasLayout(config.announceLayout)
            ? renderLayout(config.announceLayout, fill, { users: [message.author.id] })
            : { content: text, allowedMentions: { users: [message.author.id] } }).catch(() => undefined);
    }
    async config(guildId) {
        return remember(`bounty:level:${guildId}`, TTL.guildConfig, async () => {
            const [row] = await db.select().from(schema.levelConfigs)
                .where(eq(schema.levelConfigs.guildId, guildId)).limit(1);
            return row ?? null;
        });
    }
    static invalidate = (guildId) => forget(`bounty:level:${guildId}`);
}
/* -------------------------------------------------------------- commands */
async function saveConfig(ctx, patch) {
    await db.insert(schema.levelConfigs)
        .values({ guildId: ctx.guild.id, ...patch })
        .onConflictDoUpdate({ target: schema.levelConfigs.guildId, set: patch });
    await LevelEngine.invalidate(ctx.guild.id);
}
export const rank = defineCommand({
    name: 'rank',
    aliases: ['level', 'lvl'],
    module: 'Utility',
    description: 'Your level and XP',
    usage: 'rank [user]',
    cooldown: { uses: 4, windowMs: 10_000 },
    execute: async (ctx) => {
        const user = await ctx.resolveUser(0);
        const [row] = await db.select().from(schema.levelUsers).where(and(eq(schema.levelUsers.guildId, ctx.guild.id), eq(schema.levelUsers.userId, user.id))).limit(1);
        if (!row?.xp)
            return ctx.warn(`${user.username} has not earned any XP yet.`);
        const { level, into, needed } = levelFromXp(row.xp);
        const [{ rank }] = await db.select({ rank: sql `count(*) + 1` })
            .from(schema.levelUsers)
            .where(and(eq(schema.levelUsers.guildId, ctx.guild.id), sql `${schema.levelUsers.xp} > ${row.xp}`));
        return ctx.send({
            author: { name: user.username, iconURL: user.displayAvatarURL({ size: 64 }) },
            title: `Level ${level}`,
            description: `\`${progressBar(into / needed, 18)}\` **${Math.round((into / needed) * 100)}%**\n` +
                `**${into.toLocaleString('en-GB')}** / ${needed.toLocaleString('en-GB')} XP to level ${level + 1}`,
            fields: [
                { name: 'Rank', value: `**#${Number(rank)}**`, inline: true },
                { name: 'Total XP', value: row.xp.toLocaleString('en-GB'), inline: true },
                { name: 'Messages', value: row.messages.toLocaleString('en-GB'), inline: true },
            ],
        });
    },
});
export const leaderboard = defineCommand({
    name: 'leaderboard',
    aliases: ['levels', 'top', 'ranks', 'xptop'],
    module: 'Utility',
    description: 'The XP leaderboard',
    usage: 'leaderboard [page]',
    cooldown: { uses: 2, windowMs: 10_000 },
    execute: async (ctx) => {
        const page = Math.max(Number.parseInt(ctx.args[0] ?? '1', 10) || 1, 1);
        const rows = await db.select().from(schema.levelUsers)
            .where(eq(schema.levelUsers.guildId, ctx.guild.id))
            .orderBy(desc(schema.levelUsers.xp))
            .limit(10).offset((page - 1) * 10);
        if (!rows.length)
            return ctx.warn(page === 1 ? 'Nobody has earned XP yet.' : 'That page is empty.');
        const medals = [faIcon('rank1'), faIcon('rank2'), faIcon('rank3')];
        return ctx.send({
            title: `XP leaderboard`,
            description: rows.map((r, i) => {
                const pos = (page - 1) * 10 + i + 1;
                const badge = page === 1 && pos <= 3 ? medals[pos - 1] : `\`${pos}.\``;
                return `${badge} <@${r.userId}> — level **${levelFromXp(r.xp).level}** · ${r.xp.toLocaleString('en-GB')} XP`;
            }).join('\n'),
            footer: `Page ${page}`,
        });
    },
});
export const leveling = defineCommand({
    name: 'leveling',
    aliases: ['levelconfig', 'xp'],
    module: 'Utility',
    description: 'Set up the XP and level system',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    subcommands: {
        enable: {
            name: 'enable', aliases: ['on'], module: 'Utility',
            description: 'Turn leveling on',
            execute: async (ctx) => {
                await saveConfig(ctx, { enabled: true });
                return ctx.ok('Leveling is on. Members earn XP as they chat.');
            },
        },
        disable: {
            name: 'disable', aliases: ['off'], module: 'Utility',
            description: 'Turn leveling off',
            execute: async (ctx) => {
                await saveConfig(ctx, { enabled: false });
                return ctx.warn('Leveling off. XP is kept but nobody earns more.');
            },
        },
        rate: {
            name: 'rate', aliases: ['xppermessage'], module: 'Utility',
            description: 'XP earned per message',
            usage: 'leveling rate <number>',
            execute: async (ctx) => {
                const n = Number.parseInt(ctx.args[0] ?? '', 10);
                if (Number.isNaN(n) || n < 1 || n > 100)
                    throw new UsageError('Give a number between 1 and 100.');
                await saveConfig(ctx, { xpPerMessage: n });
                return ctx.ok(`Members now earn about **${n}** XP per message.`);
            },
        },
        cooldown: {
            name: 'cooldown', module: 'Utility',
            description: 'Seconds between messages that earn XP',
            usage: 'leveling cooldown <seconds>',
            execute: async (ctx) => {
                const n = Number.parseInt(ctx.args[0] ?? '', 10);
                if (Number.isNaN(n) || n < 0 || n > 600)
                    throw new UsageError('Give a number of seconds, 0 to 600.');
                await saveConfig(ctx, { cooldownSeconds: n });
                return ctx.ok(`XP cooldown set to **${n}** seconds.`);
            },
        },
        channel: {
            name: 'channel', aliases: ['announce'], module: 'Utility',
            description: 'Where level-ups are announced',
            usage: 'leveling channel <#channel|here|off>',
            execute: async (ctx) => {
                const raw = ctx.args[0]?.toLowerCase();
                if (raw === 'off') {
                    await saveConfig(ctx, { announce: false });
                    return ctx.ok('Level-up messages off.');
                }
                const id = raw === 'here' ? ctx.channel.id : ctx.args[0]?.match(/\d{17,20}/)?.[0];
                await saveConfig(ctx, { announceChannelId: id ?? null, announce: true });
                return ctx.ok(id ? `Level-ups announced in <#${id}>.` : 'Level-ups announced where they happen.');
            },
        },
        message: {
            name: 'message', module: 'Utility',
            description: 'The level-up message',
            usage: 'leveling message <text>',
            examples: ['leveling message gg {user}, you hit level {level}!'],
            execute: async (ctx) => {
                const text = ctx.rest();
                if (!text)
                    throw new UsageError('Give the message. Variables: {user}, {level}.');
                await saveConfig(ctx, { announceMessage: text.slice(0, 500) });
                return ctx.ok('Level-up message saved.');
            },
        },
        role: {
            name: 'role', aliases: ['reward'], module: 'Utility',
            description: 'Give a role at a level',
            usage: 'leveling role <level> <@role>',
            examples: ['leveling role 10 @Regular'],
            execute: async (ctx) => {
                const level = Number.parseInt(ctx.args[0] ?? '', 10);
                if (Number.isNaN(level) || level < 1)
                    throw new UsageError('Give the level first, then the role.');
                ctx.args.shift();
                const role = await ctx.resolveRole(0);
                if (ctx.me.roles.highest.comparePositionTo(role) <= 0)
                    throw new UsageError(`${role} sits above Rival's highest role.`);
                await db.insert(schema.levelRoles).values({ guildId: ctx.guild.id, level, roleId: role.id })
                    .onConflictDoUpdate({ target: [schema.levelRoles.guildId, schema.levelRoles.level], set: { roleId: role.id } });
                return ctx.ok(`${role} is awarded at level **${level}**.`);
            },
        },
        stack: {
            name: 'stack', module: 'Utility',
            description: 'Keep old level roles instead of replacing them',
            usage: 'leveling stack <on|off>',
            execute: async (ctx) => {
                const on = ctx.args[0]?.toLowerCase() === 'on';
                await saveConfig(ctx, { stackRoles: on });
                return ctx.ok(on ? 'Level roles now stack.' : 'Each level role replaces the last.');
            },
        },
        noxp: {
            name: 'noxp', module: 'Utility',
            description: 'Stop a channel or role earning XP',
            usage: 'leveling noxp <#channel|@role>',
            execute: async (ctx) => {
                const config = await ctx.client.leveling.config(ctx.guild.id);
                const chId = ctx.args[0]?.match(/^<#(\d{17,20})>$/)?.[1];
                const roleId = ctx.args[0]?.match(/^<@&(\d{17,20})>$/)?.[1];
                if (chId) {
                    const list = config?.noXpChannelIds ?? [];
                    const has = list.includes(chId);
                    await saveConfig(ctx, { noXpChannelIds: has ? list.filter((x) => x !== chId) : [...list, chId] });
                    return ctx.ok(has ? `<#${chId}> earns XP again.` : `<#${chId}> no longer earns XP.`);
                }
                if (roleId) {
                    const list = config?.noXpRoleIds ?? [];
                    const has = list.includes(roleId);
                    await saveConfig(ctx, { noXpRoleIds: has ? list.filter((x) => x !== roleId) : [...list, roleId] });
                    return ctx.ok(has ? `<@&${roleId}> earns XP again.` : `<@&${roleId}> no longer earns XP.`);
                }
                throw new UsageError('Mention a channel or a role.');
            },
        },
        setxp: {
            name: 'setxp', module: 'Utility',
            description: 'Set a member\'s XP directly',
            usage: 'leveling setxp <user> <amount>',
            execute: async (ctx) => {
                const member = await ctx.resolveMember(0);
                const xp = Number.parseInt(ctx.args[1] ?? '', 10);
                if (Number.isNaN(xp) || xp < 0)
                    throw new UsageError('Give an XP amount.');
                await db.insert(schema.levelUsers)
                    .values({ guildId: ctx.guild.id, userId: member.id, xp, level: levelFromXp(xp).level })
                    .onConflictDoUpdate({ target: [schema.levelUsers.guildId, schema.levelUsers.userId], set: { xp, level: levelFromXp(xp).level } });
                return ctx.ok(`${member} set to **${xp.toLocaleString('en-GB')}** XP (level ${levelFromXp(xp).level}).`);
            },
        },
        reset: {
            name: 'reset', module: 'Utility',
            description: 'Wipe one member\'s XP, or everyone\'s',
            usage: 'leveling reset [user]',
            execute: async (ctx) => {
                if (ctx.args[0]) {
                    const member = await ctx.resolveMember(0);
                    await db.delete(schema.levelUsers).where(and(eq(schema.levelUsers.guildId, ctx.guild.id), eq(schema.levelUsers.userId, member.id)));
                    return ctx.ok(`${member}'s XP was reset.`);
                }
                await db.delete(schema.levelUsers).where(eq(schema.levelUsers.guildId, ctx.guild.id));
                return ctx.ok('Every member\'s XP was reset.');
            },
        },
    },
});
//# sourceMappingURL=leveling.js.map