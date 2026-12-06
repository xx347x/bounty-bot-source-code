/**
 * Liked Songs: what someone saved with the like button on the player (+ in a circle, a green tick once
 * saved). Kept per person, across every server, newest first. `music liked` shows them and plays them.
 */
import { and, count, desc, eq } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';

const t = schema.musicLikes;
/** The most one person can keep; past this the oldest are let go when a new one is added. */
export const LIKED_MAX = 500;

/** What a track looks like in the list: the catalogue title and artist when they were found, the cover. */
export function likeRowOf(track) {
    const info = track?.info ?? {};
    return {
        uri: String(info.uri ?? '').slice(0, 1000),
        title: String(track?.catalog?.title || info.title || 'Unknown').slice(0, 200),
        artist: String(track?.catalog?.artist || info.author || 'Unknown').replace(/\s*-\s*Topic$/i, '').slice(0, 200),
        artwork: track?.cover || info.artworkUrl || null,
        lengthMs: info.isStream ? null : Number.isFinite(info.length) ? Math.round(info.length) : null,
        explicit: Boolean(track?.explicit),
    };
}

export async function isLiked(userId, uri) {
    if (!uri)
        return false;
    const rows = await db.select({ id: t.id }).from(t).where(and(eq(t.userId, userId), eq(t.uri, uri))).limit(1);
    return rows.length > 0;
}

/** Adds the song, or takes it off when it is already there. Returns true when it is liked afterwards. */
export async function toggleLike(userId, track) {
    const row = likeRowOf(track);
    if (!row.uri)
        throw new Error('This song has no link to save.');
    const removed = await db.delete(t).where(and(eq(t.userId, userId), eq(t.uri, row.uri))).returning({ id: t.id });
    if (removed.length)
        return false;
    await db.insert(t).values({ userId, ...row }).onConflictDoNothing();
    // Keep the list to LIKED_MAX: the oldest beyond that go.
    const [{ n }] = await db.select({ n: count() }).from(t).where(eq(t.userId, userId));
    if (n > LIKED_MAX) {
        const extra = await db.select({ id: t.id }).from(t).where(eq(t.userId, userId)).orderBy(t.addedAt).limit(n - LIKED_MAX);
        for (const r of extra)
            await db.delete(t).where(eq(t.id, r.id));
    }
    return true;
}

export async function likedCount(userId) {
    const [{ n }] = await db.select({ n: count() }).from(t).where(eq(t.userId, userId));
    return Number(n) || 0;
}

/** One page of someone's Liked Songs, newest first. */
export async function likedPage(userId, page = 0, size = 5) {
    return db.select().from(t).where(eq(t.userId, userId)).orderBy(desc(t.addedAt), desc(t.id)).limit(size).offset(page * size);
}

/** Every liked song (up to `limit`), newest first, for playing them. */
export async function likedAll(userId, limit = 100) {
    return db.select().from(t).where(eq(t.userId, userId)).orderBy(desc(t.addedAt), desc(t.id)).limit(limit);
}
