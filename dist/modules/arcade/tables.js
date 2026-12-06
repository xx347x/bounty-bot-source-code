/**
 * Games for a table of players: word tiles, Texas hold'em, Crazy Eights and Hearts. Anything private
 * (tiles, hole cards, hands) is shown in a hidden message to the person who asked for it.
 */
import { SUIT_NAMES, bestHand, label } from './engines/cards.js';
import { Eights, EightsError } from './engines/eights.js';
import { Hearts, HeartsError, botPass, botPlay, sortHand } from './engines/hearts.js';
import { Holdem, PokerError } from './engines/holdem.js';
import { BLANK, SIZE as WORD_SIZE, Words, WordError, coord, parseCoord } from './engines/words.js';
import { eightsTable, handImage, heartsTable, holdemTable, wordsBoard, wordsRack } from './render.js';
import { MessageFlags } from 'discord.js';
import { ButtonStyle, C, Session, answers, ask, card, coins, give, hidden, hold, isBot, rake, record, release, sessions, shuffled, sleep, whisper } from './core.js';
import { menu } from '../../core/v2card.js';
import { parseAmount } from '../economy/wallet.js';

const cardValue = (c) => `${c[0]}${c[1]}`;
const cardFrom = (v) => [Number.parseInt(v, 10), v.slice(-1)];
const handCard = (title, body, png, rows = []) => hidden(card({ title, body, image: png, imageName: 'hand.png', imageAlt: 'Your cards', rows }));
const noteCard = (title, body) => ({ ...card({ title, body }), files: [], attachments: [] });
/** The same hidden message, redrawn: an edit keeps the flags it was sent with. */
const redraw = (payload) => ({ ...payload, flags: MessageFlags.IsComponentsV2 });

/* ------------------------------------------------------------------ word tiles */
export class WordsSession extends Session {
    key = 'words';
    title = 'Word Tiles';
    constructor(opts) {
        super(opts);
        this.order = shuffled(this.order);
        this.game = new Words(this.order);
        /** Easy controls: a word being slid into place with the arrow buttons, per player. */
        this.drafts = new Map();
    }
    async begin(target) {
        await hold(this.id, this.scope, this.stakers.map((u) => [u, this.bet]));
        this.arm();
        return this.show(target);
    }
    headline() {
        const lines = [];
        if (!this.over) lines.push(`${this.mention(this.game.current)} to play, ${this.clock()}`);
        if (this.note) lines.push(this.note);
        return lines.join('\n');
    }
    picture() { return wordsBoard(this.game, this.names()); }
    rows() {
        return [[this.btn('play', 'Play a word', { style: ButtonStyle.Primary }), this.btn('tiles', 'My tiles'), this.btn('swap', 'Swap tiles'),
            this.btn('pass', 'Pass'), this.btn('leave', 'Leave', { style: ButtonStyle.Danger })], [this.easyButton()]];
    }
    /** The best place a word fits right now, to start the easy placement from. */
    bestSpot(uid, word) {
        let best = null;
        for (const down of [false, true]) for (let r = 0; r < WORD_SIZE; r++) for (let c = 0; c < WORD_SIZE; c++) {
            try { const p = this.game.plan(uid, word, r, c, down); if (!best || p.score > best.score) best = { row: r, col: c, down, score: p.score }; }
            catch { /* doesn't fit there */ }
        }
        return best ?? { row: 7, col: Math.max(0, 7 - Math.floor(word.length / 2)), down: false };
    }
    async draftCard(uid) {
        const d = this.drafts.get(uid);
        let ok = false, info;
        try { const p = this.game.plan(uid, d.word, d.row, d.col, d.down); ok = true; info = `It fits: ${p.texts.join(', ')} for **${p.score}** points.`; }
        catch (err) { info = err instanceof WordError ? err.message : "It doesn't fit there."; }
        const png = await wordsBoard(this.game, this.names(), { ghost: { ...d, ok } });
        const len = d.word.length;
        const rows = [
            [this.btn('gl', '◀ Left', { disabled: d.col === 0 }), this.btn('gu', '▲ Up', { disabled: d.row === 0 }), this.btn('gd', '▼ Down', { disabled: d.row >= WORD_SIZE - (d.down ? len : 1) }), this.btn('gr', 'Right ▶', { disabled: d.col >= WORD_SIZE - (d.down ? 1 : len) })],
            [this.btn('gt', d.down ? 'Turn across' : 'Turn down'), this.btn('gp', 'Place word', { style: ButtonStyle.Success, disabled: !ok }), this.btn('gx', 'Cancel', { style: ButtonStyle.Danger })],
        ];
        return hidden(card({ title: `Placing ${d.word}`, body: `From **${coord(d.row, d.col)}**, ${d.down ? 'down' : 'across'}. ${info}\n-# The arrows move the word, Turn switches between across and down.`, image: png, imageName: 'board.png', imageAlt: 'The board with your word on it', rows }));
    }
    async draft(interaction, action) {
        const uid = interaction.user.id;
        const d = this.drafts.get(uid);
        if (!d) return interaction.update(noteCard('Word tiles', 'Press **Play a word** again.'));
        if (action === 'gx') { this.drafts.delete(uid); return interaction.update(noteCard('Word tiles', 'Cancelled.')); }
        if (action === 'gp') {
            return this.locked(async () => {
                if (!(await this.check(interaction, this.game.current))) return;
                let result;
                try { result = this.game.play(uid, d.word, d.row, d.col, d.down); }
                catch (err) { if (err instanceof WordError) return whisper(interaction, err.message); throw err; }
                this.drafts.delete(uid);
                this.note = `${this.name(uid)} played **${result.texts.join(', ')}** for **${result.score}**.`;
                await interaction.update(noteCard('Word tiles', `You played ${result.texts.join(', ')} for ${result.score} points.`));
                await this.after();
                return this.show();
            });
        }
        const len = d.word.length;
        if (action === 'gt') d.down = !d.down;
        if (action === 'gl') d.col--;
        if (action === 'gr') d.col++;
        if (action === 'gu') d.row--;
        if (action === 'gd') d.row++;
        d.row = Math.max(0, Math.min(WORD_SIZE - (d.down ? len : 1), d.row));
        d.col = Math.max(0, Math.min(WORD_SIZE - (d.down ? 1 : len), d.col));
        return interaction.update(redraw(await this.draftCard(uid)));
    }
    async handle(interaction, action) {
        if (action === 'easy') return this.toggleEasy(interaction);
        if (['gl', 'gr', 'gu', 'gd', 'gt', 'gp', 'gx'].includes(action)) return this.draft(interaction, action);
        if (action === 'wplay') {
            if (!(await this.check(interaction, this.game.current))) return;
            const word = answers(interaction)[0].trim().toUpperCase();
            if (!/^[A-Z]{2,15}$/.test(word)) return whisper(interaction, 'Type a word of 2 to 15 letters, A to Z only.');
            this.drafts.set(interaction.user.id, { word, ...this.bestSpot(interaction.user.id, word) });
            return interaction.reply(await this.draftCard(interaction.user.id));
        }
        if (action === 'play' && this.easy && !interaction.isModalSubmit?.()) {
            if (!(await this.check(interaction, this.game.current))) return;
            return ask(interaction, this.id_('wplay'), 'Play a word', [['Word (include letters already down)', 'HEIST']]);
        }
        if (action === 'tiles') {
            if (!(await this.check(interaction))) return;
            const rack = this.game.racks.get(interaction.user.id) ?? [];
            const blank = rack.includes(BLANK) ? ' The empty tile is a blank: it can stand for any letter and scores nothing.' : '';
            return interaction.reply(hidden(card({ title: 'Your tiles', body: `Only you can see these.${blank}`, image: await wordsRack(rack), imageName: 'tiles.png' })));
        }
        if ((action === 'play' || action === 'swap') && !interaction.isModalSubmit?.()) {
            if (!(await this.check(interaction, this.game.current))) return;
            return action === 'play'
                ? ask(interaction, this.id_('play'), 'Play a word', [['Word (include letters already down)', 'HEIST'], ["First letter's square and direction", 'H8 across']])
                : ask(interaction, this.id_('swap'), 'Swap tiles', [['Letters to swap (? for a blank)', 'QVV']]);
        }
        return this.locked(async () => {
            if (action === 'leave') { if (await this.check(interaction)) return this.quit(interaction.user.id, interaction); return; }
            if (!(await this.check(interaction, this.game.current))) return;
            const uid = interaction.user.id;
            try {
                if (action === 'play') {
                    const [word, where] = answers(interaction);
                    const parts = where.match(/[A-Za-z]+\d+|\d+[A-Za-z]+|[A-Za-z]+/g) ?? [];
                    const spot = parts[0] ? parseCoord(parts[0]) : null;
                    const way = (parts[1] ?? '')[0]?.toLowerCase() ?? '';
                    if (!spot || !'ahrdv'.includes(way) || !way) return whisper(interaction, 'Give the square of the first letter and a direction, like `H8 across` or `D4 down`.');
                    const { score, texts } = this.game.play(uid, word, spot[0], spot[1], 'dv'.includes(way));
                    this.note = `${this.name(uid)} played **${texts.join(', ')}** for **${score}**.`;
                }
                else if (action === 'swap') { this.game.swap(uid, answers(interaction)[0]); this.note = `${this.name(uid)} swapped tiles.`; }
                else if (action === 'pass') { this.game.passTurn(uid); this.note = `${this.name(uid)} passed.`; }
                else return;
            }
            catch (err) {
                if (err instanceof WordError) return whisper(interaction, err.message);
                throw err;
            }
            await this.after();
            return this.show(interaction);
        });
    }
    async quit(uid, target = null) {
        const name = this.name(uid);
        this.game.drop(uid);
        this.order = this.order.filter((u) => u !== uid);
        this.dropPlayer(uid);
        this.note = `${name} left the game.`;
        await this.after();
        return this.show(target);
    }
    async after() {
        if (this.game.over) await this.conclude();
        else this.arm();
    }
    async conclude() {
        const winners = this.game.winners();
        if (!winners.length) return this.finish([], 'Everyone left the game.');
        const top = this.game.scores.get(winners[0]);
        await this.finish(winners, `${winners.map((w) => this.name(w)).join(' and ')} ${winners.length > 1 ? 'win' : 'wins'} with ${top} points.`);
    }
    async expire() {
        const uid = this.game.current;
        this.game.passTurn(uid);
        this.note = `${this.name(uid)} ran out of time and passed.`;
        await this.after();
    }
}

/* ------------------------------------------------------------------ texas hold'em */
export class HoldemSession extends Session {
    key = 'holdem';
    title = "Texas Hold'em";
    constructor({ scope, users, buyin = 0 }) {
        super({ scope, users, bet: 0 }); // chips are cashed out per player, not as one pot
        this.order = shuffled(this.order);
        this.real = buyin > 0;
        this.buyin = this.real ? buyin : C.HOLDEM_FREE_CHIPS;
        this.game = new Holdem(this.order, this.buyin, Math.max(1, Math.floor(this.buyin / 100)), C.HOLDEM_BLIND_HANDS);
        this.nextTimer = null;
    }
    async begin(target) {
        this.game.startHand();
        await this.escrow();
        this.arm();
        return this.show(target);
    }
    async escrow() {
        if (this.real) await hold(this.id, this.scope, this.game.seats.filter((s) => !s.out).map((s) => [s.uid, s.stack + s.total]));
    }
    footer() {
        return `${this.real ? `Buy-in ${coins(this.buyin)}, chips are coins` : `Free table, ${coins(this.buyin)} play chips each`} · Leave any time and keep your chips`;
    }
    headline() {
        const g = this.game, lines = [];
        if (g.handOver) {
            for (const r of g.results) {
                lines.push(`${r.winners.map((u) => this.name(u)).join(' and ')} ${r.winners.length > 1 ? 'split' : 'wins'} **${coins(r.amount)}**${r.hand ? ` with ${r.hand}` : ''}`);
            }
            if (!this.over) lines.push(`Next hand ${this.clock()}`);
        }
        else if (g.actor) {
            const o = g.options(g.actor.uid);
            lines.push(`**${g.street[0].toUpperCase()}${g.street.slice(1)}**: ${this.mention(g.actor.uid)} to act (${o.canCheck ? 'can check' : `${coins(o.toCall)} to call`}), ${this.clock()}`);
        }
        if (this.note) lines.push(this.note);
        return lines.join('\n');
    }
    picture() {
        const g = this.game;
        return holdemTable(g, this.names(), g.showdown ? g.seats.filter((s) => s.live || (s.dealt && !s.folded)).map((s) => s.uid) : []);
    }
    rows() {
        const g = this.game;
        const top = [this.btn('cards', 'My cards', { style: ButtonStyle.Primary }), this.easyButton(), this.btn('leave', 'Leave table', { style: ButtonStyle.Danger })];
        if (g.handOver || !g.actor) return [top];
        const o = g.options(g.actor.uid);
        const row = [this.btn('act', 'Fold', {}, 'fold')];
        row.push(o.canCheck ? this.btn('act', 'Check', { style: ButtonStyle.Success }, 'check') : this.btn('act', `Call ${coins(o.toCall)}`, { style: ButtonStyle.Success }, 'call'));
        if (o.canRaise) {
            if (!this.easy) row.push(this.btn('raise', g.currentBet ? 'Raise' : 'Bet'));
            row.push(this.btn('act', `All-in ${coins(o.maxTo)}`, {}, 'allin'));
        }
        if (!this.easy || !o.canRaise) return [top, row];
        // Easy controls: ready-made bet sizes instead of typing one.
        const pot = g.pot;
        const verb = g.currentBet ? 'Raise to' : 'Bet';
        const sizes = [];
        for (const [name, x] of [['Smallest', o.minTo], ['Half the pot', g.currentBet + Math.max(g.minRaise, Math.floor(pot / 2))], ['The pot', g.currentBet + Math.max(g.minRaise, pot)]]) {
            const to = Math.min(Math.max(x, o.minTo), o.maxTo);
            if (to < o.maxTo && !sizes.some((z) => z[1] === to)) sizes.push([name, to]);
        }
        return [top, row, sizes.map(([name, x]) => this.btn('rto', `${verb} ${coins(x)} (${name.toLowerCase()})`, {}, x))];
    }
    async handle(interaction, action, args) {
        const g = this.game;
        if (action === 'easy') return this.toggleEasy(interaction);
        if (action === 'cards') {
            if (!(await this.check(interaction))) return;
            const seat = g.seats.find((s) => s.uid === interaction.user.id);
            if (!seat?.cards.length) return whisper(interaction, 'You have no cards in this hand.');
            const caption = g.board.length >= 3 ? bestHand(seat.cards.concat(g.board)).name : 'Your hole cards';
            return interaction.reply(handCard('Your cards', 'Only you can see these.', await handImage(seat.cards, null, caption)));
        }
        if (action === 'raise' && !interaction.isModalSubmit?.()) {
            if (!(await this.check(interaction, g.actor?.uid ?? '0'))) return;
            const o = g.options(interaction.user.id);
            return ask(interaction, this.id_('raise'), g.currentBet ? 'Raise' : 'Bet', [['Make it (your total bet this round)', `${coins(o.minTo)} to ${coins(o.maxTo)}`]]);
        }
        return this.locked(async () => {
            if (action === 'leave') {
                if (!(await this.check(interaction))) return;
                try { return await this.quit(interaction.user.id, interaction); }
                catch (err) { if (err instanceof PokerError) return whisper(interaction, err.message); throw err; }
            }
            if (action === 'raise') {
                if (!g.actor || g.actor.uid !== interaction.user.id) return whisper(interaction, "It isn't your turn.");
                const amount = parseAmount(answers(interaction)[0], g.options(interaction.user.id).maxTo);
                if (amount === null) return whisper(interaction, 'Type a number, like `400` or `2k`.');
                return this.act(interaction, 'raise', amount);
            }
            if (action === 'act') return this.act(interaction, args[0], 0);
            if (action === 'rto') return this.act(interaction, 'raise', Number(args[0]));
        });
    }
    async act(interaction, action, amount) {
        const g = this.game;
        if (!(await this.check(interaction, g.actor?.uid ?? '0'))) return;
        try { g.act(interaction.user.id, action, amount); }
        catch (err) { if (err instanceof PokerError) return whisper(interaction, err.message); throw err; }
        this.note = `${this.name(interaction.user.id)} ${g.lastAction}.`;
        await this.after();
        return this.show(interaction);
    }
    async after() {
        if (this.game.handOver) await this.handDone();
        else this.arm();
    }
    async cashOut(uid, chips) {
        if (this.real) {
            await give(this.scope, uid, chips, this.buyin);
            await release(this.id, uid);
        }
        await record(this.scope, uid, this.key, chips > this.buyin ? 'win' : chips < this.buyin ? 'loss' : 'draw');
        this.order = this.order.filter((u) => u !== uid);
        this.dropPlayer(uid);
    }
    async handDone() {
        this.disarm();
        for (const seat of this.game.seats) {
            if (!seat.out && seat.stack === 0) { seat.out = true; await this.cashOut(seat.uid, 0); }
        }
        if (this.game.remaining().length < 2) return this.endTable();
        await this.escrow();
        this.deadline = Date.now() + C.HOLDEM_NEXT_HAND_DELAY * 1000;
        this.nextTimer = setTimeout(() => {
            void this.locked(async () => {
                if (this.over) return;
                this.nextTimer = null;
                if (!this.game.startHand()) await this.endTable();
                else { this.note = ''; await this.escrow(); this.arm(); }
                await this.show();
            }).catch(() => undefined);
        }, C.HOLDEM_NEXT_HAND_DELAY * 1000);
        this.nextTimer.unref?.();
    }
    async endTable() {
        if (this.nextTimer) clearTimeout(this.nextTimer);
        this.nextTimer = null;
        for (const seat of this.game.remaining()) {
            const chips = seat.stack;
            seat.stack = 0; seat.out = true;
            const name = this.name(seat.uid);
            await this.cashOut(seat.uid, chips);
            this.ending = `${name} is the last player standing with ${coins(chips)} chips.`;
        }
        this.over = true;
        this.ending ||= 'The table is closed.';
        this.disarm();
        await hold(this.id, this.scope, []).catch(() => undefined);
        for (const uid of this.users.keys()) this.dropPlayer(uid);
        sessions.delete(this.id);
    }
    async quit(uid, target = null) {
        const name = this.name(uid);
        const wasOver = this.game.handOver;
        const chips = this.game.leave(uid); // throws while the player is all-in
        await this.cashOut(uid, chips);
        this.note = `${name} left with ${coins(chips)} chips.`;
        if (!wasOver && this.game.handOver) await this.handDone();
        else if (this.game.handOver && this.game.remaining().length < 2) await this.endTable();
        else if (!this.game.handOver) this.arm();
        else await this.escrow();
        return this.show(target);
    }
    async expire() {
        const g = this.game;
        if (g.handOver || !g.actor) return;
        const uid = g.actor.uid;
        g.act(uid, g.options(uid).canCheck ? 'check' : 'fold');
        this.note = `${this.name(uid)} ran out of time and ${g.lastAction}.`;
        await this.after();
    }
}

/* ------------------------------------------------------------------ crazy eights */
export class EightsSession extends Session {
    key = 'eights';
    title = 'Crazy Eights';
    constructor(opts) {
        super(opts);
        this.order = shuffled(this.order);
        this.game = new Eights(this.order);
    }
    async begin(target) {
        await hold(this.id, this.scope, this.stakers.map((u) => [u, this.bet]));
        this.arm();
        return this.show(target);
    }
    headline() {
        const lines = [];
        if (!this.over) lines.push(`${this.mention(this.game.current)} to play, ${this.clock()}`);
        if (this.note) lines.push(this.note);
        lines.push('-# 8 is wild. 2: the next player draws two. Jack: skip. Ace: reverse.');
        return lines.join('\n');
    }
    picture() { return eightsTable(this.game, this.names()); }
    rows() { return [[this.btn('hand', 'My hand', { style: ButtonStyle.Primary }), this.easyButton(), this.btn('leave', 'Leave', { style: ButtonStyle.Danger })]]; }
    async private(uid) {
        const g = this.game;
        const cards = sortHand(g.hands.get(uid) ?? []);
        const mine = uid === g.current && g.winner === null && !this.over;
        const playable = mine ? g.playable(uid) : null;
        const rows = [];
        let text;
        let labels = null;
        if (mine && this.easy) {
            // Easy controls: the cards you can play are numbered; press the number.
            const order = cards.filter((c) => playable.some((p) => p[0] === c[0] && p[1] === c[1])).slice(0, 15);
            labels = cards.map((c) => { const n = order.findIndex((o) => o[0] === c[0] && o[1] === c[1]); return n >= 0 ? String(n + 1) : null; });
            const nums = order.map((c, n) => this.btn('ec', String(n + 1), { style: ButtonStyle.Primary }, cardValue(c)));
            for (let i = 0; i < nums.length; i += 5) rows.push(nums.slice(i, i + 5));
            rows.push([g.drawn ? this.btn('keep', 'Keep it and pass') : this.btn('draw', 'Draw a card', { style: ButtonStyle.Primary })]);
            text = playable.length ? 'Press the number on the card you want to play, or draw.' : 'Nothing fits. Draw a card.';
        }
        else if (mine) {
            if (playable.length) rows.push([menu(this.id_('card'), 'Play a card', playable.map((c) => ({ label: label(c), value: cardValue(c) })))]);
            rows.push([g.drawn ? this.btn('keep', 'Keep it and pass') : this.btn('draw', 'Draw a card', { style: ButtonStyle.Primary })]);
            text = playable.length ? 'Play a lifted card, or draw.' : 'Nothing fits. Draw a card.';
        }
        else text = "It isn't your turn yet. Press **My hand** again when it is.";
        return handCard('Your hand', text, await handImage(cards, playable, mine ? 'Your turn' : '', labels), rows);
    }
    async mine(interaction) {
        if (this.over || interaction.user.id !== this.game.current) {
            await interaction.update(noteCard('Your hand', "It isn't your turn any more."));
            return false;
        }
        return true;
    }
    async handle(interaction, action, args) {
        if (action === 'easy') return this.toggleEasy(interaction);
        if (action === 'hand') {
            if (!(await this.check(interaction))) return;
            return interaction.reply(await this.private(interaction.user.id));
        }
        return this.locked(async () => {
            if (action === 'leave') { if (await this.check(interaction)) return this.quit(interaction.user.id, interaction); return; }
            if (!(await this.mine(interaction))) return;
            const uid = interaction.user.id;
            if (action === 'card' || action === 'ec') {
                const c = cardFrom(action === 'ec' ? args[0] : interaction.values[0]);
                if (c[0] === 8) {
                    const row = ['s', 'h', 'd', 'c'].map((s) => this.btn('wild', SUIT_NAMES[s], {}, cardValue(c), s));
                    const png = await handImage(sortHand(this.game.hands.get(uid)), [c], 'Choose a suit for your eight');
                    return interaction.update(redraw(handCard('Your eight is wild', 'Which suit should the next player follow?', png, [row])));
                }
                return this.put(interaction, c, null);
            }
            if (action === 'wild') return this.put(interaction, cardFrom(args[0]), args[1]);
            if (action === 'draw') {
                let got;
                try { got = this.game.draw(uid); }
                catch (err) { if (err instanceof EightsError) return whisper(interaction, err.message); throw err; }
                this.note = `${this.name(uid)} ${this.game.log}.`;
                if (got && this.game.current === uid && this.game.drawn) {
                    await interaction.update(redraw(await this.private(uid))); // it fits: play it or keep it
                    return this.show();
                }
                await interaction.update(noteCard('Your hand', got ? `You drew the ${label(got)}. It doesn't fit, so your turn passes.` : 'No cards left to draw. Your turn passes.'));
                return this.after();
            }
            if (action === 'keep') {
                try { this.game.passTurn(uid); }
                catch (err) { if (err instanceof EightsError) return whisper(interaction, err.message); throw err; }
                this.note = `${this.name(uid)} ${this.game.log}.`;
                await interaction.update(noteCard('Your hand', 'You kept the card.'));
                return this.after();
            }
        });
    }
    async put(interaction, c, suit) {
        const uid = interaction.user.id;
        try { this.game.play(uid, c, suit); }
        catch (err) { if (err instanceof EightsError) return whisper(interaction, err.message); throw err; }
        this.note = `${this.name(uid)} ${this.game.log}.`;
        await interaction.update(noteCard('Your hand', `You played the ${label(c)}.`));
        return this.after();
    }
    async after(redraw = true) {
        if (this.game.winner !== null) await this.finish([this.game.winner], `${this.name(this.game.winner)} is out of cards and wins.`);
        else this.arm();
        if (redraw) await this.show();
    }
    async quit(uid, target = null) {
        const name = this.name(uid);
        this.game.drop(uid);
        this.order = this.order.filter((u) => u !== uid);
        this.dropPlayer(uid);
        this.note = `${name} left the game.`;
        await this.after(false);
        return this.show(target);
    }
    async expire() {
        const g = this.game, uid = g.current;
        if (g.drawn === null) g.draw(uid);
        if (g.current === uid && g.drawn !== null) g.passTurn(uid);
        this.note = `${this.name(uid)} ran out of time and drew a card.`;
        await this.after(false);
    }
}

/* ------------------------------------------------------------------ hearts */
export class HeartsSession extends Session {
    key = 'hearts';
    title = 'Hearts';
    constructor(opts) {
        super(opts);
        const ids = [...this.order];
        for (let n = 1; ids.length < 4; n++) { this.bots.set(`-${n}`, `${C.BOT_NAME} ${n}`); ids.push(`-${n}`); }
        this.order = shuffled(ids);
        this.game = new Hearts(this.order, C.HEARTS_LIMIT);
        /** Easy controls: the cards each person has ticked to pass. */
        this.picks = new Map();
    }
    humans() { return this.game.players.filter((p) => !isBot(p)); }
    async begin(target) {
        await hold(this.id, this.scope, this.stakers.map((u) => [u, this.bet]));
        return this.advance(target);
    }
    headline() {
        const g = this.game, lines = [];
        if (!this.over) {
            if (g.phase === 'pass') {
                const waiting = this.humans().filter((p) => !g.passes.has(p)).map((p) => this.mention(p)).join(', ');
                lines.push(`**Round ${g.round}**: pass three cards ${g.passDir}. Waiting for ${waiting}, ${this.clock()}`);
            }
            else if (g.phase === 'play') lines.push(`**Round ${g.round}**: ${this.mention(g.current)} to play, ${this.clock()}.${g.heartsBroken ? ' Hearts are broken.' : ''}`);
        }
        if (this.note) lines.push(this.note);
        lines.push(`-# Lowest score wins when someone reaches ${g.limit}. Each heart is 1, the queen of spades is 13.`);
        return lines.join('\n');
    }
    picture() { return heartsTable(this.game, this.names()); }
    rows() { return [[this.btn('hand', 'My hand', { style: ButtonStyle.Primary }), this.easyButton(), this.btn('leave', 'Leave', { style: ButtonStyle.Danger })]]; }
    async private(uid) {
        const g = this.game;
        const cards = g.hands.get(uid) ?? [];
        if (this.easy && g.phase === 'pass' && !g.passes.has(uid)) {
            // Easy controls: every card has a number; press three, then Pass.
            const picked = this.picks.get(uid) ?? new Set();
            const labels = cards.map((_, i) => String(i + 1));
            labels.selected = new Set(cards.map((c, i) => (picked.has(cardValue(c)) ? i : -1)).filter((i) => i >= 0));
            const nums = cards.map((c, i) => this.btn('hs', String(i + 1), { style: picked.has(cardValue(c)) ? ButtonStyle.Success : ButtonStyle.Secondary }, cardValue(c)));
            const rows = [];
            for (let i = 0; i < nums.length; i += 5) rows.push(nums.slice(i, i + 5));
            rows.push([this.btn('hpass', `Pass these ${picked.size} of 3`, { style: ButtonStyle.Primary, disabled: picked.size !== 3 })]);
            return handCard('Your hand', `Press the numbers of three cards to pass to **${this.name(g.passTarget(uid))}**, then **Pass**.`, await handImage(cards, null, 'Choose three cards to pass', labels), rows.slice(0, 5));
        }
        if (this.easy && g.phase === 'play' && uid === g.current && !this.over) {
            const legal = g.legal(uid);
            const order = cards.filter((c) => legal.some((l) => l[0] === c[0] && l[1] === c[1]));
            const labels = cards.map((c) => { const n = order.findIndex((o) => o[0] === c[0] && o[1] === c[1]); return n >= 0 ? String(n + 1) : null; });
            const nums = order.map((c, n) => this.btn('hc', String(n + 1), { style: ButtonStyle.Primary }, cardValue(c)));
            const rows = [];
            for (let i = 0; i < nums.length; i += 5) rows.push(nums.slice(i, i + 5));
            return handCard('Your turn', 'Press the number on the card you want to play.', await handImage(cards, legal, 'Your turn', labels), rows);
        }
        if (g.phase === 'pass' && !g.passes.has(uid)) {
            const m = menu(this.id_('pass'), `Choose three cards to pass ${g.passDir}`, cards.map((c) => ({ label: label(c), value: cardValue(c) })), { min: 3, max: 3 });
            return handCard('Your hand', `Pick three cards to pass to **${this.name(g.passTarget(uid))}**.`, await handImage(cards, null, 'Choose three cards to pass'), [[m]]);
        }
        if (g.phase === 'play' && uid === g.current && !this.over) {
            const legal = g.legal(uid);
            const m = menu(this.id_('play'), 'Play a card', legal.map((c) => ({ label: label(c), value: cardValue(c) })));
            return handCard('Your turn', 'The lifted cards are the ones you can play.', await handImage(cards, legal, 'Your turn'), [[m]]);
        }
        const text = g.phase === 'pass' ? 'Waiting for the others to pass.' : "It isn't your turn yet. Press **My hand** again when it is.";
        return handCard('Your hand', text, await handImage(cards, null, ''));
    }
    async handle(interaction, action, args) {
        if (action === 'easy') return this.toggleEasy(interaction);
        if (action === 'hand') {
            if (!(await this.check(interaction))) return;
            return interaction.reply(await this.private(interaction.user.id));
        }
        return this.locked(async () => {
            if (action === 'leave') { if (await this.check(interaction)) return this.quit(interaction.user.id, interaction); return; }
            const uid = interaction.user.id;
            const g = this.game;
            if (action === 'hs') { // tick or untick a card to pass
                if (this.over || g.phase !== 'pass' || g.passes.has(uid)) return interaction.update(noteCard('Your hand', 'Passing is over.'));
                const picked = this.picks.get(uid) ?? new Set();
                if (picked.has(args[0])) picked.delete(args[0]);
                else if (picked.size < 3) picked.add(args[0]);
                this.picks.set(uid, picked);
                return interaction.update(redraw(await this.private(uid)));
            }
            if (action === 'pass' || action === 'hpass') {
                const chosen = action === 'hpass' ? [...(this.picks.get(uid) ?? [])].map(cardFrom) : interaction.values.map(cardFrom);
                this.picks.delete(uid);
                try {
                    if (this.over || !g.players.includes(uid)) throw new HeartsError("You aren't in this game any more.");
                    g.choosePass(uid, chosen);
                }
                catch (err) { if (err instanceof HeartsError) return interaction.update(noteCard('Your hand', err.message)); throw err; }
                await interaction.update(noteCard('Cards passed', `You passed the ${chosen.map(label).join(', ')}.`));
                return this.advance();
            }
            if (action === 'play' || action === 'hc') {
                const c = cardFrom(action === 'hc' ? args[0] : interaction.values[0]);
                try {
                    if (this.over || !g.players.includes(uid)) throw new HeartsError("You aren't in this game any more.");
                    g.play(uid, c);
                }
                catch (err) { if (err instanceof HeartsError) return interaction.update(noteCard('Your hand', err.message)); throw err; }
                this.note = `${this.name(uid)} played the ${label(c)}.`;
                await interaction.update(noteCard('Your hand', `You played the ${label(c)}.`));
                return this.advance(null, !g.trick.length);
            }
        });
    }
    /** Lets the computer players act until a person is needed, pausing so tricks and round scores can be seen. */
    async advance(target = null, pause = false) {
        const g = this.game;
        let first = target;
        const flash = async (seconds) => { await this.show(first); first = null; await sleep(seconds * 1000); };
        if (pause && !this.over) { this.disarm(); await flash(C.HEARTS_TRICK_PAUSE); }
        while (!this.over) {
            if (g.phase === 'pass') {
                for (const bot of g.players.filter((p) => isBot(p) && !g.passes.has(p))) g.choosePass(bot, botPass(g, bot));
                if (g.phase === 'pass') break;
            }
            else if (g.phase === 'scored') {
                const moon = g.moon !== null ? ` ${this.name(g.moon)} shot the moon.` : '';
                this.note = `Round over: ${g.players.map((p) => `${this.name(p)} +${g.roundPoints.get(p)}`).join(', ')}.${moon}`;
                if (g.over) { await this.conclude(); break; }
                this.disarm();
                await flash(C.HEARTS_ROUND_PAUSE);
                g.startRound();
                this.note = '';
            }
            else if (!isBot(g.current)) break;
            else {
                const bot = g.current;
                const c = botPlay(g, bot);
                g.play(bot, c);
                this.note = `${this.name(bot)} played the ${label(c)}.`;
                if (!g.trick.length) { this.disarm(); await flash(C.HEARTS_TRICK_PAUSE); }
            }
        }
        if (!this.over) this.arm();
        return this.show(first);
    }
    async conclude() {
        const g = this.game;
        const winners = g.winners();
        const people = this.humans();
        let text = `${winners.map((w) => this.name(w)).join(' and ')} ${winners.length > 1 ? 'win' : 'wins'} with ${g.scores.get(winners[0])} points.`;
        const humanWinners = winners.filter((w) => !isBot(w));
        if (this.pot && !humanWinners.length && people.length) { // a computer player won: the best person takes the pot
            const best = Math.min(...people.map((p) => g.scores.get(p)));
            const payees = people.filter((p) => g.scores.get(p) === best);
            const share = Math.floor((this.pot - Math.floor(this.pot * C.RAKE)) / payees.length);
            for (const uid of payees) await give(this.scope, uid, share, this.bet);
            await rake(this.scope, this.pot - share * payees.length);
            text += ` Best of the players: ${payees.map((p) => this.name(p)).join(' and ')}, who ${payees.length > 1 ? 'each take' : 'takes'} ${coins(share)}.`;
            this.pot = 0;
        }
        await this.finish(humanWinners, text);
    }
    async quit(uid, target = null) {
        const name = this.name(uid);
        let n = 1;
        while (this.bots.has(`-${n}`)) n++;
        const standIn = `-${n}`;
        this.bots.set(standIn, `${C.BOT_NAME} ${n}`);
        this.game.replace(uid, standIn);
        this.order[this.order.indexOf(uid)] = standIn;
        this.dropPlayer(uid);
        this.note = `${name} left; ${this.bots.get(standIn)} took the seat.`;
        if (!this.humans().length) { await this.finish([], 'Everyone left the table.'); return this.show(target); }
        return this.advance(target);
    }
    async expire() {
        const g = this.game;
        if (g.phase === 'pass') {
            for (const uid of this.humans().filter((p) => !g.passes.has(p))) g.choosePass(uid, botPass(g, uid));
            this.note = 'Time ran out, so cards were passed automatically.';
            await this.advance();
        }
        else if (g.phase === 'play' && !isBot(g.current)) {
            const uid = g.current, c = botPlay(g, g.current);
            g.play(uid, c);
            this.note = `${this.name(uid)} ran out of time; the ${label(c)} was played for them.`;
            await this.advance(null, !g.trick.length);
        }
    }
}
