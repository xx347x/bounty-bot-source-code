/**
 * A server's members with their online status, asked of Discord when they are needed.
 *
 * bounty keeps no presences in memory (PresenceManager: 0 in client.js) and only a couple of hundred
 * members per server, because it is in hundreds of servers with hundreds of thousands of people. So
 * when the dashboard's member list or ,spotify needs statuses, this asks the gateway for them
 * (Request Guild Members, opcode 8, with presences: true) and reads Discord's answers (the
 * GUILD_MEMBERS_CHUNK events) as they arrive, through discord.js's `raw` event, so nothing is kept.
 *
 *   serverMembers(guild)        everyone, with statuses, as plain records. Discord allows one full
 *                               list per server every 30 seconds, so a list is reused for 40 seconds,
 *                               two requests at once share one answer, and when Discord says wait
 *                               (its RATE_LIMITED event) the last list is used if there is one.
 *   memberPresence(guild, id)   one person's presence, shaped like discord.js's (for ,spotify).
 *   forgetMember(guildId, id)   takes someone out of the kept list (after a ban or kick from the dashboard).
 *   patchMember(guildId, id, p) changes someone in it (new roles, a timeout).
 *
 * Needs the Guild Members and Guild Presences intents (both on in client.js and the developer portal).
 */
import { randomBytes } from 'node:crypto';
import { logger } from './logger.js';

export class MemberListError extends Error {
    retryAfterMs;
    constructor(message, retryAfterMs = 0) {
        super(message);
        this.name = 'MemberListError';
        this.retryAfterMs = retryAfterMs;
    }
}

/** How long a list is reused. Discord allows one full request per server per 30 s. */
const FRESH_MS = 40_000;
/** Discord's own gap between full requests for one server. */
const GAP_MS = 30_000;
/** How long an older list may stand in when Discord says wait, before it is dropped. */
const KEEP_MS = 5 * 60_000;
/** Above this many members the whole list is not asked for (it would be tens of megabytes). */
export const MAX_MEMBERS = 100_000;
/** The longest wait for Discord's first answer, and between two parts of it. */
const CHUNK_WAIT_MS = 12_000;

const jobs = new Map();
const wired = new WeakSet();

function wire(client) {
    if (wired.has(client) || typeof client?.on !== 'function')
        return;
    wired.add(client);
    client.on('raw', (packet) => {
        if (packet?.t === 'GUILD_MEMBERS_CHUNK')
            onChunk(packet.d);
        else if (packet?.t === 'RATE_LIMITED')
            onLimited(packet.d);
    });
}
function onChunk(d) {
    const job = jobs.get(d?.nonce);
    if (!job)
        return;
    for (const m of Array.isArray(d.members) ? d.members : [])
        job.members.push(m);
    for (const p of Array.isArray(d.presences) ? d.presences : [])
        if (p?.user?.id)
            job.presences.set(p.user.id, p);
    job.seen.add(d.chunk_index ?? job.seen.size);
    const count = Number(d.chunk_count) || 1;
    if (job.seen.size >= count)
        finish(job);
    else
        job.arm();
}
function onLimited(d) {
    if (d?.opcode !== 8)
        return;
    const job = jobs.get(d.meta?.nonce);
    if (job)
        finish(job, new MemberListError('Discord asked rival to wait.', Math.ceil(Number(d.retry_after ?? 30) * 1000)));
}
function finish(job, err) {
    if (!jobs.delete(job.nonce))
        return;
    clearTimeout(job.timer);
    if (err && !job.seen.size)
        return job.reject(err);
    job.resolve({ members: job.members, presences: job.presences, partial: Boolean(err) });
}
/** Sends one gateway payload on the shard that holds this server. */
function send(guild, payload) {
    const shard = guild.shard;
    if (typeof shard?.send === 'function')
        return shard.send(payload);
    const ws = guild.client?.ws?._ws;
    if (typeof ws?.send === 'function')
        return ws.send(guild.shardId ?? 0, payload);
    throw new MemberListError('rival cannot reach Discord right now.');
}
/** Asks the gateway for members (all of them, or some by ID) with their presences. */
function request(guild, d) {
    wire(guild.client);
    const nonce = randomBytes(12).toString('hex');
    return new Promise((resolve, reject) => {
        const job = { nonce, members: [], presences: new Map(), seen: new Set(), resolve, reject, timer: null, arm: null };
        job.arm = () => {
            clearTimeout(job.timer);
            job.timer = setTimeout(() => finish(job, new MemberListError('Discord did not send the member list in time. Try again in a moment.')), CHUNK_WAIT_MS);
            job.timer.unref?.();
        };
        jobs.set(nonce, job);
        job.arm();
        try {
            Promise.resolve(send(guild, { op: 8, d: { guild_id: guild.id, presences: true, nonce, ...d } }))
                .catch((err) => finish(job, err instanceof MemberListError ? err : new MemberListError('rival could not ask Discord for the members.')));
        }
        catch (err) {
            finish(job, err instanceof MemberListError ? err : new MemberListError('rival could not ask Discord for the members.'));
        }
    });
}

/* ---------------------------------------------------------------- records */

const HASH = /^(a_)?[a-f0-9]{32}$/;
/** What the list needs of an activity, nothing more. */
function activityOf(a) {
    const time = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
    return {
        type: Number(a?.type ?? 0), name: String(a?.name ?? '').slice(0, 128),
        details: a?.details ? String(a.details).slice(0, 128) : null, state: a?.state ? String(a.state).slice(0, 128) : null,
        image: assetUrl(a?.application_id, a?.assets?.large_image), small: assetUrl(a?.application_id, a?.assets?.small_image),
        imageText: a?.assets?.large_text ? String(a.assets.large_text).slice(0, 128) : null,
        start: time(a?.timestamps?.start), end: time(a?.timestamps?.end),
        emoji: a?.emoji ? { name: a.emoji.name ? String(a.emoji.name).slice(0, 64) : null, id: /^\d{17,20}$/.test(String(a.emoji.id ?? '')) ? String(a.emoji.id) : null, animated: Boolean(a.emoji.animated) } : null,
    };
}
/** One member as a small plain record: what the dashboard shows, kept for a few minutes at most. */
function record(raw, presence) {
    const u = raw.user ?? {};
    const status = presence?.status && presence.status !== 'invisible' ? presence.status : 'offline';
    const cs = presence?.client_status ?? {};
    return {
        id: String(u.id), username: String(u.username ?? ''), globalName: u.global_name ?? null, nick: raw.nick ?? null,
        avatar: HASH.test(u.avatar ?? '') ? u.avatar : null, guildAvatar: HASH.test(raw.avatar ?? '') ? raw.avatar : null,
        bot: Boolean(u.bot), roles: Array.isArray(raw.roles) ? raw.roles.map(String) : [],
        joinedAt: raw.joined_at ?? null, boostingSince: raw.premium_since ?? null, timeoutUntil: raw.communication_disabled_until ?? null,
        status, mobile: status !== 'offline' && Boolean(cs.mobile) && !cs.desktop && !cs.web,
        activities: status === 'offline' ? [] : (Array.isArray(presence?.activities) ? presence.activities : []).slice(0, 4).map(activityOf),
    };
}

/* ---------------------------------------------------------------- the whole list */

const snaps = new Map();
function sweep(now = Date.now()) {
    for (const [id, s] of snaps)
        if (!s.pending && now - (s.at ?? 0) > KEEP_MS && now - (s.askedAt ?? 0) > GAP_MS)
            snaps.delete(id);
}
/**
 * Everyone in the server with their status: `{ at, list, partial, stale }`. `list` holds plain
 * records (see `record`). Throws MemberListError when Discord cannot be asked or says wait and no
 * earlier list is kept.
 */
export async function serverMembers(guild) {
    const now = Date.now();
    const snap = snaps.get(guild.id);
    if (snap?.pending)
        return snap.pending;
    if (snap?.list && now - snap.at < FRESH_MS)
        return snap;
    if ((guild.memberCount ?? 0) > MAX_MEMBERS)
        throw new MemberListError(`This server has over ${MAX_MEMBERS.toLocaleString('en-US')} members, which is too many to list here.`);
    // Asked less than 30 seconds ago (and it failed): Discord would only say wait.
    if (snap?.askedAt && now - snap.askedAt < GAP_MS) {
        if (snap.list && now - snap.at < KEEP_MS)
            return { ...snap, stale: true };
        throw new MemberListError(`Discord only allows this every 30 seconds. Try again in ${Math.ceil((GAP_MS - (now - snap.askedAt)) / 1000)} seconds.`, GAP_MS - (now - snap.askedAt));
    }
    const pending = request(guild, { query: '', limit: 0 }).then(({ members, presences, partial }) => {
        const list = members.filter((m) => m?.user?.id).map((m) => record(m, presences.get(String(m.user.id))));
        const next = { at: Date.now(), askedAt: now, list, partial, pending: null };
        snaps.set(guild.id, next);
        sweep();
        return next;
    }, (err) => {
        const old = snaps.get(guild.id);
        if (old)
            old.pending = null;
        logger.warn({ guild: guild.id, err: err.message }, 'member list request failed');
        if (old?.list && Date.now() - old.at < KEEP_MS)
            return { ...old, stale: true };
        if (err instanceof MemberListError && err.retryAfterMs)
            throw new MemberListError(`Discord asked rival to wait. Try again in ${Math.ceil(err.retryAfterMs / 1000)} seconds.`, err.retryAfterMs);
        throw err;
    });
    snaps.set(guild.id, { ...(snap ?? {}), askedAt: now, pending });
    return pending;
}
/** Takes someone out of the kept list, so a ban or kick shows straight away. */
export function forgetMember(guildId, userId) {
    const snap = snaps.get(guildId);
    if (snap?.list)
        snap.list = snap.list.filter((m) => m.id !== userId);
}
/** Changes someone in the kept list (new roles, a timeout), so the list shows it straight away. */
export function patchMember(guildId, userId, patch) {
    const record = snaps.get(guildId)?.list?.find((m) => m.id === userId);
    if (record)
        Object.assign(record, typeof patch === 'function' ? patch(record) : patch);
}

/* ---------------------------------------------------------------- one person's presence */

/** A picture address for an activity's large image, the way discord.js builds it. */
function assetUrl(appId, image) {
    if (!image || typeof image !== 'string')
        return null;
    if (image.startsWith('spotify:'))
        return `https://i.scdn.co/image/${image.slice(8)}`;
    if (image.startsWith('mp:'))
        return `https://media.discordapp.net/${image.slice(3)}`;
    return appId && /^\d{17,20}$/.test(String(appId)) && /^\w+$/.test(image) ? `https://cdn.discordapp.com/app-assets/${appId}/${image}.png` : null;
}
/** A raw presence shaped like discord.js's Presence, for the parts bounty reads. */
function presenceShape(raw) {
    const date = (v) => (v == null || Number.isNaN(Number(v)) ? null : new Date(Number(v)));
    return {
        userId: String(raw.user?.id ?? ''), status: raw.status ?? 'offline', clientStatus: raw.client_status ?? null,
        activities: (Array.isArray(raw.activities) ? raw.activities : []).map((a) => ({
            type: Number(a.type ?? 0), name: a.name ?? '', details: a.details ?? null, state: a.state ?? null,
            url: a.url ?? null, syncId: a.sync_id ?? null, applicationId: a.application_id ?? null,
            timestamps: a.timestamps ? { start: date(a.timestamps.start), end: date(a.timestamps.end) } : null,
            emoji: a.emoji ?? null,
            assets: a.assets ? {
                largeText: a.assets.large_text ?? null, smallText: a.assets.small_text ?? null,
                largeImageURL: () => assetUrl(a.application_id, a.assets.large_image),
                smallImageURL: () => assetUrl(a.application_id, a.assets.small_image),
            } : null,
        })),
    };
}
/** One person's presence right now, or null when they are offline (or Discord would not say). */
export async function memberPresence(guild, userId) {
    const cached = guild.presences?.resolve?.(userId) ?? guild.presences?.cache?.get?.(userId);
    if (cached)
        return cached;
    const snap = snaps.get(guild.id);
    if (snap?.list && Date.now() - snap.at < 15_000) {
        const known = snap.list.find((m) => m.id === userId);
        if (known && known.status === 'offline')
            return null;
    }
    try {
        const { presences } = await request(guild, { user_ids: [String(userId)] });
        const raw = presences.get(String(userId));
        return raw ? presenceShape(raw) : null;
    }
    catch (err) {
        logger.debug({ guild: guild.id, err: err.message }, 'presence request failed');
        return null;
    }
}
/** For tests: what the module is keeping. */
/**
 * People and bots in the whole server: { humans, bots, exact }. bounty keeps only a couple of hundred
 * members in memory, so counting that cache undercounts every server bigger than that. The cache is
 * used when it holds everyone; otherwise the member list (asked for at most every 30 seconds, waited
 * on for 3), and when neither works, null, so callers show the total alone rather than a wrong split.
 */
export async function headcount(guild, { waitMs = 3000 } = {}) {
    const total = guild.memberCount ?? 0;
    const cache = guild.members?.cache;
    if (cache && cache.size >= total) {
        const bots = cache.filter((m) => m.user?.bot).size;
        return { humans: cache.size - bots, bots, exact: true };
    }
    const snap = await Promise.race([
        serverMembers(guild).catch(() => null),
        new Promise((res) => setTimeout(() => res(null), waitMs).unref?.()),
    ]);
    if (!snap?.list?.length)
        return null;
    const bots = snap.list.filter((m) => m.bot).length;
    return { humans: snap.list.length - bots, bots, exact: !snap.partial };
}
/**
 * Everyone with a role, across the whole server: [{ id, name }]. The cache when it holds everyone (a
 * small server is fetched first), otherwise the member list. Null when neither can be read.
 */
export async function roleHolders(guild, roleId, { waitMs = 4000 } = {}) {
    const total = guild.memberCount ?? 0;
    if (guild.members.cache.size < total && total <= 5000)
        await guild.members.fetch().catch(() => undefined);
    if (guild.members.cache.size >= total) {
        return [...guild.members.cache.values()].filter((m) => m.roles.cache.has(roleId))
            .map((m) => ({ id: m.id, name: m.displayName ?? m.user?.username ?? m.id }));
    }
    const snap = await Promise.race([
        serverMembers(guild).catch(() => null),
        new Promise((res) => setTimeout(() => res(null), waitMs).unref?.()),
    ]);
    if (!snap?.list?.length)
        return null;
    return snap.list.filter((m) => m.roles.includes(roleId)).map((m) => ({ id: m.id, name: m.nick ?? m.globalName ?? m.username }));
}
export const _state = { jobs, snaps, onChunk, onLimited, FRESH_MS, GAP_MS };
