/**
 * Leaderboard boards (hesis, 2026-12-05, with another bot's as the example): a channel where rival keeps the server's
 * leaderboards as pictures and refreshes them about every 12 minutes, editing the same messages.
 *
 *   ,boards            the panel: pick the channel and the boards, Update now, Turn off / on
 *   Boards: XP (all time), Messages (all time), Voice (all time), Weekly messages, Weekly voice (the last 7 days).
 *
 * Messages and voice come from the activity stats rival already keeps (activity_messages, activity_voice), XP from
 * leveling. Each board is a picture from core/leaderboardimg.js, the same look as rival's other leaderboards.
 * Slash: /server boards.
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits, StringSelectMenuBuilder } from 'discord.js';
import { eq, sql } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { logger } from '../../../core/logger.js';
import { renderLeaderboard } from '../../../core/leaderboardimg.js';
import { db, getGuildConfig, schema } from '../../../db/index.js';

const NS = 'lbb';
const T = schema.boardChannels;
const EVERY_MS = 12 * 60_000;
const ROWS = 10;
export const KINDS = {
    xp: { label: 'XP', column: 'XP' },
    messages: { label: 'Messages', column: 'Messages' },
    voice: { label: 'Voice', column: 'Time' },
    weekly_messages: { label: 'Weekly Messages', column: 'Messages' },
    weekly_voice: { label: 'Weekly Voice', column: 'Time' },
};
const hours = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m`);
const rowsOf = async (r) => r.rows ?? r;

async function configOf(guildId) {
    const [row] = await db.select().from(T).where(eq(T.guildId, guildId)).limit(1);
    return row ?? null;
}
async function save(guildId, patch) {
    await getGuildConfig(guildId);
    const [row] = await db.insert(T).values({ guildId, ...patch, updatedAt: new Date() })
        .onConflictDoUpdate({ target: T.guildId, set: { ...patch, updatedAt: new Date() } }).returning();
    return row;
}

/** The top members for one board: [{ userId, value }]. */
async function topFor(guildId, kind) {
    const week = sql`current_date - 6`;
    const q = {
        xp: sql`SELECT user_id, xp::bigint AS v FROM level_users WHERE guild_id = ${guildId} AND xp > 0 ORDER BY xp DESC LIMIT ${ROWS + 10}`,
        messages: sql`SELECT user_id, SUM(count)::bigint AS v FROM activity_messages WHERE guild_id = ${guildId} GROUP BY user_id ORDER BY v DESC LIMIT ${ROWS + 10}`,
        voice: sql`SELECT user_id, SUM(seconds)::bigint AS v FROM activity_voice WHERE guild_id = ${guildId} GROUP BY user_id ORDER BY v DESC LIMIT ${ROWS + 10}`,
        weekly_messages: sql`SELECT user_id, SUM(count)::bigint AS v FROM activity_messages WHERE guild_id = ${guildId} AND day >= ${week} GROUP BY user_id ORDER BY v DESC LIMIT ${ROWS + 10}`,
        weekly_voice: sql`SELECT user_id, SUM(seconds)::bigint AS v FROM activity_voice WHERE guild_id = ${guildId} AND day >= ${week} GROUP BY user_id ORDER BY v DESC LIMIT ${ROWS + 10}`,
    }[kind];
    const rows = await rowsOf(await db.execute(q));
    return rows.map((r) => ({ userId: r.user_id, value: Number(r.v) })).filter((r) => r.value > 0);
}
/** One board as a picture. Members who left are skipped. */
async function boardPicture(guild, kind) {
    const top = await topFor(guild.id, kind);
    const rows = [];
    for (const r of top) {
        const member = guild.members.cache.get(r.userId) ?? await guild.members.fetch(r.userId).catch(() => null);
        if (!member || member.user.bot)
            continue;
        rows.push({
            rank: rows.length + 1, name: member.displayName, avatar: member.displayAvatarURL({ extension: 'png', size: 64, forceStatic: true }),
            value: kind.includes('voice') ? hours(r.value) : r.value.toLocaleString('en-GB'),
        });
        if (rows.length >= ROWS)
            break;
    }
    const k = KINDS[kind];
    const png = await renderLeaderboard({
        title: `${guild.name} · ${k.label}`.slice(0, 60),
        subtitle: kind.startsWith('weekly') ? 'The last 7 days' : 'All time',
        column: k.column, rows,
        footer: `Updated ${new Date().toISOString().slice(11, 16)} UTC · every 12 minutes`,
        empty: kind === 'xp' ? 'Nobody has XP yet. Leveling needs to be on.' : 'Nothing counted yet.',
    });
    return new AttachmentBuilder(png, { name: `${kind}.png` });
}
/** Posts or edits every chosen board in the channel. Returns how many were drawn. */
export async function refreshBoards(guild, cfg) {
    const channel = cfg?.channelId ? guild.channels.cache.get(cfg.channelId) : null;
    if (!cfg?.enabled || !channel?.isTextBased?.())
        return 0;
    const messages = { ...(cfg.messages ?? {}) };
    let drawn = 0;
    for (const kind of cfg.kinds.filter((k) => KINDS[k])) {
        const file = await boardPicture(guild, kind).catch((err) => { logger.debug({ err: err?.message }, 'boards: draw failed'); return null; });
        if (!file)
            continue;
        const old = messages[kind] ? await channel.messages.fetch(messages[kind]).catch(() => null) : null;
        if (old?.editable) {
            await old.edit({ files: [file], attachments: [] }).catch(() => undefined);
        }
        else {
            const sent = await channel.send({ files: [file] }).catch(() => null);
            if (sent)
                messages[kind] = sent.id;
        }
        drawn += 1;
    }
    // Boards taken off the list lose their message.
    for (const [kind, id] of Object.entries(messages)) {
        if (cfg.kinds.includes(kind))
            continue;
        await channel.messages.delete(id).catch(() => undefined);
        delete messages[kind];
    }
    await save(guild.id, { messages });
    return drawn;
}

/* ------------------------------------------------------------------ the panel */
function panel(guild, cfg, owner) {
    const on = cfg?.enabled !== false;
    const kinds = cfg?.kinds ?? ['xp', 'messages', 'voice'];
    const channel = cfg?.channelId ? guild.channels.cache.get(cfg.channelId) : null;
    const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Leaderboard Boards')
        .setDescription([
            `**Channel:** ${channel ? `${channel}` : cfg?.channelId ? '*deleted channel, pick a new one*' : '*none yet, pick one below*'}`,
            `**Status:** ${on ? 'on' : 'off'}`,
            '',
            ...Object.entries(KINDS).map(([k, v]) => `${kinds.includes(k) ? '✅' : '⬜'} ${kinds.includes(k) ? `**${v.label}**` : v.label}`),
            '',
            '-# Boards update about every 12 minutes · pick boards in the menu below',
        ].join('\n'));
    return {
        embeds: [embed],
        components: [
            new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId(cid.build(NS, 'ch', owner)).setPlaceholder('Boards channel')
                .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
            new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'kinds', owner)).setPlaceholder('Pick the boards')
                .setMinValues(1).setMaxValues(Object.keys(KINDS).length)
                .addOptions(Object.entries(KINDS).map(([k, v]) => ({ label: v.label, value: k, default: kinds.includes(k) })))),
            new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(cid.build(NS, 'now', owner)).setLabel('Update now').setStyle(ButtonStyle.Secondary).setDisabled(!channel || !on),
                new ButtonBuilder().setCustomId(cid.build(NS, 'toggle', owner)).setLabel(on ? 'Turn off' : 'Turn on').setStyle(on ? ButtonStyle.Danger : ButtonStyle.Success)),
        ],
        allowedMentions: { parse: [] },
    };
}

export const boards = defineCommand({
    name: 'boards',
    aliases: ['lbboards', 'leaderboardboards'],
    module: 'Utility',
    description: 'Keep XP, messages and voice leaderboards as pictures in a channel, refreshed every 12 minutes',
    usage: 'boards',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    execute: async (ctx) => ctx.send(panel(ctx.guild, await configOf(ctx.guild.id), ctx.author.id)),
});

export function registerBoards(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, owner]) {
            if (!interaction.inCachedGuild())
                return;
            if (owner && owner !== interaction.user.id && !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild))
                return interaction.reply({ content: 'You need Manage Server to change the boards.', flags: MessageFlags.Ephemeral });
            const guild = interaction.guild;
            let cfg = await configOf(guild.id);
            if (action === 'ch' && interaction.isChannelSelectMenu()) {
                const channel = guild.channels.cache.get(interaction.values[0]);
                const perms = channel?.permissionsFor(guild.members.me);
                if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles]))
                    return interaction.reply({ content: `rival can't post pictures in ${channel}: it needs View Channel, Send Messages and Attach Files there.`, flags: MessageFlags.Ephemeral });
                cfg = await save(guild.id, { channelId: channel.id, messages: {} });
            }
            else if (action === 'kinds' && interaction.isStringSelectMenu()) {
                cfg = await save(guild.id, { kinds: interaction.values.filter((k) => KINDS[k]) });
            }
            else if (action === 'toggle' && interaction.isButton()) {
                cfg = await save(guild.id, { enabled: !(cfg?.enabled !== false) });
            }
            else if (action === 'now' && interaction.isButton()) {
                await interaction.deferUpdate();
                const drawn = await refreshBoards(guild, cfg);
                await interaction.followUp({ content: drawn ? `Updated ${drawn} board${drawn === 1 ? '' : 's'}.` : 'Nothing to update: pick a channel and some boards first.', flags: MessageFlags.Ephemeral });
                return;
            }
            await interaction.update(panel(guild, cfg, owner));
            // A new channel or board list shows straight away rather than in up to 12 minutes.
            if (action !== 'toggle' || cfg.enabled)
                void refreshBoards(guild, cfg).catch(() => undefined);
        },
    });
    const tick = async () => {
        const rows = await db.select().from(T).where(eq(T.enabled, true)).catch(() => []);
        for (const cfg of rows) {
            const guild = client.guilds.cache.get(cfg.guildId);
            if (guild)
                await refreshBoards(guild, cfg).catch((err) => logger.debug({ err: err?.message, guildId: cfg.guildId }, 'boards: refresh failed'));
        }
    };
    setInterval(() => void tick(), EVERY_MS).unref?.();
}
