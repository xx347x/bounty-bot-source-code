/**
 * Two small personal lists that follow a person across servers and DMs:
 *
 *   saved messages   right-click a message › Apps › Save Message, then `/tools saved` to read them
 *                    back. A copy of the text is kept, so a saved message survives being deleted.
 *   to-do            `/tools todo`, with Add, tick and Clear done on the card itself.
 *
 * Both are private. On slash the card is only shown to its owner; typed with the prefix in a
 * server it goes to their DMs instead, because a saved message may come from a private channel.
 */
import { ActionRowBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { emoji } from '../../core/emoji.js';
import { db, schema } from '../../db/index.js';
import { btn, clip, menu, notice, num, ownerOnly, plain, sendPrivately, sheet, stamp } from '../../core/sheet.js';

export const SAVED_MAX = 200;
export const TODO_MAX = 50;
const PER_PAGE = 5;
const SAVED_NS = 'saved';
const TODO_NS = 'todo';
const S = schema.savedMessages;
const T = schema.todos;

/* ------------------------------------------------------------------ storage */
/** 'new', 'dupe' (already on the list) or 'full'. */
export async function saveMessage(userId, { url, author, content, attachment = null }) {
    const [count] = await db.select({ n: sql `count(*)::int` }).from(S).where(eq(S.userId, userId));
    if ((count?.n ?? 0) >= SAVED_MAX)
        return 'full';
    const made = await db.insert(S)
        .values({ userId, messageUrl: url, author: clip(author, 64), content: clip(content, 400), attachment })
        .onConflictDoNothing({ target: [S.userId, S.messageUrl] }).returning({ id: S.id });
    return made.length ? 'new' : 'dupe';
}
export const listSaved = (userId) => db.select().from(S).where(eq(S.userId, userId)).orderBy(desc(S.savedAt), desc(S.id)).limit(SAVED_MAX);
const removeSaved = (userId, ids) => (ids.length ? db.delete(S).where(and(eq(S.userId, userId), inArray(S.id, ids))) : null);
const clearSaved = (userId) => db.delete(S).where(eq(S.userId, userId));

export const listTodos = (userId) => db.select().from(T).where(eq(T.userId, userId)).orderBy(asc(T.done), asc(T.id)).limit(TODO_MAX);
/** Adds as many of `tasks` as still fit. Returns how many were added. */
export async function addTodos(userId, tasks) {
    const [count] = await db.select({ n: sql `count(*)::int` }).from(T).where(eq(T.userId, userId));
    const room = Math.max(0, TODO_MAX - (count?.n ?? 0));
    const rows = tasks.map((t) => clip(t, 200)).filter(Boolean).slice(0, room).map((task) => ({ userId, task }));
    if (rows.length)
        await db.insert(T).values(rows);
    return rows.length;
}
const toggleTodos = (userId, ids) => (ids.length ? db.update(T).set({ done: sql `NOT ${T.done}` }).where(and(eq(T.userId, userId), inArray(T.id, ids))) : null);
const clearDone = (userId) => db.delete(T).where(and(eq(T.userId, userId), eq(T.done, true)));

/* ------------------------------------------------------------ saved messages */
export function savedPanel(client, userId, rows, page = 0, sure = false, { update = false } = {}) {
    const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
    page = Math.max(0, Math.min(Number(page) || 0, pages - 1));
    const shown = rows.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE);
    const id = (action, ...args) => cid.build(SAVED_NS, action, userId, ...args);
    const s = sheet(client)
        .header('gi_bookmark', 'Saved messages', rows.length ? `${num(rows.length)} saved  ·  page ${page + 1} of ${pages}` : 'Nothing saved yet')
        .rule();
    if (!rows.length)
        s.text(`${emoji('info2')}  Right-click (or long-press) any message and pick **Apps › Save Message** to keep it here.`);
    for (const row of shown) {
        s.side(`**${plain(clip(row.author, 40))}**  ·  ${stamp(row.savedAt, 'R')}\n${plain(clip(row.content, 170)) || '-# no text'}`,
            btn({ url: row.messageUrl, label: 'Open', icon: 'link2' }));
    }
    if (rows.length) {
        s.rule({ large: true })
            .row(menu({
                id: id('remove', page), placeholder: 'Remove from your list', max: shown.length,
                options: shown.map((row) => ({ label: clip(`${row.author}: ${row.content || 'no text'}`, 90), value: String(row.id), icon: 'trash' })),
            }))
            .row(
                btn({ id: id('page', page - 1, 'b'), label: 'Back', icon: 'back', disabled: page === 0 }),
                btn({ id: id('page', page + 1, 'n'), label: 'Next', icon: 'next', disabled: page >= pages - 1 }),
                btn({ id: id('clear', sure ? 1 : 0), label: sure ? 'Yes, remove everything' : 'Clear all', icon: 'trash', danger: true }),
            );
    }
    return s.footer('Only you can see this list.').payload({ update });
}

/** What the right-click "Save Message" does. */
export async function saveFromMenu(interaction) {
    const message = interaction.targetMessage;
    const url = `https://discord.com/channels/${interaction.guildId ?? '@me'}/${interaction.channelId}/${message.id}`;
    const author = message.member?.displayName ?? message.author?.globalName ?? message.author?.username ?? 'Someone';
    const files = [...(message.attachments?.values() ?? [])];
    const text = message.content || (files.length ? `${files.length} attachment${files.length === 1 ? '' : 's'}` : message.embeds?.[0]?.title || message.embeds?.[0]?.description || '');
    const picture = files.find((a) => (a.contentType ?? '').startsWith('image/'))?.url ?? null;
    const result = await saveMessage(interaction.user.id, { url, author, content: text, attachment: picture });
    const open = new ActionRowBuilder().addComponents(btn({ url, label: 'Open message', icon: 'link2' }));
    const body = result === 'full'
        ? notice('warn2', 'Your list is full', `It holds ${SAVED_MAX} messages. Remove some with \`/tools saved\` first.`)
        : notice('gi_bookmark', result === 'new' ? 'Saved' : 'Already saved', `-# From **${plain(clip(author, 40))}**\n>>> ${plain(clip(text, 300)) || 'no text'}`,
            { note: 'Open your list any time with /tools saved.', rows: [open] });
    return interaction.reply({ ...body, flags: body.flags | MessageFlags.Ephemeral });
}

/* --------------------------------------------------------------------- to-do */
export function todoPanel(client, userId, rows, note = null, { update = false } = {}) {
    const open = rows.filter((r) => !r.done).length;
    const id = (action) => cid.build(TODO_NS, action, userId);
    const s = sheet(client)
        .header('list', 'Your to-do list', rows.length ? `${open} to do  ·  ${rows.length - open} done` : 'Nothing on it yet')
        .rule();
    if (!rows.length)
        s.text(`${emoji('info2')}  Press **Add** to put the first thing on your list.`);
    else {
        const shown = rows.slice(0, 25);
        s.text(shown.map((r) => (r.done ? `${emoji('check2')}  ~~${plain(clip(r.task, 90))}~~` : `${emoji('ring')}  ${plain(clip(r.task, 90))}`)).join('\n')
            + (rows.length > 25 ? `\n-# and ${rows.length - 25} more` : ''));
    }
    s.rule({ large: true });
    if (rows.length) {
        s.row(menu({
            id: id('tick'), placeholder: 'Tick or untick', max: Math.min(25, rows.length),
            options: rows.slice(0, 25).map((r) => ({ label: clip(r.task, 90), value: String(r.id), icon: r.done ? 'check2' : 'ring' })),
        }));
    }
    return s.row(
        btn({ id: id('add'), label: 'Add', icon: 'plus', primary: true, disabled: rows.length >= TODO_MAX }),
        btn({ id: id('cleardone'), label: 'Clear done', icon: 'trash', disabled: open === rows.length }),
    ).footer(note ?? 'Only you can see this list.').payload({ update });
}

/* ------------------------------------------------------------------ handlers */
const ids = (values) => [...new Set(values.map(Number).filter((n) => Number.isInteger(n) && n > 0))];

export function registerKeep(client) {
    client.registerComponent({
        namespace: SAVED_NS,
        anywhere: true,
        async execute(interaction, [action, ownerId, arg]) {
            if (!(await ownerOnly(interaction, ownerId, 'Run `/tools saved` to see your own.')))
                return;
            await interaction.deferUpdate();
            let page = Number(arg) || 0;
            let sure = false;
            if (action === 'remove' && interaction.isStringSelectMenu())
                await removeSaved(ownerId, ids(interaction.values));
            else if (action === 'clear' && interaction.isButton()) {
                // The first press asks, the second one does it.
                if (arg === '1')
                    await clearSaved(ownerId);
                else
                    sure = true;
                page = 0;
            }
            await interaction.editReply(savedPanel(client, ownerId, await listSaved(ownerId), page, sure, { update: true }));
        },
    });
    client.registerComponent({
        namespace: TODO_NS,
        anywhere: true,
        async execute(interaction, [action, ownerId]) {
            if (!(await ownerOnly(interaction, ownerId, 'Run `/tools todo` for your own list.')))
                return;
            if (action === 'add' && interaction.isButton()) {
                const box = new TextInputBuilder().setCustomId('text').setLabel('What needs doing? One per line.')
                    .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(600).setPlaceholder('Reply to the email\nRenew the domain');
                await interaction.showModal(new ModalBuilder().setCustomId(cid.build(TODO_NS, 'added', ownerId)).setTitle('Add to your list')
                    .addComponents(new ActionRowBuilder().addComponents(box)));
                return;
            }
            // The pop-up is always opened from the card, so the card is what gets redrawn.
            if (interaction.isModalSubmit() && !interaction.isFromMessage())
                return;
            await interaction.deferUpdate();
            let note = null;
            if (action === 'added' && interaction.isModalSubmit()) {
                const tasks = interaction.fields.getTextInputValue('text').split('\n').map((t) => t.trim()).filter(Boolean);
                const added = await addTodos(ownerId, tasks);
                if (added < tasks.length)
                    note = `The list holds ${TODO_MAX}, so ${tasks.length - added} did not fit.`;
            }
            else if (action === 'tick' && interaction.isStringSelectMenu())
                await toggleTodos(ownerId, ids(interaction.values));
            else if (action === 'cleardone' && interaction.isButton())
                await clearDone(ownerId);
            await interaction.editReply(todoPanel(client, ownerId, await listTodos(ownerId), note, { update: true }));
        },
    });
}

/* ------------------------------------------------------------------ commands */
export const savedCommand = {
    name: 'saved', aliases: ['bookmarks', 'savedmessages', 'saves'], module: 'Utility', dmSafe: true,
    description: 'Messages you saved with right-click › Apps › Save Message',
    usage: 'tools saved',
    cooldown: { uses: 4, windowMs: 20_000 },
    execute: async (ctx) => sendPrivately(ctx, savedPanel(ctx.client, ctx.author.id, await listSaved(ctx.author.id))),
};

export const todoCommand = {
    name: 'todo', aliases: ['todos', 'tasks', 'checklist'], module: 'Utility', dmSafe: true,
    description: 'Your private to-do list. Give a task to add it straight away',
    usage: 'tools todo [task]',
    optionHints: { task: 'Something to add (leave empty to just open the list)' },
    examples: ['todo', 'todo renew the domain'],
    cooldown: { uses: 6, windowMs: 20_000 },
    execute: async (ctx) => {
        const task = ctx.rest();
        let note = null;
        if (task)
            note = (await addTodos(ctx.author.id, [task])) ? 'Added.' : `Your list is full (${TODO_MAX}). Clear some done ones first.`;
        return sendPrivately(ctx, todoPanel(ctx.client, ctx.author.id, await listTodos(ctx.author.id), note));
    },
};
