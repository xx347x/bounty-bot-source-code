/**
 * Hearts for four seats: passing (left, right, across, hold), the two of clubs leads, follow suit,
 * hearts must be broken before they are led, no point cards on the first trick, the queen of spades
 * is 13, and shooting the moon gives everyone else 26. Lowest score wins once someone reaches the limit.
 * Seats run clockwise; empty seats are filled by the computer player at the bottom.
 */
import { indexOfCard, label, newDeck, same } from './cards.js';
export const QUEEN = [12, 's'];
export const TWO_CLUBS = [2, 'c'];
const PASSES = ['left', 'right', 'across', 'hold'];
const SUIT_ORDER = 'cdsh';
const mod = (a, b) => ((a % b) + b) % b;
/** A move that isn't allowed; the message is shown to the player. */
export class HeartsError extends Error {}
export const points = (card) => (same(card, QUEEN) ? 13 : card[1] === 'h' ? 1 : 0);
export const sortHand = (cards) => cards.slice().sort((a, b) => (SUIT_ORDER.indexOf(a[1]) - SUIT_ORDER.indexOf(b[1])) || (a[0] - b[0]));
const has = (list, card) => indexOfCard(list, card) >= 0;
const removeCard = (list, card) => { const i = indexOfCard(list, card); if (i >= 0) list.splice(i, 1); };

export class Hearts {
    constructor(players, limit = 50) {
        if (players.length !== 4) throw new Error('Hearts needs exactly four seats');
        this.players = players.slice();
        this.limit = limit;
        this.scores = new Map(this.players.map((p) => [p, 0]));
        this.round = 0;
        this.over = false;
        this.startRound();
    }
    startRound() {
        this.round++;
        const deck = newDeck();
        this.hands = new Map(this.players.map((p, i) => [p, sortHand(deck.slice(i * 13, (i + 1) * 13))]));
        this.passDir = PASSES[(this.round - 1) % 4];
        this.passes = new Map();
        this.received = new Map();
        this.taken = new Map(this.players.map((p) => [p, []]));
        this.trick = [];          // [player, card]
        this.table = [];          // what to draw: the current or just-finished trick
        this.trickWinner = null;
        this.heartsBroken = false;
        this.firstTrick = true;
        this.roundPoints = new Map();
        this.moon = null;
        this.turn = 0;
        this.phase = this.passDir === 'hold' ? 'play' : 'pass';
        if (this.phase === 'play') this.beginPlay();
    }
    passTarget(player) {
        const shift = { left: 1, right: -1, across: 2 }[this.passDir];
        return this.players[mod(this.players.indexOf(player) + shift, 4)];
    }
    choosePass(player, cards) {
        if (this.phase !== 'pass') throw new HeartsError("There's no passing right now.");
        if (this.passes.has(player)) throw new HeartsError("You've already chosen your cards to pass.");
        const distinct = cards.filter((c, i) => indexOfCard(cards, c) === i);
        if (distinct.length !== 3 || cards.length !== 3 || cards.some((c) => !has(this.hands.get(player), c))) throw new HeartsError('Choose exactly three cards from your hand.');
        this.passes.set(player, cards.slice());
        if (this.passes.size === 4) {
            for (const [giver, chosen] of this.passes) for (const card of chosen) removeCard(this.hands.get(giver), card);
            for (const [giver, chosen] of this.passes) {
                const target = this.passTarget(giver);
                this.hands.set(target, sortHand(this.hands.get(target).concat(chosen)));
                this.received.set(target, chosen);
            }
            this.phase = 'play';
            this.beginPlay();
        }
    }
    beginPlay() { this.turn = this.players.findIndex((p) => has(this.hands.get(p), TWO_CLUBS)); }
    get current() { return this.players[this.turn]; }
    legal(player) {
        const hand = this.hands.get(player);
        if (!this.trick.length) {
            if (this.firstTrick) return [hand[indexOfCard(hand, TWO_CLUBS)] ?? TWO_CLUBS];
            if (!this.heartsBroken) { const safe = hand.filter((c) => c[1] !== 'h'); return safe.length ? safe : hand.slice(); }
            return hand.slice();
        }
        const follow = hand.filter((c) => c[1] === this.trick[0][1][1]);
        if (follow.length) return follow;
        if (this.firstTrick) { const clean = hand.filter((c) => !points(c)); return clean.length ? clean : hand.slice(); }
        return hand.slice();
    }
    play(player, card) {
        if (this.over || this.phase !== 'play') throw new HeartsError("You can't play a card right now.");
        if (player !== this.current) throw new HeartsError("It isn't your turn.");
        const hand = this.hands.get(player);
        if (!has(hand, card)) throw new HeartsError("You don't hold that card.");
        if (!has(this.legal(player), card)) throw new HeartsError(`You can't play the ${label(card)} here.`);
        if (!this.trick.length) { this.table = []; this.trickWinner = null; }
        card = hand[indexOfCard(hand, card)];
        removeCard(hand, card);
        this.trick.push([player, card]);
        this.table.push([player, card]);
        if (card[1] === 'h') this.heartsBroken = true;
        if (this.trick.length < 4) { this.turn = (this.turn + 1) % 4; return; }
        const suit = this.trick[0][1][1];
        let winner = null, best = -1;
        for (const [p, c] of this.trick) if (c[1] === suit && c[0] > best) { best = c[0]; winner = p; }
        this.taken.get(winner).push(...this.trick.map(([, c]) => c));
        this.trick = []; this.trickWinner = winner; this.firstTrick = false;
        this.turn = this.players.indexOf(winner);
        if (!this.hands.get(winner).length) this.score();
    }
    score() {
        let got = new Map(this.players.map((p) => [p, this.taken.get(p).reduce((t, c) => t + points(c), 0)]));
        this.moon = this.players.find((p) => got.get(p) === 26) ?? null;
        if (this.moon !== null) got = new Map(this.players.map((p) => [p, p === this.moon ? 0 : 26]));
        this.roundPoints = got;
        for (const p of this.players) this.scores.set(p, this.scores.get(p) + got.get(p));
        this.phase = 'scored';
        if (Math.max(...this.scores.values()) >= this.limit) this.over = true;
    }
    winners() {
        const low = Math.min(...this.scores.values());
        return this.players.filter((p) => this.scores.get(p) === low);
    }
    /** Hands a seat to someone else (used when the computer takes over). */
    replace(old, fresh) {
        const i = this.players.indexOf(old);
        this.players[i] = fresh;
        for (const table of [this.scores, this.hands, this.taken, this.passes, this.received, this.roundPoints]) {
            if (table.has(old)) { table.set(fresh, table.get(old)); table.delete(old); }
        }
        this.trick = this.trick.map(([p, c]) => [p === old ? fresh : p, c]);
        this.table = this.table.map(([p, c]) => [p === old ? fresh : p, c]);
        if (this.trickWinner === old) this.trickWinner = fresh;
        if (this.moon === old) this.moon = fresh;
    }
}
/* A simple computer player. */
export function botPass(game, player) {
    const danger = (card) => (same(card, QUEEN) ? 100 : card[1] === 's' && card[0] > 12 ? 90 + card[0] : card[0] + (card[1] === 'h' ? 20 : 0));
    return game.hands.get(player).slice().sort((a, b) => danger(b) - danger(a)).slice(0, 3);
}
const maxBy = (list, key) => list.reduce((best, c) => (best === undefined || key(c) > key(best) ? c : best), undefined);
export function botPlay(game, player) {
    const legal = game.legal(player);
    if (!game.trick.length) return legal.reduce((best, c) => (!best || c[0] < best[0] || (c[0] === best[0] && best[1] === 's' && c[1] !== 's') ? c : best), null);
    const suit = game.trick[0][1][1];
    if (legal[0][1] === suit) {
        const top = Math.max(...game.trick.filter(([, c]) => c[1] === suit).map(([, c]) => c[0]));
        const under = legal.filter((c) => c[0] < top);
        if (under.length) return maxBy(under, (c) => c[0]); // duck as high as is safe
        const last = game.trick.length === 3;
        const free = !game.trick.some(([, c]) => points(c));
        if (last && free) return maxBy(legal.filter((c) => !same(c, QUEEN)), (c) => c[0]) ?? legal[0];
        return legal.reduce((best, c) => {
            if (!best) return c;
            const kb = [same(best, QUEEN) ? 1 : 0, best[0]], kc = [same(c, QUEEN) ? 1 : 0, c[0]];
            return kc[0] < kb[0] || (kc[0] === kb[0] && kc[1] < kb[1]) ? c : best;
        }, null);
    }
    if (has(legal, QUEEN)) return legal[indexOfCard(legal, QUEEN)];
    const hearts = legal.filter((c) => c[1] === 'h');
    return maxBy(hearts.length ? hearts : legal, (c) => c[0]);
}
