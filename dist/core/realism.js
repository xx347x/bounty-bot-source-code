/**
 * Premium "Realism" for the /generate images: makes a result look like a real phone screenshot.
 *
 *   applyRealism(png, { bar: 'ios' | 'android' | null, time: '19:12', battery: 64, charging: false,
 *                       phone: true, jpeg: true })
 *
 *  - phone:   resized to a phone's real screenshot width (1170 px, an iPhone at 3×)
 *  - bar:     a status bar on top (clock, signal, Wi-Fi, battery) in the image's own top colour, with
 *             dark or light glyphs picked from how bright that colour is, like the real thing
 *  - jpeg:    saved the way a screenshot looks after being sent around (JPEG, a little compression)
 *
 * Measured off real iPhone screenshots (1170 px wide): the clock is centred 52 pt in, the right-hand
 * icons end 18 pt from the edge, everything sits on a line 24 pt down a 54 pt bar.
 */
import { canvasLib, fillRound, roundRectPath } from './canvaskit.js';

const PHONE_W = 1170;
const SF = (px, weight = 600) => `${weight} ${px}px "SF Pro Text", BountySans, "Noto Sans", sans-serif`;
const ROBOTO = (px, weight = 500) => `${weight} ${px}px Roboto, BountySans, "Noto Sans", sans-serif`;

/** Average colour of the top rows, so the bar blends into whatever the screenshot starts with. */
function topColour(ctx, w) {
    const rows = ctx.getImageData(0, 0, w, Math.min(4, ctx.canvas.height)).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let i = 0; i < rows.length; i += 16) {
        r += rows[i];
        g += rows[i + 1];
        b += rows[i + 2];
        n++;
    }
    return [r / n, g / n, b / n].map(Math.round);
}
const luminance = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** The current time on a 24-hour clock, for when none was set. */
export const nowClock = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: process.env.TZ || 'Europe/London' });

function drawIosBar(ctx, w, s, ink, o) {
    const mid = 24 * s;
    // Clock
    ctx.font = SF(17 * s, 600);
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(o.time, 52 * s, mid + 1 * s);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // Battery (rightmost): 27×13 outline at 35% ink, level fill, little cap.
    const bw = 25 * s;
    const bh = 12 * s;
    const bx = w - 18 * s - bw - 2.5 * s;
    const by = mid - bh / 2;
    ctx.globalAlpha = 0.38;
    roundRectPath(ctx, bx, by, bw, bh, 3.8 * s);
    ctx.lineWidth = 1.1 * s;
    ctx.strokeStyle = ink;
    ctx.stroke();
    fillRound(ctx, bx + bw + 1.2 * s, mid - 2.2 * s, 1.6 * s, 4.4 * s, 0.8 * s, ink);
    ctx.globalAlpha = 1;
    const level = Math.max(0.04, Math.min(1, o.battery / 100));
    const low = o.battery <= 20 && !o.charging;
    fillRound(ctx, bx + 2 * s, by + 2 * s, (bw - 4 * s) * level, bh - 4 * s, 2 * s, low ? '#ff3b30' : o.charging ? '#34c759' : ink);

    // Wi-Fi: three arcs and a dot, fanning up from one point.
    const wx = bx - 8 * s - 8.5 * s;
    const wy = mid + 5.2 * s;
    ctx.strokeStyle = ink;
    ctx.lineCap = 'round';
    for (const [r, wdt] of [[3.2, 0], [7.2, 2.3], [11.2, 2.3]]) {
        if (!wdt) {
            ctx.beginPath();
            ctx.arc(wx, wy - 1.2 * s, 1.9 * s, 0, Math.PI * 2);
            ctx.fillStyle = ink;
            ctx.fill();
            continue;
        }
        ctx.beginPath();
        ctx.lineWidth = wdt * s;
        ctx.arc(wx, wy, r * s, Math.PI * 1.25, Math.PI * 1.75);
        ctx.stroke();
    }

    // Signal: four bars, the weaker ones dimmed.
    const bars = Math.max(0, Math.min(4, o.signal ?? 3));
    const sx = wx - 8.5 * s - 8 * s - 17 * s;
    for (let i = 0; i < 4; i++) {
        const h = (4 + i * 2.6) * s;
        ctx.globalAlpha = i < bars ? 1 : 0.3;
        fillRound(ctx, sx + i * 4.6 * s, mid + 5.5 * s - h, 3.1 * s, h, 1 * s, ink);
    }
    ctx.globalAlpha = 1;
}

function drawAndroidBar(ctx, w, s, ink, o) {
    const mid = 14 * s;
    ctx.font = ROBOTO(14 * s, 500);
    ctx.fillStyle = ink;
    ctx.textBaseline = 'middle';
    ctx.fillText(o.time, 16 * s, mid);
    // Battery: upright rounded rectangle, then the percentage.
    ctx.font = ROBOTO(13 * s, 500);
    const pct = `${Math.round(o.battery)}%`;
    const tw = ctx.measureText(pct).width;
    ctx.fillText(pct, w - 14 * s - tw, mid);
    const bx = w - 14 * s - tw - 4 * s - 8 * s;
    ctx.globalAlpha = 0.35;
    fillRound(ctx, bx, mid - 7 * s, 8 * s, 14 * s, 1.6 * s, ink);
    ctx.globalAlpha = 1;
    const level = Math.max(0.05, Math.min(1, o.battery / 100));
    fillRound(ctx, bx, mid + 7 * s - 14 * s * level, 8 * s, 14 * s * level, 1.6 * s, o.battery <= 15 ? '#ea4335' : ink);
    fillRound(ctx, bx + 2.5 * s, mid - 8.4 * s, 3 * s, 1.6 * s, 0.6 * s, ink);
    // Signal: a filled right triangle.
    const tx = bx - 6 * s - 13 * s;
    ctx.beginPath();
    ctx.moveTo(tx, mid + 6.5 * s);
    ctx.lineTo(tx + 13 * s, mid + 6.5 * s);
    ctx.lineTo(tx + 13 * s, mid - 6.5 * s);
    ctx.closePath();
    ctx.fill();
    // Wi-Fi: a filled fan.
    const fx = tx - 6 * s - 8 * s;
    ctx.beginPath();
    ctx.moveTo(fx, mid + 6 * s);
    ctx.arc(fx, mid + 6 * s, 12 * s, Math.PI * 1.25, Math.PI * 1.75);
    ctx.closePath();
    ctx.fill();
    ctx.textBaseline = 'alphabetic';
}

/** True when any realism option is on. */
export const realismOn = (o) => Boolean(o && (o.bar || o.phone || o.jpeg));

export async function applyRealism(png, o) {
    if (!realismOn(o))
        return { buffer: png, ext: 'png' };
    const lib = await canvasLib();
    const img = await lib.loadImage(png);
    const width = o.phone || o.bar ? PHONE_W : img.width;
    const scaled = Math.round(img.height * (width / img.width));
    const s = width / 390;
    const barH = o.bar === 'ios' ? Math.round(54 * s) : o.bar === 'android' ? Math.round(28 * s) : 0;

    const canvas = lib.createCanvas(width, scaled + barH);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, barH, width, scaled);
    if (barH) {
        const probe = lib.createCanvas(width, 4).getContext('2d');
        probe.drawImage(img, 0, 0, width, scaled);
        const bg = topColour(probe, width);
        ctx.fillStyle = `rgb(${bg.join(',')})`;
        ctx.fillRect(0, 0, width, barH);
        const ink = luminance(bg) > 0.55 ? '#000000' : '#ffffff';
        const opts = { time: o.time || nowClock(), battery: Number.isFinite(o.battery) ? o.battery : 76, charging: Boolean(o.charging), signal: o.signal ?? 3 };
        if (o.bar === 'ios')
            drawIosBar(ctx, width, s, ink, opts);
        else
            drawAndroidBar(ctx, width, s, ink, opts);
    }
    if (o.jpeg)
        return { buffer: await canvas.encode('jpeg', 82), ext: 'jpg' };
    return { buffer: await canvas.encode('png'), ext: 'png' };
}
