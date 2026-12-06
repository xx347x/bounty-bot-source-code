/**
 * Song lyrics, from LRCLIB (lrclib.net): free, no key, and it can match on
 * artist, title and length, which is exactly what Lavalink knows about a track.
 *
 * YouTube titles are noisy ("Artist - Song (Official Video) [4K]", channels
 * named "Artist - Topic" or "ArtistVEVO"), so the title is tidied first and,
 * if the exact lookup misses, a looser search is tried.
 */
import { ContainerBuilder, MessageFlags, SectionBuilder, TextDisplayBuilder, ThumbnailBuilder } from 'discord.js';
import { emoji, iconAccent } from '../../core/emoji.js';
import { PALETTE } from '../../core/branding.js';
import { parseLrc, plainLine, splitLong } from './livelyrics.js';
import { albumCover } from './player-card.js';

const API = 'https://lrclib.net/api';
const HEADERS = { 'User-Agent': 'bounty-discord-bot (https://rival.cx)' };
/**
 * Room for the words in one Components V2 message: Discord allows 4000 characters of text in all, which leaves space
 * for the quote mark and the song's name. Longer lyrics carry on in the next message instead of being cut.
 */
const PAGE_TEXT = 3800;
/** "artist|title" → result (or null for "none found"), so a replayed song is one request. */
const found = new Map();

const NOISE = /\s*[([](?:[^)\]]*\b(?:official|video|audio|lyrics?|visuali[sz]er|hd|hq|4k|mv|m\/v|music video|clip|explicit|remaster(?:ed)?|live|performance)\b[^)\]]*)[)\]]/gi;
const FEAT = /\s*[([]?\b(?:ft|feat|featuring)\.?\s[^)\]]*[)\]]?/gi;
/** "Song (Official Video) [4K] ft. Someone" → "Song". */
const tidyTitle = (title) => String(title ?? '').replace(NOISE, '').replace(FEAT, '').replace(/\s{2,}/g, ' ').trim();
/** "Artist - Topic", "ArtistVEVO", "Artist Official" → "Artist". */
const tidyArtist = (author) => String(author ?? '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').replace(/\s+official$/i, '').trim();

/**
 * What to look up for a track. A title like "Artist - Song" names the artist
 * better than the channel that uploaded it, so that wins when present.
 */
export function songOf(info) {
    let title = tidyTitle(info?.title);
    let artist = tidyArtist(info?.author);
    const dash = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (dash) {
        artist = dash[1].trim();
        title = tidyTitle(dash[2]);
    }
    return { title, artist, seconds: info?.length ? Math.round(info.length / 1000) : null };
}

/**
 * One LRCLIB request. It answers 404 for an unknown song and 503 for a search
 * with no results, so any refusal means "nothing"; only a network failure throws.
 */
const get = async (path, params) => {
    const res = await fetch(`${API}${path}?${new URLSearchParams(params)}`, { headers: HEADERS, signal: AbortSignal.timeout(6000) });
    return res.ok ? res.json() : null;
};
/** Synced lyrics without their [mm:ss.xx] stamps, for songs that only have those. */
const unstamp = (synced) => String(synced ?? '').replace(/^\[[\d:.]+\]\s?/gm, '').trim();
/** Anyone can submit to LRCLIB, so a few entries are junk ("probe", "test"). */
const usable = (row) => Boolean(row && (row.instrumental || (row.plainLyrics ?? unstamp(row.syncedLyrics)).trim().length >= 40));
/**
 * The best search hit: real lyrics, and the closest in length to the song
 * playing. With no song to measure against (a typed search), the version
 * people submitted most often wins: that is the original, not a cover.
 */
const best = (rows, seconds) => {
    const good = (Array.isArray(rows) ? rows : []).filter(usable);
    if (seconds) {
        good.sort((a, b) => Math.abs((a.duration ?? 0) - seconds) - Math.abs((b.duration ?? 0) - seconds));
        // A timed version within a few seconds of the closest one wins, so the card can follow the song.
        const closest = good[0];
        const timed = closest && good.find((r) => r.syncedLyrics && Math.abs((r.duration ?? 0) - (closest.duration ?? 0)) <= 3);
        return timed ?? closest ?? null;
    }
    const groups = new Map();
    for (const row of good) {
        const key = `${row.artistName}|${row.trackName}`.toLowerCase();
        groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    return [...groups.values()].sort((a, b) => b.length - a.length)[0]?.[0] ?? null;
};

/**
 * Finds lyrics for `{ title, artist, seconds }`, or for a free-text `query`.
 * Resolves to `{ title, artist, text, instrumental, synced }`, or null when LRCLIB has
 * nothing. Throws only when LRCLIB cannot be reached at all.
 */
export async function findLyrics({ title, artist, seconds, query }) {
    const key = query ? `q|${query.toLowerCase()}` : `${artist}|${title}`.toLowerCase();
    if (found.has(key))
        return found.get(key);
    let row = null;
    if (!query && title && artist) {
        row = await get('/get', { track_name: title, artist_name: artist, ...(seconds ? { duration: String(seconds) } : {}) });
        if (!usable(row) || (!row.syncedLyrics && !row.instrumental)) {
            const better = best(await get('/search', { track_name: title, artist_name: artist }), seconds);
            if (usable(better) && (!usable(row) || better.syncedLyrics))
                row = better;
        }
    }
    if (!usable(row))
        row = best(await get('/search', { q: query ?? `${artist} ${title}`.trim() }), seconds);
    const result = usable(row)
        ? {
            title: row.trackName ?? title,
            artist: row.artistName ?? artist,
            instrumental: Boolean(row.instrumental),
            text: (row.plainLyrics ?? '').trim() || unstamp(row.syncedLyrics),
            // [{ t, line }] when LRCLIB has the timing, for the live card (livelyrics.js).
            // Lines too long for one row of the card are already cut into rows that take turns (splitLong).
            synced: row.syncedLyrics ? splitLong(parseLrc(row.syncedLyrics)) : null,
        }
        : null;
    found.set(key, result);
    if (found.size > 200)
        found.delete(found.keys().next().value);
    return result;
}

/**
 * Splits text into pieces of at most `first` characters (the first piece) and `room` (the rest): at a blank line
 * between verses when it can, else at a line break, and in the middle of a line only for a line longer than a page.
 */
export function pagesOf(text, { first = PAGE_TEXT, room = PAGE_TEXT } = {}) {
    const pages = [];
    let cur = '';
    const limit = () => (pages.length ? room : first);
    const push = () => {
        if (cur.trim())
            pages.push(cur.replace(/^\n+|\n+$/g, ''));
        cur = '';
    };
    for (const verse of String(text ?? '').split(/\n{2,}/)) {
        const joined = cur ? `${cur}\n\n${verse}` : verse;
        if (joined.length <= limit()) {
            cur = joined;
            continue;
        }
        push();
        if (verse.length <= limit()) {
            cur = verse;
            continue;
        }
        // A verse longer than a whole page: line by line.
        for (const line of verse.split('\n')) {
            const next = cur ? `${cur}\n${line}` : line;
            if (next.length <= limit()) {
                cur = next;
                continue;
            }
            push();
            let rest = line;
            while (rest.length > limit()) {
                pages.push(rest.slice(0, limit()));
                rest = rest.slice(limit());
            }
            cur = rest;
        }
    }
    push();
    return pages.length ? pages : [''];
}

/** Sends message bodies one after another with `send` (ctx.send, a follow-up); resolves to the first message sent. */
export async function sendAll(send, bodies) {
    let first = null;
    for (const body of bodies) {
        const sent = await send(body);
        first ??= sent;
    }
    return first;
}

/**
 * The whole answer for a song or a typed search, as message bodies to send in order (sendAll): the lyrics, or one
 * short card saying there are none or the service is down. Never throws.
 * `named` is for lyrics someone searched for: the card then says which song was found. `coverUrl` is the cover
 * when the caller knows it; otherwise the album cover Apple's catalogue has for the song.
 */
export async function lyricsMessages(lookup, { named = false, coverUrl = null } = {}) {
    const result = await findLyrics(lookup).catch(() => undefined);
    if (result)
        return lyricsCards(result, { named, coverUrl: coverUrl ?? (await albumCover({ title: result.title, author: result.artist }).catch(() => null))?.url ?? null });
    const what = lookup.query ?? [lookup.artist, lookup.title].filter(Boolean).join(' – ');
    const note = result === undefined
        ? `${emoji('warn2')} The lyrics service could not be reached. Try again in a minute.`
        : `No lyrics found for **${what.replace(/[*_`~|\\]/g, '')}**.\n-# Try \`music lyrics artist song\` with the exact names.`;
    const container = new ContainerBuilder();
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(note));
    return [{ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }];
}

/**
 * The whole lyrics, as message bodies to send in order: the words in one quote (>>>, which keeps the blank lines
 * between verses inside it) with the cover as the section's picture on the right. Nothing else (hesis, 2026-11-27:
 * "all I want is the lyrics … real text, cover on right"), with one exception: `named`, for lyrics someone searched
 * for, puts the song's name and artist in a small line on top, the only way to see which song the search found.
 * Until 2026-11-28 long songs were cut at 3,500 characters with a "…"; now the rest follows in more messages, split
 * between verses, the first one carrying the cover (hesis: "make it so the lyrics in bounty don't cut off").
 */
export async function lyricsCards(result, { coverUrl = null, named = false } = {}) {
    const words = result.instrumental
        ? '*This one is instrumental: no lyrics.*'
        // Line by line, so a lyric cannot turn into markdown, a mention or a heading; blank lines stay blank.
        : String(result.text ?? '').trim().split(/\r?\n/).map((line) => (line.trim() ? plainLine(line.trim()) : '')).join('\n').replace(/\n{3,}/g, '\n\n');
    const heading = named ? `-# **${plainLine(result.title)}** · ${plainLine(result.artist)}` : null;
    const pages = pagesOf(words, { first: PAGE_TEXT - (heading ? heading.length + 1 : 0) });
    return pages.map((page, i) => {
        const container = new ContainerBuilder();
        const texts = [
            ...(heading && i === 0 ? [new TextDisplayBuilder().setContent(heading)] : []),
            new TextDisplayBuilder().setContent(`>>> ${page}`),
        ];
        if (coverUrl && i === 0)
            container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(...texts).setThumbnailAccessory(new ThumbnailBuilder().setURL(coverUrl)));
        else
            container.addTextDisplayComponents(...texts);
        return { components: [container], attachments: [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
    });
}
