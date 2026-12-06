/**
 * Server Settings in the dashboard's "My server" (hesis, 2026-11-26, with screenshots of Discord's own server
 * settings: "add server settings to the dashboard, make it include everything bounty can see or edit… make my server
 * as Discord-like as possible, in bounty's styling").
 *
 *   GET  guilds/:id/server              → the overview: name, picture, AFK, system messages, notifications, safety
 *                                          levels, channels, roles, emoji, stickers, limits, vanity link, server tag
 *                                          (as members wear it), whether invites or DMs are paused, and what the
 *                                          person and bounty may each do.
 *   GET  guilds/:id/server?part=…       → invites | bans | webhooks | templates | audit | automod, read when opened.
 *   POST guilds/:id/server/<op>         → one change (see OPS). Large uploads use guilds/:id/server/upload.
 *
 * The rule is Discord's own: a section is only shown to someone who could open it in Discord (bans need Ban Members,
 * the audit log View Audit Log, and so on), and every change needs the permission from both the person and bounty,
 * with the role order respected (serveractions.js need / above). There is no developer or staff way round it, the
 * same as reading a channel (channelview.js). Webhook addresses are never sent: they are passwords for posting.
 * Changes that remove something need `confirm: true`, which the page only sends after the person presses Confirm.
 */
import { AuditLogEvent, ChannelType, GuildDefaultMessageNotifications, GuildExplicitContentFilter, GuildSystemChannelFlags, PermissionFlagsBits, Routes } from 'discord.js';
import { logger } from '../../core/logger.js';
import { ActionError, actorOf, antinuke, need, perform, prepare, reason } from './serveractions.js';

const P = PermissionFlagsBits;
const ID = /^\d{17,20}$/;
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const iso = (d) => (d ? new Date(d).toISOString() : null);
export class SettingsError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
}

/* ----------------------------------------------------------------------------------------------- reading */

const LEVELS = ['none', 'low', 'medium', 'high', 'highest'];
const FILTERS = ['off', 'no_roles', 'everyone'];
const LIMITS = { emoji: [50, 100, 150, 250], stickers: [5, 15, 30, 60] };
const TYPE = { [ChannelType.GuildText]: 'text', [ChannelType.GuildVoice]: 'voice', [ChannelType.GuildCategory]: 'category', [ChannelType.GuildAnnouncement]: 'announcement', [ChannelType.GuildForum]: 'forum', [ChannelType.GuildStageVoice]: 'stage', [ChannelType.GuildMedia]: 'media' };
/** The permissions each section of the page depends on, checked for the person and for bounty. */
const NEEDS = {
    manageGuild: P.ManageGuild, manageChannels: P.ManageChannels, manageRoles: P.ManageRoles,
    manageExpressions: P.ManageGuildExpressions, manageWebhooks: P.ManageWebhooks, banMembers: P.BanMembers,
    viewAuditLog: P.ViewAuditLog, createInvite: P.CreateInstantInvite,
};
function canOf(member, owner) {
    return Object.fromEntries(Object.entries(NEEDS).map(([k, bit]) => [k, Boolean(owner || member?.permissions?.has(bit))]));
}
const user = (u) => (u ? { id: u.id, name: u.globalName ?? u.username, username: u.username, avatar: u.displayAvatarURL?.({ size: 64, extension: 'png' }) ?? null } : null);

async function viewerOf(guild, viewerId) {
    try {
        return await actorOf(guild, viewerId);
    }
    catch {
        throw new SettingsError('You are not in this server.', 403);
    }
}

/** The server tag as members wear it: Discord doesn't give bots the tag itself, but each user carries the one they show. */
function serverTag(guild) {
    for (const m of guild.members.cache.values()) {
        const g = m.user?.primaryGuild;
        if (g?.identityGuildId === guild.id && g.tag)
            return { tag: g.tag, badge: g.badge ? `https://cdn.discordapp.com/guild-tag-badges/${guild.id}/${g.badge}.png?size=32` : null };
    }
    return null;
}

export async function readServer(client, guild, { viewerId, part = '' }) {
    const who = await viewerOf(guild, viewerId);
    const me = guild.members.me;
    const can = canOf(who.member, who.owner);
    const bounty = canOf(me, false);
    const req = (key, label) => {
        if (!can[key])
            throw new SettingsError(`You need ${label} in Discord to see this.`, 403);
        if (!bounty[key])
            throw new SettingsError(`rival needs ${label} to read this. Turn it on for rival's role in Server Settings → Roles.`, 403);
    };
    if (part === 'invites') {
        req('manageGuild', 'Manage Server');
        const invites = await guild.invites.fetch().catch(() => null);
        return {
            items: [...(invites?.values() ?? [])].map((i) => ({
                code: i.code, channel: i.channelId, channelName: i.channel?.name ?? null, uses: i.uses ?? 0, maxUses: i.maxUses ?? 0,
                expiresAt: iso(i.expiresAt), temporary: Boolean(i.temporary), inviter: user(i.inviter), createdAt: iso(i.createdAt),
            })).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')),
        };
    }
    if (part === 'bans') {
        req('banMembers', 'Ban Members');
        const bans = await guild.bans.fetch({ limit: 1000 }).catch(() => null);
        return { items: [...(bans?.values() ?? [])].map((b) => ({ user: user(b.user), reason: b.reason ?? null })) };
    }
    if (part === 'webhooks') {
        req('manageWebhooks', 'Manage Webhooks');
        const hooks = await guild.fetchWebhooks().catch(() => null);
        // Never the token or the address: either one lets anyone post as the webhook.
        return {
            items: [...(hooks?.values() ?? [])].map((h) => ({
                id: h.id, name: h.name, avatar: h.avatarURL?.({ size: 64 }) ?? null, channel: h.channelId, channelName: guild.channels.cache.get(h.channelId)?.name ?? null,
                kind: h.type === 2 ? 'follower' : h.type === 3 ? 'app' : 'incoming',
                from: h.sourceGuild ? { server: h.sourceGuild.name ?? null, channel: h.sourceChannel?.name ?? null } : null,
                by: user(h.owner?.username ? h.owner : null), createdAt: iso(h.createdAt),
            })),
        };
    }
    if (part === 'templates') {
        req('manageGuild', 'Manage Server');
        const list = await guild.fetchTemplates().catch(() => null);
        return {
            items: [...(list?.values() ?? [])].map((t) => ({
                code: t.code, name: t.name, description: t.description ?? '', uses: t.usageCount ?? 0, by: user(t.creator),
                createdAt: iso(t.createdAt), updatedAt: iso(t.updatedAt), unsynced: Boolean(t.unSynced), link: `https://discord.new/${t.code}`,
            })),
        };
    }
    if (part === 'audit') {
        req('viewAuditLog', 'View Audit Log');
        const logs = await guild.fetchAuditLogs({ limit: 60 }).catch(() => null);
        return { items: [...(logs?.entries.values() ?? [])].map((e) => auditRow(guild, e)) };
    }
    if (part === 'automod') {
        req('manageGuild', 'Manage Server');
        const rules = await guild.autoModerationRules.fetch().catch(() => null);
        return { items: [...(rules?.values() ?? [])].map((r) => automodRow(r)) };
    }
    if (part)
        throw new SettingsError('There is no such part of the settings.', 404);

    // The overview: everything that comes with the server itself, plus what needs one quick request each.
    const raw = await client.rest.get(Routes.guild(guild.id)).catch(() => null);
    const incidents = raw?.incidents_data ?? null;
    const vanity = guild.vanityURLCode && bounty.manageGuild ? await guild.fetchVanityData().catch(() => null) : null;
    const stickers = await guild.stickers.fetch().catch(() => guild.stickers.cache);
    const emojis = await guild.emojis.fetch().catch(() => guild.emojis.cache);
    const tier = guild.premiumTier ?? 0;
    const flags = guild.systemChannelFlags;
    // Discord's own count per role when it answers; otherwise counted from the members bounty has cached.
    const counted = await client.rest.get(`/guilds/${guild.id}/roles/member-counts`).catch(() => null);
    const roleCount = new Map(counted && typeof counted === 'object' ? Object.entries(counted).map(([k, v]) => [k, Number(v) || 0]) : []);
    if (!counted)
        for (const m of guild.members.cache.values())
            for (const id of m.roles.cache.keys())
                roleCount.set(id, (roleCount.get(id) ?? 0) + 1);
    return {
        can, bounty, owner: who.owner,
        server: {
            id: guild.id, name: guild.name, icon: guild.iconURL({ size: 256 }), banner: guild.bannerURL({ size: 1024 }),
            description: guild.description ?? null, community: guild.features.includes('COMMUNITY'), features: guild.features,
            tier, boosts: guild.premiumSubscriptionCount ?? 0, members: guild.memberCount,
            afkChannel: guild.afkChannelId, afkTimeout: guild.afkTimeout,
            systemChannel: guild.systemChannelId,
            system: {
                joins: !flags.has(GuildSystemChannelFlags.SuppressJoinNotifications),
                joinReplies: !flags.has(GuildSystemChannelFlags.SuppressJoinNotificationReplies),
                boosts: !flags.has(GuildSystemChannelFlags.SuppressPremiumSubscriptions),
                tips: !flags.has(GuildSystemChannelFlags.SuppressGuildReminderNotifications),
            },
            notifications: guild.defaultMessageNotifications === GuildDefaultMessageNotifications.OnlyMentions ? 'mentions' : 'all',
            verification: LEVELS[guild.verificationLevel] ?? 'none',
            filter: FILTERS[guild.explicitContentFilter] ?? 'off',
            mfa: guild.mfaLevel === 1,
            rulesChannel: guild.rulesChannelId ?? null,
            vanity: guild.vanityURLCode ? { code: guild.vanityURLCode, uses: vanity?.uses ?? null } : null,
            tag: serverTag(guild),
            paused: {
                invites: incidents?.invites_disabled_until && new Date(incidents.invites_disabled_until) > new Date() ? incidents.invites_disabled_until : null,
                dms: incidents?.dms_disabled_until && new Date(incidents.dms_disabled_until) > new Date() ? incidents.dms_disabled_until : null,
            },
        },
        channels: [...guild.channels.cache.values()].filter((c) => TYPE[c.type]).map((c) => ({
            id: c.id, name: c.name, type: TYPE[c.type], parent: c.parentId ?? null, position: c.rawPosition ?? c.position ?? 0,
            topic: c.topic ?? null, nsfw: Boolean(c.nsfw), slowmode: c.rateLimitPerUser ?? 0, userLimit: c.userLimit ?? 0,
            private: Boolean(c.permissionOverwrites?.cache.get(guild.id)?.deny?.has(P.ViewChannel)),
        })).sort((a, b) => a.position - b.position),
        roles: [...guild.roles.cache.values()].sort((a, b) => b.position - a.position).map((r) => ({
            id: r.id, name: r.name, color: r.hexColor === '#000000' ? null : r.hexColor, position: r.position, hoist: r.hoist, mentionable: r.mentionable,
            managed: r.managed, everyone: r.id === guild.id, icon: r.iconURL?.({ size: 64 }) ?? null, emoji: r.unicodeEmoji ?? null,
            members: r.id === guild.id ? guild.memberCount : (roleCount.get(r.id) ?? 0),
            permissions: r.permissions.toArray(),
            editable: !r.managed && r.id !== guild.id && me.roles.highest.comparePositionTo(r) > 0 && (who.owner || who.member.roles.highest.comparePositionTo(r) > 0),
        })),
        emojis: [...emojis.values()].map((e) => ({ id: e.id, name: e.name, animated: Boolean(e.animated), url: e.imageURL({ size: 128 }), by: user(e.author), available: e.available !== false })),
        stickers: [...stickers.values()].map((s) => ({ id: s.id, name: s.name, description: s.description ?? '', tags: s.tags ?? '', url: s.url, format: s.format, by: user(s.user), available: s.available !== false })),
        limits: { emoji: LIMITS.emoji[tier] ?? 50, stickers: LIMITS.stickers[tier] ?? 5 },
        permissionNames: Object.keys(P),
    };
}

const AUDIT_WORDS = {
    GuildUpdate: 'changed the server', ChannelCreate: 'created a channel', ChannelUpdate: 'changed a channel', ChannelDelete: 'deleted a channel',
    ChannelOverwriteCreate: 'added channel permissions', ChannelOverwriteUpdate: 'changed channel permissions', ChannelOverwriteDelete: 'removed channel permissions',
    MemberKick: 'kicked', MemberPrune: 'pruned members', MemberBanAdd: 'banned', MemberBanRemove: 'unbanned', MemberUpdate: 'updated a member',
    MemberRoleUpdate: 'changed roles for', MemberMove: 'moved a member in voice', MemberDisconnect: 'disconnected a member from voice', BotAdd: 'added a bot',
    RoleCreate: 'created a role', RoleUpdate: 'changed a role', RoleDelete: 'deleted a role', InviteCreate: 'made an invite', InviteUpdate: 'changed an invite', InviteDelete: 'deleted an invite',
    WebhookCreate: 'made a webhook', WebhookUpdate: 'changed a webhook', WebhookDelete: 'deleted a webhook', EmojiCreate: 'added an emoji', EmojiUpdate: 'changed an emoji', EmojiDelete: 'deleted an emoji',
    MessageDelete: 'deleted a message', MessageBulkDelete: 'deleted messages', MessagePin: 'pinned a message', MessageUnpin: 'unpinned a message',
    IntegrationCreate: 'added an integration', IntegrationUpdate: 'changed an integration', IntegrationDelete: 'removed an integration',
    StickerCreate: 'added a sticker', StickerUpdate: 'changed a sticker', StickerDelete: 'deleted a sticker',
    GuildScheduledEventCreate: 'created an event', GuildScheduledEventUpdate: 'changed an event', GuildScheduledEventDelete: 'deleted an event',
    ThreadCreate: 'created a thread', ThreadUpdate: 'changed a thread', ThreadDelete: 'deleted a thread',
    AutoModerationRuleCreate: 'made an AutoMod rule', AutoModerationRuleUpdate: 'changed an AutoMod rule', AutoModerationRuleDelete: 'deleted an AutoMod rule',
    AutoModerationBlockMessage: 'AutoMod blocked a message from', AutoModerationFlagToChannel: 'AutoMod flagged a message from', AutoModerationUserCommunicationDisabled: 'AutoMod timed out',
};
function auditRow(guild, e) {
    const key = AuditLogEvent[e.action] ?? String(e.action);
    const target = e.target;
    const targetName = !target ? null
        : target.username ? (target.globalName ?? target.username)
            : target.name ? (e.targetType === 'Channel' ? `#${target.name}` : target.name)
                : target.code ? target.code : null;
    return {
        id: e.id, at: iso(e.createdAt), action: key, words: AUDIT_WORDS[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(),
        by: user(e.executor), target: targetName, reason: e.reason ?? null,
        changes: (e.changes ?? []).slice(0, 6).map((c) => ({ key: c.key, old: summary(c.old), new: summary(c.new) })),
    };
}
const summary = (v) => (v === undefined || v === null ? null : Array.isArray(v) ? v.map((x) => x?.name ?? x?.id ?? String(x)).join(', ').slice(0, 120) : typeof v === 'object' ? (v.name ?? v.id ?? JSON.stringify(v)).toString().slice(0, 120) : String(v).slice(0, 120));
const TRIGGERS = { 1: 'keyword', 3: 'spam', 4: 'preset', 5: 'mentions', 6: 'profile' };
function automodRow(r) {
    const m = r.triggerMetadata ?? {};
    return {
        id: r.id, name: r.name, enabled: r.enabled, trigger: TRIGGERS[r.triggerType] ?? String(r.triggerType),
        keywords: m.keywordFilter ?? [], allow: m.allowList ?? [], regex: m.regexPatterns ?? [], presets: m.presets ?? [], mentionLimit: m.mentionTotalLimit ?? null,
        actions: (r.actions ?? []).map((a) => ({ type: a.type, channel: a.metadata?.channelId ?? null, seconds: a.metadata?.durationSeconds ?? null, message: a.metadata?.customMessage ?? null })),
        exemptRoles: [...(r.exemptRoles?.keys?.() ?? [])], exemptChannels: [...(r.exemptChannels?.keys?.() ?? [])],
    };
}

/* ----------------------------------------------------------------------------------------------- changing */

/** A picture sent as a data: address, checked by its first bytes and its size. */
export function imageFrom(dataUri, max, kinds = ['png', 'jpeg', 'gif', 'webp']) {
    const m = /^data:image\/(png|jpeg|jpg|gif|webp|apng);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUri ?? ''));
    if (!m)
        throw new SettingsError('Pick a picture file.');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > max)
        throw new SettingsError(`That picture is over ${Math.round(max / 1024)} KB.`);
    const kind = buf[0] === 0x89 && buf[1] === 0x50 ? 'png' : buf[0] === 0xff && buf[1] === 0xd8 ? 'jpeg' : buf.subarray(0, 3).toString() === 'GIF' ? 'gif' : buf.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
    if (!kind || !kinds.includes(kind))
        throw new SettingsError(`That file isn't a ${kinds.join(', ').toUpperCase()} picture.`);
    return buf;
}
const keepName = (raw) => String(raw ?? '').replace(/[^\w]/g, '_').slice(0, 32);
const bool = (v) => v === true || v === 'true';

/**
 * Each change: the permission it needs (both sides), whether it removes something, and what it does. Those already
 * in serveractions.js (channels, roles, unban, invites, webhooks) go through it, so the assistant and these pages
 * can never disagree about who may do what.
 */
const VIA_ACTIONS = ['channel.create', 'channel.edit', 'channel.delete', 'role.create', 'role.edit', 'role.delete', 'member.unban', 'invite.create', 'webhook.create'];
const OPS = {
    overview: {
        perm: [P.ManageGuild],
        async run({ guild, who }, b) {
            const edit = {};
            if (b.name !== undefined) {
                const name = clip(b.name, 100);
                if (name.length < 2)
                    throw new SettingsError('The server name needs at least 2 characters.');
                edit.name = name;
            }
            if (b.afkChannel !== undefined) {
                const c = b.afkChannel ? guild.channels.cache.get(String(b.afkChannel)) : null;
                if (b.afkChannel && c?.type !== ChannelType.GuildVoice)
                    throw new SettingsError('Pick a voice channel for inactive members.');
                edit.afkChannel = c?.id ?? null;
            }
            if (b.afkTimeout !== undefined) {
                if (![60, 300, 900, 1800, 3600].includes(Number(b.afkTimeout)))
                    throw new SettingsError('Inactive timeout is 1, 5, 15, 30 or 60 minutes.');
                edit.afkTimeout = Number(b.afkTimeout);
            }
            if (b.systemChannel !== undefined) {
                const c = b.systemChannel ? guild.channels.cache.get(String(b.systemChannel)) : null;
                if (b.systemChannel && c?.type !== ChannelType.GuildText)
                    throw new SettingsError('Pick a text channel for system messages.');
                edit.systemChannel = c?.id ?? null;
            }
            if (b.system && typeof b.system === 'object') {
                const F = GuildSystemChannelFlags;
                let flags = guild.systemChannelFlags.bitfield;
                const set = (on, bit) => { flags = on ? flags & ~bit : flags | bit; };
                if (b.system.joins !== undefined) set(bool(b.system.joins), F.SuppressJoinNotifications);
                if (b.system.joinReplies !== undefined) set(bool(b.system.joinReplies), F.SuppressJoinNotificationReplies);
                if (b.system.boosts !== undefined) set(bool(b.system.boosts), F.SuppressPremiumSubscriptions);
                if (b.system.tips !== undefined) set(bool(b.system.tips), F.SuppressGuildReminderNotifications);
                edit.systemChannelFlags = flags;
            }
            if (b.notifications !== undefined)
                edit.defaultMessageNotifications = b.notifications === 'mentions' ? GuildDefaultMessageNotifications.OnlyMentions : GuildDefaultMessageNotifications.AllMessages;
            if (b.verification !== undefined) {
                const level = LEVELS.indexOf(String(b.verification));
                if (level < 0)
                    throw new SettingsError('Verification level is none, low, medium, high or highest.');
                if (level === 0 && guild.features.includes('COMMUNITY'))
                    throw new SettingsError('Community servers need at least the low verification level.');
                edit.verificationLevel = level;
            }
            if (b.filter !== undefined) {
                const level = FILTERS.indexOf(String(b.filter));
                if (level < 0)
                    throw new SettingsError('The media filter is off, no_roles or everyone.');
                if (level !== GuildExplicitContentFilter.AllMembers && guild.features.includes('COMMUNITY'))
                    throw new SettingsError('Community servers have to scan media from everyone.');
                edit.explicitContentFilter = level;
            }
            if (b.description !== undefined) {
                if (!guild.features.includes('COMMUNITY'))
                    throw new SettingsError('Only Community servers have a description.');
                edit.description = clip(b.description, 120) || null;
            }
            if (!Object.keys(edit).length)
                throw new SettingsError('Nothing to change.');
            await guild.edit({ ...edit, reason: reason(who) });
            return { message: 'Saved.' };
        },
    },
    icon: {
        perm: [P.ManageGuild], upload: true,
        async run({ guild, who }, b) {
            const image = b.image === null ? null : imageFrom(b.image, 1_000_000);
            await guild.setIcon(image, reason(who));
            return { message: image ? 'New server picture set.' : 'Server picture removed.' };
        },
    },
    'emoji.upload': {
        perm: [P.ManageGuildExpressions], upload: true,
        async run({ guild, who }, b) {
            const name = keepName(b.name);
            if (name.length < 2)
                throw new SettingsError('Emoji names need at least 2 letters, numbers or underscores.');
            const emoji = await guild.emojis.create({ attachment: imageFrom(b.image, 256 * 1024), name, reason: reason(who) });
            return { message: `Added :${emoji.name}:`, id: emoji.id };
        },
    },
    'emoji.rename': {
        perm: [P.ManageGuildExpressions],
        async run({ guild, who }, b) {
            const emoji = guild.emojis.cache.get(String(b.id));
            if (!emoji)
                throw new SettingsError('That emoji is gone.', 404);
            const name = keepName(b.name);
            if (name.length < 2)
                throw new SettingsError('Emoji names need at least 2 letters, numbers or underscores.');
            await emoji.edit({ name, reason: reason(who) });
            return { message: `Renamed to :${name}:` };
        },
    },
    'emoji.delete': {
        perm: [P.ManageGuildExpressions], destructive: true,
        async run({ guild, who }, b) {
            const emoji = guild.emojis.cache.get(String(b.id));
            if (!emoji)
                throw new SettingsError('That emoji is already gone.', 404);
            await emoji.delete(reason(who));
            return { message: `Deleted :${emoji.name}:` };
        },
    },
    'sticker.upload': {
        perm: [P.ManageGuildExpressions], upload: true,
        async run({ guild, who }, b) {
            const name = clip(b.name, 30);
            if (name.length < 2)
                throw new SettingsError('Sticker names need 2 to 30 characters.');
            const tags = clip(b.tags, 200) || '⭐';
            const file = imageFrom(b.image, 512 * 1024, ['png', 'gif']);
            const sticker = await guild.stickers.create({ file, name, tags, description: clip(b.description, 100) || null, reason: reason(who) });
            return { message: `Added the sticker ${sticker.name}.`, id: sticker.id };
        },
    },
    'sticker.edit': {
        perm: [P.ManageGuildExpressions],
        async run({ guild, who }, b) {
            const sticker = guild.stickers.cache.get(String(b.id)) ?? await guild.stickers.fetch(String(b.id)).catch(() => null);
            if (!sticker)
                throw new SettingsError('That sticker is gone.', 404);
            await sticker.edit({ ...(b.name ? { name: clip(b.name, 30) } : {}), ...(b.tags ? { tags: clip(b.tags, 200) } : {}), ...(b.description !== undefined ? { description: clip(b.description, 100) } : {}), reason: reason(who) });
            return { message: 'Saved.' };
        },
    },
    'sticker.delete': {
        perm: [P.ManageGuildExpressions], destructive: true,
        async run({ guild, who }, b) {
            const sticker = guild.stickers.cache.get(String(b.id)) ?? await guild.stickers.fetch(String(b.id)).catch(() => null);
            if (!sticker)
                throw new SettingsError('That sticker is already gone.', 404);
            await sticker.delete(reason(who));
            return { message: `Deleted the sticker ${sticker.name}.` };
        },
    },
    'invite.delete': {
        perm: [P.ManageGuild], destructive: true,
        async run({ guild, who }, b) {
            const code = String(b.code ?? '').replace(/[^\w-]/g, '');
            const invite = (await guild.invites.fetch().catch(() => null))?.get(code);
            if (!invite)
                throw new SettingsError('That invite is already gone.', 404);
            await invite.delete(reason(who));
            return { message: `Deleted the invite ${code}.` };
        },
    },
    /** Discord's "Pause Invites" / "Pause DMs": for up to 24 hours, as in its own security actions. */
    pause: {
        perm: [P.ManageGuild],
        async run({ guild, who }, b) {
            const raw = await guild.client.rest.get(Routes.guild(guild.id)).catch(() => null);
            const now = raw?.incidents_data ?? {};
            const until = (on) => (on ? new Date(Date.now() + 24 * 3600 * 1000).toISOString() : null);
            const body = {
                invites_disabled_until: b.invites !== undefined ? until(bool(b.invites)) : (now.invites_disabled_until ?? null),
                dms_disabled_until: b.dms !== undefined ? until(bool(b.dms)) : (now.dms_disabled_until ?? null),
            };
            await guild.client.rest.put(`/guilds/${guild.id}/incident-actions`, { body, reason: reason(who) });
            return { message: b.invites !== undefined ? (bool(b.invites) ? 'Invites are paused for 24 hours.' : 'Invites are on again.') : (bool(b.dms) ? 'DMs between members are paused for 24 hours.' : 'DMs are on again.') };
        },
    },
    'webhook.delete': {
        perm: [P.ManageWebhooks], destructive: true,
        async run({ guild, who }, b) {
            const hook = (await guild.fetchWebhooks().catch(() => null))?.get(String(b.id));
            if (!hook)
                throw new SettingsError('That webhook is already gone.', 404);
            await hook.delete(reason(who));
            antinuke(guild, who, 'webhook_delete');
            return { message: `Deleted ${hook.name}.` };
        },
    },
    'template.create': {
        perm: [P.ManageGuild],
        async run({ guild }, b) {
            const name = clip(b.name, 100);
            if (!name)
                throw new SettingsError('Give the template a title.');
            const t = await guild.createTemplate(name, clip(b.description, 120) || undefined);
            return { message: 'Template made.', link: `https://discord.new/${t.code}` };
        },
    },
    'template.sync': {
        perm: [P.ManageGuild],
        async run({ guild }, b) {
            const t = (await guild.fetchTemplates().catch(() => null))?.get(String(b.code));
            if (!t)
                throw new SettingsError('That template is gone.', 404);
            await t.sync();
            return { message: 'The template now matches the server.' };
        },
    },
    'template.delete': {
        perm: [P.ManageGuild], destructive: true,
        async run({ guild }, b) {
            const t = (await guild.fetchTemplates().catch(() => null))?.get(String(b.code));
            if (!t)
                throw new SettingsError('That template is already gone.', 404);
            await t.delete();
            return { message: 'Template deleted.' };
        },
    },
    'automod.edit': {
        perm: [P.ManageGuild],
        async run({ guild, who }, b) {
            const rule = await guild.autoModerationRules.fetch(String(b.id)).catch(() => null);
            if (!rule)
                throw new SettingsError('That AutoMod rule is gone.', 404);
            const edit = {};
            if (b.enabled !== undefined)
                edit.enabled = bool(b.enabled);
            if (b.name !== undefined)
                edit.name = clip(b.name, 100) || rule.name;
            const words = (v, max) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[\n,]/)).map((w) => clip(w, 60)).filter(Boolean))].slice(0, max);
            if (rule.triggerType === 1 && (b.keywords !== undefined || b.allow !== undefined)) {
                edit.triggerMetadata = {
                    keywordFilter: b.keywords !== undefined ? words(b.keywords, 1000) : rule.triggerMetadata.keywordFilter,
                    regexPatterns: rule.triggerMetadata.regexPatterns,
                    allowList: b.allow !== undefined ? words(b.allow, 100) : rule.triggerMetadata.allowList,
                };
            }
            if (!Object.keys(edit).length)
                throw new SettingsError('Nothing to change.');
            await rule.edit({ ...edit, reason: reason(who) });
            return { message: 'Saved.' };
        },
    },
    'automod.delete': {
        perm: [P.ManageGuild], destructive: true,
        async run({ guild, who }, b) {
            const rule = await guild.autoModerationRules.fetch(String(b.id)).catch(() => null);
            if (!rule)
                throw new SettingsError('That AutoMod rule is already gone.', 404);
            await rule.delete(reason(who));
            return { message: `Deleted ${rule.name}.` };
        },
    },
};

/** Which changes may arrive through the bigger upload route (pictures). */
export const UPLOAD_OPS = Object.entries(OPS).filter(([, o]) => o.upload).map(([k]) => k);

export async function changeServer(client, guild, { actorId, op, body }) {
    const b = body && typeof body === 'object' ? body : {};
    if (VIA_ACTIONS.includes(op)) {
        try {
            const prepared = await prepare(guild, actorId, { do: op, args: b.args ?? {} }, { via: 'settings' });
            if (prepared.confirm && !bool(b.confirm))
                throw new SettingsError('Confirm this first.', 409);
            const done = await perform(guild, prepared);
            return { message: done?.label ?? 'Done.', link: done?.link ?? null };
        }
        catch (err) {
            if (err instanceof ActionError)
                throw new SettingsError(err.message, err.status ?? 400);
            throw err;
        }
    }
    const spec = OPS[op];
    if (!spec)
        throw new SettingsError('That is not a change these settings can make.', 404);
    const who = { ...(await viewerOf(guild, actorId)), via: 'settings' };
    try {
        need(guild, who, spec.perm);
    }
    catch (err) {
        throw new SettingsError(err.message, err.status ?? 403);
    }
    if (spec.destructive && !bool(b.confirm))
        throw new SettingsError('Confirm this first.', 409);
    try {
        const out = await spec.run({ guild, who }, b);
        logger.info({ guild: guild.id, by: actorId, op }, 'server settings changed from the dashboard');
        return out;
    }
    catch (err) {
        if (err instanceof SettingsError)
            throw err;
        const code = Number(err?.code);
        if (code === 50013)
            throw new SettingsError('Discord said rival is missing a permission for that.', 403);
        if (code === 30008 || code === 30039)
            throw new SettingsError('The server has no free slots left for that.');
        if (code === 50035 || code === 50045 || code === 50046 || code === 50138)
            throw new SettingsError(`Discord didn't accept that: ${clip(err?.message, 160)}`);
        logger.warn({ err: err?.message, op, guild: guild.id }, 'server settings change failed');
        throw new SettingsError('Discord didn\'t do that just now. Try again in a moment.', 502);
    }
}
