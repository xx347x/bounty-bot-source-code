/**
 * The website downloader behind `/website download`, plus the safe HTTP client the other `/website`
 * commands share.
 *
 * Safety first: only http(s) to PUBLIC addresses. The address is checked when the socket connects (a
 * custom DNS lookup), not just once beforehand, so a site cannot point a second request at 127.0.0.1 or a
 * cloud metadata address (DNS rebinding). Redirects are followed by hand and re-checked. Every response is
 * size-capped and time-limited, and the whole crawl has a byte, file and time budget.
 *
 * What it builds: an offline copy. Pages on the same site (up to the page limit, following links), and
 * everything those pages need (CSS, JS, images, fonts, icons, CSS url(...) assets) from any public host.
 * Links inside the saved HTML and CSS are rewritten to the local files, so opening index.html works
 * without the internet. robots.txt is respected for pages, like wget's mirror mode.
 */
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const UA = 'Mozilla/5.0 (compatible; bountybot-site-saver/1.0; +https://rival.cx)';

/* ----------------------------------------------------------- address safety */

export function privateAddress(ip) {
    if (net.isIPv4(ip)) {
        const [a, b] = ip.split('.').map(Number);
        return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
            || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224 || (a === 198 && (b === 18 || b === 19));
    }
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:'))
        return privateAddress(v.slice(7));
    return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
}

/** A dns.lookup that refuses private answers: used by the socket itself, so it is checked at connect time. */
function safeLookup(hostname, options, callback) {
    dns.lookup(hostname, { ...options, all: true }, (err, list) => {
        if (err)
            return callback(err);
        const ok = list.filter((x) => !privateAddress(x.address));
        if (!ok.length || ok.length !== list.length)
            return callback(Object.assign(new Error('blocked address'), { code: 'EBLOCKED' }));
        if (options?.all)
            return callback(null, ok);
        return callback(null, ok[0].address, ok[0].family);
    });
}

export class GrabError extends Error {}

/** Normalises what someone typed into a URL, or throws a friendly error. */
export function toUrl(input) {
    let raw = String(input ?? '').trim().replace(/^<|>$/g, '');
    if (!raw)
        throw new GrabError('Give a website, like `example.com` or `https://example.com/page`.');
    if (!/^[a-z]+:\/\//i.test(raw))
        raw = `https://${raw}`;
    let u;
    try {
        u = new URL(raw);
    }
    catch {
        throw new GrabError('That does not look like a web address.');
    }
    if (!/^https?:$/.test(u.protocol))
        throw new GrabError('Only http and https websites can be fetched.');
    if (u.username || u.password)
        throw new GrabError('Addresses with a username or password are not allowed.');
    if (net.isIP(u.hostname.replace(/^\[|\]$/g, '')) || /^localhost$|\.(local|internal|lan|home|localdomain|intranet|corp)$/i.test(u.hostname) || !u.hostname.includes('.'))
        throw new GrabError('Only public websites can be fetched (no IP addresses or local names).');
    if (u.port && !['80', '443', '8080', '8443'].includes(u.port))
        throw new GrabError('Only the usual web ports are allowed.');
    u.hash = '';
    return u;
}

/**
 * GET (or HEAD) a public URL. Follows up to `maxRedirects` redirects, each re-checked.
 * Returns { url, status, headers, body: Buffer, redirects: [{status, url}], ms }.
 */
export function fetchSafe(input, { max = 8 * 1024 * 1024, timeout = 12_000, method = 'GET', maxRedirects = 5, headers = {}, truncate = false } = {}) {
    const started = Date.now();
    const redirects = [];
    const go = (u, left) => new Promise((resolve, reject) => {
        const mod = u.protocol === 'http:' ? http : https;
        const req = mod.request(u, {
            method, lookup: safeLookup, timeout,
            headers: { 'user-agent': UA, accept: '*/*', 'accept-encoding': 'gzip, deflate, br', ...headers },
        }, (res) => {
            const status = res.statusCode ?? 0;
            if (status >= 300 && status < 400 && res.headers.location) {
                res.resume();
                if (left <= 0)
                    return reject(new GrabError('Too many redirects.'));
                let next;
                try {
                    next = toUrl(new URL(res.headers.location, u).href);
                }
                catch (e) {
                    return reject(e);
                }
                redirects.push({ status, url: next.href });
                return resolve(go(next, left - 1));
            }
            const declared = Number(res.headers['content-length'] ?? 0);
            // `truncate`: the caller only wants the start of the page (and its headers), so a big page is cut, not refused.
            if (declared > max && !truncate) {
                res.destroy();
                return reject(Object.assign(new GrabError('File is too large.'), { tooLarge: true }));
            }
            let stream = res;
            const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
            if (method !== 'HEAD') {
                if (encoding === 'gzip')
                    stream = res.pipe(zlib.createGunzip());
                else if (encoding === 'deflate')
                    stream = res.pipe(zlib.createInflate());
                else if (encoding === 'br')
                    stream = res.pipe(zlib.createBrotliDecompress());
            }
            const chunks = [];
            let size = 0;
            stream.on('data', (c) => {
                size += c.length;
                if (size > max) {
                    res.destroy();
                    stream.destroy();
                    if (truncate)
                        resolve({ url: u.href, status, headers: res.headers, body: Buffer.concat(chunks), redirects, ms: Date.now() - started, truncated: true, address: res.socket?.remoteAddress ?? null });
                    else
                        reject(Object.assign(new GrabError('File is too large.'), { tooLarge: true }));
                    return;
                }
                chunks.push(c);
            });
            const address = res.socket?.remoteAddress ?? null;
            stream.on('end', () => resolve({ url: u.href, status, headers: res.headers, body: Buffer.concat(chunks), redirects, ms: Date.now() - started, address }));
            stream.on('error', (e) => reject(new GrabError(e.message)));
        });
        req.on('timeout', () => req.destroy(new GrabError('The site took too long to answer.')));
        req.on('error', (e) => reject(e.code === 'EBLOCKED' ? new GrabError('That site points to a private address, so it cannot be fetched.')
            : e.code === 'ENOTFOUND' ? new GrabError('That domain does not exist (no DNS record).')
                : e instanceof GrabError ? e : new GrabError(`Could not connect: ${e.code ?? e.message}`)));
        req.end();
    });
    return go(input instanceof URL ? input : toUrl(input), maxRedirects);
}

/* ------------------------------------------------------------------- zip */

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++)
            c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();
export function crc32(buf) {
    if (typeof zlib.crc32 === 'function')
        return zlib.crc32(buf) >>> 0;
    let c = 0xFFFFFFFF;
    for (const b of buf)
        c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

/** A plain ZIP (deflate, or store when that is smaller). `files`: [{ name, data: Buffer, date? }]. */
export function makeZip(files) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    const dosTime = (d) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF;
    const dosDate = (d) => (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;
    for (const f of files) {
        const name = Buffer.from(f.name.replace(/\\/g, '/'), 'utf8');
        const raw = f.data;
        const deflated = zlib.deflateRawSync(raw, { level: 6 });
        const useDeflate = deflated.length < raw.length;
        const data = useDeflate ? deflated : raw;
        const crc = crc32(raw);
        const when = f.date ?? new Date();
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6); // UTF-8 names
        local.writeUInt16LE(useDeflate ? 8 : 0, 8);
        local.writeUInt16LE(dosTime(when), 10);
        local.writeUInt16LE(dosDate(when), 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);
        locals.push(local, name, data);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(useDeflate ? 8 : 0, 10);
        central.writeUInt16LE(dosTime(when), 12);
        central.writeUInt16LE(dosDate(when), 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, name);
        offset += local.length + name.length + data.length;
    }
    const centralSize = centrals.reduce((n, b) => n + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, end]);
}

/* ----------------------------------------------------------------- crawler */

const HTML_TYPE = /text\/html|application\/xhtml/i;
const CSS_TYPE = /text\/css/i;
const ASSET_EXT = /\.(css|js|mjs|png|jpe?g|gif|webp|avif|svg|ico|bmp|woff2?|ttf|otf|eot|mp4|webm|mp3|ogg|wav|json|xml|txt|pdf|map|webmanifest)$/i;
const EXT_FOR = {
    'text/css': '.css', 'application/javascript': '.js', 'text/javascript': '.js', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif',
    'image/webp': '.webp', 'image/avif': '.avif', 'image/svg+xml': '.svg', 'image/x-icon': '.ico', 'image/vnd.microsoft.icon': '.ico',
    'font/woff2': '.woff2', 'font/woff': '.woff', 'font/ttf': '.ttf', 'application/json': '.json', 'application/manifest+json': '.webmanifest',
};

/** robots.txt rules for `*`: a list of Disallow prefixes (Allow is honoured when longer). */
async function robotsFor(origin) {
    try {
        const r = await fetchSafe(`${origin}/robots.txt`, { max: 256 * 1024, timeout: 6000 });
        if (r.status !== 200)
            return null;
        const rules = [];
        let applies = false;
        for (const line of r.body.toString('utf8').split(/\r?\n/)) {
            const [k, ...rest] = line.replace(/#.*/, '').split(':');
            const key = k.trim().toLowerCase();
            const val = rest.join(':').trim();
            if (key === 'user-agent')
                applies = val === '*' || /bounty|rival/i.test(val);
            else if (applies && (key === 'disallow' || key === 'allow') && val)
                rules.push({ allow: key === 'allow', path: val });
        }
        return rules;
    }
    catch {
        return null;
    }
}
const robotsAllows = (rules, pathname) => {
    if (!rules?.length)
        return true;
    let best = null;
    for (const r of rules) {
        const pat = r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$');
        if (new RegExp(`^${pat}`).test(pathname) && (!best || r.path.length > best.path.length))
            best = r;
    }
    return !best || best.allow;
};

/** Where a URL is saved inside the zip. Pages become .../index.html; query strings become a short hash. */
function localPathFor(u, root, kind, contentType) {
    const sameHost = u.host === root.host;
    let p = decodeURIComponent(u.pathname).replace(/\\/g, '/');
    p = p.split('/').map((seg) => seg.replace(/[<>:"|?*\x00-\x1f]/g, '_').slice(0, 80)).join('/');
    if (kind === 'page') {
        if (p.endsWith('/'))
            p += 'index.html';
        else if (!/\.html?$/i.test(p))
            p += /\.[a-z0-9]{1,5}$/i.test(p) ? '.html' : '/index.html';
    }
    else {
        const ext = path.posix.extname(p);
        if (!ext || !ASSET_EXT.test(p)) {
            const guess = EXT_FOR[String(contentType ?? '').split(';')[0].trim().toLowerCase()];
            if (guess && !p.endsWith(guess))
                p += guess;
        }
    }
    if (u.search) {
        const h = createHash('sha1').update(u.search).digest('hex').slice(0, 8);
        const ext = path.posix.extname(p);
        p = `${p.slice(0, p.length - ext.length)}_${h}${ext}`;
    }
    p = p.replace(/^\/+/, '');
    return sameHost ? p : `_external/${u.host}/${p}`;
}

const rel = (fromFile, toFile) => {
    const r = path.posix.relative(path.posix.dirname(`/${fromFile}`), `/${toFile}`);
    return r.split('/').map(encodeURIComponent).join('/').replace(/%2E/g, '.') || './';
};

/** Every URL a page refers to, with how it is used. */
function refsInHtml(html, base) {
    const out = [];
    const add = (raw, kind, icon = false) => {
        if (!raw || /^(data:|javascript:|mailto:|tel:|#|about:|blob:)/i.test(raw.trim()))
            return;
        try {
            const u = new URL(raw.trim().replace(/&amp;/g, '&'), base);
            if (/^https?:$/.test(u.protocol)) {
                u.hash = '';
                // /index.html and / are the same page.
                if (kind === 'link')
                    u.pathname = u.pathname.replace(/\/index\.html?$/i, '/');
                out.push({ raw, url: u, kind, icon });
            }
        }
        catch { /* not a URL */ }
    };
    for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1/gis))
        add(m[2], 'link');
    for (const m of html.matchAll(/<link\b[^>]*>/gis)) {
        const tag = m[0];
        const href = tag.match(/\bhref\s*=\s*(["'])(.*?)\1/is)?.[2];
        const relv = tag.match(/\brel\s*=\s*(["'])(.*?)\1/is)?.[2]?.toLowerCase() ?? '';
        if (href && /stylesheet|icon|apple-touch|manifest|preload|modulepreload/.test(relv))
            add(href, 'asset', /icon/.test(relv));
    }
    for (const m of html.matchAll(/<(?:img|script|source|video|audio|iframe|embed|input|track)\b[^>]*?\b(?:src|poster|data-src)\s*=\s*(["'])(.*?)\1/gis))
        add(m[2], /<iframe/i.test(m[0]) ? 'skip' : 'asset');
    for (const m of html.matchAll(/\bsrcset\s*=\s*(["'])(.*?)\1/gis))
        for (const part of m[2].split(','))
            add(part.trim().split(/\s+/)[0], 'asset');
    for (const m of html.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi))
        add(m[2], 'asset');
    return out;
}
function refsInCss(css, base) {
    const out = [];
    for (const m of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)|@import\s+(['"])([^'"]+)\3/gi)) {
        const raw = m[2] ?? m[4];
        if (!raw || /^(data:|#)/i.test(raw))
            continue;
        try {
            const u = new URL(raw, base);
            if (/^https?:$/.test(u.protocol)) {
                u.hash = '';
                out.push({ raw, url: u, kind: 'asset' });
            }
        }
        catch { /* skip */ }
    }
    return out;
}

/**
 * Downloads a site. `limits`: { pages, files, bytes, perFile, timeMs, depth }.
 * `progress(state)` is called as it goes. Returns { files: [{name, data}], stats, title, favicon, startUrl }.
 */
export async function grabSite(input, limits, progress = () => {}) {
    const start = toUrl(input);
    const deadline = Date.now() + limits.timeMs;
    const first = await fetchSafe(start, { max: limits.perFile, timeout: 15_000 });
    if (first.status >= 400)
        throw new GrabError(`The site answered with HTTP ${first.status}.`);
    const root = new URL(first.url);
    const robots = await robotsFor(root.origin);
    const stats = { pages: 0, assets: 0, bytes: 0, skipped: 0, failed: 0, blockedByRobots: 0, external: 0, types: {}, ms: 0 };
    const saved = new Map(); // url → { name, data, type, kind }
    const plan = new Map(); // url → local path (decided before rewriting)
    const queue = [{ url: root, depth: 0, kind: 'page', preloaded: first }];
    const seen = new Set([root.href]);
    let title = null;
    let favicon = null;
    const startedAt = Date.now();
    let lastTick = 0;
    const tick = (force = false) => {
        if (force || Date.now() - lastTick > 1500) {
            lastTick = Date.now();
            progress({ ...stats, queued: queue.length, ms: Date.now() - startedAt });
        }
    };

    const fetchOne = async (item) => {
        if (Date.now() > deadline || stats.bytes >= limits.bytes)
            return void (stats.skipped += 1);
        if (item.kind === 'page' && stats.pages >= limits.pages)
            return void (stats.skipped += 1);
        if (item.kind !== 'page' && stats.assets >= limits.files)
            return void (stats.skipped += 1);
        if (item.kind === 'page' && !robotsAllows(robots, item.url.pathname))
            return void (stats.blockedByRobots += 1);
        let r = item.preloaded;
        try {
            r ??= await fetchSafe(item.url, { max: Math.min(limits.perFile, limits.bytes - stats.bytes), timeout: 15_000 });
        }
        catch {
            stats.failed += 1;
            return;
        }
        if (r.status >= 400) {
            stats.failed += 1;
            return;
        }
        const type = String(r.headers['content-type'] ?? '');
        const finalUrl = new URL(r.url);
        const isPage = item.kind === 'page' && HTML_TYPE.test(type);
        if (item.kind === 'page' && !isPage && !ASSET_EXT.test(finalUrl.pathname)) {
            stats.skipped += 1;
            return;
        }
        const kind = isPage ? 'page' : 'asset';
        stats.bytes += r.body.length;
        if (kind === 'page')
            stats.pages += 1;
        else
            stats.assets += 1;
        if (finalUrl.host !== root.host)
            stats.external += 1;
        const ext = isPage ? 'html' : (path.posix.extname(finalUrl.pathname).slice(1).toLowerCase() || (type.split('/')[1] ?? 'file').split(';')[0]);
        stats.types[ext] = (stats.types[ext] ?? 0) + 1;
        const entry = { url: finalUrl, data: r.body, type, kind, depth: item.depth };
        saved.set(item.url.href, entry);
        if (finalUrl.href !== item.url.href)
            saved.set(finalUrl.href, entry);
        plan.set(item.url.href, localPathFor(finalUrl, root, kind, type));
        plan.set(finalUrl.href, plan.get(item.url.href));
        // Discover more.
        let refs = [];
        if (isPage) {
            const html = r.body.toString('utf8');
            title ??= html.match(/<title[^>]*>([^<]{1,200})<\/title>/i)?.[1]?.trim() ?? null;
            const baseHref = html.match(/<base\b[^>]*href\s*=\s*(["'])(.*?)\1/i)?.[2];
            const base = baseHref ? new URL(baseHref, finalUrl) : finalUrl;
            entry.base = base;
            refs = refsInHtml(html, base);
            favicon ??= refs.find((x) => x.icon)?.url?.href ?? `${root.origin}/favicon.ico`;
        }
        else if (CSS_TYPE.test(type) || /\.css$/i.test(finalUrl.pathname)) {
            refs = refsInCss(r.body.toString('utf8'), finalUrl);
        }
        for (const ref of refs) {
            if (ref.kind === 'skip' || seen.has(ref.url.href))
                continue;
            if (ref.kind === 'link') {
                if (ref.url.host !== root.host || item.depth + 1 > limits.depth || ASSET_EXT.test(ref.url.pathname) && !/\.html?$/i.test(ref.url.pathname))
                    continue;
                seen.add(ref.url.href);
                queue.push({ url: ref.url, depth: item.depth + 1, kind: 'page' });
            }
            else {
                seen.add(ref.url.href);
                queue.push({ url: ref.url, depth: item.depth, kind: 'asset' });
            }
        }
        tick();
    };

    // Assets first within each wave keeps a page and its pictures together; 6 at a time.
    while (queue.length && Date.now() < deadline && stats.bytes < limits.bytes) {
        queue.sort((a, b) => (a.kind === b.kind ? a.depth - b.depth : a.kind === 'page' ? 1 : -1));
        const batch = queue.splice(0, 6);
        await Promise.all(batch.map(fetchOne));
    }
    stats.skipped += queue.length;
    tick(true);

    // Rewrite links in pages and stylesheets to the local copies.
    const localOf = (u) => plan.get(u.href) ?? null;
    const files = [];
    const written = new Set();
    for (const [key, e] of saved) {
        if (e.url.href !== key && saved.get(e.url.href) === e)
            continue;
        const name = plan.get(key);
        if (!name || written.has(name))
            continue;
        written.add(name);
        let data = e.data;
        if (e.kind === 'page') {
            let html = data.toString('utf8');
            const swap = (raw, base) => {
                try {
                    const u = new URL(raw.trim().replace(/&amp;/g, '&'), base);
                    const hash = u.hash;
                    u.hash = '';
                    const target = localOf(u);
                    return target ? rel(name, target) + hash : (u.host === root.host || /^https?:$/.test(u.protocol) ? u.href + hash : raw);
                }
                catch {
                    return raw;
                }
            };
            html = html.replace(/(\b(?:href|src|poster|data-src)\s*=\s*)(["'])(.*?)\2/gis, (m, a, q, raw) => (/^(data:|javascript:|mailto:|tel:|#)/i.test(raw.trim()) ? m : `${a}${q}${swap(raw, e.base)}${q}`))
                .replace(/(\bsrcset\s*=\s*)(["'])(.*?)\2/gis, (m, a, q, list) => `${a}${q}${list.split(',').map((part) => { const [u, ...rest] = part.trim().split(/\s+/); return [swap(u, e.base), ...rest].join(' '); }).join(', ')}${q}`)
                .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, raw) => (/^data:/i.test(raw) ? m : `url(${q}${swap(raw, e.base)}${q})`))
                .replace(/<base\b[^>]*>/gi, '')
                // Integrity hashes stop edited local copies from loading.
                .replace(/\s(integrity|crossorigin)\s*=\s*(["']).*?\2/gi, '');
            data = Buffer.from(html, 'utf8');
        }
        else if (/\.css$/i.test(name)) {
            const css = data.toString('utf8').replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, raw) => {
                if (/^data:/i.test(raw))
                    return m;
                try {
                    const u = new URL(raw, e.url);
                    u.hash = '';
                    const t = localOf(u);
                    return t ? `url(${q}${rel(name, t)}${q})` : m;
                }
                catch {
                    return m;
                }
            });
            data = Buffer.from(css, 'utf8');
        }
        files.push({ name, data });
    }
    stats.ms = Date.now() - startedAt;
    return { files, stats, title, favicon, root, startUrl: root.href, robots: Boolean(robots?.length) };
}
