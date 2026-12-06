/**
 * What an AI answer shows beside its words: a map with the place circled, a picture, a Roblox
 * avatar, and buttons to open real pages. "where is England" answers in words and shows England
 * circled on a map, with Google Maps and Apple Maps buttons.
 *
 * How it decides: the model is asked (SHOW_PROMPT, added to the person's persona) to end its answer
 * with one hidden line, `[[show {"place": "England"}]]`, naming what would help. splitShow() takes that
 * line off before anyone sees it or it is remembered. When a model leaves it out, guessShow() catches
 * the obvious questions ("where is…", "what does … look like").
 *
 * Nothing the model writes is shown as-is: every extra is looked up again from a real source.
 *   place    → core/aimap.js draws the map (Natural Earth outlines, OpenStreetMap's Nominatim for
 *              anything smaller than a country), plus Google Maps / Apple Maps links.
 *   picture  → Wikipedia's page summary for that title: its lead picture and the page link. Skipped for
 *              disambiguation pages and anything that reads as explicit or gory.
 *   roblox   → Roblox's own API: the account, its full-body avatar and its profile link.
 *   links    → kept only when the page opens (public address, not a 404), at most three.
 *
 * Each lookup has its own short time limit; one that fails or times out is simply left out.
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MediaGalleryBuilder, MediaGalleryItemBuilder, TextDisplayBuilder } from 'discord.js';
import { remember } from '../../core/cache.js';
import { assertPublicUrl, fetchBuffer } from '../../core/canvaskit.js';
import { emoji } from '../../core/emoji.js';
import { logger } from '../../core/logger.js';
import { placeMap } from '../../core/aimap.js';

const UA = 'bounty-discord-bot/1.0 (+https://rival.cx)';

/** Added after the person's persona, so it comes last and is not forgotten. */
export const SHOW_PROMPT = [
    'Your answer is shown in Discord with extras the bot looks up for you. At the very end of every answer,',
    'on its own line, write [[show {…}]] with a JSON object holding any of these that would really help the person:',
    '"place": a real place the question is about, when seeing where it is helps (a country, region, city, landmark or address),',
    'specific enough to find it, e.g. "England", "Paris, France", "Georgia, United States", "Eiffel Tower";',
    '"picture": the exact English Wikipedia article title of a thing whose picture helps (an animal, plant, food, building,',
    'vehicle, object or famous person), never for sexual, violent or disturbing topics;',
    '"roblox": a Roblox username the person asked about;',
    '"links": up to 3 full https links to official or well-known pages you are sure exist.',
    'Leave out what does not fit, and write [[show {}]] when nothing does. The bot removes this line; never mention it,',
    'never say you cannot show maps or pictures, and never write map or image links in the answer yourself.',
].join(' ');

/* ----------------------------------------------------------- the hidden line */
const SHOW_LINE = /\[\[\s*show\b\s*([\s\S]*?)\]\]/gi;

/** The answer without its [[show …]] line, and what that line asked for ({} when there was none). */
export function splitShow(text) {
    const raw = String(text ?? '');
    let show = {};
    for (const m of raw.matchAll(SHOW_LINE)) {
        const body = m[1];
        const start = body.indexOf('{'), end = body.lastIndexOf('}');
        if (start < 0 || end <= start)
            continue;
        try {
            const parsed = JSON.parse(body.slice(start, end + 1));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
                show = parsed;
        }
        catch { /* a broken line is just removed */ }
    }
    const cleaned = raw.replace(SHOW_LINE, '')
        // An answer cut short at Discord's length can end in half a line.
        .replace(/\[\[\s*show\b[^\]]*$/i, '')
        .replace(/```[a-z]*\s*```/gi, '')
        .replace(/[ \t]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return { text: cleaned, show: tidy(show) };
}

const str = (v, max = 100) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** Only the fields we use, as plain short strings. */
function tidy(show) {
    const name = str(show.roblox, 30).replace(/^@/, '');
    const links = Array.isArray(show.links) ? show.links.filter((l) => typeof l === 'string').slice(0, 3) : [];
    return {
        place: str(show.place, 120) || null,
        picture: str(show.picture, 120) || null,
        roblox: /^[A-Za-z0-9_]{3,20}$/.test(name) ? name : null,
        links,
    };
}

/** For a model that left the line out: the questions where the extra is obvious. */
export function guessShow(question) {
    const q = String(question ?? '').trim();
    const out = { place: null, picture: null, roblox: null, links: [] };
    const where = /^(?:where\s+(?:is|are|was|'s)|where's|show\s+me\s+where|locate|map\s+of|show\s+me\s+(?:a\s+)?map\s+of)\s+(?:the\s+)?(.{2,60}?)\s*(?:on\s+(?:a|the)\s+map)?\s*[?.!]*$/i.exec(q);
    if (where)
        out.place = where[1];
    const looks = /^(?:what\s+does|what\s+do)\s+(?:a\s+|an\s+|the\s+)?(.{2,60}?)\s+look\s+like\s*[?.!]*$/i.exec(q) ?? /^show\s+me\s+(?:a\s+|an\s+|the\s+)?(?:picture|photo|image)\s+of\s+(?:a\s+|an\s+|the\s+)?(.{2,60}?)\s*[?.!]*$/i.exec(q);
    if (looks)
        out.picture = looks[1];
    if (/roblox/i.test(q)) {
        const skip = /^(is|of|for|the|named|called|my|on|in|roblox|user|username|player|account|avatar|profile|look|like|what|whats)$/i;
        for (const m of q.matchAll(/(?:user(?:name)?|player|account|avatar|profile)\s*(?:is|of|for|named|called|:)?\s*(?:roblox\s+)?(?:user(?:name)?\s+)?@?([A-Za-z0-9_]{3,20})\b/gi)) {
            if (!skip.test(m[1])) {
                out.roblox = m[1];
                break;
            }
        }
    }
    return out;
}

/** The model's line, with anything it left out filled from the question. */
export function wanted(show, question) {
    const guess = guessShow(question);
    return {
        place: show.place ?? guess.place,
        picture: show.picture ?? guess.picture,
        roblox: show.roblox ?? guess.roblox,
        links: show.links?.length ? show.links : guess.links,
    };
}

/* ----------------------------------------------------------------- lookups */
const within = (ms, promise) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms).unref?.())]).catch(() => null);

const EXPLICIT = /\b(sex|sexual|nude|nudity|naked|porn|pornograph|erotic|fetish|genital|penis|vagina|vulva|breast|nipple|anus|orgasm|masturbat|gore|corpse|cadaver|decapitat|beheading|execution|suicide|self-harm|massacre|lynching|autopsy|wound)/i;

/** Wikipedia's lead picture for an article title: { url, title, page, description } or null. */
async function wikiPicture(title) {
    const key = title.replace(/\s+/g, '_');
    return remember(`bounty:aiwiki:${key.toLowerCase()}`, 7 * 24 * 3600, async () => {
        const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(key)}?redirect=true`, {
            headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(6000),
        }).catch(() => null);
        if (!res?.ok)
            return { none: true };
        const body = await res.json().catch(() => null);
        if (!body || body.type === 'disambiguation')
            return { none: true };
        const page = body.content_urls?.desktop?.page ?? null;
        const orig = body.originalimage?.source;
        const thumb = body.thumbnail?.source;
        // Discord can't show SVG (flags, logos): Wikipedia's PNG preview of it is used instead, larger.
        let url = orig && /\.(png|jpe?g|gif|webp)$/i.test(orig) && (body.originalimage.width ?? 0) <= 4000 ? orig : null;
        if (!url && thumb)
            url = (body.originalimage?.width ?? 0) >= 800 ? thumb.replace(/\/\d+px-/, '/800px-') : thumb;
        return { url, title: body.title ?? title, page, description: body.description ?? '' };
    });
}

/** A Roblox account by username: { id, name, displayName, avatar, profile } or null. */
async function robloxAccount(username) {
    return remember(`bounty:airbx:${username.toLowerCase()}`, 600, async () => {
        const found = await fetch('https://users.roblox.com/v1/usernames/users', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ usernames: [username], excludeBannedUsers: true }),
            signal: AbortSignal.timeout(6000),
        }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        const user = found?.data?.[0];
        if (!user?.id)
            return { none: true };
        const thumbs = await fetch(`https://thumbnails.roblox.com/v1/users/avatar?userIds=${user.id}&size=720x720&format=Png&isCircular=false`, {
            headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6000),
        }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        const avatar = thumbs?.data?.find((d) => d.state === 'Completed')?.imageUrl ?? null;
        return { id: user.id, name: user.name, displayName: user.displayName ?? user.name, avatar, profile: `https://www.roblox.com/users/${user.id}/profile` };
    });
}

/** Does this page open? A public https address, answering with a page (or a sign-in wall), not a 404. */
async function linkOpens(url) {
    let u;
    try {
        u = new URL(url);
    }
    catch {
        return false;
    }
    // No Discord invites: an answer is no place for a server advert.
    if (u.protocol !== 'https:' || /(^|\.)discord\.gg$/i.test(u.hostname) || (/(^|\.)discord(app)?\.com$/i.test(u.hostname) && /^\/invite\//i.test(u.pathname)))
        return false;
    return remember(`bounty:ailink:${u.href.slice(0, 300)}`, 24 * 3600, async () => {
        let current = u.href;
        for (let hop = 0; hop < 3; hop++) {
            try {
                await assertPublicUrl(current);
            }
            catch {
                return false;
            }
            const res = await fetch(current, {
                redirect: 'manual', signal: AbortSignal.timeout(4500),
                headers: { 'user-agent': 'Mozilla/5.0 (compatible; bounty-discord-bot; +https://rival.cx)', accept: 'text/html,*/*' },
            }).catch(() => null);
            if (!res)
                return false;
            res.body?.cancel?.().catch?.(() => undefined);
            if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
                current = new URL(res.headers.get('location'), current).href;
                continue;
            }
            return res.ok || [401, 403, 429].includes(res.status);
        }
        return false;
    });
}

const hostLabel = (url) => {
    try {
        return new URL(url).hostname.replace(/^www\./, '').slice(0, 60);
    }
    catch {
        return 'Open';
    }
};

/**
 * Looks everything up. Returns null when there is nothing to show, otherwise
 *   { media: [{ url, alt, file? }], files: [AttachmentBuilder], caption, links: [{ label, url }] }
 * where a map is an attachment (`attachment://bounty-map.png`) and pictures are links.
 */
export async function gather(show) {
    if (!show || (!show.place && !show.picture && !show.roblox && !show.links?.length))
        return null;
    const [map, pic, rbx, ...linkChecks] = await Promise.all([
        show.place ? within(9000, placeMap(show.place)) : null,
        show.picture ? within(7000, wikiPicture(show.picture)) : null,
        show.roblox ? within(7000, robloxAccount(show.roblox)) : null,
        ...(show.links ?? []).map((l) => within(6000, linkOpens(l))),
    ]);
    const out = { media: [], files: [], caption: [], links: [] };
    if (map) {
        out.files.push(new AttachmentBuilder(map.buffer, { name: 'bounty-map.png', description: `Map of ${map.name}` }));
        out.media.push({ url: 'attachment://bounty-map.png', alt: `Map with ${map.name} circled`, file: 'bounty-map.png' });
        const lat = `${Math.abs(map.lat).toFixed(2)}°${map.lat >= 0 ? 'N' : 'S'}`, lon = `${Math.abs(map.lon).toFixed(2)}°${map.lon >= 0 ? 'E' : 'W'}`;
        out.caption.push(`${emoji('gi_pin')} **${map.name}**${map.context ? ` · ${map.context}` : ''} · ${lat} ${lon}`);
        out.links.push({ label: 'Google Maps', url: map.links.google }, { label: 'Apple Maps', url: map.links.apple });
    }
    if (pic && !pic.none && pic.url && !EXPLICIT.test(`${pic.title} ${pic.description}`)) {
        // Beside a map a second picture only squeezes both; the article stays as a button.
        if (!map) {
            out.media.push({ url: pic.url, alt: pic.title });
            out.caption.push(`${emoji('gi_globe')} Picture: **${pic.title}**${pic.description ? ` · ${pic.description}` : ''} · Wikipedia`);
        }
        if (pic.page)
            out.links.push({ label: 'Wikipedia', url: pic.page });
    }
    if (rbx && !rbx.none) {
        if (rbx.avatar)
            out.media.push({ url: rbx.avatar, alt: `${rbx.name}'s Roblox avatar` });
        out.caption.push(`${emoji('roblox')} **${rbx.displayName}** (@${rbx.name}) on Roblox`);
        out.links.push({ label: 'Roblox profile', url: rbx.profile });
    }
    (show.links ?? []).forEach((l, i) => {
        if (linkChecks[i] && !out.links.some((x) => x.url === l))
            out.links.push({ label: hostLabel(l), url: l });
    });
    out.links = out.links.slice(0, 5);
    out.media = out.media.slice(0, 3);
    if (!out.media.length && !out.links.length)
        return null;
    out.caption = out.caption.length ? `-# ${out.caption.join('\n-# ')}` : null;
    return out;
}

/* ------------------------------------------------------------- showing it */
const linkRow = (links) => new ActionRowBuilder().addComponents(links.map((l) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(l.label).setURL(l.url)));

/** Adds the pictures, caption and link buttons to a card's container (Components V2). */
export function addExtras(container, extras) {
    if (!extras)
        return;
    if (extras.media.length) {
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(extras.media.map((m) => new MediaGalleryItemBuilder().setURL(m.url).setDescription(m.alt.slice(0, 1000)))));
    }
    if (extras.caption)
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(extras.caption));
    if (extras.links.length)
        container.addActionRowComponents(linkRow(extras.links));
}

/**
 * For a plain reply (an @bounty mention): the map and pictures as attachments, the buttons as a row.
 * Pictures are downloaded (8 MB at most) because a plain message can't show a picture by its address.
 */
export async function plainExtras(extras) {
    if (!extras)
        return { files: [], components: [] };
    const files = [...extras.files];
    await Promise.all(extras.media.filter((m) => !m.file).map(async (m, i) => {
        const buf = await within(7000, fetchBuffer(m.url, { max: 8 * 1024 * 1024 }));
        if (buf) {
            const ext = (/\.(png|jpe?g|gif|webp)(?:$|\?)/i.exec(m.url)?.[1] ?? 'png').toLowerCase();
            files.push(new AttachmentBuilder(buf, { name: `bounty-picture-${i + 1}.${ext}`, description: m.alt.slice(0, 1000) }));
        }
    }));
    return { files, components: extras.links.length ? [linkRow(extras.links)] : [] };
}

/** Logs what an answer asked for and what came back, at debug level. */
export function logExtras(show, extras) {
    logger.debug({ show, media: extras?.media?.length ?? 0, links: extras?.links?.length ?? 0 }, 'ai extras');
}
