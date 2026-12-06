/**
 * Dashboard API server (the website is hosted separately).
 *
 * Runs inside the bot process so the dashboard reads the same database, the
 * same caches and the live gateway view of every server. It serves:
 *
 *   /api/public/stats   users, communities and the community wall
 *   /api/public/leaderboards   every bounty-wide leaderboard and the arcade's numbers (rival.cx/leaderboards)
 *   /api/auth/...       Discord login (OAuth2), plus a localhost-only dev login
 *   /api/guilds/...     per-server overview, settings and actions
 *
 * Turned on by DASHBOARD_PORT (npm run local sets it to 4173), or by SERVER_PORT on a panel host, which wins.
 *
 * Login needs DISCORD_CLIENT_SECRET from the developer portal, and the
 * redirect `${API_URL}/api/auth/callback` added under OAuth2 → Redirects
 * (API_URL is PUBLIC_URL unless set separately, see "site and API addresses").
 * Without a secret, only the developer login works, and only when the bot
 * runs locally (LOCAL_DEV) and the request comes from this machine.
 *
 * The website lives on its own host and calls this server as its API (website
 * at https://rival.cx, API at https://api.rival.cx). Set PUBLIC_URL, and
 * API_URL if the addresses differ; the "site and API addresses" section below
 * sets up CORS and cookies from those.
 */
import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { db, schema, invalidateGuild } from '../../db/index.js';
import * as shopCmd from '../utility/commands/shop.js';
import { refreshCardStyle } from '../utility/cardstyle-store.js';
import { consume, forget, key, redis } from '../../core/cache.js';
import { createSiteVerifier } from './sitesig.js';
import { botwideStats } from '../stats/botwide.js';
import { logger } from '../../core/logger.js';
import { brandLogoUrl } from '../../core/branding.js';
import { postInterface } from '../voicemaster/interface.js';
import { collections, DashError } from './collections.js';
import { homeGuildId, noteMember } from '../../core/gate.js';
import { cleanLayout, LayoutError } from '../../core/layout.js';
import * as assistant from './assistant.js';
import { banMember, kickMember, ListError, memberCard, memberList, setRoles, timeoutMember, untimeoutMember } from './memberlist.js';
import * as premium from '../../core/premium.js';
import * as joinPing from '../greetings/joinping.js';
import { createCheckout, createPortal, handleEvent, StripeError, stripeKey, stripeReady, verifySignature, webhookReady } from '../premium/stripe.js';
import { RULES as ANTINUKE_RULE_LIST } from '../moderation/antinuke/config.js';

const SESSION_COOKIE = 'bounty_session';
const STATE_COOKIE = 'bounty_oauth_state';
const SESSION_TTL = 7 * 24 * 3600_000;
const API = 'https://discord.com/api/v10';

/* ================================================================ helpers */

/**
 * Sent with every page and API reply. Scripts only from this site, no framing,
 * no plugins; images may be any https link because previews show whatever
 * image a server owner typed. Netlify sends the same set (site/netlify.toml).
 */
const SECURITY_HEADERS = {
    'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://api.fontshare.com https://cdnjs.cloudflare.com; font-src 'self' data: https://cdn.fontshare.com https://api.fontshare.com https://cdnjs.cloudflare.com; img-src 'self' data: blob: https:; connect-src 'self' https://discord.com; media-src 'self' https:; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    'x-permitted-cross-domain-policies': 'none',
};
class HttpError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}
const send = (res, status, body, headers = {}) => {
    const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
    res.writeHead(status, {
        'content-type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        ...SECURITY_HEADERS,
        ...headers,
    });
    res.end(isJson ? JSON.stringify(body) : body);
};
const redirect = (res, location, headers = {}) => { res.writeHead(302, { location, 'cache-control': 'no-store', ...SECURITY_HEADERS, ...headers }); res.end(); };
function cookies(req) {
    const out = {};
    for (const part of (req.headers.cookie ?? '').split(';')) {
        const i = part.indexOf('=');
        if (i > 0)
            out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
}

/* ====================================================== site and API addresses */

/**
 *   PUBLIC_URL       the website people visit, like https://rival.cx
 *   API_URL          where this server answers, when that is not the website's own
 *                    address (https://api.rival.cx). Defaults to PUBLIC_URL, which
 *                    is right when the bot serves the site or a proxy forwards /api.
 *   WEB_ORIGINS      more website origins allowed to call the API (comma separated)
 *   COOKIE_SAMESITE  lax | none | strict. Picked from the two addresses if not set:
 *                    Lax when they share a registrable domain, None (and Secure) when not.
 *
 * Discord sends people back to `${API_URL}/api/auth/callback`; the login cookie
 * belongs to the API address; and after login they are sent on to PUBLIC_URL.
 */
const trimUrl = (u) => String(u ?? '').trim().replace(/\/+$/, '');
const originOf = (u) => { try { return new URL(u).origin; } catch { return ''; } };
const registrable = (host) => host.split('.').slice(-2).join('.');
let siteMemo = null;
function site() {
    if (siteMemo)
        return siteMemo;
    const publicUrl = trimUrl(process.env.PUBLIC_URL) || `http://localhost:${process.env.DASHBOARD_PORT ?? process.env.PORT}`;
    const apiUrl = trimUrl(process.env.API_URL) || publicUrl;
    const webOrigin = originOf(publicUrl);
    const apiOrigin = originOf(apiUrl);
    // The website and the API are different origins: pages must call across, with cookies.
    const split = Boolean(webOrigin && apiOrigin && webOrigin !== apiOrigin);
    const allowed = new Set([webOrigin, ...String(process.env.WEB_ORIGINS ?? '').split(',').map((o) => originOf(o.trim()))].filter(Boolean));
    const sameDomain = !split || registrable(new URL(webOrigin).hostname) === registrable(new URL(apiOrigin).hostname);
    const secure = apiUrl.startsWith('https://');
    let sameSite = String(process.env.COOKIE_SAMESITE ?? '').toLowerCase();
    if (!['lax', 'none', 'strict'].includes(sameSite))
        sameSite = sameDomain ? 'lax' : 'none';
    // Browsers drop SameSite=None cookies that are not Secure, so over plain http fall back to Lax.
    if (sameSite === 'none' && !secure) {
        logger.warn({ apiUrl }, 'COOKIE_SAMESITE=none needs an https API_URL; using Lax, so login will not carry across different domains');
        sameSite = 'lax';
    }
    siteMemo = {
        publicUrl, apiUrl, webOrigin, apiOrigin, split, allowed, secure,
        sameSite: sameSite[0].toUpperCase() + sameSite.slice(1),
        // Where people are sent after login: the website, or nothing (a path) when it is this same server.
        webBase: split ? webOrigin : '',
    };
    return siteMemo;
}
/**
 * CORS for the website's own pages. Credentials are only ever allowed to an exact
 * origin from the list above, never `*`, and `Vary: Origin` keeps caches honest.
 * Returns true when the request came from an allowed origin.
 */
function applyCors(req, res) {
    const origin = req.headers.origin;
    res.setHeader('vary', 'Origin');
    if (!origin || !site().allowed.has(origin))
        return false;
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('access-control-allow-credentials', 'true');
    return true;
}
const secureFlag = () => (site().secure || site().sameSite === 'None' ? '; Secure' : '');
const setCookie = (name, value, maxAgeSec) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=${site().sameSite}; Max-Age=${maxAgeSec}${secureFlag()}`;
/** The request body as bytes, up to `max`. */
async function readBytes(req, max) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > max)
            throw new HttpError(413, 'That request is too large.');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}
async function readJson(req) {
    // A request signed by the website had its body read already, to check the signature (siteSession).
    const body = req.rawBody ?? await readBytes(req, 100_000);
    if (!body.length)
        return {};
    try {
        return JSON.parse(body.toString('utf8'));
    }
    catch {
        throw new HttpError(400, 'That was not valid JSON.');
    }
}
/** The exact bytes Stripe signed; parsing first would break the signature. */
async function readRaw(req, max = 1_000_000) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > max)
            throw new HttpError(413, 'That request is too large.');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
}
const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
const safeEqual = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const iconUrl = (guild, size = 128) => guild.iconURL?.({ size, extension: 'png' }) ?? null;

/* ================================================================ sessions */

/**
 * token → { user, accessToken, expires, dev }
 *
 * Kept in Redis so a restart or a redeploy does not log everyone out, with a
 * copy in memory so most requests never touch Redis. Only a hash of the token
 * is stored: a leaked Redis dump cannot be replayed as someone's login.
 */
const sessions = new Map();
const sessionKey = (token) => `bounty:dash:session:${createHash('sha256').update(token).digest('hex')}`;
setInterval(() => {
    const now = Date.now();
    for (const [token, s] of sessions)
        if (s.expires < now)
            sessions.delete(token);
}, 3600_000).unref();
/**
 * The website (rival.cx) logs people in itself and calls this API from its server, signing each
 * request with DASHBOARD_SHARED_SECRET (the same value as BOT_API_SECRET on the website). The
 * signature covers the person, the time, a one-time code, the method, the path and the body, so a
 * copy of one request cannot be turned into another or sent twice (sitesig.js has the details).
 * A valid signature counts as that person being logged in. What they may change is still checked
 * here: requireGuild() asks Discord whether they really have Manage Server.
 */
/** The website's Spotify searches: answers by query, and when the last minute's new ones were made. */
const spotifySearches = new Map();
const spotifySearchTimes = [];
/** Who the website signs as when it saves a rating for someone without a Discord login. Not a real account (no Discord ID starts with 1 and sixteen zeros). */
const RATER_SIGNER = '10000000000000000';
const SIG2_SEEN = 'bounty:dash:sig2-seen';
const sigState = { v2Seen: false };
const verifySite = createSiteVerifier({
    secret: () => process.env.DASHBOARD_SHARED_SECRET?.trim(),
    state: sigState,
    // Remembered across restarts: once the website signs whole requests, the older signature stays refused.
    onFirstV2: () => {
        void (async () => { await redis.set(SIG2_SEEN, '1'); })().catch(() => undefined);
        logger.info('the website signs whole requests now; the older signature is refused from here on');
    },
});
/**
 * Who the website says this request is for, or null. Checked once per request and remembered on it:
 * the one-time code would (rightly) fail a second check, and the body can only be read once.
 */
async function siteSession(req) {
    if (req.siteChecked)
        return req.site;
    req.siteChecked = true;
    req.site = null;
    if (!req.headers['x-bounty-user'])
        return null;
    const method = req.method ?? 'GET';
    // The body is part of what was signed, so it is read here and handed to readJson() later.
    // Stripe's webhook is signed by Stripe over its own raw body and is left alone.
    if (req.headers['x-bounty-sig2'] && method !== 'GET' && method !== 'HEAD' && !String(req.url ?? '').startsWith('/api/stripe/'))
        // Server Settings pictures (emoji, stickers, the server's picture) come as data: addresses, so that one path may be bigger.
        req.rawBody = await readBytes(req, /^\/api\/guilds\/\d{17,20}\/(?:server|botprofile)\/upload(?:\?|$)/.test(String(req.url ?? '')) ? 1_400_000 : 100_000);
    const ok = verifySite({ headers: req.headers, method, target: req.url ?? '/', body: req.rawBody });
    if (ok) {
        req.site = { user: { id: ok.user, name: ok.name || ok.user, username: ok.name || ok.user, avatar: null }, site: true, expires: Date.now() + 60_000 };
        // The website reached bounty, signed: the link in sitelink.js has nothing to warn about.
        void import('./sitelink.js').then((m) => m.siteReached()).catch(() => undefined);
    }
    return req.site;
}
async function sessionOf(req) {
    const signed = await siteSession(req);
    if (signed)
        return signed;
    const token = cookies(req)[SESSION_COOKIE];
    if (!token || token.length > 100)
        return null;
    let s = sessions.get(token);
    if (!s) {
        const raw = await redis.get(sessionKey(token)).catch(() => null);
        if (raw) {
            try { s = JSON.parse(raw); } catch { s = null; }
            if (s)
                sessions.set(token, s);
        }
    }
    if (!s || s.expires < Date.now())
        return null;
    return s;
}
async function startSession(res, data) {
    const token = randomBytes(32).toString('base64url');
    const session = { ...data, expires: Date.now() + SESSION_TTL };
    sessions.set(token, session);
    await redis.set(sessionKey(token), JSON.stringify({ user: session.user, accessToken: session.accessToken, dev: session.dev, expires: session.expires }), 'EX', SESSION_TTL / 1000).catch(() => undefined);
    return setCookie(SESSION_COOKIE, token, SESSION_TTL / 1000);
}
async function endSession(token) {
    sessions.delete(token);
    await redis.del(sessionKey(token)).catch(() => undefined);
}

/* ============================================================ permissions */

const MANAGE = PermissionFlagsBits.ManageGuild | PermissionFlagsBits.Administrator;
/** Guilds from the user's own OAuth token, refreshed at most once a minute. */
async function oauthGuilds(session) {
    if (session.dev)
        return null;
    if (session.oauthGuilds && Date.now() - session.oauthGuildsAt < 60_000)
        return session.oauthGuilds;
    const r = await fetch(`${API}/users/@me/guilds`, { headers: { authorization: `Bearer ${session.accessToken}` } });
    if (!r.ok) {
        if (session.oauthGuilds)
            return session.oauthGuilds;
        throw new HttpError(401, 'Your Discord login expired. Log in again.');
    }
    session.oauthGuilds = await r.json();
    session.oauthGuildsAt = Date.now();
    return session.oauthGuilds;
}
/**
 * Roles a server's owner has let into the dashboard on top of Manage Server (hesis, 2026-12-03: "make it so owners
 * of servers can enable that their server admins have access to the server on the dashboard too";
 * `customise dashboard`). Read straight from the database so a change works at once.
 */
async function staffRoles(guildId) {
    const [row] = await db.select({ roles: schema.guilds.dashboardRoles }).from(schema.guilds).where(eq(schema.guilds.id, guildId)).limit(1).catch(() => []);
    return Array.isArray(row?.roles) ? row.roles.filter((id) => /^\d{17,20}$/.test(String(id))) : [];
}
/** Owner, Manage Server, or a role the owner let in. */
export async function mayUseDashboard(guild, member) {
    if (!member)
        return false;
    if (guild.ownerId === member.id || member.permissions.has(PermissionFlagsBits.ManageGuild))
        return true;
    const roles = await staffRoles(guild.id);
    return roles.some((id) => member.roles.cache.has(id));
}
/** Every server this person may manage, and whether bounty is already in it. */
async function manageableGuilds(client, session) {
    if (session.dev) {
        return [...client.guilds.cache.values()].map((g) => ({
            id: g.id, name: g.name, icon: iconUrl(g), botIn: true, members: g.memberCount,
        }));
    }
    if (session.site) {
        // Signed in on the website: list the servers bounty is in where this person can manage it.
        const out = [];
        for (const g of client.guilds.cache.values()) {
            const member = g.members.cache.get(session.user.id) ?? null;
            if (g.ownerId === session.user.id || member?.permissions.has(PermissionFlagsBits.ManageGuild))
                out.push({ id: g.id, name: g.name, icon: iconUrl(g), botIn: true, members: g.memberCount });
        }
        // Servers where the owner let one of this person's roles in (only servers that have such roles are asked).
        const seen = new Set(out.map((g) => g.id));
        const staffed = await db.select({ id: schema.guilds.id, roles: schema.guilds.dashboardRoles }).from(schema.guilds)
            .where(sql`jsonb_array_length(${schema.guilds.dashboardRoles}) > 0`).catch(() => []);
        for (const row of staffed) {
            const g = client.guilds.cache.get(row.id);
            if (!g || seen.has(g.id))
                continue;
            const member = g.members.cache.get(session.user.id) ?? await g.members.fetch(session.user.id).catch(() => null);
            if (member && (row.roles ?? []).some((id) => member.roles.cache.has(String(id))))
                out.push({ id: g.id, name: g.name, icon: iconUrl(g), botIn: true, members: g.memberCount, staff: true });
        }
        return out.sort((a, b) => a.name.localeCompare(b.name));
    }
    const list = await oauthGuilds(session);
    return list
        .filter((g) => g.owner || (BigInt(g.permissions) & MANAGE) !== 0n)
        .map((g) => {
        const live = client.guilds.cache.get(g.id);
        return {
            id: g.id, name: g.name, botIn: Boolean(live), members: live?.memberCount ?? null,
            icon: live ? iconUrl(live) : g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=128` : null,
        };
    })
        .sort((a, b) => Number(b.botIn) - Number(a.botIn) || a.name.localeCompare(b.name));
}
/**
 * The final say on access comes from the bot's own view of the server, not
 * from the login token: the member must still be there and still hold
 * Manage Server right now.
 */
async function requireGuild(client, session, guildId) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild)
        throw new HttpError(404, 'rival is not in that server.');
    if (session.dev)
        return guild;
    const member = await guild.members.fetch(session.user.id).catch(() => null);
    if (!await mayUseDashboard(guild, member))
        throw new HttpError(403, 'You need Manage Server there, or a role the owner let into the dashboard, to change rival.');
    return guild;
}

/* ============================================================ embeds */

/**
 * Messages from the website's embed builder. Everything is rebuilt from known
 * keys with Discord's own limits, so nothing the browser sends reaches Discord
 * unchecked.
 */
const embedText = (value, max) => (typeof value === 'string' && value.trim() ? value.slice(0, max) : undefined);
const embedLink = (value) => (typeof value === 'string' && /^https?:\/\/\S+$/i.test(value) ? value.slice(0, 2048) : undefined);
function cleanEmbed(e, n) {
    if (!e || typeof e !== 'object')
        throw new HttpError(400, `Embed ${n} is not valid.`);
    const fields = Array.isArray(e.fields) ? e.fields.slice(0, 25) : [];
    const out = {
        title: embedText(e.title, 256),
        url: embedLink(e.url),
        description: embedText(e.description, 4096),
        color: Number.isInteger(e.color) && e.color >= 0 && e.color <= 0xffffff ? e.color : undefined,
        timestamp: typeof e.timestamp === 'string' && !Number.isNaN(Date.parse(e.timestamp)) ? new Date(e.timestamp).toISOString() : undefined,
        author: embedText(e.author?.name, 256) ? { name: embedText(e.author.name, 256), url: embedLink(e.author.url), icon_url: embedLink(e.author.icon_url) } : undefined,
        footer: embedText(e.footer?.text, 2048) ? { text: embedText(e.footer.text, 2048), icon_url: embedLink(e.footer.icon_url) } : undefined,
        image: embedLink(e.image?.url) ? { url: embedLink(e.image.url) } : undefined,
        thumbnail: embedLink(e.thumbnail?.url) ? { url: embedLink(e.thumbnail.url) } : undefined,
        fields: fields.length ? fields.map((f, i) => {
            const name = embedText(f?.name, 256);
            const value = embedText(f?.value, 1024);
            if (!name || !value)
                throw new HttpError(400, `Embed ${n}, field ${i + 1} needs a name and a value.`);
            return { name, value, inline: Boolean(f.inline) };
        }) : undefined,
    };
    const clean = JSON.parse(JSON.stringify(out));
    const keys = Object.keys(clean).filter((k) => k !== 'color' && k !== 'timestamp' && k !== 'url');
    if (!keys.length)
        throw new HttpError(400, `Embed ${n} is empty.`);
    return clean;
}
function cleanButtons(list) {
    const buttons = Array.isArray(list) ? list : [];
    if (buttons.length > 5)
        throw new HttpError(400, 'Five link buttons is the limit.');
    return buttons.map((b, i) => {
        const label = embedText(b?.label, 80);
        const url = embedLink(b?.url);
        if (!label || !url)
            throw new HttpError(400, `Button ${i + 1} needs text and an https link.`);
        return { label, url };
    });
}
/** A whole message: text, up to ten embeds and a row of link buttons. */
function cleanMessage(body) {
    if (typeof body.content === 'string' && body.content.length > 2000)
        throw new HttpError(400, 'The message text is over 2000 characters.');
    const content = embedText(body.content, 2000);
    const raw = Array.isArray(body.embeds) ? body.embeds : [];
    if (raw.length > 10)
        throw new HttpError(400, 'Ten embeds is the most one message can hold.');
    const embeds = raw.map((e, i) => cleanEmbed(e, i + 1));
    const total = embeds.reduce((sum, e) => sum + (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.author?.name.length ?? 0)
        + (e.footer?.text.length ?? 0) + (e.fields ?? []).reduce((s, f) => s + f.name.length + f.value.length, 0), 0);
    if (total > 6000)
        throw new HttpError(400, `The embeds hold ${total} characters; Discord allows 6000 across one message.`);
    if (!content && !embeds.length)
        throw new HttpError(400, 'Add some text or an embed first.');
    const buttons = cleanButtons(body.buttons);
    return {
        content, embeds,
        components: buttons.length ? [{ type: 1, components: buttons.map((b) => ({ type: 2, style: 5, label: b.label, url: b.url })) }] : [],
        buttons,
    };
}
/** The same names `embed save` makes in Discord, so `embed load` finds them. */
const embedName = (raw) => String(raw ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);

/* ============================================================ validation */

const ID = /^\d{17,20}$/;
function field(guild, spec, value, name) {
    if (value === null || value === '' || value === undefined) {
        if (spec.required)
            throw new HttpError(400, `${spec.label ?? name} is required.`);
        return spec.type === 'ids' || spec.type === 'words' ? [] : spec.type === 'snippets' ? {} : spec.fallback ?? null;
    }
    switch (spec.type) {
        case 'bool':
            if (typeof value !== 'boolean')
                throw new HttpError(400, `${name} must be on or off.`);
            return value;
        case 'int': {
            const n = Number(value);
            if (!Number.isInteger(n) || n < spec.min || n > spec.max)
                throw new HttpError(400, `${spec.label ?? name} must be a whole number from ${spec.min} to ${spec.max}.`);
            return n;
        }
        case 'text': {
            const s = String(value).trim();
            if (s.length < (spec.min ?? 0) || s.length > spec.max)
                throw new HttpError(400, `${spec.label ?? name} must be ${spec.min ?? 0}–${spec.max} characters.`);
            return s;
        }
        case 'enum':
            if (!spec.values.includes(value))
                throw new HttpError(400, `${name} must be one of ${spec.values.join(', ')}.`);
            return value;
        case 'hex': {
            const s = String(value).replace('#', '').toUpperCase();
            if (!/^[0-9A-F]{6}$/.test(s))
                throw new HttpError(400, 'Colours are six-digit hex, like #B5BAC1.');
            return s;
        }
        case 'channel': {
            const ch = ID.test(String(value)) ? guild.channels.cache.get(String(value)) : null;
            const kinds = spec.kinds ?? [ChannelType.GuildText, ChannelType.GuildAnnouncement];
            if (!ch || !kinds.includes(ch.type))
                throw new HttpError(400, `${spec.label ?? name}: pick a channel from this server.`);
            return ch.id;
        }
        case 'role': {
            const role = ID.test(String(value)) ? guild.roles.cache.get(String(value)) : null;
            if (!role || role.id === guild.id)
                throw new HttpError(400, `${spec.label ?? name}: pick a role from this server.`);
            return role.id;
        }
        case 'ids': {
            if (!Array.isArray(value) || value.length > 100 || !value.every((v) => ID.test(String(v))))
                throw new HttpError(400, `${name} must be a list of IDs.`);
            return [...new Set(value.map(String))];
        }
        case 'strings': {
            if (!Array.isArray(value) || !value.every((v) => spec.values.includes(v)))
                throw new HttpError(400, `${name} has an unknown value.`);
            return [...new Set(value)];
        }
        case 'layout': {
            try {
                return cleanLayout(value);
            }
            catch (err) {
                if (err instanceof LayoutError)
                    throw new HttpError(400, err.message);
                throw err;
            }
        }
        case 'words': {
            // Free-text list: blocked words, allowed domains. Lower case, trimmed, no repeats.
            const max = spec.max ?? 200;
            if (!Array.isArray(value) || value.length > max)
                throw new HttpError(400, `${spec.label ?? name} can hold up to ${max} entries.`);
            const out = [...new Set(value.map((v) => String(v).trim().toLowerCase()).filter(Boolean))];
            for (const w of out) {
                if (w.length > 60)
                    throw new HttpError(400, `${spec.label ?? name}: "${w.slice(0, 20)}…" is longer than 60 characters.`);
                if (spec.domain && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(w))
                    throw new HttpError(400, `${spec.label ?? name}: "${w}" is not a domain, like youtube.com.`);
            }
            return out;
        }
        case 'snippets': {
            // ModMail's saved replies: { name: text }, names one word.
            if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.keys(value).length > 50)
                throw new HttpError(400, 'Saved replies: up to 50.');
            const out = {};
            for (const [k, v] of Object.entries(value)) {
                const name = String(k).toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
                const text = String(v ?? '').trim();
                if (!name || !text || text.length > 2000)
                    throw new HttpError(400, 'Each saved reply needs a one-word name and up to 2000 characters.');
                out[name] = text;
            }
            return out;
        }
        case 'thresholds': {
            if (typeof value !== 'object' || Array.isArray(value))
                throw new HttpError(400, 'Thresholds must be an object.');
            const out = {};
            for (const [rule, n] of Object.entries(value)) {
                if (!ANTINUKE_RULES.includes(rule))
                    throw new HttpError(400, `Unknown antinuke rule ${rule}.`);
                // 0 is kept: it means off (a rule missing from the list gets its default since 5.49.0).
                if (n === null || n === 0) {
                    out[rule] = 0;
                    continue;
                }
                if (!Number.isInteger(n) || n < 1 || n > 50)
                    throw new HttpError(400, 'Thresholds are 1–50 actions.');
                out[rule] = n;
            }
            return out;
        }
    }
    throw new HttpError(500, 'Unknown field type.');
}

/* ============================================================ modules */

const ANTINUKE_RULES = ANTINUKE_RULE_LIST.map((r) => r.id);
const TOGGLE_MODULES = ['Aesthetic', 'Economy', 'Fun', 'Giveaways', 'LastFM', 'Lookups', 'Moderation', 'Roleplay', 'Tickets', 'Utility', 'VoiceMaster'];
const VOICE = [ChannelType.GuildVoice];
const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

/**
 * Each module: the table behind it, the editable fields, which fields a
 * brand-new row needs, and which cache to drop after a save.
 */
const MODULES = {
    general: {
        table: schema.guilds, keyCol: 'id',
        fields: {
            prefix: { type: 'text', min: 1, max: 8, label: 'Prefix' },
            embedColor: { type: 'hex' },
            footerText: { type: 'text', max: 128, label: 'Footer text' },
            timestampStyle: { type: 'enum', values: ['relative', 'short', 'long', 'none'] },
            // Cards (Components V2) or classic embeds for every reply here (core/cardstyle.js).
            cardStyle: { type: 'enum', values: ['cards', 'embeds'] },
            disabledModules: { type: 'strings', values: TOGGLE_MODULES },
            showOnSite: { type: 'bool' },
        },
        // The style and the embed colour are also kept in memory for the message hook.
        invalidate: (id) => Promise.all([invalidateGuild(id), refreshCardStyle(id)]),
    },
    moderation: {
        table: schema.guildModeration,
        fields: {
            jailRoleId: { type: 'role', label: 'Jail role' },
            jailChannelId: { type: 'channel', label: 'Jail channel' },
            muteRoleId: { type: 'role', label: 'Mute role' },
            minAccountAgeDays: { type: 'int', min: 0, max: 365, label: 'Minimum account age' },
            dmOnPunish: { type: 'bool' },
            deleteInvokeMessage: { type: 'bool' },
        },
    },
    antinuke: {
        table: schema.antinukeConfigs,
        fields: {
            enabled: { type: 'bool' },
            thresholds: { type: 'thresholds' },
            punishment: { type: 'enum', values: ['ban', 'kick', 'quarantine', 'strip', 'log'] },
            windowSeconds: { type: 'int', min: 5, max: 600, label: 'Window' },
            whitelistIds: { type: 'ids' },
            logChannelId: { type: 'channel', label: 'Log channel' },
            pingRoleId: { type: 'role', label: 'Ping role' },
            // The nuke shield (modules/moderation/antinuke). Trusted admins are not here: only the owner sets them, in Discord.
            shield: { type: 'bool' },
            autoRestore: { type: 'bool' },
            pingLimit: { type: 'int', min: 3, max: 50, label: '@everyone pings' },
        },
        invalidate: (id) => forget(`bounty:antinuke:cfg:${id}`),
    },
    honeypot: {
        table: schema.honeypotConfigs,
        fields: {
            channelId: { type: 'channel', required: true, label: 'Trap channel' },
            enabled: { type: 'bool' },
            action: { type: 'enum', values: ['ban', 'kick', 'timeout'] },
            deleteMessage: { type: 'bool' },
            minAccountAgeDays: { type: 'int', min: 0, max: 365, label: 'Account age' },
            logChannelId: { type: 'channel', label: 'Log channel' },
        },
        invalidate: (id) => forget(`bounty:honeypot:${id}`),
    },
    automod: {
        table: schema.automodConfigs,
        fields: {
            enabled: { type: 'bool' },
            invites: { type: 'bool' },
            links: { type: 'bool' },
            allowedDomains: { type: 'words', domain: true, max: 100, label: 'Allowed websites' },
            words: { type: 'words', max: premium.LIMITS.automodWords.premium, label: 'Blocked words' },
            maxMentions: { type: 'int', min: 0, max: 50, label: 'Mention limit' },
            capsPercent: { type: 'int', min: 0, max: 100, label: 'Caps limit' },
            spamMessages: { type: 'int', min: 0, max: 30, label: 'Spam messages' },
            spamSeconds: { type: 'int', min: 2, max: 60, label: 'Spam window' },
            minAccountAgeDays: { type: 'int', min: 0, max: 365, label: 'New account filter', premium: true },
            maxEmojis: { type: 'int', min: 0, max: 100, label: 'Emoji limit', premium: true },
            maxLines: { type: 'int', min: 0, max: 100, label: 'Line limit', premium: true },
            action: { type: 'enum', values: ['delete', 'warn', 'timeout'] },
            timeoutMinutes: { type: 'int', min: 1, max: 10080, label: 'Timeout length' },
            exemptRoleIds: { type: 'ids' },
            exemptChannelIds: { type: 'ids' },
            logChannelId: { type: 'channel', label: 'Log channel' },
        },
        invalidate: (id) => forget(`bounty:automod:${id}`),
        check: async (guild, patch) => {
            const max = await premium.limit(guild.id, 'automodWords');
            if (patch.words && patch.words.length > max)
                throw new HttpError(402, `Free servers can block up to ${max} words. Premium raises it to ${premium.LIMITS.automodWords.premium}.`);
        },
    },
    verification: {
        table: schema.verificationConfigs, noCreate: 'Run /verification setup in your server first; it posts the verify panel.',
        fields: {
            roleId: { type: 'role', required: true, label: 'Verified role' },
            title: { type: 'text', min: 1, max: 256, label: 'Title' },
            description: { type: 'text', max: 2000, label: 'Description' },
            buttonLabel: { type: 'text', min: 1, max: 64, label: 'Button label' },
            minAccountAgeDays: { type: 'int', min: 0, max: 365, label: 'Account age' },
            logChannelId: { type: 'channel', label: 'Log channel' },
        },
    },
    voicemaster: {
        table: schema.vmConfigs, noCreate: 'Set VoiceMaster up first with the button above.',
        fields: {
            nameTemplate: { type: 'text', min: 1, max: 64, label: 'Channel name' },
            defaultLimit: { type: 'int', min: 0, max: 99, label: 'User limit' },
            defaultBitrate: { type: 'int', min: 8000, max: 384000, label: 'Bitrate' },
            emptyGraceSeconds: { type: 'int', min: 0, max: 120, label: 'Grace period' },
            autoTransferOwner: { type: 'bool' },
            persistUserSettings: { type: 'bool' },
            enabled: { type: 'bool' },
        },
        invalidate: (id) => forget(key.vmConfig(id)),
    },
    starboard: {
        table: schema.starboardConfigs,
        fields: {
            channelId: { type: 'channel', required: true, label: 'Starboard channel' },
            emoji: { type: 'text', min: 1, max: 64, label: 'Emoji' },
            threshold: { type: 'int', min: 1, max: 50, label: 'Stars needed' },
            allowSelfStar: { type: 'bool' },
            allowNsfw: { type: 'bool' },
            enabled: { type: 'bool' },
        },
        invalidate: (id) => forget(`bounty:starboard:${id}`),
    },
    leveling: {
        table: schema.levelConfigs,
        fields: {
            enabled: { type: 'bool' },
            xpPerMessage: { type: 'int', min: 1, max: 100, label: 'XP per message' },
            cooldownSeconds: { type: 'int', min: 0, max: 3600, label: 'Cooldown' },
            announceChannelId: { type: 'channel', label: 'Announcement channel' },
            announceMessage: { type: 'text', min: 1, max: 500, label: 'Level-up message' },
            announceLayout: { type: 'layout' },
            announce: { type: 'bool' },
            stackRoles: { type: 'bool' },
            noXpChannelIds: { type: 'ids' },
            noXpRoleIds: { type: 'ids' },
        },
        invalidate: (id) => forget(`bounty:level:${id}`),
    },
    // ModMail (modules/tickets/modmail.js): members DM rival and a private staff channel opens.
    modmail: {
        table: schema.modmailConfigs,
        fields: {
            enabled: { type: 'bool' },
            categoryId: { type: 'channel', kinds: [ChannelType.GuildCategory], label: 'Category' },
            staffRoleIds: { type: 'ids' },
            logChannelId: { type: 'channel', label: 'Log channel' },
            anonymous: { type: 'bool' },
            relayPlain: { type: 'bool' },
            pingStaff: { type: 'bool' },
            greeting: { type: 'text', max: 1500, label: 'Greeting' },
            closing: { type: 'text', max: 1500, label: 'Closing message' },
            channelName: { type: 'text', min: 1, max: 64, label: 'Channel name', fallback: '{user}' },
            minAccountAgeDays: { type: 'int', min: 0, max: 365, label: 'Account age' },
            minMemberDays: { type: 'int', min: 0, max: 365, label: 'Days in the server' },
            snippets: { type: 'snippets' },
        },
        invalidate: (id) => import('../tickets/modmail.js').then((m) => m.forgetConfig(id)),
    },
    counting: {
        table: schema.countingConfigs,
        fields: {
            channelId: { type: 'channel', required: true, label: 'Counting channel' },
            resetOnFail: { type: 'bool' },
            alternate: { type: 'bool' },
            enabled: { type: 'bool' },
        },
        invalidate: (id) => forget(`bounty:counting:${id}`),
    },
};
for (const kind of ['welcome', 'goodbye', 'boost']) {
    MODULES[kind] = {
        table: schema.greetConfigs, kind,
        fields: {
            channelId: { type: 'channel', label: 'Channel' },
            content: { type: 'text', max: 2000, label: 'Message' },
            layout: { type: 'layout' },
            deleteAfter: { type: 'int', min: 0, max: 3600, label: 'Delete after' },
            dmEnabled: { type: 'bool' },
            dmContent: { type: 'text', max: 2000, label: 'DM message' },
            autoRoleIds: { type: 'ids' },
            enabled: { type: 'bool' },
        },
        invalidate: (id) => forget(`bounty:greet:${id}:${kind}`),
    };
}
// Ping on join (`,pingonjoin`): the same checks the command makes, so the page can't save what the command refuses.
MODULES.pingonjoin = {
    table: schema.joinPings,
    fields: {
        channelIds: { type: 'ids', label: 'Channels' },
        content: { type: 'text', max: joinPing.MAX_MESSAGE, label: 'Message' },
        deleteAfter: { type: 'int', min: 0, max: joinPing.MAX_DELETE, label: 'Delete after' },
        enabled: { type: 'bool' },
    },
    check: async (guild, patch) => {
        if ('channelIds' in patch) {
            try {
                patch.channelIds = await joinPing.checkChannels(guild, patch.channelIds);
            }
            catch (err) {
                if (err instanceof joinPing.JoinPingError)
                    throw new HttpError(/limit/.test(err.message) ? 402 : 400, [err.message, err.hint].filter(Boolean).join(' ').replace(/ \(`\/premium buy`\)/, ''));
                throw err;
            }
            for (const id of patch.channelIds) {
                const channel = guild.channels.cache.get(id);
                const missing = joinPing.missingIn(guild, channel);
                if (missing.length)
                    throw new HttpError(400, `rival can't post in #${channel.name}: it is missing ${missing.join(' and ')} there.`);
            }
        }
        if (patch.content && !/\{user(?:\.mention)?\}/.test(patch.content))
            throw new HttpError(400, 'Put {user} in the message, or nobody gets pinged.');
        // An emptied box means "the usual": three seconds.
        if ('deleteAfter' in patch && patch.deleteAfter === null)
            patch.deleteAfter = joinPing.DEFAULT_DELETE;
    },
    invalidate: (id) => joinPing.invalidate(id),
};
// The swear jar's switch (`swear toggle`), and a server's shop settings (`shop title|queue|staff`), for the dashboard
// (hesis, 2026-12-03: "update the dashboard to include all our new features"). Items, orders and who may use the
// dashboard have their own routes below.
MODULES.swearjar = {
    table: schema.guilds, keyCol: 'id',
    fields: { swearJar: { type: 'bool', label: 'Swear jar' } },
    invalidate: (id) => invalidateGuild(id),
};
MODULES.roblox = {
    table: schema.robloxSettings,
    fields: {
        verifiedRoleId: { type: 'role', label: 'Verified role' },
        unverifiedRoleId: { type: 'role', label: 'Unverified role' },
        nickname: { type: 'text', min: 1, max: 100, label: 'Nickname format' },
        autoUpdate: { type: 'bool', label: 'Update on join' },
        bypassRoleIds: { type: 'ids', label: 'Bypass roles' },
        denyAction: { type: 'enum', values: ['none', 'kick', 'ban'], label: 'Deny list action' },
        logChannelId: { type: 'channel', label: 'Log channel' },
    },
    invalidate: (id) => forget(`bounty:rv:settings:${id}`),
};
MODULES.shop = {
    table: schema.shopSettings,
    fields: {
        title: { type: 'text', min: 1, max: 100, label: 'Shop name' },
        description: { type: 'text', max: 300, label: 'Description' },
        queueChannelId: { type: 'channel', label: 'Queue channel' },
        staffRoleId: { type: 'role', label: 'Staff role' },
    },
};
const LOG_CATEGORIES = ['messages', 'images', 'members', 'moderation', 'roles', 'channels', 'voice', 'invites', 'server',
    'emojis', 'threads', 'webhooks', 'boosts', 'automod', 'bots', 'nicknames', 'avatars', 'reactions'];

/** Where each kind of log goes, and the two logging switches. */
async function readLogging(guildId) {
    const chans = await db.select().from(schema.logChannels).where(eq(schema.logChannels.guildId, guildId));
    const [settings] = await db.select().from(schema.logSettings).where(eq(schema.logSettings.guildId, guildId)).limit(1);
    return {
        channels: Object.fromEntries(chans.filter((c) => c.enabled).map((c) => [c.category, c.channelId])),
        settings: { ignoreBots: settings?.ignoreBots ?? true, mirrorAttachments: settings?.mirrorAttachments ?? true },
    };
}
/** body: { channels: { category: channel ID or null }, settings: { ignoreBots, mirrorAttachments } }. Checked before anything is saved. */
async function writeLogging(guild, body) {
    const channels = Object.entries(body?.channels && typeof body.channels === 'object' ? body.channels : {}).map(([cat, channelId]) => {
        if (!LOG_CATEGORIES.includes(cat))
            throw new HttpError(400, `Unknown log category ${cat}.`);
        return [cat, channelId ? field(guild, { type: 'channel', label: cat }, channelId, cat) : null];
    });
    const s = body?.settings ? {
        ignoreBots: field(guild, { type: 'bool' }, body.settings.ignoreBots ?? true, 'ignoreBots'),
        mirrorAttachments: field(guild, { type: 'bool' }, body.settings.mirrorAttachments ?? true, 'mirrorAttachments'),
    } : null;
    await db.insert(schema.guilds).values({ id: guild.id }).onConflictDoNothing();
    for (const [cat, id] of channels) {
        if (!id) {
            await db.delete(schema.logChannels).where(and(eq(schema.logChannels.guildId, guild.id), eq(schema.logChannels.category, cat)));
            continue;
        }
        await db.insert(schema.logChannels).values({ guildId: guild.id, category: cat, channelId: id, enabled: true })
            .onConflictDoUpdate({ target: [schema.logChannels.guildId, schema.logChannels.category], set: { channelId: id, enabled: true, webhookId: null, webhookToken: null, updatedAt: new Date() } });
    }
    if (s)
        await db.insert(schema.logSettings).values({ guildId: guild.id, ...s }).onConflictDoUpdate({ target: schema.logSettings.guildId, set: s });
    await forget(`bounty:log:cfg:${guild.id}`, `bounty:log:set:${guild.id}`);
}

function whereGuild(mod, guildId) {
    const col = mod.table[mod.keyCol ?? 'guildId'];
    return mod.kind ? and(eq(col, guildId), eq(mod.table.kind, mod.kind)) : eq(col, guildId);
}
async function readModule(mod, guildId) {
    const [row] = await db.select().from(mod.table).where(whereGuild(mod, guildId)).limit(1);
    if (!row)
        return null;
    return Object.fromEntries(Object.keys(mod.fields).map((f) => [f, row[f] ?? null]).concat(
    // Read-only extras worth showing.
    ['caught', 'verifiedCount', 'current', 'record', 'generatorChannelId', 'interfaceChannelId', 'categoryId']
        .filter((f) => f in row).map((f) => [f, row[f]])));
}
async function writeModule(mod, guild, body) {
    const patch = {};
    let isPremium = null;
    for (const [name, value] of Object.entries(body ?? {})) {
        const spec = mod.fields[name];
        if (!spec)
            continue;
        patch[name] = field(guild, spec, value, name);
        // Premium settings can be switched off by anyone, but only on by premium servers.
        if (spec.premium && patch[name]) {
            isPremium ??= await premium.isPremiumGuild(guild.id);
            if (!isPremium)
                throw new HttpError(402, `${spec.label ?? name} is a premium feature. Switch premium on for this server first.`);
        }
    }
    await mod.check?.(guild, patch);
    const existing = await readModule(mod, guild.id);
    if (!existing) {
        if (mod.noCreate)
            throw new HttpError(409, mod.noCreate);
        for (const [name, spec] of Object.entries(mod.fields))
            if (spec.required && !patch[name])
                throw new HttpError(400, `${spec.label ?? name} is required.`);
    }
    if (!Object.keys(patch).length)
        return existing;
    // Every per-guild table references guilds(id), so make sure it exists.
    await db.insert(schema.guilds).values({ id: guild.id }).onConflictDoNothing();
    const keyCol = mod.keyCol ?? 'guildId';
    const values = { [keyCol]: guild.id, ...(mod.kind ? { kind: mod.kind } : {}), ...patch };
    const target = mod.kind ? [mod.table.guildId, mod.table.kind] : mod.table[keyCol];
    await db.insert(mod.table).values(values).onConflictDoUpdate({ target, set: patch });
    await mod.invalidate?.(guild.id);
    return readModule(mod, guild.id);
}

/* ============================================================ overview */

const RANGES = { week: 7, month: 30, quarter: 90, year: 365, '24h': 1, '7d': 7, '30d': 30, '90d': 90 };
/**
 * { points: [{ label, messages, voice, joins, leaves }], activity: [{ id, message, kind, createdAt }] }
 * for the website's overview: one point per day (per hour for 24h) and the latest joins, leaves and
 * moderation cases.
 */
async function liveStats(client, guild, range) {
    const g = guild.id;
    const hourly = range === '24h';
    const days = RANGES[range] ?? 7;
    const since = new Date(Date.now() - (hourly ? 24 * 3600_000 : (days - 1) * 86_400_000));
    const points = [];
    if (hourly) {
        const ev = await rows(sql `SELECT to_char(date_trunc('hour', at), 'YYYY-MM-DD"T"HH24') AS h,
            COUNT(*) FILTER (WHERE kind = 'join')::int AS joins, COUNT(*) FILTER (WHERE kind = 'leave')::int AS leaves
            FROM member_events WHERE guild_id = ${g} AND at >= ${since} GROUP BY 1`);
        const byHour = Object.fromEntries(ev.map((r) => [r.h, r]));
        const [today] = await rows(sql `SELECT COALESCE(SUM(count), 0)::bigint AS n FROM activity_messages WHERE guild_id = ${g} AND day = ${iso(new Date())}`);
        for (let i = 23; i >= 0; i--) {
            const d = new Date(Date.now() - i * 3600_000);
            const k = d.toISOString().slice(0, 13);
            points.push({ label: `${String(d.getUTCHours()).padStart(2, '0')}:00`, joins: Number(byHour[k]?.joins ?? 0), leaves: Number(byHour[k]?.leaves ?? 0), messages: i === 0 ? Number(today?.n ?? 0) : undefined });
        }
    }
    else {
        const s = iso(since);
        const msg = await rows(sql `SELECT to_char(day, 'YYYY-MM-DD') AS day, SUM(count)::bigint AS n FROM activity_messages WHERE guild_id = ${g} AND day >= ${s} GROUP BY day`);
        const voice = await rows(sql `SELECT to_char(day, 'YYYY-MM-DD') AS day, SUM(seconds)::bigint AS n FROM activity_voice WHERE guild_id = ${g} AND day >= ${s} GROUP BY day`);
        const ev = await rows(sql `SELECT to_char(at, 'YYYY-MM-DD') AS day, COUNT(*) FILTER (WHERE kind = 'join')::int AS joins, COUNT(*) FILTER (WHERE kind = 'leave')::int AS leaves
            FROM member_events WHERE guild_id = ${g} AND at >= ${since} GROUP BY 1`);
        const m = Object.fromEntries(msg.map((r) => [r.day, Number(r.n)]));
        const v = Object.fromEntries(voice.map((r) => [r.day, Number(r.n)]));
        const e = Object.fromEntries(ev.map((r) => [r.day, r]));
        for (let d = new Date(`${iso(since)}T00:00:00Z`); d <= new Date(); d = addDays(d, 1)) {
            const k = iso(d);
            points.push({ label: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }), messages: m[k] ?? 0, voice: Math.round((v[k] ?? 0) / 360) / 10, joins: Number(e[k]?.joins ?? 0), leaves: Number(e[k]?.leaves ?? 0) });
        }
    }
    const [events, cases] = await Promise.all([
        db.select().from(schema.memberEvents).where(eq(schema.memberEvents.guildId, g)).orderBy(desc(schema.memberEvents.at)).limit(12).catch(() => []),
        db.select().from(schema.modCases).where(eq(schema.modCases.guildId, g)).orderBy(desc(schema.modCases.createdAt)).limit(8).catch(() => []),
    ]);
    const nameOf = (id) => guild.members.cache.get(id)?.displayName ?? client.users.cache.get(id)?.username ?? 'Someone';
    const activity = [
        ...events.map((e) => ({ id: `ev${e.id ?? `${e.userId}${new Date(e.at).getTime()}`}`, kind: e.kind, message: `${nameOf(e.userId)} ${e.kind === 'join' ? 'joined' : 'left'} the server`, createdAt: new Date(e.at).toISOString() })),
        ...cases.map((c) => ({ id: `case${c.id}`, kind: 'moderation', message: `Case #${c.caseNumber}: ${c.kind} on ${nameOf(c.targetId)}${c.reason ? ` (${String(c.reason).slice(0, 60)})` : ''}`, createdAt: new Date(c.createdAt).toISOString() })),
    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 15);
    return { range, points, activity };
}
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 86_400_000);
const rows = async (query) => (await db.execute(query)).rows ?? [];

/**
 * How much of each thing a server has, for the overview's tiles: mod cases, open tickets (open or claimed), ticket
 * panels, members with XP, social feeds, autoresponders, running giveaways and log channels. A count that can't be
 * read is null (the site shows a dash), never a made-up zero.
 */
async function counts(guild) {
    const g = guild.id;
    const one = (query) => rows(query).then((r) => Number(r[0]?.n ?? 0), () => null);
    const [cases, openTickets, ticketPanels, xpMembers, feeds, autoresponders, giveaways, logChannels] = await Promise.all([
        one(sql `SELECT COUNT(*)::int AS n FROM mod_cases WHERE guild_id = ${g}`),
        one(sql `SELECT COUNT(*)::int AS n FROM tickets WHERE guild_id = ${g} AND status IN ('open', 'claimed')`),
        one(sql `SELECT COUNT(*)::int AS n FROM ticket_panels WHERE guild_id = ${g}`),
        one(sql `SELECT COUNT(*)::int AS n FROM level_users WHERE guild_id = ${g}`),
        one(sql `SELECT COUNT(*)::int AS n FROM feeds WHERE guild_id = ${g}`),
        one(sql `SELECT COUNT(*)::int AS n FROM autoresponders WHERE guild_id = ${g}`),
        one(sql `SELECT COUNT(*)::int AS n FROM giveaways WHERE guild_id = ${g} AND status = 'running'`),
        one(sql `SELECT COUNT(*)::int AS n FROM log_channels WHERE guild_id = ${g} AND enabled`),
    ]);
    return { cases, openTickets, ticketPanels, xpMembers, feeds, autoresponders, giveaways, logChannels };
}

async function overview(client, guild, range) {
    const days = RANGES[range] ?? 7;
    const today = new Date(`${iso(new Date())}T00:00:00Z`);
    const start = addDays(today, -(days - 1));
    const prevStart = addDays(start, -days);
    const s = iso(start), e = iso(today), ps = iso(prevStart), pe = iso(addDays(start, -1));
    const g = guild.id;
    const perDay = async (table, col) => rows(sql `SELECT to_char(day, 'YYYY-MM-DD') AS day, SUM(${sql.raw(col)})::bigint AS n
        FROM ${sql.raw(table)} WHERE guild_id = ${g} AND day BETWEEN ${s} AND ${e} GROUP BY day`);
    const total = async (table, col, from, to) => Number((await rows(sql `SELECT COALESCE(SUM(${sql.raw(col)}), 0)::bigint AS n
        FROM ${sql.raw(table)} WHERE guild_id = ${g} AND day BETWEEN ${from} AND ${to}`))[0]?.n ?? 0);
    const people = async (from, to) => Number((await rows(sql `SELECT COUNT(DISTINCT user_id)::bigint AS n
        FROM activity_messages WHERE guild_id = ${g} AND day BETWEEN ${from} AND ${to}`))[0]?.n ?? 0);
    const [msgDays, reactDays, voiceDays, peopleDays] = await Promise.all([
        perDay('activity_messages', 'count'), perDay('activity_reactions', 'count'), perDay('activity_voice', 'seconds'),
        rows(sql `SELECT to_char(day, 'YYYY-MM-DD') AS day, COUNT(DISTINCT user_id)::bigint AS n
            FROM activity_messages WHERE guild_id = ${g} AND day BETWEEN ${s} AND ${e} GROUP BY day`),
    ]);
    const [msgs, prevMsgs, reacts, prevReacts, voice, prevVoice, talkers, prevTalkers] = await Promise.all([
        total('activity_messages', 'count', s, e), total('activity_messages', 'count', ps, pe),
        total('activity_reactions', 'count', s, e), total('activity_reactions', 'count', ps, pe),
        total('activity_voice', 'seconds', s, e), total('activity_voice', 'seconds', ps, pe),
        people(s, e), people(ps, pe),
    ]);
    const members = await rows(sql `SELECT event_type, COUNT(*)::bigint AS n FROM activity_members
        WHERE guild_id = ${g} AND day BETWEEN ${s} AND ${e} GROUP BY event_type`);
    const channels = await rows(sql `SELECT cur.channel_id, cur.n, COALESCE(prev.n, 0) AS prev FROM
        (SELECT channel_id, SUM(count)::bigint AS n FROM activity_messages WHERE guild_id = ${g} AND day BETWEEN ${s} AND ${e} GROUP BY channel_id) cur
        LEFT JOIN (SELECT channel_id, SUM(count)::bigint AS n FROM activity_messages WHERE guild_id = ${g} AND day BETWEEN ${ps} AND ${pe} GROUP BY channel_id) prev
        ON prev.channel_id = cur.channel_id ORDER BY cur.n DESC LIMIT 8`);
    const topMembers = await rows(sql `SELECT cur.user_id, cur.n, COALESCE(prev.n, 0) AS prev FROM
        (SELECT user_id, SUM(count)::bigint AS n FROM activity_messages WHERE guild_id = ${g} AND day BETWEEN ${s} AND ${e} GROUP BY user_id) cur
        LEFT JOIN (SELECT user_id, SUM(count)::bigint AS n FROM activity_messages WHERE guild_id = ${g} AND day BETWEEN ${ps} AND ${pe} GROUP BY user_id) prev
        ON prev.user_id = cur.user_id ORDER BY cur.n DESC LIMIT 8`);
    // Fill every day, so a quiet day is a zero on the chart, not a gap.
    const series = [];
    const byDay = (list) => Object.fromEntries(list.map((r) => [r.day, Number(r.n)]));
    const m = byDay(msgDays), r = byDay(reactDays), v = byDay(voiceDays), pp = byDay(peopleDays);
    for (let d = start; d <= today; d = addDays(d, 1)) {
        const k = iso(d);
        series.push({ day: k, messages: m[k] ?? 0, reactions: r[k] ?? 0, voice: Math.round((v[k] ?? 0) / 360) / 10, people: pp[k] ?? 0 });
    }
    const users = await Promise.all(topMembers.map(async (row) => {
        const member = guild.members.cache.get(row.user_id) ?? await guild.members.fetch(row.user_id).catch(() => null);
        return {
            id: row.user_id, n: Number(row.n), prev: Number(row.prev),
            name: member?.displayName ?? 'Unknown member',
            avatar: member?.displayAvatarURL({ size: 64, extension: 'png' }) ?? null,
        };
    }));
    const pct = (a, b) => (b ? ((a - b) / b) * 100 : a ? 100 : 0);
    const totalAll = msgs + reacts;
    return {
        range, days,
        totals: {
            engagement: { n: totalAll, prev: prevMsgs + prevReacts, pct: pct(totalAll, prevMsgs + prevReacts) },
            messages: { n: msgs, prev: prevMsgs, pct: pct(msgs, prevMsgs) },
            reactions: { n: reacts, prev: prevReacts, pct: pct(reacts, prevReacts) },
            voiceHours: { n: Math.round(voice / 360) / 10, prev: Math.round(prevVoice / 360) / 10, pct: pct(voice, prevVoice) },
            communicators: { n: talkers, prev: prevTalkers, pct: pct(talkers, prevTalkers) },
            joins: Number(members.find((x) => x.event_type === 'join')?.n ?? 0),
            leaves: Number(members.find((x) => x.event_type === 'leave')?.n ?? 0),
        },
        series,
        channels: channels.map((c) => ({
            id: c.channel_id, name: guild.channels.cache.get(c.channel_id)?.name ?? 'deleted-channel',
            n: Number(c.n), prev: Number(c.prev), share: msgs ? (Number(c.n) / msgs) * 100 : 0,
        })),
        members: users.map((u) => ({ ...u, share: msgs ? (u.n / msgs) * 100 : 0 })),
    };
}

/* ============================================================ public stats */

let statsCache = null;
/** guildId → a permanent invite link, so the website's server wall can link to each server. */
let publicInvites = new Map();
/* ---------------------------------------------------------- health (status page) */
const HEALTH = { samples: [], started: Date.now(), timer: null };
const SAMPLE_MS = 5 * 60_000;
const KEEP = (90 * 24 * 60 * 60_000) / SAMPLE_MS;
async function timed(fn) {
    const t0 = Date.now();
    try {
        await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3_000))]);
        return { ok: true, ms: Date.now() - t0 };
    }
    catch {
        return { ok: false, ms: Date.now() - t0 };
    }
}
async function probe(client) {
    const [database, cache] = await Promise.all([
        timed(() => db.execute(sql`select 1`)),
        timed(() => (MemoryRedisLike(redis) ? Promise.resolve() : redis.ping())),
    ]);
    const ws = Math.round(client.ws?.ping ?? -1);
    return { at: Date.now(), ws, db: database.ok ? database.ms : -1, cache: cache.ok ? cache.ms : -1, guilds: client.guilds.cache.size };
}
const MemoryRedisLike = (r) => !r || typeof r.ping !== 'function';
function startHealthSampler(client) {
    if (HEALTH.timer)
        return;
    const take = () => probe(client).then((x) => {
        HEALTH.samples.push(x);
        if (HEALTH.samples.length > KEEP)
            HEALTH.samples.splice(0, HEALTH.samples.length - KEEP);
    }).catch(() => { });
    setTimeout(take, 15_000);
    HEALTH.timer = setInterval(take, SAMPLE_MS);
    HEALTH.timer.unref?.();
}
let healthCache = null;
async function publicHealth(client) {
    if (healthCache && Date.now() - healthCache.at < 20_000)
        return healthCache.body;
    const now = await probe(client);
    const shards = [...(client.ws?.shards?.values?.() ?? [])].map((sh) => ({
        id: sh.id, ping: Math.round(sh.ping ?? -1), status: sh.status ?? 0,
        guilds: client.guilds.cache.filter((g) => g.shardId === sh.id).size,
        users: client.guilds.cache.reduce((n, g) => n + (g.shardId === sh.id ? g.memberCount ?? 0 : 0), 0),
    }));
    const users = client.guilds.cache.reduce((n, g) => n + (g.memberCount ?? 0), 0);
    const body = {
        ok: true,
        at: now.at,
        uptime: Math.round(process.uptime()),
        ws: now.ws,
        services: {
            gateway: { ok: now.ws >= 0 && now.ws < 1_500, ms: now.ws },
            database: { ok: now.db >= 0, ms: now.db },
            cache: { ok: now.cache >= 0, ms: now.cache },
            commands: { ok: client.isReady?.() ?? true, ms: 0, count: client.commands?.commands?.size ?? 0 },
            music: { ok: true, ms: 0, players: client.music?.players?.size ?? client.music?.queues?.size ?? 0 },
            dashboard: { ok: true, ms: 0 },
        },
        shards,
        servers: client.guilds.cache.size,
        users,
        memory: Math.round(process.memoryUsage().rss / 1048576),
        history: HEALTH.samples.map((x) => [x.at, x.ws, x.db, x.cache]),
    };
    healthCache = { at: Date.now(), body };
    return body;
}
function publicStats(client) {
    if (statsCache && Date.now() - statsCache.at < 60_000)
        return statsCache.body;
    const all = [...client.guilds.cache.values()];
    const users = all.reduce((sum, g) => sum + (g.memberCount ?? 0), 0);
    const listed = all
        .filter((g) => g.__showOnSite !== false)
        .sort((a, b) => (b.memberCount ?? 0) - (a.memberCount ?? 0))
        .slice(0, 24)
        .map((g) => ({
        name: g.name, icon: iconUrl(g), members: g.memberCount ?? 0,
        invite: g.vanityURLCode ? `https://discord.gg/${g.vanityURLCode}` : publicInvites.get(g.id) ?? null,
        verified: g.verified || g.partnered,
        badge: g.partnered ? 'partnered' : g.verified ? 'verified' : null,
    }));
    // The site builds its Invite buttons from this, so they always add the bot that is actually running.
    const clientId = client.application?.id ?? client.user?.id ?? null;
    const body = { users, communities: all.length, servers: listed, clientId, updatedAt: new Date().toISOString() };
    statsCache = { at: Date.now(), body };
    return body;
}
/** Loads the opt-outs so the wall respects them. Refreshed every few minutes. */
async function refreshOptOuts(client) {
    const hidden = await db.select({ id: schema.guilds.id }).from(schema.guilds)
        .where(eq(schema.guilds.showOnSite, false)).catch(() => []);
    const set = new Set(hidden.map((r) => r.id));
    for (const g of client.guilds.cache.values())
        g.__showOnSite = !set.has(g.id);
    // A permanent invite (no expiry, no use limit) per server, the most used one first.
    const codes = await db.select({ code: schema.inviteCodes.code, guildId: schema.inviteCodes.guildId, uses: schema.inviteCodes.uses })
        .from(schema.inviteCodes)
        .where(and(sql`${schema.inviteCodes.expiresAt} is null`, eq(schema.inviteCodes.maxUses, 0)))
        .catch(() => []);
    const best = new Map();
    for (const c of codes)
        if (!best.has(c.guildId) || c.uses > best.get(c.guildId).uses) best.set(c.guildId, c);
    publicInvites = new Map([...best].map(([g, c]) => [g, `https://discord.gg/${c.code}`]));
    statsCache = null;
}

/* ============================================================ routes */

/** The visitor's address. Behind Netlify's proxy the real one is in a header. */
function clientIp(req) {
    const forwarded = req.headers['x-nf-client-connection-ip'] ?? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    return forwarded || req.socket.remoteAddress || 'unknown';
}
async function api(client, req, res, url) {
    const p = url.pathname;
    const method = req.method ?? 'GET';
    // The cinema (modules/cinema/api.js): the room for rival.cx/cinema/<id>, held open until it changes, and the
    // host's controls. Before the general limit, because every viewer arrives through the website's one server.
    if (p.startsWith('/api/public/cinema/')) {
        const { cinemaRoute } = await import('../cinema/api.js');
        return cinemaRoute(req, res, url, { send, readBytes });
    }
    // 120 requests a minute per visitor: plenty for the dashboard, not for a script.
    // Requests signed by the website all arrive from the website's server, so those are limited per
    // person instead of per address (otherwise every dashboard user would share one limit).
    const signed = await siteSession(req);
    const bucket = await consume(`bounty:dash:rl:${signed ? `u:${signed.user.id}` : clientIp(req)}`, 120, 60_000);
    // The header above can be faked by anyone who reaches the bot's port directly,
    // so the real connection address gets a (roomier) limit of its own too.
    const direct = signed ? { limited: false } : await consume(`bounty:dash:rl:sock:${req.socket.remoteAddress ?? 'unknown'}`, 900, 60_000);
    if (direct.limited && !bucket.limited)
        return send(res, 429, { error: 'Slow down a little and try again in a moment.' }, { 'retry-after': String(Math.ceil(direct.retryAfterMs / 1000)) });
    if (bucket.limited)
        return send(res, 429, { error: 'Slow down a little and try again in a moment.' }, { 'retry-after': String(Math.ceil(bucket.retryAfterMs / 1000)) });
    // Stripe calls this directly, so it cannot send our header; its signature is the check.
    if (p === '/api/stripe/webhook' && method === 'POST') {
        const raw = await readRaw(req);
        let event;
        try {
            event = verifySignature(raw, req.headers['stripe-signature']);
        }
        catch (err) {
            logger.warn({ err: err.message }, 'stripe webhook rejected');
            return send(res, err.status ?? 400, { error: err.message });
        }
        const result = await handleEvent(event);
        logger.info({ type: event.type, result }, 'stripe webhook');
        return send(res, 200, { received: true, result });
    }
    if (p === '/api/premium/plans' && method === 'GET') {
        return send(res, 200, { ready: !premium.premiumOff() && stripeReady() && webhookReady(), off: premium.premiumOff(), plans: premium.PLANS, perks: premium.PERKS, limits: premium.LIMITS }, { 'cache-control': 'public, max-age=300' });
    }
    // Writes must come from our own pages: a custom header cannot be sent by a
    // plain cross-site form, a cross-origin script needs CORS to be allowed to send it
    // (only the site's own origins are), and the cookie is SameSite on top.
    if (method !== 'GET' && req.headers['x-bounty'] !== '1')
        throw new HttpError(403, 'Missing request header.');

    if (p === '/api/public/health' && method === 'GET')
        return send(res, 200, await publicHealth(client), {
            ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }),
            'cache-control': 'public, max-age=20',
        });
    // Live counters for rival.cx/stats, asked for every few seconds: commands run and messages counted
    // to the last one, plus servers, members, people in voice and music playing. Totals only.
    if (p === '/api/public/stats/live' && method === 'GET') {
        const { liveStats } = await import('../stats/live.js');
        return send(res, 200, await liveStats(client), {
            ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }),
            'cache-control': 'public, max-age=2',
        });
    }
    // Every bounty-wide leaderboard and the arcade's numbers, for rival.cx/leaderboards (modules/stats/leaderboards.js).
    // Names and avatars of the people on the boards, nothing else about them; `/games privacy` takes anyone off.
    if (p === '/api/public/leaderboards' && method === 'GET') {
        const { leaderboards } = await import('../stats/leaderboards.js');
        return send(res, 200, await leaderboards(client), {
            ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }),
            'cache-control': 'public, max-age=60',
        });
    }
    // When bounty joined each of its larger servers (2,000 members and up), for the website's server reviews:
    // a review belongs to the server that gave it, and the site tells that server from one that joined later
    // and happens to be the same size by this date. Server IDs and dates only.
    if (p === '/api/public/joined' && method === 'GET') {
        const joined = {};
        for (const g of client.guilds.cache.values()) {
            if ((g.memberCount ?? 0) >= 2000 && g.joinedTimestamp)
                joined[g.id] = g.joinedTimestamp;
        }
        return send(res, 200, { joined }, {
            ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }),
            'cache-control': 'public, max-age=300',
        });
    }
    // The website's music player searching Spotify's catalogue. The bot holds the Spotify app keys, so the site
    // asks here. Answers are kept an hour, and the whole route is held to 90 new searches a minute.
    if (p === '/api/public/spotify/search' && method === 'GET') {
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
        if (q.length < 2)
            throw new HttpError(400, 'Give something to search for.');
        const headers = { ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }), 'cache-control': 'public, max-age=600' };
        const hit = spotifySearches.get(q);
        if (hit && Date.now() - hit.at < 3_600_000)
            return send(res, 200, { tracks: hit.tracks }, headers);
        const now = Date.now();
        while (spotifySearchTimes.length && now - spotifySearchTimes[0] > 60_000)
            spotifySearchTimes.shift();
        if (spotifySearchTimes.length >= 90)
            throw new HttpError(429, 'Too many searches right now. Try again in a minute.');
        spotifySearchTimes.push(now);
        const { searchTracks } = await import('../../core/lookup/providers/spotify.js');
        let tracks;
        try {
            tracks = await searchTracks(q, 12);
        }
        catch (err) {
            logger.warn({ err: err?.message }, 'spotify search for the website failed');
            throw new HttpError(503, 'Spotify search is not available right now.');
        }
        if (spotifySearches.size >= 300)
            spotifySearches.delete(spotifySearches.keys().next().value);
        spotifySearches.set(q, { at: now, tracks });
        return send(res, 200, { tracks }, headers);
    }
    // Reviews of bounty: how many there are and their average. Totals only, nobody is named.
    if (p === '/api/public/ratings' && method === 'GET') {
        const { ratingSummary } = await import('./ratings.js');
        return send(res, 200, await ratingSummary(), {
            ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }),
            'cache-control': 'public, max-age=10',
        });
    }
    // How many people have Premium right now, for the plans on rival.cx. One number, nobody named.
    if (p === '/api/public/premium' && method === 'GET') {
        return send(res, 200, { members: await premium.memberCount() }, {
            ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }),
            'cache-control': 'public, max-age=60',
        });
    }
    // Whether bounty's owner is online, for the "about hesis" card on the homepage. One status word, nothing else.
    // The website's recap of rival so far (modules/dashboard/story.js): when rival was made, the servers it is in by the
    // day it joined, and a few all-time totals. Totals only, nobody is named.
    if (p === '/api/public/story' && method === 'GET') {
        const { publicStory } = await import('./story.js');
        return send(res, 200, await publicStory(client), {
            ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }),
            'cache-control': 'public, max-age=120',
        });
    }
    if (p === '/api/public/owner' && method === 'GET') {
        const { ownerStatus } = await import('./ownerstatus.js');
        return send(res, 200, await ownerStatus(client), {
            ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }),
            'cache-control': 'public, max-age=30',
        });
    }
    // bounty in numbers: all-time totals by area, for rival.cx/status. Totals only, nobody is named.
    if (p === '/api/public/stats/all' && method === 'GET')
        return send(res, 200, await botwideStats(client), {
            ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }),
            'cache-control': 'public, max-age=60',
        });
    // A closed ticket, for rival.cx/transcripts/<token>. The long random token is the only way in.
    if (p.startsWith('/api/public/transcripts/') && method === 'GET') {
        const { readTranscript, isToken } = await import('../tickets/transcripts.js');
        const token = p.slice('/api/public/transcripts/'.length);
        if (!isToken(token))
            return send(res, 404, { error: 'No transcript here.' }, { 'cache-control': 'no-store' });
        const found = await readTranscript(token).catch(() => null);
        if (!found)
            return send(res, 404, { error: 'No transcript here.' }, { 'cache-control': 'no-store' });
        return send(res, 200, found, { 'cache-control': 'private, max-age=300', 'x-robots-tag': 'noindex' });
    }
    if (p === '/api/public/stats' && method === 'GET')
        // Open to anyone (it is public), but an allowed origin gets its own name back so the
        // site can call it with cookies, which a `*` answer would make the browser refuse.
        return send(res, 200, publicStats(client), {
            ...(res.hasHeader('access-control-allow-origin') ? {} : { 'access-control-allow-origin': '*' }),
            'cache-control': 'public, max-age=60',
        });

    /* ---------------------------------------------------------- auth */
    const clientId = client.application?.id ?? client.user?.id;
    const { publicUrl, apiUrl, webBase } = site();
    const redirectUri = `${apiUrl}/api/auth/callback`;
    const oauthReady = Boolean(process.env.DISCORD_CLIENT_SECRET);
    const devReady = Boolean(process.env.LOCAL_DEV) && isLoopback(req);

    if (p === '/api/auth/options')
        return send(res, 200, { discord: oauthReady, dev: devReady, site: publicUrl, api: apiUrl, login: `${apiUrl}/api/auth/login` });
    if (p === '/api/auth/login') {
        if (!oauthReady)
            throw new HttpError(503, 'Discord login is not configured. Set DISCORD_CLIENT_SECRET.');
        const state = randomBytes(16).toString('base64url');
        const q = new URLSearchParams({ client_id: clientId, response_type: 'code', scope: 'identify guilds', redirect_uri: redirectUri, state, prompt: 'none' });
        // Only our own pages: a path, never another site.
        const next = url.searchParams.get('next') ?? '';
        const back = /^\/[\w\-./?=&]*$/.test(next) && !next.startsWith('//') ? next : '';
        return redirect(res, `https://discord.com/oauth2/authorize?${q}`, { 'set-cookie': [setCookie(STATE_COOKIE, state, 600), setCookie('bounty_next', back, 600)] });
    }
    if (p === '/api/auth/callback') {
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state') ?? '';
        const expected = cookies(req)[STATE_COOKIE] ?? '';
        if (!code || !expected || !safeEqual(state, expected))
            return redirect(res, `${webBase}/dashboard/?error=login`);
        const tokenRes = await fetch(`${API}/oauth2/token`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: clientId, client_secret: process.env.DISCORD_CLIENT_SECRET,
                grant_type: 'authorization_code', code, redirect_uri: redirectUri,
            }),
        });
        if (!tokenRes.ok)
            return redirect(res, `${webBase}/dashboard/?error=login`);
        const token = await tokenRes.json();
        const meRes = await fetch(`${API}/users/@me`, { headers: { authorization: `Bearer ${token.access_token}` } });
        if (!meRes.ok)
            return redirect(res, `${webBase}/dashboard/?error=login`);
        const me = await meRes.json();
        const user = {
            id: me.id, name: me.global_name ?? me.username, username: me.username,
            avatar: me.avatar ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=128` : null,
        };
        const cookie = await startSession(res, { user, accessToken: token.access_token });
        const next = cookies(req).bounty_next ?? '';
        const back = /^\/[\w\-./?=&]*$/.test(next) && !next.startsWith('//') ? next : '/dashboard/';
        return redirect(res, `${webBase}${back}`, { 'set-cookie': [cookie, setCookie(STATE_COOKIE, '', 0), setCookie('bounty_next', '', 0)] });
    }
    if (p === '/api/auth/dev') {
        if (!devReady)
            throw new HttpError(404, 'Not found.');
        const owner = (process.env.DEVELOPER_IDS ?? '').split(',').map((s) => s.trim()).find((s) => ID.test(s));
        const known = owner ? await client.users.fetch(owner).catch(() => null) : null;
        const user = {
            id: known?.id ?? '0', name: known?.displayName ?? 'Developer', username: known?.username ?? 'developer',
            avatar: known?.displayAvatarURL({ size: 128, extension: 'png' }) ?? null,
        };
        return redirect(res, `${webBase}/dashboard/`, { 'set-cookie': await startSession(res, { user, dev: true }) });
    }
    if (p === '/api/auth/logout' && method === 'POST') {
        const token = cookies(req)[SESSION_COOKIE];
        if (token)
            await endSession(token);
        return send(res, 200, { ok: true }, { 'set-cookie': setCookie(SESSION_COOKIE, '', 0) });
    }

    /* ---------------------------------------------------------- website login: join the home server */
    // "Join the bounty support server" on rival.cx's log-in page: the site signs the request like every
    // dashboard call and passes the one-time OAuth token (guilds.join scope); the bot adds the person.
    if (p === '/api/site/join-support' && method === 'POST') {
        const signed = await siteSession(req);
        if (!signed)
            throw new HttpError(401, 'Not signed by the website.');
        const body = await readJson(req);
        const token = String(body?.accessToken ?? '');
        if (!/^[\w.-]{10,200}$/.test(token))
            throw new HttpError(400, 'Missing access token.');
        const id = await homeGuildId(client);
        const home = id ? client.guilds.cache.get(id) : null;
        if (!home)
            throw new HttpError(503, 'rival is not in its home server, so it cannot add anyone.');
        const member = await home.members.add(signed.user.id, { accessToken: token }).catch((err) => {
            logger.warn({ err: err?.message, user: signed.user.id }, 'could not add a website login to the home server');
            return null;
        });
        if (member)
            noteMember(signed.user.id);
        return send(res, 200, { joined: Boolean(member) });
    }

    /* ---------------------------------------------------------- signed-in */
    const session = await sessionOf(req);
    if (!session)
        throw new HttpError(401, 'Log in to continue.');
    // A person's own review of bounty, from the website. Only a request the website signed for that person
    // counts: the review is saved under the signed Discord ID, never one sent in the body.
    if (p === '/api/ratings/mine' && method === 'GET') {
        if (!session.site)
            throw new HttpError(403, 'Reviews are left on rival.cx.');
        const { ownRating } = await import('./ratings.js');
        return send(res, 200, await ownRating(session.user.id));
    }
    // Someone rating without a Discord login, through the website: the website signs the request as itself
    // (RATER_SIGNER, not a real account) and names the rater (a random id from that browser's cookie).
    if (p === '/api/ratings/rater' && (method === 'GET' || method === 'PUT')) {
        if (!session.site || session.user.id !== RATER_SIGNER)
            throw new HttpError(403, 'Reviews are left on rival.cx.');
        const { ownRating, saveRating, RatingLimit } = await import('./ratings.js');
        if (method === 'GET')
            return send(res, 200, await ownRating(url.searchParams.get('rater') ?? ''));
        const body = await readJson(req);
        try {
            const saved = await saveRating(String(body?.rater ?? ''), body?.stars, { place: body?.place });
            if (!saved)
                throw new HttpError(400, 'Pick between one and five stars.');
            return send(res, 200, { ok: true, ...saved });
        }
        catch (err) {
            if (err instanceof RatingLimit)
                throw new HttpError(429, err.message);
            throw err;
        }
    }
    if (p === '/api/ratings' && method === 'PUT') {
        if (!session.site)
            throw new HttpError(403, 'Reviews are left on rival.cx.');
        const { saveRating } = await import('./ratings.js');
        const saved = await saveRating(session.user.id, (await readJson(req))?.stars);
        if (!saved)
            throw new HttpError(400, 'Pick between one and five stars.');
        return send(res, 200, { ok: true, ...saved });
    }
    // Roblox verification (modules/roverify/api.js): a person's own Roblox links, from rival.cx/verify. Only what the
    // website signed counts, and the website's browser proxy doesn't forward these paths.
    if (p.startsWith('/api/roblox/')) {
        if (!session.site)
            throw new HttpError(403, 'Roblox accounts are linked on rival.cx.');
        const { robloxRoute } = await import('../roverify/api.js');
        return robloxRoute(client, req, res, p, method, session.user.id, { send, readJson, HttpError });
    }
    // A person's own recap (modules/dashboard/story.js): their commands, streak, messages and voice time. Only what
    // the website signed for that person counts, and the website's browser proxy doesn't forward this path.
    // Counting someone as having opened the recap (modules/dashboard/story.js noteOpen): once per person. Logged in, the
    // website signs for them and they are counted under their own ID. Without a login the website signs as itself
    // (RATER_SIGNER, not a real account) and names the browser's random id, with a keyed hash of the connection.
    if (p === '/api/story/open' && method === 'POST') {
        if (!session.site)
            throw new HttpError(403, 'The recap is on rival.cx.');
        const { noteOpen } = await import('./story.js');
        if (session.user.id === RATER_SIGNER) {
            const body = await readJson(req);
            // Only a browser's random id may be named this way, never a Discord ID.
            const viewer = /^w[0-9a-f]{19}$/.test(String(body?.viewer ?? '')) ? String(body.viewer) : '';
            return send(res, 200, (await noteOpen(viewer, { place: body?.place })) ?? { counted: false, count: null, since: null });
        }
        return send(res, 200, (await noteOpen(session.user.id)) ?? { counted: false, count: null, since: null });
    }
    if (p === '/api/story' && method === 'GET') {
        if (!session.site)
            throw new HttpError(403, 'Your recap is on rival.cx.');
        const { myStory } = await import('./story.js');
        return send(res, 200, await myStory(client, session.user.id), { 'cache-control': 'no-store' });
    }
    if (p === '/api/me') {
        const mine = await premium.userPremium(session.user.id).catch(() => ({ active: false }));
        // While Premium is switched off (core/premium.js) the dashboard unlocks everything: it reads `active`.
        return send(res, 200, { user: session.user, dev: Boolean(session.dev), premium: premium.premiumOff() ? { ...mine, active: true, paused: true } : mine, admin: premium.isAdmin(session.user.id) });
    }

    /* ---------------------------------------------------------- premium */
    if (p.startsWith('/api/premium/') || p === '/api/premium') {
        const publicUrl2 = publicUrl;
        const userId = session.user.id;
        try {
            if (p === '/api/premium' && method === 'GET') {
                const me = await premium.userPremium(userId);
                const rows = await premium.userGuilds(userId);
                const manage = await manageableGuilds(client, session).catch(() => []);
                const servers = await Promise.all(rows.map(async (r) => {
                    const g = client.guilds.cache.get(r.guildId);
                    const st = await premium.guildPremium(r.guildId);
                    return { id: r.guildId, name: g?.name ?? 'Unknown server', icon: g ? iconUrl(g) : null, active: st.active, since: r.createdAt };
                }));
                const subs = me.admin ? [] : await db.select().from(schema.premiumSubscriptions).where(eq(schema.premiumSubscriptions.userId, userId));
                return send(res, 200, {
                    me, servers, ready: stripeReady(),
                    manageable: manage.filter((g) => g.botIn).map((g) => ({ id: g.id, name: g.name, icon: g.icon })),
                    purchases: subs.map((x) => ({ id: x.id, plan: x.plan, status: x.status, slots: x.slots, until: x.currentPeriodEnd, cancelAtPeriodEnd: x.cancelAtPeriodEnd, stripe: Boolean(x.stripeCustomerId), createdAt: x.createdAt })),
                });
            }
            if (p === '/api/premium/checkout' && method === 'POST') {
                const body = await readJson(req);
                const image = brandLogoUrl(client);
                // The website's checkout sheet asks for an embedded form; it needs a publishable key to show it.
                const pk = process.env.STRIPE_PUBLISHABLE_KEY ?? '';
                if (body.embedded && /^pk_(live|test)_/.test(pk)) {
                    const { clientSecret } = await createCheckout({ plan: body.plan, user: session.user, publicUrl: publicUrl2, image, embedded: true });
                    return send(res, 200, { clientSecret, publishableKey: pk });
                }
                return send(res, 200, { url: await createCheckout({ plan: body.plan, user: session.user, publicUrl: publicUrl2, image }) });
            }
            if (p === '/api/premium/portal' && method === 'POST')
                return send(res, 200, { url: await createPortal({ userId, publicUrl: publicUrl2 }) });
            if (p === '/api/premium/servers' && (method === 'POST' || method === 'DELETE')) {
                const body = await readJson(req);
                const guildId = String(body.guildId ?? '');
                if (method === 'POST') {
                    await requireGuild(client, session, guildId);
                    const r = await premium.activateGuild(userId, guildId);
                    return send(res, 200, { ok: true, already: r.already });
                }
                const done = await premium.deactivateGuild(userId, guildId);
                if (!done)
                    throw new HttpError(404, 'You have not switched premium on there.');
                return send(res, 200, { ok: true });
            }
        }
        catch (err) {
            if (err instanceof premium.PremiumError)
                throw new HttpError(400, err.message);
            if (err instanceof StripeError)
                throw new HttpError(err.status, err.message);
            throw err;
        }
        throw new HttpError(404, 'Not found.');
    }

    /* ---------------------------------------------------------- admin */
    if (p.startsWith('/api/admin/')) {
        if (!premium.isAdmin(session.user.id))
            throw new HttpError(404, 'Not found.');
        const who = async (id) => {
            if (!id)
                return null;
            const u = client.users.cache.get(id) ?? await client.users.fetch(id).catch(() => null);
            return u ? { id, name: u.globalName ?? u.username, username: u.username, avatar: u.displayAvatarURL({ size: 64, extension: 'png' }) } : { id, name: 'Unknown user', username: id, avatar: null };
        };
        const days = (v) => {
            if (v === null || v === undefined || v === '' || v === 0)
                return null;
            const n = Number(v);
            if (!Number.isInteger(n) || n < 1 || n > 3650)
                throw new HttpError(400, 'Days must be 1 to 3650, or empty for forever.');
            return n;
        };
        const note = (v) => (v ? String(v).trim().slice(0, 200) || null : null);
        if (p === '/api/admin/premium' && method === 'GET') {
            const o = await premium.overview();
            const users = new Map();
            for (const id of new Set([...o.subs.map((x) => x.userId), ...o.guilds.map((g) => g.userId).filter(Boolean)]))
                users.set(id, await who(id));
            const live = o.subs.filter((x) => x.live);
            return send(res, 200, {
                stats: {
                    premiumUsers: new Set(live.map((x) => x.userId)).size,
                    monthly: live.filter((x) => x.plan === 'monthly').length,
                    yearly: live.filter((x) => x.plan === 'yearly').length,
                    lifetime: live.filter((x) => x.plan === 'lifetime').length,
                    granted: live.filter((x) => x.plan === 'granted').length,
                    servers: o.guilds.filter((g) => g.active).length,
                    monthlyRevenue: live.filter((x) => x.plan === 'monthly' && x.status === 'active').length * premium.PLANS.monthly.price,
                    yearlyRevenue: live.filter((x) => x.plan === 'yearly' && x.status === 'active').length * premium.PLANS.yearly.price,
                    lifetimeRevenue: o.subs.filter((x) => x.plan === 'lifetime' && x.status !== 'revoked').length * premium.PLANS.lifetime.price,
                },
                stripe: { secret: stripeReady(), webhook: webhookReady(), mode: stripeKey().includes('_live_') ? 'live' : stripeReady() ? 'test' : null },
                subs: o.subs.map((x) => ({ id: x.id, user: users.get(x.userId), plan: x.plan, status: x.status, live: x.live, slots: x.slots, until: x.currentPeriodEnd, cancelAtPeriodEnd: x.cancelAtPeriodEnd, stripe: Boolean(x.stripeCustomerId), grantedBy: x.grantedBy, note: x.note, createdAt: x.createdAt })),
                servers: o.guilds.map((g) => {
                    const live2 = client.guilds.cache.get(g.guildId);
                    return { id: g.guildId, name: live2?.name ?? 'rival is not in this server', icon: live2 ? iconUrl(live2) : null, members: live2?.memberCount ?? null, active: g.active, via: g.userId ? 'user' : 'grant', user: g.userId ? users.get(g.userId) : null, grantedBy: g.grantedBy, until: g.expiresAt, note: g.note, since: g.createdAt };
                }),
            });
        }
        if (p === '/api/admin/lookup' && method === 'GET') {
            const q = url.searchParams.get('id') ?? '';
            if (!ID.test(q))
                throw new HttpError(400, 'Paste a user or server ID.');
            const g = client.guilds.cache.get(q);
            if (g)
                return send(res, 200, { kind: 'server', id: q, name: g.name, icon: iconUrl(g), members: g.memberCount, premium: await premium.guildPremium(q) });
            const u = await client.users.fetch(q).catch(() => null);
            if (u)
                return send(res, 200, { kind: 'user', ...(await who(q)), premium: await premium.userPremium(q) });
            throw new HttpError(404, 'No user or server with that ID that rival can see.');
        }
        if (p === '/api/admin/premium/users' && method === 'POST') {
            const b = await readJson(req);
            if (!ID.test(String(b.userId ?? '')))
                throw new HttpError(400, 'Paste a valid user ID.');
            const slots = Number(b.slots ?? 1);
            if (!Number.isInteger(slots) || slots < 0 || slots > 25)
                throw new HttpError(400, 'Servers must be 0 to 25.');
            const u = await client.users.fetch(String(b.userId)).catch(() => null);
            if (!u)
                throw new HttpError(404, 'No Discord user has that ID.');
            const row = await premium.grantUser(session.user.id, String(b.userId), { slots, days: days(b.days), note: note(b.note) });
            logger.info({ admin: session.user.id, userId: b.userId, slots, days: b.days }, 'premium granted to user');
            return send(res, 200, { ok: true, id: row.id });
        }
        const revoke = p.match(/^\/api\/admin\/premium\/users\/(\d+)$/);
        if (revoke && method === 'DELETE') {
            const row = await premium.revokeSubscription(revoke[1]);
            if (!row)
                throw new HttpError(404, 'That subscription is gone.');
            logger.info({ admin: session.user.id, id: revoke[1] }, 'premium revoked');
            return send(res, 200, { ok: true, stripe: Boolean(row.stripeSubscriptionId) });
        }
        if (p === '/api/admin/premium/servers' && method === 'POST') {
            const b = await readJson(req);
            if (!ID.test(String(b.guildId ?? '')))
                throw new HttpError(400, 'Paste a valid server ID.');
            await premium.grantGuild(session.user.id, String(b.guildId), { days: days(b.days), note: note(b.note) });
            logger.info({ admin: session.user.id, guildId: b.guildId, days: b.days }, 'premium granted to server');
            return send(res, 200, { ok: true, inServer: client.guilds.cache.has(String(b.guildId)) });
        }
        const unserver = p.match(/^\/api\/admin\/premium\/servers\/(\d{17,20})$/);
        if (unserver && method === 'DELETE') {
            const done = await premium.deactivateGuild(null, unserver[1], { admin: true });
            if (!done)
                throw new HttpError(404, 'That server does not have premium.');
            return send(res, 200, { ok: true });
        }
        throw new HttpError(404, 'Not found.');
    }
    if (p === '/api/guilds' && method === 'GET') {
        return send(res, 200, {
            guilds: await manageableGuilds(client, session),
            invite: `https://discord.com/oauth2/authorize?client_id=${clientId}&scope=bot%20applications.commands&permissions=8`,
        });
    }

    const m = p.match(/^\/api\/guilds\/(\d{17,20})(?:\/(.+))?$/);
    if (!m)
        throw new HttpError(404, 'Not found.');
    const guild = await requireGuild(client, session, m[1]);
    const sub = m[2] ?? '';

    if (sub === '' && method === 'GET') {
        const channels = [...guild.channels.cache.values()]
            .filter((c) => [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildCategory].includes(c.type))
            .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
            .map((c) => ({ id: c.id, name: c.name, type: c.type === ChannelType.GuildCategory ? 'category' : c.type === ChannelType.GuildVoice ? 'voice' : 'text', parentId: c.parentId }));
        const roles = [...guild.roles.cache.values()]
            .filter((r) => r.id !== guild.id)
            .sort((a, b) => b.position - a.position)
            .map((r) => ({ id: r.id, name: r.name, color: r.hexColor === '#000000' ? null : r.hexColor, managed: r.managed }));
        return send(res, 200, {
            id: guild.id, name: guild.name, icon: iconUrl(guild, 256), members: guild.memberCount,
            premium: premium.premiumOff() ? { active: true, paused: true } : await premium.guildPremium(guild.id).catch(() => ({ active: false })),
            limits: Object.fromEntries(await Promise.all(Object.keys(premium.LIMITS).map(async (k) => [k, await premium.limit(guild.id, k)]))),
            channels, roles, antinukeRules: ANTINUKE_RULES, logCategories: LOG_CATEGORIES, modules: TOGGLE_MODULES,
        });
    }
    // Which modules are switched on, for the dots in the dashboard sidebar.
    // A module with an enabled flag reports it; one without (the join gate)
    // counts as on once it has been set up.
    if (sub === 'status' && method === 'GET') {
        const status = {};
        await Promise.all(Object.entries(MODULES)
            .filter(([name]) => name !== 'general' && name !== 'moderation')
            .map(async ([name, mod]) => {
            const cfg = await readModule(mod, guild.id).catch(() => null);
            status[name] = mod.fields.enabled ? Boolean(cfg?.enabled) : Boolean(cfg);
        }));
        return send(res, 200, { status });
    }
    if (sub === 'overview' && method === 'GET')
        return send(res, 200, await overview(client, guild, url.searchParams.get('range') ?? 'week'));
    // The number tiles and "Next steps" on the website's overview (hesis, 2026-11-25).
    if (sub === 'counts' && method === 'GET')
        return send(res, 200, await counts(guild));
    // The website's overview chart and live feed.
    if (sub === 'stats' && method === 'GET')
        return send(res, 200, await liveStats(client, guild, url.searchParams.get('range') ?? '7d'));

    /* ---------------------------------------------------------- new features: shop, swear jar, dashboard access */
    if (sub === 'shop/items' && method === 'GET')
        return send(res, 200, { items: (await shopCmd.itemsOf(guild.id)).map((i) => ({ id: i.id, name: i.name, price: i.price, tagline: i.tagline, includes: i.includes ?? [] })), max: shopCmd.MAX_ITEMS });
    if (sub === 'shop/items' && method === 'POST') {
        const body = await readJson(req);
        const name = String(body?.name ?? '').trim().slice(0, 80);
        const price = String(body?.price ?? '').trim().slice(0, 60);
        if (!name || !price)
            throw new HttpError(400, 'Give the item a name and a price.');
        const items = await shopCmd.itemsOf(guild.id);
        if (items.length >= shopCmd.MAX_ITEMS)
            throw new HttpError(400, `A shop holds up to ${shopCmd.MAX_ITEMS} items. Take one out first.`);
        const tagline = body?.tagline ? String(body.tagline).trim().slice(0, 120) || null : null;
        await db.insert(schema.shopItems).values({ guildId: guild.id, name, price, tagline, includes: shopCmd.splitList(Array.isArray(body?.includes) ? body.includes.join('\n') : body?.includes), position: items.length });
        logger.info({ guild: guild.id, by: session.user.id }, 'dashboard added a shop item');
        return send(res, 200, { ok: true });
    }
    const shopItem = sub.match(/^shop\/items\/(\d{1,10})$/);
    if (shopItem && method === 'DELETE') {
        const gone = await db.delete(schema.shopItems).where(and(eq(schema.shopItems.guildId, guild.id), eq(schema.shopItems.id, Number(shopItem[1])))).returning();
        if (!gone.length)
            throw new HttpError(404, 'That item is not in this shop.');
        return send(res, 200, { ok: true });
    }
    if (sub === 'shop/orders' && method === 'GET') {
        const rows = await db.select().from(schema.shopOrders).where(eq(schema.shopOrders.guildId, guild.id)).orderBy(desc(schema.shopOrders.id)).limit(30);
        return send(res, 200, { orders: rows.map((o) => ({ number: o.number, item: o.itemName, quantity: o.quantity, customer: o.customerId, customerName: guild.members.cache.get(o.customerId)?.displayName ?? null, paid: o.paid, fastpass: o.fastpass, status: o.status, at: o.createdAt })) });
    }
    // Roblox verification's binds (modules/roverify/update.js), for the dashboard's Roblox page. The simple settings
    // (verified role, nickname...) go through MODULES.roblox like any other page.
    if (sub === 'roblox/binds' && method === 'GET') {
        const { loadSettings } = await import('../roverify/update.js');
        const { groupInfo, itemInfo } = await import('../roverify/roblox.js');
        const s = await loadSettings(guild.id);
        const groups = {}, items = {};
        for (const id of [...new Set(s.binds.filter((b) => b.groupId).map((b) => String(b.groupId)))].slice(0, 20)) {
            const g = await groupInfo(id).catch(() => null);
            if (g)
                groups[id] = g;
        }
        for (const b of s.binds.filter((x) => ['asset', 'pass', 'badge'].includes(x.type)).slice(0, 20)) {
            const info = await itemInfo(b.type, b.targetId).catch(() => null);
            if (info)
                items[`${b.type}:${b.targetId}`] = info.name;
        }
        return send(res, 200, { binds: s.binds, groups, items, max: 60 });
    }
    if (sub === 'roblox/binds' && method === 'PUT') {
        const { BIND_TYPES, MAX_BINDS, loadSettings, newBindId, saveSettings } = await import('../roverify/update.js');
        const body = await readJson(req);
        const list = Array.isArray(body?.binds) ? body.binds : null;
        if (!list || list.length > MAX_BINDS)
            throw new HttpError(400, `Send up to ${MAX_BINDS} binds.`);
        const { cleanCondition, ConditionError } = await import('../roverify/custom.js');
        const checkRoles = (raw, label) => {
            const roles = [...new Set((Array.isArray(raw) ? raw : []).map(String))].slice(0, 10);
            for (const r of roles) {
                const role = guild.roles.cache.get(r);
                if (!role || role.id === guild.id || role.managed)
                    throw new HttpError(400, `${label}: one of its roles can't be given out.`);
            }
            return roles;
        };
        const binds = list.map((b, i) => {
            const label = `Bind ${i + 1}`;
            const type = BIND_TYPES.includes(b?.type) ? b.type : null;
            if (!type)
                throw new HttpError(400, `${label}: pick rank, group, guest, asset, pass, badge or custom.`);
            const roles = checkRoles(b.roles, label);
            if (!roles.length)
                throw new HttpError(400, `${label}: pick at least one role.`);
            const prefix = String(b.prefix ?? '').trim().slice(0, 16) || null;
            const nickname = String(b.nickname ?? '').trim().slice(0, 100) || null;
            const priority = Math.max(-1000, Math.min(1000, Math.round(Number(b.priority ?? 0)) || 0));
            const id = /^[0-9a-f]{6}$/.test(String(b.id ?? '')) ? String(b.id) : newBindId();
            const common = { id, type, roles, prefix, priority, nickname };
            if (type === 'custom') {
                try {
                    return { ...common, code: cleanCondition(b.code), min: 0, max: 0 };
                }
                catch (err) {
                    if (err instanceof ConditionError)
                        throw new HttpError(400, `${label}: ${err.message}`);
                    throw err;
                }
            }
            if (['asset', 'pass', 'badge'].includes(type)) {
                if (!/^\d{1,19}$/.test(String(b.targetId ?? '')))
                    throw new HttpError(400, `${label}: the ${type === 'pass' ? 'gamepass' : type} ID is a number.`);
                return { ...common, targetId: String(b.targetId), min: 0, max: 0 };
            }
            if (!/^\d{1,19}$/.test(String(b.groupId ?? '')))
                throw new HttpError(400, `${label}: the group ID is a number.`);
            let min = Math.round(Number(b.min ?? 1)), max = Math.round(Number(b.max ?? b.min ?? 255));
            if (!(min >= 0 && max <= 255 && min <= max))
                throw new HttpError(400, `${label}: ranks go from 0 to 255, lowest first.`);
            return { ...common, groupId: String(b.groupId), min: type === 'rank' ? min : 1, max: type === 'rank' ? max : 255 };
        });
        await loadSettings(guild.id);
        await saveSettings(guild.id, { binds });
        return send(res, 200, { ok: true, binds });
    }
    if (sub === 'roblox/denylist' && method === 'GET') {
        const { loadSettings } = await import('../roverify/update.js');
        const s = await loadSettings(guild.id);
        return send(res, 200, { entries: s.denylists, action: s.denyAction, max: 50 });
    }
    if (sub === 'roblox/denylist' && method === 'PUT') {
        // The whole list, as the binds. A user can be given by username (looked up here) or ID; a group by ID.
        const { MAX_DENY, loadSettings, newBindId, saveSettings } = await import('../roverify/update.js');
        const { cleanCondition, ConditionError } = await import('../roverify/custom.js');
        const { groupInfo, isRobloxId, userByName } = await import('../roverify/roblox.js');
        const body = await readJson(req);
        const list = Array.isArray(body?.entries) ? body.entries : null;
        if (!list || list.length > MAX_DENY)
            throw new HttpError(400, `Send up to ${MAX_DENY} entries.`);
        const before = new Map((await loadSettings(guild.id)).denylists.map((d) => [d.id, d]));
        const entries = [];
        for (const [i, d] of list.entries()) {
            const label = `Entry ${i + 1}`;
            const id = /^[0-9a-f]{6}$/.test(String(d?.id ?? '')) ? String(d.id) : newBindId();
            const reason = String(d?.reason ?? '').trim().slice(0, 200) || null;
            const old = before.get(id);
            if (d?.type === 'custom') {
                try {
                    entries.push({ id, type: 'custom', code: cleanCondition(d.code), reason });
                }
                catch (err) {
                    if (err instanceof ConditionError)
                        throw new HttpError(400, `${label}: ${err.message}`);
                    throw err;
                }
                continue;
            }
            if (d?.type === 'user') {
                if (old?.type === 'user' && old.targetId === String(d.targetId)) {
                    entries.push({ ...old, reason });
                    continue;
                }
                const u = isRobloxId(d.targetId) ? { id: String(d.targetId), name: d.name ? String(d.name).slice(0, 40) : null } : await userByName(d.targetId ?? d.name).catch(() => null);
                if (!u)
                    throw new HttpError(400, `${label}: no Roblox account has that username.`);
                entries.push({ id, type: 'user', targetId: String(u.id), name: u.name, reason });
                continue;
            }
            if (d?.type === 'group') {
                if (old?.type === 'group' && old.targetId === String(d.targetId)) {
                    entries.push({ ...old, reason });
                    continue;
                }
                const g = isRobloxId(d.targetId) ? await groupInfo(String(d.targetId)).catch(() => null) : null;
                if (!g)
                    throw new HttpError(400, `${label}: no Roblox group has that ID.`);
                entries.push({ id, type: 'group', targetId: g.id, name: g.name, reason });
                continue;
            }
            throw new HttpError(400, `${label}: pick user, group or custom.`);
        }
        await saveSettings(guild.id, { denylists: entries });
        return send(res, 200, { ok: true, entries });
    }
    // The verify panel (roverify/panel.js): its look, and posting it.
    if (sub === 'roblox/panel' && method === 'GET') {
        const { loadSettings } = await import('../roverify/update.js');
        const { panelLook, DEFAULT_PANEL } = await import('../roverify/panel.js');
        const { panel } = await loadSettings(guild.id);
        return send(res, 200, { panel: { title: panel.title ?? null, text: panel.text ?? null, color: panel.color ?? null, image: panel.image ?? null, helpUrl: panel.helpUrl ?? null, channelId: panel.channelId ?? null, messageId: panel.messageId ?? null }, look: panelLook(panel), defaults: DEFAULT_PANEL });
    }
    if (sub === 'roblox/panel' && method === 'PUT') {
        const { changePanel, isLink, LIMITS } = await import('../roverify/panel.js');
        const body = await readJson(req);
        const patch = {};
        const str = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());
        if ('title' in body) patch.title = str(body.title)?.slice(0, LIMITS.title) ?? null;
        if ('text' in body) patch.text = str(body.text)?.slice(0, LIMITS.text) ?? null;
        if ('color' in body) {
            const c = str(body.color)?.replace('#', '') ?? null;
            if (c && !/^[0-9a-f]{6}$/i.test(c)) throw new HttpError(400, 'Colours are six-digit hex, like #F0B232.');
            patch.color = c ? c.toUpperCase() : null;
        }
        for (const k of ['image', 'helpUrl']) {
            if (!(k in body)) continue;
            const v = str(body[k]);
            if (v && !isLink(v)) throw new HttpError(400, `${k === 'image' ? 'The picture' : 'The help link'} must be an https link.`);
            patch[k] = v;
        }
        const { edited } = await changePanel(guild, patch);
        return send(res, 200, { ok: true, edited });
    }
    if (sub === 'roblox/panel' && method === 'POST') {
        const { postPanel } = await import('../roverify/panel.js');
        const body = await readJson(req);
        const channel = /^\d{17,20}$/.test(String(body?.channelId ?? '')) ? guild.channels.cache.get(String(body.channelId)) : null;
        if (!channel) throw new HttpError(400, 'Pick a channel.');
        const message = await postPanel(guild, channel).catch((err) => { throw new HttpError(400, err.message); });
        return send(res, 200, { ok: true, url: message.url });
    }
    if (sub === 'roblox/updateall' && method === 'GET') {
        const { jobOf } = await import('../roverify/massupdate.js');
        const job = jobOf(guild.id);
        return send(res, 200, { job: job ? { total: job.total, done: job.done, linked: job.linked, changed: job.changed, kicked: job.kicked, failed: job.failed, startedAt: job.startedAt } : null });
    }
    if (sub === 'roblox/updateall' && method === 'DELETE') {
        const { stopUpdateAll } = await import('../roverify/massupdate.js');
        if (!stopUpdateAll(guild.id))
            throw new HttpError(404, 'Nothing is running.');
        return send(res, 200, { ok: true });
    }
    if (sub === 'roblox/updateall' && method === 'POST') {
        const { startUpdateAll } = await import('../roverify/massupdate.js');
        const { isSetUp, loadSettings } = await import('../roverify/update.js');
        if (!isSetUp(await loadSettings(guild.id)))
            throw new HttpError(400, 'Set up a verified role or a bind first.');
        if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles))
            throw new HttpError(400, 'rival needs Manage Roles here first.');
        const job = await startUpdateAll(guild, { by: session.user.id }).catch((err) => { throw new HttpError(429, err.message); });
        return send(res, 200, { ok: true, job: { total: job.total, done: job.done } });
    }
    if (sub === 'roblox/group' && method === 'GET') {
        const { groupInfo } = await import('../roverify/roblox.js');
        const id = url.searchParams.get('id') ?? '';
        const g = /^\d{1,19}$/.test(id) ? await groupInfo(id).catch(() => null) : null;
        if (!g)
            throw new HttpError(404, 'No Roblox group has that ID.');
        return send(res, 200, g);
    }
    if (sub === 'swearjar/top' && method === 'GET') {
        const rows = await db.select().from(schema.swearCounts).where(eq(schema.swearCounts.guildId, guild.id)).orderBy(desc(schema.swearCounts.count)).limit(10);
        return send(res, 200, { top: rows.filter((r) => r.count > 0).map((r) => { const m = guild.members.cache.get(r.userId); return { id: r.userId, name: m?.displayName ?? null, avatar: m?.displayAvatarURL({ size: 64 }) ?? null, count: r.count }; }) });
    }
    if (sub === 'access' && method === 'GET') {
        const roles = await staffRoles(guild.id);
        return send(res, 200, { roles, owner: session.user.id === guild.ownerId, max: 10 });
    }
    if (sub === 'access' && method === 'PUT') {
        // Only the owner picks who else may use the dashboard, as with `customise dashboard`.
        if (session.user.id !== guild.ownerId)
            throw new HttpError(403, 'Only the server owner can change who may use the dashboard.');
        const body = await readJson(req);
        const ids = [...new Set((Array.isArray(body?.roles) ? body.roles : []).map(String))].filter((id) => /^\d{17,20}$/.test(id) && id !== guild.id && guild.roles.cache.has(id));
        if (ids.length > 10)
            throw new HttpError(400, 'Up to 10 roles.');
        await db.insert(schema.guilds).values({ id: guild.id }).onConflictDoNothing();
        await db.update(schema.guilds).set({ dashboardRoles: ids }).where(eq(schema.guilds.id, guild.id));
        await invalidateGuild(guild.id);
        logger.info({ guild: guild.id, by: session.user.id, roles: ids.length }, 'dashboard access roles changed');
        return send(res, 200, { roles: ids, owner: true, max: 10 });
    }

    const mod = sub.match(/^modules\/([a-z]+)$/);
    if (mod && MODULES[mod[1]]) {
        if (method === 'GET')
            return send(res, 200, { config: await readModule(MODULES[mod[1]], guild.id) });
        if (method === 'PUT') {
            const config = await writeModule(MODULES[mod[1]], guild, await readJson(req));
            if (mod[1] === 'general')
                await refreshOptOuts(client);
            logger.info({ guild: guild.id, module: mod[1], by: session.user.id }, 'dashboard saved settings');
            return send(res, 200, { config });
        }
    }

    /* ---------------------------------------------------------- assistant */
    if (sub === 'assistant' && method === 'GET')
        return send(res, 200, await assistant.about(session.user.id, guild.id));
    if (sub === 'assistant' && method === 'POST') {
        try {
            return send(res, 200, await assistant.ask({
                guild, userId: session.user.id, body: await readJson(req),
                deps: { modules: MODULES, readModule, writeModule, readLogging, writeLogging, logCategories: LOG_CATEGORIES, antinukeRules: ANTINUKE_RULES, onGeneral: () => refreshOptOuts(client) },
            }));
        }
        catch (err) {
            if (err instanceof assistant.AssistantError)
                throw new HttpError(err.status, err.message);
            throw err;
        }
    }

    /* ---------------------------------------------------------- logging */
    if (sub === 'logging' && method === 'GET')
        return send(res, 200, await readLogging(guild.id));
    if (sub === 'logging' && method === 'PUT') {
        await writeLogging(guild, await readJson(req));
        return send(res, 200, { ok: true });
    }

    /* ---------------------------------------------------------- aliases */
    if (sub === 'aliases' && method === 'GET') {
        const list = await db.select().from(schema.commandAliases).where(eq(schema.commandAliases.guildId, guild.id));
        return send(res, 200, { aliases: list.map((a) => ({ alias: a.alias, target: a.target })) });
    }
    if (sub === 'aliases' && method === 'POST') {
        const body = await readJson(req);
        const alias = String(body.alias ?? '').trim().toLowerCase();
        const target = String(body.target ?? '').trim();
        if (!/^[a-z0-9_-]{1,32}$/.test(alias))
            throw new HttpError(400, 'Aliases are 1–32 letters, numbers, - or _.');
        if (!target || target.length > 128 || !client.commands.resolve(target))
            throw new HttpError(400, 'That target is not a rival command.');
        await db.insert(schema.guilds).values({ id: guild.id }).onConflictDoNothing();
        await db.insert(schema.commandAliases).values({ guildId: guild.id, alias, target, createdBy: session.user.id })
            .onConflictDoUpdate({ target: [schema.commandAliases.guildId, schema.commandAliases.alias], set: { target } });
        await invalidateGuild(guild.id);
        return send(res, 200, { ok: true });
    }
    const delAlias = sub.match(/^aliases\/([a-z0-9_-]{1,32})$/);
    if (delAlias && method === 'DELETE') {
        await db.delete(schema.commandAliases).where(and(eq(schema.commandAliases.guildId, guild.id), eq(schema.commandAliases.alias, delAlias[1])));
        await invalidateGuild(guild.id);
        return send(res, 200, { ok: true });
    }

    /* ---------------------------------------------------------- a channel's messages, for "My server" (channelview.js) */
    const seen = sub.match(/^channels\/(\d{17,20})\/messages$/);
    if (seen && (method === 'GET' || method === 'POST')) {
        const { channelMessages, sendAsBounty, ChannelViewError } = await import('./channelview.js');
        try {
            if (method === 'POST')
                return send(res, 200, await sendAsBounty(client, guild, { viewerId: session.user.id, channelId: seen[1], body: await readJson(req) }));
            return send(res, 200, await channelMessages(client, guild, { viewerId: session.user.id, channelId: seen[1], before: url.searchParams.get('before') ?? '' }));
        }
        catch (err) {
            if (err instanceof ChannelViewError)
                throw new HttpError(err.status, err.message);
            throw err;
        }
    }
    /* ---------------------------------------------------------- more of "My server": search, voice, unread, boosts (channelview.js) */
    const finding = sub.match(/^channels\/(\d{17,20})\/search$/);
    if (finding && method === 'GET') {
        const { searchChannel, ChannelViewError } = await import('./channelview.js');
        try {
            return send(res, 200, await searchChannel(client, guild, { viewerId: session.user.id, channelId: finding[1], tab: url.searchParams.get('tab') ?? 'messages', q: url.searchParams.get('q') ?? '' }));
        }
        catch (err) {
            if (err instanceof ChannelViewError)
                throw new HttpError(err.status, err.message);
            throw err;
        }
    }
    if (sub === 'voice' && method === 'GET') {
        const { voiceNow } = await import('./channelview.js');
        return send(res, 200, await voiceNow(guild, session.user.id));
    }
    if (sub === 'channels/last' && method === 'GET') {
        const { lastMessages } = await import('./channelview.js');
        return send(res, 200, await lastMessages(guild, session.user.id));
    }
    if (sub === 'boosters' && method === 'GET') {
        const { boostersOf } = await import('./channelview.js');
        return send(res, 200, boostersOf(guild));
    }
    /* ---------------------------------------------------------- Server Settings in "My server" (serversettings.js) */
    if (sub === 'server' || sub === 'server/upload') {
        const { readServer, changeServer, SettingsError, UPLOAD_OPS } = await import('./serversettings.js');
        try {
            if (sub === 'server' && method === 'GET')
                return send(res, 200, await readServer(client, guild, { viewerId: session.user.id, part: url.searchParams.get('part') ?? '' }));
            if (method === 'POST') {
                const body = await readJson(req);
                const op = String(body?.op ?? '');
                // Pictures only through the upload path, everything else only through the plain one.
                if ((sub === 'server/upload') !== UPLOAD_OPS.includes(op))
                    throw new HttpError(400, 'That change goes to the other address.');
                return send(res, 200, await changeServer(client, guild, { actorId: session.user.id, op, body }));
            }
        }
        catch (err) {
            if (err instanceof SettingsError)
                throw new HttpError(err.status, err.message);
            throw err;
        }
        throw new HttpError(404, 'Not found.');
    }
    /* ---------------------------------------------------------- welcome card designer, bot profile (looks.js) */
    if (/^(greetcard(\/preview)?|botprofile(\/upload)?)$/.test(sub)) {
        const { greetCard, botProfile, SettingsError } = await import('./looks.js');
        try {
            const body = method === 'GET' ? null : await readJson(req);
            const out = sub.startsWith('greetcard')
                ? await greetCard(client, guild, { method, sub, body, query: url.searchParams, viewerId: session.user.id })
                : await botProfile(client, guild, { method, sub, body, actor: session.user.username ?? session.user.id });
            if (out !== undefined)
                return send(res, 200, out);
        }
        catch (err) {
            if (err instanceof SettingsError)
                throw new HttpError(err.status, err.message);
            throw err;
        }
        throw new HttpError(405, 'Not allowed.');
    }
    /* ---------------------------------------------------------- member list (memberlist.js) */
    const listed = sub.match(/^memberlist(?:\/(\d{17,20})(?:\/(ban|kick|timeout|untimeout|roles))?)?$/);
    if (listed) {
        const ACTIONS = { ban: banMember, kick: kickMember, timeout: timeoutMember, untimeout: untimeoutMember, roles: setRoles };
        const who = { viewerId: session.user.id, dev: Boolean(session.dev) };
        try {
            if (!listed[1] && method === 'GET')
                return send(res, 200, await memberList(client, guild, { q: url.searchParams.get('q') ?? '', limit: url.searchParams.get('limit'), ...who }));
            if (listed[1] && !listed[2] && method === 'GET')
                return send(res, 200, await memberCard(client, guild, listed[1], { ...who, mutuals: (url.searchParams.get('mutuals') ?? '').split(',').filter((id) => /^\d{17,20}$/.test(id)).slice(0, 50) }));
            if (listed[1] && listed[2] && method === 'POST')
                return send(res, 200, await ACTIONS[listed[2]](client, guild, { actorId: session.user.id, dev: who.dev, userId: listed[1], body: await readJson(req) }));
        }
        catch (err) {
            if (err instanceof ListError)
                throw new HttpError(err.status, err.message);
            throw err;
        }
        throw new HttpError(404, 'Not found.');
    }

    /* ---------------------------------------------------------- leaderboard */
    if (sub === 'leaderboard' && method === 'GET') {
        const top = await db.select().from(schema.levelUsers).where(eq(schema.levelUsers.guildId, guild.id))
            .orderBy(sql `${schema.levelUsers.xp} DESC`).limit(25).catch(() => []);
        const list = await Promise.all(top.map(async (row) => {
            const member = guild.members.cache.get(row.userId) ?? await guild.members.fetch(row.userId).catch(() => null);
            return { id: row.userId, name: member?.displayName ?? 'Unknown member', avatar: member?.displayAvatarURL({ size: 64, extension: 'png' }) ?? null, xp: row.xp, level: row.level };
        }));
        return send(res, 200, { members: list });
    }

    /* ---------------------------------------------------------- ping on join: try it */
    // Pings the person pressing the button, in the saved channels, exactly as a join would.
    if (sub === 'pingonjoin/test' && method === 'POST') {
        const member = guild.members.cache.get(session.user.id) ?? await guild.members.fetch(session.user.id).catch(() => null);
        if (!member)
            throw new HttpError(400, 'rival can\'t find you in this server, so there is nobody to ping.');
        try {
            const told = joinPing.describeTest(await joinPing.test(guild, member));
            const names = (text) => text.replace(/<#(\d+)>/g, (_, id) => `#${guild.channels.cache.get(id)?.name ?? 'deleted-channel'}`);
            return send(res, told.sent ? 200 : 400, told.sent ? { message: names(told.text), sent: told.sent, failed: told.failed } : { error: names(told.text) });
        }
        catch (err) {
            if (err instanceof joinPing.JoinPingError)
                throw new HttpError(400, [err.message, err.hint].filter(Boolean).join(' '));
            throw err;
        }
    }

    /* ---------------------------------------------------------- voicemaster actions */
    if (sub === 'voicemaster/setup' && method === 'POST') {
        const existing = await readModule(MODULES.voicemaster, guild.id);
        if (existing)
            throw new HttpError(409, 'VoiceMaster is already set up here.');
        const me = guild.members.me;
        if (!me?.permissions.has(PermissionFlagsBits.ManageChannels))
            throw new HttpError(400, 'rival needs Manage Channels to set this up.');
        const category = await guild.channels.create({ name: 'Voice channels', type: ChannelType.GuildCategory });
        const generator = await guild.channels.create({ name: 'Join to create', type: ChannelType.GuildVoice, parent: category });
        const panelChannel = await guild.channels.create({ name: 'voice-controls', type: ChannelType.GuildText, parent: category });
        const panelMessage = await postInterface(panelChannel, client);
        await db.insert(schema.guilds).values({ id: guild.id }).onConflictDoNothing();
        await db.insert(schema.vmConfigs).values({
            guildId: guild.id, generatorChannelId: generator.id, categoryId: category.id,
            interfaceChannelId: panelChannel.id, interfaceMessageId: panelMessage.id,
        });
        await forget(key.vmConfig(guild.id));
        return send(res, 200, { config: await readModule(MODULES.voicemaster, guild.id) });
    }
    if (sub === 'voicemaster/reset' && method === 'POST') {
        const removed = await client.voicemaster?.resetGuild(guild);
        return send(res, 200, { ok: true, removed: removed ?? 0 });
    }
    /* ---------------------------------------------------------- embeds */
    // Saved embeds are the same rows `embed save` / `embed load` use in Discord.
    if (sub === 'embeds' && method === 'GET') {
        const rows = await db.select().from(schema.savedEmbeds).where(eq(schema.savedEmbeds.guildId, guild.id));
        return send(res, 200, {
            items: rows.sort((a, b) => b.updatedAt - a.updatedAt).map((r) => ({
                name: r.name, content: r.content, embed: r.payload, buttons: r.buttons, createdBy: r.createdBy, updatedAt: r.updatedAt,
            })),
        });
    }
    if (sub === 'embeds' && method === 'POST') {
        const body = await readJson(req);
        const name = embedName(body.name);
        if (!name)
            throw new HttpError(400, 'Give it a name made of letters or numbers.');
        const row = {
            payload: cleanEmbed(body.embed, 1), buttons: cleanButtons(body.buttons),
            content: embedText(body.content, 2000) ?? null, updatedAt: new Date(),
        };
        await db.insert(schema.savedEmbeds).values({ guildId: guild.id, name, createdBy: session.user.id, ...row })
            .onConflictDoUpdate({ target: [schema.savedEmbeds.guildId, schema.savedEmbeds.name], set: row });
        logger.info({ guild: guild.id, name, by: session.user.id }, 'dashboard saved an embed');
        return send(res, 200, { ok: true, name });
    }
    const savedEmbed = sub.match(/^embeds\/([a-z0-9_-]{1,32})$/);
    if (savedEmbed && savedEmbed[1] !== 'send' && method === 'DELETE') {
        await db.delete(schema.savedEmbeds).where(and(eq(schema.savedEmbeds.guildId, guild.id), eq(schema.savedEmbeds.name, savedEmbed[1])));
        return send(res, 200, { ok: true });
    }
    if (sub === 'embeds/send' && method === 'POST') {
        const body = await readJson(req);
        const channel = guild.channels.cache.get(String(body.channelId ?? ''));
        if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type))
            throw new HttpError(400, 'Pick a text channel.');
        const missing = channel.permissionsFor(guild.members.me)
            ?.missing([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]) ?? [];
        if (missing.length)
            throw new HttpError(403, `rival needs ${missing.join(', ')} in #${channel.name}.`);
        const member = session.dev ? null : await guild.members.fetch(session.user.id).catch(() => null);
        if (!session.dev && !member?.permissionsIn(channel).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]))
            throw new HttpError(403, `You cannot send messages in #${channel.name}.`);
        const message = cleanMessage(body);
        const rate = await consume(`bounty:dash:send:${guild.id}`, 6, 60_000);
        if (rate.limited)
            throw new HttpError(429, 'That is a lot of messages at once. Wait a moment and try again.');
        // Role and @everyone pings only for someone allowed to make them there.
        const everyone = session.dev || member?.permissionsIn(channel).has(PermissionFlagsBits.MentionEveryone);
        let sent;
        try {
            sent = await channel.send({
                content: message.content, embeds: message.embeds, components: message.components,
                allowedMentions: { parse: everyone ? ['users', 'roles', 'everyone'] : ['users'] },
                // A real embed, exactly as designed, not a converted card.
                legacyEmbeds: true,
            });
        }
        catch (err) {
            throw new HttpError(400, `Discord did not accept that: ${err.message}`);
        }
        logger.info({ guild: guild.id, channel: channel.id, by: session.user.id }, 'dashboard sent an embed');
        return send(res, 200, { ok: true, url: sent.url });
    }
    /* ---------------------------------------------------------- list tabs */
    try {
        const body = method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req);
        // _actor is set here, after the spread, so a request can never claim to be someone else.
        const out = await collections(client, guild, sub, method, { ...body, _actor: session.user.id });
        if (out !== undefined)
            return send(res, 200, out);
    }
    catch (err) {
        if (err instanceof DashError)
            throw new HttpError(err.status, err.message);
        throw err;
    }
    throw new HttpError(404, 'Not found.');
}

/** The port the API listens on, once it does (the AI builder's preview pages need the public address). */
let listeningPort = null;
export const apiPort = () => listeningPort;
export function startDashboard(client) {
    startHealthSampler(client);
    // A panel host (Pterodactyl: Wispbyte, HidenCloud and the like) opens one port for the bot and names it in
    // SERVER_PORT. That is the only port the website can reach, so it wins over the number written in .env,
    // and the same .env works on any such host. Railway, Render and similar hand theirs over in PORT.
    const hostPort = Number(process.env.SERVER_PORT || 0);
    const port = hostPort || Number(process.env.DASHBOARD_PORT || process.env.PORT || 0);
    if (hostPort && process.env.DASHBOARD_PORT && Number(process.env.DASHBOARD_PORT) !== hostPort)
        logger.warn({ port: hostPort, dashboardPort: Number(process.env.DASHBOARD_PORT) }, 'this host opened a different port (SERVER_PORT) from DASHBOARD_PORT in .env: using the host\'s. The website\'s BOT_API_URL must end in this port');
    if (!port) {
        logger.info('dashboard disabled — set DASHBOARD_PORT to serve the website API');
        void import('./sitestore.js').then((m) => m.report('api-off', { hostPort: null, envPort: null })).catch(() => undefined);
        return;
    }
    const cfg = site();
    if (cfg.split) {
        // Pages this server hands out may also call the API at its own address.
        SECURITY_HEADERS['content-security-policy'] = SECURITY_HEADERS['content-security-policy']
            .replace("connect-src 'self' https://discord.com", `connect-src 'self' https://discord.com ${cfg.apiOrigin}`);
        logger.info({ site: cfg.publicUrl, api: cfg.apiUrl, sameSite: cfg.sameSite, origins: [...cfg.allowed] }, 'website and API are on different addresses: CORS enabled for the site');
    }
    // Has the website ever sent a fully signed request? Then the older signature is not accepted (sitesig.js).
    void (async () => { if ((await redis.get(SIG2_SEEN)) === '1') sigState.v2Seen = true; })().catch(() => undefined);
    const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        // A site the AI builder is making, for a minute, so it can be photographed (modules/ai/preview.js).
        if (url.pathname.startsWith('/preview/')) {
            void import('../ai/preview.js').then((m) => m.servePreview(req, res, url.pathname)).catch(() => { if (!res.writableEnded) { res.writeHead(404); res.end(); } });
            return;
        }
        const isApi = url.pathname.startsWith('/api/');
        if (isApi) {
            const allowed = applyCors(req, res);
            // The browser's pre-flight before a call that sends cookies or our x-bounty header.
            if (req.method === 'OPTIONS') {
                res.writeHead(allowed ? 204 : 403, allowed ? {
                    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
                    'access-control-allow-headers': 'content-type, x-bounty',
                    'access-control-max-age': '600',
                    'cache-control': 'no-store',
                } : { 'cache-control': 'no-store' });
                res.end();
                return;
            }
        }
        if (!isApi) {
            // The website is hosted separately; this process only answers /api/.
            send(res, 404, { error: 'Not found.' });
            return;
        }
        const handler = api(client, req, res, url);
        void handler.catch((err) => {
            if (res.writableEnded)
                return;
            if (err instanceof HttpError)
                return send(res, err.status, { error: err.message });
            logger.error({ err, path: url.pathname }, 'dashboard request failed');
            send(res, 500, { error: 'Something went wrong on our side. It has been logged.' });
        });
    });
    server.listen(port, () => {
        listeningPort = port;
        logger.info({ url: `http://localhost:${port}` }, 'dashboard API listening');
        // A note the website can read (sitestore.js): which port this is and where the number came from.
        void import('./sitestore.js').then((m) => m.report('api-listening', { port, hostPort: hostPort || null, envPort: Number(process.env.DASHBOARD_PORT || process.env.PORT || 0) || null, upSeconds: Math.round(process.uptime()) })).catch(() => undefined);
        // Tell the website where this is, so the dashboard connects without BOT_API_URL typed in (sitelink.js).
        void import('./sitelink.js').then((m) => m.startSiteLink(port)).catch((err) => logger.warn({ err }, 'website link failed to start'));
    });
    server.on('error', (err) => {
        logger.error({ err, port }, `the dashboard API could not listen on port ${port}: the website can't reach rival until this is fixed`);
        void import('./sitestore.js').then((m) => m.report('api-listen-error', { port, hostPort: hostPort || null, code: err?.code ?? null, message: String(err?.message ?? '').slice(0, 160) })).catch(() => undefined);
    });
    const refresh = () => void refreshOptOuts(client).catch(() => undefined);
    if (client.isReady())
        refresh();
    else
        client.once('clientReady', refresh);
    setInterval(refresh, 5 * 60_000).unref();
}
