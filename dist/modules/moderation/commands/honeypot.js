/**
 * Honeypot.
 *
 * A bait channel that legitimate members have no reason to post in — locked,
 * clearly labelled do-not-post. Anyone who does is almost always a self-bot or
 * a raider scraping every channel, so they get punished automatically and the
 * catch is counted.
 *
 * Two safety rails, because a honeypot that bans the wrong person is worse
 * than no honeypot:
 *  - Staff (anyone with Manage Messages) and the server owner are never
 *    caught, so an admin testing the channel does not ban themselves.
 *  - Bounty refuses to act on anyone it cannot outrank, and logs why.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, Events, MessageFlags, PermissionFlagsBits, } from 'discord.js';
import { eq, sql } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { buildEmbed, card, statBlock, statPlain, ts } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { forget, remember, TTL } from '../../../core/cache.js';
import { db, schema } from '../../../db/index.js';
import { logger } from '../../../core/logger.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../../../core/emoji.js';
/** Component namespace for the honeypot card's buttons. */
const NS = 'hpot';
/** Buttons on the counter card. */
export function registerHoneypotButtons(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action]) {
            if (!interaction.isButton())
                return;
            const [config] = await db.select().from(schema.honeypotConfigs)
                .where(eq(schema.honeypotConfigs.guildId, interaction.guildId)).limit(1);
            if (!config) {
                await interaction.reply({ content: 'No honeypot set up.', flags: MessageFlags.Ephemeral });
                return;
            }
            if (action === 'caught') {
                await interaction.reply({
                    content: `${emoji('hammer_red')} The trap has caught **${config.caught.toLocaleString('en-GB')}** `
                        + `${config.caught === 1 ? 'account' : 'accounts'} since it was set up.`,
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }
            if (action === 'toggle') {
                // Only someone who could set it up may switch it off.
                if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
                    await interaction.reply({ content: 'You need Manage Server for that.', flags: MessageFlags.Ephemeral });
                    return;
                }
                await db.update(schema.honeypotConfigs).set({ enabled: !config.enabled })
                    .where(eq(schema.honeypotConfigs.guildId, interaction.guildId));
                await HoneypotEngine.invalidate(interaction.guildId);
                await interaction.reply({
                    content: config.enabled ? 'Honeypot paused.' : 'Honeypot armed.',
                    flags: MessageFlags.Ephemeral,
                });
            }
        },
    });
}
export class HoneypotEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.MessageCreate, (message) => {
            if (!message.inGuild() || message.author.bot)
                return;
            void this.check(message).catch((err) => logger.warn({ err }, 'honeypot check failed'));
        });
    }
    async check(message) {
        const config = await this.config(message.guildId);
        if (!config?.enabled)
            return;
        if (message.channelId !== config.channelId)
            return;
        const member = message.member;
        if (!member)
            return;
        // Never catch staff or the owner. This is the rail that stops an admin
        // testing the channel from banning themselves.
        if (member.id === message.guild.ownerId)
            return;
        if (member.permissions.has(PermissionFlagsBits.ManageMessages))
            return;
        if (member.permissions.has(PermissionFlagsBits.Administrator))
            return;
        // Optional age gate: only spring on accounts newer than N days.
        if (config.minAccountAgeDays) {
            const age = Date.now() - member.user.createdTimestamp;
            if (age >= config.minAccountAgeDays * 86_400_000)
                return;
        }
        if (config.deleteMessage) {
            await message.delete().catch(() => undefined);
        }
        const me = message.guild.members.me;
        const canAct = me.roles.highest.comparePositionTo(member.roles.highest) > 0;
        const reason = 'Honeypot: posted in the trap channel';
        let outcome = 'logged only';
        if (!canAct) {
            outcome = '**could not act** — they outrank Rival';
        }
        else if (config.action === 'ban' && me.permissions.has(PermissionFlagsBits.BanMembers)) {
            outcome = await member.ban({ reason, deleteMessageSeconds: 3600 })
                .then(() => 'banned').catch(() => 'ban failed');
        }
        else if (config.action === 'kick' && me.permissions.has(PermissionFlagsBits.KickMembers)) {
            outcome = await member.kick(reason).then(() => 'kicked').catch(() => 'kick failed');
        }
        else if (config.action === 'timeout') {
            outcome = await member.timeout(7 * 86_400_000, reason)
                .then(() => 'timed out for 7 days').catch(() => 'timeout failed');
        }
        // Count the catch even if the action failed — the trap still fired, and the
        // counter reflects trap hits, which is what the number is for.
        await db.update(schema.honeypotConfigs)
            .set({ caught: sql `${schema.honeypotConfigs.caught} + 1` })
            .where(eq(schema.honeypotConfigs.guildId, message.guildId));
        await this.invalidate(message.guildId);
        logger.info({ guildId: message.guildId, userId: member.id, outcome }, 'honeypot triggered');
        if (config.logChannelId) {
            const log = message.guild.channels.cache.get(config.logChannelId);
            await log?.send({
                embeds: [buildEmbed({}, {
                        tone: 'danger',
                        title: 'Honeypot triggered',
                        description: `${member} posted in the trap channel.`,
                        fields: [
                            { name: 'User', value: `${member.user.tag}\n\`${member.id}\``, inline: true },
                            { name: 'Account age', value: `${Math.floor((Date.now() - member.user.createdTimestamp) / 86_400_000)} days`, inline: true },
                            { name: 'Action', value: outcome, inline: true },
                            { name: 'When', value: ts(Date.now()), inline: true },
                        ],
                    })],
            }).catch(() => undefined);
        }
    }
    async config(guildId) {
        return remember(`bounty:honeypot:${guildId}`, TTL.guildConfig, async () => {
            const [row] = await db.select().from(schema.honeypotConfigs)
                .where(eq(schema.honeypotConfigs.guildId, guildId)).limit(1);
            return row ?? null;
        });
    }
    static invalidate = (guildId) => forget(`bounty:honeypot:${guildId}`);
    invalidate = (guildId) => HoneypotEngine.invalidate(guildId);
}
/* -------------------------------------------------------------- commands */
async function save(ctx, patch) {
    // A setting changed before there is a honeypot has no row to go in (the channel is required), and
    // used to fail as "Something broke". Say what to do instead.
    if (patch.channelId === undefined && !(await ctx.client.honeypot.config(ctx.guild.id)))
        throw new UsageError('There is no honeypot yet.', `Make one first: \`${ctx.guildConfig.prefix}honeypot setup\`.`);
    try {
        await db.insert(schema.honeypotConfigs)
            .values({ guildId: ctx.guild.id, ...patch })
            .onConflictDoUpdate({ target: schema.honeypotConfigs.guildId, set: patch });
    }
    catch (err) {
        // The row went (the server's data was reset) while the cache still remembered it: same answer.
        if ((err?.cause?.code ?? err?.code) !== '23502')
            throw err;
        await HoneypotEngine.invalidate(ctx.guild.id);
        throw new UsageError('There is no honeypot yet.', `Make one first: \`${ctx.guildConfig.prefix}honeypot setup\`.`);
    }
    await HoneypotEngine.invalidate(ctx.guild.id);
}
export const honeypot = defineCommand({
    name: 'honeypot',
    aliases: ['trap', 'hp'],
    module: 'Moderation',
    description: 'A bait channel that auto-bans anyone who posts in it',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    botPermissions: [PermissionFlagsBits.BanMembers, PermissionFlagsBits.ManageChannels],
    subcommands: {
        setup: {
            name: 'setup', module: 'Moderation',
            description: 'Create a honeypot channel automatically',
            execute: async (ctx) => {
                const existing = await ctx.client.honeypot.config(ctx.guild.id);
                if (existing) {
                    throw new UsageError('A honeypot is already set up.', `It is <#${existing.channelId}>. Remove it with \`${ctx.guildConfig.prefix}honeypot remove\` to make a new one.`);
                }
                // A visible, locked channel with a name that says do not post. Real
                // members read the name and leave it; bots that post in everything do not.
                const channel = await ctx.guild.channels.create({
                    name: '🍯-do-not-post-here',
                    topic: 'DO NOT POST IN THIS CHANNEL. Posting here is an automatic ban. This traps bots and raiders.',
                    permissionOverwrites: [
                        {
                            id: ctx.guild.roles.everyone.id,
                            // Everyone can see it (so bots find it) but the name warns humans off.
                            allow: [PermissionFlagsBits.ViewChannel],
                            deny: [PermissionFlagsBits.AddReactions, PermissionFlagsBits.CreatePublicThreads],
                        },
                    ],
                });
                // A pinned warning, so the intent is unmistakable.
                const warning = await channel.send({
                    embeds: [buildEmbed({}, {
                            tone: 'danger',
                            title: `${faIcon('warn2')} Do not post in this channel`,
                            description: 'This is a honeypot. It exists to catch self-bots and raiders.\n\n' +
                                '**Posting a single message here is an automatic ban.**\n' +
                                'There is no reason for a real member to type here. Leave now.',
                        })],
                });
                await warning.pin().catch(() => undefined);
                await save(ctx, { channelId: channel.id, enabled: true, action: 'ban' });
                const missing = ctx.me.permissions.has(PermissionFlagsBits.BanMembers) ? '' :
                    '\n-# Rival is missing **Ban Members**, so it can only log for now.';
                return ctx.ok(`Honeypot is live: ${channel}. Anyone who posts there gets **banned**.${missing}\n` +
                    `Set a log channel with \`${ctx.guildConfig.prefix}honeypot logs #channel\`.`);
            },
        },
        channel: {
            name: 'channel', aliases: ['set'], module: 'Moderation',
            description: 'Use an existing channel as the honeypot',
            usage: 'honeypot channel <#channel>',
            execute: async (ctx) => {
                const id = ctx.args[0]?.match(/\d{17,20}/)?.[0];
                if (!id)
                    throw new UsageError('Mention the channel to turn into a trap.');
                const channel = ctx.guild.channels.cache.get(id);
                if (!channel?.isTextBased())
                    throw new UsageError('That is not a text channel.');
                await save(ctx, { channelId: id, enabled: true });
                return ctx.ok(`<#${id}> is now the honeypot. **Make sure real members have no reason to post there** — ` +
                    'anyone who does gets banned. An empty, clearly-labelled channel works best.');
            },
        },
        action: {
            name: 'action', module: 'Moderation',
            description: 'What happens to anyone caught',
            usage: 'honeypot action <ban|kick|timeout>',
            execute: async (ctx) => {
                const action = ctx.args[0]?.toLowerCase();
                if (!['ban', 'kick', 'timeout'].includes(action ?? '')) {
                    throw new UsageError('Pick `ban`, `kick` or `timeout`.');
                }
                await save(ctx, { action });
                return ctx.ok(`Anyone who trips the honeypot will be **${action === 'timeout' ? 'timed out for 7 days' : action + 'ned'}**.`);
            },
        },
        age: {
            name: 'age', aliases: ['minage'], module: 'Moderation',
            description: 'Only catch accounts newer than N days',
            usage: 'honeypot age <days>',
            examples: ['honeypot age 7'],
            execute: async (ctx) => {
                const days = Number.parseInt(ctx.args[0] ?? '', 10);
                if (Number.isNaN(days) || days < 0 || days > 365)
                    throw new UsageError('Give a number of days, 0 to 365. 0 catches everyone.');
                await save(ctx, { minAccountAgeDays: days });
                return ctx.ok(days
                    ? `Only accounts younger than **${days} days** will be caught. Older ones can post freely.`
                    : 'Everyone who posts in the trap is caught, regardless of account age.');
            },
        },
        logs: {
            name: 'logs', module: 'Moderation',
            description: 'Where catches are reported',
            usage: 'honeypot logs <#channel|off>',
            execute: async (ctx) => {
                const raw = ctx.args[0];
                const off = !raw || ['off', 'none'].includes(raw.toLowerCase());
                const id = raw?.match(/\d{17,20}/)?.[0];
                if (!off && !id)
                    throw new UsageError('Mention a channel, or say `off`.');
                await save(ctx, { logChannelId: off ? null : id });
                return ctx.ok(off ? 'Honeypot logging off.' : `Catches will be logged to <#${id}>.`);
            },
        },
        counter: {
            name: 'counter', aliases: ['stats', 'count'], module: 'Moderation',
            description: 'How many the honeypot has caught',
            userPermissions: [],
            execute: async (ctx) => {
                const config = await ctx.client.honeypot.config(ctx.guild.id);
                if (!config)
                    return ctx.warn(`No honeypot set up. Run \`${ctx.guildConfig.prefix}honeypot setup\`.`);
                return ctx.send(card({
                    sections: [
                        statBlock(`## ${emoji('honeypot_amber')}  Honeypot`, config.enabled
                            ? `${emoji('check2_green')} **Armed** — anyone who posts in the trap is caught.`
                            : `${emoji('warn2_amber')} **Off** — nobody is being caught.`),
                        statBlock(statPlain(emoji('hammer_red'), 'Caught', `**${config.caught.toLocaleString('en-GB')}**`), statPlain(emoji('inbox_blue'), 'Trap channel', `<#${config.channelId}>`), statPlain(emoji('shield2_blue'), 'Action', `\`${config.action}\``), statPlain(emoji('calendar_pink'), 'Age filter', config.minAccountAgeDays ? `accounts under \`${config.minAccountAgeDays}\` days` : 'everyone'), statPlain(emoji('eye_violet'), 'Logs', config.logChannelId ? `<#${config.logChannelId}>` : '`off`')),
                    ],
                    buttons: new ActionRowBuilder().addComponents(new ButtonBuilder()
                        .setCustomId(cid.build(NS, 'caught'))
                        .setLabel(`Caught ${config.caught}`)
                        .setEmoji(emoji('hammer_red'))
                        .setStyle(ButtonStyle.Secondary), new ButtonBuilder()
                        .setCustomId(cid.build(NS, 'toggle'))
                        .setLabel(config.enabled ? 'Pause' : 'Arm')
                        .setStyle(config.enabled ? ButtonStyle.Danger : ButtonStyle.Success)),
                }));
            },
        },
        toggle: {
            name: 'toggle', aliases: ['pause'], module: 'Moderation',
            description: 'Turn the honeypot on or off without losing it',
            execute: async (ctx) => {
                const config = await ctx.client.honeypot.config(ctx.guild.id);
                if (!config)
                    throw new UsageError('No honeypot set up.');
                await save(ctx, { enabled: !config.enabled });
                return ctx.ok(config.enabled ? 'Honeypot paused. Nobody will be caught.' : 'Honeypot armed again.');
            },
        },
        remove: {
            name: 'remove', aliases: ['delete', 'disable'], module: 'Moderation',
            description: 'Remove the honeypot',
            usage: 'honeypot remove [deletechannel]',
            execute: async (ctx) => {
                const config = await ctx.client.honeypot.config(ctx.guild.id);
                if (!config)
                    throw new UsageError('No honeypot set up.');
                // Only delete the channel if explicitly asked — it might be reused.
                if (ctx.args[0]?.toLowerCase() === 'deletechannel') {
                    await ctx.guild.channels.cache.get(config.channelId)?.delete('Honeypot removed').catch(() => undefined);
                }
                await db.delete(schema.honeypotConfigs).where(eq(schema.honeypotConfigs.guildId, ctx.guild.id));
                await HoneypotEngine.invalidate(ctx.guild.id);
                return ctx.ok(`Honeypot removed after catching **${config.caught}**.` +
                    (ctx.args[0]?.toLowerCase() === 'deletechannel' ? ' Channel deleted.' : ' The channel is still there.'));
            },
        },
    },
});
//# sourceMappingURL=honeypot.js.map