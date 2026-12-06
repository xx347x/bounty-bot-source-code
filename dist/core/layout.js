/**
 * Card layouts: a server's own Components V2 message, built on the dashboard.
 *
 * Welcome, goodbye and boost messages, level-ups and autoresponders can all be
 * a card instead of plain text. A layout is stored as JSON:
 *
 *   {
 *     accent: 'A1B2C3' | null,       // the card's side stripe
 *     ping:   '{user}' | null,       // text above the card, so mentions ping
 *     blocks: [
 *       { type: 'text',      content },
 *       { type: 'section',   content, thumbnail },   // text with a small image on the right
 *       { type: 'image',     url },
 *       { type: 'separator', divider: true, spacing: 'small' | 'large' },
 *       { type: 'buttons',   buttons: [{ label, url, emoji }] },   // link buttons
 *     ],
 *   }
 *
 * `cleanLayout` checks what the dashboard sends; `renderLayout` fills in the
 * variables and builds the message. Anything that turns out broken after the
 * variables are filled (an avatar URL that is empty, a button link that is not
 * a link) is dropped rather than letting Discord refuse the whole message.
 */
import { MessageFlags } from 'discord.js';

export const BLOCK_TYPES = ['text', 'section', 'image', 'separator', 'buttons'];
export const MAX_BLOCKS = 20;
export const MAX_BUTTONS = 5;
const TEXT_MAX = 2000;
const TOTAL_TEXT = 3800;
const HEX = /^[0-9A-F]{6}$/;
const CUSTOM_EMOJI = /^<(a?):(\w{2,32}):(\d{17,20})>$/;
/** A link, or a variable that becomes one ({user.avatar}, {guild.icon}). */
const URLISH = /^(https?:\/\/\S+|\{[\w.]+\})$/i;

export class LayoutError extends Error {
}
const str = (v, max, label) => {
    const s = String(v ?? '').trim();
    if (s.length > max)
        throw new LayoutError(`${label} is longer than ${max} characters.`);
    return s;
};
const urlField = (v, label, required) => {
    const s = str(v, 500, label);
    if (!s) {
        if (required)
            throw new LayoutError(`${label} needs a link.`);
        return null;
    }
    if (!URLISH.test(s))
        throw new LayoutError(`${label} must be a link starting with https://, or a variable like {user.avatar}.`);
    return s;
};
const emojiField = (v) => {
    const s = String(v ?? '').trim();
    if (!s)
        return null;
    // A custom emoji, or a short run of non-letter characters (a unicode emoji).
    if (CUSTOM_EMOJI.test(s) || (s.length <= 8 && !/[\w\s<>:]/.test(s)))
        return s;
    throw new LayoutError(`"${s.slice(0, 20)}" is not an emoji. Use one emoji, or a custom one like <:name:id>.`);
};

/** Validates a layout from the dashboard. Returns null for "no card". */
export function cleanLayout(input) {
    if (input == null)
        return null;
    if (typeof input !== 'object' || Array.isArray(input) || !Array.isArray(input.blocks))
        throw new LayoutError('That card layout is not valid.');
    if (input.blocks.length > MAX_BLOCKS)
        throw new LayoutError(`A card can have up to ${MAX_BLOCKS} blocks.`);
    const accent = input.accent ? String(input.accent).replace('#', '').toUpperCase() : null;
    if (accent && !HEX.test(accent))
        throw new LayoutError('The card colour must be a hex colour like #FFFFFF.');
    const blocks = input.blocks.map((b, i) => {
        const n = `Block ${i + 1}`;
        switch (b?.type) {
            case 'text': {
                const content = str(b.content, TEXT_MAX, `${n} text`);
                if (!content)
                    throw new LayoutError(`${n} is an empty text block.`);
                return { type: 'text', content };
            }
            case 'section': {
                const content = str(b.content, TEXT_MAX, `${n} text`);
                if (!content)
                    throw new LayoutError(`${n} needs some text next to its thumbnail.`);
                return { type: 'section', content, thumbnail: urlField(b.thumbnail, `${n} thumbnail`, true) };
            }
            case 'image':
                return { type: 'image', url: urlField(b.url, `${n} image`, true) };
            case 'separator':
                return { type: 'separator', divider: b.divider !== false, spacing: b.spacing === 'large' ? 'large' : 'small' };
            case 'buttons': {
                if (!Array.isArray(b.buttons) || !b.buttons.length)
                    throw new LayoutError(`${n} has no buttons.`);
                if (b.buttons.length > MAX_BUTTONS)
                    throw new LayoutError(`${n}: a row holds up to ${MAX_BUTTONS} buttons.`);
                return {
                    type: 'buttons',
                    buttons: b.buttons.map((x, j) => {
                        const label = str(x?.label, 80, `${n} button ${j + 1} label`);
                        const emoji = emojiField(x?.emoji);
                        if (!label && !emoji)
                            throw new LayoutError(`${n} button ${j + 1} needs a label or an emoji.`);
                        return { label, emoji, url: urlField(x?.url, `${n} button ${j + 1}`, true) };
                    }),
                };
            }
            default:
                throw new LayoutError(`${n} is an unknown kind of block.`);
        }
    });
    if (!blocks.some((b) => b.type === 'text' || b.type === 'section' || b.type === 'image'))
        throw new LayoutError('A card needs at least one text or image block.');
    const textLength = blocks.reduce((a, b) => a + (b.content?.length ?? 0), 0);
    if (textLength > TOTAL_TEXT)
        throw new LayoutError(`All the text in a card together must be under ${TOTAL_TEXT} characters.`);
    return { accent, ping: str(input.ping, 300, 'The text above the card') || null, blocks };
}

const isUrl = (s) => /^https?:\/\/\S+$/i.test(s ?? '');
const emojiJson = (e) => {
    if (!e)
        return undefined;
    const m = CUSTOM_EMOJI.exec(e);
    return m ? { id: m[3], name: m[2], animated: Boolean(m[1]) } : { name: e };
};

/**
 * Builds the message options for a layout.
 * `fill` replaces variables in a string; `mentions` is the allowedMentions to use.
 */
export function renderLayout(layout, fill = (s) => s, mentions = { parse: [] }) {
    const inner = [];
    for (const b of layout.blocks) {
        if (b.type === 'text') {
            inner.push({ type: 10, content: fill(b.content).slice(0, TEXT_MAX) });
        }
        else if (b.type === 'section') {
            const content = fill(b.content).slice(0, TEXT_MAX);
            const url = fill(b.thumbnail);
            inner.push(isUrl(url)
                ? { type: 9, components: [{ type: 10, content }], accessory: { type: 11, media: { url } } }
                : { type: 10, content });
        }
        else if (b.type === 'image') {
            const url = fill(b.url);
            if (isUrl(url))
                inner.push({ type: 12, items: [{ media: { url } }] });
        }
        else if (b.type === 'separator') {
            inner.push({ type: 14, divider: b.divider, spacing: b.spacing === 'large' ? 2 : 1 });
        }
        else if (b.type === 'buttons') {
            const buttons = b.buttons
                .map((x) => ({ ...x, url: fill(x.url), label: fill(x.label ?? '').slice(0, 80) }))
                .filter((x) => isUrl(x.url) && (x.label || x.emoji))
                .map((x) => ({ type: 2, style: 5, url: x.url, ...(x.label ? { label: x.label } : {}), ...(x.emoji ? { emoji: emojiJson(x.emoji) } : {}) }));
            if (buttons.length)
                inner.push({ type: 1, components: buttons });
        }
    }
    // Separators at the very start or end, or two in a row, look like mistakes.
    const tidy = inner.filter((c, i, all) => !(c.type === 14 && (i === 0 || i === all.length - 1 || all[i - 1].type === 14)));
    if (!tidy.length)
        tidy.push({ type: 10, content: '​' });
    const container = { type: 17, components: tidy, ...(layout.accent ? { accent_color: parseInt(layout.accent, 16) } : {}) };
    const components = [];
    const ping = layout.ping ? fill(layout.ping).trim() : '';
    if (ping)
        components.push({ type: 10, content: ping.slice(0, 500) });
    components.push(container);
    return { flags: MessageFlags.IsComponentsV2, components, allowedMentions: mentions };
}

/** True when a stored layout should be used. */
export const hasLayout = (layout) => Boolean(layout && Array.isArray(layout.blocks) && layout.blocks.length);
