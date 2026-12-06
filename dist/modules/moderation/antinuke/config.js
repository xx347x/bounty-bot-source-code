/**
 * Antinuke settings: the rules, their defaults, who is trusted, and reading and saving a server's setup.
 *
 * A rule is "N of this action by one person inside the window". Hitting N (not passing it) trips it: a
 * limit of 1 means the first one. Limits are kept in antinuke_configs.thresholds as rule → number, where 0
 * is off. The first eight rules are from before 5.49.0, when a rule missing from the list meant off (the
 * dashboard saved it that way), so for those a missing rule is still off; a newer rule missing from the
 * list gets its default.
 *
 * The nuke shield (shield.js) is separate from the rules: it is on for every server, even one that never
 * set antinuke up, and only acts on something that is clearly a nuke.
 */
import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import { eq } from 'drizzle-orm';
import { forget, remember, TTL } from '../../../core/cache.js';
import { db, schema } from '../../../db/index.js';

export const RULES = [
    { id: 'channel_delete', label: 'Channel deletes', limit: 3, audit: ['ChannelDelete'] },
    { id: 'channel_create', label: 'Channel creates', limit: 5, audit: ['ChannelCreate'] },
    { id: 'channel_update', label: 'Channel edits', limit: 8, audit: ['ChannelUpdate', 'ChannelOverwriteCreate', 'ChannelOverwriteUpdate', 'ChannelOverwriteDelete'] },
    { id: 'role_delete', label: 'Role deletes', limit: 3, audit: ['RoleDelete'] },
    { id: 'role_create', label: 'Role creates', limit: 5, audit: ['RoleCreate'] },
    { id: 'role_update', label: 'Role edits', limit: 8, audit: ['RoleUpdate'] },
    { id: 'dangerous_perms', label: 'Dangerous permissions', limit: 1, audit: [] },
    { id: 'ban', label: 'Bans', limit: 3, audit: ['MemberBanAdd'] },
    { id: 'kick', label: 'Kicks', limit: 5, audit: ['MemberKick'] },
    { id: 'prune', label: 'Prunes', limit: 1, audit: ['MemberPrune'] },
    { id: 'bot_add', label: 'Bots added', limit: 1, audit: ['BotAdd'] },
    { id: 'webhook_create', label: 'Webhooks made', limit: 3, audit: ['WebhookCreate'] },
    { id: 'emoji_delete', label: 'Emoji & sticker deletes', limit: 5, audit: ['EmojiDelete', 'StickerDelete'] },
    { id: 'guild_update', label: 'Server name & icon', limit: 1, audit: ['GuildUpdate'] },
    { id: 'integration', label: 'Integrations added', limit: 1, audit: ['IntegrationCreate'] },
    { id: 'automod', label: 'AutoMod switched off', limit: 2, audit: ['AutoModerationRuleUpdate', 'AutoModerationRuleDelete'] },
    { id: 'mass_mention', label: '@everyone pings', limit: 3, audit: [] },
];
export const RULE = Object.fromEntries(RULES.map((r) => [r.id, r]));
/** Rules from before 5.49.0: missing from a saved list means off. */
const OLD_RULES = new Set(['channel_delete', 'channel_create', 'role_delete', 'role_create', 'ban', 'kick', 'webhook_create', 'bot_add']);
/** Audit log action number → rule id. Read once the enum is there. */
let byAction = null;
export function ruleForAction(action) {
    if (!byAction) {
        byAction = new Map();
        for (const r of RULES)
            for (const name of r.audit)
                if (typeof AuditLogEvent[name] === 'number')
                    byAction.set(AuditLogEvent[name], r.id);
    }
    return byAction.get(action) ?? null;
}

export const PUNISHMENTS = {
    ban: { label: 'Ban', done: 'banned', about: 'Ban them' },
    kick: { label: 'Kick', done: 'kicked', about: 'Kick them' },
    quarantine: { label: 'Quarantine', done: 'quarantined', about: 'Take their roles and give the quarantine role' },
    strip: { label: 'Strip roles', done: 'stripped of their roles', about: 'Take every role they have' },
    log: { label: 'Log only', done: 'logged', about: 'Only report it' },
};
export const WINDOWS = [10, 30, 60, 120, 300, 600];

/** Permissions that let someone wreck a server. Giving one of these to a role is what `dangerous_perms` catches. */
export const DANGEROUS = [
    PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels, PermissionFlagsBits.BanMembers, PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.ManageWebhooks, PermissionFlagsBits.MentionEveryone,
].reduce((a, b) => a | b, 0n);
export const dangerousIn = (bits) => BigInt(bits ?? 0) & DANGEROUS;

/** What a server has when it never set antinuke up: the rules off, the shield on. */
export const DEFAULTS = {
    exists: false, enabled: false, thresholds: {}, punishment: 'ban', windowSeconds: 30, whitelistIds: [], adminIds: [],
    logChannelId: null, pingRoleId: null, quarantineRoleId: null, shield: true, autoRestore: true, pingLimit: 10,
};
/** Every rule at its default, for `setup`. */
export const SETUP_LIMITS = () => Object.fromEntries(RULES.map((r) => [r.id, r.limit]));

const KEY = (guildId) => `bounty:antinuke:cfg:${guildId}`;
export async function configOf(guildId) {
    const row = await remember(KEY(guildId), TTL.guildConfig, async () => {
        const [found] = await db.select().from(schema.antinukeConfigs).where(eq(schema.antinukeConfigs.guildId, guildId)).limit(1);
        return found ?? null;
    }).catch(() => null);
    return row ? { ...DEFAULTS, ...row, exists: true, adminIds: row.adminIds ?? [], whitelistIds: row.whitelistIds ?? [], thresholds: row.thresholds ?? {} } : { ...DEFAULTS };
}
export async function saveConfig(guildId, patch) {
    await db.insert(schema.guilds).values({ id: guildId }).onConflictDoNothing();
    await db.insert(schema.antinukeConfigs).values({ guildId, ...patch })
        .onConflictDoUpdate({ target: schema.antinukeConfigs.guildId, set: patch });
    await forget(KEY(guildId));
}
export const invalidate = (guildId) => forget(KEY(guildId));

/** The limit for a rule, or 0 when it is off (always 0 while antinuke is off). */
export function limitOf(cfg, rule) {
    if (!cfg.enabled)
        return 0;
    const saved = cfg.thresholds?.[rule];
    if (saved === undefined || saved === null)
        return OLD_RULES.has(rule) && cfg.exists && Object.keys(cfg.thresholds ?? {}).length ? 0 : RULE[rule]?.limit ?? 0;
    return Math.max(0, Number(saved) || 0);
}

/** May this person change antinuke? The owner, and the trusted admins. */
export const mayConfigure = (guild, cfg, userId) => userId === guild.ownerId || cfg.adminIds.includes(userId);
/**
 * Never punished: the owner, trusted admins, bounty itself, and anyone exempt (a user, or a member with an
 * exempt role). `member` is optional; it is fetched when an exempt role needs checking.
 */
export async function isTrusted(guild, cfg, userId, member = undefined) {
    if (!userId)
        return false;
    if (userId === guild.ownerId || userId === guild.client?.user?.id)
        return true;
    if (cfg.adminIds.includes(userId) || cfg.whitelistIds.includes(userId))
        return true;
    const roleIds = cfg.whitelistIds.filter((id) => guild.roles.cache.has(id));
    if (!roleIds.length)
        return false;
    const m = member === undefined ? guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null) : member;
    return Boolean(m?.roles?.cache?.some((r) => roleIds.includes(r.id)));
}
