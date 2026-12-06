/**
 * Two dashboard editors for how things look (hesis sent another bot's welcome card designer and its custom bot
 * profile page, 2026-11-26):
 *
 *   guilds/:id/greetcard            GET ?kind=   the picture card on welcome, goodbye or boost messages
 *                                   PUT          { kind, card } saves it
 *   guilds/:id/greetcard/preview    POST         { kind, card } draws it with the person's own picture: { image }
 *   guilds/:id/botprofile           GET          how bounty looks in this server
 *                                   POST         { op: nick | bio | pronouns | colour | reset, … }
 *   guilds/:id/botprofile/upload    POST         { op: avatar | banner, image: data URI } (the one path with a big body)
 *
 * The card is drawn by core/welcomecard.js, the same code the greeting uses, so the preview is the real thing.
 * Colours, the background, the font and the shade are the `greet.cardstyle` extra, as they are with
 * `,welcome card color`; the title and the two switches are free.
 *
 * The bot profile is Discord's per-server profile for a bot (PATCH /guilds/:id/members/@me), done the way
 * `/botprofile` does it (modules/utility/commands/botprofile.js), whose name colour code is reused as it is.
 * Its status and activity are one for every server, set by bounty itself, so they are not here.
 */
import { PermissionFlagsBits as P, Routes, DiscordAPIError } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { consume } from '../../core/cache.js';
import { loadImage } from '../../core/canvaskit.js';
import { extraLocked } from '../../core/extras.js';
import { isPremiumGuild } from '../../core/premium.js';
import { CARD_FONTS, renderGreetCard } from '../../core/welcomecard.js';
import { GreetingEngine, cardStyle } from '../greetings/engine.js';
import { COLOUR_ROLE_NAMES, HOLOGRAPHIC, PRESETS, setNameColour } from '../utility/commands/botprofile.js';
import { SettingsError, imageFrom } from './serversettings.js';

export { SettingsError };
const KINDS = ['welcome', 'goodbye', 'boost'];
const HEX = /^#?([0-9a-f]{6})$/i;
const hexOut = (n) => (n == null ? null : `#${Number(n).toString(16).padStart(6, '0')}`);

/* ------------------------------------------------------------------ the picture card */

const DEFAULT_CARD = { enabled: false, color: null, background: null, overlay: 80, font: 'sans', textColor: null, title: null, showCount: true, showIcon: true };
/** The Premium part of a card: what differs from the default look. */
const STYLE_KEYS = ['color', 'background', 'overlay', 'font', 'textColor'];
const fill = (card) => ({ ...DEFAULT_CARD, ...(card ?? {}) });

function kindOf(v) {
    const k = String(v ?? 'welcome');
    if (!KINDS.includes(k))
        throw new SettingsError('Pick welcome, goodbye or boost.');
    return k;
}

/** Checks a card from the page. Returns the clean card; throws SettingsError with what is wrong. */
function cleanCard(raw) {
    const c = raw ?? {};
    const out = { ...DEFAULT_CARD };
    out.enabled = c.enabled === true;
    if (c.color != null && c.color !== '') {
        const m = HEX.exec(String(c.color));
        if (!m) throw new SettingsError('The accent colour must look like #c182a2.');
        out.color = `#${m[1].toLowerCase()}`;
    }
    if (c.textColor != null && c.textColor !== '') {
        const m = HEX.exec(String(c.textColor));
        if (!m) throw new SettingsError('The text colour must look like #ffffff.');
        out.textColor = `#${m[1].toLowerCase()}`;
    }
    if (c.background != null && c.background !== '') {
        let u;
        try { u = new URL(String(c.background)); } catch { throw new SettingsError('The background must be a full link starting with https://.'); }
        if (u.protocol !== 'https:') throw new SettingsError('The background must start with https://.');
        out.background = u.href.slice(0, 500);
    }
    const overlay = Number(c.overlay ?? 80);
    if (!Number.isInteger(overlay) || overlay < 0 || overlay > 100)
        throw new SettingsError('The shade must be between 0 and 100.');
    out.overlay = overlay;
    const font = String(c.font ?? 'sans');
    if (!CARD_FONTS[font])
        throw new SettingsError('Pick one of the fonts listed.');
    out.font = font;
    const title = String(c.title ?? '').replace(/\s+/g, ' ').trim();
    if (title.length > 40)
        throw new SettingsError('The title can be 40 characters at most.');
    out.title = title || null;
    out.showCount = c.showCount !== false;
    out.showIcon = c.showIcon !== false;
    return out;
}
const styled = (card) => STYLE_KEYS.some((k) => card[k] !== DEFAULT_CARD[k]);

async function cardLocked(guildId) {
    return extraLocked('greet.cardstyle') && !(await isPremiumGuild(guildId));
}

async function readCard(guild, kind) {
    const [row] = await db.select({ imageCard: schema.greetConfigs.imageCard }).from(schema.greetConfigs)
        .where(and(eq(schema.greetConfigs.guildId, guild.id), eq(schema.greetConfigs.kind, kind))).limit(1);
    return fill(row?.imageCard);
}

export async function greetCard(client, guild, { method, sub, body, query, viewerId }) {
    if (sub === 'greetcard' && method === 'GET') {
        const kind = kindOf(query.get('kind'));
        return {
            kind, card: await readCard(guild, kind), locked: await cardLocked(guild.id),
            fonts: Object.entries(CARD_FONTS).map(([id, [label]]) => ({ id, label })),
        };
    }
    if (sub === 'greetcard' && method === 'PUT') {
        const kind = kindOf(body?.kind);
        const card = cleanCard(body?.card);
        const before = await readCard(guild, kind);
        // Without the extra, a style can stay as it was but not be changed.
        if (await cardLocked(guild.id) && STYLE_KEYS.some((k) => card[k] !== before[k] && card[k] !== DEFAULT_CARD[k]))
            throw new SettingsError('Colours, the background, the font and the shade are a Premium extra here. The title and the switches are free.', 402);
        await db.insert(schema.guilds).values({ id: guild.id }).onConflictDoNothing();
        await db.insert(schema.greetConfigs).values({ guildId: guild.id, kind, imageCard: card })
            .onConflictDoUpdate({ target: [schema.greetConfigs.guildId, schema.greetConfigs.kind], set: { imageCard: card, updatedAt: new Date() } });
        await GreetingEngine.invalidate(guild.id, kind);
        return { kind, card, locked: await cardLocked(guild.id), fonts: Object.entries(CARD_FONTS).map(([id, [label]]) => ({ id, label })) };
    }
    if (sub === 'greetcard/preview' && method === 'POST') {
        const kind = kindOf(body?.kind);
        const card = cleanCard({ ...body?.card, enabled: true });
        // A picture a second at most for one person, so a slider being dragged can't keep the bot drawing.
        const gate = await consume(`bounty:dash:cardpreview:${viewerId}`, 40, 60_000);
        if (gate.limited)
            throw new SettingsError('That is a lot of previews. Wait a few seconds.', 429);
        const member = await guild.members.fetch(viewerId).catch(() => null);
        const user = member?.user ?? await client.users.fetch(viewerId).catch(() => null);
        const avatarUrl = member?.displayAvatarURL?.({ extension: 'png', size: 256 }) ?? user?.displayAvatarURL?.({ extension: 'png', size: 256 }) ?? null;
        const iconUrl = guild.iconURL?.({ extension: 'png', size: 256 }) ?? null;
        const bannerUrl = card.background || guild.bannerURL?.({ extension: 'png', size: 1024 }) || null;
        const [avatar, guildIcon, banner] = await Promise.all([loadImage(avatarUrl), iconUrl ? loadImage(iconUrl) : null, bannerUrl ? loadImage(bannerUrl) : null]);
        const png = await renderGreetCard({
            kind, avatar, guildIcon, banner, guildName: guild.name,
            displayName: member?.displayName ?? user?.globalName ?? user?.username ?? 'you', username: user?.username ?? 'you',
            count: kind === 'boost' ? guild.premiumSubscriptionCount ?? 0 : guild.memberCount, accent: card.color || '#9da0a7', style: cardStyle(card),
        });
        return { image: `data:image/png;base64,${Buffer.from(png).toString('base64')}`, backgroundLoaded: card.background ? Boolean(banner) : null, styled: styled(card) };
    }
    return undefined;
}

/* ------------------------------------------------------------------ bounty's profile here */

const MAX_NICK = 32, MAX_BIO = 190, MAX_PRONOUNS = 40, PICTURE_MAX = 1_000_000;
const cdn = (guild, client, kind, hash) => (hash ? `https://cdn.discordapp.com/guilds/${guild.id}/users/${client.user.id}/${kind}/${hash}.${hash.startsWith('a_') ? 'gif' : 'png'}?size=512` : null);
const colourRole = (me) => me?.roles.cache.find((r) => COLOUR_ROLE_NAMES.includes(r.name) && !r.managed) ?? null;

async function patchMe(client, guild, body, reason) {
    try {
        return await client.rest.patch(Routes.guildMember(guild.id, '@me'), { body, reason });
    }
    catch (err) {
        if (err instanceof DiscordAPIError) {
            if (err.status === 429)
                throw new SettingsError('Discord says that was changed too recently. Wait a bit and try again.', 429);
            if (err.status === 403)
                throw new SettingsError('Discord won\'t let rival change that here. For the nickname it needs Change Nickname.', 403);
            throw new SettingsError(`Discord refused it: ${String(err.message).slice(0, 150)}`);
        }
        throw err;
    }
}

async function readProfile(client, guild) {
    const me = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
    const data = await client.rest.get(Routes.guildMember(guild.id, '@me')).catch(() => null);
    const role = colourRole(me);
    const roleColours = role ? (role.colors ?? { primaryColor: role.color, secondaryColor: null, tertiaryColor: null }) : null;
    // A coloured role above "bounty colour" (often bounty's own) shows instead.
    const top = me?.roles.cache.filter((r) => r.color && r.id !== role?.id).sort((a, b) => b.position - a.position).first() ?? null;
    const overriding = top && (!role || top.position > role.position) ? { name: top.name, colour: hexOut(top.color) } : null;
    const perms = me?.permissions;
    return {
        me: {
            id: client.user.id, username: client.user.username, name: client.user.globalName ?? client.user.username,
            avatar: client.user.displayAvatarURL({ extension: 'png', size: 256 }), banner: client.user.bannerURL?.({ extension: 'png', size: 1024 }) ?? null,
        },
        here: {
            nick: data?.nick ?? me?.nickname ?? null, avatar: cdn(guild, client, 'avatars', data?.avatar), banner: cdn(guild, client, 'banners', data?.banner),
            bio: data?.bio ?? null, pronouns: data?.pronouns ?? null,
        },
        colour: roleColours ? { primary: hexOut(roleColours.primaryColor), secondary: hexOut(roleColours.secondaryColor), tertiary: hexOut(roleColours.tertiaryColor) } : null,
        overriding,
        gradients: Boolean(guild.features?.includes('ENHANCED_ROLE_COLORS')),
        presets: [{ id: 'holographic', colours: [HOLOGRAPHIC.primary_color, HOLOGRAPHIC.secondary_color, HOLOGRAPHIC.tertiary_color].map(hexOut) },
            ...Object.entries(PRESETS).map(([id, c]) => ({ id, colours: c.map(hexOut) }))],
        can: { nick: Boolean(perms?.has(P.ChangeNickname)), roles: Boolean(perms?.has(P.ManageRoles)) },
        limits: { nick: MAX_NICK, bio: MAX_BIO, pronouns: MAX_PRONOUNS, picture: PICTURE_MAX },
    };
}

export const PROFILE_UPLOADS = ['avatar', 'banner'];

export async function botProfile(client, guild, { method, sub, body, actor }) {
    if (sub === 'botprofile' && method === 'GET')
        return readProfile(client, guild);
    if (method !== 'POST' || (sub !== 'botprofile' && sub !== 'botprofile/upload'))
        return undefined;
    const op = String(body?.op ?? '');
    if ((sub === 'botprofile/upload') !== PROFILE_UPLOADS.includes(op))
        throw new SettingsError('That change goes to the other address.');
    const reason = `Dashboard · ${actor}`;
    const text = (v, max, label) => {
        const t = String(v ?? '').trim();
        if (t.length > max) throw new SettingsError(`${label} can be ${max} characters at most.`);
        return t;
    };
    let note = null;
    switch (op) {
        case 'nick': {
            const nick = text(body.nick, MAX_NICK, 'The nickname');
            await patchMe(client, guild, { nick: nick || null }, `Bot nickname ${nick ? 'set' : 'reset'} · ${reason}`);
            break;
        }
        case 'bio': {
            const bio = text(body.bio, MAX_BIO, 'The bio');
            await patchMe(client, guild, { bio: bio || null }, `Bot bio ${bio ? 'set' : 'reset'} · ${reason}`);
            break;
        }
        case 'pronouns': {
            const pronouns = text(body.pronouns, MAX_PRONOUNS, 'Pronouns');
            const member = await patchMe(client, guild, { pronouns: pronouns || null }, `Bot pronouns ${pronouns ? 'set' : 'reset'} · ${reason}`);
            // Discord documents pronouns for people, not bots: say so when it didn't keep them.
            if (pronouns && member?.pronouns !== pronouns)
                note = 'Discord took the request but did not confirm the pronouns. It may not show them on a bot.';
            break;
        }
        case 'avatar':
        case 'banner': {
            if (body.image == null || body.image === '') {
                await patchMe(client, guild, { [op]: null }, `Bot ${op} reset · ${reason}`);
                break;
            }
            const buf = imageFrom(body.image, PICTURE_MAX);
            const kind = buf[0] === 0x89 ? 'png' : buf[0] === 0xff ? 'jpeg' : buf.subarray(0, 3).toString() === 'GIF' ? 'gif' : 'webp';
            await patchMe(client, guild, { [op]: `data:image/${kind};base64,${buf.toString('base64')}` }, `Bot ${op} set · ${reason}`);
            break;
        }
        case 'colour': {
            const me = guild.members.me ?? await guild.members.fetchMe();
            if (body.clear) {
                const role = colourRole(me);
                if (role) await role.delete(`Bot name colour reset · ${reason}`).catch(() => { throw new SettingsError('rival could not remove its colour role. It needs Manage Roles.', 403); });
                break;
            }
            if (!me.permissions.has(P.ManageRoles))
                throw new SettingsError('rival colours its name with a role, so it needs Manage Roles.', 403);
            const env = { guild, me, actor: `Dashboard · ${actor}`, premium: () => isPremiumGuild(guild.id) };
            try {
                note = await setNameColour(env, String(body.colour ?? ''), body.colour2 ? String(body.colour2) : undefined);
            }
            catch (err) {
                throw new SettingsError(String(err?.message ?? 'That colour did not work.'));
            }
            break;
        }
        case 'reset': {
            await patchMe(client, guild, { nick: null, avatar: null, banner: null, bio: null }, `Bot profile reset · ${reason}`);
            await patchMe(client, guild, { pronouns: null }, `Bot profile reset · ${reason}`).catch(() => null);
            const role = colourRole(guild.members.me);
            if (role) await role.delete(`Bot profile reset · ${reason}`).catch(() => null);
            break;
        }
        default:
            throw new SettingsError('Unknown change.', 404);
    }
    // Discord's own answer can trail by a moment; the member is read again for the page.
    await guild.members.fetchMe({ force: true }).catch(() => null);
    return { ...(await readProfile(client, guild)), note: note ? String(note).replace(/-# /g, '').replace(/\*\*/g, '').split('\n')[0] : null };
}

