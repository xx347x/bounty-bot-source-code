/**
 * The arcade's shared machinery (ported from the heist "arcade" add-on): the one public game message,
 * turn clocks, stakes, records, challenges for two-player games and lobbies for table games.
 *
 * Games live in memory. Stakes are held in `arcade_escrow` while a game runs, so a restart pays every
 * stake back at start-up (refundStranded). Money is the economy wallet of the server the game is played
 * in (modules/economy/wallet.js); the 5% rake goes to that server's central bank (economy/world.js).
 *
 * Custom ids: `bounty:arc:g:<session>:<action>[:arg]` for games, `…:ch:<id>:<action>` for challenges and
 * `…:lb:<id>:<action>` for lobbies.
 */
import { randomBytes } from 'node:crypto';
import { ActionRowBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { sql } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { UsageError } from '../../core/errors.js';
import { logger } from '../../core/logger.js';
import { noteProfile } from '../../core/profiles.js';
import { ButtonStyle, button, card, whisper } from '../../core/v2card.js';
import { markEditing } from '../../core/v2.js';
import { db } from '../../db/index.js';
import { cash, coins, credit, debit, money, parseAmount } from '../economy/wallet.js';
import { bank } from '../economy/world.js';

export const NS = 'arc';
export const C = {
    MIN_BET: 10, MAX_BET: 1_000_000, RAKE: 0.05,
    CHALLENGE_SECONDS: 120, LOBBY_SECONDS: 300,
    TURN_SECONDS: { chess: 300, checkers: 180, connect4: 90, words: 240, holdem: 60, eights: 60, hearts: 60 },
    BOT_NAME: 'rival',
    // The least time bounty's move takes, so "bounty is thinking" is seen. How hard it thinks: engines/think.js.
    BOT_MIN_THINK_MS: 900,
    HOLDEM_MIN_BUYIN: 100, HOLDEM_FREE_CHIPS: 1_000, HOLDEM_BLIND_HANDS: 8, HOLDEM_NEXT_HAND_DELAY: 8,
    HEARTS_LIMIT: 50, HEARTS_TRICK_PAUSE: 2, HEARTS_ROUND_PAUSE: 6,
};
export const TITLES = { chess: 'Chess', checkers: 'Checkers', connect4: 'Connect Four', words: 'Word Tiles', holdem: "Texas Hold'em", eights: 'Crazy Eights', hearts: 'Hearts' };
export { money, coins, whisper, button, ButtonStyle, card };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const shuffled = (list) => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** { id, name, avatar, user } for whoever ran a command or pressed something (the avatar for the board's player panels). */
export const who = (source) => {
    const user = source.author ?? source.user;
    let avatar = null;
    try { avatar = user.displayAvatarURL?.({ extension: 'png', size: 64, forceStatic: true }) ?? null; } catch { /* none */ }
    return { id: user.id, name: source.member?.displayName ?? user.globalName ?? user.username, avatar, user };
};
export const isBot = (uid) => String(uid).startsWith('-');
export const scopeOf = (interaction) => interaction.guildId ?? `dm-${interaction.user.id}`;

/** Every running game, and the game each person is in (one at a time). */
export const sessions = new Map();
export const active = new Map();
const pending = new Map(); // challenges and lobbies waiting to start

/* ------------------------------------------------------------------ money and records */
export const take = async (scope, uid, amount) => amount <= 0 || (await debit(scope, uid, amount, { gambled: amount })) !== null;
export const give = async (scope, uid, amount, stake = 0) => { if (amount > 0) await credit(scope, uid, amount, { earned: Math.max(amount - stake, 0) }); };
export const rake = async (scope, amount) => { if (amount > 0) await bank(scope, amount).catch(() => undefined); };
export async function hold(sessionId, scope, amounts) {
    // A database hiccup must not freeze a game; it only means a restart could not pay these back.
    try {
        if (!amounts.length && !hold.known.has(sessionId)) return;
        await db.execute(sql `delete from arcade_escrow where session_id = ${sessionId}`);
        for (const [uid, amount] of amounts) {
            if (amount > 0) await db.execute(sql `insert into arcade_escrow (session_id, scope_id, user_id, amount) values (${sessionId}, ${scope}, ${uid}, ${amount})
                on conflict (session_id, user_id) do update set amount = excluded.amount`);
        }
        if (amounts.length) hold.known.add(sessionId); else hold.known.delete(sessionId);
    }
    catch (err) { logger.warn({ err, sessionId }, 'arcade: could not record stakes in escrow'); }
}
hold.known = new Set();
/** One player's stake is settled (they cashed out or left): it must not be paid back again after a restart. */
export async function release(sessionId, uid) {
    await db.execute(sql `delete from arcade_escrow where session_id = ${sessionId} and user_id = ${uid}`).catch(() => undefined);
}
export async function record(scope, uid, game, result) {
    const column = { win: sql `wins`, loss: sql `losses`, draw: sql `draws` }[result];
    await db.execute(sql `insert into arcade_stats (scope_id, user_id, game, ${column}) values (${scope}, ${uid}, ${game}, 1)
        on conflict (scope_id, user_id, game) do update set ${column} = arcade_stats.${column} + 1`).catch((err) => logger.warn({ err }, 'arcade: could not record a result'));
}
/** Stakes a restart left in escrow go back to their owners. Called once at start-up. */
export async function refundStranded() {
    try {
        const { rows } = await db.execute(sql `delete from arcade_escrow returning scope_id, user_id, amount`);
        for (const r of rows) await credit(r.scope_id, r.user_id, Number(r.amount));
        if (rows.length) logger.info({ count: rows.length }, 'arcade: paid back stakes from games a restart ended');
    }
    catch (err) { logger.warn({ err }, 'arcade: could not pay back stranded stakes'); }
}
/** 0 when no stake was asked for. Throws a UsageError when it is not a stake they can cover. */
export async function readBet(scope, uid, raw, low = C.MIN_BET) {
    if (!raw) return 0;
    const balance = await cash(scope, uid);
    let amount = parseAmount(raw, balance);
    if (amount === null) throw new UsageError("I couldn't read that amount.", 'Try `500`, `2.5k`, `half` or `all`.');
    amount = Math.min(amount, C.MAX_BET);
    if (amount < low) throw new UsageError(`The minimum is ${money(low)}.`);
    if (amount > balance) throw new UsageError(`You only have ${money(balance)} on you.`);
    return amount;
}

/* ------------------------------------------------------------------ forms */
/** Opens a small form. Answers arrive as a modal submit on the same custom id; read them with answers(). */
export function ask(interaction, id, title, fields) {
    const modal = new ModalBuilder().setCustomId(id).setTitle(title.slice(0, 45));
    fields.forEach(([label, hint], i) => modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId(`f${i}`).setLabel(label.slice(0, 45)).setPlaceholder(hint.slice(0, 100)).setStyle(TextInputStyle.Short).setMaxLength(60).setRequired(true))));
    return interaction.showModal(modal);
}
export const answers = (interaction) => ['f0', 'f1', 'f2'].map((k) => { try { return interaction.fields.getTextInputValue(k) ?? ''; } catch { return ''; } });
/** A hidden message with the player's own cards or tiles and its controls. */
export const hidden = (payload) => ({ ...payload, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });

/* ------------------------------------------------------------------ a game in progress */
export class Session {
    key = 'game';
    title = 'Game';
    constructor({ scope, users, bet = 0 }) {
        this.scope = scope;
        this.users = new Map(users.map((u) => [u.id, u]));
        this.order = users.map((u) => u.id);
        this.bots = new Map();
        this.bet = bet;
        this.stakers = bet ? users.map((u) => u.id) : [];
        this.pot = bet * this.stakers.length;
        this.id = randomBytes(4).toString('hex');
        this.message = null;
        this.hook = null;
        this.over = false;
        this.ending = '';
        this.note = '';
        this.deadline = null;
        this.timer = null;
        this.queue = Promise.resolve();
        /** Easy controls: Left / Right and numbered buttons instead of menus and typing (any player can switch). */
        this.easy = false;
        sessions.set(this.id, this);
        for (const u of users) active.set(u.id, this);
    }
    name(uid) { return this.users.get(uid)?.name ?? this.bots.get(uid) ?? C.BOT_NAME; }
    mention(uid) { return this.users.has(uid) ? `<@${uid}>` : `**${this.name(uid)}**`; }
    names() { return new Map([...[...this.users.keys()].map((u) => [u, this.name(u)]), ...this.bots]); }
    clock() { return this.deadline ? `<t:${Math.floor(this.deadline / 1000)}:R>` : 'soon'; }
    id_(action, ...args) { return cid.build(NS, 'g', this.id, action, ...args); }
    btn(action, label, opts = {}, ...args) { return button(this.id_(action, ...args), label, opts); }
    easyButton() { return this.btn('easy', this.easy ? 'Full controls' : 'Easy controls'); }
    /** Switches the controls for everyone at the table. Answers the press; false when it was not that button. */
    async toggleEasy(interaction) {
        if (!(await this.check(interaction))) return true;
        await this.locked(async () => {
            this.easy = !this.easy;
            this.onEasy?.();
            this.note = `${this.name(interaction.user.id)} switched to ${this.easy ? 'easy' : 'full'} controls.`;
            await this.show(interaction);
        });
        return true;
    }
    /** Runs one change at a time, in order, like a lock. */
    locked(fn) {
        const next = this.queue.then(fn, fn);
        this.queue = next.catch(() => undefined);
        return next;
    }
    /* what each game supplies */
    headline() { return ''; }
    async picture() { return null; }
    rows() { return []; }
    footer() { return this.pot ? `Pot ${coins(this.pot)}, the winner takes it less ${Math.round(C.RAKE * 100)}%` : ''; }
    async expire() { /* the player to move ran out of time; called inside the lock */ }
    async handle(_interaction, _action, _args) { /* a button, menu or form on this game */ }
    /* the public message */
    async payload() {
        const png = await this.picture();
        let body = this.headline();
        if (this.over && this.ending) body += `\n\n**${this.ending}**`;
        // What the result did to their ratings (two-player games, ./elo.js).
        if (this.over && this.after) body += `\n${this.after}`;
        return card({ title: this.title, body, image: png, imageName: `${this.key}.png`, imageAlt: `${this.title} board`, rows: this.over ? [] : this.rows(), footer: this.footer() });
    }
    /**
     * Redraws the public message. `target` is the press on that message (answered with an update), the
     * command that starts the game (a new message), or nothing (the message is edited).
     */
    async show(target = null) {
        const body = await this.payload();
        if (target && typeof target.send === 'function' && target.author) {
            this.message = await target.send(body);
            return;
        }
        if (target && !target.replied && !target.deferred && typeof target.update === 'function') {
            await target.update(body);
            if (target.message) this.message = target.message;
            // That press can redraw this same message for the next 15 minutes, whatever bounty's permissions there.
            this.hook = { interaction: target, at: Date.now() };
            return;
        }
        await this.edit(body);
    }
    /**
     * Redraws the public message with nobody pressing anything (bounty's move, a turn running out, a hand
     * dealt). First through the last press on the message (its token edits that message and needs no
     * channel permissions), then as bounty itself.
     */
    async edit(body) {
        const hook = this.hook;
        if (hook && Date.now() - hook.at < 14 * 60_000) {
            try { return await hook.interaction.editReply(markEditing(body, this.message)); }
            catch (err) { logger.warn({ err: err?.message, code: err?.code, game: this.key }, 'arcade: could not redraw a game through the last press'); }
        }
        if (this.message) {
            try { return await this.message.edit(body); }
            catch (err) { logger.warn({ err: err?.message, code: err?.code, game: this.key }, 'arcade: could not redraw a game'); }
        }
        return null;
    }
    /* the turn clock */
    arm(seconds = C.TURN_SECONDS[this.key] ?? 120) {
        this.disarm();
        this.deadline = Date.now() + seconds * 1000;
        this.timer = setTimeout(() => {
            void this.locked(async () => {
                if (this.over) return;
                this.timer = null;
                await this.expire();
                await this.show();
            }).catch((err) => logger.warn({ err, game: this.key }, 'arcade: turn timer failed'));
        }, seconds * 1000);
        this.timer.unref?.();
    }
    disarm() {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        this.deadline = null;
    }
    /* ending */
    dropPlayer(uid) { if (active.get(uid) === this) active.delete(uid); }
    /** Ends the game: pays the pot, records the results, frees the players. */
    async finish(winners, text, { draw = false } = {}) {
        if (this.over) return;
        this.over = true;
        this.ending = text;
        this.disarm();
        const paid = winners.filter((u) => this.users.has(u));
        if (this.pot) {
            if (draw || !paid.length) {
                for (const uid of this.stakers) await give(this.scope, uid, this.bet, this.bet);
                this.ending += ' Stakes returned.';
            }
            else {
                const share = Math.floor((this.pot - Math.floor(this.pot * C.RAKE)) / paid.length);
                for (const uid of paid) await give(this.scope, uid, share, this.bet);
                await rake(this.scope, this.pot - share * paid.length);
                this.ending += ` ${paid.length > 1 ? 'Each winner takes' : 'Winnings:'} ${coins(share)}.`;
            }
        }
        for (const uid of this.users.keys()) await record(this.scope, uid, this.key, draw ? 'draw' : winners.includes(uid) ? 'win' : 'loss');
        // Who they are on the bounty-wide boards (core/profiles.js).
        for (const u of this.users.values()) if (u.user) void noteProfile(u.user);
        await hold(this.id, this.scope, []).catch(() => undefined);
        for (const uid of this.users.keys()) this.dropPlayer(uid);
        sessions.delete(this.id);
    }
    /** The usual checks for a press. Answers and returns false when it should go no further. */
    async check(interaction, turnOf = null) {
        if (this.over) { await whisper(interaction, 'This game is over.'); return false; }
        if (!this.order.includes(interaction.user.id)) { await whisper(interaction, "You aren't playing in this game."); return false; }
        if (turnOf !== null && interaction.user.id !== turnOf) { await whisper(interaction, "It isn't your turn."); return false; }
        return true;
    }
}

/* ------------------------------------------------------------------ challenges (two players) */
/**
 * Posts a challenge and starts the game when it is accepted. `start(target, users, bet)` begins a
 * two-player game and `solo(target, user)` a game against bounty; `target` is the press that started it.
 */
export async function challenge(ctx, { title, opponent, betRaw, start, solo }) {
    const me = who(ctx);
    if (active.has(me.id)) throw new UsageError("You're already in a game.", 'Finish it, or leave it with `/games forfeit`.');
    if (opponent && opponent.id === ctx.client.user.id) return solo(ctx, me);
    if (opponent && (opponent.bot || opponent.id === me.id)) throw new UsageError('Pick someone else to play, or leave it empty for an open challenge.');
    const bet = await readBet(ctx.scopeId, me.id, betRaw);
    const id = randomBytes(4).toString('hex');
    const ch = { kind: 'ch', id, title, scope: ctx.scopeId, me, opponent: opponent ? { id: opponent.id, name: opponent.globalName ?? opponent.username } : null, bet, start, solo, message: null, timer: null };
    pending.set(id, ch);
    const whoText = ch.opponent ? `<@${ch.opponent.id}>` : 'anyone who wants a game';
    const body = `<@${me.id}> challenges ${whoText}.${bet ? `\nStake: ${money(bet)} each, the winner takes the pot.` : ''}`;
    const payload = card({
        title, body, footer: `Expires in ${C.CHALLENGE_SECONDS / 60} minutes`,
        rows: [[button(cid.build(NS, 'ch', id, 'yes'), 'Accept', { style: ButtonStyle.Success }), button(cid.build(NS, 'ch', id, 'no'), 'Decline', { style: ButtonStyle.Danger }),
            ...(solo ? [button(cid.build(NS, 'ch', id, 'bot'), `Play ${C.BOT_NAME} instead`)] : [])]],
    });
    payload.allowedMentions = { users: ch.opponent ? [ch.opponent.id] : [] };
    ch.message = await ctx.send(payload);
    ch.timer = setTimeout(() => {
        if (!pending.delete(id)) return;
        void ch.message?.edit?.(card({ title, body: 'Nobody answered the challenge.' })).catch(() => undefined);
    }, C.CHALLENGE_SECONDS * 1000);
    ch.timer.unref?.();
}
async function onChallenge(interaction, id, action) {
    const ch = pending.get(id);
    if (!ch || ch.kind !== 'ch') return whisper(interaction, 'This challenge has already been answered or has run out.');
    const uid = interaction.user.id;
    const close = () => { pending.delete(id); clearTimeout(ch.timer); };
    if (action === 'no') {
        if (uid !== ch.me.id && uid !== ch.opponent?.id) return whisper(interaction, "This isn't your challenge.");
        close();
        return interaction.update(card({ title: ch.title, body: uid === ch.me.id ? 'Challenge withdrawn.' : `${who(interaction).name} declined.` }));
    }
    if (action === 'bot') {
        if (uid !== ch.me.id) return whisper(interaction, 'Only the challenger can do that.');
        if (active.has(uid)) return whisper(interaction, "You're already in a game.");
        close();
        return ch.solo(interaction, who(interaction));
    }
    if (uid === ch.me.id) return whisper(interaction, "You can't accept your own challenge.");
    if (ch.opponent && uid !== ch.opponent.id) return whisper(interaction, `This challenge is for ${ch.opponent.name}.`);
    if (active.has(uid) || active.has(ch.me.id)) return whisper(interaction, 'One of you is already in another game.');
    if (ch.bet) {
        if (!(await take(ch.scope, ch.me.id, ch.bet))) {
            close();
            return interaction.update(card({ title: ch.title, body: `${ch.me.name} can no longer cover the stake. Challenge cancelled.` }));
        }
        if (!(await take(ch.scope, uid, ch.bet))) {
            await give(ch.scope, ch.me.id, ch.bet, ch.bet);
            return whisper(interaction, `You need ${money(ch.bet)} on you to accept.`);
        }
    }
    close();
    return ch.start(interaction, [ch.me, who(interaction)], ch.bet);
}

/* ------------------------------------------------------------------ lobbies (table games) */
export async function lobby(ctx, { title, blurb, betRaw, seats, start, stakeWord = 'Stake', low = C.MIN_BET }) {
    const host = who(ctx);
    if (active.has(host.id)) throw new UsageError("You're already in a game.", 'Finish it, or leave it with `/games forfeit`.');
    const bet = await readBet(ctx.scopeId, host.id, betRaw, low);
    const id = randomBytes(4).toString('hex');
    const lb = { kind: 'lb', id, title, blurb, scope: ctx.scopeId, host, players: [host], bet, seats, start, stakeWord, message: null, timer: null, started: false };
    pending.set(id, lb);
    lb.message = await ctx.send(lobbyCard(lb));
    lb.timer = setTimeout(() => {
        if (!pending.delete(id)) return;
        void lb.message?.edit?.(card({ title, body: 'The table closed because the game never started.' })).catch(() => undefined);
    }, C.LOBBY_SECONDS * 1000);
    lb.timer.unref?.();
}
function lobbyCard(lb) {
    const list = lb.players.map((p, n) => `${n + 1}. <@${p.id}>${p.id === lb.host.id ? ' (host)' : ''}`).join('\n');
    const stake = lb.bet ? `\n${lb.stakeWord}: ${money(lb.bet)} each.` : '';
    const b = (action, label, opts) => button(cid.build(NS, 'lb', lb.id, action), label, opts);
    return card({
        title: lb.title,
        body: `${lb.blurb}${stake}\n\n**Players (${lb.players.length}/${lb.seats[1]})**\n${list}`,
        rows: [[b('join', 'Join', { style: ButtonStyle.Success, disabled: lb.players.length >= lb.seats[1] }), b('leave', 'Leave'), b('start', 'Start', { style: ButtonStyle.Primary }), b('cancel', 'Cancel', { style: ButtonStyle.Danger })]],
        footer: `The host starts the game. Needs ${lb.seats[0]} to ${lb.seats[1]} players.`,
    });
}
async function onLobby(interaction, id, action) {
    const lb = pending.get(id);
    if (!lb || lb.kind !== 'lb') return whisper(interaction, 'This table has closed.');
    const me = who(interaction);
    const close = () => { pending.delete(id); clearTimeout(lb.timer); };
    if (action === 'join') {
        if (lb.players.some((p) => p.id === me.id)) return whisper(interaction, "You're already in.");
        if (lb.players.length >= lb.seats[1]) return whisper(interaction, 'The table is full.');
        if (active.has(me.id)) return whisper(interaction, "You're already in another game.");
        if (lb.bet && (await cash(lb.scope, me.id)) < lb.bet) return whisper(interaction, `You need ${money(lb.bet)} on you to join.`);
        lb.players.push(me);
        return interaction.update(lobbyCard(lb));
    }
    if (action === 'leave') {
        if (me.id === lb.host.id) return whisper(interaction, "You're the host. Press Cancel to close the table.");
        if (!lb.players.some((p) => p.id === me.id)) return whisper(interaction, "You aren't at this table.");
        lb.players = lb.players.filter((p) => p.id !== me.id);
        return interaction.update(lobbyCard(lb));
    }
    if (action === 'cancel') {
        if (me.id !== lb.host.id) return whisper(interaction, 'Only the host can cancel.');
        close();
        return interaction.update(card({ title: lb.title, body: 'The host closed the table.' }));
    }
    if (me.id !== lb.host.id) return whisper(interaction, 'Only the host can start.');
    if (lb.started) return whisper(interaction, 'Already started.');
    lb.started = true;
    const seated = lb.players.filter((p) => !active.has(p.id));
    if (seated.length < lb.seats[0]) { lb.started = false; return whisper(interaction, `This needs at least ${lb.seats[0]} player${lb.seats[0] === 1 ? '' : 's'}.`); }
    const paying = [];
    for (const p of seated) if (await take(lb.scope, p.id, lb.bet)) paying.push(p);
    if (paying.length < lb.seats[0]) {
        for (const p of paying) await give(lb.scope, p.id, lb.bet, lb.bet);
        lb.started = false;
        return whisper(interaction, 'Not enough players could cover the stake.');
    }
    close();
    return lb.start(interaction, paying, lb.bet);
}

/* ------------------------------------------------------------------ buttons */
export function registerArcade(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [kind, id, action, ...args]) {
            if (kind === 'ch') return onChallenge(interaction, id, action);
            if (kind === 'lb') return onLobby(interaction, id, action);
            const s = sessions.get(id);
            if (!s) {
                if (interaction.isMessageComponent?.() && interaction.message?.flags?.has(MessageFlags.Ephemeral))
                    return interaction.update(card({ title: 'Your hand', body: 'This game is over.' })).catch(() => undefined);
                return whisper(interaction, 'This game is no longer running. Start a new one with `/games`.');
            }
            // Remember the public message, so the game can redraw it when nobody is pressing anything.
            if (interaction.message && !interaction.message.flags?.has(MessageFlags.Ephemeral)) s.message = interaction.message;
            try {
                return await s.handle(interaction, action, args);
            }
            catch (err) {
                if (err instanceof UsageError) return whisper(interaction, err.message);
                throw err;
            }
        },
    });
}
