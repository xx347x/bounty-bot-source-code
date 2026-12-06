/**
 * Vanity roles: members who put the server's vanity (like `/bounty` or
 * `discord.gg/bounty`) in their custom status get a role, and lose it when
 * they take it out. Optionally bounty thanks them in a channel, says so when
 * they stop, and DMs them.
 *
 * Statuses come from presence updates (the GuildPresences intent, already on
 * for ,spotify). Someone who goes offline shows no status at all, so going
 * offline is never read as "took it out": their role stays until they are
 * back online without it. A quiet sweep every 15 minutes catches anything
 * missed while bounty was restarting; it changes roles but posts nothing.
 */
import { ActivityType, Events } from 'discord.js';
import { eq } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { logger } from '../../core/logger.js';
import { fillBadges } from '../../core/badges.js';

const T = schema.vanityConfigs;
export const DEFAULT_MESSAGE = '{user} is repping **{vanity}**. Thank you! ({count} repping now)';
export const DEFAULT_DM = 'Thanks for repping **{vanity}** in **{server}**! You have the **{role}** role while it is in your status.';
const CONFIG_TTL = 5 * 60_000;
/** One thank-you per person per 6 hours, however often they edit their status. */
const ANNOUNCE_COOLDOWN = 6 * 3_600_000;
const SWEEP_EVERY = 15 * 60_000;

const squash = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, '');
/** Whether a status mentions the vanity, ignoring case and spaces. */
export const mentions = (status, wanted) => Boolean(wanted) && squash(status).includes(squash(wanted));
/** Someone's custom status text, or null when they are offline (and so show none). */
export function statusOf(presence) {
    if (!presence || presence.status === 'offline' || presence.status === 'invisible')
        return null;
    return presence.activities?.find((a) => a.type === ActivityType.Custom)?.state ?? '';
}
export function fillVanity(template, { member, cfg, role }) {
    return fillBadges(template)
        .replace(/\{user\}/gi, `<@${member.id}>`)
        .replace(/\{username\}/gi, member.user?.username ?? '')
        .replace(/\{server\}/gi, member.guild?.name ?? '')
        .replace(/\{vanity\}/gi, cfg.text)
        .replace(/\{role\}/gi, role?.name ?? 'the role')
        .replace(/\{count\}/gi, String(role?.members?.size ?? 0))
        .slice(0, 2000);
}

export class VanityEngine {
    client;
    configs = new Map();
    announced = new Map();
    warned = new Set();
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.PresenceUpdate, (_before, after) => {
            void this.onPresence(after).catch((err) => logger.warn({ err: err?.message, guildId: after?.guild?.id }, 'vanity check failed'));
        });
        const start = () => {
            setTimeout(() => void this.sweepAll(), 60_000).unref?.();
            setInterval(() => void this.sweepAll(), SWEEP_EVERY).unref?.();
        };
        if (this.client.isReady?.())
            start();
        else
            this.client.once(Events.ClientReady, start);
    }
    /** The server's settings, cached briefly: presence updates are frequent and almost always for servers without this on. */
    async config(guildId) {
        const hit = this.configs.get(guildId);
        if (hit && Date.now() - hit.at < CONFIG_TTL)
            return hit.cfg;
        const [cfg] = await db.select().from(T).where(eq(T.guildId, guildId)).limit(1).catch(() => [hit?.cfg]);
        this.configs.set(guildId, { cfg: cfg ?? null, at: Date.now() });
        return cfg ?? null;
    }
    forget(guildId) {
        this.configs.delete(guildId);
    }
    async onPresence(presence) {
        const guild = presence?.guild;
        if (!guild)
            return;
        const cfg = await this.config(guild.id);
        if (!cfg?.enabled || !cfg.roleId)
            return;
        const status = statusOf(presence);
        if (status === null)
            return;
        const member = presence.member ?? await guild.members.fetch(presence.userId).catch(() => null);
        if (!member || member.user.bot)
            return;
        await this.apply(member, cfg, mentions(status, cfg.text), { announce: true });
    }
    /** Gives or takes the role so it matches whether they are repping. Returns 'added', 'removed' or null. */
    async apply(member, cfg, repping, { announce = false } = {}) {
        const guild = member.guild;
        const role = guild.roles.cache.get(cfg.roleId);
        if (!role)
            return null;
        const me = guild.members.me;
        if (role.managed || !me || me.roles.highest.comparePositionTo(role) <= 0) {
            if (!this.warned.has(guild.id)) {
                this.warned.add(guild.id);
                logger.warn({ guildId: guild.id, roleId: role.id }, 'vanity role sits above rival; it cannot be given');
            }
            return null;
        }
        const has = member.roles.cache.has(role.id);
        if (repping && !has) {
            await member.roles.add(role, `Repping ${cfg.text} in their status`);
            if (announce)
                await this.announce(member, cfg, role, 'start');
            return 'added';
        }
        if (!repping && has) {
            await member.roles.remove(role, `Took ${cfg.text} out of their status`);
            if (announce)
                await this.announce(member, cfg, role, 'stop');
            return 'removed';
        }
        return null;
    }
    /** Posts the thank-you (or the goodbye) and the DM. Never throws. */
    async announce(member, cfg, role, kind) {
        const key = `${member.guild.id}:${member.id}:${kind}`;
        if (Date.now() - (this.announced.get(key) ?? 0) < ANNOUNCE_COOLDOWN)
            return;
        this.announced.set(key, Date.now());
        if (this.announced.size > 5000)
            this.announced.delete(this.announced.keys().next().value);
        const template = kind === 'start' ? (cfg.message ?? DEFAULT_MESSAGE) : cfg.leaveMessage;
        const channel = cfg.channelId ? member.guild.channels.cache.get(cfg.channelId) : null;
        if (template && channel?.isTextBased?.()) {
            await channel.send({ content: fillVanity(template, { member, cfg, role }), plain: true, allowedMentions: { users: [member.id] } })
                .catch((err) => logger.warn({ err: err?.message, guildId: member.guild.id }, 'vanity message could not be posted'));
        }
        if (kind === 'start' && cfg.dm)
            await member.send({ content: fillVanity(DEFAULT_DM, { member, cfg, role }), plain: true }).catch(() => undefined);
    }
    /** Brings one server's roles in line with who is repping right now, without posting anything. */
    async sweep(guild, cfg) {
        let added = 0;
        let removed = 0;
        for (const presence of guild.presences.cache.values()) {
            const status = statusOf(presence);
            if (status === null)
                continue;
            const member = guild.members.cache.get(presence.userId);
            if (!member || member.user.bot)
                continue;
            const done = await this.apply(member, cfg, mentions(status, cfg.text)).catch(() => null);
            if (done === 'added')
                added += 1;
            if (done === 'removed')
                removed += 1;
        }
        return { added, removed };
    }
    async sweepAll() {
        const rows = await db.select().from(T).where(eq(T.enabled, true)).catch(() => []);
        for (const cfg of rows) {
            const guild = this.client.guilds.cache.get(cfg.guildId);
            if (!guild || !cfg.roleId)
                continue;
            this.configs.set(cfg.guildId, { cfg, at: Date.now() });
            const { added, removed } = await this.sweep(guild, cfg).catch(() => ({ added: 0, removed: 0 }));
            if (added || removed)
                logger.info({ guildId: guild.id, added, removed }, 'vanity roles brought up to date');
        }
    }
}
