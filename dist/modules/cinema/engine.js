/**
 * The cinema (hesis, 21:47 on 2026-12-03: "/cinema start makes an embed where people can join and leave … two
 * boxes, the first for the video, the second for the joining … an emoji of their pfp for everyone who joins, next to
 * each other … only the creator can pause, make it smooth").
 *
 * A Discord message can't play a video that a host pauses for everyone, so the video plays on rival.cx/cinema/<id>
 * (YouTube's own player, the only one that may be embedded and moved to the same second in every browser) and the
 * message is the lobby and the remote:
 *   box 1, the video: its picture, title, channel and length, Playing / Paused with the room's time and a bar, Watch;
 *   box 2, the seats: everyone who pressed Join as a round emoji of their picture, side by side, big, then Join and
 *          Leave, and the host's buttons (back 10 s, pause or play, forward 30 s, end). Only the host may press those;
 *          Manage Server may also end it.
 *
 * Keeping time: the room's clock is three numbers, `pos` (seconds) at server time `at` and whether it is `playing`.
 * Everyone's position is pos + (now - at) while playing. A change bumps `v`; the website long-polls with the `v` it
 * has and gets the new state the moment it changes (modules/dashboard/server.js). The state is kept in Redis for
 * 12 hours, so a restart of the bot doesn't stop a film.
 *
 * Avatars are application emoji (`cin<user id><4 of their avatar hash>`, no underscore, so core/emoji.js never takes
 * one for an icon), cut round, made once per picture and reused; bounty keeps at most POOL of them and removes the
 * least recently used beyond that.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder } from 'discord.js';
import { cid } from '../../core/client.js';
import { redis } from '../../core/cache.js';
import { emoji, hasIcon } from '../../core/emoji.js';
import { logger } from '../../core/logger.js';
import { clock } from './youtube.js';

export const NS = 'cinema';
const KEY = (id) => `bounty:cinema:${id}`;
const CHANNEL_KEY = (channelId) => `bounty:cinema:ch:${channelId}`;
const ACTIVE = 'bounty:cinema:active';
const TTL_S = 12 * 3600;
export const MAX_SEATS = 200;
/** Avatars drawn in the message; past this it says "+N more". */
const SHOWN = 36;
const POOL = 400;
const BAR = 10;

const rooms = new Map(); // id -> state, for every cinema this process has touched
const bus = new EventEmitter();
bus.setMaxListeners(0);
let client = null;

export const site = () => (process.env.PUBLIC_URL || 'https://rival.cx').replace(/\/+$/, '');
export const watchUrl = (id) => `${site()}/cinema/${id}`;
const secret = () => process.env.DASHBOARD_SHARED_SECRET || process.env.DISCORD_CLIENT_SECRET || process.env.DISCORD_TOKEN || 'bounty';
export const hostToken = (id, userId) => createHmac('sha256', secret()).update(`cinema-host\n${id}\n${userId}`).digest('base64url').slice(0, 32);
export const hostUrl = (state) => `${watchUrl(state.id)}?host=${hostToken(state.id, state.hostId)}`;
export function isHostToken(state, token) {
    const want = Buffer.from(hostToken(state.id, state.hostId));
    const got = Buffer.from(String(token ?? ''));
    return got.length === want.length && timingSafeEqual(got, want);
}
export const isId = (id) => /^[A-Za-z0-9_-]{12}$/.test(String(id ?? ''));

/* ------------------------------------------------------------------ the room's clock */
export function position(state, now = Date.now()) {
    const raw = state.playing ? state.pos + (now - state.at) / 1000 : state.pos;
    return state.video.duration ? Math.min(Math.max(0, raw), state.video.duration) : Math.max(0, raw);
}

/** What the website gets: the room, never anyone's ID or the host token. */
export function publicState(state, { host = false } = {}) {
    return {
        id: state.id,
        v: state.v,
        now: Date.now(),
        video: state.video,
        playing: state.playing,
        pos: state.pos,
        at: state.at,
        finished: Boolean(state.finished),
        ended: Boolean(state.ended),
        seats: state.viewers.length,
        host: { name: state.hostName },
        guild: state.guildName ?? null,
        isHost: host,
        startedAt: state.createdAt,
    };
}

/* ------------------------------------------------------------------ keeping it */
export async function load(id) {
    if (!isId(id))
        return null;
    const here = rooms.get(id);
    if (here)
        return here;
    const raw = await redis.get(KEY(id)).catch(() => null);
    if (!raw)
        return null;
    try {
        const state = JSON.parse(raw);
        rooms.set(id, state);
        return state;
    }
    catch {
        return null;
    }
}
async function save(state) {
    rooms.set(state.id, state);
    await redis.set(KEY(state.id), JSON.stringify(state), 'EX', TTL_S).catch((err) => logger.warn({ err: err?.message }, 'cinema: could not save'));
    if (state.ended) {
        await redis.srem(ACTIVE, state.id).catch(() => undefined);
        const current = await redis.get(CHANNEL_KEY(state.channelId)).catch(() => null);
        if (current === state.id)
            await redis.del(CHANNEL_KEY(state.channelId)).catch(() => undefined);
    }
    else {
        await redis.sadd(ACTIVE, state.id).catch(() => undefined);
        await redis.set(CHANNEL_KEY(state.channelId), state.id, 'EX', TTL_S).catch(() => undefined);
    }
}
export async function inChannel(channelId) {
    const id = await redis.get(CHANNEL_KEY(channelId)).catch(() => null);
    const state = id ? await load(id) : null;
    return state && !state.ended ? state : null;
}
/** Waits up to `ms` for the room to change from version `v`. Resolves with the state either way. */
export function waitFor(state, v, ms) {
    if (state.v !== v || state.ended)
        return Promise.resolve(state);
    return new Promise((resolve) => {
        const done = (next) => {
            clearTimeout(timer);
            bus.off(state.id, done);
            resolve(next ?? rooms.get(state.id) ?? state);
        };
        const timer = setTimeout(() => done(null), ms);
        bus.on(state.id, done);
    });
}
function changed(state) {
    state.v = (state.v ?? 0) + 1;
    bus.emit(state.id, state);
}

/* ------------------------------------------------------------------ starting, changing, ending */
export async function openCinema(channel, host, video, { start = 0 } = {}) {
    const now = Date.now();
    const id = randomBytes(9).toString('base64url');
    const state = {
        id, v: 1, guildId: channel.guild.id, guildName: channel.guild.name, channelId: channel.id, messageId: null,
        hostId: host.id, hostName: host.globalName ?? host.username, createdAt: now,
        video: pick(video), playing: true, pos: Math.max(0, Number(start) || 0), at: now + 4000, finished: false, ended: false,
        viewers: [],
    };
    // A few seconds of grace before the clock starts, so the first people in see the opening.
    state.pos = Math.max(0, state.pos);
    const message = await channel.send(render(state));
    state.messageId = message.id;
    await save(state);
    await join(state, host).catch(() => undefined);
    return state;
}
const pick = (v) => ({ id: v.id, title: v.title, channel: v.channel ?? '', thumb: v.thumb, duration: Math.max(0, Math.floor(v.duration ?? 0)), live: Boolean(v.live), unknownLength: Boolean(v.unknownLength) });

export async function control(state, action, arg) {
    if (state.ended)
        return state;
    const now = Date.now();
    const p = position(state, now);
    const len = state.video.duration;
    const seekTo = (to) => {
        state.pos = len ? Math.min(Math.max(0, to), Math.max(0, len - 1)) : Math.max(0, to);
        state.at = now;
        state.finished = false;
    };
    if (action === 'play' || (action === 'toggle' && !state.playing)) {
        if (!state.playing) {
            state.pos = state.finished || (len && p >= len - 1) ? 0 : p;
            state.at = now;
            state.playing = true;
            state.finished = false;
        }
    }
    else if (action === 'pause' || action === 'toggle') {
        if (state.playing) {
            state.pos = p;
            state.at = now;
            state.playing = false;
        }
    }
    else if (action === 'seek' && !state.video.live) {
        seekTo(Number(arg) || 0);
    }
    else if (action === 'back' && !state.video.live) {
        seekTo(p - (Number(arg) || 10));
    }
    else if (action === 'forward' && !state.video.live) {
        seekTo(p + (Number(arg) || 30));
    }
    else if (action === 'restart' && !state.video.live) {
        seekTo(0);
        state.playing = true;
    }
    else
        return state;
    changed(state);
    await save(state);
    queueRender(state);
    return state;
}

export async function changeVideo(state, video, { start = 0 } = {}) {
    state.video = pick(video);
    state.pos = Math.max(0, Number(start) || 0);
    state.at = Date.now() + 2000;
    state.playing = true;
    state.finished = false;
    changed(state);
    await save(state);
    queueRender(state);
    return state;
}

export async function endCinema(state, { by } = {}) {
    if (state.ended)
        return state;
    state.pos = position(state);
    state.playing = false;
    state.ended = true;
    state.endedAt = Date.now();
    state.endedBy = by ?? null;
    changed(state);
    await save(state);
    queueRender(state, 0);
    return state;
}

export async function join(state, user) {
    if (state.ended)
        return 'ended';
    if (state.viewers.some((v) => v.id === user.id))
        return 'already';
    if (state.viewers.length >= MAX_SEATS)
        return 'full';
    state.viewers.push({ id: user.id, name: (user.globalName ?? user.username ?? 'someone').slice(0, 40), emoji: null });
    changed(state);
    await save(state);
    queueRender(state);
    // The picture is made after the seat is taken and without waiting for it, so a slow upload never holds the
    // button up: the seat shows a stand-in for a second, then the round picture.
    void avatarEmoji(user).then(async (made) => {
        const seat = state.viewers.find((v) => v.id === user.id);
        if (made && seat) {
            seat.emoji = made;
            await save(state);
            queueRender(state, 300);
        }
    }).catch((err) => logger.debug({ err: err?.message }, 'cinema: no picture emoji'));
    return 'joined';
}

export async function leave(state, user) {
    const before = state.viewers.length;
    state.viewers = state.viewers.filter((v) => v.id !== user.id);
    if (state.viewers.length === before)
        return 'not-in';
    changed(state);
    await save(state);
    queueRender(state);
    return 'left';
}

/* ------------------------------------------------------------------ avatars as emoji */
const AVATAR_NAME = /^cin\d{17,20}[a-z0-9]{4}$/i;
const avatarCache = new Map(); // name -> '<:name:id>'
let emojiLoaded = null;

async function avatarEmoji(user) {
    const emojis = client?.application?.emojis;
    if (!emojis?.create)
        return null;
    emojiLoaded ??= emojis.fetch().catch(() => null);
    await emojiLoaded;
    const tail = String(user.avatar ?? 'none').replace(/[^a-z0-9]/gi, '').slice(-4).padStart(4, '0').toLowerCase();
    const name = `cin${user.id}${tail}`;
    const known = avatarCache.get(name) ?? emojis.cache.find((e) => e.name === name)?.toString();
    if (known) {
        avatarCache.set(name, known);
        return known;
    }
    const url = user.displayAvatarURL({ extension: 'png', size: 128, forceStatic: true });
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok)
        return null;
    const sharp = (await import('sharp')).default;
    const circle = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><circle cx="64" cy="64" r="64"/></svg>');
    const png = await sharp(Buffer.from(await res.arrayBuffer())).resize(128, 128, { fit: 'cover' }).composite([{ input: circle, blend: 'dest-in' }]).png().toBuffer();
    await prune(emojis);
    const made = await emojis.create({ attachment: png, name });
    const text = made?.toString() ?? null;
    if (text)
        avatarCache.set(name, text);
    return text;
}
/** Keeps the cinema's own emoji under POOL, removing the oldest that no open cinema is showing. */
async function prune(emojis) {
    const mine = [...emojis.cache.values()].filter((e) => AVATAR_NAME.test(e.name ?? ''));
    if (mine.length < POOL)
        return;
    const inUse = new Set();
    for (const room of rooms.values())
        if (!room.ended)
            for (const v of room.viewers)
                if (v.emoji)
                    inUse.add(v.emoji.match(/:(\d+)>$/)?.[1]);
    const spare = mine.filter((e) => !inUse.has(e.id)).sort((a, b) => (a.createdTimestamp ?? 0) - (b.createdTimestamp ?? 0));
    for (const e of spare.slice(0, mine.length - POOL + 10)) {
        avatarCache.delete(e.name);
        await e.delete().catch(() => undefined);
    }
}

/* ------------------------------------------------------------------ the message */
const icon = (name, fallback) => (hasIcon(name) ? emoji(name) : fallback);
const text = (s) => new TextDisplayBuilder().setContent(String(s).slice(0, 3900) || '​');
const gap = (divider = true, big = false) => new SeparatorBuilder().setDivider(divider).setSpacing(big ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small);
const btn = (id, label, style = ButtonStyle.Secondary, e = null, disabled = false) => {
    const b = new ButtonBuilder().setCustomId(id).setStyle(style).setDisabled(disabled);
    if (label)
        b.setLabel(label);
    if (e)
        b.setEmoji(e);
    return b;
};
const link = (url, label, e = null) => {
    const b = new ButtonBuilder().setURL(url).setStyle(ButtonStyle.Link).setLabel(label);
    if (e)
        b.setEmoji(e);
    return b;
};
function bar(ratio) {
    if (!hasIcon('sp_bar0') || !hasIcon('sp_bar4')) {
        const filled = Math.round(ratio * 23);
        return `\`${'━'.repeat(filled)}●${'─'.repeat(23 - filled)}\``;
    }
    const steps = Math.round(ratio * BAR * 4);
    let out = '';
    for (let i = 0; i < BAR; i++)
        out += emoji(`sp_bar${Math.max(0, Math.min(4, steps - i * 4))}`);
    return out;
}
const safe = (s) => String(s ?? '').replace(/([\\*_`~|>\[\]])/g, '\\$1');

export function render(state) {
    const v = state.video;
    const now = Date.now();
    const p = position(state, now);
    const starting = state.playing && state.at > now;

    // Box 1: the video.
    const film = new ContainerBuilder();
    if (v.thumb)
        film.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(v.thumb).setDescription(v.title.slice(0, 1000))));
    const meta = [v.channel ? safe(v.channel) : null, v.live ? 'Live' : v.duration ? clock(v.duration) : null].filter(Boolean).join(' • ');
    film.addTextDisplayComponents(text(`-# ${state.ended ? 'WAS SHOWING' : 'NOW SHOWING'}\n## [${safe(v.title)}](https://youtu.be/${v.id})${meta ? `\n-# ${meta}` : ''}`));
    let status;
    if (state.ended)
        status = `${icon('mp_stop', '⏹️')} **The cinema has closed**`;
    else if (state.finished)
        status = `${icon('mp_stop', '⏹️')} **Finished** • the host can play it again`;
    else if (v.live)
        status = `${state.playing ? icon('mp_play', '▶️') : icon('mp_pause', '⏸️')} **${state.playing ? 'Live' : 'Paused'}**`;
    else if (starting)
        status = `${icon('mp_play', '▶️')} **Starting** • <t:${Math.ceil(state.at / 1000)}:R>`;
    else
        status = `${state.playing ? icon('mp_play', '▶️') : icon('mp_pause', '⏸️')} **${state.playing ? 'Playing' : 'Paused'}**${v.duration ? ` • \`${clock(p)} / ${clock(v.duration)}\`` : ` • \`${clock(p)}\``}`;
    const showBar = !state.ended && !v.live && v.duration > 0;
    film.addTextDisplayComponents(text(showBar ? `${status}\n${bar(Math.min(1, p / v.duration))}` : status));
    if (!state.ended)
        film.addActionRowComponents(new ActionRowBuilder().addComponents(link(watchUrl(state.id), 'Watch', icon('sp_open', '🎬')), link(`https://youtu.be/${v.id}`, 'YouTube')));

    // Box 2: the seats.
    const seats = new ContainerBuilder();
    const n = state.viewers.length;
    seats.addTextDisplayComponents(text(`### ${icon('members', '👥')} ${state.ended ? `${n} ${n === 1 ? 'person' : 'people'} watched` : `In the cinema • ${n}`}`));
    if (n) {
        const faces = state.viewers.slice(0, SHOWN).map((x) => x.emoji ?? '👤').join(' ');
        // A heading makes the emoji big; names are in the line under for anyone whose picture is still uploading.
        seats.addTextDisplayComponents(text(`# ${faces}${n > SHOWN ? ` +${n - SHOWN}` : ''}`));
        const named = state.viewers.slice(0, 12).map((x) => safe(x.name)).join(', ');
        seats.addTextDisplayComponents(text(`-# ${named}${n > 12 ? ` and ${n - 12} more` : ''}`));
    }
    else if (!state.ended)
        seats.addTextDisplayComponents(text('-# Nobody has taken a seat yet. Press **Join**.'));
    seats.addTextDisplayComponents(text(`-# ${icon('crown', '👑')} Hosted by <@${state.hostId}>${state.ended ? '' : ' • only the host can pause, skip or end it'}`));
    if (!state.ended) {
        seats.addSeparatorComponents(gap(true));
        seats.addActionRowComponents(new ActionRowBuilder().addComponents(
            btn(cid.build(NS, 'join', state.id), 'Join', ButtonStyle.Success, icon('gi_plus', '➕'), n >= MAX_SEATS),
            btn(cid.build(NS, 'leave', state.id), 'Leave', ButtonStyle.Secondary, icon('close', '✖️')),
            btn(cid.build(NS, 'host', state.id), 'Host link', ButtonStyle.Secondary, icon('crown', '👑')),
        ));
        const seekable = !v.live && !state.finished;
        seats.addActionRowComponents(new ActionRowBuilder().addComponents(
            btn(cid.build(NS, 'ctl', state.id, 'back'), '10s', ButtonStyle.Secondary, icon('mp_prev', '⏪'), !seekable),
            btn(cid.build(NS, 'ctl', state.id, 'toggle'), state.playing && !state.finished ? 'Pause' : (state.finished ? 'Play again' : 'Play'), ButtonStyle.Primary, state.playing && !state.finished ? icon('mp_pause', '⏸️') : icon('mp_play', '▶️')),
            btn(cid.build(NS, 'ctl', state.id, 'forward'), '30s', ButtonStyle.Secondary, icon('mp_skip', '⏩'), !seekable),
            btn(cid.build(NS, 'ctl', state.id, 'end'), 'End', ButtonStyle.Danger, icon('mp_stop', '⏹️')),
        ));
    }
    return { content: null, embeds: [], components: [film, seats], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/* ------------------------------------------------------------------ keeping the message up to date */
const pending = new Map(); // id -> timer
export function queueRender(state, delay = 1200) {
    if (pending.has(state.id))
        return;
    pending.set(state.id, setTimeout(() => {
        pending.delete(state.id);
        void paint(state.id);
    }, delay));
}
/** For a button press that answers with the new message itself: nothing else needs to paint it now. */
export function cancelRender(id) {
    const t = pending.get(id);
    if (t) {
        clearTimeout(t);
        pending.delete(id);
    }
}
async function paint(id) {
    const state = rooms.get(id) ?? await load(id);
    if (!state?.messageId || !client)
        return;
    const channel = client.channels.cache.get(state.channelId) ?? await client.channels.fetch(state.channelId).catch(() => null);
    if (!channel?.messages)
        return;
    try {
        await channel.messages.edit(state.messageId, render(state));
    }
    catch (err) {
        // The message was deleted: the cinema closes with it.
        if (err?.code === 10008 || err?.code === 10003) {
            if (!state.ended) {
                state.ended = true;
                state.endedAt = Date.now();
                changed(state);
                await save(state);
            }
        }
        else
            logger.debug({ err: err?.message, id }, 'cinema: could not update the message');
    }
}

export function registerCinemaEngine(c) {
    client = c;
    // Pick up cinemas that were open before a restart.
    c.once('clientReady', async () => {
        const ids = await redis.smembers(ACTIVE).catch(() => []);
        for (const id of ids) {
            const state = await load(id);
            if (!state || state.ended)
                await redis.srem(ACTIVE, id).catch(() => undefined);
            else
                queueRender(state, 3000);
        }
    });
    // Every 5 seconds: a film that has reached its end stops; every 30 seconds a playing film's time and bar move on.
    let tick = 0;
    setInterval(() => {
        tick++;
        const now = Date.now();
        for (const state of rooms.values()) {
            if (state.ended)
                continue;
            if (state.playing && state.video.duration && position(state, now) >= state.video.duration - 0.5) {
                state.pos = state.video.duration;
                state.at = now;
                state.playing = false;
                state.finished = true;
                changed(state);
                void save(state);
                queueRender(state, 0);
                continue;
            }
            if (state.playing && tick % 6 === 0)
                queueRender(state, 0);
            // Nobody touched it for 12 hours: closed, like its saved copy.
            if (now - (state.at ?? state.createdAt) > TTL_S * 1000 && !state.playing)
                void endCinema(state);
        }
        // Rooms closed more than an hour ago are let go from memory (their saved copy stays until it expires).
        for (const [id, state] of rooms)
            if (state.ended && now - (state.endedAt ?? 0) > 3600_000)
                rooms.delete(id);
    }, 5000).unref?.();
}
