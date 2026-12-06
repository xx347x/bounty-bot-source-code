/**
 * Sticky messages.
 *
 * A sticky is a message that keeps itself at the bottom of a channel: when
 * someone talks, the old copy is deleted and a new one posted underneath.
 *
 * The whole problem is doing that without spamming. A busy channel would
 * otherwise have the bot delete and repost on every single message, which
 * burns rate limits and makes the channel unreadable. So each channel gets a
 * debounce and a floor on how often the sticky may move.
 */
import { Events, PermissionFlagsBits, } from 'discord.js';
import { eq } from 'drizzle-orm';
import { db, schema } from '../../../db/index.js';
import { forget, remember, TTL } from '../../../core/cache.js';
import { buildEmbed } from '../../../core/branding.js';
import { logger } from '../../../core/logger.js';
/** Wait this long after the last message before moving the sticky. */
const DEBOUNCE_MS = 4000;
/** Never move it more often than this, however busy the channel is. */
const MIN_INTERVAL_MS = 12_000;
export class StickyEngine {
    client;
    timers = new Map();
    lastPosted = new Map();
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.MessageCreate, (message) => {
            if (!message.inGuild() || message.author.id === this.client.user?.id)
                return;
            void this.onMessage(message).catch((err) => logger.warn({ err, channelId: message.channelId }, 'sticky failed'));
        });
    }
    async onMessage(message) {
        const sticky = await this.get(message.channelId);
        if (!sticky?.enabled)
            return;
        const since = Date.now() - (this.lastPosted.get(message.channelId) ?? 0);
        const wait = Math.max(DEBOUNCE_MS, MIN_INTERVAL_MS - since);
        clearTimeout(this.timers.get(message.channelId));
        const timer = setTimeout(() => {
            this.timers.delete(message.channelId);
            void this.repost(message.channel)
                .catch((err) => logger.warn({ err }, 'sticky repost failed'));
        }, wait);
        timer.unref();
        this.timers.set(message.channelId, timer);
    }
    /** Deletes the previous copy and posts a fresh one at the bottom. */
    async repost(channel) {
        const sticky = await this.get(channel.id);
        // Nothing to post: an empty sticky left by an older version is skipped, not sent.
        if (!sticky?.enabled || !String(sticky.content ?? '').trim())
            return;
        if (sticky.messageId) {
            await channel.messages.delete(sticky.messageId).catch(() => undefined);
        }
        const posted = await channel.send(this.render(sticky)).catch(() => null);
        if (!posted)
            return;
        this.lastPosted.set(channel.id, Date.now());
        await db.update(schema.stickyMessages)
            .set({ messageId: posted.id, postCount: sticky.postCount + 1 })
            .where(eq(schema.stickyMessages.channelId, channel.id));
        await this.invalidate(channel.id);
    }
    render(sticky) {
        if (!sticky.useEmbed)
            return { content: sticky.content, plain: true };
        return {
            embeds: [buildEmbed({}, {
                    title: sticky.title ? `${sticky.title}` : undefined,
                    description: sticky.content,
                    timestamp: false,
                })],
        };
    }
    async get(channelId) {
        return remember(`bounty:sticky:${channelId}`, TTL.guildConfig, async () => {
            const [row] = await db.select().from(schema.stickyMessages)
                .where(eq(schema.stickyMessages.channelId, channelId)).limit(1);
            return row ?? null;
        });
    }
    invalidate = (channelId) => forget(`bounty:sticky:${channelId}`);
}
/* -------------------------------------------------------------- commands */
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
function targetChannel(ctx, index = 0) {
    const raw = ctx.args[index];
    const id = raw?.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw ?? '') ? raw : null);
    if (!id)
        return ctx.channel;
    const channel = ctx.guild.channels.cache.get(id);
    if (!channel?.isTextBased())
        throw new UsageError('That is not a text channel.');
    return channel;
}
export const sticky = defineCommand({
    name: 'sticky',
    aliases: ['stickymessage', 'stick'],
    module: 'Utility',
    description: 'Keep a message pinned to the bottom of a channel',
    usage: 'sticky <text>',
    examples: ['sticky Read the rules before posting'],
    userPermissions: [PermissionFlagsBits.ManageMessages],
    botPermissions: [PermissionFlagsBits.ManageMessages],
    execute: async (ctx) => {
        const text = ctx.rest();
        if (!text) {
            throw new UsageError('Give the text that should stay at the bottom.', `Example: \`${ctx.guildConfig.prefix}sticky Read the rules before posting\``);
        }
        if (text.length > 2000)
            throw new UsageError('Keep it under 2000 characters.');
        await save(ctx, ctx.channel.id, { content: text, enabled: true });
        await ctx.client.sticky.repost(ctx.channel);
        return ctx.ok(`Sticky set in ${ctx.channel}. It follows the conversation down.`);
    },
    subcommands: {
        channel: {
            name: 'channel', aliases: ['set'], module: 'Utility',
            description: 'Set a sticky in another channel',
            usage: 'sticky channel <#channel> <text>',
            execute: async (ctx) => {
                const channel = targetChannel(ctx);
                const text = ctx.rest(1);
                if (!text)
                    throw new UsageError('Give the channel, then the text.');
                await save(ctx, channel.id, { content: text, enabled: true });
                await ctx.client.sticky.repost(channel);
                return ctx.ok(`Sticky set in ${channel}.`);
            },
        },
        title: {
            name: 'title', module: 'Utility',
            description: 'Give the sticky a heading',
            usage: 'sticky title <text|none>',
            execute: async (ctx) => {
                const text = ctx.rest();
                const clear = !text || text.toLowerCase() === 'none';
                await save(ctx, ctx.channel.id, { title: clear ? null : text.slice(0, 200), useEmbed: true });
                await ctx.client.sticky.repost(ctx.channel);
                return ctx.ok(clear ? 'Heading removed.' : `Heading set to **${text}**.`);
            },
        },
        color: {
            name: 'color', aliases: ['colour'], module: 'Utility',
            description: 'Set the sticky embed colour',
            usage: 'sticky color <hex>',
            execute: async (ctx) => {
                const raw = (ctx.args[0] ?? '').replace('#', '');
                if (!/^[0-9a-f]{6}$/i.test(raw))
                    throw new UsageError('Give a hex colour like `#B5BAC1`.');
                await save(ctx, ctx.channel.id, { color: raw.toUpperCase(), useEmbed: true });
                await ctx.client.sticky.repost(ctx.channel);
                return ctx.ok(`Sticky colour set to \`#${raw.toUpperCase()}\`.`);
            },
        },
        plain: {
            name: 'plain', aliases: ['text'], module: 'Utility',
            description: 'Send the sticky as plain text instead of an embed',
            execute: async (ctx) => {
                await save(ctx, ctx.channel.id, { useEmbed: false });
                await ctx.client.sticky.repost(ctx.channel);
                return ctx.ok('Sticky now posts as plain text.');
            },
        },
        embed: {
            name: 'embed', module: 'Utility',
            description: 'Send the sticky as an embed',
            execute: async (ctx) => {
                await save(ctx, ctx.channel.id, { useEmbed: true });
                await ctx.client.sticky.repost(ctx.channel);
                return ctx.ok('Sticky now posts as an embed.');
            },
        },
        toggle: {
            name: 'toggle', aliases: ['pause'], module: 'Utility',
            description: 'Pause or resume the sticky without deleting it',
            execute: async (ctx) => {
                const current = await ctx.client.sticky.get(ctx.channel.id);
                if (!current)
                    throw new UsageError('No sticky in this channel.');
                await save(ctx, ctx.channel.id, { enabled: !current.enabled });
                if (current.enabled && current.messageId) {
                    await ctx.channel.messages.delete(current.messageId).catch(() => undefined);
                }
                else {
                    await ctx.client.sticky.repost(ctx.channel);
                }
                return ctx.ok(current.enabled ? 'Sticky paused.' : 'Sticky is back.');
            },
        },
        list: {
            name: 'list', aliases: ['show'], module: 'Utility',
            description: 'Every sticky in the server',
            execute: async (ctx) => {
                const rows = await db.select().from(schema.stickyMessages)
                    .where(eq(schema.stickyMessages.guildId, ctx.guild.id));
                if (!rows.length)
                    return ctx.warn('No stickies set up.');
                return ctx.send({
                    title: `Sticky messages`,
                    description: rows.map((r) => `<#${r.channelId}> ${r.enabled ? '' : '*(paused)*'}\n` +
                        `\`${r.content.slice(0, 60)}${r.content.length > 60 ? '…' : ''}\` · reposted ${r.postCount}×`)
                        .join('\n\n'),
                });
            },
        },
        remove: {
            name: 'remove', aliases: ['delete', 'clear'], module: 'Utility',
            description: 'Remove the sticky from this channel',
            execute: async (ctx) => {
                const current = await ctx.client.sticky.get(ctx.channel.id);
                if (!current)
                    throw new UsageError('No sticky in this channel.');
                if (current.messageId) {
                    await ctx.channel.messages.delete(current.messageId).catch(() => undefined);
                }
                await db.delete(schema.stickyMessages)
                    .where(eq(schema.stickyMessages.channelId, ctx.channel.id));
                await ctx.client.sticky.invalidate(ctx.channel.id);
                return ctx.ok('Sticky removed.');
            },
        },
    },
});
async function save(ctx, channelId, patch) {
    // A look changed (embed, plain, heading, colour) where there is no sticky used to make an empty one,
    // which Discord refuses to post, and bounty then tried again after every message in the channel.
    if (patch.content === undefined && !(await ctx.client.sticky.get(channelId)))
        throw new UsageError('No sticky in this channel.', `Set one first: \`${ctx.guildConfig.prefix}sticky <text>\`.`);
    await db.insert(schema.stickyMessages)
        .values({
        guildId: ctx.guild.id,
        channelId,
        content: patch.content ?? '',
        createdBy: ctx.author.id,
        ...patch,
    })
        .onConflictDoUpdate({ target: schema.stickyMessages.channelId, set: patch });
    await ctx.client.sticky.invalidate(channelId);
}
//# sourceMappingURL=sticky.js.map