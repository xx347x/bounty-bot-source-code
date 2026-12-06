/**
 * Premium gifts (hesis, 2026-11-23): bounty Premium someone holds to give away.
 *
 *   ,premium gifts           your gift storage: how many you can give, where they came from
 *   ,premium gift @someone   give one (a month, or a year with "yearly"); it can be yourself
 *
 * Gifts land in storage three ways: buying one with a gift payment link (the Stripe webhook), winning a
 * Premium giveaway hosted by a bounty admin, or a bounty admin adding them (`,premium gifts add`). Giving
 * one makes a 30 or 365 day grant for the person it went to. There is deliberately no way to hand over
 * Premium you are using yourself: only gifts move between people.
 */
import { and, asc, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import * as premium from './premium.js';

export const GIFT_PLANS = {
    monthly: { label: '1 month', short: 'Month', days: 30 },
    yearly: { label: '1 year', short: 'Year', days: 365 },
};
/** The Stripe Payment Links for buying a gift (one-time, nothing renews). */
export const GIFT_LINKS = {
    monthly: 'https://buy.stripe.com/28E5kFdwG0PUg2W6cL8bS02',
    yearly: 'https://buy.stripe.com/eVq9AV78i7ei9EycB98bS03',
};
/** The same links by Stripe id, in case a checkout arrives without the gift metadata. */
export const GIFT_LINK_IDS = {
    plink_1UelTMRtT2H4eXSbusNkQn8w: 'monthly',
    plink_1UelTPRtT2H4eXSb4SYNWuGz: 'yearly',
};
/** The link with the buyer's Discord ID on it, so the webhook knows whose storage it goes to. */
export const giftLink = (plan, userId) => `${GIFT_LINKS[plan] ?? GIFT_LINKS.monthly}?client_reference_id=${encodeURIComponent(String(userId))}`;
export const planOf = (raw) => (/^(y|yr|year|yearly|annual|annually|12m)$/i.test(String(raw ?? '')) ? 'yearly' : /^(m|mo|month|monthly|1m)$/i.test(String(raw ?? '')) ? 'monthly' : null);

export class GiftError extends Error {
}

const g = () => schema.premiumGifts;
const id20 = (v) => /^\d{17,20}$/.test(String(v ?? ''));

/**
 * Put `count` gifts in someone's storage. A `ref` (a Stripe checkout, a giveaway win) makes it land once
 * however many times it is called; several gifts on one ref get ref:0, ref:1 and so on.
 */
export async function addGifts(ownerId, plan, count = 1, { source, by = null, ref = null, paymentIntent = null, note = null } = {}) {
    if (!id20(ownerId))
        throw new GiftError('That is not a Discord user ID.');
    if (!GIFT_PLANS[plan])
        throw new GiftError('A gift is a month or a year.');
    const n = Math.max(1, Math.min(50, Math.floor(Number(count) || 1)));
    const rows = Array.from({ length: n }, (_, i) => ({
        ownerId: String(ownerId), plan, source, givenBy: by ? String(by) : null,
        ref: ref ? (n === 1 ? ref : `${ref}:${i}`).slice(0, 120) : null,
        stripePaymentIntent: paymentIntent, note,
    }));
    return db.insert(g()).values(rows).onConflictDoNothing().returning();
}

/** Someone's storage: the gifts they can give (oldest first), and the last ones they gave. */
export async function giftStorage(ownerId) {
    const rows = await db.select().from(g()).where(eq(g().ownerId, String(ownerId))).orderBy(desc(g().createdAt)).limit(300);
    const ready = rows.filter((r) => r.status === 'ready').reverse();
    const given = rows.filter((r) => r.status === 'given').sort((a, b) => new Date(b.redeemedAt ?? 0) - new Date(a.redeemedAt ?? 0));
    return {
        ready, given,
        counts: { monthly: ready.filter((r) => r.plan === 'monthly').length, yearly: ready.filter((r) => r.plan === 'yearly').length },
    };
}

/** How many gifts someone can give, for the `,premium` card. 0 when the table is not there yet. */
export async function readyCount(ownerId) {
    const [row] = await db.select({ n: sql`count(*)::int` }).from(g())
        .where(and(eq(g().ownerId, String(ownerId)), eq(g().status, 'ready'))).catch(() => [{ n: 0 }]);
    return Number(row?.n ?? 0);
}

/**
 * Give one of `ownerId`'s gifts to `recipientId`: the oldest of that plan (or of any plan, months first).
 * The gift is claimed before the grant is made, so pressing twice can never give one gift twice.
 */
export async function giveGift(ownerId, recipientId, plan = null) {
    if (!id20(recipientId))
        throw new GiftError('That is not a Discord user.');
    for (let tries = 0; tries < 5; tries++) {
        const where = [eq(g().ownerId, String(ownerId)), eq(g().status, 'ready')];
        if (plan)
            where.push(eq(g().plan, plan));
        // Months go first when no plan is named, so a year is never spent by accident.
        const [next] = await db.select().from(g()).where(and(...where))
            .orderBy(sql`case when ${g().plan} = 'monthly' then 0 else 1 end`, asc(g().createdAt)).limit(1);
        if (!next) {
            throw new GiftError(plan
                ? `You have no ${GIFT_PLANS[plan].label} gifts to give.`
                : 'You have no Premium gifts to give.');
        }
        const [claimed] = await db.update(g()).set({ status: 'given', redeemedBy: String(recipientId), redeemedAt: new Date() })
            .where(and(eq(g().id, next.id), eq(g().status, 'ready'))).returning();
        if (!claimed)
            continue;
        try {
            const sub = await premium.grantUser(ownerId, recipientId, {
                slots: premium.PLANS[claimed.plan]?.slots ?? 1,
                days: GIFT_PLANS[claimed.plan].days,
                note: `gift #${claimed.id} from ${ownerId}`,
            });
            await db.update(g()).set({ subscriptionId: sub?.id ?? null }).where(eq(g().id, claimed.id)).catch(() => undefined);
            return { gift: claimed, sub };
        }
        catch (err) {
            // The grant failed: put the gift back so it is not lost.
            await db.update(g()).set({ status: 'ready', redeemedBy: null, redeemedAt: null }).where(eq(g().id, claimed.id)).catch(() => undefined);
            throw err;
        }
    }
    throw new GiftError('That gift was used at the same moment somewhere else. Try again.');
}

/** Admin: take up to `count` unused gifts back out of someone's storage, newest first. */
export async function takeGifts(ownerId, count = 1, plan = null) {
    const where = [eq(g().ownerId, String(ownerId)), eq(g().status, 'ready')];
    if (plan)
        where.push(eq(g().plan, plan));
    const pick = await db.select({ id: g().id }).from(g()).where(and(...where)).orderBy(desc(g().createdAt)).limit(Math.max(1, Math.min(50, count)));
    if (!pick.length)
        return [];
    return db.update(g()).set({ status: 'revoked', note: 'taken back by a rival admin' })
        .where(and(inArray(g().id, pick.map((r) => r.id)), eq(g().status, 'ready'))).returning();
}

/**
 * A refunded gift purchase: unused gifts from it are removed, and a gift already given ends the Premium
 * it gave. Returns how many gifts were affected.
 */
export async function refundGifts(paymentIntent) {
    if (!paymentIntent)
        return 0;
    const rows = await db.update(g()).set({ status: 'revoked', note: `refunded ${paymentIntent}` })
        .where(and(eq(g().stripePaymentIntent, String(paymentIntent)), inArray(g().status, ['ready', 'given']))).returning();
    for (const r of rows) {
        if (r.subscriptionId)
            await premium.revokeSubscription(r.subscriptionId).catch(() => undefined);
    }
    return rows.length;
}

/* ------------------------------------------------------ giveaway prizes */

/** Prizes that say Premium but mean another service's. */
const OTHER_PREMIUM = /\b(spotify|youtube|yt|nitro|netflix|crunchyroll|apple|xbox|playstation|psn|roblox|disney|hulu|twitch|chatgpt|gpt|tidal|deezer|duolingo|canva|tinder|linkedin|telegram)\b/i;
const clamp = (n) => Math.max(1, Math.min(12, n));
/**
 * What a giveaway prize is worth in gifts, or null when it is not bounty Premium.
 * "Premium" → 1 month · "3 months premium" → 3 × 1 month · "Premium (1 year)" → 1 × 1 year.
 */
export function prizeGifts(prize) {
    const p = String(prize ?? '');
    if (!/\bpremium\b/i.test(p) || OTHER_PREMIUM.test(p))
        return null;
    let m = p.match(/\b(\d{1,2})\s*(?:x\s*)?(?:years?|yrs?|y)\b/i);
    if (m)
        return { plan: 'yearly', count: clamp(Number(m[1])) };
    if (/\b(year|yearly|annual|annually)\b/i.test(p))
        return { plan: 'yearly', count: 1 };
    m = p.match(/\b(\d{1,2})\s*(?:x\s*)?(?:months?|mos?|m)\b/i);
    if (m)
        return { plan: 'monthly', count: clamp(Number(m[1])) };
    return { plan: 'monthly', count: 1 };
}

/**
 * A giveaway ended: when a bounty admin hosted it and the prize is bounty Premium, every winner gets the
 * prize as gifts in their storage. On a reroll, unused gifts from that giveaway leave anyone who is no
 * longer a winner. Returns [{ userId, added }] for the winners who got something new.
 */
export async function awardGiveaway(client, giveaway, winners, { rerolled = false } = {}) {
    const prize = prizeGifts(giveaway?.prize);
    if (!prize || !giveaway?.hostId || !(await premium.isAdminAsync(client, giveaway.hostId)))
        return [];
    const base = `giveaway:${giveaway.id}:`;
    if (rerolled) {
        const keep = winners.length ? notInArray(g().ownerId, winners.map(String)) : sql`true`;
        await db.update(g()).set({ status: 'revoked', note: 'giveaway rerolled' })
            .where(and(sql`${g().ref} like ${`${base}%`}`, eq(g().status, 'ready'), keep)).catch(() => undefined);
    }
    const out = [];
    for (const userId of winners) {
        const added = await addGifts(userId, prize.plan, prize.count, {
            source: 'giveaway', by: giveaway.hostId, ref: `${base}${userId}`, note: `won "${String(giveaway.prize).slice(0, 80)}"`,
        }).catch(() => []);
        if (added.length)
            out.push({ userId, added, plan: prize.plan });
    }
    return out;
}
