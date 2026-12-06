/**
 * Helper storage: the per-server config, the state of each forum post the helper
 * looks after, and suggestion votes.
 *
 * Everything is kept in memory as well as Postgres, so a database outage never
 * stops the helper answering; it just forgets on restart until the database is back.
 */
import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { logger } from '../../core/logger.js';

/** What a server starts with. Every field the panel can change lives here. */
export const DEFAULTS = Object.freeze({
    enabled: true,
    supportForums: [],
    suggestionForums: [],
    staffRoleId: null,
    // Support
    ai: true,
    commandCards: true,
    statusCard: true,
    shareCode: true,
    closeOnSolved: true,
    staffTakeover: true,
    opOnly: true,
    maxBroken: 2,
    maxTurns: 8,
    docsUrl: null,
    model: null,
    knowledge: '',
    instructions: '',
    solvedTag: 'Solved',
    knownTag: 'Known issue',
    staffTag: 'Needs staff',
    // Suggestions
    renameSuggestions: true,
    suggestionStatus: true,
    bannerUrl: null,
    counter: 0,
});

/** Toggles shown in the panel's feature menu: key → label, description. */
export const TOGGLES = [
    ['ai', 'AI answers', 'Answer new support posts and replies with AI'],
    ['commandCards', 'Command cards', 'Show the matching command under an answer'],
    ['statusCard', 'Status card', 'Show live bot status when someone reports an outage'],
    ['shareCode', 'Share code button', 'Let the poster paste a long script or error'],
    ['closeOnSolved', 'Close when solved', 'Lock and archive a post once it is marked solved'],
    ['staffTakeover', 'Staff takeover', 'Go quiet in a post as soon as staff reply in it'],
    ['opOnly', 'Original poster only', 'Only answer the person who opened the post'],
    ['renameSuggestions', 'Number suggestions', 'Rename suggestion posts to "[#12] title"'],
    ['suggestionStatus', 'Suggestion status menu', 'Staff menu to approve, deny or mark suggestions'],
];

const configs = new Map();
const merge = (raw) => ({ ...DEFAULTS, ...(raw ?? {}) });

export async function getConfig(guildId) {
    if (configs.has(guildId))
        return configs.get(guildId);
    let config = merge(null);
    try {
        const [row] = await db.select().from(schema.helperConfigs).where(eq(schema.helperConfigs.guildId, guildId)).limit(1);
        config = merge(row?.config);
    }
    catch (err) {
        logger.debug({ err: err?.message }, 'helper config read failed; using defaults');
    }
    configs.set(guildId, config);
    return config;
}

/** Shallow patch; returns the new config. */
export async function saveConfig(guildId, patch) {
    const next = merge({ ...(await getConfig(guildId)), ...patch });
    configs.set(guildId, next);
    try {
        await db.insert(schema.helperConfigs).values({ guildId, config: next, updatedAt: new Date() })
            .onConflictDoUpdate({ target: schema.helperConfigs.guildId, set: { config: next, updatedAt: new Date() } });
    }
    catch (err) {
        logger.warn({ err: err?.message }, 'helper config not saved to the database (kept until restart)');
    }
    return next;
}

export async function resetConfig(guildId) {
    const counter = (await getConfig(guildId)).counter;
    configs.delete(guildId);
    return saveConfig(guildId, { ...DEFAULTS, counter });
}

/** Next suggestion number for this server. */
export async function nextSuggestionNumber(guildId) {
    const config = await getConfig(guildId);
    const n = (Number(config.counter) || 0) + 1;
    await saveConfig(guildId, { counter: n });
    return n;
}

/* ----------------------------------------------------------- thread state */
const threads = new Map();
const FRESH = { kind: 'support', mode: 'bot', turns: 0, broken: 0, solved: false, claimedBy: null, uid: null, status: null };

export async function getThread(threadId) {
    if (threads.has(threadId))
        return threads.get(threadId);
    let state = null;
    try {
        const [row] = await db.select().from(schema.helperThreads).where(eq(schema.helperThreads.threadId, threadId)).limit(1);
        if (row)
            state = { kind: row.kind, mode: row.mode, turns: row.turns, broken: row.broken, solved: row.solved, claimedBy: row.claimedBy, uid: row.uid, status: row.status, guildId: row.guildId };
    }
    catch { /* memory only */ }
    if (state)
        threads.set(threadId, state);
    return state;
}

export async function setThread(threadId, guildId, patch) {
    const next = { ...FRESH, ...(threads.get(threadId) ?? (await getThread(threadId)) ?? {}), ...patch, guildId };
    threads.set(threadId, next);
    if (threads.size > 5000)
        threads.delete(threads.keys().next().value);
    const row = { kind: next.kind, mode: next.mode, turns: next.turns, broken: next.broken, solved: next.solved, claimedBy: next.claimedBy, uid: next.uid, status: next.status, updatedAt: new Date() };
    try {
        await db.insert(schema.helperThreads).values({ threadId, guildId, ...row })
            .onConflictDoUpdate({ target: schema.helperThreads.threadId, set: row });
    }
    catch (err) {
        logger.debug({ err: err?.message }, 'helper thread state not saved');
    }
    return next;
}

/* ------------------------------------------------------------------ votes */
const memoryVotes = new Map();

/**
 * Casts (or takes back) a vote. Pressing the same arrow again removes the vote,
 * pressing the other one switches it. Returns { up, down, mine }.
 */
export async function vote(threadId, userId, value) {
    try {
        const [existing] = await db.select().from(schema.helperVotes)
            .where(and(eq(schema.helperVotes.threadId, threadId), eq(schema.helperVotes.userId, userId))).limit(1);
        let mine = value;
        if (existing?.vote === value) {
            await db.delete(schema.helperVotes).where(and(eq(schema.helperVotes.threadId, threadId), eq(schema.helperVotes.userId, userId)));
            mine = 0;
        }
        else {
            await db.insert(schema.helperVotes).values({ threadId, userId, vote: value })
                .onConflictDoUpdate({ target: [schema.helperVotes.threadId, schema.helperVotes.userId], set: { vote: value } });
        }
        const [counts] = await db.select({
            up: sql`count(*) filter (where ${schema.helperVotes.vote} = 1)`,
            down: sql`count(*) filter (where ${schema.helperVotes.vote} = -1)`,
        }).from(schema.helperVotes).where(eq(schema.helperVotes.threadId, threadId));
        return { up: Number(counts?.up ?? 0), down: Number(counts?.down ?? 0), mine };
    }
    catch {
        // Database out: count in memory so the buttons still work.
        const votes = memoryVotes.get(threadId) ?? new Map();
        memoryVotes.set(threadId, votes);
        const mine = votes.get(userId) === value ? 0 : value;
        if (mine)
            votes.set(userId, mine);
        else
            votes.delete(userId);
        const all = [...votes.values()];
        return { up: all.filter((v) => v === 1).length, down: all.filter((v) => v === -1).length, mine };
    }
}

/** Current vote counts for a suggestion. */
export async function countVotes(threadId) {
    try {
        const [counts] = await db.select({
            up: sql`count(*) filter (where ${schema.helperVotes.vote} = 1)`,
            down: sql`count(*) filter (where ${schema.helperVotes.vote} = -1)`,
        }).from(schema.helperVotes).where(eq(schema.helperVotes.threadId, threadId));
        return { up: Number(counts?.up ?? 0), down: Number(counts?.down ?? 0) };
    }
    catch {
        const all = [...(memoryVotes.get(threadId)?.values() ?? [])];
        return { up: all.filter((v) => v === 1).length, down: all.filter((v) => v === -1).length };
    }
}
