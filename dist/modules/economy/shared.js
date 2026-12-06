/**
 * Economy: the pieces every economy file shares.
 *
 * The `items` column holds two things: what a person owns (item id → how many) and a few facts about
 * them that have no column of their own (their job, pet, business, shares, prestige, and the keys
 * below). ITEM_IDS in commands/games.js says which keys are things you own; everything else here.
 *
 *   prestige   how many times they have prestiged (each is +10% on what they earn, up to +100%)
 *   t_crime    when they last tried a crime (ms), so crime no longer shares a timer with work
 *   biz_at     when they last collected from their business (ms)
 *   q          today's challenge: { d: day number, n: how far along, done: true once paid }
 *   anon       1 when they asked not to be named on the global leaderboard
 */
import { premiumOff } from '../../core/premium.js';
import { and, eq, sql } from 'drizzle-orm';
import { redis } from '../../core/cache.js';
import { humanDuration } from '../../core/branding.js';
import { lazyEmoji } from '../../core/emoji.js';
import { db, schema } from '../../db/index.js';

const COIN = lazyEmoji('coin');
const money = (n) => `${COIN} **${n.toLocaleString('en-GB')}**`;
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const mine = (scopeId, userId) => and(eq(schema.economyUsers.guildId, scopeId), eq(schema.economyUsers.userId, userId));

/** A wallet, a bank and the running totals are 32-bit columns; nothing is allowed past this. */
export const MOST = 2_000_000_000;

/** +10% on earnings for each prestige, up to +100%. */
export const bonusOf = (row) => 1 + 0.1 * Math.min(Math.max(Number(row?.items?.prestige ?? 0) || 0, 0), 10);
/** An amount with the person's prestige bonus on it. */
export const boosted = (row, amount) => Math.floor(amount * bonusOf(row));
/** "+20%" for the line under a payout, or nothing without a bonus. */
/** Premium (theirs, or the server's): a quarter more from daily, work and crime, on top of prestige. */
export const PREMIUM_BOOST = 1.25;
export async function premiumBoost(ctx) {
    const { hasExtra } = await import('../../core/extras.js');
    return (await hasExtra(ctx, 'eco.boost').catch(() => false)) ? PREMIUM_BOOST : 1;
}
export const premiumNote = (boost) => (boost > 1 ? `${premiumOff() ? 'Bonus' : 'Premium'}: +${Math.round((boost - 1) * 100)}%` : '');
export const bonusNote = (row) => (bonusOf(row) > 1 ? `Prestige bonus: +${Math.round((bonusOf(row) - 1) * 100)}%` : '');

/**
 * The daily challenge. One goal a day, the same for everyone, picked by the date. It counts by itself
 * as people play, and pays the moment it is finished: nothing to claim.
 */
export const QUESTS = [
    { id: 'work', text: 'Work 2 shifts', need: 2 },
    { id: 'fish', text: 'Go fishing 3 times', need: 3 },
    { id: 'win', text: 'Win 2 bets in the casino', need: 2 },
    { id: 'hunt', text: 'Go hunting 3 times', need: 3 },
    { id: 'bank', text: 'Put coins in the bank', need: 1 },
    { id: 'dig', text: 'Go digging 3 times', need: 3 },
    { id: 'beg', text: 'Get coins from begging twice', need: 2 },
];
export const QUEST_REWARD = 1_500;
export const today = () => Math.floor(Date.now() / 86_400_000);
export const questOfDay = (day = today()) => QUESTS[day % QUESTS.length];
/** How far along someone is today: { quest, n, done }. */
export function questState(row) {
    const quest = questOfDay();
    const q = row?.items?.q;
    const mine = q && typeof q === 'object' && q.d === today() ? q : null;
    return { quest, n: Math.min(Number(mine?.n ?? 0) || 0, quest.need), done: Boolean(mine?.done) };
}

/**
 * Tells the challenge that something happened ('work', 'fish', 'win'…). When that finishes today's
 * goal, the reward is paid and the line to add under the reply comes back; otherwise an empty string.
 * Never throws: a challenge that cannot be counted must not fail the command that triggered it.
 */
export async function noteQuest(scopeId, userId, event, coin = '') {
    try {
        const quest = questOfDay();
        if (quest.id !== event)
            return '';
        const where = and(eq(schema.economyUsers.guildId, scopeId), eq(schema.economyUsers.userId, userId));
        const [row] = await db.select().from(schema.economyUsers).where(where).limit(1);
        if (!row)
            return '';
        const state = questState(row);
        if (state.done)
            return '';
        const n = state.n + 1;
        const done = n >= quest.need;
        const reward = done ? boosted(row, QUEST_REWARD) : 0;
        // The reward is added in SQL, like every other payout, so two commands at once cannot lose or double it.
        await db.update(schema.economyUsers).set({
            items: { ...row.items, q: { d: today(), n, done } },
            ...(done ? {
                wallet: sql `least(${schema.economyUsers.wallet} + ${reward}, ${MOST})`,
                totalEarned: sql `least(${schema.economyUsers.totalEarned} + ${reward}, ${MOST})`,
            } : {}),
        }).where(where);
        return done
            ? `\n-# Daily challenge done (${quest.text.toLowerCase()}): +${coin ? `${coin} ` : ''}${reward.toLocaleString('en-GB')}`
            : `\n-# Daily challenge: ${n}/${quest.need}`;
    }
    catch {
        return '';
    }
}

/**
 * How long is left on one of the short timers (fish, hunt, dig, beg, pet, business…), in ms.
 * 0 when it is ready, null when that cannot be told (the timers live in Redis; without it they are
 * kept in memory, where they cannot be read back).
 */
export async function timerLeft(key, scopeId, userId) {
    try {
        const ms = await redis.pttl(`bounty:eco:${key}:${scopeId}:${userId}`);
        return typeof ms === 'number' && ms > 0 ? ms : 0;
    }
    catch {
        return null;
    }
}

/* ------------------------------------------------------------------ work */
export const WORK_COOLDOWN = 3_600_000;
/** Without a job. An hour of work pays about what an hour of fishing does. */
const ODD_JOBS = [
    'sorted packages at the depot', 'walked six dogs at once', 'fixed a stranger\'s printer',
    'did a shift at the corner shop', 'mowed lawns all afternoon', 'delivered takeaways in the rain',
    'moderated a Discord server', 'sold a fridge on Marketplace', 'tuned someone\'s bike',
];
const ODD_PAY = [600, 1_400];
/** A job pays more than odd jobs, each in its own way: steady, or a gamble. */
export const JOBS = {
    courier: { name: 'Courier', pay: [900, 1_500], lines: ['delivered a parcel across town', 'beat the rain to the last drop-off'] },
    chef: { name: 'Chef', pay: [1_000, 1_700], lines: ['plated forty covers without a slip', 'invented tonight\'s special'] },
    coder: { name: 'Developer', pay: [1_100, 1_900], lines: ['shipped a feature on a Friday and survived', 'closed a bug nobody could reproduce'] },
    streamer: { name: 'Streamer', pay: [200, 3_600], lines: ['went viral for four minutes', 'got raided by a bigger channel'] },
    medic: { name: 'Paramedic', pay: [1_300, 1_600], lines: ['made every call on time', 'talked someone through a bad night'] },
};
/** One shift, for `work` and for `job`: the person's job if they have one, an odd job if not. Once an hour. */
export async function workShift(ctx) {
    const where = mine(ctx.scopeId, ctx.author.id);
    let [row] = await db.select().from(schema.economyUsers).where(where).limit(1);
    if (!row)
        [row] = await db.insert(schema.economyUsers).values({ guildId: ctx.scopeId, userId: ctx.author.id })
            .onConflictDoUpdate({ target: [schema.economyUsers.guildId, schema.economyUsers.userId], set: { updatedAt: new Date() } }).returning();
    const left = row.lastWork ? WORK_COOLDOWN - (Date.now() - row.lastWork.getTime()) : 0;
    if (left > 0)
        return ctx.warn(`You are tired. Back in **${humanDuration(left)}**.`);
    const job = JOBS[String(row.items.job ?? '')];
    const [low, high] = job ? job.pay : ODD_PAY;
    const boost = await premiumBoost(ctx);
    const payout = Math.floor(boosted(row, low + Math.floor(Math.random() * (high - low + 1))) * boost);
    const [after] = await db.update(schema.economyUsers).set({
        wallet: sql `least(${schema.economyUsers.wallet} + ${payout}, ${MOST})`,
        totalEarned: sql `least(${schema.economyUsers.totalEarned} + ${payout}, ${MOST})`,
        lastWork: new Date(),
        updatedAt: new Date(),
    }).where(where).returning();
    const quest = await noteQuest(ctx.scopeId, ctx.author.id, 'work', String(COIN));
    return ctx.ok((job ? `As a **${job.name}** you ${pick(job.lines)} and earned ${money(payout)}.` : `You ${pick(ODD_JOBS)} and made ${money(payout)}.`) +
        `\n-# Wallet: ${after.wallet.toLocaleString('en-GB')}${bonusNote(row) ? ` · ${bonusNote(row)}` : ''}${premiumNote(boost) ? ` · ${premiumNote(boost)}` : ''}` +
        (job ? '' : ` · A job pays more: \`${ctx.guildConfig.prefix}job list\``) +
        quest);
}
