/**
 * Joke meters announced on 2026-11-27 (hesis): aura, bitches, dih, iq and lean.
 *
 * Answered in plain text, not a card (hesis, 2026-11-27: "make fun commands mostly in text not embeds. Like dih,
 * bitches etc"). aura, bitches, dih and iq roll fresh every time, and the bigger the number the rarer it is (hesis,
 * 2026-11-28: "make it the more lower percent chance the higher the bitches"): see `meter()`. Each sends a GIF with
 * its line written on it (../metergif.js) and counts towards a bounty-wide board of best rolls (`meter_records`),
 * shown as a picture with `,<meter> top`. `lean` counts sips for the day and has neither.
 * Nothing here is about who someone is. Asked for alongside these and left out on purpose: howgay, howlesbian and
 * howautism, which rate a real member's sexuality or a disability.
 */
import { createHash, randomInt } from 'node:crypto';
import { AttachmentBuilder, escapeMarkdown } from 'discord.js';
import { sql } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { logger } from '../../../core/logger.js';
import { addShortcuts } from '../../../core/registry.js';
import { db } from '../../../db/index.js';
import { gifUrl, meterGif } from '../metergif.js';
import { fillProfiles, noteProfile } from '../../../core/profiles.js';
import { renderLeaderboard } from '../../../core/leaderboardimg.js';

const day = () => new Date().toISOString().slice(0, 10);
/** A whole number from 0 to n-1, fixed for this meter, person and day. */
const roll = (meter, id, n) => createHash('sha256').update(`${meter}:${id}:${day()}`).digest().readUInt32BE(0) % n;
const nameOf = (user) => user.globalName ?? user.username;
const show = (n) => String(n);
const plural = (n, one, many) => (n === 1 ? one : many);

/**
 * The meters' odds, per thousand, from small to huge. Each band is rarer than the one before, and inside a band the
 * smaller numbers are likelier too (log-uniform), so the chance keeps falling as the number grows:
 * 0 is 8%, 1 is 20%, 2-3 22%, 4-9 18%, 10-49 13%, 50-199 8%, 200-999 5%, 1,000-99,999 3.5%, 100,000 to 99,999,999
 * 1.6% and 100,000,000 to 999,999,999,999 0.9%.
 */
const BANDS = [
    [80, 0, 0], [200, 1, 1], [220, 2, 3], [180, 4, 9], [130, 10, 49], [80, 50, 199], [50, 200, 999],
    [35, 1_000, 99_999], [16, 100_000, 99_999_999], [9, 100_000_000, 999_999_999_999],
];
/** A number from the bands above. Without `zero` (aura, dih, iq) the 0 band is left out and the rest keep their odds. */
export function meter({ zero = false } = {}) {
    const skip = zero ? 0 : BANDS[0][0];
    let r = skip + randomInt(1000 - skip);
    for (const [chance, lo, hi] of BANDS) {
        if (r >= chance) {
            r -= chance;
            continue;
        }
        if (lo === hi)
            return lo;
        const n = Math.floor(Math.exp(Math.log(lo) + Math.random() * (Math.log(hi + 1) - Math.log(lo))));
        return Math.min(hi, Math.max(lo, n));
    }
    return 1;
}

/* ------------------------------------------------- aura, bitches, dih, iq */
/**
 * The four rolled meters. Each roll sends a GIF that matches the number with the line written above it
 * (../metergif.js), counts on a bounty-wide board of best rolls (`meter_records`), and `,<meter> top` shows that board
 * as a picture (core/leaderboardimg.js; hesis, 2026-11-28: "Add leaderboards for them as well, I want them to be in
 * images tho"). A new personal best or a new #1 is mentioned under the GIF.
 */
const METERS = {
    aura: {
        emoji: '✨', zero: false, column: 'Aura', boardTitle: 'Aura leaderboard',
        line: (name, n) => `${name} has ${show(n)} aura`,
        verdict: (n) => (n <= 3 ? 'Barely any aura. Who even is that?' : n < 50 ? 'A faint glow.' : n < 1000 ? 'Huge aura. Main character.' : 'The aura has broken containment. 🤯'),
        text: (name, n, v) => `✨ **${name}** has **${show(n)}** aura point${plural(n, '', 's')}: ${v}`,
    },
    bitches: {
        emoji: '💘', zero: true, column: 'Bitches', boardTitle: 'Bitches leaderboard',
        line: (name, n) => `${name} has ${show(n)} ${plural(n, 'bitch', 'bitches')}`,
        verdict: bitchesVerdict,
        text: (name, n, v) => `**${name}** has **${show(n)}** ${plural(n, 'bitch', 'bitches')}. ${v}`,
    },
    dih: {
        emoji: '📏', zero: false, column: 'Inches', boardTitle: 'Dih leaderboard',
        line: (name, n) => `${name}'s dih is ${show(n)} inch${plural(n, '', 'es')}`,
        verdict: (n) => (n <= 3 ? 'Bring a magnifying glass.' : n < 10 ? 'Respectable.' : n < 50 ? 'Medical miracle.' : n < 1000 ? 'Needs its own postcode.' : 'Visible from space. 🤯'),
        // The drawing stops growing at 30; the number says the rest.
        text: (name, n, v) => `**${name}**'s dih: \`8${n <= 30 ? '='.repeat(n) : `${'='.repeat(30)}…`}D\` (${show(n)} inch${plural(n, '', 'es')}) ${v}`,
    },
    iq: {
        emoji: '🧠', zero: false, column: 'IQ', boardTitle: 'IQ leaderboard',
        line: (name, n) => `${name} has ${show(n)} IQ`,
        verdict: (n) => (n <= 3 ? 'Running on one brain cell.' : n < 50 ? 'Room temperature.' : n < 200 ? 'Doing just fine.' : n < 1000 ? 'Genius territory.' : 'Beyond science. 🤯'),
        text: (name, n, v) => `🧠 **${name}** has an IQ of **${show(n)}**: ${v}`,
    },
};

/** The line under the GIF, by count. */
function bitchesVerdict(n) {
    if (n === 0)
        return 'Forever alone.';
    if (n === 1)
        return 'Wifed up.';
    if (n <= 3)
        return 'Juggling a couple.';
    if (n < 10)
        return 'Busy weekend.';
    if (n < 50)
        return 'Needs a calendar.';
    if (n < 200)
        return 'Running a fan club.';
    if (n < 1000)
        return 'Needs a stadium.';
    if (n < 100_000)
        return 'Basically a small town.';
    if (n < 100_000_000)
        return 'The census can\'t keep up.';
    return 'Interplanetary rizz. 🤯';
}

/**
 * Notes the roll for `user` on the meter's bounty-wide board. Returns `{ before, rank }`: the previous best (null
 * on a first roll) and, when this roll is a new best, its place on the board. Null if the database is unavailable.
 */
async function record(meterKey, user, n) {
    try {
        void noteProfile(user);
        const { rows } = await db.execute(sql `
            with old as (select best from meter_records where meter = ${meterKey} and user_id = ${user.id})
            insert into meter_records (meter, user_id, best, best_at, rolls, last, updated_at)
            values (${meterKey}, ${user.id}, ${n}, now(), 1, ${n}, now())
            on conflict (meter, user_id) do update set
                rolls = meter_records.rolls + 1,
                last = excluded.last,
                best_at = case when excluded.best > meter_records.best then now() else meter_records.best_at end,
                best = greatest(meter_records.best, excluded.best),
                updated_at = now()
            returning (select best from old) as before`);
        const before = rows[0]?.before == null ? null : Number(rows[0].before);
        if (before !== null && n <= before)
            return { before, rank: null };
        // A tie goes to whoever got there first, as on the board. People who hid themselves are not counted.
        const { rows: ahead } = await db.execute(sql `select count(*)::int as n from meter_records m
            left join player_profiles p on p.user_id = m.user_id
            where m.meter = ${meterKey} and coalesce(p.hidden, false) = false
              and (m.best > ${n} or (m.best = ${n} and m.user_id <> ${user.id}))`);
        return { before, rank: (ahead[0]?.n ?? 0) + 1 };
    }
    catch (err) {
        logger.warn({ err: String(err?.message ?? err), meter: meterKey }, 'meter record not saved');
        return null;
    }
}

/** The top of a meter's board and the reader's own place, for the picture and the website. */
export async function meterBoard(meterKey, { limit = 10, me = null } = {}) {
    const { rows: top } = await db.execute(sql `select m.user_id, m.best, p.name, p.avatar from meter_records m
        left join player_profiles p on p.user_id = m.user_id
        where m.meter = ${meterKey} and m.best > 0 and coalesce(p.hidden, false) = false
        order by m.best desc, m.best_at asc limit ${limit}`);
    const { rows: count } = await db.execute(sql `select count(*)::int as n from meter_records m
        left join player_profiles p on p.user_id = m.user_id
        where m.meter = ${meterKey} and coalesce(p.hidden, false) = false`);
    let mine = null;
    if (me) {
        const { rows } = await db.execute(sql `select m.best, (select count(*)::int from meter_records o
                left join player_profiles q on q.user_id = o.user_id
                where o.meter = m.meter and coalesce(q.hidden, false) = false
                  and (o.best > m.best or (o.best = m.best and o.best_at < m.best_at))) + 1 as rank
            from meter_records m where m.meter = ${meterKey} and m.user_id = ${me}`);
        mine = rows[0] ?? null;
    }
    return { top, total: count[0]?.n ?? 0, mine };
}

/** `,<meter> top`: the best rolls across every server bounty is in, as a picture. */
async function board(ctx, meterKey) {
    const m = METERS[meterKey];
    let data;
    try {
        data = await meterBoard(meterKey, { me: ctx.author.id });
    }
    catch (err) {
        logger.warn({ err: String(err?.message ?? err) }, 'meter board unavailable');
        return ctx.say('That leaderboard is not available right now. Try again in a bit.');
    }
    await fillProfiles(ctx.client, data.top);
    const rows = data.top.map((r, i) => ({
        rank: i + 1, name: r.name || 'someone', avatar: r.avatar, value: show(Number(r.best)), me: r.user_id === ctx.author.id,
    }));
    const you = data.mine
        ? `Your best: ${show(Number(data.mine.best))} (#${data.mine.rank} of ${data.total})`
        : `You are not on it yet: roll with ,${meterKey}`;
    if (!slashOf(ctx))
        void ctx.channel?.sendTyping?.().catch(() => undefined);
    const png = await renderLeaderboard({
        title: m.boardTitle, subtitle: 'Best single roll · every server rival is in', column: m.column,
        rows, footer: you, empty: `Nobody is on it yet. Roll with ,${meterKey} to be first.`,
    });
    return ctx.say('', { files: [new AttachmentBuilder(png, { name: `${meterKey}-leaderboard.png` })] });
}

const slashOf = (ctx) => Boolean(ctx.interaction?.isChatInputCommand?.());
const BOARD_WORDS = /^(top|lb|leaderboard|board|leaders)$/i;

/** Rolls `meterKey` for someone: the GIF with the line on it, the record, and a word on a new best. */
async function rollMeter(ctx, meterKey) {
    const m = METERS[meterKey];
    const slash = slashOf(ctx);
    if (slash ? ctx.interaction.options.getBoolean('top') : BOARD_WORDS.test(ctx.args[0] ?? ''))
        return board(ctx, meterKey);
    const user = (slash ? ctx.interaction.options.getUser('user') : null) ?? await ctx.resolveUser(0, { fallbackToAuthor: true });
    const n = meter({ zero: m.zero });
    const name = nameOf(user);
    if (!slash)
        void ctx.channel?.sendTyping?.().catch(() => undefined);
    const [{ buffer, id }, noted] = await Promise.all([
        meterGif(meterKey, m.line(name, n), n),
        user.bot ? null : record(meterKey, user, n),
    ]);
    let note = '';
    if (noted?.rank === 1 && n > 0)
        note = `\n🏆 New #1 on the bounty-wide ${meterKey} leaderboard!`;
    else if (noted?.rank && noted.before !== null && n >= 4)
        note = `\n-# New personal best: #${noted.rank} on the bounty-wide leaderboard (\`,${meterKey} top\`).`;
    const verdict = m.verdict(n);
    if (buffer)
        return ctx.say(`${verdict}${note}`, { files: [new AttachmentBuilder(buffer, { name: `${meterKey}.gif` })] });
    // No GIF could be made: the line in text, and Giphy's link (Discord plays it) if there is one.
    return ctx.say(`${m.text(escapeMarkdown(name), n, verdict)}${note}${id ? `\n${gifUrl(id)}` : ''}`);
}

const meterOptions = (what) => [
    { name: 'user', description: `Whose ${what} (you if left empty)`, type: 'user' },
    { name: 'top', description: 'Show the bounty-wide leaderboard instead', type: 'boolean' },
];
const cooldown = { uses: 6, windowMs: 20_000, scope: 'user' };

export const aura = defineCommand({
    name: 'aura',
    aliases: ['auracheck'],
    module: 'Fun',
    dmSafe: true,
    description: 'Measure someone\'s aura, or see the leaderboard',
    usage: 'aura [user|top]',
    examples: ['aura', 'aura @someone', 'aura top'],
    slashOptions: meterOptions('aura to measure'),
    cooldown,
    execute: (ctx) => rollMeter(ctx, 'aura'),
});

export const bitches = defineCommand({
    name: 'bitches',
    aliases: ['howmanybitches'],
    module: 'Fun',
    dmSafe: true,
    description: 'Count someone\'s bitches, or see the leaderboard',
    usage: 'bitches [user|top]',
    examples: ['bitches', 'bitches @someone', 'bitches top'],
    slashOptions: meterOptions('bitches to count'),
    cooldown,
    execute: (ctx) => rollMeter(ctx, 'bitches'),
});

export const dih = defineCommand({
    name: 'dih',
    aliases: ['pp', 'size'],
    module: 'Fun',
    dmSafe: true,
    description: 'Measure someone\'s size, or see the leaderboard',
    usage: 'dih [user|top]',
    examples: ['dih', 'dih @someone', 'dih top'],
    slashOptions: meterOptions('size to measure'),
    cooldown,
    execute: (ctx) => rollMeter(ctx, 'dih'),
});

export const iq = defineCommand({
    name: 'iq',
    aliases: ['iqtest', 'brain'],
    module: 'Fun',
    dmSafe: true,
    description: 'See someone\'s IQ, or the leaderboard',
    usage: 'iq [user|top]',
    examples: ['iq', 'iq @someone', 'iq top'],
    slashOptions: meterOptions('IQ to test'),
    cooldown,
    execute: (ctx) => rollMeter(ctx, 'iq'),
});

addShortcuts({
    bitchestop: 'bitches top', bitcheslb: 'bitches top', topbitches: 'bitches top',
    auratop: 'aura top', auralb: 'aura top', topaura: 'aura top',
    iqtop: 'iq top', iqlb: 'iq top', topiq: 'iq top',
    dihtop: 'dih top', dihlb: 'dih top', topdih: 'dih top',
});

/* ---------------------------------------------------------------- lean */
/** Sips per person per day, kept in memory (a restart sobers everyone up). */
const sips = new Map();
const SIP_LINES = [
    'takes a sip of lean. Purple.',
    'sips some lean. Everything feels a bit slower.',
    'sips again. The room is moving in slow motion.',
    'keeps sipping. Talking at 0.5x speed now.',
    'is melting into the couch.',
];
const TOO_MUCH = [
    'sipped too much and fell asleep mid-sentence. 💤',
    'sipped too much and is now stuck to the floor. Someone help.',
    'sipped too much and started reading the terms of service out loud.',
    'sipped too much and texted their ex "u up". It is 2pm.',
    'sipped too much and became one with the beanbag.',
];
export const lean = defineCommand({
    name: 'lean',
    aliases: ['sip', 'purple'],
    module: 'Fun',
    description: 'Sip some lean, or make a member sip it. Sip too much and things go wrong',
    usage: 'lean [user]',
    examples: ['lean', 'lean @someone'],
    cooldown: { uses: 5, windowMs: 15_000, scope: 'user' },
    execute: async (ctx) => {
        const user = await ctx.resolveUser(0, { fallbackToAuthor: true });
        const key = `${ctx.guild?.id ?? 'dm'}:${user.id}:${day()}`;
        if (sips.size > 20_000)
            sips.clear();
        const n = (sips.get(key) ?? 0) + 1;
        sips.set(key, n);
        const who = user.id === ctx.author.id ? `**${nameOf(user)}**` : `**${nameOf(ctx.author)}** made **${nameOf(user)}** sip. **${nameOf(user)}**`;
        if (n > SIP_LINES.length) {
            const line = TOO_MUCH[roll('lean-end', `${user.id}:${n}`, TOO_MUCH.length)];
            return ctx.say(`🟣 ${who} ${line}\n-# Sip ${n} today. Way too many. (Just a joke: don't do this for real.)`);
        }
        return ctx.say(`🟣 ${who} ${SIP_LINES[n - 1]}\n-# Sip ${n} of ${SIP_LINES.length} before things go wrong today.`);
    },
});
