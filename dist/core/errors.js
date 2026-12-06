/**
 * One error vocabulary for the whole bot.
 *
 * Rules:
 *  - Anything thrown inside a command or component handler is caught by the
 *    dispatcher and rendered through `describeError`.
 *  - A `BountyError` is safe to show a user. Anything else is logged with a
 *    trace id and the user sees a generic line — stack traces never reach chat.
 */
import { DiscordAPIError, HTTPError, PermissionsBitField, RESTJSONErrorCodes } from 'discord.js';
import { humanDuration } from './branding.js';
import { isDatabaseOutage } from './outage.js';
export class BountyError extends Error {
    /** A concrete next step. Errors are never vague about what to do. */
    hint;
    constructor(message, hint) {
        super(forPeople(message));
        this.name = new.target.name;
        this.hint = backstage(hint) ? undefined : hint;
    }
}
/**
 * Words meant for whoever runs the bot, not for the person who typed the command: .env lines, setting names
 * (LASTFM_API_KEY…), "the host adds…", "the bot owner…", "this instance". hesis (2026-12-01): "remove anything
 * regarding devs… it looks AI made". A hint like that is dropped, and the usual "not set up on this instance" line
 * reads as plainly unavailable. Setup problems are in the console log for the team.
 */
const BACKSTAGE = /\.env\b|\b[A-Z][A-Z0-9]{2,}_[A-Z0-9_]*(KEY|KEYS|TOKEN|SECRET|IDS?|URL|RATE|ARL)\b|\b[Tt]he host (adds|needs|sets|runs|can|should)\b|\bbot owner\b|\bthis instance\b|\bLOOKUPS\.md\b|\bnpm install\b|Developer Portal/;
export function backstage(text) {
    return typeof text === 'string' && BACKSTAGE.test(text);
}
function forPeople(message) {
    if (typeof message !== 'string')
        return message;
    return message
        .replace(/\b(is|are) not (configured|set up|installed) on this (instance|host|bot)( yet)?\./i, (_, verb) => `${verb === 'are' ? 'aren\'t' : 'isn\'t'} available right now.`)
        .replace(/\bcould not be installed on this host\./i, 'isn\'t available right now.')
        .replace(/\bon this bot\b/i, 'here');
}
/**
 * The person has already been answered (the premium upsell card, say), so the dispatcher
 * stops the command without sending an error of its own.
 */
export class HandledError extends BountyError {
    handled = true;
}
/** The user asked for something impossible or malformed. */
export class UsageError extends BountyError {
    tone = 'warn';
    heading = 'Check the usage';
}
/** The user is not allowed to do this. */
export class PermissionError extends BountyError {
    tone = 'danger';
    heading = 'Not allowed';
}
/** The bot is not allowed to do this. */
export class BotPermissionError extends BountyError {
    tone = 'danger';
    heading = 'Missing permissions';
    constructor(missing, where) {
        const names = missing.map((m) => typeof m === 'string' ? m : new PermissionsBitField(m).toArray().join(', '));
        super(`Rival needs ${names.join(', ')}${where ? ` in ${where}` : ''}.`, 'Grant the permission, then run the command again.');
    }
}
/** Role hierarchy blocked the action. */
export class HierarchyError extends BountyError {
    tone = 'danger';
    heading = 'Blocked by role hierarchy';
}
export class NotFoundError extends BountyError {
    tone = 'warn';
    heading = 'Nothing found';
}
export class CooldownError extends BountyError {
    tone = 'warn';
    heading = 'Slow down';
    constructor(retryAfterMs) {
        super(`Try that again in ${humanDuration(retryAfterMs)}.`);
    }
}
/** Discord or an upstream API pushed back. */
export class UpstreamError extends BountyError {
    tone = 'danger';
    heading = 'Service is busy';
}
export class DatabaseError extends BountyError {
    tone = 'danger';
    heading = 'Storage is unavailable';
    constructor() {
        super('That change was not saved.', 'Nothing was lost — try again in a moment.');
    }
}
/** Discord API codes worth translating into plain language. */
const API_CODE_MESSAGES = {
    [RESTJSONErrorCodes.UnknownInteraction]: {
        heading: 'That panel expired',
        message: 'Discord stopped accepting responses for this interaction.',
        hint: 'Open the panel again — the newest one always works.',
    },
    [RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged]: {
        heading: 'Already handled',
        message: 'This button was answered a moment ago.',
    },
    [RESTJSONErrorCodes.MissingPermissions]: {
        heading: 'Missing permissions',
        message: 'Rival is not allowed to do that here.',
        hint: 'Check the channel overwrites as well as the role permissions.',
    },
    [RESTJSONErrorCodes.MissingAccess]: {
        heading: 'No access',
        message: 'Rival cannot see that channel.',
        hint: 'Give the Rival role View Channel on it.',
    },
    [RESTJSONErrorCodes.UnknownChannel]: {
        heading: 'Channel is gone',
        message: 'That channel was deleted while the command was running.',
    },
    [RESTJSONErrorCodes.UnknownMessage]: {
        heading: 'Message is gone',
        message: 'That message was deleted or is older than Rival can reach.',
    },
    [RESTJSONErrorCodes.UnknownMember]: {
        heading: 'Not in this server',
        message: 'That user is not a member here.',
    },
    [RESTJSONErrorCodes.CannotExecuteActionOnSystemMessage]: {
        heading: 'Unsupported message',
        message: 'System messages cannot be modified.',
    },
    [RESTJSONErrorCodes.MaximumNumberOfGuildChannelsReached]: {
        heading: 'Channel limit reached',
        message: 'This server already has 500 channels.',
        hint: 'Delete some channels before creating another temporary one.',
    },
};
/** True for interactions Discord will no longer accept a reply for. */
export function isExpiredInteraction(err) {
    return err instanceof DiscordAPIError && (err.code === RESTJSONErrorCodes.UnknownInteraction ||
        err.code === RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged);
}
export function isRateLimit(err) {
    return (err instanceof HTTPError && err.status === 429) ||
        (err instanceof DiscordAPIError && err.status === 429);
}
export function describeError(err) {
    if (err instanceof BountyError) {
        return { heading: err.heading, message: err.message, hint: err.hint, tone: err.tone, internal: false };
    }
    if (isRateLimit(err)) {
        return {
            heading: 'Rate limited',
            message: 'Discord is throttling Rival on this route.',
            hint: 'The action is queued — give it a few seconds.',
            tone: 'warn', internal: false,
        };
    }
    if (err instanceof DiscordAPIError) {
        const known = API_CODE_MESSAGES[Number(err.code)];
        if (known)
            return { ...known, tone: 'danger', internal: false };
    }
    // The database itself is out (a spent quota, a dropped connection): say so plainly.
    if (isDatabaseOutage(err)) {
        return {
            heading: 'Saved data unavailable',
            message: 'rival’s database isn’t answering right now, so this command can’t run.',
            hint: 'Commands that don’t need saved data still work. Try this one again in a little while.',
            tone: 'warn', internal: false,
        };
    }
    // Postgres surfaces failures as coded errors; treat them as ours, not theirs.
    // The driver's error sits one level down since drizzle wraps a failed query (its `cause`); before
    // 2026-11-23 only the wrapper was looked at, so none of these were ever recognised.
    const pgCode = [err?.code, err?.cause?.code].find((c) => typeof c === 'string' && /^[0-9A-Z]{5}$/.test(c));
    if (pgCode) {
        // A number too big for its column: someone typed a huge case, menu or suggestion number.
        if (pgCode === '22003') {
            return { heading: 'Number too large', message: 'That number is bigger than anything rival has saved.', hint: 'Check the number and try again.', tone: 'warn', internal: false };
        }
        // Text longer than its column. Logged, because the limit may be ours to raise.
        if (pgCode === '22001') {
            return { heading: 'Too long', message: 'Part of that is longer than rival can save.', hint: 'Try something shorter. This was logged in case the limit is the problem.', tone: 'warn', internal: true, traceId: newTraceId() };
        }
        if (pgCode.startsWith('23') || pgCode.startsWith('40') || pgCode.startsWith('08')) {
            const dbErr = new DatabaseError();
            return { heading: dbErr.heading, message: dbErr.message, hint: dbErr.hint, tone: 'danger', internal: true, traceId: newTraceId() };
        }
    }
    return {
        heading: 'Something broke',
        message: 'That failed on our side, not yours.',
        hint: 'The incident was logged. Try again shortly.',
        tone: 'danger',
        internal: true,
        traceId: newTraceId(),
    };
}
export const newTraceId = () => Math.random().toString(36).slice(2, 10);
//# sourceMappingURL=errors.js.map