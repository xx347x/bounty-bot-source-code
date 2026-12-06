/**
 * More controls for ,voice (your temporary channel): status, camera,
 * soundboard, activities, nsfw, members, kick and reset.
 * Same rule as the rest: owner, co-owners and staff only.
 */
import { PermissionFlagsBits } from 'discord.js';
import { UsageError } from '../../../core/errors.js';
import { voice } from './voice.js';
import { emoji } from '../../../core/emoji.js';

const control = (ctx) => ctx.client.voicemaster.requireControl(ctx.member);
const onOff = (ctx) => {
    const v = (ctx.args[0] ?? '').toLowerCase();
    if (!['on', 'off', 'yes', 'no', 'true', 'false'].includes(v))
        throw new UsageError('On or off?');
    return ['on', 'yes', 'true'].includes(v);
};
/** Allows or blocks one permission for everyone in your channel. */
const togglePerm = (name, perm, what) => ({
    name, module: 'VoiceMaster', description: `Allow or block ${what} in your channel`, usage: `voice ${name} <on|off>`,
    execute: async (ctx) => {
        const on = onOff(ctx);
        const { channel } = await control(ctx);
        await channel.permissionOverwrites.edit(channel.guild.roles.everyone, { [perm]: on ? null : false }, { reason: `vc ${name} by ${ctx.author.tag}` });
        return ctx.ok(`${what[0].toUpperCase()}${what.slice(1)} ${on ? 'allowed' : 'blocked'} in your channel.`);
    },
});

Object.assign(voice.subcommands, {
    status: {
        name: 'status', aliases: ['topic'], module: 'VoiceMaster', description: 'Set the status shown under your channel (or "clear")', usage: 'voice status <text | clear>',
        execute: async (ctx) => {
            const { channel } = await control(ctx);
            const text = ctx.rest();
            if (!text) throw new UsageError('What should the status say? Or "clear".');
            const status = /^(clear|off|none|reset)$/i.test(text) ? '' : text.slice(0, 500);
            await ctx.client.rest.put(`/channels/${channel.id}/voice-status`, { body: { status } })
                .catch(() => { throw new UsageError('Discord would not set that status. rival needs the Set Voice Channel Status permission.'); });
            return ctx.ok(status ? `Status set: **${status}**` : 'Status cleared.');
        },
    },
    camera: togglePerm('camera', 'Stream', 'cameras and screen share'),
    soundboard: togglePerm('soundboard', 'UseSoundboard', 'the soundboard'),
    activities: togglePerm('activities', 'UseEmbeddedActivities', 'activities (games)'),
    nsfw: {
        name: 'nsfw', aliases: ['agerestrict'], module: 'VoiceMaster', description: 'Mark your channel age-restricted (on/off)', usage: 'voice nsfw <on|off>',
        execute: async (ctx) => {
            const on = onOff(ctx);
            const { channel } = await control(ctx);
            await channel.setNSFW(on, `vc nsfw by ${ctx.author.tag}`);
            return ctx.ok(on ? 'Your channel is age-restricted.' : 'Your channel is no longer age-restricted.');
        },
    },
    members: {
        name: 'members', aliases: ['who', 'list'], module: 'VoiceMaster', description: 'Who is in your channel, and who is trusted',
        execute: async (ctx) => {
            const channel = ctx.member.voice.channel;
            if (!channel) throw new UsageError('Join a voice channel first.');
            const record = await ctx.client.voicemaster.getRecord(channel.id);
            const lines = [...channel.members.values()].map((m) => `${m.id === record?.ownerId ? emoji('crown') : record?.trustedIds?.includes(m.id) ? emoji('key') : emoji('dot')} ${m}${m.voice.selfMute ? ' · *muted*' : ''}${m.voice.streaming ? ` ${emoji('live')}` : ''}`);
            return ctx.send({ title: `${emoji('volume')} ${channel.name} (${channel.members.size}${channel.userLimit ? `/${channel.userLimit}` : ''})`, description: lines.join('\n') || 'Empty.', footer: `${emoji('crown')} owner · ${emoji('key')} co-owner · ${emoji('live')} streaming` });
        },
    },
    kick: {
        name: 'kick', aliases: ['disconnect', 'dc'], module: 'VoiceMaster', slash: false, description: 'Disconnect someone from your channel (they can rejoin unless rejected)', usage: 'voice kick <member>',
        execute: async (ctx) => {
            const { channel, record } = await control(ctx);
            const target = await ctx.resolveMember(0);
            if (target.voice.channelId !== channel.id) throw new UsageError(`${target} is not in your channel.`);
            if (target.id === record.ownerId) throw new UsageError('You cannot kick the owner.');
            await target.voice.disconnect(`vc kick by ${ctx.author.tag}`);
            return ctx.ok(`Disconnected ${target}. Use \`${ctx.guildConfig.prefix}voice reject @them\` to keep them out.`);
        },
    },
    reset: {
        name: 'reset', aliases: ['default'], module: 'VoiceMaster', slash: false, description: 'Undo every permission change on your channel (unlock, unhide, everything allowed)',
        execute: async (ctx) => {
            const { channel } = await control(ctx);
            await channel.permissionOverwrites.edit(channel.guild.roles.everyone, { Connect: null, ViewChannel: null, Stream: null, UseSoundboard: null, UseEmbeddedActivities: null }, { reason: `vc reset by ${ctx.author.tag}` });
            await ctx.client.voicemaster.setLock(ctx.member, false).catch(() => undefined);
            await ctx.client.voicemaster.setHidden(ctx.member, false).catch(() => undefined);
            return ctx.ok('Your channel is back to normal: open, visible, everything allowed.');
        },
    },
});
voice.botPermissions = [...new Set([...(voice.botPermissions ?? []), PermissionFlagsBits.ManageChannels])];
export {};
