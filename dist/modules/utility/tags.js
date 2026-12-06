/**
 * Tags: a server's saved text.
 *
 * Staff save a tag once (`,tag create rules Read #rules first`), and anyone
 * posts it by typing `,rules` (or `,tag rules`). The text goes out exactly as
 * written, not as a card, and never pings anyone.
 *
 * `,rules` works because the message handler asks here when no command
 * matched (see events/messageCreate.js). A small in-memory list of each
 * server's tag names keeps that from costing a database query per message.
 */
import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { logger } from '../../core/logger.js';
import { fillBadges } from '../../core/badges.js';

const T = schema.tags;
export const MAX_TAGS = 200;
export const NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
/** guildId → { names: Set, at }, refreshed every few minutes or on any change. */
const names = new Map();
const NAMES_TTL = 5 * 60_000;

export const tagKey = (name) => String(name ?? '').toLowerCase();
export async function findTag(guildId, name) {
    const [row] = await db.select().from(T).where(and(eq(T.guildId, guildId), eq(T.name, tagKey(name)))).limit(1);
    return row ?? null;
}
export const tagsOf = (guildId) => db.select().from(T).where(eq(T.guildId, guildId)).orderBy(T.name);
export function forgetNames(guildId) {
    names.delete(guildId);
}
async function namesOf(guildId) {
    const cached = names.get(guildId);
    if (cached && Date.now() - cached.at < NAMES_TTL)
        return cached.names;
    const rows = await db.select({ name: T.name }).from(T).where(eq(T.guildId, guildId));
    const fresh = { names: new Set(rows.map((r) => r.name)), at: Date.now() };
    names.set(guildId, fresh);
    return fresh.names;
}
/**
 * The text with its placeholders filled: {user} (a mention that does not
 * ping), {username}, {server}, {channel} and {args} (whatever was typed after
 * the tag's name).
 */
export function fillTag(content, { user, guild, channel, args = '' }) {
    return fillBadges(content)
        .replace(/\{user\}/gi, user ? `<@${user.id}>` : '')
        .replace(/\{username\}/gi, user?.username ?? '')
        .replace(/\{server\}/gi, guild?.name ?? '')
        .replace(/\{channel\}/gi, channel ? `<#${channel.id}>` : '')
        .replace(/\{args\}/gi, args)
        .slice(0, 2000);
}
/** The message body for posting a tag: plain text, exactly as saved, pinging nobody. */
export const tagMessage = (content) => ({ content, plain: true, allowedMentions: { parse: [], repliedUser: false } });
export async function countUse(id) {
    await db.update(T).set({ uses: sql`${T.uses} + 1` }).where(eq(T.id, id)).catch(() => undefined);
}
/**
 * `,rules` when no command is called that: posts the server's "rules" tag, if
 * it has one. Returns true when it answered. Never throws: a database outage
 * just means no tag.
 */
export async function answerWithTag(message, body) {
    try {
        const [word, ...rest] = body.trim().split(/\s+/);
        const name = tagKey(word);
        if (!NAME.test(name) || !(await namesOf(message.guildId)).has(name))
            return false;
        const tag = await findTag(message.guildId, name);
        if (!tag) {
            forgetNames(message.guildId);
            return false;
        }
        await message.reply(tagMessage(fillTag(tag.content, { user: message.author, guild: message.guild, channel: message.channel, args: rest.join(' ') })));
        void countUse(tag.id);
        return true;
    }
    catch (err) {
        logger.debug({ err: err?.message, guildId: message.guildId }, 'tag lookup skipped');
        return false;
    }
}
