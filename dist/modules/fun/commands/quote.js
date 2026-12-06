/**
 * /quote
 *
 *   /quote create   turn a message (or your own words) into a quote card
 *   /quote config   change how the card looks, in a panel everyone can see
 *
 * Typed, it is `,quote` as a reply to a message, `,quote <words>`, `,quote @user <words>`,
 * or `,quote config`. The look comes from the person's active preset (see ../quote.js).
 */
import { AttachmentBuilder, PermissionFlagsBits } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { readCommandOptions } from '../../../core/options.js';
import { renderQuoteImage, plainText } from '../../../core/quoteimage.js';
import { RenderUnavailableError, loadImage } from '../../../core/canvaskit.js';
import { renderQuote as renderQuoteFallback, fetchAvatar } from '../../../core/render.js';
import { withMentions, assertMediaConsent, withRenderSlot, renderFailure } from '../fakegen.js';
import { activePreset, openPanel, presetByName } from '../quote.js';

const OPTIONS = [
    { name: 'text', description: 'The words to quote (or leave empty and give a message)', type: 'string', primary: true, maxLength: 600 },
    { name: 'user', description: 'Who said it (defaults to you)', type: 'user' },
    { name: 'message', description: 'A message link or ID to quote', type: 'string', maxLength: 120, aliases: ['link'] },
    { name: 'preset', description: 'Use one of your saved looks instead of the active one', type: 'string', maxLength: 32 },
];
const CONFIG_OPTIONS = [
    { name: 'name', description: 'Open or create a preset with this name', type: 'string', primary: true, maxLength: 32 },
];
const LINK = /discord(?:app)?\.com\/channels\/(\d+|@me)\/(\d+)\/(\d+)/i;

/** A message from a link (or an ID in this channel), only if the person could read it themselves. */
async function messageFrom(ctx, input) {
    const link = input.match(LINK);
    const channelId = link ? link[2] : ctx.channel?.id;
    const messageId = link ? link[3] : (/^\d{17,20}$/.test(input.trim()) ? input.trim() : null);
    if (!messageId)
        throw new UsageError('That is not a message link or ID.', 'Right-click a message → Copy Message Link.');
    if (link && link[1] !== (ctx.guild?.id ?? '@me'))
        throw new UsageError('I can only quote messages from this server.');
    const channel = ctx.guild ? ctx.guild.channels.cache.get(channelId) : ctx.channel;
    if (!channel?.messages)
        throw new UsageError('I cannot see that channel.');
    if (ctx.guild && !channel.permissionsFor(ctx.member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]))
        throw new UsageError('You cannot read that channel, so I will not quote from it.');
    const message = await channel.messages.fetch(messageId).catch(() => null);
    if (!message)
        throw new UsageError('I could not find that message.');
    return message;
}

async function makeQuote(ctx) {
    const o = await readCommandOptions(ctx, OPTIONS);
    let text = o.text?.trim() ?? '';
    let author = o.user ?? ctx.author;
    let member = o.user ? o.members.user ?? null : ctx.member;

    // A typed reply is the whole point of the command: it needs nothing else.
    const replied = ctx.message?.reference?.messageId
        ? await ctx.channel.messages.fetch(ctx.message.reference.messageId).catch(() => null)
        : null;
    const source = replied ?? (o.message ? await messageFrom(ctx, o.message) : null);
    if (source) {
        text = source.content?.trim() || text;
        author = source.author;
        member = source.member ?? ctx.guild?.members.cache.get(author.id) ?? null;
    }
    if (!text)
        throw new UsageError('Give me something to quote.', 'Reply to a message with `,quote`, pass a message link, or type the words.');

    await assertMediaConsent(ctx, author);
    const preset = o.preset
        ? (await presetByName(ctx.author.id, o.preset) ?? (() => { throw new UsageError(`You have no preset called **${o.preset}**.`, 'See your presets with `/quote config`.'); })())
        : await activePreset(ctx.author.id);

    const name = member?.displayName ?? author.globalName ?? author.username;
    const shown = await withMentions(ctx, text.slice(0, 600));
    let png;
    try {
        png = await withRenderSlot(async () => renderQuoteImage({
            text: shown, name, handle: author.username, config: preset?.config,
            avatar: await loadImage((member ?? author).displayAvatarURL({ extension: 'png', size: 512 })),
        }));
    }
    catch (err) {
        // Without the canvas library the older card still works.
        if (!(err instanceof RenderUnavailableError))
            throw renderFailure(err);
        png = await renderQuoteFallback({
            text: plainText(text).slice(0, 400), name, handle: author.username,
            avatar: await fetchAvatar(author.displayAvatarURL({ size: 512, extension: 'png' })),
        });
    }
    return ctx.send({ files: [new AttachmentBuilder(png, { name: 'quote.png' })] });
}

export const quote = defineCommand({
    name: 'quote',
    aliases: ['makeitaquote', 'miq'],
    module: 'Fun',
    dmSafe: true,
    description: 'Turn a message into a quote card, and change how it looks',
    usage: 'quote [text] [@user]',
    examples: ['quote (reply to any message)', 'quote this is my own wisdom', 'quote config'],
    cooldown: { uses: 3, windowMs: 15_000 },
    // Typed `,quote` runs this; in the slash menu it is `/quote create`.
    slashRun: false,
    execute: makeQuote,
    subcommands: {
        create: {
            name: 'create', aliases: ['make', 'new'], module: 'Fun', dmSafe: true,
            description: 'Turn a message or your own words into a quote card',
            usage: 'quote create [text] [@user] [--message <link>] [--preset <name>]',
            examples: ['quote create text: this is my own wisdom', 'quote create message: https://discord.com/channels/…'],
            slashOptions: OPTIONS,
            cooldown: { uses: 3, windowMs: 15_000 },
            execute: makeQuote,
        },
        config: {
            name: 'config', aliases: ['settings', 'style', 'customize', 'customise'], module: 'Fun', dmSafe: true,
            description: 'Change how your quote cards look (scene, font, size, colours, effects)',
            usage: 'quote config [name]',
            examples: ['quote config', 'quote config night mode'],
            slashOptions: CONFIG_OPTIONS,
            cooldown: { uses: 4, windowMs: 15_000 },
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, CONFIG_OPTIONS);
                return openPanel(ctx, o.name?.trim());
            },
        },
    },
});
