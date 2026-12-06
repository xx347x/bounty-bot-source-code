/**
 * Every board, card and table the arcade draws, as PNG buffers.
 *
 *   chessBoard(game, { selected, targets, flip })     checkersBoard(game, { selected, targets, flip })
 *   connect4Board(game)                               wordsBoard(game, names)        wordsRack(rack)
 *   handImage(cards, playable, caption)               heartsTable(game, names)
 *   eightsTable(game, names)                          holdemTable(game, names, reveal)
 *
 * Cards are drawn with bounty's own card painter (core/casino.js), so the suits never depend on a font.
 * Chess pieces are the DejaVu Sans chess glyphs (bundled as StatSans).
 */
import { canvasLib, fillRound, loadImage, newCanvas, roundRectPath, toPng } from '../../core/canvaskit.js';
import { drawBack, drawCard, suitPath } from '../../core/casino.js';
import { RANK_TEXT, SUIT_NAMES } from './engines/cards.js';
import { FILES } from './engines/chess.js';
import { COLS as C4_COLS, ROWS as C4_ROWS } from './engines/connect4.js';
import { BLANK, COLS as WORD_COLS, PREMIUM, SIZE as WORD_SIZE, TILES } from './engines/words.js';

const SANS = 'BountyPoppins, BountySans, "gg sans", Arial, sans-serif';
const GLYPHS = 'StatSans, "DejaVu Sans", BountySans, sans-serif';
const font = (size, weight = 600) => `${weight} ${size}px ${SANS}`;
const INK = '#1e1e22', CREAM = '#f4e8d0', GOLD = '#f4c44f', GREEN = '#48d68c', MUTED = '#969caa';
const FELT = '#1d5e58', FELT_EDGE = '#14433f';
/** Board colours for chess and checkers: a light wood, like a real set. */
const WOOD = { light: '#ecd4ac', dark: '#ac784e', frame: '#54341e', label: '#f0debe' };
const toCard = (c) => ({ r: RANK_TEXT[c[0]], s: c[1].toUpperCase() });
const sameCard = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];

function fit(ctx, text, width) {
    if (ctx.measureText(text).width <= width) return text;
    while (text.length > 1 && ctx.measureText(text + '…').width > width) text = text.slice(0, -1);
    return text + '…';
}
function centred(ctx, text, x, y, colour) {
    ctx.fillStyle = colour;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
}
/** Soft streaks over a flat colour: enough to read as wood. */
function grain(ctx, x, y, w, h, seed) {
    let s = seed;
    const rand = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    for (let i = 0; i < h; i += 2) {
        ctx.fillStyle = `rgba(60,30,10,${(rand() * 0.06).toFixed(3)})`;
        ctx.fillRect(x, y + i, w, 1 + rand() * 2);
    }
    ctx.restore();
}

/** A round number badge (the easy controls: press the button with the same number). */
function badge(ctx, text, x, y, r = 11, fill = '#1b6b4f') {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill();
    ctx.restore();
    ctx.lineWidth = 2; ctx.strokeStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.font = font(text.length > 1 ? r * 0.95 : r * 1.15, 700);
    centred(ctx, text, x, y + 1, '#ffffff');
}
function numberSquares(ctx, numbers, flip) {
    for (const [sq, label] of numbers ?? []) {
        const [x, y] = cellXY(sq, flip);
        badge(ctx, String(label), x + SQ / 2, y + SQ / 2, 13);
    }
}
/* ------------------------------------------------------------------ chess and checkers */
const SQ = 56, MARGIN = 26, BOARD = SQ * 8 + MARGIN * 2;
async function squareBoard(flip) {
    const { canvas, ctx } = await newCanvas(BOARD, BOARD, 2);
    ctx.fillStyle = WOOD.frame;
    ctx.fillRect(0, 0, BOARD, BOARD);
    grain(ctx, 0, 0, BOARD, BOARD, 7);
    for (let rank = 0; rank < 8; rank++) for (let file = 0; file < 8; file++) {
        const [x, y] = cellXY(rank * 8 + file, flip);
        ctx.fillStyle = (rank + file) % 2 === 0 ? WOOD.dark : WOOD.light;
        ctx.fillRect(x, y, SQ, SQ);
    }
    grain(ctx, MARGIN, MARGIN, SQ * 8, SQ * 8, 3);
    ctx.font = font(12, 600);
    for (let i = 0; i < 8; i++) {
        const file = flip ? 7 - i : i, rank = flip ? i : 7 - i;
        centred(ctx, FILES[file], MARGIN + i * SQ + SQ / 2, BOARD - MARGIN / 2, WOOD.label);
        centred(ctx, String(rank + 1), MARGIN / 2, MARGIN + i * SQ + SQ / 2, WOOD.label);
    }
    return { canvas, ctx };
}
function cellXY(sq, flip) {
    const file = sq % 8, rank = Math.floor(sq / 8);
    const col = flip ? 7 - file : file, row = flip ? rank : 7 - rank;
    return [MARGIN + col * SQ, MARGIN + row * SQ];
}
function marks(ctx, board, last, selected, targets, flip) {
    for (const sq of last) {
        const [x, y] = cellXY(sq, flip);
        ctx.fillStyle = 'rgba(244,196,79,0.42)';
        ctx.fillRect(x, y, SQ, SQ);
    }
    if (selected !== null && selected !== undefined) {
        const [x, y] = cellXY(selected, flip);
        ctx.fillStyle = 'rgba(72,214,140,0.5)';
        ctx.fillRect(x, y, SQ, SQ);
    }
    for (const sq of targets) {
        const [x, y] = cellXY(sq, flip);
        ctx.beginPath();
        if (board[sq]) {
            ctx.lineWidth = 4;
            ctx.strokeStyle = 'rgba(20,90,60,0.65)';
            ctx.arc(x + SQ / 2, y + SQ / 2, SQ / 2 - 4, 0, Math.PI * 2);
            ctx.stroke();
        } else {
            ctx.fillStyle = 'rgba(20,90,60,0.55)';
            ctx.arc(x + SQ / 2, y + SQ / 2, 8, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}
/* ------------------------------------------------------------------ player panels */
/**
 * The two players above and below the board, as chess.com shows them (hesis, 2026-11-28: "show the 2 users pfps and
 * names and Elo's next to there chess thing"): avatar, title tag, name, Elo (and its change once the game is over),
 * and a green "to move" on whoever's turn it is. `players` is `{ top, bottom }` from the session's `panel()`.
 */
const PANEL = 58;
const PANEL_BG = '#262421';
async function drawPanel(ctx, p, y) {
    if (!p) return;
    const x = MARGIN;
    const size = 38;
    const img = p.avatar ? await loadImage(p.avatar).catch(() => null) : null;
    ctx.save();
    roundRectPath(ctx, x, y + (PANEL - size) / 2, size, size, 4);
    ctx.clip();
    if (img) ctx.drawImage(img, x, y + (PANEL - size) / 2, size, size);
    else {
        ctx.fillStyle = p.bot ? '#5865f2' : '#4e5058';
        ctx.fillRect(x, y + (PANEL - size) / 2, size, size);
        ctx.font = font(18, 700);
        centred(ctx, (p.name || '?')[0].toUpperCase(), x + size / 2, y + PANEL / 2 + 1, '#ffffff');
    }
    ctx.restore();
    let tx = x + size + 10;
    const base = y + PANEL / 2 + 5;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    if (p.title) {
        ctx.font = font(11, 800);
        const w = ctx.measureText(p.title).width + 10;
        fillRound(ctx, tx, base - 14, w, 19, 3, '#7c2a2a');
        ctx.fillStyle = '#ffffff';
        ctx.fillText(p.title, tx + 5, base);
        tx += w + 7;
    }
    ctx.font = font(15, 700);
    ctx.fillStyle = '#ffffff';
    const name = fit(ctx, p.name ?? '', BOARD - tx - 150);
    ctx.fillText(name, tx, base);
    tx += ctx.measureText(name).width + 7;
    if (p.rating !== null && p.rating !== undefined) {
        ctx.font = font(14, 500);
        ctx.fillStyle = '#bababa';
        const r = `(${p.rating})`;
        ctx.fillText(r, tx, base);
        tx += ctx.measureText(r).width + 6;
        if (p.delta !== null && p.delta !== undefined) {
            ctx.font = font(14, 700);
            ctx.fillStyle = p.delta >= 0 ? '#81b64c' : '#e05a4f';
            ctx.fillText(`${p.delta >= 0 ? '+' : '−'}${Math.abs(p.delta)}`, tx, base);
        }
    }
    if (p.toMove) {
        ctx.font = font(13, 700);
        const label = 'to move';
        const w = ctx.measureText(label).width + 30;
        const px = BOARD - MARGIN - w;
        fillRound(ctx, px, y + PANEL / 2 - 13, w, 26, 13, '#81b64c');
        ctx.beginPath(); ctx.arc(px + 13, y + PANEL / 2, 4, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, px + 22, y + PANEL / 2 + 4.5);
    }
}
/** The board with a player panel above and below it. */
async function withPlayers(board, players) {
    if (!players) return board;
    const { canvas, ctx } = await newCanvas(BOARD, BOARD + PANEL * 2, 2);
    ctx.fillStyle = PANEL_BG;
    ctx.fillRect(0, 0, BOARD, BOARD + PANEL * 2);
    await drawPanel(ctx, players.top, 0);
    ctx.drawImage(board, 0, PANEL, BOARD, BOARD);
    await drawPanel(ctx, players.bottom, PANEL + BOARD);
    return canvas;
}

const SOLID = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
export async function chessBoard(game, { selected = null, targets = [], flip = false, numbers = null, players = null } = {}) {
    const { canvas, ctx } = await squareBoard(flip);
    const last = game.last ? [game.last[0], game.last[1]] : [];
    marks(ctx, game.board, last, selected, targets, flip);
    if (game.inCheck()) {
        const [x, y] = cellXY(game.kingSquare(game.white), flip);
        const glow = ctx.createRadialGradient(x + SQ / 2, y + SQ / 2, 4, x + SQ / 2, y + SQ / 2, SQ / 1.6);
        glow.addColorStop(0, 'rgba(230,40,50,0.9)');
        glow.addColorStop(1, 'rgba(230,40,50,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(x, y, SQ, SQ);
    }
    ctx.font = `${Math.round(SQ * 0.8)}px ${GLYPHS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    game.board.forEach((piece, sq) => {
        if (!piece) return;
        const [x, y] = cellXY(sq, flip);
        const white = piece === piece.toUpperCase();
        const glyph = SOLID[piece.toUpperCase()];
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
        ctx.strokeStyle = white ? '#2a2420' : '#f2e6d2';
        ctx.strokeText(glyph, x + SQ / 2, y + SQ / 2 + 3);
        ctx.fillStyle = white ? '#fffaf0' : '#1c1a18';
        ctx.fillText(glyph, x + SQ / 2, y + SQ / 2 + 3);
    });
    numberSquares(ctx, numbers, flip);
    return toPng(await withPlayers(canvas, players));
}
export async function checkersBoard(game, { selected = null, targets = [], flip = false, numbers = null, players = null } = {}) {
    const { canvas, ctx } = await squareBoard(flip);
    marks(ctx, game.board, game.last ?? [], selected, targets, flip);
    game.board.forEach((piece, sq) => {
        if (!piece) return;
        const [x, y] = cellXY(sq, flip);
        const cx = x + SQ / 2, cy = y + SQ / 2, r = SQ * 0.38;
        const black = piece.toLowerCase() === 'b';
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = black ? '#2a2a2e' : '#f3ead8';
        ctx.fill();
        ctx.restore();
        ctx.lineWidth = 2;
        ctx.strokeStyle = black ? '#55555c' : '#c9b893';
        ctx.beginPath(); ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2); ctx.stroke();
        if (piece === piece.toUpperCase()) {
            ctx.font = `${Math.round(SQ * 0.42)}px ${GLYPHS}`;
            centred(ctx, '♛', cx, cy + 1, GOLD);
        }
    });
    numberSquares(ctx, numbers, flip);
    return toPng(await withPlayers(canvas, players));
}

/* ------------------------------------------------------------------ connect four */
export async function connect4Board(game, { cursor = null } = {}) {
    const cell = 64, pad = 18, top = cursor === null ? 30 : 64;
    const w = cell * C4_COLS + pad * 2, h = cell * C4_ROWS + pad * 2 + top;
    const { canvas, ctx } = await newCanvas(w, h, 2);
    ctx.fillStyle = '#eef4fb';
    ctx.fillRect(0, 0, w, h);
    fillRound(ctx, pad / 2, top, w - pad, h - top - pad / 2, 18, '#2f62c9');
    ctx.font = font(14, 700);
    const win = new Set(game.winning.map(([c, r]) => `${c}:${r}`));
    for (let c = 0; c < C4_COLS; c++) {
        const cx = pad + c * cell + cell / 2;
        if (cursor === c) {
            // The disc waiting to drop, in the colour of the player to move, with an arrow under it.
            ctx.beginPath(); ctx.arc(cx, 24, cell * 0.3, 0, Math.PI * 2);
            ctx.fillStyle = game.first ? '#e5484d' : '#f5c518'; ctx.fill();
            ctx.fillStyle = '#2f62c9';
            ctx.beginPath(); ctx.moveTo(cx - 7, 48); ctx.lineTo(cx + 7, 48); ctx.lineTo(cx, 56); ctx.closePath(); ctx.fill();
        }
        else centred(ctx, String(c + 1), cx, top / 2 + 2, game.last === c ? '#2f62c9' : '#7d8aa3');
        for (let r = 0; r < C4_ROWS; r++) {
            const cy = top + pad / 2 + (C4_ROWS - 1 - r) * cell + cell / 2 + 4;
            const who = game.at(c, r);
            ctx.beginPath(); ctx.arc(cx, cy, cell * 0.38, 0, Math.PI * 2);
            ctx.fillStyle = who === 1 ? '#e5484d' : who === 2 ? '#f5c518' : '#dfe8f5';
            ctx.fill();
            if (who) {
                ctx.lineWidth = 3; ctx.strokeStyle = who === 1 ? '#b8262c' : '#c99a00';
                ctx.beginPath(); ctx.arc(cx, cy, cell * 0.28, 0, Math.PI * 2); ctx.stroke();
            }
            if (win.has(`${c}:${r}`)) {
                ctx.lineWidth = 4; ctx.strokeStyle = '#ffffff';
                ctx.beginPath(); ctx.arc(cx, cy, cell * 0.41, 0, Math.PI * 2); ctx.stroke();
            }
        }
    }
    return toPng(canvas);
}

/* ------------------------------------------------------------------ word tiles */
const PREMIUM_FILL = { '3W': '#b6244e', '2W': '#c06446', '3L': '#165a8a', '2L': '#6298c8' };
const PREMIUM_TEXT = { '3W': 'TW', '2W': 'DW', '3L': 'TL', '2L': 'DL' };
function tile(ctx, x, y, size, letter, blank, glow = false) {
    fillRound(ctx, x + 1, y + 1, size - 2, size - 2, 5, glow ? '#ffe7a3' : '#f4e2b8', glow ? GOLD : '#c9ad78');
    ctx.font = font(Math.round(size * 0.52), 700);
    centred(ctx, letter, x + size / 2 - (blank ? 0 : 2), y + size / 2 + 1, blank ? '#9a8a6a' : INK);
    if (!blank && letter !== BLANK) {
        ctx.font = font(Math.round(size * 0.24), 600);
        ctx.fillStyle = INK; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(String(TILES[letter][1]), x + size - 4, y + size - 4);
    }
}
export async function wordsBoard(game, names, { ghost = null } = {}) {
    const cell = 34, margin = 24, head = 44;
    const side = cell * WORD_SIZE + margin * 2;
    const { canvas, ctx } = await newCanvas(side, side + head, 2);
    ctx.fillStyle = '#1f2a2e';
    ctx.fillRect(0, 0, side, side + head);
    // The score line along the top: everyone's points, whose turn it is, the tiles left.
    let x = 14;
    ctx.textBaseline = 'middle';
    for (const p of game.players) {
        const turn = !game.over && p === game.current;
        const text = `${fit(ctx, names.get(p) ?? 'Player', 120)}  ${game.scores.get(p)}`;
        ctx.font = font(13, 600);
        const w = ctx.measureText(text).width + 20;
        fillRound(ctx, x, 10, w, 26, 13, turn ? GREEN : '#2f3d42');
        ctx.fillStyle = turn ? INK : '#e8eef0'; ctx.textAlign = 'left';
        ctx.fillText(text, x + 10, 24);
        x += w + 8;
    }
    ctx.font = font(12, 500);
    ctx.fillStyle = MUTED; ctx.textAlign = 'right';
    ctx.fillText(`${game.bag.length} tiles in the bag`, side - 14, 24);
    const oy = head;
    ctx.font = font(11, 600);
    for (let i = 0; i < WORD_SIZE; i++) {
        centred(ctx, WORD_COLS[i], margin + i * cell + cell / 2, oy + margin / 2, MUTED);
        centred(ctx, String(i + 1), margin / 2, oy + margin + i * cell + cell / 2, MUTED);
    }
    const lastSet = new Set(game.lastCells.map(([r, c]) => r * WORD_SIZE + c));
    for (let r = 0; r < WORD_SIZE; r++) for (let c = 0; c < WORD_SIZE; c++) {
        const px = margin + c * cell, py = oy + margin + r * cell;
        const cellv = game.board[r][c];
        if (cellv) { tile(ctx, px, py, cell, cellv[0], cellv[1], lastSet.has(r * WORD_SIZE + c)); continue; }
        const kind = PREMIUM.get(r * WORD_SIZE + c);
        ctx.fillStyle = kind ? PREMIUM_FILL[kind] : (r === 7 && c === 7 ? '#c06446' : '#e9e2d0');
        ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
        if (kind) { ctx.font = font(10, 700); centred(ctx, PREMIUM_TEXT[kind], px + cell / 2, py + cell / 2 + 1, '#ffffff'); }
        else if (r === 7 && c === 7) { ctx.font = `16px ${GLYPHS}`; centred(ctx, '★', px + cell / 2, py + cell / 2, '#ffffff'); }
    }
    if (ghost) {
        // A word being placed: see-through tiles, outlined green where it fits and red where it doesn't.
        const [dr, dc] = ghost.down ? [1, 0] : [0, 1];
        for (let i = 0; i < ghost.word.length; i++) {
            const r = ghost.row + dr * i, c = ghost.col + dc * i;
            if (r < 0 || r >= WORD_SIZE || c < 0 || c >= WORD_SIZE) continue;
            const px = margin + c * cell, py = oy + margin + r * cell;
            ctx.save();
            ctx.globalAlpha = game.board[r][c] ? 0.35 : 0.85;
            fillRound(ctx, px + 1, py + 1, cell - 2, cell - 2, 5, '#fff6d8');
            ctx.globalAlpha = 1;
            ctx.lineWidth = 3; ctx.strokeStyle = ghost.ok ? GREEN : '#e5484d';
            roundRectPath(ctx, px + 1.5, py + 1.5, cell - 3, cell - 3, 5); ctx.stroke();
            ctx.font = font(Math.round(cell * 0.5), 700);
            centred(ctx, ghost.word[i], px + cell / 2, py + cell / 2 + 1, INK);
            ctx.restore();
        }
    }
    return toPng(canvas);
}
export async function wordsRack(rack) {
    const size = 58, gap = 8, pad = 14;
    const w = pad * 2 + rack.length * size + (rack.length - 1) * gap;
    const { canvas, ctx } = await newCanvas(Math.max(w, 200), size + pad * 2, 2);
    ctx.fillStyle = '#5b3d24';
    ctx.fillRect(0, 0, Math.max(w, 200), size + pad * 2);
    grain(ctx, 0, 0, Math.max(w, 200), size + pad * 2, 11);
    rack.forEach((letter, i) => tile(ctx, pad + i * (size + gap), pad, size, letter === BLANK ? '' : letter, letter === BLANK));
    return toPng(canvas);
}

/* ------------------------------------------------------------------ cards */
const CW = 74, CH = 104;
function feltBackground(ctx, w, h) {
    const g = ctx.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, Math.max(w, h) * 0.7);
    g.addColorStop(0, '#24726a');
    g.addColorStop(1, FELT);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
}
function putCard(ctx, card, x, y, scale = 1, { dim = false, lift = 0, back = false } = {}) {
    ctx.save();
    ctx.globalAlpha = dim ? 0.45 : 1;
    ctx.shadowColor = 'rgba(0,0,0,0.25)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
    if (back || !card) drawBack(ctx, x, y - lift, CW * scale, CH * scale);
    else drawCard(ctx, toCard(card), x, y - lift, CW * scale, CH * scale);
    ctx.restore();
}
/** A player's own cards, fanned in a row. Playable ones are lifted, the rest dimmed. */
export async function handImage(cards, playable = null, caption = '', labels = null) {
    const maxW = 760, pad = 18, top = (caption ? 40 : 18) + (labels ? 16 : 0);
    const step = cards.length > 1 ? Math.min(CW + 8, (maxW - pad * 2 - CW) / (cards.length - 1)) : 0;
    const w = Math.max(320, pad * 2 + CW + step * Math.max(cards.length - 1, 0));
    const h = top + CH + 30;
    const { canvas, ctx } = await newCanvas(w, h, 2);
    feltBackground(ctx, w, h);
    if (caption) { ctx.font = font(15, 600); ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(caption, pad, 22); }
    if (!cards.length) { ctx.font = font(14, 500); centred(ctx, 'No cards', w / 2, top + CH / 2, '#cde3df'); }
    cards.forEach((card, i) => {
        const can = playable ? playable.some((p) => sameCard(p, card)) : null;
        putCard(ctx, card, pad + i * step, top + 12, 1, { dim: can === false, lift: can ? 12 : 0 });
    });
    // Numbers over the cards for the easy controls; over a fan they sit on each card's visible strip.
    if (labels) cards.forEach((card, i) => {
        if (!labels[i]) return;
        const can = playable ? playable.some((p) => sameCard(p, card)) : null;
        badge(ctx, String(labels[i]), pad + i * step + Math.min(step, CW) / 2, top + 12 - (can ? 12 : 0) - 6, 12, labels.selected?.has(i) ? '#c9881a' : '#1b6b4f');
    });
    return toPng(canvas);
}
function seatTag(ctx, x, y, name, line, active, align = 'center') {
    ctx.font = font(13, 600);
    const text = fit(ctx, name, 150);
    ctx.font = font(11, 500);
    const sub = line ? fit(ctx, line, 150) : '';
    ctx.font = font(13, 600);
    const w = Math.max(ctx.measureText(text).width, (ctx.font = font(11, 500), ctx.measureText(sub).width)) + 24;
    const h = sub ? 40 : 26;
    const bx = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
    fillRound(ctx, bx, y - h / 2, w, h, 10, active ? GOLD : 'rgba(10,30,28,0.72)');
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = font(13, 600); ctx.fillStyle = active ? INK : '#ffffff';
    ctx.fillText(text, bx + w / 2, y - (sub ? 8 : 0));
    if (sub) { ctx.font = font(11, 500); ctx.fillStyle = active ? '#3a3020' : '#bcd6d1'; ctx.fillText(sub, bx + w / 2, y + 10); }
}
// Four places round a square table: bottom, left, top, right (clockwise).
const SPOTS = [[0.5, 0.88], [0.12, 0.5], [0.5, 0.12], [0.88, 0.5]];
const TOWARD = [[0, 1], [-1, 0], [0, -1], [1, 0]];
const LAYOUT = { 1: [0], 2: [0, 2], 3: [0, 1, 2], 4: [0, 1, 2, 3] };
export async function heartsTable(game, names) {
    const w = 640, h = 460;
    const { canvas, ctx } = await newCanvas(w, h, 2);
    feltBackground(ctx, w, h);
    game.players.forEach((p, i) => {
        const [fx, fy] = SPOTS[i];
        const active = !game.over && ((game.phase === 'play' && p === game.current) || (game.phase === 'pass' && !game.passes.has(p)));
        const taken = game.taken.get(p).reduce((t, c) => t + (c[1] === 'h' ? 1 : c[0] === 12 && c[1] === 's' ? 13 : 0), 0);
        seatTag(ctx, fx * w, fy * h, names.get(p) ?? 'Player', `${game.scores.get(p)} pts · ${game.hands.get(p).length} cards${taken ? ` · +${taken}` : ''}`, active);
    });
    // The trick in the middle, each card pushed toward the person who played it.
    for (const [p, card] of game.table) {
        const i = game.players.indexOf(p);
        const [dx, dy] = TOWARD[i];
        const win = game.trickWinner === p && !game.trick.length;
        const x = w / 2 - CW / 2 + dx * 62, y = h / 2 - CH / 2 + dy * 50;
        if (win) fillRound(ctx, x - 4, y - 4, CW + 8, CH + 8, 10, GOLD);
        putCard(ctx, card, x, y);
    }
    ctx.font = font(12, 500); ctx.fillStyle = '#cde3df'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(`Round ${game.round}${game.phase === 'pass' ? ` · passing ${game.passDir}` : ''}${game.heartsBroken ? ' · hearts broken' : ''}`, 14, 18);
    return toPng(canvas);
}
export async function eightsTable(game, names) {
    const w = 640, h = 440;
    const { canvas, ctx } = await newCanvas(w, h, 2);
    feltBackground(ctx, w, h);
    const spots = LAYOUT[Math.min(game.players.length, 4)];
    game.players.forEach((p, i) => {
        const [fx, fy] = SPOTS[spots[i] ?? i];
        const n = game.hands.get(p).length;
        seatTag(ctx, fx * w, fy * h, names.get(p) ?? 'Player', `${n} card${n === 1 ? '' : 's'}${n === 1 ? ' · last card!' : ''}`, game.winner === null && p === game.current);
    });
    putCard(ctx, null, w / 2 - CW - 14, h / 2 - CH / 2, 1, { back: true });
    ctx.font = font(11, 500); centred(ctx, `${game.stock.length} left`, w / 2 - CW / 2 - 14, h / 2 + CH / 2 + 14, '#cde3df');
    putCard(ctx, game.top, w / 2 + 14, h / 2 - CH / 2);
    // The suit to follow (it differs from the card after an eight).
    const sx = w / 2 + CW + 44, sy = h / 2;
    ctx.beginPath(); ctx.arc(sx, sy, 22, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.fillStyle = 'hd'.includes(game.suit) ? '#c8102e' : '#111114';
    suitPath(ctx, game.suit.toUpperCase(), sx, sy, 26);
    ctx.font = font(11, 500); centred(ctx, SUIT_NAMES[game.suit], sx, sy + 36, '#cde3df');
    ctx.font = font(12, 500); ctx.fillStyle = '#cde3df'; ctx.textAlign = 'left';
    ctx.fillText(game.direction === 1 ? 'Play goes clockwise' : 'Play goes anticlockwise', 14, 18);
    return toPng(canvas);
}
export async function holdemTable(game, names, reveal = []) {
    const w = 720, h = 540;
    const { canvas, ctx } = await newCanvas(w, h, 2);
    ctx.fillStyle = '#10302d';
    ctx.fillRect(0, 0, w, h);
    // The oval table.
    ctx.save();
    ctx.beginPath(); ctx.ellipse(w / 2, h / 2, w * 0.4, h * 0.3, 0, 0, Math.PI * 2);
    ctx.fillStyle = FELT; ctx.fill();
    ctx.lineWidth = 14; ctx.strokeStyle = '#5b3d24'; ctx.stroke();
    ctx.restore();
    const board = game.board;
    const bx = w / 2 - (5 * (CW * 0.8) + 4 * 8) / 2;
    for (let i = 0; i < 5; i++) {
        const x = bx + i * (CW * 0.8 + 8), y = h / 2 - CH * 0.8 / 2 - 8;
        if (board[i]) putCard(ctx, board[i], x, y, 0.8);
        else { ctx.save(); roundRectPath(ctx, x, y, CW * 0.8, CH * 0.8, 6); ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore(); }
    }
    const pot = game.pot || game.results.reduce((t, r) => t + r.amount, 0);
    ctx.font = font(14, 600); centred(ctx, pot ? `Pot ${pot.toLocaleString('en-GB')}` : `Blinds ${game.sb}/${game.bb}`, w / 2, h / 2 + 50, '#ffffff');
    const n = game.seats.length;
    const winners = new Set(game.handOver ? game.results.flatMap((r) => r.winners) : []);
    game.seats.forEach((seat, i) => {
        const angle = Math.PI / 2 + (i / n) * Math.PI * 2;
        const sx = w / 2 + Math.cos(angle) * w * 0.4, sy = h / 2 + Math.sin(angle) * h * 0.34;
        const active = game.actor === seat;
        const show = reveal.includes(seat.uid);
        const line = seat.out ? 'left the table' : seat.folded && seat.dealt ? `folded · ${seat.stack.toLocaleString('en-GB')}` : `${seat.stack.toLocaleString('en-GB')} chips`;
        // Cards first, the name tag over their lower half.
        if (seat.dealt && !seat.out) {
            seat.cards.forEach((card, k) => putCard(ctx, card, sx - CW * 0.62 + k * CW * 0.56, sy - CH * 0.62 - 6, 0.62, { back: !show, dim: seat.folded }));
        }
        seatTag(ctx, sx, sy + 8, names.get(seat.uid) ?? 'Player', line, active || winners.has(seat.uid));
        if (i === game.button) {
            ctx.beginPath(); ctx.arc(sx + 62, sy - 14, 10, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
            ctx.font = font(11, 700); centred(ctx, 'D', sx + 62, sy - 13, INK);
        }
        if (seat.bet) {
            const tx = sx + (w / 2 - sx) * 0.5, ty = sy + (h / 2 - sy) * 0.5;
            ctx.font = font(12, 600);
            const t = seat.bet.toLocaleString('en-GB');
            const bw = ctx.measureText(t).width + 18;
            fillRound(ctx, tx - bw / 2, ty - 10, bw, 20, 10, GOLD);
            centred(ctx, t, tx, ty + 1, INK);
        }
    });
    ctx.font = font(12, 500); ctx.fillStyle = '#bcd6d1'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(`Hand ${game.handNo}${game.street && !game.handOver ? ` · ${game.street}` : ''}`, 14, 18);
    return toPng(canvas);
}
export { canvasLib };
