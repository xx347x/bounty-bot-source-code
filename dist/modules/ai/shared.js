/**
 * Shared AI helpers: daily limits, conversation memory and reply splitting.
 */
import { randomBytes } from 'node:crypto';
import { consume, redis } from '../../core/cache.js';
import { isAdmin, isPremiumUser } from '../../core/premium.js';
import { emoji } from '../../core/emoji.js';
import { bar, num, stamp } from '../../core/sheet.js';

export const LIMITS = {
    text: () => Number(process.env.AI_DAILY_LIMIT ?? 40),
    image: () => Number(process.env.AI_IMAGE_DAILY_LIMIT ?? 6),
};
export const PREMIUM_MULTIPLIER = 3;
/**
 * No daily AI limits since 2026-12-03 (hesis: "can we have unlimited responses on AI commands too", the bot's AI key
 * having no usage cap). Everyone is treated like a bounty admin: every request and image goes through, and the
 * cards say "Unlimited". The per-minute cooldowns on each command stay, as a guard against spam. Set to false to
 * bring the daily limits back.
 */
export const AI_UNLIMITED = true;

/**
 * Counts one use. Returns { ok, left, limit }.
 * Premium users get 3× the daily limit; bounty admins are unlimited.
 */
export async function useQuota(userId, kind = 'text') {
    if (AI_UNLIMITED || isAdmin(userId))
        return { ok: true, left: Infinity, limit: Infinity, premium: true };
    const base = LIMITS[kind]();
    const premium = await isPremiumUser(userId);
    const limit = premium ? base * PREMIUM_MULTIPLIER : base;
    const q = await consume(`bounty:ai:${kind}:${userId}`, limit, 86_400_000);
    return { ok: !q.limited, left: Math.max(limit - q.hits, 0), limit, premium };
}
export async function quotaLeft(userId, kind = 'text') {
    if (AI_UNLIMITED || isAdmin(userId))
        return { left: Infinity, limit: Infinity };
    const base = LIMITS[kind]();
    const limit = (await isPremiumUser(userId)) ? base * PREMIUM_MULTIPLIER : base;
    // consume() keeps a plain counter that expires 24 hours after the first use.
    const key = `bounty:ai:${kind}:${userId}`;
    const used = Number(await redis.get(key).catch(() => 0)) || 0;
    const ttl = await redis.pttl(key).catch(() => -1);
    return { left: Math.max(limit - used, 0), limit, resetsInMs: ttl > 0 ? ttl : null };
}

/**
 * Today's AI allowance as card text: requests and images, each with a bar of what is used.
 * Shown on `/ai config`, `/ai limits` and `/settings usage`.
 */
export async function allowanceText(userId) {
    const [text, image] = await Promise.all([quotaLeft(userId, 'text'), quotaLeft(userId, 'image')]);
    const block = (icon, label, q) => {
        if (q.left === Infinity)
            return `${emoji(icon)}  **${label}**  Unlimited`;
        const used = Math.max(q.limit - q.left, 0);
        return [
            `${emoji(icon)}  **${label}**  ${num(q.left)} left of ${num(q.limit)}`,
            bar(used, q.limit, 12),
            `-# ${num(used)} used${q.resetsInMs ? `  ·  resets ${stamp(Date.now() + q.resetsInMs, 'R')}` : ''}`,
        ].join('\n');
    };
    return `${block('sparkle2', 'AI requests today', text)}\n${block('image', 'AI images today', image)}`;
}

/* ---------------------------------------------------------------- memory */
const MEMORY_TURNS = 12;
const MEMORY_TTL = 30 * 60;
/** Premium: three times the memory, kept for three hours instead of thirty minutes. */
const PREMIUM_MEMORY_TURNS = 36;
const PREMIUM_MEMORY_TTL = 3 * 60 * 60;
export const memoryKey = (channelId, userId) => `bounty:ai:conv:${channelId}:${userId ?? 'all'}`;
export async function remembered(key) {
    const raw = await redis.lrange(key, 0, -1).catch(() => []);
    return raw.map((r) => { try { return JSON.parse(r); } catch { return null; } }).filter(Boolean);
}
export async function remember(key, ...turns) {
    // The key ends in the person's id (or "all" in an AI channel, which stays on the normal memory).
    const uid = key.split(':').pop();
    const premium = /^\d{17,20}$/.test(uid) && (isAdmin(uid) || await isPremiumUser(uid).catch(() => false));
    const multi = redis.multi();
    for (const t of turns)
        multi.rpush(key, JSON.stringify({ role: t.role, content: String(t.content).slice(0, 4000) }));
    multi.ltrim(key, -(premium ? PREMIUM_MEMORY_TURNS : MEMORY_TURNS), -1).expire(key, premium ? PREMIUM_MEMORY_TTL : MEMORY_TTL);
    await multi.exec().catch(() => undefined);
}
export const forgetConversation = (key) => redis.del(key).catch(() => undefined);

/** Splits a long answer at line breaks so each piece fits in one message. */
export function chunks(text, size = 1950) {
    const out = [];
    let rest = text;
    while (rest.length > size) {
        let cut = rest.lastIndexOf('\n', size);
        if (cut < size / 2)
            cut = rest.lastIndexOf(' ', size);
        if (cut < size / 2)
            cut = size;
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut).trimStart();
    }
    if (rest)
        out.push(rest);
    return out;
}

/** What a request on the person's own key (core/byok.js) counts as: nothing against bounty's allowance. */
export const OWN_QUOTA = Object.freeze({ ok: true, left: Infinity, limit: Infinity, premium: true, own: true });
export const fmtLeft = (q) => (q.left === Infinity ? 'unlimited' : `${q.left} left today`);
/** "3/40 today", the way the AI cards show usage. */
export const fmtUsed = (q) => (q.left === Infinity ? 'Unlimited' : `${q.limit - q.left}/${q.limit} today`);

/* --------------------------------------------------- requests waiting on a button */
/**
 * When a model is down the card asks "try another?" or "retry". Button ids cannot carry a
 * request, so the request waits here for 15 minutes under a short token.
 */
const PENDING_TTL = 900;
export async function savePending(job) {
    const token = randomBytes(5).toString('hex');
    await redis.set(`bounty:ai:job:${token}`, JSON.stringify(job), 'EX', PENDING_TTL).catch(() => undefined);
    return token;
}
export async function loadPending(token) {
    const raw = await redis.get(`bounty:ai:job:${token}`).catch(() => null);
    try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}
