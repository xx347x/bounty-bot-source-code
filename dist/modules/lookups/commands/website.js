/**
 * Website: download a whole site as a zip, and quick checks on any public site.
 *
 *   /website download url: example.com [pages: 30]   → a .zip you can open offline
 *   /website info / headers / meta / links / images / dns / ssl / redirects / robots / sitemap / tech / whois / status
 *
 * Every request goes through modules/lookups/sitegrab.js: public addresses only, checked at connect time,
 * size and time capped. The download shows a live progress card, then a clean card with the zip attached.
 */
import dns from 'node:dns/promises';
import tls from 'node:tls';
import { AttachmentBuilder, ContainerBuilder, FileBuilder, MessageFlags, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, SectionBuilder, ThumbnailBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import { isPremiumUser, isPremiumGuild } from '../../../core/premium.js';
import { GrabError, fetchSafe, grabSite, makeZip, toUrl } from '../sitegrab.js';
import { getJson, clip } from '../../../core/http.js';

const MB = 1024 * 1024;
const fmtBytes = (b) => (b >= MB ? `${(b / MB).toFixed(b >= 10 * MB ? 0 : 1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);
const fmtMs = (ms) => (ms >= 60_000 ? `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s` : `${(ms / 1000).toFixed(1)}s`);
const n = (v) => Number(v ?? 0).toLocaleString('en-GB');

/** Free and premium crawl budgets. Premium is a person or a server with bounty Premium. */
const LIMITS = {
    free: { pages: 25, files: 400, bytes: 40 * MB, perFile: 8 * MB, timeMs: 75_000, depth: 3 },
    premium: { pages: 150, files: 2000, bytes: 160 * MB, perFile: 25 * MB, timeMs: 180_000, depth: 6 },
};
/** What a bot may upload here: boosted servers allow more. */
const uploadCap = (guild) => ({ 2: 50 * MB, 3: 100 * MB })[guild?.premiumTier] ?? 10 * MB;
const running = new Set();

const card = (blocks, extra = {}) => {
    const c = new ContainerBuilder();
    blocks.filter(Boolean).forEach((b, i) => {
        if (i)
            c.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
        if (typeof b === 'string')
            c.addTextDisplayComponents(new TextDisplayBuilder().setContent(b));
        else
            b(c);
    });
    // keepIcons: the spinner and globe are information here, not decoration (see undecorate in core/emoji.js).
    return { components: [c], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, keepIcons: true, ...extra };
};
const errText = (e) => (e instanceof GrabError || e instanceof UsageError ? e.message : 'Something went wrong talking to that site.');

/* --------------------------------------------------------------- download */

async function download(ctx) {
    const url = toUrl(ctx.args[0]);
    const premium = (await isPremiumUser(ctx.author.id)) || (ctx.guild ? await isPremiumGuild(ctx.guild.id) : false);
    const base = premium ? LIMITS.premium : LIMITS.free;
    const wanted = ctx.args[1] ? Number(ctx.args[1]) : null;
    if (wanted !== null && (!Number.isInteger(wanted) || wanted < 1))
        throw new UsageError('Pages has to be a whole number, like 10.');
    if (wanted && wanted > base.pages && !premium)
        throw new UsageError(`Free downloads go up to ${base.pages} pages. rival Premium raises it to ${LIMITS.premium.pages}.`, 'See `/premium buy`.');
    const limits = { ...base, pages: Math.min(wanted ?? (premium ? 60 : 15), base.pages) };
    const key = ctx.author.id;
    if (running.has(key))
        throw new UsageError('You already have a download running. Wait for it to finish.');
    running.add(key);
    const head = `## ${emoji('globe')} ${url.host}`;
    const progressCard = (s, note = 'Downloading') => card([
        `${head}\n${emoji('loading')} **${note}…**`,
        s ? `${emoji('chevron')} Pages: **${s.pages}** / ${limits.pages}\n${emoji('chevron')} Files: **${n(s.assets)}**\n${emoji('chevron')} Size: **${fmtBytes(s.bytes)}**\n${emoji('chevron')} Time: **${fmtMs(s.ms ?? 0)}**${s.queued ? `\n-# ${n(s.queued)} more in the queue` : ''}` : `-# Reading robots.txt and the first page${premium ? ' · Premium limits' : ''}`,
    ]);
    let msg = null;
    const edit = (body) => (ctx.isSlash ? ctx.interaction.editReply(body) : msg?.edit(body))?.catch?.(() => null);
    try {
        msg = await ctx.send(progressCard(null, 'Starting'));
        const result = await grabSite(url, limits, (s) => void edit(progressCard(s)));
        await edit(progressCard({ ...result.stats, queued: 0 }, 'Zipping'));
        const s = result.stats;
        const readme = Buffer.from([
            `Saved by rival from ${result.startUrl}`,
            `Date: ${new Date().toISOString()}`,
            `Pages: ${s.pages}, other files: ${s.assets}, size: ${fmtBytes(s.bytes)}`,
            '',
            'Open index.html in a browser. Links between saved pages and to saved images, styles and scripts',
            'were changed to point at the local copies. Pages that were not saved still link to the live site.',
            'Files from other domains are under _external/. Things a site builds with JavaScript after it loads',
            '(and anything behind a login) cannot be saved this way.',
            result.robots ? '\nThe site\'s robots.txt was respected, so some pages may have been left out.' : '',
        ].join('\n'), 'utf8');
        const zip = makeZip([...result.files, { name: '_saved-by-bounty.txt', data: readme }]);
        const cap = uploadCap(ctx.guild);
        const fileName = `${url.host.replace(/[^a-z0-9.-]/gi, '_')}.zip`;
        const top = Object.entries(s.types).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `\`${k}\` ${v}`).join(' · ');
        const stats = [
            `${emoji('chevron')} **${s.pages}** page${s.pages === 1 ? '' : 's'} · **${n(s.assets)}** files · **${fmtBytes(s.bytes)}** → zip **${fmtBytes(zip.length)}**`,
            `${emoji('chevron')} Took **${fmtMs(s.ms)}**${s.external ? ` · ${n(s.external)} files from other domains` : ''}`,
            top ? `${emoji('chevron')} ${top}` : null,
            s.skipped || s.failed || s.blockedByRobots ? `-# Left out: ${[s.skipped && `${n(s.skipped)} over the limit`, s.failed && `${n(s.failed)} failed`, s.blockedByRobots && `${n(s.blockedByRobots)} blocked by robots.txt`].filter(Boolean).join(', ')}${!premium && s.skipped ? ' · Premium saves up to 150 pages' : ''}` : null,
        ].filter(Boolean).join('\n');
        const title = `## ${emoji('globe')} ${clip(result.title ?? url.host, 80)}\n[${clip(result.startUrl, 90)}](${result.startUrl})`;
        const titleBlock = result.favicon && /^https:/.test(result.favicon)
            ? (c) => c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(title)).setThumbnailAccessory(new ThumbnailBuilder().setURL(result.favicon)))
            : title;
        if (zip.length > cap) {
            return edit(card([titleBlock, stats, `${emoji('warn2_amber')} The zip is **${fmtBytes(zip.length)}**, over the **${fmtBytes(cap)}** upload limit here.\n-# Try fewer pages (\`pages: 5\`), or run it in a server with more boosts.`]));
        }
        const body = card([
            titleBlock,
            stats,
            (c) => c.addFileComponents(new FileBuilder().setURL(`attachment://${fileName}`)),
            `-# Open index.html inside the zip. Saved for personal, offline use: respect the site’s copyright.`,
        ], { files: [new AttachmentBuilder(zip, { name: fileName })] });
        return edit(body);
    }
    catch (e) {
        return edit(card([`${head}\n${emoji('cross2_red')} **Could not download it.** ${errText(e)}`]));
    }
    finally {
        running.delete(key);
    }
}

/* ---------------------------------------------------------------- checks */

const getPage = async (ctx) => {
    const url = toUrl(ctx.args[0]);
    try {
        return { url, r: await fetchSafe(url, { max: 4 * MB }) };
    }
    catch (e) {
        throw new UsageError(errText(e));
    }
};
const htmlOf = (r) => r.body.toString('utf8');
const metaTag = (html, key) => html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${key}["'][^>]*content=["']([^"']*)`, 'i'))?.[1]
    ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${key}["']`, 'i'))?.[1] ?? null;
const decode = (s) => String(s ?? '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

const TECH = [
    ['WordPress', /wp-content|wp-includes/i], ['Shopify', /cdn\.shopify\.com|Shopify\.theme/i], ['Wix', /wixstatic\.com|_wixCIDX/i], ['Squarespace', /squarespace\.com|static1\.squarespace/i],
    ['Webflow', /webflow\.js|data-wf-page/i], ['Next.js', /__NEXT_DATA__|\/_next\//i], ['Nuxt', /__NUXT__|\/_nuxt\//i], ['Gatsby', /___gatsby/i], ['React', /react(-dom)?(\.production)?(\.min)?\.js|data-reactroot/i],
    ['Vue', /vue(\.runtime)?(\.min)?\.js|data-v-[0-9a-f]{8}/i], ['Angular', /ng-version=|angular(\.min)?\.js/i], ['Svelte', /svelte-[a-z0-9]{6}/i], ['Astro', /astro-island|\/_astro\//i],
    ['jQuery', /jquery(\.min)?\.js/i], ['Bootstrap', /bootstrap(\.min)?\.(css|js)/i], ['Tailwind', /tailwind|class="[^"]*\b(?:px|py|mx|my)-\d/i], ['Font Awesome', /font-?awesome/i],
    ['Google Analytics', /googletagmanager\.com|google-analytics\.com|gtag\(/i], ['Cloudflare', /cdn-cgi|cloudflareinsights/i], ['Vercel', /vercel/i], ['Netlify', /netlify/i],
    ['Google Fonts', /fonts\.googleapis\.com/i], ['reCAPTCHA', /recaptcha/i], ['hCaptcha', /hcaptcha/i], ['Stripe', /js\.stripe\.com/i], ['Ghost', /ghost-(?:url|sdk)|content="Ghost/i],
];

const CHECKS = [
    ['info', 'Status, title, server and response time', async (ctx) => {
        const { url, r } = await getPage(ctx);
        const html = htmlOf(r);
        const ips = await dns.lookup(new URL(r.url).hostname, { all: true }).catch(() => []);
        return {
            title: decode(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim()) || url.host, url: r.url,
            description: clip(decode(metaTag(html, 'description') ?? metaTag(html, 'og:description') ?? 'No description.'), 300),
            thumbnail: metaTag(html, 'og:image') ?? undefined,
            fields: [
                { name: 'Status', value: `HTTP ${r.status}`, inline: true }, { name: 'Response', value: `${r.ms} ms`, inline: true },
                { name: 'Size', value: fmtBytes(r.body.length), inline: true }, { name: 'Server', value: String(r.headers.server ?? 'hidden').slice(0, 60), inline: true },
                { name: 'Type', value: String(r.headers['content-type'] ?? '?').split(';')[0], inline: true }, { name: 'IP', value: ips.slice(0, 2).map((x) => x.address).join('\n') || '?', inline: true },
                r.redirects.length ? { name: 'Redirects', value: String(r.redirects.length), inline: true } : null,
            ].filter(Boolean),
        };
    }],
    ['headers', 'The HTTP response headers', async (ctx) => {
        const { r } = await getPage(ctx);
        const lines = Object.entries(r.headers).filter(([k]) => k !== 'set-cookie').map(([k, v]) => `${k}: ${String(v).slice(0, 150)}`);
        return { title: `Headers · HTTP ${r.status}`, url: r.url, description: `\`\`\`yaml\n${lines.join('\n').slice(0, 3800)}\n\`\`\`` };
    }],
    ['meta', 'SEO and link-preview tags', async (ctx) => {
        const { r } = await getPage(ctx);
        const h = htmlOf(r);
        const tags = ['description', 'keywords', 'author', 'robots', 'theme-color', 'og:title', 'og:description', 'og:type', 'og:site_name', 'og:image', 'twitter:card', 'twitter:site', 'twitter:title'];
        const rows = tags.map((k) => [k, metaTag(h, k)]).filter(([, v]) => v);
        const canonical = h.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)/i)?.[1];
        return { title: 'Meta tags', url: r.url, thumbnail: metaTag(h, 'og:image') ?? undefined, description: [...rows.map(([k, v]) => `**${k}:** ${clip(decode(v), 200)}`), canonical ? `**canonical:** ${canonical}` : null, `**lang:** ${h.match(/<html[^>]*\blang=["']([^"']+)/i)?.[1] ?? 'not set'}`].filter(Boolean).join('\n') || 'No meta tags found.' };
    }],
    ['links', 'Every link on a page', async (ctx) => {
        const { r } = await getPage(ctx);
        const base = new URL(r.url);
        const links = [...new Set([...htmlOf(r).matchAll(/<a\b[^>]*href=["']([^"'#]+)/gi)].map((m) => { try { return new URL(decode(m[1]), base).href; } catch { return null; } }).filter((x) => x && /^https?:/.test(x)))];
        const inside = links.filter((l) => new URL(l).host === base.host);
        return { title: `${links.length} links`, url: r.url, description: `**${inside.length}** on this site · **${links.length - inside.length}** elsewhere\n${links.slice(0, 25).map((l) => `• <${clip(l, 120)}>`).join('\n')}${links.length > 25 ? `\n-# …and ${links.length - 25} more` : ''}` };
    }],
    ['images', 'Images used on a page', async (ctx) => {
        const { r } = await getPage(ctx);
        const base = new URL(r.url);
        const imgs = [...new Set([...htmlOf(r).matchAll(/<img\b[^>]*\bsrc=["']([^"']+)/gi)].map((m) => { try { return new URL(decode(m[1]), base).href; } catch { return null; } }).filter((x) => x && /^https?:/.test(x)))];
        return { title: `${imgs.length} images`, url: r.url, image: imgs.find((x) => /^https:/.test(x)), description: imgs.slice(0, 20).map((l) => `• <${clip(l, 120)}>`).join('\n') || 'No <img> tags on this page.' };
    }],
    ['favicon', 'The site icon', async (ctx) => {
        const { r } = await getPage(ctx);
        const base = new URL(r.url);
        const href = htmlOf(r).match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]*href=["']([^"']+)/i)?.[1] ?? '/favicon.ico';
        const icon = new URL(decode(href), base).href;
        return { title: 'Favicon', url: icon, thumbnail: /^https:/.test(icon) ? icon : undefined, description: `<${icon}>` };
    }],
    ['redirects', 'Follow every redirect hop', async (ctx) => {
        const { url, r } = await getPage(ctx);
        return { title: `${r.redirects.length} redirect${r.redirects.length === 1 ? '' : 's'}`, description: [`\`start\` ${url.href}`, ...r.redirects.map((x) => `\`${x.status}\` → ${x.url}`), `\`${r.status}\` final`].join('\n') };
    }],
    ['robots', 'The robots.txt file', async (ctx) => {
        const url = toUrl(ctx.args[0]);
        const r = await fetchSafe(`${url.origin}/robots.txt`, { max: 512 * 1024 }).catch((e) => { throw new UsageError(errText(e)); });
        if (r.status !== 200)
            return { title: 'robots.txt', description: `No robots.txt (HTTP ${r.status}): everything is allowed.` };
        return { title: 'robots.txt', url: `${url.origin}/robots.txt`, description: `\`\`\`\n${r.body.toString('utf8').slice(0, 3800)}\n\`\`\`` };
    }],
    ['sitemap', 'Pages listed in the sitemap', async (ctx) => {
        const url = toUrl(ctx.args[0]);
        const r = await fetchSafe(`${url.origin}/sitemap.xml`, { max: 4 * MB }).catch((e) => { throw new UsageError(errText(e)); });
        if (r.status !== 200)
            return { title: 'Sitemap', description: `No sitemap.xml at the usual place (HTTP ${r.status}).` };
        const locs = [...r.body.toString('utf8').matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1]);
        return { title: `Sitemap · ${locs.length} entries`, url: `${url.origin}/sitemap.xml`, description: locs.slice(0, 25).map((l) => `• <${clip(l, 120)}>`).join('\n') + (locs.length > 25 ? `\n-# …and ${locs.length - 25} more` : '') };
    }],
    ['tech', 'Guess the frameworks and services a site uses', async (ctx) => {
        const { r } = await getPage(ctx);
        const blob = `${htmlOf(r)}\n${JSON.stringify(r.headers)}`;
        const found = TECH.filter(([, re]) => re.test(blob)).map(([name]) => name);
        const gen = metaTag(htmlOf(r), 'generator');
        return { title: 'Technology', url: r.url, description: [found.length ? found.map((x) => `${emoji('check2_green')} ${x}`).join('\n') : 'Nothing recognisable (it may be custom-built).', gen ? `\n**Generator:** ${decode(gen)}` : null, r.headers['x-powered-by'] ? `**Powered by:** ${r.headers['x-powered-by']}` : null].filter(Boolean).join('\n'), footer: 'A best guess from the page’s code and headers' };
    }],
    ['dns', 'DNS records (A, AAAA, MX, NS, TXT, CNAME)', async (ctx) => {
        const host = toUrl(ctx.args[0]).hostname;
        const get = (t) => dns.resolve(host, t).catch(() => []);
        const [A, AAAA, MX, NS, TXT, CNAME] = await Promise.all(['A', 'AAAA', 'MX', 'NS', 'TXT', 'CNAME'].map(get));
        const fmt = (list, f = (x) => x) => (list.length ? list.slice(0, 6).map(f).join('\n') : '—');
        return { title: `DNS · ${host}`, fields: [
            { name: 'A', value: fmt(A), inline: true }, { name: 'AAAA', value: fmt(AAAA), inline: true }, { name: 'CNAME', value: fmt(CNAME), inline: true },
            { name: 'MX', value: fmt(MX.sort((a, b) => a.priority - b.priority), (x) => `${x.priority} ${x.exchange}`), inline: true }, { name: 'NS', value: fmt(NS), inline: true },
            { name: 'TXT', value: clip(fmt(TXT, (x) => x.join('')), 1000) },
        ] };
    }],
    ['ssl', 'The HTTPS certificate', async (ctx) => {
        const host = toUrl(ctx.args[0]).hostname;
        const addr = (await dns.lookup(host, { all: true }).catch(() => [])).find(Boolean);
        if (!addr)
            throw new UsageError('That domain does not resolve.');
        const cert = await new Promise((resolve, reject) => {
            const s = tls.connect({ host: addr.address, port: 443, servername: host, rejectUnauthorized: false, timeout: 8000 }, () => {
                const c = s.getPeerCertificate();
                resolve({ c, authorized: s.authorized, error: s.authorizationError, protocol: s.getProtocol() });
                s.end();
            });
            s.on('error', reject);
            s.on('timeout', () => s.destroy(new Error('timeout')));
        }).catch(() => { throw new UsageError('Could not open an HTTPS connection to that site.'); });
        const { c } = cert;
        const until = new Date(c.valid_to);
        const days = Math.round((until - Date.now()) / 86_400_000);
        return { title: `${cert.authorized ? '🔒' : '⚠️'} ${host}`, description: cert.authorized ? 'The certificate is valid and trusted.' : `Not trusted: ${cert.error}`, fields: [
            { name: 'Issued to', value: String(c.subject?.CN ?? '?'), inline: true }, { name: 'Issuer', value: String(c.issuer?.O ?? c.issuer?.CN ?? '?'), inline: true },
            { name: 'Protocol', value: String(cert.protocol ?? '?'), inline: true }, { name: 'Valid from', value: `<t:${Math.floor(new Date(c.valid_from) / 1000)}:D>`, inline: true },
            { name: 'Expires', value: `<t:${Math.floor(until / 1000)}:D> (${days} days)`, inline: true },
            { name: 'Also covers', value: clip(String(c.subjectaltname ?? '').replace(/DNS:/g, '').split(', ').slice(0, 8).join(', ') || '—', 300) },
        ] };
    }],
    ['whois', 'Domain registration (RDAP)', async (ctx) => {
        const host = toUrl(ctx.args[0]).hostname.split('.').slice(-2).join('.');
        const r = await getJson(`https://rdap.org/domain/${host}`, 'RDAP');
        if (!r)
            throw new UsageError('No registration record found (some country domains do not publish one).');
        const ev = (a) => r.events?.find((e) => e.eventAction === a)?.eventDate;
        const reg = r.entities?.find((e) => e.roles?.includes('registrar'));
        const regName = reg?.vcardArray?.[1]?.find((x) => x[0] === 'fn')?.[3];
        return { title: `Whois · ${host}`, fields: [
            { name: 'Registrar', value: String(regName ?? '?'), inline: true }, { name: 'Status', value: (r.status ?? []).slice(0, 3).join(', ') || '?', inline: true },
            ev('registration') ? { name: 'Registered', value: `<t:${Math.floor(new Date(ev('registration')) / 1000)}:D>`, inline: true } : null,
            ev('expiration') ? { name: 'Expires', value: `<t:${Math.floor(new Date(ev('expiration')) / 1000)}:D>`, inline: true } : null,
            ev('last changed') ? { name: 'Updated', value: `<t:${Math.floor(new Date(ev('last changed')) / 1000)}:R>`, inline: true } : null,
            r.nameservers?.length ? { name: 'Nameservers', value: r.nameservers.slice(0, 4).map((x) => x.ldhName.toLowerCase()).join('\n') } : null,
        ].filter(Boolean) };
    }],
    ['status', 'Is it up? Response time from here', async (ctx) => {
        const url = toUrl(ctx.args[0]);
        const r = await fetchSafe(url, { method: 'GET', max: 2 * MB }).catch((e) => ({ error: errText(e) }));
        if (r.error)
            return { title: `${emoji('cross2_red')} ${url.host} looks down`, description: r.error, tone: 'warn' };
        return { title: `${r.status < 400 ? emoji('check2_green') : emoji('warn2_amber')} ${url.host} is ${r.status < 400 ? 'up' : 'answering with an error'}`, description: `HTTP **${r.status}** in **${r.ms} ms**` };
    }],
];

const checkLeaf = ([name, description, run]) => [name, {
    name, module: 'Lookups', dmSafe: true, description, usage: `website ${name} <url>`,
    examples: [`website ${name} example.com`],
    cooldown: { uses: 4, windowMs: 20_000, scope: 'user' },
    execute: async (ctx) => {
        if (!ctx.args[0])
            throw new UsageError('Give a website, like `example.com`.');
        try {
            return ctx.send(await run(ctx));
        }
        catch (e) {
            if (e instanceof GrabError)
                throw new UsageError(e.message);
            throw e;
        }
    },
}];

export const website = defineCommand({
    name: 'website',
    aliases: ['site'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Download a website as a zip, and check any site’s DNS, SSL, headers and tech',
    subcommands: {
        download: {
            name: 'download', aliases: ['dl', 'save', 'mirror', 'grab'], module: 'Lookups', dmSafe: true,
            description: 'Download a whole website (pages, styles, scripts, images) as a zip',
            usage: 'website download <url> [pages]',
            optionHints: { url: 'The website, like example.com', pages: 'How many pages to save (free 25, premium 150)' },
            examples: ['website download example.com', 'website download https://example.com/docs 10'],
            cooldown: { uses: 2, windowMs: 60_000, scope: 'user' },
            execute: async (ctx) => {
                if (!ctx.args[0])
                    throw new UsageError('Give a website to download.', 'Example: `/website download url: example.com`');
                try {
                    return await download(ctx);
                }
                catch (e) {
                    if (e instanceof GrabError)
                        throw new UsageError(e.message);
                    throw e;
                }
            },
        },
        ...Object.fromEntries(CHECKS.map(checkLeaf)),
    },
});
