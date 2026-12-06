/**
 * Anonymous confessions.
 *
 * Members press "Confess" (on the panel, or under any confession) and type in
 * a private pop-up, so nobody in the channel ever sees who wrote it. Each
 * confession is numbered. For safety, an optional staff-only log records who
 * sent each one, and staff can ban someone from confessing.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle } from 'discord.js';
import { eq, sql } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { buildEmbed, card } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { consume } from '../../../core/cache.js';
import { db, schema } from '../../../db/index.js';

const NS = 'confess';
const C = schema.confessionConfigs;
async function config(guildId) {
    const [row] = await db.select().from(C).where(eq(C.guildId, guildId)).limit(1);
    return row ?? null;
}
async function save(guildId, patch) {
    await db.insert(schema.guilds).values({ id: guildId }).onConflictDoNothing();
    await db.insert(C).values({ guildId, ...patch }).onConflictDoUpdate({ target: C.guildId, set: patch });
}
const confessButton = () => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid.build(NS, 'open')).setStyle(ButtonStyle.Secondary).setEmoji(emoji('ghost')).setLabel('Confess'));

/** Posts a confession. Returns its number, or throws a friendly UsageError. */
async function post(guild, userId, text) {
    const cfg = await config(guild.id);
    const channel = cfg?.channelId ? guild.channels.cache.get(cfg.channelId) : null;
    if (!cfg?.enabled || !channel?.isTextBased())
        throw new UsageError('Confessions are not set up here.');
    if (cfg.bannedUserIds.includes(userId))
        throw new UsageError('You cannot send confessions in this server.');
    const limit = await consume(`bounty:confess:${guild.id}:${userId}`, 3, 600_000);
    if (limit.limited)
        throw new UsageError('That is a lot of confessions. Try again in a few minutes.');
    const clean = text.trim().replace(/@(everyone|here)/g, '@​$1').slice(0, 1800);
    if (clean.length < 3)
        throw new UsageError('Write a little more.');
    const [{ number }] = await db.update(C).set({ nextNumber: sql`${C.nextNumber} + 1` }).where(eq(C.guildId, guild.id))
        .returning({ number: sql`${C.nextNumber} - 1` });
    const msg = await channel.send({ ...card({ sections: [`### Confession #${number}`, clean], buttons: confessButton() }), allowedMentions: { parse: [] } });
    const log = cfg.logChannelId ? guild.channels.cache.get(cfg.logChannelId) : null;
    await log?.send({ embeds: [buildEmbed({}, { tone: 'neutral', title: `Confession #${number}`, description: `Sent by <@${userId}> (\`${userId}\`)\n[Jump to it](${msg.url})`, footer: 'Staff only: keep this private.' })], allowedMentions: { parse: [] } }).catch(() => undefined);
    return { number, channel };
}

export function registerConfessionButtons(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action]) {
            if (interaction.isButton() && action === 'open') {
                const modal = new ModalBuilder().setCustomId(cid.build(NS, 'send')).setTitle('Anonymous confession')
                    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel('Your confession (nobody will see your name)')
                    .setStyle(TextInputStyle.Paragraph).setMinLength(3).setMaxLength(1800).setRequired(true)));
                return interaction.showModal(modal);
            }
            if (interaction.isModalSubmit() && action === 'send') {
                try {
                    const { number, channel } = await post(interaction.guild, interaction.user.id, interaction.fields.getTextInputValue('text'));
                    return interaction.reply({ content: `Sent anonymously as confession #${number} in ${channel}.`, flags: MessageFlags.Ephemeral });
                }
                catch (err) {
                    return interaction.reply({ content: err instanceof UsageError ? err.message : 'That did not send. Try again.', flags: MessageFlags.Ephemeral });
                }
            }
        },
    });
}

const manage = [PermissionFlagsBits.ManageGuild];
export const confess = defineCommand({
    name: 'confess',
    module: 'Fun',
    description: 'Send an anonymous confession (your message is deleted straight away)',
    usage: 'confess <text>',
    execute: async (ctx) => {
        // Gone before anyone can read who wrote it.
        await ctx.message?.delete().catch(() => undefined);
        const text = ctx.rest();
        if (!text)
            throw new UsageError('Write your confession after the command, or press the Confess button in the confessions channel.');
        // As a slash command, answer privately (64 = ephemeral) so the channel never shows who ran it.
        if (ctx.isSlash && !ctx.source.replied && !ctx.source.deferred)
            await ctx.source.reply({ content: 'Sending your confession anonymously...', flags: 64 }).catch(() => undefined);
        const { number } = await post(ctx.guild, ctx.author.id, text);
        if (ctx.isSlash)
            await ctx.source.editReply({ content: `Your confession #${number} was posted anonymously.` }).catch(() => undefined);
        await ctx.author.send({ content: `Your confession #${number} in **${ctx.guild.name}** was posted anonymously.`, plain: true }).catch(() => undefined);
    },
});

export const confessions = defineCommand({
    name: 'confessions',
    aliases: ['confession', 'confessconfig'],
    module: 'Fun',
    description: 'Set up anonymous confessions',
    usage: 'confessions',
    slash: false,
    userPermissions: manage,
    execute: async (ctx) => {
        const cfg = await config(ctx.guild.id);
        const p = ctx.guildConfig.prefix;
        return ctx.send({
            title: `${emoji('ghost')} Confessions`,
            description: cfg?.channelId ? `Confessions go to <#${cfg.channelId}>${cfg.enabled ? '' : ' (switched off)'}. ${cfg.nextNumber - 1} so far.` : `Set it up with \`${p}confessions setup #channel\`.`,
            fields: [
                { name: 'Staff log', value: cfg?.logChannelId ? `<#${cfg.logChannelId}>` : 'None', inline: true },
                { name: 'Banned', value: String(cfg?.bannedUserIds?.length ?? 0), inline: true },
            ],
            footer: `${p}confessions setup · log · ban · unban · toggle`,
        });
    },
    subcommands: {
        setup: {
            name: 'setup', aliases: ['channel'], module: 'Fun', userPermissions: manage, botPermissions: [PermissionFlagsBits.SendMessages],
            description: 'Pick the channel and post the Confess button there', usage: 'confessions setup <#channel>',
            execute: async (ctx) => {
                const id = (ctx.args[0] ?? '').match(/^<#(\d{17,20})>$/)?.[1] ?? ctx.args[0] ?? ctx.channel.id;
                const ch = ctx.guild.channels.cache.get(id);
                if (!ch?.isTextBased())
                    throw new UsageError('Mention a text channel.');
                await save(ctx.guild.id, { channelId: ch.id, enabled: true });
                await ch.send(card({ sections: [`### ${emoji('ghost')} Confessions`, 'Press the button and type your confession. It is posted here anonymously: nobody in the server sees your name.'], buttons: confessButton() }));
                return ctx.ok(`Confessions are set up in ${ch}. Want a private staff log of who sent what, for safety? \`${ctx.guildConfig.prefix}confessions log #staff-channel\``);
            },
        },
        log: {
            name: 'log', module: 'Fun', userPermissions: manage,
            description: 'A staff-only channel that records who sent each confession (or "off")', usage: 'confessions log <#channel | off>',
            execute: async (ctx) => {
                if (/^off$/i.test(ctx.args[0] ?? '')) { await save(ctx.guild.id, { logChannelId: null }); return ctx.ok('No confession log.'); }
                const id = (ctx.args[0] ?? '').match(/^<#(\d{17,20})>$/)?.[1] ?? ctx.args[0];
                const ch = ctx.guild.channels.cache.get(id ?? '');
                if (!ch?.isTextBased())
                    throw new UsageError('Mention a text channel, or say off.');
                await save(ctx.guild.id, { logChannelId: ch.id });
                return ctx.ok(`Who sent each confession is logged in ${ch}. Keep that channel staff-only.`);
            },
        },
        ban: {
            name: 'ban', aliases: ['block'], module: 'Fun', userPermissions: manage,
            description: 'Stop someone from confessing (use the ID from the log)', usage: 'confessions ban <user | ID>',
            execute: async (ctx) => {
                const user = await ctx.resolveUser(0, { fallbackToAuthor: false });
                const cfg = await config(ctx.guild.id);
                await save(ctx.guild.id, { bannedUserIds: [...new Set([...(cfg?.bannedUserIds ?? []), user.id])] });
                return ctx.ok(`${user.tag ?? user.username} can no longer send confessions here.`);
            },
        },
        unban: {
            name: 'unban', aliases: ['unblock'], module: 'Fun', userPermissions: manage,
            description: 'Let someone confess again', usage: 'confessions unban <user | ID>',
            execute: async (ctx) => {
                const user = await ctx.resolveUser(0, { fallbackToAuthor: false });
                const cfg = await config(ctx.guild.id);
                await save(ctx.guild.id, { bannedUserIds: (cfg?.bannedUserIds ?? []).filter((x) => x !== user.id) });
                return ctx.ok(`${user.tag ?? user.username} can confess again.`);
            },
        },
        toggle: {
            name: 'toggle', aliases: ['on', 'off'], module: 'Fun', userPermissions: manage, description: 'Turn confessions on or off',
            execute: async (ctx) => {
                const cfg = await config(ctx.guild.id);
                const next = !(cfg?.enabled ?? false);
                await save(ctx.guild.id, { enabled: next });
                return ctx.ok(next ? 'Confessions are on.' : 'Confessions are off.');
            },
        },
    },
});
