/**
 * Economy.
 *
 * Per-server currency. Balances are scoped to the guild, so a rich account in
 * one server is nobody in another.
 *
 * Two rules the whole module is built on:
 *  - Every payout and every loss goes through `adjust`, which writes the delta
 *    in SQL rather than reading then writing. Two commands run at once cannot
 *    produce money out of nothing.
 *  - The house edge on every game is stated in the command description. A
 *    gambling command that hides its odds is just a slot machine.
 */
import { PermissionFlagsBits } from 'discord.js';
import { and, desc, eq, sql } from 'drizzle-orm';
import { ecoGroup320 } from './games.js';
// `/economy world`: the world event, the central bank and the last day's numbers (../more.js).
import { worldCmd } from '../more.js';
import { ecoGroup871 } from './depth.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { humanDuration } from '../../../core/branding.js';
import { db, schema } from '../../../db/index.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../../../core/emoji.js';
import { economyBoard } from '../../stats/botwide.js';
import { MOST, bonusNote, boosted, noteQuest, premiumBoost, premiumNote, workShift } from '../shared.js';
import { premiumHint } from '../../../core/premiumgate.js';
const COIN = lazyEmoji('coin');
const DAILY = 86_400_000;
const CRIME_COOLDOWN = 3_600_000;
const ROB_COOLDOWN = 4 * 3_600_000;
const mine = (ctx, userId = ctx.author.id) => and(eq(schema.economyUsers.guildId, ctx.scopeId), eq(schema.economyUsers.userId, userId));
/** Adds or removes owned items (or sets a fact kept beside them) on someone's row. */
async function patchItems(ctx, userId, change) {
    const row = await account(ctx.scopeId, userId);
    const items = { ...row.items };
    for (const [key, value] of Object.entries(change)) {
        if (value === null || value === 0)
            delete items[key];
        else
            items[key] = value;
    }
    await db.update(schema.economyUsers).set({ items }).where(mine(ctx, userId));
}
const money = (n) => `${COIN} **${n.toLocaleString('en-GB')}**`;
async function account(guildId, userId) {
    const [existing] = await db.select().from(schema.economyUsers)
        .where(and(eq(schema.economyUsers.guildId, guildId), eq(schema.economyUsers.userId, userId)))
        .limit(1);
    if (existing)
        return existing;
    const [created] = await db.insert(schema.economyUsers)
        .values({ guildId, userId })
        .onConflictDoUpdate({
        target: [schema.economyUsers.guildId, schema.economyUsers.userId],
        set: { updatedAt: new Date() },
    })
        .returning();
    return created;
}
/** The only way money moves. Deltas in SQL, so concurrent commands cannot duplicate it. */
async function adjust(guildId, userId, change) {
    await account(guildId, userId);
    const [row] = await db.update(schema.economyUsers)
        .set({
        // Clamped at both ends: the columns are 32-bit, and a balance past them used to fail the command.
        wallet: sql `least(greatest(${schema.economyUsers.wallet} + ${change.wallet ?? 0}, 0), ${MOST})`,
        bank: sql `least(greatest(${schema.economyUsers.bank} + ${change.bank ?? 0}, 0), ${MOST})`,
        totalEarned: sql `least(${schema.economyUsers.totalEarned} + ${change.earned ?? 0}, ${MOST})`,
        totalGambled: sql `least(${schema.economyUsers.totalGambled} + ${change.gambled ?? 0}, ${MOST})`,
        updatedAt: new Date(),
    })
        .where(and(eq(schema.economyUsers.guildId, guildId), eq(schema.economyUsers.userId, userId)))
        .returning();
    return row;
}
/** Reads a bet, accepting `all` and `half`, and refuses what you cannot cover. */
async function readBet(ctx, index = 0) {
    const before = await account(ctx.scopeId, ctx.author.id);
    const raw = (ctx.args[index] ?? '').toLowerCase();
    if (!raw)
        throw new UsageError('How much?', 'A number, or `all`, or `half`.');
    const bet = raw === 'all' ? before.wallet
        : raw === 'half' ? Math.floor(before.wallet / 2)
            : Number.parseInt(raw.replace(/[,_]/g, ''), 10);
    if (Number.isNaN(bet) || bet < 1)
        throw new UsageError('Give a positive amount.');
    if (bet > before.wallet) {
        throw new UsageError(`You only have ${money(before.wallet)} on you.`, before.bank > 0 ? `There is ${money(before.bank)} in the bank — withdraw some first.` : undefined);
    }
    return { bet, before };
}
const cooldownLeft = (last, window) => {
    if (!last)
        return 0;
    const left = window - (Date.now() - last.getTime());
    return left > 0 ? left : 0;
};
const CRIMES = [
    'lifted a crate of energy drinks', 'ran a vending machine scam', 'sold fake concert tickets',
    'cloned a loyalty card', 'resold stolen headphones',
];
/* -------------------------------------------------------------- commands */
const balanceCmd = defineCommand({
    name: 'balance',
    aliases: ['bal', 'cash', 'wallet'],
    module: 'Economy',
    dmSafe: true,
    description: 'How much you are carrying',
    usage: 'balance [user]',
    execute: async (ctx) => {
        const user = await ctx.resolveUser(0);
        const row = await account(ctx.scopeId, user.id);
        const rank = await db.select({ n: sql `count(*)` }).from(schema.economyUsers)
            .where(and(eq(schema.economyUsers.guildId, ctx.scopeId), sql `${schema.economyUsers.wallet} + ${schema.economyUsers.bank} > ${row.wallet + row.bank}`));
        return ctx.send({
            title: `${user.username}'s balance`,
            thumbnail: user.displayAvatarURL({ size: 128 }),
            fields: [
                { name: 'Wallet', value: money(row.wallet), inline: true },
                { name: 'Bank', value: `${money(row.bank)}\n-# of ${row.bankLimit.toLocaleString('en-GB')}`, inline: true },
                { name: 'Total', value: money(row.wallet + row.bank), inline: true },
                { name: 'Rank', value: `**#${Number(rank[0]?.n ?? 0) + 1}** in the server`, inline: true },
                { name: 'Earned all time', value: money(row.totalEarned), inline: true },
                ...(row.streak ? [{ name: 'Daily streak', value: `**${row.streak}** days`, inline: true }] : []),
            ],
            footer: [bonusNote(row), row.bank >= row.bankLimit ? `Bank full: ${ctx.guildConfig.prefix}bank upgrade` : ''].filter(Boolean).join(' · ') || undefined,
        });
    },
});
const dailyCmd = defineCommand({
    name: 'daily',
    module: 'Economy',
    dmSafe: true,
    description: 'Collect your daily coins, with a streak bonus',
    execute: async (ctx) => {
        const row = await account(ctx.scopeId, ctx.author.id);
        const left = cooldownLeft(row.lastDaily, DAILY);
        if (left)
            return ctx.warn(`Already collected. Back in **${humanDuration(left)}**.`);
        // A streak survives a missed day by less than 48 hours.
        const continued = row.lastDaily && Date.now() - row.lastDaily.getTime() < DAILY * 2;
        const streak = continued ? row.streak + 1 : 1;
        const boost = await premiumBoost(ctx);
        const payout = Math.floor(boosted(row, 1_000 + Math.min(streak, 30) * 100) * boost);
        const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: payout, earned: payout });
        await db.update(schema.economyUsers).set({ lastDaily: new Date(), streak }).where(mine(ctx));
        return ctx.ok(`You collected ${money(payout)}.\n**${streak}** day streak, ` +
            `${streak < 30 ? `${money(boosted(row, 100))} more tomorrow` : 'and the streak bonus is at its highest'}.` +
            `\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}${bonusNote(row) ? ` · ${bonusNote(row)}` : ''}${premiumNote(boost) ? ` · ${premiumNote(boost)}` : ''}` +
            (boost > 1 ? '' : `\n${premiumHint('25% more coins, plus weekly and monthly payouts')}`));
    },
});
/** Premium payouts on a long timer. The time of the last one is kept beside the person's items. */
const payoutCmd = (name, aliases, windowMs, base, every) => defineCommand({
    name,
    aliases,
    module: 'Economy',
    dmSafe: true,
    premium: true,
    description: `Premium: collect ${base.toLocaleString('en-GB')} coins ${every}`,
    execute: async (ctx) => {
        const row = await account(ctx.scopeId, ctx.author.id);
        const key = `t_${name}`;
        const last = Number(row.items[key] ?? 0) || 0;
        const left = last ? windowMs - (Date.now() - last) : 0;
        if (left > 0)
            return ctx.warn(`Already collected. Back in **${humanDuration(left)}**.`);
        await patchItems(ctx, ctx.author.id, { [key]: Date.now() });
        const payout = boosted(row, base);
        const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: payout, earned: payout });
        return ctx.ok(`You collected your ${name} ${money(payout)}.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}${bonusNote(row) ? ` · ${bonusNote(row)}` : ''} · Next one in ${humanDuration(windowMs)}`);
    },
});
export const WEEKLY = 7 * 86_400_000;
export const MONTHLY = 30 * 86_400_000;
const weeklyCmd = payoutCmd('weekly', [], WEEKLY, 15_000, 'once a week');
const monthlyCmd = payoutCmd('monthly', [], MONTHLY, 75_000, 'every 30 days');
const workCmd = defineCommand({
    name: 'work',
    module: 'Economy',
    dmSafe: true,
    description: 'Work a shift for coins: your job if you have one. Once an hour',
    execute: async (ctx) => workShift(ctx),
});
const crimeCmd = defineCommand({
    name: 'crime',
    module: 'Economy',
    dmSafe: true,
    description: 'A bigger payout than work, with a 40% chance of a fine. Once an hour, on its own timer',
    execute: async (ctx) => {
        const row = await account(ctx.scopeId, ctx.author.id);
        // Its own timer (it used to share work's, so doing one locked the other for an hour).
        const last = Number(row.items.t_crime ?? 0) || 0;
        const left = last ? CRIME_COOLDOWN - (Date.now() - last) : 0;
        if (left > 0)
            return ctx.warn(`Lie low for **${humanDuration(left)}**.`);
        await patchItems(ctx, ctx.author.id, { t_crime: Date.now() });
        if (Math.random() < 0.4) {
            // A fine is a slice of what you carry, never the lot.
            const fine = Math.min(Math.floor(row.wallet * 0.15), 2_000);
            const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: -fine });
            return ctx.warn(fine ? `Caught. You paid ${money(fine)} in fines.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')} · Coins in the bank are never fined` : 'Caught, but you had nothing on you to fine.');
        }
        const boost = await premiumBoost(ctx);
        const amount = Math.floor(boosted(row, 900 + Math.floor(Math.random() * 1_900)) * boost);
        const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: amount, earned: amount });
        return ctx.ok(`You ${CRIMES[Math.floor(Math.random() * CRIMES.length)]} and cleared ${money(amount)}.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}${premiumNote(boost) ? ` · ${premiumNote(boost)}` : ''}`);
    },
});
const depositCmd = defineCommand({
    name: 'deposit',
    aliases: ['dep'],
    module: 'Economy',
    dmSafe: true,
    description: 'Move coins into the bank, where they cannot be robbed',
    usage: 'deposit <amount|all>',
    execute: async (ctx) => {
        const row = await account(ctx.scopeId, ctx.author.id);
        const space = row.bankLimit - row.bank;
        const raw = (ctx.args[0] ?? '').toLowerCase();
        if (raw === 'all' && space < 1)
            throw new UsageError(`Your bank is full at ${money(row.bankLimit)}.`, `Make it bigger with \`${ctx.guildConfig.prefix}bank upgrade\`.`);
        const amount = raw === 'all' ? Math.min(row.wallet, space) : raw === 'half' ? Math.min(Math.floor(row.wallet / 2), space) : Number.parseInt(raw.replace(/[,_]/g, ''), 10);
        if (Number.isNaN(amount) || amount < 1)
            throw new UsageError(raw === 'all' ? 'You have nothing on you to deposit.' : 'How much? A number, `all` or `half`.');
        if (amount > row.wallet)
            throw new UsageError(`You only have ${money(row.wallet)} on you.`);
        if (space < 1)
            throw new UsageError(`Your bank is full at ${money(row.bankLimit)}.`, `Make it bigger with \`${ctx.guildConfig.prefix}bank upgrade\`.`);
        if (amount > space)
            throw new UsageError(`Your bank only has room for ${money(space)} more.`, `\`${ctx.guildConfig.prefix}deposit all\` puts in what fits, and \`${ctx.guildConfig.prefix}bank upgrade\` makes it bigger.`);
        const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: -amount, bank: amount });
        const quest = await noteQuest(ctx.scopeId, ctx.author.id, 'bank', String(COIN));
        return ctx.ok(`Deposited ${money(amount)}.\n-# Bank: ${after.bank.toLocaleString('en-GB')} of ${after.bankLimit.toLocaleString('en-GB')} · Wallet: ${after.wallet.toLocaleString('en-GB')}${quest}`);
    },
});
const withdrawCmd = defineCommand({
    name: 'withdraw',
    aliases: ['with'],
    module: 'Economy',
    dmSafe: true,
    description: 'Take coins out of the bank',
    usage: 'withdraw <amount|all>',
    execute: async (ctx) => {
        const row = await account(ctx.scopeId, ctx.author.id);
        const raw = (ctx.args[0] ?? '').toLowerCase();
        const amount = raw === 'all' ? row.bank : raw === 'half' ? Math.floor(row.bank / 2) : Number.parseInt(raw.replace(/[,_]/g, ''), 10);
        if (Number.isNaN(amount) || amount < 1)
            throw new UsageError(raw === 'all' ? 'Your bank is empty.' : 'How much? A number, `all` or `half`.');
        if (amount > row.bank)
            throw new UsageError(`Your bank only holds ${money(row.bank)}.`);
        const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: amount, bank: -amount });
        return ctx.ok(`Withdrew ${money(amount)}.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')} · Bank: ${after.bank.toLocaleString('en-GB')}`);
    },
});
const giveCmd = defineCommand({
    name: 'give',
    aliases: ['pay', 'transfer'],
    module: 'Economy',
    dmSafe: true,
    description: 'Hand coins to someone else',
    usage: 'give <user> <amount>',
    execute: async (ctx) => {
        const member = await ctx.resolveMember(0);
        if (member.id === ctx.author.id)
            throw new UsageError('You cannot pay yourself.');
        if (member.user.bot)
            throw new UsageError('Bots have no use for coins.');
        const row = await account(ctx.scopeId, ctx.author.id);
        const raw = (ctx.args[1] ?? '').toLowerCase();
        const amount = raw === 'all' ? row.wallet : raw === 'half' ? Math.floor(row.wallet / 2) : Number.parseInt(raw.replace(/[,_]/g, ''), 10);
        if (Number.isNaN(amount) || amount < 1)
            throw new UsageError('How much? A number, `all` or `half`.');
        if (amount > row.wallet)
            throw new UsageError(`You only have ${money(row.wallet)} on you.`, row.bank > 0 ? `There is ${money(row.bank)} in your bank. Withdraw some first.` : undefined);
        const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: -amount });
        await adjust(ctx.scopeId, member.id, { wallet: amount });
        return ctx.ok(`You gave ${member} ${money(amount)}.\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}`);
    },
});
const robCmd = defineCommand({
    name: 'rob',
    aliases: ['steal'],
    module: 'Economy',
    dmSafe: true,
    description: 'Take from someone\'s wallet. 45% to work (70% with a lockpick), a padlock stops it, and you pay a little if you fail',
    usage: 'rob <user>',
    execute: async (ctx) => {
        const member = await ctx.resolveMember(0);
        if (member.id === ctx.author.id)
            throw new UsageError('Rob yourself? Just check your wallet.');
        if (member.user.bot)
            throw new UsageError('Bots carry no coins.');
        const me = await account(ctx.scopeId, ctx.author.id);
        const left = cooldownLeft(me.lastRob, ROB_COOLDOWN);
        if (left)
            return ctx.warn(`Too hot right now. Back in **${humanDuration(left)}**.`);
        const target = await account(ctx.scopeId, member.id);
        if (target.wallet < 500)
            throw new UsageError(`${member} has nothing worth taking.`, 'Their wallet is under 500. Coins in a bank cannot be robbed.');
        if (me.wallet < 100)
            throw new UsageError('You need at least 100 coins on you to risk a robbery.');
        await db.update(schema.economyUsers).set({ lastRob: new Date() }).where(mine(ctx));
        // A padlock is used up stopping one robbery. The robber loses their turn, nothing else.
        if (Number(target.items.padlock ?? 0) > 0) {
            await patchItems(ctx, member.id, { padlock: Number(target.items.padlock) - 1 });
            return ctx.warn(`${faIcon('lock')} ${member}'s padlock held. You got nothing, and it cost them the padlock.`);
        }
        // A lockpick is used up on the attempt, and turns 45% into 70%.
        const picked = Number(me.items.lockpick ?? 0) > 0;
        if (picked)
            await patchItems(ctx, ctx.author.id, { lockpick: Number(me.items.lockpick) - 1 });
        if (Math.random() >= (picked ? 0.7 : 0.45)) {
            const fine = Math.min(Math.floor(me.wallet * 0.1), 2_500);
            const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: -fine });
            return ctx.warn(`${member} caught you. You dropped ${money(fine)} running away.${picked ? ' The lockpick snapped.' : ''}\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}`);
        }
        const taken = Math.min(Math.floor(target.wallet * (0.15 + Math.random() * 0.25)), 50_000);
        await adjust(ctx.scopeId, member.id, { wallet: -taken });
        const after = await adjust(ctx.scopeId, ctx.author.id, { wallet: taken });
        return ctx.ok(`You took ${money(taken)} from ${member}.${picked ? ' The lockpick did its job.' : ''}\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}`);
    },
});
/* ------------------------------------------------------------------ bank */
/** The bank doubles each time; the price is 40% of the size it has now. */
const bankUpgrade = (limit) => (limit * 2 <= MOST ? { limit: limit * 2, cost: Math.floor(limit * 0.4) } : null);
const bankCmd = defineCommand({
    name: 'bank',
    module: 'Economy',
    dmSafe: true,
    description: 'Your bank, and how much the next size up costs',
    execute: async (ctx) => {
        const row = await account(ctx.scopeId, ctx.author.id);
        const next = bankUpgrade(row.bankLimit);
        return ctx.send({
            title: 'Your bank',
            fields: [
                { name: 'Inside', value: money(row.bank), inline: true },
                { name: 'Holds up to', value: money(row.bankLimit), inline: true },
                { name: 'Room left', value: money(Math.max(row.bankLimit - row.bank, 0)), inline: true },
            ],
            description: next
                ? `Coins in the bank cannot be robbed or fined.\nNext size: ${money(next.limit)} for ${money(next.cost)} with \`${ctx.guildConfig.prefix}bank upgrade\`.`
                : 'Coins in the bank cannot be robbed or fined. Your bank is as big as it gets.',
        });
    },
    subcommands: {
        upgrade: {
            name: 'upgrade', aliases: ['expand', 'bigger'], module: 'Economy', dmSafe: true,
            description: 'Double how much your bank holds',
            execute: async (ctx) => {
                const row = await account(ctx.scopeId, ctx.author.id);
                const next = bankUpgrade(row.bankLimit);
                if (!next)
                    throw new UsageError('Your bank is as big as it gets.');
                if (row.wallet < next.cost)
                    throw new UsageError(`The next size costs ${money(next.cost)} and you have ${money(row.wallet)} on you.`, row.bank >= next.cost - row.wallet ? 'Withdraw the rest first.' : undefined);
                // Paid and resized in one statement, and only if the wallet still covers it.
                const [after] = await db.update(schema.economyUsers).set({
                    wallet: sql `${schema.economyUsers.wallet} - ${next.cost}`,
                    bankLimit: next.limit,
                    updatedAt: new Date(),
                }).where(and(mine(ctx), sql `${schema.economyUsers.wallet} >= ${next.cost}`, eq(schema.economyUsers.bankLimit, row.bankLimit))).returning();
                if (!after)
                    throw new UsageError('Your balance changed while that was going through. Try again.');
                return ctx.ok(`Your bank now holds up to ${money(next.limit)}.\n-# Paid ${next.cost.toLocaleString('en-GB')} · Wallet: ${after.wallet.toLocaleString('en-GB')}`);
            },
        },
    },
});
/* ------------------------------------------------------------- gambling */
/* ----------------------------------------------------------- leaderboard */
const richCmd = defineCommand({
    name: 'rich',
    aliases: ['baltop', 'richest', 'moneytop'],
    module: 'Economy',
    description: 'Who has the most in this server',
    execute: async (ctx) => {
        const rows = await db.select().from(schema.economyUsers)
            .where(eq(schema.economyUsers.guildId, ctx.guild.id))
            .orderBy(desc(sql `${schema.economyUsers.wallet} + ${schema.economyUsers.bank}`))
            .limit(10);
        if (!rows.length)
            return ctx.warn('Nobody has any coins yet. Start with `daily`.');
        const medals = [faIcon('rank1'), faIcon('rank2'), faIcon('rank3')];
        const me = await account(ctx.guild.id, ctx.author.id);
        const [ahead] = await db.select({ n: sql `count(*)` }).from(schema.economyUsers)
            .where(and(eq(schema.economyUsers.guildId, ctx.guild.id), sql `${schema.economyUsers.wallet} + ${schema.economyUsers.bank} > ${me.wallet + me.bank}`));
        return ctx.send({
            title: `Richest in ${ctx.guild.name}`,
            description: rows.map((r, i) => `${i < 3 ? medals[i] : `\`${i + 1}.\``} <@${r.userId}> — ${money(r.wallet + r.bank)}`).join('\n'),
            footer: `You are #${Number(ahead?.n ?? 0) + 1} here with ${(me.wallet + me.bank).toLocaleString('en-GB')}. Across every server: ${ctx.guildConfig.prefix}economy global`,
        });
    },
});
/**
 * The leaderboard across every server, with the economy's totals. A person's coins in each server are
 * added up. Names are shown by username only, and anyone can take theirs off with `global hide`.
 */
const globalCmd = defineCommand({
    name: 'global',
    aliases: ['globalrich', 'gtop', 'world', 'worldwide'],
    module: 'Economy',
    description: 'The richest people across every server, and the whole economy in numbers',
    execute: async (ctx) => {
        const board = await economyBoard(ctx.author.id);
        if (!board?.top?.length)
            return ctx.warn('Nobody has any coins yet. Start with `daily`.');
        const medals = [faIcon('rank1'), faIcon('rank2'), faIcon('rank3')];
        const names = await Promise.all(board.top.map((r) => r.hidden
            ? 'A hidden player'
            : ctx.client.users.fetch(r.userId).then((u) => `**${u.username.replace(/([_*~`|\\])/g, '\\$1')}**`).catch(() => 'Someone who left Discord')));
        const t = board.totals;
        const num = (v) => Number(v ?? 0).toLocaleString('en-GB');
        return ctx.send({
            title: `${faIcon('trophy')} Richest across every server`,
            description: board.top.map((r, i) => `${i < 3 ? medals[i] : `\`${i + 1}.\``} ${names[i]} — ${money(r.total)}${r.servers > 1 ? ` · ${r.servers} servers` : ''}`).join('\n'),
            fields: [
                ...(board.me ? [{ name: 'You', value: `**#${num(board.me.rank)}** of ${num(t.players)}\n${money(board.me.total)}${board.me.hidden ? '\n-# Your name is hidden' : ''}`, inline: true }] : []),
                { name: 'Coins out there', value: `${money(t.coins)}\n-# ${num(t.wallets)} in wallets, ${num(t.banks)} in banks`, inline: true },
                { name: 'All time', value: `${money(t.earned)} earned\n${money(t.gambled)} bet`, inline: true },
                { name: 'Players', value: `**${num(t.players)}** in **${num(t.servers)}** servers`, inline: true },
                { name: 'Records', value: `Largest balance ${money(t.richest)}\nLongest daily streak **${num(t.streak)}** days${t.prestige ? `\nHighest prestige **${num(t.prestige)}**` : ''}`, inline: true },
            ],
            footer: `Adds up what each person holds in every server. ${ctx.guildConfig.prefix}economy global hide takes your name off it.`,
        });
    },
    subcommands: Object.fromEntries([['hide', true], ['show', false]].map(([name, hide]) => [name, {
            name, module: 'Economy', dmSafe: true,
            description: hide ? 'Take your name off the global leaderboard (your place stays, as a hidden player)' : 'Put your name back on the global leaderboard',
            execute: async (ctx) => {
                await account(ctx.scopeId, ctx.author.id);
                await db.update(schema.economyUsers)
                    .set({ items: hide ? sql `${schema.economyUsers.items} || '{"anon":1}'::jsonb` : sql `${schema.economyUsers.items} - 'anon'` })
                    .where(eq(schema.economyUsers.userId, ctx.author.id));
                return ctx.ok(hide ? 'Your name is off the global leaderboard. Your place shows as a hidden player.' : 'Your name is back on the global leaderboard.');
            },
        }])),
});
export const economy = defineCommand({
    name: 'economy',
    aliases: ['eco'],
    module: 'Economy',
    description: 'Coins for your server: earn, bank, rob and spend',
    // No permission on the parent: a parent's requirements bind every subcommand, and daily, work,
    // balance and the rest live under here. Only the three that change other people's coins need it.
    subcommands: {
        add: {
            name: 'add', aliases: ['give'], module: 'Economy',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            description: 'Add coins to someone',
            usage: 'economy add <user> <amount>',
            execute: async (ctx) => {
                const member = await ctx.resolveMember(0);
                const amount = Number.parseInt(ctx.args[1] ?? '', 10);
                if (Number.isNaN(amount))
                    throw new UsageError('How much?');
                await adjust(ctx.scopeId, member.id, { wallet: amount, earned: Math.max(amount, 0) });
                return ctx.ok(`Gave ${member} ${money(amount)}.`);
            },
        },
        remove: {
            name: 'remove', aliases: ['take'], module: 'Economy',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            description: 'Take coins from someone',
            usage: 'economy remove <user> <amount>',
            execute: async (ctx) => {
                const member = await ctx.resolveMember(0);
                const amount = Number.parseInt(ctx.args[1] ?? '', 10);
                if (Number.isNaN(amount))
                    throw new UsageError('How much?');
                await adjust(ctx.scopeId, member.id, { wallet: -amount });
                return ctx.ok(`Took ${money(amount)} from ${member}.`);
            },
        },
        reset: {
            name: 'reset', module: 'Economy',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            description: 'Wipe one balance, or the whole server',
            usage: 'economy reset [user]',
            execute: async (ctx) => {
                if (ctx.args[0]) {
                    const member = await ctx.resolveMember(0);
                    await db.delete(schema.economyUsers).where(and(eq(schema.economyUsers.guildId, ctx.scopeId), eq(schema.economyUsers.userId, member.id)));
                    return ctx.ok(`${member} is back to zero.`);
                }
                await db.delete(schema.economyUsers)
                    .where(eq(schema.economyUsers.guildId, ctx.scopeId));
                return ctx.ok('Every balance in the server was reset.');
            },
        },
    },
});
/** Collected for the `economy` parent, to stay under the slash cap. */
export const ecoGroup938 = [balanceCmd, dailyCmd, weeklyCmd, monthlyCmd, workCmd, crimeCmd, depositCmd, withdrawCmd, bankCmd, giveCmd, robCmd, richCmd, globalCmd];
/**
 * The economy verbs are attached after definition because their bundles are
 * declared further down this module. Grouping them keeps the application
 * under Discord's 100 top-level slash-command cap; the short prefix forms
 * (`,daily`, `,balance`) still work through the registry's shortcut table.
 */
Object.assign(economy.subcommands, Object.fromEntries([...ecoGroup938, ...ecoGroup320, ...ecoGroup871, worldCmd].map((c) => [c.name, c])));
//# sourceMappingURL=economy.js.map