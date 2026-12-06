/**
 * TikTok: TikTok has no public API, so this uses TikWM (tikwm.com), a free
 * public TikTok API that needs no key. It allows about one request a second,
 * which the lookup cache keeps well under for normal use.
 */
import { NotFoundError, UpstreamError, UsageError } from '../../errors.js';
import { clean, clock, iso, parseUrl, qs, request } from '../http.js';

const SERVICE = 'TikTok';
const BASE = 'https://www.tikwm.com';
async function tikwm(path, params, notFound) {
    const body = await request(`${BASE}${path}${qs(params)}`, { service: SERVICE, notFound });
    if (body.code !== 0) {
        if (/not ?found|not exist|invalid|private|no data/i.test(body.msg ?? ''))
            throw new NotFoundError(notFound ?? 'TikTok found nothing for that.');
        throw new UpstreamError(`TikTok lookup failed: ${body.msg ?? 'unknown error'}.`, 'Try again in a few seconds.');
    }
    return body.data;
}
const abs = (u) => (u && u.startsWith('/') ? `${BASE}${u}` : u);
const userOf = (input) => {
    const s = String(input ?? '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?tiktok\.com\/@/i, '').split(/[/?#]/)[0];
    if (!/^[\w.]{2,24}$/.test(s))
        throw new UsageError('Give a TikTok username, like `@khaby.lame`.');
    return s;
};
const videoUrl = (input) => {
    const u = parseUrl(input, 'a TikTok video link');
    if (!/(^|\.)tiktok\.com$/.test(u.hostname))
        throw new UsageError('Give a TikTok video link.');
    return u.href;
};
const videoItem = (v, fallbackUser) => clean({
    title: v.title || '(no caption)',
    url: `https://www.tiktok.com/@${v.author?.unique_id ?? fallbackUser}/video/${v.video_id ?? v.id}`,
    play_count: v.play_count,
    like_count: v.digg_count,
    comment_count: v.comment_count,
    share_count: v.share_count,
});

export async function tiktokVideo(input) {
    return tikwm('/api/', { url: videoUrl(input), hd: 1 }, 'That TikTok does not exist, was deleted, or is private.');
}

export const routes = {
    '/v1/tiktok/profile': async ({ username }) => {
        const d = await tikwm('/api/user/info', { unique_id: userOf(username) }, 'No TikTok account by that name.');
        const u = d.user ?? {};
        const s = d.stats ?? {};
        return clean({
            display_name: u.nickname,
            handle: `@${u.uniqueId}`,
            description: u.signature || undefined,
            followers_count: s.followerCount,
            following_count: s.followingCount,
            likes_count: s.heartCount ?? s.heart,
            video_count: s.videoCount,
            verified: u.verified || undefined,
            private: u.privateAccount || undefined,
            avatar: u.avatarLarger ?? u.avatarMedium,
        });
    },

    '/v1/tiktok/posts': async ({ username }) => {
        const user = userOf(username);
        const d = await tikwm('/api/user/posts', { unique_id: user, count: 15, cursor: 0 }, 'No TikTok account by that name.');
        return (d.videos ?? []).map((v) => videoItem(v, user));
    },

    '/v1/tiktok/trending': async ({ region }) => {
        const d = await tikwm('/api/feed/list', { region: (region || 'US').toUpperCase(), count: 15 });
        return (Array.isArray(d) ? d : d.videos ?? []).map((v) => videoItem(v));
    },

    '/v1/tiktok/video': async ({ url }) => {
        const v = await tiktokVideo(url);
        return clean({
            caption: v.title || undefined,
            author: v.author ? `${v.author.nickname} (@${v.author.unique_id})` : undefined,
            play_count: v.play_count,
            like_count: v.digg_count,
            comment_count: v.comment_count,
            share_count: v.share_count,
            length: v.duration ? clock(v.duration) : undefined,
            sound: v.music_info ? `${v.music_info.title} — ${v.music_info.author}` : undefined,
            posted: iso(v.create_time),
            thumbnail: abs(v.cover),
        });
    },

    '/v1/tiktok/comments': async ({ url }) => {
        const d = await tikwm('/api/comment/list', { url: videoUrl(url), count: 15, cursor: 0 }, 'That TikTok does not exist or has comments off.');
        return (d.comments ?? []).map((c) => clean({
            text: `${c.user?.nickname ?? 'someone'}: ${c.text}`,
            like_count: c.digg_count,
            reply_count: c.reply_total,
        }));
    },

    '/v1/tiktok/video/download': async ({ url }) => {
        const v = await tiktokVideo(url);
        if (v.images?.length)
            return clean({ slideshow_images: v.images.length, first_image: v.images[0], audio: abs(v.music) });
        return clean({ video_no_watermark: abs(v.hdplay || v.play), video_with_watermark: abs(v.wmplay), audio: abs(v.music) });
    },
};
