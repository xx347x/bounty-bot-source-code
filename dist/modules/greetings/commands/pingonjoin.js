/**
 * `,pingonjoin …`: mention new members in chosen channels, then delete the mention. See ../joinping.js.
 *
 * Laid out like `,welcome` (channel, message, variables, test, toggle, config, reset), so someone who
 * knows one knows the other. Slash commands are at Discord's limit of 100, so on slash it lives inside
 * `/welcome` as `/welcome pingonjoin …` (UNDER in core/slash.js).
 */
import { PermissionFlagsBits } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import * as jp from '../joinping.js';

const NAME = 'pingonjoin';
const p = (ctx) => ctx.guildConfig.prefix;
const hasPing = (text) => /\{user(?:\.mention)?\}/.test(text);
/** A JoinPingError is something to tell the person as it is. */
const said = (err) => {
    if (err instanceof jp.JoinPingError)
        throw new UsageError(err.message, err.hint);
    throw err;
};

/** #channel, a channel ID or a channel name: every argument has to match a text channel bounty can post in. */
function channelsFrom(ctx) {
    if (!ctx.args.length)
        throw new UsageError('Name a channel.', `Example: \`${p(ctx)}${NAME} channel #rules #roles\``);
    return ctx.args.map((raw) => {
        const id = raw.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
        const channel = id ? ctx.guild.channels.cache.get(id) : ctx.guild.channels.cache.find((c) => c.name === raw.replace(/^#/, ''));
        if (!channel || (channel.type !== 0 && channel.type !== 5))
            throw new UsageError(`No text channel matched \`${raw.slice(0, 40)}\`.`);
        return channel;
    });
}
const list = (ids) => ids.map((id) => `<#${id}>`).join(', ');
const seconds = (n) => `${n} second${n === 1 ? '' : 's'}`;

const subcommands = {
    channel: {
        name: 'channel', aliases: ['channels', 'add', 'set'], module: 'Utility',
        description: 'Pick the channels new members are pinged in (name one again to take it off)',
        usage: `${NAME} channel <#channel> [#channel …]`,
        examples: [`${NAME} channel #rules`, `${NAME} channel #rules #roles #introductions`],
        execute: async (ctx) => {
            const picked = channelsFrom(ctx);
            const current = (await jp.config(ctx.guild.id))?.channelIds ?? [];
            // Naming a channel that is already on the list takes it off: one command to remember.
            let next = [...current];
            const added = [], removed = [];
            for (const channel of picked) {
                if (next.includes(channel.id)) {
                    next = next.filter((id) => id !== channel.id);
                    removed.push(channel.id);
                    continue;
                }
                const missing = jp.missingIn(ctx.guild, channel);
                if (missing.length)
                    throw new UsageError(`rival can't post in ${channel}.`, `It is missing ${missing.join(' and ')} there.`);
                next.push(channel.id);
                added.push(channel.id);
            }
            next = await jp.checkChannels(ctx.guild, next).catch(said);
            const existing = await jp.config(ctx.guild.id);
            await jp.save(ctx.guild.id, existing ? { channelIds: next } : { channelIds: next, enabled: true });
            const lines = [];
            if (added.length)
                lines.push(`New members are pinged in ${list(added)}.`);
            if (removed.length)
                lines.push(`No more pings in ${list(removed)}.`);
            lines.push(next.length ? `-# Pinging in ${list(next)}. Try it with \`${p(ctx)}${NAME} test\`.` : '-# No ping channels are left, so nobody is pinged.');
            return ctx.ok(lines.join('\n'));
        },
    },
    remove: {
        name: 'remove', aliases: ['rm', 'removechannel'], module: 'Utility',
        description: 'Stop pinging in a channel, or in all of them',
        usage: `${NAME} remove <#channel|all>`,
        execute: async (ctx) => {
            const existing = await jp.config(ctx.guild.id);
            if (!existing?.channelIds?.length)
                throw new UsageError('No ping channels are set.');
            if ((ctx.args[0] ?? '').toLowerCase() === 'all') {
                await jp.save(ctx.guild.id, { channelIds: [] });
                return ctx.ok('No more ping channels. The message and timing are kept.');
            }
            // A deleted channel can't be mentioned any more, so an ID is taken as it is.
            const ids = ctx.args.map((raw) => raw.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : ctx.guild.channels.cache.find((c) => c.name === raw.replace(/^#/, ''))?.id)).filter(Boolean);
            const gone = ids.filter((id) => existing.channelIds.includes(id));
            if (!gone.length)
                throw new UsageError('That channel is not on the list.', `See the list with \`${p(ctx)}${NAME} config\`.`);
            await jp.save(ctx.guild.id, { channelIds: existing.channelIds.filter((id) => !gone.includes(id)) });
            return ctx.ok(`No more pings in ${list(gone)}.`);
        },
    },
    message: {
        name: 'message', aliases: ['msg', 'text'], module: 'Utility',
        description: 'Set what the ping says (it needs {user} in it)',
        usage: `${NAME} message <text|reset>`,
        examples: [`${NAME} message {user} read the rules here`, `${NAME} message reset`],
        execute: async (ctx) => {
            const text = ctx.rest().trim();
            if (!text)
                throw new UsageError('Give the message text.', `Try: \`${p(ctx)}${NAME} message {user} read the rules here\``);
            if (['reset', 'default', 'none', 'off'].includes(text.toLowerCase())) {
                await jp.save(ctx.guild.id, { content: null });
                return ctx.ok('The ping is just the mention again.');
            }
            if (text.length > jp.MAX_MESSAGE)
                throw new UsageError(`Keep it under ${jp.MAX_MESSAGE} characters.`);
            if (!hasPing(text))
                throw new UsageError('Put `{user}` in it, or nobody gets pinged.', `Like: \`${p(ctx)}${NAME} message {user} ${text.slice(0, 60)}\``);
            await save(ctx, { content: text });
            return ctx.ok(`Saved. See it with \`${p(ctx)}${NAME} test\`.`);
        },
    },
    variables: {
        name: 'variables', aliases: ['vars', 'placeholders'], module: 'Utility',
        description: 'List every variable you can put in the ping',
        execute: async (ctx) => ctx.send({
            title: 'Ping on join variables',
            description: jp.VARIABLES.map(([token, what]) => `\`${token}\` — ${what}`).join('\n'),
            footer: '{user} is the one that pings, so the message needs it',
        }),
    },
    test: {
        name: 'test', aliases: ['preview', 'try'], module: 'Utility',
        description: 'Ping yourself the way a new member would be',
        execute: async (ctx) => {
            const outcome = await jp.test(ctx.guild, ctx.member).catch(said);
            const told = jp.describeTest(outcome);
            return told.sent ? ctx.ok(told.text) : ctx.warn(told.text);
        },
    },
    delafter: {
        name: 'delafter', aliases: ['deleteafter', 'delete', 'del', 'timer'], module: 'Utility',
        description: 'Set how many seconds the ping stays before it is deleted (0 or off keeps it)',
        usage: `${NAME} delafter <seconds|off>`,
        examples: [`${NAME} delafter 3`, `${NAME} delafter off`],
        execute: async (ctx) => {
            const raw = (ctx.args[0] ?? '').toLowerCase().replace(/s(ec(onds?)?)?$/, '');
            if (!raw)
                throw new UsageError('Give a number of seconds.', `Example: \`${p(ctx)}${NAME} delafter 3\``);
            if (['off', 'never', '0', 'keep'].includes(raw)) {
                await save(ctx, { deleteAfter: 0 });
                return ctx.ok('Pings stay in the channel.');
            }
            const n = Number(raw);
            if (!Number.isInteger(n) || n < 1 || n > jp.MAX_DELETE)
                throw new UsageError(`Give a number of seconds from 1 to ${jp.MAX_DELETE}, or \`off\`.`);
            await save(ctx, { deleteAfter: n });
            return ctx.ok(`Pings are deleted after ${seconds(n)}.`);
        },
    },
    toggle: {
        name: 'toggle', aliases: ['switch'], module: 'Utility',
        description: 'Turn ping on join on or off without losing its setup',
        usage: `${NAME} toggle [on|off]`,
        execute: async (ctx) => {
            const existing = await jp.config(ctx.guild.id);
            if (!existing)
                throw new UsageError('Ping on join is not set up yet.', `Start with \`${p(ctx)}${NAME} channel #channel\`.`);
            // "toggle off" when it is already off must not switch it on.
            const word = (ctx.args[0] ?? '').toLowerCase();
            const on = word === 'on' ? true : word === 'off' ? false : !existing.enabled;
            await jp.save(ctx.guild.id, { enabled: on });
            return ctx.ok(on ? 'Ping on join is on.' : 'Ping on join is paused. Everything is kept.');
        },
    },
    config: {
        name: 'config', aliases: ['show', 'view', 'settings'], module: 'Utility',
        description: 'Show the ping on join setup',
        execute: async (ctx) => {
            const existing = await jp.config(ctx.guild.id);
            if (!existing)
                return ctx.warn(`Nothing set up. Start with \`${p(ctx)}${NAME} channel #channel\`.`);
            return ctx.send({
                title: 'Ping on join',
                fields: [
                    { name: 'Status', value: existing.enabled ? 'On' : 'Paused', inline: true },
                    { name: 'Deleted after', value: existing.deleteAfter ? seconds(existing.deleteAfter) : 'Never', inline: true },
                    { name: 'Channels', value: existing.channelIds.length ? list(existing.channelIds) : 'None' },
                    { name: 'Message', value: `\`\`\`${(existing.content ?? jp.DEFAULT_MESSAGE).slice(0, 500)}\`\`\`` },
                ],
            });
        },
    },
    reset: {
        name: 'reset', module: 'Utility',
        description: 'Delete the ping on join setup',
        execute: async (ctx) => {
            await jp.reset(ctx.guild.id);
            return ctx.ok('Ping on join setup deleted.');
        },
    },
};

/** Saves a patch; the first thing ever saved also switches it on. */
async function save(ctx, patch) {
    const existing = await jp.config(ctx.guild.id);
    return jp.save(ctx.guild.id, existing ? patch : { ...patch, enabled: true });
}

export const pingonjoin = defineCommand({
    name: NAME,
    aliases: ['poj', 'joinping', 'pingjoin', 'ghostping'],
    module: 'Utility',
    description: 'Mention new members in chosen channels, then delete the mention',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    subcommands,
});
