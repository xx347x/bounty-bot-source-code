/**
 * Server backups.
 *
 * Snapshots the structure of a server — roles, channels, categories and their
 * permission overwrites — and can rebuild it later. Pairs with antinuke: one
 * stops the damage, the other undoes it.
 *
 * Restoring is genuinely destructive, so it is fenced harder than anything
 * else in the bot:
 *
 *  - Server owner only. Not Manage Server, not Administrator — the owner.
 *  - A confirmation button with the exact counts of what will be deleted.
 *  - Bounty refuses to touch roles above its own, and says which it skipped
 *    rather than silently producing a half-restored server.
 *  - Restores are paced, because creating fifty channels at once hits
 *    Discord's rate limits and leaves the job half done.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, PermissionFlagsBits, } from 'discord.js';
import { and, desc, eq } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UsageError } from '../../../core/errors.js';
import { statBlock, ts } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';
const NS = 'backup';
/** Channel types worth restoring. Threads and stage rebuild themselves. */
const KEEPABLE = new Set([
    ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildCategory,
    ChannelType.GuildAnnouncement, ChannelType.GuildForum,
]);
const code = () => Math.random().toString(36).slice(2, 8).toUpperCase();
/* ---------------------------------------------------------- snapshotting */
function snapshot(guild) {
    const roles = [...guild.roles.cache.values()]
        .filter((r) => r.id !== guild.id && !r.managed)
        .sort((a, b) => b.position - a.position)
        .slice(0, 100)
        .map((r) => ({
        name: r.name,
        colour: r.color,
        hoist: r.hoist,
        mentionable: r.mentionable,
        permissions: r.permissions.bitfield.toString(),
        position: r.position,
        managed: r.managed,
    }));
    const channels = [...guild.channels.cache.values()]
        .filter((c) => KEEPABLE.has(c.type) && 'permissionOverwrites' in c)
        .sort((a, b) => ('position' in a ? a.position : 0) - ('position' in b ? b.position : 0))
        .slice(0, 200)
        .map((c) => ({
        name: c.name,
        type: c.type,
        position: 'position' in c ? c.position : 0,
        // Parents are stored by name, since IDs will not exist after a restore.
        parent: c.parent?.name ?? null,
        topic: 'topic' in c ? c.topic : null,
        nsfw: 'nsfw' in c ? c.nsfw : false,
        rateLimit: 'rateLimitPerUser' in c ? c.rateLimitPerUser ?? 0 : 0,
        bitrate: 'bitrate' in c ? c.bitrate : undefined,
        userLimit: 'userLimit' in c ? c.userLimit : undefined,
        overwrites: [...c.permissionOverwrites.cache.values()].map((o) => ({
            // Everyone is stored by name too, for the same reason.
            id: o.id === guild.id ? '@everyone' : o.id,
            type: o.type,
            allow: o.allow.bitfield.toString(),
            deny: o.deny.bitfield.toString(),
        })),
    }));
    return {
        guildName: guild.name,
        iconUrl: guild.iconURL({ size: 256 }),
        roles,
        channels,
        takenAt: new Date().toISOString(),
    };
}
/* ------------------------------------------------------------ restoring */
async function restore(guild, payload, me) {
    const notes = [];
    const botHighest = guild.members.me.roles.highest.position;
    // Delete first, oldest-safe order: channels, then roles we are allowed to.
    for (const channel of [...guild.channels.cache.values()]) {
        await channel.delete('Backup restore').catch(() => undefined);
        await pause(250);
    }
    for (const role of [...guild.roles.cache.values()]) {
        if (role.id === guild.id || role.managed)
            continue;
        if (role.position >= botHighest) {
            notes.push(`Kept \`${role.name}\` — it sits above Rival`);
            continue;
        }
        await role.delete('Backup restore').catch(() => undefined);
        await pause(250);
    }
    // Roles first: channel overwrites reference them.
    const roleMap = new Map();
    for (const role of [...payload.roles].reverse()) {
        const created = await guild.roles.create({
            name: role.name,
            color: role.colour,
            hoist: role.hoist,
            mentionable: role.mentionable,
            permissions: BigInt(role.permissions),
            reason: 'Backup restore',
        }).catch(() => null);
        if (created)
            roleMap.set(role.name, created.id);
        else
            notes.push(`Could not recreate role \`${role.name}\``);
        await pause(300);
    }
    // Categories before their children, so parents exist to attach to.
    const categories = payload.channels.filter((c) => c.type === ChannelType.GuildCategory);
    const rest = payload.channels.filter((c) => c.type !== ChannelType.GuildCategory);
    const parentMap = new Map();
    for (const channel of [...categories, ...rest]) {
        const overwrites = channel.overwrites
            .map((o) => ({
            id: o.id === '@everyone' ? guild.id : roleMap.get(o.id) ?? o.id,
            type: o.type,
            allow: BigInt(o.allow),
            deny: BigInt(o.deny),
        }))
            // Drop overwrites whose target no longer exists.
            .filter((o) => o.id === guild.id || guild.roles.cache.has(o.id) || /^\d{17,20}$/.test(o.id));
        const created = await guild.channels.create({
            name: channel.name,
            type: channel.type,
            parent: channel.parent ? parentMap.get(channel.parent) : undefined,
            topic: channel.topic ?? undefined,
            nsfw: channel.nsfw,
            rateLimitPerUser: channel.rateLimit,
            bitrate: channel.bitrate,
            userLimit: channel.userLimit,
            permissionOverwrites: overwrites,
            reason: 'Backup restore',
        }).catch((err) => {
            notes.push(`Could not recreate \`${channel.name}\` — ${err?.message?.slice(0, 50)}`);
            return null;
        });
        if (created && channel.type === ChannelType.GuildCategory) {
            parentMap.set(channel.name, created.id);
        }
        // Discord's channel-create limit bites hard on a big server.
        await pause(350);
    }
    logger.info({ guildId: guild.id, by: me, notes: notes.length }, 'backup restored');
    return notes;
}
const pause = (ms) => new Promise((r) => { setTimeout(r, ms).unref(); });
/* -------------------------------------------------------------- commands */
export function registerBackups(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, backupId]) {
            if (!interaction.isButton() || action !== 'confirm')
                return;
            const guild = interaction.guild;
            if (interaction.user.id !== guild.ownerId) {
                await interaction.reply({ content: 'Only the server owner can restore a backup.', flags: MessageFlags.Ephemeral });
                return;
            }
            const [backup] = await db.select().from(schema.serverBackups)
                .where(eq(schema.serverBackups.id, Number(backupId))).limit(1);
            if (!backup) {
                await interaction.reply({ content: 'That backup is gone.', flags: MessageFlags.Ephemeral });
                return;
            }
            // Drop the buttons, keep the card.
            await interaction.update({ components: [] });
            await interaction.followUp({
                content: `${emoji('warn2_amber')} Restoring **${backup.name}**. This takes a few minutes — do not run anything else.`,
            });
            const notes = await restore(guild, backup.payload, interaction.user.id);
            // The channel this was run in no longer exists, so report by DM.
            await interaction.user.send({
                content: statBlock(`## ${emoji('check2_green')}  Restore finished`, `**${backup.payload.channels.length}** channels and **${backup.payload.roles.length}** roles rebuilt in **${guild.name}**.`, notes.length ? `\n${emoji('warn2_amber')} **Notes**\n${notes.slice(0, 10).join('\n')}` : null),
            }).catch(() => undefined);
        },
    });
}
export const backup = defineCommand({
    name: 'backup',
    aliases: ['snapshot'],
    module: 'Moderation',
    description: 'Snapshot this server and rebuild it later',
    // Structure is sensitive; even listing it should not be public.
    userPermissions: [PermissionFlagsBits.Administrator],
    subcommands: {
        create: {
            name: 'create', aliases: ['new', 'save'], module: 'Moderation',
            description: 'Take a snapshot of the server',
            usage: 'backup create [name]',
            userPermissions: [PermissionFlagsBits.Administrator],
            cooldown: { uses: 2, windowMs: 60_000, scope: 'guild' },
            execute: async (ctx) => {
                const existing = await db.select().from(schema.serverBackups)
                    .where(eq(schema.serverBackups.guildId, ctx.guild.id));
                const { limit, LIMITS } = await import('../../../core/premium.js');
                const most = await limit(ctx.guild.id, 'backups');
                if (existing.length >= most) {
                    throw new UsageError(`${most} backups is the limit.`, most < LIMITS.backups.premium
                        ? `Delete an old one first, or keep up to ${LIMITS.backups.premium} with Premium (\`/premium buy\`).`
                        : 'Delete an old one first.');
                }
                // Fetch rather than trust the cache, or half the server goes missing.
                await ctx.guild.channels.fetch().catch(() => null);
                await ctx.guild.roles.fetch().catch(() => null);
                const payload = snapshot(ctx.guild);
                const [row] = await db.insert(schema.serverBackups).values({
                    guildId: ctx.guild.id,
                    code: code(),
                    name: ctx.rest().slice(0, 100) || `${ctx.guild.name} · ${new Date().toLocaleDateString('en-GB')}`,
                    createdBy: ctx.author.id,
                    payload,
                    channelCount: payload.channels.length,
                    roleCount: payload.roles.length,
                }).returning();
                return ctx.send({
                    description: statBlock(`## ${emoji('check2_green')}  Backup saved`, `**${row.name}**`, '', `${emoji('inbox_blue')} **Channels:** \`${payload.channels.length}\``, `${emoji('members_blue')} **Roles:** \`${payload.roles.length}\``, `${emoji('tag_pink')} **Code:** \`${row.code}\``, '', `-# Restore with \`${ctx.guildConfig.prefix}backup load ${row.code}\``),
                });
            },
        },
        load: {
            name: 'load', aliases: ['restore'], module: 'Moderation',
            description: 'Rebuild the server from a backup — destructive',
            usage: 'backup load <code>',
            // The owner only. This deletes every channel and role.
            ownerOnly: true,
            botPermissions: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles],
            execute: async (ctx) => {
                const wanted = ctx.args[0]?.toUpperCase();
                if (!wanted)
                    throw new UsageError('Give the backup code.', `See them with \`${ctx.guildConfig.prefix}backup list\`.`);
                const [found] = await db.select().from(schema.serverBackups).where(and(eq(schema.serverBackups.guildId, ctx.guild.id), eq(schema.serverBackups.code, wanted))).limit(1);
                if (!found)
                    throw new NotFoundError(`No backup with the code \`${wanted}\`.`);
                const channels = ctx.guild.channels.cache.size;
                const roles = ctx.guild.roles.cache.filter((r) => !r.managed && r.id !== ctx.guild.id).size;
                return ctx.send({
                    tone: 'danger',
                    description: statBlock(`## ${emoji('warn2_amber')}  This deletes the server as it is now`, `Restoring **${found.name}** will **delete all ${channels} channels and ${roles} roles**, `
                        + 'then rebuild from the snapshot.', '', `${emoji('cross2_red')} **Messages cannot be restored.** They are gone with the channels.`, `${emoji('members_blue')} Members and their roles are **not** restored.`, '', `-# Taken ${ts(found.createdAt)} · ${found.channelCount} channels, ${found.roleCount} roles`),
                    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid.build(NS, 'confirm', String(found.id)))
                            .setLabel('Delete everything and restore').setStyle(ButtonStyle.Danger))],
                });
            },
        },
        list: {
            name: 'list', module: 'Moderation',
            description: 'Every backup of this server',
            userPermissions: [PermissionFlagsBits.Administrator],
            execute: async (ctx) => {
                const rows = await db.select().from(schema.serverBackups)
                    .where(eq(schema.serverBackups.guildId, ctx.guild.id))
                    .orderBy(desc(schema.serverBackups.createdAt));
                if (!rows.length)
                    return ctx.warn(`No backups yet. Take one with \`${ctx.guildConfig.prefix}backup create\`.`);
                return ctx.send({
                    description: statBlock(`## ${emoji('inbox_blue')}  Backups`, ...rows.map((r) => `\`${r.code}\` **${r.name}**\n-# ${r.channelCount} channels · ${r.roleCount} roles · ${ts(r.createdAt)} · by <@${r.createdBy}>`)),
                });
            },
        },
        delete: {
            name: 'delete', aliases: ['remove'], module: 'Moderation',
            description: 'Delete a backup',
            usage: 'backup delete <code>',
            userPermissions: [PermissionFlagsBits.Administrator],
            execute: async (ctx) => {
                const wanted = ctx.args[0]?.toUpperCase();
                const gone = await db.delete(schema.serverBackups).where(and(eq(schema.serverBackups.guildId, ctx.guild.id), eq(schema.serverBackups.code, wanted ?? ''))).returning();
                if (!gone.length)
                    throw new NotFoundError('No backup with that code.');
                return ctx.ok(`Deleted **${gone[0].name}**.`);
            },
        },
    },
});
//# sourceMappingURL=backup.js.map