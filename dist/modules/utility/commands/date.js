/**
 * Date.
 *
 * Date maths and calendar facts: days until and since, differences, adding,
 * ages, week and day numbers, working days, Easter, moon phase, signs and
 * generations, time-zone conversion and every Discord timestamp style.
 * Pure JavaScript (Intl for time zones), nothing fetched.
 *
 * Dates can be 2026-12-25, 25/12/2026, 25.12.2026, "25 Dec 2026", today,
 * tomorrow or yesterday. Day-first, as in the UK. Typed-only.
 */
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
const DAY = 86_400_000;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const utc = (y, m, d) => new Date(Date.UTC(y, m, d));
const today = () => { const n = new Date(); return utc(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()); };
const nice = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const iso = (d) => d.toISOString().slice(0, 10);
const plural = (n, w) => `${n.toLocaleString('en-GB')} ${w}${Math.abs(n) === 1 ? '' : 's'}`;
const days = (a, b) => Math.round((b - a) / DAY);
const valid = (y, m, d) => { const x = utc(y, m, d); return x.getUTCFullYear() === y && x.getUTCMonth() === m && x.getUTCDate() === d ? x : null; };
export function parseDate(text) {
    const t = String(text ?? '').trim().toLowerCase();
    if (t === 'today' || t === 'now')
        return today();
    if (t === 'tomorrow')
        return new Date(+today() + DAY);
    if (t === 'yesterday')
        return new Date(+today() - DAY);
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
    let r = m && valid(+m[1], +m[2] - 1, +m[3]);
    if (!r && (m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t)))
        r = valid(+m[3], +m[2] - 1, +m[1]);
    if (!r && (m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+(\d{4})$/.exec(t)) && MONTHS.findIndex((x) => x.startsWith(m[2].slice(0, 3))) >= 0)
        r = valid(+m[3], MONTHS.findIndex((x) => x.startsWith(m[2].slice(0, 3))), +m[1]);
    if (!r && (m = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(t)) && MONTHS.findIndex((x) => x.startsWith(m[1].slice(0, 3))) >= 0)
        r = valid(+m[3], MONTHS.findIndex((x) => x.startsWith(m[1].slice(0, 3))), +m[2]);
    if (!r)
        throw new UsageError(`I couldn’t read “${text ?? ''}” as a date. Try 2026-12-25, 25/12/2026, "25 Dec 2026" or tomorrow.`);
    return r;
}
/** Reads a date from the front of the arguments (up to three words) and returns it with what is left. */
function takeDate(args) {
    for (const n of [3, 1, 2]) {
        try {
            return [parseDate(args.slice(0, n).join(' ')), args.slice(n)];
        }
        catch { /* try the next length */ }
    }
    return [parseDate(args[0]), args.slice(1)];
}
function ymd(a, b) {
    let [y, m, d] = [b.getUTCFullYear() - a.getUTCFullYear(), b.getUTCMonth() - a.getUTCMonth(), b.getUTCDate() - a.getUTCDate()];
    if (d < 0) {
        m -= 1;
        d += new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), 0)).getUTCDate();
    }
    if (m < 0) {
        y -= 1;
        m += 12;
    }
    return [y, m, d];
}
const span = ([y, m, d]) => [y && plural(y, 'year'), m && plural(m, 'month'), (d || (!y && !m)) && plural(d, 'day')].filter(Boolean).join(', ');
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const dim = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
function addTo(date, n, unit) {
    const u = unit.toLowerCase().replace(/s$/, '');
    if (u === 'day' || u === 'd')
        return new Date(+date + n * DAY);
    if (u === 'week' || u === 'w')
        return new Date(+date + n * 7 * DAY);
    if (u === 'month' || u === 'm' || u === 'year' || u === 'y') {
        const months = u.startsWith('y') ? n * 12 : n;
        const total = date.getUTCFullYear() * 12 + date.getUTCMonth() + months;
        const y = Math.floor(total / 12);
        const m = ((total % 12) + 12) % 12;
        return utc(y, m, Math.min(date.getUTCDate(), dim(y, m)));
    }
    throw new UsageError('Units: days, weeks, months, years.');
}
const isoWeek = (d) => { const t = new Date(+d); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); const y = t.getUTCFullYear(); return [y, Math.ceil(((t - utc(y, 0, 1)) / DAY + 1) / 7)]; };
const dayOfYear = (d) => days(utc(d.getUTCFullYear(), 0, 0), d);
export function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    return utc(y, month - 1, ((h + l - 7 * m + 114) % 31) + 1);
}
const ZODIAC = [[1, 20, 'Capricorn ♑'], [2, 19, 'Aquarius ♒'], [3, 20, 'Pisces ♓'], [4, 20, 'Aries ♈'], [5, 21, 'Taurus ♉'], [6, 21, 'Gemini ♊'], [7, 22, 'Cancer ♋'], [8, 23, 'Leo ♌'], [9, 23, 'Virgo ♍'], [10, 23, 'Libra ♎'], [11, 22, 'Scorpio ♏'], [12, 22, 'Sagittarius ♐'], [13, 32, 'Capricorn ♑']];
const zodiac = (d) => { const m = d.getUTCMonth() + 1; const day = d.getUTCDate(); return ZODIAC.find(([mm, cut]) => m < mm || (m === mm && day < cut))?.[2] ?? 'Capricorn ♑'; };
const ANIMALS = ['Monkey 🐒', 'Rooster 🐓', 'Dog 🐕', 'Pig 🐖', 'Rat 🐀', 'Ox 🐂', 'Tiger 🐅', 'Rabbit 🐇', 'Dragon 🐉', 'Snake 🐍', 'Horse 🐎', 'Goat 🐐'];
const STONES = ['Garnet', 'Amethyst', 'Aquamarine', 'Diamond', 'Emerald', 'Pearl or alexandrite', 'Ruby', 'Peridot', 'Sapphire', 'Opal or tourmaline', 'Topaz or citrine', 'Turquoise or tanzanite'];
const GENS = [[1901, 1927, 'Greatest Generation'], [1928, 1945, 'Silent Generation'], [1946, 1964, 'Baby Boomers'], [1965, 1980, 'Generation X'], [1981, 1996, 'Millennials'], [1997, 2012, 'Generation Z'], [2013, 2024, 'Generation Alpha']];
const PHASES = [[1.84566, 'New Moon 🌑'], [5.53699, 'Waxing Crescent 🌒'], [9.22831, 'First Quarter 🌓'], [12.91963, 'Waxing Gibbous 🌔'], [16.61096, 'Full Moon 🌕'], [20.30228, 'Waning Gibbous 🌖'], [23.99361, 'Last Quarter 🌗'], [27.68493, 'Waning Crescent 🌘'], [30, 'New Moon 🌑']];
const SYNODIC = 29.530588853;
const moonAge = (d) => ((((+d / DAY + 2440587.5 + 0.5) - 2451550.1) % SYNODIC) + SYNODIC) % SYNODIC;
const ZONES = { london: 'Europe/London', uk: 'Europe/London', gmt: 'UTC', utc: 'UTC', paris: 'Europe/Paris', berlin: 'Europe/Berlin', cet: 'Europe/Paris', madrid: 'Europe/Madrid', rome: 'Europe/Rome', moscow: 'Europe/Moscow', istanbul: 'Europe/Istanbul', dubai: 'Asia/Dubai', mumbai: 'Asia/Kolkata', india: 'Asia/Kolkata', delhi: 'Asia/Kolkata', singapore: 'Asia/Singapore', hongkong: 'Asia/Hong_Kong', shanghai: 'Asia/Shanghai', beijing: 'Asia/Shanghai', tokyo: 'Asia/Tokyo', japan: 'Asia/Tokyo', seoul: 'Asia/Seoul', sydney: 'Australia/Sydney', melbourne: 'Australia/Melbourne', auckland: 'Pacific/Auckland', ny: 'America/New_York', nyc: 'America/New_York', est: 'America/New_York', edt: 'America/New_York', newyork: 'America/New_York', chicago: 'America/Chicago', cst: 'America/Chicago', denver: 'America/Denver', mst: 'America/Denver', la: 'America/Los_Angeles', pst: 'America/Los_Angeles', pdt: 'America/Los_Angeles', losangeles: 'America/Los_Angeles', vancouver: 'America/Vancouver', toronto: 'America/Toronto', mexico: 'America/Mexico_City', saopaulo: 'America/Sao_Paulo', lagos: 'Africa/Lagos', cairo: 'Africa/Cairo', johannesburg: 'Africa/Johannesburg', nairobi: 'Africa/Nairobi', honolulu: 'Pacific/Honolulu' };
function zone(name) {
    const tz = ZONES[String(name ?? '').toLowerCase().replace(/[\s_-]/g, '')] ?? name;
    try {
        new Intl.DateTimeFormat('en-GB', { timeZone: tz });
        return tz;
    }
    catch {
        throw new UsageError(`I don’t know the time zone “${name ?? ''}”. Use a city (tokyo, ny, london) or an IANA name like Europe/Paris.`);
    }
}
/** Offset in ms of a zone from UTC at an instant. */
function offset(tz, at) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(at)).map((x) => [x.type, +x.value]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}
const clock = (tz, at) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
function parseTime(text) {
    const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(String(text ?? '').trim());
    if (!m)
        throw new UsageError('Give a time like 18:30, 6pm or 9:15am.');
    let h = +m[1];
    const min = +(m[2] ?? 0);
    if (m[3]) {
        if (h < 1 || h > 12)
            throw new UsageError('That is not a valid 12-hour time.');
        h = (h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0);
    }
    if (h > 23 || min > 59)
        throw new UsageError('That is not a valid time.');
    return [h, min];
}
const rel = (n) => (n === 0 ? 'today' : n > 0 ? `in ${plural(n, 'day')}` : `${plural(-n, 'day')} ago`);
const S = {};
const def = (name, aliases, description, usage, fn) => { S[name] = { name, aliases, module: 'Utility', description, usage: `date ${usage}`, examples: [`date ${usage}`], execute: async (ctx) => ctx.reply(fn(ctx.args, ctx)) }; };
def('until', ['to', 'countdown'], 'Days until a date', 'until <date>', (a) => { const d = parseDate(a.join(' ')); const n = days(today(), d); return n < 0 ? `${nice(d)} was ${plural(-n, 'day')} ago.` : `**${plural(n, 'day')}** until ${nice(d)}${n >= 14 ? ` (${(n / 7).toFixed(1)} weeks)` : ''}.`; });
def('since', ['ago'], 'Days since a date', 'since <date>', (a) => { const d = parseDate(a.join(' ')); const n = days(d, today()); return n < 0 ? `${nice(d)} is still ${plural(-n, 'day')} away.` : `**${plural(n, 'day')}** since ${nice(d)} (${span(ymd(d, today()))}).`; });
def('diff', ['between'], 'Difference between two dates', 'diff <date> <date>', (a) => { const [x, r] = takeDate(a); const y = parseDate(r.join(' ')); const [lo, hi] = x <= y ? [x, y] : [y, x]; const n = days(lo, hi); return `**${span(ymd(lo, hi))}** between ${iso(lo)} and ${iso(hi)}\n${plural(n, 'day')} • ${(n / 7).toFixed(1)} weeks • ${plural(n * 24, 'hour')}`; });
const addCmd = (sign) => (a) => { const [d, r] = takeDate(a); const n = Number(r[0]); if (!Number.isFinite(n) || !r[1])
    throw new UsageError('Usage: <date> <amount> <days|weeks|months|years>'); const out = addTo(d, sign * Math.trunc(n), r[1]); return `${iso(d)} ${sign < 0 ? '−' : '+'} ${plural(Math.trunc(n), r[1].replace(/s$/, ''))} = **${nice(out)}**`; };
def('add', ['plus'], 'Add days/months/years to a date', 'add <date> <amount> <days|weeks|months|years>', addCmd(1));
def('subtract', ['minus', 'sub'], 'Subtract from a date', 'subtract <date> <amount> <days|weeks|months|years>', addCmd(-1));
def('weekday', ['dow'], 'Weekday of a date', 'weekday <date>', (a) => { const d = parseDate(a.join(' ')); return `${iso(d)} is a **${d.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })}** (${rel(days(today(), d))}).`; });
def('weeknumber', ['week', 'isoweek'], 'ISO week number', 'weeknumber [date]', (a) => { const d = a.length ? parseDate(a.join(' ')) : today(); const [y, w] = isoWeek(d); return `${iso(d)} is in **week ${w}** of ${y} (ISO 8601).`; });
def('dayofyear', ['doy'], 'Day of the year', 'dayofyear [date]', (a) => { const d = a.length ? parseDate(a.join(' ')) : today(); const y = d.getUTCFullYear(); const n = dayOfYear(d); const total = isLeap(y) ? 366 : 365; return `${iso(d)} is day **${n}** of ${total} (${total - n} left).`; });
def('leapyear', ['leap'], 'Is it a leap year?', 'leapyear [year]', (a) => { const y = a[0] ? Number(a[0]) : new Date().getUTCFullYear(); if (!Number.isInteger(y) || y < 1 || y > 9999)
    throw new UsageError('Give a year from 1 to 9999.'); let next = y; while (!isLeap(next))
    next += 1; return isLeap(y) ? `**${y}** is a leap year (366 days).` : `**${y}** is not a leap year. The next one is **${next}**.`; });
def('age', ['birthday'], 'Exact age from a birthday', 'age <birth date>', (a) => { const b = parseDate(a.join(' ')); const t = today(); if (b > t)
    throw new UsageError('That date is in the future.'); let next = utc(t.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate()); if (next < t)
    next = utc(t.getUTCFullYear() + 1, b.getUTCMonth(), b.getUTCDate()); return `**${span(ymd(b, t))}** old\n${plural(days(b, t), 'day')} lived • next birthday ${nice(next)} (${rel(days(t, next))})`; });
def('workdays', ['businessdays', 'working'], 'Working days between two dates', 'workdays <date> <date>', (a) => { const [x, r] = takeDate(a); const y = parseDate(r.join(' ')); const [lo, hi] = x <= y ? [x, y] : [y, x]; let n = 0; for (let d = +lo; d < +hi; d += DAY) {
    const w = new Date(d).getUTCDay();
    if (w && w < 6)
        n += 1;
} return `**${plural(n, 'working day')}** from ${iso(lo)} up to (not including) ${iso(hi)}\n-# Monday to Friday. Public holidays aren’t taken out.`; });
def('quarter', ['fiscal'], 'Quarter of a date', 'quarter [date]', (a) => { const d = a.length ? parseDate(a.join(' ')) : today(); const q = Math.floor(d.getUTCMonth() / 3) + 1; const start = utc(d.getUTCFullYear(), (q - 1) * 3, 1); const end = utc(d.getUTCFullYear(), q * 3, 0); return `${iso(d)} is in **Q${q} ${d.getUTCFullYear()}** (${iso(start)} to ${iso(end)}), calendar quarters.`; });
def('season', [], 'Season for a hemisphere', 'season [date] [north|south]', (a) => { const south = /south/i.test(a.join(' ')); const rest = a.filter((x) => !/^(north|south)$/i.test(x)); const d = rest.length ? parseDate(rest.join(' ')) : today(); const md = (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); const n = md >= 320 && md < 621 ? 'Spring 🌱' : md >= 621 && md < 923 ? 'Summer ☀️' : md >= 923 && md < 1221 ? 'Autumn 🍂' : 'Winter ❄️'; const flip = { 'Spring 🌱': 'Autumn 🍂', 'Autumn 🍂': 'Spring 🌱', 'Summer ☀️': 'Winter ❄️', 'Winter ❄️': 'Summer ☀️' }; return `${iso(d)} is **${south ? flip[n] : n}** in the ${south ? 'southern' : 'northern'} hemisphere.\n-# Astronomical seasons.`; });
def('zodiac', ['star', 'sign'], 'Western zodiac sign for a date', 'zodiac <date>', (a) => { const d = parseDate(a.join(' ')); return `${iso(d)} is **${zodiac(d)}**.`; });
def('chinesezodiac', ['cz', 'chinese'], 'Chinese zodiac animal', 'chinesezodiac <year>', (a) => { const y = a[0] && /^\d{4}$/.test(a[0]) ? Number(a[0]) : parseDate(a.join(' ')).getUTCFullYear(); return `**${y}** is the year of the **${ANIMALS[((y % 12) + 12) % 12]}**.\n-# By calendar year. Early January and February births may belong to the previous animal, because the Chinese year starts at the lunar new year.`; });
def('birthstone', ['stone'], 'Birthstone for a month', 'birthstone <month name or number>', (a) => { const t = (a[0] ?? '').toLowerCase(); let m = /^\d+$/.test(t) ? Number(t) - 1 : MONTHS.findIndex((x) => x.startsWith(t.slice(0, 3))); if (!(m >= 0 && m < 12) || !t)
    throw new UsageError('Give a month, like march or 3.'); return `**${cap(MONTHS[m])}**: ${STONES[m]}`; });
def('generation', ['gen'], 'Generation for a birth year', 'generation <year>', (a) => { const y = Number(a[0]); if (!Number.isInteger(y))
    throw new UsageError('Give a birth year.'); const g = GENS.find(([lo, hi]) => y >= lo && y <= hi); return g ? `Born **${y}**: **${g[2]}** (${g[0]}–${g[1]})` : `Born **${y}**: outside the usual generation ranges (1901 to 2024).`; });
def('nextweekday', ['next'], 'Next Friday etc.', 'nextweekday <monday…sunday>', (a) => { const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']; const i = names.findIndex((n) => n.startsWith((a[0] ?? 'x').toLowerCase().slice(0, 3))); if (i < 0)
    throw new UsageError('Give a weekday, like friday.'); const t = today(); const add = ((i - t.getUTCDay() + 7) % 7) || 7; const d = new Date(+t + add * DAY); return `Next **${cap(names[i])}** is **${nice(d)}** (${rel(add)}).`; });
def('julian', ['jd'], 'Julian day number', 'julian [date]', (a) => { const d = a.length ? parseDate(a.join(' ')) : today(); return `${iso(d)} is Julian day **${(+d / DAY + 2440587.5).toLocaleString('en-GB', { maximumFractionDigits: 1 })}** (at 00:00 UTC).`; });
def('daysinmonth', ['dim', 'monthlength'], 'Days in a month', 'daysinmonth <month> [year]', (a) => { const t = (a[0] ?? '').toLowerCase(); const m = /^\d+$/.test(t) ? Number(t) - 1 : MONTHS.findIndex((x) => x.startsWith(t.slice(0, 3))); if (!t || !(m >= 0 && m < 12))
    throw new UsageError('Give a month, like february or 2.'); const y = Number(a[1]) || new Date().getUTCFullYear(); return `**${cap(MONTHS[m])} ${y}** has **${dim(y, m)} days**.`; });
def('easter', [], 'Easter date for a year', 'easter [year]', (a) => { const y = a[0] ? Number(a[0]) : new Date().getUTCFullYear(); if (!Number.isInteger(y) || y < 1583 || y > 4099)
    throw new UsageError('Give a year from 1583 to 4099 (Gregorian calendar).'); const e = easter(y); return `Easter Sunday ${y}: **${nice(e)}** (${rel(days(today(), e))})\nGood Friday ${iso(new Date(+e - 2 * DAY))} • Easter Monday ${iso(new Date(+e + DAY))}\n-# Western (Gregorian) Easter.`; });
def('moonphase', ['moon'], 'Moon phase', 'moonphase [date]', (a) => { const d = a.length ? parseDate(a.join(' ')) : new Date(); const age = moonAge(d); const lit = (1 - Math.cos(2 * Math.PI * age / SYNODIC)) / 2; const name = PHASES.find(([cut]) => age < cut)[1]; const next = age < SYNODIC / 2 ? `Full moon in about ${(SYNODIC / 2 - age).toFixed(1)} days` : `New moon in about ${(SYNODIC - age).toFixed(1)} days`; return `**${name}**\nAge ${age.toFixed(1)} days • about ${Math.round(lit * 100)}% lit\n${next}\n-# Average-cycle estimate, good to about half a day.`; });
def('worldclock', ['clock', 'zones'], 'Several time zones at once', 'worldclock [zone…]', (a) => { const picks = (a.length ? a : ['london', 'ny', 'la', 'paris', 'dubai', 'mumbai', 'tokyo', 'sydney']).slice(0, 12); const now = Date.now(); return ['**World clock**', ...picks.map((p) => { const tz = zone(p); return `**${p.length > 3 ? cap(p) : p.toUpperCase()}**  ${clock(tz, now)}`; })].join('\n'); });
def('convert', ['tz', 'timezone'], 'Convert a time between zones', 'convert <time> <from zone> <to zone…>', (a) => {
    const [h, m] = parseTime(a[0]);
    const from = zone(a[1]);
    const targets = a.slice(2);
    if (!targets.length)
        throw new UsageError('Usage: date convert <time> <from zone> <to zone…>. Example: date convert 18:00 london tokyo ny');
    const n = new Date();
    const guess = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), h, m);
    let at = guess - offset(from, guess);
    at = guess - offset(from, at);
    return [`**${a[0]}** in ${a[1]} is`, ...targets.slice(0, 10).map((t) => `**${clock(zone(t), at)}** in ${t}`)].join('\n');
});
def('timestamps', ['timestamp', 'ts'], 'One date in every Discord timestamp style', 'timestamps [date] [time]', (a, ctx) => {
    let d = today();
    let rest = a;
    if (a.length) {
        try {
            [d, rest] = takeDate(a);
        }
        catch (e) {
            if (!/^\d{1,2}(:\d{2})?\s*(am|pm)?$/i.test(a[0]))
                throw e;
        }
    }
    const [h, mi] = rest[0] ? parseTime(rest[0]) : [new Date().getUTCHours(), new Date().getUTCMinutes()];
    const unix = Math.floor((+d + h * 3600_000 + mi * 60_000) / 1000);
    const styles = { t: 'Short time', T: 'Long time', d: 'Short date', D: 'Long date', f: 'Short date and time', F: 'Long date and time', R: 'Relative' };
    return [`**${iso(d)} ${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')} UTC**`, ...Object.entries(styles).map(([k, label]) => `<t:${unix}:${k}> • ${label} • \`<t:${unix}:${k}>\``)].join('\n');
});

/* ------------------------------------------- 2026-11-08h: dst */
const offsetName = (ms) => { const m = Math.round(ms / 60000); const sign = m < 0 ? '−' : '+'; const a = Math.abs(m); return `UTC${sign}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, '0')}` : ''}`; };
function transitions(tz, year) {
    const out = [];
    let prev = Date.UTC(year, 0, 1, 12);
    for (let d = 1; d <= 366; d += 1) {
        const next = Date.UTC(year, 0, 1 + d, 12);
        if (new Date(next).getUTCFullYear() !== year)
            break;
        if (offset(tz, next) !== offset(tz, prev)) {
            let lo = prev;
            let hi = next;
            while (hi - lo > 60_000) {
                const mid = Math.floor((lo + hi) / 120_000) * 60_000;
                if (offset(tz, mid) === offset(tz, prev))
                    lo = mid;
                else
                    hi = mid;
            }
            out.push({ at: hi, from: offset(tz, prev), to: offset(tz, next) });
        }
        prev = next;
    }
    return out;
}
def('dst', ['daylightsaving', 'clockchange', 'clockschange'], 'When the clocks change in a place', 'dst [zone] [year]', (a) => {
    const yr = a.find((x) => /^\d{4}$/.test(x));
    const year = yr ? Number(yr) : new Date().getUTCFullYear();
    if (year < 1970 || year > 2100)
        throw new UsageError('Pick a year from 1970 to 2100.');
    const name = a.filter((x) => x !== yr).join(' ') || 'london';
    const tz = zone(name);
    const list = transitions(tz, year);
    const head = `${emoji('clock_violet')} **${tz}, ${year}**`;
    if (!list.length)
        return `${head}\nNo clock changes this year. The time stays at **${offsetName(offset(tz, Date.UTC(year, 5, 1)))}** all year.`;
    return `${head}\n${list.map((t) => { const before = new Date(t.at + t.from); const after = new Date(t.at + t.to); const fwd = t.to > t.from; const hm = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; return `**${nice(new Date(Date.UTC(before.getUTCFullYear(), before.getUTCMonth(), before.getUTCDate())))}**: at ${hm(before)} the clocks go ${fwd ? 'forward' : 'back'} ${Math.abs(t.to - t.from) / 3600000 === 1 ? 'one hour' : `${fmtHours(Math.abs(t.to - t.from))}`} to ${hm(after)} (${offsetName(t.from)} to ${offsetName(t.to)}) • <t:${Math.floor(t.at / 1000)}:R>`; }).join('\n')}\n-# Local times, from the time-zone data on the server. Governments can change the rules at short notice.`;
});
const fmtHours = (ms) => { const m = Math.round(ms / 60000); return m % 60 ? `${m} minutes` : `${m / 60} hours`; };

/* ------------------------------------------- 2026-11-09: calendar */
def('calendar', ['month', 'monthview'], 'A month as a text calendar', 'calendar [month] [year]', (a) => {
    let y = new Date().getUTCFullYear(); let m = new Date().getUTCMonth(); let ym;
    for (const x of a) {
        const t = x.toLowerCase();
        if ((ym = /^(\d{4})-(\d{1,2})$/.exec(t))) { y = Number(ym[1]); m = Number(ym[2]) - 1; }
        else if (/^\d{4}$/.test(t)) y = Number(t);
        else if (/^\d{1,2}$/.test(t)) m = Number(t) - 1;
        else if (t.length >= 3 && MONTHS.findIndex((n) => n.startsWith(t.slice(0, 3))) >= 0) m = MONTHS.findIndex((n) => n.startsWith(t.slice(0, 3)));
        else throw new UsageError('Usage: date calendar [month] [year], like: date calendar march 2027 or date calendar 2027-03');
    }
    if (m < 0 || m > 11 || y < 1 || y > 9999) throw new UsageError('Give a month from 1 to 12 and a year from 1 to 9999.');
    const first = (new Date(Date.UTC(2000, m, 1)).setUTCFullYear(y) && new Date(Date.UTC(y, m, 1)));
    first.setUTCFullYear(y); const start = (first.getUTCDay() + 6) % 7; const n = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const t = today(); const rows = ['Mo Tu We Th Fr Sa Su']; let row = '   '.repeat(start);
    for (let d = 1; d <= n; d += 1) {
        row += `${String(d).padStart(2)} `;
        if ((start + d) % 7 === 0) { rows.push(row.trimEnd()); row = ''; }
    }
    if (row.trim()) rows.push(row.trimEnd());
    const title = `${cap(MONTHS[m])} ${y}`;
    return `${emoji('clock_violet')} **${title}**\n\`\`\`\n${title.padStart(10 + Math.floor(title.length / 2)).slice(0, 40)}\n${rows.join('\n')}\n\`\`\`\n-# Weeks start on Monday. ${t.getUTCFullYear() === y && t.getUTCMonth() === m ? `Today is day ${t.getUTCDate()}. ` : ''}Week numbers: use date weeknumber.`;
});


export const date = defineCommand({
    name: 'date',
    aliases: ['dates', 'cal'],
    module: 'Utility',
    description: 'Date maths, ages, week numbers, moon phase and time zones',
    cooldown: { uses: 8, windowMs: 20_000, scope: 'user' },
    subcommands: S,
});
