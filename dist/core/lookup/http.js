/**
 * The one way lookup providers talk to the outside world.
 *
 * Every provider names the service it is calling, so a failure reads
 * "Spotify did not respond in time", not a generic "request failed", and
 * every HTTP status is turned into the bot's own error vocabulary here, once,
 * instead of in twenty slightly different ways across the providers.
 */
import { NotFoundError, UpstreamError, UsageError } from '../errors.js';

export const BOT_UA = 'BountyBot/1.0 (+https://rival.cx)';
/** For the few sites that serve bots a login wall or an empty page. */
export const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** `?a=1&b=2` from an object, skipping empty values. */
export function qs(params) {
    const usp = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) {
        if (v === undefined || v === null || v === '')
            continue;
        usp.set(k, String(v));
    }
    const s = usp.toString();
    return s ? `?${s}` : '';
}

/**
 * Fetch and parse, or throw a BountyError a user can read.
 *
 * @param {string} url
 * @param {object} opts
 * @param {string} opts.service      Human name for messages ("Spotify").
 * @param {'json'|'text'|'buffer'} [opts.as]
 * @param {string} [opts.notFound]   Message for a 404 (and for an empty 204).
 * @param {string} [opts.authHint]   Hint shown when the service rejects the bot's key.
 * @param {boolean} [opts.browser]   Send a browser user agent.
 * @param {(res: Response) => Promise<never>|void} [opts.onError]  Lets a provider read the body of a failure first.
 */
export async function request(url, opts = {}) {
    const { service = 'The lookup service', as = 'json', method = 'GET', body, timeout = 12_000, notFound, authHint, browser, onError } = opts;
    const headers = {
        'user-agent': browser ? BROWSER_UA : BOT_UA,
        accept: as === 'json' ? 'application/json' : '*/*',
        ...(opts.headers ?? {}),
    };
    let response;
    try {
        response = await fetch(url, { method, headers, body, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
    }
    catch {
        throw new UpstreamError(`${service} did not respond in time.`, 'Try again in a moment.');
    }
    if (!response.ok && onError)
        await onError(response);
    if (response.status === 404 || response.status === 204)
        throw new NotFoundError(notFound ?? `${service} found nothing for that.`);
    if (response.status === 401)
        throw new UpstreamError(`${service} rejected the bot's API key.`, authHint ?? 'The host should check the key in .env is current.');
    if (response.status === 403)
        throw new UpstreamError(`${service} refused the lookup.`, authHint ?? 'It may be private, or the service is blocking the bot right now.');
    if (response.status === 400 || response.status === 422)
        throw new UsageError(`${service} did not accept that. Check what you typed.`);
    if (response.status === 429)
        throw new UpstreamError(`${service} is rate limiting lookups.`, 'Try again in a minute.');
    if (!response.ok)
        throw new UpstreamError(`${service} returned an error (${response.status}).`, 'Try again in a moment.');
    if (as === 'text')
        return response.text();
    if (as === 'buffer')
        return { buffer: Buffer.from(await response.arrayBuffer()), contentType: response.headers.get('content-type') ?? '' };
    const parsed = await response.json().catch(() => null);
    if (parsed === null)
        throw new UpstreamError(`${service} sent back something the bot could not read.`);
    return parsed;
}

/* ---------------------------------------------------------------- small shared helpers */

/** Unix seconds or milliseconds, or a date string, to ISO; undefined if it is not a date. */
export function iso(value) {
    if (value === undefined || value === null || value === '')
        return undefined;
    const n = typeof value === 'number' ? value : (/^\d+$/.test(String(value)) ? Number(value) : NaN);
    const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(value);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** 215 seconds → "3:35"; 3725 → "1:02:05". */
export function clock(seconds) {
    const s = Math.round(Number(seconds));
    if (!Number.isFinite(s) || s < 0)
        return undefined;
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** "$1,234.56"-style, with enough decimals for tiny prices. */
export function usd(value) {
    const v = Number(value);
    if (!Number.isFinite(v))
        return undefined;
    const digits = Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 1 ? 2 : 6;
    return `$${v.toLocaleString('en-US', { maximumFractionDigits: digits })}`;
}

/** "12.3K" / "1.2M" / "4 512" → a number (approximate for the shortened forms). */
export function parseCount(text) {
    if (text === undefined || text === null)
        return undefined;
    const t = String(text).replace(/[\s, ]/g, '').toUpperCase();
    const m = t.match(/^([\d.]+)([KMB]?)$/);
    if (!m)
        return undefined;
    const mult = { '': 1, K: 1e3, M: 1e6, B: 1e9 }[m[2]];
    return Math.round(Number(m[1]) * mult);
}

/** Decode the handful of HTML entities that show up in page text. */
export function decodeHtml(s) {
    if (!s)
        return s;
    return s
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
        .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
        .trim();
}

/** `<meta property="og:title" content="…">` and friends, from a page's HTML. */
export function metaTags(html) {
    const out = {};
    for (const m of html.matchAll(/<meta\s+[^>]*?(?:property|name)=["']([^"']+)["'][^>]*?content=["']([^"']*)["'][^>]*>/gi))
        out[m[1].toLowerCase()] ??= decodeHtml(m[2]);
    for (const m of html.matchAll(/<meta\s+[^>]*?content=["']([^"']*)["'][^>]*?(?:property|name)=["']([^"']+)["'][^>]*>/gi))
        out[m[2].toLowerCase()] ??= decodeHtml(m[1]);
    return out;
}

/** Drop undefined/null/empty values so cards only show what is really there. */
export function clean(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
        if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length))
            continue;
        out[k] = v;
    }
    return out;
}

/** A URL from user input, or a UsageError. Adds https:// if it was left off. */
export function parseUrl(input, label = 'a link') {
    const raw = String(input ?? '').trim();
    try {
        return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    }
    catch {
        throw new UsageError(`That does not look like ${label}.`);
    }
}
