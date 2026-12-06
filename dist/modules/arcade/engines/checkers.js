/**
 * English draughts (American checkers): captures are compulsory, multi-jumps must be finished, men
 * move and capture forwards only, kings one step in any diagonal direction, and a man that reaches the
 * far row is crowned and stops. Squares are 0..63, row 0 at the bottom, a1 = 0. Black starts at the top
 * and moves first; White starts at the bottom. Pieces: 'b' / 'w' men, 'B' / 'W' kings.
 * A move is the list of squares visited: start, landing, landing...
 */
export const FILES = 'abcdefgh';
const DRAW_PLIES = 80; // plies with no capture and no man move
export const squareName = (sq) => FILES[sq % 8] + String(Math.floor(sq / 8) + 1);
const DIRS = { w: [[1, -1], [1, 1]], b: [[-1, -1], [-1, 1]], K: [[1, -1], [1, 1], [-1, -1], [-1, 1]] };
const dirs = (piece) => DIRS[piece] ?? DIRS.K;
const isJump = (a, b) => Math.abs(Math.floor(a / 8) - Math.floor(b / 8)) === 2;

export class Checkers {
    constructor() {
        this.board = new Array(64).fill('');
        for (let s = 0; s < 64; s++) {
            const row = Math.floor(s / 8), col = s % 8;
            if ((row + col) % 2 === 0) this.board[s] = row < 3 ? 'w' : row > 4 ? 'b' : '';
        }
        this.black = true;
        this.quiet = 0;
        this.last = null;
        this._legal = null;
    }
    copy() {
        const o = Object.create(Checkers.prototype);
        o.board = this.board.slice(); o.black = this.black; o.quiet = this.quiet;
        o.last = this.last; o._legal = null;
        return o;
    }
    jumps(s, piece, board, path, out) {
        const row = Math.floor(s / 8), col = s % 8;
        const enemy = 'bB'.includes(piece) ? 'wW' : 'bB';
        let found = false;
        for (const [dr, dc] of dirs(piece)) {
            const mr = row + dr, mc = col + dc, tr = row + 2 * dr, tc = col + 2 * dc;
            if (tr < 0 || tr >= 8 || tc < 0 || tc >= 8) continue;
            const mid = mr * 8 + mc, target = tr * 8 + tc;
            if (board[mid] && enemy.includes(board[mid]) && !board[target]) {
                found = true;
                const crowned = (piece === 'w' && tr === 7) || (piece === 'b' && tr === 0);
                if (crowned) { out.push(path.concat(target)); continue; } // crowning ends the move
                const after = board.slice();
                after[s] = ''; after[mid] = ''; after[target] = piece;
                this.jumps(target, piece, after, path.concat(target), out);
            }
        }
        if (!found && path.length > 1) out.push(path);
    }
    legalMoves() {
        if (this._legal === null) {
            const mine = this.black ? 'bB' : 'wW';
            const jumps = [];
            this.board.forEach((piece, s) => { if (piece && mine.includes(piece)) this.jumps(s, piece, this.board, [s], jumps); });
            if (jumps.length) this._legal = jumps;
            else {
                const steps = [];
                this.board.forEach((piece, s) => {
                    if (!piece || !mine.includes(piece)) return;
                    const row = Math.floor(s / 8), col = s % 8;
                    for (const [dr, dc] of dirs(piece)) {
                        const tr = row + dr, tc = col + dc;
                        if (tr >= 0 && tr < 8 && tc >= 0 && tc < 8 && !this.board[tr * 8 + tc]) steps.push([s, tr * 8 + tc]);
                    }
                });
                this._legal = steps;
            }
        }
        return this._legal;
    }
    captures(move) { let n = 0; for (let i = 1; i < move.length; i++) if (isJump(move[i - 1], move[i])) n++; return n; }
    isCapture(move) { return this.captures(move) > 0; }
    push(move) {
        let piece = this.board[move[0]];
        this.board[move[0]] = '';
        let took = false;
        for (let i = 1; i < move.length; i++) {
            if (isJump(move[i - 1], move[i])) { this.board[(move[i - 1] + move[i]) / 2] = ''; took = true; }
        }
        const endRow = Math.floor(move[move.length - 1] / 8);
        if ((piece === 'w' && endRow === 7) || (piece === 'b' && endRow === 0)) piece = piece.toUpperCase();
        this.board[move[move.length - 1]] = piece;
        this.quiet = took || piece === 'b' || piece === 'w' ? 0 : this.quiet + 1;
        this.black = !this.black;
        this.last = move; this._legal = null;
    }
    /** null while the game goes on, else { reason, blackWon: true / false / null for a draw }. */
    outcome() {
        if (!this.legalMoves().length) {
            const mine = this.black ? 'bB' : 'wW';
            const reason = this.board.some((p) => p && mine.includes(p)) ? 'no moves left' : 'all pieces captured';
            return { reason, blackWon: !this.black };
        }
        if (this.quiet >= DRAW_PLIES) return { reason: '40 moves each without a capture', blackWon: null };
        return null;
    }
    notation(move) { return move.map(squareName).join(this.captures(move) ? 'x' : '-'); }
    /** Accepts 'c3-d4', 'c3xe5xg7' or 'c3 d4'. */
    parse(text) {
        const squares = String(text).toLowerCase().match(/[a-h][1-8]/g);
        if (!squares || squares.length < 2) return null;
        const path = squares.map((n) => FILES.indexOf(n[0]) + 8 * (Number(n[1]) - 1));
        const legal = this.legalMoves();
        const exact = legal.find((m) => m.length === path.length && m.every((s, i) => s === path[i]));
        if (exact) return exact;
        // Just the start and the end of a jump is enough when only one route fits.
        const ends = legal.filter((m) => m[0] === path[0] && m[m.length - 1] === path[path.length - 1]);
        return path.length === 2 && ends.length === 1 ? ends[0] : null;
    }
    scoreIfOver(moves) { return moves.length ? null : -100_000; }
    fork() { return this.copy(); }
    /** Jumps are compulsory, so a position with one to make is never quiet: the bot searches on through it. */
    noisyMoves() { const moves = this.legalMoves(); return moves.length && this.captures(moves[0]) ? moves : []; }
    gain(move) { return this.captures(move); }
    /** Material (kings 1.6 men), men pushed forward, the back row held, the centre, and a trade-down bonus when ahead. */
    evaluate() {
        let total = 0, white = 0, black = 0;
        this.board.forEach((piece, s) => {
            if (!piece) return;
            const row = Math.floor(s / 8), col = s % 8;
            const centre = col >= 2 && col <= 5 && row >= 2 && row <= 5 ? 6 : 0;
            if (piece === 'w') { total += 100 + 5 * row + centre + (row === 0 ? 8 : 0); white++; }
            else if (piece === 'b') { total -= 100 + 5 * (7 - row) + centre + (row === 7 ? 8 : 0); black++; }
            else if (piece === 'W') { total += 165 + centre; white++; }
            else if (piece === 'B') { total -= 165 + centre; black++; }
        });
        if (white && black && white !== black) total += Math.sign(total) * Math.round(200 / (white + black)); // trades help whoever is ahead
        return this.black ? -total : total;
    }
}
