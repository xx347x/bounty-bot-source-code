/**
 * Channel permission tools announced on 2026-11-27 (hesis):
 *
 *   access <member|role> [#channels...] [duration]   let them see and talk in channels, optionally for a while
 *   access remove <member|role> [#channels...]       take a grant back now
 *   access list                                      timed grants still running
 *   revokefiles [member|role]                        toggle Attach Files + Embed Links in this channel (default @everyone)
 *   talk <role>                                      toggle Send Messages in this channel for a role
 *   antinsfw [on|off]                                Discord's own explicit media filter for every member
 *   ownership <member> / ownership list              owner: let someone manage antinuke and role guard
 *
 * A timed grant remembers what the channel's overwrite said for those permissions before, and puts exactly that
 * back when it runs out (channel_access_grants; the ChannelAccessEngine below checks every 30 seconds, so a grant
 * that ran out while bounty was restarting is undone on the next start).
 */
import { ChannelType, GuildExplicitContentFilter, PermissionFlagsBits } from 'discord.js';
import { and, eq, lte } from 'drizzle-orm';
import { db, schema } from '../../../db/index.js';
import { defineCommand, parseDuration } from '../../../core/command.js';
import { NotFoundError, PermissionError, UsageError } from '../../../core/errors.js';
import { logger } from '../../../core/logger.js';
import { configOf, saveConfig } from '../antinuke/config.js';

const ACCESS_PERMS = ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'Connect', 'Speak'];
const MAX_DURATION = 90 * 86_400_000;
const MAX_CHANNELS = 10;
const p = (ctx) => ctx.guildConfig.prefix;

/** <#id> or an id that is a channel here, else null. */
function channelOf(ctx, raw) {
    const id = raw?.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw ?? '') ? raw : null);
    return id ? ctx.guild.channels.cache.get(id) ?? null : null;
}
/** A member or role from one argument. */
async function targetOf(ctx, index) {
    const raw = ctx.args[index];
    if (!raw)
        throw new UsageError('Name a member or a role.');
    if (/^<@&\d{17,20}>$/.test(raw) || ctx.guild.roles.cache.has(raw) || ctx.guild.roles.cache.some((r) => r.name.toLowerCase() === raw.toLowerCase())) {
        const role = await ctx.resolveRole(index);
        return { kind: 'role', id: role.id, label: role.id === ctx.guild.id ? '@everyone' : `<@&${role.id}>`, entity: role };
    }
    const member = await ctx.resolveMember(index);
    return { kind: 'user', id: member.id, label: `<@${member.id}>`, entity: member };
}
/** What one overwrite says for `perms` now: true (allow), false (deny) or null (not set). */
function stateOf(channel, id, perms) {
    const ow = channel.permissionOverwrites.cache.get(id);
    const out = {};
    for (const perm of perms) {
        const bit = PermissionFlagsBits[perm];
        out[perm] = ow?.allow.has(bit) ? true : ow?.deny.has(bit) ? false : null;
    }
    return out;
}
/** Sets the given states and drops the overwrite if nothing is left on it (never @everyone's). */
async function applyState(channel, id, states, reason, kind) {
    const ow = channel.permissionOverwrites.cache.get(id);
    if (!ow && Object.values(states).every((v) => v === null))
        return;
    const type = kind === 'user' ? 1 : kind === 'role' ? 0 : undefined;
    await channel.permissionOverwrites.edit(id, states, type === undefined ? { reason } : { reason, type });
    const after = channel.permissionOverwrites.cache.get(id);
    if (after && id !== channel.guild.id && after.allow.bitfield === 0n && after.deny.bitfield === 0n)
        await after.delete(reason).catch(() => undefined);
}
const permsFor = (channel) => ACCESS_PERMS.filter((perm) => (perm === 'Connect' || perm === 'Speak'
    ? channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice
    : true));
const human = (ms) => {
    const parts = [];
    for (const [unit, size] of [['d', 86_400_000], ['h', 3_600_000], ['m', 60_000]]) {
        const n = Math.floor(ms / size);
        if (n) {
            parts.push(`${n}${unit}`);
            ms -= n * size;
        }
    }
    return parts.join(' ') || 'under a minute';
};
const canManage = (ctx, channel) => ctx.guild.members.me.permissionsIn(channel).has(PermissionFlagsBits.ManageRoles)
    && ctx.guild.members.me.permissionsIn(channel).has(PermissionFlagsBits.ViewChannel);

/* ================================================================ engine: undo timed grants */

export class ChannelAccessEngine {
    constructor(client) {
        this.client = client;
        this.timer = null;
    }
    attach() {
        const start = () => {
            void this.sweep();
            this.timer = setInterval(() => void this.sweep(), 30_000);
            this.timer.unref?.();
        };
        if (this.client.isReady())
            start();
        else
            this.client.once('clientReady', start);
    }
    async sweep() {
        const due = await db.select().from(schema.channelAccessGrants).where(lte(schema.channelAccessGrants.expiresAt, new Date())).limit(50).catch(() => []);
        for (const g of due)
            await this.undo(g).catch((err) => logger.warn({ err: err?.message, grant: g.id }, 'could not end a timed channel access grant'));
    }
    async undo(g) {
        const guild = this.client.guilds.cache.get(g.guildId);
        const channel = guild?.channels.cache.get(g.channelId);
        if (channel?.permissionOverwrites)
            await applyState(channel, g.targetId, g.before ?? {}, 'Timed access ran out', g.targetType);
        // Gone from the server, or done: either way the grant is over.
        await db.delete(schema.channelAccessGrants).where(eq(schema.channelAccessGrants.id, g.id));
    }
}

/* ================================================================ access */

async function grant(ctx) {
    const target = await targetOf(ctx, 0);
    const channels = [];
    let duration = null;
    for (const raw of ctx.args.slice(1)) {
        const ch = channelOf(ctx, raw);
        if (ch) {
            if (!channels.includes(ch))
                channels.push(ch);
            continue;
        }
        const ms = parseDuration(raw);
        if (ms) {
            duration = ms;
            continue;
        }
        throw new UsageError(`\`${raw.slice(0, 40)}\` is not a channel or a length of time.`, `Example: \`${p(ctx)}access @someone #staff 2h\``);
    }
    if (!channels.length)
        channels.push(ctx.channel);
    if (channels.length > MAX_CHANNELS)
        throw new UsageError(`${MAX_CHANNELS} channels at once is the most.`);
    if (duration !== null && (duration < 60_000 || duration > MAX_DURATION))
        throw new UsageError('Give a time between 1 minute and 90 days, like `30m`, `2h` or `7d`.');
    const done = [], skipped = [];
    const until = duration ? new Date(Date.now() + duration) : null;
    for (const channel of channels) {
        if (!channel.permissionOverwrites || channel.isThread?.()) {
            skipped.push(`${channel} (threads follow their channel)`);
            continue;
        }
        if (!ctx.member.permissionsIn(channel).has(PermissionFlagsBits.ManageRoles) && !ctx.member.permissions.has(PermissionFlagsBits.Administrator)) {
            skipped.push(`${channel} (you can't manage its permissions)`);
            continue;
        }
        if (!canManage(ctx, channel)) {
            skipped.push(`${channel} (rival can't manage its permissions)`);
            continue;
        }
        const perms = permsFor(channel);
        const before = stateOf(channel, target.id, perms);
        const reason = `access by ${ctx.author.tag}${until ? ` until ${until.toISOString()}` : ''}`;
        await channel.permissionOverwrites.edit(target.id, Object.fromEntries(perms.map((perm) => [perm, true])), { reason, type: target.kind === 'role' ? 0 : 1 });
        if (until) {
            // A second grant on the same channel and target keeps the very first "before", so the original comes back.
            const [prev] = await db.select().from(schema.channelAccessGrants).where(and(eq(schema.channelAccessGrants.guildId, ctx.guild.id), eq(schema.channelAccessGrants.channelId, channel.id), eq(schema.channelAccessGrants.targetId, target.id)));
            if (prev)
                await db.update(schema.channelAccessGrants).set({ expiresAt: until, grantedBy: ctx.author.id }).where(eq(schema.channelAccessGrants.id, prev.id));
            else
                await db.insert(schema.channelAccessGrants).values({ guildId: ctx.guild.id, channelId: channel.id, targetId: target.id, targetType: target.kind, grantedBy: ctx.author.id, before, expiresAt: until });
        }
        done.push(String(channel));
    }
    if (!done.length)
        throw new UsageError(`Nothing changed: ${skipped.join(', ')}.`);
    return ctx.send({
        tone: skipped.length ? 'warn' : 'success',
        description: `${target.label} can now see and talk in ${done.join(', ')}${until ? `, until <t:${Math.floor(until.getTime() / 1000)}:f> (<t:${Math.floor(until.getTime() / 1000)}:R>)` : ''}.`,
        fields: skipped.length ? [{ name: 'Skipped', value: skipped.join('\n').slice(0, 1024) }] : [],
        footer: until ? `It goes back to how it was by itself. ${p(ctx)}access remove ends it early.` : `${p(ctx)}access remove takes it back.`,
    });
}

const MANAGE = { userPermissions: [PermissionFlagsBits.ManageRoles], botPermissions: [PermissionFlagsBits.ManageRoles] };

export const access = defineCommand({
    name: 'access',
    aliases: ['giveaccess', 'channelaccess'],
    module: 'Moderation',
    description: 'Give a member or role access to channels, optionally for a duration',
    usage: 'access <member|role> [#channels] [duration]',
    examples: ['access @someone', 'access @someone #staff #logs 2h', 'access @Helpers #tickets 7d'],
    ...MANAGE,
    execute: grant,
    subcommands: {
        remove: {
            name: 'remove', aliases: ['revoke', 'take', 'end'], module: 'Moderation', ...MANAGE,
            description: 'Take access back now, as it was before it was given',
            usage: 'access remove <member|role> [#channels]',
            execute: async (ctx) => {
                const target = await targetOf(ctx, 0);
                const channels = ctx.args.slice(1).map((raw) => channelOf(ctx, raw)).filter(Boolean);
                if (!channels.length)
                    channels.push(ctx.channel);
                const done = [];
                for (const channel of channels) {
                    if (!channel.permissionOverwrites || !canManage(ctx, channel))
                        continue;
                    const [row] = await db.select().from(schema.channelAccessGrants).where(and(eq(schema.channelAccessGrants.guildId, ctx.guild.id), eq(schema.channelAccessGrants.channelId, channel.id), eq(schema.channelAccessGrants.targetId, target.id)));
                    const perms = permsFor(channel);
                    // A timed grant goes back to what it was; a permanent one just has the five permissions cleared.
                    const states = row?.before ?? Object.fromEntries(perms.map((perm) => [perm, null]));
                    await applyState(channel, target.id, states, `access removed by ${ctx.author.tag}`, target.kind);
                    if (row)
                        await db.delete(schema.channelAccessGrants).where(eq(schema.channelAccessGrants.id, row.id));
                    done.push(String(channel));
                }
                if (!done.length)
                    throw new NotFoundError('Nothing to take back there.');
                return ctx.ok(`${target.label}'s access to ${done.join(', ')} is back to how it was.`);
            },
        },
        list: {
            name: 'list', aliases: ['timed', 'active'], module: 'Moderation', ...MANAGE,
            description: 'Timed access grants still running',
            execute: async (ctx) => {
                const rows = await db.select().from(schema.channelAccessGrants).where(eq(schema.channelAccessGrants.guildId, ctx.guild.id));
                if (!rows.length)
                    return ctx.ok('No timed access grants are running.');
                const line = (r) => `${r.targetType === 'role' ? `<@&${r.targetId}>` : `<@${r.targetId}>`} in <#${r.channelId}>, ends <t:${Math.floor(new Date(r.expiresAt).getTime() / 1000)}:R>`;
                return ctx.send({ title: 'Timed access', description: rows.slice(0, 25).map(line).join('\n') + (rows.length > 25 ? `\n…and ${rows.length - 25} more` : '') });
            },
        },
    },
});

/* ================================================================ revokefiles */

export const revokefiles = defineCommand({
    name: 'revokefiles',
    aliases: ['nofiles', 'filesoff', 'togglefiles'],
    module: 'Moderation',
    description: 'Removes/assigns the permission to attach files & embed links in the current channel',
    usage: 'revokefiles [member|role]',
    examples: ['revokefiles', 'revokefiles @Members', 'revokefiles @someone'],
    userPermissions: [PermissionFlagsBits.ManageChannels],
    botPermissions: [PermissionFlagsBits.ManageRoles],
    execute: async (ctx) => {
        const target = ctx.args[0]
            ? await targetOf(ctx, 0)
            : { kind: 'role', id: ctx.guild.id, label: '@everyone' };
        const channel = ctx.channel;
        if (!channel?.permissionOverwrites)
            throw new UsageError('Run it in a channel, not a thread.');
        if (!canManage(ctx, channel))
            throw new PermissionError('rival can\'t manage this channel\'s permissions.');
        const now = stateOf(channel, target.id, ['AttachFiles', 'EmbedLinks']);
        const revoking = !(now.AttachFiles === false && now.EmbedLinks === false);
        const states = revoking ? { AttachFiles: false, EmbedLinks: false } : { AttachFiles: null, EmbedLinks: null };
        await applyState(channel, target.id, states, `revokefiles by ${ctx.author.tag}`, target.kind);
        return ctx.ok(revoking
            ? `${target.label} can no longer attach files or embed links in ${channel}. Run it again to give it back.`
            : `${target.label} can attach files and embed links in ${channel} again.`);
    },
});

/* ================================================================ talk */

export const talk = defineCommand({
    name: 'talk',
    aliases: ['toggletalk', 'cantalk'],
    module: 'Moderation',
    description: 'Toggle a channel to text for a role',
    usage: 'talk <role> [#channel]',
    examples: ['talk @Members', 'talk @Muted #general'],
    userPermissions: [PermissionFlagsBits.ManageChannels],
    botPermissions: [PermissionFlagsBits.ManageRoles],
    execute: async (ctx) => {
        if (!ctx.args[0])
            throw new UsageError('Name a role.', `Example: \`${p(ctx)}talk @Members\``);
        const role = await ctx.resolveRole(0);
        const channel = channelOf(ctx, ctx.args[1]) ?? ctx.channel;
        if (!channel?.permissionOverwrites)
            throw new UsageError('Run it in a channel, not a thread.');
        if (!canManage(ctx, channel))
            throw new PermissionError('rival can\'t manage that channel\'s permissions.');
        const now = stateOf(channel, role.id, ['SendMessages']).SendMessages;
        const label = role.id === ctx.guild.id ? '@everyone' : `${role}`;
        // Locked (deny) -> open (clear, so the role's normal permission applies); anything else -> locked.
        const locking = now !== false;
        await applyState(channel, role.id, { SendMessages: locking ? false : null, SendMessagesInThreads: locking ? false : null }, `talk by ${ctx.author.tag}`, 'role');
        return ctx.ok(locking ? `${label} can no longer talk in ${channel}.` : `${label} can talk in ${channel} again.`);
    },
});

/* ================================================================ antinsfw */

const FILTER_WORDS = {
    [GuildExplicitContentFilter.Disabled]: 'off',
    [GuildExplicitContentFilter.MembersWithoutRoles]: 'on for members without roles',
    [GuildExplicitContentFilter.AllMembers]: 'on for every member',
};

export const antinsfw = defineCommand({
    name: 'antinsfw',
    aliases: ['nsfwfilter', 'explicitfilter', 'antiporn'],
    module: 'Moderation',
    description: 'Delete explicit images, videos and gifs automatically (Discord\'s own filter, for every member)',
    usage: 'antinsfw [on|off]',
    examples: ['antinsfw', 'antinsfw on', 'antinsfw off'],
    userPermissions: [PermissionFlagsBits.ManageGuild],
    botPermissions: [PermissionFlagsBits.ManageGuild],
    execute: async (ctx) => {
        const want = (ctx.args[0] ?? '').toLowerCase();
        const now = ctx.guild.explicitContentFilter;
        if (!want)
            return ctx.send({
                title: 'Anti-NSFW',
                description: `Discord's explicit media filter is **${FILTER_WORDS[now] ?? 'unknown'}** here.\n\nWhen it is on, Discord scans every image, video and gif posted in the server and blocks explicit ones before anyone sees them. It does not touch age-restricted channels.`,
                footer: `${p(ctx)}antinsfw on  ·  ${p(ctx)}antinsfw off`,
            });
        if (!['on', 'off', 'enable', 'disable'].includes(want))
            throw new UsageError('Say `on` or `off`.');
        const on = want === 'on' || want === 'enable';
        await ctx.guild.setExplicitContentFilter(on ? GuildExplicitContentFilter.AllMembers : GuildExplicitContentFilter.Disabled, `antinsfw ${on ? 'on' : 'off'} by ${ctx.author.tag}`);
        return ctx.ok(on
            ? 'Anti-NSFW is **on**: Discord now blocks explicit images, videos and gifs from every member, everywhere except age-restricted channels.'
            : 'Anti-NSFW is **off**: Discord no longer filters explicit media here.');
    },
});

/* ================================================================ ownership */

export const ownership = defineCommand({
    name: 'ownership',
    aliases: ['coowner', 'trust'],
    module: 'Moderation',
    description: 'Allow a member management for the antinuke and role limits (owner only)',
    usage: 'ownership <member> | ownership list',
    examples: ['ownership @someone', 'ownership list'],
    ownerOnly: true,
    execute: async (ctx) => {
        const cfg = await configOf(ctx.guild.id);
        if (!ctx.args[0] || ['list', 'show'].includes(ctx.args[0].toLowerCase())) {
            const ids = cfg.adminIds ?? [];
            return ctx.send({
                title: 'Ownership',
                description: ids.length
                    ? `These members can manage antinuke and role guard, and antinuke never stops them:\n${ids.map((id) => `<@${id}>`).join('\n')}`
                    : 'Nobody but you can manage antinuke and role guard.',
                footer: `${p(ctx)}ownership @member gives or takes it`,
            });
        }
        const member = await ctx.resolveMember(0);
        if (member.id === ctx.guild.ownerId)
            throw new UsageError('You already own the server.');
        if (member.user.bot)
            throw new UsageError('Give it to a person, not a bot.');
        const has = cfg.adminIds.includes(member.id);
        if (!has && cfg.adminIds.length >= 10)
            throw new UsageError('Ten members is the most.');
        await saveConfig(ctx.guild.id, { adminIds: has ? cfg.adminIds.filter((x) => x !== member.id) : [...cfg.adminIds, member.id] });
        return ctx.ok(has
            ? `${member} can no longer manage antinuke or role guard.`
            : `${member} can now manage antinuke and role guard, and antinuke won't stop them. Only give this to someone you'd trust with the server.`);
    },
});
