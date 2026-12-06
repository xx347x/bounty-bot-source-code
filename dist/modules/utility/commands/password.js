/**
 * Password.
 *
 * Passwords and safety: generators (password, passphrase, diceware, PIN,
 * token, username), offline checks (strength, entropy, policy), a TOTP
 * code maker, and two lookups that never send the secret itself (a
 * Have I Been Pwned range query, and a public breach list for an email).
 *
 * Everything that touches a secret is private. Replies go to the
 * person's DMs, and a message that contained a password is deleted from
 * the channel when the bot is allowed to. Randomness is node:crypto only.
 *
 * Typed-only on purpose (no slash command): the slash list is full.
 */
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
/* ---------------------------------------------------------------- data */
/** 216 short words = 6 × 6 × 6, so every word is exactly three dice rolls (log2(216) ≈ 7.75 bits). */
export const WORDS = [
    'acorn', 'amber', 'anchor', 'angle', 'apple', 'arrow', 'aspen', 'atlas', 'badge', 'baker', 'banjo', 'basil',
    'beach', 'bench', 'birch', 'blaze', 'bloom', 'boat', 'bold', 'bonus', 'brave', 'bread', 'brick', 'bridge',
    'brook', 'cabin', 'cactus', 'camel', 'candle', 'canoe', 'canyon', 'carbon', 'cedar', 'chair', 'chalk', 'charm',
    'cherry', 'chess', 'cider', 'cliff', 'clock', 'cloud', 'clover', 'cobalt', 'comet', 'coral', 'cotton', 'crane',
    'creek', 'crisp', 'crown', 'daisy', 'dance', 'delta', 'denim', 'desert', 'dolphin', 'dragon', 'dream', 'drift',
    'eagle', 'earth', 'echo', 'elbow', 'ember', 'engine', 'fable', 'falcon', 'feast', 'fern', 'fiddle', 'field',
    'flame', 'flint', 'forest', 'fossil', 'frost', 'garden', 'garnet', 'ginger', 'glacier', 'globe', 'grain', 'granite',
    'grove', 'guitar', 'harbor', 'hazel', 'heron', 'hollow', 'honey', 'horizon', 'island', 'ivory', 'jacket', 'jade',
    'jaguar', 'jelly', 'jungle', 'kettle', 'kite', 'koala', 'lagoon', 'lantern', 'laurel', 'lemon', 'lilac', 'linen',
    'lotus', 'lunar', 'magnet', 'maple', 'marble', 'meadow', 'melon', 'mirror', 'mist', 'monsoon', 'moose', 'mosaic',
    'nectar', 'needle', 'noble', 'nutmeg', 'oasis', 'ocean', 'olive', 'onyx', 'orbit', 'orchid', 'otter', 'oyster',
    'paddle', 'panda', 'pearl', 'pebble', 'pepper', 'piano', 'pillow', 'pine', 'planet', 'plum', 'pocket', 'poppy',
    'prairie', 'prism', 'pumpkin', 'puzzle', 'quartz', 'quill', 'rabbit', 'radar', 'rainbow', 'raven', 'reef', 'ribbon',
    'river', 'rocket', 'saddle', 'saffron', 'sage', 'sailor', 'salmon', 'sand', 'shadow', 'silver', 'sketch', 'slate',
    'spice', 'spruce', 'squid', 'storm', 'summit', 'sunset', 'swan', 'tablet', 'tango', 'thistle', 'thunder', 'tiger',
    'timber', 'topaz', 'tulip', 'tundra', 'umber', 'valley', 'velvet', 'violet', 'walnut', 'willow', 'window', 'winter',
    'wolf', 'yarn', 'yellow', 'zebra', 'zenith', 'zephyr', 'zigzag', 'zinc',
    'almond', 'beacon', 'cypress', 'dune', 'fjord', 'gecko', 'hickory', 'iris', 'juniper', 'kayak', 'mango', 'nimbus',
    'osprey', 'quince', 'thyme', 'walrus',
];
const ADJECTIVES = ['swift', 'quiet', 'brave', 'clever', 'lucky', 'mighty', 'gentle', 'bright', 'cosmic', 'frozen', 'golden', 'hidden', 'electric', 'wild', 'sleepy', 'jolly', 'rapid', 'silent', 'stellar', 'rusty'];
const NOUNS = ['fox', 'otter', 'falcon', 'panda', 'comet', 'wizard', 'pixel', 'ranger', 'tiger', 'lantern', 'nomad', 'raven', 'badger', 'sparrow', 'ninja', 'pilot', 'rocket', 'maple', 'ember', 'voyager'];
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';
/** No backtick, backslash, quote, pipe or angle bracket, so a password never breaks the reply's formatting. */
const SYMBOLS = '!@#$%^&*()-_=+[]{};:,.?/~';
const AMBIGUOUS = /[Il1O0o|`'"]/g;
/** A very small list of the passwords that appear in every leak. A hit caps the rating at "very weak". */
const COMMON = new Set([
    'password', 'password1', 'password123', 'passw0rd', 'p@ssw0rd', 'p@ssword', '123456', '1234567', '12345678', '123456789',
    '1234567890', '12345', '111111', '000000', '121212', '123123', 'qwerty', 'qwerty123', 'qwertyuiop', 'abc123', 'abcd1234',
    'letmein', 'welcome', 'welcome1', 'admin', 'admin123', 'login', 'monkey', 'dragon', 'iloveyou', 'football', 'baseball',
    'master', 'sunshine', 'princess', 'shadow', 'trustno1', '1q2w3e4r', '1qaz2wsx', 'zaq12wsx', 'changeme', 'hello123',
    'letmein123', 'whatever', 'superman', 'batman', 'starwars', 'minecraft', 'discord',
]);
const KEYBOARD_RUNS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890', 'abcdefghijklmnopqrstuvwxyz'];
/* ------------------------------------------------------------- helpers */
const pick = (list) => list[randomInt(list.length)];
const fromPool = (pool, length) => Array.from({ length }, () => pool[randomInt(pool.length)]).join('');
const fmt = (n, digits = 1) => n.toLocaleString('en-GB', { maximumFractionDigits: digits });
const bits = (n) => `${fmt(n)} bits`;
/** A clamped whole number, or `fallback` when the text is not one. */
function whole(text, min, max, fallback) {
    const n = Number.parseInt(text, 10);
    if (!Number.isFinite(n))
        return fallback;
    return Math.min(Math.max(n, min), max);
}
/**
 * Sends `body` to the person's DMs and says so in the channel.
 *
 * `wipe` also removes the message that carried a password, when the bot
 * has permission, so it does not sit in the channel history. The channel
 * line only confirms; it never repeats the secret.
 */
async function hide(ctx, body, { wipe = false } = {}) {
    if (wipe) {
        try {
            await ctx.message?.delete?.();
        }
        catch { /* no permission, or already gone */ }
    }
    try {
        await ctx.author.send(body);
    }
    catch {
        return ctx.reply(`${emoji('warn2_amber')} I couldn’t DM you, so nothing was sent. Turn on direct messages from this server and run it again.`);
    }
    return ctx.reply(`${emoji('check2_green')} Sent to your DMs.`);
}
/** Everything after the command, as one string, for commands that take a password (which may hold spaces). */
const secretFrom = (ctx, skip = 0) => ctx.args.slice(skip).join(' ');
const needSecret = (value, usage) => {
    if (!value)
        throw new UsageError(`Missing the password. Usage: ${usage}`);
    return value;
};
const WARN_PUBLIC = '-# Don’t paste a password you still use into a public channel. Make a new one, or try it in DMs.';
/** Time to crack in words, for an offline attack on a fast hash at 10 billion guesses a second. */
function crackTime(entropyBits) {
    const seconds = (2 ** Math.min(entropyBits, 200)) / 2 / 1e10;
    if (seconds < 1)
        return 'cracked instantly';
    let value = seconds;
    let label = 'second';
    for (const [step, next] of [[60, 'minute'], [60, 'hour'], [24, 'day'], [365.25, 'year']]) {
        if (value < step)
            break;
        value /= step;
        label = next;
    }
    if (label === 'year' && value >= 1.4e10)
        return 'would outlast the universe';
    if (label === 'year' && value >= 1e6)
        return `cracked in about ${fmt(value / 1e6)} million years`;
    const rounded = Math.max(1, Math.round(value));
    return `cracked in about ${rounded.toLocaleString('en-GB')} ${label}${rounded === 1 ? '' : 's'}`;
}
/** Size of the character pool a password draws from. */
function poolSize(password) {
    let pool = 0;
    if (/[a-z]/.test(password))
        pool += 26;
    if (/[A-Z]/.test(password))
        pool += 26;
    if (/\d/.test(password))
        pool += 10;
    if (/[ -/:-@[-`{-~]/.test(password))
        pool += 33;
    if (/[^\x20-\x7e]/.test(password))
        pool += 100;
    return pool;
}
/**
 * Offline strength estimate.
 *
 * Starts from length × log2(pool), then takes away what an attacker
 * would not have to guess: repeated characters, stepping runs (abc, 123),
 * keyboard rows, and the well-known passwords. An estimate, not a proof.
 */
export function analyse(password) {
    const chars = [...password];
    const pool = poolSize(password);
    const notes = [];
    if (!pool)
        return { length: 0, pool: 0, naive: 0, bits: 0, notes };
    let effective = chars.length;
    let repeats = 0;
    let steps = 0;
    for (let i = 1; i < chars.length; i += 1) {
        const a = chars[i - 1].codePointAt(0);
        const b = chars[i].codePointAt(0);
        if (a === b) {
            effective -= 1;
            repeats += 1;
        }
        else if (Math.abs(a - b) === 1) {
            effective -= 0.75;
            steps += 1;
        }
    }
    if (repeats >= 2)
        notes.push('repeated characters');
    if (steps >= 3)
        notes.push('runs like abc or 123');
    const lowered = password.toLowerCase();
    for (const row of KEYBOARD_RUNS) {
        const back = [...row].reverse().join('');
        for (let i = 0; i + 4 <= row.length; i += 1) {
            if (lowered.includes(row.slice(i, i + 4)) || lowered.includes(back.slice(i, i + 4))) {
                effective -= 3;
                notes.push('a keyboard pattern');
                i = row.length;
            }
        }
    }
    const naive = chars.length * Math.log2(pool);
    let estimate = Math.max(0, effective) * Math.log2(pool);
    const stripped = lowered.replace(/[\d!@#$%^&*._-]+$/, '');
    if (COMMON.has(lowered) || COMMON.has(stripped)) {
        estimate = Math.min(estimate, 10);
        notes.push('a password that is in every leak');
    }
    // Words in a row (correct horse battery staple): an attacker guesses words, not letters.
    const parts = password.split(/[\s._-]+/).filter(Boolean);
    if (parts.length >= 2 && parts.every((w) => /^[A-Za-z]{3,}$/.test(w))) {
        const asWords = parts.length * 11;
        if (asWords < estimate) {
            estimate = asWords;
            notes.push('made of ordinary words (counted as about 11 bits each)');
        }
    }
    if (chars.length < 8)
        notes.push('shorter than 8 characters');
    return { length: chars.length, pool, naive, bits: estimate, notes: [...new Set(notes)] };
}
function rating(entropyBits) {
    if (entropyBits < 28)
        return 'Very weak';
    if (entropyBits < 36)
        return 'Weak';
    if (entropyBits < 60)
        return 'Fair';
    if (entropyBits < 80)
        return 'Strong';
    return 'Very strong';
}
const meter = (entropyBits) => {
    const filled = Math.max(0, Math.min(10, Math.round(entropyBits / 10)));
    return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
};
/** RFC 4648 base32 to bytes. Throws on anything that is not base32. */
function base32Decode(text) {
    const clean = text.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
    if (!clean || /[^A-Z2-7]/.test(clean))
        throw new UsageError('That is not a valid secret. TOTP secrets are letters A-Z and digits 2-7.');
    let buffer = 0;
    let count = 0;
    const out = [];
    for (const c of clean) {
        buffer = (buffer << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);
        count += 5;
        if (count >= 8) {
            out.push((buffer >>> (count - 8)) & 0xff);
            count -= 8;
        }
    }
    return Buffer.from(out);
}
/** RFC 6238 time-based code (HMAC-SHA1). */
export function totp(secret, { digits = 6, period = 30, at = Date.now() } = {}) {
    const counter = Math.floor(at / 1000 / period);
    const message = Buffer.alloc(8);
    message.writeBigUInt64BE(BigInt(counter));
    const hmac = createHmac('sha1', secret).update(message).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
    return String(binary % 10 ** digits).padStart(digits, '0');
}
async function getJson(url, headers = {}) {
    const response = await fetch(url, { headers: { 'User-Agent': 'bounty-discord-bot', ...headers }, signal: AbortSignal.timeout(8000) });
    return response;
}
/* ------------------------------------------------------------- command */
export const password = defineCommand({
    name: 'password',
    aliases: ['pw'],
    module: 'Utility',
    description: 'Passwords and safety. Every reply is sent privately',
    cooldown: { uses: 5, windowMs: 30_000, scope: 'user' },
    subcommands: {
        generate: {
            name: 'generate', aliases: ['gen', 'create', 'new'], module: 'Utility',
            description: 'A strong random password',
            usage: 'password generate [length] [nosymbols] [nonumbers] [noupper] [noambiguous]',
            examples: ['password generate', 'password generate 32', 'password generate 16 nosymbols noambiguous'],
            execute: async (ctx) => {
                const flags = new Set(ctx.args.map((a) => a.toLowerCase()));
                const length = whole(ctx.args.find((a) => /^\d+$/.test(a)), 6, 128, 20);
                const groups = [LOWER];
                if (!flags.has('noupper'))
                    groups.push(UPPER);
                if (!flags.has('nonumbers'))
                    groups.push(DIGITS);
                if (!flags.has('nosymbols'))
                    groups.push(SYMBOLS);
                const sets = flags.has('noambiguous') ? groups.map((g) => g.replace(AMBIGUOUS, '')) : groups;
                if (flags.has('nolower'))
                    sets.shift();
                if (!sets.length || length < sets.length)
                    throw new UsageError('That asks for fewer characters than character types.');
                const pool = sets.join('');
                // One from every chosen group, the rest from the whole pool, then shuffled.
                const chars = [...sets.map((s) => s[randomInt(s.length)]), ...fromPool(pool, length - sets.length)];
                for (let i = chars.length - 1; i > 0; i -= 1) {
                    const j = randomInt(i + 1);
                    [chars[i], chars[j]] = [chars[j], chars[i]];
                }
                const entropy = length * Math.log2(pool.length);
                return hide(ctx, [
                    '**Your password**',
                    `\`${chars.join('')}\``,
                    `${length} characters • ${bits(entropy)} • ${rating(entropy)}`,
                    '-# Made from secure random numbers on the bot. It is not stored anywhere.',
                ].join('\n'));
            },
        },
        passphrase: {
            name: 'passphrase', aliases: ['phrase', 'words'], module: 'Utility',
            description: 'A word-based passphrase that is easy to remember',
            usage: 'password passphrase [words] [sep=-] [cap] [num]',
            examples: ['password passphrase', 'password passphrase 8', 'password passphrase 6 sep=. cap num'],
            execute: async (ctx) => {
                const count = whole(ctx.args.find((a) => /^\d+$/.test(a)), 3, 16, 6);
                const flags = new Set(ctx.args.map((a) => a.toLowerCase()));
                const separator = ctx.args.find((a) => /^sep=/i.test(a))?.slice(4).slice(0, 3) || '-';
                const words = Array.from({ length: count }, () => pick(WORDS));
                const shown = flags.has('cap') || flags.has('caps') ? words.map((w) => w[0].toUpperCase() + w.slice(1)) : words;
                let phrase = shown.join(separator);
                let entropy = count * Math.log2(WORDS.length);
                if (flags.has('num') || flags.has('number')) {
                    phrase += `${separator}${randomInt(10)}${randomInt(10)}`;
                    entropy += Math.log2(100);
                }
                return hide(ctx, [
                    '**Your passphrase**',
                    `\`${phrase}\``,
                    `${count} words • ${bits(entropy)} • ${rating(entropy)}`,
                    `-# Drawn from a ${WORDS.length}-word list. Add words to make it stronger: each one is worth ${fmt(Math.log2(WORDS.length), 2)} bits.`,
                ].join('\n'));
            },
        },
        diceware: {
            name: 'diceware', aliases: ['dice'], module: 'Utility',
            description: 'A diceware-style passphrase, with the dice rolls shown',
            usage: 'password diceware [words]',
            examples: ['password diceware', 'password diceware 7'],
            execute: async (ctx) => {
                const count = whole(ctx.args[0], 3, 12, 6);
                const rows = Array.from({ length: count }, () => {
                    const rolls = [randomInt(1, 7), randomInt(1, 7), randomInt(1, 7)];
                    const index = (rolls[0] - 1) * 36 + (rolls[1] - 1) * 6 + (rolls[2] - 1);
                    return { rolls: rolls.join(''), word: WORDS[index] };
                });
                const entropy = count * Math.log2(WORDS.length);
                return hide(ctx, [
                    '**Your diceware passphrase**',
                    `\`${rows.map((r) => r.word).join(' ')}\``,
                    rows.map((r) => `\`${r.rolls}\` → ${r.word}`).join(' • '),
                    `${count} words • ${bits(entropy)} • ${rating(entropy)}`,
                    '-# Three dice per word (216 words). Roll real dice and look them up to check the result yourself.',
                ].join('\n'));
            },
        },
        pin: {
            name: 'pin', module: 'Utility',
            description: 'A random PIN',
            usage: 'password pin [digits]',
            examples: ['password pin', 'password pin 8'],
            execute: async (ctx) => {
                const length = whole(ctx.args[0], 3, 16, 6);
                return hide(ctx, [
                    '**Your PIN**',
                    `\`${fromPool(DIGITS, length)}\``,
                    `${length} digits • ${bits(length * Math.log2(10))}`,
                    '-# Avoid birthdays and repeats. A random PIN is as good as a PIN gets.',
                ].join('\n'));
            },
        },
        token: {
            name: 'token', aliases: ['key', 'secret'], module: 'Utility',
            description: 'A random API-style token',
            usage: 'password token [bytes] [hex|base64|base64url] [prefix]',
            examples: ['password token', 'password token 24 hex', 'password token 32 base64url sk_'],
            execute: async (ctx) => {
                const bytes = whole(ctx.args.find((a) => /^\d+$/.test(a)), 8, 128, 32);
                const format = ctx.args.map((a) => a.toLowerCase()).find((a) => ['hex', 'base64', 'base64url'].includes(a)) ?? 'base64url';
                const prefix = ctx.args.find((a) => /^[a-z0-9]{1,12}_$/i.test(a)) ?? '';
                const value = prefix + randomBytes(bytes).toString(format);
                return hide(ctx, [
                    '**Your token**',
                    `\`${value}\``,
                    `${bytes} random bytes (${bits(bytes * 8)}) • ${format}`,
                    '-# Treat it like a password. Store it in an environment variable, not in code.',
                ].join('\n'));
            },
        },
        username: {
            name: 'username', aliases: ['names', 'nick'], module: 'Utility',
            description: 'Suggest usernames',
            usage: 'password username [count]',
            examples: ['password username', 'password username 8'],
            execute: async (ctx) => {
                const count = whole(ctx.args[0], 1, 12, 6);
                const names = new Set();
                while (names.size < count) {
                    const joiner = pick(['', '_', '.']);
                    const digits = pick(['', '', String(randomInt(10, 100)), String(randomInt(100, 1000))]);
                    names.add(`${pick(ADJECTIVES)}${joiner}${pick(NOUNS)}${digits}`);
                }
                // Not private: a username is not a secret.
                return ctx.reply(['**Username ideas**', ...[...names].map((n) => `\`${n}\``)].join('\n'));
            },
        },
        strength: {
            name: 'strength', aliases: ['check', 'rate', 'test'], module: 'Utility',
            description: 'Rate a password’s strength, offline',
            usage: 'password strength <password>',
            examples: ['password strength correct-horse-battery'],
            execute: async (ctx) => {
                const value = needSecret(secretFrom(ctx), 'password strength <password>');
                const result = analyse(value);
                return hide(ctx, [
                    `**${rating(result.bits)}** ${meter(result.bits)}`,
                    `${result.length} characters • ${bits(result.bits)} • ${crackTime(result.bits)}`,
                    result.notes.length ? `Weakened by ${result.notes.join(', ')}.` : 'No obvious patterns found.',
                    '-# Estimated offline, at 10 billion guesses a second. The password never left the bot.',
                    WARN_PUBLIC,
                ].join('\n'), { wipe: true });
            },
        },
        entropy: {
            name: 'entropy', aliases: ['bits'], module: 'Utility',
            description: 'Entropy of a password in bits',
            usage: 'password entropy <password>',
            examples: ['password entropy Tr0ub4dor&3'],
            execute: async (ctx) => {
                const value = needSecret(secretFrom(ctx), 'password entropy <password>');
                const result = analyse(value);
                return hide(ctx, [
                    '**Password entropy**',
                    `Character pool: **${result.pool}** • length: **${result.length}**`,
                    `If it were random: ${bits(result.naive)}`,
                    `After patterns and common passwords: ${bits(result.bits)}`,
                    '-# Entropy is log₂ of the number of guesses an attacker would need. Every 10 bits is about 1,000 times harder.',
                    WARN_PUBLIC,
                ].join('\n'), { wipe: true });
            },
        },
        policy: {
            name: 'policy', aliases: ['rules'], module: 'Utility',
            description: 'Check a password against a policy',
            usage: 'password policy [min=12] [-upper] [-lower] [-digit] [-symbol] <password>',
            examples: ['password policy hunter2', 'password policy min=8 -symbol Summer2026'],
            execute: async (ctx) => {
                const args = [...ctx.args];
                let min = 12;
                const skip = new Set();
                // Leading options only, so a password that starts with "-" later on is left alone.
                while (args.length > 1) {
                    const a = args[0].toLowerCase();
                    const m = /^min=(\d{1,3})$/.exec(a);
                    if (m)
                        min = whole(m[1], 1, 128, 12);
                    else if (/^-(upper|lower|digit|symbol)$/.test(a))
                        skip.add(a.slice(1));
                    else
                        break;
                    args.shift();
                }
                const value = needSecret(args.join(' '), 'password policy [min=12] [-upper] [-lower] [-digit] [-symbol] <password>');
                const checks = [
                    [`At least ${min} characters`, [...value].length >= min],
                    ['An uppercase letter', skip.has('upper') || /[A-Z]/.test(value)],
                    ['A lowercase letter', skip.has('lower') || /[a-z]/.test(value)],
                    ['A number', skip.has('digit') || /\d/.test(value)],
                    ['A symbol', skip.has('symbol') || /[^A-Za-z0-9\s]/.test(value)],
                    ['No spaces at the ends', value === value.trim()],
                    ['Not a well-known password', !COMMON.has(value.toLowerCase())],
                ];
                const passed = checks.filter(([, ok]) => ok).length;
                return hide(ctx, [
                    passed === checks.length ? `${emoji('check2_green')} **Meets the policy**` : `${emoji('warn2_amber')} **Fails ${checks.length - passed} of ${checks.length} checks**`,
                    ...checks.map(([label, ok]) => `${ok ? '✓' : '✗'} ${label}`),
                    WARN_PUBLIC,
                ].join('\n'), { wipe: true });
            },
        },
        pwned: {
            name: 'pwned', aliases: ['hibp', 'leaked'], module: 'Utility',
            description: 'Check a password against known leaks (the password is never sent whole)',
            usage: 'password pwned <password>',
            examples: ['password pwned hunter2'],
            execute: async (ctx) => {
                const value = needSecret(secretFrom(ctx), 'password pwned <password>');
                // k-anonymity: only the first 5 characters of the SHA-1 leave the bot.
                const hash = createHash('sha1').update(value).digest('hex').toUpperCase();
                const prefix = hash.slice(0, 5);
                const suffix = hash.slice(5);
                let response;
                try {
                    response = await getJson(`https://api.pwnedpasswords.com/range/${prefix}`, { 'Add-Padding': 'true' });
                }
                catch {
                    response = null;
                }
                if (!response?.ok) {
                    return hide(ctx, `${emoji('warn2_amber')} The leak check is not answering right now. Try again in a minute.`, { wipe: true });
                }
                const line = (await response.text()).split('\n').find((l) => l.startsWith(suffix));
                const seen = line ? Number.parseInt(line.split(':')[1], 10) : 0;
                return hide(ctx, [
                    seen > 0
                        ? `${emoji('warn2_amber')} **Found in ${seen.toLocaleString('en-GB')} leaks**`
                        : `${emoji('check2_green')} **Not found in any known leak**`,
                    seen > 0
                        ? 'Don’t use this password anywhere, even if it is yours.'
                        : 'That doesn’t make it strong, only that it hasn’t shown up in a public leak. Try `password strength`.',
                    '-# Checked with Have I Been Pwned. Only the first 5 characters of the password’s SHA-1 hash were sent.',
                    WARN_PUBLIC,
                ].join('\n'), { wipe: true });
            },
        },
        breach: {
            name: 'breach', aliases: ['email', 'haveibeenpwned'], module: 'Utility',
            description: 'Check an email address on a public breach list',
            usage: 'password breach <email>',
            examples: ['password breach someone@example.com'],
            execute: async (ctx) => {
                const email = (ctx.args[0] ?? '').trim();
                if (!/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(email))
                    throw new UsageError('Give an email address. Usage: password breach <email>');
                let response;
                try {
                    response = await getJson(`https://api.xposedornot.com/v1/check-email/${encodeURIComponent(email)}`);
                }
                catch {
                    response = null;
                }
                if (response?.status === 404) {
                    return hide(ctx, [
                        `${emoji('check2_green')} **No breaches found for that address**`,
                        '-# From XposedOrNot’s public list. Not being listed isn’t a guarantee, only that no known breach has it.',
                    ].join('\n'), { wipe: true });
                }
                if (!response?.ok) {
                    return hide(ctx, `${emoji('warn2_amber')} The breach list is not answering right now. Try again in a minute.`, { wipe: true });
                }
                const data = await response.json().catch(() => ({}));
                const names = [...new Set((Array.isArray(data.breaches) ? data.breaches.flat(2) : []).filter((n) => typeof n === 'string'))];
                if (!names.length) {
                    return hide(ctx, `${emoji('check2_green')} **No breaches found for that address**`, { wipe: true });
                }
                const shown = names.slice(0, 25);
                return hide(ctx, [
                    `${emoji('warn2_amber')} **Found in ${names.length} breach${names.length === 1 ? '' : 'es'}**`,
                    shown.join(' • ') + (names.length > shown.length ? ` • and ${names.length - shown.length} more` : ''),
                    'Change the password on those sites, and anywhere you reused it.',
                    '-# From XposedOrNot’s public list. Your email was sent to them to look it up.',
                ].join('\n'), { wipe: true });
            },
        },
        otp: {
            name: 'otp', aliases: ['totp', '2fa'], module: 'Utility',
            description: 'Make a two-factor code from a secret',
            usage: 'password otp <secret> [digits] [period]',
            examples: ['password otp JBSWY3DPEHPK3PXP', 'password otp JBSWY3DPEHPK3PXP 8 60'],
            execute: async (ctx) => {
                const secret = base32Decode(needSecret(ctx.args[0], 'password otp <secret> [digits] [period]'));
                const digits = ctx.args[1] === '8' ? 8 : 6;
                const period = whole(ctx.args[2], 10, 120, 30);
                const now = Date.now();
                const left = period - (Math.floor(now / 1000) % period);
                return hide(ctx, [
                    '**Your code**',
                    `\`${totp(secret, { digits, period, at: now })}\``,
                    `Changes in ${left} second${left === 1 ? '' : 's'}`,
                    '-# Standard TOTP (RFC 6238, SHA-1). Don’t put a real 2FA secret here unless you trust this bot with it.',
                ].join('\n'), { wipe: true });
            },
        },
    },
});
