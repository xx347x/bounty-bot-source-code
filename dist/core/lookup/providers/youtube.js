/**
 * YouTube: the YouTube Data API v3. Needs YOUTUBE_API_KEY (or the existing
 * GOOGLE_API_KEY, if YouTube Data API v3 is switched on for it) from
 * console.cloud.google.com. The free quota is 10,000 units a day; a search
 * costs 100, everything else here 1 to 3.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { needKey } from '../keys.js';
import { clean, clock, iso, parseUrl, qs, request } from '../http.js';

const SERVICE = 'YouTube';
const yt = (path, params) => request(`https://www.googleapis.com/youtube/v3/${path}${qs({ ...params, key: needKey(SERVICE, 'YOUTUBE_API_KEY', 'GOOGLE_API_KEY') })}`, {
    service: SERVICE,
    authHint: 'Check YOUTUBE_API_KEY in .env, and that "YouTube Data API v3" is enabled for it. A 403 can also mean today\'s free quota is used up.',
});

/** "PT1H2M3S" → "1:02:03" */
const isoDuration = (d) => {
    const m = String(d ?? '').match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    return m ? clock((Number(m[1] ?? 0) * 86400) + (Number(m[2] ?? 0) * 3600) + (Number(m[3] ?? 0) * 60) + Number(m[4] ?? 0)) : undefined;
};
const n = (v) => (v === undefined ? undefined : Number(v));
const thumb = (t) => t?.maxres?.url ?? t?.high?.url ?? t?.medium?.url ?? t?.default?.url;

export function videoId(input) {
    const s = String(input ?? '').trim();
    if (/^[\w-]{11}$/.test(s))
        return s;
    const u = parseUrl(s, 'a YouTube video link');
    const id = u.hostname.includes('youtu.be') ? u.pathname.slice(1, 12) : u.searchParams.get('v') ?? u.pathname.match(/\/(?:shorts|embed|live|v)\/([\w-]{11})/)?.[1];
    if (!id || !/^[\w-]{11}$/.test(id))
        throw new UsageError('That does not look like a YouTube video link.');
    return id;
}

/** @handle, a channel link, or a UC... channel id → the channel resource. */
async function channel(input, part = 'snippet,statistics,contentDetails') {
    let s = String(input ?? '').trim();
    const fromUrl = s.match(/youtube\.com\/(?:(@[\w.-]+)|channel\/(UC[\w-]{22}))/);
    if (fromUrl)
        s = fromUrl[1] ?? fromUrl[2];
    const params = /^UC[\w-]{22}$/.test(s) ? { id: s } : { forHandle: s.startsWith('@') ? s : `@${s}` };
    const c = (await yt('channels', { part, ...params })).items?.[0];
    if (!c)
        throw new NotFoundError('No YouTube channel has that handle.');
    return c;
}

async function videoList(ids) {
    if (!ids.length)
        return [];
    const data = await yt('videos', { part: 'snippet,statistics,contentDetails', id: ids.join(',') });
    return (data.items ?? []).map((v) => clean({
        title: v.snippet.title,
        url: `https://youtu.be/${v.id}`,
        view_count: n(v.statistics?.viewCount),
        like_count: n(v.statistics?.likeCount),
        length: isoDuration(v.contentDetails?.duration),
        thumbnail: thumb(v.snippet.thumbnails),
    }));
}

async function playlistVideos(playlistId) {
    const data = await yt('playlistItems', { part: 'contentDetails', playlistId, maxResults: 15 });
    return videoList((data.items ?? []).map((i) => i.contentDetails.videoId));
}

export const routes = {
    '/v1/youtube/channel': async ({ handle }) => {
        const c = await channel(handle);
        return clean({
            title: c.snippet.title,
            handle: c.snippet.customUrl,
            description: c.snippet.description || undefined,
            subscribers: c.statistics?.hiddenSubscriberCount ? 'Hidden' : n(c.statistics?.subscriberCount),
            video_count: n(c.statistics?.videoCount),
            view_count: n(c.statistics?.viewCount),
            country: c.snippet.country,
            created: iso(c.snippet.publishedAt),
            avatar: thumb(c.snippet.thumbnails),
        });
    },

    '/v1/youtube/channel/videos': async ({ handle }) => {
        const c = await channel(handle, 'contentDetails');
        return playlistVideos(c.contentDetails.relatedPlaylists.uploads);
    },

    '/v1/youtube/video': async ({ url }) => {
        const v = (await yt('videos', { part: 'snippet,statistics,contentDetails', id: videoId(url) })).items?.[0];
        if (!v)
            throw new NotFoundError('That video does not exist or is private.');
        return clean({
            title: v.snippet.title,
            channel: v.snippet.channelTitle,
            description: v.snippet.description || undefined,
            view_count: n(v.statistics?.viewCount),
            like_count: n(v.statistics?.likeCount),
            comment_count: n(v.statistics?.commentCount),
            length: isoDuration(v.contentDetails?.duration),
            published: iso(v.snippet.publishedAt),
            link: `https://youtu.be/${v.id}`,
            thumbnail: thumb(v.snippet.thumbnails),
        });
    },

    '/v1/youtube/video/comments': async ({ url }) => {
        const data = await yt('commentThreads', { part: 'snippet', videoId: videoId(url), order: 'relevance', maxResults: 15, textFormat: 'plainText' });
        return (data.items ?? []).map((t) => {
            const c = t.snippet.topLevelComment.snippet;
            return clean({ text: `${c.authorDisplayName}: ${c.textDisplay}`, like_count: c.likeCount, reply_count: t.snippet.totalReplyCount });
        });
    },

    '/v1/youtube/search': async ({ query }) => {
        const data = await yt('search', { part: 'snippet', q: query, maxResults: 10, type: 'video,channel,playlist' });
        return (data.items ?? []).map((i) => {
            const kind = i.id.kind.split('#')[1];
            const url = kind === 'video' ? `https://youtu.be/${i.id.videoId}`
                : kind === 'channel' ? `https://www.youtube.com/channel/${i.id.channelId}`
                    : `https://www.youtube.com/playlist?list=${i.id.playlistId}`;
            return clean({ title: `${kind === 'video' ? '' : `${kind[0].toUpperCase()}${kind.slice(1)} · `}${decodeEntities(i.snippet.title)}`, url, channel: i.snippet.channelTitle, thumbnail: thumb(i.snippet.thumbnails) });
        });
    },

    '/v1/youtube/playlist': async ({ playlist_id }) => {
        const s = String(playlist_id ?? '').trim();
        const id = s.match(/[?&]list=([\w-]+)/)?.[1] ?? s;
        if (!/^[\w-]{10,}$/.test(id))
            throw new UsageError('Give a YouTube playlist link or id.');
        return playlistVideos(id);
    },
};
/** Search results come back HTML-escaped (&amp;, &#39;) even in JSON. */
const decodeEntities = (s) => s?.replace(/&amp;/g, '&').replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
