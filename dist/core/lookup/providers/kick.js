/**
 * Kick: the public JSON the kick.com website itself loads. No key needed.
 * Kick sits behind Cloudflare, which sometimes blocks server addresses; then
 * the lookup says so instead of failing silently.
 */
import { UsageError } from '../../errors.js';
import { clean, clock, iso, parseUrl, request } from '../http.js';

export const routes = {
    '/v1/kick/clip': async ({ url }) => {
        const u = parseUrl(url, 'a Kick clip link');
        const id = u.searchParams.get('clip') ?? u.pathname.match(/\/clips?\/(clip_[A-Za-z0-9]+)/)?.[1] ?? u.pathname.match(/(clip_[A-Za-z0-9]+)/)?.[1];
        if (!id)
            throw new UsageError('That does not look like a Kick clip link.');
        const data = await request(`https://kick.com/api/v2/clips/${id}`, {
            service: 'Kick',
            browser: true,
            notFound: 'That clip does not exist or was deleted.',
            authHint: 'Kick is blocking lookups from the bot\'s server right now. Try again later.',
        });
        const c = data.clip ?? data;
        return clean({
            title: c.title,
            channel: c.channel?.username ?? c.channel?.slug,
            clipped_by: c.creator?.username,
            view_count: c.views ?? c.view_count,
            likes_count: c.likes_count ?? c.likes,
            length: clock(c.duration),
            created: iso(c.created_at),
            link: `https://kick.com/${c.channel?.slug ?? c.channel?.username ?? ''}/clips/${c.id ?? id}`,
            thumbnail: c.thumbnail_url,
        });
    },
};
