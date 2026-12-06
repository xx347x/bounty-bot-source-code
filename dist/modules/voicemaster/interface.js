/**
 * The VoiceMaster control panel, the live voice leaderboard, and the config panel that customises both.
 *
 * The panel can be shown four ways (chosen in `,voicemaster config` / `,voicemod config`):
 *   buttons   icon-only buttons with a legend above (the default)
 *   labels    buttons with their names on them
 *   select    one dropdown menu
 *   reactions plain message, members react to use a control
 *
 * Buttons are stateless: the custom id carries an action name and nothing else. Ownership is read from
 * the database at click time, so a panel posted months ago still works after any number of transfers.
 * The layout lives in vm_configs.interface (jsonb) and is merged over DEFAULT_LAYOUT.
 */
import { fileURLToPath } from 'node:url';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle, ThumbnailBuilder, UserSelectMenuBuilder, } from 'discord.js';
import { and, eq, gte, isNotNull, sql } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { buildEmbed } from '../../core/branding.js';
import { emoji } from '../../core/emoji.js';
import { plain } from '../../core/sheet.js';
import { UsageError } from '../../core/errors.js';
import { logger } from '../../core/logger.js';
import { forget, key } from '../../core/cache.js';
import { db, getGuildConfig, schema } from '../../db/index.js';
import { badgesOf } from '../../core/badges.js';
import { decorationUrlOf, nameLookOf, nameplateUrlOf, PLATE_TINT, serverTagOf } from '../../core/usercard.js';
import { fetchAvatar } from '../../core/render.js';
import { drawableBadges, renderVoiceBoard } from './boardimage.js';
const NS = 'vm';
const CFG = 'vmcfg';

/* ------------------------------------------------------------ actions */
/**
 * Every control. `input` ones open a form or a member picker, so they cannot be used from a reaction.
 * Icons are read at call time: they are uploaded on ready, after this module loads.
 */
const ACTIONS = {
    lock: { label: 'Lock', what: 'the voice channel', icon: 'vm_lock' },
    unlock: { label: 'Unlock', what: 'the voice channel', icon: 'vm_unlock' },
    ghost: { label: 'Ghost', what: 'the voice channel', icon: 'vm_ghost' },
    reveal: { label: 'Reveal', what: 'the voice channel', icon: 'vm_reveal' },
    claim: { label: 'Claim', what: 'the voice channel', icon: 'vm_claim' },
    info: { label: 'View channel information', what: '', icon: 'vm_info' },
    increase: { label: 'Increase', what: 'the user limit', icon: 'vm_increase' },
    decrease: { label: 'Decrease', what: 'the user limit', icon: 'vm_decrease' },
    rename: { label: 'Rename', what: '', icon: 'vm_rename', input: true },
    delete: { label: 'Delete', what: '', icon: 'vm_delete' },
    limit: { label: 'Limit', what: 'set an exact user limit', icon: 'vm_limit', input: true },
    permit: { label: 'Permit', what: 'one person in', icon: 'vm_permit', input: true },
    reject: { label: 'Reject', what: 'someone and block them', icon: 'vm_reject', input: true },
    transfer: { label: 'Transfer', what: 'the channel to someone in it', icon: 'vm_transfer', input: true },
};
/** The legend reads in greed's order, which differs from the button order. */
const LEGEND_ORDER = ['lock', 'unlock', 'ghost', 'reveal', 'rename', 'claim', 'increase', 'decrease', 'limit', 'permit', 'reject', 'transfer', 'delete', 'info'];
const ORDER = Object.keys(ACTIONS);
const STYLES = {
    buttons: { label: 'Buttons (icons)', description: 'Icon buttons with a legend above, like greed' },
    labels: { label: 'Buttons (with names)', description: 'Each button shows its name' },
    select: { label: 'Dropdown menu', description: 'One menu with every control' },
    reactions: { label: 'Reactions', description: 'Members react to the message (no forms or pickers)' },
};
/**
 * The look every server starts with (hesis, 2026-11-22, from a screenshot of another bot's panel): the
 * title, a line pointing at the Join to Create channel, then "Button Usage" with a picture beside it, then
 * the icon buttons. Since 2026-11-26 it is in bounty's own colours (hesis: "make voicemaster's default match
 * bounty's theme", and "make the voicemaster image png not full img"): the rose down the side that Premium's
 * cards use, the icons (assets/icons/vm_*.png) recoloured to the same rose, and bounty's cat cut out on a
 * see-through background beside the legend instead of a full square picture. Discord draws every button grey,
 * so the colour is in the icons.
 */
const DEFAULT_LAYOUT = {
    style: 'buttons',
    title: 'VoiceMaster Interface',
    description: 'Join {channel} to create your own voice channel, then manage it with the buttons below.',
    usageTitle: 'Button Usage',
    color: 'c182a2',
    thumbnail: 'bot',
    legend: true,
    actions: ['lock', 'unlock', 'ghost', 'reveal', 'claim', 'info', 'increase', 'decrease', 'rename', 'delete'],
    leaderboard: null,
};
const iconOf = (action) => emoji(ACTIONS[action].icon);
/** Select-menu options want an emoji object, not the `<:name:id>` string buttons take. */
function emojiObject(value) {
    const custom = String(value).match(/^<(a?):(\w+):(\d+)>$/);
    return custom ? { id: custom[3], name: custom[2], animated: custom[1] === 'a' } : { name: String(value) };
}
/** The default description before 2026-11-22: a panel still carrying it gets the new one. */
const OLD_DESCRIPTION = 'Manage your voice channel by using the buttons below.';
/**
 * The form under "Panel text & look" saves every field, so a server that only changed the title also stored the
 * colour and picture that were the defaults then. Layouts saved before the 2026-11-26 defaults (no `v: 2`) that
 * still hold those old defaults get the new ones; anything chosen since is kept as chosen.
 */
const OLD_DEFAULTS = { color: 'bdc8df', thumbnail: 'server' };
export function layoutOf(config) {
    const saved = config?.interfaceLayout ?? {};
    const layout = { ...DEFAULT_LAYOUT, ...saved };
    if (layout.description === OLD_DESCRIPTION)
        layout.description = DEFAULT_LAYOUT.description;
    if (saved.v !== 2) {
        for (const [k, old] of Object.entries(OLD_DEFAULTS))
            if (String(layout[k] ?? '').toLowerCase().replace('#', '') === old)
                layout[k] = DEFAULT_LAYOUT[k];
    }
    layout.actions = (Array.isArray(layout.actions) ? layout.actions : DEFAULT_LAYOUT.actions).filter((a) => ACTIONS[a]);
    if (!layout.actions.length)
        layout.actions = [...DEFAULT_LAYOUT.actions];
    if (!STYLES[layout.style])
        layout.style = 'buttons';
    return layout;
}
/** The controls the panel actually shows (reactions cannot open forms or pickers). */
const shownActions = (layout) => layout.actions.filter((a) => layout.style !== 'reactions' || !ACTIONS[a].input);
async function saveLayout(guildId, patch) {
    const [row] = await db.select().from(schema.vmConfigs).where(eq(schema.vmConfigs.guildId, guildId)).limit(1);
    if (!row)
        throw new UsageError('VoiceMaster is not set up here.', 'Run `voicemaster setup` first.');
    const next = { ...(row.interfaceLayout ?? {}), ...patch };
    await db.update(schema.vmConfigs).set({ interfaceLayout: next }).where(eq(schema.vmConfigs.guildId, guildId));
    await forget(key.vmConfig(guildId));
    return layoutOf({ interfaceLayout: next });
}

/* ------------------------------------------------------------ the panel */
/** bounty's cat in a Santa hat with a camera (commissioned art, 2026-12-02), cut out on a see-through square, sent with the panel and shown as its thumbnail ('bot'). */
const CAT_FILE = fileURLToPath(new URL('../../../assets/brand/cat-santa.png', import.meta.url));
const CAT_NAME = 'bounty-cat-santa.png';
function thumbnailUrl(layout, guild) {
    const t = String(layout.thumbnail ?? 'bot');
    if (t === 'none')
        return null;
    if (t === 'server')
        return guild?.iconURL?.({ size: 256 }) ?? null;
    if (/^https?:\/\//.test(t))
        return t;
    // 'bot': the cat as a PNG, attached to the message itself (no outside address that could go stale).
    return `attachment://${CAT_NAME}`;
}
/** `{channel}` in the description is the Join to Create channel. */
const withChannel = (text, config) => String(text ?? '').replace(/\{channel\}/g, config?.generatorChannelId ? `<#${config.generatorChannelId}>` : 'the Join to Create channel');
const parseColour = (c) => {
    const n = Number.parseInt(String(c ?? '').replace('#', ''), 16);
    return Number.isFinite(n) ? n : null;
};
/** The panel message for a server (works with a guild object or just its id). */
export async function buildInterface(guildOrId, client = null) {
    const guild = typeof guildOrId === 'string' ? client?.guilds.cache.get(guildOrId) ?? null : guildOrId;
    const guildId = typeof guildOrId === 'string' ? guildOrId : guildOrId.id;
    const config = await (client ?? guild?.client)?.voicemaster?.getConfig(guildId).catch(() => null);
    const layout = layoutOf(config);
    const actions = shownActions(layout);
    const container = new ContainerBuilder();
    const colour = parseColour(layout.color) ?? parseColour((await getGuildConfig(guildId)).embedColor);
    if (colour !== null)
        container.setAccentColor(colour);
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent([`## ${layout.title}`, withChannel(layout.description, config)].filter(Boolean).join('\n')));

    const legend = LEGEND_ORDER.filter((a) => actions.includes(a)).map((a) => {
        const verb = layout.style === 'reactions' ? `React ${iconOf(a)} to` : `${iconOf(a)} —`;
        return `${verb} \`${ACTIONS[a].label}\`${ACTIONS[a].what ? ` ${ACTIONS[a].what}` : ''}`;
    });
    const thumb = thumbnailUrl(layout, guild);
    if (layout.legend || thumb) {
        container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
        const text = layout.legend ? `### ${layout.usageTitle}\n${legend.map((l) => `> ${l}`).join('\n')}` : `### ${layout.usageTitle}`;
        if (thumb)
            container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(text)).setThumbnailAccessory(new ThumbnailBuilder().setURL(thumb)));
        else
            container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
    }
    if (layout.style !== 'reactions')
        container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    if (layout.style === 'buttons' || layout.style === 'labels') {
        const perRow = layout.style === 'labels' ? 3 : 5;
        for (let i = 0; i < actions.length; i += perRow) {
            container.addActionRowComponents(new ActionRowBuilder().addComponents(actions.slice(i, i + perRow).map((a) => {
                const b = new ButtonBuilder().setCustomId(cid.build(NS, a)).setStyle(a === 'delete' && layout.style === 'labels' ? ButtonStyle.Danger : ButtonStyle.Secondary).setEmoji(iconOf(a));
                if (layout.style === 'labels')
                    b.setLabel(ACTIONS[a].label.replace('View channel information', 'Info'));
                return b;
            })));
        }
    }
    else if (layout.style === 'select') {
        container.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(cid.build(NS, 'menu'))
            .setPlaceholder('Pick a control for your channel')
            .addOptions(actions.map((a) => ({ label: ACTIONS[a].label, value: a, description: ACTIONS[a].what ? `${ACTIONS[a].label} ${ACTIONS[a].what}`.slice(0, 100) : undefined, emoji: emojiObject(iconOf(a)) })).map((o) => (o.description ? o : { label: o.label, value: o.value, emoji: o.emoji })))));
    }
    else {
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent('-# React below. Your reaction is removed again once the control has run.'));
    }
    // `attachments: []` drops the file an earlier version of the panel carried, so an edit never stacks copies.
    const files = thumb?.startsWith('attachment://') ? [new AttachmentBuilder(CAT_FILE, { name: CAT_NAME })] : [];
    return { components: [container], files, attachments: [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
/** A reaction's emoji in the form message.react() takes and the icons are written in. */
const reactionKey = (r) => (r.emoji?.id ? `${r.emoji.animated ? 'a' : ''}:${r.emoji.name}:${r.emoji.id}` : r.emoji?.name);
const iconKey = (text) => {
    const m = /^<(a?):(\w+):(\d+)>$/.exec(text);
    return m ? `${m[1]}:${m[2]}:${m[3]}` : text;
};
/**
 * Puts the reaction controls on a panel, touching only bounty's own reactions. It used to clear every
 * reaction and add them again on each redraw, which every server's log reported as "All reactions
 * cleared" each time bounty restarted (hesis, 2026-11-22: a server saw it over and over).
 */
async function syncReactions(message, layout) {
    const me = message.client?.user?.id;
    const want = layout.style === 'reactions' ? shownActions(layout).map((a) => iconOf(a)) : [];
    const wantKeys = new Set(want.map(iconKey));
    // bounty's own reactions that aren't controls any more go (one by one: members' reactions stay).
    for (const reaction of message.reactions?.cache?.values?.() ?? []) {
        if (reaction.me && !wantKeys.has(reactionKey(reaction)))
            await reaction.users.remove(me).catch(() => undefined);
    }
    // Controls bounty hasn't reacted with yet are added; ones already there are left alone.
    for (const text of want) {
        const have = [...(message.reactions?.cache?.values?.() ?? [])].some((r) => r.me && reactionKey(r) === iconKey(text));
        if (!have)
            await message.react(text).catch(() => undefined);
    }
}
/** Sends a fresh panel into a channel, with reactions if that is the style. */
export async function postInterface(channel, client) {
    const config = await client.voicemaster.getConfig(channel.guild.id).catch(() => null);
    const message = await channel.send(await buildInterface(channel.guild, client));
    await syncReactions(message, layoutOf(config));
    return message;
}
/** Redraws the posted panel in place after a config change. False when there is no panel to edit. */
async function refreshInterface(guild, client) {
    const config = await client.voicemaster.getConfig(guild.id);
    if (!config?.interfaceChannelId || !config.interfaceMessageId)
        return false;
    const channel = guild.channels.cache.get(config.interfaceChannelId);
    const message = await channel?.messages?.fetch(config.interfaceMessageId).catch(() => null);
    if (!message)
        return false;
    const ok = await message.edit(await buildInterface(guild, client)).then(() => true).catch(() => false);
    if (ok)
        await syncReactions(message, layoutOf(config));
    return ok;
}

/**
 * Redraws every posted panel once after its look changes, so servers get the new default and the new
 * icons without posting the panel again. LOOK is bumped with the look; each server is redrawn once, and
 * that is remembered with the panel's settings (vm_configs.interface.look), so a restart doesn't redraw
 * it again. One at a time.
 */
const LOOK = 'vmr3';
export async function refreshPanelsForNewLook(client) {
    const rows = await db.select({ guildId: schema.vmConfigs.guildId }).from(schema.vmConfigs).where(isNotNull(schema.vmConfigs.interfaceMessageId)).catch(() => []);
    let redrawn = 0;
    for (const { guildId } of rows) {
        const guild = client.guilds.cache.get(guildId);
        if (!guild)
            continue;
        const config = await client.voicemaster?.getConfig(guildId).catch(() => null);
        if (!config || config.interfaceLayout?.look === LOOK)
            continue;
        const ok = await refreshInterface(guild, client).catch(() => false);
        await saveLayout(guildId, { look: LOOK }).catch(() => undefined);
        if (ok)
            redrawn += 1;
        await new Promise((r) => setTimeout(r, 1500));
    }
    if (redrawn)
        logger.info({ redrawn }, 'voicemaster panels redrawn with the new look');
}

/* ---------------------------------------------------------- leaderboard */
const LB = 'vmlb';
/** The windows a leaderboard can cover: what the config menu calls each one, how many days back it reaches, its button label and how the footer reads. */
const PERIODS = { all: 'All time', '90d': 'Last 90 days', '30d': 'Last 30 days', '14d': 'Last 14 days', '7d': 'Last 7 days', today: 'Today' };
const PERIOD_DAYS = { '90d': 89, '30d': 29, '14d': 13, '7d': 6, today: 0 };
const PERIOD_BUTTON = { all: 'All Time', '90d': '90 Days', '30d': '30 Days', '14d': '14 Days', '7d': '7 Days', today: 'Today' };
const PERIOD_TAIL = { all: 'all time', '90d': 'in the last 90 days', '30d': 'in the last 30 days', '14d': 'in the last 14 days', '7d': 'in the last 7 days', today: 'today' };
/** "1 day, 16 hours" · "17 hours, 17 minutes" · "3 minutes" · "1 second": the two biggest units. */
export function voiceTime(seconds) {
    const units = [['day', 86_400], ['hour', 3_600], ['minute', 60], ['second', 1]];
    let left = Math.max(0, Math.round(seconds));
    const parts = [];
    for (const [name, size] of units) {
        const n = Math.floor(left / size);
        if (n && parts.length < 2) {
            parts.push(`${n} ${name}${n === 1 ? '' : 's'}`);
            left -= n * size;
        }
        else if (parts.length)
            break;
    }
    return parts.join(', ') || '0 seconds';
}
/** One unit, the way the leaderboard reads: "21 hours" · "54 minutes" · "8 seconds". Hours are the biggest unit. */
export function voiceShort(seconds) {
    const s = Math.max(0, Math.round(seconds));
    const [n, unit] = s >= 3_600 ? [Math.floor(s / 3_600), 'hour'] : s >= 60 ? [Math.floor(s / 60), 'minute'] : [s, 'second'];
    return `${n.toLocaleString('en-US')} ${unit}${n === 1 ? '' : 's'}`;
}
/** Everyone with voice time in the period, most first, and the total. */
async function leaderboardRows(guild, client, period) {
    const v = schema.activityVoice;
    const conds = [eq(v.guildId, guild.id)];
    const days = PERIOD_DAYS[period];
    if (days !== undefined)
        conds.push(gte(v.day, new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)));
    const rows = await db.select({ userId: v.userId, seconds: sql `coalesce(sum(${v.seconds}), 0)` }).from(v).where(and(...conds)).groupBy(v.userId);
    const totals = new Map(rows.map((r) => [r.userId, Number(r.seconds)]));
    // People in a call right now: count the minutes not yet written to the database.
    const now = Date.now();
    for (const [userId, session] of client.activity?.voice ?? []) {
        if (session.guildId === guild.id)
            totals.set(userId, (totals.get(userId) ?? 0) + Math.max(0, Math.floor((now - session.since) / 1000)));
    }
    const sorted = [...totals.entries()].filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
    return { sorted, total: sorted.reduce((n, [, s]) => n + s, 0) };
}
/** A plain username for a row. Looked up once, then served from the cache; a mention if Discord will not say. */
async function rowName(guild, client, userId) {
    const user = guild.members.cache.get(userId)?.user ?? client.users.cache.get(userId) ?? await client.users.fetch(userId).catch(() => null);
    return user ? plain(user.username) : `<@${userId}>`;
}
const periodOf = (value) => (PERIODS[value] ? value : 'all');

/*
 * The leaderboard picture redraws every two minutes, so the people on it are kept for a while: their profile (badges
 * need the flags and banner only a full fetch gives) for six hours, their picture for an hour.
 */
const PROFILE_FOR = 6 * 3_600_000;
const PICTURE_FOR = 3_600_000;
const profiles = new Map();
const pictures = new Map();
const trim = (map, max) => {
    while (map.size > max)
        map.delete(map.keys().next().value);
};
/**
 * Their profile: the raw API user (nameplate, name style, decoration and server tag, which discord.js leaves out)
 * and the discord.js user made from it (badges need its flags and banner). One request per person per six hours.
 */
async function profileOf(client, userId) {
    const hit = profiles.get(userId);
    if (hit && Date.now() - hit.at < PROFILE_FOR)
        return hit;
    const raw = await client.rest.get(`/users/${userId}`).catch(() => null);
    const user = raw ? (client.users._add?.(raw) ?? client.users.cache.get(userId) ?? null) : client.users.cache.get(userId) ?? null;
    const entry = { raw, user, at: Date.now() };
    profiles.set(userId, entry);
    trim(profiles, 2000);
    return entry;
}
async function pictureOf(url) {
    if (!url)
        return null;
    const hit = pictures.get(url);
    if (hit && Date.now() - hit.at < PICTURE_FOR)
        return hit.buf;
    const buf = await fetchAvatar(url).catch(() => null);
    pictures.set(url, { buf, at: Date.now() });
    trim(pictures, 1000);
    return buf;
}
/** One person on the board, as Discord's member list shows them here: picture, name style, role colour, tag, nameplate. */
async function boardRow(guild, client, userId, seconds, i) {
    const member = guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null);
    const { raw, user: fetched } = await profileOf(client, userId);
    const user = fetched ?? member?.user ?? null;
    const url = (member ?? user)?.displayAvatarURL?.({ size: 128, extension: 'png' }) ?? null;
    const plate = raw?.collectibles?.nameplate ?? null;
    return {
        rank: i + 1,
        // Drawn, not sent as text, so no Markdown escaping.
        name: member?.displayName ?? user?.globalName ?? user?.username ?? 'Unknown',
        time: voiceShort(seconds),
        avatar: await pictureOf(url),
        decorationUrl: decorationUrlOf(raw, 160),
        plateUrl: nameplateUrlOf(raw),
        plateTint: PLATE_TINT[plate?.palette] ?? null,
        style: nameLookOf(raw, member).style,
        tag: serverTagOf(raw ?? user),
        badges: await drawableBadges(user ? badgesOf(user, member).map((b) => b.key) : []),
    };
}
const BOARD_FILE = 'voice-leaderboard.png';
/**
 * The leaderboard card: a title, the list drawn as a picture (rank, picture and name with the time on the left,
 * Discord badges on the right; ./boardimage.js), a line with the total and when it was last redrawn, then two
 * buttons under the card. "My Stats" tells whoever presses it their own
 * place; the period button opens a private copy they can switch to another period.
 *
 * `own` builds that private copy: the same card with a period menu under it instead of the buttons.
 */
export async function buildLeaderboard(guild, client, lb = {}, own = false) {
    const period = periodOf(lb.period);
    const size = Math.min(Math.max(Number(lb.size) || 10, 3), 25);
    const { sorted, total } = await leaderboardRows(guild, client, period);
    const top = sorted.slice(0, size);
    const container = new ContainerBuilder();
    const colour = parseColour(lb.color);
    if (colour !== null)
        container.setAccentColor(colour);
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`${emoji('ring')}  **${lb.title || 'Voice Leaderboard'}**`));
    // The list is a picture: pictures on the left, badges on the right (./boardimage.js). If it can't be drawn,
    // the numbered list it replaced is shown instead.
    const rows = top.length ? await Promise.all(top.map(([userId, s], i) => boardRow(guild, client, userId, s, i))) : [];
    const png = rows.length ? await renderVoiceBoard({ rows }).catch((err) => {
        logger.debug({ err, guild: guild.id }, 'voice leaderboard picture failed; sending the list');
        return null;
    }) : null;
    if (png) {
        // No alt text: Discord stamps an "ALT" badge on a picture that has some, and on phones it sat over the last
        // row's avatar, which made the list read as a photo pasted in (hesis: "make this a png not a full image").
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${BOARD_FILE}`)));
    }
    else {
        const names = await Promise.all(top.map(([userId]) => rowName(guild, client, userId)));
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(top.length
            ? top.map(([, s], i) => `${i + 1}. ${names[i]} · **${voiceShort(s)}**`).join('\n')
            : 'Nobody has spent time in voice yet. Hop in a call and this fills up.'));
    }
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${voiceShort(total)} ${PERIOD_TAIL[period]}\n-# Last refreshed <t:${Math.floor(Date.now() / 1000)}:R>`));
    const under = own
        ? new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(LB, 'pick')).setPlaceholder('Show another period')
            .addOptions(Object.entries(PERIODS).map(([value, label]) => ({ label, value, default: value === period }))))
        : new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid.build(LB, 'me', period)).setLabel('My Stats').setEmoji(emoji('gi_users')).setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId(cid.build(LB, 'period', period)).setLabel(PERIOD_BUTTON[period]).setEmoji(emoji('calendar')).setStyle(ButtonStyle.Secondary));
    // `attachments: []` drops the previous picture when the board is edited, so only the new one is on the message.
    return { components: [container, under], files: png ? [new AttachmentBuilder(png, { name: BOARD_FILE })] : [], attachments: [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
/** The two buttons under a posted leaderboard, and the period menu on a private copy. */
async function handleLeaderboard(interaction, [action, value], client) {
    const guild = interaction.guild;
    if (!guild)
        return;
    const lb = (await client.voicemaster.getConfig(guild.id))?.interfaceLayout?.leaderboard ?? {};
    if (action === 'pick') {
        await interaction.update(await buildLeaderboard(guild, client, { ...lb, period: periodOf(interaction.values?.[0]) }, true));
        return;
    }
    if (action === 'period') {
        const card = await buildLeaderboard(guild, client, { ...lb, period: periodOf(value) }, true);
        await interaction.reply({ ...card, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
        return;
    }
    // My Stats: where the person who pressed it stands in this period, and their all-time total.
    const period = periodOf(value);
    const [{ sorted }, ever] = await Promise.all([leaderboardRows(guild, client, period), period === 'all' ? null : leaderboardRows(guild, client, 'all')]);
    const at = sorted.findIndex(([userId]) => userId === interaction.user.id);
    const everAt = ever?.sorted.find(([userId]) => userId === interaction.user.id);
    const lines = [`${emoji('gi_users')}  **Your voice stats**`];
    lines.push(at === -1
        ? `You have no voice time ${PERIOD_TAIL[period]} yet. Hop in a call and you will be on the board.`
        : `**#${at + 1}** of ${sorted.length.toLocaleString('en-US')} · **${voiceTime(sorted[at][1])}** ${PERIOD_TAIL[period]}`);
    if (everAt)
        lines.push(`-# All time: ${voiceTime(everAt[1])}`);
    await interaction.reply({ components: [new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')))], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}
const LB_EVERY = 2 * 60_000;
/** Every two minutes, redraws each server's posted leaderboard. */
function startLeaderboards(client) {
    const tick = async () => {
        const configs = await db.select().from(schema.vmConfigs).where(isNotNull(schema.vmConfigs.interfaceLayout)).catch(() => []);
        for (const config of configs) {
            const lb = config.interfaceLayout?.leaderboard;
            const guild = client.guilds.cache.get(config.guildId);
            if (!lb?.channelId || !lb.messageId || !guild)
                continue;
            const channel = guild.channels.cache.get(lb.channelId);
            const message = await channel?.messages?.fetch(lb.messageId).catch(() => null);
            if (!message)
                continue;
            await message.edit(await buildLeaderboard(guild, client, lb)).catch((err) => logger.debug({ err, guild: guild.id }, 'voice leaderboard edit failed'));
        }
    };
    setInterval(() => void tick().catch(() => undefined), LB_EVERY).unref?.();
    setTimeout(() => void tick().catch(() => undefined), 20_000).unref?.();
}

/* ---------------------------------------------------------- the handler */
export function registerVoiceInterface(client, engine) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, ...args]) {
            if (interaction.isModalSubmit()) {
                await handleModal(interaction, action, engine);
                return;
            }
            if (interaction.isUserSelectMenu()) {
                await handleUserSelect(interaction, args[0] ?? action, engine);
                return;
            }
            if (interaction.isStringSelectMenu?.() && action === 'menu') {
                const picked = interaction.values[0];
                // Reset the menu so the same control can be picked again.
                interaction.message?.edit(await buildInterface(interaction.guild, client)).catch(() => undefined);
                await handleButton(interaction, picked, engine);
                return;
            }
            await handleButton(interaction, action, engine);
        },
    });
    client.registerComponent({ namespace: CFG, execute: (interaction, args) => handleConfig(interaction, args, client) });
    client.registerComponent({ namespace: LB, execute: (interaction, args) => handleLeaderboard(interaction, args, client) });
    client.on('messageReactionAdd', (reaction, user) => void onReaction(reaction, user, client, engine).catch((err) => logger.debug({ err }, 'voice reaction failed')));
    startLeaderboards(client);
    // Posted panels are redrawn once per new look, after the icons are up (refreshPanelsForNewLook, from
    // index.js), not on every start any more.
}
/** Runs a control that needs no input; returns what to tell the person. */
async function runAction(member, action, engine) {
    switch (action) {
        case 'lock':
            await engine.setLock(member, true);
            return 'Channel locked. Nobody new can join.';
        case 'unlock':
            await engine.setLock(member, false);
            return 'Channel unlocked.';
        case 'hide':
            await engine.setHidden(member, true);
            return 'Channel hidden from the channel list.';
        case 'unhide':
        case 'reveal':
            await engine.setHidden(member, false);
            return 'Channel is visible again.';
        case 'ghost':
            await engine.setGhost(member, true);
            return 'Channel locked and hidden.';
        case 'claim': {
            const channel = await engine.claim(member);
            return `You now own ${channel}.`;
        }
        case 'increase':
        case 'decrease': {
            const { channel } = await engine.requireControl(member);
            const current = channel.userLimit || (action === 'increase' ? channel.members.size : channel.members.size + 1);
            const next = Math.min(99, Math.max(0, current + (action === 'increase' ? 1 : -1)));
            await engine.setLimit(member, next);
            return next === 0 ? 'User limit removed.' : `User limit is now **${next}**.`;
        }
        case 'delete': {
            const { channel, record } = await engine.requireControl(member);
            if (record.ownerId !== member.id && !member.permissions.has(PermissionFlagsBits.ManageChannels))
                throw new UsageError('Only the owner can delete the channel.');
            await channel.delete(`VoiceMaster: deleted by ${member.user.tag}`);
            await engine.forgetChannel(channel.id).catch(() => undefined);
            return 'Channel deleted.';
        }
        default:
            throw new UsageError('That control is not recognised.');
    }
}
async function infoEmbed(member, engine, guildId) {
    const { channel, record } = await engine.requireControl(member);
    const guildConfig = await getGuildConfig(guildId);
    return buildEmbed({ guildConfig }, {
        title: channel.name,
        fields: [
            { name: 'Owner', value: `<@${record.ownerId}>`, inline: true },
            { name: 'Members', value: `${channel.members.size}${channel.userLimit ? ` / ${channel.userLimit}` : ''}`, inline: true },
            { name: 'Bitrate', value: `${channel.bitrate / 1000} kbps`, inline: true },
            { name: 'State', value: stateLabel(record.locked, record.hidden), inline: true },
            { name: 'Region', value: channel.rtcRegion ?? 'Automatic', inline: true },
            { name: 'Trusted', value: record.trustedIds.length ? record.trustedIds.map((id) => `<@${id}>`).join(' ') : 'Nobody yet', inline: false },
        ],
    });
}
async function handleButton(interaction, action, engine) {
    const member = interaction.member;
    // Modals and select menus must be the first response, so these go before the acknowledgement below.
    switch (action) {
        case 'rename':
            await interaction.showModal(renameModal());
            return;
        case 'limit':
            await interaction.showModal(limitModal());
            return;
        case 'permit':
        case 'reject':
        case 'transfer':
            await engine.requireControl(member);
            await interaction.reply({ content: pickerPrompt(action), components: [userPicker(action)], flags: MessageFlags.Ephemeral });
            return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (action === 'info') {
        await interaction.editReply({ embeds: [await infoEmbed(member, engine, interaction.guildId)] });
        return;
    }
    await done(interaction, await runAction(member, action, engine));
}
/** Reaction-style panels: the reaction is the button. */
async function onReaction(reaction, user, client, engine) {
    if (user.bot)
        return;
    if (reaction.partial)
        await reaction.fetch().catch(() => null);
    const message = reaction.message;
    const guild = message.guild;
    if (!guild)
        return;
    const config = await engine.getConfig(guild.id).catch(() => null);
    if (!config || config.interfaceMessageId !== message.id)
        return;
    const layout = layoutOf(config);
    if (layout.style !== 'reactions')
        return;
    const action = shownActions(layout).find((a) => {
        const icon = iconOf(a);
        return reaction.emoji.id ? icon.includes(reaction.emoji.id) : icon === reaction.emoji.name;
    });
    await reaction.users.remove(user.id).catch(() => undefined);
    if (!action)
        return;
    const member = await guild.members.fetch(user.id).catch(() => null);
    if (!member)
        return;
    const say = async (payload, ms) => {
        const sent = await message.channel.send({ ...payload, allowedMentions: { users: [user.id] } }).catch(() => null);
        if (sent)
            setTimeout(() => void sent.delete().catch(() => undefined), ms).unref?.();
    };
    try {
        if (action === 'info')
            return say({ content: `${user}`, embeds: [await infoEmbed(member, engine, guild.id)] }, 20_000);
        return say({ content: `${user} ${await runAction(member, action, engine)}` }, 6_000);
    }
    catch (err) {
        return say({ content: `${user} ${err.message ?? 'That did not work.'}` }, 8_000);
    }
}
async function handleModal(interaction, action, engine) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (action === 'rename-modal') {
        const channel = await engine.rename(interaction.member, interaction.fields.getTextInputValue('name'));
        await done(interaction, `Renamed to **${channel.name}**.`);
        return;
    }
    if (action === 'limit-modal') {
        const parsed = Number.parseInt(interaction.fields.getTextInputValue('limit').trim(), 10);
        if (Number.isNaN(parsed))
            throw new UsageError('Enter a whole number between 0 and 99.');
        await engine.setLimit(interaction.member, parsed);
        await done(interaction, parsed === 0 ? 'User limit removed.' : `User limit set to ${parsed}.`);
        return;
    }
    throw new UsageError('That form is not recognised.');
}
async function handleUserSelect(interaction, action, engine) {
    await interaction.deferUpdate();
    const target = await interaction.guild.members.fetch(interaction.values[0]).catch(() => null);
    if (!target)
        throw new UsageError('That user is not in this server any more.');
    switch (action) {
        case 'permit':
            await engine.permit(interaction.member, target);
            await interaction.editReply({ content: `${target} can now join your channel.`, components: [] });
            return;
        case 'reject':
            await engine.reject(interaction.member, target);
            await interaction.editReply({ content: `${target} was removed and blocked.`, components: [] });
            return;
        case 'transfer':
            await engine.transfer(interaction.member, target);
            await interaction.editReply({ content: `${target} now owns the channel.`, components: [] });
            return;
        default:
            throw new UsageError('That picker is not recognised.');
    }
}

/* ------------------------------------------------------------ config panel */
/** The `,voicemaster config` panel: everything about the interface and the leaderboard in one place. */
export async function configPanel(guild, client, ownerId, note = '') {
    const config = await client.voicemaster.getConfig(guild.id);
    if (!config)
        throw new UsageError('VoiceMaster is not set up here.', 'Run `voicemaster setup` first.');
    const layout = layoutOf(config);
    const lb = layout.leaderboard;
    const id = (action) => cid.build(CFG, action, ownerId);
    const hidden = layout.style === 'reactions' ? layout.actions.filter((a) => ACTIONS[a].input) : [];
    const container = new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent([
        `## ${emoji('settings')}  VoiceMaster config`,
        '-# Every change is applied to the posted panel straight away.',
        '',
        `**Style:** ${STYLES[layout.style].label}`,
        `**Title:** ${layout.title}`,
        `**Description:** ${layout.description || '*none*'}`,
        `**Colour:** ${layout.color ? `\`#${String(layout.color).replace('#', '')}\`` : 'default'} · **Picture:** ${layout.thumbnail === 'bot' ? 'rival\'s cat' : layout.thumbnail} · **Legend:** ${layout.legend ? 'shown' : 'hidden'}`,
        `**Controls (${layout.actions.length}):** ${layout.actions.map((a) => iconOf(a)).join(' ')}`,
        hidden.length ? `-# ${emoji('warn2_amber')} Reactions cannot open forms or pickers, so ${hidden.map((a) => `\`${ACTIONS[a].label}\``).join(', ')} ${hidden.length === 1 ? 'is' : 'are'} left off the reaction panel.` : null,
        `**Panel:** ${config.interfaceChannelId ? `<#${config.interfaceChannelId}>` : 'not posted'}`,
        `**Leaderboard:** ${lb?.channelId ? `<#${lb.channelId}> · ${PERIODS[lb.period] ?? 'All time'} · top ${lb.size ?? 10} · updates every 2 minutes` : 'not posted'}`,
        note ? `\n${note}` : null,
    ].filter((l) => l !== null).join('\n')))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
        .addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(id('style')).setPlaceholder('How members use the panel')
        .addOptions(Object.entries(STYLES).map(([value, s]) => ({ label: s.label, value, description: s.description, default: value === layout.style })))))
        .addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(id('acts')).setPlaceholder('Which controls to show').setMinValues(1).setMaxValues(ORDER.length)
        .addOptions(ORDER.map((a) => ({ label: ACTIONS[a].label, value: a, emoji: emojiObject(iconOf(a)), default: layout.actions.includes(a), description: ACTIONS[a].input ? 'Opens a form or picker (not on reactions)' : undefined })).map((o) => (o.description ? o : { label: o.label, value: o.value, emoji: o.emoji, default: o.default })))))
        .addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(id('text')).setLabel('Edit text & look').setEmoji(emoji('rename')).setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId(id('legend')).setLabel(layout.legend ? 'Hide legend' : 'Show legend').setEmoji(emoji('list')).setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId(id('post')).setLabel('Post panel here').setEmoji(emoji('plus')).setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId(id('reset')).setLabel('Reset').setEmoji(emoji('trash')).setStyle(ButtonStyle.Danger)))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${emoji('trophy')}  Voice leaderboard\n-# A live card ranking voice time in this server. Post it in any channel; it redraws itself every 2 minutes.`))
        .addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(id('lbp')).setPlaceholder('Leaderboard period')
        .addOptions(Object.entries(PERIODS).map(([value, label]) => ({ label, value, default: (lb?.period ?? 'all') === value })))))
        .addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(id('lbpost')).setLabel(lb?.channelId ? 'Move leaderboard here' : 'Post leaderboard here').setEmoji(emoji('trophy')).setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId(id('lbtext')).setLabel('Title, size & colour').setEmoji(emoji('rename')).setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId(id('lboff')).setLabel('Remove leaderboard').setStyle(ButtonStyle.Secondary).setDisabled(!lb?.channelId)));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
const field = (id, label, value, opts = {}) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(opts.long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(false).setMaxLength(opts.max ?? 100).setValue(String(value ?? '').slice(0, opts.max ?? 100)).setPlaceholder(opts.placeholder ?? ''));
async function handleConfig(interaction, [action, ownerId], client) {
    if (interaction.user.id !== ownerId && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        await interaction.reply({ content: 'Only server managers can change the VoiceMaster config.', flags: MessageFlags.Ephemeral });
        return;
    }
    const guild = interaction.guild;
    const config = await client.voicemaster.getConfig(guild.id);
    const layout = layoutOf(config);
    const id = (a) => cid.build(CFG, a, ownerId);
    // Forms first: they have to be the first response.
    if (action === 'text' && !interaction.isModalSubmit()) {
        await interaction.showModal(new ModalBuilder().setCustomId(id('text')).setTitle('Panel text & look').addComponents(field('title', 'Title', layout.title, { max: 80 }), field('description', 'Description ({channel} = join channel)', layout.description, { long: true, max: 400 }), field('usage', 'Heading above the controls', layout.usageTitle, { max: 60 }), field('color', 'Side colour, like #b5bac1 (empty for none)', layout.color ? `#${String(layout.color).replace('#', '')}` : '', { max: 7 }), field('thumbnail', 'Picture: bot, server, none or an image link', layout.thumbnail, { max: 300 })));
        return;
    }
    if (action === 'lbtext' && !interaction.isModalSubmit()) {
        const lb = layout.leaderboard ?? {};
        await interaction.showModal(new ModalBuilder().setCustomId(id('lbtext')).setTitle('Leaderboard').addComponents(field('title', 'Title', lb.title ?? 'Voice Leaderboard', { max: 80 }), field('size', 'How many people (3 to 25)', lb.size ?? 10, { max: 2 }), field('color', 'Side colour, like #b5bac1 (empty for none)', lb.color ? `#${String(lb.color).replace('#', '')}` : '', { max: 7 })));
        return;
    }
    await interaction.deferUpdate();
    let note = '';
    switch (action) {
        case 'style':
            await saveLayout(guild.id, { style: interaction.values[0] });
            break;
        case 'acts':
            await saveLayout(guild.id, { actions: ORDER.filter((a) => interaction.values.includes(a)) });
            break;
        case 'legend':
            await saveLayout(guild.id, { legend: !layout.legend });
            break;
        case 'reset':
            await saveLayout(guild.id, { ...DEFAULT_LAYOUT, leaderboard: layout.leaderboard });
            note = `${emoji('check2')} Back to the default look.`;
            break;
        case 'text': {
            const get = (f) => interaction.fields.getTextInputValue(f).trim();
            const color = get('color').replace('#', '');
            if (color && !/^[0-9a-f]{6}$/i.test(color))
                throw new UsageError('Colours look like #b5bac1.');
            const thumb = get('thumbnail') || 'bot';
            if (!['bot', 'server', 'none'].includes(thumb.toLowerCase()) && !/^https?:\/\/\S+$/.test(thumb))
                throw new UsageError('The picture has to be bot, server, none, or a link starting with https://.');
            await saveLayout(guild.id, { title: get('title') || DEFAULT_LAYOUT.title, description: get('description'), usageTitle: get('usage') || DEFAULT_LAYOUT.usageTitle, color: color || null, thumbnail: /^https?:/.test(thumb) ? thumb : thumb.toLowerCase(), v: 2 });
            break;
        }
        case 'post': {
            const message = await postInterface(interaction.channel, client);
            const old = config.interfaceChannelId && config.interfaceMessageId ? await guild.channels.cache.get(config.interfaceChannelId)?.messages?.fetch(config.interfaceMessageId).catch(() => null) : null;
            if (old && old.id !== message.id)
                await old.delete().catch(() => undefined);
            await db.update(schema.vmConfigs).set({ interfaceChannelId: interaction.channel.id, interfaceMessageId: message.id }).where(eq(schema.vmConfigs.guildId, guild.id));
            await forget(key.vmConfig(guild.id));
            note = `${emoji('check2')} Panel posted here${old ? ' and the old one removed' : ''}.`;
            break;
        }
        case 'lbp': {
            const lb = { ...(layout.leaderboard ?? {}), period: interaction.values[0] };
            await saveLayout(guild.id, { leaderboard: lb });
            await redrawLeaderboard(guild, client, lb);
            break;
        }
        case 'lbtext': {
            const get = (f) => interaction.fields.getTextInputValue(f).trim();
            const color = get('color').replace('#', '');
            if (color && !/^[0-9a-f]{6}$/i.test(color))
                throw new UsageError('Colours look like #b5bac1.');
            const lb = { ...(layout.leaderboard ?? {}), title: get('title') || 'Voice Leaderboard', size: Math.min(Math.max(Number.parseInt(get('size'), 10) || 10, 3), 25), color: color || null };
            await saveLayout(guild.id, { leaderboard: lb });
            await redrawLeaderboard(guild, client, lb);
            break;
        }
        case 'lbpost': {
            const lb = { ...(layout.leaderboard ?? {}) };
            if (lb.channelId && lb.messageId)
                await guild.channels.cache.get(lb.channelId)?.messages?.fetch(lb.messageId).then((m) => m.delete()).catch(() => undefined);
            const message = await interaction.channel.send(await buildLeaderboard(guild, client, lb));
            await saveLayout(guild.id, { leaderboard: { ...lb, channelId: interaction.channel.id, messageId: message.id } });
            note = `${emoji('check2')} Leaderboard posted. It updates every 2 minutes.`;
            break;
        }
        case 'lboff': {
            const lb = layout.leaderboard;
            if (lb?.channelId && lb.messageId)
                await guild.channels.cache.get(lb.channelId)?.messages?.fetch(lb.messageId).then((m) => m.delete()).catch(() => undefined);
            await saveLayout(guild.id, { leaderboard: null });
            note = 'Leaderboard removed.';
            break;
        }
        default:
            return;
    }
    if (['style', 'acts', 'legend', 'reset', 'text'].includes(action)) {
        const ok = await refreshInterface(guild, client);
        if (!ok)
            note = `${emoji('warn2_amber')} Saved, but the posted panel could not be found. Press **Post panel here** to post it again.`;
    }
    await interaction.editReply(await configPanel(guild, client, ownerId, note));
}
async function redrawLeaderboard(guild, client, lb) {
    if (!lb?.channelId || !lb.messageId)
        return;
    const message = await guild.channels.cache.get(lb.channelId)?.messages?.fetch(lb.messageId).catch(() => null);
    await message?.edit(await buildLeaderboard(guild, client, lb)).catch(() => undefined);
}

/* ------------------------------------------------------------ builders */
const renameModal = () => new ModalBuilder()
    .setCustomId(cid.build(NS, 'rename-modal'))
    .setTitle('Rename your channel')
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('name').setLabel('New channel name').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true)));
const limitModal = () => new ModalBuilder()
    .setCustomId(cid.build(NS, 'limit-modal'))
    .setTitle('Set a user limit')
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('limit').setLabel('How many people, 0 for unlimited').setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(true)));
const userPicker = (action) => new ActionRowBuilder().addComponents(new UserSelectMenuBuilder()
    .setCustomId(cid.build(NS, 'pick', action))
    .setPlaceholder(action === 'transfer' ? 'Choose the new owner' : 'Choose a member')
    .setMaxValues(1));
const pickerPrompt = (action) => action === 'transfer' ? 'Who should take over the channel?'
    : action === 'permit' ? 'Who should be allowed in?'
        : 'Who should be removed?';
const stateLabel = (locked, hidden) => locked && hidden ? 'Ghosted' : locked ? 'Locked' : hidden ? 'Hidden' : 'Open';
async function done(interaction, message) {
    await interaction.editReply({ content: message });
}
