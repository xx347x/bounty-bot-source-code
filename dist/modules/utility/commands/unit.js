/**
 * Unit.
 *
 * Unit conversion for 20 kinds of quantity, plus a few size and cooking
 * helpers. Pure JavaScript with built-in tables, nothing fetched.
 *
 * `,unit length 5 km mi` converts. Leave the target off to see every unit.
 * Typed-only: the slash list is full.
 */
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
/** [factor to the base unit, ...names]. The first name is the one shown. */
export const CATS = {
    length: ['metre', [[1, 'm', 'meter', 'metre', 'meters', 'metres'], [1000, 'km', 'kilometer', 'kilometre', 'kilometers'], [0.01, 'cm', 'centimeter', 'centimetre'], [0.001, 'mm', 'millimeter', 'millimetre'], [1e-6, 'µm', 'um', 'micron'], [1e-9, 'nm', 'nanometer'], [1609.344, 'mi', 'mile', 'miles'], [0.9144, 'yd', 'yard', 'yards'], [0.3048, 'ft', 'foot', 'feet'], [0.0254, 'in', 'inch', 'inches'], [1852, 'nmi', 'nauticalmile'], [9.4607304725808e15, 'ly', 'lightyear'], [1.495978707e11, 'au']]],
    mass: ['kilogram', [[1, 'kg', 'kilogram', 'kilograms', 'kilo'], [0.001, 'g', 'gram', 'grams'], [1e-6, 'mg', 'milligram'], [1000, 't', 'tonne', 'tonnes'], [0.45359237, 'lb', 'lbs', 'pound', 'pounds'], [0.028349523125, 'oz', 'ounce', 'ounces'], [6.35029318, 'st', 'stone'], [907.18474, 'ton', 'ushorton'], [1016.0469088, 'ukton', 'longton']]],
    volume: ['litre', [[1, 'l', 'litre', 'liter', 'litres', 'liters'], [0.001, 'ml', 'millilitre', 'milliliter'], [0.01, 'cl'], [1000, 'm3', 'cubicmetre'], [0.00001, 'mm3'], [3.785411784, 'gal', 'usgal', 'gallon', 'gallons'], [4.54609, 'ukgal', 'impgal'], [0.946352946, 'qt', 'quart'], [0.473176473, 'pt', 'pint'], [0.56826125, 'ukpt', 'ukpint'], [0.2365882365, 'cup', 'cups'], [0.0295735295625, 'floz', 'usfloz'], [0.0284130625, 'ukfloz'], [0.01478676478125, 'tbsp', 'tablespoon'], [0.00492892159375, 'tsp', 'teaspoon']]],
    speed: ['m/s', [[1, 'm/s', 'mps'], [0.2777777778, 'km/h', 'kph', 'kmh', 'kmph'], [0.44704, 'mph'], [0.514444444, 'kn', 'knot', 'knots'], [0.3048, 'ft/s', 'fps'], [340.29, 'mach']]],
    area: ['m²', [[1, 'm²', 'm2', 'sqm'], [1e6, 'km²', 'km2', 'sqkm'], [1e-4, 'cm²', 'cm2'], [10000, 'ha', 'hectare', 'hectares'], [4046.8564224, 'acre', 'acres'], [0.09290304, 'ft²', 'ft2', 'sqft'], [0.00064516, 'in²', 'in2', 'sqin'], [2589988.110336, 'mi²', 'mi2', 'sqmi'], [0.83612736, 'yd²', 'yd2', 'sqyd']]],
    pressure: ['pascal', [[1, 'pa', 'pascal'], [1000, 'kpa'], [100000, 'bar'], [100, 'hpa', 'mbar', 'millibar'], [101325, 'atm'], [6894.757293168, 'psi'], [133.322387415, 'mmhg', 'torr'], [3386.389, 'inhg']]],
    energy: ['joule', [[1, 'j', 'joule', 'joules'], [1000, 'kj'], [4.184, 'cal', 'calorie'], [4184, 'kcal', 'kilocalorie', 'food'], [3600, 'wh'], [3.6e6, 'kwh'], [1.602176634e-19, 'ev'], [1055.05585262, 'btu'], [1.3558179483314, 'ftlb'], [1e-7, 'erg']]],
    power: ['watt', [[1, 'w', 'watt', 'watts'], [1000, 'kw', 'kilowatt'], [1e6, 'mw', 'megawatt'], [745.69987158227, 'hp', 'horsepower'], [735.49875, 'ps', 'metrichp'], [0.29307107, 'btu/h'], [1055.05585262 / 3600 * 3600, 'btu/s']]],
    data: ['byte', [[1, 'b', 'byte', 'bytes'], [0.125, 'bit', 'bits'], [1e3, 'kb'], [1e6, 'mb'], [1e9, 'gb'], [1e12, 'tb'], [1e15, 'pb'], [1024, 'kib'], [1048576, 'mib'], [1073741824, 'gib'], [1099511627776, 'tib'], [125, 'kbit', 'kbps'], [125000, 'mbit', 'mbps'], [125000000, 'gbit', 'gbps']]],
    angle: ['degree', [[1, 'deg', '°', 'degree', 'degrees'], [180 / Math.PI, 'rad', 'radian', 'radians'], [0.9, 'grad', 'gon'], [360, 'turn', 'rev', 'revolution'], [1 / 60, 'arcmin'], [1 / 3600, 'arcsec']]],
    time: ['second', [[1, 's', 'sec', 'second', 'seconds'], [0.001, 'ms'], [1e-6, 'µs', 'us'], [60, 'min', 'minute', 'minutes'], [3600, 'h', 'hr', 'hour', 'hours'], [86400, 'd', 'day', 'days'], [604800, 'w', 'wk', 'week', 'weeks'], [2629746, 'mo', 'month', 'months'], [31556952, 'y', 'yr', 'year', 'years']]],
    frequency: ['hertz', [[1, 'hz', 'hertz'], [1e3, 'khz'], [1e6, 'mhz'], [1e9, 'ghz'], [1 / 60, 'rpm', 'bpm']]],
    torque: ['N·m', [[1, 'n·m', 'nm', 'newtonmetre'], [1.3558179483314, 'lb-ft', 'lbft', 'ftlb'], [0.1129848290276, 'lb-in', 'lbin'], [9.80665, 'kgf·m', 'kgfm'], [0.0980665, 'kgf·cm', 'kgfcm']]],
    bitrate: ['kbps', [[1, 'kbps', 'kbit/s'], [1000, 'mbps', 'mbit/s'], [1e6, 'gbps', 'gbit/s'], [8, 'kb/s', 'kBps'], [8000, 'mb/s', 'MBps'], [8 * 60 / 1000 * 1000 / 60 * 1000 / 1000 * 125 * 60 / 125 / 60 * 1, 'mb/min']]],
    typography: ['px', [[1, 'px', 'pixel', 'pixels'], [4 / 3, 'pt', 'point', 'points'], [16, 'pc', 'pica'], [96, 'in', 'inch'], [96 / 2.54, 'cm'], [96 / 25.4, 'mm'], [16, 'em', 'rem']]],
};
// Bitrate: 1 MB per minute = 8 Mbit / 60 s = 133.333 kbps
CATS.bitrate[1][5][0] = 8000 / 60;
CATS.power[1][6][0] = 1055.05585262;
const deg = (k) => (k === 'k' ? 'K' : `°${k.toUpperCase()}`);
export const TEMPS = { c: 'Celsius', f: 'Fahrenheit', k: 'Kelvin', r: 'Rankine' };
export const toC = { c: (x) => x, f: (x) => (x - 32) * 5 / 9, k: (x) => x - 273.15, r: (x) => (x - 491.67) * 5 / 9 };
export const fromC = { c: (x) => x, f: (x) => x * 9 / 5 + 32, k: (x) => x + 273.15, r: (x) => (x + 273.15) * 9 / 5 };
/** Kilometres per litre for each fuel unit. */
const FUEL = { mpg: (x) => x * 0.425143707, mpguk: (x) => x * 0.354006189, kml: (x) => x, l100: (x) => 100 / x };
const FUEL_BACK = { mpg: (x) => x / 0.425143707, mpguk: (x) => x / 0.354006189, kml: (x) => x, l100: (x) => 100 / x };
/** Grams per millilitre. */
const DENSITY = { flour: 0.529, sugar: 0.845, brownsugar: 0.93, icingsugar: 0.5, butter: 0.911, water: 1, milk: 1.03, honey: 1.42, oil: 0.92, rice: 0.78, salt: 1.217, cocoa: 0.42, oats: 0.34, yoghurt: 1.03, cream: 1.0, syrup: 1.37, peanutbutter: 1.08, breadcrumbs: 0.45, cornstarch: 0.54, bakingpowder: 0.9 };
const COOK_ML = { cup: 236.588, cups: 236.588, tbsp: 14.7868, tsp: 4.92892, ml: 1, l: 1000, floz: 29.5735 };
const PAPER = { a0: [841, 1189], a1: [594, 841], a2: [420, 594], a3: [297, 420], a4: [210, 297], a5: [148, 210], a6: [105, 148], a7: [74, 105], b4: [250, 353], b5: [176, 250], letter: [215.9, 279.4], legal: [215.9, 355.6], tabloid: [279.4, 431.8], executive: [184.2, 266.7] };
export const fmtNum = (n) => {
    if (!Number.isFinite(n))
        return String(n);
    if (n === 0)
        return '0';
    const a = Math.abs(n);
    if (a >= 1e12 || a < 1e-5)
        return n.toExponential(4).replace(/\.?0+e/, 'e');
    return Number(n.toPrecision(8)).toLocaleString('en-GB', { maximumFractionDigits: 8 });
};
const find = (units, name) => units.find((u) => u.slice(1).includes(name.toLowerCase().replace(/[\s_]/g, '')));
function value(text, what = 'a number') {
    const n = Number(String(text).replace(/,/g, ''));
    if (text === undefined || !Number.isFinite(n))
        throw new UsageError(`Give ${what} first.`);
    return n;
}
const strip = (args) => args.filter((a) => !/^(to|into|as)$/i.test(a));
function convertCmd(key, [base, units]) {
    return async (ctx) => {
        const a = strip(ctx.args);
        const n = value(a[0], 'the amount');
        if (!a[1])
            throw new UsageError(`Usage: unit ${key} <amount> <from> [to]. Units: ${units.map((u) => u[1]).join(', ')}`);
        const from = find(units, a[1]);
        if (!from)
            throw new UsageError(`I don’t know “${a[1]}”. Units: ${units.map((u) => u[1]).join(', ')}`);
        const baseValue = n * from[0];
        if (a[2]) {
            const to = find(units, a[2]);
            if (!to)
                throw new UsageError(`I don’t know “${a[2]}”. Units: ${units.map((u) => u[1]).join(', ')}`);
            return ctx.reply(`**${fmtNum(n)} ${from[1]}** = **${fmtNum(baseValue / to[0])} ${to[1]}**`);
        }
        return ctx.reply([`**${fmtNum(n)} ${from[1]}** is`, ...units.filter((u) => u !== from).map((u) => `${fmtNum(baseValue / u[0])} ${u[1]}`)].join('\n'));
    };
}
const subcommands = {};
for (const [key, def] of Object.entries(CATS)) {
    const label = { data: 'Bytes, KB, MiB, Gbit', time: 'Seconds to days and back', typography: 'px, pt, em, rem', bitrate: 'kbps to MB per minute', mass: 'Weight and mass' }[key] ?? `${key[0].toUpperCase()}${key.slice(1)}`;
    subcommands[key] = {
        name: key, module: 'Utility', description: label,
        usage: `unit ${key} <amount> <from> [to]`, examples: [`unit ${key} 5 ${def[1][0][1]} ${def[1][1][1]}`],
        execute: convertCmd(key, def),
    };
}
subcommands.temperature = {
    name: 'temperature', aliases: ['temp'], module: 'Utility', description: 'Celsius, Fahrenheit, Kelvin, Rankine',
    usage: 'unit temperature <amount> <c|f|k|r> [to]', examples: ['unit temperature 100 c f', 'unit temperature 72 f'],
    execute: async (ctx) => {
        const a = strip(ctx.args);
        const n = value(a[0], 'the temperature');
        const from = (a[1] ?? '').toLowerCase().replace(/^°/, '')[0];
        if (!TEMPS[from])
            throw new UsageError('Say the scale: c, f, k or r. Example: unit temperature 100 c f');
        const c = toC[from](n);
        if (c < -273.15 - 1e-9)
            throw new UsageError('That is below absolute zero.');
        const to = (a[2] ?? '').toLowerCase().replace(/^°/, '')[0];
        if (TEMPS[to])
            return ctx.reply(`**${fmtNum(n)} ${deg(from)}** = **${fmtNum(fromC[to](c))} ${deg(to)}**`);
        return ctx.reply(Object.keys(TEMPS).filter((k) => k !== from).map((k) => `**${fmtNum(fromC[k](c))} ${deg(k)}** (${TEMPS[k]})`).join('\n'));
    },
};
subcommands.fuel = {
    name: 'fuel', aliases: ['mpg', 'economy'], module: 'Utility', description: 'mpg, L/100km',
    usage: 'unit fuel <amount> <mpg|mpguk|l100|kml> [to]', examples: ['unit fuel 40 mpg l100'],
    execute: async (ctx) => {
        const a = strip(ctx.args);
        const n = value(a[0], 'the amount');
        const from = (a[1] ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').replace('lper100km', 'l100').replace('l100km', 'l100');
        if (!FUEL[from] || n <= 0)
            throw new UsageError('Units: mpg (US), mpguk, l100 (L/100 km), kml. Example: unit fuel 40 mpg l100');
        const kml = FUEL[from](n);
        const names = { mpg: 'mpg (US)', mpguk: 'mpg (UK)', l100: 'L/100 km', kml: 'km/L' };
        const to = (a[2] ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (FUEL_BACK[to])
            return ctx.reply(`**${fmtNum(n)} ${names[from]}** = **${fmtNum(FUEL_BACK[to](kml))} ${names[to]}**`);
        return ctx.reply(Object.keys(FUEL).filter((k) => k !== from).map((k) => `**${fmtNum(FUEL_BACK[k](kml))}** ${names[k]}`).join('\n'));
    },
};
subcommands.cooking = {
    name: 'cooking', aliases: ['cook', 'kitchen'], module: 'Utility', description: 'Cups, tbsp, ml and grams of common ingredients',
    usage: 'unit cooking <amount> <cup|tbsp|tsp|ml|floz> <ingredient>', examples: ['unit cooking 2 cups flour', 'unit cooking 1 tbsp honey'],
    execute: async (ctx) => {
        const a = strip(ctx.args);
        const n = value(a[0], 'the amount');
        const ml = COOK_ML[(a[1] ?? '').toLowerCase()];
        const ing = a.slice(2).join('').toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '');
        const dens = DENSITY[ing] ?? DENSITY[`${ing}s`];
        if (!ml || !dens)
            throw new UsageError(`Usage: unit cooking <amount> <cup|tbsp|tsp|ml|floz> <ingredient>. Ingredients: ${Object.keys(DENSITY).join(', ')}`);
        const g = n * ml * dens;
        return ctx.reply(`**${fmtNum(n)} ${a[1].toLowerCase()} ${a.slice(2).join(' ')}** ≈ **${fmtNum(Math.round(g * 10) / 10)} g** (${fmtNum(g / 28.3495)} oz)\n-# Rough values: packing and brands change them. US cups.`);
    },
};
subcommands.paper = {
    name: 'paper', aliases: ['papersize'], module: 'Utility', description: 'Paper sizes (A4, Letter)',
    usage: 'unit paper <a0-a7|b4|b5|letter|legal|tabloid|executive>', examples: ['unit paper a4'],
    execute: async (ctx) => {
        const key = (ctx.args[0] ?? '').toLowerCase();
        const p = PAPER[key];
        if (!p)
            throw new UsageError(`Sizes: ${Object.keys(PAPER).join(', ')}`);
        const px = (dpi) => `${Math.round(p[0] / 25.4 * dpi)} × ${Math.round(p[1] / 25.4 * dpi)}`;
        return ctx.reply(`**${key.toUpperCase()}**: ${p[0]} × ${p[1]} mm • ${fmtNum(p[0] / 25.4)} × ${fmtNum(p[1] / 25.4)} in\n72 dpi: ${px(72)} px • 150 dpi: ${px(150)} px • 300 dpi: ${px(300)} px`);
    },
};
subcommands.screen = {
    name: 'screen', aliases: ['ppi', 'display'], module: 'Utility', description: 'PPI and physical size from resolution',
    usage: 'unit screen <width px> <height px> <diagonal inches>', examples: ['unit screen 2560 1440 27'],
    execute: async (ctx) => {
        const [w, h, d] = [value(ctx.args[0], 'the width in pixels'), value(ctx.args[1], 'the height in pixels'), value(ctx.args[2], 'the diagonal in inches')];
        if (w <= 0 || h <= 0 || d <= 0)
            throw new UsageError('All three must be above zero.');
        const diag = Math.hypot(w, h);
        const ppi = diag / d;
        const pw = d * w / diag;
        const ph = d * h / diag;
        const g = (x, y) => (y ? g(y, x % y) : x);
        const k = g(w, h);
        return ctx.reply(`**${fmtNum(ppi)} PPI** • ${fmtNum(pw)} × ${fmtNum(ph)} in (${fmtNum(pw * 2.54)} × ${fmtNum(ph * 2.54)} cm)\nAspect ratio ${w / k}:${h / k} • pixel pitch ${fmtNum(25.4 / ppi)} mm • ${fmtNum(w * h / 1e6)} megapixels`);
    },
};
subcommands.shoe = {
    name: 'shoe', aliases: ['shoes', 'shoesize'], module: 'Utility', description: 'Shoe sizes by region',
    usage: 'unit shoe <size> <us-m|us-w|uk|eu|cm>', examples: ['unit shoe 9 us-m', 'unit shoe 42 eu'],
    execute: async (ctx) => {
        const n = value(ctx.args[0], 'the size');
        const sys = (ctx.args[1] ?? '').toLowerCase().replace(/[^a-z]/g, '');
        // Everything goes through foot length in cm.
        const toCm = { usm: (x) => (x + 22) / 3 * 2.54, us: (x) => (x + 22) / 3 * 2.54, usw: (x) => (x - 1.5 + 22) / 3 * 2.54, uk: (x) => (x + 1 + 22) / 3 * 2.54, eu: (x) => (x / 1.5) - 1.5, cm: (x) => x };
        if (!toCm[sys])
            throw new UsageError('Systems: us-m, us-w, uk, eu, cm. Example: unit shoe 9 us-m');
        const cm = toCm[sys](n);
        if (cm < 8 || cm > 40)
            throw new UsageError('That size is outside the range I know.');
        const r = (x) => Math.round(x * 2) / 2;
        return ctx.reply(`Foot length **${fmtNum(cm)} cm**\nUS men’s **${r(cm / 2.54 * 3 - 22)}** • US women’s **${r(cm / 2.54 * 3 - 22 + 1.5)}** • UK **${r(cm / 2.54 * 3 - 23)}** • EU **${r((cm + 1.5) * 1.5)}**\n-# Approximate: brands differ by up to a size.`);
    },
};

/* ---------------------------------------------- 2026-11-08g: ring, clothing */
const WOMEN = [['XS', 2, 6, 34, 36, 38], ['S', 4, 8, 36, 38, 40], ['S/M', 6, 10, 38, 40, 42], ['M', 8, 12, 40, 42, 44], ['L', 10, 14, 42, 44, 46], ['XL', 12, 16, 44, 46, 48], ['XXL', 14, 18, 46, 48, 50]];
const REGIONS = { us: 1, uk: 2, eu: 3, de: 3, fr: 4, it: 5 };
subcommands.clothing = {
    name: 'clothing', aliases: ['clothes', 'dresssize', 'size'], module: 'Utility', description: 'Clothing sizes by region',
    usage: 'unit clothing women <size> <us|uk|eu|fr|it> | men <chest in inches>', examples: ['unit clothing women 8 us', 'unit clothing men 40'],
    execute: async (ctx) => {
        const who = (ctx.args[0] ?? '').toLowerCase();
        if (/^(men|man|mens|male)$/.test(who)) {
            const chest = value(ctx.args[1], 'the chest size in inches (UK or US sizing)');
            if (chest < 30 || chest > 60)
                throw new UsageError('Give a chest size from 30 to 60 inches.');
            return ctx.reply(`${emoji('chart_green')} **Men’s jacket, chest ${fmtNum(chest)} in**\nUK / US ${fmtNum(chest)} • EU ${fmtNum(chest + 10)} • chest ${fmtNum(Math.round(chest * 2.54))} cm\n-# Sizes vary by brand. Measure the fullest part of your chest.`);
        }
        if (!/^(women|woman|womens|female|ladies)$/.test(who))
            throw new UsageError('Usage: unit clothing women <size> <us|uk|eu|fr|it>, or unit clothing men <chest in inches>');
        const size = value(ctx.args[1], 'the dress size');
        const region = (ctx.args[2] ?? '').toLowerCase();
        const col = REGIONS[region];
        if (!col)
            throw new UsageError('Say the region: us, uk, eu, fr or it. Example: unit clothing women 8 us');
        const row = WOMEN.find((r) => r[col] === size);
        if (!row)
            throw new UsageError(`I don’t have ${region.toUpperCase()} ${fmtNum(size)}. ${region.toUpperCase()} sizes I know: ${WOMEN.map((r) => r[col]).join(', ')}.`);
        return ctx.reply(`${emoji('chart_green')} **Women’s dress ${region.toUpperCase()} ${size} (${row[0]})**\nUS ${row[1]} • UK ${row[2]} • EU/DE ${row[3]} • FR ${row[4]} • IT ${row[5]}\n-# Sizes vary by brand. Check the maker’s chart.`);
    },
};
subcommands.ring = {
    name: 'ring', aliases: ['ringsize', 'finger'], module: 'Utility', description: 'Ring sizes (US, EU, circumference, diameter)',
    usage: 'unit ring <size> <us|eu|mm|diameter>', examples: ['unit ring 7 us', 'unit ring 54 eu'],
    execute: async (ctx) => {
        const n = value(ctx.args[0], 'the size');
        const sys = (ctx.args[1] ?? '').toLowerCase().replace(/[^a-z]/g, '');
        // Diameter in mm: US size = (d - 11.63) / 0.8128, EU (ISO 8653) size = circumference in mm.
        const toD = { us: (x) => 11.63 + 0.8128 * x, eu: (x) => x / Math.PI, mm: (x) => x / Math.PI, circumference: (x) => x / Math.PI, diameter: (x) => x, d: (x) => x };
        if (!toD[sys])
            throw new UsageError('Systems: us, eu, mm (circumference) or diameter. Example: unit ring 7 us');
        const d = toD[sys](n);
        if (d < 12 || d > 26)
            throw new UsageError('That size is outside the range I know (about US 0 to 16).');
        const us = Math.round(((d - 11.63) / 0.8128) * 4) / 4;
        return ctx.reply(`${emoji('chart_green')} **Ring diameter ${fmtNum(Math.round(d * 100) / 100)} mm**\nUS ${fmtNum(us)} • EU ${fmtNum(Math.round(d * Math.PI))} • circumference ${fmtNum(Math.round(d * Math.PI * 10) / 10)} mm\n-# Measure at the end of the day, when fingers are largest. Wide bands fit tighter, so size up.`);
    },
};
export const unit = defineCommand({
    name: 'unit',
    aliases: ['convert', 'units'],
    module: 'Utility',
    description: 'Convert lengths, weights, temperatures and more',
    cooldown: { uses: 8, windowMs: 20_000, scope: 'user' },
    subcommands,
});
