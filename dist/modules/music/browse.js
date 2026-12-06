/**
 * Search and Liked Songs, Spotify-style (hesis, 2026-11-23: "a full Spotify basically in a music search").
 *
 * `music search [words]`: the app's search page. A button stands in for the search bar ("What do you want to
 * listen to?") and opens a box to type in; the results are the top result (big, with Play, Add to queue
 * and Like) and the songs under it, each with its album cover, and a list to pick one to play.
 *
 * `music liked`: the Liked Songs playlist (the purple heart tile), with Play and Shuffle, a page of songs
 * at a time and a list to play one. Songs get there with the + button on the player.
 *
 * Search results are kept for 20 minutes under a short id (`msearch` buttons carry it); nothing typed is
 * kept longer than that.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, ModalBuilder, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle, ThumbnailBuilder, } from 'discord.js';
import { cid } from '../../core/client.js';
import { emoji, hasIcon, iconUrl } from '../../core/emoji.js';
import { clean, clock, displayOf, coverOf } from './spotify-card.js';

export const SEARCH_NS = 'msearch';
export const LIKED_NS = 'mliked';
const text = (content) => new TextDisplayBuilder().setContent(content);
const rule = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const explicitMark = (on) => (on && hasIcon('sp_explicit') ? `${emoji('sp_explicit')} ` : '');
const v2 = (container, extra = {}) => ({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, ...extra });

/* ------------------------------------------------------------------ search */

/** searchId → { query, tracks, at }. */
const searches = new Map();
const SEARCH_TTL = 20 * 60_000;
export function keepSearch(query, tracks) {
    const now = Date.now();
    for (const [k, v] of searches)
        if (now - v.at > SEARCH_TTL)
            searches.delete(k);
    const searchId = Math.random().toString(36).slice(2, 9);
    searches.set(searchId, { query, tracks, at: now });
    if (searches.size > 300)
        searches.delete(searches.keys().next().value);
    return searchId;
}
export const searchOf = (searchId) => searches.get(searchId) ?? null;

/** The button that stands in for the app's search bar. */
const searchBar = (label = 'What do you want to listen to?') => new ButtonBuilder()
    .setCustomId(cid.build(SEARCH_NS, 'ask', 'x')).setStyle(ButtonStyle.Secondary).setEmoji(emoji('sp_search')).setLabel(label);

/** The box the search bar opens. */
export function searchModal(value = '') {
    const box = new TextInputBuilder().setCustomId('q').setLabel('What do you want to listen to?').setStyle(TextInputStyle.Short)
        .setRequired(true).setMaxLength(200).setPlaceholder('Artists, songs, or a Spotify, Apple Music or SoundCloud link');
    if (value)
        box.setValue(String(value).slice(0, 200));
    return new ModalBuilder().setCustomId(cid.build(SEARCH_NS, 'q', 'x')).setTitle('Search').addComponents(new ActionRowBuilder().addComponents(box));
}

/** A song row: title, explicit mark, artist and length, with its cover at the side. */
function songRow(track, { big = false } = {}) {
    const d = displayOf(track);
    const info = track.info ?? {};
    const len = info.isStream ? 'LIVE' : clock(info.length);
    const line = big
        ? `### ${d.title}\n-# Song · ${explicitMark(d.explicit)}${d.artist} · ${len}`
        : `**${d.title}**\n-# ${explicitMark(d.explicit)}${d.artist} · ${len}`;
    const art = coverOf(track);
    return art
        ? new SectionBuilder().addTextDisplayComponents(text(line)).setThumbnailAccessory(new ThumbnailBuilder().setURL(art).setDescription(d.title))
        : text(line);
}
const addRow = (container, row) => (row instanceof SectionBuilder ? container.addSectionComponents(row) : container.addTextDisplayComponents(row));

/** The search page: just the bar when nothing was searched, the results when something was. */
export function searchCard({ query = '', tracks = [], searchId = null, note = null } = {}) {
    const container = new ContainerBuilder();
    if (!query) {
        container.addTextDisplayComponents(text('## Search'));
        container.addActionRowComponents(new ActionRowBuilder().addComponents(searchBar()));
        container.addTextDisplayComponents(text(`-# ${note ?? 'Songs and artists from YouTube and SoundCloud, or paste a Spotify, Apple Music, Deezer or SoundCloud link.'}`));
        return v2(container);
    }
    container.addTextDisplayComponents(text(`-# SEARCH\n## ${clean(query, 80)}`));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(searchBar('Search again')));
    if (!tracks.length) {
        container.addSeparatorComponents(rule());
        container.addTextDisplayComponents(text(`### No results found for "${clean(query, 60)}"\n-# Check the spelling, or try fewer words. A Spotify, Apple Music or SoundCloud link works too.`));
        return v2(container);
    }
    const [top, ...rest] = tracks;
    container.addSeparatorComponents(rule());
    container.addTextDisplayComponents(text('**Top result**'));
    addRow(container, songRow(top, { big: true }));
    const id = (action, ...args) => cid.build(SEARCH_NS, action, searchId, ...args);
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(id('play', 0)).setStyle(ButtonStyle.Success).setEmoji(emoji('sp_play')).setLabel('Play'),
        new ButtonBuilder().setCustomId(id('add', 0)).setStyle(ButtonStyle.Secondary).setEmoji(emoji('sp_queue')).setLabel('Add to queue'),
        new ButtonBuilder().setCustomId(id('like', 0)).setStyle(ButtonStyle.Secondary).setEmoji(emoji('sp_like')).setLabel('Like'),
    ));
    if (rest.length) {
        container.addSeparatorComponents(rule());
        container.addTextDisplayComponents(text('**Songs**'));
        for (const t of rest.slice(0, 4))
            addRow(container, songRow(t));
    }
    const picker = new StringSelectMenuBuilder().setCustomId(id('pick')).setPlaceholder('Play a song…')
        .addOptions(tracks.slice(0, 5).map((t, i) => {
            const d = displayOf(t);
            return { label: d.title.slice(0, 100), description: `${d.artist} · ${t.info?.isStream ? 'live' : clock(t.info?.length)}`.slice(0, 100), value: String(i), emoji: emoji('sp_play') };
        }));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(picker));
    container.addTextDisplayComponents(text(`-# ${note ?? 'Picking a song plays it, or adds it to the queue when something is already playing.'}`));
    return v2(container);
}

/* ------------------------------------------------------------- liked songs */

export const LIKED_PAGE = 5;
/** The Liked Songs playlist, one page at a time. `rows` are music_likes rows (see liked.js). */
export function likedCard(user, rows, page, total, { note = null } = {}) {
    const container = new ContainerBuilder();
    const pages = Math.max(1, Math.ceil(total / LIKED_PAGE));
    const id = (action, ...args) => cid.build(LIKED_NS, action, user.id, ...args);
    const head = `## Liked Songs\n-# ${hasIcon('sp_pin') ? `${emoji('sp_pin')} ` : ''}Playlist · ${clean(user.globalName ?? user.username, 40)}\n-# ${total} ${total === 1 ? 'song' : 'songs'}`;
    const tile = iconUrl('sp_liked_tile');
    if (tile)
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(head)).setThumbnailAccessory(new ThumbnailBuilder().setURL(tile).setDescription('Liked Songs')));
    else
        container.addTextDisplayComponents(text(head));
    if (!total) {
        container.addSeparatorComponents(rule());
        container.addTextDisplayComponents(text(`### Songs you like will appear here\n-# Save songs by pressing ${emoji('sp_like')} on the player.`));
        return v2(container);
    }
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(id('play')).setStyle(ButtonStyle.Success).setEmoji(emoji('sp_play')).setLabel('Play'),
        new ButtonBuilder().setCustomId(id('shuffle')).setStyle(ButtonStyle.Secondary).setEmoji(emoji('sp_shuffle')).setLabel('Shuffle'),
    ));
    container.addSeparatorComponents(rule());
    for (const r of rows) {
        const line = `**${clean(r.title, 90)}**\n-# ${explicitMark(r.explicit)}${clean(r.artist, 80)}${r.lengthMs ? ` · ${clock(r.lengthMs)}` : ''}`;
        if (r.artwork)
            container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(line)).setThumbnailAccessory(new ThumbnailBuilder().setURL(r.artwork).setDescription(clean(r.title, 90))));
        else
            container.addTextDisplayComponents(text(line));
    }
    container.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(id('pick', page)).setPlaceholder('Play a song…')
        .addOptions(rows.map((r, i) => ({ label: clean(r.title, 100), description: clean(r.artist, 100), value: String(i), emoji: emoji('sp_play') })))));
    if (pages > 1) {
        container.addActionRowComponents(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(id('page', page - 1)).setStyle(ButtonStyle.Secondary).setEmoji(emoji('back')).setDisabled(page <= 0),
            new ButtonBuilder().setCustomId(id('noop', page)).setStyle(ButtonStyle.Secondary).setLabel(`${page + 1} / ${pages}`).setDisabled(true),
            new ButtonBuilder().setCustomId(id('page', page + 1)).setStyle(ButtonStyle.Secondary).setEmoji(emoji('next')).setDisabled(page >= pages - 1),
        ));
    }
    if (note)
        container.addTextDisplayComponents(text(`-# ${note}`));
    return v2(container);
}
