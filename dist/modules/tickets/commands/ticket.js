/**
 * Tickets.
 *
 * A panel is a message with either a dropdown of topics or a single button.
 * Opening one creates a private channel; closing one writes a transcript
 * before the channel is destroyed, because the usual complaint about ticket
 * bots is that the evidence disappears with the channel.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, AttachmentBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, SectionBuilder, ThumbnailBuilder, } from 'discord.js';
import { and, desc, eq, sql } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, PermissionError, UsageError } from '../../../core/errors.js';
import { buildEmbed, button, buttonRow, ts, PALETTE } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';
import { fakePermsOf } from '../../../core/fakeperms.js';
const NS = 'tkt';
/* ----------------------------------------------------------------- panel */
const DEFAULT_BLURB = 'Pick an option below and a private channel opens for you. '
    + 'Fill in the form with as much detail as you can — the more we know upfront, the faster we can help.';
const BUTTON_STYLES = { primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, success: ButtonStyle.Success, danger: ButtonStyle.Danger };
/**
 * A panel's look with every default filled in. Panels made before the
 * dashboard editor have an empty appearance and render exactly as they did.
 */
export function ticketLook(panel) {
    const a = panel.appearance ?? {};
    return {
        showIcon: a.showIcon ?? true,
        divider: a.divider ?? true,
        thumbnail: a.thumbnail ?? null,
        banner: a.banner ?? null,
        bannerPosition: a.bannerPosition === 'bottom' ? 'bottom' : 'top',
        footer: a.footer ?? null,
        placeholder: a.placeholder ?? 'Select an option to get help',
        buttonLabel: a.buttonLabel ?? null,
        buttonEmoji: a.buttonEmoji ?? null,
        buttonStyle: BUTTON_STYLES[a.buttonStyle] ? a.buttonStyle : 'secondary',
        welcomeTitle: a.welcomeTitle ?? 'Ticket #{number}',
        welcomeColor: a.welcomeColor ?? null,
        // With several topics: 'button' shows one Open button that asks for the topic privately (hesis,
        // 2026-11-23, after seize's panel); 'menu' puts the topic dropdown on the panel itself.
        topicPicker: a.topicPicker === 'menu' ? 'menu' : 'button',
    };
}
export function panelMessage(panel) {
    // A container rather than an embed: it gives a real heading, a true
    // separator hairline, and lets the picker and link buttons sit inside the
    // same card instead of floating underneath it.
    const look = ticketLook(panel);
    const container = new ContainerBuilder().setAccentColor(panel.color ? Number.parseInt(panel.color, 16) : undefined);
    const banner = () => container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(look.banner)));
    if (look.banner && look.bannerPosition === 'top')
        banner();
    const heading = new TextDisplayBuilder().setContent(`## ${look.showIcon ? `${emoji('ticket2')}  ` : ''}${panel.title}\n${panel.description ?? DEFAULT_BLURB}`);
    // With a thumbnail the text sits in a section so the picture floats beside it.
    if (look.thumbnail) {
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(heading)
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(look.thumbnail)));
    }
    else {
        container.addTextDisplayComponents(heading);
    }
    if (look.banner && look.bannerPosition === 'bottom')
        banner();
    if (look.divider)
        container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    if (panel.options.length > 1 && look.topicPicker === 'button') {
        container.addActionRowComponents(buttonRow(button({
            id: cid.build(NS, 'pick', String(panel.id)),
            label: look.buttonLabel ?? 'Open',
            emoji: look.buttonEmoji ?? undefined,
            style: BUTTON_STYLES[look.buttonStyle],
        })));
    }
    else if (panel.options.length > 1) {
        container.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(cid.build(NS, 'open', String(panel.id)))
            .setPlaceholder(look.placeholder)
            // A leading icon on each option, so the list is not a wall of text.
            .addOptions(panel.options.slice(0, 25).map((o) => ({
            value: o.value,
            label: o.label,
            description: o.description?.slice(0, 100),
            emoji: o.emoji ?? emoji('chevron'),
        })))));
    }
    else {
        container.addActionRowComponents(buttonRow(button({
            id: cid.build(NS, 'open', String(panel.id), panel.options[0]?.value ?? 'support'),
            label: look.buttonLabel ?? panel.options[0]?.label ?? 'Open a ticket',
            emoji: look.buttonEmoji ?? emoji('ticket'),
            style: BUTTON_STYLES[look.buttonStyle],
        })));
    }
    // Link buttons on their own row, five at most per Discord's limit.
    if (panel.links.length) {
        container.addActionRowComponents(new ActionRowBuilder().addComponents(panel.links.slice(0, 5).map((l) => {
            const b = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(l.label).setURL(l.url);
            if (l.emoji)
                b.setEmoji(l.emoji);
            return b;
        })));
    }
    if (look.footer)
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${look.footer}`));
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
}
/**
 * The private "pick a topic" card behind a panel's Open button: a warning line naming the person, and
 * the panel's topics as a dropdown. Choosing one opens the ticket exactly as the panel's own dropdown does.
 */
function topicPrompt(panel, userId) {
    const look = ticketLook(panel);
    const container = new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${emoji('warn2_amber')} <@${userId}>: Please select a topic for your ticket`))
        .addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(cid.build(NS, 'open', String(panel.id)))
        .setPlaceholder(look.placeholder === 'Select an option to get help' ? 'Select a topic for your ticket…' : look.placeholder)
        .addOptions(panel.options.slice(0, 25).map((o) => ({
        value: o.value,
        label: o.label,
        description: o.description?.slice(0, 100),
        emoji: o.emoji ?? emoji('chevron'),
    })))));
    return { components: [container], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
}
async function pickTopic(interaction, args) {
    const [panel] = await db.select().from(schema.ticketPanels)
        .where(eq(schema.ticketPanels.id, Number(args[0]))).limit(1);
    if (!panel)
        return interaction.reply({ content: 'That panel no longer exists.', flags: MessageFlags.Ephemeral });
    // Only one topic left (someone removed the rest): open it straight away.
    if (panel.options.length <= 1)
        return openTicket(interaction, [String(panel.id), panel.options[0]?.value ?? 'support']);
    return interaction.reply(topicPrompt(panel, interaction.user.id));
}
const controls = (claimed) => buttonRow(button({ id: cid.build(NS, 'claim'), label: claimed ? 'Claimed' : 'Claim', emoji: emoji('claim_ticket'), disabled: claimed }), button({ id: cid.build(NS, 'transcript'), label: 'Transcript', emoji: emoji('transcript') }), button({ id: cid.build(NS, 'close'), label: 'Close', emoji: emoji('close'), style: ButtonStyle.Danger }));
/* -------------------------------------------------------------- handlers */
export function registerTickets(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, ...args]) {
            switch (action) {
                case 'open': return openTicket(interaction, args);
                case 'pick': return pickTopic(interaction, args);
                case 'claim': return claimTicket(interaction);
                case 'transcript': return sendTranscript(interaction);
                case 'close': return closeTicket(interaction);
            }
        },
    });
}
async function openTicket(interaction, args) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const panelId = Number(args[0]);
    const topicValue = interaction.isStringSelectMenu() ? interaction.values[0] : args[1];
    const [panel] = await db.select().from(schema.ticketPanels)
        .where(eq(schema.ticketPanels.id, panelId)).limit(1);
    // A panel belongs to one server. Embeds can carry a ticket button now (embed builder), so check the button was
    // pressed in that panel's own server and never open a channel from another server's panel.
    if (!panel || panel.guildId !== interaction.guildId) {
        await interaction.editReply('That ticket panel no longer exists.');
        return;
    }
    const guild = interaction.guild;
    // One open ticket per person per panel, unless configured otherwise.
    const open = await db.select().from(schema.tickets).where(and(eq(schema.tickets.guildId, guild.id), eq(schema.tickets.ownerId, interaction.user.id), eq(schema.tickets.status, 'open')));
    if (open.length >= panel.perUserLimit) {
        await interaction.editReply(`You already have ${open.length === 1 ? 'a ticket' : `${open.length} tickets`} open: ` +
            open.map((t) => `<#${t.channelId}>`).join(', '));
        return;
    }
    const topic = panel.options.find((o) => o.value === topicValue);
    const supportRoles = topic?.supportRoleIds?.length ? topic.supportRoleIds : panel.supportRoleIds;
    const [{ next }] = await db.select({
        next: sql `coalesce(max(${schema.tickets.number}), 0) + 1`,
    }).from(schema.tickets).where(eq(schema.tickets.guildId, guild.id));
    const name = panel.channelNameTemplate
        .replace('{number}', String(next).padStart(4, '0'))
        .replace('{user}', interaction.user.username)
        .replace('{topic}', topic?.label ?? 'ticket')
        .toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 100);
    const channel = await guild.channels.create({
        name,
        type: ChannelType.GuildText,
        parent: topic?.categoryId ?? panel.categoryId ?? null,
        permissionOverwrites: [
            { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
            {
                id: interaction.user.id,
                allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles],
            },
            { id: guild.members.me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels] },
            ...supportRoles.map((id) => ({
                id,
                allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory],
            })),
        ],
    }).catch(() => null);
    if (!channel) {
        await interaction.editReply('Could not create the channel. Rival may be missing Manage Channels.');
        return;
    }
    await db.insert(schema.tickets).values({
        guildId: guild.id,
        panelId: panel.id,
        channelId: channel.id,
        number: next,
        ownerId: interaction.user.id,
        topic: topic?.label ?? null,
    });
    await channel.send({
        content: `${interaction.user}${supportRoles.length ? ` ${supportRoles.map((r) => `<@&${r}>`).join(' ')}` : ''}`,
        embeds: [buildEmbed({}, {
                title: ticketLook(panel).welcomeTitle
                    .replace('{number}', String(next).padStart(4, '0'))
                    .replace('{topic}', topic?.label ?? 'Support')
                    .replace('{user}', interaction.user.username).slice(0, 256),
                ...(ticketLook(panel).welcomeColor ? { color: Number.parseInt(ticketLook(panel).welcomeColor, 16) } : {}),
                description: topic?.greeting ?? 'Someone will be with you shortly. Explain what you need in the meantime.',
                fields: [
                    { name: 'Opened by', value: `${interaction.user}`, inline: true },
                    ...(topic ? [{ name: 'Topic', value: topic.label, inline: true }] : []),
                ],
            })],
        components: [controls(false)],
    });
    await interaction.editReply(`Opened ${channel}.`);
    logger.info({ guildId: guild.id, number: next }, 'ticket opened');
}
async function currentTicket(interaction) {
    const [ticket] = await db.select().from(schema.tickets)
        .where(eq(schema.tickets.channelId, interaction.channelId)).limit(1);
    return ticket ?? null;
}
async function claimTicket(interaction) {
    if (interaction.isModalSubmit())
        return;
    const ticket = await currentTicket(interaction);
    if (!ticket) {
        await interaction.reply({ content: 'This is not a ticket channel.', flags: MessageFlags.Ephemeral });
        return;
    }
    if (ticket.claimedBy) {
        await interaction.reply({ content: `<@${ticket.claimedBy}> already claimed this.`, flags: MessageFlags.Ephemeral });
        return;
    }
    await db.update(schema.tickets)
        .set({ claimedBy: interaction.user.id, status: 'claimed' })
        .where(eq(schema.tickets.id, ticket.id));
    await interaction.update({ components: [controls(true)] });
    await interaction.followUp({
        embeds: [buildEmbed({}, { tone: 'success', description: `${interaction.user} is handling this ticket.` })],
    });
}
/** Renders the channel to an HTML file that survives the channel's deletion. */
async function buildTranscript(channel) {
    const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    const ordered = [...(messages?.values() ?? [])].reverse();
    const rows = ordered.map((m) => {
        const when = m.createdAt.toISOString().replace('T', ' ').slice(0, 19);
        const body = escapeHtml(m.content || '');
        const files = m.attachments.map((a) => `<a href="${a.url}">${escapeHtml(a.name)}</a>`).join(' ');
        return `<div class="m"><span class="t">${when}</span>` +
            `<span class="a">${escapeHtml(m.author.tag)}</span>` +
            `<div class="c">${body}${files ? `<div class="f">${files}</div>` : ''}</div></div>`;
    }).join('\n');
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>${escapeHtml(channel.name)}</title><style>
body{background:#0B0B0C;color:#E6E7EA;font-family:system-ui,sans-serif;padding:24px;line-height:1.5}
h1{font-size:20px;border-bottom:1px solid #26272B;padding-bottom:12px}
.m{padding:8px 0;border-bottom:1px solid rgba(255,255,255,.06)}
.t{color:#7C7F87;font-size:12px;margin-right:10px;font-family:monospace}
.a{color:#FFFFFF;font-weight:600}
.c{margin-top:2px;white-space:pre-wrap;word-break:break-word}
.f a{color:#B5BAC1;font-size:13px}
</style></head><body><h1>#${escapeHtml(channel.name)} — ${ordered.length} messages</h1>${rows}</body></html>`;
    return new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: `${channel.name}.html` });
}
const escapeHtml = (value) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function sendTranscript(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const file = await buildTranscript(interaction.channel);
    await interaction.editReply({ content: 'Transcript of the conversation so far.', files: [file] });
}
async function closeTicket(interaction) {
    await interaction.deferReply();
    const ticket = await currentTicket(interaction);
    if (!ticket) {
        await interaction.editReply('This is not a ticket channel.');
        return;
    }
    const channel = interaction.channel;
    const file = await buildTranscript(channel);
    const [panel] = ticket.panelId
        ? await db.select().from(schema.ticketPanels).where(eq(schema.ticketPanels.id, ticket.panelId)).limit(1)
        : [];
    // Log before deleting, or the transcript dies with the channel.
    if (panel?.transcriptChannelId) {
        const log = interaction.guild.channels.cache.get(panel.transcriptChannelId);
        await log?.send({
            embeds: [buildEmbed({}, {
                    title: `Ticket #${String(ticket.number).padStart(4, '0')} closed`,
                    fields: [
                        { name: 'Opened by', value: `<@${ticket.ownerId}>`, inline: true },
                        { name: 'Closed by', value: `${interaction.user}`, inline: true },
                        { name: 'Open for', value: ts(ticket.openedAt), inline: true },
                        ...(ticket.topic ? [{ name: 'Topic', value: ticket.topic }] : []),
                    ],
                })],
            files: [file],
        }).catch(() => undefined);
    }
    await db.update(schema.tickets).set({
        status: 'closed', closedAt: new Date(), closedBy: interaction.user.id,
    }).where(eq(schema.tickets.id, ticket.id));
    await interaction.editReply('Closing in 5 seconds. The transcript has been saved.');
    setTimeout(() => void channel.delete('Ticket closed').catch(() => undefined), 5000).unref();
}
/* -------------------------------------------------------------- commands */
export const ticket = defineCommand({
    name: 'ticket',
    aliases: ['tickets'],
    module: 'Tickets',
    description: 'Ticket panels and the channels they open',
    botPermissions: [PermissionFlagsBits.ManageChannels],
    subcommands: {
        setup: {
            name: 'setup', aliases: ['panel', 'tsetup'], module: 'Tickets',
            description: 'Post a ticket panel in this channel',
            usage: 'ticket setup [title]',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const category = await ctx.guild.channels.create({
                    name: 'tickets', type: ChannelType.GuildCategory,
                    permissionOverwrites: [{ id: ctx.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] }],
                });
                const [panel] = await db.insert(schema.ticketPanels).values({
                    guildId: ctx.guild.id,
                    channelId: ctx.channel.id,
                    title: ctx.rest() || 'Support',
                    categoryId: category.id,
                    options: [{ value: 'support', label: 'Support', description: 'General help' }],
                }).returning();
                const message = await ctx.channel.send(panelMessage(panel));
                await db.update(schema.ticketPanels).set({ messageId: message.id })
                    .where(eq(schema.ticketPanels.id, panel.id));
                return ctx.ok(`Panel posted. Tickets open under **${category.name}**.\n` +
                    `Add more topics with \`${ctx.guildConfig.prefix}ticket topic add <label>\`, ` +
                    `and set who answers them with \`${ctx.guildConfig.prefix}ticket support @role\`.`);
            },
        },
        topic: {
            name: 'topic', module: 'Tickets',
            description: 'Manage the topics on the dropdown',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            subcommands: {
                add: {
                    name: 'add', module: 'Tickets',
                    description: 'Add a topic to the panel',
                    usage: 'ticket topic add <label>',
                    examples: ['ticket topic add Report a user'],
                    execute: async (ctx) => {
                        const label = ctx.rest();
                        if (!label)
                            throw new UsageError('Give the topic a label.');
                        const panel = await latestPanel(ctx);
                        const options = [...panel.options, {
                                value: label.toLowerCase().replace(/\W+/g, '-').slice(0, 32),
                                label: label.slice(0, 80),
                            }];
                        if (options.length > 25)
                            throw new UsageError('Twenty five topics is the limit.');
                        await db.update(schema.ticketPanels).set({ options })
                            .where(eq(schema.ticketPanels.id, panel.id));
                        await repost(ctx, { ...panel, options });
                        return ctx.ok(`Added **${label}**.`);
                    },
                },
                remove: {
                    name: 'remove', module: 'Tickets',
                    description: 'Remove a topic',
                    usage: 'ticket topic remove <label>',
                    execute: async (ctx) => {
                        const label = ctx.rest().toLowerCase();
                        const panel = await latestPanel(ctx);
                        const options = panel.options.filter((o) => o.label.toLowerCase() !== label);
                        if (options.length === panel.options.length)
                            throw new NotFoundError('No topic with that label.');
                        await db.update(schema.ticketPanels).set({ options })
                            .where(eq(schema.ticketPanels.id, panel.id));
                        await repost(ctx, { ...panel, options });
                        return ctx.ok('Topic removed.');
                    },
                },
            },
        },
        picker: {
            name: 'picker', aliases: ['topicpicker'], module: 'Tickets',
            description: 'Choose how people pick a topic: an Open button that asks privately, or a dropdown on the panel',
            usage: 'ticket picker <button|menu>',
            examples: ['ticket picker button', 'ticket picker menu'],
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const want = String(ctx.args[0] ?? '').toLowerCase();
                const mode = ['button', 'open'].includes(want) ? 'button' : ['menu', 'dropdown', 'select'].includes(want) ? 'menu' : null;
                if (!mode)
                    throw new UsageError('Say `button` or `menu`.', 'Button: one Open button that asks for the topic privately. Menu: the topic dropdown right on the panel.');
                const panel = await latestPanel(ctx);
                const appearance = { ...(panel.appearance ?? {}), topicPicker: mode };
                await db.update(schema.ticketPanels).set({ appearance })
                    .where(eq(schema.ticketPanels.id, panel.id));
                await repost(ctx, { ...panel, appearance });
                return ctx.ok(mode === 'button' ? 'The panel shows an **Open** button; the topic is picked privately after.' : 'The panel shows the topic dropdown.');
            },
        },
        title: {
            name: 'title', module: 'Tickets',
            description: 'Set the panel heading',
            usage: 'ticket title <text>',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const title = ctx.rest();
                if (!title)
                    throw new UsageError('Give the heading text.');
                const panel = await latestPanel(ctx);
                await db.update(schema.ticketPanels).set({ title: title.slice(0, 100) })
                    .where(eq(schema.ticketPanels.id, panel.id));
                await repost(ctx, { ...panel, title });
                return ctx.ok('Heading updated.');
            },
        },
        description: {
            name: 'description', aliases: ['desc', 'text'], module: 'Tickets',
            description: 'Set the panel body text',
            usage: 'ticket description <text>',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const description = ctx.rest();
                if (!description)
                    throw new UsageError('Give the body text.');
                const panel = await latestPanel(ctx);
                await db.update(schema.ticketPanels).set({ description: description.slice(0, 2000) })
                    .where(eq(schema.ticketPanels.id, panel.id));
                await repost(ctx, { ...panel, description });
                return ctx.ok('Body text updated.');
            },
        },
        color: {
            name: 'color', aliases: ['colour'], module: 'Tickets',
            description: 'Set the panel accent colour',
            usage: 'ticket color <hex>',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const hex = (ctx.args[0] ?? '').replace('#', '');
                if (!/^[0-9a-f]{6}$/i.test(hex))
                    throw new UsageError('Give a hex colour like `#272727`.');
                const panel = await latestPanel(ctx);
                await db.update(schema.ticketPanels).set({ color: hex.toUpperCase() })
                    .where(eq(schema.ticketPanels.id, panel.id));
                await repost(ctx, { ...panel, color: hex.toUpperCase() });
                return ctx.ok(`Accent set to \`#${hex.toUpperCase()}\`.`);
            },
        },
        link: {
            name: 'link', aliases: ['button'], module: 'Tickets',
            description: 'Add a link button under the panel',
            usage: 'ticket link <label> <url>',
            examples: ['ticket link Support https://discord.gg/bounty'],
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const url = ctx.args.find((a) => /^https?:\/\//.test(a));
                const label = ctx.args.filter((a) => a !== url).join(' ').trim();
                if (!url || !label)
                    throw new UsageError('Give a label then a link.', 'Like `ticket link Support https://discord.gg/bounty`.');
                const panel = await latestPanel(ctx);
                if (panel.links.length >= 5)
                    throw new UsageError('Five link buttons is the limit.');
                const links = [...panel.links, { label: label.slice(0, 40), url }];
                await db.update(schema.ticketPanels).set({ links })
                    .where(eq(schema.ticketPanels.id, panel.id));
                await repost(ctx, { ...panel, links });
                return ctx.ok(`Added **${label}**.`);
            },
            subcommands: {
                remove: {
                    name: 'remove', module: 'Tickets',
                    description: 'Remove a link button',
                    usage: 'ticket link remove <label>',
                    execute: async (ctx) => {
                        const label = ctx.rest().toLowerCase();
                        const panel = await latestPanel(ctx);
                        const links = panel.links.filter((l) => l.label.toLowerCase() !== label);
                        if (links.length === panel.links.length)
                            throw new NotFoundError('No link button with that label.');
                        await db.update(schema.ticketPanels).set({ links })
                            .where(eq(schema.ticketPanels.id, panel.id));
                        await repost(ctx, { ...panel, links });
                        return ctx.ok('Link removed.');
                    },
                },
            },
        },
        support: {
            name: 'support', aliases: ['role'], module: 'Tickets',
            description: 'Set which role answers tickets',
            usage: 'ticket support <role>',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const role = await ctx.resolveRole(0);
                const panel = await latestPanel(ctx);
                const supportRoleIds = [...new Set([...panel.supportRoleIds, role.id])];
                await db.update(schema.ticketPanels).set({ supportRoleIds })
                    .where(eq(schema.ticketPanels.id, panel.id));
                return ctx.ok(`${role} can now see and answer tickets.`);
            },
        },
        transcripts: {
            name: 'transcripts', aliases: ['logs'], module: 'Tickets',
            description: 'Where closed ticket transcripts are filed',
            usage: 'ticket transcripts <#channel>',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const id = ctx.args[0]?.match(/\d{17,20}/)?.[0];
                if (!id)
                    throw new UsageError('Mention the channel.');
                const panel = await latestPanel(ctx);
                await db.update(schema.ticketPanels).set({ transcriptChannelId: id })
                    .where(eq(schema.ticketPanels.id, panel.id));
                return ctx.ok(`Transcripts go to <#${id}>.`);
            },
        },
        add: {
            name: 'add', aliases: ['tadd'], module: 'Tickets',
            description: 'Let someone into this ticket',
            usage: 'ticket add <user>',
            execute: async (ctx) => {
                const member = await ctx.resolveMember(0);
                const ticket = await requireTicket(ctx);
                await requireTicketStaff(ctx, ticket);
                await ctx.channel.permissionOverwrites.edit(member.id, {
                    ViewChannel: true, SendMessages: true, ReadMessageHistory: true,
                });
                return ctx.ok(`${member} can see this ticket.`);
            },
        },
        remove: {
            name: 'remove', aliases: ['tremove'], module: 'Tickets',
            description: 'Remove someone from this ticket',
            usage: 'ticket remove <user>',
            execute: async (ctx) => {
                const member = await ctx.resolveMember(0);
                const ticket = await requireTicket(ctx);
                await requireTicketStaff(ctx, ticket);
                await ctx.channel.permissionOverwrites.delete(member.id);
                return ctx.ok(`${member} was removed.`);
            },
        },
        rename: {
            name: 'rename', module: 'Tickets',
            description: 'Rename this ticket channel',
            usage: 'ticket rename <name>',
            execute: async (ctx) => {
                const ticket = await requireTicket(ctx);
                await requireTicketStaff(ctx, ticket);
                const name = ctx.rest();
                if (!name)
                    throw new UsageError('Give the new name.');
                await ctx.channel.setName(name.slice(0, 100));
                return ctx.ok('Renamed.');
            },
        },
        close: {
            name: 'close', aliases: ['tclose'], module: 'Tickets',
            description: 'Close this ticket and save a transcript',
            usage: 'ticket close [reason]',
            execute: async (ctx) => {
                // In a ModMail channel, `ticket close` closes the ModMail conversation (the member is told, and gets the transcript).
                const mail = await import('../modmail.js');
                const thread = await mail.threadByChannel(ctx.channel.id);
                if (thread) {
                    if (!mail.isStaff(ctx.member, await mail.configOf(ctx.guild.id), ctx.guildConfig))
                        throw new PermissionError('Only ModMail staff can close this.');
                    await ctx.ok('Closing…');
                    return mail.closeThread(ctx.client, thread, { by: ctx.author.id, reason: ctx.rest() || null });
                }
                const ticket = await requireTicket(ctx);
                const file = await buildTranscript(ctx.channel);
                await db.update(schema.tickets).set({
                    status: 'closed', closedAt: new Date(), closedBy: ctx.author.id,
                    closeReason: ctx.rest() || null,
                }).where(eq(schema.tickets.id, ticket.id));
                const [panel] = ticket.panelId
                    ? await db.select().from(schema.ticketPanels)
                        .where(eq(schema.ticketPanels.id, ticket.panelId)).limit(1)
                    : [];
                if (panel?.transcriptChannelId) {
                    const log = ctx.guild.channels.cache.get(panel.transcriptChannelId);
                    await log?.send({ files: [file] }).catch(() => undefined);
                }
                await ctx.ok('Closing in 5 seconds.');
                setTimeout(() => void ctx.channel.delete('Ticket closed').catch(() => undefined), 5000).unref();
                return undefined;
            },
        },
        transcript: {
            name: 'transcript', aliases: ['ttranscript'], module: 'Tickets',
            description: 'Export this conversation without closing',
            execute: async (ctx) => {
                await requireTicket(ctx);
                const file = await buildTranscript(ctx.channel);
                return ctx.send({ files: [file] });
            },
        },
        list: {
            name: 'list', module: 'Tickets',
            description: 'Every open ticket',
            userPermissions: [PermissionFlagsBits.ManageMessages],
            execute: async (ctx) => {
                const rows = await db.select().from(schema.tickets).where(and(eq(schema.tickets.guildId, ctx.guild.id), eq(schema.tickets.status, 'open'))).orderBy(desc(schema.tickets.openedAt)).limit(20);
                if (!rows.length)
                    return ctx.ok('No open tickets.');
                return ctx.send({
                    title: `Open tickets`,
                    description: rows.map((t) => `**#${String(t.number).padStart(4, '0')}** <#${t.channelId}> · <@${t.ownerId}> · ${ts(t.openedAt)}`)
                        .join('\n'),
                });
            },
        },
    },
});
async function latestPanel(ctx) {
    const [panel] = await db.select().from(schema.ticketPanels)
        .where(eq(schema.ticketPanels.guildId, ctx.guild.id))
        .orderBy(desc(schema.ticketPanels.id)).limit(1);
    if (!panel)
        throw new UsageError(`No panel yet. Run \`${ctx.guildConfig.prefix}ticket setup\`.`);
    return panel;
}
/**
 * Only the person who opened the ticket, the server's support roles, or
 * anyone with Manage Messages may change who can see it. Without this any
 * member of a ticket could pull in anyone they liked.
 */
async function requireTicketStaff(ctx, ticket) {
    if (ticket.ownerId === ctx.author.id)
        return;
    if (ctx.member.permissions.has(PermissionFlagsBits.ManageMessages))
        return;
    const fake = fakePermsOf(ctx.member, ctx.guildConfig);
    if (fake.has('ManageMessages') || fake.has('Administrator'))
        return;
    const [panel] = ticket.panelId
        ? await db.select().from(schema.ticketPanels)
            .where(eq(schema.ticketPanels.id, ticket.panelId)).limit(1)
        : [];
    if (panel?.supportRoleIds.some((id) => ctx.member.roles.cache.has(id)))
        return;
    throw new PermissionError('Only the person who opened this ticket or the support team can do that.');
}
async function requireTicket(ctx) {
    const [ticket] = await db.select().from(schema.tickets)
        .where(eq(schema.tickets.channelId, ctx.channel.id)).limit(1);
    if (!ticket)
        throw new UsageError('This is not a ticket channel.');
    return ticket;
}
async function repost(ctx, panel) {
    if (!panel.messageId)
        return;
    const channel = ctx.guild.channels.cache.get(panel.channelId);
    const message = await channel?.messages.fetch(panel.messageId).catch(() => null);
    await message?.edit(panelMessage(panel)).catch(() => undefined);
}
//# sourceMappingURL=ticket.js.map