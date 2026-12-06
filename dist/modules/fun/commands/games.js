import { PALETTE } from '../../../core/branding.js';
/**
 * Games with buttons.
 *
 * These keep no database state. A game's whole position is encoded in the
 * button custom ids and the message itself, so a game survives a restart and
 * never leaks memory — there is nothing to clean up because nothing is stored.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, } from 'discord.js';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { chatGames } from '../chat-games.js';
import { blacktea, registerBlackTea } from '../blacktea.js';
// Chess, checkers, Connect Four, word tiles, hold'em, Crazy Eights and Hearts (../../arcade).
import { arcadeCommands } from '../../arcade/commands.js';
import { registerArcade } from '../../arcade/core.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../../../core/emoji.js';
const NS = 'game';
/* ------------------------------------------------------- tic tac toe */
/**
 * Board state lives in the custom id: nine characters of `-`, `X` or `O`, plus
 * whose turn it is. No storage, so a board posted before a restart still works.
 */
function tttBoard(state, turn, opponent) {
    const rows = [];
    for (let r = 0; r < 3; r += 1) {
        const row = new ActionRowBuilder();
        for (let c = 0; c < 3; c += 1) {
            const i = r * 3 + c;
            const cell = state[i];
            row.addComponents(new ButtonBuilder()
                .setCustomId(cid.build(NS, 'ttt', String(i), state, turn, opponent ?? 'ai'))
                .setLabel(cell === '-' ? '\u200b' : cell)
                .setStyle(cell === 'X' ? ButtonStyle.Danger : cell === 'O' ? ButtonStyle.Success : ButtonStyle.Secondary)
                .setDisabled(cell !== '-'));
        }
        rows.push(row);
    }
    return rows;
}
const WINS = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6],
];
const winner = (b) => {
    for (const [a, c, d] of WINS)
        if (b[a] !== '-' && b[a] === b[c] && b[c] === b[d])
            return b[a];
    return b.includes('-') ? null : 'draw';
};
/** Unbeatable enough: take a win, block a loss, else centre/corner/side. */
function aiMove(board) {
    const empty = [...board].map((c, i) => (c === '-' ? i : -1)).filter((i) => i >= 0);
    const tryLine = (mark) => {
        for (const [a, b, c] of WINS) {
            const line = [board[a], board[b], board[c]];
            const idx = [a, b, c];
            if (line.filter((x) => x === mark).length === 2 && line.includes('-')) {
                return idx[line.indexOf('-')];
            }
        }
        return -1;
    };
    const win = tryLine('O');
    if (win >= 0)
        return win;
    const block = tryLine('X');
    if (block >= 0)
        return block;
    if (board[4] === '-')
        return 4;
    const corners = [0, 2, 6, 8].filter((i) => board[i] === '-');
    if (corners.length)
        return corners[Math.floor(Math.random() * corners.length)];
    return empty[Math.floor(Math.random() * empty.length)];
}
export function registerGames(client) {
    // Black Tea's lobby and stop buttons (../blacktea.js).
    registerBlackTea(client);
    // The arcade's boards, tables, challenges and lobbies.
    registerArcade(client);
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [game, ...args]) {
            if (!interaction.isButton())
                return;
            if (game === 'ttt')
                return playTicTacToe(interaction, args);
            if (game === 'trivia')
                return answerTrivia(interaction, args);
        },
    });
}
async function playTicTacToe(interaction, args) {
    const [cellStr, state, turn, opponent] = args;
    const cell = Number(cellStr);
    // Enforce whose turn it is when playing another person.
    if (opponent !== 'ai' && interaction.user.id !== turn) {
        await interaction.reply({ content: 'Not your turn.', flags: MessageFlags.Ephemeral });
        return;
    }
    let board = state.slice(0, cell) + 'X' + state.slice(cell + 1);
    let result = winner(board);
    let nextTurn = opponent === 'ai' ? 'ai' : opponent;
    if (!result && opponent === 'ai') {
        board = board.slice(0, aiMove(board)) + 'O' + board.slice(aiMove(board) + 1);
        result = winner(board);
    }
    const done = result !== null;
    const status = result === 'draw' ? 'A draw.'
        : result === 'X' ? `${opponent === 'ai' ? 'You win' : `<@${turn}> wins`}.`
            : result === 'O' ? (opponent === 'ai' ? 'I win.' : `<@${opponent}> wins.`)
                : opponent === 'ai' ? 'Your move.' : `<@${nextTurn}>'s turn.`;
    await interaction.update({
        embeds: [{ title: `${faIcon('game')} Tic tac toe`, description: status, color: PALETTE.grey }],
        components: done ? [] : tttBoard(board, opponent === 'ai' ? turn : nextTurn, opponent === 'ai' ? null : opponent),
    });
}
/* ---------------------------------------------------------- trivia */
const TRIVIA_NS = 'trivia';
async function answerTrivia(interaction, args) {
    const [chosen, correct] = args;
    const won = chosen === correct;
    await interaction.update({
        embeds: [{
                title: won ? `${faIcon('check2')} Correct` : `${faIcon('cross2')} Wrong`,
                description: won ? 'Nicely done.' : `The answer was **${decodeURIComponent(correct)}**.`,
                color: PALETTE.grey,
            }],
        components: [],
    });
}
/* ------------------------------------------------------------ commands */
export const games = defineCommand({
    name: 'games',
    aliases: ['game', 'play'],
    module: 'Fun',
    dmSafe: true,
    description: 'Games to play: chess, cards, words and quick ones',
    subcommands: {
        // The arcade (../../arcade/commands.js).
        ...arcadeCommands,
        // scramble, fasttype, quickmath: chat races (../chat-games.js)
        ...chatGames,
        // The word game (../blacktea.js).
        blacktea,
        tictactoe: {
            name: 'tictactoe', aliases: ['ttt'], module: 'Fun', dmSafe: true,
            description: 'Tic tac toe against the bot or a friend',
            usage: 'games tictactoe [@opponent]',
            execute: async (ctx) => {
                const opponent = await ctx.resolveMember(0, { required: false }).catch(() => null);
                if (opponent?.user.bot)
                    throw new UsageError('Pick a person, or leave it blank to play me.');
                return ctx.send({
                    embeds: [{
                            title: `${faIcon('game')} Tic tac toe`,
                            description: opponent
                                ? `<@${ctx.author.id}> (X) vs ${opponent} (O)\n<@${ctx.author.id}> goes first.`
                                : 'You are **X**. Your move.',
                            color: PALETTE.grey,
                        }],
                    components: tttBoard('---------', ctx.author.id, opponent?.id ?? null),
                });
            },
        },
        trivia: {
            name: 'trivia', aliases: ['quiz'], module: 'Fun', dmSafe: true,
            description: 'Answer a trivia question',
            cooldown: { uses: 4, windowMs: 10_000 },
            execute: async (ctx) => {
                // Open Trivia DB: free, no key.
                const response = await fetch('https://opentdb.com/api.php?amount=1&type=multiple', {
                    signal: AbortSignal.timeout(8000),
                }).catch(() => null);
                const body = await response?.json().catch(() => null);
                const q = body?.results?.[0];
                if (!q)
                    throw new UsageError('Could not fetch a question. Try again.');
                const answers = [...q.incorrect_answers, q.correct_answer]
                    .map((a) => decode(a))
                    .sort(() => Math.random() - 0.5);
                const row = new ActionRowBuilder().addComponents(answers.slice(0, 4).map((a) => new ButtonBuilder()
                    .setCustomId(cid.build(NS, 'trivia', encodeURIComponent(a).slice(0, 40), encodeURIComponent(decode(q.correct_answer)).slice(0, 40)))
                    .setLabel(a.slice(0, 78))
                    .setStyle(ButtonStyle.Secondary)));
                return ctx.send({
                    embeds: [{
                            title: `${decode(q.category)}`,
                            description: decode(q.question),
                            color: PALETTE.grey,
                        }],
                    components: [row],
                });
            },
        },
        rps: {
            name: 'rps', module: 'Fun', dmSafe: true,
            description: 'Rock paper scissors',
            usage: 'games rps <rock|paper|scissors>',
            execute: async (ctx) => {
                const throws = ['rock', 'paper', 'scissors'];
                const yours = throws.find((t) => t.startsWith((ctx.args[0] ?? '').toLowerCase()));
                if (!yours)
                    throw new UsageError('Pick rock, paper or scissors.');
                const mine = throws[Math.floor(Math.random() * 3)];
                const beats = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
                const result = yours === mine ? 'Draw.' : beats[yours] === mine ? 'You win.' : 'I win.';
                return ctx.reply(`You threw **${yours}**, I threw **${mine}**. ${result}`);
            },
        },
        guess: {
            name: 'guess', aliases: ['number'], module: 'Fun', dmSafe: true,
            description: 'Guess my number, 1 to 100',
            usage: 'games guess <number>',
            execute: async (ctx) => {
                const guess = Number.parseInt(ctx.args[0] ?? '', 10);
                if (Number.isNaN(guess) || guess < 1 || guess > 100)
                    throw new UsageError('Guess a number from 1 to 100.');
                const target = 1 + Math.floor(Math.random() * 100);
                const diff = Math.abs(target - guess);
                const hint = diff === 0 ? '**Exactly right!**'
                    : diff <= 5 ? 'Scorching hot.' : diff <= 15 ? 'Warm.' : diff <= 30 ? 'Cold.' : 'Freezing.';
                return ctx.reply(`I was thinking of **${target}**. You said ${guess}. ${hint}`);
            },
        },
    },
});
const decode = (html) => html
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&eacute;/g, 'é').replace(/&rsquo;/g, "'");
//# sourceMappingURL=games.js.map