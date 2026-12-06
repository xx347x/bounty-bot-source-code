/**
 * Card games played with pictures: `/gamble blackjack <bet>` and `/gamble poker <bet>`.
 *
 * Blackjack: a real shuffled deck, dealer stands on 17, blackjack pays 3 to 2, Hit / Stand / Double.
 * Poker: heads-up Texas hold'em against bounty. You see your cards and the flop, then Call (see it out),
 * Raise (double the stake, then see it out) or Fold (get half your stake back). Best five of seven wins;
 * a tie splits.
 *
 * The stake leaves the wallet when the hand starts and the payout lands when it ends, so the money is
 * never counted twice. One hand per person per server at a time; an idle hand plays itself out after
 * two minutes (stand / call).
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { randomBytes } from 'node:crypto';
import { cid } from '../../core/client.js';
import { UsageError } from '../../core/errors.js';
import { logger } from '../../core/logger.js';
import { bestHand, bjTotal, compareHands, deck, isBlackjack, renderBlackjack, renderPoker } from '../../core/casino.js';
import { adjust, money, readBet, row } from './commands/games.js';
import { noteQuest } from './shared.js';

const NS = 'casino';
const IDLE_MS = 120_000;
const games = new Map();
const active = new Map(); // `${scope}:${user}` → game id
const coins = (n) => n.toLocaleString('en-GB');

function newGame(kind, scopeId, userId, bet) {
    const key = `${scopeId}:${userId}`;
    const existing = active.get(key);
    if (existing && games.has(existing))
        throw new UsageError('Finish the hand you are already playing first.');
    const g = { id: randomBytes(5).toString('hex'), kind, scopeId, userId, key, stake: bet, bet, deck: deck(), done: false, busy: false, message: null, timer: null, n: 0 };
    games.set(g.id, g);
    active.set(key, g.id);
    return g;
}
function finish(g) {
    g.done = true;
    clearTimeout(g.timer);
    games.delete(g.id);
    if (active.get(g.key) === g.id) active.delete(g.key);
}
function idle(g) {
    clearTimeout(g.timer);
    g.timer = setTimeout(() => {
        void (async () => {
            if (g.done || g.busy) return;
            g.busy = true;
            const payload = g.kind === 'bj' ? await bjStand(g) : await pkShowdown(g, false);
            await g.message?.edit(payload).catch(() => undefined);
        })().catch((err) => logger.warn({ err }, 'casino idle finish failed'));
    }, IDLE_MS);
    g.timer.unref?.();
}

/** The message: the table picture, a money line, and the buttons for this moment. */
function view(g, png, line, buttons) {
    const name = `${g.kind === 'bj' ? 'blackjack' : 'poker'}-${g.n++}.png`;
    const container = new ContainerBuilder()
        .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${name}`).setDescription(g.kind === 'bj' ? 'Blackjack table' : 'Poker table')))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(line));
    if (buttons.length)
        container.addActionRowComponents(new ActionRowBuilder().addComponents(buttons));
    return { components: [container], files: [new AttachmentBuilder(png, { name })], attachments: [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
const btn = (g, action, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(cid.build(NS, action, g.id)).setLabel(label).setStyle(style).setDisabled(disabled);
const again = (kind, bet) => new ButtonBuilder().setCustomId(cid.build(NS, 'again', kind, String(bet))).setLabel(`Play again (${coins(bet)})`).setStyle(ButtonStyle.Secondary);

/** Pays out, ends the game and returns the wallet after. `payout` is everything returned (stake included). */
async function settle(g, payout) {
    finish(g);
    const after = await adjust(g.scopeId, g.userId, { wallet: payout, earned: Math.max(payout - g.stake, 0) });
    // A win counts toward the daily challenge, like a win in any other game.
    if (payout > g.stake)
        void noteQuest(g.scopeId, g.userId, 'win').catch(() => undefined);
    return after.wallet;
}

/* ------------------------------------------------------------------ blackjack */

async function bjView(g, { reveal, result, tone, wallet }) {
    const d = bjTotal(g.dealer).total, y = bjTotal(g.you).total;
    const shownDealer = reveal ? d : bjTotal([g.dealer[0]]).total;
    const png = await renderBlackjack({ dealer: g.dealer, you: g.you, hideHole: !reveal, dealerTotal: shownDealer, youTotal: y, result, tone });
    if (g.done) {
        return view(g, png, `-# Bet ${coins(g.stake)} · Wallet ${coins(wallet)}`, [again('bj', g.bet)]);
    }
    const w = await row(g.scopeId, g.userId);
    const canDouble = g.you.length === 2 && w.wallet >= g.bet;
    return view(g, png, `-# Bet ${coins(g.stake)} · Wallet ${coins(w.wallet)}`, [
        btn(g, 'hit', 'Hit', ButtonStyle.Secondary), btn(g, 'stand', 'Stand'), btn(g, 'double', `Double (${coins(g.bet)})`, ButtonStyle.Secondary, !canDouble),
    ]);
}

async function bjStand(g) {
    while (bjTotal(g.dealer).total < 17) g.dealer.push(g.deck.pop());
    const d = bjTotal(g.dealer).total, y = bjTotal(g.you).total;
    let payout = 0, result, tone;
    if (y > 21) { result = `Bust. You lose ${coins(g.stake)}`; tone = 'lose'; }
    else if (d > 21 || y > d) { payout = g.stake * 2; result = `${d > 21 ? 'Dealer busts. ' : ''}You win ${coins(g.stake)}`; tone = 'win'; }
    else if (y === d) { payout = g.stake; result = 'Push. Bet returned'; tone = 'push'; }
    else { result = `Dealer wins. You lose ${coins(g.stake)}`; tone = 'lose'; }
    const wallet = await settle(g, payout);
    return bjView(g, { reveal: true, result, tone, wallet });
}

export async function startBlackjack(scopeId, userId, bet) {
    const g = newGame('bj', scopeId, userId, bet);
    try {
        await adjust(scopeId, userId, { wallet: -bet, gambled: bet });
    } catch (err) { finish(g); throw err; }
    g.you = [g.deck.pop(), g.deck.pop()];
    g.dealer = [g.deck.pop(), g.deck.pop()];
    const youBJ = isBlackjack(g.you), dealerBJ = isBlackjack(g.dealer);
    if (youBJ || dealerBJ) {
        const payout = youBJ && dealerBJ ? bet : youBJ ? bet + Math.floor(bet * 1.5) : 0;
        const result = youBJ && dealerBJ ? 'Both blackjack. Push' : youBJ ? `Blackjack! You win ${coins(Math.floor(bet * 1.5))}` : `Dealer blackjack. You lose ${coins(bet)}`;
        const wallet = await settle(g, payout);
        return bjView(g, { reveal: true, result, tone: youBJ && !dealerBJ ? 'win' : dealerBJ && !youBJ ? 'lose' : 'push', wallet });
    }
    idle(g);
    return { g, payload: await bjView(g, { reveal: false, result: 'Hit, stand or double?', tone: 'play' }) };
}

async function bjAction(g, action) {
    if (action === 'double') {
        const w = await row(g.scopeId, g.userId);
        if (g.you.length !== 2 || w.wallet < g.bet) return null;
        await adjust(g.scopeId, g.userId, { wallet: -g.bet, gambled: g.bet });
        g.stake += g.bet;
        g.you.push(g.deck.pop());
        return bjStand(g);
    }
    if (action === 'hit') {
        g.you.push(g.deck.pop());
        const y = bjTotal(g.you).total;
        if (y > 21) {
            const wallet = await settle(g, 0);
            return bjView(g, { reveal: true, result: `Bust with ${y}. You lose ${coins(g.stake)}`, tone: 'lose', wallet });
        }
        if (y === 21) return bjStand(g);
        idle(g);
        return bjView(g, { reveal: false, result: `${y}. Hit or stand?`, tone: 'play' });
    }
    return bjStand(g);
}

/* ------------------------------------------------------------------ poker */

async function pkView(g, { shown, reveal, result, tone, wallet }) {
    const board = g.board;
    const youHand = bestHand([...g.you, ...board.slice(0, shown)]);
    const botHand = reveal ? bestHand([...g.bot, ...board]) : null;
    const png = await renderPoker({
        bot: g.bot, board, you: g.you, hideBot: !reveal, shown,
        labels: { you: youHand.name, bot: botHand?.name ?? '' },
        pills: { bot: [`in ${coins(g.stake)}`], board: [`pot ${coins(g.stake * 2)}`], you: [`in ${coins(g.stake)}`] },
        result, tone,
    });
    if (g.done)
        return view(g, png, `-# Stake ${coins(g.stake)} · Wallet ${coins(wallet)}`, [again('pk', g.bet)]);
    const w = await row(g.scopeId, g.userId);
    return view(g, png, `-# Stake ${coins(g.stake)} · Wallet ${coins(w.wallet)}`, [
        btn(g, 'call', 'Call', ButtonStyle.Secondary), btn(g, 'raise', `Raise (${coins(g.bet)})`, ButtonStyle.Secondary, w.wallet < g.bet), btn(g, 'fold', 'Fold', ButtonStyle.Danger),
    ]);
}

async function pkShowdown(g, raised) {
    if (raised) g.stake += g.bet;
    const you = bestHand([...g.you, ...g.board]);
    const bot = bestHand([...g.bot, ...g.board]);
    const c = compareHands(you, bot);
    const payout = c > 0 ? g.stake * 2 : c === 0 ? g.stake : 0;
    const result = c > 0 ? `You win ${coins(g.stake)}` : c === 0 ? 'Split pot. Stake returned' : `rival wins. You lose ${coins(g.stake)}`;
    const wallet = await settle(g, payout);
    return pkView(g, { shown: 5, reveal: true, result, tone: c > 0 ? 'win' : c === 0 ? 'push' : 'lose', wallet });
}

export async function startPoker(scopeId, userId, bet) {
    const g = newGame('pk', scopeId, userId, bet);
    try {
        await adjust(scopeId, userId, { wallet: -bet, gambled: bet });
    } catch (err) { finish(g); throw err; }
    g.you = [g.deck.pop(), g.deck.pop()];
    g.bot = [g.deck.pop(), g.deck.pop()];
    g.board = [g.deck.pop(), g.deck.pop(), g.deck.pop(), g.deck.pop(), g.deck.pop()];
    idle(g);
    return { g, payload: await pkView(g, { shown: 3, reveal: false, result: 'Call, raise or fold?', tone: 'play' }) };
}

async function pkAction(g, action) {
    if (action === 'fold') {
        const back = Math.floor(g.stake / 2);
        const wallet = await settle(g, back);
        return pkView(g, { shown: 3, reveal: true, result: `Folded. ${coins(back)} back`, tone: 'lose', wallet });
    }
    if (action === 'raise') {
        const w = await row(g.scopeId, g.userId);
        if (w.wallet < g.bet) return null;
        await adjust(g.scopeId, g.userId, { wallet: -g.bet, gambled: g.bet });
        return pkShowdown(g, true);
    }
    return pkShowdown(g, false);
}

/* ------------------------------------------------------------------ commands + buttons */

async function begin(ctx, kind) {
    const { bet } = await readBet(ctx);
    const started = kind === 'bj' ? await startBlackjack(ctx.scopeId, ctx.author.id, bet) : await startPoker(ctx.scopeId, ctx.author.id, bet);
    // A hand that ended on the deal (a blackjack) comes back as a plain payload.
    const payload = started.payload ?? started;
    const sent = await ctx.send(payload);
    if (started.g && sent) started.g.message = sent;
    return sent;
}

export const blackjackCommand = {
    name: 'blackjack', aliases: ['bj', '21'], module: 'Economy',
    description: 'Blackjack with real cards. Hit, stand or double. Pays 3 to 2',
    usage: 'blackjack <amount>',
    examples: ['blackjack 500', 'blackjack all'],
    execute: (ctx) => begin(ctx, 'bj'),
};
export const pokerCommand = {
    name: 'poker', aliases: ['holdem', 'pk'], module: 'Economy',
    description: "Heads-up Texas hold'em against rival. Call, raise or fold",
    usage: 'poker <amount>',
    examples: ['poker 250'],
    execute: (ctx) => begin(ctx, 'pk'),
};

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

export function registerCasino(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, id, arg]) {
            const scopeId = interaction.guildId ?? `dm-${interaction.user.id}`;
            if (action === 'again') {
                const bet = Number.parseInt(arg ?? '', 10);
                if (!Number.isFinite(bet) || bet < 1) return interaction.reply(ephemeral('That button is out of date.'));
                const w = await row(scopeId, interaction.user.id);
                if (w.wallet < bet) return interaction.reply(ephemeral(`You only have ${money(w.wallet)} on you.`));
                try {
                    const started = id === 'pk' ? await startPoker(scopeId, interaction.user.id, bet) : await startBlackjack(scopeId, interaction.user.id, bet);
                    const reply = await interaction.reply({ ...(started.payload ?? started), withResponse: true });
                    if (started.g) started.g.message = reply.resource?.message ?? null;
                    return undefined;
                } catch (err) {
                    if (err instanceof UsageError) return interaction.reply(ephemeral(err.message));
                    throw err;
                }
            }
            const g = games.get(id);
            if (!g) return interaction.reply(ephemeral('This hand is over. Start a new one.'));
            if (interaction.user.id !== g.userId) return interaction.reply(ephemeral('This is someone else\'s hand. Start your own with `/gamble blackjack` or `/gamble poker`.'));
            if (g.busy) return interaction.deferUpdate().catch(() => undefined);
            g.busy = true;
            try {
                g.message = interaction.message;
                const payload = g.kind === 'bj' ? await bjAction(g, action) : await pkAction(g, action);
                if (!payload) return interaction.reply(ephemeral('You don\'t have enough on you for that.'));
                return interaction.update(payload);
            } finally {
                g.busy = false;
            }
        },
    });
}
