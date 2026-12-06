/**
 * Hidden notes for typed commands (hesis, 2026-11-28: "instead of DM'ing someone to check usage it sends a hidden
 * message in that chat").
 *
 * Discord only lets a bot send a message one person can see ("Only you can see this") in answer to a slash command
 * or a button press, never in answer to a typed message. So a typed command whose answer is for one person (an error
 * note such as "Check the usage", or a personal panel) gets a short reply in the chat with a button:
 *
 *   ⚠ Check the usage                           (amber stripe for a warning, red for a failure)
 *   -# Only @them can open this.
 *   [ Show me ]
 *
 * Pressing it shows the whole note to that person alone, as a hidden message right there, and the short reply is
 * deleted. Anyone else who presses it is told it is not theirs. Nobody pressing it: the reply deletes itself after
 * two minutes. Until then the note is kept in memory only (a restart forgets it, and the button then says so).
 * These used to go to the person's DMs, with a cross on their message when their DMs were closed.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { randomBytes } from 'node:crypto';
import { cid } from './client.js';
import { emoji } from './emoji.js';
import { logger } from './logger.js';
import { STATUS_ACCENT, toV2 } from './v2.js';

const NS = 'peek';
/** How long the short reply stays when nobody presses its button. */
export const PEEK_LIFE = 2 * 60_000;
/** token → { userId, body, message, timer } */
const notes = new Map();

const icons = { danger: 'cross2_red', warn: 'warn2_amber', success: 'check2_green' };

/**
 * Replies to `message` (a typed command in a server) with the short note and its button, keeping `body` (message
 * options: the whole note) for its author. `title` is the short reply's bold line; `tone` its icon and stripe
 * ('danger', 'warn', 'success', or null for none). Resolves to the short reply, or null when it could not be sent.
 */
export async function replyHidden(message, { title, tone = null, body }) {
    const token = randomBytes(6).toString('base64url');
    const icon = icons[tone] ? `${emoji(icons[tone])} ` : '';
    const card = new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${icon}**${title}**\n-# Only <@${message.author.id}> can open this.`))
        .addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(cid.build(NS, 'open', token)).setStyle(ButtonStyle.Secondary).setLabel('Show me')));
    if (STATUS_ACCENT[tone] !== undefined)
        card.setAccentColor(STATUS_ACCENT[tone]);
    const sent = await message.reply({
        components: [card], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [], repliedUser: false },
    }).catch((err) => {
        logger.debug({ err: err?.message, channelId: message.channelId }, 'hidden note: could not reply');
        return null;
    });
    if (!sent)
        return null;
    const timer = setTimeout(() => forget(token, true), PEEK_LIFE);
    timer.unref?.();
    notes.set(token, { userId: message.author.id, body, message: sent, timer });
    return sent;
}

function forget(token, deleteReply) {
    const note = notes.get(token);
    if (!note)
        return null;
    notes.delete(token);
    clearTimeout(note.timer);
    if (deleteReply)
        void note.message.delete().catch(() => undefined);
    return note;
}

/** The note as a hidden reply: a card when it is one, else its text made into a card (as every reply is). */
const hidden = (body) => {
    const v2 = toV2({ allowedMentions: { parse: [] }, ...body });
    return { ...v2, flags: Number(v2.flags ?? 0) | Number(MessageFlags.Ephemeral) };
};

/** The button. Registered once at start-up (index.js). */
export function registerHiddenNotes(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, token]) {
            if (!interaction.isButton() || action !== 'open')
                return;
            const note = notes.get(token);
            if (!note) {
                // A restart or the two minutes passed: the reply is about to go (or already went) anyway.
                await interaction.message?.delete().catch(() => undefined);
                return interaction.reply({ content: 'That note is gone. Run the command again to see it.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
            }
            if (interaction.user.id !== note.userId) {
                return interaction.reply({ content: `${emoji('lock')} That is for <@${note.userId}>, about their command.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => undefined);
            }
            forget(token, false);
            await interaction.reply(hidden(note.body));
            // Seen: the short reply has done its job.
            await note.message.delete().catch(() => undefined);
        },
    });
}
