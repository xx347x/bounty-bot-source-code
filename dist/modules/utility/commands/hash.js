/**
 * Hash: digests, checksums, encodings and decodings, one command each.
 *
 *   ,hash digest sha256 hello        → hex digest
 *   ,hash encode base64 hello        → aGVsbG8=
 *   ,hash decode base64 aGVsbG8=     → hello
 *
 * Only algorithms this host's OpenSSL really supports are registered, so nothing in the list errors.
 */
import { createHash } from 'node:crypto';
import { domainToASCII, domainToUnicode } from 'node:url';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';

/** SHAKE has no fixed length: Node wants it named (DEP0198 on newer Node, which printed at every start). */
const hashOf = (alg) => (alg.startsWith('shake') ? createHash(alg, { outputLength: alg === 'shake128' ? 32 : 64 }) : createHash(alg));
const supported = (alg) => { try { hashOf(alg).update('x').digest(); return true; } catch { return false; } };
const DIGESTS = [
    ['md5', 'MD5 (128-bit, not for security)'], ['sha1', 'SHA-1 (160-bit, legacy)'], ['sha224', 'SHA-224'], ['sha256', 'SHA-256'],
    ['sha384', 'SHA-384'], ['sha512', 'SHA-512'], ['sha512-224', 'SHA-512/224'], ['sha512-256', 'SHA-512/256'],
    ['sha3-224', 'SHA3-224'], ['sha3-256', 'SHA3-256'], ['sha3-384', 'SHA3-384'], ['sha3-512', 'SHA3-512'],
    ['shake128', 'SHAKE128 (256-bit output)'], ['shake256', 'SHAKE256 (512-bit output)'], ['ripemd160', 'RIPEMD-160'],
    ['blake2b512', 'BLAKE2b-512'], ['blake2s256', 'BLAKE2s-256'], ['sm3', 'SM3 (Chinese standard)'],
].filter(([alg]) => supported(alg));

const CHECKSUMS = [
    ['adler32', 'Adler-32 checksum', (b) => { let x = 1, y = 0; for (const c of b) { x = (x + c) % 65521; y = (y + x) % 65521; } return ((y << 16) | x) >>> 0; }],
    ['fnv1a', 'FNV-1a 32-bit hash', (b) => { let h = 0x811c9dc5; for (const c of b) { h ^= c; h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }],
    ['djb2', 'djb2 string hash', (b) => { let h = 5381; for (const c of b) h = (Math.imul(h, 33) + c) >>> 0; return h; }],
    ['crc16', 'CRC-16/ARC', (b) => { let crc = 0; for (const c of b) { crc ^= c; for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xA001 : crc >>> 1; } return crc; }],
    ['murmur3', 'MurmurHash3 32-bit (seed 0)', (b) => {
        let h = 0; const n = b.length - (b.length % 4);
        for (let i = 0; i < n; i += 4) { let k = b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24); k = Math.imul(k, 0xcc9e2d51); k = (k << 15) | (k >>> 17); k = Math.imul(k, 0x1b873593); h ^= k; h = (h << 13) | (h >>> 19); h = (Math.imul(h, 5) + 0xe6546b64) | 0; }
        let k = 0; const r = b.length & 3;
        if (r === 3) k ^= b[n + 2] << 16; if (r >= 2) k ^= b[n + 1] << 8; if (r >= 1) { k ^= b[n]; k = Math.imul(k, 0xcc9e2d51); k = (k << 15) | (k >>> 17); k = Math.imul(k, 0x1b873593); h ^= k; }
        h ^= b.length; h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return h >>> 0;
    }],
];

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b85 = { enc: (buf) => { let out = ''; for (let i = 0; i < buf.length; i += 4) { const chunk = Buffer.concat([buf.subarray(i, i + 4), Buffer.alloc(4)]).subarray(0, 4); let v = chunk.readUInt32BE(0); const pad = Math.max(0, i + 4 - buf.length); if (v === 0 && !pad) { out += 'z'; continue; } const s = []; for (let j = 0; j < 5; j++) { s.unshift(String.fromCharCode(33 + (v % 85))); v = Math.floor(v / 85); } out += s.join('').slice(0, 5 - pad); } return out; },
    dec: (str) => { const t = str.replace(/\s|<~|~>/g, '').replace(/z/g, '!!!!!'); const out = []; for (let i = 0; i < t.length; i += 5) { const g = t.slice(i, i + 5); const pad = 5 - g.length; let v = 0; for (const ch of g.padEnd(5, 'u')) { const d = ch.charCodeAt(0) - 33; if (d < 0 || d > 84) throw new UsageError('That is not valid Ascii85.'); v = v * 85 + d; } const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); out.push(b.subarray(0, 4 - pad)); } return Buffer.concat(out).toString('utf8'); } };
const QP = { enc: (s) => [...Buffer.from(s)].map((c) => (c === 61 || c < 32 || c > 126 ? `=${c.toString(16).toUpperCase().padStart(2, '0')}` : String.fromCharCode(c))).join(''), dec: (s) => Buffer.from(s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8') };
const BACON = Object.fromEntries([...'abcdefghijklmnopqrstuvwxyz'].map((c, i) => [c, i.toString(2).padStart(5, '0').replace(/0/g, 'A').replace(/1/g, 'B')]));

const CODECS = [
    ['base64', 'Base64', (s) => Buffer.from(s).toString('base64'), (s) => Buffer.from(s, 'base64').toString('utf8')],
    ['base64url', 'Base64 (URL safe)', (s) => Buffer.from(s).toString('base64url'), (s) => Buffer.from(s, 'base64url').toString('utf8')],
    ['base32', 'Base32 (RFC 4648)', (s) => { let bits = ''; for (const b of Buffer.from(s)) bits += b.toString(2).padStart(8, '0'); let out = ''; for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out.padEnd(Math.ceil(out.length / 8) * 8, '='); },
        (s) => { const t = s.toUpperCase().replace(/=+$/, '').replace(/\s/g, ''); let bits = ''; for (const c of t) { const v = B32.indexOf(c); if (v < 0) throw new UsageError('That is not valid Base32.'); bits += v.toString(2).padStart(5, '0'); } const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out).toString('utf8'); }],
    ['ascii85', 'Ascii85 / Base85', (s) => `<~${b85.enc(Buffer.from(s))}~>`, b85.dec],
    ['hex', 'Hexadecimal bytes', (s) => Buffer.from(s).toString('hex'), (s) => { const t = s.replace(/[\s:]|0x/gi, ''); if (!/^([0-9a-f]{2})+$/i.test(t)) throw new UsageError('That is not valid hex.'); return Buffer.from(t, 'hex').toString('utf8'); }],
    ['binary', 'Binary bytes', (s) => [...Buffer.from(s)].map((b) => b.toString(2).padStart(8, '0')).join(' '), (s) => { const g = s.replace(/[^01]/g, '').match(/.{8}/g); if (!g) throw new UsageError('That is not valid binary.'); return Buffer.from(g.map((x) => parseInt(x, 2))).toString('utf8'); }],
    ['octal', 'Octal bytes', (s) => [...Buffer.from(s)].map((b) => b.toString(8).padStart(3, '0')).join(' '), (s) => Buffer.from(s.trim().split(/\s+/).map((x) => parseInt(x, 8))).toString('utf8')],
    ['decimal', 'Decimal byte values', (s) => [...Buffer.from(s)].join(' '), (s) => Buffer.from(s.trim().split(/[\s,]+/).map(Number)).toString('utf8')],
    ['url', 'Percent-encoding (URL)', (s) => encodeURIComponent(s), (s) => { try { return decodeURIComponent(s); } catch { throw new UsageError('That is not valid percent-encoding.'); } }],
    ['html', 'HTML entities', (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]).replace(/[^\x00-\x7f]/gu, (c) => `&#${c.codePointAt(0)};`),
        (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[e])],
    ['unicode', 'Unicode escapes (\\uXXXX)', (s) => [...s].map((c) => { const p = c.codePointAt(0); return p < 128 ? c : p > 0xffff ? `\\u{${p.toString(16)}}` : `\\u${p.toString(16).padStart(4, '0')}`; }).join(''), (s) => s.replace(/\\u\{([0-9a-f]+)\}/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))],
    ['punycode', 'Punycode domain (IDN)', (s) => domainToASCII(s.trim()) || (() => { throw new UsageError('Give a domain name, like bücher.de'); })(), (s) => domainToUnicode(s.trim())],
    ['quotedprintable', 'Quoted-printable', QP.enc, QP.dec],
    ['rot47', 'ROT47 (letters, digits and symbols)', (s) => s.replace(/[!-~]/g, (c) => String.fromCharCode(33 + ((c.charCodeAt(0) + 14) % 94))), (s) => s.replace(/[!-~]/g, (c) => String.fromCharCode(33 + ((c.charCodeAt(0) + 14) % 94)))],
    ['a1z26', 'Letters to numbers (A=1)', (s) => s.toLowerCase().split(/\s+/).map((w) => [...w].filter((c) => /[a-z]/.test(c)).map((c) => c.charCodeAt(0) - 96).join('-')).join(' '), (s) => s.trim().split(/\s+/).filter(Boolean).map((w) => w.split('-').filter((x) => /^\d+$/.test(x) && x >= 1 && x <= 26).map((x) => String.fromCharCode(96 + Number(x))).join('')).join(' ')],
    ['bacon', "Bacon's cipher (A/B)", (s) => [...s.toLowerCase()].filter((c) => BACON[c]).map((c) => BACON[c]).join(' '), (s) => { const inv = Object.fromEntries(Object.entries(BACON).map(([k, v]) => [v, k])); return (s.toUpperCase().replace(/[^AB]/g, '').match(/.{5}/g) ?? []).map((g) => inv[g] ?? '?').join(''); }],
];

async function input(ctx) {
    const typed = ctx.args.join(' ');
    if (typed.trim())
        return typed;
    const id = ctx.message?.reference?.messageId;
    const replied = id ? await ctx.channel?.messages?.fetch?.(id).catch(() => null) : null;
    return replied?.content ?? '';
}
const show = (s) => {
    const t = String(s);
    if (t.length > 1900)
        return `\`\`\`\n${t.slice(0, 1880).replace(/```/g, 'ˋˋˋ')}…\n\`\`\``;
    return `\`\`\`\n${t.replace(/```/g, 'ˋˋˋ') || ' '}\n\`\`\``;
};
const need = async (ctx, usage) => {
    // The zero-width space the bot adds after @ (so output never pings) is not part of anyone's text.
    const t = (await input(ctx)).replace(/\u200b/g, '');
    if (!t)
        throw new UsageError('Give some text, or reply to a message.', `Usage: \`${usage}\``);
    if (t.length > 4000)
        throw new UsageError('Keep it under 4,000 characters.');
    return t;
};

const digestGroup = Object.fromEntries(DIGESTS.map(([alg, label]) => {
    const name = alg.replace(/[^a-z0-9-]/g, '');
    return [name, {
        name, module: 'Utility', dmSafe: true, description: `${label} digest of text`, usage: `hash digest ${name} <text>`, examples: [`hash digest ${name} hello`],
        execute: async (ctx) => {
            const t = await need(ctx, `hash digest ${name} <text>`);
            const h = hashOf(alg);
            return ctx.reply(`**${label}**${show(h.update(t).digest('hex'))}`);
        },
    }];
}));
for (const [name, label, fn] of CHECKSUMS) {
    digestGroup[name] = {
        name, module: 'Utility', dmSafe: true, description: label, usage: `hash digest ${name} <text>`, examples: [`hash digest ${name} hello`],
        execute: async (ctx) => { const v = fn(Buffer.from(await need(ctx, `hash digest ${name} <text>`))); return ctx.reply(`**${label}**${show(`0x${v.toString(16).padStart(name === 'crc16' ? 4 : 8, '0')} (${v})`)}`); },
    };
}
const codecGroup = (dir) => Object.fromEntries(CODECS.map(([name, label, enc, dec]) => [name, {
    name, module: 'Utility', dmSafe: true, description: `${dir === 'encode' ? 'Encode text as' : 'Decode'} ${label}`, usage: `hash ${dir} ${name} <text>`, examples: [`hash ${dir} ${name} hello`],
    execute: async (ctx) => {
        const t = await need(ctx, `hash ${dir} ${name} <text>`);
        let out;
        try {
            out = (dir === 'encode' ? enc : dec)(t);
        }
        catch (e) {
            if (e instanceof UsageError)
                throw e;
            throw new UsageError(`That could not be ${dir}d as ${label}.`);
        }
        return ctx.reply(`**${label}** ${dir === 'encode' ? 'encoded' : 'decoded'}${show(String(out).replace(/@/g, '@​'))}`);
    },
}]));

export const hash = defineCommand({
    name: 'hash',
    aliases: ['digest', 'checksum', 'codec'],
    module: 'Utility',
    dmSafe: true,
    description: 'Hashes, checksums, encodings and decodings',
    cooldown: { uses: 10, windowMs: 20_000, scope: 'user' },
    subcommands: {
        digest: { name: 'digest', module: 'Utility', description: 'MD5, SHA-1/2/3, BLAKE2, RIPEMD, checksums', subcommands: digestGroup },
        encode: { name: 'encode', module: 'Utility', description: 'Base64, Base32, hex, binary, URL, HTML, punycode…', subcommands: codecGroup('encode') },
        decode: { name: 'decode', module: 'Utility', description: 'Turn encoded text back into text', subcommands: codecGroup('decode') },
    },
});
