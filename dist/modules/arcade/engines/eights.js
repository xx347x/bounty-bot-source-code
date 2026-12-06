/**
 * Crazy Eights for 2-4 players with the common action cards: 8 is wild (choose the suit), 2 makes the
 * next player draw two and miss a turn, Jack skips the next player, Ace reverses direction. First to
 * empty their hand wins.
 */
import { SUIT_NAMES, indexOfCard, label, newDeck, same, shuffle } from './cards.js';
const mod = (a, b) => ((a % b) + b) % b;
/** A move that isn't allowed; the message is shown to the player. */
export class EightsError extends Error {}
export class Eights {
    constructor(players) {
        this.players = players.slice();
        this.stock = newDeck();
        const size = this.players.length === 2 ? 7 : 5;
        this.hands = new Map(this.players.map((p) => [p, Array.from({ length: size }, () => this.stock.pop())]));
        while ([8, 2, 11, 14].includes(this.stock[this.stock.length - 1][0])) shuffle(this.stock); // never start on an action card
        this.discard = [this.stock.pop()];
        this.suit = this.discard[0][1];
        this.turn = 0;
        this.direction = 1;
        this.drawn = null;  // the card the current player just drew, if any
        this.winner = null;
        this.log = 'The first card is turned over.';
    }
    get current() { return this.players[this.turn]; }
    get top() { return this.discard[this.discard.length - 1]; }
    fits(card) { return card[0] === 8 || card[1] === this.suit || card[0] === this.top[0]; }
    playable(player) {
        if (this.drawn !== null) return this.fits(this.drawn) ? [this.drawn] : [];
        return this.hands.get(player).filter((c) => this.fits(c));
    }
    needTurn(player) {
        if (this.winner !== null) throw new EightsError('The game is over.');
        if (player !== this.current) throw new EightsError("It isn't your turn.");
    }
    step(count = 1) { this.turn = mod(this.turn + this.direction * count, this.players.length); this.drawn = null; }
    take(player, count) {
        const got = [];
        for (let i = 0; i < count; i++) {
            if (!this.stock.length) {
                const top = this.discard.pop();
                this.stock = shuffle(this.discard);
                this.discard = [top];
            }
            if (!this.stock.length) break;
            got.push(this.stock.pop());
        }
        this.hands.get(player).push(...got);
        return got;
    }
    play(player, card, suit = null) {
        this.needTurn(player);
        const hand = this.hands.get(player);
        const at = indexOfCard(hand, card);
        if (at < 0) throw new EightsError("You don't hold that card.");
        if (this.drawn !== null && !same(card, this.drawn)) throw new EightsError('After drawing you can only play the card you drew, or pass.');
        if (!this.fits(card)) throw new EightsError(`${label(card)} doesn't match the ${SUIT_NAMES[this.suit]} or the rank on the pile.`);
        if (card[0] === 8 && !SUIT_NAMES[suit]) throw new EightsError('Choose a suit for your eight.');
        const [played] = hand.splice(at, 1);
        this.discard.push(played);
        this.suit = played[0] === 8 ? suit : played[1];
        this.log = `played the ${label(played)}`;
        if (!hand.length) { this.winner = player; return; }
        const rank = played[0];
        if (rank === 8) { this.log += ` and called ${SUIT_NAMES[this.suit]}`; this.step(); }
        else if (rank === 14) { this.direction *= -1; this.log += '; play reverses'; this.step(this.players.length === 2 ? 2 : 1); } // with two players a reverse is a skip
        else if (rank === 11) { this.log += '; the next player is skipped'; this.step(2); }
        else if (rank === 2) {
            const victim = this.players[mod(this.turn + this.direction, this.players.length)];
            this.take(victim, 2);
            this.log += '; the next player draws two and misses a turn';
            this.step(2);
        }
        else this.step();
    }
    /** Draws one card. If it fits it may be played; otherwise the turn passes. */
    draw(player) {
        this.needTurn(player);
        if (this.drawn !== null) throw new EightsError("You've already drawn this turn. Play that card or pass.");
        const got = this.take(player, 1);
        if (!got.length) { this.log = 'could not draw (no cards left) and passed'; this.step(); return null; }
        if (this.fits(got[0])) { this.drawn = got[0]; this.log = 'drew a card'; }
        else { this.log = 'drew a card and passed'; this.step(); }
        return got[0];
    }
    passTurn(player) {
        this.needTurn(player);
        if (this.drawn === null) throw new EightsError('You have to draw before you can pass.');
        this.log = 'drew a card and kept it';
        this.step();
    }
    /** A player leaves: their cards go under the stock. */
    drop(player) {
        if (!this.players.includes(player) || this.winner !== null) return;
        const index = this.players.indexOf(player);
        const wasCurrent = index === this.turn;
        this.stock = this.hands.get(player).concat(this.stock);
        this.hands.delete(player);
        this.players.splice(index, 1);
        if (this.players.length === 1) { this.winner = this.players[0]; return; }
        if (wasCurrent) { this.drawn = null; if (this.direction === -1) this.turn -= 1; }
        else if (index < this.turn) this.turn -= 1;
        this.turn = mod(this.turn, this.players.length);
    }
}
