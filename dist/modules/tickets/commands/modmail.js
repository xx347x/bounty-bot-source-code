/**
 * `,modmail` (`,mm`, and `/ticket modmail` on slash): ModMail's settings and the staff side of a conversation.
 * The engine (DMs in, replies out, closing) is modules/tickets/modmail.js.
 */
import { ChannelType, EmbedBuilder, PermissionFlagsBits } from 'discord.js';
import { and, desc, eq } from 'drizzle-orm';
import { defineCommand, parseDuration } from '../../../core/command.js';
import { NotFoundError, PermissionError, UsageError } from '../../../core/errors.js';
import { humanDuration, ts } from '../../../core/branding.js';
import { db, schema } from '../../../db/index.js';
import { transcriptUrl } from '../transcripts.js';
import { closeThread, configOf, isStaff, noteCard, openThread, relayOut, replyCopy, saveConfig, scheduleClose, threadByChannel } from '../modmail.js';

const M = 'Tickets';
const T = schema.modmailThreads;
const B = schema.modmailBlocks;
const ID = /^\d{17,20}$/;
const idOf = (raw) => String(raw ?? '').replace(/[<#@&!>]/g, '');
const onOff = (raw) => {
    const v = String(raw ?? '').toLowerCase();
    if (['on', 'yes', 'true', 'enable', 'enabled'].includes(v))
        return true;
    if (['off', 'no', 'false', 'disable', 'disabled'].includes(v))
        return false;
    throw new UsageError('Say `on` or `off`.');
};
async function staffOnly(ctx) {
    const cfg = await configOf(ctx.guild.id);
    if (!isStaff(ctx.member, cfg, ctx.guildConfig))
        throw new PermissionError('Only ModMail staff can do that: Manage Messages, or one of the roles in `modmail set staff`.');
    return cfg;
}
async function inThread(ctx) {
    const thread = await threadByChannel(ctx.channel.id);
    if (!thread)
        throw new NotFoundError('This is not an open ModMail channel.');
    const cfg = await staffOnly(ctx);
    return { thread, cfg };
}
/** Shows staff what went out: a prefix command makes way for the copy, a slash command answers with it. */
async function showCopy(ctx, embed) {
    if (ctx.message) {
        if (!ctx.message.attachments.size)
            await ctx.message.delete().catch(() => undefined);
        return ctx.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    }
    return ctx.send({ embeds: [embed] });
}
async function sendReply(ctx, text, anonymous) {
    const { thread } = await inThread(ctx);
    if (!text && !ctx.message?.attachments.size)
        throw new UsageError('Write what to send.');
    const result = await relayOut(ctx.client, thread, ctx.member, { text, source: ctx.message, anonymous });
    if (!result.ok)
        throw new UsageError(result.why);
    const copy = await showCopy(ctx, replyCopy(ctx.member, text, anonymous));
    await db.update(T).set({ lastReply: { dmId: result.dm.id, channelMessageId: copy?.id ?? null, by: ctx.author.id, anonymous } }).where(eq(T.id, thread.id));
}
function settingsCard(guild, cfg) {
    const ch = (id) => (id ? `<#${id}>` : 'Not set');
    return new EmbedBuilder().setColor(0x9B8CFF).setTitle('ModMail').setDescription(cfg?.enabled ? 'On: members can DM rival to reach staff.' : 'Off. Turn it on with `modmail setup` or `modmail set on`.')
        .addFields({ name: 'Category', value: ch(cfg?.categoryId), inline: true }, { name: 'Log channel', value: ch(cfg?.logChannelId), inline: true }, { name: 'Staff roles', value: cfg?.staffRoleIds?.length ? cfg.staffRoleIds.map((r) => `<@&${r}>`).join(' ') : 'Manage Messages only', inline: true }, { name: 'Replies', value: `${cfg?.anonymous ? 'Anonymous ("Staff")' : 'Named'} · ${cfg?.relayPlain === false ? 'only `modmail reply`' : 'plain messages are sent'}`, inline: true }, { name: 'Ping staff on new', value: cfg?.pingStaff === false ? 'No' : 'Yes', inline: true }, { name: 'Channel name', value: `\`${cfg?.channelName ?? '{user}'}\``, inline: true }, { name: 'Requirements', value: `Account ${cfg?.minAccountAgeDays ?? 0}d · in server ${cfg?.minMemberDays ?? 0}d`, inline: true }, { name: 'Saved replies', value: String(Object.keys(cfg?.snippets ?? {}).length), inline: true }, { name: 'Greeting', value: (cfg?.greeting || 'Default').slice(0, 300) }, { name: 'Closing message', value: (cfg?.closing || 'Default').slice(0, 300) });
}
const SET_HELP = 'on|off, category <id>, staff <@role> (adds or removes), logs <#channel|off>, anonymous on|off, plain on|off, ping on|off, '
    + 'greeting <text|off>, closing <text|off>, name <template with {user} {number}>, accountage <days>, memberdays <days>';

export const modmail = defineCommand({
    name: 'modmail',
    aliases: ['mm'],
    module: M,
    description: 'Members DM rival to reach staff: a private channel opens and replies go back by DM',
    usage: 'modmail',
    subcommands: {
        setup: {
            name: 'setup', module: M,
            description: 'Make a ModMail category and log channel, and turn ModMail on',
            usage: 'modmail setup [@role]',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            botPermissions: [PermissionFlagsBits.ManageChannels],
            execute: async (ctx) => {
                const roleId = ID.test(idOf(ctx.args[0])) && ctx.guild.roles.cache.has(idOf(ctx.args[0])) ? idOf(ctx.args[0]) : null;
                const cfg = await configOf(ctx.guild.id);
                const staffRoleIds = [...new Set([...(cfg?.staffRoleIds ?? []), ...(roleId ? [roleId] : [])])];
                const view = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles];
                const overwrites = [
                    { id: ctx.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
                    { id: ctx.guild.members.me.id, allow: [...view, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.EmbedLinks] },
                    ...staffRoleIds.map((id) => ({ id, allow: view })),
                ];
                const category = cfg?.categoryId && ctx.guild.channels.cache.get(cfg.categoryId)
                    || await ctx.guild.channels.create({ name: 'ModMail', type: ChannelType.GuildCategory, permissionOverwrites: overwrites });
                const log = cfg?.logChannelId && ctx.guild.channels.cache.get(cfg.logChannelId)
                    || await ctx.guild.channels.create({ name: 'modmail-logs', type: ChannelType.GuildText, parent: category.id, permissionOverwrites: overwrites });
                await saveConfig(ctx.guild.id, { enabled: true, categoryId: category.id, logChannelId: log.id, staffRoleIds });
                return ctx.ok(`ModMail is on. Conversations open under **${category.name}** and closed ones are logged in ${log}.\n`
                    + `Members just DM rival. Change anything with \`${ctx.guildConfig.prefix}modmail set\` or on the dashboard.`);
            },
        },
        settings: {
            name: 'settings', aliases: ['config', 'view'], module: M,
            description: 'Show ModMail\'s settings here',
            usage: 'modmail settings',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => ctx.send({ embeds: [settingsCard(ctx.guild, await configOf(ctx.guild.id))] }),
        },
        set: {
            name: 'set', module: M,
            description: 'Change one ModMail setting',
            usage: 'modmail set <option> [value]',
            examples: ['modmail set anonymous on', 'modmail set staff @Support', 'modmail set greeting Thanks {user}, we will be with you soon.'],
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const option = String(ctx.args[0] ?? '').toLowerCase();
                const value = ctx.rest(1);
                const cfg = await configOf(ctx.guild.id);
                const off = /^(off|none|reset|default)$/i.test(value);
                let patch;
                let said;
                switch (option) {
                    case 'on': case 'off': case 'enabled':
                        patch = { enabled: option === 'enabled' ? onOff(value) : option === 'on' };
                        said = patch.enabled ? 'ModMail is on.' : 'ModMail is off. Open conversations stay open.';
                        break;
                    case 'category': {
                        const ch = ctx.guild.channels.cache.get(idOf(value)) ?? ctx.guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === value.toLowerCase());
                        if (ch?.type !== ChannelType.GuildCategory)
                            throw new UsageError('Give a category ID or its exact name.');
                        patch = { categoryId: ch.id };
                        said = `New conversations open under **${ch.name}**.`;
                        break;
                    }
                    case 'staff': case 'role': {
                        const id = idOf(value);
                        const role = ctx.guild.roles.cache.get(id) ?? ctx.guild.roles.cache.find((r) => r.name.toLowerCase() === value.toLowerCase());
                        if (!role || role.id === ctx.guild.id)
                            throw new UsageError('Mention a role.');
                        const has = cfg?.staffRoleIds?.includes(role.id);
                        patch = { staffRoleIds: has ? cfg.staffRoleIds.filter((r) => r !== role.id) : [...(cfg?.staffRoleIds ?? []), role.id].slice(0, 10) };
                        said = has ? `${role} is no longer ModMail staff.` : `${role} can now see and answer ModMail.`;
                        break;
                    }
                    case 'logs': case 'log': {
                        if (off) {
                            patch = { logChannelId: null };
                            said = 'Closed conversations are no longer logged.';
                            break;
                        }
                        const ch = ctx.guild.channels.cache.get(idOf(value));
                        if (!ch?.isTextBased?.())
                            throw new UsageError('Mention a text channel, or say `off`.');
                        patch = { logChannelId: ch.id };
                        said = `Closed conversations are logged in ${ch}.`;
                        break;
                    }
                    case 'anonymous': case 'anon':
                        patch = { anonymous: onOff(value) };
                        said = patch.anonymous ? 'Replies show as **Staff**.' : 'Replies show the staff member\'s name.';
                        break;
                    case 'plain': case 'plainreplies':
                        patch = { relayPlain: onOff(value) };
                        said = patch.relayPlain ? 'Anything staff type in a ModMail channel is sent (except lines starting //).' : `Only \`${ctx.guildConfig.prefix}modmail reply\` sends; plain messages stay in the channel.`;
                        break;
                    case 'ping':
                        patch = { pingStaff: onOff(value) };
                        said = patch.pingStaff ? 'Staff roles are pinged when a conversation opens.' : 'No ping when a conversation opens.';
                        break;
                    case 'greeting': case 'closing':
                        if (!value)
                            throw new UsageError('Write the message, or say `off` for the default.');
                        patch = { [option]: off ? null : value.slice(0, 1500) };
                        said = `${option === 'greeting' ? 'Greeting' : 'Closing message'} ${off ? 'reset to the default' : 'saved'}.`;
                        break;
                    case 'name':
                        if (!value)
                            throw new UsageError('Give a name like `{user}` or `mail-{number}`.');
                        patch = { channelName: value.slice(0, 64) };
                        said = `New channels are named \`${patch.channelName}\`.`;
                        break;
                    case 'accountage': case 'memberdays': {
                        const n = Number.parseInt(value, 10);
                        if (!Number.isInteger(n) || n < 0 || n > 365)
                            throw new UsageError('Give a number of days from 0 to 365.');
                        patch = option === 'accountage' ? { minAccountAgeDays: n } : { minMemberDays: n };
                        said = !n ? 'No minimum.' : option === 'accountage'
                            ? `Accounts must be at least ${n} days old to use ModMail.` : `Members must have been in the server ${n} days to use ModMail.`;
                        break;
                    }
                    default:
                        throw new UsageError('Pick a setting.', SET_HELP);
                }
                await saveConfig(ctx.guild.id, patch);
                return ctx.ok(said);
            },
        },
        reply: {
            name: 'reply', aliases: ['r'], module: M,
            description: 'Send a reply to the member (named, or as Staff if the server is anonymous)',
            usage: 'modmail reply <message>',
            execute: async (ctx) => {
                const cfg = await configOf(ctx.guild.id);
                return sendReply(ctx, ctx.rest(), Boolean(cfg?.anonymous));
            },
        },
        areply: {
            name: 'areply', aliases: ['ar', 'anonreply'], module: M,
            description: 'Send a reply to the member as "Staff"',
            usage: 'modmail areply <message>',
            execute: async (ctx) => sendReply(ctx, ctx.rest(), true),
        },
        note: {
            name: 'note', aliases: ['n'], module: M,
            description: 'Leave a note only staff see',
            usage: 'modmail note <message>',
            execute: async (ctx) => {
                await inThread(ctx);
                const text = ctx.rest();
                if (!text)
                    throw new UsageError('Write the note.');
                return showCopy(ctx, noteCard(ctx.member, text));
            },
        },
        snippet: {
            name: 'snippet', aliases: ['s', 'snippets'], module: M,
            description: 'Send a saved reply, or list them',
            usage: 'modmail snippet [name]',
            execute: async (ctx) => {
                const cfg = await configOf(ctx.guild.id);
                const snippets = cfg?.snippets ?? {};
                const name = String(ctx.args[0] ?? '').toLowerCase();
                if (!name) {
                    const names = Object.keys(snippets);
                    return ctx.send({ title: 'Saved replies', description: names.length ? names.map((n) => `\`${n}\` · ${snippets[n].slice(0, 80)}`).join('\n') : `None yet. Add one with \`${ctx.guildConfig.prefix}modmail snippetadd <name> <text>\`.` });
                }
                if (!snippets[name])
                    throw new NotFoundError(`No saved reply called \`${name}\`.`);
                return sendReply(ctx, snippets[name], Boolean(cfg?.anonymous));
            },
        },
        snippetadd: {
            name: 'snippetadd', aliases: ['sadd'], module: M,
            description: 'Save a reply to send later with modmail snippet',
            usage: 'modmail snippetadd <name> <text>',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const name = String(ctx.args[0] ?? '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
                const text = ctx.rest(1);
                if (!name || !text)
                    throw new UsageError('Give a one-word name, then the text.');
                const cfg = await configOf(ctx.guild.id);
                const snippets = { ...(cfg?.snippets ?? {}), [name]: text.slice(0, 2000) };
                if (Object.keys(snippets).length > 50)
                    throw new UsageError('Fifty saved replies is the limit.');
                await saveConfig(ctx.guild.id, { snippets });
                return ctx.ok(`Saved \`${name}\`.`);
            },
        },
        snippetremove: {
            name: 'snippetremove', aliases: ['sremove', 'sdel'], module: M,
            description: 'Delete a saved reply',
            usage: 'modmail snippetremove <name>',
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                const name = String(ctx.args[0] ?? '').toLowerCase();
                const cfg = await configOf(ctx.guild.id);
                if (!cfg?.snippets?.[name])
                    throw new NotFoundError(`No saved reply called \`${name}\`.`);
                const { [name]: _gone, ...snippets } = cfg.snippets;
                await saveConfig(ctx.guild.id, { snippets });
                return ctx.ok(`Deleted \`${name}\`.`);
            },
        },
        close: {
            name: 'close', aliases: ['c'], module: M,
            description: 'Close this conversation now, later (in 2h), silently, or cancel a timed close',
            usage: 'modmail close [reason]',
            examples: ['modmail close', 'modmail close in 2h', 'modmail close silent spam', 'modmail close cancel'],
            execute: async (ctx) => {
                const { thread } = await inThread(ctx);
                const words = [...ctx.args];
                if (/^cancel$/i.test(words[0] ?? '')) {
                    if (!thread.closeAt)
                        throw new UsageError('There is no timed close to cancel.');
                    await db.update(T).set({ closeAt: null, closePlan: null }).where(eq(T.id, thread.id));
                    return ctx.ok('Timed close cancelled.');
                }
                let silent = false;
                let ms = null;
                for (let i = 0; i < 3 && words.length; i += 1) {
                    if (/^(silent|silently|quiet)$/i.test(words[0])) {
                        silent = true;
                        words.shift();
                    }
                    else if (/^in$/i.test(words[0]) && words[1] && parseDuration(words[1])) {
                        ms = parseDuration(words[1]);
                        words.splice(0, 2);
                    }
                }
                const reason = words.join(' ').trim().slice(0, 1000) || null;
                if (ms) {
                    if (ms < 60_000 || ms > 30 * 86_400_000)
                        throw new UsageError('Pick a time from 1 minute to 30 days.');
                    await scheduleClose(thread, ms, { by: ctx.author.id, reason, silent });
                    return ctx.ok(`Closing ${ts(new Date(Date.now() + ms))} (${humanDuration(ms)}) unless they write again. \`modmail close cancel\` stops it.`);
                }
                await ctx.ok('Closing…');
                return closeThread(ctx.client, thread, { by: ctx.author.id, reason, silent });
            },
        },
        contact: {
            name: 'contact', aliases: ['open', 'dm'], module: M,
            description: 'Start a ModMail conversation with a member',
            usage: 'modmail contact <user> [message]',
            execute: async (ctx) => {
                const cfg = await staffOnly(ctx);
                if (!cfg?.enabled)
                    throw new UsageError(`ModMail is off. Turn it on with \`${ctx.guildConfig.prefix}modmail setup\`.`);
                const member = await ctx.resolveMember(0);
                if (member.user.bot)
                    throw new UsageError('Bots can\'t be messaged.');
                const { thread, channel, existed, error } = await openThread(ctx.client, ctx.guild, member.user, { openedBy: ctx.author.id });
                if (error)
                    throw new UsageError(error);
                const text = ctx.rest(1);
                if (text) {
                    const result = await relayOut(ctx.client, thread, ctx.member, { text, anonymous: Boolean(cfg.anonymous) });
                    const where = channel ?? ctx.guild.channels.cache.get(thread.channelId);
                    await where?.send({ embeds: [result.ok ? replyCopy(ctx.member, text, cfg.anonymous) : new EmbedBuilder().setColor(0xED4245).setDescription(result.why)] }).catch(() => undefined);
                }
                return ctx.ok(existed ? `They already have one open: <#${thread.channelId}>.` : `Opened <#${thread.channelId}> with ${member}.`);
            },
        },
        claim: {
            name: 'claim', module: M,
            description: 'Mark this conversation as yours',
            usage: 'modmail claim',
            execute: async (ctx) => {
                const { thread } = await inThread(ctx);
                if (thread.claimedBy)
                    throw new UsageError(`<@${thread.claimedBy}> already claimed this.`);
                await db.update(T).set({ claimedBy: ctx.author.id }).where(eq(T.id, thread.id));
                return ctx.ok(`${ctx.author} is handling this.`);
            },
        },
        subscribe: {
            name: 'subscribe', aliases: ['sub', 'unsubscribe', 'unsub'], module: M,
            description: 'Get pinged (or stop) whenever the member writes here',
            usage: 'modmail subscribe',
            execute: async (ctx) => {
                const { thread } = await inThread(ctx);
                const on = !thread.subscribers.includes(ctx.author.id);
                const subscribers = on ? [...thread.subscribers, ctx.author.id] : thread.subscribers.filter((id) => id !== ctx.author.id);
                await db.update(T).set({ subscribers }).where(eq(T.id, thread.id));
                return ctx.ok(on ? 'You will be pinged when they write.' : 'No more pings for you here.');
            },
        },
        move: {
            name: 'move', module: M,
            description: 'Move this conversation to another category',
            usage: 'modmail move <category>',
            botPermissions: [PermissionFlagsBits.ManageChannels],
            execute: async (ctx) => {
                await inThread(ctx);
                const value = ctx.rest();
                const ch = ctx.guild.channels.cache.get(idOf(value)) ?? ctx.guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === value.toLowerCase());
                if (ch?.type !== ChannelType.GuildCategory)
                    throw new UsageError('Give a category ID or its exact name.');
                await ctx.channel.setParent(ch.id, { lockPermissions: false });
                return ctx.ok(`Moved to **${ch.name}**.`);
            },
        },
        edit: {
            name: 'edit', module: M,
            description: 'Change the last reply you sent',
            usage: 'modmail edit <message>',
            execute: async (ctx) => {
                const { thread } = await inThread(ctx);
                const text = ctx.rest();
                const last = thread.lastReply;
                if (!text)
                    throw new UsageError('Write the new text.');
                if (!last?.dmId || last.by !== ctx.author.id)
                    throw new UsageError('The last reply here isn\'t yours to edit.');
                const user = await ctx.client.users.fetch(thread.userId);
                const dm = await user.createDM().then((c) => c.messages.fetch(last.dmId)).catch(() => null);
                if (!dm)
                    throw new NotFoundError('That reply is gone from their DMs.');
                await dm.edit({ embeds: [EmbedBuilder.from(dm.embeds[0]).setDescription(text.slice(0, 4096))] });
                const copy = last.channelMessageId ? await ctx.channel.messages.fetch(last.channelMessageId).catch(() => null) : null;
                if (copy?.author.id === ctx.client.user.id && copy.embeds[0])
                    await copy.edit({ embeds: [EmbedBuilder.from(copy.embeds[0]).setDescription(text.slice(0, 4096)).setFooter({ text: 'Sent to the member · edited' })] }).catch(() => undefined);
                await ctx.message?.delete().catch(() => undefined);
                return ctx.message ? undefined : ctx.ok('Edited.');
            },
        },
        delete: {
            name: 'delete', aliases: ['unsend'], module: M,
            description: 'Take back the last reply you sent',
            usage: 'modmail delete',
            execute: async (ctx) => {
                const { thread } = await inThread(ctx);
                const last = thread.lastReply;
                if (!last?.dmId || last.by !== ctx.author.id)
                    throw new UsageError('The last reply here isn\'t yours to delete.');
                const user = await ctx.client.users.fetch(thread.userId);
                const gone = await user.createDM().then((c) => c.messages.delete(last.dmId)).then(() => true).catch(() => false);
                if (!gone)
                    throw new NotFoundError('That reply is already gone from their DMs.');
                const copy = last.channelMessageId ? await ctx.channel.messages.fetch(last.channelMessageId).catch(() => null) : null;
                if (copy?.author.id === ctx.client.user.id && copy.embeds[0])
                    await copy.edit({ embeds: [EmbedBuilder.from(copy.embeds[0]).setFooter({ text: 'Taken back: the member no longer sees this' })] }).catch(() => undefined);
                else
                    await copy?.react('🗑️').catch(() => undefined);
                await db.update(T).set({ lastReply: null }).where(eq(T.id, thread.id));
                return ctx.ok('Taken back from their DMs.');
            },
        },
        block: {
            name: 'block', module: M,
            description: 'Stop someone using ModMail here, for good or for a while',
            usage: 'modmail block <user> [duration] [reason]',
            examples: ['modmail block @someone spam', 'modmail block @someone 7d calm down'],
            execute: async (ctx) => {
                await staffOnly(ctx);
                const user = await ctx.resolveUser(0, { fallbackToAuthor: false });
                if (!user)
                    throw new UsageError('Mention someone.');
                const ms = ctx.args[1] && /^\d+[a-z]+/i.test(ctx.args[1]) ? parseDuration(ctx.args[1]) : null;
                const reason = ctx.rest(ms ? 2 : 1).slice(0, 500) || null;
                const until = ms ? new Date(Date.now() + ms) : null;
                await db.insert(B).values({ guildId: ctx.guild.id, userId: user.id, reason, blockedBy: ctx.author.id, until })
                    .onConflictDoUpdate({ target: [B.guildId, B.userId], set: { reason, blockedBy: ctx.author.id, until, createdAt: new Date() } });
                return ctx.ok(`${user} can't use ModMail here${until ? ` until ${ts(until)}` : ''}.`);
            },
        },
        unblock: {
            name: 'unblock', module: M,
            description: 'Let someone use ModMail here again',
            usage: 'modmail unblock <user>',
            execute: async (ctx) => {
                await staffOnly(ctx);
                const user = await ctx.resolveUser(0, { fallbackToAuthor: false });
                if (!user)
                    throw new UsageError('Mention someone.');
                const gone = await db.delete(B).where(and(eq(B.guildId, ctx.guild.id), eq(B.userId, user.id))).returning();
                if (!gone.length)
                    throw new NotFoundError(`${user.username} isn't blocked.`);
                return ctx.ok(`${user} can use ModMail again.`);
            },
        },
        blocked: {
            name: 'blocked', aliases: ['blocklist'], module: M,
            description: 'Everyone blocked from ModMail here',
            usage: 'modmail blocked',
            execute: async (ctx) => {
                await staffOnly(ctx);
                const rows = await db.select().from(B).where(eq(B.guildId, ctx.guild.id)).limit(50);
                const live = rows.filter((r) => !r.until || r.until.getTime() > Date.now());
                return ctx.send({ title: 'Blocked from ModMail', description: live.length
                        ? live.map((r) => `<@${r.userId}>${r.until ? ` · until ${ts(r.until)}` : ''}${r.reason ? ` · ${r.reason.slice(0, 80)}` : ''}`).join('\n')
                        : 'Nobody.' });
            },
        },
        history: {
            name: 'history', aliases: ['logs'], module: M,
            description: 'Someone\'s past ModMail conversations, with transcripts',
            usage: 'modmail history <user>',
            execute: async (ctx) => {
                await staffOnly(ctx);
                let user = await ctx.resolveUser(0, { fallbackToAuthor: false }).catch(() => null);
                if (!user) {
                    const thread = await threadByChannel(ctx.channel.id);
                    user = thread ? await ctx.client.users.fetch(thread.userId).catch(() => null) : null;
                }
                if (!user)
                    throw new UsageError('Mention someone, or run it in their ModMail channel.');
                const rows = await db.select().from(T).where(and(eq(T.guildId, ctx.guild.id), eq(T.userId, user.id))).orderBy(desc(T.openedAt)).limit(15);
                return ctx.send({ title: `ModMail with ${user.username}`, description: rows.length
                        ? rows.map((t) => `**#${String(t.number).padStart(4, '0')}** · ${ts(t.openedAt)} · ${t.status === 'open' ? `open in <#${t.channelId}>` : `closed${t.closedBy ? ` by <@${t.closedBy}>` : ''}`}`
                            + `${t.transcriptToken ? ` · [transcript](${transcriptUrl(t.transcriptToken)})` : ''}${t.closeReason ? `\n-# ${t.closeReason.slice(0, 100)}` : ''}`).join('\n')
                        : 'No conversations yet.' });
            },
        },
    },
});
