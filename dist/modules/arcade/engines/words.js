/**
 * A crossword tile game for 2-4 players on a 15x15 board. The placement and scoring rules are the
 * ones every crossword tile game shares; the board layout, tile counts and letter values are this
 * game's own. Words come from the ENABLE list (public domain), loaded on first use.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { shuffle } from './cards.js';

export const SIZE = 15, CENTRE = 7, RACK = 7, ALL_TILES_BONUS = 40, BLANK = '?';
export const COLS = 'ABCDEFGHIJKLMNO';
/** letter: [how many in the bag, points] */
export const TILES = {
    E: [11, 1], A: [9, 1], I: [8, 1], O: [8, 1], T: [7, 1], N: [6, 1], R: [6, 1], S: [5, 1],
    L: [4, 2], D: [4, 2], U: [4, 2], G: [3, 3], H: [3, 3], C: [3, 3], M: [3, 3],
    P: [2, 4], B: [2, 4], F: [2, 4], Y: [2, 4], W: [2, 5], V: [2, 5],
    K: [1, 6], J: [1, 9], X: [1, 9], Z: [1, 11], Q: [1, 12], [BLANK]: [2, 0],
};
// Premium squares for one eighth of the board, mirrored to the rest.
const BASE = { '3W': [[0, 4], [4, 0]], '2W': [[2, 2], [5, 5], [1, 7], [7, 7]], '3L': [[0, 0], [3, 6], [1, 3]], '2L': [[0, 7], [2, 5], [6, 6], [4, 7], [3, 3]] };
export const PREMIUM = new Map();
for (const [kind, cells] of Object.entries(BASE)) for (const [r, c] of cells) for (const [a, b] of [[r, c], [c, r]])
    for (const rr of [a, SIZE - 1 - a]) for (const cc of [b, SIZE - 1 - b]) PREMIUM.set(rr * SIZE + cc, kind);
let WORDS = null;
export function dictionary() {
    if (!WORDS) {
        const text = gunzipSync(readFileSync(new URL('../assets/words.txt.gz', import.meta.url))).toString('utf8');
        WORDS = new Set(text.split(/\r?\n/).map((w) => w.trim().toUpperCase()).filter(Boolean));
    }
    return WORDS;
}
export const coord = (row, col) => `${COLS[col]}${row + 1}`;
/** 'H8' or '8H' -> [row, col]. */
export function parseCoord(text) {
    const t = String(text).trim().toUpperCase();
    const letters = t.replace(/[^A-Z]/g, ''), digits = t.replace(/[^0-9]/g, '');
    if (letters.length !== 1 || !COLS.includes(letters) || !digits || letters.length + digits.length !== t.length) return null;
    const row = Number(digits) - 1;
    return row >= 0 && row < SIZE ? [row, COLS.indexOf(letters)] : null;
}
/** A play that breaks the rules; the message is shown to the player. */
export class WordError extends Error {}
const removeOne = (list, x) => { const i = list.indexOf(x); if (i >= 0) list.splice(i, 1); return i >= 0; };

export class Words {
    constructor(players, words = null) {
        this.players = players.slice();
        this.words = words;
        this.board = Array.from({ length: SIZE }, () => new Array(SIZE).fill(null)); // [letter, blank] or null
        this.bag = shuffle(Object.entries(TILES).flatMap(([letter, [count]]) => new Array(count).fill(letter)));
        this.racks = new Map(this.players.map((p) => [p, Array.from({ length: RACK }, () => this.bag.pop())]));
        this.scores = new Map(this.players.map((p) => [p, 0]));
        this.turn = 0;
        this.scoreless = 0;
        this.over = false;
        this.lastCells = [];
        this.lastText = '';
    }
    get current() { return this.players[this.turn]; }
    valid(word) { return (this.words ?? dictionary()).has(word); }
    needTurn(player) {
        if (this.over) throw new WordError('The game is over.');
        if (player !== this.current) throw new WordError("It isn't your turn.");
    }
    /** Checks a play without making it: { placed, score, texts, rack }, or throws WordError. */
    plan(player, word, row, col, down) {
        this.needTurn(player);
        word = String(word).trim().toUpperCase();
        if (!/^[A-Z]{2,15}$/.test(word)) throw new WordError('Type a word of 2 to 15 letters, A to Z only.');
        const [dr, dc] = down ? [1, 0] : [0, 1];
        const endR = row + dr * (word.length - 1), endC = col + dc * (word.length - 1);
        if (!(row >= 0 && row < SIZE && col >= 0 && col < SIZE && endR < SIZE && endC < SIZE)) throw new WordError(`${word} doesn't fit on the board from ${coord(row, col)}.`);
        for (const [r, c] of [[row - dr, col - dc], [endR + dr, endC + dc]]) {
            if (r >= 0 && r < SIZE && c >= 0 && c < SIZE && this.board[r][c]) throw new WordError("There's a tile right next to that word. Type the whole word it would make.");
        }
        const rack = this.racks.get(player).slice();
        const placed = [];
        for (let i = 0; i < word.length; i++) {
            const letter = word[i], r = row + dr * i, c = col + dc * i;
            const cell = this.board[r][c];
            if (cell) { if (cell[0] !== letter) throw new WordError(`${coord(r, c)} already holds ${cell[0]}, not ${letter}.`); }
            else if (removeOne(rack, letter)) placed.push([r, c, letter, false]);
            else if (removeOne(rack, BLANK)) placed.push([r, c, letter, true]);
            else throw new WordError(`You don't have the tiles for ${word} (missing ${letter}).`);
        }
        if (!placed.length) throw new WordError('You have to place at least one new tile.');
        const empty = this.board.every((line) => line.every((cell) => cell === null));
        if (empty) {
            if (!placed.some(([r, c]) => r === CENTRE && c === CENTRE)) throw new WordError(`The first word has to cross the centre square, ${coord(CENTRE, CENTRE)}.`);
        }
        else if (placed.length === word.length && !placed.some(([r, c]) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => r + a >= 0 && r + a < SIZE && c + b >= 0 && c + b < SIZE && this.board[r + a][c + b]))) {
            throw new WordError('New tiles have to connect to tiles already on the board.');
        }
        const fresh = new Map(placed.map(([r, c, letter, blank]) => [r * SIZE + c, [letter, blank]]));
        const tile = (r, c) => fresh.get(r * SIZE + c) ?? this.board[r][c];
        const read = (r, c, sr, sc) => {
            while (r - sr >= 0 && r - sr < SIZE && c - sc >= 0 && c - sc < SIZE && tile(r - sr, c - sc)) { r -= sr; c -= sc; }
            const cells = [];
            while (r >= 0 && r < SIZE && c >= 0 && c < SIZE && tile(r, c)) { cells.push([r, c]); r += sr; c += sc; }
            return cells;
        };
        const formed = [read(row, col, dr, dc)];
        for (const [r, c] of placed) { const cross = read(r, c, dc, dr); if (cross.length > 1) formed.push(cross); }
        let total = 0;
        const texts = [];
        for (const cells of formed) {
            const text = cells.map(([r, c]) => tile(r, c)[0]).join('');
            if (!this.valid(text)) throw new WordError(`${text} is not in the dictionary.`);
            let points = 0, multiplier = 1;
            for (const [r, c] of cells) {
                const [letter, blank] = tile(r, c);
                let value = blank ? 0 : TILES[letter][1];
                if (fresh.has(r * SIZE + c)) {
                    const premium = PREMIUM.get(r * SIZE + c) ?? '';
                    value *= premium === '2L' ? 2 : premium === '3L' ? 3 : 1;
                    multiplier *= premium === '2W' ? 2 : premium === '3W' ? 3 : 1;
                }
                points += value;
            }
            total += points * multiplier;
            texts.push(text);
        }
        if (placed.length === RACK) total += ALL_TILES_BONUS;
        return { placed, score: total, texts, rack };
    }
    play(player, word, row, col, down) {
        const { placed, score, texts, rack } = this.plan(player, word, row, col, down);
        for (const [r, c, letter, blank] of placed) this.board[r][c] = [letter, blank];
        while (rack.length < RACK && this.bag.length) rack.push(this.bag.pop());
        this.racks.set(player, rack);
        this.scores.set(player, this.scores.get(player) + score);
        this.lastCells = placed.map(([r, c]) => [r, c]);
        this.scoreless = 0;
        if (!rack.length) this.finish(player);
        else this.advance();
        return { score, texts };
    }
    swap(player, letters) {
        this.needTurn(player);
        if (this.bag.length < RACK) throw new WordError(`Tiles can only be swapped while the bag holds at least ${RACK}.`);
        const rack = this.racks.get(player).slice();
        const wanted = [...String(letters).toUpperCase()].filter((ch) => !/\s/.test(ch));
        if (!wanted.length) throw new WordError('Type the letters you want to swap. Use ? for a blank.');
        for (const letter of wanted) if (!removeOne(rack, letter)) throw new WordError(`You don't have ${letter} to swap.`);
        const fresh = wanted.map(() => this.bag.pop());
        this.bag.push(...wanted);
        shuffle(this.bag);
        this.racks.set(player, rack.concat(fresh));
        this.lastCells = [];
        this.scorelessTurn();
    }
    passTurn(player) { this.needTurn(player); this.lastCells = []; this.scorelessTurn(); }
    /** A player leaves: their tiles go back in the bag. */
    drop(player) {
        if (!this.players.includes(player) || this.over) return;
        const wasCurrent = player === this.current;
        const index = this.players.indexOf(player);
        this.bag.push(...this.racks.get(player));
        this.racks.delete(player);
        shuffle(this.bag);
        this.players.splice(index, 1);
        if (this.players.length < 2) { this.over = true; return; }
        if (index < this.turn || (wasCurrent && this.turn >= this.players.length)) {
            const n = this.players.length;
            this.turn = (((this.turn - (wasCurrent ? 0 : 1)) % n) + n) % n;
        }
    }
    advance() { this.turn = (this.turn + 1) % this.players.length; }
    scorelessTurn() {
        this.scoreless++;
        if (this.scoreless >= 2 * this.players.length) this.finish(null);
        else this.advance();
    }
    rackValue(player) { return (this.racks.get(player) ?? []).reduce((n, t) => n + TILES[t][1], 0); }
    finish(out) {
        this.over = true;
        for (const p of this.players) {
            if (p === out) continue;
            const left = this.rackValue(p);
            this.scores.set(p, this.scores.get(p) - left);
            if (out !== null) this.scores.set(out, this.scores.get(out) + left);
        }
    }
    winners() {
        if (!this.players.length) return [];
        const top = Math.max(...this.players.map((p) => this.scores.get(p)));
        return this.players.filter((p) => this.scores.get(p) === top);
    }
}
