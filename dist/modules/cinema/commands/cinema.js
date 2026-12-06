/**
 * `cinema start <video>`: a watch party (the engine and why it works this way are in modules/cinema/engine.js).
 *
 *   cinema start <YouTube link or search words>   opens the cinema in this channel (a search shows a picker first)
 *   cinema play <link or words>                   the host changes what is showing
 *   cinema pause | resume | seek <time> | end      the host's controls, also on the message's buttons
 *   cinema link                                    the watch link; the host gets their controls privately
 *
 * One cinema per channel. The video plays at rival.cx/cinema/<id>, kept to the same second for everyone.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, PermissionFlagsBits, StringSelectMenuBuilder, TextDisplayBuilder } from 'discord.js';
import { randomBytes } from 'node:crypto';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji, hasIcon } from '../../../core/emoji.js';
import { logger } from '../../../core/logger.js';
import { NS, MAX_SEATS, cancelRender, changeVideo, control, endCinema, hostUrl, inChannel, join, leave, load, openCinema, position, registerCinemaEngine, render, watchUrl } from '../engine.js';
import { clock, parseTime, parseVideoLink, searchVideos, videoDetails } from '../youtube.js';

const icon = (name, fallback) => (hasIcon(name) ? emoji(name) : fallback);
const PAID = /netflix\.com|disneyplus\.com|primevideo\.com|amazon\.[a-z.]+\/(gp\/video|dp)|hulu\.com|max\.com|hbomax\.com|crunchyroll\.com|paramountplus\.com|peacocktv\.com|apple\.com\/apple-tv|tv\.apple\.com|nowtv\.com/i;
const picks = new Map(); // token -> { at, userId, channelId, guildId, results, mode, roomId }

/** A hidden reply to a button press, answered or not. */
async function quietly(interaction, body) {
    const payload = typeof body === 'string' ? { content: body.slice(0, 2000) } : body;
    const out = { ...payload, flags: MessageFlags.Ephemeral | (payload.flags ?? 0), allowedMentions: { parse: [] } };
    try {
        if (interaction.replied || interaction.deferred)
            return await interaction.followUp(out);
        return await interaction.reply(out);
    }
    catch {
        return null;
    }
}
const watchRow = (url, label = 'Watch', hostLabel = null, hostLink = null) => {
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(label).setEmoji(icon('sp_open', '🎬')));
    if (hostLink)
        row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(hostLink).setLabel(hostLabel ?? 'Host controls').setEmoji(icon('crown', '👑')));
    return row;
};

/* ------------------------------------------------------------------ choosing the video */
/** Words or a link → a playable video, or a picker to choose from. Throws UsageError with the reason when it can't. */
async function resolve(input, channel) {
    const raw = String(input ?? '').trim();
    if (!raw)
        throw new UsageError('Give a YouTube link or some words to search for.', 'Example: `cinema start lofi hip hop` or `cinema start https://youtu.be/…`');
    if (PAID.test(raw))
        throw new UsageError('Netflix, Disney+, Prime Video and the other paid services lock their films to their own apps, so they can\'t be played in a watch party anywhere else. rival\'s cinema plays YouTube: give a YouTube link, or search for something.');
    const linked = parseVideoLink(raw);
    if (linked) {
        const video = await videoDetails(linked.id);
        if (!video)
            throw new UsageError('That video couldn\'t be found on YouTube. It may be private or removed.');
        check(video);
        return { video, start: linked.start };
    }
    if (/^https?:\/\//i.test(raw))
        throw new UsageError('rival\'s cinema plays YouTube videos. Give a YouTube link, or some words to search for.');
    const results = await searchVideos(raw, { adult: Boolean(channel?.nsfw) });
    if (!results.length)
        throw new UsageError(`Nothing on YouTube matched \`${raw.slice(0, 60)}\` that can be played outside YouTube. Try other words or a link.`);
    return { results };
}
function check(video) {
    if (!video.embeddable)
        throw new UsageError(`**${video.title}** can only be watched on YouTube itself (its owner turned off playing it on other sites). Try another video.`);
    if (video.adult)
        throw new UsageError(`**${video.title}** is age-restricted, and YouTube only plays those on its own site.`);
    if (video.upcoming)
        throw new UsageError(`**${video.title}** hasn't started yet. Open the cinema once it is live.`);
}
function pickerCard(token, results, title) {
    const box = new ContainerBuilder();
    box.addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${icon('sp_search', '🔍')} ${title}\n-# Pick one and the cinema opens with it. Only YouTube videos that can be played here are listed.`));
    const menu = new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'pick', token)).setPlaceholder('Choose a video')
        .addOptions(results.slice(0, 8).map((r) => ({
        label: r.title.slice(0, 100) || 'YouTube video',
        value: r.id,
        description: [r.channel, r.live ? 'Live' : r.duration ? clock(r.duration) : null].filter(Boolean).join(' • ').slice(0, 100) || undefined,
    })));
    box.addActionRowComponents(new ActionRowBuilder().addComponents(menu));
    box.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid.build(NS, 'nopick', token)).setLabel('Cancel').setStyle(ButtonStyle.Secondary)));
    return { components: [box], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
function keepPicks(entry) {
    const now = Date.now();
    for (const [k, v] of picks)
        if (now - v.at > 15 * 60_000)
            picks.delete(k);
    const token = randomBytes(6).toString('base64url');
    picks.set(token, { ...entry, at: now });
    return token;
}

function canSend(channel, me) {
    const perms = channel?.permissionsFor?.(me);
    return Boolean(perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]));
}
const isTextChannel = (channel) => Boolean(channel?.isTextBased?.() && channel.guild && typeof channel.send === 'function');

/* ------------------------------------------------------------------ the commands */
async function hostOf(ctx) {
    if (!ctx.guild)
        throw new UsageError('The cinema runs in a server channel.');
    const state = await inChannel(ctx.channel.id);
    if (!state)
        throw new UsageError('There\'s no cinema open in this channel. Start one with `cinema start <video>`.');
    const manager = ctx.member?.permissions?.has(PermissionFlagsBits.ManageGuild);
    if (state.hostId !== ctx.author.id && !manager)
        throw new UsageError(`Only <@${state.hostId}> can control this cinema.`);
    return state;
}

const start = {
    name: 'start', aliases: ['open', 'new', 'watch'], module: 'Fun',
    description: 'Open a cinema here: a YouTube video everyone watches together, in sync',
    usage: 'cinema start <video>',
    examples: ['cinema start https://youtu.be/dQw4w9WgXcQ', 'cinema start lofi hip hop radio'],
    execute: async (ctx) => {
        if (!ctx.guild || !isTextChannel(ctx.channel))
            throw new UsageError('The cinema runs in a server text channel.');
        if (!canSend(ctx.channel, ctx.me))
            throw new UsageError('rival can\'t send messages in this channel, so the cinema can\'t open here.');
        const open = await inChannel(ctx.channel.id);
        if (open)
            throw new UsageError(`A cinema is already open in this channel, showing **${open.video.title}**. Join it, or its host can end it first.`);
        const found = await resolve(ctx.args.join(' '), ctx.channel);
        if (found.results) {
            const token = keepPicks({ userId: ctx.author.id, channelId: ctx.channel.id, guildId: ctx.guild.id, results: found.results, mode: 'start' });
            return ctx.send(pickerCard(token, found.results, `Results for “${ctx.args.join(' ').slice(0, 60)}”`));
        }
        const state = await openCinema(ctx.channel, ctx.author, found.video, { start: found.start });
        return ctx.ok(`The cinema is open with **${found.video.title}**. Everyone presses **Watch** to see it in sync; press **Host link** on it for your controls.`);
    },
};
const play = {
    name: 'play', aliases: ['change', 'switch', 'video'], module: 'Fun',
    description: 'Change what the cinema is showing (host only)',
    usage: 'cinema play <video>',
    execute: async (ctx) => {
        const state = await hostOf(ctx);
        const found = await resolve(ctx.args.join(' '), ctx.channel);
        if (found.results) {
            const token = keepPicks({ userId: ctx.author.id, channelId: ctx.channel.id, guildId: ctx.guild.id, results: found.results, mode: 'change', roomId: state.id });
            return ctx.send(pickerCard(token, found.results, `Results for “${ctx.args.join(' ').slice(0, 60)}”`));
        }
        await changeVideo(state, found.video, { start: found.start });
        return ctx.ok(`Now showing **${found.video.title}**.`);
    },
};
const pause = {
    name: 'pause', aliases: ['stop'], module: 'Fun',
    description: 'Pause the cinema for everyone (host only)',
    usage: 'cinema pause',
    execute: async (ctx) => {
        const state = await hostOf(ctx);
        await control(state, 'pause');
        return ctx.ok(`Paused at \`${clock(position(state))}\`.`);
    },
};
const resume = {
    name: 'resume', aliases: ['unpause', 'continue'], module: 'Fun',
    description: 'Carry on playing the cinema (host only)',
    usage: 'cinema resume',
    execute: async (ctx) => {
        const state = await hostOf(ctx);
        await control(state, 'play');
        return ctx.ok(`Playing from \`${clock(position(state))}\`.`);
    },
};
const seek = {
    name: 'seek', aliases: ['skip', 'goto', 'jump'], module: 'Fun',
    description: 'Jump to a time, or forward and back (host only)',
    usage: 'cinema seek <time>',
    examples: ['cinema seek 1:23:45', 'cinema seek +30', 'cinema seek -10'],
    execute: async (ctx) => {
        const state = await hostOf(ctx);
        if (state.video.live)
            throw new UsageError('A live stream can\'t be moved through.');
        const t = parseTime(ctx.args.join(' '));
        if (t === null)
            throw new UsageError('Give a time like `1:23:45`, `12:30`, `90`, or `+30` / `-10`.');
        const to = typeof t === 'number' ? t : position(state) + t.rel;
        await control(state, 'seek', to);
        return ctx.ok(`Jumped to \`${clock(position(state))}\`.`);
    },
};
const end = {
    name: 'end', aliases: ['close', 'finish'], module: 'Fun',
    description: 'Close the cinema (the host, or anyone with Manage Server)',
    usage: 'cinema end',
    execute: async (ctx) => {
        const state = await hostOf(ctx);
        await endCinema(state, { by: ctx.author.id });
        return ctx.ok('The cinema has closed.');
    },
};
const linkCmd = {
    name: 'link', aliases: ['url', 'host'], module: 'Fun',
    description: 'The watch link for this channel\'s cinema',
    usage: 'cinema link',
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('The cinema runs in a server channel.');
        const state = await inChannel(ctx.channel.id);
        if (!state)
            throw new UsageError('There\'s no cinema open in this channel.');
        // The host link is never put in a channel: the host gets it from the message's Host link button.
        return ctx.send({ components: [new ContainerBuilder()
                    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${icon('sp_open', '🎬')} ${state.video.title}\n-# Watch it in sync at the link below.${state.hostId === ctx.author.id ? ' Your controls are behind **Host link** on the cinema.' : ''}`))
                    .addActionRowComponents(watchRow(watchUrl(state.id)))], flags: MessageFlags.IsComponentsV2 });
    },
};

export const cinema = defineCommand({
    name: 'cinema', aliases: ['watchparty', 'movie', 'movies', 'theater', 'theatre'], module: 'Fun',
    description: 'Watch YouTube together: everyone joins and the video plays in sync, only the host controls it',
    usage: 'cinema start <video>',
    examples: ['cinema start lofi hip hop', 'cinema pause', 'cinema seek 1:02:30', 'cinema end'],
    execute: async (ctx) => (ctx.args.length ? start.execute(ctx) : linkCmd.execute(ctx).catch(() => { throw new UsageError('Start one with `cinema start <YouTube link or search words>`.'); })),
    subcommands: { start, play, pause, resume, seek, end, link: linkCmd },
});

/* ------------------------------------------------------------------ buttons and the picker */
async function onPress(interaction, [action, a, b]) {
    if (action === 'pick' || action === 'nopick') {
        const entry = picks.get(a);
        if (!entry)
            return quietly(interaction, 'That list has run out. Search again.');
        if (interaction.user.id !== entry.userId)
            return quietly(interaction, 'Only the person who searched can pick. Start your own with `cinema start`.');
        if (action === 'nopick') {
            picks.delete(a);
            return interaction.update({ components: [new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent('-# Cancelled.'))], flags: MessageFlags.IsComponentsV2 }).catch(() => undefined);
        }
        const id = interaction.values?.[0];
        await interaction.deferUpdate().catch(() => undefined);
        const video = await videoDetails(id).catch(() => null);
        const say = (text) => interaction.editReply({ components: [new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(text))], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }).catch(() => undefined);
        if (!video)
            return say(`${icon('cross2', '❌')} That video couldn't be found any more. Search again.`);
        try {
            check(video);
        }
        catch (err) {
            return say(`${icon('cross2', '❌')} ${err.message}`);
        }
        picks.delete(a);
        if (entry.mode === 'change') {
            const state = await load(entry.roomId);
            if (!state || state.ended)
                return say('That cinema has closed.');
            await changeVideo(state, video);
            return say(`${icon('check2', '✅')} Now showing **${video.title}**.`);
        }
        const channel = interaction.channel;
        if (await inChannel(channel.id))
            return say('A cinema opened in this channel meanwhile. Join that one.');
        await openCinema(channel, interaction.user, video);
        return say(`${icon('check2', '✅')} The cinema is open with **${video.title}**. Press **Host link** on it for your controls.`);
    }

    const state = await load(a);
    if (!state || state.ended)
        return quietly(interaction, 'This cinema has closed.');

    if (action === 'join') {
        const r = await join(state, interaction.user);
        if (r === 'full')
            return quietly(interaction, `The cinema is full (${MAX_SEATS} seats). You can still watch with the link.`);
        cancelRender(state.id);
        await interaction.update(render(state)).catch(() => undefined);
        return quietly(interaction, { components: [new ContainerBuilder()
                    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${icon('check2', '✅')} ${r === 'already' ? 'You already have a seat' : 'You\'re in'}\n-# Open the cinema and press **Take your seat**. It plays in step with everyone; ${state.hostId === interaction.user.id ? 'you\'re the host, so your controls are behind **Host link**.' : `only <@${state.hostId}> can pause or skip.`}`))
                    .addActionRowComponents(watchRow(watchUrl(state.id), 'Watch'))], flags: MessageFlags.IsComponentsV2 });
    }
    if (action === 'leave') {
        const r = await leave(state, interaction.user);
        if (r === 'not-in')
            return quietly(interaction, 'You don\'t have a seat in this cinema.');
        cancelRender(state.id);
        return interaction.update(render(state)).catch(() => undefined);
    }
    if (action === 'host') {
        if (interaction.user.id !== state.hostId)
            return quietly(interaction, `Only <@${state.hostId}> hosts this cinema. Press **Watch** to see it.`);
        return quietly(interaction, { components: [new ContainerBuilder()
                    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${icon('crown', '👑')} Your host controls\n-# This link opens the cinema with play, pause, skip and the timeline. Keep it to yourself: anyone with it can control the cinema.`))
                    .addActionRowComponents(watchRow(watchUrl(state.id), 'Watch', 'Host controls', hostUrl(state)))], flags: MessageFlags.IsComponentsV2 });
    }
    if (action === 'ctl') {
        const manager = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
        if (interaction.user.id !== state.hostId && !(b === 'end' && manager))
            return quietly(interaction, `Only <@${state.hostId}> can ${b === 'end' ? 'end' : 'control'} this cinema.`);
        if (b === 'end')
            await endCinema(state, { by: interaction.user.id });
        else
            await control(state, b);
        cancelRender(state.id);
        return interaction.update(render(state)).catch(() => undefined);
    }
}

export function registerCinema(client) {
    registerCinemaEngine(client);
    client.registerComponent({
        namespace: NS,
        execute: (interaction, args) => onPress(interaction, args).catch((err) => {
            logger.warn({ err: err?.message }, 'cinema: button failed');
            return quietly(interaction, 'Something went wrong with the cinema. Try again in a moment.');
        }),
    });
}
