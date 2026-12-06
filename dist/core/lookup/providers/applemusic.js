/**
 * Apple Music: Apple's public iTunes Search and Lookup API, which covers the
 * same catalogue as Apple Music. No key needed.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { clean, clock, iso, parseUrl, qs, request } from '../http.js';

const SERVICE = 'Apple Music';
const itunes = (path, params) => request(`https://itunes.apple.com/${path}${qs(params)}`, { service: SERVICE });
const art = (url) => url?.replace(/\/\d+x\d+(bb)?\.(jpg|png)$/, '/600x600bb.jpg');

/** Country and id from a music.apple.com link. `which` picks ?i= (a track inside an album link) or the last number in the path. */
function fromUrl(input, kind) {
    const url = parseUrl(input, `an Apple Music ${kind} link`);
    if (!/(^|\.)(music|itunes)\.apple\.com$/.test(url.hostname))
        throw new UsageError(`Give an Apple Music ${kind} link (music.apple.com/...).`);
    const country = url.pathname.split('/').filter(Boolean)[0];
    const pathId = url.pathname.match(/(?:id)?(\d+)\/?$/)?.[1];
    const id = kind === 'track' ? (url.searchParams.get('i') ?? pathId) : pathId;
    if (!id)
        throw new UsageError(`That link has no ${kind} in it.`);
    return { id, country: /^[a-z]{2}$/.test(country) ? country : 'us' };
}

async function lookup(params, notFound) {
    const data = await itunes('lookup', params);
    if (!data.results?.length)
        throw new NotFoundError(notFound);
    return data.results;
}

export const routes = {
    '/v1/apple-music/search': async ({ query }) => {
        const data = await itunes('search', { term: query, media: 'music', entity: 'song', limit: 15 });
        return (data.results ?? []).map((t) => clean({
            title: `${t.trackName} — ${t.artistName}`,
            url: t.trackViewUrl,
            album: t.collectionName,
            artwork: art(t.artworkUrl100),
        }));
    },

    '/v1/apple-music/track': async ({ url }) => {
        const { id, country } = fromUrl(url, 'track');
        const [t] = await lookup({ id, country, entity: 'song' }, 'No Apple Music track has that link.');
        return clean({
            title: t.trackName,
            artist: t.artistName,
            album: t.collectionName,
            genre: t.primaryGenreName,
            released: iso(t.releaseDate),
            length: clock(t.trackTimeMillis / 1000),
            explicit: t.trackExplicitness === 'explicit',
            preview: t.previewUrl,
            apple_music: t.trackViewUrl,
            artwork: art(t.artworkUrl100),
        });
    },

    '/v1/apple-music/album': async ({ url }) => {
        const { id, country } = fromUrl(url, 'album');
        const [album, ...tracks] = await lookup({ id, country, entity: 'song' }, 'No Apple Music album has that link.');
        return clean({
            title: album.collectionName,
            artist: album.artistName,
            genre: album.primaryGenreName,
            released: iso(album.releaseDate),
            track_count: album.trackCount,
            tracks: tracks.filter((t) => t.wrapperType === 'track').map((t) => t.trackName),
            label: album.copyright,
            apple_music: album.collectionViewUrl,
            artwork: art(album.artworkUrl100),
        });
    },

    '/v1/apple-music/artist': async ({ url }) => {
        const { id, country } = fromUrl(url, 'artist');
        const [artist, ...albums] = await lookup({ id, country, entity: 'album', limit: 10 }, 'No Apple Music artist has that link.');
        return clean({
            name: artist.artistName,
            genre: artist.primaryGenreName,
            albums: albums.map((a) => a.collectionName),
            apple_music: artist.artistLinkUrl,
            artwork: art(albums[0]?.artworkUrl100),
        });
    },
};
