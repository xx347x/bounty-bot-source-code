/**
 * The stats boards (hesis, 2026-11-27: screenshots of another bot's server, message, voice and member stat cards,
 * "add everything sent to bounty's commands"). Four cards, each one picture:
 *
 *   renderServerBoard(d)    `stats server`    messages with the chart, voice, members, top members and channels, busiest hour
 *   renderMessagesBoard(d)  `stats messages`  messages against their daily average, busiest and quietest day, busiest hour
 *   renderVoiceBoard(d)     `stats voice`     hours in voice, days with voice, the top member, the five busiest days
 *   renderMemberBoard(d)    `stats user`      one member: a calendar of their messages, ranks, voice, channels, next milestone
 *
 * What was taken from the screenshots is what each card tells you and roughly where; the look is bounty's own:
 * the sea greens, sand and mint of rival.cx, Poppins, and a palm shadow in the corner. Every number comes from
 * the caller (commands/activity.js); nothing is made up here, and a figure that is not known is drawn as a dash.
 *
 * Drawn 1280 wide at 1.5x, so the text stays sharp when Discord scales the picture.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvasLib, fontString, loadImage, newCanvas, roundRectPath, toPng } from '../../core/canvaskit.js';
import { drawRichText, ellipsizeRich, measureRich, preloadEmojiFor } from '../../core/socialkit.js';

const W = 1280;
const H = 815;
const SCALE = 1.5;
const PAD = 46;
const GAP = 16;
const FAMILY = 'BountyPoppins, BountySans, "Noto Sans", Arial, sans-serif';
const F = (size, weight = 400) => fontString(FAMILY, size, { weight });
const C = {
    text: '#f3f6f1', soft: '#cfdcd7', mute: '#8fa6a1', dim: '#5f7a76',
    mint: '#9fd9c1', mintHi: '#c8eedf', sand: '#f6e7ae', coral: '#ef9a84', sky: '#a9d6ea',
    bar: '#2f5d60', barLow: '#1f4144', track: 'rgba(190,240,225,0.09)',
    line: 'rgba(190,240,225,0.11)', grid: 'rgba(190,240,225,0.07)', ink: '#17302f',
};
const BRAND = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'assets', 'brand', 'profile-avatar.png');

/* ------------------------------------------------------------------ bits */

export const num = (v) => Math.round(Number(v) || 0).toLocaleString('en-US');
/** 1.84 → "1.8", 12.04 → "12", 131.6 → "132". */
export const hrs = (h) => {
    const v = Number(h) || 0;
    return v >= 100 ? Math.round(v).toLocaleString('en-US') : (Math.round(v * 10) / 10).toFixed(1);
};
const pct = (v) => `${(Math.round((Number(v) || 0) * 1000) / 10).toFixed(1)}%`;
/** 0 → "12 AM", 13 → "1 PM". */
export const hourName = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
const shortDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function T(ctx, str, x, y, font, colour, align = 'left') {
    ctx.save();
    ctx.font = font;
    ctx.fillStyle = colour;
    ctx.textAlign = align;
    ctx.fillText(String(str), x, y);
    const w = ctx.measureText(String(str)).width;
    ctx.restore();
    return w;
}
function widthOf(ctx, str, font) {
    ctx.save();
    ctx.font = font;
    const w = ctx.measureText(String(str)).width;
    ctx.restore();
    return w;
}
/** Pieces of one line in different weights and colours: [[text, font, colour], …]. Returns the width drawn. */
function runs(ctx, x, y, parts, align = 'left') {
    const list = parts.filter((p) => p && p[0] !== '' && p[0] != null);
    const total = list.reduce((w, [t, f]) => w + widthOf(ctx, t, f), 0);
    let cx = align === 'right' ? x - total : align === 'center' ? x - total / 2 : x;
    for (const [t, f, c] of list)
        cx += T(ctx, t, cx, y, f, c);
    return total;
}
function box(ctx, x, y, w, h, r, fill, stroke = null, lineWidth = 1) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
    }
    if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
    }
    ctx.restore();
}
function panel(ctx, x, y, w, h, { lit = false } = {}) {
    let fill = 'rgba(255,255,255,0.03)';
    if (lit) {
        fill = ctx.createLinearGradient(0, y, 0, y + h);
        fill.addColorStop(0, 'rgba(159,217,193,0.15)');
        fill.addColorStop(0.5, 'rgba(159,217,193,0.06)');
        fill.addColorStop(1, 'rgba(159,217,193,0.03)');
    }
    box(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 24, fill, lit ? 'rgba(159,217,193,0.3)' : C.line);
}
const label = (ctx, str, x, y, right = null, rightX = 0) => {
    T(ctx, str, x, y, F(19, 500), C.soft);
    if (right)
        T(ctx, right, rightX, y, F(16), C.mute, 'right');
};

/** One palm frond as a path: the same maths as the palms on rival.cx (src/components/beach.tsx). */
function frond(ctx, x, y, angle, length, bend) {
    const steps = 22;
    const step = length / steps;
    let px = x, py = y;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const a = angle + bend * t;
        const nx = px + Math.cos(a) * step, ny = py + Math.sin(a) * step;
        if (t > 0.08) {
            const reach = length * 0.3 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.04)), 0.65) + 6;
            for (const side of [-1, 1]) {
                const la = a + side * (1.02 - t * 0.28);
                ctx.moveTo(px, py);
                ctx.lineTo(px + Math.cos(la) * reach, py + Math.sin(la) * reach);
                ctx.lineTo(nx, ny);
                ctx.closePath();
            }
        }
        px = nx;
        py = ny;
    }
}
function palmShadow(ctx, cx, cy, size, turn, alpha) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(size / 600, size / 600);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#7fd0b8';
    ctx.beginPath();
    for (let i = 0; i < 8; i++)
        frond(ctx, 0, 0, turn + (i / 8) * Math.PI * 2 + (i % 2 ? 0.16 : -0.1), 210 + ((i * 37) % 70), ((i % 3) - 1) * 0.5);
    ctx.fill();
    ctx.restore();
}

/** The card itself: deep sea green, a wash of teal from the top left, a palm shadow in the top right corner. */
function base(ctx) {
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 40);
    ctx.clip();
    const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
    g.addColorStop(0, '#11292c');
    g.addColorStop(0.45, '#0b1a1c');
    g.addColorStop(1, '#081315');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(0, 0, 10, 0, 0, 760);
    glow.addColorStop(0, 'rgba(47,150,143,0.34)');
    glow.addColorStop(1, 'rgba(47,150,143,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    const warm = ctx.createRadialGradient(W, 0, 10, W, 0, 520);
    warm.addColorStop(0, 'rgba(246,231,174,0.10)');
    warm.addColorStop(1, 'rgba(246,231,174,0)');
    ctx.fillStyle = warm;
    ctx.fillRect(0, 0, W, H);
    palmShadow(ctx, W - 90, 10, 460, 0.5, 0.07);
    palmShadow(ctx, 40, H + 30, 420, 2.4, 0.045);
    ctx.restore();
    box(ctx, 0.75, 0.75, W - 1.5, H - 1.5, 40, null, 'rgba(190,240,225,0.14)', 1.5);
}

async function picture(ctx, source, x, y, size, radius, fallback) {
    const img = source ? await loadImage(source, { cache: false }).catch(() => null) : null;
    ctx.save();
    roundRectPath(ctx, x, y, size, size, radius);
    ctx.clip();
    if (img) {
        const s = Math.max(size / img.width, size / img.height);
        ctx.drawImage(img, x + (size - img.width * s) / 2, y + (size - img.height * s) / 2, img.width * s, img.height * s);
    }
    else {
        ctx.fillStyle = '#1b3a3d';
        ctx.fillRect(x, y, size, size);
        T(ctx, [...String(fallback ?? '?').replace(/^[#@]/, '')][0]?.toUpperCase() ?? '?', x + size / 2, y + size * 0.66, F(size * 0.44, 600), C.soft, 'center');
    }
    ctx.restore();
}

/** The top of every board: the picture, the title, a grey line under it, and the dates on the right. */
async function header(ctx, d, emoji) {
    await picture(ctx, d.icon, PAD, PAD - 2, 58, 17, d.title);
    box(ctx, PAD + 0.5, PAD - 1.5, 57, 57, 17, null, 'rgba(255,255,255,0.14)');
    const rangeW = d.range ? T(ctx, d.range, W - PAD, PAD + 30, F(21, 500), C.mute, 'right') : 0;
    const x = PAD + 78;
    const room = W - PAD - rangeW - 30 - x;
    drawRichText(ctx, ellipsizeRich(F(37, 600), 37, d.title ?? '', room), x, PAD + 32, { font: F(37, 600), size: 37, colour: C.text, emoji });
    runs(ctx, x, PAD + 58, (d.sub ?? []).map(([t, bold]) => [t, F(16.5, bold ? 600 : 400), bold ? C.soft : C.mute]));
}

let brandMark;
async function footer(ctx, d) {
    const y = H - 38;
    runs(ctx, PAD, y, [
        ['Lookback ', F(16.5), C.mute], [d.lookback ?? '', F(16.5, 600), C.soft],
        ['   •   ', F(16.5), C.dim], ['Timezone ', F(16.5), C.mute], ['UTC', F(16.5, 600), C.soft],
    ]);
    brandMark ??= await readFile(BRAND).catch(() => null);
    const w = T(ctx, 'rival', W - PAD, y, F(18, 600), C.soft, 'right');
    if (brandMark) {
        await picture(ctx, brandMark, W - PAD - w - 40, y - 23, 30, 15, 'b');
        ctx.save();
        ctx.beginPath();
        ctx.arc(W - PAD - w - 25, y - 8, 15, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.2)';
        ctx.stroke();
        ctx.restore();
    }
}

/** A round number at or above `v` that splits into four or five even steps. */
function niceMax(v) {
    if (!(v > 0))
        return { max: 4, step: 1 };
    // Four or five steps, whichever ends nearer the top value.
    const pick = (div) => {
        const rough = v / div;
        const pow = Math.pow(10, Math.floor(Math.log10(rough)));
        const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? 10 * pow;
        return { max: Math.ceil(v / step) * step, step };
    };
    const a = pick(4), b = pick(5);
    return b.max < a.max ? b : a;
}

/**
 * Bars for each day. `dates` are ISO days (the last one is today), `values` one per date.
 * opts: tick(v) formats the axis; peak(v) the figure over the tallest bar; avg (a number) draws the dashed line.
 */
function barChart(ctx, x, y, w, h, dates, values, { tick = num, peak = num, avg = null, avgLabel = null } = {}) {
    const gutter = 58;
    const foot = 30;
    const px = x + gutter, pw = w - gutter, ph = h - foot;
    const top = Math.max(...values, avg ?? 0, 0);
    // A little headroom, so the figure over the tallest bar has somewhere to sit.
    const { max, step } = niceMax(top * 1.14);
    for (let v = 0; v <= max + step / 2; v += step) {
        const gy = y + ph - (v / max) * ph;
        ctx.save();
        ctx.strokeStyle = v === 0 ? 'rgba(190,240,225,0.16)' : C.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, Math.round(gy) + 0.5);
        ctx.lineTo(px + pw, Math.round(gy) + 0.5);
        ctx.stroke();
        ctx.restore();
        T(ctx, tick(v), px - 12, gy + 5, F(15), C.mute, 'right');
    }
    const n = values.length;
    const slot = pw / Math.max(n, 1);
    const bw = Math.max(3, Math.min(26, slot * 0.64));
    const peakIdx = top > 0 ? values.indexOf(Math.max(...values)) : -1;
    values.forEach((v, i) => {
        if (!(v > 0))
            return;
        const bh = Math.max(3, (v / max) * ph);
        const bx = px + slot * i + (slot - bw) / 2;
        ctx.save();
        ctx.fillStyle = i === peakIdx ? C.mint : C.bar;
        roundRectPath(ctx, bx, y + ph - bh, bw, bh, Math.min(5, bw / 2));
        ctx.fill();
        // Square the foot of the bar so it stands on the line.
        ctx.fillRect(bx, y + ph - Math.min(bh, 5), bw, Math.min(bh, 5));
        ctx.restore();
    });
    if (avg != null && avg > 0) {
        const ay = Math.round(y + ph - (avg / max) * ph) + 0.5;
        ctx.save();
        ctx.setLineDash([6, 6]);
        ctx.strokeStyle = 'rgba(246,231,174,0.7)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(px, ay);
        ctx.lineTo(px + pw, ay);
        ctx.stroke();
        ctx.restore();
        if (avgLabel) {
            // On a dark tab at the start of the line, clear of the tall bars.
            const lw = widthOf(ctx, avgLabel, F(14.5, 600));
            box(ctx, px + 8, ay - 13, lw + 18, 26, 13, '#0d2225', 'rgba(246,231,174,0.45)');
            T(ctx, avgLabel, px + 17, ay + 5, F(14.5, 600), C.sand);
        }
    }
    if (peakIdx >= 0) {
        const bx = px + slot * peakIdx + slot / 2;
        const by = y + ph - (values[peakIdx] / max) * ph - 10;
        const parts = [[peak(values[peakIdx]), F(16, 600), C.text], [`  ${peakIdx === n - 1 ? 'Today' : shortDate(dates[peakIdx])}`, F(16), C.mute]];
        const total = parts.reduce((s, [t, f]) => s + widthOf(ctx, t, f), 0);
        const left = Math.max(px, Math.min(px + pw - total, bx - total / 2));
        runs(ctx, left, Math.max(y + 14, by), parts);
    }
    // Five dates along the foot; the last one is today.
    const marks = n <= 5 ? values.map((_, i) => i) : [0, Math.round((n - 1) / 4), Math.round((n - 1) / 2), Math.round(((n - 1) * 3) / 4), n - 1];
    [...new Set(marks)].forEach((i) => {
        const cx = px + slot * i + slot / 2;
        const align = i === 0 ? 'left' : i === n - 1 ? 'right' : 'center';
        T(ctx, i === n - 1 ? 'Today' : shortDate(dates[i]), i === 0 ? px + 4 : i === n - 1 ? px + pw - 4 : cx, y + h - 6, F(15), C.mute, align);
    });
}

/** Small bars on a line, the tallest lit. */
function miniBars(ctx, x, y, w, h, values) {
    const top = Math.max(...values, 0);
    const n = values.length;
    const slot = w / Math.max(n, 1);
    const bw = Math.max(2.5, Math.min(9, slot * 0.6));
    ctx.save();
    ctx.strokeStyle = 'rgba(190,240,225,0.16)';
    ctx.beginPath();
    ctx.moveTo(x, y + h + 0.5);
    ctx.lineTo(x + w, y + h + 0.5);
    ctx.stroke();
    const peak = top > 0 ? values.indexOf(top) : -1;
    values.forEach((v, i) => {
        if (!(v > 0))
            return;
        const bh = Math.max(2, (v / top) * h);
        ctx.fillStyle = i === peak ? C.mint : C.bar;
        roundRectPath(ctx, x + slot * i + (slot - bw) / 2, y + h - bh, bw, bh, 2);
        ctx.fill();
    });
    ctx.restore();
}

/** Twenty-four capsules, one per hour, brighter the busier it was; the busiest in mint. */
function hourStrip(ctx, x, y, w, h, hours, { labels = true } = {}) {
    const gap = 4;
    const cw = (w - gap * 23) / 24;
    const top = Math.max(...hours, 0);
    const peak = top > 0 ? hours.indexOf(top) : -1;
    hours.forEach((v, i) => {
        const t = top > 0 ? v / top : 0;
        const fill = i === peak ? C.mint : `rgba(127,208,184,${(0.12 + t * 0.42).toFixed(3)})`;
        box(ctx, x + i * (cw + gap), y, cw, h, Math.min(5, cw / 2), fill);
    });
    if (labels) {
        [[0, '12 AM'], [6, '6 AM'], [12, '12 PM'], [18, '6 PM']].forEach(([i, t]) => T(ctx, t, x + i * (cw + gap), y + h + 24, F(14.5), C.mute));
    }
}

/** One capsule per day: filled when the day counts, an outline when it does not. */
function dayStrip(ctx, x, y, w, h, flags) {
    const n = flags.length;
    const gap = n > 60 ? 1.5 : n > 35 ? 2.5 : 4;
    const cw = Math.max(2, (w - gap * (n - 1)) / n);
    flags.forEach((on, i) => {
        if (on)
            box(ctx, x + i * (cw + gap), y, cw, h, Math.min(4, cw / 2), C.mint);
        else
            box(ctx, x + i * (cw + gap) + 0.5, y + 0.5, cw - 1, h - 1, Math.min(4, cw / 2), null, 'rgba(190,240,225,0.2)');
    });
}

function progress(ctx, x, y, w, frac, h = 6, colour = C.mint) {
    box(ctx, x, y, w, h, h / 2, C.track);
    const f = Math.max(0, Math.min(1, frac));
    if (f > 0)
        box(ctx, x, y, Math.max(h, w * f), h, h / 2, colour);
}

const none = (ctx, x, y, text) => T(ctx, text, x, y, F(16), C.dim);

/* ------------------------------------------------------------- the boards */

async function start(d, names = []) {
    await canvasLib();
    const emoji = await preloadEmojiFor(d.title ?? '', names.map((n) => String(n ?? '')));
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    base(ctx);
    await header(ctx, d, emoji);
    return { canvas, ctx, emoji };
}

function busiestHour(ctx, x, y, w, h, hours, { share = false } = {}) {
    panel(ctx, x, y, w, h);
    label(ctx, 'Busiest Hour', x + 24, y + 40);
    const total = (hours ?? []).reduce((a, b) => a + b, 0);
    if (!hours || total <= 0) {
        T(ctx, '—', x + 24, y + 92, F(34, 600), C.text);
        none(ctx, x + 24, y + 124, 'Counting from now on.');
        hourStrip(ctx, x + 24, y + h - (share ? 62 : 84), w - 48, share ? 30 : 40, new Array(24).fill(0), { labels: !share || h > 170 });
        return;
    }
    const top = Math.max(...hours);
    const peak = hours.indexOf(top);
    T(ctx, hourName(peak), x + 24, y + 92, F(34, 600), C.text);
    if (share)
        runs(ctx, x + w - 24, y + 90, [[pct(top / total), F(16.5, 600), C.soft], [' of messages', F(16.5), C.mute]], 'right');
    else {
        const low = hours.indexOf(Math.min(...hours));
        runs(ctx, x + w - 24, y + 90, [['quietest ', F(16.5), C.mute], [hourName(low), F(16.5, 600), C.soft]], 'right');
    }
    hourStrip(ctx, x + 24, y + (share ? 108 : 114), w - 48, share ? 30 : 40, hours);
}

/**
 * `stats server`.
 * d: icon, title, sub, range, lookback, dates[], messages[], last7, today, voice[] (hours per day), voiceMembers,
 *    members, active, topMembers [{ name, avatar, value }], topChannels [{ name, value }], hours[24] | null
 */
export async function renderServerBoard(d) {
    const { canvas, ctx, emoji } = await start(d, [...(d.topMembers ?? []).map((m) => m.name), ...(d.topChannels ?? []).map((c) => c.name)]);
    const total = d.messages.reduce((a, b) => a + b, 0);
    // Messages.
    const mx = PAD, my = 140, mw = 772, mh = 346;
    panel(ctx, mx, my, mw, mh, { lit: true });
    label(ctx, 'Messages', mx + 24, my + 40);
    T(ctx, num(total), mx + 22, my + 116, F(70, 600), C.mintHi);
    let rx = mx + mw - 24;
    for (const [value, name] of [[num(d.today ?? 0), 'Today'], [num(d.last7 ?? 0), 'Last 7 days']]) {
        const w = Math.max(T(ctx, value, rx, my + 88, F(24, 600), C.text, 'right'), T(ctx, name, rx, my + 114, F(16), C.mute, 'right'));
        rx -= w + 34;
    }
    barChart(ctx, mx + 24, my + 138, mw - 48, mh - 156, d.dates, d.messages);
    // Voice.
    const vx = mx + mw + GAP, vw = W - PAD - vx;
    panel(ctx, vx, my, vw, 180);
    label(ctx, 'Voice', vx + 24, my + 40);
    const voiceTotal = d.voice.reduce((a, b) => a + b, 0);
    runs(ctx, vx + 24, my + 112, [[hrs(voiceTotal), F(34, 600), C.text], [' hours', F(19), C.mute]]);
    runs(ctx, vx + 24, my + 144, [[num(d.voiceMembers ?? 0), F(16.5, 600), C.soft], [` member${d.voiceMembers === 1 ? '' : 's'} in voice`, F(16.5), C.mute]]);
    miniBars(ctx, vx + vw - 24 - 160, my + 78, 160, 66, d.voice);
    // Members.
    const ey = my + 180 + GAP, eh = mh - 180 - GAP;
    panel(ctx, vx, ey, vw, eh);
    label(ctx, 'Members', vx + 24, ey + 40, `${num(d.active ?? 0)} active`, vx + vw - 24);
    T(ctx, d.members == null ? '—' : num(d.members), vx + 24, ey + 92, F(34, 600), C.text);
    T(ctx, 'in the server now', vx + 24, ey + 122, F(16.5), C.mute);
    // The bottom row.
    const by = my + mh + GAP, bh = H - 99 - by;
    const w1 = 422, w2 = 422, w3 = W - PAD * 2 - w1 - w2 - GAP * 2;
    // Top members.
    panel(ctx, PAD, by, w1, bh);
    label(ctx, 'Top Members', PAD + 24, by + 40, 'messages', PAD + w1 - 24);
    const people = (d.topMembers ?? []).slice(0, 3);
    if (!people.length)
        none(ctx, PAD + 24, by + 84, 'Nobody has talked in this window yet.');
    const lead = Math.max(...people.map((p) => p.value), 1);
    for (const [i, p] of people.entries()) {
        const ry = by + 60 + i * 47;
        await picture(ctx, p.avatar, PAD + 24, ry, 30, 15, p.name);
        const vw2 = T(ctx, num(p.value), PAD + w1 - 24, ry + 22, F(20, 600), C.text, 'right');
        drawRichText(ctx, ellipsizeRich(F(20, 500), 20, p.name, w1 - 48 - 44 - vw2 - 14), PAD + 68, ry + 22, { font: F(20, 500), size: 20, colour: C.text, emoji });
        progress(ctx, PAD + 68, ry + 33, w1 - 24 - 68, p.value / lead, 5, '#5a9c98');
    }
    // Top channels.
    const cx = PAD + w1 + GAP;
    panel(ctx, cx, by, w2, bh);
    label(ctx, 'Top Channels', cx + 24, by + 40, 'share of messages', cx + w2 - 24);
    const chans = (d.topChannels ?? []).slice(0, 2);
    const ccx = cx + 86, ccy = by + 128, r = 55;
    ctx.save();
    ctx.lineWidth = 17;
    ctx.strokeStyle = C.track;
    ctx.beginPath();
    ctx.arc(ccx, ccy, r, 0, Math.PI * 2);
    ctx.stroke();
    let at = -Math.PI / 2;
    const tints = [C.mint, '#4f8f8c'];
    chans.forEach((c, i) => {
        const share = total > 0 ? c.value / total : 0;
        if (share <= 0)
            return;
        ctx.strokeStyle = tints[i];
        ctx.beginPath();
        ctx.arc(ccx, ccy, r, at + 0.03, at + share * Math.PI * 2 - 0.03);
        ctx.stroke();
        at += share * Math.PI * 2;
    });
    ctx.restore();
    T(ctx, chans.length && total > 0 ? `${Math.round((chans.reduce((a, c) => a + c.value, 0) / total) * 100)}%` : '—', ccx, ccy + 8, F(22, 600), C.text, 'center');
    if (!chans.length)
        none(ctx, cx + 172, by + 132, 'No messages yet.');
    chans.forEach((c, i) => {
        const ly = by + 96 + i * 64;
        box(ctx, cx + 172, ly - 12, 11, 11, 3, tints[i]);
        drawRichText(ctx, ellipsizeRich(F(20, 500), 20, c.name, w2 - 172 - 24 - 22), cx + 193, ly, { font: F(20, 500), size: 20, colour: C.text, emoji });
        runs(ctx, cx + 172, ly + 27, [[num(c.value), F(16.5, 600), C.soft], [`  •  ${pct(total > 0 ? c.value / total : 0)}`, F(16.5), C.mute]]);
    });
    // Busiest hour.
    busiestHour(ctx, cx + w2 + GAP, by, w3, bh, d.hours);
    await footer(ctx, d);
    return toPng(canvas);
}

/** A day's figure against the daily average: the value, "N× the daily average", and a bar with the average marked. */
function dayPanel(ctx, x, y, w, h, title, when, value, avg, top) {
    panel(ctx, x, y, w, h);
    label(ctx, title, x + 24, y + 40, when, x + w - 24);
    T(ctx, value == null ? '—' : num(value), x + 24, y + 96, F(34, 600), C.text);
    if (value == null)
        return;
    const times = avg > 0 ? value / avg : 0;
    runs(ctx, x + 24, y + 126, [[`${times > 0 && times < 0.1 ? times.toFixed(2) : times.toFixed(1)}×`, F(16.5, 600), C.soft], [' the daily average', F(16.5), C.mute]]);
    const bx = x + 24, bw = w - 48, byy = y + 144;
    progress(ctx, bx, byy, bw, top > 0 ? value / top : 0, 6);
    if (avg > 0 && top > 0) {
        const ax = bx + Math.min(1, avg / top) * bw;
        ctx.save();
        ctx.fillStyle = C.sand;
        ctx.fillRect(Math.round(ax) - 1, byy - 5, 2, 16);
        ctx.restore();
        T(ctx, 'avg', Math.max(bx + 14, Math.min(bx + bw - 14, ax)), byy + 28, F(14), C.mute, 'center');
    }
}

/**
 * `stats messages`.
 * d: icon, title, sub, range, lookback, dates[], messages[], active, hours[24] | null
 */
export async function renderMessagesBoard(d) {
    const { canvas, ctx } = await start(d);
    const total = d.messages.reduce((a, b) => a + b, 0);
    const days = Math.max(d.messages.length, 1);
    const avg = total / days;
    const mx = PAD, my = 140, mw = 852, mh = H - 99 - my;
    panel(ctx, mx, my, mw, mh, { lit: true });
    label(ctx, 'Messages', mx + 24, my + 40);
    T(ctx, num(total), mx + 22, my + 116, F(70, 600), C.mintHi);
    runs(ctx, mx + 24, my + 150, [
        [num(avg), F(17, 600), C.soft], [' a day on average', F(17), C.mute], ['   •   ', F(17), C.dim],
        [num(d.active ?? 0), F(17, 600), C.soft], [` active member${d.active === 1 ? '' : 's'}`, F(17), C.mute],
    ]);
    barChart(ctx, mx + 24, my + 180, mw - 48, mh - 204, d.dates, d.messages, { avg, avgLabel: `average ${num(avg)}` });
    const rx = mx + mw + GAP, rw = W - PAD - rx;
    const top = Math.max(...d.messages, 0);
    const hi = total > 0 ? d.messages.indexOf(top) : -1;
    const low = total > 0 ? d.messages.indexOf(Math.min(...d.messages)) : -1;
    const ph = 184;
    const when = (i) => (i < 0 ? null : i === d.dates.length - 1 ? 'Today' : shortDate(d.dates[i]));
    dayPanel(ctx, rx, my, rw, ph, 'Busiest Day', when(hi), hi < 0 ? null : d.messages[hi], avg, top);
    dayPanel(ctx, rx, my + ph + GAP, rw, ph, 'Quietest Day', when(low), low < 0 ? null : d.messages[low], avg, top);
    busiestHour(ctx, rx, my + (ph + GAP) * 2, rw, mh - (ph + GAP) * 2, d.hours, { share: true });
    await footer(ctx, d);
    return toPng(canvas);
}

/**
 * `stats voice`.
 * d: icon, title, sub, range, lookback, dates[], voice[] (hours per day), voiceMembers,
 *    top { name, avatar, hours } | null
 */
export async function renderVoiceBoard(d) {
    const { canvas, ctx, emoji } = await start(d, [d.top?.name]);
    const total = d.voice.reduce((a, b) => a + b, 0);
    const days = Math.max(d.voice.length, 1);
    const mx = PAD, my = 140, mw = W - PAD * 2, mh = 366;
    panel(ctx, mx, my, mw, mh, { lit: true });
    label(ctx, 'Voice Hours', mx + 24, my + 40);
    runs(ctx, mx + 22, my + 116, [[hrs(total), F(70, 600), C.mintHi], [' hours', F(24), C.mute]]);
    let rx = mx + mw - 24;
    for (const [value, name] of [[num(d.voiceMembers ?? 0), `member${d.voiceMembers === 1 ? '' : 's'} in voice`], [`${hrs(total / days)} h`, 'a day on average']]) {
        const w = Math.max(T(ctx, value, rx, my + 88, F(24, 600), C.text, 'right'), T(ctx, name, rx, my + 114, F(16), C.mute, 'right'));
        rx -= w + 40;
    }
    barChart(ctx, mx + 24, my + 140, mw - 48, mh - 158, d.dates, d.voice, { tick: (v) => `${Number(v.toFixed(2))} h`, peak: (v) => `${hrs(v)} h` });
    const by = my + mh + GAP, bh = H - 99 - by;
    const w1 = 474, w2 = 382, w3 = W - PAD * 2 - w1 - w2 - GAP * 2;
    // Days with voice: three minutes or more counts.
    const flags = d.voice.map((h) => h >= 0.05);
    panel(ctx, PAD, by, w1, bh);
    label(ctx, 'Days with Voice', PAD + 24, by + 40, '3 minutes or more', PAD + w1 - 24);
    runs(ctx, PAD + 24, by + 96, [[`${flags.filter(Boolean).length} of ${flags.length}`, F(34, 600), C.text], [' days', F(19), C.mute]]);
    dayStrip(ctx, PAD + 24, by + bh - 62, w1 - 48, 34, flags);
    // Top member.
    const tx = PAD + w1 + GAP;
    panel(ctx, tx, by, w2, bh);
    label(ctx, 'Top Member', tx + 24, by + 40, 'voice hours', tx + w2 - 24);
    if (d.top && d.top.hours > 0) {
        await picture(ctx, d.top.avatar, tx + 24, by + 62, 82, 41, d.top.name);
        drawRichText(ctx, ellipsizeRich(F(21, 500), 21, d.top.name, w2 - 130 - 24), tx + 128, by + 86, { font: F(21, 500), size: 21, colour: C.text, emoji });
        T(ctx, `${hrs(d.top.hours)} h`, tx + 128, by + 130, F(34, 600), C.text);
        runs(ctx, tx + 24, by + bh - 24, [[pct(total > 0 ? d.top.hours / total : 0), F(16.5, 600), C.soft], [' of all voice time', F(16.5), C.mute]]);
    }
    else {
        T(ctx, '—', tx + 24, by + 96, F(34, 600), C.text);
        none(ctx, tx + 24, by + 128, 'Nobody has been in voice in this window.');
    }
    // Five busiest days.
    const fx = tx + w2 + GAP;
    panel(ctx, fx, by, w3, bh);
    label(ctx, 'Five Busiest Days', fx + 24, by + 40);
    const sorted = [...d.voice].sort((a, b) => b - a);
    const five = sorted.slice(0, 5).reduce((a, b) => a + b, 0);
    runs(ctx, fx + 24, by + 96, [[total > 0 ? `${Math.round((five / total) * 100)}%` : '—', F(34, 600), C.text], [total > 0 ? ' of voice' : '', F(19), C.mute]]);
    miniBars(ctx, fx + 24, by + bh - 82, w3 - 48, 56, sorted.slice(0, Math.min(sorted.length, 30)));
    await footer(ctx, d);
    return toPng(canvas);
}

/**
 * `stats user`.
 * d: icon (their picture), title (their name), sub, range, lookback, days (in the lookback),
 *    total, today, last7, share (0..1 of the server's messages),
 *    calendar [{ date, n }] (35 days ending today), active (days with a message in the lookback), streak, best,
 *    rank { messages, voice, activeDays, of }, voiceHours, longest (hours | null), voice[] (hours per day),
 *    channels [{ name, value }], milestone { total, next, perDay } | null
 */
export async function renderMemberBoard(d) {
    const { canvas, ctx, emoji } = await start(d, (d.channels ?? []).map((c) => c.name));
    // Messages and the calendar.
    const mx = PAD, my = 140, mw = 450, mh = H - 99 - my;
    panel(ctx, mx, my, mw, mh, { lit: true });
    label(ctx, 'Messages', mx + 24, my + 40);
    T(ctx, num(d.total), mx + 22, my + 108, F(62, 600), C.mintHi);
    runs(ctx, mx + 24, my + 140, [
        [num(d.today ?? 0), F(15.5, 600), C.soft], [' today', F(15.5), C.mute], ['  •  ', F(15.5), C.dim],
        [num(d.last7 ?? 0), F(15.5, 600), C.soft], [' last 7 days', F(15.5), C.mute], ['  •  ', F(15.5), C.dim],
        [pct(d.share ?? 0), F(15.5, 600), C.soft], [' of server', F(15.5), C.mute],
    ]);
    const cell = 50, ch = 40, cg = 8;
    const gx = mx + (mw - (cell * 7 + cg * 6)) / 2;
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach((n, i) => T(ctx, n, gx + i * (cell + cg) + cell / 2, my + 182, F(14.5), C.mute, 'center'));
    const cal = d.calendar ?? [];
    const peak = Math.max(...cal.map((c) => c.n), 0);
    // Monday is column 0. The first cell's column comes from its weekday.
    const first = cal.length ? (new Date(`${cal[0].date}T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
    cal.forEach((c, i) => {
        const slot = first + i;
        const x = gx + (slot % 7) * (cell + cg);
        const y = my + 196 + Math.floor(slot / 7) * (ch + cg);
        const day = Number(c.date.slice(8, 10));
        if (c.n > 0 && c.n === peak) {
            box(ctx, x, y, cell, ch, 11, C.mint);
            T(ctx, day, x + 9, y + 18, F(13.5, 600), C.ink);
        }
        else if (c.n > 0) {
            const t = peak > 0 ? c.n / peak : 0;
            box(ctx, x, y, cell, ch, 11, `rgba(127,208,184,${(0.16 + t * 0.4).toFixed(3)})`);
            T(ctx, day, x + 9, y + 18, F(13.5, 500), C.text);
        }
        else {
            box(ctx, x + 0.5, y + 0.5, cell - 1, ch - 1, 11, 'rgba(8,24,26,0.35)', 'rgba(190,240,225,0.16)');
            T(ctx, day, x + 9, y + 18, F(13.5), C.soft);
        }
    });
    const rows = Math.max(1, Math.ceil((first + cal.length) / 7));
    const ly = my + 196 + rows * (ch + cg) + 16;
    let lx = gx;
    box(ctx, lx + 0.5, ly - 10.5, 11, 11, 3, null, 'rgba(190,240,225,0.3)');
    lx += 18 + T(ctx, 'no messages', lx + 18, ly, F(14), C.mute) + 22;
    [0.2, 0.36, 0.56].forEach((a, i) => box(ctx, lx + i * 15, ly - 11, 12, 12, 3, `rgba(127,208,184,${a})`));
    lx += 50 + T(ctx, 'more', lx + 50, ly, F(14), C.mute) + 22;
    box(ctx, lx, ly - 11, 12, 12, 3, C.mint);
    runs(ctx, lx + 19, ly, [['peak ', F(14), C.mute], [num(peak), F(14, 600), C.soft]]);
    const sy = my + mh - 62;
    T(ctx, `${num(d.active ?? 0)} of ${num(d.days)}`, mx + 24, sy, F(25, 600), C.text);
    T(ctx, 'days active', mx + 24, sy + 26, F(15.5), C.mute);
    ctx.save();
    ctx.fillStyle = C.line;
    ctx.fillRect(mx + mw / 2, sy - 26, 1, 58);
    ctx.restore();
    T(ctx, `${num(d.streak ?? 0)} day${d.streak === 1 ? '' : 's'}`, mx + mw / 2 + 24, sy, F(25, 600), C.text);
    runs(ctx, mx + mw / 2 + 24, sy + 26, [['streak  •  best ', F(15.5), C.mute], [num(d.best ?? 0), F(15.5, 600), C.soft]]);
    // Server rank.
    const rx = mx + mw + GAP, rw = W - PAD - rx, rh = 168;
    panel(ctx, rx, my, rw, rh);
    label(ctx, 'Server Rank', rx + 24, my + 40, d.rank?.of ? `of ${num(d.rank.of)} member${d.rank.of === 1 ? '' : 's'}` : null, rx + rw - 24);
    const col = (rw - 48) / 3;
    const top = d.rank?.messages && d.rank?.of ? `top ${pct(d.rank.messages / d.rank.of)}` : null;
    [['Messages', d.rank?.messages, top], ['Voice', d.rank?.voice, null], ['Active Days', d.rank?.activeDays, null]].forEach(([name, value, extra], i) => {
        const x = rx + 24 + col * i + (i ? 24 : 0);
        if (i) {
            ctx.save();
            ctx.fillStyle = C.line;
            ctx.fillRect(rx + 24 + col * i, my + 62, 1, 84);
            ctx.restore();
        }
        if (value)
            T(ctx, `#${num(value)}`, x, my + 104, F(34, 600), i === 0 ? C.text : C.mintHi);
        else
            T(ctx, '—', x, my + 104, F(34, 600), C.dim);
        runs(ctx, x, my + 136, [[name, F(16, 600), C.soft], extra ? [`  •  ${extra}`, F(16), C.mute] : null]);
    });
    // Voice.
    const vy = my + rh + GAP, vh = 226, half = (rw - GAP) / 2;
    panel(ctx, rx, vy, half, vh);
    label(ctx, 'Voice', rx + 24, vy + 40);
    runs(ctx, rx + 24, vy + 92, [[hrs(d.voiceHours ?? 0), F(34, 600), C.text], [' hours', F(19), C.mute]]);
    runs(ctx, rx + 24, vy + 122, [['Longest session ', F(16), C.mute], [d.longest == null ? '—' : `${hrs(d.longest)} h`, F(16, 600), C.soft]]);
    miniBars(ctx, rx + 24, vy + 148, half - 48, 52, d.voice ?? []);
    // Top channels.
    const tx = rx + half + GAP;
    panel(ctx, tx, vy, half, vh);
    label(ctx, 'Top Channels', tx + 24, vy + 40, 'messages', tx + half - 24);
    const chans = (d.channels ?? []).slice(0, 3);
    if (!chans.length)
        none(ctx, tx + 24, vy + 84, 'No messages in this window.');
    const lead = Math.max(...chans.map((c) => c.value), 1);
    chans.forEach((c, i) => {
        const y = vy + 80 + i * 48;
        const w = T(ctx, num(c.value), tx + half - 24, y, F(19, 600), C.text, 'right');
        drawRichText(ctx, ellipsizeRich(F(19, 500), 19, `#${c.name}`, half - 48 - w - 14), tx + 24, y, { font: F(19, 500), size: 19, colour: C.text, emoji });
        progress(ctx, tx + 24, y + 12, half - 48, c.value / lead, 5, '#5a9c98');
    });
    // Next milestone.
    const ny = vy + vh + GAP, nh = H - 99 - ny;
    panel(ctx, rx, ny, rw, nh);
    const m = d.milestone;
    label(ctx, 'Next Milestone', rx + 24, ny + 40, m ? `${num(m.next)} messages` : null, rx + rw - 24);
    if (m) {
        const lw = runs(ctx, rx + 24, ny + 96, [[num(m.total), F(34, 600), C.text], [' total', F(19), C.mute]]);
        const right = runs(ctx, rx + rw - 24, ny + 92, [[num(Math.max(0, m.next - m.total)), F(17, 600), C.soft], [' to go', F(17), C.mute]], 'right');
        progress(ctx, rx + 24 + lw + 26, ny + 82, rw - 48 - lw - 26 - right - 26, m.next > 0 ? m.total / m.next : 0, 6);
        const left = Math.max(0, m.next - m.total);
        if (m.perDay > 0)
            runs(ctx, rx + 24, ny + nh - 24, [['about ', F(16), C.mute], [`${num(Math.max(1, Math.ceil(left / m.perDay)))} day${Math.ceil(left / m.perDay) === 1 ? '' : 's'}`, F(16, 600), C.soft], [' at this pace', F(16), C.mute]]);
        else
            T(ctx, 'no messages in this window to set a pace', rx + 24, ny + nh - 24, F(16), C.mute);
    }
    else
        none(ctx, rx + 24, ny + 90, 'Not known yet.');
    await footer(ctx, d);
    return toPng(canvas);
}

/** For callers that fit names themselves. */
export { measureRich };
