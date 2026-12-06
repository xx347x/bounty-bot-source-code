/**
 * Custom emoji.
 *
 * Discord buttons cannot carry an arbitrary image. The only image a button can
 * show is an emoji — which is exactly how bleed does it: their icons are
 * custom emoji uploaded to the application, not pictures.
 *
 * So rather than asking anyone to upload 26 PNGs by hand and paste ids into a
 * config, the bot uploads them itself on first boot and remembers the ids.
 * Application emoji work in every server, with no Use External Emojis needed.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from './logger.js';
import { COMPANY_LOGOS } from './aimodels.js';
/** Unicode stand-ins, used until the real icons are uploaded. */
const FALLBACKS = {
    home: '🏠', think: '💭',
    lock: '🔒', unlock: '🔓', ghost: '👻', reveal: '👁️', claim: '🎤',
    rename: '✏️', limit: '👥', permit: '➕', reject: '➖', transfer: '🔀',
    info: 'ℹ️', ticket: '🎟️', close: '✖️', claim_ticket: '✅',
    transcript: '📄', play: '▶️', pause: '⏸️', skip: '⏭️', previous: '⏮️',
    stop: '⏹️', shuffle: '🔀', loop: '🔁', queue: '📜', verify: '🛡️',
    next: '▶️', back: '◀️',
    // The decorated cards (core/sheet.js): shown until these icons finish uploading.
    ring: '⚪', cookie: '🍪', mail: '✉️', server: '🗄️', file: '📄', gauge: '⏱️',
    // Second wave: icons for embeds, not just buttons.
    gift: '🎁', trophy: '🏆', confetti: '🎉', ticket2: '🎫', inbox: '📥',
    chevron: '▸', dropdown: '⌄', expand: '⌃', shield2: '🛡️', hammer: '🔨',
    siren: '🚨', honeypot: '🍯', star2: '⭐', level: '📊', members: '👥',
    invite: '📨', counting: '🔢', coin: '🪙', bank: '🏦', chart: '📈',
    music2: '🎵', image: '🖼️', camera: '📷', wave: '🎚️', info2: 'ℹ️',
    calendar: '📅', clock: '🕐', link2: '🔗', globe: '🌐', tag: '🏷️',
    eye: '👁️', id: '🆔', search: '🔍', settings: '⚙️', sparkle2: '✨',
    check2: '✅', cross2: '❌', warn2: '⚠️', bolt: '⚡', fire: '🔥',
    crown: '👑', game: '🎮', dice: '🎲', dots: '•••',
    // Colour variants. Same art, tinted, so an embed can use meaning-carrying
    // colour without every icon being white.
    gift_pink: '🎁', gift_green: '🎁', trophy_amber: '🏆', crown_amber: '👑',
    coin_amber: '🪙', fire_red: '🔥', bolt_amber: '⚡', shield2_blue: '🛡️',
    shield2_green: '🛡️', siren_red: '🚨', hammer_red: '🔨', honeypot_amber: '🍯',
    check2_green: '✅', cross2_red: '❌', warn2_amber: '⚠️', star2_amber: '⭐',
    globe_blue: '🌐', tag_pink: '🏷️', link2_blue: '🔗', eye_violet: '👁️',
    id_pink: '🆔', members_blue: '👥', calendar_pink: '📅', clock_violet: '🕐',
    chart_green: '📈', level_green: '📊', music2_violet: '🎵', image_pink: '🖼️',
    ticket2_pink: '🎫', inbox_blue: '📥', settings_violet: '⚙️',
    sparkle2_pink: '✨', search_blue: '🔍', counting_green: '🔢',
    dice_violet: '🎲', game_blue: '🎮', bank_green: '🏦', invite_pink: '📨',
    chevron_pink: '▸',
    // White icons on the generators' Customize panel buttons.
    gi_customize: '🎛️', gi_done: '✔️', gi_user: '👤', gi_text: '✏️', gi_numbers: '#️⃣', gi_image: '🖼️', gi_theme: '🌗',
    gi_verified: '☑️', gi_heart: '🤍', gi_reply: '↩️', gi_chat: '💬', gi_list: '📋', gi_view: '👁️', gi_clock: '🕐', gi_link: '🔗',
    gi_users: '👥', gi_star: '⭐', gi_flag: '🏳️', gi_scene: '🏔️', gi_plus: '➕', gi_more: '⚙️', gi_video: '🎞️', gi_music: '🎵',
    gi_bell: '🔔', gi_typing: '⌨️', gi_layout: '🔲', gi_bookmark: '🔖', gi_retweet: '🔁', gi_pin: '📌', gi_at: '📧',
    gi_stats: '📊', gi_place: '📍', gi_phone: '📱', gi_trophy: '🏆', gi_wand: '🪄',
    gi_privacy: '🕵️', gi_trash: '🗑️', gi_globe: '🌍', gi_palette: '🎨', gi_robot: '🤖', gi_crown: '👑',
    gi_shield: '🛡️', gi_settings: '⚙️', gi_lastfm: '🎧', gi_eye_off: '🙈', gi_reset: '↩️',
    // Icons that replaced unicode written straight into commands.
    rank1: '🥇', rank2: '🥈', rank3: '🥉', fish: '🎣', rifle: '🔫', shovel: '🪏',
    key: '🗝️', coffee: '☕', crate: '📦', egg: '🥚', hello: '👋', live: '🔴',
    heart: '💞', poll: '📊', up: '👍', down: '👎', clap: '👏', opt_a: '🅰️',
    opt_b: '🅱️', cherry: '🍒', lemon: '🍋', bell: '🔔', gem: '💎', seven: '7️⃣',
    clover: '🍀', cash: '💰', bomb: '💣', tile: '⬜', volume: '🔊', arrow: '➡️',
    twitter: '🐦', ball8: '🎱', dot: '●', user: '👤', hourglass: '⏳', robot: '🤖',
    bullhorn: '📣', headphones: '🎧', hunt: '🏹', skull: '💀',
    sun: '☀️', cloud: '☁️', cloudsun: '⛅', rain: '🌧️', storm: '⛈️', snow: '❄️', fog: '🌫️',
    wind: '💨', droplet: '💧', thermo: '🌡️', book: '📖', palette: '🎨', qr: '🔳',
    keyboard: '⌨️', puzzle: '🧩', calculator: '🧮', eyeslash: '🙈', list: '📋', stopwatch: '⏱️',
    // Giveaway, quote and AI settings panels.
    chat: '💬', thread: '🧵', radio: '🔘', reset: '♻️', save: '💾', trash: '🗑️', plus: '➕',
    font: '🔤', textsize: '🔠', ruler: '📏', brush: '🖌️', pen: '🖍️', smile: '🙂', shrug: '🤷',
    terminal: '💻', braces: '🧾', grid: '🔲', bookopen: '📖', layers: '📚',
    verified: '✅', diamond: '💎',
    lyrics: '🎤', flip: '🪞', contrast: '⬛', pixels: '🟫', water: '🌊', incognito: '🕶️',
    // The Spotify-style player (assets/icons/sp_*.png): shown until those icons finish uploading.
    sp_shuffle: '🔀', sp_shuffle_on: '🔀', sp_prev: '⏮️', sp_next: '⏭️', sp_play: '▶️', sp_pause: '⏸️',
    sp_repeat: '🔁', sp_repeat_on: '🔁', sp_repeat1: '🔂', sp_timer: '⏱️', sp_timer_on: '⏱️', sp_like: '➕',
    sp_liked: '✅', sp_more: '⚙️', sp_queue: '📜', sp_lyrics: '🎤', sp_search: '🔍', sp_explicit: '🅴',
    sp_liked_tile: '💜', sp_pin: '📌', sp_voldown: '🔉', sp_volup: '🔊', sp_stop: '⏹️', sp_open: '↗️',
    // The progress bar's segments (empty, a quarter … full); the card draws a text bar until they upload.
    sp_bar0: '▱', sp_bar1: '▰', sp_bar2: '▰', sp_bar3: '▰', sp_bar4: '▰',
    // Animated (assets/icons/*.gif): shown while something is working.
    loading: '⏳', loading_dots: '💬', loading_bars: '⏳',
    // Animated: the lyrics cards' title (music/livelyrics.js), an equaliser for "playing now".
    music_eq: '🎶',
    // Roblox (drop official PNGs in assets/icons, or set ROBLOX_ICON_URLS): used by the Roblox lookups.
    robux: '💰', roblox_premium: '💎',
    // bounty Premium set (assets/icons/prem_*.png): the sheriff star is bounty's premium mark.
    prem_star: '⭐', prem_crown: '👑', prem_diamond: '💎', prem_bolt: '⚡', prem_card: '💳',
    prem_check: '✅', prem_lock: '🔒', prem_target: '🎯', prem_gift: '🎁',
    // bounty's logo (assets/icons/logo.png). There is none for now (hesis had the bunny taken off everywhere on
    // 2026-11-22, text only until he has a new one), so the file is gone and this stands in as nothing.
    logo: '',
};
/**
 * Icons the bot downloads on start-up instead of shipping: the AI companies' logos (from the open-source
 * LobeHub icon set, see core/aimodels.js) and anything listed in ICON_URLS / ROBLOX_ICON_URLS in .env
 * (`name=https://…png,name2=https://…`). Each is tried in order until one downloads.
 */
function remoteIcons() {
    const out = { ...COMPANY_LOGOS };
    for (const key of ['ICON_URLS', 'ROBLOX_ICON_URLS']) {
        for (const pair of String(process.env[key] ?? '').split(',')) {
            const at = pair.indexOf('=');
            const name = pair.slice(0, at).trim().replace(/[^a-z0-9_]/gi, '_');
            const url = pair.slice(at + 1).trim();
            if (at > 0 && /^https:\/\//.test(url))
                out[name] = [url, ...(out[name] ?? [])];
        }
    }
    return out;
}
/** Downloads one icon and fits it in 128x128 (Discord's emoji cap is 256 KB). Null on any failure. */
async function downloadIcon(urls) {
    for (const url of urls) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'bounty-discord-bot' } });
            if (!res.ok)
                continue;
            let buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > 4 * 1024 * 1024)
                continue;
            try {
                const sharp = (await import('sharp')).default;
                buf = await sharp(buf).resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
            }
            catch { /* sharp missing: upload as-is if it is small enough */ }
            if (buf.length <= 256 * 1024)
                return buf;
        }
        catch { /* try the next address */ }
    }
    return null;
}
/**
 * Every icon is one glyph, a mix of Solar and Font Awesome, drawn in bounty's
 * monochrome: white shapes with grey details, no colour (only the three status
 * lights keep theirs, because there the colour is the message). The old art came
 * in tinted variants (`gift_pink`, `coin_amber`…) and in a separate blue set for
 * the help menu (`hb_lock`…); those names still work everywhere and resolve to
 * the one icon.
 */
const VARIANT = /_(pink|green|amber|red|blue|violet)$/;
const baseName = (name) => name.replace(VARIANT, '');
/** name → `<:name:id>`, filled in once the upload finishes. */
const resolved = new Map();
/** Counts every change to `resolved`, so anything built from it knows when to rebuild. */
let resolvedRev = 0;
const remember = (name, text) => { resolved.set(name, text); resolvedRev += 1; };
/** `hb_lock` is `lock` now; only an `hb_` icon with art of its own (the status lights) keeps its name. */
const lookup = (base) => resolved.get(base) ?? (base.startsWith('hb_') ? resolved.get(base.slice(3)) : undefined);
/** Icons pinned by hand in EMOJI_IDS: the bot never uploads over those. */
const pinned = new Set();
/** Manual override, for anyone who would rather upload them themselves. */
for (const pair of (process.env.EMOJI_IDS ?? '').split(',')) {
    const [name, id] = pair.trim().split(':');
    if (name && /^\d{17,20}$/.test(id ?? '')) {
        remember(baseName(name), `<:${name}:${id}>`);
        pinned.add(baseName(name));
    }
}
/** `emoji('lock')` → the uploaded icon if present, otherwise the unicode one. */
export function emoji(name) {
    const base = baseName(name);
    return lookup(base) ?? FALLBACKS[name] ?? FALLBACKS[base] ?? '▫️';
}
/**
 * The same icon in the form `message.react()` wants. Bots can react with
 * their own application emoji, so reactions match the rest of the look.
 */
export function reaction(name) {
    const found = emoji(name).match(/^<a?:(\w+):(\d+)>$/);
    return found ? `${found[1]}:${found[2]}` : emoji(name);
}
/**
 * An icon for a module-level constant. Icons upload after the bot starts, so
 * a constant resolved at import time would be stuck on the unicode stand-in;
 * this looks the icon up each time it is turned into text instead.
 */
export const lazyEmoji = (name) => ({
    toString: () => emoji(name),
    [Symbol.toPrimitive]: () => emoji(name),
});
export const usingCustomIcons = () => resolved.size > 0;
/**
 * Where Discord serves an uploaded icon from, for places that need a picture address instead of an
 * emoji (a card's thumbnail, a footer icon, the checkout logo). null until that icon is uploaded.
 */
export function iconUrl(name, size = 256) {
    const found = (lookup(baseName(name)) ?? '').match(/^<(a?):\w+:(\d+)>$/);
    return found ? `https://cdn.discordapp.com/emojis/${found[2]}.${found[1] ? 'gif' : 'png'}?size=${size}&quality=lossless` : null;
}
/** Icons that say something (it worked, careful, it failed), so they stay where they are. */
const STATUS_ICONS = new Set(['check2', 'cross2', 'warn2']);
let patterns = null;
let patternsFor = -1;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Every form the bot's own icons take in text: the uploaded `<:mix1_name:id>`, or the unicode stand-in. */
function iconPatterns() {
    if (patterns && patternsFor === resolvedRev)
        return patterns;
    // Badges carry meaning (that person is Bravery, a booster…), so they are never taken off.
    const names = [...new Set([...Object.keys(FALLBACKS).map(baseName), ...resolved.keys()])].filter((n) => !n.startsWith('badge_'));
    // Once an icon is uploaded the bot only ever writes it as <:name:id>, so a plain emoji in a
    // heading (a server's own "## 🎉 {winners} won" message) is someone's words and stays.
    const formsOf = (list) => list.map((n) => resolved.get(n) ?? FALLBACKS[n]).filter(Boolean);
    // Some stand-ins are shared (claim_ticket is ✅ too), so a status icon is known by its form, not its name.
    const status = new Set(formsOf([...STATUS_ICONS]));
    const alt = (forms) => [...new Set(forms)].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
    patterns = {
        // "## <icon> Title", "-# <icon> small print", "**<icon> Label**", "### [<icon> Linked title](…)"
        heading: new RegExp(`^((?:#{1,3}|-#) +\\[?|\\*\\*)(?:${alt(formsOf(names))})\\uFE0F? *`, 'gm'),
        // "<icon> **Label:** value"
        label: new RegExp(`^(?:${alt(formsOf(names).filter((f) => !status.has(f)))})\\uFE0F? *(?=\\*\\*)`, 'gm'),
        // A dot icon used as a bullet becomes a plain one.
        bullet: new RegExp(`^(?:${alt(formsOf(['dot']))})\\uFE0F? +`, 'gm'),
    };
    patternsFor = resolvedRev;
    return patterns;
}
/**
 * 'success', 'warn' or 'danger' when `text` starts with one of the status icons (the tick, the warning sign, the
 * cross; after a heading mark, small print, bold or a quote), else null. Cards that open that way are told apart by
 * their colour too (hesis, 2026-11-28: "if bounty responds it has done it make the color green. And if it can't,
 * red"), see `statusAccents` in v2.js.
 */
const STATUS_TONES = [['check2', 'success'], ['warn2', 'warn'], ['cross2', 'danger']];
export function statusOfText(text) {
    if (typeof text !== 'string' || !text)
        return null;
    const start = text.replace(/^(?:\s|#{1,3} |-# |\*\*|>>> |> |\[)+/, '');
    for (const [name, tone] of STATUS_TONES) {
        for (const form of [resolved.get(name), FALLBACKS[name]]) {
            if (form && start.startsWith(form))
                return tone;
        }
    }
    return null;
}
/**
 * Card text reads as text, the way Last.fm-style cards do. The bot's icons
 * stay on buttons and menus, where they mark a control, and in front of a
 * success, warning or error line, where they carry meaning. At the front of a
 * heading, small print or a bold label they were only decoration, so they
 * come off there. Only the bot's own icons are touched, never emoji someone typed.
 */
export function undecorate(text) {
    if (typeof text !== 'string' || !text)
        return text;
    const { heading, label, bullet } = iconPatterns();
    return text.replace(heading, '$1').replace(label, '').replace(bullet, '• ');
}
const ICONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'icons');
/**
 * Discord's own profile badges (HypeSquad houses, Nitro, boost levels, quests…),
 * in Discord's colours. They upload with the icons as `badge_<file name>`.
 */
const BADGES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'badges');
/** True once an icon or badge is uploaded, so callers can leave out what would show as a stand-in. */
export const hasIcon = (name) => lookup(baseName(name)) !== undefined;
/** name → the icon's colour as a number, read once from the manifest. */
const COLOURS = (() => {
    const out = new Map();
    try {
        const meta = JSON.parse(readFileSync(path.join(ICONS_DIR, 'fontawesome.json'), 'utf8'));
        for (const [name, entry] of Object.entries(meta.icons ?? {})) {
            const hex = (typeof entry === 'object' && entry.color) || meta.color;
            if (/^#[0-9a-f]{6}$/i.test(hex ?? ''))
                out.set(name, parseInt(hex.slice(1), 16));
        }
    }
    catch { /* no manifest: cards fall back to their own colour */ }
    return out;
})();
/**
 * The colour an icon is drawn in, so a card's accent can match the icon on
 * it (a red stripe on a gift card, gold on a trophy one). White and grey
 * icons give `fallback` instead: a white stripe just looks unfinished.
 */
export function iconAccent(name, fallback) {
    const c = COLOURS.get(baseName(name));
    if (c === undefined)
        return fallback;
    const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
    return Math.max(r, g, b) - Math.min(r, g, b) < 40 ? fallback : c;
}
/**
 * Icons are uploaded as `<version>_<name>`. Bumping "version" in
 * assets/icons/fontawesome.json after a recolour makes every icon upload
 * fresh, instead of the bot finding the old art under the same name. While
 * that upload runs, the previous art stands in, so nothing drops back to a
 * unicode emoji in the meantime.
 *
 * The logo is the exception: it goes up as `lg<hash>_logo`, where the hash
 * is taken from assets/icons/logo.png itself. Replacing that file is all a
 * new logo needs; it uploads on the next start and the old one stands in
 * until then.
 */
/** Discord's badges and the downloaded logos never change with a recolour, so they keep the name they first went up under. */
const STABLE_PREFIX = 'mix1_';
async function iconVersion() {
    try {
        const meta = JSON.parse(await readFile(path.join(ICONS_DIR, 'fontawesome.json'), 'utf8'));
        return String(meta.version || 'fa1');
    }
    catch {
        return 'fa1';
    }
}
/**
 * Icons with a version of their own ("versions" in fontawesome.json): bumping one re-uploads only that
 * icon, where bumping "version" re-uploads all ~270 (and Discord keeps each old copy until deleted).
 */
async function iconVersions() {
    try {
        const meta = JSON.parse(await readFile(path.join(ICONS_DIR, 'fontawesome.json'), 'utf8'));
        return new Map(Object.entries(meta.versions ?? {}).filter(([k, v]) => !k.startsWith('_') && /^[a-z0-9]{1,8}$/i.test(String(v))));
    }
    catch {
        return new Map();
    }
}
/**
 * Uploads any icon the application does not already have, then caches every
 * id. Runs once on ready, entirely best effort: if the folder is missing or
 * Discord refuses, the unicode fallbacks stay and nothing breaks.
 */
export async function loadApplicationEmoji(client) {
    try {
        const application = client.application;
        if (!application)
            return;
        const existing = await application.emojis.fetch().catch(() => null);
        if (!existing) {
            logger.warn('could not read application emoji; using unicode fallbacks');
            return;
        }
        const prefix = `${await iconVersion()}_`;
        const ownVersion = await iconVersions();
        const pngsIn = async (dir, namePrefix) => (await readdir(dir).catch(() => []))
            // PNGs, and GIFs for the animated ones (loading spinners).
            .filter((f) => f.endsWith('.png') || f.endsWith('.gif'))
            // Discord emoji names allow letters, numbers and underscore only.
            .map((f) => [`${namePrefix}${path.basename(f, path.extname(f)).replace(/-/g, '_')}`, path.join(dir, f)]);
        const iconFiles = await pngsIn(ICONS_DIR, '');
        const iconNames = new Set(iconFiles.map(([icon]) => icon));
        // The old blue help set (hb_lock.png…) may still be on disk after an update copied over the
        // old folder. Those are the main icons now, so a leftover file is never uploaded.
        const pngs = [...iconFiles.filter(([icon]) => !(icon.startsWith('hb_') && iconNames.has(icon.slice(3)))), ...await pngsIn(BADGES_DIR, 'badge_')];
        // The logo goes first: cards use it as their picture, so it should not wait behind 250 icons.
        pngs.sort((a, b) => Number(b[0] === 'logo') - Number(a[0] === 'logo'));
        const shipped = new Set(pngs.map(([icon]) => icon));
        const remote = remoteIcons();
        const stable = (icon) => icon.startsWith('badge_') || (icon in remote && !shipped.has(icon));
        const logoFile = pngs.find(([icon]) => icon === 'logo')?.[1];
        const logoPrefix = logoFile
            ? `lg${createHash('sha1').update(await readFile(logoFile)).digest('hex').slice(0, 4)}_`
            : prefix;
        const nameFor = (icon) => (icon === 'logo' ? logoPrefix : stable(icon) ? STABLE_PREFIX : ownVersion.has(icon) ? `${ownVersion.get(icon)}_` : prefix) + icon;
        /** Icons whose current art is uploaded. Anything else in `resolved` is older art standing in. */
        const current = new Set();
        const older = new Map();
        for (const found of existing.values()) {
            const name = found.name ?? '';
            const at = name.indexOf('_');
            if (at < 1)
                continue;
            const icon = name.slice(at + 1);
            if (pinned.has(icon))
                continue;
            if (name === nameFor(icon)) {
                remember(icon, found.toString());
                current.add(icon);
            }
            else if (shipped.has(icon) && BigInt(found.id) > BigInt(older.get(icon)?.id ?? 0)) {
                // An earlier version of an icon that is about to be replaced: the newest of those stands in.
                older.set(icon, found);
            }
        }
        for (const [icon, found] of older) {
            if (!current.has(icon))
                remember(icon, found.toString());
        }
        if (!pngs.length) {
            logger.info({ known: resolved.size }, 'no icon files found; using what is already uploaded');
            return;
        }
        let uploaded = 0;
        for (const [icon, file] of pngs) {
            if (current.has(icon) || pinned.has(icon))
                continue;
            const name = nameFor(icon);
            const attachment = await readFile(file);
            const created = await application.emojis
                .create({ attachment, name })
                .catch((err) => {
                logger.warn({ name, err: err?.message }, 'emoji upload refused');
                return null;
            });
            if (created) {
                remember(icon, created.toString());
                current.add(icon);
                uploaded += 1;
            }
        }
        // Logos and icons that are downloaded rather than shipped.
        let fetched = 0;
        for (const [icon, urls] of Object.entries(remote)) {
            if (current.has(icon) || pinned.has(icon) || shipped.has(icon) || !urls?.length)
                continue;
            const attachment = await downloadIcon(urls);
            if (!attachment) {
                logger.debug({ icon }, 'remote icon could not be downloaded');
                continue;
            }
            const created = await application.emojis.create({ attachment, name: nameFor(icon) }).catch((err) => {
                logger.warn({ name: icon, err: err?.message }, 'emoji upload refused');
                return null;
            });
            if (created) {
                remember(icon, created.toString());
                current.add(icon);
                fetched += 1;
            }
        }
        logger.info({ uploaded, fetched, total: resolved.size }, uploaded || fetched ? 'uploaded button icons' : 'button icons already present');
    }
    catch (err) {
        // Icons are cosmetic. Never let them stop the bot starting.
        logger.warn({ err }, 'icon setup failed; using unicode fallbacks');
    }
}
//# sourceMappingURL=emoji.js.map