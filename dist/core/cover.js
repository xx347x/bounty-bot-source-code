/**
 * The main colour of a cover picture (a song's artwork, an album), so the
 * card showing it can wear that colour down its edge.
 *
 * Used by the music player and the Last.fm cards. Reading a cover means one
 * small download and a 24×24 copy, and each address is read only once.
 */
import sharp from 'sharp';

/** cover url → { accent, url }, so a cover is read only once. */
const seen = new Map();
/** RGB 0-255 → HSL 0-1, and back. */
function toHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min)
        return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
}
function fromHsl(h, s, l) {
    const f = (n) => {
        const k = (n + h * 12) % 12;
        const a = s * Math.min(l, 1 - l);
        return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return (f(0) << 16) | (f(8) << 8) | f(4);
}
/**
 * Each pixel of a small copy votes for its hue, weighted by how vivid it is,
 * so a black background or a white border does not win over the actual
 * colour. The winner is lifted to a brightness that reads on Discord's dark theme.
 */
async function readColour(res) {
    if (!res.ok || Number(res.headers.get('content-length') ?? 0) > 4_000_000)
        return null;
    const { data, info } = await sharp(Buffer.from(await res.arrayBuffer()))
        .resize(24, 24, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    let total = 0;
    for (let i = 0; i < data.length; i += info.channels) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        const [h, sat, l] = toHsl(r, g, b);
        const w = sat * (1 - Math.abs(l - 0.5) * 2);
        if (w < 0.08)
            continue;
        const bin = bins[Math.floor(h * 12) % 12];
        bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w;
        total += w;
    }
    const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
    // Under ~4% of the cover is colourful: it is a grey or black-and-white one.
    if (total < data.length / info.channels * 0.04)
        return null;
    const [h, sat, l] = toHsl(best.r / best.w, best.g / best.w, best.b / best.w);
    return fromHsl(h, Math.max(sat, 0.45), Math.min(Math.max(l, 0.55), 0.7));
}
/**
 * YouTube only has a full-size thumbnail for some videos, and the link to it
 * 404s for the rest; the smaller one always exists.
 */
async function fetchCover(url) {
    const get = (u) => fetch(u, { signal: AbortSignal.timeout(2500) });
    let res = await get(url);
    if (res.status === 404 && /^https:\/\/i\.ytimg\.com\/.+\/maxresdefault\.jpg/.test(url)) {
        url = url.replace('maxresdefault', 'hqdefault');
        res = await get(url);
    }
    return { accent: await readColour(res), url };
}
/**
 * `{ accent, url }` for a cover: its colour (null when it has none worth
 * using), and the address that really works. Never throws and never takes
 * long: a slow or odd cover just has no colour.
 */
export async function coverOf(url) {
    if (!/^https:\/\//.test(url ?? ''))
        return { accent: null, url: url ?? null };
    if (!seen.has(url)) {
        seen.set(url, await fetchCover(url).catch(() => ({ accent: null, url })));
        if (seen.size > 300)
            seen.delete(seen.keys().next().value);
    }
    return seen.get(url);
}
