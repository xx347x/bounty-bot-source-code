/**
 * More lookups, added onto the existing commands:
 *   lookup crypto top | chart | convert
 *   lookup spotify albums
 *   lookup soundcloud search      (through the music servers, no key needed)
 *   github user | repos | trending | devs
 * plus short forms: ,crypto ,coin ,reddit ,pinterest ,soundcloud ,spotify ...
 *
 * This file exports no commands of its own; it extends the ones in bounty-lookup.js,
 * social.js and gaming.js, which the registry then registers as usual.
 */
import sharp from 'sharp';
import { AttachmentBuilder } from 'discord.js';
import { UsageError, NotFoundError, UpstreamError } from '../../../core/errors.js';
import { addShortcuts } from '../../../core/registry.js';
import { lookup, lookupCard, platformOf, renderList, renderObject } from './bounty-lookup.js';
import { bountyApi } from '../../../core/lookup/index.js';
import { github } from './gaming.js';

const money = (n, cur = 'usd') => {
    const v = Number(n);
    if (!Number.isFinite(v)) return '?';
    const digits = Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 1 ? 2 : 6;
    return `${cur === 'usd' ? '$' : ''}${v.toLocaleString('en-US', { maximumFractionDigits: digits })}${cur === 'usd' ? '' : ` ${cur.toUpperCase()}`}`;
};
const pct = (n) => (Number.isFinite(Number(n)) ? `${n >= 0 ? '▲' : '▼'} ${Math.abs(Number(n)).toFixed(2)}%` : '');
const leaf = (def) => ({ module: 'Lookups', dmSafe: true, cooldown: { uses: 4, windowMs: 12_000 }, ...def });

/* ---------------------------------------------------------------- crypto */
/** A clean black and white price chart as a PNG. */
async function chartPng(points, title) {
    const W = 900, H = 420, L = 70, R = 24, T = 54, B = 44;
    const prices = points.map((p) => p.price);
    const min = Math.min(...prices), max = Math.max(...prices);
    const span = max - min || 1;
    const x = (i) => L + (i / (points.length - 1)) * (W - L - R);
    const y = (v) => T + (1 - (v - min) / span) * (H - T - B);
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.price).toFixed(1)}`).join(' ');
    const up = prices.at(-1) >= prices[0];
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => min + f * span);
    const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="100%" height="100%" fill="#0e0e0e"/>
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".22"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient></defs>
${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#262626"/><text x="${L - 10}" y="${y(v) + 4}" fill="#8a8a8a" font-family="sans-serif" font-size="13" text-anchor="end">${esc(money(v))}</text>`).join('')}
<path d="${line} L${x(points.length - 1)},${H - B} L${L},${H - B} Z" fill="url(#g)"/>
<path d="${line}" fill="none" stroke="#f2f2f2" stroke-width="2.5" stroke-linejoin="round"/>
<text x="${L}" y="34" fill="#ffffff" font-family="sans-serif" font-size="22" font-weight="700">${esc(title)}</text>
<text x="${W - R}" y="34" fill="${up ? '#e5e5e5' : '#9a9a9a'}" font-family="sans-serif" font-size="18" text-anchor="end">${esc(money(prices.at(-1)))}  ${esc(pct(((prices.at(-1) - prices[0]) / prices[0]) * 100))}</text>
<text x="${L}" y="${H - 14}" fill="#8a8a8a" font-family="sans-serif" font-size="13">${new Date(points[0].timestamp).toDateString()}</text>
<text x="${W - R}" y="${H - 14}" fill="#8a8a8a" font-family="sans-serif" font-size="13" text-anchor="end">${new Date(points.at(-1).timestamp).toDateString()}</text>
</svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
}
const cryptoMore = {
    top: leaf({
        name: 'top', aliases: ['markets', 'list'], description: 'The biggest coins by market cap',
        usage: 'lookup crypto top [page]',
        execute: async (ctx) => {
            const page = Math.min(Math.max(Number.parseInt(ctx.args[0] ?? '1', 10) || 1, 1), 10);
            const data = await bountyApi('/v1/crypto/markets', { per_page: 15, page }, 120);
            const coins = data?.coins ?? [];
            if (!coins.length) throw new NotFoundError('No market data right now.');
            return ctx.send(lookupCard({ ctx, platform: platformOf('crypto'), title: `Top coins${page > 1 ? ` · page ${page}` : ''}`, subtitle: '-# by market cap · 24 hour change', url: 'https://www.coingecko.com', button: false,
                list: coins.map((c) => `**${c.name}** (${c.symbol.toUpperCase()}) · #${c.market_cap_rank}\n-# ${money(c.current_price)} · ${pct(c.price_change_percentage_24h)}`) }));
        },
    }),
    chart: leaf({
        name: 'chart', aliases: ['graph'], description: 'A price chart for a coin', usage: 'lookup crypto chart <coin> [days]',
        examples: ['lookup crypto chart bitcoin 30'], cooldown: { uses: 3, windowMs: 20_000 },
        execute: async (ctx) => {
            const coin = (ctx.args[0] ?? '').toLowerCase();
            if (!coin) throw new UsageError('Which coin? Use its CoinGecko id, like bitcoin or ethereum.');
            const days = [1, 7, 14, 30, 90, 180, 365].find((d) => d >= (Number(ctx.args[1]) || 7)) ?? 365;
            const data = await bountyApi(`/v1/crypto/coin/${encodeURIComponent(coin)}/chart`, { days }, 300).catch(() => null);
            const points = (data?.prices ?? []).filter((p) => Number.isFinite(p.price));
            if (points.length < 2) throw new NotFoundError(`No chart for \`${coin}\`. Use the CoinGecko id, like \`bitcoin\` (not BTC).`);
            const png = await chartPng(points, `${coin[0].toUpperCase()}${coin.slice(1)} · ${days} day${days === 1 ? '' : 's'}`);
            return ctx.send({ ...lookupCard({ ctx, platform: platformOf('crypto'), title: `${coin[0].toUpperCase()}${coin.slice(1)}`, subtitle: `-# ${days} day${days === 1 ? '' : 's'} in USD`, image: 'attachment://chart.png', url: `https://www.coingecko.com/en/coins/${encodeURIComponent(coin)}` }), files: [new AttachmentBuilder(png, { name: 'chart.png' })] });
        },
    }),
    convert: leaf({
        name: 'convert', aliases: ['calc', 'exchange'], description: 'Convert between crypto and money, like 0.5 btc to usd',
        usage: 'lookup crypto convert <amount> <from> [to] <to>', examples: ['lookup crypto convert 0.5 btc usd', 'lookup crypto convert 100 eur eth'],
        execute: async (ctx) => {
            const args = ctx.args.filter((a) => !/^(to|in|into)$/i.test(a));
            const amount = Number(args[0]?.replace(/,/g, ''));
            const from = args[1]?.toLowerCase(), to = (args[2] ?? 'usd').toLowerCase();
            if (!Number.isFinite(amount) || !from) throw new UsageError('Give an amount and two currencies.', 'Example: lookup crypto convert 0.5 btc usd');
            const rates = await bountyApi('/v1/crypto/exchange-rates', {}, 300);
            const a = rates?.[from], b = rates?.[to];
            if (!a || !b) throw new NotFoundError(`I do not know \`${!a ? from : to}\`. Try btc, eth, sol, usd, eur, gbp, jpy…`);
            const result = (amount / a.value) * b.value;
            const code = (c, key) => (c.unit.length > 1 ? c.unit : key.toUpperCase());
            return ctx.send(lookupCard({ ctx, platform: platformOf('crypto'), title: `${amount.toLocaleString('en-US')} ${code(a, from)} = ${result.toLocaleString('en-US', { maximumFractionDigits: result >= 1 ? 2 : 8 })} ${code(b, to)}`, subtitle: `-# ${a.name} → ${b.name} · rates from CoinGecko`, button: false }));
        },
    }),
};

/* ---------------------------------------------------------------- spotify */
const spotifyMore = {
    albums: leaf({
        name: 'albums', aliases: ['discography'], description: 'An artist\'s albums (give their Spotify link)', usage: 'lookup spotify albums <artist url>',
        execute: async (ctx) => {
            const url = ctx.rest();
            if (!/open\.spotify\.com\/artist\//.test(url)) throw new UsageError('Give a Spotify artist link.');
            return ctx.send(renderList({ ctx, platform: 'spotify', title: 'Albums', data: await bountyApi('/v1/spotify/artist/albums', { url, limit: 15 }, 3600), emptyMessage: 'No albums found.' }));
        },
    }),
};

/* ---------------------------------------------------------------- soundcloud search via Lavalink */
const fmtTime = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const soundcloudSearch = leaf({
    name: 'search', aliases: ['find', 's'], description: 'Search SoundCloud tracks', usage: 'lookup soundcloud search <song>',
    execute: async (ctx) => {
        const q = ctx.rest();
        if (!q) throw new UsageError('What should I search for?');
        const nodes = [...(ctx.client.music?.shoukaku?.nodes.values() ?? [])].filter((n) => n.state === 2);
        if (!nodes.length) throw new UpstreamError('SoundCloud search needs the music servers, and none are connected right now.');
        let tracks = [];
        for (const node of nodes) {
            const r = await node.rest.resolve(`scsearch:${q}`).catch(() => null);
            if (r?.loadType === 'search' && r.data?.length) { tracks = r.data.slice(0, 10); break; }
        }
        if (!tracks.length) throw new NotFoundError('Nothing on SoundCloud matched that.');
        return ctx.send(lookupCard({ ctx, platform: platformOf('soundcloud'), title: q, subtitle: '-# SoundCloud search', footnote: `Play one with ${ctx.guildConfig?.prefix ?? ','}play <link>`,
            list: tracks.map((t) => `[${t.info.title.replace(/[[\]]/g, '').slice(0, 80)}](${t.info.uri})\n-# ${t.info.author} · ${fmtTime(t.info.length)}`) }));
    },
});

/* ---------------------------------------------------------------- github */
const githubMore = {
    trending: leaf({
        name: 'trending', aliases: ['hot'], description: 'Trending repositories today (optionally for one language)', usage: 'github trending [language]',
        execute: async (ctx) => {
            const data = await bountyApi('/v1/github/trending/repositories', { language: ctx.args[0]?.toLowerCase(), since: 'daily' }, 1800);
            const repos = data?.repositories ?? [];
            if (!repos.length) throw new NotFoundError('Nothing trending for that.');
            return ctx.send(lookupCard({ ctx, platform: platformOf('github'), title: `Trending on GitHub${ctx.args[0] ? ` · ${ctx.args[0]}` : ''}`, subtitle: '-# today', url: 'https://github.com/trending', button: false,
                list: repos.slice(0, 10).map((r) => `[${r.full_name}](${r.url})${r.language ? ` · ${r.language}` : ''}${r.stars_today ?? r.stars_since ? ` · ★ ${r.stars_today ?? r.stars_since} today` : ''}${r.description ? `\n-# ${String(r.description).replace(/\s+/g, ' ').slice(0, 110)}` : ''}`) }));
        },
    }),
    devs: leaf({
        name: 'devs', aliases: ['developers'], description: 'Trending developers today', usage: 'github devs [language]',
        execute: async (ctx) => ctx.send(renderList({ ctx, platform: 'github', title: 'Trending developers', data: await bountyApi('/v1/github/trending/developers', { language: ctx.args[0]?.toLowerCase(), since: 'daily' }, 1800), emptyMessage: 'Nobody trending right now.' })),
    }),
    repos: leaf({
        name: 'repos', aliases: ['repositories'], description: 'A user\'s public repositories', usage: 'github repos <user>',
        execute: async (ctx) => {
            const user = ctx.args[0]?.replace(/^@/, '');
            if (!user) throw new UsageError('Give a GitHub username.');
            return ctx.send(renderList({ ctx, platform: 'github', title: `${user}'s repositories`, url: `https://github.com/${user}?tab=repositories`, data: await bountyApi('/v1/github/user/repositories', { username: user }, 900), emptyMessage: 'No public repositories.' }));
        },
    }),
    activity: leaf({
        name: 'activity', aliases: ['recent'], description: 'What a user has been doing on GitHub lately', usage: 'github activity <user>',
        execute: async (ctx) => {
            const user = ctx.args[0]?.replace(/^@/, '');
            if (!user) throw new UsageError('Give a GitHub username.');
            return ctx.send(renderList({ ctx, platform: 'github', title: `${user} · recent activity`, data: await bountyApi('/v1/github/user/activity', { username: user }, 600), emptyMessage: 'No recent public activity.' }));
        },
    }),
};

/* ---------------------------------------------------------------- attach everything */
const sub = lookup.subcommands;
Object.assign(sub.crypto.subcommands, cryptoMore);
Object.assign(sub.spotify.subcommands, spotifyMore);
sub.soundcloud.subcommands.search = soundcloudSearch;
github.subcommands = { ...(github.subcommands ?? {}), ...githubMore };

// Short forms for lookups people type a lot.
addShortcuts({
    crypto: 'lookup crypto', coin: 'lookup crypto price', price: 'lookup crypto price', chart: 'lookup crypto chart',
    reddit: 'lookup reddit', subreddit: 'lookup reddit subreddit',
    pinterest: 'lookup pinterest', pin: 'lookup pinterest search',
    soundcloud: 'lookup soundcloud', sc: 'lookup soundcloud',
    youtube: 'lookup youtube', yt: 'lookup youtube',
    twitch: 'lookup twitch', genius: 'lookup genius', lyrics: 'music lyrics', ly: 'music lyrics',
    applemusic: 'lookup applemusic', bluesky: 'lookup bluesky', telegram: 'lookup telegram',
    valorant: 'lookup valorant', minecraft: 'lookup minecraft', mc: 'lookup minecraft',
    twitter: 'xuser', x: 'xuser',
});
export {};
