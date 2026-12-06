/**
 * Booster roles: every server booster can make one role of their own, with a
 * name, colour and icon, and nobody else can touch it. When they stop
 * boosting, the role is deleted.
 */
import { Events, PermissionFlagsBits } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { defineCommand, parseHex } from '../../../core/command.js';
import { PermissionError, UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import { logger } from '../../../core/logger.js';
import { db, schema } from '../../../db/index.js';

const t = schema.boosterRoles;
async function mine(guildId, userId) {
    const [row] = await db.select().from(t).where(and(eq(t.guildId, guildId), eq(t.userId, userId))).limit(1);
    return row ?? null;
}
async function config(guildId) {
    const [row] = await db.select().from(schema.boosterRoleConfigs).where(eq(schema.boosterRoleConfigs.guildId, guildId)).limit(1);
    return row ?? null;
}
const needBooster = (ctx) => {
    if (!ctx.member.premiumSince && ctx.guild.ownerId !== ctx.author.id)
        throw new PermissionError('Booster roles are for server boosters.', 'Boost the server to make your own role.');
};
async function ownRole(ctx) {
    const row = await mine(ctx.guild.id, ctx.author.id);
    const role = row ? ctx.guild.roles.cache.get(row.roleId) : null;
    if (!role)
        throw new UsageError(`You do not have a booster role yet. Make one with \`${ctx.guildConfig.prefix}boosterrole create <name>\`.`);
    return role;
}
/** Names that could impersonate staff or ping everyone are refused. */
const badName = (name) => /@(everyone|here)|discord|admin|moderator|\bmod\b|owner|staff/i.test(name);

export class BoosterRoleEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        // Stopped boosting, or left: the role goes.
        const drop = async (member) => {
            const row = await mine(member.guild.id, member.id);
            if (!row) return;
            await member.guild.roles.cache.get(row.roleId)?.delete('Stopped boosting').catch(() => undefined);
            await db.delete(t).where(and(eq(t.guildId, member.guild.id), eq(t.userId, member.id)));
        };
        this.client.on(Events.GuildMemberUpdate, (before, after) => {
            // A member bounty did not have in memory arrives with an empty "before", so an unboost
            // can't be seen by comparing. Then anyone not boosting who still has a booster role loses it
            // (looked up in the database, at most once a minute per person).
            if (before.partial ? !after.premiumSince && this.mayCheck(after) : before.premiumSince && !after.premiumSince)
                void drop(after).catch((err) => logger.warn({ err: err.message }, 'booster role cleanup failed'));
        });
        this.client.on(Events.GuildMemberRemove, (member) => void drop(member).catch(() => undefined));
    }
    /** At most one database check a minute for each person whose update came without a "before". */
    mayCheck(member) {
        this.checked ??= new Map();
        const key = `${member.guild.id}:${member.id}`;
        if (Date.now() - (this.checked.get(key) ?? 0) < 60_000)
            return false;
        this.checked.set(key, Date.now());
        if (this.checked.size > 20000)
            this.checked.clear();
        return true;
    }
}

export const boosterrole = defineCommand({
    name: 'boosterrole',
    aliases: ['br', 'boostrole', 'customrole'],
    module: 'Aesthetic',
    description: 'Boosters: make and style your own role',
    usage: 'boosterrole',
    slash: false,
    botPermissions: [PermissionFlagsBits.ManageRoles],
    execute: async (ctx) => {
        const row = await mine(ctx.guild.id, ctx.author.id);
        const role = row ? ctx.guild.roles.cache.get(row.roleId) : null;
        const p = ctx.guildConfig.prefix;
        return ctx.send({
            title: `${emoji('gift')} Booster role`,
            description: role ? `Your role is ${role}.` : ctx.member.premiumSince ? `You can make one: \`${p}boosterrole create <name>\`.` : 'Boost the server to make your own role.',
            footer: `${p}boosterrole create · name · color · icon · delete`,
        });
    },
    subcommands: {
        create: {
            name: 'create', aliases: ['make', 'new'], module: 'Aesthetic',
            description: 'Make your booster role', usage: 'boosterrole create <name>', examples: ['boosterrole create night owl'],
            execute: async (ctx) => {
                needBooster(ctx);
                const cfg = await config(ctx.guild.id);
                if (cfg && !cfg.enabled)
                    throw new UsageError('Booster roles are switched off in this server.');
                const name = ctx.rest().slice(0, 100);
                if (!name)
                    throw new UsageError('Give your role a name.');
                if (badName(name))
                    throw new UsageError('Pick a different name.');
                const existing = await mine(ctx.guild.id, ctx.author.id);
                if (existing && ctx.guild.roles.cache.has(existing.roleId))
                    throw new UsageError(`You already have ${ctx.guild.roles.cache.get(existing.roleId)}. Change it with \`${ctx.guildConfig.prefix}boosterrole name\`.`);
                const base = cfg?.baseRoleId ? ctx.guild.roles.cache.get(cfg.baseRoleId) : ctx.guild.roles.premiumSubscriberRole;
                const me = ctx.guild.members.me.roles.highest;
                const position = base && me.comparePositionTo(base) > 0 ? base.position + 1 : undefined;
                const role = await ctx.guild.roles.create({ name, position, permissions: [], mentionable: false, reason: `Booster role for ${ctx.author.tag}` });
                await ctx.member.roles.add(role, 'Booster role');
                await db.insert(schema.guilds).values({ id: ctx.guild.id }).onConflictDoNothing();
                await db.insert(t).values({ guildId: ctx.guild.id, userId: ctx.author.id, roleId: role.id })
                    .onConflictDoUpdate({ target: [t.guildId, t.userId], set: { roleId: role.id } });
                return ctx.ok(`Made ${role}. Colour it with \`${ctx.guildConfig.prefix}boosterrole color #ff8800\`.`);
            },
        },
        name: {
            name: 'name', aliases: ['rename'], module: 'Aesthetic',
            description: 'Rename your booster role', usage: 'boosterrole name <name>',
            execute: async (ctx) => {
                needBooster(ctx);
                const role = await ownRole(ctx);
                const name = ctx.rest().slice(0, 100);
                if (!name || badName(name))
                    throw new UsageError('Pick a different name.');
                await role.setName(name, 'Booster role rename');
                return ctx.ok(`Renamed to ${role}.`);
            },
        },
        color: {
            name: 'color', aliases: ['colour'], module: 'Aesthetic',
            description: 'Colour your booster role', usage: 'boosterrole color <#hex>', examples: ['boosterrole color #ff8800'],
            execute: async (ctx) => {
                needBooster(ctx);
                const role = await ownRole(ctx);
                const hex = parseHex(ctx.args[0] ?? '');
                if (hex == null)
                    throw new UsageError('Give a hex colour, like #ff8800.');
                await role.setColor(hex, 'Booster role colour');
                return ctx.ok(`${role} is now \`#${hex.toString(16).padStart(6, '0')}\`.`);
            },
        },
        icon: {
            name: 'icon', module: 'Aesthetic',
            description: 'Give your role an icon (an emoji, image link or attachment; needs server boost level 2)', usage: 'boosterrole icon <emoji | link | off>',
            execute: async (ctx) => {
                needBooster(ctx);
                const role = await ownRole(ctx);
                if (ctx.guild.premiumTier < 2)
                    throw new UsageError('Role icons need the server to be at boost level 2.');
                const raw = ctx.args[0] ?? ctx.message?.attachments?.first()?.url;
                if (!raw)
                    throw new UsageError('Give an emoji, an image link, or attach an image.');
                if (/^off$/i.test(raw)) {
                    await role.setIcon(null);
                    return ctx.ok('Icon removed.');
                }
                const custom = raw.match(/^<a?:\w+:(\d{17,20})>$/);
                const icon = custom ? `https://cdn.discordapp.com/emojis/${custom[1]}.png` : raw;
                await role.setIcon(/^https?:\/\//.test(icon) ? icon : null, 'Booster role icon').catch(() => role.setUnicodeEmoji(raw));
                return ctx.ok(`${role} has its icon.`);
            },
        },
        delete: {
            name: 'delete', aliases: ['remove'], module: 'Aesthetic',
            description: 'Delete your booster role',
            execute: async (ctx) => {
                const row = await mine(ctx.guild.id, ctx.author.id);
                if (!row)
                    throw new UsageError('You do not have a booster role.');
                await ctx.guild.roles.cache.get(row.roleId)?.delete(`Deleted by ${ctx.author.tag}`).catch(() => undefined);
                await db.delete(t).where(and(eq(t.guildId, ctx.guild.id), eq(t.userId, ctx.author.id)));
                return ctx.ok('Your booster role is deleted.');
            },
        },
        base: {
            name: 'base', aliases: ['position'], module: 'Aesthetic', userPermissions: [PermissionFlagsBits.ManageGuild],
            description: 'Admins: booster roles are created just above this role', usage: 'boosterrole base <@role>',
            execute: async (ctx) => {
                const role = await ctx.resolveRole(0);
                await db.insert(schema.guilds).values({ id: ctx.guild.id }).onConflictDoNothing();
                await db.insert(schema.boosterRoleConfigs).values({ guildId: ctx.guild.id, baseRoleId: role.id })
                    .onConflictDoUpdate({ target: schema.boosterRoleConfigs.guildId, set: { baseRoleId: role.id } });
                return ctx.ok(`New booster roles go just above ${role}.`);
            },
        },
        toggle: {
            name: 'toggle', aliases: ['enable', 'disable'], module: 'Aesthetic', userPermissions: [PermissionFlagsBits.ManageGuild],
            description: 'Admins: allow or stop new booster roles',
            execute: async (ctx) => {
                const cfg = await config(ctx.guild.id);
                const next = !(cfg?.enabled ?? true);
                await db.insert(schema.guilds).values({ id: ctx.guild.id }).onConflictDoNothing();
                await db.insert(schema.boosterRoleConfigs).values({ guildId: ctx.guild.id, enabled: next })
                    .onConflictDoUpdate({ target: schema.boosterRoleConfigs.guildId, set: { enabled: next } });
                return ctx.ok(next ? 'Boosters can make their own roles.' : 'New booster roles are switched off.');
            },
        },
        list: {
            name: 'list', aliases: ['all'], module: 'Aesthetic',
            description: 'Every booster role here',
            execute: async (ctx) => {
                const rows = await db.select().from(t).where(eq(t.guildId, ctx.guild.id));
                const live = rows.filter((r) => ctx.guild.roles.cache.has(r.roleId));
                return ctx.send({ title: `${emoji('gift')} Booster roles (${live.length})`, description: live.map((r) => `<@&${r.roleId}> · <@${r.userId}>`).join('\n').slice(0, 3900) || 'None yet.' });
            },
        },
    },
});
