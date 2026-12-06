/**
 * Chess with the complete rules: castling, en passant, promotion, check, checkmate, stalemate,
 * the fifty-move rule, threefold repetition and insufficient material. Squares are 0..63 with
 * a1 = 0 and h8 = 63. A move is [from, to, promotion] where promotion is 'q', 'r', 'b', 'n' or ''.
 */
export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const FILES = 'abcdefgh';
export const NAMES = { P: 'Pawn', N: 'Knight', B: 'Bishop', R: 'Rook', Q: 'Queen', K: 'King' };
const VALUES = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };
/**
 * Piece-square tables (Tomasz Michniewski's "simplified evaluation function"), written from White's side
 * with a8 first, as they are usually printed. They teach the bot development, the centre, pawn advances
 * and king safety; the king switches to its endgame table once the queens and most pieces are gone.
 */
const PST = {
    P: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
    N: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
    B: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
    R: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
    Q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
    K: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
    E: [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50],
};
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ROOK = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const RAYS = { R: ROOK, B: BISHOP, Q: ROOK.concat(BISHOP) };
const isUpper = (p) => p !== '' && p === p.toUpperCase();
export const square = (name) => FILES.indexOf(name[0]) + 8 * (Number(name[1]) - 1);
export const squareName = (sq) => FILES[sq % 8] + String(Math.floor(sq / 8) + 1);
const sameMove = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

export class Chess {
    constructor(fen = START) {
        const [placement, turn, castle, ep, half, full] = fen.split(/\s+/);
        this.board = new Array(64).fill('');
        placement.split('/').forEach((row, rank) => {
            let file = 0;
            for (const ch of row) {
                if (/\d/.test(ch)) file += Number(ch);
                else { this.board[(7 - rank) * 8 + file] = ch; file++; }
            }
        });
        this.white = turn === 'w';
        this.castle = castle === '-' ? '' : castle;
        this.ep = ep === '-' ? null : square(ep);
        this.half = Number(half); this.full = Number(full);
        this.seen = new Map([[this.key(), 1]]);
        this.last = null;
        this._legal = null;
    }
    copy() {
        const o = Object.create(Chess.prototype);
        o.board = this.board.slice();
        o.white = this.white; o.castle = this.castle; o.ep = this.ep;
        o.half = this.half; o.full = this.full;
        o.seen = this.seen ? new Map(this.seen) : null;
        o.last = this.last; o._legal = null;
        return o;
    }
    /** A copy for the bot's search: no repetition history, so copying stays cheap. */
    fork() {
        const o = Object.create(Chess.prototype);
        o.board = this.board.slice();
        o.white = this.white; o.castle = this.castle; o.ep = this.ep;
        o.half = this.half; o.full = this.full;
        o.seen = null; o.last = this.last; o._legal = null;
        return o;
    }
    key() { return `${this.board.map((p) => p || '.').join('')}|${this.white ? 'w' : 'b'}|${this.castle}|${this.ep ?? '-'}`; }
    fen() {
        const rows = [];
        for (let rank = 7; rank >= 0; rank--) {
            let row = '', gap = 0;
            for (let file = 0; file < 8; file++) {
                const piece = this.board[rank * 8 + file];
                if (piece) { row += (gap ? String(gap) : '') + piece; gap = 0; }
                else gap++;
            }
            rows.push(row + (gap ? String(gap) : ''));
        }
        return `${rows.join('/')} ${this.white ? 'w' : 'b'} ${this.castle || '-'} ${this.ep !== null ? squareName(this.ep) : '-'} ${this.half} ${this.full}`;
    }
    attacked(sq, byWhite) {
        const b = this.board, f = sq % 8, r = Math.floor(sq / 8);
        const pawnRank = byWhite ? r - 1 : r + 1;
        if (pawnRank >= 0 && pawnRank < 8) {
            const pawn = byWhite ? 'P' : 'p';
            if (f > 0 && b[pawnRank * 8 + f - 1] === pawn) return true;
            if (f < 7 && b[pawnRank * 8 + f + 1] === pawn) return true;
        }
        const knight = byWhite ? 'N' : 'n', king = byWhite ? 'K' : 'k';
        for (const [df, dr] of KNIGHT) {
            const nf = f + df, nr = r + dr;
            if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8 && b[nr * 8 + nf] === knight) return true;
        }
        for (const [df, dr] of KING) {
            const nf = f + df, nr = r + dr;
            if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8 && b[nr * 8 + nf] === king) return true;
        }
        for (const [dirs, sliders] of [[ROOK, byWhite ? 'RQ' : 'rq'], [BISHOP, byWhite ? 'BQ' : 'bq']]) {
            for (const [df, dr] of dirs) {
                let nf = f + df, nr = r + dr;
                while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
                    const piece = b[nr * 8 + nf];
                    if (piece) { if (sliders.includes(piece)) return true; break; }
                    nf += df; nr += dr;
                }
            }
        }
        return false;
    }
    kingSquare(white) { return this.board.indexOf(white ? 'K' : 'k'); }
    inCheck(white = this.white) { return this.attacked(this.kingSquare(white), !white); }
    pseudo() {
        const b = this.board, white = this.white, moves = [];
        for (let s = 0; s < 64; s++) {
            const piece = b[s];
            if (!piece || isUpper(piece) !== white) continue;
            const kind = piece.toUpperCase(), f = s % 8, r = Math.floor(s / 8);
            if (kind === 'P') {
                const [step, home, last] = white ? [1, 1, 7] : [-1, 6, 0];
                const r1 = r + step;
                if (r1 < 0 || r1 >= 8) continue;
                const promos = r1 === last ? ['q', 'r', 'b', 'n'] : [''];
                let t = r1 * 8 + f;
                if (!b[t]) {
                    for (const p of promos) moves.push([s, t, p]);
                    if (r === home && !b[t + 8 * step]) moves.push([s, t + 8 * step, '']);
                }
                for (const df of [-1, 1]) {
                    if (f + df >= 0 && f + df < 8) {
                        t = r1 * 8 + f + df;
                        if ((b[t] && isUpper(b[t]) !== white) || t === this.ep) for (const p of promos) moves.push([s, t, p]);
                    }
                }
            }
            else if (kind === 'N' || kind === 'K') {
                for (const [df, dr] of (kind === 'N' ? KNIGHT : KING)) {
                    const nf = f + df, nr = r + dr;
                    if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
                        const target = b[nr * 8 + nf];
                        if (!target || isUpper(target) !== white) moves.push([s, nr * 8 + nf, '']);
                    }
                }
            }
            else {
                for (const [df, dr] of RAYS[kind]) {
                    let nf = f + df, nr = r + dr;
                    while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
                        const target = b[nr * 8 + nf];
                        if (!target) moves.push([s, nr * 8 + nf, '']);
                        else { if (isUpper(target) !== white) moves.push([s, nr * 8 + nf, '']); break; }
                        nf += df; nr += dr;
                    }
                }
            }
        }
        // Castling: the squares between are empty, and the king is not in, through or into check.
        const [home, shortRight, longRight] = white ? [4, 'K', 'Q'] : [60, 'k', 'q'];
        if (b[home] === (white ? 'K' : 'k')) {
            if (this.castle.includes(shortRight) && !b[home + 1] && !b[home + 2] && ![home, home + 1, home + 2].some((x) => this.attacked(x, !white)))
                moves.push([home, home + 2, '']);
            if (this.castle.includes(longRight) && !b[home - 1] && !b[home - 2] && !b[home - 3] && ![home, home - 1, home - 2].some((x) => this.attacked(x, !white)))
                moves.push([home, home - 2, '']);
        }
        return moves;
    }
    /** Changes the position. Does not touch the repetition history. */
    apply(move) {
        const [s, t, promo] = move;
        const b = this.board, white = this.white;
        const piece = b[s], captured = b[t];
        const kind = piece.toUpperCase();
        this.half = kind === 'P' || captured ? 0 : this.half + 1;
        if (kind === 'P' && t === this.ep && s % 8 !== t % 8) b[t + (white ? -8 : 8)] = ''; // en passant takes the passed pawn
        this.ep = kind === 'P' && Math.abs(t - s) === 16 ? (s + t) / 2 : null;
        b[t] = promo ? (white ? promo.toUpperCase() : promo) : piece;
        b[s] = '';
        if (kind === 'K') {
            if (t - s === 2) { b[s + 1] = b[s + 3]; b[s + 3] = ''; }
            else if (s - t === 2) { b[s - 1] = b[s - 4]; b[s - 4] = ''; }
            this.castle = this.castle.replace(white ? 'K' : 'k', '').replace(white ? 'Q' : 'q', '');
        }
        for (const [corner, right] of [[0, 'Q'], [7, 'K'], [56, 'q'], [63, 'k']]) {
            if (s === corner || t === corner) this.castle = this.castle.replace(right, '');
        }
        if (!white) this.full++;
        this.white = !white;
        this._legal = null;
    }
    legalMoves() {
        if (this._legal === null) {
            const legal = [], white = this.white;
            const board = this.board, castle = this.castle, ep = this.ep, half = this.half, full = this.full;
            for (const move of this.pseudo()) {
                this.board = board.slice();
                this.apply(move);
                if (!this.attacked(this.kingSquare(white), !white)) legal.push(move);
                this.white = white; this.castle = castle; this.ep = ep; this.half = half; this.full = full;
            }
            this.board = board;
            this._legal = legal;
        }
        return this._legal;
    }
    push(move) {
        this.apply(move);
        this.last = move;
        if (!this.seen) return;
        const key = this.key();
        this.seen.set(key, (this.seen.get(key) ?? 0) + 1);
    }
    isCapture(move) {
        const [s, t] = move;
        return Boolean(this.board[t]) || (this.board[s].toUpperCase() === 'P' && t === this.ep && s % 8 !== t % 8);
    }
    insufficient() {
        const pieces = [];
        this.board.forEach((p, s) => { if (p && p.toUpperCase() !== 'K') pieces.push([p, s]); });
        if (!pieces.length) return true;
        if (pieces.length === 1) return 'NB'.includes(pieces[0][0].toUpperCase());
        if (pieces.every(([p]) => p.toUpperCase() === 'B')) return new Set(pieces.map(([, s]) => (s % 8 + Math.floor(s / 8)) % 2)).size === 1;
        return false;
    }
    /** null while the game goes on, else { reason, whiteWon: true / false / null for a draw }. */
    outcome() {
        if (!this.legalMoves().length) return this.inCheck() ? { reason: 'checkmate', whiteWon: !this.white } : { reason: 'stalemate', whiteWon: null };
        if (this.half >= 100) return { reason: 'the fifty-move rule', whiteWon: null };
        if ((this.seen?.get(this.key()) ?? 0) >= 3) return { reason: 'threefold repetition', whiteWon: null };
        if (this.insufficient()) return { reason: 'insufficient material', whiteWon: null };
        return null;
    }
    san(move) {
        const [s, t, promo] = move;
        const piece = this.board[s];
        const kind = piece.toUpperCase();
        let text;
        if (kind === 'K' && Math.abs(t - s) === 2) text = t > s ? 'O-O' : 'O-O-O';
        else {
            const capture = this.isCapture(move);
            if (kind === 'P') text = (capture ? FILES[s % 8] + 'x' : '') + squareName(t) + (promo ? '=' + promo.toUpperCase() : '');
            else {
                const rivals = this.legalMoves().filter((o) => !sameMove(o, move) && o[1] === t && this.board[o[0]] === piece);
                let hint = '';
                if (rivals.length) {
                    if (rivals.every((o) => o[0] % 8 !== s % 8)) hint = FILES[s % 8];
                    else if (rivals.every((o) => Math.floor(o[0] / 8) !== Math.floor(s / 8))) hint = String(Math.floor(s / 8) + 1);
                    else hint = squareName(s);
                }
                text = kind + hint + (capture ? 'x' : '') + squareName(t);
            }
        }
        const after = this.copy();
        after.push(move);
        if (after.inCheck()) text += after.legalMoves().length ? '+' : '#';
        return text;
    }
    /** Accepts 'e4', 'Nf3', 'exd5', 'O-O', 'e8=Q' and 'e2e4' / 'e7e8q'. */
    parse(text) {
        const raw = String(text).trim().replace(/0/g, 'O');
        const legal = this.legalMoves();
        const norm = (v) => v.replace(/[+#x=!?\s-]/g, '');
        const wanted = norm(raw);
        const table = new Map(legal.map((m) => [norm(this.san(m)), m]));
        for (const candidate of [wanted, wanted + 'Q']) if (table.has(candidate)) return table.get(candidate);
        const coords = raw.toLowerCase().replace(/[-\s]/g, '');
        if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(coords)) {
            const s = square(coords.slice(0, 2)), t = square(coords.slice(2, 4)), promo = coords.slice(4);
            for (const m of legal) if (m[0] === s && m[1] === t && (m[2] === promo || (!promo && m[2] === 'q'))) return m;
        }
        const w = wanted.toLowerCase();
        const loose = [...table].filter(([k]) => k.toLowerCase() === w || k.toLowerCase() === w + 'q').map(([, m]) => m);
        return loose.length === 1 ? loose[0] : null;
    }
    scoreIfOver(moves) {
        if (!moves.length) return this.inCheck() ? -100_000 : 0;
        return this.half >= 100 ? 0 : null;
    }
    /** Captures and promotions: what the bot keeps searching past its depth, so it never stops mid-exchange. */
    noisyMoves() { return this.legalMoves().filter((m) => m[2] === 'q' || this.isCapture(m)); }
    /** How much a capture wins, roughly: biggest victim, smallest attacker first. */
    gain(move) {
        const victim = this.board[move[1]] ? VALUES[this.board[move[1]].toUpperCase()] : (this.isCapture(move) ? 100 : 0);
        return victim * 10 - VALUES[this.board[move[0]].toUpperCase()] / 10 + (move[2] === 'q' ? 8000 : 0);
    }
    /** Material and piece-square tables, from the side to move's point of view. */
    evaluate() {
        let total = 0, heavy = 0;
        for (let s = 0; s < 64; s++) {
            const p = this.board[s];
            if (p && 'NBRQnbrq'.includes(p)) heavy += VALUES[p.toUpperCase()];
        }
        const endgame = heavy <= 2_600;
        for (let s = 0; s < 64; s++) {
            const piece = this.board[s];
            if (!piece) continue;
            const kind = piece.toUpperCase(), white = isUpper(piece);
            const file = s % 8, rank = Math.floor(s / 8);
            const at = white ? (7 - rank) * 8 + file : rank * 8 + file;
            const value = VALUES[kind] + PST[kind === 'K' && endgame ? 'E' : kind][at];
            total += white ? value : -value;
        }
        return this.white ? total : -total;
    }
}
