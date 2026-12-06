/**
 * The verify panel (hesis, 2026-12-05, with RoWifi's and Bloxlink's as examples: "make it so there's a panel they can
 * post like this"). A message a server posts in its verify channel: its own title, text, colour and picture, with
 * **Link Account** (rival.cx/verify/<server>), **Update Roles** (gives the presser their roles, privately) and, if set,
 * a **Need help?** link.
 *
 * Posted with `binds panel [#channel]` or the dashboard. Changing the text, colour, picture or help link edits the
 * posted one in place. The buttons are rival's own (namespace roverify, action "upd"), handled in
 * commands/roverify.js.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { cid } from '../../core/client.js';
import { loadSettings, saveSettings } from './update.js';

const site = () => (process.env.PUBLIC_URL || 'https://rival.cx').replace(/\/+$/, '');
export const DEFAULT_PANEL = {
    title: 'Verification',
    text: 'Welcome! To get your roles here, link your Roblox account.\n\n'
        + '**1.** Press **Link Account** and sign in with Roblox.\n**2.** Come back and press **Update Roles**.\n\n'
        + 'Already linked? Just press **Update Roles**.',
    color: 'F0B232',
};
export const LIMITS = { title: 256, text: 4000 };
const HEX = /^[0-9a-f]{6}$/i;
export const isLink = (v) => /^https:\/\/[^\s<>]{3,500}$/i.test(String(v ?? ''));

/** A panel's look with the defaults filled in. */
export function panelLook(panel = {}) {
    return {
        title: String(panel.title || DEFAULT_PANEL.title).slice(0, LIMITS.title),
        text: String(panel.text || DEFAULT_PANEL.text).slice(0, LIMITS.text),
        color: HEX.test(panel.color ?? '') ? panel.color.toUpperCase() : DEFAULT_PANEL.color,
        image: isLink(panel.image) ? panel.image : null,
        helpUrl: isLink(panel.helpUrl) ? panel.helpUrl : null,
    };
}
/** The message itself. */
export function panelMessage(guildId, panel) {
    const look = panelLook(panel);
    const embed = new EmbedBuilder().setColor(Number.parseInt(look.color, 16)).setTitle(look.title).setDescription(look.text);
    if (look.image)
        embed.setImage(look.image);
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${site()}/verify/${guildId}`).setLabel('Link Account'),
        new ButtonBuilder().setStyle(ButtonStyle.Primary).setCustomId(cid.build('roverify', 'upd', guildId)).setLabel('Update Roles'),
        ...(look.helpUrl ? [new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(look.helpUrl).setLabel('Need help?')] : []),
    );
    return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}
/** Posts the panel in `channel` and remembers where. Throws with a reason people can read. */
export async function postPanel(guild, channel) {
    if (!channel?.isTextBased?.() || channel.guildId !== guild.id)
        throw new Error('Pick a text channel in this server.');
    const me = guild.members.me;
    const perms = channel.permissionsFor(me);
    if (!perms?.has(['ViewChannel', 'SendMessages', 'EmbedLinks']))
        throw new Error(`rival can't post in #${channel.name}: it needs View Channel, Send Messages and Embed Links there.`);
    const settings = await loadSettings(guild.id);
    const message = await channel.send(panelMessage(guild.id, settings.panel));
    await saveSettings(guild.id, { panel: { ...settings.panel, channelId: channel.id, messageId: message.id } });
    return message;
}
/** Saves new text, colour, picture or help link, and edits the posted panel to match. Returns { panel, edited }. */
export async function changePanel(guild, patch) {
    const settings = await loadSettings(guild.id);
    const panel = { ...settings.panel, ...patch };
    await saveSettings(guild.id, { panel });
    let edited = false;
    if (panel.channelId && panel.messageId) {
        const channel = guild.channels.cache.get(panel.channelId);
        const message = channel?.isTextBased?.() ? await channel.messages.fetch(panel.messageId).catch(() => null) : null;
        if (message?.editable) {
            edited = await message.edit(panelMessage(guild.id, panel)).then(() => true).catch(() => false);
        }
    }
    return { panel, edited };
}
