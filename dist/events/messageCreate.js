/**
 * The prefix dispatcher.
 *
 * Order matters: every rejection below the fold costs a Redis round trip, so
 * bots, DMs and non-prefixed chatter are dropped on in-memory checks first.
 * On a busy shard this path runs thousands of times a minute.
 */
import { replyHidden } from '../core/peek.js';
import { Events, MessageFlags, PermissionsBitField } from 'discord.js';
import { Context } from '../core/command.js';
import { toV2 } from '../core/v2.js';
import { describeSubcommands } from '../core/registry.js';
import { isDMSafe, runPipeline } from '../core/middleware.js';
import { mayUseBounty, gateText } from '../core/gate.js';
import { emoji } from '../core/emoji.js';
import { describeError } from '../core/errors.js';
import { getGuildAliases, getGuildConfig, getUserConfig } from '../db/index.js';
import { logger } from '../core/logger.js';
import { key, redis } from '../core/cache.js';
import { humanDuration } from '../core/branding.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../core/emoji.js';
import { answerWithTag } from '../modules/utility/tags.js';
/** A stand-in guild config for DMs. */
function dmGuildConfig() {
    return {
        id: 'dm', prefix: ',', embedColor: '272727', footerText: null, footerIconUrl: null,
        timestampStyle: 'relative', locale: 'en-GB', premiumUntil: null, blacklisted: false,
        blacklistReason: null, disabledModules: [], commandOverrides: {},
        joinedAt: new Date(), updatedAt: new Date(),
    };
}
/** True when every node in the chain is safe to run without a server. */
export function registerMessageDispatcher(client) {
    client.on(Events.MessageCreate, async (message) => {
        if (message.author.bot)
            return;
        if (!message.content)
            return;
        // Independent of the command pipeline: plain chat should still clear
        // your own AFK flag and warn people pinging someone who is away.
        await checkAfk(message).catch((err) => logger.error({ err, guildId: message.guildId }, 'afk check failed'));
        try {
            await dispatch(client, message);
        }
        catch (err) {
            // Anything reaching here escaped the inner boundary — log, never crash.
            logger.error({ err, guildId: message.guildId }, 'dispatcher failure');
        }
    });
}
/**
 * AFK: two independent checks on every message.
 *
 *  1. The author had themselves marked AFK — clear it and welcome them back,
 *     however they typed (a command counts as "you're active again" too).
 *  2. The message @-mentions someone who is currently AFK — let the sender
 *     know, once per mentioned user, without also pinging them again.
 *
 * Both read/write the same Redis key the `/afk` command sets, so there is
 * nothing to keep in sync by hand.
 */
async function checkAfk(message) {
    if (!message.inGuild())
        return;
    const guildId = message.guild.id;
    const ownKey = key.afk(guildId, message.author.id);
    const own = await redis.get(ownKey).catch(() => null);
    if (own) {
        await redis.del(ownKey).catch(() => undefined);
        const data = JSON.parse(own);
        await message.reply({
            content: `${faIcon('hello')} Welcome back — you were away for **${humanDuration(Date.now() - data.since)}**.`,
            allowedMentions: { repliedUser: false, parse: [] },
        }).catch(() => undefined);
        return;
    }
    if (!message.mentions.users.size)
        return;
    const notices = [];
    for (const user of message.mentions.users.values()) {
        if (user.bot || user.id === message.author.id)
            continue;
        const raw = await redis.get(key.afk(guildId, user.id)).catch(() => null);
        if (!raw)
            continue;
        const data = JSON.parse(raw);
        notices.push(`${emoji('info')} **${user.username}** is AFK: ${data.reason} — away for ${humanDuration(Date.now() - data.since)}`);
        if (notices.length >= 3)
            break; // enough context without turning into a wall of text
    }
    if (notices.length) {
        await message.reply({
            content: notices.join('\n'),
            allowedMentions: { repliedUser: false, parse: [] },
        }).catch(() => undefined);
    }
}
async function dispatch(client, message) {
    // In a DM there is no guild, so use a default config and skip guild-only
    // checks. dmSafe commands still run; anything needing a server rejects
    // cleanly inside the pipeline.
    const inDM = !message.inGuild();
    const guildConfig = inDM ? dmGuildConfig() : await getGuildConfig(message.guildId);
    const prefix = resolvePrefix(message, guildConfig.prefix, client.user.id);
    if (!prefix)
        return;
    const body = message.content.slice(prefix.length);
    // Bare mention is a prefix probe: answer it, cheaply.
    if (!body.trim()) {
        if (prefix.startsWith('<@')) {
            await message.reply({
                content: `My prefix here is \`${guildConfig.prefix}\`.`,
                allowedMentions: { repliedUser: false },
            }).catch(() => undefined);
        }
        return;
    }
    const aliases = inDM ? new Map() : await getGuildAliases(message.guildId);
    const resolved = client.commands.resolve(body, aliases);
    if (!resolved) {
        // Not a command: maybe one of this server's tags (`,rules`).
        if (!inDM && message.channel.permissionsFor(message.guild.members.me)?.has(PermissionsBitField.Flags.SendMessages))
            await answerWithTag(message, body);
        return;
    }
    // Members-only: a typed command cannot be hidden, so the notice removes itself.
    if (!(await mayUseBounty(client, message.author.id))) {
        const canSay = inDM || message.channel.permissionsFor(message.guild.members.me)?.has(PermissionsBitField.Flags.SendMessages);
        if (canSay) {
            const notice = await message.reply({ content: gateText(), allowedMentions: { repliedUser: false } }).catch(() => null);
            if (notice)
                setTimeout(() => notice.delete().catch(() => undefined), 12_000).unref();
        }
        return;
    }
    // Only DM-safe commands run in a DM; everything else needs a server.
    if (inDM && !isDMSafe(resolved.chain)) {
        await message.reply({
            content: 'That command only works in a server.',
            allowedMentions: { repliedUser: false },
        }).catch(() => undefined);
        return;
    }
    // In a guild, Bounty must be able to answer in this channel.
    if (!inDM) {
        const channelPerms = message.channel.permissionsFor(message.guild.members.me);
        if (!channelPerms?.has(PermissionsBitField.Flags.SendMessages))
            return;
    }
    const userConfig = await getUserConfig(message.author.id);
    const ctx = new Context(client, message, resolved.args, resolved.path, guildConfig, userConfig);
    const started = process.hrtime.bigint();
    try {
        await runPipeline(ctx, resolved);
        // Counted as soon as it starts, for rival.cx/stats and `/settings usage` (hesis, 2026-11-28: "make bounty's
        // live stats of commands register prefix as well"): a long command shows at once, and a typed command that ends
        // in an error message (a mistyped argument, far commoner typed than with slash) still ran. Refusals before this
        // (cooldown, permissions, members-only) do not count. core/slash.js counts slash commands the same way.
        client.usage?.note(message.author.id, resolved.path);
        if (!resolved.command.execute) {
            // A group invoked bare lists its children rather than failing silently.
            await ctx.send({
                title: `${guildConfig.prefix}${resolved.command.name}`,
                description: describeSubcommands(resolved.command, guildConfig.prefix)
                    || 'That command has no subcommands configured.',
            });
            return;
        }
        await resolved.command.execute(ctx);
        logger.debug({
            path: resolved.path,
            guildId: message.guildId,
            ms: Number(process.hrtime.bigint() - started) / 1e6,
        }, 'command executed');
    }
    catch (err) {
        await reportError(ctx, err, resolved.path);
    }
}
/**
 * Guild prefix, a bare mention, or a mention followed by the command. A user
 * who forgets the prefix can always fall back to pinging the bot.
 */
function resolvePrefix(message, guildPrefix, botId) {
    const mention = new RegExp(`^<@!?${botId}>\\s*`).exec(message.content);
    if (mention)
        return mention[0];
    if (message.content.startsWith(guildPrefix))
        return guildPrefix;
    return null;
}
export async function reportError(ctx, err, path) {
    // Already answered (e.g. the premium card); nothing more to say.
    if (err?.handled)
        return;
    const described = describeError(err);
    if (described.internal) {
        logger.error({
            err, traceId: described.traceId, path,
            guildId: ctx.guild?.id ?? null, userId: ctx.author.id,
        }, 'command error');
    }
    /**
     * Errors are a plain message, not an embed.
     *
     * A boxed embed gives a mistyped command the same visual weight as a
     * giveaway, which is backwards — a correction should be quiet and quick to
     * read, then scroll away.
     */
    const icon = described.tone === 'danger' ? emoji('cross2_red') : emoji('warn2_amber');
    const lines = [
        `${icon} **${described.heading}** — ${described.message}`,
        described.hint ? `-# ${described.hint}` : null,
        described.traceId ? `-# trace \`${described.traceId}\`` : null,
    ].filter(Boolean).join('\n');
    /**
     * Errors are private to whoever ran the command.
     *
     *  - Slash command: an ephemeral reply, only the user sees it.
     *  - Prefix command in a server: Discord has no hidden replies to normal messages, so a short reply with a
     *    "Show me" button goes in the chat, and the button shows the note to them alone (core/peek.js; hesis,
     *    2026-11-28: "instead of DM'ing someone to check usage it sends a hidden message in that chat"). It used to
     *    go to their DMs. If bounty cannot write in the channel, it tries their DMs, then a cross on their message.
     *  - Prefix command in a DM: right there.
     */
    const interaction = ctx.interaction;
    if (interaction) {
        const body = toV2({
            content: lines.slice(0, 2000),
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] },
        });
        try {
            if (interaction.replied) {
                await interaction.followUp(body);
            }
            else if (interaction.deferred) {
                // A deferred reply is a public "thinking…" placeholder. Remove it,
                // then send the error as a hidden follow-up.
                await interaction.deleteReply().catch(() => undefined);
                await interaction.followUp(body);
            }
            else {
                await interaction.reply(body);
            }
        }
        catch {
            // The token is gone or the channel was deleted. Nothing more to do.
        }
        return;
    }
    const message = ctx.message;
    const note = { content: lines.slice(0, 2000), allowedMentions: { parse: [] } };
    if (!message?.guildId) {
        await message?.reply({ ...note, allowedMentions: { parse: [], repliedUser: false } }).catch(() => undefined);
        return;
    }
    if (await replyHidden(message, { title: described.heading, tone: described.tone === 'danger' ? 'danger' : 'warn', body: note }))
        return;
    try {
        await ctx.author.send(note);
    }
    catch {
        await message.react('❌').catch(() => undefined);
    }
}
//# sourceMappingURL=messageCreate.js.map