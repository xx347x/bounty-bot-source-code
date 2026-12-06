/**
 * Birthdays: members save theirs, and on the day bounty posts a greeting and
 * hands out a birthday role for 24 hours.
 *
 * Prefix-only (bounty is at Discord's slash command limit).
 */
import { PermissionFlagsBits } from 'discord.js';
import { and, asc, eq, isNotNull, lte, sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import { logger } from '../../../core/logger.js';
import { db, schema } from '../../../db/index.js';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const monthName = (m) => MONTHS[m - 1][0].toUpperCase() + MONTHS[m - 1].slice(1);
export const fmtDate = (b) => `${monthName(b.month)} ${b.day}${b.year ? `, ${b.year}` : ''}`;

/**
 * "March 14", "14 March", "14 mar 2001", "2001-03-14", "03/14", "14/03/2001".
 * Numbers alone are read month/day unless the first one cannot be a month.
 */
export function parseBirthday(raw) {
    const text = raw.trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/,/g, ' ');
    let month, day, year = null;
    let m;
    if ((m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
        [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
    }
    else if ((m = text.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/))) {
        const a = Number(m[1]), b = Number(m[2]);
        [month, day] = a > 12 ? [b, a] : [a, b];
        if (m[3]) year = Number(m[3].length === 2 ? `20${m[3]}` : m[3]);
    }
    else {
        const words = text.split(/\s+/);
        const mi = words.findIndex((w) => w.length >= 3 && MONTHS.some((name) => name.startsWith(w)));
        if (mi === -1) return null;
        month = MONTHS.findIndex((name) => name.startsWith(words[mi])) + 1;
        const nums = words.filter((_, i) => i !== mi).map(Number).filter((n) => Number.isInteger(n));
        day = nums.find((n) => n >= 1 && n <= 31);
        year = nums.find((n) => n > 1900) ?? null;
    }
    if (!month || month < 1 || month > 12 || !day || day < 1 || day > DAYS_IN[month - 1]) return null;
    const thisYear = new Date().getUTCFullYear();
    if (year && (year < 1900 || year > thisYear - 5)) year = null;
    return { month, day, year };
}

/** Days from `from` until the next {month, day}. Feb 29 counts as Feb 28 in other years. */
export function daysUntil(b, from = new Date()) {
    const y = from.getUTCFullYear();
    const at = (yy) => {
        const leap = (yy % 4 === 0 && yy % 100 !== 0) || yy % 400 === 0;
        const d = b.month === 2 && b.day === 29 && !leap ? 28 : b.day;
        return Date.UTC(yy, b.month - 1, d);
    };
    const today = Date.UTC(y, from.getUTCMonth(), from.getUTCDate());
    let next = at(y);
    if (next < today) next = at(y + 1);
    return Math.round((next - today) / 86_400_000);
}

async function config(guildId) {
    const [row] = await db.select().from(schema.birthdayConfigs).where(eq(schema.birthdayConfigs.guildId, guildId)).limit(1);
    return row ?? null;
}
async function saveConfig(guildId, patch) {
    await db.insert(schema.guilds).values({ id: guildId }).onConflictDoNothing();
    await db.insert(schema.birthdayConfigs).values({ guildId, ...patch }).onConflictDoUpdate({ target: schema.birthdayConfigs.guildId, set: patch });
}
const fill = (template, member, b) => template
    .replaceAll('{user}', `<@${member.id}>`).replaceAll('{user.mention}', `<@${member.id}>`)
    .replaceAll('{user.name}', member.displayName ?? member.user?.username ?? 'friend')
    .replaceAll('{age}', b.year ? String(new Date().getUTCFullYear() - b.year) : '')
    .replaceAll('{guild.name}', member.guild?.name ?? '');

/* ---------------------------------------------------------------- engine */
export class BirthdayEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        const tick = () => void this.tick().catch((err) => logger.warn({ err: err.message }, 'birthday tick failed'));
        this.client.once('clientReady', () => setTimeout(tick, 30_000));
        setInterval(tick, 10 * 60_000).unref();
    }
    async tick() {
        // Take roles back once the day is over.
        const expired = await db.select().from(schema.birthdays).where(and(isNotNull(schema.birthdays.roleUntil), lte(schema.birthdays.roleUntil, new Date())));
        for (const b of expired) {
            const cfg = await config(b.guildId);
            const guild = this.client.guilds.cache.get(b.guildId);
            const member = await guild?.members.fetch(b.userId).catch(() => null);
            if (cfg?.roleId && member?.roles.cache.has(cfg.roleId))
                await member.roles.remove(cfg.roleId, 'Birthday is over').catch(() => undefined);
            await db.update(schema.birthdays).set({ roleUntil: null }).where(and(eq(schema.birthdays.guildId, b.guildId), eq(schema.birthdays.userId, b.userId)));
        }
        const configs = await db.select().from(schema.birthdayConfigs).where(eq(schema.birthdayConfigs.enabled, true));
        for (const cfg of configs) {
            const guild = this.client.guilds.cache.get(cfg.guildId);
            if (!guild || (!cfg.channelId && !cfg.roleId)) continue;
            const local = new Date(Date.now() + cfg.timezoneOffset * 3_600_000);
            const today = local.toISOString().slice(0, 10);
            if (cfg.lastRun === today) continue;
            // Claim the day first, so two ticks can never announce twice.
            const claimed = await db.update(schema.birthdayConfigs).set({ lastRun: today })
                .where(and(eq(schema.birthdayConfigs.guildId, cfg.guildId), sql`${schema.birthdayConfigs.lastRun} IS DISTINCT FROM ${today}`)).returning();
            if (!claimed.length) continue;
            await this.celebrate(guild, cfg, local);
        }
    }
    async celebrate(guild, cfg, local) {
        const month = local.getUTCMonth() + 1, day = local.getUTCDate();
        const y = local.getUTCFullYear();
        const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
        const days = month === 2 && day === 28 && !leap ? [28, 29] : [day];
        const rows = (await db.select().from(schema.birthdays).where(and(eq(schema.birthdays.guildId, guild.id), eq(schema.birthdays.month, month))))
            .filter((b) => days.includes(b.day));
        const members = [];
        for (const b of rows) {
            const member = await guild.members.fetch(b.userId).catch(() => null);
            if (member) members.push([member, b]);
        }
        if (!members.length) return 0;
        if (cfg.roleId) {
            for (const [member, b] of members) {
                await member.roles.add(cfg.roleId, 'Birthday').catch(() => undefined);
                await db.update(schema.birthdays).set({ roleUntil: new Date(Date.now() + 86_400_000) })
                    .where(and(eq(schema.birthdays.guildId, guild.id), eq(schema.birthdays.userId, b.userId)));
            }
        }
        const channel = cfg.channelId ? guild.channels.cache.get(cfg.channelId) : null;
        if (channel?.isTextBased()) {
            const lines = members.map(([member, b]) => fill(cfg.message, member, b));
            await channel.send({
                content: lines.join('\n').slice(0, 2000),
                plain: true,
                allowedMentions: { users: members.map(([m]) => m.id) },
            }).catch((err) => logger.warn({ err: err.message, guildId: guild.id }, 'birthday post failed'));
        }
        return members.length;
    }
}

/* ---------------------------------------------------------------- commands */
const manage = [PermissionFlagsBits.ManageGuild];
export const birthday = defineCommand({
    name: 'birthday',
    aliases: ['bday', 'birthdays', 'bd'],
    module: 'Utility',
    description: 'Save your birthday so the server can celebrate it',
    usage: 'birthday [@member]',
    slash: false,
    execute: async (ctx) => {
        const member = ctx.args[0] ? await ctx.resolveMember(0) : ctx.member;
        const [b] = await db.select().from(schema.birthdays).where(and(eq(schema.birthdays.guildId, ctx.guild.id), eq(schema.birthdays.userId, member.id))).limit(1);
        if (!b)
            return ctx.send({ description: member.id === ctx.author.id ? `You have not saved your birthday. Use \`${ctx.guildConfig.prefix}birthday set March 14\`.` : `${member} has not saved a birthday.` });
        const n = daysUntil(b);
        return ctx.send({ description: `${emoji('gift')} ${member}'s birthday is **${monthName(b.month)} ${b.day}**${n === 0 ? ` — that is **today**! ${emoji('confetti')}` : `, in **${n}** day${n === 1 ? '' : 's'}.`}` });
    },
    subcommands: {
        set: {
            name: 'set', aliases: ['add', 'save'], module: 'Utility',
            description: 'Save your birthday (the year is optional and kept private unless {age} is used)',
            usage: 'birthday set <date>', examples: ['birthday set March 14', 'birthday set 14/03/2001'],
            execute: async (ctx) => {
                const b = parseBirthday(ctx.rest());
                if (!b)
                    throw new UsageError('I could not read that date.', 'Try "March 14" or "14 March 2001".');
                await db.insert(schema.guilds).values({ id: ctx.guild.id }).onConflictDoNothing();
                await db.insert(schema.birthdays).values({ guildId: ctx.guild.id, userId: ctx.author.id, ...b })
                    .onConflictDoUpdate({ target: [schema.birthdays.guildId, schema.birthdays.userId], set: b });
                const cfg = await config(ctx.guild.id);
                return ctx.ok(`Saved: **${fmtDate(b)}**.${cfg?.channelId || cfg?.roleId ? '' : ' (This server has not set up birthday announcements yet.)'}`);
            },
        },
        remove: {
            name: 'remove', aliases: ['delete', 'clear'], module: 'Utility',
            description: 'Forget your birthday here',
            execute: async (ctx) => {
                await db.delete(schema.birthdays).where(and(eq(schema.birthdays.guildId, ctx.guild.id), eq(schema.birthdays.userId, ctx.author.id)));
                return ctx.ok('Your birthday is removed from this server.');
            },
        },
        upcoming: {
            name: 'upcoming', aliases: ['list', 'next', 'soon'], module: 'Utility',
            description: 'The next birthdays in this server',
            execute: async (ctx) => {
                const rows = await db.select().from(schema.birthdays).where(eq(schema.birthdays.guildId, ctx.guild.id)).orderBy(asc(schema.birthdays.month), asc(schema.birthdays.day));
                if (!rows.length)
                    return ctx.send({ description: `No birthdays saved yet. Add yours with \`${ctx.guildConfig.prefix}birthday set March 14\`.` });
                const next = rows.map((b) => ({ ...b, in: daysUntil(b) })).sort((a, b) => a.in - b.in).slice(0, 12);
                return ctx.send({
                    title: `${emoji('gift')} Upcoming birthdays`,
                    description: next.map((b) => `**${monthName(b.month).slice(0, 3)} ${b.day}** · <@${b.userId}> · ${b.in === 0 ? `**today** ${emoji('confetti')}` : b.in === 1 ? 'tomorrow' : `in ${b.in} days`}`).join('\n'),
                    footer: `${rows.length} birthday${rows.length === 1 ? '' : 's'} saved here`,
                });
            },
        },
        channel: {
            name: 'channel', module: 'Utility', userPermissions: manage,
            description: 'Where birthdays are announced (or "off")', usage: 'birthday channel <#channel | off>',
            execute: async (ctx) => {
                const raw = ctx.args[0] ?? '';
                const off = /^(off|none)$/i.test(raw);
                const id = off ? null : raw.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
                const ch = id ? ctx.guild.channels.cache.get(id) : null;
                if (!off && !ch?.isTextBased())
                    throw new UsageError('Mention a text channel, or say off.');
                await saveConfig(ctx.guild.id, { channelId: off ? null : ch.id, enabled: true });
                return ctx.ok(off ? 'Birthdays will not be announced.' : `Birthdays are announced in ${ch} at midnight.`);
            },
        },
        role: {
            name: 'role', module: 'Utility', userPermissions: manage, botPermissions: [PermissionFlagsBits.ManageRoles],
            description: 'A role given for the birthday (or "off")', usage: 'birthday role <@role | off>',
            execute: async (ctx) => {
                if (/^(off|none)$/i.test(ctx.args[0] ?? '')) {
                    await saveConfig(ctx.guild.id, { roleId: null });
                    return ctx.ok('No birthday role.');
                }
                const role = await ctx.resolveRole(0);
                if (role.managed || ctx.guild.members.me.roles.highest.comparePositionTo(role) <= 0)
                    throw new UsageError(`${role} is above rival's role, so rival cannot give it.`);
                await saveConfig(ctx.guild.id, { roleId: role.id, enabled: true });
                return ctx.ok(`Members get ${role} for 24 hours on their birthday.`);
            },
        },
        message: {
            name: 'message', aliases: ['msg'], module: 'Utility', userPermissions: manage,
            description: 'The birthday message. Use {user}, {user.name}, {age}', usage: 'birthday message <text>',
            execute: async (ctx) => {
                const text = ctx.rest();
                if (!text || text.length > 500)
                    throw new UsageError('Give a message up to 500 characters.', 'Example: Happy birthday {user}! 🎂');
                await saveConfig(ctx.guild.id, { message: text });
                return ctx.ok('Birthday message saved.');
            },
        },
        timezone: {
            name: 'timezone', aliases: ['tz'], module: 'Utility', userPermissions: manage,
            description: 'When the server\'s day starts, as hours from UTC (e.g. -5 for New York)', usage: 'birthday timezone <-12 to 14>',
            execute: async (ctx) => {
                const n = Number((ctx.args[0] ?? '').replace(/^utc/i, ''));
                if (!Number.isInteger(n) || n < -12 || n > 14)
                    throw new UsageError('Give whole hours from UTC, -12 to 14. New York is -5, London 0, Berlin 1.');
                await saveConfig(ctx.guild.id, { timezoneOffset: n });
                return ctx.ok(`Birthdays now start at midnight UTC${n >= 0 ? '+' : ''}${n}.`);
            },
        },
        test: {
            name: 'test', module: 'Utility', userPermissions: manage,
            description: 'Preview the birthday message with yourself',
            execute: async (ctx) => {
                const cfg = await config(ctx.guild.id);
                return ctx.send({ title: 'Birthday preview', description: fill(cfg?.message ?? 'Happy birthday {user}! 🎂', ctx.member, { year: null }), footer: cfg?.channelId ? `Posts in #${ctx.guild.channels.cache.get(cfg.channelId)?.name ?? 'unknown'}` : 'No announcement channel set' });
            },
        },
    },
});
