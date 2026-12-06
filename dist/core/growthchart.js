/**
 * The premium growth chart under `,server growth`: member count as a smooth line over the window, with
 * joins (green) and leaves (pink) as bars underneath, in the same dark Statbot-like style as the
 * activity cards.
 *
 *   renderGrowthChart({ title, subtitle, days: [{ label, joins, leaves, members }], brand })
 */
import { fillRound, measure, newCanvas, toPng } from './canvaskit.js';

const W = 1100;
const H = 560;
const COL = { bg: '#202225', panel: '#2f3136', grid: '#3a3d43', text: '#e3e5e8', muted: '#a3a6aa', line: '#e3e5e8', fill: 'rgba(227,229,232,0.10)', join: '#3cb44b', leave: '#d45087' };
const BOLD = (px) => `700 ${px}px StatBold, BountySans, sans-serif`;
const REG = (px) => `400 ${px}px StatSans, BountySans, sans-serif`;
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-GB');

function text(ctx, str, x, y, font, color, align = 'left') {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(str, x, y);
    ctx.textAlign = 'left';
}

/** A gentle curve through the points (Catmull-Rom as béziers), so a quiet server does not look jagged. */
function curve(ctx, pts) {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[i - 1] ?? pts[i];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[i + 2] ?? p2;
        ctx.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
    }
}

export async function renderGrowthChart({ title, subtitle, days, brand = 'rival' }) {
    const { canvas, ctx } = await newCanvas(W, H, 2);
    fillRound(ctx, 0, 0, W, H, 28, COL.bg);
    text(ctx, title, 36, 58, BOLD(30), COL.text);
    text(ctx, subtitle, 36, 90, REG(18), COL.muted);

    // Legend, right-aligned on the title line.
    let lx = W - 36;
    // Drawn right to left, so they read Members · Joins · Leaves.
    for (const [label, colour] of [['Leaves', COL.leave], ['Joins', COL.join], ['Members', COL.line]]) {
        const w = measure(REG(17), label);
        lx -= w;
        text(ctx, label, lx, 60, REG(17), COL.muted);
        lx -= 22;
        fillRound(ctx, lx, 46, 14, 14, 4, colour);
        lx -= 22;
    }

    const px = 36;
    const py = 118;
    const pw = W - 72;
    const ph = H - py - 36;
    fillRound(ctx, px, py, pw, ph, 18, COL.panel);

    const inner = { x: px + 64, y: py + 22, w: pw - 92, h: ph - 70 };
    const lineH = inner.h * 0.62;
    const barTop = inner.y + lineH + 18;
    const barH = inner.h - lineH - 18;

    // Member line scale, padded so the line never touches the edges.
    const counts = days.map((d) => d.members).filter((v) => Number.isFinite(v));
    const lo = counts.length ? Math.min(...counts) : 0;
    const hi = counts.length ? Math.max(...counts) : 1;
    const span = Math.max(hi - lo, 4);
    const min = Math.max(0, Math.floor(lo - span * 0.15));
    // Three equal whole-number steps, so the grid labels never repeat on a quiet server.
    const max = min + 3 * Math.max(1, Math.ceil((Math.ceil(hi + span * 0.15) - min) / 3));
    const yOf = (v) => inner.y + lineH - ((v - min) / Math.max(max - min, 1)) * lineH;
    const step = days.length > 1 ? inner.w / (days.length - 1) : 0;
    const xOf = (i) => inner.x + (days.length > 1 ? i * step : inner.w / 2);

    // Grid and its labels.
    ctx.strokeStyle = COL.grid;
    ctx.lineWidth = 1;
    for (let g = 0; g <= 3; g++) {
        const v = min + ((max - min) * g) / 3;
        const y = yOf(v);
        ctx.beginPath();
        ctx.moveTo(inner.x, y);
        ctx.lineTo(inner.x + inner.w, y);
        ctx.stroke();
        text(ctx, fmt(v), inner.x - 12, y + 6, REG(15), COL.muted, 'right');
    }

    // Member line with a soft fill.
    const pts = days.map((d, i) => [xOf(i), yOf(Number.isFinite(d.members) ? d.members : lo)]);
    if (pts.length > 1) {
        ctx.beginPath();
        curve(ctx, pts);
        ctx.lineTo(pts.at(-1)[0], inner.y + lineH);
        ctx.lineTo(pts[0][0], inner.y + lineH);
        ctx.closePath();
        ctx.fillStyle = COL.fill;
        ctx.fill();
        ctx.beginPath();
        curve(ctx, pts);
        ctx.strokeStyle = COL.line;
        ctx.lineWidth = 4;
        ctx.lineJoin = 'round';
        ctx.stroke();
    }
    const last = pts.at(-1);
    if (last) {
        ctx.beginPath();
        ctx.arc(last[0], last[1], 7, 0, Math.PI * 2);
        ctx.fillStyle = COL.line;
        ctx.fill();
    }

    // Joins and leaves as paired bars.
    const peak = Math.max(1, ...days.map((d) => Math.max(d.joins, d.leaves)));
    const slot = days.length ? inner.w / days.length : inner.w;
    const bw = Math.max(2, Math.min(14, slot * 0.34));
    days.forEach((d, i) => {
        const cx = days.length > 1 ? xOf(i) : inner.x + inner.w / 2;
        const jh = (d.joins / peak) * barH;
        const lh = (d.leaves / peak) * barH;
        if (jh > 0)
            fillRound(ctx, cx - bw - 1, barTop + barH - jh, bw, jh, Math.min(4, bw / 2), COL.join);
        if (lh > 0)
            fillRound(ctx, cx + 1, barTop + barH - lh, bw, lh, Math.min(4, bw / 2), COL.leave);
    });

    // A handful of date labels along the bottom.
    const every = Math.max(1, Math.ceil(days.length / 8));
    days.forEach((d, i) => {
        // The last day always gets its label, so skip a regular one that would sit on top of it.
        const last = i === days.length - 1;
        if (last || (i % every === 0 && days.length - 1 - i >= Math.ceil(every * 0.75)))
            text(ctx, d.label, days.length > 1 ? xOf(i) : inner.x + inner.w / 2, py + ph - 18, REG(14), COL.muted, 'center');
    });

    text(ctx, `${brand} premium`, W - 36, H - 12, REG(13), COL.muted, 'right');
    return toPng(canvas);
}
