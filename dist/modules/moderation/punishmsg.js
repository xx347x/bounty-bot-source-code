/**
 * Each server's own message for someone who is banned or kicked (`ban message`, `kick message`), asked for by hesis
 * on 2026-11-26: "customize your embed that is sent to a user when banned or kicked, or message, dependent on what you
 * want".
 *
 * Saved per action in guild_moderation.punish_messages as `{ kind: 'text', text }` or `{ kind: 'embed', content?, embed }`
 * (an embed pasted as Discord's message JSON, the same JSON the embed builder on rival.cx copies). notify() in
 * commands/moderation.js sends it instead of the default card, with the variables below filled in; if the server's
 * message can't be built or Discord refuses it, the default card goes instead, so nobody is ever told nothing.
 * The "DM members when punished" switch still turns all of it off.
 */
import { UsageError } from '../../core/errors.js';

/** notify()'s action word → the saved message it uses. Only bans and kicks have one. */
export const PUNISH_KINDS = { banned: 'ban', kicked: 'kick' };

export const PUNISH_VARIABLES = [
    ['{user}', 'their mention'],
    ['{user.name}', 'their username'],
    ['{user.id}', 'their ID'],
    ['{user.avatar}', 'their profile picture (a link)'],
    ['{guild.name}', 'the server'],
    ['{guild.icon}', "the server's icon (a link)"],
    ['{reason}', 'the reason, or "No reason given"'],
    ['{moderator}', "the moderator's mention"],
    ['{moderator.name}', "the moderator's name"],
    ['{action}', '"banned" or "kicked"'],
    ['{date}', 'when it happened'],
];

const LIMITS = { content: 2000, title: 256, description: 4096, fields: 25, fieldName: 256, fieldValue: 1024, footer: 2048, author: 256, total: 6000 };
const LINK = /^(?:https:\/\/\S+|\{user\.avatar\}|\{guild\.icon\})$/i;

function fill(text, vars) {
    let out = String(text);
    // Longer names first, so {user.name} is not eaten by {user}.
    for (const [token, value] of Object.entries(vars).sort((a, b) => b[0].length - a[0].length))
        out = out.replaceAll(token, value);
    return out;
}
function fillDeep(value, vars) {
    if (typeof value === 'string')
        return fill(value, vars);
    if (Array.isArray(value))
        return value.map((v) => fillDeep(v, vars));
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillDeep(v, vars)]));
    return value;
}

/** The values for one ban or kick. `ctx.author` is a User for commands and `{ id, tag }` from the dashboard. */
export function punishVars({ member, guild, author, action, reason }) {
    const user = member?.user ?? member ?? {};
    const avatar = typeof user.displayAvatarURL === 'function' ? user.displayAvatarURL({ size: 512 }) : '';
    return {
        '{user}': `<@${user.id}>`,
        '{user.name}': user.username ?? user.globalName ?? 'you',
        '{user.id}': String(user.id ?? ''),
        '{user.avatar}': avatar,
        '{guild.name}': guild?.name ?? 'the server',
        '{guild.icon}': guild?.iconURL?.({ size: 512 }) ?? '',
        '{reason}': reason || 'No reason given',
        '{moderator}': author?.id ? `<@${author.id}>` : 'a moderator',
        '{moderator.name}': author?.globalName ?? author?.username ?? String(author?.tag ?? 'a moderator').replace(/#0$/, ''),
        '{action}': action,
        '{date}': `<t:${Math.floor(Date.now() / 1000)}:f>`,
    };
}

/** A link field after the variables: kept only when it is a real https link (a missing icon would make Discord refuse the embed). */
const link = (v) => (typeof v === 'string' && /^https:\/\/\S+$/i.test(v) ? v : undefined);

/** The message to send, or null when the saved one comes out empty. */
export function buildPunishMessage(saved, vars) {
    if (!saved || typeof saved !== 'object')
        return null;
    if (saved.kind === 'text') {
        const text = fill(saved.text ?? '', vars).trim().slice(0, LIMITS.content);
        // plain/legacyEmbeds keep it exactly as the server wrote it, not turned into a bounty card (core/v2.js).
        return text ? { content: text, plain: true } : null;
    }
    if (saved.kind !== 'embed' || !saved.embed)
        return null;
    const e = fillDeep(saved.embed, vars);
    const embed = {
        ...(e.title ? { title: String(e.title).slice(0, LIMITS.title) } : {}),
        ...(link(e.url) ? { url: e.url } : {}),
        ...(e.description ? { description: String(e.description).slice(0, LIMITS.description) } : {}),
        ...(Number.isInteger(e.color) ? { color: e.color } : {}),
        ...(e.author?.name ? { author: { name: String(e.author.name).slice(0, LIMITS.author), ...(link(e.author.icon_url) ? { icon_url: e.author.icon_url } : {}), ...(link(e.author.url) ? { url: e.author.url } : {}) } } : {}),
        ...(Array.isArray(e.fields) && e.fields.length ? { fields: e.fields.filter((f) => f?.name && f?.value).slice(0, LIMITS.fields).map((f) => ({ name: String(f.name).slice(0, LIMITS.fieldName), value: String(f.value).slice(0, LIMITS.fieldValue), inline: Boolean(f.inline) })) } : {}),
        ...(link(e.image?.url) ? { image: { url: e.image.url } } : {}),
        ...(link(e.thumbnail?.url) ? { thumbnail: { url: e.thumbnail.url } } : {}),
        ...(e.footer?.text ? { footer: { text: String(e.footer.text).slice(0, LIMITS.footer), ...(link(e.footer.icon_url) ? { icon_url: e.footer.icon_url } : {}) } } : {}),
    };
    const content = saved.content ? fill(saved.content, vars).slice(0, LIMITS.content) : undefined;
    const hasEmbed = Object.keys(embed).some((k) => k !== 'color');
    if (!hasEmbed && !content)
        return null;
    return { ...(content ? { content } : {}), ...(hasEmbed ? { embeds: [embed], legacyEmbeds: true } : { plain: true }) };
}

/**
 * What someone typed after `ban message` → what to save. Text that starts with `{` or `[` is read as an embed
 * (Discord's message JSON, or just the embed); anything else is the plain message.
 */
export function parsePunishMessage(raw) {
    const text = String(raw ?? '').trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1').trim();
    if (!text)
        throw new UsageError('Write the message, or paste an embed as JSON.');
    if (!/^[[{]/.test(text)) {
        if (text.length > LIMITS.content)
            throw new UsageError(`Keep it under ${LIMITS.content} characters.`);
        return { kind: 'text', text };
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        throw new UsageError('That JSON does not read.', 'Copy it again from the embed builder on rival.cx/embed, or check the brackets and quotes.');
    }
    const one = Array.isArray(parsed?.embeds) ? parsed.embeds[0] : Array.isArray(parsed) ? parsed[0] : parsed;
    const content = typeof parsed?.content === 'string' && parsed.content.trim() ? parsed.content.slice(0, LIMITS.content) : undefined;
    const keys = ['title', 'description', 'fields', 'author', 'footer', 'image', 'thumbnail'];
    if (!one || typeof one !== 'object' || !keys.some((k) => one[k] != null && one[k] !== '')) {
        if (content)
            return { kind: 'text', text: content };
        throw new UsageError('There is no embed in that JSON.', 'It needs at least a title, a description, fields, an author, a footer or an image.');
    }
    for (const [key, value] of [['url', one.url], ['author icon', one.author?.icon_url], ['author link', one.author?.url], ['image', one.image?.url], ['thumbnail', one.thumbnail?.url], ['footer icon', one.footer?.icon_url]]) {
        if (value != null && value !== '' && !LINK.test(String(value)))
            throw new UsageError(`The ${key} has to be an https link (or {user.avatar} / {guild.icon}).`);
    }
    const size = JSON.stringify([one.title, one.description, one.fields, one.author?.name, one.footer?.text]).length;
    if (size > LIMITS.total + 200)
        throw new UsageError('That embed is longer than Discord allows (6,000 characters in all).');
    const color = typeof one.color === 'string' && /^#?[0-9a-f]{6}$/i.test(one.color) ? parseInt(one.color.replace('#', ''), 16) : one.color;
    return { kind: 'embed', ...(content ? { content } : {}), embed: { ...one, ...(Number.isInteger(color) ? { color } : {}) } };
}
