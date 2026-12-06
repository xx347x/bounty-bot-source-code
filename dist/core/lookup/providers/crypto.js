/**
 * Crypto: CoinGecko's public API. Works with no key; COINGECKO_API_KEY (a free
 * "demo" key from coingecko.com/en/api) raises the rate limit.
 */
import { NotFoundError } from '../../errors.js';
import { env } from '../keys.js';
import { clean, iso, qs, request, usd } from '../http.js';

const BASE = 'https://api.coingecko.com/api/v3';
const SERVICE = 'CoinGecko';

function cg(path, params) {
    const key = env('COINGECKO_API_KEY');
    return request(`${BASE}${path}${qs(params)}`, {
        service: SERVICE,
        headers: key ? { 'x-cg-demo-api-key': key } : {},
        notFound: 'CoinGecko does not know that coin. Use its CoinGecko id, like `bitcoin`.',
    });
}
const coinUrl = (id) => `https://www.coingecko.com/en/coins/${id}`;
const pct = (n) => (Number.isFinite(Number(n)) ? `${Number(n) >= 0 ? '+' : ''}${Number(n).toFixed(2)}%` : undefined);

/** Ticker (btc) or name (Bitcoin) to a CoinGecko id, via search. */
async function resolveId(input) {
    const q = input.trim().toLowerCase();
    const found = await cg('/search', { query: q }).catch(() => null);
    const coins = found?.coins ?? [];
    return (coins.find((c) => c.symbol?.toLowerCase() === q) ?? coins.find((c) => c.id === q) ?? coins[0])?.id;
}

export const routes = {
    /** { bitcoin: { usd, eur, gbp, change_24h, market_cap } } — tickers like BTC are accepted too. */
    '/v1/crypto/price': async ({ ids }) => {
        const wanted = String(ids ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 10);
        const fetchPrices = (list) => cg('/simple/price', { ids: list.join(','), vs_currencies: 'usd,eur,gbp', include_24hr_change: true, include_market_cap: true });
        let data = await fetchPrices(wanted);
        const missing = wanted.filter((id) => !data[id]);
        if (missing.length) {
            const resolved = (await Promise.all(missing.map(resolveId))).filter(Boolean);
            if (resolved.length)
                data = { ...data, ...(await fetchPrices(resolved)) };
        }
        const out = {};
        for (const [id, p] of Object.entries(data)) {
            out[id] = clean({ usd: usd(p.usd), eur: p.eur !== undefined ? `€${Number(p.eur).toLocaleString('en-US', { maximumFractionDigits: p.eur >= 1 ? 2 : 6 })}` : undefined, gbp: p.gbp !== undefined ? `£${Number(p.gbp).toLocaleString('en-US', { maximumFractionDigits: p.gbp >= 1 ? 2 : 6 })}` : undefined, change_24h: pct(p.usd_24h_change), market_cap: usd(p.usd_market_cap) });
        }
        return out;
    },

    /** { coins: [...] } in CoinGecko's own /coins/markets shape (more-lookups reads its fields). */
    '/v1/crypto/markets': async ({ per_page = 15, page = 1 }) => ({
        coins: await cg('/coins/markets', { vs_currency: 'usd', order: 'market_cap_desc', per_page, page, price_change_percentage: '24h' }),
    }),

    '/v1/crypto/coin/:id': async ({ id }) => {
        let coin;
        try {
            coin = await cg(`/coins/${encodeURIComponent(id.toLowerCase())}`, { localization: false, tickers: false, community_data: false, developer_data: false });
        }
        catch (err) {
            const real = err instanceof NotFoundError ? await resolveId(id) : null;
            if (!real)
                throw err;
            coin = await cg(`/coins/${real}`, { localization: false, tickers: false, community_data: false, developer_data: false });
        }
        const m = coin.market_data ?? {};
        return clean({
            name: coin.name,
            symbol: coin.symbol?.toUpperCase(),
            description: coin.description?.en?.replace(/<[^>]+>/g, '').split(/\r?\n/)[0],
            rank: m.market_cap_rank ?? coin.market_cap_rank,
            price: usd(m.current_price?.usd),
            change_24h: pct(m.price_change_percentage_24h),
            change_7d: pct(m.price_change_percentage_7d),
            market_cap: usd(m.market_cap?.usd),
            volume_24h: usd(m.total_volume?.usd),
            all_time_high: usd(m.ath?.usd),
            circulating_supply: m.circulating_supply ? Math.round(m.circulating_supply) : undefined,
            max_supply: m.max_supply ? Math.round(m.max_supply) : undefined,
            category: coin.categories?.filter(Boolean).slice(0, 3),
            genesis_date: coin.genesis_date ?? undefined,
            website: coin.links?.homepage?.find(Boolean),
            coingecko: coinUrl(coin.id),
            image: coin.image?.large,
        });
    },

    /** { prices: [{ timestamp, price }] } */
    '/v1/crypto/coin/:id/chart': async ({ id, days = 7 }) => {
        const data = await cg(`/coins/${encodeURIComponent(id.toLowerCase())}/market_chart`, { vs_currency: 'usd', days });
        return { prices: (data.prices ?? []).map(([timestamp, price]) => ({ timestamp, price })) };
    },

    '/v1/crypto/trending': async () => {
        const data = await cg('/search/trending');
        return (data.coins ?? []).map(({ item }) => clean({
            name: `${item.name} (${item.symbol})`,
            url: coinUrl(item.id),
            rank: item.market_cap_rank,
            price: usd(item.data?.price),
            change_24h: pct(item.data?.price_change_percentage_24h?.usd),
            thumb: item.large ?? item.thumb,
        }));
    },

    '/v1/crypto/global': async () => {
        const g = (await cg('/global')).data ?? {};
        return clean({
            total_market_cap: usd(g.total_market_cap?.usd),
            volume_24h: usd(g.total_volume?.usd),
            market_cap_change_24h: pct(g.market_cap_change_percentage_24h_usd),
            bitcoin_dominance: pct(g.market_cap_percentage?.btc)?.replace('+', ''),
            ethereum_dominance: pct(g.market_cap_percentage?.eth)?.replace('+', ''),
            active_coins: g.active_cryptocurrencies,
            markets_count: g.markets,
            updated: iso(g.updated_at),
        });
    },

    '/v1/crypto/search': async ({ query }) => {
        const data = await cg('/search', { query });
        return (data.coins ?? []).slice(0, 15).map((c) => clean({
            name: `${c.name} (${c.symbol})`,
            url: coinUrl(c.id),
            id: c.id,
            rank: c.market_cap_rank,
            thumb: c.large ?? c.thumb,
        }));
    },

    /** CoinGecko's rates object as-is: { btc: { name, unit, value, type }, usd: {...}, ... } */
    '/v1/crypto/exchange-rates': async () => (await cg('/exchange_rates')).rates ?? {},
};
