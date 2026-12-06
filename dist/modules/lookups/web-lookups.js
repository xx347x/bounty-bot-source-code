/**
 * Weather, Urban Dictionary and dictionary definitions.
 * All three use free services that need no API key.
 */
import { lookupCard, tidy } from './lookupcard.js';
import { NotFoundError, UpstreamError, UsageError } from '../../core/errors.js';
import { emoji } from '../../core/emoji.js';
import { addShortcuts } from '../../core/registry.js';
import { remember } from '../../core/cache.js';
import { weatherCommand } from './weather.js';

async function getJson(url, what) {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'bounty-discord-bot' } }).catch(() => null);
    if (!r)
        throw new UpstreamError(`${what} did not answer. Try again in a moment.`);
    if (r.status === 404)
        return null;
    if (!r.ok)
        throw new UpstreamError(`${what} had a problem (${r.status}). Try again in a moment.`);
    return r.json();
}

/* ------------------------------------------------------------ weather */
/** The weather card, its dropdown and its °C / °F switch are in ./weather.js. */
const weather = weatherCommand;

/* ------------------------------------------------------------ urban dictionary */
const clean = (s) => String(s ?? '').replace(/\[([^\]]+)\]/g, '$1').replace(/\r/g, '').trim();
const urban = {
    name: 'urban', aliases: ['ud', 'urbandictionary'], module: 'Lookups', dmSafe: true,
    description: 'Look a word up on Urban Dictionary',
    usage: 'lookup urban <term>',
    execute: async (ctx) => {
        const term = ctx.rest();
        if (!term)
            throw new UsageError('What should I look up?');
        const data = await remember(`bounty:ud:${term.toLowerCase()}`, 3600, () => getJson(`https://api.urbandictionary.com/v0/define?term=${encodeURIComponent(term)}`, 'Urban Dictionary'));
        const top = (data?.list ?? []).sort((a, b) => b.thumbs_up - a.thumbs_up)[0];
        if (!top)
            throw new NotFoundError(`Urban Dictionary has nothing for \`${term.slice(0, 40)}\`.`);
        const def = clean(top.definition);
        const example = clean(top.example);
        const votes = top.thumbs_up || top.thumbs_down ? `${emoji('up')} ${top.thumbs_up.toLocaleString('en-GB')}  ${emoji('down')} ${top.thumbs_down.toLocaleString('en-GB')}` : null;
        return ctx.send(lookupCard({
            ctx, platform: { key: 'urban', label: 'Urban Dictionary', icon: 'book' }, title: top.word, url: top.permalink,
            subtitle: `by **${tidy(top.author || 'anonymous', 60)}**${votes ? ` · ${votes}` : ''}`,
            body: [def.length > 900 ? `${def.slice(0, 900)}…` : def, example ? `\n-# Example\n*${example.slice(0, 500)}*` : ''].filter(Boolean).join('\n'),
            footnote: 'User-written, may be crude',
        }));
    },
};

/* ------------------------------------------------------------ dictionary */
const stripHtml = (h) => String(h ?? '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
/** Free Dictionary API: rich, but sometimes down. */
async function fromDictionaryApi(word) {
    const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, { signal: AbortSignal.timeout(4000) }).catch(() => null);
    if (!r?.ok)
        return null;
    const entry = (await r.json().catch(() => null))?.[0];
    if (!entry)
        return null;
    return {
        word: entry.word,
        phonetic: entry.phonetic ?? entry.phonetics?.find((p) => p.text)?.text ?? null,
        meanings: entry.meanings.map((m) => ({ pos: m.partOfSpeech, defs: m.definitions.map((d) => ({ text: d.definition, example: d.example })) })),
        synonyms: [...new Set(entry.meanings.flatMap((m) => m.synonyms ?? []))],
        source: 'Free Dictionary API',
    };
}
/** Wiktionary's REST API: the backup, and it knows far more words. */
async function fromWiktionary(word) {
    const r = await fetch(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`, { signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'bounty-discord-bot' } }).catch(() => null);
    if (!r?.ok)
        return null;
    const en = (await r.json().catch(() => null))?.en;
    if (!en?.length)
        return null;
    return {
        word,
        phonetic: null,
        meanings: en.map((m) => ({ pos: m.partOfSpeech, defs: (m.definitions ?? []).map((d) => ({ text: stripHtml(d.definition), example: d.examples?.[0] ? stripHtml(d.examples[0]) : null })).filter((d) => d.text) })).filter((m) => m.defs.length),
        synonyms: [],
        source: 'Wiktionary',
    };
}
const define = {
    name: 'define', aliases: ['dictionary', 'meaning', 'dict'], module: 'Lookups', dmSafe: true,
    description: 'The real dictionary definition of an English word',
    usage: 'lookup define <word>',
    execute: async (ctx) => {
        const word = ctx.args[0]?.toLowerCase();
        if (!word)
            throw new UsageError('Which word?');
        const entry = await remember(`bounty:dict:${word}`, 86_400, async () => (await fromDictionaryApi(word)) ?? (await fromWiktionary(word)));
        if (!entry)
            throw new NotFoundError(`No definition found for \`${word.slice(0, 40)}\`. Try ${ctx.guildConfig.prefix}urban ${word}.`);
        const body = entry.meanings.slice(0, 4).map((m) => `**${m.pos}**\n${m.defs.slice(0, 3).map((d, i) => `\`${i + 1}\` ${d.text}${d.example ? `\n-# “${d.example}”` : ''}`).join('\n')}`).join('\n\n').slice(0, 2400);
        return ctx.send(lookupCard({
            ctx, platform: { key: 'dictionary', label: 'the dictionary', icon: 'book' }, title: entry.word,
            subtitle: entry.phonetic ? `*${tidy(entry.phonetic, 60)}*` : null,
            body, details: entry.synonyms.length ? [['Similar', entry.synonyms.slice(0, 8).join(', ')]] : [],
            footnote: entry.source ? tidy(entry.source, 120) : null, button: false,
        }));
    },
};

export const lookupExtraSubcommands = { weather, urban, define };
addShortcuts({ weather: 'lookup weather', forecast: 'lookup weather', urban: 'lookup urban', ud: 'lookup urban', define: 'lookup define', dictionary: 'lookup define', meaning: 'lookup define' });
