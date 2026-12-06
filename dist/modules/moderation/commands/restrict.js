/**
 * Small restrictions: image mute, reaction mute, and locked nicknames.
 *
 * imute / rmute set channel permission overwrites for one member, in this
 * channel or in every text channel ("all"). forcenick keeps a member's
 * nickname: if anyone changes it, bounty changes it back.
 */
import { ChannelType, Events, PermissionFlagsBits } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { assertHierarchy } from '../../../core/middleware.js';
import { logger } from '../../../core/logger.js';
import { db, schema } from '../../../db/index.js';

const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildVoice, ChannelType.GuildStageVoice];
/** "#channel", "all", or the current channel. */
function targets(ctx, raw) {
    if (/^(all|everywhere|server)$/i.test(raw ?? ''))
        return [...ctx.guild.channels.cache.values()].filter((c) => TEXT.includes(c.type) && c.permissionOverwrites);
    const id = raw?.match(/^<#(\d{17,20})>$/)?.[1];
    const ch = id ? ctx.guild.channels.cache.get(id) : ctx.channel;
    if (!ch?.permissionOverwrites)
        throw new UsageError('Pick a normal channel, or "all".');
    return [ch];
}
async function setPerms(ctx, perms, value, label) {
    const member = await ctx.resolveMember(0);
    assertHierarchy(ctx.member, member, label);
    const channels = targets(ctx, ctx.args[1]);
    let done = 0;
    for (const ch of channels) {
        const ok = await ch.permissionOverwrites.edit(member.id, Object.fromEntries(perms.map((p) => [p, value])), { reason: `${label} by ${ctx.author.tag}` })
            .then(() => true).catch(() => false);
        if (ok) done += 1;
    }
    const where = channels.length === 1 ? `${channels[0]}` : `${done} channels`;
    return { member, where, done };
}
const restrictive = (name, aliases, perms, verb, undo) => ({
    on: defineCommand({
        name, aliases, module: 'Moderation', slash: false,
        description: `Stop a member ${verb} in this channel (or "all")`,
        usage: `${name} <member> [#channel | all]`,
        userPermissions: [PermissionFlagsBits.ManageRoles],
        botPermissions: [PermissionFlagsBits.ManageRoles],
        execute: async (ctx) => {
            const r = await setPerms(ctx, perms, false, name);
            return ctx.ok(`${r.member} can no longer ${verb.replace('from ', '')} in ${r.where}.`);
        },
    }),
    off: defineCommand({
        name: undo, aliases: [], module: 'Moderation', slash: false,
        description: `Undo ${name}`,
        usage: `${undo} <member> [#channel | all]`,
        userPermissions: [PermissionFlagsBits.ManageRoles],
        botPermissions: [PermissionFlagsBits.ManageRoles],
        execute: async (ctx) => {
            const r = await setPerms(ctx, perms, null, undo);
            return ctx.ok(`${r.member} can ${verb.replace('from ', '')} again in ${r.where}.`);
        },
    }),
});
const image = restrictive('imute', ['imagemute', 'mediamute'], ['AttachFiles', 'EmbedLinks'], 'from posting images and links', 'iunmute');
const reacts = restrictive('rmute', ['reactionmute'], ['AddReactions', 'UseExternalEmojis'], 'from adding reactions', 'runmute');
export const imute = image.on;
export const iunmute = image.off;
export const rmute = reacts.on;
export const runmute = reacts.off;

/* ---------------------------------------------------------------- forcenick */
const fn = schema.forcedNicknames;
export class ForceNickEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.GuildMemberUpdate, (before, after) => {
            if (before.nickname === after.nickname)
                return;
            void (async () => {
                const [row] = await db.select().from(fn).where(and(eq(fn.guildId, after.guild.id), eq(fn.userId, after.id))).limit(1);
                if (row && after.nickname !== row.nickname && after.manageable)
                    await after.setNickname(row.nickname, 'Nickname is locked (forcenick)').catch(() => undefined);
            })().catch((err) => logger.debug({ err: err.message }, 'forcenick failed'));
        });
    }
}
export const forcenick = defineCommand({
    name: 'forcenick',
    aliases: ['forcenickname', 'locknick'],
    module: 'Moderation',
    description: 'Lock a member\'s nickname so it cannot be changed ("off" to unlock)',
    usage: 'forcenick <member> <nickname | off>',
    examples: ['forcenick @someone behave', 'forcenick @someone off'],
    slash: false,
    userPermissions: [PermissionFlagsBits.ManageNicknames],
    botPermissions: [PermissionFlagsBits.ManageNicknames],
    execute: async (ctx) => {
        const member = await ctx.resolveMember(0);
        const nick = ctx.rest(1);
        if (!nick)
            throw new UsageError('Give the nickname to lock, or "off".');
        if (/^off$/i.test(nick)) {
            const gone = await db.delete(fn).where(and(eq(fn.guildId, ctx.guild.id), eq(fn.userId, member.id))).returning();
            return ctx.ok(gone.length ? `${member}'s nickname is unlocked.` : `${member}'s nickname was not locked.`);
        }
        if (nick.length > 32)
            throw new UsageError('Nicknames are at most 32 characters.');
        assertHierarchy(ctx.member, member, 'rename');
        await member.setNickname(nick, `forcenick by ${ctx.author.tag}`);
        await db.insert(schema.guilds).values({ id: ctx.guild.id }).onConflictDoNothing();
        await db.insert(fn).values({ guildId: ctx.guild.id, userId: member.id, nickname: nick, setBy: ctx.author.id })
            .onConflictDoUpdate({ target: [fn.guildId, fn.userId], set: { nickname: nick, setBy: ctx.author.id } });
        return ctx.ok(`${member}'s nickname is locked to **${nick}**.`);
    },
    subcommands: {
        list: {
            name: 'list', module: 'Moderation', userPermissions: [PermissionFlagsBits.ManageNicknames],
            description: 'Every locked nickname here',
            execute: async (ctx) => {
                const rows = await db.select().from(fn).where(eq(fn.guildId, ctx.guild.id));
                return ctx.send({ title: `Locked nicknames (${rows.length})`, description: rows.map((r) => `<@${r.userId}> → **${r.nickname}**`).join('\n').slice(0, 3900) || 'None.' });
            },
        },
    },
});
