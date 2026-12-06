/**
 * Roblox lookups.
 *
 * Everything here reads Roblox's public API (and Rolimons' public player
 * endpoint for RAP / value) — the same data any visitor sees on a profile page.
 * Nothing is scraped, nothing needs a session, and nothing is joined against
 * Discord accounts or against a person's other Roblox accounts: each lookup
 * answers for the one username or ID it was given, nothing more.
 *
 * How it looks (matches the reference screenshots):
 *
 *   1. `••• @you: scanning `name`'s profile..`   a quote line while the data loads
 *   2. the same message is edited into the profile card:
 *        title with verified + Roblox marks, stats, RAP / value, ID / status /
 *        inventory, created / badges / last seen / last game, bio
 *   3. a `View` dropdown INSIDE the card switches between
 *        User Profile · Avatar · Groups · Games · Currently Wearing ·
 *        Previous Usernames · Friends · Followers · Following · Rolimons
 *   4. Avatar shows full / headshot / bust with link buttons; the list views
 *      (Groups, Games, Wearing, Friends, Followers, Following) show five rows
 *      with a picture each, `‹ 1/12 ›` paging and a red delete button.
 *
 * Roblox splits this across many subdomains and none of them accept a username
 * directly, so every command starts by resolving a name to a numeric id. When a
 * name has no exact account, the closest spellings Roblox's own search returns
 * are offered in a menu instead of a flat "not found".
 *
 * Icons: drop `roblox.png` and `roblox_verified.png` into assets/icons and the
 * bot uploads them like every other icon; until then Unicode stand-ins are used.
 */
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder,
    MessageFlags, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder,
    ThumbnailBuilder,
} from 'discord.js';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { BountyError, NotFoundError, UpstreamError, UsageError } from '../../../core/errors.js';
import { ts, card, stat, statPlain, statBlock } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { remember } from '../../../core/cache.js';

/* ------------------------------------------------------------------ http */
async function roblox(url, ttl = 120, init) {
    return remember(`bounty:rbx:${url}:${init?.body ?? ''}`, ttl, async () => {
        const response = await fetch(url, {
            ...init,
            headers: { accept: 'application/json', 'content-type': 'application/json', ...init?.headers },
            signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        if (!response)
            throw new UpstreamError('Roblox did not respond in time.');
        if (response.status === 429)
            throw new UpstreamError('Roblox is rate limiting lookups. Try again shortly.');
        if (!response.ok)
            throw new UpstreamError(`Roblox returned ${response.status}.`);
        return response.json();
    });
}
const profile = (id) => roblox(`https://users.roblox.com/v1/users/${id}`, 300);
/** Same call, but a failure means "no data" rather than "no card". */
const optional = (promise, fallback = null) => promise.catch(() => fallback);

/** Thumbnails come back as { data: [{ targetId, imageUrl, state }] }. Returns Map(id → url). */
async function thumbs(path, key, ids, size = '150x150') {
    if (!ids.length)
        return new Map();
    const body = await optional(roblox(`https://thumbnails.roblox.com/v1/${path}?${key}=${ids.join(',')}&size=${size}&format=Png&isCircular=false`, 600), { data: [] });
    return new Map((body.data ?? []).filter((d) => d.imageUrl).map((d) => [Number(d.targetId), d.imageUrl]));
}

/** Rolimons' public player endpoint. Null when the account is untracked or the site is down. */
async function rolimons(id) {
    const body = await optional(roblox(`https://api.rolimons.com/players/v1/playerinfo/${id}`, 600));
    return body && typeof body.rap === 'number' ? body : null;
}


/**
 * Roblox does not say whether an account's email is verified, but verifying one awards these items
 * (the Verified Sign and the later verification hats). Owning any of them means a verified email.
 * Ownership checks work even on private inventories. Unknown when every check fails.
 */
const EMAIL_ITEMS = [1567446, 18824203, 93078560, 102611803];
async function emailVerified(id) {
    const owned = await Promise.all(EMAIL_ITEMS.map((a) => optional(roblox(`https://inventory.roblox.com/v1/users/${id}/items/Asset/${a}/is-owned`, 900))));
    if (owned.some((o) => o === true))
        return true;
    return owned.every((o) => o === false) ? false : null;
}
/**
 * Roblox's presence API now answers "offline" for almost everyone it is asked about without a login.
 * Rolimons remembers where it last saw a player; that only counts as online if it was in the last 15 minutes.
 */
function rolimonsPresence(rol) {
    let last = Number(rol?.last_online);
    if (!Number.isFinite(last) || !last)
        return null;
    if (last > 1e11)
        last = Math.floor(last / 1000);
    if (Date.now() / 1000 - last > 900)
        return null;
    const where = String(rol.last_location ?? '').toLowerCase();
    if (where.includes('studio'))
        return 3;
    if (where.includes('game'))
        return 2;
    if (where.includes('website') || where.includes('online'))
        return 1;
    return null;
}

/* --------------------------------------------------- real Roblox badge art */
/** Set in registerRobloxPicker; badge icons are uploaded as application emoji. */
let appClient = null;
const badgeEmoji = new Map(); // badge id → '<:rbxb_id:123>'
let badgeEmojiLoaded = null;

async function loadExistingBadgeEmoji() {
    const all = await appClient.application.emojis.fetch().catch(() => null);
    for (const e of all?.values?.() ?? []) {
        const m = /^rbxb_(\d+)$/.exec(e.name ?? '');
        if (m)
            badgeEmoji.set(Number(m[1]), e.toString());
    }
}

/**
 * Roblox's own badge artwork (the accountinformation API hands back an imageUrl
 * for every badge) uploaded once as an application emoji, then reused. Anything
 * that fails just leaves that badge as its name.
 */
async function badgeIcons(badges) {
    if (!appClient?.application)
        return badgeEmoji;
    badgeEmojiLoaded ??= loadExistingBadgeEmoji();
    await badgeEmojiLoaded;
    await Promise.all(badges.map(async (b) => {
        if (badgeEmoji.has(b.id) || !b.imageUrl)
            return;
        try {
            const res = await fetch(b.imageUrl, { signal: AbortSignal.timeout(8000) });
            if (!res.ok)
                return;
            const created = await appClient.application.emojis.create({ attachment: Buffer.from(await res.arrayBuffer()), name: `rbxb_${b.id}` });
            badgeEmoji.set(b.id, created.toString());
        }
        catch { /* name shown instead */ }
    }));
    return badgeEmoji;
}

/* ------------------------------------------------------------ small bits */
/** An uploaded icon when there is one, otherwise a plain stand-in. */
const icon = (name, fallback) => {
    const found = emoji(name);
    return found && found !== '▫️' ? found : fallback;
};
const robloxMark = () => icon('rbx_logo', icon('roblox', '🟦'));
// roblox_verified2 is the newer seal; already-uploaded bots keep working with the old name until it uploads.
// rbx_verified2 is Roblox's own badge (the tilted blue square with a tick); the older art is the fallback until it uploads.
const verifiedMark = () => icon('rbx_verified2', icon('rbx_verified', icon('roblox_verified2', icon('roblox_verified', emoji('check2_green')))));
const premiumMark = () => icon('rbx_premium', icon('roblox_premium', '💎'));
const num = (n) => Number(n ?? 0).toLocaleString('en-US');
/** Keeps names with underscores or asterisks from turning into italics. */
const esc = (s) => String(s ?? '').replace(/([\\*_~`|>[\]])/g, '\\$1');
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const profileUrl = (id) => `https://www.roblox.com/users/${id}/profile`;

const text = (content) => new TextDisplayBuilder().setContent(content);
const rule = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const PAGE_SIZE = 5;

/* --------------------------------------------------------------- sessions */
/** token → { id, owner, cache } for a card that can still switch views. */
const sessions = new Map();
/** Name pickers waiting for a choice: token → { view, owner }. */
const pending = new Map();
const RBX_NS = 'rbxpick';

function openSession(id, owner) {
    const token = Math.random().toString(36).slice(2, 10);
    sessions.set(token, { id, owner, cache: {} });
    setTimeout(() => sessions.delete(token), 15 * 60_000).unref();
    return token;
}
/** Loads something once per card; a failed load is not remembered. */
function cached(session, key, loader) {
    if (!session.cache[key]) {
        session.cache[key] = loader().catch((err) => {
            delete session.cache[key];
            throw err;
        });
    }
    return session.cache[key];
}

/* --------------------------------------------------------- card plumbing */
/** [view id, menu label, icon name] — in the order of the screenshot's menu. */
const NAV = [
    ['profile', 'User Profile', 'user'],
    ['avatar', 'Avatar', 'camera'],
    ['groups', 'Groups', 'members'],
    ['games', 'Games', 'game'],
    ['wearing', 'Currently Wearing', 'tag'],
    ['details', 'Avatar Details', 'palette'],
    ['outfits', 'Outfits', 'image'],
    ['gamebadges', 'Recent Game Badges', 'trophy'],
    ['names', 'Previous Usernames', 'clock'],
    ['friends', 'Friends', 'smile'],
    ['followers', 'Followers', 'eye'],
    ['following', 'Following', 'search'],
    ['rolimons', 'Rolimons', 'chart'],
];

/** A select-menu option wants an emoji object, not the `<:name:id>` string. */
function emojiObject(value) {
    const custom = String(value).match(/^<(a?):(\w+):(\d+)>$/);
    return custom ? { id: custom[3], name: custom[2], animated: custom[1] === 'a' } : { name: String(value) };
}

function menuRow(token, active) {
    const menu = new StringSelectMenuBuilder()
        .setCustomId(cid.build(RBX_NS, 'view', token))
        .setPlaceholder('View')
        .addOptions(NAV.map(([value, label, glyph]) => ({
            label, value, emoji: emojiObject(emoji(glyph)), default: value === active,
        })));
    return new ActionRowBuilder().addComponents(menu);
}

function pagerRow(token, view, { page, pages }) {
    const go = (to, glyph, disabled) => new ButtonBuilder()
        .setCustomId(cid.build(RBX_NS, 'pg', view, token, Math.max(to, 0)))
        .setStyle(ButtonStyle.Secondary).setEmoji(emoji(glyph)).setDisabled(disabled);
    return new ActionRowBuilder().addComponents(
        go(page - 1, 'back', page <= 0),
        new ButtonBuilder().setCustomId(cid.build(RBX_NS, 'noop', token)).setLabel(`${page + 1}/${pages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
        go(page + 1, 'next', page >= pages - 1),
        new ButtonBuilder().setCustomId(cid.build(RBX_NS, 'del', token)).setStyle(ButtonStyle.Danger).setEmoji(emoji('trash')),
    );
}

/** The whole message: a container holding `fill`'s content, the View menu, and (for lists) the pager. */
function frame(token, view, fill, pager = null) {
    const container = new ContainerBuilder();
    fill(container);
    container.addActionRowComponents(menuRow(token, view));
    if (pager)
        container.addActionRowComponents(pagerRow(token, view, pager));
    return { components: [container], flags: MessageFlags.IsComponentsV2, keepIcons: true, allowedMentions: { parse: [] } };
}

/** Text with a picture on its right when there is one. */
function addRow(container, content, image) {
    if (image) {
        container.addSectionComponents(new SectionBuilder()
            .addTextDisplayComponents(text(content))
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(image)));
    }
    else {
        container.addTextDisplayComponents(text(content));
    }
}

/** `builderman (@builderman) ✓ ▣` — the top line of the profile and avatar cards. */
function nameLine(user, id, premium = false) {
    const marks = [user.hasVerifiedBadge ? verifiedMark() : null, premium ? premiumMark() : null, robloxMark()].filter(Boolean).join(' ');
    return `## [${esc(user.displayName)} (@${esc(user.name)})](${profileUrl(id)}) ${marks}`;
}
/** `**Followers (69898282)** — @builderman` — the top line of list cards. */
const listTitle = (label, total, user, id) => `**${label}${total == null ? '' : ` (${total})`}** — [@${esc(user.name)}](${profileUrl(id)})`;

/* --------------------------------------------------------------- profile */
const PRESENCE = [
    ['Offline', () => icon('status_offline', '⚪')],
    ['Online', () => icon('status_online', '🟢')],
    ['In game', () => emoji('game')],
    ['In Studio', () => icon('status_studio', '🛠️')],
];

async function renderProfile(session, token) {
    const id = session.id;
    const base = `https://friends.roblox.com/v1/users/${id}`;
    const [user, avatars, friends, followers, following, rol, badges, presence, inventory, hasPremium] = await Promise.all([
        profile(id),
        thumbs('users/avatar', 'userIds', [id], '150x150'),
        optional(roblox(`${base}/friends/count`, 300), { count: 0 }),
        optional(roblox(`${base}/followers/count`, 300), { count: 0 }),
        optional(roblox(`${base}/followings/count`, 300), { count: 0 }),
        rolimons(id),
        optional(roblox(`https://accountinformation.roblox.com/v1/users/${id}/roblox-badges`, 300), []),
        optional(roblox('https://presence.roblox.com/v1/presence/users', 30, { method: 'POST', body: JSON.stringify({ userIds: [id] }) })),
        optional(roblox(`https://inventory.roblox.com/v1/users/${id}/can-view-inventory`, 300)),
        // Roblox Premium membership (public endpoint; null when Roblox will not say).
        optional(roblox(`https://premiumfeatures.roblox.com/v1/users/${id}/validate-membership`, 600)),
    ]);
    const email = await emailVerified(id);
    const presenceInfo = presence?.userPresences?.[0];
    const badgeList = Array.isArray(badges) ? badges : [];
    const names = badgeList.map((b) => b.name);
    const isStaff = badgeList.some((b) => b.id === 1) || names.some((n) => /^administrator$/i.test(n));
    const premium = hasPremium === true || rol?.premium === true;
    session.premium = premium;

    // Block 1 — who they are and the headline numbers.
    const top = [
        nameLine(user, id, premium),
        isStaff ? `${robloxMark()} **Roblox staff** (Administrator badge)` : null,
        `[${num(friends.count)} friends](${profileUrl(id).replace('/profile', '/friends')}) • [${num(followers.count)} followers](${profileUrl(id)}) • [${num(following.count)} following](${profileUrl(id)})`,
        rol ? `[${num(rol.rap)} RAP](https://www.rolimons.com/player/${id}) • [${num(rol.value)} Value](https://www.rolimons.com/player/${id}) (${ts(new Date(), 'd')})` : null,
    ].filter(Boolean).join('\n');

    // Block 2 — identity facts, with the full-body render beside it.
    const presenceType = presenceInfo?.userPresenceType || rolimonsPresence(rol) || 0;
    const state = user.isBanned ? null : PRESENCE[presenceType];
    const facts = [
        `ID: \`${id}\``,
        user.isBanned ? 'Status: **Terminated**' : presenceInfo || presenceType ? `Status: **${state?.[0] ?? 'Unknown'}** ${state?.[1]() ?? ''}`.trim() : null,
        inventory && typeof inventory.canView === 'boolean' ? `Inventory: **${inventory.canView ? 'Public' : 'Private'}**` : null,
        email === true || (email === null && user.hasVerifiedBadge) ? `Email Verified: ${emoji('check2')} **Verified**` : email === false ? `Email Verified: ${emoji('warn2_amber')} **Not verified**` : null,
        premium ? `Premium: ${premiumMark()} **Roblox Premium**` : null,
        user.hasVerifiedBadge ? `Verified: ${verifiedMark()} **Verified badge**` : null,
    ].filter(Boolean).join('\n');

    // Block 3 — dates, badges, last activity, bio.
    const lastSeen = presenceInfo?.lastOnline
        ? new Date(presenceInfo.lastOnline)
        : typeof rol?.last_online === 'number' ? new Date(rol.last_online * 1000) : null;
    const icons = await badgeIcons(badgeList);
    const badgeLine = badgeList.map((b) => icons.get(b.id) ?? b.name).join(icons.size ? ' ' : ' • ');
    const bio = user.description?.trim();
    const history = [
        `Created: ${user.created ? `${ts(new Date(user.created), 'f')} (${ts(new Date(user.created), 'R')})` : 'Unknown'}`,
        badgeList.length ? `Badges (${badgeList.length}): ${badgeLine}` : 'Badges (0)',
        lastSeen && !Number.isNaN(lastSeen.getTime()) ? `Last Seen (Est.): ${ts(lastSeen, 'D')}` : null,
        presenceInfo?.lastLocation ? `Last Game: ${esc(presenceInfo.lastLocation)}` : null,
        bio ? `\n${clip(bio, 300)}` : null,
    ].filter((x) => x !== null).join('\n');

    return frame(token, 'profile', (c) => {
        c.addTextDisplayComponents(text(top));
        c.addSeparatorComponents(rule());
        addRow(c, facts, avatars.get(id));
        c.addSeparatorComponents(rule());
        c.addTextDisplayComponents(text(history));
    });
}

/* ---------------------------------------------------------------- avatar */
async function renderAvatar(session, token) {
    const id = session.id;
    const user = await profile(id);
    const [full, head, bust] = await Promise.all([
        thumbs('users/avatar', 'userIds', [id], '420x420'),
        thumbs('users/avatar-headshot', 'userIds', [id], '420x420'),
        thumbs('users/avatar-bust', 'userIds', [id], '420x420'),
    ]);
    const shots = [['Full', full.get(id)], ['Headshot', head.get(id)], ['Bust', bust.get(id)]].filter(([, url]) => url);
    return frame(token, 'avatar', (c) => {
        c.addTextDisplayComponents(text(nameLine(user, id, session.premium)));
        c.addSeparatorComponents(rule());
        if (!shots.length) {
            c.addTextDisplayComponents(text('Roblox has no avatar render for this account right now.'));
            return;
        }
        // The description is what shows as the ALT tag on each picture.
        c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(...shots.map(([label, url]) => new MediaGalleryItemBuilder().setURL(url).setDescription(label))));
        c.addActionRowComponents(new ActionRowBuilder().addComponents(...shots.map(([label, url]) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url))));
    });
}

/* ------------------------------------------------------------ list views */
const userRows = async (items) => {
    const heads = await thumbs('users/avatar-headshot', 'userIds', items.map((u) => u.id));
    return items.map((u) => ({
        text: `[${esc(u.displayName ?? u.name)}](${profileUrl(u.id)}) @${esc(u.name)}\n\`${u.id}\``,
        image: heads.get(u.id),
    }));
};

const groupRows = async (items) => {
    const icons = await thumbs('groups/icons', 'groupIds', items.map((g) => g.group.id));
    return items.map((g) => ({
        text: `[${esc(g.group.name)}](https://www.roblox.com/groups/${g.group.id})${g.group.hasVerifiedBadge ? ` ${verifiedMark()}` : ''}\n${esc(g.role.name)} (rank ${g.role.rank}) • ${num(g.group.memberCount)} members\n-# \`${g.group.id}\`${g.group.owner?.userId === undefined ? '' : g.group.owner ? ` • owner [@${esc(g.group.owner.username)}](${profileUrl(g.group.owner.userId)})` : ' • no owner'}`,
        image: icons.get(g.group.id),
    }));
};

const gameRows = async (items) => {
    const ids = items.map((g) => g.id);
    const [icons, stats] = await Promise.all([
        thumbs('games/icons', 'universeIds', ids),
        optional(roblox(`https://games.roblox.com/v1/games?universeIds=${ids.join(',')}`, 300), { data: [] }),
    ]);
    const byId = new Map((stats.data ?? []).map((s) => [s.id, s]));
    return items.map((g) => {
        const s = byId.get(g.id);
        const name = g.rootPlace?.id ? `[${esc(g.name)}](https://www.roblox.com/games/${g.rootPlace.id})` : `**${esc(g.name)}**`;
        const meta = [`\`${g.id}\``, s ? `${num(s.visits)} visits` : null, s?.playing ? `${num(s.playing)} playing` : null, s?.favoritedCount ? `${num(s.favoritedCount)} favourites` : null].filter(Boolean).join(' • ');
        const desc = (s?.description ?? g.description ?? '').replace(/\s+/g, ' ').trim();
        const dates = [g.created ? `Created ${ts(new Date(g.created), 'D')}` : null, (s?.updated ?? g.updated) ? `updated ${ts(new Date(s?.updated ?? g.updated), 'R')}` : null].filter(Boolean).join(' · ');
        return { text: [name, desc ? `-# ${esc(clip(desc, 140))}` : null, meta, dates ? `-# ${dates}` : null].filter(Boolean).join('\n'), image: icons.get(g.id) };
    });
};

const wearingRows = async (items) => {
    const [icons, details] = await Promise.all([
        thumbs('assets', 'assetIds', items),
        Promise.all(items.map((a) => optional(roblox(`https://economy.roblox.com/v2/assets/${a}/details`, 600)))),
    ]);
    return items.map((a, i) => ({
        text: `[${esc(details[i]?.Name ?? `Item ${a}`)}](https://www.roblox.com/catalog/${a})\n\`${a}\``,
        image: icons.get(a),
    }));
};

const outfitRows = async (items) => {
    const pics = await thumbs('users/outfits', 'userOutfitIds', items.map((o) => o.id));
    return items.map((o) => ({ text: `**${esc(o.name)}**\n-# outfit \`${o.id}\``, image: pics.get(o.id) }));
};
const badgeRows = async (items) => {
    const pics = await thumbs('badges/icons', 'badgeIds', items.map((b) => b.id));
    return items.map((b) => ({
        text: `[${esc(b.name)}](https://www.roblox.com/badges/${b.id})${b.awarder?.id ? `\n-# from [this game](https://www.roblox.com/games/${b.awarder.id})` : ''}${b.statistics?.winRatePercentage != null ? ` • ${(b.statistics.winRatePercentage * 100).toFixed(1)}% have it` : ''}`,
        image: pics.get(b.id),
    }));
};

/** Everything a paged list needs: where the data comes from and how a row is drawn. */
const LISTS = {
    outfits: {
        label: 'Outfits', empty: 'No saved outfits (or they are hidden).', rows: outfitRows,
        load: async (id) => {
            const list = await roblox(`https://avatar.roblox.com/v1/users/${id}/outfits?page=1&itemsPerPage=50&isEditable=true`, 300);
            const items = list.data ?? [];
            return { items, total: list.total ?? items.length };
        },
    },
    gamebadges: {
        label: 'Recent game badges', empty: 'No game badges (or the inventory is private).', rows: badgeRows,
        load: async (id) => {
            const list = await roblox(`https://badges.roblox.com/v1/users/${id}/badges?limit=50&sortOrder=Desc`, 300);
            const items = list.data ?? [];
            return { items, total: null };
        },
    },
    followers: {
        label: 'Followers', empty: 'No followers yet.', rows: userRows,
        load: async (id) => {
            const [list, count] = await Promise.all([
                roblox(`https://friends.roblox.com/v1/users/${id}/followers?limit=100&sortOrder=Desc`, 120),
                optional(roblox(`https://friends.roblox.com/v1/users/${id}/followers/count`, 300)),
            ]);
            const items = list.data ?? [];
            return { items, total: count?.count ?? items.length };
        },
    },
    following: {
        label: 'Following', empty: 'Not following anyone.', rows: userRows,
        load: async (id) => {
            const [list, count] = await Promise.all([
                roblox(`https://friends.roblox.com/v1/users/${id}/followings?limit=100&sortOrder=Desc`, 120),
                optional(roblox(`https://friends.roblox.com/v1/users/${id}/followings/count`, 300)),
            ]);
            const items = list.data ?? [];
            return { items, total: count?.count ?? items.length };
        },
    },
    friends: {
        label: 'Friends', empty: 'No friends listed.', rows: userRows,
        load: async (id) => {
            const list = await roblox(`https://friends.roblox.com/v1/users/${id}/friends`, 300);
            const items = list.data ?? [];
            return { items, total: items.length };
        },
    },
    groups: {
        label: 'Groups', empty: 'Not in any groups.', rows: groupRows,
        load: async (id) => {
            const list = await roblox(`https://groups.roblox.com/v1/users/${id}/groups/roles`, 300);
            const items = (list.data ?? []).sort((a, b) => b.role.rank - a.role.rank);
            return { items, total: items.length };
        },
    },
    games: {
        label: 'Games', empty: 'No public games.', rows: gameRows,
        load: async (id) => {
            const list = await roblox(`https://games.roblox.com/v2/users/${id}/games?accessFilter=2&limit=50&sortOrder=Desc`, 300);
            const items = list.data ?? [];
            return { items, total: items.length };
        },
    },
    wearing: {
        label: 'Currently Wearing', empty: 'Not wearing anything.', rows: wearingRows,
        load: async (id) => {
            const list = await roblox(`https://avatar.roblox.com/v1/users/${id}/currently-wearing`, 120);
            const items = list.assetIds ?? [];
            return { items, total: items.length };
        },
    },
};

async function renderList(session, token, view, page = 0) {
    const spec = LISTS[view];
    const [user, data] = await Promise.all([profile(session.id), cached(session, view, () => spec.load(session.id))]);
    const title = listTitle(spec.label, data.total, user, session.id);
    if (!data.items.length) {
        return frame(token, view, (c) => {
            c.addTextDisplayComponents(text(title));
            c.addSeparatorComponents(rule());
            c.addTextDisplayComponents(text(spec.empty));
        });
    }
    const pages = Math.max(1, Math.ceil(data.items.length / PAGE_SIZE));
    const at = Math.min(Math.max(page, 0), pages - 1);
    const rows = await spec.rows(data.items.slice(at * PAGE_SIZE, (at + 1) * PAGE_SIZE));
    return frame(token, view, (c) => {
        c.addTextDisplayComponents(text(title));
        c.addSeparatorComponents(rule());
        rows.forEach((row, i) => {
            if (i > 0)
                c.addSeparatorComponents(rule());
            addRow(c, row.text, row.image);
        });
    }, { page: at, pages });
}

/* --------------------------------------------------------- single cards */
async function renderNames(session, token) {
    const user = await profile(session.id);
    // Up to 500 names, 100 a page, following Roblox's cursor.
    const names = await cached(session, 'names', async () => {
        const out = [];
        let cursor = '';
        for (let i = 0; i < 5; i++) {
            const body = await optional(roblox(`https://users.roblox.com/v1/users/${session.id}/username-history?limit=100&sortOrder=Desc${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, 300), { data: [] });
            out.push(...(body.data ?? []));
            cursor = body.nextPageCursor;
            if (!cursor)
                break;
        }
        return out;
    });
    return frame(token, 'names', (c) => {
        c.addTextDisplayComponents(text(listTitle('Previous Usernames', names.length, user, session.id)));
        c.addSeparatorComponents(rule());
        c.addTextDisplayComponents(text(names.length ? clip(names.map((n) => `\`${n.name}\``).join(', '), 3500) : 'This account has never changed its username.'));
    });
}

async function renderRolimons(session, token) {
    const user = await profile(session.id);
    const rol = await rolimons(session.id);
    const link = `https://www.rolimons.com/player/${session.id}`;
    return frame(token, 'rolimons', (c) => {
        c.addTextDisplayComponents(text(`**Rolimons** — [@${esc(user.name)}](${link})`));
        c.addSeparatorComponents(rule());
        if (!rol) {
            c.addTextDisplayComponents(text(`Rolimons has no data for this account. It may be untracked, or its inventory may be private.\n[Open on Rolimons](${link})`));
            return;
        }
        c.addTextDisplayComponents(text([
            `RAP: **${num(rol.rap)}**`,
            typeof rol.value === 'number' ? `Value: **${num(rol.value)}**` : null,
            rol.rank ? `Rank: **#${num(rol.rank)}**` : null,
            rol.trade_ad_count != null ? `Trade ads: **${num(rol.trade_ad_count)}**` : null,
            `\n[Open on Rolimons](${link})`,
        ].filter(Boolean).join('\n')));
    });
}

/* ------------------------------------------------------- currently wearing */
const TYPE_WORDS = { TShirt: 'T-Shirt', DynamicHead: 'Head', EmoteAnimation: 'Emote' };
const typeWord = (name) => TYPE_WORDS[name] ?? String(name || 'Item').replace(/([a-z])([A-Z])/g, '$1 $2');

/** What an item costs or whether it can be had, the way the catalog says it. */
function saleWord(d) {
    if (!d)
        return null;
    if (d.IsLimitedUnique)
        return 'Limited U';
    if (d.IsLimited)
        return 'Limited';
    if (d.IsForSale)
        return d.PriceInRobux ? `R$ ${num(d.PriceInRobux)}` : 'Free';
    return 'Off sale';
}

/**
 * Currently Wearing, one item at a time (hesis, 2026-11-24, with a screenshot of another bot's: "update lookups,
 * I like these"): the avatar large, how many items and how many of them are limited, then the item (its name,
 * type, maker with their verified mark, price or "Off sale", the day it was made and its picture), ◀ Wearing N of
 * M ▶, and a Profile link.
 */
async function renderWearing(session, token, page = 0) {
    const id = session.id;
    const [user, worn, avatar, renders, inventory] = await Promise.all([
        profile(id),
        cached(session, 'wearing', () => LISTS.wearing.load(id)),
        optional(cached(session, 'avatarjson', () => roblox(`https://avatar.roblox.com/v1/users/${id}/avatar`, 120)), { assets: [] }),
        thumbs('users/avatar', 'userIds', [id], '720x720'),
        optional(roblox(`https://inventory.roblox.com/v1/users/${id}/can-view-inventory`, 300)),
    ]);
    const items = worn.items;
    const types = new Map((avatar.assets ?? []).map((a) => [Number(a.id), a.assetType?.name]));
    const details = await cached(session, 'wearingdetails', () => Promise.all(items.map((a) => optional(roblox(`https://economy.roblox.com/v2/assets/${a}/details`, 600)))));
    const limited = details.filter((d) => d?.IsLimited || d?.IsLimitedUnique).length;
    const at = Math.min(Math.max(Number(page) || 0, 0), Math.max(items.length - 1, 0));
    const container = new ContainerBuilder();
    const head = [
        nameLine(user, id, session.premium),
        [`Wearing **${items.length}** item${items.length === 1 ? '' : 's'}`, limited ? `**${limited}** limited` : null, inventory?.canView === false ? 'Inventory **hidden**' : null].filter(Boolean).join(' · '),
    ].join('\n');
    container.addTextDisplayComponents(text(head));
    const full = renders.get(id);
    if (full)
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(full).setDescription(`${user.name}'s avatar`)));
    container.addSeparatorComponents(rule());
    if (!items.length) {
        container.addTextDisplayComponents(text('Not wearing anything.'));
    }
    else {
        const aid = Number(items[at]);
        const d = details[at];
        const pic = (await thumbs('assets', 'assetIds', [aid], '150x150')).get(aid);
        const maker = d?.Creator?.Name ? `by ${esc(d.Creator.Name)}${d.Creator.HasVerifiedBadge ? ` ${verifiedMark()}` : ''}` : null;
        const sale = saleWord(d);
        addRow(container, [
            `### [${esc(d?.Name ?? `Item ${aid}`)}](https://www.roblox.com/catalog/${aid})`,
            [typeWord(types.get(aid) ?? null), maker].filter(Boolean).join(' · '),
            sale ? `**${sale}**` : null,
            d?.Created ? `Made ${ts(new Date(d.Created), 'D')}` : null,
        ].filter(Boolean).join('\n'), pic);
        const go = (to, glyph, off) => new ButtonBuilder().setCustomId(cid.build(RBX_NS, 'pg', 'wearing', token, Math.max(to, 0))).setStyle(ButtonStyle.Secondary).setEmoji(emoji(glyph)).setDisabled(off);
        container.addActionRowComponents(new ActionRowBuilder().addComponents(
            go(at - 1, 'back', at <= 0),
            new ButtonBuilder().setCustomId(cid.build(RBX_NS, 'noop', token)).setLabel(`Wearing ${at + 1} of ${items.length}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
            go(at + 1, 'next', at >= items.length - 1),
        ));
    }
    const profileButton = new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(profileUrl(id)).setLabel('Profile');
    const mark = robloxMark();
    if (/^<a?:\w+:\d+>$/.test(mark))
        profileButton.setEmoji(mark);
    container.addActionRowComponents(new ActionRowBuilder().addComponents(profileButton,
        new ButtonBuilder().setCustomId(cid.build(RBX_NS, 'del', token)).setStyle(ButtonStyle.Danger).setEmoji(emoji('trash'))));
    container.addActionRowComponents(menuRow(token, 'wearing'));
    return { components: [container], flags: MessageFlags.IsComponentsV2, keepIcons: true, allowedMentions: { parse: [] } };
}

/* --------------------------------------------------------- avatar details */
const BODY_PARTS = new Set(['Head', 'DynamicHead', 'Torso', 'LeftArm', 'RightArm', 'LeftLeg', 'RightLeg']);
const CLASSIC = new Set(['Shirt', 'Pants', 'TShirt']);
const SCALE_KEYS = ['height', 'width', 'head', 'depth', 'proportion', 'bodyType'];
const BODY_COLOURS = [['Head', 'head'], ['Torso', 'torso'], ['Left Arm', 'leftArm'], ['Right Arm', 'rightArm'], ['Left Leg', 'leftLeg'], ['Right Leg', 'rightLeg']];
const typeOf = (a) => a.assetType?.name ?? '';
const itemLinks = (list) => (list.length ? list.map((a) => `[${esc(a.name ?? `Item ${a.id}`)}](https://www.roblox.com/catalog/${a.id})`).join(', ') : 'None');

/** Body parts, scales, body colours, animations and emotes: everything the avatar editor shows. */
async function renderDetails(session, token) {
    const id = session.id;
    const [user, avatar] = await Promise.all([profile(id), cached(session, 'avatarjson', () => roblox(`https://avatar.roblox.com/v1/users/${id}/avatar`, 120))]);
    const assets = avatar.assets ?? [];
    const body = assets.filter((a) => BODY_PARTS.has(typeOf(a)));
    const anims = assets.filter((a) => typeOf(a).endsWith('Animation') && typeOf(a) !== 'MoodAnimation');
    const items = assets.filter((a) => !body.includes(a) && !anims.includes(a));
    const scales = avatar.scales ?? {};
    const scaleLine = SCALE_KEYS.filter((k) => k in scales).map((k) => `\`${k}\` ${Number(scales[k]).toFixed(2).replace(/\.?0+$/, '')}`).join(' · ') || 'None';
    const c3 = avatar.bodyColor3s ?? {};
    const ids = avatar.bodyColors ?? {};
    const colours = BODY_COLOURS.map(([label, key]) => {
        const hex = String(c3[`${key}Color3`] ?? '').replace('#', '').toUpperCase();
        const brick = ids[`${key}ColorId`];
        return `**${label}:** ${hex ? `\`#${hex}\`` : ''}${brick != null ? ` (${brick})` : ''}`.trim();
    });
    const classic = assets.filter((a) => CLASSIC.has(typeOf(a)));
    return frame(token, 'details', (c) => {
        c.addTextDisplayComponents(text(nameLine(user, id, session.premium)));
        c.addSeparatorComponents(rule());
        c.addTextDisplayComponents(text(`**Avatar type:** ${avatar.playerAvatarType ?? 'Unknown'}\n**Body parts:** ${itemLinks(body)}\n**Scales:** ${scaleLine}`));
        c.addSeparatorComponents(rule());
        c.addTextDisplayComponents(text(clip(`**Items (${items.length}):** ${itemLinks(items)}`, 1500)));
        c.addSeparatorComponents(rule());
        c.addTextDisplayComponents(text(`**Body colours**\n${colours.join('\n')}`));
        c.addSeparatorComponents(rule());
        c.addTextDisplayComponents(text(clip(`**Emotes:** ${itemLinks((avatar.emotes ?? []).map((e) => ({ id: e.assetId, name: e.assetName })))}\n**Animations:** ${itemLinks(anims)}`, 1500)));
        if (classic.length) {
            c.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder()
                .setCustomId(cid.build(RBX_NS, 'tpl', token)).setLabel(`Clothing templates (${classic.length})`).setEmoji(emoji('image')).setStyle(ButtonStyle.Secondary)));
        }
    });
}

/**
 * The flat image behind a classic shirt, pants or t-shirt. Since April 2025 Roblox only hands out asset
 * files with authentication, so this needs ROBLOX_API_KEY (an Open Cloud key with the legacy-asset:manage
 * scope). The clothing asset is a small XML file that names the real image asset; that image is the template.
 */
async function assetLocation(assetId) {
    const key = process.env.ROBLOX_API_KEY?.trim();
    if (!key)
        throw new UsageError('Clothing templates aren\'t available right now.', 'The bot owner adds ROBLOX_API_KEY= to .env (create.roblox.com → Open Cloud → API keys, scope legacy-asset:manage).');
    const res = await fetch(`https://apis.roblox.com/asset-delivery-api/v1/assetId/${assetId}`, { headers: { 'x-api-key': key, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!res?.ok)
        throw new UpstreamError(`Roblox would not hand over asset ${assetId}${res ? ` (${res.status})` : ''}.`);
    const body = await res.json().catch(() => null);
    if (!body?.location)
        throw new UpstreamError(`Roblox gave no file for asset ${assetId}.`);
    return body.location;
}
export async function clothingTemplate(assetId) {
    const xml = await fetch(await assetLocation(assetId), { signal: AbortSignal.timeout(10_000) }).then((r) => r.text()).catch(() => '');
    const inner = xml.match(/(?:id=|assetId\/|asset\/\?id=)(\d+)/i)?.[1];
    if (!inner)
        throw new UsageError('That item is not classic clothing (a shirt, pants or t-shirt).');
    const res = await fetch(await assetLocation(inner), { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!res?.ok)
        throw new UpstreamError('Roblox would not hand over the template image.');
    return Buffer.from(await res.arrayBuffer());
}

/* Not in the View menu, but still reachable as `roblox badges` / `roblox presence`. */
async function renderBadges(session, token) {
    const user = await profile(session.id);
    const body = await optional(roblox(`https://accountinformation.roblox.com/v1/users/${session.id}/roblox-badges`, 300), []);
    const badges = Array.isArray(body) ? body : [];
    return frame(token, 'badges', (c) => {
        c.addTextDisplayComponents(text(listTitle('Badges', badges.length, user, session.id)));
        c.addSeparatorComponents(rule());
        c.addTextDisplayComponents(text(badges.length ? badges.map((b) => `**${esc(b.name)}**`).join('\n') : 'No badges.'));
    });
}

async function renderPresence(session, token) {
    const user = await profile(session.id);
    const body = await optional(roblox('https://presence.roblox.com/v1/presence/users', 30, { method: 'POST', body: JSON.stringify({ userIds: [session.id] }) }));
    const p = body?.userPresences?.[0];
    const state = PRESENCE[p?.userPresenceType ?? 0];
    return frame(token, 'presence', (c) => {
        c.addTextDisplayComponents(text(nameLine(user, session.id, session.premium)));
        c.addSeparatorComponents(rule());
        c.addTextDisplayComponents(text([
            `Status: **${state?.[0] ?? 'Unknown'}** ${state?.[1]() ?? ''}`.trim(),
            p?.lastLocation ? `Where: ${esc(p.lastLocation)}` : null,
            p?.lastOnline ? `Last online: ${ts(new Date(p.lastOnline))}` : null,
        ].filter(Boolean).join('\n')));
    });
}

const RENDERERS = {
    profile: renderProfile, avatar: renderAvatar, names: renderNames, rolimons: renderRolimons, details: renderDetails,
    badges: renderBadges, presence: renderPresence,
    ...Object.fromEntries(Object.keys(LISTS).map((view) => [view, (s, t, page) => renderList(s, t, view, page)])),
    // Wearing has its own one-item-at-a-time card; LISTS.wearing only loads the list for it.
    wearing: renderWearing,
};

/* ------------------------------------------------------- name resolution */
/** Lookup input → what to show while scanning. */
const typed = (ctx) => ctx.args.join(' ').trim().replace(/^@/, '');

const exactName = async (input) => {
    const body = await roblox('https://users.roblox.com/v1/usernames/users', 300, { method: 'POST', body: JSON.stringify({ usernames: [input], excludeBannedUsers: false }) });
    return body.data?.[0] ?? null;
};

/**
 * Username/ID → numeric id, or `null` after offering a picker.
 *
 * Exact username match and bare IDs resolve immediately. Only a *miss* triggers
 * a search: Roblox's own search ranks by similarity, and when it returns more
 * than one plausible account the person chooses instead of the bot guessing.
 */
async function resolveIdOrPick(ctx, input, view, show) {
    if (/^\d+$/.test(input))
        return Number(input);
    const found = await exactName(input);
    if (found)
        return found.id;
    const search = await optional(roblox(`https://users.roblox.com/v1/users/search?keyword=${encodeURIComponent(input)}&limit=10`, 60), { data: [] });
    const candidates = (search.data ?? []).slice(0, 5);
    if (!candidates.length)
        throw new NotFoundError(`No Roblox account called \`${input.replace(/`/g, '').slice(0, 40)}\`.`);
    if (candidates.length === 1)
        return candidates[0].id;
    const token = Math.random().toString(36).slice(2, 10);
    pending.set(token, { view, owner: ctx.author.id });
    setTimeout(() => pending.delete(token), 5 * 60_000).unref();
    const menu = new StringSelectMenuBuilder()
        .setCustomId(cid.build(RBX_NS, 'pick', token))
        .setPlaceholder('Choose the right account')
        .addOptions(candidates.map((c) => ({
            label: `@${c.name}`,
            description: c.displayName && c.displayName !== c.name ? `displays as ${c.displayName}` : `ID ${c.id}`,
            value: String(c.id),
        })));
    await show({
        content: `${emoji('warn2_amber')} A few accounts are close to \`${input.replace(/`/g, '').slice(0, 40)}\` — pick the right one:`,
        components: [new ActionRowBuilder().addComponents(menu)],
    });
    return null;
}

/* ----------------------------------------------------------- interaction */
const say = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
const expired = (interaction) => interaction.update({ content: `${emoji('warn2_amber')} This lookup has expired. Run the command again.`, components: [] });

/** Only the person who ran the lookup drives its card. */
async function ownerOnly(interaction, owner) {
    if (!owner || interaction.user.id === owner)
        return true;
    await say(interaction, `${emoji('warn2_amber')} That lookup belongs to <@${owner}>. Run the command yourself to open your own.`);
    return false;
}

export function registerRobloxPicker(client) {
    appClient = client;
    client.registerComponent({
        namespace: RBX_NS,
        async execute(interaction, [action, a, b, c]) {
            // Disabled page counter; nothing to do.
            if (action === 'noop') {
                await interaction.deferUpdate().catch(() => undefined);
                return;
            }
            if (action === 'pick') {
                if (!interaction.isStringSelectMenu())
                    return;
                const entry = pending.get(a);
                if (!entry) {
                    await expired(interaction);
                    return;
                }
                if (!(await ownerOnly(interaction, entry.owner)))
                    return;
                pending.delete(a);
                await interaction.deferUpdate();
                const token = openSession(Number(interaction.values[0]), entry.owner);
                await interaction.editReply(await RENDERERS[entry.view](sessions.get(token), token, 0));
                return;
            }
            // view: [token] · pg: [view, token, page] · del: [token]
            const token = action === 'pg' ? b : a;
            const session = sessions.get(token);
            if (!session) {
                if (interaction.isButton() && action === 'del') {
                    await interaction.deferUpdate().catch(() => undefined);
                    await interaction.message.delete().catch(() => undefined);
                    return;
                }
                await expired(interaction);
                return;
            }
            if (!(await ownerOnly(interaction, session.owner)))
                return;
            if (action === 'del') {
                await interaction.deferUpdate().catch(() => undefined);
                await interaction.message.delete().catch(() => undefined);
                return;
            }
            if (action === 'tpl') {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                try {
                    const avatar = await cached(session, 'avatarjson', () => roblox(`https://avatar.roblox.com/v1/users/${session.id}/avatar`, 120));
                    const worn = (avatar.assets ?? []).filter((x) => CLASSIC.has(typeOf(x))).slice(0, 3);
                    const files = [];
                    for (const item of worn) {
                        const png = await clothingTemplate(item.id).catch((err) => {
                            if (err instanceof UsageError && /Open Cloud/.test(err.message))
                                throw err;
                            return null;
                        });
                        if (png)
                            files.push({ attachment: png, name: `template_${item.id}.png` });
                    }
                    if (!files.length)
                        throw new UpstreamError('Roblox would not hand over any of these templates right now.');
                    await interaction.editReply({ content: `${emoji('image')} Clothing templates: ${worn.map((x) => `[${esc(x.name)}](https://www.roblox.com/catalog/${x.id})`).join(' · ')}`, files });
                }
                catch (err) {
                    await interaction.editReply({ content: `${emoji('warn2_amber')} ${err.message}${err.hint ? `\n-# ${err.hint}` : ''}` });
                }
                return;
            }
            // Loading a list can take a moment; acknowledge first, then edit.
            await interaction.deferUpdate();
            if (action === 'view' && interaction.isStringSelectMenu()) {
                const view = interaction.values[0];
                if (!RENDERERS[view])
                    return;
                await interaction.editReply(await RENDERERS[view](session, token, 0));
                return;
            }
            if (action === 'pg' && interaction.isButton() && RENDERERS[a]) {
                await interaction.editReply(await RENDERERS[a](session, token, Number(c) || 0));
            }
        },
    });
}

/* -------------------------------------------------------------- commands */
/** `••• @you: scanning `name`'s profile..` */
const scanningCard = (ctx, shown) => ({
    ...card({ sections: [`> ${emoji('loading')} <@${ctx.author.id}>: scanning \`${shown.replace(/`/g, '').slice(0, 40)}\`'s profile..`] }),
    keepIcons: true,
});

const failureCard = (err) => ({
    ...card({ sections: [`${emoji('warn2_amber')} ${err.message}${err.hint ? `\n-# ${err.hint}` : ''}`] }),
    keepIcons: true,
});

/** Shared by every view command: scanning line → resolve → the card, in the same message. */
async function run(ctx, view) {
    const input = typed(ctx);
    if (!input)
        throw new UsageError('Give a Roblox username or ID.');
    const placeholder = await ctx.send(scanningCard(ctx, input));
    const show = (payload) => (placeholder ? placeholder.edit(payload).catch(() => ctx.send(payload)) : ctx.send(payload));
    try {
        const id = await resolveIdOrPick(ctx, input, view, show);
        if (id === null)
            return; // a picker took the scanning line's place
        const token = openSession(id, ctx.author.id);
        await show(await RENDERERS[view](sessions.get(token), token, 0));
    }
    catch (err) {
        // Never leave "scanning.." hanging: say what went wrong in its place.
        if (err instanceof BountyError) {
            await show(failureCard(err));
            return;
        }
        await show(failureCard({ message: 'Something went wrong looking that up. Try again in a minute.' }));
        throw err;
    }
}

/** "30k", "1.5m", "1,000" → a whole number of Robux. */
function robuxAmount(raw) {
    const m = String(raw ?? '').toLowerCase().replace(/,/g, '').match(/^(\d+(?:\.\d+)?)([km]?)$/);
    if (!m)
        throw new UsageError('Give an amount of Robux, like 1000 or 30k.');
    const n = Math.round(Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1));
    if (!n || n > 1e12)
        throw new UsageError('That amount is out of range.');
    return n;
}

const viewCommand = (name, target, description, aliases = []) => ({
    name, aliases, module: 'Lookups', dmSafe: true, description,
    usage: `roblox ${name} <username>`,
    execute: (ctx) => run(ctx, target),
});

export const robloxLookup = defineCommand({
    name: 'roblox',
    aliases: ['rblx', 'rbx'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Look up public Roblox profiles',
    usage: 'roblox <username>',
    cooldown: { uses: 4, windowMs: 12_000 },
    // On slash the profile lives at `/lookups roblox user`; typed, `,roblox <name>` still works.
    slashRun: false,
    execute: (ctx) => run(ctx, 'profile'),
    subcommands: {
        user: viewCommand('user', 'profile', 'A Roblox profile, with every view a dropdown away', ['profile', 'lookup']),
        avatar: viewCommand('avatar', 'avatar', 'Full, headshot and bust renders', ['pfp']),
        groups: viewCommand('groups', 'groups', 'Groups an account belongs to'),
        games: viewCommand('games', 'games', 'Public games an account has made'),
        wearing: viewCommand('wearing', 'wearing', 'What an account is wearing right now', ['outfit', 'currentlywearing']),
        names: viewCommand('names', 'names', 'Previous usernames on an account', ['namehistory', 'pastnames']),
        friends: viewCommand('friends', 'friends', 'An account\'s friends', ['friendlist']),
        followers: viewCommand('followers', 'followers', 'Who follows an account'),
        following: viewCommand('following', 'following', 'Who an account follows', ['followings']),
        rolimons: viewCommand('rolimons', 'rolimons', 'RAP and value from Rolimons', ['rolimon', 'rap', 'value']),
        outfits: viewCommand('outfits', 'outfits', 'Saved outfits on an account'),
        recentbadges: viewCommand('recentbadges', 'gamebadges', 'The game badges an account earned most recently', ['gamebadges']),
        details: viewCommand('details', 'details', 'Body parts, scales, body colours, emotes and animations', ['avatardetails', 'bodycolors', 'scales']),
        template: {
            name: 'template', aliases: ['clothing', 'shirt'], module: 'Lookups', dmSafe: true,
            description: 'The template image of a classic shirt, pants or t-shirt',
            usage: 'roblox template <item id or catalog link>',
            examples: ['roblox template 607785314', 'roblox template https://www.roblox.com/catalog/607785314'],
            cooldown: { uses: 3, windowMs: 15_000 },
            execute: async (ctx) => {
                const id = ctx.args.join(' ').match(/(?:catalog\/|^)(\d{3,})/)?.[1];
                if (!id)
                    throw new UsageError('Give the item ID or its catalog link.');
                const png = await clothingTemplate(id);
                return ctx.send({ content: `${emoji('image')} Template for [item ${id}](https://www.roblox.com/catalog/${id})`, files: [{ attachment: png, name: `template_${id}.png` }] });
            },
        },
        devex: {
            name: 'devex', aliases: ['cashout'], module: 'Lookups', dmSafe: true,
            description: 'What Robux are worth through the Developer Exchange',
            usage: 'roblox devex <robux>',
            examples: ['roblox devex 30000', 'roblox devex 100k'],
            execute: async (ctx) => {
                const robux = robuxAmount(ctx.args[0]);
                const rate = Number(process.env.DEVEX_RATE ?? 0.0038);
                const rate18 = Number(process.env.DEVEX_RATE_18 ?? 0.0054);
                const usd = (v) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                const min = 30_000;
                // Plain lines with icons, like heist's (hesis, 2026-12-01): the two numbers people came for.
                return ctx.say([
                    `**Amount**: \`${num(robux)}\` ${emoji('robux')}`,
                    `**DevEx value**: \`${usd(robux * rate)}\` 💵`,
                    `-# ${usd(robux * rate18)} if it all came from US 18+ players.${robux < min ? ` DevEx needs at least ${num(min)} earned Robux.` : ''}`,
                ].join('\n'));
            },
        },
        tax: {
            name: 'tax', aliases: ['calctax', 'fee'], module: 'Lookups', dmSafe: true,
            description: 'Roblox\'s 30% marketplace cut: what you get, and what to charge',
            usage: 'roblox tax <robux>',
            examples: ['roblox tax 1000'],
            execute: async (ctx) => {
                const robux = robuxAmount(ctx.args[0]);
                return ctx.say([
                    `**After tax**: \`${num(Math.floor(robux * 0.7))}\` ${emoji('robux')}`,
                    `**Charge to get ${num(robux)}**: \`${num(Math.ceil(robux / 0.7))}\` ${emoji('robux')}`,
                    '-# Roblox keeps 30% of gamepass, item and group sales.',
                ].join('\n'));
            },
        },
        badges: viewCommand('badges', 'badges', 'Badges an account has earned'),
        presence: viewCommand('presence', 'presence', 'Whether an account is online', ['status', 'online']),
        group: {
            name: 'group', module: 'Lookups', dmSafe: true,
            description: 'Look up a group by ID',
            usage: 'roblox group <group_id>',
            execute: async (ctx) => {
                const id = ctx.args[0];
                if (!id || !/^\d+$/.test(id))
                    throw new UsageError('Give the numeric group ID.');
                const group = await roblox(`https://groups.roblox.com/v1/groups/${id}`, 300);
                return ctx.send(card({
                    sections: [
                        statBlock(`## [${group.name}](https://roblox.com/groups/${group.id})`, group.description?.slice(0, 500) || null),
                        statBlock(stat(emoji('members_blue'), 'Members', group.memberCount.toLocaleString('en-GB')), statPlain(emoji('id_pink'), 'Owner', group.owner ? `[${group.owner.username}](https://roblox.com/users/${group.owner.userId}/profile)` : 'No owner'), statPlain(emoji('check2_green'), 'Entry', group.publicEntryAllowed ? 'Open' : 'Approval needed')),
                    ],
                }));
            },
        },
    },
});
