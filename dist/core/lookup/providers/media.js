/**
 * Direct media links from a post link, for `lookup media`: works out the
 * platform from the link and asks that platform's provider. Supports TikTok,
 * X, Reddit and Bluesky. YouTube, Instagram and Facebook do not hand out
 * direct links without logging in, so those get a clear "not supported".
 */
import { NotFoundError, UpstreamError } from '../../errors.js';
import { clean, parseUrl } from '../http.js';
import { tiktokVideo } from './tiktok.js';
import { tweet } from './twitter.js';
import { redditPost } from './reddit.js';
import { blueskyPost } from './bluesky.js';

const abs = (u) => (u && u.startsWith('/') ? `https://www.tikwm.com${u}` : u);

export const routes = {
    '/v1/download/media': async ({ url }) => {
        const host = parseUrl(url, 'a post link').hostname.replace(/^www\.|^m\./, '');
        if (/(^|\.)tiktok\.com$/.test(host)) {
            const v = await tiktokVideo(url);
            if (v.images?.length)
                return clean({ source: 'TikTok slideshow', first_image: v.images[0], image_count: v.images.length, audio: abs(v.music) });
            return clean({ source: 'TikTok', video: abs(v.hdplay || v.play), video_with_watermark: abs(v.wmplay), audio: abs(v.music) });
        }
        if (/^(x|twitter|fxtwitter|vxtwitter|fixupx)\.com$/.test(host)) {
            const t = await tweet(url);
            const all = t.media?.all ?? [];
            if (!all.length)
                throw new NotFoundError('That post has no photos or videos.');
            const out = { source: `X post by @${t.author?.screen_name}` };
            all.slice(0, 4).forEach((m, i) => { out[`${m.type === 'photo' ? 'image' : 'video'}_${i + 1}`] = m.url; });
            return out;
        }
        if (/(^|\.)reddit\.com$|^redd\.it$/.test(host)) {
            const { post } = await redditPost(url);
            const video = post.secure_media?.reddit_video ?? post.media?.reddit_video ?? post.preview?.reddit_video_preview;
            if (video?.fallback_url)
                return clean({ source: `Reddit (${post.subreddit_name_prefixed})`, video_without_sound: video.fallback_url.split('?')[0], video_with_sound: video.hls_url });
            const gallery = post.media_metadata ? Object.values(post.media_metadata).map((m) => m.s?.u ?? m.s?.gif).filter(Boolean) : [];
            if (gallery.length) {
                const out = { source: `Reddit gallery (${gallery.length} images)` };
                gallery.slice(0, 4).forEach((u, i) => { out[`image_${i + 1}`] = u; });
                return out;
            }
            if (/\.(png|jpe?g|gif|webp|mp4)$/i.test(post.url ?? ''))
                return { source: 'Reddit', file: post.url };
            throw new NotFoundError('That Reddit post has no video or images.');
        }
        if (host === 'bsky.app') {
            const p = await blueskyPost(url);
            const e = p.embed?.media ?? p.embed;
            if (e?.playlist)
                return clean({ source: `Bluesky post by @${p.author.handle}`, video_stream: e.playlist, thumbnail: e.thumbnail });
            const images = e?.images?.map((i) => i.fullsize) ?? [];
            if (!images.length)
                throw new NotFoundError('That Bluesky post has no photos or videos.');
            const out = { source: `Bluesky post by @${p.author.handle}` };
            images.forEach((u, i) => { out[`image_${i + 1}`] = u; });
            return out;
        }
        if (/youtube\.com$|youtu\.be$|instagram\.com$|facebook\.com$|fb\.watch$/.test(host))
            throw new UpstreamError(`Direct links from ${host.split('.').slice(-2, -1)[0]} are not supported.`, 'Supported: TikTok, X, Reddit and Bluesky.');
        throw new UpstreamError('That site is not supported.', 'Supported: TikTok, X, Reddit and Bluesky.');
    },
};
