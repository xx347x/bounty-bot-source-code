/**
 * Economy, part three: the depth commands.
 *
 * Everything here is my own design — jobs, a pet, a small business, a fake
 * stock market — built on the same `pay`/`row` helpers as the rest so nothing
 * mints coins outside the one guarded path. All DM-safe: they use ctx.scopeId,
 * which is the server in a guild and the person in a DM.
 */
import { and, eq, sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { humanDuration } from '../../../core/branding.js';
import { consume } from '../../../core/cache.js';
import { db, schema } from '../../../db/index.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../../../core/emoji.js';
import { JOBS, MOST, QUEST_REWARD, bonusNote, bonusOf, boosted, questState, workShift } from '../shared.js';
const COIN = lazyEmoji('coin');
const money = (n) => `${COIN} **${n.toLocaleString('en-GB')}**`;
async function row(scopeId, userId) {
    const [found] = await db.select().from(schema.economyUsers)
        .where(and(eq(schema.economyUsers.guildId, scopeId), eq(schema.economyUsers.userId, userId))).limit(1);
    if (found)
        return found;
    const [made] = await db.insert(schema.economyUsers).values({ guildId: scopeId, userId })
        .onConflictDoUpdate({
        target: [schema.economyUsers.guildId, schema.economyUsers.userId],
        set: { updatedAt: new Date() },
    }).returning();
    return made;
}
async function pay(scopeId, userId, delta, earned = 0) {
    await row(scopeId, userId);
    const [updated] = await db.update(schema.economyUsers).set({
        wallet: sql `least(greatest(${schema.economyUsers.wallet} + ${delta}, 0), ${MOST})`,
        totalEarned: sql `least(${schema.economyUsers.totalEarned} + ${earned}, ${MOST})`,
        updatedAt: new Date(),
    }).where(and(eq(schema.economyUsers.guildId, scopeId), eq(schema.economyUsers.userId, userId)))
        .returning();
    return updated;
}
/** Item-column helpers, shared shape with the shop. */
async function setMeta(scopeId, userId, key, value) {
    const current = await row(scopeId, userId);
    const items = { ...current.items, [key]: value };
    await db.update(schema.economyUsers).set({ items })
        .where(and(eq(schema.economyUsers.guildId, scopeId), eq(schema.economyUsers.userId, userId)));
}
async function gate(ctx, key, windowMs) {
    const bucket = await consume(`bounty:eco:${key}:${ctx.scopeId}:${ctx.author.id}`, 1, windowMs);
    if (bucket.limited)
        throw new UsageError(`Not yet — try again in **${humanDuration(bucket.retryAfterMs)}**.`);
}
const pick = (list) => list[Math.floor(Math.random() * list.length)];
/* ------------------------------------------------------------------ jobs */
/** A job is what `work` does for you: each pays more than odd jobs, in its own way (see ../shared.js). */
const jobCmd = defineCommand({
    name: 'job',
    module: 'Economy',
    dmSafe: true,
    description: 'Pick a job, or work the one you have (the same shift as work)',
    usage: 'job [set <name>|list]',
    execute: async (ctx) => {
        const current = await row(ctx.scopeId, ctx.author.id);
        if (!JOBS[String(current.items.job ?? '')]) {
            return ctx.send({
                title: `No job yet`,
                description: `Pick one with \`${ctx.guildConfig.prefix}job set <name>\`. Until then \`work\` pays 600 to 1,400 an hour.\n\n` +
                    Object.entries(JOBS).map(([id, j]) => `**${j.name}** — \`${id}\` · pays ${j.pay[0].toLocaleString('en-GB')} to ${j.pay[1].toLocaleString('en-GB')}`).join('\n'),
            });
        }
        return workShift(ctx);
    },
    subcommands: {
        set: {
            name: 'set', module: 'Economy', dmSafe: true,
            description: 'Choose your job',
            usage: 'job set <name>',
            execute: async (ctx) => {
                const id = ctx.args[0]?.toLowerCase() ?? '';
                if (!JOBS[id])
                    throw new UsageError('No such job.', `One of: ${Object.keys(JOBS).map((j) => `\`${j}\``).join(', ')}`);
                // Using items as a small key-value store: job id lives under 'job'.
                const current = await row(ctx.scopeId, ctx.author.id);
                await db.update(schema.economyUsers).set({ items: { ...current.items, job: id } })
                    .where(and(eq(schema.economyUsers.guildId, ctx.scopeId), eq(schema.economyUsers.userId, ctx.author.id)));
                return ctx.ok(`You are now a **${JOBS[id].name}**. \`${ctx.guildConfig.prefix}work\` pays ${JOBS[id].pay[0].toLocaleString('en-GB')} to ${JOBS[id].pay[1].toLocaleString('en-GB')} an hour from now on.`);
            },
        },
        list: {
            name: 'list', module: 'Economy', dmSafe: true,
            description: 'Every job available',
            execute: async (ctx) => ctx.send({
                title: `Jobs`,
                description: Object.entries(JOBS).map(([id, j]) => `**${j.name}** \`${id}\`\n-# pays ${j.pay[0].toLocaleString('en-GB')} to ${j.pay[1].toLocaleString('en-GB')} a shift`).join('\n\n'),
                footer: 'One shift an hour with work. Without a job it pays 600 to 1,400.',
            }),
        },
        quit: {
            name: 'quit', module: 'Economy', dmSafe: true,
            description: 'Leave your job',
            execute: async (ctx) => {
                const current = await row(ctx.scopeId, ctx.author.id);
                const items = { ...current.items };
                delete items.job;
                await db.update(schema.economyUsers).set({ items })
                    .where(and(eq(schema.economyUsers.guildId, ctx.scopeId), eq(schema.economyUsers.userId, ctx.author.id)));
                return ctx.ok('You quit. Pick a new one whenever.');
            },
        },
    },
});
/* -------------------------------------------------------------------- pet */
const PET_STAGES = ['egg', 'baby', 'grown', 'elder'];
const petCmd = defineCommand({
    name: 'pet',
    module: 'Economy',
    dmSafe: true,
    description: 'Adopt a pet, feed it, send it foraging',
    execute: async (ctx) => {
        const current = await row(ctx.scopeId, ctx.author.id);
        const xp = Number(current.items.pet_xp ?? 0);
        const name = current.items.pet_name;
        if (!name) {
            return ctx.warn(`No pet yet. Adopt one with \`${ctx.guildConfig.prefix}pet adopt <name>\`.`);
        }
        const stage = PET_STAGES[Math.min(Math.floor(xp / 100), PET_STAGES.length - 1)];
        return ctx.send({
            title: `${String(name)} the ${stage}`,
            description: `**XP:** ${xp}\n**Stage:** ${stage}\n\nFeed it with \`${ctx.guildConfig.prefix}pet feed\`, send it out with \`${ctx.guildConfig.prefix}pet forage\`.`,
        });
    },
    subcommands: {
        adopt: {
            name: 'adopt', module: 'Economy', dmSafe: true,
            description: 'Adopt a pet',
            usage: 'pet adopt <name>',
            execute: async (ctx) => {
                const name = ctx.rest().slice(0, 20);
                if (!name)
                    throw new UsageError('Give your pet a name.');
                const current = await row(ctx.scopeId, ctx.author.id);
                if (current.items.pet_name)
                    throw new UsageError('You already have a pet.');
                if (current.wallet < 1000)
                    throw new UsageError(`Adopting costs ${money(1000)}.`);
                await pay(ctx.scopeId, ctx.author.id, -1000);
                await db.update(schema.economyUsers).set({
                    items: { ...current.items, pet_name: name, pet_xp: 0 },
                }).where(and(eq(schema.economyUsers.guildId, ctx.scopeId), eq(schema.economyUsers.userId, ctx.author.id)));
                return ctx.ok(`${faIcon('egg')} You adopted **${name}**.`);
            },
        },
        feed: {
            name: 'feed', module: 'Economy', dmSafe: true,
            description: 'Feed your pet to grow it',
            execute: async (ctx) => {
                const current = await row(ctx.scopeId, ctx.author.id);
                if (!current.items.pet_name)
                    throw new UsageError('You have no pet.', `Adopt one with \`${ctx.guildConfig.prefix}pet adopt <name>\`.`);
                if (current.wallet < 100)
                    throw new UsageError(`Food costs ${money(100)}.`);
                // The timer starts only once the feed is really going ahead (it used to be spent on a refusal too).
                await gate(ctx, 'petfeed', 30 * 60_000);
                await pay(ctx.scopeId, ctx.author.id, -100);
                const xp = Number(current.items.pet_xp ?? 0) + 20;
                await setMeta(ctx.scopeId, ctx.author.id, 'pet_xp', xp);
                return ctx.ok(`You fed ${String(current.items.pet_name)}. **+20 XP** (${xp} total).`);
            },
        },
        forage: {
            name: 'forage', module: 'Economy', dmSafe: true,
            description: 'Send your pet to find coins',
            execute: async (ctx) => {
                const current = await row(ctx.scopeId, ctx.author.id);
                if (!current.items.pet_name)
                    throw new UsageError('You have no pet.', `Adopt one with \`${ctx.guildConfig.prefix}pet adopt <name>\`.`);
                await gate(ctx, 'petforage', 60 * 60_000);
                const xp = Number(current.items.pet_xp ?? 0);
                const found = boosted(current, Math.floor((300 + Math.random() * 500) * (1 + xp / 500)));
                const after = await pay(ctx.scopeId, ctx.author.id, found, found);
                return ctx.ok(`${String(current.items.pet_name)} came back with ${money(found)}.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}`);
            },
        },
    },
});
/* -------------------------------------------------------------- business */
/** A business earns this much an hour for each level, and holds at most this many hours until it is collected. */
const BIZ_RATE = 450;
const BIZ_HOURS = 12;
const bizWaiting = (current) => {
    const level = Number(current.items.biz_level ?? 0);
    const since = Number(current.items.biz_at ?? 0) || Date.now();
    const hours = Math.min((Date.now() - since) / 3_600_000, BIZ_HOURS);
    return { level, hours, amount: boosted(current, Math.floor(level * BIZ_RATE * hours)), full: hours >= BIZ_HOURS };
};
const businessCmd = defineCommand({
    name: 'business',
    aliases: ['biz'],
    module: 'Economy',
    dmSafe: true,
    description: 'Buy a business that earns by the hour, even while you are away',
    execute: async (ctx) => {
        const current = await row(ctx.scopeId, ctx.author.id);
        const waiting = bizWaiting(current);
        if (!waiting.level) {
            return ctx.warn(`No business yet. Start one with \`${ctx.guildConfig.prefix}business buy\` for ${money(10_000)}. It earns ${money(BIZ_RATE)} an hour whether you are here or not.`);
        }
        return ctx.send({
            title: `Your business · level ${waiting.level}`,
            fields: [
                { name: 'Earns', value: `${money(boosted(current, waiting.level * BIZ_RATE))} an hour`, inline: true },
                { name: 'Waiting for you', value: `${money(waiting.amount)}${waiting.full ? '\n-# Full. Collect to keep it earning' : ''}`, inline: true },
                { name: 'Next level', value: `${money(waiting.level * 15_000)}`, inline: true },
            ],
            description: `It holds up to ${BIZ_HOURS} hours of earnings. Collect with \`${ctx.guildConfig.prefix}business collect\`, grow it with \`${ctx.guildConfig.prefix}business upgrade\`.`,
        });
    },
    subcommands: {
        buy: {
            name: 'buy', module: 'Economy', dmSafe: true,
            description: 'Buy your first business',
            execute: async (ctx) => {
                const current = await row(ctx.scopeId, ctx.author.id);
                if (current.items.biz_level)
                    throw new UsageError('You already own one.');
                if (current.wallet < 10_000)
                    throw new UsageError(`A business costs ${money(10_000)}.`);
                await pay(ctx.scopeId, ctx.author.id, -10_000);
                await db.update(schema.economyUsers).set({ items: { ...current.items, biz_level: 1, biz_at: Date.now() } })
                    .where(and(eq(schema.economyUsers.guildId, ctx.scopeId), eq(schema.economyUsers.userId, ctx.author.id)));
                return ctx.ok(`You bought a business. It earns ${money(BIZ_RATE)} an hour from now, here or not, and holds up to ${BIZ_HOURS} hours until you collect.`);
            },
        },
        collect: {
            name: 'collect', module: 'Economy', dmSafe: true,
            description: 'Collect what your business has earned since last time',
            execute: async (ctx) => {
                const current = await row(ctx.scopeId, ctx.author.id);
                const waiting = bizWaiting(current);
                if (!waiting.level)
                    throw new UsageError('You do not own a business.', `Buy one with \`${ctx.guildConfig.prefix}business buy\`.`);
                if (waiting.amount < 1)
                    return ctx.warn('Nothing to collect yet. It earns by the minute, so look again shortly.');
                // A business from before this worked by the hour: its first collect counts one hour.
                const amount = current.items.biz_at ? waiting.amount : boosted(current, waiting.level * BIZ_RATE);
                await db.update(schema.economyUsers).set({ items: { ...current.items, biz_at: Date.now() } })
                    .where(and(eq(schema.economyUsers.guildId, ctx.scopeId), eq(schema.economyUsers.userId, ctx.author.id)));
                const after = await pay(ctx.scopeId, ctx.author.id, amount, amount);
                return ctx.ok(`Your business earned ${money(amount)}${current.items.biz_at ? ` over ${humanDuration(Math.max(waiting.hours * 3_600_000, 60_000))}` : ''}.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}`);
            },
        },
        upgrade: {
            name: 'upgrade', module: 'Economy', dmSafe: true,
            description: 'Raise your business level',
            execute: async (ctx) => {
                const current = await row(ctx.scopeId, ctx.author.id);
                const level = Number(current.items.biz_level ?? 0);
                if (!level)
                    throw new UsageError('Buy a business first.');
                const cost = level * 15_000;
                if (current.wallet < cost)
                    throw new UsageError(`The next level costs ${money(cost)}.`);
                const after = await pay(ctx.scopeId, ctx.author.id, -cost);
                await setMeta(ctx.scopeId, ctx.author.id, 'biz_level', level + 1);
                return ctx.ok(`Business upgraded to **level ${level + 1}**. It now earns ${money(boosted(current, (level + 1) * BIZ_RATE))} an hour.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}`);
            },
        },
    },
});
/* --------------------------------------------------------------- stocks */
/**
 * A toy market. Prices are a deterministic function of the hour, so everyone
 * sees the same price at the same time and it drifts without a background job.
 */
const STOCKS = ['BNTY', 'MEME', 'VOID', 'GOLD'];
function stockPrice(symbol) {
    const hour = Math.floor(Date.now() / 3_600_000);
    let seed = hour;
    for (const c of symbol)
        seed = (seed * 31 + c.charCodeAt(0)) % 100_000;
    const base = { BNTY: 500, MEME: 50, VOID: 1200, GOLD: 800 }[symbol] ?? 100;
    const wave = Math.sin(seed / 7) * 0.4 + Math.sin(seed / 3) * 0.2;
    return Math.max(10, Math.round(base * (1 + wave)));
}
const stocksCmd = defineCommand({
    name: 'stocks',
    aliases: ['market', 'invest'],
    module: 'Economy',
    dmSafe: true,
    description: 'A small stock market you can buy into',
    execute: async (ctx) => {
        const current = await row(ctx.scopeId, ctx.author.id);
        return ctx.send({
            title: `Market`,
            description: STOCKS.map((s) => {
                const held = Number(current.items[`stock_${s}`] ?? 0);
                return `**${s}** — ${money(stockPrice(s))}${held ? ` · you hold **${held}**` : ''}`;
            }).join('\n') + `\n\n-# Buy with \`${ctx.guildConfig.prefix}stocks buy <symbol> <amount>\``,
        });
    },
    subcommands: {
        buy: {
            name: 'buy', module: 'Economy', dmSafe: true,
            description: 'Buy shares',
            usage: 'stocks buy <symbol> <amount>',
            execute: async (ctx) => {
                const symbol = (ctx.args[0] ?? '').toUpperCase();
                if (!STOCKS.includes(symbol))
                    throw new UsageError(`Pick one of: ${STOCKS.join(', ')}`);
                const amount = Number.parseInt(ctx.args[1] ?? '', 10);
                if (Number.isNaN(amount) || amount < 1)
                    throw new UsageError('How many shares?');
                const cost = stockPrice(symbol) * amount;
                const current = await row(ctx.scopeId, ctx.author.id);
                if (cost > current.wallet)
                    throw new UsageError(`That costs ${money(cost)}.`);
                await pay(ctx.scopeId, ctx.author.id, -cost);
                await setMeta(ctx.scopeId, ctx.author.id, `stock_${symbol}`, Number(current.items[`stock_${symbol}`] ?? 0) + amount);
                return ctx.ok(`Bought **${amount} ${symbol}** for ${money(cost)}.`);
            },
        },
        sell: {
            name: 'sell', module: 'Economy', dmSafe: true,
            description: 'Sell shares at the current price',
            usage: 'stocks sell <symbol> <amount>',
            execute: async (ctx) => {
                const symbol = (ctx.args[0] ?? '').toUpperCase();
                const current = await row(ctx.scopeId, ctx.author.id);
                const held = Number(current.items[`stock_${symbol}`] ?? 0);
                const amount = (ctx.args[1] ?? '').toLowerCase() === 'all' ? held : Number.parseInt(ctx.args[1] ?? '', 10);
                if (Number.isNaN(amount) || amount < 1)
                    throw new UsageError('How many?');
                if (amount > held)
                    throw new UsageError(`You only hold **${held} ${symbol}**.`);
                const value = stockPrice(symbol) * amount;
                await pay(ctx.scopeId, ctx.author.id, value, value);
                await setMeta(ctx.scopeId, ctx.author.id, `stock_${symbol}`, held - amount);
                return ctx.ok(`Sold **${amount} ${symbol}** for ${money(value)}.`);
            },
        },
        portfolio: {
            name: 'portfolio', aliases: ['folio'], module: 'Economy', dmSafe: true,
            description: 'What you are holding',
            execute: async (ctx) => {
                const current = await row(ctx.scopeId, ctx.author.id);
                const held = STOCKS.map((s) => ({ s, n: Number(current.items[`stock_${s}`] ?? 0) })).filter((h) => h.n);
                if (!held.length)
                    return ctx.warn('You hold no shares.');
                const total = held.reduce((sum, h) => sum + h.n * stockPrice(h.s), 0);
                return ctx.send({
                    title: `Portfolio`,
                    description: held.map((h) => `**${h.s}** ×${h.n} — worth ${money(h.n * stockPrice(h.s))}`).join('\n'),
                    footer: `Total value ${total.toLocaleString('en-GB')}`,
                });
            },
        },
    },
});
/* ------------------------------------------------------------- challenge */
/**
 * One goal a day, the same for everyone. It counts by itself as you play and pays the moment you
 * finish it (see noteQuest in ../shared.js), so there is nothing to claim.
 */
const challengeCard = (ctx, current) => {
    const state = questState(current);
    const bar = '▰'.repeat(state.n) + '▱'.repeat(state.quest.need - state.n);
    return {
        title: `Today's challenge`,
        description: `**${state.quest.text}**\n${bar} ${state.n}/${state.quest.need}\n\n` +
            (state.done
                ? 'Done, and paid. A new one starts at midnight UTC.'
                : `Reward: ${money(boosted(current, QUEST_REWARD))}, paid by itself the moment you finish.`),
    };
};
const challengeCmd = defineCommand({
    name: 'challenge',
    aliases: ['quest', 'goal'],
    module: 'Economy',
    dmSafe: true,
    description: 'Today\'s goal. It counts by itself as you play and pays when you finish',
    execute: async (ctx) => ctx.send(challengeCard(ctx, await row(ctx.scopeId, ctx.author.id))),
    subcommands: {
        claim: {
            name: 'claim', module: 'Economy', dmSafe: true,
            description: 'Not needed any more: the reward is paid by itself. Shows how far along you are',
            execute: async (ctx) => ctx.send(challengeCard(ctx, await row(ctx.scopeId, ctx.author.id))),
        },
    },
});
const PRESTIGE_COST = 1_000_000;
const PRESTIGE_MAX = 10;
const prestigeCmd = defineCommand({
    name: 'prestige',
    module: 'Economy',
    dmSafe: true,
    description: 'Start over for +10% on everything you earn, for good. Needs 1,000,000 coins',
    usage: 'prestige [confirm]',
    execute: async (ctx) => {
        const current = await row(ctx.scopeId, ctx.author.id);
        const total = current.wallet + current.bank;
        const level = Number(current.items.prestige ?? 0) || 0;
        if (level >= PRESTIGE_MAX)
            return ctx.warn(`You are at prestige **${level}**, the highest there is: +${PRESTIGE_MAX * 10}% on everything you earn.`);
        if (total < PRESTIGE_COST) {
            return ctx.warn(`Prestige needs ${money(PRESTIGE_COST)} in wallet and bank together. You have ${money(total)}.${level ? `\n-# You are at prestige ${level}: ${bonusNote(current).replace('Prestige bonus: ', '')} on earnings` : ''}`);
        }
        if ((ctx.args[0] ?? '').toLowerCase() !== 'confirm') {
            return ctx.send({
                title: `Prestige ${level + 1}?`,
                description: `**You keep:** +${(level + 1) * 10}% on everything you earn, for good, and the size of your bank.\n` +
                    `**You lose:** every coin in your wallet and bank, your items, job, pet, business and shares.\n\n` +
                    `If you are sure, run \`${ctx.guildConfig.prefix}prestige confirm\`.`,
            });
        }
        // Everything goes except the prestige level itself and a hidden name on the global leaderboard.
        await db.update(schema.economyUsers).set({
            wallet: 0, bank: 0,
            items: { prestige: level + 1, ...(current.items.anon ? { anon: 1 } : {}) },
        }).where(and(eq(schema.economyUsers.guildId, ctx.scopeId), eq(schema.economyUsers.userId, ctx.author.id)));
        return ctx.ok(`${faIcon('star2')} You prestiged to **level ${level + 1}**. Everything you earn from now on pays **+${(level + 1) * 10}%**.`);
    },
});
/** Collected for the `economy` parent, to stay under the slash cap. */
export const ecoGroup871 = [jobCmd, petCmd, businessCmd, stocksCmd, challengeCmd, prestigeCmd];
//# sourceMappingURL=depth.js.map