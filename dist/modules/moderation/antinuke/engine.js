/**
 * Antinuke and the nuke shield.
 *
 * Everything starts from Discord's audit log as it is written (GUILD_AUDIT_LOG_ENTRY_CREATE, which needs
 * the Guild Moderation intent and View Audit Log). Before 5.49.0 bounty looked the audit log up after each
 * event, which raced Discord writing it, so a bot added or a ban often had nobody to blame; and a limit of
 * 1 needed two actions to trip. Both are gone.
 *
 * Two layers:
 *
 *   The rules (opt-in, `,antinuke setup`). "N of this action by one person inside the window": channel and
 *   role deletes, creates and edits, dangerous permissions, bans, kicks, prunes, bots added, webhooks,
 *   emoji deletes, server name and icon, integrations, AutoMod switched off and @everyone pings. Some are
 *   undone on the spot (a role given Administrator gets its old permissions back, a renamed server gets its
 *   name back, an added bot is removed); all of them punish at the limit.
 *
 *   The nuke shield (on for every server, opt-out). It only acts on something that is plainly a nuke:
 *   one person deleting 5 channels or 5 roles in a minute, making 10 channels, banning or kicking 10
 *   people, making 5 webhooks, or 10 @everyone pings landing in one channel (the server's own number).
 *   Verified bots need three times as much. Then it stops whoever did it, cleans up what they made (spam
 *   channels, webhooks, the pings) and puts back what they deleted: roles first, then categories and
 *   channels with their permissions, then people's roles. The owner gets a DM saying what happened, with a
 *   button to give back the roles of anyone it stripped. Deleted messages cannot be put back by anyone.
 *
 * Trusted (never punished, never undone): the owner, the trusted admins, anyone or any role on the exempt
 * list, and bounty itself. Other bots are not trusted unless exempted, as with Wick.
 */
import { ActionRowBuilder, AuditLogEvent, ButtonBuilder, ButtonStyle, Events, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { cid } from '../../../core/client.js';
import { buildEmbed } from '../../../core/branding.js';
import { consume, redis } from '../../../core/cache.js';
import { emoji } from '../../../core/emoji.js';
import { logger } from '../../../core/logger.js';
import { configOf, dangerousIn, isTrusted, limitOf, PUNISHMENTS, RULE, ruleForAction } from './config.js';
import * as snaps from './snapshots.js';

export const FIX = 'anfix';
const MINUTE = 60_000;
const KEEP_MS = 10 * MINUTE;
/** What the shield calls a nuke, per person per minute. Verified bots need three times as much. */
export const SHIELD = { channelDelete: 5, roleDelete: 5, channelCreate: 10, removals: 10, webhooks: 5, guildDeletes: 8 };
const pause = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });
const A = (name) => AuditLogEvent[name];

export class AntinukeEngine {
    client;
    /** guildId → { events: [], channels: Map, roles: Map, pings: [] }: the last ten minutes, in memory. */
    recent = new Map();
    /** guildId → the nuke being dealt with. */
    incidents = new Map();
    constructor(client) {
        this.client = client;
    }
    state(guildId) {
        let s = this.recent.get(guildId);
        if (!s) {
            s = { events: [], channels: new Map(), roles: new Map(), pings: [] };
            this.recent.set(guildId, s);
        }
        const cut = Date.now() - KEEP_MS;
        if (s.events.length > 50 && s.events[0].t < cut)
            s.events = s.events.filter((e) => e.t >= cut);
        if (s.pings.length > 50 && s.pings[0].t < cut)
            s.pings = s.pings.filter((p) => p.t >= cut);
        for (const map of [s.channels, s.roles])
            for (const [id, d] of map)
                if (d.t < cut)
                    map.delete(id);
        return s;
    }
    attach() {
        const safe = (what, fn) => (...args) => void Promise.resolve(fn(...args)).catch((err) => logger.warn({ err }, `antinuke: ${what} failed`));
        this.client.on(Events.GuildAuditLogEntryCreate, safe('audit entry', (entry, guild) => this.onAudit(entry, guild)));
        this.client.on(Events.ChannelDelete, safe('channel delete', (channel) => this.onChannelDelete(channel)));
        this.client.on(Events.GuildRoleDelete, safe('role delete', (role) => this.onRoleDelete(role)));
        this.client.on(Events.MessageCreate, safe('ping check', (message) => this.onMessage(message)));
        // A copy of every server bounty joins, so there is something to rebuild from from day one.
        this.client.on(Events.GuildCreate, safe('first copy', async (guild) => { await pause(20_000); await snaps.take(guild, 'joined'); }));
        snaps.startSchedule(this.client);
        this.registerButtons();
    }

    /* ------------------------------------------------------------- watching */
    async onChannelDelete(channel) {
        if (!channel.guild)
            return;
        const s = this.state(channel.guild.id);
        const seen = s.events.find((e) => e.action === A('ChannelDelete') && e.target === channel.id);
        s.channels.set(channel.id, { data: snaps.channelData(channel), t: Date.now(), actor: seen?.actor ?? null });
    }
    async onRoleDelete(role) {
        const guild = role.guild;
        if (!guild)
            return;
        const s = this.state(guild.id);
        // discord.js leaves the role id on cached members, so who had it can still be read here.
        const members = [...guild.members.cache.values()].filter((m) => m._roles?.includes?.(role.id)).map((m) => m.id);
        const seen = s.events.find((e) => e.action === A('RoleDelete') && e.target === role.id);
        s.roles.set(role.id, { data: snaps.roleData(role), members, t: Date.now(), actor: seen?.actor ?? null });
    }
    /** The rule an audit entry falls under, looking inside the ones that need it. */
    ruleOf(entry, guild) {
        const changes = entry.changes ?? [];
        if (entry.action === A('RoleUpdate')) {
            const perms = changes.find((c) => c.key === 'permissions');
            if (perms && dangerousIn(perms.new) & ~BigInt(perms.old ?? 0))
                return 'dangerous_perms';
            return 'role_update';
        }
        if (entry.action === A('MemberRoleUpdate')) {
            const added = changes.filter((c) => c.key === '$add').flatMap((c) => c.new ?? []);
            return added.some((r) => dangerousIn(guild.roles.cache.get(r.id)?.permissions?.bitfield ?? 0)) ? 'dangerous_perms' : null;
        }
        if (entry.action === A('GuildUpdate'))
            return changes.some((c) => ['name', 'icon_hash', 'vanity_url_code', 'banner_hash'].includes(c.key)) ? 'guild_update' : null;
        if (entry.action === A('AutoModerationRuleUpdate'))
            return changes.some((c) => c.key === 'enabled' && c.new === false) ? 'automod' : null;
        return ruleForAction(entry.action);
    }
    async onAudit(entry, guild) {
        const actorId = entry.executorId ?? null;
        if (!guild || !actorId || actorId === this.client.user?.id)
            return;
        const s = this.state(guild.id);
        const targetId = entry.targetId ?? entry.target?.id ?? null;
        if (entry.action === A('BotAdd') && targetId)
            await redis.set(`bounty:antinuke:adder:${guild.id}:${targetId}`, actorId, 'EX', 30 * 86_400).catch(() => undefined);
        const cfg = await configOf(guild.id);
        const trusted = await isTrusted(guild, cfg, actorId);
        const old = {};
        for (const c of entry.changes ?? [])
            old[c.key] = c.old;
        s.events.push({ t: Date.now(), action: entry.action, actor: actorId, target: targetId, trusted, old });
        // Name who deleted what, for the copies taken from the delete events.
        if (entry.action === A('ChannelDelete') && s.channels.has(targetId))
            s.channels.get(targetId).actor = actorId;
        if (entry.action === A('RoleDelete') && s.roles.has(targetId))
            s.roles.get(targetId).actor = actorId;
        if (trusted)
            return;
        if (cfg.shield)
            await this.checkShield(guild, cfg, actorId);
        const rule = this.ruleOf(entry, guild);
        const limit = rule ? limitOf(cfg, rule) : 0;
        if (!limit)
            return;
        await this.undo(guild, cfg, entry, rule, actorId).catch((err) => logger.warn({ err, rule }, 'antinuke undo failed'));
        // consume() trips when hits pass its limit; antinuke trips when they reach it.
        const bucket = await consume(`bounty:antinuke:${guild.id}:${actorId}:${rule}`, limit - 1, cfg.windowSeconds * 1000);
        if (bucket.limited)
            await this.trip(guild, cfg, actorId, rule, bucket.hits);
    }
    /** Undoes the actions that can be undone on the spot, for rules that are on. */
    async undo(guild, cfg, entry, rule, actorId) {
        const why = `Antinuke: undone (by ${actorId})`;
        if (rule === 'dangerous_perms') {
            if (entry.action === A('RoleUpdate')) {
                const role = guild.roles.cache.get(entry.targetId);
                const before = (entry.changes ?? []).find((c) => c.key === 'permissions')?.old;
                if (role?.editable && before !== undefined)
                    await role.setPermissions(BigInt(before), why);
            }
            else {
                const member = await guild.members.fetch(entry.targetId).catch(() => null);
                const added = (entry.changes ?? []).filter((c) => c.key === '$add').flatMap((c) => c.new ?? []).map((r) => r.id)
                    .filter((id) => dangerousIn(guild.roles.cache.get(id)?.permissions?.bitfield ?? 0));
                if (member && added.length)
                    await member.roles.remove(added.filter((id) => guild.roles.cache.get(id)?.editable), why);
            }
        }
        else if (rule === 'guild_update') {
            await this.revertGuild(guild, Object.fromEntries((entry.changes ?? []).map((c) => [c.key, c.old])), why);
        }
        else if (rule === 'bot_add') {
            const bot = await guild.members.fetch(entry.targetId).catch(() => null);
            if (bot?.user?.bot && bot.bannable)
                await (cfg.punishment === 'ban' ? bot.ban({ reason: why }) : bot.kick(why));
        }
    }
    async revertGuild(guild, old, why) {
        if (old.name && old.name !== guild.name)
            await guild.setName(old.name, why).catch(() => undefined);
        if (old.icon_hash !== undefined && old.icon_hash !== guild.icon)
            await guild.setIcon(old.icon_hash ? `https://cdn.discordapp.com/icons/${guild.id}/${old.icon_hash}.png?size=1024` : null, why).catch(() => undefined);
    }

    /* ---------------------------------------------------------- the rules */
    async trip(guild, cfg, actorId, rule, hits) {
        // One punishment per person per minute: a burst gives one ban and one report, not ten.
        const once = await consume(`bounty:antinuke:acted:${guild.id}:${actorId}`, 1, MINUTE);
        if (once.limited)
            return;
        const label = RULE[rule]?.label ?? rule;
        const outcome = await this.neutralize(guild, cfg, actorId, `Antinuke: ${hits} × ${label.toLowerCase()} in ${cfg.windowSeconds}s`, cfg.punishment);
        // Clean up what they made, and put back what they deleted.
        const since = Date.now() - cfg.windowSeconds * 1000 - 5000;
        const cleaned = ['channel_create', 'role_create', 'webhook_create', 'mass_mention', 'bot_add'].includes(rule) ? await this.cleanUp(guild, new Set([actorId]), since) : null;
        let restored = null;
        if (cfg.autoRestore && ['channel_delete', 'role_delete'].includes(rule))
            restored = await this.putBack(guild, cfg, new Set([actorId]), since, null);
        await this.report(guild, cfg, {
            title: 'Antinuke stopped someone',
            lines: [`<@${actorId}> hit the limit on **${label.toLowerCase()}** (${hits} in ${cfg.windowSeconds}s).`],
            outcomes: [[actorId, outcome]], cleaned, restored,
        });
    }

    /**
     * Stops one person (or bot). Bots are always banned, and whoever added them is dealt with too.
     * Returns what happened, in words.
     */
    async neutralize(guild, cfg, userId, reason, punishment, depth = 0) {
        const me = guild.members.me;
        const member = await guild.members.fetch(userId).catch(() => null);
        if (!member) {
            if (punishment === 'ban' && me?.permissions.has(PermissionFlagsBits.BanMembers))
                return guild.bans.create(userId, { reason }).then(() => 'banned').catch(() => 'could not be banned');
            return 'no longer in the server';
        }
        if (member.id === guild.ownerId)
            return 'is the owner, so nothing was done';
        if (!me || me.roles.highest.comparePositionTo(member.roles.highest) <= 0)
            return '**not stopped**: their highest role is above rival\'s. Move rival\'s role higher';
        let outcome;
        if (member.user.bot) {
            outcome = await member.ban({ reason }).then(() => 'banned (a bot)').catch(() => 'could not be banned');
            const adder = await redis.get(`bounty:antinuke:adder:${guild.id}:${userId}`).catch(() => null);
            if (adder && depth === 0 && !(await isTrusted(guild, cfg, adder))) {
                const done = await this.neutralize(guild, cfg, adder, `${reason} (added the bot)`, punishment === 'log' ? 'strip' : punishment, 1);
                outcome += `; <@${adder}>, who added it, was ${done}`;
            }
            return outcome;
        }
        switch (punishment) {
            case 'ban':
                return member.ban({ reason, deleteMessageSeconds: 3600 }).then(() => 'banned').catch(() => 'could not be banned');
            case 'kick':
                return member.kick(reason).then(() => 'kicked').catch(() => 'could not be kicked');
            case 'quarantine':
            case 'strip': {
                const taken = member.roles.cache.filter((r) => r.id !== guild.id && !r.managed).map((r) => r.id);
                await redis.set(`bounty:antinuke:roles:${guild.id}:${userId}`, JSON.stringify(taken), 'EX', 14 * 86_400).catch(() => undefined);
                const keep = member.roles.cache.filter((r) => r.managed).map((r) => r.id);
                if (punishment === 'quarantine') {
                    const q = await this.quarantineRole(guild, cfg);
                    if (q)
                        keep.push(q);
                }
                return member.roles.set(keep, reason).then(() => (punishment === 'quarantine' ? 'quarantined' : 'stripped of their roles')).catch(() => 'could not have their roles taken');
            }
            default:
                return 'logged only';
        }
    }
    /** The quarantine role: no permissions, and no view of any channel. Made when it does not exist. */
    async quarantineRole(guild, cfg) {
        if (cfg.quarantineRoleId && guild.roles.cache.has(cfg.quarantineRoleId))
            return cfg.quarantineRoleId;
        const role = await guild.roles.create({ name: 'Quarantined', permissions: [], reason: 'Antinuke: quarantine role' }).catch(() => null);
        if (!role)
            return null;
        const { saveConfig } = await import('./config.js');
        await saveConfig(guild.id, { quarantineRoleId: role.id }).catch(() => undefined);
        void (async () => {
            for (const channel of guild.channels.cache.values()) {
                if (!channel.permissionOverwrites)
                    continue;
                await channel.permissionOverwrites.edit(role, { ViewChannel: false }, { reason: 'Antinuke: quarantine role' }).catch(() => undefined);
                await pause(300);
            }
        })();
        return role.id;
    }

    /* ---------------------------------------------------------------- pings */
    async onMessage(message) {
        if (!message.inGuild?.() || !message.mentions?.everyone || message.author?.id === this.client.user?.id)
            return;
        const guild = message.guild;
        const cfg = await configOf(guild.id);
        const author = message.webhookId ? `wh:${message.webhookId}` : message.author.id;
        if (!message.webhookId && await isTrusted(guild, cfg, author, message.member ?? undefined))
            return;
        if (message.webhookId && cfg.whitelistIds.includes(message.webhookId))
            return;
        const s = this.state(guild.id);
        s.pings.push({ t: Date.now(), channelId: message.channelId, author, id: message.id });
        // The rule: N pings from one person.
        const limit = message.webhookId ? 0 : limitOf(cfg, 'mass_mention');
        if (limit) {
            const bucket = await consume(`bounty:antinuke:${guild.id}:${author}:mass_mention`, limit - 1, cfg.windowSeconds * 1000);
            if (bucket.limited)
                await this.trip(guild, cfg, author, 'mass_mention', bucket.hits);
        }
        if (!cfg.shield)
            return;
        // The shield: pingLimit in one channel within a minute, or half that in three channels.
        const cut = Date.now() - MINUTE;
        const recent = s.pings.filter((p) => p.t >= cut);
        const inChannel = recent.filter((p) => p.channelId === message.channelId);
        const perChannel = new Map();
        for (const p of recent)
            perChannel.set(p.channelId, (perChannel.get(p.channelId) ?? 0) + 1);
        const busy = [...perChannel.values()].filter((n) => n >= Math.ceil(cfg.pingLimit / 2)).length;
        if (inChannel.length >= cfg.pingLimit || busy >= 3) {
            const actors = [...new Set(recent.map((p) => p.author))];
            await this.declare(guild, cfg, `${recent.length} @everyone pings in a minute`, actors);
        }
    }

    /* ------------------------------------------------------------ the shield */
    async checkShield(guild, cfg, actorId) {
        const s = this.state(guild.id);
        const cut = Date.now() - MINUTE;
        const mine = s.events.filter((e) => e.t >= cut && e.actor === actorId);
        const count = (...names) => mine.filter((e) => names.some((n) => e.action === A(n))).length;
        const member = guild.members.cache.get(actorId);
        const verifiedBot = Boolean(member?.user?.bot && member.user.flags?.has?.('VerifiedBot'));
        const x = verifiedBot ? 3 : 1;
        const signals = [];
        if (count('ChannelDelete') >= SHIELD.channelDelete * x)
            signals.push(`deleted ${count('ChannelDelete')} channels`);
        if (count('RoleDelete') >= SHIELD.roleDelete * x)
            signals.push(`deleted ${count('RoleDelete')} roles`);
        if (count('ChannelCreate') >= SHIELD.channelCreate * x)
            signals.push(`made ${count('ChannelCreate')} channels`);
        if (count('MemberBanAdd', 'MemberKick', 'MemberPrune') >= SHIELD.removals * x)
            signals.push(`removed ${count('MemberBanAdd', 'MemberKick', 'MemberPrune')} members`);
        if (count('WebhookCreate') >= SHIELD.webhooks * x)
            signals.push(`made ${count('WebhookCreate')} webhooks`);
        // Several accounts at once: deletes by anyone untrusted, added up.
        const all = s.events.filter((e) => e.t >= cut && !e.trusted && (e.action === A('ChannelDelete') || e.action === A('RoleDelete')));
        let actors = [actorId];
        if (!signals.length && all.length >= SHIELD.guildDeletes) {
            const per = new Map();
            for (const e of all)
                per.set(e.actor, (per.get(e.actor) ?? 0) + 1);
            actors = [...per].filter(([, n]) => n >= 2).map(([id]) => id);
            if (actors.length)
                signals.push(`${all.length} channels and roles deleted by ${actors.length} accounts`);
        }
        if (signals.length)
            await this.declare(guild, cfg, signals.join(', '), actors);
    }
    /** A nuke is happening: stop everyone behind it now, then clean up and put things back once it settles. */
    async declare(guild, cfg, cause, actorIds) {
        let inc = this.incidents.get(guild.id);
        if (!inc || Date.now() - inc.lastAt > 5 * MINUTE) {
            inc = { startedAt: Date.now() - MINUTE - 5000, lastAt: Date.now(), causes: new Set(), actors: new Set(), outcomes: new Map(), roleMap: new Map(), channelMap: new Map(), restored: { roles: 0, channels: 0, members: 0, failed: [] }, cleaned: { channels: 0, roles: 0, webhooks: 0, pings: 0 }, done: new Set(), timer: null, running: false, again: false, reported: false };
            this.incidents.set(guild.id, inc);
            logger.warn({ guild: guild.id, cause, actors: actorIds }, 'nuke shield: nuke detected');
        }
        inc.lastAt = Date.now();
        inc.causes.add(cause);
        snaps.freeze(guild.id);
        for (const actor of actorIds) {
            if (inc.actors.has(actor))
                continue;
            inc.actors.add(actor);
            inc.outcomes.set(actor, await this.stop(guild, cfg, actor));
        }
        clearTimeout(inc.timer);
        inc.timer = setTimeout(() => void this.settle(guild).catch((err) => logger.warn({ err, guild: guild.id }, 'nuke shield: settle failed')), 4000);
        inc.timer.unref?.();
    }
    /** Stops one account behind a nuke, a webhook included (it is deleted, and its maker stopped). */
    async stop(guild, cfg, actor) {
        const punishment = cfg.exists && cfg.punishment !== 'log' ? cfg.punishment : 'strip';
        if (String(actor).startsWith('wh:')) {
            const hooks = await guild.fetchWebhooks().catch(() => null);
            const hook = hooks?.get(actor.slice(3));
            if (!hook)
                return 'a webhook that is gone now';
            await hook.delete('Nuke shield: pinging @everyone').catch(() => undefined);
            const owner = hook.owner?.id;
            if (owner && owner !== this.client.user?.id && !(await isTrusted(guild, cfg, owner)))
                return `a webhook, deleted; <@${owner}>, who made it, was ${await this.neutralize(guild, cfg, owner, 'Nuke shield: made the webhook that pinged @everyone', punishment)}`;
            return 'a webhook, deleted';
        }
        return this.neutralize(guild, cfg, actor, 'Nuke shield: nuking the server', punishment);
    }
    /** Clean up and put back, again while more keeps arriving (the nuker's last deletes land after the ban). */
    async settle(guild) {
        const inc = this.incidents.get(guild.id);
        if (!inc)
            return;
        if (inc.running) {
            inc.again = true;
            return;
        }
        inc.running = true;
        try {
            const cfg = await configOf(guild.id);
            for (let pass = 0; pass < 3; pass += 1) {
                inc.again = false;
                const cleaned = await this.cleanUp(guild, inc.actors, inc.startedAt);
                for (const k of Object.keys(inc.cleaned))
                    inc.cleaned[k] += cleaned[k] ?? 0;
                if (cfg.autoRestore) {
                    const r = await this.putBack(guild, cfg, inc.actors, inc.startedAt, inc);
                    if (r) {
                        inc.restored.roles += r.roles;
                        inc.restored.channels += r.channels;
                        inc.restored.members += r.members;
                        inc.restored.failed.push(...r.failed);
                    }
                }
                await pause(3000);
                if (!inc.again)
                    break;
            }
            if (!inc.reported) {
                inc.reported = true;
                await this.report(guild, cfg, {
                    title: 'Nuke stopped',
                    lines: [`Someone started wrecking **${guild.name}**: ${[...inc.causes].join('; ')}. rival stopped it.`],
                    outcomes: [...inc.outcomes], cleaned: inc.cleaned, restored: cfg.autoRestore ? inc.restored : null, shield: true,
                });
            }
        }
        finally {
            inc.running = false;
            // A fresh copy once things are calm (the shield's freeze lasts 30 minutes).
            setTimeout(() => { snaps.frozen.delete(guild.id); void snaps.take(guild, 'after nuke', { force: true }); }, 15 * MINUTE).unref?.();
        }
    }
    /** Deletes what `actors` made since `since`: channels, roles, webhooks and @everyone pings. */
    async cleanUp(guild, actors, since) {
        const s = this.state(guild.id);
        const out = { channels: 0, roles: 0, webhooks: 0, pings: 0 };
        const theirs = s.events.filter((e) => e.t >= since && actors.has(e.actor));
        const why = 'Antinuke: made during a nuke';
        for (const e of theirs.filter((x) => x.action === A('ChannelCreate'))) {
            const ch = guild.channels.cache.get(e.target);
            if (ch && await ch.delete(why).then(() => true).catch(() => false))
                out.channels += 1;
        }
        for (const e of theirs.filter((x) => x.action === A('RoleCreate'))) {
            const role = guild.roles.cache.get(e.target);
            if (role?.editable && await role.delete(why).then(() => true).catch(() => false))
                out.roles += 1;
        }
        const hookIds = new Set([...theirs.filter((x) => x.action === A('WebhookCreate')).map((x) => x.target), ...s.pings.filter((p) => p.t >= since && p.author.startsWith('wh:')).map((p) => p.author.slice(3))]);
        if (hookIds.size) {
            const hooks = await guild.fetchWebhooks().catch(() => null);
            for (const id of hookIds) {
                const hook = hooks?.get(id);
                if (hook && await hook.delete(why).then(() => true).catch(() => false))
                    out.webhooks += 1;
            }
        }
        const pings = s.pings.filter((p) => p.t >= since && (actors.has(p.author) || p.author.startsWith('wh:')));
        const byChannel = new Map();
        for (const p of pings)
            (byChannel.get(p.channelId) ?? byChannel.set(p.channelId, []).get(p.channelId)).push(p.id);
        for (const [channelId, ids] of byChannel) {
            const channel = guild.channels.cache.get(channelId);
            if (!channel?.bulkDelete)
                continue;
            for (let i = 0; i < ids.length; i += 100) {
                const gone = await channel.bulkDelete(ids.slice(i, i + 100), true).then((c) => c.size).catch(() => 0);
                out.pings += gone;
            }
        }
        s.pings = s.pings.filter((p) => !pings.includes(p));
        return out;
    }
    /**
     * Puts back the channels and roles deleted since `since` by `actors` (or by nobody the audit log
     * named), and the server's name and icon. Things they made and deleted again are left gone.
     */
    async putBack(guild, cfg, actors, since, inc) {
        const s = this.state(guild.id);
        const done = inc?.done ?? new Set();
        const made = new Set(s.events.filter((e) => e.t >= since && actors.has(e.actor) && (e.action === A('ChannelCreate') || e.action === A('RoleCreate'))).map((e) => e.target));
        const pick = (map) => [...map].filter(([id, d]) => d.t >= since && !done.has(id) && !made.has(id) && (!d.actor || actors.has(d.actor))).map(([id, d]) => { done.add(id); return d; });
        const roles = pick(s.roles);
        const channels = pick(s.channels);
        for (const e of s.events.filter((x) => x.t >= since && actors.has(x.actor) && x.action === A('GuildUpdate')))
            await this.revertGuild(guild, e.old, 'Nuke shield: putting the server back');
        if (!roles.length && !channels.length)
            return null;
        // Who had each role: from members bounty had in memory, topped up from the last copy before the nuke.
        const memberRoles = {};
        const before = await snaps.latest(guild.id, new Date(since)).catch(() => null);
        for (const d of roles)
            memberRoles[d.data.id] = [...new Set([...(d.members ?? []), ...(before?.payload?.memberRoles?.[d.data.id] ?? [])])];
        return snaps.recreate(guild, { roles: roles.map((d) => d.data), channels: channels.map((d) => d.data), memberRoles }, 'Antinuke: putting back what was deleted', inc ? { roleMap: inc.roleMap, channelMap: inc.channelMap } : {});
    }

    /* --------------------------------------------------------------- telling */
    async report(guild, cfg, { title, lines, outcomes, cleaned, restored, shield = false }) {
        const said = [...lines];
        const fields = [];
        if (outcomes?.length)
            fields.push({ name: 'Stopped', value: outcomes.map(([id, o]) => `${String(id).startsWith('wh:') ? 'Webhook' : `<@${id}>`}: ${o}`).join('\n').slice(0, 1024) });
        const tidy = cleaned ? [cleaned.channels && `${cleaned.channels} channel${cleaned.channels === 1 ? '' : 's'}`, cleaned.roles && `${cleaned.roles} role${cleaned.roles === 1 ? '' : 's'}`, cleaned.webhooks && `${cleaned.webhooks} webhook${cleaned.webhooks === 1 ? '' : 's'}`, cleaned.pings && `${cleaned.pings} ping${cleaned.pings === 1 ? '' : 's'}`].filter(Boolean) : [];
        if (tidy.length)
            fields.push({ name: 'Cleaned up', value: `Deleted what they made: ${tidy.join(', ')}.` });
        if (restored && (restored.roles || restored.channels || restored.failed?.length)) {
            const back = [restored.channels && `${restored.channels} channel${restored.channels === 1 ? '' : 's'}`, restored.roles && `${restored.roles} role${restored.roles === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
            fields.push({ name: 'Put back', value: [back ? `${back}${restored.members ? `, and ${restored.members} roles given back to members` : ''}.` : null, restored.failed?.length ? `Could not put back: ${restored.failed.slice(0, 5).join('; ')}` : null, '-# Deleted messages can\'t be put back: Discord does not allow it.'].filter(Boolean).join('\n').slice(0, 1024) });
        }
        const embed = buildEmbed({}, { tone: 'danger', title, description: said.join('\n'), fields });
        const stripped = (outcomes ?? []).filter(([id, o]) => /^\d+$/.test(String(id)) && /stripped|quarantined/.test(o)).slice(0, 4);
        const buttons = stripped.length ? [new ActionRowBuilder().addComponents(stripped.map(([id]) => new ButtonBuilder().setCustomId(cid.build(FIX, 'roles', guild.id, id)).setLabel(`Give ${(guild.members.cache.get(id)?.user?.username ?? 'their').slice(0, 30)} roles back`).setStyle(ButtonStyle.Secondary)))] : [];
        const channel = cfg.logChannelId ? guild.channels.cache.get(cfg.logChannelId) : null;
        const ping = cfg.pingRoleId ? `<@&${cfg.pingRoleId}>` : undefined;
        if (channel?.isTextBased?.())
            await channel.send({ content: ping, embeds: [embed], components: buttons, allowedMentions: { roles: cfg.pingRoleId ? [cfg.pingRoleId] : [] } }).catch(() => undefined);
        else
            await this.client.logging?.push?.(guild, 'moderation', { embed })?.catch?.(() => undefined);
        // The owner always hears about a nuke, wherever the log goes.
        if (shield || !channel) {
            const owner = await this.client.users.fetch(guild.ownerId).catch(() => null);
            await owner?.send({ embeds: [embed], components: buttons }).catch(() => undefined);
        }
    }
    /** "Give their roles back", in the log or the owner's DMs. Owner and trusted admins only. */
    registerButtons() {
        this.client.registerComponent({
            namespace: FIX,
            execute: async (interaction, [action, guildId, userId]) => {
                const guild = this.client.guilds.cache.get(guildId);
                if (!guild)
                    return interaction.reply({ content: 'rival is not in that server any more.', flags: MessageFlags.Ephemeral });
                const cfg = await configOf(guild.id);
                if (interaction.user.id !== guild.ownerId && !cfg.adminIds.includes(interaction.user.id))
                    return interaction.reply({ content: 'Only the server owner and trusted admins can do that.', flags: MessageFlags.Ephemeral });
                if (action !== 'roles')
                    return undefined;
                const raw = await redis.get(`bounty:antinuke:roles:${guild.id}:${userId}`).catch(() => null);
                const ids = raw ? JSON.parse(raw).filter((id) => guild.roles.cache.get(id)?.editable) : [];
                const member = await guild.members.fetch(userId).catch(() => null);
                if (!member || !ids.length)
                    return interaction.reply({ content: member ? 'There are no saved roles to give back.' : 'They are not in the server any more.', flags: MessageFlags.Ephemeral });
                await member.roles.add(ids, `Antinuke: roles given back by ${interaction.user.tag ?? interaction.user.id}`);
                await redis.del(`bounty:antinuke:roles:${guild.id}:${userId}`).catch(() => undefined);
                return interaction.reply({ content: `${emoji('check2_green')} Gave <@${userId}> ${ids.length} role${ids.length === 1 ? '' : 's'} back.`, allowedMentions: { parse: [] } });
            },
        });
    }
    /**
     * Counts an action bounty did for someone else (a ban from the dashboard), against that person: the
     * audit log names bounty for those, and bounty's own actions are skipped, so the dashboard would be a
     * way round the limits otherwise.
     */
    async countFor(guild, actorId, rule) {
        const cfg = await configOf(guild.id);
        if (!actorId || actorId === this.client.user?.id || await isTrusted(guild, cfg, actorId))
            return;
        const limit = limitOf(cfg, rule);
        if (!limit)
            return;
        const bucket = await consume(`bounty:antinuke:${guild.id}:${actorId}:${rule}`, limit - 1, cfg.windowSeconds * 1000);
        if (bucket.limited)
            await this.trip(guild, cfg, actorId, rule, bucket.hits);
    }
    /** For the panel and older callers. */
    config(guildId) {
        return configOf(guildId);
    }
}
export { PUNISHMENTS };
