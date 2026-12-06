/**
 * Premium extras.
 *
 * Every command in bounty is free. What Premium buys is the extra on top of a command: another look,
 * your own colours, a bigger limit, a faster timer. Each extra is one line in the table below, and the
 * command that offers it asks `hasExtra` (carry on quietly without it) or `needExtra` (stop and show
 * the Premium card).
 *
 * To make an extra free for everyone, set its `on` to false. Nothing else has to change.
 *
 * Premium counts when the person has it, or when the server they are in has it switched on.
 */
import { HandledError } from './errors.js';
import { premiumOf, premiumOnlyReply } from './premiumgate.js';
import { premiumOff } from './premium.js';

export const EXTRAS = {
    'stats.layouts': { on: true, label: 'Stats layouts', what: 'the Compact, Avatars, Podium, Bars, Midnight and Light looks for /server stats' },
    'greet.cardstyle': { on: true, label: 'Card colours and backgrounds', what: 'your own colour and background picture on welcome, goodbye and boost cards' },
    'telegram.extras': { on: true, label: 'Telegram extras', what: 'bubble colours, the phone keyboard and a typed draft on fake Telegram chats' },
    // Free since 2026-11-22 (hesis): everything about how bounty looks in a server is free.
    'namestyle.effects': { on: false, label: 'Name effects', what: "Discord's Gradient, Neon, Toon, Pop, Glow, Prism and Gummy effects on rival's name" },
    'namestyle.presets': { on: false, label: 'Bot name styles', what: 'holographic and named gradient styles on rival\'s name, and the drawn preview of how rival looks here' },
    'pro.full': { on: true, label: 'Full exports', what: 'sticker packs, transcripts up to 2,000 messages and member lists of any size in /pro' },
    'eco.boost': { on: true, label: 'Premium coin boost', what: '25% more coins from daily, work and crime' },
    'autopost.fast': { on: true, label: 'Faster auto-posting', what: 'up to 10 pfp and banner channels each, posting as often as every minute' },
};

/** Is this extra behind Premium at all? (An unknown key is treated as locked, so a typo never gives something away.) */
export const extraLocked = (key) => EXTRAS[key]?.on !== false;

/** May whoever ran this command use the extra? */
export async function hasExtra(ctx, key) {
    if (!extraLocked(key))
        return true;
    return (await ctx.premium()).any;
}

/** hasExtra for a button, menu or form. */
export async function interactionHasExtra(interaction, key) {
    if (!extraLocked(key))
        return true;
    return (await premiumOf(interaction.user?.id, interaction.guildId ?? null)).any;
}

/** hasExtra by ids, for code with neither a command nor a click to hand (a timer, a saved setting). */
export async function idsHaveExtra(userId, guildId, key) {
    if (!extraLocked(key))
        return true;
    return (await premiumOf(userId ?? null, guildId ?? null)).any;
}

/** Stops the command with the Premium card when the person does not have the extra. */
export async function needExtra(ctx, key) {
    if (await hasExtra(ctx, key))
        return;
    const { sendUpsell } = await import('../modules/premium/shop.js');
    await sendUpsell(ctx, '', EXTRAS[key] ?? { label: 'This', what: 'this extra' });
    throw new HandledError('This is a premium extra.');
}

/** The private reply for a locked button or menu choice. */
export const extraReply = (key) => premiumOnlyReply(EXTRAS[key]?.label ?? 'This');

/** One short line for a result that left a locked extra off. */
export const extraNote = (key) => (premiumOff() ? '' : `-# ⭐ ${EXTRAS[key]?.label ?? 'That'} is a Premium extra, so it was left off · \`/premium buy\``);
