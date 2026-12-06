/**
 * `dropdownrole`: self-assigned roles from a dropdown (hesis, 2026-11-27: "Allow members to self-assign roles via a
 * dropdown menu").
 *
 *   dropdownrole <roles...> [| title]       post a menu in this channel
 *   dropdownrole add <menu> <roles...>      add roles to a menu
 *   dropdownrole remove <menu> <roles...>   take roles off a menu
 *   dropdownrole list / delete <menu>
 *
 * Members pick any of the roles: each one picked is given, or taken off if they already have it (a dropdown can't
 * show each person what they already have, so picking toggles).
 * Roles that carry staff permissions, sit above bounty, belong to a bot or are @everyone can't go on a menu.
 * Menus are kept in dropdown_role_menus; the select's id carries the menu's number.
 */
import { ActionRowBuilder, MessageFlags, PermissionFlagsBits, StringSelectMenuBuilder } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../../db/index.js';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { buildEmbed } from '../../../core/branding.js';
import { NotFoundError, UsageError } from '../../../core/errors.js';
import { logger } from '../../../core/logger.js';

const NS = 'ddrole';
const MAX_ROLES = 25;
const STAFF = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'BanMembers', 'KickMembers', 'ModerateMembers',
    'ManageMessages', 'ManageWebhooks', 'MentionEveryone', 'ManageGuildExpressions'].map((p) => PermissionFlagsBits[p]).filter(Boolean);
const p = (ctx) => ctx.guildConfig.prefix;

/** Why a role can't go on a menu, or null. */
function refusal(guild, role) {
    if (role.id === guild.id)
        return 'everyone already has @everyone';
    if (role.managed)
        return 'it belongs to a bot or a booster perk';
    if (STAFF.some((bit) => role.permissions.has(bit, false)))
        return 'it has staff permissions';
    if (guild.members.me.roles.highest.comparePositionTo(role) <= 0)
        return 'it is above rival\'s highest role';
    return null;
}
/** Roles from `from` up to a `|`; the rest after `|` is the title. */
async function rolesAndTitle(ctx, from) {
    const roles = [], refused = [];
    let i = from;
    for (; i < ctx.args.length; i += 1) {
        if (ctx.args[i] === '|')
            break;
        const role = await ctx.resolveRole(i);
        const why = refusal(ctx.guild, role);
        if (why)
            refused.push(`${role}: ${why}`);
        else if (!roles.some((r) => r.id === role.id))
            roles.push(role);
    }
    const title = ctx.args.slice(i + 1).join(' ').trim();
    return { roles, refused, title };
}
const toEntry = (role) => ({ id: role.id, label: role.name.slice(0, 100) });

function menuMessage(menu, guild) {
    const roles = (menu.roles ?? []).filter((r) => guild.roles.cache.has(r.id)).slice(0, MAX_ROLES);
    const select = new StringSelectMenuBuilder()
        .setCustomId(cid.build(NS, 'pick', menu.id))
        .setPlaceholder('Pick your roles')
        .setMinValues(0)
        .setMaxValues(Math.max(1, Math.min(menu.maxPicks ?? MAX_ROLES, roles.length || 1)))
        .addOptions(roles.length ? roles.map((r) => ({ label: guild.roles.cache.get(r.id)?.name.slice(0, 100) ?? r.label, value: r.id })) : [{ label: 'No roles yet', value: 'none' }]);
    if (!roles.length)
        select.setDisabled(true);
    return {
        embeds: [buildEmbed({}, {
                title: menu.title,
                description: `${roles.map((r) => `<@&${r.id}>`).join('\n') || 'No roles on this menu yet.'}\n\n-# Pick a role to get it. Pick it again to take it off.`,
                timestamp: false,
            })],
        components: [new ActionRowBuilder().addComponents(select)],
        allowedMentions: { parse: [] },
    };
}
async function menuOf(ctx, raw) {
    const id = Number(String(raw ?? '').replace(/^#/, ''));
    if (!Number.isInteger(id) || id <= 0)
        throw new UsageError('Give the menu number (shown by `dropdownrole list`).');
    const [menu] = await db.select().from(schema.dropdownRoleMenus).where(and(eq(schema.dropdownRoleMenus.id, id), eq(schema.dropdownRoleMenus.guildId, ctx.guild.id)));
    if (!menu)
        throw new NotFoundError(`There is no menu #${id} here.`);
    return menu;
}
async function refresh(guild, menu) {
    const channel = guild.channels.cache.get(menu.channelId);
    const message = menu.messageId ? await channel?.messages?.fetch(menu.messageId).catch(() => null) : null;
    if (!message)
        return false;
    await message.edit(menuMessage(menu, guild));
    return true;
}

const MANAGE = { userPermissions: [PermissionFlagsBits.ManageRoles], botPermissions: [PermissionFlagsBits.ManageRoles] };

export const dropdownrole = defineCommand({
    name: 'dropdownrole',
    aliases: ['ddrole', 'rolemenu', 'selfroles'],
    module: 'Aesthetic',
    description: 'Allow members to self-assign roles via a dropdown menu',
    usage: 'dropdownrole <roles...> [| title]',
    examples: ['dropdownrole @Red @Blue @Green | Pick a colour', 'dropdownrole add 3 @Purple', 'dropdownrole list'],
    ...MANAGE,
    execute: async (ctx) => {
        if (!ctx.args.length)
            throw new UsageError('Name the roles to put on the menu.', `Example: \`${p(ctx)}dropdownrole @Red @Blue | Pick a colour\``);
        const { roles, refused, title } = await rolesAndTitle(ctx, 0);
        if (!roles.length)
            throw new UsageError(`None of those roles can go on a menu.${refused.length ? `\n${refused.join('\n')}` : ''}`);
        if (roles.length > MAX_ROLES)
            throw new UsageError(`${MAX_ROLES} roles on one menu is the most.`);
        const perms = ctx.guild.members.me.permissionsIn(ctx.channel);
        if (!perms.has(PermissionFlagsBits.SendMessages) || !perms.has(PermissionFlagsBits.EmbedLinks))
            throw new UsageError('rival can\'t post in this channel (it needs Send Messages and Embed Links).');
        const [menu] = await db.insert(schema.dropdownRoleMenus).values({
            guildId: ctx.guild.id, channelId: ctx.channel.id, title: (title || 'Pick your roles').slice(0, 100),
            roles: roles.map(toEntry), createdBy: ctx.author.id,
        }).returning();
        const posted = await ctx.channel.send(menuMessage(menu, ctx.guild));
        await db.update(schema.dropdownRoleMenus).set({ messageId: posted.id }).where(eq(schema.dropdownRoleMenus.id, menu.id));
        return ctx.ok(`Menu **#${menu.id}** is up with ${roles.length} role${roles.length === 1 ? '' : 's'}.${refused.length ? `\nLeft out:\n${refused.join('\n')}` : ''}`, { footer: `${p(ctx)}dropdownrole add ${menu.id} @role adds more` });
    },
    subcommands: {
        add: {
            name: 'add', module: 'Aesthetic', ...MANAGE,
            description: 'Add roles to a menu',
            usage: 'dropdownrole add <menu> <roles...>',
            execute: async (ctx) => {
                const menu = await menuOf(ctx, ctx.args[0]);
                const { roles, refused } = await rolesAndTitle(ctx, 1);
                const next = [...menu.roles, ...roles.filter((r) => !menu.roles.some((x) => x.id === r.id)).map(toEntry)];
                if (next.length > MAX_ROLES)
                    throw new UsageError(`${MAX_ROLES} roles on one menu is the most.`);
                if (next.length === menu.roles.length)
                    throw new UsageError(refused.length ? refused.join('\n') : 'Those roles are already on it.');
                const [saved] = await db.update(schema.dropdownRoleMenus).set({ roles: next }).where(eq(schema.dropdownRoleMenus.id, menu.id)).returning();
                const ok = await refresh(ctx.guild, saved);
                return ctx.ok(`Menu #${menu.id} now has ${next.length} roles.${ok ? '' : ' Its message is gone, so post a new menu.'}${refused.length ? `\nLeft out:\n${refused.join('\n')}` : ''}`);
            },
        },
        remove: {
            name: 'remove', aliases: ['take'], module: 'Aesthetic', ...MANAGE,
            description: 'Take roles off a menu',
            usage: 'dropdownrole remove <menu> <roles...>',
            execute: async (ctx) => {
                const menu = await menuOf(ctx, ctx.args[0]);
                const drop = new Set();
                for (let i = 1; i < ctx.args.length; i += 1)
                    drop.add((await ctx.resolveRole(i)).id);
                const next = menu.roles.filter((r) => !drop.has(r.id));
                const [saved] = await db.update(schema.dropdownRoleMenus).set({ roles: next }).where(eq(schema.dropdownRoleMenus.id, menu.id)).returning();
                await refresh(ctx.guild, saved);
                return ctx.ok(`Menu #${menu.id} now has ${next.length} role${next.length === 1 ? '' : 's'}.`);
            },
        },
        list: {
            name: 'list', aliases: ['all'], module: 'Aesthetic', ...MANAGE,
            description: 'Every dropdown role menu here',
            execute: async (ctx) => {
                const rows = await db.select().from(schema.dropdownRoleMenus).where(eq(schema.dropdownRoleMenus.guildId, ctx.guild.id));
                if (!rows.length)
                    return ctx.ok('No dropdown role menus here yet.');
                return ctx.send({ title: 'Dropdown role menus', description: rows.slice(0, 25).map((m) => `**#${m.id}** ${m.title} · <#${m.channelId}> · ${m.roles.length} roles`).join('\n') });
            },
        },
        delete: {
            name: 'delete', aliases: ['del'], module: 'Aesthetic', ...MANAGE,
            description: 'Delete a menu and its message',
            usage: 'dropdownrole delete <menu>',
            execute: async (ctx) => {
                const menu = await menuOf(ctx, ctx.args[0]);
                const channel = ctx.guild.channels.cache.get(menu.channelId);
                if (menu.messageId)
                    await channel?.messages?.delete(menu.messageId).catch(() => undefined);
                await db.delete(schema.dropdownRoleMenus).where(eq(schema.dropdownRoleMenus.id, menu.id));
                return ctx.ok(`Menu #${menu.id} is gone. Roles people already picked are kept.`);
            },
        },
    },
});

export function registerDropdownRoles(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, menuId]) {
            if (action !== 'pick' || !interaction.isStringSelectMenu() || !interaction.guild)
                return;
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const [menu] = await db.select().from(schema.dropdownRoleMenus).where(eq(schema.dropdownRoleMenus.id, Number(menuId)));
            if (!menu || menu.guildId !== interaction.guild.id)
                return interaction.editReply('This menu was deleted.');
            const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
            if (!member)
                return interaction.editReply('You are not in this server.');
            const picked = new Set(interaction.values.filter((v) => menu.roles.some((r) => r.id === v)));
            const add = [], remove = [], stuck = [];
            for (const entry of menu.roles) {
                const role = interaction.guild.roles.cache.get(entry.id);
                if (!role)
                    continue;
                // Checked again here: the role may have gained staff permissions since it went on the menu.
                if (refusal(interaction.guild, role)) {
                    if (picked.has(role.id))
                        stuck.push(role);
                    continue;
                }
                if (!picked.has(role.id))
                    continue;
                if (member.roles.cache.has(role.id))
                    remove.push(role);
                else
                    add.push(role);
            }
            try {
                if (add.length)
                    await member.roles.add(add, `dropdown role menu #${menu.id}`);
                if (remove.length)
                    await member.roles.remove(remove, `dropdown role menu #${menu.id}`);
            }
            catch (err) {
                logger.warn({ err: err?.message, menu: menu.id }, 'dropdown role change failed');
                return interaction.editReply('rival couldn\'t change your roles. Ask a moderator to check rival\'s role is above these ones.');
            }
            const parts = [add.length ? `Added ${add.join(' ')}` : '', remove.length ? `Removed ${remove.join(' ')}` : '', stuck.length ? `Couldn't give ${stuck.join(' ')}` : ''].filter(Boolean);
            return interaction.editReply({ content: parts.join('\n') || 'No changes.', allowedMentions: { parse: [] } });
        },
    });
}
