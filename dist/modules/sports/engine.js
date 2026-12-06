/**
 * Sports alerts (hesis, 2026-11-27: "Live score, upset and final alerts for leagues and teams").
 *
 * Scores come from ESPN's public scoreboard feed (site.api.espn.com, no key): one request per followed league a
 * minute, only for leagues someone follows. Each game's state is kept in memory; the first look at a game only
 * records it, so a restart never re-posts old scores. Then:
 *   score   a score changes while a game is on (for basketball: each period ending instead of every basket), and kick-off
 *   upset   a game ends and the side the odds favoured lost (or a ranked team lost to a lower or unranked one)
 *   final   a game ends
 * The favourite is read from the odds while the game is still on, because finished games often drop them.
 */
import { EmbedBuilder } from 'discord.js';
import { db, schema } from '../../db/index.js';
import { logger } from '../../core/logger.js';

export const LEAGUES = {
    nfl: { path: 'football/nfl', name: 'NFL', icon: '🏈' },
    ncaaf: { path: 'football/college-football', name: 'College football', icon: '🏈' },
    nba: { path: 'basketball/nba', name: 'NBA', icon: '🏀', periods: true },
    wnba: { path: 'basketball/wnba', name: 'WNBA', icon: '🏀', periods: true },
    ncaab: { path: 'basketball/mens-college-basketball', name: 'College basketball', icon: '🏀', periods: true },
    mlb: { path: 'baseball/mlb', name: 'MLB', icon: '⚾' },
    nhl: { path: 'hockey/nhl', name: 'NHL', icon: '🏒' },
    epl: { path: 'soccer/eng.1', name: 'Premier League', icon: '⚽' },
    championship: { path: 'soccer/eng.2', name: 'Championship', icon: '⚽' },
    laliga: { path: 'soccer/esp.1', name: 'La Liga', icon: '⚽' },
    seriea: { path: 'soccer/ita.1', name: 'Serie A', icon: '⚽' },
    bundesliga: { path: 'soccer/ger.1', name: 'Bundesliga', icon: '⚽' },
    ligue1: { path: 'soccer/fra.1', name: 'Ligue 1', icon: '⚽' },
    mls: { path: 'soccer/usa.1', name: 'MLS', icon: '⚽' },
    ucl: { path: 'soccer/uefa.champions', name: 'Champions League', icon: '⚽' },
    uel: { path: 'soccer/uefa.europa', name: 'Europa League', icon: '⚽' },
};
export const LEAGUE_ALIASES = {
    premierleague: 'epl', pl: 'epl', prem: 'epl', 'la-liga': 'laliga', liga: 'laliga', 'serie-a': 'seriea', buli: 'bundesliga',
    'ligue-1': 'ligue1', championsleague: 'ucl', cl: 'ucl', europa: 'uel', cfb: 'ncaaf', cbb: 'ncaab', football: 'nfl', basketball: 'nba',
    baseball: 'mlb', hockey: 'nhl', efl: 'championship',
};
export const ALERTS = ['score', 'upset', 'final'];
const BASE = 'https://site.api.espn.com/apis/site/v2/sports';
const POLL_MS = 60_000;

async function getJson(url) {
    const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'bounty-discord-bot (+https://rival.cx)' }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok)
        throw new Error(`ESPN ${res.status}`);
    return res.json();
}

/* ---------------------------------------------------------------- reading the feed */

/** American odds ("+140", "-200") to a win chance. */
const chance = (odds) => {
    const n = Number(String(odds ?? '').replace(/[^\d+-]/g, ''));
    if (!Number.isFinite(n) || n === 0)
        return null;
    return n > 0 ? 100 / (n + 100) : -n / (-n + 100);
};
/** Which side the odds favour ('home' | 'away'), and by how much, or null. */
function favouriteOf(comp) {
    const o = comp?.odds?.[0];
    if (!o)
        return null;
    if (o.homeTeamOdds?.favorite)
        return { side: 'home', p: chance(o.homeTeamOdds?.moneyLine) ?? 0.65 };
    if (o.awayTeamOdds?.favorite)
        return { side: 'away', p: chance(o.awayTeamOdds?.moneyLine) ?? 0.65 };
    const h = chance(o.moneyline?.home?.close?.odds ?? o.moneyline?.home?.open?.odds ?? o.homeTeamOdds?.moneyLine);
    const a = chance(o.moneyline?.away?.close?.odds ?? o.moneyline?.away?.open?.odds ?? o.awayTeamOdds?.moneyLine);
    if (h === null || a === null || h === a)
        return null;
    return h > a ? { side: 'home', p: h / (h + a) } : { side: 'away', p: a / (h + a) };
}
const rankOf = (c) => {
    const r = Number(c?.curatedRank?.current);
    return Number.isFinite(r) && r > 0 && r < 99 ? r : null;
};
/** One game, as far as alerts care. */
export function readGame(event) {
    const comp = event?.competitions?.[0];
    const side = (which) => {
        const c = comp?.competitors?.find((x) => x.homeAway === which);
        return c ? {
            id: String(c.team?.id ?? c.id ?? ''), name: c.team?.displayName ?? c.team?.name ?? '?', short: c.team?.abbreviation ?? c.team?.shortDisplayName ?? '?',
            score: Number(c.score ?? 0) || 0, winner: c.winner === true, rank: rankOf(c), logo: c.team?.logo ?? null,
        } : null;
    };
    const home = side('home'), away = side('away');
    const status = event?.status ?? comp?.status ?? {};
    return {
        id: String(event?.id ?? ''), name: event?.name ?? '', home, away,
        state: status.type?.state ?? 'pre', completed: status.type?.completed === true,
        period: Number(status.period ?? 0) || 0, detail: status.type?.shortDetail ?? status.type?.detail ?? '',
        favourite: favouriteOf(comp),
    };
}
export async function scoreboard(league) {
    const data = await getJson(`${BASE}/${LEAGUES[league].path}/scoreboard`);
    return (data?.events ?? []).map(readGame).filter((g) => g.id && g.home && g.away);
}
const teamCache = new Map();
/** Every team in a league: [{ id, name, short, words }], kept 12 hours. */
export async function teams(league) {
    const hit = teamCache.get(league);
    if (hit && Date.now() - hit.at < 12 * 3_600_000)
        return hit.list;
    const data = await getJson(`${BASE}/${LEAGUES[league].path}/teams?limit=1000`);
    const list = (data?.sports?.[0]?.leagues?.[0]?.teams ?? []).map((t) => t.team).filter(Boolean).map((t) => ({
        id: String(t.id), name: t.displayName ?? t.name, short: t.abbreviation ?? '',
        words: [t.displayName, t.shortDisplayName, t.name, t.location, t.abbreviation, t.nickname].filter(Boolean).map((w) => w.toLowerCase()),
    }));
    teamCache.set(league, { at: Date.now(), list });
    return list;
}
export async function findTeam(league, query) {
    const q = query.toLowerCase().trim();
    const list = await teams(league);
    return list.find((t) => t.words.includes(q)) ?? list.find((t) => t.words.some((w) => w.startsWith(q))) ?? list.find((t) => t.name.toLowerCase().includes(q)) ?? null;
}

/* ---------------------------------------------------------------- messages */

export const line = (g) => `${g.away.rank ? `#${g.away.rank} ` : ''}**${g.away.name}** ${g.away.score} – ${g.home.score} **${g.home.name}**${g.home.rank ? ` #${g.home.rank}` : ''}`;
function upsetOf(g) {
    if (!g.completed || g.home.score === g.away.score)
        return null;
    const won = g.home.score > g.away.score ? 'home' : 'away';
    const lost = won === 'home' ? 'away' : 'home';
    if (g.favourite && g.favourite.side === lost && g.favourite.p >= 0.6)
        return `${g[won].name} beat ${g[lost].name}, who were the ${Math.round(g.favourite.p * 100)}% favourite.`;
    const rw = g[won].rank, rl = g[lost].rank;
    if (rl && (!rw || rw - rl >= 5))
        return `${rw ? `#${rw} ` : 'Unranked '}${g[won].name} beat #${rl} ${g[lost].name}.`;
    return null;
}
function embedFor(league, g, kind, extra = '') {
    const L = LEAGUES[league];
    const title = kind === 'upset' ? '🚨 Upset' : kind === 'final' ? `${L.icon} Final` : kind === 'start' ? `${L.icon} Started` : `${L.icon} ${g.detail || 'Live'}`;
    return new EmbedBuilder()
        .setColor(kind === 'upset' ? 0xe0806a : kind === 'final' ? 0x2b2d31 : 0x3a9795)
        .setAuthor({ name: L.name })
        .setTitle(title)
        .setDescription(`${line(g)}${extra ? `\n${extra}` : ''}`)
        .setThumbnail(g.home.logo ?? g.away.logo ?? null)
        .setFooter({ text: kind === 'final' || kind === 'upset' ? 'Full time' : g.detail || 'Live' });
}

/* ---------------------------------------------------------------- engine */

export class SportsEngine {
    constructor(client) {
        this.client = client;
        this.follows = [];
        this.games = new Map();
        this.loadedAt = 0;
        this.timer = null;
    }
    attach() {
        const start = () => {
            this.timer = setInterval(() => void this.tick(), POLL_MS);
            this.timer.unref?.();
            void this.tick();
        };
        if (this.client.isReady())
            start();
        else
            this.client.once('clientReady', start);
    }
    /** Commands call this after changing follows. */
    async reload() {
        this.follows = await db.select().from(schema.sportsFollows).catch(() => this.follows);
        this.loadedAt = Date.now();
    }
    async tick() {
        try {
            if (Date.now() - this.loadedAt > 5 * 60_000)
                await this.reload();
            const leagues = [...new Set(this.follows.map((f) => f.league))].filter((l) => LEAGUES[l]);
            for (const league of leagues) {
                const games = await scoreboard(league).catch((err) => {
                    logger.debug({ err: err?.message, league }, 'sports scoreboard not read');
                    return null;
                });
                if (games)
                    for (const g of games)
                        await this.step(league, g);
            }
            // Forget games nobody has seen for a day.
            for (const [k, v] of this.games)
                if (Date.now() - v.seen > 86_400_000)
                    this.games.delete(k);
        }
        catch (err) {
            logger.warn({ err: err?.message }, 'sports tick failed');
        }
    }
    async step(league, g) {
        const key = `${league}:${g.id}`;
        const before = this.games.get(key);
        const favourite = g.favourite ?? before?.favourite ?? null;
        this.games.set(key, { state: g.state, home: g.home.score, away: g.away.score, period: g.period, completed: g.completed, favourite, seen: Date.now() });
        if (!before)
            return;
        const game = { ...g, favourite };
        if (!before.completed && g.completed) {
            const upset = upsetOf(game);
            await this.send(league, game, 'final', upset ? `🚨 ${upset}` : '');
            if (upset)
                await this.send(league, game, 'upset', upset, { onlyIfNot: 'final' });
            return;
        }
        if (g.state !== 'in')
            return;
        if (before.state === 'pre') {
            await this.send(league, game, 'start');
            return;
        }
        if (LEAGUES[league].periods) {
            if (g.period > before.period && before.period > 0)
                await this.send(league, game, 'score', `End of period ${before.period}`);
            return;
        }
        if (g.home.score !== before.home || g.away.score !== before.away) {
            const who = g.home.score > before.home ? g.home : g.away.score > before.away ? g.away : null;
            await this.send(league, game, 'score', who ? `${who.name} scores${league.startsWith('soccer') || LEAGUES[league].path.startsWith('soccer') ? ' ⚽' : ''}` : '');
        }
    }
    /** Posts to every follow that wants this kind of alert for this game. `onlyIfNot`: skip follows that already got that kind. */
    async send(league, g, kind, extra = '', { onlyIfNot } = {}) {
        const want = kind === 'start' ? 'score' : kind;
        for (const f of this.follows) {
            if (f.league !== league)
                continue;
            if (f.teamId && f.teamId !== g.home.id && f.teamId !== g.away.id)
                continue;
            const alerts = Array.isArray(f.alerts) ? f.alerts : ALERTS;
            if (!alerts.includes(want))
                continue;
            if (onlyIfNot && alerts.includes(onlyIfNot))
                continue;
            const channel = this.client.channels.cache.get(f.channelId);
            if (!channel?.isTextBased?.())
                continue;
            await channel.send({
                content: f.roleId ? `<@&${f.roleId}>` : undefined,
                embeds: [embedFor(league, g, kind, extra)],
                allowedMentions: { roles: f.roleId ? [f.roleId] : [] },
            }).catch((err) => logger.debug({ err: err?.message, channel: f.channelId }, 'sports alert not sent'));
        }
    }
}
