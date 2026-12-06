/**
 * Calc: small calculators, one job each.
 *
 *   ,calc money tip 42.50 15       → tip and total
 *   ,calc money loan 12000 6.9 5   → monthly payment, total interest
 *   ,calc physics ohm v=12 r=4     → solves Ohm's law for what is missing
 *   ,calc fn sin 30                → maths functions (degrees by default)
 *
 * Numbers can have commas and a trailing %. Pure arithmetic, nothing stored.
 */
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { fmtNum } from './unit.js';

const n = (raw, what) => {
    const v = Number(String(raw ?? '').replace(/[,£$€%]/g, ''));
    if (raw === undefined || raw === '' || !Number.isFinite(v))
        throw new UsageError(`Give ${what} as a number.`);
    return v;
};
const opt = (raw, fallback) => (raw === undefined || raw === '' ? fallback : n(raw, 'that'));
const money = (v) => v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const f = fmtNum;
/** `v=12 r=4` → { v: 12, r: 4 }. */
const named = (args) => Object.fromEntries(args.map((a) => a.match(/^([a-z]+)=(-?[\d.,e]+)$/i)).filter(Boolean).map(([, k, v]) => [k.toLowerCase(), n(v, k)]));
const lines = (title, rows) => ({ title, description: rows.filter(Boolean).join('\n') });

const MONEY = [
    ['tip', 'Tip and total for a bill', '<bill> [percent] [people]', (a) => { const b = n(a[0], 'the bill'), p = opt(a[1], 15), k = Math.max(1, opt(a[2], 1)); const t = b * p / 100; return lines('Tip', [`Tip (${p}%): **${money(t)}**`, `Total: **${money(b + t)}**`, k > 1 ? `Each of ${k}: **${money((b + t) / k)}**` : null]); }],
    ['split', 'Split a bill evenly', '<bill> <people>', (a) => { const b = n(a[0], 'the bill'), k = n(a[1], 'the number of people'); if (k < 1) throw new UsageError('At least 1 person.'); return lines('Split', [`**${money(b / k)}** each (${k} people)`]); }],
    ['discount', 'Price after a discount', '<price> <percent>', (a) => { const p = n(a[0], 'the price'), d = n(a[1], 'the discount'); return lines('Discount', [`You save **${money(p * d / 100)}**`, `You pay **${money(p * (1 - d / 100))}**`]); }],
    ['vat', 'Add or remove VAT / sales tax', '<sum> [rate] [add|remove]', (a) => { const x = n(a[0], 'the amount'), r = opt(a[1], 20); const remove = /^rem|^ex|^-/i.test(a[2] ?? ''); return remove ? lines('VAT removed', [`Before tax: **${money(x / (1 + r / 100))}**`, `Tax: **${money(x - x / (1 + r / 100))}**`]) : lines('VAT added', [`Tax (${r}%): **${money(x * r / 100)}**`, `Total: **${money(x * (1 + r / 100))}**`]); }],
    ['loan', 'Monthly payment on a loan', '<sum> <rate> <years>', (a) => { const P = n(a[0], 'the amount'), r = n(a[1], 'the yearly rate') / 1200, m = n(a[2], 'the years') * 12; const pay = r ? P * r / (1 - (1 + r) ** -m) : P / m; return lines('Loan', [`Monthly: **${money(pay)}**`, `Total paid: **${money(pay * m)}**`, `Interest: **${money(pay * m - P)}**`]); }],
    ['mortgage', 'Mortgage payment with a deposit', '<price> <deposit> <rate> <years>', (a) => { const P = n(a[0], 'the price') - n(a[1], 'the deposit'), r = n(a[2], 'the rate') / 1200, m = n(a[3], 'the years') * 12; const pay = r ? P * r / (1 - (1 + r) ** -m) : P / m; return lines('Mortgage', [`Borrowing: **${money(P)}**`, `Monthly: **${money(pay)}**`, `Total interest: **${money(pay * m - P)}**`]); }],
    ['compound', 'Compound interest growth', '<start> <rate> <years> [monthly]', (a) => { const s = n(a[0], 'the start amount'), r = n(a[1], 'the yearly rate') / 1200, m = n(a[2], 'the years') * 12, add = opt(a[3], 0); let v = s; for (let i = 0; i < m; i++) v = v * (1 + r) + add; return lines('Compound interest', [`After ${m / 12} years: **${money(v)}**`, `You put in: **${money(s + add * m)}**`, `Growth: **${money(v - s - add * m)}**`]); }],
    ['simple', 'Simple interest', '<sum> <rate> <years>', (a) => { const p = n(a[0], 'the amount'), r = n(a[1], 'the rate'), y = n(a[2], 'the years'); return lines('Simple interest', [`Interest: **${money(p * r * y / 100)}**`, `Total: **${money(p * (1 + r * y / 100))}**`]); }],
    ['savings', 'How long to reach a savings goal', '<goal> <monthly> [have]', (a) => { const g = n(a[0], 'the goal'), m = n(a[1], 'the monthly amount'), h = opt(a[2], 0); if (m <= 0) throw new UsageError('Save more than 0 a month.'); const months = Math.ceil(Math.max(0, g - h) / m); return lines('Savings goal', [`**${months}** months (${f(months / 12)} years)`]); }],
    ['inflation', 'What money is worth after inflation', '<sum> <rate> <years>', (a) => { const x = n(a[0], 'the amount'), r = n(a[1], 'the rate'), y = n(a[2], 'the years'); return lines('Inflation', [`Buying power after ${y} years: **${money(x / (1 + r / 100) ** y)}**`, `Same goods will cost **${money(x * (1 + r / 100) ** y)}**`]); }],
    ['roi', 'Return on investment', '<cost> <return>', (a) => { const c = n(a[0], 'the cost'), r = n(a[1], 'the return'); return lines('ROI', [`Profit: **${money(r - c)}**`, `ROI: **${f((r - c) / c * 100)}%**`]); }],
    ['margin', 'Profit margin and markup', '<cost> <price>', (a) => { const c = n(a[0], 'the cost'), p = n(a[1], 'the price'); return lines('Margin', [`Profit: **${money(p - c)}**`, `Margin: **${f((p - c) / p * 100)}%**`, `Markup: **${f((p - c) / c * 100)}%**`]); }],
    ['breakeven', 'Units needed to break even', '<fixed> <price> <cost>', (a) => { const fx = n(a[0], 'the fixed costs'), p = n(a[1], 'the price'), c = n(a[2], 'the cost per unit'); if (p <= c) throw new UsageError('Price has to be above the cost per unit.'); return lines('Break-even', [`**${Math.ceil(fx / (p - c)).toLocaleString('en-GB')}** units`]); }],
    ['salary', 'Hourly ↔ yearly pay', '<pay> [hours]', (a) => { const x = n(a[0], 'the pay'), h = opt(a[1], 40); const hourly = x > 500 ? x / 52 / h : x; return lines('Salary', [`Hourly: **${money(hourly)}**`, `Weekly: **${money(hourly * h)}**`, `Monthly: **${money(hourly * h * 52 / 12)}**`, `Yearly: **${money(hourly * h * 52)}**`]); }],
    ['percentoff', 'What percent off a price is', '<was> <now>', (a) => { const w = n(a[0], 'the old price'), x = n(a[1], 'the new price'); return lines('Percent off', [`**${f((w - x) / w * 100)}%** off (save ${money(w - x)})`]); }],
    ['unitprice', 'Compare price per unit', '<price1> <qty1> <price2> <qty2>', (a) => { const u1 = n(a[0], 'price 1') / n(a[1], 'quantity 1'), u2 = n(a[2], 'price 2') / n(a[3], 'quantity 2'); return lines('Unit price', [`A: **${f(u1)}** per unit`, `B: **${f(u2)}** per unit`, `**${u1 === u2 ? 'Same value' : u1 < u2 ? 'A' : 'B'}** is the better deal${u1 !== u2 ? ` by ${f(Math.abs(u1 - u2) / Math.max(u1, u2) * 100)}%` : ''}`]); }],
];

const PHYS = [
    ['ohm', "Ohm's law: give two of v= i= r=", '<values>', (a) => { const v = named(a); if (Object.keys(v).length < 2) throw new UsageError('Give two of v=, i=, r=.', 'Example: `calc physics ohm v=12 r=4`'); const V = v.v ?? v.i * v.r, I = v.i ?? V / v.r, R = v.r ?? V / I; return lines("Ohm's law", [`V = **${f(V)}** volts`, `I = **${f(I)}** amps`, `R = **${f(R)}** ohms`, `P = **${f(V * I)}** watts`]); }],
    ['speed', 'Speed, distance, time: give two of d= t= s=', '<values>', (a) => { const v = named(a); const d = v.d ?? v.s * v.t, t = v.t ?? d / v.s, s = v.s ?? d / t; if (![d, t, s].every(Number.isFinite)) throw new UsageError('Give two of d=, t=, s=.'); return lines('Speed', [`Distance: **${f(d)}**`, `Time: **${f(t)}**`, `Speed: **${f(s)}**`]); }],
    ['force', 'Force = mass × acceleration', '<mass_kg> <accel>', (a) => lines('Force', [`**${f(n(a[0], 'the mass') * n(a[1], 'the acceleration'))}** newtons`])],
    ['kinetic', 'Kinetic energy ½mv²', '<mass_kg> <speed_ms>', (a) => lines('Kinetic energy', [`**${f(0.5 * n(a[0], 'the mass') * n(a[1], 'the speed') ** 2)}** joules`])],
    ['potential', 'Potential energy mgh', '<mass_kg> <height_m>', (a) => lines('Potential energy', [`**${f(n(a[0], 'the mass') * 9.80665 * n(a[1], 'the height'))}** joules`])],
    ['density', 'Density = mass / volume', '<mass> <volume>', (a) => lines('Density', [`**${f(n(a[0], 'the mass') / n(a[1], 'the volume'))}** per unit volume`])],
    ['power', 'Power = work / time', '<joules> <time_s>', (a) => lines('Power', [`**${f(n(a[0], 'the work') / n(a[1], 'the time'))}** watts`])],
    ['wavelength', 'Wavelength from frequency (light)', '<hertz> [speed]', (a) => { const fr = n(a[0], 'the frequency'), c = opt(a[1], 299792458); return lines('Wavelength', [`**${f(c / fr)}** metres`]); }],
    ['freefall', 'Fall time and impact speed', '<height_m>', (a) => { const h = n(a[0], 'the height'); const t = Math.sqrt(2 * h / 9.80665); return lines('Free fall', [`Time: **${f(t)}** s`, `Speed: **${f(9.80665 * t)}** m/s (${f(9.80665 * t * 3.6)} km/h)`, '-# No air resistance.']); }],
    ['momentum', 'Momentum = mass × velocity', '<mass_kg> <velocity>', (a) => lines('Momentum', [`**${f(n(a[0], 'the mass') * n(a[1], 'the velocity'))}** kg·m/s`])],
    ['electricity', 'Running cost of a device', '<watts> <hours_per_day> <price_per_kwh>', (a) => { const kwh = n(a[0], 'the watts') * n(a[1], 'the hours') / 1000; const p = n(a[2], 'the price'); return lines('Electricity cost', [`Per day: **${money(kwh * p)}** (${f(kwh)} kWh)`, `Per month: **${money(kwh * p * 30.44)}**`, `Per year: **${money(kwh * p * 365)}**`]); }],
    ['gforce', 'G-force of a turn', '<speed_ms> <radius_m>', (a) => lines('G-force', [`**${f(n(a[0], 'the speed') ** 2 / n(a[1], 'the radius') / 9.80665)}** g`])],
];

const EVERY = [
    ['average', 'Average of numbers', '<numbers>', (a) => { const xs = a.map((x) => n(x, 'every value')); return lines('Average', [`**${f(xs.reduce((s, x) => s + x, 0) / xs.length)}** from ${xs.length} numbers`]); }],
    ['grade', 'Percentage score', '<score> <out_of>', (a) => { const s = n(a[0], 'the score'), t = n(a[1], 'the total'); const p = s / t * 100; return lines('Grade', [`**${f(p)}%**`, `Letter: **${p >= 90 ? 'A*' : p >= 80 ? 'A' : p >= 70 ? 'B' : p >= 60 ? 'C' : p >= 50 ? 'D' : p >= 40 ? 'E' : 'U'}**`]); }],
    ['gpa', 'GPA from letter grades', '<grades>', (a) => { const pts = { 'a+': 4, a: 4, 'a-': 3.7, 'b+': 3.3, b: 3, 'b-': 2.7, 'c+': 2.3, c: 2, 'c-': 1.7, 'd+': 1.3, d: 1, f: 0 }; const g = a.map((x) => pts[x.toLowerCase()]); if (!g.length || g.some((x) => x === undefined)) throw new UsageError('Give letter grades like A B+ C.'); return lines('GPA', [`**${f(g.reduce((s, x) => s + x, 0) / g.length)}** on a 4.0 scale`]); }],
    ['fuelcost', 'Fuel cost of a trip', '<distance> <per_100> <price>', (a) => { const litres = n(a[0], 'the distance') * n(a[1], 'the fuel per 100') / 100; return lines('Fuel cost', [`Fuel: **${f(litres)}**`, `Cost: **${money(litres * n(a[2], 'the price'))}**`]); }],
    ['paint', 'Paint needed for a room', '<width_m> <length_m> <height_m> [coats]', (a) => { const w = n(a[0], 'the width'), l = n(a[1], 'the length'), h = n(a[2], 'the height'), c = opt(a[3], 2); const area = 2 * (w + l) * h; return lines('Paint', [`Wall area: **${f(area)} m²**`, `Paint: **${f(area * c / 10)} litres** (${c} coats, 10 m² per litre)`]); }],
    ['tiles', 'Tiles needed for a floor', '<area_m2> <tile_cm> [waste%]', (a) => { const area = n(a[0], 'the area'), t = n(a[1], 'the tile size') / 100, w = opt(a[2], 10); return lines('Tiles', [`**${Math.ceil(area / (t * t) * (1 + w / 100))}** tiles (${w}% extra for cuts)`]); }],
    ['recipe', 'Scale a recipe amount', '<qty> <serves> <want>', (a) => lines('Recipe', [`Use **${f(n(a[0], 'the amount') * n(a[2], 'the servings you want') / n(a[1], 'what it serves'))}**`])],
    ['sleep', 'When to wake up (90-minute cycles)', '[bedtime_hh:mm]', (a) => { const m = String(a[0] ?? '').match(/^(\d{1,2}):(\d{2})$/); const now = new Date(); const start = m ? Number(m[1]) * 60 + Number(m[2]) : now.getUTCHours() * 60 + now.getUTCMinutes(); const at = (k) => { const t = (start + 15 + k * 90) % 1440; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; }; return lines('Wake-up times', [[4, 5, 6].map((k) => `**${at(k)}** (${k} cycles)`).join(' · '), '-# Includes 15 minutes to fall asleep. Times are UTC unless you give a bedtime.']); }],
    ['countdown', 'Days until a date', '<yyyy-mm-dd>', (a) => { const d = new Date(`${a[0]}T00:00:00Z`); if (Number.isNaN(d.getTime())) throw new UsageError('Give a date like 2026-12-25.'); const days = Math.ceil((d - Date.now()) / 86_400_000); return lines('Countdown', [`**${Math.abs(days)}** days ${days >= 0 ? 'to go' : 'ago'}`]); }],
    ['ratio', 'Scale a ratio to a total', '<a> <b> <total>', (a) => { const x = n(a[0], 'a'), y = n(a[1], 'b'), t = n(a[2], 'the total'); return lines('Ratio', [`**${f(t * x / (x + y))}** : **${f(t * y / (x + y))}**`]); }],
    ['aspect', 'Missing side of an aspect ratio', '<w_ratio> <h_ratio> <width>', (a) => lines('Aspect ratio', [`Height: **${f(n(a[2], 'the width') * n(a[1], 'the height ratio') / n(a[0], 'the width ratio'))}**`])],
    ['readingtime', 'Reading time for a word count', '<words> [wpm]', (a) => { const m = n(a[0], 'the words') / opt(a[1], 238); return lines('Reading time', [`About **${f(Math.ceil(m))} minutes**`]); }],
];

const deg = (x) => x * Math.PI / 180;
const FN = [
    ['sin', 'Sine (degrees)', (x) => Math.sin(deg(x))], ['cos', 'Cosine (degrees)', (x) => Math.cos(deg(x))], ['tan', 'Tangent (degrees)', (x) => Math.tan(deg(x))],
    ['asin', 'Inverse sine → degrees', (x) => Math.asin(x) * 180 / Math.PI], ['acos', 'Inverse cosine → degrees', (x) => Math.acos(x) * 180 / Math.PI], ['atan', 'Inverse tangent → degrees', (x) => Math.atan(x) * 180 / Math.PI],
    ['sinh', 'Hyperbolic sine', Math.sinh], ['cosh', 'Hyperbolic cosine', Math.cosh], ['tanh', 'Hyperbolic tangent', Math.tanh],
    ['ln', 'Natural log', Math.log], ['log2', 'Log base 2', Math.log2], ['log10', 'Log base 10', Math.log10],
    ['exp', 'e to the power x', Math.exp], ['abs', 'Absolute value', Math.abs], ['floor', 'Round down', Math.floor],
    ['ceil', 'Round up', Math.ceil], ['sign', 'Sign (-1, 0, 1)', Math.sign], ['reciprocal', '1 ÷ x', (x) => 1 / x],
    ['square', 'x²', (x) => x * x], ['cube', 'x³', (x) => x ** 3], ['torad', 'Degrees → radians', deg], ['todeg', 'Radians → degrees', (x) => x * 180 / Math.PI],
    ['gamma', 'Gamma function Γ(x)', (x) => { const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]; const G = (z) => { if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * G(1 - z)); z -= 1; let s = c[0]; for (let i = 1; i < g + 2; i++) s += c[i] / (z + i); const t = z + g + 0.5; return Math.sqrt(2 * Math.PI) * t ** (z + 0.5) * Math.exp(-t) * s; }; return G(x); }],
];

const build = (group, list) => Object.fromEntries(list.map(([name, description, args, fn]) => [name, {
    name, module: 'Utility', dmSafe: true, description, usage: `calc ${group} ${name} ${args}`,
    examples: [`calc ${group} ${name}`],
    execute: async (ctx) => ctx.send(fn(ctx.args.filter((x) => !/^(to|by|of|at|for)$/i.test(x)))),
}]));
const fnGroup = Object.fromEntries(FN.map(([name, description, fn]) => [name, {
    name, module: 'Utility', dmSafe: true, description, usage: `calc fn ${name} <x>`, examples: [`calc fn ${name} 30`],
    execute: async (ctx) => {
        const x = n(ctx.args[0], 'x');
        const y = fn(x);
        if (!Number.isFinite(y))
            throw new UsageError(`${name}(${f(x)}) is not a real number.`);
        return ctx.reply(`**${name}(${f(x)})** = **${f(y)}**`);
    },
}]));

export const calc = defineCommand({
    name: 'calc',
    aliases: ['calculate', 'calculator'],
    module: 'Utility',
    dmSafe: true,
    description: 'Calculators: tips, loans, interest, physics, paint, sleep, maths functions',
    cooldown: { uses: 10, windowMs: 20_000, scope: 'user' },
    subcommands: {
        money: { name: 'money', module: 'Utility', description: 'Tips, loans, interest, VAT, salary, margins', subcommands: build('money', MONEY) },
        physics: { name: 'physics', module: 'Utility', description: "Ohm's law, speed, force, energy, electricity cost", subcommands: build('physics', PHYS) },
        everyday: { name: 'everyday', module: 'Utility', description: 'Grades, GPA, fuel, paint, tiles, sleep, countdowns', subcommands: build('everyday', EVERY) },
        fn: { name: 'fn', module: 'Utility', description: 'Maths functions: trig, logs, powers, gamma', subcommands: fnGroup },
    },
});
