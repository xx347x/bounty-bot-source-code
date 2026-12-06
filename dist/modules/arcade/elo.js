/**
 * Elo for the arcade's two-player games (hesis, 2026-11-28: "Make the chess have a like, Elo ... show the 2 users pfps
 * and names and Elo's next to there chess thing. And like, there Elo is how they play"): chess, checkers and
 * Connect Four. One rating per person per game across every server, in `arcade_ratings`, starting at 1200.
 *
 * After each finished game both sides move by K × (score − expected score), with expected score
 * 1 / (1 + 10^((their rating − yours) / 400)). K is 40 for someone's first 20 games, so a new rating finds its level
 * quickly, then 24. Games against bounty count, against a fixed rating for its level, so playing the bot is how most
 * people get a rating. A game that ends before both sides have moved does not count. Ratings never drop below 100.
 *
 * The title tags on the board and the leaderboard (GM, IM...) are bounty's own bands by rating, as chess.com shows
 * titles beside names; nobody is claiming a FIDE title.
 */
import { sql } from 'drizzle-orm';
import { logger } from '../../core/logger.js';
import { db } from '../../db/index.js';

export const RATED = new Set(['chess', 'checkers', 'connect4']);
export const START_RATING = 1200;
/** What bounty plays at, by level, for rating games against it. */
export const BOT_RATING = { easy: 700, normal: 1200, hard: 1700 };
const K_NEW = 40, K = 24, NEW_GAMES = 20, FLOOR = 100;

/** The title tag for a rating: bounty's own bands, shown the way chess.com shows titles. */
export const titleFor = (rating) => (rating >= 2500 ? 'GM' : rating >= 2400 ? 'IM' : rating >= 2300 ? 'FM' : rating >= 2200 ? 'CM' : rating >= 2000 ? 'NM' : null);
export const expected = (mine, theirs) => 1 / (1 + 10 ** ((theirs - mine) / 400));

/** Current ratings: Map user id → { rating, games }. People with no games yet get the starting rating. */
export async function ratingsOf(game, ids) {
    const out = new Map(ids.map((id) => [id, { rating: START_RATING, games: 0 }]));
    if (!RATED.has(game) || !ids.length)
        return out;
    try {
        const { rows } = await db.execute(sql `select user_id, rating, games from arcade_ratings where game = ${game} and user_id in ${ids}`);
        for (const r of rows)
            out.set(r.user_id, { rating: Number(r.rating), games: Number(r.games) });
    }
    catch (err) {
        logger.warn({ err: String(err?.message ?? err), game }, 'arcade: could not read ratings');
    }
    return out;
}

/**
 * Rates one finished game between `a` and `b` (`{ id, rating, games, bot }`), where `scoreA` is 1, 0.5 or 0.
 * Saves the people's new ratings and returns `[{ id, before, after, delta }, …]` for both sides (a bot's rating
 * does not change).
 */
export async function rateGame(game, a, b, scoreA) {
    const side = (me, them, score) => {
        if (me.bot)
            return { id: me.id, before: me.rating, after: me.rating, delta: 0, bot: true };
        const k = me.games < NEW_GAMES ? K_NEW : K;
        const after = Math.max(FLOOR, Math.round(me.rating + k * (score - expected(me.rating, them.rating))));
        return { id: me.id, before: me.rating, after, delta: after - me.rating, score };
    };
    const results = [side(a, b, scoreA), side(b, a, 1 - scoreA)];
    for (const r of results) {
        if (r.bot)
            continue;
        const col = r.score === 1 ? sql `wins` : r.score === 0 ? sql `losses` : sql `draws`;
        await db.execute(sql `insert into arcade_ratings (game, user_id, rating, peak, games, ${col}, updated_at)
            values (${game}, ${r.id}, ${r.after}, ${Math.max(r.after, START_RATING)}, 1, 1, now())
            on conflict (game, user_id) do update set rating = excluded.rating, peak = greatest(arcade_ratings.peak, excluded.rating),
                games = arcade_ratings.games + 1, ${col} = arcade_ratings.${col} + 1, updated_at = now()`)
            .catch((err) => logger.warn({ err: String(err?.message ?? err), game }, 'arcade: could not save a rating'));
    }
    return results;
}

/** The top of a game's Elo board and the reader's place in it (people who hid themselves are left out). */
export async function eloBoard(game, { limit = 10, me = null } = {}) {
    const { rows: top } = await db.execute(sql `select r.user_id, r.rating, r.games, r.wins, r.losses, r.draws, r.peak, p.name, p.avatar
        from arcade_ratings r left join player_profiles p on p.user_id = r.user_id
        where r.game = ${game} and coalesce(p.hidden, false) = false
        order by r.rating desc, r.games desc, r.updated_at asc limit ${limit}`);
    const { rows: count } = await db.execute(sql `select count(*)::int as n from arcade_ratings r
        left join player_profiles p on p.user_id = r.user_id where r.game = ${game} and coalesce(p.hidden, false) = false`);
    let mine = null;
    if (me) {
        const { rows } = await db.execute(sql `select r.rating, r.games, (select count(*)::int from arcade_ratings o
                left join player_profiles q on q.user_id = o.user_id
                where o.game = r.game and coalesce(q.hidden, false) = false and o.rating > r.rating) + 1 as rank
            from arcade_ratings r where r.game = ${game} and r.user_id = ${me}`);
        mine = rows[0] ?? null;
    }
    return { top, total: count[0]?.n ?? 0, mine };
}
