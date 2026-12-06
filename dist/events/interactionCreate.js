/**
 * Component router.
 *
 * The hard part of interactions is not routing, it is the 3-second
 * acknowledgement window and the 15-minute token lifetime. Panels posted
 * weeks ago still get clicked, so every failure path here assumes the token
 * may already be dead and never throws on top of a dead token.
 */
import { Events, MessageFlags } from 'discord.js';
import { cid } from '../core/client.js';
import { emoji } from '../core/emoji.js';
import { describeError, isExpiredInteraction } from '../core/errors.js';
import { getGuildConfig, getUserConfig } from '../db/index.js';
import { logger } from '../core/logger.js';
import { mayUseBounty, gateText } from '../core/gate.js';
export function registerInteractionRouter(client) {
    client.on(Events.InteractionCreate, async (interaction) => {
        if (interaction.isAutocomplete())
            return;
        // Every kind of select menu: wizards ask for channels and roles too.
        const supported = interaction.isButton() || interaction.isAnySelectMenu() || interaction.isModalSubmit();
        if (!supported)
            return;
        const component = interaction;
        const parsed = cid.parse(interaction.customId);
        // Not ours — another bot's component or a legacy id from before the codec.
        if (!parsed)
            return;
        const handler = client.components.get(parsed.namespace);
        /**
         * A server bounty is not in (someone using their own install there) sends neither the
         * server nor the channel, and most panels need one of them. The personal ones (usage, AI
         * settings, saved messages, to-do, reminders, the site check) need neither and say so with
         * `anywhere`, so their buttons keep working wherever the card was posted.
         */
        if (!interaction.inCachedGuild() && !interaction.channel?.isDMBased() && !handler?.anywhere)
            return;
        if (!handler) {
            await respondDead(component, 'That control is no longer supported.');
            return;
        }
        // Members-only: buttons and menus on a message in someone else's server are gated too.
        if (!(await mayUseBounty(client, interaction.user.id))) {
            await interaction.reply({ content: gateText(), flags: MessageFlags.Ephemeral }).catch(() => undefined);
            return;
        }
        try {
            await handler.execute(component, [parsed.action, ...parsed.args]);
        }
        catch (err) {
            if (isExpiredInteraction(err)) {
                // Nothing to say and nowhere to say it. Discord already closed the door.
                logger.debug({ customId: interaction.customId }, 'interaction expired mid-handler');
                return;
            }
            await reportInteractionError(component, err);
        }
    });
}
/**
 * Sends an ephemeral error without assuming the interaction state. Handlers
 * may have deferred, replied, or done nothing at all before throwing.
 */
async function reportInteractionError(interaction, err) {
    const described = describeError(err);
    if (described.internal) {
        logger.error({
            err, traceId: described.traceId,
            customId: interaction.customId, guildId: interaction.guildId,
        }, 'interaction error');
    }
    const [guildConfig, userConfig] = await Promise.all([
        getGuildConfig(interaction.guildId).catch(() => null),
        getUserConfig(interaction.user.id).catch(() => null),
    ]);
    // Plain text, same as the prefix path: a correction should read as a
    // remark, not as a boxed announcement.
    const icon = described.tone === 'danger' ? emoji('cross2_red') : emoji('warn2_amber');
    const payload = {
        content: [
            `${icon} **${described.heading}** — ${described.message}`,
            described.hint ? `-# ${described.hint}` : null,
            described.traceId ? `-# trace \`${described.traceId}\`` : null,
        ].filter(Boolean).join('\n'),
        flags: MessageFlags.Ephemeral,
    };
    try {
        if (interaction.deferred || interaction.replied) {
            await interaction.followUp(payload);
        }
        else {
            await interaction.reply(payload);
        }
    }
    catch {
        // Second failure means the token is gone. Stop.
    }
}
async function respondDead(interaction, message) {
    await interaction.reply({ content: message, flags: MessageFlags.Ephemeral }).catch(() => undefined);
}
//# sourceMappingURL=interactionCreate.js.map