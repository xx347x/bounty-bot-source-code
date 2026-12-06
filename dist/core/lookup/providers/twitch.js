/**
 * Twitch: the Helix API with an app token. Uses the same TWITCH_CLIENT_ID and
 * TWITCH_SECRET as the stream alerts (feeds), from dev.twitch.tv/console.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { appToken, dropToken, needKey } from '../keys.js';
import { clean, clock, iso, parseUrl, qs, request } from '../http.js';

const SERVICE = 'Twitch';
const HINT = 'Check TWITCH_CLIENT_ID and TWITCH_SECRET in .env.';

function token() {
    const id = needKey(SERVICE, 'TWITCH_CLIENT_ID');
    const secret = needKey(SERVICE, 'TWITCH_SECRET');
    return appToken('twitch', async () => {
        const body = await request(`https://id.twitch.tv/oauth2/token${qs({ client_id: id, client_secret: secret, grant_type: 'client_credentials' })}`, { service: SERVICE, method: 'POST', authHint: HINT });
        return { token: body.access_token, expiresIn: body.expires_in };
    });
}

async function helix(path, params) {
    const bearer = await token();
    try {
        return await request(`https://api.twitch.tv/helix${path}${qs(params)}`, { service: SERVICE, authHint: HINT, headers: { 'client-id': needKey(SERVICE, 'TWITCH_CLIENT_ID'), authorization: `Bearer ${bearer}` } });
    }
    catch (err) {
        if (/rejected the bot's API key/.test(err.message))
            dropToken('twitch');
        throw err;
    }
}

const login = (input) => {
    const s = String(input ?? '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?twitch\.tv\//i, '').split(/[/?#]/)[0].toLowerCase();
    if (!/^[a-z0-9_]{3,25}$/.test(s))
        throw new UsageError('Give a Twitch username, like `shroud`.');
    return s;
};
async function user(handle) {
    const u = (await helix('/users', { login: login(handle) })).data?.[0];
    if (!u)
        throw new NotFoundError('No Twitch channel by that name.');
    return u;
}
/** "1h2m3s" (Twitch's video duration format) → "1:02:03". */
const twitchDuration = (d) => {
    const m = String(d ?? '').match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/);
    return m ? clock((Number(m[1] ?? 0) * 3600) + (Number(m[2] ?? 0) * 60) + Number(m[3] ?? 0)) : undefined;
};

export const routes = {
    '/v1/twitch/profile': async ({ handle }) => {
        const u = await user(handle);
        const [stream, followers] = await Promise.all([
            helix('/streams', { user_id: u.id }).then((r) => r.data?.[0]).catch(() => null),
            // Only the total comes back with an app token, which is all we want.
            helix('/channels/followers', { broadcaster_id: u.id, first: 1 }).then((r) => r.total).catch(() => undefined),
        ]);
        return clean({
            display_name: u.display_name,
            description: u.description || undefined,
            status: stream ? `Live now: ${stream.title}` : 'Offline',
            playing: stream?.game_name,
            viewer_count: stream?.viewer_count,
            followers,
            partner: u.broadcaster_type === 'partner' ? true : u.broadcaster_type === 'affiliate' ? 'Affiliate' : undefined,
            created: iso(u.created_at),
            avatar: u.profile_image_url,
        });
    },

    '/v1/twitch/videos': async ({ handle }) => {
        const u = await user(handle);
        const data = await helix('/videos', { user_id: u.id, first: 15, type: 'archive' });
        return (data.data ?? []).map((v) => clean({
            title: v.title || '(untitled)',
            url: v.url,
            view_count: v.view_count,
            length: twitchDuration(v.duration),
            published: iso(v.created_at),
        }));
    },

    '/v1/twitch/clip': async ({ url }) => {
        const u = parseUrl(url, 'a Twitch clip link');
        const slug = u.hostname.startsWith('clips.') ? u.pathname.split('/').filter(Boolean)[0] : u.pathname.match(/\/clip\/([^/?#]+)/)?.[1];
        if (!slug)
            throw new UsageError('That does not look like a Twitch clip link.');
        const c = (await helix('/clips', { id: slug })).data?.[0];
        if (!c)
            throw new NotFoundError('That clip does not exist or was deleted.');
        return clean({
            title: c.title,
            channel: c.broadcaster_name,
            clipped_by: c.creator_name,
            view_count: c.view_count,
            length: clock(c.duration),
            created: iso(c.created_at),
            link: c.url,
            thumbnail: c.thumbnail_url,
        });
    },
};
