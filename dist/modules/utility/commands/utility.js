/**
 * Roles and general utility.
 *
 * Snipes live in Redis with a TTL rather than a table — nobody needs the
 * message someone deleted last Tuesday, and a table would grow forever.
 */
import { AttachmentBuilder, PermissionFlagsBits, PermissionsBitField, version as djsVersion } from 'discord.js';
import { fileURLToPath } from 'node:url';
/**
 * The support server's QR code, sticker-sized (hesis, 2026-12-04: "big enough to scan but it's too big"): 174 px
 * with a rounded white edge, so Discord shows it small instead of stretching it. The full-size picture is
 * assets/brand/support-qr.png (the same one as on rival.cx's talking cat).
 */
const SUPPORT_QR = fileURLToPath(new URL('../../../../assets/brand/support-qr-sticker.png', import.meta.url));
import { GATE_INVITE_URL } from '../../../core/gate.js';
import { eq } from 'drizzle-orm';
import { defineCommand, parseHex, parseDuration } from '../../../core/command.js';
import { assertRoleEditable } from '../../../core/middleware.js';
import { UsageError } from '../../../core/errors.js';
import { db, invalidateGuild, invalidateUser, schema } from '../../../db/index.js';
import { key, redis } from '../../../core/cache.js';
import { flatten, buildHelpClassic, buildHelpHome, buildHelpList } from './browser.js';
import { card, chosenAccent, statBlock, stat } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { humanDuration, ts } from '../../../core/branding.js';
import { clearSnipes, editKey, reactionKey, KEEP } from '../snipes.js';
import { addShortcuts } from '../../../core/registry.js';
import { PURGE_MAX, purgeMatching } from '../../moderation/commands/purge.js';
import { renderBotInfo, newBotInfoToken, keepBotInfoLive } from '../botinfo.js';
import { roleMenu } from '../../aesthetic/rolemenus.js';
import { roleRestore } from '../../moderation/rolerestore.js';
import { blockedText, guardBlocks } from '../../moderation/roleguard.js';
import { listPanel, readReminder, setCard, setReminder, zoneOf } from '../reminders.js';
import { refreshCardStyle } from '../cardstyle-store.js';
/* --------------------------------------------------------------- roles */
export const role = defineCommand({
    name: 'role',
    aliases: ['r'],
    module: 'Aesthetic',
    description: 'Give, take and edit roles',
    usage: 'role <user> <role>',
    userPermissions: [PermissionFlagsBits.ManageRoles],
    botPermissions: [PermissionFlagsBits.ManageRoles],
    execute: async (ctx) => {
        const member = await ctx.resolveMember(0);
        ctx.args.shift();
        const target = await ctx.resolveRole(0);
        assertRoleEditable(ctx.member, target.id);
        const had = member.roles.cache.has(target.id);
        if (!had)
            await refuseGuarded(ctx, target.id);
        await member.roles[had ? 'remove' : 'add'](target, `By ${ctx.author.tag}`);
        return ctx.ok(had ? `Took ${target} from ${member}.` : `Gave ${target} to ${member}.`);
    },
    subcommands: {
        create: {
            name: 'create', aliases: ['make', 'new'], module: 'Aesthetic',
            description: 'Create a role',
            usage: 'role create <name>',
            execute: async (ctx) => {
                const name = ctx.rest();
                if (!name)
                    throw new UsageError('Give the role a name.');
                const created = await ctx.guild.roles.create({ name: name.slice(0, 100), reason: `By ${ctx.author.tag}` });
                return ctx.ok(`Created ${created}.`);
            },
        },
        delete: {
            name: 'delete', aliases: ['remove'], module: 'Aesthetic',
            description: 'Delete a role',
            usage: 'role delete <role>',
            execute: async (ctx) => {
                const target = await ctx.resolveRole(0);
                assertRoleEditable(ctx.member, target.id);
                const name = target.name;
                await target.delete(`By ${ctx.author.tag}`);
                return ctx.ok(`Deleted **${name}**.`);
            },
        },
        color: {
            name: 'color', aliases: ['colour', 'rcolor'], module: 'Aesthetic',
            description: 'Recolour a role',
            usage: 'role color <role> <hex>',
            examples: ['role color @VIP #ff0055'],
            execute: async (ctx) => {
                const target = await ctx.resolveRole(0);
                assertRoleEditable(ctx.member, target.id);
                const colour = parseHex(ctx.args[1] ?? '');
                if (colour === null)
                    throw new UsageError('Give a hex colour like `#ff0055`.');
                await target.setColor(colour, `By ${ctx.author.tag}`);
                return ctx.ok(`${target} is now \`${target.hexColor}\`.`);
            },
        },
        icon: {
            name: 'icon', aliases: ['ricon'], module: 'Aesthetic',
            description: 'Set a role icon from an emoji or image link',
            usage: 'role icon <role> <emoji|url>',
            execute: async (ctx) => {
                const target = await ctx.resolveRole(0);
                assertRoleEditable(ctx.member, target.id);
                if (ctx.guild.premiumTier < 2) {
                    throw new UsageError('Role icons need boost level 2.');
                }
                const raw = ctx.args[1];
                if (!raw)
                    throw new UsageError('Give an emoji or an image link.');
                const custom = raw.match(/<(a)?:\w+:(\d+)>/);
                const icon = custom
                    ? `https://cdn.discordapp.com/emojis/${custom[2]}.${custom[1] ? 'gif' : 'png'}`
                    : raw;
                await target.setIcon(icon, `By ${ctx.author.tag}`);
                return ctx.ok(`Updated ${target}'s icon.`);
            },
        },
        rename: {
            name: 'rename', aliases: ['name'], module: 'Aesthetic',
            description: 'Rename a role',
            usage: 'role rename <role> <name>',
            execute: async (ctx) => {
                const target = await ctx.resolveRole(0);
                assertRoleEditable(ctx.member, target.id);
                const name = ctx.rest(1);
                if (!name)
                    throw new UsageError('Give the new name.');
                await target.setName(name.slice(0, 100), `By ${ctx.author.tag}`);
                return ctx.ok(`Renamed to **${target.name}**.`);
            },
        },
        hoist: {
            name: 'hoist', aliases: ['display'], module: 'Aesthetic',
            description: 'Show or hide a role separately in the member list',
            usage: 'role hoist <role>',
            execute: async (ctx) => {
                const target = await ctx.resolveRole(0);
                assertRoleEditable(ctx.member, target.id);
                await target.setHoist(!target.hoist);
                return ctx.ok(`${target} is ${target.hoist ? 'shown separately' : 'no longer separated'}.`);
            },
        },
        mentionable: {
            name: 'mentionable', aliases: ['mention'], module: 'Aesthetic',
            description: 'Let anyone ping a role, or stop them',
            usage: 'role mentionable <role>',
            execute: async (ctx) => {
                const target = await ctx.resolveRole(0);
                assertRoleEditable(ctx.member, target.id);
                await target.setMentionable(!target.mentionable);
                return ctx.ok(`${target} is ${target.mentionable ? 'now' : 'no longer'} mentionable.`);
            },
        },
        all: {
            name: 'all', aliases: ['everyone'], module: 'Aesthetic',
            description: 'Give a role to every member',
            usage: 'role all <role>',
            userPermissions: [PermissionFlagsBits.Administrator],
            cooldown: { uses: 1, windowMs: 300_000, scope: 'guild' },
            execute: async (ctx) => roleMany(ctx, () => true, 'everyone'),
        },
        humans: {
            name: 'humans', module: 'Aesthetic',
            description: 'Give a role to every person, skipping bots',
            usage: 'role humans <role>',
            userPermissions: [PermissionFlagsBits.Administrator],
            cooldown: { uses: 1, windowMs: 300_000, scope: 'guild' },
            execute: async (ctx) => roleMany(ctx, (m) => !m.user.bot, 'every person'),
        },
        bots: {
            name: 'bots', module: 'Aesthetic',
            description: 'Give a role to every bot',
            usage: 'role bots <role>',
            userPermissions: [PermissionFlagsBits.Administrator],
            cooldown: { uses: 1, windowMs: 300_000, scope: 'guild' },
            execute: async (ctx) => roleMany(ctx, (m) => m.user.bot, 'every bot'),
        },
    },
});
/** Role guard: say no before giving a protected or quarantined role, instead of giving it and taking it back. */
async function refuseGuarded(ctx, roleId) {
    const blocked = await guardBlocks(ctx.guild, ctx.author.id, [roleId]).catch(() => []);
    if (blocked.length)
        throw new UsageError(blockedText(blocked), 'The server owner decides who can hand it out, with `,roleguard`.');
}
async function roleMany(ctx, predicate, label) {
    const target = await ctx.resolveRole(0);
    assertRoleEditable(ctx.member, target.id);
    await refuseGuarded(ctx, target.id);
    const members = await ctx.guild.members.fetch();
    const todo = members.filter((m) => predicate(m) && !m.roles.cache.has(target.id));
    if (!todo.size)
        return ctx.ok(`${label} already has ${target}.`);
    const notice = await ctx.warn(`Adding ${target} to ${todo.size} members. This takes about ${humanDuration(todo.size * 400)}.`);
    let done = 0;
    for (const member of todo.values()) {
        const ok = await member.roles.add(target, `Mass role by ${ctx.author.tag}`)
            .then(() => true).catch(() => false);
        if (ok)
            done += 1;
    }
    await notice.edit(notice.embeds?.length
        ? { embeds: [ctx.embed({ tone: 'success', description: `Gave ${target} to ${done} members.` })] }
        : { content: `${emoji('check2')} Gave ${target} to ${done} members.` }).catch(() => undefined);
    return notice;
}
/** Reads entry `index` (1 = newest) of a snipe list, or explains why there is none. */
async function readSnipe(listKey, index, none) {
    const raw = await redis.lindex(listKey, index - 1).catch(() => null);
    if (!raw) {
        const total = await redis.llen(listKey).catch(() => 0);
        throw new UsageError(total === 1 ? "There is only 1 here." : total ? `There are only ${total} here. Try a number from 1 to ${total}.` : none);
    }
    return { snipe: JSON.parse(raw), total: await redis.llen(listKey).catch(() => 1) };
}
const snipeIndex = (ctx) => Math.min(Math.max(Number.parseInt(ctx.args[0] ?? '1', 10) || 1, 1), KEEP);
const byline = (snipe) => (snipe.authorName ? { name: snipe.authorName, iconURL: snipe.avatar } : null);

/** `,role menu …`: self-role menus (see ../../aesthetic/rolemenus.js). */
role.subcommands.menu = roleMenu;
/** `,role restore` / `,r restore`: roles back from before a ban (../../moderation/rolerestore.js). */
role.subcommands.restore = roleRestore;

export const snipe = defineCommand({
    name: 'snipe',
    aliases: ['s'],
    module: 'Utility',
    description: 'Show the last deleted message here',
    usage: 'snipe [number]',
    examples: ['snipe', 'snipe 3'],
    cooldown: { uses: 4, windowMs: 8000 },
    execute: async (ctx) => {
        const index = snipeIndex(ctx);
        const { snipe, total } = await readSnipe(key.snipe(ctx.channel.id), index, 'Nothing to snipe here. Deleted messages show up for two hours.');
        const extra = snipe.attachments.length > 1 ? `\n-# +${snipe.attachments.length - 1} more attachment${snipe.attachments.length > 2 ? 's' : ''}` : '';
        const stickers = snipe.stickers?.length ? `\n-# Sticker: ${snipe.stickers.join(', ')}` : '';
        return ctx.send({
            author: byline(snipe),
            description: (snipe.content || '*no text*') + stickers + extra,
            image: snipe.attachments[0],
            footer: `${index}/${total} · deleted`,
            fields: [{ name: 'Deleted', value: ts(snipe.deletedAt ?? Date.now()), inline: true }],
            timestamp: false,
        });
    },
    subcommands: {
        clear: {
            name: 'clear', aliases: ['c'], module: 'Utility',
            description: 'Clear deleted, edited and reaction snipes here',
            userPermissions: [PermissionFlagsBits.ManageMessages],
            execute: async (ctx) => {
                const n = await clearSnipes(ctx.channel.id);
                return ctx.ok(n ? `Cleared ${n} snipe${n === 1 ? '' : 's'} in this channel.` : 'There was nothing to clear here.');
            },
        },
        reaction: {
            name: 'reaction', aliases: ['reactions', 'r'], module: 'Utility',
            description: 'Show the last reaction someone removed here',
            usage: 'snipe reaction [number]',
            execute: async (ctx) => {
                const index = snipeIndex(ctx);
                const { snipe, total } = await readSnipe(reactionKey(ctx.channel.id), index, 'No removed reactions here.');
                return ctx.send({
                    description: `**${snipe.userName}** removed ${snipe.emoji} from [a message](${snipe.url}) ${ts(snipe.removedAt)}.`,
                    footer: `${index}/${total} · removed reaction`,
                    timestamp: false,
                });
            },
        },
    },
});
/** `snipe edit`: lives under snipe so /webhook fits in Discord's 100 slash commands; `,editsnipe` still works. */
const editsnipe = defineCommand({
    name: 'edit',
    aliases: ['edits', 'edited'],
    module: 'Utility',
    description: 'Show what an edited message said before',
    usage: 'snipe edit [number]',
    execute: async (ctx) => {
        const index = snipeIndex(ctx);
        const { snipe, total } = await readSnipe(editKey(ctx.channel.id), index, 'No recent edits here.');
        return ctx.send({
            author: byline(snipe),
            fields: [
                { name: 'Before', value: (snipe.content || '*empty*').slice(0, 1024) },
                { name: 'After', value: (snipe.edited || '*empty*').slice(0, 1024) },
            ],
            description: snipe.url ? `[Jump to message](${snipe.url})` : undefined,
            footer: `${index}/${total} · edited`,
            timestamp: false,
        });
    },
});
snipe.subcommands.edit = editsnipe;
addShortcuts({ cs: 'snipe clear', clearsnipe: 'snipe clear', clearsnipes: 'snipe clear', rs: 'snipe reaction', reactionsnipe: 'snipe reaction', editsnipe: 'snipe edit', es: 'snipe edit' });
/* ---------------------------------------------------------------- afk */
export const afk = defineCommand({
    name: 'afk',
    // AFK is per server: there is nobody to tell in a DM.
    dmSafe: false,
    module: 'Utility',
    description: 'Tell people you are away',
    usage: 'afk [reason]',
    execute: async (ctx) => {
        const reason = ctx.rest().slice(0, 200) || 'Away';
        await redis.set(key.afk(ctx.guild.id, ctx.author.id), JSON.stringify({ reason, since: Date.now() }), 'EX', 604_800).catch(() => undefined);
        return ctx.ok(`You are AFK: ${reason}`);
    },
});
/* -------------------------------------------------------- server config */
export const prefix = defineCommand({
    name: 'prefix',
    aliases: ['setprefix'],
    module: 'Utility',
    description: 'Change the command prefix here',
    usage: 'prefix <new>',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    execute: async (ctx) => {
        const wanted = ctx.args[0];
        if (!wanted)
            return ctx.send({ description: `The prefix here is \`${ctx.guildConfig.prefix}\`.` });
        if (wanted.length > 5)
            throw new UsageError('Keep the prefix to five characters or fewer.');
        await db.update(schema.guilds).set({ prefix: wanted, updatedAt: new Date() })
            .where(eq(schema.guilds.id, ctx.guild.id));
        await invalidateGuild(ctx.guild.id);
        return ctx.ok(`Prefix is now \`${wanted}\`. Pinging Rival always works too.`);
    },
});
export const embedcolor = defineCommand({
    name: 'embedcolor',
    dmSafe: true,
    aliases: ['accent'],
    module: 'Utility',
    description: 'Set the accent colour on Rival embeds',
    usage: 'embedcolor <hex>',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('The server colour is set in a server.', 'For your own colour anywhere, use `embedcolor me #hex`.');
        const raw = (ctx.args[0] ?? '').toLowerCase();
        // Back to bounty's own look: every card picks its colour again.
        if (['reset', 'default', 'clear'].includes(raw)) {
            await db.update(schema.guilds).set({ embedColor: '2B2D31', updatedAt: new Date() })
                .where(eq(schema.guilds.id, ctx.guild.id));
            await invalidateGuild(ctx.guild.id);
            await refreshCardStyle(ctx.guild.id);
            return ctx.ok('Back to rival\'s own colours.');
        }
        // Discord's own embed background, which hides the stripe down the side.
        const colour = ['invisible', 'none', 'seamless'].includes(raw)
            ? 0x2b2d31
            : parseHex(raw);
        if (colour === null) {
            throw new UsageError('Give a hex colour like `#B5BAC1`, or a name like `red`.', 'Or `reset` for rival\'s own colours.');
        }
        const hex = colour.toString(16).padStart(6, '0').toUpperCase();
        await db.update(schema.guilds).set({ embedColor: hex, updatedAt: new Date() })
            .where(eq(schema.guilds.id, ctx.guild.id));
        await invalidateGuild(ctx.guild.id);
        // Classic-embed servers keep the colour in memory too (core/cardstyle.js).
        await refreshCardStyle(ctx.guild.id);
        return ctx.ok(`Embeds are now \`#${hex}\`.`, { color: colour });
    },
    subcommands: {
        me: {
            name: 'me', aliases: ['personal'], module: 'Utility',
            description: 'Set your own accent, used wherever you run commands',
            userPermissions: [],
            execute: async (ctx) => {
                const raw = ctx.args[0];
                if (!raw || raw === 'none') {
                    await db.update(schema.users).set({ embedColor: null }).where(eq(schema.users.id, ctx.author.id));
                    await invalidateUser(ctx.author.id);
                    return ctx.ok('Your personal colour is cleared.');
                }
                const colour = parseHex(raw);
                if (colour === null)
                    throw new UsageError('Give a hex colour.');
                const hex = colour.toString(16).padStart(6, '0').toUpperCase();
                await db.update(schema.users).set({ embedColor: hex }).where(eq(schema.users.id, ctx.author.id));
                await invalidateUser(ctx.author.id);
                return ctx.ok(`Your embeds are now \`#${hex}\`.`, { color: colour });
            },
        },
    },
});
export const alias = defineCommand({
    name: 'alias',
    aliases: ['cmdalias'],
    module: 'Utility',
    description: 'Make your own command shortcuts',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    subcommands: {
        add: {
            name: 'add', aliases: ['create'], module: 'Utility',
            description: 'Point a shortcut at a command',
            usage: 'alias add <shortcut> <command>',
            examples: ['alias add avh avatarhistory', 'alias add cleanup purge bots 50'],
            execute: async (ctx) => {
                const shortcut = ctx.args[0]?.toLowerCase();
                const target = ctx.rest(1);
                if (!shortcut || !target)
                    throw new UsageError('Give the shortcut, then the command it runs.');
                if (ctx.client.commands.commands.has(shortcut)) {
                    throw new UsageError(`\`${shortcut}\` is already a real command.`);
                }
                await db.insert(schema.commandAliases)
                    .values({ guildId: ctx.guild.id, alias: shortcut, target, createdBy: ctx.author.id })
                    .onConflictDoUpdate({
                    target: [schema.commandAliases.guildId, schema.commandAliases.alias],
                    set: { target },
                });
                await invalidateGuild(ctx.guild.id);
                return ctx.ok(`\`${ctx.guildConfig.prefix}${shortcut}\` now runs \`${ctx.guildConfig.prefix}${target}\`.`);
            },
        },
        remove: {
            name: 'remove', aliases: ['delete'], module: 'Utility',
            description: 'Delete a shortcut',
            usage: 'alias remove <shortcut>',
            execute: async (ctx) => {
                const shortcut = ctx.args[0]?.toLowerCase();
                if (!shortcut)
                    throw new UsageError('Name the shortcut.');
                const deleted = await db.delete(schema.commandAliases)
                    .where(eq(schema.commandAliases.alias, shortcut)).returning();
                if (!deleted.length)
                    throw new UsageError(`No shortcut called \`${shortcut}\`.`);
                await invalidateGuild(ctx.guild.id);
                return ctx.ok(`Removed \`${shortcut}\`.`);
            },
        },
        list: {
            name: 'list', module: 'Utility',
            description: 'Show every shortcut in this server',
            execute: async (ctx) => {
                const rows = await db.select().from(schema.commandAliases)
                    .where(eq(schema.commandAliases.guildId, ctx.guild.id));
                if (!rows.length)
                    return ctx.warn('No shortcuts yet.');
                return ctx.send({
                    title: 'Command shortcuts',
                    description: rows.map((r) => `\`${ctx.guildConfig.prefix}${r.alias}\` → \`${r.target}\``).join('\n'),
                });
            },
        },
    },
});
/* --------------------------------------------------------------- meta */
export const ping = defineCommand({
    name: 'ping',
    dmSafe: true,
    aliases: ['latency'],
    module: 'Utility',
    description: 'Check how fast Rival is responding',
    execute: async (ctx) => {
        const started = Date.now();
        // Plain lines with icons (hesis, 2026-12-01: simple things are text, not cards).
        const reply = await ctx.say(`${emoji('loading')} Measuring…`);
        const lines = [
            `**Latency**: \`${Date.now() - started}ms\` 📶`,
            `**Gateway**: \`${Math.max(0, Math.round(ctx.client.ws.ping))}ms\``,
            `-# Up for ${humanDuration(ctx.client.uptime ?? 0)}`,
        ].join('\n');
        return reply?.edit ? reply.edit({ content: lines }).catch(() => ctx.say(lines)) : ctx.say(lines);
    },
});
const aboutCmd = defineCommand({
    name: 'info',
    dmSafe: true,
    aliases: ['about', 'botinfo', 'stats'],
    module: 'Utility',
    description: 'About rival',
    execute: async (ctx) => {
        const token = newBotInfoToken(ctx.author.id);
        const sent = await ctx.send(await renderBotInfo(ctx.client, 'about', token));
        keepBotInfoLive(ctx.client, sent, token);
        return sent;
    },
});
/** Another bot's command as people type it: a common prefix and a command word ("!play", "?ban", ".rank", "$bal"). */
const OTHER_PREFIX = /^[!?.$;+=%&,\-]\p{L}[\p{L}\p{N}_-]{0,30}(?:\s|$)/u;
const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Which messages `bot clear` deletes: commands people typed (bounty's prefix or a mention of bounty, or another bot's
 * prefix and a command word) and what bots sent. Kept: a webhook posting as someone (PluralKit, Tupperbox, feeds),
 * which is people's words, and a panel a bot put up on its own (buttons or menus, not an answer to anything: role
 * menus, ticket buttons, giveaways), which someone set up on purpose. Pinned messages stay too (purge's rule).
 */
export function commandClutter({ prefix, botId }) {
    const mine = new RegExp(`^(?:${escapeRegExp(prefix || ',')}[\\p{L}\\p{N}]|<@!?${botId}>)`, 'u');
    return (m) => {
        if (m.webhookId && m.author?.id === m.webhookId)
            return false;
        if (m.author?.bot) {
            const answer = Boolean(m.reference?.messageId || m.interactionMetadata || m.interaction);
            return answer || !m.components?.length;
        }
        const text = m.content ?? '';
        return mine.test(text) || OTHER_PREFIX.test(text);
    };
}
/**
 * `,bot clear` (`,bc`, `,botclear`; on slash `/purge commands`, so `/bot` does not take a 101st slot; hesis, 2026-11-28: "People want ,bc - ,bot clear which deletes all
 * commands sent in a channel, manage guild only"). Clears a channel of commands and bot replies from the last two
 * weeks (Discord will not bulk delete older ones), or only the most recent `amount` of them. `,bc` was `purge bots`
 * until then, which left the commands people typed behind.
 */
const botClear = {
    name: 'clear', aliases: ['clean', 'cleanup'], module: 'Utility', dmSafe: false,
    description: 'Delete the commands and bot replies in this channel',
    usage: 'bot clear [amount]',
    examples: ['bot clear', 'bc', 'bc 50'],
    optionHints: { amount: 'How many to delete at most. Leave empty for all of them from the last two weeks' },
    slashOptions: [{ name: 'amount', type: 'integer', description: 'How many to delete at most (empty: all of them from the last two weeks)', min: 1, max: PURGE_MAX }],
    userPermissions: [PermissionFlagsBits.ManageGuild],
    botPermissions: [PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ReadMessageHistory],
    cooldown: { uses: 2, windowMs: 15_000, scope: 'channel' },
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('That only works in a server channel.');
        const raw = String(ctx.args[0] ?? '').trim();
        const amount = raw ? Number.parseInt(raw, 10) : PURGE_MAX;
        if (!Number.isInteger(amount) || amount < 1 || amount > PURGE_MAX)
            throw new UsageError(`Give a number from 1 to ${PURGE_MAX}, or nothing to clear all of them.`, 'Example: `bc 50`');
        const clutter = commandClutter({ prefix: ctx.guildConfig?.prefix, botId: ctx.client.user.id });
        // Not this command's own reply: on slash, bounty's "thinking…" placeholder is in the channel already.
        const own = ctx.interaction?.id;
        const filter = (m) => !(own && (m.interactionMetadata?.id === own || m.interaction?.id === own)) && clutter(m);
        return purgeMatching(ctx, amount, filter, 'that were commands or bot replies');
    },
};
/** `/botinfo` (typed: `,bot info`, and `,about` / `,botinfo` still work) and `,bot clear` (`/purge commands`). */
export const bot = defineCommand({
    name: 'bot',
    dmSafe: true,
    module: 'Utility',
    description: 'About rival, and clearing commands out of a channel',
    subcommands: {
        info: aboutCmd,
        clear: botClear,
    },
});
addShortcuts({ about: 'bot info', botinfo: 'bot info', bc: 'bot clear', botclear: 'bot clear' });
/**
 * Developer-only: every server Bounty is in, largest first.
 *
 * This is not exposed to regular users — server names, sizes and join dates
 * for every other server the bot is in is exactly the kind of thing a
 * public multi-server bot should not hand to whoever asks. `developerOnly`
 * makes the dispatcher report "Unknown command" to anyone who isn't in
 * DEVELOPER_IDS, same as every other owner-only command.
 */
export const servers = defineCommand({
    name: 'servers',
    dmSafe: true,
    module: 'Utility',
    developerOnly: true,
    // Developer-only, so typed only: it should not take one of the 100 public slash commands.
    slash: false,
    description: 'List every server Rival is in, largest first',
    execute: async (ctx) => {
        const client = ctx.client;
        const guilds = [...client.guilds.cache.values()].sort((a, b) => b.memberCount - a.memberCount);
        const totalMembers = guilds.reduce((n, g) => n + g.memberCount, 0);
        const shown = guilds.slice(0, 20);
        const lines = shown.map((g, i) => `**${i + 1}.** ${g.name} · \`${g.memberCount.toLocaleString('en-GB')}\` members · joined ${ts(g.joinedAt ?? new Date())}`);
        return ctx.send(card({
            sections: [
                statBlock('## Servers', stat(emoji('globe_blue'), 'Total servers', guilds.length.toLocaleString('en-GB')), stat(emoji('members_blue'), 'Total members', totalMembers.toLocaleString('en-GB'))),
                statBlock(...lines),
                guilds.length > shown.length ? `-# Showing the ${shown.length} largest of ${guilds.length} servers` : null,
            ].filter(Boolean),
        }));
    },
});
/** Reminders live in Postgres and are sent by the ReminderEngine (../reminders.js). */
const reminderClip = (s, n = 90) => (s.length > n ? `${s.slice(0, n)}…` : s).replace(/\n+/g, ' ');
export const remind = defineCommand({
    name: 'remind',
    dmSafe: true,
    aliases: ['reminder', 'rm', 'remindme'],
    module: 'Utility',
    description: 'Get a reminder later: in 2h, tomorrow 9am, friday 8pm, 25 dec',
    usage: 'remind <when> <what>',
    optionHints: { when: 'in 2h, tomorrow 9am, friday 8pm, 25 dec 18:30', what: 'What to remind you about' },
    examples: ['remind 2h check the giveaway', 'remind tomorrow 9am call mum', 'remind friday 8pm movie night', 'remind 25 dec open the presents'],
    execute: async (ctx) => {
        const p = ctx.guildConfig.prefix;
        if (!ctx.args.length)
            throw new UsageError('Say when, then what to remind you about.', `Like \`${p}remind 2h check the giveaway\` or \`${p}remind tomorrow 9am call mum\`. See yours with \`${p}remind list\`.`);
        const { tz, known } = await zoneOf(ctx.author.id);
        const { when, what, usedClock } = readReminder(ctx.args, tz);
        if (!what)
            throw new UsageError('Add what to remind you about.', `Like \`${p}remind ${ctx.args.join(' ').slice(0, 40)} check the giveaway\`.`);
        // Where it will arrive: this channel, or the person's DMs when bounty cannot post here (their own install in another server).
        let channelId = ctx.channel?.id ?? null;
        if (!channelId)
            channelId = (await ctx.author.createDM().catch(() => null))?.id ?? ctx.source.channelId;
        const row = await setReminder(ctx.client, { userId: ctx.author.id, guildId: ctx.guild?.id ?? null, channelId, text: what, dueAt: when });
        return ctx.send(setCard(row, { known, tz, usedClock }));
    },
    subcommands: {
        list: {
            name: 'list', aliases: ['ls', 'show', 'all'], module: 'Utility', dmSafe: true,
            description: 'Your reminders that have not gone off yet',
            usage: 'remind list',
            execute: async (ctx) => ctx.send(listPanel(ctx.client, ctx.author.id, await ctx.client.reminders.list(ctx.author.id))),
        },
        cancel: {
            name: 'cancel', aliases: ['delete', 'remove', 'del', 'clear'], module: 'Utility', dmSafe: true,
            description: 'Cancel reminders by their number in the list, or all of them',
            usage: 'remind cancel <number… | all>',
            examples: ['remind cancel 2', 'remind cancel 1 3', 'remind cancel all'],
            execute: async (ctx) => {
                const p = ctx.guildConfig.prefix;
                const rows = await ctx.client.reminders.list(ctx.author.id);
                if (!rows.length)
                    throw new UsageError('You have no reminders waiting.');
                const all = ctx.args.some((a) => ['all', 'everything'].includes(a.toLowerCase()));
                const picks = all ? rows : ctx.args
                    .map(Number)
                    .filter((n) => Number.isInteger(n) && n >= 1 && n <= rows.length)
                    .map((n) => rows[n - 1]);
                if (!picks.length)
                    throw new UsageError(`Give a number from \`${p}remind list\`, or \`all\`.`);
                const gone = await ctx.client.reminders.cancel(ctx.author.id, [...new Set(picks.map((r) => r.id))]);
                return ctx.ok(gone.length === 1 ? `Cancelled: ${reminderClip(gone[0].text)}` : `Cancelled ${gone.length} reminders.`);
            },
        },
    },
});
export const help = defineCommand({
    name: 'help',
    dmSafe: true,
    aliases: ['h'],
    module: 'Utility',
    description: 'Browse commands by category, or explain one',
    usage: 'help [command | category | menu]',
    execute: async (ctx) => {
        const prefix = ctx.guildConfig.prefix;
        const query = ctx.args.join(' ').toLowerCase().trim();
        // Plain `help` is one line, like bleed's (hesis, 2026-11-30: "make /help show what bleed shows"): the command
        // list on the website, and the support server, whose invite Discord shows as a server card under it.
        // `help <command>` and `help <category>` still answer here; the old help menu is `help menu`.
        if (!query) {
            // The support server's invite first, so Discord draws its server card above the help (hesis, 2026-12-05).
            await ctx.say(GATE_INVITE_URL).catch(() => undefined);
            const qr = { name: 'rival-support-qr.png', file: new AttachmentBuilder(SUPPORT_QR, { name: 'rival-support-qr.png', description: 'QR code for rival\'s support server (discord.gg/rivalbot)' }) };
            const body = buildHelpClassic(ctx.client, prefix, ctx.author.id, chosenAccent(ctx.guildConfig, ctx.userConfig), qr);
            if (ctx.message)
                return ctx.channel.send({ ...body, allowedMentions: { parse: [] } });
            return ctx.interaction.followUp({ ...body, allowedMentions: { parse: [] } });
        }
        if (query === 'menu')
            return ctx.send(buildHelpHome(ctx.client, prefix, ctx.author.id, chosenAccent(ctx.guildConfig, ctx.userConfig)));
        // A category name opens that category's pages.
        const modules = [...new Set([...ctx.client.commands.commands.values()].map((c) => c.module))];
        const category = modules.find((m) => m.toLowerCase() === query || (m === 'LastFM' && query === 'last.fm'));
        if (category)
            return ctx.send(buildHelpList(ctx.client, prefix, category, 0, ctx.author.id, '', chosenAccent(ctx.guildConfig, ctx.userConfig)));
        const resolved = ctx.client.commands.resolve(query);
        if (!resolved) {
            // Not a command: show what it matches instead of a dead end.
            const q = query.replace(/[^a-z0-9 _-]/g, '').slice(0, 30).replace(/ /g, '_');
            return ctx.send(buildHelpList(ctx.client, prefix, 'search', 0, ctx.author.id, q, chosenAccent(ctx.guildConfig, ctx.userConfig)));
        }
        const { command, path } = resolved;
        const perms = command.userPermissions?.length
            ? new PermissionsBitField(command.userPermissions).toArray().map((p) => p.replace(/([a-z])([A-Z])/g, '$1 $2')).join(', ')
            : null;
        const tick = '`';
        const code = (s) => `${tick}${s}${tick}`;
        return ctx.send({
            title: `${emoji('info')} ${prefix}${path.replace(/\./g, ' ')}`,
            description: `${command.description}\n-# ${command.module === 'LastFM' ? 'Last.fm' : command.module} · works as ${code(prefix)} or ${code('/')}`,
            fields: [
                ...(command.usage ? [{ name: 'Usage', value: code(`${prefix}${command.usage}`) }] : []),
                ...(command.examples?.length
                    ? [{ name: 'Examples', value: command.examples.map((e) => code(`${prefix}${e}`)).join('\n') }] : []),
                ...(command.aliases?.length ? [{ name: 'Aliases', value: command.aliases.map(code).join(' ') }] : []),
                ...(command.subcommands
                    ? [{
                            name: `Subcommands · ${Object.keys(command.subcommands).length}`,
                            value: Object.values(command.subcommands)
                                .map((s) => `${emoji('chevron')} ${code(s.name)} — ${s.description}`).join('\n').slice(0, 1000),
                        }] : []),
                ...(perms ? [{ name: 'You need', value: perms }] : []),
            ],
        });
    },
});
//# sourceMappingURL=utility.js.map