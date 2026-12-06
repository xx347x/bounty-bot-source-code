/**
 * The swear jar (hesis, 2026-12-03, from a screenshot of another bot's "Swear jar leaderboard"): bounty counts the
 * swear words each member types, quietly, and `swear leaderboard` ranks them. Nothing is posted when someone swears;
 * the message is not touched. On in every server; `swear toggle` turns counting off (Manage Server).
 *
 * Counts are kept in memory and written every 30 seconds as one upsert per person (swear_counts, 0064), so a busy
 * channel costs nothing per message. A message counts each swear word in it, up to 5.
 */
import { ActionRowBuilder, ButtonStyle, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle } from 'discord.js';
import { and, count as sqlCount, desc, eq, gt, sql } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji as faIcon } from '../../../core/emoji.js';
import { logger } from '../../../core/logger.js';
import { button, card, whisper } from '../../../core/v2card.js';
import { db, getGuildConfig, invalidateGuild, schema } from '../../../db/index.js';

const NS = 'swearjar';
const PER_PAGE = 10;
const PER_MESSAGE = 5;

/** The words, written once; each matches with its common endings (fucking, shitty, bitches…). */
const ROOTS = [
    'fuck', 'fuk', 'fck', 'motherfuck', 'shit', 'bullshit', 'bitch', 'bastard', 'asshole', 'arsehole', 'ass', 'arse',
    'dick', 'dickhead', 'cock', 'cunt', 'twat', 'wanker', 'wank', 'prick', 'piss', 'pissed', 'bollocks', 'bugger',
    'damn', 'goddamn', 'crap', 'slut', 'whore', 'douche', 'douchebag', 'jackass', 'dumbass', 'smartass', 'badass',
    'stfu', 'wtf', 'gtfo', 'lmfao', 'bloody', 'tosser', 'knobhead', 'shithead', 'dipshit',
];
const WORD = new RegExp(`(?<![a-z])(?:${ROOTS.sort((a, b) => b.length - a.length).join('|')})(?:s|es|ed|er|ers|ing|in|y|ty|tard|face|hole|head|ass)?(?![a-z])`, 'gi');
/** Letters people swap in to dodge filters, and stretched letters ("fuuuck"). */
const plain = (text) => text.toLowerCase()
    .replace(/[@4]/g, 'a').replace(/[$5]/g, 's').replace(/[1!|]/g, 'i').replace(/0/g, 'o').replace(/3/g, 'e').replace(/\*/g, 'u')
    .replace(/(.)\1{2,}/g, '$1');

export function swearsIn(text) {
    const cleaned = plain(String(text ?? '').replace(/<[@#:a-z!&]*\d{17,20}>|https?:\/\/\S+|`[^`]*`/gi, ' '));
    return Math.min((cleaned.match(WORD) ?? []).length, PER_MESSAGE);
}

/* ------------------------------------------------------------------ counting */
const pending = new Map(); // "guild:user" -> n

export function registerSwearJar(client) {
    client.on('messageCreate', async (message) => {
        if (!message.guildId || message.author.bot || !message.content)
            return;
        const n = swearsIn(message.content);
        if (!n)
            return;
        const cfg = await getGuildConfig(message.guildId).catch(() => null);
        if (cfg?.swearJar === false)
            return;
        const k = `${message.guildId}:${message.author.id}`;
        pending.set(k, (pending.get(k) ?? 0) + n);
    });
    setInterval(() => void flush(), 30_000).unref?.();
    client.registerComponent({ namespace: NS, execute: onPress });
}

async function flush() {
    if (!pending.size)
        return;
    const batch = [...pending];
    pending.clear();
    for (const [k, n] of batch) {
        const [guildId, userId] = k.split(':');
        await db.insert(schema.swearCounts).values({ guildId, userId, count: n })
            .onConflictDoUpdate({ target: [schema.swearCounts.guildId, schema.swearCounts.userId], set: { count: sql`${schema.swearCounts.count} + ${n}`, updatedAt: new Date() } })
            .catch((err) => {
            // Put it back for the next try (the database may be down for a minute).
            pending.set(k, (pending.get(k) ?? 0) + n);
            logger.debug({ err: err?.message }, 'swear jar write failed');
        });
    }
}

/* ------------------------------------------------------------------ the board */
const plural = (n) => `${n.toLocaleString('en-GB')} swear${n === 1 ? '' : 's'}`;

async function board(guildId, page, viewerId) {
    const [{ total }] = await db.select({ total: sqlCount() }).from(schema.swearCounts)
        .where(and(eq(schema.swearCounts.guildId, guildId), gt(schema.swearCounts.count, 0)));
    const pages = Math.max(1, Math.ceil(Number(total) / PER_PAGE));
    page = Math.min(Math.max(page, 1), pages);
    const rows = await db.select().from(schema.swearCounts)
        .where(and(eq(schema.swearCounts.guildId, guildId), gt(schema.swearCounts.count, 0)))
        .orderBy(desc(schema.swearCounts.count), schema.swearCounts.userId)
        .limit(PER_PAGE).offset((page - 1) * PER_PAGE);
    const medals = [faIcon('rank1'), faIcon('rank2'), faIcon('rank3')];
    const lines = rows.map((r, i) => {
        const place = (page - 1) * PER_PAGE + i + 1;
        const badge = place <= 3 ? medals[place - 1] : `\`${String(place).padStart(2, '0')}\``;
        return `${badge} <@${r.userId}> • \`${plural(r.count)}\``;
    });
    const nav = [
        button(cid.build(NS, 'page', guildId, page - 1, viewerId), '‹', { disabled: page <= 1 }),
        button(cid.build(NS, 'noop', page), `${page} / ${pages}`, { disabled: true }),
        button(cid.build(NS, 'page', guildId, page + 1, viewerId), '›', { disabled: page >= pages }),
        button(cid.build(NS, 'find', guildId, viewerId), '🔍'),
    ];
    return card({
        title: 'Swear jar leaderboard',
        body: total ? `${Number(total).toLocaleString('en-GB')} member${Number(total) === 1 ? '' : 's'}\n\n${lines.join('\n')}` : 'Nobody has sworn here yet. Impressive.',
        rows: total ? [nav] : [],
    });
}

async function onPress(interaction, [action, guildId, a, viewerId]) {
    if (interaction.isButton() && action === 'page') {
        if (viewerId && interaction.user.id !== viewerId)
            return whisper(interaction, 'Run `swear leaderboard` yourself to flip through it.');
        return interaction.update(await board(guildId, Number(a) || 1, viewerId));
    }
    if (interaction.isButton() && action === 'find') {
        const modal = new ModalBuilder().setCustomId(cid.build(NS, 'look', guildId)).setTitle('Find someone in the swear jar')
            .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('who').setLabel('Their name, @mention or ID')
            .setStyle(TextInputStyle.Short).setMaxLength(64).setRequired(true)));
        return interaction.showModal(modal);
    }
    if (interaction.isModalSubmit() && action === 'look') {
        const raw = interaction.fields.getTextInputValue('who').trim();
        const guild = interaction.guild;
        const id = raw.match(/\d{17,20}/)?.[0];
        const member = id ? await guild.members.fetch(id).catch(() => null)
            : (await guild.members.fetch({ query: raw.replace(/^@/, ''), limit: 1 }).catch(() => null))?.first() ?? null;
        if (!member)
            return whisper(interaction, `Nobody here matches \`${raw.slice(0, 40)}\`.`);
        return whisper(interaction, await rankLine(guild.id, member.id));
    }
}

async function rankLine(guildId, userId) {
    const [row] = await db.select().from(schema.swearCounts).where(and(eq(schema.swearCounts.guildId, guildId), eq(schema.swearCounts.userId, userId))).limit(1);
    const n = (row?.count ?? 0) + (pending.get(`${guildId}:${userId}`) ?? 0);
    if (!n)
        return `<@${userId}> hasn't sworn here. Yet.`;
    const [{ above }] = await db.select({ above: sqlCount() }).from(schema.swearCounts)
        .where(and(eq(schema.swearCounts.guildId, guildId), gt(schema.swearCounts.count, row?.count ?? 0)));
    return `<@${userId}> is **#${Number(above) + 1}** with \`${plural(n)}\`.`;
}

/* ------------------------------------------------------------------ commands */
const manage = [PermissionFlagsBits.ManageGuild];
const leaderboard = {
    name: 'leaderboard', aliases: ['lb', 'top', 'board'], module: 'Fun',
    description: 'Who swears the most here',
    usage: 'swear leaderboard [page]',
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('The swear jar is per server.');
        await flush();
        const page = Number.parseInt(ctx.args[0] ?? '1', 10) || 1;
        return ctx.send(await board(ctx.guild.id, page, ctx.author.id));
    },
};
export const swear = defineCommand({
    name: 'swear', aliases: ['swearjar', 'swears', 'jar'], module: 'Fun',
    description: 'The swear jar: rival counts swear words and ranks who says the most',
    usage: 'swear [leaderboard | count [@user] | toggle | reset [@user]]',
    examples: ['swear leaderboard', 'swear count @someone', 'swear toggle'],
    execute: (ctx) => leaderboard.execute(ctx),
    subcommands: {
        leaderboard,
        count: {
            name: 'count', aliases: ['me', 'check', 'rank'], module: 'Fun',
            description: 'How many times someone has sworn here, and their place',
            usage: 'swear count [@user]',
            execute: async (ctx) => {
                if (!ctx.guild)
                    throw new UsageError('The swear jar is per server.');
                const user = ctx.args[0] ? await ctx.resolveUser(0) : ctx.author;
                await flush();
                return ctx.say(await rankLine(ctx.guild.id, user.id));
            },
        },
        toggle: {
            name: 'toggle', aliases: ['enable', 'disable', 'switch'], module: 'Fun', userPermissions: manage,
            description: 'Turn the swear jar\'s counting on or off here',
            usage: 'swear toggle [on|off]',
            execute: async (ctx) => {
                const now = (await getGuildConfig(ctx.guild.id))?.swearJar !== false;
                const word = String(ctx.args[0] ?? '').toLowerCase();
                const next = word === 'on' || word === 'enable' ? true : word === 'off' || word === 'disable' ? false : !now;
                await db.update(schema.guilds).set({ swearJar: next }).where(eq(schema.guilds.id, ctx.guild.id));
                await invalidateGuild(ctx.guild.id);
                return ctx.ok(next ? 'The swear jar is counting again.' : 'The swear jar stopped counting. What was counted is kept.');
            },
        },
        reset: {
            name: 'reset', aliases: ['clear', 'empty'], module: 'Fun', userPermissions: manage,
            description: 'Empty the swear jar for one person, or everyone',
            usage: 'swear reset [@user]',
            execute: async (ctx) => {
                await flush();
                if (ctx.args[0]) {
                    const user = await ctx.resolveUser(0);
                    await db.delete(schema.swearCounts).where(and(eq(schema.swearCounts.guildId, ctx.guild.id), eq(schema.swearCounts.userId, user.id)));
                    return ctx.ok(`Emptied ${user}'s jar.`);
                }
                await db.delete(schema.swearCounts).where(eq(schema.swearCounts.guildId, ctx.guild.id));
                return ctx.ok('The swear jar is empty for everyone here.');
            },
        },
    },
});
