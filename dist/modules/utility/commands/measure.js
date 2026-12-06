/**
 * Measure: one quick command per unit.
 *
 *   ,measure length km 5        → 5 km in every other length unit
 *   ,measure length km 5 mi     → just 5 km in miles
 *   /measure temperature c value: 21
 *
 * Built from the same table as `,unit` (modules/utility/commands/unit.js), so the two always agree.
 * `,unit` asks for the unit as a word; here every unit is its own command, which is quicker to find in
 * the slash menu and gives each one its own help page.
 */
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import { CATS, TEMPS, fmtNum, fromC, toC } from './unit.js';

const NAME = /^[a-z0-9_-]{1,32}$/;
const LABEL = {
    length: 'Length', mass: 'Weight and mass', volume: 'Volume', speed: 'Speed', area: 'Area', pressure: 'Pressure',
    energy: 'Energy', power: 'Power', data: 'Data size', angle: 'Angles', time: 'Time', frequency: 'Frequency',
    torque: 'Torque', bitrate: 'Bitrate', typography: 'Screen and print sizes',
};
const ICON = {
    length: 'ruler', mass: 'gem', volume: 'droplet', speed: 'bolt', area: 'grid', pressure: 'thermo', energy: 'bolt',
    power: 'bolt', data: 'layers', angle: 'ruler', time: 'clock', frequency: 'wave', torque: 'settings', bitrate: 'chart', typography: 'font',
};

/** A slash-safe command name for a unit: its first alias that is plain letters, else a cleaned symbol. */
function slug(unit, taken) {
    const forms = unit.slice(1).map((a) => String(a).toLowerCase());
    let pick = forms.find((a) => NAME.test(a) && !taken.has(a));
    if (!pick) {
        pick = forms[0].replace(/\//g, 'p').replace(/²/g, '2').replace(/³/g, '3').replace(/µ/g, 'u').replace(/·/g, '').replace(/°/g, 'deg')
            .replace(/[^a-z0-9_-]/g, '');
        while (!pick || taken.has(pick))
            pick = `${pick || 'unit'}x`;
    }
    taken.add(pick);
    return pick;
}

const amountOf = (raw) => {
    const n = Number(String(raw ?? '').replace(/,/g, ''));
    if (raw === undefined || raw === '' || !Number.isFinite(n))
        throw new UsageError('Give the amount as a number first. Example: `5` or `2.5`.');
    return n;
};
const clean = (args) => args.filter((a) => !/^(to|into|as|in)$/i.test(a));

function unitCommand(key, units, unit, name) {
    const symbol = unit[1];
    return {
        name, module: 'Utility',
        aliases: unit.slice(1).map((a) => String(a).toLowerCase()).filter((a) => a !== name && NAME.test(a)).slice(0, 4),
        description: `From ${symbol}`.slice(0, 100),
        usage: `measure ${key} ${name} <value> [to]`,
        optionHints: { value: `How many ${symbol}`.slice(0, 100), to: 'Just this unit' },
        examples: [`measure ${key} ${name} 5`],
        execute: async (ctx) => {
            const a = clean(ctx.args);
            const n = amountOf(a[0]);
            const base = n * unit[0];
            const others = units.filter((u) => u !== unit);
            if (a[1]) {
                const want = a[1].toLowerCase().replace(/[\s_]/g, '');
                const to = units.find((u) => u.slice(1).some((x) => String(x).toLowerCase() === want));
                if (!to)
                    throw new UsageError(`I don’t know “${a[1]}” as a ${LABEL[key].toLowerCase()} unit.`, `Units: ${units.map((u) => u[1]).join(', ')}`);
                return ctx.reply(`${emoji(ICON[key] ?? 'ruler')} **${fmtNum(n)} ${symbol}** = **${fmtNum(base / to[0])} ${to[1]}**`);
            }
            return ctx.send({
                title: `${fmtNum(n)} ${symbol}`,
                description: others.map((u) => `${emoji('chevron')} **${fmtNum(base / u[0])}** ${u[1]}`).join('\n'),
                footer: `${LABEL[key]} • ,measure ${key} ${name} <amount> <unit> for just one`,
            });
        },
    };
}

const groups = {};
for (const [key, [, units]] of Object.entries(CATS)) {
    const taken = new Set();
    const subcommands = {};
    for (const u of units) {
        const name = slug(u, taken);
        subcommands[name] = unitCommand(key, units, u, name);
    }
    groups[key] = { name: key, module: 'Utility', description: `${LABEL[key] ?? key}: one command per unit`, subcommands };
}

/* Temperature is not a multiply, so it gets its own four. */
const tempSubs = {};
for (const [k, label] of Object.entries(TEMPS)) {
    tempSubs[k] = {
        name: k, aliases: [label.toLowerCase()], module: 'Utility',
        description: `${label} to the other temperature scales`,
        usage: `measure temperature ${k} <value>`,
        optionHints: { value: `Degrees ${label}` },
        examples: [`measure temperature ${k} 21`],
        execute: async (ctx) => {
            const n = amountOf(clean(ctx.args)[0]);
            const c = toC[k](n);
            const deg = (x) => (x === 'k' ? 'K' : `°${x.toUpperCase()}`);
            return ctx.send({
                title: `${fmtNum(n)} ${deg(k)}`,
                description: Object.keys(TEMPS).filter((x) => x !== k).map((x) => `${emoji('thermo')} **${fmtNum(fromC[x](c))}** ${deg(x)} (${TEMPS[x]})`).join('\n'),
            });
        },
    };
}
groups.temperature = { name: 'temperature', aliases: ['temp'], module: 'Utility', description: 'Temperature: Celsius, Fahrenheit, Kelvin, Rankine', subcommands: tempSubs };

export const measure = defineCommand({
    name: 'measure',
    aliases: ['ms'],
    module: 'Utility',
    dmSafe: true,
    description: 'One command per unit: length, weight, volume, speed, data and more',
    cooldown: { uses: 8, windowMs: 20_000, scope: 'user' },
    subcommands: groups,
});
