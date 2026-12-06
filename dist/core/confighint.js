/**
 * "You can configure this" (hesis, 2026-11-26: "when someone posts something like a gw or ticket that's configurable,
 * make it do a hidden message to them that says 'You can configure this with /config or the button below' which takes
 * them to the config embed of the thing. Not an embed, a message. Make the button gray.").
 *
 * After a slash command that posts something with its own settings has worked, the person who ran it gets a private
 * plain message naming the settings command, with one grey Configure button. The button opens those settings, privately,
 * through the same checks as typing the command (permissions, module switched off, cooldown). Tickets have no single
 * settings panel in Discord, so theirs is a link to the dashboard's Tickets page (Discord draws link buttons grey too).
 *
 * Only slash commands: a typed command can't answer privately, and a public "you can configure this" under every typed
 * giveaway would be noise for everyone else. Only for people who could open the settings, so a giveaway host without
 * Manage Server isn't pointed at a panel that would refuse them.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionsBitField } from 'discord.js';
import { cid } from './client.js';
import { Context } from './command.js';
import { emoji } from './emoji.js';
import { logger } from './logger.js';
import { mayRun, runPipeline } from './middleware.js';

const NS = 'cfghint';

/** What was posted → the command that configures it. */
const PAIRS = {
    'giveaway.start': 'giveaway.config',
    'giveaway.react': 'giveaway.config',
    'giveaway.button': 'giveaway.config',
    'voicemaster.setup': 'voicemaster.config',
    'voicemaster.interface': 'voicemaster.config',
    'apply.panel': 'apply.config',
};
/** Posts whose settings live on the dashboard: path → the dashboard page. */
const DASHBOARD = {
    'ticket.setup': { page: 'tickets', also: '`/ticket title`, `/ticket color`, `/ticket topic` and the rest' },
};
const CONFIGS = new Set(Object.values(PAIRS));

/** `</giveaway config:id>` when Discord has told bounty the command's id, else `/giveaway config` in code. */
let ids = null;
async function mention(client, path) {
    const words = path.split('.');
    const { slashNameFor } = await import('./slash.js');
    const name = slashNameFor(words) ?? words.join(' ');
    try {
        ids ??= await client.application.commands.fetch().then((all) => new Map(all.map((c) => [c.name, c.id])));
    }
    catch {
        ids = null;
    }
    const id = ids?.get(name.split(' ')[0]);
    return id ? `</${name}:${id}>` : `\`/${name}\``;
}

const dashboardUrl = (guildId, page) => `${(process.env.PUBLIC_URL || 'https://rival.cx').replace(/\/+$/, '')}/dashboard/${guildId}/${page}`;

/**
 * Called by the slash handler after a command has run without an error. Sends the note (as the reply when the command
 * gave none, else as a follow-up). Never throws: a missing hint must not turn a working command into an error.
 */
export async function sendConfigHint(ctx, resolved) {
    try {
        const interaction = ctx.interaction;
        if (!interaction || !ctx.guild || !interaction.isChatInputCommand?.())
            return false;
        const path = resolved.path;
        let content;
        let button;
        if (PAIRS[path]) {
            const target = ctx.client.commands.resolve(PAIRS[path].replace(/\./g, ' '));
            if (!target || !(await mayRun(ctx, target)))
                return false;
            content = `You can configure this with ${await mention(ctx.client, PAIRS[path])} or the button below.`;
            button = new ButtonBuilder().setCustomId(cid.build(NS, 'open', PAIRS[path])).setLabel('Configure').setEmoji(emoji('settings')).setStyle(ButtonStyle.Secondary);
        }
        else if (DASHBOARD[path]) {
            if (!ctx.member?.permissions?.has(PermissionsBitField.Flags.ManageGuild))
                return false;
            const d = DASHBOARD[path];
            content = `You can configure this on the dashboard with the button below, or with ${d.also}.`;
            button = new ButtonBuilder().setURL(dashboardUrl(ctx.guild.id, d.page)).setLabel('Configure').setStyle(ButtonStyle.Link);
        }
        else
            return false;
        const body = { content, components: [new ActionRowBuilder().addComponents(button)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
        if (interaction.__pendingDefer)
            await interaction.__pendingDefer;
        if (interaction.replied || interaction.deferred)
            await interaction.followUp(body);
        else
            await interaction.reply(body);
        return true;
    }
    catch (err) {
        logger.warn({ err, path: resolved?.path }, 'could not send the configure hint');
        return false;
    }
}

/** The grey Configure button: opens the settings privately, through the same checks as the typed command. */
export function registerConfigHints(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, path]) {
            if (action !== 'open' || !CONFIGS.has(path) || !interaction.inCachedGuild?.())
                return;
            const resolved = client.commands.resolve(path.replace(/\./g, ' '));
            if (!resolved?.command?.execute)
                return interaction.reply({ content: 'Those settings are not available any more.', flags: MessageFlags.Ephemeral });
            const { getGuildConfig, getUserConfig } = await import('../db/index.js');
            const [guildConfig, userConfig] = await Promise.all([getGuildConfig(interaction.guildId), getUserConfig(interaction.user.id)]);
            const ctx = new Context(client, interaction, [], resolved.path, guildConfig, userConfig);
            // The settings open where only this person sees them, like the note the button sits on.
            Object.defineProperty(ctx, 'privately', { value: true });
            try {
                await runPipeline(ctx, resolved);
                await resolved.command.execute(ctx);
            }
            catch (err) {
                const { reportError } = await import('../events/messageCreate.js');
                await reportError(ctx, err, resolved.path);
            }
        },
    });
}
