/**
 * Components V2, everywhere.
 *
 * Commands still describe replies the old way — an embed with a title,
 * description and fields, or a line of text — because that is the easiest
 * shape to write. Everything is turned into a Components V2 container here,
 * at the last moment before discord.js serialises it, so all ~300 replies
 * pick up the same card look without being rewritten one by one.
 *
 * What stays out:
 *  - anything that already sets the Components V2 flag (built by hand);
 *  - anything marked `plain: true` (say, sticky, greetings — the server's own
 *    words, which must go out exactly as typed) or `legacyEmbeds: true`
 *    (the embed builder, whose whole point is producing a real embed);
 *  - edits to messages sent before this existed, which Discord will not let
 *    change format, so they keep working as embeds until re-posted;
 *  - webhook sends, which are someone else's name and face.
 *
 * A server can choose classic embeds instead (`customise cards embeds`, ./cardstyle.js). There, nothing is turned
 * into a card, and a card built by hand is turned into embeds (./classic.js), except an edit of a message that is
 * already a card, which Discord will not let change format.
 */
import { statusOfText, undecorate } from './emoji.js';
import { classicColour, isClassic } from './cardstyle.js';
import { toClassic } from './classic.js';
import { CommandInteraction, ContainerBuilder, FileBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, Message, MessageComponentInteraction, MessageFlags, MessagePayload, ModalSubmitInteraction, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, ThumbnailBuilder, isJSONEncodable, } from 'discord.js';
/**
 * The house look is clear: cards carry no coloured stripe at all. SKY is
 * kept as a name for older imports but now means "no accent".
 */
export const SKY = undefined;
/**
 * The one exception to "no stripe" (hesis, 2026-11-28: "if bounty responds it has done it make the color green. And if
 * it can't, red, ect."): a card that says something worked is green, a warning amber, a failure red. Discord's own
 * green, yellow and red, so they read the same in light and dark mode.
 */
export const STATUS_ACCENT = { success: 0x23a55a, warn: 0xf0b232, danger: 0xf23f43 };
/** Sets an accent only when there is a real one to set. */
const withAccent = (container, color) => (typeof color === 'number' ? container.setAccentColor(color) : container);
/**
 * Colours that only ever came from an old default — the pink, the greys,
 * the violet. A card carrying one of these gets sky blue instead.
 */
const RETIRED = new Set([0x6cc4ff, 0xf27cb1, 0x272727, 0x2b2d31, 0x555555, 0x5b2e9d, 0x5bd6a0, 0x3a2f1e, 0x3a2424,
    0x24303a, 0x2f3324, 0x2d2438, 0x24333a, 0xb98cff]);
const accent = (color) => (typeof color === 'number' && !RETIRED.has(color) ? color : undefined);
/** Components V2 allows 4000 characters of text per message, all told. */
const TEXT_BUDGET = 3900;
const V2 = Number(MessageFlags.IsComponentsV2);
const usableUrl = (url) => typeof url === 'string' && /^(https?|attachment):/.test(url);
const json = (c) => (isJSONEncodable(c) ? c.toJSON() : c);
const hasV2Flag = (flags) => {
    if (flags == null)
        return false;
    if (typeof flags === 'object' && 'bitfield' in flags)
        return (Number(flags.bitfield) & V2) !== 0;
    if (Array.isArray(flags))
        return flags.some((f) => hasV2Flag(f));
    if (typeof flags === 'string')
        return flags === 'IsComponentsV2';
    return (Number(flags) & V2) !== 0;
};
const addFlag = (flags) => {
    if (flags == null)
        return V2;
    if (Array.isArray(flags))
        return [...flags, V2];
    if (typeof flags === 'object' && 'bitfield' in flags)
        return Number(flags.bitfield) | V2;
    if (typeof flags === 'string')
        return [flags, V2];
    return Number(flags) | V2;
};
/** Shares one text budget across every block of a message. */
function budget() {
    let left = TEXT_BUDGET;
    return (text) => {
        if (!text || left <= 0)
            return '';
        const out = text.length > left ? `${text.slice(0, Math.max(left - 1, 0))}…` : text;
        left -= out.length;
        return out;
    };
}
/** One embed (builder or raw data) as a container. */
export function embedToContainer(input, take = budget(), rows = []) {
    const e = json(input) ?? {};
    const container = withAccent(new ContainerBuilder(), accent(e.color));
    // Header: small author line, a heading, then the body text.
    const head = [];
    if (e.author?.name)
        head.push(`-# ${e.author.url ? `[${e.author.name}](${e.author.url})` : e.author.name}`);
    if (e.title)
        head.push(`### ${e.url ? `[${e.title}](${e.url})` : e.title}`);
    if (e.description)
        head.push(e.description);
    const headText = take(head.join('\n'));
    const thumb = e.thumbnail?.url;
    if (headText && usableUrl(thumb)) {
        container.addSectionComponents(new SectionBuilder()
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(headText))
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumb)));
    }
    else if (headText) {
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(headText));
    }
    // Fields: a label in bold, the value underneath. Inline fields sit closer
    // together so a row of short stats still reads as a group.
    const fields = (e.fields ?? []).filter((f) => f?.name || f?.value);
    if (fields.length) {
        // A short one-line value sits on the label's line; anything longer gets
        // its own block with a gap above, so lists and paragraphs breathe.
        const parts = fields.map((f) => {
            const name = String(f.name ?? '').trim();
            const value = String(f.value ?? '').trim();
            const label = name && name !== '​' ? `**${name.replace(/^\*\*|\*\*$/g, '')}**` : '';
            const compact = label && value && !value.includes('\n') && value.length <= 60;
            return { compact, text: compact ? `${label}  ${value}` : [label, value].filter(Boolean).join('\n') };
        });
        const fieldText = take(parts
            .map((p, i) => (i === 0 ? '' : p.compact && parts[i - 1].compact ? '\n' : '\n\n') + p.text)
            .join(''));
        if (fieldText) {
            if (headText)
                container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
            container.addTextDisplayComponents(new TextDisplayBuilder().setContent(fieldText));
        }
    }
    if (usableUrl(e.image?.url)) {
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(e.image.url)));
    }
    // A thumbnail with no text to sit beside still deserves to be shown.
    if (!headText && usableUrl(thumb)) {
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(thumb)));
    }
    const foot = [];
    if (e.footer?.text)
        foot.push(e.footer.text);
    if (e.footer?.text && e.timestamp)
        foot.push(`<t:${Math.floor(new Date(e.timestamp).getTime() / 1000)}:R>`);
    if (foot.length) {
        const footText = take(`-# ${foot.join(' · ')}`);
        if (footText) {
            container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small));
            container.addTextDisplayComponents(new TextDisplayBuilder().setContent(footText));
        }
    }
    appendRows(container, rows);
    return container;
}
/** A line of plain text as a card of its own. */
export function textContainer(text, take = budget(), rows = []) {
    const container = new ContainerBuilder();
    const body = take(text);
    if (body)
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(body));
    appendRows(container, rows);
    return container;
}
/** Buttons and menus go inside the card, under a thin rule. */
function appendRows(container, rows) {
    const list = rows.map(json).filter((r) => r?.type === 1 && r.components?.length);
    if (!list.length)
        return;
    if (container.components.length) {
        container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    }
    for (const row of list)
        container.components.push(rowBuilder(row));
}
/** A raw action row, wrapped so ContainerBuilder serialises it like its own. */
const rowBuilder = (row) => ({ toJSON: () => row });
/** Attachments a card does not already show, shown underneath it. */
function looseFiles(files, shown) {
    const images = [];
    const others = [];
    for (const f of files ?? []) {
        const name = f?.name ?? f?.attachment?.name ?? (typeof f?.attachment === 'string' ? f.attachment.split(/[\\/]/).pop() : null)
            ?? (typeof f === 'string' ? f.split(/[\\/]/).pop() : null);
        if (!name || shown.includes(`attachment://${name}`))
            continue;
        (/\.(png|jpe?g|gif|webp)$/i.test(name) ? images : others).push(`attachment://${name}`);
    }
    const out = [];
    if (images.length) {
        out.push(new MediaGalleryBuilder().addItems(...images.slice(0, 10).map((u) => new MediaGalleryItemBuilder().setURL(u))));
    }
    for (const url of others.slice(0, 5))
        out.push(new FileBuilder().setURL(url));
    return out;
}
/**
 * Turns classic message options into Components V2 options. Returns the input
 * untouched when there is nothing to convert.
 */
export function toV2(options) {
    if (!options || typeof options !== 'object')
        return options;
    if (hasV2Flag(options.flags) || options.plain || options.legacyEmbeds)
        return options;
    const embeds = (options.embeds ?? []).filter(Boolean);
    const content = typeof options.content === 'string' ? options.content.trim() : '';
    if (!embeds.length && !content)
        return options;
    const take = budget();
    const rows = (options.components ?? []).map(json);
    const blocks = [];
    if (embeds.length) {
        // Any text sent alongside an embed (usually a ping) sits above the card.
        if (content)
            blocks.push(new TextDisplayBuilder().setContent(take(content)));
        embeds.slice(0, 9).forEach((e, i) => blocks.push(embedToContainer(e, take, i === embeds.length - 1 ? rows : [])));
    }
    else {
        blocks.push(textContainer(content, take, rows));
    }
    const shown = JSON.stringify(blocks.map(json));
    const extra = looseFiles(options.files, shown);
    const last = blocks[blocks.length - 1];
    if (extra.length && last instanceof ContainerBuilder) {
        // Keep the buttons last: take them (and the rule above them) off, add
        // the files, then put them back.
        const firstRow = last.components.findIndex((c) => json(c).type === 1);
        const cut = firstRow > 0 && json(last.components[firstRow - 1]).type === 14 ? firstRow - 1 : firstRow;
        const tail = cut >= 0 ? last.components.splice(cut) : [];
        last.components.push(...extra, ...tail);
    }
    // Leftover rows (no card to hold them) stay top-level; a V2 message allows that.
    const topRows = embeds.length || blocks.length ? [] : rows;
    const next = { ...options, flags: addFlag(options.flags), components: [...blocks, ...topRows] };
    delete next.embeds;
    delete next.content;
    return next;
}
/**
 * `message.edit({ components: [row] })` on a card would wipe the card and
 * leave only the buttons. Instead, swap the new rows in where the old ones
 * were, and keep everything else as it is.
 */
function mergeRows(existing, options) {
    const rows = (options.components ?? []).map(json);
    const tree = existing.map((c) => json(c));
    let placed = false;
    const swap = (list) => {
        const out = [];
        for (const c of list) {
            if (c.type === 1) {
                if (!placed) {
                    out.push(...rows);
                    placed = true;
                }
                continue;
            }
            if (c.type === 17)
                out.push({ ...c, components: swap(c.components ?? []) });
            else
                out.push(c);
        }
        return out;
    };
    let next = swap(tree);
    if (!placed && rows.length) {
        const lastCard = [...next].reverse().find((c) => c.type === 17);
        if (lastCard)
            lastCard.components.push({ type: 14, divider: true, spacing: 1 }, ...rows);
        else
            next = [...next, ...rows];
    }
    // A card emptied of everything but a separator would be refused.
    next = next.map((c) => (c.type === 17 ? { ...c, components: c.components.filter((x, i, all) => !(x.type === 14 && (i === all.length - 1))) } : c));
    return { ...options, components: next, flags: addFlag(options.flags) };
}
/** Marks an update as editing `message`, so the payload can see what it replaces. */
const EDITING = Symbol('bounty.editing');
/**
 * Marks an interaction's reply with its server. Follow-ups and reply edits go out through the interaction's webhook,
 * which doesn't know the server, and the server decides cards or classic embeds.
 */
const GUILD = Symbol('bounty.guild');
function stampGuild(interaction, options) {
    if (!interaction.guildId)
        return options;
    const opts = typeof options === 'string' ? { content: options } : options;
    if (!opts || typeof opts !== 'object' || opts instanceof MessagePayload)
        return options;
    return { ...opts, [GUILD]: interaction.guildId };
}
/** Says which message an edit replaces, for edits that go out through a webhook (see `editable` in command.js). */
export const markEditing = (options, message) => (message && options && typeof options === 'object' ? { ...options, [EDITING]: message } : options);
/** The server a message is going to, when it can be told. */
const guildOf = (payload, options) => options[GUILD] ?? payload.target?.guildId ?? payload.target?.channel?.guildId ?? null;
let installed = false;
/** Hooks discord.js once, at startup. */
export function installComponentsV2() {
    if (installed)
        return;
    installed = true;
    const resolveBody = MessagePayload.prototype.resolveBody;
    MessagePayload.prototype.resolveBody = function patchedResolveBody() {
        try {
            this.options = rewrite(this);
        }
        catch {
            // Never let the look of a message stop it being sent.
        }
        return resolveBody.call(this);
    };
    for (const Klass of [MessageComponentInteraction, ModalSubmitInteraction]) {
        const update = Klass.prototype.update;
        if (typeof update !== 'function')
            continue;
        Klass.prototype.update = function patchedUpdate(options) {
            const opts = typeof options === 'string' ? { content: options } : options;
            if (this.message && opts && typeof opts === 'object' && !(opts instanceof MessagePayload)) {
                return update.call(this, { ...opts, [EDITING]: this.message, ...(this.guildId ? { [GUILD]: this.guildId } : {}) });
            }
            return update.call(this, options);
        };
    }
    for (const Klass of [CommandInteraction, MessageComponentInteraction, ModalSubmitInteraction]) {
        for (const name of ['reply', 'editReply', 'followUp']) {
            const original = Klass.prototype[name];
            if (typeof original !== 'function' || original.__stamped)
                continue;
            const patched = function patchedResponse(options, ...rest) {
                return original.call(this, stampGuild(this, options), ...rest);
            };
            patched.__stamped = true;
            Klass.prototype[name] = patched;
        }
    }
}
function rewrite(payload) {
    const options = payload.options;
    if (!options || typeof options !== 'object')
        return options;
    if (options.plain || options.legacyEmbeds)
        return options;
    // A plain webhook (not an interaction's) posts as someone else. Leave it.
    if (payload.isWebhook && !payload.isInteraction)
        return options;
    // A server that chose classic embeds: no cards, unless this edits a message that already is one.
    const guildId = guildOf(payload, options);
    let replacing = options[EDITING] ?? null;
    if (payload.target instanceof Message && !options.reply)
        replacing = payload.target;
    const replacingCard = Boolean(replacing?.flags?.has?.(MessageFlags.IsComponentsV2));
    if (isClassic(guildId) && !replacingCard)
        return toClassic(statusAccents(options), { colour: classicColour(guildId) });
    // A card built by hand replacing a message that is not a card (sent as an embed, before cards or while the
    // server had classic embeds): Discord won't let a message change format, so the card goes in as embeds.
    if (replacing && !replacingCard && hasV2Flag(options.flags))
        return toClassic(statusAccents(options), { colour: classicColour(guildId) });
    if (hasV2Flag(options.flags))
        return plainCard(options);
    const target = payload.target;
    // Which message is being replaced, if any?
    let editing = options[EDITING] ?? null;
    if (target instanceof Message && !options.reply)
        editing = target;
    return plainCard(prepareEdit(editing, options));
}
/** A component with every text display in it (inside containers and sections too) passed through `fn`. */
function mapText(component, fn) {
    const c = json(component);
    if (!c || typeof c !== 'object')
        return c;
    if (c.type === 10 && typeof c.content === 'string')
        return { ...c, content: fn(c.content) };
    if (Array.isArray(c.components))
        return { ...c, components: c.components.map((x) => mapText(x, fn)) };
    return c;
}
/** The first text in a component, looking inside sections. */
function firstText(component) {
    const c = json(component);
    if (!c || typeof c !== 'object')
        return null;
    if (c.type === 10 && typeof c.content === 'string')
        return c.content;
    for (const child of c.components ?? []) {
        const found = firstText(child);
        if (found !== null)
            return found;
    }
    return null;
}
/**
 * A card with no colour of its own whose text opens with the tick, the warning sign or the cross gets the green, amber
 * or red stripe (STATUS_ACCENT). That covers the "Done." and "That did not work" cards built by hand and the error
 * notes, as well as plain text replies turned into cards; cards built from an embed get theirs from the tone already
 * (buildEmbed in branding.js). A colour someone chose stays.
 */
export function statusAccents(options) {
    if (!options || !hasV2Flag(options.flags) || !Array.isArray(options.components))
        return options;
    let changed = false;
    const components = options.components.map((component) => {
        const c = json(component);
        if (c?.type !== 17 || typeof c.accent_color === 'number')
            return component;
        const tone = statusOfText(firstText(c));
        if (!tone)
            return component;
        changed = true;
        return { ...c, accent_color: STATUS_ACCENT[tone] };
    });
    return changed ? { ...options, components } : options;
}
/**
 * Cards built by hand and cards converted from embeds both go out without
 * decorative icons in their text (see `undecorate`); buttons keep theirs.
 * A card whose icons are part of its design (the help menu's stat lines)
 * says so with `keepIcons: true`.
 */
function plainCard(options) {
    options = statusAccents(options);
    if (!options || options.keepIcons || !hasV2Flag(options.flags) || !Array.isArray(options.components))
        return options;
    return { ...options, components: options.components.map((c) => mapText(c, undecorate)) };
}
/**
 * Converts options that will replace `editing`, or create a new message
 * when `editing` is null.
 */
export function prepareEdit(editing, options) {
    if (!options || typeof options !== 'object')
        return options;
    if (options.plain || options.legacyEmbeds || hasV2Flag(options.flags))
        return options;
    if (editing) {
        const isV2 = editing.flags?.has?.(MessageFlags.IsComponentsV2);
        // Sent before this existed: Discord will not let it change format.
        if (!isV2)
            return options;
        const hasText = Boolean(options.embeds?.length) || (typeof options.content === 'string' && options.content.trim());
        if (!hasText && options.components) {
            return mergeRows(editing.components ?? [], options);
        }
        // Clearing the text of a card means nothing on its own.
        if (!hasText) {
            const next = { ...options };
            delete next.content;
            delete next.embeds;
            return next;
        }
        // A classic edit that says nothing about buttons keeps them. Match that.
        if (options.components === undefined) {
            const rows = [];
            const collect = (list) => list.forEach((c) => (c.type === 1 ? rows.push(c) : c.type === 17 && collect(c.components ?? [])));
            collect((editing.components ?? []).map(json));
            return toV2({ ...options, components: rows });
        }
    }
    return toV2(options);
}
/** Is this reply body a Components V2 message? */
export const isV2 = (body) => hasV2Flag(body?.flags);
//# sourceMappingURL=v2.js.map
