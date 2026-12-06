/**
 * Bounty's own lookup engine.
 *
 * Commands ask for data by path (`/v1/spotify/track`, `/v1/reddit/search`,
 * ...) and get back one plain object or one array, exactly as before. The
 * difference is where it comes from: instead of one outside service in the
 * middle, each platform has its own provider in ./providers/ that calls that
 * platform's own API (or its public pages) directly, with that platform's own
 * key from .env where one is needed.
 *
 *   commands  ->  bountyApi(path, params)  ->  route table  ->  providers/<platform>.js  ->  platform
 *
 * Adding a platform: write providers/<name>.js exporting `routes`
 * ({ '/v1/name/thing/:id': async (params) => data }), import it below, and
 * call `bountyApi('/v1/name/thing/123')` from a command.
 *
 * Results are cached in Redis (see core/cache.js) for `ttl` seconds per
 * path + parameters, so a popular lookup costs the platform one request.
 */
import { remember } from '../cache.js';
import { UpstreamError } from '../errors.js';
import { qs } from './http.js';
import * as applemusic from './providers/applemusic.js';
import * as bluesky from './providers/bluesky.js';
import * as crypto from './providers/crypto.js';
import * as github from './providers/github.js';
import * as genius from './providers/genius.js';
import * as instagram from './providers/instagram.js';
import * as kick from './providers/kick.js';
import * as media from './providers/media.js';
import * as minecraft from './providers/minecraft.js';
import * as pinterest from './providers/pinterest.js';
import * as reddit from './providers/reddit.js';
import * as screenshot from './providers/screenshot.js';
import * as snapchat from './providers/snapchat.js';
import * as soundcloud from './providers/soundcloud.js';
import * as spotify from './providers/spotify.js';
import * as telegram from './providers/telegram.js';
import * as tiktok from './providers/tiktok.js';
import * as twitch from './providers/twitch.js';
import * as twitter from './providers/twitter.js';
import * as valorant from './providers/valorant.js';
import * as youtube from './providers/youtube.js';

export const PROVIDERS = {
    applemusic, bluesky, crypto, github, genius, instagram, kick, media, minecraft, pinterest, reddit,
    screenshot, snapchat, soundcloud, spotify, telegram, tiktok, twitch, twitter, valorant, youtube,
};

/** '/v1/crypto/coin/:id/chart' -> a matcher that pulls out { id }. */
function compile(pattern, handler) {
    const names = [];
    const source = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_, name) => {
        names.push(name);
        return '([^/]+)';
    });
    const re = new RegExp(`^${source}$`);
    return {
        pattern,
        handler,
        match(path) {
            const m = re.exec(path);
            if (!m)
                return null;
            return Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
        },
    };
}

const TABLE = [];
for (const provider of Object.values(PROVIDERS)) {
    for (const [pattern, handler] of Object.entries(provider.routes ?? {}))
        TABLE.push(compile(pattern, handler));
}
// Fixed paths before patterns, so '/v1/crypto/coin/:id' never swallows a fixed route.
TABLE.sort((a, b) => Number(a.pattern.includes(':')) - Number(b.pattern.includes(':')));

function route(path) {
    for (const entry of TABLE) {
        const params = entry.match(path);
        if (params)
            return { handler: entry.handler, params };
    }
    return null;
}

/** True when some provider answers this path (used by the self-check). */
export const hasRoute = (path) => route(path) !== null;
export const routePatterns = () => TABLE.map((e) => e.pattern);

/** Look something up. Returns the provider's object or array, cached for `ttl` seconds. */
export async function bountyApi(path, params, ttl = 300) {
    const hit = route(path);
    if (!hit)
        throw new UpstreamError('That lookup is not available.', 'It may have been retired. Check the command list for what is.');
    const merged = { ...(params ?? {}), ...hit.params };
    return remember(`bounty:lookup:${path}${qs(params)}`, ttl, () => hit.handler(merged));
}

/** For lookups that return a file (screenshots): `{ buffer, ext }`. Never cached. */
export async function bountyBinary(path, params) {
    const hit = route(path);
    if (!hit)
        throw new UpstreamError('That lookup is not available.');
    return hit.handler({ ...(params ?? {}), ...hit.params });
}
