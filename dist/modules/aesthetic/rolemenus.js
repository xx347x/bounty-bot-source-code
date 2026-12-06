/**
 * Role menus: a posted card where people pick their own roles, with a button
 * per role or one dropdown.
 *
 *   ,role menu create #roles Colours @Red @Blue @Green     (Manage Roles)
 *   ,role menu add 3 @Purple 💜   ·  remove 3 @Red
 *   ,role menu style 3 dropdown   ·  single 3 on   (pick one at a time)
 *   ,role menu describe 3 Pick a colour for your name
 *   ,role menu list / repost / delete
 *
 * Buttons toggle: press once to get the role, again to drop it. A dropdown
 * sets them: what you pick is what you keep from that menu. "Single" menus
 * hold one role at a time, for things like colours. Replies are hidden, so the
 * channel stays clean.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, TextDisplayBuilder } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { assertRoleEditable } from '../../core/middleware.js';
import { NotFoundError, UsageError } from '../../core/errors.js';
import { db, schema } from '../../db/index.js';
import { logger } from '../../core/logger.js';
import { chosenAccent } from '../../core/branding.js';

const NS = 'rolemenu';
const T = schema.roleMenus;
const MAX_ROLES = 25;
const manage = [PermissionFlagsBits.ManageRoles];
const EMOJI = /^(<a?:\w{2,32}:\d{17,20}>|\p{Extended_Pictographic}(️|‍\p{Extended_Pictographic})*)$/u;

/* ------------------------------------------------------------ the card */
/** The menu's message: title, description, then a button per role (or a dropdown). */
export function menuMessage(menu, guild, accent) {
    const roles = menu.roles.map((r) => ({ ...r, role: guild.roles.cache.get(r.roleId) })).filter((r) => r.role);
    const container = new ContainerBuilder();
    // The server's own colour (,embedcolor), when it chose one.
    if (accent != null)
        container.setAccentColor(accent);
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${menu.title}${menu.description ? `\n${menu.description}` : ''}`));
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small));
    if (!roles.length) {
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent('-# No roles in this menu yet.'));
    }
    else if (menu.style === 'dropdown') {
        const select = new StringSelectMenuBuilder()
            .setCustomId(cid.build(NS, 's', menu.id))
            .setPlaceholder(menu.single ? 'Pick a role' : 'Pick your roles')
            .setMinValues(0)
            .setMaxValues(menu.single ? 1 : roles.length)
            .addOptions(roles.map((r) => {
                const option = new StringSelectMenuOptionBuilder().setLabel(r.role.name.slice(0, 100)).setValue(r.roleId);
                if (r.emoji)
                    option.setEmoji(r.emoji);
                return option;
            }));
        container.addActionRowComponents(new ActionRowBuilder().addComponents(select));
    }
    else {
        for (let i = 0; i < roles.length; i += 5) {
            container.addActionRowComponents(new ActionRowBuilder().addComponents(roles.slice(i, i + 5).map((r) => {
                const button = new ButtonBuilder().setCustomId(cid.build(NS, 'b', menu.id, r.roleId)).setLabel(r.role.name.slice(0, 80)).setStyle(ButtonStyle.Secondary);
                if (r.emoji)
                    button.setEmoji(r.emoji);
                return button;
            })));
        }
    }
    const how = menu.style === 'dropdown'
        ? (menu.single ? 'Pick one. Pick nothing to drop it.' : 'Pick any. What you leave unpicked is removed.')
        : (menu.single ? 'Pick one at a time. Press again to drop it.' : 'Pick any. Press again to drop one.');
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${how}`));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/* ------------------------------------------------------------ helpers */
const menusOf = (guildId) => db.select().from(T).where(eq(T.guildId, guildId)).orderBy(T.id);
async function menuFor(ctx, raw) {
    const id = Number(String(raw ?? '').replace(/^#/, ''));
    if (!Number.isInteger(id) || id < 1 || id > 2147483647)
        throw new UsageError('Give the menu\'s number, like `3`.', `\`${ctx.guildConfig.prefix}role menu list\` shows them.`);
    const [menu] = await db.select().from(T).where(and(eq(T.id, id), eq(T.guildId, ctx.guild.id))).limit(1);
    if (!menu)
        throw new NotFoundError(`This server has no role menu #${id}.`, `\`${ctx.guildConfig.prefix}role menu list\` shows them.`);
    return menu;
}
/** A role someone may put in a menu: real, not @everyone, not a bot's, and below both them and bounty. */
function checkRole(ctx, role) {
    if (role.id === ctx.guild.id)
        throw new UsageError('@everyone cannot go in a role menu.');
    if (role.managed)
        throw new UsageError(`${role} belongs to a bot or integration, so nobody can pick it.`);
    assertRoleEditable(ctx.member, role.id);
    return role;
}
const rolesIn = (ctx, args) => args
    .map((a) => a.match(/^<@&(\d{17,20})>$|^(\d{17,20})$/))
    .filter(Boolean)
    .map((m) => ctx.guild.roles.cache.get(m[1] ?? m[2]))
    .filter(Boolean);
/** Re-draws the posted menu after a change. A deleted message is no error: `repost` puts it back. */
async function refresh(ctx, menu) {
    const channel = ctx.guild.channels.cache.get(menu.channelId);
    const message = menu.messageId ? await channel?.messages.fetch(menu.messageId).catch(() => null) : null;
    if (!message)
        return false;
    await message.edit(menuMessage(menu, ctx.guild, chosenAccent(ctx.guildConfig)));
    return true;
}
async function save(menu, changes) {
    const [row] = await db.update(T).set(changes).where(eq(T.id, menu.id)).returning();
    return row;
}
const after = async (ctx, menu, text) => {
    const shown = await refresh(ctx, menu);
    return ctx.ok(shown ? text : `${text} The posted menu is gone, so \`${ctx.guildConfig.prefix}role menu repost ${menu.id}\` puts it back.`);
};

/* ------------------------------------------------------------ subcommands */
const create = {
    name: 'create', aliases: ['new', 'make'], module: 'Aesthetic', userPermissions: manage, botPermissions: manage,
    description: 'Post a menu where people pick their own roles',
    usage: 'role menu create [#channel] <title> <roles>',
    optionHints: { channel: 'Where to post it (here if empty)', title: 'The menu\'s heading', roles: 'The roles: @Red @Blue @Green' },
    examples: ['role menu create #roles Colours @Red @Blue @Green', 'role menu create Pings @Events @Updates'],
    execute: async (ctx) => {
        const args = [...ctx.args];
        const at = args.findIndex((a) => /^<#\d{17,20}>$/.test(a));
        const channel = at >= 0 ? ctx.guild.channels.cache.get(args.splice(at, 1)[0].slice(2, -1)) : ctx.channel;
        if (!channel?.isTextBased?.() || !channel.permissionsFor(ctx.guild.members.me)?.has(PermissionFlagsBits.SendMessages))
            throw new UsageError('rival cannot post in that channel.');
        const roles = rolesIn(ctx, args);
        if (!roles.length)
            throw new UsageError('Mention the roles to put in it, like `@Red @Blue`.');
        if (roles.length > MAX_ROLES)
            throw new UsageError(`A menu holds up to ${MAX_ROLES} roles.`);
        roles.forEach((r) => checkRole(ctx, r));
        const title = args.filter((a) => !/^<@&\d{17,20}>$|^\d{17,20}$/.test(a)).join(' ').trim().slice(0, 100) || 'Pick your roles';
        const [menu] = await db.insert(T).values({
            guildId: ctx.guild.id, channelId: channel.id, title, createdBy: ctx.author.id,
            roles: [...new Map(roles.map((r) => [r.id, { roleId: r.id, emoji: null }])).values()],
        }).returning();
        const posted = await channel.send(menuMessage(menu, ctx.guild, chosenAccent(ctx.guildConfig))).catch(async (err) => {
            await db.delete(T).where(eq(T.id, menu.id));
            throw new UsageError(`rival could not post there (${err.message}).`);
        });
        await save(menu, { messageId: posted.id });
        return ctx.ok(`Posted role menu **#${menu.id}** in ${channel}. Change it with \`${ctx.guildConfig.prefix}role menu add ${menu.id} @role\`, \`style\`, \`single\` or \`describe\`.`);
    },
};

const add = {
    name: 'add', aliases: ['addrole'], module: 'Aesthetic', userPermissions: manage, botPermissions: manage,
    description: 'Add a role to a menu, with an emoji if you like',
    usage: 'role menu add <menu> <role> [emoji]',
    optionHints: { menu: 'The menu\'s number', role: 'The role to add', emoji: 'Shown on its button' },
    examples: ['role menu add 3 @Purple', 'role menu add 3 @Purple 💜'],
    execute: async (ctx) => {
        const menu = await menuFor(ctx, ctx.args[0]);
        const [role] = rolesIn(ctx, ctx.args.slice(1));
        if (!role)
            throw new UsageError('Mention the role to add.');
        checkRole(ctx, role);
        const emoji = ctx.args.slice(1).find((a) => EMOJI.test(a)) ?? null;
        const already = menu.roles.some((r) => r.roleId === role.id);
        if (!already && menu.roles.length >= MAX_ROLES)
            throw new UsageError(`A menu holds up to ${MAX_ROLES} roles.`);
        // A role already there keeps its place and just takes the new emoji.
        const roles = already
            ? menu.roles.map((r) => (r.roleId === role.id ? { roleId: role.id, emoji } : r))
            : [...menu.roles, { roleId: role.id, emoji }];
        const updated = await save(menu, { roles });
        return after(ctx, updated, `${already ? 'Updated' : 'Added'} ${role} in menu #${menu.id}.`);
    },
};

const remove = {
    name: 'remove', aliases: ['removerole', 'rm'], module: 'Aesthetic', userPermissions: manage, botPermissions: manage,
    description: 'Take a role out of a menu',
    usage: 'role menu remove <menu> <role>',
    examples: ['role menu remove 3 @Red'],
    execute: async (ctx) => {
        const menu = await menuFor(ctx, ctx.args[0]);
        const id = ctx.args[1]?.match(/\d{17,20}/)?.[0];
        if (!id || !menu.roles.some((r) => r.roleId === id))
            throw new UsageError('Mention a role that is in that menu.');
        const updated = await save(menu, { roles: menu.roles.filter((r) => r.roleId !== id) });
        return after(ctx, updated, `Removed <@&${id}> from menu #${menu.id}.`);
    },
};

const style = {
    name: 'style', aliases: ['type', 'look'], module: 'Aesthetic', userPermissions: manage,
    description: 'Buttons or a dropdown',
    usage: 'role menu style <menu> <buttons|dropdown>',
    examples: ['role menu style 3 dropdown'],
    execute: async (ctx) => {
        const menu = await menuFor(ctx, ctx.args[0]);
        const wanted = /^(drop|select|menu|list)/i.test(ctx.args[1] ?? '') ? 'dropdown' : /^button/i.test(ctx.args[1] ?? '') ? 'buttons' : null;
        if (!wanted)
            throw new UsageError('Pick `buttons` or `dropdown`.');
        const updated = await save(menu, { style: wanted });
        return after(ctx, updated, `Menu #${menu.id} now uses ${wanted === 'dropdown' ? 'a dropdown' : 'buttons'}.`);
    },
};

const single = {
    name: 'single', aliases: ['one', 'unique'], module: 'Aesthetic', userPermissions: manage,
    description: 'Let people hold only one role from a menu (for colours)',
    usage: 'role menu single <menu> <on|off>',
    examples: ['role menu single 3 on'],
    execute: async (ctx) => {
        const menu = await menuFor(ctx, ctx.args[0]);
        const on = /^(on|yes|true|enable)$/i.test(ctx.args[1] ?? '') ? true : /^(off|no|false|disable)$/i.test(ctx.args[1] ?? '') ? false : null;
        if (on === null)
            throw new UsageError('Say `on` or `off`.');
        const updated = await save(menu, { single: on });
        return after(ctx, updated, on ? `Menu #${menu.id}: one role at a time.` : `Menu #${menu.id}: any number of roles.`);
    },
};

/** `title` changes the heading, `describe` the line under it. */
const textSetter = (field) => ({
    name: field === 'title' ? 'title' : 'describe',
    aliases: field === 'title' ? ['rename', 'heading'] : ['description', 'desc'],
    module: 'Aesthetic', userPermissions: manage,
    description: field === 'title' ? 'Change a menu\'s heading' : 'Change the line under a menu\'s heading (empty removes it)',
    usage: `role menu ${field === 'title' ? 'title' : 'describe'} <menu> ${field === 'title' ? '<text>' : '[text]'}`,
    examples: [field === 'title' ? 'role menu title 3 Colour roles' : 'role menu describe 3 Pick a colour for your name'],
    execute: async (ctx) => {
        const menu = await menuFor(ctx, ctx.args[0]);
        const text = ctx.rest(1);
        if (field === 'title' && !text)
            throw new UsageError('Give the new heading.');
        const updated = await save(menu, field === 'title' ? { title: text.slice(0, 100) } : { description: text ? text.slice(0, 1000) : null });
        return after(ctx, updated, field === 'title' ? `New heading for menu #${menu.id}.` : text ? `Updated the line under menu #${menu.id}.` : `Removed the line under menu #${menu.id}.`);
    },
});

const list = {
    name: 'list', aliases: ['all', 'ls'], module: 'Aesthetic', userPermissions: manage,
    description: 'Every role menu in this server',
    usage: 'role menu list',
    execute: async (ctx) => {
        const menus = await menusOf(ctx.guild.id);
        if (!menus.length)
            return ctx.send({ description: `No role menus yet. Make one with \`${ctx.guildConfig.prefix}role menu create #channel Title @role @role\`.`, timestamp: false });
        return ctx.send({
            title: 'Role menus',
            description: menus.map((m) => `**#${m.id}** ${m.title} · <#${m.channelId}> · ${m.roles.length} role${m.roles.length === 1 ? '' : 's'} · ${m.style}${m.single ? ', one at a time' : ''}${m.messageId ? ` · [open](https://discord.com/channels/${m.guildId}/${m.channelId}/${m.messageId})` : ''}`).join('\n').slice(0, 3800),
            timestamp: false,
        });
    },
};

const repost = {
    name: 'repost', aliases: ['post', 'send', 'move'], module: 'Aesthetic', userPermissions: manage,
    description: 'Post a menu again (here, or in another channel)',
    usage: 'role menu repost <menu> [#channel]',
    examples: ['role menu repost 3', 'role menu repost 3 #roles'],
    execute: async (ctx) => {
        const menu = await menuFor(ctx, ctx.args[0]);
        const channelId = ctx.args[1]?.match(/^<#(\d{17,20})>$/)?.[1];
        const channel = channelId ? ctx.guild.channels.cache.get(channelId) : ctx.channel;
        if (!channel?.isTextBased?.() || !channel.permissionsFor(ctx.guild.members.me)?.has(PermissionFlagsBits.SendMessages))
            throw new UsageError('rival cannot post in that channel.');
        // The old copy goes, so there is only ever one of each menu.
        const old = await ctx.guild.channels.cache.get(menu.channelId)?.messages.fetch(menu.messageId ?? '0').catch(() => null);
        await old?.delete().catch(() => undefined);
        const posted = await channel.send(menuMessage(menu, ctx.guild, chosenAccent(ctx.guildConfig)));
        await save(menu, { channelId: channel.id, messageId: posted.id });
        return ctx.ok(`Posted menu #${menu.id} in ${channel}.`);
    },
};

const deleteMenu = {
    name: 'delete', aliases: ['del'], module: 'Aesthetic', userPermissions: manage,
    description: 'Delete a role menu and its message (the roles stay)',
    usage: 'role menu delete <menu>',
    examples: ['role menu delete 3'],
    execute: async (ctx) => {
        const menu = await menuFor(ctx, ctx.args[0]);
        const old = await ctx.guild.channels.cache.get(menu.channelId)?.messages.fetch(menu.messageId ?? '0').catch(() => null);
        await old?.delete().catch(() => undefined);
        await db.delete(T).where(eq(T.id, menu.id));
        return ctx.ok(`Deleted role menu #${menu.id}. Nobody lost a role.`);
    },
};

/** `,role menu …`; added to the role command in utility.js. */
export const roleMenu = {
    name: 'menu', aliases: ['menus', 'panel', 'selfroles'], module: 'Aesthetic',
    description: 'Menus where people pick their own roles',
    userPermissions: manage,
    subcommands: Object.fromEntries([create, add, remove, style, single, textSetter('title'), textSetter('describe'), list, repost, deleteMenu].map((c) => [c.name, c])),
};

/* ------------------------------------------------------------ the buttons */
/** A menu by id, briefly cached: a busy menu is pressed far more often than it changes. */
const cache = new Map();
async function loadMenu(id) {
    const hit = cache.get(id);
    if (hit && Date.now() - hit.at < 30_000)
        return hit.menu;
    const [menu] = await db.select().from(T).where(eq(T.id, Number(id))).limit(1);
    cache.set(id, { menu: menu ?? null, at: Date.now() });
    return menu ?? null;
}
export function registerRoleMenus(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, menuId, roleId]) {
            // Plain text: the reply was deferred without the card flag, and Discord will not add it on an edit.
            const privately = (content) => (interaction.deferred || interaction.replied
                ? interaction.editReply({ content, plain: true, allowedMentions: { parse: [] } })
                : interaction.reply({ content, flags: MessageFlags.Ephemeral, plain: true, allowedMentions: { parse: [] } }));
            if (!interaction.inGuild())
                return;
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const menu = await loadMenu(menuId).catch(() => null);
            if (!menu || menu.guildId !== interaction.guildId)
                return privately('This role menu was deleted.');
            const guild = interaction.guild;
            const member = await guild.members.fetch(interaction.user.id).catch(() => null);
            const me = guild.members.me;
            if (!member || !me?.permissions.has(PermissionFlagsBits.ManageRoles))
                return privately('rival is missing Manage Roles, so it cannot give roles right now.');
            const menuRoles = menu.roles.map((r) => guild.roles.cache.get(r.roleId)).filter(Boolean);
            const givable = (role) => !role.managed && me.roles.highest.comparePositionTo(role) > 0;
            try {
                if (action === 'b') {
                    const role = menuRoles.find((r) => r.id === roleId);
                    if (!role)
                        return privately('That role no longer exists.');
                    if (!givable(role))
                        return privately(`rival cannot give ${role}: it sits above rival's highest role.`);
                    if (member.roles.cache.has(role.id)) {
                        await member.roles.remove(role, `Role menu #${menu.id}`);
                        return privately(`Removed ${role}.`);
                    }
                    const drop = menu.single ? menuRoles.filter((r) => r.id !== role.id && member.roles.cache.has(r.id) && givable(r)) : [];
                    if (drop.length)
                        await member.roles.remove(drop, `Role menu #${menu.id} (one at a time)`);
                    await member.roles.add(role, `Role menu #${menu.id}`);
                    return privately(`Added ${role}.${drop.length ? ` Removed ${drop.join(', ')}.` : ''}`);
                }
                if (action === 's' && interaction.isStringSelectMenu()) {
                    const wanted = new Set(interaction.values);
                    const give = menuRoles.filter((r) => wanted.has(r.id) && !member.roles.cache.has(r.id) && givable(r));
                    const take = menuRoles.filter((r) => !wanted.has(r.id) && member.roles.cache.has(r.id) && givable(r));
                    if (take.length)
                        await member.roles.remove(take, `Role menu #${menu.id}`);
                    if (give.length)
                        await member.roles.add(give, `Role menu #${menu.id}`);
                    const said = [give.length ? `Added ${give.join(', ')}.` : null, take.length ? `Removed ${take.join(', ')}.` : null].filter(Boolean);
                    return privately(said.join(' ') || 'No change: you already had exactly those.');
                }
            }
            catch (err) {
                logger.warn({ err: err?.message, menu: menu.id }, 'role menu could not change roles');
                return privately('Discord would not let rival change your roles. A server admin may need to move rival\'s role higher.');
            }
            return undefined;
        },
    });
}
