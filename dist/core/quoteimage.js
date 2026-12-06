/**
 * The quote card (canvas), used by `/quote` and by the live preview in `/quote config`.
 *
 * The person's avatar fills the left of the card and melts into a coloured panel
 * on the right, where the quote sits centred with the name and handle under it.
 * Everything about the look comes from one small config object, which is what a
 * saved preset holds:
 *
 *   { scene, font, size, primary, secondary, effects }
 *
 * Every card keeps the corner watermark (the bot's logo), like every generated image.
 *
 * renderQuoteImage({ text, name, handle, avatar, config }) → PNG Buffer
 */
import {
    canvasLib, clamp, drawCoverImage, drawRich, fontString, hexColour, layoutRich, measure,
    newCanvas, parseBlocks, preloadEmoji, roundRectPath, stripMarkdown, themeOf, toPng,
} from './canvaskit.js';

const W = 640;
const H = 336;

/** The panel looks. `emoji` is the swatch shown in the menu. */
export const SCENES = {
    'black-soft': { label: 'Black (Soft)', hint: 'Black panel · soft blend', panel: '#000000', text: '#ffffff', sub: '#c9cbd1', emoji: '⚫', light: false },
    white: { label: 'White', hint: 'Pure white panel', panel: '#ffffff', text: '#111214', sub: '#5c5f66', emoji: '⚪', light: true },
    rose: { label: 'Rose', hint: 'Rose-black panel', panel: '#14070c', text: '#ffe3ec', sub: '#e8a9bd', emoji: '🩷', light: false },
    silver: { label: 'Silver', hint: 'Cool dark panel', panel: '#0b1118', text: '#e8f0fb', sub: '#a7b6c9', emoji: '🩵', light: false },
    warm: { label: 'Warm', hint: 'Warm dark panel', panel: '#180e07', text: '#ffeede', sub: '#d6ad8a', emoji: '🟠', light: false },
    muted: { label: 'Muted', hint: 'Muted charcoal panel', panel: '#1c1c1e', text: '#efefe9', sub: '#a9a9a1', emoji: '🩶', light: false },
    haze: { label: 'Haze', hint: 'Purple-black panel', panel: '#110a1d', text: '#f1e8ff', sub: '#b9a2dc', emoji: '🟣', light: false },
    gold: { label: 'Gold', hint: 'Warm amber panel', panel: '#1a1204', text: '#ffefbf', sub: '#d8b866', emoji: '🟡', light: false },
};

/**
 * The font menu. Each family is tried in order, so a missing glyph (kana, kanji) falls
 * through to the bundled Japanese face. `bold` says whether the font has a bold weight.
 */
const JP = 'QJapanese, BountySans, sans-serif';
export const QUOTE_FONTS = {
    'mplus-rounded': { label: 'M PLUS Rounded 1c', family: `QMPlusRounded, ${JP}`, bold: true },
    'dela-gothic': { label: 'Dela Gothic One', family: `QDelaGothic, ${JP}`, bold: false },
    papyrus: { label: 'Papyrus', family: `Papyrus, BountyPapyrus, ${JP}`, bold: true },
    dotgothic16: { label: 'DotGothic16', family: `QDotGothic, ${JP}`, bold: false },
    'hachi-maru-pop': { label: 'Hachi Maru Pop', family: `QHachiMaru, ${JP}`, bold: false },
    'rampart-one': { label: 'Rampart One', family: `QRampart, ${JP}`, bold: false },
    'reggae-one': { label: 'Reggae One', family: `QReggae, ${JP}`, bold: false },
    'rocknroll-one': { label: 'RocknRoll One', family: `QRocknRoll, ${JP}`, bold: false },
    'zen-old-mincho': { label: 'Zen Old Mincho', family: `QZenOldMincho, ${JP}`, bold: true },
    'yuji-syuku': { label: 'Yuji Syuku', family: `QYujiSyuku, ${JP}`, bold: false },
    'yusei-magic': { label: 'Yusei Magic', family: `QYuseiMagic, ${JP}`, bold: false },
    inconsolata: { label: 'Inconsolata', family: `QInconsolata, ${JP}`, bold: true },
    inter: { label: 'Inter', family: `BountySans, ${JP}`, bold: true },
    'comic-sans': { label: 'Comic Sans', family: `"Comic Sans MS", BountyComic, ${JP}`, bold: true },
    impact: { label: 'Impact', family: `Impact, BountyImpact, ${JP}`, bold: false },
    'times-new-roman': { label: 'Times New Roman', family: `"Times New Roman", BountySerif, ${JP}`, bold: true },
};

/** Base text size in card pixels. The text still shrinks to fit, so this is the biggest it gets. */
export const SIZES = { small: 16, medium: 21, large: 27 };
export const CUSTOM_SIZE = { min: 12, max: 72 };

/** Effects the "Image Effects" menu offers (the avatar ones change only the picture). */
export const EFFECTS = {
    flip: { label: 'Flip Image', hint: 'Mirror the avatar horizontally', emoji: 'flip' },
    grayscale: { label: 'Grayscale', hint: 'Convert the avatar to black & white', emoji: 'contrast' },
    blur: { label: 'Blur', hint: 'Soft blur on the avatar', emoji: 'droplet' },
    brightness: { label: 'Brightness Boost', hint: 'Brighten the avatar', emoji: 'sun' },
    pixelate: { label: 'Pixelate', hint: 'Pixelate the avatar', emoji: 'pixels' },
    curved: { label: 'Curved Blend', hint: 'Use a wavy edge between avatar and panel', emoji: 'water' },
    lyric: { label: 'Lyric Style', hint: 'Left-aligned lyric quote layout', emoji: 'music2' },
    plain: { label: 'No Markdown', hint: 'Show the text exactly as written', emoji: 'font' },
    hide_name: { label: 'Hide Display Name', hint: 'Leave the name off the card', emoji: 'eyeslash' },
    hide_handle: { label: 'Hide Username', hint: 'Leave the @username off the card', emoji: 'incognito' },
};

export const DEFAULT_CONFIG = Object.freeze({ scene: 'black-soft', font: 'mplus-rounded', size: 'large', primary: null, secondary: null, effects: [] });

/** Anything stored or typed → a config the renderer can trust. */
export function normalizeConfig(raw) {
    const c = raw && typeof raw === 'object' ? raw : {};
    const size = typeof c.size === 'number' ? clamp(Math.round(c.size), CUSTOM_SIZE.min, CUSTOM_SIZE.max) : (c.size in SIZES ? c.size : DEFAULT_CONFIG.size);
    return {
        scene: c.scene in SCENES ? c.scene : DEFAULT_CONFIG.scene,
        font: c.font in QUOTE_FONTS ? c.font : DEFAULT_CONFIG.font,
        size,
        primary: hexColour(c.primary) ?? null,
        secondary: hexColour(c.secondary) ?? null,
        effects: [...new Set(Array.isArray(c.effects) ? c.effects.filter((e) => e in EFFECTS) : [])],
    };
}

/** Two readable colours that go together, for "Randomise colors". */
export function randomColours(scene = 'black-soft') {
    const hue = Math.floor(Math.random() * 360);
    const light = SCENES[scene]?.light;
    const hsl = (h, s, l) => {
        const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
        const f = (n) => {
            const k = (n + h / 30) % 12;
            return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
        };
        return `#${f(0)}${f(8)}${f(4)}`;
    };
    return light
        ? { primary: hsl(hue, 70, 28), secondary: hsl((hue + 30) % 360, 45, 38) }
        : { primary: hsl(hue, 85, 80), secondary: hsl((hue + 30) % 360, 55, 68) };
}

/* ----------------------------------------------------------------- drawing */

const rgba = (hex, a) => {
    const n = Number.parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/** Centres every line of a laid-out block inside `width` (layoutRich only knows how to left-align). */
function centreLines(layout, width) {
    const lines = new Map();
    for (const it of layout.items) {
        if (it.kind === 'box')
            continue;
        const line = lines.get(it.top) ?? { min: Infinity, max: -Infinity, items: [] };
        line.min = Math.min(line.min, it.x);
        line.max = Math.max(line.max, it.x + (it.w ?? 0));
        line.items.push(it);
        lines.set(it.top, line);
    }
    for (const line of lines.values()) {
        const shift = (width - (line.max - line.min)) / 2 - line.min;
        for (const it of line.items)
            it.x += shift;
    }
}

/**
 * The picture fades to nothing towards the right on its own layer (a smoothstep ramp in many stops, so there is
 * no band or edge), and only then goes on the card: the panel colour shows through, and the picture never ends
 * in a hard line however light or dark it is.
 */
async function drawAvatar(target, avatar, width, effects, seed) {
    const { createCanvas } = await canvasLib();
    const S = 2;
    const layer = createCanvas(Math.ceil(width * S), Math.ceil(H * S));
    const ctx = layer.getContext('2d');
    ctx.scale(S, S);
    await paintAvatar(ctx, avatar, width, effects, seed);
    ctx.globalCompositeOperation = 'destination-in';
    const fade = ctx.createLinearGradient(width * 0.42, 0, width, 0);
    for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        const eased = t * t * (3 - 2 * t);
        fade.addColorStop(t, `rgba(0,0,0,${(1 - eased).toFixed(4)})`);
    }
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, width, H);
    target.drawImage(layer, 0, 0, width, H);
}

async function paintAvatar(ctx, avatar, width, effects, seed) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, H);
    ctx.clip();
    if (!avatar) {
        // No picture to show: a plain gradient from the name, so the card still has a left side.
        let h = 11;
        for (const ch of seed)
            h = (h * 31 + ch.charCodeAt(0)) % 360;
        const g = ctx.createLinearGradient(0, 0, width, H);
        g.addColorStop(0, `hsl(${h} 60% 45%)`);
        g.addColorStop(1, `hsl(${(h + 50) % 360} 60% 30%)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, H);
        ctx.restore();
        return;
    }
    if (effects.has('flip')) {
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
    }
    const filters = [];
    if (effects.has('grayscale'))
        filters.push('grayscale(1)');
    if (effects.has('blur'))
        filters.push('blur(5px)');
    if (effects.has('brightness'))
        filters.push('brightness(1.35)');
    if (filters.length)
        ctx.filter = filters.join(' ');
    if (effects.has('pixelate')) {
        const { createCanvas } = await canvasLib();
        const tiny = createCanvas(Math.round((width / H) * 24), 24);
        drawCoverImage(tiny.getContext('2d'), avatar, 0, 0, tiny.width, tiny.height, 0);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tiny, 0, 0, width, H);
    }
    else {
        drawCoverImage(ctx, avatar, 0, 0, width, H, 0);
    }
    ctx.restore();
}

/** The avatar melting into the panel: a soft gradient, or a wavy edge for "Curved Blend". */
function drawBlend(ctx, scene, curved) {
    const panel = scene.panel;
    if (curved) {
        const edge = (y) => W * 0.5 + Math.sin((y / H) * Math.PI * 2.2) * W * 0.045;
        const g = ctx.createLinearGradient(W * 0.36, 0, W * 0.5, 0);
        g.addColorStop(0, rgba(panel, 0));
        g.addColorStop(1, rgba(panel, 0.55));
        ctx.fillStyle = g;
        ctx.fillRect(W * 0.36, 0, W * 0.3, H);
        ctx.fillStyle = panel;
        ctx.beginPath();
        ctx.moveTo(W, 0);
        for (let y = 0; y <= H; y += 3)
            ctx.lineTo(edge(y), y);
        ctx.lineTo(W, H);
        ctx.closePath();
        ctx.fill();
        return;
    }
    // The picture already fades out by itself (drawAvatar); this only darkens its right half a little more so the
    // quote stays easy to read, on the same smooth curve.
    const g = ctx.createLinearGradient(W * 0.2, 0, W * 0.62, 0);
    for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        g.addColorStop(t, rgba(panel, (t * t * (3 - 2 * t) * 0.85).toFixed(4)));
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W * 0.62, H);
}

export async function renderQuoteImage({ text, name, handle, avatar = null, config }) {
    await canvasLib();
    const cfg = normalizeConfig(config);
    const scene = SCENES[cfg.scene];
    const font = QUOTE_FONTS[cfg.font];
    const effects = new Set(cfg.effects);
    const lyric = effects.has('lyric');
    const theme = themeOf(scene.light ? 'light' : 'dark');
    const primary = cfg.primary ?? scene.text;
    const secondary = cfg.secondary ?? scene.sub;

    const { canvas, ctx } = await newCanvas(W, H, 2);
    roundRectPath(ctx, 0, 0, W, H, 16);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = scene.panel;
    ctx.fillRect(0, 0, W, H);
    await drawAvatar(ctx, avatar, Math.round(W * 0.62), effects, `${name}${handle}`);
    drawBlend(ctx, scene, effects.has('curved'));

    /* ------------------------------------------------------------ the text */
    const textX = lyric ? W * 0.47 : W * 0.5;
    const textW = lyric ? W * 0.47 : W * 0.43;
    const showName = !effects.has('hide_name') && name;
    const showHandle = !effects.has('hide_handle') && handle;
    const nameH = (showName ? 24 : 0) + (showHandle ? 20 : 0);
    const maxH = H - 64 - (nameH ? nameH + 14 : 0);
    const base = typeof cfg.size === 'number' ? cfg.size : SIZES[cfg.size];

    const source = String(text ?? '').trim();
    const blocks = parseBlocks(source, { markdown: !effects.has('plain') });
    await preloadEmoji(blocks);
    let size = base;
    let layout;
    for (;;) {
        layout = layoutRich(blocks, { width: textW, size, lineHeight: Math.round(size * 1.28), family: font.family, bold: font.bold, theme, color: primary });
        if (layout.height <= maxH || size <= 11)
            break;
        size -= 1;
    }
    if (!lyric)
        centreLines(layout, textW);
    const total = layout.height + (nameH ? nameH + 14 : 0);
    let y = Math.max(28, (H - total) / 2);
    drawRich(ctx, layout, textX, y);
    y += layout.height + 14;

    ctx.textAlign = lyric ? 'left' : 'center';
    ctx.textBaseline = 'alphabetic';
    const cx = lyric ? textX : textX + textW / 2;
    if (showName) {
        const nameFont = fontString(font.family, 17, { italic: !lyric, weight: font.bold ? 600 : 400 });
        ctx.font = nameFont;
        ctx.fillStyle = secondary;
        const shown = `${lyric ? '' : '- '}${name}`;
        let label = shown;
        while (label.length > 4 && measure(nameFont, label) > textW)
            label = `${label.slice(0, -2)}…`;
        ctx.fillText(label, cx, y + 16);
        y += 24;
    }
    if (showHandle) {
        ctx.font = fontString(font.family, 13, {});
        ctx.fillStyle = secondary;
        ctx.globalAlpha = 0.75;
        ctx.fillText(`@${handle}`, cx, y + 14);
        ctx.globalAlpha = 1;
    }
    ctx.textAlign = 'left';
    ctx.restore();

    return toPng(canvas);
}

/** Plain text for places that cannot show markdown or mentions (the card's alt text, logs). */
export const plainText = (text) => stripMarkdown(String(text ?? '')).replace(/\s+/g, ' ').trim();
