/**
 * Command contract.
 *
 * A command is a node in a tree. `,vc lock` and `,voicemaster default name`
 * are the same structure at different depths, so the resolver walks the tree
 * instead of switching on strings inside a handler.
 */
import { MessageFlags, Colors, Message, PermissionsBitField, } from 'discord.js';
import { logger } from './logger.js';
import { buildEmbed, GLYPH } from './branding.js';
import { toV2, prepareEdit, markEditing } from './v2.js';
import { classicColour, isClassic } from './cardstyle.js';
import { toClassic } from './classic.js';
import { NotFoundError, UsageError } from './errors.js';
/**
 * Answers an interaction whatever state it is in.
 *
 * Order matters. After an editReply, discord.js marks the interaction both
 * `deferred` and `replied` — so checking `deferred` first meant a command
 * that sent twice silently overwrote its own first message instead of
 * sending a second one. `replied` has to be tested first, which is what
 * makes followUp fire when it should.
 */
/** Components V2 messages carry a flag that cannot be added later. */
const isComponentsV2 = (body) => Boolean(Number(body.flags ?? 0) & Number(MessageFlags.IsComponentsV2));
const isAlreadyAcknowledged = (err) => err?.code === 'InteractionAlreadyReplied' || err?.code === 40060;
/**
 * `privately`: the person has Private replies on (and the command is not one meant for everyone), so the
 * reply and any follow-up are ephemeral. Edits of a deferred reply keep whatever the defer chose.
 */
const privateBody = (body, privately) => (privately ? { ...body, flags: Number(body.flags ?? 0) | Number(MessageFlags.Ephemeral) } : body);
async function respond(interaction, body, privately = false) {
    // Tell the slow-command timer (slash.js) that an answer is already on its
    // way, so it does not defer underneath us.
    const fresh = !interaction.replied && !interaction.deferred;
    if (fresh)
        interaction.__answering = true;
    // If the timer got there first, wait for its defer to land before choosing a path.
    if (interaction.__pendingDefer)
        await interaction.__pendingDefer;
    if (interaction.replied)
        return interaction.followUp(privateBody(body, privately));
    if (interaction.deferred) {
        /**
         * A deferred reply is created without the Components V2 flag, and Discord
         * will not let that flag be added on an edit — so a container goes out as
         * a follow-up instead.
         *
         * IMPORTANT: Discord treats the *first* follow-up after a defer as an edit
         * of the "thinking…" placeholder: no new message is created, the
         * placeholder simply becomes the reply. This used to call deleteReply()
         * straight after, which deleted the placeholder — i.e. the reply that had
         * just been sent. Any command slow enough to be deferred (image renders,
         * lookups) answered and then vanished. The placeholder is now only removed
         * when the follow-up demonstrably landed as a separate message.
         */
        if (isComponentsV2(body)) {
            try {
                const sent = await interaction.followUp(privateBody(body, privately));
                const placeholder = await interaction.fetchReply().catch(() => null);
                const separate = Boolean(placeholder && sent?.id && placeholder.id !== sent.id);
                if (separate)
                    await interaction.deleteReply().catch(() => undefined);
                return editable(interaction, sent, separate);
            }
            catch (err) {
                logger.error({ err }, 'could not send a container reply');
                // Fall back to something the person can actually see.
                await interaction.editReply({
                    content: 'That command could not be displayed. This has been logged.',
                }).catch(() => undefined);
                return null;
            }
        }
        return editable(interaction, await interaction.editReply(body));
    }
    try {
        await interaction.reply(privateBody(body, privately));
    }
    catch (err) {
        // Lost a race with the slow-command defer: answer through the deferred path.
        if (isAlreadyAcknowledged(err) && (interaction.deferred || interaction.replied))
            return respond(interaction, body, privately);
        throw err;
    }
    return editable(interaction, await interaction.fetchReply().catch(() => null));
}
/**
 * Wraps an interaction's reply so `.edit()` always routes through editReply.
 *
 * Commands routinely do `const reply = await ctx.send(...)` then
 * `reply.edit(...)`. Calling `.edit()` on the raw Message object works in a
 * server but fails in a DM the bot does not own — Discord refuses to let it
 * touch the message directly, even though the bot authored it. Editing an
 * interaction response has to go through the interaction, so that is what
 * this guarantees, whatever the fetch returned.
 */
function editable(interaction, message, viaWebhook = false) {
    // Edits go through the same card conversion, so `reply.edit('Done')` on a
    // card stays a card and `reply.edit({ components })` keeps its text.
    const edit = (payload) => {
        const opts = typeof payload === 'string' ? { content: payload } : payload;
        const next = markEditing(message ? prepareEdit(message, opts) : toV2(opts), message);
        // A follow-up that is not the original response has to be edited by id.
        if (viaWebhook && message?.id)
            return interaction.webhook.editMessage(message.id, next);
        return interaction.editReply(next);
    };
    if (!message)
        return { edit };
    // Keep the real message for anything that reads it, but override edit.
    return new Proxy(message, {
        get(target, prop, receiver) {
            if (prop === 'edit')
                return edit;
            return Reflect.get(target, prop, receiver);
        },
    });
}
/**
 * A short "done" or "heads up" with nothing else to it goes out as one line of text with its icon, not a card
 * (hesis, 2026-12-01, showing heist's DevEx reply: "not everything has to be an embed. Make simple things just text
 * with icons"). Anything with a title, fields, a picture or buttons, or longer than a few lines, stays a card, and so
 * does every reply in a server that chose classic embeds.
 */
function simple(description, extra) {
    if (typeof description !== 'string' || !description.trim())
        return false;
    if (Object.keys(extra ?? {}).some((k) => extra[k] !== undefined))
        return false;
    return description.length <= 400 && description.split('\n').length <= 4;
}
export class Context {
    client;
    source;
    args;
    path;
    guildConfig;
    userConfig;
    constructor(client, 
    /** Where the command came from. Commands should use the helpers, not this. */
    source, 
    /** Words after the resolved command path. `,vc limit 5` → ['5']. */
    args, 
    /** Full dotted path of what actually ran: "voice.limit". */
    path, guildConfig, userConfig) {
        this.client = client;
        this.source = source;
        this.args = args;
        this.path = path;
        this.guildConfig = guildConfig;
        this.userConfig = userConfig;
    }
    /**
     * Private replies (`/settings`): on slash, answers are only shown to the person. Commands whose reply is
     * meant for everyone (polls, would-you-rather) set `publicReply` and are left alone.
     */
    get privately() {
        return !this.message && Boolean(this.userConfig?.ghostMode) && !this.publicReply;
    }
    /** True when invoked as a slash command rather than typed with the prefix. */
    get isSlash() { return !(this.source instanceof Message); }
    /** The invoking message, or null for slash commands. */
    get message() {
        return this.source instanceof Message ? this.source : null;
    }
    get interaction() {
        return this.source instanceof Message ? null : this.source;
    }
    get guild() { return this.source.guild; }
    /**
     * Key for anything stored per server. In a DM there is no server, so the
     * user's own id is used instead — economy and similar features then work in
     * DMs with a balance that is genuinely theirs rather than crashing on a
     * missing guild.
     */
    get scopeId() { return this.source.guild?.id ?? `dm-${this.author.id}`; }
    /** True when there is no server around this command. */
    get inDM() { return !this.source.guild; }
    /**
     * The image attached to this command, however it arrived.
     *
     * A prefix command carries attachments on the message. A slash command
     * carries them as an option, and `this.message` is null — which is why
     * attaching a file to a slash command silently did nothing.
     */
    attachment(name = 'image') {
        const message = this.message;
        if (message) {
            const found = message.attachments.find((a) => a.contentType?.startsWith('image/'))
                ?? message.attachments.first();
            return found ? { url: found.url, name: found.name } : null;
        }
        const interaction = this.interaction;
        if (!interaction?.isChatInputCommand())
            return null;
        // Try the named option, then any attachment option at all.
        const direct = interaction.options.getAttachment(name, false);
        const any = direct ?? interaction.options.data
            .flatMap((o) => o.options ?? [o])
            .flatMap((o) => o.options ?? [o])
            .find((o) => o.attachment)?.attachment ?? null;
        return any ? { url: any.url, name: any.name } : null;
    }
    /**
     * { user, guild, any }: whether the person running this, or this server, has bounty Premium.
     * Asked once per command run; commands use it to add premium extras.
     */
    premium() {
        this.__premium ??= import('./premiumgate.js').then((m) => m.premiumOf(this.author.id, this.guild?.id ?? null));
        return this.__premium;
    }
    get channel() { return this.source.channel; }
    get author() { return this.source instanceof Message ? this.source.author : this.source.user; }
    get member() { return this.source.member; }
    get me() { return this.guild.members.me; }
    get brand() {
        return {
            guildConfig: this.guildConfig,
            userConfig: this.userConfig,
            author: { name: this.author.username, iconURL: this.author.displayAvatarURL({ size: 64 }) },
        };
    }
    embed(opts) {
        return buildEmbed(this.brand, opts);
    }
    /**
     * Reply without pinging, and always return a Message so callers can edit it
     * afterwards. Slash replies are fetched back for the same reason.
     */
    /**
     * Sends a reply. In a DM the returned message may be null, because Discord
     * will not always hand it back — treat the return value as optional.
     */
    async send(opts) {
        // A lookup card with a picture strip to draw (modules/lookups/lookupcard.js); falls back to its text version.
        if (opts?.__strip)
            opts = await import('../modules/lookups/lookupcard.js').then((m) => m.finishStrip(opts));
        const payload = 'tone' in opts || 'description' in opts || 'title' in opts
            ? { embeds: [this.embed(opts)] }
            : opts;
        // Converted here rather than at send time, so a deferred slash reply
        // knows up front that it is a card (see respond()).
        // A server on classic embeds (`customise cards embeds`) keeps embeds as embeds, and a card built by hand
        // becomes embeds here already, so a deferred reply takes the ordinary edit path (see respond()).
        const base = { ...payload, allowedMentions: { repliedUser: false, parse: [] } };
        const body = isClassic(this.guild?.id) ? toClassic(base, { colour: classicColour(this.guild.id) }) : toV2(base);
        const message = this.message;
        if (message)
            return message.reply(body);
        const interaction = this.interaction;
        return respond(interaction, body, this.privately);
    }
    /**
     * A short text reply — an 8ball answer, a coinflip. It still goes out as
     * a slim sky-blue card, so nothing Bounty says looks like plain chat.
     */
    async reply(content) {
        const body = isClassic(this.guild?.id)
            ? { embeds: [this.embed({ description: content.slice(0, 4096) })], allowedMentions: { repliedUser: false, parse: [] } }
            : toV2({ content: content.slice(0, 2000), allowedMentions: { repliedUser: false, parse: [] } });
        const message = this.message;
        if (message)
            return message.reply(body);
        const interaction = this.interaction;
        return respond(interaction, body, this.privately);
    }
    /**
     * Plain text, like a person typing: no card and no embed (hesis, 2026-11-27: "make fun commands mostly in text
     * not embeds"). For jokes, meters and one-liners; anything with settings or a list still goes through send().
     * Nobody is pinged by it. `files` attaches files to the same message (the `,bitches` GIF).
     */
    async say(content, { files } = {}) {
        const body = { content: String(content ?? '').slice(0, 2000) || '\u200b', plain: true, allowedMentions: { repliedUser: false, parse: [] } };
        if (files?.length)
            body.files = files;
        const message = this.message;
        if (message)
            return message.reply(body);
        return respond(this.interaction, body, this.privately);
    }
    ok(description, extra = {}) {
        return simple(description, extra) && !isClassic(this.guild?.id)
            ? this.say(`${GLYPH.success}${description}`)
            : this.send({ tone: 'success', description, ...extra });
    }
    warn(description, extra = {}) {
        return simple(description, extra) && !isClassic(this.guild?.id)
            ? this.say(`${GLYPH.warn}${description}`)
            : this.send({ tone: 'warn', description, ...extra });
    }
    /* ------------------------------------------------------ arg resolution */
    /** `,ban @user`, `,ban 1234567890`, `,ban name#0`, `,ban partial name`. */
    async resolveMember(index = 0, { required = true, fallbackToAuthor = false } = {}) {
        const raw = this.args[index];
        // In a DM (or a user-installed command outside bounty's servers) there are no members, only
        // users. The commands that work there get a stand-in with the same everyday fields; before,
        // naming anyone in a DM crashed with "Something broke".
        if (!this.guild) {
            if (!raw)
                return fallbackToAuthor ? asMember(this.author) : required ? (() => { throw new UsageError('Name someone.'); })() : null;
            const user = await this.resolveUser(index, { fallbackToAuthor }).catch((err) => {
                if (required)
                    throw err;
                return null;
            });
            return user ? asMember(user) : null;
        }
        if (!raw) {
            if (fallbackToAuthor)
                return this.member;
            if (required)
                throw new UsageError('Name a member.', `Example: ${this.guildConfig.prefix}${this.path.replace(/\./g, ' ')} @user`);
            return null;
        }
        // Typed commands carry resolved mentions; slash commands do not.
        const mention = this.message?.mentions.members?.first();
        if (mention && raw.includes(mention.id))
            return mention;
        const id = raw.match(/^<@!?(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
        if (id) {
            const fetched = await this.guild.members.fetch(id).catch(() => null);
            if (fetched)
                return fetched;
            if (required)
                throw new NotFoundError(`No member with ID \`${id}\` is in this server.`);
            return null;
        }
        const query = raw.toLowerCase();
        const results = await this.guild.members.fetch({ query: raw, limit: 5 }).catch(() => null);
        const match = results?.find((m) => m.user.username.toLowerCase() === query ||
            m.displayName.toLowerCase() === query) ?? results?.first();
        if (!match && required)
            throw new NotFoundError(`No member matched \`${clip(raw)}\`.`);
        return match ?? null;
    }
    /** Resolves users who may have left the server, for lookups. */
    async resolveUser(index = 0, { fallbackToAuthor = true } = {}) {
        const raw = this.args[index];
        if (!raw) {
            if (fallbackToAuthor)
                return this.author;
            throw new UsageError('Name a user.');
        }
        const id = raw.match(/^<@!?(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
        if (id) {
            const user = await this.client.users.fetch(id, { force: false }).catch(() => null);
            if (!user)
                throw new NotFoundError(`No Discord user has the ID \`${id}\`.`);
            return user;
        }
        // A name only means something inside a server.
        if (!this.guild) {
            const mentioned = this.message?.mentions?.users?.first?.();
            if (mentioned)
                return mentioned;
            throw new UsageError('In a DM, name someone with an @mention or their user ID.');
        }
        const member = await this.resolveMember(index, { required: true });
        return member.user;
    }
    async resolveRole(index = 0) {
        const raw = this.args[index];
        if (!this.guild)
            throw new UsageError('Roles only exist in a server.');
        if (!raw)
            throw new UsageError('Name a role.');
        const id = raw.match(/^<@&(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
        const role = id
            ? this.guild.roles.cache.get(id) ?? await this.guild.roles.fetch(id).catch(() => null)
            : this.guild.roles.cache.find((r) => r.name.toLowerCase() === raw.toLowerCase());
        if (!role)
            throw new NotFoundError(`No role matched \`${clip(raw)}\`.`);
        return role;
    }
    /** Everything from `index` onwards, joined. For reasons and names. */
    rest(index = 0) {
        return this.args.slice(index).join(' ').trim();
    }
}
/**
 * A user dressed as a server member, for commands run in a DM: no roles, no nickname, no server
 * avatar, no permissions. Enough for balances, avatars and profiles.
 */
export function asMember(user) {
    if (!user)
        return null;
    return {
        id: user.id, user, guild: null, partial: true, nickname: null, avatar: null, joinedAt: null, joinedTimestamp: null,
        premiumSince: null, premiumSinceTimestamp: null, communicationDisabledUntilTimestamp: null, pending: false,
        displayName: user.globalName ?? user.username, displayHexColor: '#000000', displayColor: 0, presence: null,
        roles: { cache: new Map(), highest: null, color: null, hoist: null, icon: null },
        permissions: { has: () => false, toArray: () => [], missing: (list) => [list].flat() },
        displayAvatarURL: (o) => user.displayAvatarURL(o), avatarURL: () => null, bannerURL: () => null,
        toString: () => `<@${user.id}>`, send: (o) => user.send(o), fetch: async function () { return this; },
    };
}
/* ------------------------------------------------------------- parsers */
const DURATION_UNITS = {
    s: 1000, sec: 1000, secs: 1000, m: 60_000, min: 60_000, mins: 60_000,
    h: 3_600_000, hr: 3_600_000, hrs: 3_600_000, d: 86_400_000, day: 86_400_000,
    days: 86_400_000, w: 604_800_000, wk: 604_800_000,
};
/** "10m", "1h30m", "2d" → milliseconds. Returns null on nonsense. */
export function parseDuration(input) {
    const matches = input.toLowerCase().matchAll(/(\d+)\s*([a-z]+)/g);
    let total = 0;
    let found = false;
    for (const [, amount, unit] of matches) {
        const factor = DURATION_UNITS[unit];
        if (!factor)
            return null;
        total += Number(amount) * factor;
        found = true;
    }
    return found ? total : null;
}
/** Accepts "#ff0055", "ff0055", "f05" and the named brand colours. */
export function parseHex(input) {
    const named = Colors[input.replace(/^\w/, (c) => c.toUpperCase())];
    if (typeof named === 'number')
        return named;
    let hex = input.replace(/^#/, '').trim();
    if (/^[0-9a-f]{3}$/i.test(hex))
        hex = hex.split('').map((c) => c + c).join('');
    if (!/^[0-9a-f]{6}$/i.test(hex))
        return null;
    return Number.parseInt(hex, 16);
}
const clip = (s, n = 40) => (s.length > n ? `${s.slice(0, n)}…` : s).replace(/`/g, "'");
export const defineCommand = (command) => command;
/** Convenience for permission checks inside handlers. */
export const has = (member, perm) => member.permissions.has(perm) || member.permissions.has(PermissionsBitField.Flags.Administrator);
//# sourceMappingURL=command.js.map