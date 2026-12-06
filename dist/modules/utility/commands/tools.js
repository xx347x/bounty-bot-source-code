/**
 * Tools: small web and text utilities.
 *
 * One parent, because Discord allows an application 100 slash commands and
 * bounty is at that cap; the old `,dns` and `,screenshot` moved in here too.
 * Every tool works anywhere bounty is installed, including as a user app in
 * DMs and other servers, and typing the short form (`,isup`, `,convert`,
 * `,hash`…) still works.
 *
 * All the services used are free and need no key.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UpstreamError, UsageError } from '../../../core/errors.js';
import { remember } from '../../../core/cache.js';
import { addShortcuts } from '../../../core/registry.js';
import { ts } from '../../../core/branding.js';
import { getJson, USER_AGENT } from '../../../core/http.js';
import { normaliseUrl, webTools } from '../../lookups/commands/web.js';
import { timeTools } from './translate.js';
import { savedCommand, todoCommand } from '../keep.js';
import { songLinkCommand } from '../../lookups/handy.js';
import { notice } from '../../../core/sheet.js';
import { emoji } from '../../../core/emoji.js';

const code = (text) => `\`\`\`\n${String(text).replace(/```/g, '`​``').slice(0, 1800)}\n\`\`\``;
const number = (n, digits = 2) => Number(n).toLocaleString('en-GB', { maximumFractionDigits: digits });

/* ------------------------------------------------------------ safety */
const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./,
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^(22[4-9]|2[3-5]\d)\./];
const isPrivate = (addr) => (isIP(addr) === 6
    ? /^(::1?$|f[cd]|fe[89ab]|::ffff:(0|10|127|169\.254|192\.168)\.)/i.test(addr)
    : PRIVATE_V4.some((r) => r.test(addr)));
/**
 * A public web address, checked by what its name resolves to and not only by
 * how it is spelled: a domain pointed at 127.0.0.1 must not let anyone probe
 * the machine bounty runs on.
 */
async function publicUrl(raw) {
    const url = normaliseUrl(raw);
    const found = await lookup(url.hostname, { all: true }).catch(() => []);
    if (!found.length)
        throw new NotFoundError(`\`${url.hostname}\` does not exist.`);
    if (found.some((a) => isPrivate(a.address)))
        throw new UsageError('That address points at a private network, which is not allowed.');
    return url;
}

/* ------------------------------------------------------------ status */
const REDIRECT = new Set([301, 302, 303, 307, 308]);
const status = {
    name: 'status', aliases: ['isup', 'up', 'check'], module: 'Utility', dmSafe: true,
    description: 'Check whether a website is up, and how fast it answers',
    usage: 'tools status <url>',
    examples: ['isup github.com', 'tools status discord.com'],
    cooldown: { uses: 4, windowMs: 15_000 },
    execute: async (ctx) => {
        if (!ctx.args[0])
            throw new UsageError('Give a website address.', 'Like `isup github.com`.');
        const start = await publicUrl(ctx.args[0]);
        let current = start;
        let res = null;
        let error = null;
        const began = performance.now();
        // Redirects are followed by hand so that every hop gets the same private-network check.
        for (let hop = 0; hop <= 5; hop += 1) {
            res = await fetch(current, { redirect: 'manual', headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(10_000) })
                .catch((err) => { error = err; return null; });
            if (!res || !REDIRECT.has(res.status) || !res.headers.get('location'))
                break;
            void res.body?.cancel();
            current = await publicUrl(new URL(res.headers.get('location'), current).href);
        }
        const ms = Math.round(performance.now() - began);
        void res?.body?.cancel();
        const host = start.hostname;
        if (!res) {
            const why = error?.name === 'TimeoutError' ? 'no answer within 10 seconds' : 'the connection failed';
            return ctx.send({ title: `${host} looks down`, description: `${why[0].toUpperCase()}${why.slice(1)}.`, timestamp: false });
        }
        const ok = res.status < 500;
        return ctx.send({
            title: `${host} is ${ok ? 'up' : 'having problems'}`,
            url: current.href,
            fields: [
                { name: 'Status', value: `\`${res.status}${res.statusText ? ` ${res.statusText}` : ''}\``, inline: true },
                { name: 'Response time', value: `\`${ms} ms\``, inline: true },
                ...(current.href !== start.href ? [{ name: 'Ends up at', value: current.href.slice(0, 200) }] : []),
                ...(res.headers.get('server') ? [{ name: 'Server', value: `\`${res.headers.get('server').slice(0, 60)}\``, inline: true }] : []),
            ],
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ shorten */
const shorten = {
    name: 'shorten', aliases: ['short', 'shorturl', 'tinyurl'], module: 'Utility', dmSafe: true,
    description: 'Make a short link',
    usage: 'tools shorten <url>',
    examples: ['shorten https://github.com/discordjs/discord.js'],
    cooldown: { uses: 5, windowMs: 30_000 },
    execute: async (ctx) => {
        if (!ctx.args[0])
            throw new UsageError('Give a link to shorten.');
        const url = normaliseUrl(ctx.args[0]);
        const data = await getJson(`https://is.gd/create.php?format=json&url=${encodeURIComponent(url.href)}`, 'is.gd');
        if (!data?.shorturl)
            throw new UsageError(data?.errormessage ? `is.gd refused it: ${data.errormessage}` : 'That link could not be shortened.');
        return ctx.send(notice('link2', 'Short link', `**${data.shorturl}**\n-# goes to ${url.href.slice(0, 300)}`, { note: 'Made with is.gd' }));
    },
};

/* ------------------------------------------------------------ ip */
const ip = {
    name: 'ip', aliases: ['iplookup', 'geoip'], module: 'Utility', dmSafe: true,
    description: 'Where an IP address or domain is, and who runs its network',
    usage: 'tools ip <address or domain>',
    examples: ['ip 1.1.1.1', 'ip github.com'],
    cooldown: { uses: 4, windowMs: 15_000 },
    execute: async (ctx) => {
        const raw = ctx.args[0]?.replace(/^https?:\/\//, '').split('/')[0];
        if (!raw)
            throw new UsageError('Give an IP address or a domain.');
        let address = raw;
        if (!isIP(raw)) {
            const found = await lookup(raw).catch(() => null);
            if (!found)
                throw new NotFoundError(`\`${raw.slice(0, 60)}\` does not resolve to an address.`);
            address = found.address;
        }
        if (isPrivate(address))
            throw new UsageError('That is a private or reserved address, so it has no public location.');
        const data = await remember(`bounty:ip:${address}`, 21_600, () => getJson(`https://ipwho.is/${encodeURIComponent(address)}`, 'The IP lookup'));
        if (!data?.success)
            throw new NotFoundError(data?.message ? `No details: ${data.message}.` : 'No details for that address.');
        const place = [data.city, data.region, data.country].filter(Boolean).join(', ');
        const map = `https://www.openstreetmap.org/?mlat=${data.latitude}&mlon=${data.longitude}#map=10/${data.latitude}/${data.longitude}`;
        const net = data.connection ?? {};
        return ctx.send({
            title: `${address}${address !== raw ? ` · ${raw}` : ''}`,
            fields: [
                { name: 'Location', value: `${place || 'Unknown'}${data.latitude != null ? ` · [map](${map})` : ''}` },
                { name: 'Network', value: [net.isp || net.org, net.asn ? `AS${net.asn}` : null].filter(Boolean).join(' · ') || 'Unknown' },
                ...(data.timezone?.id ? [{ name: 'Timezone', value: `${data.timezone.id} (UTC${data.timezone.utc ?? ''})`, inline: true }] : []),
                { name: 'Type', value: data.type ?? (isIP(address) === 6 ? 'IPv6' : 'IPv4'), inline: true },
            ],
            footer: 'Approximate · from ipwho.is',
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ domain (whois) */
const vcardName = (entity) => entity?.vcardArray?.[1]?.find((f) => f[0] === 'fn')?.[3] ?? null;
const domain = {
    name: 'domain', aliases: ['whois', 'rdap'], module: 'Utility', dmSafe: true,
    description: 'Who a domain is registered with, and when it expires',
    usage: 'tools domain <domain>',
    examples: ['domain github.com'],
    cooldown: { uses: 4, windowMs: 15_000 },
    execute: async (ctx) => {
        const name = ctx.args[0]?.toLowerCase().replace(/^https?:\/\//, '').split('/')[0].replace(/^www\./, '');
        if (!name || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(name))
            throw new UsageError('Give a domain, like `github.com`.');
        const data = await remember(`bounty:rdap:${name}`, 21_600, () => getJson(`https://rdap.org/domain/${encodeURIComponent(name)}`, 'The domain registry', { timeoutMs: 12_000, headers: { accept: 'application/rdap+json' } }));
        if (!data)
            throw new NotFoundError(`\`${name}\` is not registered, or its registry does not publish details.`);
        const when = (action) => {
            const at = data.events?.find((e) => e.eventAction === action)?.eventDate;
            return at ? `${ts(new Date(at), 'D')} (${ts(new Date(at), 'R')})` : null;
        };
        const registrar = vcardName(data.entities?.find((e) => e.roles?.includes('registrar')));
        const nameservers = (data.nameservers ?? []).map((n) => n.ldhName?.toLowerCase()).filter(Boolean).slice(0, 4);
        return ctx.send({
            title: `${data.ldhName?.toLowerCase() ?? name}`,
            fields: [
                ...(registrar ? [{ name: 'Registrar', value: registrar }] : []),
                ...(when('registration') ? [{ name: 'Registered', value: when('registration') }] : []),
                ...(when('expiration') ? [{ name: 'Expires', value: when('expiration') }] : []),
                ...(when('last changed') ? [{ name: 'Last changed', value: when('last changed') }] : []),
                ...(nameservers.length ? [{ name: 'Nameservers', value: nameservers.map((n) => `\`${n}\``).join(' ') }] : []),
                ...(data.status?.length ? [{ name: 'Status', value: data.status.slice(0, 4).join(', ') }] : []),
            ],
            footer: 'From the domain registry (RDAP)',
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ hash */
const hash = {
    name: 'hash', aliases: ['checksum', 'md5', 'sha256'], module: 'Utility', dmSafe: true,
    description: 'MD5, SHA-1 and SHA-256 of some text',
    usage: 'tools hash <text>',
    examples: ['hash hello world'],
    execute: async (ctx) => {
        const text = ctx.rest();
        if (!text)
            throw new UsageError('Give some text to hash.');
        const of = (algo) => createHash(algo).update(text).digest('hex');
        return ctx.send({
            title: `Hashes`,
            fields: [
                { name: 'MD5', value: `\`${of('md5')}\`` },
                { name: 'SHA-1', value: `\`${of('sha1')}\`` },
                { name: 'SHA-256', value: `\`${of('sha256')}\`` },
            ],
            footer: `${text.length} character${text.length === 1 ? '' : 's'} hashed as UTF-8`,
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ encode / decode */
const FORMATS = {
    base64: {
        to: (t) => Buffer.from(t, 'utf8').toString('base64'),
        from: (t) => {
            const clean = t.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
            if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean))
                throw new UsageError('That is not valid Base64.');
            return Buffer.from(clean, 'base64').toString('utf8');
        },
    },
    url: { to: (t) => encodeURIComponent(t), from: (t) => decodeURIComponent(t) },
    hex: {
        to: (t) => Buffer.from(t, 'utf8').toString('hex'),
        from: (t) => {
            const clean = t.replace(/(0x|\s)/gi, '');
            if (!/^([0-9a-f]{2})*$/i.test(clean))
                throw new UsageError('That is not valid hex.');
            return Buffer.from(clean, 'hex').toString('utf8');
        },
    },
    binary: {
        to: (t) => [...Buffer.from(t, 'utf8')].map((b) => b.toString(2).padStart(8, '0')).join(' '),
        from: (t) => {
            const bits = t.replace(/[^01]/g, '');
            if (!bits.length || bits.length % 8)
                throw new UsageError('Binary needs whole bytes: groups of 8 zeros and ones.');
            return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))).toString('utf8');
        },
    },
};
FORMATS.b64 = FORMATS.base64;
FORMATS.bin = FORMATS.binary;
const codec = (direction) => ({
    name: direction, aliases: direction === 'encode' ? ['enc'] : ['dec'], module: 'Utility', dmSafe: true,
    description: `${direction === 'encode' ? 'Encode text as' : 'Decode text from'} Base64, URL, hex or binary`,
    usage: `tools ${direction} <format> <text>`,
    optionHints: { format: 'base64, url, hex or binary', text: `The text to ${direction}` },
    examples: [`${direction} base64 ${direction === 'encode' ? 'hello' : 'aGVsbG8='}`],
    execute: async (ctx) => {
        const format = FORMATS[ctx.args[0]?.toLowerCase()];
        const text = ctx.rest(1);
        if (!format || !text)
            throw new UsageError(`Give a format and some text: \`${direction} base64 hello\`.`, 'Formats: `base64`, `url`, `hex`, `binary`.');
        let out;
        try {
            out = direction === 'encode' ? format.to(text) : format.from(text);
        }
        catch (err) {
            if (err instanceof UsageError)
                throw err;
            throw new UsageError(`That could not be decoded as ${ctx.args[0].toLowerCase()}.`);
        }
        return ctx.send({
            title: `${direction === 'encode' ? 'Encoded' : 'Decoded'} · ${ctx.args[0].toLowerCase()}`,
            description: out ? code(out) : '*Nothing came out.*',
            timestamp: false,
        });
    },
});

/* ------------------------------------------------------------ uuid */
const uuid = {
    name: 'uuid', aliases: ['guid'], module: 'Utility', dmSafe: true,
    description: 'Random UUIDs (version 4)',
    usage: 'tools uuid [count]',
    examples: ['uuid', 'uuid 5'],
    execute: async (ctx) => {
        const count = Math.min(Math.max(Number.parseInt(ctx.args[0] ?? '1', 10) || 1, 1), 10);
        return ctx.send({
            title: `${count === 1 ? 'A UUID' : `${count} UUIDs`}`,
            description: code(Array.from({ length: count }, () => randomUUID()).join('\n')),
            timestamp: false,
        });
    },
};

/* ------------------------------------------------------------ convert */
/** Common crypto symbols → CoinGecko ids. */
const COINS = {
    btc: 'bitcoin', eth: 'ethereum', sol: 'solana', ltc: 'litecoin', doge: 'dogecoin', xrp: 'ripple',
    ada: 'cardano', usdt: 'tether', usdc: 'usd-coin', bnb: 'binancecoin', trx: 'tron', ton: 'the-open-network',
    xmr: 'monero', dot: 'polkadot', matic: 'matic-network', avax: 'avalanche-2', shib: 'shiba-inu', link: 'chainlink',
};
/** What people type → what mathjs calls it. */
const UNIT_ALIASES = {
    c: 'degC', celsius: 'degC', '°c': 'degC', f: 'degF', fahrenheit: 'degF', '°f': 'degF', k: 'K', kelvin: 'K',
    kmh: 'km/h', kph: 'km/h', 'km/hr': 'km/h', mph: 'mi/h', lbs: 'lb', pounds: 'lb', stone: 'stick', st: 'stick',
    miles: 'mi', mile: 'mi', feet: 'ft', foot: 'ft', inches: 'inch', in: 'inch', yards: 'yd', meters: 'm', metres: 'm',
    kilometers: 'km', kilometres: 'km', centimeters: 'cm', centimetres: 'cm', kilograms: 'kg', kilos: 'kg', grams: 'g',
    ounces: 'oz', litres: 'l', liters: 'l', gallons: 'gal', hours: 'h', minutes: 'min', seconds: 's', days: 'day',
    gb: 'GB', mb: 'MB', kb: 'kB', tb: 'TB',
};
let mathjs = null;
async function units() {
    mathjs ??= import('mathjs').then(({ create, all }) => create(all, { number: 'number' }));
    return mathjs;
}
const fiatRates = () => remember('bounty:fx:usd', 3600, async () => {
    const data = await getJson('https://open.er-api.com/v6/latest/USD', 'The exchange-rate service');
    if (data?.result !== 'success')
        throw new UpstreamError('The exchange-rate service had a problem. Try again in a moment.');
    return { rates: data.rates, updated: data.time_last_update_unix };
});
/** Price of one coin in `fiat` (a lowercase code CoinGecko knows). */
const coinPrice = (id, fiat) => remember(`bounty:coin:${id}:${fiat}`, 120, async () => {
    const data = await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=${fiat}`, 'CoinGecko');
    return data?.[id]?.[fiat] ?? null;
});
const convert = {
    name: 'convert', aliases: ['conv', 'cv'], module: 'Utility', dmSafe: true,
    description: 'Convert currencies, crypto and units',
    // <value>, not <amount>: an "amount" option would be whole numbers only, and 2.5 km is fine.
    usage: 'tools convert <value> <from> <to>',
    optionHints: { value: 'How much, like 100 or 2.5', from: 'usd, btc, km, f…', to: 'eur, usd, mi, c…' },
    examples: ['convert 100 usd eur', 'convert 1 btc usd', 'convert 5 km to miles', 'convert 72 f c'],
    execute: async (ctx) => {
        // "100usd to eur", "100 usd in eur", "5 km -> mi" all read the same.
        const words = ctx.rest().replace(/^(-?[\d.,]+)([a-z°$€£]+)/i, '$1 $2').split(/\s+/)
            .filter((w) => !['to', 'in', 'into', '->', '=', 'as'].includes(w.toLowerCase()));
        const amount = Number((words[0] ?? '').replace(/,/g, ''));
        const [from, to] = [words[1], words[2]].map((w) => (w ?? '').toLowerCase().replace(/^\$$/, 'usd').replace(/^€$/, 'eur').replace(/^£$/, 'gbp'));
        if (!Number.isFinite(amount) || !from || !to)
            throw new UsageError('Give an amount and two currencies or units.', 'Like `convert 100 usd eur` or `convert 5 km mi`.');
        const answer = (title, result, toLabel, fromLabel, note) => ctx.send(notice(
            title === 'Units' ? 'ruler' : title === 'Crypto' ? 'coin' : 'transfer', `${number(amount, 6)} ${fromLabel}`,
            `${emoji('chevron')}  **${number(result, Math.abs(result) < 1 ? 8 : 2)} ${toLabel}**`, { note }));
        // Crypto, against a currency or another coin.
        if (COINS[from] || COINS[to]) {
            const fiat = COINS[from] && COINS[to] ? 'usd' : (COINS[from] ? to : from);
            const value = async (sym) => (COINS[sym] ? coinPrice(COINS[sym], fiat) : 1);
            const [a, b] = await Promise.all([value(from), value(to)]);
            if (a == null || b == null)
                throw new UsageError(`CoinGecko has no ${fiat.toUpperCase()} price for that.`);
            return answer('Crypto', (amount * a) / b, to.toUpperCase(), from.toUpperCase(), 'Live price from CoinGecko');
        }
        // Money.
        if (/^[a-z]{3}$/.test(from) && /^[a-z]{3}$/.test(to)) {
            const { rates, updated } = await fiatRates();
            const [rf, rt] = [rates[from.toUpperCase()], rates[to.toUpperCase()]];
            if (rf && rt)
                return answer('Currency', (amount / rf) * rt, to.toUpperCase(), from.toUpperCase(), `1 ${from.toUpperCase()} = ${number(rt / rf, 6)} ${to.toUpperCase()} · rates from ${new Date(updated * 1000).toUTCString().slice(5, 16)}`);
        }
        // Everything else is a unit.
        const math = await units().catch(() => {
            throw new UsageError('Unit conversion is not installed on this instance.');
        });
        const fromUnit = UNIT_ALIASES[from] ?? words[1];
        const toUnit = UNIT_ALIASES[to] ?? words[2];
        let result;
        try {
            result = math.unit(amount, fromUnit).toNumber(toUnit);
        }
        catch {
            throw new UsageError(`I do not know how to turn \`${words[1].slice(0, 20)}\` into \`${words[2].slice(0, 20)}\`.`, 'Currencies are 3-letter codes (usd, eur), coins are symbols (btc), units are like km, mi, kg, lb, c, f.');
        }
        const label = (typed, unit) => ({ degC: '°C', degF: '°F', K: 'K' })[unit] ?? typed;
        return answer('Units', result, label(words[2], toUnit), label(words[1], fromUnit));
    },
};

/* ------------------------------------------------------------ the parent */
const { dns, screenshot } = webTools;
const children = [status, screenshot, dns, ip, domain, shorten, convert, timeTools.timezone, hash, codec('encode'), codec('decode'), uuid, savedCommand, todoCommand, songLinkCommand];
export const tools = defineCommand({
    name: 'tools',
    aliases: ['tool'],
    module: 'Utility',
    dmSafe: true,
    description: 'Web and text tools, conversions, and your own lists: saved messages and a to-do list',
    subcommands: Object.fromEntries(children.map((c) => [c.name, c])),
});

addShortcuts({
    isup: 'tools status', sitestatus: 'tools status',
    screenshot: 'tools screenshot', ss: 'tools screenshot', webshot: 'tools screenshot', capture: 'tools screenshot',
    dns: 'tools dns', dnslookup: 'tools dns', nslookup: 'tools dns',
    ip: 'tools ip', iplookup: 'tools ip', geoip: 'tools ip',
    domain: 'tools domain', rdap: 'tools domain',
    shorten: 'tools shorten', shorturl: 'tools shorten', tinyurl: 'tools shorten',
    convert: 'tools convert', conv: 'tools convert',
    hash: 'tools hash', md5: 'tools hash', sha256: 'tools hash',
    encode: 'tools encode', decode: 'tools decode', base64: 'tools encode base64',
    uuid: 'tools uuid', guid: 'tools uuid',
    timezone: 'tools time', tz: 'tools time', time: 'tools time',
    saved: 'tools saved', bookmarks: 'tools saved', todo: 'tools todo', todos: 'tools todo', tasks: 'tools todo',
    songlink: 'tools songlink', song: 'tools songlink',
});
