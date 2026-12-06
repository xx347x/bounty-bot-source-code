/**
 * Black Tea: a word game for the whole channel, like Mudae's $blacktea.
 *
 * Someone opens a lobby (`games blacktea`, or `blacktea`) and others join with the button or a ☕ reaction until the
 * countdown ends. Then each player in turn is tagged with three letters (STR) and has a few seconds to type a real
 * word with those letters in that order (street, bring). A word can only be used once per match. Running out of time
 * costs a life; the last player with lives left wins. The letters get harder every couple of rounds and the timer a
 * little shorter, so a match always ends.
 *
 * Settings per match: lives, seconds per turn, lobby time, starting difficulty, and `strict` (no basic plurals or
 * -ing forms, the rule Mudae servers often use).
 *
 * Two word lists: `word-list` (MIT, about 274,000 English words) decides what counts, so long or rare words are fine;
 * the common levels of SCOWL (`wordlist-english`, levels 10-35, about 38,000 everyday words) pick the letters, so every
 * prompt has plenty of normal answers, and supply the example shown after a miss. Both load when a lobby opens (while
 * people are joining) and are dropped 15 minutes after the last game, so they cost nothing while nobody plays.
 *
 * One game per channel, shared with the chat races (../chat-games.js). Games live in memory: a restart ends them.
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { cid } from '../../core/client.js';
import { UsageError } from '../../core/errors.js';
import { emoji, reaction } from '../../core/emoji.js';
import { readCommandOptions } from '../../core/options.js';
import { addShortcuts } from '../../core/registry.js';
import { claimChannel } from './chat-games.js';

export const BT_NS = 'blacktea';
const JOIN_EMOJI = '☕';
const MAX_PLAYERS = 25;
const MAX_TURNS = 600;
/** channel id → the game there */
const games = new Map();

/* --------------------------------------------------------------- dictionary */
// Never handed out as the three letters.
const BLOCKED_PROMPTS = new Set(['nig', 'fag', 'fuc', 'cum', 'cun', 'jiz', 'sex', 'dik', 'cok', 'kkk', 'tit', 'ass', 'fck', 'pis', 'cok', 'jew', 'fap']);
// Never shown as the "one that worked" example after a miss (any word the players type still counts).
const NOT_AN_EXAMPLE = /nig|fag|fuck|cunt|shit|bitch|slut|whore|rape|cock|dick|puss|tits|porn|sex|cum|jizz|kike|spic|chink|retard|dyke|trann|nazi|penis|vagin|anal|anus|semen|orgasm|mastur|dildo|boob|twat|wank|piss|negro|suicid/;
// Under strict rules nearly every word with these is a plural or an -ing form.
const STRICT_SKIP = new Set(['ing', 'ngs', 'ies', 'ses']);
// How many everyday words contain the letters: easy has 200+, hard 20 to 60.
const TIERS = { easy: 200, medium: 60, hard: 20 };
const COMMON_LEVELS = [10, 20, 35];
const require = createRequire(import.meta.url);

let dict = null;
let loading = null;
let unloadTimer = null;

/** The words (a Set) and the three-letter prompts by difficulty. Loaded once, shared by every game. */
async function loadDictionary() {
    clearTimeout(unloadTimer);
    if (dict)
        return dict;
    loading ??= (async () => {
        const { default: file } = await import('word-list');
        const words = new Set((await readFile(file, 'utf8')).split('\n').filter((w) => /^[a-z]{2,}$/.test(w)));
        // Read rather than require()d, so the lists are not kept in require's cache after the game.
        const levels = await Promise.all(COMMON_LEVELS.map((n) => readFile(require.resolve(`wordlist-english/english-words-${n}.json`), 'utf8').then(JSON.parse)));
        const common = levels.flat().filter((w) => /^[a-z]{3,}$/.test(w));
        for (const w of common)
            words.add(w);
        const counts = new Map();
        for (const w of common) {
            const seen = new Set();
            for (let i = 0; i + 3 <= w.length; i++) {
                const t = w.slice(i, i + 3);
                if (seen.has(t))
                    continue;
                seen.add(t);
                counts.set(t, (counts.get(t) ?? 0) + 1);
            }
        }
        const tiers = { easy: [], medium: [], hard: [] };
        for (const [t, n] of counts) {
            if (BLOCKED_PROMPTS.has(t))
                continue;
            if (n >= TIERS.easy)
                tiers.easy.push(t);
            else if (n >= TIERS.medium)
                tiers.medium.push(t);
            else if (n >= TIERS.hard)
                tiers.hard.push(t);
        }
        dict = { words, common, tiers };
        return dict;
    })().finally(() => { loading = null; });
    return loading;
}
/** Lets the dictionary go once nobody has played for a while. */
function releaseSoon() {
    clearTimeout(unloadTimer);
    unloadTimer = setTimeout(() => {
        if (!games.size)
            dict = null;
    }, 15 * 60_000);
    unloadTimer.unref?.();
}

/** 'plural' or 'ing' when the word is just another word plus -s/-es/-ies or -ing (cats, boxes, ponies, singing). */
export function basicForm(word, has) {
    if (word.length > 5 && word.endsWith('ing')) {
        const stem = word.slice(0, -3);
        if (has(stem) || has(`${stem}e`) || (stem.length > 2 && stem.at(-1) === stem.at(-2) && has(stem.slice(0, -1))))
            return 'ing';
    }
    if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) {
        if (has(word.slice(0, -1)))
            return 'plural';
        if (word.endsWith('es') && has(word.slice(0, -2)))
            return 'plural';
        if (word.endsWith('ies') && has(`${word.slice(0, -3)}y`))
            return 'plural';
    }
    return null;
}

/** 'ok', or why the word doesn't count: 'letters' (no prompt in it), 'word' (not in the dictionary), 'used', 'form'. */
export function judge(game, word, prompt) {
    if (!word.includes(prompt))
        return 'letters';
    if (!game.dict.words.has(word))
        return 'word';
    if (game.used.has(word))
        return 'used';
    if (game.settings.strict && basicForm(word, (w) => game.dict.words.has(w)))
        return 'form';
    return 'ok';
}

/* ------------------------------------------------------------- the rules */
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const START_LEVEL = { easy: 0, normal: 0, hard: 2 };
/** Which pile the letters come from: harder every two rounds. `easy` never goes past medium. */
function tierFor(round, difficulty) {
    let level = START_LEVEL[difficulty] + Math.floor((round - 1) / 2);
    if (difficulty === 'easy')
        level = Math.min(level, 2);
    const r = Math.random();
    if (level <= 0)
        return 'easy';
    if (level === 1)
        return r < 0.5 ? 'easy' : 'medium';
    if (level === 2)
        return r < 0.8 ? 'medium' : 'easy';
    if (level === 3)
        return r < 0.5 ? 'medium' : 'hard';
    return r < 0.75 ? 'hard' : 'medium';
}
export function pickPrompt(game, round) {
    const pile = game.dict.tiers[tierFor(round, game.settings.difficulty)].filter((t) => !game.settings.strict || !STRICT_SKIP.has(t));
    for (let tries = 0; tries < 30; tries++) {
        const t = pick(pile);
        if (!game.prompts.has(t)) {
            game.prompts.add(t);
            return t;
        }
    }
    return pick(pile);
}
/** Half a second less every round, down to half the starting time (never under 4s). */
export const turnMs = (settings, round) => Math.max(Math.max(4, Math.ceil(settings.time / 2)) * 1000, settings.time * 1000 - (round - 1) * 500);

/** A fair word with those letters to show after a miss: unused, ordinary length, nothing rude. */
function exampleFor(game, prompt) {
    const found = [];
    for (const w of game.dict.common) {
        if (w.length < 4 || w.length > 10 || !w.includes(prompt) || game.used.has(w) || NOT_AN_EXAMPLE.test(w))
            continue;
        if (game.settings.strict && basicForm(w, (x) => game.dict.words.has(x)))
            continue;
        found.push(w);
    }
    return found.length ? pick(found) : null;
}

/* ----------------------------------------------------------------- cards */
const hearts = (n) => (n > 0 ? '❤️'.repeat(n) : '💀');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
function rulesLine(s) {
    return [
        `${plural(s.lives, 'life', 'lives')} each`,
        `${s.time}s a turn`,
        s.difficulty === 'normal' ? null : `${s.difficulty} letters`,
        s.strict ? 'no plurals or -ing forms' : null,
    ].filter(Boolean).join(' · ');
}
function buttons(game, kind) {
    const b = (action, label, style) => new ButtonBuilder().setCustomId(cid.build(BT_NS, action, game.channelId, game.id)).setLabel(label).setStyle(style);
    if (kind === 'lobby') {
        return [new ActionRowBuilder().addComponents(
            b('join', 'Join', ButtonStyle.Primary).setEmoji(JOIN_EMOJI),
            b('leave', 'Leave', ButtonStyle.Secondary),
            b('start', 'Start now', ButtonStyle.Success),
            b('stop', 'Cancel', ButtonStyle.Danger),
        )];
    }
    if (kind === 'playing')
        return [new ActionRowBuilder().addComponents(b('stop', 'Stop the game', ButtonStyle.Danger))];
    return [];
}
function lobbyCard(game) {
    const names = [...game.players.values()].map((p) => `<@${p.id}>`);
    return {
        embeds: [game.embed({
            title: `${emoji('coffee')} Black Tea`,
            description: [
                'When it is your turn you get three letters. Type a real word with them in that order before your time runs out (**STR** → street). A word only counts once per game. Run out of time and you lose a life: last one standing wins.',
                '',
                `**Players (${names.length}/${MAX_PLAYERS}):** ${names.join(' ') || 'nobody yet'}`,
                `-# ${rulesLine(game.settings)} · starts <t:${Math.floor(game.startsAt / 1000)}:R> · join with the button or react ${JOIN_EMOJI}`,
            ].join('\n'),
            timestamp: false,
        })],
        components: buttons(game, 'lobby'),
        allowedMentions: { parse: [] },
    };
}
function boardCard(game, ended = false) {
    const rows = game.order0.map((id) => game.players.get(id)).map((p) => (p.lives > 0
        ? `${hearts(p.lives)} **${p.name}** · ${plural(p.words, 'word')}`
        : `💀 ~~${p.name}~~ · ${plural(p.words, 'word')}`));
    return {
        embeds: [game.embed({
            title: `${emoji('coffee')} Black Tea · ${ended ? 'over' : `round ${game.round}`}`,
            description: [rows.join('\n'), `-# ${rulesLine(game.settings)}`].join('\n\n'),
            timestamp: false,
        })],
        components: ended ? [] : buttons(game, 'playing'),
        allowedMentions: { parse: [] },
    };
}
/** Edits the lobby/scoreboard message, at most once every 1.5s (people join in bursts). */
function refresh(game, card) {
    game.pendingCard = card;
    if (game.refreshTimer)
        return;
    game.refreshTimer = setTimeout(async () => {
        game.refreshTimer = null;
        const next = game.pendingCard;
        game.pendingCard = null;
        if (next && game.message)
            await game.message.edit(next()).catch(() => undefined);
    }, 1500);
}

/* ------------------------------------------------------------ the lobby */
function nameOf(member, user) {
    return member?.displayName ?? user?.globalName ?? user?.username ?? 'someone';
}
function addPlayer(game, user, member) {
    if (user.bot || game.players.has(user.id) || game.players.size >= MAX_PLAYERS)
        return false;
    game.players.set(user.id, { id: user.id, name: nameOf(member, user).replace(/[*_~`|]/g, ''), lives: game.settings.lives, words: 0 });
    refresh(game, () => lobbyCard(game));
    return true;
}
function removePlayer(game, id) {
    if (!game.players.delete(id))
        return false;
    refresh(game, () => lobbyCard(game));
    return true;
}
const canRun = (game, member, userId) => userId === game.hostId || Boolean(member?.permissions?.has?.(PermissionFlagsBits.ManageMessages));

/** The lobby and game buttons. */
export function registerBlackTea(client) {
    client.registerComponent({
        namespace: BT_NS,
        async execute(interaction, [action, channelId, gameId]) {
            if (!interaction.isButton())
                return;
            const game = games.get(channelId);
            const say = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => undefined);
            if (!game || String(game.id) !== gameId)
                return say('That game is over. Start a new one with `blacktea`.');
            if (action === 'join') {
                if (game.phase !== 'lobby')
                    return say('The game has already started. Join the next one!');
                if (game.players.has(interaction.user.id))
                    return say('You are already in.');
                if (game.players.size >= MAX_PLAYERS)
                    return say(`The game is full (${MAX_PLAYERS} players).`);
                addPlayer(game, interaction.user, interaction.member);
                return say(`You are in. Watch for your name: you get **${game.settings.time} seconds** a turn.`);
            }
            if (action === 'leave') {
                if (game.phase !== 'lobby')
                    return say('The game has already started.');
                if (!removePlayer(game, interaction.user.id))
                    return say('You were not in this one.');
                return say('You left the lobby.');
            }
            if (!canRun(game, interaction.member, interaction.user.id))
                return say('Only whoever started it (or someone with Manage Messages) can do that.');
            if (action === 'start') {
                if (game.phase !== 'lobby')
                    return say('It has already started.');
                await interaction.deferUpdate().catch(() => undefined);
                return game.begin?.('start');
            }
            if (action === 'stop') {
                await interaction.deferUpdate().catch(() => undefined);
                return stopGame(game, interaction.member, interaction.user);
            }
        },
    });
}

function stopGame(game, member, user) {
    if (game.stopped)
        return;
    game.stopped = { by: nameOf(member, user) };
    game.begin?.('stop');
    game.collector?.stop('stopped');
}

/* ------------------------------------------------------------- the game */
/** One turn. Resolves 'word', 'miss' or 'stopped'. */
function playTurn(game, channel, player) {
    const prompt = pickPrompt(game, game.round);
    const ms = turnMs(game.settings, game.round);
    return channel.send({
        content: `## ${prompt.toUpperCase()}\n<@${player.id}> · ${hearts(player.lives)} · **${Math.round(ms / 1000)}s**`,
        allowedMentions: { users: [player.id] },
    }).then(() => new Promise((resolve) => {
        const collector = channel.createMessageCollector({ filter: (m) => m.author.id === player.id, time: ms });
        game.collector = collector;
        collector.on('collect', (m) => {
            const word = m.content.trim().toLowerCase();
            // Chatting (several words, links, emoji) is left alone; one word is an answer.
            if (!/^[a-z]+$/.test(word))
                return;
            const verdict = judge(game, word, prompt);
            if (verdict === 'ok') {
                game.used.add(word);
                player.words++;
                if (!game.longest || word.length > game.longest.word.length)
                    game.longest = { word, by: player.name };
                collector.stop('word');
                m.react(reaction('check2')).catch(() => undefined);
                return;
            }
            m.react(verdict === 'used' ? '🔁' : verdict === 'form' ? '🚫' : reaction('cross2')).catch(() => undefined);
        });
        collector.on('end', (_c, why) => {
            game.collector = null;
            resolve({ result: why === 'word' ? 'word' : why === 'stopped' ? 'stopped' : 'miss', prompt });
        });
    }), () => ({ result: 'stopped', prompt }));
}

async function runGame(ctx, game) {
    const channel = ctx.channel;
    game.phase = 'playing';
    game.order0 = [...game.players.keys()].sort(() => Math.random() - 0.5);
    const order = [...game.order0];
    const solo = order.length === 1;
    game.round = 1;
    await game.message?.edit(boardCard(game)).catch(() => undefined);
    await channel.send({
        content: solo
            ? `**${game.players.get(order[0]).name}** is playing solo: see how long you last. First letters coming up…`
            : `**${order.length} players.** Turn order: ${order.map((id) => game.players.get(id).name).join(' → ')}. First letters coming up…`,
        allowedMentions: { parse: [] },
    });
    await new Promise((r) => setTimeout(r, 2500));
    let i = 0;
    let turns = 0;
    while (!game.stopped && order.length > (solo ? 0 : 1) && turns < MAX_TURNS) {
        if (i >= order.length) {
            i = 0;
            game.round++;
            refresh(game, () => boardCard(game));
        }
        const player = game.players.get(order[i]);
        const { result, prompt } = await playTurn(game, channel, player);
        turns++;
        if (result === 'stopped' || game.stopped)
            break;
        if (result === 'word') {
            i++;
            continue;
        }
        player.lives--;
        const example = exampleFor(game, prompt);
        const tip = example ? ` One that works: **${example}**.` : '';
        if (player.lives > 0) {
            await channel.send({ content: `${emoji('bomb')} Time's up, **${player.name}** loses a life (${hearts(player.lives)} left).${tip}`, allowedMentions: { parse: [] } }).catch(() => undefined);
            i++;
        }
        else {
            await channel.send({ content: `💀 **${player.name}** is out!${tip}`, allowedMentions: { parse: [] } }).catch(() => undefined);
            order.splice(i, 1);
        }
        refresh(game, () => boardCard(game));
    }
    await finish(ctx, game, order, solo, turns >= MAX_TURNS);
}

async function finish(ctx, game, order, solo, tooLong) {
    game.phase = 'done';
    clearTimeout(game.refreshTimer);
    game.refreshTimer = null;
    await game.message?.edit(boardCard(game, true)).catch(() => undefined);
    const all = [...game.players.values()];
    const total = all.reduce((n, p) => n + p.words, 0);
    const longest = game.longest ? ` · longest: **${game.longest.word}** (${game.longest.by})` : '';
    const stats = `${plural(total, 'word')} over ${plural(game.round, 'round')}${longest}`;
    if (game.stopped)
        return ctx.channel.send({ content: `${emoji('coffee')} Black Tea was stopped by **${game.stopped.by}**. ${stats}.`, allowedMentions: { parse: [] } }).catch(() => undefined);
    if (solo) {
        const p = all[0];
        return ctx.channel.send({ embeds: [game.embed({ title: `${emoji('coffee')} Black Tea · solo`, description: `**${p.name}** lasted **${plural(p.words, 'word')}** over ${plural(game.round, 'round')}${longest}.`, timestamp: false })], allowedMentions: { parse: [] } }).catch(() => undefined);
    }
    // Normally one player is left. If a match somehow runs on forever, the most lives (then words) wins.
    const winner = tooLong
        ? order.map((id) => game.players.get(id)).sort((a, b) => (b.lives - a.lives) || (b.words - a.words))[0]
        : game.players.get(order[0]);
    const standings = game.order0.map((id) => game.players.get(id)).sort((a, b) => (b === winner) - (a === winner) || (b.lives - a.lives) || (b.words - a.words))
        .map((p, n) => `${n + 1}. **${p.name}** · ${plural(p.words, 'word')}${p.lives > 0 ? ` · ${hearts(p.lives)}` : ''}`);
    return ctx.channel.send({
        content: winner ? `<@${winner.id}>` : undefined,
        embeds: [game.embed({
            title: `${emoji('trophy')} ${winner?.name ?? 'Nobody'} wins Black Tea!`,
            description: [`${stats}.`, '', standings.join('\n'), tooLong ? '\n-# That went on for a long time, so it ended on lives.' : ''].join('\n').trim(),
            timestamp: false,
        })],
        allowedMentions: { users: winner ? [winner.id] : [] },
    }).catch(() => undefined);
}

/* -------------------------------------------------------------- command */
const OPTIONS = [
    { name: 'lives', description: 'Lives each player starts with (1-5, default 2)', type: 'integer', min: 1, max: 5 },
    { name: 'time', description: 'Seconds per turn (5-30, default 10)', type: 'integer', min: 5, max: 30 },
    { name: 'wait', description: 'Seconds to join before it starts (10-120, default 30)', type: 'integer', min: 10, max: 120 },
    { name: 'difficulty', description: 'How hard the letters start (they get harder as you go)', type: 'string', choices: [{ name: 'Easy', value: 'easy' }, { name: 'Normal', value: 'normal' }, { name: 'Hard', value: 'hard' }] },
    { name: 'strict', description: 'No basic plurals or -ing forms (cats, singing)', type: 'boolean' },
];
const clamp = (n, lo, hi, d) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d);
let nextId = 1;

export const blacktea = {
    name: 'blacktea', aliases: ['bt', 'wordbomb'], module: 'Fun',
    description: 'Black Tea: type a word with the three letters before your time runs out. Last one standing wins',
    usage: 'games blacktea [easy|normal|hard] [--lives 1-5] [--time 5-30] [--wait 10-120] [--strict] · games blacktea stop',
    examples: ['blacktea', 'blacktea hard --lives 3', 'blacktea --time 8 --strict', 'blacktea stop'],
    slashOptions: OPTIONS,
    execute: async (ctx) => {
        if (!ctx.guild || !ctx.channel?.createMessageCollector)
            throw new UsageError('Play Black Tea in a server channel.');
        const first = (ctx.args?.[0] ?? '').toLowerCase();
        if (ctx.message && ['stop', 'end', 'cancel'].includes(first)) {
            const game = games.get(ctx.channel.id);
            if (!game)
                throw new UsageError('There is no Black Tea game in this channel.');
            if (!canRun(game, ctx.member, ctx.author.id))
                throw new UsageError('Only whoever started it (or someone with Manage Messages) can stop it.');
            stopGame(game, ctx.member, ctx.author);
            return;
        }
        const opts = await readCommandOptions(ctx, OPTIONS);
        const difficulty = ['easy', 'normal', 'hard'].includes(opts.difficulty) ? opts.difficulty
            : ['easy', 'normal', 'hard'].includes(first) ? first : 'normal';
        const settings = {
            lives: clamp(opts.lives, 1, 5, 2),
            time: clamp(opts.time, 5, 30, 10),
            wait: clamp(opts.wait, 10, 120, 30),
            difficulty,
            strict: Boolean(opts.strict),
        };
        const release = claimChannel(ctx);
        const game = {
            id: nextId++, channelId: ctx.channel.id, hostId: ctx.author.id, settings,
            phase: 'lobby', players: new Map(), used: new Set(), prompts: new Set(),
            startsAt: Date.now() + settings.wait * 1000, embed: (o) => ctx.embed(o),
            stopped: null, collector: null, message: null, round: 0, order0: [],
        };
        games.set(ctx.channel.id, game);
        let reactions = null;
        try {
            const dictionary = loadDictionary();
            addPlayer(game, ctx.author, ctx.member);
            clearTimeout(game.refreshTimer);
            game.refreshTimer = null;
            game.message = await ctx.send(lobbyCard(game));
            if (game.message?.react) {
                await game.message.react(JOIN_EMOJI).catch(() => undefined);
                reactions = game.message.createReactionCollector({ filter: (r, u) => r.emoji.name === JOIN_EMOJI && !u.bot, dispose: true, time: settings.wait * 1000 + 5000 });
                reactions.on('collect', (_r, user) => game.phase === 'lobby' && addPlayer(game, user, ctx.guild.members.cache.get(user.id)));
                reactions.on('remove', (_r, user) => game.phase === 'lobby' && user.id !== game.hostId && removePlayer(game, user.id));
            }
            const why = await new Promise((resolve) => {
                game.begin = resolve;
                setTimeout(() => resolve('time'), settings.wait * 1000);
            });
            game.begin = null;
            reactions?.stop();
            clearTimeout(game.refreshTimer);
            game.refreshTimer = null;
            if (why === 'stop' || game.stopped) {
                game.phase = 'done';
                await game.message?.edit({ embeds: [ctx.embed({ title: `${emoji('coffee')} Black Tea`, description: `Cancelled by **${game.stopped?.by ?? 'the host'}**.`, timestamp: false })], components: [] }).catch(() => undefined);
                return;
            }
            if (!game.players.size) {
                game.phase = 'done';
                await game.message?.edit({ embeds: [ctx.embed({ title: `${emoji('coffee')} Black Tea`, description: 'Nobody joined, so it did not start.', timestamp: false })], components: [] }).catch(() => undefined);
                return;
            }
            game.dict = await dictionary;
            await runGame(ctx, game);
        }
        finally {
            reactions?.stop();
            clearTimeout(game.refreshTimer);
            game.collector?.stop('stopped');
            games.delete(ctx.channel.id);
            release();
            releaseSoon();
        }
    },
};

addShortcuts({ blacktea: 'games blacktea', bt: 'games blacktea', wordbomb: 'games blacktea' });
