/**
 * Suggestions: ,suggest <idea> posts a numbered card with vote buttons in the
 * suggestions channel. Staff approve, deny, consider or mark it implemented,
 * with an optional reason; the card updates and the author can be DMed.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { and, eq, sql } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { card } from '../../../core/branding.js';
import { emoji, lazyEmoji } from '../../../core/emoji.js';
import { logger } from '../../../core/logger.js';
import { db, schema } from '../../../db/index.js';

const NS = 'suggest';
const S = schema.suggestions;
const STATUS = {
    open: { label: 'Open for votes', icon: lazyEmoji('poll') },
    approved: { label: 'Approved', icon: lazyEmoji('check2') },
    denied: { label: 'Denied', icon: lazyEmoji('cross2') },
    considered: { label: 'Under consideration', icon: lazyEmoji('hourglass') },
    implemented: { label: 'Implemented', icon: lazyEmoji('sparkle2') },
};
async function config(guildId) {
    const [row] = await db.select().from(schema.suggestionConfigs).where(eq(schema.suggestionConfigs.guildId, guildId)).limit(1);
    return row ?? null;
}
async function saveConfig(guildId, patch) {
    await db.insert(schema.guilds).values({ id: guildId }).onConflictDoNothing();
    await db.insert(schema.suggestionConfigs).values({ guildId, ...patch }).onConflictDoUpdate({ target: schema.suggestionConfigs.guildId, set: patch });
}

/** The suggestion card, with its vote buttons while it is open. */
export function render(s, cfg) {
    const st = STATUS[s.status] ?? STATUS.open;
    const total = s.upvotes + s.downvotes;
    const pct = total ? Math.round((s.upvotes / total) * 100) : 0;
    const author = cfg?.anonymous ? 'Anonymous' : `<@${s.userId}>`;
    const body = card({
        sections: [
            `### Suggestion #${s.number}\n${s.content}`,
            `-# From ${author} · ${st.icon} **${st.label}**${s.decidedBy ? ` by <@${s.decidedBy}>` : ''}${s.reason ? `\n> ${s.reason.slice(0, 500)}` : ''}`,
            `**${s.upvotes}** up · **${s.downvotes}** down${total ? ` · ${pct}% in favour` : ''}`,
        ],
        buttons: new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(cid.build(NS, 'up', s.id)).setStyle(ButtonStyle.Secondary).setEmoji(emoji('up')).setLabel(String(s.upvotes)).setDisabled(s.status !== 'open' && s.status !== 'considered'),
            new ButtonBuilder().setCustomId(cid.build(NS, 'down', s.id)).setStyle(ButtonStyle.Secondary).setEmoji(emoji('down')).setLabel(String(s.downvotes)).setDisabled(s.status !== 'open' && s.status !== 'considered'),
        ),
    });
    return { ...body, allowedMentions: { parse: [] } };
}

export function registerSuggestionButtons(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, id]) {
            if (!interaction.isButton())
                return;
            const [s] = await db.select().from(S).where(and(eq(S.id, Number(id)), eq(S.guildId, interaction.guildId))).limit(1);
            if (!s)
                return interaction.reply({ content: 'That suggestion is gone.', flags: MessageFlags.Ephemeral });
            const vote = action === 'up' ? 1 : -1;
            const V = schema.suggestionVotes;
            const [prev] = await db.select().from(V).where(and(eq(V.suggestionId, s.id), eq(V.userId, interaction.user.id))).limit(1);
            let note;
            if (prev?.vote === vote) {
                await db.delete(V).where(and(eq(V.suggestionId, s.id), eq(V.userId, interaction.user.id)));
                note = 'Vote removed.';
            }
            else {
                await db.insert(V).values({ suggestionId: s.id, userId: interaction.user.id, vote })
                    .onConflictDoUpdate({ target: [V.suggestionId, V.userId], set: { vote } });
                note = vote === 1 ? 'You voted for it.' : 'You voted against it.';
            }
            const [counts] = await db.select({
                up: sql`count(*) filter (where ${V.vote} = 1)::int`,
                down: sql`count(*) filter (where ${V.vote} = -1)::int`,
            }).from(V).where(eq(V.suggestionId, s.id));
            const [next] = await db.update(S).set({ upvotes: counts.up, downvotes: counts.down }).where(eq(S.id, s.id)).returning();
            await interaction.update(render(next, await config(interaction.guildId)));
            await interaction.followUp({ content: note, flags: MessageFlags.Ephemeral }).catch(() => undefined);
        },
    });
}

async function decide(ctx, status) {
    const n = Number.parseInt((ctx.args[0] ?? '').replace('#', ''), 10);
    if (!Number.isInteger(n) || n < 1 || n > 2147483647)
        throw new UsageError('Which suggestion number?', `Example: ${ctx.guildConfig.prefix}suggestion ${status === 'approved' ? 'approve' : status === 'denied' ? 'deny' : status} 12 good idea`);
    const reason = ctx.rest(1).slice(0, 1000) || null;
    const [s] = await db.update(S).set({ status, reason, decidedBy: ctx.author.id })
        .where(and(eq(S.guildId, ctx.guild.id), eq(S.number, n))).returning();
    if (!s)
        throw new UsageError(`There is no suggestion #${n}.`);
    const cfg = await config(ctx.guild.id);
    const channel = ctx.guild.channels.cache.get(s.channelId ?? '');
    const msg = channel?.isTextBased() && s.messageId ? await channel.messages.fetch(s.messageId).catch(() => null) : null;
    await msg?.edit(render(s, cfg)).catch(() => undefined);
    if (cfg?.dmAuthor !== false) {
        const user = await ctx.client.users.fetch(s.userId).catch(() => null);
        await user?.send({ content: `Your suggestion #${s.number} in **${ctx.guild.name}** is now **${STATUS[status].label.toLowerCase()}**.${reason ? `\n> ${reason}` : ''}${msg ? `\n${msg.url}` : ''}`, plain: true }).catch(() => undefined);
    }
    return ctx.ok(`Suggestion #${n} is ${STATUS[status].label.toLowerCase()}.${msg ? '' : ' (Its message is gone, so only the record changed.)'}`);
}

export const suggest = defineCommand({
    name: 'suggest',
    aliases: ['idea'],
    module: 'Utility',
    description: 'Suggest something for the server',
    usage: 'suggest <idea>',
    examples: ['suggest a channel for memes'],
    slash: false,
    cooldown: { uses: 2, windowMs: 60_000 },
    execute: async (ctx) => {
        const cfg = await config(ctx.guild.id);
        const channel = cfg?.channelId ? ctx.guild.channels.cache.get(cfg.channelId) : null;
        if (!cfg?.enabled || !channel?.isTextBased())
            throw new UsageError('Suggestions are not set up here.', `An admin runs ${ctx.guildConfig.prefix}suggestion channel #channel first.`);
        const content = ctx.rest();
        if (content.length < 5 || content.length > 1500)
            throw new UsageError('Suggestions are 5 to 1500 characters.');
        const [{ number }] = await db.update(schema.suggestionConfigs).set({ nextNumber: sql`${schema.suggestionConfigs.nextNumber} + 1` })
            .where(eq(schema.suggestionConfigs.guildId, ctx.guild.id)).returning({ number: sql`${schema.suggestionConfigs.nextNumber} - 1` });
        const [row] = await db.insert(S).values({ guildId: ctx.guild.id, number, userId: ctx.author.id, content, channelId: channel.id }).returning();
        const msg = await channel.send(render(row, cfg));
        await db.update(S).set({ messageId: msg.id }).where(eq(S.id, row.id));
        if (cfg.threads)
            await msg.startThread({ name: `Suggestion #${number}`.slice(0, 100), autoArchiveDuration: 1440 }).catch((err) => logger.debug({ err: err.message }, 'suggestion thread failed'));
        if (cfg.anonymous)
            await ctx.message?.delete().catch(() => undefined);
        return ctx.ok(`Posted as suggestion #${number}${channel.id === ctx.channel.id ? '' : ` in ${channel}`}.`);
    },
});

const staff = [PermissionFlagsBits.ManageMessages];
const manage = [PermissionFlagsBits.ManageGuild];
const toggle = (key, on, off) => async (ctx) => {
    const cfg = await config(ctx.guild.id);
    const raw = (ctx.args[0] ?? '').toLowerCase();
    const next = raw ? ['on', 'yes', 'true'].includes(raw) : !(cfg?.[key] ?? false);
    await saveConfig(ctx.guild.id, { [key]: next });
    return ctx.ok(next ? on : off);
};
export const suggestion = defineCommand({
    name: 'suggestion',
    aliases: ['suggestions', 'sug'],
    module: 'Utility',
    description: 'Set up suggestions and answer them',
    usage: 'suggestion',
    slash: false,
    userPermissions: staff,
    execute: async (ctx) => {
        const cfg = await config(ctx.guild.id);
        const p = ctx.guildConfig.prefix;
        return ctx.send({
            title: `${emoji('poll')} Suggestions`,
            description: cfg?.channelId ? `Members use \`${p}suggest <idea>\` and it is posted in <#${cfg.channelId}>.` : `Set a channel first: \`${p}suggestion channel #suggestions\`.`,
            fields: [
                { name: 'Anonymous', value: cfg?.anonymous ? 'Yes' : 'No', inline: true },
                { name: 'Threads', value: cfg?.threads === false ? 'No' : 'Yes', inline: true },
                { name: 'DM the author', value: cfg?.dmAuthor === false ? 'No' : 'Yes', inline: true },
            ],
            footer: `${p}suggestion approve · deny · consider · implement <number> [reason]`,
        });
    },
    subcommands: {
        channel: {
            name: 'channel', module: 'Utility', userPermissions: manage, description: 'Where suggestions are posted', usage: 'suggestion channel <#channel>',
            execute: async (ctx) => {
                const id = (ctx.args[0] ?? '').match(/^<#(\d{17,20})>$/)?.[1] ?? ctx.args[0];
                const ch = ctx.guild.channels.cache.get(id ?? '');
                if (!ch?.isTextBased())
                    throw new UsageError('Mention a text channel.');
                await saveConfig(ctx.guild.id, { channelId: ch.id, enabled: true });
                return ctx.ok(`Suggestions are posted in ${ch}. Members use \`${ctx.guildConfig.prefix}suggest <idea>\`.`);
            },
        },
        approve: { name: 'approve', aliases: ['accept'], module: 'Utility', userPermissions: staff, description: 'Approve a suggestion', usage: 'suggestion approve <number> [reason]', execute: (ctx) => decide(ctx, 'approved') },
        deny: { name: 'deny', aliases: ['reject'], module: 'Utility', userPermissions: staff, description: 'Deny a suggestion', usage: 'suggestion deny <number> [reason]', execute: (ctx) => decide(ctx, 'denied') },
        consider: { name: 'consider', aliases: ['maybe'], module: 'Utility', userPermissions: staff, description: 'Mark a suggestion as under consideration', usage: 'suggestion consider <number> [reason]', execute: (ctx) => decide(ctx, 'considered') },
        implement: { name: 'implement', aliases: ['done'], module: 'Utility', userPermissions: staff, description: 'Mark a suggestion as implemented', usage: 'suggestion implement <number> [note]', execute: (ctx) => decide(ctx, 'implemented') },
        anonymous: { name: 'anonymous', aliases: ['anon'], module: 'Utility', userPermissions: manage, description: 'Hide who suggested what (on/off)', execute: toggle('anonymous', 'Suggestions are anonymous now.', 'Suggestions show their author.') },
        threads: { name: 'threads', module: 'Utility', userPermissions: manage, description: 'Open a discussion thread on each suggestion (on/off)', execute: toggle('threads', 'Each suggestion gets a discussion thread.', 'No threads on suggestions.') },
        dm: { name: 'dm', module: 'Utility', userPermissions: manage, description: 'DM authors when their suggestion is answered (on/off)', execute: toggle('dmAuthor', 'Authors are DMed when their suggestion is answered.', 'Authors are not DMed.') },
    },
});
