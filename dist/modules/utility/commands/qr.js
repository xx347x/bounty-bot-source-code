/**
 * QR.
 *
 * Makes QR codes as PNG pictures: plain text, links, Wi-Fi, contact cards,
 * email, phone, map points and calendar events. The encoder is written out
 * here (byte mode, versions 1 to 40, error correction M) and the PNG is
 * written with node:zlib, so there is no package to install and nothing is
 * fetched or stored. Typed-only.
 *
 * `,qr url https://example.com`. Wi-Fi codes carry a password, so that one is
 * sent to your DMs and the message that held the password is deleted when the
 * bot can.
 */
import { deflateSync } from 'node:zlib';
import { AttachmentBuilder } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';

/* ----------------------------------------------------- QR encoder core */
const ECC_PER_BLOCK = {
    0: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    1: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    2: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    3: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const NUM_BLOCKS = {
    0: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    1: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    2: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    3: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};
const FORMAT_BITS = { 0: 1, 1: 0, 2: 3, 3: 2 };
const bit = (x, i) => ((x >>> i) & 1) !== 0;
const rawModules = (v) => { let r = (16 * v + 128) * v + 64; if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    r -= (25 * a - 10) * a - 55;
    if (v >= 7)
        r -= 36;
} return r; };
const dataCodewords = (v, e) => Math.floor(rawModules(v) / 8) - ECC_PER_BLOCK[e][v - 1] * NUM_BLOCKS[e][v - 1];
function gfMul(x, y) { let z = 0; for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
} return z; }
function rsDivisor(deg) { const r = new Array(deg).fill(0); r[deg - 1] = 1; let root = 1; for (let i = 0; i < deg; i += 1) {
    for (let j = 0; j < deg; j += 1) {
        r[j] = gfMul(r[j], root);
        if (j + 1 < deg)
            r[j] ^= r[j + 1];
    }
    root = gfMul(root, 2);
} return r; }
function rsRemainder(data, div) { const r = div.map(() => 0); for (const b of data) {
    const f = b ^ r.shift();
    r.push(0);
    div.forEach((c, i) => { r[i] ^= gfMul(c, f); });
} return r; }
/** Encodes bytes into a QR symbol and returns the module grid (true = dark). */
export function qrEncode(bytes, ecl = 1) {
    let ver = 1;
    for (;; ver += 1) {
        if (ver > 40)
            throw new UsageError('That is too much data for one QR code.');
        const cc = ver <= 9 ? 8 : 16;
        if (4 + cc + 8 * bytes.length <= dataCodewords(ver, ecl) * 8)
            break;
    }
    const bits = [];
    const put = (val, len) => { for (let i = len - 1; i >= 0; i -= 1)
        bits.push((val >>> i) & 1); };
    put(0b0100, 4);
    put(bytes.length, ver <= 9 ? 8 : 16);
    for (const b of bytes)
        put(b, 8);
    const cap = dataCodewords(ver, ecl) * 8;
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - (bits.length % 8)) % 8);
    for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11)
        put(pad, 8);
    const data = [];
    for (let i = 0; i < bits.length; i += 8)
        data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    const nb = NUM_BLOCKS[ecl][ver - 1];
    const eb = ECC_PER_BLOCK[ecl][ver - 1];
    const raw = Math.floor(rawModules(ver) / 8);
    const shortBlocks = nb - (raw % nb);
    const shortLen = Math.floor(raw / nb);
    const div = rsDivisor(eb);
    const blocks = [];
    for (let i = 0, k = 0; i < nb; i += 1) {
        const len = shortLen - eb + (i < shortBlocks ? 0 : 1);
        const d = data.slice(k, k + len);
        k += len;
        const e = rsRemainder(d, div);
        if (i < shortBlocks)
            d.push(0);
        blocks.push(d.concat(e));
    }
    const all = [];
    for (let i = 0; i < blocks[0].length; i += 1)
        blocks.forEach((b, j) => { if (i !== shortLen - eb || j >= shortBlocks)
            all.push(b[i]); });
    const size = ver * 4 + 17;
    const mod = Array.from({ length: size }, () => new Array(size).fill(false));
    const fn = Array.from({ length: size }, () => new Array(size).fill(false));
    const setFn = (x, y, dark) => { mod[y][x] = dark; fn[y][x] = true; };
    for (let i = 0; i < size; i += 1) {
        setFn(6, i, i % 2 === 0);
        setFn(i, 6, i % 2 === 0);
    }
    const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy += 1)
        for (let dx = -4; dx <= 4; dx += 1) {
            const d = Math.max(Math.abs(dx), Math.abs(dy));
            const x = cx + dx;
            const y = cy + dy;
            if (x >= 0 && x < size && y >= 0 && y < size)
                setFn(x, y, d !== 2 && d !== 4);
        } };
    finder(3, 3);
    finder(size - 4, 3);
    finder(3, size - 4);
    const na = ver === 1 ? 0 : Math.floor(ver / 7) + 2;
    const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (na * 2 - 2)) * 2;
    const pos = ver === 1 ? [] : [6];
    for (let p = size - 7; pos.length < na; p -= step)
        pos.splice(1, 0, p);
    pos.forEach((px, i) => pos.forEach((py, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0))
            return;
        for (let dy = -2; dy <= 2; dy += 1)
            for (let dx = -2; dx <= 2; dx += 1)
                setFn(px + dx, py + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    const drawFormat = (mask) => {
        const d = (FORMAT_BITS[ecl] << 3) | mask;
        let rem = d;
        for (let i = 0; i < 10; i += 1)
            rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
        const b = ((d << 10) | rem) ^ 0x5412;
        for (let i = 0; i <= 5; i += 1)
            setFn(8, i, bit(b, i));
        setFn(8, 7, bit(b, 6));
        setFn(8, 8, bit(b, 7));
        setFn(7, 8, bit(b, 8));
        for (let i = 9; i < 15; i += 1)
            setFn(14 - i, 8, bit(b, i));
        for (let i = 0; i < 8; i += 1)
            setFn(size - 1 - i, 8, bit(b, i));
        for (let i = 8; i < 15; i += 1)
            setFn(8, size - 15 + i, bit(b, i));
        setFn(8, size - 8, true);
    };
    drawFormat(0);
    if (ver >= 7) {
        let rem = ver;
        for (let i = 0; i < 12; i += 1)
            rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
        const b = (ver << 12) | rem;
        for (let i = 0; i < 18; i += 1) {
            const a = size - 11 + (i % 3);
            const c = Math.floor(i / 3);
            setFn(a, c, bit(b, i));
            setFn(c, a, bit(b, i));
        }
    }
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6)
            right = 5;
        for (let vert = 0; vert < size; vert += 1)
            for (let j = 0; j < 2; j += 1) {
                const x = right - j;
                const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
                if (!fn[y][x] && i < all.length * 8) {
                    mod[y][x] = bit(all[i >>> 3], 7 - (i & 7));
                    i += 1;
                }
            }
    }
    const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
    const applyMask = (m) => { for (let y = 0; y < size; y += 1)
        for (let x = 0; x < size; x += 1)
            if (!fn[y][x] && MASKS[m](x, y))
                mod[y][x] = !mod[y][x]; };
    const penalty = () => {
        let p = 0;
        const lines = [];
        for (let a = 0; a < size; a += 1) {
            lines.push(mod[a].map((v) => (v ? '1' : '0')).join(''));
            lines.push(mod.map((r) => (r[a] ? '1' : '0')).join(''));
        }
        for (const l of lines) {
            for (const m of l.matchAll(/0{5,}|1{5,}/g))
                p += 3 + (m[0].length - 5);
            p += 40 * ((l.match(/(?=10111010000|00001011101)/g) ?? []).length);
        }
        for (let y = 0; y < size - 1; y += 1)
            for (let x = 0; x < size - 1; x += 1) {
                const c = mod[y][x];
                if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1])
                    p += 3;
            }
        const dark = mod.reduce((s, r) => s + r.filter(Boolean).length, 0);
        return p + 10 * Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size));
    };
    let best = 0;
    let bestPen = Infinity;
    for (let m = 0; m < 8; m += 1) {
        applyMask(m);
        drawFormat(m);
        const p = penalty();
        if (p < bestPen) {
            bestPen = p;
            best = m;
        }
        applyMask(m);
    }
    applyMask(best);
    drawFormat(best);
    return mod;
}
/* ---------------------------------------------------------------- PNG */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1)
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
} return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf)
    c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}
/** A module grid as a black-on-white greyscale PNG with a 4-module quiet zone. */
export function qrPng(grid) {
    const n = grid.length + 8;
    const scale = Math.max(4, Math.min(12, Math.floor(640 / n)));
    const w = n * scale;
    const raw = Buffer.alloc((w + 1) * w, 255);
    for (let y = 0; y < w; y += 1) {
        raw[y * (w + 1)] = 0;
        const gy = Math.floor(y / scale) - 4;
        for (let x = 0; x < w; x += 1) {
            const gx = Math.floor(x / scale) - 4;
            if (gy >= 0 && gy < grid.length && gx >= 0 && gx < grid.length && grid[gy][gx])
                raw[y * (w + 1) + 1 + x] = 0;
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(w, 4);
    ihdr[8] = 8;
    ihdr[9] = 0;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
/* --------------------------------------------------------- commands */
const MAX_BYTES = 1200;
const defang = (s) => String(s).replace(/@/g, '@\u200b');
const short = (s, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const body = (ctx) => ctx.args.join(' ').trim();
async function textArg(ctx) {
    let t = body(ctx);
    if (!t) {
        const id = ctx.message?.reference?.messageId;
        const replied = id ? await ctx.channel?.messages?.fetch?.(id).catch(() => null) : null;
        t = replied?.content?.trim() ?? '';
    }
    return t;
}
/** Splits on spaces but keeps "quoted phrases" together. */
const words = (args) => [...args.join(' ').matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
async function send(ctx, data, label, { priv = false, wipe = false } = {}) {
    const bytes = Buffer.from(data, 'utf8');
    if (bytes.length === 0)
        throw new UsageError('There is nothing to put in the code.');
    if (bytes.length > MAX_BYTES)
        throw new UsageError(`That is ${bytes.length} bytes. A code here holds up to ${MAX_BYTES}.`);
    const file = new AttachmentBuilder(qrPng(qrEncode([...bytes])), { name: 'qr.png' });
    if (wipe) {
        try {
            await ctx.message?.delete?.();
        }
        catch { /* no permission, or already gone */ }
    }
    if (priv) {
        try {
            await ctx.author.send({ content: label, files: [file] });
        }
        catch {
            return ctx.reply(`${emoji('warn2_amber')} I couldn’t DM you, so nothing was sent. Turn on direct messages from this server and run it again.`);
        }
        return ctx.reply(`${emoji('check2_green')} Sent to your DMs.`);
    }
    return ctx.send({ content: label, files: [file] });
}
const esc = (s) => String(s).replace(/([\\;,":])/g, '\\$1');
const S = {};
const def = (name, aliases, description, usage, example, run) => {
    S[name] = { name, aliases, module: 'Utility', description, usage: `qr ${usage}`, examples: [`qr ${example}`], execute: async (ctx) => run(ctx) };
};
def('text', ['plain', 'txt'], 'QR of plain text', 'text <text>  (or reply to a message)', 'text Hello there', async (ctx) => { const t = await textArg(ctx); if (!t)
    throw new UsageError('Give some text, or reply to a message. Usage: qr text <text>'); return send(ctx, t, `QR code for: ${defang(short(t))}`); });
def('url', ['link'], 'QR of a link', 'url <https://…>', 'url https://example.com', (ctx) => { let t = body(ctx); if (t && !/^[a-z][a-z0-9+.-]*:/i.test(t))
    t = `https://${t}`; let u; try {
    u = new URL(t);
}
catch {
    throw new UsageError('That isn’t a link. Usage: qr url https://example.com');
} if (!/^https?:$/.test(u.protocol))
    throw new UsageError('Only http and https links are allowed.'); return send(ctx, u.href, `QR code for ${defang(short(u.href))}`); });
def('wifi', ['wireless'], 'QR for a Wi-Fi network', 'wifi "<name>" "<password>" [WPA|WEP|none] [hidden]', 'wifi "Home Network" "correct horse" WPA', (ctx) => { const w = words(ctx.args); const hidden = w.some((x) => x.toLowerCase() === 'hidden'); const rest = w.filter((x) => x.toLowerCase() !== 'hidden'); const [ssid, pw, kind] = rest; if (!ssid)
    throw new UsageError('Give the network name and password. Usage: qr wifi "Home Network" "password" WPA'); const t = (kind ?? (pw && pw.toLowerCase() !== 'none' ? 'WPA' : 'nopass')).toUpperCase(); const type = ['NONE', 'NOPASS'].includes(t) || !pw || pw.toLowerCase() === 'none' ? 'nopass' : t; if (!['WPA', 'WEP', 'nopass'].includes(type))
    throw new UsageError('The security type is WPA, WEP or none.'); return send(ctx, `WIFI:T:${type};S:${esc(ssid)};${type === 'nopass' ? '' : `P:${esc(pw)};`}${hidden ? 'H:true;' : ''};`, `Wi-Fi QR for **${defang(short(ssid, 40))}** (${type === 'nopass' ? 'open network' : type}). Scan it with a phone camera to join.`, { priv: true, wipe: true }); });
def('vcard', ['contact', 'card'], 'QR contact card', 'vcard "<name>" [phone] [email] ["<organisation>"]', 'vcard "Jane Doe" +441632960000 jane@example.com', (ctx) => { const [name, phone, mail, org] = words(ctx.args); if (!name)
    throw new UsageError('Give at least a name. Usage: qr vcard "Jane Doe" +441632960000 jane@example.com'); const e = (s) => String(s).replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n'); const parts = name.split(/\s+/); const last = parts.length > 1 ? parts.pop() : ''; const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${e(last)};${e(parts.join(' '))};;;`, `FN:${e(name)}`]; if (org)
    lines.push(`ORG:${e(org)}`); if (phone)
    lines.push(`TEL:${e(phone)}`); if (mail)
    lines.push(`EMAIL:${e(mail)}`); lines.push('END:VCARD'); return send(ctx, lines.join('\n'), `Contact QR for **${defang(short(name, 40))}**`); });
def('email', ['mail', 'mailto'], 'QR that opens an email', 'email <address> ["<subject>"] ["<message>"]', 'email hello@example.com "Hi" "Nice to meet you"', (ctx) => { const [to, subject, text] = words(ctx.args); if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to))
    throw new UsageError('Give an email address. Usage: qr email hello@example.com "Subject" "Message"'); const q = [subject && `subject=${encodeURIComponent(subject)}`, text && `body=${encodeURIComponent(text)}`].filter(Boolean).join('&'); return send(ctx, `mailto:${to}${q ? `?${q}` : ''}`, `Email QR for ${defang(to)}`); });
def('phone', ['tel', 'call'], 'QR that calls a number', 'phone <number>', 'phone +441632960000', (ctx) => { const t = body(ctx).replace(/[\s().-]/g, ''); if (!/^\+?\d{3,15}$/.test(t))
    throw new UsageError('Give a phone number, like +441632960000.'); return send(ctx, `tel:${t}`, `Call QR for ${t}`); });
def('geo', ['map', 'location'], 'QR for a map location', 'geo <latitude> <longitude>', 'geo 51.5007 -0.1246', (ctx) => { const [la, lo] = ctx.args.map((a) => Number(a.replace(/,$/, ''))); if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180)
    throw new UsageError('Give a latitude (-90 to 90) and longitude (-180 to 180). Usage: qr geo 51.5007 -0.1246'); return send(ctx, `geo:${la},${lo}`, `Map QR for ${la}, ${lo}`); });
def('event', ['calendar', 'ical'], 'QR calendar event', 'event "<title>" <start> [end] ["<place>"]', 'event "Quiz night" 2026-12-04T19:00 2026-12-04T22:00 "The Anchor"', (ctx) => { const w = words(ctx.args); const [title, s, ...r] = w; if (!title || !s)
    throw new UsageError('Give a title and start time (UTC). Usage: qr event "Quiz night" 2026-12-04T19:00 2026-12-04T22:00 "The Anchor"'); const parse = (x) => { const d = new Date(/z$|[+-]\d\d:?\d\d$/i.test(x) ? x : `${x.replace(' ', 'T')}${x.length <= 10 ? 'T00:00' : ''}Z`); if (Number.isNaN(d.getTime()))
    throw new UsageError(`I can’t read “${defang(short(x, 30))}” as a date. Use 2026-12-04T19:00 (UTC).`); return d; }; const start = parse(s); const second = r[0] && !Number.isNaN(Date.parse(r[0])) ? r.shift() : null; const end = second ? parse(second) : new Date(start.getTime() + 3600_000); const place = r[0]; const f = (d) => d.toISOString().replace(/[-:]|\.\d{3}/g, ''); const e = (x) => String(x).replace(/([\\;,])/g, '\\$1'); const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `SUMMARY:${e(title)}`, `DTSTART:${f(start)}`, `DTEND:${f(end)}`]; if (place)
    lines.push(`LOCATION:${e(place)}`); lines.push('END:VEVENT', 'END:VCALENDAR'); return send(ctx, lines.join('\n'), `Event QR for **${defang(short(title, 40))}** • <t:${Math.floor(start.getTime() / 1000)}:f> (times read as UTC)`); });
export const qr = defineCommand({
    name: 'qr',
    aliases: ['qrcode'],
    module: 'Utility',
    description: 'Make QR codes for text, links, Wi-Fi, contacts, email, phone, maps and events',
    cooldown: { uses: 5, windowMs: 20_000, scope: 'user' },
    subcommands: S,
});
