/**
 * The premium shop: the panel in the support server, its tickets, and `/premium buy`.
 *
 * Panel (`,premium panel`, bounty admins only): the banner, what the buttons do and the prices, with Purchase,
 * Transfer and Support buttons. Each opens a private ticket channel for that person:
 *
 *   Purchase → "Thanks for opening a ticket!" with Close / Claim, then "Select a payment plan" (Monthly /
 *              Yearly) → a form asking for the server invite → "Select a payment method…" → a card for that
 *              server (name, invite, members, created, ID, icon) with the Stripe "Purchase" link and
 *              "I've paid". When Stripe confirms (webhook, or the button), premium is switched on for the
 *              buyer AND that server, and the ticket says so.
 *   Transfer → the same ticket with a Transfer button: a form asks for the invite of the server to move to
 *              (and the server it is on now, when the person has more than one). A card shows both servers
 *              and whose premium it is; staff press Move premium and it moves as it is (premium.transferGuild).
 *   Other    → the same ticket, with a note for staff.
 *
 * Tickets keep their owner in the channel topic ("premium-ticket:<user id>"), so the buttons still work
 * after a restart. Settings (.env): PREMIUM_TICKET_CATEGORY (category id), PREMIUM_STAFF_ROLE (role id),
 * STRIPE_SECRET_KEY (payments; until it is set the ticket says staff will help by hand).
 */
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits,
    SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle, ThumbnailBuilder,
    EmbedBuilder,
} from 'discord.js';
import { cid } from '../../core/client.js';
import { emoji } from '../../core/emoji.js';
import { brandLogoUrl, PALETTE, ts } from '../../core/branding.js';
import { logger } from '../../core/logger.js';
import { redis } from '../../core/cache.js';
import * as premium from '../../core/premium.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dmTranscript, saveTranscript } from '../tickets/transcripts.js';
import { applyCheckout, createCheckoutSession, getCheckout, onPremiumPaid, stripeReady, stripeTestMode } from './stripe.js';
import { GIFT_PLANS, giftLink } from '../../core/gifts.js';

export const NS = 'pshop';
const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'assets');
const site = () => (process.env.PUBLIC_URL ?? 'https://rival.cx').replace(/\/$/, '');
const price = premium.formatPrice;
const PLAN_OF = { yearly: 'yearly', monthly: 'monthly' };
const PLAN_LABEL = { yearly: 'Yearly', monthly: 'Monthly', lifetime: 'Lifetime' };
const per = (plan) => (premium.PLANS[plan].interval ? `/${premium.PLANS[plan].interval}` : '');
const staffRole = () => (/^\d{17,20}$/.test(process.env.PREMIUM_STAFF_ROLE ?? '') ? process.env.PREMIUM_STAFF_ROLE : null);
const isStaff = (member) => premium.isAdmin(member?.id ?? member?.user?.id) || Boolean(staffRole() && member?.roles?.cache?.has(staffRole()))
    || Boolean(member?.permissions?.has?.(PermissionFlagsBits.ManageGuild));
const v2 = (container, extra = {}) => ({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, keepIcons: true, ...extra });
const text = (s) => new TextDisplayBuilder().setContent(s);
const rule = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const ephemeral = (interaction, content) => (interaction.deferred || interaction.replied
    ? interaction.followUp({ content, flags: MessageFlags.Ephemeral })
    : interaction.reply({ content, flags: MessageFlags.Ephemeral }));

/* ------------------------------------------------------------------ panel */

/**
 * bounty's rose, the accent stripe on every premium card (2026-11-26, was silver 0xDBDEE1). It is the website's
 * accent and the colour of the prem_* icons and of "Premium" in the banner (assets/brand/bounty-premium.png).
 */
export const PREMIUM_ACCENT = 0xC182A2;
/** A custom icon for each perk (assets/icons/prem_*.png), matched on the perk's Font Awesome name. */
const PERK_ICON = {
    'fa-server': 'prem_crown', 'fa-comment-dots': 'prem_bolt', 'fa-filter': 'prem_lock', 'fa-user-clock': 'prem_target',
    'fa-face-grin-squint': 'prem_check', 'fa-align-justify': 'prem_check', 'fa-wand-magic-sparkles': 'prem_diamond',
    'fa-globe': 'prem_gift', 'fa-toolbox': 'prem_card', 'fa-brain': 'prem_diamond', 'fa-crown': 'prem_crown',
    'fa-coins': 'prem_diamond', 'fa-award': 'prem_card', 'fa-shield-halved': 'prem_lock', 'fa-chart-pie': 'prem_target',
    'fa-box-archive': 'prem_bolt', 'fa-file-export': 'prem_gift',
};
const perkIcon = (p) => emoji(PERK_ICON[p.icon] ?? 'prem_check');
const BANNER_FILE = 'bounty-premium.png';
/** The banner as an attachment, or null when the canvas library is missing (the card still works without it). */
async function bannerFile() {
    const { premiumBanner } = await import('../../core/premiumbanner.js');
    const png = await premiumBanner().catch(() => null);
    return png ? new AttachmentBuilder(png, { name: BANNER_FILE }) : null;
}
const gallery = () => new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${BANNER_FILE}`));
const saving = () => Math.round((1 - premium.PLANS.yearly.price / (premium.PLANS.monthly.price * 12)) * 100);
const btnEmoji = (b, name) => {
    try {
        return b.setEmoji(emoji(name));
    }
    catch {
        return b;
    }
};

/** Discord-style button icons: bounty's own icons when uploaded, plain emoji otherwise. */
const icon = (name, fallback) => {
    const e = emoji(name);
    return /^<a?:\w+:\d+>$/.test(e) ? e : fallback;
};

/** The picture on top of the panel: the purple mountains with "bounty PREMIUM" (drawn for bounty). */
const PANEL_ART = 'premium-panel.jpg';
async function panelArt() {
    const jpg = await readFile(path.join(ASSETS, 'brand', PANEL_ART)).catch(() => null);
    return jpg ? new AttachmentBuilder(jpg, { name: PANEL_ART }) : null;
}

/**
 * The premium panel (`,premium panel`): three cards, one under the other, then the buttons.
 *
 *   1. the banner (assets/brand/premium-panel.jpg)
 *   2. what the buttons do, and how to ask for help
 *   3. the prices and how to pay
 *   Purchase / Transfer / Support, each opening a private ticket
 *
 * hesis asked for this layout from a screenshot of another bot's shop; the wording, art and prices are bounty's.
 */
export async function panelMessage(client = null) {
    const { monthly, yearly } = premium.PLANS;
    const art = await panelArt();
    const cards = [];
    if (art)
        cards.push(new ContainerBuilder().addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_ART}`).setDescription('rival Premium'))));
    cards.push(new ContainerBuilder().addTextDisplayComponents(text([
        '## rival Premium',
        'Press a **button below** to open a private ticket with the rival team.',
        '',
        `${emoji('prem_card')} **Purchase:** buy Premium for your server`,
        `${emoji('prem_gift')} **Transfer:** move your Premium to another server`,
        `${emoji('prem_gift')} **Gift:** buy Premium for someone else, kept in your gift storage until you give it`,
        `${emoji('prem_check')} **Support:** billing, refunds or anything else about Premium`,
        '',
        'In your ticket, **say what you need** straight away. There is no need to say hello first, ask if you can ask, or ping staff: we reply to every ticket as soon as we can.',
    ].join('\n'))));
    cards.push(new ContainerBuilder().addTextDisplayComponents(text([
        `### ${emoji('prem_diamond')} Pricing`,
        `**Monthly:** ${price(monthly.price)} a month`,
        `**Yearly:** ${price(yearly.price)} a year, **save ${saving()}%**`,
        '-# One server per plan, moved whenever you like. Cancel any time and Premium stays on until the period ends.',
        `-# Card, Apple Pay and Google Pay, paid securely with Stripe. Read rival's [Terms](${site()}/terms) before buying, and if your way to pay isn't listed, open a ticket anyway.`,
    ].join('\n'))));
    const buttons = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(cid.build(NS, 'open', 'purchase')).setLabel('Purchase').setStyle(ButtonStyle.Success).setEmoji(icon('cash', '💰')),
        new ButtonBuilder().setCustomId(cid.build(NS, 'open', 'transfer')).setLabel('Transfer').setStyle(ButtonStyle.Secondary).setEmoji(icon('shuffle', '🔀')),
        new ButtonBuilder().setCustomId(cid.build(NS, 'gift')).setLabel('Gift').setStyle(ButtonStyle.Secondary).setEmoji(icon('prem_gift', '🎁')),
        new ButtonBuilder().setCustomId(cid.build(NS, 'open', 'support')).setLabel('Support').setStyle(ButtonStyle.Secondary).setEmoji(icon('link2', '🔗')),
    );
    return { components: [...cards, buttons], files: art ? [art] : [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** The private "Pricing" and "All perks" cards behind the panel buttons. */
function infoCard(kind) {
    const { monthly, yearly } = premium.PLANS;
    const c = new ContainerBuilder().setAccentColor(PREMIUM_ACCENT);
    if (kind === 'perks') {
        c.addTextDisplayComponents(text([
            `## ${emoji('prem_gift')} Everything in Premium`,
            ...premium.perkLines((p) => `${perkIcon(p)} **${p.title}**\n-# ${p.text}`),
        ].join('\n')));
    }
    else {
        c.addTextDisplayComponents(text([
            `## ${emoji('prem_diamond')} Pricing`,
            `${emoji('prem_card')} **Monthly:** ${price(monthly.price)} a month (${price(monthly.price * 12)} a year)`,
            `${emoji('prem_diamond')} **Yearly:** ${price(yearly.price)} a year (${price(Math.round(yearly.price / 12))} a month, **save ${saving()}%**)`,
            '',
            `${emoji('prem_check')} One premium server per plan, moved whenever you like with \`,premium activate\``,
            `${emoji('prem_check')} Cancel any time; premium stays on until the period ends`,
            `${emoji('prem_check')} Paid securely with Stripe: card, Apple Pay or Google Pay`,
            '-# May encounter fees due to local tax.',
        ].join('\n')));
    }
    c.addActionRowComponents(new ActionRowBuilder().addComponents(
        btnEmoji(new ButtonBuilder().setCustomId(cid.build(NS, 'buy', 'monthly', '0')).setLabel(`Monthly · ${price(monthly.price)}`).setStyle(ButtonStyle.Secondary), 'prem_card'),
        btnEmoji(new ButtonBuilder().setCustomId(cid.build(NS, 'buy', 'yearly', '0')).setLabel(`Yearly · ${price(yearly.price)}`).setStyle(ButtonStyle.Success), 'prem_diamond'),
    ));
    return { components: [c], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
}

/**
 * The private card someone without premium sees when they run a premium command: what they tried,
 * what premium unlocks, and buttons that go straight to a Stripe checkout. Slash commands get it as
 * a hidden reply; typed commands get a reply that deletes itself (Discord cannot hide those).
 */
export async function upsellMessage(user, guild, member, command, extra = null) {
    const { monthly, yearly } = premium.PLANS;
    const forServer = Boolean(guild && member?.permissions?.has?.(PermissionFlagsBits.ManageGuild));
    const banner = await bannerFile();
    const c = new ContainerBuilder().setAccentColor(PREMIUM_ACCENT);
    if (banner)
        c.addMediaGalleryComponents(gallery());
    c.addTextDisplayComponents(text([
        ...(extra
            // An extra on top of a free command: say what the extra is, and that the command itself still works.
            ? [`## ${emoji('prem_lock')} That's a Premium extra`,
                `**${extra.label}** (${extra.what}) comes with **rival Premium**, from **${price(monthly.price)} a month**. The command itself is free: run it without that part and it works.`]
            : [`## ${emoji('prem_lock')} That's a Premium command`,
                `\`${command}\` is part of **rival Premium**. You can't use it yet, but you can unlock it right now, from **${price(monthly.price)} a month**.`]),
    ].join('\n')))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text(premium.PERKS.slice(0, 5).map((p) => `${perkIcon(p)} **${p.title}**`).join('\n')
            + `\n-# ${forServer ? `Buying here switches premium on for **${guild.name}** as soon as you pay.` : 'Premium is yours: switch it on in any server you manage with `,premium activate`.'}`))
        .addActionRowComponents(new ActionRowBuilder().addComponents(
            btnEmoji(new ButtonBuilder().setCustomId(cid.build(NS, 'buy', 'monthly', forServer ? guild.id : '0')).setLabel(`Buy · ${price(monthly.price)}/mo`).setStyle(ButtonStyle.Success), 'prem_card'),
            btnEmoji(new ButtonBuilder().setCustomId(cid.build(NS, 'buy', 'yearly', forServer ? guild.id : '0')).setLabel(`Yearly · ${price(yearly.price)}`).setStyle(ButtonStyle.Secondary), 'prem_diamond'),
            new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${site()}/premium`).setLabel('All perks'),
        ));
    return { components: [c], files: banner ? [banner] : [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, keepIcons: true };
}

export async function sendUpsell(ctx, command, extra = null) {
    const body = await upsellMessage(ctx.author, ctx.guild ?? null, ctx.member ?? null, ctx.isSlash ? `/${command}` : `${ctx.guildConfig?.prefix ?? ','}${command}`, extra);
    const interaction = ctx.interaction;
    if (interaction) {
        const hidden = { ...body, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral };
        delete hidden.keepIcons;
        if (interaction.deferred || interaction.replied)
            return interaction.followUp(hidden).catch(() => null);
        return interaction.reply(hidden).catch(() => null);
    }
    const message = ctx.message;
    const { keepIcons, ...plain } = body;
    const sent = await message?.reply({ ...plain, allowedMentions: { repliedUser: false, parse: [] } }).catch(() => null);
    if (sent)
        setTimeout(() => sent.delete().catch(() => undefined), 45_000).unref?.();
    return sent;
}

/* ---------------------------------------------------------------- tickets */

/** Stripe's own reason for a failure, for bounty admins and ticket staff (buyers just see "try again"). */
/** Shown under a Stripe link while the bot uses a test key: real cards are refused in test mode. */
const testNote = () => (stripeTestMode() ? `\n-# ${emoji('warn2_amber')} Test mode: use card 4242 4242 4242 4242, any future date, any CVC. Real cards will not work until a live key is set.` : '');
const staffReason = (err) => (err?.stripeMessage ? `\n-# For staff: Stripe said “${String(err.stripeMessage).slice(0, 300)}”. Run \`,premium stripe\` to check the setup.` : '');

const ticketOwner = (channel) => channel?.topic?.match(/premium-ticket:(\d{17,20})/)?.[1] ?? null;

function controls(claimedBy = null, closed = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(cid.build(NS, 'close')).setLabel(closed ? 'Closing…' : 'Close').setEmoji(icon('lock', '🔒')).setStyle(ButtonStyle.Danger).setDisabled(closed),
    );
}

const INTRO = {
    purchase: 'Thank you for your interest in rival. Use the buttons under this message to manage your ticket. Under this message you may purchase rival. If you encounter any issues, feel free to ping a staff member and they will assist you as soon as possible.',
    transfer: 'Thank you for opening a ticket. Press **Transfer** under this message and enter the invite for the server your premium should move to. A staff member checks it and moves it for you.',
    support: 'Thank you for opening a ticket. Describe your issue in as much detail as you can and a staff member will assist you as soon as possible.',
};

/** "Click Purchase and enter the invite for the server you're paying for." */
function purchasePrompt() {
    const c = new ContainerBuilder()
        .addTextDisplayComponents(text('Click **Purchase** and enter the invite for the server you\'re paying for.'))
        .addActionRowComponents(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(cid.build(NS, 'pick')).setLabel('Purchase').setStyle(ButtonStyle.Secondary).setEmoji(icon('cash', '💰')),
        ));
    return v2(c);
}

async function openTicket(interaction, kind) {
    const guild = interaction.guild;
    if (!guild)
        return ephemeral(interaction, 'Tickets only work in the rival server.');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const user = interaction.user;
    const existing = guild.channels.cache.find((ch) => ticketOwner(ch) === user.id);
    if (existing)
        return interaction.editReply(`You already have a ticket open: <#${existing.id}>`);
    const me = guild.members.me;
    if (!me?.permissions.has(PermissionFlagsBits.ManageChannels))
        return interaction.editReply('I need **Manage Channels** here to open tickets. Please tell a staff member.');
    const parentId = /^\d{17,20}$/.test(process.env.PREMIUM_TICKET_CATEGORY ?? '') ? process.env.PREMIUM_TICKET_CATEGORY : interaction.channel?.parentId ?? null;
    const overwrites = [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles] },
        { id: me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ReadMessageHistory] },
    ];
    if (staffRole())
        overwrites.push({ id: staffRole(), allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
    // purchase-0632, transfer-0633…: one running number for every ticket.
    const n = await redis.incr('bounty:pshop:ticketno').catch(() => Math.floor(Math.random() * 9000) + 1000);
    const channel = await guild.channels.create({
        name: `${kind}-${String(n).padStart(4, '0')}`,
        type: ChannelType.GuildText, parent: parentId ?? undefined, permissionOverwrites: overwrites,
        topic: `premium-ticket:${user.id} · ${kind} · opened ${new Date().toISOString().slice(0, 10)}`,
        reason: `Premium ${kind} ticket for ${user.tag ?? user.username}`,
    }).catch((err) => {
        logger.warn({ err: err?.message }, 'premium ticket create failed');
        return null;
    });
    if (!channel)
        return interaction.editReply('I could not create the ticket channel. Please tell a staff member.');
    await channel.send({
        content: `<@${user.id}>${staffRole() && kind !== 'purchase' ? ` <@&${staffRole()}>` : ''}\n${INTRO[kind] ?? INTRO.support}`,
        components: [controls()],
        allowedMentions: { users: [user.id], roles: staffRole() ? [staffRole()] : [] },
    }).catch(() => null);
    if (kind === 'purchase')
        await channel.send(purchasePrompt()).catch(() => null);
    if (kind === 'transfer')
        await channel.send(transferPrompt()).catch(() => null);
    const done = new ContainerBuilder().addTextDisplayComponents(text(`${icon('ticket', '🎫')} <@${user.id}>: <#${channel.id}> has been **created**`));
    return interaction.editReply({ components: [done], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
}

/* ------------------------------------------------------ transfers */

/** "Press Transfer and enter the invite for the server it should move to." */
function transferPrompt() {
    const c = new ContainerBuilder()
        .addTextDisplayComponents(text('Press **Transfer** and enter the invite for the server your premium should move to.'))
        .addActionRowComponents(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(cid.build(NS, 'tpick')).setLabel('Transfer').setStyle(ButtonStyle.Secondary).setEmoji(icon('transfer', '🔀')),
        ));
    return v2(c);
}
function transferModal() {
    return new ModalBuilder().setCustomId(cid.build(NS, 'tform')).setTitle('Transfer premium').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('to').setLabel('Server to move it to (invite)')
            .setPlaceholder('discord.gg/yourserver').setRequired(true).setMaxLength(100).setStyle(TextInputStyle.Short)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('from').setLabel('Server it is on now (invite or server ID)')
            .setPlaceholder('Leave empty if premium is on one server').setRequired(false).setMaxLength(100).setStyle(TextInputStyle.Short)),
    );
}
const guildName = (client, id) => client.guilds.cache.get(id)?.name ?? null;
/** The server premium is moving from: what was typed (an invite or an ID), or the ticket owner's only premium server. */
async function transferSource(client, typed, owner) {
    const raw = String(typed ?? '').trim();
    if (raw) {
        const id = raw.match(/^\d{17,20}$/)?.[0];
        if (id)
            return { id, name: guildName(client, id) };
        const inv = await readInvite(client, raw);
        return inv ? { id: inv.guild.id, name: inv.guild.name } : { error: 'The server it is on now did not work. Give a fresh invite, or its server ID.' };
    }
    const rows = owner ? await premium.userGuilds(owner) : [];
    if (rows.length === 1)
        return { id: rows[0].guildId, name: guildName(client, rows[0].guildId) };
    if (!rows.length)
        return { error: 'I can\'t find premium on a server on your account. Press **Transfer** again and fill in the server it is on now.' };
    return { error: `Your premium is on ${rows.length} servers: ${rows.map((r) => `**${guildName(client, r.guildId) ?? r.guildId}**`).join(', ')}. Press **Transfer** again and say which one in the second box.` };
}
/** Both servers, whose premium it is, and the buttons. Staff press Move premium. */
function transferCard({ from, to, inv, whose, done = null }) {
    const iconUrl = inv?.guild?.iconURL?.({ size: 256, extension: 'png' });
    const lines = [
        `### ${icon('transfer', '🔀')} ${done ? 'Premium moved' : 'Transfer premium'}`,
        `**From:** ${from.name ? `${from.name} ` : ''}(\`${from.id}\`)`,
        `**To:** ${inv ? `[${inv.guild.name}](https://discord.gg/${inv.code})` : to.name ?? ''} (\`${to.id}\`)`,
        inv?.memberCount != null ? `**Members:** ${inv.memberCount.toLocaleString('en-US')}` : null,
        `-# ${whose}`,
        done ? `-# ${emoji('check2_green')} Moved by <@${done}> ${ts(new Date(), 'R')}` : null,
    ].filter(Boolean).join('\n');
    const c = new ContainerBuilder();
    if (iconUrl)
        c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(lines)).setThumbnailAccessory(new ThumbnailBuilder().setURL(iconUrl)));
    else
        c.addTextDisplayComponents(text(lines));
    if (!done) {
        c.addSeparatorComponents(rule()).addActionRowComponents(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(cid.build(NS, 'tmove', from.id, to.id, inv?.code ?? '-')).setLabel('Move premium').setStyle(ButtonStyle.Success).setEmoji(icon('check2', '✅')),
            new ButtonBuilder().setCustomId(cid.build(NS, 'tpick')).setLabel('Use different server').setStyle(ButtonStyle.Secondary),
        ));
    }
    return v2(c);
}
/** Whose premium the server has, in words for staff. */
async function whoseText(fromId, owner) {
    const p = await premium.guildPremium(fromId).catch(() => ({ active: false }));
    if (!p.via)
        return { ok: false, text: 'That server does not have premium to move.' };
    if (!p.active)
        return { ok: true, text: `${emoji('warn2_amber')} This server's premium has ended (${p.reason === 'slots' ? 'over the owner\'s server limit' : 'expired'}). Check before moving.` };
    if (p.via === 'grant')
        return { ok: true, text: `Granted by staff${p.expiresAt ? `, until ${ts(new Date(p.expiresAt), 'D')}` : ', with no end date'}.` };
    return { ok: true, text: p.userId === owner ? `On <@${owner}>'s own premium.` : `${emoji('warn2_amber')} On <@${p.userId}>'s premium, not the ticket owner's. Check before moving.` };
}

function inviteModal() {
    return new ModalBuilder().setCustomId(cid.build(NS, 'invite')).setTitle('Purchase rival')
        .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
            .setCustomId('invite').setLabel('Server Invite').setPlaceholder('discord.gg/rivalbot').setRequired(true).setMaxLength(100)
            .setStyle(TextInputStyle.Short)));
}

const VERIFICATION = ['None', 'Low', 'Medium', 'High', 'Highest'];
const FEATURE_NAMES = [['VERIFIED', 'Verified'], ['PARTNERED', 'Partnered'], ['COMMUNITY', 'Community'], ['DISCOVERABLE', 'Discoverable']];

/** The server card: name, description, numbers and the banner, with "Use different server". */
function serverCard(inv) {
    const g = inv.guild;
    const iconUrl = g.iconURL?.({ size: 256, extension: 'png' });
    const bannerUrl = g.bannerURL?.({ size: 1024, extension: 'png' }) ?? g.splashURL?.({ size: 1024, extension: 'png' });
    const features = FEATURE_NAMES.filter(([f]) => g.features?.includes(f)).map(([, n]) => n);
    const lines = [
        `## ${g.name}`,
        g.description ? g.description : null,
        inv.memberCount != null ? `**Members**: ${inv.memberCount.toLocaleString('en-US')}` : null,
        inv.presenceCount != null ? `**Online**: ${inv.presenceCount.toLocaleString('en-US')}` : null,
        `**Boosts**: ${g.premiumSubscriptionCount ?? 0}`,
        `**Created**: <t:${Math.floor(g.createdTimestamp / 1000)}:R>`,
        `**ID**: \`${g.id}\``,
        g.verificationLevel != null ? `**Verification**: ${VERIFICATION[g.verificationLevel] ?? 'None'}` : null,
        g.vanityURLCode ? `**Vanity**: discord.gg/${g.vanityURLCode}` : null,
        features.length ? `**Server**: ${features.join(', ')}` : null,
    ].filter(Boolean).join('\n');
    const c = new ContainerBuilder();
    if (iconUrl)
        c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(lines)).setThumbnailAccessory(new ThumbnailBuilder().setURL(iconUrl)));
    else
        c.addTextDisplayComponents(text(lines));
    if (bannerUrl) {
        c.addSeparatorComponents(rule())
            .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(bannerUrl)));
    }
    c.addSeparatorComponents(rule())
        .addActionRowComponents(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(cid.build(NS, 'pick')).setLabel('Use different server').setStyle(ButtonStyle.Secondary),
        ));
    return v2(c);
}

const METHODS = (chosen = null) => [
    { label: 'Stripe · Monthly', value: 'monthly', description: `${price(premium.PLANS.monthly.price)} a month · card, Apple Pay, Google Pay`, emoji: '💳', default: chosen === 'monthly' },
    { label: 'Stripe · Yearly', value: 'yearly', description: `${price(premium.PLANS.yearly.price)} a year · save ${saving()}%`, emoji: '💳', default: chosen === 'yearly' },
    { label: 'Something else', value: 'other', description: 'Ping staff with your payment method', emoji: '❔', default: chosen === 'other' },
];

/** "Payment": the chosen server, the price and fees, then the Payment method menu under the card. */
function paymentCard(inv, chosen = null) {
    const g = inv.guild;
    const iconUrl = g.iconURL?.({ size: 256, extension: 'png' });
    const staff = staffRole() ? `<@&${staffRole()}>` : 'a staff member';
    const body = text([
        '### Payment',
        `Selected Server: **${g.name}** (\`${g.id}\`)`,
        `https://discord.gg/${inv.code}`,
        '',
        `rival costs ${price(premium.PLANS.monthly.price)} a month or ${price(premium.PLANS.yearly.price)} a year per server. Every payment goes through Stripe (card, Apple Pay or Google Pay); some cards may add a small fee due to local tax.`,
        '',
        `If you do not have any of these, ping ${staff} with your payment method and wait for a response.`,
    ].join('\n'));
    const c = new ContainerBuilder();
    if (iconUrl)
        c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(body).setThumbnailAccessory(new ThumbnailBuilder().setURL(iconUrl)));
    else
        c.addTextDisplayComponents(body);
    const menu = new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'method', inv.code)).setPlaceholder('Payment method').addOptions(METHODS(chosen));
    return { components: [c, new ActionRowBuilder().addComponents(menu)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** "Stripe: click Purchase via Stripe below…", with the Stripe link and the ✅ check. */
async function stripeCard(inv, plan, session) {
    const p = premium.PLANS[plan];
    const thumb = await readFile(path.join(ASSETS, 'icons', 'prem_card.png')).catch(() => null);
    const body = text([
        '### Stripe',
        'Click **Purchase via Stripe** below.',
        '',
        'Pay on Stripe\'s secure page with card, Apple Pay or Google Pay. rival Premium switches on for your server by itself as soon as Stripe confirms the payment.',
        '',
        `Once you've paid, press the ${icon('check2', '✅')} button below to check your payment.`,
        '**Amount**',
        `\`${price(p.price)} / ${p.interval}\``,
        '**Server**',
        `https://discord.gg/${inv.code}${testNote()}`,
    ].join('\n'));
    const c = new ContainerBuilder().setAccentColor(0x80848E);
    if (thumb)
        c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(body).setThumbnailAccessory(new ThumbnailBuilder().setURL('attachment://stripe.png')));
    else
        c.addTextDisplayComponents(body);
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(session.url).setLabel('Purchase via Stripe').setEmoji(icon('prem_card', '💳')),
        new ButtonBuilder().setCustomId(cid.build(NS, 'paid', session.id)).setEmoji(icon('check2', '✅')).setStyle(ButtonStyle.Secondary),
    );
    return { components: [c, row], files: thumb ? [new AttachmentBuilder(thumb, { name: 'stripe.png' })] : [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** Resolves what someone typed in the invite box. */
async function readInvite(client, raw) {
    const code = String(raw ?? '').trim().replace(/^<|>$/g, '').replace(/^(https?:\/\/)?(www\.)?(discord\.gg|discord(app)?\.com\/invite)\//i, '').replace(/[/?#].*$/, '');
    if (!/^[\w-]{2,32}$/.test(code))
        return null;
    const inv = await client.fetchInvite(code, { withCounts: true }).catch(() => null);
    if (!inv?.guild)
        return null;
    return { code: inv.code, guild: inv.guild, memberCount: inv.memberCount ?? null, presenceCount: inv.presenceCount ?? null };
}

/* ------------------------------------------------------ premium as a gift */

/**
 * The DM someone gets when a bounty admin gives them premium (`,premium grant`): who gave it, how long
 * it lasts, how many servers it covers and how to switch it on.
 */
export async function giftMessage({ from, days = null, slots = 1 }) {
    const banner = await bannerFile();
    const c = new ContainerBuilder().setAccentColor(PREMIUM_ACCENT);
    if (banner)
        c.addMediaGalleryComponents(gallery());
    // A display name is typed by its owner: show it as written, never as formatting, a link or a mention.
    const name = String(from || 'The rival team').slice(0, 64).replace(/[\\*_~`|>#[\]@]/g, '\\$&');
    const length = days
        ? `for **${days} day${days === 1 ? '' : 's'}**, until ${ts(new Date(Date.now() + days * 86_400_000), 'D')}`
        : '**forever**';
    c.addTextDisplayComponents(text([
        `## ${emoji('prem_gift')} You've been given rival Premium`,
        `**${name}** gave you **rival Premium** ${length}. It is on your account now, and there is nothing to pay.`,
    ].join('\n')))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text([
            slots > 0
                ? `${emoji('prem_crown')} **${slots} premium server${slots === 1 ? '' : 's'}**\n-# Run \`,premium activate\` in a server you manage to switch premium on there. You can move it later with \`,premium deactivate\`.`
                : `${emoji('prem_crown')} **Premium for you**\n-# Your own perks, like more AI and the premium AI models, work wherever you use rival.`,
            ...premium.PERKS.slice(0, 4).map((p) => `${perkIcon(p)} **${p.title}**`),
        ].join('\n')))
        .addActionRowComponents(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${site()}/premium`).setLabel('All perks'),
            new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${site()}/dashboard`).setLabel('Dashboard'),
        ))
        .addTextDisplayComponents(text('-# `,premium` shows what you have and when it ends.'));
    return { components: [c], files: banner ? [banner] : [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, keepIcons: true };
}

/**
 * DM that card to the person who was given premium. Resolves to true when it arrived, and to false when
 * it could not be delivered (their DMs are closed, or they share no server with bounty).
 */
export async function sendGift(user, gift) {
    try {
        await user.send(await giftMessage(gift));
        return true;
    }
    catch (err) {
        logger.info({ userId: user.id, code: err?.code }, 'premium gift DM was not delivered');
        return false;
    }
}

/* --------------------------------------------------------- /premium buy */

/** The private card `/premium buy` shows: plans, and if it was run in a server, that server is the one switched on. */
/**
 * `,premium buy`: the banner, the two plans each with its own buy button beside it, the main perks, then gifting.
 * hesis asked to update the purchase (2026-11-26): the plans now read at a glance, with the monthly price of the
 * yearly plan and the saving, and the perks link to the full list.
 */
export async function buyCard(user, guild) {
    const { monthly, yearly } = premium.PLANS;
    const banner = await bannerFile();
    const where = guild?.id ?? '0';
    const c = new ContainerBuilder().setAccentColor(PREMIUM_ACCENT);
    if (banner)
        c.addMediaGalleryComponents(gallery());
    const plan = (icon, body, button) => new SectionBuilder().addTextDisplayComponents(text(body)).setButtonAccessory(btnEmoji(button, icon));
    c.addTextDisplayComponents(text([
        `## ${emoji('prem_crown')} Get rival Premium`,
        `Bigger limits, extra commands and the best of rival for ${guild ? `**${guild.name}**` : 'your server'}. Pick a plan:`,
    ].join('\n')))
        .addSeparatorComponents(rule())
        .addSectionComponents(plan('prem_card', `**Monthly** · ${price(monthly.price)} a month\n-# Renews every month. Cancel any time.`,
            new ButtonBuilder().setCustomId(cid.build(NS, 'buy', 'monthly', where)).setLabel(`Buy · ${price(monthly.price)}`).setStyle(ButtonStyle.Secondary)))
        .addSectionComponents(plan('prem_diamond', `**Yearly** · ${price(yearly.price)} a year · **save ${saving()}%**\n-# ${price(Math.round(yearly.price / 12))} a month, paid once a year.`,
            new ButtonBuilder().setCustomId(cid.build(NS, 'buy', 'yearly', where)).setLabel(`Buy · ${price(yearly.price)}`).setStyle(ButtonStyle.Success)))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text([
            '**What you get**',
            ...premium.PERKS.slice(0, 6).map((p) => `${perkIcon(p)} ${p.title}`),
            `-# And ${premium.PERKS.length - 6} more.`,
        ].join('\n')))
        .addActionRowComponents(new ActionRowBuilder().addComponents(
            btnEmoji(new ButtonBuilder().setCustomId(cid.build(NS, 'info', 'perks')).setLabel('All perks').setStyle(ButtonStyle.Secondary), 'prem_gift'),
            btnEmoji(new ButtonBuilder().setCustomId(cid.build(NS, 'info', 'pricing')).setLabel('Pricing').setStyle(ButtonStyle.Secondary), 'prem_diamond'),
            new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${site()}/premium`).setLabel('Website'),
        ))
        .addTextDisplayComponents(text([
            guild
                ? `-# Premium switches on for **${guild.name}** as soon as you pay (you need Manage Server there).`
                : '-# Run this in your server to switch Premium on there as soon as you pay.',
            `-# Card, Apple Pay or Google Pay, paid securely with Stripe. [Terms](${site()}/terms)`,
        ].join('\n')))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text(`${emoji('prem_gift')} **Gift Premium**\n-# Buy it for someone else. It waits in your gift storage (\`,premium gifts\`) until you give it with \`,premium gift @someone\`. Paid once, nothing renews.`))
        .addActionRowComponents(giftRow(user.id));
    return { components: [c], files: banner ? [banner] : [], flags: MessageFlags.IsComponentsV2, keepIcons: true };
}

/** Link buttons to the gift checkouts, carrying the buyer's ID so the gift lands in their storage. */
function giftRow(userId) {
    const { monthly, yearly } = premium.PLANS;
    return new ActionRowBuilder().addComponents(
        btnEmoji(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(giftLink('monthly', userId)).setLabel(`Gift a month · ${price(monthly.price)}`), 'prem_gift'),
        btnEmoji(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(giftLink('yearly', userId)).setLabel(`Gift a year · ${price(yearly.price)}`), 'prem_gift'),
    );
}

/** The private card behind the panel's Gift button: the gift checkouts, and how gifting works. */
export async function giftBuyCard(user) {
    const c = new ContainerBuilder().setAccentColor(PREMIUM_ACCENT)
        .addTextDisplayComponents(text([
            `## ${emoji('prem_gift')} Gift rival Premium`,
            'Buy Premium for a friend, a staff member or a giveaway. Each gift is **one month** or **one year** of Premium, paid once with Stripe: nothing renews.',
            '',
            `${emoji('prem_card')} **1.** Pick a gift below and pay`,
            `${emoji('prem_gift')} **2.** It waits in your gift storage: \`,premium gifts\``,
            `${emoji('prem_crown')} **3.** Give it with \`,premium gift @someone\` (add \`yearly\` for a year)`,
        ].join('\n')))
        .addActionRowComponents(giftRow(user.id))
        .addTextDisplayComponents(text('-# These buttons are yours: the gift goes to the storage of whoever pressed Gift.'));
    return { components: [c], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] }, keepIcons: true };
}

/** The DM when gifts land in someone's storage (bought, won in a giveaway, or added by an admin). */
export function giftsStoredMessage({ count = 1, plan = 'monthly', why = 'bought' }) {
    const what = `**${count} × ${GIFT_PLANS[plan]?.label ?? plan}** of rival Premium`;
    const head = why === 'won' ? `## ${emoji('prem_gift')} You won rival Premium` : why === 'admin' ? `## ${emoji('prem_gift')} You have Premium to give` : `## ${emoji('prem_gift')} Your gift is ready`;
    const line = why === 'won'
        ? `You won ${what}. It is in your gift storage, so you can use it yourself or give it to someone.`
        : why === 'admin'
            ? `The rival team put ${what} in your gift storage.`
            : `${what} is in your gift storage. Thank you for supporting rival!`;
    const c = new ContainerBuilder().setAccentColor(PREMIUM_ACCENT).addTextDisplayComponents(text([
        head, line, '',
        `${emoji('prem_crown')} \`,premium gift @someone\` gives one${plan === 'yearly' ? ' (add `yearly` to pick a year)' : ''}. Mention yourself to use it.`,
        `${emoji('prem_card')} \`,premium gifts\` shows your storage.`,
    ].join('\n')));
    return { components: [c], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, keepIcons: true };
}

/* --------------------------------------------------------------- handler */

async function notifyPaid({ userId, plan, gift = false, guild, ticketChannelId, sessionId }, client) {
    const fresh = await redis.set(`bounty:pshop:told:${sessionId}`, '1', 'EX', 30 * 86_400, 'NX').catch(() => 'OK');
    if (fresh !== 'OK')
        return;
    if (gift) {
        const user = await client.users.fetch(userId).catch(() => null);
        await user?.send(giftsStoredMessage({ count: 1, plan, why: 'bought' })).catch(() => null);
        return;
    }
    const msg = [
        `${emoji('check2_green')} **Payment received.** <@${userId}> now has rival Premium (${PLAN_LABEL[plan] ?? plan}).`,
        guild?.ok ? `Premium is switched on for server \`${guild.id}\`${client.guilds.cache.get(guild.id) ? ` (**${client.guilds.cache.get(guild.id).name}**)` : ''}. Add rival there if it isn't already: ${site()}/invite` : null,
        guild && !guild.ok ? `${emoji('warn2_amber')} Premium could not switch on for \`${guild.id}\` automatically (${guild.error}). Run \`,premium activate\` in that server.` : null,
        'You can close this ticket now. Thank you for supporting rival!',
    ].filter(Boolean).join('\n');
    const channel = ticketChannelId ? await client.channels.fetch(ticketChannelId).catch(() => null) : null;
    if (channel?.isTextBased?.())
        await channel.send({ content: msg, allowedMentions: { users: [userId] } }).catch(() => null);
    else {
        const user = await client.users.fetch(userId).catch(() => null);
        await user?.send(msg).catch(() => null);
    }
}

/**
 * "Thanks for buying Premium" in bounty's own server (hesis, 2026-11-23): an embed with the buyer's
 * profile picture, posted once per purchase in the thanks channel, whatever the purchase came through
 * (the website's Stripe links, the bot's own checkout, or the premium shop ticket). The channel is
 * PREMIUM_THANKS_CHANNEL in .env, or bounty's #thanks channel when that is not set; "off" turns it off.
 */
const THANKS_CHANNEL = () => {
    const v = String(process.env.PREMIUM_THANKS_CHANNEL ?? '').trim();
    if (v.toLowerCase() === 'off')
        return null;
    return /^\d{17,20}$/.test(v) ? v : '1572771775530405898';
};
async function thankBuyer({ userId, plan, gift = false, sessionId }, client) {
    const channelId = THANKS_CHANNEL();
    if (!channelId)
        return;
    const fresh = await redis.set(`bounty:pshop:thanked:${sessionId}`, '1', 'EX', 30 * 86_400, 'NX').catch(() => 'OK');
    if (fresh !== 'OK')
        return;
    const [channel, user] = await Promise.all([client.channels.fetch(channelId).catch(() => null), client.users.fetch(userId).catch(() => null)]);
    if (!channel?.isTextBased?.()) {
        logger.warn({ channelId }, 'premium thanks channel not found or not a text channel');
        return;
    }
    const name = user ? (user.globalName ?? user.username) : 'Someone';
    const embed = new EmbedBuilder()
        .setColor(PALETTE.violet)
        .setTitle(gift ? 'Thanks for gifting Premium' : 'Thanks for buying Premium')
        .setDescription(gift
            ? `<@${userId}> just bought a **rival Premium gift (${GIFT_PLANS[plan]?.label ?? plan})** to give away. Thank you for supporting rival!`
            : `<@${userId}> just got **rival Premium${PLAN_LABEL[plan] ? ` (${PLAN_LABEL[plan]})` : ''}**. Thank you for supporting rival!`)
        .setFooter(user ? { text: name, iconURL: user.displayAvatarURL({ size: 64, extension: 'png' }) } : { text: name })
        .setTimestamp(new Date());
    // Their profile picture, large, beside the words.
    if (user)
        embed.setThumbnail(user.displayAvatarURL({ size: 256, extension: 'png' }));
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } })
        .catch((err) => logger.warn({ err: err?.message, channelId }, 'premium thanks post failed'));
}

async function startCheckout(interaction, plan, inv, ticketChannelId) {
    if (!stripeReady())
        return null;
    return createCheckoutSession({
        plan, user: interaction.user, publicUrl: site(), guildId: inv?.guild?.id ?? null, guildName: inv?.guild?.name ?? null, ticketChannelId,
        image: brandLogoUrl(interaction.client, 512),
        successUrl: `${site()}/premium?paid=1`, cancelUrl: `${site()}/premium?cancelled=1`,
    });
}

export function registerPremiumShop(client) {
    onPremiumPaid((info) => notifyPaid(info, client));
    onPremiumPaid((info) => thankBuyer(info, client));
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, a, b, c]) {
            // So the bot's owner counts as staff on tickets without being listed in .env.
            await premium.loadAppOwners(interaction.client);
            // Premium is switched off (core/premium.js): old panels and buy buttons say so. Admins can still use them.
            if (premium.premiumOff() && !premium.isAdmin(interaction.user.id))
                return interaction.reply({ content: premium.PREMIUM_OFF_NOTE, flags: 64 });
            const channel = interaction.channel;
            const owner = ticketOwner(channel);
            const mine = owner === interaction.user.id;
            switch (action) {
                case 'info':
                    return interaction.reply(infoCard(a === 'perks' ? 'perks' : 'pricing'));
                case 'open':
                    return openTicket(interaction, ['purchase', 'transfer', 'support'].includes(a) ? a : 'support');
                case 'gift':
                    return interaction.reply(await giftBuyCard(interaction.user));
                case 'plan':
                case 'pick':
                    if (!mine)
                        return ephemeral(interaction, 'Only the person who opened this ticket can do that.');
                    return interaction.showModal(inviteModal());
                case 'tpick':
                    if (!owner)
                        return ephemeral(interaction, 'This is not a premium ticket.');
                    if (!mine && !isStaff(interaction.member))
                        return ephemeral(interaction, 'Only the person who opened this ticket, or staff, can do that.');
                    return interaction.showModal(transferModal());
                case 'tform': {
                    if (!interaction.isModalSubmit?.() || !owner)
                        return undefined;
                    await interaction.deferReply();
                    const inv = await readInvite(interaction.client, interaction.fields.getTextInputValue('to'));
                    if (!inv)
                        return interaction.editReply({ content: `${emoji('warn2_amber')} The invite for the new server did not work. Make a fresh invite that never expires and press **Transfer** again.` });
                    let typedFrom = '';
                    try { typedFrom = interaction.fields.getTextInputValue('from') ?? ''; } catch { typedFrom = ''; }
                    const from = await transferSource(interaction.client, typedFrom, owner);
                    if (from.error)
                        return interaction.editReply({ content: `${emoji('warn2_amber')} ${from.error}` });
                    if (from.id === inv.guild.id)
                        return interaction.editReply({ content: `${emoji('warn2_amber')} That is the server premium is already on. Give the invite for the server it should move to.` });
                    if ((await premium.guildPremium(inv.guild.id).catch(() => ({ active: false }))).active)
                        return interaction.editReply({ content: `${emoji('warn2_amber')} **${inv.guild.name}** already has premium.` });
                    const whose = await whoseText(from.id, owner);
                    if (!whose.ok)
                        return interaction.editReply({ content: `${emoji('warn2_amber')} **${from.name ?? from.id}** does not have premium to move. Check the server it is on now and press **Transfer** again.` });
                    await interaction.editReply(transferCard({ from, to: { id: inv.guild.id, name: inv.guild.name }, inv, whose: whose.text }));
                    if (staffRole() && !isStaff(interaction.member))
                        await interaction.followUp({ content: `<@&${staffRole()}> a transfer is ready to check.`, allowedMentions: { roles: [staffRole()] } }).catch(() => null);
                    return undefined;
                }
                case 'tmove': {
                    if (!isStaff(interaction.member))
                        return ephemeral(interaction, 'Only rival staff can move premium. A staff member will press this for you.');
                    if (!/^\d{17,20}$/.test(a ?? '') || !/^\d{17,20}$/.test(b ?? ''))
                        return ephemeral(interaction, 'That transfer card is broken. Press **Transfer** again.');
                    await interaction.deferUpdate();
                    const from = { id: a, name: guildName(interaction.client, a) };
                    const to = { id: b, name: guildName(interaction.client, b) };
                    const whose = await whoseText(a, owner);
                    try {
                        await premium.transferGuild(a, b, { by: interaction.user.id });
                    }
                    catch (err) {
                        if (err instanceof premium.PremiumError)
                            return interaction.followUp({ content: `${emoji('warn2_amber')} ${err.message}`, flags: MessageFlags.Ephemeral });
                        throw err;
                    }
                    logger.info({ from: a, to: b, by: interaction.user.id, ticketOwner: owner }, 'premium moved to another server');
                    const inv = c && c !== '-' ? await readInvite(interaction.client, c) : null;
                    await interaction.editReply(transferCard({ from, to: { id: b, name: inv?.guild?.name ?? to.name }, inv, whose: whose.text, done: interaction.user.id })).catch(() => null);
                    return channel?.send({ content: `${emoji('check2_green')} Premium has moved to **${inv?.guild?.name ?? to.name ?? b}**.${owner ? ` <@${owner}>` : ''}`, allowedMentions: { users: owner ? [owner] : [] } }).catch(() => null);
                }
                case 'invite': {
                    if (!interaction.isModalSubmit?.())
                        return undefined;
                    await interaction.deferReply();
                    const inv = await readInvite(interaction.client, interaction.fields.getTextInputValue('invite'));
                    if (!inv)
                        return interaction.editReply({ content: `${emoji('warn2_amber')} That invite did not work. Make a fresh invite that never expires and press **Purchase** again.` });
                    await interaction.editReply(serverCard(inv));
                    return interaction.followUp(paymentCard(inv));
                }
                case 'method': {
                    if (!mine)
                        return ephemeral(interaction, 'Only the person who opened this ticket can pay here.');
                    const choice = interaction.values?.[0];
                    await interaction.deferUpdate();
                    const inv = await readInvite(interaction.client, a);
                    if (!inv)
                        return interaction.followUp({ content: `${emoji('warn2_amber')} That invite stopped working. Press **Use different server** and give a fresh one.` });
                    await interaction.editReply(paymentCard(inv, choice)).catch(() => null);
                    if (choice === 'other') {
                        return interaction.followUp({
                            content: `${staffRole() ? `<@&${staffRole()}> ` : ''}<@${interaction.user.id}> would like to pay another way. Tell staff which payment method you want to use and wait for a response.`,
                            allowedMentions: { users: [interaction.user.id], roles: staffRole() ? [staffRole()] : [] },
                        });
                    }
                    const plan = PLAN_OF[choice] ?? 'monthly';
                    let session = null;
                    try {
                        session = await startCheckout(interaction, plan, inv, channel?.id ?? null);
                    }
                    catch (err) {
                        logger.warn({ err: err?.message, stripe: err?.stripeMessage }, 'premium checkout failed');
                        return interaction.followUp({ content: `${emoji('warn2_amber')} Stripe could not start the payment. Try again in a minute, or wait for a staff member.${staffReason(err)}` });
                    }
                    if (!session)
                        return interaction.followUp({ content: `${emoji('warn2_amber')} Card payments are not switched on yet. A staff member will finish this purchase with you here.` });
                    return interaction.followUp(await stripeCard(inv, plan, session));
                }
                case 'buy': {
                    const plan = PLAN_OF[a] ?? 'monthly';
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    const guildId = b && b !== '0' ? b : null;
                    if (guildId) {
                        const member = interaction.guild?.id === guildId ? interaction.member : null;
                        if (!member?.permissions?.has?.(PermissionFlagsBits.ManageGuild))
                            return interaction.editReply('You need **Manage Server** in this server to buy premium for it. Run `/premium buy` in DMs to buy it just for you.');
                    }
                    if (!stripeReady())
                        return interaction.editReply(`${emoji('warn2_amber')} Card payments are not switched on yet. Open a ticket in the rival server (discord.gg/rivalbot) and staff will help.`);
                    const g = guildId ? interaction.guild : null;
                    let session = null;
                    try {
                        session = await createCheckoutSession({ plan, user: interaction.user, publicUrl: site(), guildId, guildName: g?.name ?? null, image: brandLogoUrl(interaction.client, 512) });
                    }
                    catch (err) {
                        logger.warn({ err: err?.message, stripe: err?.stripeMessage }, 'premium checkout failed');
                        return interaction.editReply(`Stripe could not start the payment. Try again in a minute.${premium.isAdmin(interaction.user.id) ? staffReason(err) : ''}`);
                    }
                    // The private checkout card: what is being bought, where it switches on, and the two steps.
                    const cost = price(premium.PLANS[plan].price);
                    const c = new ContainerBuilder().setAccentColor(PREMIUM_ACCENT).addTextDisplayComponents(text([
                        `### ${emoji('prem_card')} Your checkout is ready`,
                        `**${PLAN_LABEL[plan]}** · ${cost}${premium.PLANS[plan].interval ? ` a ${premium.PLANS[plan].interval}` : ''}${g ? ` for **${g.name}**` : ''}`,
                        '',
                        `${emoji('prem_diamond')} **1.** Press **Pay ${cost}** and pay on Stripe's secure page (card, Apple Pay or Google Pay).`,
                        `${emoji('prem_check')} **2.** ${g ? `Premium switches on for **${g.name}** by itself.` : 'Premium is yours: switch it on in a server with `,premium activate`.'} If it hasn't after paying, press **I've paid**.`,
                        `-# The link works for 23 hours. Local tax may apply.${testNote()}`,
                    ].join('\n')))
                        .addActionRowComponents(new ActionRowBuilder().addComponents(
                            btnEmoji(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(session.url).setLabel(`Pay ${cost}`), 'prem_card'),
                            new ButtonBuilder().setCustomId(cid.build(NS, 'paid', session.id)).setLabel('I\'ve paid').setEmoji(icon('check2', '✅')).setStyle(ButtonStyle.Secondary),
                        ));
                    return interaction.followUp({ components: [c], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, keepIcons: true });
                }
                case 'paid': {
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    let session;
                    try {
                        session = await getCheckout(a);
                    }
                    catch {
                        return interaction.editReply('I could not check that payment with Stripe. Try again in a minute.');
                    }
                    if (session.client_reference_id !== interaction.user.id && !premium.isAdmin(interaction.user.id))
                        return interaction.editReply('That payment belongs to someone else.');
                    if (!['paid', 'no_payment_required'].includes(session.payment_status))
                        return interaction.editReply(`${emoji('clock')} Stripe has not confirmed the payment yet (${session.status}). Finish it on the Stripe page, then press this again.`);
                    await applyCheckout(session);
                    return interaction.editReply(`${emoji('check2_green')} Payment confirmed. You have rival Premium!`);
                }
                case 'claim': {
                    if (!owner)
                        return ephemeral(interaction, 'This is not a premium ticket.');
                    if (!isStaff(interaction.member))
                        return ephemeral(interaction, 'Only staff can claim tickets.');
                    return interaction.reply({ content: `${emoji('check2_green')} <@${interaction.user.id}> has claimed this ticket.`, allowedMentions: { parse: [] } });
                }
                case 'close': {
                    if (!owner)
                        return ephemeral(interaction, 'This is not a premium ticket.');
                    if (!mine && !isStaff(interaction.member))
                        return ephemeral(interaction, 'Only the ticket owner or staff can close it.');
                    await interaction.update({ components: [controls(null, true)] }).catch(() => null);
                    // Copy the ticket to rival.cx before the channel goes, and DM its opener the link.
                    const number = Number(channel?.name?.match(/-(\d+)$/)?.[1]) || null;
                    const token = channel ? await saveTranscript(channel, { number, kind: channel.name?.split('-')[0] ?? null, ownerId: owner, closedBy: interaction.user.id, openedAt: channel.createdAt ?? null }) : null;
                    const sent = token ? await dmTranscript(interaction.client, owner, { token, number, guildName: interaction.guild?.name ?? 'rival' }) : false;
                    const note = !token ? 'The transcript could not be saved.' : sent ? `<@${owner}> has been sent the transcript in their DMs.` : `<@${owner}>'s DMs are closed, so the transcript could not be sent.`;
                    await channel?.send({ content: `${icon('lock', '🔒')} Ticket closed by <@${interaction.user.id}>. ${note} This channel is deleted in 5 seconds.`, allowedMentions: { parse: [] } }).catch(() => null);
                    setTimeout(() => channel?.delete(`Premium ticket closed by ${interaction.user.id}`).catch(() => null), 5000).unref?.();
                    if (token)
                        logger.info({ owner, token: token.slice(0, 6), sent }, 'premium ticket transcript saved');
                    return undefined;
                }
                default:
                    return undefined;
            }
        },
    });
}
