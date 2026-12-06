/**
 * Which look a server picked for bounty's replies: `cards` (Components V2, the default) or `embeds`
 * (classic Discord embeds). Set with `customise cards` or the dashboard; stored in `guilds.card_style`.
 *
 * The message hook in v2.js runs synchronously, so it can't ask the database. This keeps the few servers
 * that chose embeds in memory (with their embed colour, which classic embeds use as their side colour) and
 * is filled at startup and after every change (../modules/utility/cardstyle-store.js). Nothing here touches the database,
 * so v2.js can import it without pulling the database in before it starts.
 */
/** guild id → its embed colour as a number (or null) */
const classic = new Map();

export const CARD_STYLES = ['cards', 'embeds'];
export const isClassic = (guildId) => Boolean(guildId) && classic.has(guildId);
export const classicColour = (guildId) => classic.get(guildId) ?? null;

const parseColour = (hex) => (typeof hex === 'string' && /^[0-9a-f]{6}$/i.test(hex) ? parseInt(hex, 16) : null);
/** Records a server's choice. `colour` is the stored hex without '#'. */
export function rememberCardStyle(guildId, style, colour) {
    if (style === 'embeds')
        classic.set(guildId, parseColour(colour));
    else
        classic.delete(guildId);
}
export function resetCardStyles(rows) {
    classic.clear();
    for (const r of rows)
        rememberCardStyle(r.id, r.style, r.colour);
}
