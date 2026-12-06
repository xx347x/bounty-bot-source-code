/**
 * Shared toolkit for the image generators (`/generate fake-message`, `convo`,
 * `fake-profile`): the canvas library, fonts, safe image downloads, emoji, and a
 * small Discord-markdown text layout engine.
 *
 * The canvas library is `@napi-rs/canvas`. It ships prebuilt binaries (no system
 * packages, no compiler) and is loaded lazily on first use, so a host that has not
 * installed it yet still boots; only the image commands say what is missing:
 *
 *     npm install @napi-rs/canvas
 *
 * Fonts live in `assets/fonts/` (see the README there) and are registered once.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BountyError } from './errors.js';
import { logger } from './logger.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(here, '..', '..', 'assets');

export class RenderUnavailableError extends BountyError {
    tone = 'danger';
    heading = 'Image generator unavailable';
}

/* ------------------------------------------------------------ the library */

let lib = null;
let libFailure = null;
let measureCtx = null;

const CANVAS_VERSION = '1.1.0';
let installing = null;
/**
 * The image commands draw with @napi-rs/canvas, which the host's package
 * lock does not list. Changing the lock would make the launcher reinstall
 * everything, and a failed install there keeps bounty from starting at all.
 * So bounty adds this one package itself, in the background, the first time
 * it is missing (`--no-save`: the lock is untouched). If that fails, only the
 * image commands stay off. CANVAS_AUTO_INSTALL=off turns this off.
 */
function installCanvas() {
    if (process.env.CANVAS_AUTO_INSTALL === 'off')
        return Promise.resolve(false);
    installing ??= new Promise((resolve) => {
        const npmCli = path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
        const args = ['install', `@napi-rs/canvas@${CANVAS_VERSION}`, '--no-save', '--omit=dev', '--no-audit', '--no-fund'];
        const cwd = path.join(here, '..', '..');
        const child = existsSync(npmCli)
            ? spawn(process.execPath, [npmCli, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
            : spawn('npm', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: true });
        let output = '';
        const keep = (chunk) => { output = (output + chunk).slice(-2000); };
        child.stdout.on('data', keep);
        child.stderr.on('data', keep);
        const timer = setTimeout(() => child.kill(), 5 * 60_000);
        logger.info({ version: CANVAS_VERSION }, 'installing @napi-rs/canvas for the image commands (about a minute)');
        child.on('error', (err) => { output += String(err?.message ?? err); });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0)
                logger.info('@napi-rs/canvas installed; image commands are on');
            else
                logger.error({ code, output: output.trim().split('\n').slice(-8).join('\n') }, '@napi-rs/canvas install failed; image commands stay off');
            resolve(code === 0);
        });
    });
    return installing;
}
/** `@napi-rs/canvas`, with the bundled fonts registered. Throws a friendly error if it is not installed. */
export async function canvasLib() {
    if (lib)
        return lib;
    if (libFailure)
        throw libFailure;
    try {
        lib = await import('@napi-rs/canvas');
    }
    catch (err) {
        if (err?.code !== 'ERR_MODULE_NOT_FOUND' || process.env.CANVAS_AUTO_INSTALL === 'off') {
            logger.error({ err }, '@napi-rs/canvas could not be loaded — image generators are disabled');
            libFailure = new RenderUnavailableError('The image generator is not installed on this host yet.', 'The bot owner needs to run `npm install @napi-rs/canvas` and restart.');
            throw libFailure;
        }
        // Missing, not broken: install it once in the background, and try again when that finishes.
        if (!installing) {
            void installCanvas().then((ok) => {
                if (!ok)
                    libFailure = new RenderUnavailableError('The image generator could not be installed on this host.', 'The bot owner can run `npm install @napi-rs/canvas` in the rival folder and restart.');
            });
        }
        throw new RenderUnavailableError('The image generator is being set up. Try again in a minute.');
    }
    registerFonts(lib.GlobalFonts);
    measureCtx = lib.createCanvas(8, 8).getContext('2d');
    return lib;
}

/** The canvas library's Path2D class (only valid once `canvasLib()` has resolved, i.e. while rendering). */
export const path2D = () => lib.Path2D;

/** [alias, file] pairs. Several files under one alias become one family with weights/italics. */
const FONT_FILES = [
    ['BountySans', 'Inter-Regular.otf'], ['BountySans', 'Inter-Medium.otf'], ['BountySans', 'Inter-SemiBold.otf'],
    ['BountySans', 'Inter-Bold.otf'], ['BountySans', 'Inter-Italic.otf'], ['BountySans', 'Inter-BoldItalic.otf'],
    ['BountySerif', 'LiberationSerif-Regular.ttf'], ['BountySerif', 'LiberationSerif-Bold.ttf'],
    ['BountySerif', 'LiberationSerif-Italic.ttf'], ['BountySerif', 'LiberationSerif-BoldItalic.ttf'],
    ['BountyMono', 'LiberationMono-Regular.ttf'], ['BountyMono', 'LiberationMono-Bold.ttf'],
    ['BountyComic', 'ComicRelief-Regular.ttf'], ['BountyComic', 'ComicRelief-Bold.ttf'],
    ['BountyImpact', 'Anton-Regular.ttf'],
    ['BountyPapyrus', 'Almendra-Regular.ttf'], ['BountyPapyrus', 'Almendra-Bold.ttf'],
    // The /quote config font menu (see assets/fonts/README.md). Japanese glyphs fall back to QJapanese.
    ['QMPlusRounded', 'quote/MPlusRounded1c-400.woff2'], ['QMPlusRounded', 'quote/MPlusRounded1c-700.woff2'],
    ['QJapanese', 'quote/MPlusRounded1c-japanese-400.woff2'],
    ['QDelaGothic', 'quote/DelaGothicOne-400.woff2'], ['QDotGothic', 'quote/DotGothic16-400.woff2'],
    ['QHachiMaru', 'quote/HachiMaruPop-400.woff2'], ['QRampart', 'quote/RampartOne-400.woff2'],
    ['QReggae', 'quote/ReggaeOne-400.woff2'], ['QRocknRoll', 'quote/RocknRollOne-400.woff2'],
    ['QZenOldMincho', 'quote/ZenOldMincho-400.woff2'], ['QZenOldMincho', 'quote/ZenOldMincho-700.woff2'],
    ['QYujiSyuku', 'quote/YujiSyuku-400.woff2'], ['QYuseiMagic', 'quote/YuseiMagic-400.woff2'],
    ['QInconsolata', 'quote/Inconsolata-400.woff2'], ['QInconsolata', 'quote/Inconsolata-700.woff2'],
    // The typefaces behind Discord's display-name styles that are open (OFL 1.1), for the name on `,userinfo`
    // (core/usercard.js). Compagnon, Neo Castel, Ribes and Sinistre are not bundled and use look-alikes.
    ['NBangers', 'name/Bangers-400.woff2'], ['NBioRhyme', 'name/BioRhyme-700.woff2'], ['NCherryBomb', 'name/CherryBombOne-400.woff2'],
    ['NChicle', 'name/Chicle-400.woff2'], ['NMuseoModerno', 'name/MuseoModerno-700.woff2'],
    // The pixel lettering on `/generate imposter` (Pixelify Sans, OFL 1.1).
    ['BountyPixel', 'PixelifySans-Bold.woff2'],
    // The stats cards (modules/stats/commands/statcard.js): Noto Sans Bold for headings, DejaVu Sans for the rest.
    ['StatBold', 'stat/NotoSans-Bold.woff2'], ['StatItalic', 'stat/NotoSans-Italic.woff2'],
    ['StatSans', 'stat/DejaVuSans.ttf'], ['StatSans', 'stat/DejaVuSans-Oblique.ttf'],
    // Poppins (OFL 1.1), rival.cx's lettering since 2026-11-27, for the stats boards (modules/stats/boards.js).
    ['BountyPoppins', 'poppins/poppins-latin-400-normal.woff2'], ['BountyPoppins', 'poppins/poppins-latin-500-normal.woff2'],
    ['BountyPoppins', 'poppins/poppins-latin-600-normal.woff2'], ['BountyPoppins', 'poppins/poppins-latin-700-normal.woff2'],
    // Figtree (OFL 1.1): the closest free match to Discord's own gg sans, which cannot be shipped. The fake Discord
    // generators draw with it (DISPLAY_FONTS.default, NAME_FONTS.default); hesis, 2026-11-28: "I need to copy discords font".
    ['BountyDiscord', 'discord/figtree-latin-400-normal.woff2'], ['BountyDiscord', 'discord/figtree-latin-500-normal.woff2'],
    ['BountyDiscord', 'discord/figtree-latin-600-normal.woff2'], ['BountyDiscord', 'discord/figtree-latin-700-normal.woff2'],
];

function registerFonts(GlobalFonts) {
    let ok = 0;
    for (const [alias, file] of FONT_FILES) {
        try {
            if (GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts', file), alias))
                ok += 1;
        }
        catch { /* a missing file only costs that weight */ }
    }
    if (ok < FONT_FILES.length)
        logger.warn({ registered: ok, expected: FONT_FILES.length }, 'some image-generator fonts could not be registered');
}

/**
 * The `display_font` choices. The real font is tried first (it is used if the host has it
 * installed); the bundled free look-alike follows, then a generic family.
 */
export const DISPLAY_FONTS = {
    default: { label: 'Default', family: '"gg sans", BountyDiscord, BountySans, "Noto Sans", Arial, sans-serif', bold: true },
    'comic-sans': { label: 'Comic Sans', family: '"Comic Sans MS", BountyComic, "Comic Neue", sans-serif', bold: true },
    impact: { label: 'Impact', family: 'Impact, BountyImpact, Anton, "Arial Narrow", sans-serif', bold: false },
    'times-new-roman': { label: 'Times New Roman', family: '"Times New Roman", BountySerif, "Liberation Serif", Tinos, serif', bold: true },
    papyrus: { label: 'Papyrus', family: 'Papyrus, BountyPapyrus, fantasy', bold: true },
};
export const MONO_FAMILY = 'Consolas, BountyMono, "Liberation Mono", "DejaVu Sans Mono", monospace';

/* --------------------------------------------------------------- palettes */

export const THEMES = {
    dark: {
        name: 'dark', bg: '#313338', text: '#dbdee1', header: '#f2f3f5', muted: '#949ba4', faint: '#80848e',
        link: '#00a8fc', mention: '#c9cdfb', mentionBg: 'rgba(88,101,242,0.3)',
        codeBg: '#2b2d31', codeBorder: '#1e1f22', quoteBar: '#4e5058', divider: '#3f4147',
        embedBg: '#2b2d31', embedBorder: '#1e1f22', replyText: '#b5bac1', replySpine: '#4e5058',
        reactionBg: '#2b2d31', reactionBorder: 'rgba(255,255,255,0.04)', reactionCount: '#b5bac1',
        spoilerHidden: '#1e1f22', spoilerShown: 'rgba(255,255,255,0.1)',
        highlight: 'rgba(250,166,26,0.1)', highlightBar: '#f0b232',
        tagBg: 'rgba(78,80,88,0.6)', tagText: '#dbdee1', appTag: '#5865f2',
        // profile
        card: '#111214', panel: '#1e1f22', panelText: '#dbdee1', button: '#4e5058', online: '#23a55a',
    },
    light: {
        name: 'light', bg: '#ffffff', text: '#313338', header: '#060607', muted: '#5c5e66', faint: '#747f8d',
        link: '#006ce7', mention: '#505cdc', mentionBg: 'rgba(88,101,242,0.15)',
        codeBg: '#f2f3f5', codeBorder: '#e3e5e8', quoteBar: '#c4c9ce', divider: '#e3e5e8',
        embedBg: '#f2f3f5', embedBorder: '#e3e5e8', replyText: '#4e5058', replySpine: '#c7c8ce',
        reactionBg: '#f2f3f5', reactionBorder: 'rgba(0,0,0,0.04)', reactionCount: '#4e5058',
        spoilerHidden: '#b5bac1', spoilerShown: 'rgba(6,6,7,0.08)',
        highlight: 'rgba(250,166,26,0.1)', highlightBar: '#f0b232',
        tagBg: 'rgba(116,127,141,0.2)', tagText: '#313338', appTag: '#5865f2',
        card: '#ffffff', panel: '#f2f3f5', panelText: '#313338', button: '#e3e5e8', online: '#23a55a',
    },
};
// Older prefix flags (`--theme ash`, `--theme onyx`) still work.
THEMES.ash = { ...THEMES.dark, name: 'ash', bg: '#2b2d31', embedBg: '#1e1f22', embedBorder: '#111214' };
THEMES.onyx = { ...THEMES.dark, name: 'onyx', bg: '#1e1f22', embedBg: '#111214', embedBorder: '#000000', codeBg: '#111214' };
THEMES.amoled = { ...THEMES.dark, name: 'amoled', bg: '#000000', card: '#000000', panel: '#0c0c0e', embedBg: '#0c0c0e', codeBg: '#0c0c0e' };

export const themeOf = (name) => THEMES[String(name ?? 'dark').toLowerCase()] ?? THEMES.dark;

/* --------------------------------------------------------- small helpers */

export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** #rgb / #rrggbb / rrggbb → '#rrggbb', or the fallback. */
export function hexColour(input, fallback = null) {
    if (typeof input !== 'string')
        return fallback;
    let h = input.trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(h))
        h = h.split('').map((c) => c + c).join('');
    return /^[0-9a-f]{6}$/i.test(h) ? `#${h.toLowerCase()}` : fallback;
}

/** "1234" → "1.2K", as Discord shortens reaction counts. */
export function shortCount(n) {
    if (n < 1000)
        return String(n);
    if (n < 10_000)
        return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return `${Math.round(n / 1000)}K`;
}

export function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.arcTo(x + w, y, x + w, y + rad, rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
    ctx.lineTo(x + rad, y + h);
    ctx.arcTo(x, y + h, x, y + h - rad, rad);
    ctx.lineTo(x, y + rad);
    ctx.arcTo(x, y, x + rad, y, rad);
    ctx.closePath();
}

export function fillRound(ctx, x, y, w, h, r, fill, stroke = null) {
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        ctx.stroke();
    }
}

/** Draws an image as a circle (avatars, server icons). A missing image becomes a coloured disc. */
export function drawCircleImage(ctx, img, x, y, size, fallback = '#4e5058', letter = '') {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (img) {
        ctx.drawImage(img, x, y, size, size);
    }
    else {
        ctx.fillStyle = fallback;
        ctx.fillRect(x, y, size, size);
        if (letter) {
            ctx.fillStyle = '#ffffff';
            ctx.font = `600 ${Math.round(size * 0.45)}px BountySans, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(letter.slice(0, 1).toUpperCase(), x + size / 2, y + size / 2 + 1);
        }
    }
    ctx.restore();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
}

/** Draws an image into a rounded rectangle, covering it (like CSS object-fit: cover). */
export function drawCoverImage(ctx, img, x, y, w, h, radius = 0) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, radius);
    ctx.clip();
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    ctx.restore();
}

/** Scales (width, height) down to fit inside (maxW, maxH), never up. */
export function fitWithin(width, height, maxW, maxH) {
    const s = Math.min(1, maxW / width, maxH / height);
    return { w: Math.max(1, Math.round(width * s)), h: Math.max(1, Math.round(height * s)) };
}

/* ----------------------------------------------------- safe image download */

const TRUSTED_HOSTS = /(^|\.)(discordapp\.com|discordapp\.net|discord\.com|jsdelivr\.net|githubusercontent\.com)$/i;

function privateAddress(address) {
    if (net.isIPv4(address)) {
        const [a, b] = address.split('.').map(Number);
        return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
            || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
    }
    const v = address.toLowerCase();
    if (v.startsWith('::ffff:'))
        return privateAddress(v.slice(7));
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8')
        || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb');
}

/** Throws unless `url` is an https address that does not lead into the host's own network. */
export async function assertPublicUrl(url) {
    const u = new URL(url);
    if (u.protocol !== 'https:')
        throw new Error('only https images are allowed');
    if (TRUSTED_HOSTS.test(u.hostname))
        return u;
    if (net.isIP(u.hostname) || /^localhost$|\.(local|internal|lan|home|localdomain)$/i.test(u.hostname))
        throw new Error('that address is not allowed');
    const found = await dns.lookup(u.hostname, { all: true });
    if (!found.length || found.some((f) => privateAddress(f.address)))
        throw new Error('that address is not allowed');
    return u;
}

async function readLimited(response, max) {
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > max)
        throw new Error('file is too large');
    const reader = response.body?.getReader();
    if (!reader)
        return Buffer.from(await response.arrayBuffer());
    const chunks = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done)
            break;
        size += value.length;
        if (size > max) {
            await reader.cancel().catch(() => undefined);
            throw new Error('file is too large');
        }
        chunks.push(value);
    }
    return Buffer.concat(chunks);
}

/** Downloads a public image, following at most two redirects and refusing private addresses. */
export async function fetchBuffer(url, { max = 8 * 1024 * 1024, timeout = 8000 } = {}) {
    let current = url;
    for (let hop = 0; hop < 3; hop++) {
        await assertPublicUrl(current);
        const response = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(timeout), headers: { 'user-agent': 'bounty-image-generator' } });
        if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
            current = new URL(response.headers.get('location'), current).href;
            continue;
        }
        if (!response.ok)
            throw new Error(`HTTP ${response.status}`);
        return readLimited(response, max);
    }
    throw new Error('too many redirects');
}

const imageCache = new Map();
const IMAGE_CACHE_MAX = 400;

/** An Image from a URL or Buffer, or null on any failure (a bad avatar must never fail a render). */
export async function loadImage(source, { cache = true, max } = {}) {
    if (!source)
        return null;
    const { loadImage: load } = await canvasLib();
    if (Buffer.isBuffer(source))
        return load(source).catch(() => null);
    if (cache && imageCache.has(source))
        return imageCache.get(source);
    const pending = fetchBuffer(source, { max })
        .then((buf) => load(buf))
        .catch((err) => {
            logger.debug({ err: String(err?.message ?? err), url: String(source).slice(0, 120) }, 'image load failed');
            return null;
        });
    if (cache) {
        imageCache.set(source, pending);
        if (imageCache.size > IMAGE_CACHE_MAX)
            imageCache.delete(imageCache.keys().next().value);
        // Do not keep failures: the next render should try again.
        pending.then((img) => { if (!img)
            imageCache.delete(source); });
    }
    return pending;
}

let markPromise = null;
/** The bot's logo (assets/logo.png, a circular crop), or the old white mark if that file is missing. */
export function loadWatermark() {
    markPromise ??= canvasLib().then(async ({ loadImage: load }) => {
        for (const file of ['logo.png', 'mark-white.png']) {
            try {
                return { img: await load(await readFile(path.join(ASSETS, file))), logo: file === 'logo.png' };
            }
            catch { /* try the next one */ }
        }
        return null;
    }).catch(() => null);
    return markPromise;
}

/** Watermarks are gone. Kept as a no-op so older imports still load. */
export async function drawWatermark(ctx, width, height, theme) {
    return;
    const mark = await loadWatermark();
    const light = theme.name === 'light';
    ctx.save();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '600 10px BountySans, sans-serif';
    const size = 20;
    const right = width - 10;
    const textRight = mark ? right - size - 6 : right;
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = light ? '#4e5058' : '#b5bac1';
    ctx.fillText('rival', textRight, height - 12);
    if (mark?.img) {
        const x = right - size;
        const y = height - size - 6;
        if (mark.logo) {
            ctx.globalAlpha = 0.9;
            ctx.drawImage(mark.img, x, y, size, size);
        }
        else {
            // The old mark is white; tint it dark on a light background.
            ctx.globalAlpha = light ? 0.35 : 0.3;
            if (light) {
                const tmp = (await canvasLib()).createCanvas(32, 32);
                const t = tmp.getContext('2d');
                t.drawImage(mark.img, 0, 0, 32, 32);
                t.globalCompositeOperation = 'source-in';
                t.fillStyle = '#313338';
                t.fillRect(0, 0, 32, 32);
                ctx.drawImage(tmp, x, y, 14, 14);
            }
            else {
                ctx.drawImage(mark.img, x, y, 14, 14);
            }
        }
    }
    ctx.restore();
}

/* ---------------------------------------------------------------- emoji */

/** Shortcode → emoji, for reactions written as `Skull:5 Fire:3` and `:skull:` in text. */
const EMOJI_NAMES = `skull=💀 skull_crossbones=☠️ fire=🔥 flame=🔥 heart=❤️ red_heart=❤️ orange_heart=🧡 yellow_heart=💛 green_heart=💚
blue_heart=💙 purple_heart=💜 black_heart=🖤 white_heart=🤍 broken_heart=💔 sparkling_heart=💖 joy=😂 rofl=🤣 sob=😭 cry=😢
smile=😄 grin=😁 grinning=😀 smiley=😃 laughing=😆 sweat_smile=😅 wink=😉 blush=😊 heart_eyes=😍 kissing_heart=😘 sunglasses=😎
cool=😎 thinking=🤔 face_palm=🤦 facepalm=🤦 shrug=🤷 eyes=👀 eye=👁️ pray=🙏 folded_hands=🙏 clap=👏 raised_hands=🙌 wave=👋
ok_hand=👌 point_up=☝️ point_right=👉 point_left=👈 muscle=💪 thumbsup=👍 thumbs_up=👍 plus_one=👍 +1=👍 thumbsdown=👎
thumbs_down=👎 -1=👎 fist=✊ handshake=🤝 100=💯 tada=🎉 party=🎉 confetti_ball=🎊 balloon=🎈 gift=🎁 trophy=🏆 medal=🏅
first_place=🥇 crown=👑 gem=💎 star=⭐ star2=🌟 sparkles=✨ zap=⚡ boom=💥 collision=💥 dizzy=💫 rocket=🚀 sunny=☀️ moon=🌙
rainbow=🌈 snowflake=❄️ cloud=☁️ umbrella=☔ ghost=👻 alien=👽 robot=🤖 poop=💩 clown=🤡 nerd=🤓 cowboy=🤠 devil=😈 angel=😇
smiling_imp=😈 rage=😡 angry=😠 pout=😡 triumph=😤 weary=😩 tired_face=😫 sleeping=😴 zzz=💤 yawning=🥱 pleading=🥺
pleading_face=🥺 hot_face=🥵 cold_face=🥶 sweat=😓 flushed=😳 scream=😱 fearful=😨 grimacing=😬 unamused=😒 roll_eyes=🙄
eyeroll=🙄 neutral_face=😐 expressionless=😑 smirk=😏 upside_down=🙃 melting=🫠 salute=🫡 zany=🤪 mind_blown=🤯 exploding_head=🤯
partying=🥳 sneeze=🤧 nauseated=🤢 vomit=🤮 money_mouth=🤑 lying=🤥 shushing=🤫 zipper_mouth=🤐 monocle=🧐 moyai=🗿 moai=🗿
bomb=💣 knife=🔪 gun=🔫 pill=💊 syringe=💉 coffin=⚰️ crystal_ball=🔮 dagger=🗡️ shield=🛡️ crossed_swords=⚔️ hammer=🔨
key=🔑 lock=🔒 bell=🔔 mute=🔇 loud_sound=🔊 mega=📣 speech_balloon=💬 thought_balloon=💭 anger=💢 hundred=💯 check=✅
white_check_mark=✅ heavy_check_mark=✔️ x=❌ cross=❌ negative_squared_cross_mark=❎ warning=⚠️ no_entry=⛔ stop=🛑 question=❓
exclamation=❗ bangbang=‼️ interrobang=⁉️ infinity=♾️ recycle=♻️ pizza=🍕 burger=🍔 fries=🍟 hotdog=🌭 taco=🌮 cake=🍰
cookie=🍪 donut=🍩 coffee=☕ tea=🍵 beer=🍺 beers=🍻 wine=🍷 cocktail=🍸 watermelon=🍉 apple=🍎 banana=🍌 peach=🍑
eggplant=🍆 cherries=🍒 strawberry=🍓 avocado=🥑 dog=🐶 cat=🐱 mouse=🐭 frog=🐸 monkey=🐵 see_no_evil=🙈 hear_no_evil=🙉
speak_no_evil=🙊 unicorn=🦄 bee=🐝 butterfly=🦋 snake=🐍 turtle=🐢 fish=🐟 whale=🐳 shark=🦈 octopus=🐙 crab=🦀 bat=🦇
wolf=🐺 fox=🦊 bear=🐻 panda=🐼 chicken=🐔 duck=🦆 owl=🦉 eagle=🦅 skeleton=💀 mask=😷 baby=👶 man=👨 woman=👩 100_percent=💯
music=🎵 notes=🎶 guitar=🎸 microphone=🎤 headphones=🎧 video_game=🎮 game=🎮 joystick=🕹️ dice=🎲 soccer=⚽ basketball=🏀
football=🏈 phone=📱 computer=💻 keyboard=⌨️ tv=📺 camera=📷 bulb=💡 battery=🔋 money=💰 moneybag=💰 dollar=💵 money_with_wings=💸
credit_card=💳 chart=📈 chart_up=📈 chart_down=📉 clipboard=📋 pencil=✏️ pen=🖊️ book=📖 books=📚 newspaper=📰 mag=🔍 link=🔗
pushpin=📌 paperclip=📎 scissors=✂️ wastebasket=🗑️ package=📦 mailbox=📫 email=📧 calendar=📅 clock=🕐 hourglass=⌛ alarm_clock=⏰
car=🚗 taxi=🚕 bus=🚌 airplane=✈️ ship=🚢 bike=🚲 house=🏠 earth=🌍 globe=🌍 map=🗺️ sunrise=🌅 volcano=🌋 tree=🌳 rose=🌹
sunflower=🌻 cactus=🌵 mushroom=🍄 leaf=🍃 clover=🍀 four_leaf_clover=🍀 bubbles=🫧 pensive=😔 disappointed=😞 worried=😟
confused=😕 slightly_smiling=🙂 relieved=😌 relaxed=☺️ yum=😋 stuck_out_tongue=😛 tongue=😛 kiss=💋 lips=👄 brain=🧠 tooth=🦷
bone=🦴 footprints=👣 ear=👂 nose=👃 leg=🦵 foot=🦶 hand=✋ raised_hand=✋ v=✌️ crossed_fingers=🤞 metal=🤘 call_me=🤙 pinching=🤏
palm_down=🫳 point_down=👇 middle_finger=🖕 writing_hand=✍️ nail_care=💅 selfie=🤳 bow=🙇 dancer=💃 man_dancing=🕺 running=🏃
walking=🚶 swimmer=🏊 lotus=🪷 hibiscus=🌺 hot_pepper=🌶️ chili=🌶️ egg=🥚 bacon=🥓 popcorn=🍿 ice_cream=🍨 candy=🍬 lollipop=🍭
chocolate=🍫 bread=🍞 cheese=🧀 salad=🥗 sushi=🍣 ramen=🍜 spaghetti=🍝 rice=🍚`;

const NAME_MAP = new Map();
for (const pair of EMOJI_NAMES.split(/\s+/)) {
    const i = pair.indexOf('=');
    if (i > 0)
        NAME_MAP.set(pair.slice(0, i).toLowerCase(), pair.slice(i + 1));
}
let SHORTCODES = null;
/**
 * Every Discord emoji shortcode (about 7,500: skin tones, flags, regional_indicator_a…),
 * from assets/emoji-shortcodes.json, read the first time it is needed.
 */
function shortcodes() {
    if (!SHORTCODES) {
        try {
            SHORTCODES = new Map(Object.entries(JSON.parse(readFileSync(path.join(ASSETS, 'emoji-shortcodes.json'), 'utf8'))));
        }
        catch {
            SHORTCODES = new Map();
        }
    }
    return SHORTCODES;
}
/** Emoji for a shortcode (`skull`, `:fire:`, `+1`, `thumbsup_tone2`, `flag_us`), or null. */
export function emojiFromName(name) {
    const raw = String(name).replace(/^:|:$/g, '').toLowerCase();
    const key = raw.replace(/[\s-]+/g, '_');
    return NAME_MAP.get(raw) ?? NAME_MAP.get(key) ?? shortcodes().get(raw) ?? shortcodes().get(key) ?? null;
}

/** Anything that is the emoji itself rather than letters. Allows the usual variation selectors. */
const EMOJI_AT = /(?:\p{RI}\p{RI}|[#*0-9]️?⃣|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)*)/uy;

/** The emoji that starts `text` at `index`, or null. Text-style symbols such as © or ™ are not matched. */
export function emojiAt(text, index) {
    EMOJI_AT.lastIndex = index;
    const m = EMOJI_AT.exec(text);
    if (!m)
        return null;
    const first = m[0].codePointAt(0);
    if (first < 0x2000 && !/️|⃣/.test(m[0]) && !(first >= 0x1f000))
        return null;
    return m[0];
}

const EMOJI_CDNS = [
    (code) => `https://cdn.jsdelivr.net/gh/jdecked/twemoji@latest/assets/72x72/${code}.png`,
    (code) => `https://raw.githubusercontent.com/jdecked/twemoji/main/assets/72x72/${code}.png`,
    (code) => `https://cdnjs.cloudflare.com/ajax/libs/twemoji/14.0.2/72x72/${code}.png`,
];

/** Twemoji file name for an emoji string: code points in hex, FE0F dropped unless it is a ZWJ sequence. */
export function twemojiCode(emoji) {
    const cps = [...emoji].map((c) => c.codePointAt(0).toString(16));
    return (emoji.includes('‍') ? cps : cps.filter((c) => c !== 'fe0f')).join('-');
}

/** URLs to try for an emoji image. Set EMOJI_CDN to a template with `{code}` to use your own. */
export function emojiUrls(emoji) {
    const code = twemojiCode(emoji);
    const custom = process.env.EMOJI_CDN?.includes('{code}') ? [process.env.EMOJI_CDN.replace('{code}', code)] : [];
    return [...custom, ...EMOJI_CDNS.map((f) => f(code))];
}

/** Loads an emoji image: a custom emoji URL, or a unicode emoji from the CDN list. Null if none worked. */
export async function loadEmojiImage(run) {
    const urls = run.url ? [run.url] : emojiUrls(run.char);
    for (const url of urls) {
        const img = await loadImage(url, { max: 1024 * 1024 });
        if (img)
            return img;
    }
    return null;
}

/* ---------------------------------------------------------- markdown parse */

const MENTION_OPEN = '';
const MENTION_CLOSE = '';
/** Wraps a resolved name so the parser draws it as a mention pill. */
export const mentionMark = (name) => `${MENTION_OPEN}${name}${MENTION_CLOSE}`;

/** Inline markdown → runs. With `markdown: false` only emoji and mentions are interpreted. */
export function parseInline(src, { markdown = true } = {}) {
    const runs = [];
    const st = { bold: false, italic: false, underline: false, strike: false, spoiler: false };
    let italicChar = null;
    let buf = '';
    const flush = () => {
        if (buf) {
            runs.push({ type: 'text', text: buf, ...st });
            buf = '';
        }
    };
    const hasClose = (delim, from) => src.indexOf(delim, from) > from;
    let i = 0;
    while (i < src.length) {
        const ch = src[i];
        if (ch === MENTION_OPEN) {
            const j = src.indexOf(MENTION_CLOSE, i + 1);
            if (j > i) {
                flush();
                runs.push({ type: 'mention', text: src.slice(i + 1, j) });
                i = j + 1;
                continue;
            }
        }
        const custom = src.slice(i, i + 64).match(/^<(a?):(\w{2,32}):(\d{17,20})>/);
        if (custom) {
            flush();
            runs.push({ type: 'emoji', url: `https://cdn.discordapp.com/emojis/${custom[3]}.png?size=128`, alt: `:${custom[2]}:`, ...st });
            i += custom[0].length;
            continue;
        }
        const emoji = emojiAt(src, i);
        if (emoji) {
            flush();
            runs.push({ type: 'emoji', char: emoji, alt: emoji, ...st });
            i += emoji.length;
            continue;
        }
        if (ch === ':') {
            const sc = src.slice(i, i + 40).match(/^:([a-z0-9_+-]{2,32}):/i);
            const named = sc ? emojiFromName(sc[1]) : null;
            if (named) {
                flush();
                runs.push({ type: 'emoji', char: named, alt: named, ...st });
                i += sc[0].length;
                continue;
            }
        }
        if (markdown) {
            if (ch === '\\' && /[\\*_~|`>#-]/.test(src[i + 1] ?? '')) {
                buf += src[i + 1];
                i += 2;
                continue;
            }
            if (ch === '`') {
                let n = 0;
                while (src[i + n] === '`')
                    n++;
                const close = src.indexOf('`'.repeat(n), i + n);
                if (close > i + n) {
                    flush();
                    runs.push({ type: 'text', text: src.slice(i + n, close).replace(/^ | $/g, ''), ...st, code: true });
                    i = close + n;
                    continue;
                }
                buf += '`'.repeat(n);
                i += n;
                continue;
            }
            const masked = ch === '[' ? src.slice(i).match(/^\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/) : null;
            if (masked) {
                flush();
                runs.push({ type: 'text', text: masked[1], ...st, link: true });
                i += masked[0].length;
                continue;
            }
            if (ch === 'h' && (i === 0 || !/\w/.test(src[i - 1]))) {
                const url = src.slice(i).match(/^https?:\/\/[^\s<>]+/);
                if (url) {
                    const clean = url[0].replace(/[.,!?;:)\]]+$/, '');
                    flush();
                    runs.push({ type: 'text', text: clean, ...st, link: true });
                    i += clean.length;
                    continue;
                }
            }
            let handled = false;
            for (const [d, key] of [['**', 'bold'], ['__', 'underline'], ['~~', 'strike'], ['||', 'spoiler']]) {
                if (!src.startsWith(d, i))
                    continue;
                if (st[key]) {
                    flush();
                    st[key] = false;
                    i += 2;
                    handled = true;
                }
                else if (hasClose(d, i + 2)) {
                    flush();
                    st[key] = true;
                    i += 2;
                    handled = true;
                }
                break;
            }
            if (handled)
                continue;
            if (ch === '*' || ch === '_') {
                if (st.italic && italicChar === ch) {
                    flush();
                    st.italic = false;
                    italicChar = null;
                    i += 1;
                    continue;
                }
                const wordBefore = /\w/.test(src[i - 1] ?? ' ');
                if (!st.italic && (ch === '*' || !wordBefore) && hasClose(ch, i + 1)) {
                    flush();
                    st.italic = true;
                    italicChar = ch;
                    i += 1;
                    continue;
                }
            }
        }
        if (ch === '@' && (i === 0 || !/[\w]/.test(src[i - 1]))) {
            const at = src.slice(i, i + 40).match(/^@[\w.]{1,32}/);
            if (at) {
                flush();
                runs.push({ type: 'mention', text: at[0] });
                i += at[0].length;
                continue;
            }
        }
        buf += ch;
        i += 1;
    }
    flush();
    return runs;
}

/** Text → blocks: paragraphs, headings, quotes, lists, code fences. */
export function parseBlocks(text, { markdown = true } = {}) {
    const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
    if (!markdown)
        return lines.map((line) => ({ type: 'p', runs: parseInline(line, { markdown: false }) }));
    const blocks = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith('```')) {
            const end = lines.findIndex((l, j) => j > i && l.includes('```'));
            if (end > i) {
                const body = lines.slice(i + 1, end);
                // A language tag on the opening fence is not content.
                const first = line.slice(3).trim();
                if (first && /^[\w+#-]{1,20}$/.test(first) === false)
                    body.unshift(first);
                blocks.push({ type: 'code', lines: body.length ? body : [''] });
                i = end;
                continue;
            }
        }
        let m;
        if ((m = line.match(/^(#{1,3}) (.+)$/)))
            blocks.push({ type: `h${m[1].length}`, runs: parseInline(m[2]) });
        else if ((m = line.match(/^-# (.+)$/)))
            blocks.push({ type: 'sub', runs: parseInline(m[1]) });
        else if ((m = line.match(/^(?:>>> |> )(.*)$/)))
            blocks.push({ type: 'quote', runs: parseInline(m[1]) });
        else if ((m = line.match(/^\s*[-*] (.+)$/)))
            blocks.push({ type: 'li', runs: parseInline(m[1]) });
        else
            blocks.push({ type: 'p', runs: parseInline(line) });
    }
    return blocks;
}

/** Plain text of some markdown, for one-line previews (reply text, custom status). */
export function stripMarkdown(text) {
    return parseInline(String(text ?? '').replace(/\n+/g, ' '))
        .map((r) => (r.type === 'emoji' ? r.alt : r.text))
        .join('');
}

/** Loads every emoji image the blocks use, in parallel, onto the runs. */
export async function preloadEmoji(blocks) {
    const jobs = [];
    for (const b of blocks)
        for (const r of b.runs ?? [])
            if (r.type === 'emoji' && !('img' in r))
                jobs.push(loadEmojiImage(r).then((img) => { r.img = img; }));
    await Promise.all(jobs);
}

/* ------------------------------------------------------------ text layout */

const metricsCache = new Map();
const widthCache = new Map();

/** Width of `text` in `font` (a CSS font string). Cached, since layout asks a lot. */
export function measure(font, text) {
    const key = `${font}\u0000${text}`;
    let w = widthCache.get(key);
    if (w === undefined) {
        measureCtx.font = font;
        w = measureCtx.measureText(text).width;
        if (widthCache.size > 20000)
            widthCache.clear();
        widthCache.set(key, w);
    }
    return w;
}

/** [ascent, descent] of a font at its size, so baselines centre correctly in any family. */
function fontMetrics(font, size) {
    let m = metricsCache.get(font);
    if (!m) {
        measureCtx.font = font;
        const t = measureCtx.measureText('Hg');
        m = [t.fontBoundingBoxAscent || size * 0.95, t.fontBoundingBoxDescent || size * 0.25];
        metricsCache.set(font, m);
    }
    return m;
}

export const fontString = (family, size, { bold = false, italic = false, weight = null } = {}) => `${italic ? 'italic ' : ''}${weight ?? (bold ? 700 : 400)} ${size}px ${family}`;

/**
 * Lays out blocks of markdown into positioned drawing items.
 *
 * Returns `{ items, height, width }` where items use coordinates relative to the
 * top-left of the text area; draw them with `drawRich`. Everything that needs a
 * canvas is already done by the time this runs (images are preloaded), so layout
 * and drawing are both synchronous.
 *
 * o: width, size (16), lineHeight (22), family, bold (font has a bold), theme,
 *    revealSpoilers, color (default theme.text), jumbo (false: never show emoji-only text large)
 */
export function layoutRich(blocks, o) {
    const theme = o.theme;
    const size = o.size ?? 16;
    const baseLine = o.lineHeight ?? Math.round(size * 1.375);
    const allowBold = o.bold !== false;
    const items = [];
    let y = 0;
    let maxX = 0;
    // Where the last line of inline text ends, so callers can append "(edited)" after it.
    let tail = null;

    // A message that is only emoji is shown large, like Discord does.
    const onlyEmoji = o.jumbo !== false && blocks.length === 1 && blocks[0].runs?.length > 0 && blocks[0].runs.length <= 27
        && blocks[0].runs.every((r) => r.type === 'emoji' || (r.type === 'text' && !r.text.trim()));
    const emojiBox = onlyEmoji ? 44 : Math.round(size * 1.375);

    const styleOf = (run, blockSize, blockBold) => {
        const bold = allowBold && (run.bold || blockBold);
        const italic = Boolean(run.italic);
        if (run.code)
            return { font: fontString(MONO_FAMILY, Math.round(blockSize * 0.875), { bold: false }), size: Math.round(blockSize * 0.875) };
        return { font: fontString(o.family, blockSize, { bold, italic }), size: blockSize };
    };

    /** Flows inline runs into lines inside `width`, starting at (x0, y). Returns the height used. */
    const flow = (runs, x0, width, blockSize, lineH, { bold = false, color = o.color ?? theme.text } = {}) => {
        const lines = [[]];
        let lineW = 0;
        const pushAtom = (atom) => {
            const line = lines[lines.length - 1];
            if (atom.space) {
                if (!line.length)
                    return;
                if (lineW + atom.w > width)
                    return;
            }
            else if (lineW + atom.w > width && line.length) {
                while (line.length && line[line.length - 1].space)
                    lineW -= line.pop().w;
                lines.push([]);
                lineW = 0;
            }
            lines[lines.length - 1].push(atom);
            lineW += atom.w;
        };
        const hard = (text, st) => {
            // A single word wider than the line is split into pieces that fit.
            let piece = '';
            for (const ch of text) {
                if (measure(st.font, piece + ch) > width - lineW && piece) {
                    pushAtom({ text: piece, w: measure(st.font, piece), ...st.base });
                    piece = '';
                    lines.push([]);
                    lineW = 0;
                }
                piece += ch;
            }
            if (piece)
                pushAtom({ text: piece, w: measure(st.font, piece), ...st.base });
        };
        runs.forEach((run, runIndex) => {
            if (run.type === 'emoji') {
                const hasImg = Boolean(run.img);
                if (hasImg) {
                    pushAtom({ kind: 'emoji', img: run.img, w: emojiBox + 2, h: emojiBox, spoiler: run.spoiler });
                }
                else if (run.url || /^:\w/.test(run.alt ?? '') || /^[\x20-\x7e]+$/.test(run.alt ?? '')) {
                    // A custom emoji that could not be fetched: its :name: as text, like Discord shows it.
                    const st = styleOf(run, blockSize, bold);
                    pushAtom({ text: run.alt, w: measure(st.font, run.alt), font: st.font, color, size: st.size });
                }
                else {
                    // A unicode emoji whose picture could not be downloaded. The bundled fonts have no colour
                    // emoji, so drawing the character gives a "no glyph" box; an empty emoji-sized gap reads better.
                    pushAtom({ text: '', w: emojiBox + 2, font: styleOf(run, blockSize, bold).font, color, size: blockSize });
                }
                return;
            }
            if (run.type === 'mention') {
                const st = styleOf({ bold: true }, blockSize, false);
                const font = fontString(o.family, blockSize, { weight: allowBold ? 500 : 400 });
                const w = measure(font, run.text) + 6;
                pushAtom({ text: run.text, w, font, size: st.size, color: theme.mention, pillBg: theme.mentionBg, pad: 3, group: `m${runIndex}` });
                return;
            }
            const st = styleOf(run, blockSize, bold);
            const fill = run.link ? theme.link : color;
            const base = {
                // theme.linkPlain (the mobile profile): links are semi-bold and not underlined, like Discord's phone app.
                font: run.link && theme.linkPlain ? st.font.replace(/\b(?:400|500|normal)\b/, '600') : st.font, size: st.size, color: fill, underline: run.underline, strike: run.strike,
                spoiler: run.spoiler, code: run.code,
            };
            const parts = run.text.split(/(\s+)/).filter((s) => s !== '');
            parts.forEach((part, k) => {
                const space = /^\s+$/.test(part);
                const text = space ? ' ' : part;
                const pad = run.code ? 4 : 0;
                const first = k === 0 ? pad : 0;
                const last = k === parts.length - 1 ? pad : 0;
                const w = measure(st.font, text) + first + last;
                const atom = { text, space, w, padL: first, group: (run.code || run.spoiler) ? `r${runIndex}` : null, ...base };
                if (!space && w > width && !lines[lines.length - 1].length)
                    hard(text, { font: st.font, base: { ...base, group: atom.group } });
                else
                    pushAtom(atom);
            });
        });
        // Place the atoms.
        let top = y;
        for (const line of lines) {
            while (line.length && line[line.length - 1].space)
                line.pop();
            const tall = Math.max(lineH, ...line.map((a) => (a.kind === 'emoji' ? a.h + 4 : 0)));
            let x = x0;
            for (const a of line) {
                a.x = x;
                a.top = top;
                a.lh = tall;
                x += a.w;
                items.push(a);
                a.kind ??= 'text';
            }
            maxX = Math.max(maxX, x);
            top += tall;
        }
        return top - y;
    };

    for (const b of blocks) {
        if (b.type === 'code') {
            const codeFont = fontString(MONO_FAMILY, 13);
            const inner = width0(o.width) - 20;
            const wrapped = [];
            for (const raw of b.lines) {
                let cur = '';
                for (const ch of raw.replace(/\t/g, '    ')) {
                    if (measure(codeFont, cur + ch) > inner && cur) {
                        wrapped.push(cur);
                        cur = '';
                    }
                    cur += ch;
                }
                wrapped.push(cur);
            }
            const h = wrapped.length * 17 + 16;
            items.push({ kind: 'box', x: 0, top: y + 2, w: width0(o.width), h, r: 4, fill: theme.codeBg, stroke: theme.codeBorder });
            wrapped.forEach((text, k) => items.push({ kind: 'text', text, font: codeFont, size: 13, color: theme.text, x: 10, top: y + 2 + 8 + k * 17, lh: 17, w: 0 }));
            y += h + 4;
            maxX = Math.max(maxX, width0(o.width));
            tail = null;
            continue;
        }
        const type = b.type;
        const scale = type === 'h1' ? 1.5 : type === 'h2' ? 1.25 : type === 'h3' ? 1.125 : type === 'sub' ? 0.75 : 1;
        const blockSize = Math.round(size * scale);
        const lineH = type === 'p' || type === 'quote' || type === 'li' ? (onlyEmoji ? emojiBox + 6 : baseLine) : Math.round(blockSize * 1.3);
        const heading = /^h\d$/.test(type);
        if (heading)
            y += 4;
        const indent = type === 'quote' ? 14 : type === 'li' ? 18 : 0;
        const startY = y;
        const color = type === 'sub' ? theme.muted : o.color ?? theme.text;
        const before = items.length;
        const used = flow(b.runs, indent, Math.max(40, width0(o.width) - indent), blockSize, lineH, { bold: heading || Boolean(o.boldAll), color });
        const last = items.slice(before).reverse().find((it) => it.kind === 'text' || it.kind === 'emoji');
        tail = last ? { x: last.x + last.w, top: last.top, lh: last.lh } : { x: indent, top: startY, lh: lineH };
        if (type === 'quote')
            items.push({ kind: 'box', x: 0, top: startY, w: 4, h: used, r: 2, fill: theme.quoteBar });
        if (type === 'li')
            items.push({ kind: 'text', text: '•', font: fontString(o.family, blockSize), size: blockSize, color, x: 4, top: startY, lh: lineH, w: 0 });
        y += used + (heading ? 2 : 0);
    }
    return { items, height: y, width: maxX, tail, revealSpoilers: Boolean(o.revealSpoilers), theme, family: o.family };
}

const width0 = (w) => w;

/** Draws a laid-out block of rich text with its top-left at (x, y). */
export function drawRich(ctx, layout, x, y) {
    const { theme } = layout;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    // Backgrounds first (merged per run so rounded corners do not show seams).
    const byLine = new Map();
    for (const it of layout.items) {
        if (it.kind === 'text' && (it.code || it.spoiler || it.pillBg)) {
            const key = `${it.top}|${it.group}`;
            const g = byLine.get(key);
            if (g) {
                g.x2 = it.x + it.w;
            }
            else {
                byLine.set(key, { it, x1: it.x, x2: it.x + it.w });
            }
        }
        else if (it.kind === 'emoji' && it.spoiler) {
            const key = `${it.top}|emoji${it.x}`;
            byLine.set(key, { it, x1: it.x, x2: it.x + it.w });
        }
    }
    for (const { it, x1, x2 } of byLine.values()) {
        const h = it.pillBg ? it.lh : Math.min(it.lh, Math.round(it.size * 1.3) + 2);
        const top = y + it.top + (it.lh - h) / 2;
        if (it.code)
            fillRound(ctx, x + x1, top, x2 - x1, h, 4, theme.codeBg, theme.codeBorder);
        else if (it.pillBg)
            fillRound(ctx, x + x1, top, x2 - x1, h, 3, it.pillBg);
        else if (it.spoiler)
            fillRound(ctx, x + x1, top, x2 - x1, h, 3, layout.revealSpoilers ? theme.spoilerShown : theme.spoilerHidden);
    }
    for (const it of layout.items) {
        if (it.kind === 'box') {
            fillRound(ctx, x + it.x, y + it.top, it.w, it.h, it.r ?? 0, it.fill, it.stroke ?? null);
            continue;
        }
        if (it.kind === 'emoji') {
            if (it.spoiler && !layout.revealSpoilers)
                continue;
            ctx.drawImage(it.img, x + it.x + 1, y + it.top + (it.lh - it.h) / 2, it.h, it.h);
            continue;
        }
        if (!it.text || it.space)
            continue;
        if (it.spoiler && !layout.revealSpoilers)
            continue;
        const [asc, desc] = fontMetrics(it.font, it.size);
        const baseline = y + it.top + (it.lh + asc - desc) / 2;
        ctx.font = it.font;
        ctx.fillStyle = it.color;
        const tx = x + it.x + (it.padL ?? (it.pad ?? 0));
        ctx.fillText(it.text, tx, baseline);
        if (it.underline || it.strike) {
            ctx.fillRect(tx, it.underline ? baseline + 2 : baseline - it.size * 0.3, measure(it.font, it.text), Math.max(1, it.size / 14));
        }
    }
}

/** Fits `text` on one line, ending in … if it had to be cut. Plain text only. */
export function ellipsize(font, text, maxWidth) {
    if (measure(font, text) <= maxWidth)
        return text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (measure(font, `${text.slice(0, mid).trimEnd()}…`) <= maxWidth)
            lo = mid;
        else
            hi = mid - 1;
    }
    return `${text.slice(0, lo).trimEnd()}…`;
}

/** Makes a canvas of CSS size (w, h) drawn at `scale`x, ready for 1x coordinates. */
export async function newCanvas(w, h, scale = 2) {
    const { createCanvas } = await canvasLib();
    const canvas = createCanvas(Math.ceil(w * scale), Math.ceil(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.textBaseline = 'alphabetic';
    return { canvas, ctx };
}

// The "add friend" glyph on a 24 x 24 grid: head over shoulders, with the + (or the tick) tucked into the lower
// right corner in its own cut-out, so the mark never floats beside the figure, hangs under it or runs into it.
const PERSON_BODY = 'M16.83 12.93c.26-.27.26-.75-.08-.92A9.5 9.5 0 0 0 12.47 11h-.94A9.53 9.53 0 0 0 2 20.53c0 .81.66 1.47 1.47 1.47h.22c.24 0 .44-.17.5-.4.29-1.12.84-2.17 1.32-2.91.14-.21.43-.1.4.15l-.26 2.61c-.02.3.2.55.5.55h7.64c.12 0 .17-.31.06-.36C12.82 21.14 12 20.22 12 19a3 3 0 0 1 3-3h.5a.5.5 0 0 0 .5-.5V15c0-.8.31-1.53.83-2.07ZM12 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z';
const PERSON_PLUS = 'M19 14a1 1 0 0 1 1 1v3h3a1 1 0 0 1 0 2h-3v3a1 1 0 0 1-2 0v-3h-3a1 1 0 1 1 0-2h3v-3a1 1 0 0 1 1-1Z';
const personPaths = {};
/**
 * Draws that glyph. `size` is the side of its 24-unit box, centred on (cx, cy); `extra` is 'plus' (add friend),
 * 'check' (already friends), 'clock' (request pending) or anything else for the bare figure. Every generator that shows the mark uses this one.
 */
export function drawPersonGlyph(ctx, cx, cy, size, colour, extra = 'plus', bg = null) {
    const P = path2D();
    personPaths.body ??= new P(PERSON_BODY);
    personPaths.plus ??= new P(PERSON_PLUS);
    ctx.save();
    ctx.translate(cx - size / 2, cy - size / 2);
    ctx.scale(size / 24, size / 24);
    ctx.fillStyle = colour;
    ctx.fill(personPaths.body);
    if (extra === 'plus') {
        ctx.fill(personPaths.plus);
    }
    else if (extra === 'check') {
        ctx.strokeStyle = colour;
        ctx.lineWidth = 2.1;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(15.2, 18.9);
        ctx.lineTo(17.7, 21.4);
        ctx.lineTo(22.6, 15.8);
        ctx.stroke();
    }
    else if (extra === 'clock') {
        // A pending request: a small clock face in the corner. `bg` (what is behind the glyph) keeps a clear gap around it.
        if (bg) {
            ctx.fillStyle = bg;
            ctx.beginPath();
            ctx.arc(18.6, 18.6, 6.6, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(18.6, 18.6, 5.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = bg ?? 'rgba(0,0,0,0.75)';
        ctx.lineWidth = 1.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(18.6, 15.9);
        ctx.lineTo(18.6, 18.8);
        ctx.lineTo(20.6, 19.9);
        ctx.stroke();
    }
    ctx.restore();
}

/** PNG bytes of a canvas. */
export const toPng = (canvas) => canvas.encode('png');
