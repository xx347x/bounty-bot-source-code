/**
 * More fun commands.
 *
 * All DM-safe and all stateless. They live under the `fun` parent because
 * Discord caps an application at 100 top-level slash commands and we are at
 * that ceiling.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } from 'discord.js';
import { defineCommand, parseDuration } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji as faIcon, lazyEmoji, reaction } from '../../../core/emoji.js';
/**
 * A locked-down mathjs instance. The full library can define variables and
 * call functions that are not safe to expose to arbitrary input, so the
 * dangerous entry points are removed outright.
 */
/**
 * mathjs is loaded on first use, not at import time.
 *
 * A top-level import of a heavy optional dependency means that if it is ever
 * missing from node_modules — a stale install on the host, say — the whole
 * bot fails to start with ERR_MODULE_NOT_FOUND. Loading it lazily turns that
 * into one command reporting a problem instead of an outage.
 */
let mathReady = null;
function loadMath() {
    mathReady ??= (async () => {
        const { create, all } = await import('mathjs');
        const math = create(all, { number: 'number' });
        // Keep the real evaluator before locking the dangerous entry points away.
        const evaluate = math.evaluate.bind(math);
        const format = math.format.bind(math);
        math.import({
            import: function () { throw new Error('disabled'); },
            createUnit: function () { throw new Error('disabled'); },
            evaluate: function () { throw new Error('disabled'); },
            parse: function () { throw new Error('disabled'); },
            simplify: function () { throw new Error('disabled'); },
            derivative: function () { throw new Error('disabled'); },
        }, { override: true });
        return { evaluate, format };
    })();
    return mathReady;
}
const pick = (list) => list[Math.floor(Math.random() * list.length)];
export const extras = [
    defineCommand({
        name: 'math',
        aliases: ['calc', 'solve'],
        module: 'Fun',
        dmSafe: true,
        description: 'Work out an equation',
        usage: 'math <expression>',
        examples: ['math 45 * (3 + 2)', 'math sqrt(144) + 10%', 'math 5 km to miles'],
        execute: async (ctx) => {
            const expression = ctx.rest();
            if (!expression)
                throw new UsageError('Give something to work out.', 'Like `math 45 * (3 + 2)`.');
            if (expression.length > 200)
                throw new UsageError('Keep it under 200 characters.');
            const { evaluate, format } = await loadMath().catch(() => {
                throw new UsageError('The maths engine is not installed on this instance.');
            });
            let result;
            try {
                // Timeboxed by length rather than a real timeout: mathjs is
                // synchronous, so the only guard that works is refusing huge input.
                result = evaluate(expression);
            }
            catch {
                throw new UsageError('That is not something I can work out.', 'Check the brackets and operators.');
            }
            if (result === undefined || typeof result === 'function') {
                throw new UsageError('That did not produce an answer.');
            }
            const answer = format(result, { precision: 12 });
            return ctx.say(`\`${expression}\` = **${answer}**`);
        },
    }),
    defineCommand({
        name: 'button',
        aliases: ['link'],
        module: 'Fun',
        dmSafe: true,
        description: 'Make a button that links somewhere',
        usage: 'button <label> <url>',
        examples: ['button Join us https://discord.gg/bounty'],
        execute: async (ctx) => {
            const url = ctx.args.find((a) => /^https?:\/\/\S+$/i.test(a));
            const label = ctx.args.filter((a) => a !== url).join(' ').trim();
            if (!url || !label)
                throw new UsageError('Give a label then a link.', 'Like `button Join https://discord.gg/bounty`.');
            return ctx.send({
                content: `**${label.slice(0, 60)}**`,
                components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label.slice(0, 40)).setURL(url))],
            });
        },
    }),
    defineCommand({
        name: 'binary',
        module: 'Fun',
        dmSafe: true,
        description: 'Text to binary, or binary back to text',
        usage: 'binary <text or 01010>',
        execute: async (ctx) => {
            const input = ctx.rest();
            if (!input)
                throw new UsageError('Give text, or binary to decode.');
            // All ones, zeroes and spaces means they want it decoded.
            if (/^[01\s]+$/.test(input)) {
                const text = input.trim().split(/\s+/)
                    .map((b) => String.fromCharCode(Number.parseInt(b, 2))).join('');
                return ctx.say(text.slice(0, 1900) || 'That did not decode to anything.');
            }
            const bits = [...input.slice(0, 200)]
                .map((c) => c.charCodeAt(0).toString(2).padStart(8, '0')).join(' ');
            return ctx.say(bits.slice(0, 1900));
        },
    }),
    defineCommand({
        name: 'morse',
        module: 'Fun',
        dmSafe: true,
        description: 'Text to morse code and back',
        usage: 'morse <text or code>',
        execute: async (ctx) => {
            const TABLE = {
                a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....',
                i: '..', j: '.---', k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.',
                q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-',
                y: '-.--', z: '--..', '0': '-----', '1': '.----', '2': '..---', '3': '...--',
                '4': '....-', '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.',
            };
            const input = ctx.rest();
            if (!input)
                throw new UsageError('Give text, or morse to decode.');
            if (/^[.\-\s/]+$/.test(input)) {
                const back = Object.fromEntries(Object.entries(TABLE).map(([k, v]) => [v, k]));
                const text = input.trim().split(/\s*\/\s*|\s{2,}/).map((word) => word.trim().split(/\s+/).map((c) => back[c] ?? '').join('')).join(' ');
                return ctx.say(text.slice(0, 1900) || 'That did not decode.');
            }
            const code = [...input.toLowerCase().slice(0, 200)]
                .map((c) => (c === ' ' ? '/' : TABLE[c] ?? '')).filter(Boolean).join(' ');
            return ctx.say(code.slice(0, 1900) || 'Nothing there to convert.');
        },
    }),
    defineCommand({
        name: 'clap',
        module: 'Fun',
        dmSafe: true,
        description: '👏 Put 👏 claps 👏 between 👏 words',
        usage: 'clap <text>',
        execute: async (ctx) => {
            const text = ctx.rest();
            if (!text)
                throw new UsageError('Give some text.');
            return ctx.say(text.split(/\s+/).join(` ${faIcon('clap')} `).slice(0, 1900));
        },
    }),
    defineCommand({
        name: 'owo',
        aliases: ['owoify', 'uwu'],
        module: 'Fun',
        dmSafe: true,
        description: 'Owoify some text, regrettably',
        usage: 'owo <text>',
        execute: async (ctx) => {
            const text = ctx.rest();
            if (!text)
                throw new UsageError('Give some text.');
            const out = text.replace(/[rl]/g, 'w').replace(/[RL]/g, 'W')
                .replace(/n([aeiou])/gi, 'ny$1')
                .replace(/ove/g, 'uv') + ` ${pick(['owo', 'uwu', '>w<', '^w^'])}`;
            return ctx.say(out.slice(0, 1900));
        },
    }),
    defineCommand({
        name: 'password',
        aliases: ['genpass'],
        module: 'Fun',
        dmSafe: true,
        description: 'Generate a strong password',
        usage: 'password [length]',
        execute: async (ctx) => {
            const length = Math.min(Math.max(Number.parseInt(ctx.args[0] ?? '20', 10) || 20, 8), 72);
            const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+';
            // crypto, not Math.random — a password worth generating is worth
            // generating properly.
            const bytes = new Uint32Array(length);
            globalThis.crypto.getRandomValues(bytes);
            const out = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
            // Sent privately: a password in a public channel is not a password.
            await ctx.author.send(`Here is your password:\n||\`${out}\`||`).catch(() => null);
            return ctx.say('Sent it to your DMs. If nothing arrived, your DMs are closed.');
        },
    }),
    defineCommand({
        name: 'roast',
        module: 'Fun',
        dmSafe: true,
        description: 'A gentle roast, nothing cruel',
        usage: 'roast [user]',
        execute: async (ctx) => {
            const user = await ctx.resolveUser(0);
            const lines = [
                'types like the keyboard owes them money',
                'has the strategic instincts of a traffic cone',
                'once lost an argument to an away message',
                'brings a spoon to a knife fight and still wins somehow',
                'has never once picked the right queue',
                'reads the instructions after, every time',
            ];
            return ctx.say(`${user} ${pick(lines)}.`);
        },
    }),
    defineCommand({
        name: 'compliment',
        aliases: ['nice'],
        module: 'Fun',
        dmSafe: true,
        description: 'Say something kind',
        usage: 'compliment [user]',
        execute: async (ctx) => {
            const user = await ctx.resolveUser(0);
            const lines = [
                'makes a room easier to be in',
                'is the reason someone had a better week',
                'notices the things everyone else walks past',
                'is genuinely good at the hard, boring part',
                'gives advice worth actually taking',
            ];
            return ctx.say(`${user} ${pick(lines)}.`);
        },
    }),
    defineCommand({
        name: 'wouldyourather',
        publicReply: true,
        aliases: ['wyr'],
        module: 'Fun',
        dmSafe: true,
        description: 'An impossible choice',
        execute: async (ctx) => {
            const pairs = [
                ['always have slightly damp socks', 'always hear a fly you cannot find'],
                ['lose every argument you are right about', 'win every argument you are wrong about'],
                ['have unlimited money but no taste', 'perfect taste and no money'],
                ['be famous for something embarrassing', 'unknown for something brilliant'],
                ['only ever whisper', 'only ever shout'],
            ];
            const [a, b] = pick(pairs);
            const message = await ctx.say(`**Would you rather…**\n${faIcon('opt_a')} ${a}\n${faIcon('opt_b')} ${b}`);
            await message.react(reaction('opt_a')).catch(() => undefined);
            await message.react(reaction('opt_b')).catch(() => undefined);
            return message;
        },
    }),
    defineCommand({
        name: 'ascii',
        module: 'Fun',
        dmSafe: true,
        description: 'Big blocky letters',
        usage: 'ascii <text>',
        execute: async (ctx) => {
            const text = ctx.rest().toUpperCase().slice(0, 10);
            if (!text)
                throw new UsageError('Give up to ten characters.');
            // A compact 5-row font, enough for letters and numbers.
            const GLYPHS = {
                A: ['█▀█', '█▀█', '▀ ▀'], B: ['█▀▄', '█▀▄', '▀▀ '], C: ['█▀▀', '█  ', '▀▀▀'],
                D: ['█▀▄', '█ █', '▀▀ '], E: ['█▀▀', '█▀ ', '▀▀▀'], F: ['█▀▀', '█▀ ', '▀  '],
                G: ['█▀▀', '█ █', '▀▀▀'], H: ['█ █', '█▀█', '▀ ▀'], I: ['█', '█', '▀'],
                J: ['  █', '  █', '▀▀ '], K: ['█ █', '█▀▄', '▀ ▀'], L: ['█  ', '█  ', '▀▀▀'],
                M: ['█▄█', '█ █', '▀ ▀'], N: ['█▄ █', '█ ▀█', '▀  ▀'], O: ['█▀█', '█ █', '▀▀▀'],
                P: ['█▀█', '█▀▀', '▀  '], Q: ['█▀█', '█ █', '▀▀▄'], R: ['█▀█', '█▀▄', '▀ ▀'],
                S: ['█▀▀', '▀▀█', '▀▀▀'], T: ['▀█▀', ' █ ', ' ▀ '], U: ['█ █', '█ █', '▀▀▀'],
                V: ['█ █', '█ █', ' ▀ '], W: ['█ █', '█▄█', '▀ ▀'], X: ['▀▄▀', '▄▀▄', '▀ ▀'],
                Y: ['█ █', ' █ ', ' ▀ '], Z: ['▀▀█', '▄▀ ', '▀▀▀'], ' ': ['  ', '  ', '  '],
            };
            const rows = ['', '', ''];
            for (const ch of text) {
                const glyph = GLYPHS[ch] ?? GLYPHS[' '];
                for (let i = 0; i < 3; i += 1)
                    rows[i] += `${glyph[i]} `;
            }
            return ctx.say('```\n' + rows.join('\n').slice(0, 1900) + '\n```');
        },
    }),
];
//# sourceMappingURL=extras.js.map