/**
 * TikTok reposter (hesis, 2026-12-05, with another bot's as the example): a TikTok link posted in a server is answered
 * with the video itself, playable in Discord, and a **View on TikTok** button. A photo slideshow comes back as its
 * pictures. On by default; `,reposter off` (slash: /settings reposter) turns it off for a server.
 *
 * The video comes from TikWM (core/lookup/providers/tiktok.js), the same free TikTok API the lookups use. It allows
 * about one request a second, so links are taken one at a time. A video bigger than the server may upload is not
 * sent; the link's own preview stays instead. Messages that are commands are left alone.
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, Events, PermissionFlagsBits } from 'discord.js';
import { eq } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { logger } from '../../../core/logger.js';
import { db, getGuildConfig, invalidateGuild, schema } from '../../../db/index.js';
import { tiktokVideo } from '../../../core/lookup/providers/tiktok.js';

const LINK = /https?:\/\/(?:(?:www|m)\.)?tiktok\.com\/(?:@[\w.-]+\/(?:video|photo)\/\d+|t\/[\w-]+)[^\s>)]*|https?:\/\/(?:vm|vt)\.tiktok\.com\/[\w-]+\/?/i;
const MB = 1024 * 1024;
const uploadLimit = (guild) => (guild.premiumTier >= 3 ? 100 : guild.premiumTier === 2 ? 50 : 10) * MB;
const abs = (u) => (u && u.startsWith('/') ? `https://www.tikwm.com${u}` : u);
const short = (n) => (Number(n) >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : Number(n) >= 1e3 ? `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K` : String(n ?? 0));

/** Downloads up to `limit` bytes, or null when it is bigger (or fails). */
async function fetchCapped(url, limit) {
    const res = await fetch(url, { signal: AbortSignal.timeout(25_000), redirect: 'follow' }).catch(() => null);
    if (!res?.ok || !res.body)
        return null;
    if (Number(res.headers.get('content-length') ?? 0) > limit)
        return null;
    const parts = [];
    let size = 0;
    for await (const chunk of res.body) {
        size += chunk.length;
        if (size > limit)
            return null;
        parts.push(chunk);
    }
    return Buffer.concat(parts);
}

/* One at a time, a second apart: TikWM allows about one request a second. */
let chain = Promise.resolve();
const inTurn = (job) => {
    const run = chain.then(job, job);
    chain = run.then(() => new Promise((r) => setTimeout(r, 1100)), () => new Promise((r) => setTimeout(r, 1100)));
    return run;
};
const recent = new Map();

async function repost(message, link) {
    const v = await tiktokVideo(link).catch(() => null);
    if (!v)
        return;
    const user = v.author?.unique_id ?? 'tiktok';
    const page = `https://www.tiktok.com/@${user}/video/${v.video_id ?? v.id}`;
    const limit = uploadLimit(message.guild);
    const files = [];
    if (v.images?.length) {
        for (const [i, url] of v.images.slice(0, 10).entries()) {
            const img = await fetchCapped(url, Math.min(limit, 8 * MB));
            if (img)
                files.push(new AttachmentBuilder(img, { name: `tiktok-${i + 1}.jpg` }));
        }
    }
    else {
        const video = await fetchCapped(abs(v.play), limit) ?? await fetchCapped(abs(v.hdplay), limit);
        if (video)
            files.push(new AttachmentBuilder(video, { name: 'tiktok.mp4', description: String(v.title || 'TikTok video').slice(0, 1000) }));
    }
    if (!files.length)
        return;
    const line = `-# @${user} · ♥ ${short(v.digg_count)} · 💬 ${short(v.comment_count)} · ▶ ${short(v.play_count)}`;
    await message.reply({
        content: line,
        files,
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(page).setLabel('View on TikTok'))],
        allowedMentions: { repliedUser: false, parse: [] },
    });
    // The link's own preview would show the same video twice.
    if (message.channel.permissionsFor(message.guild.members.me)?.has(PermissionFlagsBits.ManageMessages))
        await message.suppressEmbeds(true).catch(() => undefined);
}

export function registerReposter(client) {
    client.on(Events.MessageCreate, (message) => {
        if (!message.inGuild() || message.author.bot || message.webhookId)
            return;
        const link = LINK.exec(message.content ?? '')?.[0];
        if (!link)
            return;
        void (async () => {
            const config = await getGuildConfig(message.guildId);
            if (config.tiktokRepost === false || message.content.startsWith(config.prefix))
                return;
            const me = message.guild.members.me;
            if (!message.channel.permissionsFor(me)?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles]))
                return;
            // One video per channel every few seconds, so a pasted list doesn't turn into a wall.
            const last = recent.get(message.channelId) ?? 0;
            if (Date.now() - last < 4000)
                return;
            recent.set(message.channelId, Date.now());
            if (recent.size > 5000)
                recent.clear();
            await message.channel.sendTyping().catch(() => undefined);
            await inTurn(() => repost(message, link));
        })().catch((err) => logger.debug({ err: err?.message, guildId: message.guildId }, 'tiktok repost failed'));
    });
}

export const reposter = defineCommand({
    name: 'reposter',
    aliases: ['tiktokrepost', 'repost'],
    module: 'Utility',
    description: 'Turn reposting TikTok links as videos on or off here',
    usage: 'reposter <on|off>',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    execute: async (ctx) => {
        const word = String(ctx.args[0] ?? '').toLowerCase();
        if (!word)
            return ctx.ok(`TikTok links ${ctx.guildConfig.tiktokRepost === false ? 'are **not** reposted' : 'are reposted as videos'} here. \`${ctx.guildConfig.prefix}reposter on\` or \`off\` to change it.`);
        if (!['on', 'off'].includes(word))
            throw new UsageError('Say `on` or `off`.');
        await db.update(schema.guilds).set({ tiktokRepost: word === 'on' }).where(eq(schema.guilds.id, ctx.guild.id));
        await invalidateGuild(ctx.guild.id);
        return ctx.ok(word === 'on' ? 'TikTok links posted here are reposted as videos.' : 'TikTok links are left as they are here.');
    },
});
