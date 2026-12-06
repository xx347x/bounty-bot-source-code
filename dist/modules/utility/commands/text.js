/**
 * Text.
 *
 * Text tools: case changes, fancy alphabets, ciphers, counting, cleaning and
 * extracting. Pure JavaScript, no keys, nothing stored.
 *
 * Give the text after the command, or reply to a message and run it with no
 * text. Lines are separated with " | " when typed on one line.
 * Typed-only: the slash list is full.
 */
import { randomInt } from 'node:crypto';
import vm from 'node:vm';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
const LIMIT = 1900;
/** No pings from transformed text, and nothing past Discord's message size. */
const safe = (s) => {
    const clean = String(s).replace(/@/g, '@​');
    return clean.length > LIMIT ? `${clean.slice(0, LIMIT - 1)}…` : clean;
};
const rand = (n) => randomInt(n);
async function input(ctx) {
    const typed = ctx.args.join(' ').trim();
    if (typed)
        return typed;
    const id = ctx.message?.reference?.messageId;
    if (id) {
        const replied = await ctx.channel?.messages?.fetch?.(id).catch(() => null);
        if (replied?.content)
            return replied.content;
    }
    return '';
}
const lines = (t) => t.split(/\r?\n| \| /);
/** Maps letters by code point ranges, with optional exceptions for the gaps in Unicode. */
const offsetMap = (upper, lower, digit, holes = {}) => (t) => [...t].map((c) => {
    if (holes[c])
        return holes[c];
    const p = c.codePointAt(0);
    if (p >= 65 && p <= 90)
        return upper ? String.fromCodePoint(upper + p - 65) : c;
    if (p >= 97 && p <= 122)
        return lower ? String.fromCodePoint(lower + p - 97) : c;
    if (p >= 48 && p <= 57)
        return digit ? String.fromCodePoint(digit + p - 48) : c;
    return c;
}).join('');
const pairs = (from, to) => (t) => [...t].map((c) => { const i = from.indexOf(c.toLowerCase()); return i < 0 ? c : [...to][i]; }).join('');
const words = (t) => t.split(/[^\p{L}\p{N}']+/u).filter(Boolean);
const splitWords = (t) => t.replace(/([a-z\d])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.toLowerCase());
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
const MORSE = { a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.', '.': '.-.-.-', ',': '--..--', '?': '..--..', '!': '-.-.--', '/': '-..-.', '@': '.--.-.', '-': '-....-' };
const MORSE_BACK = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));
const NATO = { a: 'Alfa', b: 'Bravo', c: 'Charlie', d: 'Delta', e: 'Echo', f: 'Foxtrot', g: 'Golf', h: 'Hotel', i: 'India', j: 'Juliett', k: 'Kilo', l: 'Lima', m: 'Mike', n: 'November', o: 'Oscar', p: 'Papa', q: 'Quebec', r: 'Romeo', s: 'Sierra', t: 'Tango', u: 'Uniform', v: 'Victor', w: 'Whiskey', x: 'X-ray', y: 'Yankee', z: 'Zulu', 0: 'Zero', 1: 'One', 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight', 9: 'Niner' };
const BRAILLE = { a: '⠁', b: '⠃', c: '⠉', d: '⠙', e: '⠑', f: '⠋', g: '⠛', h: '⠓', i: '⠊', j: '⠚', k: '⠅', l: '⠇', m: '⠍', n: '⠝', o: '⠕', p: '⠏', q: '⠟', r: '⠗', s: '⠎', t: '⠞', u: '⠥', v: '⠧', w: '⠺', x: '⠭', y: '⠽', z: '⠵' };
const LEET = { a: '4', e: '3', i: '1', o: '0', s: '5', t: '7', b: '8', g: '9', l: '1' };
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
function toWords(n) {
    if (n < 0)
        return `minus ${toWords(-n)}`;
    if (n < 20)
        return ONES[n];
    if (n < 100)
        return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
    if (n < 1000)
        return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${toWords(n % 100)}` : ''}`;
    for (const [size, label] of SCALES) {
        if (n >= size)
            return `${toWords(Math.floor(n / size))} ${label}${n % size ? ` ${toWords(n % size)}` : ''}`;
    }
    return String(n);
}
function fromWords(text) {
    const small = Object.fromEntries([...ONES.map((w, i) => [w, i]), ...TENS.map((w, i) => [w, i * 10]).filter(([w]) => w)]);
    let total = 0;
    let current = 0;
    let negative = false;
    for (const w of text.toLowerCase().replace(/-/g, ' ').replace(/\band\b/g, ' ').split(/\s+/).filter(Boolean)) {
        if (w === 'minus' || w === 'negative')
            negative = true;
        else if (w in small)
            current += small[w];
        else if (w === 'hundred')
            current = (current || 1) * 100;
        else if (SCALES.some(([, l]) => l === w)) {
            total += (current || 1) * SCALES.find(([, l]) => l === w)[0];
            current = 0;
        }
        else
            throw new UsageError(`I don’t know the number word “${w}”.`);
    }
    return (negative ? -1 : 1) * (total + current);
}
const syllables = (w) => {
    const word = w.toLowerCase().replace(/[^a-z]/g, '');
    if (!word)
        return 0;
    if (word.length <= 3)
        return 1;
    const m = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '').match(/[aeiouy]{1,2}/g);
    return Math.max(1, m ? m.length : 1);
};
const POS = new Set(['good', 'great', 'love', 'happy', 'amazing', 'awesome', 'best', 'nice', 'excellent', 'wonderful', 'fun', 'cool', 'thanks', 'thank', 'beautiful', 'perfect', 'like', 'enjoy', 'win', 'glad', 'brilliant', 'fantastic', 'lovely', 'yay']);
const NEG = new Set(['bad', 'hate', 'terrible', 'awful', 'worst', 'sad', 'angry', 'ugly', 'horrible', 'annoying', 'boring', 'broken', 'sucks', 'lose', 'poor', 'sorry', 'fail', 'wrong', 'pain', 'useless', 'disappointing', 'nasty', 'ew']);
const EMOJI_WORDS = { love: '❤️', heart: '❤️', happy: '😀', sad: '😢', fire: '🔥', cool: '😎', dog: '🐶', cat: '🐱', sun: '☀️', moon: '🌙', star: '⭐', money: '💰', pizza: '🍕', music: '🎵', game: '🎮', car: '🚗', food: '🍔', water: '💧', tree: '🌳', house: '🏠', book: '📖', phone: '📱', time: '⏰', gift: '🎁', party: '🎉', laugh: '😂', angry: '😡', sleep: '😴', king: '👑', queen: '👑', ghost: '👻', skull: '💀', rocket: '🚀', world: '🌍', rain: '🌧️', snow: '❄️', coffee: '☕', beer: '🍺', eyes: '👀', hi: '👋', hello: '👋', yes: '✅', no: '❌', ok: '👌', win: '🏆', idea: '💡', flower: '🌸', bird: '🐦', fish: '🐟' };
const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit voluptate velit esse cillum fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est laborum'.split(' ');
const num = (v, name) => { const n = Number(v); if (!Number.isFinite(n))
    throw new UsageError(`Give ${name} as a number first, then the text.`); return n; };
/** [name, aliases, description, usage, fn(text, ctx, args) → string, needsText = true] */
const TOOLS = [
    ['reverse', ['rev'], 'Reverse the text', null, (t) => [...t].reverse().join('')],
    ['upper', ['uppercase'], 'UPPERCASE', null, (t) => t.toUpperCase()],
    ['lower', ['lowercase'], 'lowercase', null, (t) => t.toLowerCase()],
    ['title', [], 'Title Case', null, (t) => t.toLowerCase().replace(/(^|[\s(-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())],
    ['sentence', [], 'Sentence case', null, (t) => t.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_, a, b) => a + b.toUpperCase())],
    ['camel', ['camelcase'], 'camelCase', null, (t) => splitWords(t).map((w, i) => (i ? cap(w) : w)).join('')],
    ['snake', ['snakecase'], 'snake_case', null, (t) => splitWords(t).join('_')],
    ['kebab', ['kebabcase'], 'kebab-case', null, (t) => splitWords(t).join('-')],
    ['pascal', ['pascalcase'], 'PascalCase', null, (t) => splitWords(t).map(cap).join('')],
    ['constant', ['screaming'], 'CONSTANT_CASE', null, (t) => splitWords(t).join('_').toUpperCase()],
    ['swapcase', ['swap'], 'sWAP cASE', null, (t) => [...t].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('')],
    ['alternate', ['alt'], 'aLtErNaTiNg cAsE', null, (t) => { let i = 0; return [...t].map((c) => (/\p{L}/u.test(c) ? (i++ % 2 ? c.toUpperCase() : c.toLowerCase()) : c)).join(''); }],
    ['mockcase', ['mock', 'spongebob'], 'mOcKiNg case, random', null, (t) => [...t.toLowerCase()].map((c) => (rand(2) ? c.toUpperCase() : c)).join('')],
    ['capitalize', ['capitalise'], 'Capitalise Each Word', null, (t) => t.replace(/\p{L}[\p{L}']*/gu, cap)],
    ['vaporwave', ['aesthetic', 'fullwidth'], 'Ｆｕｌｌｗｉｄｔｈ', null, (t) => [...t].map((c) => { const p = c.codePointAt(0); return p === 32 ? '　' : p > 32 && p < 127 ? String.fromCodePoint(p + 0xfee0) : c; }).join('')],
    ['smallcaps', ['sc'], 'ꜱᴍᴀʟʟ ᴄᴀᴘꜱ', null, pairs('abcdefghijklmnopqrstuvwxyz', 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ')],
    ['bubble', ['circled'], 'ⓑⓤⓑⓑⓛⓔ text', null, (t) => [...t].map((c) => { const p = c.codePointAt(0); if (p >= 65 && p <= 90)
            return String.fromCodePoint(0x24b6 + p - 65); if (p >= 97 && p <= 122)
            return String.fromCodePoint(0x24d0 + p - 97); if (p >= 49 && p <= 57)
            return String.fromCodePoint(0x2460 + p - 49); return p === 48 ? '⓪' : c; }).join('')],
    ['cursive', ['script'], '𝓒𝓾𝓻𝓼𝓲𝓿𝓮', null, offsetMap(0x1d4d0, 0x1d4ea, 0)],
    ['gothic', ['fraktur', 'blackletter'], '𝔊𝔬𝔱𝔥𝔦𝔠', null, offsetMap(0x1d56c, 0x1d586, 0)],
    ['doublestruck', ['double'], '𝔻𝕠𝕦𝕓𝕝𝕖', null, offsetMap(0x1d538, 0x1d552, 0x1d7d8, { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' })],
    ['monospace', ['mono'], '𝚖𝚘𝚗𝚘𝚜𝚙𝚊𝚌𝚎', null, offsetMap(0x1d670, 0x1d68a, 0x1d7f6)],
    ['zalgo', ['glitch'], 'Corrupted glitch text', null, (t) => [...t].map((c) => (/\s/.test(c) ? c : c + Array.from({ length: 1 + rand(4) }, () => String.fromCharCode(0x300 + rand(0x70))).join(''))).join('')],
    ['unzalgo', ['clean'], 'Strip combining marks', null, (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC')],
    ['upsidedown', ['flip'], 'ɹǝdɹo uʍop-ǝpısdn', null, (t) => [...pairs('abcdefghijklmnopqrstuvwxyz?!.,\'_()[]{}<>&', 'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz¿¡˙\'‾)(][}{><⅋')(t)].reverse().join('')],
    ['leet', ['1337'], '1337 speak', null, (t) => [...t].map((c) => LEET[c.toLowerCase()] ?? c).join('')],
    ['owoify', ['owo', 'uwu'], 'OwO-ify', null, (t) => `${t.replace(/[rl]/g, 'w').replace(/[RL]/g, 'W').replace(/n([aeiou])/g, 'ny$1').replace(/N([aeiou])/g, 'Ny$1').replace(/ove/g, 'uv').replace(/!+/g, ' >w< ')} ${['OwO', 'UwU', '>w<', '^w^'][rand(4)]}`],
    ['pirate', ['arr'], 'Pirate talk', null, (t) => `${t.replace(/\bhello\b/gi, 'ahoy').replace(/\bhi\b/gi, 'ahoy').replace(/\bmy\b/gi, 'me').replace(/\byou\b/gi, 'ye').replace(/\byour\b/gi, 'yer').replace(/\bis\b/gi, 'be').replace(/\bare\b/gi, 'be').replace(/\bfriend\b/gi, 'matey').replace(/\bmoney\b/gi, 'doubloons').replace(/\byes\b/gi, 'aye').replace(/\bthe\b/gi, 'th’').replace(/ing\b/g, 'in’')} ${['Arrr!', 'Yo ho ho!', 'Shiver me timbers!'][rand(3)]}`],
    ['morse', [], 'Morse code encode/decode', 'text morse <text or .- code>', (t) => {
            if (/^[.\-/\s|]+$/.test(t))
                return t.trim().split(/\s+/).map((c) => (c === '/' || c === '|' ? ' ' : MORSE_BACK[c] ?? '?')).join('').replace(/ {2,}/g, ' ');
            return [...t.toLowerCase()].map((c) => (c === ' ' ? '/' : MORSE[c] ?? '')).filter(Boolean).join(' ');
        }],
    ['rot13', ['rot'], 'ROT13', null, (t) => t.replace(/[a-z]/gi, (c) => String.fromCharCode((c <= 'Z' ? 90 : 122) >= (c = c.charCodeAt(0) + 13) ? c : c - 26))],
    ['caesar', ['shift'], 'Caesar shift, any key', 'text caesar <shift> <text>  (negative shifts back)', (t, _c, a) => { const k = ((num(a[0], 'the shift') % 26) + 26) % 26; return t.slice(a[0].length).trim().replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode(((c.charCodeAt(0) - b + k) % 26) + b); }); }],
    ['atbash', [], 'Atbash cipher', null, (t) => t.replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode(b + 25 - (c.charCodeAt(0) - b)); })],
    ['vigenere', ['vig'], 'Vigenere cipher with a key', 'text vigenere <key> <text> | text vigenere decode <key> <text>', (t, _c, a) => {
            const decode = a[0]?.toLowerCase() === 'decode';
            const key = (decode ? a[1] : a[0])?.toLowerCase().replace(/[^a-z]/g, '');
            if (!key)
                throw new UsageError('Give a key made of letters.');
            const body = t.split(/\s+/).slice(decode ? 2 : 1).join(' ');
            let i = 0;
            return body.replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; const s = key.charCodeAt(i++ % key.length) - 97; return String.fromCharCode(((c.charCodeAt(0) - b + (decode ? 26 - s : s)) % 26) + b); });
        }],
    ['nato', ['phonetic'], 'NATO phonetic alphabet', null, (t) => [...t.toLowerCase()].map((c) => (c === ' ' ? '/' : NATO[c] ?? c)).join(' ')],
    ['braille', [], 'Braille', null, (t) => [...t.toLowerCase()].map((c) => BRAILLE[c] ?? (/\d/.test(c) ? `⠼${BRAILLE['jabcdefghi'[Number(c)]]}` : c)).join('')],
    ['regional', ['letters'], '🇷🇪🇬🇮🇴🇳🇦🇱 letters', null, (t) => [...t.toLowerCase()].map((c) => (/[a-z]/.test(c) ? `${String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 97)}​` : c)).join('')],
    ['spoiler', [], 'Wrap every character in spoiler bars', null, (t) => [...t.slice(0, 300)].map((c) => (/\s/.test(c) ? c : `||${c}||`)).join('')],
    ['clap', [], 'Put 👏 between 👏 words', null, (t) => `${t.split(/\s+/).join(' 👏 ')} 👏`],
    ['spaced', ['spacey'], 's p a c e d  o u t', null, (t) => [...t].join(' ')],
    ['strike', ['strikethrough'], '~~Strikethrough~~', null, (t) => `~~${t}~~`],
    ['underline', [], 'Underline with markdown', null, (t) => `__${t}__`],
    ['bold', [], '**Bold** the text', null, (t) => `**${t}**`],
    ['slugify', ['slug'], 'Make a url-slug', null, (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')],
    ['wordcount', ['wc', 'count'], 'Words, characters, sentences', null, (t) => `**${words(t).length.toLocaleString('en-GB')}** words • **${[...t].length.toLocaleString('en-GB')}** characters (${[...t.replace(/\s/g, '')].length.toLocaleString('en-GB')} without spaces) • **${(t.match(/[.!?]+(\s|$)/g) ?? [1]).length}** sentences • **${lines(t).length}** lines`],
    ['readtime', ['reading'], 'Estimated reading time', null, (t) => { const n = words(t).length; const s = Math.round((n / 238) * 60); return `About **${s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`}** to read (${n.toLocaleString('en-GB')} words at 238 a minute), **${Math.round((n / 130) * 60)} s** to say out loud.`; }],
    ['lines', ['numberlines'], 'Count and number lines', null, (t) => lines(t).map((l, i) => `${String(i + 1).padStart(2, ' ')}. ${l}`).join('\n')],
    ['sortlines', ['sort'], 'Sort lines A-Z / Z-A', 'text sortlines [desc] <line | line | line>', (t, _c, a) => { const desc = a[0]?.toLowerCase() === 'desc'; const l = lines(desc ? t.replace(/^desc\s*/i, '') : t); l.sort((x, y) => x.localeCompare(y, 'en', { sensitivity: 'base', numeric: true })); return (desc ? l.reverse() : l).join('\n'); }],
    ['dedupe', ['unique'], 'Remove duplicate lines', null, (t) => [...new Set(lines(t))].join('\n')],
    ['shuffle', [], 'Shuffle words or lines', null, (t) => { const parts = /\n| \| /.test(t) ? lines(t) : t.split(/\s+/); for (let i = parts.length - 1; i > 0; i -= 1) {
            const j = rand(i + 1);
            [parts[i], parts[j]] = [parts[j], parts[i]];
        } return parts.join(/\n| \| /.test(t) ? '\n' : ' '); }],
    ['repeat', [], 'Repeat text N times', 'text repeat <times> <text>', (t, _c, a) => { const n = Math.min(Math.max(Math.trunc(num(a[0], 'how many times')), 1), 100); return Array(n).fill(t.slice(a[0].length).trim()).join(' '); }],
    ['truncate', ['cut'], 'Cut to N characters with an ellipsis', 'text truncate <length> <text>', (t, _c, a) => { const n = Math.max(Math.trunc(num(a[0], 'the length')), 2); const body = t.slice(a[0].length).trim(); return [...body].length > n ? `${[...body].slice(0, n - 1).join('')}…` : body; }],
    ['wrap', [], 'Hard-wrap at a column', 'text wrap <columns> <text>', (t, _c, a) => { const n = Math.min(Math.max(Math.trunc(num(a[0], 'the column')), 8), 120); const out = []; let line = ''; for (const w of t.slice(a[0].length).trim().split(/\s+/)) {
            if ((`${line} ${w}`).trim().length > n && line) {
                out.push(line);
                line = w;
            }
            else
                line = `${line} ${w}`.trim();
        } out.push(line); return `\`\`\`\n${out.join('\n')}\n\`\`\``; }],
    ['trim', ['squash'], 'Trim and collapse whitespace', null, (t) => t.replace(/\s+/g, ' ').trim()],
    ['stripemoji', ['noemoji'], 'Remove emoji', null, (t) => t.replace(/<a?:\w+:\d+>|\p{Extended_Pictographic}️?(‍\p{Extended_Pictographic}️?)*|[\u{1F1E6}-\u{1F1FF}]/gu, '').replace(/ {2,}/g, ' ').trim()],
    ['extracturls', ['urls', 'links'], 'Pull every link out', null, (t) => (t.match(/https?:\/\/[^\s<>)"']+/gi) ?? ['No links found.']).join('\n')],
    ['extractemails', ['emails'], 'Pull every email out', null, (t) => ([...new Set(t.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? [])].join('\n') || 'No emails found.')],
    ['extractnumbers', ['numbers'], 'Pull every number out', null, (t) => (t.match(/-?\d[\d,]*\.?\d*/g) ?? ['No numbers found.']).join(', ')],
    ['lorem', ['ipsum'], 'Lorem ipsum, N paragraphs', 'text lorem [paragraphs 1-5]', (_t, _c, a) => Array.from({ length: Math.min(Math.max(Math.trunc(Number(a[0])) || 1, 1), 5) }, () => { const w = Array.from({ length: 28 + rand(20) }, () => LOREM[rand(LOREM.length)]).join(' '); return `${cap(w)}.`; }).join('\n\n'), false],
    ['palindrome', ['pal'], 'Is it a palindrome?', null, (t) => { const s = [...t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')]; return s.length && s.join('') === [...s].reverse().join('') ? `${emoji('check2_green')} Yes, it reads the same both ways.` : `${emoji('warn2_amber')} No, it isn’t a palindrome.`; }],
    ['anagram', [], 'Scramble a word, or check if two are anagrams', 'text anagram <word> [other word]', (t, _c, a) => { const norm = (s) => [...s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')].sort().join(''); if (a.length >= 2)
            return norm(a[0]) === norm(a.slice(1).join(' ')) ? `${emoji('check2_green')} Yes, those are anagrams.` : `${emoji('warn2_amber')} No, those aren’t anagrams.`; const c = [...a[0]]; for (let i = c.length - 1; i > 0; i -= 1) {
            const j = rand(i + 1);
            [c[i], c[j]] = [c[j], c[i]];
        } return c.join(''); }],
    ['frequency', ['freq'], 'Letter and word frequency', null, (t) => { const f = (items) => { const m = new Map(); for (const i of items)
            m.set(i, (m.get(i) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ×${v}`).join(' • ') || '–'; }; return `**Letters:** ${f([...t.toLowerCase()].filter((c) => /\p{L}/u.test(c)))}\n**Words:** ${f(words(t.toLowerCase()))}`; }],
    ['acronym', [], 'Make an acronym from words', null, (t) => words(t).filter((w) => !/^(of|the|and|for|a|an|to|in|on)$/i.test(w)).map((w) => w[0].toUpperCase()).join('')],
    ['initials', [], 'Initials of a name', null, (t) => words(t).map((w) => `${w[0].toUpperCase()}.`).join('')],
    ['vowels', ['consonants'], 'Count vowels and consonants', null, (t) => { const l = [...t.toLowerCase()].filter((c) => /[a-z]/.test(c)); const v = l.filter((c) => 'aeiou'.includes(c)).length; return `**${v}** vowels • **${l.length - v}** consonants`; }],
    ['syllables', ['syl'], 'Count syllables', null, (t) => `**${words(t).reduce((n, w) => n + syllables(w), 0)}** syllables in ${words(t).length} word${words(t).length === 1 ? '' : 's'}`],
    ['flesch', ['readability'], 'Reading-ease score', null, (t) => { const w = words(t); const s = (t.match(/[.!?]+(\s|$)/g) ?? [1]).length; if (!w.length)
            throw new UsageError('Give some text.'); const score = 206.835 - 1.015 * (w.length / s) - 84.6 * (w.reduce((n, x) => n + syllables(x), 0) / w.length); const band = score >= 90 ? 'very easy' : score >= 70 ? 'easy' : score >= 50 ? 'fairly hard' : score >= 30 ? 'hard' : 'very hard'; return `Flesch reading ease **${score.toFixed(1)}**: ${band}.`; }],
    ['sentiment', ['mood'], 'Positive/neutral/negative score', null, (t) => { const w = words(t.toLowerCase()); const p = w.filter((x) => POS.has(x)).length; const n = w.filter((x) => NEG.has(x)).length; return `${p === n ? 'Neutral' : p > n ? 'Positive' : 'Negative'} • **${p}** positive and **${n}** negative word${p + n === 1 ? '' : 's'}\n-# A tiny word list, so it misses sarcasm and anything it doesn’t know.`; }],
    ['typo', ['typos'], 'Add realistic typos', null, (t) => [...t].map((c, i, a) => (/\p{L}/u.test(c) && /\p{L}/u.test(a[i + 1] ?? '') && rand(9) === 0 ? a[i + 1] + (a[i + 1] = c, '') : c)).join('')],
    ['emojify', [], 'Replace words with emoji', null, (t) => t.replace(/\p{L}+/gu, (w) => EMOJI_WORDS[w.toLowerCase()] ?? w)],
    ['numbertowords', ['n2w', 'spell'], '123 to "one hundred twenty-three"', null, (t) => { const n = Number(t.replace(/,/g, '')); if (!Number.isInteger(n) || Math.abs(n) > 9.99e14)
            throw new UsageError('Give a whole number up to 999 trillion.'); return toWords(n); }],
    ['wordstonumber', ['w2n'], '"forty two" to 42', null, (t) => fromWords(t).toLocaleString('en-GB')],
    ['reversewords', ['revwords'], 'Reverse the word order', null, (t) => t.split(/\s+/).reverse().join(' ')],
    ['unicode', ['codepoints'], 'Show codepoints of each character', null, (t) => [...t.slice(0, 60)].map((c) => `\`${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}\``).join(' ')],
    ['hexdump', ['hex'], 'Hex dump of text', null, (t) => { const b = Buffer.from(t); const out = []; for (let i = 0; i < Math.min(b.length, 256); i += 16) {
            const c = b.subarray(i, i + 16);
            out.push(`${i.toString(16).padStart(4, '0')}  ${[...c].map((x) => x.toString(16).padStart(2, '0')).join(' ').padEnd(47)}  ${[...c].map((x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : '.')).join('')}`);
        } return `\`\`\`\n${out.join('\n')}\n\`\`\``; }],
    ['binarytext', ['binary'], 'Text to 8-bit binary (and back)', null, (t) => /^[01\s]+$/.test(t) && t.replace(/\s/g, '').length % 8 === 0 ? Buffer.from(t.replace(/\s/g, '').match(/.{8}/g).map((b) => Number.parseInt(b, 2))).toString('utf8') : [...Buffer.from(t)].map((b) => b.toString(2).padStart(8, '0')).join(' ')],
    ['tally', [], 'Tally mark counter', 'text tally <number>', (t) => { const n = Math.trunc(num(t, 'the number')); if (n < 0 || n > 500)
            throw new UsageError('Give a number from 0 to 500.'); return `${'𝍸'.repeat(Math.floor(n / 5))}${'𝍷'.repeat(n % 5)}` || '0'; }],
    ['diff', ['compare', 'difference'], 'Show what changed between two texts', 'text diff <old text> | <new text>  (or reply to a message holding both, split by a line with ---)', (t) => {
            const parts = t.split(/\s\|\s|\n-{3,}\n/);
            if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim())
                throw new UsageError('Give the old and new text with a | between them, like: text diff the cat sat | the dog sat');
            const lines = parts[0].includes('\n') || parts[1].includes('\n');
            const a = lines ? parts[0].split('\n') : parts[0].trim().split(/\s+/);
            const b = lines ? parts[1].split('\n') : parts[1].trim().split(/\s+/);
            if (a.length > 300 || b.length > 300)
                throw new UsageError('That is too long to compare (300 lines or words at most each).');
            const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
            for (let i = a.length - 1; i >= 0; i -= 1)
                for (let j = b.length - 1; j >= 0; j -= 1)
                    L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
            const out = [];
            let i = 0;
            let j = 0;
            let added = 0;
            let removed = 0;
            while (i < a.length && j < b.length) {
                if (a[i] === b[j]) {
                    out.push(`  ${a[i]}`);
                    i += 1;
                    j += 1;
                }
                else if (L[i + 1][j] >= L[i][j + 1]) {
                    out.push(`- ${a[i]}`);
                    removed += 1;
                    i += 1;
                }
                else {
                    out.push(`+ ${b[j]}`);
                    added += 1;
                    j += 1;
                }
            }
            for (; i < a.length; i += 1) {
                out.push(`- ${a[i]}`);
                removed += 1;
            }
            for (; j < b.length; j += 1) {
                out.push(`+ ${b[j]}`);
                added += 1;
            }
            if (!added && !removed)
                return `${emoji('check2_green')} **No difference.** The two texts match.`;
            return `${emoji('search_blue')} **${added} added, ${removed} removed** (${lines ? 'by line' : 'by word'})\n\`\`\`diff\n${out.join('\n').replace(/`{3}/g, '``\u200b`')}\n\`\`\``;
        }],
    ['regex', ['regexp', 'retest'], 'Test a regular expression against text', 'text regex /pattern/flags | text to test', (t) => {
        const m = /^\/((?:\\.|[^/\\\n])+)\/([a-z]*)\s*\|\s*([\s\S]*)$/.exec(t.trim());
        if (!m)
            throw new UsageError('Format: text regex /pattern/flags | text to test. Example: text regex /\\d+/g | room 12 and 408');
        const [, pattern, flags, subject] = m;
        if (!/^[gimsuy]*$/.test(flags) || new Set(flags).size !== flags.length)
            throw new UsageError('Flags can be g, i, m, s, u and y, each once.');
        if (pattern.length > 200 || subject.length > 1000)
            throw new UsageError('Keep the pattern under 200 characters and the text under 1,000.');
        let found;
        try {
            const sandbox = vm.createContext({ pattern, flags: flags.includes('g') ? flags : `${flags}g`, subject, out: '' });
            vm.runInContext('const re = new RegExp(pattern, flags); const res = []; let m; while (res.length < 25 && (m = re.exec(subject))) { res.push({ i: m.index, t: m[0], g: Array.from(m).slice(1).map((x) => (x === undefined ? null : String(x))), n: m.groups ? JSON.parse(JSON.stringify(m.groups)) : null }); if (m[0] === "") re.lastIndex += 1; } out = JSON.stringify(res);', sandbox, { timeout: 250 });
            found = JSON.parse(sandbox.out);
        }
        catch (e) {
            if (/timed out/i.test(e.message))
                throw new UsageError('That pattern took too long to run. It may backtrack badly, so try a simpler one.');
            throw new UsageError(`That isn’t a valid pattern: ${String(e.message).replace(/^Invalid regular expression: /, '').slice(0, 150)}`);
        }
        const show = (x) => JSON.stringify(x.length > 60 ? `${x.slice(0, 59)}…` : x).replace(/`/g, "'");
        if (!found.length)
            return `${emoji('warn2_amber')} **No match.** /${pattern.replace(/`/g, "'")}/${flags} found nothing in ${subject.length} characters.`;
        const lines = found.map((r, i) => `${i + 1}. ${show(r.t)} at position ${r.i}${r.g.length ? `\n   groups: ${r.g.map((g) => (g === null ? 'none' : show(g))).join(', ')}` : ''}${r.n && Object.keys(r.n).length ? `\n   named: ${Object.entries(r.n).map(([k, v]) => `${k}=${v === null ? 'none' : show(String(v))}`).join(', ')}` : ''}`);
        return `${emoji('check2_green')} **${found.length}${found.length === 25 ? '+' : ''} match${found.length === 1 ? '' : 'es'}**\n${lines.join('\n')}\n-# Searched the whole text, whether or not you added the g flag. Runs in a time-limited sandbox.`;
    }],
    ['charinfo', ['char', 'codepoint', 'unicodeinfo'], 'Code point, encodings and category of characters', 'text charinfo <characters>', (t) => {
        const chars = [...t.replace(/\s+/g, ' ').trim()].slice(0, 8);
        const CATS = [['Lu', 'uppercase letter'], ['Ll', 'lowercase letter'], ['Lt', 'titlecase letter'], ['Lm', 'modifier letter'], ['Lo', 'other letter'], ['Mn', 'nonspacing mark'], ['Mc', 'spacing mark'], ['Me', 'enclosing mark'], ['Nd', 'decimal digit'], ['Nl', 'letter number'], ['No', 'other number'], ['Pc', 'connector punctuation'], ['Pd', 'dash'], ['Ps', 'opening bracket'], ['Pe', 'closing bracket'], ['Pi', 'opening quote'], ['Pf', 'closing quote'], ['Po', 'other punctuation'], ['Sm', 'maths symbol'], ['Sc', 'currency symbol'], ['Sk', 'modifier symbol'], ['So', 'other symbol'], ['Zs', 'space'], ['Zl', 'line separator'], ['Zp', 'paragraph separator'], ['Cc', 'control character'], ['Cf', 'format character'], ['Co', 'private use']];
        const SCRIPTS = ['Latin', 'Greek', 'Cyrillic', 'Armenian', 'Hebrew', 'Arabic', 'Devanagari', 'Bengali', 'Thai', 'Georgian', 'Hangul', 'Hiragana', 'Katakana', 'Han', 'Common', 'Inherited'];
        return `${emoji('search_blue')} **${chars.length === 1 ? 'Character info' : `Info for ${chars.length} characters`}**\n${chars.map((ch) => {
            const cp = ch.codePointAt(0);
            const cat = CATS.find(([p]) => new RegExp(`^\\p{${p}}$`, 'u').test(ch));
            const script = SCRIPTS.find((s) => new RegExp(`^\\p{Script=${s}}$`, 'u').test(ch));
            const hex = cp.toString(16).toUpperCase();
            const printable = cat && !/^(Cc|Cf|Co|Zl|Zp)$/.test(cat[0]);
            return `${printable ? `**${ch}**` : '**(not printable)**'} U+${hex.padStart(4, '0')} • decimal ${cp} • ${cat ? `${cat[1]} (${cat[0]})` : 'unassigned'}${script ? ` • ${script}` : ''}\nUTF-8 ${[...Buffer.from(ch)].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')} • UTF-16 ${Array.from({ length: ch.length }, (_, i) => ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join(' ')} • \`\\u{${hex}}\` • \`&#x${hex};\``;
        }).join('\n')}${[...t.trim()].length > 8 ? '\n-# Showing the first 8 characters.' : ''}`;
    }],
];
const subcommands = {};
for (const [name, aliases, description, usage, fn, needsText = true] of TOOLS) {
    subcommands[name] = {
        name, aliases, module: 'Utility', description,
        usage: usage ?? `text ${name} <text>`,
        examples: [`text ${name} Hello world`],
        execute: async (ctx) => {
            const text = await input(ctx);
            if (needsText && !text)
                throw new UsageError(`Give some text, or reply to a message. Usage: ${usage ?? `text ${name} <text>`}`);
            const result = fn(text, ctx, ctx.args);
            if (!String(result).trim())
                throw new UsageError('Nothing came out of that. Check the text and try again.');
            return ctx.reply(safe(result));
        },
    };
}
export const text = defineCommand({
    name: 'text',
    aliases: ['txt'],
    module: 'Utility',
    description: 'Change, count, clean and encode text',
    cooldown: { uses: 6, windowMs: 20_000, scope: 'user' },
    subcommands,
});
export const TEXT_TOOLS = TOOLS;
