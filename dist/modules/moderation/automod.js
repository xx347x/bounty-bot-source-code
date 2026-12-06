/**
 * Automod: bounty's own message filter.
 *
 * Rules, checked in this order, first match wins:
 *   invites   Discord invites to other servers (this server's own are fine)
 *   links     any link whose domain is not on the allow list
 *   words     blocked words and phrases, whole words only
 *   mentions  more than N people or roles pinged in one message
 *   caps      mostly capital letters, on messages long enough to tell
 *   spam      more than N messages within S seconds
 *
 * The message is always deleted. The action on top is delete (nothing more),
 * warn (a numbered case, like ,warn) or timeout. Staff with Manage Messages,
 * the owner, exempt roles and exempt channels are never checked. Edits are
 * checked too, so a link cannot be edited into a message after it passes.
 *
 * Commands live under `server automod` to stay clear of the slash limit, with
 * `,automod` as the shortcut.
 */
import { Events, PermissionFlagsBits } from 'discord.js';
import { eq, sql } from 'drizzle-orm';
import { UsageError } from '../../core/errors.js';
import { buildEmbed, ts } from '../../core/branding.js';
import { emoji } from '../../core/emoji.js';
import { logger } from '../../core/logger.js';
import { addShortcuts } from '../../core/registry.js';
import { forget, remember, TTL } from '../../core/cache.js';
import { db, schema } from '../../db/index.js';
import { isPremiumGuild, limit, LIMITS } from '../../core/premium.js';

const INVITE = /(?:discord(?:app)?\.com\/invite|discord\.gg|dsc\.gg)\/([\w-]{2,32})/i;
const LINK = /\bhttps?:\/\/([^\s/<>"']+)[^\s<>"']*/gi;
const RULE_LABEL = { invites: 'Invite link', links: 'Link', words: 'Blocked word', mentions: 'Mass mention', caps: 'Too many capitals', spam: 'Spam', newaccount: 'New account', emojis: 'Emoji spam', lines: 'Wall of text' };
const EMOJI = /<a?:\w{2,32}:\d{17,20}>|\p{Extended_Pictographic}/gu;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hostOf = (h) => h.toLowerCase().replace(/^www\./, '').split(':')[0];
const domainAllowed = (host, allowed) => allowed.some((d) => host === d || host.endsWith(`.${d}`));

export class AutomodEngine {
    client;
    /** guildId:userId → recent message timestamps, for the spam rule. */
    recent = new Map();
    /** invite code → guild id it points to (or null), so each code is looked up once. */
    inviteGuild = new Map();
    constructor(client) {
        this.client = client;
    }
    attach() {
        const run = (message) => {
            if (!message.inGuild?.() || message.author?.bot || message.webhookId)
                return;
            void this.check(message).catch((err) => logger.warn({ err }, 'automod check failed'));
        };
        this.client.on(Events.MessageCreate, run);
        this.client.on(Events.MessageUpdate, (_old, message) => {
            if (message.partial)
                return;
            run(message);
        });
        // Keep the spam memory small.
        setInterval(() => {
            const cutoff = Date.now() - 60_000;
            for (const [k, times] of this.recent) {
                const kept = times.filter((t) => t > cutoff);
                if (kept.length) this.recent.set(k, kept);
                else this.recent.delete(k);
            }
        }, 60_000).unref?.();
    }
    async config(guildId) {
        return remember(`bounty:automod:${guildId}`, TTL.guildConfig, async () => {
            const [row] = await db.select().from(schema.automodConfigs).where(eq(schema.automodConfigs.guildId, guildId)).limit(1);
            return row ?? null;
        });
    }
    static invalidate = (guildId) => forget(`bounty:automod:${guildId}`);

    exempt(message, config) {
        const member = message.member;
        if (!member)
            return true;
        if (member.id === message.guild.ownerId)
            return true;
        if (member.permissions.has(PermissionFlagsBits.ManageMessages) || member.permissions.has(PermissionFlagsBits.Administrator))
            return true;
        const channelIds = [message.channelId, message.channel?.parentId].filter(Boolean);
        if (channelIds.some((id) => config.exemptChannelIds.includes(id)))
            return true;
        return config.exemptRoleIds.some((id) => member.roles.cache.has(id));
    }

    /** Which rule a message breaks, or null. */
    async broken(message, config) {
        const text = message.content ?? '';
        // Premium rules, checked first: they are the cheapest.
        if ((config.minAccountAgeDays > 0 || config.maxEmojis > 0 || config.maxLines > 0) && (await isPremiumGuild(message.guildId))) {
            if (config.minAccountAgeDays > 0 && message.author.createdTimestamp > Date.now() - config.minAccountAgeDays * 86_400_000)
                return 'newaccount';
            if (config.maxEmojis > 0 && (text.match(EMOJI)?.length ?? 0) > config.maxEmojis)
                return 'emojis';
            if (config.maxLines > 0 && text.split('\n').length > config.maxLines)
                return 'lines';
        }
        if (config.invites) {
            const code = text.match(INVITE)?.[1];
            if (code && (await this.inviteTarget(code)) !== message.guildId)
                return 'invites';
        }
        if (config.links) {
            for (const m of text.matchAll(LINK)) {
                const host = hostOf(m[1]);
                if (/^(discord\.gg|discord(app)?\.com)$/.test(host) && !config.invites)
                    continue;
                if (!domainAllowed(host, config.allowedDomains))
                    return 'links';
            }
        }
        if (config.words.length) {
            const lower = text.toLowerCase();
            if (config.words.some((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(w)}($|[^\\p{L}\\p{N}])`, 'u').test(lower)))
                return 'words';
        }
        if (config.maxMentions > 0) {
            const count = message.mentions.users.filter((u) => !u.bot).size + message.mentions.roles.size + (message.mentions.everyone ? 1 : 0);
            if (count > config.maxMentions)
                return 'mentions';
        }
        if (config.capsPercent > 0) {
            const letters = text.replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>|https?:\/\/\S+/g, '').replace(/[^\p{L}]/gu, '');
            if (letters.length >= 12) {
                const upper = [...letters].filter((c) => c !== c.toLowerCase()).length;
                if ((upper / letters.length) * 100 >= config.capsPercent)
                    return 'caps';
            }
        }
        if (config.spamMessages > 0 && !message.editedTimestamp) {
            const key = `${message.guildId}:${message.author.id}`;
            const cutoff = Date.now() - config.spamSeconds * 1000;
            const times = [...(this.recent.get(key) ?? []).filter((t) => t > cutoff), Date.now()];
            this.recent.set(key, times);
            if (times.length > config.spamMessages)
                return 'spam';
        }
        return null;
    }

    async inviteTarget(code) {
        if (this.inviteGuild.has(code))
            return this.inviteGuild.get(code);
        const invite = await this.client.fetchInvite(code).catch(() => null);
        const guildId = invite?.guild?.id ?? null;
        this.inviteGuild.set(code, guildId);
        if (this.inviteGuild.size > 2000)
            this.inviteGuild.clear();
        return guildId;
    }

    async check(message) {
        const config = await this.config(message.guildId);
        if (!config?.enabled || this.exempt(message, config))
            return;
        const rule = await this.broken(message, config);
        if (!rule)
            return;
        const member = message.member;
        const reason = `Automod: ${RULE_LABEL[rule].toLowerCase()}`;
        await message.delete().catch(() => undefined);

        let outcome = 'Message deleted';
        if (config.action === 'warn') {
            const c = await openCase(message.guild, 'warn', member.id, this.client.user.id, reason);
            outcome = `Warned (case #${c.caseNumber})`;
        }
        else if (config.action === 'timeout' && member.moderatable) {
            const ms = config.timeoutMinutes * 60_000;
            const done = await member.timeout(ms, reason).then(() => true).catch(() => false);
            if (done) {
                const c = await openCase(message.guild, 'timeout', member.id, this.client.user.id, reason, new Date(Date.now() + ms));
                outcome = `Timed out for ${config.timeoutMinutes} min (case #${c.caseNumber})`;
            }
            else outcome = 'Message deleted (timeout failed)';
        }
        // For spam, clear the burst too, not just the last message.
        if (rule === 'spam' && message.channel?.bulkDelete) {
            const cutoff = Date.now() - config.spamSeconds * 1000;
            const burst = await message.channel.messages.fetch({ limit: 25 }).catch(() => null);
            const mine = burst?.filter((m) => m.author.id === member.id && m.createdTimestamp > cutoff);
            if (mine?.size)
                await message.channel.bulkDelete(mine, true).catch(() => undefined);
        }

        await db.update(schema.automodConfigs).set({ caught: sql `${schema.automodConfigs.caught} + 1` })
            .where(eq(schema.automodConfigs.guildId, message.guildId)).catch(() => undefined);

        // A short, self-deleting note in the channel so the person knows why.
        const note = await message.channel.send({
            content: `${emoji('shield2')} ${member}, your message was removed: **${RULE_LABEL[rule].toLowerCase()}**.`,
            plain: true,
            allowedMentions: { users: [member.id] },
        }).catch(() => null);
        if (note)
            setTimeout(() => note.delete().catch(() => undefined), 6000);

        if (config.logChannelId) {
            const log = message.guild.channels.cache.get(config.logChannelId);
            await log?.send({
                embeds: [buildEmbed({}, {
                        tone: 'danger',
                        title: `${emoji('shield2')} Automod: ${RULE_LABEL[rule]}`,
                        description: message.content ? `>>> ${message.content.slice(0, 900)}` : undefined,
                        fields: [
                            { name: 'Member', value: `${member}\n\`${member.id}\``, inline: true },
                            { name: 'Channel', value: `${message.channel}`, inline: true },
                            { name: 'Action', value: outcome, inline: true },
                            { name: 'When', value: ts(Date.now()), inline: true },
                        ],
                    })],
            }).catch(() => undefined);
        }
    }
}

async function openCase(guild, kind, targetId, moderatorId, reason, expiresAt = null) {
    const [config] = await db.insert(schema.guildModeration)
        .values({ guildId: guild.id, nextCaseNumber: 2 })
        .onConflictDoUpdate({ target: schema.guildModeration.guildId, set: { nextCaseNumber: sql `${schema.guildModeration.nextCaseNumber} + 1` } })
        .returning();
    const caseNumber = (config?.nextCaseNumber ?? 2) - 1;
    const [row] = await db.insert(schema.modCases).values({
        guildId: guild.id, caseNumber, kind, targetId, moderatorId, reason, expiresAt, restoreRoleIds: [], active: true,
    }).returning();
    return row;
}

/* ------------------------------------------------------------------ commands */
async function load(ctx) {
    return (await ctx.client.automod.config(ctx.guild.id)) ?? {
        enabled: false, invites: true, links: false, allowedDomains: [], words: [], maxMentions: 0, capsPercent: 0, minAccountAgeDays: 0, maxEmojis: 0, maxLines: 0,
        spamMessages: 0, spamSeconds: 5, action: 'delete', timeoutMinutes: 10, exemptRoleIds: [], exemptChannelIds: [], logChannelId: null, caught: 0,
    };
}
async function save(ctx, patch) {
    await db.insert(schema.guilds).values({ id: ctx.guild.id }).onConflictDoNothing();
    await db.insert(schema.automodConfigs).values({ guildId: ctx.guild.id, ...patch, updatedAt: new Date() })
        .onConflictDoUpdate({ target: schema.automodConfigs.guildId, set: { ...patch, updatedAt: new Date() } });
    await AutomodEngine.invalidate(ctx.guild.id);
}
const onOff = (v) => (v ? `${emoji('check2')} On` : `${emoji('cross2')} Off`);

const status = {
    name: 'status', aliases: ['show', 'view'], module: 'Moderation',
    description: 'What automod is watching for here',
    usage: 'server automod status',
    execute: async (ctx) => {
        const c = await load(ctx);
        const p = ctx.guildConfig.prefix;
        return ctx.send({
            title: `${emoji('shield2')} Automod ${c.enabled ? 'is on' : 'is off'}`,
            description: c.enabled ? `Caught **${c.caught.toLocaleString('en-GB')}** messages so far.` : `Turn it on with \`${p}automod enable\`.`,
            fields: [
                { name: 'Invites', value: onOff(c.invites), inline: true },
                { name: 'Links', value: c.links ? `${onOff(true)}${c.allowedDomains.length ? `\n-# allowed: ${c.allowedDomains.slice(0, 5).join(', ')}` : ''}` : onOff(false), inline: true },
                { name: 'Blocked words', value: c.words.length ? `${c.words.length}` : 'None', inline: true },
                { name: 'Mentions', value: c.maxMentions ? `Over ${c.maxMentions}` : 'Off', inline: true },
                { name: 'Caps', value: c.capsPercent ? `${c.capsPercent}%+` : 'Off', inline: true },
                { name: 'Spam', value: c.spamMessages ? `${c.spamMessages} in ${c.spamSeconds}s` : 'Off', inline: true },
                { name: 'Action', value: c.action === 'timeout' ? `Timeout ${c.timeoutMinutes} min` : c.action === 'warn' ? 'Warn' : 'Delete only', inline: true },
                { name: 'Log', value: c.logChannelId ? `<#${c.logChannelId}>` : 'None', inline: true },
                { name: 'Premium rules', value: [c.minAccountAgeDays ? `Accounts under ${c.minAccountAgeDays}d` : null, c.maxEmojis ? `Over ${c.maxEmojis} emojis` : null, c.maxLines ? `Over ${c.maxLines} lines` : null].filter(Boolean).join('\n') || 'Off', inline: true },
                { name: 'Exempt', value: [...c.exemptRoleIds.map((id) => `<@&${id}>`), ...c.exemptChannelIds.map((id) => `<#${id}>`)].join(' ') || 'Staff only', inline: true },
            ],
            footer: `Change it with ${p}automod filter, ${p}automod action, or on the dashboard.`,
        });
    },
};
const enable = {
    name: 'enable', aliases: ['on'], module: 'Moderation',
    description: 'Turn automod on', usage: 'server automod enable',
    execute: async (ctx) => { await save(ctx, { enabled: true }); return ctx.ok('Automod is on. Staff with Manage Messages are never filtered.'); },
};
const disable = {
    name: 'disable', aliases: ['off'], module: 'Moderation',
    description: 'Turn automod off', usage: 'server automod disable',
    execute: async (ctx) => { await save(ctx, { enabled: false }); return ctx.ok('Automod is off.'); },
};
const FILTERS = {
    newaccount: { key: 'minAccountAgeDays', kind: 'num', min: 1, max: 365, unit: 'days old', premium: true },
    emojis: { key: 'maxEmojis', kind: 'num', min: 1, max: 100, unit: 'emojis', premium: true },
    lines: { key: 'maxLines', kind: 'num', min: 2, max: 100, unit: 'lines', premium: true },
    invites: { key: 'invites', kind: 'bool' },
    links: { key: 'links', kind: 'bool' },
    mentions: { key: 'maxMentions', kind: 'num', min: 1, max: 50, unit: 'mentions' },
    caps: { key: 'capsPercent', kind: 'num', min: 50, max: 100, unit: '% capitals' },
    spam: { key: 'spamMessages', kind: 'num', min: 2, max: 30, unit: 'messages' },
};
const filter = {
    name: 'filter', aliases: ['rule', 'set'], module: 'Moderation',
    description: 'Turn a rule on or off, or set its limit',
    usage: 'server automod filter <invites|links|mentions|caps|spam|newaccount|emojis|lines> <on|off|number> [seconds]',
    examples: ['automod filter invites on', 'automod filter mentions 5', 'automod filter caps 70', 'automod filter spam 5 4'],
    execute: async (ctx) => {
        const name = ctx.args[0]?.toLowerCase();
        const spec = FILTERS[name];
        if (!spec)
            throw new UsageError('Which rule?', 'invites, links, mentions, caps, spam, or with premium: newaccount, emojis, lines');
        if (spec.premium && !['off', '0'].includes(ctx.args[1]?.toLowerCase() ?? '') && !(await isPremiumGuild(ctx.guild.id)))
            throw new UsageError(`The ${name} filter is a premium feature.`, `See ${ctx.guildConfig.prefix}premium for how to get it.`);
        const raw = ctx.args[1]?.toLowerCase();
        if (spec.kind === 'bool') {
            if (!['on', 'off', 'true', 'false', 'yes', 'no'].includes(raw ?? ''))
                throw new UsageError('On or off?');
            const v = ['on', 'true', 'yes'].includes(raw);
            await save(ctx, { [spec.key]: v });
            return ctx.ok(`${name[0].toUpperCase() + name.slice(1)} filter is ${v ? 'on' : 'off'}.`);
        }
        if (raw === 'off' || raw === '0') {
            await save(ctx, { [spec.key]: 0 });
            return ctx.ok(`${name[0].toUpperCase() + name.slice(1)} filter is off.`);
        }
        const n = Number(raw);
        if (!Number.isInteger(n) || n < spec.min || n > spec.max)
            throw new UsageError(`Give a number from ${spec.min} to ${spec.max}, or off.`);
        const patch = { [spec.key]: n };
        if (name === 'spam' && ctx.args[2]) {
            const s = Number(ctx.args[2]);
            if (!Number.isInteger(s) || s < 2 || s > 60)
                throw new UsageError('Seconds must be 2 to 60.');
            patch.spamSeconds = s;
        }
        await save(ctx, patch);
        return ctx.ok(name === 'spam'
            ? `More than **${n}** messages in **${patch.spamSeconds ?? (await load(ctx)).spamSeconds}s** now counts as spam.`
            : name === 'newaccount' ? `Messages from accounts younger than **${n} days** are now removed.`
                : `Filter set: more than **${n}** ${spec.unit}${name === 'caps' ? '' : ' in one message'}.`);
    },
};
const cleanWords = (ctx, from) => ctx.args.slice(from).join(' ').split(',').map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2 && w.length <= 60);
const addword = {
    name: 'addword', aliases: ['block'], module: 'Moderation',
    description: 'Block words or phrases (separate with commas)',
    usage: 'server automod addword <word, phrase…>', examples: ['automod addword badword, another phrase'],
    execute: async (ctx) => {
        const add = cleanWords(ctx, 0);
        if (!add.length)
            throw new UsageError('Which words? Separate phrases with commas.');
        const c = await load(ctx);
        const max = await limit(ctx.guild.id, 'automodWords');
        const words = [...new Set([...c.words, ...add])];
        if (words.length > max)
            throw new UsageError(`This server can block up to ${max} words (${c.words.length} now)${max < LIMITS.automodWords.premium ? `. Premium raises it to ${LIMITS.automodWords.premium}` : ''}.`);
        await save(ctx, { words });
        await ctx.message?.delete().catch(() => undefined);
        return ctx.ok(`Blocked ${add.length} word${add.length === 1 ? '' : 's'}. ${words.length} in total.${c.enabled ? '' : ' Automod is off; turn it on with automod enable.'}`);
    },
};
const removeword = {
    name: 'removeword', aliases: ['unblock'], module: 'Moderation',
    description: 'Unblock words or phrases', usage: 'server automod removeword <word, phrase…>',
    execute: async (ctx) => {
        const drop = new Set(cleanWords(ctx, 0));
        const c = await load(ctx);
        const words = c.words.filter((w) => !drop.has(w));
        await save(ctx, { words });
        return ctx.ok(`Unblocked ${c.words.length - words.length}. ${words.length} left.`);
    },
};
const allow = {
    name: 'allow', aliases: ['allowdomain'], module: 'Moderation',
    description: 'Let links to a website through the link filter', usage: 'server automod allow <domain>', examples: ['automod allow youtube.com'],
    execute: async (ctx) => {
        const d = hostOf((ctx.args[0] ?? '').replace(/^https?:\/\//i, '').split('/')[0]);
        if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d))
            throw new UsageError('Give a domain, like youtube.com.');
        const c = await load(ctx);
        await save(ctx, { allowedDomains: [...new Set([...c.allowedDomains, d])].slice(0, 100) });
        return ctx.ok(`Links to **${d}** are allowed.`);
    },
};
const disallow = {
    name: 'disallow', aliases: ['removedomain'], module: 'Moderation',
    description: 'Stop allowing a website', usage: 'server automod disallow <domain>',
    execute: async (ctx) => {
        const d = hostOf((ctx.args[0] ?? '').replace(/^https?:\/\//i, '').split('/')[0]);
        const c = await load(ctx);
        await save(ctx, { allowedDomains: c.allowedDomains.filter((x) => x !== d) });
        return ctx.ok(`Links to **${d}** are no longer allowed.`);
    },
};
const action = {
    name: 'action', aliases: ['punishment'], module: 'Moderation',
    description: 'What happens on top of deleting the message',
    usage: 'server automod action <delete|warn|timeout> [minutes]', examples: ['automod action warn', 'automod action timeout 15'],
    execute: async (ctx) => {
        const a = ctx.args[0]?.toLowerCase();
        if (!['delete', 'warn', 'timeout'].includes(a ?? ''))
            throw new UsageError('delete, warn or timeout?');
        const patch = { action: a };
        if (a === 'timeout' && ctx.args[1]) {
            const m = Number(ctx.args[1]);
            if (!Number.isInteger(m) || m < 1 || m > 10080)
                throw new UsageError('Minutes must be 1 to 10080 (a week).');
            patch.timeoutMinutes = m;
        }
        await save(ctx, patch);
        return ctx.ok(a === 'timeout' ? `Breaking a rule now times people out for ${patch.timeoutMinutes ?? (await load(ctx)).timeoutMinutes} minutes.` : a === 'warn' ? 'Breaking a rule now gives a warning case.' : 'Breaking a rule now just deletes the message.');
    },
};
const exempt = {
    name: 'exempt', aliases: ['ignore'], module: 'Moderation',
    description: 'Never filter a role or channel (run again to undo)', usage: 'server automod exempt <@role|#channel>',
    execute: async (ctx) => {
        const raw = ctx.args[0] ?? '';
        const c = await load(ctx);
        const channelId = raw.match(/^<#(\d{17,20})>$/)?.[1] ?? (ctx.guild.channels.cache.has(raw) ? raw : null);
        if (channelId) {
            const has = c.exemptChannelIds.includes(channelId);
            await save(ctx, { exemptChannelIds: has ? c.exemptChannelIds.filter((x) => x !== channelId) : [...c.exemptChannelIds, channelId] });
            return ctx.ok(has ? `<#${channelId}> is filtered again.` : `<#${channelId}> is exempt.`);
        }
        const role = await ctx.resolveRole(0);
        const has = c.exemptRoleIds.includes(role.id);
        await save(ctx, { exemptRoleIds: has ? c.exemptRoleIds.filter((x) => x !== role.id) : [...c.exemptRoleIds, role.id] });
        return ctx.ok(has ? `${role} is filtered again.` : `${role} is exempt.`);
    },
};
const log = {
    name: 'log', aliases: ['logs'], module: 'Moderation',
    description: 'Where automod reports what it removed', usage: 'server automod log <#channel|off>',
    execute: async (ctx) => {
        const raw = ctx.args[0] ?? '';
        if (raw.toLowerCase() === 'off') {
            await save(ctx, { logChannelId: null });
            return ctx.ok('Automod will not log.');
        }
        const id = raw.match(/^<#(\d{17,20})>$/)?.[1] ?? raw;
        const ch = ctx.guild.channels.cache.get(id);
        if (!ch?.isTextBased())
            throw new UsageError('Mention a text channel, or say off.');
        await save(ctx, { logChannelId: ch.id });
        return ctx.ok(`Automod logs go to ${ch}.`);
    },
};

export const automodGroup = {
    name: 'automod',
    aliases: ['automoderation'],
    module: 'Moderation',
    description: 'rival\'s own filter for invites, links, words, mentions, caps and spam',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    subcommands: { status, enable, disable, filter, addword, removeword, allow, disallow, action, exempt, log },
};
addShortcuts({ automod: 'server automod', automoderation: 'server automod' });
