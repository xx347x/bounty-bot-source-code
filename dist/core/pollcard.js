/**
 * The poll card: Discord's own poll, drawn as a picture so bounty can post every kind of poll
 * (anonymous, hidden results, quizzes, ratings, role-locked, no end date) with the same look.
 * Sizes and colours are taken from Discord's mobile poll (ash theme), 320 pt wide at 3x.
 *
 * renderPollCard(p) → PNG Buffer
 * p: {
 *   question: string,
 *   sub?: string                    ("Select one answer"; leave out when closed),
 *   options: [{ label, votes, stars? }]  (stars: 1-5, drawn as gold stars instead of the label),
 *   showResults?: boolean           (false = hidden results: no bars or counts),
 *   multi?: boolean                 (square checkboxes instead of round ones),
 *   selected?: number[]             (this viewer's picks: white outline and check),
 *   winners?: number[]              (green outline and check: the winners of a closed poll, a quiz's answer),
 *   footer: string[]                (joined with " • ": "22 votes", "20h left"),
 * }
 */
import { canvasLib, fontString, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { drawRichText, ellipsizeRich, measureRich, preloadEmojiFor, wrapRich } from './socialkit.js';

const W = 320;
const SCALE = 3;
const PAD = 16;
const FAMILY = '"gg sans", BountySans, "Noto Sans", Arial, sans-serif';
const F = (size, weight = 400) => fontString(FAMILY, size, { weight });
const C = {
    card: '#3e3f44', cardLine: '#494a4f',
    option: '#45464b', bar: '#535459',
    text: '#f2f3f5', soft: '#dbdee1', mute: '#b5bac1',
    pick: '#e3e5e8', pickBar: '#5d5f66',
    green: '#4fa167', greenBar: '#44584f', greenLine: '#5a9e6b',
    ring: '#a3a6ad',
};
const OPTION_H = 58;
const OPTION_H_PLAIN = 46;
const GAP = 8;
const MARK = 24;

/** `<:name:id>` custom emoji become `:name:` in the picture (the buttons still show the real one). */
const plain = (s) => String(s ?? '').replace(/<a?:(\w{2,32}):\d{17,20}>/g, ':$1:').replace(/\s+/g, ' ').trim();

export const votesText = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'vote' : 'votes'}`;

/** Percentages that add up to 100, like Discord's (largest remainder). */
export function percentages(counts) {
    const total = counts.reduce((a, b) => a + b, 0);
    if (!total)
        return counts.map(() => 0);
    const raw = counts.map((c) => (c / total) * 100);
    const out = raw.map(Math.floor);
    let left = 100 - out.reduce((a, b) => a + b, 0);
    const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
    for (const [, i] of order) {
        if (left <= 0)
            break;
        if (counts[i] > 0) {
            out[i] += 1;
            left -= 1;
        }
    }
    return out;
}

function tick(ctx, cx, cy, colour = '#ffffff') {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 5.4, cy + 0.4);
    ctx.lineTo(cx - 1.6, cy + 4.2);
    ctx.lineTo(cx + 5.8, cy - 4.2);
    ctx.stroke();
    ctx.restore();
}

/** A row of gold stars (rating polls), drawn as shapes so they never depend on an emoji download. */
function stars(ctx, n, x, baseline, size = 15) {
    ctx.save();
    ctx.fillStyle = '#f0b232';
    for (let k = 0; k < n; k++) {
        const cx = x + size / 2 + k * (size + 3);
        const cy = baseline - size * 0.42;
        ctx.beginPath();
        for (let j = 0; j < 10; j++) {
            const r = j % 2 === 0 ? size / 2 : size / 4.6;
            const a = -Math.PI / 2 + (j * Math.PI) / 5;
            const px = cx + r * Math.cos(a);
            const py = cy + r * Math.sin(a);
            if (j === 0)
                ctx.moveTo(px, py);
            else
                ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
    }
    ctx.restore();
}

/** The round (or square, for multiple choice) mark on the right of an option. */
function mark(ctx, cx, cy, { multi, colour = null, ring = false }) {
    ctx.save();
    if (multi)
        roundRectPath(ctx, cx - 11, cy - 11, 22, 22, 6);
    else {
        ctx.beginPath();
        ctx.arc(cx, cy, MARK / 2, 0, Math.PI * 2);
    }
    if (colour) {
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.restore();
        // A white mark carries a dark tick; the green one keeps its white tick.
        tick(ctx, cx, cy, colour === C.pick ? '#2b2d31' : '#ffffff');
        return;
    }
    if (ring) {
        ctx.strokeStyle = C.ring;
        ctx.lineWidth = 1.6;
        if (multi) {
            ctx.restore();
            ctx.save();
            roundRectPath(ctx, cx - 10, cy - 10, 20, 20, 5);
            ctx.strokeStyle = C.ring;
            ctx.lineWidth = 1.6;
        }
        else {
            ctx.beginPath();
            ctx.arc(cx, cy, 10, 0, Math.PI * 2);
        }
        ctx.stroke();
    }
    ctx.restore();
}

export async function renderPollCard(p) {
    await canvasLib();
    const options = (p.options ?? []).map((o) => ({ label: plain(o.label) || '…', votes: Math.max(0, Number(o.votes) || 0), stars: Number(o.stars) || 0 }));
    const results = p.showResults !== false;
    const selected = new Set(p.selected ?? []);
    const winners = new Set(p.winners ?? []);
    const pct = percentages(options.map((o) => o.votes));
    const question = plain(p.question) || 'Poll';
    const footer = (p.footer ?? []).filter(Boolean).join(' • ');
    const emoji = await preloadEmojiFor(question, options.map((o) => o.label), footer, p.sub ?? '');

    const inner = W - PAD * 2;
    const qFont = F(17, 700);
    let qLines = wrapRich(qFont, 17, question, inner);
    if (qLines.length > 5)
        qLines = [...qLines.slice(0, 4), ellipsizeRich(qFont, 17, qLines.slice(4).join(' '), inner)];
    const optH = results ? OPTION_H : OPTION_H_PLAIN;
    const anyMark = !results || selected.size > 0 || winners.size > 0;

    let height = 20 + qLines.length * 22;
    if (p.sub)
        height += 6 + 18;
    height += 14 + options.length * optH + Math.max(0, options.length - 1) * GAP;
    if (footer)
        height += 16 + 18;
    height += 18;

    const { canvas, ctx } = await newCanvas(W, height, SCALE);
    // The card itself; the corners outside it stay see-through.
    roundRectPath(ctx, 0.5, 0.5, W - 1, height - 1, 16);
    ctx.fillStyle = C.card;
    ctx.fill();
    ctx.strokeStyle = C.cardLine;
    ctx.lineWidth = 1;
    ctx.stroke();

    let y = 20;
    for (const line of qLines) {
        drawRichText(ctx, line, PAD, y + 16, { font: qFont, size: 17, colour: C.text, emoji });
        y += 22;
    }
    if (p.sub) {
        y += 6;
        drawRichText(ctx, ellipsizeRich(F(14.5), 14.5, p.sub, inner), PAD, y + 14, { font: F(14.5), size: 14.5, colour: C.mute, emoji });
        y += 18;
    }
    y += 14;

    options.forEach((o, i) => {
        const x = PAD;
        const top = y;
        const chosen = selected.has(i);
        const won = winners.has(i);
        // Box, then the result bar clipped to its rounded shape.
        ctx.save();
        roundRectPath(ctx, x, top, inner, optH, 9);
        ctx.fillStyle = C.option;
        ctx.fill();
        if (results && pct[i] > 0) {
            ctx.clip();
            ctx.fillStyle = won ? C.greenBar : chosen ? C.pickBar : C.bar;
            ctx.fillRect(x, top, inner * (pct[i] / 100), optH);
        }
        ctx.restore();
        if (won || chosen) {
            ctx.save();
            roundRectPath(ctx, x + 0.75, top + 0.75, inner - 1.5, optH - 1.5, 8.5);
            ctx.strokeStyle = won ? C.greenLine : C.pick;
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.restore();
        }
        const markX = x + inner - 16 - MARK / 2;
        const labelW = inner - 32 - (anyMark ? MARK + 10 : 0);
        const lFont = F(16, 600);
        const labelAt = (baseline) => (o.stars
            ? stars(ctx, Math.min(5, o.stars), x + 16, baseline)
            : drawRichText(ctx, ellipsizeRich(lFont, 16, o.label, labelW), x + 16, baseline, { font: lFont, size: 16, colour: C.text, emoji }));
        if (results) {
            labelAt(top + 25);
            const pFont = F(14.5, 700);
            const ptext = `${pct[i]}%`;
            ctx.font = pFont;
            ctx.fillStyle = C.text;
            ctx.fillText(ptext, x + 16, top + 45);
            const pw = measureRich(pFont, 14.5, ptext);
            ctx.font = F(14.5);
            ctx.fillStyle = C.soft;
            ctx.fillText(votesText(o.votes), x + 16 + pw + 5, top + 45);
        }
        else {
            labelAt(top + optH / 2 + 6);
        }
        if (won)
            mark(ctx, markX, top + optH / 2, { multi: false, colour: C.green });
        else if (chosen)
            mark(ctx, markX, top + optH / 2, { multi: p.multi, colour: C.pick });
        else if (!results)
            mark(ctx, markX, top + optH / 2, { multi: p.multi, ring: true });
        y += optH + GAP;
    });
    y -= GAP;

    if (footer) {
        y += 16;
        drawRichText(ctx, ellipsizeRich(F(14.5, 500), 14.5, footer, inner), PAD, y + 14, { font: F(14.5, 500), size: 14.5, colour: C.mute, emoji });
    }
    return toPng(canvas);
}
