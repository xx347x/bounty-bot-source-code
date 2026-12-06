/**
 * Fake YouTube video card renderer (canvas), used by `/generate fake-youtube-video`.
 *
 * Draws ONE video the way it sits in YouTube's home grid: the 16:9 thumbnail with the length badge in the
 * corner (and an optional red "watched" bar), then the channel picture, the title (two lines at most, cut
 * with an ellipsis like the real one), the channel name with its verified tick, and "views • uploaded".
 * Light and dark, square or rounded thumbnail corners, optional three-dot menu button.
 *
 * Roboto is what YouTube uses. If assets/fonts/Roboto-Regular.ttf and Roboto-Medium.ttf exist they are
 * used; otherwise the bundled Inter stands in. No watermark; the disclosure sits in the card under the
 * image (see fakegen.js).
 *
 * renderFakeYouTube(s) → PNG Buffer
 *
 * s: {
 *   theme?: 'light' | 'dark' (light by default, like the screenshots),
 *   title: string, channel: string, views: string, uploaded: string,
 *   duration?: string ('' hides the badge),
 *   thumbnail?: Image | null, avatar?: Image | null,
 *   verified?: boolean (default true), rounded?: boolean, menu?: boolean (default true),
 *   progress?: number (0-100; the red watched bar, 0/undefined hides it),
 * }
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    canvasLib, drawCircleImage, drawCoverImage, emojiAt, fontString, loadEmojiImage, measure, newCanvas, roundRectPath, toPng,
} from './canvaskit.js';

const FONTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'fonts');
export const FAMILY = 'BountyRoboto, Roboto, BountySans, "Noto Sans", Arial, sans-serif';

/** Roboto is optional (a host drops the two files in assets/fonts); registered once, quietly. */
let robotoReady = null;
export async function registerRoboto() {
    if (robotoReady !== null)
        return robotoReady;
    const { GlobalFonts } = await canvasLib();
    let found = 0;
    for (const file of ['Roboto-Regular.ttf', 'Roboto-Medium.ttf']) {
        const full = path.join(FONTS, file);
        if (!existsSync(full))
            continue;
        try {
            if (GlobalFonts.registerFromPath(full, 'BountyRoboto'))
                found += 1;
        }
        catch { /* the stand-in font is used instead */ }
    }
    robotoReady = found === 2;
    return robotoReady;
}

/* Measurements, in CSS pixels, taken from the home-grid card. The picture is 3x this. */
const SCALE = 3;
const PAD = 16;
const THUMB_W = 352;
const THUMB_H = 198; // 16:9
const W = THUMB_W + PAD * 2;
const AVATAR = 36;
const GAP = 12;
const TEXT_X = PAD + AVATAR + GAP;
const MENU_W = 28;
const TEXT_W = THUMB_W - AVATAR - GAP - MENU_W;
const TITLE_LH = 24;
const SUB_LH = 20;
const TITLE_GAP = 6;
// Roboto at YouTube's own sizes; Inter (the stand-in) runs a little wider in small text, so it is sized to match.
const SIZES = { roboto: { title: 16, sub: 14 }, stand_in: { title: 16.5, sub: 12.5 } };
const EMOJI_ADVANCE = 19;

const PALETTE = {
    dark: { bg: '#0f0f0f', title: '#f1f1f1', sub: '#aaaaaa', tick: '#aaaaaa', tickCut: '#0f0f0f', dots: '#f1f1f1', track: 'rgba(255,255,255,0.3)', empty: '#272727' },
    light: { bg: '#ffffff', title: '#0f0f0f', sub: '#606060', tick: '#909090', tickCut: '#ffffff', dots: '#0f0f0f', track: 'rgba(255,255,255,0.3)', empty: '#e5e5e5' },
};

/** A title split into plain runs and emoji, so emoji can be drawn as pictures. */
export function segments(text) {
    const out = [];
    let buf = '';
    for (let i = 0; i < text.length;) {
        const emoji = emojiAt(text, i);
        if (emoji) {
            if (buf)
                out.push({ type: 'text', s: buf });
            buf = '';
            out.push({ type: 'emoji', s: emoji });
            i += emoji.length;
        }
        else {
            const cp = String.fromCodePoint(text.codePointAt(i));
            buf += cp;
            i += cp.length;
        }
    }
    if (buf)
        out.push({ type: 'text', s: buf });
    return out;
}

const widthOf = (font, segs) => segs.reduce((w, g) => w + (g.type === 'emoji' ? EMOJI_ADVANCE : measure(font, g.s)), 0);

/** Splits a list of single-character / emoji pieces into words (a space ends a word). */
function wordsOf(pieces) {
    const words = [];
    let cur = [];
    for (const p of pieces) {
        if (p.type === 'text' && p.s === ' ') {
            if (cur.length)
                words.push(cur);
            cur = [];
        }
        else {
            cur.push(p);
        }
    }
    if (cur.length)
        words.push(cur);
    return words;
}

/**
 * The title as at most two lines. Like YouTube, a third line is never shown: the second one is cut and
 * ends in an ellipsis. Returns [[piece, ...], [piece, ...]] where a piece is { type, s }.
 */
function wrapTitle(font, text, maxW) {
    // One piece per character (or emoji), so a very long word can still be broken.
    const pieces = segments(text).flatMap((g) => (g.type === 'emoji' ? [g] : [...g.s].map((c) => ({ type: 'text', s: c }))));
    const words = wordsOf(pieces);
    const lines = [[]];
    const space = { type: 'text', s: ' ' };
    const fits = (line) => widthOf(font, line) <= maxW;
    let overflow = false;
    for (const word of words) {
        let line = lines[lines.length - 1];
        const joined = line.length ? [...line, space, ...word] : word;
        if (fits(joined)) {
            lines[lines.length - 1] = joined;
            continue;
        }
        if (line.length && lines.length < 2) {
            // The word starts the next line (broken up if it is longer than a whole line).
            lines.push([]);
            line = lines[1];
        }
        else if (line.length) {
            overflow = true;
            lines[lines.length - 1] = [...line, space, ...word];
            break;
        }
        let rest = word;
        while (rest.length) {
            let n = rest.length;
            while (n > 1 && !fits([...lines[lines.length - 1], ...rest.slice(0, n)]))
                n -= 1;
            lines[lines.length - 1] = [...lines[lines.length - 1], ...rest.slice(0, n)];
            rest = rest.slice(n);
            if (rest.length) {
                if (lines.length >= 2) {
                    overflow = true;
                    break;
                }
                lines.push([]);
            }
        }
        if (overflow)
            break;
    }
    if (overflow) {
        // Cut the last line back until the ellipsis fits. Everything past that was never going to show.
        const dots = [{ type: 'text', s: '…' }];
        let last = lines[lines.length - 1];
        while (last.length && !fits([...last, ...dots]))
            last = last.slice(0, -1);
        while (last.length && last[last.length - 1].s === ' ')
            last = last.slice(0, -1);
        lines[lines.length - 1] = [...last, ...dots];
    }
    return lines.filter((l) => l.length);
}

/** Pieces of a line back into runs, so text is drawn in long strokes (kerning stays correct). */
function runsOf(line) {
    const runs = [];
    for (const p of line) {
        const prev = runs[runs.length - 1];
        if (p.type === 'text' && prev?.type === 'text')
            prev.s += p.s;
        else
            runs.push({ ...p });
    }
    return runs;
}

/** The grey circle with a tick that follows a verified channel's name. */
function drawTick(ctx, x, cy, colour, cut) {
    const r = 5.5;
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x + r, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = cut;
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x + r - 2.8, cy + 0.1);
    ctx.lineTo(x + r - 0.8, cy + 2.2);
    ctx.lineTo(x + r + 3, cy - 2.3);
    ctx.stroke();
}

function drawDots(ctx, cx, cy, colour) {
    ctx.fillStyle = colour;
    for (const dy of [-6, 0, 6]) {
        ctx.beginPath();
        ctx.arc(cx, cy + dy, 1.7, 0, Math.PI * 2);
        ctx.fill();
    }
}

/** Letters that stand in for a channel with no picture: a coloured disc, like YouTube does. */
const DISC_COLOURS = ['#c2185b', '#7b1fa2', '#512da8', '#303f9f', '#1976d2', '#00796b', '#388e3c', '#e64a19', '#5d4037', '#455a64'];
const discColour = (name) => DISC_COLOURS[[...String(name)].reduce((n, c) => n + c.codePointAt(0), 0) % DISC_COLOURS.length];

export async function renderFakeYouTube(s) {
    // The phone app's feed card (the default); `layout: 'desktop'` is the home-grid card below.
    if (s.layout !== 'desktop') {
        const { renderFakeYouTubeVideoMobile } = await import('./fakeytchannel.js');
        return renderFakeYouTubeVideoMobile(s);
    }
    await canvasLib();
    const sizes = (await registerRoboto()) ? SIZES.roboto : SIZES.stand_in;
    const pal = PALETTE[s.theme === 'dark' ? 'dark' : 'light'];
    const title = String(s.title ?? '').replace(/\s+/g, ' ').trim() || 'Untitled video';
    const channel = String(s.channel ?? '').trim() || 'Channel';
    const titleFont = fontString(FAMILY, sizes.title, { weight: 500 });
    const subFont = fontString(FAMILY, sizes.sub, { weight: 400 });

    const lines = wrapTitle(titleFont, title, TEXT_W);
    // Fetch every emoji the title uses before drawing anything.
    const emojiImages = new Map();
    await Promise.all([...new Set(lines.flat().filter((p) => p.type === 'emoji').map((p) => p.s))]
        .map(async (char) => emojiImages.set(char, await loadEmojiImage({ char }).catch(() => null))));

    const textTop = PAD + THUMB_H + GAP;
    const titleH = lines.length * TITLE_LH;
    const textBottom = textTop + titleH + TITLE_GAP + SUB_LH * 2;
    const H = Math.max(textBottom, textTop + AVATAR) + PAD;

    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    /* ---- thumbnail */
    const radius = s.rounded ? 12 : 0;
    ctx.save();
    roundRectPath(ctx, PAD, PAD, THUMB_W, THUMB_H, radius);
    ctx.clip();
    if (s.thumbnail) {
        drawCoverImage(ctx, s.thumbnail, PAD, PAD, THUMB_W, THUMB_H, 0);
    }
    else {
        ctx.fillStyle = pal.empty;
        ctx.fillRect(PAD, PAD, THUMB_W, THUMB_H);
    }
    const progress = Math.max(0, Math.min(100, Math.round(Number(s.progress) || 0)));
    if (progress > 0) {
        ctx.fillStyle = pal.track;
        ctx.fillRect(PAD, PAD + THUMB_H - 4, THUMB_W, 4);
        ctx.fillStyle = '#ff0000';
        ctx.fillRect(PAD, PAD + THUMB_H - 4, (THUMB_W * progress) / 100, 4);
    }
    ctx.restore();

    /* ---- length badge: small and square like the screenshots, bigger and rounder with the newer corners */
    const duration = String(s.duration ?? '').trim();
    if (duration) {
        const modern = Boolean(s.rounded);
        const badgeFont = fontString(FAMILY, 12, { weight: 500 });
        const bw = Math.ceil(measure(badgeFont, duration)) + (modern ? 8 : 7);
        const bh = modern ? 20 : 17;
        const inset = modern ? 8 : 6;
        const bx = PAD + THUMB_W - bw - inset;
        const by = PAD + THUMB_H - bh - inset - (progress > 0 ? 4 : 0);
        roundRectPath(ctx, bx, by, bw, bh, modern ? 4 : 2);
        ctx.fillStyle = 'rgba(0,0,0,0.8)';
        ctx.fill();
        ctx.font = badgeFont;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(duration, bx + (modern ? 4 : 3.5), by + (modern ? 14.2 : 12.4));
    }

    /* ---- channel picture */
    drawCircleImage(ctx, s.avatar ?? null, PAD, textTop, AVATAR, discColour(channel), [...channel][0] ?? '');

    /* ---- title */
    ctx.font = titleFont;
    ctx.fillStyle = pal.title;
    lines.forEach((line, i) => {
        const base = textTop + i * TITLE_LH + 17;
        let x = TEXT_X;
        for (const run of runsOf(line)) {
            if (run.type === 'emoji') {
                const img = emojiImages.get(run.s);
                if (img)
                    ctx.drawImage(img, x, base - 15, 18, 18);
                x += EMOJI_ADVANCE;
            }
            else {
                ctx.fillText(run.s, x, base);
                x += measure(titleFont, run.s);
            }
        }
    });

    /* ---- channel name, tick and the views line */
    const channelBase = textTop + titleH + TITLE_GAP + 14.5;
    ctx.font = subFont;
    ctx.fillStyle = pal.sub;
    const tickRoom = s.verified === false ? 0 : 16;
    let shown = channel;
    while (shown.length > 1 && measure(subFont, shown) > TEXT_W - tickRoom)
        shown = `${shown.slice(0, -2).trimEnd()}…`;
    ctx.fillText(shown, TEXT_X, channelBase);
    if (s.verified !== false)
        drawTick(ctx, TEXT_X + measure(subFont, shown) + 5, channelBase - 4.5, pal.tick, pal.tickCut);

    const meta = [s.views, s.uploaded].map((x) => String(x ?? '').trim()).filter(Boolean).join(' \u2022 ');
    let metaShown = meta;
    while (metaShown.length > 1 && measure(subFont, metaShown) > TEXT_W)
        metaShown = `${metaShown.slice(0, -2).trimEnd()}…`;
    ctx.fillText(metaShown, TEXT_X, channelBase + SUB_LH);

    /* ---- the three-dot menu */
    if (s.menu !== false)
        drawDots(ctx, PAD + THUMB_W - 12, textTop + 11, pal.dots);

    return toPng(canvas);
}
