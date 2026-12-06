/**
 * Gift links in giveaways (`giveaway gift`), asked for by hesis on 2026-11-26: "enter the Discord Nitro gift link into
 * the giveaway, so that bounty automatically DMs that user the gift, from whoever hosted it… through a thread, DM, or
 * private created channel".
 *
 * How it works
 *   - The host adds links in a private form (a modal) or the slash command's own box, never in a channel: sniper bots
 *     read every message and claim a discord.gift link within a second. A typed command that carries one is deleted
 *     at once and refused (guardGiftLinks).
 *   - Links live in their own table (giveaway_gifts), never in the giveaway's settings, so the card, the dashboard and
 *     anything else that reads a giveaway can never carry a code. Only the code is stored.
 *   - When the giveaway ends, each winner is sent one link, in order, "from" the giveaway's host (settings.fromId, set
 *     with --from; the person who started it otherwise), by the way the host picked (settings.giftVia): a DM, a private
 *     thread off the giveaway's channel, or a private channel. If that way fails, the others are tried in turn.
 *   - Whatever is left over (more links than winners, a winner nobody could reach, nobody entered, a cancelled
 *     giveaway) is DMed back to whoever added it and marked returned. If even that DM fails, the links stay stored and
 *     the host can see them with "Show my unused links".
 *   - A reroll sends links only to new winners who have none, from what is still stored. Links added after a giveaway
 *     ended go straight to its winners who have none yet.
 */
import {
    ActionRowBuilder, ButtonStyle, ChannelType, ContainerBuilder, MessageFlags, ModalBuilder, OverwriteType,
    PermissionFlagsBits, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder,
    TextInputBuilder, TextInputStyle, ThreadAutoArchiveDuration, UserSelectMenuBuilder,
} from 'discord.js';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { button, buttonRow } from '../../core/branding.js';
import { UsageError } from '../../core/errors.js';
import { db, schema } from '../../db/index.js';
import { logger } from '../../core/logger.js';
import { emoji } from '../../core/emoji.js';

export const GIFT_NS = 'gwgift';
/** discord.gift/CODE and discord.com/gifts/CODE: Nitro, and anything else Discord sells as a gift. */
const GIFT = /(?:https?:\/\/)?(?:www\.)?(?:discord\.gift|(?:ptb\.|canary\.)?discord(?:app)?\.com\/gifts)\/([a-z0-9]{16,32})(?![a-z0-9])/gi;
export const VIA = ['dm', 'thread', 'channel'];
export const VIA_LABEL = { dm: 'a DM', thread: 'a private thread', channel: 'a private channel' };
const VIA_NAME = { dm: 'DM', thread: 'Private thread', channel: 'Private channel' };
/** At most this many links on one giveaway. */
export const MAX_GIFTS = 100;

export const giftLink = (code) => `https://discord.gift/${code}`;
export const fromOf = (giveaway) => giveaway.settings?.fromId ?? giveaway.hostId;
export const viaOf = (giveaway) => (VIA.includes(giveaway.settings?.giftVia) ? giveaway.settings.giftVia : 'dm');
export function hasGiftLink(text) {
    GIFT.lastIndex = 0;
    return GIFT.test(String(text ?? ''));
}
/** Every distinct gift code in some text, in the order written. */
export function giftCodes(text) {
    const out = [];
    for (const m of String(text ?? '').matchAll(GIFT)) {
        if (!out.includes(m[1]))
            out.push(m[1]);
    }
    return out;
}

/**
 * A typed command that has a gift link in it: the message is deleted straight away and the command refused. Reading
 * it at all is already too late if a sniper bot is in the server, so the host is told to check the link.
 */
export async function guardGiftLinks(ctx) {
    const content = ctx.message?.content;
    if (!content || !hasGiftLink(content))
        return;
    await ctx.message.delete().catch(() => undefined);
    throw new UsageError('Never paste a gift link in a channel.', 'Sniper bots claim them within a second. Use `giveaway gift` and add links in its private form. Check that link: if someone already claimed it, it is gone.');
}

/* ------------------------------------------------------------------ storage */

/** The giveaway's links: how many are waiting, sent, and handed back. */
export async function giftCounts(giveawayId) {
    const rows = await db.select({ userId: schema.giveawayGifts.userId, returnedAt: schema.giveawayGifts.returnedAt })
        .from(schema.giveawayGifts).where(eq(schema.giveawayGifts.giveawayId, giveawayId));
    return {
        waiting: rows.filter((r) => !r.userId && !r.returnedAt).length,
        sent: rows.filter((r) => r.userId).length,
        returned: rows.filter((r) => r.returnedAt && !r.userId).length,
    };
}

/** Stores new codes for a giveaway. Codes it already has are skipped. */
export async function addGifts(giveawayId, codes, userId) {
    const existing = await db.select({ code: schema.giveawayGifts.code }).from(schema.giveawayGifts)
        .where(eq(schema.giveawayGifts.giveawayId, giveawayId));
    const have = new Set(existing.map((r) => r.code));
    const unique = [...new Set(codes)];
    const fresh = unique.filter((c) => !have.has(c)).slice(0, Math.max(0, MAX_GIFTS - existing.length));
    if (fresh.length) {
        await db.insert(schema.giveawayGifts)
            .values(fresh.map((code) => ({ giveawayId, code, addedBy: userId })))
            .onConflictDoNothing();
    }
    return { added: fresh.length, skipped: unique.length - fresh.length };
}

/* ----------------------------------------------------------------- sending */

const fetchChannel = (client, id) => client.channels.cache.get(id) ?? client.channels.fetch(id).catch(() => null);
const nameOf = (member, user) => member?.displayName ?? user?.globalName ?? user?.username ?? 'someone';

async function giftText(client, giveaway, winnerId, code, { mention = false } = {}) {
    const guild = client.guilds.cache.get(giveaway.guildId);
    const fromId = fromOf(giveaway);
    const from = await guild?.members.fetch(fromId).catch(() => null);
    const fromName = nameOf(from, from?.user ?? await client.users.fetch(fromId).catch(() => null));
    const link = `https://discord.com/channels/${giveaway.guildId}/${giveaway.channelId}/${giveaway.messageId}`;
    return [
        `${emoji('gift')} ${mention ? `<@${winnerId}>, you` : 'You'} won **${giveaway.prize}**${guild ? ` in **${guild.name}**` : ''}!`,
        `Here is your gift from **${fromName}** (<@${fromId}>):`,
        giftLink(code),
        `-# A gift link works once, for whoever opens it first: claim it now and keep it to yourself. [The giveaway](${link})`,
    ].join('\n');
}

const SENDERS = {
    async dm(client, giveaway, winnerId, code) {
        const user = await client.users.fetch(winnerId).catch(() => null);
        if (!user)
            return false;
        await user.send({ content: await giftText(client, giveaway, winnerId, code), allowedMentions: { parse: [] } });
        return true;
    },
    async thread(client, giveaway, winnerId, code) {
        const guild = client.guilds.cache.get(giveaway.guildId);
        const home = await fetchChannel(client, giveaway.channelId);
        // Private threads only exist under ordinary text channels.
        if (!guild || home?.type !== ChannelType.GuildText)
            return false;
        if (!home.permissionsFor(guild.members.me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.CreatePrivateThreads, PermissionFlagsBits.SendMessagesInThreads]))
            return false;
        const winner = await guild.members.fetch(winnerId).catch(() => null);
        if (!winner)
            return false;
        const thread = await home.threads.create({
            name: `🎁 ${nameOf(winner, winner.user)}'s prize`.slice(0, 100),
            type: ChannelType.PrivateThread,
            invitable: false,
            autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
            reason: `Giveaway prize for ${winner.user.tag}`,
        });
        try {
            for (const id of new Set([winnerId, fromOf(giveaway), giveaway.hostId]))
                await thread.members.add(id).catch(() => undefined);
            await thread.send({ content: await giftText(client, giveaway, winnerId, code, { mention: true }), allowedMentions: { users: [winnerId] } });
        }
        catch (err) {
            await thread.delete().catch(() => undefined);
            throw err;
        }
        return true;
    },
    async channel(client, giveaway, winnerId, code) {
        const guild = client.guilds.cache.get(giveaway.guildId);
        const me = guild?.members.me;
        if (!guild || !me?.permissions.has(PermissionFlagsBits.ManageChannels))
            return false;
        const winner = await guild.members.fetch(winnerId).catch(() => null);
        if (!winner)
            return false;
        const home = await fetchChannel(client, giveaway.channelId);
        const parent = home?.parentId && guild.channels.cache.get(home.parentId)?.type === ChannelType.GuildCategory ? home.parentId : null;
        const can = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory];
        const people = [...new Set([winnerId, fromOf(giveaway), giveaway.hostId])];
        const slug = nameOf(winner, winner.user).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'winner';
        const channel = await guild.channels.create({
            name: `prize-${slug}`.slice(0, 90),
            type: ChannelType.GuildText,
            parent,
            topic: `A prize from the giveaway for ${giveaway.prize}. Close it when you're done.`.slice(0, 1000),
            permissionOverwrites: [
                { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
                ...people.map((id) => ({ id, type: OverwriteType.Member, allow: can })),
                { id: me.id, type: OverwriteType.Member, allow: can },
            ],
            reason: `Giveaway prize for ${winner.user.tag}`,
        });
        try {
            await channel.send({
                content: await giftText(client, giveaway, winnerId, code, { mention: true }),
                components: [buttonRow(button({ id: cid.build(GIFT_NS, 'close', channel.id), label: 'Close this channel', style: ButtonStyle.Secondary }))],
                allowedMentions: { users: [winnerId] },
            });
        }
        catch (err) {
            await channel.delete().catch(() => undefined);
            throw err;
        }
        return true;
    },
};

/** Sends one code to one winner the host's way, then the other ways in turn. The way it went, or null. */
async function sendGift(client, giveaway, winnerId, code) {
    const first = viaOf(giveaway);
    for (const via of [first, ...VIA.filter((v) => v !== first)]) {
        const ok = await SENDERS[via](client, giveaway, winnerId, code).catch((err) => {
            logger.warn({ err: err?.message, giveawayId: giveaway.id, via }, 'giveaway gift could not be sent this way');
            return false;
        });
        if (ok)
            return via;
    }
    return null;
}

/**
 * Gives leftover links back to whoever added them, by DM, and marks them returned. Each item is a gift and, when it
 * was meant for a winner nobody could reach, that winner, so the host knows whose link to hand over. A host whose
 * DMs are closed keeps them stored (they show under "Show my unused links").
 */
async function handBack(client, giveaway, items, { why } = {}) {
    const byOwner = new Map();
    for (const item of items)
        byOwner.set(item.gift.addedBy, [...(byOwner.get(item.gift.addedBy) ?? []), item]);
    for (const [owner, list] of byOwner) {
        const user = await client.users.fetch(owner).catch(() => null);
        const many = list.length !== 1;
        const missed = list.filter((x) => x.for);
        const spare = list.filter((x) => !x.for);
        const lines = [
            `${emoji('gift')} **${list.length} gift link${many ? 's' : ''} from your giveaway for ${giveaway.prize} ${many ? 'were' : 'was'} not given out.**`,
            ...missed.map((x) => `<@${x.for}> could not be reached (DMs closed, and no thread or channel could be made). Their link, to hand over yourself: ${giftLink(x.gift.code)}`),
            ...(spare.length ? [`${why ?? (spare.length === 1 ? 'One more link than winners' : 'More links than winners')}:`, ...spare.map((x) => giftLink(x.gift.code))] : []),
            `-# ${many ? 'They are' : 'It is'} yours again: nobody else was sent ${many ? 'them' : 'it'}.`,
        ];
        const sent = await user?.send({ content: lines.join('\n').slice(0, 2000), allowedMentions: { parse: [] } }).then(() => true, () => false);
        if (sent) {
            await db.update(schema.giveawayGifts).set({ returnedAt: new Date() })
                .where(inArray(schema.giveawayGifts.id, list.map((x) => x.gift.id)));
        }
        else {
            logger.info({ giveawayId: giveaway.id, count: list.length }, 'giveaway gifts kept: the host could not be DMed');
        }
    }
}

/**
 * Sends a link to each winner who has none yet. Called when a giveaway ends, when it is rerolled, and when links are
 * added to one that has already ended. Leftovers go back to the host.
 */
export async function deliverGifts(client, giveaway, winners) {
    const all = await db.select().from(schema.giveawayGifts)
        .where(eq(schema.giveawayGifts.giveawayId, giveaway.id)).orderBy(asc(schema.giveawayGifts.id));
    if (!all.length)
        return { sent: 0 };
    const have = new Set(all.filter((g) => g.userId).map((g) => g.userId));
    const queue = all.filter((g) => !g.userId && !g.returnedAt);
    if (!queue.length)
        return { sent: 0 };
    if (!winners.length) {
        await handBack(client, giveaway, queue.map((gift) => ({ gift })), { why: 'Nobody entered' });
        return { sent: 0 };
    }
    const failed = [];
    let sent = 0;
    for (const winner of winners) {
        if (have.has(winner))
            continue;
        const gift = queue.shift();
        if (!gift)
            break;
        const via = await sendGift(client, giveaway, winner, gift.code);
        if (via) {
            await db.update(schema.giveawayGifts).set({ userId: winner, via, sentAt: new Date() })
                .where(and(eq(schema.giveawayGifts.id, gift.id), isNull(schema.giveawayGifts.userId)));
            have.add(winner);
            sent += 1;
        }
        else {
            failed.push({ gift, for: winner });
        }
    }
    const back = [...failed, ...queue.map((gift) => ({ gift }))];
    if (back.length)
        await handBack(client, giveaway, back);
    logger.info({ giveawayId: giveaway.id, sent, back: back.length }, 'giveaway gifts delivered');
    return { sent };
}

/** A cancelled giveaway: every link not yet sent goes back. */
export async function returnAllGifts(client, giveaway) {
    const left = await db.select().from(schema.giveawayGifts)
        .where(and(eq(schema.giveawayGifts.giveawayId, giveaway.id), isNull(schema.giveawayGifts.userId), isNull(schema.giveawayGifts.returnedAt)));
    if (left.length)
        await handBack(client, giveaway, left.map((gift) => ({ gift })), { why: 'The giveaway was cancelled' });
}

/* -------------------------------------------------------------------- panel */

/** The gift panel: what is waiting, who it is from, how it is sent, and the buttons to change any of it. */
export async function giftPanel(giveaway) {
    const { waiting, sent, returned } = await giftCounts(giveaway.id);
    const id = String(giveaway.id);
    const via = viaOf(giveaway);
    const ended = giveaway.status !== 'running';
    const shortfall = !ended && waiting && waiting < giveaway.winnerCount ? `\n-# ${giveaway.winnerCount} winners, ${waiting} link${waiting === 1 ? '' : 's'}: ${giveaway.winnerCount - waiting} winner${giveaway.winnerCount - waiting === 1 ? '' : 's'} would get none.` : '';
    const extra = !ended && waiting > giveaway.winnerCount ? `\n-# More links than winners: the extras come back to you when it ends.` : '';
    const container = new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${emoji('gift')}  Gifts for ${giveaway.prize}`.slice(0, 300)))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent([
            `**${waiting}** waiting · **${sent}** sent${returned ? ` · **${returned}** handed back` : ''}`,
            `From <@${fromOf(giveaway)}> · sent by ${VIA_LABEL[via]}${via === 'dm' ? '' : ' (a DM if that fails)'}`,
            ended
                ? 'This giveaway has ended: links you add now go straight to its winners who have none yet.'
                : 'When it ends, each winner is sent one link. Add them in the private form: never paste one in a channel.',
        ].join('\n') + shortfall + extra))
        .addActionRowComponents(buttonRow(
            button({ id: cid.build(GIFT_NS, 'add', id), label: 'Add gift links', emoji: emoji('gift'), style: ButtonStyle.Primary, disabled: giveaway.status === 'cancelled' }),
            button({ id: cid.build(GIFT_NS, 'show', id), label: 'Show my unused links', style: ButtonStyle.Secondary, disabled: !waiting }),
        ))
        .addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(cid.build(GIFT_NS, 'via', id))
            .setPlaceholder('How winners get their gift')
            .addOptions(VIA.map((v) => ({ label: `Send by ${VIA_NAME[v].toLowerCase()}`, value: v, default: v === via, description: v === 'dm' ? 'Straight to their DMs' : v === 'thread' ? 'A thread only they and the host can see' : 'A channel only they and the host can see' })))))
        .addActionRowComponents(new ActionRowBuilder().addComponents(new UserSelectMenuBuilder()
            .setCustomId(cid.build(GIFT_NS, 'from', id))
            .setPlaceholder('Who the gift is from')
            .setDefaultUsers(fromOf(giveaway))
            .setMinValues(1).setMaxValues(1)));
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

const isAdmin = (member) => Boolean(member?.permissions?.has?.(PermissionFlagsBits.ManageGuild));

/**
 * The panel's buttons, selects and form, and the "Close this channel" button in a prize channel. Only the giveaway's
 * host (or someone with Manage Server) can touch the panel. `refresh` redraws the giveaway's card after the host changes.
 */
export function registerGiftPanel(client, { refresh }) {
    client.registerComponent({
        namespace: GIFT_NS,
        async execute(interaction, [action, rawId]) {
            if (action === 'close') {
                const channel = interaction.channel;
                const allowed = isAdmin(interaction.member)
                    || interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)
                    || channel?.permissionOverwrites?.cache.get(interaction.user.id)?.type === OverwriteType.Member;
                if (!allowed || channel?.id !== rawId) {
                    await interaction.reply({ content: 'Only the winner, the host or an admin can close this.', flags: MessageFlags.Ephemeral });
                    return;
                }
                await interaction.reply({ content: 'Closing.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
                await channel.delete(`Prize channel closed by ${interaction.user.tag}`).catch(() => undefined);
                return;
            }
            const [giveaway] = await db.select().from(schema.giveaways).where(eq(schema.giveaways.id, Number(rawId))).limit(1);
            if (!giveaway || giveaway.guildId !== interaction.guildId) {
                await interaction.reply({ content: 'That giveaway is gone.', flags: MessageFlags.Ephemeral });
                return;
            }
            if (interaction.user.id !== giveaway.hostId && !isAdmin(interaction.member)) {
                await interaction.reply({ content: 'Only the host of this giveaway, or someone with Manage Server, can change its gifts.', flags: MessageFlags.Ephemeral });
                return;
            }
            if (action === 'add' && interaction.isButton()) {
                await interaction.showModal(new ModalBuilder()
                    .setCustomId(cid.build(GIFT_NS, 'm_add', rawId))
                    .setTitle('Add gift links')
                    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
                        .setCustomId('links').setLabel('Gift links, one per line').setStyle(TextInputStyle.Paragraph)
                        .setPlaceholder('https://discord.gift/…').setRequired(true).setMaxLength(4000))));
                return;
            }
            if (action === 'm_add' && interaction.isModalSubmit()) {
                const codes = giftCodes(interaction.fields.getTextInputValue('links'));
                if (!codes.length) {
                    await interaction.reply({ content: 'No gift links in that. They look like `https://discord.gift/…`.', flags: MessageFlags.Ephemeral });
                    return;
                }
                const { added, skipped } = await addGifts(giveaway.id, codes, interaction.user.id);
                // Opened from the panel: redraw it in place, then say what happened privately.
                const fromPanel = interaction.isFromMessage();
                if (fromPanel)
                    await interaction.update(await giftPanel(giveaway));
                else
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                let note = '';
                if (giveaway.status === 'ended' && added) {
                    const { sent } = await deliverGifts(client, giveaway, giveaway.winnerIds ?? []);
                    note = sent ? ` Sent ${sent} to winners who had none.` : ' Every winner already had one, so they went back to you.';
                    if (fromPanel)
                        await interaction.editReply(await giftPanel(giveaway)).catch(() => undefined);
                }
                const text = `Added **${added}** link${added === 1 ? '' : 's'}.${note}${skipped ? `\n-# ${skipped} skipped (already added, or over ${MAX_GIFTS}).` : ''}`;
                if (fromPanel)
                    await interaction.followUp({ content: text, flags: MessageFlags.Ephemeral });
                else
                    await interaction.editReply({ content: text });
                return;
            }
            if (action === 'show' && interaction.isButton()) {
                const mine = await db.select({ code: schema.giveawayGifts.code }).from(schema.giveawayGifts)
                    .where(and(eq(schema.giveawayGifts.giveawayId, giveaway.id), eq(schema.giveawayGifts.addedBy, interaction.user.id), isNull(schema.giveawayGifts.userId), isNull(schema.giveawayGifts.returnedAt)));
                await interaction.reply({
                    content: mine.length ? `Your unused links (only you can see this):\n${mine.map((g) => giftLink(g.code)).join('\n')}`.slice(0, 2000) : 'You have no unused links on this giveaway.',
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }
            if (action === 'via' && interaction.isStringSelectMenu()) {
                const via = VIA.includes(interaction.values[0]) ? interaction.values[0] : 'dm';
                const settings = { ...giveaway.settings, giftVia: via };
                await db.update(schema.giveaways).set({ settings }).where(eq(schema.giveaways.id, giveaway.id));
                await interaction.update(await giftPanel({ ...giveaway, settings }));
                return;
            }
            if (action === 'from' && interaction.isUserSelectMenu()) {
                const user = interaction.users.first();
                if (!user || user.bot) {
                    await interaction.reply({ content: 'Pick a person, not a bot.', flags: MessageFlags.Ephemeral });
                    return;
                }
                const settings = { ...giveaway.settings, fromId: user.id };
                await db.update(schema.giveaways).set({ settings }).where(eq(schema.giveaways.id, giveaway.id));
                await interaction.update(await giftPanel({ ...giveaway, settings }));
                await refresh(client, giveaway.id).catch(() => undefined);
                return;
            }
        },
    });
}
