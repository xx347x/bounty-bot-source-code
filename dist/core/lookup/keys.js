/**
 * API keys for lookups, read from the environment (.env or the host panel's
 * Variables tab).
 *
 * Values are trimmed and de-quoted: a host panel's variable box is a raw text
 * field, not a .env parser, so `"abc123"` or a trailing newline pasted there
 * would otherwise be sent byte-for-byte and rejected as a wrong key.
 *
 * Every key is optional. A provider that needs one it does not have throws a
 * clear "not set up yet" error naming the variable, and every other lookup
 * keeps working.
 */
import { UpstreamError } from '../errors.js';

export function env(name) {
    const raw = process.env[name];
    if (!raw)
        return undefined;
    const value = raw.trim().replace(/^['"]|['"]$/g, '').trim();
    return value || undefined;
}

/** The value of the first variable that is set, or throws naming them all. */
export function needKey(service, ...names) {
    for (const name of names) {
        const value = env(name);
        if (value)
            return value;
    }
    throw new UpstreamError(`${service} lookups are not set up on this bot yet.`, `The host adds ${names.join(' or ')} to .env (see LOOKUPS.md), then restarts.`);
}

/**
 * Short-lived OAuth app tokens (Spotify, Twitch, Reddit), kept in memory until
 * a minute before they expire. Concurrent callers share one in-flight request.
 */
const tokens = new Map();
export async function appToken(name, fetchToken) {
    const held = tokens.get(name);
    if (held?.token && held.expires > Date.now())
        return held.token;
    if (held?.pending)
        return held.pending;
    const pending = (async () => {
        try {
            const { token, expiresIn } = await fetchToken();
            tokens.set(name, { token, expires: Date.now() + Math.max(60, (expiresIn ?? 3600) - 60) * 1000 });
            return token;
        }
        catch (err) {
            tokens.delete(name);
            throw err;
        }
    })();
    tokens.set(name, { pending });
    return pending;
}
/** Forget a token the service has just rejected, so the next call fetches a new one. */
export function dropToken(name) {
    tokens.delete(name);
}

/**
 * Every variable the lookups read, with what it unlocks. Used for the startup
 * log line and kept in step with LOOKUPS.md.
 */
export const LOOKUP_KEYS = [
    ['SPOTIFY_CLIENT_ID', 'Spotify'],
    ['SPOTIFY_CLIENT_SECRET', 'Spotify'],
    ['TWITCH_CLIENT_ID', 'Twitch'],
    ['TWITCH_SECRET', 'Twitch'],
    ['YOUTUBE_API_KEY', 'YouTube (GOOGLE_API_KEY also works)'],
    ['GENIUS_ACCESS_TOKEN', 'Genius songs and artists'],
    ['HENRIK_API_KEY', 'Valorant'],
    ['REDDIT_CLIENT_ID', 'Reddit (optional, more reliable)'],
    ['REDDIT_CLIENT_SECRET', 'Reddit (optional, more reliable)'],
    ['GITHUB_TOKEN', 'GitHub (optional, higher limits)'],
    ['COINGECKO_API_KEY', 'Crypto (optional, higher limits)'],
    ['SOUNDCLOUD_CLIENT_ID', 'SoundCloud (optional, found automatically)'],
    ['MICROLINK_API_KEY', 'Element screenshots (optional, higher limits)'],
];
