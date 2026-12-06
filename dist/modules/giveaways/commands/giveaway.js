/**
 * Giveaways.
 *
 * Four ways to run one, all sharing the same entry list and draw:
 *
 *   giveaway start    the bot posts the giveaway card
 *   giveaway react    a giveaway on a message someone already posted: people react to
 *                     *that message* to enter, and the bot never edits it
 *   giveaway button   the bot posts the host's own words with an Enter button
 *   (config)          `giveaway config` decides how entry and results work by default
 *
 * Entry is a button, a reaction, or both (the server's choice). A person is on the list once
 * however they got there: the button and the reaction write to the same row, and when a
 * giveaway ends the reactions are reconciled against the list, so a reaction made while the
 * bot was offline still counts.
 *
 * The result is a message, a thread with the winners and the host, or both. If a thread cannot
 * be made, the winners are announced as a message instead, so they are never silent.
 *
 * A giveaway can be "from" someone other than whoever started it (--from, or the gift panel), and can carry Discord
 * gift links that each winner is sent automatically when it ends (`giveaway gift`, ../gifts.js).
 */
import { randomBytes } from 'node:crypto';
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ContainerBuilder, Events, MediaGalleryBuilder, MediaGalleryItemBuilder,
    MessageFlags, PermissionFlagsBits, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder,
    ThreadAutoArchiveDuration,
} from 'discord.js';
import { and, desc, eq, inArray, lte, notInArray, sql } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand, parseDuration } from '../../../core/command.js';
import { NotFoundError, PermissionError, UsageError } from '../../../core/errors.js';
import { buildEmbed, button, buttonRow, card as v2card, humanDuration, ts } from '../../../core/branding.js';
import { readCommandOptions } from '../../../core/options.js';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';
import { emoji, lazyEmoji } from '../../../core/emoji.js';
import {
    DEFAULT_NO_ENTRY_TEXT, DEFAULT_THREAD_NAME, DEFAULT_WIN_TEXT, LIMITS, canHost, emojiKey, fill, getSettings,
    openSettingsPanel, parseEmoji, reactable, reactionKey, registerGiveawayConfig, requirementsFrom, snapshot,
} from '../settings.js';
import { canSeeClaims, claimsCard, designedCard, formButton, registerWinnerForms } from '../design.js';
import { deliverGifts, fromOf, giftPanel, guardGiftLinks, registerGiftPanel, returnAllGifts, addGifts, giftCodes, VIA, VIA_LABEL } from '../gifts.js';

const NS = 'gw';
const CONFETTI = lazyEmoji('confetti');
const LINK = /discord(?:app)?\.com\/channels\/(\d+)\/(\d+)\/(\d+)/i;
const ID = /^\d{17,20}$/;

/* ---------------------------------------------------------------- render */

/** "React with 🎉 to enter" and the like, for the entry modes that are not just the button. */
function howToEnter(giveaway) {
    if (giveaway.entryMode === 'reaction')
        return `React with ${giveaway.emoji} to enter`;
    if (giveaway.entryMode === 'both')
        return `Press **Enter** or react with ${giveaway.emoji}`;
    return null;
}

function resultLine(giveaway, ended) {
    if (!ended)
        return `Ends ${ts(giveaway.endsAt)} · ${ts(giveaway.endsAt, 'f')}`;
    return giveaway.winnerIds.length
        ? `${emoji('trophy')} **Winners:** ${giveaway.winnerIds.map((id) => `<@${id}>`).join(', ')}`
        : '**Nobody entered.**';
}

function card(giveaway, ended = false, server = '') {
    const requirements = describeRequirements(giveaway);
    const enter = ended ? null : howToEnter(giveaway);
    // The server's own design from the dashboard (../design.js), for the cards bounty posts itself.
    if (giveaway.settings?.design && !giveaway.settings?.custom && !giveaway.onExistingMessage) {
        const c = designedCard(giveaway, ended, { result: resultLine(giveaway, ended), server, requirements: requirements ?? '' });
        if (enter)
            c.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${enter}`));
        return c;
    }
    const container = new ContainerBuilder();
    // A container, because a real hairline separator only exists in
    // Components V2 — a classic embed can only fake one with dashes.
    if (giveaway.settings?.custom) {
        // The host's own words, as written.
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(String(giveaway.description ?? giveaway.prize).slice(0, 3500)));
        if (giveaway.imageUrl)
            container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(giveaway.imageUrl)));
        container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent([
            resultLine(giveaway, ended),
            `${emoji('crown')} **Hosted by:** <@${fromOf(giveaway)}> · ${emoji('trophy')} **Winners:** \`${giveaway.winnerCount}\` · ${emoji('members')} **Entries:** \`${giveaway.entryCount}\``,
            ...(enter ? [enter] : []),
            ...(requirements ? ['', '**Requirements**', requirements] : []),
        ].join('\n')));
        return container;
    }
    const lines = [
        resultLine(giveaway, ended),
        '',
        `${emoji('crown')} **Hosted by:** <@${fromOf(giveaway)}>`,
        `${emoji('members')} **Entries:** \`${giveaway.entryCount}\``,
        `${emoji('trophy')} **Winners:** \`${giveaway.winnerCount}\``,
        ...(enter ? ['', enter] : []),
        ...(giveaway.description ? ['', giveaway.description] : []),
        ...(requirements ? ['', `**Requirements**`, requirements] : []),
    ];
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${emoji('gift')}  ${giveaway.prize}`));
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
    if (giveaway.imageUrl) {
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(giveaway.imageUrl)));
    }
    return container;
}
/** The full message: container plus the entry buttons inside it. */
function cardMessage(giveaway, ended = false, server = '') {
    const container = card(giveaway, ended, server);
    container.addActionRowComponents(entryRow(giveaway, ended));
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
}
function describeRequirements(giveaway) {
    const r = giveaway.requirements;
    const lines = [];
    if (r.requiredRoleIds?.length)
        lines.push(`Must have ${r.requiredRoleIds.map((i) => `<@&${i}>`).join(' ')}`);
    if (r.blockedRoleIds?.length)
        lines.push(`Blocked for ${r.blockedRoleIds.map((i) => `<@&${i}>`).join(' ')}`);
    if (r.minAccountAgeDays)
        lines.push(`Account at least **${r.minAccountAgeDays}** days old`);
    if (r.minJoinAgeDays)
        lines.push(`In the server **${r.minJoinAgeDays}** days`);
    if (r.requireBoost)
        lines.push('Must be **boosting** the server');
    if (r.bonusEntries && Object.keys(r.bonusEntries).length) {
        lines.push(Object.entries(r.bonusEntries)
            .map(([role, n]) => `<@&${role}> gets **${n}×** entries`).join('\n'));
    }
    return lines.join('\n') || null;
}
/**
 * The entry button with the count baked into its label, plus a passive view. A giveaway that is
 * entered by reaction only has no Enter button, just the list of who is in.
 */
const entryRow = (giveaway, disabled = false) => {
    const showEnter = giveaway.entryMode !== 'reaction';
    return buttonRow(...(showEnter ? [button({
            id: cid.build(NS, 'enter', String(giveaway.id)),
            label: `Enter (${giveaway.entryCount})`,
            emoji: emoji('gift'),
            style: ButtonStyle.Secondary,
            disabled,
        })] : []), button({
        id: cid.build(NS, 'who', String(giveaway.id)),
        label: showEnter ? 'View entries' : `View entries (${giveaway.entryCount})`,
    }));
};

/* ---------------------------------------------------- reactions being watched */

/**
 * message id → giveaway id, for every running giveaway that takes reactions. Reactions happen
 * everywhere, all the time; this keeps the database out of it unless a message is one of ours.
 * It is refreshed from the database at most once a minute, and by the sweep.
 */
const watched = new Map();
let watchedAt = 0;
async function loadWatched(force = false) {
    if (!force && Date.now() - watchedAt < 60_000)
        return;
    watchedAt = Date.now();
    const rows = await db.select({ id: schema.giveaways.id, messageId: schema.giveaways.messageId }).from(schema.giveaways)
        .where(and(eq(schema.giveaways.status, 'running'), inArray(schema.giveaways.entryMode, ['reaction', 'both'])));
    watched.clear();
    for (const row of rows)
        watched.set(row.messageId, row.id);
}

const refusalSpam = new Map();
async function onReaction(client, reaction, user, adding) {
    if (user.partial)
        user = await user.fetch().catch(() => user);
    if (user.bot)
        return;
    await loadWatched();
    const id = watched.get(reaction.message.id);
    if (!id)
        return;
    const [giveaway] = await db.select().from(schema.giveaways).where(eq(schema.giveaways.id, id)).limit(1);
    if (!giveaway || giveaway.status !== 'running' || reactionKey(reaction.emoji) !== emojiKey(giveaway.emoji))
        return;

    if (!adding) {
        // Taking a reaction back leaves the giveaway, but only if the reaction is how they entered.
        const gone = await db.delete(schema.giveawayEntries).where(and(
            eq(schema.giveawayEntries.giveawayId, id), eq(schema.giveawayEntries.userId, user.id), eq(schema.giveawayEntries.source, 'reaction'),
        )).returning({ userId: schema.giveawayEntries.userId });
        if (gone.length) {
            await bumpCount(id, -1);
            await refreshCard(client, id).catch(() => undefined);
        }
        return;
    }

    const guild = client.guilds.cache.get(giveaway.guildId);
    const member = await guild?.members.fetch(user.id).catch(() => null);
    if (!member)
        return;
    const refusal = await checkRequirements(member, giveaway);
    if (refusal) {
        await reaction.users.remove(user.id).catch(() => undefined);
        const key = `${id}:${user.id}`;
        if (Date.now() - (refusalSpam.get(key) ?? 0) > 60_000) {
            refusalSpam.set(key, Date.now());
            await user.send({ content: `You cannot enter **${giveaway.prize}** in **${guild.name}**: ${refusal}` }).catch(() => undefined);
        }
        return;
    }
    const added = await db.insert(schema.giveawayEntries)
        .values({ giveawayId: id, userId: user.id, weight: bonusFor(member, giveaway), source: 'reaction' })
        .onConflictDoNothing().returning({ userId: schema.giveawayEntries.userId });
    if (added.length) {
        await bumpCount(id, 1);
        await refreshCard(client, id).catch(() => undefined);
    }
}

/**
 * Before a reaction giveaway is drawn, make the list match the reactions on the message:
 * add people who reacted while the bot was offline, drop people who took it back.
 * Skipped quietly if the message or its reaction is gone.
 */
async function reconcileReactions(client, giveaway) {
    const channel = client.channels.cache.get(giveaway.channelId) ?? await client.channels.fetch(giveaway.channelId).catch(() => null);
    const message = await channel?.messages?.fetch(giveaway.messageId).catch(() => null);
    const guild = client.guilds.cache.get(giveaway.guildId);
    if (!message || !guild)
        return;
    const wanted = emojiKey(giveaway.emoji);
    const found = message.reactions.cache.find((r) => reactionKey(r.emoji) === wanted);
    const reacted = new Set();
    let complete = true;
    if (found) {
        let after;
        for (let page = 0; page < 10; page += 1) {
            const users = await found.users.fetch({ limit: 100, after }).catch(() => null);
            if (!users) {
                complete = false;
                break;
            }
            for (const u of users.values())
                if (!u.bot)
                    reacted.add(u.id);
            if (users.size < 100)
                break;
            after = users.last().id;
            if (page === 9)
                complete = false;
        }
    }
    const existing = new Set((await db.select({ userId: schema.giveawayEntries.userId }).from(schema.giveawayEntries)
        .where(eq(schema.giveawayEntries.giveawayId, giveaway.id))).map((r) => r.userId));
    for (const userId of reacted) {
        if (existing.has(userId))
            continue;
        const member = await guild.members.fetch(userId).catch(() => null);
        if (!member || await checkRequirements(member, giveaway))
            continue;
        await db.insert(schema.giveawayEntries)
            .values({ giveawayId: giveaway.id, userId, weight: bonusFor(member, giveaway), source: 'reaction' })
            .onConflictDoNothing();
    }
    // Only trust "not in the reactions" when every page of them was read.
    if (complete) {
        await db.delete(schema.giveawayEntries).where(and(
            eq(schema.giveawayEntries.giveawayId, giveaway.id), eq(schema.giveawayEntries.source, 'reaction'),
            ...(reacted.size ? [notInArray(schema.giveawayEntries.userId, [...reacted])] : []),
        ));
    }
    const [{ count }] = await db.select({ count: sql `count(*)::int` }).from(schema.giveawayEntries)
        .where(eq(schema.giveawayEntries.giveawayId, giveaway.id));
    await db.update(schema.giveaways).set({ entryCount: count }).where(eq(schema.giveaways.id, giveaway.id));
}

/* -------------------------------------------------------------- entering */
export function registerGiveaways(client) {
    registerGiveawayConfig(client);
    // "Fill in winner form" under results (../design.js).
    registerWinnerForms(client);
    registerGiftPanel(client, { refresh: refreshCard });
    client.on(Events.MessageReactionAdd, (reaction, user) => {
        void onReaction(client, reaction, user, true).catch((err) => logger.warn({ err: err.message }, 'giveaway reaction failed'));
    });
    client.on(Events.MessageReactionRemove, (reaction, user) => {
        void onReaction(client, reaction, user, false).catch((err) => logger.warn({ err: err.message }, 'giveaway reaction removal failed'));
    });
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, rawId]) {
            if (!interaction.isButton())
                return;
            const id = Number(rawId);
            const [giveaway] = await db.select().from(schema.giveaways)
                .where(eq(schema.giveaways.id, id)).limit(1);
            if (!giveaway) {
                await interaction.reply({ content: 'That giveaway is gone.', flags: MessageFlags.Ephemeral });
                return;
            }
            if (action === 'who') {
                const entries = await db.select().from(schema.giveawayEntries)
                    .where(eq(schema.giveawayEntries.giveawayId, id))
                    .orderBy(desc(schema.giveawayEntries.enteredAt)).limit(20);
                await interaction.reply({
                    embeds: [buildEmbed({}, {
                            title: `${giveaway.entryCount} entries`,
                            description: entries.length
                                ? entries.map((e) => `<@${e.userId}>${e.weight > 1 ? ` ×${e.weight}` : ''}`).join('\n')
                                : 'Nobody yet.',
                            footer: entries.length === 20 ? 'Showing the 20 most recent' : undefined,
                        })],
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }
            if (giveaway.status !== 'running') {
                await interaction.reply({ content: 'That giveaway has ended.', flags: MessageFlags.Ephemeral });
                return;
            }
            const refusal = await checkRequirements(interaction.member, giveaway);
            if (refusal) {
                await interaction.reply({
                    embeds: [buildEmbed({}, { tone: 'danger', title: 'You cannot enter', description: refusal })],
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }
            // Leaving is the same button, so a misclick is undoable (unless the server turned that off).
            const [existing] = await db.select().from(schema.giveawayEntries).where(and(eq(schema.giveawayEntries.giveawayId, id), eq(schema.giveawayEntries.userId, interaction.user.id))).limit(1);
            if (existing) {
                if (giveaway.settings?.allowLeave === false) {
                    await interaction.reply({ content: 'You are already in.', flags: MessageFlags.Ephemeral });
                    return;
                }
                await db.delete(schema.giveawayEntries).where(and(eq(schema.giveawayEntries.giveawayId, id), eq(schema.giveawayEntries.userId, interaction.user.id)));
                await bumpCount(id, -1);
                await interaction.reply({ content: 'Entry removed.', flags: MessageFlags.Ephemeral });
                await refreshCard(client, id).catch(() => undefined);
                return;
            }
            const weight = bonusFor(interaction.member, giveaway);
            await db.insert(schema.giveawayEntries)
                .values({ giveawayId: id, userId: interaction.user.id, weight, source: 'button' })
                .onConflictDoNothing();
            await bumpCount(id, 1);
            await interaction.reply({
                content: weight > 1 ? `You are in, with **${weight}×** entries.` : 'You are in. Good luck.',
                flags: MessageFlags.Ephemeral,
            });
            await refreshCard(client, id).catch(() => undefined);
        },
    });
}
async function checkRequirements(member, giveaway) {
    const r = giveaway.requirements;
    if (r.requiredRoleIds?.length && !r.requiredRoleIds.some((id) => member.roles.cache.has(id))) {
        return `You need one of ${r.requiredRoleIds.map((i) => `<@&${i}>`).join(' ')}.`;
    }
    if (r.blockedRoleIds?.some((id) => member.roles.cache.has(id))) {
        return 'One of your roles is blocked from this giveaway.';
    }
    if (r.requireBoost && !member.premiumSince) {
        return 'Only server boosters can enter this one.';
    }
    if (r.minAccountAgeDays) {
        const age = Date.now() - member.user.createdTimestamp;
        if (age < r.minAccountAgeDays * 86_400_000) {
            return `Your account has to be at least **${r.minAccountAgeDays}** days old.`;
        }
    }
    if (r.minJoinAgeDays && member.joinedTimestamp) {
        const age = Date.now() - member.joinedTimestamp;
        if (age < r.minJoinAgeDays * 86_400_000) {
            return `You have to have been here **${r.minJoinAgeDays}** days.`;
        }
    }
    return null;
}
function bonusFor(member, giveaway) {
    const bonus = giveaway.requirements.bonusEntries ?? {};
    let weight = 1;
    for (const [roleId, entries] of Object.entries(bonus)) {
        if (member.roles.cache.has(roleId))
            weight = Math.max(weight, entries);
    }
    return Math.min(weight, 20);
}
const bumpCount = (id, delta) => db.update(schema.giveaways)
    .set({ entryCount: sql `greatest(${schema.giveaways.entryCount} + ${delta}, 0)` })
    .where(eq(schema.giveaways.id, id));
/** Redraws the card. A giveaway on someone else's message has no card, and its message is never touched. */
async function refreshCard(client, id) {
    const [giveaway] = await db.select().from(schema.giveaways)
        .where(eq(schema.giveaways.id, id)).limit(1);
    if (!giveaway || giveaway.onExistingMessage)
        return;
    const channel = client.channels.cache.get(giveaway.channelId) ?? await client.channels.fetch(giveaway.channelId).catch(() => null);
    const message = await channel?.messages?.fetch(giveaway.messageId).catch(() => null);
    await message?.edit(cardMessage(giveaway, false, client.guilds.cache.get(giveaway.guildId)?.name ?? ''))
        .catch(() => undefined);
}
/* ---------------------------------------------------------------- ending */
/** Weighted draw: a member with 3× entries appears three times in the hat. */
export async function drawWinners(id, count) {
    const entries = await db.select().from(schema.giveawayEntries)
        .where(eq(schema.giveawayEntries.giveawayId, id));
    const hat = [];
    for (const entry of entries)
        for (let i = 0; i < entry.weight; i += 1)
            hat.push(entry.userId);
    const winners = [];
    while (winners.length < count && hat.length) {
        const pick = hat.splice(Math.floor(Math.random() * hat.length), 1)[0];
        if (!winners.includes(pick))
            winners.push(pick);
        // Remove every remaining ticket belonging to that person.
        for (let i = hat.length - 1; i >= 0; i -= 1)
            if (hat[i] === pick)
                hat.splice(i, 1);
    }
    return winners;
}

/** A channel the bot can post in, or null. */
function usableChannel(client, guild, channelId) {
    const channel = channelId ? guild?.channels.cache.get(channelId) : null;
    if (!channel?.isTextBased?.() || channel.isThread?.())
        return null;
    const perms = channel.permissionsFor(guild.members.me);
    return perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]) ? channel : null;
}

/** The thread for a result: the one already made for this giveaway, or a new one off its message. */
async function resultThread(client, giveaway, home, name) {
    const known = giveaway.settings?.threadId;
    if (known) {
        const existing = await client.channels.fetch(known).catch(() => null);
        if (existing?.isThread?.())
            return existing;
    }
    const base = await home.messages?.fetch(giveaway.messageId).catch(() => null);
    if (base?.thread)
        return base.thread;
    if (base)
        return base.startThread({ name, autoArchiveDuration: ThreadAutoArchiveDuration.OneDay, reason: 'Giveaway result' }).catch(() => null);
    if (home.threads?.create)
        return home.threads.create({ name, autoArchiveDuration: ThreadAutoArchiveDuration.OneDay, type: ChannelType.PublicThread, reason: 'Giveaway result' }).catch(() => null);
    return null;
}

/**
 * Tells everyone how it went: a message, a thread, or both, as the giveaway was set up, and a
 * DM to each winner if that is on. Used when a giveaway ends and when it is rerolled.
 */
export async function announceResult(client, giveaway, winners, { rerolled = false } = {}) {
    const s = giveaway.settings ?? {};
    const guild = client.guilds.cache.get(giveaway.guildId);
    const home = client.channels.cache.get(giveaway.channelId) ?? await client.channels.fetch(giveaway.channelId).catch(() => null);
    if (!guild || !home)
        return;
    const link = `https://discord.com/channels/${giveaway.guildId}/${giveaway.channelId}/${giveaway.messageId}`;
    const vars = { winners: winners.map((id) => `<@${id}>`).join(', '), prize: giveaway.prize, host: `<@${fromOf(giveaway)}>`, link, count: giveaway.entryCount };
    const line = winners.length
        ? (s.winText ? fill(s.winText, vars) : `${CONFETTI} ${fill(DEFAULT_WIN_TEXT, vars)}`)
        : fill(s.noEntryText ?? DEFAULT_NO_ENTRY_TEXT, vars);
    const text = `${rerolled && winners.length ? 'Rerolled · ' : ''}${line}`.slice(0, 1800);
    const mode = giveaway.resultMode;
    // Under the result: the winner form when the giveaway has one, and a way back to the giveaway.
    const hasForm = Boolean(winners.length && s.form);
    const under = (withLink) => {
        const row = new ActionRowBuilder();
        if (hasForm)
            row.addComponents(formButton(giveaway.id));
        if (withLink)
            row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(link).setLabel('Giveaway message'));
        return row.components.length ? [row] : [];
    };
    const formNote = hasForm ? `\n-# ${winners.length === 1 ? 'The winner fills' : 'Each winner fills'} in the form below so the host can send the prize.` : '';
    let threaded = false;

    if ((mode === 'thread' || mode === 'both') && winners.length) {
        const name = fill(s.threadName ?? DEFAULT_THREAD_NAME, { ...vars, winners: 'winners', host: 'host', link: '' }).replace(/[\r\n]+/g, ' ').trim().slice(0, 100) || 'Giveaway winners';
        const thread = await resultThread(client, giveaway, home, name);
        if (thread) {
            for (const id of new Set([giveaway.hostId, fromOf(giveaway), ...winners].slice(0, 25)))
                await thread.members.add(id).catch(() => undefined);
            threaded = Boolean(await thread.send({
                content: `${text}\n-# <@${fromOf(giveaway)}>, this thread is for handing over the prize.${formNote}`,
                components: under(true),
                allowedMentions: { users: [...winners, fromOf(giveaway)] },
            }).catch(() => null));
            if (threaded && s.threadId !== thread.id) {
                await db.update(schema.giveaways).set({ settings: { ...s, threadId: thread.id } }).where(eq(schema.giveaways.id, giveaway.id));
            }
        }
    }
    // A message when asked for, when there is nobody to put in a thread, or when the thread failed.
    if (mode !== 'thread' || !winners.length || !threaded) {
        const target = usableChannel(client, guild, s.announceChannelId) ?? home;
        const sameChannel = target.id === home.id;
        await target.send({
            content: `${text}${formNote}`,
            components: under(true),
            reply: sameChannel ? { messageReference: giveaway.messageId, failIfNotExists: false } : undefined,
            allowedMentions: { users: winners },
        }).catch((err) => logger.warn({ err: err.message, giveawayId: giveaway.id }, 'could not announce giveaway result'));
    }
    if (s.dmWinners !== false) {
        for (const id of winners) {
            const user = await client.users.fetch(id).catch(() => null);
            await user?.send({
                content: `${CONFETTI} You won **${giveaway.prize}** in **${guild.name}**!${hasForm ? '\nFill in the winner form so the host can send your prize.' : ''}`,
                components: under(true),
            }).catch(() => undefined);
        }
    }
}

export async function endGiveaway(client, giveaway, rerolled = false) {
    if (giveaway.entryMode !== 'button') {
        await reconcileReactions(client, giveaway).catch((err) => logger.warn({ err: err.message, id: giveaway.id }, 'reaction reconcile failed'));
    }
    const winners = await drawWinners(giveaway.id, giveaway.winnerCount);
    // Only one ending wins: the sweep and an `end` pressed at the same moment used to both announce.
    const ended = await db.update(schema.giveaways)
        .set({ status: 'ended', endedAt: new Date(), winnerIds: winners })
        .where(rerolled ? eq(schema.giveaways.id, giveaway.id) : and(eq(schema.giveaways.id, giveaway.id), eq(schema.giveaways.status, 'running')))
        .returning();
    if (!ended.length)
        return giveaway.winnerIds ?? [];
    watched.delete(giveaway.messageId);
    // Entries may have been reconciled just now, so announce with the row as it is.
    const [fresh] = await db.select().from(schema.giveaways).where(eq(schema.giveaways.id, giveaway.id)).limit(1);
    const updated = { ...(fresh ?? giveaway), winnerIds: winners, status: 'ended' };
    // Threads (and channels in big servers) are not always cached.
    const channel = client.channels.cache.get(giveaway.channelId) ?? await client.channels.fetch(giveaway.channelId).catch(() => null);
    if (!channel)
        return winners;
    if (!updated.onExistingMessage) {
        const message = await channel.messages.fetch(giveaway.messageId).catch(() => null);
        await message?.edit(cardMessage(updated, true, channel.guild?.name ?? '')).catch(() => undefined);
    }
    await announceResult(client, updated, winners, { rerolled });
    logger.info({ giveawayId: giveaway.id, winners: winners.length, rerolled }, 'giveaway ended');
    // Gift links the host added: one to each winner, the rest back to the host.
    await deliverGifts(client, updated, winners).catch((err) => logger.warn({ err: err?.message, id: giveaway.id }, 'giveaway gifts failed'));
    // A bounty Premium giveaway hosted by a bounty admin: the prize lands in each winner's gift storage.
    awardPremiumPrize(client, updated, winners, rerolled).catch((err) => logger.warn({ err: err?.message, id: giveaway.id }, 'premium giveaway prize failed'));
    return winners;
}
async function awardPremiumPrize(client, giveaway, winners, rerolled) {
    const { awardGiveaway } = await import('../../../core/gifts.js');
    const won = await awardGiveaway(client, giveaway, winners, { rerolled });
    if (!won.length)
        return;
    const { giftsStoredMessage } = await import('../../premium/shop.js');
    for (const { userId, added, plan } of won) {
        const user = await client.users.fetch(userId).catch(() => null);
        await user?.send(giftsStoredMessage({ count: added.length, plan, why: 'won' })).catch(() => null);
    }
    logger.info({ giveawayId: giveaway.id, winners: won.length }, 'premium giveaway prize stored');
}
/** Runs on a timer; ends everything that is due. */
export async function sweepGiveaways(client) {
    await loadWatched(true).catch(() => undefined);
    const due = await db.select().from(schema.giveaways).where(and(eq(schema.giveaways.status, 'running'), lte(schema.giveaways.endsAt, new Date()))).catch(() => []);
    for (const giveaway of due) {
        await endGiveaway(client, giveaway).catch((err) => logger.warn({ err, id: giveaway.id }, 'ending giveaway failed'));
    }
}

/* -------------------------------------------------------------- starting */

const isSlash = (ctx) => Boolean(ctx.interaction?.isChatInputCommand?.());
const isAdmin = (ctx) => Boolean(ctx.member?.permissions?.has(PermissionFlagsBits.ManageGuild));

/** Manage Server, or a host role from `/giveaway config`. */
async function assertHost(ctx) {
    if (!ctx.guild)
        throw new UsageError('Giveaways belong to a server.');
    const settings = await getSettings(ctx.guild.id);
    if (!canHost(ctx.member, settings))
        throw new PermissionError('You need **Manage Server**, or a giveaway host role, to do that.', 'Ask an admin to add your role under `/giveaway config` → Requirements.');
    return settings;
}
/** Hosts manage their own giveaways; Manage Server manages all of them. */
function assertOwn(ctx, giveaway) {
    if (!isAdmin(ctx) && giveaway.hostId !== ctx.author.id)
        throw new PermissionError('That giveaway is not yours.', 'Only its host, or someone with Manage Server, can change it.');
}

/**
 * Typed commands carry the length and winner count as the first words ("24h 3 Nitro"): this
 * peels them off the front and leaves the rest, line breaks and all. Slash commands have real
 * options for them, so nothing is peeled there.
 */
function peelTerms(raw) {
    const text = String(raw ?? '').trimStart();
    if (/^\d+\s+\d{1,2}(\s|$)/.test(text))
        throw new UsageError('Add a unit to the length.', 'Like `10m`, `2h` or `7d`.');
    const m = text.match(/^(?:(\d+[a-z]+(?:\d+[a-z]+)*)\s+)?(?:(\d{1,2})(?:\s+|$))?([\s\S]*)$/i);
    const lead = [];
    let rest = text;
    if (m) {
        if (m[1] && parseDuration(m[1]))
            lead.push(m[1]);
        else if (m[1])
            return { lead, text };
        if (m[2])
            lead.push(m[2]);
        rest = m[3];
    }
    return { lead, text: rest.trim() };
}

/** The length, winner count and prize of a giveaway, from slash options or typed words, with the server's defaults filling gaps. */
function readTerms(lead, o, settings, { needPrize = true } = {}) {
    const rest = [...lead];
    let durationMs = null;
    if (o.duration) {
        durationMs = parseDuration(o.duration);
        if (!durationMs)
            throw new UsageError('That is not a length of time.', 'Like `10m`, `2h` or `7d`.');
    }
    else if (rest[0] && parseDuration(rest[0])) {
        durationMs = parseDuration(rest.shift());
    }
    durationMs ??= settings.durationMs;
    if (durationMs < LIMITS.minDuration)
        throw new UsageError('Give it at least 30 seconds.');
    if (durationMs > LIMITS.maxDuration)
        throw new UsageError('Sixty days is the longest.');
    let winners = o.winners ?? null;
    if (winners == null && /^\d{1,2}$/.test(rest[0] ?? ''))
        winners = Number(rest.shift());
    winners ??= settings.winners;
    if (!Number.isInteger(winners) || winners < 1 || winners > LIMITS.maxWinners)
        throw new UsageError(`Winners has to be between 1 and ${LIMITS.maxWinners}.`);
    const prize = (o.prize ?? '').trim();
    if (needPrize && !prize)
        throw new UsageError('Then what they win.', 'Example: `giveaway start 24h 1 Nitro`');
    return { durationMs, winners, prize };
}

const TERMS = [
    { name: 'duration', description: 'How long it runs, like 10m, 2h or 7d', type: 'string', maxLength: 20 },
    { name: 'winners', description: 'How many winners', type: 'integer' },
    { name: 'from', description: 'Who the giveaway is from (defaults to you)', type: 'user', flagOnly: true },
];

/** The member a giveaway is "from" (--from): a person in this server, not a bot. */
async function fromMember(ctx, user) {
    if (!user)
        return null;
    if (user.bot)
        throw new UsageError('A giveaway is from a person, not a bot.');
    const member = await ctx.guild.members.fetch(user.id).catch(() => null);
    if (!member)
        throw new UsageError('They are not in this server.');
    return member.id;
}

const GIFT_OPTIONS = [
    { name: 'giveaway', description: 'The giveaway message link or ID (defaults to your latest)', type: 'string', primary: true, maxLength: 200 },
    { name: 'links', description: 'Gift links, one after another (only you can see this box)', type: 'string', maxLength: 4000 },
    { name: 'from', description: 'Who the gift is from (defaults to the host)', type: 'user', flagOnly: true },
    { name: 'via', description: 'How each winner gets theirs', type: 'string', choices: VIA.map((v) => ({ name: v === 'dm' ? 'DM' : v === 'thread' ? 'Private thread' : 'Private channel', value: v })) },
];

/** On slash, the gift panel only the host can see; typed, in the channel (it never shows a link). */
async function sendPanel(ctx, body) {
    const interaction = ctx.interaction;
    if (!interaction)
        return ctx.message.reply({ ...body, allowedMentions: { parse: [], repliedUser: false } });
    const flags = Number(body.flags ?? 0) | Number(MessageFlags.Ephemeral);
    interaction.__answering = true;
    if (interaction.__pendingDefer)
        await interaction.__pendingDefer;
    if (interaction.replied || interaction.deferred)
        return interaction.followUp({ ...body, flags });
    return interaction.reply({ ...body, flags });
}

/**
 * Creates the row, posts the card (unless it is on someone's own message), adds the reaction,
 * and starts watching. `existing` is the message a reaction giveaway lives on.
 */
async function launch(ctx, settings, o) {
    const entryMode = o.existing ? 'reaction' : (o.entryMode ?? settings.entryMode);
    const entryEmoji = o.emoji ?? settings.emoji;
    const [row] = await db.insert(schema.giveaways).values({
        guildId: ctx.guild.id,
        channelId: o.existing?.channelId ?? ctx.channel.id,
        // Until the card is posted, a stand-in no message can have. Message IDs are unique across every server, so a
        // shared '0' made a second giveaway started at the same moment fail, and one row ever left with '0' (a restart
        // between saving and posting) made every giveaway start everywhere fail until someone removed it.
        messageId: o.existing?.id ?? `p${randomBytes(9).toString('hex')}`,
        hostId: ctx.author.id,
        prize: o.prize.slice(0, 256),
        description: o.text ?? null,
        winnerCount: o.winners,
        endsAt: new Date(Date.now() + o.durationMs),
        imageUrl: o.image ?? null,
        requirements: requirementsFrom(settings),
        entryMode,
        resultMode: settings.resultMode,
        emoji: entryEmoji,
        onExistingMessage: Boolean(o.existing),
        settings: { ...snapshot(settings), ...(o.custom ? { custom: true } : {}), ...(o.fromId && o.fromId !== ctx.author.id ? { fromId: o.fromId } : {}) },
    }).returning();

    let message = o.existing ?? null;
    if (!message) {
        const body = cardMessage(row, false, ctx.guild.name);
        const ping = settings.pingRoleId;
        try {
            message = await ctx.channel.send({
                ...body,
                // A role mention above the card, so the ping is in the message itself.
                components: ping ? [new TextDisplayBuilder().setContent(`<@&${ping}>`), ...body.components] : body.components,
                allowedMentions: { roles: ping ? [ping] : [] },
            });
        }
        catch (err) {
            await db.delete(schema.giveaways).where(eq(schema.giveaways.id, row.id));
            throw err;
        }
        await db.update(schema.giveaways).set({ messageId: message.id }).where(eq(schema.giveaways.id, row.id));
    }
    let reacted = true;
    if (entryMode !== 'button') {
        reacted = await message.react(reactable(entryEmoji)).then(() => true, () => false);
        watched.set(message.id, row.id);
    }
    return { row: { ...row, messageId: message.id }, message, reacted };
}

/** "message link or ID" → a message the host and the bot can both see, in this server. */
async function messageFrom(ctx, input) {
    const link = input.match(LINK);
    const channelId = link ? link[2] : ctx.channel.id;
    const messageId = link ? link[3] : (ID.test(input) ? input : null);
    if (!messageId)
        throw new UsageError('That is not a message link or ID.', 'Right-click a message → Copy Message Link.');
    if (link && link[1] !== ctx.guild.id)
        throw new UsageError('That message is in another server.');
    const channel = ctx.guild.channels.cache.get(channelId);
    if (!channel?.messages)
        throw new UsageError('I cannot see that channel.');
    if (!channel.permissionsFor(ctx.member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]))
        throw new UsageError('You cannot read that channel.');
    if (!channel.permissionsFor(ctx.me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AddReactions]))
        throw new UsageError('I need to see that channel and add reactions in it.');
    const message = await channel.messages.fetch(messageId).catch(() => null);
    if (!message)
        throw new UsageError('I could not find that message.');
    return message;
}

const summary = (row, settings) => {
    const how = row.entryMode === 'button' ? 'Press **Enter**' : row.entryMode === 'reaction' ? `React with ${row.emoji}` : `Press **Enter** or react with ${row.emoji}`;
    return `${how} · ends in ${humanDuration(new Date(row.endsAt).getTime() - Date.now())} · **${row.winnerCount}** winner${row.winnerCount === 1 ? '' : 's'}`
        + `${settings.resultMode === 'message' ? '' : ` · result in a ${settings.resultMode === 'thread' ? 'thread' : 'message and a thread'}`}`;
};

/** A nudge after starting a Nitro giveaway: the links can be handed out for you. */
const giftHint = (prize) => (/nitro|gift/i.test(String(prize)) ? `\n-# Giving away Nitro? \`giveaway gift\` sends each winner their link automatically.` : '');

/* -------------------------------------------------------------- commands */
async function findByMessage(ctx, input) {
    const link = input?.match(LINK);
    const messageId = link ? link[3] : (input && ID.test(input) ? input : null);
    if (input && !messageId)
        throw new NotFoundError('That is not a message ID or link.');
    if (messageId) {
        const [row] = await db.select().from(schema.giveaways)
            .where(and(eq(schema.giveaways.messageId, messageId), eq(schema.giveaways.guildId, ctx.guild.id))).limit(1);
        if (row)
            return row;
        throw new NotFoundError('No giveaway with that message ID.');
    }
    // No ID given: act on the most recent one in this server (the host's own, if they only host).
    const [row] = await db.select().from(schema.giveaways)
        .where(and(eq(schema.giveaways.guildId, ctx.guild.id), ...(isAdmin(ctx) ? [] : [eq(schema.giveaways.hostId, ctx.author.id)])))
        .orderBy(desc(schema.giveaways.createdAt)).limit(1);
    if (!row)
        throw new NotFoundError('No giveaways in this server yet.');
    return row;
}
/** Finds the giveaway named in the first argument and checks the caller may touch it. */
async function ownGiveaway(ctx) {
    await assertHost(ctx);
    const row = await findByMessage(ctx, ctx.args[0]);
    assertOwn(ctx, row);
    return row;
}

const START_OPTIONS = [
    { name: 'prize', description: 'What people are winning', type: 'string', primary: true, required: true, maxLength: 256 },
    ...TERMS,
    { name: 'image', description: 'A banner picture for the giveaway', type: 'attachment' },
];
const REACT_OPTIONS = [
    { name: 'message', description: 'A link to (or the ID of) the message people will react to', type: 'string', primary: true, maxLength: 200, aliases: ['link'] },
    { name: 'prize', description: 'What people are winning', type: 'string', maxLength: 256 },
    ...TERMS,
    { name: 'emoji', description: 'The reaction to enter with (defaults to the server setting)', type: 'string', maxLength: 64 },
];
const BUTTON_OPTIONS = [
    { name: 'text', description: 'Your message: the giveaway post, in your own words', type: 'string', primary: true, required: true, maxLength: 1500 },
    { name: 'prize', description: 'What people are winning (defaults to the start of your message)', type: 'string', maxLength: 256 },
    ...TERMS,
    { name: 'image', description: 'A picture to show with your message', type: 'attachment' },
];

export const giveaway = defineCommand({
    name: 'giveaway',
    aliases: ['gw', 'gaw'],
    module: 'Giveaways',
    description: 'Run giveaways',
    botPermissions: [PermissionFlagsBits.AddReactions, PermissionFlagsBits.EmbedLinks],
    subcommands: {
        config: {
            name: 'config', aliases: ['settings', 'setup', 'customize', 'customise'], module: 'Giveaways',
            description: 'Change how giveaways work here: entry, results, roles, requirements, messages',
            usage: 'giveaway config',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: openSettingsPanel,
        },
        start: {
            name: 'start', aliases: ['create', 'gstart'], module: 'Giveaways',
            description: 'Start a giveaway',
            usage: 'giveaway start [duration] [winners] <prize> [image] [--from @user]',
            examples: ['giveaway start 24h 1 Nitro Classic', 'giveaway start 30m 3 Steam key', 'giveaway start Nitro (uses your /giveaway config defaults)'],
            slashOptions: START_OPTIONS,
            execute: async (ctx) => {
                await guardGiftLinks(ctx);
                const settings = await assertHost(ctx);
                const o = await readCommandOptions(ctx, START_OPTIONS);
                // Slash has a box for each part; typed, the first words are the length and winners.
                const { lead, text } = isSlash(ctx) ? { lead: [], text: o.prize } : peelTerms(o.prize);
                const terms = readTerms(lead, { ...o, prize: text }, settings);
                const fromId = await fromMember(ctx, o.from);
                // An attached image becomes the banner with no extra command.
                const { row } = await launch(ctx, settings, { ...terms, image: o.image?.url, fromId });
                return ctx.ok(`Giveaway started for **${terms.prize}**.\n-# ${summary(row, settings)}${giftHint(terms.prize)}`);
            },
        },
        react: {
            name: 'react', aliases: ['reaction', 'onmessage'], module: 'Giveaways',
            description: 'Turn a message into a giveaway: people react to it to enter',
            usage: 'giveaway react <message link> [duration] [winners] [prize] [--from @user]',
            examples: ['giveaway react https://discord.com/channels/… 24h 1 Nitro', 'giveaway react (as a reply) 1h 2 Steam key'],
            slashOptions: REACT_OPTIONS,
            execute: async (ctx) => {
                await guardGiftLinks(ctx);
                const settings = await assertHost(ctx);
                const o = await readCommandOptions(ctx, REACT_OPTIONS);
                // The message is the first word (a link or ID); typed, the length and winners follow it.
                const first = (o.message ?? '').trim().match(/^(\S+)\s*([\s\S]*)$/);
                const given = first && (LINK.test(first[1]) || ID.test(first[1]));
                let message = null;
                if (given)
                    message = await messageFrom(ctx, first[1]);
                else if (ctx.message?.reference?.messageId)
                    message = await ctx.channel.messages.fetch(ctx.message.reference.messageId).catch(() => null);
                if (!message)
                    throw new UsageError('Which message is the giveaway on?', 'Give a message link, or reply to the message with `,giveaway react 1h 1 Nitro`.');
                if (message.guildId !== ctx.guild.id)
                    throw new UsageError('That message is in another server.');
                if (message.author.id !== ctx.author.id && !isAdmin(ctx))
                    throw new UsageError('You can only start a giveaway on your own message.');
                const [running] = await db.select({ id: schema.giveaways.id }).from(schema.giveaways)
                    .where(and(eq(schema.giveaways.messageId, message.id), eq(schema.giveaways.status, 'running'))).limit(1);
                if (running)
                    throw new UsageError('That message already has a giveaway running.');
                let emojiChoice;
                if (o.emoji) {
                    emojiChoice = parseEmoji(o.emoji);
                    if (!emojiChoice)
                        throw new UsageError('That is not an emoji I can react with.');
                }
                const { lead, text: said } = isSlash(ctx) ? { lead: [], text: '' } : peelTerms(given ? first[2] : (o.message ?? ''));
                const terms = readTerms(lead, { ...o, prize: o.prize ?? said }, settings, { needPrize: false });
                // With no prize given, the message's own first line stands in for it.
                const prize = terms.prize || message.content.split('\n')[0].replace(/[*_`~|>#]/g, '').trim().slice(0, 80) || 'a prize';
                const fromId = await fromMember(ctx, o.from);
                const { row, reacted } = await launch(ctx, settings, { ...terms, prize, existing: message, emoji: emojiChoice, fromId });
                return ctx.ok(`Giveaway started on [that message](${message.url}).\n-# ${summary(row, settings)}`
                    + `${reacted ? '' : `\n\nI could not add the reaction myself. Add ${row.emoji} to the message so people can click it.`}`);
            },
        },
        button: {
            name: 'button', aliases: ['post', 'custom'], module: 'Giveaways',
            description: 'Post your own message with an Enter button on it',
            usage: 'giveaway button <message> [duration] [winners] [prize] [--from @user]',
            examples: ['giveaway button 24h 1 Win a Nitro! Press the button below. --prize Nitro'],
            slashOptions: BUTTON_OPTIONS,
            execute: async (ctx) => {
                await guardGiftLinks(ctx);
                const settings = await assertHost(ctx);
                const o = await readCommandOptions(ctx, BUTTON_OPTIONS);
                // Slash has a box for each part; typed, the first words are the length and winners.
                const { lead, text: said } = isSlash(ctx) ? { lead: [], text: (o.text ?? '').trim() } : peelTerms(o.text);
                const terms = readTerms(lead, o, settings, { needPrize: false });
                const text = said.slice(0, 1500);
                if (!text)
                    throw new UsageError('Write the message people will see.', 'Example: `giveaway button 24h 1 Win a Nitro! Press the button below.`');
                const prize = o.prize?.trim() || text.split('\n')[0].replace(/[*_`~|>#]/g, '').trim().slice(0, 60) || 'a prize';
                const fromId = await fromMember(ctx, o.from);
                const { row } = await launch(ctx, settings, { ...terms, prize, text, image: o.image?.url, custom: true, entryMode: 'button', fromId });
                return ctx.ok(`Your giveaway is posted.\n-# ${summary(row, settings)}${giftHint(prize)}`);
            },
        },
        end: {
            name: 'end', aliases: ['stop', 'gend'], module: 'Giveaways',
            description: 'End a giveaway now and draw winners',
            usage: 'giveaway end [message_id]',
            execute: async (ctx) => {
                const found = await ownGiveaway(ctx);
                if (found.status !== 'running')
                    throw new UsageError('That one already ended.');
                const winners = await endGiveaway(ctx.client, found);
                return ctx.ok(winners.length
                    ? `Ended. ${winners.map((id) => `<@${id}>`).join(', ')} won.`
                    : 'Ended, but nobody had entered.');
            },
        },
        reroll: {
            name: 'reroll', aliases: ['greroll'], module: 'Giveaways',
            description: 'Draw a new winner',
            usage: 'giveaway reroll [message_id]',
            execute: async (ctx) => {
                const found = await ownGiveaway(ctx);
                if (found.status === 'running')
                    throw new UsageError('End it first.');
                const winners = await drawWinners(found.id, found.winnerCount);
                if (!winners.length)
                    throw new UsageError('There is nobody to draw from.');
                await db.update(schema.giveaways).set({ winnerIds: winners })
                    .where(eq(schema.giveaways.id, found.id));
                const updated = { ...found, winnerIds: winners };
                if (!found.onExistingMessage) {
                    const channel = ctx.guild.channels.cache.get(found.channelId);
                    const message = await channel?.messages.fetch(found.messageId).catch(() => null);
                    await message?.edit(cardMessage(updated, true, ctx.guild.name)).catch(() => undefined);
                }
                await announceResult(ctx.client, updated, winners, { rerolled: true });
                await deliverGifts(ctx.client, updated, winners).catch((err) => logger.warn({ err: err?.message, id: found.id }, 'giveaway gifts failed on reroll'));
                return ctx.ok(`Rerolled. ${winners.map((id) => `<@${id}>`).join(', ')} won **${found.prize}**.`);
            },
        },
        cancel: {
            name: 'cancel', aliases: ['delete', 'gcancel'], module: 'Giveaways',
            description: 'Cancel without drawing anyone',
            usage: 'giveaway cancel [message_id]',
            execute: async (ctx) => {
                const found = await ownGiveaway(ctx);
                await db.update(schema.giveaways)
                    .set({ status: 'cancelled', endedAt: new Date() })
                    .where(eq(schema.giveaways.id, found.id));
                watched.delete(found.messageId);
                if (!found.onExistingMessage) {
                    const channel = ctx.guild.channels.cache.get(found.channelId);
                    const message = await channel?.messages.fetch(found.messageId).catch(() => null);
                    await message?.edit(v2card({ sections: [`## ${emoji('gift')}  ${found.prize}\n**Cancelled.** No winners were drawn.`] })).catch(() => undefined);
                }
                await returnAllGifts(ctx.client, found).catch((err) => logger.warn({ err: err?.message, id: found.id }, 'returning giveaway gifts failed'));
                return ctx.ok('Cancelled.');
            },
        },
        gift: {
            name: 'gift', aliases: ['gifts', 'nitro'], module: 'Giveaways',
            description: 'Add Discord gift links: each winner is sent one automatically, from the host',
            usage: 'giveaway gift [message_id] [--from @user] [--via dm|thread|channel]',
            examples: ['giveaway gift', 'giveaway gift --from @owner --via thread'],
            slashOptions: GIFT_OPTIONS,
            execute: async (ctx) => {
                await guardGiftLinks(ctx);
                await assertHost(ctx);
                const o = await readCommandOptions(ctx, GIFT_OPTIONS);
                const found = await findByMessage(ctx, o.giveaway?.trim() || undefined);
                assertOwn(ctx, found);
                if (found.status === 'cancelled')
                    throw new UsageError('That giveaway was cancelled.');
                const via = o.via ? String(o.via).toLowerCase() : null;
                if (via && !VIA.includes(via))
                    throw new UsageError('Send them by `dm`, `thread` or `channel`.');
                const fromId = await fromMember(ctx, o.from);
                let row = found;
                if (via || fromId) {
                    const settings = { ...found.settings, ...(via ? { giftVia: via } : {}), ...(fromId ? { fromId } : {}) };
                    await db.update(schema.giveaways).set({ settings }).where(eq(schema.giveaways.id, found.id));
                    row = { ...found, settings };
                    if (fromId)
                        await refreshCard(ctx.client, found.id).catch(() => undefined);
                }
                // The slash box is private; a typed link never gets this far (guardGiftLinks).
                let note = '';
                if (o.links && isSlash(ctx)) {
                    const codes = giftCodes(o.links);
                    if (!codes.length)
                        throw new UsageError('No gift links in that.', 'They look like `https://discord.gift/…`.');
                    const { added } = await addGifts(found.id, codes, ctx.author.id);
                    note = `Added **${added}** link${added === 1 ? '' : 's'}.`;
                    if (found.status === 'ended' && added) {
                        const { sent } = await deliverGifts(ctx.client, row, row.winnerIds ?? []);
                        note += sent ? ` Sent ${sent} to winners who had none.` : ' Every winner already had one, so they went back to you.';
                    }
                }
                const panel = await giftPanel(row);
                if (note)
                    panel.components.unshift(new TextDisplayBuilder().setContent(note));
                return sendPanel(ctx, panel);
            },
        },
        list: {
            name: 'list', aliases: ['active', 'glist'], module: 'Giveaways',
            description: 'Every giveaway still running',
            execute: async (ctx) => {
                await assertHost(ctx);
                const rows = await db.select().from(schema.giveaways).where(and(eq(schema.giveaways.guildId, ctx.guild.id), eq(schema.giveaways.status, 'running'))).orderBy(schema.giveaways.endsAt);
                if (!rows.length)
                    return ctx.warn('Nothing running right now.');
                return ctx.send({
                    title: `Active giveaways`,
                    description: rows.map((g) => `**${g.prize}**\n<#${g.channelId}> · ends ${ts(g.endsAt)} · **${g.entryCount}** entries${g.entryMode === 'button' ? '' : ` · ${g.emoji}`}`)
                        .join('\n\n'),
                });
            },
        },
        edit: {
            name: 'edit', module: 'Giveaways',
            description: 'Change the prize or add time',
            usage: 'giveaway edit <message_id> <prize|+duration>',
            examples: ['giveaway edit 123456789 +30m', 'giveaway edit 123456789 Nitro Boost'],
            execute: async (ctx) => {
                const found = await ownGiveaway(ctx);
                if (found.status !== 'running')
                    throw new UsageError('That one already ended.');
                const change = ctx.rest(1);
                if (!change)
                    throw new UsageError('Give a new prize, or `+30m` to add time.');
                if (change.startsWith('+') || change.startsWith('-')) {
                    const delta = parseDuration(change.slice(1));
                    if (!delta)
                        throw new UsageError('Give a duration like `+30m`.');
                    const signed = change.startsWith('-') ? -delta : delta;
                    const endsAt = new Date(found.endsAt.getTime() + signed);
                    await db.update(schema.giveaways).set({ endsAt })
                        .where(eq(schema.giveaways.id, found.id));
                    await refreshCard(ctx.client, found.id);
                    return ctx.ok(`Now ends ${ts(endsAt)}.`);
                }
                await db.update(schema.giveaways).set({ prize: change.slice(0, 256) })
                    .where(eq(schema.giveaways.id, found.id));
                await refreshCard(ctx.client, found.id);
                return ctx.ok(`Prize is now **${change}**.`);
            },
        },
        requirement: {
            name: 'requirement', aliases: ['req', 'greq'], module: 'Giveaways',
            description: 'Restrict who can enter a giveaway',
            usage: 'giveaway requirement <message_id> <role|boost|age> [value]',
            examples: [
                'giveaway requirement 123456789 role @Member',
                'giveaway requirement 123456789 boost',
                'giveaway requirement 123456789 age 7',
            ],
            execute: async (ctx) => {
                const found = await ownGiveaway(ctx);
                const kind = ctx.args[1]?.toLowerCase();
                const current = { ...found.requirements };
                if (kind === 'role') {
                    const roleId = ctx.args[2]?.match(/\d{17,20}/)?.[0];
                    if (!roleId)
                        throw new UsageError('Mention the role.');
                    current.requiredRoleIds = [...new Set([...(current.requiredRoleIds ?? []), roleId])];
                }
                else if (kind === 'boost') {
                    current.requireBoost = true;
                }
                else if (kind === 'age') {
                    const days = Number.parseInt(ctx.args[2] ?? '', 10);
                    if (Number.isNaN(days))
                        throw new UsageError('Give a number of days.');
                    current.minAccountAgeDays = days;
                }
                else if (kind === 'bonus') {
                    const roleId = ctx.args[2]?.match(/\d{17,20}/)?.[0];
                    const entries = Number.parseInt(ctx.args[3] ?? '', 10);
                    if (!roleId || Number.isNaN(entries))
                        throw new UsageError('Give a role then a number of entries.');
                    current.bonusEntries = { ...(current.bonusEntries ?? {}), [roleId]: entries };
                }
                else if (kind === 'clear') {
                    await db.update(schema.giveaways).set({ requirements: {} })
                        .where(eq(schema.giveaways.id, found.id));
                    await refreshCard(ctx.client, found.id);
                    return ctx.ok('Requirements cleared.');
                }
                else {
                    throw new UsageError('Pick `role`, `boost`, `age`, `bonus` or `clear`.');
                }
                await db.update(schema.giveaways).set({ requirements: current })
                    .where(eq(schema.giveaways.id, found.id));
                await refreshCard(ctx.client, found.id);
                return ctx.ok('Requirement added.');
            },
        },
        image: {
            name: 'image', aliases: ['banner'], module: 'Giveaways',
            description: 'Add a banner to a giveaway — attach it or give a link',
            usage: 'giveaway image [message_id] [image]',
            execute: async (ctx) => {
                const found = await ownGiveaway(ctx);
                const attached = ctx.attachment('image')?.url;
                const given = ctx.args.find((a) => /^https?:\/\/\S+\.(png|jpe?g|gif|webp)(\?\S*)?$/i.test(a));
                const clearing = ctx.args.some((a) => ['none', 'remove', 'clear'].includes(a.toLowerCase()));
                if (!attached && !given && !clearing) {
                    throw new UsageError('Attach an image, or paste a direct link.', 'Say `none` to remove the current one.');
                }
                const imageUrl = clearing ? null : (attached ?? given);
                await db.update(schema.giveaways).set({ imageUrl })
                    .where(eq(schema.giveaways.id, found.id));
                await refreshCard(ctx.client, found.id);
                return ctx.ok(imageUrl ? 'Banner set.' : 'Banner removed.');
            },
        },
        entries: {
            name: 'entries', aliases: ['who'], module: 'Giveaways',
            description: 'Who has entered',
            usage: 'giveaway entries [message_id]',
            execute: async (ctx) => {
                const found = await ownGiveaway(ctx);
                const rows = await db.select().from(schema.giveawayEntries)
                    .where(eq(schema.giveawayEntries.giveawayId, found.id)).limit(30);
                return ctx.send({
                    title: `${found.entryCount} entries · ${found.prize}`,
                    description: rows.length
                        ? rows.map((e) => `<@${e.userId}>${e.weight > 1 ? ` **×${e.weight}**` : ''}`).join('\n')
                        : 'Nobody yet.',
                });
            },
        },
        claims: {
            name: 'claims', aliases: ['forms', 'answers', 'claim'], module: 'Giveaways',
            description: 'What the winners sent in the winner form',
            usage: 'giveaway claims [message_id]',
            execute: async (ctx) => {
                if (!ctx.guild)
                    throw new UsageError('Run this in the server the giveaway is in.');
                const found = await findByMessage(ctx, ctx.args[0]);
                if (!canSeeClaims(ctx.member, ctx.author.id, found))
                    throw new PermissionError('Only whoever hosted it, or someone with Manage Server, can see the winner forms.');
                if (!found.settings?.form)
                    throw new UsageError('That giveaway has no winner form.', 'Set one up on the dashboard: Giveaways → Winner form. Giveaways started after that get it.');
                const body = await claimsCard(found);
                const i = ctx.interaction;
                if (i)
                    return i.deferred || i.replied ? i.followUp(body) : i.reply(body);
                // Typed: in the host's DMs, so winners' answers aren't posted in the channel.
                const sent = await ctx.author.send({ ...body, flags: body.flags & ~MessageFlags.Ephemeral }).then(() => true, () => false);
                return sent ? ctx.ok('Sent you the winner forms in DMs.') : ctx.warn('Open your DMs so rival can send you the winner forms, or use `/giveaway claims`.');
            },
        },
    },
});
//# sourceMappingURL=giveaway.js.map
