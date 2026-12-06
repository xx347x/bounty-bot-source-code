/**
 * The server activity cards (`/activity server`, messages, voice, reactions, growth, channel),
 * in bounty's own look: the same near-black, rounded, monochrome style as rival.cx and the
 * poll cards. Header with the server's icon and the lookback, a row of figures, one smooth
 * chart, then ranked lists with a bar under each name showing how far behind #1 it is.
 *
 *   renderTopStats(d)  the overview
 *   renderActivity(d)  every other view
 *
 * Drawn at 900 pt wide and 2x, so text stays sharp when Discord scales the picture down.
 */
import { canvasLib, fontString, loadImage, newCanvas, roundRectPath, toPng } from '../../core/canvaskit.js';
import { drawRichText, ellipsizeRich, measureRich, preloadEmojiFor } from '../../core/socialkit.js';

const W = 900;
const SCALE = 2;
const PAD = 28;
const GAP = 12;
const FAMILY = 'BountySans, "Noto Sans", Arial, sans-serif';
const F = (size, weight = 400) => fontString(FAMILY, size, { weight });
const C = {
    text: '#f2f2f4', soft: '#c9c9cf', mute: '#8d8d93', dim: '#5f5f66',
    panel: '#121215', line: 'rgba(255,255,255,0.07)', grid: 'rgba(255,255,255,0.05)',
    up: '#7fe0a6', down: '#ff9090', s1: '#ececee', s2: '#8d8d93',
};

/* ----------------------------------------------------------------- bits */

const num = (v) => Math.round(Number(v) || 0).toLocaleString('en-GB');
function compact(v) {
    const n = Math.abs(v);
    if (n >= 1e6)
        return `${(v / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
    if (n >= 1e3)
        return `${(v / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`;
    return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
/** A row's number for its bar: `raw` when given, else read back from the shown value ("1h 20m", "3,402"). */
function rawOf(row) {
    if (Number.isFinite(row.raw))
        return row.raw;
    const s = String(row.value ?? '');
    const hm = s.match(/(?:(\d+)h)?\s*(?:(\d+)m)?/);
    if (/\dh|\dm\b/.test(s) && hm)
        return (Number(hm[1] ?? 0) * 60 + Number(hm[2] ?? 0)) * 60;
    return Number(s.replace(/[^\d.-]/g, '')) || 0;
}

function panel(ctx, x, y, w, h, r = 20) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = C.panel;
    ctx.fill();
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
}

function textAt(ctx, str, x, y, font, colour, align = 'left') {
    ctx.save();
    ctx.font = font;
    ctx.fillStyle = colour;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(str, x, y);
    ctx.restore();
}

function chip(ctx, label, rightX, y, { light = false } = {}) {
    const font = F(13, 600);
    const w = measureRich(font, 13, label) + 26;
    const x = rightX - w;
    ctx.save();
    roundRectPath(ctx, x, y, w, 30, 15);
    if (light) {
        const g = ctx.createLinearGradient(0, y, 0, y + 30);
        g.addColorStop(0, '#ededf0');
        g.addColorStop(1, '#cfcfd4');
        ctx.fillStyle = g;
        ctx.fill();
    }
    else {
        ctx.fillStyle = '#16161a';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.stroke();
    }
    ctx.restore();
    textAt(ctx, label, x + 13, y + 20, font, light ? '#0a0a0c' : C.soft);
    return x;
}

/** The card itself: rounded, a soft top glow, and faint diagonal lines in the top corner. */
function base(ctx, h) {
    ctx.save();
    roundRectPath(ctx, 0.5, 0.5, W - 1, h - 1, 30);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#141417');
    g.addColorStop(0.35, '#0c0c0e');
    g.addColorStop(1, '#070708');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.clip();
    const glow = ctx.createRadialGradient(W * 0.85, -40, 10, W * 0.85, -40, 420);
    glow.addColorStop(0, 'rgba(255,255,255,0.07)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, 420);
    // Faint diagonal lines that fade out away from the top-right corner.
    const fadeLines = ctx.createRadialGradient(W, 0, 20, W, 0, 360);
    fadeLines.addColorStop(0, 'rgba(255,255,255,0.06)');
    fadeLines.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = fadeLines;
    ctx.lineWidth = 1.2;
    for (let i = -10; i < 30; i++) {
        ctx.beginPath();
        ctx.moveTo(W - 420 + i * 18, 0);
        ctx.lineTo(W - 420 + i * 18 + 220, 220);
        ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    roundRectPath(ctx, 0.5, 0.5, W - 1, h - 1, 30);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
}

async function header(ctx, { avatar, title, subtitle, initial, chips = [] }, emoji) {
    const size = 56;
    const img = avatar ? await loadImage(avatar, { cache: false }) : null;
    ctx.save();
    roundRectPath(ctx, PAD, PAD, size, size, 17);
    ctx.clip();
    if (img) {
        const s = Math.max(size / img.width, size / img.height);
        ctx.drawImage(img, PAD + (size - img.width * s) / 2, PAD + (size - img.height * s) / 2, img.width * s, img.height * s);
    }
    else {
        ctx.fillStyle = '#1c1c21';
        ctx.fillRect(PAD, PAD, size, size);
        textAt(ctx, [...String(initial ?? title ?? '?').replace(/^#/, '')][0]?.toUpperCase() ?? '?', PAD + size / 2, PAD + 37, F(24, 700), C.text, 'center');
    }
    ctx.restore();
    ctx.save();
    roundRectPath(ctx, PAD + 0.5, PAD + 0.5, size - 1, size - 1, 17);
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.stroke();
    ctx.restore();
    // Chips on the right first, so the title knows how much room it has.
    let right = W - PAD;
    chips.forEach((c, i) => {
        if (!c)
            return;
        right = chip(ctx, c, right, PAD + 2, { light: i === 0 }) - 8;
    });
    const x = PAD + size + 16;
    const room = right - x - 12;
    drawRichText(ctx, ellipsizeRich(F(25, 700), 25, title ?? '', room), x, PAD + 26, { font: F(25, 700), size: 25, colour: C.text, emoji });
    if (subtitle)
        drawRichText(ctx, ellipsizeRich(F(15), 15, subtitle, room), x, PAD + 50, { font: F(15), size: 15, colour: C.mute, emoji });
}

const TILE_H = 96;
function tiles(ctx, y, items) {
    const n = items.length;
    const w = (W - PAD * 2 - GAP * (n - 1)) / n;
    items.forEach((t, i) => {
        const x = PAD + i * (w + GAP);
        panel(ctx, x, y, w, TILE_H, 18);
        textAt(ctx, t.label, x + 18, y + 30, F(13.5, 500), C.mute);
        const big = n >= 4 ? 27 : 30;
        textAt(ctx, String(t.value), x + 18, y + 72, F(big, 700), C.text);
        if (t.note)
            textAt(ctx, t.note, x + w - 16, y + 30, F(12.5, 500), C.dim, 'right');
        const d = String(t.delta ?? '');
        if (d && d !== '0') {
            const up = !d.startsWith('-');
            const label = `${up ? '▲' : '▼'} ${d.replace(/^[+-]/, '')}`;
            ctx.save();
            ctx.font = F(big, 700);
            const vw = ctx.measureText(String(t.value)).width;
            ctx.restore();
            const fx = x + 18 + vw + 10;
            if (fx + 60 < x + w)
                textAt(ctx, label, fx, y + 70, F(13, 600), up ? C.up : C.down);
        }
    });
    return y + TILE_H;
}

/** Catmull-Rom style curve through the points, so the line is smooth but still passes every day. */
function smooth(ctx, pts) {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[i - 1] ?? pts[i];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[i + 2] ?? p2;
        const t = 0.18;
        ctx.bezierCurveTo(p1[0] + (p2[0] - p0[0]) * t, p1[1] + (p2[1] - p0[1]) * t, p2[0] - (p3[0] - p1[0]) * t, p2[1] - (p3[1] - p1[1]) * t, p2[0], p2[1]);
    }
}

function chart(ctx, x, y, w, h, { title, labels = [], series = [], separate = false }) {
    panel(ctx, x, y, w, h, 20);
    textAt(ctx, title, x + 20, y + 32, F(15.5, 600), C.text);
    // Legend, right-aligned.
    let lx = x + w - 20;
    [...series].reverse().forEach((s, ri) => {
        const i = series.length - 1 - ri;
        const font = F(13, 500);
        const tw = measureRich(font, 13, s.label);
        lx -= tw;
        textAt(ctx, s.label, lx, y + 31, font, C.soft);
        lx -= 18;
        ctx.save();
        ctx.strokeStyle = i === 0 ? C.s1 : C.s2;
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        if (i > 0)
            ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(lx, y + 26.5);
        ctx.lineTo(lx + 12, y + 26.5);
        ctx.stroke();
        ctx.restore();
        lx -= 16;
    });
    const px = x + 56;
    const py = y + 58;
    const pw = w - 56 - 22;
    const ph = h - 58 - 40;
    const all = series.flatMap((s) => s.points ?? []);
    // A round number just above the highest point (1,100 → 1,200, not 2,000).
    const top = (pts) => {
        const m = Math.max(1, ...pts.map((v) => Number(v) || 0));
        const mag = 10 ** Math.floor(Math.log10(m));
        const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * mag >= m * 1.05) ?? 10;
        return step * mag;
    };
    const sharedMax = top(all);
    const firstMax = separate ? top(series[0]?.points ?? []) : sharedMax;
    // Grid and the left axis (the first series' scale).
    for (let g = 0; g <= 4; g++) {
        const gy = py + ph - (ph * g) / 4;
        ctx.save();
        ctx.strokeStyle = C.grid;
        ctx.lineWidth = 1;
        if (g)
            ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.moveTo(px, gy);
        ctx.lineTo(px + pw, gy);
        ctx.stroke();
        ctx.restore();
        textAt(ctx, compact((firstMax * g) / 4), px - 10, gy + 4, F(11.5), C.dim, 'right');
    }
    const n = Math.max(...series.map((s) => s.points?.length ?? 0), 1);
    const step = n > 1 ? pw / (n - 1) : 0;
    // X labels: at most seven, evenly spread, always the first and last.
    const every = Math.max(1, Math.ceil((n - 1) / 6));
    const idx = [];
    for (let k = 0; k < n; k += every)
        idx.push(k);
    if (n > 1 && n - 1 - idx.at(-1) >= every / 2)
        idx.push(n - 1);
    else if (n > 1)
        idx[idx.length - 1] = n - 1;
    for (const k of idx) {
        const lbl = labels[k];
        if (lbl)
            textAt(ctx, lbl, px + k * step, py + ph + 24, F(11.5), C.dim, k === 0 ? 'left' : k === n - 1 ? 'right' : 'center');
    }
    series.forEach((s, i) => {
        const pts0 = s.points ?? [];
        if (!pts0.length)
            return;
        const max = separate ? top(pts0) : sharedMax;
        const pts = pts0.map((v, k) => [px + (n > 1 ? k * step : pw / 2), py + ph - (ph * (Number(v) || 0)) / max]);
        if (pts.length === 1)
            pts.push([pts[0][0] + 1, pts[0][1]]);
        if (i === 0) {
            ctx.save();
            ctx.beginPath();
            smooth(ctx, pts);
            ctx.lineTo(pts.at(-1)[0], py + ph);
            ctx.lineTo(pts[0][0], py + ph);
            ctx.closePath();
            const g = ctx.createLinearGradient(0, py, 0, py + ph);
            g.addColorStop(0, 'rgba(236,236,238,0.22)');
            g.addColorStop(1, 'rgba(236,236,238,0)');
            ctx.fillStyle = g;
            ctx.fill();
            ctx.restore();
        }
        ctx.save();
        ctx.beginPath();
        smooth(ctx, pts);
        ctx.strokeStyle = i === 0 ? C.s1 : C.s2;
        ctx.lineWidth = i === 0 ? 2.6 : 2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        if (i > 0)
            ctx.setLineDash([6, 6]);
        ctx.stroke();
        ctx.restore();
        if (i === 0) {
            const [ex, ey] = pts.at(-1);
            ctx.save();
            ctx.fillStyle = 'rgba(236,236,238,0.18)';
            ctx.beginPath();
            ctx.arc(ex, ey, 8, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = C.s1;
            ctx.beginPath();
            ctx.arc(ex, ey, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
    });
    if (!all.some((v) => v > 0))
        textAt(ctx, 'Nothing tracked in this window yet', px + pw / 2, py + ph / 2 + 5, F(14, 500), C.dim, 'center');
}

const ROW_H = 46;
const listHeight = (rows) => 62 + Math.max(rows, 1) * ROW_H + 12;

function list(ctx, x, y, w, h, { title, sub, rows }, emoji) {
    panel(ctx, x, y, w, h, 20);
    textAt(ctx, title, x + 20, y + 33, F(15.5, 600), C.text);
    if (sub)
        textAt(ctx, sub, x + w - 20, y + 33, F(12.5, 500), C.dim, 'right');
    if (!rows.length) {
        textAt(ctx, 'Nobody yet', x + 20, y + 62 + 28, F(14), C.dim);
        return;
    }
    const best = Math.max(1, ...rows.map(rawOf));
    rows.forEach((r, i) => {
        const ry = y + 52 + i * ROW_H;
        const rank = r.rank ?? i + 1;
        // Rank disc: #1 lit, #2 and #3 raised, the rest outlined.
        ctx.save();
        ctx.beginPath();
        ctx.arc(x + 33, ry + 21, 13, 0, Math.PI * 2);
        if (rank === 1) {
            ctx.fillStyle = '#ececee';
            ctx.fill();
        }
        else if (rank <= 3) {
            ctx.fillStyle = '#24242a';
            ctx.fill();
        }
        else {
            ctx.strokeStyle = 'rgba(255,255,255,0.14)';
            ctx.stroke();
        }
        ctx.restore();
        textAt(ctx, String(rank), x + 33, ry + 25.5, F(12.5, 700), rank === 1 ? '#0a0a0c' : C.soft, 'center');
        const valFont = F(14.5, 600);
        const value = String(r.value ?? '');
        const vw = measureRich(valFont, 14.5, value);
        textAt(ctx, value, x + w - 20, ry + 20, valFont, C.text, 'right');
        const nx = x + 58;
        const room = x + w - 20 - vw - 14 - nx;
        drawRichText(ctx, ellipsizeRich(F(14.5, 500), 14.5, String(r.name ?? ''), room), nx, ry + 20, { font: F(14.5, 500), size: 14.5, colour: '#e4e4e7', emoji });
        // How far behind the leader.
        const bw = x + w - 20 - nx;
        ctx.save();
        roundRectPath(ctx, nx, ry + 29, bw, 4, 2);
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fill();
        const fw = Math.max(4, bw * (rawOf(r) / best));
        roundRectPath(ctx, nx, ry + 29, fw, 4, 2);
        ctx.fillStyle = rank === 1 ? 'rgba(236,236,238,0.9)' : 'rgba(236,236,238,0.38)';
        ctx.fill();
        ctx.restore();
    });
}

function footer(ctx, h, lookback) {
    const y = h - 26;
    textAt(ctx, 'rival', PAD, y, F(13, 700), C.dim);
    const when = new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
    textAt(ctx, `${lookback ? `${lookback} • ` : ''}Updated ${when} UTC`, W - PAD, y, F(12.5), C.dim, 'right');
}

const FOOT = 52;

/* -------------------------------------------------------------- the cards */

/**
 * The overview.
 * d: title, avatar, created (Date), lookback,
 *    messages { users, channels }, voice { users }, chart { messages, voice (hours), labels }
 */
export async function renderTopStats(d) {
    await canvasLib();
    const msgs = d.chart?.messages ?? [];
    const voice = d.chart?.voice ?? [];
    const labels = d.chart?.labels ?? [];
    const total = msgs.reduce((a, b) => a + b, 0);
    const hours = voice.reduce((a, b) => a + b, 0);
    const half = Math.floor(msgs.length / 2);
    const delta = msgs.slice(half).reduce((a, b) => a + b, 0) - msgs.slice(0, half).reduce((a, b) => a + b, 0);
    const busiest = msgs.reduce((b, v, i) => (v > msgs[b] ? i : b), 0);
    const lists = [
        { title: 'Top members', sub: 'messages', rows: (d.messages?.users ?? []).slice(0, 5) },
        { title: 'Top channels', sub: 'messages', rows: (d.messages?.channels ?? []).slice(0, 5) },
        { title: 'Most in voice', sub: 'time', rows: (d.voice?.users ?? []).slice(0, 5) },
    ];
    const emoji = await preloadEmojiFor(d.title ?? '', lists.flatMap((l) => l.rows.map((r) => String(r.name ?? ''))));
    const listH = listHeight(Math.max(...lists.map((l) => l.rows.length), 3));
    const chartH = 270;
    const height = PAD + 56 + 26 + TILE_H + GAP + chartH + GAP + listH + FOOT;
    const { canvas, ctx } = await newCanvas(W, height, SCALE);
    base(ctx, height);
    const created = d.created ? new Date(d.created).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
    await header(ctx, { avatar: d.avatar, title: d.title, subtitle: 'Server activity', chips: [d.lookback, created && `Since ${created}`] }, emoji);
    let y = PAD + 56 + 26;
    y = tiles(ctx, y, [
        { label: 'Messages', value: num(total), delta: delta === 0 ? '' : `${delta > 0 ? '+' : '-'}${num(Math.abs(delta))}` },
        { label: 'Voice', value: `${hours >= 100 ? num(hours) : (Math.round(hours * 10) / 10).toLocaleString('en-GB')}h` },
        { label: 'Per day', value: num(total / Math.max(1, msgs.length)) },
        { label: 'Busiest day', value: total ? num(msgs[busiest]) : '0', note: total ? labels[busiest] : null },
    ]) + GAP;
    chart(ctx, PAD, y, W - PAD * 2, chartH, {
        title: 'Activity', labels, separate: true,
        series: [{ label: 'Messages', points: msgs }, { label: 'Voice hours', points: voice }],
    });
    y += chartH + GAP;
    const lw = (W - PAD * 2 - GAP * 2) / 3;
    lists.forEach((l, i) => list(ctx, PAD + i * (lw + GAP), y, lw, listH, l, emoji));
    footer(ctx, height, d.lookback);
    return toPng(canvas);
}

/**
 * Messages, voice, reactions, growth and one channel.
 * d: title, subtitle, period, avatar, boxes [{ label, value, delta? }],
 *    chart { labels, series [{ label, points }] }, lists [{ title, rows }]
 */
export async function renderActivity(d) {
    await canvasLib();
    const boxes = d.boxes ?? [];
    const lists = (d.lists ?? []).slice(0, 2);
    const emoji = await preloadEmojiFor(d.title ?? '', d.subtitle ?? '', lists.flatMap((l) => l.rows.map((r) => String(r.name ?? ''))));
    const chartH = d.chart ? 290 : 0;
    const listH = lists.length ? listHeight(Math.max(...lists.map((l) => l.rows.length), 1)) : 0;
    let height = PAD + 56 + 26;
    if (boxes.length)
        height += TILE_H + GAP;
    if (chartH)
        height += chartH + GAP;
    if (listH)
        height += listH + GAP;
    height += FOOT - GAP;
    const { canvas, ctx } = await newCanvas(W, height, SCALE);
    base(ctx, height);
    await header(ctx, { avatar: d.avatar, title: d.title, subtitle: d.subtitle, initial: d.subtitle, chips: [d.period] }, emoji);
    let y = PAD + 56 + 26;
    if (boxes.length)
        y = tiles(ctx, y, boxes) + GAP;
    if (d.chart) {
        chart(ctx, PAD, y, W - PAD * 2, chartH, { title: d.chartTitle ?? 'Over time', labels: d.chart.labels ?? [], series: (d.chart.series ?? []).slice(0, 2) });
        y += chartH + GAP;
    }
    if (lists.length) {
        const lw = lists.length === 1 ? W - PAD * 2 : (W - PAD * 2 - GAP) / 2;
        lists.forEach((l, i) => list(ctx, PAD + i * (lw + GAP), y, lw, listH, l, emoji));
    }
    footer(ctx, height, d.period);
    return toPng(canvas);
}
