/**
 * More moderation: the ban list, mass bans for raids, and hiding channels.
 * Slotted into the existing `ban` and `lock` groups, with short prefix forms.
 */
import { PermissionFlagsBits } from 'discord.js';
import { sql } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { UsageError } from '../../core/errors.js';
import { emoji } from '../../core/emoji.js';
import { addShortcuts } from '../../core/registry.js';
import { saveRoles } from './rolerestore.js';

async function openCase(ctx, kind, target, reason) {
    const [config] = await db.insert(schema.guildModeration)
        .values({ guildId: ctx.guild.id, nextCaseNumber: 2 })
        .onConflictDoUpdate({ target: schema.guildModeration.guildId, set: { nextCaseNumber: sql `${schema.guildModeration.nextCaseNumber} + 1` } })
        .returning();
    const caseNumber = (config?.nextCaseNumber ?? 2) - 1;
    const [row] = await db.insert(schema.modCases).values({
        guildId: ctx.guild.id, caseNumber, kind, targetId: target, moderatorId: ctx.author.id,
        reason: reason ?? null, restoreRoleIds: [], active: true,
    }).returning();
    return row;
}

export const banExtraSubcommands = {
    list: {
        name: 'list', aliases: ['bans', 'banlist'], module: 'Moderation',
        userPermissions: [PermissionFlagsBits.BanMembers], botPermissions: [PermissionFlagsBits.BanMembers],
        description: 'Everyone banned from this server, with reasons',
        usage: 'ban list',
        execute: async (ctx) => {
            const bans = await ctx.guild.bans.fetch({ cache: false }).catch(() => null);
            if (!bans)
                throw new UsageError('rival needs Ban Members to read the ban list.');
            if (!bans.size)
                return ctx.ok('Nobody is banned here.');
            const hard = ctx.client.hardbans;
            const list = [...bans.values()].slice(0, 30).map((b) => `${emoji(hard?.has(ctx.guild.id, b.user.id) ? 'lock' : 'hammer')} **${b.user.username}** \`${b.user.id}\`\n-# ${(b.reason ?? 'No reason given').slice(0, 90)}`);
            return ctx.send({
                title: `Bans · ${bans.size}`,
                description: list.join('\n') + (bans.size > 30 ? `\n-# …and ${bans.size - 30} more` : ''),
                footer: hard ? 'Lock icon = hardbanned' : undefined,
                timestamp: false,
            });
        },
    },
    mass: {
        name: 'mass', aliases: ['massban', 'multi'], module: 'Moderation',
        userPermissions: [PermissionFlagsBits.Administrator], botPermissions: [PermissionFlagsBits.BanMembers],
        description: 'Ban up to 50 users at once by ID or mention: for raids',
        usage: 'ban mass <ids…> [reason]',
        examples: ['ban mass 123… 456… 789… raid'],
        execute: async (ctx) => {
            const ids = [];
            let i = 0;
            for (; i < ctx.args.length; i++) {
                const id = ctx.args[i].match(/^<@!?(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(ctx.args[i]) ? ctx.args[i] : null);
                if (!id)
                    break;
                ids.push(id);
            }
            const unique = [...new Set(ids)].filter((id) => id !== ctx.author.id && id !== ctx.client.user.id);
            if (!unique.length)
                throw new UsageError('Give user IDs or mentions, then an optional reason.', `Example: ${ctx.guildConfig.prefix}massban 123456789012345678 234567890123456789 raid`);
            if (unique.length > 50)
                throw new UsageError('Fifty at a time, to stay inside Discord\'s rate limits.');
            const reason = ctx.args.slice(i).join(' ') || 'Mass ban';
            const myTop = ctx.me.roles.highest.position;
            const done = [], skipped = [];
            for (const id of unique) {
                const member = ctx.guild.members.cache.get(id) ?? await ctx.guild.members.fetch(id).catch(() => null);
                if (member && (member.id === ctx.guild.ownerId || member.roles.highest.position >= myTop || member.roles.highest.position >= ctx.member.roles.highest.position)) {
                    skipped.push(id);
                    continue;
                }
                await saveRoles(member, 'ban');
                const ok = await ctx.guild.bans.create(id, { reason: `Mass ban by ${ctx.author.tag}: ${reason}`, deleteMessageSeconds: 86_400 }).then(() => true).catch(() => false);
                (ok ? done : skipped).push(id);
            }
            const record = done.length ? await openCase(ctx, 'ban', done[0], `Mass ban of ${done.length}: ${reason}`) : null;
            return ctx.send({
                title: `${emoji('hammer')} Mass ban · ${done.length} banned`,
                fields: [
                    { name: 'Reason', value: reason },
                    { name: 'Banned', value: `${done.length}`, inline: true },
                    { name: 'Skipped', value: `${skipped.length}`, inline: true },
                    ...(record ? [{ name: 'Case', value: `#${record.caseNumber}`, inline: true }] : []),
                ],
                footer: skipped.length ? 'Skipped: above you or rival in the role list, or not a real user' : 'Their last 24 hours of messages were deleted',
                timestamp: false,
            });
        },
    },
};

export const lockExtraSubcommands = {
    hide: {
        name: 'hide', aliases: ['private'], module: 'Moderation',
        userPermissions: [PermissionFlagsBits.ManageChannels], botPermissions: [PermissionFlagsBits.ManageChannels],
        description: 'Hide this channel from @everyone',
        usage: 'lock hide [#channel]',
        execute: async (ctx) => {
            const channel = channelArg(ctx);
            await channel.permissionOverwrites.edit(ctx.guild.roles.everyone, { ViewChannel: false }, { reason: `Hidden by ${ctx.author.tag}` });
            return ctx.ok(`${emoji('eyeslash')} ${channel} is hidden from @everyone. Roles with their own access still see it.`);
        },
    },
    unhide: {
        name: 'unhide', aliases: ['show', 'reveal'], module: 'Moderation',
        userPermissions: [PermissionFlagsBits.ManageChannels], botPermissions: [PermissionFlagsBits.ManageChannels],
        description: 'Show a hidden channel to @everyone again',
        usage: 'lock unhide [#channel]',
        execute: async (ctx) => {
            const channel = channelArg(ctx);
            await channel.permissionOverwrites.edit(ctx.guild.roles.everyone, { ViewChannel: null }, { reason: `Unhidden by ${ctx.author.tag}` });
            return ctx.ok(`${emoji('eye')} ${channel} is visible to @everyone again.`);
        },
    },
};
function channelArg(ctx) {
    const id = ctx.args[0]?.match(/^<#(\d{17,20})>$/)?.[1];
    const channel = id ? ctx.guild.channels.cache.get(id) : ctx.channel;
    if (!channel || channel.isThread?.() || !channel.permissionOverwrites)
        throw new UsageError('Pick a channel (not a thread).');
    return channel;
}

addShortcuts({ bans: 'ban list', banlist: 'ban list', massban: 'ban mass', hide: 'lock hide', unhide: 'lock unhide' });
