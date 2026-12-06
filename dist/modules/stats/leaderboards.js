/**
 * Every bounty-wide leaderboard in one answer, for rival.cx/leaderboards (hesis, 2026-11-28: "On the website add a
 * leaderboard page for all leaderboards in games and fun stuff. With the games stats bellow like games played ect.
 * And most wins ect."). Served at /api/public/leaderboards (modules/dashboard/server.js), kept a minute.
 *
 * Unlike bounty's other public numbers this names people: the display name and avatar of whoever is on a board,
 * the same as the leaderboard pictures in Discord show to anyone. Anyone can take themselves off every board with
 * `/games privacy` (player_profiles.hidden), and nothing else about them is given: no IDs, no servers.
 *
 *   meters   bitches, aura, iq, dih: top 10 best rolls, how many people have rolled, rolls in all
 *   elo      chess, checkers, connect4: top 10 ratings with games and wins, how many are rated
 *   games    games played in all and per game, players, most wins, most games, best win rate (10+ games)
 */
import { sql } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { fillProfiles } from '../../core/profiles.js';
import { logger } from '../../core/logger.js';

const METERS = ['bitches', 'aura', 'iq', 'dih'];
const GAMES = ['chess', 'checkers', 'connect4'];
const ALL_GAMES = ['chess', 'checkers', 'connect4', 'words', 'holdem', 'eights', 'hearts'];
const visible = sql `coalesce(p.hidden, false) = false`;
/** What the website gets for a person: no id. */
const person = (r) => ({ name: r.name || 'someone', avatar: r.avatar || null });

let cache = null;

export async function leaderboards(client) {
    if (cache && Date.now() - cache.at < 60_000)
        return cache.data;
    const out = { at: Date.now(), meters: {}, elo: {}, games: null };
    try {
        for (const meter of METERS) {
            const { rows: top } = await db.execute(sql `select m.user_id, m.best, p.name, p.avatar from meter_records m
                left join player_profiles p on p.user_id = m.user_id
                where m.meter = ${meter} and m.best > 0 and ${visible} order by m.best desc, m.best_at asc limit 10`);
            const { rows: sum } = await db.execute(sql `select count(*)::int as people, coalesce(sum(rolls), 0)::bigint as rolls from meter_records where meter = ${meter}`);
            await fillProfiles(client, top, 6);
            out.meters[meter] = {
                top: top.map((r) => ({ ...person(r), value: Number(r.best) })),
                people: sum[0]?.people ?? 0, rolls: Number(sum[0]?.rolls ?? 0),
            };
        }
        for (const game of GAMES) {
            const { rows: top } = await db.execute(sql `select r.user_id, r.rating, r.peak, r.games, r.wins, r.losses, r.draws, p.name, p.avatar
                from arcade_ratings r left join player_profiles p on p.user_id = r.user_id
                where r.game = ${game} and ${visible} order by r.rating desc, r.games desc limit 10`);
            const { rows: sum } = await db.execute(sql `select count(*)::int as rated from arcade_ratings where game = ${game}`);
            await fillProfiles(client, top, 6);
            out.elo[game] = {
                top: top.map((r) => ({ ...person(r), rating: Number(r.rating), peak: Number(r.peak), games: Number(r.games), wins: Number(r.wins), losses: Number(r.losses), draws: Number(r.draws) })),
                rated: sum[0]?.rated ?? 0,
            };
        }
        // Games: every result recorded, in every server. One game against bounty is one result; between two people, two.
        const { rows: perGame } = await db.execute(sql `select game, coalesce(sum(wins + losses + draws), 0)::int as played, count(distinct user_id)::int as players
            from arcade_stats group by game`);
        const { rows: totals } = await db.execute(sql `select coalesce(sum(wins + losses + draws), 0)::int as played, coalesce(sum(wins), 0)::int as wins,
            count(distinct user_id)::int as players from arcade_stats`);
        const ranked = async (order, extra = sql ``) => {
            const { rows } = await db.execute(sql `select s.user_id, sum(s.wins)::int as wins, sum(s.losses)::int as losses, sum(s.draws)::int as draws,
                sum(s.wins + s.losses + s.draws)::int as games, p.name, p.avatar
                from arcade_stats s left join player_profiles p on p.user_id = s.user_id
                where ${visible} group by s.user_id, p.name, p.avatar ${extra} order by ${order} limit 10`);
            await fillProfiles(client, rows, 6);
            return rows.map((r) => ({ ...person(r), wins: r.wins, losses: r.losses, draws: r.draws, games: r.games, rate: r.games ? Math.round((r.wins / r.games) * 1000) / 10 : 0 }));
        };
        out.games = {
            played: totals[0]?.played ?? 0, wins: totals[0]?.wins ?? 0, players: totals[0]?.players ?? 0,
            perGame: Object.fromEntries(ALL_GAMES.map((g) => {
                const r = perGame.find((x) => x.game === g);
                return [g, { played: r?.played ?? 0, players: r?.players ?? 0 }];
            })),
            mostWins: await ranked(sql `wins desc, games asc`),
            mostGames: await ranked(sql `games desc, wins desc`),
            bestRate: await ranked(sql `(sum(s.wins)::float / nullif(sum(s.wins + s.losses + s.draws), 0)) desc, games desc`, sql `having sum(s.wins + s.losses + s.draws) >= 10`),
        };
    }
    catch (err) {
        logger.warn({ err: String(err?.message ?? err) }, 'leaderboards: could not read');
        if (cache)
            return cache.data;
        throw err;
    }
    cache = { at: Date.now(), data: out };
    return out;
}
