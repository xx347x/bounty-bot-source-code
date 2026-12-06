/**
 * The other looks for the server overview (`/server stats`), picked with `/server stats config`.
 * Compact and Avatars are here; Podium, Bars, Midnight and Light are further down.
 *
 *   renderTopStatsCompact(d)   flat dark grey, small: two columns of numbered rows for messages
 *                              (people, channels) and two for voice.
 *   renderTopStatsAvatars(d)   graphite, bigger: people shown with their pictures, the top row
 *                              of each column lit, the view and lookback as pills in the corner.
 *
 * Both take the same data as the bounty layout in activitycard.js, plus voice channels and pictures:
 * d: { title, avatar (Buffer), lookback ("Last 30 days"), view ("Overview"), span ("30 days"),
 *      messages: { users: [row], channels: [row] }, voice: { users: [row], channels: [row] } }
 * row: { rank, name, value, avatar?: Buffer }   (channel names come with their # already)
 */
import { canvasLib, fontString, loadImage, loadWatermark, measure, newCanvas, roundRectPath, toPng } from '../../core/canvaskit.js';
import { drawRichText, ellipsizeRich, fillPath24, measureRich, preloadEmojiFor } from '../../core/socialkit.js';

const FAMILY = 'BountySans, "Noto Sans", Arial, sans-serif';
const F = (size, weight = 400) => fontString(FAMILY, size, { weight });
const SCALE = 2;
const ROWS = 3;
const TROPHY = 'M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94.63 1.5 1.98 2.63 3.61 2.96V19H7v2h10v-2h-4v-3.1c1.63-.33 2.98-1.46 3.61-2.96C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2zM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1z';
const SPEAKER = 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z';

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
function text(ctx, str, x, y, font, colour, align = 'left') {
    ctx.save();
    ctx.font = font;
    ctx.fillStyle = colour;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(String(str), x, y);
    ctx.restore();
}
/** The server's icon as a rounded square, or its first letter when it has none. */
async function icon(ctx, buffer, x, y, size, r, title, fill, letter = '#f2f3f5') {
    const img = buffer ? await loadImage(buffer, { cache: false }).catch(() => null) : null;
    ctx.save();
    roundRectPath(ctx, x, y, size, size, r);
    ctx.clip();
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, size, size);
    if (img) {
        const s = Math.max(size / img.width, size / img.height);
        ctx.drawImage(img, x + (size - img.width * s) / 2, y + (size - img.height * s) / 2, img.width * s, img.height * s);
    }
    else {
        text(ctx, [...String(title ?? '?')][0]?.toUpperCase() ?? '?', x + size / 2, y + size * 0.68, F(size * 0.46, 700), letter, 'center');
    }
    ctx.restore();
}
/** A round picture, or a coloured disc with the first letter. */
async function face(ctx, buffer, x, y, d, name) {
    const img = buffer ? await loadImage(buffer, { cache: false }).catch(() => null) : null;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#4e5058';
    ctx.fillRect(x, y, d, d);
    if (img)
        ctx.drawImage(img, x, y, d, d);
    else
        text(ctx, [...String(name ?? '?')][0]?.toUpperCase() ?? '?', x + d / 2, y + d * 0.66, F(d * 0.44, 700), '#ffffff', 'center');
    ctx.restore();
}
/** "Server Lookback: Last 30 days — Timezone: UTC", bold labels and plain values. Returns nothing. */
function lookbackLine(ctx, x, y, size, lookback, { label, value, dash = '—', weight = 400 }) {
    const parts = [['Server Lookback:', true], [` ${lookback} ${dash} `, false], ['Timezone:', true], [' UTC', false]];
    let cx = x;
    for (const [str, bold] of parts) {
        const font = F(size, bold ? 700 : weight);
        text(ctx, str, cx, y, font, bold ? label : value);
        cx += measure(font, str);
    }
}
async function poweredBy(ctx, right, y, size, colour, withLogo = true) {
    const font = F(size, 500);
    const label = 'Powered by rival';
    text(ctx, label, right, y, font, colour, 'right');
    if (!withLogo)
        return;
    const mark = await loadWatermark().catch(() => null);
    if (!mark?.img)
        return;
    const d = size * 1.45;
    const x = right - measure(font, label) - d - size * 0.45;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x + d / 2, y - size * 0.36, d / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(mark.img, x, y - size * 0.36 - d / 2, d, d);
    ctx.restore();
}
const top = (rows) => (rows ?? []).slice(0, ROWS);
const allNames = (d) => [d.messages?.users, d.messages?.channels, d.voice?.users, d.voice?.channels].flatMap((l) => top(l).map((r) => tidy(r.name)));
/**
 * Channel names lean on dividers the card's font does not have (│ ┃ ｜ ・ …), which would draw as
 * empty boxes. They become a plain bar or dot, spaced the way Discord shows them.
 */
export const tidyName = (name) => String(name ?? '')
    .replace(/\s*[\u2502\u2503\u2506\u2507\u250a\u250b\u2551\u254e\u254f\u2758\u2759\u275a\ufe31\ufe32\uff5c\uffe8\u01c0\u23d0]\s*/g, ' | ')
    .replace(/[\u30fb\uff65\u2981\u2219\u22c5\u2027]/g, '·')
    .replace(/[\u3000\u2000-\u200a]/g, ' ')
    .trim();
const tidy = tidyName;
/** A voice channel's name is drawn after a speaker, a text channel's after its #. */
const bare = (name) => tidy(name).replace(/^#/, '');

/* ------------------------------------------------------------------ compact */

export async function renderTopStatsCompact(d) {
    await canvasLib();
    const W = 640;
    const PAD = 10;
    const ROW = 35;
    const STEP = 40;
    const colW = (W - PAD * 2 - 10) / 2;
    const C = { card: '#1e1f22', row: '#2b2d31', rank: '#232428', well: '#1e1f22', text: '#dbdee1', soft: '#b5bac1', mute: '#949ba4' };
    const emoji = await preloadEmojiFor(d.title ?? '', allNames(d));
    const sections = [
        { title: 'Messages', hash: true, cols: [{ rows: top(d.messages?.users) }, { rows: top(d.messages?.channels) }] },
        { title: 'Voice Activity', cols: [{ rows: top(d.voice?.users) }, { rows: top(d.voice?.channels), voice: true }] },
    ];
    // A section is as tall as its longer column; an empty one is a single "No Data" row.
    const depth = (s) => Math.max(1, ...s.cols.map((c) => c.rows.length));
    const height = 78.5 + sections.reduce((n, s) => n + 20 + depth(s) * STEP - 5 + 25.5, 0) - 25.5 + 36;
    const { canvas, ctx } = await newCanvas(W, Math.round(height), SCALE);
    box(ctx, 0, 0, W, Math.round(height), 14, C.card);

    await icon(ctx, d.avatar, PAD, PAD, 48, 9, d.title, '#2b2d31');
    drawRichText(ctx, ellipsizeRich(F(22, 700), 22, d.title ?? '', W - 65 - PAD), 65, 31, { font: F(22, 700), size: 22, colour: C.text, emoji });
    fillPath24(ctx, TROPHY, 74, 46.5, 18, C.text);
    text(ctx, 'Top Statistics', 87.5, 52, F(16), C.mute);

    let y = 78.5;
    for (const s of sections) {
        if (s.hash)
            text(ctx, '#', PAD + 1, y + 10.5, F(20, 700), C.text);
        else
            fillPath24(ctx, SPEAKER, PAD + 9, y + 4, 19, C.text);
        text(ctx, s.title, PAD + 21.5, y + 10, F(17, 700), C.text);
        y += 20;
        s.cols.forEach((col, ci) => {
            const x = PAD + ci * (colW + 10);
            if (!col.rows.length) {
                box(ctx, x, y, colW, ROW, 4, C.row);
                text(ctx, 'No Data', x + 49.5, y + 23.5, F(16), C.text);
                return;
            }
            col.rows.forEach((r, i) => {
                const ry = y + i * STEP;
                box(ctx, x, ry, colW, ROW, 4, C.row);
                ctx.save();
                roundRectPath(ctx, x, ry, colW, ROW, 4);
                ctx.clip();
                ctx.fillStyle = C.rank;
                ctx.fillRect(x, ry, 39, ROW);
                ctx.restore();
                text(ctx, r.rank ?? i + 1, x + 19.5, ry + 23, F(15, 700), C.text, 'center');
                const value = String(r.value ?? '');
                const vw = Math.max(61, measure(F(16, 700), value) + 20);
                box(ctx, x + colW - 5 - vw, ry + 5, vw, 25, 4, C.well);
                text(ctx, value, x + colW - 15, ry + 23.5, F(16, 700), C.text, 'right');
                let nx = x + 49.5;
                let name = tidy(r.name);
                if (col.voice) {
                    fillPath24(ctx, SPEAKER, nx + 8, ry + 17.5, 17, C.soft);
                    nx += 21;
                    name = bare(name);
                }
                const room = x + colW - 5 - vw - 10 - nx;
                drawRichText(ctx, ellipsizeRich(F(16.5), 16.5, name, room), nx, ry + 23.5, { font: F(16.5), size: 16.5, colour: C.text, emoji });
            });
        });
        y += depth(s) * STEP - 5 + 25.5;
    }
    const fy = Math.round(height) - 14;
    lookbackLine(ctx, PAD + 2.5, fy, 12, d.lookback ?? '', { label: C.soft, value: C.soft });
    await poweredBy(ctx, W - PAD - 5, fy, 12.5, C.soft);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ avatars */

export async function renderTopStatsAvatars(d) {
    await canvasLib();
    const W = 820;
    const PAD = 24;
    const ROW = 48;
    const STEP = 54;
    const colW = (W - PAD * 2 - 24) / 2;
    const C = { card: '#2a2b2e', row: 'rgba(255,255,255,0.035)', well: '#1b1c1f', text: '#f4f5f6', soft: '#e3e5e8', mute: '#9da0a7', dim: '#8a8d94' };
    const emoji = await preloadEmojiFor(d.title ?? '', allNames(d));
    const sections = [
        { title: 'Messages', hash: true, cols: [{ rows: top(d.messages?.users), people: true }, { rows: top(d.messages?.channels) }] },
        { title: 'Voice Activity', cols: [{ rows: top(d.voice?.users), people: true }, { rows: top(d.voice?.channels), voice: true }] },
    ];
    const H = 118 + ROWS * STEP - 6 + 34 + ROWS * STEP - 6 + 38;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    box(ctx, 0, 0, W, H, 28, C.card);

    await icon(ctx, d.avatar, PAD, 18, 52, 12, d.title, '#1b1c1f');
    // Pills on the right first, so the name knows how much room it has.
    let right = W - PAD;
    for (const [label, caps] of [[d.span ?? '', false], [d.view ?? 'Overview', true]]) {
        if (!label)
            continue;
        const shown = caps ? label.toUpperCase() : label;
        ctx.save();
        try { ctx.letterSpacing = caps ? '0.7px' : '0px'; } catch { /* older canvas */ }
        ctx.font = F(13, 700);
        const w = ctx.measureText(shown).width + 34;
        box(ctx, right - w, 24, w, 38, 19, 'rgba(16,17,19,0.24)', 'rgba(255,255,255,0.15)', 1);
        ctx.fillStyle = C.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(shown, right - w / 2, 48);
        ctx.restore();
        right -= w + 10;
    }
    drawRichText(ctx, ellipsizeRich(F(23, 700), 23, d.title ?? '', right - 89 - 6), 89, 42.5, { font: F(23, 700), size: 23, colour: C.text, emoji });
    fillPath24(ctx, TROPHY, 96, 59, 17, '#dbdee1');
    text(ctx, 'Top Statistics', 108.5, 64, F(14, 700), C.mute);

    let y = 118;
    for (const s of sections) {
        if (s.hash)
            text(ctx, '#', PAD + 1, y - 11.5, F(19, 700), C.text);
        else
            fillPath24(ctx, SPEAKER, PAD + 8.5, y - 18, 19, C.text);
        text(ctx, s.title, PAD + (s.hash ? 22 : 24.5), y - 12, F(18, 700), C.text);
        for (let ci = 0; ci < s.cols.length; ci++) {
            const col = s.cols[ci];
            const x = PAD + ci * (colW + 24);
            for (let i = 0; i < ROWS; i++) {
                const r = col.rows[i];
                const ry = y + i * STEP;
                box(ctx, x, ry, colW, ROW, 11, C.row);
                if (!r) {
                    // An empty slot stays as a faint row; the first one says there is nothing yet.
                    if (i === 0)
                        text(ctx, 'No data yet', x + 16, ry + 29.5, F(15, 600), C.dim);
                    continue;
                }
                if (i === 0) {
                    const lit = ctx.createLinearGradient(x, 0, x + colW * 0.44, 0);
                    lit.addColorStop(0, 'rgba(255,255,255,0.27)');
                    lit.addColorStop(1, 'rgba(255,255,255,0)');
                    box(ctx, x, ry, colW, ROW, 11, lit, 'rgba(255,255,255,0.17)', 1);
                }
                if (col.people) {
                    await face(ctx, r.avatar, x + 4, ry + 4, 40, r.name);
                }
                else {
                    box(ctx, x + 4, ry + 4, 40, 40, 8, C.well);
                    text(ctx, r.rank ?? i + 1, x + 24, ry + 29.5, F(15, 700), C.text, 'center');
                }
                const value = String(r.value ?? '');
                const vw = Math.max(72, measure(F(15, 700), value) + 24);
                box(ctx, x + colW - 4 - vw, ry + 4, vw, 40, 8, C.well);
                text(ctx, value, x + colW - 4 - vw / 2, ry + 29.5, F(15, 700), C.text, 'center');
                let nx = x + 54;
                let name = tidy(r.name);
                if (col.voice) {
                    fillPath24(ctx, SPEAKER, nx + 9, ry + 24, 19, 'rgba(244,245,246,0.72)');
                    nx += 25;
                    name = bare(name);
                }
                const [size, weight] = col.people ? [15, 700] : [16, 500];
                const room = x + colW - 4 - vw - 12 - nx;
                drawRichText(ctx, ellipsizeRich(F(size, weight), size, name, room), nx, ry + 29.5, { font: F(size, weight), size, colour: col.people ? C.text : C.soft, emoji });
            }
        }
        y += ROWS * STEP - 6 + 34;
    }
    lookbackLine(ctx, PAD, H - 16, 12, d.lookback ?? '', { label: C.soft, value: C.dim, dash: '-', weight: 700 });
    await poweredBy(ctx, W - PAD, H - 16, 12, C.dim, false);
    return toPng(canvas);
}

/* ======================================================================================================
   Four more looks (hesis, 20:12 on 2026-11-24: "add more /server stats designs, more layout designs"), all
   drawn for bounty. They take the same data as the two above, with five rows a list instead of three, every
   person's picture, and the period's totals:
     d.totals: { messages: "14,288", voice: "312h 5m" }
   renderTopStatsPodium   the top three people on a podium for messages and for voice, then the top channels
   renderTopStatsBars     every list as bars measured against its leader, five a list, two columns
   renderTopStatsMidnight deep violet: the period's totals and leaders as tiles, then the top three with pictures
   renderTopStatsLight    a light card: numbered top three for messages and voice, people and channels
   ====================================================================================================== */

const top5 = (rows) => (rows ?? []).slice(0, 5);
const allNames5 = (d) => [d.messages?.users, d.messages?.channels, d.voice?.users, d.voice?.channels].flatMap((l) => top5(l).map((r) => tidy(r.name)));
const CROWN = 'M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z';

/** The heading the new looks share: the server's icon, its name, "Top Statistics", and the lookback as a pill. */
async function headerRow(ctx, d, { W, PAD, C, emoji, pillFill, pillStroke, pillText, trophy = C.mute }) {
    // A server without an icon gets its first letter; the light card needs a dark one to show up.
    await icon(ctx, d.avatar, PAD, 22, 52, 14, d.title, C.iconWell ?? C.well, C.iconLetter);
    let right = W - PAD;
    if (d.span) {
        ctx.save();
        ctx.font = F(13, 700);
        const w = ctx.measureText(d.span).width + 32;
        box(ctx, right - w, 29, w, 36, 18, pillFill, pillStroke, 1);
        text(ctx, d.span, right - w / 2, 52, F(13, 700), pillText, 'center');
        ctx.restore();
        right -= w + 12;
    }
    drawRichText(ctx, ellipsizeRich(F(23, 700), 23, d.title ?? '', right - PAD - 66), PAD + 66, 45, { font: F(23, 700), size: 23, colour: C.text, emoji });
    fillPath24(ctx, TROPHY, PAD + 74, 63, 16, trophy);
    text(ctx, 'Top Statistics', PAD + 86, 68, F(14, 600), C.mute);
}
/** A section's little heading: # Messages, or a speaker and Voice Activity. */
function sectionTitle(ctx, x, y, voice, colour, size = 17, label) {
    if (voice)
        fillPath24(ctx, SPEAKER, x + 9, y - 6, size + 1, colour);
    else
        text(ctx, '#', x + 1, y, F(size + 2, 700), colour);
    text(ctx, label ?? (voice ? 'Voice Activity' : 'Messages'), x + (voice ? 24 : 20), y, F(size, 700), colour);
}

/* ------------------------------------------------------------------ podium */

export async function renderTopStatsPodium(d) {
    await canvasLib();
    const W = 900, PAD = 26, GAP = 20;
    const C = { card: '#141218', panel: 'rgba(255,255,255,0.035)', line: 'rgba(255,255,255,0.07)', well: '#211e27', text: '#f4f2f7', soft: '#d9d6df', mute: '#9a97a3', dim: '#7c7985' };
    const MEDAL = { 1: ['#f6c75a', 'rgba(246,199,90,'], 2: ['#cfd3dc', 'rgba(207,211,220,'], 3: ['#d9925c', 'rgba(217,146,92,'] };
    const emoji = await preloadEmojiFor(d.title ?? '', allNames(d));
    const pw = (W - PAD * 2 - GAP) / 2;
    const y0 = 108, base = 300, CH = 3, STEP = 46;
    const ph = base + 18 + CH * STEP + 10;
    const H = y0 + ph + 46;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    box(ctx, 0, 0, W, H, 26, C.card);
    const glow = ctx.createRadialGradient(W / 2, -40, 10, W / 2, -40, 520);
    glow.addColorStop(0, 'rgba(139,92,246,0.22)');
    glow.addColorStop(1, 'rgba(139,92,246,0)');
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 26);
    ctx.clip();
    ctx.fillStyle = glow;
    // The whole card: the glow reaches y 480, and a shorter fill left a hard line across the panels.
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    await headerRow(ctx, d, { W, PAD, C, emoji, pillFill: 'rgba(255,255,255,0.05)', pillStroke: 'rgba(255,255,255,0.12)', pillText: C.text });

    const panels = [
        { voice: false, people: top(d.messages?.users), channels: top(d.messages?.channels) },
        { voice: true, people: top(d.voice?.users), channels: top(d.voice?.channels) },
    ];
    for (let pi = 0; pi < panels.length; pi++) {
        const p = panels[pi];
        const px = PAD + pi * (pw + GAP);
        box(ctx, px, y0, pw, ph, 22, C.panel, C.line, 1);
        sectionTitle(ctx, px + 20, y0 + 36, p.voice, C.text);
        const cx = px + pw / 2;
        // Second on the left, first in the middle and highest, third on the right.
        for (const [rank, dx] of [[2, -128], [1, 0], [3, 128]]) {
            const r = p.people[rank - 1];
            const [solid, rgba] = MEDAL[rank];
            const bw = 108, bh = { 1: 74, 2: 50, 3: 36 }[rank];
            const bx = cx + dx - bw / 2, by = y0 + base - bh;
            const g = ctx.createLinearGradient(0, by, 0, by + bh);
            g.addColorStop(0, `${rgba}0.30)`);
            g.addColorStop(1, `${rgba}0.04)`);
            ctx.save();
            roundRectPath(ctx, bx, by, bw, bh, 12);
            ctx.fillStyle = g;
            ctx.fill();
            ctx.strokeStyle = `${rgba}0.35)`;
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.restore();
            text(ctx, String(rank), cx + dx, by + Math.min(bh - 10, 38), F(rank === 1 ? 26 : 21, 800), solid, 'center');
            const dia = rank === 1 ? 78 : 60;
            const valueY = by - 12, nameY = valueY - 19, top_ = nameY - 22 - dia;
            if (!r) {
                ctx.save();
                ctx.setLineDash([4, 4]);
                ctx.strokeStyle = C.line;
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(cx + dx, top_ + dia / 2, dia / 2, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
                text(ctx, '—', cx + dx, nameY, F(14, 600), C.dim, 'center');
                continue;
            }
            // A ring in the medal's colour round each picture, and a crown over the leader.
            ctx.save();
            ctx.beginPath();
            ctx.arc(cx + dx, top_ + dia / 2, dia / 2 + 3, 0, Math.PI * 2);
            ctx.fillStyle = solid;
            ctx.fill();
            ctx.restore();
            await face(ctx, r.avatar, cx + dx - dia / 2, top_, dia, r.name);
            if (rank === 1)
                fillPath24(ctx, CROWN, cx, top_ - 16, 22, solid);
            const nameFont = F(rank === 1 ? 15.5 : 14, 700);
            drawRichText(ctx, ellipsizeRich(nameFont, rank === 1 ? 15.5 : 14, String(r.name ?? ''), 118), cx + dx - Math.min(118, measureRich(nameFont, rank === 1 ? 15.5 : 14, ellipsizeRich(nameFont, rank === 1 ? 15.5 : 14, String(r.name ?? ''), 118))) / 2, nameY, { font: nameFont, size: rank === 1 ? 15.5 : 14, colour: C.text, emoji });
            text(ctx, String(r.value ?? ''), cx + dx, valueY, F(13, 600), C.mute, 'center');
        }
        // The top channels under the podium.
        let ry = y0 + base + 18;
        if (!p.channels.length)
            text(ctx, 'No channels yet', px + 20, ry + 26, F(14, 600), C.dim);
        for (let i = 0; i < p.channels.length; i++) {
            const r = p.channels[i];
            box(ctx, px + 14, ry, pw - 28, 40, 10, 'rgba(255,255,255,0.035)');
            text(ctx, String(r.rank ?? i + 1), px + 34, ry + 26, F(14, 700), C.mute, 'center');
            let nx = px + 52;
            let name = tidy(r.name);
            if (p.voice) {
                fillPath24(ctx, SPEAKER, nx + 8, ry + 20, 16, C.mute);
                nx += 20;
                name = bare(name);
            }
            const value = String(r.value ?? '');
            const vw = measure(F(14, 700), value);
            text(ctx, value, px + pw - 28, ry + 26, F(14, 700), C.text, 'right');
            drawRichText(ctx, ellipsizeRich(F(15, 500), 15, name, px + pw - 40 - vw - nx), nx, ry + 26, { font: F(15, 500), size: 15, colour: C.soft, emoji });
            ry += STEP;
        }
    }
    lookbackLine(ctx, PAD, H - 18, 12, d.lookback ?? '', { label: C.soft, value: C.dim, weight: 500 });
    await poweredBy(ctx, W - PAD, H - 18, 12, C.dim, false);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ bars */

export async function renderTopStatsBars(d) {
    await canvasLib();
    const W = 920, PAD = 26, GAP = 22, ROW = 38, STEP = 44;
    const C = { card: '#101013', line: 'rgba(255,255,255,0.06)', track: 'rgba(255,255,255,0.04)', well: '#1d1d22', text: '#f3f3f6', soft: '#d6d6dc', mute: '#94949e', dim: '#73737c' };
    const TINT = { messages: [139, 92, 246], voice: [56, 189, 248] };
    const emoji = await preloadEmojiFor(d.title ?? '', allNames5(d));
    const cw = (W - PAD * 2 - GAP) / 2;
    const y0 = 116;
    const colH = 34 + 26 + 5 * STEP + 16 + 26 + 5 * STEP;
    const H = y0 + colH + 50;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    box(ctx, 0, 0, W, H, 24, C.card, C.line, 1);
    await headerRow(ctx, d, { W, PAD, C, emoji, pillFill: 'rgba(255,255,255,0.05)', pillStroke: 'rgba(255,255,255,0.12)', pillText: C.text });

    const cols = [
        { voice: false, tint: TINT.messages, lists: [['Members', top5(d.messages?.users), true], ['Channels', top5(d.messages?.channels), false]] },
        { voice: true, tint: TINT.voice, lists: [['Members', top5(d.voice?.users), true], ['Channels', top5(d.voice?.channels), false]] },
    ];
    for (let ci = 0; ci < cols.length; ci++) {
        const col = cols[ci];
        const x = PAD + ci * (cw + GAP);
        const [r0, g0, b0] = col.tint;
        sectionTitle(ctx, x, y0 + 10, col.voice, C.text, 18);
        let y = y0 + 34;
        for (const [label, rows, people] of col.lists) {
            text(ctx, label.toUpperCase(), x + 2, y + 6, F(11.5, 700), C.dim);
            y += 18;
            const most = Math.max(1, ...rows.map((r) => Number(r.raw) || 0));
            if (!rows.length) {
                box(ctx, x, y, cw, ROW, 10, C.track);
                text(ctx, 'No data yet', x + 14, y + 24, F(14, 600), C.dim);
            }
            for (let i = 0; i < 5; i++) {
                const r = rows[i];
                const ry = y + i * STEP;
                if (!r)
                    continue;
                box(ctx, x, ry, cw, ROW, 10, C.track);
                const share = Math.max(0.06, (Number(r.raw) || 0) / most);
                const fill = ctx.createLinearGradient(x, 0, x + cw * share, 0);
                fill.addColorStop(0, `rgba(${r0},${g0},${b0},${i === 0 ? 0.55 : 0.38})`);
                fill.addColorStop(1, `rgba(${r0},${g0},${b0},${i === 0 ? 0.22 : 0.12})`);
                box(ctx, x, ry, cw * share, ROW, 10, fill);
                let nx = x + 12;
                if (people) {
                    await face(ctx, r.avatar, x + 6, ry + 5, 28, r.name);
                    nx = x + 42;
                }
                else {
                    text(ctx, String(r.rank ?? i + 1), x + 18, ry + 24.5, F(13.5, 700), C.soft, 'center');
                    nx = x + 34;
                }
                let name = tidy(r.name);
                if (!people && col.voice) {
                    fillPath24(ctx, SPEAKER, nx + 7, ry + 19, 15, C.soft);
                    nx += 19;
                    name = bare(name);
                }
                const value = String(r.value ?? '');
                const vw = measure(F(14, 700), value);
                text(ctx, value, x + cw - 12, ry + 24.5, F(14, 700), C.text, 'right');
                drawRichText(ctx, ellipsizeRich(F(14.5, people ? 600 : 500), 14.5, name, x + cw - 24 - vw - nx), nx, ry + 24.5, { font: F(14.5, people ? 600 : 500), size: 14.5, colour: C.text, emoji });
            }
            y += 5 * STEP + 16;
        }
    }
    lookbackLine(ctx, PAD, H - 18, 12, d.lookback ?? '', { label: C.soft, value: C.dim, weight: 500 });
    await poweredBy(ctx, W - PAD, H - 18, 12, C.dim, false);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ midnight */

export async function renderTopStatsMidnight(d) {
    await canvasLib();
    const W = 880, PAD = 26, GAP = 12;
    const C = { text: '#f6f2ff', soft: '#ddd3f3', mute: '#a89cc4', dim: '#8a7fa6', well: '#231a38', tile: 'rgba(255,255,255,0.055)', line: 'rgba(206,186,255,0.14)' };
    const emoji = await preloadEmojiFor(d.title ?? '', allNames(d));
    const tilesY = 108, tileH = 104, listY = tilesY + tileH + 30, ROWH = 50;
    const H = listY + 32 + 3 * ROWH + 44;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 26);
    ctx.clip();
    const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
    bg.addColorStop(0, '#24163f');
    bg.addColorStop(0.55, '#150f25');
    bg.addColorStop(1, '#0e0b17');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W - 80, 0, 10, W - 80, 0, 420);
    glow.addColorStop(0, 'rgba(167,121,255,0.30)');
    glow.addColorStop(1, 'rgba(167,121,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    box(ctx, 0.5, 0.5, W - 1, H - 1, 26, null, C.line, 1);
    await headerRow(ctx, d, { W, PAD, C, emoji, pillFill: 'rgba(255,255,255,0.07)', pillStroke: C.line, pillText: C.text, trophy: '#cbb6ff' });

    const leadMsg = d.messages?.users?.[0], leadVoice = d.voice?.users?.[0], leadCh = d.messages?.channels?.[0];
    const tiles = [
        { label: 'MESSAGES', value: d.totals?.messages ?? '0', sub: d.lookback ?? '' },
        { label: 'VOICE', value: d.totals?.voice ?? '0m', sub: 'time in voice channels' },
        { label: 'TOP MEMBER', person: leadMsg, value: leadMsg?.name ?? '—', sub: leadMsg ? `${leadMsg.value} messages` : 'no messages yet' },
        { label: 'TOP CHANNEL', value: leadCh ? tidy(leadCh.name) : '—', sub: leadCh ? `${leadCh.value} messages` : 'no messages yet' },
    ];
    const tw = (W - PAD * 2 - GAP * 3) / 4;
    for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i];
        const x = PAD + i * (tw + GAP);
        box(ctx, x, tilesY, tw, tileH, 18, C.tile, C.line, 1);
        text(ctx, t.label, x + 16, tilesY + 28, F(11.5, 700), C.mute);
        let vx = x + 16;
        if (t.person) {
            await face(ctx, t.person.avatar, x + 16, tilesY + 42, 30, t.person.name);
            vx = x + 54;
        }
        const big = t.person || i === 3 ? 18 : 27;
        drawRichText(ctx, ellipsizeRich(F(big, 800), big, String(t.value), x + tw - 14 - vx), vx, tilesY + (big > 20 ? 66 : 63), { font: F(big, 800), size: big, colour: C.text, emoji });
        text(ctx, t.sub, x + 16, tilesY + 89, F(12.5, 500), C.dim);
    }

    const cols = [
        { label: 'Top chatters', rows: top(d.messages?.users), voice: false },
        { label: 'Most time in voice', rows: top(d.voice?.users), voice: true },
    ];
    const cw = (W - PAD * 2 - 20) / 2;
    for (let ci = 0; ci < cols.length; ci++) {
        const col = cols[ci];
        const x = PAD + ci * (cw + 20);
        sectionTitle(ctx, x, listY + 14, col.voice, C.text, 16, col.label);
        if (!col.rows.length)
            text(ctx, 'No data yet', x + 2, listY + 58, F(14, 600), C.dim);
        for (let i = 0; i < col.rows.length; i++) {
            const r = col.rows[i];
            const ry = listY + 32 + i * ROWH;
            box(ctx, x, ry, cw, ROWH - 8, 13, i === 0 ? 'rgba(167,121,255,0.16)' : C.tile, i === 0 ? 'rgba(196,170,255,0.30)' : null, 1);
            text(ctx, String(i + 1), x + 18, ry + 27, F(14, 800), i === 0 ? '#e3d4ff' : C.mute, 'center');
            await face(ctx, r.avatar, x + 34, ry + 6, 30, r.name);
            const value = String(r.value ?? '');
            const vw = measure(F(14, 700), value);
            text(ctx, value, x + cw - 14, ry + 27, F(14, 700), C.text, 'right');
            drawRichText(ctx, ellipsizeRich(F(15, 600), 15, String(r.name ?? ''), x + cw - 30 - vw - (x + 74)), x + 74, ry + 27, { font: F(15, 600), size: 15, colour: C.text, emoji });
        }
    }
    lookbackLine(ctx, PAD, H - 18, 12, d.lookback ?? '', { label: C.soft, value: C.dim, weight: 500 });
    await poweredBy(ctx, W - PAD, H - 18, 12, C.dim, false);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ light */

export async function renderTopStatsLight(d) {
    await canvasLib();
    const W = 760, PAD = 24, ROW = 42, STEP = 48;
    const C = { card: '#f6f5fa', row: '#ffffff', line: '#e5e3ee', text: '#1d1b24', soft: '#3c3947', mute: '#6e6b7b', dim: '#8d8a99', chip: '#ece6fd', chipText: '#5b32c9', well: '#efedf5', iconWell: '#ece6fd', iconLetter: '#5b32c9' };
    const emoji = await preloadEmojiFor(d.title ?? '', allNames(d));
    const cw = (W - PAD * 2 - 16) / 2;
    const y0 = 110;
    const sectionH = 30 + 3 * STEP + 18;
    const H = y0 + sectionH * 2 + 34;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    box(ctx, 0, 0, W, H, 24, C.card, C.line, 1);
    await headerRow(ctx, d, { W, PAD, C, emoji, pillFill: '#ffffff', pillStroke: C.line, pillText: C.soft });

    const sections = [
        { voice: false, cols: [[top(d.messages?.users), true], [top(d.messages?.channels), false]] },
        { voice: true, cols: [[top(d.voice?.users), true], [top(d.voice?.channels), false]] },
    ];
    let y = y0;
    for (const s of sections) {
        sectionTitle(ctx, PAD, y + 12, s.voice, C.text, 17);
        const ry0 = y + 28;
        for (let ci = 0; ci < 2; ci++) {
            const [rows, people] = s.cols[ci];
            const x = PAD + ci * (cw + 16);
            if (!rows.length) {
                box(ctx, x, ry0, cw, ROW, 12, C.row, C.line, 1);
                text(ctx, 'No data yet', x + 16, ry0 + 26.5, F(14, 600), C.dim);
            }
            for (let i = 0; i < rows.length; i++) {
                const r = rows[i];
                const ry = ry0 + i * STEP;
                ctx.save();
                ctx.shadowColor = 'rgba(40,30,80,0.07)';
                ctx.shadowBlur = 10;
                ctx.shadowOffsetY = 2;
                box(ctx, x, ry, cw, ROW, 12, C.row);
                ctx.restore();
                box(ctx, x, ry, cw, ROW, 12, null, C.line, 1);
                let nx;
                if (people) {
                    await face(ctx, r.avatar, x + 7, ry + 6, 30, r.name);
                    nx = x + 46;
                }
                else {
                    box(ctx, x + 7, ry + 7, 28, 28, 8, i === 0 ? C.chip : C.well);
                    text(ctx, String(r.rank ?? i + 1), x + 21, ry + 26, F(13.5, 800), i === 0 ? C.chipText : C.mute, 'center');
                    nx = x + 44;
                }
                let name = tidy(r.name);
                if (!people && s.voice) {
                    fillPath24(ctx, SPEAKER, nx + 7, ry + 21, 15, C.mute);
                    nx += 19;
                    name = bare(name);
                }
                const value = String(r.value ?? '');
                const vw = Math.max(54, measure(F(13.5, 700), value) + 18);
                box(ctx, x + cw - 7 - vw, ry + 8, vw, 26, 13, i === 0 ? C.chip : C.well);
                text(ctx, value, x + cw - 7 - vw / 2, ry + 25.5, F(13.5, 700), i === 0 ? C.chipText : C.soft, 'center');
                drawRichText(ctx, ellipsizeRich(F(15, people ? 650 : 500), 15, name, x + cw - 18 - vw - nx), nx, ry + 26.5, { font: F(15, people ? 650 : 500), size: 15, colour: C.text, emoji });
            }
        }
        y += sectionH;
    }
    lookbackLine(ctx, PAD, H - 16, 12, d.lookback ?? '', { label: C.soft, value: C.mute, weight: 500 });
    await poweredBy(ctx, W - PAD, H - 16, 12, C.mute, false);
    return toPng(canvas);
}
