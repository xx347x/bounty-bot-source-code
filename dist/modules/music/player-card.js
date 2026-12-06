/**
 * The now-playing card: artwork, title (linked), artist, length, a progress
 * bar, who asked for it, and buttons to control playback.
 *
 * Every button id carries the queue's session id, so a card left over from an
 * earlier session cannot steer a new one.
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, ThumbnailBuilder, } from 'discord.js';
import { logger } from '../../core/logger.js';
import { cid } from '../../core/client.js';
import { emoji } from '../../core/emoji.js';
import { coverOf } from '../../core/cover.js';
import { compactCard, displayOf, spotifyCard, spotifyNotFound, spotifyQueued, spotifySearching } from './spotify-card.js';
import { playerSettings } from './player-style.js';

export const NS = 'music';
const SOURCES = {
    youtube: 'YouTube', soundcloud: 'SoundCloud', deezer: 'Deezer', spotify: 'Spotify',
    applemusic: 'Apple Music', bandcamp: 'Bandcamp', twitch: 'Twitch', vimeo: 'Vimeo', http: 'a link',
};

/** 215000 → "3:35", 4000000 → "1:06:40". */
export function clock(ms) {
    const total = Math.max(0, Math.floor((ms ?? 0) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
/** Track text goes inside markdown, so the characters that would break it are dropped. */
const clean = (s, max = 100) => String(s ?? '').replace(/[[\]*_`~|\\<>]/g, '').trim().slice(0, max) || 'Unknown';
const text = (content) => new TextDisplayBuilder().setContent(content);
const line = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);

/**
 * Where the song really is right now. The audio node reports the position every few seconds;
 * between reports it is moved on by the time since (capped, so a missed report can't run away).
 */
export function livePosition(queue) {
    const length = queue.current?.info?.length ?? 0;
    let pos = queue.position ?? 0;
    if (!queue.paused && queue.positionAt)
        pos += Math.min(6_000, Math.max(0, Date.now() - queue.positionAt));
    return length ? Math.min(pos, length) : pos;
}
/**
 * Works out the accent for a track's card and keeps it on the track, along
 * with the cover address that really works (so the card's picture is not a
 * broken one). Never throws and never takes long.
 */
export async function primeAccent(track) {
    if (!track || track.accent !== undefined || !track.info?.artworkUrl)
        return;
    const cover = await coverOf(track.info.artworkUrl);
    track.accent = cover.accent;
    if (cover.url)
        track.info.artworkUrl = cover.url;
}

const BANNER = 'nowplaying.png';
/** "Song (Official Video) [4K]" → "Song"; "Artist - Topic" / "ArtistVEVO" → "Artist". */
const plainTitle = (t) => String(t ?? '').replace(/\s*[([](official|lyric|lyrics|audio|video|visuali[sz]er|music video|hd|4k|remaster|explicit|clean)[^)\]]*[)\]]/gi, '').replace(/\s*(ft\.|feat\.).*$/i, '').trim();
const plainArtist = (a) => String(a ?? '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
const covers = new Map();
/**
 * The real album cover from Apple's public search (YouTube thumbnails are video stills, not covers).
 * Cached per song; null when nothing sensible matches.
 */
export async function albumCover(info) {
    let title = plainTitle(info?.title);
    let artist = plainArtist(info?.author);
    // "Artist - Song" titles from uploads
    const dash = title.match(/^(.+?)\s+[-–]\s+(.+)$/);
    if (dash) {
        artist = dash[1];
        title = dash[2];
    }
    const k = `${artist}|${title}`.toLowerCase();
    if (covers.has(k))
        return covers.get(k);
    let found = null;
    try {
        const res = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term: `${artist} ${title}`.slice(0, 200), entity: 'song', limit: '5' })}`, { signal: AbortSignal.timeout(5000) });
        const body = res.ok ? await res.json() : null;
        const norm = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const hit = (body?.results ?? []).find((r) => norm(r.trackName).includes(norm(title).slice(0, 12)) && (norm(r.artistName).includes(norm(artist).slice(0, 6)) || norm(artist).includes(norm(r.artistName).slice(0, 6))));
        // The catalogue's own title and artist ride along (the Spotify-style card shows them instead of an
        // upload's "Artist - Song (Official Video)"), with whether the song is marked explicit.
        if (hit?.artworkUrl100)
            found = {
                url: hit.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.'), album: hit.collectionName ?? null,
                title: hit.trackName ?? null, artist: hit.artistName ?? null, explicit: hit.trackExplicitness === 'explicit',
            };
    }
    catch {
        found = null;
    }
    covers.set(k, found);
    if (covers.size > 500)
        covers.delete(covers.keys().next().value);
    return found;
}
const youtubeThumb = (info) => (info?.sourceName === 'youtube' && info.identifier ? `https://i.ytimg.com/vi/${info.identifier}/hqdefault.jpg` : null);
/**
 * Draws the song's picture once (album cover and text, see-through) and keeps it on the track, so the
 * progress edits never upload it again. Null when the image renderer is not installed.
 */
export async function primeBanner(track) {
    if (!track || track.banner !== undefined)
        return track?.banner ?? null;
    track.banner = null;
    const info = track.info ?? {};
    const cover = await albumCover(info).catch(() => null);
    if (cover?.url)
        track.cover = cover.url;
    try {
        const { renderNowPlaying } = await import('../../core/nowplaying.js');
        track.banner = await renderNowPlaying({
            // The catalogue's own title and artist when the song was found there, not the upload's.
            title: clean(cover?.title || (cover ? plainTitle(info.title) : info.title), 140), artist: clean(cover?.artist || plainArtist(info.author), 100),
            artworks: [cover?.url, info.artworkUrl, youtubeThumb(info)], album: cover?.album ? clean(cover.album, 60) : null,
            source: SOURCES[info.sourceName] ?? null, length: info.length ? clock(info.length) : null, live: Boolean(info.isStream),
            accent: track.accent,
        });
    }
    catch (err) {
        logger.debug({ err: err?.message }, 'now-playing picture could not be drawn; using the plain card');
    }
    return track.banner;
}
/** Whether a server's card shows the drawn picture: the compact card with its picture on. */
export const wantsBanner = (settings) => Boolean(settings) && settings.style !== 'spotify' && settings.cover === 'large';
/** The file to send with the first post of a card (later edits keep it): the drawn picture, when the card shows it. */
export const bannerFile = (track, settings = null) => (track?.banner && wantsBanner(settings ?? playerSettings(null)) ? [new AttachmentBuilder(track.banner, { name: BANNER })] : []);
export const BANNER_NAME = BANNER;

/**
 * For the Spotify-style card: the real album cover, the catalogue's title and artist, whether it is
 * explicit, and the cover's colour for the card's edge. Kept on the track, so the second-by-second
 * progress edits never look anything up again.
 */
export async function primeCover(track) {
    if (!track || track.coverPrimed)
        return;
    track.coverPrimed = true;
    const found = await albumCover(track.info ?? {}).catch(() => null);
    if (found?.url) {
        track.cover = found.url;
        track.catalog = { title: found.title ?? null, artist: found.artist ?? null, album: found.album ?? null };
        track.explicit = Boolean(found.explicit);
    }
    const picture = track.cover || track.info?.artworkUrl;
    if (picture) {
        const read = await coverOf(picture).catch(() => null);
        track.accent = read?.accent ?? null;
        if (!track.cover && read?.url && track.info)
            track.info.artworkUrl = read.url;
    }
}

/**
 * The card for whatever is playing, in the server's style (`music player`): the compact card (the drawn
 * picture from before with the new controls, the default) or the big-cover card. `ended` turns either into
 * the small "Played" line with no buttons. `banner` overrides the picture's address (the settings preview).
 */
export function buildPlayerCard(queue, { ended = false, note = null, settings = null, preview = false, banner } = {}) {
    const look = settings ?? playerSettings(null);
    if (look.style === 'spotify')
        return spotifyCard(queue, { settings: look, ended, note, preview });
    const picture = banner !== undefined ? banner : (queue.current?.banner ? `attachment://${BANNER}` : null);
    return compactCard(queue, { settings: look, ended, note, preview, banner: picture });
}

/** A link's service, for the searching card: "Spotify", "Apple Music"… or null for anything else. */
function linkSource(query) {
    let host = '';
    try { host = new URL(query).hostname.toLowerCase(); } catch { return null; }
    const known = [[/(^|\.)spotify\.com$/, 'Spotify'], [/(^|\.)music\.apple\.com$/, 'Apple Music'], [/(^|\.)deezer\.(com|page\.link)$/, 'Deezer'],
        [/(^|\.)soundcloud\.com$/, 'SoundCloud'], [/(^|\.)bandcamp\.com$/, 'Bandcamp'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'], [/(^|\.)twitch\.tv$/, 'Twitch'], [/(^|\.)vimeo\.com$/, 'Vimeo']];
    return known.find(([re]) => re.test(host))?.[1] ?? null;
}
/**
 * The reply `play` puts up while it looks for the song (2026-11-23, hesis: the old one was a bare
 * "Searching…" line, "update this, the embed is outdated"). The same card as the rest of the music
 * replies: a small label, what was asked for as the heading, and one line under it. It is replaced by
 * the queued card or the now-playing card when the song is found, and by notFoundCard when it isn't.
 */
export function searchingCard(query, { where = '', settings = null } = {}) {
    if (settings?.style === 'spotify')
        return spotifySearching(query, { where });
    const isLink = /^https?:\/\//i.test(query);
    const source = isLink ? linkSource(query) : null;
    const container = new ContainerBuilder();
    const head = isLink
        ? `-# ${emoji('search')} Loading ${source ? `${/^[AEIOU]/.test(source) ? 'an' : 'a'} ${source} link` : 'a link'}\n### ${clean(query.replace(/^https?:\/\/(www\.)?/i, '').split(/[?#]/)[0], 80)}`
        : `-# ${emoji('search')} Searching\n### ${clean(query, 100)}`;
    container.addTextDisplayComponents(text(`${head}\n-# ${isLink ? 'Getting the tracks' : 'Finding the best match'}…${where ? ` It'll play${where.replace(/, hop in to listen$/, '')}.` : ''}`));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
/** What the searching card turns into when nothing matched. */
export function notFoundCard(query, { settings = null } = {}) {
    if (settings?.style === 'spotify')
        return spotifyNotFound(query);
    const isLink = /^https?:\/\//i.test(query);
    const container = new ContainerBuilder();
    container.addTextDisplayComponents(text(isLink
        ? `-# ${emoji('search')} Search\n### Couldn't load that link\nNothing playable came back from it. Check the link is public, or search by the song's name instead.`
        : `-# ${emoji('search')} Search\n### Nothing found\nNo song matches **${clean(query, 100)}**. Add the artist's name, or paste a Spotify, Apple Music or SoundCloud link.`));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** The reply to `play` when a song joins the queue instead of starting. */
export function queuedCard(queue, tracks, { playlist = null, where = '', started = false, settings = null } = {}) {
    if (settings?.style === 'spotify')
        return spotifyQueued(queue, tracks, { playlist, where, started, settings });
    const first = tracks[0];
    const info = first?.info ?? {};
    // The catalogue's title and artist when the cover lookup found the song, not the upload's "(Official Video)".
    const shown = displayOf(first);
    const container = new ContainerBuilder();
    const position = queue.tracks.length - tracks.length + 1;
    const before = queue.tracks.slice(0, Math.max(0, position - 1)).reduce((n, t) => n + (t.info?.isStream ? 0 : t.info?.length ?? 0), 0)
        + Math.max(0, (queue.current?.info?.length ?? 0) - (queue.position ?? 0));
    const total = tracks.reduce((n, t) => n + (t.info?.isStream ? 0 : t.info?.length ?? 0), 0);
    const head = playlist
        ? `-# ${emoji('queue')} Playlist added${where}\n### ${clean(playlist, 100)}\n**${tracks.length}** tracks · ${clock(total)}`
        : `-# ${emoji('queue')} Added to the queue${where}\n### ${shown.title}\n**${shown.artist}**${info.length && !info.isStream ? ` · ${clock(info.length)}` : ''}`;
    const foot = started ? `-# ${emoji('play')} Starting with the first one now` : `-# Position **#${Math.max(1, position)}** · plays in about **${clock(before)}**`;
    const thumb = first?.cover || info.artworkUrl;
    if (thumb)
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(`${head}\n${foot}`)).setThumbnailAccessory(new ThumbnailBuilder().setURL(thumb)));
    else
        container.addTextDisplayComponents(text(`${head}\n${foot}`));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** The queue as an ephemeral list, for the queue button and `music queue`. */
export function queueText(queue) {
    const lines = [];
    if (queue.current)
        lines.push(`**Now playing:** ${clean(queue.current.info?.title)} · ${clean(queue.current.info?.author, 60)}`);
    const upcoming = queue.tracks.slice(0, 15).map((t, i) => `\`${i + 1}.\` ${clean(t.info?.title, 70)} · ${t.info?.isStream ? 'live' : clock(t.info?.length)}`);
    lines.push(upcoming.length ? `**Up next**\n${upcoming.join('\n')}` : 'Nothing queued after this.');
    if (queue.tracks.length > 15)
        lines.push(`-# and ${queue.tracks.length - 15} more`);
    return lines.join('\n');
}
