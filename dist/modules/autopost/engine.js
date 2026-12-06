/**
 * Posts into the channels set with `/pfps channel`, `/banners channel` and `/username drop`.
 *
 * Feeds live in Postgres (autopost_feeds), so they survive restarts. Every 20 seconds the engine
 * posts one picture into each pfp/banner feed that is due (its interval has passed). A picture is
 * never posted twice in the same server within 30 days. Drops come from one shared scanner
 * (drops.js) and go out in batches every few minutes to every drops channel.
 *
 * A feed whose channel was deleted, or where bounty can no longer post, is removed by itself; one
 * whose server lost premium slows to the free pace (two channels, every ten minutes) until it is back.
 */
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, Events, MediaGalleryBuilder, MediaGalleryItemBuilder,
    MessageFlags, PermissionFlagsBits, TextDisplayBuilder,
} from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { redis } from '../../core/cache.js';
import { logger } from '../../core/logger.js';
import { emoji } from '../../core/emoji.js';
import { idsHaveExtra } from '../../core/extras.js';
import { CATEGORIES, pickImage } from './sources.js';
import { recordDrop } from '../lookups/droplookup.js';
import { DropScanner } from './drops.js';

const TICK_MS = 20_000;
const SEEN_DAYS = 30;
const DROP_BATCH_MS = 3 * 60_000;
/**
 * Feeds are free: a server's first FREE_FEEDS channels of a kind, no faster than every FREE_MINUTES.
 * Premium (whoever set the feed up, or the server) lifts both. AUTOPOST_FREE=1 lifts them for everyone.
 */
export const FREE_FEEDS = 2;
export const FREE_MINUTES = 10;
const limitsOn = () => !/^(1|true|yes)$/i.test(process.env.AUTOPOST_FREE ?? '');
const unlimited = async (feed) => !limitsOn() || idsHaveExtra(feed.createdBy ?? null, feed.guildId, 'autopost.fast');

export const KIND_LABEL = { pfp: 'pfp', banner: 'banner' };

/** The message a picture goes out as: the picture, a small caption, and a link to where it came from. */
export function pictureMessage(kind, category, item) {
    const cat = CATEGORIES[category] ?? { label: category, emoji: '' };
    const c = new ContainerBuilder()
        .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(item.url)))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${cat.emoji} ${cat.label} ${kind === 'banner' ? 'banner' : 'pfp'} · from ${item.from}`));
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(item.url).setLabel('Download'));
    if (item.source)
        row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(item.source).setLabel(item.from === 'Pinterest' ? 'Pin' : 'Source'));
    c.addActionRowComponents(row);
    return { components: [c], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

export class AutopostEngine {
    client;
    feeds = [];
    timer = null;
    busy = false;
    scanner = null;
    found = { username: [], vanity: [] };
    lastDrop = Date.now();
    constructor(client) {
        this.client = client;
    }
    attach() {
        const start = () => void this.load().then(() => {
            this.timer = setInterval(() => void this.tick().catch((err) => logger.warn({ err }, 'autopost tick failed')), TICK_MS);
            this.timer.unref?.();
            this.scanner = new DropScanner(this.client, {
                wanted: () => ({
                    // Always on: `lookup <length>` lists what the scanner finds even with no drops channel anywhere.
                    usernames: true,
                    vanities: this.feeds.some((f) => f.kind === 'drops' && f.category !== 'usernames'),
                }),
                onFound: async (type, name) => {
                    const at = Date.now();
                    if (type === 'username')
                        await recordDrop(name, at);
                    // Only kept for posting when some server has a drops channel for it.
                    if (this.feeds.some((f) => f.kind === 'drops' && f.category !== (type === 'username' ? 'vanities' : 'usernames')))
                        this.found[type].push({ name, at });
                },
            });
            this.scanner.start();
        }).catch((err) => logger.warn({ err }, 'auto-post feeds could not be loaded; they start after the next restart'));
        if (this.client.isReady())
            start();
        else
            this.client.once(Events.ClientReady, start);
    }
    async load() {
        this.feeds = await db.select().from(schema.autopostFeeds);
        logger.info({ feeds: this.feeds.length }, 'auto-post feeds loaded');
    }
    list(guildId, kind) {
        return this.feeds.filter((f) => f.guildId === guildId && (!kind || f.kind === kind));
    }
    async set({ guildId, kind, category, channelId, intervalMinutes, createdBy }) {
        const row = { guildId, kind, category, channelId, intervalMinutes, createdBy, lastPostAt: null };
        await db.insert(schema.autopostFeeds).values(row).onConflictDoUpdate({
            target: [schema.autopostFeeds.guildId, schema.autopostFeeds.kind, schema.autopostFeeds.category],
            set: { channelId, intervalMinutes, createdBy, lastPostAt: null },
        });
        this.feeds = this.feeds.filter((f) => !(f.guildId === guildId && f.kind === kind && f.category === category));
        this.feeds.push({ ...row, createdAt: new Date() });
    }
    async remove(guildId, kind, category = null) {
        const cond = category
            ? and(eq(schema.autopostFeeds.guildId, guildId), eq(schema.autopostFeeds.kind, kind), eq(schema.autopostFeeds.category, category))
            : and(eq(schema.autopostFeeds.guildId, guildId), eq(schema.autopostFeeds.kind, kind));
        const gone = await db.delete(schema.autopostFeeds).where(cond).returning();
        this.feeds = this.feeds.filter((f) => !(f.guildId === guildId && f.kind === kind && (!category || f.category === category)));
        return gone.length;
    }
    /** A picture not posted in this server in the last 30 days, or null. */
    async freshPicture(guildId, kind, category) {
        const seenKey = (url) => `bounty:autopost:seen:${guildId}:${Buffer.from(url).toString('base64url').slice(-48)}`;
        const item = await pickImage(kind, category, async (url) => Boolean(await redis.exists(seenKey(url)).catch(() => 0)));
        if (item)
            await redis.set(seenKey(item.url), '1', 'EX', SEEN_DAYS * 86_400).catch(() => undefined);
        return item;
    }
    /** Can bounty post in this feed's channel? Null if the channel is gone or locked. */
    channelOf(feed) {
        const guild = this.client.guilds.cache.get(feed.guildId);
        const channel = guild?.channels.cache.get(feed.channelId);
        if (!guild || !channel?.isTextBased?.())
            return null;
        const perms = channel.permissionsFor(guild.members.me);
        if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]))
            return null;
        return channel;
    }
    async tick() {
        if (this.busy)
            return;
        this.busy = true;
        try {
            const now = Date.now();
            const due = this.feeds.filter((f) => f.kind !== 'drops' && (!f.lastPostAt || now - new Date(f.lastPostAt).getTime() >= f.intervalMinutes * 60_000 - 5000));
            for (const feed of due.slice(0, 40)) {
                // Not in this server any more (or not yet cached after a restart): try again next time.
                if (!this.client.guilds.cache.has(feed.guildId))
                    continue;
                if (!(await unlimited(feed))) {
                    // Without Premium a feed set faster (or a third channel) from a time the server had it slows down, it does not stop.
                    const mine = this.feeds.filter((f) => f.guildId === feed.guildId && f.kind === feed.kind);
                    if (mine.indexOf(feed) >= FREE_FEEDS)
                        continue;
                    if (feed.lastPostAt && now - new Date(feed.lastPostAt).getTime() < FREE_MINUTES * 60_000 - 5000)
                        continue;
                }
                feed.lastPostAt = new Date();
                const channel = this.channelOf(feed);
                if (!channel) {
                    logger.info({ guildId: feed.guildId, kind: feed.kind, category: feed.category }, 'auto-post channel gone or locked; feed removed');
                    await this.remove(feed.guildId, feed.kind, feed.category).catch(() => undefined);
                    continue;
                }
                const item = await this.freshPicture(feed.guildId, feed.kind, feed.category);
                if (!item)
                    continue;
                await channel.send(pictureMessage(feed.kind, feed.category, item)).catch((err) => logger.debug({ err: err?.message }, 'auto-post send failed'));
                await db.update(schema.autopostFeeds).set({ lastPostAt: feed.lastPostAt })
                    .where(and(eq(schema.autopostFeeds.guildId, feed.guildId), eq(schema.autopostFeeds.kind, feed.kind), eq(schema.autopostFeeds.category, feed.category)))
                    .catch(() => undefined);
            }
            if (now - this.lastDrop >= DROP_BATCH_MS)
                await this.postDrops();
        }
        finally {
            this.busy = false;
        }
    }
    /** Sends what the scanner found since the last batch to every drops channel. */
    async postDrops() {
        this.lastDrop = Date.now();
        const users = this.found.username.splice(0);
        const vanities = this.found.vanity.splice(0);
        if (!users.length && !vanities.length)
            return;
        for (const feed of this.feeds.filter((f) => f.kind === 'drops')) {
            const u = feed.category === 'vanities' ? [] : users;
            const v = feed.category === 'usernames' ? [] : vanities;
            if (!u.length && !v.length)
                continue;
            const channel = this.channelOf(feed);
            if (!channel)
                continue;
            await channel.send(dropMessage(u, v)).catch(() => undefined);
        }
    }
}

/** A batch of drops as one card. */
export function dropMessage(users, vanities) {
    const at = Math.floor(Date.now() / 1000);
    const lines = [`## ${emoji('prem_target')} Drops`];
    if (users.length) {
        lines.push(`### Usernames · ${users.length}`);
        lines.push(users.slice(0, 40).map((x) => `\`${x.name}\` · ${x.name.length} letters`).join('\n'));
    }
    if (vanities.length) {
        lines.push(`### Vanity URLs · ${vanities.length}`);
        lines.push(vanities.slice(0, 40).map((x) => `discord.gg/\`${x.name}\``).join('\n'));
    }
    lines.push(`-# Free when checked <t:${at}:R>. First come, first served.`);
    const c = new ContainerBuilder().setAccentColor(0xDBDEE1).addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n').slice(0, 3900)));
    return { components: [c], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
