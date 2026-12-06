/**
 * Staff applications (`,apply`, and `/ticket apply …` for slash: bounty is at Discord's 100 slash commands).
 *
 * A server makes one or more application forms ("Staff", "Moderator", "Partner") and picks how people
 * fill one in:
 *   form     Discord's own pop-up form: five questions a page, up to five pages
 *   dm       bounty asks the questions one at a time in DMs, and they reply
 *   ticket   bounty opens a private channel and asks the questions there; reviewers can read along,
 *            and talk to them afterwards (an interview)
 * A finished application goes to the form's log channel as a card with every answer and Accept / Deny.
 * Accepting or denying asks for a reason, gives the form's roles on accept, DMs the person the result
 * and the reason (unless that is turned off), and marks the card. A ticket form without a log channel
 * is reviewed in the ticket itself.
 *
 * Who can apply: the form is open, they have its required role (if one is set), their account and
 * their time in the server are old enough, nothing of theirs is waiting for this form, and their last
 * denial is older than the cooldown.
 *
 * Who can review: the server owner, Manage Server, or one of the form's reviewer roles.
 *
 * `,apply config` is a panel like `,poll config` where every setting is a menu or a button, saved as
 * it changes. `,apply panel` posts the Apply button for a form.
 *
 * An application being filled in is a row with status in_progress. DM and ticket ones time out after
 * the form's minutes per question without an answer, form ones 30 minutes after a page (the sweep).
 */
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, ContainerBuilder,
    Events, FileBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, RoleSelectMenuBuilder, SectionBuilder, SeparatorBuilder,
    SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle, ThumbnailBuilder,
} from 'discord.js';
import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { emoji as icon } from '../../core/emoji.js';
import { logger } from '../../core/logger.js';
import { db, schema } from '../../db/index.js';

const NS = 'app';
/** Something the person should be told, as it is. */
export class ApplyError extends Error {
}

export const MODES = {
    form: { label: 'Pop-up form', description: "Discord's own form, five questions a page", icon: 'gi_list', fallback: '📋' },
    dm: { label: 'DMs with rival', description: 'rival asks each question in DMs', icon: 'gi_chat', fallback: '💬' },
    ticket: { label: 'Ticket', description: 'A private channel where rival asks each question', icon: 'ticket', fallback: '🎫' },
};
export const LIMITS = {
    forms: 10, questions: 25, question: 300, perPage: 5, answer: 1000, chatAnswer: 1500,
    title: 80, description: 1000, reason: 500, label: 45,
};
/** How long a half-filled pop-up form is kept between pages. */
const FORM_MINUTES = 30;
/** Every new form starts with these, so it works straight away and shows how questions look. */
export const STARTER = [
    { text: 'How old are you?', optional: false },
    { text: 'What time zone are you in?', optional: false },
    { text: 'Why do you want to join the staff team?', optional: false },
    { text: 'Have you been staff in another server? Tell us about it.', optional: true },
    { text: 'How many hours a week could you be active?', optional: false },
];

/* ------------------------------------------------------------------ small helpers */

const A = schema.applications;
const F = schema.applicationForms;
const SNOWFLAKE = /^\d{17,20}$/;
const DAY = 86_400_000;
const V2 = MessageFlags.IsComponentsV2;
const text = (s) => new TextDisplayBuilder().setContent(String(s).slice(0, 4000));
const rule = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small);
const row = (...items) => new ActionRowBuilder().addComponents(...items);
const v2 = (container, extra = {}) => ({ components: [container], flags: V2, allowedMentions: { parse: [] }, ...extra });
const quiet = (content) => ({ content: String(content).slice(0, 2000), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
const clip = (s, n) => {
    const t = String(s ?? '');
    return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const ts = (at, style = 'R') => `<t:${Math.floor(new Date(at).getTime() / 1000)}:${style}>`;
const madeAt = (id) => {
    try {
        return Number((BigInt(id) >> 22n) + 1420070400000n);
    }
    catch {
        return Date.now();
    }
};
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** Headings typed in an answer would take over the card: they are shown as plain text instead. */
const tame = (s) => String(s ?? '').replace(/^(\s*)(#{1,3}\s|-#\s)/gm, '$1\\$2');
const titleCase = (s) => s.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
/** A form's name, the way people type it: `staff`, `mod-team`. */
export const slug = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
function button(id, label, iconName = null, style = ButtonStyle.Secondary, fallback = null) {
    const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
    const e = iconName ? icon(iconName, fallback ?? undefined) : '';
    if (e)
        b.setEmoji(e);
    return b;
}
/** A select option's emoji has to be an object, not the `<:name:id>` text. */
function emojiObject(value) {
    if (!value)
        return undefined;
    const custom = String(value).match(/^<(a?):(\w+):(\d+)>$/);
    return custom ? { id: custom[3], name: custom[2], animated: custom[1] === 'a' } : { name: String(value) };
}
const pageCount = (form) => Math.max(1, Math.ceil(form.questions.length / LIMITS.perPage));

/* ------------------------------------------------------------------ questions */

/**
 * One question a line. Numbers and bullets at the start are dropped, and "(optional)" anywhere in a
 * line makes it optional. At most 25 questions of 300 characters.
 */
export function parseQuestions(raw) {
    const out = [];
    for (let line of String(raw ?? '').split('\n')) {
        line = line.replace(/^\s*(?:\d{1,2}\s*[.):-]|[-*•])\s*/, '').trim();
        let optional = false;
        line = line.replace(/\s*\((?:optional|opt)\)\s*/gi, () => {
            optional = true;
            return ' ';
        }).trim();
        if (!line)
            continue;
        out.push({ text: line.slice(0, LIMITS.question), optional });
        if (out.length >= LIMITS.questions)
            break;
    }
    return out;
}
export const questionsText = (qs) => qs.map((q) => `${q.text}${q.optional ? ' (optional)' : ''}`).join('\n');

/* ------------------------------------------------------------------ forms */

export async function listForms(guildId) {
    return db.select().from(F).where(eq(F.guildId, guildId)).orderBy(asc(F.id));
}
export async function formById(id) {
    const n = Number(id);
    if (!Number.isInteger(n) || n < 1)
        return null;
    const [form] = await db.select().from(F).where(eq(F.id, n)).limit(1);
    return form ?? null;
}
/** A form by its name, number or title. No name: the server's only form, if it has just one. */
export async function findForm(guildId, ref) {
    const forms = await listForms(guildId);
    const r = String(ref ?? '').trim().toLowerCase();
    if (!r)
        return { form: forms.length === 1 ? forms[0] : null, forms };
    const form = forms.find((f) => f.name === slug(r) || String(f.id) === r.replace(/^#/, '') || f.title.toLowerCase() === r) ?? null;
    return { form, forms };
}
export async function createForm(guildId, { name, title = '', by = null } = {}) {
    const forms = await listForms(guildId);
    if (forms.length >= LIMITS.forms)
        throw new ApplyError(`A server can have ${LIMITS.forms} application forms. Delete one first.`);
    const n = slug(name || title);
    if (!n)
        throw new ApplyError('Give it a name made of letters or numbers, like `staff`.');
    if (forms.some((f) => f.name === n))
        throw new ApplyError(`There is already a form called \`${n}\`.`);
    const [form] = await db.insert(F).values({
        guildId, name: n, title: String(title || `${titleCase(n)} application`).trim().slice(0, LIMITS.title),
        questions: STARTER, createdBy: by,
    }).returning();
    return form;
}
export async function saveForm(id, patch) {
    const [form] = await db.update(F).set({ ...patch, updatedAt: new Date() }).where(eq(F.id, id)).returning();
    return form ?? null;
}
export async function deleteForm(form) {
    const going = await db.select().from(A).where(and(eq(A.formId, form.id), eq(A.status, 'in_progress')));
    for (const app of going)
        forget(app);
    await db.delete(A).where(eq(A.formId, form.id));
    await db.delete(F).where(eq(F.id, form.id));
}
/** What stops a form being used yet, in a few words each. */
export function problemsOf(form) {
    const out = [];
    if (!form.questions.length)
        out.push('no questions');
    if (!form.logChannelId && form.mode !== 'ticket')
        out.push('no log channel');
    return out;
}

/* ------------------------------------------------------------------ who may */

const isManager = (member) => Boolean(member && (member.id === member.guild?.ownerId || member.permissions?.has?.(PermissionFlagsBits.ManageGuild)));
/** The server owner, Manage Server, or one of the form's reviewer roles. */
export const isReviewer = (member, form) => isManager(member) || (form?.reviewerRoleIds ?? []).some((id) => member?.roles?.cache?.has?.(id));
export { isManager };

/**
 * Whether this member may start this form now. `{ error }` says why not; `{ ok, restart }` carries a
 * half-filled pop-up form of theirs, which starting again replaces.
 */
export async function eligibility(member, form, now = Date.now()) {
    if (!form.open)
        return { error: `Applications for **${form.title}** are closed right now.` };
    if (!form.questions.length)
        return { error: `**${form.title}** has no questions yet, so it can't be filled in. Ask a staff member to finish setting it up.` };
    if (!form.logChannelId && form.mode !== 'ticket')
        return { error: `**${form.title}** isn't finished: staff haven't picked where applications go yet.` };
    if (form.requiredRoleId && !member.roles?.cache?.has?.(form.requiredRoleId))
        return { error: `You need the <@&${form.requiredRoleId}> role to apply for **${form.title}**.` };
    if (form.minAccountDays > 0) {
        const at = madeAt(member.id) + form.minAccountDays * DAY;
        if (at > now)
            return { error: `Your Discord account needs to be ${days(form.minAccountDays)} old to apply for **${form.title}**. You can apply ${ts(at)}.` };
    }
    if (form.minMemberDays > 0) {
        const at = (member.joinedTimestamp ?? now) + form.minMemberDays * DAY;
        if (at > now)
            return { error: `You need to have been in the server for ${days(form.minMemberDays)} to apply for **${form.title}**. You can apply ${ts(at)}.` };
    }
    const mine = await db.select().from(A).where(and(eq(A.formId, form.id), eq(A.userId, member.id))).orderBy(desc(A.id)).limit(20);
    if (mine.some((a) => a.status === 'pending'))
        return { error: `Your application for **${form.title}** is waiting for staff. You'll hear back${form.dmResult ? ' in DMs' : ''} once they've decided.` };
    const going = mine.find((a) => a.status === 'in_progress') ?? null;
    if (going?.mode === 'dm')
        return { error: `You're already applying for **${form.title}** in DMs. Answer there, or type **cancel** in your DMs with rival to stop.` };
    if (going?.mode === 'ticket' && going.ticketChannelId)
        return { error: `You already have an application open: <#${going.ticketChannelId}>` };
    const denied = mine.find((a) => a.status === 'denied');
    if (denied?.decidedAt && form.cooldownHours > 0) {
        const at = new Date(denied.decidedAt).getTime() + form.cooldownHours * 3_600_000;
        if (at > now)
            return { error: `Your last application for **${form.title}** was denied ${ts(denied.decidedAt)}. You can apply again ${ts(at)}.` };
    }
    if (form.mode === 'dm') {
        const other = await db.select().from(A).where(and(eq(A.userId, member.id), eq(A.status, 'in_progress'), eq(A.mode, 'dm'))).limit(1);
        if (other.length)
            return { error: 'You are already filling in another application in your DMs with rival. Finish it, or type **cancel** there, first.' };
    }
    return { ok: true, restart: going };
}

/* ------------------------------------------------------------------ applications */

export async function appById(id) {
    const n = Number(id);
    if (!Number.isInteger(n) || n < 1)
        return null;
    const [app] = await db.select().from(A).where(eq(A.id, n)).limit(1);
    return app ?? null;
}
/** Someone's newest application waiting for staff in this server, for `,apply accept @user`. */
export async function pendingOf(guildId, userId) {
    const [app] = await db.select().from(A).where(and(eq(A.guildId, guildId), eq(A.userId, userId), eq(A.status, 'pending'))).orderBy(desc(A.id)).limit(1);
    return app ?? null;
}
export async function historyOf(guildId, userId, limit = 15) {
    return db.select().from(A).where(and(eq(A.guildId, guildId), eq(A.userId, userId))).orderBy(desc(A.id)).limit(limit);
}
export async function countWaiting(formId) {
    return (await db.select().from(A).where(and(eq(A.formId, formId), eq(A.status, 'pending')))).length;
}

/** Who is answering where: a DM application by the person, a ticket one by its channel. */
const dmActive = new Map();
const ticketActive = new Map();
function track(app) {
    if (app.status !== 'in_progress')
        return;
    if (app.mode === 'dm')
        dmActive.set(app.userId, app.id);
    if (app.mode === 'ticket' && app.ticketChannelId)
        ticketActive.set(app.ticketChannelId, app.id);
}
function forget(app) {
    if (dmActive.get(app.userId) === app.id)
        dmActive.delete(app.userId);
    if (app.ticketChannelId && ticketActive.get(app.ticketChannelId) === app.id)
        ticketActive.delete(app.ticketChannelId);
}
/** Two quick answers must not both be saved as the same question: one at a time per application. */
const locks = new Map();
function serial(id, fn) {
    const run = (locks.get(id) ?? Promise.resolve()).then(() => fn());
    const tail = run.catch(() => undefined);
    locks.set(id, tail);
    void tail.then(() => {
        if (locks.get(id) === tail)
            locks.delete(id);
    });
    return run;
}
function closeLater(channel, ms) {
    const timer = setTimeout(() => void channel.delete('Application closed').catch(() => undefined), ms);
    timer.unref?.();
}

/* ------------------------------------------------------------------ starting */

const STATUS_WORD = { accepted: 'accepted', denied: 'denied', cancelled: 'cancelled', expired: 'timed out', pending: 'sent', in_progress: 'started' };

/** The first message in DMs or the ticket: what this is and how to answer. */
function introCard(form, guild, where, { userId = null, appId = null } = {}) {
    const n = form.questions.length;
    const c = new ContainerBuilder().addTextDisplayComponents(text([
        `### ${icon('file', '📝')} ${form.title}${where === 'dm' ? ` · ${guild.name}` : ''}`,
        userId ? `<@${userId}>` : null,
        `${plural(n, 'question')}. Answer each one with a message ${where === 'dm' ? 'here' : 'in this channel'}, one at a time.`,
        `-# You have ${plural(form.questionMinutes, 'minute')} for each question. Type **cancel** to stop.${form.questions.some((q) => q.optional) ? ' Type **skip** to leave an optional question blank.' : ''}`,
    ].filter(Boolean).join('\n')));
    if (where === 'ticket' && appId)
        c.addActionRowComponents(row(button(cid.build(NS, 'cx', appId), 'Cancel application', 'cross2', ButtonStyle.Secondary, '✖️')));
    return v2(c, where === 'ticket' && userId ? { allowedMentions: { users: [userId] } } : {});
}
function questionMessage(form, i) {
    const q = form.questions[i];
    return { content: `**Question ${i + 1} of ${form.questions.length}**${q.optional ? ' · optional' : ''}\n${q.text}`, allowedMentions: { parse: [] } };
}

/** DMs or a ticket. Returns what to tell them; throws ApplyError when it can't start. */
export async function startChat(client, guild, member, form) {
    if (form.mode === 'dm')
        return startDm(client, guild, member, form);
    if (form.mode === 'ticket')
        return startTicket(client, guild, member, form);
    throw new ApplyError('That form is filled in with a pop-up: press its Apply button.');
}
async function startDm(client, guild, member, form) {
    const [app] = await db.insert(A).values({ guildId: guild.id, formId: form.id, userId: member.id, mode: 'dm', status: 'in_progress', step: 0, answers: [] }).returning();
    try {
        const dm = await (member.user ?? member).createDM();
        await dm.send(introCard(form, guild, 'dm'));
        await dm.send(questionMessage(form, 0));
    }
    catch {
        await db.delete(A).where(eq(A.id, app.id)).catch(() => undefined);
        throw new ApplyError("I couldn't DM you. Turn on direct messages for this server (tap the server's name, then Privacy Settings), then try again.");
    }
    track(app);
    return `Check your DMs: I've sent you the first question for **${form.title}**.`;
}
async function startTicket(client, guild, member, form) {
    const me = guild.members.me;
    if (!me?.permissions?.has(PermissionFlagsBits.ManageChannels))
        throw new ApplyError('rival needs the Manage Channels permission to open application tickets. Tell a staff member.');
    const [app] = await db.insert(A).values({ guildId: guild.id, formId: form.id, userId: member.id, mode: 'ticket', status: 'in_progress', step: 0, answers: [] }).returning();
    const can = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks];
    const reviewers = form.reviewerRoleIds.filter((id) => guild.roles.cache.has(id) && id !== guild.id);
    const overwrites = [
        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: member.id, allow: can },
        { id: me.id, allow: [...can, PermissionFlagsBits.ManageChannels] },
        ...reviewers.map((id) => ({ id, allow: can })),
    ];
    const category = form.ticketCategoryId && guild.channels.cache.get(form.ticketCategoryId)?.type === ChannelType.GuildCategory ? form.ticketCategoryId : undefined;
    const name = `${form.name}-${member.user?.username ?? member.id}`.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 90) || `${form.name}-${app.id}`;
    let channel;
    try {
        channel = await guild.channels.create({
            name, type: ChannelType.GuildText, parent: category, permissionOverwrites: overwrites,
            topic: `${form.title} application #${app.id} · <@${member.id}>`.slice(0, 1024),
            reason: `${form.title} application for ${member.user?.tag ?? member.user?.username ?? member.id}`,
        });
    }
    catch (err) {
        await db.delete(A).where(eq(A.id, app.id)).catch(() => undefined);
        throw new ApplyError(`I couldn't open the ticket channel: ${err.message}`);
    }
    await db.update(A).set({ ticketChannelId: channel.id }).where(eq(A.id, app.id));
    track({ ...app, ticketChannelId: channel.id });
    await channel.send(introCard(form, guild, 'ticket', { userId: member.id, appId: app.id })).catch(() => null);
    await channel.send(questionMessage(form, 0)).catch(() => null);
    return `Your application is open: <#${channel.id}>. Answer the questions there.`;
}

/** Pressing Apply (or `/ticket apply start`): opens the form, or starts in DMs or in a ticket. */
export async function applyFrom(interaction, form) {
    const check = await eligibility(interaction.member, form);
    if (check.error)
        return interaction.reply(quiet(check.error));
    if (form.mode === 'form') {
        if (check.restart)
            await db.delete(A).where(eq(A.id, check.restart.id)).catch(() => undefined);
        return interaction.showModal(formModal(form, 0, `f${form.id}`));
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
        return await interaction.editReply({ content: await startChat(interaction.client, interaction.guild, interaction.member, form), allowedMentions: { parse: [] } });
    }
    catch (err) {
        if (err instanceof ApplyError)
            return interaction.editReply({ content: err.message, allowedMentions: { parse: [] } });
        throw err;
    }
}

/* ------------------------------------------------------------------ the pop-up form */

const label = (t) => (t.length <= LIMITS.label ? t : `${t.slice(0, LIMITS.label - 1).trimEnd()}…`);
/** One page: up to five questions. `ref` is `f<form id>` for the first page, else the application id. */
export function formModal(form, page, ref) {
    const total = pageCount(form);
    const m = new ModalBuilder().setCustomId(cid.build(NS, 'm', ref, page)).setTitle(clip(total > 1 ? `${form.title} (${page + 1}/${total})` : form.title, 45));
    const from = page * LIMITS.perPage;
    form.questions.slice(from, from + LIMITS.perPage).forEach((q, k) => {
        const input = new TextInputBuilder().setCustomId(`q${from + k}`).setLabel(label(q.text)).setStyle(TextInputStyle.Paragraph)
            .setRequired(!q.optional).setMaxLength(LIMITS.answer);
        // The label holds 45 characters: a longer question is shown whole as the hint inside the box.
        if (q.text.length > LIMITS.label)
            input.setPlaceholder(clip(q.text, 100));
        m.addComponents(row(input));
    });
    return m;
}
function continueCard(form, app, next, total) {
    const left = form.questions.length - next * LIMITS.perPage;
    const c = new ContainerBuilder()
        .addTextDisplayComponents(text(`**${form.title}** · page ${next} of ${total} done\nPress **Continue** for the next ${plural(Math.min(LIMITS.perPage, left), 'question')}.\n-# Your answers are kept for ${FORM_MINUTES} minutes.`))
        .addActionRowComponents(row(
            button(cid.build(NS, 'next', app.id), 'Continue', 'gi_done', ButtonStyle.Primary, '➡️'),
            button(cid.build(NS, 'cx', app.id), 'Cancel', 'cross2', ButtonStyle.Secondary, '✖️'),
        ));
    return v2(c);
}
async function onFormPage(client, interaction, ref, pageRaw) {
    const page = Math.max(0, Number(pageRaw) || 0);
    const fromPanel = ref.startsWith('f');
    let app = null;
    let form;
    if (fromPanel) {
        form = await formById(ref.slice(1));
        if (!form || form.guildId !== interaction.guildId)
            return interaction.reply(quiet('This application no longer exists.'));
        const check = await eligibility(interaction.member, form);
        if (check.error)
            return interaction.reply(quiet(check.error));
    }
    else {
        app = await appById(ref);
        if (!app || app.userId !== interaction.user.id || app.status !== 'in_progress')
            return interaction.reply(quiet('This application timed out or was cancelled. Press Apply to start again.'));
        form = await formById(app.formId);
        if (!form)
            return interaction.reply(quiet('This application form was deleted.'));
    }
    const answers = [...(app?.answers ?? [])];
    const from = page * LIMITS.perPage;
    form.questions.slice(from, from + LIMITS.perPage).forEach((q, k) => {
        let a = '';
        try {
            a = interaction.fields.getTextInputValue(`q${from + k}`) ?? '';
        }
        catch { /* an optional box left empty */ }
        answers[from + k] = { q: q.text, a: tame(a.trim()).slice(0, LIMITS.answer) };
    });
    const total = pageCount(form);
    if (!app)
        [app] = await db.insert(A).values({ guildId: form.guildId, formId: form.id, userId: interaction.user.id, mode: 'form', status: 'in_progress', step: page + 1, answers }).returning();
    else {
        await db.update(A).set({ answers, step: page + 1, lastActivityAt: new Date() }).where(eq(A.id, app.id));
        app = { ...app, answers, step: page + 1 };
    }
    // From the Continue message: that message is updated. From a panel or a slash command: a new private reply.
    if (page + 1 < total) {
        const body = continueCard(form, app, page + 1, total);
        return fromPanel ? interaction.reply({ ...body, flags: V2 | MessageFlags.Ephemeral }) : interaction.update(body);
    }
    if (fromPanel)
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    else
        await interaction.deferUpdate();
    const sent = await submit(client, app, form, interaction.guild);
    const said = sent ? sentText(form, sent) : 'This application was already sent.';
    if (fromPanel)
        return interaction.editReply({ content: said, allowedMentions: { parse: [] } });
    return interaction.editReply(v2(new ContainerBuilder().addTextDisplayComponents(text(said))));
}
const sentText = (form, { posted, row: app }) => (posted || app.mode === 'ticket'
    ? `${icon('check2', '✅')} Your application for **${form.title}** was sent. ${form.dmResult ? "You'll get a DM when staff have decided." : 'Staff will let you know.'}`
    : `${icon('warn2', '⚠️')} Your application for **${form.title}** was saved, but I couldn't post it for staff (the log channel is gone or I can't send there). Please tell a staff member.`);

/* ------------------------------------------------------------------ answers in DMs and tickets */

async function onMessage(client, message) {
    if (message.author?.bot || message.webhookId)
        return;
    const appId = message.guildId ? ticketActive.get(message.channelId) : dmActive.get(message.author.id);
    if (!appId)
        return;
    return serial(appId, () => takeAnswer(client, appId, message));
}
async function takeAnswer(client, appId, message) {
    const app = await appById(appId);
    if (!app || app.status !== 'in_progress') {
        if (app)
            forget(app);
        else {
            dmActive.delete(message.author.id);
            ticketActive.delete(message.channelId);
        }
        return;
    }
    // In a ticket, staff talk freely: only the applicant's messages are answers.
    if (app.userId !== message.author.id)
        return;
    if (!message.guildId && app.mode !== 'dm')
        return;
    const form = await formById(app.formId);
    const guild = client.guilds.cache.get(app.guildId);
    if (!form || !guild) {
        await cancelApp(client, app, { quiet: true });
        await message.channel.send({ content: 'That application is no longer available, so it was stopped.' }).catch(() => null);
        return;
    }
    const send = (body) => message.channel.send(body).catch(() => null);
    const said = String(message.content ?? '').trim();
    if (/^cancel$/i.test(said))
        return cancelApp(client, app, { channel: message.channel });
    const q = form.questions[app.step];
    if (!q)
        return finish(client, app, form, guild, message.channel);
    const files = [...(message.attachments?.values?.() ?? [])].slice(0, 4).map((f) => f.url);
    let answer = [said, ...files].filter(Boolean).join('\n');
    if (/^skip$/i.test(said)) {
        if (!q.optional)
            return send({ content: 'This question has to be answered.', allowedMentions: { parse: [] } });
        answer = '';
    }
    else if (!answer)
        return send({ content: 'Answer with a message (text or a picture). Type **cancel** to stop.', allowedMentions: { parse: [] } });
    const answers = [...(app.answers ?? [])];
    answers[app.step] = { q: q.text, a: tame(answer).slice(0, LIMITS.chatAnswer) };
    const step = app.step + 1;
    await db.update(A).set({ answers, step, lastActivityAt: new Date() }).where(eq(A.id, app.id));
    if (step < form.questions.length)
        return send(questionMessage(form, step));
    return finish(client, { ...app, answers, step }, form, guild, message.channel);
}
async function finish(client, app, form, guild, channel) {
    const sent = await submit(client, app, form, guild);
    if (!sent)
        return;
    // A ticket gets its own note with a Close button from submit(); DMs get this.
    if (app.mode === 'dm')
        await channel.send({ content: sentText(form, sent), allowedMentions: { parse: [] } }).catch(() => null);
}

/* ------------------------------------------------------------------ sending it to staff */

/** Marks it sent and posts the card for staff. Null when it had already been sent or stopped. */
export async function submit(client, app, form, guild) {
    const answers = form.questions.map((q, i) => app.answers?.[i] ?? { q: q.text, a: '' });
    const [sent] = await db.update(A).set({ status: 'pending', answers, submittedAt: new Date(), lastActivityAt: new Date() })
        .where(and(eq(A.id, app.id), eq(A.status, 'in_progress'))).returning();
    if (!sent)
        return null;
    forget(sent);
    const ticket = sent.ticketChannelId ? guild.channels.cache.get(sent.ticketChannelId) ?? null : null;
    const target = (form.logChannelId && guild.channels.cache.get(form.logChannelId)) || ticket;
    let posted = null;
    if (target) {
        const body = await reviewMessage(client, guild, sent, form, { ping: form.pingReviewers });
        posted = await target.send(body).catch((err) => {
            logger.warn({ err: err?.message, guild: guild.id, app: sent.id }, 'applications: card not posted');
            return null;
        });
        if (posted)
            await db.update(A).set({ logChannelId: target.id, logMessageId: posted.id }).where(eq(A.id, sent.id));
    }
    if (ticket) {
        const note = `${icon('check2', '✅')} Done! Your application was sent to staff.${form.dmResult ? " You'll also get a DM when they've decided." : ''}\n-# Staff can talk to you here.`;
        await ticket.send(v2(new ContainerBuilder().addTextDisplayComponents(text(note))
            .addActionRowComponents(row(button(cid.build(NS, 'close', sent.id), 'Close ticket', 'gi_trash', ButtonStyle.Secondary, '🗑️'))))).catch(() => null);
    }
    logger.info({ guild: guild.id, form: form.id, app: sent.id, posted: Boolean(posted) }, 'application sent');
    return { row: { ...sent, logChannelId: posted ? target.id : sent.logChannelId, logMessageId: posted?.id ?? sent.logMessageId }, posted };
}

const MODE_SHORT = { form: 'a form', dm: 'DMs', ticket: 'a ticket' };
/** Water-filling: short answers are shown whole, and the long ones share what is left. */
function fairShare(lengths, room) {
    const share = lengths.map(() => 0);
    let left = room;
    const todo = lengths.map((_, i) => i).sort((a, b) => lengths[a] - lengths[b]);
    while (todo.length) {
        const each = Math.floor(left / todo.length);
        const i = todo[0];
        if (lengths[i] <= each) {
            share[i] = lengths[i];
            left -= lengths[i];
            todo.shift();
            continue;
        }
        for (const j of todo)
            share[j] = each;
        break;
    }
    return share;
}
/** The answers as text blocks for the card, within `budget` characters, and whether any were cut. */
export function answerBlocks(answers, budget = 2600) {
    const list = answers ?? [];
    // A Discord message holds 4000 characters of text in all, so with many questions even the
    // questions themselves are shortened (the file has them whole).
    const headMax = Math.max(30, Math.min(200, Math.floor((budget * 0.45) / Math.max(1, list.length)) - 8));
    let cut = list.some((x) => String(x?.q ?? '').length > headMax);
    const items = list.map((x, i) => ({ head: `**${i + 1}. ${clip(x?.q ?? `Question ${i + 1}`, headMax)}**`, body: x?.a ? x.a : '-# No answer' }));
    const fixed = items.reduce((n, it) => n + it.head.length + 2, 0);
    const share = fairShare(items.map((it) => it.body.length), Math.max(items.length * 20, budget - fixed));
    const parts = items.map((it, i) => {
        let body = it.body;
        if (body.length > share[i]) {
            body = `${body.slice(0, Math.max(0, share[i] - 1)).trimEnd()}…`;
            cut = true;
        }
        return `${it.head}\n${body}`;
    });
    const blocks = [];
    let cur = '';
    for (const p of parts) {
        if (cur && cur.length + p.length + 2 > 3800) {
            blocks.push(cur);
            cur = '';
        }
        cur = cur ? `${cur}\n\n${p}` : p;
    }
    if (cur)
        blocks.push(cur);
    return { blocks, cut };
}
/** The whole application as plain text, for the file on a card whose answers were cut. */
export function transcript(app, form, user) {
    const lines = [
        `${form.title} · application #${app.id}`,
        `From: ${user?.username ?? 'unknown'} (${app.userId})`,
        `Sent: ${new Date(app.submittedAt ?? app.createdAt).toISOString()}`,
        `Status: ${STATUS_WORD[app.status] ?? app.status}`,
        '',
    ];
    (app.answers ?? []).forEach((x, i) => lines.push(`${i + 1}. ${x?.q ?? ''}`, x?.a || '(no answer)', ''));
    return lines.join('\n');
}
function decisionText(app) {
    const word = {
        accepted: `${icon('check2', '✅')} **Accepted**`,
        denied: `${icon('cross2', '✖️')} **Denied**`,
        cancelled: '**Cancelled** by them',
        expired: '**Timed out** before it was finished',
    }[app.status] ?? `**${app.status}**`;
    const by = app.reviewerId && (app.status === 'accepted' || app.status === 'denied') ? ` by <@${app.reviewerId}>` : '';
    return [`${word}${by}${app.decidedAt ? ` ${ts(app.decidedAt)}` : ''}`, app.reason ? `**Reason:** ${app.reason}` : null].filter(Boolean).join('\n');
}
/**
 * The card staff see: who it is, how old their account is and when they joined, every answer, and
 * Accept / Deny while it waits. Answers that don't fit are cut, with the whole thing as a file.
 */
export function reviewBody({ app, form, user = null, member = null, ping = false }) {
    const c = new ContainerBuilder();
    const name = member?.displayName ?? user?.globalName ?? user?.username ?? 'Someone';
    const pinging = ping && app.status === 'pending' ? form.reviewerRoleIds.filter((id) => id !== app.guildId) : [];
    const head = [
        pinging.length ? pinging.map((id) => `<@&${id}>`).join(' ') : null,
        `### ${icon('file', '📝')} ${clip(form.title, 80)}`,
        `**${clip(name, 64).replace(/[*_~`|]/g, '')}** · <@${app.userId}>`,
        `Account made ${ts(madeAt(app.userId))} · ${member?.joinedTimestamp ? `joined ${ts(member.joinedTimestamp)}` : 'not in the server any more'}`,
        `-# #${app.id} · answered in ${MODE_SHORT[app.mode] ?? app.mode} · sent ${ts(app.submittedAt ?? app.createdAt)}`,
    ].filter(Boolean).join('\n');
    const avatar = user?.displayAvatarURL?.({ size: 128, extension: 'png' });
    if (avatar)
        c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(head)).setThumbnailAccessory(new ThumbnailBuilder().setURL(avatar)));
    else
        c.addTextDisplayComponents(text(head));
    c.addSeparatorComponents(rule());
    const { blocks, cut } = answerBlocks(app.answers);
    for (const b of blocks)
        c.addTextDisplayComponents(text(b));
    const files = [];
    if (cut) {
        const fileName = `application-${app.id}.txt`;
        files.push(new AttachmentBuilder(Buffer.from(transcript(app, form, user), 'utf8'), { name: fileName }));
        c.addTextDisplayComponents(text('-# Some answers were long, so the whole application is in this file:'));
        c.addFileComponents(new FileBuilder().setURL(`attachment://${fileName}`));
    }
    c.addSeparatorComponents(rule());
    if (app.status === 'pending') {
        const buttons = [
            button(cid.build(NS, 'acc', app.id), 'Accept', 'check2', ButtonStyle.Success, '✅'),
            button(cid.build(NS, 'den', app.id), 'Deny', 'cross2', ButtonStyle.Danger, '✖️'),
        ];
        if (app.ticketChannelId)
            buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Ticket').setURL(`https://discord.com/channels/${app.guildId}/${app.ticketChannelId}`));
        c.addActionRowComponents(row(...buttons));
    }
    else
        c.addTextDisplayComponents(text(decisionText(app)));
    return { components: [c], files, attachments: [], flags: V2, allowedMentions: { parse: [], roles: pinging } };
}
export async function reviewMessage(client, guild, app, form, { ping = false } = {}) {
    const [user, member] = await Promise.all([
        client.users.fetch(app.userId).catch(() => null),
        guild.members.fetch(app.userId).catch(() => null),
    ]);
    return reviewBody({ app, form, user, member, ping });
}
/** Redraws the staff card after something changed it from elsewhere (a command, a cancel). */
export async function refreshCard(client, app, form = null) {
    if (!app.logChannelId || !app.logMessageId)
        return;
    const guild = client.guilds.cache.get(app.guildId);
    const channel = guild?.channels.cache.get(app.logChannelId);
    const message = await channel?.messages?.fetch?.(app.logMessageId).catch(() => null);
    if (!message)
        return;
    const f = form ?? await formById(app.formId);
    if (f)
        await message.edit(await reviewMessage(client, guild, app, f)).catch(() => undefined);
}

/* ------------------------------------------------------------------ deciding */

async function giveRoles(guild, member, ids, reason) {
    const me = guild.members.me;
    const given = [];
    const failed = [];
    const fine = [];
    for (const id of ids) {
        const role = guild.roles.cache.get(id);
        const ok = role && id !== guild.id && !role.managed && me?.permissions?.has?.(PermissionFlagsBits.ManageRoles) && me.roles.highest.comparePositionTo(role) > 0;
        if (!ok)
            failed.push(id);
        else if (!member.roles.cache.has(id))
            fine.push(id);
    }
    if (fine.length) {
        try {
            await member.roles.add(fine, reason);
            given.push(...fine);
        }
        catch {
            failed.push(...fine);
        }
    }
    return { given, failed };
}
async function tellApplicant(client, app, form, guild, accept, reason) {
    const user = await client.users.fetch(app.userId).catch(() => null);
    if (!user)
        return false;
    const c = new ContainerBuilder().addTextDisplayComponents(text([
        `### ${accept ? icon('check2', '✅') : icon('cross2', '✖️')} Your application was ${accept ? 'accepted' : 'denied'}`,
        `**${form.title}** in **${guild.name}**`,
        reason ? `**Reason:** ${reason}` : '-# No reason was given.',
        !accept && form.cooldownHours > 0 ? `-# You can apply again ${ts(Date.now() + form.cooldownHours * 3_600_000)}.` : null,
    ].filter(Boolean).join('\n')));
    return user.send(v2(c)).then(() => true, () => false);
}
/**
 * Accept or deny. Only for reviewers, and only once: the row changes only while it is still waiting,
 * so two people pressing at once can't both decide. Returns notes for the reviewer (roles that could
 * not be given, DMs that were closed).
 */
export async function decide(client, { guild, appId, reviewer, accept, reason = '' }) {
    const app = await appById(appId);
    if (!app || app.guildId !== guild.id)
        throw new ApplyError('That application is not in this server.');
    const form = await formById(app.formId);
    if (!form)
        throw new ApplyError('That application form was deleted.');
    if (!isReviewer(reviewer, form))
        throw new ApplyError(`Only staff who review **${form.title}** applications can accept or deny them.`);
    if (app.status !== 'pending')
        throw new ApplyError(app.status === 'in_progress' ? "That application isn't finished yet." : `That application was already ${STATUS_WORD[app.status] ?? app.status}.`);
    const why = String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.reason);
    const [done] = await db.update(A).set({ status: accept ? 'accepted' : 'denied', reviewerId: reviewer.id, reason: why || null, decidedAt: new Date() })
        .where(and(eq(A.id, app.id), eq(A.status, 'pending'))).returning();
    if (!done)
        throw new ApplyError('Someone decided this application just before you.');
    const notes = [];
    const member = await guild.members.fetch(done.userId).catch(() => null);
    if (accept && form.acceptRoleIds.length) {
        if (!member)
            notes.push("They've left the server, so no roles were given.");
        else {
            const { given, failed } = await giveRoles(guild, member, form.acceptRoleIds, `Accepted ${form.title} application #${done.id} (${reviewer.user?.tag ?? reviewer.id})`.slice(0, 500));
            if (given.length)
                notes.push(`Gave them ${given.map((id) => `<@&${id}>`).join(', ')}.`);
            if (failed.length)
                notes.push(`Couldn't give ${failed.map((id) => `<@&${id}>`).join(', ')}: rival needs Manage Roles and its role above them, and bot or booster roles can't be given.`);
        }
    }
    if (form.dmResult && !(await tellApplicant(client, done, form, guild, accept, why)))
        notes.push("Their DMs are closed, so they weren't told.");
    if (done.ticketChannelId) {
        const ticket = guild.channels.cache.get(done.ticketChannelId);
        if (ticket && ticket.id !== done.logChannelId)
            await ticket.send(v2(new ContainerBuilder().addTextDisplayComponents(text(decisionText(done)))
                .addActionRowComponents(row(button(cid.build(NS, 'close', done.id), 'Close ticket', 'gi_trash', ButtonStyle.Secondary, '🗑️'))))).catch(() => null);
    }
    logger.info({ guild: guild.id, app: done.id, accept, by: reviewer.id }, 'application decided');
    return { app: done, form, member, notes };
}
function reasonModal(app, form, accept) {
    const input = new TextInputBuilder().setCustomId('reason').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(LIMITS.reason)
        .setLabel(form.dmResult ? 'Reason (sent to them in DMs)' : 'Reason (kept with the application)')
        .setPlaceholder(accept ? 'Optional. Welcome to the team!' : 'Optional. What they could do better next time.');
    return new ModalBuilder().setCustomId(cid.build(NS, 'r', app.id, accept ? 'a' : 'd'))
        .setTitle(clip(`${accept ? 'Accept' : 'Deny'} ${form.title}`, 45)).addComponents(row(input));
}

/* ------------------------------------------------------------------ stopping */

export async function cancelApp(client, app, { channel = null, quiet: silent = false } = {}) {
    const [done] = await db.update(A).set({ status: 'cancelled', decidedAt: new Date() })
        .where(and(eq(A.id, app.id), inArray(A.status, ['in_progress', 'pending']))).returning();
    if (!done)
        return null;
    forget(done);
    const guild = client.guilds.cache.get(done.guildId);
    if (app.status === 'pending')
        await refreshCard(client, done).catch(() => undefined);
    const ticket = done.mode === 'ticket' && done.ticketChannelId ? guild?.channels.cache.get(done.ticketChannelId) : null;
    if (ticket) {
        if (!silent)
            await ticket.send({ content: `${icon('cross2', '✖️')} This application was cancelled. The channel closes in 10 seconds.`, allowedMentions: { parse: [] } }).catch(() => null);
        closeLater(ticket, silent ? 0 : 10_000);
    }
    else if (channel && !silent)
        await channel.send({ content: 'Cancelled. You can apply again whenever you like.', allowedMentions: { parse: [] } }).catch(() => null);
    return done;
}

/** Runs every 30 seconds: applications nobody answered in time are stopped, and the person told. */
export async function sweepApplications(client, now = Date.now()) {
    const due = await db.select().from(A).where(and(eq(A.status, 'in_progress'), lt(A.lastActivityAt, new Date(now - 60_000)))).limit(200);
    const forms = new Map();
    for (const app of due) {
        if (!forms.has(app.formId))
            forms.set(app.formId, await formById(app.formId));
        const form = forms.get(app.formId);
        const minutes = app.mode === 'form' ? FORM_MINUTES : Math.max(1, form?.questionMinutes ?? 10);
        if (new Date(app.lastActivityAt).getTime() + minutes * 60_000 > now)
            continue;
        const [gone] = await db.update(A).set({ status: 'expired', decidedAt: new Date(now) })
            .where(and(eq(A.id, app.id), eq(A.status, 'in_progress'))).returning();
        if (!gone)
            continue;
        forget(gone);
        const guild = client.guilds.cache.get(gone.guildId);
        const said = `Your application for **${form?.title ?? 'that form'}**${guild ? ` in **${guild.name}**` : ''} timed out after ${plural(minutes, 'minute')} without an answer. Press Apply again to start over.`;
        if (gone.mode === 'dm')
            await client.users.fetch(gone.userId).then((u) => u.send({ content: said, allowedMentions: { parse: [] } })).catch(() => null);
        if (gone.mode === 'ticket' && gone.ticketChannelId) {
            const ticket = guild?.channels.cache.get(gone.ticketChannelId);
            if (ticket) {
                await ticket.send({ content: `<@${gone.userId}> ${said} This channel closes in a minute.`, allowedMentions: { users: [gone.userId] } }).catch(() => null);
                closeLater(ticket, 60_000);
            }
        }
    }
}

/* ------------------------------------------------------------------ the public panel */

const HOW = {
    form: 'You fill in a short form right here.',
    dm: 'rival asks you the questions in DMs.',
    ticket: 'rival opens a private channel and asks you the questions there.',
};
/** The message with the Apply button, from `,apply panel` or Post in the config. */
export function panelBody(form) {
    const c = new ContainerBuilder()
        .addTextDisplayComponents(text([
        `## ${form.title}`,
        form.description || 'Want to join the team? Press **Apply** below.',
        `-# ${plural(form.questions.length, 'question')} · ${HOW[form.mode]}`,
    ].join('\n')))
        .addActionRowComponents(row(button(cid.build(NS, 'go', form.id), 'Apply', 'file', ButtonStyle.Secondary, '📝')));
    return v2(c);
}
/**
 * The numbers behind a server's applications (or one form's), for `,apply stats`. Half-filled ones are
 * left out of the rates: only what was sent counts as an application.
 */
export async function statsOf(guildId, formId = null, now = Date.now()) {
    const rows = await db.select().from(A).where(formId ? and(eq(A.guildId, guildId), eq(A.formId, formId)) : eq(A.guildId, guildId));
    const count = (s) => rows.filter((a) => a.status === s).length;
    const accepted = count('accepted'), denied = count('denied'), pending = count('pending');
    const decided = rows.filter((a) => (a.status === 'accepted' || a.status === 'denied') && a.submittedAt && a.decidedAt);
    const waits = decided.map((a) => new Date(a.decidedAt).getTime() - new Date(a.submittedAt).getTime()).filter((ms) => ms >= 0).sort((x, y) => x - y);
    const reviewers = new Map();
    for (const a of decided) {
        if (!a.reviewerId)
            continue;
        const r = reviewers.get(a.reviewerId) ?? { id: a.reviewerId, accepted: 0, denied: 0 };
        r[a.status] += 1;
        reviewers.set(a.reviewerId, r);
    }
    const since = (days) => rows.filter((a) => a.submittedAt && now - new Date(a.submittedAt).getTime() <= days * 86_400_000).length;
    const oldest = rows.filter((a) => a.status === 'pending' && a.submittedAt).map((a) => new Date(a.submittedAt).getTime()).sort((x, y) => x - y)[0] ?? null;
    return {
        sent: accepted + denied + pending, accepted, denied, pending,
        abandoned: count('cancelled') + count('expired'), filling: count('in_progress'),
        acceptRate: accepted + denied ? accepted / (accepted + denied) : null,
        medianWaitMs: waits.length ? waits[Math.floor((waits.length - 1) / 2)] : null,
        week: since(7), month: since(30), oldestPendingAt: oldest,
        reviewers: [...reviewers.values()].sort((x, y) => (y.accepted + y.denied) - (x.accepted + x.denied)).slice(0, 5),
        byMode: Object.fromEntries(Object.keys(MODES).map((m) => [m, rows.filter((a) => a.mode === m && a.status !== 'in_progress').length])),
    };
}
/** `,apply` in a server with several forms: each with its own Apply button. */
export function chooserBody(forms) {
    const c = new ContainerBuilder().addTextDisplayComponents(text(`### ${icon('file', '📝')} Applications\nPick one to apply for.`));
    for (const f of forms.slice(0, LIMITS.forms))
        c.addSectionComponents(new SectionBuilder()
            .addTextDisplayComponents(text(`**${f.title}**${f.open ? '' : ' · closed'}\n-# ${plural(f.questions.length, 'question')} · ${HOW[f.mode]}`))
            .setButtonAccessory(button(cid.build(NS, 'go', f.id), 'Apply', 'file', ButtonStyle.Secondary, '📝')));
    return v2(c);
}
/** A pop-up form can't be opened from a typed command, so `,apply staff` answers with the button. */
export function pressApplyBody(form) {
    return v2(new ContainerBuilder()
        .addTextDisplayComponents(text(`Press **Apply** to open the **${form.title}** form.\n-# ${plural(form.questions.length, 'question')}`))
        .addActionRowComponents(row(button(cid.build(NS, 'go', form.id), 'Apply', 'file', ButtonStyle.Secondary, '📝'))));
}

/* ------------------------------------------------------------------ the config panel */

/**
 * Every setting of one form, saved the moment it changes. Picking another form in the first menu
 * shows that one; "New form" makes one with five starter questions.
 */
export async function configPanel(guild, selectedId = null, { note = null, confirmDelete = false } = {}) {
    const forms = await listForms(guild.id);
    const f = forms.find((x) => x.id === Number(selectedId)) ?? forms[0] ?? null;
    const c = new ContainerBuilder().addTextDisplayComponents(text(`### ${icon('file', '📝')} Applications\n${forms.length
        ? `${plural(forms.length, 'form')} in this server. Pick one to change it, or make a new one. Changes save straight away.`
        : 'No application forms yet. Pick **New form** to make one.'}`));
    const pick = new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'cpick', f?.id ?? 0)).setPlaceholder(forms.length ? 'Pick a form' : 'Make a form');
    for (const x of forms)
        pick.addOptions({ label: clip(x.title, 100), value: String(x.id), description: clip(`${x.name} · ${MODES[x.mode]?.label ?? x.mode} · ${x.open ? 'open' : 'closed'}`, 100), default: x.id === f?.id, emoji: emojiObject(icon(MODES[x.mode]?.icon ?? 'file', MODES[x.mode]?.fallback)) });
    if (forms.length < LIMITS.forms)
        pick.addOptions({ label: 'New form', value: 'new', description: 'Make another application form', emoji: emojiObject(icon('gi_plus', '➕')) });
    c.addActionRowComponents(row(pick));
    if (!f) {
        if (note)
            c.addTextDisplayComponents(text(`-# ${note}`));
        return v2(c);
    }
    const b = (action, ...args) => cid.build(NS, action, f.id, ...args);
    const problems = problemsOf(f);
    c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text([
        `**${f.title}** · \`${f.name}\` · ${f.open ? 'open' : 'closed'}`,
        `${MODES[f.mode]?.label ?? f.mode} · ${plural(f.questions.length, 'question')} · ${f.cooldownHours ? `${f.cooldownHours}h wait after a denial` : 'no wait after a denial'}`,
        problems.length
            ? `-# ${icon('warn2', '⚠️')} Not ready: ${problems.join(' and ')}.`
            : `-# Ready. Post the Apply button below, or with \`,apply panel ${f.name}\`.`,
    ].join('\n'))).setButtonAccessory(button(b('cdet'), 'Name & text', 'pen', ButtonStyle.Secondary, '✏️')));
    c.addActionRowComponents(row(new StringSelectMenuBuilder().setCustomId(b('cmode')).setPlaceholder('How people apply')
        .addOptions(Object.entries(MODES).map(([value, m]) => ({ label: m.label, value, description: m.description, default: value === f.mode, emoji: emojiObject(icon(m.icon, m.fallback)) })))));
    const shown = f.questions.slice(0, 6).map((q, i) => `${i + 1}. ${clip(q.text, 70)}${q.optional ? ' *(optional)*' : ''}`);
    if (f.questions.length > 6)
        shown.push(`-# and ${f.questions.length - 6} more`);
    if (f.mode === 'form' && f.questions.some((q) => q.text.length > LIMITS.label))
        shown.push(`-# Pop-up forms show the first ${LIMITS.label} characters as the label and the whole question inside the box.`);
    c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(`**Questions**\n${shown.join('\n') || '-# None yet'}`))
        .setButtonAccessory(button(b('cq'), 'Edit', 'gi_text', ButtonStyle.Secondary, '📝')));
    const log = new ChannelSelectMenuBuilder().setCustomId(b('clog')).setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(0).setMaxValues(1)
        .setPlaceholder(f.mode === 'ticket' ? 'Log channel (tickets can go without one)' : 'Log channel: where applications go for review');
    if (f.logChannelId)
        log.setDefaultChannels(f.logChannelId);
    const reviewers = new RoleSelectMenuBuilder().setCustomId(b('crev')).setMinValues(0).setMaxValues(10).setPlaceholder('Reviewers: who can accept and deny (plus Manage Server)');
    if (f.reviewerRoleIds.length)
        reviewers.setDefaultRoles(...f.reviewerRoleIds);
    const given = new RoleSelectMenuBuilder().setCustomId(b('cacc')).setMinValues(0).setMaxValues(10).setPlaceholder('Roles to give when someone is accepted');
    if (f.acceptRoleIds.length)
        given.setDefaultRoles(...f.acceptRoleIds);
    const needed = new RoleSelectMenuBuilder().setCustomId(b('creq')).setMinValues(0).setMaxValues(1).setPlaceholder('Who can apply: everyone (or pick a role they need)');
    if (f.requiredRoleId)
        needed.setDefaultRoles(f.requiredRoleId);
    // Once something is picked, Discord shows it instead of the menu's hint, so each menu has a label.
    const labelled = (what, menu) => c.addTextDisplayComponents(text(`-# ${what}`)).addActionRowComponents(row(menu));
    labelled(f.mode === 'ticket' ? '**Log channel** · where finished applications go (optional for tickets)' : '**Log channel** · where finished applications go', log);
    labelled('**Reviewers** · who can accept and deny (Manage Server always can)', reviewers);
    labelled('**Roles given when accepted**', given);
    labelled('**Who can apply** · everyone, or only people with this role', needed);
    if (f.mode === 'ticket') {
        const cat = new ChannelSelectMenuBuilder().setCustomId(b('ccat')).setChannelTypes(ChannelType.GuildCategory).setMinValues(0).setMaxValues(1).setPlaceholder('Category for application tickets (none: top of the list)');
        if (f.ticketCategoryId)
            cat.setDefaultChannels(f.ticketCategoryId);
        labelled('**Ticket category**', cat);
    }
    c.addSeparatorComponents(rule());
    c.addActionRowComponents(row(
        button(b('ct', 'open'), f.open ? 'Open' : 'Closed', f.open ? 'unlock' : 'lock', f.open ? ButtonStyle.Success : ButtonStyle.Secondary, f.open ? '🔓' : '🔒'),
        button(b('ct', 'dmResult'), `DM result: ${f.dmResult ? 'on' : 'off'}`, 'mail', ButtonStyle.Secondary, '✉️'),
        button(b('ct', 'pingReviewers'), `Ping reviewers: ${f.pingReviewers ? 'on' : 'off'}`, 'gi_bell', ButtonStyle.Secondary, '🔔'),
        button(b('crules'), 'Rules', 'hourglass', ButtonStyle.Secondary, '⏳'),
    ));
    if (note)
        c.addTextDisplayComponents(text(`-# ${note}`));
    c.addActionRowComponents(row(
        button(b('cpost'), 'Post Apply button here', 'gi_done', ButtonStyle.Secondary, '📮'),
        confirmDelete
            ? button(b('cdelok'), `Yes, delete ${clip(f.name, 30)}`, 'gi_trash', ButtonStyle.Danger, '🗑️')
            : button(b('cdel'), 'Delete', 'gi_trash', ButtonStyle.Secondary, '🗑️'),
    ));
    return v2(c);
}
const short = (id, labelText, value, { max = 10, placeholder = '' } = {}) => {
    const t = new TextInputBuilder().setCustomId(id).setLabel(labelText).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(max);
    if (value !== undefined && value !== null && value !== '')
        t.setValue(String(value));
    if (placeholder)
        t.setPlaceholder(placeholder);
    return row(t);
};
function newFormModal() {
    return new ModalBuilder().setCustomId(cid.build(NS, 'cnew', 0)).setTitle('New application form').addComponents(
        row(new TextInputBuilder().setCustomId('name').setLabel('Name people type (like staff)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(32).setPlaceholder('staff')),
        short('title', 'Title (like Staff application)', '', { max: LIMITS.title, placeholder: 'Staff application' }),
    );
}
function questionsModal(f) {
    const input = new TextInputBuilder().setCustomId('questions').setLabel('One question a line (up to 25)').setStyle(TextInputStyle.Paragraph)
        .setRequired(true).setMaxLength(4000).setPlaceholder('Why do you want to be staff?\nHave you been staff before? (optional)');
    if (f.questions.length)
        input.setValue(questionsText(f.questions).slice(0, 4000));
    return new ModalBuilder().setCustomId(cid.build(NS, 'cqm', f.id)).setTitle(clip(`Questions · ${f.title}`, 45)).addComponents(row(input));
}
function detailsModal(f) {
    const description = new TextInputBuilder().setCustomId('description').setLabel('Text on the Apply panel').setStyle(TextInputStyle.Paragraph)
        .setRequired(false).setMaxLength(LIMITS.description).setPlaceholder('Want to join the team? Press Apply below.');
    if (f.description)
        description.setValue(f.description);
    return new ModalBuilder().setCustomId(cid.build(NS, 'cdm', f.id)).setTitle('Name and text').addComponents(
        row(new TextInputBuilder().setCustomId('name').setLabel('Name people type (like staff)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(32).setValue(f.name)),
        row(new TextInputBuilder().setCustomId('title').setLabel('Title').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(LIMITS.title).setValue(f.title)),
        row(description),
    );
}
function rulesModal(f) {
    return new ModalBuilder().setCustomId(cid.build(NS, 'crm', f.id)).setTitle('Rules').addComponents(
        short('cooldown', 'Hours to wait after a denial (0 to 720)', f.cooldownHours, { max: 4, placeholder: '24' }),
        short('account', 'Account at least this many days old (0-365)', f.minAccountDays, { max: 3, placeholder: '0' }),
        short('member', 'In the server at least this many days (0-365)', f.minMemberDays, { max: 3, placeholder: '0' }),
        short('minutes', 'Minutes for each question in DMs/tickets', f.questionMinutes, { max: 2, placeholder: '10' }),
    );
}
const field = (interaction, id) => {
    try {
        return interaction.fields.getTextInputValue(id) ?? '';
    }
    catch {
        return '';
    }
};
/** A whole number from a box, kept between `min` and `max`; the old value when the box is empty or not a number. */
const number = (raw, old, min, max) => {
    const s = String(raw ?? '').trim();
    if (!/^\d+$/.test(s))
        return old;
    return Math.min(max, Math.max(min, Number(s)));
};
async function onConfig(client, interaction, action, formId, extra) {
    const guild = interaction.guild;
    if (!isManager(interaction.member))
        return interaction.reply(quiet('You need the Manage Server permission to change applications.'));
    const redraw = async (id, opts = {}) => interaction.update(await configPanel(guild, id, opts));
    if (action === 'cpick') {
        const value = interaction.values?.[0];
        if (value === 'new')
            return interaction.showModal(newFormModal());
        return redraw(value);
    }
    if (action === 'cnew') {
        try {
            const made = await createForm(guild.id, { name: field(interaction, 'name'), title: field(interaction, 'title'), by: interaction.user.id });
            return redraw(made.id, { note: `Made **${made.title}** with five starter questions. Pick a log channel, then change anything you like.` });
        }
        catch (err) {
            if (err instanceof ApplyError)
                return interaction.isFromMessage?.() ? redraw(null, { note: err.message }) : interaction.reply(quiet(err.message));
            throw err;
        }
    }
    const f = await formById(formId);
    if (!f || f.guildId !== guild.id)
        return redraw(null, { note: 'That form was deleted.' });
    switch (action) {
        case 'cmode': {
            const mode = interaction.values?.[0];
            if (!MODES[mode])
                return redraw(f.id);
            await saveForm(f.id, { mode });
            const note = mode === 'ticket' && !guild.members.me?.permissions?.has(PermissionFlagsBits.ManageChannels)
                ? 'Tickets need rival to have Manage Channels.' : mode === 'dm' ? 'People need DMs open for this server; rival tells them if theirs are closed.' : null;
            return redraw(f.id, { note });
        }
        case 'cq':
            return interaction.showModal(questionsModal(f));
        case 'cqm': {
            const raw = field(interaction, 'questions');
            const questions = parseQuestions(raw);
            if (!questions.length)
                return redraw(f.id, { note: 'A form needs at least one question, so the old ones were kept.' });
            await saveForm(f.id, { questions });
            const over = raw.split('\n').filter((l) => l.trim()).length > LIMITS.questions;
            return redraw(f.id, { note: over ? `Only the first ${LIMITS.questions} questions were kept.` : `Saved ${plural(questions.length, 'question')}.` });
        }
        case 'clog': {
            const id = interaction.values?.[0] ?? null;
            const channel = id ? guild.channels.cache.get(id) : null;
            const me = guild.members.me;
            const missing = channel && me ? channel.permissionsFor?.(me)?.missing?.([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles]) ?? [] : [];
            await saveForm(f.id, { logChannelId: id });
            return redraw(f.id, { note: missing.length ? `rival can't post in <#${id}> yet: it needs ${missing.join(', ').replace(/([a-z])([A-Z])/g, '$1 $2')} there.` : null });
        }
        case 'crev':
            await saveForm(f.id, { reviewerRoleIds: (interaction.values ?? []).filter((id) => id !== guild.id).slice(0, 10) });
            return redraw(f.id);
        case 'cacc': {
            const me = guild.members.me;
            const ids = (interaction.values ?? []).filter((id) => id !== guild.id).slice(0, 10);
            const bad = ids.filter((id) => {
                const role = guild.roles.cache.get(id);
                return !role || role.managed || !me || me.roles.highest.comparePositionTo(role) <= 0;
            });
            await saveForm(f.id, { acceptRoleIds: ids.filter((id) => !bad.includes(id)) });
            return redraw(f.id, { note: bad.length ? `Left out ${bad.map((id) => `<@&${id}>`).join(', ')}: rival can only give roles below its own, and never bot or booster roles.` : null });
        }
        case 'creq':
            await saveForm(f.id, { requiredRoleId: interaction.values?.[0] ?? null });
            return redraw(f.id);
        case 'ccat':
            await saveForm(f.id, { ticketCategoryId: interaction.values?.[0] ?? null });
            return redraw(f.id);
        case 'ct': {
            if (!['open', 'dmResult', 'pingReviewers'].includes(extra))
                return redraw(f.id);
            await saveForm(f.id, { [extra]: !f[extra] });
            return redraw(f.id, { note: extra === 'open' ? (f.open ? 'Closed: the Apply button tells people applications are closed.' : 'Open: people can apply now.') : null });
        }
        case 'crules':
            return interaction.showModal(rulesModal(f));
        case 'crm':
            await saveForm(f.id, {
                cooldownHours: number(field(interaction, 'cooldown'), f.cooldownHours, 0, 720),
                minAccountDays: number(field(interaction, 'account'), f.minAccountDays, 0, 365),
                minMemberDays: number(field(interaction, 'member'), f.minMemberDays, 0, 365),
                questionMinutes: number(field(interaction, 'minutes'), f.questionMinutes, 1, 60),
            });
            return redraw(f.id, { note: 'Rules saved.' });
        case 'cdet':
            return interaction.showModal(detailsModal(f));
        case 'cdm': {
            const name = slug(field(interaction, 'name')) || f.name;
            if (name !== f.name && (await listForms(guild.id)).some((x) => x.name === name))
                return redraw(f.id, { note: `There is already a form called \`${name}\`, so the name wasn't changed.` });
            await saveForm(f.id, { name, title: field(interaction, 'title').trim().slice(0, LIMITS.title) || f.title, description: field(interaction, 'description').trim().slice(0, LIMITS.description) || null });
            return redraw(f.id, { note: 'Saved.' });
        }
        case 'cpost': {
            const problems = problemsOf(f);
            if (problems.length)
                return redraw(f.id, { note: `Can't post it yet: ${problems.join(' and ')}.` });
            const channel = interaction.channel;
            const missing = channel?.permissionsFor?.(guild.members.me)?.missing?.([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]) ?? [];
            if (!channel || missing.length)
                return redraw(f.id, { note: "rival can't send messages in this channel. Use `,apply panel` in the channel you want." });
            const sent = await channel.send(panelBody(f)).catch(() => null);
            return redraw(f.id, { note: sent ? `Posted the Apply button for **${f.title}** here.` : "Couldn't post it here." });
        }
        case 'cdel':
            return redraw(f.id, { confirmDelete: true, note: `Delete **${f.title}** and every application made with it? This can't be undone.` });
        case 'cdelok':
            await deleteForm(f);
            return redraw(null, { note: `Deleted **${f.title}**.` });
        default:
            return redraw(f.id);
    }
}

/* ------------------------------------------------------------------ buttons, menus and pop-ups */

async function onComponent(client, interaction, [action, a, b]) {
    if (!interaction.guild)
        return interaction.reply(quiet('Applications work in a server.'));
    if (action.startsWith('c') && action !== 'cx' && action !== 'close')
        return onConfig(client, interaction, action, a, b);
    switch (action) {
        case 'go': {
            const form = await formById(a);
            if (!form || form.guildId !== interaction.guildId)
                return interaction.reply(quiet('This application no longer exists.'));
            return applyFrom(interaction, form);
        }
        case 'm':
            return onFormPage(client, interaction, a, b);
        case 'next': {
            const app = await appById(a);
            if (!app || app.userId !== interaction.user.id || app.status !== 'in_progress')
                return interaction.reply(quiet('This application timed out or was cancelled. Press Apply to start again.'));
            const form = await formById(app.formId);
            if (!form || app.step >= pageCount(form))
                return interaction.reply(quiet('This application form changed. Press Apply to start again.'));
            return interaction.showModal(formModal(form, app.step, app.id));
        }
        case 'acc':
        case 'den': {
            const app = await appById(a);
            const form = app ? await formById(app.formId) : null;
            if (!app || !form || app.guildId !== interaction.guildId)
                return interaction.reply(quiet('That application no longer exists.'));
            if (!isReviewer(interaction.member, form))
                return interaction.reply(quiet(`Only staff who review **${form.title}** applications can accept or deny them.`));
            if (app.status !== 'pending') {
                await interaction.message?.edit?.(await reviewMessage(client, interaction.guild, app, form)).catch(() => undefined);
                return interaction.reply(quiet(`That application was already ${STATUS_WORD[app.status] ?? app.status}.`));
            }
            return interaction.showModal(reasonModal(app, form, action === 'acc'));
        }
        case 'r': {
            try {
                const out = await decide(client, { guild: interaction.guild, appId: a, reviewer: interaction.member, accept: b === 'a', reason: field(interaction, 'reason') });
                const body = await reviewMessage(client, interaction.guild, out.app, out.form);
                if (interaction.isFromMessage?.())
                    await interaction.update(body);
                else
                    await interaction.reply({ ...body, flags: V2 | MessageFlags.Ephemeral });
                if (out.notes.length)
                    await interaction.followUp(quiet(out.notes.join('\n'))).catch(() => undefined);
                return;
            }
            catch (err) {
                if (err instanceof ApplyError)
                    return interaction.reply(quiet(err.message));
                throw err;
            }
        }
        case 'cx': {
            const app = await appById(a);
            if (!app || app.guildId !== interaction.guildId)
                return interaction.reply(quiet('That application no longer exists.'));
            const form = await formById(app.formId);
            if (app.userId !== interaction.user.id && !isReviewer(interaction.member, form))
                return interaction.reply(quiet('Only the person applying, or staff, can cancel this.'));
            if (app.status !== 'in_progress' && app.status !== 'pending')
                return interaction.reply(quiet(`That application was already ${STATUS_WORD[app.status] ?? app.status}.`));
            if (app.mode === 'form') {
                await cancelApp(client, app, { quiet: true });
                return interaction.update(v2(new ContainerBuilder().addTextDisplayComponents(text('Cancelled. Press Apply again whenever you like.'))));
            }
            await interaction.deferUpdate();
            await cancelApp(client, app, {});
            return;
        }
        case 'close': {
            const app = await appById(a);
            const form = app ? await formById(app.formId) : null;
            const reviewer = isReviewer(interaction.member, form);
            const theirs = app?.userId === interaction.user.id && app.status !== 'in_progress' && app.status !== 'pending';
            if (!reviewer && !theirs)
                return interaction.reply(quiet('Only staff can close this ticket while the application is waiting.'));
            if (!interaction.channel || (app?.ticketChannelId && interaction.channel.id !== app.ticketChannelId))
                return interaction.reply(quiet('This button only closes its own ticket.'));
            await interaction.reply({ content: 'Closing this ticket in 5 seconds.', allowedMentions: { parse: [] } });
            closeLater(interaction.channel, 5_000);
            return;
        }
        default:
            return interaction.reply(quiet('That button is from an older version of rival. Open it again.'));
    }
}

/** Sets up the buttons, the DM and ticket answers, deleted tickets, and the ones being filled in at startup. */
export function registerApplications(client) {
    client.registerComponent({ namespace: NS, execute: (interaction, parts) => onComponent(client, interaction, parts) });
    client.on(Events.MessageCreate, (message) => void onMessage(client, message)?.catch?.((err) => logger.warn({ err: err?.message }, 'applications: answer failed')));
    client.on(Events.ChannelDelete, (channel) => {
        const id = ticketActive.get(channel.id);
        if (id)
            void appById(id).then((app) => app && cancelApp(client, app, { quiet: true })).catch(() => undefined);
    });
    void db.select().from(A).where(eq(A.status, 'in_progress')).then((rows) => rows.forEach(track)).catch((err) => logger.warn({ err: err?.message }, 'applications: could not load the ones in progress'));
}
/** For tests. */
export const _state = { dmActive, ticketActive, onMessage, onComponent, track };
