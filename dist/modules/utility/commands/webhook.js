/**
 * Webhooks: make them, post through them, and manage them.
 *
 *   ,webhook create [#channel] <name> [avatar url]     (or attach the avatar)
 *   ,webhook send <webhook> <message>                  (attachments come along)
 *   ,webhook edit <webhook> <message link> <new text>
 *   ,webhook avatar <webhook> <url | @user | reset>    (or attach the picture)
 *   ,webhook rename / move / delete / info / list / url
 *
 * A webhook is named by its ID, its URL or its name (spaces are fine, no
 * quotes needed). Everything needs Manage Webhooks, for the person and for
 * bounty. Messages go out exactly as typed: webhook posts are never turned
 * into cards (see core/v2.js).
 *
 * The URL is a password for the webhook, so `url` only ever hands it over
 * privately: as a hidden reply to a slash command, or in DMs.
 */
import { ChannelType, MessageFlags, PermissionFlagsBits, WebhookType } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UsageError } from '../../../core/errors.js';
import { ts } from '../../../core/branding.js';

const manage = [PermissionFlagsBits.ManageWebhooks];
const ID = /\b(\d{17,20})\b/;
const isUrl = (s) => /^https?:\/\/\S+$/i.test(s ?? '');

/** Discord's refusals, said plainly. */
function explain(err, doing) {
    switch (err?.code) {
        case 30007: return new UsageError('That channel already has 15 webhooks, Discord\'s limit. Delete one first.');
        case 50013: return new UsageError(`rival is missing permissions to ${doing}. It needs Manage Webhooks in that channel.`);
        case 50035: return new UsageError(`Discord refused that: ${String(err.rawError?.errors ? JSON.stringify(err.rawError.errors).match(/"message":"([^"]+)"/)?.[1] ?? err.message : err.message).slice(0, 200)}`);
        case 10015: return new NotFoundError('That webhook no longer exists.');
        case 10008: return new NotFoundError('That message no longer exists.');
        default: return err;
    }
}
/** Discord will not take a webhook name with these in it, so say so before asking. */
function checkName(name) {
    if (!name || name.length > 80)
        throw new UsageError('A webhook name is 1 to 80 characters.');
    if (/clyde|discord/i.test(name))
        throw new UsageError('Discord does not allow "clyde" or "discord" in a webhook name.');
    return name;
}
/** A channel from `#channel`, an ID or a name; threads give their parent, which is where webhooks live. */
function channelFrom(ctx, raw) {
    const id = raw?.match(/^<#(\d{17,20})>$|^(\d{17,20})$/);
    const channel = id
        ? ctx.guild.channels.cache.get(id[1] ?? id[2])
        : raw ? ctx.guild.channels.cache.find((c) => c.name === raw.replace(/^#/, '').toLowerCase()) : null;
    if (!channel)
        return null;
    return channel.isThread?.() ? channel.parent : channel;
}
const canHoldWebhooks = (channel) => typeof channel?.createWebhook === 'function'
    && [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildStageVoice, ChannelType.GuildForum, ChannelType.GuildMedia].includes(channel.type);

/** The server's webhooks that can carry messages (not channel-follow ones). */
async function serverHooks(ctx) {
    const all = await ctx.guild.fetchWebhooks().catch((err) => {
        throw explain(err, 'see this server\'s webhooks');
    });
    return all.filter((h) => h.type === WebhookType.Incoming);
}
/**
 * The webhook the arguments start with, and where the rest begins. Tries an
 * ID or URL first, then the longest run of words that is a webhook's name,
 * so `webhook send Daily News good morning` finds "Daily News".
 */
async function takeHook(ctx) {
    if (!ctx.args.length)
        throw new UsageError('Name a webhook: its name, ID or URL.', `\`${ctx.guildConfig.prefix}webhook list\` shows them.`);
    const hooks = await serverHooks(ctx);
    const id = ctx.args[0].match(ID)?.[1];
    if (id && hooks.has(id))
        return { hook: hooks.get(id), next: 1 };
    for (let words = Math.min(ctx.args.length, 8); words >= 1; words -= 1) {
        const name = ctx.args.slice(0, words).join(' ').toLowerCase();
        const hook = hooks.find((h) => h.name.toLowerCase() === name);
        if (hook)
            return { hook, next: words };
    }
    const partial = hooks.filter((h) => h.name.toLowerCase().startsWith(ctx.args[0].toLowerCase()));
    if (partial.size === 1)
        return { hook: partial.first(), next: 1 };
    throw new NotFoundError(`No webhook here matches \`${ctx.args[0].slice(0, 40)}\`.`, `\`${ctx.guildConfig.prefix}webhook list\` shows them.`);
}
/** bounty can only post through a webhook whose token Discord gives it: ones bounty made. */
function needToken(ctx, hook) {
    if (!hook.token)
        throw new UsageError(`rival can only post through webhooks it made, and **${hook.name}** was made by someone else.`, `Make one with \`${ctx.guildConfig.prefix}webhook create\`.`);
}
/** Who a webhook post may ping: people always, roles and @everyone only for those allowed to. */
const mentionsFor = (ctx) => ({
    parse: ctx.member?.permissions.has(PermissionFlagsBits.MentionEveryone) ? ['users', 'roles', 'everyone'] : ['users'],
});
/** A picture for the webhook: an attachment, a link, or someone's avatar. */
async function pictureFrom(ctx, raw) {
    const attached = ctx.attachment();
    if (attached)
        return attached.url;
    if (isUrl(raw))
        return raw;
    if (raw && /^<@!?\d{17,20}>$|^\d{17,20}$/.test(raw)) {
        const user = await ctx.client.users.fetch(raw.match(ID)[1]).catch(() => null);
        if (!user)
            throw new NotFoundError('No user with that ID.');
        return user.displayAvatarURL({ extension: 'png', size: 512 });
    }
    return null;
}
const describe = (hook) => `**${hook.name}** in <#${hook.channelId}>`;

/* ------------------------------------------------------------ subcommands */
const create = {
    name: 'create', aliases: ['make', 'new', 'add'], module: 'Utility', userPermissions: manage, botPermissions: manage,
    description: 'Make a webhook in a channel',
    usage: 'webhook create [#channel] <name> [avatar] [image]',
    optionHints: { channel: 'Where it posts (this channel if empty)', name: 'What it is called', avatar: 'A picture link', image: 'Or upload its picture' },
    examples: ['webhook create #news Daily News', 'webhook create Announcements https://i.imgur.com/x.png'],
    execute: async (ctx) => {
        const args = [...ctx.args];
        // Anywhere in the line: a slash command puts the name first and the channel after it.
        const at = args.findIndex((a, i) => /^<#\d{17,20}>$/.test(a) || (i === 0 && channelFrom(ctx, a)));
        const chosen = at >= 0 ? channelFrom(ctx, args.splice(at, 1)[0]) : null;
        const channel = chosen ?? (ctx.channel.isThread?.() ? ctx.channel.parent : ctx.channel);
        if (!canHoldWebhooks(channel))
            throw new UsageError('Webhooks only live in text, announcement, voice, stage and forum channels.');
        const link = isUrl(args.at(-1)) ? args.pop() : null;
        const name = checkName(args.join(' ').trim() || 'rival');
        const avatar = await pictureFrom(ctx, link);
        const hook = await channel.createWebhook({ name, avatar, reason: `Made by ${ctx.author.tag} with ,webhook create` }).catch((err) => {
            throw explain(err, 'make webhooks');
        });
        return ctx.send({
            tone: 'success',
            description: `Made ${describe(hook)}.`,
            fields: [
                { name: 'Post through it', value: `\`${ctx.guildConfig.prefix}webhook send ${hook.name} your message\`` },
                { name: 'Its URL', value: `\`${ctx.guildConfig.prefix}webhook url ${hook.name}\` sends it to you privately.` },
            ],
            thumbnail: hook.avatarURL({ size: 128 }) ?? undefined,
            timestamp: false,
        });
    },
};

const send = {
    name: 'send', aliases: ['post', 'say'], module: 'Utility', userPermissions: manage, botPermissions: manage,
    description: 'Post a message through a webhook',
    usage: 'webhook send <webhook> [message] [file]',
    optionHints: { webhook: 'Its name, ID or URL', message: 'What to post', file: 'Something to post with it' },
    examples: ['webhook send Daily News Good morning everyone'],
    cooldown: { uses: 5, windowMs: 10_000 },
    execute: async (ctx) => {
        const { hook, next } = await takeHook(ctx);
        needToken(ctx, hook);
        const content = ctx.rest(next).slice(0, 2000);
        const files = ctx.message ? [...ctx.message.attachments.values()].slice(0, 10).map((a) => ({ attachment: a.url, name: a.name })) : [];
        const attached = !ctx.message && ctx.attachment('file');
        if (attached)
            files.push({ attachment: attached.url, name: attached.name });
        if (!content && !files.length)
            throw new UsageError('Give the message to post, or attach something.');
        const sent = await hook.send({ content: content || undefined, files, allowedMentions: mentionsFor(ctx) }).catch((err) => {
            throw explain(err, 'post through that webhook');
        });
        const link = `https://discord.com/channels/${ctx.guild.id}/${sent.channel_id ?? sent.channelId ?? hook.channelId}/${sent.id}`;
        return ctx.ok(`Posted through ${describe(hook)}. [Jump to it](${link})`);
    },
};

const edit = {
    name: 'edit', aliases: ['editmessage'], module: 'Utility', userPermissions: manage, botPermissions: manage,
    description: 'Change a message a webhook posted',
    usage: 'webhook edit <webhook> <message link> <new text>',
    optionHints: { message_link: 'A link to the message, or its ID', new_text: 'What it should say now' },
    examples: ['webhook edit Daily News https://discord.com/channels/1/2/3 Fixed the typo'],
    execute: async (ctx) => {
        const { hook, next } = await takeHook(ctx);
        needToken(ctx, hook);
        const messageId = ctx.args[next]?.match(/(\d{17,20})\/?$/)?.[1];
        const content = ctx.rest(next + 1).slice(0, 2000);
        if (!messageId || !content)
            throw new UsageError('Give the message (a link or its ID) and the new text.');
        await hook.editMessage(messageId, { content, allowedMentions: mentionsFor(ctx) }).catch((err) => {
            throw err?.code === 10008 ? new NotFoundError(`That is not a message **${hook.name}** posted.`) : explain(err, 'edit that message');
        });
        return ctx.ok(`Edited the message from ${describe(hook)}.`);
    },
};

const avatar = {
    name: 'avatar', aliases: ['icon', 'pfp', 'picture'], module: 'Utility', userPermissions: manage, botPermissions: manage,
    description: 'Change a webhook\'s picture (a link, @someone, or attach one)',
    usage: 'webhook avatar <webhook> [picture] [image]',
    optionHints: { picture: 'A link, @user to copy theirs, or reset', image: 'Or upload the picture' },
    examples: ['webhook avatar Daily News https://i.imgur.com/x.png', 'webhook avatar Daily News @rival', 'webhook avatar Daily News reset'],
    execute: async (ctx) => {
        const { hook, next } = await takeHook(ctx);
        const raw = ctx.args[next];
        const reset = /^(reset|none|remove|clear)$/i.test(raw ?? '');
        const picture = reset ? null : await pictureFrom(ctx, raw);
        if (!reset && !picture)
            throw new UsageError('Give a picture: a link, @someone, or attach one. `reset` removes it.');
        const updated = await hook.edit({ avatar: picture, reason: `Changed by ${ctx.author.tag}` }).catch((err) => {
            throw explain(err, 'change that webhook');
        });
        return ctx.send({
            tone: 'success',
            description: reset ? `Removed the picture from ${describe(updated)}.` : `New picture for ${describe(updated)}.`,
            thumbnail: updated.avatarURL({ size: 128 }) ?? undefined,
            timestamp: false,
        });
    },
};

const rename = {
    name: 'rename', aliases: ['name'], module: 'Utility', userPermissions: manage, botPermissions: manage,
    description: 'Change a webhook\'s name',
    usage: 'webhook rename <webhook> <new name>',
    optionHints: { new_name: 'What it should be called' },
    examples: ['webhook rename Daily News Morning News'],
    execute: async (ctx) => {
        const { hook, next } = await takeHook(ctx);
        const name = checkName(ctx.rest(next));
        const before = hook.name;
        const updated = await hook.edit({ name, reason: `Renamed by ${ctx.author.tag}` }).catch((err) => {
            throw explain(err, 'rename that webhook');
        });
        return ctx.ok(`Renamed **${before}** to ${describe(updated)}.`);
    },
};

const move = {
    name: 'move', aliases: ['channel'], module: 'Utility', userPermissions: manage, botPermissions: manage,
    description: 'Move a webhook to another channel',
    usage: 'webhook move <webhook> <#channel>',
    examples: ['webhook move Daily News #announcements'],
    execute: async (ctx) => {
        const { hook, next } = await takeHook(ctx);
        const channel = channelFrom(ctx, ctx.args[next]);
        if (!canHoldWebhooks(channel))
            throw new UsageError('Give a text, announcement, voice, stage or forum channel to move it to.');
        const updated = await hook.edit({ channel: channel.id, reason: `Moved by ${ctx.author.tag}` }).catch((err) => {
            throw explain(err, 'move that webhook');
        });
        return ctx.ok(`Moved: ${describe(updated)}.`);
    },
};

const remove = {
    name: 'delete', aliases: ['remove', 'del'], module: 'Utility', userPermissions: manage, botPermissions: manage,
    description: 'Delete a webhook',
    usage: 'webhook delete <webhook>',
    examples: ['webhook delete Daily News'],
    execute: async (ctx) => {
        const { hook } = await takeHook(ctx);
        const what = describe(hook);
        await hook.delete(`Deleted by ${ctx.author.tag}`).catch((err) => {
            throw explain(err, 'delete that webhook');
        });
        return ctx.ok(`Deleted ${what}. Anything still using its URL will stop working.`);
    },
};

const info = {
    name: 'info', aliases: ['about', 'show'], module: 'Utility', userPermissions: manage, botPermissions: manage,
    description: 'Details about a webhook',
    usage: 'webhook info <webhook>',
    examples: ['webhook info Daily News'],
    execute: async (ctx) => {
        const { hook } = await takeHook(ctx);
        return ctx.send({
            title: hook.name,
            thumbnail: hook.avatarURL({ size: 256 }) ?? undefined,
            fields: [
                { name: 'Channel', value: `<#${hook.channelId}>`, inline: true },
                { name: 'Made', value: ts(hook.createdAt, 'R'), inline: true },
                { name: 'Made by', value: hook.owner ? `<@${hook.owner.id}>` : 'Unknown', inline: true },
                { name: 'ID', value: `\`${hook.id}\``, inline: true },
                { name: 'rival can post with it', value: hook.token ? 'Yes' : 'No (someone else made it)', inline: true },
            ],
            timestamp: false,
        });
    },
};

const list = {
    name: 'list', aliases: ['all', 'ls'], module: 'Utility', userPermissions: manage, botPermissions: manage,
    description: 'Every webhook in this server',
    usage: 'webhook list [#channel]',
    examples: ['webhook list', 'webhook list #news'],
    execute: async (ctx) => {
        const channel = channelFrom(ctx, ctx.args[0]);
        const hooks = (await serverHooks(ctx)).filter((h) => !channel || h.channelId === channel.id);
        if (!hooks.size)
            return ctx.send({ description: channel ? `No webhooks in <#${channel.id}>.` : `No webhooks in this server yet. Make one with \`${ctx.guildConfig.prefix}webhook create\`.`, timestamp: false });
        const lines = [...hooks.values()].slice(0, 25).map((h) => `**${h.name}** · <#${h.channelId}> · \`${h.id}\`${h.token ? ' · rival' : ''}`);
        return ctx.send({
            title: channel ? `Webhooks in #${channel.name}` : 'Webhooks',
            description: lines.join('\n') + (hooks.size > 25 ? `\n-# and ${hooks.size - 25} more` : ''),
            footer: `${hooks.size} webhook${hooks.size === 1 ? '' : 's'} · "rival" marks ones rival can post with`,
            timestamp: false,
        });
    },
};

const url = {
    name: 'url', aliases: ['link', 'token'], module: 'Utility', userPermissions: manage, botPermissions: manage,
    description: 'Get a webhook\'s URL, sent to you privately',
    usage: 'webhook url <webhook>',
    examples: ['webhook url Daily News'],
    execute: async (ctx) => {
        const { hook } = await takeHook(ctx);
        needToken(ctx, hook);
        const card = ctx.embed({
            title: hook.name,
            description: `||${hook.url}||\n-# Anyone with this link can post as **${hook.name}**. Keep it private, and delete the webhook if it leaks.`,
            timestamp: false,
        });
        if (ctx.interaction)
            return ctx.send({ embeds: [card], flags: MessageFlags.Ephemeral });
        await ctx.author.send({ embeds: [card] }).catch(() => {
            throw new UsageError('rival could not DM you. Allow DMs from this server, or use `/webhook url` for a hidden reply.');
        });
        return ctx.ok('Sent the URL to your DMs.');
    },
};

export const webhook = defineCommand({
    name: 'webhook',
    aliases: ['webhooks', 'wh'],
    module: 'Utility',
    description: 'Make webhooks, post through them, and manage them',
    userPermissions: manage,
    subcommands: Object.fromEntries([create, send, edit, avatar, rename, move, remove, info, list, url].map((c) => [c.name, c])),
});
