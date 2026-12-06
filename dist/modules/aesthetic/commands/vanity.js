/**
 * ,vanity: a role for members who rep the server's vanity in their status.
 *
 *   ,vanity setup [@role] [#channel] [text]    one step: on, with a role (made for you if none)
 *   ,vanity text /bounty · role @Repper · channel #reps
 *   ,vanity message {user} is repping {vanity}!   ·  leave … (when they take it off)  ·  dm on
 *   ,vanity config · list · check @user · sync · test · on / off · reset
 *
 * The engine that watches statuses is ../vanity.js.
 */
import { PermissionFlagsBits } from 'discord.js';
import { eq } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UsageError } from '../../../core/errors.js';
import { assertRoleEditable } from '../../../core/middleware.js';
import { db, schema } from '../../../db/index.js';
import { DEFAULT_MESSAGE, fillVanity, mentions, statusOf } from '../vanity.js';

const T = schema.vanityConfigs;
const manage = [PermissionFlagsBits.ManageGuild];
const OFF = /^(off|none|clear|reset|remove|disable)$/i;

async function current(ctx) {
    const [cfg] = await db.select().from(T).where(eq(T.guildId, ctx.guild.id)).limit(1);
    return cfg ?? null;
}
async function mustHave(ctx) {
    const cfg = await current(ctx);
    if (!cfg)
        throw new NotFoundError('Vanity roles are not set up here yet.', `Start with \`${ctx.guildConfig.prefix}vanity setup\`.`);
    return cfg;
}
async function save(ctx, changes) {
    const [row] = await db.update(T).set({ ...changes, updatedAt: new Date() }).where(eq(T.guildId, ctx.guild.id)).returning();
    ctx.client.vanity?.forget(ctx.guild.id);
    return row;
}
const roleFrom = (ctx, raw) => {
    const id = raw?.match(/^<@&(\d{17,20})>$|^(\d{17,20})$/);
    return id ? ctx.guild.roles.cache.get(id[1] ?? id[2]) ?? null : null;
};
const channelFrom = (ctx, raw) => {
    const id = raw?.match(/^<#(\d{17,20})>$|^(\d{17,20})$/);
    return id ? ctx.guild.channels.cache.get(id[1] ?? id[2]) ?? null : null;
};
function checkRole(ctx, role) {
    if (role.id === ctx.guild.id || role.managed)
        throw new UsageError('Pick a normal role: not @everyone, and not one a bot or integration owns.');
    assertRoleEditable(ctx.member, role.id);
    return role;
}
/** The text people put in their status: the server's vanity link by default. */
const defaultText = (guild) => (guild.vanityURLCode ? `/${guild.vanityURLCode}` : null);
const repping = (ctx, cfg) => ctx.guild.roles.cache.get(cfg.roleId ?? '')?.members.size ?? 0;
/** Gives the role to everyone already repping, quietly, after a change. */
const resync = (ctx, cfg) => (cfg.enabled && cfg.roleId ? ctx.client.vanity?.sweep(ctx.guild, cfg).catch(() => null) : null);

/** The settings, as a card. */
function settingsCard(ctx, cfg) {
    const p = ctx.guildConfig.prefix;
    return {
        title: 'Vanity roles',
        description: cfg.enabled ? `Members with **${cfg.text}** in their status get ${cfg.roleId ? `<@&${cfg.roleId}>` : 'a role (none set yet)'}.` : `Off. Turn it back on with \`${p}vanity on\`.`,
        fields: [
            { name: 'Looking for', value: `\`${cfg.text}\``, inline: true },
            { name: 'Role', value: cfg.roleId ? `<@&${cfg.roleId}>` : `None: \`${p}vanity role @role\``, inline: true },
            { name: 'Repping now', value: String(repping(ctx, cfg)), inline: true },
            { name: 'Thank-you channel', value: cfg.channelId ? `<#${cfg.channelId}>` : `None: \`${p}vanity channel #channel\``, inline: true },
            { name: 'DM them', value: cfg.dm ? 'Yes' : 'No', inline: true },
            { name: 'Thank-you message', value: (cfg.message ?? `${DEFAULT_MESSAGE} *(default)*`).slice(0, 300) },
            { name: 'When they take it off', value: cfg.leaveMessage ? cfg.leaveMessage.slice(0, 300) : 'Nothing is posted' },
        ],
        footer: 'Placeholders: {user} {username} {server} {vanity} {role} {count} {badge:name}',
        timestamp: false,
    };
}

/* ------------------------------------------------------------ subcommands */
const setup = {
    name: 'setup', aliases: ['start', 'enable', 'create'], module: 'Aesthetic', userPermissions: manage, botPermissions: [PermissionFlagsBits.ManageRoles],
    description: 'Turn on vanity roles in one step',
    usage: 'vanity setup [role] [#channel] [text]',
    optionHints: { role: 'The role to give (one is made if empty)', channel: 'Where to thank them (optional)', text: 'What to look for in statuses, like /bounty' },
    examples: ['vanity setup', 'vanity setup @Repper #reps', 'vanity setup @Repper #reps .gg/bounty'],
    execute: async (ctx) => {
        let role = null;
        let channel = null;
        const words = [];
        for (const arg of ctx.args) {
            if (!role && roleFrom(ctx, arg))
                role = roleFrom(ctx, arg);
            else if (!channel && /^<#\d{17,20}>$/.test(arg))
                channel = channelFrom(ctx, arg);
            else
                words.push(arg);
        }
        const text = words.join(' ').trim().slice(0, 100) || defaultText(ctx.guild);
        if (!text)
            throw new UsageError('This server has no vanity link, so say what to look for.', `Like \`${ctx.guildConfig.prefix}vanity setup @Repper #reps .gg/yourserver\`.`);
        if (role)
            checkRole(ctx, role);
        else {
            role = await ctx.guild.roles.create({ name: `Repping ${text}`.slice(0, 100), permissions: [], reason: `Vanity role, set up by ${ctx.author.tag}` })
                .catch(() => {
                    throw new UsageError('rival could not make a role. Give it Manage Roles, or name an existing role.');
                });
        }
        if (channel && !channel.isTextBased?.())
            throw new UsageError('The thank-you channel has to be a text channel.');
        const values = { guildId: ctx.guild.id, enabled: true, text, roleId: role.id, ...(channel ? { channelId: channel.id } : {}), updatedAt: new Date() };
        const [cfg] = await db.insert(T).values(values).onConflictDoUpdate({ target: T.guildId, set: values }).returning();
        ctx.client.vanity?.forget(ctx.guild.id);
        const done = await resync(ctx, cfg);
        await ctx.send(settingsCard(ctx, cfg));
        return ctx.ok(`Vanity roles are on.${done?.added ? ` ${done.added} member${done.added === 1 ? '' : 's'} already repping got the role.` : ''} Members who are offline get it when they come back online.`);
    },
};

const textCmd = {
    name: 'text', aliases: ['status', 'look'], module: 'Aesthetic', userPermissions: manage,
    description: 'What to look for in statuses',
    usage: 'vanity text <text>',
    examples: ['vanity text /bounty', 'vanity text discord.gg/bounty'],
    execute: async (ctx) => {
        await mustHave(ctx);
        const text = ctx.rest().slice(0, 100);
        if (!text)
            throw new UsageError('Give the text, like `/bounty`. Case and spaces do not matter.');
        const cfg = await save(ctx, { text });
        await resync(ctx, cfg);
        return ctx.ok(`Now looking for \`${text}\` in statuses.`);
    },
};

const roleCmd = {
    name: 'role', aliases: [], module: 'Aesthetic', userPermissions: manage, botPermissions: [PermissionFlagsBits.ManageRoles],
    description: 'The role reppers get',
    usage: 'vanity role <role>',
    examples: ['vanity role @Repper'],
    execute: async (ctx) => {
        const before = await mustHave(ctx);
        const role = roleFrom(ctx, ctx.args[0]);
        if (!role)
            throw new UsageError('Mention the role.');
        checkRole(ctx, role);
        const cfg = await save(ctx, { roleId: role.id });
        await resync(ctx, cfg);
        return ctx.ok(`Reppers now get ${role}.${before.roleId && before.roleId !== role.id ? ` Members keep <@&${before.roleId}> until you remove it.` : ''}`);
    },
};

const channelCmd = {
    name: 'channel', aliases: ['log', 'announce'], module: 'Aesthetic', userPermissions: manage,
    description: 'Where to thank people who start repping (empty or off to stop)',
    usage: 'vanity channel [#channel | off]',
    examples: ['vanity channel #reps', 'vanity channel off'],
    execute: async (ctx) => {
        await mustHave(ctx);
        if (!ctx.args[0] || OFF.test(ctx.args[0])) {
            await save(ctx, { channelId: null });
            return ctx.ok('No more thank-you posts.');
        }
        const channel = channelFrom(ctx, ctx.args[0]);
        if (!channel?.isTextBased?.())
            throw new UsageError('Mention a text channel, or say `off`.');
        await save(ctx, { channelId: channel.id });
        return ctx.ok(`Thank-yous go to ${channel}.`);
    },
};

const message = {
    name: 'message', aliases: ['msg', 'thanks'], module: 'Aesthetic', userPermissions: manage,
    description: 'The thank-you post (reset for the default)',
    usage: 'vanity message <text | reset>',
    optionHints: { text: '{user} {username} {server} {vanity} {role} {count} {badge:boost9}' },
    examples: ['vanity message {user} is repping {vanity}! We have {count} reppers.', 'vanity message reset'],
    execute: async (ctx) => {
        await mustHave(ctx);
        const text = ctx.rest();
        if (!text)
            throw new UsageError('Give the message, or `reset`.');
        await save(ctx, { message: OFF.test(text) ? null : text.slice(0, 1500) });
        return ctx.ok(OFF.test(text) ? 'Back to the default thank-you.' : 'Thank-you message saved. Try it with `vanity test`.');
    },
};

const leave = {
    name: 'leave', aliases: ['remove', 'goodbye', 'stop'], module: 'Aesthetic', userPermissions: manage,
    description: 'A post for when someone takes it out of their status (off for none)',
    usage: 'vanity leave <text | off>',
    examples: ['vanity leave {username} stopped repping {vanity}.', 'vanity leave off'],
    execute: async (ctx) => {
        await mustHave(ctx);
        const text = ctx.rest();
        if (!text)
            throw new UsageError('Give the message, or `off`.');
        await save(ctx, { leaveMessage: OFF.test(text) ? null : text.slice(0, 1500) });
        return ctx.ok(OFF.test(text) ? 'Nothing is posted when someone stops repping.' : 'Saved: posted when someone takes it out of their status.');
    },
};

const dm = {
    name: 'dm', aliases: ['dms'], module: 'Aesthetic', userPermissions: manage,
    description: 'Also DM people a thank-you when they start repping',
    usage: 'vanity dm <on|off>',
    examples: ['vanity dm on'],
    execute: async (ctx) => {
        await mustHave(ctx);
        const on = /^(on|yes|true)$/i.test(ctx.args[0] ?? '') ? true : /^(off|no|false)$/i.test(ctx.args[0] ?? '') ? false : null;
        if (on === null)
            throw new UsageError('Say `on` or `off`.');
        await save(ctx, { dm: on });
        return ctx.ok(on ? 'Reppers get a thank-you DM too.' : 'No more DMs.');
    },
};

const toggle = (on) => ({
    name: on ? 'on' : 'off', aliases: on ? ['resume'] : ['pause'], module: 'Aesthetic', userPermissions: manage,
    description: on ? 'Turn vanity roles back on' : 'Pause vanity roles (nobody loses the role)',
    usage: `vanity ${on ? 'on' : 'off'}`,
    execute: async (ctx) => {
        await mustHave(ctx);
        const cfg = await save(ctx, { enabled: on });
        if (on)
            await resync(ctx, cfg);
        return ctx.ok(on ? 'Vanity roles are on.' : 'Paused. Nobody loses the role; it just stops changing.');
    },
});

const config = {
    name: 'config', aliases: ['settings', 'configure', 'show', 'view'], module: 'Aesthetic', userPermissions: manage,
    description: 'See the vanity settings',
    usage: 'vanity config',
    execute: async (ctx) => ctx.send(settingsCard(ctx, await mustHave(ctx))),
};

const list = {
    name: 'list', aliases: ['reppers', 'members', 'who'], module: 'Aesthetic',
    description: 'Who is repping the vanity',
    usage: 'vanity list',
    execute: async (ctx) => {
        const cfg = await mustHave(ctx);
        const members = [...(ctx.guild.roles.cache.get(cfg.roleId ?? '')?.members.values() ?? [])];
        return ctx.send({
            title: `Repping ${cfg.text}`,
            description: members.length ? members.slice(0, 60).map((m) => `<@${m.id}>`).join(' ') + (members.length > 60 ? `\n-# and ${members.length - 60} more` : '') : 'Nobody yet.',
            footer: `${members.length} member${members.length === 1 ? '' : 's'}`,
            timestamp: false,
        });
    },
};

const check = {
    name: 'check', aliases: ['test-user', 'is'], module: 'Aesthetic',
    description: 'Whether someone\'s status counts as repping',
    usage: 'vanity check [user]',
    examples: ['vanity check', 'vanity check @someone'],
    execute: async (ctx) => {
        const cfg = await mustHave(ctx);
        const member = await ctx.resolveMember(0, { required: false, fallbackToAuthor: true });
        const status = statusOf(member.presence);
        const yes = status !== null && mentions(status, cfg.text);
        return ctx.send({
            description: status === null
                ? `**${member.user.username}** looks offline, so rival cannot see their status. Their role stays as it is.`
                : `**${member.user.username}** ${yes ? 'is' : 'is not'} repping \`${cfg.text}\`.\n-# Status: ${status ? `"${status.slice(0, 120)}"` : 'none'}`,
            timestamp: false,
        });
    },
};

const sync = {
    name: 'sync', aliases: ['refresh', 'update'], module: 'Aesthetic', userPermissions: manage, botPermissions: [PermissionFlagsBits.ManageRoles],
    description: 'Check everyone online now and fix the roles',
    usage: 'vanity sync',
    execute: async (ctx) => {
        const cfg = await mustHave(ctx);
        if (!cfg.roleId)
            throw new UsageError('Set a role first: `vanity role @role`.');
        const done = await ctx.client.vanity.sweep(ctx.guild, cfg);
        return ctx.ok(`Checked everyone online: ${done.added} got the role, ${done.removed} lost it.`);
    },
};

const test = {
    name: 'test', aliases: ['preview'], module: 'Aesthetic', userPermissions: manage,
    description: 'Post a sample thank-you, as if you just started repping',
    usage: 'vanity test',
    execute: async (ctx) => {
        const cfg = await mustHave(ctx);
        const role = ctx.guild.roles.cache.get(cfg.roleId ?? '');
        const content = fillVanity(cfg.message ?? DEFAULT_MESSAGE, { member: ctx.member, cfg, role });
        const channel = cfg.channelId ? ctx.guild.channels.cache.get(cfg.channelId) : null;
        if (channel && channel.id !== ctx.channel.id) {
            await channel.send({ content, plain: true, allowedMentions: { parse: [] } });
            return ctx.ok(`Posted a sample in ${channel}.`);
        }
        return ctx.send({ content, plain: true, allowedMentions: { parse: [] } });
    },
};

const reset = {
    name: 'reset', aliases: ['delete', 'disable-all'], module: 'Aesthetic', userPermissions: manage,
    description: 'Turn vanity roles off and forget the settings (nobody loses the role)',
    usage: 'vanity reset',
    execute: async (ctx) => {
        await mustHave(ctx);
        await db.delete(T).where(eq(T.guildId, ctx.guild.id));
        ctx.client.vanity?.forget(ctx.guild.id);
        return ctx.ok('Vanity roles are off and the settings are gone. The role itself is still there.');
    },
};

export const vanity = defineCommand({
    name: 'vanity',
    aliases: ['vanityrole', 'vr'],
    module: 'Aesthetic',
    description: 'Give a role to members who rep the server in their status',
    subcommands: Object.fromEntries([setup, config, textCmd, roleCmd, channelCmd, message, leave, dm, toggle(true), toggle(false), list, check, sync, test, reset].map((c) => [c.name, c])),
});
