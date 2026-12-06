/**
 * `spotify play <song or Spotify link>` (hesis, 2026-11-25: "/spotify play shows an image and a play button,
 * and when you play it, it's like a voice note plays the song, in that chat").
 *
 * The card is a picture in the same strip as the Last.fm card (cover, the cover blurred behind, song,
 * "by artist · on album", a 0:00 to 0:30 bar) and three buttons in bounty's own icons: Play, Full song in voice
 * and Spotify (made compact on 2026-11-25: "it's huge"). While the note plays, a thin bar under the picture moves
 * every 3 seconds and Play is greyed as "Playing"; the picture itself is never redrawn (it reloaded visibly);
 * it goes back to Play at the end. The bar counts from when the note was posted:
 * each listener presses play on the note themselves, so it can't follow anyone's own playback.
 * Full song in voice queues the whole song with bounty's music player in the presser's voice channel, like
 * `,play` (hesis: "if possible do the whole song not 30s"); its own now-playing card has the live progress. Pressing Play posts the
 * song's 30-second preview in the channel as a real Discord voice note: flag 8192 and an OGG/Opus file with
 * its length and waveform (core/voicenote.js turns the MP3 into that without ffmpeg). Discord allows nothing
 * else on a voice note, so it is its own message under the card.
 *
 * Why 30 seconds: Spotify gives apps no audio at all; the clip is Deezer's (or Apple's) public preview, found
 * by `/v1/spotify/preview`. Whole songs would mean copying the recording into chat, which bounty doesn't do.
 *
 * Sending, most to least preferred: the voice note as the button's follow-up; if Discord refuses it there, the
 * voice note posted in the channel; if that fails too (no Send Voice Messages permission), the preview as an
 * ordinary audio file, which Discord still plays inline. Apple's previews are AAC, which can't be turned into a
 * voice note here, so they go out as the audio file.
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, PermissionFlagsBits, Routes, TextDisplayBuilder } from 'discord.js';
import { cid } from '../../core/client.js';
import { UsageError } from '../../core/errors.js';
import { emoji, hasIcon } from '../../core/emoji.js';
import { ellipsize, measure, roundRectPath, toPng } from '../../core/canvaskit.js';
import { logger } from '../../core/logger.js';
import { bountyApi } from '../../core/lookup/index.js';
import { mp3ToVoiceNote } from '../../core/voicenote.js';
import { runs, STRIP_W, stripBase, stripFont } from '../lastfm/nowcard.js';

const NS = 'spplay';
const VOICE_FLAG = 1 << 13;
const MAX_BYTES = 6 * 1024 * 1024;
/** Where a preview may be fetched from: Deezer's and Apple's audio hosts only. */
const AUDIO_HOSTS = /(^|\.)(dzcdn\.net|deezer\.com|mzstatic\.com|apple\.com)$/i;

/* ---------------------------------------------------------------- picture */
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/**
 * The song strip. `at` / `total` in seconds place the bar (0 of 30 for a preview); `label` is the word in the
 * corner. Also drawn by `spotify` (what someone is listening to now), at the point they are at.
 */
export async function songPng(song, { at = 0, total = 30, label = 'PREVIEW', bar = true } = {}) {
    const { canvas, ctx, tx } = await stripBase(song.artwork);
    const W = STRIP_W;
    const lf = stripFont(11.5, 700);
    const word = ellipsize(lf, String(label).toUpperCase(), 170);
    const lw = measure(lf, word);
    ctx.font = lf;
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.fillText(word, W - 20 - lw, 27);
    const textW = W - 20 - lw - 30 - tx;
    ctx.font = stripFont(21, 700);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(ellipsize(stripFont(21, 700), song.title ?? 'Unknown song', textW), tx, 46);
    runs(ctx, [['by ', 'rgba(255,255,255,0.62)', 400], [song.artist ?? 'Unknown artist', 'rgba(255,255,255,0.86)', 500], ...(song.album ? [[' · on ', 'rgba(255,255,255,0.62)', 400], [song.album, 'rgba(255,255,255,0.86)', 500]] : [])], tx, 73, 15.5, W - 20 - tx);
    if (!bar) {
        // The play card keeps its bar under the picture instead, so the picture never has to change.
        ctx.font = stripFont(13.5, 500);
        ctx.fillStyle = 'rgba(255,255,255,0.58)';
        ctx.fillText(`${clock(total)} preview · from ${song.source ?? 'Deezer'}`, tx, 101);
        return toPng(canvas);
    }
    // 0:00 ━━━━━ 0:30
    const tf = stripFont(12.5, 600);
    const left = clock(at), right = clock(total);
    ctx.font = tf;
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.fillText(left, tx, 101);
    const rw = measure(tf, right);
    ctx.fillText(right, W - 20 - rw, 101);
    const bx = tx + measure(tf, left) + 12, bw = W - 20 - rw - 12 - bx, by = 96.5;
    const done = total > 0 ? Math.max(0, Math.min(1, at / total)) : 0;
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    roundRectPath(ctx, bx, by - 2, bw, 4, 2);
    ctx.fill();
    if (done > 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        roundRectPath(ctx, bx, by - 2, Math.max(4, bw * done), 4, 2);
        ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(bx + Math.max(2, bw * done), by, 5.5, 0, Math.PI * 2);
    ctx.fill();
    return toPng(canvas);
}

/* -------------------------------------------------------------- sessions */
const sessions = new Map();
function open(song) {
    const token = Math.random().toString(36).slice(2, 10);
    sessions.set(token, { song, lastPost: 0, busy: false });
    setTimeout(() => sessions.delete(token), 60 * 60_000).unref();
    return token;
}
/** Each person can post one note every 15 seconds, across cards. */
const pressedAt = new Map();
/** Finished voice notes by song, so a card pressed again (or the same song asked again) isn't encoded twice. */
const notes = new Map();
function remember(key, value) {
    notes.set(key, { ...value, at: Date.now() });
    if (notes.size > 40)
        notes.delete(notes.keys().next().value);
}

async function download(url) {
    const host = (() => { try { return new URL(url).hostname; } catch { return ''; } })();
    if (!AUDIO_HOSTS.test(host))
        throw new Error(`preview host not allowed: ${host}`);
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok)
        throw new Error(`preview download ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_BYTES)
        throw new Error('preview size out of range');
    return buf;
}
const safeName = (s) => `${String(s ?? 'preview').normalize('NFKD').replace(/[^\w\s.-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'preview'}`;

/** Posts the voice note for a button press. Returns its length in seconds (30 for the plain file). */
async function post(interaction, song) {
    const key = `${song.title}|${song.artist}`.toLowerCase();
    let note = notes.get(key);
    let mp3 = null;
    if (!note && song.ext !== 'm4a') {
        mp3 = await download(song.preview);
        note = await mp3ToVoiceNote(mp3).catch((err) => {
            logger.warn({ err: err?.message }, 'spotify play: could not make the voice note');
            return null;
        });
        if (note)
            remember(key, note);
    }
    const rest = interaction.client.rest;
    if (note) {
        const body = { flags: VOICE_FLAG, attachments: [{ id: '0', filename: 'voice-message.ogg', duration_secs: note.duration, waveform: note.waveform }] };
        const files = [{ name: 'voice-message.ogg', data: note.ogg, contentType: 'audio/ogg' }];
        try {
            await rest.post(Routes.webhook(interaction.applicationId, interaction.token), { body, files, auth: false });
            return note.duration;
        }
        catch (err) {
            logger.warn({ err: err?.message }, 'spotify play: follow-up voice note refused; trying the channel');
        }
        const channel = interaction.channel;
        const me = interaction.guild?.members.me;
        const allowed = !interaction.guild || (me && channel?.permissionsFor?.(me)?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.SendVoiceMessages]));
        if (channel && allowed) {
            try {
                await rest.post(Routes.channelMessages(channel.id), { body, files });
                return note.duration;
            }
            catch (err) {
                logger.warn({ err: err?.message }, 'spotify play: channel voice note refused; sending the file');
            }
        }
    }
    // Last resort: the preview itself as an audio file, which Discord plays inline.
    const audio = mp3 ?? await download(song.preview);
    await interaction.followUp({ files: [new AttachmentBuilder(audio, { name: `${safeName(song.title)}.${song.ext === 'm4a' ? 'm4a' : 'mp3'}` })], allowedMentions: { parse: [] } });
    return 30;
}

/* ------------------------------------------------------------------- card */
/**
 * The card. `state.at` (seconds) fills the bar while the note is out; `state.playing` swaps Play for a greyed
 * "Playing" with the pause icon. Buttons use bounty's own player icons (sp_play, sp_pause, music2), not emoji.
 */
/** bounty's thin bar pieces (assets/icons/sp_bar0-4, the music player's), ten segments in 40 steps; a text bar until they upload. */
function thinBar(ratio) {
    const r = Math.max(0, Math.min(1, ratio));
    if (!hasIcon('sp_bar0') || !hasIcon('sp_bar4')) {
        const filled = Math.round(r * 23);
        return `\`${'━'.repeat(filled)}●${'─'.repeat(23 - filled)}\``;
    }
    const steps = Math.round(r * 40);
    let out = '';
    for (let i = 0; i < 10; i++)
        out += emoji(`sp_bar${Math.max(0, Math.min(4, steps - i * 4))}`);
    return out;
}

/**
 * The card. The picture is drawn once, when the card is first sent; after that only the small bar line under it
 * and the buttons change (hesis, 18:13: the picture reloading every few seconds looked bad, "just add a really
 * thin progress bar below the image"). Edits pass the picture's own address back, so Discord keeps it as it is.
 */
async function card(song, token, { at = 0, playing = false, total = 30, image = null } = {}) {
    const icon = (name, fallback) => (hasIcon(name) ? emoji(name) : fallback);
    const play = new ButtonBuilder().setCustomId(cid.build(NS, 'play', token)).setStyle(ButtonStyle.Secondary)
        .setLabel(playing ? 'Playing' : 'Play').setEmoji(playing ? icon('sp_pause', '⏸️') : icon('sp_play', '▶️')).setDisabled(playing);
    const voice = new ButtonBuilder().setCustomId(cid.build(NS, 'vc', token)).setStyle(ButtonStyle.Secondary)
        .setLabel('Full song in voice').setEmoji(icon('music2', '🎵'));
    const link = song.spotify ?? `https://open.spotify.com/search/${encodeURIComponent(`${song.artist ?? ''} ${song.title ?? ''}`.trim())}`;
    const spotifyButton = new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(link).setLabel('Spotify');
    if (hasIcon('spotify'))
        spotifyButton.setEmoji(emoji('spotify'));
    const c = new ContainerBuilder()
        .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(image ?? 'attachment://song.png')
        .setDescription(`${song.title} by ${song.artist} (30-second preview from ${song.source ?? 'Deezer'})`.slice(0, 1000))))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${thinBar(total ? at / total : 0)}  ${clock(at)} / ${clock(total)}`))
        .addActionRowComponents(new ActionRowBuilder().addComponents(play, voice, spotifyButton));
    const base = { components: [c], flags: MessageFlags.IsComponentsV2, keepIcons: true, allowedMentions: { parse: [] } };
    if (image)
        return base;
    const png = await songPng(song, { total, bar: false });
    return { ...base, files: [new AttachmentBuilder(png, { name: 'song.png' })] };
}
/** The address Discord gave the card's picture, read off the message, so edits keep that same picture. */
function imageOf(message) {
    try {
        const json = JSON.stringify(message?.components?.map((x) => (x.toJSON ? x.toJSON() : x)) ?? []);
        return json.match(/"url":"(https:\/\/[^"]+song\.png[^"]*)"/)?.[1] ?? null;
    }
    catch {
        return null;
    }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Every 3 seconds while the note plays, the bar under the picture moves on; then the card goes back to Play. */
async function liveBar(interaction, s, token, total, image) {
    const started = Date.now();
    for (;;) {
        const left = total * 1000 - (Date.now() - started);
        await sleep(Math.max(250, Math.min(3000, left)));
        const at = (Date.now() - started) / 1000;
        if (at >= total - 0.25 || !sessions.has(token))
            break;
        await interaction.editReply(await card(s.song, token, { at, playing: true, total, image })).catch(() => undefined);
    }
    await interaction.editReply(await card(s.song, token, { image, total })).catch(() => undefined);
}

/**
 * The whole song, through bounty's own music player in the presser's voice channel (the same as `,play`), whose
 * now-playing card keeps its own live progress. Whole songs aren't posted in chat: that would be copying them.
 */
async function playInVoice(interaction, song) {
    const client = interaction.client;
    const guild = interaction.guild;
    if (!guild || !client.music)
        return interaction.reply({ content: `${emoji('warn2_amber')} The full song plays in a voice channel, so this only works in a server.`, flags: MessageFlags.Ephemeral });
    const member = interaction.member?.voice ? interaction.member : await guild.members.fetch(interaction.user.id).catch(() => null);
    const homeId = client.music.home?.(guild.id);
    const voice = (homeId ? guild.channels.cache.get(homeId) : null) ?? member?.voice?.channel;
    if (!voice)
        return interaction.reply({ content: `${emoji('warn2_amber')} Join a voice channel first, then press it again.`, flags: MessageFlags.Ephemeral });
    const me = guild.members.me;
    if (me && !voice.permissionsFor(me)?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]))
        return interaction.reply({ content: `${emoji('warn2_amber')} rival can't join or speak in ${voice}.`, flags: MessageFlags.Ephemeral });
    const playing = client.music.queue(guild.id);
    if (playing && playing.voiceChannelId !== voice.id && playing.current)
        return interaction.reply({ content: `${emoji('warn2_amber')} rival is playing in <#${playing.voiceChannelId}>. Join it, or stop that first.`, flags: MessageFlags.Ephemeral });
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (playing && playing.voiceChannelId !== voice.id)
        client.music.destroy(guild.id);
    const query = `${song.artist ?? ''} ${song.title ?? ''}`.trim();
    const result = await client.music.search(query, playing?.player?.node ?? null);
    const track = result?.tracks?.[0];
    if (!track)
        return interaction.editReply({ content: `${emoji('warn2_amber')} The music player couldn't find **${song.title}**.` });
    track.requester = interaction.user.id;
    track.from = { kind: 'search', label: query };
    const ctx = { client, guild, channel: interaction.channel, author: interaction.user, member };
    const { started } = await client.music.enqueue(ctx, voice, [track]);
    return interaction.editReply({ content: started ? `${emoji('music2')} Playing **${song.title}** in ${voice}.` : `${emoji('music2')} Added **${song.title}** to the queue in ${voice}.` });
}

export const spotifyPlay = {
    name: 'play', module: 'Lookups', dmSafe: true,
    description: 'A song with a Play button that posts its 30-second preview as a voice note',
    usage: 'spotify play <song or Spotify link>',
    examples: ['spotify play blinding lights', 'spotify play https://open.spotify.com/track/0VjIjW4GlUZAMYd2vXMi3b'],
    cooldown: { uses: 3, windowMs: 15_000 },
    execute: async (ctx) => {
        const query = ctx.rest();
        if (!query)
            throw new UsageError('Give a song to search for, or a Spotify song link.', 'Example: `spotify play blinding lights`');
        const song = await bountyApi('/v1/spotify/preview', { query }, 600);
        return ctx.send(await card(song, open(song)));
    },
};

export function registerSpotifyPlay(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, token]) {
            const s = sessions.get(token);
            if (!s)
                return interaction.reply({ content: `${emoji('warn2_amber')} This card has expired. Run \`spotify play\` again.`, flags: MessageFlags.Ephemeral });
            if (action === 'vc') {
                try {
                    return await playInVoice(interaction, s.song);
                }
                catch (err) {
                    logger.warn({ err: err?.message }, 'spotify play: full song in voice failed');
                    const say = { content: `${emoji('warn2_amber')} The music player couldn't start that right now.`, flags: MessageFlags.Ephemeral };
                    return (interaction.deferred || interaction.replied ? interaction.editReply(say) : interaction.reply(say)).catch(() => undefined);
                }
            }
            if (action !== 'play')
                return interaction.deferUpdate().catch(() => undefined);
            const now = Date.now();
            if (s.busy)
                return interaction.reply({ content: `${emoji('warn2_amber')} It's playing now: the voice note is just below.`, flags: MessageFlags.Ephemeral });
            if (now - (pressedAt.get(interaction.user.id) ?? 0) < 15_000)
                return interaction.reply({ content: `${emoji('warn2_amber')} Give it a few seconds before playing another.`, flags: MessageFlags.Ephemeral });
            pressedAt.set(interaction.user.id, now);
            s.busy = true;
            try {
                await interaction.deferUpdate();
                const total = await post(interaction, s.song);
                s.lastPost = Date.now();
                const image = imageOf(interaction.message) ?? 'attachment://song.png';
                await interaction.editReply(await card(s.song, token, { at: 0, playing: true, total, image })).catch(() => undefined);
                await liveBar(interaction, s, token, total, image);
            }
            catch (err) {
                logger.warn({ err: err?.message }, 'spotify play: could not post the preview');
                await interaction.followUp({ content: `${emoji('warn2_amber')} The preview couldn't be played right now. Try again in a minute.`, flags: MessageFlags.Ephemeral }).catch(() => undefined);
            }
            finally {
                s.busy = false;
            }
        },
    });
}
