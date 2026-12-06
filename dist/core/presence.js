/**
 * The bot's own Discord status: online, with a custom status that shows each line whole and moves to the
 * next every ROTATE_MS (5 seconds):
 *
 *     🔗 join .gg/rivalbot for support
 *     🔗 rival.cx | /botinfo
 *     ❓ run /help to see my commands
 *     🔗 .gg/rivalbot
 *
 * Typing it in and out was tried on 2026-11-23 and dropped at hesis's word ("still laggy, no typing"):
 * Discord accepts at most 5 presence updates per 20 seconds per connection (and closes a connection that
 * sends over 120 gateway events a minute), so real letter-by-letter typing can't be done. Do not set
 * ROTATE_MS under 4 seconds.
 *
 * The fourth line was asked for as "🔗 discord.gg/rivalbot". It uses the short .gg/ form because with the
 * full discord.gg address the status did not show at all (2026-11-22): Discord appears to drop a bot's
 * custom status that holds a discord.gg invite.
 *
 * BOT_STATUS_TEXT replaces the lines: one line, or several separated by `||`. `{members}` in a line
 * becomes the total member count across every server.
 */
import { ActivityType } from 'discord.js';
import { logger } from './logger.js';

const DEFAULT_LINES = [
    '🔗 join .gg/rivalbot for support',
    '🔗 rival.cx | /botinfo',
    '❓ run /help to see my commands',
    '🔗 .gg/rivalbot',
];
const LINES = (() => {
    const own = (process.env.BOT_STATUS_TEXT ?? '').split('||').map((l) => l.trim()).filter(Boolean);
    return own.length ? own : DEFAULT_LINES;
})();
/** Custom statuses are capped at 128 characters. */
const MAX_LENGTH = 128;
/** How long each line shows: 12 updates a minute, under Discord's 5 per 20 s. */
const ROTATE_MS = 5_000;
const REASSERT_MS = 10 * 60_000;
/** Which line is showing. Moved on by the loop. */
let turn = 0;

/** Sum of member counts over every server the bot is in. Never negative, never NaN. */
export function totalMembers(client) {
    let total = 0;
    for (const guild of client.guilds.cache.values()) {
        const n = Number(guild.memberCount);
        if (Number.isFinite(n) && n > 0)
            total += n;
    }
    return total;
}

/** The line showing now, filled in. `String(n)` never adds separators, whatever the locale. */
export function statusText(client, at = turn) {
    const line = LINES[((at % LINES.length) + LINES.length) % LINES.length];
    return line.replace('{members}', String(totalMembers(client))).slice(0, MAX_LENGTH);
}
/** Every line, for tests and the logs. */
export const statusLines = () => LINES.slice();

let lastText = null;
let lastSentAt = 0;

function send(client, text, force = false) {
    if (!client.user || !client.isReady?.())
        return;
    const now = Date.now();
    if (!force && text === lastText && now - lastSentAt < REASSERT_MS)
        return;
    lastText = text;
    lastSentAt = now;
    try {
        client.user.setPresence({
            status: 'online',
            activities: [{ name: 'Custom Status', type: ActivityType.Custom, state: text }],
        });
    }
    catch (err) {
        logger.warn({ err }, 'could not update the bot status');
    }
}

let loop = null;

/**
 * Kept for the server join/leave events: the loop already sends the next line every few seconds (with
 * the member count filled in), so a separate update here would only spend the limit.
 */
export function refreshPresence(client) {
    if (!loop && client.user)
        send(client, statusText(client));
}

/** Starts the status. Idempotent; call once at ready. */
export function startPresenceLoop(client) {
    if (loop)
        return;
    send(client, statusText(client), true);
    loop = setInterval(() => {
        if (LINES.length > 1)
            turn = (turn + 1) % LINES.length;
        send(client, statusText(client), true);
    }, ROTATE_MS);
    loop.unref?.();
    logger.info({ lines: LINES.length, everySeconds: ROTATE_MS / 1000 }, 'bot status set');
}
