/**
 * One Components V2 card, for replies that carry buttons and are edited in place (the arcade, the
 * extra economy). The same look as every other bounty card: no accent colour, the tone shown by the
 * glyph in front of the text (core/branding.js).
 *
 *   card({ title, body, tone, footer, rows, image, imageAlt }) → a message payload
 *   button(id, label, { style, disabled, emoji })               → a ButtonBuilder
 *   menu(id, placeholder, options, { min, max })                → a StringSelectMenuBuilder
 *   whisper(interaction, text)                                  → a hidden reply, answered or not
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorBuilder, StringSelectMenuBuilder, TextDisplayBuilder } from 'discord.js';
import { GLYPH } from './branding.js';

export { ButtonStyle };
export function card({ title = '', body = '', tone = null, footer = '', rows = [], image = null, imageName = 'board.png', imageAlt = '' } = {}) {
    const box = new ContainerBuilder();
    const text = `${title ? `### ${title}\n` : ''}${tone ? GLYPH[tone] : ''}${body}`.trim().slice(0, 3900) || '​';
    box.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
    const files = [];
    if (image) {
        box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${imageName}`).setDescription(imageAlt || title || 'Picture')));
        files.push(new AttachmentBuilder(image, { name: imageName }));
    }
    const live = rows.filter((r) => r && r.length);
    if (live.length) {
        box.addSeparatorComponents(new SeparatorBuilder().setDivider(false));
        for (const r of live.slice(0, 5)) box.addActionRowComponents(new ActionRowBuilder().addComponents(...r));
    }
    if (footer) box.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${footer}`.slice(0, 1000)));
    return { components: [box], files, attachments: [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
export function button(id, label, { style = ButtonStyle.Secondary, disabled = false, emoji = null } = {}) {
    const b = new ButtonBuilder().setCustomId(id).setLabel(String(label).slice(0, 80)).setStyle(style).setDisabled(disabled);
    if (emoji) b.setEmoji(emoji);
    return b;
}
export function menu(id, placeholder, options, { min = 1, max = 1 } = {}) {
    const opts = options.slice(0, 25);
    return new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder.slice(0, 150))
        .setMinValues(Math.min(min, opts.length)).setMaxValues(Math.min(max, opts.length))
        .addOptions(opts.map((o) => ({ label: String(o.label).slice(0, 100), value: String(o.value).slice(0, 100), ...(o.description ? { description: String(o.description).slice(0, 100) } : {}), ...(o.default ? { default: true } : {}) })));
}
/** A hidden message to the person who pressed something, whether or not the press was answered yet. */
export async function whisper(interaction, text) {
    const body = { content: String(text).slice(0, 2000), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
    try {
        if (interaction.replied || interaction.deferred) return await interaction.followUp(body);
        return await interaction.reply(body);
    }
    catch { return null; }
}
