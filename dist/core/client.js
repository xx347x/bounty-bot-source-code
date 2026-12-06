import { createRequire } from 'node:module';
import { Client, GatewayIntentBits, Options, Partials, } from 'discord.js';
import { CommandRegistry } from './registry.js';
import { logger } from './logger.js';
// Report a mobile connection, so the bot shows the mobile status icon rather
// than the desktop dot. Discord reads the browser property from the gateway
// identify; "Discord Android" is what the app sends. discord.js 14 ignores
// `ws.properties` in the client options, so set the default identify
// properties on the @discordjs/ws copy discord.js itself loads (CommonJS; an
// ESM import would get a separate instance).
const requireFromDiscordJs = createRequire(createRequire(import.meta.url).resolve('discord.js'));
Object.assign(requireFromDiscordJs('@discordjs/ws').DefaultWebSocketManagerOptions.identifyProperties, {
    browser: 'Discord Android',
    device: 'Discord Android',
    os: 'Android',
});
export class BountyClient extends Client {
    commands = new CommandRegistry();
    components = new Map();
    /** Engines are constructed during bootstrap, since each needs the client. */
    voicemaster;
    logging;
    greetings;
    inviteTracking;
    wizards;
    sticky;
    antinuke;
    starboard;
    feeds;
    leveling;
    reactionRoles;
    music;
    honeypot;
    counting;
    activity;
    developerIds;
    constructor() {
        super({
            intents: GatewayIntentBits.Guilds |
                GatewayIntentBits.GuildMembers |
                // Bans, unbans and the audit log as it is written: antinuke, hardban, ban logs and role guard.
                // Not a privileged intent, so nothing to switch on in the developer portal.
                GatewayIntentBits.GuildModeration |
                GatewayIntentBits.GuildMessages |
                GatewayIntentBits.GuildVoiceStates |
                GatewayIntentBits.GuildPresences | // required by ,spotify
                GatewayIntentBits.GuildMessageReactions |
                GatewayIntentBits.MessageContent |
                GatewayIntentBits.DirectMessages,
            partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.GuildMember],
            allowedMentions: { parse: ['users'], repliedUser: false },
            // Cache what the bot reads constantly, drop what it does not. Message
            // cache stays small because snipes live in Redis, not memory.
            makeCache: Options.cacheWithLimits({
                ...Options.DefaultMakeCacheSettings,
                MessageManager: 50,
                PresenceManager: 0,
                ReactionManager: 0,
                GuildMemberManager: { maxSize: 200, keepOverLimit: (m) => m.id === m.client.user.id },
            }),
            sweepers: {
                ...Options.DefaultSweeperSettings,
                messages: { interval: 300, lifetime: 900 },
            },
        });
        // Every engine listens for messages and for ready (13 and 11 of them): more than Node's default of 10 is the
        // design here, not a leak, and the warning it printed at every start read like one.
        this.setMaxListeners(40);
        this.developerIds = new Set((process.env.DEVELOPER_IDS ?? '').split(',').filter(Boolean));
    }
    isDeveloper(userId) {
        return this.developerIds.has(userId);
    }
    registerComponent(handler) {
        if (this.components.has(handler.namespace)) {
            throw new Error(`Component namespace "${handler.namespace}" is already claimed`);
        }
        this.components.set(handler.namespace, handler);
        logger.debug({ namespace: handler.namespace }, 'component handler registered');
    }
}
/* ------------------------------------------------------ custom id codec */
/**
 * Custom ids are `bounty:<namespace>:<action>[:arg...]`, capped at Discord's
 * 100 characters. Arguments are positional and never contain a colon — ids
 * carry references (a channel id, a giveaway id), never payloads.
 */
export const cid = {
    build(namespace, action, ...args) {
        const id = ['bounty', namespace, action, ...args.map(String)].join(':');
        if (id.length > 100)
            throw new Error(`custom id too long (${id.length}): ${id}`);
        return id;
    },
    parse(customId) {
        if (!customId.startsWith('bounty:'))
            return null;
        const [, namespace, action, ...args] = customId.split(':');
        if (!namespace || !action)
            return null;
        return { namespace, action, args };
    },
};
//# sourceMappingURL=client.js.map