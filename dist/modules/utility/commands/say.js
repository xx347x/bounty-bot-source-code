/**
 * Say.
 *
 * Makes the bot repeat something. Simple to write, easy to abuse — a bot
 * speaking in a server carries more weight than a member does, so this is
 * deliberately fenced:
 *
 *  - Manage Messages required. Not a toy for everyone.
 *  - Every mention is stripped from the output, so it can never be used to
 *    ping @everyone or a role through the bot's permissions.
 *  - The invoking message is deleted, but the audit trail is kept: who said
 *    what through the bot goes to the server's log channel if one is set.
 */
import { PermissionFlagsBits } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { buildEmbed, divider, statBlock } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
export const say = defineCommand({
    name: 'say',
    aliases: ['echo'],
    module: 'Utility',
    description: 'Make rival say something',
    usage: 'say [#channel] <message>',
    examples: ['say the event starts in ten minutes', 'say #announcements doors open at 8'],
    userPermissions: [PermissionFlagsBits.ManageMessages],
    cooldown: { uses: 3, windowMs: 10_000 },
    execute: async (ctx) => {
        // An optional leading channel mention sends it elsewhere.
        const channelId = ctx.args[0]?.match(/^<#(\d{17,20})>$/)?.[1];
        const text = ctx.rest(channelId ? 1 : 0);
        if (!text)
            throw new UsageError('Give something to say.');
        if (text.length > 2000)
            throw new UsageError('Discord caps a message at 2000 characters.');
        const target = channelId
            ? ctx.guild.channels.cache.get(channelId)
            : ctx.channel;
        if (!target?.isTextBased())
            throw new UsageError('That is not a text channel.');
        if (!target.permissionsFor(ctx.me)?.has(PermissionFlagsBits.SendMessages)) {
            throw new UsageError(`Rival cannot send messages in ${target}.`);
        }
        await target.send({
            content: text,
            // The speaker's own words, sent exactly as typed — never a card.
            plain: true,
            // Nothing is pinged, ever. Otherwise this becomes a way to borrow the
            // bot's permissions to mention roles the speaker could not.
            allowedMentions: { parse: [] },
        });
        // Remove the command itself so the illusion holds, then log who did it.
        await ctx.message?.delete().catch(() => undefined);
        const logChannelId = ctx.guildConfig.commandOverrides['say']?.channels?.[0];
        if (logChannelId) {
            const log = ctx.guild.channels.cache.get(logChannelId);
            await log?.send({
                embeds: [buildEmbed({}, {
                        description: statBlock(`## ${emoji('info2')}  Say used`, `> ${text.slice(0, 500)}`, divider(24), `${emoji('id')} **By:** ${ctx.author} \`${ctx.author.id}\``, `${emoji('globe')} **In:** ${target}`),
                    })],
            }).catch(() => undefined);
        }
        return ctx.message ? undefined : ctx.ok('Sent.');
    },
    subcommands: {
        embed: {
            name: 'embed', module: 'Utility',
            description: 'Say something as an embed',
            usage: 'say embed [#channel] <message>',
            userPermissions: [PermissionFlagsBits.ManageMessages],
            execute: async (ctx) => {
                const channelId = ctx.args[0]?.match(/^<#(\d{17,20})>$/)?.[1];
                const text = ctx.rest(channelId ? 1 : 0);
                if (!text)
                    throw new UsageError('Give something to say.');
                const target = channelId
                    ? ctx.guild.channels.cache.get(channelId)
                    : ctx.channel;
                if (!target?.isTextBased())
                    throw new UsageError('That is not a text channel.');
                await target.send({
                    embeds: [buildEmbed({ guildConfig: ctx.guildConfig }, { description: text.slice(0, 4000) })],
                    allowedMentions: { parse: [] },
                });
                await ctx.message?.delete().catch(() => undefined);
                return ctx.message ? undefined : ctx.ok('Sent.');
            },
        },
    },
});
//# sourceMappingURL=say.js.map