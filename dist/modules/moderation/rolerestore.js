/**
 * Role restore: `role restore <user>` (`,r restore`) gives someone back the roles they had before they were banned
 * (or before they left or were kicked), once they are back in the server.
 *
 * Roles are saved into `saved_roles` at two moments:
 *   - when bounty bans someone (ban, ban clean, softban, hardban, mass ban, antiraid), from the member it already has
 *     in hand, so it works in any size of server;
 *   - when anyone leaves or is removed and bounty still has them in its member cache (a ban from Discord itself or
 *     another bot, a kick, a leave). The cache keeps only so many members per server, so for someone bounty hasn't
 *     seen lately there may be nothing saved: the command says so.
 * An empty role list never overwrites a saved one, so leaving again after rejoining doesn't wipe what was saved.
 *
 * Restoring only adds roles, never removes any, and leaves out what the person running it couldn't hand out by hand:
 * roles that are gone, managed by an integration, at or above their highest role or bounty's, held back by the role
 * guard, and (unless they own the server) roles with dangerous permissions: someone antinuke banned for wrecking the
 * server must not get Administrator back with one command. What was left out is listed with the reason.
 */
import { Events, PermissionFlagsBits } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { defineCommand } from '../../core/command.js';
import { NotFoundError, UsageError } from '../../core/errors.js';
import { ts } from '../../core/branding.js';
import { logger } from '../../core/logger.js';
import { dangerousIn } from './antinuke/config.js';
import { guardBlocks } from './roleguard.js';

/** The roles worth saving: not @everyone, not ones an integration hands out (those come back by themselves). */
function rolesOf(member) {
    return [...(member.roles?.cache?.values() ?? [])]
        .filter((r) => r.id !== member.guild.id && !r.managed)
        .map((r) => r.id);
}

/** Saves `member`'s roles. Never throws: a ban must not fail because this didn't save. */
export async function saveRoles(member, why = 'left') {
    try {
        if (!member?.guild || member.partial)
            return;
        const roleIds = rolesOf(member);
        if (!roleIds.length)
            return;
        await db.insert(schema.savedRoles)
            .values({ guildId: member.guild.id, userId: member.id, roleIds, why, savedAt: new Date() })
            .onConflictDoUpdate({
            target: [schema.savedRoles.guildId, schema.savedRoles.userId],
            set: { roleIds, why, savedAt: new Date() },
        });
    }
    catch (err) {
        logger.warn({ err: err?.message, guild: member?.guild?.id }, 'could not save roles');
    }
}

export function registerRoleRestore(client) {
    client.on(Events.GuildMemberRemove, (member) => {
        if (member.partial)
            return;
        // bounty's own bans save with why 'ban' just before; don't turn that into 'left'.
        void (async () => {
            const [row] = await db.select({ why: schema.savedRoles.why, savedAt: schema.savedRoles.savedAt }).from(schema.savedRoles)
                .where(and(eq(schema.savedRoles.guildId, member.guild.id), eq(schema.savedRoles.userId, member.id))).limit(1).catch(() => []);
            const fresh = row?.why === 'ban' && Date.now() - new Date(row.savedAt).getTime() < 60_000;
            if (!fresh)
                await saveRoles(member, 'left');
        })();
    });
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const roleRestore = defineCommand({
    name: 'restore', aliases: ['back', 'return'], module: 'Moderation',
    description: 'Give someone back the roles they had before they were banned or left',
    usage: 'role restore <user>',
    examples: ['role restore @user', 'r restore 123456789012345678'],
    userPermissions: [PermissionFlagsBits.ManageRoles],
    botPermissions: [PermissionFlagsBits.ManageRoles],
    cooldown: { uses: 3, windowMs: 10_000 },
    execute: async (ctx) => {
        const user = await ctx.resolveUser(0, { fallbackToAuthor: false });
        const [saved] = await db.select().from(schema.savedRoles)
            .where(and(eq(schema.savedRoles.guildId, ctx.guild.id), eq(schema.savedRoles.userId, user.id))).limit(1);
        if (!saved?.roleIds?.length) {
            throw new NotFoundError(`rival has no roles saved for ${user}.`, 'Roles are saved when rival bans someone, and when someone leaves while rival has seen them recently.');
        }
        const member = await ctx.guild.members.fetch(user.id).catch(() => null);
        if (!member) {
            const banned = await ctx.guild.bans.fetch(user.id).catch(() => null);
            throw new UsageError(banned
                ? `${user} is still banned. Unban them, and once they rejoin, run this again.`
                : `${user} isn't in the server. Once they rejoin, run this again.`, `Their ${plural(saved.roleIds.length, 'role')} stay saved until then.`);
        }
        const owner = ctx.author.id === ctx.guild.ownerId;
        const me = ctx.guild.members.me;
        const give = [];
        const skipped = { gone: 0, have: 0, high: [], danger: [], guard: [] };
        for (const id of saved.roleIds) {
            const role = ctx.guild.roles.cache.get(id);
            if (!role || role.managed) { skipped.gone += 1; continue; }
            if (member.roles.cache.has(id)) { skipped.have += 1; continue; }
            if (me.roles.highest.comparePositionTo(role) <= 0 || (!owner && ctx.member.roles.highest.comparePositionTo(role) <= 0)) { skipped.high.push(role); continue; }
            if (!owner && dangerousIn(role.permissions.bitfield)) { skipped.danger.push(role); continue; }
            give.push(role);
        }
        const blocked = give.length ? await guardBlocks(ctx.guild, ctx.author.id, give.map((r) => r.id)).catch(() => []) : [];
        for (const b of blocked) {
            const i = give.findIndex((r) => r.id === b.id);
            if (i >= 0)
                skipped.guard.push(...give.splice(i, 1));
        }
        if (give.length)
            await member.roles.add(give, `Role restore by ${ctx.author.tag}`);
        const lines = [];
        if (skipped.high.length)
            lines.push(`Left out, above ${owner ? "rival's" : "your or rival's"} highest role: ${skipped.high.join(', ')}`);
        if (skipped.danger.length)
            lines.push(`Left out, dangerous permissions (only the server owner can restore these): ${skipped.danger.join(', ')}`);
        if (skipped.guard.length)
            lines.push(`Left out, held back by the role guard: ${skipped.guard.join(', ')}`);
        if (skipped.have)
            lines.push(`Already had ${plural(skipped.have, 'role')}.`);
        if (skipped.gone)
            lines.push(`${plural(skipped.gone, 'role')} no longer exist${skipped.gone === 1 ? 's' : ''}.`);
        const when = `-# Saved ${ts(saved.savedAt)}${saved.why === 'ban' ? ', when they were banned' : ', when they left'}.`;
        const head = give.length
            ? `Gave ${member} back ${plural(give.length, 'role')}: ${give.join(', ')}`
            : `Nothing to give ${member} back.`;
        return ctx.send({
            tone: give.length ? 'success' : 'warn',
            description: [head, ...lines.map((l) => `-# ${l}`), when].join('\n'),
        });
    },
});
