/**
 * Search: Wikipedia, anime and manga, TV shows, books, recipes, Pokémon,
 * Steam games, npm and PyPI packages, and xkcd. TV shows are looked up by bounty's AI
 * with its own browser (core/aiweb.js); the rest come from each source's free API.
 *
 * One parent to stay within Discord's 100 slash commands; the short forms
 * (`,anime`, `,wiki`, `,pokemon`…) still work typed. Every source is free and
 * needs no key, and every search works anywhere bounty is installed,
 * including as a user app in DMs and other servers.
 *
 * Cards whose subject has a colour of its own wear it: an anime's cover
 * colour, a Pokémon's type.
 */
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UsageError } from '../../../core/errors.js';
import { remember } from '../../../core/cache.js';
import { addShortcuts } from '../../../core/registry.js';
import { progressBar, ts } from '../../../core/branding.js';
import { clip, getJson, postJson, stripHtml } from '../../../core/http.js';
import { aiLookup, link, list, num, picture, text as aiText, viaName } from '../../../core/aiweb.js';
import { needKey } from '../../../core/lookup/keys.js';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder } from 'discord.js';

const hex = (s) => (/^#?[0-9a-f]{6}$/i.test(s ?? '') ? Number.parseInt(s.replace('#', ''), 16) : undefined);
const count = (n) => Number(n).toLocaleString('en-GB');
const title = (s) => String(s ?? '').replace(/_/g, ' ').toLowerCase().replace(/(^|[\s-])\w/g, (m) => m.toUpperCase());
const needQuery = (ctx, what, example) => {
    const q = ctx.rest();
    if (!q)
        throw new UsageError(`What ${what} should I look for?`, `Like \`${example}\`.`);
    return q.slice(0, 100);
};
const keyOf = (q) => q.toLowerCase().replace(/\s+/g, ' ').trim();

/* ------------------------------------------------------------ wikipedia */
const wiki = {
    name: 'wiki', aliases: ['wikipedia', 'wp'], module: 'Lookups', dmSafe: true,
    description: 'A Wikipedia summary of anything',
    usage: 'search wiki <topic>',
    examples: ['wiki black hole', 'wiki Ada Lovelace'],
    execute: async (ctx) => {
        const q = needQuery(ctx, 'topic', 'wiki black hole');
        const page = await remember(`bounty:wiki:${keyOf(q)}`, 21_600, async () => {
            const found = await getJson(`https://en.wikipedia.org/w/rest.php/v1/search/title?q=${encodeURIComponent(q)}&limit=1`, 'Wikipedia');
            const key = found?.pages?.[0]?.key;
            if (!key)
                return null;
            const s = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(key)}`, 'Wikipedia');
            return s && { title: s.title, description: s.description ?? null, extract: s.extract ?? '', type: s.type,
                url: s.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(key)}`, thumb: s.thumbnail?.source ?? null };
        });
        if (!page)
            throw new NotFoundError(`Wikipedia has no article for \`${q.slice(0, 40)}\`.`);
        return ctx.send({
            title: `${page.title}`,
            url: page.url,
            description: [page.description ? `*${page.description}*` : null,
                page.type === 'disambiguation' ? 'That could mean several things. Try something more specific.' : clip(page.extract, 900)]
                .filter(Boolean).join('\n\n'),
            thumbnail: page.thumb ?? undefined,
            footer: 'Wikipedia',
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ anime & manga (AniList) */
const MEDIA_QUERY = `query ($search: String, $type: MediaType) {
  Media(search: $search, type: $type, isAdult: false, sort: SEARCH_MATCH) {
    title { romaji english } siteUrl averageScore popularity episodes chapters volumes duration
    status format genres coverImage { extraLarge color } startDate { year } seasonYear
    studios(isMain: true) { nodes { name } } description(asHtml: false)
    nextAiringEpisode { episode airingAt }
  }
}`;
const STATUS = { FINISHED: 'Finished', RELEASING: 'Ongoing', NOT_YET_RELEASED: 'Upcoming', CANCELLED: 'Cancelled', HIATUS: 'On hiatus' };
const FORMAT = { TV: 'TV', TV_SHORT: 'TV short', MOVIE: 'Movie', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA', MUSIC: 'Music video', MANGA: 'Manga', NOVEL: 'Light novel', ONE_SHOT: 'One-shot' };
const media = (type) => ({
    name: type === 'ANIME' ? 'anime' : 'manga',
    aliases: type === 'ANIME' ? ['ani'] : ['manhwa'],
    module: 'Lookups', dmSafe: true,
    description: type === 'ANIME' ? 'Score, episodes and story of any anime' : 'Score, chapters and story of any manga',
    usage: `search ${type === 'ANIME' ? 'anime' : 'manga'} <title>`,
    examples: [type === 'ANIME' ? 'anime frieren' : 'manga berserk'],
    execute: async (ctx) => {
        const q = needQuery(ctx, type === 'ANIME' ? 'anime' : 'manga', type === 'ANIME' ? 'anime frieren' : 'manga berserk');
        const m = await remember(`bounty:anilist:${type}:${keyOf(q)}`, 21_600, async () => {
            const res = await postJson('https://graphql.anilist.co', 'AniList', { query: MEDIA_QUERY, variables: { search: q, type } }).catch((err) => {
                // AniList answers a search with no match as an error, not as null.
                if (/\(404\)/.test(err.message))
                    return null;
                throw err;
            });
            return res?.data?.Media ?? null;
        });
        if (!m)
            throw new NotFoundError(`AniList has no ${type === 'ANIME' ? 'anime' : 'manga'} called \`${q.slice(0, 40)}\`.`);
        const anime = type === 'ANIME';
        const length = anime
            ? (m.episodes ? `${m.episodes} episode${m.episodes === 1 ? '' : 's'}${m.duration ? ` · ${m.duration} min` : ''}` : null)
            : [m.chapters ? `${m.chapters} chapters` : null, m.volumes ? `${m.volumes} volumes` : null].filter(Boolean).join(' · ') || null;
        return ctx.send({
            title: `${m.title.english ?? m.title.romaji}`,
            url: m.siteUrl,
            color: hex(m.coverImage?.color),
            description: [m.title.english && m.title.romaji && m.title.english !== m.title.romaji ? `-# ${m.title.romaji}` : null,
                clip(stripHtml(m.description), 600) || null].filter(Boolean).join('\n'),
            thumbnail: m.coverImage?.extraLarge ?? undefined,
            fields: [
                ...(m.averageScore ? [{ name: 'Score', value: `${m.averageScore}%`, inline: true }] : []),
                { name: 'Status', value: STATUS[m.status] ?? title(m.status), inline: true },
                { name: 'Format', value: FORMAT[m.format] ?? title(m.format ?? 'Unknown'), inline: true },
                ...(length ? [{ name: anime ? 'Episodes' : 'Chapters', value: length, inline: true }] : []),
                ...(m.seasonYear ?? m.startDate?.year ? [{ name: 'Released', value: String(m.seasonYear ?? m.startDate.year), inline: true }] : []),
                ...(m.studios?.nodes?.[0] ? [{ name: 'Studio', value: m.studios.nodes[0].name, inline: true }] : []),
                ...(m.nextAiringEpisode ? [{ name: 'Next episode', value: `Episode ${m.nextAiringEpisode.episode} ${ts(m.nextAiringEpisode.airingAt * 1000)}` }] : []),
                ...(m.genres?.length ? [{ name: 'Genres', value: m.genres.slice(0, 6).join(', ') }] : []),
            ],
            footer: 'AniList',
            timestamp: false,
        });
    },
});

/* ------------------------------------------------------------ tv (bounty AI) */
/**
 * Read by bounty's AI with its own browser (core/aiweb.js): it searches the web for the show and
 * reports what it found. No TV database's API is called.
 */
const TV_SHAPE = {
    found: true,
    name: 'the show\'s title',
    summary: 'two or three sentences on what it is about',
    rating: 8.7,
    rating_source: 'IMDb',
    status: 'Running | Ended | Cancelled | Upcoming',
    premiered: 'YYYY-MM-DD',
    ended: 'YYYY-MM-DD or null',
    network: 'channel or streaming service',
    runtime_minutes: 45,
    seasons: 5,
    episodes: 62,
    genres: ['Drama'],
    creators: ['name'],
    cast: ['up to five main actors'],
    next_episode: { season: 2, episode: 3, title: 'episode title', date: 'YYYY-MM-DD' },
    page: 'https://… the show\'s page on IMDb, TVmaze or Wikipedia',
    poster: 'https://… poster picture, only if you saw its address',
};
const tv = {
    name: 'tv', aliases: ['show', 'series'], module: 'Lookups', dmSafe: true,
    description: 'Any TV show: rating, status and the next episode',
    usage: 'search tv <show>',
    examples: ['tv breaking bad', 'tv the bear'],
    execute: async (ctx) => {
        const q = needQuery(ctx, 'show', 'tv breaking bad');
        const s = await aiLookup({
            id: `tv:${keyOf(q)}`,
            task: `Find the TV series people mean by "${q}" and report its details as they are today: whether it is still running, how it is rated, and when the next episode airs if one is scheduled. Use reliable pages (IMDb, TVmaze, Wikipedia, the network's own site).`,
            query: `${q} TV series`,
            search: true,
            shape: TV_SHAPE,
            notFound: `No TV show called \`${q.slice(0, 40)}\` could be found.`,
            ttl: 10_800,
        });
        const year = (v) => (/^\d{4}/.test(String(v ?? '')) ? String(v).slice(0, 4) : '');
        const status = aiText(s.status, 30);
        const years = year(s.premiered) ? `${year(s.premiered)}${year(s.ended) ? `–${year(s.ended)}` : /running|airing|returning/i.test(status) ? '–now' : ''}` : null;
        const rating = num(s.rating) !== null && Number(s.rating) > 0 && Number(s.rating) <= 10 ? `${Number(s.rating)} / 10${aiText(s.rating_source, 20) ? ` (${aiText(s.rating_source, 20)})` : ''}` : null;
        const ne = s.next_episode && typeof s.next_episode === 'object' ? s.next_episode : null;
        const neDate = ne && /^\d{4}-\d{2}-\d{2}/.test(String(ne.date ?? '')) ? new Date(`${String(ne.date).slice(0, 10)}T12:00:00Z`) : null;
        const next = ne && neDate && neDate.getTime() > Date.now() - 86_400_000
            ? `${num(ne.season) !== null && num(ne.episode) !== null ? `S${num(ne.season)}E${num(ne.episode)} · ` : ''}${aiText(ne.title, 80) ? `${aiText(ne.title, 80)} · ` : ''}${ts(neDate, 'D')}`
            : null;
        const runtime = num(s.runtime_minutes);
        const size = [num(s.seasons) ? `${num(s.seasons)} season${num(s.seasons) === 1 ? '' : 's'}` : null, num(s.episodes) ? `${num(s.episodes)} episodes` : null].filter(Boolean).join(' · ');
        const names = (v, n) => list(v, n).map((x) => aiText(x, 40)).filter(Boolean).join(', ');
        return ctx.send({
            title: aiText(s.name, 100) || q,
            url: link(s.page) || undefined,
            description: clip(aiText(s.summary, 700), 600) || undefined,
            thumbnail: picture(s.poster) || undefined,
            fields: [
                ...(rating ? [{ name: 'Rating', value: rating, inline: true }] : []),
                ...(status ? [{ name: 'Status', value: status, inline: true }] : []),
                ...(years ? [{ name: 'Aired', value: years, inline: true }] : []),
                ...(aiText(s.network, 60) ? [{ name: 'Network', value: aiText(s.network, 60), inline: true }] : []),
                ...(runtime && runtime < 400 ? [{ name: 'Runtime', value: `${runtime} min`, inline: true }] : []),
                ...(size ? [{ name: 'Length', value: size, inline: true }] : []),
                ...(next ? [{ name: 'Next episode', value: next }] : []),
                ...(names(s.genres, 6) ? [{ name: 'Genres', value: names(s.genres, 6) }] : []),
                ...(names(s.creators, 3) ? [{ name: 'Created by', value: names(s.creators, 3), inline: true }] : []),
                ...(names(s.cast, 5) ? [{ name: 'Starring', value: names(s.cast, 5), inline: true }] : []),
            ],
            footer: `Looked up by rival AI (${viaName(s)}) · check the page for anything important`,
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ books (Open Library) */
const book = {
    name: 'book', aliases: ['books', 'novel'], module: 'Lookups', dmSafe: true,
    description: 'Any book: author, year, pages and rating',
    usage: 'search book <title or author>',
    examples: ['book dune', 'book the hobbit'],
    execute: async (ctx) => {
        const q = needQuery(ctx, 'book', 'book dune');
        const b = await remember(`bounty:book:${keyOf(q)}`, 86_400, async () => {
            const fields = 'key,title,author_name,first_publish_year,number_of_pages_median,cover_i,subject,ratings_average,ratings_count,edition_count';
            const doc = (await getJson(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=1&fields=${fields}`, 'Open Library', { timeoutMs: 12_000 }))?.docs?.[0];
            if (!doc)
                return null;
            // The work page has the blurb; a slow answer just means no blurb.
            const work = await getJson(`https://openlibrary.org${doc.key}.json`, 'Open Library', { timeoutMs: 5000 }).catch(() => null);
            const about = typeof work?.description === 'string' ? work.description : work?.description?.value ?? '';
            return { ...doc, about: about.replace(/\r/g, '').split(/\n-{3,}|\n\(\[source\]/)[0] };
        });
        if (!b)
            throw new NotFoundError(`Open Library has no book matching \`${q.slice(0, 40)}\`.`);
        const seen = new Set();
        b.subjects = (b.subject ?? []).filter((x) => x.length <= 30 && !x.includes(',') && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).slice(0, 5);
        return ctx.send({
            title: `${b.title}`,
            url: `https://openlibrary.org${b.key}`,
            description: [b.author_name?.length ? `by **${b.author_name.slice(0, 3).join(', ')}**` : null, clip(b.about, 500) || null].filter(Boolean).join('\n\n'),
            thumbnail: b.cover_i ? `https://covers.openlibrary.org/b/id/${b.cover_i}-L.jpg` : undefined,
            fields: [
                ...(b.first_publish_year ? [{ name: 'First published', value: String(b.first_publish_year), inline: true }] : []),
                ...(b.number_of_pages_median ? [{ name: 'Pages', value: count(b.number_of_pages_median), inline: true }] : []),
                ...(b.ratings_average ? [{ name: 'Rating', value: `${b.ratings_average.toFixed(1)} / 5 (${count(b.ratings_count ?? 0)})`, inline: true }] : []),
                ...(b.edition_count ? [{ name: 'Editions', value: count(b.edition_count), inline: true }] : []),
                ...(b.subjects.length ? [{ name: 'Genres', value: b.subjects.join(', ') }] : []),
            ],
            footer: 'Open Library',
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ recipes (TheMealDB) */
const recipe = {
    name: 'recipe', aliases: ['meal', 'cook', 'food'], module: 'Lookups', dmSafe: true,
    description: 'A recipe for any dish, or a random one',
    usage: 'search recipe [dish]',
    examples: ['recipe lasagne', 'recipe'],
    execute: async (ctx) => {
        const q = ctx.rest().slice(0, 60);
        const meal = q
            ? await remember(`bounty:meal:${keyOf(q)}`, 86_400, async () => (await getJson(`https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(q)}`, 'TheMealDB'))?.meals?.[0] ?? null)
            : (await getJson('https://www.themealdb.com/api/json/v1/1/random.php', 'TheMealDB'))?.meals?.[0];
        if (!meal)
            throw new NotFoundError(`No recipe for \`${q.slice(0, 40)}\`. Try one word, like \`recipe curry\`.`);
        const ingredients = [];
        for (let i = 1; i <= 20; i += 1) {
            const what = meal[`strIngredient${i}`]?.trim();
            if (what)
                ingredients.push(`${meal[`strMeasure${i}`]?.trim() ?? ''} ${what}`.trim());
        }
        const steps = String(meal.strInstructions ?? '').replace(/\r/g, '').replace(/\n{2,}/g, '\n').trim();
        return ctx.send({
            title: `${meal.strMeal}`,
            url: meal.strSource || `https://www.themealdb.com/meal/${meal.idMeal}`,
            description: [meal.strCategory, meal.strArea].filter((x) => x && x !== 'Unknown').join(' · ') || undefined,
            thumbnail: meal.strMealThumb ?? undefined,
            fields: [
                { name: `Ingredients (${ingredients.length})`, value: clip(ingredients.map((x) => `• ${x}`).join('\n'), 900) },
                { name: 'Method', value: clip(steps, 900) },
                ...(meal.strYoutube ? [{ name: 'Video', value: `[Watch on YouTube](${meal.strYoutube})`, inline: true }] : []),
            ],
            footer: 'TheMealDB',
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ pokémon (PokéAPI) */
/** The colours the games use for each type. */
const TYPE_COLOURS = {
    normal: 0xa8a77a, fire: 0xee8130, water: 0x6390f0, electric: 0xf7d02c, grass: 0x7ac74c, ice: 0x96d9d6,
    fighting: 0xc22e28, poison: 0xa33ea1, ground: 0xe2bf65, flying: 0xa98ff3, psychic: 0xf95587, bug: 0xa6b91a,
    rock: 0xb6a136, ghost: 0x735797, dragon: 0x6f35fc, dark: 0x705746, steel: 0xb7b7ce, fairy: 0xd685ad,
};
const STAT_NAMES = { hp: 'HP', attack: 'Attack', defense: 'Defense', 'special-attack': 'Sp. Atk', 'special-defense': 'Sp. Def', speed: 'Speed' };
const pokemon = {
    name: 'pokemon', aliases: ['pokedex', 'dex', 'poke'], module: 'Lookups', dmSafe: true,
    description: 'Pokédex entry for any Pokémon, by name or number',
    usage: 'search pokemon [name or number]',
    examples: ['pokemon pikachu', 'pokemon 6', 'pokemon'],
    execute: async (ctx) => {
        const raw = ctx.rest().toLowerCase().trim().replace(/[\s.']+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/^#?0*(?=\d)/, '');
        const id = raw || String(1 + Math.floor(Math.random() * 1025));
        const p = await remember(`bounty:pokemon:${id}`, 604_800, async () => {
            const mon = await getJson(`https://pokeapi.co/api/v2/pokemon/${encodeURIComponent(id)}`, 'PokéAPI', { timeoutMs: 12_000 });
            if (!mon)
                return null;
            const species = await getJson(mon.species.url, 'PokéAPI', { timeoutMs: 8000 }).catch(() => null);
            const flavour = species?.flavor_text_entries?.filter((f) => f.language.name === 'en').pop()?.flavor_text ?? '';
            return {
                id: mon.id, name: species?.names?.find((n) => n.language.name === 'en')?.name ?? title(mon.name),
                types: mon.types.map((t) => t.type.name), height: mon.height, weight: mon.weight,
                abilities: mon.abilities.map((a) => `${title(a.ability.name)}${a.is_hidden ? ' (hidden)' : ''}`),
                stats: mon.stats.map((s) => [s.stat.name, s.base_stat]),
                art: mon.sprites?.other?.['official-artwork']?.front_default ?? mon.sprites?.front_default ?? null,
                genus: species?.genera?.find((g) => g.language.name === 'en')?.genus ?? null,
                flavour: flavour.replace(/[\n\f\r­]+/g, ' ').replace(/\s{2,}/g, ' ').trim(),
                legendary: Boolean(species?.is_legendary), mythical: Boolean(species?.is_mythical),
            };
        });
        if (!p)
            throw new NotFoundError(`No Pokémon called \`${ctx.rest().slice(0, 30)}\`. Check the spelling, or use its number.`);
        const total = p.stats.reduce((n, [, v]) => n + v, 0);
        return ctx.send({
            title: `#${String(p.id).padStart(4, '0')} ${p.name}`,
            url: `https://www.pokemon.com/us/pokedex/${p.id}`,
            color: TYPE_COLOURS[p.types[0]],
            description: [[p.genus, p.legendary ? 'Legendary' : p.mythical ? 'Mythical' : null].filter(Boolean).join(' · ') || null,
                p.flavour ? `*${p.flavour}*` : null].filter(Boolean).join('\n'),
            thumbnail: p.art ?? undefined,
            fields: [
                { name: 'Type', value: p.types.map(title).join(' / '), inline: true },
                { name: 'Height', value: `${(p.height / 10).toFixed(1)} m`, inline: true },
                { name: 'Weight', value: `${(p.weight / 10).toFixed(1)} kg`, inline: true },
                { name: 'Abilities', value: p.abilities.join(', ') },
                { name: `Base stats · ${total}`, value: p.stats.map(([n, v]) => `\`${(STAT_NAMES[n] ?? n).padEnd(7)} ${String(v).padStart(3)}\` ${progressBar(Math.min(v / 180, 1), 10)}`).join('\n') },
            ],
            footer: 'PokéAPI',
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ steam */
const steam = {
    name: 'steam', aliases: ['steamgame'], module: 'Lookups', dmSafe: true,
    description: 'Price, reviews and release date of any Steam game',
    usage: 'search steam <game>',
    examples: ['steam portal 2', 'steam elden ring'],
    execute: async (ctx) => {
        const q = needQuery(ctx, 'game', 'steam portal 2');
        const g = await remember(`bounty:steam:${keyOf(q)}`, 3600, async () => {
            const hit = (await getJson(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(q)}&l=english&cc=US`, 'Steam'))?.items?.[0];
            if (!hit)
                return null;
            const app = (await getJson(`https://store.steampowered.com/api/appdetails?appids=${hit.id}&cc=us&l=english`, 'Steam'))?.[hit.id]?.data;
            if (!app)
                return null;
            return {
                id: hit.id, name: app.name, about: app.short_description, image: app.header_image, free: app.is_free,
                price: app.price_overview ? { now: app.price_overview.final_formatted, was: app.price_overview.initial_formatted, off: app.price_overview.discount_percent } : null,
                released: app.release_date?.coming_soon ? 'Coming soon' : app.release_date?.date ?? null,
                developers: app.developers ?? [], genres: (app.genres ?? []).map((x) => x.description),
                reviews: app.recommendations?.total ?? null, metacritic: app.metacritic?.score ?? null,
                platforms: Object.entries(app.platforms ?? {}).filter(([, on]) => on).map(([k]) => (k === 'mac' ? 'macOS' : title(k))),
                adult: Number(app.required_age) >= 18,
            };
        });
        if (!g)
            throw new NotFoundError(`Steam has no game matching \`${q.slice(0, 40)}\`.`);
        const price = g.free ? 'Free to play' : g.price ? (g.price.off ? `~~${g.price.was}~~ **${g.price.now}** (-${g.price.off}%)` : g.price.now) : 'Not for sale';
        return ctx.send({
            title: `${g.name}`,
            url: `https://store.steampowered.com/app/${g.id}`,
            description: clip(stripHtml(g.about), 400) || undefined,
            // A mature game's store art stays behind the link rather than in the channel.
            image: g.adult ? undefined : g.image,
            fields: [
                { name: 'Price', value: price, inline: true },
                ...(g.released ? [{ name: 'Released', value: g.released, inline: true }] : []),
                ...(g.metacritic ? [{ name: 'Metacritic', value: String(g.metacritic), inline: true }] : []),
                ...(g.reviews ? [{ name: 'Reviews', value: count(g.reviews), inline: true }] : []),
                ...(g.developers.length ? [{ name: 'Developer', value: g.developers.slice(0, 2).join(', '), inline: true }] : []),
                ...(g.platforms.length ? [{ name: 'Platforms', value: g.platforms.join(', '), inline: true }] : []),
                ...(g.genres.length ? [{ name: 'Genres', value: g.genres.slice(0, 5).join(', ') }] : []),
            ],
            footer: 'Steam · US prices',
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ npm & PyPI */
const npm = {
    name: 'npm', aliases: ['node'], module: 'Lookups', dmSafe: true,
    description: 'An npm package: version, downloads and links',
    usage: 'search npm <package>',
    examples: ['npm discord.js', 'npm @discordjs/voice'],
    execute: async (ctx) => {
        const name = ctx.args[0]?.toLowerCase();
        if (!name || !/^(@[a-z0-9._~-]+\/)?[a-z0-9._~-]+$/.test(name))
            throw new UsageError('Give an npm package name, like `discord.js`.');
        const pkg = await remember(`bounty:npm:${name}`, 3600, async () => {
            const [latest, downloads] = await Promise.all([
                getJson(`https://registry.npmjs.org/${name.replace('/', '%2f')}/latest`, 'npm'),
                getJson(`https://api.npmjs.org/downloads/point/last-week/${name}`, 'npm').catch(() => null),
            ]);
            return latest && { ...latest, weekly: downloads?.downloads ?? null };
        });
        if (!pkg?.name)
            throw new NotFoundError(`npm has no package called \`${name}\`.`);
        const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
        const repoUrl = repo?.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/\.git$/, '');
        return ctx.send({
            title: `${pkg.name}@${pkg.version}`,
            url: `https://www.npmjs.com/package/${pkg.name}`,
            description: pkg.description ? clip(pkg.description, 300) : undefined,
            fields: [
                ...(pkg.weekly != null ? [{ name: 'Weekly downloads', value: count(pkg.weekly), inline: true }] : []),
                ...(pkg.license ? [{ name: 'License', value: String(pkg.license), inline: true }] : []),
                { name: 'Dependencies', value: String(Object.keys(pkg.dependencies ?? {}).length), inline: true },
                ...(pkg.homepage ? [{ name: 'Homepage', value: pkg.homepage.slice(0, 200) }] : []),
                ...(/^https:\/\//.test(repoUrl ?? '') ? [{ name: 'Repository', value: repoUrl.slice(0, 200) }] : []),
            ],
            footer: 'npm',
            timestamp: false,
        });
    },
};
const pypi = {
    name: 'pypi', aliases: ['pip', 'python'], module: 'Lookups', dmSafe: true,
    description: 'A Python package from PyPI: version, summary and links',
    usage: 'search pypi <package>',
    examples: ['pypi requests'],
    execute: async (ctx) => {
        const name = ctx.args[0]?.toLowerCase();
        if (!name || !/^[a-z0-9._-]+$/.test(name))
            throw new UsageError('Give a PyPI package name, like `requests`.');
        const info = await remember(`bounty:pypi:${name}`, 3600, async () => {
            const data = await getJson(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, 'PyPI', { timeoutMs: 10_000 });
            if (!data?.info)
                return null;
            const i = data.info;
            const released = data.urls?.[0]?.upload_time_iso_8601 ?? null;
            return { name: i.name, version: i.version, summary: i.summary, author: i.author || i.maintainer || i.author_email?.split('<')[0]?.trim() || null,
                license: i.license_expression || (i.license && i.license.length < 40 ? i.license : null), python: i.requires_python || null,
                url: i.package_url, home: i.project_urls?.Homepage ?? i.project_urls?.Source ?? i.home_page ?? null, released };
        });
        if (!info)
            throw new NotFoundError(`PyPI has no package called \`${name}\`.`);
        return ctx.send({
            title: `${info.name} ${info.version}`,
            url: info.url,
            description: info.summary ? clip(info.summary, 300) : undefined,
            fields: [
                ...(info.author ? [{ name: 'Author', value: info.author.slice(0, 80), inline: true }] : []),
                ...(info.license ? [{ name: 'License', value: info.license, inline: true }] : []),
                ...(info.python ? [{ name: 'Requires Python', value: `\`${info.python}\``, inline: true }] : []),
                ...(info.released ? [{ name: 'Released', value: ts(new Date(info.released), 'D'), inline: true }] : []),
                ...(info.home ? [{ name: 'Homepage', value: info.home.slice(0, 200) }] : []),
            ],
            footer: 'PyPI',
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ xkcd */
const xkcd = {
    name: 'xkcd', aliases: ['comic'], module: 'Lookups', dmSafe: true,
    description: 'An xkcd comic: the latest, a number, or random',
    usage: 'search xkcd [comic]',
    optionHints: { comic: 'A comic number, random, or empty for the latest' },
    examples: ['xkcd', 'xkcd 327', 'xkcd random'],
    execute: async (ctx) => {
        const arg = (ctx.args[0] ?? '').toLowerCase();
        const latest = await remember('bounty:xkcd:latest', 3600, () => getJson('https://xkcd.com/info.0.json', 'xkcd'));
        let num = latest.num;
        if (arg === 'random' || arg === 'r')
            num = 1 + Math.floor(Math.random() * latest.num);
        else if (/^\d+$/.test(arg))
            num = Number(arg);
        else if (arg)
            throw new UsageError('Give a comic number, `random`, or nothing for the latest.');
        if (num < 1 || num > latest.num || num === 404)
            throw new NotFoundError(`There is no xkcd #${num}. The latest is #${latest.num}.`);
        const c = num === latest.num ? latest : await remember(`bounty:xkcd:${num}`, 604_800, () => getJson(`https://xkcd.com/${num}/info.0.json`, 'xkcd'));
        return ctx.send({
            title: `xkcd #${c.num}: ${c.safe_title}`,
            url: `https://xkcd.com/${c.num}`,
            description: `-# ${c.alt}`.slice(0, 1000),
            image: c.img,
            footer: `xkcd · ${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`,
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ google */
/**
 * Google web results (hesis, 2026-11-23, after seize's `,google`): the query as the heading, then each
 * result as its linked title in a quote with the snippet under it, and a button for the full results
 * page. Uses Google's own Custom Search JSON API with the keys autopost already reads
 * (GOOGLE_API_KEY, GOOGLE_CSE_ID); SafeSearch is on unless the channel is age-restricted.
 */
const plain = (s, max) => clip(String(s ?? '').replace(/\s+/g, ' ').replace(/[*_`~|\\]/g, '').trim(), max);
const google = {
    name: 'google', aliases: ['g', 'web', 'websearch'], module: 'Lookups', dmSafe: true,
    description: 'Search the web with Google',
    usage: 'search google <query>',
    examples: ['google apple', 'google how long to boil an egg'],
    cooldown: { uses: 3, windowMs: 10_000 },
    execute: async (ctx) => {
        const q = ctx.rest().trim().slice(0, 200);
        if (!q)
            throw new UsageError('What should I search for?', 'Like `google apple`.');
        const apiKey = needKey('Google search', 'GOOGLE_API_KEY');
        const cx = needKey('Google search', 'GOOGLE_CSE_ID', 'GOOGLE_CSE');
        const safe = ctx.channel?.nsfw ? 'off' : 'active';
        const data = await remember(`bounty:google:${safe}:${keyOf(q)}`, 1800, () => getJson(`https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(apiKey)}&cx=${encodeURIComponent(cx)}&q=${encodeURIComponent(q)}&num=6&safe=${safe}`, 'Google'));
        const items = (data?.items ?? []).filter((i) => /^https?:\/\//.test(i.link ?? '')).slice(0, 5);
        if (!items.length)
            throw new NotFoundError(`Google found nothing for **${plain(q, 80)}**.`);
        const container = new ContainerBuilder()
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${plain(q, 120)}`))
            .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(items.map((i) => `> **[${plain(i.title, 90).replace(/[[\]]/g, '')}](${i.link})**\n${plain(i.snippet, 230)}`).join('\n')));
        const total = Number(data?.searchInformation?.totalResults ?? 0);
        if (total)
            container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# About ${count(total)} results · Google`));
        container.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('More on Google').setURL(`https://www.google.com/search?q=${encodeURIComponent(q)}${safe === 'active' ? '&safe=active' : ''}`)));
        return ctx.send({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    },
};

/* ------------------------------------------------------------ the parent */
const children = [google, wiki, media('ANIME'), media('MANGA'), tv, book, recipe, pokemon, steam, npm, pypi, xkcd];
export const search = defineCommand({
    name: 'search',
    aliases: ['find'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Search Google, Wikipedia, anime, TV, books, recipes, Pokémon, Steam and more',
    subcommands: Object.fromEntries(children.map((c) => [c.name, c])),
});

addShortcuts({
    google: 'search google', g: 'search google', websearch: 'search google',
    wiki: 'search wiki', wikipedia: 'search wiki',
    anime: 'search anime', manga: 'search manga', manhwa: 'search manga',
    tv: 'search tv', tvshow: 'search tv', series: 'search tv',
    book: 'search book', books: 'search book',
    recipe: 'search recipe', meal: 'search recipe', cook: 'search recipe',
    pokemon: 'search pokemon', pokedex: 'search pokemon', dex: 'search pokemon',
    steam: 'search steam', steamgame: 'search steam',
    npm: 'search npm', pypi: 'search pypi', pip: 'search pypi',
    xkcd: 'search xkcd',
});
