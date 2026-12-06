/**
 * `lookup <length>` / `lookup usernames <length>`: Discord usernames of that many characters that bounty's drop
 * scanner found free, newest first, ten a page (hesis, 2026-12-03, from a screenshot of another bot's
 * "dropped usernames (4 chars)").
 *
 * Where the names come from: the username scanner in modules/autopost/drops.js, which checks names with the
 * endpoint Discord's own sign-up page uses. Every free name it finds is kept here, by length, in a Redis sorted
 * set scored by when it was found, for 30 days and at most 5,000 per length. A name is "found free" at that
 * moment; someone may have taken it since, and the card says so. Nothing is made up: an empty length says it
 * has nothing yet.
 */
import { cid } from '../../core/client.js';
import { redis } from '../../core/cache.js';
import { UsageError } from '../../core/errors.js';
import { logger } from '../../core/logger.js';
import { button, card, whisper } from '../../core/v2card.js';

const NS = 'droplook';
const KEY = (len) => `bounty:drops:log:u:${len}`;
const KEEP_MS = 30 * 86_400_000;
const KEEP_PER_LENGTH = 5_000;
const PER_PAGE = 10;
const NAME_OK = /^[a-z0-9_.]{2,32}$/;

/** Keeps a free username the scanner just found. Never throws. */
export async function recordDrop(name, at = Date.now()) {
    const n = String(name ?? '').toLowerCase();
    if (!NAME_OK.test(n))
        return;
    const key = KEY(n.length);
    try {
        await redis.zadd(key, at, n);
        await redis.zremrangebyscore(key, 0, at - KEEP_MS);
        await redis.zremrangebyrank(key, 0, -KEEP_PER_LENGTH - 1);
    }
    catch (err) {
        logger.debug({ err }, 'could not keep a dropped username');
    }
}

function lengthOf(raw) {
    const len = Number(String(raw ?? '').replace(/chars?$/i, ''));
    if (!Number.isInteger(len) || len < 2 || len > 32)
        throw new UsageError('Give a length from 2 to 32.', 'For example `lookup 4` for four-character usernames.');
    return len;
}

async function page(len, wanted, viewerId) {
    const key = KEY(len);
    await redis.zremrangebyscore(key, 0, Date.now() - KEEP_MS).catch(() => undefined);
    const total = Number(await redis.zcard(key).catch(() => 0)) || 0;
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    const p = Math.min(Math.max(Number(wanted) || 1, 1), pages);
    const raw = total ? await redis.zrevrange(key, (p - 1) * PER_PAGE, p * PER_PAGE - 1, 'WITHSCORES').catch(() => []) : [];
    const lines = [];
    for (let i = 0; i < raw.length; i += 2) {
        const at = Math.floor(Number(raw[i + 1]) / 1000);
        lines.push(`\`${String((p - 1) * PER_PAGE + i / 2 + 1).padStart(2, '0')}\` **${raw[i]}** found free <t:${at}:F> (<t:${at}:R>)`);
    }
    const nav = [
        button(cid.build(NS, 'page', len, p - 1, viewerId), '‹', { disabled: p <= 1 }),
        button(cid.build(NS, 'noop', len), `${p} / ${pages}`, { disabled: true }),
        button(cid.build(NS, 'page', len, p + 1, viewerId), '›', { disabled: p >= pages }),
    ];
    return card({
        title: `Free usernames (${len} chars)`,
        body: total
            ? lines.join('\n')
            : `rival hasn't found a free ${len}-character username in the last 30 days. Its scanner mostly tries 4 to 6 characters, so try one of those.`,
        rows: total > PER_PAGE ? [nav] : [],
        footer: total ? `Page ${p}/${pages} (${total.toLocaleString('en-GB')} names)  ·  Free when rival checked; someone may have taken one since.` : '',
    });
}

async function show(ctx) {
    const len = lengthOf(ctx.args[0]);
    return ctx.send(await page(len, 1, ctx.author.id));
}

/** The subcommand: `lookup usernames 4` (and `/lookup usernames length:4`). */
export const usernamesLookup = {
    name: 'usernames',
    aliases: ['drops', 'dropped', 'names', 'free'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Discord usernames of a given length that rival found free, newest first',
    usage: '<length>',
    cooldown: { uses: 5, windowMs: 30_000 },
    execute: show,
};

/** `lookup 4`: the root itself, when its first word is a number. */
export async function lookupRoot(ctx, describe) {
    if (/^\d{1,2}(chars?)?$/i.test(String(ctx.args[0] ?? '')))
        return show(ctx);
    return describe();
}

export function registerDropLookup(client) {
    client.registerComponent({
        namespace: NS,
        execute: async (interaction, [action, len, p, viewerId]) => {
            if (!interaction.isButton() || action !== 'page')
                return;
            if (viewerId && interaction.user.id !== viewerId)
                return whisper(interaction, 'Run `lookup ' + len + '` yourself to flip through it.');
            return interaction.update(await page(Number(len), Number(p), viewerId));
        },
    });
}
