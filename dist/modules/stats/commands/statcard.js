/**
 * Stats cards, drawn the way Statbot draws its own.
 *
 * Every number in here was measured off a real Statbot user card (1280 x 706):
 * the #202225 card with its rounded corners, #2f3136 panels with a soft shadow
 * falling down and to the right, dark label cells, Noto Sans Bold headings over
 * DejaVu Sans body text, and a chart whose thick green and pink lines are
 * clipped by the panel they sit in. Nothing here is scaled, so a card comes out
 * at exactly the size of the original.
 *
 * One file draws all of them:
 *   renderUserStats  one member: ranks, message and voice totals, top channel, chart
 *   renderUserChart  the same member with the chart blown up (the chart button)
 *   renderTopStats   the server overview
 *   renderActivity   messages / voice / reactions / growth / channel views
 */
import { canvasLib, ellipsize, emojiAt, fillRound, loadEmojiImage, loadImage, loadWatermark, measure, newCanvas, path2D, roundRectPath, toPng } from '../../../core/canvaskit.js';

export const W = 1280;
const H_USER = 706;
const COL = {
    bg: '#202225',
    panel: '#2f3136',
    row: '#202225',
    label: '#181a1b',
    text: '#d0d3d6',
    muted: '#a6a6a6',
    tag: '#4f545c',
    green: '#3cb44b',
    pink: '#d45087',
};
const BOLD = (px) => `700 ${px}px StatBold, BountySans, StatSans, sans-serif`;
const REG = (px) => `400 ${px}px StatSans, BountySans, sans-serif`;
const ITALIC = (px) => `italic 400 ${px}px StatSans, BountySans, sans-serif`;

/* ------------------------------------------------------------ geometry */
const CARD_RADIUS = 36;
const PANEL_R = 16;
const ROW_R = 11;
const PAD = 15.33;          // inside a panel
const COL_X = [20, 440, 860];
const COL_W = 400;
const WIDE_X = [20, 650];
const WIDE_W = 610;
const ROW1_Y = 130;
const ROW2_Y = 392.67;
const PANEL_H = 242.67;
const SHADOW = { dx: 4, dy: 4, blur: 8, alpha: 0.56 };

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-GB');

/* ---------------------------------------------------------- primitives */
function shadowRound(ctx, x, y, w, h, r, fill, shadow = SHADOW) {
    ctx.save();
    if (shadow) {
        ctx.shadowColor = `rgba(0,0,0,${shadow.alpha})`;
        ctx.shadowOffsetX = shadow.dx;
        ctx.shadowOffsetY = shadow.dy;
        ctx.shadowBlur = shadow.blur;
    }
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();
}

function text(ctx, str, x, y, font, color, align = 'left') {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(str, x, y);
    ctx.textAlign = 'left';
}

/**
 * Text that may hold emoji. Emoji are drawn as images (the canvas has no colour
 * emoji font), so a name like `💬│chat` keeps its speech bubble.
 */
async function prepare(str, size) {
    const parts = [];
    let buf = '';
    for (let i = 0; i < str.length;) {
        const e = emojiAt(str, i);
        if (e) {
            if (buf) parts.push({ t: buf });
            buf = '';
            parts.push({ e, img: await loadEmojiImage({ char: e }) });
            i += e.length;
        }
        else {
            const cp = str.codePointAt(i);
            const ch = String.fromCodePoint(cp);
            buf += ch;
            i += ch.length;
        }
    }
    if (buf) parts.push({ t: buf });
    return { parts, size, box: Math.round(size * 1.08) };
}
const preparedWidth = (p, font) => p.parts.reduce((w, part) => w + (part.t != null ? measure(font, part.t) : (part.img ? p.box + 4.5 : measure(font, part.e))), 0);
function drawPrepared(ctx, p, x, y, font, color) {
    let cx = x;
    for (const part of p.parts) {
        if (part.t != null) {
            text(ctx, part.t, cx, y, font, color);
            cx += measure(font, part.t);
        }
        else if (part.img) {
            ctx.drawImage(part.img, cx + 1, y - p.box * 0.82, p.box, p.box);
            cx += p.box + 4.5;
        }
        else {
            text(ctx, part.e, cx, y, font, color);
            cx += measure(font, part.e);
        }
    }
}
/** A prepared string cut down to `max` pixels, by dropping characters from the end. */
async function fitted(str, size, font, max) {
    let s = [...str];
    let p = await prepare(s.join(''), size);
    while (s.length > 1 && preparedWidth(p, font) > max) {
        s = s.slice(0, -1);
        p = await prepare(`${s.join('').trimEnd()}…`, size);
    }
    return p;
}

async function roundImage(ctx, buf, x, y, size, radius) {
    if (!buf) {
        fillRound(ctx, x, y, size, size, radius, '#4e5058');
        return;
    }
    const img = await loadImage(buf, { cache: false });
    if (!img) {
        fillRound(ctx, x, y, size, size, radius, '#4e5058');
        return;
    }
    ctx.save();
    roundRectPath(ctx, x, y, size, size, radius);
    ctx.clip();
    const s = Math.max(size / img.width, size / img.height);
    ctx.drawImage(img, x + (size - img.width * s) / 2, y + (size - img.height * s) / 2, img.width * s, img.height * s);
    ctx.restore();
}

/** The card itself: transparent corners, #202225 fill. */
function cardBase(ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
    roundRectPath(ctx, 0, 0, w, h, CARD_RADIUS);
    ctx.fillStyle = COL.bg;
    ctx.fill();
}

const TROPHY = 'M552 64H448V24c0-13.3-10.7-24-24-24H152c-13.3 0-24 10.7-24 24v40H24C10.7 64 0 74.7 0 88v56c0 35.7 22.5 72.4 61.9 100.7 31.5 22.7 69.8 37.1 110 41.7C203.3 338.5 240 360 240 360v72h-48c-35.3 0-64 20.7-64 56v12c0 6.6 5.4 12 12 12h296c6.6 0 12-5.4 12-12v-12c0-35.3-28.7-56-64-56h-48v-72s36.7-21.5 68.1-73.6c40.3-4.6 78.6-19 110-41.7 39.3-28.3 61.9-65 61.9-100.7V88c0-13.3-10.7-24-24-24zM99.3 192.8C74.9 175.2 64 155.6 64 144v-16h64.2c1 32.6 5.8 61.2 12.8 86.2-15.1-5.2-29.2-12.4-41.7-21.4zM512 144c0 16.1-17.7 36.1-35.3 48.8-12.5 9-26.7 16.2-41.8 21.4 7-25 11.8-53.6 12.8-86.2H512v16z';

/* --------------------------------------------------------------- icons */
/** Icons are drawn from shapes, not font glyphs, so they look the same on every host. */
const ICONS = {
    /** Font Awesome Free 5.15.4 "trophy" (CC BY 4.0, https://fontawesome.com/license/free), 576 x 512 units. */
    trophy(ctx, x, y, w = 36, h = 32) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(w / 576, h / 512);
        ctx.fillStyle = COL.text;
        ctx.fill(new (path2D())(TROPHY));
        ctx.restore();
    },
    hash(ctx, x, y, w = 35, h = 33) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(w / 35, h / 33);
        ctx.strokeStyle = COL.text;
        ctx.lineWidth = 3.4;
        ctx.lineCap = 'round';
        const line = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
        line(15.2, 1.8, 9.2, 31.2);
        line(28.2, 1.8, 22.2, 31.2);
        line(2.6, 10.6, 33.4, 10.6);
        line(1.6, 23.6, 32.4, 23.6);
        ctx.restore();
    },
    speaker(ctx, x, y, w = 34, h = 33) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(w / 34, h / 33);
        ctx.fillStyle = COL.text;
        ctx.strokeStyle = COL.text;
        ctx.beginPath();
        ctx.moveTo(0, 10.5); ctx.lineTo(8.5, 10.5); ctx.lineTo(18.5, 0.6); ctx.lineTo(18.5, 32.4); ctx.lineTo(8.5, 22.5); ctx.lineTo(0, 22.5);
        ctx.closePath(); ctx.fill();
        ctx.lineWidth = 4.2; ctx.lineCap = 'butt';
        ctx.beginPath(); ctx.arc(20, 16.5, 6.4, -Math.PI / 2.3, Math.PI / 2.3); ctx.stroke();
        ctx.beginPath(); ctx.arc(20, 16.5, 12.8, -Math.PI / 2.5, Math.PI / 2.5); ctx.stroke();
        ctx.restore();
    },
    chartLine(ctx, x, y, w = 36, h = 33) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(w / 36, h / 33);
        ctx.strokeStyle = COL.text;
        ctx.lineWidth = 3.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(2.4, 1.8); ctx.lineTo(2.4, 29.5); ctx.lineTo(34, 29.5); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(9.4, 20.5); ctx.lineTo(16.8, 13); ctx.lineTo(23.5, 19); ctx.lineTo(33, 7.5); ctx.stroke();
        ctx.restore();
    },
    gamepad(ctx, x, y, w = 30, h = 19) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(w / 30, h / 19);
        ctx.fillStyle = COL.text;
        ctx.beginPath();
        ctx.moveTo(9, 0.5); ctx.lineTo(21, 0.5);
        ctx.bezierCurveTo(26.5, 0.5, 30, 4.5, 30, 9.5);
        ctx.bezierCurveTo(30, 15, 27, 18.8, 23.6, 18.8);
        ctx.bezierCurveTo(20, 18.8, 19.5, 14.6, 17, 14.6); ctx.lineTo(13, 14.6);
        ctx.bezierCurveTo(10.5, 14.6, 10, 18.8, 6.4, 18.8);
        ctx.bezierCurveTo(3, 18.8, 0, 15, 0, 9.5);
        ctx.bezierCurveTo(0, 4.5, 3.5, 0.5, 9, 0.5); ctx.closePath(); ctx.fill();
        ctx.fillStyle = COL.label;
        ctx.fillRect(5.3, 7.6, 7.4, 2.7); ctx.fillRect(7.65, 5.2, 2.7, 7.5);
        ctx.beginPath(); ctx.arc(22.6, 6.4, 1.9, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(19.4, 10.6, 1.9, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
    },
};

/* -------------------------------------------------------------- chart */
/**
 * A smooth line through the points that never overshoots: tangents are clamped
 * (monotone cubic), so a quiet day beside a busy one does not dip below zero.
 */
function splineTo(ctx, pts) {
    const n = pts.length;
    if (n < 2) return;
    const dx = []; const slope = [];
    for (let i = 0; i < n - 1; i += 1) {
        dx[i] = pts[i + 1][0] - pts[i][0];
        slope[i] = (pts[i + 1][1] - pts[i][1]) / (dx[i] || 1);
    }
    const t = [slope[0]];
    for (let i = 1; i < n - 1; i += 1) {
        if (slope[i - 1] * slope[i] <= 0) t[i] = 0;
        else {
            const w1 = 2 * dx[i] + dx[i - 1];
            const w2 = dx[i] + 2 * dx[i - 1];
            t[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i]);
        }
    }
    t[n - 1] = slope[n - 2];
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < n - 1; i += 1) {
        ctx.bezierCurveTo(pts[i][0] + dx[i] / 3, pts[i][1] + (t[i] * dx[i]) / 3, pts[i + 1][0] - dx[i] / 3, pts[i + 1][1] - (t[i + 1] * dx[i]) / 3, pts[i + 1][0], pts[i + 1][1]);
    }
}

/**
 * The chart panel's lines. They run edge to edge and sit on the panel's bottom
 * edge, so the panel's rounded corners clip them, as on the real card. Each
 * series is scaled to its own peak, because messages and hours cannot share an axis.
 */
function drawLines(ctx, x, y, w, h, series) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, PANEL_R);
    ctx.clip();
    const base = y + h + 0.7;
    const plotH = h * 0.5913;
    for (const s of series) {
        const pts = s.points;
        if (!pts.length) continue;
        const max = Math.max(...pts, 0);
        const step = pts.length > 1 ? w / (pts.length - 1) : 0;
        const xy = pts.map((v, i) => [x + (pts.length > 1 ? i * step : w / 2), base - (max > 0 ? (v / max) * plotH : 0)]);
        ctx.beginPath();
        if (xy.length === 1) { xy.push([xy[0][0] + 1, xy[0][1]]); xy[0][0] -= 1; }
        splineTo(ctx, xy);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 7;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
    }
    ctx.restore();
}

/** The two coloured dots and names at the top right of the chart panel. */
function legend(ctx, right, baseline, items) {
    let x = right;
    for (const item of [...items].reverse()) {
        const tw = measure(BOLD(27.8), item.label);
        text(ctx, item.label, x - tw, baseline, BOLD(27.8), COL.text);
        const cx = x - tw - 12 - 12;
        ctx.beginPath();
        ctx.arc(cx, baseline - 10, 12, 0, Math.PI * 2);
        ctx.fillStyle = item.color;
        ctx.fill();
        x = cx - 12 - 29.5;
    }
}

/* ------------------------------------------------------------- panels */
function panel(ctx, x, y, w, h, title, icon) {
    shadowRound(ctx, x, y, w, h, PANEL_R, COL.panel);
    if (title) text(ctx, title, x + PAD, y + 36.5, BOLD(30), COL.text);
    if (icon) icon(ctx, x, y);
}

/**
 * A row: a dark label cell on the left, the value on the row's own darker
 * strip. `labelW` is shared by every row in a panel so the cells line up.
 */
function rowBase(ctx, x, y, w, h, labelW) {
    fillRound(ctx, x, y, w, h, ROW_R, COL.row);
    if (labelW > 0) fillRound(ctx, x, y, labelW, h, ROW_R, COL.label);
}
/** The width the label column needs: the widest label plus Statbot's padding either side. */
const labelWidth = (labels, size = 31.6, extra = 0) => Math.max(...labels.map((l) => measure(BOLD(size), l))) + 39.4 + extra;

/* ------------------------------------------------------------ user card */
/**
 * @param {object} d
 *  avatar, name, username, role {name, icon, color}, created, joined (Date),
 *  rank {message, voice}, messages {1, 7, 14}, voice {1, 7, 14} (hours),
 *  channel {name, count}|null, voiceChannel|null, app|null,
 *  chart {messages: number[], voice: number[]}, lookback, brand
 */
export async function renderUserStats(d) {
    await canvasLib();
    const { canvas, ctx } = await newCanvas(W, H_USER, 1);
    cardBase(ctx, W, H_USER);
    await userHeader(ctx, d);

    /* ---- Server Ranks ---- */
    const rk = [['Message', d.rank?.message ? `#${fmt(d.rank.message)}` : 'No Data'], ['Voice', d.rank?.voice ? `#${fmt(d.rank.voice)}` : 'No Data']];
    panel(ctx, COL_X[0], ROW1_Y, COL_W, PANEL_H, 'Server Ranks', (c, x, y) => ICONS.trophy(c, x + COL_W - PAD - 35.5, y + 10, 36, 32));
    const rkLabelW = labelWidth(['Message', 'Voice'], 31.6, 0);
    rk.forEach(([label, value], i) => {
        const ry = ROW1_Y + 62.67 + i * 90;
        const rx = COL_X[0] + PAD + 0;
        const rw = COL_W - PAD * 2;
        rowBase(ctx, rx, ry, rw, 74.67, rkLabelW);
        text(ctx, label, rx + rkLabelW / 2, ry + 48, BOLD(31.6), COL.text, 'center');
        text(ctx, value, rx + rkLabelW + (rw - rkLabelW) / 2, ry + 48, REG(32), COL.text, 'center');
    });

    /* ---- Messages / Voice Activity ---- */
    const windows = ['1d', '7d', '14d'];
    const block = (cx, title, icon, values, unit) => {
        panel(ctx, cx, ROW1_Y, COL_W, PANEL_H, title, (c, x, y) => icon(c, x + COL_W - PAD - 35, y + 8));
        const lw = labelWidth(windows, 31.6, 0);
        windows.forEach((win, i) => {
            const ry = ROW1_Y + 56.67 + i * 60;
            const rx = cx + PAD;
            const rw = COL_W - PAD * 2;
            rowBase(ctx, rx, ry, rw, 50.67, lw);
            text(ctx, win, rx + lw / 2, ry + 37.6, BOLD(31.6), COL.text, 'center');
            const num = values[i];
            const sx = rx + lw + 17;
            text(ctx, num, sx, ry + 37.6, REG(32), COL.text);
            const nw = measure(REG(32), num);
            text(ctx, unit, sx + nw + 9, ry + 37.6, ITALIC(23.5), COL.text);
        });
    };
    block(COL_X[1], 'Messages', ICONS.hash, windows.map((w) => fmt(d.messages?.[w] ?? 0)), 'messages');
    block(COL_X[2], 'Voice Activity', ICONS.speaker, windows.map((w) => fmtHours(d.voice?.[w] ?? 0)), 'hours');

    /* ---- Top Channels & Applications ---- */
    panel(ctx, WIDE_X[0], ROW2_Y, WIDE_W, PANEL_H, 'Top Channels & Applications', (c, x, y) => ICONS.chartLine(c, x + WIDE_W - PAD - 35.5, y + 10.3, 36, 33));
    const rows = [
        { icon: (c, x, y) => ICONS.hash(c, x, y, 30, 27), data: d.channel, unit: 'messages', mark: '#' },
        { icon: (c, x, y) => ICONS.speaker(c, x, y, 29, 27), data: d.voiceChannel, unit: 'hours', mark: '🔊' },
        { icon: (c, x, y) => ICONS.gamepad(c, x, y, 30, 19), data: d.app, unit: 'hours', mark: '' },
    ];
    const prepped = [];
    for (const r of rows) prepped.push(r.data ? await fitted(`${r.mark === '#' ? '#' : ''}${r.data.name}`, 31.6, BOLD(31.6), 330) : null);
    const chanLabelW = Math.max(189.67, ...prepped.map((p) => (p ? preparedWidth(p, BOLD(31.6)) + 40 : 0)));
    rows.forEach((r, i) => {
        const ry = ROW2_Y + 56.67 + i * 60;
        const rx = WIDE_X[0] + PAD + 64.3;
        const rw = WIDE_W - PAD * 2 - 64.3;
        r.icon(ctx, WIDE_X[0] + PAD + 9.7, ry + (i === 2 ? 17 : 10));
        rowBase(ctx, rx, ry, rw, 50.67, chanLabelW);
        if (!r.data) return;
        const p = prepped[i];
        drawPrepared(ctx, p, rx + 20, ry + 37.6, BOLD(31.6), COL.text);
        const sx = rx + chanLabelW + 17;
        const num = r.unit === 'hours' ? fmtHours(r.data.value) : fmt(r.data.count);
        text(ctx, num, sx, ry + 37.6, REG(32), COL.text);
        text(ctx, r.unit === 'hours' ? 'hours' : 'messages', sx + measure(REG(32), num) + 9, ry + 37.6, ITALIC(23.5), COL.text);
    });

    /* ---- Charts ---- */
    panel(ctx, WIDE_X[1], ROW2_Y, WIDE_W, PANEL_H, 'Charts');
    drawLines(ctx, WIDE_X[1], ROW2_Y, WIDE_W, PANEL_H, [
        { points: d.chart?.messages ?? [], color: COL.green },
        { points: d.chart?.voice ?? [], color: COL.pink },
    ]);
    legend(ctx, WIDE_X[1] + WIDE_W - PAD, ROW2_Y + 36.5, [{ label: 'Message', color: COL.green }, { label: 'Voice', color: COL.pink }]);

    await footer(ctx, d.lookback, d.brand);
    return toPng(canvas);
}

/** Hours with one decimal, dropping a trailing .0, the way the original shows `0 hours`. */
export function fmtHours(h) {
    const v = Math.round((Number(h) || 0) * 10) / 10;
    return v.toLocaleString('en-GB', { maximumFractionDigits: 1 });
}

async function userHeader(ctx, d) {
    await roundImage(ctx, d.avatar, 20, 20, 90, 22);
    const x0 = 123;
    // Pills sit on the right; the name must stop short of them.
    const pills = await pillRow(ctx, d.created, d.joined);
    const maxName = pills.left - 20 - x0;
    const nameFont = BOLD(48);
    const name = ellipsize(nameFont, d.name ?? '', maxName * 0.62);
    text(ctx, name, x0, 60, nameFont, COL.text);
    const nw = measure(nameFont, name);
    if (d.username && d.username !== d.name) {
        const u = ellipsize(REG(32), d.username, Math.max(60, maxName - nw - 10));
        text(ctx, u, x0 + nw + 10, 60, REG(32), COL.muted);
    }
    if (d.role?.name) {
        let tx = x0;
        if (d.role.icon) {
            await roundImage(ctx, d.role.icon, 123, 70, 36, 8);
            tx = 169.5;
        }
        const r = ellipsize(REG(32), d.role.name, pills.left - 20 - tx);
        text(ctx, r, tx, 99, REG(32), COL.muted);
    }
}

const dateText = (date) => new Date(date).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Tags over dark boxes ("Created On" / "Joined On"), right-aligned to the panels. */
async function pills(ctx, items) {
    let right = 1259.33;
    let left = right;
    for (const [label, str] of [...items].filter(([, v]) => v).reverse()) {
        const bw = measure(REG(28), str) + 39.4;
        const bx = right - bw;
        shadowRound(ctx, bx, 48, bw, 62, ROW_R - 1, COL.panel, { dx: 3, dy: 3, blur: 6, alpha: 0.5 });
        text(ctx, str, bx + bw / 2, 95, REG(28), COL.text, 'center');
        const tw = measure(BOLD(24), label) + 30.67;
        shadowRound(ctx, bx + 10, 20, tw, 38, ROW_R - 1, COL.tag, { dx: 2, dy: 2, blur: 5, alpha: 0.5 });
        text(ctx, label, bx + 10 + tw / 2, 47, BOLD(24), COL.text, 'center');
        left = bx;
        right = bx - 20;
    }
    return { left };
}
const pillRow = (ctx, created, joined) => pills(ctx, [['Created On', created && dateText(created)], ['Joined On', joined && dateText(joined)]]);

async function footer(ctx, lookback, brand = 'Rival', height = H_USER) {
    ctx.save();
    ctx.translate(0, height - H_USER);
    // "Server Lookback: Last 14 days — Timezone: UTC", bold labels in Noto, values in DejaVu
    let x = 25.5;
    const base = 676.5;
    const parts = [['Server Lookback:', true], [` ${lookback} `, false], ['—', false], [' Timezone:', true], [' UTC', false]];
    for (const [str, bold] of parts) {
        const f = bold ? BOLD(24) : REG(24);
        text(ctx, str, x, base, f, COL.text);
        x += measure(f, str);
    }
    const mark = await loadWatermark();
    const label = `Powered by ${brand}`;
    const lw = measure(REG(24), label);
    const right = 1249.5;
    text(ctx, label, right - lw, base, REG(24), COL.text);
    if (mark?.img) ctx.drawImage(mark.img, right - lw - 11 - 34, 650.5, 34, 34);
    ctx.restore();
}

/* ------------------------------------------------------- chart-only card */
export async function renderUserChart(d) {
    await canvasLib();
    const { canvas, ctx } = await newCanvas(W, H_USER, 1);
    cardBase(ctx, W, H_USER);
    await userHeader(ctx, d);
    const y = ROW1_Y;
    const h = 640 - y - 0;
    panel(ctx, 20, y, 1240, h - 8, 'Charts');
    drawLines(ctx, 20, y, 1240, h - 8, [
        { points: d.chart?.messages ?? [], color: COL.green },
        { points: d.chart?.voice ?? [], color: COL.pink },
    ]);
    legend(ctx, 20 + 1240 - PAD, y + 36.5, [{ label: 'Message', color: COL.green }, { label: 'Voice', color: COL.pink }]);
    await footer(ctx, d.lookback, d.brand);
    return toPng(canvas);
}

/* ------------------------------------------------------ generic pieces */
/** Avatar, a bold title and a muted line under it, with optional pills on the right. */
async function pageHeader(ctx, { avatar, title, subtitle, subIcon, tags }) {
    await roundImage(ctx, avatar, 20, 20, 90, 22);
    const { left } = await pills(ctx, tags ?? []);
    const max = left - 20 - 123;
    text(ctx, ellipsize(BOLD(48), title ?? '', max), 123, 60, BOLD(48), COL.text);
    if (subtitle) {
        let tx = 123;
        if (subIcon) { subIcon(ctx, 124, 76); tx = 164; }
        text(ctx, ellipsize(REG(32), subtitle, left - 20 - tx), tx, 99, REG(32), COL.muted);
    }
}

const listHeight = (n) => 56.67 + n * 50.67 + Math.max(0, n - 1) * 9.33 + PAD;

/** A ranked list: a dark rank cell, the name, the figure on the right. `rows` may be padded with blanks. */
async function listPanel(ctx, x, y, w, title, icon, rows, pad = 0) {
    const n = Math.max(rows.length, pad, 1);
    const h = listHeight(n);
    panel(ctx, x, y, w, h, title, icon ? (c, px, py) => icon(c, px + w - PAD - 35, py + 8) : null);
    const lw = 63;
    for (let i = 0; i < n; i += 1) {
        const ry = y + 56.67 + i * 60;
        const rx = x + PAD;
        const rw = w - PAD * 2;
        rowBase(ctx, rx, ry, rw, 50.67, lw);
        const r = rows[i];
        if (!r) continue;
        text(ctx, String(r.rank), rx + lw / 2, ry + 37.6, BOLD(31.6), COL.text, 'center');
        const vw = measure(REG(32), r.value);
        const p = await fitted(r.name, 32, REG(32), rw - lw - vw - 38);
        drawPrepared(ctx, p, rx + lw + 17, ry + 37.6, REG(32), COL.text);
        text(ctx, r.value, rx + rw - 17, ry + 37.6, REG(32), COL.text, 'right');
    }
    return h;
}

/** A single figure on a dark strip, with an optional change beside it. */
function figurePanel(ctx, x, y, w, label, value, delta) {
    const h = 56.67 + 62 + PAD;
    panel(ctx, x, y, w, h, label);
    const rx = x + PAD;
    const rw = w - PAD * 2;
    rowBase(ctx, rx, y + 56.67, rw, 62, 0);
    text(ctx, String(value), rx + 20, y + 56.67 + 44, BOLD(38), COL.text);
    if (delta != null) {
        const color = String(delta).startsWith('+') ? COL.green : String(delta).startsWith('-') || String(delta).startsWith('−') ? COL.pink : COL.muted;
        text(ctx, String(delta), rx + rw - 17, y + 56.67 + 41, ITALIC(26), color, 'right');
    }
    return h;
}

function chartPanel(ctx, x, y, w, h, seriesList) {
    panel(ctx, x, y, w, h, 'Charts');
    const colors = [COL.green, COL.pink];
    const list = seriesList.slice(0, 2).map((s, i) => ({ ...s, color: colors[i] }));
    drawLines(ctx, x, y, w, h, list);
    legend(ctx, x + w - PAD, y + 36.5, list.map((s) => ({ label: s.label, color: s.color })));
}

const cardHeight = (bottom) => Math.ceil(bottom + 70.67);

/* ------------------------------------------------------ server overview */
/**
 * @param {object} d title, avatar, created (Date), lookback,
 *  messages {users, channels}, voice {users}, chart {messages, voice}
 */
export async function renderTopStats(d) {
    await canvasLib();
    const { canvas, ctx } = await newCanvas(W, H_USER, 1);
    cardBase(ctx, W, H_USER);
    await pageHeader(ctx, {
        avatar: d.avatar, title: d.title, subtitle: 'Top Statistics',
        subIcon: (c, x, y) => ICONS.trophy(c, x, y + 2, 29, 26),
        tags: [['Created On', d.created && dateText(d.created)]],
    });
    await listPanel(ctx, WIDE_X[0], ROW1_Y, WIDE_W, 'Messages', ICONS.hash, d.messages?.users ?? [], 3);
    await listPanel(ctx, WIDE_X[1], ROW1_Y, WIDE_W, 'Top Channels', (c, x, y) => ICONS.chartLine(c, x, y + 2, 36, 33), d.messages?.channels ?? [], 3);
    await listPanel(ctx, WIDE_X[0], ROW2_Y, WIDE_W, 'Voice Activity', ICONS.speaker, (d.voice?.users ?? []).slice(0, 3), 3);
    chartPanel(ctx, WIDE_X[1], ROW2_Y, WIDE_W, PANEL_H, [
        { label: 'Message', points: d.chart?.messages ?? [] },
        { label: 'Voice', points: d.chart?.voice ?? [] },
    ]);
    await footer(ctx, d.lookback, d.brand);
    return toPng(canvas);
}

/* ------------------------------------------------------- activity views */
/**
 * @param {object} d title, subtitle, period, avatar,
 *  boxes [{label, value, delta?}], chart {series [{label, points}]},
 *  lists [{title, rows [{rank, name, value}]}]
 */
export async function renderActivity(d) {
    await canvasLib();
    const boxes = d.boxes ?? [];
    const lists = d.lists ?? [];
    const bh = boxes.length ? 56.67 + 62 + PAD : 0;
    const chH = d.chart ? 300 : 0;
    const listH = lists.length ? Math.max(...lists.map((l) => listHeight(Math.max(l.rows.length, 1)))) : 0;
    let bottom = ROW1_Y;
    for (const block of [bh, chH, listH]) if (block) bottom += block + 20;
    bottom -= 20;
    const height = cardHeight(bottom);
    const { canvas, ctx } = await newCanvas(W, height, 1);
    cardBase(ctx, W, height);
    await pageHeader(ctx, {
        avatar: d.avatar, title: d.title, subtitle: d.subtitle,
        tags: [['Lookback', d.period]],
    });
    let y = ROW1_Y;
    if (boxes.length) {
        const w = (1240 - (boxes.length - 1) * 20) / boxes.length;
        boxes.forEach((b, i) => figurePanel(ctx, 20 + i * (w + 20), y, w, b.label, b.value, b.delta));
        y += bh + 20;
    }
    if (d.chart) {
        chartPanel(ctx, 20, y, 1240, chH, d.chart.series ?? []);
        y += chH + 20;
    }
    if (lists.length) {
        const w = lists.length === 1 ? 1240 : 610;
        for (let i = 0; i < lists.length; i += 1) {
            await listPanel(ctx, 20 + i * 630, y, w, lists[i].title, null, lists[i].rows, 0);
        }
    }
    await footer(ctx, d.period, d.brand, height);
    return toPng(canvas);
}
