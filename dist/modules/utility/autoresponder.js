/**
 * Autoresponders: "when someone says X, reply Y".
 *
 * A trigger matches the whole message (exact), anywhere in it as a whole word
 * or phrase (contains), or at the start (starts). Replies are the server's own
 * wording, so they go out as typed text, with the greeting variables filled in
 * ({user}, {user.name}, {guild.name}, {guild.count} and friends) plus
 * {channel}. Each trigger has a cooldown per channel so it cannot be farmed.
 *
 * Commands live under `server autoresponder`, with `,autoresponder` and `,ar`
 * as shortcuts.
 */
import { Events, PermissionFlagsBits } from 'discord.js';
import { and, eq, sql } from 'drizzle-orm';
import { UsageError } from '../../core/errors.js';
import { emoji } from '../../core/emoji.js';
import { logger } from '../../core/logger.js';
import { addShortcuts } from '../../core/registry.js';
import { forget, remember, TTL } from '../../core/cache.js';
import { db, getGuildConfig, schema } from '../../db/index.js';
import { substitute } from '../greetings/engine.js';
import { hasLayout, renderLayout } from '../../core/layout.js';
import { limit, LIMITS } from '../../core/premium.js';

/** Free servers; premium servers get LIMITS.autoresponders.premium. */
export const MAX_AUTORESPONDERS = LIMITS.autoresponders.free;
const MATCHES = ['exact', 'contains', 'starts'];
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function matches(row, text) {
    const t = text.trim().toLowerCase();
    if (row.match === 'exact')
        return t === row.trigger;
    if (row.match === 'starts')
        return t.startsWith(row.trigger);
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escape(row.trigger)}($|[^\\p{L}\\p{N}])`, 'u').test(t);
}

export function fillResponse(template, message) {
    return substitute(template.replaceAll('{channel}', message.channel.toString()), { member: message.member, inviterId: null, code: null });
}

export class AutoresponderEngine {
    client;
    /** guildId:triggerId:channelId → last reply time. */
    lastFired = new Map();
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.MessageCreate, (message) => {
            if (!message.inGuild?.() || message.author?.bot || message.webhookId || !message.content || !message.member)
                return;
            void this.check(message).catch((err) => logger.warn({ err }, 'autoresponder failed'));
        });
    }
    async list(guildId) {
        return remember(`bounty:autoresponders:${guildId}`, TTL.guildConfig, () => db.select().from(schema.autoresponders).where(eq(schema.autoresponders.guildId, guildId)));
    }
    static invalidate = (guildId) => forget(`bounty:autoresponders:${guildId}`);

    async check(message) {
        const rows = await this.list(message.guildId);
        if (!rows.length)
            return;
        // Prefix commands never trigger replies.
        const prefix = (await getGuildConfig(message.guildId).catch(() => null))?.prefix;
        if (prefix && message.content.startsWith(prefix))
            return;
        // Exact beats starts beats contains, then the longer trigger.
        const order = { exact: 0, starts: 1, contains: 2 };
        const row = [...rows].sort((a, b) => order[a.match] - order[b.match] || b.trigger.length - a.trigger.length)
            .find((r) => matches(r, message.content));
        if (!row)
            return;
        const key = `${message.guildId}:${row.id}:${message.channelId}`;
        const now = Date.now();
        if (now - (this.lastFired.get(key) ?? 0) < row.cooldownSeconds * 1000)
            return;
        this.lastFired.set(key, now);
        if (this.lastFired.size > 5000)
            this.lastFired.clear();
        await message.channel.send(hasLayout(row.layout)
            ? renderLayout(row.layout, (s) => fillResponse(s, message), { parse: ['users'] })
            : { content: fillResponse(row.response, message).slice(0, 2000), plain: true, allowedMentions: { parse: ['users'] } });
        await db.update(schema.autoresponders).set({ uses: sql `${schema.autoresponders.uses} + 1` })
            .where(eq(schema.autoresponders.id, row.id)).catch(() => undefined);
    }
}

/* ------------------------------------------------------------------ commands */
async function invalidate(ctx) {
    await AutoresponderEngine.invalidate(ctx.guild.id);
}
const add = {
    name: 'add', aliases: ['create', 'new'], module: 'Utility',
    description: 'Reply to a word or phrase automatically',
    usage: 'server autoresponder add <trigger> | <response>',
    examples: ['ar add hello | hey {user}, welcome to {guild.name}', 'ar add how do i verify | read the rules in #rules'],
    execute: async (ctx) => {
        const raw = ctx.args.join(' ');
        const bar = raw.indexOf('|');
        if (bar < 0)
            throw new UsageError('Split the trigger and the reply with a |', 'Example: ar add hello | hey {user}!');
        const trigger = raw.slice(0, bar).trim().toLowerCase();
        const response = raw.slice(bar + 1).trim();
        if (trigger.length < 1 || trigger.length > 100)
            throw new UsageError('The trigger must be 1 to 100 characters.');
        if (!response || response.length > 2000)
            throw new UsageError('The reply must be 1 to 2000 characters.');
        const [{ n }] = await db.select({ n: sql `count(*)::int` }).from(schema.autoresponders).where(eq(schema.autoresponders.guildId, ctx.guild.id));
        await db.insert(schema.guilds).values({ id: ctx.guild.id }).onConflictDoNothing();
        const [existing] = await db.select({ id: schema.autoresponders.id }).from(schema.autoresponders)
            .where(and(eq(schema.autoresponders.guildId, ctx.guild.id), eq(schema.autoresponders.trigger, trigger))).limit(1);
        const max = await limit(ctx.guild.id, 'autoresponders');
        if (!existing && n >= max)
            throw new UsageError(`This server has the most autoresponders it can (${max}). Remove one first${max < LIMITS.autoresponders.premium ? `, or get premium for up to ${LIMITS.autoresponders.premium}` : ''}.`);
        if (existing)
            await db.update(schema.autoresponders).set({ response, layout: null }).where(eq(schema.autoresponders.id, existing.id));
        else
            await db.insert(schema.autoresponders).values({ guildId: ctx.guild.id, trigger, response, createdBy: ctx.author.id });
        await invalidate(ctx);
        return ctx.ok(`${existing ? 'Updated' : 'Added'}: saying **${trigger}** gets a reply.`, {
            footer: 'Matches the word or phrase anywhere. Change it with: ar match <trigger> exact|contains|starts',
        });
    },
};
const remove = {
    name: 'remove', aliases: ['delete', 'del', 'rm'], module: 'Utility',
    description: 'Stop replying to a trigger', usage: 'server autoresponder remove <trigger>',
    execute: async (ctx) => {
        const trigger = ctx.args.join(' ').trim().toLowerCase();
        if (!trigger)
            throw new UsageError('Which trigger?');
        const gone = await db.delete(schema.autoresponders)
            .where(and(eq(schema.autoresponders.guildId, ctx.guild.id), eq(schema.autoresponders.trigger, trigger))).returning();
        if (!gone.length)
            throw new UsageError(`There is no autoresponder for **${trigger}**.`);
        await invalidate(ctx);
        return ctx.ok(`Removed the autoresponder for **${trigger}**.`);
    },
};
const list = {
    name: 'list', aliases: ['all', 'show'], module: 'Utility',
    description: 'Every autoresponder in this server', usage: 'server autoresponder list',
    execute: async (ctx) => {
        const rows = await ctx.client.autoresponders.list(ctx.guild.id);
        const p = ctx.guildConfig.prefix;
        const max = await limit(ctx.guild.id, 'autoresponders');
        if (!rows.length)
            return ctx.send({ title: `${emoji('inbox')} Autoresponders`, description: `None yet. Add one with \`${p}ar add hello | hey {user}!\`` });
        return ctx.send({
            title: `${emoji('inbox')} Autoresponders (${rows.length}/${max})`,
            description: rows.sort((a, b) => b.uses - a.uses).slice(0, 25).map((r) => `**${r.trigger}** · ${r.match} · ${r.uses.toLocaleString('en-GB')} uses\n-# ${hasLayout(r.layout) ? 'Card reply (edit it on the dashboard)' : r.response.replace(/\n/g, ' ').slice(0, 80)}`).join('\n'),
            footer: rows.length > 25 ? `Showing the 25 most used. See them all on the dashboard.` : 'Edit them on the dashboard too.',
        });
    },
};
const match = {
    name: 'match', aliases: ['mode'], module: 'Utility',
    description: 'How a trigger matches: exact, contains or starts',
    usage: 'server autoresponder match <trigger> <exact|contains|starts>', examples: ['ar match hello exact'],
    execute: async (ctx) => {
        const mode = ctx.args.at(-1)?.toLowerCase();
        const trigger = ctx.args.slice(0, -1).join(' ').trim().toLowerCase();
        if (!MATCHES.includes(mode ?? '') || !trigger)
            throw new UsageError('Give the trigger, then exact, contains or starts.');
        const done = await db.update(schema.autoresponders).set({ match: mode })
            .where(and(eq(schema.autoresponders.guildId, ctx.guild.id), eq(schema.autoresponders.trigger, trigger))).returning();
        if (!done.length)
            throw new UsageError(`There is no autoresponder for **${trigger}**.`);
        await invalidate(ctx);
        return ctx.ok({ exact: `**${trigger}** now only fires when it is the whole message.`, contains: `**${trigger}** now fires anywhere in a message.`, starts: `**${trigger}** now fires when a message starts with it.` }[mode]);
    },
};
const cooldown = {
    name: 'cooldown', aliases: ['cd'], module: 'Utility',
    description: 'Seconds between replies to the same trigger in one channel',
    usage: 'server autoresponder cooldown <trigger> <seconds>', examples: ['ar cooldown hello 30'],
    execute: async (ctx) => {
        const secs = Number(ctx.args.at(-1));
        const trigger = ctx.args.slice(0, -1).join(' ').trim().toLowerCase();
        if (!Number.isInteger(secs) || secs < 0 || secs > 3600 || !trigger)
            throw new UsageError('Give the trigger, then 0 to 3600 seconds.');
        const done = await db.update(schema.autoresponders).set({ cooldownSeconds: secs })
            .where(and(eq(schema.autoresponders.guildId, ctx.guild.id), eq(schema.autoresponders.trigger, trigger))).returning();
        if (!done.length)
            throw new UsageError(`There is no autoresponder for **${trigger}**.`);
        await invalidate(ctx);
        return ctx.ok(`**${trigger}** can reply once every ${secs} seconds per channel.`);
    },
};

export const autoresponderGroup = {
    name: 'autoresponder',
    aliases: ['autoresponse', 'autoreply'],
    module: 'Utility',
    description: 'Reply to words and phrases automatically',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    subcommands: { add, remove, list, match, cooldown },
};
addShortcuts({ autoresponder: 'server autoresponder', autoresponders: 'server autoresponder', autoreply: 'server autoresponder', ar: 'server autoresponder' });
