/**
 * Snapchat: the data embedded in Snapchat's own public profile and Spotlight
 * pages (snapchat.com/add/<user>, snapchat.com/spotlight/<id>). No key needed.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { clean, iso, metaTags, parseCount, parseUrl, request } from '../http.js';

const SERVICE = 'Snapchat';
const nextData = (html) => {
    const raw = html.match(/<script id="__NEXT_DATA__" type="application\/json"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    try {
        return raw ? JSON.parse(raw) : null;
    }
    catch {
        return null;
    }
};
const ldJson = (html) => {
    for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
        try {
            const data = JSON.parse(m[1]);
            const list = Array.isArray(data) ? data : [data];
            const video = list.find((d) => d['@type'] === 'VideoObject');
            if (video)
                return video;
        }
        catch { /* not JSON we can use */ }
    }
    return null;
};

export const routes = {
    '/v1/snapchat/profile': async ({ username }) => {
        const user = String(username ?? '').trim().replace(/^@/, '');
        if (!/^[\w.-]{2,15}$/.test(user))
            throw new UsageError('Give a Snapchat username.');
        const html = await request(`https://www.snapchat.com/add/${encodeURIComponent(user)}`, { service: SERVICE, as: 'text', browser: true, notFound: 'No Snapchat account by that name.' });
        const profile = nextData(html)?.props?.pageProps?.userProfile;
        const pub = profile?.publicProfileInfo;
        const basic = profile?.userInfo;
        if (pub) {
            return clean({
                display_name: pub.title,
                handle: pub.username,
                bio: pub.bio || undefined,
                subscribers: parseCount(pub.subscriberCount) ?? pub.subscriberCount,
                location: pub.address || undefined,
                website: pub.websiteUrl || undefined,
                avatar: pub.profilePictureUrl || pub.squareHeroImageUrl,
            });
        }
        if (basic) {
            return clean({
                display_name: basic.displayName,
                handle: basic.username,
                avatar: basic.bitmoji3d?.avatarImage?.url ?? basic.snapcodeImageUrl,
            });
        }
        const meta = metaTags(html);
        if (!meta['og:title'])
            throw new NotFoundError('No Snapchat account by that name.');
        return clean({ display_name: meta['og:title'], description: meta['og:description'], avatar: meta['og:image'] });
    },

    '/v1/snapchat/spotlight': async ({ url }) => {
        const u = parseUrl(url, 'a Snapchat Spotlight link');
        if (!/snapchat\.com$/.test(u.hostname))
            throw new UsageError('Give a Snapchat Spotlight link.');
        const html = await request(u.href, { service: SERVICE, as: 'text', browser: true, notFound: 'That Spotlight does not exist or was removed.' });
        const video = ldJson(html);
        const meta = metaTags(html);
        if (!video && !meta['og:title'])
            throw new NotFoundError('That Spotlight does not exist or was removed.');
        const views = video?.interactionStatistic?.find?.((s) => /Watch/i.test(s.interactionType?.['@type'] ?? s.interactionType ?? ''))?.userInteractionCount;
        return clean({
            title: video?.name ?? meta['og:title'],
            description: video?.description ?? meta['og:description'],
            creator: video?.creator?.alternateName ?? video?.creator?.name,
            view_count: views !== undefined ? Number(views) : undefined,
            posted: iso(video?.uploadDate),
            video: video?.contentUrl ?? meta['og:video'],
            thumbnail: (Array.isArray(video?.thumbnailUrl) ? video.thumbnailUrl[0] : video?.thumbnailUrl) ?? meta['og:image'],
        });
    },
};
