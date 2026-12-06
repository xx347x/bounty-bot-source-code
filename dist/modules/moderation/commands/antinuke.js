/**
 * `,antinuke`: stop anyone wrecking the server, and put it back if they try. The work is in
 * ../antinuke/ (config.js, engine.js, snapshots.js, panel.js).
 *
 * `,antinuke` on its own opens the panel, which can change everything. The typed subcommands are for
 * people who would rather type. The server owner and the trusted admins can use it; anyone else with
 * Manage Server is exactly who it guards against.
 */
import { defineCommand } from '../../../core/command.js';
import { PermissionError, UsageError } from '../../../core/errors.js';
import { configOf, limitOf, mayConfigure, PUNISHMENTS, RULE, RULES, saveConfig } from '../antinuke/config.js';
import { overview, section, turnOn } from '../antinuke/panel.js';
import * as snaps from '../antinuke/snapshots.js';
export { AntinukeEngine } from '../antinuke/engine.js';

const p = (ctx) => ctx.guildConfig.prefix;
/** Owner or trusted admin, else a clear no. */
async function allowed(ctx) {
    const cfg = await configOf(ctx.guild.id);
    if (!mayConfigure(ctx.guild, cfg, ctx.author.id))
        throw new PermissionError('Only the server owner and trusted admins can change antinuke.', 'Everyone else with Manage Server is who it guards against.');
    return cfg;
}
const idOf = (raw) => raw?.match(/\d{17,20}/)?.[0] ?? null;
const panel = async (ctx, note = null) => {
    await allowed(ctx);
    return ctx.send(await overview(ctx.guild, note));
};

const subcommands = {
    config: {
        name: 'config', aliases: ['panel', 'show', 'status', 'settings'], module: 'Moderation',
        description: 'Open the antinuke panel: rules, punishment, nuke shield, backups',
        execute: (ctx) => panel(ctx),
    },
    setup: {
        name: 'setup', aliases: ['enable', 'on'], module: 'Moderation',
        description: 'Turn every rule on at its normal limit',
        execute: async (ctx) => {
            await allowed(ctx);
            await turnOn(ctx.guild.id);
            return panel(ctx, 'The rules are on. Exempt the bots you trust (Exempt in the menu), or they get stopped too.');
        },
    },
    disable: {
        name: 'disable', aliases: ['off'], module: 'Moderation',
        description: 'Turn the rules off (the nuke shield keeps watching)',
        execute: async (ctx) => {
            await allowed(ctx);
            await saveConfig(ctx.guild.id, { enabled: false });
            return ctx.warn(`The rules are off. The nuke shield still watches for a full nuke; turn it off in \`${p(ctx)}antinuke\` → Nuke shield.`);
        },
    },
    limit: {
        name: 'limit', aliases: ['threshold', 'set'], module: 'Moderation',
        description: 'How many of an action trips a rule (0 turns it off)',
        usage: 'antinuke limit <rule> <count>',
        examples: ['antinuke limit channel_delete 2', 'antinuke limit bot_add 1'],
        execute: async (ctx) => {
            const cfg = await allowed(ctx);
            const rule = ctx.args[0]?.toLowerCase();
            if (!RULE[rule])
                throw new UsageError('Pick a rule.', RULES.map((r) => `\`${r.id}\``).join(', '));
            const n = Number.parseInt(ctx.args[1] ?? '', 10);
            if (Number.isNaN(n) || n < 0 || n > 50)
                throw new UsageError('Give a count from 0 (off) to 50.');
            const limits = { ...Object.fromEntries(RULES.map((r) => [r.id, limitOf(cfg, r.id)])), [rule]: n };
            await saveConfig(ctx.guild.id, { thresholds: limits, enabled: cfg.enabled || n > 0 });
            return ctx.ok(n ? `**${RULE[rule].label}** trips at **${n}** in ${cfg.windowSeconds}s.` : `**${RULE[rule].label}** is off.`);
        },
    },
    punishment: {
        name: 'punishment', aliases: ['action', 'punish'], module: 'Moderation',
        description: 'What happens to someone who trips a rule',
        usage: 'antinuke punishment <ban|kick|quarantine|strip|log>',
        execute: async (ctx) => {
            await allowed(ctx);
            const pick = ctx.args[0]?.toLowerCase();
            if (!PUNISHMENTS[pick])
                throw new UsageError('Pick `ban`, `kick`, `quarantine`, `strip` or `log`.', '`quarantine` takes their roles and gives one that sees nothing. `strip` only takes their roles.');
            await saveConfig(ctx.guild.id, { punishment: pick });
            return ctx.ok(`Anyone who trips a rule is **${PUNISHMENTS[pick].done}**. Bots are always banned.`);
        },
    },
    window: {
        name: 'window', module: 'Moderation',
        description: 'How long actions are counted for',
        usage: 'antinuke window <seconds>',
        execute: async (ctx) => {
            await allowed(ctx);
            const s = Number.parseInt(ctx.args[0] ?? '', 10);
            if (Number.isNaN(s) || s < 5 || s > 600)
                throw new UsageError('Give between 5 and 600 seconds.');
            await saveConfig(ctx.guild.id, { windowSeconds: s });
            return ctx.ok(`Counting over **${s} seconds**.`);
        },
    },
    whitelist: {
        name: 'whitelist', aliases: ['wl', 'exempt', 'trust'], module: 'Moderation',
        description: 'Never stop a member, bot or role (name them again to undo)',
        usage: 'antinuke whitelist <mention>',
        optionHints: { mention: 'A member, bot or role (type @ to pick)' },
        execute: async (ctx) => {
            const cfg = await allowed(ctx);
            const id = idOf(ctx.args[0]);
            if (!id)
                throw new UsageError('Mention the member, bot or role.');
            const has = cfg.whitelistIds.includes(id);
            await saveConfig(ctx.guild.id, { whitelistIds: has ? cfg.whitelistIds.filter((x) => x !== id) : [...cfg.whitelistIds, id] });
            const who = ctx.guild.roles.cache.has(id) ? `<@&${id}>` : `<@${id}>`;
            return ctx.ok(has ? `${who} is not exempt any more.` : `${who} is exempt from antinuke and the nuke shield. Only do this for ones you would trust with the server.`);
        },
    },
    admin: {
        name: 'admin', aliases: ['admins', 'trusted'], module: 'Moderation',
        description: 'Owner: let someone change antinuke (name them again to undo)',
        usage: 'antinuke admin <user>',
        execute: async (ctx) => {
            if (ctx.author.id !== ctx.guild.ownerId)
                throw new PermissionError('Only the server owner can choose trusted admins.');
            const cfg = await configOf(ctx.guild.id);
            const id = idOf(ctx.args[0]);
            if (!id || ctx.guild.roles.cache.has(id))
                throw new UsageError('Mention a member.');
            const has = cfg.adminIds.includes(id);
            if (!has && cfg.adminIds.length >= 10)
                throw new UsageError('Ten trusted admins is the most.');
            await saveConfig(ctx.guild.id, { adminIds: has ? cfg.adminIds.filter((x) => x !== id) : [...cfg.adminIds, id] });
            return ctx.ok(has ? `<@${id}> is not a trusted admin any more.` : `<@${id}> is a trusted admin: they can change antinuke and are never stopped.`);
        },
    },
    logs: {
        name: 'logs', aliases: ['log'], module: 'Moderation',
        description: 'Where reports go (off: the moderation log)',
        usage: 'antinuke logs [channel]',
        execute: async (ctx) => {
            await allowed(ctx);
            const raw = ctx.args[0];
            if (!raw || ['off', 'none', 'reset'].includes(raw.toLowerCase())) {
                await saveConfig(ctx.guild.id, { logChannelId: null });
                return ctx.ok('Reports go to the moderation log, and the owner gets a DM about a nuke.');
            }
            const id = idOf(raw);
            if (!id || !ctx.guild.channels.cache.get(id)?.isTextBased?.())
                throw new UsageError('Mention a text channel.');
            await saveConfig(ctx.guild.id, { logChannelId: id });
            return ctx.ok(`Reports go to <#${id}>.`);
        },
    },
    ping: {
        name: 'ping', aliases: ['alert'], module: 'Moderation',
        description: 'A role to ping with reports',
        usage: 'antinuke ping <role|none>',
        execute: async (ctx) => {
            await allowed(ctx);
            const raw = ctx.args[0];
            const off = !raw || ['none', 'off'].includes(raw.toLowerCase());
            const id = idOf(raw);
            if (!off && !id)
                throw new UsageError('Mention a role, or say `none`.');
            await saveConfig(ctx.guild.id, { pingRoleId: off ? null : id });
            return ctx.ok(off ? 'No ping with reports.' : `<@&${id}> gets pinged with reports.`);
        },
    },
    shield: {
        name: 'shield', aliases: ['nukeshield', 'nuke'], module: 'Moderation',
        description: 'The nuke shield and backups (on for every server)',
        execute: async (ctx) => {
            await allowed(ctx);
            return ctx.send(await section(ctx.guild, 'shield'));
        },
    },
    backup: {
        name: 'backup', aliases: ['snapshot', 'save'], module: 'Moderation',
        description: 'Back the server\'s layout up now (rival also does it every few hours)',
        execute: async (ctx) => {
            await allowed(ctx);
            const id = await snaps.take(ctx.guild, 'manual', { force: true });
            if (!id)
                throw new UsageError('The backup could not be saved. Try again in a minute.');
            const row = await snaps.latest(ctx.guild.id);
            return ctx.ok(`Backed up **${row?.channelCount ?? 0} channels** and **${row?.roleCount ?? 0} roles**, with their permissions${ctx.guild.memberCount <= 5000 ? ' and who has each role' : ''}.`);
        },
    },
    restore: {
        name: 'restore', aliases: ['rebuild', 'recover'], module: 'Moderation',
        description: 'Put back channels and roles from a backup (nothing is deleted)',
        execute: async (ctx) => {
            await allowed(ctx);
            return ctx.send(await section(ctx.guild, 'restore'));
        },
    },
};

export const antinuke = defineCommand({
    name: 'antinuke',
    aliases: ['an', 'antiraid', 'wick'],
    module: 'Moderation',
    description: 'Stop anyone wrecking the server, and put it back if they try',
    execute: (ctx) => panel(ctx),
    subcommands,
});
