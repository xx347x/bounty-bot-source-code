/**
 * Records what `,snipe`, `,editsnipe` and `,rs` show.
 *
 * Deleted messages, edits and removed reactions go into short Redis lists per
 * channel (newest first, 20 kept, gone after two hours). Nothing is written to
 * the database: nobody needs a message someone deleted last week.
 */
import { Events } from 'discord.js';
import { key, redis, TTL } from '../../core/cache.js';
import { logger } from '../../core/logger.js';

export const KEEP = 20;
export const editKey = (channelId) => `bounty:editsnipe:${channelId}`;
export const reactionKey = (channelId) => `bounty:rsnipe:${channelId}`;

async function push(listKey, value) {
    await redis.multi()
        .lpush(listKey, JSON.stringify(value))
        .ltrim(listKey, 0, KEEP - 1)
        .expire(listKey, TTL.snipe)
        .exec();
}
const who = (user) => ({ authorId: user.id, authorName: user.username, avatar: user.displayAvatarURL({ size: 64, extension: 'png' }) });

export class SnipeEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        const safe = (fn) => (...args) => void fn(...args).catch((err) => logger.debug({ err }, 'snipe record failed'));
        this.client.on(Events.MessageDelete, safe(async (message) => {
            // An uncached message has no content to show.
            if (message.partial || !message.inGuild() || message.author?.bot)
                return;
            if (!message.content && !message.attachments.size && !message.stickers.size)
                return;
            await push(key.snipe(message.channelId), {
                content: message.content,
                attachments: [...message.attachments.values()].map((a) => a.proxyURL ?? a.url),
                stickers: [...message.stickers.values()].map((s) => s.name),
                ...who(message.author),
                createdAt: message.createdTimestamp,
                deletedAt: Date.now(),
            });
        }));
        this.client.on(Events.MessageUpdate, safe(async (before, after) => {
            if (before.partial || !after.inGuild() || after.author?.bot)
                return;
            if (before.content === after.content || !before.content)
                return;
            await push(editKey(after.channelId), {
                content: before.content,
                edited: after.content,
                ...who(after.author),
                url: after.url,
                editedAt: Date.now(),
            });
        }));
        this.client.on(Events.MessageReactionRemove, safe(async (reaction, user) => {
            if (user.bot)
                return;
            const message = reaction.message;
            if (!message.guildId)
                return;
            const e = reaction.emoji;
            await push(reactionKey(message.channelId), {
                emoji: e.id ? `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>` : e.name,
                userId: user.id,
                userName: user.username ?? (await this.client.users.fetch(user.id).catch(() => null))?.username ?? 'someone',
                url: `https://discord.com/channels/${message.guildId}/${message.channelId}/${message.id}`,
                removedAt: Date.now(),
            });
        }));
    }
}

/** Wipes every kind of snipe in a channel. Returns how many were removed. */
export async function clearSnipes(channelId) {
    const keys = [key.snipe(channelId), editKey(channelId), reactionKey(channelId)];
    const counts = await Promise.all(keys.map((k) => redis.llen(k).catch(() => 0)));
    await redis.del(...keys).catch(() => undefined);
    return counts.reduce((a, b) => a + b, 0);
}
