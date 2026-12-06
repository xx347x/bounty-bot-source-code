/**
 * Small drawing helpers shared by the YouTube channel, TikTok profile and Roblox switcher generators:
 * text that may hold emoji (drawn as Twemoji pictures, since the bundled fonts have no colour emoji),
 * ellipsizing that text, SVG-path icons on a 24 grid, and compact counts ("1.2M", "526m").
 */
import { emojiAt, loadEmojiImage, measure, path2D } from './canvaskit.js';

/** Text split into plain runs and emoji runs. */
export function emojiRuns(text) {
    const out = [];
    let buf = '';
    const str = String(text ?? '');
    for (let i = 0; i < str.length;) {
        const e = emojiAt(str, i);
        if (e) {
            if (buf)
                out.push({ type: 'text', s: buf });
            buf = '';
            out.push({ type: 'emoji', s: e });
            i += e.length;
        }
        else {
            const cp = String.fromCodePoint(str.codePointAt(i));
            buf += cp;
            i += cp.length;
        }
    }
    if (buf)
        out.push({ type: 'text', s: buf });
    return out;
}

/** Downloads every emoji used in the given strings once. Returns Map(char → Image|null). */
export async function preloadEmojiFor(...texts) {
    const chars = new Set();
    for (const t of texts.flat())
        for (const r of emojiRuns(t))
            if (r.type === 'emoji')
                chars.add(r.s);
    const map = new Map();
    await Promise.all([...chars].map(async (c) => map.set(c, await loadEmojiImage({ char: c }).catch(() => null))));
    return map;
}

const emojiW = (size) => size * 1.15;

export function measureRich(font, size, text) {
    return emojiRuns(text).reduce((w, r) => w + (r.type === 'emoji' ? emojiW(size) : measure(font, r.s)), 0);
}

/** Cuts text (with emoji) to fit `maxW`, adding "…" when anything was cut. */
export function ellipsizeRich(font, size, text, maxW, suffix = '…') {
    const str = String(text ?? '');
    if (measureRich(font, size, str) <= maxW)
        return str;
    const chars = emojiRuns(str).flatMap((r) => (r.type === 'emoji' ? [r.s] : [...r.s]));
    while (chars.length && measureRich(font, size, chars.join('') + suffix) > maxW)
        chars.pop();
    return chars.join('').trimEnd() + suffix;
}

/**
 * Draws text at (x, baseline), emoji as pictures. `align` is 'left' | 'center' | 'right'.
 * Returns the width drawn.
 */
export function drawRichText(ctx, text, x, baseline, { font, size, colour, emoji = new Map(), align = 'left' }) {
    const w = measureRich(font, size, text);
    let cx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    ctx.save();
    ctx.font = font;
    ctx.fillStyle = colour;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (const r of emojiRuns(text)) {
        if (r.type === 'emoji') {
            const img = emoji.get(r.s);
            const box = size * 1.05;
            if (img)
                ctx.drawImage(img, cx + (emojiW(size) - box) / 2, baseline - size * 0.86, box, box);
            cx += emojiW(size);
        }
        else {
            ctx.fillText(r.s, cx, baseline);
            cx += measure(font, r.s);
        }
    }
    ctx.restore();
    return w;
}

/** Word-wraps text (with emoji) to lines no wider than maxW, keeping hard line breaks. */
export function wrapRich(font, size, text, maxW) {
    const lines = [];
    for (const para of String(text ?? '').split('\n')) {
        let line = '';
        for (const word of para.split(/(\s+)/)) {
            const next = line + word;
            if (line && measureRich(font, size, next.trimEnd()) > maxW && word.trim()) {
                lines.push(line.trimEnd());
                line = word.trimStart();
            }
            else {
                line = next;
            }
        }
        lines.push(line.trimEnd());
    }
    return lines;
}

const pathCache = new Map();
/** Fills a 24x24-grid SVG path, scaled to `size` and centred on (cx, cy). */
export function fillPath24(ctx, d, cx, cy, size, colour, { rule = 'nonzero' } = {}) {
    if (!pathCache.has(d))
        pathCache.set(d, new (path2D())(d));
    ctx.save();
    ctx.translate(cx - size / 2, cy - size / 2);
    ctx.scale(size / 24, size / 24);
    ctx.fillStyle = colour;
    ctx.fill(pathCache.get(d), rule);
    ctx.restore();
}

/** Strokes a 24x24-grid SVG path. */
export function strokePath24(ctx, d, cx, cy, size, colour, width = 2) {
    if (!pathCache.has(d))
        pathCache.set(d, new (path2D())(d));
    ctx.save();
    ctx.translate(cx - size / 2, cy - size / 2);
    ctx.scale(size / 24, size / 24);
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(pathCache.get(d));
    ctx.restore();
}

/** 1234 → "1.2K", 201000 → "201K", 94200000 → "94.2M" (rounded down, like the apps). */
export function compact(n, { lower = false, decimalsUnder = 100 } = {}) {
    const units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
    for (const [v, u] of units) {
        if (n >= v) {
            const x = n / v;
            const shown = x < decimalsUnder ? Math.floor(x * 10) / 10 : Math.floor(x);
            const unit = lower ? u.toLowerCase() : u;
            return `${String(shown).replace(/\.0$/, '')}${unit}`;
        }
    }
    return String(Math.floor(n));
}

/**
 * A count option as text: plain numbers ("94200000", "94,200,000") are shortened; anything else
 * ("94.2M", "1.2k") is kept as typed. Blank gives `fallback`.
 */
export function countText(raw, fallback, opts) {
    const t = String(raw ?? '').trim();
    if (!t)
        return fallback;
    if (/^[\d,\s.]+$/.test(t) && !/\.\d*\./.test(t)) {
        const n = Number(t.replace(/[,\s]/g, ''));
        if (Number.isFinite(n))
            return compact(n, opts);
    }
    return t.slice(0, 16);
}

/** A stable number from a string (for picking placeholder colours and view counts). */
export const seedOf = (s) => [...String(s ?? '')].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7);
