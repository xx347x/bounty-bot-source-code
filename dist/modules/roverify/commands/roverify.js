/**
 * Roblox verification, like RoWifi and Bloxlink (hesis, 2026-12-04: "a Ro-WiFi type thing"; the engine is in
 * modules/roverify/update.js, the links in links.js).
 *
 *   verify                       link your Roblox account (rival.cx, with Roblox's own sign-in), or get your roles
 *   update [member]              give someone the roles and nickname their Roblox account earns (others: Manage Roles)
 *   account view | default <name> | unlink <name> | server <name|default>     your linked Roblox accounts
 *   binds view | rank | group | guest | asset | pass | badge | custom | remove | prefix | priority | verified |
 *         unverified | nickname | bypass | autoupdate | logs | debug [member]
 *   denylist view | user | group | custom | remove | action       Roblox accounts that get no roles here
 *   updateall [role]             update everyone (or everyone with a role), one at a time, with a Stop button
 *   binds panel [#channel] | paneltext | panelcolor | panelimage | panelhelp      the verify panel (roverify/panel.js)
 *
 * Slash: /verify and /update have their own slots; /roblox account …, /roblox binds …, /roblox denylist … and
 * /roblox updateall sit under /roblox.
 * Linking without Roblox's sign-in: the Use a code button on /verify (a code put in the Roblox profile's About).
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { PermissionError, UsageError } from '../../../core/errors.js';
import { emoji, hasIcon } from '../../../core/emoji.js';
import { logger } from '../../../core/logger.js';
import { LinkError, accountFor, accountsOf, checkCode, setDefault, setServerAccount, startCode, unlink } from '../links.js';
import { DENY_ACTIONS, MAX_BINDS, MAX_DENY, NICK_VARS, applyUpdate, describeDeny, isSetUp, loadSettings, newBindId, planUpdate, saveSettings } from '../update.js';
import { groupInfo, isRobloxId, itemInfo, profileUrl, userByName } from '../roblox.js';
import { ConditionError, FUNC_NAMES, cleanCondition } from '../custom.js';
import { jobOf, startUpdateAll, stopUpdateAll } from '../massupdate.js';
import { changePanel, isLink, postPanel } from '../panel.js';

const NS = 'roverify';
const icon = (name, fallback) => (hasIcon(name) ? emoji(name) : fallback);
const site = () => (process.env.PUBLIC_URL || 'https://rival.cx').replace(/\/+$/, '');
// The server goes in the path: the website's router reads a long number in a query as a number and loses digits.
export const verifyUrl = (guildId) => `${site()}/verify${guildId ? `/${guildId}` : ''}`;
const text = (s) => new TextDisplayBuilder().setContent(String(s).slice(0, 3900) || '​');
const rule = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const cv2 = (...containers) => ({ components: containers, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
const roleList = (ids) => (ids.length ? ids.map((id) => `- <@&${id}>`).join('\n') : 'None');
const roleIds = (words) => [...new Set(words.join(' ').match(/<@&(\d{17,20})>|\b\d{17,20}\b/g)?.map((m) => m.replace(/\D/g, '')) ?? [])];

/* ------------------------------------------------------------------ cards */
function linkCard(guildId, note) {
    const box = new ContainerBuilder()
        .addTextDisplayComponents(text(`### ${icon('link2_blue', '🔗')} Verification\nTo link your Roblox account, press **Link Account** and sign in with Roblox on rival.cx.${note ? `\n-# ${note}` : ''}`))
        .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(verifyUrl(guildId)).setLabel('Link Account'),
        new ButtonBuilder().setStyle(ButtonStyle.Secondary).setCustomId(cid.build(NS, 'code', guildId ?? '-')).setLabel('Use a code instead'),
    ));
    return cv2(box);
}
/** RoWifi's "Update" card: nickname, then the roles added and removed. */
function resultCard(done, { who, title = 'Update' } = {}) {
    const box = new ContainerBuilder();
    const lines = [`### ${title}${who ? ` • ${who}` : ''}`];
    if (done.skip)
        lines.push('Nothing was changed: this member has a bypass role.');
    else if (done.denied) {
        lines.push(`${icon('cross2', '❌')} This Roblox account is on this server's deny list${done.denied.reason ? `: ${done.denied.reason}` : ''}, so it gets no roles here.${done.punished ? ` The member was ${done.punished}.` : ''}`);
        lines.push(`**Removed Roles**\n${roleList(done.removed)}`);
    }
    else {
        lines.push(`**Nickname**\n${done.renamed ? done.nickname.value : done.nickname.value && done.nickname.blocked ? `${done.nickname.current ?? 'Unchanged'} (rival can't change it: ${done.nickname.blocked})` : done.nickname.value ?? 'Unchanged'}`);
        lines.push(`**Added Roles**\n${roleList(done.added)}`);
        lines.push(`**Removed Roles**\n${roleList(done.removed)}`);
    }
    if (done.blocked.length)
        lines.push(`-# ${icon('warn2_amber', '⚠️')} ${done.blocked.map((id) => `<@&${id}>`).join(' ')} ${done.blocked.length === 1 ? 'is' : 'are'} above rival's top role, so it can't give or take ${done.blocked.length === 1 ? 'it' : 'them'}.`);
    if (done.hidden?.length)
        lines.push(`-# Your Roblox inventory is private, so rival can't see ${done.hidden.slice(0, 3).join(', ')}. Make it public in Roblox's Privacy settings and update again.`);
    if (done.failed.length)
        lines.push(`-# ${done.failed.join(' ')}`);
    if (done.account)
        lines.push(`-# Roblox: [${done.account.robloxName}](${profileUrl(done.account.robloxId)})`);
    box.addTextDisplayComponents(text(lines.join('\n')));
    return cv2(box);
}
function debugCard(plan, member) {
    const box = new ContainerBuilder();
    const checks = plan.checks.map((c) => `${c.ok ? icon('check2', '✅') : icon('cross2', '❌')} ${c.text}`).join('\n');
    const nick = plan.denied ? 'Nickname: unchanged (on the deny list)' : plan.account
        ? `Nickname: ${plan.nickname.value} - Decided by ${plan.nickname.by}${plan.nickname.blocked ? ` (can't be set: ${plan.nickname.blocked})` : ''}`
        : 'Nickname: unchanged (not verified)';
    const above = new Set(plan.blocked);
    const myTop = member.guild.members.me?.roles.highest?.position ?? 0;
    const current = plan.current.map((id) => `- <@&${id}>${(member.guild.roles.cache.get(id)?.position ?? 0) >= myTop ? ` ${icon('warn2_amber', '⚠️')}` : ''}`).join('\n') || 'None';
    box.addTextDisplayComponents(text([
        `### Debug update • ${member.displayName}`,
        `**Checks**:\n${checks}`,
        plan.account ? `Roblox: [${plan.account.robloxName}](${profileUrl(plan.account.robloxId)}) (${plan.account.robloxId})` : `${icon('cross2', '❌')} Not verified: no Roblox account is linked.`,
        nick,
        `**Added Roles**:\n${roleList(plan.add)}`,
        `**Removed Roles**:\n${roleList(plan.remove)}`,
        `**Current Roles**:\n${current}`,
        above.size || plan.current.some((id) => (member.guild.roles.cache.get(id)?.position ?? 0) >= myTop) ? `Roles marked ${icon('warn2_amber', '⚠️')} are above the bot and may cause issues while updating.` : '',
        '-# This list of checks is not exhaustive. Nothing was changed: `update` does it.',
    ].filter(Boolean).join('\n\n')));
    return cv2(box);
}

/* ------------------------------------------------------------------ running an update */
async function updateMember(guild, member, { who } = {}) {
    const settings = await loadSettings(guild.id);
    const account = await accountFor(guild.id, member.id);
    const plan = await planUpdate(guild, member, { settings, account });
    const done = await applyUpdate(guild, member, plan);
    return { done, account, settings };
}

/* ------------------------------------------------------------------ commands */
export const verify = defineCommand({
    name: 'verify', aliases: ['link', 'robloxverify', 'rverify'], module: 'Utility',
    description: 'Link your Roblox account and get your roles here',
    usage: 'verify',
    cooldown: { uses: 3, windowMs: 20_000 },
    execute: async (ctx) => {
        const account = ctx.guild ? await accountFor(ctx.guild.id, ctx.author.id) : (await accountsOf(ctx.author.id))[0] ?? null;
        if (!account)
            return ctx.send(linkCard(ctx.guild?.id));
        if (!ctx.guild)
            return ctx.ok(`You're linked to **${account.robloxName}**. Run \`verify\` in a server to get its roles.`);
        const { done } = await updateMember(ctx.guild, ctx.member);
        const out = resultCard(done, { title: `You're verified as ${account.robloxName}` });
        out.components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(verifyUrl(ctx.guild.id)).setLabel('Manage accounts')));
        return ctx.send(out);
    },
});

export const update = defineCommand({
    name: 'update', aliases: ['getroles', 'rupdate', 'robloxupdate'], module: 'Utility',
    description: 'Get the roles and nickname your Roblox account earns here',
    usage: 'update [member]',
    cooldown: { uses: 4, windowMs: 20_000 },
    botPermissions: [PermissionFlagsBits.ManageRoles],
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('Run `update` in a server.');
        const id = ctx.args[0]?.match(/\d{17,20}/)?.[0];
        let member = ctx.member;
        if (id && id !== ctx.author.id) {
            if (!ctx.member?.permissions.has(PermissionFlagsBits.ManageRoles))
                throw new PermissionError('You need Manage Roles to update someone else.');
            member = await ctx.guild.members.fetch(id).catch(() => null);
            if (!member)
                throw new UsageError('That person isn\'t in this server.');
        }
        const settings = await loadSettings(ctx.guild.id);
        if (!isSetUp(settings))
            throw new UsageError('This server hasn\'t set up Roblox roles yet.', 'Someone with Manage Server can start with `binds verified @role` and `binds rank <group id> <rank> @role`, or on the dashboard.');
        const { done, account } = await updateMember(ctx.guild, member);
        if (!account && member.id === ctx.author.id) {
            const card = resultCard(done, { title: 'Update' });
            card.components.unshift(new ContainerBuilder().addTextDisplayComponents(text(`Hey there, it looks like you're not verified with us. Please run \`verify\` to link your Roblox account.`)));
            return ctx.send(card);
        }
        return ctx.send(resultCard(done, { who: member.id === ctx.author.id ? null : member.displayName }));
    },
});

const accountCmd = (name, extra) => ({ name, module: 'Utility', dmSafe: true, ...extra });
async function findMine(discordId, input) {
    const want = String(input ?? '').trim().replace(/^@/, '').toLowerCase();
    if (!want)
        throw new UsageError('Give the Roblox username.');
    const mine = await accountsOf(discordId);
    const hit = mine.find((a) => a.robloxName.toLowerCase() === want || a.robloxId === want);
    if (!hit)
        throw new UsageError(`**${input}** isn't one of your linked accounts.`, 'See them with `account view`.');
    return hit;
}
export const account = defineCommand({
    name: 'account', aliases: ['accounts', 'rbxaccount', 'robloxaccount'], module: 'Utility', dmSafe: true,
    description: 'Your linked Roblox accounts',
    usage: 'account view',
    execute: async (ctx) => account.subcommands.view.execute(ctx),
    subcommands: {
        view: accountCmd('view', {
            aliases: ['list', 'all'], description: 'See your linked Roblox accounts', usage: 'account view',
            execute: async (ctx) => {
                const mine = await accountsOf(ctx.author.id);
                if (!mine.length)
                    return ctx.send(linkCard(ctx.guild?.id, 'You have no Roblox account linked yet.'));
                const here = ctx.guild ? await accountFor(ctx.guild.id, ctx.author.id) : null;
                const lines = mine.map((a) => `- [${a.robloxName}](${profileUrl(a.robloxId)})${a.displayName && a.displayName !== a.robloxName ? ` (${a.displayName})` : ''}${a.isDefault ? ' • **Default**' : ''}${here && here.robloxId === a.robloxId && ctx.guild ? ' • used here' : ''}`);
                const box = new ContainerBuilder().addTextDisplayComponents(text(`### Your Roblox accounts\n${lines.join('\n')}\n-# Change the default with \`account default <name>\`, or pick one for this server with \`account server <name>\`.`))
                    .addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(verifyUrl(ctx.guild?.id)).setLabel('Link another')));
                return ctx.send(cv2(box));
            },
        }),
        default: accountCmd('default', {
            aliases: ['main', 'primary'], description: 'Change your default Roblox account', usage: 'account default <username>',
            execute: async (ctx) => {
                const hit = await findMine(ctx.author.id, ctx.args[0]);
                await setDefault(ctx.author.id, hit.robloxId);
                return ctx.ok(`**${hit.robloxName}** is your default Roblox account now.`);
            },
        }),
        server: accountCmd('server', {
            aliases: ['here', 'guild'], dmSafe: false, description: 'Use a different linked account in this server', usage: 'account server <username>',
            execute: async (ctx) => {
                if (!ctx.guild)
                    throw new UsageError('Run this in the server.');
                if (/^(default|reset|none)$/i.test(ctx.args[0] ?? '')) {
                    await setServerAccount(ctx.author.id, ctx.guild.id, null);
                    return ctx.ok('This server uses your default Roblox account again. Run `update` to refresh your roles.');
                }
                const hit = await findMine(ctx.author.id, ctx.args[0]);
                await setServerAccount(ctx.author.id, ctx.guild.id, hit.robloxId);
                return ctx.ok(`This server uses **${hit.robloxName}** now. Run \`update\` to refresh your roles.`);
            },
        }),
        unlink: accountCmd('unlink', {
            aliases: ['delete', 'remove'], description: 'Unlink a Roblox account', usage: 'account unlink <username>',
            execute: async (ctx) => {
                const hit = await findMine(ctx.author.id, ctx.args[0]);
                await unlink(ctx.author.id, hit.robloxId);
                return ctx.ok(`**${hit.robloxName}** is no longer linked to you.`);
            },
        }),
    },
});

/* ------------------------------------------------------------------ binds (server setup) */
const manage = [PermissionFlagsBits.ManageGuild];
const bindCmd = (name, extra) => ({ name, module: 'Utility', userPermissions: manage, ...extra });
const KIND = { asset: 'Asset', pass: 'Gamepass', badge: 'Badge' };
function bindLine(b, groups, items = new Map()) {
    const tail = ` → ${(b.roles ?? []).map((r) => `<@&${r}>`).join(' ') || 'no roles'}${b.prefix ? ` • prefix \`${b.prefix}\`` : ''}${b.priority ? ` • priority ${b.priority}` : ''}${b.nickname ? ` • nickname \`${b.nickname}\`` : ''}`;
    if (b.type === 'custom')
        return `\`${b.id}\` **Custom** \`${String(b.code).slice(0, 150)}\`${tail}`;
    if (KIND[b.type]) {
        const name = items.get(`${b.type}:${b.targetId}`);
        return `\`${b.id}\` **${KIND[b.type]}** ${name ? `${name} (${b.targetId})` : b.targetId}${tail}`;
    }
    const g = groups.get(String(b.groupId));
    const rank = b.type === 'group' ? 'any rank' : b.type === 'guest' ? 'not in the group' : b.min === b.max ? `rank ${b.min}` : `ranks ${b.min}-${b.max}`;
    return `\`${b.id}\` **${g?.name ?? `Group ${b.groupId}`}** (${b.groupId}) • ${rank}${tail}`;
}
/** Takes the roles (mentions or IDs) off the front of the words; the rest is a prefix or a condition. */
function splitRoles(guild, words) {
    const roles = [];
    let i = 0;
    for (; i < words.length; i++) {
        const id = words[i].match(/^<@&(\d{17,20})>$|^(\d{17,20})$/);
        if (!id)
            break;
        const rid = id[1] ?? id[2];
        if (guild.roles.cache.has(rid) && rid !== guild.id && !roles.includes(rid))
            roles.push(rid);
    }
    return { roles, rest: words.slice(i) };
}
async function saveNewBind(ctx, bind) {
    const settings = await loadSettings(ctx.guild.id);
    if (settings.binds.length >= MAX_BINDS)
        throw new UsageError(`A server can have up to ${MAX_BINDS} binds.`);
    await saveSettings(ctx.guild.id, { binds: [...settings.binds, bind] });
    return bind;
}
/** binds asset | pass | badge <id or link> <roles> [prefix] */
async function addItemBind(ctx, type) {
    const [raw, ...rest] = ctx.args;
    const id = String(raw ?? '').match(/(?:catalog|library|game-pass|badges|bundles)\/(\d+)/)?.[1] ?? (isRobloxId(raw) ? String(raw) : null);
    if (!id)
        throw new UsageError(`Give the ${KIND[type].toLowerCase()}'s ID, or its link on roblox.com.`);
    const { roles, rest: words } = splitRoles(ctx.guild, rest);
    if (!roles.length)
        throw new UsageError('Mention the Discord role (or roles) this bind gives.');
    const prefix = words.join(' ').replace(/^(--?prefix|prefix:)\s*/i, '').trim().slice(0, 16) || null;
    const info = await itemInfo(type, id).catch(() => null);
    const bind = await saveNewBind(ctx, { id: newBindId(), type, targetId: id, min: 0, max: 0, roles, prefix, priority: 0, nickname: null });
    const note = type === 'badge' ? '' : ' Roblox only shows what someone owns when their inventory is public, so people with a private inventory are told to open it.';
    return ctx.ok(`Bind \`${bind.id}\` added: owning **${info?.name ?? `${KIND[type]} ${id}`}** → ${roles.map((r) => `<@&${r}>`).join(' ')}${prefix ? `, nickname prefix \`[${prefix}]\`` : ''}.${note}`);
}
/** binds custom <roles> <condition>, or <roles> [prefix] | <condition> */
async function addCustomBind(ctx) {
    const line = ctx.args.join(' ');
    let head, code;
    if (line.includes('|')) {
        [head, code] = [line.slice(0, line.indexOf('|')), line.slice(line.indexOf('|') + 1)];
    }
    else {
        const { roles, rest } = splitRoles(ctx.guild, ctx.args);
        head = roles.map((r) => `<@&${r}>`).join(' ');
        code = rest.join(' ');
    }
    const { roles, rest } = splitRoles(ctx.guild, head.trim().split(/\s+/).filter(Boolean));
    if (!roles.length)
        throw new UsageError('Mention the Discord role (or roles) first, then the condition.', `Like \`binds custom @Officer IsInGroup(964829128) and GetRank(964829128) >= 50\`. You can use ${FUNC_NAMES.map((f) => `\`${f}\``).join(', ')}, with and, or, not and brackets.`);
    let clean;
    try {
        clean = cleanCondition(code);
    }
    catch (err) {
        if (err instanceof ConditionError)
            throw new UsageError(err.message, `You can use ${FUNC_NAMES.map((f) => `\`${f}\``).join(', ')}, with and, or, not and brackets.`);
        throw err;
    }
    const prefix = rest.join(' ').trim().slice(0, 16) || null;
    const bind = await saveNewBind(ctx, { id: newBindId(), type: 'custom', code: clean, min: 0, max: 0, roles, prefix, priority: 0, nickname: null });
    return ctx.ok(`Custom bind \`${bind.id}\` added: \`${clean}\` → ${roles.map((r) => `<@&${r}>`).join(' ')}${prefix ? `, nickname prefix \`[${prefix}]\`` : ''}. Check it on yourself with \`binds debug\`.`);
}
async function editBind(ctx, change) {
    const id = String(ctx.args[0] ?? '').toLowerCase();
    const s = await loadSettings(ctx.guild.id);
    const bind = s.binds.find((b) => b.id === id);
    if (!bind)
        throw new UsageError('No bind has that code.', 'Each bind\'s code is shown first in `binds view`.');
    const next = change(bind, ctx.args.slice(1).join(' ').trim());
    await saveSettings(ctx.guild.id, { binds: s.binds.map((b) => (b.id === id ? next : b)) });
    return next;
}
async function addBind(ctx, type) {
    const [groupRaw, rankRaw, ...rest] = ctx.args;
    if (!isRobloxId(groupRaw))
        throw new UsageError('Give the Roblox group ID first (the number in the group\'s address).');
    const group = await groupInfo(groupRaw);
    if (!group)
        throw new UsageError(`No Roblox group has the ID ${groupRaw}.`);
    let min = 1, max = 255, words = rest;
    if (type === 'rank') {
        const m = String(rankRaw ?? '').match(/^(\d{1,3})(?:-(\d{1,3}))?$/);
        if (!m)
            throw new UsageError('Give the rank number (1-255), or a range like `10-20`.', `${group.name}'s ranks: ${group.roles.map((r) => `${r.rank} ${r.name}`).join(', ').slice(0, 900)}`);
        min = Number(m[1]);
        max = Number(m[2] ?? m[1]);
        if (min > max)
            [min, max] = [max, min];
        if (min < 0 || max > 255)
            throw new UsageError('Ranks go from 0 to 255.');
    }
    else
        words = [rankRaw, ...rest].filter((w) => w !== undefined);
    const roles = roleIds(words).filter((id) => ctx.guild.roles.cache.has(id) && id !== ctx.guild.id);
    if (!roles.length)
        throw new UsageError('Mention the Discord role (or roles) this bind gives.');
    const leftover = words.filter((w) => !/<@&\d+>|^\d{17,20}$/.test(w)).join(' ').replace(/^(--?prefix|prefix:)\s*/i, '').trim();
    const prefix = leftover.slice(0, 16) || null;
    const settings = await loadSettings(ctx.guild.id);
    if (settings.binds.length >= MAX_BINDS)
        throw new UsageError(`A server can have up to ${MAX_BINDS} binds.`);
    const bind = { id: newBindId(), type, groupId: group.id, min, max, roles, prefix, priority: type === 'rank' ? max : 0, nickname: null };
    await saveSettings(ctx.guild.id, { binds: [...settings.binds, bind] });
    const rankWord = type === 'rank' ? (min === max ? `rank ${min}${group.roles.find((r) => r.rank === min) ? ` (${group.roles.find((r) => r.rank === min).name})` : ''}` : `ranks ${min}-${max}`) : type === 'guest' ? 'people not in the group' : 'any member';
    return ctx.ok(`Bind \`${bind.id}\` added: **${group.name}** ${rankWord} → ${roles.map((r) => `<@&${r}>`).join(' ')}${prefix ? `, nickname prefix \`[${prefix}]\`` : ''}. People get it on their next \`update\`.`);
}
function roleSetting(key, label) {
    return async (ctx) => {
        const word = ctx.args[0] ?? '';
        if (/^(off|none|remove|clear)$/i.test(word)) {
            await saveSettings(ctx.guild.id, { [key]: null });
            return ctx.ok(`The ${label} is off.`);
        }
        const id = roleIds([word])[0];
        const role = id && ctx.guild.roles.cache.get(id);
        if (!role || role.id === ctx.guild.id)
            throw new UsageError(`Mention the ${label}, or say \`off\`.`);
        if (role.managed)
            throw new UsageError('That role belongs to an app or a boost and can\'t be given out.');
        await saveSettings(ctx.guild.id, { [key]: role.id });
        const above = role.position >= (ctx.guild.members.me?.roles.highest?.position ?? 0);
        return ctx.ok(`The ${label} is <@&${role.id}>.${above ? ' Move rival\'s role above it, or rival can\'t give it.' : ''}`);
    };
}
export const binds = defineCommand({
    name: 'binds', aliases: ['bind', 'rankbinds', 'robloxbinds', 'rbxbinds', 'groupbinds'], module: 'Utility',
    description: 'Set up which Roblox groups and ranks give which roles here',
    usage: 'binds view',
    userPermissions: manage,
    execute: async (ctx) => binds.subcommands.view.execute(ctx),
    subcommands: {
        view: bindCmd('view', {
            aliases: ['list', 'show', 'settings'], description: 'See this server\'s Roblox setup', usage: 'binds view',
            execute: async (ctx) => {
                const s = await loadSettings(ctx.guild.id);
                const groups = new Map(), items = new Map();
                for (const b of s.binds.filter((x) => KIND[x.type]).slice(0, 15)) {
                    const info = await itemInfo(b.type, b.targetId).catch(() => null);
                    if (info)
                        items.set(`${b.type}:${b.targetId}`, info.name);
                }
                for (const id of [...new Set(s.binds.filter((b) => b.groupId).map((b) => String(b.groupId)))].slice(0, 15)) {
                    const g = await groupInfo(id).catch(() => null);
                    if (g)
                        groups.set(id, g);
                }
                const box = new ContainerBuilder().addTextDisplayComponents(text([
                    '### Roblox verification',
                    `**Verified role:** ${s.verifiedRoleId ? `<@&${s.verifiedRoleId}>` : 'off'}`,
                    `**Unverified role:** ${s.unverifiedRoleId ? `<@&${s.unverifiedRoleId}>` : 'off'}`,
                    `**Nickname:** \`${s.nickname}\``,
                    `**Update on join:** ${s.autoUpdate ? 'on' : 'off'}`,
                    `**Bypass roles:** ${s.bypassRoleIds.map((r) => `<@&${r}>`).join(' ') || 'none'}`,
                    `**Log channel:** ${s.logChannelId ? `<#${s.logChannelId}>` : 'off'}`,
                    `**Deny list:** ${s.denylists.length ? `${s.denylists.length} (see \`denylist view\`), action: ${s.denyAction}` : 'empty'}`,
                ].join('\n')));
                box.addSeparatorComponents(rule());
                box.addTextDisplayComponents(text(s.binds.length ? `**Binds (${s.binds.length})**\n${s.binds.map((b) => bindLine(b, groups, items)).join('\n')}`.slice(0, 3800) : '**Binds**\nNone yet. Add one with `binds rank <group id> <rank> @role [prefix]` or `binds group <group id> @role`.'));
                box.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${site()}/dashboard/${ctx.guild.id}/roblox`).setLabel('Open on the dashboard')));
                return ctx.send(cv2(box));
            },
        }),
        rank: bindCmd('rank', {
            aliases: ['rankbind'], description: 'Give roles (and a nickname prefix) for a group rank or range of ranks',
            usage: 'binds rank <group> <ranks> <roles> [prefix]', examples: ['binds rank 964829128 20 @Officer OF-9', 'binds rank 964829128 1-10 @Recruit'],
            botPermissions: [PermissionFlagsBits.ManageRoles],
            execute: async (ctx) => addBind(ctx, 'rank'),
        }),
        group: bindCmd('group', {
            aliases: ['groupbind'], description: 'Give roles to anyone in a Roblox group, whatever their rank',
            usage: 'binds group <group> <roles> [prefix]', examples: ['binds group 964829128 @Member'],
            botPermissions: [PermissionFlagsBits.ManageRoles],
            execute: async (ctx) => addBind(ctx, 'group'),
        }),
        guest: bindCmd('guest', {
            aliases: ['guestbind', 'notin'], description: 'Give roles to people who are NOT in a Roblox group',
            usage: 'binds guest <group> <roles>', examples: ['binds guest 964829128 @Visitor'],
            botPermissions: [PermissionFlagsBits.ManageRoles],
            execute: async (ctx) => addBind(ctx, 'guest'),
        }),
        asset: bindCmd('asset', {
            aliases: ['assetbind', 'item'], description: 'Give roles to people who own a Roblox item (their inventory must be public)',
            usage: 'binds asset <asset> <roles> [prefix]', examples: ['binds asset 1365767 @Valk'],
            botPermissions: [PermissionFlagsBits.ManageRoles],
            execute: async (ctx) => addItemBind(ctx, 'asset'),
        }),
        pass: bindCmd('pass', {
            aliases: ['gamepass', 'gamepassbind', 'passbind'], description: 'Give roles to people who own a gamepass',
            usage: 'binds pass <gamepass> <roles> [prefix]', examples: ['binds pass 1234567 @VIP'],
            botPermissions: [PermissionFlagsBits.ManageRoles],
            execute: async (ctx) => addItemBind(ctx, 'pass'),
        }),
        badge: bindCmd('badge', {
            aliases: ['badgebind'], description: 'Give roles to people who have a Roblox badge',
            usage: 'binds badge <badge> <roles> [prefix]', examples: ['binds badge 2124445684 @Graduate'],
            botPermissions: [PermissionFlagsBits.ManageRoles],
            execute: async (ctx) => addItemBind(ctx, 'badge'),
        }),
        custom: bindCmd('custom', {
            aliases: ['custombind', 'condition'], description: 'Give roles when a condition is true, like IsInGroup(1) and GetRank(1) >= 50',
            usage: 'binds custom <roles> <condition>', examples: ['binds custom @Officer IsInGroup(964829128) and GetRank(964829128) >= 50', 'binds custom @Veteran AccountAge >= 365'],
            botPermissions: [PermissionFlagsBits.ManageRoles],
            execute: async (ctx) => addCustomBind(ctx),
        }),
        prefix: bindCmd('prefix', {
            aliases: ['setprefix'], description: 'Change a bind\'s nickname prefix (off to remove)', usage: 'binds prefix <bind> <prefix>',
            execute: async (ctx) => {
                const b = await editBind(ctx, (bind, v) => ({ ...bind, prefix: /^(off|none|remove)?$/i.test(v) ? null : v.slice(0, 16) }));
                return ctx.ok(b.prefix ? `Bind \`${b.id}\` puts \`[${b.prefix}]\` in front of nicknames now.` : `Bind \`${b.id}\` has no prefix now.`);
            },
        }),
        priority: bindCmd('priority', {
            aliases: ['setpriority'], description: 'Which bind decides the nickname when several match (higher wins)', usage: 'binds priority <bind> <number>',
            execute: async (ctx) => {
                const b = await editBind(ctx, (bind, v) => {
                    const n = Number(v);
                    if (!Number.isInteger(n) || n < -1000 || n > 1000)
                        throw new UsageError('Give a whole number from -1000 to 1000.');
                    return { ...bind, priority: n };
                });
                return ctx.ok(`Bind \`${b.id}\` has priority ${b.priority} now.`);
            },
        }),
        remove: bindCmd('remove', {
            aliases: ['delete', 'del', 'rm'], description: 'Remove a bind by its code (see binds view)', usage: 'binds remove <bind>',
            execute: async (ctx) => {
                const id = String(ctx.args[0] ?? '').toLowerCase();
                const s = await loadSettings(ctx.guild.id);
                if (!s.binds.some((b) => b.id === id))
                    throw new UsageError('No bind has that code.', 'Each bind\'s code is shown first in `binds view`.');
                await saveSettings(ctx.guild.id, { binds: s.binds.filter((b) => b.id !== id) });
                return ctx.ok(`Bind \`${id}\` removed. People lose its roles on their next \`update\`.`);
            },
        }),
        verified: bindCmd('verified', {
            aliases: ['verifiedrole'], description: 'The role everyone with a linked account gets', usage: 'binds verified <role>',
            execute: roleSetting('verifiedRoleId', 'verified role'),
        }),
        unverified: bindCmd('unverified', {
            aliases: ['unverifiedrole'], description: 'The role people without a linked account get', usage: 'binds unverified <role>',
            execute: roleSetting('unverifiedRoleId', 'unverified role'),
        }),
        nickname: bindCmd('nickname', {
            aliases: ['nick', 'nickformat'], description: 'How nicknames are written', usage: 'binds nickname <format>',
            examples: ['binds nickname {roblox-username}', 'binds nickname {display-name} (@{roblox-username})'],
            execute: async (ctx) => {
                const format = ctx.args.join(' ').trim();
                if (!format || format.length > 100)
                    throw new UsageError('Give a format up to 100 characters.', `You can use ${NICK_VARS.map((v) => `\`${v}\``).join(' ')}. A bind's prefix is put in front in brackets unless the format uses \`{prefix}\`.`);
                if (/^(off|none|keep)$/i.test(format))
                    throw new UsageError('A nickname format is needed; `{roblox-username}` is the usual one.');
                await saveSettings(ctx.guild.id, { nickname: format });
                return ctx.ok(`Nicknames are written as \`${format}\` now.`);
            },
        }),
        bypass: bindCmd('bypass', {
            aliases: ['bypassrole'], description: 'Members with this role are left alone by updates (again to remove)', usage: 'binds bypass <role>',
            execute: async (ctx) => {
                const id = roleIds(ctx.args)[0];
                if (!id || !ctx.guild.roles.cache.has(id))
                    throw new UsageError('Mention the role.');
                const s = await loadSettings(ctx.guild.id);
                const on = !s.bypassRoleIds.includes(id);
                await saveSettings(ctx.guild.id, { bypassRoleIds: on ? [...s.bypassRoleIds, id].slice(0, 10) : s.bypassRoleIds.filter((r) => r !== id) });
                return ctx.ok(on ? `Members with <@&${id}> are left alone by updates.` : `<@&${id}> no longer bypasses updates.`);
            },
        }),
        autoupdate: bindCmd('autoupdate', {
            aliases: ['onjoin', 'auto'], description: 'Update people as they join (on or off)', usage: 'binds autoupdate <on|off>',
            execute: async (ctx) => {
                const on = !/^(off|no|false|disable)$/i.test(ctx.args[0] ?? 'on');
                await saveSettings(ctx.guild.id, { autoUpdate: on });
                return ctx.ok(on ? 'People get their roles and nickname as they join.' : 'People aren\'t updated as they join any more.');
            },
        }),
        logs: bindCmd('logs', {
            aliases: ['log', 'logchannel'], description: 'Post deny-list kicks and bans and update-all runs in a channel (off to stop)', usage: 'binds logs <#channel>',
            execute: async (ctx) => {
                const word = ctx.args[0] ?? '';
                if (/^(off|none|disable)$/i.test(word)) {
                    await saveSettings(ctx.guild.id, { logChannelId: null });
                    return ctx.ok('Roblox verification logs are off.');
                }
                const id = word.match(/\d{17,20}/)?.[0];
                const channel = id && ctx.guild.channels.cache.get(id);
                if (!channel?.isTextBased?.())
                    throw new UsageError('Mention a text channel, or say `off`.');
                await saveSettings(ctx.guild.id, { logChannelId: channel.id });
                return ctx.ok(`Roblox verification logs go to <#${channel.id}>.`);
            },
        }),
        debug: bindCmd('debug', {
            aliases: ['check', 'test'], userPermissions: [], description: 'Show what an update would do and why, without doing it', usage: 'binds debug [member]',
            execute: async (ctx) => {
                const id = ctx.args[0]?.match(/\d{17,20}/)?.[0];
                const member = id ? await ctx.guild.members.fetch(id).catch(() => null) : ctx.member;
                if (!member)
                    throw new UsageError('That person isn\'t in this server.');
                if (member.id !== ctx.author.id && !ctx.member?.permissions.has(PermissionFlagsBits.ManageRoles))
                    throw new PermissionError('You need Manage Roles to check someone else.');
                return ctx.send(debugCard(await planUpdate(ctx.guild, member), member));
            },
        }),
        // The verify panel (roverify/panel.js): a message with Link Account and Update Roles, like RoWifi's.
        panel: bindCmd('panel', {
            aliases: ['post', 'verifypanel'], description: 'Post the verify panel (Link Account and Update Roles buttons) here or in a channel', usage: 'binds panel [#channel]',
            execute: async (ctx) => {
                const id = ctx.args[0]?.match(/\d{17,20}/)?.[0];
                const channel = id ? ctx.guild.channels.cache.get(id) : ctx.channel;
                const message = await postPanel(ctx.guild, channel).catch((err) => { throw new UsageError(err.message); });
                const tip = `Change it with \`binds paneltext <title> | <text>\`, \`binds panelcolor\`, \`binds panelimage\` and \`binds panelhelp\`, or on the dashboard.`;
                if (channel.id === ctx.channel.id && ctx.message)
                    return ctx.message.delete().catch(() => undefined);
                return ctx.ok(`Posted in <#${channel.id}>: ${message.url}\n-# ${tip}`);
            },
        }),
        paneltext: bindCmd('paneltext', {
            aliases: ['paneltitle', 'panelmessage'], description: 'The verify panel\'s title and text (reset for the default)', usage: 'binds paneltext <title> | <text>',
            examples: ['binds paneltext Nate\'s British Army | Welcome! Press Link Account, then Update Roles.'],
            execute: async (ctx) => {
                const raw = ctx.rest();
                if (!raw)
                    throw new UsageError('Write the title, a |, then the text.');
                const patch = /^(reset|default)$/i.test(raw) ? { title: null, text: null } : (() => {
                    const [title, ...rest] = raw.split('|');
                    const body = rest.join('|').trim().replace(/\\n/g, '\n');
                    return { title: title.trim().slice(0, 256) || null, ...(body ? { text: body.slice(0, 4000) } : {}) };
                })();
                const { edited } = await changePanel(ctx.guild, patch);
                return ctx.ok(`Saved.${edited ? ' The posted panel is updated.' : ' Post it with `binds panel`.'}`);
            },
        }),
        panelcolor: bindCmd('panelcolor', {
            aliases: ['panelcolour'], description: 'The colour down the verify panel\'s side', usage: 'binds panelcolor <#hex | reset>',
            execute: async (ctx) => {
                const word = String(ctx.args[0] ?? '').replace('#', '');
                const reset = /^(reset|default|off)$/i.test(word);
                if (!reset && !/^[0-9a-f]{6}$/i.test(word))
                    throw new UsageError('Give a colour like `#F0B232`.');
                const { edited } = await changePanel(ctx.guild, { color: reset ? null : word.toUpperCase() });
                return ctx.ok(`Colour saved.${edited ? ' The posted panel is updated.' : ''}`);
            },
        }),
        panelimage: bindCmd('panelimage', {
            aliases: ['panelbanner', 'panelpicture'], description: 'A picture under the verify panel\'s text (off to remove)', usage: 'binds panelimage <link | off>',
            execute: async (ctx) => {
                const word = ctx.args[0] ?? ctx.attachment()?.url ?? '';
                const off = /^(off|none|remove|reset)$/i.test(word);
                if (!off && !isLink(word))
                    throw new UsageError('Attach a picture, give an https link to one, or say `off`.');
                const { edited } = await changePanel(ctx.guild, { image: off ? null : word });
                return ctx.ok(`${off ? 'Picture removed' : 'Picture saved'}.${edited ? ' The posted panel is updated.' : ''}`);
            },
        }),
        panelhelp: bindCmd('panelhelp', {
            aliases: ['helplink'], description: 'A "Need help?" button on the verify panel that opens a link (off to remove)', usage: 'binds panelhelp <link | off>',
            execute: async (ctx) => {
                const word = ctx.args[0] ?? '';
                const off = /^(off|none|remove|reset)$/i.test(word);
                if (!off && !isLink(word))
                    throw new UsageError('Give an https link, like a help channel\'s link or a guide, or say `off`.');
                const { edited } = await changePanel(ctx.guild, { helpUrl: off ? null : word });
                return ctx.ok(`${off ? 'The Need help? button is gone' : 'Need help? opens that link'}.${edited ? ' The posted panel is updated.' : ''}`);
            },
        }),
    },
});

/* ------------------------------------------------------------------ deny lists */
const denyCmd = (name, extra) => ({ name, module: 'Utility', userPermissions: manage, ...extra });
async function addDeny(ctx, entry) {
    const s = await loadSettings(ctx.guild.id);
    if (s.denylists.length >= MAX_DENY)
        throw new UsageError(`A deny list can hold up to ${MAX_DENY} entries.`);
    if (entry.targetId && s.denylists.some((d) => d.type === entry.type && d.targetId === entry.targetId))
        throw new UsageError('That is on the deny list already.');
    const row = { id: newBindId(), ...entry, reason: entry.reason ? String(entry.reason).slice(0, 200) : null };
    await saveSettings(ctx.guild.id, { denylists: [...s.denylists, row] });
    return { row, settings: s };
}
const denyTail = (s) => (s.denyAction === 'none' ? ' They keep only the unverified role; set `denylist action kick` or `ban` to remove them too.' : ` On their next update they are ${s.denyAction === 'ban' ? 'banned' : 'kicked'}.`);
export const denylist = defineCommand({
    name: 'denylist', aliases: ['denylists', 'robloxdeny', 'rdeny', 'blacklistroblox'], module: 'Utility',
    description: 'Roblox accounts, groups or a condition that get no roles here (and can be kicked or banned)',
    usage: 'denylist view',
    userPermissions: manage,
    execute: async (ctx) => denylist.subcommands.view.execute(ctx),
    subcommands: {
        view: denyCmd('view', {
            aliases: ['list', 'show'], description: 'See this server\'s Roblox deny list', usage: 'denylist view',
            execute: async (ctx) => {
                const s = await loadSettings(ctx.guild.id);
                const lines = s.denylists.map((d) => `\`${d.id}\` ${describeDeny(d)}${d.reason ? ` • ${d.reason}` : ''}`);
                const box = new ContainerBuilder().addTextDisplayComponents(text([
                    '### Roblox deny list',
                    `**What happens:** ${s.denyAction === 'none' ? 'they get no roles (only the unverified role)' : s.denyAction === 'kick' ? 'no roles, and they are kicked' : 'no roles, and they are banned'}`,
                    lines.length ? lines.join('\n') : 'Nobody yet. Add a Roblox account with `denylist user <username> [reason]`, a group with `denylist group <group id> [reason]`, or a condition with `denylist custom <condition>`.',
                ].join('\n').slice(0, 3800)));
                return ctx.send(cv2(box));
            },
        }),
        user: denyCmd('user', {
            aliases: ['account', 'player'], description: 'Deny a Roblox account', usage: 'denylist user <username> [reason]',
            examples: ['denylist user builderman alt account'],
            execute: async (ctx) => {
                const [name, ...why] = ctx.args;
                const u = isRobloxId(name) ? { id: String(name), name: null } : await userByName(name);
                if (!u)
                    throw new UsageError('No Roblox account has that username.');
                const { row, settings } = await addDeny(ctx, { type: 'user', targetId: u.id, name: u.name, reason: why.join(' ') || null });
                return ctx.ok(`\`${row.id}\` **${u.name ?? u.id}** is on the deny list.${denyTail(settings)}`);
            },
        }),
        group: denyCmd('group', {
            aliases: ['groupdeny'], description: 'Deny everyone in a Roblox group', usage: 'denylist group <group> [reason]',
            examples: ['denylist group 964829128 rival group'],
            execute: async (ctx) => {
                const [raw, ...why] = ctx.args;
                if (!isRobloxId(raw))
                    throw new UsageError('Give the Roblox group ID (the number in the group\'s address).');
                const g = await groupInfo(raw);
                if (!g)
                    throw new UsageError(`No Roblox group has the ID ${raw}.`);
                const { row, settings } = await addDeny(ctx, { type: 'group', targetId: g.id, name: g.name, reason: why.join(' ') || null });
                return ctx.ok(`\`${row.id}\` Everyone in **${g.name}** is on the deny list.${denyTail(settings)}`);
            },
        }),
        custom: denyCmd('custom', {
            aliases: ['condition'], description: 'Deny everyone a condition is true for (add | reason at the end)', usage: 'denylist custom <condition>',
            examples: ['denylist custom AccountAge < 7 | brand-new account'],
            execute: async (ctx) => {
                const line = ctx.args.join(' ');
                const [code, ...why] = line.split('|');
                let clean;
                try {
                    clean = cleanCondition(code);
                }
                catch (err) {
                    if (err instanceof ConditionError)
                        throw new UsageError(err.message, `You can use ${FUNC_NAMES.map((f) => `\`${f}\``).join(', ')}, with and, or, not and brackets.`);
                    throw err;
                }
                const { row, settings } = await addDeny(ctx, { type: 'custom', code: clean, reason: why.join('|').trim() || null });
                return ctx.ok(`\`${row.id}\` Everyone \`${clean}\` is true for is on the deny list.${denyTail(settings)}`);
            },
        }),
        remove: denyCmd('remove', {
            aliases: ['delete', 'del', 'rm'], description: 'Take an entry off the deny list by its code', usage: 'denylist remove <entry>',
            execute: async (ctx) => {
                const id = String(ctx.args[0] ?? '').toLowerCase();
                const s = await loadSettings(ctx.guild.id);
                if (!s.denylists.some((d) => d.id === id))
                    throw new UsageError('Nothing on the deny list has that code.', 'Each entry\'s code is shown first in `denylist view`.');
                await saveSettings(ctx.guild.id, { denylists: s.denylists.filter((d) => d.id !== id) });
                return ctx.ok(`\`${id}\` is off the deny list. They get their roles on their next \`update\`.`);
            },
        }),
        action: denyCmd('action', {
            aliases: ['punishment', 'mode'], description: 'What happens to people on the deny list: none, kick or ban', usage: 'denylist action <none|kick|ban>',
            execute: async (ctx) => {
                const want = String(ctx.args[0] ?? '').toLowerCase();
                if (!DENY_ACTIONS.includes(want))
                    throw new UsageError('Pick `none`, `kick` or `ban`.');
                const me = ctx.guild.members.me;
                const perm = want === 'ban' ? PermissionFlagsBits.BanMembers : want === 'kick' ? PermissionFlagsBits.KickMembers : null;
                if (perm && !ctx.member?.permissions.has(perm))
                    throw new PermissionError(`You need ${want === 'ban' ? 'Ban' : 'Kick'} Members to set that.`);
                await saveSettings(ctx.guild.id, { denyAction: want });
                const missing = perm && !me?.permissions.has(perm) ? ` rival is missing ${want === 'ban' ? 'Ban' : 'Kick'} Members, so give it that first.` : '';
                return ctx.ok(want === 'none' ? 'People on the deny list just get no roles now.' : `People on the deny list are ${want === 'ban' ? 'banned' : 'kicked'} when they're updated (on join, with \`update\` or update-all).${missing}`);
            },
        }),
    },
});

/* ------------------------------------------------------------------ update everyone */
function progressCard(job, guildId) {
    const pct = job.total ? Math.floor((job.done / job.total) * 100) : 0;
    const bar = '█'.repeat(Math.round(pct / 5)).padEnd(20, '░');
    const state = job.finished ? (job.error ? `Stopped by an error: ${job.error}` : job.stopped ? 'Stopped.' : 'Done.') : job.total ? 'Updating, one member at a time…' : 'Fetching the member list…';
    const box = new ContainerBuilder().addTextDisplayComponents(text([
        `### ${icon('refresh', '🔄')} Update everyone${job.roleId ? ` with <@&${job.roleId}>` : ''}`,
        state,
        `\`${bar}\` ${pct}%`,
        `**Checked:** ${job.done} of ${job.total || '…'} • **Linked:** ${job.linked} • **Changed:** ${job.changed}${job.kicked ? ` • **Removed by the deny list:** ${job.kicked}` : ''}${job.failed ? ` • **Couldn't update:** ${job.failed}` : ''}`,
        job.finished ? `-# Took ${Math.max(1, Math.round((Date.now() - job.startedAt) / 60_000))} min.` : '-# rival waits between changes so Discord and Roblox keep up; a big server takes a while.',
    ].join('\n')));
    if (!job.finished)
        box.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Danger).setCustomId(cid.build(NS, 'stopall', guildId)).setLabel('Stop')));
    return cv2(box);
}
export const updateall = defineCommand({
    name: 'updateall', aliases: ['update-all', 'massupdate', 'updateeveryone', 'updaterole'], module: 'Utility',
    description: 'Update everyone\'s Roblox roles and nickname here, or everyone with one role',
    usage: 'updateall [role]',
    userPermissions: manage,
    botPermissions: [PermissionFlagsBits.ManageRoles],
    cooldown: { uses: 2, windowMs: 60_000 },
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('Run this in a server.');
        const settings = await loadSettings(ctx.guild.id);
        if (!isSetUp(settings))
            throw new UsageError('This server hasn\'t set up Roblox roles yet.', 'Start with `binds verified @role` and `binds rank <group id> <rank> @role`, or on the dashboard.');
        const roleId = roleIds(ctx.args)[0] ?? null;
        if (roleId && !ctx.guild.roles.cache.has(roleId))
            throw new UsageError('That role isn\'t in this server.');
        const running = jobOf(ctx.guild.id);
        if (running)
            return ctx.send(progressCard(running, ctx.guild.id));
        let message = null;
        const job = await startUpdateAll(ctx.guild, {
            roleId, by: ctx.author.id,
            onProgress: async (j) => { if (message) await message.edit(progressCard(j, ctx.guild.id)).catch(() => undefined); },
        }).catch((err) => { throw new UsageError(err.message); });
        message = await ctx.send(progressCard(job, ctx.guild.id));
        return message;
    },
});

/* ------------------------------------------------------------------ the code way in, and updates on join */
async function quietly(interaction, body) {
    const payload = typeof body === 'string' ? { content: body.slice(0, 2000) } : body;
    const out = { ...payload, flags: MessageFlags.Ephemeral | (payload.flags ?? 0), allowedMentions: { parse: [] } };
    try {
        if (interaction.replied || interaction.deferred)
            return await interaction.followUp(out);
        return await interaction.reply(out);
    }
    catch {
        return null;
    }
}
async function onPress(interaction, [action, a]) {
    // The panel's Update Roles (roverify/panel.js): the presser's own roles, answered privately.
    if (action === 'upd' && interaction.isButton()) {
        if (!interaction.inCachedGuild() || interaction.guildId !== a)
            return quietly(interaction, 'This panel belongs to another server.');
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const settings = await loadSettings(interaction.guildId);
        if (!isSetUp(settings))
            return interaction.editReply({ content: 'This server hasn\'t set up Roblox roles yet.' });
        const account = await accountFor(interaction.guildId, interaction.user.id);
        if (!account) {
            const card = linkCard(interaction.guildId, 'Then press Update Roles again.');
            return interaction.editReply({ components: card.components, flags: MessageFlags.IsComponentsV2 });
        }
        const { done } = await updateMember(interaction.guild, interaction.member);
        const card = resultCard(done, { title: `You're verified as ${account.robloxName}` });
        return interaction.editReply({ components: card.components, flags: MessageFlags.IsComponentsV2 });
    }
    if (action === 'stopall' && interaction.isButton()) {
        if (!interaction.inGuild() || interaction.guildId !== a || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild))
            return quietly(interaction, 'Only someone with Manage Server can stop it.');
        const stopped = stopUpdateAll(a);
        return quietly(interaction, stopped ? 'Stopping after the member it is on.' : 'It has already finished.');
    }
    if (action === 'code' && interaction.isButton()) {
        const modal = new ModalBuilder().setCustomId(cid.build(NS, 'name', a)).setTitle('Link with a code')
            .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('name').setLabel('Your Roblox username').setStyle(TextInputStyle.Short).setMinLength(3).setMaxLength(20).setRequired(true)));
        return interaction.showModal(modal);
    }
    if (action === 'name' && interaction.isModalSubmit()) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            const { code, user } = await startCode(interaction.user.id, interaction.fields.getTextInputValue('name'));
            const box = new ContainerBuilder().addTextDisplayComponents(text([
                `### Link **${user.name}** with a code`,
                `1. Open your Roblox profile and press the pencil next to **About**.`,
                `2. Put this anywhere in it, then save:\n\`\`\`\n${code}\n\`\`\``,
                `3. Come back and press **Check**. You can take the code out again afterwards.`,
                `-# The code works for 20 minutes. Only you can see this.`,
            ].join('\n'))).addActionRowComponents(new ActionRowBuilder().addComponents(
                new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(profileUrl(user.id)).setLabel('Open my profile'),
                new ButtonBuilder().setStyle(ButtonStyle.Success).setCustomId(cid.build(NS, 'check', a)).setLabel('Check'),
            ));
            return interaction.editReply(cv2(box));
        }
        catch (err) {
            return interaction.editReply({ content: err instanceof LinkError || err?.message ? `${icon('cross2', '❌')} ${err.message}` : 'That didn\'t work. Try again.' });
        }
    }
    if (action === 'check' && interaction.isButton()) {
        await interaction.deferUpdate().catch(() => undefined);
        try {
            const linked = await checkCode(interaction.user.id);
            let tail = '';
            const guild = a && a !== '-' ? interaction.client.guilds.cache.get(a) : interaction.guild;
            const member = guild ? await guild.members.fetch(interaction.user.id).catch(() => null) : null;
            if (guild && member && isSetUp(await loadSettings(guild.id))) {
                const { done } = await updateMember(guild, member);
                tail = `\n-# Your roles here are up to date: ${done.added.length} added, ${done.removed.length} removed${done.renamed ? ', nickname set' : ''}.`;
            }
            return interaction.editReply(cv2(new ContainerBuilder().addTextDisplayComponents(text(`### ${icon('check2', '✅')} You have been successfully verified\nYour Discord account is linked to **${linked.robloxName}**.${tail}`))));
        }
        catch (err) {
            return quietly(interaction, `${icon('cross2', '❌')} ${err?.message ?? 'That didn\'t work. Try again.'}`);
        }
    }
}

/** Called by the dashboard API after a link from rival.cx: gives the roles in the server the person came from. */
export async function updateAfterLink(client, guildId, discordId) {
    const guild = guildId ? client.guilds.cache.get(guildId) : null;
    if (!guild)
        return null;
    const member = await guild.members.fetch(discordId).catch(() => null);
    if (!member || !isSetUp(await loadSettings(guild.id)))
        return null;
    const { done } = await updateMember(guild, member);
    return { added: done.added.length, removed: done.removed.length, renamed: done.renamed, guild: guild.name };
}

export function registerRoVerify(client) {
    client.registerComponent({
        namespace: NS,
        execute: (interaction, args) => onPress(interaction, args).catch((err) => {
            logger.warn({ err: err?.message }, 'roverify: button failed');
            return quietly(interaction, 'Something went wrong. Try again in a moment.');
        }),
    });
    // Update on join: linked people get their roles and nickname, everyone else the unverified role.
    client.on('guildMemberAdd', async (member) => {
        try {
            if (member.user.bot)
                return;
            const settings = await loadSettings(member.guild.id);
            if (!settings.autoUpdate || !isSetUp(settings))
                return;
            const plan = await planUpdate(member.guild, member, { settings });
            await applyUpdate(member.guild, member, plan, 'bounty: Roblox update on join');
        }
        catch (err) {
            logger.debug({ err: err?.message, guild: member.guild.id }, 'roverify: update on join failed');
        }
    });
}
