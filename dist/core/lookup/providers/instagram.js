/**
 * Instagram: the public profile data Instagram's own website loads, and a
 * post page's preview tags. No key needed.
 *
 * Instagram is the strictest of the platforms here: it shows nothing without
 * logging in beyond a profile, its latest posts and a post's preview, and it
 * sometimes blocks server addresses entirely. When it does, the lookup says
 * so plainly.
 */
import { NotFoundError, UpstreamError, UsageError } from '../../errors.js';
import { clean, iso, metaTags, parseCount, parseUrl, request } from '../http.js';

const SERVICE = 'Instagram';
const BLOCKED = 'Instagram is blocking lookups from the bot\'s server right now. Try again later.';
const userOf = (input) => {
    const s = String(input ?? '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').split(/[/?#]/)[0];
    if (!/^[\w.]{1,30}$/.test(s))
        throw new UsageError('Give an Instagram username.');
    return s;
};

async function webProfile(username) {
    const body = await request(`https://i.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`, {
        service: SERVICE,
        browser: true,
        headers: { 'x-ig-app-id': '936619743392459', accept: 'application/json' },
        notFound: 'No Instagram account by that name.',
        authHint: BLOCKED,
    }).catch((err) => {
        if (/could not read/.test(err.message))
            throw new UpstreamError(BLOCKED);
        throw err;
    });
    const user = body?.data?.user;
    if (!user)
        throw new NotFoundError('No Instagram account by that name.');
    return user;
}

export const routes = {
    '/v1/instagram/profile': async ({ username }) => {
        const u = await webProfile(userOf(username));
        return clean({
            display_name: u.full_name || undefined,
            handle: `@${u.username}`,
            bio: u.biography || undefined,
            followers_count: u.edge_followed_by?.count,
            following_count: u.edge_follow?.count,
            post_count: u.edge_owner_to_timeline_media?.count,
            category: u.category_name || undefined,
            verified: u.is_verified || undefined,
            private: u.is_private || undefined,
            website: u.external_url || undefined,
            avatar: u.profile_pic_url_hd ?? u.profile_pic_url,
        });
    },

    '/v1/instagram/posts': async ({ username }) => {
        const u = await webProfile(userOf(username));
        if (u.is_private)
            throw new NotFoundError('That account is private.');
        return (u.edge_owner_to_timeline_media?.edges ?? []).map(({ node: p }) => clean({
            caption: p.edge_media_to_caption?.edges?.[0]?.node?.text?.replace(/\s+/g, ' ') || (p.is_video ? '(video)' : '(photo)'),
            url: `https://www.instagram.com/p/${p.shortcode}/`,
            like_count: p.edge_liked_by?.count ?? p.edge_media_preview_like?.count,
            comment_count: p.edge_media_to_comment?.count,
            view_count: p.video_view_count ?? undefined,
            thumbnail: p.display_url,
        }));
    },

    /** From the post page's preview tags: "1,234 likes, 56 comments - user on June 1, 2026: caption". */
    '/v1/instagram/post': async ({ url }) => {
        const u = parseUrl(url, 'an Instagram post link');
        const code = u.pathname.match(/\/(?:p|reel|reels|tv)\/([\w-]+)/)?.[1];
        if (!/instagram\.com$/.test(u.hostname) || !code)
            throw new UsageError('Give an Instagram post or reel link.');
        const html = await request(`https://www.instagram.com/p/${code}/`, { service: SERVICE, as: 'text', browser: true, notFound: 'That post does not exist or is private.' });
        const meta = metaTags(html);
        const desc = meta['og:description'] ?? meta.description ?? '';
        if (!desc && !meta['og:image'])
            throw new UpstreamError(BLOCKED);
        const m = desc.match(/^([\d.,KMB]+)\s+likes?,\s*([\d.,KMB]+)\s+comments?\s*-\s*([\w.]+)\s+on\s+([^:]+):\s*["“]?([\s\S]*?)["”]?\.?$/i);
        return clean({
            author: m ? `@${m[3]}` : meta['og:title']?.split(' on Instagram')[0],
            caption: m?.[5] || meta['og:title']?.match(/on Instagram:\s*["“]([\s\S]*)["”]/)?.[1] || undefined,
            like_count: m ? parseCount(m[1]) : undefined,
            comment_count: m ? parseCount(m[2]) : undefined,
            posted: m ? iso(m[4]) : undefined,
            link: `https://www.instagram.com/p/${code}/`,
            image: meta['og:image'],
        });
    },
};
