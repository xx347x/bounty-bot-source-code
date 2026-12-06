/**
 * `server fakeperms`: give a role a permission for bounty's commands only.
 *
 *   ,fakeperms add @Mods ban timeout    let @Mods use ban and timeout commands
 *   ,fakeperms remove @Mods ban         take one back
 *   ,fakeperms remove @Mods             take them all back
 *   ,fakeperms list                     who has what
 *   ,fakeperms reset                    clear every fake permission
 *   ,fakeperms permissions              what can be faked
 *
 * Lives under `server` to stay clear of Discord's 100 slash command limit.
 * Changing it needs the real Administrator permission (or ownership), checked
 * here rather than through userPermissions, which fake permissions satisfy.
 */
import { eq } from 'drizzle-orm';
import { PermissionError, UsageError } from '../../core/errors.js';
import { emoji } from '../../core/emoji.js';
import { addShortcuts } from '../../core/registry.js';
import { canManageFakePerms, FAKE_PERMISSIONS, fakePermLabel, resolveFakePerm } from '../../core/fakeperms.js';
import { db, getGuildConfig, invalidateGuild, schema } from '../../db/index.js';

function requireAdmin(ctx) {
    if (!canManageFakePerms(ctx.member))
        throw new PermissionError('Only the server owner and real Administrators can change fake permissions.');
}
async function save(ctx, map) {
    await getGuildConfig(ctx.guild.id); // makes sure the row exists
    await db.update(schema.guilds).set({ fakePermissions: map, updatedAt: new Date() }).where(eq(schema.guilds.id, ctx.guild.id));
    await invalidateGuild(ctx.guild.id);
}
const current = (ctx) => ({ ...(ctx.guildConfig.fakePermissions ?? {}) });
function checkRole(ctx, role) {
    if (role.id === ctx.guild.id)
        throw new UsageError('Pick a real role, not @everyone.');
    if (role.managed)
        throw new UsageError(`${role} belongs to a bot or integration.`);
}
function parsePerms(ctx, from) {
    const words = ctx.args.slice(from).flatMap((a) => a.split(','));
    const perms = [], unknown = [];
    for (const w of words.filter(Boolean)) {
        const p = resolveFakePerm(w);
        if (p) perms.push(p);
        else unknown.push(w);
    }
    if (unknown.length)
        throw new UsageError(`Unknown permission${unknown.length === 1 ? '' : 's'}: ${unknown.map((u) => `\`${u.slice(0, 30)}\``).join(', ')}`, `See ${ctx.guildConfig.prefix}fakeperms permissions for the list.`);
    return [...new Set(perms)];
}

const add = {
    name: 'add', aliases: ['grant', 'give'], module: 'Moderation',
    description: 'Let a role use rival commands that need a permission it does not have',
    usage: 'server fakeperms add <role> <permissions…>',
    examples: ['fakeperms add @Mods ban timeout', 'fakeperms add @Helpers messages'],
    execute: async (ctx) => {
        requireAdmin(ctx);
        const role = await ctx.resolveRole(0);
        checkRole(ctx, role);
        const perms = parsePerms(ctx, 1);
        if (!perms.length)
            throw new UsageError('Which permissions?', `Example: ${ctx.guildConfig.prefix}fakeperms add ${role.name} ban timeout`);
        const map = current(ctx);
        map[role.id] = [...new Set([...(map[role.id] ?? []), ...perms])];
        await save(ctx, map);
        return ctx.ok(`${role} can now use rival commands that need ${perms.map((p) => `**${fakePermLabel(p)}**`).join(', ')}.`, {
            footer: 'Only for rival commands. Discord itself is unchanged.',
        });
    },
};

const remove = {
    name: 'remove', aliases: ['revoke', 'take'], module: 'Moderation',
    description: 'Take fake permissions back from a role',
    usage: 'server fakeperms remove <role> [permissions…]',
    examples: ['fakeperms remove @Mods ban', 'fakeperms remove @Mods'],
    execute: async (ctx) => {
        requireAdmin(ctx);
        const role = await ctx.resolveRole(0);
        const map = current(ctx);
        if (!map[role.id]?.length)
            throw new UsageError(`${role} has no fake permissions.`);
        const perms = parsePerms(ctx, 1);
        const left = perms.length ? map[role.id].filter((p) => !perms.includes(p)) : [];
        if (left.length) map[role.id] = left;
        else delete map[role.id];
        await save(ctx, map);
        return ctx.ok(perms.length
            ? `Took ${perms.map((p) => `**${fakePermLabel(p)}**`).join(', ')} from ${role}.`
            : `${role} has no fake permissions any more.`);
    },
};

const list = {
    name: 'list', aliases: ['show', 'view'], module: 'Moderation',
    description: 'Every role with fake permissions',
    usage: 'server fakeperms list',
    execute: async (ctx) => {
        const map = current(ctx);
        const rows = Object.entries(map).filter(([id, perms]) => ctx.guild.roles.cache.has(id) && perms?.length);
        if (!rows.length) {
            return ctx.send({
                title: `${emoji('key')} Fake permissions`,
                description: `No role has any yet.\nGive one with \`${ctx.guildConfig.prefix}fakeperms add @role ban timeout\`.`,
            });
        }
        return ctx.send({
            title: `${emoji('key')} Fake permissions`,
            description: '-# These roles can use the matching rival commands. Discord itself is unchanged.',
            fields: rows.slice(0, 20).map(([id, perms]) => ({
                name: `@${ctx.guild.roles.cache.get(id).name}`,
                value: perms.map((p) => `\`${fakePermLabel(p)}\``).join(' '),
            })),
        });
    },
};

const reset = {
    name: 'reset', aliases: ['clear'], module: 'Moderation',
    description: 'Remove every fake permission in this server',
    usage: 'server fakeperms reset',
    execute: async (ctx) => {
        requireAdmin(ctx);
        const count = Object.keys(current(ctx)).length;
        if (!count)
            throw new UsageError('There are no fake permissions to clear.');
        await save(ctx, {});
        return ctx.ok(`Cleared fake permissions from ${count} role${count === 1 ? '' : 's'}.`);
    },
};

const permissions = {
    name: 'permissions', aliases: ['perms', 'available'], module: 'Moderation',
    description: 'The permissions a role can be given',
    usage: 'server fakeperms permissions',
    execute: async (ctx) => ctx.send({
        title: `${emoji('key')} Permissions you can fake`,
        description: FAKE_PERMISSIONS.map(([name, label, what]) => `**${label}** \`${resolveShort(name)}\`\n-# ${what}`).join('\n'),
        footer: `Use the short name or the full one: ${ctx.guildConfig.prefix}fakeperms add @role ban`,
    }),
};
const SHORT_NAME = { Administrator: 'admin', ManageGuild: 'server', ManageRoles: 'roles', ManageChannels: 'channels', ManageMessages: 'messages',
    ManageNicknames: 'nicknames', ManageWebhooks: 'webhooks', ManageGuildExpressions: 'emojis', BanMembers: 'ban', KickMembers: 'kick',
    ModerateMembers: 'timeout', MuteMembers: 'mute', DeafenMembers: 'deafen', MoveMembers: 'move', MentionEveryone: 'everyone', ViewAuditLog: 'auditlog' };
const resolveShort = (name) => SHORT_NAME[name] ?? name;

/** The `fakeperms` group, mounted under `server`. */
export const fakePermsGroup = {
    name: 'fakeperms',
    aliases: ['fakepermissions', 'fp'],
    module: 'Moderation',
    description: 'Give roles permissions for rival commands only',
    subcommands: { add, remove, list, reset, permissions },
};

addShortcuts({ fakeperms: 'server fakeperms', fakepermissions: 'server fakeperms', fp: 'server fakeperms' });
