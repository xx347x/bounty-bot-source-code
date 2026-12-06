/**
 * Lookups.
 *
 * All of these are read-only and get hammered, so every one of them goes
 * through the Redis read-through in `cache.ts`. History commands read the
 * archive tables rather than Discord, because Discord does not keep it.
 *
 * Every substantial lookup renders through `card()` (Components V2), the same
 * container style as `discord user`, `roblox` and `biolink` — no author byline,
 * no footer stamp, just the data. Small print that used to live in a footer
 * now sits as a `-#` line at the bottom of the card instead.
 */
import { roleHolders } from '../../../core/members.js';
import { ActionRowBuilder, ActivityType, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, PermissionFlagsBits, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, ThumbnailBuilder } from 'discord.js';
import { and, desc, eq, sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { cid } from '../../../core/client.js';
import { NotFoundError, UsageError } from '../../../core/errors.js';
import { db, getUserConfig, schema } from '../../../db/index.js';
import { key, remember, TTL } from '../../../core/cache.js';
import { lineBar, progressBar, ts, card, stat, statPlain, statBlock, humanDuration } from '../../../core/branding.js';
import { emoji, hasIcon } from '../../../core/emoji.js';
import { MAX_MEMBERS, memberPresence, serverMembers } from '../../../core/members.js';
import { drawUserHeader, nameLookOf } from '../../../core/usercard.js';
import { badgeIcon, badgeLines, badgeRow, badgesOf, likelyNitro, nextAgeBadge } from '../../../core/badges.js';
import { serverInfoSubcommands } from '../serverinfo.js';
import { timestampCmd } from '../timestamp.js';
import { addShortcuts } from '../../../core/registry.js';
import { songPng, spotifyPlay } from '../spotifyplay.js';
// `,timestamp tomorrow 5pm` and `,ts …` without typing `info` first.
addShortcuts({ timestamp: 'info timestamp', ts: 'info timestamp' });

/* ------------------------------------------------------- avatar and banner: Global / Server */
/*
 * hesis (2026-11-26, a screenshot of another bot's `,banner`): `avatar` and `banner` carry two buttons, Global and
 * Server. Global is the picture on their Discord profile everywhere; Server is the one they set for this server
 * only. The picture shown has its button greyed out. Anyone can press them: the pictures are public.
 */
const PIC = 'pic';
const PIC_LABEL = { av: 'avatar', bn: 'banner' };
const animated = (hash) => Boolean(hash?.startsWith('a_'));
/** The picture's address for a view, or null when they have none. */
function pictureUrl(kind, view, user, member) {
    if (kind === 'av') {
        if (view === 'server')
            return member?.avatar ? member.avatarURL({ size: 4096, extension: animated(member.avatar) ? 'gif' : 'png' }) : null;
        return user.displayAvatarURL({ size: 4096, extension: animated(user.avatar) ? 'gif' : 'png' });
    }
    if (view === 'server')
        return member?.banner ? member.bannerURL({ size: 4096, extension: animated(member.banner) ? 'gif' : 'png' }) : null;
    return user.bannerURL({ size: 4096, extension: animated(user.banner) ? 'gif' : 'png' }) ?? null;
}
/** png · webp · gif links for the picture, from its own address. */
function formatLinks(url) {
    if (!url)
        return '';
    const base = url.replace(/\.(png|gif|webp|jpg)(\?.*)?$/, '');
    const size = '?size=4096';
    const gif = /\/a_[0-9a-f]+\.gif/.test(url);
    return [`[png](${base}.png${size})`, `[webp](${base}.webp${size})`, ...(gif ? [`[gif](${base}.gif${size})`] : [])].join(' · ');
}
/** The card: heading, the picture, its links, and the two buttons when there is a server to compare with. */
function pictureCard(kind, view, user, member, guild) {
    const url = pictureUrl(kind, view, user, member);
    const label = PIC_LABEL[kind];
    const whose = `${user.username}'s ${view === 'server' ? `server ${label}` : label}`;
    const buttons = guild
        ? new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(cid.build(PIC, kind, 'global', user.id)).setLabel('Global').setStyle(ButtonStyle.Secondary).setDisabled(view === 'global'),
            new ButtonBuilder().setCustomId(cid.build(PIC, kind, 'server', user.id)).setLabel('Server').setStyle(ButtonStyle.Secondary).setDisabled(view === 'server'),
        )
        : null;
    const none = view === 'server'
        ? `${user.username} has no ${label} set for this server.${kind === 'av' ? ' Everyone here sees their global one.' : ''}`
        : `${user.username} has no ${label} set.`;
    return card({
        image: url ?? undefined,
        sections: [url ? `## ${whose}\n-# ${formatLinks(url)}` : `## ${whose}\n${none}`],
        buttons,
    });
}
/** Whose picture, with what Discord only sends on a full fetch (banners, server pictures). */
async function pictureSubject(client, guild, userId) {
    const user = await client.users.fetch(userId, { force: true });
    const member = guild ? await guild.members.fetch({ user: userId, force: true }).catch(() => null) : null;
    return { user, member };
}
async function sendPicture(ctx, kind, view) {
    const target = await ctx.resolveUser(0);
    const { user, member } = await pictureSubject(ctx.client, ctx.guild ?? null, target.id);
    // Asked for the global banner but they only have one here: open on the server's.
    let shown = view;
    if (view === 'global' && !pictureUrl(kind, 'global', user, member) && pictureUrl(kind, 'server', user, member))
        shown = 'server';
    if (shown === 'global' && kind === 'bn' && !pictureUrl(kind, 'global', user, member) && !ctx.guild)
        throw new NotFoundError(`${user.username} has no banner set.`);
    if (shown === 'server' && !ctx.guild)
        throw new UsageError(`Server ${PIC_LABEL[kind]}s only exist in a server.`);
    return ctx.send(pictureCard(kind, shown, user, member, ctx.guild ?? null));
}
/** The two buttons: redraw the same card on the other view. */
export function registerPictures(client) {
    registerUserTabs(client);
    client.registerComponent({
        namespace: PIC,
        async execute(interaction, [kind, view, userId]) {
            if (!interaction.isButton() || !PIC_LABEL[kind] || !/^\d{17,20}$/.test(userId ?? ''))
                return;
            const { user, member } = await pictureSubject(interaction.client, interaction.guild ?? null, userId).catch(() => ({}));
            if (!user)
                return interaction.reply({ content: 'That account could not be found.', flags: MessageFlags.Ephemeral });
            return interaction.update(pictureCard(kind, view === 'server' ? 'server' : 'global', user, member, interaction.guild ?? null));
        },
    });
}

export const avatar = defineCommand({
    name: 'avatar',
    dmSafe: true,
    aliases: ['av', 'pfp'],
    module: 'Lookups',
    description: 'Show a full resolution avatar',
    usage: 'avatar [user]',
    cooldown: { uses: 5, windowMs: 10_000 },
    // Global and Server buttons under the picture (registerPictures).
    execute: async (ctx) => sendPicture(ctx, 'av', 'global'),
    subcommands: {
        server: {
            name: 'server', aliases: ['guild'], module: 'Lookups',
            description: 'Show their server specific avatar',
            execute: async (ctx) => sendPicture(ctx, 'av', 'server'),
        },
    },
});
/**
 * `/settings` → Name & avatar history: Hidden. Other people get a polite refusal; the person themselves
 * can always see their own.
 */
async function assertHistoryVisible(ctx, user) {
    if (user.id === ctx.author.id)
        return;
    const config = await getUserConfig(user.id).catch(() => null);
    if (config?.historyOptOut)
        throw new NotFoundError(`${user.username} keeps their name & avatar history private.`, 'Anyone can choose this in `/settings`.');
}
const avatarHistoryCmd = defineCommand({
    name: 'avatarhistory',
    dmSafe: true,
    aliases: ['avh', 'pfph'],
    module: 'Lookups',
    description: 'Every avatar Rival has seen someone wear',
    usage: 'avatarhistory [user]',
    cooldown: { uses: 3, windowMs: 15_000 },
    execute: async (ctx) => {
        const user = await ctx.resolveUser(0);
        await assertHistoryVisible(ctx, user);
        const rows = await remember(key.avatarHistory(user.id), TTL.assetHistory, async () => db.select().from(schema.assetHistory).where(and(eq(schema.assetHistory.userId, user.id), eq(schema.assetHistory.type, 'avatar'))).orderBy(desc(schema.assetHistory.firstSeenAt)).limit(50));
        if (!rows.length) {
            throw new NotFoundError(`No avatar history for ${user.username} yet.`, 'History starts building the first time Rival sees them change it.');
        }
        return ctx.send(card({
            image: rows[0].storedUrl,
            sections: [
                statBlock(`## ${user.username}'s avatars`, `${rows.length} recorded, newest first.`),
                statBlock(...rows.slice(0, 10).map((row, i) => statPlain(emoji('calendar_pink'), `${i + 1}. ${ts(row.firstSeenAt, 'D')}`, `[open](${row.storedUrl})${row.animated ? ' · animated' : ''}`))),
            ],
        }));
    },
});
export const banner = defineCommand({
    name: 'banner',
    dmSafe: true,
    aliases: ['bn'],
    module: 'Lookups',
    description: 'Show a profile banner',
    usage: 'banner [user]',
    // Global and Server buttons under the picture (registerPictures).
    // No `server` subcommand: that would move the slash command to `/banner run`. The Server button does it.
    execute: async (ctx) => sendPicture(ctx, 'bn', 'global'),
});
const bannerHistoryCmd = defineCommand({
    name: 'bannerhistory',
    dmSafe: true,
    aliases: ['bnh'],
    module: 'Lookups',
    description: 'Every banner Rival has recorded',
    usage: 'bannerhistory [user]',
    execute: async (ctx) => {
        const user = await ctx.resolveUser(0);
        await assertHistoryVisible(ctx, user);
        const rows = await remember(key.bannerHistory(user.id), TTL.assetHistory, async () => db.select().from(schema.assetHistory).where(and(eq(schema.assetHistory.userId, user.id), eq(schema.assetHistory.type, 'banner'))).orderBy(desc(schema.assetHistory.firstSeenAt)).limit(25));
        if (!rows.length)
            throw new NotFoundError(`No banner history for ${user.username} yet.`);
        return ctx.send(card({
            image: rows[0].storedUrl,
            sections: [
                statBlock(`## ${user.username}'s banners`, `${rows.length} recorded.`),
                statBlock(...rows.slice(0, 8).map((row, i) => statPlain(emoji('calendar_pink'), `${i + 1}. ${ts(row.firstSeenAt, 'D')}`, `[open](${row.storedUrl})`))),
            ],
        }));
    },
});
const pastNamesCmd = defineCommand({
    name: 'pastnames',
    dmSafe: true,
    aliases: ['names', 'usernames', 'nicks'],
    module: 'Lookups',
    description: 'Username, display name and nickname changes',
    usage: 'pastnames [user]',
    execute: async (ctx) => {
        const user = await ctx.resolveUser(0);
        await assertHistoryVisible(ctx, user);
        const rows = await remember(key.names(user.id), TTL.assetHistory, async () => db.select().from(schema.nameHistory)
            .where(eq(schema.nameHistory.userId, user.id))
            .orderBy(desc(schema.nameHistory.changedAt))
            .limit(25));
        if (!rows.length)
            throw new NotFoundError(`No name changes recorded for ${user.username}.`);
        return ctx.send(card({
            sections: [
                statBlock(`## ${user.username}'s past names`, rows.map((row) => `\`${row.type.replace('_', ' ')}\` ${row.previousValue ?? '*none*'} → ` +
                    `**${row.newValue ?? '*none*'}** · ${ts(row.changedAt)}`).join('\n')),
                `-# ${rows.length} change${rows.length === 1 ? '' : 's'} recorded`,
            ],
        }));
    },
    subcommands: {
        clear: {
            name: 'clear', aliases: ['wipe'], module: 'Lookups',
            description: 'Delete your own recorded name history',
            execute: async (ctx) => {
                const deleted = await db.delete(schema.nameHistory)
                    .where(eq(schema.nameHistory.userId, ctx.author.id)).returning();
                return ctx.ok(`Deleted ${deleted.length} recorded name change${deleted.length === 1 ? '' : 's'}.`);
            },
        },
    },
});
/**
 * Where someone joined, counting from the server's first member: 1 is the earliest. Read from the
 * member list bounty keeps (core/members.js), and only for servers small enough to list; null when it
 * can't be known quickly.
 */
async function joinPosition(guild, member) {
    if (!member?.joinedTimestamp || (guild.memberCount ?? 0) > MAX_MEMBERS)
        return null;
    const list = await Promise.race([serverMembers(guild).then((s) => s.list).catch(() => null), new Promise((r) => setTimeout(() => r(null), 4000))]);
    if (!Array.isArray(list) || !list.length)
        return null;
    const mine = member.joinedTimestamp;
    return 1 + list.filter((m) => m.id !== member.id && m.joinedAt && Date.parse(m.joinedAt) < mine).length;
}
/** 1 → "1st", 22 → "22nd", 113 → "113th". */
const ordinal = (n) => {
    const v = n % 100;
    return `${n.toLocaleString('en-US')}${v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
};
/** Text that came from someone's profile, shown as written and never as formatting or a link. */
const plain = (s, max = 80) => String(s ?? '').replace(/[\\*_~`|>#[\]()<@]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const DOING = {
    0: { icon: 'game', word: 'Playing' }, 1: { icon: 'live', word: 'Streaming' }, 2: { icon: 'music2', word: 'Listening to' },
    3: { icon: 'eye', word: 'Watching' }, 5: { icon: 'trophy', word: 'Competing in' },
};
/** One line per thing they are doing right now (not the custom status, which the picture shows). */
function activityLines(presence) {
    return (presence?.activities ?? []).filter((a) => DOING[Number(a.type)]).slice(0, 3).map((a) => {
        const d = DOING[Number(a.type)];
        const spotify = Number(a.type) === 2 && a.name === 'Spotify' && a.details;
        const what = spotify ? `**${plain(a.details, 60)}**${a.state ? ` by ${plain(a.state.split('; ').join(', '), 60)}` : ''}` : `**${plain(a.name, 60)}**${a.details ? ` · ${plain(a.details, 60)}` : ''}`;
        const start = a.timestamps?.start ? new Date(a.timestamps.start).getTime() : null;
        const since = start && Date.now() - start > 60_000 ? ` · for ${humanDuration(Date.now() - start).split(' ').slice(0, 2).join(' ')}` : '';
        return `${emoji(d.icon)} ${spotify ? 'Listening to' : d.word} ${what}${since}`;
    });
}
/**
 * The user card. On top, the picture drawn like their row in Discord's member list (core/usercard.js; hesis,
 * 2026-11-23). Under it, since 2026-11-27 (his screenshot of another bot's `,ui`: "make the user info look like
 * shown but still with our image thing above"): the name and ID as the heading, four tabs (Info, Level, Names,
 * History) with the open one green, then that tab:
 *   Info     when the account was made and when they joined, beside their picture; roles; join position and
 *            how many servers they share with bounty.
 *   Level    their level, XP and rank here (the leveling module's own numbers).
 *   Names    their recorded name changes (not shown when they keep their history private).
 *   History  their moderation cases in this server, for people who can moderate members only.
 * The tabs belong to whoever ran the command. A press redraws the text; the picture on top is kept as it is.
 */
const UI = 'ui';
const UI_TABS = [['info', 'Info'], ['level', 'Level'], ['names', 'Names'], ['history', 'History']];
const xpForLevel = (level) => 5 * level * level + 50 * level + 100;
/** The same sum the leveling module does (modules/leveling/commands/leveling.js): the level, and how far into it. */
function levelOf(xp) {
    let level = 0;
    let left = Number(xp) || 0;
    while (left >= xpForLevel(level)) {
        left -= xpForLevel(level);
        level += 1;
    }
    return { level, into: left, needed: xpForLevel(level) };
}
/** How many of bounty's servers this person is known to be in (from what bounty has seen; never fetched). */
const sharedServers = (client, userId) => [...client.guilds.cache.values()].filter((g) => g.members.cache.has(userId)).length;

async function userTab(tab, { client, guild, user, member, viewer }) {
    const lines = [];
    if (tab === 'level') {
        if (!guild || !member)
            return ['-# Levels belong to a server, and they are not in this one.'];
        const [row] = await db.select().from(schema.levelUsers).where(and(eq(schema.levelUsers.guildId, guild.id), eq(schema.levelUsers.userId, user.id))).limit(1);
        if (!row || !(row.xp > 0))
            return [`${emoji('trophy')} **No level yet**\n-# They have not earned XP in this server, or leveling is off here (\`/leveling\`).`];
        const { level, into, needed } = levelOf(row.xp);
        const [ahead] = await db.select({ n: sql `count(*)` }).from(schema.levelUsers).where(and(eq(schema.levelUsers.guildId, guild.id), sql `${schema.levelUsers.xp} > ${row.xp}`));
        return [
            `${emoji('trophy')} **Level ${level}** · rank **#${(Number(ahead?.n ?? 0) + 1).toLocaleString('en-US')}**`,
            `\`${lineBar(into / needed, 22)}\` ${into.toLocaleString('en-US')} / ${needed.toLocaleString('en-US')} XP`,
            `-# ${Number(row.xp).toLocaleString('en-US')} XP in all · ${Number(row.messages ?? 0).toLocaleString('en-US')} messages counted`,
        ];
    }
    if (tab === 'names') {
        const config = viewer?.id === user.id ? null : await getUserConfig(user.id).catch(() => null);
        if (config?.historyOptOut)
            return [`-# ${plain(user.username, 40)} keeps their name history private.`];
        const rows = await remember(key.names(user.id), TTL.assetHistory, async () => db.select().from(schema.nameHistory)
            .where(eq(schema.nameHistory.userId, user.id)).orderBy(desc(schema.nameHistory.changedAt)).limit(25));
        if (!rows.length)
            return ['-# No name changes recorded.'];
        return [
            rows.slice(0, 10).map((row) => `\`${row.type.replace('_', ' ')}\` ${plain(row.previousValue ?? 'none', 40)} → **${plain(row.newValue ?? 'none', 40)}** · ${ts(row.changedAt, 'R')}`).join('\n'),
            `-# ${rows.length >= 25 ? 'The last 25' : rows.length} change${rows.length === 1 ? '' : 's'} recorded${rows.length > 10 ? ` · \`${'pastnames'}\` shows more` : ''}`,
        ];
    }
    if (tab === 'history') {
        if (!guild)
            return ['-# Moderation history belongs to a server.'];
        if (!viewer?.permissions?.has?.(PermissionFlagsBits.ModerateMembers))
            return [`${emoji('lock')} **Moderators only**\n-# A member's moderation history is shown to people who can time members out.`];
        const C = schema.modCases;
        const [rows, [count]] = await Promise.all([
            db.select().from(C).where(and(eq(C.guildId, guild.id), eq(C.targetId, user.id))).orderBy(desc(C.createdAt)).limit(8),
            db.select({ n: sql `count(*)` }).from(C).where(and(eq(C.guildId, guild.id), eq(C.targetId, user.id))),
        ]);
        if (!rows.length)
            return ['-# No moderation cases in this server.'];
        return [
            rows.map((r) => `\`#${r.caseNumber}\` **${String(r.kind).replace(/_/g, ' ')}** · ${ts(r.createdAt, 'R')} · by <@${r.moderatorId}>${r.reason ? `\n-# ${plain(r.reason, 110)}` : ''}`).join('\n'),
            `-# ${Number(count?.n ?? rows.length).toLocaleString('en-US')} case${Number(count?.n ?? rows.length) === 1 ? '' : 's'} in this server`,
        ];
    }
    // Info.
    lines.push([
        `**Created**: ${ts(user.createdAt, 'f')} (${ts(user.createdAt, 'R')})`,
        member?.joinedAt ? `**Joined**: ${ts(member.joinedAt, 'f')} (${ts(member.joinedAt, 'R')})` : null,
        member?.premiumSince ? `**Boosting**: since ${ts(member.premiumSince, 'D')}` : null,
        guild && !member ? '-# Not in this server' : null,
    ].filter(Boolean).join('\n'));
    return lines;
}

/** The whole card for one tab. `header` says whether the member-list picture is attached to the message. */
async function userCard(tab, owner, { client, guild, user, member, viewer, header, raw, presence, position }) {
    const look = nameLookOf(raw, member);
    const badgeText = badgeRow(badgesOf(user, member)) || '';
    const name = member?.displayName ?? user.globalName ?? user.username;
    const container = new ContainerBuilder();
    if (typeof look.colour === 'number' && look.colour > 0)
        container.setAccentColor(look.colour);
    else if (typeof user.accentColor === 'number')
        container.setAccentColor(user.accentColor);
    if (header)
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://user.png').setDescription(`${plain(name, 60)} in the member list`)));
    const line = () => container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${plain(user.username, 40)} (${user.id})${user.bot ? ' · bot' : ''}${badgeText ? `\n${badgeText}` : ''}`));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(UI_TABS.map(([id, label]) => new ButtonBuilder()
        .setCustomId(cid.build(UI, id, owner, user.id)).setLabel(label).setStyle(id === tab ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(id === tab))));
    line();
    const body = await userTab(tab, { client, guild, user, member, viewer });
    if (tab === 'info') {
        // The dates beside their picture, as on a profile.
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(body[0]))
            .setThumbnailAccessory(new ThumbnailBuilder().setURL((member ?? user).displayAvatarURL({ size: 256 }))));
        const doing = activityLines(presence);
        if (doing.length)
            container.addTextDisplayComponents(new TextDisplayBuilder().setContent(doing.join('\n')));
        const roles = member?.roles.cache.filter((r) => r.id !== guild.id).sort((x, y) => y.position - x.position);
        if (roles?.size)
            container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`**Roles (${roles.size})**\n${roles.first(15).map((r) => `<@&${r.id}>`).join(' ')}${roles.size > 15 ? ` +${roles.size - 15}` : ''}`));
        const shared = sharedServers(client, user.id);
        const small = [position ? `Join position: ${position.toLocaleString('en-US')}` : null, shared > 0 ? `${shared.toLocaleString('en-US')} mutual server${shared === 1 ? '' : 's'}` : null].filter(Boolean);
        if (small.length)
            container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${small.join(' • ')}`));
    }
    else {
        for (const part of body)
            container.addTextDisplayComponents(new TextDisplayBuilder().setContent(part));
    }
    const bannerUrl = user.bannerURL({ size: 4096 });
    const links = [
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Avatar').setURL(user.displayAvatarURL({ size: 4096 })),
        bannerUrl ? new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Banner').setURL(bannerUrl) : null,
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Profile').setURL(`https://discord.com/users/${user.id}`),
    ].filter(Boolean);
    container.addActionRowComponents(new ActionRowBuilder().addComponents(links));
    return container;
}

/** The tabs under `,userinfo`. Registered with the picture buttons (registerPictures, called from index.js). */
function registerUserTabs(client) {
    client.registerComponent({
        namespace: UI,
        async execute(interaction, [tab, owner, userId]) {
            if (!interaction.isButton() || !UI_TABS.some(([id]) => id === tab) || !/^\d{17,20}$/.test(userId ?? ''))
                return;
            if (interaction.user.id !== owner)
                return interaction.reply({ content: `${emoji('warn2_amber')} These tabs belong to whoever ran the command. Run \`userinfo\` yourself to get your own.`, flags: MessageFlags.Ephemeral });
            const user = await interaction.client.users.fetch(userId, { force: true }).catch(() => null);
            if (!user)
                return interaction.reply({ content: 'That account could not be found.', flags: MessageFlags.Ephemeral });
            const guild = interaction.guild ?? null;
            const member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
            const [raw, presence, position] = await Promise.all([
                interaction.client.rest.get(`/users/${userId}`).catch(() => null),
                member && tab === 'info' ? memberPresence(guild, userId).catch(() => null) : null,
                member && tab === 'info' ? joinPosition(guild, member).catch(() => null) : null,
            ]);
            const header = interaction.message.attachments.some((a) => a.name === 'user.png');
            const container = await userCard(tab, owner, { client: interaction.client, guild, user, member, viewer: interaction.member, header, raw, presence, position });
            return interaction.update({ components: [container], allowedMentions: { parse: [] } });
        },
    });
}

export const userinfo = defineCommand({
    name: 'userinfo',
    dmSafe: true,
    aliases: ['ui', 'whois', 'user'],
    module: 'Lookups',
    description: 'Someone\'s profile: dates, roles, level, past names and moderation history',
    usage: 'userinfo [user]',
    cooldown: { uses: 4, windowMs: 10_000 },
    execute: async (ctx) => {
        const user = await (await ctx.resolveUser(0)).fetch(true);
        const member = ctx.guild ? await ctx.guild.members.fetch(user.id).catch(() => null) : null;
        // The raw user carries the nameplate, name style, decoration and server tag that discord.js leaves out.
        const [raw, presence, position] = await Promise.all([
            ctx.client.rest.get(`/users/${user.id}`).catch(() => null),
            member ? memberPresence(ctx.guild, user.id).catch(() => null) : null,
            member ? joinPosition(ctx.guild, member).catch(() => null) : null,
        ]);
        const streaming = presence?.activities?.some((a) => Number(a.type) === 1);
        const status = member ? (streaming ? 'streaming' : presence?.status && presence.status !== 'invisible' ? presence.status : 'offline') : null;
        const header = await drawUserHeader({ user, raw, member, status, presence }).catch(() => null);
        const container = await userCard('info', ctx.author.id, { client: ctx.client, guild: ctx.guild ?? null, user, member, viewer: ctx.member ?? null, header: Boolean(header), raw, presence, position });
        return ctx.send({
            components: [container],
            flags: MessageFlags.IsComponentsV2,
            files: header ? [new AttachmentBuilder(header, { name: 'user.png' })] : [],
            allowedMentions: { parse: [] },
            keepIcons: true,
        });
    },
});
/** Lives under `/discord badges` (see discorduser.js); `,badges` still works. */
const badges = defineCommand({
    name: 'badges',
    dmSafe: true,
    aliases: ['flags'],
    module: 'Lookups',
    description: 'Discord badges and nitro status',
    usage: 'discord badges [user]',
    execute: async (ctx) => {
        const user = await (await ctx.resolveUser(0)).fetch(true);
        const member = ctx.guild ? await ctx.guild.members.fetch(user.id).catch(() => null) : null;
        const found = badgesOf(user, member);
        const next = nextAgeBadge(user);
        return ctx.send(card({
            thumbnail: user.displayAvatarURL({ size: 128 }),
            sections: [
                statBlock(`## ${user.username}'s badges`, found.length ? badgeLines(found) : 'No badges rival can see.'),
                next ? `-# Next account age badge: ${badgeIcon(next.key)} **${next.label}** ${ts(next.at, 'R')}`.replace('  ', ' ') : null,
                !likelyNitro(user) && !user.bot ? '-# Nitro: not visible (no animated avatar or banner)' : null,
                `-# Bots see public badges, Nitro (from an animated avatar or a banner), boosting and account age. Nitro tiers, quests, streaming, game time, game variety and gifting stay private. All of them: \`${ctx.guildConfig.prefix ?? ','}discord badgelist\`.`,
            ],
        }));
    },
});
/** 197000 → "03:17", the way Discord's own Spotify card writes it. */
const mmss = (ms) => {
    const t = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(t / 3600);
    const m = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
    const sec = String(t % 60).padStart(2, '0');
    return h ? `${h}:${m}:${sec}` : `${m}:${sec}`;
};
/** Song text goes inside markdown, so what would break it is dropped. */
const plainSong = (s, max = 100) => String(s ?? '').replace(/[[\]*_`~|\\<>]/g, '').trim().slice(0, max);
/** How wide the bar is, in characters of the code font: it fits one line on a phone. */
const SPOTIFY_BAR = 28;
/**
 * `spotify [user]`: what someone is listening to, laid out like Discord's own "Listening to Spotify"
 * card on a profile: the heading, the song and artist beside the cover, the bar with the time played
 * at its left end and the length at its right, and a Play on Spotify button. Built from components,
 * not a picture. Discord only lets a picture sit to the right of text, so the cover is on the right.
 * The icon is assets/icons/spotify.png when it is there (Spotify's own white logo), else bounty's
 * music icon.
 */
export const spotify = defineCommand({
    name: 'spotify',
    dmSafe: true,
    // `spotify play <song>`: a card whose Play button posts the 30-second preview as a voice note (spotifyplay.js).
    // With it, the slash form of the card below is `/spotify now`.
    slashRunName: 'now',
    subcommands: { play: spotifyPlay },
    aliases: ['sp', 'listening'],
    module: 'Lookups',
    description: 'What someone is listening to on Spotify right now',
    usage: 'spotify [user]',
    cooldown: { uses: 4, windowMs: 8000 },
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('Run this in a server: Discord only shows rival what people are listening to there.');
        const member = await ctx.resolveMember(0, { fallbackToAuthor: true });
        // bounty keeps no presences in memory (client.js), so the status is asked of Discord here.
        const presence = member.presence ?? await memberPresence(ctx.guild, member.id);
        const activity = presence?.activities
            ?.find((a) => a.type === ActivityType.Listening && a.name === 'Spotify');
        if (!activity) {
            throw new NotFoundError(`${member.user.username} is not listening to Spotify.`, 'They need Spotify connected and "Display Spotify as your status" on in Discord.');
        }
        const start = activity.timestamps?.start?.getTime() ?? Date.now();
        const end = activity.timestamps?.end?.getTime() ?? start;
        const total = Math.max(0, end - start);
        const played = Math.min(total, Math.max(0, Date.now() - start));
        const song = plainSong(activity.details) || 'Unknown song';
        const artists = plainSong(activity.state?.split('; ').join(', '), 120);
        const url = activity.syncId ? `https://open.spotify.com/track/${activity.syncId}` : null;
        const art = activity.assets?.largeImageURL?.({ size: 256 }) ?? activity.assets?.largeImageURL?.() ?? null;
        const who = plainSong(member.displayName ?? member.user.username, 40);
        const album = plainSong(activity.assets?.largeText, 100) || null;
        // The strip (spotifyplay.js's songPng, 2026-11-25: "compact it, use images"), at the point they are at.
        const box = new ContainerBuilder();
        let files = null;
        try {
            const png = await songPng({ title: song, artist: artists || 'Unknown artist', album, artwork: art }, { at: played / 1000, total: total / 1000, label: member.id !== ctx.author.id ? `${who} · listening` : 'Listening now' });
            box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://spotify.png').setDescription(`${who} is listening to ${song}${artists ? ` by ${artists}` : ''}`.slice(0, 1000))));
            files = [new AttachmentBuilder(png, { name: 'spotify.png' })];
        }
        catch {
            // No picture: the same facts as one compact text block.
            box.addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${song}${artists ? `\n${artists}` : ''}${total > 0 ? `\n-# ${mmss(played)} / ${mmss(total)} · ${who}` : ''}`));
        }
        if (url) {
            const play = new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel('Play on Spotify');
            if (hasIcon('spotify'))
                play.setEmoji(emoji('spotify'));
            box.addActionRowComponents(new ActionRowBuilder().addComponents(play));
        }
        return ctx.send({ components: [box], ...(files ? { files } : {}), flags: MessageFlags.IsComponentsV2, keepIcons: true, allowedMentions: { parse: [] } });
    },
});
const roleInfoCmd = defineCommand({
    name: 'roleinfo',
    aliases: ['ri'],
    module: 'Lookups',
    description: 'Everything about a role',
    usage: 'roleinfo <role>',
    execute: async (ctx) => {
        const role = await ctx.resolveRole(0);
        const holders = await roleHolders(ctx.guild, role.id).catch(() => null);
        const notable = role.permissions.toArray()
            .filter((p) => p.startsWith('Manage') || p === 'Administrator' || p.endsWith('Members'))
            .join(', ') || 'None';
        return ctx.send(card({
            colour: role.color || undefined,
            thumbnail: role.iconURL({ size: 128 }) ?? undefined,
            sections: [
                statBlock(`## ${role.name}`, statPlain(emoji('id_pink'), 'ID', `\`${role.id}\``), statPlain(emoji('sparkle2_pink'), 'Colour', `\`${role.hexColor}\``)),
                statBlock(stat(emoji('members_blue'), 'Members', holders?.length ?? role.members.size), statPlain(emoji('chart_green'), 'Position', `${role.position} of ${ctx.guild.roles.cache.size - 1}`), statPlain(emoji('calendar_pink'), 'Created', ts(role.createdAt, 'D')), statPlain(emoji('check2_green'), 'Mentionable', role.mentionable ? 'Yes' : 'No'), statPlain(emoji('shield2_blue'), 'Managed by integration', role.managed ? 'Yes' : 'No')),
                statBlock(`### ${emoji('shield2_blue')}  Notable permissions`, notable),
            ],
        }));
    },
});
const channelInfoCmd = defineCommand({
    name: 'channelinfo',
    aliases: ['ci'],
    module: 'Lookups',
    description: 'Details about a channel',
    usage: 'channelinfo [#channel]',
    execute: async (ctx) => {
        const id = ctx.args[0]?.match(/\d{17,20}/)?.[0] ?? ctx.channel.id;
        const channel = ctx.guild.channels.cache.get(id);
        if (!channel)
            throw new NotFoundError('No channel with that ID here.');
        return ctx.send(card({
            sections: [
                statBlock(`## #${channel.name}`, statPlain(emoji('id_pink'), 'ID', `\`${channel.id}\``), statPlain(emoji('calendar_pink'), 'Created', ts(channel.createdAt, 'D'))),
                statBlock(statPlain(emoji('inbox_blue'), 'Type', String(channel.type)), statPlain(emoji('inbox_blue'), 'Category', channel.parent?.name ?? 'None'), statPlain(emoji('chart_green'), 'Position', 'rawPosition' in channel ? String(channel.rawPosition) : 'n/a')),
                ('topic' in channel && channel.topic) ? statBlock(`### ${emoji('tag_pink')}  Topic`, channel.topic.slice(0, 500)) : null,
            ],
        }));
    },
});
export const serveravatar = defineCommand({
    name: 'servericon',
    aliases: ['icon', 'guildicon'],
    module: 'Lookups',
    description: 'Show the server icon',
    execute: async (ctx) => {
        const url = ctx.guild.iconURL({ size: 4096 });
        if (!url)
            throw new NotFoundError('This server has no icon.');
        return ctx.send(card({ image: url, sections: [`## ${ctx.guild.name}'s icon`] }));
    },
    subcommands: {
        banner: {
            name: 'banner', module: 'Lookups',
            description: 'Show the server banner',
            execute: async (ctx) => {
                const url = ctx.guild.bannerURL({ size: 4096 });
                if (!url)
                    throw new NotFoundError('This server has no banner.');
                return ctx.send(card({ image: url, sections: [`## ${ctx.guild.name}'s banner`] }));
            },
        },
        splash: {
            name: 'splash', module: 'Lookups',
            description: 'Show the invite splash image',
            execute: async (ctx) => {
                const url = ctx.guild.splashURL({ size: 4096 });
                if (!url)
                    throw new NotFoundError('This server has no invite splash.');
                return ctx.send(card({ image: url, sections: [`## ${ctx.guild.name}'s splash`] }));
            },
        },
    },
});
export const emojiinfo = defineCommand({
    name: 'emoji',
    dmSafe: true,
    aliases: ['emote', 'e'],
    module: 'Lookups',
    description: 'Enlarge a custom emoji and show its details',
    usage: 'emoji <emoji>',
    execute: async (ctx) => {
        const match = ctx.args[0]?.match(/<(a)?:(\w+):(\d+)>/);
        if (!match)
            throw new UsageError('Give a custom emoji.');
        const [, animated, name, id] = match;
        const url = `https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}?size=1024`;
        return ctx.send(card({
            image: url,
            sections: [statBlock(`## :${name}:`, statPlain(emoji('id_pink'), 'ID', `\`${id}\``), statPlain(emoji('check2_green'), 'Animated', animated ? 'Yes' : 'No'), statPlain(emoji('link2_blue'), 'Link', `[open](${url})`))],
        }));
    },
    subcommands: {
        steal: {
            name: 'steal', aliases: ['add', 'yoink'], module: 'Lookups', dmSafe: false,
            description: 'Add an emoji from another server to this one',
            usage: 'emoji steal <emoji> [name]',
            userPermissions: [PermissionFlagsBits.ManageGuildExpressions],
            botPermissions: [PermissionFlagsBits.ManageGuildExpressions],
            execute: async (ctx) => {
                const match = ctx.args[0]?.match(/<(a)?:(\w+):(\d+)>/);
                if (!match)
                    throw new UsageError('Give a custom emoji to copy.');
                const [, animated, name, id] = match;
                const url = `https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}`;
                const created = await ctx.guild.emojis.create({
                    attachment: url,
                    name: ctx.args[1]?.replace(/\W/g, '') || name,
                    reason: `Added by ${ctx.author.tag}`,
                });
                return ctx.ok(`Added ${created}.`);
            },
        },
        rename: {
            name: 'rename', aliases: ['name'], module: 'Lookups', dmSafe: false,
            description: 'Rename one of this server\'s emoji',
            usage: 'emoji rename <emoji> <new name>',
            examples: ['emoji rename :old_name: new_name'],
            userPermissions: [PermissionFlagsBits.ManageGuildExpressions],
            botPermissions: [PermissionFlagsBits.ManageGuildExpressions],
            execute: async (ctx) => {
                const found = await serverEmoji(ctx, ctx.args[0]);
                const name = (ctx.args[1] ?? '').replace(/^:|:$/g, '');
                if (!/^\w{2,32}$/.test(name))
                    throw new UsageError('Give the new name: 2 to 32 letters, numbers or underscores.');
                const before = found.name;
                const edited = await found.edit({ name, reason: `Renamed by ${ctx.author.tag}` });
                return ctx.ok(`Renamed ${edited} from \`:${before}:\` to \`:${edited.name}:\`.`);
            },
        },
        delete: {
            name: 'delete', aliases: ['remove', 'del'], module: 'Lookups', dmSafe: false,
            description: 'Delete emoji from this server (up to 10 at once)',
            usage: 'emoji delete <emoji…>',
            examples: ['emoji delete :old_logo:', 'emoji delete :a: :b: :c:'],
            userPermissions: [PermissionFlagsBits.ManageGuildExpressions],
            botPermissions: [PermissionFlagsBits.ManageGuildExpressions],
            execute: async (ctx) => {
                if (!ctx.args.length)
                    throw new UsageError('Give the emoji to delete.');
                if (ctx.args.length > 10)
                    throw new UsageError('Ten at a time, so nothing goes by accident.');
                const targets = [];
                for (const arg of ctx.args)
                    targets.push(await serverEmoji(ctx, arg));
                const names = [];
                for (const target of new Set(targets)) {
                    await target.delete(`Deleted by ${ctx.author.tag}`);
                    names.push(`\`:${target.name}:\``);
                }
                return ctx.ok(`Deleted ${names.join(', ')}.`);
            },
        },
    },
});
/** One of this server's own emoji, from `<:name:id>`, an ID, or a name. */
async function serverEmoji(ctx, raw) {
    if (!raw)
        throw new UsageError('Give one of this server\'s emoji.');
    const id = raw.match(/<a?:\w+:(\d{17,20})>/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
    const name = raw.replace(/^:|:$/g, '').toLowerCase();
    const emojis = ctx.guild.emojis.cache.size ? ctx.guild.emojis.cache : await ctx.guild.emojis.fetch();
    const found = id ? emojis.get(id) ?? await ctx.guild.emojis.fetch(id).catch(() => null)
        : emojis.find((e) => e.name?.toLowerCase() === name);
    if (!found)
        throw new NotFoundError(id ? 'That emoji is not from this server.' : `This server has no emoji called \`:${name.slice(0, 32)}:\`.`);
    return found;
}
/* ------------------------------------------------------------ helpers */
function clock(ms) {
    const total = Math.max(Math.floor(ms / 1000), 0);
    const minutes = Math.floor(total / 60);
    return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}
/** History lookups under one parent, to stay clear of Discord's 100 top-level cap. */
export const history = defineCommand({
    name: 'history',
    aliases: ['hist'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Avatar, banner and name history for a user',
    subcommands: {
        avatars: { ...avatarHistoryCmd, name: 'avatars' },
        banners: { ...bannerHistoryCmd, name: 'banners' },
        names: { ...pastNamesCmd, name: 'names' },
    },
});
/** Channel and role info under one parent. */
export const info = defineCommand({
    name: 'info',
    module: 'Lookups',
    dmSafe: true,
    description: 'Roles, channels, members with a role, emojis and permissions',
    subcommands: {
        role: { ...roleInfoCmd, name: 'role', dmSafe: false },
        channel: { ...channelInfoCmd, name: 'channel', dmSafe: false },
        ...serverInfoSubcommands,
        timestamp: { ...timestampCmd, name: 'timestamp' },
    },
});
/**
 * Commands that moved under a parent to stay within Discord's 100 slash
 * commands. Exported inside an object so the loader does not also register
 * them at the top level.
 */
export const movedCommands = { badges };
addShortcuts({ badges: 'discord badges', flags: 'discord badges' });
