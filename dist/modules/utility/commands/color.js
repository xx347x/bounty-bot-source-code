/**
 * Color.
 *
 * Colour tools: details in every format, harmonies, shades, mixing,
 * gradients, WCAG contrast, colour-blindness previews and more. Palettes
 * come with a swatch picture drawn in pure JavaScript (a tiny PNG writer),
 * so there is no image library to install.
 *
 * Colours can be typed as #ff8800, ff8800, #f80, "255 136 0", rgb(255,136,0)
 * or a CSS name. Typed-only: the slash list is full.
 */
import { deflateSync } from 'node:zlib';
import { randomInt } from 'node:crypto';
import { AttachmentBuilder } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
const NAMES = { black: '#000000', white: '#ffffff', red: '#ff0000', lime: '#00ff00', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', magenta: '#ff00ff', silver: '#c0c0c0', gray: '#808080', maroon: '#800000', olive: '#808000', green: '#008000', purple: '#800080', teal: '#008080', navy: '#000080', orange: '#ffa500', pink: '#ffc0cb', hotpink: '#ff69b4', deeppink: '#ff1493', crimson: '#dc143c', firebrick: '#b22222', tomato: '#ff6347', coral: '#ff7f50', salmon: '#fa8072', gold: '#ffd700', khaki: '#f0e68c', beige: '#f5f5dc', tan: '#d2b48c', brown: '#a52a2a', chocolate: '#d2691e', sienna: '#a0522d', peru: '#cd853f', wheat: '#f5deb3', ivory: '#fffff0', lavender: '#e6e6fa', plum: '#dda0dd', violet: '#ee82ee', orchid: '#da70d6', indigo: '#4b0082', slateblue: '#6a5acd', royalblue: '#4169e1', dodgerblue: '#1e90ff', skyblue: '#87ceeb', steelblue: '#4682b4', turquoise: '#40e0d0', aquamarine: '#7fffd4', seagreen: '#2e8b57', forestgreen: '#228b22', limegreen: '#32cd32', springgreen: '#00ff7f', chartreuse: '#7fff00', darkgreen: '#006400', mint: '#98ff98', mintcream: '#f5fffa', snow: '#fffafa', linen: '#faf0e6', slategray: '#708090', dimgray: '#696969', lightgray: '#d3d3d3', midnightblue: '#191970', darkred: '#8b0000', darkorange: '#ff8c00', rebeccapurple: '#663399', blurple: '#5865f2' };
const clamp = (x, lo = 0, hi = 255) => Math.min(hi, Math.max(lo, x));
const hex2 = (n) => Math.round(clamp(n)).toString(16).padStart(2, '0');
const toHex = ([r, g, b]) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;
export function parse(text) {
    const t = String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (NAMES[t.replace(/ /g, '')])
        return parse(NAMES[t.replace(/ /g, '')]);
    let m = /^#?([0-9a-f]{6})$/.exec(t) ?? /^#?([0-9a-f]{3})$/.exec(t);
    if (m) {
        const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
        return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
    }
    m = /^(?:rgb\()?\s*(\d{1,3})[ ,]+(\d{1,3})[ ,]+(\d{1,3})\s*\)?$/.exec(t);
    if (m && [m[1], m[2], m[3]].every((x) => Number(x) <= 255))
        return [Number(m[1]), Number(m[2]), Number(m[3])];
    throw new UsageError(`I couldn’t read “${text ?? ''}” as a colour. Try #ff8800, "255 136 0" or a name like coral.`);
}
export function rgbToHsl([r, g, b]) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (!d)
        return [0, 0, l * 100];
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, s * 100, l * 100];
}
export function hslToRgb([h, s, l]) {
    h = ((h % 360) + 360) % 360;
    s = clamp(s, 0, 100) / 100;
    l = clamp(l, 0, 100) / 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((h / 60) % 2 - 1));
    const m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255].map(Math.round);
}
const cmyk = ([r, g, b]) => { const k = 1 - Math.max(r, g, b) / 255; return k === 1 ? [0, 0, 0, 100] : [r, g, b].map((v) => (1 - v / 255 - k) / (1 - k) * 100).concat(k * 100); };
const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const shift = (rgb, dh = 0, ds = 0, dl = 0) => { const [h, s, l] = rgbToHsl(rgb); return hslToRgb([h + dh, s + ds, l + dl]); };
const mixRgb = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const nearestName = (rgb) => Object.entries(NAMES).map(([n, h]) => [n, Math.hypot(...parse(h).map((v, i) => (v - rgb[i]) * [0.3, 0.59, 0.11][i] * 3))]).sort((a, b) => a[1] - b[1])[0][0];
const f0 = (n) => String(Math.round(n));
/* ---------------------------------------------------------------- PNG */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1)
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
} return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf)
    c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}
/** A strip of equal swatches as a PNG. */
export function swatchPng(colors, cellW = 120, h = 120) {
    const w = cellW * colors.length;
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y += 1) {
        const row = y * (w * 3 + 1);
        for (let x = 0; x < w; x += 1) {
            const c = colors[Math.floor(x / cellW)];
            raw[row + 1 + x * 3] = c[0];
            raw[row + 2 + x * 3] = c[1];
            raw[row + 3 + x * 3] = c[2];
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const line = (rgb) => `\`${toHex(rgb)}\` rgb(${rgb.join(', ')}) • ${nearestName(rgb)}`;
async function show(ctx, title, colors, extra = '') {
    const body = [`**${title}**`, ...colors.map(line), extra].filter(Boolean).join('\n');
    return ctx.send({ content: body, files: [new AttachmentBuilder(swatchPng(colors, colors.length > 8 ? 60 : 120), { name: 'swatch.png' })] });
}
const colorArg = (ctx, i = 0) => parse(ctx.args.slice(i).join(' ') || undefined);
/** First colour (one to three words), and the rest. Splits "255 136 0 blue" and "#f80 #08f". */
function twoColors(ctx) {
    const a = ctx.args;
    const first = /^rgb\(/i.test(a[0] ?? '') || /^\d+,?$/.test(a[0] ?? '') ? 3 : 1;
    return [parse(a.slice(0, first).join(' ')), parse(a.slice(first, first + (/^\d+,?$/.test(a[first] ?? '') ? 3 : 1)).join(' ')), a.slice(first + (/^\d+,?$/.test(a[first] ?? '') ? 3 : 1))];
}
/** One colour then an optional percent: "coral 20", "255 0 0 10", "#f80". */
const withPct = (ctx, fallback = 10) => {
    const a = ctx.args;
    const n = /^rgb\(/i.test(a[0] ?? '') || (/^\d+,?$/.test(a[0] ?? '') && /^\d+,?$/.test(a[1] ?? '') && /^\d+\)?$/.test(a[2] ?? '')) ? 3 : 1;
    const extra = Number(String(a[n] ?? '').replace('%', ''));
    return [parse(a.slice(0, n).join(' ') || undefined), Number.isFinite(extra) && a[n] !== undefined ? clamp(extra, 0, 100) : fallback];
};
const subcommands = {
    info: { name: 'info', aliases: ['hex', 'rgb', 'hsl'], description: 'Details of a colour (hex, rgb, hsl, cmyk)', usage: 'color info <colour>', examples: ['color info coral', 'color info #5865f2'],
        execute: async (ctx) => { const c = colorArg(ctx); const [h, s, l] = rgbToHsl(c); const k = cmyk(c); return show(ctx, toHex(c).toUpperCase(), [c], [`RGB ${c.join(', ')} • HSL ${f0(h)}°, ${f0(s)}%, ${f0(l)}%`, `CMYK ${k.map(f0).join(', ')} • Discord integer ${Number.parseInt(toHex(c).slice(1), 16)}`, `Luminance ${lum(c).toFixed(3)} • contrast: ${ratio(c, [255, 255, 255]).toFixed(2)} on white, ${ratio(c, [0, 0, 0]).toFixed(2)} on black`].join('\n')); } },
    random: { name: 'random', aliases: ['rand'], description: 'Random colour swatch', usage: 'color random [count]', examples: ['color random 5'],
        execute: async (ctx) => { const n = clamp(Number.parseInt(ctx.args[0], 10) || 1, 1, 12); return show(ctx, 'Random', Array.from({ length: n }, () => [randomInt(256), randomInt(256), randomInt(256)])); } },
    palette: { name: 'palette', aliases: ['harmony'], description: 'Palette from a seed colour', usage: 'color palette <colour>', examples: ['color palette #5865f2'],
        execute: async (ctx) => { const c = colorArg(ctx); return show(ctx, 'Palette', [c, shift(c, 30), shift(c, 180), shift(c, 210), shift(c, 0, 0, 25)]); } },
    complementary: { name: 'complementary', aliases: ['complement', 'opposite'], description: 'Complement colour', usage: 'color complementary <colour>', examples: ['color complementary orange'],
        execute: async (ctx) => { const c = colorArg(ctx); return show(ctx, 'Complementary', [c, shift(c, 180)]); } },
    analogous: { name: 'analogous', description: 'Analogous colours', usage: 'color analogous <colour>', examples: ['color analogous teal'],
        execute: async (ctx) => { const c = colorArg(ctx); return show(ctx, 'Analogous', [shift(c, -30), c, shift(c, 30)]); } },
    triadic: { name: 'triadic', aliases: ['triad'], description: 'Triadic colours', usage: 'color triadic <colour>', examples: ['color triadic #ff0000'],
        execute: async (ctx) => { const c = colorArg(ctx); return show(ctx, 'Triadic', [c, shift(c, 120), shift(c, 240)]); } },
    tetradic: { name: 'tetradic', aliases: ['square', 'tetrad'], description: 'Tetradic colours', usage: 'color tetradic <colour>', examples: ['color tetradic #3366cc'],
        execute: async (ctx) => { const c = colorArg(ctx); return show(ctx, 'Tetradic', [c, shift(c, 90), shift(c, 180), shift(c, 270)]); } },
    split: { name: 'split', aliases: ['splitcomplementary'], description: 'Split-complementary', usage: 'color split <colour>', examples: ['color split #3366cc'],
        execute: async (ctx) => { const c = colorArg(ctx); return show(ctx, 'Split-complementary', [c, shift(c, 150), shift(c, 210)]); } },
    shades: { name: 'shades', aliases: ['shade'], description: 'Shades (darker)', usage: 'color shades <colour>', examples: ['color shades #5865f2'],
        execute: async (ctx) => { const c = colorArg(ctx); return show(ctx, 'Shades', Array.from({ length: 6 }, (_, i) => mixRgb(c, [0, 0, 0], i / 6 * 0.85))); } },
    tints: { name: 'tints', aliases: ['tint'], description: 'Tints (lighter)', usage: 'color tints <colour>', examples: ['color tints #5865f2'],
        execute: async (ctx) => { const c = colorArg(ctx); return show(ctx, 'Tints', Array.from({ length: 6 }, (_, i) => mixRgb(c, [255, 255, 255], i / 6 * 0.85))); } },
    tones: { name: 'tones', aliases: ['tone'], description: 'Tones (greyer)', usage: 'color tones <colour>', examples: ['color tones #5865f2'],
        execute: async (ctx) => { const c = colorArg(ctx); const g = Array(3).fill(Math.round(lum(c) ** (1 / 2.2) * 255)); return show(ctx, 'Tones', Array.from({ length: 6 }, (_, i) => mixRgb(c, g, i / 6 * 0.85))); } },
    mix: { name: 'mix', aliases: ['blend'], description: 'Mix two colours', usage: 'color mix <colour> <colour> [percent of the second]', examples: ['color mix red blue', 'color mix #ff0000 #0000ff 25'],
        execute: async (ctx) => { const [a, b, rest] = twoColors(ctx); const t = clamp(Number(rest[0]) || 50, 0, 100) / 100; return show(ctx, `Mix (${f0(t * 100)}% of the second)`, [a, b, mixRgb(a, b, t)]); } },
    gradient: { name: 'gradient', aliases: ['grad'], description: 'Gradient between colours', usage: 'color gradient <colour> <colour> [steps]', examples: ['color gradient #ff0000 #0000ff 7'],
        execute: async (ctx) => { const [a, b, rest] = twoColors(ctx); const n = clamp(Number.parseInt(rest[0], 10) || 5, 2, 16); return show(ctx, 'Gradient', Array.from({ length: n }, (_, i) => mixRgb(a, b, i / (n - 1)))); } },
    contrast: { name: 'contrast', aliases: ['wcag'], description: 'WCAG contrast ratio of two colours', usage: 'color contrast <text colour> <background colour>', examples: ['color contrast #777 white'],
        execute: async (ctx) => { const [a, b] = twoColors(ctx); const r = ratio(a, b); const p = (ok) => (ok ? 'pass' : 'fail'); return ctx.reply([`**Contrast ${r.toFixed(2)} : 1** (${toHex(a)} on ${toHex(b)})`, `Normal text: AA ${p(r >= 4.5)} • AAA ${p(r >= 7)}`, `Large text: AA ${p(r >= 3)} • AAA ${p(r >= 4.5)}`, `Graphics and controls: ${p(r >= 3)}`].join('\n')); } },
    name: { name: 'name', aliases: ['nearest'], description: 'Nearest CSS colour name', usage: 'color name <colour>', examples: ['color name #fa8072'],
        execute: async (ctx) => { const c = colorArg(ctx); const n = nearestName(c); return ctx.reply(`**${n}** (${NAMES[n]})${NAMES[n] === toHex(c) ? '' : ` is the closest to ${toHex(c)}`}`); } },
    darken: { name: 'darken', aliases: ['darker'], description: 'Darken by %', usage: 'color darken <colour> [percent]', examples: ['color darken coral 20'],
        execute: async (ctx) => { const [c, p] = withPct(ctx); return show(ctx, `Darkened by ${p}%`, [c, shift(c, 0, 0, -p)]); } },
    lighten: { name: 'lighten', aliases: ['lighter'], description: 'Lighten by %', usage: 'color lighten <colour> [percent]', examples: ['color lighten coral 20'],
        execute: async (ctx) => { const [c, p] = withPct(ctx); return show(ctx, `Lightened by ${p}%`, [c, shift(c, 0, 0, p)]); } },
    saturate: { name: 'saturate', description: 'Saturate by %', usage: 'color saturate <colour> [percent]', examples: ['color saturate #668899 30'],
        execute: async (ctx) => { const [c, p] = withPct(ctx); return show(ctx, `Saturated by ${p}%`, [c, shift(c, 0, p)]); } },
    desaturate: { name: 'desaturate', aliases: ['mute'], description: 'Desaturate by %', usage: 'color desaturate <colour> [percent]', examples: ['color desaturate #ff3300 30'],
        execute: async (ctx) => { const [c, p] = withPct(ctx); return show(ctx, `Desaturated by ${p}%`, [c, shift(c, 0, -p)]); } },
    invert: { name: 'invert', aliases: ['inverse'], description: 'Inverse colour', usage: 'color invert <colour>', examples: ['color invert #5865f2'],
        execute: async (ctx) => { const c = colorArg(ctx); return show(ctx, 'Inverted', [c, c.map((v) => 255 - v)]); } },
    blindness: { name: 'blindness', aliases: ['colorblind', 'cvd'], description: 'Simulate colour blindness', usage: 'color blindness <colour>', examples: ['color blindness #ff0000'],
        execute: async (ctx) => {
            const c = colorArg(ctx);
            const M = { Protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]], Deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]], Tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]] };
            const sim = Object.entries(M).map(([name, m]) => [name, m.map((row) => clamp(Math.round(row[0] * c[0] + row[1] * c[1] + row[2] * c[2]))) ]);
            const grey = Array(3).fill(Math.round(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]));
            return show(ctx, 'How it looks with colour blindness', [c, ...sim.map(([, v]) => v), grey], `Original, then ${sim.map(([n]) => n).join(', ')}, then Achromatopsia\n-# Approximate (linear-RGB matrices), good for a quick check only.`);
        } },
    swatch: { name: 'swatch', aliases: ['preview', 'show'], description: 'Swatch picture of one or more colours', usage: 'color swatch <colour> [colour…]', examples: ['color swatch #ff0000 #00ff00 coral'],
        execute: async (ctx) => { const colors = []; const a = [...ctx.args]; while (a.length && colors.length < 12) {
            const n = /^rgb\(/i.test(a[0]) || (/^\d+,?$/.test(a[0]) && a.length >= 3) ? 3 : 1;
            colors.push(parse(a.splice(0, n).join(' ')));
        } if (!colors.length)
            throw new UsageError('Give at least one colour.'); return show(ctx, 'Swatch', colors); } },
    css: { name: 'css', aliases: ['names'], description: 'Colour names I know', usage: 'color css',
        execute: async (ctx) => ctx.reply(`**${Object.keys(NAMES).length} colour names**\n${Object.keys(NAMES).join(', ')}`) },
    kelvin: { name: 'kelvin', aliases: ['temperature'], description: 'Colour temperature to RGB', usage: 'color kelvin <1000-40000>', examples: ['color kelvin 2700', 'color kelvin 6500'],
        execute: async (ctx) => { const k = Number(ctx.args[0]); if (!(k >= 1000 && k <= 40000))
            throw new UsageError('Give a temperature from 1000 to 40000 K.'); const t = k / 100; const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592; const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492; const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307; return show(ctx, `${k} K`, [[r, g, b].map((v) => Math.round(clamp(v)))], k < 3500 ? 'Warm, like a candle or a bulb' : k < 5500 ? 'Neutral white' : 'Cool, like daylight or an overcast sky'); } },
    text: { name: 'text', aliases: ['readable', 'foreground'], description: 'Pick black or white text for a background', usage: 'color text <background colour>', examples: ['color text #5865f2'],
        execute: async (ctx) => { const c = colorArg(ctx); const w = ratio(c, [255, 255, 255]); const b = ratio(c, [0, 0, 0]); return ctx.reply(`Use **${w >= b ? 'white' : 'black'}** text on ${toHex(c)}: ${Math.max(w, b).toFixed(2)} : 1 (white ${w.toFixed(2)}, black ${b.toFixed(2)})`); } },
};
for (const s of Object.values(subcommands))
    s.module = 'Utility';
export const color = defineCommand({
    name: 'color',
    aliases: ['colour', 'colors'],
    module: 'Utility',
    description: 'Colour info, palettes, contrast and conversions',
    cooldown: { uses: 6, windowMs: 20_000, scope: 'user' },
    subcommands,
});
export const COLOR_NAMES = NAMES;
