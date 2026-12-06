/**
 * Embed builder.
 *
 * `,embed create` posts two messages: a preview of the embed exactly as it
 * will be sent, and an editor card under it in the house style. Each row of
 * the card opens a modal for one part, and the preview updates in place. Send
 * it here or to any channel, or keep it with Save and `load` it later.
 *
 * The editor keeps no state of its own. Everything lives on the preview
 * message, and every control carries the preview's id and the id of whoever
 * opened it, so a stranger scrolling past cannot edit or post someone's draft.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, ContainerBuilder, EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle, } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { BotPermissionError, PermissionError, UsageError } from '../../../core/errors.js';
import { card, PALETTE, statBlock, ts } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { db, schema } from '../../../db/index.js';
import { premiumOf, premiumOnlyReply } from '../../../core/premiumgate.js';
const NS = 'eb';
const STARTER = () => new EmbedBuilder()
    .setColor(PALETTE.invisible)
    .setTitle('Your embed')
    .setDescription('Write anything here: **bold**, *italics*, [links](https://discord.com) and lists all work.\n\n' +
    'Change each part with the editor below. Nothing is posted until you press **Send**.');
/* ------------------------------------------------------------- state */
/**
 * Buttons, read back off a message: link buttons as `{ label, url }`, and ticket buttons (hesis, 2026-12-03: "add
 * ticket button to embed creations to make an embed create into a ticket of your choice") as
 * `{ label, ticket: panel id, topic? }`. A ticket button carries the same id as a ticket panel's own Open button,
 * so pressing it opens a ticket from that panel (tickets/commands/ticket.js openTicket).
 */
const TICKET_ID = /^bounty:tkt:open:(\d+)(?::([\w-]{1,40}))?$/;
function existingLinks(message) {
    const found = [];
    for (const row of message.components ?? []) {
        for (const c of row.components ?? []) {
            if (c.style === ButtonStyle.Link && c.url && c.label)
                found.push({ label: c.label, url: c.url });
            const t = c.customId ? TICKET_ID.exec(c.customId) : null;
            if (t && c.label)
                found.push({ label: c.label, ticket: Number(t[1]), ...(t[2] ? { topic: t[2] } : {}) });
        }
    }
    return found;
}
const buttonOf = (l) => (l.ticket
    ? new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel(l.label).setCustomId(cid.build('tkt', 'open', String(l.ticket), ...(l.topic ? [l.topic] : [])))
    : new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(l.label).setURL(l.url));
/** Everything the editor knows, taken from the preview message. */
function readPreview(message) {
    return {
        content: message.content ?? '',
        embed: EmbedBuilder.from(message.embeds[0] ?? STARTER().toJSON()),
        links: existingLinks(message),
    };
}
const linkRows = (links) => (links.length
    ? [new ActionRowBuilder().addComponents(links.slice(0, 5).map(buttonOf))]
    : []);
/** The preview never pings anyone, whatever the message text says. */
const previewBody = (state) => ({
    content: state.content || null,
    embeds: [state.embed],
    components: linkRows(state.links),
    allowedMentions: { parse: [] },
    // The preview is the real embed, so it must stay one.
    legacyEmbeds: true,
});
/**
 * The finished message. Role and @everyone pings in the message text only go
 * through for someone allowed to make them in that channel.
 */
function finalBody(state, member, channel) {
    const embed = EmbedBuilder.from(state.embed.toJSON());
    // "Show the time" means the time it was posted, not when it was drafted.
    if (embed.data.timestamp)
        embed.setTimestamp();
    const everyone = member?.permissionsIn(channel).has(PermissionFlagsBits.MentionEveryone);
    return {
        content: state.content || undefined,
        embeds: [embed],
        components: linkRows(state.links),
        allowedMentions: { parse: everyone ? ['users', 'roles', 'everyone'] : ['users'] },
        legacyEmbeds: true,
    };
}
/* ------------------------------------------------------------ editor */
const clip = (value, max = 70) => {
    const flat = String(value).replace(/\s+/g, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const hex = (n) => `#${n.toString(16).padStart(6, '0').toUpperCase()}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** The rows of the editor card, in order. `button` overrides "Edit". */
const PARTS = [
    { key: 'content', icon: 'bullhorn', label: 'Message text', summary: (s) => s.content },
    { key: 'title', icon: 'tag', label: 'Title', summary: (s) => s.embed.data.title },
    { key: 'desc', icon: 'book', label: 'Description', summary: (s) => s.embed.data.description },
    {
        key: 'color', icon: 'palette', label: 'Colour',
        summary: (s) => {
            const c = s.embed.data.color;
            return c == null || c === PALETTE.invisible ? 'Clear, no stripe' : hex(c);
        },
    },
    { key: 'author', icon: 'user', label: 'Author', summary: (s) => s.embed.data.author?.name },
    {
        key: 'images', icon: 'image', label: 'Images',
        summary: (s) => [s.embed.data.image?.url && 'Image', s.embed.data.thumbnail?.url && 'Thumbnail'].filter(Boolean).join(' + '),
    },
    {
        key: 'footer', icon: 'clock', label: 'Footer',
        summary: (s) => [s.embed.data.footer?.text, s.embed.data.timestamp && 'shows the time'].filter(Boolean).join(' · '),
    },
    {
        key: 'field', icon: 'list', label: 'Fields', button: 'Add',
        summary: (s) => {
            const fields = s.embed.data.fields ?? [];
            return fields.length ? `${fields.length}/25 · ${fields.map((f) => f.name).join(', ')}` : '';
        },
    },
    {
        key: 'link', icon: 'link2', label: 'Buttons (link or ticket)', button: 'Add',
        summary: (s) => (s.links.length ? `${s.links.length}/5 · ${s.links.map((l) => l.label).join(', ')}` : ''),
    },
];
const text = (value) => new TextDisplayBuilder().setContent(value);
const line = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const control = (id, label, icon, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji(icon)).setStyle(style);
/** A summary without markdown, so cutting it short never leaves half a link or a stray **. */
const plainText = (v) => String(v).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~|>#]/g, '').replace(/\s+/g, ' ').trim();
/** A custom emoji as a select option wants it. */
function optionEmoji(name) {
    const e = emoji(name);
    const m = /^<(a?):(\w+):(\d+)>$/.exec(e);
    return m ? { id: m[3], name: m[2], animated: Boolean(m[1]) } : { name: e };
}
/**
 * The editor card, kept short (hesis, 2026-11-22: the old one listed every part on its own row and filled
 * the screen). What is set is one line each, what is not set is one line together, every part is edited
 * from one menu, and the actions sit in one row.
 */
function panel(state, previewId, ownerId) {
    const id = (action) => cid.build(NS, action, previewId, ownerId);
    const set = PARTS.map((part) => [part, part.summary(state)]).filter(([, v]) => v);
    const unset = PARTS.filter((part) => !part.summary(state)).map((part) => part.label.toLowerCase());
    const container = new ContainerBuilder();
    container.addTextDisplayComponents(text([
        `### ${emoji('sparkle2')}  Embed builder`,
        ...set.map(([part, v]) => `${emoji(part.icon)} **${part.label}** ${clip(plainText(v), 60)}`),
        unset.length ? `-# Not set: ${unset.join(', ')}. Nothing is posted until you send it.` : '-# Nothing is posted until you send it.',
    ].join('\n')));
    const menu = new StringSelectMenuBuilder().setCustomId(id('pick')).setPlaceholder('Edit a part…').addOptions(
        ...PARTS.map((part) => {
            const v = part.summary(state);
            return { label: `${part.button === 'Add' ? 'Add to' : 'Edit'} ${part.label.toLowerCase()}`, value: `e-${part.key}`, description: v ? clip(v, 95) : 'Not set', emoji: optionEmoji(part.icon) };
        }),
        { label: 'JSON and Premium tools', value: 'json', description: 'Copy the JSON, import JSON, send as someone else, AI write', emoji: optionEmoji('keyboard') },
    );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(menu));
    const removable = (state.embed.data.fields?.length ?? 0) + state.links.length;
    container.addActionRowComponents(new ActionRowBuilder().addComponents(control(id('send'), 'Send', 'arrow', ButtonStyle.Success), control(id('to'), 'Send to…', 'globe'), control(id('save'), 'Save', 'inbox'), control(id('rm'), 'Remove…', 'reject').setDisabled(!removable), control(id('discard'), 'Discard', 'close', ButtonStyle.Danger)));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
/* ------------------------------------------------------------ modals */
const MODALS = {
    content: () => ['Message text', [
            { id: 'content', label: 'Text above the embed', long: true, max: 2000, placeholder: 'Put @role pings here. Leave empty for none.', value: (s) => s.content },
        ]],
    title: () => ['Title', [
            { id: 'title', label: 'Title', max: 256, value: (s) => s.embed.data.title },
            { id: 'url', label: 'Makes the title a link (optional)', placeholder: 'https://…', value: (s) => s.embed.data.url },
        ]],
    desc: () => ['Description', [
            { id: 'desc', label: 'Description', long: true, max: 4000, value: (s) => s.embed.data.description },
        ]],
    color: () => ['Colour', [
            { id: 'color', label: 'Hex colour, or "clear" for no stripe', max: 16, placeholder: '#B5BAC1', value: (s) => (s.embed.data.color == null || s.embed.data.color === PALETTE.invisible ? 'clear' : hex(s.embed.data.color)) },
        ]],
    author: () => ['Author', [
            { id: 'name', label: 'Name', max: 256, value: (s) => s.embed.data.author?.name },
            { id: 'icon', label: 'Icon image link (optional)', placeholder: 'https://…', value: (s) => s.embed.data.author?.icon_url },
            { id: 'url', label: 'Makes the name a link (optional)', placeholder: 'https://…', value: (s) => s.embed.data.author?.url },
        ]],
    images: () => ['Images', [
            { id: 'image', label: 'Large image, under the text', placeholder: 'https://…', value: (s) => s.embed.data.image?.url },
            { id: 'thumb', label: 'Small thumbnail, top right', placeholder: 'https://…', value: (s) => s.embed.data.thumbnail?.url },
        ]],
    footer: () => ['Footer', [
            { id: 'text', label: 'Footer text', max: 2048, value: (s) => s.embed.data.footer?.text },
            { id: 'icon', label: 'Footer icon link (optional)', placeholder: 'https://…', value: (s) => s.embed.data.footer?.icon_url },
            { id: 'time', label: 'Show the time it was sent? yes / no', max: 3, value: (s) => (s.embed.data.timestamp ? 'yes' : 'no') },
        ]],
    field: () => ['Add a field', [
            { id: 'name', label: 'Field name', max: 256, required: true },
            { id: 'value', label: 'Field value', long: true, max: 1024, required: true },
            { id: 'inline', label: 'Side by side with the next one? yes / no', max: 3, value: () => 'no' },
        ]],
    link: () => ['Add a button', [
            { id: 'label', label: 'Button text', max: 80, required: true },
            { id: 'url', label: 'A link, or "ticket" to open a ticket', placeholder: 'https://…  or  ticket  or  ticket Orders', required: true, max: 200 },
        ]],
    save: () => ['Save this embed', [
            { id: 'name', label: 'A name to load it by later', max: 32, required: true, placeholder: 'rules' },
        ]],
};
function buildModal(key, state, previewId, ownerId) {
    const [title, inputs] = MODALS[key]();
    return new ModalBuilder()
        .setCustomId(cid.build(NS, `m-${key}`, previewId, ownerId))
        .setTitle(title)
        .addComponents(...inputs.map((f) => {
        const input = new TextInputBuilder().setCustomId(f.id).setLabel(f.label)
            .setStyle(f.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
            .setRequired(Boolean(f.required)).setMaxLength(f.max ?? 512);
        if (f.placeholder)
            input.setPlaceholder(f.placeholder);
        const value = f.value?.(state);
        if (value)
            input.setValue(String(value).slice(0, f.max ?? 512));
        return new ActionRowBuilder().addComponents(input);
    }));
}
const URL_RE = /^https?:\/\/\S+$/i;
/** An optional link: empty clears it, anything else must be http(s). */
function link(value, what) {
    if (!value)
        return null;
    if (!URL_RE.test(value))
        throw new UsageError(`The ${what} has to be a full link starting with https://.`);
    return value;
}
const yes = (value) => /^(y|yes|true|on|1)$/i.test(value);
/** Applies one modal's values to the state. */
function applyPart(state, key, get) {
    const e = state.embed;
    switch (key) {
        case 'content':
            state.content = get('content');
            break;
        case 'title':
            e.setTitle(get('title') || null);
            e.setURL(link(get('url'), 'title link'));
            break;
        case 'desc':
            e.setDescription(get('desc') || null);
            break;
        case 'color': {
            const raw = get('color').toLowerCase();
            if (!raw || ['clear', 'none', 'invisible', 'default'].includes(raw)) {
                e.setColor(PALETTE.invisible);
                break;
            }
            if (raw === 'random') {
                e.setColor(Math.floor(Math.random() * 0xffffff));
                break;
            }
            const digits = raw.replace('#', '');
            if (!/^[0-9a-f]{6}$/.test(digits))
                throw new UsageError('Give a hex colour like #B5BAC1, or "clear" for no stripe.');
            e.setColor(Number.parseInt(digits, 16));
            break;
        }
        case 'author':
            e.setAuthor(get('name') ? { name: get('name'), iconURL: link(get('icon'), 'author icon') ?? undefined, url: link(get('url'), 'author link') ?? undefined } : null);
            break;
        case 'images':
            e.setImage(link(get('image'), 'image'));
            e.setThumbnail(link(get('thumb'), 'thumbnail'));
            break;
        case 'footer':
            e.setFooter(get('text') ? { text: get('text'), iconURL: link(get('icon'), 'footer icon') ?? undefined } : null);
            e.setTimestamp(yes(get('time')) ? new Date() : null);
            break;
        case 'field':
            if ((e.data.fields?.length ?? 0) >= 25)
                throw new UsageError('Twenty-five fields is the most an embed can hold.');
            e.addFields({ name: get('name'), value: get('value'), inline: yes(get('inline')) });
            break;
        case 'link': {
            if (state.links.length >= 5)
                throw new UsageError('Five buttons is the limit.');
            const where = get('url');
            if (/^ticket\b/i.test(where)) {
                const panel = state.ticketPanel;
                if (!panel)
                    throw new UsageError('This server has no ticket panel yet.', 'Make one with `ticket setup`, then add the button again.');
                state.links.push({ label: get('label').slice(0, 80), ticket: panel.id, ...(panel.topic ? { topic: panel.topic } : {}) });
                break;
            }
            state.links.push({ label: get('label').slice(0, 80), url: link(where, 'button link') });
            break;
        }
    }
}
/* ----------------------------------------------------------- helpers */
/** Only the person who opened the editor, or staff, may use it. */
function assertMayEdit(interaction, ownerId) {
    if (interaction.user.id === ownerId)
        return;
    if (interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages))
        return;
    throw new PermissionError(`This editor belongs to <@${ownerId}>.`, 'Start your own with `embed create`.');
}
async function fetchPreview(interaction, previewId) {
    const preview = await interaction.channel?.messages.fetch(previewId).catch(() => null);
    if (!preview)
        throw new UsageError('The preview message is gone, so there is nothing left to edit.', 'Start again with `embed create`, or `embed load <name>` for a saved one.');
    return preview;
}
/** Edits the preview, turning Discord's refusal into something readable. */
async function writePreview(preview, state) {
    try {
        await preview.edit(previewBody(state));
    }
    catch {
        throw new UsageError('Discord would not accept that.', 'Check every link starts with https:// and points at an image where one is expected. An embed also has to stay under 6000 characters.');
    }
}
/** Can this person and bounty both post in `channel`? */
function assertCanPost(interaction, channel) {
    if (!interaction.inGuild())
        return;
    const send = channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
    if (!interaction.member?.permissionsIn(channel).has([PermissionFlagsBits.ViewChannel, send])) {
        throw new PermissionError(`You cannot send messages in ${channel}.`);
    }
    const missing = channel.permissionsFor(interaction.guild.members.me)
        ?.missing([PermissionFlagsBits.ViewChannel, send, PermissionFlagsBits.EmbedLinks]) ?? [];
    if (missing.length)
        throw new BotPermissionError(missing, `${channel}`);
}
const sentLine = (message, channel) => `${emoji('check2')} Sent to ${channel}. [Jump to it](${message.url})`;
/* ------------------------------------------------------ interactions */
export function registerEmbedBuilder(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, ...args]) {
            // Editors posted before the redesign carry no preview id.
            if (!args.length) {
                return interaction.reply({
                    content: `${emoji('info')} This editor is from an older version of rival. Start a new one with \`embed create\`, or \`embed load <name>\` for a saved one.`,
                    flags: MessageFlags.Ephemeral,
                });
            }
            if (interaction.isModalSubmit())
                return onModal(interaction, action.slice(2), args);
            if (action === 'rmp')
                return onRemovePick(interaction, args);
            if (action === 'top')
                return onSendPick(interaction, args);
            // The "Edit a part…" menu does what the part's own button used to.
            if (action === 'pick')
                return onButton(interaction, interaction.values?.[0] ?? '', args);
            return onButton(interaction, action, args);
        },
    });
}
async function onButton(interaction, action, [previewId, ownerId, editorId]) {
    assertMayEdit(interaction, ownerId);
    const preview = await fetchPreview(interaction, previewId);
    const state = readPreview(preview);
    if (action.startsWith('x-')) {
        const tool = PREMIUM_TOOLS[action.slice(2)];
        if (!tool)
            return undefined;
        if (!(await premiumOf(interaction.user.id, interaction.guildId)).any)
            return interaction.reply(premiumOnlyReply(tool.label));
        return interaction.showModal(premiumModal(action.slice(2), state, previewId, ownerId, editorId));
    }
    if (action.startsWith('e-'))
        return interaction.showModal(buildModal(action.slice(2), state, previewId, ownerId));
    switch (action) {
        case 'save':
            return interaction.showModal(buildModal('save', state, previewId, ownerId));
        case 'send': {
            assertCanPost(interaction, interaction.channel);
            const sent = await interaction.channel.send(finalBody(state, interaction.member, interaction.channel));
            return interaction.reply({ content: sentLine(sent, interaction.channel), flags: MessageFlags.Ephemeral });
        }
        case 'to':
            if (!interaction.inGuild())
                throw new UsageError('Sending to another channel only works in a server.');
            return interaction.reply({
                content: `${emoji('globe')} **Where should it go?**\n-# Pick a channel and it is sent straight away.`,
                components: [new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder()
                        .setCustomId(cid.build(NS, 'top', previewId, ownerId))
                        .setPlaceholder('Pick a channel')
                        .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setMaxValues(1))],
                flags: MessageFlags.Ephemeral,
            });
        case 'rm': {
            const fields = (state.embed.data.fields ?? []).slice(0, 20).map((f, i) => ({
                label: clip(f.name, 90) || `Field ${i + 1}`, value: `f:${i}`, description: clip(f.value, 90) || undefined, emoji: emoji('list'),
            }));
            const links = state.links.map((l, i) => ({
                label: clip(l.label, 90), value: `l:${i}`, description: l.ticket ? 'Opens a ticket' : clip(l.url, 90), emoji: emoji('link2'),
            }));
            const options = [...fields, ...links];
            if (!options.length)
                throw new UsageError('There are no fields or buttons to remove.');
            return interaction.reply({
                content: `${emoji('reject')} **Remove what?**\n-# Pick one or more.`,
                components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
                        .setCustomId(cid.build(NS, 'rmp', previewId, interaction.message.id, ownerId))
                        .setPlaceholder('Fields and buttons')
                        .setMinValues(1).setMaxValues(options.length)
                        .addOptions(options))],
                flags: MessageFlags.Ephemeral,
            });
        }
        case 'json': {
            const raw = JSON.stringify({ content: state.content || undefined, embeds: [state.embed.toJSON()], buttons: state.links.length ? state.links : undefined }, null, 2);
            // Premium tools ride along under the JSON (the editor card itself is at Discord's 40-component limit).
            const tools = new ActionRowBuilder().addComponents(Object.entries(PREMIUM_TOOLS).map(([key, t]) => new ButtonBuilder()
                .setCustomId(cid.build(NS, `x-${key}`, previewId, ownerId, interaction.message.id))
                .setLabel(`${t.label} ⭐`).setEmoji(emoji(t.icon)).setStyle(ButtonStyle.Secondary)));
            return interaction.reply({
                content: `\`\`\`json\n${raw.length > 1800 ? `${raw.slice(0, 1800)}\n…` : raw}\n\`\`\`\n-# ${emoji('crown')} Premium tools: paste JSON from Discohook or anywhere, send it under any name and avatar, or have AI write it.`,
                components: [tools],
                flags: MessageFlags.Ephemeral,
            });
        }
        case 'discard':
            await interaction.deferUpdate();
            await preview.delete().catch(() => undefined);
            await interaction.message.delete().catch(() => undefined);
            return;
    }
}
/* ------------------------------------------------- premium tools */
const PREMIUM_TOOLS = {
    imp: { label: 'Import JSON', icon: 'inbox' },
    wh: { label: 'Send as…', icon: 'user' },
    ai: { label: 'AI write', icon: 'sparkle2' },
};
function premiumModal(key, state, previewId, ownerId, editorId) {
    const m = new ModalBuilder().setCustomId(cid.build(NS, `m-x${key}`, previewId, ownerId, editorId ?? '0'));
    const input = (id, label, style, opts = {}) => {
        const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(Boolean(opts.required)).setMaxLength(opts.max ?? 512);
        if (opts.placeholder)
            t.setPlaceholder(opts.placeholder);
        if (opts.value)
            t.setValue(String(opts.value).slice(0, opts.max ?? 512));
        return new ActionRowBuilder().addComponents(t);
    };
    if (key === 'imp')
        return m.setTitle('Import JSON').addComponents(input('json', 'Message JSON (Discohook, rival or embed)', TextInputStyle.Paragraph, { required: true, max: 4000, placeholder: '{ "content": "…", "embeds": [ { "title": "…" } ] }' }));
    if (key === 'wh')
        return m.setTitle('Send under another name').addComponents(
            input('name', 'Name it is sent as', TextInputStyle.Short, { required: true, max: 80, placeholder: 'Announcements' }),
            input('avatar', 'Avatar image link (optional)', TextInputStyle.Short, { max: 500, placeholder: 'https://…' }));
    return m.setTitle('AI write').addComponents(
        input('prompt', 'What should the embed say?', TextInputStyle.Paragraph, { required: true, max: 1500, placeholder: 'Server rules for a chill gaming server, friendly tone, 6 rules, purple' }));
}
/** Reads Discohook's export, bounty's own JSON, a plain message body or one bare embed. */
function parseImport(text) {
    let raw;
    try {
        raw = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    }
    catch {
        throw new UsageError('That is not valid JSON.', 'Copy the whole thing, starting with { and ending with }.');
    }
    const msg = raw?.messages?.[0]?.data ?? raw?.backups?.[0]?.messages?.[0]?.data ?? raw;
    const embed = msg?.embeds?.[0] ?? (msg?.title || msg?.description || msg?.fields ? msg : null);
    if (!embed && !msg?.content)
        throw new UsageError('There is no embed or message text in that JSON.');
    const links = Array.isArray(msg?.buttons) ? msg.buttons
        : (msg?.components ?? []).flatMap((row) => row.components ?? []).filter((c) => c.url && c.label).map((c) => ({ label: c.label, url: c.url }));
    return { content: typeof msg?.content === 'string' ? msg.content.slice(0, 2000) : '', embed, links: links.slice(0, 5) };
}
async function refreshEditor(interaction, editorId, state, previewId, ownerId) {
    if (!editorId || editorId === '0')
        return;
    const editor = await interaction.channel?.messages.fetch(editorId).catch(() => null);
    await editor?.edit(panel(state, previewId, ownerId)).catch(() => undefined);
}
async function onPremiumModal(interaction, key, [previewId, ownerId, editorId]) {
    assertMayEdit(interaction, ownerId);
    if (!(await premiumOf(interaction.user.id, interaction.guildId)).any)
        return interaction.reply(premiumOnlyReply(PREMIUM_TOOLS[key]?.label ?? 'This'));
    const preview = await fetchPreview(interaction, previewId);
    const state = readPreview(preview);
    const get = (id) => interaction.fields.getTextInputValue(id).trim();
    const done = (text) => (interaction.message ? interaction.update({ content: text, components: [] }) : interaction.reply({ content: text, flags: MessageFlags.Ephemeral }));

    if (key === 'imp') {
        const got = parseImport(get('json'));
        state.content = got.content;
        if (got.embed) {
            try {
                state.embed = EmbedBuilder.from(got.embed);
                state.embed.toJSON();
            }
            catch {
                throw new UsageError('Discord would not accept that embed.', 'Check the colours are numbers and every link starts with https://.');
            }
        }
        state.links = got.links;
        await writePreview(preview, state);
        await refreshEditor(interaction, editorId, state, previewId, ownerId);
        return done(`${emoji('check2')} Imported. The preview and editor show it now.`);
    }

    if (key === 'wh') {
        const channel = interaction.channel;
        if (!interaction.inGuild() || !channel)
            throw new UsageError('Sending under another name only works in a server channel.');
        const home = channel.isThread() ? channel.parent : channel;
        if (!interaction.member?.permissionsIn(home).has(PermissionFlagsBits.ManageWebhooks))
            throw new PermissionError('You need **Manage Webhooks** here to send under another name.');
        if (!home.permissionsFor(interaction.guild.members.me)?.has(PermissionFlagsBits.ManageWebhooks))
            throw new BotPermissionError(['ManageWebhooks'], `${home}`);
        const avatar = link(get('avatar'), 'avatar');
        const hooks = await home.fetchWebhooks().catch(() => null);
        const hook = hooks?.find((h) => h.owner?.id === interaction.client.user.id) ?? await home.createWebhook({ name: 'rival embeds', reason: `Embed sent by ${interaction.user.tag}` });
        const body = { ...finalBody(state, interaction.member, channel), username: get('name').slice(0, 80), avatarURL: avatar ?? undefined, threadId: channel.isThread() ? channel.id : undefined };
        delete body.legacyEmbeds;
        const sent = await hook.send(body).catch(() => hook.send({ ...body, components: [] })).catch(() => {
            throw new UsageError('Discord would not send it under that name.', 'Names cannot contain "discord" or "clyde", and the avatar has to be a direct image link.');
        });
        return done(`${emoji('check2')} Sent as **${get('name').slice(0, 80)}**. [Jump to it](${sent.url ?? `https://discord.com/channels/${interaction.guildId}/${channel.id}/${sent.id}`})`);
    }

    if (key === 'ai') {
        const [{ chat, aiReady }, { useQuota }] = await Promise.all([import('../../../core/ai.js'), import('../../ai/shared.js')]);
        if (!aiReady())
            throw new UsageError('AI is not set up on this bot yet.');
        const q = await useQuota(interaction.user.id, 'text');
        if (!q.ok)
            throw new UsageError(`You have used all ${q.limit} AI requests for today.`);
        await interaction.deferUpdate?.().catch(() => undefined);
        const res = await chat({
            maxTokens: 1500,
            system: 'You write Discord embeds. Reply with ONLY a JSON object, no code fences: {"content": optional short text above the embed, "title": string, "description": string (markdown allowed, under 3500 chars), "color": hex string like "#8a2be2", "fields": [{"name","value","inline"}] (0-10), "footer": optional string}. Make it look polished: short title, emojis where natural, bold key words. Never ping @everyone.',
            messages: [{ role: 'user', content: get('prompt') }],
        });
        let out;
        try {
            out = JSON.parse(res.text.replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
        }
        catch {
            throw new UsageError('The AI answer was not usable this time.', 'Press AI write again, maybe with a shorter description.');
        }
        const e = new EmbedBuilder();
        if (out.title)
            e.setTitle(String(out.title).slice(0, 256));
        if (out.description)
            e.setDescription(String(out.description).slice(0, 4000));
        const colour = parseInt(String(out.color ?? '').replace('#', ''), 16);
        if (Number.isFinite(colour))
            e.setColor(colour);
        for (const f of (Array.isArray(out.fields) ? out.fields : []).slice(0, 10))
            if (f?.name && f?.value)
                e.addFields({ name: String(f.name).slice(0, 256), value: String(f.value).slice(0, 1024), inline: Boolean(f.inline) });
        if (out.footer)
            e.setFooter({ text: String(out.footer).slice(0, 2048) });
        state.embed = e;
        state.content = typeof out.content === 'string' ? out.content.replace(/@(everyone|here)/g, '@\u200b$1').slice(0, 2000) : state.content;
        await writePreview(preview, state);
        await refreshEditor(interaction, editorId, state, previewId, ownerId);
        const text = `${emoji('check2')} Written by AI (${res.model}). Change anything with the editor.`;
        return interaction.editReply ? interaction.editReply({ content: text, components: [] }).catch(() => done(text)) : done(text);
    }
    return undefined;
}
/**
 * The ticket panel a "ticket …" button opens: "ticket" alone is the server's first panel; "ticket 3" is panel 3;
 * "ticket Orders" is the panel with that title, or a panel with a topic of that name (then that topic is used).
 */
async function ticketPanelFor(guildId, words) {
    if (!guildId)
        return null;
    const panels = await db.select().from(schema.ticketPanels).where(eq(schema.ticketPanels.guildId, guildId)).orderBy(schema.ticketPanels.id);
    if (!panels.length)
        return null;
    const want = String(words ?? '').trim().toLowerCase();
    if (!want)
        return { id: panels[0].id };
    const byId = /^\d+$/.test(want) ? panels.find((p) => String(p.id) === want) : null;
    if (byId)
        return { id: byId.id };
    const byTitle = panels.find((p) => String(p.title ?? '').toLowerCase() === want);
    if (byTitle)
        return { id: byTitle.id };
    for (const p of panels) {
        const topic = (p.options ?? []).find((o) => String(o.label ?? '').toLowerCase() === want || String(o.value ?? '').toLowerCase() === want);
        if (topic && /^[\w-]{1,40}$/.test(String(topic.value)))
            return { id: p.id, topic: String(topic.value) };
    }
    throw new UsageError(`No ticket panel or topic here is called "${clip(want, 40)}".`, `Use \`ticket\` for the first panel, its number (${panels.map((p) => `${p.id}: ${clip(p.title ?? 'Support', 20)}`).join(', ')}) or a topic's name.`);
}
async function onModal(interaction, key, args) {
    if (key.startsWith('x'))
        return onPremiumModal(interaction, key.slice(1), args);
    const [previewId, ownerId] = args;
    assertMayEdit(interaction, ownerId);
    const preview = await fetchPreview(interaction, previewId);
    const state = readPreview(preview);
    const get = (id) => interaction.fields.getTextInputValue(id).trim();
    if (key === 'save') {
        if (!interaction.guildId)
            throw new UsageError('Saving only works in a server.');
        const name = get('name').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
        if (!name)
            throw new UsageError('Give it a name made of letters or numbers.');
        const row = { payload: state.embed.toJSON(), buttons: state.links, content: state.content || null, updatedAt: new Date() };
        await db.insert(schema.savedEmbeds).values({ guildId: interaction.guildId, name, createdBy: interaction.user.id, ...row })
            .onConflictDoUpdate({ target: [schema.savedEmbeds.guildId, schema.savedEmbeds.name], set: row });
        return interaction.reply({
            content: `${emoji('check2')} Saved as **${name}**.\n-# Open it again any time with \`embed load ${name}\`.`,
            flags: MessageFlags.Ephemeral,
        });
    }
    if (key === 'link' && /^ticket\b/i.test(get('url')))
        state.ticketPanel = await ticketPanelFor(interaction.guildId, get('url').replace(/^ticket\s*/i, ''));
    applyPart(state, key, get);
    delete state.ticketPanel;
    await writePreview(preview, state);
    return interaction.update(panel(state, previewId, ownerId));
}
async function onRemovePick(interaction, [previewId, panelId, ownerId]) {
    assertMayEdit(interaction, ownerId);
    const preview = await fetchPreview(interaction, previewId);
    const state = readPreview(preview);
    const picked = interaction.values;
    const drop = (prefix) => new Set(picked.filter((v) => v.startsWith(prefix)).map((v) => Number(v.slice(2))));
    const fields = drop('f:');
    const links = drop('l:');
    state.embed.setFields((state.embed.data.fields ?? []).filter((_f, i) => !fields.has(i)));
    state.links = state.links.filter((_l, i) => !links.has(i));
    await writePreview(preview, state);
    const editor = await interaction.channel.messages.fetch(panelId).catch(() => null);
    await editor?.edit(panel(state, previewId, ownerId)).catch(() => undefined);
    return interaction.update({ content: `${emoji('check2')} Removed ${plural(picked.length, 'item')}.`, components: [] });
}
async function onSendPick(interaction, [previewId, ownerId]) {
    assertMayEdit(interaction, ownerId);
    const preview = await fetchPreview(interaction, previewId);
    const target = interaction.channels.first();
    if (!target?.isTextBased())
        throw new UsageError('Pick a text channel.');
    assertCanPost(interaction, target);
    const sent = await target.send(finalBody(readPreview(preview), interaction.member, target));
    return interaction.update({ content: sentLine(sent, target), components: [] });
}
/* ----------------------------------------------------------- command */
/** Posts the preview, then the editor under it. */
async function openEditor(ctx, state) {
    const preview = await ctx.send(previewBody(state));
    if (!preview?.id)
        return;
    const editor = panel(state, preview.id, ctx.author.id);
    if (ctx.interaction)
        await ctx.interaction.followUp(editor);
    else
        await ctx.channel.send(editor);
}
export const embed = defineCommand({
    name: 'embed',
    aliases: ['embedbuilder', 'createembed'],
    module: 'Utility',
    description: 'Build an embed with buttons, no code needed',
    userPermissions: [PermissionFlagsBits.ManageMessages],
    subcommands: {
        create: {
            name: 'create', dmSafe: true, aliases: ['new', 'builder'], module: 'Utility',
            description: 'Start a new embed with an editor underneath',
            execute: (ctx) => openEditor(ctx, { content: '', embed: STARTER(), links: [] }),
        },
        load: {
            name: 'load', aliases: ['open', 'edit'], module: 'Utility',
            description: 'Open a saved embed in the editor',
            usage: 'embed load <name>',
            execute: async (ctx) => {
                const name = ctx.args[0]?.toLowerCase();
                if (!name)
                    throw new UsageError('Which one?', `See \`${ctx.guildConfig.prefix}embed list\`.`);
                const [row] = await db.select().from(schema.savedEmbeds)
                    .where(and(eq(schema.savedEmbeds.guildId, ctx.guild.id), eq(schema.savedEmbeds.name, name))).limit(1);
                if (!row)
                    throw new UsageError(`No saved embed called \`${name}\`.`, `See \`${ctx.guildConfig.prefix}embed list\`.`);
                return openEditor(ctx, { content: row.content ?? '', embed: EmbedBuilder.from(row.payload), links: row.buttons ?? [] });
            },
        },
        list: {
            name: 'list', module: 'Utility',
            description: 'Every saved embed in this server',
            execute: async (ctx) => {
                const p = ctx.guildConfig.prefix;
                const rows = await db.select().from(schema.savedEmbeds).where(eq(schema.savedEmbeds.guildId, ctx.guild.id));
                if (!rows.length)
                    return ctx.warn(`Nothing saved yet. Build one with \`${p}embed create\` and press Save.`);
                const shown = rows.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30);
                return ctx.send(card({
                    sections: [
                        statBlock(`## ${emoji('list')}  Saved embeds`, `-# ${plural(rows.length, 'embed')} saved in this server`),
                        shown.map((r) => `${emoji('chevron')} \`${r.name}\` · by <@${r.createdBy}> · ${ts(r.updatedAt)}`).join('\n'),
                        `-# Open one with \`${p}embed load <name>\`, or delete it with \`${p}embed delete <name>\`.`,
                    ],
                }));
            },
        },
        delete: {
            name: 'delete', aliases: ['remove'], module: 'Utility',
            description: 'Delete a saved embed',
            usage: 'embed delete <name>',
            execute: async (ctx) => {
                const name = ctx.args[0]?.toLowerCase();
                const gone = await db.delete(schema.savedEmbeds)
                    .where(and(eq(schema.savedEmbeds.guildId, ctx.guild.id), eq(schema.savedEmbeds.name, name ?? ''))).returning();
                if (!gone.length)
                    throw new UsageError('No saved embed with that name.', `See \`${ctx.guildConfig.prefix}embed list\`.`);
                return ctx.ok(`Deleted **${name}**.`);
            },
        },
    },
});
//# sourceMappingURL=embedbuilder.js.map
