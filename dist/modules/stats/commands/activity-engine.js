/**
 * Activity tracking.
 *
 * Counts messages, reactions, voice time and membership changes so the
 * activity cards have something to draw.
 *
 * Everything is buffered in memory and flushed on a timer rather than written
 * per event. A busy server produces several messages a second; a write each
 * time would swamp Postgres and, on a small host, the bot with it. Fifteen
 * seconds of buffering turns thousands of writes into one.
 *
 * Voice is different again: it is a duration, not an event, so sessions are
 * held open and topped up every five minutes. That way a restart loses at
 * most five minutes of someone's call rather than the whole thing.
 */
import { Events, PermissionFlagsBits, } from 'discord.js';
import { and, eq, gte, sql } from 'drizzle-orm';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';
const FLUSH_MS = 15_000;
const VOICE_TOPUP_MS = 5 * 60_000;
/** 100 messages a page, so this caps any one channel at 10,000 messages. */
const MAX_PAGES_PER_CHANNEL = 100;
/** Today in the server's own reckoning, as a plain YYYY-MM-DD. */
const today = () => new Date().toISOString().slice(0, 10);
export class ActivityEngine {
    client;
    /** guild|channel|user|day → count */
    messages = new Map();
    /** guild|user|day → count */
    reactions = new Map();
    /** guild|day|hour (UTC) → count, for the busiest hour */
    hours = new Map();
    memberEvents = [];
    /** userId → open voice session */
    voice = new Map();
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.MessageCreate, (message) => {
            if (!message.inGuild() || message.author.bot)
                return;
            this.bump(this.messages, `${message.guildId}|${message.channelId}|${message.author.id}|${today()}`);
            this.bump(this.hours, `${message.guildId}|${today()}|${new Date().getUTCHours()}`);
        });
        this.client.on(Events.MessageReactionAdd, (_reaction, user) => {
            if (user.bot)
                return;
            const guildId = _reaction.message.guildId;
            if (!guildId)
                return;
            this.bump(this.reactions, `${guildId}|${user.id}|${today()}`);
        });
        this.client.on(Events.GuildMemberAdd, (member) => {
            if (member.user.bot)
                return;
            this.memberEvents.push({ guildId: member.guild.id, userId: member.id, eventType: 'join', day: today() });
        });
        this.client.on(Events.GuildMemberRemove, (member) => {
            if (member.user.bot)
                return;
            this.memberEvents.push({ guildId: member.guild.id, userId: member.id, eventType: 'leave', day: today() });
        });
        this.client.on(Events.VoiceStateUpdate, (before, after) => this.onVoice(before, after));
        this.client.once('clientReady', () => {
            setInterval(() => void this.flush().catch((err) => logger.warn({ err }, 'activity flush failed')), FLUSH_MS).unref();
            setInterval(() => void this.topUpVoice().catch(() => undefined), VOICE_TOPUP_MS).unref();
        });
    }
    bump(map, key) {
        map.set(key, (map.get(key) ?? 0) + 1);
    }
    onVoice(before, after) {
        const member = after.member ?? before.member;
        if (!member || member.user.bot)
            return;
        const left = before.channelId && before.channelId !== after.channelId;
        const joined = after.channelId && after.channelId !== before.channelId;
        if (left) {
            const session = this.voice.get(member.id);
            this.voice.delete(member.id);
            if (session) {
                const seconds = Math.floor((Date.now() - session.since) / 1000);
                void this.addVoice(session.guildId, member.id, seconds, session.channelId, (session.total ?? 0) + seconds).catch(() => undefined);
            }
        }
        if (joined) {
            // Time in the AFK channel is not activity.
            if (after.guild.afkChannelId && after.channelId === after.guild.afkChannelId)
                return;
            this.voice.set(member.id, { guildId: after.guild.id, channelId: after.channelId, since: Date.now() });
        }
    }
    /** `stretch` is how long the whole sitting has lasted so far (a long call is credited in pieces), for the longest session. */
    async addVoice(guildId, userId, seconds, channelId = null, stretch = seconds) {
        if (seconds <= 0)
            return;
        const longest = Math.max(0, Math.floor(stretch));
        await db.insert(schema.activityVoice)
            .values({ guildId, userId, day: today(), seconds, longest })
            .onConflictDoUpdate({
            target: [schema.activityVoice.guildId, schema.activityVoice.userId, schema.activityVoice.day],
            set: { seconds: sql `${schema.activityVoice.seconds} + ${seconds}`, longest: sql `greatest(${schema.activityVoice.longest}, ${longest})` },
        })
            .catch(() => undefined);
        // The same time against the channel it was spent in, for the top voice channels.
        if (!channelId)
            return;
        const C = schema.activityVoiceChannels;
        await db.insert(C)
            .values({ guildId, channelId, day: today(), seconds })
            .onConflictDoUpdate({ target: [C.guildId, C.channelId, C.day], set: { seconds: sql `${C.seconds} + ${seconds}` } })
            .catch(() => undefined);
    }
    /** Credits open sessions so a long call is not lost to a restart. */
    async topUpVoice() {
        const now = Date.now();
        for (const [userId, session] of this.voice) {
            const seconds = Math.floor((now - session.since) / 1000);
            if (seconds <= 0)
                continue;
            session.total = (session.total ?? 0) + seconds;
            await this.addVoice(session.guildId, userId, seconds, session.channelId, session.total);
            session.since = now;
        }
    }
    async flush() {
        if (this.messages.size) {
            const rows = [...this.messages.entries()].map(([key, count]) => {
                const [guildId, channelId, userId, day] = key.split('|');
                return { guildId, channelId, userId, day, count };
            });
            this.messages.clear();
            await db.insert(schema.activityMessages).values(rows)
                .onConflictDoUpdate({
                target: [schema.activityMessages.guildId, schema.activityMessages.channelId,
                    schema.activityMessages.userId, schema.activityMessages.day],
                set: { count: sql `${schema.activityMessages.count} + excluded.count` },
            })
                // For the live count on rival.cx/stats (modules/stats/live.js).
                .then(() => import('../live.js').then((m) => m.noteWritten('messages', rows.reduce((n, r) => n + r.count, 0))).catch(() => undefined))
                .catch((err) => logger.warn({ err }, 'message counters lost'));
        }
        if (this.hours.size) {
            const rows = [...this.hours.entries()].map(([key, count]) => {
                const [guildId, day, hour] = key.split('|');
                return { guildId, day, hour: Number(hour), count };
            });
            this.hours.clear();
            const H = schema.activityHours;
            await db.insert(H).values(rows)
                .onConflictDoUpdate({ target: [H.guildId, H.day, H.hour], set: { count: sql `${H.count} + excluded.count` } })
                .catch((err) => logger.warn({ err }, 'hour counters lost'));
        }
        if (this.reactions.size) {
            const rows = [...this.reactions.entries()].map(([key, count]) => {
                const [guildId, userId, day] = key.split('|');
                return { guildId, userId, day, count };
            });
            this.reactions.clear();
            await db.insert(schema.activityReactions).values(rows)
                .onConflictDoUpdate({
                target: [schema.activityReactions.guildId, schema.activityReactions.userId, schema.activityReactions.day],
                set: { count: sql `${schema.activityReactions.count} + excluded.count` },
            })
                .catch((err) => logger.warn({ err }, 'reaction counters lost'));
        }
        if (this.memberEvents.length) {
            const events = this.memberEvents.splice(0, this.memberEvents.length);
            await db.insert(schema.activityMembers).values(events)
                .catch(() => {
                // Put them back rather than lose them; the next flush retries.
                this.memberEvents.unshift(...events);
            });
        }
    }
    /** Guilds with a backfill in progress, so two cannot run at once. */
    backfilling = new Set();
    isBackfilling(guildId) {
        return this.backfilling.has(guildId);
    }
    /**
     * Rebuilds message and join history from what Discord still holds.
     *
     * Double counting is the whole difficulty. The live tracker has been
     * counting since the bot started, and history includes those same messages.
     * So this flushes the live buffer, wipes the window, then recounts it from
     * history up to the moment it began — the live tracker keeps everything
     * after that moment, and nothing is counted twice.
     *
     * Voice and leaves cannot be recovered; Discord keeps no record of either.
     */
    async backfill(guild, days, onProgress) {
        if (this.backfilling.has(guild.id))
            throw new Error('already running');
        this.backfilling.add(guild.id);
        try {
            // Anything counted so far goes to the database first, so the wipe below
            // takes it and the recount replaces it — rather than it landing after.
            await this.flush();
            const startedAt = Date.now();
            const cutoff = startedAt - days * 86_400_000;
            const cutoffDay = new Date(cutoff).toISOString().slice(0, 10);
            await db.delete(schema.activityMessages).where(and(eq(schema.activityMessages.guildId, guild.id), gte(schema.activityMessages.day, cutoffDay)));
            await db.delete(schema.activityHours).where(and(eq(schema.activityHours.guildId, guild.id), gte(schema.activityHours.day, cutoffDay))).catch(() => undefined);
            const hourCounts = new Map();
            const me = guild.members.me;
            const channels = [...guild.channels.cache.values()].filter((c) => c.isTextBased() && !c.isThread()
                && c.permissionsFor(me)?.has([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.ReadMessageHistory,
                ]));
            const counts = new Map();
            let counted = 0;
            let skipped = 0;
            for (const [i, channel] of channels.entries()) {
                let before;
                let pages = 0;
                // Page backwards until the window ends or the channel runs out.
                // Capped per channel so one enormous channel cannot stall the rest.
                while (pages < MAX_PAGES_PER_CHANNEL) {
                    const batch = await channel.messages
                        .fetch({ limit: 100, before }).catch(() => null);
                    if (!batch?.size)
                        break;
                    let reachedCutoff = false;
                    for (const message of batch.values()) {
                        if (message.createdTimestamp < cutoff) {
                            reachedCutoff = true;
                            continue;
                        }
                        // The live tracker owns everything from here on.
                        if (message.createdTimestamp >= startedAt)
                            continue;
                        if (message.author.bot)
                            continue;
                        const day = new Date(message.createdTimestamp).toISOString().slice(0, 10);
                        const key = `${guild.id}|${channel.id}|${message.author.id}|${day}`;
                        counts.set(key, (counts.get(key) ?? 0) + 1);
                        const hk = `${guild.id}|${day}|${new Date(message.createdTimestamp).getUTCHours()}`;
                        hourCounts.set(hk, (hourCounts.get(hk) ?? 0) + 1);
                        counted += 1;
                    }
                    before = batch.last()?.id;
                    pages += 1;
                    if (reachedCutoff)
                        break;
                }
                if (pages >= MAX_PAGES_PER_CHANNEL)
                    skipped += 1;
                onProgress?.(i + 1, channels.length, counted);
            }
            // Written in chunks: one statement with fifty thousand rows is fragile.
            const rows = [...counts.entries()].map(([key, count]) => {
                const [guildId, channelId, userId, day] = key.split('|');
                return { guildId, channelId, userId, day, count };
            });
            for (let i = 0; i < rows.length; i += 500) {
                await db.insert(schema.activityMessages).values(rows.slice(i, i + 500))
                    .onConflictDoUpdate({
                    target: [schema.activityMessages.guildId, schema.activityMessages.channelId,
                        schema.activityMessages.userId, schema.activityMessages.day],
                    set: { count: sql `${schema.activityMessages.count} + excluded.count` },
                });
            }
            const hourRows = [...hourCounts.entries()].map(([key, count]) => {
                const [guildId, day, hour] = key.split('|');
                return { guildId, day, hour: Number(hour), count };
            });
            for (let i = 0; i < hourRows.length; i += 500) {
                const H = schema.activityHours;
                await db.insert(H).values(hourRows.slice(i, i + 500))
                    .onConflictDoUpdate({ target: [H.guildId, H.day, H.hour], set: { count: sql `${H.count} + excluded.count` } })
                    .catch(() => undefined);
            }
            // Joins come from the member list: joinedAt survives, leaves do not.
            const joins = await this.backfillJoins(guild, cutoff, startedAt);
            logger.info({ guildId: guild.id, counted, joins, channels: channels.length }, 'activity backfilled');
            return { messages: counted, joins, channels: channels.length, skipped };
        }
        finally {
            this.backfilling.delete(guild.id);
        }
    }
    async backfillJoins(guild, cutoff, startedAt) {
        const members = await guild.members.fetch().catch(() => null);
        if (!members)
            return 0;
        const cutoffDay = new Date(cutoff).toISOString().slice(0, 10);
        // Replace, not add: joins already recorded live would otherwise double up.
        await db.delete(schema.activityMembers).where(and(eq(schema.activityMembers.guildId, guild.id), eq(schema.activityMembers.eventType, 'join'), gte(schema.activityMembers.day, cutoffDay)));
        const events = [...members.values()]
            .filter((m) => !m.user.bot && m.joinedTimestamp
            && m.joinedTimestamp >= cutoff && m.joinedTimestamp < startedAt)
            .map((m) => ({
            guildId: guild.id,
            userId: m.id,
            eventType: 'join',
            day: new Date(m.joinedTimestamp).toISOString().slice(0, 10),
        }));
        for (let i = 0; i < events.length; i += 500) {
            await db.insert(schema.activityMembers).values(events.slice(i, i + 500));
        }
        return events.length;
    }
    /** Called on shutdown so the last few seconds are not thrown away. */
    async drain() {
        await this.topUpVoice().catch(() => undefined);
        this.voice.clear();
        await this.flush().catch(() => undefined);
    }
}
//# sourceMappingURL=activity-engine.js.map