/**
 * Screenshots of a site the AI builder is making (modules/ai/build.js), for the pictures in its step pills.
 *
 * The screenshot service (Microlink, the same one `lookup web element` uses) needs an address it can open, so the
 * site's files are served by bounty's own API for a few minutes at /preview/<random token>/<file>, then forgotten.
 * Such a page is locked down: it runs in a sandbox with no origin (no cookies, no storage, no reaching bounty's
 * API as itself), cannot submit forms, is not indexed and is never cached. The token is 24 random bytes and the
 * address is never shown to anyone; only the picture is.
 *
 * Microlink's free tier allows about 50 screenshots a day; MICROLINK_API_KEY in .env lifts that. When a screenshot
 * can't be taken the build carries on without the picture.
 */
import { randomBytes } from 'node:crypto';
import { logger } from '../../core/logger.js';

const TTL_MS = 10 * 60_000;
const sites = new Map(); // token → { files: Map(path → text), until }

const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', json: 'application/json' };
const sweep = () => { const now = Date.now(); for (const [k, v] of sites) if (v.until < now) sites.delete(k); };

/** Serves a file of a hosted site, or 404. Called by the dashboard server for /preview/… */
export function servePreview(req, res, pathname) {
    sweep();
    const m = /^\/preview\/([A-Za-z0-9_-]{32})\/?(.*)$/.exec(pathname);
    const site = m ? sites.get(m[1]) : null;
    const file = site ? (m[2] || 'index.html') : null;
    const body = file ? site.files.get(file) : null;
    if (req.method !== 'GET' || body == null) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end('Not found.');
        return;
    }
    res.writeHead(200, {
        'content-type': TYPES[file.split('.').pop()] ?? 'text/plain; charset=utf-8',
        'content-security-policy': "sandbox allow-scripts; default-src * data: blob: 'unsafe-inline' 'unsafe-eval'; form-action 'none'; frame-ancestors 'none'",
        'x-robots-tag': 'noindex, nofollow',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
    });
    res.end(body);
}

let ip = null;
async function publicBase() {
    if (process.env.BOT_PUBLIC_URL)
        return process.env.BOT_PUBLIC_URL.trim().replace(/\/+$/, '');
    const { apiPort } = await import('../dashboard/server.js');
    const port = apiPort();
    if (!port)
        return null;
    ip ??= await import('../dashboard/sitelink.js').then((m) => m.publicIp()).catch(() => null);
    return ip ? `http://${ip.replace(/\./g, '-')}.sslip.io:${port}` : null;
}

/**
 * A screenshot of the site made of `files` ({ 'index.html': '…', 'styles.css': '…' }), as a PNG or JPEG
 * Buffer, or null when it couldn't be taken. 1280×800, like a laptop screen.
 */
export async function screenshot(files) {
    const base = await publicBase();
    if (!base)
        return null;
    sweep();
    const token = randomBytes(24).toString('base64url');
    sites.set(token, { files: new Map(Object.entries(files)), until: Date.now() + TTL_MS });
    const key = process.env.MICROLINK_API_KEY;
    const api = key ? 'https://pro.microlink.io' : 'https://api.microlink.io';
    const params = new URLSearchParams({ url: `${base}/preview/${token}/`, screenshot: 'true', meta: 'false', 'viewport.width': '1280', 'viewport.height': '800', waitUntil: 'networkidle2', force: 'true' });
    try {
        const meta = await fetch(`${api}/?${params}`, { headers: key ? { 'x-api-key': key } : {}, signal: AbortSignal.timeout(40_000) }).then((r) => r.json()).catch(() => null);
        const shot = meta?.status === 'success' ? meta.data?.screenshot?.url : null;
        if (!shot) {
            logger.info({ status: meta?.status, code: meta?.code }, 'ai build: no screenshot');
            return null;
        }
        const img = await fetch(shot, { signal: AbortSignal.timeout(20_000) });
        if (!img.ok)
            return null;
        const buffer = Buffer.from(await img.arrayBuffer());
        // Discord takes files up to about 10 MB; a laptop-sized screenshot is far under that.
        if (buffer.length < 200 || buffer.length > 7_500_000)
            return null;
        return { buffer, ext: (img.headers.get('content-type') ?? '').includes('jpeg') ? 'jpg' : 'png' };
    }
    catch (err) {
        logger.info({ err: err?.message }, 'ai build: screenshot failed');
        return null;
    }
    finally {
        // The picture is taken; nobody needs the page any more.
        setTimeout(() => sites.delete(token), 60_000).unref?.();
    }
}

/* --------------------------------------------------------------- the small picture in a step's line */
const THUMB_NAME = /^shot[0-9a-f]{12}$/;
const THUMB_POOL = 300;
/**
 * A screenshot as a small rounded picture that sits in a line of text, the way Claude shows "Read mapsheet.png"
 * with the picture beside it (hesis, 2026-11-26: "make it an emoji not a full image"). Discord has no small inline
 * pictures, so it is uploaded as one of bounty's own emoji. Returns the emoji as text (`<:shot…:id>`), or null
 * when it couldn't be made, and the step shows the picture at the side instead.
 *
 * bounty keeps the newest 300 of these (the application can hold 2,000 emoji in all) and removes the oldest
 * beyond that; a step whose picture has been removed shows its name (`:shot…:`) in its place. The names have no
 * underscore, so the icon loader (core/emoji.js) never takes one for an icon.
 */
export async function thumbEmoji(client, shot) {
    try {
        const emojis = client?.application?.emojis;
        if (!emojis?.create || !shot?.buffer)
            return null;
        const sharp = (await import('sharp')).default;
        const mask = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" rx="28" ry="28"/></svg>');
        const png = await sharp(shot.buffer).resize(128, 128, { fit: 'cover', position: 'top' }).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
        const mine = [...(emojis.cache?.values?.() ?? [])].filter((e) => THUMB_NAME.test(e.name ?? '')).sort((a, b) => (a.createdTimestamp ?? 0) - (b.createdTimestamp ?? 0));
        for (const old of mine.slice(0, Math.max(0, mine.length - (THUMB_POOL - 1))))
            await old.delete().catch(() => undefined);
        const made = await emojis.create({ attachment: png, name: `shot${randomBytes(6).toString('hex')}` });
        return made ? made.toString() : null;
    }
    catch (err) {
        logger.debug({ err: err?.message }, 'ai build: no small picture');
        return null;
    }
}
