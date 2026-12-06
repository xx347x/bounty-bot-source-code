/**
 * The picture at the top of the music player card: the song's artwork blurred and darkened as the
 * background, the sharp artwork on the left, and "NOW PLAYING", title, artist, source and length on the
 * right, tinted with the artwork's own colour.
 *
 *   renderNowPlaying({ title, artist, artwork, source, length, live, accent, status, requester })
 *
 * Drawn once per song (not on every progress tick): the live progress bar is text under the picture.
 */
import { drawCoverImage, ellipsize, fillRound, loadImage, measure, newCanvas, toPng } from './canvaskit.js';

const W = 1200;
const H = 360;
const BOLD = (px) => `800 ${px}px Inter, BountySans, "Noto Sans", sans-serif`;
const SEMI = (px) => `600 ${px}px Inter, BountySans, "Noto Sans", sans-serif`;
const REG = (px) => `500 ${px}px Inter, BountySans, "Noto Sans", sans-serif`;
const hex = (n) => `#${Number(n ?? 0xdbdee1).toString(16).padStart(6, '0')}`;

/** Splits a title over at most two lines, ellipsizing the second. */
function twoLines(font, text, maxWidth) {
    const words = String(text).split(/\s+/);
    let first = '';
    let i = 0;
    for (; i < words.length; i++) {
        const next = first ? `${first} ${words[i]}` : words[i];
        if (measure(font, next) > maxWidth)
            break;
        first = next;
    }
    if (!first)
        return [ellipsize(font, text, maxWidth)];
    if (i >= words.length)
        return [first];
    return [first, ellipsize(font, words.slice(i).join(' '), maxWidth)];
}

/** The first artwork that actually loads, from a list of candidates. */
async function firstImage(list) {
    for (const src of list.filter(Boolean)) {
        const img = await loadImage(src).catch(() => null);
        if (img)
            return img;
    }
    return null;
}

/**
 * A see-through PNG: just the album cover and the text beside it, so it sits straight on Discord's
 * own background. `artworks` is tried in order (album cover first, then the track's own artwork).
 */
export async function renderNowPlaying(o) {
    const { canvas, ctx } = await newCanvas(W, H, 1);
    const accent = hex(o.accent);
    const art = await firstImage(o.artworks ?? [o.artwork]);

    // Album cover, with a soft shadow.
    const size = 320;
    const ax = 20;
    const ay = (H - size) / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 10;
    fillRound(ctx, ax, ay, size, size, 24, '#1e1f24');
    ctx.restore();
    if (art)
        drawCoverImage(ctx, art, ax, ay, size, size, 24);
    else {
        // A drawn music note on the song's colour (fonts often have no ♪).
        const cx = ax + size / 2;
        const cy = ay + size / 2;
        fillRound(ctx, ax, ay, size, size, 24, accent);
        fillRound(ctx, ax, ay, size, size, 24, 'rgba(0,0,0,0.25)');
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(cx - 38, cy + 52, 34, 26, -0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(cx + 52, cy + 30, 34, 26, -0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(cx - 10, cy - 78, 12, 132);
        ctx.fillRect(cx + 80, cy - 100, 12, 132);
        ctx.beginPath();
        ctx.moveTo(cx - 10, cy - 78);
        ctx.lineTo(cx + 92, cy - 100);
        ctx.lineTo(cx + 92, cy - 64);
        ctx.lineTo(cx - 10, cy - 42);
        ctx.closePath();
        ctx.fill();
    }

    // Text, vertically centred beside the cover. A faint shadow keeps it readable on any theme image.
    const tx = ax + size + 44;
    const maxW = W - tx - 20;
    const lines = twoLines(BOLD(58), o.title ?? 'Unknown', maxW);
    const blockH = lines.length * 66 + 50 + 46;
    let y = H / 2 - blockH / 2 + 50;
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 6;
    ctx.font = BOLD(58);
    ctx.fillStyle = '#ffffff';
    for (const l of lines) {
        ctx.fillText(l, tx, y);
        y += 66;
    }
    ctx.font = SEMI(34);
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fillText(ellipsize(SEMI(34), o.artist ?? 'Unknown artist', maxW), tx, y - 6);
    y += 46;
    const bits = [o.album, o.source, o.live ? 'LIVE' : o.length].filter(Boolean);
    ctx.font = REG(26);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(ellipsize(REG(26), bits.join('  ·  '), maxW), tx, y);
    ctx.shadowBlur = 0;
    return toPng(canvas);
}
