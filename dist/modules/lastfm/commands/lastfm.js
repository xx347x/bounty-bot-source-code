/**
 * Last.fm.
 *
 * Needs LASTFM_API_KEY in the environment; every command says so plainly if it
 * is missing rather than failing with a blank embed.
 *
 * Responses are cached briefly — `whoknows` asks the API once per member of
 * the server, which without caching is a rate limit waiting to happen.
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, ThumbnailBuilder } from 'discord.js';
import { eq, isNotNull } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UpstreamError, UsageError } from '../../../core/errors.js';
import { card, statBlock, statPlain, ts } from '../../../core/branding.js';
import { coverOf } from '../../../core/cover.js';
import { emoji, hasIcon } from '../../../core/emoji.js';
import { remember } from '../../../core/cache.js';
import { logger } from '../../../core/logger.js';
import { nowPlayingPng } from '../nowcard.js';
import { db, invalidateUser, schema } from '../../../db/index.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../../../core/emoji.js';
const API = 'https://ws.audioscrobbler.com/2.0/';
const RED = 0xd51007;
/** One place that knows how to talk to Last.fm, with the failures named. */
async function api(method, params, ttl = 30) {
    const key = process.env.LASTFM_API_KEY;
    if (!key) {
        throw new UpstreamError('Last.fm is not configured on this instance.', 'The host needs to set LASTFM_API_KEY. Keys are free at last.fm/api/account/create.');
    }
    const query = new URLSearchParams({ method, api_key: key, format: 'json', ...params });
    const cacheKey = `bounty:lfm:${method}:${JSON.stringify(params)}`;
    return remember(cacheKey, ttl, async () => {
        const response = await fetch(`${API}?${query}`, {
            headers: { 'user-agent': 'Bounty/1.0' },
            signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        if (!response)
            throw new UpstreamError('Last.fm did not respond in time.');
        const body = await response.json();
        if (body.error) {
            if (body.error === 6)
                throw new NotFoundError('Last.fm has no user by that name.');
            throw new UpstreamError(`Last.fm said: ${body.message ?? 'unknown error'}`);
        }
        return body;
    });
}
/** Throws NotFoundError when Last.fm has no such user (used by `/settings` before linking). */
export const lastfmUserExists = (username) => api('user.getinfo', { user: username }, 300);
/** The Last.fm username for a Discord user, or a helpful refusal. */
async function usernameFor(ctx, index = 0) {
    const explicit = ctx.args[index];
    if (explicit && !/^<@!?\d+>$/.test(explicit))
        return explicit;
    const target = explicit ? await ctx.resolveUser(index) : ctx.author;
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, target.id)).limit(1);
    if (!row?.lastfmUsername) {
        throw new UsageError(target.id === ctx.author.id
            ? 'You have not linked a Last.fm account.'
            : `${target.username} has not linked a Last.fm account.`, `Link one with \`${ctx.guildConfig.prefix}lastfm set <username>\`.`);
    }
    return row.lastfmUsername;
}
const artOf = (item) => item.image?.filter((i) => i['#text']).pop()?.['#text'] || undefined;
const artistName = (track) => track.artist['#text'] ?? track.artist.name ?? 'Unknown';
/* -------------------------------------------------------------- commands */
export const lastfm = defineCommand({
    name: 'lastfm',
    aliases: ['lf', 'fm'],
    module: 'LastFM',
    dmSafe: true,
    description: 'Last.fm scrobbles, charts and leaderboards',
    cooldown: { uses: 5, windowMs: 12_000 },
    /** Bare `,fm` shows what you are playing now. */
    execute: async (ctx) => nowPlaying(ctx),
    subcommands: {
        set: {
            name: 'set', aliases: ['login', 'link'], module: 'LastFM', dmSafe: true,
            description: 'Link your Last.fm account',
            usage: 'lastfm set <username>',
            execute: async (ctx) => {
                const username = ctx.args[0];
                if (!username)
                    throw new UsageError('Give your Last.fm username.');
                // Confirm it exists before saving, so a typo fails here not later.
                await api('user.getinfo', { user: username }, 300);
                await db.insert(schema.users)
                    .values({ id: ctx.author.id, lastfmUsername: username })
                    .onConflictDoUpdate({ target: schema.users.id, set: { lastfmUsername: username } });
                await invalidateUser(ctx.author.id);
                return ctx.ok(`Linked to **${username}**. Try \`${ctx.guildConfig.prefix}fm\`.`);
            },
        },
        logout: {
            name: 'logout', aliases: ['unlink'], module: 'LastFM', dmSafe: true,
            description: 'Unlink your Last.fm account',
            execute: async (ctx) => {
                await db.update(schema.users).set({ lastfmUsername: null })
                    .where(eq(schema.users.id, ctx.author.id));
                await invalidateUser(ctx.author.id);
                return ctx.ok('Unlinked.');
            },
        },
        nowplaying: {
            name: 'nowplaying', aliases: ['np', 'now'], module: 'LastFM', dmSafe: true,
            description: 'What you are listening to right now',
            usage: 'lastfm nowplaying [user]',
            execute: async (ctx) => nowPlaying(ctx),
        },
        latest: {
            name: 'latest', aliases: ['recent'], module: 'LastFM', dmSafe: true,
            description: 'Your last ten scrobbles',
            usage: 'lastfm latest [user]',
            execute: async (ctx) => {
                const user = await usernameFor(ctx);
                const data = await api('user.getrecenttracks', { user, limit: '10' }, 20);
                const tracks = data.recenttracks.track ?? [];
                if (!tracks.length)
                    throw new NotFoundError(`**${user}** has no scrobbles.`);
                return ctx.send(card({
                    thumbnail: artOf(tracks[0]),
                    sections: [
                        `## ${emoji('clock_violet')}  ${user}'s recent tracks`,
                        tracks.map((t, i) => `${i === 0 ? emoji('wave') : `\`${String(i + 1).padStart(2, '0')}\``} **${t.name}**\n-# ${artistName(t)}`)
                            .join('\n'),
                    ],
                }));
            },
        },
        topartists: {
            name: 'topartists', aliases: ['ta', 'artists'], module: 'LastFM', dmSafe: true,
            description: 'Your most played artists',
            usage: 'lastfm topartists [period]',
            examples: ['lastfm topartists 7day', 'lastfm topartists overall'],
            execute: async (ctx) => topList(ctx, 'artist'),
        },
        topalbums: {
            name: 'topalbums', aliases: ['tal', 'albums'], module: 'LastFM', dmSafe: true,
            description: 'Your most played albums',
            usage: 'lastfm topalbums [period]',
            execute: async (ctx) => topList(ctx, 'album'),
        },
        toptracks: {
            name: 'toptracks', aliases: ['tt', 'tracks'], module: 'LastFM', dmSafe: true,
            description: 'Your most played tracks',
            usage: 'lastfm toptracks [period]',
            execute: async (ctx) => topList(ctx, 'track'),
        },
        artistplays: {
            name: 'artistplays', aliases: ['ap'], module: 'LastFM', dmSafe: true,
            description: 'How many times you have played an artist',
            usage: 'lastfm artistplays <artist>',
            execute: async (ctx) => {
                const artist = ctx.rest();
                if (!artist)
                    throw new UsageError('Name the artist.');
                const user = await usernameFor(ctx, 99);
                const data = await api('artist.getinfo', { artist, username: user }, 120);
                return ctx.send(card({
                    sections: [
                        `## ${emoji('members_blue')}  [${data.artist.name}](${data.artist.url})`,
                        statPlain(emoji('chart_green'), `${user}'s plays`, `**${Number(data.artist.stats.userplaycount ?? 0).toLocaleString('en-GB')}**`),
                    ],
                }));
            },
        },
        trackplays: {
            name: 'trackplays', aliases: ['tp'], module: 'LastFM', dmSafe: true,
            description: 'How many times you have played a track',
            usage: 'lastfm trackplays <artist - track>',
            examples: ['lastfm trackplays Radiohead - Creep'],
            execute: async (ctx) => {
                const [artist, track] = ctx.rest().split(' - ').map((s) => s.trim());
                if (!artist || !track)
                    throw new UsageError('Use `artist - track`.');
                const user = await usernameFor(ctx, 99);
                const data = await api('track.getinfo', { artist, track, username: user }, 120);
                return ctx.send(card({
                    sections: [
                        `## ${emoji('music2_violet')}  [${data.track.name}](${data.track.url})`,
                        statPlain(emoji('chart_green'), `${user}'s plays`, `**${Number(data.track.userplaycount ?? 0).toLocaleString('en-GB')}**`),
                    ],
                }));
            },
        },
        cover: {
            name: 'cover', aliases: ['art'], module: 'LastFM', dmSafe: true,
            description: 'Album art for what is playing',
            usage: 'lastfm cover [user]',
            execute: async (ctx) => {
                const user = await usernameFor(ctx);
                const data = await api('user.getrecenttracks', { user, limit: '1' }, 15);
                const track = data.recenttracks.track?.[0];
                const art = track && artOf(track);
                if (!art)
                    throw new NotFoundError('No album art on that track.');
                return ctx.send(card({
                    image: art.replace(/\/\d+s\//, '/1000x1000/'),
                    sections: [`## ${emoji('image_pink')}  ${track.album?.['#text'] ?? track.name}\n-# ${artistName(track)}`],
                }));
            },
        },
        profile: {
            name: 'profile', aliases: ['taste', 'stats'], module: 'LastFM', dmSafe: true,
            description: 'Scrobble totals and account age',
            usage: 'lastfm profile [user]',
            execute: async (ctx) => {
                const user = await usernameFor(ctx);
                const data = await api('user.getinfo', { user }, 300);
                const u = data.user;
                return ctx.send(card({
                    thumbnail: artOf(u),
                    sections: [
                        `## ${emoji('id_pink')}  [${u.name}](${u.url})`,
                        statBlock(statPlain(emoji('chart_green'), 'Scrobbles', `**${Number(u.playcount).toLocaleString('en-GB')}**`), statPlain(emoji('members_blue'), 'Artists', Number(u.artist_count ?? 0).toLocaleString('en-GB')), statPlain(emoji('image_pink'), 'Albums', Number(u.album_count ?? 0).toLocaleString('en-GB')), statPlain(emoji('music2_violet'), 'Tracks', Number(u.track_count ?? 0).toLocaleString('en-GB')), statPlain(emoji('calendar_pink'), 'Since', `<t:${u.registered.unixtime}:D>`)),
                    ],
                }));
            },
        },
        whoknows: {
            name: 'whoknows', aliases: ['wk'], module: 'LastFM',
            description: 'Who in this server listens to an artist most',
            usage: 'lastfm whoknows <artist>',
            cooldown: { uses: 1, windowMs: 30_000, scope: 'guild' },
            execute: async (ctx) => whoKnows(ctx, 'artist'),
        },
        whoknowsalbum: {
            name: 'whoknowsalbum', aliases: ['wka'], module: 'LastFM',
            description: 'Who listens to an album most',
            usage: 'lastfm whoknowsalbum <artist - album>',
            cooldown: { uses: 1, windowMs: 30_000, scope: 'guild' },
            execute: async (ctx) => whoKnows(ctx, 'album'),
        },
        crowns: {
            name: 'crowns', aliases: ['crown'], module: 'LastFM',
            description: 'Artists you are the top listener for',
            execute: async (ctx) => ctx.send(card({
                sections: [
                    `## ${emoji('crown_amber')}  Crowns`,
                    'Crowns are awarded as `whoknows` is run — each one records who came '
                        + `first for that artist.\n\nRun \`${ctx.guildConfig.prefix}lastfm whoknows <artist>\` `
                        + 'a few times and they start filling in.',
                ],
            })),
        },
        collage: {
            name: 'collage', aliases: ['chart', 'grid'], module: 'LastFM', dmSafe: true,
            description: 'Grid of your top album covers',
            usage: 'lastfm collage [3x3|4x4|5x5] [period]',
            examples: ['lastfm collage 3x3 7day'],
            cooldown: { uses: 2, windowMs: 20_000 },
            execute: async (ctx) => {
                const size = (ctx.args.find((a) => /^\d x?\d$|^\dx\d$/.test(a)) ?? '3x3').replace(' ', '');
                const [cols] = size.split('x').map(Number);
                const period = normalisePeriod(ctx.args.find((a) => /day|week|month|year|overall/.test(a)));
                const user = await usernameFor(ctx, 99);
                const count = cols * cols;
                const data = await api('user.gettopalbums', { user, period, limit: String(count) }, 120);
                const albums = data.topalbums.album ?? [];
                if (!albums.length)
                    throw new NotFoundError('Not enough scrobbles for a grid.');
                // Text grid rather than a rendered image: no canvas dependency, and it
                // stays readable on mobile where a 5x5 image is unreadable anyway.
                return ctx.send(card({
                    thumbnail: artOf(albums[0]),
                    sections: [
                        `## ${emoji('image_pink')}  ${user}'s top ${albums.length} albums\n-# ${period}`,
                        albums.map((a, i) => `${i === 0 ? emoji('crown_amber') : `\`${String(i + 1).padStart(2, '0')}\``} **${a.name}**\n-# ${artistName(a)} · ${Number(a.playcount).toLocaleString('en-GB')} plays`)
                            .join('\n'),
                    ],
                }));
            },
        },
    },
});
/* -------------------------------------------------------------- helpers */
/** Last.fm's grey star, used when a track has no cover: better no picture than that. */
const NO_ART = '2a96cbd8b46e442fc41c2b86b821562f';
/** Names go inside markdown links and bold, so the characters that would break them are escaped. */
const esc = (text) => String(text ?? '').replace(/([*_`~|\\[\]])/g, '\\$1');
const plays = (n, what) => `${Number(n).toLocaleString('en-GB')} play${Number(n) === 1 ? '' : 's'} of this ${what}`;
/**
 * The now-playing card: a small "Last played 2 hours ago • user" line, the
 * track as a link, the artist and album, the cover beside them, and the
 * play counts underneath. Text only, no icons; the card's edge takes the
 * cover's colour.
 */
async function nowPlaying(ctx) {
    const user = await usernameFor(ctx);
    const data = await api('user.getrecenttracks', { user, limit: '1' }, 15);
    const track = data.recenttracks.track?.[0];
    if (!track)
        throw new NotFoundError(`**${user}** has not scrobbled anything.`);
    const live = Boolean(track['@attr']?.nowplaying);
    const artist = artistName(track);
    const album = track.album?.['#text'] || null;
    const none = () => null;
    const [info, albumInfo, profile] = await Promise.all([
        api('track.getinfo', { artist, track: track.name, username: user }, 60).catch(none),
        album ? api('album.getinfo', { artist, album, username: user }, 60).catch(none) : null,
        api('user.getinfo', { user }, 60).catch(none),
    ]);
    const art = artOf(track);
    const realArt = art && !art.includes(NO_ART) ? art : null;
    const profileUrl = `https://www.last.fm/user/${encodeURIComponent(user)}`;
    // The picture first (nowcard.js, after hesis's screenshot of 2026-11-24); the text card below stays as the fallback.
    try {
        const png = await nowPlayingPng({
            title: track.name, artist, album, cover: realArt, live,
            playedAt: track.date?.uts ? Number(track.date.uts) * 1000 : null,
            user, scrobbles: profile?.user?.playcount ?? null,
            trackPlays: info?.track?.userplaycount != null ? Number(info.track.userplaycount) : null,
        });
        const trackButton = new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(track.url).setLabel('Track');
        if (hasIcon('brand_lastfm'))
            trackButton.setEmoji(emoji('brand_lastfm'));
        const card = new ContainerBuilder()
            .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://lastfm.png')
            .setDescription(`${live ? 'Now playing' : 'Last played'}: ${track.name} by ${artist}`.slice(0, 1000))))
            .addActionRowComponents(new ActionRowBuilder().addComponents(trackButton,
            new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(profileUrl).setLabel('Profile')));
        return ctx.send({ components: [card], files: [new AttachmentBuilder(png, { name: 'lastfm.png' })], flags: MessageFlags.IsComponentsV2, keepIcons: true });
    }
    catch (err) {
        logger.warn({ err: err?.message }, 'last.fm picture failed; sending the text card');
    }
    const cover = realArt ? await coverOf(realArt) : null;
    const container = new ContainerBuilder();
    if (cover?.accent != null)
        container.setAccentColor(cover.accent);
    const when = live ? 'Now playing' : track.date?.uts ? `Last played ${ts(Number(track.date.uts) * 1000)}` : 'Last played';
    const head = new TextDisplayBuilder().setContent([
        `-# ${when} • [${esc(user)}](https://www.last.fm/user/${encodeURIComponent(user)})`,
        `### [${esc(track.name)}](${track.url})`,
        `**${esc(artist)}**${album ? ` • *${esc(album)}*` : ''}`,
    ].join('\n'));
    if (cover?.url)
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(head).setThumbnailAccessory(new ThumbnailBuilder().setURL(cover.url)));
    else
        container.addTextDisplayComponents(head);
    const counts = [
        albumInfo?.album?.userplaycount != null ? plays(albumInfo.album.userplaycount, 'album') : null,
        info?.track?.userplaycount != null ? plays(info.track.userplaycount, 'track') : null,
        profile?.user?.playcount ? `${Number(profile.user.playcount).toLocaleString('en-GB')} scrobbles` : null,
    ].filter(Boolean);
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small));
    container.addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${counts.join(' • ') || `${esc(user)} on Last.fm`}`))
        .setButtonAccessory(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(track.url).setEmoji(emoji('music2'))));
    return ctx.send({ components: [container], flags: MessageFlags.IsComponentsV2 });
}
const PERIODS = {
    '7day': '7day', week: '7day', weekly: '7day',
    '1month': '1month', month: '1month', monthly: '1month',
    '3month': '3month', '6month': '6month',
    '12month': '12month', year: '12month', yearly: '12month',
    overall: 'overall', all: 'overall', alltime: 'overall',
};
const normalisePeriod = (raw) => PERIODS[(raw ?? 'overall').toLowerCase()] ?? 'overall';
async function topList(ctx, kind) {
    const period = normalisePeriod(ctx.args.find((a) => /day|week|month|year|overall|all/.test(a)));
    const user = await usernameFor(ctx, 99);
    const method = { artist: 'user.gettopartists', album: 'user.gettopalbums', track: 'user.gettoptracks' }[kind];
    const data = await api(method, { user, period, limit: '10' }, 120);
    const list = Object.values(data)[0] ? Object.values(Object.values(data)[0])[0] ?? [] : [];
    if (!list.length)
        throw new NotFoundError('Nothing scrobbled in that period.');
    const badge = { artist: emoji('members_blue'), album: emoji('image_pink'), track: emoji('music2_violet') }[kind];
    return ctx.send(card({
        thumbnail: artOf(list[0]),
        sections: [
            `## ${badge}  ${user}'s top ${kind}s\n-# ${period} · [profile](https://last.fm/user/${encodeURIComponent(user)})`,
            list.map((item, i) => {
                const place = i === 0 ? emoji('crown_amber') : `\`${String(i + 1).padStart(2, '0')}\``;
                const who = kind === 'artist' ? '' : ` — ${artistName(item)}`;
                return `${place} **${item.name}**${who}\n-# ${Number(item.playcount).toLocaleString('en-GB')} plays`;
            }).join('\n'),
        ],
    }));
}
/** Ranks server members by plays. Capped, because this is N API calls. */
async function whoKnows(ctx, kind) {
    const input = ctx.rest();
    if (!input)
        throw new UsageError(kind === 'artist' ? 'Name the artist.' : 'Use `artist - album`.');
    const [artist, album] = kind === 'album'
        ? input.split(' - ').map((s) => s.trim())
        : [input, undefined];
    if (kind === 'album' && !album)
        throw new UsageError('Use `artist - album`.');
    if (!ctx.guild)
        throw new UsageError('Who knows is about a server. Run it in one.');
    const members = await ctx.guild.members.fetch();
    // Only people with Last.fm linked (indexed), checked against the server with a Set. It used to read
    // every bounty user and compare each against every member, which stalled the bot in big servers.
    const linked = await db.select({ id: schema.users.id, lastfmUsername: schema.users.lastfmUsername }).from(schema.users)
        .where(isNotNull(schema.users.lastfmUsername));
    const here = linked.filter((u) => u.lastfmUsername && members.has(u.id)).slice(0, 40);
    if (!here.length) {
        throw new NotFoundError('Nobody here has linked a Last.fm account.', `They can with \`${ctx.guildConfig.prefix}lastfm set <username>\`.`);
    }
    const results = await Promise.all(here.map(async (row) => {
        const plays = await (kind === 'artist'
            ? api('artist.getinfo', { artist, username: row.lastfmUsername }, 300)
                .then((d) => Number(d.artist?.stats?.userplaycount ?? 0)).catch(() => 0)
            : api('album.getinfo', { artist, album: album, username: row.lastfmUsername }, 300)
                .then((d) => Number(d.album?.userplaycount ?? 0)).catch(() => 0));
        return { id: row.id, name: row.lastfmUsername, plays };
    }));
    const ranked = results.filter((r) => r.plays > 0).sort((a, b) => b.plays - a.plays).slice(0, 15);
    if (!ranked.length)
        throw new NotFoundError(`Nobody here has played **${input}**.`);
    const medals = [faIcon('rank1'), faIcon('rank2'), faIcon('rank3')];
    return ctx.send(card({
        sections: [
            `## ${emoji('crown_amber')}  Who knows ${kind === 'album' ? album : artist}`,
            ranked.map((r, i) => `${i < 3 ? medals[i] : `\`${String(i + 1).padStart(2, '0')}\``} <@${r.id}> — **${r.plays.toLocaleString('en-GB')}** plays`)
                .join('\n'),
            `${emoji('crown_amber')} **Crown:** \`${ranked[0].name}\``,
        ],
    }));
}
//# sourceMappingURL=lastfm.js.map