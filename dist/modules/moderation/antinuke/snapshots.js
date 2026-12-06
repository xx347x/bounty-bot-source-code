/**
 * Copies of each server's layout, for putting it back after a nuke.
 *
 * Taken when bounty joins a server, at start for any server without a recent one, and every six hours
 * after (only stored again when something changed; otherwise the latest copy is just refreshed). Three
 * are kept per server. A copy that has lost more than half the channels or roles of the one before is
 * stored but does not push the older ones out, so a nuke bounty missed can't wipe out the good copies.
 * No copies are taken while the shield is dealing with a nuke there.
 *
 * What is kept: roles (name, colour, permissions, position, icon, who has them in servers of up to 5,000
 * members), channels and categories (name, type, place, topic, slowmode, permissions), and the server's
 * name and icon. Messages are never kept: Discord does not let anyone put deleted messages back.
 *
 * restoreMissing() puts back what a copy has and the server no longer has. It never deletes anything.
 */
import { createHash } from 'node:crypto';
import { ChannelType, OverwriteType } from 'discord.js';
import { and, desc, eq, lt } from 'drizzle-orm';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';

const KEEP = 3;
const EVERY_MS = 6 * 3600_000;
const MEMBER_LIMIT = 5000;
const KEEPABLE = new Set([ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildCategory, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildStageVoice, ChannelType.GuildMedia]);
const pause = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });

/* ----------------------------------------------------------- reading a server */
export function roleData(role) {
    return {
        id: role.id, name: role.name, color: role.color, hoist: role.hoist, mentionable: role.mentionable,
        permissions: role.permissions.bitfield.toString(), position: role.position,
        icon: role.iconURL?.({ size: 128 }) ?? null, unicodeEmoji: role.unicodeEmoji ?? null,
    };
}
export function channelData(channel) {
    return {
        id: channel.id, name: channel.name, type: channel.type, parentId: channel.parentId ?? null,
        position: channel.rawPosition ?? channel.position ?? 0,
        topic: channel.topic ?? null, nsfw: Boolean(channel.nsfw), rateLimit: channel.rateLimitPerUser ?? 0,
        bitrate: channel.bitrate ?? null, userLimit: channel.userLimit ?? null,
        overwrites: [...(channel.permissionOverwrites?.cache?.values() ?? [])].map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() })),
    };
}
/** The server's layout now. Members' roles are read for servers of up to MEMBER_LIMIT members. */
export async function readGuild(guild, { members = true } = {}) {
    const roles = [...guild.roles.cache.values()].filter((r) => r.id !== guild.id && !r.managed).sort((a, b) => b.position - a.position).slice(0, 250).map(roleData);
    const channels = [...guild.channels.cache.values()].filter((c) => KEEPABLE.has(c.type)).slice(0, 500).map(channelData);
    const memberRoles = {};
    if (members && guild.memberCount <= MEMBER_LIMIT) {
        const all = await guild.members.fetch().catch(() => null);
        for (const m of (all ?? guild.members.cache).values()) {
            for (const id of m.roles.cache.keys()) {
                if (id === guild.id)
                    continue;
                (memberRoles[id] ??= []).push(m.id);
            }
        }
    }
    else {
        for (const m of guild.members.cache.values())
            for (const id of m.roles.cache.keys())
                if (id !== guild.id)
                    (memberRoles[id] ??= []).push(m.id);
    }
    const everyone = guild.roles.everyone;
    return {
        guild: { name: guild.name, icon: guild.iconURL?.({ size: 512, extension: 'png' }) ?? null, everyonePermissions: everyone?.permissions.bitfield.toString() ?? null },
        roles, channels, memberRoles, takenAt: new Date().toISOString(),
    };
}
/** The layout without who-has-which-role, hashed: two copies with the same hash need not both be kept. */
const hashOf = (p) => createHash('sha1').update(JSON.stringify({ g: p.guild.name, r: p.roles.map((r) => [r.id, r.name, r.permissions, r.color, r.hoist]), c: p.channels.map((c) => [c.id, c.name, c.type, c.parentId, c.topic, c.overwrites]) })).digest('hex');

/* -------------------------------------------------------------- storing */
/** Guild ids the shield is busy with: no copies are taken there until it is done. */
export const frozen = new Map();
export const freeze = (guildId, ms = 30 * 60_000) => frozen.set(guildId, Date.now() + ms);
const isFrozen = (guildId) => (frozen.get(guildId) ?? 0) > Date.now();

export async function latest(guildId, before = null) {
    const where = before ? and(eq(schema.guildSnapshots.guildId, guildId), lt(schema.guildSnapshots.createdAt, before)) : eq(schema.guildSnapshots.guildId, guildId);
    const [row] = await db.select().from(schema.guildSnapshots).where(where).orderBy(desc(schema.guildSnapshots.createdAt)).limit(1);
    return row ?? null;
}
export async function list(guildId, limit = 5) {
    return db.select({ id: schema.guildSnapshots.id, channelCount: schema.guildSnapshots.channelCount, roleCount: schema.guildSnapshots.roleCount, reason: schema.guildSnapshots.reason, createdAt: schema.guildSnapshots.createdAt })
        .from(schema.guildSnapshots).where(eq(schema.guildSnapshots.guildId, guildId)).orderBy(desc(schema.guildSnapshots.createdAt)).limit(limit);
}
export async function byId(guildId, id) {
    const [row] = await db.select().from(schema.guildSnapshots).where(and(eq(schema.guildSnapshots.guildId, guildId), eq(schema.guildSnapshots.id, Number(id)))).limit(1);
    return row ?? null;
}

/** Takes and stores a copy. `force` skips the "nothing changed" and frozen checks. Returns the row id or null. */
export async function take(guild, reason = 'scheduled', { force = false } = {}) {
    if (!force && isFrozen(guild.id))
        return null;
    try {
        const payload = await readGuild(guild);
        const hash = hashOf(payload);
        const last = await latest(guild.id);
        if (last && last.hash === hash && !force) {
            await db.update(schema.guildSnapshots).set({ payload, createdAt: new Date() }).where(eq(schema.guildSnapshots.id, last.id));
            return last.id;
        }
        const shrunk = last && (payload.channels.length < last.channelCount / 2 || payload.roles.length < last.roleCount / 2);
        const [row] = await db.insert(schema.guildSnapshots).values({
            guildId: guild.id, hash, payload, channelCount: payload.channels.length, roleCount: payload.roles.length, reason: shrunk ? 'shrunk' : reason,
        }).returning({ id: schema.guildSnapshots.id });
        if (!shrunk) {
            // Keep the newest KEEP; anything older goes, except copies from the last day (a nuke may be recent).
            const rows = await list(guild.id, 20);
            const drop = rows.slice(KEEP).filter((r) => Date.now() - new Date(r.createdAt).getTime() > 86_400_000).map((r) => r.id);
            for (const id of drop)
                await db.delete(schema.guildSnapshots).where(eq(schema.guildSnapshots.id, id)).catch(() => undefined);
        }
        return row?.id ?? null;
    }
    catch (err) {
        logger.warn({ err, guild: guild.id }, 'server copy could not be taken');
        return null;
    }
}

/**
 * Copies every server now and then. On start, servers with no copy from the last 12 hours go first; after
 * that every server every six hours. One server every few seconds, so a big bot does not hammer Discord.
 */
export function startSchedule(client) {
    const run = async (maxAgeMs) => {
        for (const guild of client.guilds.cache.values()) {
            const last = await latest(guild.id).catch(() => null);
            if (last && Date.now() - new Date(last.createdAt).getTime() < maxAgeMs)
                continue;
            await take(guild, last ? 'scheduled' : 'first');
            await pause(guild.memberCount > 1000 ? 6000 : 2500);
        }
    };
    setTimeout(() => void run(12 * 3600_000).catch(() => undefined), 60_000).unref?.();
    setInterval(() => void run(EVERY_MS - 60_000).catch(() => undefined), EVERY_MS).unref?.();
    // Copies older than 30 days of servers bounty is no longer in are dropped once a day.
    setInterval(() => void db.delete(schema.guildSnapshots).where(lt(schema.guildSnapshots.createdAt, new Date(Date.now() - 30 * 86_400_000))).catch(() => undefined), 86_400_000).unref?.();
}

/* -------------------------------------------------------------- putting back */
/**
 * Recreates roles, then categories, then channels, mapping old ids to the new ones so permissions and
 * categories line up. `roles` and `channels` are lists in the shape roleData/channelData give.
 * `memberRoles` (role id → member ids) puts recreated roles back on people. Returns a report.
 */
export async function recreate(guild, { roles = [], channels = [], memberRoles = {} }, reason = 'Nuke shield: putting back what was deleted', prior = {}) {
    const me = guild.members.me;
    // `prior` carries the old → new ids from an earlier pass, so a channel put back now finds its category
    // and roles put back a moment ago.
    const report = { roles: 0, channels: 0, members: 0, failed: [], map: prior.roleMap ?? new Map(), channelMap: prior.channelMap ?? new Map() };
    const roleMap = report.map;
    const newRoles = new Map();
    // Highest first, so each lands where it was; positions are fixed after.
    for (const r of [...roles].sort((a, b) => b.position - a.position)) {
        const created = await guild.roles.create({
            name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable,
            // bounty cannot give a role a permission it does not have itself (unless it is an administrator).
            permissions: me?.permissions.has('Administrator') ? BigInt(r.permissions) : BigInt(r.permissions) & (me?.permissions.bitfield ?? 0n),
            icon: guild.premiumTier >= 2 ? r.icon ?? undefined : undefined, unicodeEmoji: guild.premiumTier >= 2 ? r.unicodeEmoji ?? undefined : undefined,
            reason,
        }).catch((err) => { report.failed.push(`role ${r.name}: ${err?.message?.slice(0, 60) ?? 'refused'}`); return null; });
        if (created) {
            roleMap.set(r.id, created.id);
            newRoles.set(r.id, created.id);
            report.roles += 1;
        }
        await pause(250);
    }
    // Put roles back in their places, as far as bounty's own role allows.
    if (newRoles.size) {
        const top = (me?.roles.highest.position ?? 1) - 1;
        const positions = roles.filter((r) => newRoles.has(r.id)).map((r) => ({ role: newRoles.get(r.id), position: Math.max(1, Math.min(r.position, top)) }));
        await guild.roles.setPositions(positions).catch(() => undefined);
    }
    const mapId = (id) => roleMap.get(id) ?? id;
    const exists = (id) => id === guild.id || guild.roles.cache.has(id) || guild.channels.cache.has(id) || roleMap.has(id);
    const byPlace = (a, b) => a.position - b.position;
    const ordered = [...channels.filter((c) => c.type === ChannelType.GuildCategory).sort(byPlace), ...channels.filter((c) => c.type !== ChannelType.GuildCategory).sort(byPlace)];
    for (const c of ordered) {
        const parent = c.parentId ? report.channelMap.get(c.parentId) ?? (guild.channels.cache.has(c.parentId) ? c.parentId : undefined) : undefined;
        const overwrites = c.overwrites
            .map((o) => ({ id: o.type === OverwriteType.Member ? o.id : mapId(o.id), type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) }))
            .filter((o) => o.type === OverwriteType.Member || exists(o.id));
        const make = (perms) => guild.channels.create({
            name: c.name, type: c.type, parent, topic: c.topic ?? undefined, nsfw: c.nsfw, rateLimitPerUser: c.rateLimit || undefined,
            bitrate: c.bitrate ? Math.min(c.bitrate, guild.maximumBitrate ?? 96000) : undefined, userLimit: c.userLimit ?? undefined,
            permissionOverwrites: perms, position: c.position, reason,
        });
        // A member who left can make Discord refuse the whole channel; then it goes without member permissions.
        const created = await make(overwrites).catch(() => make(overwrites.filter((o) => o.type !== OverwriteType.Member)))
            .catch((err) => { report.failed.push(`#${c.name}: ${err?.message?.slice(0, 60) ?? 'refused'}`); return null; });
        if (created) {
            report.channelMap.set(c.id, created.id);
            report.channels += 1;
        }
        await pause(350);
    }
    // People get their roles back last: it is the slowest part, so everything else is in place first.
    for (const [oldId, newId] of newRoles) {
        const ids = (memberRoles[oldId] ?? []).slice(0, MEMBER_LIMIT);
        for (const memberId of ids) {
            const member = guild.members.cache.get(memberId) ?? await guild.members.fetch(memberId).catch(() => null);
            if (!member)
                continue;
            const ok = await member.roles.add(newId, reason).then(() => true).catch(() => false);
            if (ok)
                report.members += 1;
            await pause(120);
        }
    }
    return report;
}

/** What `snapshot` has that the server does not have any more: roles and channels whose ids are gone. */
export function missingFrom(guild, payload) {
    const roles = (payload.roles ?? []).filter((r) => !guild.roles.cache.has(r.id));
    const channels = (payload.channels ?? []).filter((c) => !guild.channels.cache.has(c.id));
    return { roles, channels, memberRoles: payload.memberRoles ?? {} };
}
/** Puts back everything from a copy that the server has lost. Nothing is deleted. */
export async function restoreMissing(guild, row, reason = 'Antinuke: restore from backup') {
    const missing = missingFrom(guild, row.payload);
    freeze(guild.id, 20 * 60_000);
    const report = await recreate(guild, missing, reason);
    frozen.delete(guild.id);
    // A fresh copy, so the next restore compares against the rebuilt server.
    await take(guild, 'restored', { force: true });
    return report;
}
export const countMissing = (guild, row) => { const m = missingFrom(guild, row.payload); return { roles: m.roles.length, channels: m.channels.length }; };
