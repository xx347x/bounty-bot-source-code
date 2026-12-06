/**
 * Font: Unicode alphabets and decorations for names, bios and statuses.
 *
 *   ,font style fraktur Hello      → ℌ𝔢𝔩𝔩𝔬
 *   ,font decor flourish Hello     → ꧁ Hello ꧂
 *
 * The everyday ones (bold, cursive, bubble, small caps, upside down…) live in `,text`; these are the rest
 * of Unicode's letter sets. Give the text after the command, or reply to a message.
 */
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';

const A = 65, a = 97;
/** Letters from two runs of code points (capitals, small), with Unicode's holes filled from elsewhere. */
const alphabet = (upper, lower, digits = null, holes = {}) => (t) => [...t].map((c) => {
    if (holes[c])
        return holes[c];
    const p = c.codePointAt(0);
    if (p >= A && p < A + 26 && upper !== null)
        return String.fromCodePoint(upper + p - A);
    if (p >= a && p < a + 26 && lower !== null)
        return String.fromCodePoint(lower + p - a);
    if (p >= 48 && p < 58 && digits !== null)
        return String.fromCodePoint(digits + p - 48);
    return c;
}).join('');
const upperOnly = (base) => (t) => alphabet(base, null)(t.toUpperCase());
const combine = (mark) => (t) => [...t].map((c) => (/\s/.test(c) ? c : c + mark)).join('');
const charMap = (map) => (t) => [...t].map((c) => map[c] ?? map[c.toLowerCase()] ?? c).join('');

const SUP = Object.fromEntries([...'abcdefghijklmnoprstuvwxyz0123456789+-=()'].map((c, i) => [c, [...'ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾'][i]]));
const SUB = Object.fromEntries([...'aehijklmnoprstuvx0123456789+-=()'].map((c, i) => [c, [...'ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎'][i]]));
const circledDigits = { 0: '⓪', ...Object.fromEntries([...'123456789'].map((d, i) => [d, String.fromCodePoint(0x2460 + i)])) };

const STYLES = [
    ['italic', 'Serif italic', alphabet(0x1D434, 0x1D44E, null, { h: 'ℎ' })],
    ['bolditalic', 'Serif bold italic', alphabet(0x1D468, 0x1D482)],
    ['script', 'Script (thin)', alphabet(0x1D49C, 0x1D4B6, null, { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' })],
    ['boldscript', 'Script (bold)', alphabet(0x1D4D0, 0x1D4EA)],
    ['fraktur', 'Fraktur', alphabet(0x1D504, 0x1D51E, null, { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' })],
    ['boldfraktur', 'Bold fraktur', alphabet(0x1D56C, 0x1D586)],
    ['sans', 'Sans-serif', alphabet(0x1D5A0, 0x1D5BA, 0x1D7E2)],
    ['sansbold', 'Sans-serif bold', alphabet(0x1D5D4, 0x1D5EE, 0x1D7EC)],
    ['sansitalic', 'Sans-serif italic', alphabet(0x1D608, 0x1D622)],
    ['sansbolditalic', 'Sans-serif bold italic', alphabet(0x1D63C, 0x1D656)],
    ['fullwidth', 'Ｆｕｌｌｗｉｄｔｈ', (t) => [...t].map((c) => (c === ' ' ? '　' : c.charCodeAt(0) >= 33 && c.charCodeAt(0) <= 126 ? String.fromCharCode(c.charCodeAt(0) + 0xFEE0) : c)).join('')],
    ['circled', 'Ⓒⓘⓡⓒⓛⓔⓓ', (t) => charMap(circledDigits)(alphabet(0x24B6, 0x24D0)(t))],
    ['negcircled', 'Negative circled capitals', upperOnly(0x1F150)],
    ['squared', 'Squared capitals', upperOnly(0x1F130)],
    ['negsquared', 'Negative squared capitals', upperOnly(0x1F170)],
    ['parenthesized', '⒫⒜⒭⒠⒩⒯⒣⒠⒮⒤⒵⒠⒟', alphabet(0x1F110, 0x249C)],
    ['superscript', 'ˢᵘᵖᵉʳˢᶜʳⁱᵖᵗ (small letters above)', charMap(SUP)],
    ['subscript', 'Subscript (letters that have one)', charMap(SUB)],
    ['slash', 'S̸l̸a̸s̸h̸e̸d̸ through', combine('̸')],
    ['cross', 'Short slash through', combine('̷')],
    ['doubleunderline', 'Double underline', combine('̳')],
    ['overline', 'Line over the top', combine('̅')],
    ['wavy', 'Wavy line under', combine('̰')],
    ['dotted', 'Dot under each letter', combine('̣')],
    ['xabove', 'An x over each letter', combine('̽')],
];

const DECOR = [
    ['sparkle', '✧･ﾟ: *✧ text ✧*:･ﾟ✧', (t) => `✧･ﾟ: *✧･ﾟ:* ${t} *:･ﾟ✧*:･ﾟ✧`],
    ['flourish', '꧁ text ꧂', (t) => `꧁ ${t} ꧂`],
    ['lenticular', '【text】', (t) => `【${t}】`],
    ['corner', '「text」', (t) => `「${t}」`],
    ['doublecorner', '『text』', (t) => `『${t}』`],
    ['angle', '《text》', (t) => `《${t}》`],
    ['star', '★彡 text 彡★', (t) => `★彡 ${t} 彡★`],
    ['arrows', '»»—— text ——««', (t) => `»»—— ${t} ——««`],
    ['hearts', '♡ text ♡', (t) => `♡ ${t} ♡`],
    ['flowers', '✿ text ✿', (t) => `✿ ${t} ✿`],
    ['music', '♪ text ♪', (t) => `♪♫ ${t} ♫♪`],
    ['dots', '•°•°• text •°•°•', (t) => `•°•°• ${t} •°•°•`],
    ['wave', '〰 text 〰', (t) => `〰〰 ${t} 〰〰`],
    ['crown', '♛ text ♛', (t) => `♛ ${t} ♛`],
    ['bracket', '⟦text⟧', (t) => `⟦${t}⟧`],
    ['clouds', '☁︎ text ☁︎', (t) => `☁︎ ${t} ☁︎`],
];

async function textOf(ctx) {
    const typed = ctx.args.join(' ').trim();
    if (typed)
        return typed;
    const id = ctx.message?.reference?.messageId;
    const replied = id ? await ctx.channel?.messages?.fetch?.(id).catch(() => null) : null;
    return replied?.content ?? '';
}
const safe = (s) => String(s).replace(/@/g, '@​').slice(0, 1900);

const build = (group, list) => Object.fromEntries(list.map(([name, description, fn]) => [name, {
    name, module: 'Utility', dmSafe: true, description,
    usage: `font ${group} ${name} <text>`,
    examples: [`font ${group} ${name} Hello world`],
    execute: async (ctx) => {
        const text = await textOf(ctx);
        if (!text)
            throw new UsageError('Give some text, or reply to a message.', `Example: \`font ${group} ${name} Hello\``);
        if (text.length > 500)
            throw new UsageError('Keep it under 500 characters.');
        return ctx.reply(safe(fn(text)));
    },
}]));

export const font = defineCommand({
    name: 'font',
    aliases: ['fonts', 'fancy'],
    module: 'Utility',
    dmSafe: true,
    description: 'Unicode fonts and decorations for names, bios and statuses',
    cooldown: { uses: 8, windowMs: 20_000, scope: 'user' },
    subcommands: {
        style: { name: 'style', module: 'Utility', description: 'Letter styles: fraktur, script, sans, fullwidth, circled…', subcommands: build('style', STYLES) },
        decor: { name: 'decor', module: 'Utility', description: 'Frames and decorations around text', subcommands: build('decor', DECOR) },
    },
});
