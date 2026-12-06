/**
 * Turning "in 2h", "friday 8pm" or "25 dec 9:00" into a moment in time.
 *
 * Clock times and dates are read in the writer's own time zone (`/settings timezone`), UTC when
 * they have not set one. Nothing here needs a date library: the zone maths goes through Intl.
 */
const UNITS = {
    s: 1, sec: 1, secs: 1, second: 1, seconds: 1, m: 60, min: 60, mins: 60, minute: 60, minutes: 60,
    h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600, d: 86400, day: 86400, days: 86400,
    w: 604800, wk: 604800, week: 604800, weeks: 604800, mo: 2592000, month: 2592000, months: 2592000,
    y: 31536000, yr: 31536000, year: 31536000, years: 31536000,
};
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const HINT = 'Try `in 2h`, `tomorrow 9am`, `friday 8pm` or `25 dec 18:30`.';

/** The text could not be read as a time. The message is safe to show. */
export class WhenError extends Error {
}

/** A usable IANA zone name, or 'UTC'. */
export function zone(name) {
    if (name) {
        try {
            new Intl.DateTimeFormat('en-GB', { timeZone: name });
            return name;
        }
        catch { /* not a zone this Node knows */ }
    }
    return 'UTC';
}
/** The wall clock in `tz` at `date`: { y, m (1-12), d, hh, mm, ss, wd (0 = Monday) }. */
export function wall(date, tz) {
    const parts = {};
    for (const p of new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(date))
        parts[p.type] = Number(p.value);
    const wd = (new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay() + 6) % 7;
    return { y: parts.year, m: parts.month, d: parts.day, hh: parts.hour % 24, mm: parts.minute, ss: parts.second, wd };
}
/** The moment a wall clock in `tz` shows y-m-d hh:mm. Corrected twice, so it lands right across a clock change. */
export function fromWall(y, m, d, hh, mm, tz) {
    const target = Date.UTC(y, m - 1, d, hh, mm);
    let t = target;
    for (let i = 0; i < 2; i += 1) {
        const w = wall(new Date(t), tz);
        t -= Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm) - target;
    }
    return new Date(t);
}
/** A calendar date `n` days after { y, m, d }. */
const addDays = ({ y, m, d }, n) => {
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
const realDate = (y, m, d) => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const dayNumber = ({ y, m, d }) => Date.UTC(y, m - 1, d) / 86_400_000;
const startsName = (names, word) => (word.length >= 3 ? names.findIndex((name) => name.startsWith(word)) : -1);

/** "2h30m", "10 minutes", "a week", "1 day 2 hours" in milliseconds; null when it is not a length of time. */
export function duration(text) {
    const clean = String(text).toLowerCase().replace(/\b(and|from now)\b|,/g, ' ').trim().replace(/^in\s+/, '');
    const pair = /(\d+(?:\.\d+)?|an?\b|half an?\b)\s*([a-z]+)/g;
    let seconds = 0;
    let position = 0;
    let match;
    while ((match = pair.exec(clean))) {
        if (clean.slice(position, match.index).trim() || !(match[2] in UNITS))
            return null;
        const amount = match[1];
        seconds += (amount.startsWith('half') ? 0.5 : /^an?$/.test(amount) ? 1 : Number(amount)) * UNITS[match[2]];
        position = match.index + match[0].length;
    }
    if (position === 0 || clean.slice(position).trim())
        return null;
    return Math.round(seconds * 1000);
}

/** "9am", "18:30", "noon" as { hh, mm }; null for anything else (a bare number is not a time). */
function clock(word) {
    if (word === 'noon')
        return { hh: 12, mm: 0 };
    if (word === 'midnight')
        return { hh: 0, mm: 0 };
    const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(word);
    if (!match || (match[2] === undefined && match[3] === undefined))
        return null;
    let hh = Number(match[1]);
    const mm = Number(match[2] ?? 0);
    if (match[3]) {
        if (hh < 1 || hh > 12)
            return null;
        hh = hh % 12 + (match[3] === 'pm' ? 12 : 0);
    }
    return hh > 23 || mm > 59 ? null : { hh, mm };
}

/**
 * The moment `text` describes, as a Date after `now`. `tz` is the writer's time zone.
 * Throws WhenError with a message that can be shown as it is.
 */
export function parseWhen(text, now = new Date(), tz = 'UTC') {
    const raw = String(text ?? '').trim().toLowerCase();
    if (!raw)
        throw new WhenError(`Say when. ${HINT}`);
    const length = duration(raw);
    if (length !== null) {
        if (length < 10_000)
            throw new WhenError('That is too soon. Give it at least ten seconds.');
        return new Date(now.getTime() + length);
    }
    const local = wall(now, tz);
    const today = { y: local.y, m: local.m, d: local.d };
    const words = raw.replace(/,|\b(at|on|the|of)\b/g, ' ').replace(/(\d)\s+(am|pm)\b/g, '$1$2').split(/\s+/).filter(Boolean)
        .map((word) => word.replace(/^(\d{1,2})(st|nd|rd|th)$/, '$1'));
    const anyClock = words.some((w) => clock(w));
    let day = null;
    let time = null;
    let namedWeekday = false;
    let explicitYear = false;
    for (let i = 0; i < words.length; i += 1) {
        const word = words[i];
        const next = words[i + 1] ?? '';
        const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(word);
        let month = startsName(MONTHS, word);
        const weekday = startsName(DAYS, word);
        if (word === 'today')
            day = today;
        else if (['tomorrow', 'tmrw', 'tmr'].includes(word))
            day = addDays(today, 1);
        else if (word === 'tonight') {
            day = today;
            time ??= { hh: 20, mm: 0 };
        }
        else if (word === 'next' && next === 'week') {
            day = addDays(today, 7);
            i += 1;
        }
        else if (word === 'next') {
            // "next friday" reads the same as "friday"
        }
        else if (iso) {
            if (!realDate(Number(iso[1]), Number(iso[2]), Number(iso[3])))
                throw new WhenError('That date does not exist.');
            day = { y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) };
            explicitYear = true;
        }
        else if (weekday >= 0) {
            namedWeekday = true;
            const ahead = (weekday - local.wd + 7) % 7;
            // The same weekday as today with no time given means next week.
            day = addDays(today, ahead === 0 && !anyClock ? 7 : ahead);
        }
        else if (month >= 0 || (/^\d{1,2}$/.test(word) && startsName(MONTHS, next) >= 0)) {
            let number;
            if (month < 0) { // "25 dec"
                number = Number(word);
                month = startsName(MONTHS, next);
                i += 1;
            }
            else if (/^\d{1,2}$/.test(next)) { // "dec 25"
                number = Number(next);
                i += 1;
            }
            else
                throw new WhenError('Add the day of the month, like `25 dec`.');
            let year = local.y;
            if (/^\d{4}$/.test(words[i + 1] ?? '')) {
                year = Number(words[i + 1]);
                explicitYear = true;
                i += 1;
            }
            if (!realDate(year, month + 1, number))
                throw new WhenError('That date does not exist.');
            day = { y: year, m: month + 1, d: number };
            if (!explicitYear && dayNumber(day) < dayNumber(today)) {
                if (!realDate(year + 1, month + 1, number))
                    throw new WhenError('That date does not exist.');
                day = { y: year + 1, m: month + 1, d: number };
            }
        }
        else if (clock(word))
            time = clock(word);
        else
            throw new WhenError(`I could not read \`${word.replace(/`/g, "'").slice(0, 30)}\`. ${HINT}`);
    }
    if (!day && !time)
        throw new WhenError(`Say when. ${HINT}`);
    const on = day ?? today;
    const at = time ?? { hh: 9, mm: 0 };
    let moment = fromWall(on.y, on.m, on.d, at.hh, at.mm, tz);
    if (moment.getTime() <= now.getTime()) {
        let later = null;
        if (!day) // "8pm" after 8pm means tomorrow
            later = addDays(on, 1);
        else if (namedWeekday && dayNumber(on) === dayNumber(today)) // "friday 8am" said on Friday afternoon
            later = addDays(on, 7);
        if (!later)
            throw new WhenError('That time has already passed.');
        moment = fromWall(later.y, later.m, later.d, at.hh, at.mm, tz);
    }
    return moment;
}

/**
 * Splits "tomorrow 9am call mum" into when and what: the longest run of leading words that reads
 * as a time wins. Returns { when: Date, what: string } or throws the WhenError for the first word.
 */
export function splitWhen(words, now = new Date(), tz = 'UTC', most = 7) {
    let firstError = null;
    for (let take = Math.min(most, words.length); take >= 1; take -= 1) {
        try {
            return { when: parseWhen(words.slice(0, take).join(' '), now, tz), what: words.slice(take).join(' ').trim(), took: take };
        }
        catch (err) {
            if (!(err instanceof WhenError))
                throw err;
            if (take === 1)
                firstError = err;
        }
    }
    throw firstError ?? new WhenError(`Say when. ${HINT}`);
}
