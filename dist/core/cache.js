/**
 * Redis layer: guild/user config memoisation, lookup caching, distributed
 * locks and the token bucket that keeps us off Discord's 429 wall.
 *
 * Key namespace is always `bounty:<domain>:<id>` so a stray FLUSH of one
 * domain never takes the rest with it.
 */
import { Redis } from 'ioredis';
import { logger } from './logger.js';
/**
 * REDIS_URL=memory (set by `npm run local`) swaps in an in-memory stand-in,
 * so the bot runs on a dev PC with no Redis server at all.
 */
const MemoryRedis = process.env.REDIS_URL === 'memory' ? (await import('ioredis-mock')).default : null;
/**
 * Upstash answers "ERR max requests limit exceeded" to every command, AUTH
 * included, once the plan's quota is spent. ioredis treats a failed AUTH as
 * fatal and reconnects every 2s, and each command sits in its offline queue
 * until the next failure, so a spent quota added seconds to every message.
 * Instead: stop reconnecting, run on the in-process fallbacks below, and try
 * again every few minutes.
 */
const QUOTA_ERROR = /limit exceeded/i;
const QUOTA_RETRY_MS = 10 * 60_000;
let quotaSpent = false;
export const redis = MemoryRedis ? new MemoryRedis() : new Redis(process.env.REDIS_URL, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: false,
    // Ceiling on any single wait, time queued during a reconnect included.
    commandTimeout: 2_000,
    // null stops reconnecting: status goes to "end" and commands fail at once.
    retryStrategy: (times) => (quotaSpent ? null : Math.min(times * 50, 2_000)),
    // A dead Redis must not take the bot down: every helper below degrades to
    // "cache miss" instead of throwing.
    reconnectOnError: (err) => err.message.includes('READONLY'),
});
redis.on('error', (err) => {
    if (QUOTA_ERROR.test(err.message))
        return noteQuota(err);
    logger.error({ err }, 'redis error');
});
function noteQuota(err) {
    if (quotaSpent)
        return;
    quotaSpent = true;
    logger.warn(`Redis quota is used up (${err.message}) — running on the in-process cache, retrying in ${QUOTA_RETRY_MS / 60_000} min.`);
    // Mid-connection the server keeps answering every command with the same
    // error, so drop the connection rather than pay a round trip to hear it.
    if (redis.status === 'ready')
        redis.disconnect();
    setTimeout(() => {
        quotaSpent = false;
        redis.connect().catch(() => undefined);
    }, QUOTA_RETRY_MS).unref();
}
/** Commands reach the server right now. ioredis-mock has no status, and is always up. */
const redisUp = () => MemoryRedis !== null || (redis.status === 'ready' && !quotaSpent);
/** Trips the quota switch on a quota error; true when it was one (already logged). */
const checkQuota = (err) => {
    if (MemoryRedis)
        return false;
    if (QUOTA_ERROR.test(err?.message ?? '')) {
        noteQuota(err);
        return true;
    }
    // Commands already on their way when the connection drops (after a quota
    // trip, or a network blip) all fail the same way. The cache falls through
    // to the database either way, so say so once every ten minutes, not once per key.
    if (/Connection is closed|Stream isn't writeable|enableOfflineQueue/i.test(err?.message ?? '')) {
        if (Date.now() - lastClosedNote > 10 * 60_000) {
            lastClosedNote = Date.now();
            logger.warn('Redis connection is closed; using the in-process cache until it is back (repeats hidden for 10 minutes)');
        }
        return true;
    }
    return false;
};
let lastClosedNote = 0;
export const key = {
    guild: (id) => `bounty:guild:${id}`,
    user: (id) => `bounty:user:${id}`,
    vmConfig: (guildId) => `bounty:vm:cfg:${guildId}`,
    vmOwner: (channelId) => `bounty:vm:owner:${channelId}`,
    vmCooldown: (guildId, userId) => `bounty:vm:cd:${guildId}:${userId}`,
    avatarHistory: (userId) => `bounty:lookup:avatars:${userId}`,
    bannerHistory: (userId) => `bounty:lookup:banners:${userId}`,
    names: (userId) => `bounty:lookup:names:${userId}`,
    profile: (userId) => `bounty:lookup:profile:${userId}`,
    spotify: (userId) => `bounty:lookup:spotify:${userId}`,
    aliases: (guildId) => `bounty:aliases:${guildId}`,
    cooldown: (cmd, scope) => `bounty:cd:${cmd}:${scope}`,
    lock: (name) => `bounty:lock:${name}`,
    snipe: (channelId) => `bounty:snipe:${channelId}`,
    afk: (guildId, userId) => `bounty:afk:${guildId}:${userId}`,
};
export const TTL = {
    guildConfig: 900, // 15m — invalidated explicitly on write
    userConfig: 900,
    assetHistory: 300, // 5m — history only grows, staleness is harmless
    profile: 120,
    spotify: 15, // presence changes constantly
    aliases: 600,
    snipe: 7200,
};
/* --------------------------------------------------------------- memoise */
/**
 * In-process copy of what `remember` has seen, checked before Redis. Every
 * message runs ~10 config reads (prefix, automod, leveling, counting,
 * sticky…), and paying a Redis command for each is what spent the Upstash
 * quota. Bounty is one process, so `forget` clearing this copy is enough to
 * keep it honest. Values are stored as JSON so callers get a fresh object
 * each time, exactly as from Redis.
 */
const local = new Map();
const LOCAL_MAX_CHARS = 16_000_000;
const LOCAL_MAX_VALUE = 256_000;
let localChars = 0;
function localGet(cacheKey) {
    const entry = local.get(cacheKey);
    if (!entry)
        return undefined;
    if (entry.expires <= Date.now()) {
        localDrop(cacheKey);
        return undefined;
    }
    return entry.json;
}
function localSet(cacheKey, json, ttlSeconds) {
    localDrop(cacheKey);
    if (json.length > LOCAL_MAX_VALUE)
        return;
    // Map keeps insertion order, so the first key is always the oldest.
    local.set(cacheKey, { json, expires: Date.now() + ttlSeconds * 1000 });
    localChars += json.length;
    while (localChars > LOCAL_MAX_CHARS)
        localDrop(local.keys().next().value);
}
function localDrop(cacheKey) {
    const entry = local.get(cacheKey);
    if (!entry)
        return;
    localChars -= entry.json.length;
    local.delete(cacheKey);
}
/**
 * Read-through cache. On a Redis outage this silently falls through to the
 * loader, so a cache failure costs latency, never correctness.
 */
export async function remember(cacheKey, ttlSeconds, loader) {
    const near = localGet(cacheKey);
    if (near !== undefined)
        return JSON.parse(near);
    if (redisUp()) {
        try {
            const hit = await redis.get(cacheKey);
            if (hit !== null) {
                localSet(cacheKey, hit, ttlSeconds);
                return JSON.parse(hit);
            }
        }
        catch (err) {
            if (!checkQuota(err))
                logger.warn({ err, cacheKey }, 'cache read failed, falling through');
        }
    }
    const value = await loader();
    const json = JSON.stringify(value);
    if (json === undefined)
        return value;
    localSet(cacheKey, json, ttlSeconds);
    if (redisUp()) {
        try {
            await redis.set(cacheKey, json, 'EX', ttlSeconds);
        }
        catch (err) {
            if (!checkQuota(err))
                logger.warn({ err, cacheKey }, 'cache write failed');
        }
    }
    return value;
}
export async function forget(...keys) {
    if (!keys.length)
        return;
    for (const k of keys)
        localDrop(k);
    if (!redisUp())
        return;
    try {
        await redis.del(...keys);
    }
    catch (err) {
        checkQuota(err); /* best effort */
    }
}
/* ----------------------------------------------------------------- locks */
/** Held locks, so the lock still works while Redis is down. */
const localLocks = new Set();
/**
 * Single-holder lock. VoiceMaster uses this so two rapid joins from the same
 * user cannot spawn two channels, and so a delete and a rename never race.
 */
export async function withLock(name, ttlMs, fn) {
    if (localLocks.has(name))
        return null;
    localLocks.add(name);
    try {
        const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const lockKey = key.lock(name);
        // Redis down: the local lock above is all there is, and for one process
        // that is enough. Failing here would stop VoiceMaster and invite
        // tracking outright.
        let viaRedis = false;
        if (redisUp()) {
            const acquired = await redis.set(lockKey, token, 'PX', ttlMs, 'NX').catch((err) => {
                checkQuota(err);
                return 'local';
            });
            if (!acquired)
                return null;
            viaRedis = acquired === 'OK';
        }
        try {
            return await fn();
        }
        finally {
            // Compare-and-delete: never release a lock that has already expired and
            // been picked up by someone else.
            if (viaRedis)
                await redis.eval(`if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`, 1, lockKey, token).catch(() => undefined);
        }
    }
    finally {
        localLocks.delete(name);
    }
}
/* ---------------------------------------------------------- rate limiting */
const BUCKET_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
return {current, ttl}
`;
/**
 * The same counter in memory, for while Redis is down. Failing open there
 * meant every cooldown, daily claim included, was off for the whole outage.
 */
const localBuckets = new Map();
function consumeLocally(bucketKey, limit, windowMs) {
    const now = Date.now();
    let bucket = localBuckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= now) {
        bucket = { hits: 0, resetAt: now + windowMs };
        localBuckets.set(bucketKey, bucket);
    }
    bucket.hits += 1;
    return { hits: bucket.hits, limited: bucket.hits > limit, retryAfterMs: bucket.resetAt - now };
}
/** Fixed-window counter. Cheap, and precise enough for command cooldowns. */
export async function consume(bucketKey, limit, windowMs) {
    if (!redisUp())
        return consumeLocally(bucketKey, limit, windowMs);
    try {
        const [hits, ttl] = await redis.eval(BUCKET_SCRIPT, 1, bucketKey, windowMs);
        return { hits, limited: hits > limit, retryAfterMs: Math.max(ttl, 0) };
    }
    catch (err) {
        checkQuota(err);
        return consumeLocally(bucketKey, limit, windowMs);
    }
}
// Expired buckets and cache entries would otherwise sit until evicted.
setInterval(() => {
    const now = Date.now();
    for (const [k, bucket] of localBuckets)
        if (bucket.resetAt <= now)
            localBuckets.delete(k);
    for (const [k, entry] of local)
        if (entry.expires <= now)
            localDrop(k);
}, 60_000).unref();
export async function shutdownCache() {
    await redis.quit().catch(() => undefined);
}
//# sourceMappingURL=cache.js.map