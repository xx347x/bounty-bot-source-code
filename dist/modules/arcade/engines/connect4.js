/** Connect Four on the standard 7x6 board. A move is a column index 0..6. */
export const COLS = 7, ROWS = 6;
export const LINES = [];
for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    if (c + 3 * dc >= 0 && c + 3 * dc < COLS && r + 3 * dr >= 0 && r + 3 * dr < ROWS)
        LINES.push([0, 1, 2, 3].map((i) => [c + i * dc, r + i * dr]));
}
const LINES_AT = Array.from({ length: COLS * ROWS }, () => []);
for (const line of LINES) for (const [c, r] of line) LINES_AT[c * ROWS + r].push(line);
const WEIGHT = [0, 1, 6, 40, 0];
export class Connect4 {
    constructor() {
        this.cols = Array.from({ length: COLS }, () => []); // each holds 1 / 2 from the bottom up
        this.first = true;                                    // player 1 to move
        this.last = null;
        this.winning = [];
    }
    copy() {
        const o = Object.create(Connect4.prototype);
        o.cols = this.cols.map((c) => c.slice());
        o.first = this.first; o.last = this.last; o.winning = this.winning.slice();
        return o;
    }
    at(col, row) { const column = this.cols[col]; return row < column.length ? column[row] : 0; }
    legalMoves() { return this.winning.length ? [] : [3, 2, 4, 1, 5, 0, 6].filter((c) => this.cols[c].length < ROWS); }
    push(col) {
        const me = this.first ? 1 : 2;
        this.cols[col].push(me);
        const row = this.cols[col].length - 1;
        this.last = col;
        for (const line of LINES_AT[col * ROWS + row]) {
            if (line.every(([c, r]) => this.at(c, r) === me)) { this.winning = line; break; }
        }
        this.first = !this.first;
    }
    /** null while the game goes on, else { reason, firstWon: true / false / null }. */
    outcome() {
        if (this.winning.length) return { reason: 'four in a row', firstWon: !this.first };
        if (this.cols.every((c) => c.length === ROWS)) return { reason: 'the board is full', firstWon: null };
        return null;
    }
    fork() { return this.copy(); }
    scoreIfOver(moves) {
        if (this.winning.length) return -100_000; // the player who just moved won, so the side to move lost
        return moves.length ? null : 0;
    }
    evaluate() {
        const me = this.first ? 1 : 2;
        let total = 0;
        for (let r = 0; r < this.cols[3].length; r++) total += this.cols[3][r] === me ? 4 : -4; // the centre column is worth having
        for (const line of LINES) {
            let mine = 0, theirs = 0;
            for (const [c, r] of line) { const v = this.at(c, r); if (v === me) mine++; else if (v) theirs++; }
            if (mine && !theirs) total += WEIGHT[mine];
            else if (theirs && !mine) total -= WEIGHT[theirs];
        }
        return total;
    }
}
