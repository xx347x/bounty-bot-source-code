/**
 * What the dashboard assistant can do in the server itself, beyond bounty's settings: channels,
 * categories, permissions, roles, members, events, threads, messages, emojis, invites, webhooks and
 * the server's own settings. Anything a person could do in Discord with the same permissions.
 *
 * Every action is checked twice before it runs: the person who asked must have the permission in this
 * server (and be above any role or member it touches, unless they own the server), and so must bounty.
 * So the assistant is never a way to do more than the person could do by hand. Deleting things,
 * kicking and banning are held back until the person confirms them on the page.
 *
 *   ACTIONS[name] = { label, perm, destructive, rule, describe, run(ctx, args) → { label, fields, link? } }
 *   prepare(guild, actorId, action) → checks and resolves the arguments, throws ActionError
 *   perform(guild, actorId, prepared) → does it, returns what changed
 */
import { ChannelType, GuildScheduledEventEntityType, GuildScheduledEventPrivacyLevel, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { fetchBuffer } from '../../core/canvaskit.js';
import { renderLayout, hasLayout } from '../../core/layout.js';
import { logger } from '../../core/logger.js';
import * as members from './memberlist.js';

export class ActionError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
}

const P = PermissionFlagsBits;
const SNOWFLAKE = /^\d{17,20}$/;
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const nameOfPerm = (bit) => Object.entries(P).find(([, v]) => v === bit)?.[0]?.replace(/([a-z])([A-Z])/g, '$1 $2') ?? 'that permission';

/* ------------------------------------------------------------------ reading what the model wrote */

/** "general", "#general", "<#id>", "id" → the channel, or null. Newly made channels are found by name too. */
function findChannel(guild, ref, types = null) {
    const raw = String(ref ?? '').trim();
    if (!raw)
        return null;
    const id = /^<#(\d{17,20})>$/.exec(raw)?.[1] ?? (SNOWFLAKE.test(raw) ? raw : null);
    const ok = (c) => c && (!types || types.includes(c.type));
    if (id)
        return ok(guild.channels.cache.get(id)) ? guild.channels.cache.get(id) : null;
    const name = raw.replace(/^#/, '').toLowerCase();
    const all = [...guild.channels.cache.values()].filter(ok);
    return all.find((c) => c.name.toLowerCase() === name) ?? all.find((c) => c.name.toLowerCase() === name.replace(/\s+/g, '-')) ?? null;
}
function findRole(guild, ref) {
    const raw = String(ref ?? '').trim();
    if (!raw)
        return null;
    const id = /^<@&(\d{17,20})>$/.exec(raw)?.[1] ?? (SNOWFLAKE.test(raw) ? raw : null);
    if (id)
        return guild.roles.cache.get(id) ?? null;
    const name = raw.replace(/^@/, '').toLowerCase();
    if (name === 'everyone')
        return guild.roles.everyone;
    return [...guild.roles.cache.values()].find((r) => r.name.toLowerCase() === name) ?? null;
}
async function findMember(guild, ref) {
    const raw = String(ref ?? '').trim();
    if (!raw)
        return null;
    const id = /^<@!?(\d{17,20})>$/.exec(raw)?.[1] ?? (SNOWFLAKE.test(raw) ? raw : null);
    if (id)
        return guild.members.cache.get(id) ?? await guild.members.fetch(id).catch(() => null);
    const name = raw.replace(/^@/, '').toLowerCase();
    const cached = [...guild.members.cache.values()].find((m) => [m.user?.username, m.displayName, m.user?.globalName].some((n) => n?.toLowerCase() === name));
    if (cached)
        return cached;
    const found = await guild.members.fetch({ query: raw.replace(/^@/, ''), limit: 5 }).catch(() => null);
    return found?.find((m) => [m.user?.username, m.displayName].some((n) => n?.toLowerCase() === name)) ?? found?.first?.() ?? null;
}
/** "SendMessages", "send messages", "Send Messages" → the permission bit, or null. */
export function permBit(name) {
    const key = String(name ?? '').replace(/[^a-z]/gi, '').toLowerCase();
    const aliases = { manageserver: 'ManageGuild', managepermissions: 'ManageRoles', timeoutmembers: 'ModerateMembers', manageexpressions: 'ManageGuildExpressions', manageemojis: 'ManageGuildExpressions', readmessages: 'ViewChannel', viewchannels: 'ViewChannel', connectvoice: 'Connect', speakvoice: 'Speak', createinvite: 'CreateInstantInvite', usevoiceactivity: 'UseVAD', uploadfiles: 'AttachFiles' };
    const found = Object.keys(P).find((k) => k.toLowerCase() === key) ?? aliases[key];
    return found ? P[found] : null;
}
const bitsOf = (list) => {
    const out = [];
    const unknown = [];
    for (const n of Array.isArray(list) ? list : list ? [list] : []) {
        const b = permBit(n);
        if (b)
            out.push(b);
        else
            unknown.push(String(n));
    }
    if (unknown.length)
        throw new ActionError(`Discord has no permission called ${unknown.slice(0, 3).map((u) => `"${clip(u, 30)}"`).join(', ')}.`);
    return out;
};
const colourOf = (raw) => {
    if (raw === null || raw === undefined || raw === '')
        return undefined;
    const hex = String(raw).replace(/^#/, '');
    if (!/^[0-9a-f]{6}$/i.test(hex))
        throw new ActionError('Colours are hex, like #5865F2.');
    return Number.parseInt(hex, 16);
};
const when = (raw, what) => {
    const t = new Date(String(raw ?? ''));
    if (!raw || Number.isNaN(t.getTime()))
        throw new ActionError(`Give the ${what} as a date and time.`);
    return t;
};

/* ------------------------------------------------------------------ who may do it */

export async function actorOf(guild, actorId) {
    const member = guild.members.cache.get(actorId) ?? await guild.members.fetch(actorId).catch(() => null);
    if (!member)
        throw new ActionError('You are not in this server.', 403);
    return { member, owner: member.id === guild.ownerId, tag: member.user?.tag ?? member.user?.username ?? actorId };
}
/** Both the person and bounty need it, server-wide or in `channel`. */
export function need(guild, who, bits, channel = null) {
    const me = guild.members.me;
    for (const bit of [bits].flat()) {
        const mine = channel ? channel.permissionsFor?.(me) : me?.permissions;
        if (!mine?.has(bit))
            throw new ActionError(`rival needs the ${nameOfPerm(bit)} permission${channel ? ` in #${channel.name}` : ''}. Turn it on for rival's role in Server Settings → Roles.`);
        if (who.owner)
            continue;
        const theirs = channel ? channel.permissionsFor?.(who.member) : who.member.permissions;
        if (!theirs?.has(bit))
            throw new ActionError(`You need the ${nameOfPerm(bit)} permission${channel ? ` in #${channel.name}` : ''} to do that yourself${who.via === 'settings' ? '' : ', so the assistant can\'t do it for you'}.`, 403);
    }
}
/** Both the person and bounty must sit above the role. */
export function above(guild, who, role, verb) {
    if (role.id === guild.id)
        throw new ActionError(`Nobody can ${verb} @everyone.`);
    if (role.managed)
        throw new ActionError(`@${role.name} belongs to an integration (a bot or boosting), so Discord won't let anyone ${verb} it.`);
    if (guild.members.me.roles.highest.comparePositionTo(role) <= 0)
        throw new ActionError(`@${role.name} is not below rival's highest role. Drag rival's role higher in Server Settings → Roles.`);
    if (!who.owner && who.member.roles.highest.comparePositionTo(role) <= 0)
        throw new ActionError(`@${role.name} is equal to or above your highest role, so you can't ${verb} it.`, 403);
}
/** A role can only be given permissions the person (and bounty) already have. */
function grantable(guild, who, bits) {
    for (const bit of bits) {
        if (!guild.members.me.permissions.has(bit))
            throw new ActionError(`rival doesn't have ${nameOfPerm(bit)}, so it can't hand it out.`);
        if (!who.owner && !who.member.permissions.has(bit))
            throw new ActionError(`You don't have ${nameOfPerm(bit)}, so you can't give it to a role.`, 403);
    }
}
export const reason = (who, why) => clip(`${who.via === 'settings' ? 'Dashboard server settings' : 'Dashboard assistant'} · ${who.tag}${why ? `: ${why}` : ''}`, 500);
export const antinuke = (guild, who, rule) => guild.client?.antinuke?.countFor?.(guild, who.member.id, rule)?.catch?.(() => undefined);
const channelLink = (guild, id) => `https://discord.com/channels/${guild.id}/${id}`;

/* ------------------------------------------------------------------ the actions */

const TYPES = { text: ChannelType.GuildText, voice: ChannelType.GuildVoice, category: ChannelType.GuildCategory, announcement: ChannelType.GuildAnnouncement, forum: ChannelType.GuildForum, stage: ChannelType.GuildStageVoice };
const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));
const channelName = (raw, type) => {
    const n = clip(raw, 100);
    if (!n)
        throw new ActionError('The channel needs a name.');
    // Text channels are lower-case with dashes in Discord; voice channels and categories keep spaces.
    return type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement || type === ChannelType.GuildForum
        ? n.toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 100) || 'channel'
        : n;
};
const overwritesFor = (guild, args) => {
    const list = [];
    if (args.private) {
        list.push({ id: guild.id, deny: [P.ViewChannel] });
        for (const ref of [args.visibleTo ?? []].flat()) {
            const role = findRole(guild, ref);
            if (!role)
                throw new ActionError(`There is no role called ${clip(ref, 40)}.`);
            list.push({ id: role.id, allow: [P.ViewChannel] });
        }
        list.push({ id: guild.members.me.id, allow: [P.ViewChannel, P.SendMessages] });
    }
    return list;
};

export const ACTIONS = {
    'channel.create': {
        label: 'Create a channel', perm: [P.ManageChannels], rule: 'channel_create',
        describe: '{"name":"…","type":"text|voice|category|announcement|forum|stage","category":"category name or ID (optional)","topic":"…","slowmode":seconds,"nsfw":false,"userLimit":0-99,"private":false,"visibleTo":["role names that can see it when private"]}',
        async run({ guild, who, why }, a) {
            const type = TYPES[String(a.type ?? 'text').toLowerCase()];
            if (type === undefined)
                throw new ActionError(`Discord has no "${clip(a.type, 20)}" channel type.`);
            if (type === ChannelType.GuildAnnouncement && !guild.features?.includes?.('COMMUNITY'))
                throw new ActionError('Announcement channels need a Community server.');
            const parent = a.category ? findChannel(guild, a.category, [ChannelType.GuildCategory]) : null;
            if (a.category && !parent)
                throw new ActionError(`There is no category called ${clip(a.category, 40)}.`);
            if (type === ChannelType.GuildCategory && parent)
                throw new ActionError('A category can\'t go inside another category.');
            const name = channelName(a.name, type);
            const channel = await guild.channels.create({
                name, type, reason: reason(who, why),
                ...(parent ? { parent: parent.id } : {}),
                ...(a.topic && (type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement || type === ChannelType.GuildForum) ? { topic: clip(a.topic, 1024) } : {}),
                ...(Number.isFinite(Number(a.slowmode)) && Number(a.slowmode) > 0 ? { rateLimitPerUser: Math.min(21600, Math.max(0, Math.round(Number(a.slowmode)))) } : {}),
                ...(a.nsfw ? { nsfw: true } : {}),
                ...(type === ChannelType.GuildVoice && Number(a.userLimit) > 0 ? { userLimit: Math.min(99, Math.round(Number(a.userLimit))) } : {}),
                ...(a.private ? { permissionOverwrites: overwritesFor(guild, a) } : {}),
            });
            antinuke(guild, who, 'channel_create');
            return {
                label: `Created ${type === ChannelType.GuildCategory ? 'category' : `#${channel.name}`}`,
                fields: [
                    { name: 'Type', from: '—', to: TYPE_NAMES[type] ?? 'channel' },
                    ...(parent ? [{ name: 'Category', from: '—', to: parent.name }] : []),
                    ...(a.private ? [{ name: 'Who can see it', from: '—', to: [a.visibleTo ?? []].flat().length ? [a.visibleTo].flat().join(', ') : 'only admins' }] : []),
                ],
                link: type === ChannelType.GuildCategory ? null : channelLink(guild, channel.id),
            };
        },
    },
    'channel.edit': {
        label: 'Change a channel', perm: [P.ManageChannels],
        describe: '{"channel":"name or ID","name":"…","topic":"…","slowmode":seconds,"nsfw":true|false,"category":"category name or ID, or null to take it out","userLimit":0-99,"position":number}',
        async run({ guild, who, why }, a) {
            const channel = findChannel(guild, a.channel);
            if (!channel)
                throw new ActionError(`There is no channel called ${clip(a.channel, 40)}.`);
            need(guild, who, [P.ManageChannels], channel);
            const edit = {};
            const fields = [];
            if (a.name) { edit.name = channelName(a.name, channel.type); fields.push({ name: 'Name', from: channel.name, to: edit.name }); }
            if (a.topic !== undefined && 'topic' in channel) { edit.topic = a.topic ? clip(a.topic, 1024) : null; fields.push({ name: 'Topic', from: channel.topic || 'none', to: edit.topic || 'none' }); }
            if (a.slowmode !== undefined && 'rateLimitPerUser' in channel) { edit.rateLimitPerUser = Math.min(21600, Math.max(0, Math.round(Number(a.slowmode) || 0))); fields.push({ name: 'Slowmode', from: `${channel.rateLimitPerUser ?? 0}s`, to: `${edit.rateLimitPerUser}s` }); }
            if (a.nsfw !== undefined && 'nsfw' in channel) { edit.nsfw = Boolean(a.nsfw); fields.push({ name: 'Age-restricted', from: channel.nsfw ? 'on' : 'off', to: edit.nsfw ? 'on' : 'off' }); }
            if (a.userLimit !== undefined && channel.type === ChannelType.GuildVoice) { edit.userLimit = Math.min(99, Math.max(0, Math.round(Number(a.userLimit) || 0))); fields.push({ name: 'User limit', from: String(channel.userLimit ?? 0), to: String(edit.userLimit) }); }
            if (a.category !== undefined && channel.type !== ChannelType.GuildCategory) {
                const parent = a.category ? findChannel(guild, a.category, [ChannelType.GuildCategory]) : null;
                if (a.category && !parent)
                    throw new ActionError(`There is no category called ${clip(a.category, 40)}.`);
                edit.parent = parent?.id ?? null;
                fields.push({ name: 'Category', from: channel.parent?.name ?? 'none', to: parent?.name ?? 'none' });
            }
            if (Number.isFinite(Number(a.position)) && a.position !== null && a.position !== undefined) { edit.position = Math.max(0, Math.round(Number(a.position))); fields.push({ name: 'Position', from: String(channel.position), to: String(edit.position) }); }
            if (!fields.length)
                throw new ActionError('Nothing to change on that channel.');
            await channel.edit({ ...edit, reason: reason(who, why) });
            return { label: `Changed #${channel.name}`, fields, link: channel.type === ChannelType.GuildCategory ? null : channelLink(guild, channel.id) };
        },
    },
    'channel.delete': {
        label: 'Delete a channel', perm: [P.ManageChannels], destructive: true, rule: 'channel_delete',
        describe: '{"channel":"name or ID"}',
        check({ guild, who }, a) {
            const channel = findChannel(guild, a.channel);
            if (!channel)
                throw new ActionError(`There is no channel called ${clip(a.channel, 40)}.`);
            need(guild, who, [P.ManageChannels], channel);
            if (guild.rulesChannelId === channel.id || guild.publicUpdatesChannelId === channel.id)
                throw new ActionError(`#${channel.name} is the server's rules or updates channel, which Discord won't let anyone delete.`);
            return { title: `Delete ${channel.type === ChannelType.GuildCategory ? 'the category' : ''} #${channel.name}`.replace('  ', ' '), detail: channel.type === ChannelType.GuildCategory ? 'The channels inside it stay, without a category.' : 'Its messages are gone for good.' };
        },
        async run({ guild, who, why }, a) {
            const channel = findChannel(guild, a.channel);
            if (!channel)
                throw new ActionError('That channel is already gone.');
            const name = channel.name;
            await channel.delete(reason(who, why));
            antinuke(guild, who, 'channel_delete');
            return { label: `Deleted #${name}`, fields: [{ name: 'Channel', from: `#${name}`, to: 'deleted' }] };
        },
    },
    'channel.permissions': {
        label: 'Change who can do what in a channel', perm: [P.ManageChannels, P.ManageRoles],
        describe: '{"channel":"name or ID","for":"role name/ID, \\"everyone\\", or a member","allow":["ViewChannel","SendMessages",…],"deny":[…],"reset":false}',
        async run({ guild, who, why }, a) {
            const channel = findChannel(guild, a.channel);
            if (!channel)
                throw new ActionError(`There is no channel called ${clip(a.channel, 40)}.`);
            need(guild, who, [P.ManageChannels, P.ManageRoles], channel);
            const role = findRole(guild, a.for);
            const member = role ? null : await findMember(guild, a.for);
            const target = role ?? member;
            if (!target)
                throw new ActionError(`There is no role or member called ${clip(a.for, 40)}.`);
            if (role && role.id !== guild.id && !who.owner && who.member.roles.highest.comparePositionTo(role) <= 0)
                throw new ActionError(`@${role.name} is equal to or above your highest role.`, 403);
            const label = role ? (role.id === guild.id ? '@everyone' : `@${role.name}`) : member.displayName;
            if (a.reset) {
                await channel.permissionOverwrites.delete(target.id, reason(who, why));
                return { label: `Reset ${label} in #${channel.name}`, fields: [{ name: label, from: 'custom', to: 'follows the server' }], link: channelLink(guild, channel.id) };
            }
            const allow = bitsOf(a.allow);
            const deny = bitsOf(a.deny);
            grantable(guild, who, allow);
            if (!allow.length && !deny.length)
                throw new ActionError('Say what to allow or deny.');
            const patch = Object.fromEntries([...allow.map((b) => [Object.keys(P).find((k) => P[k] === b), true]), ...deny.map((b) => [Object.keys(P).find((k) => P[k] === b), false])]);
            await channel.permissionOverwrites.edit(target.id, patch, { reason: reason(who, why) });
            return {
                label: `Permissions for ${label} in #${channel.name}`,
                fields: [...allow.map((b) => ({ name: nameOfPerm(b), from: '—', to: 'allowed' })), ...deny.map((b) => ({ name: nameOfPerm(b), from: '—', to: 'denied' }))].slice(0, 12),
                link: channelLink(guild, channel.id),
            };
        },
    },
    'role.create': {
        label: 'Create a role', perm: [P.ManageRoles], rule: 'role_create',
        describe: '{"name":"…","color":"#hex","hoist":false,"mentionable":false,"permissions":["SendMessages",…]}',
        async run({ guild, who, why }, a) {
            const name = clip(a.name, 100);
            if (!name)
                throw new ActionError('The role needs a name.');
            const bits = bitsOf(a.permissions);
            grantable(guild, who, bits);
            if (bits.includes(P.Administrator) && !who.owner)
                throw new ActionError('Only the server owner can make an Administrator role through the assistant.', 403);
            const role = await guild.roles.create({
                name, reason: reason(who, why),
                ...(a.color !== undefined ? { color: colourOf(a.color) } : {}),
                hoist: Boolean(a.hoist), mentionable: Boolean(a.mentionable),
                permissions: bits.length ? new PermissionsBitField(bits) : 0n,
            });
            antinuke(guild, who, 'role_create');
            return {
                label: `Created @${role.name}`,
                fields: [
                    ...(a.color ? [{ name: 'Colour', from: '—', to: `#${String(a.color).replace(/^#/, '').toUpperCase()}` }] : []),
                    { name: 'Permissions', from: '—', to: bits.length ? bits.map(nameOfPerm).join(', ').slice(0, 160) : 'none' },
                    ...(a.hoist ? [{ name: 'Shown separately', from: '—', to: 'on' }] : []),
                ],
            };
        },
    },
    'role.edit': {
        label: 'Change a role', perm: [P.ManageRoles],
        describe: '{"role":"name or ID","name":"…","color":"#hex","hoist":true|false,"mentionable":true|false,"permissions":["…"] (replaces them all)}',
        async run({ guild, who, why }, a) {
            const role = findRole(guild, a.role);
            if (!role)
                throw new ActionError(`There is no role called ${clip(a.role, 40)}.`);
            if (role.id !== guild.id)
                above(guild, who, role, 'change');
            const edit = {};
            const fields = [];
            if (a.name && role.id !== guild.id) { edit.name = clip(a.name, 100); fields.push({ name: 'Name', from: role.name, to: edit.name }); }
            if (a.color !== undefined && role.id !== guild.id) { edit.color = colourOf(a.color) ?? 0; fields.push({ name: 'Colour', from: role.hexColor, to: `#${edit.color.toString(16).padStart(6, '0')}` }); }
            if (a.hoist !== undefined) { edit.hoist = Boolean(a.hoist); fields.push({ name: 'Shown separately', from: role.hoist ? 'on' : 'off', to: edit.hoist ? 'on' : 'off' }); }
            if (a.mentionable !== undefined) { edit.mentionable = Boolean(a.mentionable); fields.push({ name: 'Anyone can mention it', from: role.mentionable ? 'on' : 'off', to: edit.mentionable ? 'on' : 'off' }); }
            if (a.permissions !== undefined) {
                const bits = bitsOf(a.permissions);
                const adding = bits.filter((b) => !role.permissions.has(b, false));
                grantable(guild, who, adding);
                if (adding.includes(P.Administrator) && !who.owner)
                    throw new ActionError(`Only the server owner can give a role Administrator through ${who.via === 'settings' ? 'the dashboard' : 'the assistant'}.`, 403);
                edit.permissions = new PermissionsBitField(bits);
                fields.push({ name: 'Permissions', from: role.permissions.toArray().length ? `${role.permissions.toArray().length} permissions` : 'none', to: bits.length ? bits.map(nameOfPerm).join(', ').slice(0, 160) : 'none' });
            }
            if (!fields.length)
                throw new ActionError('Nothing to change on that role.');
            await role.edit({ ...edit, reason: reason(who, why) });
            return { label: `Changed @${role.name}`, fields };
        },
    },
    'role.delete': {
        label: 'Delete a role', perm: [P.ManageRoles], destructive: true, rule: 'role_delete',
        describe: '{"role":"name or ID"}',
        check({ guild, who }, a) {
            const role = findRole(guild, a.role);
            if (!role)
                throw new ActionError(`There is no role called ${clip(a.role, 40)}.`);
            above(guild, who, role, 'delete');
            return { title: `Delete @${role.name}`, detail: `${role.members?.size ? `${role.members.size} member${role.members.size === 1 ? '' : 's'} rival can see have it. ` : ''}It can't be brought back.` };
        },
        async run({ guild, who, why }, a) {
            const role = findRole(guild, a.role);
            if (!role)
                throw new ActionError('That role is already gone.');
            above(guild, who, role, 'delete');
            const name = role.name;
            await role.delete(reason(who, why));
            antinuke(guild, who, 'role_delete');
            return { label: `Deleted @${name}`, fields: [{ name: 'Role', from: `@${name}`, to: 'deleted' }] };
        },
    },
    'member.roles': {
        label: 'Give or take roles', perm: [P.ManageRoles],
        describe: '{"member":"name, @name or ID","add":["role names or IDs"],"remove":[…]}',
        async run({ guild, who }, a) {
            const member = await findMember(guild, a.member);
            if (!member)
                throw new ActionError(`There is no member called ${clip(a.member, 40)}.`);
            const ids = (list) => [list ?? []].flat().map((r) => {
                const role = findRole(guild, r);
                if (!role)
                    throw new ActionError(`There is no role called ${clip(r, 40)}.`);
                return role.id;
            });
            const add = ids(a.add);
            const remove = ids(a.remove);
            await members.setRoles(guild.client, guild, { actorId: who.member.id, userId: member.id, body: { add, remove } }).catch(rethrow);
            const nameOf = (id) => `@${guild.roles.cache.get(id)?.name ?? id}`;
            return { label: `Roles for ${member.displayName}`, fields: [...add.map((id) => ({ name: nameOf(id), from: '—', to: 'given' })), ...remove.map((id) => ({ name: nameOf(id), from: 'had it', to: 'taken away' }))] };
        },
    },
    'member.nickname': {
        label: 'Change a nickname', perm: [P.ManageNicknames],
        describe: '{"member":"name or ID","nickname":"… or null to clear it"}',
        async run({ guild, who, why }, a) {
            const member = await findMember(guild, a.member);
            if (!member)
                throw new ActionError(`There is no member called ${clip(a.member, 40)}.`);
            if (member.id === guild.ownerId && member.id !== who.member.id)
                throw new ActionError('Nobody can change the server owner\'s nickname.');
            if (guild.members.me.roles.highest.comparePositionTo(member.roles.highest) <= 0 && member.id !== guild.members.me.id)
                throw new ActionError(`rival's role is not above ${member.displayName}'s highest role.`);
            if (!who.owner && member.id !== who.member.id && who.member.roles.highest.comparePositionTo(member.roles.highest) <= 0)
                throw new ActionError(`${member.displayName} has a role equal to or above yours.`, 403);
            const nick = a.nickname ? clip(a.nickname, 32) : null;
            const was = member.nickname ?? 'none';
            await member.setNickname(nick, reason(who, why));
            return { label: `Nickname for ${member.user?.username ?? member.displayName}`, fields: [{ name: 'Nickname', from: was, to: nick ?? 'none' }] };
        },
    },
    'member.timeout': {
        label: 'Time someone out', perm: [P.ModerateMembers],
        describe: '{"member":"name or ID","minutes":1|5|10|60|1440|10080,"reason":"…"} (minutes 0 lifts a timeout)',
        async run({ guild, who }, a) {
            const member = await findMember(guild, a.member);
            if (!member)
                throw new ActionError(`There is no member called ${clip(a.member, 40)}.`);
            const minutes = Number(a.minutes);
            if (!minutes) {
                await members.untimeoutMember(guild.client, guild, { actorId: who.member.id, userId: member.id }).catch(rethrow);
                return { label: `Lifted ${member.displayName}'s timeout`, fields: [{ name: 'Timeout', from: 'on', to: 'lifted' }] };
            }
            const seconds = members.TIMEOUT_CHOICES.reduce((best, s) => (Math.abs(s - minutes * 60) < Math.abs(best - minutes * 60) ? s : best), members.TIMEOUT_CHOICES[0]);
            const out = await members.timeoutMember(guild.client, guild, { actorId: who.member.id, userId: member.id, body: { seconds, reason: clip(a.reason, 400) } }).catch(rethrow);
            return { label: `Timed out ${out.name ?? member.displayName}`, fields: [{ name: 'For', from: '—', to: seconds >= 86400 ? `${seconds / 86400} day${seconds === 86400 ? '' : 's'}` : seconds >= 3600 ? '1 hour' : `${seconds / 60} minutes` }, ...(out.caseNumber ? [{ name: 'Case', from: '—', to: `#${out.caseNumber}` }] : [])] };
        },
    },
    'member.kick': {
        label: 'Kick someone', perm: [P.KickMembers], destructive: true,
        describe: '{"member":"name or ID","reason":"…"}',
        async check({ guild }, a) {
            const member = await findMember(guild, a.member);
            if (!member)
                throw new ActionError(`There is no member called ${clip(a.member, 40)}.`);
            return { title: `Kick ${member.displayName}`, detail: a.reason ? `Reason: ${clip(a.reason, 200)}` : 'They can join again with an invite.', resolved: { member: member.id } };
        },
        async run({ guild, who }, a) {
            const out = await members.kickMember(guild.client, guild, { actorId: who.member.id, userId: a.member, body: { reason: clip(a.reason, 400) } }).catch(rethrow);
            return { label: `Kicked ${out.name}`, fields: [{ name: 'Member', from: 'in the server', to: 'kicked' }, ...(out.caseNumber ? [{ name: 'Case', from: '—', to: `#${out.caseNumber}` }] : [])] };
        },
    },
    'member.ban': {
        label: 'Ban someone', perm: [P.BanMembers], destructive: true,
        describe: '{"member":"name or ID","reason":"…","deleteDays":0-7}',
        async check({ guild }, a) {
            const member = await findMember(guild, a.member);
            const id = member?.id ?? (SNOWFLAKE.test(String(a.member ?? '').replace(/\D/g, '')) ? String(a.member).replace(/\D/g, '') : null);
            if (!id)
                throw new ActionError(`There is no member called ${clip(a.member, 40)}.`);
            return { title: `Ban ${member?.displayName ?? id}`, detail: a.reason ? `Reason: ${clip(a.reason, 200)}` : 'They can\'t come back until someone unbans them.', resolved: { member: id } };
        },
        async run({ guild, who }, a) {
            const days = Math.min(7, Math.max(0, Math.round(Number(a.deleteDays) || 0)));
            const seconds = members.DELETE_CHOICES.reduce((best, s) => (Math.abs(s - days * 86400) < Math.abs(best - days * 86400) ? s : best), 0);
            const out = await members.banMember(guild.client, guild, { actorId: who.member.id, userId: a.member, body: { reason: clip(a.reason, 400), deleteMessageSeconds: seconds } }).catch(rethrow);
            return { label: `Banned ${out.name}`, fields: [{ name: 'Member', from: 'in the server', to: 'banned' }, ...(out.caseNumber ? [{ name: 'Case', from: '—', to: `#${out.caseNumber}` }] : [])] };
        },
    },
    'member.unban': {
        label: 'Unban someone', perm: [P.BanMembers],
        describe: '{"user":"their user ID","reason":"…"}',
        async run({ guild, who, why }, a) {
            const id = String(a.user ?? '').replace(/\D/g, '');
            if (!SNOWFLAKE.test(id))
                throw new ActionError('Give the user ID of the person to unban.');
            const ban = await guild.bans.fetch({ user: id, force: true }).catch(() => null);
            if (!ban)
                throw new ActionError('They aren\'t banned.');
            await guild.bans.remove(id, reason(who, clip(a.reason, 200) || why));
            return { label: `Unbanned ${ban.user?.username ?? id}`, fields: [{ name: 'Ban', from: 'banned', to: 'lifted' }] };
        },
    },
    'event.create': {
        label: 'Create an event', perm: [P.ManageEvents],
        describe: '{"name":"…","description":"…","start":"ISO date-time","end":"ISO date-time (needed for a place)","channel":"voice or stage channel","location":"a place or link, instead of a channel"}',
        async run({ guild, who, why }, a) {
            const name = clip(a.name, 100);
            if (!name)
                throw new ActionError('The event needs a name.');
            const start = when(a.start, 'start');
            if (start.getTime() < Date.now() + 30_000)
                throw new ActionError('The event has to start in the future.');
            const end = a.end ? when(a.end, 'end') : null;
            if (end && end <= start)
                throw new ActionError('The event has to end after it starts.');
            const channel = a.channel ? findChannel(guild, a.channel, [ChannelType.GuildVoice, ChannelType.GuildStageVoice]) : null;
            if (a.channel && !channel)
                throw new ActionError(`There is no voice or stage channel called ${clip(a.channel, 40)}.`);
            if (!channel && !end)
                throw new ActionError('An event somewhere other than a voice channel needs an end time.');
            const event = await guild.scheduledEvents.create({
                name, description: clip(a.description, 1000) || undefined, reason: reason(who, why),
                scheduledStartTime: start, ...(end ? { scheduledEndTime: end } : {}),
                privacyLevel: GuildScheduledEventPrivacyLevel?.GuildOnly ?? 2,
                ...(channel
                    ? { entityType: channel.type === ChannelType.GuildStageVoice ? (GuildScheduledEventEntityType?.StageInstance ?? 1) : (GuildScheduledEventEntityType?.Voice ?? 2), channel: channel.id }
                    : { entityType: GuildScheduledEventEntityType?.External ?? 3, entityMetadata: { location: clip(a.location, 100) || 'Somewhere' } }),
            });
            return {
                label: `Created the event ${event.name}`,
                fields: [{ name: 'Starts', from: '—', to: `<t:${Math.floor(start.getTime() / 1000)}:F>` }, ...(end ? [{ name: 'Ends', from: '—', to: `<t:${Math.floor(end.getTime() / 1000)}:F>` }] : []), { name: 'Where', from: '—', to: channel ? `#${channel.name}` : clip(a.location, 100) || 'Somewhere' }],
                link: `https://discord.com/events/${guild.id}/${event.id}`,
            };
        },
    },
    'event.delete': {
        label: 'Cancel an event', perm: [P.ManageEvents], destructive: true,
        describe: '{"event":"its name or ID"}',
        async check({ guild }, a) {
            const event = await findEvent(guild, a.event);
            if (!event)
                throw new ActionError(`There is no event called ${clip(a.event, 40)}.`);
            return { title: `Cancel the event ${event.name}`, detail: 'Everyone interested loses it from their list.' };
        },
        async run({ guild }, a) {
            const event = await findEvent(guild, a.event);
            if (!event)
                throw new ActionError('That event is already gone.');
            await event.delete();
            return { label: `Cancelled ${event.name}`, fields: [{ name: 'Event', from: event.name, to: 'cancelled' }] };
        },
    },
    'thread.create': {
        label: 'Start a thread', perm: [P.CreatePublicThreads],
        describe: '{"channel":"text channel","name":"…","private":false}',
        async run({ guild, who, why }, a) {
            const channel = findChannel(guild, a.channel, [ChannelType.GuildText, ChannelType.GuildAnnouncement]);
            if (!channel)
                throw new ActionError(`There is no text channel called ${clip(a.channel, 40)}.`);
            need(guild, who, [a.private ? P.CreatePrivateThreads : P.CreatePublicThreads], channel);
            const thread = await channel.threads.create({ name: clip(a.name, 100) || 'thread', reason: reason(who, why), ...(a.private && channel.type === ChannelType.GuildText ? { type: ChannelType.PrivateThread } : {}) });
            return { label: `Started the thread ${thread.name}`, fields: [{ name: 'In', from: '—', to: `#${channel.name}` }], link: channelLink(guild, thread.id) };
        },
    },
    'message.send': {
        label: 'Send a message', perm: [P.SendMessages],
        describe: '{"channel":"name or ID","content":"Discord markdown, up to 2000 characters","layout":a card (see CARDS) instead of content,"pin":false}',
        async run({ guild, who }, a) {
            const channel = findChannel(guild, a.channel);
            if (!channel?.isTextBased?.())
                throw new ActionError(`There is no text channel called ${clip(a.channel, 40)}.`);
            need(guild, who, [P.ViewChannel, P.SendMessages], channel);
            if (a.pin)
                need(guild, who, [P.ManageMessages], channel);
            // Pings only reach people and roles the person could ping themselves.
            const canEveryone = who.owner || channel.permissionsFor(who.member)?.has(P.MentionEveryone);
            const allowedMentions = { parse: ['users', ...(canEveryone ? ['roles', 'everyone'] : [])] };
            const body = a.layout && hasLayout(a.layout)
                ? { ...renderLayout(a.layout, (s) => s, allowedMentions), keepIcons: true }
                : { content: clip(String(a.content ?? ''), 2000), allowedMentions, plain: true };
            if (!body.components && !body.content)
                throw new ActionError('The message has nothing in it.');
            const sent = await channel.send(body);
            if (a.pin)
                await sent.pin().catch(() => undefined);
            return { label: `Sent a message in #${channel.name}`, fields: [{ name: 'Message', from: '—', to: body.content ? clip(body.content, 120) : 'a card' }, ...(a.pin ? [{ name: 'Pinned', from: '—', to: 'yes' }] : [])], link: `${channelLink(guild, channel.id)}/${sent.id}` };
        },
    },
    'emoji.create': {
        label: 'Add an emoji', perm: [P.ManageGuildExpressions],
        describe: '{"name":"letters, numbers and _","url":"https link to a PNG, JPG or GIF the person gave you"}',
        async run({ guild, who, why }, a) {
            const name = String(a.name ?? '').replace(/[^\w]/g, '_').slice(0, 32);
            if (name.length < 2)
                throw new ActionError('The emoji needs a name of 2 or more letters.');
            if (!/^https:\/\/\S+$/i.test(String(a.url ?? '')))
                throw new ActionError('Give an https link to the picture.');
            const image = await fetchBuffer(a.url, { max: 256 * 1024 }).catch(() => null);
            if (!image)
                throw new ActionError('rival couldn\'t download that picture (it has to be under 256 KB).');
            const emoji = await guild.emojis.create({ attachment: image, name, reason: reason(who, why) });
            return { label: `Added :${emoji.name}:`, fields: [{ name: 'Emoji', from: '—', to: `:${emoji.name}:` }] };
        },
    },
    'emoji.delete': {
        label: 'Delete an emoji', perm: [P.ManageGuildExpressions], destructive: true,
        describe: '{"emoji":"its name or ID"}',
        check({ guild }, a) {
            const emoji = findEmoji(guild, a.emoji);
            if (!emoji)
                throw new ActionError(`There is no emoji called ${clip(a.emoji, 40)}.`);
            return { title: `Delete :${emoji.name}:`, detail: 'It disappears from every message that used it.' };
        },
        async run({ guild, who, why }, a) {
            const emoji = findEmoji(guild, a.emoji);
            if (!emoji)
                throw new ActionError('That emoji is already gone.');
            await emoji.delete(reason(who, why));
            return { label: `Deleted :${emoji.name}:`, fields: [{ name: 'Emoji', from: `:${emoji.name}:`, to: 'deleted' }] };
        },
    },
    'invite.create': {
        label: 'Make an invite', perm: [P.CreateInstantInvite],
        describe: '{"channel":"name or ID (default the first text channel)","hours":0 for never|1|6|12|24|168,"uses":0 for unlimited or a number}',
        async run({ guild, who, why }, a) {
            const channel = a.channel ? findChannel(guild, a.channel) : [...guild.channels.cache.values()].find((c) => c.type === ChannelType.GuildText && c.permissionsFor(guild.members.me)?.has(P.CreateInstantInvite));
            if (!channel)
                throw new ActionError('There is no channel to make the invite for.');
            need(guild, who, [P.CreateInstantInvite], channel);
            const hours = [0, 1, 6, 12, 24, 168].includes(Number(a.hours)) ? Number(a.hours) : 168;
            const invite = await channel.createInvite({ maxAge: hours * 3600, maxUses: Math.min(100, Math.max(0, Math.round(Number(a.uses) || 0))), unique: true, reason: reason(who, why) });
            return { label: 'Made an invite', fields: [{ name: 'Link', from: '—', to: `https://discord.gg/${invite.code}` }, { name: 'Lasts', from: '—', to: hours ? `${hours} hour${hours === 1 ? '' : 's'}` : 'forever' }], link: `https://discord.gg/${invite.code}` };
        },
    },
    'webhook.create': {
        label: 'Make a webhook', perm: [P.ManageWebhooks], rule: 'webhook_create',
        describe: '{"channel":"name or ID","name":"…"}',
        async run({ guild, who, why }, a) {
            const channel = findChannel(guild, a.channel, [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum]);
            if (!channel)
                throw new ActionError(`There is no text channel called ${clip(a.channel, 40)}.`);
            need(guild, who, [P.ManageWebhooks], channel);
            const hook = await channel.createWebhook({ name: clip(a.name, 80) || 'Webhook', reason: reason(who, why) });
            antinuke(guild, who, 'webhook_create');
            // The link is a password for posting as the webhook, so it is never shown in the chat.
            return { label: `Made the webhook ${hook.name}`, fields: [{ name: 'In', from: '—', to: `#${channel.name}` }, { name: 'Link', from: '—', to: 'copy it from the channel\'s Integrations settings' }] };
        },
    },
    'server.edit': {
        label: 'Change the server', perm: [P.ManageGuild],
        describe: '{"name":"…","description":"…","verificationLevel":"none|low|medium|high|highest","systemChannel":"channel name/ID or null","afkChannel":"voice channel or null","afkMinutes":1|5|15|30|60}',
        async run({ guild, who, why }, a) {
            const edit = {};
            const fields = [];
            if (a.name) { edit.name = clip(a.name, 100); fields.push({ name: 'Name', from: guild.name, to: edit.name }); }
            if (a.description !== undefined) {
                if (!guild.features?.includes?.('COMMUNITY'))
                    throw new ActionError('Only Community servers have a description.');
                edit.description = a.description ? clip(a.description, 120) : null;
                fields.push({ name: 'Description', from: guild.description || 'none', to: edit.description || 'none' });
            }
            if (a.verificationLevel !== undefined) {
                const levels = ['none', 'low', 'medium', 'high', 'highest'];
                const level = levels.indexOf(String(a.verificationLevel).toLowerCase());
                if (level < 0)
                    throw new ActionError('Verification level is none, low, medium, high or highest.');
                edit.verificationLevel = level;
                fields.push({ name: 'Verification level', from: levels[guild.verificationLevel] ?? String(guild.verificationLevel), to: levels[level] });
            }
            if (a.systemChannel !== undefined) {
                const channel = a.systemChannel ? findChannel(guild, a.systemChannel, [ChannelType.GuildText]) : null;
                if (a.systemChannel && !channel)
                    throw new ActionError(`There is no text channel called ${clip(a.systemChannel, 40)}.`);
                edit.systemChannel = channel?.id ?? null;
                fields.push({ name: 'System messages', from: guild.systemChannel ? `#${guild.systemChannel.name}` : 'off', to: channel ? `#${channel.name}` : 'off' });
            }
            if (a.afkChannel !== undefined) {
                const channel = a.afkChannel ? findChannel(guild, a.afkChannel, [ChannelType.GuildVoice]) : null;
                if (a.afkChannel && !channel)
                    throw new ActionError(`There is no voice channel called ${clip(a.afkChannel, 40)}.`);
                edit.afkChannel = channel?.id ?? null;
                fields.push({ name: 'AFK channel', from: guild.afkChannel ? guild.afkChannel.name : 'none', to: channel ? channel.name : 'none' });
            }
            if (a.afkMinutes !== undefined) {
                const secs = [60, 300, 900, 1800, 3600].reduce((best, s) => (Math.abs(s - Number(a.afkMinutes) * 60) < Math.abs(best - Number(a.afkMinutes) * 60) ? s : best), 300);
                edit.afkTimeout = secs;
                fields.push({ name: 'AFK after', from: `${(guild.afkTimeout ?? 300) / 60} min`, to: `${secs / 60} min` });
            }
            if (!fields.length)
                throw new ActionError('Nothing to change on the server.');
            await guild.edit({ ...edit, reason: reason(who, why) });
            return { label: 'Changed the server', fields };
        },
    },
};

async function findEvent(guild, ref) {
    const raw = String(ref ?? '').trim();
    if (!raw)
        return null;
    const events = await guild.scheduledEvents.fetch().catch(() => guild.scheduledEvents.cache);
    return events.get?.(raw) ?? [...events.values()].find((e) => e.name.toLowerCase() === raw.toLowerCase()) ?? null;
}
function findEmoji(guild, ref) {
    const raw = String(ref ?? '').trim();
    const id = /:(\d{17,20})>$/.exec(raw)?.[1] ?? (SNOWFLAKE.test(raw) ? raw : null);
    if (id)
        return guild.emojis.cache.get(id) ?? null;
    const name = raw.replace(/:/g, '').toLowerCase();
    return [...guild.emojis.cache.values()].find((e) => e.name?.toLowerCase() === name) ?? null;
}
/** The member helpers throw their own error type; the assistant shows the same words. */
function rethrow(err) {
    if (err?.status && err.status < 500)
        throw new ActionError(err.message, err.status);
    throw err;
}

/* ------------------------------------------------------------------ running one */

/**
 * Checks an action before anything happens: it exists, the person and bounty have the permission.
 * Returns { name, spec, args, who, confirm } where confirm is { title, detail } for the ones that
 * wait for the person to press Confirm.
 */
export async function prepare(guild, actorId, action, { via = 'assistant' } = {}) {
    const spec = ACTIONS[action.do];
    if (!spec)
        throw new ActionError('That is not something the assistant can do in Discord.');
    const who = { ...(await actorOf(guild, actorId)), via };
    need(guild, who, spec.perm);
    const args = action.args && typeof action.args === 'object' && !Array.isArray(action.args) ? { ...action.args } : {};
    let confirm = null;
    if (spec.check) {
        const checked = await spec.check({ guild, who }, args);
        if (checked?.resolved)
            Object.assign(args, checked.resolved);
        if (spec.destructive)
            confirm = { title: checked.title, detail: checked.detail };
    }
    else if (spec.destructive) {
        confirm = { title: spec.label, detail: '' };
    }
    return { name: action.do, spec, args, who, why: clip(action.why, 200), confirm };
}
/** Does it. Returns { label, fields, link }. Discord's own refusals come back as ActionError. */
export async function perform(guild, prepared) {
    try {
        return await prepared.spec.run({ guild, who: prepared.who, why: prepared.why }, prepared.args);
    }
    catch (err) {
        if (err instanceof ActionError)
            throw err;
        const code = Number(err?.code);
        if (code === 50013)
            throw new ActionError('Discord said rival is missing a permission for that.');
        if (code === 30005 || code === 30013 || code === 30008 || code === 30018)
            throw new ActionError('The server has reached Discord\'s limit for that.');
        if (code === 50035)
            throw new ActionError(`Discord didn't accept that: ${clip(err?.message, 160)}`);
        logger.warn({ err: err?.message, action: prepared.name, guild: guild.id }, 'assistant server action failed');
        throw new ActionError('Discord didn\'t do that just now. Try again in a moment.', 502);
    }
}
/** The list of actions for the model. */
export function describeActions() {
    return Object.entries(ACTIONS).map(([name, s]) => `${name}${s.destructive ? ' (asks the person to confirm first)' : ''}: ${s.describe}`).join('\n');
}
