/**
 * Reviews of bounty from rival.cx (2026-11-23): one 1-to-5 rating per Discord account, the count and
 * the average. Nothing else is kept: no words, no names, no pictures.
 *
 * Since 19:17 the same day anyone can rate without logging in (hesis: "make it so anyone can use the review
 * thing, no log in with discord stuff"). Someone not logged in is a rater: a random id the website keeps in
 * a cookie in their browser, stored here as "w" + 19 hex characters, so it can never be mistaken for a
 * Discord ID. Without a login nothing proves who someone is, so new raters are held back instead: at most
 * NEW_PER_PLACE new ones a day from one internet address (the website sends a keyed hash of it, never the
 * address), and at most NEW_PER_HOUR new ones an hour in all. Changing a rating you already gave is always
 * allowed.
 *
 * They live in the bot's own database (table site_ratings, migration 0049). The website used to keep
 * them in its own database, and saves there kept failing on the live site; the bot's database is the
 * one every other bounty feature already relies on. The table is also made here on first use, so a bot
 * that updated without its migrations having run yet still works.
 */
import { sql } from 'drizzle-orm';
import { db } from '../../db/index.js';

const USER = /^\d{17,20}$/;
/** A rater without a Discord login: "w" and 19 hex characters (the column holds 20). */
const RATER = /^w[0-9a-f]{19}$/;
const PLACE = /^[0-9a-f]{16,64}$/;
const NEW_PER_PLACE = 3;
const NEW_PER_HOUR = 60;
const DAY = 86_400_000;
const newFrom = new Map(); // place → [times new raters came from it]
let newAll = [];           // times of every new rater in the last hour
const valid = (id) => USER.test(String(id)) || RATER.test(String(id));
let ready = null;
let summary = null;

function ensure() {
    ready ??= (async () => {
        await db.execute(sql `create table if not exists site_ratings (user_id varchar(20) primary key not null, stars smallint not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`);
        // Same as every other table of the bot's on Supabase: shut out of the project's public REST API.
        await db.execute(sql `alter table site_ratings enable row level security`).catch(() => undefined);
    })().catch((err) => { ready = null; throw err; });
    return ready;
}
const rowsOf = (out) => out?.rows ?? (Array.isArray(out) ? out : []);

/** { count, average, spread: [ones, twos, threes, fours, fives] }, remembered for 15 seconds. */
export async function ratingSummary() {
    if (summary && Date.now() - summary.at < 15_000)
        return summary.data;
    await ensure();
    const rows = rowsOf(await db.execute(sql `select stars::int as stars, count(*)::int as n from site_ratings group by stars`));
    const spread = [0, 0, 0, 0, 0];
    let total = 0;
    for (const row of rows) {
        const stars = Number(row.stars);
        const n = Number(row.n);
        if (stars >= 1 && stars <= 5 && n > 0) { spread[stars - 1] = n; total += stars * n; }
    }
    const count = spread.reduce((a, b) => a + b, 0);
    const data = { count, average: count ? Math.round((total / count) * 10) / 10 : null, spread };
    summary = { at: Date.now(), data };
    return data;
}

/** This account's own rating: { stars } or { stars: null }. */
export async function ownRating(userId) {
    if (!valid(userId))
        return { stars: null };
    await ensure();
    const row = rowsOf(await db.execute(sql `select stars::int as stars from site_ratings where user_id = ${String(userId)}`))[0];
    return { stars: row ? Number(row.stars) : null };
}

/** Save or change one account's rating, and give back the new count and average. */
export class RatingLimit extends Error {}

export async function saveRating(userId, stars, { place = null } = {}) {
    const n = Number(stars);
    if (!valid(userId) || !Number.isInteger(n) || n < 1 || n > 5)
        return null;
    await ensure();
    if (RATER.test(String(userId))) {
        // A rater who has rated before just changes it; a new one counts against the limits.
        const had = rowsOf(await db.execute(sql `select 1 from site_ratings where user_id = ${String(userId)}`)).length > 0;
        if (!had) {
            const now = Date.now();
            newAll = newAll.filter((t) => now - t < 3_600_000);
            if (newAll.length >= NEW_PER_HOUR)
                throw new RatingLimit('A lot of people are rating right now. Try again in a little while.');
            const key = PLACE.test(String(place ?? '')) ? String(place) : 'unknown';
            const times = (newFrom.get(key) ?? []).filter((t) => now - t < DAY);
            if (times.length >= NEW_PER_PLACE)
                throw new RatingLimit("rival has already been rated a few times from your connection today. You can still change the rating you gave.");
            times.push(now);
            newFrom.set(key, times);
            newAll.push(now);
            if (newFrom.size > 5000)
                for (const [k, v] of newFrom)
                    if (!v.some((t) => now - t < DAY))
                        newFrom.delete(k);
        }
    }
    await db.execute(sql `insert into site_ratings (user_id, stars) values (${String(userId)}, ${n}) on conflict (user_id) do update set stars = excluded.stars, updated_at = now()`);
    summary = null;
    return ratingSummary();
}
