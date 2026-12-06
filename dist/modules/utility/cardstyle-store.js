/**
 * Reads and saves a server's card style (`cards` or `embeds`, see core/cardstyle.js), keeping the in-memory copy
 * the message hook uses in step with the database.
 */
import { eq } from 'drizzle-orm';
import { db, schema, invalidateGuild } from '../../db/index.js';
import { rememberCardStyle, resetCardStyles } from '../../core/cardstyle.js';
import { logger } from '../../core/logger.js';

/** At startup: every server that chose classic embeds. */
export async function loadCardStyles() {
    try {
        const rows = await db.select({ id: schema.guilds.id, style: schema.guilds.cardStyle, colour: schema.guilds.embedColor })
            .from(schema.guilds).where(eq(schema.guilds.cardStyle, 'embeds'));
        resetCardStyles(rows);
        logger.info({ embeds: rows.length }, 'card styles loaded');
    }
    catch (err) {
        logger.warn({ err }, 'could not load card styles; every server shows cards until it is set again');
    }
}

/** After the dashboard saves a server's settings (the style or the colour may have changed). */
export async function refreshCardStyle(guildId) {
    const [row] = await db.select({ style: schema.guilds.cardStyle, colour: schema.guilds.embedColor })
        .from(schema.guilds).where(eq(schema.guilds.id, guildId)).limit(1).catch(() => []);
    if (row)
        rememberCardStyle(guildId, row.style, row.colour);
}

export async function saveCardStyle(guildId, style) {
    const [row] = await db.insert(schema.guilds).values({ id: guildId, cardStyle: style })
        .onConflictDoUpdate({ target: schema.guilds.id, set: { cardStyle: style, updatedAt: new Date() } })
        .returning({ colour: schema.guilds.embedColor });
    rememberCardStyle(guildId, style, row?.colour);
    await invalidateGuild(guildId);
}
