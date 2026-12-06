/**
 * Translation and timezones.
 *
 * Translation goes through Google's public translate endpoint, which needs no
 * key. Timezones are computed locally with Intl, so there is no API to fail.
 */
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UpstreamError, UsageError } from '../../../core/errors.js';
import { divider, statBlock, statPlain, PALETTE } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
const LANGUAGES = {
    en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian',
    pt: 'Portuguese', ru: 'Russian', ja: 'Japanese', ko: 'Korean', zh: 'Chinese',
    ar: 'Arabic', hi: 'Hindi', nl: 'Dutch', pl: 'Polish', tr: 'Turkish',
    sv: 'Swedish', da: 'Danish', no: 'Norwegian', fi: 'Finnish', el: 'Greek',
    he: 'Hebrew', th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', cs: 'Czech',
    uk: 'Ukrainian', ro: 'Romanian', hu: 'Hungarian', ms: 'Malay', fa: 'Persian',
};
export const translate = defineCommand({
    name: 'translate',
    aliases: ['tr', 'trans'],
    module: 'Utility',
    dmSafe: true,
    description: 'Translate text, or reply to a message to translate it',
    usage: 'translate [language] <text>',
    examples: ['translate spanish hello there', 'translate (replying to a message)'],
    cooldown: { uses: 5, windowMs: 12_000 },
    execute: async (ctx) => {
        let text = ctx.rest();
        let target = 'en';
        // A leading language name or code sets the target.
        const first = ctx.args[0]?.toLowerCase();
        if (first) {
            const byCode = LANGUAGES[first] ? first : undefined;
            const byName = Object.entries(LANGUAGES)
                .find(([, name]) => name.toLowerCase() === first)?.[0];
            if (byCode ?? byName) {
                target = (byCode ?? byName);
                text = ctx.rest(1);
            }
        }
        // Replying is the easiest route, so it wins when there is no text.
        const ref = ctx.message?.reference?.messageId;
        if (!text && ref) {
            const replied = await ctx.channel.messages.fetch(ref).catch(() => null);
            text = replied?.content ?? '';
        }
        if (!text) {
            throw new UsageError('Give something to translate, or reply to a message.', 'Set the language first if you want one: `translate spanish hello`.');
        }
        if (text.length > 1500)
            throw new UsageError('Keep it under 1500 characters.');
        const url = 'https://translate.googleapis.com/translate_a/single'
            + `?client=gtx&sl=auto&tl=${target}&dt=t&q=${encodeURIComponent(text)}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(9000) }).catch(() => null);
        if (!response?.ok)
            throw new UpstreamError('The translator did not respond.');
        // Shape is [[[translated, original, ...], ...], null, detectedLanguage]
        const body = await response.json().catch(() => null);
        const translated = body?.[0]?.map((part) => part[0]).join('') ?? '';
        const detected = body?.[2] ?? 'auto';
        if (!translated)
            throw new UpstreamError('Nothing came back from the translator.');
        return ctx.send({
            color: PALETTE.tintSocial,
            description: statBlock(`## ${emoji('globe')}  Translation`, `> ${text.slice(0, 400).replace(/\n/g, '\n> ')}`, divider(26), translated.slice(0, 1800)),
            footer: `${LANGUAGES[detected] ?? detected} → ${LANGUAGES[target] ?? target}`,
        });
    },
    subcommands: {
        languages: {
            name: 'languages', aliases: ['list', 'langs'], module: 'Utility', dmSafe: true,
            description: 'Every language you can translate into',
            execute: async (ctx) => ctx.send({
                description: statBlock(`## ${emoji('globe')}  Languages`, divider(26), Object.entries(LANGUAGES).map(([code, name]) => `\`${code}\` ${name}`).join(' · ')),
                footer: 'Use the name or the code',
            }),
        },
    },
});
/* ------------------------------------------------------------ timezone */
/** Lives under `/tools time` (see tools.js); `,timezone`, `,tz` and `,time` still work. */
const timezone = defineCommand({
    name: 'time',
    aliases: ['timezone', 'tz', 'zone'],
    module: 'Utility',
    dmSafe: true,
    description: 'The time somewhere, and what that means locally',
    usage: 'tools time <place or zone>',
    examples: ['timezone tokyo', 'timezone Europe/London'],
    execute: async (ctx) => {
        const query = ctx.rest().trim();
        if (!query)
            throw new UsageError('Give a city or a zone.', 'Like `timezone tokyo` or `timezone Europe/London`.');
        // Match against the runtime's own zone list, so there is no API to fail.
        const zones = Intl
            .supportedValuesOf?.('timeZone') ?? [];
        const needle = query.toLowerCase().replace(/\s+/g, '_');
        const zone = zones.find((z) => z.toLowerCase() === needle)
            ?? zones.find((z) => z.toLowerCase().endsWith(`/${needle}`))
            ?? zones.find((z) => z.toLowerCase().includes(needle));
        if (!zone)
            throw new NotFoundError(`No timezone matching \`${query.slice(0, 40)}\`.`);
        const now = new Date();
        const time = new Intl.DateTimeFormat('en-GB', {
            timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: true,
        }).format(now);
        const date = new Intl.DateTimeFormat('en-GB', {
            timeZone: zone, weekday: 'long', day: 'numeric', month: 'long',
        }).format(now);
        // Offset, worked out by comparing the same instant in both zones.
        const local = new Date(now.toLocaleString('en-US', { timeZone: 'UTC' }));
        const there = new Date(now.toLocaleString('en-US', { timeZone: zone }));
        const offsetHours = Math.round((there.getTime() - local.getTime()) / 3_600_000);
        const offset = `UTC${offsetHours >= 0 ? '+' : ''}${offsetHours}`;
        const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: 'numeric', hour12: false }).format(now));
        const partOfDay = hour < 5 ? `${emoji('clock')} the middle of the night`
            : hour < 12 ? `${emoji('sparkle2')} morning`
                : hour < 18 ? `${emoji('globe')} afternoon`
                    : hour < 22 ? `${emoji('fire')} evening` : `${emoji('clock')} late night`;
        return ctx.send({
            color: PALETTE.tintSocial,
            description: statBlock(`## ${emoji('clock')}  ${time}`, `> ${date} · it is ${partOfDay} there`, divider(26), statPlain(emoji('globe'), 'Zone', `\`${zone}\``), statPlain(emoji('chart'), 'Offset', `\`${offset}\``), statPlain(emoji('calendar'), 'Your time', `<t:${Math.floor(now.getTime() / 1000)}:t>`)),
        });
    },
});
/** Exported inside an object so the loader does not also register it at the top level. */
export const timeTools = { timezone };
//# sourceMappingURL=translate.js.map