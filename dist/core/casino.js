/**
 * Card games drawn as pictures: the blackjack and poker tables (`/gamble blackjack`, `/gamble poker`).
 *
 * A light table under a black header and result bar, real playing cards (suits drawn as paths, so they
 * never depend on a font having ♠♥♦♣), face-down cards in bounty graphite, and a total or hand name per row.
 *
 *   renderBlackjack({ dealer, you, hideHole, dealerTotal, youTotal, result, tone, note }) → PNG Buffer
 *   renderPoker({ bot, board, you, hideBot, shown, labels, pills, result, tone, note }) → PNG Buffer
 *
 * Cards are { r: 'A'|'2'..'10'|'J'|'Q'|'K', s: 'S'|'H'|'D'|'C' }. Also exported: the deck, blackjack
 * totals and a Texas hold'em hand judge (best five of seven).
 */
import { canvasLib, fillRound, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LOGO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'logo.png');
const SANS = 'BountySans, "gg sans", Inter, Arial, sans-serif';
const font = (size, weight = 700) => `${weight} ${size}px ${SANS}`;

/* ------------------------------------------------------------------ cards */

export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const SUITS = ['S', 'H', 'D', 'C'];
const RED = new Set(['H', 'D']);

/** A shuffled 52-card deck (Fisher–Yates with crypto-strength randomness where available). */
export function deck() {
    const cards = SUITS.flatMap((s) => RANKS.map((r) => ({ r, s })));
    const rand = (n) => {
        if (globalThis.crypto?.getRandomValues) {
            const a = new Uint32Array(1);
            globalThis.crypto.getRandomValues(a);
            return a[0] % n;
        }
        return Math.floor(Math.random() * n);
    };
    for (let i = cards.length - 1; i > 0; i--) {
        const j = rand(i + 1);
        [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
}

/** Blackjack total, counting aces as 11 until that would bust. `soft` when an ace is still worth 11. */
export function bjTotal(cards) {
    let total = 0, aces = 0;
    for (const c of cards) {
        if (c.r === 'A') { total += 11; aces++; }
        else total += ['J', 'Q', 'K'].includes(c.r) ? 10 : Number(c.r);
    }
    while (total > 21 && aces) { total -= 10; aces--; }
    return { total, soft: aces > 0 };
}
export const isBlackjack = (cards) => cards.length === 2 && bjTotal(cards).total === 21;

/* ------------------------------------------------------------------ poker */

const VALUE = Object.fromEntries(RANKS.map((r, i) => [r, i + 2]));
const PLURAL = { 2: 'Twos', 3: 'Threes', 4: 'Fours', 5: 'Fives', 6: 'Sixes', 7: 'Sevens', 8: 'Eights', 9: 'Nines', 10: 'Tens', 11: 'Jacks', 12: 'Queens', 13: 'Kings', 14: 'Aces' };
const SINGLE = { 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight', 9: 'Nine', 10: 'Ten', 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };

/** Score five cards: [category 0–8, ...tiebreak values], higher is better, plus a name. */
function score5(cards) {
    const v = cards.map((c) => VALUE[c.r]).sort((a, b) => b - a);
    const flush = cards.every((c) => c.s === cards[0].s);
    const uniq = [...new Set(v)];
    let straightHigh = 0;
    if (uniq.length === 5) {
        if (v[0] - v[4] === 4) straightHigh = v[0];
        else if (v.join() === '14,5,4,3,2') straightHigh = 5; // the wheel
    }
    const counts = Object.entries(v.reduce((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {}))
        .map(([val, n]) => [Number(val), n]).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    const order = counts.map(([val]) => val);
    if (straightHigh && flush) return { rank: [8, straightHigh], name: straightHigh === 14 ? 'Royal flush' : 'Straight flush' };
    if (counts[0][1] === 4) return { rank: [7, ...order], name: `Four ${PLURAL[order[0]]}` };
    if (counts[0][1] === 3 && counts[1][1] === 2) return { rank: [6, ...order], name: `${PLURAL[order[0]]} full of ${PLURAL[order[1]]}` };
    if (flush) return { rank: [5, ...v], name: `Flush, ${SINGLE[v[0]]} high` };
    if (straightHigh) return { rank: [4, straightHigh], name: `Straight, ${SINGLE[straightHigh]} high` };
    if (counts[0][1] === 3) return { rank: [3, ...order], name: `Three ${PLURAL[order[0]]}` };
    if (counts[0][1] === 2 && counts[1][1] === 2) return { rank: [2, ...order], name: `Two pair, ${PLURAL[order[0]]} and ${PLURAL[order[1]]}` };
    if (counts[0][1] === 2) return { rank: [1, ...order], name: `Pair of ${PLURAL[order[0]]}` };
    return { rank: [0, ...v], name: `${SINGLE[v[0]]} high` };
}
const cmp = (a, b) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const d = (a[i] ?? 0) - (b[i] ?? 0);
        if (d) return d;
    }
    return 0;
};
/** The best five-card hand from any number of cards (hold'em: two hole cards plus the board). */
export function bestHand(cards) {
    let best = null;
    const n = cards.length;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
        const s = score5([cards[a], cards[b], cards[c], cards[d], cards[e]]);
        if (!best || cmp(s.rank, best.rank) > 0) best = s;
    }
    return best;
}
/** >0 when `a` wins, <0 when `b` wins, 0 for a split pot. */
export const compareHands = (a, b) => cmp(a.rank, b.rank);

/* ------------------------------------------------------------------ drawing */

export function suitPath(ctx, s, cx, cy, size) {
    const k = size;
    ctx.beginPath();
    if (s === 'H') {
        ctx.moveTo(cx, cy + 0.42 * k);
        ctx.bezierCurveTo(cx - 0.62 * k, cy + 0.02 * k, cx - 0.5 * k, cy - 0.5 * k, cx, cy - 0.2 * k);
        ctx.bezierCurveTo(cx + 0.5 * k, cy - 0.5 * k, cx + 0.62 * k, cy + 0.02 * k, cx, cy + 0.42 * k);
    } else if (s === 'D') {
        ctx.moveTo(cx, cy - 0.5 * k);
        ctx.quadraticCurveTo(cx + 0.16 * k, cy - 0.16 * k, cx + 0.38 * k, cy);
        ctx.quadraticCurveTo(cx + 0.16 * k, cy + 0.16 * k, cx, cy + 0.5 * k);
        ctx.quadraticCurveTo(cx - 0.16 * k, cy + 0.16 * k, cx - 0.38 * k, cy);
        ctx.quadraticCurveTo(cx - 0.16 * k, cy - 0.16 * k, cx, cy - 0.5 * k);
    } else if (s === 'S') {
        ctx.moveTo(cx, cy - 0.5 * k);
        ctx.bezierCurveTo(cx + 0.6 * k, cy - 0.05 * k, cx + 0.5 * k, cy + 0.4 * k, cx + 0.06 * k, cy + 0.2 * k);
        ctx.lineTo(cx + 0.2 * k, cy + 0.5 * k);
        ctx.lineTo(cx - 0.2 * k, cy + 0.5 * k);
        ctx.lineTo(cx - 0.06 * k, cy + 0.2 * k);
        ctx.bezierCurveTo(cx - 0.5 * k, cy + 0.4 * k, cx - 0.6 * k, cy - 0.05 * k, cx, cy - 0.5 * k);
    } else {
        const r = 0.21 * k;
        ctx.arc(cx, cy - 0.22 * k, r, 0, Math.PI * 2);
        ctx.moveTo(cx - 0.23 * k + r, cy + 0.08 * k);
        ctx.arc(cx - 0.23 * k, cy + 0.08 * k, r, 0, Math.PI * 2);
        ctx.moveTo(cx + 0.23 * k + r, cy + 0.08 * k);
        ctx.arc(cx + 0.23 * k, cy + 0.08 * k, r, 0, Math.PI * 2);
        ctx.moveTo(cx - 0.06 * k, cy);
        ctx.lineTo(cx - 0.2 * k, cy + 0.5 * k);
        ctx.lineTo(cx + 0.2 * k, cy + 0.5 * k);
        ctx.lineTo(cx + 0.06 * k, cy);
    }
    ctx.closePath();
    ctx.fill();
}

export function drawBack(ctx, x, y, w, h) {
    fillRound(ctx, x, y, w, h, 7, '#ffffff', '#1c1c1f');
    ctx.save();
    roundRectPath(ctx, x + 4, y + 4, w - 8, h - 8, 4);
    ctx.clip();
    ctx.fillStyle = '#3f4147';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1.2;
    for (let i = -h; i < w + h; i += 7) {
        ctx.beginPath(); ctx.moveTo(x + i, y); ctx.lineTo(x + i + h, y + h); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x + i + h, y); ctx.lineTo(x + i, y + h); ctx.stroke();
    }
    ctx.restore();
    // A small diamond-shaped badge in the middle.
    ctx.fillStyle = '#ffffff';
    suitPath(ctx, 'D', x + w / 2, y + h / 2, Math.min(w, h) * 0.32);
}

/** One face-up card. Pips in the corners (rank over suit), a big centre mark, faces in a framed box. */
export function drawCard(ctx, card, x, y, w, h) {
    fillRound(ctx, x, y, w, h, 7, '#ffffff', '#1c1c1f');
    const colour = RED.has(card.s) ? '#c8102e' : '#111114';
    const corner = (rot) => {
        ctx.save();
        if (rot) { ctx.translate(x + w, y + h); ctx.rotate(Math.PI); ctx.translate(-x, -y); }
        ctx.fillStyle = colour;
        ctx.font = font(Math.round(w * 0.2), 800);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const label = card.r;
        ctx.fillText(label, x + w * 0.09, y + h * 0.06);
        suitPath(ctx, card.s, x + w * 0.09 + ctx.measureText(label === '10' ? '1' : label).width / 2 + (label === '10' ? w * 0.04 : 0), y + h * 0.29, w * 0.14);
        ctx.restore();
    };
    corner(false);
    corner(true);
    ctx.fillStyle = colour;
    if (['J', 'Q', 'K'].includes(card.r)) {
        const bw = w * 0.42, bh = h * 0.46, bx = x + (w - bw) / 2, by = y + (h - bh) / 2;
        ctx.save();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = colour;
        roundRectPath(ctx, bx, by, bw, bh, 3);
        ctx.stroke();
        ctx.font = font(Math.round(bh * 0.5), 900);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(card.r, bx + bw / 2, by + bh * 0.42);
        suitPath(ctx, card.s, bx + bw / 2, by + bh * 0.8, bw * 0.26);
        ctx.restore();
    } else {
        suitPath(ctx, card.s, x + w / 2, y + h / 2, w * (card.r === 'A' ? 0.5 : 0.36));
    }
}

/** Lay a hand out left to right, overlapping when there are too many to fit side by side. */
function drawHand(ctx, cards, x, y, w, h, maxWidth, hideFrom = Infinity) {
    const gap = 10;
    const step = cards.length > 1 ? Math.min(w + gap, (maxWidth - w) / (cards.length - 1)) : 0;
    cards.forEach((c, i) => {
        const cx = x + i * step;
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.12)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 2;
        if (i >= hideFrom || !c) drawBack(ctx, cx, y, w, h);
        else drawCard(ctx, c, cx, y, w, h);
        ctx.restore();
    });
}

function pill(ctx, text, x, y, { bg = '#111114', fg = '#ffffff', size = 11 } = {}) {
    ctx.font = font(size, 800);
    const w = ctx.measureText(text).width + 14;
    fillRound(ctx, x, y - size + 1, w, size + 7, (size + 7) / 2, bg);
    ctx.fillStyle = fg;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, x + 7, y + 3.5);
    return w;
}

let logoPromise = null;
const logo = () => (logoPromise ??= Promise.all([canvasLib(), readFile(LOGO)]).then(([lib, buf]) => lib.loadImage(buf)).catch(() => null));

const W = 720;
const PAD = 34;
const TONES = { win: '#16a34a', lose: '#111114', push: '#111114', play: '#111114' };

/** The shared table: header, light felt with faint rings, rows, the result bar and the rules line. */
async function table(title, right, rows, result, tone, note) {
    const rowH = (r) => 34 + r.h + 18;
    const height = 46 + 14 + rows.reduce((t, r) => t + rowH(r), 0) + 44 + 26;
    const { canvas, ctx } = await newCanvas(W, height, 2);
    await canvasLib();

    // felt
    ctx.fillStyle = '#f2f1ed';
    ctx.fillRect(0, 0, W, height);
    ctx.strokeStyle = 'rgba(0,0,0,0.045)';
    ctx.lineWidth = 1.5;
    for (let r = 160; r < 1200; r += 120) {
        ctx.beginPath(); ctx.arc(W * 0.78, height + 60, r, 0, Math.PI * 2); ctx.stroke();
    }

    // header
    ctx.fillStyle = '#0d0d0f';
    ctx.fillRect(0, 0, W, 46);
    const img = await logo();
    if (img) {
        ctx.save(); ctx.beginPath(); ctx.arc(PAD + 11, 23, 11, 0, Math.PI * 2); ctx.clip();
        ctx.drawImage(img, PAD, 12, 22, 22); ctx.restore();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = font(13, 800);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(`rival  ${title.toUpperCase()}`, PAD + 30, 24);
    ctx.fillStyle = '#9a9aa2';
    ctx.font = font(10.5, 700);
    ctx.textAlign = 'right';
    ctx.fillText(right.toUpperCase(), W - PAD, 24);

    // rows
    let y = 46 + 14;
    for (const r of rows) {
        ctx.textBaseline = 'alphabetic';
        ctx.textAlign = 'left';
        ctx.fillStyle = '#111114';
        ctx.font = font(14, 800);
        ctx.fillText(r.label, PAD, y + 22);
        let px = PAD + ctx.measureText(r.label).width + 8;
        for (const p of r.pills ?? []) px += pill(ctx, p, px, y + 21) + 6;
        if (r.right) {
            ctx.fillStyle = '#8a8a92';
            ctx.font = font(10.5, 700);
            ctx.textAlign = 'right';
            ctx.fillText(r.right.toUpperCase(), W - PAD, y + 22);
        }
        drawHand(ctx, r.cards, PAD, y + 34, r.w, r.h, W - PAD * 2, r.hideFrom);
        y += rowH(r);
    }

    // result bar
    ctx.fillStyle = TONES[tone] ?? TONES.play;
    ctx.fillRect(0, y, W, 44);
    ctx.fillStyle = '#ffffff';
    ctx.font = font(15, 900);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(result.toUpperCase(), W / 2, y + 23);
    // rules line
    ctx.fillStyle = '#e6e5e0';
    ctx.fillRect(0, y + 44, W, 26);
    ctx.fillStyle = '#8a8a92';
    ctx.font = font(9.5, 700);
    ctx.fillText((note ?? '').toUpperCase(), W / 2, y + 44 + 14);
    return toPng(canvas);
}

export function renderBlackjack({ dealer, you, hideHole = false, dealerTotal, youTotal, result, tone = 'play', note = 'Blackjack pays 3 to 2 · Dealer stands on 17' }) {
    const cw = 76, ch = 106;
    return table('Blackjack', 'vs the house', [
        { label: 'Dealer', pills: [hideHole ? '?' : String(dealerTotal)], right: 'House', cards: dealer, w: cw, h: ch, hideFrom: hideHole ? 1 : Infinity },
        { label: 'You', pills: [String(youTotal)], right: '', cards: you, w: cw, h: ch },
    ], result, tone, note);
}

/**
 * `shown`: how many board cards are face up (3 after the flop, 5 at showdown). `labels`/`pills`: per row.
 */
export function renderPoker({ bot, board, you, hideBot = true, shown = 5, labels = {}, pills = {}, result, tone = 'play', note = "Texas hold'em · Heads-up vs rival" }) {
    const cw = 62, ch = 86;
    return table('Poker', "vs the bot", [
        { label: 'rival', pills: pills.bot ?? [], right: labels.bot ?? '', cards: bot, w: cw, h: ch, hideFrom: hideBot ? 0 : Infinity },
        { label: shown >= 5 ? 'River' : shown === 4 ? 'Turn' : 'Flop', pills: pills.board ?? [], right: 'Board', cards: board, w: cw, h: ch, hideFrom: shown },
        { label: 'You', pills: pills.you ?? [], right: labels.you ?? '', cards: you, w: cw, h: ch },
    ], result, tone, note);
}
