/**
 * Small moderation and channel tools: stripstaff, picperms, topic, pin, unpin.
 *
 * All prefix-only: bounty is at Discord's 100 slash command limit, and these
 * are quick moderator actions people type anyway.
 */
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { assertHierarchy } from '../../../core/middleware.js';
import { addShortcuts } from '../../../core/registry.js';

/** Permissions that make a role a staff role. */
const STAFF = [
    'Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'BanMembers', 'KickMembers', 'ModerateMembers',
    'ManageMessages', 'ManageWebhooks', 'ManageNicknames', 'ManageGuildExpressions', 'MentionEveryone', 'ManageEvents',
    'ManageThreads', 'ViewAuditLog', 'MoveMembers', 'MuteMembers', 'DeafenMembers',
].map((p) => PermissionFlagsBits[p]).filter(Boolean);
const isStaffRole = (role) => STAFF.some((p) => role.permissions.has(p, false));

export const stripstaff = defineCommand({
    name: 'stripstaff',
    aliases: ['strip'],
    module: 'Moderation',
    description: 'Remove every staff role from a member (for compromised accounts)',
    usage: 'stripstaff <member> [reason]',
    examples: ['stripstaff @someone account compromised'],
    slash: false,
    userPermissions: [PermissionFlagsBits.Administrator],
    botPermissions: [PermissionFlagsBits.ManageRoles],
    execute: async (ctx) => {
        const member = await ctx.resolveMember(0);
        assertHierarchy(ctx.member, member, 'strip');
        const reason = ctx.rest(1) || 'No reason given';
        const me = ctx.guild.members.me;
        const staff = member.roles.cache.filter((r) => r.id !== ctx.guild.id && isStaffRole(r));
        if (!staff.size)
            return ctx.ok(`${member} has no staff roles.`);
        const removable = staff.filter((r) => !r.managed && me.roles.highest.comparePositionTo(r) > 0);
        const stuck = staff.filter((r) => !removable.has(r.id));
        if (removable.size)
            await member.roles.remove([...removable.values()], `Stripped by ${ctx.author.tag}: ${reason}`);
        return ctx.send({
            tone: stuck.size ? 'warn' : 'success',
            description: removable.size
                ? `Removed ${removable.size} staff role${removable.size === 1 ? '' : 's'} from ${member}.`
                : `Could not remove any of ${member}'s staff roles.`,
            fields: [
                ...(removable.size ? [{ name: 'Removed', value: [...removable.values()].map(String).join(' ').slice(0, 1024) }] : []),
                ...(stuck.size ? [{ name: 'Kept (above rival or managed)', value: [...stuck.values()].map(String).join(' ').slice(0, 1024) }] : []),
                { name: 'Reason', value: reason.slice(0, 1024) },
            ],
        });
    },
});

/** `#channel`, a channel ID, or null. */
function channelArg(ctx, raw) {
    if (!raw)
        return null;
    const id = raw.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
    return id ? ctx.guild.channels.cache.get(id) ?? null : null;
}

export const picperms = defineCommand({
    name: 'picperms',
    aliases: ['pic', 'pics', 'imageperms'],
    module: 'Moderation',
    description: 'Let one member post images and embeds in a channel (run again to undo)',
    usage: 'picperms <member> [#channel]',
    examples: ['picperms @someone', 'picperms @someone #general'],
    slash: false,
    userPermissions: [PermissionFlagsBits.ManageRoles],
    botPermissions: [PermissionFlagsBits.ManageRoles],
    execute: async (ctx) => {
        const member = await ctx.resolveMember(0);
        const channel = channelArg(ctx, ctx.args[1]) ?? ctx.channel;
        if (!channel?.permissionOverwrites)
            throw new UsageError('Pick a normal text channel.');
        const current = channel.permissionOverwrites.cache.get(member.id);
        const has = current?.allow.has(PermissionFlagsBits.AttachFiles) && current?.allow.has(PermissionFlagsBits.EmbedLinks);
        await channel.permissionOverwrites.edit(member.id, { AttachFiles: has ? null : true, EmbedLinks: has ? null : true }, { reason: `picperms by ${ctx.author.tag}` });
        return ctx.ok(has
            ? `${member} no longer has picture permissions in ${channel}.`
            : `${member} can now post images and embeds in ${channel}.`);
    },
});

export const topic = defineCommand({
    name: 'topic',
    aliases: ['settopic'],
    module: 'Utility',
    description: 'Set or clear this channel\'s topic',
    usage: 'topic <text | clear>',
    examples: ['topic Read the pins before asking', 'topic clear'],
    slash: false,
    userPermissions: [PermissionFlagsBits.ManageChannels],
    botPermissions: [PermissionFlagsBits.ManageChannels],
    execute: async (ctx) => {
        const text = ctx.rest();
        if (!text)
            return ctx.send({ description: ctx.channel.topic ? `**Topic:** ${ctx.channel.topic}` : 'This channel has no topic.' });
        if (![ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum].includes(ctx.channel.type))
            throw new UsageError('Only text, announcement and forum channels have topics.');
        const clear = /^(clear|reset|none|off)$/i.test(text);
        if (!clear && text.length > 1024)
            throw new UsageError('Topics can be up to 1024 characters.');
        // Discord allows two topic changes per channel every ten minutes.
        await ctx.channel.setTopic(clear ? null : text, `topic by ${ctx.author.tag}`);
        return ctx.ok(clear ? 'Topic cleared.' : 'Topic updated.');
    },
});

/** The replied-to message, or the one whose ID (or link) was given. */
async function targetMessage(ctx) {
    const ref = ctx.message?.reference?.messageId;
    const raw = ctx.args[0];
    const id = ref ?? raw?.match(/(\d{17,20})\/?$/)?.[1];
    if (!id)
        throw new UsageError('Reply to a message, or give its ID or link.');
    const message = await ctx.channel.messages.fetch(id).catch(() => null);
    if (!message)
        throw new UsageError('Could not find that message in this channel.');
    return message;
}

export const pin = defineCommand({
    name: 'pin',
    module: 'Utility',
    description: 'Pin a message (reply to it, or give its ID)',
    usage: 'pin [message ID or link]',
    slash: false,
    userPermissions: [PermissionFlagsBits.ManageMessages],
    botPermissions: [PermissionFlagsBits.ManageMessages],
    execute: async (ctx) => {
        const message = await targetMessage(ctx);
        if (message.pinned)
            return ctx.ok(`[That message](${message.url}) is already pinned.`);
        await message.pin(`pin by ${ctx.author.tag}`).catch((err) => {
            throw new UsageError(err?.code === 30003 ? 'This channel has 50 pins already, the most Discord allows. Unpin one first.' : 'Discord would not pin that message.');
        });
        return ctx.ok(`Pinned [the message](${message.url}).`);
    },
});

export const unpin = defineCommand({
    name: 'unpin',
    module: 'Utility',
    description: 'Unpin a message (reply to it, or give its ID)',
    usage: 'unpin [message ID or link]',
    slash: false,
    userPermissions: [PermissionFlagsBits.ManageMessages],
    botPermissions: [PermissionFlagsBits.ManageMessages],
    execute: async (ctx) => {
        const message = await targetMessage(ctx);
        if (!message.pinned)
            return ctx.ok(`[That message](${message.url}) is not pinned.`);
        await message.unpin(`unpin by ${ctx.author.tag}`);
        return ctx.ok(`Unpinned [the message](${message.url}).`);
    },
});

// `,bc` / `,botclear` are `bot clear` now (utility.js): commands and bot replies, not only bots' messages.
