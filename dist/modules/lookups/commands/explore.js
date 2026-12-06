/**
 * Explore: quick lookups from free public APIs (no keys).
 *
 *   ,explore animals cat              ,explore anime search frieren
 *   ,explore minecraft server hypixel.net   ,explore words rhymes orange
 *   ,explore packages npm discord.js  ,explore numbers year 1969
 *   ,explore time tokyo
 *
 * Every call has a timeout and names the service when it is down (core/http.js).
 */
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UsageError } from '../../../core/errors.js';
import { getJson, stripHtml, clip } from '../../../core/http.js';

const q = (ctx, what) => {
    const t = ctx.args.join(' ').trim();
    if (!t)
        throw new UsageError(`Give ${what}.`);
    return t;
};
const enc = encodeURIComponent;
const n = (v) => Number(v ?? 0).toLocaleString('en-GB');

/* ---------------------------------------------------------------- animals */
const ANIMALS = [
    ['cat', 'A random cat picture', async () => (await getJson('https://api.thecatapi.com/v1/images/search', 'TheCatAPI'))?.[0]?.url],
    ['dog', 'A random dog (or a breed)', async (ctx) => {
        const breed = ctx.args.join('/').toLowerCase().replace(/[^a-z/]/g, '');
        const r = await getJson(breed ? `https://dog.ceo/api/breed/${breed}/images/random` : 'https://dog.ceo/api/breeds/image/random', 'Dog CEO');
        if (!r?.message || r.status !== 'success')
            throw new NotFoundError(`No dog breed called “${breed}”. Try husky, corgi or retriever/golden.`);
        return r.message;
    }, '[breed]'],
    ['fox', 'A random fox picture', async () => (await getJson('https://randomfox.ca/floof/', 'RandomFox'))?.image],
    ['duck', 'A random duck picture', async () => (await getJson('https://random-d.uk/api/v2/random', 'random-d.uk'))?.url],
    ['bunny', 'A random bunny gif', async () => (await getJson('https://api.bunnies.io/v2/loop/random/?media=gif', 'bunnies.io'))?.media?.gif],
    ['shiba', 'A random shiba inu', async () => (await getJson('https://dog.ceo/api/breed/shiba/images/random', 'Dog CEO'))?.message],
    ['husky', 'A random husky', async () => (await getJson('https://dog.ceo/api/breed/husky/images/random', 'Dog CEO'))?.message],
];
const FACTS = [
    ['catfact', 'A random cat fact', async () => (await getJson('https://catfact.ninja/fact', 'catfact.ninja'))?.fact],
    ['dogfact', 'A random dog fact', async () => (await getJson('https://dogapi.dog/api/v2/facts', 'Dog API'))?.data?.[0]?.attributes?.body],
];

/* ------------------------------------------------------------------- anime */
const jikan = (path) => getJson(`https://api.jikan.moe/v4/${path}`, 'MyAnimeList (Jikan)');
const animeCard = (a, kind = 'anime') => ({
    title: a.title_english || a.title,
    url: a.url,
    thumbnail: a.images?.jpg?.large_image_url ?? a.images?.jpg?.image_url,
    description: clip(stripHtml(a.synopsis ?? a.about ?? 'No synopsis.'), 600),
    fields: [
        a.score ? { name: 'Score', value: `${a.score} / 10`, inline: true } : null,
        a.episodes ? { name: 'Episodes', value: String(a.episodes), inline: true } : null,
        a.chapters ? { name: 'Chapters', value: String(a.chapters), inline: true } : null,
        a.status ? { name: 'Status', value: a.status, inline: true } : null,
        a.year || a.aired?.prop?.from?.year ? { name: 'Year', value: String(a.year ?? a.aired.prop.from.year), inline: true } : null,
        a.genres?.length ? { name: 'Genres', value: a.genres.map((g) => g.name).slice(0, 5).join(', '), inline: true } : null,
        a.favorites && kind === 'character' ? { name: 'Favourites', value: n(a.favorites), inline: true } : null,
    ].filter(Boolean),
    footer: 'MyAnimeList via Jikan',
});
const ANIME = [
    ['search', 'Look up an anime', '<title>', async (ctx) => { const r = (await jikan(`anime?q=${enc(q(ctx, 'a title'))}&limit=1&sfw=true`))?.data?.[0]; if (!r) throw new NotFoundError('No anime found.'); return animeCard(r); }],
    ['manga', 'Look up a manga', '<title>', async (ctx) => { const r = (await jikan(`manga?q=${enc(q(ctx, 'a title'))}&limit=1&sfw=true`))?.data?.[0]; if (!r) throw new NotFoundError('No manga found.'); return animeCard(r, 'manga'); }],
    ['character', 'Look up an anime character', '<name>', async (ctx) => { const r = (await jikan(`characters?q=${enc(q(ctx, 'a name'))}&limit=1&order_by=favorites&sort=desc`))?.data?.[0]; if (!r) throw new NotFoundError('No character found.'); return { ...animeCard({ ...r, title: r.name }, 'character'), title: r.name }; }],
    ['top', 'Top-rated anime right now', null, async () => { const list = (await jikan('top/anime?limit=10&filter=bypopularity'))?.data ?? []; return { title: 'Top anime', description: list.map((a, i) => `**${i + 1}.** [${a.title_english || a.title}](${a.url}) · ${a.score ?? '?'}★`).join('\n'), footer: 'MyAnimeList via Jikan' }; }],
    ['season', 'Airing this season', null, async () => { const list = (await jikan('seasons/now?limit=10&sfw=true'))?.data ?? []; return { title: 'This season', description: list.map((a) => `• [${a.title_english || a.title}](${a.url})${a.score ? ` · ${a.score}★` : ''}`).join('\n'), footer: 'MyAnimeList via Jikan' }; }],
    ['random', 'A random anime', null, async () => { const r = (await jikan('random/anime'))?.data; if (!r) throw new NotFoundError('Try again.'); return animeCard(r); }],
];

/* --------------------------------------------------------------- minecraft */
const mcStatus = (edition) => async (ctx) => {
    const host = q(ctx, 'a server address').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!/^[a-z0-9.-]+(:\d{1,5})?$/.test(host))
        throw new UsageError('Give a server address like play.hypixel.net');
    const r = await getJson(`https://api.mcsrvstat.us/${edition === 'bedrock' ? 'bedrock/' : ''}3/${enc(host)}`, 'mcsrvstat.us');
    if (!r?.online)
        return { title: `${host} is offline`, description: 'The server did not answer a status ping.', tone: 'warn' };
    return {
        title: `${host} is online`,
        thumbnail: edition === 'java' ? `https://api.mcsrvstat.us/icon/${enc(host)}` : undefined,
        description: (r.motd?.clean ?? []).join('\n').slice(0, 300) || 'No MOTD.',
        fields: [
            { name: 'Players', value: `${n(r.players?.online)} / ${n(r.players?.max)}`, inline: true },
            { name: 'Version', value: String(r.version ?? 'unknown').slice(0, 60), inline: true },
            r.ip ? { name: 'IP', value: `${r.ip}:${r.port}`, inline: true } : null,
        ].filter(Boolean),
    };
};
const mojang = async (name) => {
    if (!/^[A-Za-z0-9_]{2,16}$/.test(name))
        throw new UsageError('Minecraft names are 2 to 16 letters, numbers or underscores.');
    const r = await getJson(`https://api.mojang.com/users/profiles/minecraft/${enc(name)}`, 'Mojang');
    if (!r?.id)
        throw new NotFoundError(`No Minecraft account called ${name}.`);
    return r;
};
const MC = [
    ['server', 'Java server status and players', '<address>', mcStatus('java')],
    ['bedrock', 'Bedrock server status', '<address>', mcStatus('bedrock')],
    ['uuid', 'A player’s UUID', '<name>', async (ctx) => { const r = await mojang(q(ctx, 'a name')); const dashed = r.id.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5'); return { title: r.name, description: `UUID: \`${dashed}\``, thumbnail: `https://mc-heads.net/avatar/${r.id}/128` }; }],
    ['skin', 'A player’s skin, full body', '<name>', async (ctx) => { const r = await mojang(q(ctx, 'a name')); return { title: `${r.name}’s skin`, url: `https://namemc.com/profile/${r.name}`, image: `https://mc-heads.net/body/${r.id}/256` }; }],
    ['head', 'A player’s head', '<name>', async (ctx) => { const r = await mojang(q(ctx, 'a name')); return { title: r.name, image: `https://mc-heads.net/avatar/${r.id}/256` }; }],
];

/* ------------------------------------------------------------------- words */
const muse = async (param, ctx, label) => {
    const w = q(ctx, 'a word');
    const list = (await getJson(`https://api.datamuse.com/words?${param}=${enc(w)}&max=30`, 'Datamuse')) ?? [];
    if (!list.length)
        throw new NotFoundError(`No ${label} found for “${w}”.`);
    return { title: `${label[0].toUpperCase()}${label.slice(1)} for “${w}”`, description: list.map((x) => x.word).join(', ').slice(0, 1800) };
};
const WORDS = [
    ['define', 'Dictionary definition', '<word>', async (ctx) => {
        const w = q(ctx, 'a word');
        const r = (await getJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${enc(w)}`, 'Free Dictionary'))?.[0];
        if (!r)
            throw new NotFoundError(`No definition for “${w}”.`);
        const lines = r.meanings.slice(0, 4).map((m) => `*${m.partOfSpeech}*\n${m.definitions.slice(0, 2).map((d, i) => `${i + 1}. ${d.definition}${d.example ? `\n   -# “${d.example}”` : ''}`).join('\n')}`);
        return { title: `${r.word}${r.phonetic ? `  ${r.phonetic}` : ''}`, description: lines.join('\n\n').slice(0, 3500) };
    }],
    ['synonyms', 'Words that mean the same', '<word>', (ctx) => muse('rel_syn', ctx, 'synonyms')],
    ['antonyms', 'Words that mean the opposite', '<word>', (ctx) => muse('rel_ant', ctx, 'antonyms')],
    ['rhymes', 'Words that rhyme', '<word>', (ctx) => muse('rel_rhy', ctx, 'rhymes')],
    ['nearrhymes', 'Words that almost rhyme', '<word>', (ctx) => muse('rel_nry', ctx, 'near rhymes')],
    ['soundslike', 'Words that sound alike', '<word>', (ctx) => muse('sl', ctx, 'sound-alikes')],
    ['related', 'Words with a similar meaning', '<word or phrase>', (ctx) => muse('ml', ctx, 'related words')],
    ['describe', 'Adjectives often used for a noun', '<noun>', (ctx) => muse('rel_jjb', ctx, 'adjectives')],
    ['spell', 'Spelling suggestions', '<word>', (ctx) => muse('sp', ctx, 'spellings')],
];

/* ---------------------------------------------------------------- packages */
const PKG = [
    ['npm', 'An npm package', '<name>', async (ctx) => { const name = q(ctx, 'a package name').toLowerCase(); const r = await getJson(`https://registry.npmjs.org/${name.replace('/', '%2f')}`, 'npm'); if (!r?.name) throw new NotFoundError('No such package on npm.'); const v = r['dist-tags']?.latest; const m = r.versions?.[v] ?? {}; const dl = await getJson(`https://api.npmjs.org/downloads/point/last-week/${name}`, 'npm').catch(() => null); return { title: `${r.name}@${v}`, url: `https://www.npmjs.com/package/${r.name}`, description: clip(r.description ?? '', 400), fields: [{ name: 'Licence', value: String(m.license ?? r.license ?? 'none'), inline: true }, { name: 'Weekly downloads', value: n(dl?.downloads), inline: true }, { name: 'Dependencies', value: String(Object.keys(m.dependencies ?? {}).length), inline: true }, { name: 'Updated', value: r.time?.[v] ? `<t:${Math.floor(new Date(r.time[v]) / 1000)}:R>` : '?', inline: true }] }; }],
    ['pypi', 'A Python package', '<name>', async (ctx) => { const r = await getJson(`https://pypi.org/pypi/${enc(q(ctx, 'a package name'))}/json`, 'PyPI'); if (!r?.info) throw new NotFoundError('No such package on PyPI.'); return { title: `${r.info.name} ${r.info.version}`, url: r.info.package_url, description: clip(r.info.summary ?? '', 400), fields: [{ name: 'Licence', value: clip(r.info.license || 'none', 60), inline: true }, { name: 'Python', value: r.info.requires_python || 'any', inline: true }, { name: 'Author', value: clip(r.info.author || r.info.maintainer || '?', 60), inline: true }] }; }],
    ['crates', 'A Rust crate', '<name>', async (ctx) => { const r = (await getJson(`https://crates.io/api/v1/crates/${enc(q(ctx, 'a crate name'))}`, 'crates.io'))?.crate; if (!r) throw new NotFoundError('No such crate.'); return { title: `${r.name} ${r.max_stable_version ?? r.max_version}`, url: `https://crates.io/crates/${r.name}`, description: clip(r.description ?? '', 400), fields: [{ name: 'Downloads', value: n(r.downloads), inline: true }, { name: 'Recent', value: n(r.recent_downloads), inline: true }] }; }],
    ['rubygems', 'A Ruby gem', '<name>', async (ctx) => { const r = await getJson(`https://rubygems.org/api/v1/gems/${enc(q(ctx, 'a gem name'))}.json`, 'RubyGems'); if (!r?.name) throw new NotFoundError('No such gem.'); return { title: `${r.name} ${r.version}`, url: r.project_uri, description: clip(r.info ?? '', 400), fields: [{ name: 'Downloads', value: n(r.downloads), inline: true }, { name: 'Licence', value: (r.licenses ?? []).join(', ') || 'none', inline: true }] }; }],
    ['docker', 'An official Docker image', '<name>', async (ctx) => { const name = q(ctx, 'an image name').toLowerCase(); const path = name.includes('/') ? name : `library/${name}`; const r = await getJson(`https://hub.docker.com/v2/repositories/${path}`, 'Docker Hub'); if (!r?.name) throw new NotFoundError('No such image.'); return { title: path.replace(/^library\//, ''), url: `https://hub.docker.com/r/${path}`, description: clip(r.description ?? '', 400), fields: [{ name: 'Pulls', value: n(r.pull_count), inline: true }, { name: 'Stars', value: n(r.star_count), inline: true }, { name: 'Updated', value: `<t:${Math.floor(new Date(r.last_updated) / 1000)}:R>`, inline: true }] }; }],
    ['github', 'A GitHub repository', '<owner/repo>', async (ctx) => { const repo = q(ctx, 'owner/repo').replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, ''); if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new UsageError('Give it as owner/repo.'); const r = await getJson(`https://api.github.com/repos/${repo}`, 'GitHub'); if (!r?.full_name) throw new NotFoundError('No such repository.'); return { title: r.full_name, url: r.html_url, thumbnail: r.owner?.avatar_url, description: clip(r.description ?? '', 400), fields: [{ name: 'Stars', value: n(r.stargazers_count), inline: true }, { name: 'Forks', value: n(r.forks_count), inline: true }, { name: 'Issues', value: n(r.open_issues_count), inline: true }, { name: 'Language', value: r.language ?? '?', inline: true }, { name: 'Licence', value: r.license?.spdx_id ?? 'none', inline: true }, { name: 'Updated', value: `<t:${Math.floor(new Date(r.pushed_at) / 1000)}:R>`, inline: true }] }; }],
];

/* ----------------------------------------------------------------- numbers */
const numbers = (type) => async (ctx) => {
    const v = ctx.args[0] ?? 'random';
    if (!/^(random|-?\d+|\d{1,2}\/\d{1,2})$/.test(v))
        throw new UsageError(type === 'date' ? 'Give a date like 7/20 (month/day).' : 'Give a whole number.');
    const res = await fetch(`http://numbersapi.com/${enc(v)}/${type}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!res?.ok)
        throw new UsageError('Numbers API did not answer. Try again in a moment.');
    return { description: `🔢 ${(await res.text()).slice(0, 500)}` };
};
const NUMS = [['trivia', 'A trivia fact about a number', 'trivia'], ['math', 'A maths fact about a number', 'math'], ['year', 'Something that happened in a year', 'year'], ['date', 'Something that happened on a date (m/d)', 'date']];

/* -------------------------------------------------------------------- time */
const CITIES = [
    ['london', 'Europe/London'], ['paris', 'Europe/Paris'], ['berlin', 'Europe/Berlin'], ['madrid', 'Europe/Madrid'], ['moscow', 'Europe/Moscow'],
    ['istanbul', 'Europe/Istanbul'], ['dubai', 'Asia/Dubai'], ['delhi', 'Asia/Kolkata'], ['bangkok', 'Asia/Bangkok'], ['singapore', 'Asia/Singapore'],
    ['hongkong', 'Asia/Hong_Kong'], ['shanghai', 'Asia/Shanghai'], ['seoul', 'Asia/Seoul'], ['tokyo', 'Asia/Tokyo'], ['sydney', 'Australia/Sydney'],
    ['auckland', 'Pacific/Auckland'], ['honolulu', 'Pacific/Honolulu'], ['losangeles', 'America/Los_Angeles'], ['denver', 'America/Denver'], ['chicago', 'America/Chicago'],
    ['newyork', 'America/New_York'], ['toronto', 'America/Toronto'], ['mexicocity', 'America/Mexico_City'], ['saopaulo', 'America/Sao_Paulo'], ['lagos', 'Africa/Lagos'],
];
const nice = (s) => s.replace(/^(newyork|losangeles|hongkong|mexicocity|saopaulo)$/, (m) => ({ newyork: 'New York', losangeles: 'Los Angeles', hongkong: 'Hong Kong', mexicocity: 'Mexico City', saopaulo: 'São Paulo' })[m]).replace(/^\w/, (c) => c.toUpperCase());

/* ---------------------------------------------------------------- assembly */
const leaf = (group, name, description, usage, run, kind = 'card') => [name, {
    name, module: 'Lookups', dmSafe: true, description, usage: `explore ${group} ${name}${usage ? ` ${usage}` : ''}`,
    examples: [`explore ${group} ${name}`],
    cooldown: { uses: 4, windowMs: 15_000, scope: 'user' },
    execute: async (ctx) => {
        const out = await run(ctx);
        if (kind === 'image') {
            if (!out)
                throw new UsageError('The picture service sent nothing back. Try again.');
            return ctx.send({ image: out, description: '​' });
        }
        if (kind === 'text') {
            if (!out)
                throw new UsageError('Nothing came back. Try again.');
            return ctx.send({ description: String(out).slice(0, 1500) });
        }
        return ctx.send(out);
    },
}];

const groups = {
    animals: { name: 'animals', module: 'Lookups', description: 'Random cats, dogs, foxes, ducks and animal facts', subcommands: Object.fromEntries([
        ...ANIMALS.map(([name, d, run, usage]) => leaf('animals', name, d, usage, run, 'image')),
        ...FACTS.map(([name, d, run]) => leaf('animals', name, d, null, run, 'text')),
    ]) },
    anime: { name: 'anime', module: 'Lookups', description: 'Anime, manga and characters from MyAnimeList', subcommands: Object.fromEntries(ANIME.map(([name, d, usage, run]) => leaf('anime', name, d, usage, run))) },
    minecraft: { name: 'minecraft', module: 'Lookups', description: 'Minecraft servers, players and skins', subcommands: Object.fromEntries(MC.map(([name, d, usage, run]) => leaf('minecraft', name, d, usage, run))) },
    words: { name: 'words', module: 'Lookups', description: 'Definitions, synonyms, rhymes and more', subcommands: Object.fromEntries(WORDS.map(([name, d, usage, run]) => leaf('words', name, d, usage, run))) },
    packages: { name: 'packages', module: 'Lookups', description: 'npm, PyPI, crates, gems, Docker and GitHub', subcommands: Object.fromEntries(PKG.map(([name, d, usage, run]) => leaf('packages', name, d, usage, run))) },
    numbers: { name: 'numbers', module: 'Lookups', description: 'Facts about numbers, years and dates', subcommands: Object.fromEntries(NUMS.map(([name, d, type]) => leaf('numbers', name, d, type === 'date' ? '[month_day]' : '[value]', numbers(type)))) },
    time: { name: 'time', module: 'Lookups', description: 'The time right now in 25 big cities', subcommands: Object.fromEntries(CITIES.map(([name, zone]) => leaf('time', name, `The time in ${nice(name)}`, null, async () => {
        const now = new Date();
        const t = now.toLocaleString('en-GB', { timeZone: zone, weekday: 'long', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'long' });
        const off = now.toLocaleString('en-GB', { timeZone: zone, timeZoneName: 'shortOffset' }).split(' ').pop();
        return { title: `🕐 ${nice(name)}`, description: `**${t}**\n-# ${zone} · ${off}` };
    }))) },
};

export const explore = defineCommand({
    name: 'explore',
    aliases: ['ex', 'apis'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Animals, anime, Minecraft, words, packages, number facts and world clocks',
    subcommands: groups,
});
