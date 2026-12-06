/**
 * `lookup <platform> ...`: public profiles, posts, music, crypto and more,
 * across about twenty platforms.
 *
 * Data comes from Bounty's own lookup engine (core/lookup/): one provider per
 * platform, each talking to that platform's own API or public pages, with
 * that platform's own key from .env where it needs one (see LOOKUPS.md).
 * Commands ask for a path (`/v1/spotify/track`) and get back one plain object
 * or one array.
 *
 * Everything funnels through two generic renderers, `renderObject` and
 * `renderList`, that lay out whatever fields the provider returned, so a
 * provider can add or drop a field without touching the command.
 *
 * Grouping: Discord caps an application at 100 top-level slash commands.
 * Every platform below is a subcommand group under one root, `lookup`, so
 * all of it costs one slot. Instagram, TikTok, Snapchat and X keep their own
 * top-level commands (social.js); Roblox, GitHub and Fortnite live elsewhere.
 */
import { AttachmentBuilder, ContainerBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UpstreamError, UsageError } from '../../../core/errors.js';
import { ts } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { lookupExtraSubcommands } from '../web-lookups.js';
import { PLATFORMS, footerLine, lookupCard, platformOf, tidy } from '../lookupcard.js';
export { PLATFORMS, footerLine, lookupCard, platformOf };
import { bountyApi, bountyBinary } from '../../../core/lookup/index.js';
import { valorantCard } from '../valorantcard.js';
import { minecraftCard } from '../minecraftcard.js';
import { spotifyPlay } from '../spotifyplay.js';
import { lookupRoot, usernamesLookup } from '../droplookup.js';
import { describeSubcommands } from '../../../core/registry.js';

/* Data: core/lookup (bountyApi / bountyBinary). */

/* --------------------------------------------------------- generic render */
/** camelCase / snake_case / kebab-case → "Title Case". */
function humanLabel(key) {
    return key
        .replace(/[_-]+/g, ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .trim()
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase());
}
const URL_RE = /^https?:\/\//i;
const DATE_KEY = /(date|time|created|updated|joined|published|posted|since|released)/i;
const BIO_KEY = /^(bio|description|caption|about|summary|tagline|body)$/i;
const MEDIA_KEY = /avatar|image|thumbnail|thumb|picture|photo|cover|banner|icon|art(work)?|pfp|logo|profile_pic/i;
const ICON_RULES = [
    [/(follower|friend|member|subscriber|fan|like|upvote|reaction|star)/i, 'members_blue'],
    [/(following|repost|retweet|share)/i, 'chevron_pink'],
    [/(view|play|stream|watch|listen)/i, 'chart_green'],
    [/(comment|reply)/i, 'inbox_blue'],
    [/(date|time|created|updated|joined|published|posted|since|released)/i, 'calendar_pink'],
    [/(verified|badge|check|live)/i, 'check2_green'],
    [/(price|cost|market|cap|volume|coin|balance)/i, 'coin_amber'],
    [/(rank|rating|score|popularity|kd|win|level|elo|\brr\b)/i, 'crown_amber'],
    [/(genre|category|type|tag|mode|region)/i, 'tag_pink'],
    [/(url|link|website|profile|href)/i, 'link2_blue'],
    [/(id|handle|username|slug|name|title)/i, 'id_pink'],
    [/(status|state)/i, 'globe_blue'],
];
function fieldIcon(key) {
    for (const [re, icon] of ICON_RULES)
        if (re.test(key))
            return emoji(icon);
    return emoji('dots');
}
function findUrl(value) {
    if (typeof value === 'string' && URL_RE.test(value))
        return value;
    if (value && typeof value === 'object') {
        const inner = value.url ?? value.source ?? value.uri ?? value.href;
        if (typeof inner === 'string' && URL_RE.test(inner))
            return inner;
    }
    return null;
}
/** First avatar/image-ish URL anywhere in a flat-ish object. */
function pickThumbnail(data) {
    if (!data || typeof data !== 'object')
        return null;
    for (const [key, value] of Object.entries(data)) {
        if (MEDIA_KEY.test(key)) {
            const url = findUrl(value);
            if (url)
                return url;
        }
    }
    return null;
}
/** The single best long descriptive string field, for a blockquote under the heading. */
function pickLongText(data, limit = 350) {
    if (!data || typeof data !== 'object')
        return null;
    let candidate = null;
    for (const [key, value] of Object.entries(data)) {
        if (typeof value !== 'string' || !value.trim())
            continue;
        if (BIO_KEY.test(key)) {
            candidate = value;
            break;
        }
        if (!candidate && value.length > 60 && value.length < 6000)
            candidate = value;
    }
    if (!candidate)
        return null;
    const clipped = candidate.length > limit ? `${candidate.slice(0, limit)}…` : candidate;
    return clipped.replace(/\r?\n/g, '\n> ');
}
function formatPrimitive(key, value) {
    if (typeof value === 'boolean')
        return value ? 'Yes' : 'No';
    if (typeof value === 'number')
        return Number.isInteger(value) ? value.toLocaleString('en-GB') : String(Math.round(value * 100) / 100);
    if (typeof value !== 'string')
        return null;
    if (URL_RE.test(value))
        return `[link](${value})`;
    if (DATE_KEY.test(key)) {
        const d = new Date(value);
        if (!Number.isNaN(d.getTime()) && value.length >= 8)
            return ts(d, 'D');
    }
    return value;
}
/* The card itself is in ../lookupcard.js (lookupCard, platformOf, footerLine). */

const NAME_KEY = /^(title|name|display_?name|full_?name)$/i;
const BY_KEY = /^(artist|artists|author|owner|creator|channel|uploader|by|streamer|developer|publisher)$/i;
const LINK_KEY = /^(url|link|permalink|href|spotify|apple_?music|soundcloud|profile|profile_?url|channel_?url|genius|page)$/i;
const NUMBERED_KEY = /^(tracks|songs|top_?tracks|items|episodes|chapters|members|posts|videos|repos|results)$/i;
/** Labels that read better than the field's name. */
const LABELS = { track_count: 'Tracks', comment_count: 'Comments', follower_count: 'Followers', online_now: 'Online now', upvote_ratio: 'Upvoted', nsfw: 'NSFW' };
/** A field's value for a "Label **value**" line, or null to leave it out. */
function detailValue(key, raw) {
    if (raw === null || raw === undefined || raw === '')
        return null;
    if (Array.isArray(raw)) {
        const plain = raw.filter((v) => v !== null && typeof v !== 'object');
        if (!plain.length)
            return raw.length ? String(raw.length) : null;
        return tidy(plain.slice(0, 6).join(', ') + (plain.length > 6 ? `, +${plain.length - 6} more` : ''), 200);
    }
    if (typeof raw === 'object') {
        const inner = raw.name ?? raw.text ?? raw.title ?? raw.count ?? raw.value ?? raw.url;
        return inner === undefined || (inner !== null && typeof inner === 'object') ? null : detailValue(key, inner);
    }
    if (typeof raw === 'string' && URL_RE.test(raw))
        return `[open](${raw})`;
    // A date with no time of day reads as one (2017-02-20), as on Spotify; a real moment becomes a Discord timestamp.
    if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}(T00:00:00(\.0+)?Z)?$/.test(raw))
        return raw.slice(0, 10);
    if (/^type$|_type$/i.test(key) && typeof raw === 'string')
        return tidy(raw.charAt(0).toUpperCase() + raw.slice(1), 60);
    const v = formatPrimitive(key, raw);
    return v === null ? null : typeof v === 'string' && !v.startsWith('<t:') ? tidy(v, 160) : v;
}
/** A plain description (not a quote) for under the heading. */
function pickText(data, limit = 300) {
    const t = pickLongText(data, limit);
    return t ? t.replace(/\n> /g, '\n') : null;
}
/**
 * Renders one entity (a profile, a track, a coin…) from whatever fields the provider returned.
 * `title`/`url` come from the caller; with `preferDataTitle` the item's own name (an album's title)
 * heads the card instead, the way a person would write it.
 */
export function renderObject({ ctx, platform, title, url, data, thumbnail, image, footnote, textLimit, preferDataTitle = false }) {
    const d = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    const used = new Set();
    const nameKey = Object.keys(d).find((k) => NAME_KEY.test(k) && typeof d[k] === 'string' && d[k].trim());
    let heading = title;
    if (preferDataTitle && nameKey) {
        heading = d[nameKey];
        used.add(nameKey);
    }
    const linkKey = Object.keys(d).find((k) => LINK_KEY.test(k) && typeof d[k] === 'string' && URL_RE.test(d[k]));
    const link = url ?? (linkKey ? d[linkKey] : undefined);
    if (linkKey && (!url || d[linkKey] === url))
        used.add(linkKey);
    const byKey = Object.keys(d).find((k) => BY_KEY.test(k) && d[k]);
    let subtitle = null;
    if (byKey) {
        subtitle = `by **${tidy(Array.isArray(d[byKey]) ? d[byKey].join(', ') : d[byKey]?.name ?? d[byKey], 100)}**`;
        used.add(byKey);
    }
    const description = pickText(d, textLimit ?? 300);
    const details = [];
    let list = [];
    let listMore = 0;
    let hidden = 0;
    for (const [key, raw] of Object.entries(d)) {
        if (used.has(key) || BIO_KEY.test(key) || (MEDIA_KEY.test(key) && findUrl(raw)))
            continue;
        if (Array.isArray(raw) && !list.length && raw.length >= (NUMBERED_KEY.test(key) ? 1 : 4) && raw.every((v) => v !== null && typeof v !== 'object')) {
            list = raw.slice(0, 10).map((v) => tidy(v, 120));
            listMore = raw.length - list.length;
            continue;
        }
        if (typeof raw === 'string' && (raw.length > 160 || (LINK_KEY.test(key) && !URL_RE.test(raw))))
            continue;
        const value = detailValue(key, raw);
        if (value === null)
            continue;
        if (details.length >= 12) {
            hidden++;
            continue;
        }
        details.push([LABELS[key] ?? humanLabel(key), value]);
    }
    return lookupCard({
        ctx, platform: platformOf(platform, link, d), title: heading, url: link, subtitle, description,
        thumbnail: thumbnail ?? pickThumbnail(d), image, details, list, listMore,
        footnote: [footnote?.replace(/^-#\s*/, ''), hidden ? `+${hidden} more field${hidden === 1 ? '' : 's'} not shown` : null].filter(Boolean).join(' · ') || null,
    });
}
/** First array found anywhere in the payload (providers return a bare array or { something: [...] }). */
function asList(data) {
    if (Array.isArray(data))
        return data;
    if (data && typeof data === 'object') {
        for (const value of Object.values(data))
            if (Array.isArray(value))
                return value;
    }
    return [];
}
const PRIMARY_KEY = /^(title|caption|text|name|username|content|headline|display_?name|body)$/i;
const LINKISH_KEY = /^(url|link|permalink|href|video_?url|play_?url)$/i;
const NUMERIC_HINT = /(like|view|comment|repost|share|follower|follow|play|score|count|upvote|karma|reply)/i;
function summariseItem(item) {
    if (typeof item === 'string')
        return { text: item.slice(0, 140) };
    if (!item || typeof item !== 'object')
        return { text: String(item) };
    let text = null;
    for (const [key, value] of Object.entries(item)) {
        if (typeof value === 'string' && value.trim() && PRIMARY_KEY.test(key)) {
            text = value;
            break;
        }
    }
    if (!text) {
        text = Object.values(item).find((v) => typeof v === 'string' && v.trim()) ?? '(no text)';
    }
    text = tidy(text, 140);
    const link = Object.entries(item).find(([key, value]) => LINKISH_KEY.test(key) && typeof value === 'string' && URL_RE.test(value))?.[1];
    const bits = Object.entries(item)
        .filter(([key, value]) => NUMERIC_HINT.test(key) && typeof value === 'number')
        .slice(0, 3)
        .map(([key, value]) => `${value.toLocaleString('en-GB')} ${humanLabel(key).toLowerCase().replace(/ count$/, 's')}`);
    return { text: link ? `[${text || 'open'}](${link})` : text, meta: bits.join(' · ') };
}
/** Renders a feed / search results / comments style array. Throws NotFoundError when it is empty. */
export function renderList({ ctx, platform, title, url, data, thumbnail, limit = 10, emptyMessage = 'Nothing found.' }) {
    const items = asList(data);
    if (!items.length)
        throw new NotFoundError(emptyMessage);
    const lines = items.slice(0, limit).map((item) => {
        const { text, meta } = summariseItem(item);
        return `${text}${meta ? `\n-# ${meta}` : ''}`;
    });
    const firstLink = items.map((it) => (it && typeof it === 'object' ? Object.values(it).find((v) => typeof v === 'string' && URL_RE.test(v)) : null)).find(Boolean);
    return lookupCard({
        ctx, platform: platformOf(platform, url ?? firstLink, null), title, url,
        subtitle: `-# ${items.length > limit ? `${limit} of ${items.length}` : items.length} result${items.length === 1 ? '' : 's'}`,
        thumbnail: thumbnail ?? pickThumbnail(items[0]), list: lines,
    });
}

/* ------------------------------------------------------------ leaf factory */
/**
 * Most lookups take exactly one free-text
 * identifier (a username, a URL, a search query) and return one object or
 * one list. This builds that shape; anything genuinely different (two
 * required values, a binary response, a bespoke summary) is written by hand
 * further down instead of bent to fit here.
 */
function lookupLeaf({ name, aliases, description, usage, examples, path, param, title, linkUrl, kind = 'object', ttl = 300, emptyMessage, required = true, argLabel = 'a value', textLimit }) {
    return {
        name, aliases, module: 'Lookups', dmSafe: true, description, usage, examples,
        cooldown: { uses: 4, windowMs: 12_000 },
        execute: async (ctx) => {
            const value = ctx.rest();
            if (required && !value)
                throw new UsageError(`Give ${argLabel}.`);
            const params = param && value ? { [param]: value } : undefined;
            const data = await bountyApi(path(value), params, ttl);
            const heading = typeof title === 'function' ? title(value) : title;
            const link = typeof linkUrl === 'function' ? linkUrl(value) : linkUrl;
            const platform = path(value).split('/')[2];
            return kind === 'list'
                ? ctx.send(renderList({ ctx, platform, title: heading, url: link, data, emptyMessage }))
                : ctx.send(renderObject({ ctx, platform, title: heading, url: link, data, textLimit, preferDataTitle: typeof title !== 'function' }));
        },
    };
}

/* ------------------------------------------------------------------ reddit */
const reddit = {
    name: 'reddit', module: 'Lookups', dmSafe: true,
    description: 'Subreddits, posts and Reddit search',
    subcommands: {
        subreddit: lookupLeaf({
            name: 'subreddit', description: 'A subreddit\'s subscriber count and description',
            usage: 'lookup reddit subreddit <name>', argLabel: 'a subreddit name',
            path: () => '/v1/reddit/subreddit', param: 'subreddit',
            title: (v) => `r/${v.replace(/^r\//i, '')}`, linkUrl: (v) => `https://reddit.com/r/${v.replace(/^r\//i, '')}`,
        }),
        posts: lookupLeaf({
            name: 'posts', description: 'Recent posts from a subreddit',
            usage: 'lookup reddit posts <name>', argLabel: 'a subreddit name',
            path: () => '/v1/reddit/subreddit/posts', param: 'subreddit', kind: 'list',
            title: (v) => `r/${v.replace(/^r\//i, '')} — recent posts`, emptyMessage: 'No posts found for that subreddit.',
        }),
        post: lookupLeaf({
            name: 'post', description: 'A Reddit post and its top comments',
            usage: 'lookup reddit post <url>', argLabel: 'a Reddit post URL',
            path: () => '/v1/reddit/post/comments', param: 'url', title: 'Reddit post',
        }),
        search: lookupLeaf({
            name: 'search', description: 'Search Reddit posts',
            usage: 'lookup reddit search <query>', argLabel: 'something to search for',
            path: () => '/v1/reddit/search', param: 'query', kind: 'list',
            title: (v) => `Reddit search — ${v}`, emptyMessage: 'No Reddit posts matched that search.',
        }),
    },
};

/* ------------------------------------------------------------------ twitch */
const twitch = {
    name: 'twitch', module: 'Lookups', dmSafe: true,
    description: 'Twitch profiles, VODs and clips',
    subcommands: {
        profile: lookupLeaf({
            name: 'profile', description: 'A channel\'s follower count and live status',
            usage: 'lookup twitch profile <handle>', argLabel: 'a Twitch handle',
            path: () => '/v1/twitch/profile', param: 'handle',
            title: (v) => v, linkUrl: (v) => `https://twitch.tv/${v}`,
        }),
        videos: lookupLeaf({
            name: 'videos', description: 'A channel\'s public VODs',
            usage: 'lookup twitch videos <handle>', argLabel: 'a Twitch handle',
            path: () => '/v1/twitch/videos', param: 'handle', kind: 'list',
            title: (v) => `${v} — VODs`, emptyMessage: 'No VODs found for that channel.',
        }),
        clip: lookupLeaf({
            name: 'clip', description: 'A specific Twitch clip',
            usage: 'lookup twitch clip <url>', argLabel: 'a Twitch clip URL',
            path: () => '/v1/twitch/clip', param: 'url', title: 'Twitch clip',
        }),
    },
};

/* -------------------------------------------------------------------- kick */
const kick = lookupLeaf({
    name: 'kick', description: 'A Kick clip\'s views, likes and channel info',
    usage: 'lookup kick <url>', argLabel: 'a Kick clip URL',
    path: () => '/v1/kick/clip', param: 'url', title: 'Kick clip',
});

/* ----------------------------------------------------------------- genius */
const genius = {
    name: 'genius', module: 'Lookups', dmSafe: true,
    description: 'Song info, lyrics and artist pages from Genius',
    subcommands: {
        search: lookupLeaf({
            name: 'search', description: 'Search Genius for a song',
            usage: 'lookup genius search <query>', argLabel: 'something to search for',
            path: () => '/v1/genius/search', param: 'query', kind: 'list',
            title: (v) => `Genius search — ${v}`, emptyMessage: 'No songs matched that search.',
        }),
        song: lookupLeaf({
            name: 'song', description: 'A song\'s Genius page info',
            usage: 'lookup genius song <title>', argLabel: 'a song title',
            path: () => '/v1/genius/song', param: 'title', title: (v) => v,
        }),
        lyrics: {
            ...lookupLeaf({
                name: 'lyrics', description: 'Full lyrics for a song',
                usage: 'lookup genius lyrics <title>', argLabel: 'a song title',
                path: () => '/v1/genius/lyrics', param: 'title',
                title: (v) => `${v} — lyrics`,
            }),
            // The same card as `music lyrics <song>`, from the same place (LRCLIB): every word, in as many messages as
            // it takes, where this used to stop after 1,800 characters (hesis, 2026-11-28: "lyrics … don't cut off").
            execute: async (ctx) => {
                const value = ctx.rest();
                if (!value)
                    throw new UsageError('Give a song title.');
                const { lyricsMessages, sendAll } = await import('../../music/lyrics.js');
                return sendAll((body) => ctx.send(body), await lyricsMessages({ query: value }, { named: true }));
            },
        },
        artist: lookupLeaf({
            name: 'artist', description: 'A Genius artist page',
            usage: 'lookup genius artist <name>', argLabel: 'an artist name',
            path: () => '/v1/genius/artist', param: 'name', title: (v) => v,
        }),
        songs: lookupLeaf({
            name: 'songs', description: 'An artist\'s songs on Genius',
            usage: 'lookup genius songs <artist>', argLabel: 'an artist name',
            path: () => '/v1/genius/artist/songs', param: 'name', kind: 'list',
            title: (v) => `${v} — songs`, emptyMessage: 'No songs found for that artist.',
        }),
        synced: {
            name: 'synced', aliases: ['lrc'], module: 'Lookups', dmSafe: true,
            description: 'Timestamped lyrics for a track',
            usage: 'lookup genius synced <artist> <track>',
            examples: ['lookup genius synced Queen Bohemian Rhapsody'],
            cooldown: { uses: 4, windowMs: 12_000 },
            execute: async (ctx) => {
                const artist = ctx.args[0];
                const track = ctx.args.slice(1).join(' ').trim();
                if (!artist || !track)
                    throw new UsageError('Give an artist, then the track title.', 'Example: `lookup genius synced Queen Bohemian Rhapsody`');
                const data = await bountyApi('/v1/genius/synced-lyrics', { artist, track });
                const lines = asList(data);
                const { lyricsCards, pagesOf, sendAll } = await import('../../music/lyrics.js');
                if (lines.length && lines[0] && typeof lines[0] === 'object' && 'text' in lines[0]) {
                    // Every line: the card holds the first part, and the rest carries on in plain messages after it
                    // (it used to show the first 40 lines only).
                    const all = lines.map((l) => {
                        const secs = Number(l.time ?? 0);
                        const stamp = `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
                        return `\`${stamp}\` ${l.text}`;
                    }).join('\n');
                    const [first, ...rest] = pagesOf(all, { first: 1500, room: 3800 });
                    const bodies = [
                        lookupCard({ ctx, platform: platformOf('genius'), title: track, subtitle: `by **${tidy(artist, 80)}** · synced lyrics`, body: first }),
                        ...rest.map((page) => ({
                            components: [new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(page))],
                            flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] },
                        })),
                    ];
                    return sendAll((body) => ctx.send(body), bodies);
                }
                // No timing for this one, only the words: the whole lyrics card instead.
                if (typeof data?.lyrics === 'string' && data.lyrics.trim())
                    return sendAll((body) => ctx.send(body), await lyricsCards({ title: track, artist, text: data.lyrics }, { named: true }));
                return ctx.send(renderObject({ ctx, platform: 'genius', title: `${track} — lyrics`, data, textLimit: 1800 }));
            },
        },
    },
};

/* -------------------------------------------------------------- soundcloud */
const soundcloud = {
    name: 'soundcloud', aliases: ['sc'], module: 'Lookups', dmSafe: true,
    description: 'SoundCloud artists and tracks',
    subcommands: {
        artist: lookupLeaf({
            name: 'artist', description: 'A SoundCloud artist\'s profile',
            usage: 'lookup soundcloud artist <handle>', argLabel: 'a SoundCloud handle',
            path: () => '/v1/soundcloud/artist', param: 'handle', title: (v) => v,
        }),
        tracks: lookupLeaf({
            name: 'tracks', description: 'An artist\'s recent tracks',
            usage: 'lookup soundcloud tracks <handle>', argLabel: 'a SoundCloud handle',
            path: () => '/v1/soundcloud/artist/tracks', param: 'handle', kind: 'list',
            title: (v) => `${v} — tracks`, emptyMessage: 'No tracks found for that artist.',
        }),
        track: lookupLeaf({
            name: 'track', description: 'A SoundCloud track\'s stats',
            usage: 'lookup soundcloud track <url>', argLabel: 'a SoundCloud track URL',
            path: () => '/v1/soundcloud/track', param: 'url', title: 'SoundCloud track',
        }),
    },
};

/* --------------------------------------------------------- spotify catalog */
const spotifyCatalog = {
    name: 'spotify', module: 'Lookups', dmSafe: true,
    description: 'Spotify track, album, artist and playlist lookups (not the "now playing" one)',
    subcommands: {
        track: lookupLeaf({
            name: 'track', description: 'A Spotify track\'s details',
            usage: 'lookup spotify track <url or id>', argLabel: 'a Spotify track URL or ID',
            path: () => '/v1/spotify/track', param: 'url', title: 'Spotify track',
        }),
        album: lookupLeaf({
            name: 'album', description: 'A Spotify album and its tracklist',
            usage: 'lookup spotify album <url or id>', argLabel: 'a Spotify album URL or ID',
            path: () => '/v1/spotify/album', param: 'url', title: 'Spotify album',
        }),
        artist: lookupLeaf({
            name: 'artist', description: 'A Spotify artist\'s profile',
            usage: 'lookup spotify artist <url or id>', argLabel: 'a Spotify artist URL or ID',
            path: () => '/v1/spotify/artist', param: 'url', title: 'Spotify artist',
        }),
        top: lookupLeaf({
            name: 'top', aliases: ['toptracks'], description: 'An artist\'s top 10 tracks',
            usage: 'lookup spotify top <url or id>', argLabel: 'a Spotify artist URL or ID',
            path: () => '/v1/spotify/artist/top-tracks', param: 'url', kind: 'list',
            title: 'Top tracks', emptyMessage: 'No top tracks found.',
        }),
        playlist: lookupLeaf({
            name: 'playlist', description: 'A Spotify playlist\'s tracklist',
            usage: 'lookup spotify playlist <url or id>', argLabel: 'a Spotify playlist URL or ID',
            path: () => '/v1/spotify/playlist', param: 'url', title: 'Spotify playlist',
        }),
        search: lookupLeaf({
            name: 'search', description: 'Search Spotify\'s catalogue',
            usage: 'lookup spotify search <query>', argLabel: 'something to search for',
            path: () => '/v1/spotify/search', param: 'query', kind: 'list',
            title: (v) => `Spotify search — ${v}`, emptyMessage: 'Nothing matched that search.',
        }),
        preview: {
            name: 'preview', aliases: ['clip', 'sample'], module: 'Lookups', dmSafe: true,
            description: 'A 30-second preview of a song, as a file you can play',
            usage: 'lookup spotify preview <song link or name>',
            examples: ['lookup spotify preview https://open.spotify.com/track/…', 'lookup spotify preview hollywood\'s bleeding'],
            cooldown: { uses: 3, windowMs: 15_000 },
            execute: async (ctx) => {
                const value = ctx.rest();
                if (!value)
                    throw new UsageError('Give a Spotify song link, or the song to search for.');
                const p = await bountyApi('/v1/spotify/preview', { query: value }, 600);
                const res = await fetch(p.preview, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
                const size = Number(res?.headers.get('content-length') ?? 0);
                if (!res?.ok || size > 6 * 1024 * 1024)
                    throw new UpstreamError('The preview could not be downloaded right now.', 'Try again in a minute.');
                const audio = Buffer.from(await res.arrayBuffer());
                if (!audio.length || audio.length > 6 * 1024 * 1024)
                    throw new UpstreamError('The preview could not be downloaded right now.', 'Try again in a minute.');
                const file = `${String(p.title ?? 'preview').normalize('NFKD').replace(/[^\w\s.-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'preview'}.${p.ext === 'm4a' ? 'm4a' : 'mp3'}`;
                return ctx.send({
                    ...lookupCard({
                        ctx, platform: platformOf('spotify'), title: p.title, url: p.spotify,
                        subtitle: `by **${tidy(p.artist, 80)}** · 30s preview`, thumbnail: p.artwork, file, button: false,
                    }),
                    files: [new AttachmentBuilder(audio, { name: file })],
                });
            },
        },
        // The same player as `spotify play` (spotifyplay.js), here because `/spotify` has no slash slot of its own.
        play: { ...spotifyPlay, usage: 'lookup spotify play <song or Spotify link>', examples: ['lookup spotify play blinding lights'] },
        new: lookupLeaf({
            name: 'new', aliases: ['releases'], description: 'Newly released albums and singles',
            required: false, path: () => '/v1/spotify/new-releases', kind: 'list',
            title: 'New releases', emptyMessage: 'No new releases right now.',
        }),
    },
};

/* --------------------------------------------------------------- telegram */
const telegram = {
    name: 'telegram', module: 'Lookups', dmSafe: true,
    description: 'Public Telegram channel info and recent posts',
    subcommands: {
        channel: lookupLeaf({
            name: 'channel', description: 'A public Telegram channel\'s stats',
            usage: 'lookup telegram channel <name>', argLabel: 'a public channel name',
            path: () => '/v1/telegram/channel', param: 'channel', title: (v) => v,
        }),
        posts: lookupLeaf({
            name: 'posts', description: 'Recent posts from a Telegram channel',
            usage: 'lookup telegram posts <name>', argLabel: 'a public channel name',
            path: () => '/v1/telegram/channel/posts', param: 'channel', kind: 'list',
            title: (v) => `${v} — recent posts`, emptyMessage: 'No posts found for that channel.',
        }),
    },
};

/* -------------------------------------------------------------- pinterest */
const pinterest = {
    name: 'pinterest', aliases: ['pin'], module: 'Lookups', dmSafe: true,
    description: 'Pinterest pins, boards and search',
    subcommands: {
        search: lookupLeaf({
            name: 'search', description: 'Search Pinterest pins',
            usage: 'lookup pinterest search <query>', argLabel: 'something to search for',
            path: () => '/v1/pinterest/search', param: 'query', kind: 'list',
            title: (v) => `Pinterest search — ${v}`, emptyMessage: 'No pins matched that search.',
        }),
        pin: lookupLeaf({
            name: 'pin', description: 'A specific pin',
            usage: 'lookup pinterest pin <id>', argLabel: 'a pin ID',
            path: () => '/v1/pinterest/pin', param: 'id', title: 'Pinterest pin',
        }),
        boards: lookupLeaf({
            name: 'boards', description: 'A user\'s public boards',
            usage: 'lookup pinterest boards <username>', argLabel: 'a Pinterest username',
            path: () => '/v1/pinterest/user/boards', param: 'username', kind: 'list',
            title: (v) => `${v} — boards`, emptyMessage: 'No public boards found for that user.',
        }),
        board: {
            name: 'board', module: 'Lookups', dmSafe: true,
            description: 'A specific board',
            usage: 'lookup pinterest board <username> <board>',
            cooldown: { uses: 4, windowMs: 12_000 },
            execute: async (ctx) => {
                const username = ctx.args[0];
                const board = ctx.args[1];
                if (!username || !board)
                    throw new UsageError('Give a username, then the board name.', 'Example: `lookup pinterest board someuser recipes`');
                const data = await bountyApi('/v1/pinterest/board', { username, board });
                return ctx.send(renderObject({ ctx, platform: 'pinterest', title: `${username}/${board}`, data }));
            },
        },
    },
};

/* -------------------------------------------------------------- apple music */
const applemusic = {
    name: 'applemusic', aliases: ['am'], module: 'Lookups', dmSafe: true,
    description: 'Apple Music search, tracks, albums and artists',
    subcommands: {
        search: lookupLeaf({
            name: 'search', description: 'Search Apple Music',
            usage: 'lookup applemusic search <query>', argLabel: 'something to search for',
            path: () => '/v1/apple-music/search', param: 'query', kind: 'list',
            title: (v) => `Apple Music search — ${v}`, emptyMessage: 'Nothing matched that search.',
        }),
        artist: lookupLeaf({
            name: 'artist', description: 'An Apple Music artist page',
            usage: 'lookup applemusic artist <url>', argLabel: 'an Apple Music artist URL',
            path: () => '/v1/apple-music/artist', param: 'url', title: 'Apple Music artist',
        }),
        track: lookupLeaf({
            name: 'track', description: 'An Apple Music track\'s details',
            usage: 'lookup applemusic track <url>', argLabel: 'an Apple Music track URL',
            path: () => '/v1/apple-music/track', param: 'url', title: 'Apple Music track',
        }),
        album: lookupLeaf({
            name: 'album', description: 'An Apple Music album and its tracklist',
            usage: 'lookup applemusic album <url>', argLabel: 'an Apple Music album URL',
            path: () => '/v1/apple-music/album', param: 'url', title: 'Apple Music album',
        }),
    },
};

/* ------------------------------------------------------------------ crypto */
function summariseCoinPrice(id, priceData) {
    const parts = Object.entries(priceData ?? {})
        .slice(0, 5)
        .map(([k, v]) => `${humanLabel(k)} **${typeof v === 'number' ? v.toLocaleString('en-GB', { maximumFractionDigits: 6 }) : v}**`);
    return `**${tidy(id, 40)}**\n-# ${parts.join(' · ') || 'no data'}`;
}
const crypto = {
    name: 'crypto', module: 'Lookups', dmSafe: true,
    description: 'Cryptocurrency prices and market data',
    subcommands: {
        price: {
            name: 'price', module: 'Lookups', dmSafe: true,
            description: 'Current price for one or more coins',
            usage: 'lookup crypto price <coin_ids>',
            examples: ['lookup crypto price bitcoin,ethereum'],
            cooldown: { uses: 4, windowMs: 12_000 },
            execute: async (ctx) => {
                const ids = ctx.rest();
                if (!ids)
                    throw new UsageError('Give one or more CoinGecko coin IDs, comma-separated.', 'Example: `lookup crypto price bitcoin,ethereum`');
                const data = await bountyApi('/v1/crypto/price', { ids }, 60);
                const lines = Object.entries(data ?? {}).map(([id, priceData]) => summariseCoinPrice(id, priceData));
                if (!lines.length)
                    throw new NotFoundError('No prices found for that. Use CoinGecko IDs, like `bitcoin`, not tickers like `BTC`.');
                return ctx.send(lookupCard({ ctx, platform: platformOf('crypto'), title: 'Crypto prices', subtitle: `-# ${lines.length} coin${lines.length === 1 ? '' : 's'}`, list: lines, url: 'https://www.coingecko.com', button: false }));
            },
        },
        coin: lookupLeaf({
            name: 'coin', description: 'Full metadata for a coin',
            usage: 'lookup crypto coin <coin_id>', argLabel: 'a CoinGecko coin ID, like `bitcoin`',
            path: (v) => `/v1/crypto/coin/${encodeURIComponent(v)}`, title: (v) => v,
        }),
        trending: lookupLeaf({
            name: 'trending', description: 'Top trending coins right now',
            required: false, path: () => '/v1/crypto/trending', kind: 'list',
            title: 'Trending coins', emptyMessage: 'Nothing trending right now.',
        }),
        global: lookupLeaf({
            name: 'global', description: 'Global crypto market stats',
            required: false, path: () => '/v1/crypto/global',
            title: 'Global crypto market',
        }),
        search: lookupLeaf({
            name: 'search', description: 'Search for a coin by name or symbol',
            usage: 'lookup crypto search <query>', argLabel: 'something to search for',
            path: () => '/v1/crypto/search', param: 'query', kind: 'list',
            title: (v) => `Crypto search — ${v}`, emptyMessage: 'No coins matched that search.',
        }),
    },
};

/* --------------------------------------------------------------- minecraft */
const minecraft = {
    name: 'minecraft', aliases: ['mc'], module: 'Lookups', dmSafe: true,
    description: 'Minecraft Java profiles, skins and UUIDs',
    // `,minecraft kreek`: the skin card (minecraftcard.js).
    usage: 'minecraft <username>',
    examples: ['minecraft Notch'],
    cooldown: { uses: 4, windowMs: 12_000 },
    slashRunName: 'skin',
    execute: minecraftCard,
    subcommands: {
        profile: {
            name: 'profile', module: 'Lookups', dmSafe: true,
            description: 'A player\'s skin, UUID and NameMC link, as a card',
            usage: 'lookup minecraft profile <username>',
            cooldown: { uses: 4, windowMs: 12_000 },
            execute: minecraftCard,
        },
        uuid: lookupLeaf({
            name: 'uuid', description: 'A username\'s UUID',
            usage: 'lookup minecraft uuid <username>', argLabel: 'a Minecraft Java username',
            path: () => '/v1/minecraft/uuid', param: 'username', title: (v) => `${v} — UUID`,
        }),
    },
};

/* --------------------------------------------------------------- valorant */
function splitRiotId(input) {
    const idx = input.lastIndexOf('#');
    if (idx === -1)
        throw new UsageError('Give a Riot ID in the form `Name#Tag`.', 'Example: `TenZ#0000`');
    return { name: input.slice(0, idx).trim(), tag: input.slice(idx + 1).trim() };
}
function valorantRanked(name, description, usage, path, kind, emptyMessage) {
    return {
        name, module: 'Lookups', dmSafe: true, description, usage,
        examples: [`${usage.replace('<region> <name#tag>', 'na TenZ#0000')}`],
        cooldown: { uses: 4, windowMs: 12_000 },
        execute: async (ctx) => {
            if (ctx.args.length < 2)
                throw new UsageError('Give a region, then a Riot ID.', 'Example: `' + usage.replace('<region> <name#tag>', 'na TenZ#0000') + '` — region is na, eu, ap or kr.');
            const [affinity, ...rest] = ctx.args;
            const { name: riotName, tag } = splitRiotId(rest.join(' '));
            const data = await bountyApi(path, { name: riotName, tag, affinity: affinity.toLowerCase() }, 120);
            return kind === 'list'
                ? ctx.send(renderList({ ctx, platform: 'valorant', title: `${riotName}#${tag} — ${description.toLowerCase()}`, data, emptyMessage }))
                : ctx.send(renderObject({ ctx, platform: 'valorant', title: `${riotName}#${tag} — ${description.toLowerCase()}`, data }));
        },
    };
}
const valorant = {
    name: 'valorant', aliases: ['val'], module: 'Lookups', dmSafe: true,
    description: 'Valorant accounts, rank and match history',
    // `,valorant alym#0706`: the card (valorantcard.js), account and rank on top, one game at a time under it.
    usage: 'valorant <name#tag> [region]',
    examples: ['valorant TenZ#0000', 'valorant na TenZ#0000'],
    cooldown: { uses: 4, windowMs: 12_000 },
    slashRunName: 'card',
    execute: valorantCard,
    subcommands: {
        account: {
            name: 'account', module: 'Lookups', dmSafe: true,
            description: 'A Valorant account\'s rank and recent games, as a card',
            usage: 'lookup valorant account <name#tag> [region]',
            examples: ['lookup valorant account TenZ#0000'],
            cooldown: { uses: 4, windowMs: 12_000 },
            execute: valorantCard,
        },
        mmr: valorantRanked('mmr', 'Current rank and RR', 'lookup valorant mmr <region> <name#tag>', '/v1/valorant/mmr', 'object'),
        history: valorantRanked('history', 'Ranked RR history, match by match', 'lookup valorant history <region> <name#tag>', '/v1/valorant/mmr/history', 'list', 'No ranked history found.'),
        matches: valorantRanked('matches', 'Recent match history', 'lookup valorant matches <region> <name#tag>', '/v1/valorant/matches', 'list', 'No recent matches found.'),
    },
};

/* ---------------------------------------------------------------- youtube */
const youtube = {
    name: 'youtube', aliases: ['yt'], module: 'Lookups', dmSafe: true,
    description: 'YouTube channels, videos and search',
    subcommands: {
        channel: lookupLeaf({
            name: 'channel', description: 'A channel\'s subscriber and view counts',
            usage: 'lookup youtube channel <handle>', argLabel: 'a channel handle, like @MrBeast',
            path: () => '/v1/youtube/channel', param: 'handle',
            title: (v) => v, linkUrl: (v) => `https://youtube.com/${v.replace(/^@/, '')}`.replace('youtube.com/', 'youtube.com/@'),
        }),
        videos: lookupLeaf({
            name: 'videos', description: 'A channel\'s most recent videos',
            usage: 'lookup youtube videos <handle>', argLabel: 'a channel handle, like @MrBeast',
            path: () => '/v1/youtube/channel/videos', param: 'handle', kind: 'list',
            title: (v) => `${v} — recent videos`, emptyMessage: 'No videos found for that channel.',
        }),
        video: lookupLeaf({
            name: 'video', description: 'A video\'s views, likes and details',
            usage: 'lookup youtube video <url>', argLabel: 'a YouTube video URL or ID',
            path: () => '/v1/youtube/video', param: 'url', title: 'YouTube video',
        }),
        comments: lookupLeaf({
            name: 'comments', description: 'A video\'s top comments',
            usage: 'lookup youtube comments <url>', argLabel: 'a YouTube video URL or ID',
            path: () => '/v1/youtube/video/comments', param: 'url', kind: 'list',
            title: 'Top comments', emptyMessage: 'No comments found.',
        }),
        search: lookupLeaf({
            name: 'search', description: 'Search YouTube',
            usage: 'lookup youtube search <query>', argLabel: 'something to search for',
            path: () => '/v1/youtube/search', param: 'query', kind: 'list',
            title: (v) => `YouTube search — ${v}`, emptyMessage: 'Nothing matched that search.',
        }),
        playlist: lookupLeaf({
            name: 'playlist', description: 'A playlist\'s videos',
            usage: 'lookup youtube playlist <id>', argLabel: 'a YouTube playlist ID',
            path: () => '/v1/youtube/playlist', param: 'playlist_id', kind: 'list',
            title: 'YouTube playlist', emptyMessage: 'No videos found in that playlist.',
        }),
    },
};

/* ---------------------------------------------------------------- bluesky */
const bluesky = {
    name: 'bluesky', aliases: ['bsky'], module: 'Lookups', dmSafe: true,
    description: 'Bluesky profiles and posts',
    subcommands: {
        profile: lookupLeaf({
            name: 'profile', description: 'A Bluesky profile\'s bio and follower count',
            usage: 'lookup bluesky profile <handle>', argLabel: 'a Bluesky handle, like user.bsky.social',
            path: () => '/v1/bluesky/profile', param: 'handle',
            title: (v) => v, linkUrl: (v) => `https://bsky.app/profile/${v}`,
        }),
        posts: lookupLeaf({
            name: 'posts', description: 'A user\'s recent Bluesky posts',
            usage: 'lookup bluesky posts <handle>', argLabel: 'a Bluesky handle, like user.bsky.social',
            path: () => '/v1/bluesky/user/posts', param: 'handle', kind: 'list',
            title: (v) => `${v} — recent posts`, emptyMessage: 'No posts found for that handle.',
        }),
        post: lookupLeaf({
            name: 'post', description: 'A specific Bluesky post',
            usage: 'lookup bluesky post <url>', argLabel: 'a Bluesky post URL',
            path: () => '/v1/bluesky/post', param: 'url', title: 'Bluesky post',
        }),
    },
};

/* ------------------------------------------------------------------ media */
const media = lookupLeaf({
    name: 'media', aliases: ['download', 'dl'],
    description: 'Grab direct video, image or audio links from a TikTok, X, Reddit or Bluesky post',
    usage: 'lookup media <url>', argLabel: 'a post/video URL', ttl: 60,
    path: () => '/v1/download/media', param: 'url', title: 'Direct media links',
});

/* -------------------------------------------------------------------- web */
const web = {
    name: 'web', module: 'Lookups', dmSafe: true,
    description: 'Screenshot one element on a page',
    subcommands: {
        element: {
            name: 'element', module: 'Lookups', dmSafe: true,
            description: 'Screenshot one element on a page by CSS selector',
            usage: 'lookup web element <url> <selector>',
            examples: ['lookup web element example.com .hero-banner'],
            cooldown: { uses: 3, windowMs: 20_000 },
            execute: async (ctx) => {
                const url = ctx.args[0];
                const selector = ctx.args.slice(1).join(' ').trim();
                if (!url || !selector)
                    throw new UsageError('Give a URL, then a CSS selector.', 'Example: `lookup web element example.com .hero-banner`');
                const { buffer, ext } = await bountyBinary('/v1/screenshot/element', { url, selector });
                const file = new AttachmentBuilder(buffer, { name: `element.${ext}` });
                return ctx.send({
                    files: [file],
                    ...lookupCard({ ctx, platform: platformOf('web'), title: 'Element screenshot', subtitle: `-# \`${tidy(selector, 80)}\` on ${tidy(url, 120)}`, image: `attachment://element.${ext}`, button: false }),
                });
            },
        },
    },
};

/* ------------------------------------------------------------------- root */
export const lookup = defineCommand({
    name: 'lookup',
    aliases: ['lookups'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Weather, words and public profiles across dozens of platforms',
    usage: '[platform | length]',
    // `lookup 4` lists free 4-character usernames (droplookup.js); a bare `lookup` lists the platforms as before.
    execute: (ctx) => lookupRoot(ctx, () => ctx.send({ title: `${ctx.guildConfig?.prefix ?? ','}lookup`, description: describeSubcommands(lookup, ctx.guildConfig?.prefix ?? ',') })),
    subcommands: {
        usernames: usernamesLookup,
        // weather, urban, define: free APIs, no key needed (../web-lookups.js)
        ...lookupExtraSubcommands,
        reddit, twitch, kick, genius, soundcloud,
        spotify: spotifyCatalog, telegram, pinterest, applemusic,
        crypto, minecraft, valorant, youtube, bluesky, media, web,
    },
});
