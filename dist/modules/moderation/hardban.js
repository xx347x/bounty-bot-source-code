/**
 * Hardbans and channel nukes.
 *
 * A hardban is a ban that cannot be undone by accident. If anyone lifts it
 * (another moderator, another bot, the server settings), bounty bans the
 * person again straight away, and if they ever get back in, they are banned
 * on join. Only `unhardban` clears it.
 *
 * Nuke clones a channel with its settings and permissions, then deletes the
 * original: the quickest way to wipe a flooded channel. It asks first.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, Events, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { cid } from '../../core/client.js';
import { defineCommand } from '../../core/command.js';
import { assertHierarchy } from '../../core/middleware.js';
import { NotFoundError, PermissionError, UsageError } from '../../core/errors.js';
import { emoji } from '../../core/emoji.js';
import { ts, buildEmbed } from '../../core/branding.js';
import { logger } from '../../core/logger.js';
import { modCard } from './card.js';
import { saveRoles } from './rolerestore.js';

/* ================================================================ engine */

export class HardbanEngine {
    /** guildId → Set of hardbanned user ids. Small, so kept whole in memory. */
    cache = new Map();
    constructor(client) {
        this.client = client;
    }
    async load() {
        const rows = await db.select({ guildId: schema.hardBans.guildId, userId: schema.hardBans.userId }).from(schema.hardBans).catch(() => []);
        this.cache.clear();
        for (const r of rows) {
            if (!this.cache.has(r.guildId))
                this.cache.set(r.guildId, new Set());
            this.cache.get(r.guildId).add(r.userId);
        }
        logger.info({ hardbans: rows.length }, 'hardbans loaded');
    }
    has(guildId, userId) {
        return this.cache.get(guildId)?.has(userId) ?? false;
    }
    attach() {
        const ready = () => void this.load();
        if (this.client.isReady())
            ready();
        else
            this.client.once('clientReady', ready);
        // Someone lifted the ban: put it straight back.
        this.client.on(Events.GuildBanRemove, async (ban) => {
            if (!this.has(ban.guild.id, ban.user.id))
                return;
            const row = await this.get(ban.guild.id, ban.user.id).catch(() => null);
            await ban.guild.bans.create(ban.user.id, { reason: row?.personal ? `myban by ${row.moderatorId}: only they can lift it (myban lift)` : 'Hardban: this ban can only be lifted with unhardban' })
                .then(() => logger.info({ guild: ban.guild.id, user: ban.user.id }, 'hardban re-applied after an unban'))
                .catch((err) => logger.warn({ err: err?.message, guild: ban.guild.id }, 'could not re-apply hardban'));
        });
        // They got back in somehow (a ban that never landed, a rejoin race).
        this.client.on(Events.GuildMemberAdd, async (member) => {
            if (!this.has(member.guild.id, member.id))
                return;
            await member.ban({ reason: 'Hardban: this ban can only be lifted with unhardban' }).catch(() => undefined);
        });
    }
    async get(guildId, userId) {
        const [row] = await db.select().from(schema.hardBans).where(and(eq(schema.hardBans.guildId, guildId), eq(schema.hardBans.userId, userId)));
        return row ?? null;
    }
    /** `personal`: a myban, which only `moderatorId` can lift. */
    async add(guild, userId, moderatorId, reason, { personal = false } = {}) {
        await db.insert(schema.guilds).values({ id: guild.id }).onConflictDoNothing();
        await db.insert(schema.hardBans).values({ guildId: guild.id, userId, moderatorId, reason, personal })
            .onConflictDoUpdate({ target: [schema.hardBans.guildId, schema.hardBans.userId], set: { moderatorId, reason, personal, createdAt: new Date() } });
        if (!this.cache.has(guild.id))
            this.cache.set(guild.id, new Set());
        this.cache.get(guild.id).add(userId);
        await saveRoles(guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null), 'ban');
        await guild.bans.create(userId, { reason: `${personal ? 'myban' : 'Hardban'} by ${moderatorId}: ${reason ?? 'no reason'}`, deleteMessageSeconds: 0 });
    }
    async remove(guild, userId, { unban = true } = {}) {
        const deleted = await db.delete(schema.hardBans)
            .where(and(eq(schema.hardBans.guildId, guild.id), eq(schema.hardBans.userId, userId))).returning();
        this.cache.get(guild.id)?.delete(userId);
        // Only lift the Discord ban when a hardban was actually removed: a normal
        // ban on someone who was never hardbanned must be left alone.
        if (unban && deleted.length)
            await guild.bans.remove(userId, 'Hardban lifted').catch(() => undefined);
        return deleted.length > 0;
    }
    list(guildId) {
        return db.select().from(schema.hardBans).where(eq(schema.hardBans.guildId, guildId)).orderBy(sql `${schema.hardBans.createdAt} DESC`);
    }
}

/** Case numbers, the same way every other moderation action gets one. */
async function openCase(ctx, kind, target, reason) {
    const [config] = await db.insert(schema.guildModeration)
        .values({ guildId: ctx.guild.id, nextCaseNumber: 2 })
        .onConflictDoUpdate({ target: schema.guildModeration.guildId, set: { nextCaseNumber: sql `${schema.guildModeration.nextCaseNumber} + 1` } })
        .returning();
    const caseNumber = (config?.nextCaseNumber ?? 2) - 1;
    const [row] = await db.insert(schema.modCases).values({
        guildId: ctx.guild.id, caseNumber, kind, targetId: target, moderatorId: ctx.author.id,
        reason: reason ?? null, restoreRoleIds: [], active: true,
    }).returning();
    return row;
}
const engineOf = (ctx) => {
    if (!ctx.client.hardbans)
        throw new UsageError('Hardbans are still starting up. Try again in a moment.');
    return ctx.client.hardbans;
};
const idFrom = (raw) => raw?.match(/^<@!?(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw ?? '') ? raw : null);

/* ================================================================ ban hard / unhard / hardlist */

// Hardbans are strong: only admins can place or lift them.
const ADMIN = { userPermissions: [PermissionFlagsBits.Administrator], botPermissions: [PermissionFlagsBits.BanMembers] };

export const hardbanSubcommands = {
    hard: {
        name: 'hard', aliases: ['hardban', 'perma'], module: 'Moderation', ...ADMIN,
        description: 'Ban someone permanently: unbans are reversed, rejoins are banned',
        usage: 'ban hard <user|id> [reason]',
        execute: async (ctx) => {
            const id = idFrom(ctx.args[0]);
            if (!id)
                throw new UsageError('Mention someone or give their user ID.', `Example: ${ctx.guildConfig.prefix}hardban @user raiding`);
            if (id === ctx.author.id)
                throw new UsageError('You cannot hardban yourself.');
            if (id === ctx.client.user.id)
                throw new UsageError('Nice try.');
            const member = await ctx.guild.members.fetch(id).catch(() => null);
            if (member)
                assertHierarchy(ctx.member, member, 'hardban');
            const user = member?.user ?? await ctx.client.users.fetch(id).catch(() => null);
            if (!user)
                throw new NotFoundError(`No Discord user has the ID \`${id}\`.`);
            const reason = ctx.rest(1) || null;
            await engineOf(ctx).add(ctx.guild, id, ctx.author.id, reason);
            const record = await openCase(ctx, 'hardban', id, reason);
            return modCard(ctx, { verb: 'Hardbanned', icon: 'hammer', user, reason, caseNumber: record.caseNumber, note: `Unbans are reversed and rejoins are banned. Lift it with ${ctx.guildConfig.prefix}unhardban` });
        },
    },
    unhard: {
        name: 'unhard', aliases: ['unhardban', 'hardunban'], module: 'Moderation', ...ADMIN,
        description: 'Lift a hardban and unban them',
        usage: 'ban unhard <user_id> [reason]',
        execute: async (ctx) => {
            const id = idFrom(ctx.args[0]);
            if (!id)
                throw new UsageError('Give the user ID to lift the hardban for.');
            const row = await engineOf(ctx).get(ctx.guild.id, id);
            if (row?.personal)
                throw new PermissionError(`That is <@${row.moderatorId}>'s myban: only they can lift it, with \`${ctx.guildConfig.prefix}myban lift\`.`);
            const lifted = await engineOf(ctx).remove(ctx.guild, id);
            if (!lifted)
                throw new NotFoundError(`\`${id}\` is not hardbanned here.`);
            const record = await openCase(ctx, 'unban', id, ctx.rest(1) || 'Hardban lifted');
            return ctx.ok(`Lifted the hardban on \`${id}\` and unbanned them · case **#${record.caseNumber}**`);
        },
    },
    hardlist: {
        name: 'hardlist', aliases: ['hardbans'], module: 'Moderation',
        userPermissions: [PermissionFlagsBits.BanMembers],
        description: 'Everyone who is hardbanned here',
        usage: 'ban hardlist',
        execute: async (ctx) => {
            const rows = await engineOf(ctx).list(ctx.guild.id);
            if (!rows.length)
                return ctx.ok('Nobody is hardbanned here.');
            const lines = await Promise.all(rows.slice(0, 25).map(async (r) => {
                const user = await ctx.client.users.fetch(r.userId).catch(() => null);
                return `${emoji('hammer')} **${user?.username ?? 'Unknown user'}** \`${r.userId}\`${r.personal ? ' · myban' : ''}\n-# ${r.reason ?? 'No reason'} · by <@${r.moderatorId}> ${ts(r.createdAt)}`;
            }));
            return ctx.send({
                title: `Hardbans · ${rows.length}`,
                description: lines.join('\n') + (rows.length > 25 ? `\n-# …and ${rows.length - 25} more` : ''),
            });
        },
    },
};

/* ================================================================ purge nuke */

const NUKE = 'nuke';
export const nukeSubcommand = {
    name: 'nuke', aliases: ['wipe'], module: 'Moderation',
    userPermissions: [PermissionFlagsBits.ManageChannels],
    botPermissions: [PermissionFlagsBits.ManageChannels],
    description: 'Wipe this channel by recreating it with the same settings',
    usage: 'purge nuke',
    execute: async (ctx) => {
        const channel = ctx.channel;
        if (!channel?.guild || typeof channel.clone !== 'function')
            throw new UsageError('Run this in the channel you want to nuke.');
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid.build(NUKE, 'go', channel.id, ctx.author.id)).setLabel('Nuke it').setEmoji(emoji('bomb')).setStyle(ButtonStyle.Danger), new ButtonBuilder().setCustomId(cid.build(NUKE, 'cancel', channel.id, ctx.author.id)).setLabel('Cancel').setStyle(ButtonStyle.Secondary));
        // Embed plus buttons together: the title/description shortcut would drop the buttons.
        return ctx.send({
            embeds: [buildEmbed({}, {
                    tone: 'warn',
                    title: `Nuke #${channel.name}?`,
                    description: 'This deletes the channel and every message in it, then recreates it empty with the same name, topic and permissions.\n-# Only you can confirm. This cannot be undone.',
                    timestamp: false,
                })],
            components: [row],
        });
    },
};
export function registerNuke(client) {
    client.registerComponent({
        namespace: NUKE,
        async execute(interaction, [action, channelId, ownerId]) {
            if (!interaction.isButton())
                return;
            if (interaction.user.id !== ownerId) {
                await interaction.reply({ content: 'Only the person who ran it can confirm.', flags: MessageFlags.Ephemeral });
                return;
            }
            if (action === 'cancel') {
                await interaction.update({ content: 'Nuke cancelled.', embeds: [], components: [] });
                return;
            }
            const channel = interaction.guild?.channels.cache.get(channelId);
            if (!channel) {
                await interaction.reply({ content: 'That channel is already gone.', flags: MessageFlags.Ephemeral });
                return;
            }
            const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
            if (!member?.permissionsIn(channel).has(PermissionFlagsBits.ManageChannels)) {
                await interaction.reply({ content: 'You need Manage Channels here.', flags: MessageFlags.Ephemeral });
                return;
            }
            await interaction.deferUpdate();
            const position = channel.rawPosition;
            const fresh = await channel.clone({ reason: `Nuked by ${interaction.user.tag}` });
            await fresh.setPosition(position).catch(() => undefined);
            await channel.delete(`Nuked by ${interaction.user.tag}`);
            await fresh.send({ content: `${emoji('bomb')} Channel nuked by ${interaction.user}.`, allowedMentions: { parse: [] } }).catch(() => undefined);
        },
    });
}

/* ================================================================ myban (2026-11-27) */

/**
 * `myban <user> [reason]`: a ban only the person who placed it can lift (hesis: "bans a user that only you can unban,
 * nobody else can lift"). It is a hardban with `personal` set: unbans by anyone else are reversed, rejoins are banned,
 * and `unhardban` refuses it. One way out so it can never be stuck for good: when the person who placed it has left
 * the server, the server owner can lift it.
 */
export const myban = defineCommand({
    name: 'myban',
    aliases: ['personalban', 'pban'],
    module: 'Moderation',
    description: 'Ban someone so that only you can unban them, nobody else can lift it',
    usage: 'myban <user|id> [reason]',
    examples: ['myban @someone stop', 'myban lift @someone', 'myban list'],
    userPermissions: [PermissionFlagsBits.BanMembers],
    botPermissions: [PermissionFlagsBits.BanMembers],
    execute: async (ctx) => {
        const id = idFrom(ctx.args[0]);
        if (!id)
            throw new UsageError('Mention someone or give their user ID.', `Example: ${ctx.guildConfig.prefix}myban @user`);
        if (id === ctx.author.id)
            throw new UsageError('You cannot myban yourself.');
        if (id === ctx.client.user.id)
            throw new UsageError('Nice try.');
        const existing = await engineOf(ctx).get(ctx.guild.id, id);
        if (existing && existing.moderatorId !== ctx.author.id)
            throw new UsageError(existing.personal ? `They already have <@${existing.moderatorId}>'s myban.` : 'They are already hardbanned.');
        const member = await ctx.guild.members.fetch(id).catch(() => null);
        if (member)
            assertHierarchy(ctx.member, member, 'ban');
        const user = member?.user ?? await ctx.client.users.fetch(id).catch(() => null);
        if (!user)
            throw new NotFoundError(`No Discord user has the ID \`${id}\`.`);
        const reason = ctx.rest(1) || null;
        await engineOf(ctx).add(ctx.guild, id, ctx.author.id, reason, { personal: true });
        const record = await openCase(ctx, 'hardban', id, reason ? `myban: ${reason}` : 'myban');
        return modCard(ctx, { verb: 'Banned (myban)', icon: 'hammer', user, reason, caseNumber: record.caseNumber, note: `Only you can lift this, with ${ctx.guildConfig.prefix}myban lift. Unbans by anyone else are reversed.` });
    },
    subcommands: {
        lift: {
            name: 'lift', aliases: ['unban', 'remove', 'undo'], module: 'Moderation',
            userPermissions: [PermissionFlagsBits.BanMembers], botPermissions: [PermissionFlagsBits.BanMembers],
            description: 'Lift your myban and unban them',
            usage: 'myban lift <user_id> [reason]',
            execute: async (ctx) => {
                const id = idFrom(ctx.args[0]);
                if (!id)
                    throw new UsageError('Give the user ID.');
                const row = await engineOf(ctx).get(ctx.guild.id, id);
                if (!row?.personal)
                    throw new NotFoundError(`\`${id}\` has no myban here.`);
                const mine = row.moderatorId === ctx.author.id;
                const placerGone = !mine && ctx.author.id === ctx.guild.ownerId && !(await ctx.guild.members.fetch(row.moderatorId).catch(() => null));
                if (!mine && !placerGone)
                    throw new PermissionError(`Only <@${row.moderatorId}> can lift this myban.`);
                await engineOf(ctx).remove(ctx.guild, id);
                const record = await openCase(ctx, 'unban', id, ctx.rest(1) || 'myban lifted');
                return ctx.ok(`Lifted the myban on \`${id}\` and unbanned them · case **#${record.caseNumber}**`);
            },
        },
        list: {
            name: 'list', aliases: ['mine'], module: 'Moderation', userPermissions: [PermissionFlagsBits.BanMembers],
            description: 'Your mybans here',
            execute: async (ctx) => {
                const rows = (await engineOf(ctx).list(ctx.guild.id)).filter((r) => r.personal && r.moderatorId === ctx.author.id);
                if (!rows.length)
                    return ctx.ok('You have no mybans here.');
                return ctx.send({ title: `Your mybans · ${rows.length}`, description: rows.slice(0, 25).map((r) => `\`${r.userId}\` <@${r.userId}>\n-# ${r.reason ?? 'No reason'} · ${ts(r.createdAt)}`).join('\n') });
            },
        },
    },
});
