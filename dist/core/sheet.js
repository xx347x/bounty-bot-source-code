/**
 * Sheets: bounty's decorated cards.
 *
 * A sheet is a Components V2 card with a fixed shape:
 *
 *   an icon and a title, small print under it, the logo at the top right
 *   ─────
 *   lines of icon · bold label · value, a progress bar made of icon pieces
 *   ─────
 *   menus and buttons
 *   the rival.cx letterhead strip, then one line of small print
 *
 * The icons in a sheet's text are part of its design, so every payload is marked `keepIcons`
 * (the bot otherwise takes decorative icons off headings and labels, see undecorate in emoji.js).
 *
 * The letterhead is a picture, so the first send carries it as a file (`payload()`); a later edit
 * of the same message uses `payload({ update: true })`, which leaves the file that is already
 * attached where it is instead of uploading it again.
 */
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder,
    MessageFlags, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder,
} from 'discord.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { emoji, hasIcon } from './emoji.js';
import { brandLogoUrl } from './branding.js';
import { replyHidden } from './peek.js';

export const STRIP_FILE = 'bounty-strip.png';
const STRIP_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'brand', STRIP_FILE);
/** Read once. Null when the file is missing, and then sheets simply go out without the strip. */
let stripBytes;
function strip() {
    if (stripBytes === undefined) {
        try {
            stripBytes = readFileSync(STRIP_PATH);
        }
        catch {
            stripBytes = null;
        }
    }
    return stripBytes;
}
/** Components V2 allows 4000 characters across a message's text blocks. */
const TEXT_LIMIT = 3900;

/* ------------------------------------------------------------------ text */
export const num = (value) => Math.round(Number(value) || 0).toLocaleString('en-GB');
/** A Discord timestamp, shown to each reader in their own time zone. */
export const stamp = (when, style = 'f') => `<t:${Math.floor(new Date(when).getTime() / 1000)}:${style}>`;
export function clip(text, limit) {
    const t = String(text ?? '').trim();
    return t.length <= limit ? t : `${t.slice(0, Math.max(limit - 1, 0)).trimEnd()}…`;
}
/** Outside text made safe to show: no markdown, no mentions, no timestamp or emoji codes, no links that unfurl. */
export function plain(text) {
    return String(text ?? '')
        .replace(/([\\*_~`|[\]])/g, '\\$1')
        .replace(/^(\s*)([>#-])/gm, '$1\\$2')
        .replace(/</g, '<​').replace(/@/g, '@​').replace(/:\/\//g, ':​//');
}
/** Outside text as inline code, with nothing in it that could break out. */
export const code = (text, limit = 90) => `\`${clip(String(text ?? '').replace(/\s+/g, ' ').replace(/`/g, "'"), limit) || '-'}\``;

/**
 * A rounded progress bar. It is built from six icon pieces (left, middle and right, each filled or
 * empty); until those are uploaded it falls back to plain blocks.
 * Put it on a line under some text: a text block holding only icons is drawn oversized by Discord.
 */
export function bar(used, total, width = 10) {
    let filled = total <= 0 ? 0 : Math.max(0, Math.min(width, Math.round(width * used / total)));
    // Any use at all shows as one piece, so "1 of 500" does not look untouched.
    if (used > 0 && filled === 0 && total > 0)
        filled = 1;
    if (!hasIcon('bar_m1') || !hasIcon('bar_m0'))
        return '▰'.repeat(filled) + '▱'.repeat(width - filled);
    let out = '';
    for (let i = 0; i < width; i += 1)
        out += emoji(`bar_${i === 0 ? 'l' : i === width - 1 ? 'r' : 'm'}${i < filled ? 1 : 0}`);
    return out;
}
/** A tiny bar chart in text, one block per value. */
export function spark(values) {
    const blocks = '▁▂▃▄▅▆▇█';
    const top = Math.max(0, ...values);
    return values.map((v) => (top <= 0 ? blocks[0] : blocks[Math.min(7, Math.round(v / top * 7))]));
}

/* -------------------------------------------------------------- controls */
/** A button. `id` is a custom id from cid.build(); pass `url` instead for a link button. */
export function btn({ id, url, label, icon, style, primary = false, danger = false, disabled = false }) {
    const b = new ButtonBuilder().setStyle(url ? ButtonStyle.Link : style ?? (danger ? ButtonStyle.Danger : primary ? ButtonStyle.Primary : ButtonStyle.Secondary));
    if (url)
        b.setURL(url);
    else
        b.setCustomId(id);
    if (label)
        b.setLabel(clip(label, 80));
    if (icon)
        b.setEmoji(emoji(icon));
    if (disabled)
        b.setDisabled(true);
    return b;
}
/** A dropdown. `options` are { label, value, about?, icon?, chosen? }. */
export function menu({ id, placeholder, options, min = 1, max = 1, disabled = false }) {
    const list = options.slice(0, 25);
    const m = new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(clip(placeholder, 150))
        .setMinValues(Math.min(min, list.length)).setMaxValues(Math.max(1, Math.min(max, list.length)))
        .addOptions(list.map((o) => ({
            label: clip(o.label, 100), value: String(o.value).slice(0, 100),
            ...(o.about ? { description: clip(o.about, 100) } : {}),
            ...(o.icon ? { emoji: emoji(o.icon) } : {}),
            default: Boolean(o.chosen),
        })));
    if (disabled)
        m.setDisabled(true);
    return m;
}

/* ----------------------------------------------------------------- sheet */
export class Sheet {
    container = new ContainerBuilder();
    /** Characters of text used so far, so a long list is cut instead of refused by Discord. */
    used = 0;
    showsStrip = false;
    constructor(client = null) {
        this.client = client;
    }
    take(text) {
        const left = TEXT_LIMIT - this.used;
        if (left <= 0)
            return '';
        const out = text.length > left ? `${text.slice(0, Math.max(left - 1, 0))}…` : text;
        this.used += out.length;
        return out;
    }
    /** Icon and title, small print under it, and the logo (or `thumb`, a picture address) at the top right. */
    header(icon, title, subtitle = null, { thumb } = {}) {
        const text = this.take(`## ${emoji(icon)}  ${title}${subtitle ? `\n-# ${subtitle}` : ''}`);
        const picture = thumb === undefined ? brandLogoUrl(this.client, 256) : thumb;
        if (typeof picture === 'string' && /^(https?|attachment):/.test(picture)) {
            this.container.addSectionComponents(new SectionBuilder()
                .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
                .setThumbnailAccessory(new ThumbnailBuilder().setURL(picture)));
        }
        else {
            this.container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
        }
        return this;
    }
    text(markdown) {
        const out = this.take(String(markdown ?? ''));
        if (out)
            this.container.addTextDisplayComponents(new TextDisplayBuilder().setContent(out));
        return this;
    }
    /** Rows of [icon, label, value]. */
    lines(rows) {
        return this.text(rows.filter(Boolean).map(([icon, label, value]) => `${emoji(icon)}  **${label}**  ${value}`).join('\n'));
    }
    rule({ large = false, line = true } = {}) {
        this.container.addSeparatorComponents(new SeparatorBuilder().setDivider(line).setSpacing(large ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small));
        return this;
    }
    /** Text with a button on its right. */
    side(markdown, button) {
        const out = this.take(String(markdown ?? ''));
        if (out)
            this.container.addSectionComponents(new SectionBuilder()
                .addTextDisplayComponents(new TextDisplayBuilder().setContent(out)).setButtonAccessory(button));
        return this;
    }
    /** One row of buttons, or one dropdown. */
    row(...items) {
        const list = items.flat().filter(Boolean);
        if (list.length)
            this.container.addActionRowComponents(new ActionRowBuilder().addComponents(list));
        return this;
    }
    /** A picture across the card (an address, or `attachment://name` for a file sent with it). */
    image(url, alt = null) {
        const item = new MediaGalleryItemBuilder().setURL(url);
        if (alt)
            item.setDescription(clip(alt, 1000));
        this.container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(item));
        return this;
    }
    /** The rival.cx letterhead, then one line of small print. */
    footer(note = null, { strip: withStrip = true } = {}) {
        if (withStrip && strip()) {
            this.rule({ line: false });
            this.image(`attachment://${STRIP_FILE}`, 'rival.cx');
            this.showsStrip = true;
        }
        if (note)
            this.text(`-# ${note}`);
        return this;
    }
    /**
     * The message. `update: true` is for editing a message that already carries the letterhead file.
     * `files` are extra files to send with it (a chart, a picture).
     */
    payload({ update = false, files = [] } = {}) {
        const out = { components: [this.container], flags: MessageFlags.IsComponentsV2, keepIcons: true, allowedMentions: { parse: [], repliedUser: false } };
        const send = [...files];
        if (this.showsStrip && !update)
            send.push(new AttachmentBuilder(strip(), { name: STRIP_FILE }));
        if (send.length)
            out.files = send;
        return out;
    }
}
export const sheet = (client = null) => new Sheet(client);

/** A small one-off card: a result, a confirmation. No logo and no letterhead, so it stays one or two lines tall. */
export function notice(icon, title, body = '', { note = null, rows = [] } = {}) {
    const s = new Sheet();
    s.text(`### ${emoji(icon)}  ${title}${body ? `\n${clip(body, 3400)}` : ''}`);
    for (const r of rows)
        s.row(r);
    if (note)
        s.text(`-# ${note}`);
    return s.payload();
}

/**
 * Panels are visible to the channel but belong to whoever opened them. Returns true when
 * `interaction` comes from that person; otherwise tells the clicker privately and returns false.
 */
export async function ownerOnly(interaction, ownerId, how = null) {
    if (interaction.user.id === ownerId)
        return true;
    await interaction.reply({
        content: `${emoji('lock')} That belongs to <@${ownerId}>.${how ? ` ${how}` : ''}`,
        flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
    }).catch(() => undefined);
    return false;
}

/**
 * Sends a card that is only for the person who asked. Slash: only they see it. Prefix in a DM:
 * right there. Prefix in a server: a short reply with a "Show me" button that opens the card as a
 * hidden message only they see (core/peek.js; it went to their DMs until 2026-11-28). When bounty
 * cannot write in the channel, their DMs as before.
 */
export async function sendPrivately(ctx, body) {
    if (ctx.isSlash)
        return ctx.send({ ...body, flags: body.flags | MessageFlags.Ephemeral });
    if (ctx.inDM)
        return ctx.send(body);
    const hidden = ctx.message ? await replyHidden(ctx.message, { title: 'Only for you', body }) : null;
    if (hidden)
        return hidden;
    const sent = await ctx.author.send(body).then(() => true).catch(() => false);
    return sent
        ? ctx.ok('Sent to your DMs, because that is only for you.')
        : ctx.warn('I could not message you. Open your DMs, or use the slash command: it shows this only to you.');
}
