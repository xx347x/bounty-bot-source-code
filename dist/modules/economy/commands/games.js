/**
 * Economy, part two: things to spend coins on, and more ways to lose them.
 *
 * Items live in the `items` JSON column on the economy row rather than their
 * own table. There are a dozen of them, they are defined in code, and nobody
 * queries "who owns a fishing rod" — a table would be ceremony for nothing.
 */
import { and, eq, sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { humanDuration } from '../../../core/branding.js';
import { consume } from '../../../core/cache.js';
import { db, schema } from '../../../db/index.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../../../core/emoji.js';
// casino.js imports helpers from this file; this file must be the one loaded first (index.js imports
// registerCasino from here, not from casino.js).
import { blackjackCommand, pokerCommand, registerCasino } from '../casino.js';
import { MOST, bonusNote, bonusOf, boosted, noteQuest, questState, timerLeft } from '../shared.js';
import { addShortcuts } from '../../../core/registry.js';
// The extra economy: hourly, crate, stash, raids, heists, and eight more casino games (../more.js).
import { casinoExtras, earnExtras, extraTimers, timerButtons } from '../more.js';
import { ActionRowBuilder } from 'discord.js';
export { registerCasino };
const COIN = lazyEmoji('coin');
export const money = (n) => `${COIN} **${n.toLocaleString('en-GB')}**`;
const ITEMS = [
    { id: 'rod', name: 'Fishing rod', emoji: lazyEmoji('fish'), price: 1500, description: 'Doubles what you pull out of the water', tool: 'fish' },
    { id: 'rifle', name: 'Hunting rifle', emoji: lazyEmoji('rifle'), price: 2500, description: 'Doubles what you bring back from a hunt', tool: 'hunt' },
    { id: 'shovel', name: 'Shovel', emoji: lazyEmoji('shovel'), price: 1200, description: 'Doubles what you dig up', tool: 'dig' },
    { id: 'lockpick', name: 'Lockpick', emoji: lazyEmoji('key'), price: 3000, description: 'Your next robbery works 70% of the time instead of 45%. Used up when you rob' },
    { id: 'padlock', name: 'Padlock', emoji: lazyEmoji('lock'), price: 2000, description: 'Stops the next robbery against you. Used up when it does' },
    { id: 'coffee', name: 'Coffee', emoji: lazyEmoji('coffee'), price: 800, description: 'Clears your work cooldown', usable: true },
    { id: 'ticket', name: 'Lottery ticket', emoji: lazyEmoji('ticket'), price: 500, description: 'One entry into the next draw' },
    { id: 'crate', name: 'Crate', emoji: lazyEmoji('crate'), price: 5000, description: 'Contains somewhere between nothing and a fortune', usable: true },
    { id: 'trophy', name: 'Trophy', emoji: lazyEmoji('trophy'), price: 100_000, description: 'Does nothing. Purely so people can see you bought it' },
];
/** The keys of the items column that are things you own; the rest are facts about the person (see ../shared.js). */
const ITEM_IDS = new Set(ITEMS.map((i) => i.id));
/** The line under a casino win when it counts toward today's challenge. */
export const questWin = (scopeId, userId) => noteQuest(scopeId, userId, 'win', String(COIN));
const itemBy = (key) => ITEMS.find((i) => i.id === key.toLowerCase() || i.name.toLowerCase() === key.toLowerCase());
export async function row(guildId, userId) {
    const [found] = await db.select().from(schema.economyUsers)
        .where(and(eq(schema.economyUsers.guildId, guildId), eq(schema.economyUsers.userId, userId))).limit(1);
    if (found)
        return found;
    const [made] = await db.insert(schema.economyUsers).values({ guildId, userId })
        .onConflictDoUpdate({
        target: [schema.economyUsers.guildId, schema.economyUsers.userId],
        set: { updatedAt: new Date() },
    }).returning();
    return made;
}
async function pay(guildId, userId, delta, earned = 0) {
    await row(guildId, userId);
    const [updated] = await db.update(schema.economyUsers).set({
        wallet: sql `least(greatest(${schema.economyUsers.wallet} + ${delta}, 0), ${MOST})`,
        totalEarned: sql `least(${schema.economyUsers.totalEarned} + ${earned}, ${MOST})`,
        updatedAt: new Date(),
    }).where(and(eq(schema.economyUsers.guildId, guildId), eq(schema.economyUsers.userId, userId)))
        .returning();
    return updated;
}
async function giveItem(guildId, userId, id, count) {
    const current = await row(guildId, userId);
    const items = { ...current.items };
    items[id] = Math.max((items[id] ?? 0) + count, 0);
    if (!items[id])
        delete items[id];
    await db.update(schema.economyUsers).set({ items })
        .where(and(eq(schema.economyUsers.guildId, guildId), eq(schema.economyUsers.userId, userId)));
}
export async function readBet(ctx, index = 0) {
    const current = await row(ctx.scopeId, ctx.author.id);
    const raw = (ctx.args[index] ?? '').toLowerCase();
    if (!raw)
        throw new UsageError('How much?', 'A number, or `all`, or `half`.');
    const bet = raw === 'all' ? current.wallet
        : raw === 'half' ? Math.floor(current.wallet / 2)
            : Number.parseInt(raw.replace(/[,_]/g, ''), 10);
    if (Number.isNaN(bet) || bet < 1)
        throw new UsageError('Give a positive amount.');
    if (bet > current.wallet)
        throw new UsageError(`You only have ${money(current.wallet)} on you.`);
    return { bet, before: current };
}
/** Same signature the economy file uses, so moved commands need no rewrite. */
export async function adjust(scopeId, userId, change) {
    await row(scopeId, userId);
    const [updated] = await db.update(schema.economyUsers).set({
        wallet: sql `least(greatest(${schema.economyUsers.wallet} + ${change.wallet ?? 0}, 0), ${MOST})`,
        bank: sql `least(greatest(${schema.economyUsers.bank} + ${change.bank ?? 0}, 0), ${MOST})`,
        totalEarned: sql `least(${schema.economyUsers.totalEarned} + ${change.earned ?? 0}, ${MOST})`,
        totalGambled: sql `least(${schema.economyUsers.totalGambled} + ${change.gambled ?? 0}, ${MOST})`,
        updatedAt: new Date(),
    }).where(and(eq(schema.economyUsers.guildId, scopeId), eq(schema.economyUsers.userId, userId)))
        .returning();
    return updated;
}
/** Shared cooldown helper for the foraging commands. */
async function gate(ctx, key, windowMs) {
    const bucket = await consume(`bounty:eco:${key}:${ctx.scopeId}:${ctx.author.id}`, 1, windowMs);
    if (bucket.limited) {
        throw new UsageError(`Not yet. Try again in **${humanDuration(bucket.retryAfterMs)}**.`);
    }
}
/* ------------------------------------------------------------- foraging */
function forage(name, emoji, tool, finds, base) {
    return defineCommand({
        name,
        module: 'Economy',
        description: `${emoji} Go ${name}ing for coins. Every 5 minutes`,
        execute: async (ctx) => {
            await gate(ctx, name, 5 * 60_000);
            const current = await row(ctx.scopeId, ctx.author.id);
            const hasTool = tool ? Boolean(current.items[ITEMS.find((i) => i.tool === tool).id]) : false;
            const found = finds[Math.floor(Math.random() * finds.length)];
            const amount = boosted(current, Math.floor((base + Math.random() * base) * (hasTool ? 2 : 1)));
            const after = await pay(ctx.scopeId, ctx.author.id, amount, amount);
            const quest = await noteQuest(ctx.scopeId, ctx.author.id, name, String(COIN));
            const toolItem = tool ? ITEMS.find((i) => i.tool === tool) : null;
            return ctx.ok(`${emoji} You found **${found}** and sold it for ${money(amount)}.` +
                `\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}` +
                (hasTool ? ' · Your tool doubled that' : toolItem ? ` · A ${toolItem.name.toLowerCase()} doubles this: \`${ctx.guildConfig.prefix}buy ${toolItem.id}\`` : '') +
                quest);
        },
    });
}
const fishCmd = forage('fish', lazyEmoji('fish'), 'fish', ['a carp', 'a boot', 'a salmon', 'a rusty can', 'a pike', 'something with too many eyes'], 120);
const huntCmd = forage('hunt', lazyEmoji('hunt'), 'hunt', ['a rabbit', 'a pheasant', 'a deer', 'nothing but footprints', 'a very angry goose'], 180);
const digCmd = forage('dig', lazyEmoji('shovel'), 'dig', ['an old coin', 'a bottle cap', 'a ring', 'a fossil', 'somebody\'s lost keys'], 100);
const begCmd = defineCommand({
    name: 'beg',
    module: 'Economy',
    dmSafe: true,
    description: 'Ask strangers for coins. Often they say no',
    execute: async (ctx) => {
        await gate(ctx, 'beg', 2 * 60_000);
        if (Math.random() < 0.35)
            return ctx.warn('Everyone walked past you.');
        const amount = 20 + Math.floor(Math.random() * 130);
        const after = await pay(ctx.scopeId, ctx.author.id, amount, amount);
        const quest = await noteQuest(ctx.scopeId, ctx.author.id, 'beg', String(COIN));
        return ctx.ok(`Someone took pity and gave you ${money(amount)}.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}${quest}`);
    },
});
/* ---------------------------------------------------------------- items */
const shopCmd = defineCommand({
    name: 'shop',
    aliases: ['store'],
    module: 'Economy',
    dmSafe: true,
    description: 'Everything you can buy',
    execute: async (ctx) => ctx.send({
        title: `Shop`,
        description: ITEMS.map((i) => `${i.emoji} **${i.name}** — ${money(i.price)}\n-# \`${i.id}\` · ${i.description}`).join('\n\n'),
        footer: `Buy with ${ctx.guildConfig.prefix}buy <item>`,
    }),
});
const buyCmd = defineCommand({
    name: 'buy',
    module: 'Economy',
    dmSafe: true,
    description: 'Buy something from the shop',
    usage: 'buy <item> [quantity]',
    examples: ['buy rod', 'buy ticket 5'],
    execute: async (ctx) => {
        const item = itemBy(ctx.args[0] ?? '');
        if (!item)
            throw new UsageError('No such item.', `See \`${ctx.guildConfig.prefix}shop\`.`);
        const quantity = Math.max(Number.parseInt(ctx.args[1] ?? '1', 10) || 1, 1);
        const cost = item.price * quantity;
        const current = await row(ctx.scopeId, ctx.author.id);
        if (cost > current.wallet) {
            throw new UsageError(`That costs ${money(cost)} and you have ${money(current.wallet)}.`);
        }
        const after = await pay(ctx.scopeId, ctx.author.id, -cost);
        await giveItem(ctx.scopeId, ctx.author.id, item.id, quantity);
        return ctx.ok(`Bought ${quantity}× ${item.emoji} **${item.name}** for ${money(cost)}.\n-# ${item.description} · Wallet: ${after.wallet.toLocaleString('en-GB')}`);
    },
});
const sellCmd = defineCommand({
    name: 'sell',
    module: 'Economy',
    dmSafe: true,
    description: 'Sell an item back for half its price',
    usage: 'sell <item> [quantity]',
    execute: async (ctx) => {
        const item = itemBy(ctx.args[0] ?? '');
        if (!item)
            throw new UsageError('No such item.');
        const quantity = Math.max(Number.parseInt(ctx.args[1] ?? '1', 10) || 1, 1);
        const current = await row(ctx.scopeId, ctx.author.id);
        if ((current.items[item.id] ?? 0) < quantity)
            throw new UsageError(`You do not have ${quantity} of those.`);
        const refund = Math.floor(item.price / 2) * quantity;
        await giveItem(ctx.scopeId, ctx.author.id, item.id, -quantity);
        await pay(ctx.scopeId, ctx.author.id, refund, refund);
        return ctx.ok(`Sold ${quantity}× ${item.emoji} **${item.name}** for ${money(refund)}.`);
    },
});
const inventoryCmd = defineCommand({
    name: 'inventory',
    aliases: ['items', 'backpack'],
    module: 'Economy',
    dmSafe: true,
    description: 'What you own',
    usage: 'inventory [user]',
    execute: async (ctx) => {
        const user = await ctx.resolveUser(0);
        const current = await row(ctx.scopeId, user.id);
        // Only what is in the shop: the column also keeps the person's job, pet and business, which are not items.
        const owned = Object.entries(current.items).filter(([id, n]) => ITEM_IDS.has(id) && Number(n) > 0);
        return ctx.send({
            title: `${user.username}'s inventory`,
            thumbnail: user.displayAvatarURL({ size: 128 }),
            description: owned.length
                ? owned.map(([id, n]) => {
                    const item = itemBy(id);
                    return `${item?.emoji ?? faIcon('crate')} **${item?.name ?? id}** ×${n}`;
                }).join('\n')
                : `Empty. Buy something with \`${ctx.guildConfig.prefix}shop\`.`,
        });
    },
});
const useCmd = defineCommand({
    name: 'use',
    module: 'Economy',
    dmSafe: true,
    description: 'Use an item you own',
    usage: 'use <item>',
    execute: async (ctx) => {
        const item = itemBy(ctx.args[0] ?? '');
        if (!item)
            throw new UsageError('No such item.');
        if (!item.usable)
            throw new UsageError(`A ${item.name.toLowerCase()} works on its own.`, item.description);
        const current = await row(ctx.scopeId, ctx.author.id);
        if (!(current.items[item.id] ?? 0))
            throw new UsageError(`You do not own a ${item.name}.`);
        await giveItem(ctx.scopeId, ctx.author.id, item.id, -1);
        if (item.id === 'coffee') {
            await db.update(schema.economyUsers).set({ lastWork: null })
                .where(and(eq(schema.economyUsers.guildId, ctx.scopeId), eq(schema.economyUsers.userId, ctx.author.id)));
            return ctx.ok(`${faIcon('coffee')} Work cooldown cleared.`);
        }
        if (item.id === 'crate') {
            const roll = Math.random();
            const prize = roll < 0.1 ? 0 : Math.floor(500 + Math.random() * 14_500);
            if (!prize)
                return ctx.warn(`${faIcon('crate')} The crate was empty. Bad luck.`);
            const after = await pay(ctx.scopeId, ctx.author.id, prize, prize);
            return ctx.ok(`${faIcon('crate')} The crate held ${money(prize)}.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}`);
        }
        return ctx.ok(`${item.emoji} Used.`);
    },
});
const giftCmd = defineCommand({
    name: 'gift',
    module: 'Economy',
    dmSafe: true,
    description: 'Give an item to someone',
    usage: 'gift <user> <item> [quantity]',
    execute: async (ctx) => {
        const member = await ctx.resolveMember(0);
        const item = itemBy(ctx.args[1] ?? '');
        if (!item)
            throw new UsageError('Name the item after the user.');
        const quantity = Math.max(Number.parseInt(ctx.args[2] ?? '1', 10) || 1, 1);
        const current = await row(ctx.scopeId, ctx.author.id);
        if ((current.items[item.id] ?? 0) < quantity)
            throw new UsageError('You do not have that many.');
        await giveItem(ctx.scopeId, ctx.author.id, item.id, -quantity);
        await giveItem(ctx.scopeId, member.id, item.id, quantity);
        return ctx.ok(`Gave ${member} ${quantity}× ${item.emoji} **${item.name}**.`);
    },
});
/* ------------------------------------------------------ more gambling */
/* ------------------------------------------------------------- overview */
const ecostatsCmd = defineCommand({
    name: 'ecostats',
    aliases: ['gamblestats'],
    module: 'Economy',
    dmSafe: true,
    description: 'Everything you have earned and gambled',
    usage: 'ecostats [user]',
    execute: async (ctx) => {
        const user = await ctx.resolveUser(0);
        const current = await row(ctx.scopeId, user.id);
        const net = current.totalEarned - current.totalGambled;
        return ctx.send({
            title: `${user.username}'s record`,
            thumbnail: user.displayAvatarURL({ size: 128 }),
            fields: [
                { name: 'Earned', value: money(current.totalEarned), inline: true },
                { name: 'Gambled', value: money(current.totalGambled), inline: true },
                { name: 'Net', value: `${net >= 0 ? '' : '−'}${money(Math.abs(net))}`, inline: true },
                { name: 'Held', value: money(current.wallet + current.bank), inline: true },
                { name: 'Streak', value: `**${current.streak}** days`, inline: true },
                { name: 'Items', value: String(Object.entries(current.items).reduce((sum, [id, count]) => sum + (ITEM_IDS.has(id) ? Number(count) || 0 : 0), 0)), inline: true },
                ...(bonusOf(current) > 1 ? [{ name: 'Prestige', value: `**${Number(current.items.prestige)}** · ${bonusNote(current).replace('Prestige bonus: ', '')} on earnings`, inline: true }] : []),
            ],
            footer: current.totalGambled > current.totalEarned
                ? 'You have gambled more than you have earned'
                : undefined,
        });
    },
});
const cooldownsCmd = defineCommand({
    name: 'cooldowns',
    aliases: ['cd', 'timers'],
    module: 'Economy',
    dmSafe: true,
    description: 'Everything you can do right now, and how long until the rest',
    execute: async (ctx) => {
        const current = await row(ctx.scopeId, ctx.author.id);
        const since = (last, window) => (last ? Math.max(window - (Date.now() - new Date(last).getTime()), 0) : 0);
        const timer = (key) => timerLeft(key, ctx.scopeId, ctx.author.id);
        const [fish, hunt, dig, beg, feed, forage, collect] = await Promise.all(['fish', 'hunt', 'dig', 'beg', 'petfeed', 'petforage', 'bizcollect'].map(timer));
        const prem = (await ctx.premium().catch(() => ({ any: false }))).any;
        const all = [
            ['daily', since(current.lastDaily, 86_400_000)],
            ...(prem ? [['weekly', since(Number(current.items.t_weekly ?? 0) || null, 7 * 86_400_000)], ['monthly', since(Number(current.items.t_monthly ?? 0) || null, 30 * 86_400_000)]] : []),
            ['work', since(current.lastWork, 3_600_000)],
            ['crime', since(Number(current.items.t_crime ?? 0) || null, 3_600_000)],
            ['rob', since(current.lastRob, 4 * 3_600_000)],
            ['fish', fish], ['hunt', hunt], ['dig', dig], ['beg', beg],
            ...(current.items.pet_name ? [['pet feed', feed], ['pet forage', forage]] : []),
            ...(current.items.biz_level ? [['business collect', collect]] : []),
        ];
        // hourly, crate, stash, raid and heist (../more.js), and a few lines on the stash, the shield and the world event.
        const extra = await extraTimers(ctx.scopeId, ctx.author.id).catch(() => ({ timers: [], lines: [] }));
        all.push(...extra.timers);
        const ready = all.filter(([, left]) => left === 0).map(([name]) => `\`${name}\``);
        const waiting = all.filter(([, left]) => left).sort((a, b) => a[1] - b[1]).map(([name, left]) => `**${name}** in ${humanDuration(left)}`);
        const quest = questState(current);
        return ctx.send({
            embeds: [ctx.embed({
                title: 'Cooldowns',
                description: [
                    ready.length ? `${faIcon('check2')} Ready now: ${ready.join(' ')}` : 'Nothing is ready right now.',
                    waiting.length ? `\n${waiting.join('\n')}` : '',
                    extra.lines.length ? `\n${extra.lines.join('\n')}` : '',
                    `\n-# Daily challenge: ${quest.quest.text.toLowerCase()} · ${quest.done ? 'done' : `${quest.n}/${quest.quest.need}`}`,
                ].filter(Boolean).join('\n'),
            })],
            // Claims the hourly, crate and stash at once; DMs as each timer finishes.
            components: [new ActionRowBuilder().addComponents(...timerButtons(ctx.author.id))],
        });
    },
});
/**
 * The casino, under one parent.
 *
 * Discord caps an application at 100 top-level slash commands. Ten separate
 * games ate a tenth of that budget for what is really one feature, and the
 * cap fails the whole registration rather than the last command in.
 */
export const gamble = defineCommand({
    name: 'gamble',
    aliases: ['casino', 'bet'],
    module: 'Economy',
    dmSafe: true,
    description: 'Games of chance. Every one states its odds',
    subcommands: Object.fromEntries(([
        {
            name: 'coinflip',
            aliases: ['cf', 'flip'],
            module: 'Economy',
            description: 'Double or nothing. Fair 50/50',
            usage: 'coinflip <amount> [heads|tails]',
            execute: async (ctx) => {
                const { bet } = await readBet(ctx);
                const called = (ctx.args[1] ?? 'heads').toLowerCase().startsWith('t') ? 'tails' : 'heads';
                const landed = Math.random() < 0.5 ? 'heads' : 'tails';
                const won = called === landed;
                const row = await adjust(ctx.scopeId, ctx.author.id, {
                    wallet: won ? bet : -bet, gambled: bet, earned: won ? bet : 0,
                });
                const quest = won ? await questWin(ctx.scopeId, ctx.author.id) : '';
                return ctx.send({
                    tone: won ? 'success' : 'danger',
                    description: `It landed **${landed}**.\n` +
                        (won ? `You won ${money(bet)}.` : `You lost ${money(bet)}.`) +
                        `\n-# Wallet: ${row.wallet.toLocaleString('en-GB')}` + quest,
                });
            },
        },
        {
            name: 'dice',
            aliases: ['roll'],
            module: 'Economy',
            description: 'Beat the house roll. Ties go to the house',
            usage: 'dice <amount>',
            execute: async (ctx) => {
                const { bet } = await readBet(ctx);
                const you = 1 + Math.floor(Math.random() * 6);
                const house = 1 + Math.floor(Math.random() * 6);
                const won = you > house;
                const row = await adjust(ctx.scopeId, ctx.author.id, {
                    wallet: won ? bet : -bet, gambled: bet, earned: won ? bet : 0,
                });
                const quest = won ? await questWin(ctx.scopeId, ctx.author.id) : '';
                return ctx.send({
                    tone: won ? 'success' : 'danger',
                    description: `You rolled **${you}**, the house rolled **${house}**.\n` +
                        (won ? `You won ${money(bet)}.` : `You lost ${money(bet)}.`) +
                        `\n-# Wallet: ${row.wallet.toLocaleString('en-GB')}` + quest,
                });
            },
        },
        {
            name: 'slots',
            aliases: ['slot'],
            module: 'Economy',
            description: 'Three reels. Two matching pays 2×, three pays 10×',
            usage: 'slots <amount>',
            execute: async (ctx) => {
                const { bet } = await readBet(ctx);
                const reel = ['cherry', 'lemon', 'bell', 'star2', 'gem', 'seven'].map((n) => faIcon(n));
                const spin = [0, 0, 0].map(() => reel[Math.floor(Math.random() * reel.length)]);
                const three = spin[0] === spin[1] && spin[1] === spin[2];
                const two = !three && (spin[0] === spin[1] || spin[1] === spin[2] || spin[0] === spin[2]);
                const multiplier = three ? 10 : two ? 2 : 0;
                const delta = multiplier ? bet * (multiplier - 1) : -bet;
                const row = await adjust(ctx.scopeId, ctx.author.id, {
                    wallet: delta, gambled: bet, earned: Math.max(delta, 0),
                });
                const quest = multiplier ? await questWin(ctx.scopeId, ctx.author.id) : '';
                return ctx.send({
                    tone: multiplier ? 'success' : 'danger',
                    description: `${spin.join(' ')}\n\n` +
                        (multiplier ? `**${multiplier}×** — you won ${money(bet * (multiplier - 1))}.` : `You lost ${money(bet)}.`) +
                        `\n-# Wallet: ${row.wallet.toLocaleString('en-GB')}` + quest,
                });
            },
        },
        // Card-picture blackjack and poker with buttons live in ../casino.js.
        blackjackCommand,
        pokerCommand,
        {
            name: 'roulette',
            module: 'Economy',
            description: 'Bet red, black or a number. Numbers pay 35×',
            usage: 'roulette <amount> <red|black|number>',
            execute: async (ctx) => {
                const { bet } = await readBet(ctx);
                const call = (ctx.args[1] ?? 'red').toLowerCase();
                const landed = Math.floor(Math.random() * 37);
                const colour = landed === 0 ? 'green' : landed % 2 === 0 ? 'black' : 'red';
                let multiplier = 0;
                if (call === colour)
                    multiplier = 2;
                else if (/^\d+$/.test(call) && Number(call) === landed)
                    multiplier = 36;
                const delta = multiplier ? bet * (multiplier - 1) : -bet;
                const row = await adjust(ctx.scopeId, ctx.author.id, {
                    wallet: delta, gambled: bet, earned: Math.max(delta, 0),
                });
                const quest = multiplier ? await questWin(ctx.scopeId, ctx.author.id) : '';
                return ctx.send({
                    tone: multiplier ? 'success' : 'danger',
                    description: `It landed on **${landed} ${colour}**.\n` +
                        (multiplier ? `You won ${money(bet * (multiplier - 1))}.` : `You lost ${money(bet)}.`) +
                        `\n-# Wallet: ${row.wallet.toLocaleString('en-GB')}` + quest,
                });
            },
        },
        {
            name: 'highlow',
            aliases: ['hl'],
            module: 'Economy',
            description: 'Guess whether the next number beats the last. Pays 2×',
            usage: 'highlow <amount> <high|low>',
            execute: async (ctx) => {
                const { bet } = await readBet(ctx);
                const call = (ctx.args[1] ?? 'high').toLowerCase().startsWith('l') ? 'low' : 'high';
                const shown = 1 + Math.floor(Math.random() * 100);
                const next = 1 + Math.floor(Math.random() * 100);
                const won = call === 'high' ? next > shown : next < shown;
                const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: won ? bet : -bet, gambled: bet, earned: won ? bet : 0 });
                const quest = won ? await questWin(ctx.scopeId, ctx.author.id) : '';
                return ctx.send({
                    tone: won ? 'success' : 'danger',
                    description: `The card was **${shown}**, the next was **${next}**.\n` +
                        (won ? `You won ${money(bet)}.` : `You lost ${money(bet)}.`) +
                        `\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}` + quest,
                });
            },
        },
        {
            name: 'scratch',
            aliases: ['scratchcard'],
            module: 'Economy',
            description: 'Scratchcard. Three matching symbols pays 8×',
            usage: 'scratch <amount>',
            execute: async (ctx) => {
                const { bet } = await readBet(ctx);
                const faces = ['clover', 'cash', 'gem', 'bell', 'lemon', 'cross2'].map((n) => faIcon(n));
                const card = [0, 0, 0].map(() => faces[Math.floor(Math.random() * faces.length)]);
                const three = card[0] === card[1] && card[1] === card[2] && card[0] !== faces[5];
                const delta = three ? bet * 7 : -bet;
                const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: delta, gambled: bet, earned: Math.max(delta, 0) });
                const quest = three ? await questWin(ctx.scopeId, ctx.author.id) : '';
                return ctx.send({
                    tone: three ? 'success' : 'danger',
                    description: `${card.join(' ')}\n\n` +
                        (three ? `Three of a kind — ${money(bet * 7)}.` : `Nothing. You lost ${money(bet)}.`) +
                        `\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}` + quest,
                });
            },
        },
        {
            name: 'crash',
            module: 'Economy',
            description: 'Pick a multiplier. If the rocket passes it you win',
            usage: 'crash <amount> <multiplier>',
            examples: ['crash 500 2'],
            execute: async (ctx) => {
                const { bet } = await readBet(ctx);
                const target = Number.parseFloat(ctx.args[1] ?? '2');
                if (Number.isNaN(target) || target < 1.1 || target > 20) {
                    throw new UsageError('Pick a multiplier between 1.1 and 20.');
                }
                // Long tail: most runs end early, occasionally one goes a long way.
                const crashAt = 1 / (1 - Math.random() * 0.96);
                const won = crashAt >= target;
                const delta = won ? Math.floor(bet * (target - 1)) : -bet;
                const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: delta, gambled: bet, earned: Math.max(delta, 0) });
                const quest = won ? await questWin(ctx.scopeId, ctx.author.id) : '';
                return ctx.send({
                    tone: won ? 'success' : 'danger',
                    description: `It crashed at **${crashAt.toFixed(2)}×**, you needed **${target.toFixed(2)}×**.\n` +
                        (won ? `You won ${money(delta)}.` : `You lost ${money(bet)}.`) +
                        `\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}` + quest,
                });
            },
        },
        {
            name: 'mines',
            module: 'Economy',
            description: 'Pick a safe tile out of five. One is a mine. Pays 1.2×',
            usage: 'mines <amount> <1-5>',
            execute: async (ctx) => {
                const { bet } = await readBet(ctx);
                const pick = Number.parseInt(ctx.args[1] ?? '1', 10);
                if (Number.isNaN(pick) || pick < 1 || pick > 5)
                    throw new UsageError('Pick a tile from 1 to 5.');
                const mine = 1 + Math.floor(Math.random() * 5);
                const won = pick !== mine;
                const delta = won ? Math.floor(bet * 0.2) : -bet;
                const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: delta, gambled: bet, earned: Math.max(delta, 0) });
                const board = [1, 2, 3, 4, 5]
                    .map((n) => faIcon(n === mine ? 'bomb' : n === pick ? 'check2' : 'tile')).join(' ');
                const quest = won ? await questWin(ctx.scopeId, ctx.author.id) : '';
                return ctx.send({
                    tone: won ? 'success' : 'danger',
                    description: `${board}\n\n` +
                        (won ? `Safe. You won ${money(delta)}.` : `You hit the mine and lost ${money(bet)}.`) +
                        `\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}` + quest,
                });
            },
        },
        {
            name: 'lottery',
            aliases: ['lotto'],
            module: 'Economy',
            description: 'One in fifty, pays 40× your ticket',
            execute: async (ctx) => {
                const current = await row(ctx.scopeId, ctx.author.id);
                if (!(current.items.ticket ?? 0)) {
                    throw new UsageError('You need a lottery ticket.', `Buy one with \`${ctx.guildConfig.prefix}buy ticket\`.`);
                }
                await giveItem(ctx.scopeId, ctx.author.id, 'ticket', -1);
                const item = itemBy('ticket');
                if (Math.random() < 0.02) {
                    const prize = item.price * 40;
                    const after = await pay(ctx.scopeId, ctx.author.id, prize, prize);
                    return ctx.ok(`${faIcon('ticket')} **Winner.** You take ${money(prize)}.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}`);
                }
                return ctx.warn(`${faIcon('ticket')} Not a winner. The ticket is gone.`);
            },
        },
        // limbo, plinko, keno, baccarat, wheel, race, videopoker, duel (../more.js).
        ...casinoExtras,
    ]).map((c) => [c.name, c])),
});
/**
 * Two parents, so the economy stays well under Discord's 100 top-level slash
 * cap. Grouping also reads better: "earn" and "items" describe what these do.
 */
export const earn = defineCommand({
    name: 'earn',
    aliases: ['work2', 'grind'],
    module: 'Economy',
    dmSafe: true,
    description: 'Ways to make coins: foraging, timed claims, your stash, raids and heists',
    subcommands: {
        fish: fishCmd, hunt: huntCmd, dig: digCmd, beg: begCmd,
        // hourly, crate, stash, raid, revenge, shield, wanted, heist, alerts (../more.js).
        ...earnExtras,
    },
});
export const items = defineCommand({
    name: 'items',
    aliases: ['shop2'],
    module: 'Economy',
    dmSafe: true,
    description: 'The shop, your inventory, and using what you own',
    subcommands: {
        shop: { ...shopCmd, name: 'shop' },
        buy: { ...buyCmd, name: 'buy' },
        sell: { ...sellCmd, name: 'sell' },
        inventory: { ...inventoryCmd, name: 'inventory' },
        use: { ...useCmd, name: 'use' },
        gift: { ...giftCmd, name: 'gift' },
    },
});
/** Collected for the `economy` parent, to stay under the slash cap. */
export const ecoGroup320 = [cooldownsCmd, ecostatsCmd];
/**
 * The short prefix forms. These commands sit under `earn`, `items` and `gamble` to stay inside
 * Discord's slash limit, and bounty's own replies say `,fish` and `,buy rod`, so those have to work.
 * addShortcuts never takes a name another command already owns.
 */
addShortcuts({
    fish: 'earn fish', hunt: 'earn hunt', dig: 'earn dig', beg: 'earn beg',
    shop: 'items shop', store: 'items shop', buy: 'items buy', sell: 'items sell',
    inventory: 'items inventory', inv: 'items inventory', backpack: 'items inventory', use: 'items use', gift: 'items gift',
    coinflip: 'gamble coinflip', cf: 'gamble coinflip', dice: 'gamble dice',
    slots: 'gamble slots', slot: 'gamble slots', blackjack: 'gamble blackjack', bj: 'gamble blackjack', poker: 'gamble poker',
    roulette: 'gamble roulette', highlow: 'gamble highlow', hl: 'gamble highlow', scratch: 'gamble scratch',
    crash: 'gamble crash', mines: 'gamble mines', lottery: 'gamble lottery', lotto: 'gamble lottery',
    timers: 'economy cooldowns',
});
//# sourceMappingURL=games.js.map
