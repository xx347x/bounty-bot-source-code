/**
 * ModMail (hesis, 2026-12-05: "implement it… keep everything it has rn, and implement modmail's features on top").
 *
 * Tickets are unchanged. ModMail is a second way in: a member DMs rival, a private channel opens for the server's
 * staff, and the conversation goes back and forth through rival's DMs, so the member never sees the channel.
 *
 *   DM rival            → rival asks which server (or confirms the one), then opens #username under the category
 *   Member's next DMs   → posted in that channel (pictures and files too), ✅ on their DM when delivered
 *   Staff typing there  → sent to the member by DM (named, or "Staff" when anonymous), ✅ on the staff message.
 *                         A line starting // stays in the channel. `modmail note` posts a note on purpose.
 *   Close               → the member gets the closing message and a transcript link on rival.cx, the log channel
 *                         gets a summary, and the channel is deleted. `close in 2h` waits, and the member writing
 *                         again cancels it. `close silent` sends the member nothing.
 *
 * Also: claim, subscribe (pinged on each new message), contact (staff start a conversation), block / unblock with
 * an optional time, history of someone's past threads, saved replies (snippets), move to another category, and
 * edit / delete of the last reply sent. Settings are in the dashboard and `modmail set`.
 *
 * Messages that are commands (the server's prefix, or `,` in DMs) are never relayed, and someone answering an
 * application in DMs (applications/engine.js) is left to it.
 */
import { ActionRowBuilder, ButtonStyle, ChannelType, EmbedBuilder, Events, MessageFlags, PermissionFlagsBits, StringSelectMenuBuilder } from 'discord.js';
import { and, desc, eq, isNotNull, lte, sql } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { button, buttonRow, ts } from '../../core/branding.js';
import { emoji } from '../../core/emoji.js';
import { logger } from '../../core/logger.js';
import { fakePermsOf } from '../../core/fakeperms.js';
import { db, schema, getGuildConfig } from '../../db/index.js';
import { saveTranscript, transcriptUrl } from './transcripts.js';
import { _state as applications } from '../applications/engine.js';

export const NS = 'mm';
const T = schema.modmailThreads;
const C = schema.modmailConfigs;
const B = schema.modmailBlocks;
const ACCENT = 0x9B8CFF;
const MEMBER = 0x2B2D31;
const STAFF = 0x5865F2;
const NOTE = 0xF0B232;
const DEFAULT_GREETING = 'Thanks for getting in touch. Staff will answer here as soon as they can, so keep this DM open.';
const DEFAULT_CLOSING = 'This conversation has been closed. Message me again any time to start a new one.';
const PENDING_MS = 10 * 60_000;

/* ------------------------------------------------------------------------------------------------ settings */

const configs = new Map();
export function forgetConfig(guildId) { configs.delete(guildId); }
export async function configOf(guildId) {
    const hit = configs.get(guildId);
    if (hit && hit.at > Date.now() - 30_000)
        return hit.row;
    const [row] = await db.select().from(C).where(eq(C.guildId, guildId)).limit(1);
    configs.set(guildId, { row: row ?? null, at: Date.now() });
    return row ?? null;
}
export async function saveConfig(guildId, patch) {
    await getGuildConfig(guildId);
    const [row] = await db.insert(C).values({ guildId, ...patch, updatedAt: new Date() })
        .onConflictDoUpdate({ target: C.guildId, set: { ...patch, updatedAt: new Date() } }).returning();
    configs.set(guildId, { row, at: Date.now() });
    return row;
}

/** Staff: Manage Messages (or the server's fake permissions), or one of ModMail's staff roles. */
export function isStaff(member, cfg, guildConfig) {
    if (!member || member.partial)
        return false;
    if (member.permissions?.has?.(PermissionFlagsBits.ManageMessages))
        return true;
    try {
        const fake = fakePermsOf(member, guildConfig);
        if (fake.has('ManageMessages') || fake.has('Administrator'))
            return true;
    }
    catch { /* no fake permissions here */ }
    return Boolean(cfg?.staffRoleIds?.some((id) => member.roles?.cache?.has(id)));
}

/* ------------------------------------------------------------------------------------------------- threads */

/** Channel ids of open threads, so the message hook answers ordinary chat from memory. */
const openChannels = new Set();
export const threadByChannel = async (channelId) => {
    const [row] = await db.select().from(T).where(and(eq(T.channelId, channelId), eq(T.status, 'open'))).limit(1);
    return row ?? null;
};
export async function openThreadsOf(userId) {
    return db.select().from(T).where(and(eq(T.userId, userId), eq(T.status, 'open'))).orderBy(desc(T.lastAt));
}
export async function blockOf(guildId, userId) {
    const [row] = await db.select().from(B).where(and(eq(B.guildId, guildId), eq(B.userId, userId))).limit(1);
    if (!row)
        return null;
    if (row.until && row.until.getTime() <= Date.now()) {
        await db.delete(B).where(and(eq(B.guildId, guildId), eq(B.userId, userId))).catch(() => undefined);
        return null;
    }
    return row;
}
const fill = (text, user, guild, number) => String(text ?? '')
    .replaceAll('{user}', user?.username ?? 'member').replaceAll('{server}', guild?.name ?? 'the server')
    .replaceAll('{number}', number ? String(number) : '');

/** The card staff see first: who this is, how old the account is, past threads, and the buttons. */
async function headerCard(guild, user, number, { openedBy }) {
    const member = await guild.members.fetch(user.id).catch(() => null);
    const [{ past }] = await db.select({ past: sql`count(*)::int` }).from(T)
        .where(and(eq(T.guildId, guild.id), eq(T.userId, user.id), eq(T.status, 'closed')));
    const roles = member ? member.roles.cache.filter((r) => r.id !== guild.id).sort((a, b) => b.position - a.position).first(8) : [];
    const embed = new EmbedBuilder().setColor(ACCENT)
        .setAuthor({ name: `${user.globalName ?? user.username} (@${user.username})`, iconURL: user.displayAvatarURL({ size: 64 }) })
        .setTitle(`ModMail #${String(number).padStart(4, '0')}`)
        .setDescription(openedBy ? `Started by <@${openedBy}>. Anything typed here goes to ${user} by DM.` : `${user} messaged rival. Anything typed here goes to them by DM.`)
        .addFields({ name: 'User', value: `${user} · \`${user.id}\``, inline: true }, { name: 'Account made', value: ts(user.createdAt), inline: true }, { name: 'Joined', value: member?.joinedAt ? ts(member.joinedAt) : 'Not in the server', inline: true }, ...(roles.length ? [{ name: 'Roles', value: roles.map((r) => `${r}`).join(' ') }] : []), { name: 'Past threads', value: past ? `${past} (\`modmail history\`)` : 'None', inline: true })
        .setFooter({ text: 'Start a line with // to keep it to staff · modmail close to finish' })
        .setThumbnail(user.displayAvatarURL({ size: 128 }));
    return embed;
}
export const threadControls = (claimed) => buttonRow(button({ id: cid.build(NS, 'claim'), label: claimed ? 'Claimed' : 'Claim', emoji: emoji('claim_ticket'), disabled: claimed }), button({ id: cid.build(NS, 'sub'), label: 'Subscribe', emoji: emoji('inbox') }), button({ id: cid.build(NS, 'close'), label: 'Close', emoji: emoji('close'), style: ButtonStyle.Danger }));

/**
 * Opens a thread for `user` in `guild`. `openedBy` is the staff member for `modmail contact`, null when the member
 * wrote first. Returns { thread } or { error }.
 */
export async function openThread(client, guild, user, { openedBy = null } = {}) {
    const cfg = await configOf(guild.id);
    if (!cfg?.enabled)
        return { error: `ModMail is off in **${guild.name}**.` };
    const [existing] = await db.select().from(T).where(and(eq(T.guildId, guild.id), eq(T.userId, user.id), eq(T.status, 'open'))).limit(1);
    if (existing && guild.channels.cache.has(existing.channelId))
        return { thread: existing, existed: true };
    if (existing)
        await markClosed(existing, { by: null, reason: 'The channel was deleted' });
    const [{ next }] = await db.select({ next: sql`coalesce(max(${T.number}), 0) + 1` }).from(T).where(eq(T.guildId, guild.id));
    const name = fill(cfg.channelName || '{user}', user, guild, String(next).padStart(4, '0'))
        .toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || `modmail-${next}`;
    const parent = cfg.categoryId && guild.channels.cache.get(cfg.categoryId)?.type === ChannelType.GuildCategory ? cfg.categoryId : null;
    const allow = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks];
    const overwrites = [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: guild.members.me.id, allow: [...allow, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.AddReactions] },
        ...cfg.staffRoleIds.filter((id) => guild.roles.cache.has(id)).map((id) => ({ id, allow })),
    ];
    // In a category, staff keep whatever the category gives them; the member is never added.
    const channel = await guild.channels.create({
        name, type: ChannelType.GuildText, parent,
        topic: `ModMail with ${user.username} (${user.id})`,
        permissionOverwrites: parent ? [...guild.channels.cache.get(parent).permissionOverwrites.cache.values()].map((o) => ({ id: o.id, allow: o.allow, deny: o.deny, type: o.type }))
            .filter((o) => o.id !== guild.roles.everyone.id).concat(overwrites) : overwrites,
    }).catch((err) => { logger.warn({ err: err?.message, guildId: guild.id }, 'modmail: could not create the channel'); return null; });
    if (!channel)
        return { error: `**${guild.name}** couldn't open a channel for this. Staff there need to give rival Manage Channels.` };
    const [thread] = await db.insert(T).values({ guildId: guild.id, userId: user.id, channelId: channel.id, number: next, openedBy }).returning();
    openChannels.add(channel.id);
    const ping = cfg.pingStaff && cfg.staffRoleIds.length ? cfg.staffRoleIds.map((r) => `<@&${r}>`).join(' ') : null;
    await channel.send({
        content: ping ?? undefined, embeds: [await headerCard(guild, user, next, { openedBy })],
        components: [threadControls(false)], allowedMentions: { roles: cfg.staffRoleIds },
    }).catch(() => undefined);
    const greeting = fill(cfg.greeting || DEFAULT_GREETING, user, guild, next);
    await user.send({ embeds: [new EmbedBuilder().setColor(ACCENT).setAuthor({ name: guild.name, iconURL: guild.iconURL({ size: 64 }) ?? undefined })
                .setTitle(openedBy ? 'Staff started a conversation with you' : 'Message received').setDescription(greeting.slice(0, 4000))
                .setFooter({ text: 'Reply here and staff will see it' })] }).catch(() => undefined);
    logger.info({ guildId: guild.id, number: next }, 'modmail opened');
    return { thread, channel };
}

/* ----------------------------------------------------------------------------------------------- relaying */

const filesOf = (message) => [...message.attachments.values()].slice(0, 10).map((a) => ({ attachment: a.url, name: a.name ?? 'file' }));
const fileLinks = (message) => [...message.attachments.values()].map((a) => `[${a.name ?? 'file'}](${a.url})`).join('\n');
const stickerLine = (message) => (message.stickers?.size ? `*Sticker: ${[...message.stickers.values()].map((s) => s.name).join(', ')}*` : '');
/** Discord refuses a message over its size limit; then the files go as links instead. */
async function sendWithFiles(target, payload, message) {
    const files = filesOf(message);
    const first = await target.send({ ...payload, files }).catch(() => null);
    if (first || !files.length)
        return first;
    const links = fileLinks(message);
    const embeds = payload.embeds?.map((e) => EmbedBuilder.from(e).setDescription(`${e.data?.description ?? ''}\n\n${links}`.trim().slice(0, 4096)));
    return target.send({ ...payload, embeds }).catch(() => null);
}

/** A member's DM into the staff channel. */
async function relayIn(client, thread, message) {
    const guild = client.guilds.cache.get(thread.guildId);
    const channel = guild?.channels.cache.get(thread.channelId);
    if (!channel) {
        await markClosed(thread, { by: null, reason: 'The channel was deleted' });
        return false;
    }
    const text = [message.content, stickerLine(message)].filter(Boolean).join('\n');
    const embed = new EmbedBuilder().setColor(MEMBER)
        .setAuthor({ name: message.author.globalName ?? message.author.username, iconURL: message.author.displayAvatarURL({ size: 64 }) })
        .setDescription(text ? text.slice(0, 4096) : '*Sent a file*').setFooter({ text: 'Member' }).setTimestamp(message.createdAt);
    const image = [...message.attachments.values()].find((a) => a.contentType?.startsWith('image/'));
    if (image && message.attachments.size === 1) {
        embed.setImage(image.url);
    }
    const subs = thread.subscribers?.length ? thread.subscribers.map((id) => `<@${id}>`).join(' ') : undefined;
    const sent = image && message.attachments.size === 1
        ? await channel.send({ content: subs, embeds: [embed], allowedMentions: { users: thread.subscribers ?? [] } }).catch(() => null)
        : await sendWithFiles(channel, { content: subs, embeds: [embed], allowedMentions: { users: thread.subscribers ?? [] } }, message);
    if (!sent)
        return false;
    const patch = { lastAt: new Date(), messageCount: sql`${T.messageCount} + 1` };
    if (thread.closeAt) {
        Object.assign(patch, { closeAt: null, closePlan: null });
        await channel.send({ embeds: [new EmbedBuilder().setColor(NOTE).setDescription('The member wrote again, so the timed close was cancelled.')] }).catch(() => undefined);
    }
    await db.update(T).set(patch).where(eq(T.id, thread.id));
    return true;
}

/** Who a reply says it is from. */
function signature(member, anonymous) {
    if (anonymous)
        return { name: 'Staff', iconURL: member.guild.iconURL({ size: 64 }) ?? undefined, role: 'Staff' };
    const role = member.roles.hoist?.name ?? member.roles.highest?.name;
    return { name: member.displayName, iconURL: member.displayAvatarURL({ size: 64 }), role: role && role !== '@everyone' ? role : 'Staff' };
}
/**
 * Staff → member. `source` is a Message whose files go along (or null), `text` what to say. Returns
 * { ok, dm } and records the reply for edit and delete.
 */
export async function relayOut(client, thread, member, { text, source = null, anonymous = false }) {
    const user = await client.users.fetch(thread.userId).catch(() => null);
    if (!user)
        return { ok: false, why: 'That account no longer exists.' };
    const who = signature(member, anonymous);
    const embed = new EmbedBuilder().setColor(STAFF).setAuthor({ name: who.name, iconURL: who.iconURL })
        .setDescription(text ? text.slice(0, 4096) : '*Sent a file*').setFooter({ text: `${who.role} · ${member.guild.name}` }).setTimestamp();
    const dm = source ? await sendWithFiles(user, { embeds: [embed] }, source) : await user.send({ embeds: [embed] }).catch(() => null);
    if (!dm)
        return { ok: false, why: `Couldn't DM ${user.username}: their DMs are closed, or they share no server with rival any more.` };
    await db.update(T).set({ lastAt: new Date(), messageCount: sql`${T.messageCount} + 1`, lastReply: { dmId: dm.id, by: member.id, anonymous } })
        .where(eq(T.id, thread.id));
    return { ok: true, dm, embed };
}
/** The copy staff see in the channel when a reply went out through a command. */
export function replyCopy(member, text, anonymous) {
    const who = signature(member, false);
    return new EmbedBuilder().setColor(STAFF).setAuthor({ name: `${who.name}${anonymous ? ' (sent as Staff)' : ''}`, iconURL: who.iconURL })
        .setDescription((text || '*Sent a file*').slice(0, 4096)).setFooter({ text: 'Sent to the member' }).setTimestamp();
}
export const noteCard = (member, text) => new EmbedBuilder().setColor(NOTE).setAuthor({ name: `${member.displayName} · note`, iconURL: member.displayAvatarURL({ size: 64 }) })
    .setDescription(text.slice(0, 4096)).setFooter({ text: 'Only staff see this' });

/* ------------------------------------------------------------------------------------------------ closing */

async function markClosed(thread, { by, reason, token = null }) {
    openChannels.delete(thread.channelId);
    await db.update(T).set({ status: 'closed', closedAt: new Date(), closedBy: by, closeReason: reason ?? null, closeAt: null, closePlan: null, transcriptToken: token })
        .where(eq(T.id, thread.id)).catch(() => undefined);
}
/** Closes now: transcript, the member's DM, the log, then the channel goes. */
export async function closeThread(client, thread, { by = null, reason = null, silent = false } = {}) {
    const guild = client.guilds.cache.get(thread.guildId);
    const channel = guild?.channels.cache.get(thread.channelId);
    const cfg = await configOf(thread.guildId);
    const token = channel ? await saveTranscript(channel, { number: thread.number, kind: 'modmail', ownerId: thread.userId, closedBy: by, openedAt: thread.openedAt }) : null;
    await markClosed(thread, { by, reason, token });
    if (!silent) {
        const user = await client.users.fetch(thread.userId).catch(() => null);
        const closing = fill(cfg?.closing || DEFAULT_CLOSING, user, guild, thread.number);
        const embed = new EmbedBuilder().setColor(ACCENT).setAuthor({ name: guild?.name ?? 'Server', iconURL: guild?.iconURL({ size: 64 }) ?? undefined })
            .setTitle('Conversation closed').setDescription(`${closing}${reason ? `\n\n**Reason:** ${reason}` : ''}`.slice(0, 4096));
        if (token)
            embed.addFields({ name: 'Transcript', value: `[Read it on rival.cx](${transcriptUrl(token)})` });
        await user?.send({ embeds: [embed] }).catch(() => undefined);
    }
    const log = cfg?.logChannelId ? guild?.channels.cache.get(cfg.logChannelId) : null;
    await log?.send({ embeds: [new EmbedBuilder().setColor(ACCENT).setTitle(`ModMail #${String(thread.number).padStart(4, '0')} closed`).addFields({ name: 'Member', value: `<@${thread.userId}>`, inline: true }, { name: 'Closed by', value: by ? `<@${by}>` : 'rival', inline: true }, { name: 'Opened', value: ts(thread.openedAt), inline: true }, { name: 'Messages', value: String(thread.messageCount), inline: true }, ...(thread.claimedBy ? [{ name: 'Claimed by', value: `<@${thread.claimedBy}>`, inline: true }] : []), ...(reason ? [{ name: 'Reason', value: reason.slice(0, 1000) }] : []), ...(token ? [{ name: 'Transcript', value: `[Open](${transcriptUrl(token)})` }] : []), ...(silent ? [{ name: 'Member told', value: 'No (silent)' }] : [])).setTimestamp()],
        allowedMentions: { parse: [] } }).catch(() => undefined);
    if (channel) {
        await channel.send({ embeds: [new EmbedBuilder().setColor(ACCENT).setDescription(`Closed${by ? ` by <@${by}>` : ''}. This channel is deleted in 5 seconds.${token ? ` [Transcript](${transcriptUrl(token)})` : ''}`)], allowedMentions: { parse: [] } }).catch(() => undefined);
        setTimeout(() => void channel.delete('ModMail closed').catch(() => undefined), 5000).unref?.();
    }
    logger.info({ guildId: thread.guildId, number: thread.number }, 'modmail closed');
}
export async function scheduleClose(thread, ms, plan) {
    await db.update(T).set({ closeAt: new Date(Date.now() + ms), closePlan: plan }).where(eq(T.id, thread.id));
}
async function closeDue(client) {
    const due = await db.select().from(T).where(and(eq(T.status, 'open'), isNotNull(T.closeAt), lte(T.closeAt, new Date()))).limit(20);
    for (const thread of due) {
        if (!client.guilds.cache.has(thread.guildId))
            continue;
        await closeThread(client, thread, { by: thread.closePlan?.by ?? null, reason: thread.closePlan?.reason ?? null, silent: Boolean(thread.closePlan?.silent) })
            .catch((err) => logger.warn({ err: err?.message }, 'modmail: timed close failed'));
    }
}

/* ------------------------------------------------------------------------------------------- the DM side */

/** DMs waiting for the member to pick a server: userId → { messages, at }. */
const pending = new Map();
const nudged = new Map();
/** Servers this person shares with rival where ModMail is on. */
async function serversFor(client, user) {
    const rows = await db.select().from(C).where(eq(C.enabled, true));
    const out = [];
    for (const cfg of rows) {
        const guild = client.guilds.cache.get(cfg.guildId);
        if (!guild)
            continue;
        const member = guild.members.cache.get(user.id) ?? await guild.members.fetch(user.id).catch(() => null);
        if (member)
            out.push({ guild, member, cfg });
    }
    return out;
}
/** Account age and time in the server, when the server set a minimum. Null when allowed. */
function refusal({ guild, member, cfg }, user) {
    const day = 86_400_000;
    if (cfg.minAccountAgeDays && Date.now() - user.createdTimestamp < cfg.minAccountAgeDays * day)
        return `Your account needs to be ${cfg.minAccountAgeDays} days old to message **${guild.name}**'s staff.`;
    if (cfg.minMemberDays && member.joinedTimestamp && Date.now() - member.joinedTimestamp < cfg.minMemberDays * day)
        return `You need to have been in **${guild.name}** for ${cfg.minMemberDays} days to message its staff.`;
    return null;
}
function isCommand(client, message) {
    const text = message.content ?? '';
    const me = client.user?.id;
    const body = text.startsWith(',') ? text.slice(1) : me && new RegExp(`^<@!?${me}>\\s*`).test(text) ? text.replace(new RegExp(`^<@!?${me}>\\s*`), '') : null;
    return Boolean(body?.trim() && client.commands.resolve(body));
}
async function onDM(client, message) {
    if (message.author.bot || message.guildId || message.system)
        return;
    if (!message.content && !message.attachments.size && !message.stickers?.size)
        return;
    if (applications?.dmActive?.has?.(message.author.id) || isCommand(client, message))
        return;
    const open = await openThreadsOf(message.author.id);
    for (const thread of open) {
        if (!client.guilds.cache.has(thread.guildId))
            continue;
        if (await relayIn(client, thread, message)) {
            await message.react('✅').catch(() => undefined);
            return;
        }
    }
    // Nothing open: ask where it should go.
    const queue = pending.get(message.author.id);
    if (queue && queue.at > Date.now() - PENDING_MS) {
        queue.messages.push(message);
        queue.messages.splice(0, Math.max(0, queue.messages.length - 10));
        return;
    }
    const shared = await serversFor(client, message.author);
    const servers = [];
    for (const s of shared)
        if (!(await blockOf(s.guild.id, message.author.id)))
            servers.push(s);
    if (shared.length && !servers.length) {
        await message.reply({ content: 'You can\'t reach staff through ModMail in the servers we share.', allowedMentions: { repliedUser: false } }).catch(() => undefined);
        return;
    }
    if (!servers.length) {
        // Only now and then: plenty of DMs to rival are not meant for staff.
        if ((nudged.get(message.author.id) ?? 0) < Date.now() - 3_600_000) {
            nudged.set(message.author.id, Date.now());
            await message.reply({ content: 'None of the servers we share use ModMail, so there is no staff team to send this to. Commands start with `,` here.', allowedMentions: { repliedUser: false } }).catch(() => undefined);
        }
        return;
    }
    pending.set(message.author.id, { messages: [message], at: Date.now() });
    const embed = new EmbedBuilder().setColor(ACCENT).setTitle('Message staff?')
        .setDescription(servers.length === 1
        ? `This will open a private conversation with **${servers[0].guild.name}**'s staff. Your message goes with it.`
        : 'Pick the server whose staff should get this. Your message goes with it.');
    const components = servers.length === 1
        ? [buttonRow(button({ id: cid.build(NS, 'send', servers[0].guild.id), label: `Send to ${servers[0].guild.name}`.slice(0, 80), emoji: emoji('mail'), style: ButtonStyle.Primary }), button({ id: cid.build(NS, 'cancel'), label: 'Cancel' }))]
        : [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'pick')).setPlaceholder('Choose a server')
                .addOptions(servers.slice(0, 25).map((s) => ({ label: s.guild.name.slice(0, 100), value: s.guild.id, description: `${s.guild.memberCount} members`.slice(0, 100) })))),
            buttonRow(button({ id: cid.build(NS, 'cancel'), label: 'Cancel' }))];
    await message.reply({ embeds: [embed], components, allowedMentions: { repliedUser: false } }).catch(() => undefined);
}
/** The member chose a server: open it and send what they wrote meanwhile. */
async function sendTo(client, interaction, guildId) {
    const queue = pending.get(interaction.user.id);
    pending.delete(interaction.user.id);
    if (!queue || queue.at < Date.now() - PENDING_MS) {
        await interaction.update({ embeds: [new EmbedBuilder().setColor(ACCENT).setDescription('That took a while, so nothing was sent. Message me again to start.')], components: [] }).catch(() => undefined);
        return;
    }
    const server = (await serversFor(client, interaction.user)).find((s) => s.guild.id === guildId);
    const why = !server ? 'ModMail is not on there any more.' : await blockOf(guildId, interaction.user.id) ? `You can't message **${server.guild.name}**'s staff through ModMail.` : refusal(server, interaction.user);
    if (why) {
        await interaction.update({ embeds: [new EmbedBuilder().setColor(0xED4245).setDescription(why)], components: [] }).catch(() => undefined);
        return;
    }
    await interaction.update({ embeds: [new EmbedBuilder().setColor(ACCENT).setDescription(`Sending to **${server.guild.name}**…`)], components: [] }).catch(() => undefined);
    const { thread, error } = await openThread(client, server.guild, interaction.user);
    if (error) {
        await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0xED4245).setDescription(error)] }).catch(() => undefined);
        return;
    }
    let delivered = 0;
    for (const message of queue.messages) {
        if (await relayIn(client, thread, message)) {
            delivered += 1;
            await message.react('✅').catch(() => undefined);
        }
    }
    await interaction.editReply({ embeds: [new EmbedBuilder().setColor(ACCENT).setDescription(`Sent to **${server.guild.name}**'s staff${delivered ? '' : ' (your message could not be attached; send it again)'}. Their replies will arrive here.`)] }).catch(() => undefined);
}

/* ----------------------------------------------------------------------------------------- the staff side */

async function onStaffMessage(client, message) {
    if (!openChannels.has(message.channelId) || message.author.bot || message.webhookId || message.system)
        return;
    const text = message.content ?? '';
    if (text.startsWith('//'))
        return;
    const guildConfig = await getGuildConfig(message.guildId);
    const me = client.user.id;
    if (text.startsWith(guildConfig.prefix) || new RegExp(`^<@!?${me}>`).test(text))
        return; // a command, which the dispatcher runs
    const cfg = await configOf(message.guildId);
    if (!cfg?.relayPlain)
        return;
    if (!text && !message.attachments.size)
        return;
    const thread = await threadByChannel(message.channelId);
    if (!thread) {
        openChannels.delete(message.channelId);
        return;
    }
    if (!isStaff(message.member, cfg, guildConfig))
        return;
    const result = await relayOut(client, thread, message.member, { text, source: message, anonymous: cfg.anonymous });
    if (result.ok) {
        await message.react('✅').catch(() => undefined);
        await db.update(T).set({ lastReply: { dmId: result.dm.id, channelMessageId: message.id, by: message.author.id, anonymous: cfg.anonymous } }).where(eq(T.id, thread.id));
    }
    else {
        await message.react('❌').catch(() => undefined);
        await message.reply({ content: result.why, allowedMentions: { repliedUser: false } }).catch(() => undefined);
    }
}

/* ------------------------------------------------------------------------------------------------ buttons */

async function onComponent(client, interaction, [action, ...args]) {
    if (action === 'send')
        return sendTo(client, interaction, args[0]);
    if (action === 'pick')
        return sendTo(client, interaction, interaction.values?.[0]);
    if (action === 'cancel') {
        pending.delete(interaction.user.id);
        return interaction.update({ embeds: [new EmbedBuilder().setColor(ACCENT).setDescription('Cancelled. Nothing was sent.')], components: [] });
    }
    if (!interaction.inCachedGuild())
        return;
    const thread = await threadByChannel(interaction.channelId);
    if (!thread)
        return interaction.reply({ content: 'This ModMail conversation is already closed.', flags: MessageFlags.Ephemeral });
    const cfg = await configOf(interaction.guildId);
    if (!isStaff(interaction.member, cfg, await getGuildConfig(interaction.guildId)))
        return interaction.reply({ content: 'Only staff can do that.', flags: MessageFlags.Ephemeral });
    if (action === 'claim') {
        if (thread.claimedBy)
            return interaction.reply({ content: `<@${thread.claimedBy}> already claimed this.`, flags: MessageFlags.Ephemeral });
        await db.update(T).set({ claimedBy: interaction.user.id }).where(eq(T.id, thread.id));
        await interaction.update({ components: [threadControls(true)] });
        return interaction.followUp({ embeds: [new EmbedBuilder().setColor(ACCENT).setDescription(`${interaction.user} is handling this.`)] });
    }
    if (action === 'sub') {
        const on = !thread.subscribers.includes(interaction.user.id);
        const subscribers = on ? [...thread.subscribers, interaction.user.id] : thread.subscribers.filter((id) => id !== interaction.user.id);
        await db.update(T).set({ subscribers }).where(eq(T.id, thread.id));
        return interaction.reply({ content: on ? 'You will be pinged when they write.' : 'No more pings for you here.', flags: MessageFlags.Ephemeral });
    }
    if (action === 'close') {
        await interaction.reply({ content: 'Closing…', flags: MessageFlags.Ephemeral });
        return closeThread(client, thread, { by: interaction.user.id });
    }
}

/* ----------------------------------------------------------------------------------------------- wiring */

export function registerModmail(client) {
    client.registerComponent({ namespace: NS, execute: (interaction, parts) => onComponent(client, interaction, parts) });
    client.on(Events.MessageCreate, (message) => {
        const run = message.guildId ? onStaffMessage(client, message) : onDM(client, message);
        void run?.catch?.((err) => logger.warn({ err: err?.message }, 'modmail: message failed'));
    });
    // A thread's channel deleted by hand closes the thread (no transcript: the messages went with it).
    client.on(Events.ChannelDelete, (channel) => {
        if (!openChannels.has(channel.id))
            return;
        void threadByChannel(channel.id).then((t) => t && markClosed(t, { by: null, reason: 'The channel was deleted' })).catch(() => undefined);
    });
    const load = () => db.select({ channelId: T.channelId }).from(T).where(eq(T.status, 'open'))
        .then((rows) => rows.forEach((r) => openChannels.add(r.channelId)))
        .catch((err) => logger.warn({ err: err?.message }, 'modmail: could not load open threads'));
    void load();
    setInterval(() => {
        void closeDue(client).catch(() => undefined);
        for (const [id, q] of pending)
            if (q.at < Date.now() - PENDING_MS)
                pending.delete(id);
    }, 60_000).unref?.();
}
/** For commands: remember a thread opened elsewhere (contact). */
export const trackChannel = (id) => openChannels.add(id);
export const _state = { openChannels, pending, onDM, onStaffMessage, onComponent };
