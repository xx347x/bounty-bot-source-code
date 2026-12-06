/**
 * Telegram: public channels publish a web preview at t.me/s/<channel>, which
 * is what this reads. No key needed. Private groups and channels that turn
 * the preview off cannot be looked up.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { clean, decodeHtml, iso, metaTags, parseCount, request } from '../http.js';

const SERVICE = 'Telegram';
const channelName = (input) => {
    const s = String(input ?? '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?t(elegram)?\.me\/(s\/)?/i, '').split(/[/?#]/)[0];
    if (!/^[A-Za-z0-9_]{4,32}$/.test(s))
        throw new UsageError('Give a public Telegram channel name, like `durov`.');
    return s;
};
const page = (name) => request(`https://t.me/s/${name}`, { service: SERVICE, as: 'text', browser: true, notFound: 'No public Telegram channel by that name.' });

export const routes = {
    '/v1/telegram/channel': async ({ channel }) => {
        const name = channelName(channel);
        const html = await page(name);
        const title = decodeHtml(html.match(/class="tgme_channel_info_header_title"[^>]*>([\s\S]*?)<\/div>/)?.[1]);
        if (!title) {
            // No preview: fall back to the plain invite page, which still has a title and a member count.
            const plain = await request(`https://t.me/${name}`, { service: SERVICE, as: 'text', browser: true });
            const meta = metaTags(plain);
            const extra = decodeHtml(plain.match(/class="tgme_page_extra"[^>]*>([\s\S]*?)<\/div>/)?.[1]);
            if (!extra && !/tgme_page_title/.test(plain))
                throw new NotFoundError('No public Telegram channel by that name.');
            return clean({
                title: meta['og:title'],
                description: meta['og:description'] || undefined,
                members: extra,
                link: `https://t.me/${name}`,
                avatar: meta['og:image'],
            });
        }
        const counters = {};
        for (const m of html.matchAll(/<span class="counter_value">([^<]+)<\/span>\s*<span class="counter_type">([^<]+)<\/span>/g))
            counters[m[2].trim().toLowerCase()] = parseCount(m[1]) ?? m[1];
        return clean({
            title,
            description: decodeHtml(html.match(/class="tgme_channel_info_description"[^>]*>([\s\S]*?)<\/div>/)?.[1]),
            subscribers: counters.subscribers ?? counters.subscriber ?? counters.members,
            photos: counters.photos,
            videos: counters.videos,
            links: counters.links,
            link: `https://t.me/${name}`,
            avatar: html.match(/class="tgme_page_photo_image[^"]*"[^>]*>\s*<img src="([^"]+)"/)?.[1],
        });
    },

    '/v1/telegram/channel/posts': async ({ channel }) => {
        const name = channelName(channel);
        const html = await page(name);
        const posts = [];
        for (const block of html.split('class="tgme_widget_message_wrap').slice(1)) {
            const post = block.match(/data-post="([^"]+)"/)?.[1];
            if (!post)
                continue;
            const text = decodeHtml(block.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1]);
            posts.push(clean({
                text: text?.replace(/\s+/g, ' ') || (/(photo|video)_wrap/.test(block) ? '(photo or video)' : '(no text)'),
                url: `https://t.me/${post}`,
                view_count: parseCount(block.match(/class="tgme_widget_message_views">([^<]+)</)?.[1]),
                posted: iso(block.match(/<time[^>]+datetime="([^"]+)"/)?.[1]),
            }));
        }
        return posts.reverse().slice(0, 15); // the page lists oldest first
    },
};
