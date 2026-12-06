/**
 * Ping on join (`,pingonjoin`).
 *
 * When someone joins, bounty mentions them in the channels a server picked (rules, roles, an intro
 * channel) and deletes the mention a few seconds later. The new member gets the notification and a
 * reason to open the channel; nobody else sees a wall of pings.
 *
 * One row per server (schema.joinPings): the channels, the text, how long the mention stays, on or off.
 * The command and the dashboard both save through `save()` here, so the same rules apply to both.
 */
import { ChannelType, Events, PermissionFlagsBits } from 'discord.js';
import { eq } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { forget, remember, TTL } from '../../core/cache.js';
import { logger } from '../../core/logger.js';
import { LIMITS, limit } from '../../core/premium.js';
import { substitute, VARIABLES as GREET_VARIABLES } from './engine.js';

/** Just the mention, when no text is set. */
export const DEFAULT_MESSAGE = '{user}';
export const DEFAULT_DELETE = 3;
/** 0 keeps the mention. A minute is the most: past that it is a welcome message, and `,welcome` does those. */
export const MAX_DELETE = 60;
export const MAX_MESSAGE = 1000;
/** The ping is sent the moment someone joins, before invite tracking has an answer, so those two are left out. */
export const VARIABLES = GREET_VARIABLES.filter(([token]) => token !== '{inviter}' && token !== '{invite.code}');

export class JoinPingError extends Error {
    constructor(message, hint) {
        super(message);
        this.hint = hint;
    }
}

const cacheKey = (guildId) => `bounty:joinping:${guildId}`;
export const invalidate = (guildId) => forget(cacheKey(guildId));

export async function config(guildId) {
    return remember(cacheKey(guildId), TTL.guildConfig, async () => {
        const [row] = await db.select().from(schema.joinPings).where(eq(schema.joinPings.guildId, guildId)).limit(1);
        return row ?? null;
    });
}

export async function save(guildId, patch) {
    // Every per-server table points at guilds(id); the dashboard can save before any command has run here.
    await db.insert(schema.guilds).values({ id: guildId }).onConflictDoNothing();
    await db.insert(schema.joinPings).values({ guildId, ...patch })
        .onConflictDoUpdate({ target: schema.joinPings.guildId, set: { ...patch, updatedAt: new Date() } });
    await invalidate(guildId);
    return config(guildId);
}

export async function reset(guildId) {
    await db.delete(schema.joinPings).where(eq(schema.joinPings.guildId, guildId));
    await invalidate(guildId);
}

const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
/** What bounty is missing to ping in this channel, as words. Empty when it can. */
export function missingIn(guild, channel) {
    const perms = channel?.permissionsFor?.(guild.members.me);
    return [[PermissionFlagsBits.ViewChannel, 'View Channel'], [PermissionFlagsBits.SendMessages, 'Send Messages']]
        .filter(([bit]) => !perms?.has(bit)).map(([, label]) => label);
}

/**
 * Checks a list of channel IDs before it is saved: each one a text channel in this server, no repeats,
 * and no more than the server's plan allows. Returns the cleaned list.
 */
export async function checkChannels(guild, ids) {
    const unique = [...new Set((ids ?? []).map(String))];
    for (const id of unique) {
        const channel = guild.channels.cache.get(id);
        if (!channel || !TEXT.includes(channel.type))
            throw new JoinPingError('Pick text channels from this server.');
    }
    const most = await limit(guild.id, 'joinPingChannels');
    if (unique.length > most) {
        throw new JoinPingError(`${most} ping channels is the limit.`, most < LIMITS.joinPingChannels.premium
            ? `Remove one first, or ping in up to ${LIMITS.joinPingChannels.premium} with Premium (\`/premium buy\`).`
            : 'Remove one first.');
    }
    return unique;
}

/** The message as Discord gets it: the text with its variables filled in, pinging the new member and nobody else. */
export function pingPayload(cfg, member) {
    const text = String(substitute(cfg?.content?.trim() ? cfg.content : DEFAULT_MESSAGE, { member, inviterId: null, code: null })).slice(0, 2000);
    // `plain` sends it as typed (core/v2.js): a ping wrapped in a card would be a lot of card for three seconds.
    return { content: text, allowedMentions: { parse: [], users: [member.id], roles: [] }, plain: true };
}

/**
 * Posts the ping in every channel and books each one's deletion. Returns what happened per channel
 * ({ channelId, ok, reason }), which is what `,pingonjoin test` and the dashboard's test button report.
 */
export async function ping(cfg, member) {
    const guild = member.guild;
    const seconds = Number(cfg.deleteAfter ?? DEFAULT_DELETE);
    const payload = pingPayload(cfg, member);
    return Promise.all((cfg.channelIds ?? []).map(async (channelId) => {
        const channel = guild.channels.cache.get(channelId);
        if (!channel)
            return { channelId, ok: false, reason: 'the channel is gone' };
        const missing = missingIn(guild, channel);
        if (missing.length)
            return { channelId, ok: false, reason: `rival is missing ${missing.join(' and ')} there` };
        try {
            const sent = await channel.send(payload);
            if (seconds > 0)
                setTimeout(() => void sent.delete().catch(() => undefined), seconds * 1000).unref?.();
            return { channelId, ok: true };
        }
        catch (err) {
            return { channelId, ok: false, reason: String(err?.message ?? err).slice(0, 120) };
        }
    }));
}

/* ------------------------------------------------------------------ joins */
/** Recent joins per server. A raid would otherwise turn into hundreds of pings in every channel. */
const recent = new Map();
const BURST = 12;
const BURST_MS = 10_000;
/** True while a server is getting more than twelve joins in ten seconds: pings wait until it calms down. */
export function flooded(guildId, now = Date.now()) {
    const times = (recent.get(guildId) ?? []).filter((t) => now - t < BURST_MS);
    times.push(now);
    recent.set(guildId, times);
    if (recent.size > 5000)
        recent.delete(recent.keys().next().value);
    return times.length > BURST;
}

export async function onJoin(member) {
    if (!member?.guild || member.user?.bot)
        return [];
    const cfg = await config(member.guild.id);
    if (!cfg?.enabled || !cfg.channelIds?.length)
        return [];
    if (flooded(member.guild.id)) {
        logger.info({ guildId: member.guild.id }, 'ping on join: too many joins at once, skipped');
        return [];
    }
    const results = await ping(cfg, member);
    const failed = results.filter((r) => !r.ok);
    if (failed.length)
        logger.info({ guildId: member.guild.id, failed }, 'ping on join: some channels could not be pinged');
    return results;
}

export function attachJoinPings(client) {
    client.on(Events.GuildMemberAdd, (member) => {
        void onJoin(member).catch((err) => logger.warn({ err, guildId: member?.guild?.id }, 'ping on join failed'));
    });
}

/* ------------------------------------------------------------------ tests */
const lastTest = new Map();
/**
 * `,pingonjoin test` and the dashboard's button: pings the person who asked, exactly as a join would.
 * At most once every five seconds per server, so the button can't be held down.
 */
export async function test(guild, member) {
    const cfg = await config(guild.id);
    if (!cfg?.channelIds?.length)
        throw new JoinPingError('No ping channels are set yet.', 'Pick at least one channel first.');
    const now = Date.now();
    if (now - (lastTest.get(guild.id) ?? 0) < 5_000)
        throw new JoinPingError('A test was just sent. Give it a few seconds.');
    lastTest.set(guild.id, now);
    if (lastTest.size > 5000)
        lastTest.delete(lastTest.keys().next().value);
    return { config: cfg, results: await ping(cfg, member) };
}

/** One sentence for what a test did, for the command reply and the dashboard's toast. */
export function describeTest({ config: cfg, results }) {
    const sent = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    const stay = Number(cfg.deleteAfter) > 0 ? `It disappears after ${cfg.deleteAfter} second${Number(cfg.deleteAfter) === 1 ? '' : 's'}.` : 'It stays, because delete-after is off.';
    const lines = [];
    if (sent.length)
        lines.push(`Pinged you in ${sent.map((r) => `<#${r.channelId}>`).join(', ')}. ${stay}`);
    for (const r of failed)
        lines.push(`Could not ping in <#${r.channelId}>: ${r.reason}.`);
    if (!cfg.enabled)
        lines.push('Ping on join is paused, so real joins are not pinged yet.');
    return { sent: sent.length, failed: failed.length, text: lines.join('\n') };
}
