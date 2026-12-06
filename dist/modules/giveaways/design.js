/**
 * The giveaway message designer and the winner form (hesis, 2026-11-26, with screenshots of another bot's
 * "Giveaway Message Customizer" and its winner form: "Add this"). Both are set for the whole server on the
 * dashboard (Giveaways → Message, Giveaways → Winner form) and copied into each giveaway when it starts, so
 * changing them never changes one that is already running.
 *
 * Design: { title, description, colour, image, thumbnail, footer }. Text can use the variables in VARS. With a
 * design, `giveaway start` posts the designed card instead of bounty's standard one: the title as a heading, the
 * description, the picture, the thumbnail beside the title, the footer as small print, the colour down the side,
 * and the same Enter / View entries buttons. Giveaways on someone's own message (`react`) and in the host's own
 * words (`button`) keep their own look.
 *
 * Winner form: { title, questions, sendTo }. Up to five questions (Discord's limit for one form), each a short
 * answer, a paragraph, a dropdown, a choice (radio buttons, 2 to 10 options) or a yes/no checkbox. When the
 * giveaway ends, the result gets a "Fill in winner form" button; only a winner can open it. Answers are kept in
 * giveaway_claims (one per winner; sending again replaces it) and sent to the host by DM, or to the channel
 * picked for them. `giveaway claims` shows them.
 */
import { ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, PermissionFlagsBits, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, ThumbnailBuilder } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { emoji } from '../../core/emoji.js';
import { logger } from '../../core/logger.js';
import { db, schema } from '../../db/index.js';

export const FORM_NS = 'gwform';
const ID = /^\d{17,20}$/;

/* --------------------------------------------------------------- the design */

/** The variables a design can use, with what they become (shown on the dashboard). */
export const VARS = [
    ['{prize}', 'What is being given away'],
    ['{winners}', 'How many winners'],
    ['{host}', 'Who it is from (a mention)'],
    ['{entries}', 'How many have entered'],
    ['{ends}', 'When it ends, counting down ("in 2 days")'],
    ['{ends.date}', 'When it ends, as a date and time'],
    ['{emoji}', 'The reaction people enter with'],
    ['{server}', 'This server\'s name'],
    ['{requirements}', 'Who can enter, one rule a line'],
];
export const DESIGN_LIMITS = { title: 256, description: 3500, footer: 200 };
const https = (v) => (typeof v === 'string' && /^https:\/\/[^\s<>"']{4,1000}$/i.test(v.trim()) ? v.trim() : null);
const str = (v, max) => (typeof v === 'string' && v.trim() ? v.replace(/\r/g, '').trim().slice(0, max) : null);
function colourOf(v) {
    if (typeof v === 'number' && v >= 0 && v <= 0xffffff)
        return v;
    const m = /^#?([0-9a-f]{6})$/i.exec(String(v ?? '').trim());
    return m ? parseInt(m[1], 16) : null;
}

/** Anything stored or sent in, a safe design out; null when nothing is set. */
export function normalizeDesign(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const d = {
        title: str(r.title, DESIGN_LIMITS.title),
        description: str(r.description, DESIGN_LIMITS.description),
        colour: colourOf(r.colour ?? r.color),
        image: https(r.image),
        thumbnail: https(r.thumbnail),
        footer: str(r.footer, DESIGN_LIMITS.footer),
    };
    return d.title || d.description ? d : null;
}

/** The variables filled in for one giveaway. Unknown braces are left as typed. */
export function fillDesign(text, giveaway, { server = '', requirements = '' } = {}) {
    const ends = Math.floor(new Date(giveaway.endsAt).getTime() / 1000);
    const vars = {
        prize: giveaway.prize,
        winners: String(giveaway.winnerCount),
        host: `<@${giveaway.settings?.fromId ?? giveaway.hostId}>`,
        entries: String(giveaway.entryCount ?? 0),
        ends: `<t:${ends}:R>`,
        'ends.date': `<t:${ends}:f>`,
        emoji: giveaway.emoji ?? '🎉',
        server,
        requirements: requirements || 'Anyone can enter',
    };
    return String(text ?? '').replace(/\{(prize|winners|host|entries|ends\.date|ends|emoji|server|requirements)\}/g, (_, k) => vars[k]);
}

/**
 * The designed card: heading (with the thumbnail beside it), description, picture, then the result once it has
 * ended, and the footer. `result` is the winners line bounty's own card uses.
 */
export function designedCard(giveaway, ended, { result, server, requirements }) {
    const d = giveaway.settings?.design;
    const c = new ContainerBuilder();
    if (typeof d.colour === 'number')
        c.setAccentColor(d.colour);
    const fill = (t) => fillDesign(t, giveaway, { server, requirements });
    const head = [d.title ? `## ${fill(d.title)}` : null, d.description ? fill(d.description) : null].filter(Boolean).join('\n').slice(0, 3900);
    if (d.thumbnail)
        c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(head || '​')).setThumbnailAccessory(new ThumbnailBuilder().setURL(d.thumbnail)));
    else
        c.addTextDisplayComponents(new TextDisplayBuilder().setContent(head || '​'));
    if (d.image)
        c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(d.image)));
    const tail = [ended ? result : null, d.footer ? `-# ${fill(d.footer)}` : null].filter(Boolean);
    if (tail.length) {
        c.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
        c.addTextDisplayComponents(new TextDisplayBuilder().setContent(tail.join('\n')));
    }
    return c;
}

/* ------------------------------------------------------------------ the form */

export const QUESTION_TYPES = {
    short: 'Short answer',
    long: 'Paragraph',
    select: 'Dropdown',
    radio: 'Choice',
    checkbox: 'Yes / no checkbox',
};
export const FORM_LIMITS = { questions: 5, title: 45, label: 45, description: 100, placeholder: 100, option: 100, selectOptions: 25, radioOptions: 10 };

/** Anything stored or sent in, a safe form out; null when it has no questions. */
export function normalizeForm(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const questions = (Array.isArray(r.questions) ? r.questions : []).slice(0, FORM_LIMITS.questions).map((q, i) => {
        const type = Object.hasOwn(QUESTION_TYPES, q?.type) ? q.type : 'short';
        const label = str(q?.label, FORM_LIMITS.label);
        if (!label)
            return null;
        const max = type === 'radio' ? FORM_LIMITS.radioOptions : FORM_LIMITS.selectOptions;
        const options = (type === 'select' || type === 'radio')
            ? [...new Set((Array.isArray(q.options) ? q.options : String(q.options ?? '').split('\n')).map((o) => str(String(o), FORM_LIMITS.option)).filter(Boolean))].slice(0, max)
            : [];
        // A dropdown needs one option and a choice two; without them the question becomes a short answer.
        const usable = type === 'select' ? options.length >= 1 : type === 'radio' ? options.length >= 2 : true;
        return {
            id: `q${i + 1}`,
            label,
            type: usable ? type : 'short',
            description: str(q?.description, FORM_LIMITS.description),
            placeholder: str(q?.placeholder, FORM_LIMITS.placeholder),
            required: type === 'checkbox' ? false : q?.required !== false,
            options: usable ? options : [],
        };
    }).filter(Boolean);
    if (!questions.length)
        return null;
    const sendTo = ID.test(String(r.sendTo ?? '')) ? String(r.sendTo) : 'host';
    return { title: str(r.title, FORM_LIMITS.title) ?? 'Claim your prize', questions, sendTo };
}

/** The form as Discord's modal: each question in a Label, with a text box, dropdown, radio group or checkbox. */
export function formModal(giveawayId, form) {
    const components = form.questions.map((q) => {
        const id = q.id;
        let inner;
        if (q.type === 'short' || q.type === 'long') {
            inner = { type: 4, custom_id: id, style: q.type === 'long' ? 2 : 1, required: q.required, max_length: q.type === 'long' ? 2000 : 300, ...(q.placeholder ? { placeholder: q.placeholder } : {}) };
        }
        else if (q.type === 'select') {
            inner = { type: 3, custom_id: id, required: q.required, min_values: q.required ? 1 : 0, max_values: 1, placeholder: q.placeholder ?? 'Make a selection', options: q.options.map((o, n) => ({ label: o, value: `o${n}` })) };
        }
        else if (q.type === 'radio') {
            inner = { type: 21, custom_id: id, required: q.required, options: q.options.map((o, n) => ({ label: o, value: `o${n}` })) };
        }
        else {
            inner = { type: 23, custom_id: id };
        }
        return { type: 18, label: q.label, ...(q.description ? { description: q.description } : {}), component: inner };
    });
    return { title: form.title.slice(0, 45), custom_id: cid.build(FORM_NS, 'submit', String(giveawayId)), components };
}

/** What a winner answered, as [{ label, answer }] in the form's order. */
export function readAnswers(interaction, form) {
    const out = [];
    for (const q of form.questions) {
        let field = null;
        try {
            field = interaction.fields.getField(q.id);
        }
        catch {
            field = null;
        }
        let answer = '';
        if (q.type === 'short' || q.type === 'long')
            answer = String(field?.value ?? '').trim();
        else if (q.type === 'select' || q.type === 'radio') {
            const picked = field?.values?.[0] ?? field?.value ?? null;
            const n = Number(String(picked ?? '').replace(/^o/, ''));
            answer = Number.isInteger(n) && q.options[n] ? q.options[n] : '';
        }
        else
            answer = field?.value === true || field?.value === 'true' ? 'Yes' : 'No';
        out.push({ label: q.label, answer: answer.slice(0, 2000) });
    }
    return out;
}

/** The button under a result (and in the winner's DM). */
export const formButton = (giveawayId) => new ButtonBuilder().setCustomId(cid.build(FORM_NS, 'open', String(giveawayId))).setLabel('Fill in winner form').setStyle(ButtonStyle.Primary).setEmoji(emoji('pen'));

/** The answers, as a card for the host or the channel. */
function answersCard(giveaway, userId, answers, guildName, again) {
    const link = `https://discord.com/channels/${giveaway.guildId}/${giveaway.channelId}/${giveaway.messageId}`;
    const c = new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent([
        `### ${emoji('pen')} Winner form${again ? ' (sent again)' : ''}`,
        `<@${userId}> won **${giveaway.prize}** in **${guildName}**. [The giveaway](${link})`,
    ].join('\n')));
    c.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(answers.map((a) => `**${a.label}**\n${a.answer ? a.answer.split('\n').map((l) => `> ${l}`).join('\n') : '-# No answer'}`).join('\n\n').slice(0, 3800)));
    return { components: [c], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

export function registerWinnerForms(client) {
    client.registerComponent({
        namespace: FORM_NS,
        async execute(interaction, [action, rawId]) {
            const id = Number(rawId);
            const [giveaway] = Number.isInteger(id) ? await db.select().from(schema.giveaways).where(eq(schema.giveaways.id, id)).limit(1) : [];
            const form = giveaway?.settings?.form ? normalizeForm(giveaway.settings.form) : null;
            const say = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => undefined);
            if (!giveaway || !form)
                return say('That giveaway has no winner form.');
            // Only the people who won it now (a reroll moves the form to the new winners).
            if (!(giveaway.winnerIds ?? []).includes(interaction.user.id))
                return say('Only the winners of this giveaway can fill in its form.');
            if (action === 'open')
                return interaction.showModal(formModal(giveaway.id, form));
            if (action !== 'submit' || !interaction.isModalSubmit?.())
                return undefined;
            const answers = readAnswers(interaction, form);
            const [before] = await db.select({ id: schema.giveawayClaims.id }).from(schema.giveawayClaims)
                .where(and(eq(schema.giveawayClaims.giveawayId, giveaway.id), eq(schema.giveawayClaims.userId, interaction.user.id))).limit(1);
            await db.insert(schema.giveawayClaims).values({ giveawayId: giveaway.id, userId: interaction.user.id, answers })
                .onConflictDoUpdate({ target: [schema.giveawayClaims.giveawayId, schema.giveawayClaims.userId], set: { answers, submittedAt: new Date() } });
            const guildName = client.guilds.cache.get(giveaway.guildId)?.name ?? 'the server';
            const card = answersCard(giveaway, interaction.user.id, answers, guildName, Boolean(before));
            // To the channel picked for answers, else the host's DMs; if that fails, the giveaway's own host.
            let delivered = false;
            if (form.sendTo !== 'host') {
                const ch = client.channels.cache.get(form.sendTo) ?? await client.channels.fetch(form.sendTo).catch(() => null);
                delivered = Boolean(ch?.isTextBased?.() && ch.guildId === giveaway.guildId && await ch.send(card).catch(() => null));
            }
            if (!delivered) {
                const hostId = giveaway.settings?.fromId ?? giveaway.hostId;
                const host = await client.users.fetch(hostId).catch(() => null);
                delivered = Boolean(await host?.send(card).catch(() => null));
            }
            logger.info({ giveawayId: giveaway.id, delivered }, 'winner form sent');
            return say(delivered
                ? `${emoji('check2')} Sent. The host has your answers${before ? ' (this replaces what you sent before)' : ''}.`
                : `${emoji('check2')} Saved. The host couldn't be messaged just now, but they can see your answers with \`giveaway claims\`.`);
        },
    });
}

/** `giveaway claims`: who has sent the form, and what they said. Host or Manage Server only (checked by the caller). */
export async function claimsCard(giveaway) {
    const rows = await db.select().from(schema.giveawayClaims).where(eq(schema.giveawayClaims.giveawayId, giveaway.id));
    const winners = giveaway.winnerIds ?? [];
    const c = new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent([
        `### ${emoji('pen')} Winner forms · ${giveaway.prize}`,
        winners.length ? `${rows.filter((r) => winners.includes(r.userId)).length} of ${winners.length} winner${winners.length === 1 ? '' : 's'} sent the form.` : 'Nobody has won it yet.',
        ...winners.filter((w) => !rows.some((r) => r.userId === w)).map((w) => `-# Waiting for <@${w}>`),
    ].join('\n')));
    for (const r of rows.slice(0, 8)) {
        c.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
        c.addTextDisplayComponents(new TextDisplayBuilder().setContent([
            `<@${r.userId}>${winners.includes(r.userId) ? '' : ' (no longer a winner)'} · <t:${Math.floor(new Date(r.submittedAt).getTime() / 1000)}:R>`,
            ...(r.answers ?? []).map((a) => `**${/[?!.:]$/.test(a.label) ? a.label : `${a.label}:`}** ${a.answer ? a.answer.replace(/\n+/g, ' ') : '*no answer*'}`),
        ].join('\n').slice(0, 1200)));
    }
    return { components: [c], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
}

/** Manage Server, or whoever hosted it. */
export const canSeeClaims = (member, userId, giveaway) => Boolean(member?.permissions?.has?.(PermissionFlagsBits.ManageGuild))
    || userId === giveaway.hostId || userId === giveaway.settings?.fromId;

