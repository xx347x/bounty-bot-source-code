import { premiumOff } from '../../../core/premium.js';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, FileBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, ThumbnailBuilder, SectionBuilder } from 'discord.js';
import { emoji } from '../../../core/emoji.js';
import { card, statPlain, statBlock } from '../../../core/branding.js';
import { cid } from '../../../core/client.js';
import { badgesOf, badgeRow, badgeIcon } from '../../../core/badges.js';
/**
 * Biolink lookups (guns.lol, haunt.gg, Linktree…).
 *
 * The page is scraped (OpenGraph tags, inline JSON, Next.js data, links) and nothing else: no AI reads it
 * (hesis, 2026-11-27: "I don't want an ai to go to their website, just scrape"). The card shows the profile,
 * its picture, the background (a video plays in Discord) and the profile's song as a file Discord can play.
 * When a site turns the scraper away the card says so and hands over the link, and the reason is logged.
 */
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UpstreamError, UsageError } from '../../../core/errors.js';
import { consume, remember } from '../../../core/cache.js';
import { aiLookup, link, list, num, picture, text as aiText, viaName } from '../../../core/aiweb.js';
import { logger } from '../../../core/logger.js';
/** Known biolink hosts and how their profile URLs are shaped. */
const SITES = {
    'guns.lol': { url: (s) => `https://guns.lol/${s}`, label: 'guns.lol' },
    'haunt.gg': { url: (s) => `https://haunt.gg/${s}`, label: 'haunt.gg' },
    'fakecrime.bio': { url: (s) => `https://fakecrime.bio/${s}`, label: 'fakecrime.bio' },
    'e-z.bio': { url: (s) => `https://e-z.bio/${s}`, label: 'e-z.bio' },
    'cutz.lol': { url: (s) => `https://cutz.lol/${s}`, label: 'cutz.lol' },
    'gxrl.lol': { url: (s) => `https://gxrl.lol/${s}`, label: 'gxrl.lol' },
    'tilde.gg': { url: (s) => `https://tilde.gg/${s}`, label: 'tilde.gg' },
    'solo.to': { url: (s) => `https://solo.to/${s}`, label: 'solo.to' },
    'beacons.ai': { url: (s) => `https://beacons.ai/${s}`, label: 'beacons.ai' },
    'bio.link': { url: (s) => `https://bio.link/${s}`, label: 'bio.link' },
    'linktr.ee': { url: (s) => `https://linktr.ee/${s}`, label: 'Linktree' },
    // bounty Premium sites.
    'feds.lol': { url: (s) => `https://feds.lol/${s}`, label: 'feds.lol', premium: true },
    'miwa.lol': { url: (s) => `https://miwa.lol/${s}`, label: 'miwa.lol', premium: true },
    'ysn.lol': { url: (s) => `https://ysn.lol/${s}`, label: 'ysn.lol', premium: true },
    'slat.cc': { url: (s) => `https://slat.cc/${s}`, label: 'slat.cc', premium: true },
    'lnk.bio': { url: (s) => `https://lnk.bio/${s}`, label: 'Lnk.Bio', premium: true },
    'taplink.cc': { url: (s) => `https://taplink.cc/${s}`, label: 'Taplink', premium: true },
    'allmylinks.com': { url: (s) => `https://allmylinks.com/${s}`, label: 'AllMyLinks', premium: true },
    'linkin.bio': { url: (s) => `https://linkin.bio/${s}`, label: 'linkin.bio', premium: true },
    'msha.ke': { url: (s) => `https://msha.ke/${s}`, label: 'Milkshake', premium: true },
    'campsite.bio': { url: (s) => `https://campsite.bio/${s}`, label: 'Campsite', premium: true },
    'about.me': { url: (s) => `https://about.me/${s}`, label: 'about.me', premium: true },
    'hoo.be': { url: (s) => `https://hoo.be/${s}`, label: 'hoo.be', premium: true },
    'stan.store': { url: (s) => `https://stan.store/${s}`, label: 'Stan', premium: true },
    'linkr.bio': { url: (s) => `https://linkr.bio/${s}`, label: 'Linkr', premium: true },
    'carrd.co': { url: (s) => `https://${s}.carrd.co`, label: 'Carrd', premium: true },
};
/** Any other `https://site/name` link a premium user pastes becomes a site for as long as the bot runs. */
const ADHOC_MAX = 300;
let adhocCount = 0;
function adhocSite(link) {
    let u;
    try {
        u = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`);
    }
    catch {
        return null;
    }
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const known = Object.keys(SITES).find((k) => k === host);
    const parts = u.pathname.split('/').filter(Boolean);
    // name.carrd.co style
    const sub = host.match(/^([\w-]+)\.carrd\.co$/);
    if (sub)
        return { key: 'carrd.co', slug: sub[1] };
    if (!parts.length || !/^[\w.-]{1,40}$/.test(parts[0].replace(/^@/, '')) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host))
        return null;
    if (!known) {
        if (adhocCount >= ADHOC_MAX)
            return null;
        SITES[host] = { url: (x) => `https://${host}/${x}`, label: host, premium: true, adhoc: true };
        adhocCount++;
    }
    return { key: host, slug: parts[0].replace(/^@/, '') };
}
const ALIASES = {
    guns: 'guns.lol', gunslol: 'guns.lol', haunt: 'haunt.gg', fakecrime: 'fakecrime.bio', ez: 'e-z.bio',
    cutz: 'cutz.lol', gxrl: 'gxrl.lol', tilde: 'tilde.gg', solo: 'solo.to',
    beacons: 'beacons.ai', linktree: 'linktr.ee', bio: 'bio.link',
    feds: 'feds.lol', miwa: 'miwa.lol', ysn: 'ysn.lol', slat: 'slat.cc', lnk: 'lnk.bio', lnkbio: 'lnk.bio', taplink: 'taplink.cc',
    allmylinks: 'allmylinks.com', aml: 'allmylinks.com', linkinbio: 'linkin.bio', milkshake: 'msha.ke', mshake: 'msha.ke',
    campsite: 'campsite.bio', aboutme: 'about.me', hoobe: 'hoo.be', stan: 'stan.store', linkr: 'linkr.bio', carrd: 'carrd.co',
};
export const decode = (value) => String(value ?? '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/<[^>]{0,40}>/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
/* ------------------------------------------------------------------ profile data */

const NS = 'biolink';
const SOCIAL_HOSTS = {
    'discord.gg': 'discord', 'discord.com': 'discord', 't.me': 'telegram', 'telegram.me': 'telegram', 'open.spotify.com': 'spotify',
    'spotify.com': 'spotify', 'instagram.com': 'instagram', 'tiktok.com': 'tiktok', 'twitter.com': 'twitter', 'x.com': 'x',
    'youtube.com': 'youtube', 'youtu.be': 'youtube', 'github.com': 'github', 'twitch.tv': 'twitch', 'steamcommunity.com': 'steam',
    'snapchat.com': 'snapchat', 'reddit.com': 'reddit', 'soundcloud.com': 'soundcloud', 'roblox.com': 'roblox', 'cash.app': 'cashapp',
    'paypal.me': 'paypal', 'facebook.com': 'facebook', 'pinterest.com': 'pinterest', 'last.fm': 'lastfm', 'kick.com': 'kick',
};
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const toSeconds = (v) => {
    if (v == null || v === '')
        return null;
    const n = typeof v === 'number' ? v : Date.parse(String(v));
    if (!Number.isFinite(n))
        return null;
    return Math.floor(n > 1e11 ? n / 1000 : n > 1e9 ? n : n / 1000);
};
const hex = (v) => (/^#?[0-9a-f]{3,8}$/i.test(String(v ?? '').trim()) ? `#${String(v).trim().replace(/^#/, '')}` : '');

/* ------------------------------------------------------------------ the scraper (2026-11-27: first again) */
/** A normal browser's headers: several of these sites turn away anything that says it is a bot. */
const BROWSER = {
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'en-GB,en;q=0.9',
};
/** A bot-check page (Cloudflare and friends) answered with 200. */
const BLOCKED = /cf-browser-verification|challenge-platform|Just a moment\.\.\.|Attention Required! \| Cloudflare/i;
/** Reads the OpenGraph tags a page publishes for link previews. */
export async function preview(url) {
    return remember(`bounty:biolink:${url}`, 300, async () => {
        const response = await fetch(url, {
            headers: BROWSER,
            redirect: 'follow',
            signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        if (!response)
            throw new UpstreamError('That site did not respond in time.');
        if (response.status === 404)
            return { status: 404 };
        if (!response.ok)
            return { status: response.status };
        // Only the head is needed, and some of these pages are enormous.
        const html = (await response.text()).slice(0, 60_000);
        if (BLOCKED.test(html))
            return { status: 403 };
        const meta = (property) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']+)`, 'i'))?.[1]
            ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${property}["']`, 'i'))?.[1];
        return {
            status: 200,
            title: decode(meta('og:title') ?? html.match(/<title>([^<]+)/i)?.[1] ?? ''),
            description: decode(meta('og:description') ?? meta('description') ?? ''),
            image: meta('og:image'),
        };
    });
}

const str = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const httpUrl = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : '');

/** Finds the first value stored under any of `names` (case-insensitive), anywhere in a JSON tree. */
function deepFind(root, names, test = () => true) {
    const want = new Set(names.map((n) => n.toLowerCase()));
    const queue = [root];
    let seen = 0;
    while (queue.length && seen++ < 20_000) {
        const node = queue.shift();
        if (!node || typeof node !== 'object')
            continue;
        for (const [k, v] of Object.entries(node)) {
            if (want.has(k.toLowerCase()) && v != null && v !== '' && test(v))
                return v;
        }
        for (const v of Object.values(node))
            if (v && typeof v === 'object')
                queue.push(v);
    }
    return undefined;
}

/** Every JSON blob a page ships inline (Next.js data, JSON-LD, app state). */
function inlineJson(html) {
    const blobs = [];
    const add = (text) => { try { blobs.push(JSON.parse(text)); } catch { /* not JSON after all */ } };
    for (const m of html.matchAll(/<script[^>]*(?:type=["']application\/(?:ld\+)?json["']|id=["']__(?:NEXT|NUXT)_DATA__["'])[^>]*>([\s\S]*?)<\/script>/gi))
        add(m[1]);
    // `window.__INITIAL_STATE__ = {...};` style state, read with a brace counter so nested objects survive.
    for (const m of html.matchAll(/window\.(?:__[A-Za-z_]+__|[A-Za-z_]*(?:state|data|profile|user)[A-Za-z_]*)\s*=\s*(?=[{[])/gi)) {
        let depth = 0, inStr = false, esc = false;
        const start = m.index + m[0].length;
        for (let i = start; i < html.length && i - start < 300_000; i++) {
            const ch = html[i];
            if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
            if (ch === '"') inStr = true;
            else if (ch === '{' || ch === '[') depth++;
            else if (ch === '}' || ch === ']') { if (--depth === 0) { add(html.slice(start, i + 1)); break; } }
        }
    }
    // Next.js app router streams its data as `self.__next_f.push([1,"id:{json}\n"])` chunks.
    const flight = [];
    for (const m of html.matchAll(/self\.__next_f\.push\(\[\d+,("(?:[^"\\]|\\.)*")\]\)/g)) {
        try { flight.push(JSON.parse(m[1])); } catch { /* skip */ }
    }
    for (const line of flight.join('').split('\n')) {
        const body = line.match(/^[0-9a-f]+:([[{].*)$/i)?.[1];
        if (body)
            add(body);
    }
    return blobs;
}

/** Turns a page's HTML into the pieces the card shows. Anything the page does not publish is left out. */
export function parseProfile(html, { slug, url, siteLabel }, og, given = []) {
    const blobs = [...given, ...inlineJson(html)];
    const root = blobs.length ? blobs : null;
    const find = (names, test) => {
        for (const b of root ?? []) {
            const v = deepFind(b, names, test);
            if (v !== undefined)
                return v;
        }
        return undefined;
    };
    const meta = (property) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']+)`, 'i'))?.[1]
        ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${property}["']`, 'i'))?.[1];

    const name = decode(str(find(['displayName', 'display_name', 'name', 'nickname'], (v) => typeof v === 'string')) || og.title?.replace(/[|\-–—].*$/, '') || '').trim() || slug;
    const username = str(find(['username', 'handle', 'alias'], (v) => typeof v === 'string')) || slug;

    // Bio: the description, one line per line.
    const bioRaw = str(find(['bio', 'description'], (v) => typeof v === 'string')) || og.description || '';
    const bio = decode(bioRaw).slice(0, 300);

    // Links: JSON `links`/`socials` first, then plain anchors in the HTML.
    const found = [];
    const addLink = (label, href, social = false) => {
        const u = httpUrl(href);
        if (u && !found.some((f) => f.url === u) && hostOf(u) !== hostOf(url))
            found.push({ label: decode(str(label)).slice(0, 60) || hostOf(u), url: u, social });
    };
    for (const key of ['links', 'socials', 'socialLinks', 'buttons']) {
        const arr = find([key], Array.isArray);
        for (const item of arr ?? [])
            addLink(item?.title ?? item?.label ?? item?.name ?? item?.platform ?? item?.social ?? item?.type, item?.url ?? item?.href ?? item?.link ?? item?.value);
        // guns.lol keeps socials as one object: { telegram: 'https://t.me/…', spotify: 'https://…' }.
        const map = find([key], (v) => v && typeof v === 'object' && !Array.isArray(v));
        for (const [name, value] of Object.entries(map ?? {}))
            addLink(name, typeof value === 'string' ? value : value?.url ?? value?.link ?? value?.value, true);
    }
    for (const m of html.matchAll(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi))
        addLink(m[2].replace(/<[^>]+>/g, ' '), m[1]);
    const connections = [], buttons = [];
    for (const l of found) {
        const social = l.social ? l.label.toLowerCase() : SOCIAL_HOSTS[hostOf(l.url)];
        if (social)
            connections.push({ label: social, url: l.url });
        else
            buttons.push({ label: l.label.replace(/^https?:\/\//, ''), url: l.url });
    }

    const verified = find(['verified', 'isVerified', 'is_verified'], (v) => typeof v === 'boolean') === true;
    const badgeList = find(['badges', 'user_badges', 'userBadges'], Array.isArray) ?? [];
    // guns.lol: `alias` is one name (or a list), shown on the card as aliases.
    const aliasRaw = find(['aliases', 'alias'], (v) => Array.isArray(v) || (typeof v === 'string' && /^[\w.-]{1,40}$/.test(v.replace(/^\//, ''))));
    const aliasList = Array.isArray(aliasRaw) ? aliasRaw : aliasRaw ? [String(aliasRaw).replace(/^\//, '')] : [];
    const views = str(find(['views', 'viewCount', 'profileViews', 'view_count', 'page_views', 'pageViews', 'visits'], (v) => typeof v === 'number' || /^[\d,.]+$/.test(String(v))))
        || html.match(/([\d][\d,.]*\s?[kKmM]?)\s*(?:profile\s*)?views/i)?.[1]?.trim() || '';
    const viewsFmt = /^\d[\d,]*$/.test(views) ? Number(views.replace(/,/g, '')).toLocaleString('en-US') : views;
    const uid = str(find(['uid', 'userNumber', 'uidNumber'], (v) => typeof v === 'number' || /^\d+$/.test(String(v))));
    const joined = toSeconds(find(['account_created', 'accountCreated', 'createdAt', 'created_at', 'joined', 'joinedAt', 'registeredAt']));

    const dRaw = find(['discord'], (v) => v && typeof v === 'object' && !Array.isArray(v)) ?? {};
    const discordId = str(dRaw.id ?? dRaw.userId ?? dRaw.user_id) || str(find(['discord_id', 'discordId', 'discord_user_id'], (v) => /^\d{17,20}$/.test(String(v))));
    const discord = {
        username: str(dRaw.username ?? dRaw.name),
        id: /^\d{17,20}$/.test(discordId) ? discordId : '',
        avatar: httpUrl(dRaw.avatar ?? dRaw.avatarUrl ?? dRaw.avatar_url),
        badges: Array.isArray(dRaw.badges) ? dRaw.badges.map((b) => str(b?.name ?? b)).filter(Boolean) : [],
    };

    const pick = (names) => str(find(names, (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'));
    const abs = (v) => {
        if (typeof v !== 'string' || !v.trim() || /^(data|blob|javascript):/i.test(v.trim()))
            return '';
        try { return new URL(v.trim().replace(/\\\//g, '/'), url).href; } catch { return ''; }
    };
    const custom = {
        Font: pick(['font', 'fontFamily', 'font_family']), Layout: pick(['layout', 'profile_layout', 'profileLayout']),
        'Cursor effect': pick(['cursorEffect', 'cursor_effect', 'cursor_effects', 'cursorEffects']),
        Presence: (() => { const p = find(['presence', 'showPresence', 'discord_presence', 'presence_enabled', 'show_presence'], (v) => typeof v === 'boolean'); return p === undefined ? '' : p ? 'enabled' : 'disabled'; })(),
    };
    const colourOf = (names) => hex(pick(names));
    const colours = {
        Page: colourOf(['pageColor', 'pageColour', 'page_color', 'accent_color', 'accentColor']), Text: colourOf(['textColor', 'text_color']),
        Background: colourOf(['backgroundColor', 'background_color', 'bgColor', 'bg_color']),
    };
    let g1 = colourOf(['gradientFrom', 'gradientStart', 'gradient_start', 'gradient_1', 'gradient1', 'gradient_color_1', 'gradientColor1']);
    let g2 = colourOf(['gradientTo', 'gradientEnd', 'gradient_end', 'gradient_2', 'gradient2', 'gradient_color_2', 'gradientColor2']);
    if (!g1 || !g2) {
        const g = find(['gradient', 'gradient_colors', 'gradientColors'], (v) => (Array.isArray(v) && v.length >= 2) || (v && typeof v === 'object'));
        const pair = Array.isArray(g) ? g : g ? [g.from ?? g.start ?? g[0], g.to ?? g.end ?? g[1]] : [];
        if (hex(pair[0]) && hex(pair[1])) { g1 = hex(pair[0]); g2 = hex(pair[1]); }
    }
    const themeColor = meta('theme-color');
    if (!colours.Page && themeColor)
        colours.Page = themeColor;
    // The second tab can be a word or { discord: 'https://…' }; custom badges a list of { name, icon }.
    const tabRaw = find(['secondTab', 'second_tab'], (v) => typeof v === 'string' || (v && typeof v === 'object'));
    const tabEntry = tabRaw && typeof tabRaw === 'object' ? Object.entries(tabRaw).find(([, v]) => typeof v === 'string' && v) : null;
    const secondTab = typeof tabRaw === 'string' ? tabRaw : tabEntry ? (httpUrl(tabEntry[1]) ? `[${tabEntry[0]}](${tabEntry[1]})` : tabEntry[0]) : '';
    const cbRaw = find(['customBadges', 'custom_badges'], (v) => Array.isArray(v) || typeof v === 'string');
    const customBadges = Array.isArray(cbRaw)
        ? cbRaw.map((b) => (typeof b === 'string' ? b : b?.name ?? b?.title ?? '')).filter(Boolean).map((n) => decode(String(n)).slice(0, 30)).slice(0, 8).join(', ')
        : str(cbRaw);
    const extra = {
        'Second tab': secondTab, 'Custom badges': customBadges,
        Cursor: abs(find(['custom_cursor', 'customCursor', 'cursor', 'cursorUrl', 'cursor_url'], (v) => typeof v === 'string' && /^(https?:)?\/\/|^\//.test(v))),
    };

    // The picture, the background and the song. Pages keep them under many names and often as paths (/uploads/…),
    // so each is looked for in the page's data first, then in its tags, then as any such file named in the HTML.
    const mediaLike = (re) => (v) => typeof v === 'string' && (re.test(v) || (/^(https?:)?\/\/|^\//.test(v) && !/^#|^rgb/i.test(v) && !/\.(css|js|json|html?)(\?|$)/i.test(v)));
    const VIDEO = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;
    const IMAGE = /\.(png|jpe?g|gif|webp|avif)(\?|#|$)/i;
    const AUDIO = /\.(mp3|ogg|oga|m4a|wav|opus|aac|flac)(\?|#|$)/i;
    const fileIn = (re) => {
        for (const m of html.matchAll(/["'(]((?:https?:)?\/\/[^"'()\s<>]+|\/[^"'()\s<>]+)["')]/g)) {
            if (re.test(m[1]))
                return abs(m[1]);
        }
        return '';
    };
    // guns.lol's page data: props.pageProps.data.config, with the background under `url`.
    const gunsCfg = (() => {
        for (const b of root ?? []) {
            const c = b?.props?.pageProps?.data?.config ?? b?.pageProps?.data?.config;
            if (c && typeof c === 'object')
                return c;
        }
        return null;
    })();
    const avatar = (typeof gunsCfg?.avatar === 'string' ? abs(gunsCfg.avatar) : '') || abs(find(['avatar', 'avatarUrl', 'avatar_url', 'avatarURL', 'profilePicture', 'profile_picture', 'profileImage', 'profile_image', 'pfp', 'pfpUrl', 'pfp_url', 'picture'], mediaLike(IMAGE)))
        || abs(meta('og:image')) || abs(og.image) || '';
    const bgData = abs(find(['backgroundVideo', 'background_video', 'videoBackground', 'bgVideo', 'background', 'backgroundUrl', 'background_url', 'backgroundURL', 'backgroundImage', 'background_image', 'bg', 'bgUrl', 'bg_url', 'video'], mediaLike(/./)));
    const background = (bgData && (VIDEO.test(bgData) || IMAGE.test(bgData) || !AUDIO.test(bgData)) ? bgData : '')
        || (typeof gunsCfg?.url === 'string' ? abs(gunsCfg.url) : '')
        || abs(meta('og:video') ?? meta('og:video:url') ?? meta('og:video:secure_url')) || fileIn(VIDEO) || '';
    // A song can be a plain address or a list of tracks ({ url, title }). Every track is kept for the
    // "~ (audio 1)" buttons; the first also goes out as a file Discord plays.
    let song = '', songTitle = '';
    const songs = [];
    const tracks = find(['audios', 'songs', 'tracks', 'music', 'playlist', 'audio'], Array.isArray) ?? (Array.isArray(gunsCfg?.audio) ? gunsCfg.audio : null);
    for (const t of tracks ?? []) {
        const u = abs(typeof t === 'string' ? t : t?.url ?? t?.src ?? t?.file ?? t?.audio ?? t?.link);
        if (u && !songs.some((x) => x.url === u))
            songs.push({ url: u, title: decode(str(t?.title ?? t?.name ?? t?.songName ?? '')).slice(0, 60) });
    }
    if (songs.length) {
        song = songs[0].url;
        songTitle = songs[0].title;
    }
    if (!song)
        song = abs(find(['audio', 'audioUrl', 'audio_url', 'audioURL', 'music', 'musicUrl', 'music_url', 'song', 'songUrl', 'song_url', 'track', 'trackUrl', 'sound', 'soundUrl'], mediaLike(AUDIO)))
            || abs(meta('og:audio') ?? meta('og:audio:url') ?? meta('og:audio:secure_url')) || fileIn(AUDIO);
    if (song && !songs.length)
        songs.push({ url: song, title: '' });
    if (song && !songTitle)
        songTitle = decode(str(find(['songTitle', 'song_title', 'songName', 'audioTitle', 'audio_title', 'trackName', 'musicTitle'], (v) => typeof v === 'string') ?? ''));
    return {
        siteLabel, slug, url, name, username, verified,
        badges: badgeList.map((b) => str(b?.name ?? b)).filter(Boolean),
        aliases: aliasList.map((a) => str(a?.name ?? a)).filter(Boolean).slice(0, 5),
        uid, bio, views: viewsFmt, joined,
        banner: background && background !== avatar ? background : '',
        avatar,
        song, songTitle: songTitle.slice(0, 80), songs: songs.slice(0, 5),
        buttons: buttons.slice(0, 10), connections: connections.slice(0, 12),
        discord, custom, colours, gradient: g1 && g2 ? [g1, g2] : null, extra,
    };
}

/**
 * A site's own lookup API, where it has one and its key is in .env (hesis adds keys himself; none is ever written in
 * the code). Used first, because several of these sites put a bot check in front of their pages for servers like
 * bounty's (haunt.gg answers bounty's server with 403). Returns the parsed profile, { status: 404 }, or null to scrape.
 */
const SITE_APIS = {
    // https://help.haunt.gg/api/lookup/user: X-API-Key with the lookup:user permission (granted by haunt's staff);
    // the older account-key endpoint (/api/lookup/username/<name>?key=) is tried after it.
    'haunt.gg': {
        key: () => process.env.HAUNT_API_KEY?.trim(),
        calls: (slug, key) => [
            [`https://haunt.gg/api/lookup/user?type=username&value=${encodeURIComponent(slug)}&profile=true&badges=true&links=true&audio=true`, { headers: { 'x-api-key': key, accept: 'application/json' } }],
            [`https://haunt.gg/api/lookup/username/${encodeURIComponent(slug)}`, { headers: { authorization: `Bearer ${key}`, accept: 'application/json' } }],
        ],
    },
};
async function apiProfile(siteKey, slug) {
    const api = SITE_APIS[siteKey];
    const key = api?.key();
    if (!key)
        return null;
    const site = SITES[siteKey];
    const url = site.url(slug);
    return remember(`bounty:biolink:api:${siteKey}:${slug.toLowerCase()}`, 900, async () => {
        for (const [endpoint, init] of api.calls(slug, key)) {
            const res = await fetch(endpoint, { ...init, signal: AbortSignal.timeout(8000) }).catch(() => null);
            if (!res)
                continue;
            if (res.status === 404)
                return { status: 404 };
            if (!res.ok) {
                logger.warn({ site: site.label, status: res.status }, 'biolink: the site\'s API refused the key');
                continue;
            }
            const data = await res.json().catch(() => null);
            if (!data || data.success === false)
                continue;
            return { status: 200, ...parseProfile('', { slug, url, siteLabel: site.label }, { title: '', description: '', image: '' }, [data]) };
        }
        return null;
    });
}

/** Loads (and caches for 15 minutes) the parsed profile; the Customization/Discord buttons reload it from here. */
async function scrapeProfile(siteKey, slug) {
    const site = SITES[siteKey];
    if (!site)
        return { status: 404 };
    const fromApi = await apiProfile(siteKey, slug).catch((err) => {
        logger.warn({ site: site.label, err: err?.message }, 'biolink: the site\'s API did not answer');
        return null;
    });
    if (fromApi)
        return fromApi;
    const url = site.url(slug);
    const og = await preview(url);
    if (og.status !== 200) {
        if (og.status !== 404)
            logger.warn({ site: site.label, slug, status: og.status }, 'biolink: the site turned the scraper away');
        return { status: og.status, url, site };
    }
    return remember(`bounty:biolink:profile:${siteKey}:${slug}`, 900, async () => {
        const html = await fetch(url, { headers: BROWSER, signal: AbortSignal.timeout(10_000) })
            .then((r) => r.text()).catch(() => '');
        if (!html)
            logger.warn({ site: site.label, slug }, 'biolink: the page answered once, then not again');
        return { status: 200, ...parseProfile(html.slice(0, 400_000), { slug, url, siteLabel: site.label }, og) };
    });
}

/**
 * The profile, scraped from the page first (fast, free, no AI). The AI only reads it when the site turns the scraper
 * away (a bot check, an error), and if the AI cannot either, the caller hands over the link. Cached 15 minutes; the
 * Customization/Discord buttons reload it from the cache.
 */
export async function loadProfile(siteKey, slug) {
    let scraped = null;
    try {
        scraped = await scrapeProfile(siteKey, slug);
    }
    catch (err) { logger.warn({ site: SITES[siteKey]?.label, slug, err: err?.message }, 'biolink: the site did not answer in time'); }
    if (scraped?.status === 200 || scraped?.status === 404)
        return scraped;
    // No AI fallback: the page is scraped or not at all.
    const site = SITES[siteKey];
    const blocked = scraped?.status === 403 || scraped?.status === 503 || scraped?.status === 429;
    if (blocked && SITE_APIS[siteKey] && !SITE_APIS[siteKey].key())
        throw new UpstreamError(`${site.label} blocks rival's server from reading its pages.`, `It can be read through ${site.label}'s own API once rival has a key for it. The profile itself opens fine in a browser.`);
    throw new UpstreamError(blocked ? `${site.label} is blocking automated requests right now.` : `${site.label} could not be read just now.`, 'The page itself should still open fine in a browser.');
}

/* ------------------------------------------------------------------ the card */
/** What the AI is asked to fill for a profile. */
const PROFILE_SHAPE = {
    found: true,
    display_name: 'name shown on the page',
    username: 'the handle in the address',
    bio: 'the description, with line breaks as \\n',
    avatar: 'https://… profile picture',
    background: 'https://… picture or video behind the profile, if any',
    verified: false,
    badges: ['badge names shown on the profile'],
    aliases: ['other names listed as aliases'],
    uid: 'the user number, if shown',
    views: 1234,
    joined: 'YYYY-MM-DD, if shown',
    links: [{ label: 'button or icon name', url: 'https://…' }],
    discord: { username: 'linked Discord name, if shown', id: 'Discord user ID, if shown' },
    customisation: { font: null, layout: null, cursor_effect: null, presence: null, page_colour: '#hex', text_colour: '#hex', background_colour: '#hex', gradient: ['#hex', '#hex'] },
};

/** The AI's answer as the card's profile. Anything the page did not show is left out. */
export function toProfile(d, { slug, url, siteLabel }) {
    const found = [];
    for (const item of list(d.links, 30)) {
        const u = link(item?.url);
        if (u && hostOf(u) !== hostOf(url) && !found.some((f) => f.url === u))
            found.push({ label: aiText(item?.label, 60) || hostOf(u), url: u });
    }
    const connections = [], buttons = [];
    for (const l of found) {
        const social = SOCIAL_HOSTS[hostOf(l.url)];
        if (social)
            connections.push({ label: social, url: l.url });
        else
            buttons.push({ label: l.label.replace(/^https?:\/\//, ''), url: l.url });
    }
    const views = num(d.views);
    const c = d.customisation && typeof d.customisation === 'object' ? d.customisation : {};
    const g = list(c.gradient, 2).map(hex);
    const avatar = picture(d.avatar, url);
    const discordId = /^\d{17,20}$/.test(String(d.discord?.id ?? '')) ? String(d.discord.id) : '';
    return {
        siteLabel, slug, url,
        name: decode(aiText(d.display_name, 80)) || slug,
        username: aiText(d.username, 40).replace(/^@/, '') || slug,
        verified: d.verified === true,
        badges: list(d.badges, 15).map((b) => aiText(b?.name ?? b, 40)).filter(Boolean),
        aliases: list(d.aliases, 5).map((a) => aiText(a?.name ?? a, 40)).filter(Boolean),
        uid: /^\d{1,12}$/.test(String(d.uid ?? '')) ? String(d.uid) : '',
        bio: decode(aiText(d.bio, 300)),
        views: views !== null ? views.toLocaleString('en-US') : '',
        joined: toSeconds(d.joined),
        banner: picture(d.background, url) || avatar,
        avatar,
        buttons: buttons.slice(0, 10), connections: connections.slice(0, 12),
        discord: { username: aiText(d.discord?.username, 40), id: discordId, avatar: '', badges: [] },
        custom: {
            Font: aiText(c.font, 40), Layout: aiText(c.layout, 40), 'Cursor effect': aiText(c.cursor_effect, 40),
            Presence: c.presence === true ? 'enabled' : c.presence === false ? 'disabled' : '',
        },
        colours: { Page: hex(c.page_colour), Text: hex(c.text_colour), Background: hex(c.background_colour) },
        gradient: g.length === 2 && g.every(Boolean) ? g : null,
        extra: { 'Second tab': '', 'Custom badges': '', Cursor: '' },
    };
}

/** Looks the profile up through the AI (cached for 15 minutes). Not used since 2026-11-27: biolinks are only scraped. */
async function aiProfile(siteKey, slug) {
    const site = SITES[siteKey];
    if (!site)
        return { status: 404 };
    const url = site.url(slug);
    const data = await aiLookup({
        id: `biolink:${siteKey}:${slug.toLowerCase()}`,
        task: `Look up the ${site.label} profile "${slug}". Open ${url} and report what that profile page shows: names, bio, pictures, badges, view count, links and anything else the shape asks for. If the page says the user does not exist or is a 404, it is not found.`,
        urls: [url],
        query: `${site.label} ${slug}`,
        search: true,
        mustRead: url,
        shape: PROFILE_SHAPE,
        notFound: `**${slug}** has no page on ${site.label}.`,
        ttl: 900,
    });
    return { status: 200, ...toProfile(data, { slug, url, siteLabel: site.label }), via: viaName(data) };
}

/* ------------------------------------------------------------------ the card */

const rule = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const text = (c) => new TextDisplayBuilder().setContent(c);
const hasCustom = (p) => Object.values({ ...p.custom, ...p.colours, ...p.extra }).some(Boolean) || Boolean(p.gradient);
const hasDiscord = (p) => Boolean(p.discord.username || p.discord.id);

/** A biolink badge name as an icon: a diamond for premium, a crown for staff... or its name if nothing fits. */
const BADGE_ICONS = [
    [/premium|diamond|gem|vip|donor|supporter/i, 'diamond'], [/owner|founder|admin|staff|\bmod/i, 'crown'],
    [/\bog\b|early|beta|first/i, 'star2'], [/dev/i, 'terminal'], [/boost/i, 'bolt'],
];
const badgeGlyph = (name) => {
    const hit = BADGE_ICONS.find(([re]) => re.test(name));
    return hit ? emoji(hit[1]) : `\`${name}\``;
};

function profileContainer(p) {
    const c = new ContainerBuilder();
    if (p.banner)
        c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(p.banner)));
    // Verified is its own tick; the first other badge shows as an icon, the rest as "(+N more)".
    const shown = p.badges.filter((b) => !/verif/i.test(b));
    const verified = p.verified || p.badges.some((b) => /verif/i.test(b));
    const more = shown.length > 1 ? ` ***(+${shown.length - 1} more)***` : '';
    const title = `## [@${p.name}${p.username && p.username !== p.name ? ` (${p.username})` : ''}](${p.url})${verified ? ` ${emoji('verified')}` : ''}${shown[0] ? ` ${badgeGlyph(shown[0])}` : ''}${more}`;
    // Each alias is a link to that name's own page on the same site.
    const site = SITES[p.siteKey];
    const alias = (a) => (site && /^[\w.-]{1,40}$/.test(a) ? `[${a}](${site.url(a)})` : a);
    const meta = [p.uid ? `uid: **${p.uid}**` : '', p.aliases.length ? `aliases: ${p.aliases.map(alias).join(' ')}` : ''].filter(Boolean).join(' • ');
    const bio = p.bio ? p.bio.split(/\n| {2,}/).map((l) => l.trim()).filter(Boolean).join('\n') : '';
    const head = [title, meta, bio].filter(Boolean).join('\n');
    // The profile picture sits beside the name, like on the page.
    if (p.avatar && p.avatar !== p.banner)
        c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(head)).setThumbnailAccessory(new ThumbnailBuilder().setURL(p.avatar)));
    else
        c.addTextDisplayComponents(text(head));
    // Every track as a "~ (audio N)" button (hesis, 2026-12-03, from heist's card), and the first as a file Discord plays.
    const tracks = (p.songs ?? []).filter((t) => /^https?:\/\//.test(t.url));
    if (tracks.length > 1 || (tracks.length === 1 && !p.songFile)) {
        c.addSeparatorComponents(rule());
        for (let i = 0; i < tracks.length; i += 3)
            c.addActionRowComponents(new ActionRowBuilder().addComponents(tracks.slice(i, i + 3).map((t, j) => new ButtonBuilder()
                .setStyle(ButtonStyle.Link).setURL(t.url).setLabel(`~ (${t.title || `audio ${i + j + 1}`})`.slice(0, 80)))));
    }
    // The profile's song: the file itself when it could be fetched (Discord plays it), otherwise a link to it.
    if (p.songFile) {
        c.addSeparatorComponents(rule());
        if (p.songTitle)
            c.addTextDisplayComponents(text(`${emoji('headphones')} **${p.songTitle}**`));
        c.addFileComponents(new FileBuilder().setURL(`attachment://${p.songFile}`));
    }
    else if (p.song && !tracks.length) {
        c.addSeparatorComponents(rule());
        c.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(p.song).setLabel(`♪ ${p.songTitle || 'Song'}`.slice(0, 80))));
    }
    if (p.buttons.length) {
        c.addSeparatorComponents(rule());
        for (let i = 0; i < p.buttons.length; i += 5) {
            c.addActionRowComponents(new ActionRowBuilder().addComponents(p.buttons.slice(i, i + 5).map((b) => new ButtonBuilder()
                .setStyle(ButtonStyle.Link).setURL(b.url).setLabel(`~ (${b.label})`.slice(0, 80)))));
        }
    }
    if (p.connections.length) {
        c.addSeparatorComponents(rule());
        c.addTextDisplayComponents(text(`connections: ${p.connections.map((x) => `[${x.label}](${x.url})`).join(' • ')}`));
    }
    const foot = [p.views ? `**${p.views}** views` : '', p.joined ? `Joined <t:${p.joined}:D>` : '', p.via ? `-# read by rival AI (${p.via})` : ''].filter(Boolean).join(' • ').replace(' • -#', '\n-#');
    if (foot) {
        c.addSeparatorComponents(rule());
        c.addTextDisplayComponents(text(foot));
    }
    return c;
}

/** Discord's own names for badges (as a page may list them) -> bounty's badge emoji keys. */
const DISCORD_BADGE_KEYS = [
    [/staff/, 'staff'], [/partner/, 'partner'], [/certified.?mod|moderator/, 'certifiedmod'], [/house.?1|bravery/, 'bravery'],
    [/house.?2|brilliance/, 'brilliance'], [/house.?3|balance/, 'balance'], [/hype.?squad/, 'hypesquad'],
    [/bug.?hunter.*(2|gold)|(2|gold).*bug.?hunter/, 'bughunter2'], [/bug.?hunter/, 'bughunter'], [/active.?dev/, 'activedev'],
    [/verified.?(bot.?)?dev|early.?verified/, 'verifieddev'], [/early.?supporter/, 'earlysupporter'], [/nitro/, 'nitro'],
];
const discordBadgeText = (names) => names.map((n) => {
    const hit = DISCORD_BADGE_KEYS.find(([re]) => re.test(n.toLowerCase()));
    return (hit && badgeIcon(hit[1])) || n;
}).join(' ');

function discordContainer(p) {
    const c = new ContainerBuilder();
    if (p.discord.avatar)
        c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(p.discord.avatar)));
    const lines = ['### Discord', '', p.discord.username ? `**Username:** ${p.discord.username}` : '', p.discord.id ? `**ID:** \`${p.discord.id}\`` : '',
        (p.discord.badgeIcons || p.discord.badges.length) ? `**Badges:** ${p.discord.badgeIcons || discordBadgeText(p.discord.badges)}` : ''];
    c.addTextDisplayComponents(text(lines.filter((l, i) => l !== '' || i === 1).join('\n')));
    return c;
}

function customContainer(p) {
    const c = new ContainerBuilder();
    c.addTextDisplayComponents(text('## Customization'));
    c.addSeparatorComponents(rule());
    const row = (obj, fmt = (v) => v) => Object.entries(obj).filter(([, v]) => v).map(([k, v]) => `**${k}:** ${fmt(v)}`).join('\n');
    const blocks = [
        row(p.custom),
        [row(p.colours, (v) => `\`${v}\``), p.gradient ? `**Gradient:** \`${p.gradient[0]}\` → \`${p.gradient[1]}\`` : ''].filter(Boolean).join('\n'),
        row({ 'Second tab': p.extra['Second tab'], 'Custom badges': p.extra['Custom badges'] }),
        p.extra.Cursor ? `**Cursor:** [download](${p.extra.Cursor})` : '',
    ].filter(Boolean);
    c.addTextDisplayComponents(text(blocks.join('\n\n')));
    return c;
}

/**
 * Fills the Discord section from Discord itself: the avatar, the username and the badge
 * emoji, so it looks like a real profile even when the page only publishes an ID.
 * Anything the page did say is kept as it was.
 */
export async function withDiscord(client, p) {
    const d = p.discord;
    if (!client || !/^\d{17,20}$/.test(d.id))
        return p;
    const user = await client.users.fetch(d.id).catch(() => null);
    if (!user)
        return p;
    return {
        ...p,
        discord: {
            ...d,
            username: d.username || user.username,
            avatar: d.avatar || user.displayAvatarURL({ size: 512 }),
            badgeIcons: badgeRow(badgesOf(user)),
        },
    };
}

/**
 * Fetches the profile's song (up to 8 MB, 12 seconds) so it goes out as a file Discord plays in the card.
 * Returns the profile with `songFile` set and the file to send, or the profile as it was (the card then links the song).
 */
async function withSong(p) {
    if (!p.song)
        return { p, files: [] };
    try {
        const res = await fetch(p.song, { headers: { ...BROWSER, accept: 'audio/*,*/*;q=0.8', referer: p.url }, signal: AbortSignal.timeout(12_000) });
        const type = res.headers.get('content-type') ?? '';
        if (!res.ok || /text\/html/i.test(type) || Number(res.headers.get('content-length') ?? 0) > 8_000_000)
            return { p, files: [] };
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 2_000 || buf.length > 8_000_000)
            return { p, files: [] };
        const ext = (p.song.match(/\.(mp3|ogg|oga|m4a|wav|opus|aac|flac)(?:[?#]|$)/i)?.[1] ?? (/ogg/.test(type) ? 'ogg' : /wav/.test(type) ? 'wav' : /mp4|m4a|aac/.test(type) ? 'm4a' : 'mp3')).toLowerCase();
        const name = `${(p.songTitle || `${p.slug}-song`).replace(/[^\w.-]+/g, '_').slice(0, 60) || 'song'}.${ext}`;
        return { p: { ...p, songFile: name }, files: [{ attachment: buf, name }] };
    }
    catch {
        return { p, files: [] };
    }
}

/** The whole message: the profile card, then any open sections, then the toggle buttons. */
export function profileMessage(p, open = '') {
    const showC = hasCustom(p), showD = hasDiscord(p);
    const components = [profileContainer(p)];
    if (showC && open.includes('c'))
        components.push(customContainer(p));
    if (showD && open.includes('d'))
        components.push(discordContainer(p));
    const toggles = [];
    const make = (key, label, on) => new ButtonBuilder()
        .setCustomId(cid.build(NS, 't', key, p.siteKey, p.slug, open || '-'))
        .setLabel(`[${on ? '-' : '+'}] ${label}`).setStyle(on ? ButtonStyle.Secondary : ButtonStyle.Primary);
    if (showC)
        toggles.push(make('c', 'Customization', open.includes('c')));
    if (showD)
        toggles.push(make('d', 'Discord', open.includes('d')));
    if (toggles.length)
        components.push(new ActionRowBuilder().addComponents(toggles));
    return { components, flags: MessageFlags.IsComponentsV2, keepIcons: true, allowedMentions: { parse: [] } };
}

export function registerBiolink(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, which, siteKey, slug, state]) {
            if (action !== 't' || !interaction.isButton())
                return;
            const p = await loadProfile(siteKey, slug);
            if (p.status !== 200)
                return interaction.reply({ content: 'That page could not be loaded again. Run the command once more.', flags: MessageFlags.Ephemeral });
            const open = new Set(state === '-' ? [] : state.split(''));
            if (open.has(which))
                open.delete(which);
            else
                open.add(which);
            // The song went out as a file with the first card; an edit keeps the message's files, so point at it again.
            const sent = interaction.message.attachments.find((a) => /\.(mp3|ogg|oga|m4a|wav|opus|aac|flac)$/i.test(a.name ?? ''));
            await interaction.update(profileMessage(await withDiscord(client, { ...p, siteKey, slug, ...(sent ? { songFile: sent.name } : {}) }), [...open].join('')));
        },
    });
}

const PREMIUM_SITE_COUNT = Object.values(SITES).filter((x) => x.premium).length;
/** Runs one lookup: checks the page, then sends the profile card. */
async function lookup(ctx, key, rawSlug) {
    const site = SITES[key];
    if (site.premium && !(await ctx.premium()).any)
        throw new UsageError(`${emoji('crown')} ${site.adhoc ? 'Looking up any biolink by its link' : `**${site.label}**`} is a rival Premium extra.`, `Get it with \`/premium buy\`. Premium adds ${PREMIUM_SITE_COUNT} more sites (feds.lol, miwa.lol, slat.cc, Carrd, Lnk.Bio…) and any biolink by pasting its link.`);
    const slug = rawSlug?.replace(/^@/, '');
    if (!slug)
        throw new UsageError(`Give the ${site.label} username.`, `Eg: \`bio ${key} cav\``);
    if (!/^[\w.-]{1,40}$/.test(slug))
        throw new UsageError('That username has characters a URL cannot hold.');
    const url = site.url(slug);
    let profile;
    try {
        profile = await loadProfile(key, slug);
    }
    catch (err) {
        if (!(err instanceof UpstreamError))
            throw err;
        // The AI could not open the page. The page itself usually still opens in a browser, so hand over the link.
        return ctx.send(card({
            sections: [
                statBlock(`## [@${slug}](${url})`, `${emoji('link2_blue')} on **${site.label}**`),
                statBlock(`${emoji('warn2_amber')} **${err.message}**`, err.hint ?? 'Try again in a minute.', statPlain(emoji('eye_violet'), 'Profile', `[open the page](${url})`)),
            ],
        }));
    }
    if (profile.status !== 200)
        throw new NotFoundError(`**${slug}** has no page on ${site.label}.`);
    const { p, files } = await withSong(await withDiscord(ctx.client, { ...profile, siteKey: key, slug }));
    return ctx.send({ ...profileMessage(p), ...(files.length ? { files } : {}) });
}

/** `/bio gunslol <user>`, `/bio haunt <user>`... one subcommand per site, like the typed `,bio gunslol <user>`. */
const SITE_COMMANDS = {
    gunslol: 'guns.lol', haunt: 'haunt.gg', fakecrime: 'fakecrime.bio', ez: 'e-z.bio', cutz: 'cutz.lol',
    gxrl: 'gxrl.lol', tilde: 'tilde.gg', solo: 'solo.to', beacons: 'beacons.ai', linktree: 'linktr.ee', biolink: 'bio.link',
};
const siteSubcommands = Object.fromEntries(Object.entries(SITE_COMMANDS).map(([name, key]) => [name, {
    name,
    aliases: [key, ...Object.entries(ALIASES).filter(([a, k]) => k === key && a !== name && a !== 'bio').map(([a]) => a)],
    module: 'Lookups', dmSafe: true,
    description: `Look up a ${SITES[key].label} page`,
    usage: `bio ${name} <username>`,
    examples: [`bio ${name} cav`],
    cooldown: { uses: 4, windowMs: 15_000 },
    execute: async (ctx) => lookup(ctx, key, ctx.args[0]),
}]));

export const biolink = defineCommand({
    name: 'bio',
    aliases: ['biolink', 'lookupbio'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Look up a biolink page',
    usage: 'bio <site> <username>',
    examples: ['bio gunslol cav', 'bio guns.lol cav', 'bio haunt cav'],
    cooldown: { uses: 4, windowMs: 15_000 },
    execute: async (ctx) => {
        const rawSite = (ctx.args[0] ?? '').toLowerCase();
        // A pasted link (premium): https://feds.lol/name, name.carrd.co, anysite.lol/name
        if (rawSite && !ctx.args[1] && /[./]/.test(rawSite) && !SITES[rawSite]) {
            const hit = adhocSite(ctx.args[0]);
            if (!hit)
                throw new UsageError('That is not a profile link.', 'Paste the whole link, like `https://feds.lol/name`.');
            return lookup(ctx, hit.key, hit.slug);
        }
        if (!rawSite || !ctx.args[1]) {
            throw new UsageError('Give the site, then the username.', `Sites: ${Object.keys(SITES).map((s) => `\`${s}\``).join(', ')}`);
        }
        const key = ALIASES[rawSite] ?? rawSite;
        if (!SITES[key]) {
            throw new UsageError(`\`${rawSite}\` is not a site I know.`, `Try: ${Object.keys(SITES).slice(0, 8).map((s) => `\`${s}\``).join(', ')}`);
        }
        return lookup(ctx, key, ctx.args[1]);
    },
    subcommands: {
        ...siteSubcommands,
        link: {
            name: 'link', aliases: ['url', 'any', 'more'], module: 'Lookups', dmSafe: true,
            description: premiumOff() ? 'Any biolink by its link, or one of 15 more sites (feds, miwa, slat, carrd…)' : '⭐ Any biolink by its link, or a premium site (feds, miwa, slat, carrd…)',
            usage: 'bio link <link | site username>',
            examples: ['bio link https://feds.lol/cav', 'bio link feds cav', 'bio link cav.carrd.co'],
            cooldown: { uses: 4, windowMs: 15_000 },
            execute: async (ctx) => {
                const first = ctx.args[0] ?? '';
                if (!first)
                    throw new UsageError('Paste a biolink, or give a site and a username.', `Premium sites: ${Object.entries(SITES).filter(([, x]) => x.premium && !x.adhoc).map(([k]) => `\`${k}\``).join(', ')}`);
                const key = ALIASES[first.toLowerCase()] ?? first.toLowerCase();
                if (SITES[key] && ctx.args[1])
                    return lookup(ctx, key, ctx.args[1]);
                const hit = adhocSite(first);
                if (!hit)
                    throw new UsageError('That is not a profile link.', 'Paste the whole link, like `https://feds.lol/name`.');
                return lookup(ctx, hit.key, hit.slug);
            },
        },
        sites: {
            name: 'sites', aliases: ['list'], module: 'Lookups', dmSafe: true,
            description: 'Every biolink site supported',
            execute: async (ctx) => ctx.send({
                title: `Supported biolink sites`,
                description: [
                    Object.entries(SITES).filter(([, s]) => !s.premium).map(([key, s]) => `\`${key}\` — ${s.label}`).join('\n'),
                    '',
                    `**${emoji('crown')} Premium** · ${Object.entries(SITES).filter(([, s]) => s.premium && !s.adhoc).map(([key]) => `\`${key}\``).join(' ')}`,
                    `-# Premium can also paste any biolink: \`bio link https://site.lol/name\``,
                ].join('\n'),
                footer: 'Short forms work too, like `guns` or `haunt`',
            }),
        },
    },
});
/* AI commands moved to modules/ai (,ai ask, image, describe, summarize, explain, rewrite). */
//# sourceMappingURL=biolink.js.map