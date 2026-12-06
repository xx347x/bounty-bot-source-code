/**
 * Working out and giving someone their roles and nickname from their linked Roblox account (modules/roverify),
 * the way RoWifi's and Bloxlink's /update do. A server sets:
 *   - a verified role (given to anyone linked) and an unverified role (given to anyone who isn't);
 *   - a nickname format, e.g. "{roblox-username}" or "{display-name} (@{roblox-username})";
 *   - binds, each giving Discord roles and optionally a nickname prefix ("[OF-9] name") or its own nickname format:
 *     a Roblox group (any member of it), a group rank or range of ranks, not being in a group (guest), owning an
 *     asset or a gamepass, having a badge, or a custom condition (custom.js). When several match, the one with the
 *     highest priority (then the highest rank) decides the nickname;
 *   - bypass roles: members with one are left alone;
 *   - deny lists: Roblox accounts, groups or a condition that get no roles at all (only the unverified role), and
 *     what else happens to them: nothing, a kick or a ban (deny_action).
 * Roles that a bind or the verified/unverified role hands out are "managed": an update adds the ones that match
 * and takes away the ones that don't. Nothing else on a member is touched.
 */
import { PermissionFlagsBits } from 'discord.js';
import { eq } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { db, schema } from '../../db/index.js';
import { remember, forget } from '../../core/cache.js';
import { accountFor } from './links.js';
import { badgesOwned, groupsOf, ownsItem, userById } from './roblox.js';
import { ConditionError, evaluate, needsOf, parseCondition } from './custom.js';

export const MAX_BINDS = 60;
export const MAX_DENY = 50;
export const BIND_TYPES = ['rank', 'group', 'guest', 'asset', 'pass', 'badge', 'custom'];
export const DENY_TYPES = ['user', 'group', 'custom'];
export const DENY_ACTIONS = ['none', 'kick', 'ban'];
const DEFAULT_NICK = '{roblox-username}';
const settingsKey = (guildId) => `bounty:rv:settings:${guildId}`;

export async function loadSettings(guildId) {
    return remember(settingsKey(guildId), 60, async () => {
        const [row] = await db.select().from(schema.robloxSettings).where(eq(schema.robloxSettings.guildId, guildId)).limit(1);
        return {
            guildId,
            verifiedRoleId: row?.verifiedRoleId ?? null,
            unverifiedRoleId: row?.unverifiedRoleId ?? null,
            nickname: row?.nickname || DEFAULT_NICK,
            autoUpdate: row?.autoUpdate ?? true,
            bypassRoleIds: Array.isArray(row?.bypassRoleIds) ? row.bypassRoleIds : [],
            binds: Array.isArray(row?.binds) ? row.binds : [],
            denylists: Array.isArray(row?.denylists) ? row.denylists : [],
            denyAction: DENY_ACTIONS.includes(row?.denyAction) ? row.denyAction : 'none',
            logChannelId: row?.logChannelId ?? null,
            panel: row?.panel && typeof row.panel === 'object' ? row.panel : {},
        };
    });
}
export async function saveSettings(guildId, patch) {
    const now = await loadSettings(guildId);
    const next = { ...now, ...patch, guildId };
    const row = {
        guildId, verifiedRoleId: next.verifiedRoleId, unverifiedRoleId: next.unverifiedRoleId, nickname: next.nickname || DEFAULT_NICK,
        autoUpdate: Boolean(next.autoUpdate), bypassRoleIds: next.bypassRoleIds, binds: next.binds,
        denylists: next.denylists, denyAction: next.denyAction, logChannelId: next.logChannelId, panel: next.panel ?? {}, updatedAt: new Date(),
    };
    await db.insert(schema.robloxSettings).values(row).onConflictDoUpdate({ target: schema.robloxSettings.guildId, set: row });
    await forget(settingsKey(guildId));
    return loadSettings(guildId);
}
export const newBindId = () => randomBytes(3).toString('hex');
/** Whether this server has set anything up for Roblox. */
export const isSetUp = (s) => Boolean(s.verifiedRoleId || s.unverifiedRoleId || s.binds.length || s.denylists.length);

/* ------------------------------------------------------------------ nickname */
export const NICK_VARS = ['{roblox-username}', '{display-name}', '{smart-name}', '{roblox-id}', '{discord-name}', '{discord-display}', '{prefix}', '{rank-name}', '{group-name}'];
export function formatNickname(template, { account, member, bind, group }) {
    const display = account.displayName || account.robloxName;
    const smart = display && display !== account.robloxName ? `${display} (@${account.robloxName})` : account.robloxName;
    let out = String(template || DEFAULT_NICK)
        .replaceAll('{roblox-username}', account.robloxName)
        .replaceAll('{display-name}', display)
        .replaceAll('{smart-name}', smart)
        .replaceAll('{roblox-id}', account.robloxId)
        .replaceAll('{discord-name}', member.user.username)
        .replaceAll('{discord-display}', member.user.globalName ?? member.user.username)
        .replaceAll('{prefix}', bind?.prefix ?? '')
        .replaceAll('{rank-name}', group?.roleName ?? '')
        .replaceAll('{group-name}', group?.groupName ?? '');
    // A prefix shows in brackets in front, unless the format places it itself.
    if (bind?.prefix && !String(template).includes('{prefix}'))
        out = `[${bind.prefix}] ${out}`;
    out = out.replace(/\s{2,}/g, ' ').replace(/\[\s*\]/g, '').trim();
    // Discord's limit is 32 characters: the end is cut, never the prefix.
    return out.length > 32 ? out.slice(0, 32).trimEnd() : out;
}

/* ------------------------------------------------------------------ the plan */
const ITEM_WORD = { asset: 'Asset', pass: 'Gamepass', badge: 'Badge' };
export function describeBind(b) {
    switch (b.type) {
        case 'group': return `Groupbind (Group Id: ${b.groupId})`;
        case 'guest': return `Guestbind (not in Group Id: ${b.groupId})`;
        case 'asset':
        case 'pass':
        case 'badge': return `${ITEM_WORD[b.type]}bind (${ITEM_WORD[b.type]} Id: ${b.targetId})`;
        case 'custom': return `Custombind (${b.id})`;
        default: return `Rankbind (Group Id: ${b.groupId}, Rank Id: ${b.min === b.max ? b.min : `${b.min}-${b.max}`})`;
    }
}
/** A condition's tree, read once per text (custom binds and custom deny-list entries). Null when it doesn't read. */
const trees = new Map();
function treeOf(code) {
    if (!trees.has(code)) {
        let tree = null;
        try {
            tree = parseCondition(code);
        }
        catch (err) {
            if (!(err instanceof ConditionError))
                throw err;
        }
        if (trees.size > 500)
            trees.clear();
        trees.set(code, tree);
    }
    return trees.get(code);
}
/**
 * Everything the binds and deny lists need to know about the account, looked up once:
 * { robloxId, groups, assets: Map(id → true|false|null), passes: Map, badges: Set, roles: Set, created, hidden: Set }.
 */
async function factsFor(account, member, settings) {
    const need = { groups: false, created: false, assets: new Set(), passes: new Set(), badges: new Set() };
    for (const b of settings.binds) {
        if (['rank', 'group', 'guest'].includes(b.type ?? 'rank'))
            need.groups = true;
        else if (b.type === 'asset')
            need.assets.add(String(b.targetId));
        else if (b.type === 'pass')
            need.passes.add(String(b.targetId));
        else if (b.type === 'badge')
            need.badges.add(String(b.targetId));
        else if (b.type === 'custom' && treeOf(b.code))
            needsOf(treeOf(b.code), need);
    }
    for (const d of settings.denylists) {
        if (d.type === 'group')
            need.groups = true;
        else if (d.type === 'custom' && treeOf(d.code))
            needsOf(treeOf(d.code), need);
    }
    const id = account.robloxId;
    const items = async (kind, ids) => new Map(await Promise.all([...ids].slice(0, 40).map(async (x) => [x, await ownsItem(id, kind, x).catch(() => null)])));
    const [groups, assets, passes, badges, user] = await Promise.all([
        need.groups ? groupsOf(id) : new Map(),
        items('Asset', need.assets),
        items('GamePass', need.passes),
        need.badges.size ? badgesOwned(id, [...need.badges]).catch(() => new Set()) : new Set(),
        need.created ? userById(id).catch(() => null) : null,
    ]);
    return { robloxId: id, groups, assets, passes, badges, roles: new Set(member.roles.cache.keys()), created: user?.created ?? null, hidden: new Set() };
}
function matches(b, facts) {
    const type = b.type ?? 'rank';
    if (type === 'asset' || type === 'pass') {
        const v = (type === 'asset' ? facts.assets : facts.passes).get(String(b.targetId));
        if (v === null)
            facts.hidden.add(`${ITEM_WORD[type]} ${b.targetId}`);
        return v === true;
    }
    if (type === 'badge')
        return facts.badges.has(String(b.targetId));
    if (type === 'custom') {
        const tree = treeOf(b.code);
        return tree ? evaluate(tree, facts) : false;
    }
    const g = facts.groups.get(String(b.groupId));
    if (type === 'guest')
        return !g;
    if (!g)
        return false;
    if (type === 'group')
        return true;
    return g.rank >= Number(b.min) && g.rank <= Number(b.max ?? b.min);
}
/** The first deny-list entry this account is on, or null. */
function deniedBy(settings, facts) {
    for (const d of settings.denylists) {
        if (d.type === 'user' && String(d.targetId) === String(facts.robloxId))
            return d;
        if (d.type === 'group' && facts.groups.has(String(d.targetId)))
            return d;
        if (d.type === 'custom' && treeOf(d.code) && evaluate(treeOf(d.code), facts))
            return d;
    }
    return null;
}
export function describeDeny(d) {
    return d.type === 'user' ? `Roblox account ${d.name ? `${d.name} (${d.targetId})` : d.targetId}`
        : d.type === 'group' ? `Roblox group ${d.name ? `${d.name} (${d.targetId})` : d.targetId}`
            : `the condition \`${String(d.code).slice(0, 120)}\``;
}

/**
 * What an update would do for this member, without doing it:
 * { account, checks: [{ ok, text }], skip, nickname: { value, current, by, blocked }, add, remove, blocked, current }
 * (role IDs). `blocked` are managed roles bounty can't give or take because they sit above its own top role.
 */
export async function planUpdate(guild, member, { settings, account } = {}) {
    settings ??= await loadSettings(guild.id);
    account = account === undefined ? await accountFor(guild.id, member.id) : account;
    const me = guild.members.me;
    const myTop = me?.roles.highest?.position ?? 0;
    const canManageRoles = Boolean(me?.permissions.has(PermissionFlagsBits.ManageRoles));
    const canManageNicks = Boolean(me?.permissions.has(PermissionFlagsBits.ManageNicknames));
    const isOwner = guild.ownerId === member.id;
    const bypass = settings.bypassRoleIds.find((id) => member.roles.cache.has(id));
    const checks = [
        { ok: !isOwner, text: isOwner ? 'You are the server owner: Discord doesn\'t let bots change the owner\'s nickname.' : 'You are not the server owner.' },
        { ok: !bypass, text: bypass ? `You have <@&${bypass}>, which this server marked as bypass: nothing is changed.` : 'You do not have a role which has been marked as bypass.' },
        { ok: canManageRoles, text: canManageRoles ? 'rival can manage roles here.' : 'rival is missing the Manage Roles permission.' },
    ];
    const managed = new Set([settings.verifiedRoleId, settings.unverifiedRoleId, ...settings.binds.flatMap((b) => b.roles ?? [])].filter(Boolean));
    const want = new Set();
    let decided = null; // { bind, group }
    let groups = new Map();
    let denied = null;
    let hidden = [];
    if (account) {
        const facts = await factsFor(account, member, settings);
        groups = facts.groups;
        denied = deniedBy(settings, facts);
        if (denied) {
            if (settings.unverifiedRoleId)
                want.add(settings.unverifiedRoleId);
            checks.push({ ok: false, text: `This Roblox account is on this server's deny list (${describeDeny(denied)})${denied.reason ? `: ${denied.reason}` : ''}. It gets no roles here.` });
        }
        else {
            if (settings.verifiedRoleId)
                want.add(settings.verifiedRoleId);
            const hits = settings.binds.filter((b) => matches(b, facts));
            for (const b of hits)
                for (const r of b.roles ?? [])
                    want.add(r);
            const rankOf = (b) => groups.get(String(b.groupId))?.rank ?? 0;
            const ranked = hits.filter((b) => b.prefix || b.nickname)
                .sort((a, b) => (Number(b.priority ?? 0) - Number(a.priority ?? 0)) || (rankOf(b) - rankOf(a)));
            if (ranked[0])
                decided = { bind: ranked[0], group: groups.get(String(ranked[0].groupId)) };
        }
        hidden = [...facts.hidden];
        if (hidden.length)
            checks.push({ ok: false, text: `Your Roblox inventory is private, so rival can't see ${hidden.slice(0, 3).join(', ')}${hidden.length > 3 ? ` and ${hidden.length - 3} more` : ''}. Make it public in Roblox's Privacy settings, then update again.` });
    }
    else if (settings.unverifiedRoleId)
        want.add(settings.unverifiedRoleId);

    const exists = (id) => guild.roles.cache.has(id);
    const above = (id) => (guild.roles.cache.get(id)?.position ?? 0) >= myTop;
    const has = (id) => member.roles.cache.has(id);
    const add = [...want].filter((id) => exists(id) && !has(id));
    const remove = [...managed].filter((id) => !want.has(id) && has(id));
    const blocked = [...add, ...remove].filter(above);

    let nickname = { value: null, current: member.nickname ?? null, by: null, blocked: null };
    if (account && !denied) {
        const template = decided?.bind.nickname || settings.nickname || DEFAULT_NICK;
        const value = formatNickname(template, { account, member, bind: decided?.bind, group: decided?.group });
        nickname = {
            value, current: member.nickname ?? null,
            by: decided ? describeBind(decided.bind) : 'the server\'s nickname format',
            blocked: isOwner ? 'server owner' : !canManageNicks ? 'rival is missing Manage Nicknames' : (member.roles.highest?.position ?? 0) >= myTop ? 'your top role is above rival\'s' : null,
        };
    }
    return {
        account, checks, skip: Boolean(bypass), nickname, add, remove, blocked, managed: [...managed],
        current: [...member.roles.cache.keys()].filter((id) => id !== guild.id),
        groups, decided, denied, hidden,
        punish: denied && settings.denyAction !== 'none' && !isOwner && !bypass ? settings.denyAction : null,
    };
}

/** Runs the plan. Returns { ...plan, added, removed, renamed, failed: [text] }. */
export async function applyUpdate(guild, member, plan, reason = 'bounty: Roblox update') {
    const failed = [];
    let added = [], removed = [], renamed = false;
    if (plan.skip)
        return { ...plan, added, removed, renamed, failed, punished: null };
    const ok = (id) => !plan.blocked.includes(id);
    const toAdd = plan.add.filter(ok), toRemove = plan.remove.filter(ok);
    if (toAdd.length) {
        await member.roles.add(toAdd, reason).then(() => { added = toAdd; }).catch((err) => failed.push(`Adding roles failed: ${err?.message ?? 'unknown error'}`));
    }
    if (toRemove.length) {
        await member.roles.remove(toRemove, reason).then(() => { removed = toRemove; }).catch((err) => failed.push(`Removing roles failed: ${err?.message ?? 'unknown error'}`));
    }
    const nick = plan.nickname;
    if (nick.value && !nick.blocked && nick.value !== (member.nickname ?? member.user.globalName ?? member.user.username)) {
        await member.setNickname(nick.value, reason).then(() => { renamed = true; }).catch((err) => failed.push(`The nickname couldn't be changed: ${err?.message ?? 'unknown error'}`));
    }
    let punished = null;
    if (plan.punish && member.guild.ownerId !== member.id) {
        const why = `bounty: on the Roblox deny list${plan.denied?.reason ? ` (${plan.denied.reason})` : ''}`.slice(0, 500);
        if (plan.punish === 'ban' && member.bannable)
            await member.ban({ reason: why }).then(() => { punished = 'banned'; }).catch((err) => failed.push(`The ban failed: ${err?.message ?? 'unknown error'}`));
        else if (plan.punish === 'kick' && member.kickable)
            await member.kick(why).then(() => { punished = 'kicked'; }).catch((err) => failed.push(`The kick failed: ${err?.message ?? 'unknown error'}`));
        else
            failed.push(`rival can't ${plan.punish} this member (its role is too low, or it's missing the permission).`);
        if (punished)
            void logTo(guild, `${punished === 'banned' ? '🔨' : '👢'} <@${member.id}> was ${punished}: their Roblox account ${plan.account ? `**${plan.account.robloxName}**` : ''} is on the deny list (${describeDeny(plan.denied)})${plan.denied?.reason ? `. Reason: ${plan.denied.reason}` : '.'}`);
    }
    return { ...plan, added, removed, renamed, failed, punished };
}

/** Posts one line to the server's verification log channel, if it has one. Never throws. */
export async function logTo(guild, line) {
    try {
        const settings = await loadSettings(guild.id);
        const channel = settings.logChannelId ? guild.channels.cache.get(settings.logChannelId) : null;
        if (!channel?.isTextBased?.())
            return;
        await channel.send({ content: String(line).slice(0, 1900), allowedMentions: { parse: [] } });
    }
    catch {
        /* a log that can't be posted is not worth failing an update over */
    }
}
