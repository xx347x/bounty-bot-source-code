/** A standard 52-card deck and a poker hand evaluator. A card is [rank, suit]: rank 2..14 (11 J … 14 A), suit s/h/d/c. */
export const SUITS = 'shdc';
export const SUIT_NAMES = { s: 'Spades', h: 'Hearts', d: 'Diamonds', c: 'Clubs' };
export const SUIT_SYMBOL = { s: '♠', h: '♥', d: '♦', c: '♣' };
export const RANK_TEXT = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
export const RANK_WORD = { 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };
for (let n = 2; n <= 10; n++) { RANK_TEXT[n] = String(n); RANK_WORD[n] = String(n); }
const CATEGORY = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];

export function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
}
export const choice = (list) => list[Math.floor(Math.random() * list.length)];
export function newDeck() {
    const deck = [];
    for (let rank = 2; rank <= 14; rank++) for (const suit of SUITS) deck.push([rank, suit]);
    return shuffle(deck);
}
export const same = (a, b) => a[0] === b[0] && a[1] === b[1];
export const indexOfCard = (list, card) => list.findIndex((c) => same(c, card));
export const label = (card) => `${RANK_WORD[card[0]]} of ${SUIT_NAMES[card[1]]}`;
export const short = (card) => `${RANK_TEXT[card[0]]}${card[1]}`;
export function parseShort(text) {
    const m = /^(10|[2-9]|[jqka])([shdc])$/i.exec(String(text).trim());
    if (!m) return null;
    const r = m[1].toUpperCase();
    return [r === 'J' ? 11 : r === 'Q' ? 12 : r === 'K' ? 13 : r === 'A' ? 14 : Number(r), m[2].toLowerCase()];
}
/** Compares two strength arrays the way Python compares tuples. */
export function cmp(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const x = a[i] ?? -Infinity, y = b[i] ?? -Infinity;
        if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
}
/** Comparable strength of exactly five cards: [category, tie-breakers...]. */
export function rank5(cards) {
    const ranks = cards.map((c) => c[0]).sort((a, b) => b - a);
    const counts = new Map();
    for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
    const groups = [...counts.keys()].sort((a, b) => (counts.get(b) - counts.get(a)) || (b - a));
    const shape = [...counts.values()].sort((a, b) => b - a).join('');
    const flush = new Set(cards.map((c) => c[1])).size === 1;
    let straightHigh = 0;
    if (counts.size === 5) {
        if (ranks[0] - ranks[4] === 4) straightHigh = ranks[0];
        else if (ranks.join() === '14,5,4,3,2') straightHigh = 5;
    }
    if (straightHigh && flush) return [8, straightHigh];
    if (shape === '41') return [7, ...groups];
    if (shape === '32') return [6, ...groups];
    if (flush) return [5, ...ranks];
    if (straightHigh) return [4, straightHigh];
    if (shape === '311') return [3, ...groups];
    if (shape === '221') return [2, ...groups];
    if (shape === '2111') return [1, ...groups];
    return [0, ...ranks];
}
function* combinations(list, k, start = 0, acc = []) {
    if (acc.length === k) { yield acc.slice(); return; }
    for (let i = start; i <= list.length - (k - acc.length); i++) {
        acc.push(list[i]);
        yield* combinations(list, k, i + 1, acc);
        acc.pop();
    }
}
/** Best five-card hand from five to seven cards: { strength, name, five }. */
export function bestHand(cards) {
    let best = null, five = null;
    for (const combo of combinations(cards, 5)) {
        const s = rank5(combo);
        if (!best || cmp(s, best) > 0) { best = s; five = combo; }
    }
    return { strength: best, name: describe(best), five };
}
export function describe(strength) {
    const [category, a, b] = strength;
    const name = CATEGORY[category];
    if (category === 8 && a === 14) return 'Royal flush';
    if (category === 8 || category === 4) return `${name}, ${RANK_WORD[a]} high`;
    if (category === 7) return `${name}, ${RANK_WORD[a]}s`;
    if (category === 6) return `${name}, ${RANK_WORD[a]}s over ${RANK_WORD[b]}s`;
    if (category === 5) return `${name}, ${RANK_WORD[a]} high`;
    if (category === 3) return `${name}, ${RANK_WORD[a]}s`;
    if (category === 2) return `${name}, ${RANK_WORD[a]}s and ${RANK_WORD[b]}s`;
    if (category === 1) return `${name} of ${RANK_WORD[a]}s`;
    return `${name}, ${RANK_WORD[a]}`;
}
