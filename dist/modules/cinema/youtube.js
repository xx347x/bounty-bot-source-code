/**
 * Finding a video for the cinema (modules/cinema): YouTube only. A watch party needs a player that every
 * browser can start, stop and move to the same second, and YouTube's embedded player is the one big catalogue
 * that allows that on another site. Netflix, Disney+ and the other paid services lock their video (DRM) to their
 * own apps, so they can't be played or kept in step anywhere else; nothing here pretends otherwise.
 *
 * With YOUTUBE_API_KEY the Data API answers (a search costs 100 of the 10,000 daily units, so searches are kept
 * six hours and there is no as-you-type search). When it can't (no key, quota used up), the search page's own
 * data is read instead and a video's details come from YouTube's oEmbed, which also says whether a video may be
 * embedded (it answers 401 when the owner turned that off).
 */
import { logger } from '../../core/logger.js';

const API = 'https://www.googleapis.com/youtube/v3';
const key = () => process.env.YOUTUBE_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || '';
const searches = new Map(); // "safe|q" -> { at, results }
const SEARCH_TTL = 6 * 3600_000;

/** "PT1H2M3S" → 3723 seconds. P0D (a live stream) → 0. */
export function isoSeconds(d) {
    const m = String(d ?? '').match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
    if (!m)
        return 0;
    return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}
/** 3723 → "1:02:03", 63 → "1:03". */
export function clock(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}
/** "1:23:45", "83:20", "45", "+30", "-10", "2m", "1h20m" → seconds (relative ones as { rel }). Null when it isn't a time. */
export function parseTime(input) {
    const s = String(input ?? '').trim().toLowerCase();
    if (!s)
        return null;
    const rel = /^[+-]/.test(s) ? (s[0] === '-' ? -1 : 1) : 0;
    const body = rel ? s.slice(1) : s;
    let secs = null;
    if (/^\d+(?::\d{1,2}){0,2}$/.test(body)) {
        secs = body.split(':').reduce((a, part) => a * 60 + Number(part), 0);
    }
    else {
        const m = body.match(/^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$/);
        if (m && (m[1] || m[2] || m[3]))
            secs = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
    }
    if (secs === null)
        return null;
    return rel ? { rel: rel * secs } : secs;
}

/** A YouTube link of any usual shape → { id, start }, or null when the text isn't one. */
export function parseVideoLink(input) {
    const s = String(input ?? '').trim().replace(/^<|>$/g, '');
    let u;
    try {
        u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    }
    catch {
        return null;
    }
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be')
        id = u.pathname.slice(1, 12);
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com')
        id = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/)?.[1] ?? null;
    if (!id || !/^[\w-]{11}$/.test(id))
        return null;
    const t = u.searchParams.get('t') ?? u.searchParams.get('start');
    const start = t ? (parseTime(t) ?? 0) : 0;
    return { id, start: typeof start === 'number' ? start : 0 };
}

const bestThumb = (t, id) => t?.maxres?.url ?? t?.standard?.url ?? t?.high?.url ?? t?.medium?.url ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

async function api(path, params) {
    const q = new URLSearchParams({ ...params, key: key() });
    const res = await fetch(`${API}/${path}?${q}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
        const body = await res.json().catch(() => null);
        const reason = body?.error?.errors?.[0]?.reason ?? `http ${res.status}`;
        const err = new Error(`youtube api: ${reason}`);
        err.reason = reason;
        throw err;
    }
    return res.json();
}

/** A video by its id: { id, title, channel, thumb, duration (seconds, 0 for live), live, embeddable, adult }, or null. */
export async function videoDetails(id) {
    if (key()) {
        try {
            const data = await api('videos', { part: 'snippet,contentDetails,status', id, hl: 'en' });
            const v = data.items?.[0];
            if (!v)
                return null;
            const live = v.snippet?.liveBroadcastContent === 'live';
            return {
                id,
                title: String(v.snippet?.title ?? 'YouTube video').slice(0, 200),
                channel: String(v.snippet?.channelTitle ?? '').slice(0, 100),
                thumb: bestThumb(v.snippet?.thumbnails, id),
                duration: live ? 0 : isoSeconds(v.contentDetails?.duration),
                live,
                upcoming: v.snippet?.liveBroadcastContent === 'upcoming',
                embeddable: v.status?.embeddable !== false,
                adult: v.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted',
            };
        }
        catch (err) {
            logger.debug({ err: err?.message }, 'cinema: youtube api details failed, trying oembed');
        }
    }
    return oembed(id);
}

async function oembed(id) {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!res)
        return null;
    if (res.status === 401 || res.status === 403)
        return { id, title: 'YouTube video', channel: '', thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, duration: 0, live: false, upcoming: false, embeddable: false, adult: false };
    if (!res.ok)
        return null;
    const o = await res.json().catch(() => null);
    if (!o)
        return null;
    // oEmbed has no length: the cinema then runs without a bar and without ending by itself.
    return { id, title: String(o.title ?? 'YouTube video').slice(0, 200), channel: String(o.author_name ?? '').slice(0, 100), thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, duration: 0, live: false, upcoming: false, embeddable: true, adult: false, unknownLength: true };
}

/**
 * Up to 8 videos for some words: [{ id, title, channel, duration, thumb }]. Only videos that may be embedded
 * (the API filters them; the fallback can't, so a video is checked again when it is picked). SafeSearch is
 * strict unless the channel is age-restricted.
 */
export async function searchVideos(query, { adult = false } = {}) {
    const q = String(query ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);
    if (!q)
        return [];
    const cacheKey = `${adult ? 'a' : 's'}|${q.toLowerCase()}`;
    const hit = searches.get(cacheKey);
    if (hit && Date.now() - hit.at < SEARCH_TTL)
        return hit.results;
    let results = null;
    if (key()) {
        try {
            const found = await api('search', { part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '8', q, safeSearch: adult ? 'moderate' : 'strict', relevanceLanguage: 'en' });
            const ids = (found.items ?? []).map((i) => i.id?.videoId).filter((id) => /^[\w-]{11}$/.test(id ?? ''));
            if (ids.length) {
                const info = await api('videos', { part: 'snippet,contentDetails,status', id: ids.join(',') });
                const byId = new Map((info.items ?? []).map((v) => [v.id, v]));
                results = ids.map((id) => byId.get(id)).filter(Boolean)
                    .filter((v) => v.status?.embeddable !== false && v.contentDetails?.contentRating?.ytRating !== 'ytAgeRestricted' && v.snippet?.liveBroadcastContent !== 'upcoming')
                    .map((v) => ({
                    id: v.id,
                    title: String(v.snippet?.title ?? '').slice(0, 200),
                    channel: String(v.snippet?.channelTitle ?? '').slice(0, 100),
                    duration: v.snippet?.liveBroadcastContent === 'live' ? 0 : isoSeconds(v.contentDetails?.duration),
                    live: v.snippet?.liveBroadcastContent === 'live',
                    thumb: bestThumb(v.snippet?.thumbnails, v.id),
                }));
            }
            else
                results = [];
        }
        catch (err) {
            logger.info({ reason: err?.reason ?? err?.message }, 'cinema: youtube search api unavailable, reading the search page instead');
        }
    }
    if (!results)
        results = await scrapeSearch(q).catch((err) => {
            logger.warn({ err: err?.message }, 'cinema: youtube search page could not be read');
            return [];
        });
    if (searches.size > 300)
        searches.delete(searches.keys().next().value);
    searches.set(cacheKey, { at: Date.now(), results });
    return results;
}

/** The results page's own data (ytInitialData), when the API can't be used. */
async function scrapeSearch(q) {
    const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAQ%253D%253D`, {
        headers: { 'accept-language': 'en-GB,en;q=0.9', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36' },
        signal: AbortSignal.timeout(9000),
    });
    if (!res.ok)
        throw new Error(`http ${res.status}`);
    const html = await res.text();
    const start = html.indexOf('ytInitialData');
    if (start < 0)
        throw new Error('no ytInitialData');
    const open = html.indexOf('{', start);
    const end = html.indexOf(';</script>', open);
    const data = JSON.parse(html.slice(open, end));
    const out = [];
    const walk = (node) => {
        if (!node || typeof node !== 'object' || out.length >= 8)
            return;
        if (node.videoRenderer?.videoId) {
            const v = node.videoRenderer;
            const live = (v.badges ?? []).some((b) => /LIVE/.test(b?.metadataBadgeRenderer?.style ?? '')) || !v.lengthText;
            const len = v.lengthText?.simpleText ?? '';
            const duration = len ? len.split(':').reduce((a, p) => a * 60 + Number(p), 0) : 0;
            out.push({ id: v.videoId, title: String(v.title?.runs?.[0]?.text ?? '').slice(0, 200), channel: String(v.ownerText?.runs?.[0]?.text ?? '').slice(0, 100), duration, live, thumb: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg` });
            return;
        }
        for (const value of Array.isArray(node) ? node : Object.values(node))
            walk(value);
    };
    walk(data);
    return out;
}
