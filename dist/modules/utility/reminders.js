/**
 * Reminders: saved in Postgres and delivered on time.
 *
 * `remind` used to put them in Redis, where nothing ever read them back, so
 * none were ever sent. Now each reminder is a row. At startup the engine loads
 * the pending ones and keeps one timer per reminder, with no polling, so the
 * database can sleep in between. A reminder that fell due while the bot was
 * down goes out as soon as it is back, marked late.
 */
import { ActionRowBuilder, Events, MessageFlags, ModalBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db, getUserConfig, schema } from '../../db/index.js';
import { logger } from '../../core/logger.js';
import { emoji } from '../../core/emoji.js';
import { redis } from '../../core/cache.js';
import { cid } from '../../core/client.js';
import { UsageError } from '../../core/errors.js';
import { Sheet, btn, clip, menu, notice, ownerOnly, plain, sheet, stamp } from '../../core/sheet.js';
import { WhenError, duration, parseWhen, splitWhen, zone } from '../../core/when.js';

/** Node timers cannot wait much past 24 days, so a long wait re-arms daily. */
const MAX_WAIT = 86_400_000;
/** When the database is unreachable at send time, try again after this long. */
const RETRY_MS = 60_000;
export const MAX_PER_USER = 25;
/** With Premium (theirs, or the server they set it in). */
export const MAX_PREMIUM = 100;
/** How many reminders this person may have waiting. A database hiccup reads as the free limit. */
export async function reminderLimit(userId, guildId = null) {
    const { premiumOf } = await import('../../core/premiumgate.js');
    return (await premiumOf(userId, guildId)).any ? MAX_PREMIUM : MAX_PER_USER;
}
/** Dates can be typed now ("25 dec"), so a reminder may be up to a year out. Long waits re-arm daily (see arm()). */
export const MAX_DAYS = 366;
const NS = 'remind';
/** A reminder that has gone off can be snoozed for this long; its text waits in Redis meanwhile. */
const SNOOZE_TTL = 86_400;
const firedKey = (id) => `bounty:remind:fired:${id}`;
/** "Remind Me" keeps the message's link on the last line of the reminder text. */
const LINK = /\n(https:\/\/discord\.com\/channels\/(?:@me|\d{17,20})\/\d{17,20}\/\d{17,20})$/;
const splitLink = (text) => {
    const m = LINK.exec(text);
    return m ? { text: text.slice(0, m.index), url: m[1] } : { text, url: null };
};

/** The message a reminder arrives as. `snoozedUntil` replaces the snooze buttons once one was pressed. */
export function firedCard(row, { late = false, snoozedUntil = null } = {}) {
    const { text, url } = splitLink(row.text);
    const s = new Sheet().text(`### ${emoji('bell')}  Reminder\n${text}`);
    const id = (minutes) => cid.build(NS, 'snooze', row.userId, row.id, minutes);
    if (snoozedUntil) {
        if (url)
            s.row(btn({ url, label: 'Open message', icon: 'link2' }));
        s.text(`-# Snoozed. It comes back ${stamp(snoozedUntil, 'R')}.`);
    }
    else {
        s.row(
            btn({ id: id(10), label: '10 min', icon: 'clock' }), btn({ id: id(60), label: '1 hour', icon: 'clock' }), btn({ id: id(1440), label: 'Tomorrow', icon: 'calendar' }),
            url ? btn({ url, label: 'Open message', icon: 'link2' }) : null,
        );
        s.text(`-# Set ${stamp(row.createdAt, 'R')}${late ? `  ·  sent late: rival was offline when it was due ${stamp(row.dueAt, 'R')}` : ''}  ·  the buttons snooze it`);
    }
    const body = s.payload();
    // The ping sits above the card, and only pings the person it is for.
    body.components = [new TextDisplayBuilder().setContent(`<@${row.userId}>`), ...body.components];
    body.allowedMentions = { users: [row.userId] };
    return body;
}

export class ReminderEngine {
    client;
    /** Reminder id → its pending timer. */
    timers = new Map();
    constructor(client) {
        this.client = client;
    }
    attach() {
        const load = () => void this.load().catch((err) => logger.warn({ err }, 'reminders could not be loaded; they will go out after the next restart'));
        if (this.client.isReady())
            load();
        else
            this.client.once(Events.ClientReady, load);
    }
    async load() {
        const rows = await db.select().from(schema.reminders);
        for (const row of rows)
            this.arm(row);
        logger.info({ pending: rows.length }, 'reminders loaded');
    }
    /** Saves a reminder and starts its timer. */
    async add({ userId, guildId, channelId, text, dueAt }) {
        const [row] = await db.insert(schema.reminders)
            .values({ userId, guildId: guildId ?? null, channelId, text, dueAt })
            .returning();
        this.arm(row);
        return row;
    }
    /** Someone's pending reminders, soonest first. */
    list(userId) {
        return db.select().from(schema.reminders)
            .where(eq(schema.reminders.userId, userId))
            .orderBy(asc(schema.reminders.dueAt), asc(schema.reminders.id));
    }
    async count(userId) {
        const [row] = await db.select({ n: sql`count(*)::int` }).from(schema.reminders)
            .where(eq(schema.reminders.userId, userId));
        return row?.n ?? 0;
    }
    /** Cancels some of someone's reminders by id (only ever their own). */
    async cancel(userId, ids) {
        if (!ids.length)
            return [];
        const gone = await db.delete(schema.reminders)
            .where(and(eq(schema.reminders.userId, userId), inArray(schema.reminders.id, ids)))
            .returning();
        for (const row of gone)
            this.disarm(row.id);
        return gone;
    }
    arm(row) {
        this.disarm(row.id);
        const wait = new Date(row.dueAt).getTime() - Date.now();
        const timer = setTimeout(() => {
            // Not due yet: this was one leg of a long wait.
            if (new Date(row.dueAt).getTime() - Date.now() > 1000)
                return this.arm(row);
            void this.fire(row);
        }, Math.max(0, Math.min(wait, MAX_WAIT)));
        timer.unref?.();
        this.timers.set(row.id, timer);
    }
    disarm(id) {
        clearTimeout(this.timers.get(id));
        this.timers.delete(id);
    }
    async fire(row) {
        this.timers.delete(row.id);
        // Claim it first, so a reminder can never be sent twice. Nothing deleted
        // means it was cancelled in the meantime.
        let claimed;
        try {
            claimed = await db.delete(schema.reminders).where(eq(schema.reminders.id, row.id)).returning({ id: schema.reminders.id });
        }
        catch (err) {
            logger.warn({ err, id: row.id }, 'reminder could not be claimed; retrying in a minute');
            const retry = setTimeout(() => void this.fire(row), RETRY_MS);
            retry.unref?.();
            this.timers.set(row.id, retry);
            return;
        }
        if (!claimed.length)
            return;
        const late = Date.now() - new Date(row.dueAt).getTime() > 120_000;
        const body = firedCard(row, { late });
        // Kept for a day so the snooze buttons can set it again.
        await redis.set(firedKey(row.id), JSON.stringify({ userId: row.userId, guildId: row.guildId, channelId: row.channelId, text: row.text, createdAt: row.createdAt, dueAt: row.dueAt }), 'EX', SNOOZE_TTL)
            .catch(() => undefined);
        const channel = await this.client.channels.fetch(row.channelId).catch(() => null);
        const sent = channel && 'send' in channel
            ? await channel.send(body).then(() => true).catch(() => false)
            : false;
        if (sent)
            return;
        // The channel is gone or closed to bounty: try their DMs instead.
        const user = await this.client.users.fetch(row.userId).catch(() => null);
        const dmed = user ? await user.send(body).then(() => true).catch(() => false) : false;
        if (!dmed)
            logger.info({ id: row.id }, 'reminder could not be delivered anywhere');
    }
}

/* --------------------------------------------------------------- setting one */
/** The person's time zone from `/settings timezone` ('UTC' when they have not set one), and whether they have one. */
export async function zoneOf(userId) {
    const name = (await getUserConfig(userId).catch(() => null))?.timezone ?? null;
    return { tz: zone(name), known: Boolean(name) };
}
/**
 * Saves a reminder after the checks every way of setting one shares: the limit per person and the
 * longest wait. Throws UsageError with a message that can be shown as it is.
 */
export async function setReminder(client, { userId, guildId = null, channelId, text, dueAt }) {
    if (dueAt.getTime() - Date.now() > MAX_DAYS * 86_400_000)
        throw new UsageError('A year is the longest a reminder can wait.');
    const most = await reminderLimit(userId, guildId);
    if (await client.reminders.count(userId) >= most)
        throw new UsageError(`You already have ${most} reminders waiting, the most at once.`, most < MAX_PREMIUM
            ? `Cancel one with \`/remind list\`, or keep up to ${MAX_PREMIUM} with Premium (\`/premium buy\`).`
            : 'Cancel one with `/remind list`.');
    return client.reminders.add({ userId, guildId, channelId, text: clip(text, 500), dueAt });
}
/** Reads "tomorrow 9am call mum" in the person's time zone. Returns { when, what, usedClock }. */
export function readReminder(words, tz, now = new Date()) {
    try {
        const { when, what, took } = splitWhen(words, now, tz);
        return { when, what, usedClock: duration(words.slice(0, took).join(' ')) === null };
    }
    catch (err) {
        if (err instanceof WhenError)
            throw new UsageError(err.message);
        throw err;
    }
}

/* --------------------------------------------------------------------- cards */
const zoneNote = (known, tz, usedClock) => (!usedClock ? null
    : known ? `Read in your time zone, ${tz}.` : 'Clock times are read as UTC. Set yours with /settings timezone.');

/** "Reminder set": when it is due, what it says, and a way to cancel it. */
export function setCard(row, { known = false, tz = 'UTC', usedClock = false } = {}) {
    const { text, url } = splitLink(row.text);
    const id = (action, ...args) => cid.build(NS, action, row.userId, ...args);
    return notice('bell', 'Reminder set', `${stamp(row.dueAt, 'F')}  ·  ${stamp(row.dueAt, 'R')}\n>>> ${plain(clip(text, 300))}`, {
        note: zoneNote(known, tz, usedClock),
        rows: [new ActionRowBuilder().addComponents(
            btn({ id: id('drop', row.id), label: 'Cancel it', icon: 'trash' }), btn({ id: id('list'), label: 'Your reminders', icon: 'list' }),
            ...(url ? [btn({ url, label: 'Open message', icon: 'link2' })] : []),
        )],
    });
}
/** Someone's reminders, soonest first, with a menu to cancel some. */
export function listPanel(client, userId, rows, note = null, { update = false } = {}) {
    const s = sheet(client)
        .header('bell', 'Your reminders', rows.length ? `${rows.length} waiting` : 'None waiting')
        .rule();
    if (!rows.length)
        s.text(`${emoji('info2')}  Set one with \`/remind\`, like \`remind tomorrow 9am call mum\`, or right-click a message and pick **Apps › Remind Me**.`);
    else
        s.text(rows.map((r, i) => `\`${String(i + 1).padStart(2)}\`  ${stamp(r.dueAt, 'R')}  ·  ${plain(clip(splitLink(r.text).text.replace(/\s+/g, ' '), 90))}`).join('\n'));
    if (rows.length) {
        s.rule({ large: true }).row(menu({
            id: cid.build(NS, 'cancel', userId), placeholder: 'Cancel reminders', max: rows.length,
            options: rows.slice(0, 25).map((r, i) => ({ label: clip(`${i + 1}. ${splitLink(r.text).text.replace(/\s+/g, ' ')}`, 90), value: String(r.id), icon: 'trash' })),
        }));
    }
    return s.footer(note ?? 'Reminders arrive where you set them, or in your DMs if that is not possible.').payload({ update });
}

/* ------------------------------------------------------------------ handlers */
/** The right-click "Remind Me": asks when, then reminds by DM with a link back to the message. */
export const remindMenu = {
    name: 'Remind Me',
    type: 'message',
    async execute(interaction) {
        const message = interaction.targetMessage;
        const author = message.member?.displayName ?? message.author?.globalName ?? message.author?.username ?? 'Someone';
        const excerpt = clip(`${author}: ${String(message.content || 'a message').replace(/\s+/g, ' ')}`, 200);
        const when = new TextInputBuilder().setCustomId('when').setLabel('When?').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(60)
            .setPlaceholder('in 2h, tomorrow 9am, friday 8pm, 25 dec 18:30');
        const note = new TextInputBuilder().setCustomId('note').setLabel('Note').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300).setValue(excerpt);
        await interaction.showModal(new ModalBuilder().setCustomId(cid.build(NS, 'menu', interaction.channelId, message.id)).setTitle('Remind me about this')
            .addComponents(new ActionRowBuilder().addComponents(when), new ActionRowBuilder().addComponents(note)));
    },
};

export function registerReminders(client) {
    client.registerComponent({
        namespace: NS,
        anywhere: true,
        async execute(interaction, [action, a, b, c]) {
            const userId = interaction.user.id;
            // The pop-up from "Remind Me": a = the message's channel, b = the message.
            if (action === 'menu' && interaction.isModalSubmit()) {
                const { tz, known } = await zoneOf(userId);
                let when;
                try {
                    when = parseWhen(interaction.fields.getTextInputValue('when'), new Date(), tz);
                }
                catch (err) {
                    throw err instanceof WhenError ? new UsageError(err.message) : err;
                }
                const usedClock = duration(interaction.fields.getTextInputValue('when')) === null;
                const url = `https://discord.com/channels/${interaction.guildId ?? '@me'}/${a}/${b}`;
                const note = interaction.fields.getTextInputValue('note').trim() || 'A message you wanted to come back to';
                // A right-click is private, so the reminder comes by DM rather than in the channel.
                const dm = await interaction.user.createDM().catch(() => null);
                const row = await setReminder(client, { userId, guildId: null, channelId: dm?.id ?? interaction.channelId, text: `${clip(note, 380)}\n${url}`, dueAt: when });
                const body = setCard(row, { known, tz, usedClock });
                await interaction.reply({ ...body, flags: body.flags | MessageFlags.Ephemeral });
                return;
            }
            // Everything else belongs to one person: a = their id.
            if (!(await ownerOnly(interaction, a, 'Set your own with `/remind`.')))
                return;
            if (action === 'list' && interaction.isButton()) {
                const body = listPanel(client, userId, await client.reminders.list(userId));
                await interaction.reply({ ...body, flags: body.flags | MessageFlags.Ephemeral });
                return;
            }
            if (action === 'snooze' && interaction.isButton()) {
                const saved = await redis.get(firedKey(b)).catch(() => null);
                let fired = null;
                try {
                    fired = saved ? JSON.parse(saved) : null;
                }
                catch { /* unreadable: treated as gone */ }
                if (!fired || fired.userId !== userId) {
                    await interaction.reply({ content: `${emoji('clock')} That reminder is too old to snooze. Set a new one with \`/remind\`.`, flags: MessageFlags.Ephemeral });
                    return;
                }
                const minutes = [10, 60, 1440].includes(Number(c)) ? Number(c) : 10;
                const until = new Date(Date.now() + minutes * 60_000);
                await setReminder(client, { userId, guildId: fired.guildId, channelId: fired.channelId, text: fired.text, dueAt: until });
                await redis.del(firedKey(b)).catch(() => undefined);
                const body = firedCard({ ...fired, id: b }, { snoozedUntil: until });
                // The ping is not repeated on the edit.
                await interaction.update({ ...body, allowedMentions: { parse: [] } });
                return;
            }
            await interaction.deferUpdate();
            if (action === 'drop' && interaction.isButton()) {
                const gone = await client.reminders.cancel(userId, [Number(b)].filter(Number.isInteger));
                const done = notice('bell', gone.length ? 'Reminder cancelled' : 'Already gone', gone.length ? `>>> ${plain(clip(splitLink(gone[0].text).text, 300))}` : 'That reminder was sent or cancelled before.');
                await interaction.editReply(done);
                return;
            }
            if (action === 'cancel' && interaction.isStringSelectMenu()) {
                const ids = [...new Set(interaction.values.map(Number).filter(Number.isInteger))];
                const gone = await client.reminders.cancel(userId, ids);
                await interaction.editReply(listPanel(client, userId, await client.reminders.list(userId),
                    gone.length === 1 ? `Cancelled: ${clip(splitLink(gone[0].text).text.replace(/\s+/g, ' '), 80)}` : `Cancelled ${gone.length} reminders.`, { update: true }));
            }
        },
    });
}

