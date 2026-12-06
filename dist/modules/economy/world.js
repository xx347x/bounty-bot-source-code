/**
 * The extra economy's shared plumbing (ported from the ecox add-on): the world event, the central bank,
 * cooldowns, the stash, shields, alerts and reminder DMs. Every row is kept per economy scope (a server,
 * or `dm-<user>`), like the wallet, so a raid only ever touches people in the same server economy.
 *
 * The world event is the same for everyone and needs no storage: it is picked from the 3-hour window
 * the clock is in, so every process agrees on it.
 */
import { sql } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { logger } from '../../core/logger.js';
import { cash, credit, debit } from './wallet.js';

export const CFG = {
    MIN_BET: 10, MAX_BET: 1_000_000, RAKE: 0.05,
    HOURLY_CD: 3600, HOURLY_PAY: [150, 350], HOURLY_STREAK_WINDOW: 3 * 3600, HOURLY_STREAK_STEP: 0.05, HOURLY_STREAK_MAX: 20,
    CRATE_CD: 30 * 60,
    CRATE_TIERS: [['Common', 60, 100, 300], ['Rare', 25, 400, 900], ['Epic', 10, 1_500, 3_000], ['Legendary', 4, 6_000, 12_000], ['Mythic', 1, 40_000, 60_000]],
    STASH_RATE_PER_MIN: 10, STASH_CAP_MINUTES: 6 * 60, STASH_MAX_LEVEL: 10, STASH_UPGRADE_BASE: 4_000,
    RAID_CD: 3600, RAID_CHANCE: 0.45, RAID_TAKE: [0.30, 0.60], RAID_MIN_STASH: 200, RAID_IMMUNITY: 30 * 60, RAID_FAIL_FINE: [0.10, 2_000],
    REVENGE_WINDOW: 3600, REVENGE_CHANCE: 0.85, REVENGE_MULT: 1.5,
    SHIELD_COST: 2_500, SHIELD_HOURS: 8, SHIELD_MAX_HOURS: 24,
    BOUNTY_MIN: 1_000,
    HEIST_CD: 2 * 3600, HEIST_ENTRY: 1_000, HEIST_LOBBY_SECONDS: 60, HEIST_CREW: [2, 8], HEIST_BASE_CHANCE: 0.25, HEIST_CHANCE_PER_MEMBER: 0.08,
    HEIST_MAX_CHANCE: 0.75, HEIST_LOOT_PER_MEMBER: [5_000, 10_000], HEIST_TREASURY_SHARE: 0.02, HEIST_TREASURY_CAP: 250_000, HEIST_CAUGHT_FINE: 1_500,
    EVENT_HOURS: 3,
};
/**
 * claim: claim multiplier · casino: bonus on casino profit · crime: added to raid and heist odds ·
 * crime_pay: heist loot multiplier · shield: shield price multiplier · cd: multiplier on these cooldowns
 */
export const EVENTS = [
    { id: 'calm', name: 'Quiet Streets', desc: 'Nothing unusual. Standard rates everywhere.', weight: 4 },
    { id: 'boom', name: 'Market Boom', desc: 'Hourly, crate and stash claims pay 50% more.', weight: 2, claim: 1.5 },
    { id: 'happy', name: 'Happy Hour', desc: 'Winnings in the new casino games pay 10% extra profit.', weight: 2, casino: 0.10 },
    { id: 'wave', name: 'Crime Wave', desc: 'Raids and heists succeed more often. Shields cost double.', weight: 2, crime: 0.15, shield: 2.0 },
    { id: 'lockdown', name: 'City Lockdown', desc: 'Raids and heists are much harder, but heist loot is doubled.', weight: 1, crime: -0.20, crime_pay: 2.0 },
    { id: 'rush', name: 'Gold Rush', desc: 'Hourly, crate, raid and heist cooldowns are 30% shorter.', weight: 1, cd: 0.7 },
];
export const randInt = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
export const pickWeighted = (list, weight) => {
    let roll = Math.random() * list.reduce((t, x) => t + weight(x), 0);
    for (const x of list) { roll -= weight(x); if (roll < 0) return x; }
    return list[list.length - 1];
};
export const rel = (date) => `<t:${Math.floor(new Date(date).getTime() / 1000)}:R>`;
const rows = async (query) => (await db.execute(query)).rows;
const one = async (query) => (await rows(query))[0] ?? null;

/* ------------------------------------------------------------------ the world event */
const WINDOW = CFG.EVENT_HOURS * 3_600_000;
export function event(at = Date.now()) {
    const slot = Math.floor(at / WINDOW);
    // A small integer hash of the window number, so the pick looks random but is the same everywhere.
    let h = (slot ^ 0x5bd1e995) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
    const total = EVENTS.reduce((t, e) => t + e.weight, 0);
    let roll = ((h ^ (h >>> 15)) >>> 0) % total;
    const found = EVENTS.find((e) => (roll -= e.weight) < 0) ?? EVENTS[0];
    return { ...found, until: new Date((slot + 1) * WINDOW) };
}

/* ------------------------------------------------------------------ the central bank */
/** Casino losses, fines, fees and upgrades go to the server's central bank; heists take from it. */
export async function bank(scope, delta) {
    const row = await one(sql `insert into eco_treasury (scope_id, amount) values (${scope}, greatest(${Math.floor(delta)}, 0))
        on conflict (scope_id) do update set amount = greatest(eco_treasury.amount + ${Math.floor(delta)}, 0) returning amount`);
    return Number(row?.amount ?? 0);
}
export async function treasury(scope) {
    return Number((await one(sql `select amount from eco_treasury where scope_id = ${scope}`))?.amount ?? 0);
}
/** A finished round in one of the new casino games: pays out (stake included), logs it, feeds the bank. */
export async function settle(scope, user, game, bet, payout) {
    payout = Math.max(0, Math.floor(payout));
    if (payout > bet) payout += Math.floor((payout - bet) * (event().casino ?? 0));
    if (payout > 0) await credit(scope, user, payout, { earned: Math.max(payout - bet, 0) });
    await db.execute(sql `insert into eco_gamelog (scope_id, user_id, game, bet, payout) values (${scope}, ${user}, ${game}, ${bet}, ${payout})`);
    if (bet > payout) await bank(scope, bet - payout);
    return payout;
}

/* ------------------------------------------------------------------ cooldowns */
/** Starts a cooldown if it is over: null when it started, else the time it ends. */
export async function tryCooldown(scope, user, key, seconds) {
    seconds *= event().cd ?? 1;
    const got = await one(sql `insert into eco_cooldowns (scope_id, user_id, key, ready_at) values (${scope}, ${user}, ${key}, now() + ${seconds} * interval '1 second')
        on conflict (scope_id, user_id, key) do update set ready_at = excluded.ready_at where eco_cooldowns.ready_at <= now() returning ready_at`);
    return got ? null : readyAt(scope, user, key);
}
export async function readyAt(scope, user, key) {
    const row = await one(sql `select ready_at from eco_cooldowns where scope_id = ${scope} and user_id = ${user} and key = ${key} and ready_at > now()`);
    return row ? new Date(row.ready_at) : null;
}
export async function clearCooldown(scope, user, key) {
    await db.execute(sql `delete from eco_cooldowns where scope_id = ${scope} and user_id = ${user} and key = ${key}`);
}

/* ------------------------------------------------------------------ the stash */
export const stashRate = (level) => CFG.STASH_RATE_PER_MIN * level;
export const stashCap = (level) => CFG.STASH_RATE_PER_MIN * level * CFG.STASH_CAP_MINUTES;
export async function stashRow(scope, user) {
    return one(sql `insert into eco_stash (scope_id, user_id) values (${scope}, ${user})
        on conflict (scope_id, user_id) do update set user_id = excluded.user_id returning *`);
}
export function stashPending(row) {
    const minutes = (Date.now() - new Date(row.last_collect).getTime()) / 60_000;
    const filled = Math.min(stashCap(row.level), Math.floor(stashRate(row.level) * minutes));
    return Math.max(0, filled - Number(row.stolen));
}
export const stashFullAt = (row) => new Date(new Date(row.last_collect).getTime() + CFG.STASH_CAP_MINUTES * 60_000);
export async function shieldUntil(scope, user) {
    const row = await one(sql `select until from eco_shields where scope_id = ${scope} and user_id = ${user} and until > now()`);
    return row ? new Date(row.until) : null;
}

/* ------------------------------------------------------------------ alerts and reminders */
let client = null;
export async function dm(user, body) {
    try {
        const pref = await one(sql `select dm from eco_prefs where user_id = ${user}`);
        if (pref && pref.dm === false) return;
        const u = client?.users.cache.get(user) ?? await client?.users.fetch(user).catch(() => null);
        await u?.send({ content: body, allowedMentions: { parse: [] } }).catch(() => undefined);
    }
    catch { /* closed DMs are normal */ }
}
/** Something happened to someone while they were away: kept for `alerts`, and DMed unless they turned that off. */
export async function alert(scope, user, body) {
    await db.execute(sql `insert into eco_alerts (scope_id, user_id, body) values (${scope}, ${user}, ${body})`).catch(() => undefined);
    await dm(user, body);
}
const REMINDER_TEXT = {
    hourly: 'Your hourly reward is ready: `/earn hourly`',
    crate: 'A new supply crate has landed: `/earn crate`',
    stash: 'Your stash is full and has stopped earning. Collect it before someone raids it: `/earn stash`',
};
export async function remind(scope, user, key, at) {
    await db.execute(sql `insert into eco_reminders (scope_id, user_id, key, at) values (${scope}, ${user}, ${key}, ${new Date(at).toISOString()})
        on conflict (scope_id, user_id, key) do update set at = excluded.at`);
}
let timer = null;
/** Sends due reminders every 30 seconds. Called once at start-up (index.js). */
export function startWorld(c) {
    client = c;
    if (timer) return;
    timer = setInterval(() => {
        void (async () => {
            const due = await rows(sql `delete from eco_reminders where at <= now() returning scope_id, user_id, key`);
            for (const r of due) await dm(r.user_id, REMINDER_TEXT[r.key] ?? 'A timer is ready.');
        })().catch((err) => logger.debug({ err }, 'economy reminders tick failed'));
    }, 30_000);
    timer.unref?.();
}
export { cash, credit, debit, rows, one };
