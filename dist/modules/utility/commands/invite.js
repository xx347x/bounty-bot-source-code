/**
 * Invite links.
 *
 * Two of them, because they do different jobs: one adds Bounty to a server,
 * the other joins the support server. People conflate them constantly, so
 * both are labelled plainly rather than left as bare URLs.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
const ADD_URL = process.env.INVITE_URL
    ?? 'https://discord.com/oauth2/authorize?client_id=1551012019828691006';
const SUPPORT_URL = process.env.SUPPORT_INVITE_URL ?? 'https://discord.gg/yvNUk6tEHa';
const SITE = (process.env.PUBLIC_URL || 'https://rival.cx').replace(/\/+$/, '');
const SERVER = 'https://discord.gg/rivalbot';
// One short line and four buttons (hesis, 2026-12-05, with another bot's invite as the example).
export const invite = defineCommand({
    name: 'invite',
    aliases: ['add', 'addbot', 'links'],
    module: 'Utility',
    dmSafe: true,
    description: 'Add rival to your server, or join the support server',
    execute: async (ctx) => ctx.send({
        description: `Want rival in your server too? It's **free**: press **Add me** below.`,
        components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Add me').setURL(ADD_URL),
            new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Dashboard').setURL(`${SITE}/dashboard`),
            new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Commands').setURL(`${SITE}/commands`),
            new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Support').setURL(SERVER))],
    }),
});
//# sourceMappingURL=invite.js.map
