/**
 * The Spotify-style player (hesis, 2026-11-23: "push embed building to the max so it looks like you're
 * literally on Spotify", from screenshots of the app). Built from Discord's own components, no drawn
 * picture: the cover is the song's real album art, everything else is text, buttons and icons.
 *
 *   ┌ PLAYING FROM SEARCH                         [⋯] ┐   header (the ⋯ opens the song's menu)
 *   │ never gonna give you up                         │
 *   │ [ album cover ]                                 │   large cover (or the cover at the side: mini player)
 *   │ ## Never Gonna Give You Up                 [⊕]  │   title, explicit mark and artist, like button
 *   │ Rick Astley                                     │
 *   │ `0:42 ━━━━━━●──────────────── -2:51`            │   progress: time played, time left
 *   │ -# Requested by @hesis · Volume 80%             │
 *   │ [shuffle] [prev] [ play ] [next] [timer]        │   the app's control row
 *   │ [repeat] [lyrics] [queue] [vol -] [vol +]       │
 *   │ -# NEXT IN QUEUE …                              │
 *   └─────────────────────────────────────────────────┘
 *
 * What shows is up to the server (`music player`, player-style.js). Buttons carry the queue's session id
 * (an old card cannot steer a new session); a button pressed in the ⋯ menu carries an extra `m` so the
 * menu is redrawn instead of the card.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder, } from 'discord.js';
import { cid } from '../../core/client.js';
import { emoji, hasIcon } from '../../core/emoji.js';
import { accentFor } from './player-style.js';
import { cardLyrics } from './livelyrics.js';

export const NS = 'music';
const SOURCES = {
    youtube: 'YouTube', soundcloud: 'SoundCloud', deezer: 'Deezer', spotify: 'Spotify',
    applemusic: 'Apple Music', bandcamp: 'Bandcamp', twitch: 'Twitch', vimeo: 'Vimeo', http: 'the web',
};
const text = (content) => new TextDisplayBuilder().setContent(content);
const rule = (large = false) => new SeparatorBuilder().setDivider(true).setSpacing(large ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small);
const gap = () => new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small);
/** Text going inside markdown, with what would break it taken out. */
export const clean = (s, max = 100) => String(s ?? '').replace(/[[\]*_`~|\\<>#]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) || 'Unknown';

/** 215000 → "3:35", 4000000 → "1:06:40". */
export function clock(ms) {
    const total = Math.max(0, Math.floor((ms ?? 0) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
export function livePosition(queue) {
    const length = queue.current?.info?.length ?? 0;
    let pos = queue.position ?? 0;
    if (!queue.paused && queue.positionAt)
        pos += Math.min(6_000, Math.max(0, Date.now() - queue.positionAt));
    return length ? Math.min(pos, length) : pos;
}

const plainTitle = (t) => String(t ?? '').replace(/\s*[([](official|lyric|lyrics|audio|video|visuali[sz]er|music video|hd|4k|remaster|explicit|clean)[^)\]]*[)\]]/gi, '').replace(/\s*(ft\.|feat\.).*$/i, '').trim();
const plainArtist = (a) => String(a ?? '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
/**
 * The song as the app would name it: the catalogue's title and artist when the cover lookup found the song
 * (primeCover), otherwise the upload's title with "(Official Video)" and "Artist - " taken off.
 */
export function displayOf(track) {
    const info = track?.info ?? {};
    if (track?.catalog?.title)
        return { title: clean(track.catalog.title, 90), artist: clean(track.catalog.artist || plainArtist(info.author), 80), explicit: Boolean(track.explicit) };
    let title = plainTitle(info.title) || info.title;
    let artist = plainArtist(info.author);
    const dash = title?.match?.(/^(.+?)\s+[-–]\s+(.+)$/);
    if (dash && (!artist || dash[1].toLowerCase().includes(artist.toLowerCase().slice(0, 5)) || /vevo|topic|records|music/i.test(info.author ?? ''))) {
        artist = dash[1];
        title = dash[2];
    }
    return { title: clean(title, 90), artist: clean(artist, 80), explicit: Boolean(track?.explicit) };
}
/** The explicit mark (a grey square with an E), only once its icon is uploaded: the stand-in emoji looks wrong. */
const explicitMark = (on) => (on && hasIcon('sp_explicit') ? `${emoji('sp_explicit')} ` : '');
/** The song's picture: the album cover found for it, else the source's own picture. */
export const coverOf = (track) => track?.cover || track?.info?.artworkUrl || null;

/** Where the song came from, for the header: what was searched, a playlist, Liked Songs, a link. */
function fromLine(queue, track) {
    const from = track.from ?? {};
    if (from.kind === 'liked')
        return ['PLAYING FROM PLAYLIST', 'Liked Songs'];
    if (from.kind === 'playlist')
        return ['PLAYING FROM PLAYLIST', clean(from.label, 60)];
    if (from.kind === 'search' && from.label)
        return ['PLAYING FROM SEARCH', clean(from.label, 60)];
    if (from.kind === 'link')
        return [`PLAYING FROM ${String(SOURCES[track.info?.sourceName] ?? 'A LINK').toUpperCase()}`, clean(from.label || track.info?.title, 60)];
    return ['PLAYING IN', `<#${queue.voiceChannelId}>`];
}

/**
 * The progress bar (hesis, 2026-11-24: "a better progress bar"): ten rounded segments in Spotify green
 * and grey, drawn as icons (assets/icons/sp_bar0-4.png: a segment empty, a quarter … full), so it fills
 * in 40 steps. Discord leaves a hair of space between icons, which is what separates the segments.
 * Until the icons have uploaded, the text bar stands in.
 */
const BAR_SEGMENTS = 10;
export function progressBar(queue, length) {
    const ratio = length ? Math.min(1, livePosition(queue) / length) : 0;
    if (!hasIcon('sp_bar0') || !hasIcon('sp_bar4')) {
        const width = 24;
        const filled = Math.round(ratio * (width - 1));
        return `\`${'━'.repeat(filled)}●${'─'.repeat(width - 1 - filled)}\``;
    }
    const steps = Math.round(ratio * BAR_SEGMENTS * 4);
    let bar = '';
    for (let i = 0; i < BAR_SEGMENTS; i++)
        bar += emoji(`sp_bar${Math.max(0, Math.min(4, steps - i * 4))}`);
    return bar;
}
/** "1:23 / 3:41" (or with the time left, for the big-cover card's corner). */
export const times = (queue, length) => `${clock(livePosition(queue))} / ${clock(length)}`;

/** Everything about the sleep timer, as words: "12 min", "end of song", or null when it is off. */
export function sleepText(queue) {
    if (queue.sleepAfterTrack)
        return 'end of song';
    if (queue.sleepAt) {
        const min = Math.max(1, Math.ceil((queue.sleepAt - Date.now()) / 60_000));
        return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim() : `${min} min`;
    }
    return null;
}

/**
 * The control buttons. `id(action)` gives a button's custom id (null: the button is shown but cannot be
 * pressed, as in the settings preview).
 */
function slots(queue, id) {
    const b = (action, icon, opts = {}) => {
        const button = new ButtonBuilder().setEmoji(emoji(icon)).setStyle(opts.style ?? ButtonStyle.Secondary);
        const custom = id(action);
        button.setCustomId(custom ?? cid.build('mplayer', 'noop', action));
        if (!custom || opts.disabled)
            button.setDisabled(true);
        return button;
    };
    return {
        shuffle: () => b('shufflemode', queue.shuffleMode ? 'sp_shuffle_on' : 'sp_shuffle', { disabled: !queue.shuffleMode && queue.tracks.length < 2 }),
        prev: () => b('prev', 'sp_prev', { disabled: !queue.history?.length }),
        play: () => b(queue.paused ? 'resume' : 'pause', queue.paused ? 'sp_play' : 'sp_pause'),
        next: () => b('skip', 'sp_next'),
        timer: () => b('timer', sleepText(queue) ? 'sp_timer_on' : 'sp_timer'),
        repeat: () => b('repeat', queue.loop === 'track' ? 'sp_repeat1' : queue.loop === 'queue' ? 'sp_repeat_on' : 'sp_repeat'),
        like: () => b('like', 'sp_like'),
        lyrics: () => b('lyrics', 'sp_lyrics'),
        queue: () => b('queue', 'sp_queue'),
        more: () => b('more', 'sp_more'),
        voldown: () => b('voldown', 'sp_voldown', { disabled: queue.volume <= 0 }),
        volup: () => b('volup', 'sp_volup', { disabled: queue.volume >= 150 }),
    };
}
const rowOf = (slot, names) => new ActionRowBuilder().addComponents(names.map((s) => slot[s]()));
function controls(queue, settings, id, { likeInRow, moreInRow }) {
    const slot = slots(queue, id);
    const rows = [];
    if (settings.controls === 'compact') {
        const one = [likeInRow ? 'like' : 'shuffle', 'prev', 'play', 'next', moreInRow ? 'more' : 'repeat'];
        rows.push(one);
    }
    else if (settings.controls === 'full') {
        rows.push(['shuffle', 'prev', 'play', 'next', 'timer']);
        let two = ['repeat', ...(likeInRow ? ['like'] : []), 'lyrics', 'queue', ...(moreInRow ? ['more'] : []), 'voldown', 'volup'].slice(0, 5);
        // Volume buttons go as a pair or not at all.
        if (two.includes('voldown') && !two.includes('volup'))
            two = two.filter((s) => s !== 'voldown');
        rows.push(two);
    }
    return rows.map((r) => rowOf(slot, r));
}

/**
 * The card for whatever is playing. `ended` turns it into the small "Played" line with no buttons.
 * `preview` draws it with buttons that cannot be pressed (the settings panel).
 */
/** The server's optional lyrics block, at the bottom of the card under a divider (see cardLyrics in livelyrics.js). */
function addLyrics(container, queue, settings, preview) {
    const words = settings?.lyrics ? cardLyrics(queue, { preview }) : null;
    if (words)
        container.addSeparatorComponents(rule()).addTextDisplayComponents(text(words));
}
export function spotifyCard(queue, { settings, ended = false, note = null, preview = false } = {}) {
    const track = queue.current;
    const container = new ContainerBuilder();
    const accent = accentFor(settings, track?.accent);
    if (accent !== null && accent !== undefined)
        container.setAccentColor(accent);
    const done = (extra = {}) => ({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, ...extra });
    if (!track) {
        container.addTextDisplayComponents(text(`-# NOTHING PLAYING\n### Queue is empty\n-# ${note ?? 'Add a song with `play`, or search with `music search`.'}`));
        return done();
    }
    const info = track.info ?? {};
    const shown = displayOf(track);
    const art = coverOf(track);
    const id = (action) => (preview ? null : cid.build(NS, action, queue.sessionId));

    if (ended) {
        const by = settings.requester && track.requester ? ` · <@${track.requester}>` : '';
        const head = `-# PLAYED${by}${note ? ` · ${clean(note, 80)}` : ''}\n**${shown.title}**\n-# ${explicitMark(shown.explicit)}${shown.artist}${info.length && !info.isStream ? ` · ${clock(info.length)}` : ''}`;
        if (art && settings.cover !== 'off')
            container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(head)).setThumbnailAccessory(new ThumbnailBuilder().setURL(art)));
        else
            container.addTextDisplayComponents(text(head));
        return done({ attachments: [] });
    }

    const buttons = settings.controls !== 'off';
    const small = settings.cover === 'small';
    // The ⋯ menu sits in the header; with no header it joins the controls. The like button sits beside the
    // title, unless the mini player's cover is there.
    const moreInRow = !settings.header;
    const likeInRow = small && Boolean(art);
    if (settings.header) {
        const [where, label] = fromLine(queue, track);
        const head = text(`-# ${where}\n**${label}**`);
        if (buttons || preview) {
            const more = new ButtonBuilder().setEmoji(emoji('sp_more')).setStyle(ButtonStyle.Secondary).setCustomId(id('more') ?? cid.build('mplayer', 'noop', 'more'));
            if (preview)
                more.setDisabled(true);
            container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(head).setButtonAccessory(more));
        }
        else {
            container.addTextDisplayComponents(head);
        }
    }
    if (art && settings.cover === 'large')
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(art).setDescription(`${shown.title} by ${shown.artist}`.slice(0, 1000))));

    const titleText = small
        ? `**${shown.title}**\n${explicitMark(shown.explicit)}${shown.artist}`
        : `## ${shown.title}\n${explicitMark(shown.explicit)}${shown.artist}`;
    if (small && art) {
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(titleText)).setThumbnailAccessory(new ThumbnailBuilder().setURL(art).setDescription(shown.title)));
    }
    else if (buttons || preview) {
        const like = new ButtonBuilder().setEmoji(emoji('sp_like')).setStyle(ButtonStyle.Secondary).setCustomId(id('like') ?? cid.build('mplayer', 'noop', 'like'));
        if (preview)
            like.setDisabled(true);
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(titleText)).setButtonAccessory(like));
    }
    else {
        container.addTextDisplayComponents(text(titleText));
    }

    // Progress, then one quiet line of state.
    const lines = [];
    if (info.isStream)
        lines.push(`${emoji('live')} **LIVE**`);
    else if (settings.progress && info.length)
        lines.push(progressBar(queue, info.length));
    const state = [
        settings.progress && info.length && !info.isStream ? times(queue, info.length) : null,
        queue.paused ? 'Paused' : null,
        settings.requester && track.requester ? `Requested by <@${track.requester}>` : null,
        queue.volume !== 100 ? `Volume ${queue.volume}%` : null,
        sleepText(queue) ? `Sleep timer · ${sleepText(queue)}` : null,
        note ? clean(note, 80) : null,
    ].filter(Boolean);
    if (state.length)
        lines.push(`-# ${state.join('  ·  ')}`);
    if (lines.length)
        container.addTextDisplayComponents(text(lines.join('\n')));

    if (buttons || preview)
        for (const row of controls(queue, settings, id, { likeInRow, moreInRow }))
            container.addActionRowComponents(row);

    if (settings.upNext > 0) {
        container.addSeparatorComponents(rule());
        const upcoming = queue.tracks.slice(0, settings.upNext).map((t) => {
            const d = displayOf(t);
            return `**${d.title}** · ${explicitMark(d.explicit)}${d.artist}`;
        });
        const left = queue.tracks.reduce((n, t) => n + (t.info?.isStream ? 0 : t.info?.length ?? 0), 0);
        const more = queue.tracks.length - upcoming.length;
        container.addTextDisplayComponents(text(upcoming.length
            ? `-# NEXT IN QUEUE${queue.shuffleMode ? ' · SHUFFLED' : ''}\n${upcoming.join('\n')}${more > 0 ? `\n-# +${more} more · ${clock(left)}` : `\n-# ${clock(left)} left in the queue`}`
            : '-# NEXT IN QUEUE\n-# Nothing yet. Add songs with `play`, or find them with `music search`.'));
    }
    addLyrics(container, queue, settings, preview);
    return done();
}

/**
 * The default card (hesis, 2026-11-24, from a phone screenshot of the big-cover card: "make the embed way
 * smaller, use the embed from before actually just with the new features. And a better progress bar",
 * then "no color on the side"). The drawn picture from before (blurred cover behind the cover, title,
 * artist, source and length), the segmented progress bar, one quiet line, Spotify's controls in two rows
 * and the next song, with no coloured edge unless the server picks one. About a third of the big card's
 * height on a phone.
 *
 *   [ drawn picture 1200×360 ]          (cover: small → the cover at the side, off → words only)
 *   ▬▬▬▬▬▬▬▬▬▬  progress bar
 *   -# 1:23 / 3:41 · Requested by @hesis · Volume 80%
 *   [shuffle] [prev] [ play ] [next] [repeat]
 *   [like] [lyrics] [queue] [timer] [⋯]
 *   -# Next: Song · Artist · +2 more
 *
 * `banner` is the picture's address (attachment://nowplaying.png) when one was drawn for this song.
 */
export function compactCard(queue, { settings, ended = false, note = null, preview = false, banner = null } = {}) {
    const track = queue.current;
    if (!track || ended)
        return spotifyCard(queue, { settings, ended, note, preview });
    const container = new ContainerBuilder();
    const accent = accentFor(settings, track.accent);
    if (accent !== null && accent !== undefined)
        container.setAccentColor(accent);
    const info = track.info ?? {};
    const shown = displayOf(track);
    const art = coverOf(track);
    const id = (action) => (preview ? null : cid.build(NS, action, queue.sessionId));
    const buttons = settings.controls !== 'off' || preview;

    // The top: the drawn picture, else the cover at the side, else just the words.
    if (settings.cover === 'large' && banner) {
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(banner).setDescription(`${shown.title} by ${shown.artist}`.slice(0, 1000))));
    }
    else {
        const [where, label] = fromLine(queue, track);
        const head = `${settings.header ? `-# ${where} · ${label}
` : ''}**${shown.title}**
${explicitMark(shown.explicit)}${shown.artist}`;
        if (art && settings.cover !== 'off')
            container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(head)).setThumbnailAccessory(new ThumbnailBuilder().setURL(art).setDescription(shown.title)));
        else
            container.addTextDisplayComponents(text(head));
    }

    // The bar, then one quiet line. Both in one block: an icon-only line on its own could show as big emoji.
    const lines = [];
    if (info.isStream)
        lines.push(`${emoji('live')} **LIVE**`);
    else if (settings.progress && info.length)
        lines.push(progressBar(queue, info.length));
    const state = [
        settings.progress && info.length && !info.isStream ? times(queue, info.length) : null,
        queue.paused ? 'Paused' : null,
        settings.requester && track.requester ? `<@${track.requester}>` : null,
        queue.volume !== 100 ? `Volume ${queue.volume}%` : null,
        sleepText(queue) ? `Sleep ${sleepText(queue)}` : null,
        note ? clean(note, 80) : null,
    ].filter(Boolean);
    if (state.length)
        lines.push(`-# ${state.join('  ·  ')}`);
    if (lines.length)
        container.addTextDisplayComponents(text(lines.join('\n')));

    if (buttons) {
        const slot = slots(queue, id);
        if (settings.controls === 'compact')
            container.addActionRowComponents(rowOf(slot, ['prev', 'play', 'next', 'like', 'more']));
        else
            container.addActionRowComponents(rowOf(slot, ['shuffle', 'prev', 'play', 'next', 'repeat']), rowOf(slot, ['like', 'lyrics', 'queue', 'timer', 'more']));
    }

    if (settings.upNext > 0) {
        const next = queue.tracks.slice(0, settings.upNext).map((t) => {
            const d = displayOf(t);
            return `**${d.title}** · ${explicitMark(d.explicit)}${d.artist}`;
        });
        const more = queue.tracks.length - next.length;
        const tail = more > 0 ? `  ·  +${more} more` : '';
        container.addTextDisplayComponents(text(!next.length
            ? '-# Nothing up next. Add songs with `play`.'
            : next.length === 1
                ? `-# Next: ${next[0]}${tail}`
                : `-# Up next${queue.shuffleMode ? ' (shuffled)' : ''}\n${next.map((l) => `-# ${l}`).join('\n')}${more > 0 ? `\n-# +${more} more` : ''}`));
    }
    addLyrics(container, queue, settings, preview);
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** The song's ⋯ menu (only the person who opened it sees it): like, lyrics, link, volume, stop, sleep timer. */
export function moreMenu(queue, { liked = false } = {}) {
    const track = queue.current;
    const container = new ContainerBuilder();
    const ok = (extra = {}) => ({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, ...extra });
    if (!track) {
        container.addTextDisplayComponents(text('-# Nothing is playing now.'));
        return ok();
    }
    const info = track.info ?? {};
    const shown = displayOf(track);
    const art = coverOf(track);
    const id = (action) => cid.build(NS, action, queue.sessionId, 'm');
    const head = `**${shown.title}**\n-# ${explicitMark(shown.explicit)}${shown.artist}${info.length && !info.isStream ? ` · ${clock(info.length)}` : ''}`;
    if (art)
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(head)).setThumbnailAccessory(new ThumbnailBuilder().setURL(art)));
    else
        container.addTextDisplayComponents(text(head));
    container.addSeparatorComponents(rule());
    const grey = (action, icon, label, opts = {}) => {
        const b = new ButtonBuilder().setStyle(opts.style ?? ButtonStyle.Secondary).setLabel(label).setEmoji(emoji(icon));
        if (opts.url)
            b.setStyle(ButtonStyle.Link).setURL(opts.url);
        else
            b.setCustomId(id(action));
        if (opts.disabled)
            b.setDisabled(true);
        return b;
    };
    const first = [
        grey('like', liked ? 'sp_liked' : 'sp_like', liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'),
        grey('lyrics', 'sp_lyrics', 'Lyrics'),
    ];
    if (/^https?:\/\//.test(info.uri ?? ''))
        first.push(grey('open', 'sp_open', `Open on ${SOURCES[info.sourceName] ?? 'the web'}`, { url: info.uri }));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(first));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
        grey('voldown', 'sp_voldown', 'Volume down', { disabled: queue.volume <= 0 }),
        grey('volup', 'sp_volup', 'Volume up', { disabled: queue.volume >= 150 }),
        grey('queue', 'sp_queue', 'Queue'),
        grey('stop', 'sp_stop', 'Stop', { style: ButtonStyle.Danger }),
    ));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(sleepSelect(queue, true)));
    const state = [`Volume ${queue.volume}%`, sleepText(queue) ? `Sleep timer · ${sleepText(queue)}` : 'Sleep timer off'];
    container.addTextDisplayComponents(text(`-# ${state.join('  ·  ')}`));
    return ok();
}

export const SLEEP_CHOICES = [
    { value: '5', label: '5 minutes' }, { value: '10', label: '10 minutes' }, { value: '15', label: '15 minutes' },
    { value: '30', label: '30 minutes' }, { value: '45', label: '45 minutes' }, { value: '60', label: '1 hour' },
    { value: 'end', label: 'End of song' }, { value: 'off', label: 'Turn off timer' },
];
/** The sleep timer's list ("Stop audio in…"), as in the app. */
export function sleepSelect(queue, fromMenu = false) {
    const on = sleepText(queue);
    return new StringSelectMenuBuilder()
        .setCustomId(cid.build(NS, 'sleep', queue.sessionId, ...(fromMenu ? ['m'] : [])))
        .setPlaceholder(on ? `Sleep timer · ${on}` : 'Sleep timer: stop audio in…')
        .addOptions(SLEEP_CHOICES.filter((c) => c.value !== 'off' || on).map((c) => ({ label: c.label, value: c.value, emoji: emoji(c.value === 'off' ? 'sp_timer' : 'sp_timer_on') })));
}
/** What the timer button opens: the list on its own. */
export function sleepPanel(queue) {
    const container = new ContainerBuilder().addTextDisplayComponents(text(`### ${emoji('sp_timer')}  Sleep timer\n-# ${queue.sleepAfterTrack ? 'The music stops when this song ends.' : sleepText(queue) ? `The music stops in ${sleepText(queue)}.` : 'Stop the music after a while, or when this song ends.'}`));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(sleepSelect(queue)));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** The queue, as the app's Queue screen: what is playing, then what comes next. */
export function queueView(queue) {
    const container = new ContainerBuilder();
    const done = () => ({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    container.addTextDisplayComponents(text('## Queue'));
    const track = queue.current;
    if (track) {
        const d = displayOf(track);
        const head = `-# NOW PLAYING\n**${d.title}**\n-# ${explicitMark(d.explicit)}${d.artist}${track.info?.length && !track.info?.isStream ? ` · ${clock(track.info.length)}` : ''}`;
        const art = coverOf(track);
        if (art)
            container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(head)).setThumbnailAccessory(new ThumbnailBuilder().setURL(art)));
        else
            container.addTextDisplayComponents(text(head));
    }
    const upcoming = queue.tracks.slice(0, 12).map((t, i) => {
        const d = displayOf(t);
        return `\`${String(i + 1).padStart(2, ' ')}\` **${d.title}** · ${d.artist} · ${t.info?.isStream ? 'live' : clock(t.info?.length)}`;
    });
    const left = queue.tracks.reduce((n, t) => n + (t.info?.isStream ? 0 : t.info?.length ?? 0), 0);
    container.addSeparatorComponents(rule());
    container.addTextDisplayComponents(text(upcoming.length
        ? `-# NEXT IN QUEUE${queue.shuffleMode ? ' · SHUFFLED' : ''}\n${upcoming.join('\n')}\n-# ${queue.tracks.length > 12 ? `+${queue.tracks.length - 12} more · ` : ''}${queue.tracks.length} ${queue.tracks.length === 1 ? 'song' : 'songs'} · ${clock(left)}`
        : '-# NEXT IN QUEUE\nNothing yet. Add songs with `play`, or find them with `music search`.'));
    return done();
}

/** A small note, as the app's pop-up at the bottom ("Added to Liked Songs"). */
export function toast(icon, line, extra = []) {
    const container = new ContainerBuilder().addTextDisplayComponents(text(`${emoji(icon)}  ${line}`));
    if (extra.length)
        container.addActionRowComponents(new ActionRowBuilder().addComponents(extra));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** While `play` looks for the song. */
export function spotifySearching(query, { where = '' } = {}) {
    const isLink = /^https?:\/\//i.test(query);
    const container = new ContainerBuilder().addTextDisplayComponents(text(isLink
        ? `-# LOADING LINK\n### ${emoji('sp_search')}  ${clean(query.replace(/^https?:\/\/(www\.)?/i, '').split(/[?#]/)[0], 80)}\n-# Getting the songs…${where ? ` They'll play${where.replace(/, hop in to listen$/, '')}.` : ''}`
        : `-# SEARCH\n### ${emoji('sp_search')}  ${clean(query, 100)}\n-# Finding the best match…${where ? ` It'll play${where.replace(/, hop in to listen$/, '')}.` : ''}`));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
export function spotifyNotFound(query) {
    const isLink = /^https?:\/\//i.test(query);
    const container = new ContainerBuilder().addTextDisplayComponents(text(isLink
        ? `-# SEARCH\n### Couldn't load that link\nNothing playable came back from it. Check it is public, or search by the song's name.`
        : `-# SEARCH\n### No results found for "${clean(query, 80)}"\nCheck the spelling, or try fewer words. A Spotify, Apple Music or SoundCloud link works too.`));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
/** The reply when songs join the queue instead of starting. */
export function spotifyQueued(queue, tracks, { playlist = null, where = '', started = false, settings } = {}) {
    const first = tracks[0];
    const info = first?.info ?? {};
    const shown = displayOf(first);
    const container = new ContainerBuilder();
    const accent = accentFor(settings, first?.accent);
    if (accent !== null && accent !== undefined)
        container.setAccentColor(accent);
    const position = queue.tracks.length - tracks.length + 1;
    const before = queue.tracks.slice(0, Math.max(0, position - 1)).reduce((n, t) => n + (t.info?.isStream ? 0 : t.info?.length ?? 0), 0)
        + Math.max(0, (queue.current?.info?.length ?? 0) - (queue.position ?? 0));
    const total = tracks.reduce((n, t) => n + (t.info?.isStream ? 0 : t.info?.length ?? 0), 0);
    const head = playlist
        ? `-# PLAYLIST ADDED${where ? ` · ${clean(where.replace(/^ in /, ''), 60)}` : ''}\n**${clean(playlist, 90)}**\n-# ${tracks.length} songs · ${clock(total)}`
        : `-# ADDED TO QUEUE${where ? ` · ${clean(where.replace(/^ in /, ''), 60)}` : ''}\n**${shown.title}**\n-# ${explicitMark(shown.explicit)}${shown.artist}${info.length && !info.isStream ? ` · ${clock(info.length)}` : ''}`;
    const foot = started ? '-# Starting with the first one now' : `-# #${Math.max(1, position)} in queue · plays in about ${clock(before)}`;
    const art = coverOf(first);
    if (art)
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(`${head}\n${foot}`)).setThumbnailAccessory(new ThumbnailBuilder().setURL(art)));
    else
        container.addTextDisplayComponents(text(`${head}\n${foot}`));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** How many components a message holds (Discord's cap is 40), counting everything nested. */
export function componentCount(payload) {
    const walk = (c) => {
        const j = typeof c?.toJSON === 'function' ? c.toJSON() : c;
        let n = 1;
        for (const k of ['components'])
            for (const child of j?.[k] ?? [])
                n += walk(child);
        if (j?.accessory)
            n += walk(j.accessory);
        return n;
    };
    return (payload.components ?? []).reduce((n, c) => n + walk(c), 0);
}
export { gap };
