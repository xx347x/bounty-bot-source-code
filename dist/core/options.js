/**
 * Declarative command options.
 *
 * Most commands in this bot describe their arguments with a `usage` string and
 * the slash layer guesses the option types from the names (slash.js). That is
 * fine for `ban <user> [reason]`, but it cannot express choices, toggles,
 * attachments or optional users, which the image generators need a lot of.
 *
 * A command can instead declare `slashOptions`, a list like:
 *
 *     { name: 'theme', description: 'Dark or light', type: 'string',
 *       choices: [{ name: 'Dark', value: 'dark' }, { name: 'Light', value: 'light' }] }
 *
 * `slashOptionsFor(spec)` turns that into the payload Discord wants, and
 * `readCommandOptions(ctx, spec)` reads the answers back as one plain object,
 * whether the command arrived as a slash command or as a typed message
 * (`,generate fake-message @cav hello --theme light --divider`). Both paths give
 * the command exactly the same object, so nothing is written twice.
 *
 * Types: string | user | channel | role | boolean | attachment | integer | number
 *
 * Typed-command extras on a spec entry: `aliases` (more `--flag` names), `primary`
 * (the string that free text goes into), `bare` (the value a string flag takes
 * when typed with nothing after it, like `--trending`) and `flagOnly` (a user option
 * that a leading or trailing mention does not fill: only its `--flag` does).
 */
import { ApplicationCommandOptionType } from 'discord.js';

const TYPES = {
    string: ApplicationCommandOptionType.String,
    user: ApplicationCommandOptionType.User,
    channel: ApplicationCommandOptionType.Channel,
    role: ApplicationCommandOptionType.Role,
    boolean: ApplicationCommandOptionType.Boolean,
    attachment: ApplicationCommandOptionType.Attachment,
    integer: ApplicationCommandOptionType.Integer,
    number: ApplicationCommandOptionType.Number,
};

/** Discord's limit for one command. Checked at registration so a typo fails loudly. */
export const MAX_OPTIONS = 25;

/** The `options` array for Discord's command registration. Required options first. */
export function slashOptionsFor(spec) {
    if (spec.length > MAX_OPTIONS) {
        throw new Error(`a slash command can have at most ${MAX_OPTIONS} options, got ${spec.length}`);
    }
    return spec
        .map((o) => {
            const type = TYPES[o.type ?? 'string'];
            if (!type)
                throw new Error(`unknown option type "${o.type}" for ${o.name}`);
            const out = {
                type,
                name: o.name,
                description: String(o.description).slice(0, 100),
                required: Boolean(o.required),
            };
            if (o.channelTypes?.length && type === ApplicationCommandOptionType.Channel)
                out.channel_types = o.channelTypes;
            if (type === ApplicationCommandOptionType.Integer || type === ApplicationCommandOptionType.Number) {
                if (o.min !== undefined)
                    out.min_value = o.min;
                if (o.max !== undefined)
                    out.max_value = o.max;
            }
            if (o.choices?.length)
                out.choices = o.choices.map((c) => ({ name: c.name.slice(0, 100), value: c.value }));
            if (type === ApplicationCommandOptionType.String) {
                if (o.maxLength)
                    out.max_length = o.maxLength;
                if (o.minLength)
                    out.min_length = o.minLength;
            }
            return out;
        })
        // Discord rejects the whole list if an optional option comes before a required one.
        .sort((a, b) => Number(b.required) - Number(a.required));
}

/* ------------------------------------------------------------------ reading */

const TRUE_WORDS = new Set(['on', 'true', 'yes', 'y', '1', 'enable', 'enabled']);
const FALSE_WORDS = new Set(['off', 'false', 'no', 'n', '0', 'disable', 'disabled']);
const BOOL_WORD = /^(on|off|true|false|yes|no|y|n|1|0|enable|enabled|disable|disabled)$/i;
const USER_TOKEN = /^<@!?(\d{17,20})>$|^(\d{17,20})$/;

/** Words and quoted phrases, remembering the original text so free text survives intact. */
function tokenize(input) {
    const tokens = [];
    const re = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'(?=\s|$)|(\S+)/g;
    let m;
    while ((m = re.exec(input))) {
        const quoted = m[1] !== undefined || m[2] !== undefined;
        // Inside quotes only \" \' and \\ are escapes; `\n` stays as typed, because the generators read it as a line break.
        tokens.push({ raw: m[0], value: quoted ? (m[1] ?? m[2]).replace(/\\(["'\\])/g, '$1') : m[3], quoted });
    }
    return tokens;
}

/** A Discord attachment, or a bare URL, as the plain shape the renderers use. */
function asFile(source) {
    if (!source)
        return null;
    if (typeof source === 'string')
        return { url: source, name: source.split('/').pop()?.split('?')[0] ?? 'file', contentType: null, size: 0 };
    return {
        url: source.url, name: source.name, contentType: source.contentType ?? null,
        size: source.size ?? 0, width: source.width ?? null, height: source.height ?? null,
    };
}

async function lookupUser(ctx, raw) {
    const id = raw.match(USER_TOKEN)?.slice(1).find(Boolean);
    if (id) {
        const member = ctx.guild ? await ctx.guild.members.fetch(id).catch(() => null) : null;
        const user = member?.user ?? await ctx.client.users.fetch(id).catch(() => null);
        return user ? { user, member } : null;
    }
    // A plain name is only searched for when someone explicitly asked for a user.
    if (!ctx.guild)
        return null;
    const found = await ctx.guild.members.fetch({ query: raw.replace(/^@/, ''), limit: 1 }).catch(() => null);
    const member = found?.first() ?? null;
    return member ? { user: member.user, member } : null;
}

/**
 * Reads every declared option into `{ name: value }`.
 *
 * Users come back as `User` objects, with the server member (when there is one)
 * in `opts.members[name]`. Attachments come back as `{ url, name, contentType, size }`.
 * Anything the person left out is `undefined`.
 *
 * For typed commands, a spec entry may list `aliases` (`--font` for `display_font`).
 * The words that are not flags become the first required/primary string option
 * (the "text"), after an optional leading @mention for the first user option.
 */
export async function readCommandOptions(ctx, spec) {
    const opts = { members: {} };
    // `--words` that are not options of this command (typed form only). Not enumerable: callers copy `opts` around.
    Object.defineProperty(opts, 'unknownFlags', { value: [], enumerable: false });
    const interaction = ctx.interaction;
    if (interaction?.isChatInputCommand?.()) {
        for (const o of spec) {
            switch (o.type ?? 'string') {
                case 'string':
                    opts[o.name] = interaction.options.getString(o.name) ?? undefined;
                    break;
                case 'boolean':
                    opts[o.name] = interaction.options.getBoolean(o.name) ?? undefined;
                    break;
                case 'integer':
                    opts[o.name] = interaction.options.getInteger(o.name) ?? undefined;
                    break;
                case 'number':
                    opts[o.name] = interaction.options.getNumber(o.name) ?? undefined;
                    break;
                case 'attachment':
                    opts[o.name] = asFile(interaction.options.getAttachment(o.name)) ?? undefined;
                    break;
                case 'role':
                    opts[o.name] = interaction.options.getRole(o.name) ?? undefined;
                    break;
                case 'channel':
                    opts[o.name] = interaction.options.getChannel(o.name) ?? undefined;
                    break;
                case 'user': {
                    const user = interaction.options.getUser(o.name);
                    if (user) {
                        opts[o.name] = user;
                        opts.members[o.name] = interaction.options.getMember(o.name) ?? null;
                    }
                    break;
                }
                default:
                    break;
            }
        }
        return opts;
    }

    /* ---- typed command: `--flag value`, free text, mentions, attachments ---- */
    const byFlag = new Map();
    for (const o of spec) {
        byFlag.set(o.name, o);
        byFlag.set(o.name.replace(/_/g, '-'), o);
        for (const a of o.aliases ?? [])
            byFlag.set(a, o);
    }
    const flagOf = (token) => {
        const m = token.raw.match(/^--(no[-_])?([a-z][a-z0-9_-]*)$/i);
        if (!m)
            return null;
        const negated = Boolean(m[1]);
        const o = byFlag.get(m[2].toLowerCase());
        if (o && (!negated || o.type === 'boolean'))
            return { o, negated };
        // `--no-markdown` where the option really is called `no_markdown`.
        const whole = byFlag.get(`${m[1] ?? ''}${m[2]}`.replace(/_/g, '-').toLowerCase());
        return whole ? { o: whole, negated: false } : null;
    };

    // A `--word` this command does not know. It still ends the value of the flag before it, so a typo
    // (`--layout popout --freind on`) cannot swallow the option in front of it.
    const looksLikeFlag = (token) => !token.quoted && /^--[a-z][a-z0-9_-]*$/i.test(token.raw);
    const endsValue = (token) => Boolean(flagOf(token)) || looksLikeFlag(token);

    const tokens = tokenize(ctx.args.join(' '));
    const positional = [];
    const raws = {};
    for (let i = 0; i < tokens.length; i++) {
        const flag = flagOf(tokens[i]);
        if (!flag) {
            if (looksLikeFlag(tokens[i]))
                opts.unknownFlags.push(tokens[i].raw.slice(2).toLowerCase());
            positional.push(tokens[i]);
            continue;
        }
        const { o, negated } = flag;
        const type = o.type ?? 'string';
        if (type === 'boolean') {
            const next = tokens[i + 1];
            if (negated) {
                opts[o.name] = false;
            }
            else if (next && !flagOf(next) && BOOL_WORD.test(next.value)) {
                opts[o.name] = TRUE_WORDS.has(next.value.toLowerCase());
                i += 1;
            }
            else {
                opts[o.name] = true;
            }
            continue;
        }
        // Everything up to the next flag belongs to this one, so quotes are optional.
        const parts = [];
        while (i + 1 < tokens.length && !endsValue(tokens[i + 1])) {
            parts.push(tokens[i + 1]);
            i += 1;
        }
        if (!parts.length && o.bare !== undefined) {
            // A bare `--trending` means "on" for options that declare a `bare` value.
            raws[o.name] = o.bare;
            continue;
        }
        raws[o.name] = parts.length === 1 && parts[0].quoted ? parts[0].value : parts.map((p) => (p.quoted ? p.value : p.raw)).join(' ');
    }

    // Leading mention → the first user option; the rest of the free text → the text option.
    // `flagOnly` options are only ever set with their `--flag` (giveaways keep a mention in the prize as text).
    const userSpec = spec.find((o) => o.type === 'user' && !o.flagOnly);
    let free = positional;
    if (userSpec && free[0] && USER_TOKEN.test(free[0].value) && raws[userSpec.name] === undefined) {
        raws[userSpec.name] = free[0].value;
        free = free.slice(1);
    }
    else if (userSpec && free.length > 1 && raws[userSpec.name] === undefined && /^<@!?\d{17,20}>$/.test(free[free.length - 1].raw)) {
        // `<text> [user]`: the person can also be named after the text (`fake-imposter idk @cav`). Only a real
        // mention counts here, never a bare number, and a mention in the middle of the text stays text.
        raws[userSpec.name] = free[free.length - 1].value;
        free = free.slice(0, -1);
    }
    const textSpec = spec.find((o) => (o.type ?? 'string') === 'string' && o.primary)
        ?? spec.find((o) => (o.type ?? 'string') === 'string' && o.required);
    if (textSpec && raws[textSpec.name] === undefined && free.length) {
        // One quoted piece is the whole text and its quotes are only wrapping (`yt "I built a house"`); in a longer
        // text the quotes are part of what was written, so they stay.
        raws[textSpec.name] = free.length === 1 && free[0].quoted ? free[0].value : free.map((p) => p.raw).join(' ');
    }

    // Attachments on the message fill the attachment options in declaration order.
    const files = [...(ctx.message?.attachments?.values() ?? [])];
    for (const o of spec.filter((s) => s.type === 'attachment')) {
        if (raws[o.name] !== undefined)
            continue;
        const file = files.shift();
        if (file)
            opts[o.name] = asFile(file);
    }

    for (const o of spec) {
        const raw = raws[o.name];
        if (raw === undefined || raw === '')
            continue;
        switch (o.type ?? 'string') {
            case 'string':
                opts[o.name] = raw;
                break;
            case 'integer': {
                const n = Number.parseInt(raw, 10);
                if (Number.isFinite(n))
                    opts[o.name] = n;
                break;
            }
            case 'number': {
                const n = Number.parseFloat(raw);
                if (Number.isFinite(n))
                    opts[o.name] = n;
                break;
            }
            case 'attachment':
                if (/^https?:\/\//i.test(raw))
                    opts[o.name] = asFile(raw);
                break;
            case 'role': {
                if (!ctx.guild)
                    break;
                const id = raw.match(/^<@&(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
                const role = id
                    ? ctx.guild.roles.cache.get(id) ?? await ctx.guild.roles.fetch(id).catch(() => null)
                    : ctx.guild.roles.cache.find((r) => r.name.toLowerCase() === raw.replace(/^@/, '').toLowerCase());
                if (role)
                    opts[o.name] = role;
                break;
            }
            case 'channel': {
                if (!ctx.guild)
                    break;
                const id = raw.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
                const channel = id
                    ? ctx.guild.channels.cache.get(id) ?? await ctx.guild.channels.fetch(id).catch(() => null)
                    : ctx.guild.channels.cache.find((c) => c.name.toLowerCase() === raw.replace(/^#/, '').toLowerCase());
                if (channel)
                    opts[o.name] = channel;
                break;
            }
            case 'user': {
                const found = await lookupUser(ctx, raw);
                if (found) {
                    opts[o.name] = found.user;
                    opts.members[o.name] = found.member;
                }
                break;
            }
            default:
                break;
        }
    }

    // A choice given as free text (`--theme Light`) has to be one of the offered values.
    for (const o of spec) {
        if (!o.choices?.length || typeof opts[o.name] !== 'string')
            continue;
        const typed = opts[o.name].toLowerCase().replace(/[\s_]+/g, '-');
        const hit = o.choices.find((c) => String(c.value).toLowerCase() === typed
            || c.name.toLowerCase().replace(/[\s_]+/g, '-') === typed);
        opts[o.name] = hit ? hit.value : undefined;
    }
    return opts;
}
