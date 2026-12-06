/**
 * Chat races: the first person to answer in the channel wins.
 *
 *   scramble   unscramble a word
 *   fasttype   type a sentence fastest (copy-pasting is caught)
 *   quickmath  solve a sum fastest
 *
 * One race per channel at a time (Black Tea, ./blacktea.js, shares the same lock). Lives under `games`, with prefix
 * shortcuts.
 */
import { UsageError } from '../../core/errors.js';
import { emoji, reaction } from '../../core/emoji.js';
import { addShortcuts } from '../../core/registry.js';

const running = new Set();
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const name = (m) => m.member?.displayName ?? m.author.globalName ?? m.author.username;

/** Waits for the first message that passes `check`. Resolves null on timeout. */
async function race(ctx, ms, check) {
    const collected = await ctx.channel.awaitMessages({ filter: (m) => !m.author.bot && check(m), max: 1, time: ms }).catch(() => null);
    return collected?.first() ?? null;
}
/** Claims the channel for one game (shared with Black Tea, ./blacktea.js). Returns the release. */
export function guard(ctx) {
    if (!ctx.channel?.awaitMessages)
        throw new UsageError('Play this in a server channel.');
    if (running.has(ctx.channel.id))
        throw new UsageError('A game is already running here. Finish that one first.');
    running.add(ctx.channel.id);
    return () => running.delete(ctx.channel.id);
}

/* ------------------------------------------------------------ scramble */
const WORDS = [
    'planet', 'guitar', 'bottle', 'window', 'dragon', 'rocket', 'jungle', 'pencil', 'castle', 'summer', 'winter', 'marble',
    'orange', 'banana', 'cookie', 'pirate', 'wizard', 'garden', 'bridge', 'candle', 'forest', 'island', 'mirror', 'violin',
    'coffee', 'pepper', 'turtle', 'rabbit', 'monkey', 'donkey', 'falcon', 'parrot', 'tomato', 'potato', 'cheese', 'butter',
    'discord', 'server', 'bounty', 'emoji', 'sticker', 'channel', 'message', 'reaction', 'moderator', 'giveaway',
    'blanket', 'cabinet', 'diamond', 'elephant', 'fireworks', 'galaxy', 'harbour', 'iceberg', 'jacket', 'kingdom', 'lantern',
    'mountain', 'notebook', 'octopus', 'penguin', 'quarter', 'rainbow', 'sandwich', 'thunder', 'umbrella', 'volcano',
    'waterfall', 'keyboard', 'monitor', 'headphones', 'backpack', 'popcorn', 'pancake', 'lemonade', 'skeleton', 'vampire',
    'treasure', 'compass', 'anchor', 'meteor', 'comet', 'nebula', 'crystal', 'shadow', 'whisper', 'gravity', 'puzzle',
];
function shuffle(word) {
    for (let tries = 0; tries < 20; tries++) {
        const a = word.split('');
        for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
        if (a.join('') !== word)
            return a.join('');
    }
    return word.split('').reverse().join('');
}
const scramble = {
    name: 'scramble', aliases: ['unscramble', 'wordscramble'], module: 'Fun',
    description: 'Unscramble the word first to win',
    usage: 'games scramble',
    execute: async (ctx) => {
        const done = guard(ctx);
        try {
            const word = pick(WORDS);
            const mixed = shuffle(word);
            const started = Date.now();
            await ctx.send({
                title: `${emoji('puzzle')} Unscramble this`,
                description: `## \`${mixed.toUpperCase().split('').join(' ')}\`\n-# ${word.length} letters · starts with **${word[0].toUpperCase()}** · 30 seconds, first right answer wins`,
                timestamp: false,
            });
            const win = await race(ctx, 30_000, (m) => m.content.trim().toLowerCase() === word);
            if (!win)
                return ctx.channel.send({ content: `${emoji('clock')} Time's up! The word was **${word}**.`, allowedMentions: { parse: [] } });
            await win.react(reaction('check2')).catch(() => undefined);
            return ctx.channel.send({ content: `${emoji('trophy')} **${name(win)}** got it in **${((Date.now() - started) / 1000).toFixed(1)}s**. The word was **${word}**.`, allowedMentions: { parse: [] } });
        }
        finally {
            done();
        }
    },
};

/* ------------------------------------------------------------ fasttype */
const SENTENCES = [
    'the quick brown fox jumps over the lazy dog',
    'rival keeps this server safe while everyone sleeps',
    'a journey of a thousand miles begins with a single step',
    'never trust a bot that cannot spell its own name',
    'pack my box with five dozen liquor jugs',
    'the early bird catches the worm but the second mouse gets the cheese',
    'typing fast is fun until you hit the wrong key',
    'every server needs a moderator who never sleeps',
    'coffee first then the discord notifications',
    'she sells sea shells by the sea shore',
    'practice makes progress not perfection',
    'the moon was bright and the chat was quiet',
    'someone left their microphone on again',
    'the giveaway ends when the timer hits zero',
    'good vibes only in the general channel',
];
const ZWSP = '​';
const fasttype = {
    name: 'fasttype', aliases: ['typerace', 'typing', 'type'], module: 'Fun',
    description: 'Type the sentence fastest to win, with your WPM',
    usage: 'games fasttype',
    execute: async (ctx) => {
        const done = guard(ctx);
        try {
            const sentence = pick(SENTENCES);
            // Invisible spaces between letters: copy-pasting brings them along, typing does not.
            const shown = sentence.split('').join(ZWSP);
            const started = Date.now();
            await ctx.send({
                title: `${emoji('keyboard')} Type this, fast`,
                description: `> **${shown}**\n-# 45 seconds · first exact match wins · no copy-pasting`,
                timestamp: false,
            });
            const norm = (s) => s.toLowerCase().replace(/[^\S\n]+/g, ' ').trim();
            const win = await race(ctx, 45_000, (m) => {
                if (m.content.includes(ZWSP)) {
                    m.react(reaction('cross2')).catch(() => undefined);
                    return false;
                }
                return norm(m.content) === sentence;
            });
            if (!win)
                return ctx.channel.send({ content: `${emoji('clock')} Nobody finished in time.`, allowedMentions: { parse: [] } });
            const seconds = (Date.now() - started) / 1000;
            // Floor at half a second so a freak-fast answer never divides by zero.
            const wpm = Math.round((sentence.length / 5) / (Math.max(seconds, 0.5) / 60));
            await win.react(reaction('check2')).catch(() => undefined);
            return ctx.channel.send({ content: `${emoji('trophy')} **${name(win)}** wins: **${wpm} WPM** in ${seconds.toFixed(1)}s.`, allowedMentions: { parse: [] } });
        }
        finally {
            done();
        }
    },
};

/* ------------------------------------------------------------ quickmath */
function problem(hard) {
    const r = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
    const kind = pick(hard ? ['+', '-', '×', '×', '÷'] : ['+', '-', '×']);
    if (kind === '+') { const a = r(hard ? 100 : 5, hard ? 999 : 60), b = r(hard ? 100 : 5, hard ? 999 : 60); return [`${a} + ${b}`, a + b]; }
    if (kind === '-') { const a = r(hard ? 200 : 20, hard ? 999 : 99), b = r(1, a); return [`${a} − ${b}`, a - b]; }
    if (kind === '×') { const a = r(2, hard ? 25 : 12), b = r(2, hard ? 25 : 12); return [`${a} × ${b}`, a * b]; }
    const b = r(2, 15), ans = r(2, 20); return [`${b * ans} ÷ ${b}`, ans];
}
const quickmath = {
    name: 'quickmath', aliases: ['mathrace', 'qm'], module: 'Fun',
    description: 'Solve the sum fastest to win',
    usage: 'games quickmath [hard]',
    execute: async (ctx) => {
        const hard = /^h(ard)?$/i.test(ctx.args[0] ?? '');
        const done = guard(ctx);
        try {
            const [q, answer] = problem(hard);
            const started = Date.now();
            await ctx.send({
                title: `${emoji('calculator')} Quick maths${hard ? ' · hard' : ''}`,
                description: `## ${q} = ?\n-# 20 seconds · first right answer wins`,
                timestamp: false,
            });
            const win = await race(ctx, 20_000, (m) => Number(m.content.trim().replace(/,/g, '')) === answer);
            if (!win)
                return ctx.channel.send({ content: `${emoji('clock')} Time's up! **${q} = ${answer}**.`, allowedMentions: { parse: [] } });
            await win.react(reaction('check2')).catch(() => undefined);
            return ctx.channel.send({ content: `${emoji('trophy')} **${name(win)}** solved it in **${((Date.now() - started) / 1000).toFixed(1)}s**: ${q} = **${answer}**.`, allowedMentions: { parse: [] } });
        }
        finally {
            done();
        }
    },
};

export const chatGames = { scramble, fasttype, quickmath };
export { guard as claimChannel };
addShortcuts({ scramble: 'games scramble', unscramble: 'games scramble', fasttype: 'games fasttype', typerace: 'games fasttype', quickmath: 'games quickmath', mathrace: 'games quickmath' });
