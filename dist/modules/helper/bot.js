/**
 * NOT USED ANY MORE: the helper now runs as bounty itself (index.js starts HelperEngine on bounty's
 * client and `,helper` sets it up). Kept only so an older copy extracted over this one does not break.
 *
 * The helper as its own Discord bot.
 *
 * It runs inside bounty's process (one host, one `npm start`) but logs in with its
 * own token, so it has its own name, avatar and "APP" tag, like greed Helper. It
 * reads bounty's command list and live status, and shares bounty's database and AI keys.
 *
 * .env:
 *   HELPER_TOKEN=   the helper application's bot token (Developer Portal → New Application → Bot).
 *                   Turn on "Message Content Intent" for it there. Not set = no helper.
 *   HELPER_STATUS=  optional status text, default "Watching the support forum".
 *
 * Its only command is /helper (developers only): settings, test, handoff, handback, reset.
 */
import { ActivityType, Client, Events, GatewayIntentBits, MessageFlags, Partials, PermissionsBitField } from 'discord.js';
import { cid } from '../../core/client.js';
import { logger } from '../../core/logger.js';
import { describeError, isExpiredInteraction } from '../../core/errors.js';
import { HelperEngine } from './engine.js';
import { registerHelperPanel } from './panel.js';
import { handleSlash, SLASH_COMMANDS } from './slash.js';

/** What the helper needs in the forums; used for the invite link it logs. */
const INVITE_PERMISSIONS = new PermissionsBitField([
    'ViewChannel', 'SendMessages', 'SendMessagesInThreads', 'ManageThreads', 'ReadMessageHistory', 'EmbedLinks', 'AttachFiles', 'UseExternalEmojis',
]).bitfield;

export class HelperClient extends Client {
    components = new Map();

    constructor() {
        super({
            intents: GatewayIntentBits.Guilds | GatewayIntentBits.GuildMessages | GatewayIntentBits.MessageContent,
            partials: [Partials.Channel],
            allowedMentions: { parse: [], repliedUser: false },
        });
    }

    registerComponent(handler) {
        if (this.components.has(handler.namespace))
            throw new Error(`Component namespace "${handler.namespace}" is already claimed`);
        this.components.set(handler.namespace, handler);
    }
}

async function failed(interaction, err) {
    if (isExpiredInteraction(err))
        return;
    const described = describeError(err);
    if (described?.internal !== false)
        logger.error({ err }, 'helper bot: interaction failed');
    const content = described?.message && described.internal === false ? described.message : 'Something went wrong. It has been logged.';
    const body = { content, flags: MessageFlags.Ephemeral, plain: true };
    await (interaction.deferred || interaction.replied ? interaction.followUp(body) : interaction.reply(body)).catch(() => undefined);
}

/** Logs the helper in. Returns the client, or null when HELPER_TOKEN is not set. */
export async function startHelperBot(bounty) {
    const token = process.env.HELPER_TOKEN?.trim();
    if (!token) {
        logger.info('HELPER_TOKEN is not set, so the support helper bot is off');
        return null;
    }
    if (token === process.env.DISCORD_TOKEN?.trim()) {
        logger.warn('HELPER_TOKEN is the same as DISCORD_TOKEN. The helper needs its own application and token; it is off until that is fixed.');
        return null;
    }
    const client = new HelperClient();
    const engine = new HelperEngine(client, bounty);
    engine.attach();
    client.engine = engine;
    registerHelperPanel(client, bounty);

    client.on(Events.InteractionCreate, async (interaction) => {
        try {
            if (interaction.isChatInputCommand())
                return await handleSlash(interaction, { client, bounty, engine });
            if (!(interaction.isButton() || interaction.isAnySelectMenu() || interaction.isModalSubmit()))
                return undefined;
            const parsed = cid.parse(interaction.customId);
            const handler = parsed && client.components.get(parsed.namespace);
            if (!handler)
                return await interaction.reply({ content: 'That control is no longer supported.', flags: MessageFlags.Ephemeral, plain: true });
            return await handler.execute(interaction, [parsed.action, ...parsed.args]);
        }
        catch (err) {
            return failed(interaction, err);
        }
    });

    client.on(Events.Error, (err) => logger.error({ err }, 'helper bot error'));
    client.on('invalidated', () => logger.error('helper bot session invalidated; it is offline until rival restarts'));

    client.once(Events.ClientReady, async (ready) => {
        ready.user.setPresence({ activities: [{ name: process.env.HELPER_STATUS?.trim() || 'Watching the support forum', type: ActivityType.Custom }] });
        try {
            await ready.application.commands.set(SLASH_COMMANDS);
        }
        catch (err) {
            logger.warn({ err: err?.message }, 'helper bot: could not register /helper');
        }
        logger.info({ user: ready.user.tag, guilds: ready.guilds.cache.size }, 'helper bot online');
        if (!ready.guilds.cache.size) {
            logger.warn(`The helper bot is not in any server yet. Invite it: https://discord.com/oauth2/authorize?client_id=${ready.user.id}&scope=bot+applications.commands&permissions=${INVITE_PERMISSIONS}`);
        }
    });

    try {
        await client.login(token);
    }
    catch (err) {
        const message = String(err?.message ?? err);
        if (/disallowed intents/i.test(message))
            logger.error('Helper bot: turn on "Message Content Intent" for the helper application (Developer Portal → your helper app → Bot → Privileged Gateway Intents), then restart.');
        else if (/token/i.test(message))
            logger.error('Helper bot: HELPER_TOKEN was refused by Discord. Reset the token in the Developer Portal and paste the new one into .env.');
        else
            logger.error({ err }, 'helper bot could not log in');
        // bounty keeps running either way.
        client.destroy();
        return null;
    }
    return client;
}

export const helperInviteUrl = (clientId) => `https://discord.com/oauth2/authorize?client_id=${clientId}&scope=bot+applications.commands&permissions=${INVITE_PERMISSIONS}`;
