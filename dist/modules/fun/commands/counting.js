/**
 * Counting.
 *
 * One channel, one number at a time. Get it wrong and the run resets — which
 * is the whole game. Tallies per member feed a leaderboard, and the server's
 * best run is kept so beating it means something.
 */
import { Events, PermissionFlagsBits } from 'discord.js';
import { desc, eq, sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { forget, remember, TTL } from '../../../core/cache.js';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../../../core/emoji.js';
export class CountingEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.MessageCreate, (message) => {
            if (!message.inGuild() || message.author.bot)
                return;
            void this.check(message).catch((err) => logger.warn({ err }, 'counting failed'));
        });
    }
    async check(message) {
        const config = await this.config(message.guildId);
        if (!config?.enabled || message.channelId !== config.channelId)
            return;
        // Only a bare number counts. Anything else is chatter and ignored, so
        // people can still talk without ruining a run by accident.
        const text = message.content.trim();
        if (!/^\d{1,9}$/.test(text))
            return;
        const number = Number(text);
        const expected = config.current + 1;
        const sameUser = config.alternate && config.lastUserId === message.author.id;
        if (number !== expected || sameUser) {
            await message.react(reaction('cross2')).catch(() => undefined);
            const reason = sameUser
                ? `${message.author} counted twice in a row.`
                : `${message.author} said **${number}**, but the next number was **${expected}**.`;
            if (config.resetOnFail) {
                await db.update(schema.countingConfigs)
                    .set({ current: 0, lastUserId: null })
                    .where(eq(schema.countingConfigs.guildId, message.guildId));
                await this.tally(message.guildId, message.author.id, { ruined: 1 });
                await message.channel.send(`${reason}\nBack to **1**. The run ended at **${config.current}**` +
                    (config.record ? ` — the record is **${config.record}**.` : '.')).catch(() => undefined);
            }
            else {
                await message.channel.send(`${reason} The count stays at **${config.current}**.`).catch(() => undefined);
            }
            await this.invalidate(message.guildId);
            return;
        }
        // Correct.
        const record = Math.max(config.record, number);
        await db.update(schema.countingConfigs).set({
            current: number,
            lastUserId: message.author.id,
            record,
            recordHolderId: record > config.record ? message.author.id : config.recordHolderId,
        }).where(eq(schema.countingConfigs.guildId, message.guildId));
        await this.tally(message.guildId, message.author.id, { counted: 1, highest: number });
        await this.invalidate(message.guildId);
        // A new record is worth saying out loud; everything else gets a tick.
        if (record > config.record && number > 10) {
            await message.react(reaction('trophy')).catch(() => undefined);
            await message.channel.send(`${faIcon('trophy')} **${number}** — a new record for this server.`).catch(() => undefined);
        }
        else {
            await message.react(reaction('check2')).catch(() => undefined);
        }
    }
    async tally(guildId, userId, delta) {
        await db.insert(schema.countingUsers)
            .values({ guildId, userId, counted: delta.counted ?? 0, ruined: delta.ruined ?? 0, highest: delta.highest ?? 0 })
            .onConflictDoUpdate({
            target: [schema.countingUsers.guildId, schema.countingUsers.userId],
            set: {
                counted: sql `${schema.countingUsers.counted} + ${delta.counted ?? 0}`,
                ruined: sql `${schema.countingUsers.ruined} + ${delta.ruined ?? 0}`,
                highest: sql `greatest(${schema.countingUsers.highest}, ${delta.highest ?? 0})`,
            },
        });
    }
    async config(guildId) {
        return remember(`bounty:counting:${guildId}`, TTL.guildConfig, async () => {
            const [row] = await db.select().from(schema.countingConfigs)
                .where(eq(schema.countingConfigs.guildId, guildId)).limit(1);
            return row ?? null;
        });
    }
    static invalidate = (guildId) => forget(`bounty:counting:${guildId}`);
    invalidate = (guildId) => CountingEngine.invalidate(guildId);
}
/* -------------------------------------------------------------- commands */
async function save(ctx, patch) {
    // A setting changed before a channel was picked has no row to go in (the channel is required), and
    // used to fail as "Something broke". Say what to do instead.
    if (patch.channelId === undefined && !(await ctx.client.counting.config(ctx.guild.id)))
        throw new UsageError('Counting isn\'t set up yet.', `Pick its channel first: \`${ctx.guildConfig.prefix}counting setup #channel\`.`);
    try {
        await db.insert(schema.countingConfigs)
            .values({ guildId: ctx.guild.id, ...patch })
            .onConflictDoUpdate({ target: schema.countingConfigs.guildId, set: patch });
    }
    catch (err) {
        // The row went (the server's data was reset) while the cache still remembered it: same answer.
        if ((err?.cause?.code ?? err?.code) !== '23502')
            throw err;
        await CountingEngine.invalidate(ctx.guild.id);
        throw new UsageError('Counting isn\'t set up yet.', `Pick its channel first: \`${ctx.guildConfig.prefix}counting setup #channel\`.`);
    }
    await CountingEngine.invalidate(ctx.guild.id);
}
export const counting = defineCommand({
    name: 'counting',
    aliases: ['count'],
    module: 'Fun',
    description: 'A channel where everyone counts together',
    subcommands: {
        setup: {
            name: 'setup', aliases: ['channel'], module: 'Fun',
            description: 'Pick the counting channel',
            usage: 'counting setup <#channel>',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const id = ctx.args[0]?.match(/\d{17,20}/)?.[0] ?? ctx.channel.id;
                await save(ctx, { channelId: id, enabled: true, current: 0 });
                return ctx.ok(`Counting lives in <#${id}>. Start at **1** — and no counting twice in a row.`);
            },
        },
        stats: {
            name: 'stats', aliases: ['info'], module: 'Fun',
            description: 'The current count and the record',
            execute: async (ctx) => {
                const config = await ctx.client.counting.config(ctx.guild.id);
                if (!config)
                    return ctx.warn(`Not set up. Run \`${ctx.guildConfig.prefix}counting setup\`.`);
                return ctx.send({
                    title: 'Counting',
                    description: `The next number is **${config.current + 1}**.`,
                    fields: [
                        { name: 'Current run', value: `**${config.current}**`, inline: true },
                        { name: 'Record', value: `**${config.record}**`, inline: true },
                        ...(config.recordHolderId ? [{ name: 'Set by', value: `<@${config.recordHolderId}>`, inline: true }] : []),
                        { name: 'Channel', value: `<#${config.channelId}>`, inline: true },
                    ],
                });
            },
        },
        leaderboard: {
            name: 'leaderboard', aliases: ['lb', 'top'], module: 'Fun',
            description: 'Who has counted the most',
            execute: async (ctx) => {
                const rows = await db.select().from(schema.countingUsers)
                    .where(eq(schema.countingUsers.guildId, ctx.guild.id))
                    .orderBy(desc(schema.countingUsers.counted)).limit(10);
                if (!rows.length)
                    return ctx.warn('Nobody has counted yet.');
                const medals = [faIcon('rank1'), faIcon('rank2'), faIcon('rank3')];
                return ctx.send({
                    title: 'Counting leaderboard',
                    description: rows.map((r, i) => `${i < 3 ? medals[i] : `\`${i + 1}.\``} <@${r.userId}> — **${r.counted.toLocaleString('en-GB')}** counted` +
                        (r.ruined ? ` · ruined ${r.ruined}` : '')).join('\n'),
                });
            },
        },
        alternate: {
            name: 'alternate', module: 'Fun',
            description: 'Require different people each number',
            usage: 'counting alternate <on|off>',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const on = ctx.args[0]?.toLowerCase() !== 'off';
                await save(ctx, { alternate: on });
                return ctx.ok(on ? 'People must take turns now.' : 'One person can count as much as they like.');
            },
        },
        reset: {
            name: 'reset', module: 'Fun',
            description: 'Put the count back to zero',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                await save(ctx, { current: 0, lastUserId: null });
                return ctx.ok('Back to **1**. The record is kept.');
            },
        },
        disable: {
            name: 'disable', aliases: ['off'], module: 'Fun',
            description: 'Turn counting off',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                await save(ctx, { enabled: false });
                return ctx.warn('Counting off. The count and record are kept.');
            },
        },
    },
});
//# sourceMappingURL=counting.js.map