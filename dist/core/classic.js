/**
 * Classic embeds, for servers that chose them over cards (`customise cards embeds`, core/cardstyle.js).
 *
 * Most replies start life as an embed and are only turned into a card at the last moment (v2.js), so in a classic
 * server they simply stay embeds. This file handles the rest:
 *
 *  - `toClassic(options)`: a message built as a card by hand (help menu, panels, games) becomes embeds. Each card
 *    is one embed: a heading at the top becomes the title, the text the description (split into more embeds past
 *    Discord's 4,096 characters, 6,000 in all), the first picture the image, a thumbnail the thumbnail, and the
 *    card's colour (else the server's embed colour) the side colour. Buttons and menus inside a card move under
 *    the message, where embeds keep them. Text outside any card (usually a ping) becomes the message text, so it
 *    still pings. Files stay attached.
 *  - embeds that were already embeds lose the decorative icon in their title, field names, author and footer,
 *    where Discord shows a custom emoji as raw text anyway (cards drop the same icons, see `undecorate`).
 *
 * Plain text messages (game turns, pings) stay plain text, as they were before cards existed.
 */
import { MessageFlags, MessageFlagsBitField, isJSONEncodable } from 'discord.js';
import { undecorate } from './emoji.js';

const V2 = Number(MessageFlags.IsComponentsV2);
const json = (c) => (isJSONEncodable(c) ? c.toJSON() : c);
const LIMIT = { title: 256, description: 4096, total: 6000, embeds: 10, rows: 5, content: 2000 };
const usable = (url) => typeof url === 'string' && /^(https?|attachment):/.test(url);

function hasV2(flags) {
    try {
        return new MessageFlagsBitField(flags ?? 0).has(V2);
    }
    catch {
        return false;
    }
}
function withoutV2(flags) {
    try {
        const n = new MessageFlagsBitField(flags ?? 0).remove(V2).bitfield;
        return Number(n) || undefined;
    }
    catch {
        return undefined;
    }
}
/** The leading icon off a single line (an embed title, a field name). */
const plainLine = (text) => (typeof text === 'string' && text ? undecorate(`## ${text}`).replace(/^## /, '') : text);

/** Splits long text on line breaks into pieces Discord accepts. */
function chunks(text, size) {
    const out = [];
    let rest = text;
    while (rest.length > size) {
        let cut = rest.lastIndexOf('\n', size);
        if (cut < size / 2)
            cut = size;
        out.push(rest.slice(0, cut).trimEnd());
        rest = rest.slice(cut).replace(/^\n/, '');
    }
    if (rest.trim())
        out.push(rest);
    return out;
}

/** One card's pieces → embeds. Buttons found inside go to `rows`. */
function cardToEmbeds(children, colour, rows, loose, keepIcons) {
    const parts = [];
    let thumbnail = null;
    const images = [];
    for (const raw of children) {
        const c = json(raw);
        if (!c || typeof c !== 'object')
            continue;
        switch (c.type) {
            case 10:
                parts.push(c.content ?? '');
                break;
            case 9:
                for (const t of c.components ?? [])
                    if (json(t).type === 10)
                        parts.push(json(t).content ?? '');
                if (c.accessory?.type === 11 && usable(c.accessory.media?.url))
                    thumbnail ??= c.accessory.media.url;
                else if (c.accessory?.type === 2)
                    loose.push(c.accessory);
                break;
            case 14:
                parts.push('');
                break;
            case 12:
                for (const item of c.items ?? [])
                    if (usable(item.media?.url))
                        images.push(item.media.url);
                break;
            case 1:
                rows.push(c);
                break;
            default:
                // 13 (a file) is still attached to the message; anything else has no embed form.
                break;
        }
    }
    let text = parts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!keepIcons)
        text = undecorate(text);
    let title = null;
    const head = /^#{1,3} +(.+)$/m.exec(text.split('\n')[0] ?? '');
    if (head) {
        title = head[1].replace(/\*\*/g, '').slice(0, LIMIT.title);
        text = text.split('\n').slice(1).join('\n').trim();
    }
    const pieces = text ? chunks(text, LIMIT.description) : [];
    const embeds = (pieces.length ? pieces : [null]).map((description, i) => ({
        ...(i === 0 && title ? { title } : {}),
        ...(description ? { description } : {}),
        ...(typeof colour === 'number' ? { color: colour } : {}),
    }));
    if (thumbnail)
        embeds[0].thumbnail = { url: thumbnail };
    if (images.length)
        embeds[embeds.length - 1].image = { url: images[0] };
    for (const url of images.slice(1))
        embeds.push({ image: { url }, ...(typeof colour === 'number' ? { color: colour } : {}) });
    return embeds.filter((e) => e.title || e.description || e.image || e.thumbnail);
}

/** Keeps the whole message inside Discord's 6,000 characters of embed text. */
function fit(embeds) {
    let left = LIMIT.total;
    const out = [];
    for (const e of embeds.slice(0, LIMIT.embeds)) {
        const size = (e.title?.length ?? 0) + (e.description?.length ?? 0);
        if (size <= left) {
            out.push(e);
            left -= size;
            continue;
        }
        if (left > 50 && e.description) {
            const room = Math.max(left - (e.title?.length ?? 0) - 1, 0);
            out.push({ ...e, description: `${e.description.slice(0, room)}…` });
        }
        break;
    }
    return out;
}

/** Icons off the places in an embed where Discord can't draw them. */
function cleanEmbed(raw) {
    const e = json(raw);
    if (!e || typeof e !== 'object')
        return raw;
    return {
        ...e,
        ...(e.title ? { title: plainLine(e.title) } : {}),
        ...(e.author?.name ? { author: { ...e.author, name: plainLine(e.author.name) } } : {}),
        ...(e.footer?.text ? { footer: { ...e.footer, text: plainLine(e.footer.text) } } : {}),
        ...(Array.isArray(e.fields) ? { fields: e.fields.map((f) => ({ ...f, name: plainLine(f.name) })) } : {}),
    };
}

/**
 * The message as classic embeds. A card message is converted; embeds are tidied; anything else (plain text, an
 * edit of buttons only) comes back as it was.
 */
export function toClassic(options, { colour = null } = {}) {
    if (!options || typeof options !== 'object')
        return options;
    if (!hasV2(options.flags)) {
        if (Array.isArray(options.embeds) && options.embeds.length && !options.keepIcons)
            return { ...options, embeds: options.embeds.map(cleanEmbed) };
        return options;
    }
    const rows = [];
    const loose = [];
    const content = [];
    const embeds = [];
    let group = [];
    const flush = () => {
        if (group.length)
            embeds.push(...cardToEmbeds(group, colour, rows, loose, options.keepIcons));
        group = [];
    };
    for (const raw of options.components ?? []) {
        const c = json(raw);
        if (!c || typeof c !== 'object')
            continue;
        if (c.type === 1) {
            flush();
            rows.push(c);
        }
        else if (c.type === 17) {
            flush();
            embeds.push(...cardToEmbeds(c.components ?? [], typeof c.accent_color === 'number' ? c.accent_color : colour, rows, loose, options.keepIcons));
        }
        else if (c.type === 10 && !embeds.length && !group.length) {
            // Text above the first card: a ping or a heading line. It stays message text, so a mention still pings.
            content.push(c.content ?? '');
        }
        else {
            group.push(c);
        }
    }
    flush();
    // Buttons that sat beside a line of text (a section's button) go in rows of five under the message.
    for (let i = 0; i < loose.length; i += 5)
        rows.push({ type: 1, components: loose.slice(i, i + 5) });
    const next = { ...options, embeds: fit(embeds), components: rows.slice(0, LIMIT.rows) };
    const text = content.join('\n').trim();
    if (text)
        next.content = (options.keepIcons ? text : undecorate(text)).slice(0, LIMIT.content);
    else
        delete next.content;
    const flags = withoutV2(options.flags);
    if (flags)
        next.flags = flags;
    else
        delete next.flags;
    // Nothing left at all (a card that was only a separator): a dash rather than a refused message.
    if (!next.embeds.length && !next.content && !next.components.length && !next.files?.length)
        next.content = '-';
    return next;
}
