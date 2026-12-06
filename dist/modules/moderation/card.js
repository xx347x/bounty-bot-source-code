/**
 * The receipt every moderation action replies with.
 *
 * One layout for ban, kick, timeout, warn, jail and the rest: the person's
 * avatar beside their name and ID, the reason, anything specific to the
 * action (duration, roles saved, warning count), and the case number. The
 * Components V2 layer turns it into the usual clear card.
 */
import { emoji } from '../../core/emoji.js';

/**
 * @param ctx      command context
 * @param opts.verb      "Banned", "Timed out", …
 * @param opts.icon      icon name from assets/icons
 * @param opts.user      the User (not the member)
 * @param opts.reason    text or null
 * @param opts.caseNumber case number, when there is one
 * @param opts.fields    extra { name, value, inline } rows
 * @param opts.note      small line at the bottom
 */
export function modCard(ctx, { verb, icon, user, reason, caseNumber, fields = [], note }) {
    const name = user.globalName ?? user.username ?? user.tag ?? 'Unknown user';
    return ctx.send({
        title: `${emoji(icon)} ${verb} ${name}`,
        thumbnail: user.displayAvatarURL?.({ size: 128 }),
        description: `${user} · \`${user.id}\``,
        fields: [
            { name: 'Reason', value: reason || 'No reason given' },
            ...fields,
            ...(caseNumber ? [{ name: 'Case', value: `#${caseNumber}`, inline: true }] : []),
            { name: 'Moderator', value: `${ctx.author}`, inline: true },
        ],
        footer: note,
        timestamp: false,
    });
}
