/**
 * Discord "Display Name Styles" (fonts, effects, colours) and plain colour gradients, shared by the
 * fake profile and the fake message / convo renderers.
 *
 *   fonts   gg sans (default), Tempo, Sakura, Jellybean, Modern, Medieval, 8Bit, Vampyre, Monkey Bars,
 *           Mainframe, Headbang, Journal
 *   effects Solid, Gradient (2 colours), Neon, Toon, Pop, Gummy, Prism (5 colours)
 *
 * The real fonts are Discord's own and cannot be shipped, so each one is drawn with the closest free font
 * that is already bundled (see assets/fonts/README.md). To use a closer font, register it in canvaskit.js
 * under a new alias and put that alias first in the family below.
 *
 * Colour specs (`name_color`, `banner_color`, `profile_color`) are one hex or several, separated by
 * spaces, commas or `>`:  `#ff0080`  /  `#ff0080 #7928ca`  /  `#f00>#ff0>#0f0@90` (`@90` = CSS angle).
 */
import { fontString, hexColour, measure } from './canvaskit.js';

const F = (label, family, weight = 700, italic = false) => ({ label, family, weight, italic });

export const NAME_FONTS = {
    default: F('gg sans', '"gg sans", BountyDiscord, BountySans, "Noto Sans", Arial, sans-serif'),
    tempo: F('Tempo', 'BountySans, "Noto Sans", sans-serif', 500, true),
    sakura: F('Sakura', 'QYujiSyuku, QJapanese, BountySerif, serif', 400),
    jellybean: F('Jellybean', 'QHachiMaru, QJapanese, BountyComic, sans-serif', 400),
    modern: F('Modern', 'BountySans, "Noto Sans", sans-serif', 600),
    medieval: F('Medieval', 'BountyPapyrus, Almendra, fantasy', 700),
    '8bit': F('8Bit', 'BountyPixel, "Press Start 2P", monospace', 700),
    vampyre: F('Vampyre', 'QZenOldMincho, BountyPapyrus, BountySerif, serif', 700),
    'monkey-bars': F('Monkey Bars', 'BountyComic, "Comic Neue", sans-serif', 700),
    mainframe: F('Mainframe', 'QInconsolata, BountyMono, monospace', 700),
    headbang: F('Headbang', 'BountyImpact, Anton, Impact, sans-serif', 400),
    journal: F('Journal', 'BountySerif, "Liberation Serif", serif', 400, true),
};
export const NAME_FONT_CHOICES = Object.entries(NAME_FONTS).map(([value, f]) => ({ name: f.label + (value === 'default' ? ' (default)' : ''), value }));

export const NAME_EFFECTS = {
    solid: 'Solid', gradient: 'Gradient', neon: 'Neon', toon: 'Toon', pop: 'Pop', gummy: 'Gummy', prism: 'Prism',
};
export const NAME_EFFECT_CHOICES = Object.entries(NAME_EFFECTS).map(([value, name]) => ({ name, value }));
const PRISM = ['#ff5f6d', '#ffc371', '#7bed9f', '#70a1ff', '#c56cf0'];

/* ------------------------------------------------------------ colour specs */

const oneColour = (t) => {
    return hexColour(String(t).replace(/^0x/i, ''));
};

/**
 * "#a #b @45" → { colours: ['#aaaaaa', '#bbbbbb'], angle: 45 }, or null when empty. Throws a plain Error
 * (message is shown to the person) when something is not a colour.
 */
export function parseColourSpec(raw, max = 5) {
    const text = String(raw ?? '').trim();
    if (!text || /^(none|default|off)$/i.test(text))
        return null;
    let angle = null;
    const at = text.match(/@\s*(-?\d{1,3})\s*(?:deg)?\s*$/i);
    const body = at ? text.slice(0, at.index) : text;
    if (at)
        angle = Number(at[1]);
    const colours = [];
    for (const part of body.split(/[\s,>]+/).filter(Boolean)) {
        const c = oneColour(part);
        if (!c)
            throw new Error(`"${part}" is not a hex colour. Use something like #5865F2, or two or more: #ff0080 #7928ca.`);
        colours.push(c);
    }
    if (!colours.length)
        return null;
    return { colours: colours.slice(0, max), angle };
}

/** The `{font, effect, colours}` a renderer wants, from the raw option values (or null for the default look). */
export function nameStyleOf({ font, effect, colour } = {}) {
    const spec = colour ? parseColourSpec(colour, 5) : null;
    const f = NAME_FONTS[font] ? font : 'default';
    let e = NAME_EFFECTS[effect] ? effect : null;
    const colours = spec?.colours ?? [];
    if (!e)
        e = colours.length >= 5 ? 'prism' : colours.length >= 2 ? 'gradient' : 'solid';
    if (f === 'default' && e === 'solid' && !colours.length)
        return null;
    return { font: f, effect: e, colours };
}

/** CSS-style linear gradient across a box. `angle` in CSS degrees (90 = left to right). */
export function linearGradient(ctx, colours, x, y, w, h, angle = 90) {
    const rad = (angle * Math.PI) / 180;
    const dx = Math.sin(rad);
    const dy = -Math.cos(rad);
    const len = Math.abs(w * dx) + Math.abs(h * dy) || 1;
    const cx = x + w / 2;
    const cy = y + h / 2;
    const g = ctx.createLinearGradient(cx - (dx * len) / 2, cy - (dy * len) / 2, cx + (dx * len) / 2, cy + (dy * len) / 2);
    const list = colours.length === 1 ? [colours[0], colours[0]] : colours;
    list.forEach((c, i) => g.addColorStop(list.length === 1 ? 0 : i / (list.length - 1), c));
    return g;
}

/** Fills a rectangle with a colour spec (solid or gradient). */
export function fillSpec(ctx, spec, x, y, w, h, fallback = '#5865f2') {
    ctx.fillStyle = spec?.colours?.length ? linearGradient(ctx, spec.colours, x, y, w, h, spec.angle ?? 135) : fallback;
    ctx.fillRect(x, y, w, h);
}

/* --------------------------------------------------------------- the name */

const shade = (hex, amount) => {
    const n = parseInt(hex.slice(1), 16);
    const mix = (v) => Math.max(0, Math.min(255, Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount)));
    return `rgb(${mix(n >> 16)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
};

/** Font string for a name in this style (default style when `style` is null). */
export function nameFont(style, size, { family = null, weight = 700 } = {}) {
    // A style may carry its own typeface (`face`), as the real profiles on `,userinfo` do.
    if (style?.face)
        return fontString(style.face.family, size, { weight: style.face.weight ?? 700, italic: Boolean(style.face.italic) });
    const f = NAME_FONTS[style?.font ?? 'default'];
    if (!style || style.font === 'default')
        return fontString(family ?? f.family, size, { weight });
    return fontString(f.family, size, { weight: f.weight, italic: f.italic });
}

/**
 * Draws `text` with its style at (x, baseline) and returns the width. `fallback` is the colour used when the
 * style has none (a role colour, or the theme's name colour). `family`/`weight` apply to the default font only,
 * so a name drawn in Comic Sans for fake-message keeps its look when no style is set.
 */
export function drawStyledName(ctx, text, x, baseline, { size, style = null, fallback = '#f2f3f5', family = null, weight = 700 }) {
    const font = nameFont(style, size, { family, weight });
    const w = measure(font, text);
    ctx.save();
    ctx.font = font;
    ctx.textBaseline = 'alphabetic';
    const colours = style?.colours?.length ? style.colours : [fallback];
    const main = colours[0];
    const effect = style?.effect ?? 'solid';
    const top = baseline - size;
    if (effect === 'gradient' || effect === 'prism') {
        let list = colours;
        if (effect === 'prism' && list.length < 5)
            list = list.length > 1 ? list : PRISM;
        if (effect === 'gradient' && list.length === 1)
            list = [list[0], shade(list[0], 0.55)];
        ctx.fillStyle = linearGradient(ctx, list, x, top, Math.max(w, 1), size, 90);
        ctx.fillText(text, x, baseline);
    }
    else if (effect === 'neon') {
        ctx.shadowColor = main;
        ctx.fillStyle = main;
        for (const blur of [14, 8, 3]) {
            ctx.shadowBlur = blur;
            ctx.fillText(text, x, baseline);
        }
        ctx.shadowBlur = 0;
        ctx.fillStyle = shade(main, 0.75);
        ctx.fillText(text, x, baseline);
    }
    else if (effect === 'toon') {
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(3, size * 0.2);
        ctx.strokeStyle = shade(main, -0.7);
        ctx.strokeText(text, x, baseline);
        ctx.fillStyle = main;
        ctx.fillText(text, x, baseline);
    }
    else if (effect === 'pop') {
        const off = Math.max(1.5, size * 0.09);
        ctx.fillStyle = shade(main, -0.55);
        for (let i = off; i > 0; i -= 0.5)
            ctx.fillText(text, x + i, baseline + i);
        ctx.fillStyle = main;
        ctx.fillText(text, x, baseline);
    }
    else if (effect === 'gummy') {
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(2.5, size * 0.16);
        ctx.strokeStyle = shade(main, 0.35);
        ctx.strokeText(text, x, baseline);
        const g = ctx.createLinearGradient(0, top, 0, baseline + size * 0.2);
        g.addColorStop(0, shade(main, 0.3));
        g.addColorStop(0.55, main);
        g.addColorStop(1, shade(main, -0.25));
        ctx.fillStyle = g;
        ctx.fillText(text, x, baseline);
    }
    else {
        ctx.fillStyle = main;
        ctx.fillText(text, x, baseline);
    }
    ctx.restore();
    return w;
}
