/**
 * Roblox's public API, as the verification needs it (modules/roverify). Read-only and without a key: who an
 * account is, the groups it is in with its rank in each, a group's ranks, and headshots. Answers are kept a short
 * while so a burst of updates in one server asks Roblox once.
 */
import { remember } from '../../core/cache.js';
import { UpstreamError } from '../../core/errors.js';

async function rbx(url, ttl, init) {
    return remember(`bounty:rv:${url}:${init?.body ?? ''}`, ttl, async () => {
        const res = await fetch(url, {
            ...init,
            headers: { accept: 'application/json', 'content-type': 'application/json', ...init?.headers },
            signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        if (!res)
            throw new UpstreamError('Roblox did not answer in time. Try again in a moment.');
        if (res.status === 429)
            throw new UpstreamError('Roblox is busy right now. Try again in a minute.');
        if (res.status === 404 || res.status === 400)
            return null;
        if (!res.ok)
            throw new UpstreamError(`Roblox answered ${res.status}. Try again in a moment.`);
        return res.json();
    });
}

export const isRobloxId = (v) => /^\d{1,19}$/.test(String(v ?? ''));
export const profileUrl = (id) => `https://www.roblox.com/users/${id}/profile`;

/** { id, name, displayName } for a username, or null. */
export async function userByName(name) {
    const clean = String(name ?? '').trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{3,20}$/.test(clean))
        return null;
    const body = await rbx('https://users.roblox.com/v1/usernames/users', 300, { method: 'POST', body: JSON.stringify({ usernames: [clean], excludeBannedUsers: true }) });
    const u = body?.data?.[0];
    return u ? { id: String(u.id), name: u.name, displayName: u.displayName } : null;
}

/** { id, name, displayName, description, created, banned } by id, or null. `fresh` skips the cache (for profile codes). */
export async function userById(id, { fresh = false } = {}) {
    if (!isRobloxId(id))
        return null;
    const url = `https://users.roblox.com/v1/users/${id}`;
    const u = fresh
        ? await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        : await rbx(url, 300);
    return u ? { id: String(u.id), name: u.name, displayName: u.displayName, description: u.description ?? '', created: u.created, banned: Boolean(u.isBanned) } : null;
}

/** Every group the account is in: Map(groupId → { groupId, groupName, rank, roleId, roleName }). Kept a minute. */
export async function groupsOf(robloxId) {
    const body = await rbx(`https://groups.roblox.com/v2/users/${robloxId}/groups/roles?includeLocked=true`, 60);
    const out = new Map();
    for (const row of body?.data ?? [])
        out.set(String(row.group.id), { groupId: String(row.group.id), groupName: row.group.name, rank: Number(row.role.rank), roleId: String(row.role.id), roleName: row.role.name });
    return out;
}

/** A group's name and ranks: { id, name, roles: [{ id, name, rank }] }, or null. Kept ten minutes. */
export async function groupInfo(groupId) {
    if (!isRobloxId(groupId))
        return null;
    const [info, roles] = await Promise.all([
        rbx(`https://groups.roblox.com/v1/groups/${groupId}`, 600),
        rbx(`https://groups.roblox.com/v1/groups/${groupId}/roles`, 600),
    ]);
    if (!info)
        return null;
    return { id: String(info.id), name: info.name, roles: (roles?.roles ?? []).map((r) => ({ id: String(r.id), name: r.name, rank: Number(r.rank) })).sort((a, b) => a.rank - b.rank) };
}

/** Map(robloxId → headshot address). */
export async function headshots(ids) {
    const list = [...new Set(ids.filter(isRobloxId))].slice(0, 100);
    if (!list.length)
        return new Map();
    const body = await rbx(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${list.join(',')}&size=150x150&format=Png&isCircular=false`, 900).catch(() => null);
    return new Map((body?.data ?? []).filter((d) => d.imageUrl).map((d) => [String(d.targetId), d.imageUrl]));
}

/* ------------------------------------------------------------------ items and badges (asset, gamepass and badge binds) */
/**
 * Whether the account owns an item: true, false, or null when Roblox won't say (its inventory is private; since
 * January 2026 Roblox hides assets in a private inventory from these web endpoints). `kind` is Asset or GamePass.
 * Kept a minute.
 */
export async function ownsItem(robloxId, kind, itemId) {
    if (!isRobloxId(robloxId) || !isRobloxId(itemId) || !['Asset', 'GamePass'].includes(kind))
        return false;
    return remember(`bounty:rv:own:${kind}:${robloxId}:${itemId}`, 60, async () => {
        const res = await fetch(`https://inventory.roblox.com/v1/users/${robloxId}/items/${kind}/${itemId}`, {
            headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        if (!res)
            throw new UpstreamError('Roblox did not answer in time. Try again in a moment.');
        if (res.status === 401 || res.status === 403)
            return null;
        if (res.status === 429)
            throw new UpstreamError('Roblox is busy right now. Try again in a minute.');
        if (res.status === 400 || res.status === 404)
            return false;
        if (!res.ok)
            throw new UpstreamError(`Roblox answered ${res.status}. Try again in a moment.`);
        const body = await res.json().catch(() => null);
        return Array.isArray(body?.data) && body.data.length > 0;
    });
}

/** The badges, of those asked about, the account has: a Set of badge IDs. Badges are public on Roblox. */
export async function badgesOwned(robloxId, badgeIds) {
    const ids = [...new Set(badgeIds.map(String).filter(isRobloxId))].slice(0, 100);
    if (!isRobloxId(robloxId) || !ids.length)
        return new Set();
    const body = await rbx(`https://badges.roblox.com/v1/users/${robloxId}/badges/awarded-dates?badgeIds=${ids.sort().join(',')}`, 60);
    return new Set((body?.data ?? []).map((d) => String(d.badgeId)));
}

/**
 * An item's name for showing a bind: { id, name } or null when Roblox doesn't know the ID. Only for display;
 * a bind is kept even when the name can't be found. Kept a day.
 */
export async function itemInfo(kind, id) {
    if (!isRobloxId(id))
        return null;
    const url = kind === 'badge' ? `https://badges.roblox.com/v1/badges/${id}`
        : kind === 'pass' ? `https://apis.roblox.com/game-passes/v1/game-passes/${id}/product-info`
            : `https://economy.roblox.com/v2/assets/${id}/details`;
    const body = await rbx(url, 86_400).catch(() => null);
    const name = body?.name ?? body?.Name ?? body?.displayName ?? null;
    return name ? { id: String(id), name: String(name) } : null;
}
