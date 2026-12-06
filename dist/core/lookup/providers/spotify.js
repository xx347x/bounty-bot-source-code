/**
 * Spotify: the Web API with an app token (client credentials) when SPOTIFY_CLIENT_ID and
 * SPOTIFY_CLIENT_SECRET are set (in .env or keys.env; from developer.spotify.com, create an app,
 * any redirect URL, tick "Web API"). Without them, or when Spotify's API refuses (it has been
 * closing parts of it to new apps), the same lookups are read by bounty's AI with its own browser
 * from the open.spotify.com pages (core/aiweb.js), so the commands keep working either way.
 *
 * Spotify no longer lets new apps read its own editorial playlists or the
 * "featured playlists" list, so those are not offered; everyone's public
 * playlists still work.
 */
import { NotFoundError, UpstreamError, UsageError } from '../../errors.js';
import { appToken, dropToken, env, needKey } from '../keys.js';
import { aiLookup, link, list, num, picture, text } from '../../aiweb.js';
import { logger } from '../../logger.js';
import { clean, clock, iso, qs, request } from '../http.js';

const SERVICE = 'Spotify';
const HINT = 'Check SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .env.';

function token() {
    const id = needKey(SERVICE, 'SPOTIFY_CLIENT_ID');
    const secret = needKey(SERVICE, 'SPOTIFY_CLIENT_SECRET');
    return appToken('spotify', async () => {
        const body = await request('https://accounts.spotify.com/api/token', {
            service: SERVICE,
            method: 'POST',
            headers: { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
            body: 'grant_type=client_credentials',
            authHint: HINT,
            onError: async (res) => {
                if (res.status === 400)
                    throw new UpstreamError('Spotify rejected the bot\'s app credentials.', HINT);
            },
        });
        return { token: body.access_token, expiresIn: body.expires_in };
    });
}

async function sp(path, params, notFound) {
    const bearer = await token();
    try {
        return await request(`https://api.spotify.com/v1${path}${qs(params)}`, { service: SERVICE, notFound, authHint: HINT, headers: { authorization: `Bearer ${bearer}` } });
    }
    catch (err) {
        if (/rejected the bot's API key/.test(err.message))
            dropToken('spotify');
        throw err;
    }
}

/** open.spotify.com/{type}/{id}, spotify:{type}:{id}, or a bare 22-character id. */
function spotifyId(input, type) {
    const s = String(input ?? '').trim();
    const m = s.match(new RegExp(`${type}[/:]([A-Za-z0-9]{22})`)) ?? s.match(/^([A-Za-z0-9]{22})$/);
    if (!m)
        throw new UsageError(`Give a Spotify ${type} link, like https://open.spotify.com/${type}/...`);
    return m[1];
}
const names = (list) => (list ?? []).map((a) => a.name).join(', ');
const img = (images) => images?.[0]?.url;

/* ------------------------------------------------------------------ through the AI */
const hasKeys = () => Boolean(env('SPOTIFY_CLIENT_ID') && env('SPOTIFY_CLIENT_SECRET'));
const SP_IMAGE = 'scdn.co';
const art = (v) => picture(v, SP_IMAGE) || undefined;
const spLink = (v) => { const u = link(v); return /^https:\/\/open\.spotify\.com\//.test(u) ? u : undefined; };
const page = (type, url) => `https://open.spotify.com/${type}/${spotifyId(url, type)}`;
const read = (id, type, url, task, shape, notFound, ttl = 3600) => aiLookup({
    id: `spotify:${id}:${spotifyId(url, type)}`, task, urls: [page(type, url)], query: '', search: true,
    mustRead: 'open.spotify.com', shape, notFound, ttl,
});
const date = (v) => (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(String(v ?? '')) ? (String(v).length >= 8 ? iso(String(v)) : String(v)) : undefined);
const length = (v) => (/^\d{1,3}:\d{2}(:\d{2})?$/.test(String(v ?? '').trim()) ? String(v).trim() : undefined);
const songList = (v, n = 15) => list(v, n).map((t) => (typeof t === 'string' ? text(t, 120) : [text(t?.title, 100), text(t?.artist, 80)].filter(Boolean).join(' — '))).filter(Boolean);

const aiRoutes = {
    '/v1/spotify/track': async ({ url }) => {
        const d = await read('track', 'track', url, 'Open this Spotify track page and report the song: title, artists, album, release date, length and whether it is explicit.',
            { found: true, title: 'song title', artists: ['name'], album: 'album name', released: 'YYYY-MM-DD', length: 'm:ss', explicit: false, artwork: 'https://… cover picture' }, 'No Spotify track has that link.');
        return clean({ title: text(d.title, 120), artist: list(d.artists, 8).map((a) => text(a, 60)).filter(Boolean).join(', ') || undefined, album: text(d.album, 120) || undefined,
            released: date(d.released), length: length(d.length), explicit: typeof d.explicit === 'boolean' ? d.explicit : undefined, spotify: page('track', url), artwork: art(d.artwork) });
    },
    '/v1/spotify/album': async ({ url }) => {
        const d = await read('album', 'album', url, 'Open this Spotify album page and report it: title, artists, album or single or EP, release date, number of tracks, the track list and the label.',
            { found: true, title: 'album title', artists: ['name'], type: 'album | single | ep | compilation', released: 'YYYY-MM-DD', track_count: 12, tracks: ['track titles in order'], label: 'record label', artwork: 'https://… cover picture' }, 'No Spotify album has that link.');
        return clean({ title: text(d.title, 120), artist: list(d.artists, 8).map((a) => text(a, 60)).filter(Boolean).join(', ') || undefined, type: text(d.type, 20) || undefined,
            released: date(d.released), track_count: num(d.track_count) ?? undefined, tracks: list(d.tracks, 30).map((t) => text(t, 100)).filter(Boolean), label: text(d.label, 80) || undefined,
            spotify: page('album', url), artwork: art(d.artwork) });
    },
    '/v1/spotify/artist': async ({ url }) => {
        const d = await read('artist', 'artist', url, 'Open this Spotify artist page and report: the artist\'s name, monthly listeners, followers if shown, genres and their picture.',
            { found: true, name: 'artist name', monthly_listeners: 1234567, followers: null, genres: ['genre'], avatar: 'https://… picture' }, 'No Spotify artist has that link.');
        return clean({ name: text(d.name, 100), monthly_listeners: num(d.monthly_listeners) ?? undefined, followers: num(d.followers) ?? undefined,
            genre: list(d.genres, 5).map((g) => text(g, 40)).filter(Boolean), spotify: page('artist', url), avatar: art(d.avatar) });
    },
    '/v1/spotify/artist/top-tracks': async ({ url }) => {
        const d = await read('top', 'artist', url, 'Open this Spotify artist page and list their popular tracks in the order Spotify shows them, with each track\'s own link if shown.',
            { found: true, tracks: [{ title: 'song title', artist: 'artists', url: 'https://open.spotify.com/track/…', album: 'album name' }] }, 'No Spotify artist has that link.');
        return list(d.tracks, 10).map((t) => clean({ title: [text(t?.title, 100), text(t?.artist, 80)].filter(Boolean).join(' — '), url: spLink(t?.url), album: text(t?.album, 100) || undefined })).filter((t) => t.title);
    },
    '/v1/spotify/artist/albums': async ({ url, limit = 15 }) => {
        const d = await read('albums', 'artist', url, 'Open this Spotify artist page (and its discography if you can) and list their albums and singles, newest first, with year and link.',
            { found: true, releases: [{ title: 'release title', year: 2024, single: false, url: 'https://open.spotify.com/album/…', track_count: 10 }] }, 'No Spotify artist has that link.');
        return list(d.releases, Number(limit) || 15).map((a) => clean({ title: `${text(a?.title, 100)} (${num(a?.year) ?? '?'}${a?.single ? ', single' : ''})`, url: spLink(a?.url), track_count: num(a?.track_count) ?? undefined })).filter((a) => a.title && !a.title.startsWith(' ('));
    },
    '/v1/spotify/playlist': async ({ url }) => {
        const d = await read('playlist', 'playlist', url, 'Open this Spotify playlist page and report: its name, description, who made it, how many saves or likes it shows, how many songs, and the first 15 songs with their artists.',
            { found: true, title: 'playlist name', description: 'its description', owner: 'who made it', saves: 1234, track_count: 50, tracks: [{ title: 'song', artist: 'artists' }], image: 'https://… cover picture' }, 'That playlist is private or does not exist.');
        return clean({ title: text(d.title, 120), description: text(d.description, 300) || undefined, owner: text(d.owner, 60) || undefined, followers: num(d.saves) ?? undefined,
            track_count: num(d.track_count) ?? undefined, tracks: songList(d.tracks), spotify: page('playlist', url), image: art(d.image) });
    },
    '/v1/spotify/search': async ({ query }) => {
        const q = String(query ?? '').trim().slice(0, 120);
        if (!q)
            throw new UsageError('Give something to search for.');
        const d = await aiLookup({
            id: `spotify:search:${q.toLowerCase().replace(/\s+/g, ' ')}`,
            task: `Search Spotify for "${q}" and list the best matching songs, artists and albums, each with its open.spotify.com link.`,
            urls: [`https://open.spotify.com/search/${encodeURIComponent(q)}`], query: `${q} site:open.spotify.com`, search: true,
            shape: { found: true, results: [{ kind: 'song | artist | album', title: 'name', artist: 'artists, for songs and albums', url: 'https://open.spotify.com/…' }] },
            notFound: 'Nothing matched that search.', ttl: 1800,
        });
        const label = { song: 'Song', track: 'Song', artist: 'Artist', album: 'Album' };
        return list(d.results, 15).map((r) => clean({ title: `${label[String(r?.kind).toLowerCase()] ?? 'Result'} · ${text(r?.title, 100)}${r?.artist ? ` — ${text(r.artist, 80)}` : ''}`, url: spLink(r?.url) }))
            .filter((r) => r.url && !/·\s*$/.test(r.title));
    },
    '/v1/spotify/new-releases': async () => {
        const d = await aiLookup({
            id: `spotify:new:${new Date().toISOString().slice(0, 10)}`,
            task: 'List notable new albums and singles released on Spotify in the last two weeks, newest first, with their open.spotify.com links where you can find them.',
            query: 'new album releases this week Spotify', search: true,
            shape: { found: true, releases: [{ title: 'release', artist: 'artists', released: 'YYYY-MM-DD', url: 'https://open.spotify.com/album/…' }] },
            notFound: 'No new releases right now.', ttl: 21_600,
        });
        return list(d.releases, 15).map((a) => clean({ title: `${text(a?.title, 100)} — ${text(a?.artist, 80)}`, url: spLink(a?.url), released: date(a?.released) })).filter((a) => !/^ — |— $/.test(a.title));
    },
};

const apiRoutes = {
    '/v1/spotify/track': async ({ url }) => {
        const t = await sp(`/tracks/${spotifyId(url, 'track')}`, {}, 'No Spotify track has that link.');
        return clean({
            title: t.name,
            artist: names(t.artists),
            album: t.album?.name,
            released: t.album?.release_date?.length >= 8 ? iso(t.album.release_date) : t.album?.release_date,
            length: clock(t.duration_ms / 1000),
            popularity: t.popularity !== undefined ? `${t.popularity}/100` : undefined,
            explicit: t.explicit,
            spotify: t.external_urls?.spotify,
            artwork: img(t.album?.images),
        });
    },

    '/v1/spotify/album': async ({ url }) => {
        const a = await sp(`/albums/${spotifyId(url, 'album')}`, {}, 'No Spotify album has that link.');
        return clean({
            title: a.name,
            artist: names(a.artists),
            type: a.album_type,
            released: a.release_date?.length >= 8 ? iso(a.release_date) : a.release_date,
            track_count: a.total_tracks,
            tracks: (a.tracks?.items ?? []).map((t) => t.name),
            label: a.label,
            popularity: a.popularity !== undefined ? `${a.popularity}/100` : undefined,
            spotify: a.external_urls?.spotify,
            artwork: img(a.images),
        });
    },

    '/v1/spotify/artist': async ({ url }) => {
        const a = await sp(`/artists/${spotifyId(url, 'artist')}`, {}, 'No Spotify artist has that link.');
        return clean({
            name: a.name,
            followers: a.followers?.total,
            popularity: a.popularity !== undefined ? `${a.popularity}/100` : undefined,
            genre: a.genres?.slice(0, 5),
            spotify: a.external_urls?.spotify,
            avatar: img(a.images),
        });
    },

    '/v1/spotify/artist/top-tracks': async ({ url }) => {
        const data = await sp(`/artists/${spotifyId(url, 'artist')}/top-tracks`, { market: 'US' }, 'No Spotify artist has that link.');
        return (data.tracks ?? []).map((t) => clean({
            title: `${t.name} — ${names(t.artists)}`,
            url: t.external_urls?.spotify,
            album: t.album?.name,
            artwork: img(t.album?.images),
        }));
    },

    '/v1/spotify/artist/albums': async ({ url, limit = 15 }) => {
        const data = await sp(`/artists/${spotifyId(url, 'artist')}/albums`, { include_groups: 'album,single', limit, market: 'US' }, 'No Spotify artist has that link.');
        return (data.items ?? []).map((a) => clean({
            title: `${a.name} (${a.release_date?.slice(0, 4) ?? '?'}${a.album_type === 'single' ? ', single' : ''})`,
            url: a.external_urls?.spotify,
            track_count: a.total_tracks,
            artwork: img(a.images),
        }));
    },

    '/v1/spotify/playlist': async ({ url }) => {
        const p = await sp(`/playlists/${spotifyId(url, 'playlist')}`, { fields: 'name,description,owner(display_name),followers(total),tracks(total,items(track(name,artists(name)))),external_urls,images' }, 'That playlist does not exist, is private, or is one of Spotify\'s own (which Spotify no longer shares).');
        return clean({
            title: p.name,
            description: p.description?.replace(/<[^>]+>/g, ''),
            owner: p.owner?.display_name,
            followers: p.followers?.total,
            track_count: p.tracks?.total,
            tracks: (p.tracks?.items ?? []).filter((i) => i.track).slice(0, 15).map((i) => `${i.track.name} — ${names(i.track.artists)}`),
            spotify: p.external_urls?.spotify,
            image: img(p.images),
        });
    },

    '/v1/spotify/search': async ({ query }) => {
        const data = await sp('/search', { q: query, type: 'track,artist,album', limit: 5, market: 'US' });
        return [
            ...(data.tracks?.items ?? []).map((t) => clean({ title: `Song · ${t.name} — ${names(t.artists)}`, url: t.external_urls?.spotify, artwork: img(t.album?.images) })),
            ...(data.artists?.items ?? []).map((a) => clean({ title: `Artist · ${a.name}`, url: a.external_urls?.spotify, follower_count: a.followers?.total, artwork: img(a.images) })),
            ...(data.albums?.items ?? []).map((a) => clean({ title: `Album · ${a.name} — ${names(a.artists)}`, url: a.external_urls?.spotify, artwork: img(a.images) })),
        ];
    },

    '/v1/spotify/new-releases': async () => {
        const data = await sp('/browse/new-releases', { limit: 15 });
        return (data.albums?.items ?? []).map((a) => clean({
            title: `${a.name} — ${names(a.artists)}`,
            url: a.external_urls?.spotify,
            artwork: img(a.images),
        }));
    },
};

/**
 * Each lookup: Spotify's API when the keys are set, the AI when they are not. When the API refuses
 * (not "no such track", which is a real answer), the AI answers instead and the reason is logged once.
 */
let warned = 0;
export const routes = Object.fromEntries(Object.keys(apiRoutes).map((path) => [path, async (params) => {
    if (!hasKeys())
        return aiRoutes[path](params);
    try {
        return await apiRoutes[path](params);
    }
    catch (err) {
        if (err instanceof NotFoundError || err instanceof UsageError)
            throw err;
        if (Date.now() - warned > 600_000) {
            warned = Date.now();
            logger.warn({ path, reason: err?.message }, 'spotify api refused; the AI is answering instead');
        }
        return aiRoutes[path](params);
    }
}]));

/* ------------------------------------------------------------------ 30-second previews */
/**
 * `lookup spotify preview <song link or name>`: Spotify no longer hands apps its 30-second previews, so
 * the clip comes from Deezer's free public API (an mp3), or Apple's search (an m4a) when Deezer has
 * none. A Spotify link is read first (with the API or the AI, as above) so the right song is matched.
 * Returns { title, artist, album, artwork, preview, ext, spotify, source }; the command downloads the clip.
 */
const norm = (s) => String(s ?? '').toLowerCase().replace(/\(.*?\)|\[.*?]|-\s*(radio edit|remaster(ed)?.*|single version)$/g, '').replace(/[^a-z0-9]/g, '');
const matches = (wantTitle, wantArtist, title, artist) => !wantTitle
    || ((norm(title).includes(norm(wantTitle).slice(0, 14)) || norm(wantTitle).includes(norm(title).slice(0, 14)))
        && (!wantArtist || norm(artist).includes(norm(wantArtist).slice(0, 8)) || norm(wantArtist).includes(norm(artist).slice(0, 8))));
async function fromDeezer(q, wantTitle, wantArtist) {
    const body = await request(`https://api.deezer.com/search${qs({ q, limit: 10 })}`, { service: 'Deezer' }).catch(() => null);
    const hit = (body?.data ?? []).find((t) => t.preview && matches(wantTitle, wantArtist, t.title, t.artist?.name));
    return hit ? { title: hit.title, artist: hit.artist?.name, album: hit.album?.title, artwork: hit.album?.cover_xl ?? hit.album?.cover_big, preview: hit.preview, ext: 'mp3', source: 'Deezer' } : null;
}
async function fromApple(q, wantTitle, wantArtist) {
    const body = await request(`https://itunes.apple.com/search${qs({ term: q, entity: 'song', limit: 10 })}`, { service: 'Apple' }).catch(() => null);
    const hit = (body?.results ?? []).find((t) => t.previewUrl && matches(wantTitle, wantArtist, t.trackName, t.artistName));
    return hit ? { title: hit.trackName, artist: hit.artistName, album: hit.collectionName, artwork: hit.artworkUrl100?.replace(/\/\d+x\d+bb\./, '/600x600bb.'), preview: hit.previewUrl, ext: 'm4a', source: 'Apple' } : null;
}
routes['/v1/spotify/preview'] = async ({ query }) => {
    const q = String(query ?? '').trim().slice(0, 200);
    if (!q)
        throw new UsageError('Give a Spotify song link, or the song to search for.');
    let song = null;
    if (/spotify\.com\/track\/|spotify:track:/i.test(q)) {
        const t = await routes['/v1/spotify/track']({ url: q });
        song = { title: t.title, artist: String(t.artist ?? '').split(', ')[0], artwork: t.artwork, spotify: t.spotify ?? page('track', q) };
    }
    const found = song
        ? (await fromDeezer(`artist:"${song.artist}" track:"${song.title}"`, song.title, song.artist)) ?? (await fromDeezer(`${song.artist} ${song.title}`, song.title, song.artist)) ?? (await fromApple(`${song.artist} ${song.title}`, song.title, song.artist))
        : (await fromDeezer(q)) ?? (await fromApple(q));
    if (!found)
        throw new NotFoundError(song ? `No 30-second preview was found for **${song.title}**.` : 'No song with a preview matched that.');
    return clean({
        title: song?.title ?? found.title, artist: song?.artist || found.artist, album: found.album, artwork: song?.artwork ?? found.artwork,
        preview: found.preview, ext: found.ext, spotify: song?.spotify, source: found.source,
    });
};

/**
 * Songs for the website's music player (rival.cx, 2026-11-23): a plain search of Spotify's catalogue
 * with the bot's own app token. Up to `limit` tracks, each with what the player shows and the id its
 * Spotify embed needs. Throws when the keys are not set or Spotify refuses.
 */
export async function searchTracks(query, limit = 12) {
    const q = String(query ?? '').trim().slice(0, 80);
    if (q.length < 2)
        throw new UsageError('Give something to search for.');
    const data = await sp('/search', { q, type: 'track', limit: Math.max(1, Math.min(20, limit)), market: 'US' });
    return (data.tracks?.items ?? []).filter((t) => t?.id && t?.name).map((t) => ({
        id: String(t.id),
        title: String(t.name).slice(0, 120),
        artist: names(t.artists).slice(0, 120),
        album: String(t.album?.name ?? '').slice(0, 120),
        // The middle picture (300px) when there is one: the row and the corner disc are small.
        cover: (t.album?.images?.[1] ?? t.album?.images?.[0])?.url ?? null,
        ms: Number(t.duration_ms) || 0,
        explicit: Boolean(t.explicit),
        // The recording's ISRC: how the website finds the same recording's 30-second preview elsewhere
        // (Spotify no longer gives previews to apps), 2026-11-23.
        isrc: /^[A-Z0-9]{12}$/i.test(String(t.external_ids?.isrc ?? '')) ? String(t.external_ids.isrc).toUpperCase() : null,
    }));
}
