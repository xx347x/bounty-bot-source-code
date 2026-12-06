/**
 * A channel's recent messages for "My server" on the dashboard (2026-11-23): the server shown the way
 * Discord shows it, messages included.
 *
 * Who may read: the dashboard already checks Manage Server, but that does not mean someone can see every
 * channel. So before anything is read, the person must be able to see this channel in Discord itself
 * (View Channel and Read Message History, worked out from their own roles and the channel's overrides),
 * and bounty must be able to as well. Nobody reads here what they could not read in Discord, and there
 * is no dev or admin way round it.
 *
 * What goes out is rebuilt from known keys, never the raw payload: author (with their name colour and
 * role icon in this server), text, attachments, embeds, Components V2 cards, the message replied to,
 * reactions and stickers. Messages are read with one REST call per page and kept for a few seconds, so
 * a page that refreshes does not turn into a stream of calls to Discord.
 */
import { PermissionFlagsBits } from 'discord.js';
import { logger } from '../../core/logger.js';

export class ChannelViewError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}

const SNOWFLAKE = /^\d{17,20}$/;
const PAGE = 50;
const KEEP_MS = 4_000;
const pages = new Map(); // "<channel>:<before>" → { at, data }
const TEXT_TYPES = new Set([0, 5, 2, 13, 10, 11, 12]); // text, announcement, voice and stage chats, threads

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const hex = (n) => (Number.isInteger(n) && n > 0 ? `#${n.toString(16).padStart(6, '0')}` : null);
/** Only Discord's own hosts are ever handed to the browser to load. */
const discordUrl = (u) => (typeof u === 'string' && /^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net|images-ext-\d+\.discordapp\.net|[a-z0-9-]+\.discordapp\.net)\//.test(u) ? u.slice(0, 2000) : null);
const link = (u) => (typeof u === 'string' && /^https?:\/\/\S+$/.test(u) ? u.slice(0, 2000) : null);
const defaultAvatar = (id) => `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id) >> 22n) % 6n)}.png`;

function emojiOut(e) {
    if (!e || (!e.id && !e.name))
        return null;
    return { id: SNOWFLAKE.test(String(e.id ?? '')) ? String(e.id) : null, name: str(e.name, 40), animated: Boolean(e.animated) };
}
function media(m) {
    const url = discordUrl(m?.proxy_url) ?? discordUrl(m?.url);
    return url ? { url, width: Number(m.width) || null, height: Number(m.height) || null } : null;
}
function attachmentOut(a) {
    const type = String(a.content_type ?? '');
    const name = str(a.filename, 160) || 'file';
    const kind = type.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif)$/i.test(name) ? 'image' : type.startsWith('video/') ? 'video' : type.startsWith('audio/') ? 'audio' : 'file';
    const url = discordUrl(a.url);
    if (!url)
        return null;
    return { name, url, proxy: discordUrl(a.proxy_url), size: Number(a.size) || 0, kind, width: Number(a.width) || null, height: Number(a.height) || null, spoiler: name.startsWith('SPOILER_') };
}
function embedOut(e) {
    const out = {
        type: str(e.type, 20) || 'rich',
        color: hex(e.color),
        author: e.author?.name ? { name: str(e.author.name, 256), icon: discordUrl(e.author.proxy_icon_url), url: link(e.author.url) } : null,
        provider: str(e.provider?.name, 100) || null,
        title: str(e.title, 256) || null,
        url: link(e.url),
        description: str(e.description, 4096) || null,
        fields: (Array.isArray(e.fields) ? e.fields : []).slice(0, 25).map((f) => ({ name: str(f.name, 256), value: str(f.value, 1024), inline: Boolean(f.inline) })),
        image: media(e.image),
        thumbnail: media(e.thumbnail),
        video: Boolean(e.video),
        footer: e.footer?.text ? { text: str(e.footer.text, 2048), icon: discordUrl(e.footer.proxy_icon_url) } : null,
        at: typeof e.timestamp === 'string' ? e.timestamp.slice(0, 40) : null,
    };
    return out.title || out.description || out.fields.length || out.image || out.thumbnail || out.author || out.footer ? out : null;
}
/** A component tree (action rows, buttons, selects and Components V2) with only what the page draws. */
function componentOut(c, depth = 0) {
    if (!c || typeof c !== 'object' || depth > 5)
        return null;
    const kids = (list) => (Array.isArray(list) ? list.slice(0, 40).map((k) => componentOut(k, depth + 1)).filter(Boolean) : []);
    switch (c.type) {
        case 1: return { type: 'row', items: kids(c.components) };
        case 2: return { type: 'button', label: str(c.label, 80), emoji: emojiOut(c.emoji), style: Number(c.style) || 2, url: c.style === 5 ? link(c.url) : null, disabled: Boolean(c.disabled) };
        case 3: case 5: case 6: case 7: case 8: return { type: 'select', placeholder: str(c.placeholder, 150) || 'Make a selection' };
        case 9: return { type: 'section', items: kids(c.components), accessory: componentOut(c.accessory, depth + 1) };
        case 10: return { type: 'text', content: str(c.content, 4000) };
        case 11: { const m = media(c.media); return m ? { type: 'thumb', ...m } : null; }
        case 12: return { type: 'gallery', items: (Array.isArray(c.items) ? c.items : []).slice(0, 10).map((i) => media(i.media)).filter(Boolean) };
        case 13: return { type: 'file', name: str(c.name, 160) || str(String(c.file?.url ?? '').split('/').pop()?.split('?')[0], 160) || 'file', url: discordUrl(c.file?.url), size: Number(c.size) || 0 };
        case 14: return { type: 'rule', line: c.divider !== false, big: c.spacing === 2 };
        case 17: return { type: 'card', color: hex(c.accent_color), items: kids(c.components) };
        default: return null;
    }
}

/** Discord's own wording for the messages it writes itself. */
function systemText(m, name) {
    switch (m.type) {
        case 6: return `${name} pinned a message to this channel.`;
        case 7: return `${name} joined the server.`;
        case 8: return `${name} just boosted the server!`;
        case 9: case 10: case 11: return `${name} just boosted the server! The server has reached a new level.`;
        case 12: return `${name} has added ${str(m.content, 100) || 'a channel'} to this channel. Its most important updates will show up here.`;
        case 18: return `${name} started a thread: ${str(m.content, 100)}`;
        case 46: return `${name}'s poll has closed.`;
        default: return null;
    }
}

function authorOut(guild, raw, member, roles) {
    const id = String(raw?.id ?? '0');
    const own = member ? [...member.roles.cache.values()].filter((r) => r.id !== guild.id).sort((a, b) => b.position - a.position) : [];
    const colored = own.find((r) => (r.colors?.primaryColor ?? r.color) > 0);
    const iconRole = own.find((r) => r.icon || r.unicodeEmoji);
    const avatar = member?.avatar ? member.displayAvatarURL({ size: 80, extension: 'png' })
        : raw?.avatar ? `https://cdn.discordapp.com/avatars/${id}/${raw.avatar}.png?size=80`
            : SNOWFLAKE.test(id) ? defaultAvatar(id) : null;
    void roles;
    return {
        id,
        name: str(member?.nickname ?? raw?.global_name ?? raw?.username, 64) || 'Unknown',
        avatar,
        bot: Boolean(raw?.bot),
        verified: Boolean((Number(raw?.public_flags) || 0) & (1 << 16)),
        color: colored ? hex(colored.colors?.primaryColor ?? colored.color) : null,
        color2: colored ? hex(colored.colors?.secondaryColor) : null,
        roleIcon: iconRole ? { url: iconRole.icon ? (iconRole.iconURL?.({ size: 32, extension: 'png' }) ?? null) : null, emoji: iconRole.unicodeEmoji ?? null, name: str(iconRole.name, 100) } : null,
    };
}

function messageOut(guild, m, members, names) {
    const member = members.get(String(m.author?.id)) ?? null;
    const author = authorOut(guild, m.author, member);
    for (const u of m.mentions ?? []) {
        const mm = members.get(String(u.id));
        names.users[u.id] = str(mm?.nickname ?? u.global_name ?? u.username, 64);
    }
    const scan = [m.content, ...(m.embeds ?? []).map((e) => `${e.description ?? ''} ${(e.fields ?? []).map((f) => f.value).join(' ')}`), JSON.stringify(m.components ?? [])].join(' ');
    for (const [, id] of scan.matchAll(/<@&(\d{17,20})>/g)) {
        const r = guild.roles.cache.get(id);
        if (r)
            names.roles[id] = { name: str(r.name, 100), color: hex(r.colors?.primaryColor ?? r.color) };
    }
    for (const [, id] of scan.matchAll(/<#(\d{17,20})>/g)) {
        const c = guild.channels.cache.get(id);
        if (c)
            names.channels[id] = str(c.name, 100);
    }
    for (const [, id] of scan.matchAll(/<@!?(\d{17,20})>/g)) {
        if (!names.users[id]) {
            const mm = members.get(id) ?? guild.members.cache.get(id);
            if (mm)
                names.users[id] = str(mm.nickname ?? mm.user?.globalName ?? mm.user?.username, 64);
        }
    }
    const ref = m.referenced_message;
    const forwarded = m.message_snapshots?.[0]?.message;
    const body = forwarded ?? m;
    return {
        id: String(m.id),
        at: str(m.timestamp, 40),
        edited: Boolean(m.edited_timestamp),
        pinned: Boolean(m.pinned),
        system: systemText(m, author.name),
        forwarded: Boolean(forwarded),
        author,
        content: str(body.content, 4000),
        attachments: (body.attachments ?? []).slice(0, 10).map(attachmentOut).filter(Boolean),
        embeds: (body.embeds ?? []).slice(0, 10).map(embedOut).filter(Boolean),
        components: (m.components ?? []).slice(0, 40).map((c) => componentOut(c)).filter(Boolean),
        stickers: (m.sticker_items ?? []).slice(0, 3).map((s) => ({ name: str(s.name, 60), url: s.format_type === 3 ? null : `https://media.discordapp.net/stickers/${s.id}.${s.format_type === 4 ? 'gif' : 'png'}?size=160` })),
        reactions: (m.reactions ?? []).slice(0, 20).map((r) => ({ emoji: emojiOut(r.emoji), count: Number(r.count) || 0 })).filter((r) => r.emoji && r.count > 0),
        reply: m.type === 19 ? (ref ? {
            id: String(ref.id),
            author: authorOut(guild, ref.author, members.get(String(ref.author?.id)) ?? null),
            content: str(ref.content, 160),
            more: Boolean(!ref.content && ((ref.attachments?.length ?? 0) || (ref.embeds?.length ?? 0) || (ref.components?.length ?? 0) || (ref.sticker_items?.length ?? 0))),
        } : { id: null, author: null, content: '', more: false }) : null,
    };
}

/**
 * The page of messages before `before` (or the newest page), oldest first.
 * → { channel: { id, name, type, topic }, messages, names: { users, roles, channels }, more }
 */
export async function channelMessages(client, guild, { viewerId, channelId, before = '' }) {
    if (!SNOWFLAKE.test(String(channelId)))
        throw new ChannelViewError(404, 'No such channel.');
    const channel = guild.channels.cache.get(String(channelId));
    if (!channel || !TEXT_TYPES.has(channel.type))
        throw new ChannelViewError(404, 'That channel has no messages to show.');
    const need = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
    const viewer = SNOWFLAKE.test(String(viewerId)) ? await guild.members.fetch(String(viewerId)).catch(() => null) : null;
    if (!viewer || !channel.permissionsFor(viewer)?.has(need))
        throw new ChannelViewError(403, `You can't read #${channel.name} in Discord, so it isn't shown here.`);
    const me = guild.members.me;
    if (!me || !channel.permissionsFor(me)?.has(need))
        throw new ChannelViewError(403, `rival can't read #${channel.name}. Give it View Channel and Read Message History there.`);

    const at = SNOWFLAKE.test(String(before)) ? String(before) : '';
    const key = `${channel.id}:${at}`;
    const hit = pages.get(key);
    if (hit && Date.now() - hit.at < KEEP_MS)
        return hit.data;

    let raw;
    try {
        raw = await client.rest.get(`/channels/${channel.id}/messages`, { query: new URLSearchParams({ limit: String(PAGE), ...(at ? { before: at } : {}) }) });
    }
    catch (err) {
        logger.warn({ err: err?.message, channel: channel.id }, 'channel view: reading messages failed');
        throw new ChannelViewError(502, "Discord didn't hand over the messages. Try again in a moment.");
    }
    const list = Array.isArray(raw) ? raw : [];
    // Name colours and role icons need each author as a member: asked for together, once.
    const ids = [...new Set(list.flatMap((m) => [m.author?.id, m.referenced_message?.author?.id, ...(m.mentions ?? []).map((u) => u.id)]).filter((id) => SNOWFLAKE.test(String(id ?? ''))).map(String))];
    const members = new Map();
    const missing = [];
    for (const id of ids) {
        const cached = guild.members.cache.get(id);
        if (cached)
            members.set(id, cached);
        else
            missing.push(id);
    }
    if (missing.length) {
        const fetched = await guild.members.fetch({ user: missing.slice(0, 100), time: 5_000 }).catch(() => null);
        for (const m of fetched?.values?.() ?? [])
            members.set(m.id, m);
    }
    const names = { users: {}, roles: {}, channels: {} };
    const data = {
        channel: { id: channel.id, name: str(channel.name, 100), type: channel.type, topic: str(channel.topic, 1024) || null },
        messages: list.map((m) => messageOut(guild, m, members, names)).reverse(),
        names,
        more: list.length === PAGE,
    };
    if (pages.size > 400) {
        const now = Date.now();
        for (const [k, v] of pages)
            if (now - v.at > KEEP_MS)
                pages.delete(k);
    }
    pages.set(key, { at: Date.now(), data });
    return data;
}

/**
 * Sending from "My server" (hesis, 20:12 on 2026-11-24: "make it so you can chat from there, but the chats come from bounty:
 * you send a message on the dashboard in any channel and bounty sends that message in the real Discord channel").
 *
 * The message is bounty's own, posted by the bot as itself. It is never sent under the person's name (no webhook wearing
 * their name and picture): nobody is made to look as if they said something. Before anything is sent:
 *   - the person must be able to see the channel and send in it in Discord (Send Messages, or Send Messages in Threads for a
 *     thread), worked out from their own roles and the channel's overrides, and must not be timed out;
 *   - bounty must be able to see and send there too;
 *   - the channel's slowmode applies to the person, unless their roles let them skip it (Manage Messages or Manage Channel);
 *   - the person is held to 8 messages in 30 seconds, and a server to 30 a minute from the dashboard.
 * Pings follow the person's own rights: anyone can mention a member, but only someone who may mention @everyone there can
 * ping @everyone, @here or roles. There is no dev or staff way round any of it. Every send is written to the bot's log
 * with who sent it.
 */
const THREAD_TYPES = new Set([10, 11, 12]);
export async function sendAsBounty(client, guild, { viewerId, channelId, body }) {
    if (!SNOWFLAKE.test(String(channelId)))
        throw new ChannelViewError(404, 'No such channel.');
    const channel = guild.channels.cache.get(String(channelId));
    if (!channel || !TEXT_TYPES.has(channel.type))
        throw new ChannelViewError(404, "That channel can't take messages.");
    const content = typeof body?.content === 'string' ? body.content.replace(/\r\n/g, '\n').trim() : '';
    if (!content)
        throw new ChannelViewError(400, 'Write something to send.');
    if (content.length > 2000)
        throw new ChannelViewError(400, `That is ${content.length} characters. Discord takes 2,000 at most.`);
    const replyTo = SNOWFLAKE.test(String(body?.replyTo ?? '')) ? String(body.replyTo) : null;

    const post = THREAD_TYPES.has(channel.type) ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
    const need = [PermissionFlagsBits.ViewChannel, post];
    const viewer = SNOWFLAKE.test(String(viewerId)) ? await guild.members.fetch(String(viewerId)).catch(() => null) : null;
    const theirs = viewer ? channel.permissionsFor(viewer) : null;
    if (!viewer || !theirs?.has(need))
        throw new ChannelViewError(403, `You can't send messages in #${channel.name} in Discord, so you can't send them here either.`);
    if (viewer.isCommunicationDisabled?.())
        throw new ChannelViewError(403, "You're timed out in this server, so you can't send messages right now.");
    const me = guild.members.me;
    if (!me || !channel.permissionsFor(me)?.has(need))
        throw new ChannelViewError(403, `rival can't send messages in #${channel.name}. Give it View Channel and ${THREAD_TYPES.has(channel.type) ? 'Send Messages in Threads' : 'Send Messages'} there.`);
    if (replyTo && !channel.permissionsFor(me)?.has(PermissionFlagsBits.ReadMessageHistory))
        throw new ChannelViewError(403, `rival needs Read Message History in #${channel.name} to reply to a message.`);

    const { consume } = await import('../../core/cache.js');
    const mine = await consume(`bounty:dash:chat:${guild.id}:${viewer.id}`, 8, 30_000);
    if (mine.limited)
        throw new ChannelViewError(429, `That's a lot of messages at once. Wait ${Math.ceil((mine.retryAfterMs || 5_000) / 1000)}s and try again.`);
    const server = await consume(`bounty:dash:chat:${guild.id}`, 30, 60_000);
    if (server.limited)
        throw new ChannelViewError(429, 'This server has sent a lot from the dashboard in the last minute. Try again shortly.');
    const slow = Number(channel.rateLimitPerUser) || 0;
    if (slow > 0 && !theirs.has(PermissionFlagsBits.ManageMessages) && !theirs.has(PermissionFlagsBits.ManageChannels)) {
        const wait = await consume(`bounty:dash:slow:${channel.id}:${viewer.id}`, 1, slow * 1000);
        if (wait.limited)
            throw new ChannelViewError(429, `#${channel.name} has slowmode on. You can send again in ${Math.ceil((wait.retryAfterMs || slow * 1000) / 1000)}s.`);
    }

    const everyone = theirs.has(PermissionFlagsBits.MentionEveryone);
    let raw;
    try {
        raw = await client.rest.post(`/channels/${channel.id}/messages`, {
            body: {
                content,
                allowed_mentions: { parse: everyone ? ['users', 'roles', 'everyone'] : ['users'], replied_user: true },
                ...(replyTo ? { message_reference: { message_id: replyTo, channel_id: channel.id, fail_if_not_exists: false } } : {}),
            },
        });
    }
    catch (err) {
        logger.warn({ err: err?.message, channel: channel.id }, 'channel view: sending failed');
        throw new ChannelViewError(400, `Discord didn't take that message: ${str(err?.message, 200) || 'unknown error'}.`);
    }
    logger.info({ guild: guild.id, channel: channel.id, by: viewer.id, message: raw?.id, length: content.length }, 'dashboard chat: rival sent a message');
    // The newest page is read again on the next refresh, so the message shows straight away.
    for (const k of pages.keys())
        if (k.startsWith(`${channel.id}:`))
            pages.delete(k);
    const names = { users: {}, roles: {}, channels: {} };
    const members = new Map([[me.id, me]]);
    return { message: messageOut(guild, raw, members, names), names };
}

/* ------------------------------------------------------------------ more of "My server" (2026-12-03) */
/*
 * hesis, 20:33 on 2026-12-03: build the rest of Discord's server screens. Everything below follows the same rule as the
 * messages: the person must be able to see a channel in Discord to see anything about it here.
 *
 *   searchChannel   Discord's channel search tabs. Bots can't use Discord's search, so it looks through the channel's
 *                   newest 200 messages (Messages, Media, Links, Files), its pinned messages (Pins) and its threads
 *                   (Threads), and says how far back it looked.
 *   voiceNow        who is in each voice channel the person can see, with muted, deafened, streaming and camera.
 *   lastMessages    the newest message ID of each text channel the person can see, so the page can mark channels
 *                   with something new since you last opened them there (it keeps what you've seen in your browser).
 *   boostersOf      the members boosting the server, from bounty's member cache, newest boost first.
 */
const canSee = async (guild, viewerId, channel, need = [PermissionFlagsBits.ViewChannel]) => {
    const viewer = SNOWFLAKE.test(String(viewerId)) ? await guild.members.fetch(String(viewerId)).catch(() => null) : null;
    return Boolean(viewer && channel.permissionsFor(viewer)?.has(need));
};
const SEARCH_TABS = new Set(['messages', 'media', 'links', 'files', 'pins', 'threads']);
const searched = new Map(); // channel id → { at, list }
const URLS = /https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"]/g;

async function recentRaw(client, channel) {
    const hit = searched.get(channel.id);
    if (hit && Date.now() - hit.at < 20_000)
        return hit.list;
    const list = [];
    let before = '';
    for (let i = 0; i < 2; i++) {
        const page = await client.rest.get(`/channels/${channel.id}/messages`, { query: new URLSearchParams({ limit: '100', ...(before ? { before } : {}) }) }).catch(() => []);
        if (!Array.isArray(page) || !page.length)
            break;
        list.push(...page);
        before = page[page.length - 1].id;
        if (page.length < 100)
            break;
    }
    searched.set(channel.id, { at: Date.now(), list });
    if (searched.size > 200)
        searched.delete(searched.keys().next().value);
    return list;
}

async function membersFor(guild, list) {
    const members = new Map();
    const ids = [...new Set(list.map((m) => String(m.author?.id ?? '')).filter((id) => SNOWFLAKE.test(id)))];
    const missing = [];
    for (const id of ids) {
        const cached = guild.members.cache.get(id);
        if (cached)
            members.set(id, cached);
        else
            missing.push(id);
    }
    if (missing.length) {
        const fetched = await guild.members.fetch({ user: missing.slice(0, 100), time: 5_000 }).catch(() => null);
        for (const m of fetched?.values?.() ?? [])
            members.set(m.id, m);
    }
    return members;
}

export async function searchChannel(client, guild, { viewerId, channelId, tab = 'messages', q = '' }) {
    if (!SNOWFLAKE.test(String(channelId)))
        throw new ChannelViewError(404, 'No such channel.');
    const channel = guild.channels.cache.get(String(channelId));
    if (!channel || !TEXT_TYPES.has(channel.type))
        throw new ChannelViewError(404, 'That channel has nothing to search.');
    const need = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
    if (!(await canSee(guild, viewerId, channel, need)))
        throw new ChannelViewError(403, `You can't read #${channel.name} in Discord, so it can't be searched here.`);
    const me = guild.members.me;
    if (!me || !channel.permissionsFor(me)?.has(need))
        throw new ChannelViewError(403, `rival can't read #${channel.name}.`);
    const kind = SEARCH_TABS.has(tab) ? tab : 'messages';
    const words = String(q ?? '').trim().toLowerCase().slice(0, 100);

    if (kind === 'threads') {
        const out = [];
        const active = await channel.threads?.fetchActive?.().catch(() => null);
        const archived = await channel.threads?.fetchArchived?.({ limit: 25 }).catch(() => null);
        for (const t of [...(active?.threads?.values?.() ?? []), ...(archived?.threads?.values?.() ?? [])]) {
            if (t.parentId !== channel.id || out.some((x) => x.id === t.id))
                continue;
            if (words && !t.name.toLowerCase().includes(words))
                continue;
            out.push({ id: t.id, name: str(t.name, 100), messages: t.messageCount ?? null, archived: Boolean(t.archived), at: t.archivedAt?.toISOString?.() ?? t.createdAt?.toISOString?.() ?? null });
        }
        return { tab: kind, items: out.slice(0, 50), looked: null };
    }

    let raw;
    if (kind === 'pins') {
        raw = await client.rest.get(`/channels/${channel.id}/pins`).catch(() => []);
        if (!Array.isArray(raw))
            raw = Array.isArray(raw?.items) ? raw.items.map((x) => x.message ?? x) : [];
    }
    else {
        raw = await recentRaw(client, channel);
    }
    const members = await membersFor(guild, raw);
    const names = { users: {}, roles: {}, channels: {} };
    const matches = (m) => !words || String(m.content ?? '').toLowerCase().includes(words) || (m.attachments ?? []).some((a) => String(a.filename ?? '').toLowerCase().includes(words));

    if (kind === 'messages' || kind === 'pins') {
        const list = raw.filter((m) => (kind === 'pins' || words) && matches(m)).slice(0, 25).map((m) => messageOut(guild, m, members, names));
        return { tab: kind, items: list, names, looked: kind === 'pins' ? null : raw.length };
    }
    if (kind === 'links') {
        const items = [];
        for (const m of raw) {
            for (const url of String(m.content ?? '').match(URLS) ?? []) {
                if (words && !url.toLowerCase().includes(words) && !String(m.content).toLowerCase().includes(words))
                    continue;
                const author = authorOut(guild, m.author, members.get(String(m.author?.id)) ?? null);
                items.push({ id: `${m.id}:${items.length}`, message: m.id, url: url.slice(0, 500), host: (() => { try { return new URL(url).hostname; } catch { return ''; } })(), author: { name: author.name, avatar: author.avatar }, at: m.timestamp });
            }
        }
        return { tab: kind, items: items.slice(0, 60), looked: raw.length };
    }
    // media and files
    const items = [];
    for (const m of raw) {
        if (!matches(m) && words)
            continue;
        const author = authorOut(guild, m.author, members.get(String(m.author?.id)) ?? null);
        for (const a of m.attachments ?? []) {
            const out = attachmentOut(a);
            if (!out)
                continue;
            const isMedia = out.kind === 'image' || out.kind === 'video';
            if ((kind === 'media') !== isMedia)
                continue;
            items.push({ id: `${m.id}:${a.id}`, message: m.id, ...out, author: { name: author.name, avatar: author.avatar }, at: m.timestamp });
        }
        if (kind === 'media')
            for (const e of m.embeds ?? []) {
                const img = discordUrl(e.image?.proxy_url) ?? discordUrl(e.thumbnail?.proxy_url);
                if (img)
                    items.push({ id: `${m.id}:e${items.length}`, message: m.id, name: str(e.title, 100) || 'Picture', url: img, proxy: img, size: 0, kind: 'image', width: e.image?.width ?? e.thumbnail?.width ?? null, height: e.image?.height ?? e.thumbnail?.height ?? null, spoiler: false, author: { name: author.name, avatar: author.avatar }, at: m.timestamp });
            }
    }
    return { tab: kind, items: items.slice(0, 60), looked: raw.length };
}

export async function voiceNow(guild, viewerId) {
    const viewer = SNOWFLAKE.test(String(viewerId)) ? await guild.members.fetch(String(viewerId)).catch(() => null) : null;
    const out = {};
    if (!viewer)
        return { channels: out };
    for (const state of guild.voiceStates.cache.values()) {
        const channel = state.channel;
        if (!channel || !channel.permissionsFor(viewer)?.has(PermissionFlagsBits.ViewChannel))
            continue;
        const member = state.member ?? guild.members.cache.get(state.id);
        if (!member)
            continue;
        (out[channel.id] ??= []).push({
            id: member.id,
            name: str(member.displayName, 64),
            avatar: member.displayAvatarURL({ size: 64, extension: 'png' }),
            bot: Boolean(member.user?.bot),
            muted: Boolean(state.selfMute || state.serverMute),
            deafened: Boolean(state.selfDeaf || state.serverDeaf),
            streaming: Boolean(state.streaming),
            video: Boolean(state.selfVideo),
        });
    }
    for (const list of Object.values(out))
        list.sort((a, b) => a.name.localeCompare(b.name));
    return { channels: out };
}

export async function lastMessages(guild, viewerId) {
    const viewer = SNOWFLAKE.test(String(viewerId)) ? await guild.members.fetch(String(viewerId)).catch(() => null) : null;
    const out = {};
    if (!viewer)
        return { last: out };
    for (const channel of guild.channels.cache.values()) {
        if (![0, 5].includes(channel.type) || !channel.lastMessageId)
            continue;
        if (!channel.permissionsFor(viewer)?.has(PermissionFlagsBits.ViewChannel))
            continue;
        out[channel.id] = channel.lastMessageId;
    }
    return { last: out };
}

export function boostersOf(guild) {
    const list = [...guild.members.cache.values()].filter((m) => m.premiumSince)
        .sort((a, b) => b.premiumSinceTimestamp - a.premiumSinceTimestamp)
        .slice(0, 100)
        .map((m) => ({ id: m.id, name: str(m.displayName, 64), avatar: m.displayAvatarURL({ size: 64, extension: 'png' }), since: m.premiumSince.toISOString() }));
    // Discord's feature flags for the boost-paid extras, so the page can say which are switched on.
    const features = (guild.features ?? []).filter((f) => /^(GUILD_TAGS|ENHANCED_ROLE_COLORS|GUILD_TAGS_BADGE_PACK|VANITY_URL|ANIMATED_BANNER|ANIMATED_ICON|BANNER|ROLE_ICONS)$/.test(f));
    return { boosts: guild.premiumSubscriptionCount ?? 0, tier: guild.premiumTier ?? 0, boosters: list, known: guild.members.cache.size, total: guild.memberCount, features };
}
