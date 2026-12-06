/**
 * `/discord user` — a fuller profile view than userinfo, usable in DMs.
 *
 * Fetches with force so the banner and accent colour are present, which the
 * cached member object usually lacks. The result carries a view switcher —
 * Profile / Avatar / Mutual servers — so switching views edits the same
 * card in place instead of needing a second command.
 */
import { starText } from '../../../core/premium.js';
import { discordStatusCommand } from '../handy.js';
import { ActionRowBuilder, StringSelectMenuBuilder } from 'discord.js';
import { memberPresence } from '../../../core/members.js';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { addShortcuts } from '../../../core/registry.js';
import { ts, card, statBlock, statPlain } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { BADGE_GROUPS, badgeGroup, badgeIcon, badgeRow, badgesOf } from '../../../core/badges.js';
import { movedCommands } from './lookups.js';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { db, getUserConfig, schema } from '../../../db/index.js';
import { premiumOf, premiumOnlyReply } from '../../../core/premiumgate.js';
/* -------------------------------------------------------------- render */
async function renderProfile(client, ctx, user) {
    const created = user.createdAt;
    const ageDays = Math.floor((Date.now() - created.getTime()) / 86_400_000);
    const young = ageDays < 30;
    const member = !ctx?.inDM && ctx?.guild ? ctx.guild.members.cache.get(user.id)
        ?? await ctx.guild.members.fetch(user.id).catch(() => null) : null;
    // Discord's own badge emoji in a row, like the profile, with their names underneath.
    const badges = badgesOf(user, member);
    return card({
        thumbnail: user.displayAvatarURL({ size: 256 }),
        image: user.bannerURL({ size: 1024 }) ?? undefined,
        sections: [
            statBlock(`## [${user.username}](https://discord.com/users/${user.id})`, user.bot ? '`APP`' : null, badges.length
                ? `${badgeRow(badges)}\n-# ${badges.map((b) => b.label).join(' · ')}`.trim()
                : null),
            statBlock(statPlain(emoji('id_pink'), 'ID', `\`${user.id}\``), statPlain(emoji('calendar_pink'), 'Created', `${ts(created, 'D')} · ${ts(created)}`), statPlain(young ? emoji('warn2_amber') : emoji('clock_violet'), 'Account age', `**${ageDays.toLocaleString('en-GB')}** days${young ? ' — brand new' : ''}`), user.hexAccentColor
                ? statPlain(emoji('sparkle2_pink'), 'Accent', `\`${user.hexAccentColor}\``)
                : null),
            member
                ? statBlock(`### ${emoji('members_blue')}  In this server`, member.joinedAt ? statPlain(emoji('invite_pink'), 'Joined', ts(member.joinedAt, 'D')) : null, member.nickname ? statPlain(emoji('tag_pink'), 'Nickname', `\`${member.nickname}\``) : null, member.premiumSince ? statPlain(emoji('crown_amber'), 'Boosting since', ts(member.premiumSince, 'D')) : null, statPlain(emoji('shield2_blue'), 'Top role', `${member.roles.highest}`))
                : null,
            `-# Public profile · works on any user by ID`,
        ],
    });
}
function renderAvatar(user) {
    const url = user.displayAvatarURL({ size: 4096, extension: user.avatar?.startsWith('a_') ? 'gif' : 'png' });
    return card({ image: url, sections: [`## ${user.username}'s avatar`] });
}
function renderGuilds(client, user) {
    const shared = client.guilds.cache.filter((g) => g.members.cache.has(user.id));
    if (!shared.size) {
        return card({
            sections: [statBlock(`## ${user.username}'s servers`, `${emoji('warn2_amber')} No servers this bot and ${user.username} are both in — this only sees servers the bot itself is in.`)],
        });
    }
    return card({
        thumbnail: user.displayAvatarURL({ size: 128 }),
        sections: [
            statBlock(`## ${user.username}'s servers`, shared.map((g) => `**${g.name}** · ${g.memberCount.toLocaleString('en-GB')} members`).join('\n')),
            `-# Only servers this bot is also in`,
        ],
    });
}
/**
 * Premium: everything else Discord and bounty know about a person. Discord's raw user object carries the
 * server tag, avatar decoration, nameplate and display-name style that discord.js does not surface, and
 * bounty's own ledgers add name history and (in a server) their activity and join history.
 */
const hexOf = (n) => `#${Number(n).toString(16).padStart(6, '0')}`;
async function renderDeep(client, guild, user) {
    const raw = await client.rest.get(`/users/${user.id}`).catch(() => null) ?? {};
    const tag = raw.primary_guild?.tag && raw.primary_guild?.identity_enabled !== false ? raw.primary_guild : null;
    const deco = raw.avatar_decoration_data ?? null;
    const plate = raw.collectibles?.nameplate ?? null;
    const style = raw.display_name_styles ?? null;
    // People who hid their history in /settings get none shown here either.
    const hidden = Boolean((await getUserConfig(user.id).catch(() => null))?.historyOptOut);
    const names = hidden ? [] : await db.select().from(schema.nameHistory).where(eq(schema.nameHistory.userId, user.id))
        .orderBy(desc(schema.nameHistory.changedAt)).limit(6).catch(() => []);
    const sinceDay = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
    let here = null;
    if (guild) {
        const [msgs, voice, rank, events] = await Promise.all([
            db.select({ n: sql `coalesce(sum(${schema.activityMessages.count}), 0)` }).from(schema.activityMessages)
                .where(and(eq(schema.activityMessages.guildId, guild.id), eq(schema.activityMessages.userId, user.id), gte(schema.activityMessages.day, sinceDay))).catch(() => []),
            db.select({ n: sql `coalesce(sum(${schema.activityVoice.seconds}), 0)` }).from(schema.activityVoice)
                .where(and(eq(schema.activityVoice.guildId, guild.id), eq(schema.activityVoice.userId, user.id), gte(schema.activityVoice.day, sinceDay))).catch(() => []),
            db.execute(sql `select count(*)::int as above from (select user_id, sum(count) as c from ${schema.activityMessages} where guild_id = ${guild.id} and day >= ${sinceDay} group by user_id) t where t.c > (select coalesce(sum(count), 0) from ${schema.activityMessages} where guild_id = ${guild.id} and user_id = ${user.id} and day >= ${sinceDay})`).catch(() => null),
            db.select({ kind: schema.memberEvents.kind, at: schema.memberEvents.at }).from(schema.memberEvents)
                .where(and(eq(schema.memberEvents.guildId, guild.id), eq(schema.memberEvents.userId, user.id))).orderBy(desc(schema.memberEvents.at)).limit(20).catch(() => []),
        ]);
        const m = Number(msgs[0]?.n ?? 0);
        const v = Number(voice[0]?.n ?? 0);
        const above = Number((rank?.rows ?? rank)?.[0]?.above ?? NaN);
        const joins = events.filter((e) => e.kind === 'join').length;
        const leaves = events.filter((e) => e.kind === 'leave').length;
        here = statBlock(`### ${emoji('chart')}  In ${guild.name} · last 30 days`, statPlain(emoji('chat_blue') || emoji('chevron'), 'Messages', `**${m.toLocaleString('en-GB')}**${m && Number.isFinite(above) ? ` · #${above + 1} in the server` : ''}`), statPlain(emoji('clock_violet'), 'Voice', `**${(Math.round(v / 360) / 10).toLocaleString('en-GB')} h**`), joins || leaves ? statPlain(emoji('invite_pink'), 'Joined / left', `**${joins}** / **${leaves}** times since rival arrived`) : null);
    }
    const created = user.createdAt;
    const snow = BigInt(user.id);
    return card({
        thumbnail: user.displayAvatarURL({ size: 256 }),
        sections: [
            statBlock(`## ${emoji('crown')}  Deep look · ${user.username}`, '-# rival Premium · everything Discord and rival know beyond the profile'),
            statBlock(`### ${emoji('sparkle2_pink')}  Cosmetics`, statPlain(emoji('tag_pink'), 'Server tag', tag ? `**${tag.tag}**${tag.identity_guild_id ? ` · from server \`${tag.identity_guild_id}\`` : ''}` : 'none'), statPlain(emoji('sparkle2_pink'), 'Avatar decoration', deco?.asset ? `[view](https://cdn.discordapp.com/avatar-decoration-presets/${deco.asset}.png?size=240&passthrough=true)${deco.expires_at ? ` · ends ${ts(new Date(deco.expires_at * 1000), 'D')}` : ''}` : 'none'), statPlain(emoji('image') || emoji('chevron'), 'Nameplate', plate?.label ? `**${plate.label.replace(/^COLLECTIBLES_|_NAME$|_/g, ' ').trim().toLowerCase()}**${plate.palette ? ` · ${plate.palette}` : ''}` : plate ? 'yes' : 'none'), statPlain(emoji('palette') || emoji('chevron'), 'Name style', style ? `custom font and effect${style.colors?.length ? ` · ${style.colors.map(hexOf).join(' → ')}` : ''}` : 'default'), statPlain(emoji('palette') || emoji('chevron'), 'Banner colour', raw.banner_color ?? (raw.accent_color != null ? hexOf(raw.accent_color) : 'none'))),
            here,
            statBlock(`### ${emoji('book') || emoji('chevron')}  Name history`, names.length ? names.map((r) => `\`${String(r.type).replace('_', ' ')}\` ${r.previousValue ?? '*none*'} → **${r.newValue ?? '*none*'}** · ${ts(r.changedAt)}`).join('\n') : '-# No changes seen since rival met them.'),
            statBlock(`### ${emoji('id_pink')}  ID details`, statPlain(emoji('calendar_pink'), 'Created', `${ts(created, 'F')}`), statPlain(emoji('id_pink'), 'Snowflake', `worker ${Number((snow >> 17n) & 31n)} · process ${Number((snow >> 12n) & 31n)} · #${Number(snow & 4095n)}`), statPlain(emoji('members_blue'), 'Servers with rival', `**${client.guilds.cache.filter((g) => g.members.cache.has(user.id)).size}**`)),
        ].filter(Boolean),
    });
}
/* ------------------------------------------------------------ view nav */
const NAV_VIEWS = ['profile', 'avatar', 'guilds', 'deep'];
const NAV_LABELS = { profile: 'Profile', avatar: 'Avatar', guilds: 'Mutual servers', deep: starText('⭐ Deep look (Premium)') };
const pending = new Map();
const NAV_NS = 'dusernav';
function navRow(token, active) {
    const menu = new StringSelectMenuBuilder()
        .setCustomId(cid.build(NAV_NS, 'view', token))
        .setPlaceholder('Switch view')
        .addOptions(NAV_VIEWS.map((v) => ({ label: NAV_LABELS[v], value: v, default: v === active })));
    return [new ActionRowBuilder().addComponents(menu)];
}
async function renderView(client, ctx, user, view, guild = null) {
    if (view === 'deep')
        return renderDeep(client, guild ?? ctx?.guild ?? null, user);
    if (view === 'avatar')
        return renderAvatar(user);
    if (view === 'guilds')
        return renderGuilds(client, user);
    return renderProfile(client, ctx, user);
}
export function registerDiscordUserNav(client) {
    client.registerComponent({
        namespace: NAV_NS,
        async execute(interaction, [action, token]) {
            if (action !== 'view' || !interaction.isStringSelectMenu())
                return;
            const entry = pending.get(token);
            if (!entry) {
                await interaction.update({ content: `${emoji('warn2_amber')} This lookup has expired. Run the command again.`, components: [] });
                return;
            }
            const view = interaction.values[0];
            if (view === 'deep' && !(await premiumOf(interaction.user.id, interaction.guildId)).any) {
                await interaction.reply(premiumOnlyReply('Deep look'));
                return;
            }
            const user = await client.users.fetch(entry.userId, { force: true }).catch(() => null);
            if (!user)
                return;
            const payload = await renderView(client, null, user, view, interaction.guild ?? null);
            await interaction.update({ ...payload, components: [...payload.components, ...navRow(token, view)] });
        },
    });
}
/**
 * Which Discord apps someone is using right now (hesis, 2026-11-23, after seize's `,device`): Mobile,
 * Desktop and Web, each ticked or crossed, with their picture beside it. Read from their presence in
 * this server, so it needs a server, and someone offline or invisible shows nothing.
 */
const deviceCommand = {
    name: 'device', aliases: ['devices', 'platform', 'platforms', 'client'], module: 'Lookups',
    description: 'Which Discord apps someone is on right now: mobile, desktop or web',
    usage: 'discord device [user]',
    examples: ['device', 'device @someone'],
    cooldown: { uses: 4, windowMs: 10_000 },
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('Run this in a server.', 'Discord only tells rival which apps someone is on inside a server they share.');
        const user = await ctx.resolveUser(0);
        const member = await ctx.guild.members.fetch(user.id).catch(() => null);
        if (!member)
            throw new UsageError(`**${user.username}** isn't in this server.`);
        const presence = await memberPresence(ctx.guild, user.id).catch(() => null);
        const cs = presence?.clientStatus ?? {};
        const name = (member.displayName ?? user.globalName ?? user.username).replace(/[*_~`|#>]/g, '');
        const on = (k) => Boolean(cs[k]) && cs[k] !== 'offline';
        const word = { idle: 'idle', dnd: 'do not disturb' };
        const row = (k, label) => `**${label}** ${on(k) ? emoji('check2_green') : emoji('cross2_red')}${on(k) && word[cs[k]] ? ` · ${word[cs[k]]}` : ''}`;
        const offline = !presence || presence.status === 'offline' || !['mobile', 'desktop', 'web'].some(on);
        return ctx.send(card({
            thumbnail: user.displayAvatarURL({ size: 256 }),
            sections: [
                [`## ${name}`, row('mobile', 'Mobile'), row('desktop', 'Desktop'), row('web', 'Web')].join('\n')
                    + (offline ? '\n-# Offline or invisible, so Discord doesn\'t say which apps they\'re on.' : ''),
            ],
        }));
    },
};
export const discord = defineCommand({
    name: 'discord',
    aliases: ['dis'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Discord tools and lookups',
    subcommands: {
        status: discordStatusCommand,
        device: deviceCommand,
        badges: movedCommands.badges,
        badgelist: {
            name: 'badgelist', aliases: ['allbadges', 'badgeemojis'], module: 'Lookups', dmSafe: true,
            description: 'Every Discord badge emoji rival has, account age tiers included',
            usage: 'discord badgelist [group]',
            examples: ['discord badgelist', 'discord badgelist age', 'discord badgelist streaming'],
            slashOptions: [
                { name: 'group', description: 'Which badges to show in full', type: 'string',
                    choices: BADGE_GROUPS.map((g) => ({ name: g.title, value: g.id })) },
            ],
            execute: async (ctx) => {
                const p = ctx.guildConfig.prefix;
                const asked = ctx.args.join(' ').trim();
                const group = badgeGroup(asked);
                if (asked && !group)
                    throw new UsageError(`No badge group called \`${asked.slice(0, 30)}\`.`, `Try: ${BADGE_GROUPS.map((g) => `\`${g.id}\``).join(', ')}`);
                if (group) {
                    return ctx.send(card({
                        sections: [
                            statBlock(`## ${group.title} badges`, group.note ? `-# ${group.note}` : null),
                            group.badges.map(([key, name]) => `${badgeIcon(key)} **${name}** · \`${key}\``.trim()).join('\n'),
                            `-# ${group.seen ? 'rival shows these on people in' : 'Discord keeps these private from bots, so they are here to use, not to look up. Their emoji work in tags and vanity messages, and people\'s visible badges are in'} \`${p}badges\`. Use one with \`{badge:${group.badges.at(-1)[0]}}\`.`,
                        ],
                    }));
                }
                // The overview: a few emoji per group (all of them with their names would pass Discord's 4,000 characters).
                return ctx.send(card({
                    sections: [
                        '## Discord badges',
                        BADGE_GROUPS.map((g) => {
                            const icons = g.badges.slice(0, 7).map(([key]) => badgeIcon(key)).filter(Boolean).join(' ');
                            return `**${g.title}** · ${g.badges.length}${g.seen ? '' : ' · private'}\n${icons}${g.badges.length > 7 ? ' …' : ''}`;
                        }).join('\n'),
                        `-# \`${p}discord badgelist age\` (or any group) shows every badge with its name. Put one in a tag or a vanity message with \`{badge:age_primordial}\`.`,
                    ],
                }));
            },
        },
        user: {
            name: 'user', aliases: ['profile', 'whois'], module: 'Lookups', dmSafe: true,
            description: 'View a Discord profile by user or ID',
            usage: 'discord user [user]',
            cooldown: { uses: 4, windowMs: 10_000 },
            execute: async (ctx) => {
                const user = await (await ctx.resolveUser(0)).fetch(true);
                const payload = await renderProfile(ctx.client, ctx, user);
                const token = Math.random().toString(36).slice(2, 10);
                pending.set(token, { userId: user.id });
                setTimeout(() => pending.delete(token), 10 * 60_000).unref();
                return ctx.send({ ...payload, components: [...payload.components, ...navRow(token, 'profile')] });
            },
        },
        avatar: {
            name: 'avatar', module: 'Lookups', dmSafe: true,
            description: 'A user\'s avatar in full size',
            usage: 'discord avatar [user]',
            execute: async (ctx) => ctx.send(renderAvatar(await ctx.resolveUser(0))),
        },
        id: {
            name: 'id', aliases: ['snowflake'], module: 'Lookups', dmSafe: true,
            description: 'When a Discord ID was created',
            usage: 'discord id <id>',
            execute: async (ctx) => {
                const id = ctx.args[0];
                if (!id || !/^\d{17,20}$/.test(id)) {
                    throw new UsageError('Give a Discord ID.');
                }
                // Discord epoch is 2015-01-01; the timestamp is the top 42 bits.
                const timestamp = Number(BigInt(id) >> 22n) + 1_420_070_400_000;
                return ctx.send(card({
                    sections: [statBlock(`## \`${id}\``, statPlain(emoji('calendar_pink'), 'Created', `${ts(timestamp, 'D')} · ${ts(timestamp, 'F')}`))],
                }));
            },
        },
    },
});
// `,device @someone` without typing `discord` first.
addShortcuts({ device: 'discord device', devices: 'discord device', platform: 'discord device' });

