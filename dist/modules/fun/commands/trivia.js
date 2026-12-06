/**
 * Trivia: a multiple-choice question from Open Trivia DB, with four answer buttons.
 *
 *   ,trivia science      /trivia any
 *
 * Only the person who asked can answer; the buttons light up green/red and lock after one answer or 30 s.
 */
import { randomInt, randomBytes } from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { getJson } from '../../../core/http.js';
import { cid } from '../../../core/client.js';
import { emoji } from '../../../core/emoji.js';

const NS = 'trivia';
const CATS = [
    ['any', 'Any category', null], ['general', 'General knowledge', 9], ['books', 'Books', 10], ['film', 'Film', 11], ['music', 'Music', 12],
    ['theatre', 'Musicals and theatre', 13], ['tv', 'Television', 14], ['games', 'Video games', 15], ['boardgames', 'Board games', 16],
    ['science', 'Science and nature', 17], ['computers', 'Computers', 18], ['maths', 'Mathematics', 19], ['mythology', 'Mythology', 20],
    ['sports', 'Sports', 21], ['geography', 'Geography', 22], ['history', 'History', 23], ['politics', 'Politics', 24], ['art', 'Art', 25],
    ['celebrities', 'Celebrities', 26], ['animals', 'Animals', 27], ['vehicles', 'Vehicles', 28], ['comics', 'Comics', 29],
    ['gadgets', 'Gadgets', 30], ['anime', 'Anime and manga', 31], ['cartoons', 'Cartoons and animation', 32],
];
const DIFF = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const decode = (s) => String(s).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&(quot|amp|lt|gt|apos|eacute|rsquo|lsquo|ldquo|rdquo|hellip|shy);/g, (_, e) => ({ quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", eacute: 'é', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', shy: '' })[e]);
const LETTERS = ['A', 'B', 'C', 'D'];
const games = new Map();

function view(g, final = null) {
    const c = new ContainerBuilder();
    const status = final === null ? `-# ${g.label} · ${DIFF[g.difficulty] ?? g.difficulty} · answer within 30 seconds`
        : final === -1 ? `${emoji('clock')} Time’s up. It was **${LETTERS[g.correct]}. ${g.answers[g.correct]}**`
            : final === g.correct ? `${emoji('check2_green')} **Correct!** ${g.answers[g.correct]}` : `${emoji('cross2_red')} Not quite. It was **${LETTERS[g.correct]}. ${g.answers[g.correct]}**`;
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${g.question}\n${g.answers.map((a, i) => `**${LETTERS[i]}.** ${a}`).join('\n')}\n${status}`));
    c.addActionRowComponents(new ActionRowBuilder().addComponents(g.answers.map((_, i) => new ButtonBuilder()
        .setCustomId(cid.build(NS, 'a', g.id, i)).setLabel(LETTERS[i])
        .setStyle(final === null ? ButtonStyle.Secondary : i === g.correct ? ButtonStyle.Success : i === final ? ButtonStyle.Danger : ButtonStyle.Secondary)
        .setDisabled(final !== null))));
    return { components: [c], flags: MessageFlags.IsComponentsV2 };
}

const subcommands = Object.fromEntries(CATS.map(([name, label, id]) => [name, {
    name, module: 'Fun', dmSafe: true, description: `A ${label.toLowerCase()} question`, usage: `trivia ${name} [difficulty]`,
    optionHints: { difficulty: 'easy, medium or hard' }, examples: [`trivia ${name}`],
    cooldown: { uses: 3, windowMs: 15_000, scope: 'user' },
    execute: async (ctx) => {
        const diff = (ctx.args[0] ?? '').toLowerCase();
        if (diff && !DIFF[diff])
            throw new UsageError('Difficulty can be easy, medium or hard.');
        const r = await getJson(`https://opentdb.com/api.php?amount=1&type=multiple${id ? `&category=${id}` : ''}${diff ? `&difficulty=${diff}` : ''}`, 'Open Trivia DB');
        const q = r?.results?.[0];
        if (!q)
            throw new UsageError('No question came back. Try again in a few seconds.');
        const answers = q.incorrect_answers.map(decode);
        const correct = randomInt(4);
        answers.splice(correct, 0, decode(q.correct_answer));
        const g = { id: randomBytes(4).toString('hex'), owner: ctx.author.id, question: decode(q.question), answers, correct, difficulty: q.difficulty, label: decode(q.category) };
        games.set(g.id, g);
        const sent = await ctx.send(view(g));
        g.timer = setTimeout(async () => {
            if (!games.delete(g.id))
                return;
            await (sent?.edit?.(view(g, -1)) ?? ctx.interaction?.editReply?.(view(g, -1)))?.catch?.(() => null);
        }, 30_000);
        g.timer.unref?.();
        return sent;
    },
}]));

export const trivia = defineCommand({
    name: 'trivia',
    aliases: ['quiz'],
    module: 'Fun',
    dmSafe: true,
    description: 'Trivia questions from 24 categories, answered with buttons',
    subcommands,
});

export function registerTrivia(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, id, pick]) {
            const g = games.get(id);
            if (!g)
                return interaction.reply({ content: 'This question has ended. Run `/trivia` for another.', flags: MessageFlags.Ephemeral });
            if (interaction.user.id !== g.owner)
                return interaction.reply({ content: 'Only the person who asked can answer this one. Run `/trivia` yourself!', flags: MessageFlags.Ephemeral });
            games.delete(id);
            clearTimeout(g.timer);
            return interaction.update(view(g, Number(pick)));
        },
    });
}
