/**
 * Fake permissions.
 *
 * A server can give a role a permission *for bounty's commands only*: a
 * "Moderator" role without Discord's Ban Members can still run `,ban` if the
 * server grants it a fake Ban Members. Discord itself is untouched, so the
 * role cannot ban through Discord's own menus, and bounty still needs the real
 * permission itself to carry the action out.
 *
 * Stored on the guild row as `fake_permissions`: { [roleId]: ['BanMembers', …] }.
 * Only real Administrators and the owner can change it (see canManageFakePerms),
 * otherwise a fake Administrator could hand out more.
 */
import { PermissionsBitField } from 'discord.js';

/** The permissions a server may fake, in the order they are shown. */
export const FAKE_PERMISSIONS = [
    ['Administrator', 'Administrator', 'Every rival command'],
    ['ManageGuild', 'Manage Server', 'Server settings commands'],
    ['ManageRoles', 'Manage Roles', 'Role and reaction-role commands'],
    ['ManageChannels', 'Manage Channels', 'Lock, hide, slowmode, VoiceMaster'],
    ['ManageMessages', 'Manage Messages', 'Purge, say, sticky, snipe clearing'],
    ['ManageNicknames', 'Manage Nicknames', 'Nickname commands'],
    ['ManageWebhooks', 'Manage Webhooks', 'Webhook and logging setup'],
    ['ManageGuildExpressions', 'Manage Expressions', 'Emoji and sticker commands'],
    ['BanMembers', 'Ban Members', 'Ban, unban, softban, massban'],
    ['KickMembers', 'Kick Members', 'Kick'],
    ['ModerateMembers', 'Timeout Members', 'Timeout, jail, warn'],
    ['MuteMembers', 'Mute Members', 'Voice mute'],
    ['DeafenMembers', 'Deafen Members', 'Voice deafen'],
    ['MoveMembers', 'Move Members', 'Voice move and kick'],
    ['MentionEveryone', 'Mention Everyone', 'Commands that ping @everyone'],
    ['ViewAuditLog', 'View Audit Log', 'Audit and case lookups'],
];
export const FAKE_PERMISSION_NAMES = new Set(FAKE_PERMISSIONS.map(([name]) => name));
export const fakePermLabel = (name) => FAKE_PERMISSIONS.find(([n]) => n === name)?.[1] ?? name;

/** "ban", "Ban Members", "ban_members", "BANMEMBERS" → "BanMembers". */
export function resolveFakePerm(input) {
    const flat = String(input ?? '').toLowerCase().replace(/[^a-z]/g, '');
    if (!flat)
        return null;
    for (const [name, label] of FAKE_PERMISSIONS) {
        if (name.toLowerCase() === flat || label.toLowerCase().replace(/[^a-z]/g, '') === flat)
            return name;
    }
    const SHORT = { admin: 'Administrator', ban: 'BanMembers', kick: 'KickMembers', timeout: 'ModerateMembers', mute: 'MuteMembers',
        deafen: 'DeafenMembers', move: 'MoveMembers', roles: 'ManageRoles', channels: 'ManageChannels', messages: 'ManageMessages',
        nicknames: 'ManageNicknames', webhooks: 'ManageWebhooks', emojis: 'ManageGuildExpressions', server: 'ManageGuild', guild: 'ManageGuild',
        everyone: 'MentionEveryone', auditlog: 'ViewAuditLog' };
    return SHORT[flat] ?? null;
}

/** Every fake permission a member holds through their roles. */
export function fakePermsOf(member, guildConfig) {
    const map = guildConfig?.fakePermissions ?? {};
    const out = new Set();
    if (!member?.roles?.cache)
        return out;
    for (const roleId of member.roles.cache.keys()) {
        for (const perm of map[roleId] ?? [])
            if (FAKE_PERMISSION_NAMES.has(perm))
                out.add(perm);
    }
    return out;
}

/** Only real admins and the owner may hand out fake permissions. */
export function canManageFakePerms(member) {
    return Boolean(member) && (member.guild.ownerId === member.id || member.permissions.has(PermissionsBitField.Flags.Administrator));
}

/** A cleaned copy of a submitted map: known roles, known permissions, no empties. */
export function cleanFakePerms(guild, map) {
    const out = {};
    if (!map || typeof map !== 'object' || Array.isArray(map))
        return out;
    for (const [roleId, perms] of Object.entries(map)) {
        const role = guild.roles.cache.get(roleId);
        if (!role || role.id === guild.id || role.managed || !Array.isArray(perms))
            continue;
        const clean = [...new Set(perms.filter((p) => FAKE_PERMISSION_NAMES.has(p)))];
        if (clean.length)
            out[roleId] = clean;
    }
    return out;
}
