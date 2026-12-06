/**
 * More `info` subcommands: who has a role, every role, a channel's first
 * message, the server's emojis, and what someone is allowed to do.
 */
import { roleHolders } from '../../core/members.js';
import { PermissionFlagsBits } from 'discord.js';
import { NotFoundError, UsageError } from '../../core/errors.js';
import { emoji } from '../../core/emoji.js';
import { ts } from '../../core/branding.js';
import { addShortcuts } from '../../core/registry.js';

/** Members are only all in cache on small servers; fetch them there, skip it on big ones. */
async function membersReady(guild) {
    if (guild.members.cache.size >= guild.memberCount || guild.memberCount > 5000)
        return;
    await guild.members.fetch().catch(() => undefined);
}
const KEY_PERMS = [
    ['Administrator', 'Administrator'], ['ManageGuild', 'Manage Server'], ['ManageRoles', 'Manage Roles'],
    ['ManageChannels', 'Manage Channels'], ['BanMembers', 'Ban Members'], ['KickMembers', 'Kick Members'],
    ['ModerateMembers', 'Timeout Members'], ['ManageMessages', 'Manage Messages'], ['ManageWebhooks', 'Manage Webhooks'],
    ['ManageNicknames', 'Manage Nicknames'], ['ManageGuildExpressions', 'Manage Emojis'], ['MentionEveryone', 'Mention @everyone'],
    ['ViewAuditLog', 'View Audit Log'], ['MuteMembers', 'Mute Members'], ['MoveMembers', 'Move Members'],
];

export const serverInfoSubcommands = {
    inrole: {
        name: 'inrole', aliases: ['members'], module: 'Lookups',
        description: 'Everyone who has a role',
        usage: 'info inrole <role>',
        execute: async (ctx) => {
            const role = await ctx.resolveRole(0);
            // The whole server, not only the couple of hundred members bounty keeps in memory.
            const holders = await roleHolders(ctx.guild, role.id);
            const members = (holders ?? [...role.members.values()].map((m) => ({ id: m.id, name: m.displayName })))
                .sort((a, b) => String(a.name).localeCompare(String(b.name)));
            if (!members.length)
                return ctx.ok(`Nobody has ${role} right now.`);
            const shown = members.slice(0, 40).map((m) => `${emoji('user')} <@${m.id}> · \`${m.id}\``);
            return ctx.send({
                title: `${role.name} · ${members.length} member${members.length === 1 ? '' : 's'}`,
                description: shown.join('\n') + (members.length > 40 ? `\n-# …and ${members.length - 40} more` : ''),
            });
        },
    },
    roles: {
        name: 'roles', aliases: ['rolelist'], module: 'Lookups', dmSafe: false,
        description: 'Every role, highest first, with member counts',
        usage: 'info roles',
        execute: async (ctx) => {
            await membersReady(ctx.guild);
            const roles = [...ctx.guild.roles.cache.values()].filter((r) => r.id !== ctx.guild.id).sort((a, b) => b.position - a.position);
            const lines = roles.slice(0, 45).map((r) => `${r} · **${r.members.size}**${r.managed ? ' · bot' : ''}`);
            return ctx.send({
                title: `Roles · ${roles.length}`,
                description: lines.join('\n') + (roles.length > 45 ? `\n-# …and ${roles.length - 45} more` : ''),
            });
        },
    },
    firstmessage: {
        name: 'firstmessage', aliases: ['firstmsg', 'first'], module: 'Lookups', dmSafe: false,
        description: 'Jump to the first message ever sent in a channel',
        usage: 'info firstmessage [#channel]',
        execute: async (ctx) => {
            const id = ctx.args[0]?.match(/^<#(\d{17,20})>$/)?.[1];
            const channel = id ? ctx.guild.channels.cache.get(id) : ctx.channel;
            if (!channel?.isTextBased?.())
                throw new UsageError('That is not a text channel.');
            const [first] = [...(await channel.messages.fetch({ after: '0', limit: 1 }).catch(() => new Map())).values()];
            if (!first)
                throw new NotFoundError('That channel has no messages I can see.');
            return ctx.send({
                title: `First message in #${channel.name}`,
                description: `${first.content ? `> ${first.content.slice(0, 300).replace(/\n/g, '\n> ')}\n` : ''}` +
                    `${emoji('user')} ${first.author} · ${ts(first.createdAt, 'D')}\n[Jump to message](${first.url})`,
            });
        },
    },
    emojis: {
        name: 'emojis', aliases: ['emotes', 'emojilist'], module: 'Lookups', dmSafe: false,
        description: 'Every custom emoji in this server',
        usage: 'info emojis',
        execute: async (ctx) => {
            const all = [...ctx.guild.emojis.cache.values()];
            if (!all.length)
                return ctx.ok('This server has no custom emojis yet.');
            const still = all.filter((e) => !e.animated), moving = all.filter((e) => e.animated);
            const show = (list) => list.slice(0, 60).map((e) => e.toString()).join(' ') || 'none';
            return ctx.send({
                title: `Emojis · ${all.length}`,
                fields: [
                    { name: `Static · ${still.length}`, value: show(still).slice(0, 1024) },
                    { name: `Animated · ${moving.length}`, value: show(moving).slice(0, 1024) },
                ],
            });
        },
    },
    perms: {
        name: 'perms', aliases: ['permissions'], module: 'Lookups',
        description: 'What someone is allowed to do here',
        usage: 'info perms [user]',
        execute: async (ctx) => {
            if (!ctx.guild)
                throw new UsageError('Permissions only exist in a server.');
            const member = await ctx.resolveMember(0, { fallbackToAuthor: true });
            const p = member.permissions;
            const admin = p.has(PermissionFlagsBits.Administrator);
            const lines = KEY_PERMS.map(([flag, label]) => `${emoji(p.has(PermissionFlagsBits[flag]) ? 'check2' : 'cross2')} ${label}`);
            return ctx.send({
                title: `${member.displayName}'s permissions`,
                thumbnail: member.displayAvatarURL({ size: 128 }),
                description: (admin ? `${emoji('crown')} **Administrator**: every permission applies.\n\n` : '') + lines.join('\n'),
            });
        },
    },
};

/* ------------------------------------------------------------ colour + invite */
const NAMED = {
    black: '000000', white: 'FFFFFF', red: 'EF4444', orange: 'F97316', amber: 'F59E0B', yellow: 'FACC15', lime: '84CC16',
    green: '22C55E', emerald: '10B981', teal: '14B8A6', cyan: '06B6D4', sky: '0EA5E9', blue: '3B82F6', indigo: '6366F1',
    violet: '8B5CF6', purple: 'A855F7', fuchsia: 'D946EF', pink: 'EC4899', rose: 'F43F5E', brown: '8B5A2B', grey: '6B7280',
    slate: '64748B', navy: '1E3A8A', maroon: '7F1D1D', olive: '6B7F1D', gold: 'D4AF37', lavender: 'B57EDC', mint: '98FF98',
    'discord blurple': '5865F2', 'discord dark': '2B2D31',
};
const rgbOf = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
function hslOf([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    let h = 0, s = 0;
    if (d) {
        s = d / (1 - Math.abs(2 * l - 1));
        h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    }
    return [Math.round((h * 60 + 360) % 360), Math.round(s * 100), Math.round(l * 100)];
}
const mix = ([r, g, b], [r2, g2, b2], t) => [r + (r2 - r) * t, g + (g2 - g) * t, b + (b2 - b) * t].map(Math.round);
const toHex = (rgb) => rgb.map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
const luminance = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
function nearestName(rgb) {
    let best = null, dist = Infinity;
    for (const [name, hex] of Object.entries(NAMED)) {
        const [r, g, b] = rgbOf(hex);
        const d = (r - rgb[0]) ** 2 + (g - rgb[1]) ** 2 + (b - rgb[2]) ** 2;
        if (d < dist) { dist = d; best = name; }
    }
    return best;
}
/** Swatch: the colour on top, a strip of tints and shades underneath. No text, so no font is needed on the host. */
async function swatchPng(rgb) {
    const { default: sharp } = await import('sharp');
    const steps = [-.6, -.4, -.2, .2, .4, .6].map((t) => (t < 0 ? mix(rgb, [0, 0, 0], -t) : mix(rgb, [255, 255, 255], t)));
    const w = 600, top = 130, h = 190, cell = w / steps.length;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <rect width="${w}" height="${top}" fill="#${toHex(rgb)}"/>
      ${steps.map((c, i) => `<rect x="${i * cell}" y="${top}" width="${cell + 1}" height="${h - top}" fill="#${toHex(c)}"/>`).join('')}
    </svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
}

serverInfoSubcommands.color = {
    name: 'color', aliases: ['colour', 'hex', 'colorinfo'], module: 'Lookups', dmSafe: true,
    description: 'Show a colour, its codes and its shades',
    usage: 'info color <#hex | role | random>',
    examples: ['hex #b5bac1', 'hex random', 'hex @Admin'],
    execute: async (ctx) => {
        const raw = ctx.args[0] ?? '';
        let hex = raw.replace('#', '').toUpperCase();
        if (/^[0-9A-F]{3}$/.test(hex))
            hex = hex.split('').map((c) => c + c).join('');
        if (raw.toLowerCase() === 'random')
            hex = Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0').toUpperCase();
        const roleId = raw.match(/^<@&(\d{17,20})>$/)?.[1];
        if (roleId && ctx.guild) {
            const role = ctx.guild.roles.cache.get(roleId);
            if (!role?.color)
                throw new UsageError('That role has no colour.');
            hex = role.hexColor.replace('#', '').toUpperCase();
        }
        if (!/^[0-9A-F]{6}$/.test(hex))
            throw new UsageError('Give a hex colour like `#B5BAC1`, a role, or `random`.');
        const rgb = rgbOf(hex);
        const [h, s, l] = hslOf(rgb);
        const readable = luminance(rgb) > .45 ? 'Black text' : 'White text';
        return ctx.send({
            embeds: [ctx.embed({
                    title: `${emoji('palette')} #${hex}`,
                    description: `Closest named colour: **${nearestName(rgb)}**`,
                    fields: [
                        { name: 'Hex', value: `\`#${hex}\``, inline: true },
                        { name: 'RGB', value: `\`${rgb.join(', ')}\``, inline: true },
                        { name: 'HSL', value: `\`${h}°, ${s}%, ${l}%\``, inline: true },
                        { name: 'Decimal', value: `\`${parseInt(hex, 16)}\``, inline: true },
                        { name: 'Reads best with', value: readable, inline: true },
                    ],
                    image: 'attachment://colour.png',
                    footer: 'Shades underneath, darkest to lightest',
                    timestamp: false,
                })],
            files: [{ attachment: await swatchPng(rgb), name: 'colour.png' }],
        });
    },
};

serverInfoSubcommands.invite = {
    name: 'invite', aliases: ['inviteinfo', 'invitelookup'], module: 'Lookups', dmSafe: true,
    description: 'Where an invite link goes, before you join',
    usage: 'info invite <link or code>',
    execute: async (ctx) => {
        const code = (ctx.args[0] ?? '').replace(/^(https?:\/\/)?(www\.)?(discord\.gg|discord(app)?\.com\/invite)\//i, '').replace(/[^\w-]/g, '');
        if (!code)
            throw new UsageError('Give an invite link or code.', `Example: ${ctx.guildConfig.prefix}inviteinfo discord.gg/abc123`);
        const invite = await ctx.client.fetchInvite(code, { withCounts: true }).catch(() => null);
        if (!invite?.guild)
            throw new NotFoundError('That invite is invalid or has expired.');
        const g = invite.guild;
        return ctx.send({
            title: `${emoji('invite')} ${g.name}`,
            thumbnail: g.iconURL?.({ size: 256 }) ?? undefined,
            description: g.description ?? undefined,
            fields: [
                { name: 'Members', value: `${(invite.memberCount ?? 0).toLocaleString('en-GB')} · ${(invite.presenceCount ?? 0).toLocaleString('en-GB')} online`, inline: true },
                { name: 'Channel', value: invite.channel ? `#${invite.channel.name}` : 'unknown', inline: true },
                { name: 'Inviter', value: invite.inviter ? `${invite.inviter.username}` : 'unknown', inline: true },
                { name: 'Expires', value: invite.expiresAt ? ts(invite.expiresAt) : 'Never', inline: true },
                { name: 'Server ID', value: `\`${g.id}\``, inline: true },
                ...(g.verified || g.partnered ? [{ name: 'Status', value: [g.verified && 'Verified', g.partnered && 'Partnered'].filter(Boolean).join(' · '), inline: true }] : []),
            ],
            image: g.bannerURL?.({ size: 1024 }) ?? g.splashURL?.({ size: 1024 }) ?? undefined,
            timestamp: false,
        });
    },
};
addShortcuts({ hex: 'info color', colorinfo: 'info color', colourinfo: 'info color', inviteinfo: 'info invite', invitelookup: 'info invite' });
