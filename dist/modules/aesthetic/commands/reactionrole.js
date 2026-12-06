/**
 * Reaction roles.
 *
 * React to a message, get a role; remove the reaction, lose it. Bindings are
 * keyed by message and emoji, and the listeners fetch partials because a
 * reaction on an old, uncached message arrives partial.
 */
import { Events, PermissionFlagsBits, } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UsageError } from '../../../core/errors.js';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';
export class ReactionRoleEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.MessageReactionAdd, (reaction, user) => {
            void this.apply(reaction, user, true).catch((err) => logger.warn({ err }, 'reaction role add failed'));
        });
        this.client.on(Events.MessageReactionRemove, (reaction, user) => {
            void this.apply(reaction, user, false).catch(() => undefined);
        });
    }
    async apply(reaction, user, adding) {
        if (user.bot)
            return;
        if (reaction.partial)
            reaction = await reaction.fetch().catch(() => reaction);
        if (!reaction.message.guildId)
            return;
        // Matched by the emoji's ID (or the character itself), so an animated emoji — saved as <a:name:id>
        // but reacted as <:name:id> before — and a heart with or without its variation mark still match.
        const key = reaction.emoji.id ?? emojiKey(reaction.emoji.name ?? '');
        const bindings = await db.select().from(schema.reactionRoles).where(eq(schema.reactionRoles.messageId, reaction.message.id));
        const binding = bindings.find((b) => emojiKey(b.emoji) === key);
        if (!binding)
            return;
        const guild = this.client.guilds.cache.get(reaction.message.guildId);
        const member = await guild?.members.fetch(user.id).catch(() => null);
        const role = guild?.roles.cache.get(binding.roleId);
        if (!member || !role)
            return;
        const me = guild.members.me;
        if (me.roles.highest.comparePositionTo(role) <= 0)
            return;
        if (adding)
            await member.roles.add(role, 'Reaction role').catch(() => undefined);
        else
            await member.roles.remove(role, 'Reaction role removed').catch(() => undefined);
    }
}
/** One emoji as a comparable key: a custom emoji's ID, or the character without variation marks. */
export function emojiKey(raw) {
    const text = String(raw ?? '').trim();
    const custom = /^<a?:\w+:(\d{17,20})>$/.exec(text) ?? /^(\d{17,20})$/.exec(text);
    return custom ? custom[1] : text.replace(/\uFE0F/g, '');
}
/** `123…` (a message here) or a message link (any channel in this server): { channelId, messageId }. */
function messageRef(ctx, raw) {
    const link = /channels\/(\d{17,20}|@me)\/(\d{17,20})\/(\d{17,20})/.exec(String(raw ?? ''));
    if (link)
        return link[1] === ctx.guild.id ? { channelId: link[2], messageId: link[3] } : null;
    return /^\d{17,20}$/.test(raw ?? '') ? { channelId: ctx.channel.id, messageId: raw } : null;
}
/* -------------------------------------------------------------- commands */
export const reactionrole = defineCommand({
    name: 'reactionrole',
    // 'rr' went to role restore (hesis asked for ,rr, 2026-12-01).
    aliases: ['reactrole', 'rrole', 'reactionroles'],
    module: 'Aesthetic',
    description: 'Give roles when people react to a message',
    userPermissions: [PermissionFlagsBits.ManageRoles],
    botPermissions: [PermissionFlagsBits.ManageRoles, PermissionFlagsBits.AddReactions],
    subcommands: {
        add: {
            name: 'add', module: 'Aesthetic',
            description: 'Bind an emoji on a message to a role',
            usage: 'reactionrole add <message ID or link> <emoji> <@role>',
            examples: ['reactionrole add 123456789 🎮 @Gamer'],
            execute: async (ctx) => {
                const messageId = ctx.args[0];
                const ref = messageRef(ctx, messageId);
                if (!ref)
                    throw new UsageError('Give the message ID (or its link) first.', 'Right-click the message → Copy Message Link works from any channel.');
                const emoji = ctx.args[1];
                if (!emoji)
                    throw new UsageError('Give the emoji to react with.');
                ctx.args.splice(0, 2);
                const role = await ctx.resolveRole(0);
                if (role.managed)
                    throw new UsageError(`${role} is managed by an integration.`);
                if (ctx.me.roles.highest.comparePositionTo(role) <= 0)
                    throw new UsageError(`${role} sits above Rival's highest role.`);
                // Find the message and add the reaction, so the emoji is already there.
                const channel = ref.channelId === ctx.channel.id ? ctx.channel : await ctx.guild.channels.fetch(ref.channelId).catch(() => null);
                const message = await channel?.messages?.fetch(ref.messageId).catch(() => null);
                if (!message)
                    throw new NotFoundError(ref.channelId === ctx.channel.id ? 'No message with that ID in this channel.' : 'rival can\'t find or see that message.', 'Use its link to point at a message in another channel.');
                await message.react(emoji).catch(() => { throw new UsageError('Could not react with that emoji. Is it from another server?'); });
                await db.insert(schema.reactionRoles)
                    .values({ guildId: ctx.guild.id, messageId: ref.messageId, channelId: ref.channelId, emoji, roleId: role.id })
                    .onConflictDoUpdate({ target: [schema.reactionRoles.messageId, schema.reactionRoles.emoji], set: { roleId: role.id } });
                return ctx.ok(`Reacting with ${emoji} on that message now gives ${role}.`);
            },
        },
        remove: {
            name: 'remove', aliases: ['delete'], module: 'Aesthetic',
            description: 'Remove a reaction role binding',
            usage: 'reactionrole remove <message ID or link> <emoji>',
            execute: async (ctx) => {
                const messageId = ctx.args[0];
                const emoji = ctx.args[1];
                if (!messageId || !emoji)
                    throw new UsageError('Give the message ID and the emoji.');
                const id = /(\d{17,20})\/?$/.exec(messageId)?.[1] ?? messageId;
                const rows = await db.select().from(schema.reactionRoles).where(and(eq(schema.reactionRoles.guildId, ctx.guild.id), eq(schema.reactionRoles.messageId, id)));
                const match = rows.filter((r) => emojiKey(r.emoji) === emojiKey(emoji));
                const removed = [];
                for (const r of match)
                    removed.push(...await db.delete(schema.reactionRoles).where(and(eq(schema.reactionRoles.messageId, r.messageId), eq(schema.reactionRoles.emoji, r.emoji))).returning());
                if (!removed.length)
                    throw new NotFoundError('No binding for that message and emoji.');
                return ctx.ok('Reaction role removed.');
            },
        },
        list: {
            name: 'list', module: 'Aesthetic',
            description: 'Every reaction role in the server',
            execute: async (ctx) => {
                const rows = await db.select().from(schema.reactionRoles)
                    .where(eq(schema.reactionRoles.guildId, ctx.guild.id)).limit(25);
                if (!rows.length)
                    return ctx.warn('No reaction roles set up.');
                return ctx.send({
                    title: 'Reaction roles',
                    description: rows.map((r) => `${r.emoji} → <@&${r.roleId}> · [message](https://discord.com/channels/${ctx.guild.id}/${r.channelId}/${r.messageId})`).join('\n'),
                });
            },
        },
    },
});
//# sourceMappingURL=reactionrole.js.map