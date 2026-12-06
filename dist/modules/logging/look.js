/**
 * How a server's logs look (`,log look`), applied to every log entry just before it is sent.
 *
 *   style     detailed  title, text and every field, with the member's picture (bounty's normal logs)
 *             compact   title and text, with the fields folded into short lines under it
 *             minimal   one line per entry: the title in bold, then what happened
 *   colour    tone      green for joins, amber for edits, red for deletes and bans (the default)
 *             one       one colour for everything (`hex`)
 *             none      no side colour
 *   avatars   the member's picture on the right (detailed only)
 *   time      the time at the bottom
 *   footer    server (the server's name), none, or custom (`footerText`)
 *
 * Kept in log_settings.look. Nothing about what is logged changes, only how it looks.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { eq } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { forget, remember, TTL } from '../../core/cache.js';
import { PALETTE } from '../../core/branding.js';
import { db, schema } from '../../db/index.js';

export const NS = 'loglook';
export const LOOK = { style: 'detailed', colour: 'tone', hex: null, avatars: true, time: true, footer: 'server', footerText: null };
export const STYLES = {
    detailed: { label: 'Detailed', about: 'Title, text, every field and the member\'s picture' },
    compact: { label: 'Compact', about: 'Title and text, with fields as short lines' },
    minimal: { label: 'Minimal', about: 'One line per entry' },
};
export const COLOURS = {
    tone: { label: 'By what happened', about: 'Green joins, amber edits, red deletes and bans' },
    one: { label: 'One colour', about: 'Your own colour on every entry' },
    none: { label: 'No colour', about: 'No side stripe at all' },
};
const KEY = (guildId) => `bounty:log:look:${guildId}`;
export async function lookOf(guildId) {
    const saved = await remember(KEY(guildId), TTL.guildConfig, async () => {
        const [row] = await db.select({ look: schema.logSettings.look }).from(schema.logSettings).where(eq(schema.logSettings.guildId, guildId)).limit(1);
        return row?.look ?? null;
    }).catch(() => null);
    return { ...LOOK, ...(saved ?? {}) };
}
export async function saveLook(guildId, patch) {
    const look = { ...(await lookOf(guildId)), ...patch };
    await db.insert(schema.guilds).values({ id: guildId }).onConflictDoNothing();
    await db.insert(schema.logSettings).values({ guildId, look }).onConflictDoUpdate({ target: schema.logSettings.guildId, set: { look } });
    await forget(KEY(guildId), `bounty:log:set:${guildId}`);
    return look;
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s) => String(s ?? '').replace(/\s*\n\s*/g, ' · ').trim();
/** A log entry (an EmbedBuilder or its JSON) dressed the way the server chose. */
export function restyle(entry, look, guildName) {
    const data = typeof entry?.toJSON === 'function' ? entry.toJSON() : { ...(entry ?? {}) };
    if (!look || (look.style === 'detailed' && look.colour === 'tone' && look.avatars && look.time && look.footer === 'server'))
        return entry;
    const e = new EmbedBuilder();
    const fields = data.fields ?? [];
    if (look.style === 'minimal') {
        const what = [data.description, ...fields.map((f) => `${f.name}: ${oneLine(f.value)}`)].filter(Boolean).map(oneLine).join(' · ');
        e.setDescription(clip(`${data.title ? `**${data.title}**` : ''}${data.title && what ? ' · ' : ''}${what}`, 4000) || '​');
    }
    else if (look.style === 'compact') {
        if (data.title)
            e.setTitle(data.title);
        const lines = [data.description, ...fields.map((f) => `**${f.name}:** ${clip(oneLine(f.value), 300)}`)].filter(Boolean);
        e.setDescription(clip(lines.join('\n'), 4000) || '​');
        if (data.image)
            e.setImage(data.image.url);
    }
    else {
        if (data.title)
            e.setTitle(data.title);
        if (data.url)
            e.setURL(data.url);
        if (data.author)
            e.setAuthor({ name: data.author.name, iconURL: data.author.icon_url, url: data.author.url });
        if (data.description)
            e.setDescription(data.description);
        if (fields.length)
            e.addFields(fields);
        if (data.image)
            e.setImage(data.image.url);
        if (look.avatars && data.thumbnail)
            e.setThumbnail(data.thumbnail.url);
    }
    if (look.colour === 'one' && /^[0-9a-f]{6}$/i.test(look.hex ?? ''))
        e.setColor(Number.parseInt(look.hex, 16));
    else if (look.colour === 'none')
        e.setColor(PALETTE.invisible ?? 0x2b2d31);
    else if (data.color !== undefined)
        e.setColor(data.color);
    const footer = look.footer === 'none' ? null : look.footer === 'custom' ? look.footerText : guildName ?? data.footer?.text;
    if (footer && look.style !== 'minimal')
        e.setFooter({ text: clip(footer, 2048) });
    if (look.time && data.timestamp)
        e.setTimestamp(new Date(data.timestamp));
    return e;
}

/** A pretend entry to show the look with. */
export function sample(look, guildName) {
    const entry = new EmbedBuilder().setColor(PALETTE.danger).setTitle('Message deleted')
        .setDescription('By **someone** in #general')
        .addFields({ name: 'Content', value: 'this is what a deleted message looks like in your logs' }, { name: 'Author', value: '@someone', inline: true }, { name: 'Channel', value: '#general', inline: true })
        .setThumbnail('https://cdn.discordapp.com/embed/avatars/0.png').setFooter({ text: guildName }).setTimestamp();
    return restyle(entry, { ...look, _force: true }, guildName) ?? entry;
}

/** The look panel: the sample entry, then a menu for each choice and buttons for the rest. */
export function lookPanel(look, guildName, ownerId, note = null) {
    const id = (a) => cid.build(NS, a, ownerId);
    const style = new StringSelectMenuBuilder().setCustomId(id('style')).setPlaceholder('Style')
        .addOptions(Object.entries(STYLES).map(([value, s]) => ({ label: `Style: ${s.label}`, value, description: s.about, default: look.style === value })));
    const colour = new StringSelectMenuBuilder().setCustomId(id('colour')).setPlaceholder('Colour')
        .addOptions(Object.entries(COLOURS).map(([value, c]) => ({ label: `Colour: ${c.label}${value === 'one' && look.hex ? ` (#${look.hex})` : ''}`, value, description: c.about, default: look.colour === value })));
    const footerLabel = look.footer === 'none' ? 'Footer: none' : look.footer === 'custom' ? 'Footer: your text' : 'Footer: server name';
    const buttons = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(id('avatars')).setLabel(look.avatars ? 'Pictures: on' : 'Pictures: off').setStyle(look.avatars ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(look.style !== 'detailed'),
        new ButtonBuilder().setCustomId(id('time')).setLabel(look.time ? 'Time: on' : 'Time: off').setStyle(look.time ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(id('footer')).setLabel(footerLabel).setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(id('custom')).setLabel('Colour and footer text…').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(id('reset')).setLabel('Reset').setStyle(ButtonStyle.Danger),
    );
    return {
        content: `**How your logs look.** The entry below is a sample, drawn the way your logs will be.${note ? `\n-# ${note}` : ''}`,
        embeds: [sample(look, guildName)],
        components: [new ActionRowBuilder().addComponents(style), new ActionRowBuilder().addComponents(colour), buttons],
        allowedMentions: { parse: [] },
        legacyEmbeds: true,
    };
}

export function registerLogLook(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, ownerId]) {
            const guild = interaction.guild;
            if (!guild)
                return undefined;
            if (interaction.user.id !== ownerId && !interaction.memberPermissions?.has('ManageGuild'))
                return interaction.reply({ content: 'You need Manage Server to change how the logs look.', flags: 64 });
            const look = await lookOf(guild.id);
            const show = async (patch, note) => {
                const next = patch ? await saveLook(guild.id, patch) : look;
                const { legacyEmbeds, ...body } = lookPanel(next, guild.name, ownerId, note);
                return interaction.update(body);
            };
            const value = interaction.values?.[0];
            if (interaction.isModalSubmit?.()) {
                const hex = interaction.fields.getTextInputValue('hex').trim().replace(/^#/, '');
                const text = interaction.fields.getTextInputValue('footer').trim();
                if (hex && !/^[0-9a-f]{6}$/i.test(hex))
                    return interaction.reply({ content: 'Colours look like `#5B2E9D`.', flags: 64 });
                const patch = { footerText: text || null, footer: text ? 'custom' : (look.footer === 'custom' ? 'server' : look.footer) };
                if (hex)
                    Object.assign(patch, { hex: hex.toUpperCase(), colour: 'one' });
                const next = await saveLook(guild.id, patch);
                const { legacyEmbeds, ...body } = lookPanel(next, guild.name, ownerId, 'Saved.');
                return interaction.isFromMessage?.() ? interaction.update(body) : interaction.reply({ ...body, flags: 64 });
            }
            switch (action) {
                case 'style':
                    return show(STYLES[value] ? { style: value } : null, `Style: ${STYLES[value]?.label ?? look.style}.`);
                case 'colour':
                    if (value === 'one' && !look.hex)
                        return show({ colour: 'one', hex: '5B2E9D' }, 'One colour. Change it with "Colour and footer text…".');
                    return show(COLOURS[value] ? { colour: value } : null);
                case 'avatars':
                    return show({ avatars: !look.avatars });
                case 'time':
                    return show({ time: !look.time });
                case 'footer': {
                    const order = look.footerText ? ['server', 'none', 'custom'] : ['server', 'none'];
                    return show({ footer: order[(order.indexOf(look.footer) + 1) % order.length] });
                }
                case 'reset':
                    return show({ ...LOOK }, 'Back to rival\'s normal look.');
                case 'custom': {
                    const field = (fid, label, val, max, placeholder) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(fid).setLabel(label).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(max).setPlaceholder(placeholder).setValue(val ?? ''));
                    return interaction.showModal(new ModalBuilder().setCustomId(cid.build(NS, 'modal', ownerId)).setTitle('Log colour and footer').addComponents(
                        field('hex', 'One colour for every entry (empty: keep)', look.hex ? `#${look.hex}` : '', 7, '#5B2E9D'),
                        field('footer', 'Footer text (empty: the server name)', look.footerText, 200, 'Logged by rival'),
                    ));
                }
                default:
                    return show(null);
            }
        },
    });
}
