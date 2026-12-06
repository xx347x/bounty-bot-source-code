/**
 * `sports`: live score, upset and final alerts for leagues and teams (hesis, 2026-11-27). The work is in ../engine.js.
 *
 *   sports <league> [team]                         scores right now
 *   sports follow <league> [team] [#channel] [@role] alerts in a channel (default: this one)
 *   sports alerts <number> <score|upset|final...>  which alerts a follow posts
 *   sports unfollow <number> / sports list / sports leagues
 */
import { PermissionFlagsBits } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../../db/index.js';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UpstreamError, UsageError } from '../../../core/errors.js';
import { ALERTS, LEAGUE_ALIASES, LEAGUES, findTeam, line, scoreboard } from '../engine.js';

const MAX_FOLLOWS = 10;
const p = (ctx) => ctx.guildConfig?.prefix ?? ',';
const leagueOf = (raw) => {
    const k = String(raw ?? '').toLowerCase().replace(/\s+/g, '');
    const key = LEAGUES[k] ? k : LEAGUE_ALIASES[k];
    if (!key)
        throw new UsageError(`\`${String(raw ?? '').slice(0, 30) || '?'}\` isn't a league I follow.`, `Leagues: ${Object.keys(LEAGUES).map((x) => `\`${x}\``).join(', ')}`);
    return key;
};
const reload = (ctx) => ctx.client.sports?.reload().catch(() => undefined);

async function scores(ctx) {
    const league = leagueOf(ctx.args[0]);
    const want = ctx.args.slice(1).join(' ').trim();
    const team = want ? await findTeam(league, want).catch(() => null) : null;
    if (want && !team)
        throw new NotFoundError(`No ${LEAGUES[league].name} team matched \`${want.slice(0, 40)}\`.`);
    const games = await scoreboard(league).catch(() => {
        throw new UpstreamError('The scores could not be read just now. Try again in a minute.');
    });
    const shown = games.filter((g) => !team || g.home.id === team.id || g.away.id === team.id);
    if (!shown.length)
        return ctx.ok(team ? `${team.name} have no game on ${LEAGUES[league].name}'s scoreboard today.` : `No ${LEAGUES[league].name} games on the scoreboard today.`);
    const order = { in: 0, pre: 1, post: 2 };
    shown.sort((a, b) => (order[a.state] ?? 3) - (order[b.state] ?? 3));
    return ctx.send({
        title: `${LEAGUES[league].icon} ${LEAGUES[league].name}`,
        description: shown.slice(0, 15).map((g) => `${g.state === 'in' ? '🔴' : g.state === 'post' ? '✅' : '🕒'} ${line(g)}\n-# ${g.detail}`).join('\n'),
        footer: `${p(ctx)}sports follow ${league}${team ? ` ${want}` : ''} posts alerts here`,
    });
}

const MANAGE = { userPermissions: [PermissionFlagsBits.ManageChannels] };

export const sports = defineCommand({
    name: 'sports',
    aliases: ['scores', 'livescore'],
    module: 'Utility',
    description: 'Live score, upset and final alerts for leagues and teams',
    usage: 'sports <league> [team]',
    examples: ['sports nba', 'sports epl arsenal', 'sports follow nfl chiefs #sports', 'sports leagues'],
    cooldown: { uses: 4, windowMs: 15_000, scope: 'user' },
    execute: async (ctx) => {
        if (!ctx.args.length)
            throw new UsageError('Name a league.', `Example: \`${p(ctx)}sports epl\`. Leagues: ${Object.keys(LEAGUES).map((x) => `\`${x}\``).join(', ')}`);
        return scores(ctx);
    },
    subcommands: {
        follow: {
            name: 'follow', aliases: ['add', 'track', 'alert'], module: 'Utility', ...MANAGE,
            description: 'Post live score, upset and final alerts for a league or team',
            usage: 'sports follow <league> [team] [#channel] [@role]',
            execute: async (ctx) => {
                const league = leagueOf(ctx.args[0]);
                let channel = ctx.channel, roleId = null;
                const words = [];
                for (const raw of ctx.args.slice(1)) {
                    const ch = raw.match(/^<#(\d{17,20})>$/)?.[1];
                    const role = raw.match(/^<@&(\d{17,20})>$/)?.[1];
                    if (ch)
                        channel = ctx.guild.channels.cache.get(ch) ?? channel;
                    else if (role)
                        roleId = role;
                    else
                        words.push(raw);
                }
                if (!channel?.isTextBased?.())
                    throw new UsageError('Pick a text channel.');
                const me = ctx.guild.members.me.permissionsIn(channel);
                if (!me.has(PermissionFlagsBits.SendMessages) || !me.has(PermissionFlagsBits.EmbedLinks))
                    throw new UsageError(`rival can't post in ${channel} (it needs Send Messages and Embed Links).`);
                if (roleId && !ctx.member.permissions.has(PermissionFlagsBits.MentionEveryone) && !ctx.guild.roles.cache.get(roleId)?.mentionable)
                    throw new UsageError('That role can\'t be pinged by you. Make it mentionable, or leave it out.');
                const team = words.length ? await findTeam(league, words.join(' ')).catch(() => null) : null;
                if (words.length && !team)
                    throw new NotFoundError(`No ${LEAGUES[league].name} team matched \`${words.join(' ').slice(0, 40)}\`.`);
                const count = (await db.select().from(schema.sportsFollows).where(eq(schema.sportsFollows.guildId, ctx.guild.id))).length;
                if (count >= MAX_FOLLOWS)
                    throw new UsageError(`${MAX_FOLLOWS} follows per server is the most. ${p(ctx)}sports unfollow removes one.`);
                const [row] = await db.insert(schema.sportsFollows).values({
                    guildId: ctx.guild.id, channelId: channel.id, league, teamId: team?.id ?? null, teamName: team?.name ?? null, roleId, createdBy: ctx.author.id,
                }).onConflictDoNothing().returning();
                if (!row)
                    throw new UsageError('That channel already follows it.');
                await reload(ctx);
                return ctx.ok(`**${team ? team.name : `Every ${LEAGUES[league].name} game`}** now posts score, upset and final alerts in ${channel}${roleId ? `, pinging <@&${roleId}>` : ''}.`, { footer: `Follow #${row.id} · ${p(ctx)}sports alerts ${row.id} final picks which alerts` });
            },
        },
        alerts: {
            name: 'alerts', aliases: ['set'], module: 'Utility', ...MANAGE,
            description: 'Choose which alerts a follow posts: score, upset, final',
            usage: 'sports alerts <number> <score|upset|final...>',
            execute: async (ctx) => {
                const id = Number(ctx.args[0]);
                const picks = [...new Set(ctx.args.slice(1).map((x) => x.toLowerCase()).filter((x) => ALERTS.includes(x)))];
                if (!Number.isInteger(id) || !picks.length)
                    throw new UsageError('Give the follow number and the alerts.', `Example: \`${p(ctx)}sports alerts 2 upset final\``);
                const [row] = await db.update(schema.sportsFollows).set({ alerts: picks }).where(and(eq(schema.sportsFollows.id, id), eq(schema.sportsFollows.guildId, ctx.guild.id))).returning();
                if (!row)
                    throw new NotFoundError(`No follow #${id} here.`);
                await reload(ctx);
                return ctx.ok(`Follow #${id} now posts: ${picks.join(', ')}.`);
            },
        },
        unfollow: {
            name: 'unfollow', aliases: ['remove', 'stop'], module: 'Utility', ...MANAGE,
            description: 'Stop a follow',
            usage: 'sports unfollow <number>',
            execute: async (ctx) => {
                const id = Number(ctx.args[0]);
                const [row] = Number.isInteger(id) ? await db.delete(schema.sportsFollows).where(and(eq(schema.sportsFollows.id, id), eq(schema.sportsFollows.guildId, ctx.guild.id))).returning() : [];
                if (!row)
                    throw new NotFoundError('Give a follow number from `sports list`.');
                await reload(ctx);
                return ctx.ok(`Stopped follow #${id}.`);
            },
        },
        list: {
            name: 'list', aliases: ['follows'], module: 'Utility',
            description: 'What this server follows',
            execute: async (ctx) => {
                const rows = await db.select().from(schema.sportsFollows).where(eq(schema.sportsFollows.guildId, ctx.guild.id));
                if (!rows.length)
                    return ctx.ok(`Nothing followed yet. Try \`${p(ctx)}sports follow epl arsenal\`.`);
                return ctx.send({ title: 'Sports follows', description: rows.map((r) => `**#${r.id}** ${LEAGUES[r.league]?.icon ?? ''} ${r.teamName ?? `Every ${LEAGUES[r.league]?.name ?? r.league} game`} → <#${r.channelId}>${r.roleId ? ` <@&${r.roleId}>` : ''}\n-# ${(r.alerts ?? ALERTS).join(', ')}`).join('\n') });
            },
        },
        leagues: {
            name: 'leagues', aliases: ['all'], module: 'Utility', dmSafe: true,
            description: 'Every league with scores and alerts',
            execute: async (ctx) => ctx.send({ title: 'Leagues', description: Object.entries(LEAGUES).map(([k, l]) => `${l.icon} \`${k}\` ${l.name}`).join('\n') }),
        },
    },
});
