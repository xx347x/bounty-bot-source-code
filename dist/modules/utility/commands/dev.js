/**
 * Dev.
 *
 * Developer tools: JSON and CSV, hashes and encodings, ids, cron, URLs,
 * IP subnets, HTTP and exit codes, and Discord helpers (snowflakes,
 * permission and intent numbers, invite URLs, embed limits).
 * Pure JavaScript and node:crypto, nothing fetched, nothing stored.
 *
 * Give the input after the command, or reply to a message and run it with
 * no input. Code fences around the input are removed. Typed-only.
 */
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { GatewayIntentBits, PermissionFlagsBits } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
const EPOCH = 1420070400000n;
const LIMIT = 1800;
const fence = (s, lang = '') => `\`\`\`${lang}\n${String(s).length > LIMIT ? `${String(s).slice(0, LIMIT - 1)}…` : s}\n\`\`\``.replace(/`{3}\n`{3}/, '```\n```');
const ok = (t) => `${emoji('check2_green')} ${t}`;
const bad = (t) => `${emoji('warn2_amber')} ${t}`;
const cut = (s) => (String(s).length > LIMIT ? `${String(s).slice(0, LIMIT - 1)}…` : String(s));
const safe = (s) => cut(s).replace(/@/g, '@​');
async function raw(ctx) {
    let t = ctx.args.join(' ').trim();
    if (!t) {
        const id = ctx.message?.reference?.messageId;
        const replied = id ? await ctx.channel?.messages?.fetch?.(id).catch(() => null) : null;
        t = replied?.content?.trim() ?? '';
    }
    return t.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/, '').trim();
}
const need = (t, usage) => { if (!t)
    throw new UsageError(`Give some input, or reply to a message. Usage: ${usage}`); return t; };
const toBig = (s, what = 'a number') => { try {
    return BigInt(String(s).trim());
}
catch {
    throw new UsageError(`Give ${what} (digits only).`);
} };
/* ------------------------------------------------------------ encodings */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) { let bits = 0, v = 0, out = ''; for (const b of buf) {
    v = (v << 8) | b;
    bits += 8;
    while (bits >= 5) {
        out += B32[(v >>> (bits - 5)) & 31];
        bits -= 5;
    }
} if (bits)
    out += B32[(v << (5 - bits)) & 31]; return out + '='.repeat((8 - out.length % 8) % 8); }
function base32Decode(s) { const c = s.replace(/=+$/, '').toUpperCase().replace(/\s/g, ''); if (/[^A-Z2-7]/.test(c))
    throw new UsageError('That is not valid base32.'); let bits = 0, v = 0; const out = []; for (const ch of c) {
    v = (v << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
        out.push((v >>> (bits - 8)) & 255);
        bits -= 8;
    }
} return Buffer.from(out); }
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58Encode(buf) { let n = BigInt(`0x${buf.toString('hex') || '0'}`); let out = ''; while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
} for (const b of buf) {
    if (b)
        break;
    out = `1${out}`;
} return out; }
function base58Decode(s) { let n = 0n; for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0)
        throw new UsageError('That is not valid base58.');
    n = n * 58n + BigInt(i);
} let hex = n.toString(16); if (hex.length % 2)
    hex = `0${hex}`; const zeros = s.length - s.replace(/^1+/, '').length; return Buffer.concat([Buffer.alloc(zeros), n ? Buffer.from(hex, 'hex') : Buffer.alloc(0)]); }
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1)
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
} return t; })();
export const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf)
    c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const decodeFlag = (args) => { const d = /^(decode|dec|d|from)$/i.test(args[0] ?? ''); return [d, d ? args.slice(1).join(' ') : args.join(' ')]; };
const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/* ------------------------------------------------------------ data tables */
const HTTP = { 100: 'Continue', 101: 'Switching Protocols', 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized (really: unauthenticated)', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 413: 'Payload Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type', 418: 'I’m a teapot', 422: 'Unprocessable Content', 425: 'Too Early', 429: 'Too Many Requests (rate limited)', 451: 'Unavailable For Legal Reasons', 500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported' };
const MIME = { html: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', xml: 'application/xml', txt: 'text/plain', csv: 'text/csv', md: 'text/markdown', pdf: 'application/pdf', zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', woff2: 'font/woff2', ttf: 'font/ttf', wasm: 'application/wasm', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', yaml: 'application/yaml', yml: 'application/yaml', ts: 'text/typescript' };
const EXIT = { 0: 'Success', 1: 'General error', 2: 'Misuse of a shell builtin, or a bad argument', 126: 'Command found but not executable', 127: 'Command not found', 128: 'Invalid exit argument', 130: 'Stopped with Ctrl+C (SIGINT)', 137: 'Killed (SIGKILL), often the out-of-memory killer', 139: 'Segmentation fault (SIGSEGV)', 143: 'Terminated (SIGTERM)', 255: 'Exit status out of range' };
const ERRNO = { 1: ['EPERM', 'Operation not permitted'], 2: ['ENOENT', 'No such file or directory'], 3: ['ESRCH', 'No such process'], 4: ['EINTR', 'Interrupted system call'], 5: ['EIO', 'Input/output error'], 9: ['EBADF', 'Bad file descriptor'], 11: ['EAGAIN', 'Try again'], 12: ['ENOMEM', 'Out of memory'], 13: ['EACCES', 'Permission denied'], 17: ['EEXIST', 'File exists'], 20: ['ENOTDIR', 'Not a directory'], 21: ['EISDIR', 'Is a directory'], 22: ['EINVAL', 'Invalid argument'], 24: ['EMFILE', 'Too many open files'], 28: ['ENOSPC', 'No space left on device'], 32: ['EPIPE', 'Broken pipe'], 98: ['EADDRINUSE', 'Address already in use'], 104: ['ECONNRESET', 'Connection reset by peer'], 110: ['ETIMEDOUT', 'Connection timed out'], 111: ['ECONNREFUSED', 'Connection refused'] };
const HEADERS = { 'content-type': 'The media type of the body, like application/json.', accept: 'The media types the client can handle.', authorization: 'Credentials, like a Bearer token.', 'cache-control': 'Caching rules (max-age, no-store…).', etag: 'A version tag for a resource, used for conditional requests.', 'if-none-match': 'Send the body only if the ETag has changed.', cookie: 'Cookies the client sends back.', 'set-cookie': 'Asks the client to store a cookie.', location: 'Where to go next (redirects, 201 Created).', 'user-agent': 'Which client is making the request.', origin: 'The site making a cross-origin request (CORS).', 'access-control-allow-origin': 'Which origins may read the response (CORS).', 'content-length': 'Body size in bytes.', 'retry-after': 'How long to wait before retrying (429, 503).', 'x-ratelimit-remaining': 'Requests left in the current window (common convention).', 'strict-transport-security': 'Tells browsers to use HTTPS only.', 'content-security-policy': 'Which sources a page may load from.', host: 'The domain the request is for.', referer: 'The page that linked here (spelled wrong on purpose, forever).' };
const ASCII_CTRL = ['NUL', 'SOH', 'STX', 'ETX', 'EOT', 'ENQ', 'ACK', 'BEL', 'BS', 'TAB', 'LF', 'VT', 'FF', 'CR', 'SO', 'SI', 'DLE', 'DC1', 'DC2', 'DC3', 'DC4', 'NAK', 'SYN', 'ETB', 'CAN', 'EM', 'SUB', 'ESC', 'FS', 'GS', 'RS', 'US'];
const GITIGNORE = { node: 'node_modules/\n.env\ndist/\nbuild/\n*.log\nnpm-debug.log*\ncoverage/\n.DS_Store', python: '__pycache__/\n*.py[cod]\n.venv/\nvenv/\n.env\ndist/\n*.egg-info/\n.pytest_cache/\n.DS_Store', java: '*.class\n*.jar\ntarget/\nbuild/\n.gradle/\n.idea/\n*.iml\nout/', go: '*.exe\n*.test\n*.out\nvendor/\nbin/\n.env', rust: 'target/\nCargo.lock\n**/*.rs.bk\n.env', dotnet: 'bin/\nobj/\n*.user\n.vs/\n*.suo\n.env', unity: '[Ll]ibrary/\n[Tt]emp/\n[Oo]bj/\n[Bb]uild/\n[Ll]ogs/\n*.csproj\n*.sln' };
const LICENSES = { mit: ['MIT', 'Very permissive. Do almost anything, keep the copyright notice and licence text. No warranty.'], apache: ['Apache 2.0', 'Permissive, with an explicit patent grant. Keep notices and state your changes.'], gpl3: ['GPL v3', 'Copyleft. Anyone who distributes a modified version must release it under GPL v3 with source.'], lgpl: ['LGPL v3', 'Weaker copyleft. You can link to it from other code, but changes to the library itself stay open.'], bsd2: ['BSD 2-Clause', 'Permissive like MIT. Keep the notice.'], bsd3: ['BSD 3-Clause', 'Like BSD 2-Clause, and you can’t use the authors’ names to endorse your product.'], mpl: ['MPL 2.0', 'File-level copyleft. Changes to MPL files stay open, the rest of your code needn’t.'], unlicense: ['The Unlicense', 'Public-domain dedication. No conditions.'], agpl: ['AGPL v3', 'Like GPL v3, and it also applies when the software is offered over a network.'], cc0: ['CC0', 'Public-domain dedication, mainly for data and creative work rather than code.'] };
const PERM_NAMES = Object.entries(PermissionFlagsBits ?? {});
const INTENT_NAMES = Object.entries(GatewayIntentBits ?? {}).filter(([, v]) => typeof v === 'number');
const normName = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const ipNum = (s) => { const p = s.split('.').map(Number); if (p.length !== 4 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 255))
    throw new UsageError('Give an IPv4 address and prefix, like 192.168.1.10/24.'); return ((p[0] * 2 ** 24) + (p[1] << 16) + (p[2] << 8) + p[3]) >>> 0; };
const ipStr = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
const human = (n, base, units) => { let i = 0; while (n >= base && i < units.length - 1) {
    n /= base;
    i += 1;
} return `${Number(n.toFixed(2)).toLocaleString('en-GB')} ${units[i]}`; };
function parseCsv(text) { const rows = []; let row = [], f = '', q = false; const t = text.replace(/ \| /g, '\n'); for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (q) {
        if (c === '"' && t[i + 1] === '"') {
            f += '"';
            i += 1;
        }
        else if (c === '"')
            q = false;
        else
            f += c;
    }
    else if (c === '"')
        q = true;
    else if (c === ',') {
        row.push(f);
        f = '';
    }
    else if (c === '\n' || c === '\r') {
        if (c === '\r' && t[i + 1] === '\n')
            i += 1;
        row.push(f);
        rows.push(row);
        row = [];
        f = '';
    }
    else
        f += c;
} if (f || row.length) {
    row.push(f);
    rows.push(row);
} return rows.filter((r) => r.some((x) => x !== '')); }
/* ---------------------------------------------------------------- cron */
const CRON_FIELDS = [['minute', 0, 59], ['hour', 0, 23], ['day of month', 1, 31], ['month', 1, 12], ['day of week', 0, 6]];
const MON = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function cronParse(expr) {
    const f = expr.trim().split(/\s+/);
    if (f.length !== 5)
        throw new UsageError('A cron expression has 5 fields: minute hour day-of-month month day-of-week. Example: `*/15 9-17 * * 1-5`');
    return f.map((part, i) => {
        const [name, lo, hi] = CRON_FIELDS[i];
        const set = new Set();
        let star = false;
        for (let piece of part.toLowerCase().split(',')) {
            if (i === 3)
                piece = piece.replace(/[a-z]{3}/g, (m) => String(MON.findIndex((x) => x.toLowerCase().startsWith(m))));
            if (i === 4)
                piece = piece.replace(/[a-z]{3}/g, (m) => String(DOW.findIndex((x) => x.toLowerCase().startsWith(m))));
            const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(piece);
            if (!m)
                throw new UsageError(`I can’t read the ${name} field “${part}”.`);
            let [a, b] = m[1] === '*' ? [lo, hi] : m[1].includes('-') ? m[1].split('-').map(Number) : [Number(m[1]), m[2] ? hi : Number(m[1])];
            if (m[1] === '*' && !m[2])
                star = true;
            if (i === 4 && b === 7)
                b = 6;
            if (i === 4 && a === 7)
                a = 0;
            if (a < lo || b > hi || a > b)
                throw new UsageError(`The ${name} field has to be ${lo} to ${hi}.`);
            for (let v = a; v <= b; v += Number(m[2] ?? 1))
                set.add(v);
        }
        return { set, star, raw: part };
    });
}
const pad = (n) => String(n).padStart(2, '0');
function cronExplain(expr) {
    const [mi, h, dom, mo, dow] = cronParse(expr);
    const list = (f, names) => [...f.set].map((v) => names?.[v] ?? v).join(', ');
    const parts = [];
    if (mi.raw === '*' && h.raw === '*')
        parts.push('Every minute');
    else if (/^\*\/\d+$/.test(mi.raw) && h.raw === '*')
        parts.push(`Every ${mi.raw.slice(2)} minutes`);
    else if (mi.set.size === 1 && h.set.size === 1)
        parts.push(`At ${pad([...h.set][0])}:${pad([...mi.set][0])}`);
    else
        parts.push(`At minute ${list(mi)} past ${h.star ? 'every hour' : `hour ${list(h)}`}`);
    if (!dom.star)
        parts.push(`on day ${list(dom)} of the month`);
    if (!dow.star)
        parts.push(`on ${list(dow, DOW)}`);
    if (!mo.star)
        parts.push(`in ${list(mo, MON)}`);
    return `${parts.join(' ')} (UTC unless your scheduler says otherwise).`;
}
function cronNext(expr, n = 5) {
    const [mi, h, dom, mo, dow] = cronParse(expr);
    const out = [];
    const t = new Date(Math.floor(Date.now() / 60000) * 60000 + 60000);
    for (let i = 0; i < 2 * 366 * 1440 && out.length < n; i += 1, t.setUTCMinutes(t.getUTCMinutes() + 1)) {
        if (!mi.set.has(t.getUTCMinutes()) || !h.set.has(t.getUTCHours()) || !mo.set.has(t.getUTCMonth() + 1))
            continue;
        const dm = dom.set.has(t.getUTCDate());
        const dw = dow.set.has(t.getUTCDay());
        if (!(dom.star || dow.star ? dm && dw : dm || dw))
            continue;
        out.push(new Date(t));
    }
    return out;
}
/* ------------------------------------------------------------ commands */
/** Replies that are one code block, where mentions can’t ping, so nothing needs to be broken (an @media rule or a SQL @variable stays copyable). */
const PLAIN = new Set(['md2html', 'html2md', 'json2yaml', 'beautifycss', 'sql']);
const S = {};
/** def(name, aliases, description, usage, fn(text, args, ctx) → string, { text: false } for commands that read args only) */
const def = (name, aliases, description, usage, fn, { text = true, plain = PLAIN.has(name) } = {}) => {
    S[name] = { name, aliases, module: 'Utility', description, usage: `dev ${usage}`, examples: [`dev ${usage}`],
        execute: async (ctx) => { const t = text ? await raw(ctx) : ctx.args.join(' ').trim(); if (text)
            need(t, `dev ${usage}`); return ctx.reply(plain ? cut(await fn(t, ctx.args, ctx)) : safe(await fn(t, ctx.args, ctx))); } };
};
const json = (t) => { try {
    return JSON.parse(t);
}
catch (e) {
    const pos = /position (\d+)/.exec(e.message)?.[1];
    const near = pos ? ` Near: \`${t.slice(Math.max(0, +pos - 12), +pos + 12).replace(/\s+/g, ' ')}\`` : '';
    throw new UsageError(`That isn’t valid JSON: ${e.message}.${near}`);
} };
def('json', ['prettyjson', 'jsonpretty'], 'Pretty-print JSON', 'json <json>', (t) => fence(JSON.stringify(json(t), null, 2), 'json'));
def('jsonmin', ['minifyjson'], 'Minify JSON', 'jsonmin <json>', (t) => fence(JSON.stringify(json(t)), 'json'));
def('jsonvalidate', ['validatejson', 'jsonlint'], 'Validate JSON and point at the error', 'jsonvalidate <json>', (t) => { try {
    const v = JSON.parse(t);
    return ok(`**Valid JSON** (${Array.isArray(v) ? `array of ${v.length}` : v === null ? 'null' : typeof v === 'object' ? `object with ${Object.keys(v).length} keys` : typeof v}, ${t.length.toLocaleString('en-GB')} characters)`);
}
catch (e) {
    const pos = /position (\d+)/.exec(e.message)?.[1];
    const before = pos ? t.slice(0, +pos) : '';
    return bad(`**Not valid JSON:** ${e.message}${pos ? `\nLine ${before.split('\n').length}, column ${before.length - before.lastIndexOf('\n')}` : ''}`);
} });
def('csv2json', [], 'CSV to JSON', 'csv2json <csv>   (use | between rows on one line)', (t) => { const rows = parseCsv(t); if (rows.length < 2)
    throw new UsageError('Needs a header row and at least one data row.'); const [head, ...body] = rows; return fence(JSON.stringify(body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? '']))), null, 2), 'json'); });
def('json2csv', [], 'JSON to CSV', 'json2csv <json array of objects>', (t) => { const v = json(t); if (!Array.isArray(v) || !v.length || v.some((o) => typeof o !== 'object' || !o))
    throw new UsageError('Give a JSON array of objects.'); const keys = [...new Set(v.flatMap((o) => Object.keys(o)))]; const q = (x) => { const s = x === undefined || x === null ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; return fence([keys.join(','), ...v.map((o) => keys.map((k) => q(o[k])).join(','))].join('\n'), 'csv'); });
def('base32', ['b32'], 'Base32 encode/decode', 'base32 [decode] <text>', (_t, a) => { const [d, s] = decodeFlag(a); return d ? base32Decode(s).toString('utf8') : base32Encode(Buffer.from(s)); });
def('base58', ['b58'], 'Base58 encode/decode', 'base58 [decode] <text>', (_t, a) => { const [d, s] = decodeFlag(a); return d ? base58Decode(s).toString('utf8') : base58Encode(Buffer.from(s)); });
def('htmlescape', ['escapehtml'], 'Escape HTML entities', 'htmlescape <text>', (t) => t.replace(/[&<>"']/g, (c) => ENT[c]));
def('htmlunescape', ['unescapehtml'], 'Unescape HTML entities', 'htmlunescape <text>', (t) => t.replace(/&(amp|lt|gt|quot|apos|#39|#x27|nbsp);|&#(\d+);|&#x([0-9a-f]+);/gi, (m, n, d, h) => (n ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'", nbsp: ' ' }[n.toLowerCase()] : String.fromCodePoint(d ? +d : Number.parseInt(h, 16)))));
def('sha512', [], 'SHA-512 hash', 'sha512 <text>', (t) => `\`${createHash('sha512').update(t).digest('hex')}\``);
def('sha3', ['sha3-256'], 'SHA3-256 hash', 'sha3 <text>', (t) => `\`${createHash('sha3-256').update(t).digest('hex')}\``);
def('crc32', ['crc'], 'CRC32 checksum', 'crc32 <text>', (t) => { const c = crc32(Buffer.from(t)); return `\`${c.toString(16).padStart(8, '0')}\` (${c})`; });
def('hmac', [], 'HMAC with a key', 'hmac <key> <message>   (SHA-256)', (_t, a) => { if (a.length < 2)
    throw new UsageError('Usage: dev hmac <key> <message>'); return `\`${createHmac('sha256', a[0]).update(a.slice(1).join(' ')).digest('hex')}\`\n-# HMAC-SHA256 with the first word as the key.`; });
def('jwt', ['jwtdecode'], 'Decode a JWT (never verifies)', 'jwt <token>', (t) => { const p = t.replace(/^bearer\s+/i, '').split('.'); if (p.length < 2)
    throw new UsageError('A JWT looks like xxxxx.yyyyy.zzzzz'); const dec = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8')); let h, b; try {
    h = dec(p[0]);
    b = dec(p[1]);
}
catch {
    throw new UsageError('That doesn’t decode as a JWT.');
} const when = (k) => (typeof b[k] === 'number' ? `\n${k}: <t:${b[k]}:F> (<t:${b[k]}:R>)` : ''); return `${fence(JSON.stringify(h, null, 2), 'json')}\n${fence(JSON.stringify(b, null, 2), 'json')}${when('iat')}${when('nbf')}${when('exp')}\n${bad('**Not verified.** Anyone can write a token that decodes. Only check the signature with the secret or public key.')}`; });
const CROCK = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
def('ulid', [], 'Generate a ULID', 'ulid [count]', (_t, a) => Array.from({ length: Math.min(Math.max(Number(a[0]) || 1, 1), 10) }, () => { let t = BigInt(Date.now()); let ts = ''; for (let i = 0; i < 10; i += 1) {
    ts = CROCK[Number(t % 32n)] + ts;
    t /= 32n;
} return `\`${ts + Array.from({ length: 16 }, () => CROCK[randomInt(32)]).join('')}\``; }).join('\n'), { text: false });
const NANO = 'useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict';
def('nanoid', [], 'Generate a NanoID', 'nanoid [length] [count]', (_t, a) => { const n = Math.min(Math.max(Number(a[0]) || 21, 4), 64); return Array.from({ length: Math.min(Math.max(Number(a[1]) || 1, 1), 10) }, () => `\`${Array.from({ length: n }, () => NANO[randomInt(64)]).join('')}\``).join('\n'); }, { text: false });
def('randomhex', ['hex'], 'Random hex string', 'randomhex [bytes]', (_t, a) => `\`${randomBytes(Math.min(Math.max(Number(a[0]) || 16, 1), 64)).toString('hex')}\``, { text: false });
def('cron', ['cronexplain'], 'Explain a cron expression', 'cron <m h dom mon dow>', (t) => cronExplain(t));
def('cronnext', ['cronruns'], 'Next 5 run times for a cron', 'cronnext <m h dom mon dow>', (t) => { const n = cronNext(t); if (!n.length)
    throw new UsageError('That never runs in the next two years.'); return `**${cronExplain(t)}**\n${n.map((d) => `<t:${Math.floor(+d / 1000)}:F> (<t:${Math.floor(+d / 1000)}:R>)`).join('\n')}`; });
def('epoch', ['unixtime', 'unix'], 'Unix time to date and back', 'epoch [unix time | date]', (t) => {
    const v = t || 'now';
    const n = v === 'now' ? Date.now() : /^-?\d+(\.\d+)?$/.test(v) ? (Math.abs(Number(v)) > 1e11 ? Number(v) : Number(v) * 1000) : Date.parse(v);
    if (!Number.isFinite(n) || Math.abs(n) > 8.64e15)
        throw new UsageError('Give a Unix time (seconds or milliseconds) or a date like 2026-12-25 09:00.');
    return `**${Math.floor(n / 1000)}** seconds • **${Math.floor(n)}** ms\n${new Date(n).toISOString()} • <t:${Math.floor(n / 1000)}:F> (<t:${Math.floor(n / 1000)}:R>)`;
}, { text: false });
def('httpstatus', ['http', 'status'], 'Meaning of an HTTP status code', 'httpstatus <code>', (t) => { const c = Number(t); if (!HTTP[c])
    return `I don’t have ${t}. Known codes: ${Object.keys(HTTP).join(', ')}`; return `**${c} ${HTTP[c]}** (${c < 200 ? 'informational' : c < 300 ? 'success' : c < 400 ? 'redirect' : c < 500 ? 'client error' : 'server error'})`; });
def('mime', ['mimetype'], 'MIME type for an extension', 'mime <extension>', (t) => { const e = t.toLowerCase().replace(/^.*\./, ''); return MIME[e] ? `**.${e}** → \`${MIME[e]}\`` : `I don’t know .${e}. Known: ${Object.keys(MIME).join(', ')}`; });
def('chmod', ['perms'], 'chmod calculator', 'chmod <755 | rwxr-xr-x>', (t) => {
    const names = ['---', '--x', '-w-', '-wx', 'r--', 'r-x', 'rw-', 'rwx'];
    if (/^[0-7]{3}$/.test(t))
        return `**${t}** = \`${[...t].map((d) => names[+d]).join('')}\`\nOwner ${names[+t[0]]} • Group ${names[+t[1]]} • Others ${names[+t[2]]}`;
    const m = /^[-d]?([r-][w-][x-]){3}$/.exec(t);
    if (!m)
        throw new UsageError('Give 755 or rwxr-xr-x.');
    const s = t.slice(-9);
    return `**${[0, 3, 6].map((i) => names.indexOf(s.slice(i, i + 3))).join('')}** = \`${s}\``;
});
def('semver', [], 'Compare or bump semver', 'semver <a> <b> | semver bump <version> <major|minor|patch>', (_t, a) => {
    const P = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([\w.]+))?/.exec(v ?? ''); if (!m)
        throw new UsageError(`“${v ?? ''}” isn’t a version like 1.2.3.`); return [+m[1], +m[2], +m[3], m[4]]; };
    if (a[0]?.toLowerCase() === 'bump') {
        const [x, y, z] = P(a[1]);
        const k = (a[2] ?? '').toLowerCase();
        if (!['major', 'minor', 'patch'].includes(k))
            throw new UsageError('Bump major, minor or patch.');
        return `**${k === 'major' ? `${x + 1}.0.0` : k === 'minor' ? `${x}.${y + 1}.0` : `${x}.${y}.${z + 1}`}**`;
    }
    const A = P(a[0]);
    const B = P(a[1]);
    for (let i = 0; i < 3; i += 1)
        if (A[i] !== B[i])
            return `**${a[0]}** is ${A[i] > B[i] ? 'newer' : 'older'} than **${a[1]}** (${['major', 'minor', 'patch'][i]} differs)`;
    if (A[3] !== B[3])
        return `Same version; **${A[3] ? a[0] : a[1]}** is a pre-release, so it is older.`;
    return `**${a[0]}** and **${a[1]}** are the same version.`;
}, { text: false });
def('slug', ['slugs', 'id'], 'Generate slugs and ids', 'slug <text>', (t) => { const s = t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); return `\`${s}\`\n\`${s}-${randomBytes(3).toString('hex')}\`\n\`${s.replace(/-/g, '_')}\``; });
def('escapemd', ['escapemarkdown'], 'Escape Discord markdown', 'escapemd <text>', (t) => t.replace(/([\\*_~`|>#\-[\]()])/g, '\\$1'));
def('asciitable', ['ascii'], 'ASCII lookup', 'asciitable <character or code>', (t) => { const c = /^\d+$/.test(t) ? Number(t) : [...t][0].codePointAt(0); if (c > 0x10ffff)
    throw new UsageError('Too big.'); const ch = c < 32 ? ASCII_CTRL[c] : c === 127 ? 'DEL' : String.fromCodePoint(c); return `**${ch}**: decimal ${c} • hex 0x${c.toString(16).toUpperCase()} • octal ${c.toString(8)} • binary ${c.toString(2).padStart(8, '0')}${c < 128 ? '' : '\n-# Beyond ASCII (Unicode).'}`; });
def('httpheaders', ['headers'], 'Common headers explained', 'httpheaders [name]', (t) => { const k = t.toLowerCase(); return HEADERS[k] ? `**${k}**: ${HEADERS[k]}` : `Headers I know: ${Object.keys(HEADERS).join(', ')}`; }, { text: false });
def('snowflake', ['sf'], 'Decode a Discord snowflake into a date', 'snowflake <id>', (t) => { const id = toBig(t, 'a snowflake id'); if (id < 4194304n)
    throw new UsageError('That is too small to be a snowflake.'); const ms = Number((id >> 22n) + EPOCH); return `<t:${Math.floor(ms / 1000)}:F> (<t:${Math.floor(ms / 1000)}:R>)\n${new Date(ms).toISOString()}\nWorker ${(id & 0x3e0000n) >> 17n} • process ${(id & 0x1f000n) >> 12n} • increment ${id & 0xfffn}`; });
def('snowflakegen', ['makesnowflake'], 'Generate a snowflake for a timestamp', 'snowflakegen [date | unix time]', (t) => { const v = t || 'now'; const ms = v === 'now' ? Date.now() : /^\d+$/.test(v) ? (Number(v) > 1e11 ? Number(v) : Number(v) * 1000) : Date.parse(v); if (!Number.isFinite(ms) || ms < Number(EPOCH))
    throw new UsageError('Give a date after 2015-01-01, or a Unix time.'); return `\`${(BigInt(Math.floor(ms)) - EPOCH) << 22n}\`\n-# The lowest snowflake at that moment: good for “messages after this time” filters.`; }, { text: false });
def('permissions', ['perms2', 'decodeperms'], 'Decode a permission integer into names', 'permissions <integer>', (t) => { const n = toBig(t, 'a permission integer'); const names = PERM_NAMES.filter(([, v]) => (n & v) === v).map(([k]) => k); return names.length ? `**${names.length} permissions** (${n})\n${names.join(', ')}${n & 8n ? '\n-# Administrator is on, which overrides every other permission.' : ''}` : 'No permissions set.'; });
def('permcalc', ['makeperms'], 'Build a permission integer from names', 'permcalc <ViewChannel "send messages" …>', (_t, a) => { const tokens = a.flatMap((x) => x.split(/[,+]/)).filter(Boolean); let n = 0n; const unknown = []; for (let i = 0; i < tokens.length;) {
    let hit = null;
    for (let len = Math.min(4, tokens.length - i); len >= 1 && !hit; len -= 1) {
        const f = PERM_NAMES.find(([k]) => normName(k) === normName(tokens.slice(i, i + len).join('')));
        if (f)
            hit = [f, len];
    }
    if (hit) {
        n |= hit[0][1];
        i += hit[1];
    }
    else {
        unknown.push(tokens[i]);
        i += 1;
    }
} if (!tokens.length || unknown.length)
    throw new UsageError(`${unknown.length ? `I don’t know: ${unknown.join(', ')}. ` : ''}Use Discord’s names, like ManageMessages or kick members.`); return `**${n}**\n${PERM_NAMES.filter(([, v]) => (n & v) === v).map(([k]) => k).join(', ')}`; }, { text: false });
def('intents', ['gatewayintents'], 'Decode a gateway intents number', 'intents <integer>', (t) => { const n = Number(t); if (!Number.isInteger(n) || n < 0)
    throw new UsageError('Give an intents number.'); const names = INTENT_NAMES.filter(([, v]) => (n & v) === v).map(([k]) => k); const priv = ['GuildMembers', 'GuildPresences', 'MessageContent'].filter((p) => names.includes(p)); return `${names.length ? names.join(', ') : 'No intents'}${priv.length ? `\n-# Privileged (must be enabled in the Developer Portal): ${priv.join(', ')}` : ''}`; });
def('oauthurl', ['invite', 'inviteurl'], 'Build a bot invite URL', 'oauthurl <client id> [permissions]', (_t, a) => { if (!/^\d{15,22}$/.test(a[0] ?? ''))
    throw new UsageError('Give the application (client) id, then an optional permission integer.'); const p = /^\d+$/.test(a[1] ?? '') ? a[1] : '0'; return `<https://discord.com/oauth2/authorize?client_id=${a[0]}&permissions=${p}&scope=bot%20applications.commands>`; }, { text: false });
def('colorint', ['hex2int'], 'Hex to Discord integer colour', 'colorint <hex>', (t) => { const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(t); if (!m)
    throw new UsageError('Give a hex colour like #b5bac1.'); const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]; return `#${h.toLowerCase()} = **${Number.parseInt(h, 16)}**`; });
def('embedjson', ['validateembed'], 'Validate embed JSON against Discord limits', 'embedjson <json>', (t) => { let v = json(t); v = v.embeds?.[0] ?? v; const errs = []; const L = (s, n, name) => { if (typeof s === 'string' && s.length > n)
    errs.push(`${name} is ${s.length} characters (max ${n})`); }; L(v.title, 256, 'title'); L(v.description, 4096, 'description'); L(v.footer?.text, 2048, 'footer text'); L(v.author?.name, 256, 'author name'); if (v.fields?.length > 25)
    errs.push(`${v.fields.length} fields (max 25)`); (v.fields ?? []).forEach((f, i) => { L(f.name, 256, `field ${i + 1} name`); L(f.value, 1024, `field ${i + 1} value`); if (!f.name || !f.value)
    errs.push(`field ${i + 1} needs a name and a value`); }); const total = [v.title, v.description, v.footer?.text, v.author?.name, ...(v.fields ?? []).flatMap((f) => [f.name, f.value])].filter((x) => typeof x === 'string').join('').length; if (total > 6000)
    errs.push(`${total} characters in total (max 6000)`); if (v.color !== undefined && !(Number.isInteger(v.color) && v.color >= 0 && v.color <= 0xffffff))
    errs.push('color must be an integer from 0 to 16777215'); return errs.length ? `${bad(`**${errs.length} problem${errs.length === 1 ? '' : 's'}**`)}\n${errs.map((e) => `• ${e}`).join('\n')}` : ok(`**Within Discord’s limits** (${total} of 6000 characters)`); });
def('urlparse', ['url'], 'Break a URL into parts', 'urlparse <url>', (t) => { let u; try {
    u = new URL(t);
}
catch {
    throw new UsageError('That isn’t a full URL. Include https://');
} return [`**Protocol** ${u.protocol}`, `**Host** ${u.hostname}${u.port ? `  **Port** ${u.port}` : ''}`, `**Path** ${u.pathname}`, u.search ? `**Query** ${[...u.searchParams].map(([k, v]) => `${k}=${v}`).join(' • ')}` : null, u.hash ? `**Fragment** ${u.hash}` : null, u.username ? '**Credentials** present (not shown)' : null, '-# Only parsed. Nothing is opened or fetched.'].filter(Boolean).join('\n'); });
def('querystring', ['qs'], 'Parse a query string into JSON', 'querystring <a=1&b=2>', (t) => { const o = {}; for (const [k, v] of new URLSearchParams(t.replace(/^.*\?/, '')))
    o[k] = k in o ? [].concat(o[k], v) : v; return fence(JSON.stringify(o, null, 2), 'json'); });
def('ipcalc', ['cidr', 'subnet'], 'CIDR / subnet calculator', 'ipcalc <ip/prefix>', (t) => { const [ip, p] = t.split('/'); const pre = Number(p); if (!Number.isInteger(pre) || pre < 0 || pre > 32)
    throw new UsageError('Give an address and prefix, like 192.168.1.10/24.'); const mask = pre === 0 ? 0 : (0xffffffff << (32 - pre)) >>> 0; const n = ipNum(ip); const net = (n & mask) >>> 0; const bc = (net | (~mask >>> 0)) >>> 0; const hosts = pre >= 31 ? 2 ** (32 - pre) : 2 ** (32 - pre) - 2; return [`**${ipStr(net)}/${pre}**`, `Mask ${ipStr(mask)} • wildcard ${ipStr(~mask >>> 0)}`, `Network ${ipStr(net)} • broadcast ${ipStr(bc)}`, `Usable ${pre >= 31 ? ipStr(net) : ipStr(net + 1)} to ${pre >= 31 ? ipStr(bc) : ipStr(bc - 1)} • **${hosts.toLocaleString('en-GB')}** hosts`].join('\n'); });
def('bytes', ['filesize'], 'Bytes to human sizes and back', 'bytes <1536 | 1.5gb>', (t) => { const m = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|tb|pb|kib|mib|gib|tib|pib)?$/i.exec(t.replace(/,/g, '')); if (!m)
    throw new UsageError('Give a size like 1536, 1.5 GB or 700 MiB.'); const u = (m[2] ?? 'b').toLowerCase(); const i = ['b', 'kb', 'mb', 'gb', 'tb', 'pb'].indexOf(u.replace('i', '')); const n = Math.round(Number(m[1]) * (u.includes('i') ? 1024 : 1000) ** i); return `**${n.toLocaleString('en-GB')} bytes**\nSI: ${human(n, 1000, ['B', 'kB', 'MB', 'GB', 'TB', 'PB'])} • IEC: ${human(n, 1024, ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'])}`; });
def('bitwise', ['bits'], 'AND/OR/XOR/shift two numbers', 'bitwise <a> <and|or|xor|shl|shr> <b>', (_t, a) => { const x = toBig(a[0], 'the first number'); const op = (a[1] ?? '').toLowerCase(); const y = toBig(a[2], 'the second number'); const r = { and: x & y, or: x | y, xor: x ^ y, shl: x << y, shr: x >> y }[op]; if (r === undefined)
    throw new UsageError('Operators: and, or, xor, shl, shr.'); if (op.startsWith('sh') && (y < 0n || y > 64n))
    throw new UsageError('Shift by 0 to 64.'); return `**${x} ${op.toUpperCase()} ${y} = ${r}**\n\`${x.toString(2)}\` ${op} \`${y.toString(2)}\` → \`${r.toString(2)}\` (0x${r.toString(16)})`; }, { text: false });
def('timestamp', ['ts'], 'Make a Discord <t:> timestamp', 'timestamp [date | unix time] [style]', (_t, a) => { const style = /^[tTdDfFR]$/.test(a[a.length - 1] ?? '') ? a.pop() : null; const v = a.join(' ') || 'now'; const ms = v === 'now' ? Date.now() : /^-?\d+$/.test(v) ? (Math.abs(Number(v)) > 1e11 ? Number(v) : Number(v) * 1000) : Date.parse(v.length <= 10 || /T|:/.test(v) ? `${v}${/Z|[+-]\d\d:?\d\d$/.test(v) || v.length <= 10 ? '' : 'Z'}` : v); if (!Number.isFinite(ms))
    throw new UsageError('Give a date (2026-12-25 09:00) or a Unix time.'); const u = Math.floor(ms / 1000); return (style ? [style] : ['t', 'T', 'd', 'D', 'f', 'F', 'R']).map((s) => `<t:${u}:${s}> \`<t:${u}:${s}>\``).join('\n'); }, { text: false });
def('exitcode', ['exit'], 'What a process exit code means', 'exitcode <code>', (t) => { const c = Number(t); return EXIT[c] ? `**${c}**: ${EXIT[c]}` : c > 128 && c < 160 ? `**${c}**: killed by signal ${c - 128} (128 + ${c - 128})` : `I don’t have ${t}. Known: ${Object.keys(EXIT).join(', ')}`; });
def('errno', [], 'What an errno means', 'errno <number or name>', (t) => { const k = Object.entries(ERRNO).find(([n, [name]]) => n === t || name.toLowerCase() === t.toLowerCase()); return k ? `**${k[1][0]}** (${k[0]}): ${k[1][1]}` : `I don’t have “${t}”. Known: ${Object.values(ERRNO).map(([n]) => n).join(', ')}`; });
def('useragent', ['ua'], 'Parse a User-Agent string', 'useragent <string>', (t) => { const br = /(Edg|OPR|Chrome|Firefox|Safari|MSIE|Trident)\/?([\d.]*)/.exec(t); const nm = { Edg: 'Edge', OPR: 'Opera', Trident: 'Internet Explorer' }; const os = /Windows NT ([\d.]+)|Mac OS X ([\d_.]+)|Android ([\d.]+)|iPhone OS ([\d_]+)|Linux/.exec(t); const kind = /bot|crawl|spider|curl|wget/i.test(t) ? 'Bot or tool' : /Mobile|Android|iPhone/.test(t) ? 'Mobile' : 'Desktop'; return `**Browser** ${br ? `${nm[br[1]] ?? (br[1] === 'Safari' && /Version\//.test(t) ? 'Safari' : br[1])} ${br[2]}` : 'unknown'}\n**System** ${os ? os[0].replace(/_/g, '.') : 'unknown'}\n**Type** ${kind}`; });
def('minifycss', ['cssmin'], 'Minify CSS', 'minifycss <css>', (t) => fence(t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{}:;,>])\s*/g, '$1').replace(/;}/g, '}').trim(), 'css'));
def('gitignore', ['ignore'], 'Template .gitignore for a language', `gitignore <${Object.keys(GITIGNORE).join('|')}>`, (t) => GITIGNORE[t.toLowerCase()] ? fence(GITIGNORE[t.toLowerCase()]) : `Templates: ${Object.keys(GITIGNORE).join(', ')}`, { text: false });
def('license', ['licence'], 'Show an open-source licence summary', `license <${Object.keys(LICENSES).join('|')}>`, (t) => { const l = LICENSES[t.toLowerCase().replace(/[^a-z0-9]/g, '')]; return l ? `**${l[0]}**\n${l[1]}\n-# A summary, not legal advice. Read the actual licence text.` : `Licences: ${Object.keys(LICENSES).join(', ')}`; }, { text: false });def('lineendings', ['eol', 'newlines', 'crlf'], 'Detect line endings (LF, CRLF, CR)', 'lineendings <text>', (t) => {
    const crlf = (t.match(/\r\n/g) ?? []).length;
    const lf = (t.match(/(?<!\r)\n/g) ?? []).length;
    const cr = (t.match(/\r(?!\n)/g) ?? []).length;
    const kinds = [crlf && 'CRLF', lf && 'LF', cr && 'CR'].filter(Boolean);
    if (!kinds.length)
        return `${emoji('search_blue')} **No line breaks.** It is a single line of ${t.length.toLocaleString('en-GB')} characters.`;
    const verdict = kinds.length === 1 ? `**${kinds[0]}** throughout` : `**Mixed:** ${kinds.join(' and ')}`;
    return `${kinds.length === 1 ? emoji('check2_green') : emoji('warn2_amber')} ${verdict}\nCRLF (Windows) ${crlf} • LF (Linux, macOS) ${lf} • CR (old Mac) ${cr}\nEnds with a line break: ${/\n$/.test(t) ? 'yes' : 'no'}\n-# Discord may normalise line breaks in pasted text, so check the file itself if it matters.`;
});


/* ------------------------------------------- 2026-11-08h: 5 more dev tools */
const fit = (s, lang = '', tick = '```') => `${tick}${lang}\n${String(s).length > 1450 ? `${String(s).slice(0, 1449)}…` : s}\n${tick}`;
const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unHtml = (s) => String(s).replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, c) => (+c > 0 && +c < 0x110000 ? String.fromCodePoint(+c) : '')).replace(/&#x([0-9a-f]+);/gi, (_, c) => (parseInt(c, 16) > 0 && parseInt(c, 16) < 0x110000 ? String.fromCodePoint(parseInt(c, 16)) : '')).replace(/&amp;/g, '&');
function mdInline(s) {
    const codes = [];
    let t = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
    t = escHtml(t);
    t = t.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, '<img src="$2" alt="$1">');
    t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2">$1</a>');
    t = t.replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<strong>${a ?? b}</strong>`);
    t = t.replace(/\*(?!\s)(.+?)\*|(?<![\w])_(?!\s)(.+?)_(?![\w])/g, (_, a, b) => `<em>${a ?? b}</em>`);
    t = t.replace(/~~(.+?)~~/g, '<del>$1</del>');
    return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${escHtml(codes[+i])}</code>`);
}
function mdToHtml(src) {
    const lines = src.replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        let m;
        if (/^\s*$/.test(line)) {
            i += 1;
        }
        else if ((m = /^```\s*([\w+-]*)\s*$/.exec(line))) {
            const body = [];
            i += 1;
            while (i < lines.length && !/^```\s*$/.test(lines[i])) {
                body.push(lines[i]);
                i += 1;
            }
            i += 1;
            out.push(`<pre><code${m[1] ? ` class="language-${escHtml(m[1])}"` : ''}>${escHtml(body.join('\n'))}</code></pre>`);
        }
        else if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) {
            out.push(`<h${m[1].length}>${mdInline(m[2])}</h${m[1].length}>`);
            i += 1;
        }
        else if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
            out.push('<hr>');
            i += 1;
        }
        else if (/^>\s?/.test(line)) {
            const body = [];
            while (i < lines.length && /^>\s?/.test(lines[i])) {
                body.push(lines[i].replace(/^>\s?/, ''));
                i += 1;
            }
            out.push(`<blockquote>\n${mdToHtml(body.join('\n'))}\n</blockquote>`);
        }
        else if (/^\s*([-*+])\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
            const ordered = /^\s*\d+[.)]\s+/.test(line);
            const re = ordered ? /^\s*\d+[.)]\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;
            const items = [];
            while (i < lines.length && re.test(lines[i])) {
                items.push(re.exec(lines[i])[1]);
                i += 1;
            }
            out.push(`<${ordered ? 'ol' : 'ul'}>\n${items.map((x) => `  <li>${mdInline(x)}</li>`).join('\n')}\n</${ordered ? 'ol' : 'ul'}>`);
        }
        else {
            const body = [];
            while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(#{1,6}\s|```|>\s?|\s*[-*+]\s+|\s*\d+[.)]\s+)/.test(lines[i])) {
                body.push(lines[i].trim());
                i += 1;
            }
            if (!body.length) {
                body.push(line.trim());
                i += 1;
            }
            out.push(`<p>${body.map(mdInline).join('\n')}</p>`);
        }
    }
    return out.join('\n');
}
def('md2html', ['markdown2html', 'mdhtml'], 'Markdown to HTML', 'md2html <markdown>   (use | between lines on one line)', (t) => fit(mdToHtml(/\n/.test(t) ? t : t.split(' | ').join('\n')), 'html') + '\n-# Covers headings, bold, italic, code, links, images, lists, quotes and rules. Raw HTML in the input is escaped.');
def('html2md', ['html2markdown', 'htmlmd'], 'HTML to Markdown', 'html2md <html>', (t) => {
    let s = t.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
    s = s.replace(/<pre[^>]*>\s*(?:<code[^>]*>)?([\s\S]*?)(?:<\/code>)?\s*<\/pre>/gi, (_, c) => `\n\n\`\`\`\n${unHtml(c.replace(/<[^>]+>/g, ''))}\n\`\`\`\n\n`);
    s = s.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (_, body) => { let n = 0; return `\n${body.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (__, x) => { n += 1; return `\n${n}. ${x.trim()}`; })}\n`; });
    s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, l, x) => `\n\n${'#'.repeat(+l)} ${x.trim()}\n\n`);
    s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**').replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*').replace(/<(del|s|strike)\b[^>]*>([\s\S]*?)<\/\1>/gi, '~~$2~~').replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');
    s = s.replace(/<a\b[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, h, x) => (/^\s*javascript:/i.test(h) ? x : `[${x.trim()}](${h})`));
    s = s.replace(/<img\b[^>]*?src=["']([^"']*)["'][^>]*?>/gi, (m, src) => `![${/alt=["']([^"']*)["']/i.exec(m)?.[1] ?? ''}](${src})`);
    s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, x) => `\n- ${x.trim()}`).replace(/<\/?(ul|ol)[^>]*>/gi, '\n');
    s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, x) => `\n\n${x.replace(/<[^>]+>/g, '').trim().split('\n').map((l) => `> ${l.trim()}`).join('\n')}\n\n`);
    s = s.replace(/<hr\s*\/?>/gi, '\n\n---\n\n').replace(/<br\s*\/?>/gi, '  \n').replace(/<\/p>|<\/div>|<\/tr>/gi, '\n\n').replace(/<[^>]+>/g, '');
    const md = unHtml(s).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!md)
        throw new UsageError('I couldn’t find any text in that HTML.');
    return fit(md, 'md', md.includes('```') ? '````' : '```');
});
const yamlPlain = (s) => s !== '' && !/^[\s]|[\s]$/.test(s) && !/^[-?:,[\]{}#&*!|>'"%@`]/.test(s) && !/: |:$| #|[\n\r\t]/.test(s) && !/^(true|false|null|yes|no|on|off|y|n|~)$/i.test(s) && !/^[-+]?(\d[\d_]*\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s) && !/^0[xob]/i.test(s);
const yamlStr = (s) => (yamlPlain(s) ? s : JSON.stringify(s));
const yamlLeaf = (v) => (v === null ? 'null' : typeof v === 'string' ? yamlStr(v) : Array.isArray(v) ? '[]' : typeof v === 'object' ? '{}' : String(v));
const yamlIsLeaf = (v) => v === null || typeof v !== 'object' || (Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0);
function yamlLines(v, ind) {
    const pad = ' '.repeat(ind);
    if (Array.isArray(v))
        return v.flatMap((x) => {
            if (yamlIsLeaf(x))
                return [`${pad}- ${yamlLeaf(x)}`];
            const sub = yamlLines(x, ind + 2);
            if (Array.isArray(x))
                return [`${pad}-`, ...sub];
            sub[0] = `${pad}- ${sub[0].slice(ind + 2)}`;
            return sub;
        });
    return Object.entries(v).flatMap(([k, x]) => (yamlIsLeaf(x) ? [`${pad}${yamlStr(k)}: ${yamlLeaf(x)}`] : [`${pad}${yamlStr(k)}:`, ...yamlLines(x, ind + 2)]));
}
def('json2yaml', ['jsontoyaml', 'j2y'], 'JSON to YAML', 'json2yaml <json>', (t) => { const v = json(t); return fit(yamlIsLeaf(v) ? yamlLeaf(v) : yamlLines(v, 0).join('\n'), 'yaml'); });
def('beautifycss', ['prettycss', 'formatcss', 'cssbeautify'], 'Beautify minified CSS', 'beautifycss <css>', (t) => {
    const out = [];
    let depth = 0;
    let buf = '';
    let paren = 0;
    let quote = '';
    const ind = () => '  '.repeat(Math.max(0, depth));
    const flush = (end) => { const b = buf.trim().replace(/\s+/g, ' '); buf = ''; if (b)
        out.push(`${ind()}${end === ';' ? b.replace(/^([^:]+?)\s*:\s*/, '$1: ') : b}${end}`); };
    for (let i = 0; i < t.length; i += 1) {
        const c = t[i];
        if (quote) {
            buf += c;
            if (c === '\\') {
                buf += t[i + 1] ?? '';
                i += 1;
            }
            else if (c === quote)
                quote = '';
        }
        else if (c === '"' || c === "'") {
            quote = c;
            buf += c;
        }
        else if (c === '/' && t[i + 1] === '*') {
            const end = t.indexOf('*/', i + 2);
            const stop = end === -1 ? t.length : end + 2;
            if (buf.trim())
                flush(';');
            out.push(`${ind()}${t.slice(i, stop).trim()}`);
            i = stop - 1;
        }
        else if (c === '(') {
            paren += 1;
            buf += c;
        }
        else if (c === ')') {
            paren = Math.max(0, paren - 1);
            buf += c;
        }
        else if (c === '{' && !paren) {
            const sel = buf.trim().replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ');
            buf = '';
            out.push(`${ind()}${sel} {`);
            depth += 1;
        }
        else if (c === ';' && !paren)
            flush(';');
        else if (c === '}' && !paren) {
            if (buf.trim())
                flush(';');
            depth = Math.max(0, depth - 1);
            out.push(`${ind()}}`);
            if (depth === 0)
                out.push('');
        }
        else
            buf += c;
    }
    if (buf.trim())
        flush(';');
    return fit(out.join('\n').trim(), 'css');
});
const SQL_CLAUSES = /\b(SELECT|FROM|WHERE|GROUP BY|ORDER BY|HAVING|LIMIT|OFFSET|UNION ALL|UNION|INSERT INTO|VALUES|UPDATE|SET|DELETE FROM|(?:(?:LEFT|RIGHT|FULL|INNER|CROSS)\s+)?(?:OUTER\s+)?JOIN)\b/gi;
const SQL_WORDS = /\b(AS|AND|OR|NOT|IN|IS|NULL|LIKE|BETWEEN|DISTINCT|ASC|DESC|CASE|WHEN|THEN|ELSE|END|EXISTS|ON|ALL|ANY|BY|INTO|TRUE|FALSE)\b/gi;
function splitTop(s) {
    const parts = [];
    let depth = 0;
    let cur = '';
    for (const c of s) {
        if (c === '(')
            depth += 1;
        if (c === ')')
            depth -= 1;
        if (c === ',' && depth === 0) {
            parts.push(cur.trim());
            cur = '';
        }
        else
            cur += c;
    }
    parts.push(cur.trim());
    return parts;
}
def('sql', ['formatsql', 'prettysql', 'sqlformat'], 'Format a SQL query', 'sql <query>', (t) => {
    const keep = [];
    let s = t.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`/g, (m) => { keep.push(m.startsWith('--') ? `${m}\n` : m); return `\u0000${keep.length - 1}\u0000`; });
    s = s.replace(/\s+/g, ' ').trim().replace(SQL_WORDS, (w) => w.toUpperCase()).replace(SQL_CLAUSES, (w) => `\n${w.toUpperCase().replace(/\s+/g, ' ')}`).replace(/ (AND|OR) /g, '\n  $1 ');
    const lines = s.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const m = /^SELECT (.*)$/.exec(l); if (m && splitTop(m[1]).length > 1)
        return `SELECT\n${splitTop(m[1]).map((x) => `  ${x}`).join(',\n')}`; return l.startsWith('AND ') || l.startsWith('OR ') ? `  ${l}` : l; });
    return fit(lines.join('\n').replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i]).trimEnd(), 'sql') + '\n-# A simple formatter. It reads the layout only and never runs the query.';
});

/* ------------------------------------------- 2026-11-09: regexexplain, xml2json, yaml2json */
const ESC = { d: 'a digit (0-9)', D: 'anything that is not a digit', w: 'a letter, digit or underscore', W: 'anything that is not a letter, digit or underscore', s: 'whitespace', S: 'anything that is not whitespace', b: 'a word boundary', B: 'a position that is not a word boundary', n: 'a new line', r: 'a carriage return', t: 'a tab', f: 'a form feed', v: 'a vertical tab', 0: 'a null character' };
const FLAGS = { g: 'global (find every match)', i: 'ignore case', m: 'multiline (^ and $ match at each line)', s: 'dot also matches new lines', u: 'unicode mode', y: 'sticky (match only at the last index)', d: 'report match indices' };
function quant(p, i) {
    const c = p[i]; let len = 0; let text = '';
    if (c === '*') { len = 1; text = 'zero or more times'; }
    else if (c === '+') { len = 1; text = 'one or more times'; }
    else if (c === '?') { len = 1; text = 'optionally (zero or one time)'; }
    else if (c === '{') { const m = /^\{(\d+)(,(\d*))?\}/.exec(p.slice(i)); if (!m) return null; len = m[0].length; text = m[2] === undefined ? `exactly ${m[1]} times` : m[3] === '' ? `${m[1]} or more times` : `${m[1]} to ${m[3]} times`; }
    else return null;
    if (p[i + len] === '?') { len += 1; text += ', as few as possible (lazy)'; }
    return { len, text };
}
function explainRegex(p) {
    const out = []; let i = 0; let depth = 0;
    const ind = () => '  '.repeat(depth);
    while (i < p.length) {
        const c = p[i]; let desc = null; let len = 1;
        if (c === '\\') {
            const n = p[i + 1]; len = 2;
            if (n === undefined) throw new UsageError('That pattern ends with a lone backslash.');
            if (n === 'p' || n === 'P') { const m = /^\\[pP]\{[^}]*\}/.exec(p.slice(i)); if (m) { len = m[0].length; desc = `${n === 'P' ? 'not ' : ''}a Unicode property: ${m[0].slice(3, -1)}`; } }
            else if (n === 'u') { const m = /^\\u(\{[0-9a-f]+\}|[0-9a-f]{4})/i.exec(p.slice(i)); if (m) { len = m[0].length; desc = `the character with code ${m[1].replace(/[{}]/g, '')}`; } }
            else if (n === 'x') { const m = /^\\x[0-9a-f]{2}/i.exec(p.slice(i)); if (m) { len = 4; desc = `the character with hex code ${m[0].slice(2)}`; } }
            else if (n === 'k') { const m = /^\\k<([^>]+)>/.exec(p.slice(i)); if (m) { len = m[0].length; desc = `whatever the group named “${m[1]}” matched`; } }
            else if (/[1-9]/.test(n)) { const m = /^\\(\d+)/.exec(p.slice(i)); len = m[0].length; desc = `whatever group ${m[1]} matched`; }
            else if (n in ESC) desc = ESC[n];
            if (!desc) desc = `a literal “${n}”`;
        }
        else if (c === '[') {
            let j = i + 1; if (p[j] === '^') j += 1; if (p[j] === ']') j += 1;
            while (j < p.length && p[j] !== ']') j += p[j] === '\\' ? 2 : 1;
            if (j >= p.length) throw new UsageError('There is a [ with no closing ].');
            const body = p.slice(i + 1, j); const neg = body.startsWith('^'); const inner = neg ? body.slice(1) : body;
            const parts = []; for (let k = 0; k < inner.length; k += 1) {
                if (inner[k] === '\\') { const n = inner[k + 1]; parts.push(n in ESC ? ESC[n] : `“${n}”`); k += 1; }
                else if (inner[k + 1] === '-' && k + 2 < inner.length) { parts.push(`${inner[k]} to ${inner[k + 2]}`); k += 2; }
                else parts.push(`“${inner[k]}”`);
            }
            len = j - i + 1; desc = `any ${neg ? 'character except ' : 'one of: '}${parts.join(', ')}`;
        }
        else if (c === '(') {
            const rest = p.slice(i + 1); let m;
            if (rest.startsWith('?:')) { len = 3; desc = 'start a group that does not capture'; }
            else if (rest.startsWith('?=')) { len = 3; desc = 'start a lookahead: what follows must match'; }
            else if (rest.startsWith('?!')) { len = 3; desc = 'start a negative lookahead: what follows must not match'; }
            else if (rest.startsWith('?<=')) { len = 4; desc = 'start a lookbehind: what comes before must match'; }
            else if (rest.startsWith('?<!')) { len = 4; desc = 'start a negative lookbehind: what comes before must not match'; }
            else if ((m = /^\?<([A-Za-z_]\w*)>/.exec(rest))) { len = m[0].length + 1; desc = `start a capturing group named “${m[1]}”`; }
            else desc = 'start a capturing group';
            out.push(`${ind()}${p.slice(i, i + len)}  ${desc}`); depth += 1; i += len; continue;
        }
        else if (c === ')') { depth = Math.max(0, depth - 1); out.push(`${ind()})  end of the group`); i += 1; const q = quant(p, i); if (q) { out.push(`${ind()}${p.slice(i, i + q.len)}  the group repeats ${q.text}`); i += q.len; } continue; }
        else if (c === '|') desc = 'or (match either side)';
        else if (c === '^') desc = 'start of the text (or of a line with the m flag)';
        else if (c === '$') desc = 'end of the text (or of a line with the m flag)';
        else if (c === '.') desc = 'any character (but a new line)';
        else desc = `the character “${c}”`;
        const raw = p.slice(i, i + len); i += len;
        const q = quant(p, i);
        if (q && !['|', '^', '$'].includes(c)) { out.push(`${ind()}${raw}${p.slice(i, i + q.len)}  ${desc}, ${q.text}`); i += q.len; }
        else out.push(`${ind()}${raw}  ${desc}`);
    }
    if (depth > 0) throw new UsageError('There is a ( with no closing ).');
    return out;
}
def('regexexplain', ['explainregex', 'regexplain', 'rexplain'], 'Explain a regular expression in plain words', 'regexexplain /pattern/flags', (t) => {
    const m = /^\/((?:\\.|[^/\\\n])+)\/([a-z]*)$/.exec(t.trim()); const pattern = m ? m[1] : t.trim(); const flags = m ? m[2] : '';
    if (pattern.length > 300) throw new UsageError('Keep the pattern under 300 characters.');
    try { new RegExp(pattern, flags); } catch (e) { throw new UsageError(`That isn’t a valid pattern: ${String(e.message).replace(/^Invalid regular expression: /, '').slice(0, 150)}`); }
    const lines = explainRegex(pattern); const fl = [...flags].map((f) => `${f}: ${FLAGS[f] ?? 'unknown'}`);
    return `${ok(`**Regex explained**`)}\n${fit(lines.join('\n'))}${fl.length ? `\nFlags: ${fl.join(' • ')}` : ''}`;
}, { plain: true });

function parseXml(src) {
    const s = src.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!DOCTYPE[^>]*>/gi, '').trim();
    if (!s.startsWith('<')) throw new UsageError('That does not look like XML. It should start with a tag.');
    const dec = (x) => x.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
    const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    const root = { name: '#root', children: [], text: '' }; const stack = [root]; let m; let nodes = 0;
    while ((m = re.exec(s))) {
        const top = stack.at(-1);
        if (m[1] !== undefined) top.text += m[1];
        else if (m[6] !== undefined) top.text += dec(m[6]);
        else if (m[2]) { if (stack.length < 2 || top.name !== m[3]) throw new UsageError(`The closing tag </${m[3]}> doesn’t match the one that is open (${top.name === '#root' ? 'none' : `<${top.name}>`}).`); stack.pop(); }
        else {
            nodes += 1; if (nodes > 2000) throw new UsageError('That XML is too big (2,000 elements at most).');
            const attrs = {}; for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[`@${a[1]}`] = dec(a[2] ?? a[3]);
            const node = { name: m[3], attrs, children: [], text: '' }; top.children.push(node); if (!m[5]) stack.push(node);
        }
    }
    if (stack.length !== 1) throw new UsageError(`The tag <${stack.at(-1).name}> is never closed.`);
    if (root.children.length !== 1) throw new UsageError('XML needs exactly one root element.');
    const conv = (n) => {
        const text = n.text.trim(); if (!n.children.length && !Object.keys(n.attrs).length) return text === '' ? null : text;
        const o = { ...n.attrs };
        for (const c of n.children) { const v = conv(c); if (c.name in o) o[c.name] = Array.isArray(o[c.name]) ? [...o[c.name], v] : [o[c.name], v]; else o[c.name] = v; }
        if (text) o['#text'] = text; return o;
    };
    return { [root.children[0].name]: conv(root.children[0]) };
}
def('xml2json', ['xmltojson'], 'Turn XML into JSON', 'xml2json <xml>', (t) => `${ok('XML as JSON')}\n${fit(JSON.stringify(parseXml(t), null, 2), 'json')}\n-# Attributes start with @, text beside child tags is #text, repeated tags become lists.`, { plain: true });

function parseYaml(src) {
    const raw = src.replace(/\t/g, '  ').split(/\r?\n/); const L = [];
    for (const line of raw) {
        const noC = line.replace(/(^|\s)#.*$/, (x, p) => (/["']/.test(line.slice(0, line.indexOf('#'))) && (line.slice(0, line.indexOf('#')).match(/["']/g) ?? []).length % 2 ? x : p));
        if (!noC.trim() || /^---\s*$/.test(noC) || /^\.\.\.\s*$/.test(noC)) continue; L.push({ n: noC.length - noC.trimStart().length, t: noC.trim() });
    }
    if (!L.length) throw new UsageError('That YAML is empty.');
    const scalar = (v) => {
        v = v.trim(); if (v === '' || v === '~' || /^null$/i.test(v)) return null; if (/^(true|yes)$/i.test(v) && !/^yes$/i.test(v)) return true; if (/^false$/i.test(v)) return false;
        if (/^-?(\d+)(\.\d+)?([eE][+-]?\d+)?$/.test(v)) return Number(v); if (/^0x[0-9a-f]+$/i.test(v)) return Number.parseInt(v, 16);
        if (/^"/.test(v)) { try { return JSON.parse(v); } catch { throw new UsageError(`I couldn’t read the string ${v.slice(0, 30)}.`); } }
        if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
        if (/^[[{]/.test(v)) { try { return JSON.parse(v.replace(/'/g, '"').replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":').replace(/:\s*([A-Za-z_][\w-]*)(?=\s*[,}\]])/g, (x, w) => (/^(true|false|null)$/.test(w) ? x : `: "${w}"`)).replace(/\[\s*([A-Za-z_][\w -]*(?:\s*,\s*[A-Za-z_][\w -]*)*)\s*\]/g, (x, inner) => `[${inner.split(',').map((w) => (/^\s*(true|false|null)\s*$/.test(w) ? w : `"${w.trim()}"`)).join(',')}]`)); } catch { throw new UsageError(`I couldn’t read the inline list or map ${v.slice(0, 40)}. Try the indented form.`); } }
        return v;
    };
    let pos = 0;
    function block(indent) {
        if (pos >= L.length) return null; const first = L[pos];
        if (first.t.startsWith('- ') || first.t === '-') {
            const arr = [];
            while (pos < L.length && L[pos].n === indent && (L[pos].t.startsWith('- ') || L[pos].t === '-')) {
                const body = L[pos].t === '-' ? '' : L[pos].t.slice(2).trim();
                if (body === '') { pos += 1; arr.push(pos < L.length && L[pos].n > indent ? block(L[pos].n) : null); }
                else if (/^[^\s"'[{][^:]*:(\s|$)/.test(body)) { L[pos] = { n: indent + 2, t: body }; arr.push(block(indent + 2)); }
                else { pos += 1; arr.push(scalar(body)); }
            }
            return arr;
        }
        const obj = {};
        while (pos < L.length && L[pos].n === indent && !L[pos].t.startsWith('- ')) {
            const m = /^("[^"]*"|'[^']*'|[^:#]+?)\s*:(?:\s+(.*))?$/.exec(L[pos].t);
            if (!m) throw new UsageError(`I couldn’t read this line: ${L[pos].t.slice(0, 50)}`);
            const key = m[1].replace(/^["']|["']$/g, ''); const val = (m[2] ?? '').trim(); pos += 1;
            if (/^[|>][+-]?$/.test(val)) {
                const lines = []; while (pos < L.length && L[pos].n > indent) { lines.push(L[pos].t); pos += 1; }
                obj[key] = val[0] === '|' ? `${lines.join('\n')}\n` : `${lines.join(' ')}\n`;
            }
            else if (val === '') obj[key] = pos < L.length && (L[pos].n > indent || (L[pos].n === indent && L[pos].t.startsWith('- '))) ? block(L[pos].n) : null;
            else obj[key] = scalar(val);
        }
        return obj;
    }
    const v = L.length === 1 && !/^[^\s"'[{][^:]*:(\s|$)/.test(L[0].t) && !L[0].t.startsWith('- ') ? ((pos = L.length), scalar(L[0].t)) : block(L[0].n);
    if (pos < L.length) throw new UsageError(`I got lost near: ${L[pos].t.slice(0, 50)}. Check the indentation.`);
    return v;
}
def('yaml2json', ['yamltojson', 'y2j'], 'Turn YAML into JSON', 'yaml2json <yaml>', (t) => `${ok('YAML as JSON')}\n${fit(JSON.stringify(parseYaml(t), null, 2), 'json')}\n-# Handles maps, lists, quoted and plain values, block text (| and >) and simple inline lists. Anchors, tags and multiple documents aren’t supported.`, { plain: true });


export const dev = defineCommand({
    name: 'dev',
    aliases: ['devtools'],
    module: 'Utility',
    description: 'Developer tools: JSON, hashes, cron, ids and Discord helpers',
    cooldown: { uses: 8, windowMs: 20_000, scope: 'user' },
    subcommands: S,
});
