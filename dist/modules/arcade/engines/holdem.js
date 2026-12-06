/** No-limit Texas Hold'em for 2-6 players: blinds, four betting rounds, minimum-raise rules, all-ins, side pots, split pots and showdown. */
import { bestHand, cmp, newDeck } from './cards.js';
const STREETS = ['preflop', 'flop', 'turn', 'river'];
const n = (x) => x.toLocaleString('en-GB');
/** An action that isn't allowed; the message is shown to the player. */
export class PokerError extends Error {}
class Seat {
    constructor(uid, stack) {
        this.uid = uid; this.stack = stack;
        this.cards = [];
        this.bet = 0;        // chips put in on this street
        this.total = 0;      // chips put in during this hand
        this.folded = true;
        this.acted = false;  // has acted since the last full raise
        this.dealt = false;  // was dealt into the current hand
        this.out = false;    // has left the table or gone broke
    }
    get live() { return this.dealt && !this.folded; }
    get canAct() { return this.live && this.stack > 0; }
}
export class Holdem {
    constructor(players, stack, smallBlind, blindHands = 0) {
        this.seats = players.map((uid) => new Seat(uid, stack));
        this.sb = smallBlind; this.bb = smallBlind * 2;
        this.blindHands = blindHands;
        this.button = -1;
        this.handNo = 0;
        this.street = '';
        this.board = [];
        this.deck = [];
        this.toAct = null;
        this.currentBet = 0;
        this.minRaise = this.bb;
        this.handOver = true;
        this.showdown = false;
        this.results = []; // { amount, winners: [uid], hand: string | null }
        this.lastAction = '';
    }
    seat(uid) {
        const s = this.seats.find((x) => x.uid === uid);
        if (!s) throw new PokerError("You aren't sitting at this table.");
        return s;
    }
    /** Seats that can be dealt into the next hand. */
    remaining() { return this.seats.filter((s) => !s.out && s.stack > 0); }
    get pot() { return this.seats.reduce((t, s) => t + (s.dealt ? s.total : 0), 0); }
    get actor() { return this.toAct === null ? null : this.seats[this.toAct]; }
    after(index, want) {
        const len = this.seats.length;
        for (let step = 1; step <= len; step++) {
            const i = (((index + step) % len) + len) % len;
            if (want(this.seats[i])) return i;
        }
        return null;
    }
    /** Deals the next hand. false when fewer than two players have chips. */
    startHand() {
        for (const seat of this.seats) {
            if (seat.stack <= 0) seat.out = true;
            seat.cards = []; seat.bet = 0; seat.total = 0;
            seat.folded = true; seat.acted = false; seat.dealt = false;
        }
        const players = this.remaining();
        if (players.length < 2) { this.toAct = null; this.handOver = true; return false; }
        this.handNo++;
        if (this.blindHands && this.handNo > 1 && (this.handNo - 1) % this.blindHands === 0) { this.sb *= 2; this.bb = this.sb * 2; }
        for (const seat of players) { seat.folded = false; seat.dealt = true; }
        this.deck = newDeck(); this.board = []; this.results = [];
        this.handOver = false; this.showdown = false; this.street = 'preflop'; this.lastAction = '';
        this.button = this.after(this.button, (s) => s.dealt);
        const small = players.length === 2 ? this.button : this.after(this.button, (s) => s.dealt); // heads-up: the button posts the small blind
        const big = this.after(small, (s) => s.dealt);
        this.pay(this.seats[small], this.sb);
        this.pay(this.seats[big], this.bb);
        const len = this.seats.length;
        const dealing = [];
        for (let k = 1; k <= len; k++) { const s = this.seats[(this.button + k) % len]; if (s.dealt) dealing.push(s); }
        for (let round = 0; round < 2; round++) for (const seat of dealing) seat.cards.push(this.deck.pop()); // one at a time, left of the button first
        this.currentBet = this.bb; this.minRaise = this.bb;
        this.toAct = big;
        this.moveOn();
        return true;
    }
    pay(seat, amount) {
        amount = Math.min(amount, seat.stack);
        seat.stack -= amount; seat.bet += amount; seat.total += amount;
        return amount;
    }
    needsAction(seat) {
        if (!seat.canAct) return false;
        if (seat.bet < this.currentBet) return true;
        return !seat.acted && this.seats.filter((s) => s.canAct).length > 1;
    }
    options(uid) {
        const seat = this.seat(uid);
        const toCall = Math.min(Math.max(0, this.currentBet - seat.bet), seat.stack);
        const maxTo = seat.bet + seat.stack;
        const others = this.seats.some((s) => s !== seat && s.canAct);
        const canRaise = !seat.acted && maxTo > this.currentBet && others;
        return { toCall, canCheck: seat.bet >= this.currentBet, canRaise, minTo: Math.min(this.currentBet + this.minRaise, maxTo), maxTo };
    }
    act(uid, action, amount = 0) {
        if (this.handOver || this.actor === null) throw new PokerError("There's no hand in progress.");
        const seat = this.actor;
        if (seat.uid !== uid) throw new PokerError("It isn't your turn.");
        const opts = this.options(uid);
        if (action === 'allin') [action, amount] = opts.maxTo > this.currentBet ? ['raise', opts.maxTo] : ['call', 0];
        if (action === 'fold') { seat.folded = true; this.lastAction = 'folds'; }
        else if (action === 'check') {
            if (!opts.canCheck) throw new PokerError(`You can't check; it's ${n(opts.toCall)} to call.`);
            this.lastAction = 'checks';
        }
        else if (action === 'call') {
            if (opts.canCheck) throw new PokerError("There's nothing to call. Check instead.");
            const paid = this.pay(seat, opts.toCall);
            this.lastAction = `calls ${n(paid)}` + (seat.stack === 0 ? ' and is all-in' : '');
        }
        else if (action === 'raise') {
            if (!opts.canRaise) throw new PokerError("You can't raise here; you can only call or fold.");
            if (amount > opts.maxTo) throw new PokerError(`You only have enough to make it ${n(opts.maxTo)}.`);
            if (amount < opts.minTo) throw new PokerError(`The minimum is to make it ${n(opts.minTo)}.`);
            const step = amount - this.currentBet;
            if (step >= this.minRaise) { // a full raise reopens the betting
                this.minRaise = step;
                for (const other of this.seats) if (other !== seat) other.acted = false;
            }
            const verb = this.currentBet ? 'raises to' : 'bets';
            this.pay(seat, amount - seat.bet);
            this.currentBet = amount;
            this.lastAction = `${verb} ${n(amount)}` + (seat.stack === 0 ? ' and is all-in' : '');
        }
        else throw new PokerError('Unknown action.');
        seat.acted = true;
        this.moveOn();
    }
    /** Stands up from the table. Returns the chips the player takes away. */
    leave(uid) {
        const seat = this.seat(uid);
        if (seat.out) return 0;
        if (!this.handOver && seat.live && seat.stack === 0) throw new PokerError("You're all-in. Wait for this hand to finish, then leave.");
        const myTurn = !this.handOver && this.actor === seat;
        seat.out = true;
        if (seat.live && !this.handOver) {
            if (myTurn) this.act(uid, 'fold');
            else { seat.folded = true; this.moveOn(true); }
        }
        const chips = seat.stack;
        seat.stack = 0;
        return chips;
    }
    moveOn(keepTurn = false) {
        const live = this.seats.filter((s) => s.live);
        if (live.length === 1) {
            this.refundUncalled();
            const amount = this.pot;
            live[0].stack += amount;
            this.results = [{ amount, winners: [live[0].uid], hand: null }];
            this.end();
            return;
        }
        if (keepTurn && this.actor !== null && this.needsAction(this.actor)) return;
        const next = this.after(this.toAct, (s) => this.needsAction(s));
        if (next !== null) { this.toAct = next; return; }
        this.nextStreet();
    }
    nextStreet() {
        for (;;) {
            for (const seat of this.seats) { seat.bet = 0; seat.acted = false; }
            this.currentBet = 0; this.minRaise = this.bb;
            if (this.street === 'river') { this.doShowdown(); return; }
            this.street = STREETS[STREETS.indexOf(this.street) + 1];
            for (let i = 0; i < (this.street === 'flop' ? 3 : 1); i++) this.board.push(this.deck.pop());
            const next = this.after(this.button, (s) => this.needsAction(s));
            if (next !== null) { this.toAct = next; return; } // otherwise everyone is all-in: run the board out
        }
    }
    refundUncalled() {
        const dealt = this.seats.filter((s) => s.dealt).sort((a, b) => b.total - a.total);
        if (dealt.length > 1 && dealt[0].total > dealt[1].total) {
            const extra = dealt[0].total - dealt[1].total;
            dealt[0].total -= extra;
            dealt[0].stack += extra;
        }
    }
    doShowdown() {
        this.refundUncalled();
        this.showdown = true;
        const dealt = this.seats.filter((s) => s.dealt);
        const strength = new Map(dealt.filter((s) => s.live).map((s) => [s.uid, bestHand(s.cards.concat(this.board))]));
        const levels = [...new Set(dealt.filter((s) => s.live).map((s) => s.total))].sort((a, b) => a - b);
        const pots = []; // [amount, eligible seats]
        let previous = 0;
        for (const level of levels) {
            const amount = dealt.reduce((t, s) => t + Math.min(s.total, level) - Math.min(s.total, previous), 0);
            const eligible = dealt.filter((s) => s.live && s.total >= level);
            if (amount) {
                const last = pots[pots.length - 1];
                if (last && last[1].length === eligible.length && last[1].every((s, i) => s === eligible[i])) last[0] += amount;
                else pots.push([amount, eligible]);
            }
            previous = level;
        }
        const stray = dealt.reduce((t, s) => t + Math.max(0, s.total - previous), 0); // folded chips above every live stack
        if (stray && pots.length) pots[pots.length - 1][0] += stray;
        const len = this.seats.length;
        const order = [];
        for (let k = 1; k <= len; k++) order.push(this.seats[(this.button + k) % len]);
        this.results = [];
        for (const [amount, eligible] of pots) {
            let top = null;
            for (const s of eligible) { const st = strength.get(s.uid).strength; if (!top || cmp(st, top) > 0) top = st; }
            const winners = order.filter((s) => eligible.includes(s) && cmp(strength.get(s.uid).strength, top) === 0);
            const share = Math.floor(amount / winners.length), odd = amount % winners.length;
            winners.forEach((seat, i) => { seat.stack += share + (i < odd ? 1 : 0); }); // odd chips go left of the button first
            this.results.push({ amount, winners: winners.map((s) => s.uid), hand: strength.get(winners[0].uid).name });
        }
        this.end();
    }
    end() {
        this.handOver = true; this.toAct = null;
        for (const seat of this.seats) { seat.bet = 0; if (seat.dealt) seat.total = 0; }
    }
}
