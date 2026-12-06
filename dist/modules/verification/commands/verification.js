/**
 * Verification.
 *
 * `,verification setup` asks five questions with pickers — no arguments, no
 * channel IDs. The gate itself is a persistent button, so it survives restarts
 * and keeps working on a panel posted months ago.
 */
import { ButtonStyle, ChannelType, MessageFlags, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle, ActionRowBuilder, } from 'discord.js';
import { eq, sql } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { buildEmbed, button, buttonRow, ts } from '../../../core/branding.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';
const NS = 'verify';
/* ---------------------------------------------------------------- wizard */
export const verificationWizard = {
    id: 'verification',
    title: 'Verification setup',
    intro: 'Five questions. Nothing is saved until the last one.',
    steps: [
        {
            id: 'channel',
            kind: 'channel',
            question: 'Where should the verify panel go?',
            hint: 'Pick the channel new members land in. They should be able to see it before they are verified.',
            channelTypes: [ChannelType.GuildText],
        },
        {
            id: 'role',
            kind: 'role',
            question: 'Which role do they get?',
            hint: 'The role that unlocks the rest of the server. Rival has to sit above it in the role list.',
        },
        {
            id: 'style',
            kind: 'choice',
            question: 'How should they verify?',
            options: [
                { value: 'button', label: 'One button', description: 'Fastest. Stops nothing but the laziest bots.' },
                { value: 'question', label: 'Answer a question', description: 'You set the question and the answer.' },
                { value: 'age_gate', label: 'Account age only', description: 'Silently refuses accounts that are too new.' },
            ],
        },
        {
            id: 'text',
            kind: 'text',
            question: 'What should the panel say?',
            label: 'Panel text',
            placeholder: 'Eg: Press the button below to get access to the server.',
            style: 'paragraph',
            maxLength: 1000,
            optional: true,
        },
        {
            id: 'age',
            kind: 'choice',
            question: 'Minimum account age?',
            hint: 'Most raid alts are made the same day. A week blocks nearly all of them.',
            options: [
                { value: '0', label: 'No minimum' },
                { value: '1', label: '1 day old' },
                { value: '7', label: '7 days old' },
                { value: '30', label: '30 days old' },
            ],
        },
    ],
    async complete(interaction, answers) {
        await applySetup(interaction, answers);
    },
};
async function applySetup(interaction, answers) {
    const guild = interaction.guild;
    // Fetch, not cache: a channel or role missing from the cache is not a
    // channel or role that is gone, and treating it as one killed the setup
    // at the final step.
    const channel = (guild.channels.cache.get(answers.channel)
        ?? await guild.channels.fetch(answers.channel).catch(() => null));
    const role = guild.roles.cache.get(answers.role)
        ?? await guild.roles.fetch(answers.role).catch(() => null);
    if (!channel || !role) {
        await interaction.editReply({
            embeds: [buildEmbed({}, {
                    tone: 'danger',
                    title: 'That channel or role is gone',
                    description: 'It was deleted while the setup was open. Run the command again.',
                })],
            components: [],
        });
        return;
    }
    const me = guild.members.me;
    if (me.roles.highest.comparePositionTo(role) <= 0) {
        await interaction.editReply({
            embeds: [buildEmbed({}, {
                    tone: 'danger',
                    title: 'Rival cannot give that role',
                    description: `${role} sits above Rival's highest role, so it cannot hand it out.`,
                    footer: 'Server Settings → Roles → drag Rival above it, then run setup again',
                })],
            components: [],
        });
        return;
    }
    const style = (answers.style ?? 'button');
    const panel = await channel.send({
        embeds: [buildEmbed({}, {
                title: 'Verify yourself',
                description: answers.text || 'Press the button below to get access to the rest of the server.',
            })],
        components: [buttonRow(button({
                id: cid.build(NS, 'go'),
                label: style === 'question' ? 'Answer to verify' : 'Verify',
                style: ButtonStyle.Success,
            }))],
    });
    await db.insert(schema.verificationConfigs)
        .values({
        guildId: guild.id,
        channelId: channel.id,
        messageId: panel.id,
        roleId: role.id,
        style,
        description: answers.text || null,
        minAccountAgeDays: Number(answers.age ?? 0),
    })
        .onConflictDoUpdate({
        target: schema.verificationConfigs.guildId,
        set: {
            channelId: channel.id, messageId: panel.id, roleId: role.id, style,
            description: answers.text || null, minAccountAgeDays: Number(answers.age ?? 0),
        },
    });
    const needsQuestion = style === 'question';
    await interaction.editReply({
        embeds: [buildEmbed({}, {
                tone: 'success',
                title: 'Verification is live',
                description: `Panel posted in ${channel}. Verified members get ${role}.`,
                fields: needsQuestion
                    ? [{
                            name: 'One thing left',
                            value: 'Set the question and answer with `,verification question`, or the button will just let everyone through.',
                        }]
                    : [],
            })],
        components: [],
    });
}
/* --------------------------------------------------------------- handler */
export function registerVerification(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action]) {
            const config = await load(interaction.guildId);
            if (!config) {
                await interaction.reply({
                    content: 'Verification is not set up here any more.',
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }
            const member = interaction.member;
            if (member.roles.cache.has(config.roleId)) {
                await interaction.reply({ content: 'You are already verified.', flags: MessageFlags.Ephemeral });
                return;
            }
            // Age gate runs before anything else, and says how long is left rather
            // than just refusing.
            const ageMs = Date.now() - interaction.user.createdTimestamp;
            const requiredMs = config.minAccountAgeDays * 86_400_000;
            if (requiredMs && ageMs < requiredMs) {
                await interaction.reply({
                    embeds: [buildEmbed({}, {
                            tone: 'danger',
                            title: 'Your account is too new',
                            description: `This server needs accounts to be at least ${config.minAccountAgeDays} days old.\n` +
                                `Yours becomes eligible ${ts(interaction.user.createdTimestamp + requiredMs)}.`,
                        })],
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }
            if (action === 'go' && config.style === 'question' && config.question && !interaction.isModalSubmit()) {
                await interaction.showModal(new ModalBuilder()
                    .setCustomId(cid.build(NS, 'answer'))
                    .setTitle('Verify')
                    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
                    .setCustomId('value')
                    .setLabel(config.question.slice(0, 45))
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true))));
                return;
            }
            if (action === 'answer') {
                const given = interaction.isModalSubmit()
                    ? interaction.fields.getTextInputValue('value').trim().toLowerCase()
                    : '';
                if (given !== (config.answer ?? '').trim().toLowerCase()) {
                    await interaction.reply({
                        embeds: [buildEmbed({}, {
                                tone: 'danger',
                                title: 'That is not the answer',
                                description: 'Read the rules again and press the button to retry.',
                            })],
                        flags: MessageFlags.Ephemeral,
                    });
                    return;
                }
            }
            await grant(interaction, config);
        },
    });
}
async function grant(interaction, config) {
    const member = interaction.member;
    const role = interaction.guild.roles.cache.get(config.roleId);
    if (!role) {
        await interaction.reply({
            content: 'The verified role was deleted. Tell an admin to run setup again.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }
    const added = await member.roles.add(role, 'Verified').then(() => true).catch(() => false);
    if (!added) {
        await interaction.reply({
            embeds: [buildEmbed({}, {
                    tone: 'danger',
                    title: 'Could not give you the role',
                    description: 'Rival is missing permission or sits below that role. An admin needs to fix it.',
                })],
            flags: MessageFlags.Ephemeral,
        });
        return;
    }
    await db.update(schema.verificationConfigs)
        .set({ verifiedCount: sql `${schema.verificationConfigs.verifiedCount} + 1` })
        .where(eq(schema.verificationConfigs.guildId, interaction.guildId))
        .catch(() => undefined);
    await interaction.reply({
        embeds: [buildEmbed({}, {
                tone: 'success',
                title: 'You are in',
                description: `${role} added. Welcome to ${interaction.guild.name}.`,
            })],
        flags: MessageFlags.Ephemeral,
    });
    if (config.logChannelId) {
        const log = interaction.guild.channels.cache.get(config.logChannelId);
        await log?.send({
            embeds: [buildEmbed({}, {
                    tone: 'success',
                    title: 'Member verified',
                    description: `${member} · account made ${ts(interaction.user.createdAt)}`,
                })],
        }).catch(() => undefined);
    }
    logger.debug({ guildId: interaction.guildId, userId: member.id }, 'member verified');
}
const load = async (guildId) => {
    const [row] = await db.select().from(schema.verificationConfigs)
        .where(eq(schema.verificationConfigs.guildId, guildId)).limit(1);
    return row ?? null;
};
/* -------------------------------------------------------------- commands */
export const verification = defineCommand({
    name: 'verification',
    // `verify` is the Roblox verification since 2026-12-04 (modules/roverify).
    aliases: ['verifygate', 'gate'],
    module: 'Utility',
    description: 'Gate the server behind a verify button',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    botPermissions: [PermissionFlagsBits.ManageRoles],
    subcommands: {
        setup: {
            name: 'setup', module: 'Utility',
            description: 'Set up verification in one go',
            usage: 'verification setup <role> [#channel]',
            examples: ['verification setup @Member', 'verification setup @Member #verify'],
            optionHints: {
                role: 'The role people get once they verify',
                channel: 'Where the verify button is posted. Defaults to here',
            },
            botPermissions: [PermissionFlagsBits.ManageRoles, PermissionFlagsBits.SendMessages],
            execute: async (ctx) => {
                const role = await ctx.resolveRole(0);
                const channelId = ctx.args.find((a) => /^<#\d{17,20}>$/.test(a))?.match(/\d{17,20}/)?.[0];
                const channel = (channelId
                    ? await ctx.guild.channels.fetch(channelId).catch(() => null)
                    : ctx.channel);
                if (!channel?.isTextBased())
                    throw new UsageError('That is not a text channel.');
                // The two failures worth catching before anything is written.
                if (ctx.me.roles.highest.comparePositionTo(role) <= 0) {
                    throw new UsageError(`Rival cannot hand out ${role}.`, 'It sits above Rival in Server Settings → Roles. Drag Rival above it and try again.');
                }
                if (!channel.permissionsFor(ctx.me)?.has(PermissionFlagsBits.SendMessages)) {
                    throw new UsageError(`Rival cannot post in ${channel}.`);
                }
                const panel = await channel.send({
                    embeds: [buildEmbed({}, {
                            title: 'Verify yourself',
                            description: 'Press the button below to get access to the rest of the server.',
                        })],
                    components: [buttonRow(button({
                            id: cid.build(NS, 'go'),
                            label: 'Verify',
                            emoji: emoji('check2_green'),
                            style: ButtonStyle.Success,
                        }))],
                });
                await db.insert(schema.verificationConfigs)
                    .values({
                    guildId: ctx.guild.id,
                    channelId: channel.id,
                    roleId: role.id,
                    messageId: panel.id,
                    style: 'button',
                })
                    .onConflictDoUpdate({
                    target: schema.verificationConfigs.guildId,
                    set: { channelId: channel.id, roleId: role.id, messageId: panel.id },
                });
                return ctx.ok(`Verification is live in ${channel}. Anyone who presses the button gets ${role}.`);
            },
        },
        question: {
            name: 'question', module: 'Utility',
            description: 'Set the question and its answer',
            usage: 'verification question <question> | <answer>',
            examples: ['verification question What colour is the sky? | blue'],
            execute: async (ctx) => {
                const [question, answer] = ctx.rest().split('|').map((s) => s.trim());
                if (!question || !answer) {
                    throw new UsageError('Give the question and the answer, split by a `|`.', 'Example: `,verification question What is rule 3? | no self promo`');
                }
                const updated = await db.update(schema.verificationConfigs)
                    .set({ question, answer, style: 'question' })
                    .where(eq(schema.verificationConfigs.guildId, ctx.guild.id))
                    .returning();
                if (!updated.length)
                    throw new UsageError('Run `,verification setup` first.');
                return ctx.ok(`Members now have to answer: **${question}**`);
            },
        },
        logs: {
            name: 'logs', module: 'Utility',
            description: 'Log every verification to a channel',
            usage: 'verification logs <#channel|off>',
            execute: async (ctx) => {
                const raw = ctx.args[0];
                const off = !raw || ['off', 'none'].includes(raw.toLowerCase());
                const id = raw?.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw ?? '') ? raw : null);
                if (!off && !id)
                    throw new UsageError('Mention a channel, or say `off`.');
                const updated = await db.update(schema.verificationConfigs)
                    .set({ logChannelId: off ? null : id })
                    .where(eq(schema.verificationConfigs.guildId, ctx.guild.id))
                    .returning();
                if (!updated.length)
                    throw new UsageError('Run `,verification setup` first.');
                return ctx.ok(off ? 'Verification logging off.' : `Logging verifications to <#${id}>.`);
            },
        },
        stats: {
            name: 'stats', aliases: ['config'], module: 'Utility',
            description: 'Show the current verification setup',
            execute: async (ctx) => {
                const config = await load(ctx.guild.id);
                if (!config)
                    return ctx.warn('Verification is not set up. Run `,verification setup`.');
                return ctx.send({
                    title: 'Verification',
                    fields: [
                        { name: 'Panel', value: `<#${config.channelId}>`, inline: true },
                        { name: 'Role', value: `<@&${config.roleId}>`, inline: true },
                        { name: 'Style', value: config.style.replace('_', ' '), inline: true },
                        { name: 'Minimum age', value: config.minAccountAgeDays ? `${config.minAccountAgeDays} days` : 'None', inline: true },
                        { name: 'Verified', value: String(config.verifiedCount), inline: true },
                        { name: 'Logs', value: config.logChannelId ? `<#${config.logChannelId}>` : 'Off', inline: true },
                    ],
                });
            },
        },
        reset: {
            name: 'reset', aliases: ['disable'], module: 'Utility',
            description: 'Turn verification off',
            execute: async (ctx) => {
                const removed = await db.delete(schema.verificationConfigs)
                    .where(eq(schema.verificationConfigs.guildId, ctx.guild.id)).returning();
                if (!removed.length)
                    throw new UsageError('Verification was not set up.');
                return ctx.ok('Verification is off. The panel message is still there — delete it yourself.');
            },
        },
    },
});
//# sourceMappingURL=verification.js.map