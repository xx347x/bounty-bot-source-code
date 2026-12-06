/**
 * `,roleguard …`: decide who can hand out important roles. See ../roleguard.js.
 *
 * `,roleguard` on its own opens the panel, which can do everything below. The typed subcommands are for
 * people who would rather type. Slash commands are at Discord's limit of 100, so on slash it lives inside
 * `/antinuke` as `/antinuke roleguard …` (UNDER in core/slash.js): it guards against the same people.
 */
import { PermissionFlagsBits } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import * as rg from '../roleguard.js';

const NAME = 'roleguard';
const p = (ctx) => ctx.guildConfig.prefix;
const mention = (ids) => ids.map((id) => `<@&${id}>`).join(', ');
const EVERY_WORDS = ['all', 'every', 'everything', '*', 'any'];

/** Every argument from `from` on must be a role bounty could guard (not @everyone, not a bot's own role). */
async function rolesFrom(ctx, from, example) {
    if (ctx.args.length <= from)
        throw new UsageError('Name a role.', `Example: \`${p(ctx)}${NAME} ${example}\``);
    const roles = [];
    for (let i = from; i < ctx.args.length; i += 1) {
        const role = await ctx.resolveRole(i);
        if (role.id === ctx.guild.id)
            throw new UsageError('@everyone can\'t be guarded: everyone has it.');
        if (role.managed)
            throw new UsageError(`${role} belongs to a bot or a booster perk, and Discord hands it out by itself.`);
        if (!roles.some((r) => r.id === role.id))
            roles.push(role);
    }
    return roles;
}
/** Names one again to take it off the list. Returns { next, added, removed }. */
function toggle(current, roles) {
    let next = [...current];
    const added = [], removed = [];
    for (const role of roles) {
        if (next.includes(role.id)) {
            next = next.filter((id) => id !== role.id);
            removed.push(role.id);
        }
        else {
            next.push(role.id);
            added.push(role.id);
        }
    }
    if (next.length > rg.MAX_ROLES)
        throw new UsageError(`That would be more than ${rg.MAX_ROLES} roles.`, 'Take some off first.');
    return { next, added, removed };
}
/** Warns when bounty can't do the job for the roles just set. */
function reachNote(ctx, ids) {
    const me = ctx.me;
    const notes = [];
    if (!me.permissions.has(PermissionFlagsBits.ViewAuditLog))
        notes.push('rival needs **View Audit Log** to see who gives a role.');
    if (!me.permissions.has(PermissionFlagsBits.ManageRoles))
        notes.push('rival needs **Manage Roles** to take a role back.');
    const above = ids.map((id) => ctx.guild.roles.cache.get(id)).filter((r) => r && me.roles.highest.comparePositionTo(r) <= 0);
    if (above.length)
        notes.push(`${mention(above.map((r) => r.id))} ${above.length === 1 ? 'is' : 'are'} above rival's role, so rival can't take ${above.length === 1 ? 'it' : 'them'} back. Move rival's role higher.`);
    return notes.map((n) => `-# ${n}`);
}

const panel = async (ctx) => ctx.send(await rg.overview(ctx.guild, ctx.author.id));

const subcommands = {
    config: {
        name: 'config', aliases: ['panel', 'settings', 'view', 'show', 'list'], module: 'Moderation',
        description: 'Open the role guard panel: protected roles, quarantined roles, allowances',
        usage: `${NAME} config`,
        execute: panel,
    },
    protect: {
        name: 'protect', aliases: ['protected', 'p'], module: 'Moderation',
        description: 'Only you and allowances can hand out a role (name it again to stop)',
        usage: `${NAME} protect <@role> [@role …]`,
        examples: [`${NAME} protect @Admin`, `${NAME} protect @Admin @Moderator`],
        execute: async (ctx) => {
            const roles = await rolesFrom(ctx, 0, 'protect @Admin');
            const s = await rg.setupOf(ctx.guild.id);
            const { next, added, removed } = toggle(s.protectedRoleIds, roles);
            await rg.setProtected(ctx.guild.id, next);
            const moved = added.filter((id) => s.quarantinedRoleIds.includes(id));
            const lines = [];
            if (added.length)
                lines.push(`${mention(added)} ${added.length === 1 ? 'is' : 'are'} protected. Only you and allowances can hand ${added.length === 1 ? 'it' : 'them'} out.`);
            if (removed.length)
                lines.push(`${mention(removed)} ${removed.length === 1 ? 'is' : 'are'} not protected any more.`);
            if (moved.length)
                lines.push(`-# ${mention(moved)} left the quarantined list: a role is one or the other.`);
            if (added.length)
                lines.push(`-# Let others give ${added.length === 1 ? 'it' : 'them'} with \`${p(ctx)}${NAME} allow ${added.length === 1 ? '@role' : 'all'} @member\`.`);
            lines.push(...reachNote(ctx, added));
            return ctx.ok(lines.join('\n'));
        },
    },
    quarantine: {
        name: 'quarantine', aliases: ['quarantined', 'q', 'block'], module: 'Moderation',
        description: 'Nobody can be given a role; rival takes it back (name it again to stop)',
        usage: `${NAME} quarantine <@role> [@role …]`,
        examples: [`${NAME} quarantine @Owner`],
        execute: async (ctx) => {
            const roles = await rolesFrom(ctx, 0, 'quarantine @Owner');
            const s = await rg.setupOf(ctx.guild.id);
            const { next, added, removed } = toggle(s.quarantinedRoleIds, roles);
            await rg.setQuarantined(ctx.guild.id, next);
            const moved = added.filter((id) => s.protectedRoleIds.includes(id));
            const lines = [];
            if (added.length)
                lines.push(`${mention(added)} ${added.length === 1 ? 'is' : 'are'} quarantined. Anyone given ${added.length === 1 ? 'it' : 'one'} gets it taken back, unless you gave it.`);
            if (removed.length)
                lines.push(`${mention(removed)} ${removed.length === 1 ? 'is' : 'are'} out of quarantine.`);
            if (moved.length)
                lines.push(`-# ${mention(moved)} left the protected list: a role is one or the other.`);
            lines.push(...reachNote(ctx, added));
            return ctx.ok(lines.join('\n'));
        },
    },
    allow: {
        name: 'allow', aliases: ['allowance', 'allowances', 'permit', 'trust'], module: 'Moderation',
        description: 'Let members or roles hand out a protected role (name them again to stop)',
        usage: `${NAME} allow <protected_role> <giver> [more]`,
        optionHints: { protected_role: 'A protected role, or all for every protected role', giver: 'A member or a role that may hand it out (type @ to pick)', more: 'More members or roles, space between' },
        examples: [`${NAME} allow @Moderator @Admins`, `${NAME} allow all @Admin`, `${NAME} allow @Verified @Helper`],
        execute: async (ctx) => {
            const first = (ctx.args[0] ?? '').toLowerCase();
            if (!first || ctx.args.length < 2)
                throw new UsageError('Name a protected role (or `all`), then who may hand it out.', `Example: \`${p(ctx)}${NAME} allow @Moderator @Admins\``);
            const s = await rg.setupOf(ctx.guild.id);
            if (!s.protectedRoleIds.length)
                throw new UsageError('There are no protected roles yet.', `Protect one first: \`${p(ctx)}${NAME} protect @role\``);
            let key = '*';
            if (!EVERY_WORDS.includes(first)) {
                const role = await ctx.resolveRole(0);
                if (!s.protectedRoleIds.includes(role.id))
                    throw new UsageError(`${role} isn't protected.`, `Protect it first: \`${p(ctx)}${NAME} protect ${role.name}\``);
                key = role.id;
            }
            const current = [...(s.allowances[key] ?? [])];
            const added = [], removed = [];
            for (let i = 1; i < ctx.args.length; i += 1) {
                const raw = ctx.args[i];
                const roleId = raw.match(/^<@&(\d{17,20})>$/)?.[1];
                let entry;
                if (roleId || (!/^<@!?\d+>$/.test(raw) && ctx.guild.roles.cache.find((r) => r.name.toLowerCase() === raw.toLowerCase()))) {
                    const role = await ctx.resolveRole(i);
                    entry = { id: role.id, type: 'role' };
                }
                else {
                    const member = await ctx.resolveMember(i);
                    entry = { id: member.id, type: 'user' };
                }
                const at = current.findIndex((e) => e.id === entry.id);
                if (at >= 0) {
                    current.splice(at, 1);
                    removed.push(entry);
                }
                else {
                    current.push(entry);
                    added.push(entry);
                }
            }
            if (current.length > rg.MAX_ALLOWED)
                throw new UsageError(`That would be more than ${rg.MAX_ALLOWED} for one role.`, 'Allow a role instead of each member.');
            await rg.setAllowance(ctx.guild.id, key, current);
            const who = (list) => list.map((e) => (e.type === 'role' ? `<@&${e.id}>` : `<@${e.id}>`)).join(', ');
            const what = key === '*' ? 'every protected role' : `<@&${key}>`;
            const lines = [];
            if (added.length)
                lines.push(`${who(added)} can hand out ${what}.`);
            if (removed.length)
                lines.push(`${who(removed)} can't hand out ${what} any more.`);
            return ctx.ok(lines.join('\n'));
        },
    },
    log: {
        name: 'log', aliases: ['logs', 'channel'], module: 'Moderation',
        description: 'Pick where a role taken back is reported (none: the moderation log)',
        usage: `${NAME} log [channel]`,
        optionHints: { channel: 'Leave empty to use the moderation log' },
        examples: [`${NAME} log #mod-log`, `${NAME} log off`],
        execute: async (ctx) => {
            const raw = ctx.args[0];
            if (!raw || ['off', 'none', 'reset', 'default'].includes(raw.toLowerCase())) {
                await rg.save(ctx.guild.id, { logChannelId: null });
                return ctx.ok('Role guard reports go to the moderation log, if this server has one.');
            }
            const id = raw.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
            const channel = id ? ctx.guild.channels.cache.get(id) : ctx.guild.channels.cache.find((c) => c.name === raw.replace(/^#/, ''));
            if (!channel || (channel.type !== 0 && channel.type !== 5))
                throw new UsageError(`No text channel matched \`${raw.slice(0, 40)}\`.`);
            const perms = channel.permissionsFor(ctx.me);
            if (!perms?.has(PermissionFlagsBits.SendMessages) || !perms.has(PermissionFlagsBits.EmbedLinks))
                throw new UsageError(`rival can't post in ${channel}.`, 'It needs Send Messages and Embed Links there.');
            await rg.save(ctx.guild.id, { logChannelId: channel.id });
            return ctx.ok(`Role guard reports go to ${channel}.`);
        },
    },
    toggle: {
        name: 'toggle', aliases: ['pause', 'resume', 'on', 'off', 'enable', 'disable'], module: 'Moderation',
        description: 'Pause role guard or turn it back on (the setup is kept)',
        usage: `${NAME} toggle`,
        execute: async (ctx) => {
            const s = await rg.setupOf(ctx.guild.id);
            await rg.save(ctx.guild.id, { enabled: !s.enabled });
            return ctx.ok(s.enabled ? 'Role guard is paused. Nothing is taken back until you turn it on again.' : 'Role guard is on.');
        },
    },
    reset: {
        name: 'reset', aliases: ['clear', 'wipe'], module: 'Moderation',
        description: 'Forget every protected role, quarantined role and allowance',
        usage: `${NAME} reset`,
        execute: async (ctx) => {
            await rg.reset(ctx.guild.id);
            return ctx.ok('Role guard is cleared. No roles are guarded now.');
        },
    },
};

export const roleguard = defineCommand({
    name: NAME,
    aliases: ['rg', 'roleprotect', 'protectroles', 'rguard'],
    module: 'Moderation',
    description: 'Decide who can hand out important roles; anyone else\'s grant is taken back',
    // Only the owner (and whoever they gave `ownership`), as with antinuke: anyone else with Manage Roles is who
    // this guards against.
    ownerOnly: 'trusted',
    execute: panel,
    subcommands,
});
