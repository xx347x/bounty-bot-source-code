/**
 * The dashboard's member list: the server's own members down the right-hand side, laid out the
 * way Discord lays them out, and moderation from a member's card.
 *
 *   GET    /api/guilds/:id/memberlist                  the list. ?q= searches everyone (offline too),
 *                                                      ?limit= how many to send (300 by default, 2000 at most).
 *   GET    /api/guilds/:id/memberlist/:user            one member's card: badges (the same ones bounty's
 *                                                      profile card shows), banner, activities with their
 *                                                      pictures and times, roles (and which you may take
 *                                                      away), the roles you may give, dates, and mutual
 *                                                      servers: ?mutuals= is the viewer's servers, added by
 *                                                      the website from their login, never by the browser.
 *   POST   /api/guilds/:id/memberlist/:user/ban        { reason, deleteMessageSeconds }
 *   POST   /api/guilds/:id/memberlist/:user/kick       { reason }
 *   POST   /api/guilds/:id/memberlist/:user/timeout    { seconds, reason }   Discord's own lengths only
 *   POST   /api/guilds/:id/memberlist/:user/untimeout  {}
 *   POST   /api/guilds/:id/memberlist/:user/roles      { add: [roleId], remove: [roleId] }
 *
 * The list comes from core/members.js (everyone with statuses, asked of Discord's gateway and kept
 * for 40 seconds). Groups are Discord's: online members under their highest hoisted role, then
 * "Online", then "Offline". Like Discord, offline members are listed only in servers of 1,000 or
 * fewer; in bigger ones they are a count, and the search finds them. A name takes its highest
 * coloured role's colour (two or three colours for gradient and holographic roles) and the icon of
 * its highest role with one.
 *
 * Opening the dashboard takes Manage Server (server.js). Each action then takes what the matching
 * command takes, checked here every time (the page only greys out what would be refused):
 *   ban, kick, timeout   the permission (Ban Members, Kick Members, Moderate Members) or owning the
 *                        server; a top role above the target's unless you own the server; bounty
 *                        with the permission and its top role above the target's. Never the owner,
 *                        yourself or bounty. Discord will not time out someone with Administrator.
 *                        Like the commands they DM the person first, put "Dashboard · <who>: <reason>"
 *                        in the audit log and open a case. Bans and kicks also count towards
 *                        antinuke for the person who pressed them (bounty does the banning, so
 *                        antinuke would not see them otherwise).
 *   roles                Manage Roles (or owning the server), like ,role: each role must be below
 *                        your top role (unless you own the server) and bounty's, and not managed by
 *                        an integration (bot roles, the booster role) or @everyone.
 * Per person per server a minute: 5 bans, 5 kicks, 10 timeouts, 30 role changes.
 */
import { PermissionFlagsBits } from 'discord.js';
import { consume } from '../../core/cache.js';
import { logger } from '../../core/logger.js';
import { and, eq } from 'drizzle-orm';
import { badgesOf } from '../../core/badges.js';
import { buildEmbed, humanDuration } from '../../core/branding.js';
import { forgetMember, MemberListError, patchMember, serverMembers } from '../../core/members.js';
import { db, schema } from '../../db/index.js';
import { notify, openCase } from '../moderation/commands/moderation.js';
import { guardBlocks } from '../moderation/roleguard.js';

export class ListError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const SNOWFLAKE = /^\d{17,20}$/;
/** Discord shows offline members only in servers this size or smaller. */
export const OFFLINE_SHOWN_UP_TO = 1000;
const DEFAULT_LIMIT = 300;
const MAX_LIMIT = 2000;
/** The choices Discord itself offers for "delete message history". */
export const DELETE_CHOICES = [0, 3600, 21600, 43200, 86400, 259200, 604800];
/** The timeout lengths Discord itself offers: 60 seconds, 5 and 10 minutes, an hour, a day, a week. */
export const TIMEOUT_CHOICES = [60, 300, 600, 3600, 86400, 604800];
const PERMS = {
    ban: { bit: PermissionFlagsBits.BanMembers, name: 'Ban Members' },
    kick: { bit: PermissionFlagsBits.KickMembers, name: 'Kick Members' },
    timeout: { bit: PermissionFlagsBits.ModerateMembers, name: 'Timeout Members' },
    roles: { bit: PermissionFlagsBits.ManageRoles, name: 'Manage Roles' },
};
const STATUS_ORDER = { online: 0, idle: 1, dnd: 2, offline: 3 };

const hex = (n) => (Number.isInteger(n) && n > 0 ? `#${n.toString(16).padStart(6, '0')}` : null);
const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id);

/** The server's roles as the list needs them, by ID. */
function roleTable(guild) {
    const table = new Map();
    for (const r of guild.roles.cache.values()) {
        if (r.id === guild.id)
            continue;
        const colors = r.colors ?? {};
        const primary = colors.primaryColor ?? r.color;
        table.set(r.id, {
            id: r.id, name: String(r.name ?? '').slice(0, 100), position: r.position ?? 0, hoist: Boolean(r.hoist), managed: Boolean(r.managed),
            admin: Boolean(r.permissions?.has?.(PermissionFlagsBits.Administrator)),
            color: hex(primary), color2: hex(colors.secondaryColor), color3: hex(colors.tertiaryColor),
            icon: r.icon ? (r.iconURL?.({ size: 32, extension: 'png' }) ?? `https://cdn.discordapp.com/role-icons/${r.id}/${r.icon}.png?size=32`) : null,
            emoji: r.unicodeEmoji ?? null,
        });
    }
    return table;
}
const roleOut = (r) => ({ id: r.id, name: r.name, color: r.color, color2: r.color2, color3: r.color3, icon: r.icon, emoji: r.emoji });

function avatarOf(guildId, m) {
    if (m.guildAvatar)
        return { url: `https://cdn.discordapp.com/guilds/${guildId}/users/${m.id}/avatars/${m.guildAvatar}.png?size=64`, animated: m.guildAvatar.startsWith('a_') };
    if (m.avatar)
        return { url: `https://cdn.discordapp.com/avatars/${m.id}/${m.avatar}.png?size=64`, animated: m.avatar.startsWith('a_') };
    let index = 0;
    try {
        index = Number((BigInt(m.id) >> 22n) % 6n);
    }
    catch { /* not a snowflake */ }
    return { url: `https://cdn.discordapp.com/embed/avatars/${index}.png`, animated: false };
}
/** The line under a name: the custom status, else what they are doing. */
function activityLine(activities) {
    const custom = activities.find((a) => a.type === 4 && (a.state || a.emoji));
    if (custom) {
        const e = custom.emoji;
        return {
            text: custom.state ?? '',
            emoji: e ? (e.id ? { url: `https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? 'gif' : 'png'}?size=32`, name: e.name } : e.name ? { url: null, name: e.name } : null) : null,
        };
    }
    const a = activities.find((x) => x.type !== 4 && x.name);
    if (!a)
        return null;
    const verb = { 0: 'Playing', 1: 'Streaming', 2: 'Listening to', 3: 'Watching', 5: 'Competing in' }[a.type] ?? 'Playing';
    return { text: `${verb} ${a.type === 1 && a.details ? a.details : a.name}`, emoji: null };
}
/** One member as the list shows them. */
function view(guild, m, roles) {
    const own = m.roles.map((id) => roles.get(id)).filter(Boolean).sort((a, b) => b.position - a.position);
    const colored = own.find((r) => r.color);
    const iconRole = own.find((r) => r.icon || r.emoji);
    const avatar = avatarOf(guild.id, m);
    return {
        id: m.id, name: String(m.nick ?? m.globalName ?? m.username).slice(0, 64), username: m.username,
        avatar: avatar.url, animated: avatar.animated, bot: m.bot, owner: m.id === guild.ownerId,
        status: m.status, mobile: m.mobile, activity: activityLine(m.activities),
        color: colored?.color ?? null, color2: colored?.color2 ?? null, color3: colored?.color3 ?? null,
        roleIcon: iconRole ? { url: iconRole.icon, emoji: iconRole.emoji, name: iconRole.name } : null,
        top: own[0]?.position ?? 0, hoist: own.find((r) => r.hoist)?.id ?? null,
        timedOut: Boolean(m.timeoutUntil && Date.parse(m.timeoutUntil) > Date.now()),
        _roles: own,
    };
}
const strip = ({ _roles, hoist, ...rest }) => rest;

/** What a member may do here, from their permissions: the page greys out what bounty would refuse. */
function abilities(member, owner) {
    const has = (bit) => owner || Boolean(member?.permissions?.has?.(bit));
    return { canBan: has(PERMS.ban.bit), canKick: has(PERMS.kick.bit), canTimeout: has(PERMS.timeout.bit), canRoles: has(PERMS.roles.bit) };
}
/** Who is looking, and what they and bounty may do. */
async function viewerOf(guild, viewerId, dev) {
    const me = guild.members.me;
    const bot = { id: me?.id ?? null, ...abilities(me, false), top: me?.roles?.highest?.position ?? 0 };
    if (dev)
        return { viewer: { id: viewerId, owner: true, ...abilities(null, true), top: Number.MAX_SAFE_INTEGER }, bot };
    const member = guild.members.cache.get(viewerId) ?? await guild.members.fetch(viewerId).catch(() => null);
    const owner = viewerId === guild.ownerId;
    return { viewer: { id: viewerId, owner, ...abilities(member, owner), top: member?.roles?.highest?.position ?? 0 }, bot };
}

async function snapshot(guild) {
    try {
        return await serverMembers(guild);
    }
    catch (err) {
        if (err instanceof MemberListError)
            throw new ListError(err.retryAfterMs ? 429 : 503, err.message);
        throw err;
    }
}

export async function memberList(client, guild, { q = '', limit, viewerId, dev = false } = {}) {
    const snap = await snapshot(guild);
    const roles = roleTable(guild);
    const all = snap.list.map((m) => view(guild, m, roles));
    const want = Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(String(limit ?? DEFAULT_LIMIT), 10) || DEFAULT_LIMIT));
    const total = Math.max(guild.memberCount ?? 0, all.length);
    const online = all.filter((m) => m.status !== 'offline').length;
    const showOffline = all.length <= OFFLINE_SHOWN_UP_TO;
    const query = String(q ?? '').trim().toLowerCase().slice(0, 64);
    let groups;
    if (query) {
        const hits = all.filter((m) => m.id === query || m.name.toLowerCase().includes(query) || m.username.toLowerCase().includes(query))
            .sort((a, b) => (STATUS_ORDER[a.status] ?? 3) - (STATUS_ORDER[b.status] ?? 3) || byName(a, b));
        groups = [{ id: 'results', name: 'Results', count: hits.length, members: hits.slice(0, 100).map(strip), hidden: Math.max(0, hits.length - 100) }];
    }
    else {
        const hoisted = [...roles.values()].filter((r) => r.hoist).sort((a, b) => b.position - a.position);
        const byRole = new Map(hoisted.map((r) => [r.id, { id: r.id, name: r.name, color: r.color, icon: r.icon, emoji: r.emoji, members: [] }]));
        const onlineGroup = { id: 'online', name: 'Online', members: [] };
        const offlineGroup = { id: 'offline', name: 'Offline', members: [] };
        for (const m of all) {
            if (m.status === 'offline')
                offlineGroup.members.push(m);
            else if (m.hoist && byRole.has(m.hoist))
                byRole.get(m.hoist).members.push(m);
            else
                onlineGroup.members.push(m);
        }
        let left = want;
        groups = [...byRole.values(), onlineGroup, offlineGroup].filter((g) => g.members.length).map((g) => {
            const count = g.members.length;
            const shown = g.id === 'offline' && !showOffline ? [] : g.members.sort(byName).slice(0, Math.max(0, left));
            left -= shown.length;
            return { ...g, count, members: shown.map(strip), hidden: count - shown.length };
        });
    }
    return {
        total, online, listed: all.length, showOffline, partial: Boolean(snap.partial), stale: Boolean(snap.stale), at: snap.at,
        limit: want, ownerId: guild.ownerId, groups, ...(await viewerOf(guild, viewerId, dev)),
    };
}

/* ------------------------------------------------------------ one member's card */

const profiles = new Map();
/**
 * What a fresh user fetch gives: banner, accent colour, and the user itself for badgesOf (public flags,
 * Nitro from the banner or an animated picture, the account age). Kept 5 minutes, so opening a card
 * again is free. A failed fetch is kept only 30 seconds, so a hiccup does not hide someone's banner.
 */
async function profileOf(client, userId) {
    const hit = profiles.get(userId);
    if (hit && Date.now() - hit.at < (hit.user ? 5 * 60_000 : 30_000))
        return hit;
    const user = await client.users.fetch(userId, { force: true }).catch(() => null);
    const entry = {
        at: Date.now(), user,
        banner: user?.banner ? (user.bannerURL?.({ size: 600, extension: 'png' }) ?? `https://cdn.discordapp.com/banners/${userId}/${user.banner}.png?size=600`) : null,
        bannerAnimated: Boolean(user?.banner?.startsWith?.('a_')),
        accent: hex(user?.accentColor),
    };
    profiles.set(userId, entry);
    if (profiles.size > 500)
        profiles.delete(profiles.keys().next().value);
    return entry;
}

/* Mutual servers: the servers the person looking manages with bounty (the website sends their list,
   from their login) that this member is in too. Each answer is kept 10 minutes. */
const memberships = new Map();
async function isMember(guild, userId) {
    const k = `${guild.id}:${userId}`;
    const hit = memberships.get(k);
    if (hit && Date.now() - hit.at < 10 * 60_000)
        return hit.in;
    let inside = Boolean(guild.members.cache.get(userId));
    if (!inside)
        inside = Boolean(await guild.members.fetch(userId).catch(() => null));
    memberships.set(k, { at: Date.now(), in: inside });
    if (memberships.size > 20_000)
        memberships.delete(memberships.keys().next().value);
    return inside;
}
export async function mutualServers(client, userId, ids) {
    const guilds = [...new Set(ids)].map((id) => client.guilds.cache.get(id)).filter(Boolean).slice(0, 40);
    const found = [];
    let next = 0;
    const worker = async () => {
        while (next < guilds.length) {
            const g = guilds[next++];
            if (await isMember(g, userId).catch(() => false))
                found.push(g);
        }
    };
    await Promise.all(Array.from({ length: Math.min(6, guilds.length) }, worker));
    return found.sort((a, b) => (b.memberCount ?? 0) - (a.memberCount ?? 0)).map((g) => ({
        id: g.id, name: String(g.name ?? '').slice(0, 100), members: g.memberCount ?? null,
        icon: g.icon ? (g.iconURL?.({ size: 64, extension: 'png' }) ?? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=64`) : null,
    }));
}
/** An activity as the card draws it: what, the picture, and the times for its clock or bar. */
const activityOut = (a) => ({ type: a.type, name: a.name, details: a.details ?? null, state: a.state ?? null, image: a.image ?? null, small: a.small ?? null, imageText: a.imageText ?? null, start: a.start ?? null, end: a.end ?? null, emoji: a.emoji ?? null });
const createdAt = (id) => {
    try {
        return new Date(Number((BigInt(id) >> 22n) + 1420070400000n)).toISOString();
    }
    catch {
        return null;
    }
};
/** A discord.js member as a record like core/members.js makes, for someone not in the kept list. */
function fromMember(m) {
    const p = m.presence;
    return {
        id: m.id, username: m.user?.username ?? '', globalName: m.user?.globalName ?? null, nick: m.nickname ?? null,
        avatar: m.user?.avatar ?? null, guildAvatar: m.avatar ?? null, bot: Boolean(m.user?.bot),
        roles: [...(m.roles?.cache?.keys?.() ?? [])].filter((id) => id !== m.guild?.id), joinedAt: m.joinedAt?.toISOString?.() ?? null,
        boostingSince: m.premiumSince?.toISOString?.() ?? null, timeoutUntil: m.communicationDisabledUntil?.toISOString?.() ?? null,
        status: p?.status ?? 'offline', mobile: false, activities: [],
    };
}
/** Whether a role can be given or taken by this viewer through bounty (the same test setRoles makes). */
const roleEditable = (r, viewer, bot) => !r.managed && r.position < bot.top && (viewer.owner || r.position < viewer.top);

export async function memberCard(client, guild, userId, { viewerId = null, dev = false, mutuals = [] } = {}) {
    if (!SNOWFLAKE.test(userId))
        throw new ListError(400, 'That is not a member.');
    let raw = null;
    try {
        raw = (await serverMembers(guild)).list.find((m) => m.id === userId) ?? null;
    }
    catch { /* Discord said wait: ask for this one person instead */ }
    if (!raw) {
        const m = await guild.members.fetch(userId).catch(() => null);
        if (!m)
            throw new ListError(404, 'They are not in this server any more.');
        raw = fromMember(m);
    }
    const roles = roleTable(guild);
    const v = view(guild, raw, roles);
    const { viewer, bot } = await viewerOf(guild, viewerId, dev);
    const mayRoles = viewer.canRoles && bot.canRoles;
    const held = new Set(v._roles.map((r) => r.id));
    const [profile, mutual] = await Promise.all([profileOf(client, userId), mutualServers(client, userId, mutuals).catch(() => [])]);
    return {
        ...strip(v),
        roles: v._roles.map((r) => ({ ...roleOut(r), editable: mayRoles && roleEditable(r, viewer, bot) })),
        assignable: mayRoles ? [...roles.values()].filter((r) => !held.has(r.id) && roleEditable(r, viewer, bot)).sort((a, b) => b.position - a.position).map(roleOut) : [],
        admin: v._roles.some((r) => r.admin),
        joinedAt: raw.joinedAt, createdAt: createdAt(userId), boostingSince: raw.boostingSince,
        timedOutUntil: raw.timeoutUntil && Date.parse(raw.timeoutUntil) > Date.now() ? raw.timeoutUntil : null,
        // The same badges bounty's own profile card shows: public flags, Nitro, this server's booster badge, account age.
        badges: profile.user ? badgesOf(profile.user, { premiumSince: raw.boostingSince ? new Date(raw.boostingSince) : null }) : [],
        activities: (raw.status === 'offline' ? [] : raw.activities ?? []).map(activityOut),
        banner: profile.banner, bannerAnimated: profile.bannerAnimated, accent: profile.accent,
        mutualServers: mutual,
    };
}

/* ------------------------------------------------------------ moderation */

const reasonOf = (body) => (typeof body?.reason === 'string' ? body.reason.replace(/\s+/g, ' ').trim().slice(0, 400) : '');
/** The person pressing the button, or null on a local dev login. */
async function actorOf(guild, actorId, dev) {
    if (dev)
        return { actor: null, owner: true, tag: 'dashboard (local dev)' };
    const actor = guild.members.cache.get(actorId) ?? await guild.members.fetch(actorId).catch(() => null);
    if (!actor)
        throw new ListError(403, 'You are not in this server.');
    return { actor, owner: actor.id === guild.ownerId, tag: actor.user?.tag ?? actor.user?.username ?? actorId };
}
/**
 * The checks every action on a member shares, the same ones ,ban / ,kick / ,timeout make: the
 * permission for both of you, and both of you above them. Returns who is acting and the target.
 */
async function preflight(client, guild, { actorId, dev, userId, kind, verb, needTarget = true }) {
    const perm = PERMS[kind];
    if (!SNOWFLAKE.test(String(userId ?? '')))
        throw new ListError(400, 'That is not a member.');
    if (userId === client.user?.id)
        throw new ListError(400, `rival cannot ${verb} itself.`);
    if (userId === guild.ownerId)
        throw new ListError(400, `Nobody can ${verb} the server owner.`);
    if (userId === actorId)
        throw new ListError(400, `You cannot ${verb} yourself.`);
    const me = guild.members.me;
    if (!me?.permissions?.has(perm.bit))
        throw new ListError(400, `rival needs the ${perm.name} permission. Turn it on for rival's role in Server Settings → Roles.`);
    const who = await actorOf(guild, actorId, dev);
    if (!who.owner && !who.actor.permissions?.has(perm.bit))
        throw new ListError(403, `You need the ${perm.name} permission in this server to ${verb} people.`);
    const target = await guild.members.fetch(userId).catch(() => null);
    if (!target && needTarget)
        throw new ListError(404, 'They are not in this server any more.');
    const name = target ? (target.displayName ?? target.user?.username ?? 'them') : 'them';
    if (target) {
        if (me.roles.highest.comparePositionTo(target.roles.highest) <= 0)
            throw new ListError(400, `rival's role is not above ${name}'s highest role. Drag rival's role higher in Server Settings → Roles.`);
        if (!who.owner && who.actor.roles.highest.comparePositionTo(target.roles.highest) <= 0)
            throw new ListError(403, `${name} has a role equal to or above yours, so you can't ${verb} them.`);
    }
    const ctx = { guild, author: { id: actorId, tag: who.tag }, embed: (opts) => buildEmbed({}, opts) };
    return { ...who, target, name, ctx };
}
async function rateLimit(kind, guild, actorId, max) {
    const rate = await consume(`bounty:dash:${kind}:${guild.id}:${actorId}`, max, 60_000);
    if (rate.limited)
        throw new ListError(429, `That is a lot at once. Wait a minute and try again.`);
}
const auditReason = (tag, reason) => `Dashboard · ${tag}: ${reason || 'no reason'}`.slice(0, 512);
async function caseFor(ctx, kind, userId, opts) {
    return openCase(ctx, kind, userId, opts).catch((err) => {
        logger.warn({ err, guild: ctx.guild.id, kind }, 'dashboard action: case not saved');
        return null;
    });
}
async function antinuke(client, guild, actorId, rule) {
    await client.antinuke?.countFor?.(guild, actorId, rule)?.catch?.((err) => logger.warn({ err, rule }, 'dashboard action: antinuke count failed'));
}

export async function banMember(client, guild, { actorId, dev = false, userId, body = {} }) {
    const reason = reasonOf(body);
    const deleteSeconds = DELETE_CHOICES.includes(Number(body.deleteMessageSeconds)) ? Number(body.deleteMessageSeconds) : 0;
    const { target, name, ctx, tag } = await preflight(client, guild, { actorId, dev, userId, kind: 'ban', verb: 'ban', needTarget: false });
    if (!target && await guild.bans.fetch({ user: userId, force: true }).catch(() => null))
        throw new ListError(409, 'They are already banned.');
    await rateLimit('ban', guild, actorId, 5);
    if (target)
        await notify(target, ctx, 'banned', reason || null).catch(() => undefined);
    try {
        await guild.bans.create(userId, { reason: auditReason(tag, reason), deleteMessageSeconds: deleteSeconds });
    }
    catch (err) {
        throw new ListError(400, `Discord did not allow that ban: ${err.message}`);
    }
    forgetMember(guild.id, userId);
    const record = await caseFor(ctx, 'ban', userId, { reason: reason || null });
    await antinuke(client, guild, actorId, 'ban');
    logger.info({ guild: guild.id, target: userId, by: actorId, deleteSeconds }, 'dashboard banned a member');
    return { ok: true, name, caseNumber: record?.caseNumber ?? null };
}

export async function kickMember(client, guild, { actorId, dev = false, userId, body = {} }) {
    const reason = reasonOf(body);
    const { target, name, ctx, tag } = await preflight(client, guild, { actorId, dev, userId, kind: 'kick', verb: 'kick' });
    await rateLimit('kick', guild, actorId, 5);
    await notify(target, ctx, 'kicked', reason || null).catch(() => undefined);
    try {
        await target.kick(auditReason(tag, reason));
    }
    catch (err) {
        throw new ListError(400, `Discord did not allow that kick: ${err.message}`);
    }
    forgetMember(guild.id, userId);
    const record = await caseFor(ctx, 'kick', userId, { reason: reason || null });
    await antinuke(client, guild, actorId, 'kick');
    logger.info({ guild: guild.id, target: userId, by: actorId }, 'dashboard kicked a member');
    return { ok: true, name, caseNumber: record?.caseNumber ?? null };
}

export async function timeoutMember(client, guild, { actorId, dev = false, userId, body = {} }) {
    const reason = reasonOf(body);
    const seconds = Number(body.seconds);
    if (!TIMEOUT_CHOICES.includes(seconds))
        throw new ListError(400, 'Pick one of the lengths Discord offers: 60 seconds, 5 or 10 minutes, an hour, a day or a week.');
    const { target, name, ctx, tag } = await preflight(client, guild, { actorId, dev, userId, kind: 'timeout', verb: 'time out' });
    if (target.permissions?.has?.(PermissionFlagsBits.Administrator))
        throw new ListError(400, `${name} has Administrator, and Discord doesn't let anyone time out an admin.`);
    await rateLimit('timeout', guild, actorId, 10);
    const ms = seconds * 1000;
    await notify(target, ctx, 'timed out', reason || null, humanDuration(ms)).catch(() => undefined);
    try {
        await target.timeout(ms, auditReason(tag, reason));
    }
    catch (err) {
        throw new ListError(400, `Discord did not allow that timeout: ${err.message}`);
    }
    const until = new Date(Date.now() + ms).toISOString();
    patchMember(guild.id, userId, { timeoutUntil: until });
    const record = await caseFor(ctx, 'timeout', userId, { reason: reason || null, expiresAt: new Date(Date.now() + ms) });
    logger.info({ guild: guild.id, target: userId, by: actorId, seconds }, 'dashboard timed out a member');
    return { ok: true, name, until, caseNumber: record?.caseNumber ?? null };
}

export async function untimeoutMember(client, guild, { actorId, dev = false, userId }) {
    const { target, name, ctx, tag } = await preflight(client, guild, { actorId, dev, userId, kind: 'timeout', verb: 'time out' });
    const until = target.communicationDisabledUntilTimestamp ?? (target.communicationDisabledUntil ? +target.communicationDisabledUntil : 0);
    if (!(until > Date.now()))
        throw new ListError(409, `${name} is not timed out.`);
    await rateLimit('timeout', guild, actorId, 10);
    try {
        await target.timeout(null, `Dashboard · ${tag}: lifted`.slice(0, 512));
    }
    catch (err) {
        throw new ListError(400, `Discord did not allow that: ${err.message}`);
    }
    patchMember(guild.id, userId, { timeoutUntil: null });
    await db.update(schema.modCases).set({ active: false })
        .where(and(eq(schema.modCases.guildId, guild.id), eq(schema.modCases.targetId, userId), eq(schema.modCases.kind, 'timeout'))).catch(() => undefined);
    await caseFor(ctx, 'untimeout', userId, {});
    logger.info({ guild: guild.id, target: userId, by: actorId }, 'dashboard lifted a timeout');
    return { ok: true, name };
}

export async function setRoles(client, guild, { actorId, dev = false, userId, body = {} }) {
    if (!SNOWFLAKE.test(String(userId ?? '')))
        throw new ListError(400, 'That is not a member.');
    const ids = (v) => [...new Set((Array.isArray(v) ? v : []).map(String))].slice(0, 10);
    const add = ids(body.add);
    const remove = ids(body.remove).filter((id) => !add.includes(id));
    if (!add.length && !remove.length)
        throw new ListError(400, 'Pick a role to give or take away.');
    const me = guild.members.me;
    if (!me?.permissions?.has(PERMS.roles.bit))
        throw new ListError(400, 'rival needs the Manage Roles permission. Turn it on for rival\'s role in Server Settings → Roles.');
    const who = await actorOf(guild, actorId, dev);
    if (!who.owner && !who.actor.permissions?.has(PERMS.roles.bit))
        throw new ListError(403, 'You need the Manage Roles permission in this server to change roles.');
    const target = await guild.members.fetch(userId).catch(() => null);
    if (!target)
        throw new ListError(404, 'They are not in this server any more.');
    for (const id of [...add, ...remove]) {
        const role = guild.roles.cache.get(id);
        if (!role || id === guild.id)
            throw new ListError(400, 'That role is not in this server.');
        if (role.managed)
            throw new ListError(400, `${role.name} belongs to an integration (a bot or boosting), so Discord won't let anyone give or take it.`);
        if (me.roles.highest.comparePositionTo(role) <= 0)
            throw new ListError(400, `${role.name} is above rival's highest role. Drag rival's role higher in Server Settings → Roles.`);
        if (!who.owner && who.actor.roles.highest.comparePositionTo(role) <= 0)
            throw new ListError(403, `${role.name} is equal to or above your highest role.`);
    }
    // Role guard: a protected or quarantined role is refused here, the same as with ,role.
    if (!who.owner) {
        const blocked = await guardBlocks(guild, actorId, add.filter((id) => !target.roles.cache.has(id))).catch(() => []);
        if (blocked.length) {
            const name = (id) => guild.roles.cache.get(id)?.name ?? 'That role';
            const b = blocked[0];
            throw new ListError(403, b.why === 'quarantined'
                ? `${name(b.id)} is quarantined, so nobody can be given it.`
                : `${name(b.id)} is a protected role, and you're not allowed to hand it out. The server owner decides who can.`);
        }
    }
    await rateLimit('roles', guild, actorId, 30);
    const has = (id) => target.roles.cache.has(id);
    const added = add.filter((id) => !has(id));
    const removed = remove.filter((id) => has(id));
    const reason = `Dashboard · ${who.tag}`.slice(0, 512);
    try {
        if (added.length)
            await target.roles.add(added, reason);
        if (removed.length)
            await target.roles.remove(removed, reason);
    }
    catch (err) {
        throw new ListError(400, `Discord did not allow that: ${err.message}`);
    }
    patchMember(guild.id, userId, (r) => ({ roles: [...new Set([...r.roles, ...added])].filter((id) => !removed.includes(id)) }));
    logger.info({ guild: guild.id, target: userId, by: actorId, added, removed }, 'dashboard changed roles');
    return { ok: true, name: target.displayName ?? target.user?.username ?? 'them', added, removed };
}
