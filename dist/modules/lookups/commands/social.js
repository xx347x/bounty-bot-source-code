/**
 * Instagram, TikTok, Snapchat and X (Twitter) lookups.
 *
 * Data comes from Bounty's own lookup engine (core/lookup/), which talks to
 * each platform directly: Instagram's and Snapchat's public pages, TikWM for
 * TikTok and FxTwitter for X. None of them needs a key.
 *
 * Command names, aliases and the plain `instagram <username>` /
 * `tiktok <username>` / `snapchat <username>` / `xuser <handle>` usage are
 * unchanged. Retired because no free source serves them: `instagram reels`,
 * `trending`, `comments`, `download` and `search` (Instagram needs a login
 * for those) and `xuser tweets` (X's timelines are paid-API only).
 */
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { bountyApi } from '../../../core/lookup/index.js';
import { renderObject, renderList } from './bounty-lookup.js';

function slug(ctx, pattern, label) {
    const value = ctx.args[0]?.replace(/^@/, '');
    if (!value || !pattern.test(value))
        throw new UsageError(`Give ${label}.`);
    return value;
}

export const instagram = defineCommand({
    name: 'instagram',
    aliases: ['ig', 'insta'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Look up a public Instagram profile',
    usage: 'instagram <username>',
    cooldown: { uses: 4, windowMs: 15_000 },
    execute: async (ctx) => {
        const username = slug(ctx, /^[\w.]{1,30}$/, 'an Instagram username');
        const data = await bountyApi('/v1/instagram/profile', { username });
        return ctx.send(renderObject({ ctx, platform: 'instagram', title: `@${username}`, url: `https://instagram.com/${username}`, data }));
    },
    subcommands: {
        posts: {
            name: 'posts', module: 'Lookups', dmSafe: true,
            description: 'A profile\'s latest posts',
            usage: 'instagram posts <username>',
            cooldown: { uses: 4, windowMs: 15_000 },
            execute: async (ctx) => {
                const username = slug(ctx, /^[\w.]{1,30}$/, 'an Instagram username');
                const data = await bountyApi('/v1/instagram/posts', { username });
                return ctx.send(renderList({ ctx, platform: 'instagram', title: `@${username} — recent posts`, data, emptyMessage: 'No posts found for that account, or it\'s private.' }));
            },
        },
        post: {
            name: 'post', module: 'Lookups', dmSafe: true,
            description: 'A specific post or reel',
            usage: 'instagram post <url>',
            cooldown: { uses: 4, windowMs: 15_000 },
            execute: async (ctx) => {
                const url = ctx.rest();
                if (!url)
                    throw new UsageError('Give an Instagram post or reel URL.');
                const data = await bountyApi('/v1/instagram/post', { url });
                return ctx.send(renderObject({ ctx, platform: 'instagram', title: 'Instagram post', data }));
            },
        },
    },
});

export const snapchat = defineCommand({
    name: 'snapchat',
    aliases: ['snap'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Look up a public Snapchat profile',
    usage: 'snapchat <username>',
    cooldown: { uses: 4, windowMs: 15_000 },
    execute: async (ctx) => {
        const username = slug(ctx, /^[\w.-]{1,30}$/, 'a Snapchat username');
        const data = await bountyApi('/v1/snapchat/profile', { username });
        return ctx.send(renderObject({ ctx, platform: 'snapchat', title: `@${username}`, url: `https://www.snapchat.com/add/${username}`, data }));
    },
    subcommands: {
        spotlight: {
            name: 'spotlight', module: 'Lookups', dmSafe: true,
            description: 'A Snapchat Spotlight video',
            usage: 'snapchat spotlight <url>',
            cooldown: { uses: 4, windowMs: 15_000 },
            execute: async (ctx) => {
                const url = ctx.rest();
                if (!url)
                    throw new UsageError('Give a Snapchat Spotlight URL.');
                const data = await bountyApi('/v1/snapchat/spotlight', { url });
                return ctx.send(renderObject({ ctx, platform: 'snapchat', title: 'Snapchat Spotlight', data }));
            },
        },
    },
});

export const tiktok = defineCommand({
    name: 'tiktok',
    aliases: ['tt'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Look up a public TikTok profile',
    usage: 'tiktok <username>',
    cooldown: { uses: 4, windowMs: 15_000 },
    execute: async (ctx) => {
        const username = slug(ctx, /^[\w.]{1,30}$/, 'a TikTok username');
        const data = await bountyApi('/v1/tiktok/profile', { username });
        return ctx.send(renderObject({ ctx, platform: 'tiktok', title: `@${username}`, url: `https://www.tiktok.com/@${username}`, data }));
    },
    subcommands: {
        posts: {
            name: 'posts', module: 'Lookups', dmSafe: true,
            description: 'Recent posts from a profile',
            usage: 'tiktok posts <username>',
            cooldown: { uses: 4, windowMs: 15_000 },
            execute: async (ctx) => {
                const username = slug(ctx, /^[\w.]{1,30}$/, 'a TikTok username');
                const data = await bountyApi('/v1/tiktok/posts', { username });
                return ctx.send(renderList({ ctx, platform: 'tiktok', title: `@${username} — recent posts`, data, emptyMessage: 'No posts found for that account, or it\'s private.' }));
            },
        },
        trending: {
            name: 'trending', module: 'Lookups', dmSafe: true,
            description: 'Currently trending videos',
            usage: 'tiktok trending [region]',
            cooldown: { uses: 4, windowMs: 15_000 },
            execute: async (ctx) => {
                const region = ctx.rest() || undefined;
                const data = await bountyApi('/v1/tiktok/trending', { region }, 600);
                return ctx.send(renderList({ ctx, platform: 'tiktok', title: 'TikTok trending', data, emptyMessage: 'Nothing trending right now.' }));
            },
        },
        video: {
            name: 'video', module: 'Lookups', dmSafe: true,
            description: 'A specific TikTok video',
            usage: 'tiktok video <url>',
            cooldown: { uses: 4, windowMs: 15_000 },
            execute: async (ctx) => {
                const url = ctx.rest();
                if (!url)
                    throw new UsageError('Give a TikTok video URL.');
                const data = await bountyApi('/v1/tiktok/video', { url });
                return ctx.send(renderObject({ ctx, platform: 'tiktok', title: 'TikTok video', data }));
            },
        },
        comments: {
            name: 'comments', module: 'Lookups', dmSafe: true,
            description: 'Comments on a video',
            usage: 'tiktok comments <url>',
            cooldown: { uses: 4, windowMs: 15_000 },
            execute: async (ctx) => {
                const url = ctx.rest();
                if (!url)
                    throw new UsageError('Give a TikTok video URL.');
                const data = await bountyApi('/v1/tiktok/comments', { url });
                return ctx.send(renderList({ ctx, platform: 'tiktok', title: 'Comments', data, emptyMessage: 'No comments found on that video.' }));
            },
        },
        download: {
            name: 'download', module: 'Lookups', dmSafe: true,
            description: 'Direct (no-watermark) video link',
            usage: 'tiktok download <url>',
            cooldown: { uses: 3, windowMs: 20_000 },
            execute: async (ctx) => {
                const url = ctx.rest();
                if (!url)
                    throw new UsageError('Give a TikTok video URL.');
                const data = await bountyApi('/v1/tiktok/video/download', { url }, 60);
                return ctx.send(renderObject({ ctx, title: 'Direct video links', data }));
            },
        },
    },
});

export const xUser = defineCommand({
    name: 'xuser',
    aliases: ['x', 'twitter'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Look up a public X (Twitter) profile',
    usage: 'xuser <handle>',
    examples: ['xuser github'],
    cooldown: { uses: 4, windowMs: 15_000 },
    execute: async (ctx) => {
        const handle = ctx.args[0]?.replace(/^@/, '');
        if (!handle)
            throw new UsageError('Give an X handle.');
        const data = await bountyApi('/v1/twitter/profile', { handle });
        return ctx.send(renderObject({ ctx, platform: 'x', title: `@${handle}`, url: `https://x.com/${handle}`, data }));
    },
    subcommands: {
        tweet: {
            name: 'tweet', module: 'Lookups', dmSafe: true,
            description: 'A specific tweet',
            usage: 'xuser tweet <url>',
            cooldown: { uses: 4, windowMs: 15_000 },
            execute: async (ctx) => {
                const url = ctx.rest();
                if (!url)
                    throw new UsageError('Give a tweet URL.');
                const data = await bountyApi('/v1/twitter/tweet', { url });
                return ctx.send(renderObject({ ctx, platform: 'x', title: 'Tweet', data }));
            },
        },
    },
});
