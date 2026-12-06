/**
 * Live feeds.
 *
 * Announces new posts from a followed account into a channel. One command set
 * is generated per platform, so `,youtube add` and `,twitch add` behave
 * identically — the only difference is which fetcher runs.
 *
 * Honest state of each platform's API, because "why doesn't Instagram work"
 * deserves an answer up front:
 *
 *  - YouTube    RSS feed per channel, no key, reliable. Fully working.
 *  - Reddit     public JSON per subreddit/user, no key. Fully working.
 *  - Twitch     needs a free Twitch app (client id + secret) for live status.
 *  - Twitter/X  has no free API since 2023. Needs a paid tier or a third-party
 *               relay; the commands exist and store follows, but the fetcher
 *               only runs if TWITTER_BEARER is set.
 *  - TikTok     no official public API. Same as Twitter: stored, fetched only
 *               with a configured relay (TIKTOK_API).
 *  - Instagram  no public API. Same handling (INSTAGRAM_API).
 *  - Pinterest  RSS per user, no key, but often rate limited.
 *
 * So YouTube, Reddit and Pinterest work out of the box; the rest light up when
 * their key or relay is configured. Nothing silently pretends to work.
 */
import { ChannelType, PermissionFlagsBits, } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError, NotFoundError } from '../../../core/errors.js';
import { buildEmbed } from '../../../core/branding.js';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';
/** Each platform: how to display it, and how to fetch its latest post. */
const PLATFORMS = {
    youtube: {
        handleHint: 'The channel name or @handle, like @MrBeast',
        label: 'YouTube', colour: 0xff0000,
        async latest(feed) {
            // The channel RSS feed accepts a channel id or (via search) a handle.
            const id = feed.resolvedId ?? await resolveYouTube(feed.handle);
            if (!id)
                return null;
            const xml = await text(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`, 300);
            if (!xml)
                return null;
            const entry = xml.match(/<entry>([\s\S]*?)<\/entry>/)?.[1];
            if (!entry)
                return null;
            const videoId = entry.match(/<yt:videoId>(.*?)<\/yt:videoId>/)?.[1];
            const title = decode(entry.match(/<title>(.*?)<\/title>/)?.[1] ?? '');
            const published = entry.match(/<published>(.*?)<\/published>/)?.[1];
            if (!videoId)
                return null;
            return {
                id: videoId, title, url: `https://youtu.be/${videoId}`,
                timestamp: published ? Date.parse(published) : undefined,
                thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            };
        },
    },
    reddit: {
        handleHint: 'The subreddit, without r/ — like askreddit',
        label: 'Reddit', colour: 0xff4500,
        async latest(feed) {
            const sub = feed.handle.replace(/^r\//, '');
            const body = await json(`https://www.reddit.com/r/${encodeURIComponent(sub)}/new.json?limit=1`, 300);
            const post = body?.data?.children?.[0]?.data;
            if (!post)
                return null;
            return {
                id: post.id, title: post.title, url: `https://reddit.com${post.permalink}`,
                timestamp: post.created_utc * 1000,
                thumbnail: post.thumbnail?.startsWith('http') ? post.thumbnail : undefined,
            };
        },
    },
    pinterest: {
        handleHint: 'The Pinterest username',
        label: 'Pinterest', colour: 0xe60023,
        async latest(feed) {
            const xml = await text(`https://www.pinterest.com/${encodeURIComponent(feed.handle)}/feed.rss/`, 600);
            const item = xml?.match(/<item>([\s\S]*?)<\/item>/)?.[1];
            if (!item)
                return null;
            const link = item.match(/<link>(.*?)<\/link>/)?.[1] ?? '';
            const title = decode(item.match(/<title>(.*?)<\/title>/)?.[1] ?? 'New pin');
            return { id: link, title, url: link };
        },
    },
    twitch: {
        handleHint: 'The Twitch username, as it appears in their URL',
        label: 'Twitch', colour: 0x9146ff, needsConfig: 'TWITCH_CLIENT_ID and TWITCH_SECRET',
        async latest(feed) {
            if (!process.env.TWITCH_CLIENT_ID)
                return null;
            const token = await twitchToken();
            if (!token)
                return null;
            const body = await json(`https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(feed.handle)}`, 120, { 'client-id': process.env.TWITCH_CLIENT_ID, authorization: `Bearer ${token}` });
            const live = body?.data?.[0];
            if (!live)
                return null;
            // "id" is the stream id, so a new stream announces once.
            return {
                id: live.id, title: `${faIcon('live')} Live: ${live.title}`,
                url: `https://twitch.tv/${feed.handle}`, timestamp: Date.parse(live.started_at),
            };
        },
    },
    twitter: {
        handleHint: 'The X username, without the @',
        label: 'X', colour: 0x000000, needsConfig: 'TWITTER_BEARER',
        async latest(feed) {
            const relay = process.env.TWITTER_API;
            if (!relay)
                return null; // No free official API; needs a configured relay.
            const body = await json(relay.replace('{handle}', encodeURIComponent(feed.handle)), 120);
            if (!body?.id)
                return null;
            return { id: body.id, title: body.text ?? 'New post', url: body.url ?? `https://x.com/${feed.handle}`, timestamp: body.created };
        },
    },
    tiktok: {
        handleHint: 'The TikTok username, without the @',
        label: 'TikTok', colour: 0x000000, needsConfig: 'TIKTOK_API',
        async latest(feed) {
            const relay = process.env.TIKTOK_API;
            if (!relay)
                return null;
            const body = await json(relay.replace('{handle}', encodeURIComponent(feed.handle)), 300);
            if (!body?.id)
                return null;
            return { id: body.id, title: body.title ?? 'New TikTok', url: body.url ?? `https://tiktok.com/@${feed.handle}` };
        },
    },
    instagram: {
        handleHint: 'The Instagram username, without the @',
        label: 'Instagram', colour: 0x833ab4, needsConfig: 'INSTAGRAM_API',
        async latest(feed) {
            const relay = process.env.INSTAGRAM_API;
            if (!relay)
                return null;
            const body = await json(relay.replace('{handle}', encodeURIComponent(feed.handle)), 300);
            if (!body?.id)
                return null;
            return { id: body.id, title: body.caption ?? 'New post', url: body.url ?? `https://instagram.com/${feed.handle}`, thumbnail: body.thumbnail };
        },
    },
};
/* ------------------------------------------------------------- fetchers */
import { remember } from '../../../core/cache.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../../../core/emoji.js';
async function text(url, ttl) {
    return remember(`bounty:feedtxt:${url}`, ttl, async () => {
        const r = await fetch(url, { headers: { 'user-agent': 'Bounty-Bot' }, signal: AbortSignal.timeout(8000) }).catch(() => null);
        return r?.ok ? r.text() : null;
    });
}
async function json(url, ttl, headers) {
    return remember(`bounty:feedjson:${url}`, ttl, async () => {
        const r = await fetch(url, { headers: { 'user-agent': 'Bounty-Bot', ...headers }, signal: AbortSignal.timeout(8000) }).catch(() => null);
        return r?.ok ? r.json() : null;
    });
}
async function resolveYouTube(handle) {
    const clean = handle.replace(/^@/, '');
    if (/^UC[\w-]{22}$/.test(handle))
        return handle; // already a channel id
    const html = await text(`https://www.youtube.com/@${encodeURIComponent(clean)}`, 3600);
    return html?.match(/"channelId":"(UC[\w-]{22})"/)?.[1] ?? null;
}
async function twitchToken() {
    return remember('bounty:twitchtoken', 3000, async () => {
        const r = await fetch('https://id.twitch.tv/oauth2/token', {
            method: 'POST',
            body: new URLSearchParams({
                client_id: process.env.TWITCH_CLIENT_ID ?? '',
                client_secret: process.env.TWITCH_SECRET ?? '',
                grant_type: 'client_credentials',
            }),
            signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        const body = await r?.json().catch(() => null);
        return body?.access_token ?? null;
    });
}
const decode = (s) => s
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").trim();
/* --------------------------------------------------------------- engine */
export class FeedEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        // Poll on a timer. 5 minutes is frequent enough for post alerts and gentle
        // on the free APIs and relays.
        this.client.once('clientReady', () => {
            setInterval(() => void this.poll().catch((err) => logger.warn({ err }, 'feed poll failed')), 5 * 60_000).unref();
        });
    }
    async poll() {
        const rows = await db.select().from(schema.feeds).catch(() => []);
        for (const feed of rows) {
            const platform = PLATFORMS[feed.platform];
            const post = await platform.latest(feed).catch(() => null);
            if (!post)
                continue;
            // Nothing to do if we've already announced this post.
            if (feed.lastPostId === post.id)
                continue;
            // On the very first check, record the latest without announcing, so
            // adding a feed does not spam the last N posts.
            if (!feed.lastPostId) {
                await db.update(schema.feeds).set({ lastPostId: post.id, lastChecked: new Date() })
                    .where(eq(schema.feeds.id, feed.id));
                continue;
            }
            await this.announce(feed, post, platform);
            await db.update(schema.feeds).set({ lastPostId: post.id, lastChecked: new Date() })
                .where(eq(schema.feeds.id, feed.id));
        }
    }
    async announce(feed, post, platform) {
        const guild = this.client.guilds.cache.get(feed.guildId);
        const channel = guild?.channels.cache.get(feed.channelId);
        if (!channel)
            return;
        const ping = feed.pingRoleId ? `<@&${feed.pingRoleId}> ` : '';
        // Custom message substitutes {handle}, {title}, {url}.
        const filled = feed.message
            ?.replaceAll('{handle}', feed.handle)
            .replaceAll('{title}', post.title)
            .replaceAll('{url}', post.url);
        if (!feed.useEmbed) {
            await channel.send({
                content: `${ping}${filled ?? `**${feed.handle}** posted on ${platform.label}: **${post.title}**\n${post.url}`}`,
                allowedMentions: { roles: feed.pingRoleId ? [feed.pingRoleId] : [] },
            }).catch(() => undefined);
            return;
        }
        // Default embed: title, the handle and platform, the link, a thumbnail.
        await channel.send({
            content: ping || undefined,
            embeds: [buildEmbed({}, {
                    color: platform.colour,
                    author: { name: `${feed.handle} · ${platform.label}` },
                    title: post.title.slice(0, 250),
                    url: post.url,
                    description: filled ?? `[Open on ${platform.label}](${post.url})`,
                    thumbnail: post.thumbnail,
                    footer: post.timestamp ? undefined : platform.label,
                    timestamp: Boolean(post.timestamp),
                })],
            allowedMentions: { roles: feed.pingRoleId ? [feed.pingRoleId] : [] },
        }).catch(() => undefined);
    }
}
/* -------------------------------------------------------------- commands */
/** Builds an identical command tree for one platform. */
function feedCommands(platform, name, aliases) {
    const meta = PLATFORMS[platform];
    const hints = {
        channel: `Where the ${meta.label} alerts get posted`,
        handle: meta.handleHint,
        text: 'What to post. Use {handle}, {title} and {url} as placeholders',
        role: `The role to ping when ${meta.label} posts`,
        enabled: 'On for a rich embed, off for a plain message',
    };
    return defineCommand({
        name,
        aliases,
        module: 'Utility',
        description: `${meta.label} post alerts`,
        userPermissions: [PermissionFlagsBits.ManageGuild],
        subcommands: {
            add: {
                name: 'add', module: 'Utility',
                optionHints: hints,
                description: `Get told in a channel whenever they post on ${meta.label}`,
                usage: `${name} add <#channel> <handle>`,
                examples: [`${name} add #posts someone`],
                execute: async (ctx) => {
                    const channelId = ctx.args[0]?.match(/\d{17,20}/)?.[0];
                    const handle = ctx.args[1]?.replace(/^@/, '');
                    if (!channelId || !handle)
                        throw new UsageError(`Give the channel then the ${meta.label} handle.`);
                    const channel = ctx.guild.channels.cache.get(channelId);
                    if (channel?.type !== ChannelType.GuildText)
                        throw new UsageError('That is not a text channel.');
                    await db.insert(schema.feeds)
                        .values({ guildId: ctx.guild.id, channelId, platform, handle })
                        .onConflictDoNothing();
                    const note = meta.needsConfig
                        ? `\n-# ${meta.label} posts aren't coming through yet. The follow is saved and starts as soon as they are.`
                        : '';
                    return ctx.ok(`Now watching **${handle}** on ${meta.label} in <#${channelId}>.${note}`);
                },
            },
            remove: {
                name: 'remove', aliases: ['delete'], module: 'Utility',
                optionHints: hints,
                description: `Stop getting ${meta.label} alerts for someone`,
                usage: `${name} remove <#channel> <handle>`,
                execute: async (ctx) => {
                    const channelId = ctx.args[0]?.match(/\d{17,20}/)?.[0];
                    const handle = ctx.args[1]?.replace(/^@/, '');
                    if (!channelId || !handle)
                        throw new UsageError('Give the channel then the handle.');
                    const removed = await db.delete(schema.feeds).where(and(eq(schema.feeds.channelId, channelId), eq(schema.feeds.platform, platform), eq(schema.feeds.handle, handle))).returning();
                    if (!removed.length)
                        throw new NotFoundError('That feed was not set up.');
                    return ctx.ok(`Stopped watching **${handle}** in <#${channelId}>.`);
                },
            },
            message: {
                name: 'message', aliases: ['msg'], module: 'Utility',
                optionHints: hints,
                description: 'Change the wording rival posts for them',
                usage: `${name} message <handle> <text>`,
                examples: [`${name} message someone {handle} just posted! {url}`],
                execute: async (ctx) => {
                    const handle = ctx.args[0]?.replace(/^@/, '');
                    const message = ctx.rest(1);
                    if (!handle || !message)
                        throw new UsageError('Give the handle then the message. Variables: {handle}, {title}, {url}.');
                    const updated = await db.update(schema.feeds).set({ message })
                        .where(and(eq(schema.feeds.guildId, ctx.guild.id), eq(schema.feeds.platform, platform), eq(schema.feeds.handle, handle)))
                        .returning();
                    if (!updated.length)
                        throw new NotFoundError('No feed for that handle. Add it first.');
                    return ctx.ok(`Custom message set for **${handle}**.`);
                },
                subcommands: {
                    view: {
                        name: 'view', module: 'Utility',
                        description: 'Show the custom message for a handle',
                        usage: `${name} message view <handle>`,
                        execute: async (ctx) => {
                            const handle = ctx.args[0]?.replace(/^@/, '');
                            const [feed] = await db.select().from(schema.feeds).where(and(eq(schema.feeds.guildId, ctx.guild.id), eq(schema.feeds.platform, platform), eq(schema.feeds.handle, handle ?? ''))).limit(1);
                            if (!feed)
                                throw new NotFoundError('No feed for that handle.');
                            return ctx.send({
                                title: `${handle} on ${meta.label}`,
                                description: feed.message ? `\`\`\`${feed.message}\`\`\`` : 'Using the default message.',
                                fields: [{ name: 'Format', value: feed.useEmbed ? 'Embed' : 'Plain text', inline: true }],
                            });
                        },
                    },
                },
            },
            embed: {
                name: 'embed', module: 'Utility',
                optionHints: hints,
                description: 'Switch between a rich embed and a plain message',
                usage: `${name} embed <handle> <on|off>`,
                execute: async (ctx) => {
                    const handle = ctx.args[0]?.replace(/^@/, '');
                    const on = ctx.args[1]?.toLowerCase() !== 'off';
                    const updated = await db.update(schema.feeds).set({ useEmbed: on })
                        .where(and(eq(schema.feeds.guildId, ctx.guild.id), eq(schema.feeds.platform, platform), eq(schema.feeds.handle, handle ?? '')))
                        .returning();
                    if (!updated.length)
                        throw new NotFoundError('No feed for that handle.');
                    return ctx.ok(`**${handle}** now posts as ${on ? 'an embed' : 'plain text'}.`);
                },
            },
            ping: {
                name: 'ping', module: 'Utility',
                optionHints: hints,
                description: 'Ping a role whenever they post',
                usage: `${name} ping <handle> <role|none>`,
                execute: async (ctx) => {
                    const handle = ctx.args[0]?.replace(/^@/, '');
                    const roleId = ['none', 'off'].includes((ctx.args[1] ?? '').toLowerCase()) ? null : ctx.args[1]?.match(/\d{17,20}/)?.[0];
                    // No role and not "none": there is nothing to save (this used to fail as "Something broke").
                    if (roleId === undefined)
                        throw new UsageError('Give the handle, then a role to ping or `none`.', `Example: ${ctx.guildConfig.prefix}${name} ping ${handle ?? 'handle'} @Notifications`);
                    const updated = await db.update(schema.feeds).set({ pingRoleId: roleId })
                        .where(and(eq(schema.feeds.guildId, ctx.guild.id), eq(schema.feeds.platform, platform), eq(schema.feeds.handle, handle ?? '')))
                        .returning();
                    if (!updated.length)
                        throw new NotFoundError('No feed for that handle.');
                    return ctx.ok(roleId ? `<@&${roleId}> will be pinged for **${handle}**.` : `Ping removed for **${handle}**.`);
                },
            },
            list: {
                name: 'list', module: 'Utility',
                description: `Show every ${meta.label} account you are watching`,
                execute: async (ctx) => {
                    const rows = await db.select().from(schema.feeds).where(and(eq(schema.feeds.guildId, ctx.guild.id), eq(schema.feeds.platform, platform)));
                    if (!rows.length)
                        return ctx.warn(`No ${meta.label} feeds set up.`);
                    return ctx.send({
                        title: `${meta.label} feeds`,
                        description: rows.map((f) => `**${f.handle}** → <#${f.channelId}>${f.pingRoleId ? ` · pings <@&${f.pingRoleId}>` : ''}${f.useEmbed ? '' : ' · plain'}`).join('\n'),
                    });
                },
            },
        },
    });
}
const youtubeCmd = feedCommands('youtube', 'youtube', ['yt']);
const twitchCmd = feedCommands('twitch', 'twitch', ['ttv']);
const twitterCmd = feedCommands('twitter', 'twitter', ['x']);
const tiktokCmd = feedCommands('tiktok', 'tiktok', ['tt']);
const instagramCmd = feedCommands('instagram', 'instagram', ['ig', 'insta']);
const redditCmd = feedCommands('reddit', 'reddit', ['rd']);
const pinterestCmd = feedCommands('pinterest', 'pinterest', ['pin']);
/**
 * All feed platforms under one parent, to stay under Discord's 100 top-level
 * slash cap. `,feed youtube add #ch handle`, `,feed twitch list`, and so on.
 * Each platform keeps its own subcommands untouched.
 */
export const feed = defineCommand({
    name: 'feed',
    aliases: ['feeds', 'livefeed'],
    module: 'Utility',
    description: 'Post alerts from YouTube, Twitch, Reddit and more',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    subcommands: {
        youtube: { ...youtubeCmd, name: 'youtube' },
        twitch: { ...twitchCmd, name: 'twitch' },
        twitter: { ...twitterCmd, name: 'twitter' },
        tiktok: { ...tiktokCmd, name: 'tiktok' },
        instagram: { ...instagramCmd, name: 'instagram' },
        reddit: { ...redditCmd, name: 'reddit' },
        pinterest: { ...pinterestCmd, name: 'pinterest' },
    },
});
//# sourceMappingURL=feeds.js.map