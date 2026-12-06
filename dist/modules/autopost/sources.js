/**
 * Where /pfps and /banners pictures come from.
 *
 *  - Pinterest search (no key needed). Its web app's own search endpoint gives JSON with each pin's
 *    original picture and size; if Pinterest changes that, the search page itself is read for
 *    i.pinimg.com links instead.
 *  - Google Images, through Google's Custom Search JSON API, when GOOGLE_API_KEY and GOOGLE_CSE_ID
 *    are set in .env (the search engine needs "Image search" switched on). SafeSearch is always on.
 *
 * Each category is a handful of searches ("edgy girl pfp discord", "girl irl pfp", …). Results are
 * pooled per search for an hour, so a server posting every minute costs one search an hour, not
 * sixty, and many servers share the same pools.
 *
 * Every result goes through the same filter: wrong shape (a pfp must be roughly square, a banner
 * wide), too small, or a title/description with adult or under-age words, and it is dropped.
 */
import { logger } from '../../core/logger.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const POOL_TTL = 60 * 60_000;

/** Categories, in menu order. `q` are the searches for pfps; `b` for banners. */
export const CATEGORIES = {
    girl: {
        label: 'Girl', emoji: '🎀',
        q: ['girl pfp', 'edgy girl pfp discord', 'girl irl pfp', 'egirl pfp', 'dark aesthetic girl pfp', 'grunge girl pfp', 'girl pfp faceless'],
        b: ['girl discord banner', 'aesthetic girl banner', 'egirl banner gif', 'dark girl header aesthetic'],
    },
    boy: {
        label: 'Boy', emoji: '🖤',
        q: ['boy pfp', 'edgy boy pfp discord', 'boy irl pfp', 'eboy pfp', 'dark aesthetic boy pfp', 'grunge boy pfp', 'boy pfp faceless'],
        b: ['boy discord banner', 'aesthetic boy banner', 'eboy banner gif', 'dark boy header aesthetic'],
    },
    anime: {
        label: 'Anime', emoji: '🌸',
        q: ['anime pfp', 'anime icon aesthetic', 'manga icon pfp', 'anime pfp discord edgy'],
        b: ['anime banner discord', 'anime header gif', 'manga panel banner'],
    },
    edgy: {
        label: 'Edgy', emoji: '⛓️',
        q: ['edgy pfp discord', 'dark pfp aesthetic', 'grunge pfp', 'goth pfp'],
        b: ['edgy discord banner', 'dark banner aesthetic', 'grunge header gif'],
    },
    aesthetic: {
        label: 'Aesthetic', emoji: '☁️',
        q: ['aesthetic pfp', 'soft aesthetic pfp', 'aesthetic icon', 'y2k pfp'],
        b: ['aesthetic discord banner', 'soft aesthetic header', 'y2k banner gif'],
    },
    cartoon: {
        label: 'Cartoon', emoji: '🎨',
        q: ['cartoon pfp', 'cartoon icon aesthetic', 'comic pfp', 'cartoon pfp funny'],
        b: ['cartoon banner discord', 'comic header banner'],
    },
    matching: {
        label: 'Matching', emoji: '🫶',
        q: ['matching pfp', 'matching icons friends', 'matching pfp anime'],
        b: ['matching banners'],
    },
};
export const CATEGORY_CHOICES = Object.entries(CATEGORIES).map(([value, c]) => ({ name: c.label, value }));

/** Adult or under-age words in a pin's text drop it. Pinterest and Google SafeSearch already filter most. */
const BLOCK = /\b(nsfw|nude|nudes|naked|lingerie|bikini|onlyfans|of\s*leak|sexy|thirst|lewd|ecchi|hentai|porn|18\s*\+|r34|boobs?|ass|kid|kids|child|children|teen|teens|teenager|preteen|school\s*girl|schoolgirl|loli|shota|underage|minor|middle\s*school|high\s*school|\b1[0-7]\s*(yo|y\/o|years?\s*old))\b/i;

const pools = new Map();

const shapeOk = (kind, w, h) => {
    if (!w || !h)
        return true;
    const r = w / h;
    if (kind === 'banner')
        return r >= 1.6 && w >= 500;
    return r >= 0.7 && r <= 1.45 && w >= 200;
};

async function getJson(url, headers = {}) {
    const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json', ...headers }, signal: AbortSignal.timeout(12_000) });
    if (!res.ok)
        throw new Error(`HTTP ${res.status}`);
    return res.json();
}

/** Pinterest's own search, as its web app calls it. */
async function pinterest(query, kind) {
    const data = JSON.stringify({ options: { query, scope: 'pins', page_size: 50, bookmarks: [], rs: 'typed' }, context: {} });
    const url = `https://www.pinterest.com/resource/BaseSearchResource/get/?source_url=${encodeURIComponent(`/search/pins/?q=${query}&rs=typed`)}&data=${encodeURIComponent(data)}&_=${Date.now()}`;
    try {
        const json = await getJson(url, { 'x-requested-with': 'XMLHttpRequest', 'x-pinterest-pws-handler': 'www/search/[scope].js', 'x-app-version': 'web' });
        const results = json?.resource_response?.data?.results ?? json?.resource_response?.data ?? [];
        const out = [];
        for (const pin of Array.isArray(results) ? results : []) {
            const img = pin?.images?.orig ?? pin?.images?.['736x'];
            if (!img?.url)
                continue;
            const words = `${pin.title ?? ''} ${pin.grid_title ?? ''} ${pin.description ?? ''} ${pin.auto_alt_text ?? ''}`;
            if (BLOCK.test(words) || !shapeOk(kind, img.width, img.height))
                continue;
            out.push({ url: img.url, source: pin.id ? `https://www.pinterest.com/pin/${pin.id}/` : null, from: 'Pinterest' });
        }
        if (out.length)
            return out;
    }
    catch (err) {
        logger.debug({ err: String(err?.message ?? err), query }, 'pinterest json search failed; trying the page');
    }
    // Fallback: the search page itself carries the picture links.
    try {
        const res = await fetch(`https://www.pinterest.com/search/pins/?q=${encodeURIComponent(query)}`, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(12_000) });
        if (!res.ok)
            return [];
        const html = await res.text();
        const urls = new Set(html.match(/https:\/\/i\.pinimg\.com\/(?:originals|736x)\/[a-f0-9/]+\.(?:jpg|jpeg|png|gif|webp)/gi) ?? []);
        return [...urls].map((url) => ({ url: url.replace('/736x/', '/originals/'), source: null, from: 'Pinterest' }));
    }
    catch {
        return [];
    }
}

/** Google Images (Custom Search JSON API), only when the key and engine id are set. */
async function google(query, kind) {
    const key = process.env.GOOGLE_API_KEY;
    const cx = process.env.GOOGLE_CSE_ID;
    if (!key || !cx)
        return [];
    const out = [];
    for (const start of [1, 11]) {
        const url = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(key)}&cx=${encodeURIComponent(cx)}&q=${encodeURIComponent(query)}&searchType=image&safe=active&num=10&start=${start}${kind === 'banner' ? '&imgSize=xlarge' : '&imgSize=large'}`;
        try {
            const json = await getJson(url);
            for (const item of json.items ?? []) {
                const w = item.image?.width;
                const h = item.image?.height;
                if (BLOCK.test(`${item.title ?? ''} ${item.snippet ?? ''}`) || !shapeOk(kind, w, h))
                    continue;
                if (!/^https:\/\//.test(item.link ?? ''))
                    continue;
                out.push({ url: item.link, source: item.image?.contextLink ?? null, from: 'Google' });
            }
        }
        catch (err) {
            logger.debug({ err: String(err?.message ?? err) }, 'google image search failed');
            break;
        }
    }
    return out;
}

/** A shuffled pool of pictures for one search, cached for an hour. */
async function pool(query, kind) {
    const k = `${kind}:${query}`;
    const hit = pools.get(k);
    if (hit && Date.now() - hit.at < POOL_TTL && hit.items.length)
        return hit.items;
    if (hit?.pending)
        return hit.pending;
    const pending = Promise.all([pinterest(query, kind), google(query, kind)]).then(([a, b]) => {
        const items = [...a, ...b];
        for (let i = items.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [items[i], items[j]] = [items[j], items[i]];
        }
        pools.set(k, { at: Date.now(), items });
        return items;
    }).catch(() => {
        pools.delete(k);
        return [];
    });
    pools.set(k, { at: 0, items: hit?.items ?? [], pending });
    return pending;
}

/**
 * One picture for a category that `seen(url)` has not had yet. Tries the category's searches in a
 * random order. Null when nothing new could be found (every source down, or all already posted).
 */
export async function pickImage(kind, category, seen = () => false) {
    const cat = CATEGORIES[category] ?? CATEGORIES.girl;
    const queries = [...(kind === 'banner' ? cat.b : cat.q)].sort(() => Math.random() - 0.5);
    for (const q of queries) {
        const items = await pool(q, kind);
        const fresh = [];
        for (const item of items) {
            if (!(await seen(item.url)))
                fresh.push(item);
            if (fresh.length >= 3)
                break;
        }
        if (fresh.length)
            return { ...fresh[Math.floor(Math.random() * fresh.length)], query: q };
    }
    return null;
}
