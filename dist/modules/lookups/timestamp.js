/**
 * `info timestamp` (also `timestamp` and `ts`): turns a time someone types into
 * Discord's <t:…> codes, which every reader sees in their own timezone.
 *
 * Understands "now", "in 2h30m", "3 days ago", "tomorrow 5pm", "friday 8pm",
 * "dec 25 6pm", "25 december 2026", "2026-12-25 18:00", "18:30", "6pm", a unix
 * time in seconds or milliseconds, and a pasted <t:…> code. Times without a
 * date are the next time that clock time comes round. Typed times are read in
 * the person's saved timezone (`settings timezone`), or UTC.
 */
import { eq } from 'drizzle-orm';
import { parseDuration } from '../../core/command.js';
import { UsageError } from '../../core/errors.js';
import { card, statBlock } from '../../core/branding.js';
import { emoji } from '../../core/emoji.js';
import { db, schema } from '../../db/index.js';

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = MONTH_NAMES.map((m) => m.slice(0, 3));
/** A whole name or an abbreviation of at least three letters ("sept", "thurs"), never a longer word. */
const nameIndex = (names, word) => (/^[a-z]{3,}$/.test(word) ? names.findIndex((n) => n.startsWith(word)) : -1);
const STYLES = [
    ['R', 'Relative'], ['t', 'Short time'], ['T', 'Long time'], ['d', 'Short date'],
    ['D', 'Long date'], ['f', 'Date and time'], ['F', 'Full date and time'],
];

/** How far `zone` is ahead of UTC at the instant `utcMs`, in ms. */
function offsetAt(utcMs, zone) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(utcMs));
    const get = (type) => Number(parts.find((p) => p.type === type).value);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - utcMs;
}
/** A wall-clock time in `zone` → the UTC instant. Two passes get the DST edges right. */
function zoned(year, month, day, hour, minute, zone) {
    const guess = Date.UTC(year, month, day, hour, minute);
    const first = guess - offsetAt(guess, zone);
    return guess - offsetAt(first, zone);
}
/** Today's date in `zone`, as [year, month (0-11), day, weekday (0-6)]. */
function today(zone, now) {
    const shifted = new Date(now + offsetAt(now, zone));
    return [shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), shifted.getUTCDay()];
}
/** "6pm", "6:30 pm", "18:30", "noon", "midnight" → [hour, minute], or null. */
function clockOf(text) {
    if (/^noon$/.test(text))
        return [12, 0];
    if (/^midnight$/.test(text))
        return [0, 0];
    const m = text.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
    if (!m)
        return null;
    let hour = Number(m[1]);
    const minute = Number(m[2] ?? 0);
    if (!m[2] && !m[3])
        return null; // a lone number is not a time
    if (m[3]) {
        if (hour < 1 || hour > 12)
            return null;
        hour = (hour % 12) + (m[3] === 'pm' ? 12 : 0);
    }
    return hour <= 23 && minute <= 59 ? [hour, minute] : null;
}
const monthOf = (word) => nameIndex(MONTH_NAMES, word);
const dayOf = (word) => nameIndex(DAY_NAMES, word);

/**
 * Reads a typed time. Returns { ms, assumed } where `assumed` notes anything
 * guessed (no date given, so the next one), or throws a UsageError.
 */
export function parseWhen(input, zone = 'UTC', now = Date.now()) {
    const raw = input.trim().toLowerCase().replace(/\s+/g, ' ').replace(/,/g, '');
    if (!raw || raw === 'now')
        return { ms: now };
    // A pasted Discord timestamp.
    const pasted = raw.match(/^<t:(-?\d+)(?::[tdfr])?>$/i);
    if (pasted)
        return { ms: Number(pasted[1]) * 1000 };
    // Unix time: 13 digits is milliseconds, up to 11 is seconds.
    if (/^-?\d{9,13}$/.test(raw))
        return { ms: raw.replace('-', '').length >= 12 ? Number(raw) : Number(raw) * 1000 };
    // Relative: "in 2h30m", "2 days", "3h ago".
    const relative = raw.match(/^(in )?(.+?)( ago)?$/);
    const spelled = relative[2].replace(/(\d+)\s+(seconds?|minutes?|hours?|days?|weeks?)/g, (m, n, unit) => `${n}${{ s: 's', m: 'm', h: 'h', d: 'd', w: 'w' }[unit[0]]}`);
    const duration = /\d/.test(spelled) && !/[:/-]|am|pm/.test(spelled) ? parseDuration(spelled.replace(/\s+/g, '')) : null;
    if (duration != null)
        return { ms: relative[3] ? now - duration : now + duration };

    let [year, month, day] = today(zone, now);
    const weekday = today(zone, now)[3];
    let dated = false;
    let rest = raw;
    // ISO date first: 2026-12-25, 2026/12/25, optionally with T18:00.
    const iso = rest.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[t ](.*))?$/);
    if (iso) {
        [year, month, day] = [Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])];
        rest = iso[4] ?? '';
        dated = true;
    }
    else {
        const words = rest.split(' ');
        const take = [];
        for (let i = 0; i < words.length; i++) {
            const w = words[i];
            if (w === 'today' || w === 'tonight') { dated = true; if (w === 'tonight' && words.length === 1) take.push('8pm'); continue; }
            if (w === 'tomorrow' || w === 'tmr' || w === 'tmrw') { [year, month, day] = today(zone, now + 86_400_000); dated = true; continue; }
            if (w === 'at' || w === 'on' || w === 'next' || w === 'this')
                continue;
            const d = dayOf(w);
            if (d >= 0) {
                const ahead = ((d - weekday + 7) % 7) || 7;
                [year, month, day] = today(zone, now + ahead * 86_400_000);
                dated = true;
                continue;
            }
            const mo = monthOf(w);
            if (mo >= 0) {
                // "dec 25 [2026]" or "25 dec [2026]"
                const before = take.length && /^\d{1,2}(st|nd|rd|th)?$/.test(take[take.length - 1]) ? take.pop() : null;
                const after = !before && /^\d{1,2}(st|nd|rd|th)?$/.test(words[i + 1] ?? '') ? words[++i] : null;
                const dayText = before ?? after;
                if (!dayText)
                    throw new UsageError(`Give the day of ${MONTHS[mo]} too, like \`${MONTHS[mo]} 25\`.`);
                month = mo;
                day = Number.parseInt(dayText, 10);
                if (/^\d{4}$/.test(words[i + 1] ?? '')) {
                    year = Number(words[++i]);
                }
                else {
                    // No year: this year, or next if that date has passed.
                    const [ty, tm, td] = today(zone, now);
                    year = (mo < tm || (mo === tm && day < td)) ? ty + 1 : ty;
                }
                dated = true;
                continue;
            }
            take.push(w);
        }
        rest = take.join(' ');
    }
    let hour = 0;
    let minute = 0;
    let timed = false;
    if (rest) {
        const clock = clockOf(rest.replace(/ (am|pm)$/, '$1'));
        if (!clock)
            throw new UsageError(`Could not read \`${input.slice(0, 40).replace(/`/g, "'")}\` as a time.`, 'Try `in 2h`, `tomorrow 5pm`, `friday 8pm`, `dec 25 6pm` or `2026-12-25 18:00`.');
        [hour, minute] = clock;
        timed = true;
    }
    if (!dated && !timed)
        throw new UsageError(`Could not read \`${input.slice(0, 40).replace(/`/g, "'")}\` as a time.`, 'Try `in 2h`, `tomorrow 5pm`, `friday 8pm`, `dec 25 6pm` or `2026-12-25 18:00`.');
    const check = new Date(Date.UTC(year, month, day));
    if (check.getUTCMonth() !== month || check.getUTCDate() !== day || year < 1970 || year > 2200)
        throw new UsageError('That date does not exist.');
    let ms = zoned(year, month, day, hour, minute, zone);
    let assumed = null;
    // A bare clock time that has already gone today means the next one.
    if (!dated && ms <= now) {
        const [ty, tm, td] = today(zone, now + 86_400_000);
        ms = zoned(ty, tm, td, hour, minute, zone);
        assumed = 'That time has passed today, so this is tomorrow.';
    }
    return { ms, assumed };
}

export const timestampCmd = {
    name: 'timestamp',
    aliases: ['ts', 'unix', 'time'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Discord timestamp codes for any time, shown in each reader\'s timezone',
    usage: 'info timestamp <when>',
    examples: ['timestamp tomorrow 5pm', 'timestamp in 2h', 'timestamp dec 25 6pm', 'timestamp 2026-12-25 18:00'],
    execute: async (ctx) => {
        const [user] = await db.select({ timezone: schema.users.timezone }).from(schema.users)
            .where(eq(schema.users.id, ctx.author.id)).limit(1).catch(() => []);
        const zone = user?.timezone ?? 'UTC';
        const { ms, assumed } = parseWhen(ctx.rest(), zone);
        const s = Math.floor(ms / 1000);
        const p = ctx.guildConfig.prefix;
        return ctx.send(card({
            sections: [
                statBlock(`## ${emoji('clock')}  <t:${s}:F>`, `-# unix \`${s}\` · copy a code, paste it anywhere`),
                // One line each: the code to copy, then how it shows.
                statBlock(...STYLES.map(([style]) => `\`<t:${s}:${style}>\`  <t:${s}:${style}>`)),
                [
                    assumed ? `-# ${assumed}` : null,
                    `-# Read in \`${zone}\`. ${user?.timezone ? 'Change it' : 'Use your own'} with \`${p}settings timezone <city>\`. Everyone sees these in their own time.`,
                ].filter(Boolean).join('\n'),
            ],
        }));
    },
};
