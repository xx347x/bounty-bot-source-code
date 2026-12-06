/**
 * The Last.fm now-playing picture (hesis, 2026-11-24, with a screenshot of another bot's: "update lookups, I like
 * these"): one rounded strip with the cover on the left, the cover blurred behind everything, the song, "by artist
 * · on album", then when it played, whose account it is and their scrobbles, and the Last.fm mark in the corner.
 * The mark is Last.fm's own glyph from the simple-icons set (CC0), drawn as a path; nothing of it is hand-drawn.
 */
import { ellipsize, fontString, loadImage, measure, newCanvas, path2D, roundRectPath, toPng } from '../../core/canvaskit.js';

const SANS = 'BountySans, "Noto Sans", sans-serif';
const W = 760;
const H = 124;
const LASTFM_PATH = 'M10.584 17.21l-.88-2.392s-1.43 1.594-3.573 1.594c-1.897 0-3.244-1.649-3.244-4.288 0-3.382 1.704-4.591 3.381-4.591 2.42 0 3.189 1.567 3.849 3.574l.88 2.749c.88 2.666 2.529 4.81 7.285 4.81 3.409 0 5.718-1.044 5.718-3.793 0-2.227-1.265-3.381-3.63-3.931l-1.758-.385c-1.21-.275-1.567-.77-1.567-1.595 0-.934.742-1.484 1.952-1.484 1.32 0 2.034.495 2.144 1.677l2.749-.33c-.22-2.474-1.924-3.492-4.729-3.492-2.474 0-4.893.935-4.893 3.932 0 1.87.907 3.051 3.189 3.601l1.87.44c1.402.33 1.869.907 1.869 1.704 0 1.017-.99 1.43-2.86 1.43-2.776 0-3.93-1.457-4.59-3.464l-.907-2.75c-1.155-3.573-2.997-4.893-6.653-4.893C2.144 5.333 0 7.89 0 12.233c0 4.18 2.144 6.434 5.993 6.434 3.106 0 4.591-1.457 4.591-1.457z';
const font = (size, weight = 400) => fontString(SANS, size, { weight });

export function compact(n) {
    const v = Number(n ?? 0);
    if (v < 1000)
        return String(v);
    if (v < 1_000_000)
        return `${(v / 1000).toFixed(v < 10_000 ? 1 : 0).replace(/\.0$/, '')}K`;
    return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}
export function ago(ms) {
    const s = Math.max(0, (Date.now() - ms) / 1000);
    const unit = (n, w) => `${n} ${w}${n === 1 ? '' : 's'} ago`;
    if (s < 60)
        return 'just now';
    if (s < 3600)
        return unit(Math.floor(s / 60), 'minute');
    if (s < 86400)
        return unit(Math.floor(s / 3600), 'hour');
    if (s < 86400 * 30)
        return unit(Math.floor(s / 86400), 'day');
    if (s < 86400 * 365)
        return unit(Math.floor(s / (86400 * 30)), 'month');
    return unit(Math.floor(s / (86400 * 365)), 'year');
}

/** Draws runs of [text, colour, weight] on one line, cut with … when they run past maxW. */
function runs(ctx, parts, x, y, size, maxW) {
    let cx = x;
    for (const [s, colour, weight] of parts) {
        const f = font(size, weight);
        const room = x + maxW - cx;
        if (room <= 12)
            break;
        const shown = ellipsize(f, s, room);
        ctx.font = f;
        ctx.fillStyle = colour;
        ctx.fillText(shown, cx, y);
        cx += measure(f, shown);
        if (shown !== s)
            break;
    }
    return cx;
}

function clockGlyph(ctx, cx, cy, r, colour) {
    ctx.save();
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(18,13,16,0.9)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.55);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + r * 0.45, cy + r * 0.3);
    ctx.stroke();
    ctx.restore();
}

function bars(ctx, x, y, colour) {
    ctx.fillStyle = colour;
    [[0, 7], [4, 11], [8, 5]].forEach(([dx, h]) => ctx.fillRect(x + dx, y - h, 2.6, h));
}

/**
 * { title, artist, album, cover, live, playedAt (ms) , user, scrobbles, trackPlays } → PNG.
 * A cover that won't load leaves a plain dark square and a plain dark strip.
 */
/** The strip both cards share: the cover blurred and darkened behind everything, a rim, and the cover on the left.
 * Returns the canvas, its context and where the words start. Also used by `spotify play` (modules/lookups/spotifyplay.js). */
export async function stripBase(cover) {
    const art = await loadImage(cover);
    const { canvas, ctx } = await newCanvas(W, H, 2);
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 26);
    ctx.clip();
    ctx.fillStyle = '#16151b';
    ctx.fillRect(0, 0, W, H);
    if (art) {
        // Drawn well past the strip's edges, so the blur never fades into the dark fill at a side.
        ctx.filter = 'blur(26px)';
        const bw = W + 160, bh = H + 160;
        const s = Math.max(bw / art.width, bh / art.height);
        ctx.drawImage(art, (W - art.width * s) / 2, (H - art.height * s) / 2, art.width * s, art.height * s);
        ctx.filter = 'none';
    }
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, 'rgba(20,15,18,0.80)');
    g.addColorStop(0.6, 'rgba(20,15,18,0.66)');
    g.addColorStop(1, 'rgba(20,15,18,0.52)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    roundRectPath(ctx, 0.75, 0.75, W - 1.5, H - 1.5, 26);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    const cs = 92, cx = 16, cy = (H - cs) / 2;
    ctx.save();
    roundRectPath(ctx, cx, cy, cs, cs, 14);
    ctx.clip();
    if (art)
        ctx.drawImage(art, cx, cy, cs, cs);
    else {
        ctx.fillStyle = '#2e2529';
        ctx.fillRect(cx, cy, cs, cs);
    }
    ctx.restore();
    return { canvas, ctx, tx: cx + cs + 18 };
}
export { runs, font as stripFont, W as STRIP_W, H as STRIP_H };

export async function nowPlayingPng(t) {
    const { canvas, ctx, tx: textX } = await stripBase(t.cover);
    // the Last.fm mark, top right
    const markText = 'LAST.FM';
    ctx.font = font(11.5, 700);
    const mw = measure(font(11.5, 700), markText);
    const mx = W - 20 - mw;
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.fillText(markText, mx, 27);
    const Path2D = path2D();
    if (Path2D) {
        ctx.save();
        ctx.translate(mx - 19, 15.5);
        ctx.scale(15 / 24, 15 / 24);
        ctx.fill(new Path2D(LASTFM_PATH));
        ctx.restore();
    }
    // words
    const tx = textX;
    const textW = mx - 30 - tx;
    ctx.font = font(21, 700);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(ellipsize(font(21, 700), t.title, textW), tx, 46);
    runs(ctx, [['by ', 'rgba(255,255,255,0.62)', 400], [t.artist, 'rgba(255,255,255,0.86)', 500], ...(t.album ? [[' · on ', 'rgba(255,255,255,0.62)', 400], [t.album, 'rgba(255,255,255,0.86)', 500]] : [])], tx, 73, 15.5, W - 20 - tx);
    const grey = 'rgba(255,255,255,0.62)';
    let lx = tx;
    if (t.live) {
        bars(ctx, lx, 99, '#5fd38d');
        lx += 17;
    }
    else {
        clockGlyph(ctx, lx + 6, 94.5, 6, grey);
        lx += 18;
    }
    const facts = [t.live ? 'Now playing' : t.playedAt ? ago(t.playedAt) : 'Last played', t.user, t.scrobbles != null ? `${compact(t.scrobbles)} scrobbles` : null, t.trackPlays ? `${compact(t.trackPlays)} plays of this` : null].filter(Boolean);
    runs(ctx, [[facts.join(' · '), t.live ? 'rgba(255,255,255,0.86)' : grey, 500]], lx, 99, 13.5, W - 20 - lx);
    return toPng(canvas);
}
