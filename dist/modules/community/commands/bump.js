/**
 * Bump reminder for Disboard.
 *
 * When Disboard confirms a successful /bump, bounty thanks the bumper and, two
 * hours later, pings a role to say the server can be bumped again. Bump counts
 * per member live in a Redis sorted set for ,bumpreminder top.
 */
import { Events, PermissionFlagsBits } from 'discord.js';
import { and, eq, lte } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import { ts } from '../../../core/branding.js';
import { redis } from '../../../core/cache.js';
import { logger } from '../../../core/logger.js';
import { db, schema } from '../../../db/index.js';

export const DISBOARD_ID = '302050872383242240';
const BUMP_COOLDOWN = 2 * 3_600_000;
const t = schema.bumpConfigs;

async function config(guildId) {
    const [row] = await db.select().from(t).where(eq(t.guildId, guildId)).limit(1);
    return row ?? null;
}
async function save(guildId, patch) {
    await db.insert(schema.guilds).values({ id: guildId }).onConflictDoNothing();
    await db.insert(t).values({ guildId, ...patch }).onConflictDoUpdate({ target: t.guildId, set: patch });
}
const fill = (text, userId) => text.replaceAll('{user}', userId ? `<@${userId}>` : 'someone');

/** Disboard's "Bump done!" reply to a /bump. */
export function isBumpSuccess(message) {
    if (message.author?.id !== DISBOARD_ID)
        return false;
    const text = [message.content, ...message.embeds.map((e) => `${e.description ?? ''} ${e.title ?? ''}`)].join(' ').toLowerCase();
    return text.includes('bump done') || text.includes('bumped');
}

export class BumpEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.MessageCreate, (message) => {
            if (!message.inGuild?.() || !isBumpSuccess(message))
                return;
            void this.bumped(message).catch((err) => logger.warn({ err: err.message }, 'bump record failed'));
        });
        setInterval(() => void this.remind().catch((err) => logger.warn({ err: err.message }, 'bump reminder failed')), 30_000).unref();
    }
    async bumped(message) {
        const cfg = await config(message.guildId);
        if (cfg && !cfg.enabled)
            return;
        const userId = message.interactionMetadata?.user?.id ?? message.interaction?.user?.id ?? null;
        await save(message.guildId, {
            nextBumpAt: new Date(Date.now() + BUMP_COOLDOWN),
            reminded: false,
            lastBumperId: userId,
            bumps: (cfg?.bumps ?? 0) + 1,
            channelId: cfg?.channelId ?? message.channelId,
        });
        if (userId)
            await redis.zincrby(`bounty:bumps:${message.guildId}`, 1, userId).catch(() => undefined);
        const thanks = cfg?.thankMessage ?? 'Thanks for bumping, {user}! I will remind everyone in 2 hours.';
        if (thanks)
            await message.channel.send({ content: fill(thanks, userId), plain: true, allowedMentions: { users: userId ? [userId] : [] } }).catch(() => undefined);
    }
    async remind() {
        const due = await db.select().from(t).where(and(eq(t.enabled, true), eq(t.reminded, false), lte(t.nextBumpAt, new Date())));
        for (const cfg of due) {
            await db.update(t).set({ reminded: true }).where(eq(t.guildId, cfg.guildId));
            const channel = this.client.guilds.cache.get(cfg.guildId)?.channels.cache.get(cfg.channelId ?? '');
            if (!channel?.isTextBased())
                continue;
            await channel.send({
                content: `${cfg.roleId ? `<@&${cfg.roleId}> ` : ''}${fill(cfg.remindMessage, cfg.lastBumperId)}`,
                plain: true,
                allowedMentions: { roles: cfg.roleId ? [cfg.roleId] : [] },
            }).catch(() => undefined);
        }
    }
}

const manage = [PermissionFlagsBits.ManageGuild];
export const bumpreminder = defineCommand({
    name: 'bumpreminder',
    aliases: ['bumpr', 'bumps', 'disboard'],
    module: 'Utility',
    description: 'Remind your server to /bump on Disboard every 2 hours',
    usage: 'bumpreminder',
    slash: false,
    execute: async (ctx) => {
        const cfg = await config(ctx.guild.id);
        const p = ctx.guildConfig.prefix;
        return ctx.send({
            title: `${emoji('bolt')} Bump reminder`,
            description: cfg?.enabled === false ? `Off. Turn it on with \`${p}bumpreminder toggle\`.`
                : cfg?.nextBumpAt ? (new Date(cfg.nextBumpAt) > new Date() ? `Next bump ${ts(new Date(cfg.nextBumpAt))}.` : 'The server can be bumped **now**: use `/bump`.')
                    : 'On. Use Disboard\'s `/bump` and rival takes it from there.',
            fields: [
                { name: 'Channel', value: cfg?.channelId ? `<#${cfg.channelId}>` : 'Where /bump is used', inline: true },
                { name: 'Ping', value: cfg?.roleId ? `<@&${cfg.roleId}>` : 'Nobody', inline: true },
                { name: 'Bumps', value: String(cfg?.bumps ?? 0), inline: true },
            ],
            footer: `${p}bumpreminder channel · role · message · thanks · top`,
        });
    },
    subcommands: {
        channel: {
            name: 'channel', module: 'Utility', userPermissions: manage,
            description: 'Where the reminder is posted', usage: 'bumpreminder channel <#channel>',
            execute: async (ctx) => {
                const id = (ctx.args[0] ?? '').match(/^<#(\d{17,20})>$/)?.[1] ?? ctx.args[0];
                const ch = ctx.guild.channels.cache.get(id ?? '');
                if (!ch?.isTextBased())
                    throw new UsageError('Mention a text channel.');
                await save(ctx.guild.id, { channelId: ch.id, enabled: true });
                return ctx.ok(`Bump reminders go to ${ch}.`);
            },
        },
        role: {
            name: 'role', aliases: ['ping'], module: 'Utility', userPermissions: manage,
            description: 'Role pinged when it is time to bump (or "off")', usage: 'bumpreminder role <@role | off>',
            execute: async (ctx) => {
                if (/^(off|none)$/i.test(ctx.args[0] ?? '')) {
                    await save(ctx.guild.id, { roleId: null });
                    return ctx.ok('Reminders will not ping a role.');
                }
                const role = await ctx.resolveRole(0);
                await save(ctx.guild.id, { roleId: role.id, enabled: true });
                return ctx.ok(`${role} is pinged when the server can be bumped again.`);
            },
        },
        message: {
            name: 'message', aliases: ['remind'], module: 'Utility', userPermissions: manage,
            description: 'The reminder text. {user} is the last bumper', usage: 'bumpreminder message <text>',
            execute: async (ctx) => {
                const text = ctx.rest();
                if (!text || text.length > 500)
                    throw new UsageError('Give a message up to 500 characters.');
                await save(ctx.guild.id, { remindMessage: text });
                return ctx.ok('Reminder message saved.');
            },
        },
        thanks: {
            name: 'thanks', aliases: ['thank'], module: 'Utility', userPermissions: manage,
            description: 'The thank-you after a bump, or "off"', usage: 'bumpreminder thanks <text | off>',
            execute: async (ctx) => {
                const text = ctx.rest();
                if (!text)
                    throw new UsageError('Give a message, or say off.');
                await save(ctx.guild.id, { thankMessage: /^off$/i.test(text) ? '' : text.slice(0, 500) });
                return ctx.ok(/^off$/i.test(text) ? 'No thank-you message.' : 'Thank-you message saved.');
            },
        },
        toggle: {
            name: 'toggle', aliases: ['on', 'off'], module: 'Utility', userPermissions: manage,
            description: 'Turn bump reminders on or off',
            execute: async (ctx) => {
                const cfg = await config(ctx.guild.id);
                const next = !(cfg?.enabled ?? true);
                await save(ctx.guild.id, { enabled: next });
                return ctx.ok(next ? 'Bump reminders are on.' : 'Bump reminders are off.');
            },
        },
        top: {
            name: 'top', aliases: ['leaderboard', 'lb'], module: 'Utility',
            description: 'Who bumps the most',
            execute: async (ctx) => {
                const raw = await redis.zrevrange(`bounty:bumps:${ctx.guild.id}`, 0, 9, 'WITHSCORES').catch(() => []);
                const rows = [];
                for (let i = 0; i < raw.length; i += 2)
                    rows.push(`**${i / 2 + 1}.** <@${raw[i]}> · ${raw[i + 1]} bump${raw[i + 1] === '1' ? '' : 's'}`);
                return ctx.send({ title: `${emoji('trophy')} Top bumpers`, description: rows.join('\n') || 'Nobody has bumped since rival started counting.' });
            },
        },
    },
});
