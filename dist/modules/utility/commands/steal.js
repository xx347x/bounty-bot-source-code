/**
 * Steal.
 *
 * Copies emoji and stickers from other servers into this one. The logic
 * already existed under `emoji steal`, but nobody finds it there — `/steal`
 * is what people actually type.
 *
 * Handles several at once, because stealing one emoji at a time from a set is
 * tedious, and reports per-item failures rather than giving up on the batch.
 */
import { PermissionFlagsBits } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { statBlock } from '../../../core/branding.js';
import { emoji as icon } from '../../../core/emoji.js';
const EMOJI_PATTERN = /<(a)?:(\w+):(\d+)>/g;
/** Emoji slots a server has, by boost tier. */
function slots(tier) {
    return [50, 100, 150, 250][tier] ?? 50;
}
async function stealEmoji(ctx, rename) {
    const raw = ctx.args.join(' ');
    const matches = [...raw.matchAll(EMOJI_PATTERN)];
    if (!matches.length) {
        throw new UsageError('Give one or more custom emoji.', 'Paste them straight in — `/steal emoji 😀😁` only works with **custom** emoji, not the standard ones.');
    }
    // Check there is room before uploading anything, so a batch does not half
    // succeed against a full server.
    const existing = await ctx.guild.emojis.fetch().catch(() => null);
    const animatedCount = existing?.filter((e) => e.animated).size ?? 0;
    const staticCount = (existing?.size ?? 0) - animatedCount;
    const limit = slots(ctx.guild.premiumTier);
    const added = [];
    const failed = [];
    for (const [, animated, name, id] of matches.slice(0, 10)) {
        const used = animated ? animatedCount + added.length : staticCount + added.length;
        if (used >= limit) {
            failed.push(`\`${name}\` — the server is out of ${animated ? 'animated ' : ''}emoji slots`);
            continue;
        }
        const url = `https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}?size=128`;
        const created = await ctx.guild.emojis.create({
            attachment: url,
            name: (rename ?? name).replace(/\W/g, '').slice(0, 32) || name,
            reason: `Stolen by ${ctx.author.tag}`,
        }).catch((err) => {
            failed.push(`\`${name}\` — ${err?.message?.slice(0, 60) ?? 'Discord refused it'}`);
            return null;
        });
        if (created)
            added.push(created.toString());
    }
    if (!added.length) {
        throw new UsageError('Nothing could be added.', failed.join('\n') || undefined);
    }
    return ctx.send({
        description: statBlock(`## ${icon('sparkle2_pink')}  Stolen`, added.join(' '), failed.length ? `\n${icon('warn2_amber')} **Some failed**\n${failed.join('\n')}` : null, `-# ${staticCount + added.length}/${limit} emoji slots used`),
    });
}
export const steal = defineCommand({
    name: 'steal',
    aliases: ['yoink', 'grab'],
    module: 'Utility',
    description: 'Copy an emoji or sticker from another server into this one',
    usage: 'steal <emoji> [name]',
    examples: ['steal :someemoji:', 'steal :a: :b: :c:'],
    userPermissions: [PermissionFlagsBits.ManageGuildExpressions],
    botPermissions: [PermissionFlagsBits.ManageGuildExpressions],
    cooldown: { uses: 3, windowMs: 15_000 },
    execute: async (ctx) => stealEmoji(ctx),
    subcommands: {
        emoji: {
            name: 'emoji', aliases: ['e'], module: 'Utility',
            description: 'Copy emoji into this server',
            usage: 'steal emoji <emoji> [name]',
            userPermissions: [PermissionFlagsBits.ManageGuildExpressions],
            botPermissions: [PermissionFlagsBits.ManageGuildExpressions],
            execute: async (ctx) => {
                // A trailing plain word is a rename, but only when one emoji is given.
                const matches = [...ctx.args.join(' ').matchAll(EMOJI_PATTERN)];
                const last = ctx.args[ctx.args.length - 1];
                const rename = matches.length === 1 && last && !last.startsWith('<') ? last : undefined;
                return stealEmoji(ctx, rename);
            },
        },
        sticker: {
            name: 'sticker', module: 'Utility',
            description: 'Copy a sticker by replying to a message that has one',
            usage: 'steal sticker [name]',
            userPermissions: [PermissionFlagsBits.ManageGuildExpressions],
            botPermissions: [PermissionFlagsBits.ManageGuildExpressions],
            execute: async (ctx) => {
                // Stickers cannot be pasted as text, so the only route is a reply.
                const ref = ctx.message?.reference?.messageId;
                const replied = ref ? await ctx.channel.messages.fetch(ref).catch(() => null) : null;
                const sticker = replied?.stickers.first() ?? ctx.message?.stickers.first();
                if (!sticker) {
                    throw new UsageError('Reply to a message that has a sticker.', 'Stickers cannot be pasted into a command the way emoji can.');
                }
                const created = await ctx.guild.stickers.create({
                    file: sticker.url,
                    name: (ctx.args[0] ?? sticker.name).replace(/\W/g, '').slice(0, 30),
                    tags: sticker.tags ?? 'sticker',
                    reason: `Stolen by ${ctx.author.tag}`,
                }).catch((err) => {
                    throw new UsageError(`Discord refused that sticker: ${err?.message?.slice(0, 80)}`);
                });
                return ctx.ok(`Added the sticker **${created.name}**.`);
            },
        },
        list: {
            name: 'list', module: 'Utility',
            description: 'How many emoji slots this server has left',
            userPermissions: [],
            execute: async (ctx) => {
                const all = await ctx.guild.emojis.fetch();
                const animated = all.filter((e) => e.animated).size;
                const limit = slots(ctx.guild.premiumTier);
                return ctx.send({
                    description: statBlock(`## ${icon('sparkle2_pink')}  Emoji slots`, `${icon('image_pink')} **Static:** \`${all.size - animated}/${limit}\``, `${icon('bolt_amber')} **Animated:** \`${animated}/${limit}\``, `-# Boosting the server raises both limits`),
                });
            },
        },
    },
});
//# sourceMappingURL=steal.js.map