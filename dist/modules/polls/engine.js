/**
 * Polls (`/poll`).
 *
 * bounty's poll is drawn as a card that looks like Discord's own poll (core/pollcard.js), with a
 * button per answer under it. Drawing it ourselves is what lets one command cover every kind:
 *
 *   single     pick one answer (the default; no answers given = yes or no)
 *   multi      pick several, optionally capped (`max_choices`)
 *   yesno      Yes / No
 *   rating     one to five stars, with the average
 *   quiz       one right answer, revealed in green when it ends
 *   discord    Discord's own poll, for people who want the real thing (not stored here)
 *
 * and every setting on top: anonymous, results hidden until the end, votes locked once cast,
 * only one role may vote, ping a role, post in another channel, a thread for discussion, an
 * announcement of the result, and no end date at all.
 *
 * The card is redrawn after votes (at most every 1.5s per poll, so a rush of votes is one edit),
 * when the "20h left" text changes, and when the poll ends. Ending is done by the same 20-second
 * sweep the giveaways use, so a restart never loses a poll that was due.
 *
 * `/poll config` is a builder: a private panel with a live preview where every type and setting
 * is a menu or a button, then Post.
 */
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType,
    ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits,
    RoleSelectMenuBuilder, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder,
    TextDisplayBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { and, desc, eq, isNotNull, lte, sql } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { parseDuration } from '../../core/command.js';
import { emojiAt } from '../../core/canvaskit.js';
import { emoji as icon } from '../../core/emoji.js';
import { NotFoundError, PermissionError, UsageError } from '../../core/errors.js';
import { logger } from '../../core/logger.js';
import { percentages, renderPollCard, votesText } from '../../core/pollcard.js';
import { db, schema } from '../../db/index.js';

const NS = 'poll';

/* ------------------------------------------------------------------ kinds */

export const KINDS = {
    single: { label: 'Single choice', description: 'Everyone picks one answer', icon: 'gi_list' },
    multi: { label: 'Multiple choice', description: 'People can pick more than one answer', icon: 'gi_numbers' },
    yesno: { label: 'Yes or no', description: 'A quick yes or no question', icon: 'gi_done' },
    rating: { label: 'Rating', description: 'Rate it from one to five stars', icon: 'gi_star' },
    quiz: { label: 'Quiz', description: 'One right answer, shown when it ends', icon: 'gi_trophy' },
    discord: { label: "Discord's own poll", description: 'Posted as a real Discord poll', icon: 'gi_stats' },
};
export const KIND_CHOICES = Object.entries(KINDS).map(([value, k]) => ({ name: k.label, value }));

export const LIMITS = {
    options: 10, question: 300, option: 80, nativeOption: 55,
    minMs: 60_000, maxMs: 32 * 86_400_000, nativeMinMs: 3_600_000,
    defaultMs: 86_400_000, openPerServer: 50,
};

const STARS = [5, 4, 3, 2, 1];
const starLabel = (n) => '⭐'.repeat(n);

export const DEFAULTS = Object.freeze({
    anonymous: false, hideResults: false, allowChange: true, maxChoices: 0,
    roleId: null, pingRoleId: null, thread: false, announce: true, answer: null,
});

/** The answers a kind starts with, when it fixes its own. */
export function fixedOptions(kind) {
    if (kind === 'yesno')
        return [{ label: 'Yes' }, { label: 'No' }];
    if (kind === 'rating')
        return STARS.map((n) => ({ label: starLabel(n), stars: n }));
    return null;
}

/** Settings a kind always forces, whatever was picked. */
function forced(kind, settings) {
    const s = { ...DEFAULTS, ...settings };
    if (kind !== 'multi')
        s.maxChoices = 0;
    if (kind !== 'quiz')
        s.answer = null;
    if (kind === 'quiz')
        s.allowChange = false;
    return s;
}

/* ---------------------------------------------------------------- parsing */

/** "A | B | C", or one per line (the builder's box). Empty pieces are dropped. */
export function splitOptions(text) {
    if (!text)
        return [];
    const parts = String(text).includes('|') ? String(text).split('|') : String(text).split('\n');
    return parts.map((s) => s.trim()).filter(Boolean);
}

/** "30m", "24h", "3d", "1h30m" → ms; "none", "never", "0", "off" → null (no end). Throws on nonsense. */
export function readDuration(raw, { native = false } = {}) {
    if (raw === undefined || raw === null || String(raw).trim() === '')
        return LIMITS.defaultMs;
    const text = String(raw).trim().toLowerCase();
    if (/^(none|never|no|off|0|forever|no end|-)$/.test(text)) {
        if (native)
            throw new UsageError("Discord's own polls always end. Give a length from 1 hour to 32 days.");
        return null;
    }
    const ms = /^\d+$/.test(text) ? Number(text) * 3_600_000 : parseDuration(text);
    if (!ms)
        throw new UsageError(`\`${String(raw).slice(0, 30)}\` is not a length.`, 'Like `30m`, `24h`, `3d` or `none`.');
    const min = native ? LIMITS.nativeMinMs : LIMITS.minMs;
    if (ms < min || ms > LIMITS.maxMs)
        throw new UsageError(native ? "Discord's own polls run from 1 hour to 32 days." : 'A poll can run from 1 minute to 32 days, or `none` for no end.');
    return ms;
}

/** "2d 4h" style, for the builder. */
export function lengthText(ms) {
    if (ms === null || ms === undefined)
        return 'No end date';
    const d = Math.floor(ms / 86_400_000);
    const h = Math.floor((ms % 86_400_000) / 3_600_000);
    const m = Math.round((ms % 3_600_000) / 60_000);
    const parts = [];
    if (d)
        parts.push(`${d} day${d === 1 ? '' : 's'}`);
    if (h)
        parts.push(`${h} hour${h === 1 ? '' : 's'}`);
    if (m && !d)
        parts.push(`${m} minute${m === 1 ? '' : 's'}`);
    return parts.join(' ') || 'Under a minute';
}

/** Shown on the card: "20h left", "45m left". Changes rarely, so the card is not redrawn every minute. */
export function timeLeft(endsAt, now = Date.now()) {
    if (!endsAt)
        return null;
    const ms = new Date(endsAt).getTime() - now;
    if (ms <= 0)
        return 'Ending…';
    // Like Discord: a fresh 24 hour poll says "1d left", not "23h left".
    if (ms >= 23.5 * 3_600_000)
        return `${Math.max(1, Math.round(ms / 86_400_000))}d left`;
    if (ms >= 59.5 * 60_000)
        return `${Math.max(1, Math.round(ms / 3_600_000))}h left`;
    const m = Math.ceil(ms / 60_000);
    return `${m >= 10 ? Math.floor(m / 5) * 5 : m}m left`;
}

const CUSTOM_EMOJI = /^<(a)?:(\w{2,32}):(\d{17,20})>\s*/;
/** An answer's leading emoji (unicode or a server emoji), for its button. */
export function leadEmoji(label) {
    const text = String(label ?? '').trim();
    const custom = text.match(CUSTOM_EMOJI);
    if (custom)
        return { emoji: { id: custom[3], name: custom[2], animated: Boolean(custom[1]) }, text: text.slice(custom[0].length).trim() };
    const e = emojiAt(text, 0);
    if (e)
        return { emoji: e, text: text.slice(e.length).trim() };
    return { emoji: null, text };
}

/** Checks a finished set of choices and returns the clean poll fields. Throws a readable UsageError. */
export function validatePoll({ kind = 'single', question, options = [], settings = {}, durationMs }) {
    if (!KINDS[kind])
        throw new UsageError('That is not a poll type.', `Pick one of: ${Object.values(KINDS).map((k) => k.label).join(', ')}.`);
    const q = String(question ?? '').trim();
    if (!q)
        throw new UsageError('Ask a question first.');
    if (q.length > LIMITS.question)
        throw new UsageError(`Keep the question under ${LIMITS.question} characters.`);
    let opts = fixedOptions(kind) ?? options.map((o) => (typeof o === 'string' ? { label: o } : o)).map((o) => ({ label: String(o.label).trim() })).filter((o) => o.label);
    // A poll with no answers is a yes or no question.
    if (!opts.length && kind === 'single')
        return validatePoll({ kind: 'yesno', question: q, settings, durationMs });
    if (!opts.length && kind === 'discord')
        opts = [{ label: 'Yes' }, { label: 'No' }];
    const max = kind === 'discord' ? LIMITS.nativeOption : LIMITS.option;
    if (opts.length < 2)
        throw new UsageError('Give at least two answers.', 'Split them with `|`, like `Pizza | Tacos | Sushi`.');
    if (opts.length > LIMITS.options)
        throw new UsageError(`Ten answers at most (you gave ${opts.length}).`);
    const long = opts.find((o) => o.label.length > max);
    if (long)
        throw new UsageError(`Keep each answer under ${max} characters.`, `\`${long.label.slice(0, 40)}…\` is too long.`);
    const seen = new Set();
    for (const o of opts) {
        const k = o.label.toLowerCase();
        if (seen.has(k))
            throw new UsageError(`\`${o.label.slice(0, 40)}\` is in there twice.`);
        seen.add(k);
    }
    const s = forced(kind, settings);
    if (kind === 'quiz') {
        const a = s.answer === null || s.answer === undefined || s.answer === '' ? NaN : Number(s.answer);
        if (!Number.isInteger(a) || a < 0 || a >= opts.length)
            throw new UsageError('Which answer is right?', 'Give its number: `answer:2` is the second one.');
        s.answer = a;
    }
    if (kind === 'multi' && s.maxChoices) {
        s.maxChoices = Math.min(Math.max(1, Math.floor(s.maxChoices)), opts.length);
        if (s.maxChoices >= opts.length)
            s.maxChoices = 0;
    }
    if (durationMs !== null && durationMs !== undefined) {
        const min = kind === 'discord' ? LIMITS.nativeMinMs : LIMITS.minMs;
        if (durationMs < min || durationMs > LIMITS.maxMs)
            throw new UsageError(kind === 'discord' ? "Discord's own polls run from 1 hour to 32 days." : 'A poll can run from 1 minute to 32 days.');
    }
    else if (kind === 'discord') {
        throw new UsageError("Discord's own polls always end. Give a length from 1 hour to 32 days.");
    }
    return { kind, question: q, options: opts, settings: s, durationMs: durationMs ?? null };
}

/* -------------------------------------------------------------- the store */

/**
 * Every database call goes through here, so the logic can be tested without Postgres
 * (the tests swap these for an in-memory version).
 */
export const store = {
    async insert(row) {
        const [out] = await db.insert(schema.polls).values(row).returning();
        return out;
    },
    async get(id) {
        const [row] = await db.select().from(schema.polls).where(eq(schema.polls.id, id)).limit(1);
        return row ?? null;
    },
    async byMessage(messageId) {
        const [row] = await db.select().from(schema.polls).where(eq(schema.polls.messageId, messageId)).limit(1);
        return row ?? null;
    },
    async latestOpen(channelId) {
        const [row] = await db.select().from(schema.polls)
            .where(and(eq(schema.polls.channelId, channelId), eq(schema.polls.status, 'open')))
            .orderBy(desc(schema.polls.createdAt)).limit(1);
        return row ?? null;
    },
    async openCount(guildId) {
        const [row] = await db.select({ n: sql `count(*)::int` }).from(schema.polls)
            .where(and(eq(schema.polls.guildId, guildId), eq(schema.polls.status, 'open')));
        return row?.n ?? 0;
    },
    async setMessage(id, messageId) {
        await db.update(schema.polls).set({ messageId }).where(eq(schema.polls.id, id));
    },
    async remove(id) {
        await db.delete(schema.polls).where(eq(schema.polls.id, id));
    },
    /** Marks it closed; returns the row only if this call is the one that closed it. */
    async close(id) {
        const [row] = await db.update(schema.polls).set({ status: 'closed', closedAt: new Date() })
            .where(and(eq(schema.polls.id, id), eq(schema.polls.status, 'open'))).returning();
        return row ?? null;
    },
    async votes(id) {
        return db.select({ userId: schema.pollVotes.userId, choices: schema.pollVotes.choices })
            .from(schema.pollVotes).where(eq(schema.pollVotes.pollId, id));
    },
    async vote(id, userId) {
        const [row] = await db.select({ choices: schema.pollVotes.choices }).from(schema.pollVotes)
            .where(and(eq(schema.pollVotes.pollId, id), eq(schema.pollVotes.userId, userId))).limit(1);
        return row?.choices ?? null;
    },
    async saveVote(id, userId, choices) {
        await db.insert(schema.pollVotes).values({ pollId: id, userId, choices })
            .onConflictDoUpdate({ target: [schema.pollVotes.pollId, schema.pollVotes.userId], set: { choices, votedAt: new Date() } });
    },
    async dropVote(id, userId) {
        await db.delete(schema.pollVotes).where(and(eq(schema.pollVotes.pollId, id), eq(schema.pollVotes.userId, userId)));
    },
    async due(now = new Date()) {
        return db.select().from(schema.polls)
            .where(and(eq(schema.polls.status, 'open'), isNotNull(schema.polls.endsAt), lte(schema.polls.endsAt, now)));
    },
    async openTimed() {
        return db.select({ id: schema.polls.id, endsAt: schema.polls.endsAt }).from(schema.polls)
            .where(and(eq(schema.polls.status, 'open'), isNotNull(schema.polls.endsAt)));
    },
};

/* -------------------------------------------------------------- counting */

export function tally(poll, votes) {
    const counts = poll.options.map(() => 0);
    for (const v of votes)
        for (const c of v.choices ?? [])
            if (Number.isInteger(c) && c >= 0 && c < counts.length)
                counts[c] += 1;
    const voters = votes.filter((v) => (v.choices ?? []).length).length;
    let average = null;
    if (poll.kind === 'rating' && voters) {
        const sum = counts.reduce((n, c, i) => n + c * (poll.options[i]?.stars ?? STARS[i] ?? 0), 0);
        average = Math.round((sum / voters) * 10) / 10;
    }
    return { counts, voters, average };
}

export function winnersOf(poll, counts) {
    if (poll.kind === 'quiz')
        return Number.isInteger(poll.settings?.answer) ? [poll.settings.answer] : [];
    if (poll.kind === 'rating')
        return [];
    const top = Math.max(0, ...counts);
    return top ? counts.map((c, i) => (c === top ? i : -1)).filter((i) => i >= 0) : [];
}

function subLine(poll, { closed, roleName } = {}) {
    if (closed)
        return null;
    const s = poll.settings ?? {};
    const parts = [];
    if (poll.kind === 'multi')
        parts.push(!s.maxChoices ? 'Select one or more answers' : s.maxChoices === 1 ? 'Select one answer' : `Select up to ${s.maxChoices} answers`);
    else if (poll.kind === 'rating')
        parts.push('Rate it from 1 to 5 stars');
    else if (poll.kind === 'quiz')
        parts.push('Pick the right answer');
    else
        parts.push('Select one answer');
    if (s.anonymous)
        parts.push('Anonymous');
    if (s.hideResults)
        parts.push('Results hidden');
    if (roleName)
        parts.push(`${roleName} only`);
    return parts.join(' • ');
}

function footerLine(poll, t, { closed, showResults }) {
    const out = [];
    if (poll.kind === 'rating' && showResults && t.average !== null)
        out.push(`Average ${t.average.toFixed(1)} / 5`);
    if (poll.kind === 'quiz' && closed && Number.isInteger(poll.settings?.answer))
        return [`${poll._right ?? 0} of ${t.voters} got it right`, 'Poll closed'];
    out.push(votesText(t.voters));
    out.push(closed ? 'Poll closed' : timeLeft(poll.endsAt));
    return out;
}

/** The card as PNG bytes. `selected`: this viewer's picks. `reveal`: show results even when hidden. */
export async function cardFor(poll, votes, { selected = [], reveal = false, roleName = null } = {}) {
    const closed = poll.status === 'closed';
    const t = tally(poll, votes);
    if (poll.kind === 'quiz' && closed) {
        const answer = poll.settings?.answer;
        poll = { ...poll, _right: votes.filter((v) => (v.choices ?? [])[0] === answer).length };
    }
    const showResults = closed || reveal || !poll.settings?.hideResults;
    return renderPollCard({
        question: poll.question,
        sub: subLine(poll, { closed, roleName }),
        options: poll.options.map((o, i) => ({ label: o.label, votes: t.counts[i], stars: o.stars })),
        showResults,
        multi: poll.kind === 'multi',
        selected,
        winners: closed ? winnersOf(poll, t.counts) : [],
        footer: footerLine(poll, t, { closed, showResults }),
    });
}

/** What a screen reader (and a notification) says instead of the picture. */
function altText(poll, votes) {
    const t = tally(poll, votes);
    const closed = poll.status === 'closed';
    const show = closed || !poll.settings?.hideResults;
    const pct = percentages(t.counts);
    const lines = poll.options.map((o, i) => (show ? `${o.label}: ${pct[i]}% (${votesText(t.counts[i])})` : o.label));
    return `Poll: ${poll.question}\n${lines.join('\n')}\n${votesText(t.voters)}${closed ? ', closed' : ''}`.slice(0, 1024);
}

/* ------------------------------------------------------------ the message */

const grey = (id, label, iconName, { disabled = false } = {}) => {
    const b = new ButtonBuilder().setCustomId(id).setStyle(ButtonStyle.Secondary).setLabel(label.slice(0, 80)).setDisabled(disabled);
    if (iconName)
        b.setEmoji(icon(iconName));
    return b;
};

function voteButtons(poll) {
    const buttons = poll.options.map((o, i) => {
        const b = new ButtonBuilder().setCustomId(cid.build(NS, 'v', poll.id, i)).setStyle(ButtonStyle.Secondary);
        if (poll.kind === 'rating') {
            const n = o.stars ?? STARS[i];
            return b.setLabel(String(n)).setEmoji('⭐');
        }
        const { emoji, text } = leadEmoji(o.label);
        if (emoji)
            b.setEmoji(emoji);
        const label = text.length > 40 ? `${text.slice(0, 39).trimEnd()}…` : text;
        return label ? b.setLabel(label) : b.setLabel(String(i + 1));
    });
    const rows = [];
    for (let i = 0; i < buttons.length; i += 5)
        rows.push(new ActionRowBuilder().addComponents(...buttons.slice(i, i + 5)));
    return rows;
}

function toolRow(poll) {
    const s = poll.settings ?? {};
    const open = poll.status === 'open';
    const tools = [];
    if (open && s.allowChange !== false)
        tools.push(grey(cid.build(NS, 'rm', poll.id), 'Remove vote', 'gi_trash'));
    if (open && s.hideResults)
        tools.push(grey(cid.build(NS, 'res', poll.id), 'Results', 'gi_stats'));
    if (!s.anonymous)
        tools.push(grey(cid.build(NS, 'who', poll.id), 'Voters', 'gi_users'));
    if (open)
        tools.push(grey(cid.build(NS, 'end', poll.id), 'End poll', 'gi_flag'));
    return tools.length ? new ActionRowBuilder().addComponents(...tools) : null;
}

/** The whole public message: the ping (if any), the card, the vote buttons and the tools. */
export async function pollMessage(poll, votes, { roleName = null } = {}) {
    const name = `poll-${poll.id}.png`;
    const file = new AttachmentBuilder(await cardFor(poll, votes, { roleName }), { name });
    const components = [];
    if (poll.settings?.pingRoleId)
        components.push(new TextDisplayBuilder().setContent(`<@&${poll.settings.pingRoleId}>`));
    components.push(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${name}`).setDescription(altText(poll, votes))));
    if (poll.status === 'open')
        components.push(...voteButtons(poll));
    const tools = toolRow(poll);
    if (tools)
        components.push(tools);
    return {
        components, files: [file], attachments: [], flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [], roles: poll.settings?.pingRoleId ? [poll.settings.pingRoleId] : [] },
    };
}

/* -------------------------------------------------------------- posting */

/** What bounty needs in a channel to post a poll there. */
function missingPerms(channel, me, kind, thread) {
    const perms = channel.permissionsFor?.(me);
    if (!perms)
        return [];
    const need = [['ViewChannel', 'View Channel'], ['SendMessages', 'Send Messages']];
    if (kind === 'discord')
        need.push(['SendPolls', 'Create Polls']);
    else
        need.push(['AttachFiles', 'Attach Files']);
    if (thread)
        need.push(['CreatePublicThreads', 'Create Public Threads']);
    return need.filter(([flag]) => !perms.has(PermissionFlagsBits[flag])).map(([, label]) => label);
}

/** Discord's own poll. Nothing is stored; Discord counts and ends it. */
async function postNative(channel, poll) {
    const hours = Math.max(1, Math.min(768, Math.round(poll.durationMs / 3_600_000)));
    const body = {
        poll: {
            question: { text: poll.question.slice(0, 300) },
            answers: poll.options.map((o) => {
                const { emoji, text } = leadEmoji(o.label);
                const answer = { text: (text || o.label).slice(0, 55) };
                if (emoji)
                    answer.emoji = typeof emoji === 'string' ? { name: emoji } : { id: emoji.id, name: emoji.name, animated: emoji.animated };
                return answer;
            }),
            duration: hours,
            allowMultiselect: Boolean(poll.settings.multiselect),
        },
        allowedMentions: { parse: [], roles: poll.settings.pingRoleId ? [poll.settings.pingRoleId] : [] },
    };
    if (poll.settings.pingRoleId)
        body.content = `<@&${poll.settings.pingRoleId}>`;
    return channel.send(body);
}

/**
 * Posts a poll. `spec` is what validatePoll returned plus `channel`, `guild`, `hostId` and the
 * member who asked (their permissions decide pinging and posting elsewhere).
 */
export async function postPoll(client, { channel, guild, member, hostId, spec }) {
    if (!channel?.isTextBased?.() || channel.isDMBased?.())
        throw new UsageError('Polls go in a server text channel.');
    const me = guild.members.me;
    const missing = missingPerms(channel, me, spec.kind, spec.settings.thread);
    if (missing.length)
        throw new PermissionError(`rival needs **${missing.join('**, **')}** in ${channel} to post a poll there.`);
    if (channel.guildId && channel.guildId !== guild.id)
        throw new UsageError('That channel is not in this server.');
    if (member && !channel.permissionsFor(member)?.has(PermissionFlagsBits.SendMessages))
        throw new PermissionError(`You cannot send messages in ${channel}.`);
    if (spec.settings.pingRoleId && member) {
        const role = guild.roles.cache.get(spec.settings.pingRoleId);
        const canPing = role && (role.mentionable || member.permissions.has(PermissionFlagsBits.MentionEveryone));
        if (!canPing)
            throw new PermissionError(`You cannot ping ${role ? `**${role.name}**` : 'that role'}.`, 'Make the role mentionable, or ask someone with Mention @everyone.');
    }
    if (spec.kind === 'discord') {
        const message = await postNative(channel, spec);
        return { message, poll: null };
    }
    if (await store.openCount(guild.id) >= LIMITS.openPerServer)
        throw new UsageError(`This server already has ${LIMITS.openPerServer} polls running.`, 'End a few with `/poll end` first.');
    const row = await store.insert({
        guildId: guild.id,
        channelId: channel.id,
        hostId,
        question: spec.question,
        options: spec.options,
        kind: spec.kind,
        settings: spec.settings,
        endsAt: spec.durationMs ? new Date(Date.now() + spec.durationMs) : null,
    });
    let message;
    try {
        message = await channel.send(await pollMessage(row, [], { roleName: roleNameOf(guild, row) }));
    }
    catch (err) {
        await store.remove(row.id).catch(() => undefined);
        throw err;
    }
    await store.setMessage(row.id, message.id);
    if (spec.settings.thread) {
        await message.startThread({ name: spec.question.replace(/\s+/g, ' ').slice(0, 90), autoArchiveDuration: 1440 })
            .catch((err) => logger.debug({ err: err?.message }, 'poll thread could not be made'));
    }
    return { message, poll: { ...row, messageId: message.id } };
}

const roleNameOf = (guild, poll) => (poll.settings?.roleId ? guild?.roles?.cache?.get(poll.settings.roleId)?.name ?? null : null);

/* -------------------------------------------------------------- refreshing */

const pending = new Map();
const shownLeft = new Map();

async function pollChannel(client, poll) {
    const channel = client.channels.cache.get(poll.channelId) ?? await client.channels.fetch(poll.channelId).catch(() => null);
    return channel?.isTextBased?.() ? channel : null;
}

/** Redraws a poll's message now. A deleted message ends the poll quietly. */
export async function refresh(client, id) {
    const poll = await store.get(id);
    if (!poll || poll.messageId === '0')
        return;
    const channel = await pollChannel(client, poll);
    const message = channel ? await channel.messages.fetch(poll.messageId).catch((err) => (err?.code === 10008 ? 'gone' : null)) : null;
    if (message === 'gone') {
        await store.close(poll.id);
        return;
    }
    if (!message)
        return;
    const votes = await store.votes(poll.id);
    shownLeft.set(poll.id, timeLeft(poll.endsAt));
    const { allowedMentions, ...body } = await pollMessage(poll, votes, { roleName: roleNameOf(message.guild, poll) });
    await message.edit(body);
}

/** Redraws soon. Many votes in a second become one edit. */
export function scheduleRefresh(client, id, delay = 1500) {
    if (pending.has(id))
        return;
    const timer = setTimeout(() => {
        pending.delete(id);
        void refresh(client, id).catch((err) => logger.warn({ err: err?.message, id }, 'poll refresh failed'));
    }, delay);
    timer.unref?.();
    pending.set(id, timer);
}

/* ---------------------------------------------------------------- ending */

function resultText(poll, votes) {
    const t = tally(poll, votes);
    const q = `**${poll.question.replace(/\*/g, '').slice(0, 200)}**`;
    if (!t.voters)
        return `${q} has ended. Nobody voted.`;
    const pct = percentages(t.counts);
    if (poll.kind === 'quiz') {
        const a = poll.settings.answer;
        const right = votes.filter((v) => (v.choices ?? [])[0] === a).length;
        return `${q} has ended. The answer was **${poll.options[a]?.label}**. ${right} of ${t.voters} got it right.`;
    }
    if (poll.kind === 'rating')
        return `${q} has ended with an average of **${t.average.toFixed(1)}** ⭐ from ${votesText(t.voters)}.`;
    const win = winnersOf(poll, t.counts);
    if (win.length > 1)
        return `${q} has ended in a tie between ${win.map((i) => `**${poll.options[i].label}**`).join(' and ')} (${votesText(t.counts[win[0]])} each).`;
    return `${q} has ended. **${poll.options[win[0]].label}** won with ${pct[win[0]]}% (${votesText(t.counts[win[0]])}).`;
}

/** Ends a poll: final card, buttons off, and the result as a reply if the poll asked for one. */
export async function endPoll(client, id) {
    const poll = await store.close(id);
    if (!poll)
        return null;
    clearTimeout(pending.get(id));
    pending.delete(id);
    shownLeft.delete(id);
    const channel = await pollChannel(client, poll);
    const message = channel && poll.messageId !== '0' ? await channel.messages.fetch(poll.messageId).catch(() => null) : null;
    if (!message)
        return poll;
    const votes = await store.votes(poll.id);
    const { allowedMentions, ...body } = await pollMessage(poll, votes);
    await message.edit(body).catch((err) => logger.warn({ err: err?.message, id }, 'could not show the closed poll'));
    if (poll.settings?.announce !== false) {
        const container = new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(`${icon('gi_stats')} ${resultText(poll, votes)}`));
        await message.reply({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [], repliedUser: false } })
            .catch(() => undefined);
    }
    return poll;
}

let sweeps = 0;
/** Every 20 seconds: end what is due; once a minute, redraw cards whose "time left" changed. */
export async function sweepPolls(client) {
    for (const poll of await store.due().catch(() => []))
        await endPoll(client, poll.id).catch((err) => logger.warn({ err: err?.message, id: poll.id }, 'ending poll failed'));
    sweeps += 1;
    if (sweeps % 3 !== 0)
        return;
    for (const p of await store.openTimed().catch(() => [])) {
        const now = timeLeft(p.endsAt);
        if (shownLeft.has(p.id) && shownLeft.get(p.id) === now)
            continue;
        if (!shownLeft.has(p.id)) {
            // After a restart, remember what the card shows instead of redrawing every poll at once.
            shownLeft.set(p.id, now);
            continue;
        }
        scheduleRefresh(client, p.id, 200);
    }
}

/* ---------------------------------------------------------------- voting */

const canManage = (interaction, poll) => interaction.user.id === poll.hostId
    || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages));

const ephemeral = (text) => ({ content: text, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

/** A private copy of the card with this person's picks outlined, plus a line of text. */
async function privateCard(poll, votes, selected, text, { reveal = false } = {}) {
    const name = `poll-${poll.id}-you.png`;
    const png = await cardFor(poll, votes, { selected, reveal });
    return {
        components: [
            new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${name}`).setDescription(altText(poll, votes))),
            new TextDisplayBuilder().setContent(text),
        ],
        files: [new AttachmentBuilder(png, { name })],
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
    };
}

/**
 * Sends a private card. A deferred reply cannot become a Components V2 message on edit, so after a
 * defer it goes out as the follow-up (Discord turns the first follow-up into the reply itself).
 */
async function answer(interaction, body) {
    if (interaction.deferred || interaction.replied)
        return interaction.followUp(body);
    return interaction.reply(body);
}

export async function onVote(client, interaction, poll, index) {
    if (poll.status !== 'open')
        return interaction.reply(ephemeral('This poll has ended.'));
    if (!Number.isInteger(index) || index < 0 || index >= poll.options.length)
        return interaction.reply(ephemeral('That answer is not on this poll any more.'));
    const s = poll.settings ?? {};
    if (s.roleId && !interaction.member?.roles?.cache?.has(s.roleId))
        return interaction.reply(ephemeral(`Only <@&${s.roleId}> can vote on this poll.`));
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const before = (await store.vote(poll.id, interaction.user.id)) ?? [];
    const label = (i) => `**${poll.options[i].label}**`;
    let after;
    let said;
    if (poll.kind === 'multi') {
        const max = s.maxChoices || poll.options.length;
        if (before.includes(index)) {
            if (s.allowChange === false)
                return answer(interaction, await privateCard(poll, await store.votes(poll.id), before, 'Your votes are locked in on this poll.'));
            after = before.filter((c) => c !== index);
            said = `Took your vote off ${label(index)}.`;
        }
        else {
            if (before.length && s.allowChange === false)
                return answer(interaction, await privateCard(poll, await store.votes(poll.id), before, 'Your votes are locked in on this poll.'));
            if (before.length >= max)
                return answer(interaction, await privateCard(poll, await store.votes(poll.id), before, `You can pick up to ${max}. Tap one of yours to take it off first.`));
            after = [...before, index].sort((a, b) => a - b);
            said = `Added your vote for ${label(index)}.`;
        }
    }
    else {
        if (before[0] === index)
            return answer(interaction, await privateCard(poll, await store.votes(poll.id), before, `You already voted for ${label(index)}.`));
        if (before.length && s.allowChange === false)
            return answer(interaction, await privateCard(poll, await store.votes(poll.id), before, `Your vote is locked in on ${label(before[0])}.`));
        after = [index];
        said = before.length ? `Changed your vote to ${label(index)}.` : `You voted for ${label(index)}.`;
    }
    if (after.length)
        await store.saveVote(poll.id, interaction.user.id, after);
    else
        await store.dropVote(poll.id, interaction.user.id);
    if (poll.kind === 'quiz')
        said = `Locked in ${label(index)}. You will see if it was right when the poll ends.`;
    else if (s.hideResults)
        said += ' Results show when the poll ends.';
    scheduleRefresh(client, poll.id);
    return answer(interaction, await privateCard(poll, await store.votes(poll.id), after, `-# ${said}`));
}

async function onRemove(client, interaction, poll) {
    if (poll.status !== 'open')
        return interaction.reply(ephemeral('This poll has ended.'));
    if (poll.settings?.allowChange === false)
        return interaction.reply(ephemeral('Votes on this poll cannot be taken back.'));
    const before = await store.vote(poll.id, interaction.user.id);
    if (!before?.length)
        return interaction.reply(ephemeral('You have not voted on this poll.'));
    await store.dropVote(poll.id, interaction.user.id);
    scheduleRefresh(client, poll.id);
    return interaction.reply(ephemeral('Your vote is gone.'));
}

async function onVoters(interaction, poll) {
    if (poll.settings?.anonymous)
        return interaction.reply(ephemeral('This poll is anonymous.'));
    if (poll.settings?.hideResults && poll.status === 'open' && !canManage(interaction, poll))
        return interaction.reply(ephemeral('Who voted for what shows when the poll ends.'));
    const votes = await store.votes(poll.id);
    const t = tally(poll, votes);
    const blocks = poll.options.map((o, i) => {
        const ids = votes.filter((v) => (v.choices ?? []).includes(i)).map((v) => `<@${v.userId}>`);
        const shown = ids.slice(0, 40).join(' ');
        return `**${o.label.slice(0, 80)}** · ${votesText(t.counts[i])}\n${shown || '-# Nobody'}${ids.length > 40 ? ` and ${ids.length - 40} more` : ''}`;
    });
    let text = `### ${icon('gi_users')} Voters\n${blocks.join('\n\n')}`;
    if (text.length > 3900)
        text = `${text.slice(0, 3890)}…`;
    return interaction.reply({
        components: [new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(text))],
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
    });
}

async function onResults(interaction, poll) {
    if (!canManage(interaction, poll))
        return interaction.reply(ephemeral('The results show when the poll ends. Only the person who made it and moderators can peek.'));
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const votes = await store.votes(poll.id);
    return answer(interaction, await privateCard(poll, votes, [], '-# Only you can see these results.', { reveal: true }));
}

async function onEnd(client, interaction, poll) {
    if (poll.status !== 'open')
        return interaction.reply(ephemeral('This poll has already ended.'));
    if (!canManage(interaction, poll))
        return interaction.reply(ephemeral('Only the person who made this poll, or someone with Manage Messages, can end it.'));
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await endPoll(client, poll.id);
    return interaction.editReply({ content: 'Poll ended.' });
}

/* ------------------------------------------------------------- the builder */

/** Drafts from `/poll config`, by id. They live for 30 minutes after the last change. */
const drafts = new Map();
const DRAFT_TTL = 30 * 60_000;

function newDraft(userId, guildId, channelId) {
    let id;
    do
        id = Math.random().toString(36).slice(2, 10);
    while (drafts.has(id));
    const d = {
        id, userId, guildId, channelId, kind: 'single', question: '', options: [],
        durationMs: LIMITS.defaultMs, settings: { ...DEFAULTS }, multiselect: false, touched: Date.now(),
    };
    drafts.set(id, d);
    return d;
}

function sweepDrafts() {
    const cutoff = Date.now() - DRAFT_TTL;
    for (const [id, d] of drafts)
        if (d.touched < cutoff)
            drafts.delete(id);
}

/** The options the preview shows: the kind's own, what was typed, or two placeholders. */
function draftOptions(d) {
    const fixed = fixedOptions(d.kind);
    if (fixed)
        return fixed;
    if (d.options.length)
        return d.options.map((label) => ({ label }));
    return [{ label: 'First answer' }, { label: 'Second answer' }];
}

const onOff = (on) => (on ? 'on' : 'off');
/** A select option's emoji has to be an object, not the `<:name:id>` text. */
function emojiObject(value) {
    const custom = String(value).match(/^<(a?):(\w+):(\d+)>$/);
    return custom ? { id: custom[3], name: custom[2], animated: custom[1] === 'a' } : { name: String(value) };
}

/** The builder panel: a live preview and every setting as a menu or a button. */
export async function builderPanel(d, { note = null } = {}) {
    const preview = {
        id: 0, status: 'open', kind: d.kind === 'discord' ? (d.multiselect ? 'multi' : 'single') : d.kind,
        question: d.question || 'Your question goes here',
        options: draftOptions(d),
        settings: d.kind === 'discord' ? { ...DEFAULTS } : forced(d.kind, d.settings),
        endsAt: d.durationMs ? new Date(Date.now() + d.durationMs) : null,
    };
    const name = 'poll-preview.png';
    const png = await cardFor(preview, []);
    const b = (action, ...args) => cid.build(NS, action, d.id, ...args);
    const native = d.kind === 'discord';
    const s = d.settings;

    const answersLine = fixedOptions(d.kind)
        ? `-# Answers: ${d.kind === 'yesno' ? 'Yes, No' : '1 to 5 stars'}`
        : d.options.length ? `-# ${d.options.length} answers` : '-# No answers yet';
    const container = new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${icon('gi_stats')} Poll builder\nPick a type, write the question and answers, change anything below, then post it.`))
        .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${name}`).setDescription('Preview of the poll')))
        .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
        .addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(b('bt')).setPlaceholder('Poll type')
            .addOptions(Object.entries(KINDS).map(([value, k]) => ({ label: k.label, value, description: k.description, emoji: emojiObject(icon(k.icon)), default: value === d.kind })))))
        .addSectionComponents(new SectionBuilder()
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(`**${d.question ? d.question.slice(0, 200) : 'No question yet'}**\n${answersLine} • ${lengthText(d.durationMs)}`))
            .setButtonAccessory(grey(b('be'), d.question ? 'Edit' : 'Write it', 'gi_text')));

    if (native) {
        container.addActionRowComponents(new ActionRowBuilder().addComponents(
            grey(b('bx', 'multiselect'), `More than one answer: ${onOff(d.multiselect)}`, 'gi_numbers'),
        ));
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent("-# Discord's own poll: Discord counts the votes, so only the question, answers, length and the ping apply."));
    }
    else {
        container.addActionRowComponents(new ActionRowBuilder().addComponents(
            grey(b('bx', 'anonymous'), `Anonymous: ${onOff(s.anonymous)}`, 'gi_privacy'),
            grey(b('bx', 'hideResults'), `Results: ${s.hideResults ? 'at the end' : 'live'}`, 'gi_eye_off'),
            grey(b('bx', 'allowChange'), `Change votes: ${onOff(d.kind !== 'quiz' && s.allowChange)}`, 'gi_reset', { disabled: d.kind === 'quiz' }),
            grey(b('bx', 'announce'), `Announce result: ${onOff(s.announce)}`, 'gi_bell'),
            grey(b('bx', 'thread'), `Thread: ${onOff(s.thread)}`, 'gi_chat'),
        ));
        if (d.kind === 'multi') {
            const n = draftOptions(d).length;
            container.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(b('bmax')).setPlaceholder('Most answers one person can pick')
                .addOptions([{ label: 'Any number of answers', value: '0', default: !s.maxChoices }, ...Array.from({ length: Math.max(0, n - 1) }, (_, i) => ({
                    label: `Up to ${i + 1} answer${i ? 's' : ''}`, value: String(i + 1), default: s.maxChoices === i + 1,
                }))])));
        }
        if (d.kind === 'quiz') {
            const opts = d.options.length >= 2 ? d.options : null;
            container.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(b('bans'))
                .setPlaceholder(opts ? 'Which answer is right?' : 'Write the answers first, then pick the right one').setDisabled(!opts)
                .addOptions((opts ?? ['…']).map((label, i) => ({ label: `${i + 1}. ${label}`.slice(0, 100), value: String(i), default: s.answer === i })))));
        }
        const who = new RoleSelectMenuBuilder().setCustomId(b('brole')).setPlaceholder('Who can vote: everyone').setMinValues(0).setMaxValues(1);
        if (s.roleId)
            who.setDefaultRoles(s.roleId);
        container.addActionRowComponents(new ActionRowBuilder().addComponents(who));
    }
    const ping = new RoleSelectMenuBuilder().setCustomId(b('bping')).setPlaceholder('Ping a role when it is posted: nobody').setMinValues(0).setMaxValues(1);
    if (s.pingRoleId)
        ping.setDefaultRoles(s.pingRoleId);
    const where = new ChannelSelectMenuBuilder().setCustomId(b('bch')).setPlaceholder('Post in this channel')
        .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(0).setMaxValues(1);
    if (d.channelId)
        where.setDefaultChannels(d.channelId);
    container
        .addActionRowComponents(new ActionRowBuilder().addComponents(ping))
        .addActionRowComponents(new ActionRowBuilder().addComponents(where))
        .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));
    if (note)
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${note}`));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
        grey(b('bpost'), 'Post poll', 'gi_done'),
        grey(b('bstop'), 'Cancel', 'gi_trash'),
    ));
    return {
        components: [container], files: [new AttachmentBuilder(png, { name })], attachments: [],
        flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] },
    };
}

/** Opens the builder. `reply(body)` sends it (privately on slash). Prefilled from `/poll config` options. */
export async function openBuilder({ userId, guildId, channelId, prefill = {} }) {
    sweepDrafts();
    const d = newDraft(userId, guildId, channelId);
    Object.assign(d, {
        kind: prefill.kind && KINDS[prefill.kind] ? prefill.kind : d.kind,
        question: (prefill.question ?? '').slice(0, LIMITS.question),
        options: (prefill.options ?? []).slice(0, LIMITS.options),
    });
    return builderPanel(d);
}

function builderModal(d) {
    const text = (id, label, { value = '', placeholder = '', max, paragraph = false, required = false } = {}) => {
        const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
            .setRequired(required).setMaxLength(max);
        if (value)
            t.setValue(String(value).slice(0, max));
        if (placeholder)
            t.setPlaceholder(placeholder);
        return new ActionRowBuilder().addComponents(t);
    };
    const rows = [text('question', 'Question', { value: d.question, placeholder: 'Movie night this Friday?', max: LIMITS.question, required: true })];
    if (!fixedOptions(d.kind))
        rows.push(text('options', 'Answers, one per line (2 to 10)', { value: d.options.join('\n'), placeholder: 'Shrek\nCars\n🎬 Up', max: 1000, paragraph: true }));
    rows.push(text('duration', 'How long: 30m, 24h, 3d (or none)', {
        value: d.durationMs === null ? 'none' : lengthShort(d.durationMs), placeholder: '24h', max: 20,
    }));
    return new ModalBuilder().setCustomId(cid.build(NS, 'bm', d.id)).setTitle('Question and answers').addComponents(...rows);
}

function lengthShort(ms) {
    const d = Math.floor(ms / 86_400_000);
    const h = Math.floor((ms % 86_400_000) / 3_600_000);
    const m = Math.round((ms % 3_600_000) / 60_000);
    return `${d ? `${d}d` : ''}${h ? `${h}h` : ''}${m && !d ? `${m}m` : ''}` || '1h';
}

async function onBuilder(client, interaction, action, d) {
    d.touched = Date.now();
    const s = d.settings;
    const redraw = async (note) => interaction.update(await builderPanel(d, { note }));
    switch (action) {
        case 'bt': {
            const kind = interaction.values?.[0];
            if (!KINDS[kind])
                return redraw();
            d.kind = kind;
            if (kind === 'quiz')
                s.hideResults = true;
            if (kind === 'discord' && d.durationMs === null)
                d.durationMs = LIMITS.defaultMs;
            return redraw(fixedOptions(kind) ? 'This type comes with its own answers.' : null);
        }
        case 'be':
            return interaction.showModal(builderModal(d));
        case 'bm': {
            const field = (name) => {
                try {
                    return interaction.fields.getTextInputValue(name);
                }
                catch {
                    return null;
                }
            };
            d.question = (field('question') ?? d.question).trim().slice(0, LIMITS.question);
            const rawOptions = field('options');
            if (rawOptions !== null)
                d.options = splitOptions(rawOptions).slice(0, LIMITS.options);
            let note = null;
            const rawLength = field('duration');
            try {
                d.durationMs = readDuration(rawLength, { native: d.kind === 'discord' });
            }
            catch (err) {
                note = `${err.message} Kept ${lengthText(d.durationMs).toLowerCase()}.`;
            }
            if (s.answer !== null && s.answer >= d.options.length)
                s.answer = null;
            if (s.maxChoices && s.maxChoices >= d.options.length)
                s.maxChoices = 0;
            if (splitOptions(rawOptions).length > LIMITS.options)
                note = 'Only the first 10 answers were kept.';
            return interaction.isFromMessage?.() ? redraw(note) : interaction.reply(ephemeral('Saved. Open `/poll config` again to see it.'));
        }
        case 'bx': {
            const key = interaction.customId.split(':').pop();
            if (key === 'multiselect')
                d.multiselect = !d.multiselect;
            else if (key in DEFAULTS && typeof DEFAULTS[key] === 'boolean')
                s[key] = !s[key];
            return redraw();
        }
        case 'bmax':
            s.maxChoices = Number(interaction.values?.[0]) || 0;
            return redraw();
        case 'bans':
            s.answer = Number(interaction.values?.[0]);
            return redraw();
        case 'brole':
            s.roleId = interaction.values?.[0] ?? null;
            return redraw();
        case 'bping':
            s.pingRoleId = interaction.values?.[0] ?? null;
            return redraw();
        case 'bch':
            d.channelId = interaction.values?.[0] ?? interaction.channelId;
            return redraw();
        case 'bstop':
            drafts.delete(d.id);
            return interaction.update({
                components: [new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent('-# Poll builder closed. Nothing was posted.'))],
                files: [], attachments: [], flags: MessageFlags.IsComponentsV2,
            });
        case 'bpost': {
            let spec;
            try {
                spec = validatePoll({
                    kind: d.kind, question: d.question, options: d.options,
                    settings: d.kind === 'discord' ? { pingRoleId: s.pingRoleId, multiselect: d.multiselect } : s,
                    durationMs: d.durationMs,
                });
                if (d.kind === 'discord')
                    spec.settings = { ...spec.settings, pingRoleId: s.pingRoleId, multiselect: d.multiselect };
            }
            catch (err) {
                return redraw(`${err.message}${err.hint ? ` ${err.hint}` : ''}`);
            }
            const guild = interaction.guild;
            const channel = guild.channels.cache.get(d.channelId) ?? interaction.channel;
            try {
                await interaction.deferUpdate();
                const { message } = await postPoll(client, { channel, guild, member: interaction.member, hostId: interaction.user.id, spec });
                drafts.delete(d.id);
                const done = new ContainerBuilder().addSectionComponents(new SectionBuilder()
                    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${icon('gi_done')} **Poll posted** in <#${channel.id}>.\n-# ${KINDS[spec.kind].label} • ${lengthText(spec.durationMs)}`))
                    .setButtonAccessory(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Open').setURL(message.url)));
                return interaction.editReply({ components: [done], files: [], attachments: [], flags: MessageFlags.IsComponentsV2 });
            }
            catch (err) {
                const why = err?.code === 50013 ? 'rival is missing a permission in that channel.' : `${err?.message ?? 'That could not be posted.'}${err?.hint ? ` ${err.hint}` : ''}`;
                return interaction.editReply(await builderPanel(d, { note: why }));
            }
        }
        default:
            return redraw();
    }
}

/* --------------------------------------------------------------- wiring */

export function registerPolls(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, ...args]) {
            if (action.startsWith('b')) {
                const d = drafts.get(args[0]);
                if (!d) {
                    if (interaction.isModalSubmit())
                        return interaction.reply(ephemeral('That poll builder timed out. Run `/poll config` again.'));
                    return interaction.reply(ephemeral('That poll builder timed out. Run `/poll config` again.'));
                }
                if (interaction.user.id !== d.userId)
                    return interaction.reply(ephemeral('This is someone else\'s poll builder. Run `/poll config` for your own.'));
                return onBuilder(client, interaction, action, d);
            }
            const poll = await store.get(Number(args[0]));
            if (!poll)
                return interaction.reply(ephemeral('That poll is gone.'));
            switch (action) {
                case 'v':
                    return onVote(client, interaction, poll, Number(args[1]));
                case 'rm':
                    return onRemove(client, interaction, poll);
                case 'who':
                    return onVoters(interaction, poll);
                case 'res':
                    return onResults(interaction, poll);
                case 'end':
                    return onEnd(client, interaction, poll);
                default:
                    return interaction.reply(ephemeral('That button is not supported any more.'));
            }
        },
    });
}

/** `/poll end`: a message link or ID, or the newest open poll in this channel. */
export async function findPoll(ctx, input) {
    const raw = String(input ?? '').trim();
    const id = raw.match(/(\d{17,20})\/?$/)?.[1] ?? null;
    const poll = id ? await store.byMessage(id) : await store.latestOpen(ctx.channel.id);
    if (!poll || poll.guildId !== ctx.guild.id)
        throw new NotFoundError(id ? 'That message is not a rival poll.' : 'No poll is running in this channel.', id ? undefined : 'Give the poll\'s message link.');
    return poll;
}
