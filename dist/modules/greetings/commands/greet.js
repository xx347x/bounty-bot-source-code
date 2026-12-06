/**
 * `,welcome …`, `,goodbye …`, `,boostmsg …`
 *
 * One builder, three trees. The three differ only in which row they write and
 * a few words of copy, so generating them keeps the behaviour identical —
 * which matters, because a server owner who learns `,welcome` has also
 * learned the other two.
 */
import { premiumOff } from '../../../core/premium.js';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { needExtra } from '../../../core/extras.js';
import { db, schema } from '../../../db/index.js';
import { GreetingEngine, embedOf, render, substitute as substituteText, VARIABLES, previewContext, withCard } from '../engine.js';
async function save(ctx, kind, patch) {
    await db.insert(schema.greetConfigs)
        .values({ guildId: ctx.guild.id, kind, ...patch })
        .onConflictDoUpdate({
        target: [schema.greetConfigs.guildId, schema.greetConfigs.kind],
        set: { ...patch, updatedAt: new Date() },
    });
    await GreetingEngine.invalidate(ctx.guild.id, kind);
}
async function load(ctx, kind) {
    return ctx.client.greetings.config(ctx.guild.id, kind);
}
function resolveChannel(ctx) {
    const raw = ctx.args[0];
    if (!raw)
        throw new UsageError('Name a channel.');
    const id = raw.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
    const channel = id
        ? ctx.guild.channels.cache.get(id)
        : ctx.guild.channels.cache.find((c) => c.name === raw.replace(/^#/, ''));
    if (!channel || (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)) {
        throw new UsageError(`No text channel matched \`${raw.slice(0, 40)}\`.`);
    }
    const perms = channel.permissionsFor(ctx.me);
    const need = [[PermissionFlagsBits.ViewChannel, 'View Channel'], [PermissionFlagsBits.SendMessages, 'Send Messages'], [PermissionFlagsBits.EmbedLinks, 'Embed Links'], [PermissionFlagsBits.AttachFiles, 'Attach Files']];
    const missing = need.filter(([bit]) => !perms?.has(bit)).map(([, label]) => label);
    if (missing.length) {
        throw new UsageError(`rival can't post in ${channel}.`, `It is missing ${missing.join(', ')} there.`);
    }
    return channel;
}
const WORDS = {
    welcome: {
        noun: 'welcome card',
        trigger: 'someone joins',
        sample: '{user} joined. You are our {guild.count.ordinal} member.',
    },
    goodbye: {
        noun: 'goodbye card',
        trigger: 'someone leaves',
        sample: '{user.name} left. {guild.count} left in {guild.name}.',
    },
    boost: {
        noun: 'boost card',
        trigger: 'someone boosts the server',
        sample: 'Thank you {user}, that is boost number {guild.boosts}.',
    },
};
function buildTree(kind, name, aliases) {
    const w = WORDS[kind];
    const children = [
        {
            name: 'channel', aliases: ['setup', 'set'], module: 'Utility',
            description: `Choose where the ${w.noun} is posted`,
            usage: `${name} channel <#channel>`,
            execute: async (ctx) => {
                const channel = resolveChannel(ctx);
                await save(ctx, kind, { channelId: channel.id, enabled: true });
                const existing = await load(ctx, kind);
                return ctx.ok(`${cap(w.noun)}s go to ${channel}.` +
                    (existing?.content || existing?.embedJson
                        ? ''
                        : `\nSet what it says with \`${ctx.guildConfig.prefix}${name} message <text>\`.`));
            },
        },
        {
            name: 'message', aliases: ['msg', 'text'], module: 'Utility',
            description: `Set the text sent when ${w.trigger}`,
            usage: `${name} message <text>`,
            examples: [`${name} message ${w.sample}`],
            execute: async (ctx) => {
                const text = ctx.rest();
                if (!text) {
                    throw new UsageError('Give the message text.', `Try: \`${ctx.guildConfig.prefix}${name} message ${w.sample}\``);
                }
                if (text.length > 1900)
                    throw new UsageError('Keep it under 1900 characters.');
                await save(ctx, kind, { content: text, layout: null, enabled: true });
                return ctx.ok(`Saved. Preview it with \`${ctx.guildConfig.prefix}${name} test\`.`);
            },
        },
        {
            name: 'embed', module: 'Utility',
            description: `Set the ${w.noun} from embed JSON`,
            usage: `${name} embed <json|none>`,
            execute: async (ctx) => {
                const raw = ctx.rest().replace(/^```(?:json)?|```$/g, '').trim();
                if (!raw || raw.toLowerCase() === 'none') {
                    await save(ctx, kind, { embedJson: null });
                    return ctx.ok(`The ${w.noun} is plain text now.`);
                }
                let parsed;
                try {
                    parsed = JSON.parse(raw);
                }
                catch {
                    throw new UsageError('That is not valid JSON.', 'Build it at discohook.org, then paste the embed object here.');
                }
                // Discohook and the embed builder export the whole message; take its first embed, and
                // its text too when nothing is set yet.
                const embed = embedOf(parsed);
                if (!embed)
                    throw new UsageError('There is no embed in that JSON.', 'It needs at least a title, description, field or image.');
                const patch = { embedJson: embed, layout: null, enabled: true };
                if (typeof parsed.content === 'string' && parsed.content.trim()) {
                    const existing = await load(ctx, kind);
                    if (!existing?.content)
                        patch.content = parsed.content.slice(0, 1900);
                }
                await save(ctx, kind, patch);
                return ctx.ok(`Embed saved. Check it with \`${ctx.guildConfig.prefix}${name} test\`.`);
            },
        },
        {
            name: 'card', aliases: ['image', 'imagecard'], module: 'Utility',
            description: `A picture card with the ${w.noun}: avatar, server name and member number`,
            usage: `${name} card <on|off|color #hex|background <link|none>>`,
            examples: [`${name} card on`, `${name} card color #b5bac1`, `${name} card background https://i.imgur.com/banner.png`],
            execute: async (ctx) => {
                const config = await load(ctx, kind);
                const current = config?.imageCard ?? { enabled: false };
                const sub = (ctx.args[0] ?? '').toLowerCase();
                const p = ctx.guildConfig.prefix;
                if (sub === 'on' || sub === 'off') {
                    await save(ctx, kind, { imageCard: { ...current, enabled: sub === 'on' } });
                    return ctx.ok(sub === 'on'
                        ? `The ${w.noun} now comes with a picture card. See it with \`${p}${name} test\`.` + (config?.channelId ? '' : `\nPick where it goes: \`${p}${name} channel #channel\`.`)
                        : `No picture card on the ${w.noun} any more.`);
                }
                if (sub === 'color' || sub === 'colour') {
                    const hex = (ctx.args[1] ?? '').replace(/^#/, '');
                    if (!/^[0-9a-f]{6}$/i.test(hex))
                        throw new UsageError('Give a hex colour.', `Example: \`${p}${name} card color #b5bac1\``);
                    await needExtra(ctx, 'greet.cardstyle');
                    await save(ctx, kind, { imageCard: { ...current, enabled: true, color: `#${hex.toLowerCase()}` } });
                    return ctx.ok(`Card colour set to **#${hex.toLowerCase()}**.`);
                }
                if (sub === 'background' || sub === 'bg' || sub === 'banner') {
                    const url = ctx.args[1] ?? '';
                    if (!url || url.toLowerCase() === 'none') {
                        await save(ctx, kind, { imageCard: { ...current, background: null } });
                        return ctx.ok('The card uses the server banner (or icon) as its background again.');
                    }
                    if (!/^https:\/\/\S+$/i.test(url) || url.length > 500)
                        throw new UsageError('Give an https link to an image.');
                    await needExtra(ctx, 'greet.cardstyle');
                    await save(ctx, kind, { imageCard: { ...current, enabled: true, background: url } });
                    return ctx.ok('Background saved.');
                }
                return ctx.ok([
                    `Picture card: **${current.enabled ? 'on' : 'off'}**${current.color ? ` · colour **${current.color}**` : ''}${current.background ? ' · custom background' : ''}`,
                    premiumOff() ? `-# \`${p}${name} card on\` · \`${p}${name} card color #hex\` · \`${p}${name} card background <link|none>\`` : `-# \`${p}${name} card on\` · ⭐ \`${p}${name} card color #hex\` · ⭐ \`${p}${name} card background <link|none>\` (⭐ Premium)`,
                ].join('\n'));
            },
        },
        {
            name: 'test', aliases: ['preview'], module: 'Utility',
            botPermissions: [PermissionFlagsBits.SendMessages],
            description: `Send yourself a preview of the ${w.noun}`,
            execute: async (ctx) => {
                const config = await load(ctx, kind);
                if (!config)
                    throw new UsageError(`No ${w.noun} is set up yet.`);
                const context = previewContext(ctx.member);
                const payload = await withCard(config, context, render(config, context, kind), kind);
                // The preview goes where the real one would, so it also shows whether bounty can post
                // there; with no channel set (DMs only), it is shown here.
                const target = (config.channelId && ctx.guild.channels.cache.get(config.channelId)) || ctx.channel;
                const perms = target?.permissionsFor?.(ctx.me);
                if (!target || !perms?.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.SendMessages)) {
                    throw new UsageError(`rival can't post in ${target ?? 'that channel'}.`, 'It needs View Channel, Send Messages, Embed Links and Attach Files there.');
                }
                try {
                    await target.send(payload);
                }
                catch (err) {
                    throw new UsageError(`Discord refused the ${w.noun}: ${String(err?.message ?? err).slice(0, 200)}`, `Check the message with \`${ctx.guildConfig.prefix}${name} config\`, or start again with \`${ctx.guildConfig.prefix}${name} message <text>\`.`);
                }
                const notes = [];
                if (!config.channelId)
                    notes.push(`No channel is set, so the real one ${config.dmEnabled ? 'only goes to DMs' : 'goes nowhere'}. Set one with \`${ctx.guildConfig.prefix}${name} channel #channel\`.`);
                else if (!config.enabled)
                    notes.push(`It is paused. Turn it back on with \`${ctx.guildConfig.prefix}${name} toggle\`.`);
                if (config.dmEnabled && config.dmContent && kind !== 'goodbye') {
                    const dm = await Promise.resolve().then(() => ctx.author.send({ content: substituteText(config.dmContent, context) })).then(() => true).catch(() => false);
                    notes.push(dm ? 'The DM was sent to you too.' : 'The DM could not reach you (your DMs are closed).');
                }
                return ctx.ok(`${target.id === ctx.channel?.id ? 'That is' : `Sent to ${target}. That is`} what it looks like when ${w.trigger}.${notes.length ? `\n-# ${notes.join(' ')}` : ''}`);
            },
        },
        {
            name: 'delete', aliases: ['deleteafter', 'cleanup'], module: 'Utility',
            description: `Delete the ${w.noun} after a number of seconds`,
            usage: `${name} delete <seconds|off>`,
            execute: async (ctx) => {
                const raw = ctx.args[0]?.toLowerCase();
                if (!raw || raw === 'off' || raw === 'never') {
                    await save(ctx, kind, { deleteAfter: 0 });
                    return ctx.ok(`${cap(w.noun)}s stay in the channel.`);
                }
                const seconds = Number.parseInt(raw, 10);
                if (Number.isNaN(seconds) || seconds < 5 || seconds > 3600) {
                    throw new UsageError('Give a number of seconds between 5 and 3600, or `off`.');
                }
                await save(ctx, kind, { deleteAfter: seconds });
                return ctx.ok(`${cap(w.noun)}s are removed after ${seconds} seconds.`);
            },
        },
        {
            name: 'variables', aliases: ['vars', 'placeholders'], module: 'Utility',
            description: 'List every variable you can put in the message',
            execute: async (ctx) => ctx.send({
                title: 'Variables',
                description: VARIABLES.map(([token, what]) => `\`${token}\` — ${what}`).join('\n'),
                footer: 'They work in the text, the embed, and the DM',
            }),
        },
        {
            name: 'toggle', aliases: ['enable', 'disable'], module: 'Utility',
            description: `Turn the ${w.noun} on or off without losing it`,
            execute: async (ctx) => {
                const config = await load(ctx, kind);
                if (!config)
                    throw new UsageError(`No ${w.noun} is set up yet.`);
                await save(ctx, kind, { enabled: !config.enabled });
                return ctx.ok(config.enabled
                    ? `${cap(w.noun)}s are paused. Everything is kept.`
                    : `${cap(w.noun)}s are back on.`);
            },
        },
        {
            name: 'config', aliases: ['show', 'view'], module: 'Utility',
            description: `Show the current ${w.noun} setup`,
            execute: async (ctx) => {
                const config = await load(ctx, kind);
                if (!config) {
                    return ctx.warn(`Nothing set up. Start with \`${ctx.guildConfig.prefix}${name} channel #channel\`.`);
                }
                return ctx.send({
                    title: cap(w.noun),
                    fields: [
                        { name: 'Channel', value: config.channelId ? `<#${config.channelId}>` : 'Not set', inline: true },
                        { name: 'Status', value: config.enabled ? 'On' : 'Paused', inline: true },
                        { name: 'Auto delete', value: config.deleteAfter ? `${config.deleteAfter}s` : 'Off', inline: true },
                        { name: 'Message', value: config.content ? `\`\`\`${config.content.slice(0, 500)}\`\`\`` : 'None' },
                        { name: 'Style', value: config.layout?.blocks?.length ? 'Card (built on the dashboard)' : config.embedJson ? 'Embed' : 'Text', inline: true },
                        ...(kind === 'welcome' ? [{
                                name: 'Auto roles',
                                value: config.autoRoleIds.length
                                    ? config.autoRoleIds.map((id) => `<@&${id}>`).join(' ')
                                    : 'None',
                            }] : []),
                    ],
                });
            },
        },
        {
            name: 'reset', module: 'Utility',
            description: `Delete the ${w.noun} setup`,
            execute: async (ctx) => {
                await db.delete(schema.greetConfigs).where(sqlAnd(ctx.guild.id, kind));
                await GreetingEngine.invalidate(ctx.guild.id, kind);
                return ctx.ok(`${cap(w.noun)} setup deleted.`);
            },
        },
    ];
    // Only joining gets a DM and auto roles; there is nobody to DM on leave.
    if (kind !== 'goodbye') {
        children.push({
            name: 'dm', module: 'Utility',
            description: 'Send the message privately instead of in a channel',
            usage: `${name} dm <text|off>`,
            execute: async (ctx) => {
                const text = ctx.rest();
                if (!text || text.toLowerCase() === 'off') {
                    await save(ctx, kind, { dmEnabled: false, dmContent: null });
                    return ctx.ok('DMs turned off.');
                }
                await save(ctx, kind, { dmEnabled: true, dmContent: text.slice(0, 1900) });
                return ctx.ok('Saved. People with closed DMs are skipped quietly.');
            },
        });
    }
    if (kind === 'welcome') {
        children.push({
            name: 'autorole', aliases: ['roles'], module: 'Utility',
            description: 'Give new members a role automatically',
            usage: 'welcome autorole <@role>',
            botPermissions: [PermissionFlagsBits.ManageRoles],
            execute: async (ctx) => {
                const role = await ctx.resolveRole(0);
                if (role.managed)
                    throw new UsageError(`${role} belongs to an integration.`);
                if (ctx.me.roles.highest.comparePositionTo(role) <= 0) {
                    throw new UsageError(`${role} sits above Rival's highest role.`, 'Drag the Rival role above it in Server Settings → Roles.');
                }
                const config = await load(ctx, kind);
                const current = config?.autoRoleIds ?? [];
                const has = current.includes(role.id);
                const next = has ? current.filter((id) => id !== role.id) : [...current, role.id];
                if (next.length > 8)
                    throw new UsageError('Eight auto roles is the limit.');
                await save(ctx, kind, { autoRoleIds: next });
                return ctx.ok(has ? `${role} removed from auto roles.` : `New members will get ${role}.`);
            },
        });
    }
    return {
        name,
        aliases,
        module: 'Utility',
        description: `Configure what happens when ${w.trigger}`,
        userPermissions: [PermissionFlagsBits.ManageGuild],
        subcommands: Object.fromEntries(children.map((c) => [c.name, c])),
    };
}
// Kept local so the tree builder above stays readable.
import { and, eq } from 'drizzle-orm';
const sqlAnd = (guildId, kind) => and(eq(schema.greetConfigs.guildId, guildId), eq(schema.greetConfigs.kind, kind));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const welcome = defineCommand(buildTree('welcome', 'welcome', ['welcomer', 'greet']));
export const goodbye = defineCommand(buildTree('goodbye', 'goodbye', ['leave', 'farewell']));
export const boostmsg = defineCommand(buildTree('boost', 'boostmsg', ['boostmessage', 'boostchannel']));
//# sourceMappingURL=greet.js.map