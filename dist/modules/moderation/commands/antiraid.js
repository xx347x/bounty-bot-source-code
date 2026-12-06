/**
 * Antiraid: stops join raids.
 *
 *  - Mass joins: more than N members joining within S seconds starts a raid.
 *    Everyone who joined in that burst gets the action, and with lockdown on,
 *    every new join does too until things have been calm for raidMinutes.
 *  - Filters on every join: accounts younger than X days, accounts with no
 *    profile picture.
 * Bots added by staff are never touched.
 */
import { Events, PermissionFlagsBits } from 'discord.js';
import { eq, sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { buildEmbed, ts } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { logger } from '../../../core/logger.js';
import { db, schema } from '../../../db/index.js';

const t = schema.antiraidConfigs;
async function config(guildId) {
    const [row] = await db.select().from(t).where(eq(t.guildId, guildId)).limit(1);
    return row ?? null;
}
async function save(guildId, patch) {
    await db.insert(schema.guilds).values({ id: guildId }).onConflictDoNothing();
    await db.insert(t).values({ guildId, ...patch }).onConflictDoUpdate({ target: t.guildId, set: patch });
}

export class AntiraidEngine {
    client;
    /** guildId → recent join [time, memberId] pairs */
    joins = new Map();
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.GuildMemberAdd, (member) => {
            if (member.user.bot)
                return;
            void this.check(member).catch((err) => logger.warn({ err: err.message }, 'antiraid check failed'));
        });
        setInterval(() => {
            const cutoff = Date.now() - 120_000;
            for (const [g, list] of this.joins) {
                const kept = list.filter(([at]) => at > cutoff);
                if (kept.length) this.joins.set(g, kept); else this.joins.delete(g);
            }
        }, 60_000).unref();
    }
    async check(member) {
        const cfg = await config(member.guild.id);
        if (!cfg?.enabled)
            return;
        const now = Date.now();
        const list = [...(this.joins.get(member.guild.id) ?? []), [now, member.id]].filter(([at]) => at > now - cfg.joinSeconds * 1000);
        this.joins.set(member.guild.id, list);

        const raiding = cfg.raidUntil && new Date(cfg.raidUntil).getTime() > now;
        if (!raiding && list.length >= cfg.joinThreshold) {
            await save(member.guild.id, { raidUntil: new Date(now + cfg.raidMinutes * 60_000) });
            await this.log(member.guild, cfg, `${emoji('siren')} Raid detected`, `**${list.length}** members joined within ${cfg.joinSeconds} seconds. Every member in that burst gets **${cfg.action}**${cfg.lockdown ? `, and new joins too for the next ${cfg.raidMinutes} minutes` : ''}.`);
            for (const [, id] of list) {
                const m = await member.guild.members.fetch(id).catch(() => null);
                if (m) await this.punish(m, cfg, 'Antiraid: mass join');
            }
            return;
        }
        if (raiding) {
            if (cfg.lockdown) {
                // Each join during a raid keeps the lockdown going.
                await save(member.guild.id, { raidUntil: new Date(now + cfg.raidMinutes * 60_000) });
                return this.punish(member, cfg, 'Antiraid: joined during a raid');
            }
            return;
        }
        if (cfg.minAccountAgeDays > 0 && member.user.createdTimestamp > now - cfg.minAccountAgeDays * 86_400_000)
            return this.punish(member, cfg, `Antiraid: account younger than ${cfg.minAccountAgeDays} days`, true);
        if (cfg.noAvatar && !member.user.avatar)
            return this.punish(member, cfg, 'Antiraid: no profile picture', true);
    }
    async punish(member, cfg, reason, log = false) {
        if (!member.manageable && !member.kickable)
            return;
        let done = false;
        if (cfg.action === 'ban')
            done = await member.ban({ reason, deleteMessageSeconds: 3600 }).then(() => true).catch(() => false);
        else if (cfg.action === 'timeout')
            done = await member.timeout(24 * 3_600_000, reason).then(() => true).catch(() => false);
        else
            done = await member.kick(reason).then(() => true).catch(() => false);
        if (!done)
            return;
        await db.update(t).set({ caught: sql`${t.caught} + 1` }).where(eq(t.guildId, member.guild.id)).catch(() => undefined);
        if (log)
            await this.log(member.guild, cfg, `${emoji('shield2')} Join blocked`, `${member.user.tag} (\`${member.id}\`) · ${cfg.action}\n-# ${reason.replace('Antiraid: ', '')} · account made ${ts(member.user.createdTimestamp)}`);
    }
    async log(guild, cfg, title, description) {
        const ch = cfg.logChannelId ? guild.channels.cache.get(cfg.logChannelId) : null;
        await ch?.send({ embeds: [buildEmbed({}, { tone: 'danger', title, description })] }).catch(() => undefined);
    }
}

const admin = [PermissionFlagsBits.Administrator];
const num = (raw, min, max, label) => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max)
        throw new UsageError(`${label} must be ${min} to ${max}.`);
    return n;
};
export const antiraid = defineCommand({
    name: 'antiraid',
    aliases: ['raid', 'antiraids'],
    module: 'Moderation',
    description: 'Stop join raids: mass joins, brand new accounts, accounts with no avatar',
    usage: 'antiraid',
    slash: false,
    userPermissions: admin,
    execute: async (ctx) => {
        const c = await config(ctx.guild.id);
        const p = ctx.guildConfig.prefix;
        const raiding = c?.raidUntil && new Date(c.raidUntil) > new Date();
        return ctx.send({
            title: `${emoji('shield2')} Antiraid ${c?.enabled ? 'is on' : 'is off'}`,
            description: raiding ? `${emoji('siren')} **A raid is in progress.** Lockdown ends ${ts(new Date(c.raidUntil))}. End it now with \`${p}antiraid end\`.`
                : c?.enabled ? `Blocked **${c.caught}** joins so far.` : `Turn it on with \`${p}antiraid enable\`.`,
            fields: [
                { name: 'Mass joins', value: `${c?.joinThreshold ?? 10} in ${c?.joinSeconds ?? 10}s`, inline: true },
                { name: 'Action', value: c?.action ?? 'kick', inline: true },
                { name: 'Lockdown', value: c?.lockdown === false ? 'Off' : `${c?.raidMinutes ?? 10} min`, inline: true },
                { name: 'New accounts', value: c?.minAccountAgeDays ? `Under ${c.minAccountAgeDays} days` : 'Allowed', inline: true },
                { name: 'No avatar', value: c?.noAvatar ? 'Blocked' : 'Allowed', inline: true },
                { name: 'Log', value: c?.logChannelId ? `<#${c.logChannelId}>` : 'None', inline: true },
            ],
            footer: `${p}antiraid joins · action · age · avatar · lockdown · log · end`,
        });
    },
    subcommands: {
        enable: { name: 'enable', aliases: ['on'], module: 'Moderation', userPermissions: admin, description: 'Turn antiraid on',
            execute: async (ctx) => { await save(ctx.guild.id, { enabled: true }); return ctx.ok('Antiraid is on.'); } },
        disable: { name: 'disable', aliases: ['off'], module: 'Moderation', userPermissions: admin, description: 'Turn antiraid off',
            execute: async (ctx) => { await save(ctx.guild.id, { enabled: false, raidUntil: null }); return ctx.ok('Antiraid is off.'); } },
        joins: {
            name: 'joins', aliases: ['massjoin', 'threshold'], module: 'Moderation', userPermissions: admin,
            description: 'How many joins in how many seconds counts as a raid', usage: 'antiraid joins <count> <seconds>', examples: ['antiraid joins 8 10'],
            execute: async (ctx) => {
                const n = num(ctx.args[0], 3, 100, 'Joins');
                const s = num(ctx.args[1] ?? 10, 3, 120, 'Seconds');
                await save(ctx.guild.id, { joinThreshold: n, joinSeconds: s, enabled: true });
                return ctx.ok(`${n} joins within ${s} seconds now counts as a raid.`);
            },
        },
        action: {
            name: 'action', aliases: ['punishment'], module: 'Moderation', userPermissions: admin, botPermissions: [PermissionFlagsBits.KickMembers, PermissionFlagsBits.BanMembers],
            description: 'What happens to raiders and filtered joins: kick, ban or timeout', usage: 'antiraid action <kick|ban|timeout>',
            execute: async (ctx) => {
                const a = (ctx.args[0] ?? '').toLowerCase();
                if (!['kick', 'ban', 'timeout'].includes(a))
                    throw new UsageError('kick, ban or timeout?');
                await save(ctx.guild.id, { action: a });
                return ctx.ok(`Raiders now get **${a}**.`);
            },
        },
        age: {
            name: 'age', aliases: ['newaccounts', 'accountage'], module: 'Moderation', userPermissions: admin,
            description: 'Block accounts younger than this many days (0 = off)', usage: 'antiraid age <days>',
            execute: async (ctx) => {
                const d = num(ctx.args[0], 0, 365, 'Days');
                await save(ctx.guild.id, { minAccountAgeDays: d, enabled: true });
                return ctx.ok(d ? `Accounts younger than ${d} days are blocked when they join.` : 'Account age is no longer checked.');
            },
        },
        avatar: {
            name: 'avatar', aliases: ['noavatar', 'pfp'], module: 'Moderation', userPermissions: admin,
            description: 'Block accounts with no profile picture (on/off)', usage: 'antiraid avatar <on|off>',
            execute: async (ctx) => {
                const on = /^(on|yes|true)$/i.test(ctx.args[0] ?? '');
                await save(ctx.guild.id, { noAvatar: on, enabled: true });
                return ctx.ok(on ? 'Accounts with no profile picture are blocked when they join.' : 'Profile pictures are no longer checked.');
            },
        },
        lockdown: {
            name: 'lockdown', module: 'Moderation', userPermissions: admin,
            description: 'During a raid, block every join for this many minutes (0 = only the burst)', usage: 'antiraid lockdown <minutes>',
            execute: async (ctx) => {
                const m = num(ctx.args[0], 0, 120, 'Minutes');
                await save(ctx.guild.id, { lockdown: m > 0, raidMinutes: Math.max(m, 1) });
                return ctx.ok(m ? `During a raid, every join is blocked until it has been calm for ${m} minutes.` : 'Only the members in the burst are acted on.');
            },
        },
        log: {
            name: 'log', aliases: ['logs'], module: 'Moderation', userPermissions: admin,
            description: 'Where raids and blocked joins are reported', usage: 'antiraid log <#channel | off>',
            execute: async (ctx) => {
                if (/^off$/i.test(ctx.args[0] ?? '')) { await save(ctx.guild.id, { logChannelId: null }); return ctx.ok('Antiraid will not log.'); }
                const id = (ctx.args[0] ?? '').match(/^<#(\d{17,20})>$/)?.[1] ?? ctx.args[0];
                const ch = ctx.guild.channels.cache.get(id ?? '');
                if (!ch?.isTextBased())
                    throw new UsageError('Mention a text channel, or say off.');
                await save(ctx.guild.id, { logChannelId: ch.id });
                return ctx.ok(`Antiraid reports go to ${ch}.`);
            },
        },
        end: {
            name: 'end', aliases: ['stop', 'calm'], module: 'Moderation', userPermissions: admin,
            description: 'End a raid lockdown now',
            execute: async (ctx) => { await save(ctx.guild.id, { raidUntil: null }); return ctx.ok('Raid lockdown ended. New members can join normally.'); },
        },
    },
});
