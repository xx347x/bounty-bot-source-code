/**
 * Starboard and clownboard.
 *
 * When a message gets enough of the board's reaction, a copy is posted to the
 * board channel and kept in sync as people add and remove reactions. The two
 * boards are the same machine with different tables, emoji and wording:
 *   starboard   ⭐  the best messages
 *   clownboard  🤡  the worst ones
 *
 * Copies are Components V2 cards: the author, every image, what the message
 * replied to, and a jump button. Copies made before this change were embeds
 * and are edited as embeds, because Discord will not change a message's format.
 */
import { Events, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { and, desc, eq, sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { buildEmbed, ts } from '../../../core/branding.js';
import { forget, remember, TTL } from '../../../core/cache.js';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';

const KINDS = {
    star: { label: 'Starboard', noun: 'star', configs: schema.starboardConfigs, entries: schema.starboardEntries, cache: 'starboard', emoji: '⭐', cmd: 'starboard',
        tier: (n, e) => (e !== '⭐' ? e : n >= 25 ? '✨' : n >= 10 ? '💫' : n >= 5 ? '🌟' : '⭐') },
    clown: { label: 'Clownboard', noun: 'clown', configs: schema.clownboardConfigs, entries: schema.clownboardEntries, cache: 'clownboard', emoji: '🤡', cmd: 'clownboard',
        tier: (n, e) => (e !== '🤡' ? e : n >= 10 ? '🤡🤡🤡' : n >= 5 ? '🤡🤡' : '🤡') },
};
const emojiKey = (e) => (e.id ? `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>` : e.name);
const sameEmoji = (e, wanted) => emojiKey(e) === wanted || e.name === wanted || (e.id && wanted.includes(e.id));

/** The board copy of a message. */
export function boardCard(kind, full, count, cfg, replied) {
    const k = KINDS[kind];
    const images = [...full.attachments.values()].filter((a) => a.contentType?.startsWith('image/')).map((a) => a.url);
    for (const e of full.embeds) {
        if (e.image?.url) images.push(e.image.url);
        else if (e.thumbnail?.url && !e.video) images.push(e.thumbnail.url);
    }
    const others = [...full.attachments.values()].filter((a) => !a.contentType?.startsWith('image/'));
    const sticker = full.stickers.first();
    const header = `${k.tier(count, cfg.emoji)} **${count}** · <#${full.channelId}>`;
    const author = `**${full.member?.displayName ?? full.author.globalName ?? full.author.username}**\n-# @${full.author.username} · ${ts(full.createdAt)}`;
    const parts = [];
    parts.push({ type: 9, components: [{ type: 10, content: `${header}\n${author}` }], accessory: { type: 11, media: { url: full.author.displayAvatarURL({ size: 128, extension: 'png' }) } } });
    if (replied?.content)
        parts.push({ type: 10, content: `-# ↪ Replying to **${replied.author.username}**: ${replied.content.replace(/\n/g, ' ').slice(0, 140)}` });
    const text = (full.content ?? '').slice(0, 3000) + (sticker ? `\n-# Sticker: ${sticker.name}` : '') + (others.length ? `\n-# ${others.length} more file${others.length === 1 ? '' : 's'}` : '');
    if (text.trim()) parts.push({ type: 10, content: text });
    if (images.length) parts.push({ type: 12, items: images.slice(0, 4).map((url) => ({ media: { url } })) });
    parts.push({ type: 14, divider: true, spacing: 1 });
    parts.push({ type: 1, components: [{ type: 2, style: 5, label: 'Jump to message', url: full.url }] });
    return { flags: MessageFlags.IsComponentsV2, components: [{ type: 17, components: parts }], allowedMentions: { parse: [] } };
}
/** The old embed shape, for copies that were posted as embeds. */
function legacyPayload(kind, full, count, cfg) {
    return {
        content: `${KINDS[kind].tier(count, cfg.emoji)} **${count}** · <#${full.channelId}>`,
        embeds: [buildEmbed({}, {
            author: { name: full.author.username, iconURL: full.author.displayAvatarURL({ size: 64 }) },
            description: full.content?.slice(0, 2000) || undefined,
            image: full.attachments.find((a) => a.contentType?.startsWith('image/'))?.url,
            fields: [{ name: '​', value: `[Jump to message](${full.url})` }],
            footer: `${full.id}`,
        })],
        legacyEmbeds: true,
    };
}

export class BoardEngine {
    client;
    kind;
    constructor(client, kind = 'star') {
        this.client = client;
        this.kind = kind;
    }
    attach() {
        const run = (reaction) => void this.onReaction(reaction).catch((err) => logger.warn({ err: err.message, board: this.kind }, 'board update failed'));
        this.client.on(Events.MessageReactionAdd, run);
        this.client.on(Events.MessageReactionRemove, run);
        // Deleting the original takes it off the board too.
        this.client.on(Events.MessageDelete, (message) => void this.onDelete(message).catch(() => undefined));
    }
    get k() {
        return KINDS[this.kind];
    }
    async config(guildId) {
        return remember(`bounty:${this.k.cache}:${guildId}`, TTL.guildConfig, async () => {
            const [row] = await db.select().from(this.k.configs).where(eq(this.k.configs.guildId, guildId)).limit(1);
            return row ?? null;
        });
    }
    async onDelete(message) {
        if (!message.guildId)
            return;
        const E = this.k.entries;
        const [entry] = await db.select().from(E).where(and(eq(E.guildId, message.guildId), eq(E.messageId, message.id))).limit(1);
        if (!entry)
            return;
        const cfg = await this.config(message.guildId);
        const ch = message.guild?.channels.cache.get(cfg?.channelId ?? '');
        await ch?.messages.delete(entry.starMessageId).catch(() => undefined);
        await db.delete(E).where(and(eq(E.guildId, message.guildId), eq(E.messageId, message.id)));
    }
    async onReaction(reaction) {
        if (reaction.partial)
            reaction = await reaction.fetch().catch(() => reaction);
        const message = reaction.message;
        if (!message.guildId)
            return;
        const config = await this.config(message.guildId);
        if (!config?.enabled || !sameEmoji(reaction.emoji, config.emoji))
            return;
        if (message.channelId === config.channelId || (config.ignoredChannelIds ?? []).includes(message.channelId) || (config.ignoredChannelIds ?? []).includes(message.channel?.parentId))
            return;
        if (!config.allowNsfw && message.channel?.nsfw)
            return;
        const full = message.partial ? await message.fetch().catch(() => null) : message;
        if (!full || full.author?.bot && full.author.id === this.client.user.id)
            return;
        const r = full.reactions.cache.find((x) => sameEmoji(x.emoji, config.emoji));
        let count = r?.count ?? 0;
        if (!config.allowSelfStar && r) {
            const users = await r.users.fetch().catch(() => null);
            if (users?.has(full.author.id)) count -= 1;
        }
        const E = this.k.entries;
        const [existing] = await db.select().from(E).where(and(eq(E.guildId, message.guildId), eq(E.messageId, full.id))).limit(1);
        if (count < config.threshold && !existing)
            return;
        const board = message.guild.channels.cache.get(config.channelId);
        if (!board?.isTextBased())
            return;
        const replied = full.reference?.messageId ? await full.channel.messages.fetch(full.reference.messageId).catch(() => null) : null;
        if (existing?.starMessageId) {
            const copy = await board.messages.fetch(existing.starMessageId).catch(() => null);
            if (count < config.threshold) {
                await copy?.delete().catch(() => undefined);
                await db.delete(E).where(and(eq(E.guildId, message.guildId), eq(E.messageId, full.id)));
                return;
            }
            const isCard = copy?.flags?.has(MessageFlags.IsComponentsV2);
            await copy?.edit(isCard ? boardCard(this.kind, full, count, config, replied) : legacyPayload(this.kind, full, count, config)).catch(() => undefined);
            await db.update(E).set({ starCount: count }).where(and(eq(E.guildId, message.guildId), eq(E.messageId, full.id)));
            return;
        }
        const posted = await board.send(boardCard(this.kind, full, count, config, replied)).catch((err) => { logger.debug({ err: err.message }, 'board post failed'); return null; });
        if (!posted)
            return;
        await db.insert(E).values({ guildId: message.guildId, messageId: full.id, channelId: full.channelId, authorId: full.author.id, starMessageId: posted.id, starCount: count })
            .onConflictDoUpdate({ target: [E.guildId, E.messageId], set: { starMessageId: posted.id, starCount: count } });
    }
}
export class StarboardEngine extends BoardEngine {
    constructor(client) { super(client, 'star'); }
    static invalidate = (guildId) => forget(`bounty:starboard:${guildId}`);
}
export class ClownboardEngine extends BoardEngine {
    constructor(client) { super(client, 'clown'); }
    static invalidate = (guildId) => forget(`bounty:clownboard:${guildId}`);
}

/* -------------------------------------------------------------- commands */
const manage = [PermissionFlagsBits.ManageGuild];
function boardCommand(kind, name, aliases, description) {
    const k = KINDS[kind];
    const engineOf = (ctx) => (kind === 'star' ? ctx.client.starboard : ctx.client.clownboard);
    const save = async (ctx, patch) => {
        await db.insert(schema.guilds).values({ id: ctx.guild.id }).onConflictDoNothing();
        const current = await engineOf(ctx)?.config(ctx.guild.id);
        if (!current && !patch.channelId)
            throw new UsageError(`Set up the ${k.label.toLowerCase()} first: \`${ctx.guildConfig.prefix}${k.cmd} setup #channel\``);
        await db.insert(k.configs).values({ guildId: ctx.guild.id, channelId: patch.channelId ?? current.channelId, ...patch })
            .onConflictDoUpdate({ target: k.configs.guildId, set: patch });
        await forget(`bounty:${k.cache}:${ctx.guild.id}`);
    };
    const channelArg = (ctx) => ctx.args[0]?.match(/\d{17,20}/)?.[0];
    return defineCommand({
        name, aliases, module: 'Utility', description,
        usage: `${name}`,
        execute: async (ctx) => {
            const c = await engineOf(ctx)?.config(ctx.guild.id);
            const p = ctx.guildConfig.prefix;
            if (!c)
                return ctx.send({ description: `No ${k.label.toLowerCase()} yet. An admin sets one up with \`${p}${name} setup #channel\`.` });
            const [{ n }] = await db.select({ n: sql`count(*)::int` }).from(k.entries).where(eq(k.entries.guildId, ctx.guild.id));
            return ctx.send({
                title: `${c.emoji} ${k.label} ${c.enabled ? '' : '(off)'}`,
                fields: [
                    { name: 'Channel', value: `<#${c.channelId}>`, inline: true },
                    { name: 'Needs', value: `${c.threshold} ${c.emoji}`, inline: true },
                    { name: 'On the board', value: String(n), inline: true },
                    { name: 'Self-reactions', value: c.allowSelfStar ? 'Count' : 'Ignored', inline: true },
                    { name: 'NSFW channels', value: c.allowNsfw ? 'Included' : 'Ignored', inline: true },
                    { name: 'Ignored channels', value: (c.ignoredChannelIds ?? []).map((id) => `<#${id}>`).join(' ') || 'None', inline: true },
                ],
                footer: `${p}${name} top · random · stats · setup · emoji · threshold · ignore`,
            });
        },
        subcommands: {
            setup: {
                name: 'setup', aliases: ['channel'], module: 'Utility', userPermissions: manage,
                description: `Choose the ${k.label.toLowerCase()} channel`, usage: `${name} setup <#channel>`,
                execute: async (ctx) => {
                    const id = channelArg(ctx);
                    if (!id || !ctx.guild.channels.cache.get(id)?.isTextBased())
                        throw new UsageError('Mention the channel the messages should collect in.');
                    await save(ctx, { channelId: id, enabled: true });
                    const c = await engineOf(ctx).config(ctx.guild.id);
                    return ctx.ok(`${k.label} is <#${id}>. Messages that get **${c?.threshold ?? 3}** ${c?.emoji ?? k.emoji} land there.`);
                },
            },
            emoji: {
                name: 'emoji', module: 'Utility', userPermissions: manage, description: 'Change the reaction that counts', usage: `${name} emoji <emoji>`,
                execute: async (ctx) => {
                    const raw = ctx.args[0];
                    if (!raw) throw new UsageError('Give the emoji to use.');
                    await save(ctx, { emoji: raw.slice(0, 64) });
                    return ctx.ok(`Now counting ${raw} reactions.`);
                },
            },
            threshold: {
                name: 'threshold', aliases: ['count', 'limit'], module: 'Utility', userPermissions: manage, description: 'How many reactions a message needs', usage: `${name} threshold <1-50>`,
                execute: async (ctx) => {
                    const n = Number.parseInt(ctx.args[0] ?? '', 10);
                    if (!Number.isInteger(n) || n < 1 || n > 50) throw new UsageError('Give a number between 1 and 50.');
                    await save(ctx, { threshold: n });
                    return ctx.ok(`Messages now need **${n}** reactions.`);
                },
            },
            selfstar: {
                name: 'selfstar', aliases: ['self'], module: 'Utility', userPermissions: manage, description: 'Count people reacting to their own message (on/off)', usage: `${name} selfstar <on|off>`,
                execute: async (ctx) => {
                    const on = /^(on|yes|true)$/i.test(ctx.args[0] ?? '');
                    await save(ctx, { allowSelfStar: on });
                    return ctx.ok(on ? 'Self-reactions count.' : 'Self-reactions no longer count.');
                },
            },
            nsfw: {
                name: 'nsfw', module: 'Utility', userPermissions: manage, description: 'Include NSFW channels (on/off)', usage: `${name} nsfw <on|off>`,
                execute: async (ctx) => {
                    const on = /^(on|yes|true)$/i.test(ctx.args[0] ?? '');
                    await save(ctx, { allowNsfw: on });
                    return ctx.ok(on ? 'NSFW channels are included.' : 'NSFW channels are left out.');
                },
            },
            ignore: {
                name: 'ignore', aliases: ['unignore', 'exclude'], module: 'Utility', userPermissions: manage,
                description: 'Leave a channel (or category) out, or put it back', usage: `${name} ignore <#channel>`,
                execute: async (ctx) => {
                    const id = channelArg(ctx);
                    if (!id || !ctx.guild.channels.cache.get(id)) throw new UsageError('Mention a channel or give a category ID.');
                    const c = await engineOf(ctx)?.config(ctx.guild.id);
                    const list = c?.ignoredChannelIds ?? [];
                    const has = list.includes(id);
                    await save(ctx, { ignoredChannelIds: has ? list.filter((x) => x !== id) : [...list, id].slice(0, 50) });
                    return ctx.ok(has ? `<#${id}> counts again.` : `<#${id}> is left out of the ${k.label.toLowerCase()}.`);
                },
            },
            top: {
                name: 'top', aliases: ['leaderboard', 'best'], module: 'Utility', description: `The most ${k.noun}red messages`,
                execute: async (ctx) => {
                    const rows = await db.select().from(k.entries).where(eq(k.entries.guildId, ctx.guild.id)).orderBy(desc(k.entries.starCount)).limit(10);
                    if (!rows.length) return ctx.warn(`Nothing on the ${k.label.toLowerCase()} yet.`);
                    const c = await engineOf(ctx)?.config(ctx.guild.id);
                    return ctx.send({ title: `Top of the ${k.label.toLowerCase()}`, description: rows.map((r, i) => `\`${i + 1}.\` ${c?.emoji ?? k.emoji} **${r.starCount}** · <@${r.authorId}> · [jump](https://discord.com/channels/${ctx.guild.id}/${r.channelId}/${r.messageId}) · ${ts(r.createdAt)}`).join('\n') });
                },
            },
            random: {
                name: 'random', aliases: ['rand'], module: 'Utility', description: `A random message from the ${k.label.toLowerCase()}`,
                execute: async (ctx) => {
                    const [r] = await db.select().from(k.entries).where(eq(k.entries.guildId, ctx.guild.id)).orderBy(sql`random()`).limit(1);
                    if (!r) return ctx.warn(`Nothing on the ${k.label.toLowerCase()} yet.`);
                    const ch = ctx.guild.channels.cache.get(r.channelId);
                    const msg = ch?.isTextBased() ? await ch.messages.fetch(r.messageId).catch(() => null) : null;
                    if (!msg) return ctx.send({ description: `${k.emoji} **${r.starCount}** · <@${r.authorId}> · [jump](https://discord.com/channels/${ctx.guild.id}/${r.channelId}/${r.messageId})` });
                    const c = await engineOf(ctx).config(ctx.guild.id);
                    return ctx.send(boardCard(kind, msg, r.starCount, c ?? { emoji: k.emoji }, null));
                },
            },
            stats: {
                name: 'stats', aliases: ['users', 'people'], module: 'Utility', description: `Who has the most ${k.noun}s`,
                execute: async (ctx) => {
                    const rows = await db.select({ author: k.entries.authorId, total: sql`sum(${k.entries.starCount})::int`, posts: sql`count(*)::int` })
                        .from(k.entries).where(eq(k.entries.guildId, ctx.guild.id)).groupBy(k.entries.authorId).orderBy(sql`sum(${k.entries.starCount}) desc`).limit(10);
                    if (!rows.length) return ctx.warn(`Nothing on the ${k.label.toLowerCase()} yet.`);
                    const c = await engineOf(ctx)?.config(ctx.guild.id);
                    return ctx.send({ title: `${k.label} stats`, description: rows.map((r, i) => `\`${i + 1}.\` <@${r.author}> · ${c?.emoji ?? k.emoji} **${r.total}** across ${r.posts} message${r.posts === 1 ? '' : 's'}`).join('\n') });
                },
            },
            enable: {
                name: 'enable', aliases: ['on'], module: 'Utility', userPermissions: manage, description: `Turn the ${k.label.toLowerCase()} back on`,
                execute: async (ctx) => { await save(ctx, { enabled: true }); return ctx.ok(`${k.label} is on.`); },
            },
            disable: {
                name: 'disable', aliases: ['off'], module: 'Utility', userPermissions: manage, description: `Turn the ${k.label.toLowerCase()} off`,
                execute: async (ctx) => { await save(ctx, { enabled: false }); return ctx.warn(`${k.label} is off. Existing entries stay put.`); },
            },
        },
    });
}
export const starboard = boardCommand('star', 'starboard', ['star', 'stars'], 'Highlight the best messages, voted with ⭐ reactions');
export const clownboard = boardCommand('clown', 'clownboard', ['clown', 'clowns', 'cb'], 'Immortalise the worst messages, voted with 🤡 reactions');
