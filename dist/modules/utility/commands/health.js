/**
 * Health.
 *
 * Fitness and wellbeing calculators: BMI, energy needs, macros, heart-rate
 * zones, running pace and race prediction, one-rep max, barbell plates,
 * sleep cycles and more. Pure JavaScript, nothing stored.
 *
 * These are estimates from standard formulas, not medical advice, and every
 * reply says so. Metric by default; kg/lb/st and cm/m/in/ft are understood
 * (70kg, 154lb, 180cm, 5ft10, 5'10"). Typed-only.
 */
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
const NOTE = '-# An estimate from a standard formula, not medical advice.';
const fmt = (n, d = 1) => n.toLocaleString('en-GB', { maximumFractionDigits: d });
const WEIGHT = { kg: 1, kgs: 1, lb: 0.45359237, lbs: 0.45359237, st: 6.35029318, g: 0.001 };
const LENGTH = { cm: 1, m: 100, in: 2.54, ft: 30.48, mm: 0.1 };
/** Turns tokens like "70 kg", "5ft10", "5'10\"" and "180" into [{n, unit}]. */
function quantities(args) {
    const out = [];
    for (let i = 0; i < args.length; i += 1) {
        const a = String(args[i]).toLowerCase().replace(/,/g, '');
        let m = /^(\d+)(?:ft|')(\d+(?:\.\d+)?)(?:in|")?$/.exec(a);
        if (m) {
            out.push({ n: (+m[1] * 30.48) + (+m[2] * 2.54), unit: 'cm' });
            continue;
        }
        m = /^(\d+(?:\.\d+)?)([a-z"']*)$/.exec(a);
        if (!m) {
            out.push({ word: a });
            continue;
        }
        let unit = m[2].replace('"', 'in').replace("'", 'ft');
        if (!unit && /^[a-z]+$/.test(String(args[i + 1] ?? '').toLowerCase()) && (WEIGHT[args[i + 1].toLowerCase()] || LENGTH[args[i + 1].toLowerCase()]) && (args[i + 1].toLowerCase() !== 'm' || (+m[1] < 3 && m[1].includes('.')))) {
            unit = args[i + 1].toLowerCase();
            i += 1;
        }
        out.push({ n: +m[1], unit });
    }
    return out;
}
const num = (q, what, min = 0, max = Infinity) => {
    if (q?.n === undefined || !(q.n > min) || q.n > max)
        throw new UsageError(`Give ${what} as a number${max < Infinity ? ` (up to ${max})` : ''}.`);
    return q.n;
};
const kg = (q, what = 'your weight') => { const n = num(q, what); const f = q.unit ? WEIGHT[q.unit] : 1; if (!f)
    throw new UsageError(`I don’t know the unit “${q.unit}”. Use kg, lb or st.`); const v = n * f; if (v < 20 || v > 400)
    throw new UsageError('That weight looks off. Check the number and the unit.'); return v; };
const cm = (q, what = 'your height') => { if (q?.unit && !LENGTH[q.unit])
    throw new UsageError(`I don’t know the unit “${q.unit}”. Use cm, m, in or ft.`); const v = q?.unit === 'cm' && q.fromFeet ? q.n : num(q, what) * (LENGTH[q.unit || 'cm'] ?? 1); const h = v < 3 ? v * 100 : v; if (h < 80 || h > 260)
    throw new UsageError('That height looks off. Check the number and the unit.'); return h; };
const sex = (words) => { const w = words.map((x) => x.word ?? '').find((x) => /^(m|male|man|f|female|woman)$/.test(x)); if (!w)
    throw new UsageError('Add m or f (the formulas differ by sex).'); return w[0]; };
const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, athlete: 1.9, veryactive: 1.9 };
const mifflin = (w, h, age, s) => 10 * w + 6.25 * h - 5 * age + (s === 'm' ? 5 : -161);
const words = (qs) => qs.filter((q) => q.word);
const nums = (qs) => qs.filter((q) => q.n !== undefined);
const clock = (s) => { const t = Math.round(s); const h = Math.floor(t / 3600); const m = Math.floor((t % 3600) / 60); const x = t % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
function parseTime(text) {
    const parts = String(text ?? '').split(':').map(Number);
    if (parts.length < 2 || parts.length > 3 || parts.some((p) => !Number.isFinite(p) || p < 0))
        throw new UsageError('Give a time as mm:ss or h:mm:ss, like 25:30 or 1:45:00.');
    return parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0] * 3600 + parts[1] * 60 + parts[2];
}
const RACES = { '5k': 5, '10k': 10, half: 21.0975, halfmarathon: 21.0975, marathon: 42.195, '1mile': 1.609344, mile: 1.609344, '3k': 3, '15k': 15 };
function distance(text) {
    const t = String(text ?? '').toLowerCase().replace(/\s/g, '');
    if (RACES[t])
        return RACES[t];
    const m = /^(\d+(?:\.\d+)?)(km|k|mi|m|miles|mile)?$/.exec(t);
    if (!m)
        throw new UsageError('Give a distance like 5k, 10km, 6.2mi, half or marathon.');
    const n = +m[1];
    return !m[2] || m[2] === 'km' || m[2] === 'k' ? n : m[2] === 'm' ? n / 1000 : n * 1.609344;
}
const S = {};
const def = (name, aliases, description, usage, fn) => { S[name] = { name, aliases, module: 'Utility', description, usage: `health ${usage}`, examples: [`health ${usage}`], execute: async (ctx) => ctx.reply(fn(quantities(ctx.args), ctx.args)) }; };
def('bmi', [], 'Body mass index', 'bmi <weight> <height>   e.g. bmi 70kg 180cm', (q) => {
    const w = kg(q[0]);
    const h = cm(q[1]);
    const v = w / (h / 100) ** 2;
    const cat = v < 18.5 ? 'Underweight' : v < 25 ? 'Healthy range' : v < 30 ? 'Overweight' : 'Obese';
    return `**BMI ${fmt(v)}**: ${cat}\nFor ${fmt(h, 0)} cm the 18.5 to 24.9 range is ${fmt(18.5 * (h / 100) ** 2)} to ${fmt(24.9 * (h / 100) ** 2)} kg.\n-# BMI can’t tell muscle from fat and is less reliable for athletes, older people and children. ${NOTE.slice(3)}`;
});
def('bmr', [], 'Basal metabolic rate', 'bmr <weight> <height> <age> <m|f>', (q) => { const n = nums(q); const v = mifflin(kg(n[0]), cm(n[1]), num(n[2], 'your age', 0, 120), sex(words(q))); return `**BMR ${fmt(v, 0)} kcal a day**: what your body burns at complete rest (Mifflin-St Jeor).\n${NOTE}`; });
def('tdee', ['maintenance'], 'Daily energy needs', 'tdee <weight> <height> <age> <m|f> [sedentary|light|moderate|active|athlete]', (q) => {
    const n = nums(q);
    const lvl = words(q).map((x) => x.word).find((x) => ACTIVITY[x]) ?? 'moderate';
    const bmr = mifflin(kg(n[0]), cm(n[1]), num(n[2], 'your age', 0, 120), sex(words(q)));
    const t = bmr * ACTIVITY[lvl];
    return `**TDEE ${fmt(t, 0)} kcal a day** (${lvl}, BMR ${fmt(bmr, 0)} × ${ACTIVITY[lvl]})\nLose slowly: ~${fmt(t - 500, 0)} • Gain slowly: ~${fmt(t + 300, 0)} kcal\n${NOTE}`;
});
const MET = { walking: 3.5, running: 9.8, jogging: 7, cycling: 7.5, swimming: 6, hiking: 6, yoga: 2.5, weights: 5, dancing: 5, rowing: 7, football: 8, basketball: 6.5, tennis: 7.3, jumprope: 11, cleaning: 3.3, gardening: 4 };
def('calories', ['burn'], 'Calories burned by activity', 'calories <activity> <minutes> <weight>', (q) => {
    const act = words(q).map((x) => x.word).find((x) => MET[x]);
    if (!act)
        throw new UsageError(`Pick an activity: ${Object.keys(MET).join(', ')}`);
    const n = nums(q);
    const mins = num(n[0], 'the minutes', 0, 1440);
    const k = MET[act] * 3.5 * kg(n[1]) / 200 * mins;
    return `**${fmt(k, 0)} kcal** for ${fmt(mins, 0)} min of ${act} (MET ${MET[act]})\n${NOTE}`;
});
def('macros', ['macro'], 'Macro split for a goal', 'macros <calories> [cut|maintain|bulk]', (q) => {
    const kcal = num(nums(q)[0], 'the daily calories', 500, 10000);
    const goal = words(q).map((x) => x.word).find((x) => ['cut', 'maintain', 'bulk'].includes(x)) ?? 'maintain';
    const [p, c, f] = { cut: [0.4, 0.3, 0.3], maintain: [0.3, 0.4, 0.3], bulk: [0.25, 0.5, 0.25] }[goal];
    return `**${fmt(kcal, 0)} kcal, ${goal}**\nProtein **${fmt(kcal * p / 4, 0)} g** (${p * 100}%) • Carbs **${fmt(kcal * c / 4, 0)} g** (${c * 100}%) • Fat **${fmt(kcal * f / 9, 0)} g** (${f * 100}%)\n${NOTE}`;
});
def('water', ['hydration'], 'Daily water target', 'water <weight> [exercise minutes]', (q) => { const n = nums(q); const base = kg(n[0]) * 0.033; const extra = n[1]?.n ? (n[1].n / 30) * 0.35 : 0; return `**${fmt(base + extra, 1)} litres a day** (${fmt((base + extra) * 33.814, 0)} US fl oz)\n${fmt(base, 1)} L baseline${extra ? ` + ${fmt(extra, 1)} L for exercise` : ''}. Food provides some of this, and heat or illness raise it.\n${NOTE}`; });
def('bodyfat', ['bf'], 'Body-fat estimate (US Navy method)', 'bodyfat <m|f> <height> <neck> <waist> [hip for f]', (q) => {
    const s = sex(words(q));
    const n = nums(q).map((x) => (x.unit && LENGTH[x.unit] ? { ...x, n: x.n * LENGTH[x.unit], unit: 'cm' } : { ...x, unit: 'cm' }));
    const [h, neck, waist, hip] = n.map((x) => x.n);
    if (!(h > 80 && neck > 15 && waist > 40))
        throw new UsageError('Give height, neck and waist in cm (and hip for f), like: bodyfat m 180 38 85');
    let bf;
    if (s === 'm') {
        if (waist <= neck)
            throw new UsageError('Waist must be bigger than neck.');
        bf = 495 / (1.0324 - 0.19077 * Math.log10(waist - neck) + 0.15456 * Math.log10(h)) - 450;
    }
    else {
        if (!hip)
            throw new UsageError('For f, add the hip measurement last.');
        bf = 495 / (1.29579 - 0.35004 * Math.log10(waist + hip - neck) + 0.221 * Math.log10(h)) - 450;
    }
    return `**Body fat about ${fmt(bf)}%**\n${NOTE}\n-# The tape-measure method is within a few points at best.`;
});
def('idealweight', ['ideal'], 'Ideal weight range', 'idealweight <height> <m|f>', (q) => {
    const h = cm(nums(q)[0]);
    const s = sex(words(q));
    const over = Math.max(h / 2.54 - 60, 0);
    const base = s === 'm' ? [50, 52, 56.2, 48] : [45.5, 49, 53.1, 45.4];
    const per = s === 'm' ? [2.3, 1.9, 1.41, 2.7] : [2.3, 1.7, 1.36, 2.2];
    const v = base.map((b, i) => b + per[i] * over);
    return `**Ideal weight at ${fmt(h, 0)} cm**\nDevine ${fmt(v[0])} kg • Robinson ${fmt(v[1])} kg • Miller ${fmt(v[2])} kg • Hamwi ${fmt(v[3])} kg\nHealthy BMI range: ${fmt(18.5 * (h / 100) ** 2)} to ${fmt(24.9 * (h / 100) ** 2)} kg\n${NOTE}`;
});
def('heartzones', ['hr', 'zones'], 'Heart-rate zones', 'heartzones <age> [resting heart rate]', (q) => {
    const n = nums(q);
    const age = num(n[0], 'your age', 0, 120);
    const max = 220 - age;
    const rest = n[1]?.n;
    const at = (p) => Math.round(rest ? rest + (max - rest) * p : max * p);
    const Z = [['1 Recovery', 0.5, 0.6], ['2 Easy / fat burn', 0.6, 0.7], ['3 Aerobic', 0.7, 0.8], ['4 Threshold', 0.8, 0.9], ['5 Max effort', 0.9, 1]];
    return `**Max heart rate about ${max} bpm** (220 − age)${rest ? `, resting ${rest} (Karvonen)` : ''}\n${Z.map(([l, a, b]) => `Zone ${l}: ${at(a)}–${at(b)} bpm`).join('\n')}\n${NOTE}`;
});
def('pace', ['running'], 'Running pace calculator', 'pace <distance> <time>   e.g. pace 10k 52:30', (_q, a) => {
    const d = distance(a[0]);
    const s = parseTime(a[1]);
    if (d <= 0 || s <= 0)
        throw new UsageError('Distance and time must be above zero.');
    return `**${clock(s / d)} per km** • **${clock(s / (d / 1.609344))} per mile**\nSpeed ${fmt(d / (s / 3600), 2)} km/h (${fmt(d / 1.609344 / (s / 3600), 2)} mph) over ${fmt(d, 2)} km in ${clock(s)}`;
});
def('racetime', ['predict'], 'Predict race times (Riegel)', 'racetime <known distance> <time> [target distance]', (_q, a) => {
    const d1 = distance(a[0]);
    const t1 = parseTime(a[1]);
    const targets = a[2] ? [[a[2], distance(a[2])]] : [['5k', 5], ['10k', 10], ['half', 21.0975], ['marathon', 42.195]];
    return `**From ${a[0]} in ${clock(t1)}** (Riegel, exponent 1.06)\n${targets.map(([n, d]) => { const t = t1 * (d / d1) ** 1.06; return `${n}: **${clock(t)}** (${clock(t / d)} per km)`; }).join('\n')}\n-# Assumes similar training for the longer distance. Marathon predictions are usually optimistic.`;
});
def('onerm', ['1rm', 'rm'], 'One-rep max', 'onerm <weight> <reps>', (q) => {
    const n = nums(q);
    const w = num(n[0], 'the weight lifted');
    const r = num(n[1], 'the reps', 0, 30);
    const unit = n[0].unit || 'kg';
    const epley = r === 1 ? w : w * (1 + r / 30);
    const brz = r === 1 ? w : r < 37 ? w * 36 / (37 - r) : NaN;
    const avg = (epley + brz) / 2;
    return `**One-rep max about ${fmt(avg)} ${unit}** (Epley ${fmt(epley)}, Brzycki ${fmt(brz)})\n${[95, 90, 85, 80, 75, 70, 65, 60].map((p) => `${p}% ${fmt(avg * p / 100)}`).join(' • ')}\n-# Best under 10 reps. ${NOTE.slice(3)}`;
});
def('plates', ['barbell'], 'Barbell plate loader', 'plates <target weight> [kg|lb] [bar weight]', (q, a) => {
    const lb = a.some((x) => /^lbs?$/i.test(x)) || /lbs?$/i.test(a[0] ?? '');
    const n = nums(q);
    const target = num(n[0], 'the target weight');
    const bar = n[1]?.n ?? (lb ? 45 : 20);
    const set = lb ? [45, 35, 25, 10, 5, 2.5] : [25, 20, 15, 10, 5, 2.5, 1.25];
    let each = (target - bar) / 2;
    if (each < 0)
        throw new UsageError(`The target is lighter than the bar (${bar}).`);
    const out = [];
    for (const p of set) {
        const c = Math.floor(each / p + 1e-9);
        if (c) {
            out.push(`${c} × ${p}`);
            each -= c * p;
        }
    }
    return `**${fmt(target)} ${lb ? 'lb' : 'kg'}** on a ${bar} ${lb ? 'lb' : 'kg'} bar: **${out.join(' + ') || 'just the bar'}** each side${each > 0.01 ? `\n-# ${fmt(each * 2, 2)} short of the target with standard plates.` : ''}`;
});
def('sleep', ['bedtime'], 'Best bedtimes from a wake time', 'sleep <wake time>   e.g. sleep 07:00', (_q, a) => {
    const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(a.join(' ').trim());
    if (!m)
        throw new UsageError('Give a wake-up time like 07:00 or 6:30am.');
    let h = +m[1];
    const min = +(m[2] ?? 0);
    if (m[3])
        h = (h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0);
    if (h > 23 || min > 59)
        throw new UsageError('That is not a valid time.');
    const wake = h * 60 + min;
    const at = (cycles) => { const t = (((wake - cycles * 90 - 15) % 1440) + 1440) % 1440; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
    return `To wake at **${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}**, fall asleep around:\n**${at(6)}** (9 h, 6 cycles) • **${at(5)}** (7.5 h, 5 cycles) • **${at(4)}** (6 h, 4 cycles)\n-# Sleep cycles are about 90 minutes, and these allow 15 minutes to drift off. Most adults need 7 to 9 hours.`;
});
const CAFFEINE = { espresso: [63, '1 shot (30 ml)'], coffee: [95, 'brewed, 240 ml'], instant: [62, '240 ml'], decaf: [3, '240 ml'], latte: [63, 'single shot'], tea: [47, 'black, 240 ml'], greentea: [28, '240 ml'], cola: [34, '355 ml can'], pepsi: [38, '355 ml can'], energydrink: [80, '250 ml can'], redbull: [80, '250 ml can'], monster: [160, '500 ml can'], darkchocolate: [24, '28 g'], preworkout: [200, 'one scoop (varies a lot)'] };
def('caffeine', [], 'Caffeine in common drinks', 'caffeine [drink] [cups]', (q, a) => {
    const key = (a.find((x) => CAFFEINE[x.toLowerCase().replace(/[^a-z]/g, '')]) ?? '').toLowerCase().replace(/[^a-z]/g, '');
    if (!key)
        return `**Caffeine, per serving**\n${Object.entries(CAFFEINE).map(([k, [mg, d]]) => `${k} ${mg} mg (${d})`).join(' • ')}\n-# Up to about 400 mg a day is considered safe for most healthy adults. Less if pregnant. Try \`health caffeine coffee 3\`.`;
    const cups = nums(q)[0]?.n ?? 1;
    const mg = CAFFEINE[key][0] * cups;
    return `**${fmt(cups, 1)} × ${key}** is about **${fmt(mg, 0)} mg** of caffeine, ${fmt(mg / 4, 0)}% of the 400 mg daily guideline.`;
});
def('duedate', ['pregnancy', 'due'], 'Pregnancy due date', 'duedate <first day of last period>', (_q, a) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a[0] ?? '') ?? /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(a[0] ?? '');
    if (!m)
        throw new UsageError('Give the first day of your last period as 2026-03-14 or 14/03/2026.');
    const lmp = /^\d{4}/.test(a[0]) ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
    const now = new Date();
    const age = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - lmp) / 86400000);
    if (Number.isNaN(+lmp) || age < -1 || age > 300)
        throw new UsageError('That date doesn’t fit a current pregnancy.');
    const due = new Date(+lmp + 280 * 86400000);
    const w = Math.floor(age / 7);
    return `**Due date ${due.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}** (40 weeks from the last period)\nToday: **${w} weeks, ${age % 7} day${age % 7 === 1 ? '' : 's'}** • ${w < 13 ? 'first' : w < 27 ? 'second' : 'third'} trimester\n-# Only about 4% of babies arrive on the due date. Your midwife or doctor sets the real one, usually from a scan.`;
});
def('steps', ['stepcount'], 'Steps to km/miles', 'steps <steps> [stride cm]', (q) => { const n = nums(q); const s = num(n[0], 'the steps'); const stride = n[1]?.n ?? 76; const km = s * stride / 100000; return `**${fmt(s, 0)} steps** ≈ **${fmt(km, 2)} km** (${fmt(km / 1.609344, 2)} mi) at a ${fmt(stride, 0)} cm stride\nAbout ${fmt(s * 0.04, 0)} kcal for a 70 kg person.\n${NOTE}`; });
def('walking', ['walk'], 'Walking time for a distance', 'walking <distance> [speed km/h]', (_q, a) => { const d = distance(a[0]); const v = Number(a[1]) || 5; const t = d / v * 3600; return `**${clock(t)}** to walk ${fmt(d, 2)} km at ${v} km/h (${fmt(v / 1.609344, 1)} mph)\nAbout ${fmt(d / v * 60, 0)} minutes • ${fmt(d * 1000 / 0.76, 0)} steps at a 76 cm stride`; });
def('vo2max', ['cooper'], 'VO2 max estimate', 'vo2max <metres covered in 12 minutes>', (q) => { const d = num(nums(q)[0], 'the distance in metres', 500, 5000); const v = (d - 504.9) / 44.73; return `**VO2 max about ${fmt(v)} ml/kg/min** (Cooper 12-minute test)\n${v < 30 ? 'Below average' : v < 40 ? 'Average' : v < 50 ? 'Good' : v < 60 ? 'Excellent' : 'Superior'} for most adults. Norms depend on age and sex.\n${NOTE}`; });
def('stride', [], 'Stride length', 'stride <height> <m|f>', (q) => { const h = cm(nums(q)[0]); const s = sex(words(q)); const w = h * (s === 'm' ? 0.415 : 0.413); return `**Walking stride about ${fmt(w, 0)} cm**, running about **${fmt(w * 1.4, 0)}–${fmt(w * 1.8, 0)} cm**\nThat’s ~${fmt(100000 / w, 0)} steps per km walking.\n${NOTE}`; });
def('bac', ['drunk'], 'Rough blood-alcohol estimate', 'bac <UK units drunk> <weight> <hours since first drink> <m|f>', (q) => {
    const n = nums(q);
    const units = num(n[0], 'the UK units drunk', 0, 60);
    const w = kg(n[1]);
    const hrs = n[2]?.n ?? 0;
    const r = sex(words(q)) === 'm' ? 0.68 : 0.55;
    const permille = Math.max(0, (units * 8) / (r * w) - 0.15 * hrs);
    return `**Roughly ${fmt(permille, 2)} g/L** (${fmt(permille / 10, 3)}% BAC)\n**This is a rough guess and can be badly wrong.** Food, medicine, tolerance, health and drink strength all change it. **Never drive, swim or operate machinery after drinking**, and don’t use this to decide if you’re “safe”. If someone is unresponsive or vomiting while asleep, call emergency services.\n-# Widmark formula. The UK drink-drive limit is 0.8 g/L in England and Wales and 0.5 g/L in Scotland, and many countries are lower.`;
});
def('units', ['alcohol'], 'Alcohol units in a drink', 'units <ml> <abv %>   e.g. units 568 5', (q) => { const n = nums(q); const ml = num(n[0], 'the volume in ml', 0, 5000); const abv = num(n[1], 'the strength (ABV %)', 0, 100); const u = ml * abv / 1000; return `**${fmt(u, 1)} UK units** (${fmt(u * 8, 0)} g of pure alcohol)\nThe UK low-risk guideline is no more than 14 units a week, spread over several days.\n-# A pint of 4% beer is 2.3 units. A 175 ml glass of 13% wine is 2.3.`; });
def('swimlaps', ['laps', 'swim'], 'Lengths and laps for a swim distance', 'swimlaps <distance> [pool length]   e.g. swimlaps 1500m 25m', (q, args) => {
    const toM = (t) => { const m = /^(\d+(?:\.\d+)?)\s*(m|km|yd|y|mi)?$/i.exec(String(t ?? '').replace(/,/g, '')); if (!m)
        return null; const u = (m[2] ?? 'm').toLowerCase(); return Number(m[1]) * ({ m: 1, km: 1000, yd: 0.9144, y: 0.9144, mi: 1609.344 }[u]); };
    const dist = toM(args[0]);
    const pool = args[1] === undefined ? 25 : toM(args[1]);
    if (!dist || !pool || dist <= 0 || pool <= 0 || dist > 100000 || pool < 10 || pool > 100)
        throw new UsageError('Give the distance and the pool length, like swimlaps 1500m 25m (pool lengths from 10 to 100 m; yd works too).');
    const lengths = dist / pool;
    const whole = Math.ceil(lengths - 1e-9);
    return `${emoji('chart_green')} **${fmt(whole, 0)} length${whole === 1 ? '' : 's'}** of a ${fmt(pool, 1)} m pool\n${fmt(whole / 2, 1)} lap${whole === 2 ? '' : 's'} (a lap is there and back) • ${fmt(lengths, 2)} lengths for exactly ${fmt(dist, 0)} m\nA ${fmt(dist, 0)} m swim at 2:00 per 100 m takes about ${fmt((dist / 100) * 2, 0)} minutes.\n${NOTE}`;
});

/* ------------------------------------------- 2026-11-08h: hydration */
def('hydrationplan', ['hydrate', 'drinks', 'waterplan', 'drinkplan'], 'A daily drinking schedule', 'hydrationplan <weight> [sedentary|light|moderate|active|athlete] [wake hh:mm] [bed hh:mm]', (q, args) => {
    const w = kg(q[0]);
    const times = args.filter((a) => /^\d{1,2}:\d{2}$/.test(a)).map((a) => { const [h, m] = a.split(':').map(Number); if (h > 23 || m > 59)
        throw new UsageError('Give times as hh:mm, like 07:00 and 22:30.'); return h * 60 + m; });
    const wake = times[0] ?? 7 * 60;
    let bed = times[1] ?? 22 * 60;
    if (bed <= wake)
        bed += 24 * 60;
    if (bed - wake < 6 * 60)
        throw new UsageError('Wake and bed times need to be at least six hours apart.');
    const level = words(q).map((x) => x.word).find((x) => ACTIVITY[x]) ?? 'light';
    const extra = { sedentary: 0, light: 250, moderate: 500, active: 750, athlete: 1000, veryactive: 1000 }[level] ?? 250;
    const target = Math.round((w * 33 + extra) / 50) * 50;
    const last = bed - 60;
    const drinks = Math.min(12, Math.max(4, Math.round((last - wake) / 90)));
    const each = Math.round(target / drinks / 10) * 10;
    const at = (m) => { const x = ((Math.round(m) % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
    const rows = Array.from({ length: drinks }, (_, i) => `${at(wake + ((last - wake) * i) / (drinks - 1))}  ${each} ml`);
    return `${emoji('clock_violet')} **About ${fmt(target, 0)} ml (${fmt(target / 1000, 1)} litres) a day**\n\`\`\`\n${rows.join('\n')}\n\`\`\`\n${drinks} drinks of about ${each} ml from ${at(wake)} to ${at(last)}, so you’re not drinking right before bed. Worked out as 33 ml per kg of body weight${extra ? ` plus ${extra} ml for your activity level (${level})` : ' for a mostly seated day'}. Food and other drinks count towards this too.\n-# A general guide. Needs rise in heat and with illness. Follow your doctor’s advice if you have a condition that affects fluids.`;
});

export const health = defineCommand({
    name: 'health',
    aliases: ['fitness'],
    module: 'Utility',
    description: 'Health and fitness calculators. Estimates only, not medical advice',
    cooldown: { uses: 8, windowMs: 20_000, scope: 'user' },
    subcommands: S,
});
