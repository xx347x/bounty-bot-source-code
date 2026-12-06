/**
 * Right-click commands (Apps › …).
 *
 * Discord keeps these apart from slash commands: an application may have 100 slash commands plus
 * a handful of message commands and user commands, so adding one here costs none of the 100.
 * Each is offered wherever bounty is, on a server or on someone's own account.
 *
 * A menu is { name, type: 'message' | 'user', execute(interaction, client) }. `execute` must
 * answer the interaction itself (a reply or a pop-up) within three seconds.
 */
import { ApplicationCommandType, MessageFlags } from 'discord.js';
import { emoji } from './emoji.js';
import { describeError, isExpiredInteraction } from './errors.js';
import { mayUseBounty, gateText } from './gate.js';
import { logger } from './logger.js';

const menus = new Map();

export function addContextMenu(menu) {
    if (menus.has(menu.name))
        throw new Error(`Context menu "${menu.name}" is already registered`);
    menus.set(menu.name, menu);
}

/** What goes to Discord alongside the slash commands. */
export const contextMenuPayload = () => [...menus.values()].map((m) => ({
    type: m.type === 'user' ? ApplicationCommandType.User : ApplicationCommandType.Message,
    name: m.name,
    integration_types: [0, 1],
    contexts: [0, 1, 2],
}));

export function registerContextMenus(client) {
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.isContextMenuCommand())
            return;
        const menu = menus.get(interaction.commandName);
        if (!menu) {
            await interaction.reply({ content: 'That command is no longer available.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
            return;
        }
        // Members-only, like every other command.
        if (!(await mayUseBounty(client, interaction.user.id))) {
            await interaction.reply({ content: gateText(), flags: MessageFlags.Ephemeral }).catch(() => undefined);
            return;
        }
        try {
            await menu.execute(interaction, client);
            client.usage?.note(interaction.user.id, menu.name);
        }
        catch (err) {
            if (isExpiredInteraction(err))
                return;
            const described = describeError(err);
            if (described.internal)
                logger.error({ err, traceId: described.traceId, menu: menu.name }, 'context menu error');
            const payload = {
                content: [
                    `${emoji(described.tone === 'danger' ? 'cross2_red' : 'warn2_amber')} **${described.heading}** — ${described.message}`,
                    described.hint ? `-# ${described.hint}` : null,
                    described.traceId ? `-# trace \`${described.traceId}\`` : null,
                ].filter(Boolean).join('\n'),
                flags: MessageFlags.Ephemeral,
            };
            await (interaction.deferred || interaction.replied ? interaction.followUp(payload) : interaction.reply(payload)).catch(() => undefined);
        }
    });
}
