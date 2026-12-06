/**
 * Valorant: HenrikDev's Valorant API (api.henrikdev.xyz), the standard
 * community API, since Riot's own needs a production key. Needs
 * HENRIK_API_KEY, free from HenrikDev's Discord (see docs.henrikdev.xyz).
 *
 * Moved to Henrik's current endpoints on 2026-11-24 (the old ones were from before platforms):
 *   account  /valorant/v2/account/{name}/{tag}                        (region, level, card id, platforms)
 *   rank     /valorant/v3/mmr/{region}/{platform}/{name}/{tag}        (current, peak, seasonal wins)
 *   matches  /valorant/v4/matches/{region}/{platform}/{name}/{tag}    (players, teams, rounds)
 *   history  /valorant/v1/mmr-history/{region}/{name}/{tag}           (unchanged)
 * Pictures (player cards, agents, maps, rank icons) come from valorant-api.com's media host, by the ids
 * Henrik gives back.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { needKey } from '../keys.js';
import { clean, iso, request } from '../http.js';

const SERVICE = 'Valorant (HenrikDev)';
const REGIONS = ['na', 'eu', 'ap', 'kr', 'latam', 'br'];
const MEDIA = 'https://media.valorant-api.com';
/** valorant-api.com's current competitive tier set: rank icons by tier number. */
const TIERS = '03621f52-342b-cf4e-4f86-9350a49c6d04';

const henrik = (path) => request(`https://api.henrikdev.xyz/valorant${path}`, {
    service: SERVICE,
    headers: { authorization: needKey(SERVICE, 'HENRIK_API_KEY') },
    notFound: 'No Valorant account with that Riot ID (or it has no data in that region).',
    authHint: 'Check HENRIK_API_KEY in .env. Keys are free from HenrikDev (docs.henrikdev.xyz).',
});
const riot = (name, tag) => `${encodeURIComponent(name)}/${encodeURIComponent(tag)}`;
function region(affinity) {
    const r = String(affinity ?? '').toLowerCase();
    if (!REGIONS.includes(r))
        throw new UsageError(`Region must be one of ${REGIONS.join(', ')}.`);
    return r;
}
const signed = (n) => (Number.isFinite(Number(n)) ? `${n >= 0 ? '+' : ''}${n}` : '?');
const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);

export const cardArt = (id) => (id ? { small: `${MEDIA}/playercards/${id}/smallart.png`, wide: `${MEDIA}/playercards/${id}/wideart.png` } : { small: null, wide: null });
export const agentIcon = (id) => (id ? `${MEDIA}/agents/${id}/displayicon.png` : null);
export const mapSplash = (id) => (id ? `${MEDIA}/maps/${id}/splash.png` : null);
export const rankIcon = (tier) => (Number(tier) > 2 ? `${MEDIA}/competitivetiers/${TIERS}/${Number(tier)}/smallicon.png` : null);

/** The account: where it plays (region, PC or console), its level and its player card. */
async function account(name, tag) {
    const a = (await henrik(`/v2/account/${riot(name, tag)}`)).data;
    if (!a)
        throw new NotFoundError('No Valorant account with that Riot ID.');
    const platforms = (a.platforms ?? []).map((p) => String(p).toLowerCase());
    return { ...a, platform: platforms.includes('pc') || !platforms.length ? 'pc' : 'console' };
}

/** Rank now, peak and this season's record. Null for an account with no ranked games. */
async function mmr(reg, platform, name, tag) {
    const d = await henrik(`/v3/mmr/${reg}/${platform}/${riot(name, tag)}`).then((r) => r.data).catch((err) => {
        if (err instanceof NotFoundError)
            return null;
        throw err;
    });
    const cur = d?.current;
    if (!cur?.tier?.name || /unrated|unranked/i.test(cur.tier.name))
        return d ? { unranked: true, peak: d.peak?.tier?.name ?? null, peak_id: d.peak?.tier?.id ?? null } : null;
    const seasonId = d.latest_update?.season?.id;
    const seasons = d.seasonal ?? [];
    const season = seasons.find((s) => s.season?.id === seasonId) ?? seasons.at(-1) ?? null;
    return {
        tier: cur.tier.name,
        tier_id: cur.tier.id,
        rr: cur.rr,
        last_change: cur.last_change,
        elo: cur.elo,
        leaderboard: cur.leaderboard_placement?.rank ?? null,
        peak: d.peak?.tier?.name ?? null,
        peak_id: d.peak?.tier?.id ?? null,
        wins: season?.wins ?? null,
        games: season?.games ?? null,
    };
}

/** One match, from the looked-up player's side. */
function matchFor(m, name, tag) {
    const players = m.players ?? [];
    const me = players.find((p) => p.name?.toLowerCase() === String(name).toLowerCase() && p.tag?.toLowerCase() === String(tag).toLowerCase());
    if (!me)
        return null;
    const meta = m.metadata ?? {};
    const mode = meta.queue?.name ?? meta.queue?.id ?? 'Custom';
    const deathmatch = /^deathmatch$/i.test(meta.queue?.mode_type ?? '') || /^deathmatch$/i.test(meta.queue?.id ?? '');
    const teams = m.teams ?? [];
    const mine = teams.find((t) => t.team_id === me.team_id);
    const theirs = teams.find((t) => t.team_id !== me.team_id);
    let result = 'loss';
    let score = null;
    let placement = null;
    if (deathmatch || !mine) {
        const ranked = [...players].sort((a, b) => num(b.stats?.score) - num(a.stats?.score));
        placement = ranked.findIndex((p) => p.puuid === me.puuid) + 1 || null;
        result = placement === 1 ? 'win' : 'place';
    }
    else {
        let won = num(mine.rounds?.won);
        let lost = num(mine.rounds?.lost);
        // Team Deathmatch keeps its score in kills, not rounds.
        if (!won && !lost && /team deathmatch|hurm/i.test(`${mode} ${meta.queue?.id ?? ''}`)) {
            const kills = (team) => players.filter((p) => p.team_id === team).reduce((n, p) => n + num(p.stats?.kills), 0);
            won = kills(me.team_id);
            lost = theirs ? kills(theirs.team_id) : 0;
        }
        score = `${won}–${lost}`;
        result = mine.won ? 'win' : (theirs && !theirs.won && won === lost) ? 'draw' : 'loss';
    }
    const st = me.stats ?? {};
    const shots = num(st.headshots) + num(st.bodyshots) + num(st.legshots);
    // ACS is per round; deathmatch modes have no rounds to divide by, so they get none.
    const rounds = mine ? num(mine.rounds?.won) + num(mine.rounds?.lost) : 0;
    return {
        id: meta.match_id,
        map: meta.map?.name ?? 'Unknown map',
        map_image: mapSplash(meta.map?.id),
        mode,
        started_at: meta.started_at ?? null,
        length_ms: meta.game_length_in_ms ?? null,
        result, score, placement,
        agent: me.agent?.name ?? 'Unknown',
        agent_image: agentIcon(me.agent?.id),
        kills: num(st.kills), deaths: num(st.deaths), assists: num(st.assists),
        acs: rounds ? Math.round(num(st.score) / rounds) : null,
        damage: num(st.damage?.dealt),
        hs: shots ? Math.round((num(st.headshots) / shots) * 100) : null,
    };
}

async function matches(reg, platform, name, tag, size = 10) {
    const list = (await henrik(`/v4/matches/${reg}/${platform}/${riot(name, tag)}?size=${size}`)).data ?? [];
    return list.map((m) => matchFor(m, name, tag)).filter(Boolean);
}

export const routes = {
    '/v1/valorant/account': async ({ name, tag }) => {
        const a = await account(name, tag);
        const art = cardArt(a.card);
        return clean({
            riot_id: `${a.name}#${a.tag}`,
            region: a.region?.toUpperCase(),
            platform: a.platform === 'pc' ? 'PC' : 'Console',
            level: a.account_level,
            title: a.title || undefined,
            last_updated: iso(a.updated_at),
            avatar: art.small,
            banner: art.wide,
        });
    },

    '/v1/valorant/mmr': async ({ name, tag, affinity }) => {
        const a = await account(name, tag).catch(() => ({ platform: 'pc' }));
        const r = await mmr(region(affinity), a.platform, name, tag);
        if (!r || r.unranked)
            throw new NotFoundError('That account has no ranked games this act.');
        return clean({
            rank: r.tier,
            rr: `${r.rr} RR`,
            last_game: `${signed(r.last_change)} RR`,
            elo: r.elo,
            leaderboard: r.leaderboard ? `#${r.leaderboard}` : undefined,
            peak_rank: r.peak ?? undefined,
            season: r.games ? `${r.wins}W in ${r.games} games` : undefined,
            icon: rankIcon(r.tier_id),
        });
    },

    '/v1/valorant/mmr/history': async ({ name, tag, affinity }) => {
        const games = (await henrik(`/v1/mmr-history/${region(affinity)}/${riot(name, tag)}`)).data ?? [];
        return games.slice(0, 15).map((g) => clean({
            text: `${g.currenttierpatched} · ${g.ranking_in_tier} RR (${signed(g.mmr_change_to_last_game)})${g.map?.name ? ` · ${g.map.name}` : ''}`,
            when: iso(g.date_raw) ?? g.date,
        }));
    },

    '/v1/valorant/matches': async ({ name, tag, affinity }) => {
        const a = await account(name, tag).catch(() => ({ platform: 'pc' }));
        const list = await matches(region(affinity), a.platform, name, tag);
        return list.map((m) => clean({
            text: [m.map, m.mode, m.agent, `${m.kills}/${m.deaths}/${m.assists}`, m.result === 'place' ? `#${m.placement}` : `${m.result === 'win' ? 'Win' : m.result === 'draw' ? 'Draw' : 'Loss'}${m.score ? ` ${m.score}` : ''}`].filter(Boolean).join(' · '),
            when: iso(m.started_at),
        }));
    },

    /**
     * Everything the Valorant card draws, in one answer: the account, its rank and its last ten games.
     * The region is the account's own unless one is given; rank and games are left empty, not failed,
     * when that account has none.
     */
    '/v1/valorant/card': async ({ name, tag, affinity }) => {
        const a = await account(name, tag);
        const reg = affinity ? region(affinity) : REGIONS.includes(String(a.region).toLowerCase()) ? String(a.region).toLowerCase() : 'na';
        const [rank, games] = await Promise.all([
            mmr(reg, a.platform, a.name, a.tag).catch(() => null),
            matches(reg, a.platform, a.name, a.tag).catch((err) => {
                if (err instanceof NotFoundError)
                    return [];
                throw err;
            }),
        ]);
        const art = cardArt(a.card);
        return {
            name: a.name, tag: a.tag, region: reg, platform: a.platform, level: a.account_level ?? null,
            card_small: art.small, card_wide: art.wide,
            rank: rank && !rank.unranked ? { ...rank, icon: rankIcon(rank.tier_id), peak_icon: rankIcon(rank.peak_id) } : rank ? { unranked: true, peak: rank.peak } : null,
            matches: games,
        };
    },
};
