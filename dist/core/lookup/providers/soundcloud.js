/**
 * SoundCloud: the same api-v2 the SoundCloud website uses. It needs a public
 * client id; set SOUNDCLOUD_CLIENT_ID to pin one, otherwise the bot reads the
 * current one from soundcloud.com's own scripts and refreshes it when it
 * stops working.
 */
import { UpstreamError, UsageError } from '../../errors.js';
import { env } from '../keys.js';
import { clean, clock, iso, qs, request } from '../http.js';

const SERVICE = 'SoundCloud';
let found = { id: null, at: 0 };

async function discoverClientId() {
    const home = await request('https://soundcloud.com/', { service: SERVICE, as: 'text', browser: true });
    const scripts = [...home.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1]).reverse();
    for (const src of scripts.slice(0, 8)) {
        const js = await request(src, { service: SERVICE, as: 'text', browser: true }).catch(() => '');
        const id = js.match(/client_id\s*[:=]\s*"([a-zA-Z0-9]{32})"/)?.[1];
        if (id)
            return id;
    }
    throw new UpstreamError('SoundCloud lookups could not start.', 'The host can set SOUNDCLOUD_CLIENT_ID in .env.');
}
async function clientId(refresh = false) {
    const pinned = env('SOUNDCLOUD_CLIENT_ID');
    if (pinned)
        return pinned;
    if (!refresh && found.id && Date.now() - found.at < 12 * 3600_000)
        return found.id;
    found = { id: await discoverClientId(), at: Date.now() };
    return found.id;
}

async function sc(path, params, notFound) {
    const call = async (refresh) => request(`https://api-v2.soundcloud.com${path}${qs({ ...params, client_id: await clientId(refresh) })}`, { service: SERVICE, notFound, browser: true });
    try {
        return await call(false);
    }
    catch (err) {
        // A stale client id answers 401/403; fetch a fresh one once.
        if (!env('SOUNDCLOUD_CLIENT_ID') && /rejected|refused/.test(err.message))
            return call(true);
        throw err;
    }
}

const permalink = (input, kind) => {
    const s = String(input ?? '').trim();
    if (/^https?:\/\/(on\.|m\.|www\.)?soundcloud\.com\//i.test(s))
        return s.replace(/^https?:\/\/(m\.|www\.)?soundcloud/i, 'https://soundcloud');
    if (kind === 'track')
        throw new UsageError('Give a SoundCloud track link.');
    const handle = s.replace(/^@/, '');
    if (!/^[\w-]+$/.test(handle))
        throw new UsageError('Give a SoundCloud username or profile link.');
    return `https://soundcloud.com/${handle}`;
};
const resolve = (url, notFound) => sc('/resolve', { url }, notFound);
const bigArt = (url) => url?.replace(/-large\.(jpg|png)$/, '-t500x500.$1');

async function userFrom(handle) {
    const u = await resolve(permalink(handle, 'user'), 'No SoundCloud artist by that name.');
    if (u.kind !== 'user')
        throw new UsageError('That link is not a SoundCloud profile.');
    return u;
}

export const routes = {
    '/v1/soundcloud/artist': async ({ handle }) => {
        const u = await userFrom(handle);
        return clean({
            username: u.username,
            display_name: u.full_name || undefined,
            description: u.description || undefined,
            followers_count: u.followers_count,
            following_count: u.followings_count,
            track_count: u.track_count,
            likes_count: u.likes_count ?? u.public_favorites_count,
            location: [u.city, u.country_code].filter(Boolean).join(', ') || undefined,
            verified: u.verified,
            joined: iso(u.created_at),
            soundcloud: u.permalink_url,
            avatar: bigArt(u.avatar_url),
        });
    },

    '/v1/soundcloud/artist/tracks': async ({ handle }) => {
        const u = await userFrom(handle);
        const data = await sc(`/users/${u.id}/tracks`, { limit: 15, linked_partitioning: 1 });
        return (data.collection ?? []).map((t) => clean({
            title: t.title,
            url: t.permalink_url,
            play_count: t.playback_count,
            likes_count: t.likes_count,
            comment_count: t.comment_count,
        }));
    },

    '/v1/soundcloud/track': async ({ url }) => {
        const t = await resolve(permalink(url, 'track'), 'That SoundCloud track does not exist or is private.');
        if (t.kind !== 'track')
            throw new UsageError('That link is not a SoundCloud track.');
        return clean({
            title: t.title,
            artist: t.user?.username,
            description: t.description || undefined,
            genre: t.genre || undefined,
            play_count: t.playback_count,
            likes_count: t.likes_count,
            repost_count: t.reposts_count,
            comment_count: t.comment_count,
            length: clock(t.duration / 1000),
            published: iso(t.display_date ?? t.created_at),
            soundcloud: t.permalink_url,
            artwork: bigArt(t.artwork_url ?? t.user?.avatar_url),
        });
    },
};
