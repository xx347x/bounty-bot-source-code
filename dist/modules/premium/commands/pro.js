/**
 * Pro: server tools, free for everyone. Premium (the `pro.full` extra in core/extras.js) lifts the caps:
 * stickers in the emoji pack, transcripts up to 2,000 messages instead of 100, member lists past 500 rows.
 *
 *   /pro emojis       every emoji and sticker in the server, as a zip
 *   /pro transcript   this channel's recent messages as a readable HTML page
 *   /pro members      a spreadsheet (CSV) of members: joined, created, roles, bot or not
 *   /pro roles        roles with colours, member counts and key permissions (CSV)
 *   /pro channels     the channel layout with categories and slowmode (JSON)
 *   /pro invites      every invite with its uses and creator (CSV)
 *   /pro bans         the ban list with reasons (CSV)
 *   /pro avatar       someone's avatar and banner in full size, every format
 *   /pro audit        Premium only: a security check (dangerous permissions, admin bots, loose channels)
 *   /pro newaccounts  Premium only: members with new accounts (CSV)
 *   /pro boosters     Premium only: boosters and since when (CSV)
 *   /pro perks        what Premium unlocks, and whether you have it
 *
 * Each export respects Discord permissions: you need the permission the information is behind.
 */
import { AttachmentBuilder, ContainerBuilder, FileBuilder, MessageFlags, PermissionFlagsBits, TextDisplayBuilder } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { PermissionError, UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import * as premium from '../../../core/premium.js';
import { hasExtra } from '../../../core/extras.js';
import { readCommandOptions } from '../../../core/options.js';
import { makeZip } from '../../lookups/sitegrab.js';

const MB = 1024 * 1024;
const DAYS_OPTION = { name: 'days', type: 'integer', minValue: 1, maxValue: 365, description: 'Accounts newer than this many days (default 30)' };

/** What free servers get from the tools that have a cap. */
const FREE = { transcript: 100, members: 500 };
const PREMIUM_LINE = (what) => `\n-# ${emoji('prem_crown')} **Premium** · ${what} · \`/premium buy\``;
const needGuild = (ctx) => {
    if (!ctx.guild)
        throw new UsageError('Use this in a server.');
};
const needPerm = (ctx, perm, label) => {
    if (!ctx.member?.permissions?.has(perm))
        throw new PermissionError(`You need **${label}** to export this.`);
};
const csv = (rows) => rows.map((r) => r.map((v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(',')).join('\n');
const safeName = (s) => String(s).replace(/[^a-z0-9._-]+/gi, '_').slice(0, 60) || 'server';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** A clean card with the file attached under it (Components V2 shows an attachment only when a component points at it). */
const file = (ctx, data, name, summary) => ctx.send({
    components: [new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${emoji('check2_green')} ${summary}\n-# ${name} · ${data.length >= MB ? `${(data.length / MB).toFixed(1)} MB` : `${Math.ceil(data.length / 1024)} KB`}`))
        .addFileComponents(new FileBuilder().setURL(`attachment://${name}`))],
    flags: MessageFlags.IsComponentsV2,
    files: [new AttachmentBuilder(data, { name })],
});

/* ------------------------------------------------------------------ the security check */

const DANGER = [
    ['Administrator', 'Administrator'], ['ManageGuild', 'Manage Server'], ['ManageRoles', 'Manage Roles'], ['ManageChannels', 'Manage Channels'],
    ['BanMembers', 'Ban Members'], ['KickMembers', 'Kick Members'], ['ManageWebhooks', 'Manage Webhooks'], ['MentionEveryone', 'Mention @everyone'],
    ['ManageMessages', 'Manage Messages'], ['ModerateMembers', 'Timeout Members'], ['ManageGuildExpressions', 'Manage Expressions'],
];
const names = (list, max = 6) => (list.length > max ? `${list.slice(0, max).join(', ')} and ${list.length - max} more` : list.join(', '));

/**
 * Reads a server's roles, members and channel overrides and lists what could let one account do a lot
 * of damage. Changes nothing. `members` is a collection of fetched members. Returns { score, findings }
 * with each finding { level: 'bad' | 'warn' | 'ok', title, detail }, worst first.
 */
export function auditServer(guild, members) {
    const findings = [];
    let score = 100;
    const add = (level, cost, title, detail = '') => { findings.push({ level, title, detail }); score -= cost; };
    const has = (perms, flag) => Boolean(perms?.has?.(PermissionFlagsBits[flag], false));
    const roles = [...guild.roles.cache.values()];
    const everyone = guild.roles.everyone ?? roles.find((r) => r.id === guild.id);
    const people = [...members.values()];
    const holders = (role) => people.filter((m) => m.roles.cache.has(role.id));

    // 1. What @everyone can do.
    const open = DANGER.filter(([flag]) => has(everyone?.permissions, flag)).map(([, label]) => label);
    if (open.length)
        add('bad', 30, '@everyone has dangerous permissions', `${names(open)}. Every member, including one who joined a minute ago, can use these.`);
    else
        add('ok', 0, '@everyone has no dangerous permissions');

    // 2. Administrator: people and bots.
    const adminRoles = roles.filter((r) => r.id !== guild.id && has(r.permissions, 'Administrator'));
    const adminPeople = people.filter((m) => !m.user.bot && m.id !== guild.ownerId && adminRoles.some((r) => m.roles.cache.has(r.id)));
    const adminBots = people.filter((m) => m.user.bot && m.id !== guild.client?.user?.id && adminRoles.some((r) => m.roles.cache.has(r.id)));
    if (adminPeople.length > 5)
        add('bad', 15, `${adminPeople.length} people have Administrator`, `${names(adminPeople.map((m) => m.user.username))}. Any one of them (or anyone who gets into their account) can delete everything.`);
    else if (adminPeople.length)
        add('warn', 5, `${adminPeople.length} ${adminPeople.length === 1 ? 'person has' : 'people have'} Administrator besides the owner`, names(adminPeople.map((m) => m.user.username)));
    else
        add('ok', 0, 'Nobody but the owner has Administrator');
    if (adminBots.length)
        add(adminBots.length > 2 ? 'bad' : 'warn', adminBots.length > 2 ? 12 : 6, `${adminBots.length} other ${adminBots.length === 1 ? 'bot has' : 'bots have'} Administrator`, `${names(adminBots.map((m) => m.user.username))}. A bot rarely needs it: give each one only the permissions it uses.`);

    // 3. Powerful roles that many people hold.
    const wide = roles.filter((r) => r.id !== guild.id && !r.managed && !has(r.permissions, 'Administrator')
        && ['ManageGuild', 'ManageRoles', 'ManageChannels', 'BanMembers', 'ManageWebhooks'].some((f) => has(r.permissions, f)))
        .map((r) => ({ r, n: holders(r).length })).filter((x) => x.n >= 10).sort((a, b) => b.n - a.n);
    if (wide.length)
        add('warn', 8, `${wide.length} powerful ${wide.length === 1 ? 'role is' : 'roles are'} held by 10 or more members`, names(wide.map((x) => `${x.r.name} (${x.n})`)));

    // 4. Roles that can ping everyone.
    const pingers = roles.filter((r) => r.id !== guild.id && !r.managed && !has(r.permissions, 'Administrator') && has(r.permissions, 'MentionEveryone'));
    if (pingers.length > 3)
        add('warn', 5, `${pingers.length} roles can mention @everyone`, names(pingers.map((r) => r.name)));

    // 5. Channels that hand @everyone something it does not have server-wide.
    const loose = [];
    for (const ch of guild.channels.cache.values()) {
        const ow = ch.permissionOverwrites?.cache?.get(guild.id);
        if (!ow)
            continue;
        const given = [['MentionEveryone', 'mention @everyone'], ['ManageWebhooks', 'manage webhooks'], ['ManageMessages', 'manage messages'], ['ManageChannels', 'manage the channel'], ['ManageRoles', 'manage permissions']]
            .filter(([flag]) => has(ow.allow, flag)).map(([, label]) => label);
        if (given.length)
            loose.push(`#${ch.name} (${given.join(', ')})`);
    }
    if (loose.length)
        add('bad', 15, `${loose.length} ${loose.length === 1 ? 'channel lets' : 'channels let'} @everyone do staff things`, names(loose, 5));
    else
        add('ok', 0, 'No channel gives @everyone staff permissions');

    // 6. Server settings.
    if (!guild.mfaLevel)
        add('warn', 8, 'Moderators are not required to have 2FA', 'Server Settings > Safety Setup > require 2FA for moderator actions. It stops a stolen password being enough.');
    else
        add('ok', 0, 'Moderators need 2FA');
    if ((guild.verificationLevel ?? 0) < 1)
        add('warn', 6, 'No verification level', 'Anyone can talk the moment they join, without even a verified email.');
    if ((guild.explicitContentFilter ?? 0) < 2 && guild.features?.includes?.('COMMUNITY') === false)
        add('warn', 3, 'Media from members is not scanned', 'Set the explicit media filter to scan everyone.');

    // 7. Where bounty sits, because antinuke can only act on roles below it.
    const me = guild.members.me;
    if (me) {
        const above = roles.filter((r) => r.id !== guild.id && !r.managed && r.comparePositionTo(me.roles.highest) > 0
            && DANGER.slice(0, 7).some(([flag]) => has(r.permissions, flag)));
        if (above.length)
            add('warn', 6, `${above.length} staff ${above.length === 1 ? 'role sits' : 'roles sit'} above rival`, `${names(above.map((r) => r.name))}. rival can't take a role off, or punish, anyone holding these. Drag rival's role higher.`);
        else
            add('ok', 0, "rival's role is above every staff role");
    }
    const order = { bad: 0, warn: 1, ok: 2 };
    findings.sort((a, b) => order[a.level] - order[b.level]);
    return { score: Math.max(score, 0), findings };
}

const leaf = (name, description, usage, run, extra = {}) => [name, {
    name, module: 'Utility', description, usage: `pro ${name}${usage ? ` ${usage}` : ''}`, examples: [`pro ${name}`],
    cooldown: { uses: 2, windowMs: 60_000, scope: 'user' }, ...extra,
    execute: async (ctx) => run(ctx, await hasExtra(ctx, 'pro.full')),
}];

const LEAVES = [
    leaf('emojis', 'Download every emoji in this server as a zip (Premium: stickers too)', null, async (ctx, full) => {
        needGuild(ctx);
        const emojis = [...(await ctx.guild.emojis.fetch()).values()];
        const everySticker = [...(await ctx.guild.stickers.fetch().catch(() => new Map())).values()];
        const stickers = full ? everySticker : [];
        if (!emojis.length && !everySticker.length)
            throw new UsageError('This server has no custom emojis or stickers.');
        const files = [];
        let size = 0;
        for (const e of emojis) {
            const url = e.imageURL({ extension: e.animated ? 'gif' : 'png', size: 128 });
            const res = await fetch(url, { signal: AbortSignal.timeout(8000) }).catch(() => null);
            if (!res?.ok)
                continue;
            const data = Buffer.from(await res.arrayBuffer());
            size += data.length;
            if (size > 9 * MB)
                break;
            files.push({ name: `emojis/${safeName(e.name)}_${e.id}.${e.animated ? 'gif' : 'png'}`, data });
        }
        for (const s of stickers) {
            const res = await fetch(s.url, { signal: AbortSignal.timeout(8000) }).catch(() => null);
            if (!res?.ok)
                continue;
            const data = Buffer.from(await res.arrayBuffer());
            size += data.length;
            if (size > 9.5 * MB)
                break;
            files.push({ name: `stickers/${safeName(s.name)}_${s.id}.${s.format === 4 ? 'gif' : 'png'}`, data });
        }
        if (!files.length)
            throw new UsageError('This server has stickers but no custom emojis.', 'The sticker pack comes with Premium: `/premium buy`.');
        return file(ctx, makeZip(files), `${safeName(ctx.guild.name)}-emojis.zip`, `**${files.length}** files from ${ctx.guild.name}.${!full && everySticker.length ? PREMIUM_LINE(`the ${everySticker.length} sticker${everySticker.length === 1 ? '' : 's'} too`) : ''}`);
    }),
    leaf('transcript', "This channel's recent messages as an HTML page (100, or 2,000 with Premium)", '[messages]', async (ctx, full) => {
        needGuild(ctx);
        needPerm(ctx, PermissionFlagsBits.ManageMessages, 'Manage Messages');
        const cap = full ? 2000 : FREE.transcript;
        const asked = Math.max(Number(ctx.args[0] ?? 300) || 300, 10);
        const want = Math.min(asked, cap);
        const all = [];
        let before;
        while (all.length < want) {
            const batch = await ctx.channel.messages.fetch({ limit: Math.min(100, want - all.length), before }).catch(() => null);
            if (!batch?.size)
                break;
            all.push(...batch.values());
            before = batch.last().id;
        }
        all.reverse();
        const rows = all.map((m) => `<div class="m"><img src="${esc(m.author.displayAvatarURL({ size: 64, extension: 'png' }))}"><div><b>${esc(m.member?.displayName ?? m.author.username)}</b> <time>${new Date(m.createdTimestamp).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC</time><p>${esc(m.content).replace(/\n/g, '<br>')}</p>${[...m.attachments.values()].map((a) => `<a href="${esc(a.url)}">${esc(a.name)}</a>`).join(' ')}${m.embeds.length ? `<i>[${m.embeds.length} embed${m.embeds.length === 1 ? '' : 's'}]</i>` : ''}</div></div>`).join('\n');
        const html = `<!doctype html><meta charset="utf-8"><title>#${esc(ctx.channel.name)}</title><style>body{background:#313338;color:#dbdee1;font:15px system-ui;margin:0;padding:24px}h1{color:#fff;font-size:20px}.m{display:flex;gap:12px;padding:6px 0}.m img{width:40px;height:40px;border-radius:50%}.m b{color:#fff}time{color:#949ba4;font-size:12px;margin-left:6px}p{margin:2px 0;white-space:normal;word-break:break-word}a{color:#00a8fc}</style><h1>#${esc(ctx.channel.name)} · ${esc(ctx.guild.name)}</h1><p>${all.length} messages · exported ${new Date().toUTCString()} by rival</p>${rows}`;
        return file(ctx, Buffer.from(html), `transcript-${safeName(ctx.channel.name)}.html`, `**${all.length}** messages from <#${ctx.channel.id}>.${!full && all.length >= cap ? PREMIUM_LINE('transcripts up to 2,000 messages') : ''}`);
    }),
    leaf('members', 'Members as a spreadsheet (CSV)', null, async (ctx, full) => {
        needGuild(ctx);
        needPerm(ctx, PermissionFlagsBits.ManageGuild, 'Manage Server');
        const list = await ctx.guild.members.fetch();
        const rows = [['id', 'username', 'display_name', 'bot', 'joined', 'account_created', 'roles']];
        const shown = full ? [...list.values()] : [...list.values()].sort((x, y) => (x.joinedTimestamp ?? 0) - (y.joinedTimestamp ?? 0)).slice(0, FREE.members);
        for (const m of shown)
            rows.push([m.id, m.user.username, m.displayName, m.user.bot ? 'yes' : 'no', m.joinedAt?.toISOString() ?? '', m.user.createdAt.toISOString(), m.roles.cache.filter((r) => r.id !== ctx.guild.id).map((r) => r.name).join('; ')]);
        return file(ctx, Buffer.from(csv(rows)), `${safeName(ctx.guild.name)}-members.csv`, shown.length < list.size ? `The first **${shown.length}** of ${list.size} members, oldest first.${PREMIUM_LINE('the whole list')}` : `**${list.size}** members.`);
    }),
    leaf('roles', 'Roles with colours, counts and key permissions (CSV)', null, async (ctx) => {
        needGuild(ctx);
        needPerm(ctx, PermissionFlagsBits.ManageRoles, 'Manage Roles');
        await ctx.guild.members.fetch().catch(() => null);
        const KEY = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'BanMembers', 'KickMembers', 'ModerateMembers', 'ManageMessages', 'MentionEveryone'];
        const rows = [['position', 'id', 'name', 'colour', 'members', 'hoisted', 'mentionable', 'managed', 'key_permissions']];
        for (const r of [...ctx.guild.roles.cache.values()].sort((a, b) => b.position - a.position))
            rows.push([r.position, r.id, r.name, r.hexColor, r.members.size, r.hoist ? 'yes' : 'no', r.mentionable ? 'yes' : 'no', r.managed ? 'yes' : 'no', KEY.filter((k) => r.permissions.has(PermissionFlagsBits[k])).join('; ')]);
        return file(ctx, Buffer.from(csv(rows)), `${safeName(ctx.guild.name)}-roles.csv`, `**${rows.length - 1}** roles.`);
    }),
    leaf('channels', 'The channel layout with categories and settings (JSON)', null, async (ctx) => {
        needGuild(ctx);
        needPerm(ctx, PermissionFlagsBits.ManageChannels, 'Manage Channels');
        const chans = [...ctx.guild.channels.cache.values()].sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0));
        const shape = (c) => ({ id: c.id, name: c.name, type: c.type, topic: c.topic ?? undefined, nsfw: c.nsfw || undefined, slowmode: c.rateLimitPerUser || undefined, bitrate: c.bitrate ?? undefined, userLimit: c.userLimit || undefined, overwrites: c.permissionOverwrites?.cache?.size ?? 0 });
        const cats = chans.filter((c) => c.type === 4).map((cat) => ({ ...shape(cat), channels: chans.filter((c) => c.parentId === cat.id).map(shape) }));
        const loose = chans.filter((c) => c.type !== 4 && !c.parentId).map(shape);
        const json = JSON.stringify({ server: ctx.guild.name, exported: new Date().toISOString(), uncategorised: loose, categories: cats }, null, 2);
        return file(ctx, Buffer.from(json), `${safeName(ctx.guild.name)}-channels.json`, `**${chans.length}** channels in **${cats.length}** categories.`);
    }),
    leaf('invites', 'Every invite with uses and creator (CSV)', null, async (ctx) => {
        needGuild(ctx);
        needPerm(ctx, PermissionFlagsBits.ManageGuild, 'Manage Server');
        const list = await ctx.guild.invites.fetch().catch(() => null);
        if (!list)
            throw new UsageError('I need Manage Server to read the invites.');
        const rows = [['code', 'channel', 'creator', 'uses', 'max_uses', 'expires', 'temporary']];
        for (const i of list.values())
            rows.push([i.code, i.channel?.name ?? '', i.inviter?.username ?? '', i.uses ?? 0, i.maxUses || 'unlimited', i.expiresAt?.toISOString() ?? 'never', i.temporary ? 'yes' : 'no']);
        return file(ctx, Buffer.from(csv(rows)), `${safeName(ctx.guild.name)}-invites.csv`, `**${list.size}** invites.`);
    }),
    leaf('bans', 'The ban list with reasons (CSV)', null, async (ctx) => {
        needGuild(ctx);
        needPerm(ctx, PermissionFlagsBits.BanMembers, 'Ban Members');
        const list = await ctx.guild.bans.fetch().catch(() => null);
        if (!list)
            throw new UsageError('I need Ban Members to read the ban list.');
        const rows = [['id', 'username', 'reason']];
        for (const b of list.values())
            rows.push([b.user.id, b.user.username, b.reason ?? '']);
        return file(ctx, Buffer.from(csv(rows)), `${safeName(ctx.guild.name)}-bans.csv`, `**${list.size}** bans.`);
    }),
    leaf('avatar', "Someone's avatar and banner in full size, every format", '[user]', async (ctx) => {
        const given = await ctx.resolveUser(0, { fallbackToAuthor: true });
        const user = await ctx.client.users.fetch(given.id, { force: true }).catch(() => given);
        const formats = (url) => ['png', 'jpg', 'webp', ...(url.includes('/a_') ? ['gif'] : [])];
        const av = user.displayAvatarURL({ size: 4096 });
        const lines = [`**Avatar:** ${formats(av).map((f) => `[${f.toUpperCase()}](${user.displayAvatarURL({ size: 4096, extension: f, forceStatic: f !== 'gif' })})`).join(' · ')}`];
        const banner = user.bannerURL?.({ size: 4096 });
        if (banner)
            lines.push(`**Banner:** ${formats(banner).map((f) => `[${f.toUpperCase()}](${user.bannerURL({ size: 4096, extension: f, forceStatic: f !== 'gif' })})`).join(' · ')}`);
        const deco = user.avatarDecorationURL?.({ size: 1024 });
        if (deco)
            lines.push(`**Decoration:** [PNG](${deco})`);
        return ctx.send({ title: user.globalName ?? user.username, description: lines.join('\n'), image: banner ?? undefined, thumbnail: av });
    }),
    leaf('audit', 'Premium: a security check of this server: who holds dangerous permissions, and what to tighten', null, async (ctx) => {
        needGuild(ctx);
        needPerm(ctx, PermissionFlagsBits.ManageGuild, 'Manage Server');
        const report = auditServer(ctx.guild, await ctx.guild.members.fetch().catch(() => ctx.guild.members.cache));
        const mark = { bad: emoji('cross2'), warn: emoji('warn2'), ok: emoji('check2') };
        const lines = report.findings.map((f) => `${mark[f.level]} **${f.title}**${f.detail ? `\n-# ${f.detail}` : ''}`);
        return ctx.send({
            title: `Security check · ${report.score}/100`,
            description: [
                report.score >= 85 ? 'This server is in good shape.' : report.score >= 60 ? 'A few things are worth tightening.' : 'Several things here could let one account do a lot of damage.',
                '', ...lines,
                '', '-# Counts roles, permissions and channel overrides as they are right now. Nothing was changed.',
            ].join('\n').slice(0, 3900),
        });
    }, { premium: true }),
    leaf('newaccounts', 'Premium: members whose accounts are new, as a spreadsheet (CSV)', '[days]', async (ctx) => {
        needGuild(ctx);
        needPerm(ctx, PermissionFlagsBits.ManageGuild, 'Manage Server');
        const asked = ctx.interaction?.isChatInputCommand?.() ? (await readCommandOptions(ctx, [DAYS_OPTION])).days : ctx.args[0];
        const days = Math.min(Math.max(Number.parseInt(String(asked ?? '30'), 10) || 30, 1), 365);
        const cutoff = Date.now() - days * 86_400_000;
        const list = [...(await ctx.guild.members.fetch()).values()].filter((m) => !m.user.bot && m.user.createdTimestamp >= cutoff)
            .sort((x, y) => y.user.createdTimestamp - x.user.createdTimestamp);
        if (!list.length)
            return ctx.ok(`Nobody here has an account newer than **${days}** days.`);
        const rows = [['id', 'username', 'display_name', 'account_created', 'account_age_days', 'joined', 'has_avatar']];
        for (const m of list)
            rows.push([m.id, m.user.username, m.displayName, m.user.createdAt.toISOString(), Math.floor((Date.now() - m.user.createdTimestamp) / 86_400_000), m.joinedAt?.toISOString() ?? '', m.user.avatar ? 'yes' : 'no']);
        return file(ctx, Buffer.from(csv(rows)), `${safeName(ctx.guild.name)}-new-accounts.csv`, `**${list.length}** members with accounts newer than ${days} days, newest first.`);
    }, { premium: true, examples: ['pro newaccounts', 'pro newaccounts 7'], slashOptions: [DAYS_OPTION] }),
    leaf('boosters', 'Premium: everyone boosting this server and since when (CSV)', null, async (ctx) => {
        needGuild(ctx);
        needPerm(ctx, PermissionFlagsBits.ManageGuild, 'Manage Server');
        const list = [...(await ctx.guild.members.fetch()).values()].filter((m) => m.premiumSinceTimestamp)
            .sort((x, y) => x.premiumSinceTimestamp - y.premiumSinceTimestamp);
        if (!list.length)
            return ctx.ok('Nobody is boosting this server right now.');
        const rows = [['id', 'username', 'display_name', 'boosting_since', 'days_boosting']];
        for (const m of list)
            rows.push([m.id, m.user.username, m.displayName, new Date(m.premiumSinceTimestamp).toISOString(), Math.floor((Date.now() - m.premiumSinceTimestamp) / 86_400_000)]);
        return file(ctx, Buffer.from(csv(rows)), `${safeName(ctx.guild.name)}-boosters.csv`, `**${list.length}** boosters, longest first.`);
    }, { premium: true }),
];

export const pro = defineCommand({
    name: 'pro',
    aliases: ['premiumtools'],
    module: 'Utility',
    // Free for everyone. Premium lifts the caps on the emoji pack, transcripts and the member list.
    description: 'Server tools: emoji packs, transcripts, member/role/invite/ban exports, full-size avatars',
    subcommands: {
        ...Object.fromEntries(LEAVES),
        perks: {
            name: 'perks', module: 'Utility', description: 'What rival Premium unlocks, and whether you have it', usage: 'pro perks',
            execute: async (ctx) => {
                const mine = await premium.isPremiumUser(ctx.author.id);
                const here = ctx.guild ? await premium.isPremiumGuild(ctx.guild.id) : false;
                return ctx.send({
                    title: `${emoji('prem_crown')} rival Premium`,
                    description: [
                        mine ? `${emoji('check2_green')} **You have Premium.**` : here ? `${emoji('check2_green')} **This server has Premium**, so everyone gets the Premium extras here.` : `${emoji('cross2_red')} You don't have Premium yet. Get it with \`/premium buy\`.`,
                        '',
                        ...premium.perkLines((p) => `${emoji('chevron')} **${p.title}:** ${p.text}`),
                    ].join('\n'),
                });
            },
        },
    },
});
