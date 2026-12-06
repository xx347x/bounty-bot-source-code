/**
 * `/poll`: polls that look like Discord's own, in every flavour.
 *
 *   poll create   post one in a line (slash: a box per setting; typed: `,poll 3d Best season? | Spring | Summer`)
 *   poll config   the builder: a private panel with a live preview, every type and setting, then Post
 *   poll end      end one now (or press End poll on the card)
 *
 * The engine (modules/polls/engine.js) draws the card, counts votes and ends polls on time.
 */
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import { defineCommand, parseDuration } from '../../../core/command.js';
import { PermissionError, UsageError } from '../../../core/errors.js';
import { readCommandOptions } from '../../../core/options.js';
import { addShortcuts } from '../../../core/registry.js';
import { KIND_CHOICES, KINDS, endPoll, findPoll, lengthText, openBuilder, postPoll, readDuration, splitOptions, validatePoll } from '../engine.js';

// `,survey` and `,vote` read naturally too.
addShortcuts({ survey: 'poll', vote: 'poll' });

const CREATE_OPTIONS = [
    { name: 'question', type: 'string', required: true, primary: true, maxLength: 300, description: 'What are you asking?' },
    { name: 'options', type: 'string', maxLength: 1000, aliases: ['answers', 'choices'], description: 'Answers split with | like Pizza | Tacos | Sushi (empty = yes or no)' },
    { name: 'type', type: 'string', aliases: ['kind'], choices: KIND_CHOICES, description: 'Single or multiple choice, yes or no, rating, quiz, or Discord\'s own poll' },
    { name: 'duration', type: 'string', aliases: ['length', 'time', 'ends'], maxLength: 20, description: 'How long it runs: 30m, 24h, 3d, or none for no end (default 24h)' },
    { name: 'anonymous', type: 'boolean', aliases: ['anon'], description: 'Hide who voted for what' },
    { name: 'hide_results', type: 'boolean', aliases: ['hidden', 'hide'], description: 'Hide the results until the poll ends' },
    { name: 'max_choices', type: 'integer', aliases: ['max', 'picks'], min: 1, max: 10, description: 'Multiple choice: the most answers one person can pick' },
    { name: 'answer', type: 'integer', aliases: ['correct', 'right'], min: 1, max: 10, description: 'Quiz: the number of the right answer (1 = the first)' },
    { name: 'role', type: 'role', aliases: ['only'], description: 'Only people with this role can vote' },
    { name: 'ping', type: 'role', description: 'A role to ping when the poll is posted' },
    { name: 'channel', type: 'channel', aliases: ['in'], channelTypes: [0, 5], description: 'Post it in another channel' },
    { name: 'thread', type: 'boolean', description: 'Open a thread under the poll to talk about it' },
    { name: 'lock_votes', type: 'boolean', aliases: ['locked', 'final'], description: 'Votes cannot be changed or taken back' },
    { name: 'announce', type: 'boolean', description: 'Reply with the result when it ends (default on)' },
];
const CONFIG_OPTIONS = [
    { name: 'type', type: 'string', aliases: ['kind'], choices: KIND_CHOICES, description: 'Start with this kind of poll' },
    { name: 'question', type: 'string', primary: true, maxLength: 300, description: 'Start with this question' },
];
const END_OPTIONS = [
    { name: 'message', type: 'string', primary: true, description: 'Link or ID of the poll (empty = the newest one in this channel)' },
];

const isSlash = (ctx) => Boolean(ctx.interaction?.isChatInputCommand?.());

async function create(ctx) {
    if (!ctx.guild)
        throw new UsageError('Polls go in a server.');
    const o = await readCommandOptions(ctx, CREATE_OPTIONS);
    let question = String(o.question ?? '').trim();
    let answers = o.options;
    let duration = o.duration;
    if (!isSlash(ctx)) {
        // Typed: `,poll 3d Best season? | Spring | Summer`.
        if (answers === undefined && question.includes('|')) {
            const [q, ...rest] = question.split('|');
            question = q.trim();
            answers = rest.join('|');
        }
        const first = question.split(/\s+/)[0] ?? '';
        if (duration === undefined && /^\d+[a-z]+$/i.test(first) && parseDuration(first)) {
            duration = first;
            question = question.slice(first.length).trim();
        }
    }
    if (!question)
        throw new UsageError('Ask something.', 'Like `/poll create question:Movie night? options:Shrek | Cars | Up`, or `/poll config` to build one.');
    const picks = o.max_choices ?? 0;
    const kind = o.type ?? (picks > 1 ? 'multi' : 'single');
    const settings = {
        anonymous: Boolean(o.anonymous),
        hideResults: o.hide_results ?? kind === 'quiz',
        allowChange: !o.lock_votes,
        maxChoices: picks,
        roleId: o.role?.id ?? null,
        pingRoleId: o.ping?.id ?? null,
        thread: Boolean(o.thread),
        announce: o.announce ?? true,
        answer: o.answer ? o.answer - 1 : null,
    };
    const spec = validatePoll({
        kind, question, options: splitOptions(answers), settings,
        durationMs: readDuration(duration, { native: kind === 'discord' }),
    });
    if (kind === 'discord')
        spec.settings = { ...spec.settings, multiselect: picks > 1, pingRoleId: settings.pingRoleId };
    const channel = o.channel ?? ctx.channel;
    if (isSlash(ctx)) {
        ctx.interaction.__answering = true;
        await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });
    }
    const { message } = await postPoll(ctx.client, { channel, guild: ctx.guild, member: ctx.member, hostId: ctx.author.id, spec });
    const where = channel.id === ctx.channel.id ? '' : ` in ${channel}`;
    const text = `Poll posted${where}: ${message.url}\n-# ${KINDS[spec.kind].label} • ${lengthText(spec.durationMs)}`;
    if (isSlash(ctx))
        return ctx.interaction.editReply({ content: text });
    if (where)
        return ctx.reply(text);
    return message;
}

async function config(ctx) {
    if (!ctx.guild)
        throw new UsageError('Polls go in a server.');
    const o = await readCommandOptions(ctx, CONFIG_OPTIONS);
    const interaction = isSlash(ctx) ? ctx.interaction : null;
    if (interaction)
        interaction.__answering = true;
    const body = await openBuilder({
        userId: ctx.author.id, guildId: ctx.guild.id, channelId: ctx.channel.id,
        prefill: { kind: o.type, question: o.question },
    });
    if (interaction) {
        // Private: the builder is only for the person making the poll.
        const flags = Number(body.flags) | Number(MessageFlags.Ephemeral);
        if (interaction.deferred || interaction.replied)
            return interaction.followUp({ ...body, flags });
        return interaction.reply({ ...body, flags });
    }
    return ctx.message.reply({ ...body, allowedMentions: { parse: [], repliedUser: false } });
}

async function end(ctx) {
    if (!ctx.guild)
        throw new UsageError('Polls go in a server.');
    const o = await readCommandOptions(ctx, END_OPTIONS);
    // `,poll end of year party? | yes | no` is a poll about the end of the year, not `poll end`.
    if (!isSlash(ctx) && o.message && !/\d{17,20}/.test(o.message)) {
        ctx.args = ['end', ...ctx.args];
        return create(ctx);
    }
    const poll = await findPoll(ctx, o.message);
    if (poll.status !== 'open')
        throw new UsageError('That poll has already ended.');
    if (poll.hostId !== ctx.author.id && !ctx.member?.permissions?.has(PermissionFlagsBits.ManageMessages))
        throw new PermissionError('Only the person who made the poll, or someone with Manage Messages, can end it.');
    await endPoll(ctx.client, poll.id);
    return ctx.ok(`Ended **${poll.question.slice(0, 200)}**.`);
}

export const poll = defineCommand({
    name: 'poll',
    aliases: ['polls'],
    module: 'Fun',
    // Everyone votes on it, so it is posted in the open even with Private replies on.
    publicReply: true,
    // Slash has `/poll create`; the bare root is the typed shortcut.
    slashRun: false,
    description: 'Polls that look like Discord\'s: single or multiple choice, yes or no, ratings, quizzes and more',
    usage: 'poll [duration] <question> [| answer | answer…] [--type multi] [--anonymous] [--hide-results]',
    examples: [
        'poll Movie night? | Shrek | Cars | Up',
        'poll 3d Best season? | Spring | Summer | Autumn | Winter --type multi --max 2',
        'poll Is pineapple on pizza ok',
        'poll Rate the new logo --type rating --anonymous',
        'poll config',
    ],
    slashOptions: CREATE_OPTIONS,
    execute: create,
    subcommands: {
        create: {
            name: 'create', module: 'Fun', publicReply: true,
            description: 'Post a poll: answers, type, length, who can vote and more',
            usage: 'poll create <question> [| answer | answer…] [--duration 3d] [--type quiz --answer 2]',
            examples: ['poll create Movie night? | Shrek | Cars | Up', 'poll create Capital of Australia? | Sydney | Canberra | Melbourne --type quiz --answer 2'],
            slashOptions: CREATE_OPTIONS,
            execute: create,
        },
        config: {
            name: 'config', aliases: ['builder', 'customize', 'customise'], module: 'Fun',
            description: 'Build any kind of poll with a live preview, then post it',
            usage: 'poll config [question]',
            examples: ['poll config', 'poll config Where should we go next?'],
            slashOptions: CONFIG_OPTIONS,
            execute: config,
        },
        end: {
            name: 'end', module: 'Fun', publicReply: true,
            description: 'End a poll now and show the result',
            usage: 'poll end [message link]',
            examples: ['poll end', 'poll end https://discord.com/channels/…'],
            slashOptions: END_OPTIONS,
            execute: end,
        },
    },
});
