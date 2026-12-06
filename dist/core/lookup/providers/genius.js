/**
 * Songs, artists and lyrics.
 *
 *  - Genius API (GENIUS_ACCESS_TOKEN, a free "client access token" from
 *    genius.com/api-clients) for song search, song pages and artists.
 *  - LRCLIB (lrclib.net, free, no key) for plain and timestamped lyrics, since
 *    Genius's API does not serve lyrics.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { needKey } from '../keys.js';
import { clean, iso, qs, request } from '../http.js';

const genius = (path, params) => request(`https://api.genius.com${path}${qs(params)}`, {
    service: 'Genius',
    headers: { authorization: `Bearer ${needKey('Genius', 'GENIUS_ACCESS_TOKEN')}` },
    authHint: 'Check GENIUS_ACCESS_TOKEN in .env (the "client access token" from genius.com/api-clients).',
});
const lrclib = (path, params, notFound) => request(`https://lrclib.net/api${path}${qs(params)}`, { service: 'LRCLIB', notFound });

async function searchHits(q) {
    const data = await genius('/search', { q });
    return (data.response?.hits ?? []).filter((h) => h.type === 'song').map((h) => h.result);
}
async function firstSong(title) {
    const [hit] = await searchHits(title);
    if (!hit)
        throw new NotFoundError('Genius has no song matching that.');
    return hit;
}
async function artistId(name) {
    const hits = await searchHits(name);
    const want = name.trim().toLowerCase();
    const match = hits.find((s) => s.primary_artist?.name?.toLowerCase() === want) ?? hits[0];
    if (!match)
        throw new NotFoundError('Genius has no artist matching that.');
    return match.primary_artist.id;
}

export const routes = {
    '/v1/genius/search': async ({ query }) => (await searchHits(query)).slice(0, 10).map((s) => clean({
        title: s.full_title,
        url: s.url,
        view_count: s.stats?.pageviews,
        thumbnail: s.song_art_image_thumbnail_url,
    })),

    '/v1/genius/song': async ({ title }) => {
        const hit = await firstSong(title);
        const s = (await genius(`/songs/${hit.id}`, { text_format: 'plain' })).response?.song ?? hit;
        const about = s.description?.plain;
        return clean({
            title: s.title,
            artist: s.artist_names ?? s.primary_artist?.name,
            description: about && about !== '?' ? about : undefined,
            album: s.album?.name,
            released: s.release_date ? iso(s.release_date) : s.release_date_for_display,
            view_count: s.stats?.pageviews,
            genius: s.url,
            artwork: s.song_art_image_url,
        });
    },

    '/v1/genius/artist': async ({ name }) => {
        const a = (await genius(`/artists/${await artistId(name)}`, { text_format: 'plain' })).response?.artist;
        const about = a?.description?.plain;
        return clean({
            name: a.name,
            description: about && about !== '?' ? about : undefined,
            followers_count: a.followers_count,
            instagram: a.instagram_name ? `https://instagram.com/${a.instagram_name}` : undefined,
            twitter: a.twitter_name ? `https://x.com/${a.twitter_name}` : undefined,
            genius: a.url,
            avatar: a.image_url,
        });
    },

    '/v1/genius/artist/songs': async ({ name }) => {
        const data = await genius(`/artists/${await artistId(name)}/songs`, { sort: 'popularity', per_page: 15 });
        return (data.response?.songs ?? []).map((s) => clean({ title: s.full_title ?? s.title, url: s.url, view_count: s.stats?.pageviews }));
    },

    /** Plain lyrics. Works without a Genius token. */
    '/v1/genius/lyrics': async ({ title }) => {
        const results = await lrclib('/search', { q: title });
        const hit = (results ?? []).find((r) => r.plainLyrics) ?? (results ?? []).find((r) => r.instrumental);
        if (!hit)
            throw new NotFoundError('No lyrics found for that. Try "artist song title".');
        return clean({
            title: hit.trackName,
            artist: hit.artistName,
            album: hit.albumName,
            lyrics: hit.instrumental ? 'This track is an instrumental.' : hit.plainLyrics,
        });
    },

    /** [{ time: seconds, text }] from LRC-format synced lyrics. */
    '/v1/genius/synced-lyrics': async ({ artist, track }) => {
        if (!artist || !track)
            throw new UsageError('Give an artist and a track.');
        let hit = await lrclib('/get', { artist_name: artist, track_name: track }).catch(() => null);
        if (!hit?.syncedLyrics) {
            const results = await lrclib('/search', { artist_name: artist, track_name: track });
            hit = (results ?? []).find((r) => r.syncedLyrics) ?? (results ?? []).find((r) => r.plainLyrics);
        }
        if (!hit)
            throw new NotFoundError('No lyrics found for that track.');
        if (!hit.syncedLyrics)
            return { lyrics: hit.plainLyrics };
        return hit.syncedLyrics.split('\n').map((line) => {
            const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/);
            return m ? { time: Number(m[1]) * 60 + Number(m[2]), text: m[3] || '♪' } : null;
        }).filter(Boolean);
    },
};
