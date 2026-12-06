/**
 * Who is linked to which Roblox account (modules/roverify). A Discord account may link several Roblox accounts; one
 * is its default, and a server can be given a different one (as RoWifi does). Links are only made by the person
 * themselves: through Roblox's own sign-in on rival.cx (the website does the sign-in and tells the bot, signed),
 * or with a code they put in their Roblox profile, which the bot reads back from Roblox. Nobody can link an account
 * for someone else, and nothing here looks a person up by their Roblox account.
 */
import { randomInt } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { redis } from '../../core/cache.js';
import { userById, userByName } from './roblox.js';

export const MAX_ACCOUNTS = 10;
const CODE_TTL_S = 20 * 60;
const codeKey = (discordId) => `bounty:rv:code:${discordId}`;

/** Every account the person linked, default first. */
export async function accountsOf(discordId) {
    const rows = await db.select().from(schema.robloxLinks).where(eq(schema.robloxLinks.discordId, discordId));
    return rows.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || +a.linkedAt - +b.linkedAt);
}
/** Which account counts in this server: the one picked for it, else the default. Null when none is linked. */
export async function accountFor(guildId, discordId) {
    const all = await accountsOf(discordId);
    if (!all.length)
        return null;
    if (guildId) {
        const [pick] = await db.select().from(schema.robloxServerLinks)
            .where(and(eq(schema.robloxServerLinks.guildId, guildId), eq(schema.robloxServerLinks.discordId, discordId))).limit(1);
        const chosen = pick && all.find((a) => a.robloxId === pick.robloxId);
        if (chosen)
            return chosen;
    }
    return all.find((a) => a.isDefault) ?? all[0];
}
/**
 * accountFor for many people at once (update-all): Map(discordId → account), only for people with one linked.
 * Two queries per 500 people instead of two per person.
 */
export async function accountsForMany(guildId, discordIds) {
    const out = new Map();
    for (let i = 0; i < discordIds.length; i += 500) {
        const ids = discordIds.slice(i, i + 500);
        const [rows, picks] = await Promise.all([
            db.select().from(schema.robloxLinks).where(inArray(schema.robloxLinks.discordId, ids)),
            db.select().from(schema.robloxServerLinks).where(and(eq(schema.robloxServerLinks.guildId, guildId), inArray(schema.robloxServerLinks.discordId, ids))),
        ]);
        const byPerson = new Map();
        for (const r of rows)
            (byPerson.get(r.discordId) ?? byPerson.set(r.discordId, []).get(r.discordId)).push(r);
        const pickOf = new Map(picks.map((p) => [p.discordId, p.robloxId]));
        for (const [id, all] of byPerson)
            out.set(id, all.find((a) => a.robloxId === pickOf.get(id)) ?? all.find((a) => a.isDefault) ?? all[0]);
    }
    return out;
}
/** Server picks for a person: [{ guildId, robloxId }]. */
export async function serverPicksOf(discordId) {
    return db.select({ guildId: schema.robloxServerLinks.guildId, robloxId: schema.robloxServerLinks.robloxId })
        .from(schema.robloxServerLinks).where(eq(schema.robloxServerLinks.discordId, discordId));
}

export class LinkError extends Error {
}

/** Adds (or refreshes) a link. The first account becomes the default. Returns the saved row. */
export async function saveLink(discordId, user, method) {
    const mine = await accountsOf(discordId);
    const existing = mine.find((a) => a.robloxId === String(user.id));
    if (!existing && mine.length >= MAX_ACCOUNTS)
        throw new LinkError(`You can link up to ${MAX_ACCOUNTS} Roblox accounts. Unlink one first.`);
    const row = {
        discordId, robloxId: String(user.id), robloxName: String(user.name).slice(0, 40),
        displayName: user.displayName ? String(user.displayName).slice(0, 60) : null,
        isDefault: existing ? existing.isDefault : mine.length === 0, method,
    };
    await db.insert(schema.robloxLinks).values(row).onConflictDoUpdate({
        target: [schema.robloxLinks.discordId, schema.robloxLinks.robloxId],
        set: { robloxName: row.robloxName, displayName: row.displayName, method, linkedAt: new Date() },
    });
    return { ...row, linkedAt: new Date() };
}
export async function setDefault(discordId, robloxId) {
    const mine = await accountsOf(discordId);
    if (!mine.some((a) => a.robloxId === String(robloxId)))
        throw new LinkError('That Roblox account isn\'t linked to you.');
    await db.update(schema.robloxLinks).set({ isDefault: false }).where(eq(schema.robloxLinks.discordId, discordId));
    await db.update(schema.robloxLinks).set({ isDefault: true }).where(and(eq(schema.robloxLinks.discordId, discordId), eq(schema.robloxLinks.robloxId, String(robloxId))));
}
/** Picks the account for one server; null goes back to the default. */
export async function setServerAccount(discordId, guildId, robloxId) {
    const where = and(eq(schema.robloxServerLinks.guildId, guildId), eq(schema.robloxServerLinks.discordId, discordId));
    if (!robloxId) {
        await db.delete(schema.robloxServerLinks).where(where);
        return;
    }
    const mine = await accountsOf(discordId);
    if (!mine.some((a) => a.robloxId === String(robloxId)))
        throw new LinkError('That Roblox account isn\'t linked to you.');
    await db.insert(schema.robloxServerLinks).values({ guildId, discordId, robloxId: String(robloxId) })
        .onConflictDoUpdate({ target: [schema.robloxServerLinks.guildId, schema.robloxServerLinks.discordId], set: { robloxId: String(robloxId) } });
}
export async function unlink(discordId, robloxId) {
    const mine = await accountsOf(discordId);
    const gone = mine.find((a) => a.robloxId === String(robloxId));
    if (!gone)
        throw new LinkError('That Roblox account isn\'t linked to you.');
    await db.delete(schema.robloxLinks).where(and(eq(schema.robloxLinks.discordId, discordId), eq(schema.robloxLinks.robloxId, String(robloxId))));
    await db.delete(schema.robloxServerLinks).where(and(eq(schema.robloxServerLinks.discordId, discordId), eq(schema.robloxServerLinks.robloxId, String(robloxId))));
    // The default went: the oldest one left takes over.
    if (gone.isDefault) {
        const left = mine.filter((a) => a.robloxId !== gone.robloxId);
        if (left[0])
            await setDefault(discordId, left[0].robloxId);
    }
    return gone;
}

/* ------------------------------------------------------------------ the profile code (the way in without Roblox's sign-in) */
const WORDS = ['apple', 'river', 'cloud', 'tiger', 'maple', 'ocean', 'pixel', 'storm', 'lemon', 'piano', 'cedar', 'comet', 'delta', 'ember', 'frost',
    'grape', 'harbor', 'ivory', 'jungle', 'koala', 'lunar', 'mango', 'nectar', 'orbit', 'panda', 'quartz', 'raven', 'sunny', 'tulip', 'velvet', 'willow', 'zebra'];
/** Starts a code check: { code, user }. The person puts the code anywhere in their Roblox profile's About. */
export async function startCode(discordId, username) {
    const user = await userByName(username);
    if (!user)
        throw new LinkError('No Roblox account has that username.');
    const code = Array.from({ length: 5 }, () => WORDS[randomInt(WORDS.length)]).join(' ');
    const row = JSON.stringify({ code, user, at: Date.now() });
    // Kept in this process too, so a code still works while Redis is out of reach (its monthly allowance used up).
    localCodes.set(discordId, { row, until: Date.now() + CODE_TTL_S * 1000 });
    await redis.set(codeKey(discordId), row, 'EX', CODE_TTL_S).catch(() => undefined);
    return { code, user, expiresIn: CODE_TTL_S };
}
const localCodes = new Map();
function localCode(discordId) {
    const hit = localCodes.get(discordId);
    if (hit && hit.until > Date.now())
        return hit.row;
    localCodes.delete(discordId);
    return null;
}
export async function pendingCode(discordId) {
    const raw = (await redis.get(codeKey(discordId)).catch(() => null)) ?? localCode(discordId);
    try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}
/** Reads the profile back from Roblox; links when the code is there. Returns the saved link. */
export async function checkCode(discordId) {
    const pending = await pendingCode(discordId);
    if (!pending)
        throw new LinkError('That code has run out. Start again to get a new one.');
    const user = await userById(pending.user.id, { fresh: true });
    if (!user)
        throw new LinkError('Roblox didn\'t answer for that account. Try again in a moment.');
    const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ');
    if (!norm(user.description).includes(norm(pending.code)))
        throw new LinkError(`The code isn't in **${user.name}**'s About yet. Save it on Roblox, wait a few seconds, then check again.`);
    localCodes.delete(discordId);
    await redis.del(codeKey(discordId)).catch(() => undefined);
    return saveLink(discordId, user, 'code');
}
