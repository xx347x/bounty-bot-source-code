/**
 * Image.
 *
 * Edits a picture: resize, crop, rotate, flip, colour and light changes,
 * filters, borders, shapes, compression and format conversion, plus info
 * and a dominant-colour check. Uses `sharp`, which the bot already has for
 * the activity card, so there is nothing new to install. Nothing is stored.
 *
 * The picture is, in order: an image attached to the command message, an
 * image attached to the message you replied to, or your own avatar. Only
 * Discord's own CDN is ever fetched, so it cannot be pointed at another
 * address. Other people's avatars are not offered here because that needs the
 * media-consent check from /settings. Animated pictures use their first
 * frame. Typed-only.
 */
import sharp from 'sharp';
import { AttachmentBuilder } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 4096;
const HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
const IMG_TYPE = /^image\/(png|jpe?g|webp|gif|bmp|tiff?)/i;
const IMG_EXT = /\.(png|jpe?g|webp|gif|bmp|tiff?)(\?|$)/i;
const need = (c, m) => { if (!c)
    throw new UsageError(m); };
const isImage = (a) => IMG_TYPE.test(a?.contentType ?? '') || IMG_EXT.test(a?.name ?? '');
const firstImage = (m) => [...(m?.attachments?.values?.() ?? [])].find(isImage);

/* ------------------------------------------------------------- loading */
async function download(url) {
    let u;
    try {
        u = new URL(url);
    }
    catch {
        throw new UsageError('I couldn’t read that image address.');
    }
    need(u.protocol === 'https:' && HOSTS.has(u.hostname), 'I only read images attached to a message, or your own avatar.');
    // A download that fails (Discord slow, the link expired) is said as that, not as "Something broke".
    const res = await fetch(u, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    need(res, 'I couldn’t download that image. Try again, or attach it again.');
    need(res.ok, `Discord wouldn’t give me that image (${res.status}).`);
    need(HOSTS.has(new URL(res.url || u).hostname), 'I only read images attached to a message, or your own avatar.');
    need(Number(res.headers.get('content-length') ?? 0) <= MAX_BYTES, 'That image is over 10 MB.');
    const buf = Buffer.from(await res.arrayBuffer());
    need(buf.length <= MAX_BYTES, 'That image is over 10 MB.');
    return buf;
}
/** Finds the picture, decodes it once to RGBA (turned upright, at most 4096 px a side) and keeps the original facts. */
async function load(ctx) {
    // Typed: attached to the message. Slash: the `image` upload box (slashAttachment below).
    let url = firstImage(ctx.message)?.url ?? (ctx.isSlash ? ctx.attachment('image')?.url : null);
    let from = 'the attached image';
    if (!url) {
        const id = ctx.message?.reference?.messageId;
        const replied = id ? await ctx.channel?.messages?.fetch?.(id).catch(() => null) : null;
        url = firstImage(replied)?.url;
        from = 'the image you replied to';
    }
    if (!url) {
        url = ctx.author?.displayAvatarURL?.({ extension: 'png', size: 1024, forceStatic: true });
        from = 'your avatar';
    }
    need(url, 'Attach an image, or reply to one. With neither, I use your avatar.');
    const bytes = await download(url);
    let meta;
    try {
        meta = await sharp(bytes, { limitInputPixels: 40_000_000 }).metadata();
        const { data, info } = await sharp(bytes, { limitInputPixels: 40_000_000 }).rotate().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        return { data, w: info.width, h: info.height, meta, bytes: bytes.length, from };
    }
    catch (e) {
        if (e instanceof UsageError)
            throw e;
        throw new UsageError('I couldn’t read that as a picture, or it is too large (40 megapixels max).');
    }
}
const S0 = (img) => sharp(Buffer.from(img.data), { raw: { width: img.w, height: img.h, channels: 4 } });
const rawOf = (buf, w, h) => sharp(buf, { raw: { width: w, height: h, channels: 4 } });

/* ------------------------------------------------------------ helpers */
const num = (s, d, lo, hi, what) => { if (s === undefined || s === '')
    return d; const v = Number(String(s).replace(/%$/, '')); need(Number.isFinite(v), `${what} should be a number.`); need(v >= lo && v <= hi, `${what} should be between ${lo} and ${hi}.`); return v; };
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const hexOf = (r, g, b) => `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
const colour = (s, d) => { if (!s)
    return d; const t = String(s).trim(); if (/^#?[0-9a-f]{3}$/i.test(t) || /^#?[0-9a-f]{6}$/i.test(t))
    return t.startsWith('#') ? t : `#${t}`; need(/^[a-z]{3,20}$/i.test(t), 'Give a colour like #ff8800 or red.'); return t.toLowerCase(); };
const rgbOf = (c) => { const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c); if (!m)
    throw new UsageError('For this one, give colours as hex, like #ff8800.'); const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]; return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : `${(n / 1024).toFixed(1)} KB`);
const S = {};
/** run(img, args) returns a sharp pipeline (sent as PNG), a string (sent as text) or { buf, ext, text }. */
const def = (name, aliases, description, usage, example, run) => {
    S[name] = {
        name, aliases, module: 'Utility', description, usage: `image ${usage}`, examples: [`image ${example}`],
        slashAttachment: 'The picture to use (or none for your avatar)',
        execute: async (ctx) => {
            await ctx.channel?.sendTyping?.().catch?.(() => { });
            const img = await load(ctx);
            const r = await run(img, ctx.args, ctx);
            if (typeof r === 'string')
                return ctx.reply(r);
            const out = r?.buf ? r : { buf: await r.png().toBuffer(), ext: 'png' };
            need(out.buf.length <= 10 * 1024 * 1024, 'The result is over 10 MB. Try a smaller image or setting.');
            const animated = (img.meta?.pages ?? 1) > 1 ? ' (animated pictures use their first frame)' : '';
            return ctx.send({ content: `${out.text ?? name} from ${img.from}${animated}`, files: [new AttachmentBuilder(out.buf, { name: `${name}.${out.ext}` })] });
        },
    };
};
const clampDim = (w, h) => { need(w >= 1 && h >= 1 && w <= MAX_SIDE && h <= MAX_SIDE, `Sizes go from 1 to ${MAX_SIDE} pixels a side.`); return [Math.round(w), Math.round(h)]; };
const pixels = (img, fn) => { const d = Buffer.from(img.data); for (let i = 0; i < d.length; i += 4)
    fn(d, i); return rawOf(d, img.w, img.h); };

/* ------------------------------------------------------- the commands */
def('resize', ['scale'], 'Resize to a width/height or percent', 'resize <width> [height] | <percent>%', 'resize 50%', (img, a) => { need(a[0], 'Give a width (and optionally a height), or a percentage like 50%.'); let w; let h; if (/%$/.test(a[0])) {
    const p = num(a[0], 100, 1, 400, 'The percentage') / 100;
    [w, h] = clampDim(img.w * p, img.h * p);
}
else {
    w = num(a[0], img.w, 1, MAX_SIDE, 'The width');
    h = a[1] ? num(a[1], img.h, 1, MAX_SIDE, 'The height') : (img.h * w) / img.w;
    [w, h] = clampDim(w, h);
} return S0(img).resize(w, h, { fit: 'fill' }); });
def('crop', [], 'Crop to a box or aspect ratio (1:1, 16:9)', 'crop <w> <h> [left top] | <ratio>', 'crop 16:9', (img, a) => { need(a[0], 'Give a ratio like 16:9, or a width and height in pixels.'); const r = /^(\d+):(\d+)$/.exec(a[0]); let w; let h; let l; let t; if (r) {
    const ar = Number(r[1]) / Number(r[2]);
    need(ar > 0 && Number.isFinite(ar), 'That ratio doesn’t work.');
    w = Math.min(img.w, Math.floor(img.h * ar));
    h = Math.min(img.h, Math.floor(w / ar));
    l = Math.floor((img.w - w) / 2);
    t = Math.floor((img.h - h) / 2);
}
else {
    w = num(a[0], img.w, 1, img.w, 'The width');
    h = num(a[1], img.h, 1, img.h, 'The height');
    l = a[2] !== undefined ? num(a[2], 0, 0, img.w - w, 'Left') : Math.floor((img.w - w) / 2);
    t = a[3] !== undefined ? num(a[3], 0, 0, img.h - h, 'Top') : Math.floor((img.h - h) / 2);
} need(w >= 1 && h >= 1, 'That crop is empty.'); return S0(img).extract({ left: l, top: t, width: w, height: h }); });
def('rotate', ['turn'], 'Rotate by any angle', 'rotate [degrees]', 'rotate 45', (img, a) => S0(img).rotate(num(a[0], 90, -360, 360, 'The angle'), { background: { r: 0, g: 0, b: 0, alpha: 0 } }));
def('flip', ['upsidedown'], 'Flip upside down', 'flip', 'flip', (img) => S0(img).flip());
def('mirror', ['flop'], 'Mirror left-to-right', 'mirror', 'mirror', (img) => S0(img).flop());
def('grayscale', ['greyscale', 'gray', 'grey', 'bw'], 'Black and white', 'grayscale', 'grayscale', (img) => S0(img).grayscale());
def('invert', ['negative'], 'Invert colours', 'invert', 'invert', (img) => S0(img).negate({ alpha: false }));
def('sepia', ['vintage'], 'Old-photo tone', 'sepia', 'sepia', (img) => S0(img).removeAlpha().recomb([[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]]));
def('blur', [], 'Blur, strength 1-20', 'blur [strength]', 'blur 8', (img, a) => S0(img).blur(num(a[0], 5, 1, 20, 'The strength')));
def('sharpen', ['sharp'], 'Sharpen edges', 'sharpen [strength 1-10]', 'sharpen 4', (img, a) => S0(img).sharpen({ sigma: 0.5 + num(a[0], 3, 1, 10, 'The strength') * 0.5, m1: 1, m2: 2 }));
def('pixelate', ['pixel', 'mosaic'], 'Pixelate, block size option', 'pixelate [block size]', 'pixelate 12', async (img, a) => { const b = Math.round(num(a[0], Math.max(4, Math.round(Math.max(img.w, img.h) / 48)), 2, 200, 'The block size')); const sw = Math.max(1, Math.round(img.w / b)); const sh = Math.max(1, Math.round(img.h / b)); const small = await S0(img).resize(sw, sh, { fit: 'fill' }).raw().toBuffer(); return rawOf(small, sw, sh).resize(img.w, img.h, { kernel: 'nearest', fit: 'fill' }); });
def('brightness', ['bright'], 'Lighten or darken', 'brightness [-100 to 100]', 'brightness 30', (img, a) => S0(img).modulate({ brightness: 1 + num(a[0], 25, -100, 100, 'The amount') / 100 }));
def('contrast', [], 'Raise or lower contrast', 'contrast [-100 to 100]', 'contrast 40', (img, a) => { const k = 1 + num(a[0], 30, -100, 100, 'The amount') / 100; return S0(img).linear([k, k, k, 1], [128 * (1 - k), 128 * (1 - k), 128 * (1 - k), 0]); });
def('saturate', ['saturation', 'vibrance'], 'Boost or drain colour', 'saturate [-100 to 100]', 'saturate 60', (img, a) => S0(img).modulate({ saturation: Math.max(0, 1 + num(a[0], 50, -100, 100, 'The amount') / 100) }));
def('hue', ['hueshift'], 'Shift the hue', 'hue [degrees]', 'hue 120', (img, a) => S0(img).modulate({ hue: Math.round(num(a[0], 90, -360, 360, 'The angle')) }));
def('vignette', ['vig'], 'Dark fading edges', 'vignette [strength 0-100]', 'vignette 70', (img, a) => { const k = num(a[0], 60, 0, 100, 'The strength') / 100; const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${img.w}" height="${img.h}"><defs><radialGradient id="g" cx="50%" cy="50%" r="75%"><stop offset="40%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#000" stop-opacity="${k}"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`; return S0(img).composite([{ input: Buffer.from(svg) }]); });
def('noise', ['grain'], 'Add film grain', 'noise [amount 1-100]', 'noise 30', (img, a) => { const k = num(a[0], 25, 1, 100, 'The amount') * 2.55; return pixels(img, (d, i) => { const n = (Math.random() + Math.random() - 1) * k; for (let c = 0; c < 3; c += 1)
    d[i + c] = Math.max(0, Math.min(255, d[i + c] + n)); }); });
def('posterize', ['poster'], 'Reduce to a few colour levels', 'posterize [levels 2-16]', 'posterize 4', (img, a) => { const n = Math.round(num(a[0], 4, 2, 16, 'The levels')); const step = 255 / (n - 1); return pixels(img, (d, i) => { for (let c = 0; c < 3; c += 1)
    d[i + c] = Math.round(Math.round(d[i + c] / step) * step); }); });
def('threshold', ['bitmap'], 'Hard black/white cutoff', 'threshold [0-255]', 'threshold 128', (img, a) => S0(img).flatten({ background: '#ffffff' }).grayscale().threshold(Math.round(num(a[0], 128, 0, 255, 'The cutoff'))));
def('emboss', [], 'Raised-relief effect', 'emboss', 'emboss', async (img) => sharp(await S0(img).flatten({ background: '#ffffff' }).grayscale().convolve({ width: 3, height: 3, kernel: [-2, -1, 0, -1, 0, 1, 0, 1, 2], scale: 1, offset: 128 }).png().toBuffer()));
def('edges', ['edge', 'outline'], 'Edge detection', 'edges', 'edges', async (img) => sharp(await S0(img).flatten({ background: '#ffffff' }).grayscale().convolve({ width: 3, height: 3, kernel: [-1, -1, -1, -1, 8, -1, -1, -1, -1], scale: 1 }).png().toBuffer()).negate());
def('tint', ['colorize', 'colourise'], 'Tint with a colour', 'tint <colour>', 'tint #ff8800', (img, a) => { need(a[0], 'Give a colour like #ff8800 or orange.'); return S0(img).tint(colour(a[0])); });
def('border', ['frame'], 'Add a border', 'border [width] [colour]', 'border 30 #ffffff', (img, a) => { const w = Math.round(num(a[0], 20, 1, 500, 'The width')); need(img.w + 2 * w <= MAX_SIDE && img.h + 2 * w <= MAX_SIDE, `That would be over ${MAX_SIDE} pixels a side.`); return S0(img).extend({ top: w, bottom: w, left: w, right: w, background: colour(a[1], '#ffffff') }); });
def('circle', ['round', 'avatarcircle'], 'Crop to a circle', 'circle', 'circle', async (img) => { const s = Math.min(img.w, img.h); const sq = await S0(img).extract({ left: Math.floor((img.w - s) / 2), top: Math.floor((img.h - s) / 2), width: s, height: s }).raw().toBuffer(); const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}"><circle cx="${s / 2}" cy="${s / 2}" r="${s / 2}" fill="#fff"/></svg>`); return rawOf(sq, s, s).composite([{ input: mask, blend: 'dest-in' }]); });
def('square', ['sq'], 'Crop to a square', 'square [size]', 'square 512', (img, a) => { const s = Math.round(num(a[0], Math.min(img.w, img.h), 1, MAX_SIDE, 'The size')); return S0(img).resize(s, s, { fit: 'cover' }); });
def('pad', ['letterbox'], 'Fit inside a canvas size with padding', 'pad <width> <height> [colour]', 'pad 1080 1080 #000000', (img, a) => { need(a[0] && a[1], 'Give the canvas width and height.'); const [w, h] = clampDim(num(a[0], 0, 1, MAX_SIDE, 'The width'), num(a[1], 0, 1, MAX_SIDE, 'The height')); const c = a[2] ? colour(a[2]) : { r: 0, g: 0, b: 0, alpha: 0 }; return S0(img).resize(w, h, { fit: 'contain', background: c }); });
def('compress', ['shrink', 'optimize'], 'Compress as a smaller JPEG', 'compress [quality 1-100]', 'compress 40', async (img, a) => { const q = Math.round(num(a[0], 50, 1, 100, 'The quality')); const buf = await S0(img).flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true }).toBuffer(); return { buf, ext: 'jpg', text: `compress: ${kb(img.bytes)} → ${kb(buf.length)} (quality ${q})` }; });
def('convert', ['format', 'toformat'], 'Convert to png, jpg, webp, gif or tiff', 'convert <png|jpg|webp|gif|tiff>', 'convert webp', async (img, a) => { const f = (a[0] ?? '').toLowerCase().replace('jpeg', 'jpg'); need(['png', 'jpg', 'webp', 'gif', 'tiff'].includes(f), 'Formats: png, jpg, webp, gif, tiff.'); let p = S0(img); if (f === 'jpg')
    p = p.flatten({ background: '#ffffff' }).jpeg({ quality: 90 });
else
    p = p.toFormat(f); const buf = await p.toBuffer(); return { buf, ext: f, text: `convert: ${f.toUpperCase()}, ${kb(buf.length)}` }; });
def('info', ['details', 'size'], 'Size, format and details of an image', 'info', 'info', (img) => { const m = img.meta; const g = gcd(m.width, m.height); return [`**${m.width} × ${m.height}** ${String(m.format).toUpperCase()}, ${kb(img.bytes)}`, `Aspect ${m.width / g}:${m.height / g} (${(m.width / m.height).toFixed(3)}) • ${((m.width * m.height) / 1e6).toFixed(2)} megapixels`, `${m.channels} channels, ${m.hasAlpha ? 'has transparency' : 'no transparency'}, ${m.space ?? 'unknown'} colour space${m.density ? `, ${m.density} dpi` : ''}`, (m.pages ?? 1) > 1 ? `Animated: ${m.pages} frames` : null, m.orientation && m.orientation !== 1 ? `Orientation tag ${m.orientation} (other commands turn it upright first)` : null, `-# Read from ${img.from}.`].filter(Boolean).join('\n'); });
def('upscale', ['enlarge', 'bigger'], 'Enlarge 2x or 4x with smoothing', 'upscale [2|4]', 'upscale 2', (img, a) => { const f = Math.round(num(a[0], 2, 2, 4, 'The factor')); need([2, 3, 4].includes(f), 'The factor is 2, 3 or 4.'); need(img.w * f <= MAX_SIDE && img.h * f <= MAX_SIDE, `That would be over ${MAX_SIDE} pixels a side. Try a smaller factor.`); return S0(img).resize(img.w * f, img.h * f, { kernel: 'lanczos3' }).sharpen({ sigma: 0.8 }); });
def('duotone', ['twotone'], 'Two-colour effect', 'duotone [dark] [light]', 'duotone #2d1b69 #ffc857', (img, a) => { const dk = rgbOf(colour(a[0], '#2d1b69')); const lt = rgbOf(colour(a[1], '#ffc857')); return pixels(img, (d, i) => { const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; for (let c = 0; c < 3; c += 1)
    d[i + c] = Math.round(dk[c] + (lt[c] - dk[c]) * l); }); });
def('dominant', ['colors', 'palette'], 'Main colours in an image', 'dominant', 'dominant', async (img) => { const px = await S0(img).resize(64, 64, { fit: 'fill' }).raw().toBuffer(); const bins = new Map(); let total = 0; for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128)
        continue;
    const k = ((px[i] >> 5) << 6) | ((px[i + 1] >> 5) << 3) | (px[i + 2] >> 5);
    const b = bins.get(k) ?? [0, 0, 0, 0];
    b[0] += px[i];
    b[1] += px[i + 1];
    b[2] += px[i + 2];
    b[3] += 1;
    bins.set(k, b);
    total += 1;
} need(total > 0, 'That image is fully transparent.'); const top = [...bins.values()].sort((x, y) => y[3] - x[3]).slice(0, 6); return `**Main colours**\n${top.map((b) => `\`${hexOf(b[0] / b[3], b[1] / b[3], b[2] / b[3])}\` ${((b[3] / total) * 100).toFixed(1)}%`).join('\n')}\n-# From ${img.from}.`; });
/* ------------------------------------------- 2026-11-09: 15 more effects */
const svgOver = (img, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${img.w}" height="${img.h}">${body}</svg>`);
const remap = (img, fn) => { const src = img.data; const d = Buffer.alloc(src.length); for (let y = 0; y < img.h; y += 1)
    for (let x = 0; x < img.w; x += 1) { const sx = Math.max(0, Math.min(img.w - 1, Math.round(fn(x, y)))); const o = (y * img.w + x) * 4; const s = (y * img.w + sx) * 4; src.copy(d, o, s, s + 4); } return rawOf(d, img.w, img.h); };
def('roundcorners', ['roundedcorners', 'rounded'], 'Round the corners', 'roundcorners [radius percent 1-50]', 'roundcorners 20', (img, a) => { const r = Math.round((Math.min(img.w, img.h) * num(a[0], 15, 1, 50, 'The radius')) / 100); return S0(img).composite([{ input: svgOver(img, `<rect width="${img.w}" height="${img.h}" rx="${r}" ry="${r}" fill="#fff"/>`), blend: 'dest-in' }]); });
def('zoom', ['magnifyregion', 'punchin'], 'Zoom into a region', 'zoom [factor 1.5-10] [x% y%]', 'zoom 2 50 30', (img, a) => { const f = num(a[0], 2, 1.5, 10, 'The factor'); const cx = num(a[1], 50, 0, 100, 'X') / 100; const cy = num(a[2], 50, 0, 100, 'Y') / 100; const w = Math.max(1, Math.round(img.w / f)); const h = Math.max(1, Math.round(img.h / f)); const left = Math.max(0, Math.min(img.w - w, Math.round(cx * img.w - w / 2))); const top = Math.max(0, Math.min(img.h - h, Math.round(cy * img.h - h / 2))); return S0(img).extract({ left, top, width: w, height: h }).resize(img.w, img.h, { fit: 'fill' }); });
def('rgbsplit', ['chromatic', 'aberration'], 'Chromatic aberration (red and blue pulled apart)', 'rgbsplit [pixels 1-60]', 'rgbsplit 8', (img, a) => { const o = Math.round(num(a[0], Math.max(2, Math.round(img.w / 80)), 1, 60, 'The offset')); const s = img.data; const d = Buffer.from(s); for (let y = 0; y < img.h; y += 1)
    for (let x = 0; x < img.w; x += 1) { const i = (y * img.w + x) * 4; d[i] = s[(y * img.w + Math.max(0, x - o)) * 4]; d[i + 2] = s[(y * img.w + Math.min(img.w - 1, x + o)) * 4 + 2]; } return rawOf(d, img.w, img.h); });
def('jpeg', ['jpg', 'artifacts', 'needsmorejpeg'], 'Needs more JPEG: heavy compression artefacts', 'jpeg [quality 1-30]', 'jpeg 3', async (img, a) => { const q = Math.round(num(a[0], 4, 1, 30, 'The quality')); const buf = await S0(img).flatten({ background: '#ffffff' }).jpeg({ quality: q }).toBuffer(); return { buf, ext: 'jpg', text: `jpeg: quality ${q}, ${kb(buf.length)}` }; });
def('deepfry', ['fry', 'crunch'], 'Over-saturated, crunchy look', 'deepfry [amount 1-10]', 'deepfry 6', async (img, a) => { const k = num(a[0], 5, 1, 10, 'The amount'); const small = await S0(img).flatten({ background: '#ffffff' }).modulate({ saturation: 1 + k * 0.35, brightness: 1 + k * 0.03 }).linear(1 + k * 0.12, -(k * 10)).sharpen({ sigma: 1 + k * 0.4, m1: 2, m2: 4 }).jpeg({ quality: Math.max(2, 22 - k * 2) }).toBuffer(); const buf = await sharp(small).jpeg({ quality: Math.max(2, 18 - k * 2) }).toBuffer(); return { buf, ext: 'jpg', text: `deepfry ${k}` }; });
def('ascii', ['asciiart'], 'Turn it into ASCII art', 'ascii [width 10-80]', 'ascii 50', async (img, a) => { let w = Math.round(num(a[0], 48, 10, 80, 'The width')); const ramp = ' .:-=+*#%@'; let h = Math.max(1, Math.round((img.h / img.w) * w * 0.5)); while ((w + 1) * h > 1800 && w > 10) { w -= 2; h = Math.max(1, Math.round((img.h / img.w) * w * 0.5)); } const px = await S0(img).flatten({ background: '#ffffff' }).resize(w, h, { fit: 'fill' }).grayscale().raw().toBuffer(); const rows = []; for (let y = 0; y < h; y += 1) { let r = ''; for (let x = 0; x < w; x += 1)
    r += ramp[Math.min(ramp.length - 1, Math.floor(((255 - px[y * w + x]) / 256) * ramp.length))]; rows.push(r.trimEnd()); } return `\`\`\`\n${rows.join('\n')}\n\`\`\`\n-# Dark parts of the picture become the dense characters, so it reads best in a light-coloured chat theme.`; });
def('scanlines', ['crt', 'tvlines'], 'CRT scanlines', 'scanlines [strength 1-100]', 'scanlines 40', (img, a) => { const k = num(a[0], 35, 1, 100, 'The strength') / 100; return S0(img).composite([{ input: svgOver(img, `<defs><pattern id="p" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="2" fill="#000" fill-opacity="${k}"/></pattern></defs><rect width="100%" height="100%" fill="url(#p)"/>`) }]); });
def('spotlight', ['focus', 'dimexcept'], 'Dim everything except a circle', 'spotlight [radius% 5-100] [x% y%]', 'spotlight 40 50 50', (img, a) => { const r = num(a[0], 40, 5, 100, 'The radius'); const cx = num(a[1], 50, 0, 100, 'X'); const cy = num(a[2], 50, 0, 100, 'Y'); return S0(img).composite([{ input: svgOver(img, `<defs><radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${(cx / 100) * img.w}" cy="${(cy / 100) * img.h}" r="${(Math.min(img.w, img.h) * r) / 100}"><stop offset="85%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#000" stop-opacity="0.78"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>`) }]); });
def('sticker', ['discordsticker'], 'Prepare as a Discord sticker (320 px PNG)', 'sticker', 'sticker', async (img) => { let buf = await S0(img).resize(320, 320, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png({ compressionLevel: 9 }).toBuffer(); return { buf, ext: 'png', text: `sticker: 320 × 320, ${kb(buf.length)}${buf.length > 512000 ? ' (over Discord’s 512 KB sticker limit, so try a simpler picture)' : ''}` }; });
def('banner', ['discordbanner'], 'Resize to a Discord banner (960 × 540)', 'banner', 'banner', async (img) => { const buf = await S0(img).resize(960, 540, { fit: 'cover' }).png().toBuffer(); return { buf, ext: 'png', text: `banner: 960 × 540, ${kb(buf.length)}` }; });
def('icon', ['servericon'], 'Resize to a server icon (512 × 512)', 'icon', 'icon', async (img) => { const buf = await S0(img).resize(512, 512, { fit: 'cover' }).png().toBuffer(); return { buf, ext: 'png', text: `icon: 512 × 512, ${kb(buf.length)}` }; });
def('emojify', ['customemoji', 'toemoji'], 'Prepare as a custom emoji (128 px, under 256 KB)', 'emojify', 'emojify', async (img) => { const base = S0(img).resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }); let buf = await base.clone().png({ compressionLevel: 9 }).toBuffer(); if (buf.length > 256000)
    buf = await base.clone().png({ palette: true, compressionLevel: 9 }).toBuffer(); need(buf.length <= 256000, 'That picture is still over 256 KB at 128 px. Try a simpler one.'); return { buf, ext: 'png', text: `emojify: 128 × 128, ${kb(buf.length)}` }; });
def('wave', ['ripple', 'wobble'], 'Wave distortion', 'wave [amplitude px 1-100] [wavelength px 10-500]', 'wave 12 80', (img, a) => { const amp = num(a[0], Math.max(4, Math.round(img.w / 40)), 1, 100, 'The amplitude'); const len = num(a[1], Math.max(30, Math.round(img.h / 6)), 10, 500, 'The wavelength'); return remap(img, (x, y) => x + amp * Math.sin((y / len) * 2 * Math.PI)); });
def('transparent', ['removecolor', 'removecolour', 'keyout'], 'Make one colour transparent', 'transparent [colour] [tolerance 0-100]', 'transparent #ffffff 15', (img, a) => { const c = rgbOf(colour(a[0], '#ffffff')); const tol = (num(a[1], 15, 0, 100, 'The tolerance') / 100) * 441.7; return pixels(img, (d, i) => { if (Math.hypot(d[i] - c[0], d[i + 1] - c[1], d[i + 2] - c[2]) <= tol)
    d[i + 3] = 0; }); });
def('shadow', ['dropshadow'], 'Add a drop shadow', 'shadow [blur 1-60] [colour]', 'shadow 20 #000000', async (img, a) => { const b = Math.round(num(a[0], 15, 1, 60, 'The blur')); const c = rgbOf(colour(a[1], '#000000')); const pad = b * 3; const W = img.w + pad * 2; const H = img.h + pad * 2; need(W <= MAX_SIDE && H <= MAX_SIDE, `That would be over ${MAX_SIDE} pixels a side.`); const ext = await S0(img).extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } }).raw().toBuffer(); const alpha = await sharp(ext, { raw: { width: W, height: H, channels: 4 } }).extractChannel(3).blur(b).raw().toBuffer(); const sh = Buffer.alloc(W * H * 4); for (let i = 0; i < W * H; i += 1) { sh[i * 4] = c[0]; sh[i * 4 + 1] = c[1]; sh[i * 4 + 2] = c[2]; sh[i * 4 + 3] = Math.round(alpha[i] * 0.65); } const o = Math.round(b / 2); return rawOf(sh, W, H).composite([{ input: ext, raw: { width: W, height: H, channels: 4 }, left: -o, top: -o }]); });

export const image = defineCommand({
    name: 'image',
    aliases: ['img', 'photo'],
    module: 'Utility',
    description: 'Edit a picture: resize, crop, filters, colour, borders, shapes and more',
    cooldown: { uses: 4, windowMs: 30_000, scope: 'user' },
    subcommands: S,
});
