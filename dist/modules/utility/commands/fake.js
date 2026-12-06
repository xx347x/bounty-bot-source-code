/**
 * Fake.
 *
 * Obviously-fake test data for developers and designers: names, emails at
 * example.com, 555 phone numbers, addresses, company names, documentation
 * IP and MAC ranges, the payment processors' published test cards and the
 * IBAN registry's example numbers. Pure JavaScript, nothing fetched, nothing
 * stored. Nothing here describes a real person, and every reply says so.
 *
 * `,fake name 5`, `,fake profile`. Typed-only.
 */
import { randomInt, randomUUID } from 'node:crypto';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';

const pick = (a) => a[randomInt(a.length)];
const n = (lo, hi) => randomInt(lo, hi + 1);
const pad = (v, w = 2) => String(v).padStart(w, '0');
const FIRST = ['Alex', 'Jamie', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Jordan', 'Avery', 'Quinn', 'Rowan', 'Sam', 'Charlie', 'Robin', 'Skyler', 'Drew', 'Harper', 'Blake', 'Reese', 'Emery', 'Finley', 'Kai', 'Noa', 'Sage', 'Dana', 'Lee', 'Max', 'Ari', 'Eden', 'Frankie', 'Hayden', 'Kendall', 'Logan', 'Marley', 'Nico', 'Parker', 'Remy', 'Sasha', 'Tatum', 'Val', 'Wren'];
const LAST = ['Archer', 'Bennett', 'Calloway', 'Dalton', 'Ellis', 'Fletcher', 'Garrett', 'Hollis', 'Ingram', 'Jarvis', 'Kendrick', 'Lawson', 'Merrick', 'Nolan', 'Osborne', 'Prescott', 'Quill', 'Radcliffe', 'Sutton', 'Thorne', 'Underhill', 'Vance', 'Whitaker', 'Yardley', 'Zeller', 'Ashby', 'Brook', 'Carver', 'Dunmore', 'Everett', 'Foster', 'Gray', 'Harlow', 'Irving', 'Jessop', 'Knight', 'Lowry', 'Marsh', 'Nash', 'Page'];
const STREET = ['Maple', 'Oak', 'Cedar', 'Willow', 'Birch', 'Elm', 'Harbour', 'Station', 'Orchard', 'Meadow', 'Mill', 'Church', 'Park', 'Ridge', 'Lake', 'River', 'Hill', 'Garden', 'Spring', 'Bridge'];
const SUFFIX = ['Street', 'Road', 'Lane', 'Avenue', 'Close', 'Drive', 'Way', 'Court'];
const TOWN = ['Northfield', 'Eastbrook', 'Westmere', 'Southvale', 'Ashford Green', 'Lakeside', 'Riverton', 'Pinehurst', 'Stonebridge', 'Fairhaven', 'Oakdale', 'Millbrook'];
const COMPANY_A = ['Nimbus', 'Quartz', 'Bright', 'Ember', 'Juniper', 'Atlas', 'Pixel', 'Harbor', 'Lumen', 'Cobalt', 'Maple', 'Vertex', 'Aurora', 'Beacon', 'Tidal', 'Summit'];
const COMPANY_B = ['Labs', 'Works', 'Systems', 'Studio', 'Dynamics', 'Partners', 'Group', 'Logistics', 'Analytics', 'Foods', 'Robotics', 'Digital'];
const COMPANY_C = ['Ltd', 'Inc', 'LLC', 'Co', 'plc', 'GmbH'];
const JOBS = ['Software Engineer', 'Product Designer', 'Data Analyst', 'Project Manager', 'Support Specialist', 'Marketing Lead', 'QA Tester', 'DevOps Engineer', 'Accountant', 'Researcher', 'Content Editor', 'Operations Manager'];
const ADJ = ['quiet', 'bright', 'tiny', 'curious', 'clever', 'swift', 'gentle', 'brave', 'sleepy', 'golden', 'hidden', 'cheerful'];
const NOUN = ['fox', 'garden', 'robot', 'lantern', 'river', 'teacup', 'engine', 'meadow', 'compass', 'violin', 'harbour', 'puzzle'];
const VERB = ['builds', 'finds', 'paints', 'carries', 'follows', 'repairs', 'watches', 'borrows', 'draws', 'shares'];
const ADV = ['quickly', 'carefully', 'happily', 'slowly', 'quietly', 'eagerly', 'neatly'];
const slugName = (f, l) => `${f}.${l}`.toLowerCase();
const count = (ctx, def = 1, max = 10) => { const raw = ctx.args.find((a) => /^\d+$/.test(a)); const c = raw === undefined ? def : Number(raw); if (c < 1 || c > max)
    throw new UsageError(`Pick a number from 1 to ${max}.`); return c; };
const many = (c, f) => Array.from({ length: c }, f);
const note = '-# Fake data for testing. Not a real person.';
const person = () => { const f = pick(FIRST); const l = pick(LAST); return { f, l, name: `${f} ${l}` }; };
const email = (p) => `${slugName(p.f, p.l)}${n(1, 99)}@example.com`;
const phone = (region = 'us') => region === 'uk' ? `07700 900${pad(n(0, 999), 3)}` : `(${pick(['212', '415', '312', '646', '305'])}) 555-01${pad(n(0, 99))}`;
const address = () => `${n(1, 999)} ${pick(STREET)} ${pick(SUFFIX)}, ${pick(TOWN)}`;
const company = () => `${pick(COMPANY_A)} ${pick(COMPANY_B)} ${pick(COMPANY_C)}`;
const username = () => `${pick(ADJ)}_${pick(NOUN)}${n(1, 999)}`;
const sentence = () => { const s = `The ${pick(ADJ)} ${pick(NOUN)} ${pick(VERB)} a ${pick(ADJ)} ${pick(NOUN)} ${pick(ADV)}.`; return s; };
const ip = () => { const net = pick(['192.0.2', '198.51.100', '203.0.113']); return `${net}.${n(1, 254)}`; };
const mac = () => `00:00:5E:00:53:${pad(n(0, 255).toString(16).toUpperCase(), 2)}`;
const hex2 = () => pad(n(0, 255).toString(16), 2);
const CARDS = {
    visa: ['Visa', '4242 4242 4242 4242'], visadebit: ['Visa (debit)', '4000 0566 5566 5556'], mastercard: ['Mastercard', '5555 5555 5555 4444'],
    amex: ['American Express', '3782 822463 10005'], discover: ['Discover', '6011 1111 1111 1117'], diners: ['Diners Club', '3056 9300 0902 0004'],
    jcb: ['JCB', '3566 0020 2036 0505'], unionpay: ['UnionPay', '6200 0000 0000 0005'],
};
const IBANS = {
    gb: ['United Kingdom', 'GB82 WEST 1234 5698 7654 32'], de: ['Germany', 'DE89 3704 0044 0532 0130 00'], fr: ['France', 'FR14 2004 1010 0505 0001 3M02 606'],
    es: ['Spain', 'ES91 2100 0418 4502 0005 1332'], it: ['Italy', 'IT60 X054 2811 1010 0000 0123 456'], nl: ['Netherlands', 'NL91 ABNA 0417 1643 00'],
    be: ['Belgium', 'BE68 5390 0754 7034'], ch: ['Switzerland', 'CH93 0076 2011 6238 5295 7'], ie: ['Ireland', 'IE29 AIBK 9311 5212 3456 78'],
};
const S = {};
const def = (name, aliases, description, usage, example, run) => {
    S[name] = { name, aliases, module: 'Utility', description, usage: `fake ${usage}`, examples: [`fake ${example}`], execute: async (ctx) => ctx.reply(`${await run(ctx)}\n${note}`) };
};
def('name', ['person'], 'Random person name', 'name [count]', 'name 5', (ctx) => many(count(ctx), () => `• ${person().name}`).join('\n'));
def('email', ['mail'], 'Random email at example.com', 'email [count]', 'email 3', (ctx) => many(count(ctx), () => `• ${email(person())}`).join('\n'));
def('address', ['addr'], 'Random address', 'address [count]', 'address 2', (ctx) => many(count(ctx), () => `• ${address()}`).join('\n'));
def('phone', ['tel'], 'Random 555 number', 'phone [uk|us] [count]', 'phone uk 3', (ctx) => { const r = ctx.args.find((a) => /^(uk|us)$/i.test(a))?.toLowerCase() ?? 'us'; return `${many(count(ctx), () => `• ${phone(r)}`).join('\n')}\n-# ${r === 'uk' ? 'Ofcom’s reserved drama range, 07700 900xxx' : 'The reserved fictional 555-01xx range'}.`; });
def('company', ['business'], 'Random company name', 'company [count]', 'company 3', (ctx) => many(count(ctx), () => `• ${company()}`).join('\n'));
def('username', ['handle'], 'Random username', 'username [count]', 'username 5', (ctx) => many(count(ctx), () => `• ${username()}`).join('\n'));
def('testcard', ['card', 'creditcard'], 'Official payment-processor test card numbers', 'testcard [brand]', 'testcard visa', (ctx) => { const b = (ctx.args[0] ?? '').toLowerCase().replace(/[^a-z]/g, ''); if (b) {
    if (!CARDS[b])
        throw new UsageError(`Brands: ${Object.keys(CARDS).join(', ')}.`);
    return `**${CARDS[b][0]}** \`${CARDS[b][1]}\`\nExpiry: any future date • CVC: any 3 digits (4 for Amex)\n-# Published test numbers. They only work in a processor’s test mode and can’t be charged.`;
} return `${Object.values(CARDS).map(([k, v]) => `**${k}** \`${v}\``).join('\n')}\nExpiry: any future date • CVC: any 3 digits (4 for Amex)\n-# Published test numbers (Stripe’s test mode, for one). They can’t be charged.`; });
def('profile', ['user', 'identity'], 'Full fake profile', 'profile', 'profile', () => { const p = person(); const y = n(1955, 2005); return [`**${p.name}**`, `${pick(JOBS)} at ${company()}`, `Username ${username()}`, `Email ${email(p)}`, `Phone ${phone()}`, `Address ${address()}`, `Born ${y}-${pad(n(1, 12))}-${pad(n(1, 28))}`, `ID ${randomUUID()}`].join('\n'); });
def('iban', ['bankaccount'], 'Test IBAN', 'iban [country]', 'iban gb', (ctx) => { const c = (ctx.args[0] ?? '').toLowerCase(); if (c) {
    if (!IBANS[c])
        throw new UsageError(`Countries: ${Object.keys(IBANS).join(', ')}.`);
    return `**${IBANS[c][0]}** \`${IBANS[c][1]}\`\n-# The example number from the IBAN registry. It passes the checksum but belongs to no account.`;
} return `${Object.values(IBANS).map(([k, v]) => `**${k}** \`${v}\``).join('\n')}\n-# Registry example numbers. They pass the checksum but belong to no account.`; });
def('uuid', ['guid'], 'Random UUID list', 'uuid [count]', 'uuid 5', (ctx) => many(count(ctx, 5, 20), () => `\`${randomUUID()}\``).join('\n'));
def('sentence', ['text', 'lorem'], 'Random sentence', 'sentence [count]', 'sentence 3', (ctx) => many(count(ctx, 1, 10), sentence).join(' '));
def('ip', ['ipaddress'], 'Random IP address', 'ip [count]', 'ip 3', (ctx) => `${many(count(ctx, 3), () => `• ${ip()}`).join('\n')}\n-# From the documentation ranges (RFC 5737), which are never routed.`);
def('mac', ['macaddress'], 'Random MAC address', 'mac [count]', 'mac 3', (ctx) => `${many(count(ctx, 3), () => `• ${mac()}`).join('\n')}\n-# From the documentation range (RFC 7042).`);
def('color', ['colour'], 'Random colour', 'color [count]', 'color 5', (ctx) => many(count(ctx, 5), () => { const r = n(0, 255); const g = n(0, 255); const b = n(0, 255); return `• \`#${[r, g, b].map((x) => pad(x.toString(16), 2)).join('')}\` rgb(${r}, ${g}, ${b})`; }).join('\n'));
def('date', ['randomdate'], 'Random date in a range', 'date [from YYYY-MM-DD] [to YYYY-MM-DD] [count]', 'date 2020-01-01 2024-12-31 3', (ctx) => {
    const dates = ctx.args.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
    const parse = (s, fallback) => { if (s === undefined)
        return fallback; const t = Date.parse(`${s}T00:00:00Z`); if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s)
        throw new UsageError(`“${s}” isn’t a real date. Use YYYY-MM-DD.`); return t; };
    const from = parse(dates[0], Date.UTC(2000, 0, 1));
    const to = parse(dates[1], Date.UTC(2030, 11, 31));
    if (to < from)
        throw new UsageError('The end date has to be after the start date.');
    const days = Math.floor((to - from) / 86_400_000);
    return `${emoji('clock_violet')} **Fake dates** between ${new Date(from).toISOString().slice(0, 10)} and ${new Date(to).toISOString().slice(0, 10)}\n${many(count(ctx, 3), () => `• ${new Date(from + n(0, days) * 86_400_000).toISOString().slice(0, 10)}`).join('\n')}`;
});
def('password', ['weakpassword', 'testpassword'], 'Random weak password (for tests)', 'password [count]', 'password 3', (ctx) => {
    const WORDS = ['summer', 'winter', 'dragon', 'monkey', 'sunshine', 'football', 'welcome', 'princess', 'shadow', 'master', 'letmein', 'qwerty', 'admin', 'password', 'trustno1'];
    const gen = () => { const w = pick(WORDS); return `${n(0, 1) ? w[0].toUpperCase() + w.slice(1) : w}${pick(['', '1', '12', '123', '2024', '99', '!'])}`; };
    return `${emoji('warn2_amber')} **Deliberately weak test passwords**\n${many(count(ctx, 3), () => `• \`${gen()}\``).join('\n')}\n-# Made to be guessable, so you can test login and strength checks. Never use one for a real account.`;
});

/* ------------------------------------------- 2026-11-08h: json */
const JSON_TYPES = {
    name: () => person().name, firstname: () => pick(FIRST), lastname: () => pick(LAST), email: () => email(person()), username: () => username(), company: () => company(), phone: () => phone(), address: () => address(), uuid: () => randomUUID(), bool: () => n(0, 1) === 1, date: () => `${n(1990, 2024)}-${pad(n(1, 12))}-${pad(n(1, 28))}`, ip: () => ip(), sentence: () => sentence(), color: () => `#${hex2()}${hex2()}${hex2()}`, float: () => Number((Math.random() * 100).toFixed(2)),
};
def('json', ['object', 'schema'], 'Random JSON object from a list of fields', 'json [field[:type] …] [count]', 'json name email age:int(18-65) active:bool 3', (ctx) => {
    const cnt = ctx.args.find((a) => /^\d+$/.test(a));
    const total = cnt === undefined ? 1 : Number(cnt);
    if (total < 1 || total > 5)
        throw new UsageError('Pick 1 to 5 objects.');
    const specs = ctx.args.filter((a) => a !== cnt).slice(0, 15).map((a) => { const [key, type = key] = a.split(':'); const range = /^int\((-?\d+)-(-?\d+)\)$/i.exec(type); if (!/^[A-Za-z_][\w]*$/.test(key))
        throw new UsageError(`“${key}” isn’t a usable field name. Use letters, numbers and underscores.`); if (range && Number(range[1]) > Number(range[2]))
        throw new UsageError('Write the range smaller number first, like int(18-65).'); if (range)
        return [key, () => n(Number(range[1]), Number(range[2]))]; if (/^int$/i.test(type))
        return [key, () => n(0, 1000)]; const f = JSON_TYPES[type.toLowerCase()]; if (!f)
        throw new UsageError(`I don’t know the type “${type}”. Types: ${[...Object.keys(JSON_TYPES), 'int', 'int(1-100)'].join(', ')}.`); return [key, f]; });
    const fields = specs.length ? specs : [['name', JSON_TYPES.name], ['email', JSON_TYPES.email], ['username', JSON_TYPES.username]];
    const make = () => Object.fromEntries(fields.map(([k, f]) => [k, f()]));
    const body = JSON.stringify(total === 1 ? make() : Array.from({ length: total }, make), null, 2);
    return `\`\`\`json\n${body.length > 1500 ? `${body.slice(0, 1499)}…` : body}\n\`\`\``;
});

export const fake = defineCommand({
    name: 'fake',
    aliases: ['mock', 'testdata'],
    module: 'Utility',
    description: 'Clearly fake test data: names, emails, addresses, test cards and more',
    cooldown: { uses: 8, windowMs: 20_000, scope: 'user' },
    subcommands: S,
});
