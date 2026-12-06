/**
 * Premium extras inside ordinary commands.
 *
 * Premium never adds commands of its own here: it adds more to the ones everybody already uses (longer
 * stats windows, more lookup sites, extra panels). A command asks `await ctx.premium()` (or `premiumOf`
 * from a button handler) and, when the answer is no, may show one small `premiumHint` line so free users
 * know what they are missing, without anything they already had changing.
 *
 * Premium counts when either the person has it or the server has it switched on.
 */
import { isPremiumGuild, isPremiumUser, premiumOff, PREMIUM_OFF_NOTE } from './premium.js';
import { emoji } from './emoji.js';

/** { user, guild, any } for a person, optionally in a server. Never throws: a database hiccup reads as free. */
export async function premiumOf(userId, guildId = null) {
    const [user, guild] = await Promise.all([
        userId ? isPremiumUser(userId).catch(() => false) : false,
        guildId ? isPremiumGuild(guildId).catch(() => false) : false,
    ]);
    return { user, guild, any: user || guild };
}

/** Short for button handlers: is this interaction's person premium here? */
export const interactionPremium = async (interaction) => (await premiumOf(interaction.user?.id, interaction.guildId ?? null)).any;

/** One quiet line under a free result: what Premium would add to this exact command. */
export const premiumHint = (text) => (premiumOff() ? '' : `-# ${emoji('prem_crown')} **Premium** · ${text} · \`/premium buy\``);

/** The ephemeral answer when a free user presses a premium-only control. */
export const premiumOnlyReply = (what) => (premiumOff() ? { content: PREMIUM_OFF_NOTE, flags: 64 } : {
    content: `${emoji('prem_crown')} **${what}** is a rival Premium extra.\n-# Get it with \`/premium buy\` (from £6.99 a month). It works for you everywhere, or for everyone in a premium server.`,
    flags: 64,
});
