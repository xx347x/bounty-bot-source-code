/**
 * `/websecurity`: a passive security check of a website, as a graded report.
 *
 * Everything here is what the site already hands to any visitor or publishes about itself: one
 * page load over HTTPS and one over HTTP, the certificate it presents, its public DNS records, its
 * registration record (RDAP) and its security.txt and robots.txt. Nothing is probed, guessed or
 * attacked. Requests to the site go through the safe client in ./sitegrab.js, which refuses
 * private addresses at connect time and re-checks every redirect.
 *
 * The checks are plain functions over what was fetched, so they can be tested without a network.
 * Each finding is ok / warn / bad / info with points earned out of points possible; the grade is
 * the share of points earned.
 */
import dns from 'node:dns/promises';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';
import { MessageFlags } from 'discord.js';
import { cid } from '../../core/client.js';
import { consume } from '../../core/cache.js';
import { defineCommand } from '../../core/command.js';
import { emoji } from '../../core/emoji.js';
import { UpstreamError, UsageError } from '../../core/errors.js';
import { bar, btn, clip, code, menu, plain, sheet, stamp } from '../../core/sheet.js';
import { GrabError, fetchSafe, privateAddress, toUrl } from './sitegrab.js';

const NS = 'websec';
const COOLDOWN_MS = 20_000;
const REPORT_TTL_MS = 15 * 60_000;
const MAX_REPORTS = 400;
const ICON = { ok: 'check2', warn: 'warn2', bad: 'cross2', info: 'info2' };
export const SECTIONS = [
    ['overview', 'Overview', 'Grade, key facts and what to fix first', 'shield2'],
    ['https', 'HTTPS and certificate', 'Encryption, redirects and the certificate', 'lock'],
    ['headers', 'Security headers', 'The browser protections the site switches on', 'file'],
    ['cookies', 'Cookies', 'How the cookies it sets are protected', 'cookie'],
    ['dns', 'DNS and email', 'SPF, DMARC, DNSSEC, CAA and mail servers', 'mail'],
    ['domain', 'Domain and hosting', 'Registrar, dates and where it is hosted', 'server'],
    ['files', 'Published files', 'security.txt and robots.txt', 'search'],
    ['raw', 'Response headers', 'Exactly what the server sent', 'terminal'],
];

/* ------------------------------------------------------------------ report */
const finding = (status, title, detail = '', points = 0, worth = 0) => ({ status, title, detail, points, worth });
const allOf = (report) => Object.values(report.sections).flat();
export function scoreOf(report) {
    const all = allOf(report);
    const worth = all.reduce((n, f) => n + f.worth, 0);
    return worth ? Math.round(100 * all.reduce((n, f) => n + f.points, 0) / worth) : 0;
}
export const gradeOf = (score) => (score >= 95 ? 'A+' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F');
const count = (report, status) => allOf(report).filter((f) => f.status === status).length;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const day = (text) => {
    const t = text ? new Date(text) : null;
    return t && !Number.isNaN(t.getTime()) ? t : null;
};
/** One header's value (the first, when a server sent it twice). */
const header = (page, name) => {
    const v = page?.headers?.[name];
    return Array.isArray(v) ? v[0] : v ?? null;
};
const text = (page) => (page && page.status === 200 ? page.body.toString('utf8') : '');

/* ------------------------------------------------------------------ checks */
export function checkTransport(https, http, cert, now = new Date()) {
    const out = [];
    if (!https)
        out.push(finding('bad', 'No working HTTPS', 'The site did not answer over an encrypted connection.', 0, 15));
    else
        out.push(finding('ok', 'HTTPS works', `Answered ${https.status} at ${code(https.url, 70)}`, 15, 15));
    if (!http)
        out.push(finding(https ? 'ok' : 'info', 'Plain HTTP is closed', 'Nothing answers on the unencrypted port.', https ? 10 : 0, 10));
    else if (http.url.startsWith('https:'))
        out.push(finding('ok', 'HTTP redirects to HTTPS', `${plural(http.redirects.length, 'redirect')} to the encrypted site.`, 10, 10));
    else
        out.push(finding('bad', 'HTTP is not redirected to HTTPS', 'Visitors who type the address without https stay on an unencrypted page.', 0, 10));
    if (cert.ok) {
        out.push(finding('ok', 'Certificate is valid', `Issued by ${code(cert.issuer || 'unknown', 50)} for ${code(cert.subject || cert.names[0] || '?', 50)}`, 10, 10));
        const expires = day(cert.notAfter);
        if (expires) {
            const days = Math.floor((expires.getTime() - now.getTime()) / 86_400_000);
            const label = `Expires ${stamp(expires, 'D')} (${plural(days, 'day')})`;
            out.push(days >= 14 ? finding('ok', 'Certificate has time left', label, 5, 5) : finding('warn', 'Certificate expires soon', label, 2, 5));
        }
        if (cert.protocol) {
            const old = ['TLSv1', 'TLSv1.1', 'SSLv3'].includes(cert.protocol);
            out.push(finding(old ? 'bad' : 'ok', `Connection uses ${cert.protocol}`, `Cipher ${code(cert.cipher || '?', 50)}${old ? '. This version is outdated.' : ''}`));
        }
    }
    else {
        const why = String(cert.error || 'The certificate could not be verified');
        out.push(finding('bad', 'Certificate problem', `${why[0].toUpperCase()}${why.slice(1)}.`, 0, 15));
    }
    return out;
}

export function checkHeaders(page) {
    if (!page)
        return [finding('info', 'No page to read', 'The site did not return a page, so its headers could not be checked.')];
    const out = [];
    const secure = page.url.startsWith('https:');
    const hsts = header(page, 'strict-transport-security');
    if (hsts) {
        const seconds = Number(/max-age\s*=\s*"?(\d+)/i.exec(hsts)?.[1] ?? 0);
        const extra = [['includes subdomains', 'includesubdomains'], ['preload', 'preload']].filter(([, key]) => hsts.toLowerCase().includes(key)).map(([word]) => word).join(', ');
        const days = Math.floor(seconds / 86_400);
        const line = `Browsers remember to use HTTPS for ${plural(days, 'day')}${extra ? ` (${extra}).` : '.'}`;
        out.push(seconds >= 15_552_000 ? finding('ok', 'HSTS is on', line, 10, 10) : finding('warn', 'HSTS is on, but short', `${line} Six months or more is recommended.`, 6, 10));
    }
    else {
        out.push(finding(secure ? 'bad' : 'info', 'No HSTS', 'Without Strict-Transport-Security a browser can be pushed back to plain HTTP.', 0, 10));
    }
    const csp = header(page, 'content-security-policy');
    if (csp) {
        const weak = ['unsafe-inline', 'unsafe-eval'].filter((word) => csp.toLowerCase().includes(word));
        out.push(weak.length
            ? finding('warn', 'Content Security Policy is loose', `It allows ${weak.join(' and ')}, which weakens protection against injected scripts.`, 9, 15)
            : finding('ok', 'Content Security Policy is set', 'The site limits where scripts and other content can load from.', 15, 15));
    }
    else if (header(page, 'content-security-policy-report-only'))
        out.push(finding('warn', 'Content Security Policy is report-only', 'Violations are reported but nothing is blocked yet.', 4, 15));
    else
        out.push(finding('bad', 'No Content Security Policy', 'Nothing limits where scripts can load from, the main defence against injected code.', 0, 15));
    const frame = (header(page, 'x-frame-options') ?? '').toLowerCase();
    out.push((csp ?? '').toLowerCase().includes('frame-ancestors') || ['deny', 'sameorigin'].some((word) => frame.includes(word))
        ? finding('ok', 'Clickjacking protection', 'Other sites cannot put this one inside a hidden frame.', 8, 8)
        : finding('bad', 'No clickjacking protection', 'Neither X-Frame-Options nor a frame-ancestors rule is set.', 0, 8));
    out.push((header(page, 'x-content-type-options') ?? '').toLowerCase().includes('nosniff')
        ? finding('ok', 'MIME sniffing is off', 'X-Content-Type-Options: nosniff is set.', 7, 7)
        : finding('warn', 'MIME sniffing is allowed', 'X-Content-Type-Options: nosniff is missing.', 0, 7));
    const referrer = header(page, 'referrer-policy');
    out.push(referrer && !referrer.toLowerCase().includes('unsafe-url')
        ? finding('ok', 'Referrer policy is set', code(referrer, 60), 5, 5)
        : finding('warn', referrer ? 'Referrer policy leaks full addresses' : 'No referrer policy', 'Full page addresses may be sent to other sites.', 0, 5));
    out.push(header(page, 'permissions-policy')
        ? finding('ok', 'Permissions policy is set', 'Camera, microphone and similar features are restricted.', 5, 5)
        : finding('warn', 'No permissions policy', 'Browser features such as camera and location are not restricted.', 0, 5));
    // A bare "nginx" says little; a version number tells an attacker which bugs to try.
    const leaks = ['server', 'x-powered-by', 'x-aspnet-version']
        .map((name) => [name, header(page, name)]).filter(([name, value]) => value && (name !== 'server' || /\d/.test(value))).map(([name, value]) => `${name}: ${value}`);
    out.push(leaks.length
        ? finding('warn', 'Software versions are shown', `The server announces ${leaks.map((leak) => code(leak, 50)).join(', ')}.`, 2, 5)
        : finding('ok', 'No software versions shown', 'The server does not announce what it runs.', 5, 5));
    return out;
}

export function checkCookies(page) {
    const raw = page?.headers?.['set-cookie'];
    const cookies = (Array.isArray(raw) ? raw : raw ? [raw] : []).slice(0, 12);
    if (!cookies.length)
        return [finding('ok', 'No cookies on the first page', 'Nothing was set before any interaction.', 5, 5)];
    const out = [];
    let good = 0;
    for (const cookie of cookies) {
        const name = cookie.split('=', 1)[0].trim();
        const missing = [['Secure', 'secure'], ['HttpOnly', 'httponly'], ['SameSite', 'samesite']]
            .filter(([, key]) => !new RegExp(`;\\s*${key}\\b`, 'i').test(cookie)).map(([label]) => label);
        if (missing.length)
            out.push(finding('warn', `Cookie ${code(name, 40)}`, `Missing ${missing.join(', ')}.`));
        else {
            good += 1;
            out.push(finding('ok', `Cookie ${code(name, 40)}`, 'Secure, HttpOnly and SameSite are all set.'));
        }
    }
    out.unshift(finding(good === cookies.length ? 'ok' : 'warn', `${good} of ${plural(cookies.length, 'cookie')} fully protected`,
        'Flags that keep cookies off unencrypted connections and away from scripts.', Math.round(5 * good / cookies.length), 5));
    return out;
}

export function checkDns(records) {
    const out = [];
    const spf = (records.txt ?? []).filter((txt) => txt.toLowerCase().startsWith('v=spf1'));
    if (spf.length === 1) {
        const strict = /[-~]all$/i.test(spf[0].trim());
        out.push(finding(strict ? 'ok' : 'warn', `SPF record${strict ? '' : ' is permissive'}`, code(spf[0], 110)));
    }
    else if (spf.length > 1)
        out.push(finding('warn', 'More than one SPF record', 'Only one is allowed; mail servers may ignore them all.'));
    else
        out.push(finding('warn', 'No SPF record', 'Anyone can send mail that claims to come from this domain more easily.'));
    const dmarc = (records.dmarc ?? []).filter((txt) => txt.toLowerCase().startsWith('v=dmarc1'));
    if (dmarc.length) {
        const level = (/\bp\s*=\s*(\w+)/i.exec(dmarc[0])?.[1] ?? 'none').toLowerCase();
        out.push(finding(['quarantine', 'reject'].includes(level) ? 'ok' : 'warn', `DMARC policy: ${level}`,
            `Forged mail is ${{ reject: 'rejected.', quarantine: 'sent to spam.' }[level] ?? 'only monitored, not blocked.'}`));
    }
    else
        out.push(finding('warn', 'No DMARC record', 'Receivers are not told what to do with forged mail from this domain.'));
    out.push(records.dnssec
        ? finding('ok', 'DNSSEC is on', 'DNS answers for this domain are signed.')
        : finding('info', 'DNSSEC is off', 'DNS answers are not signed. Common, but signing prevents forged answers.'));
    const caa = records.caa ?? [];
    out.push(caa.length
        ? finding('ok', 'CAA record', `Only these authorities may issue certificates: ${caa.slice(0, 4).map((item) => code(item, 40)).join(', ')}`)
        : finding('info', 'No CAA record', 'Any certificate authority may issue for this domain.'));
    if (records.mx?.length)
        out.push(finding('info', 'Mail servers', records.mx.slice(0, 4).map((item) => code(item, 50)).join(', ')));
    if (records.ns?.length)
        out.push(finding('info', 'Name servers', records.ns.slice(0, 4).map((item) => code(item, 50)).join(', ')));
    return out;
}

export function checkFiles(securityTxt, robots) {
    const out = [];
    const sec = text(securityTxt);
    if (/^contact:\s*\S/im.test(sec) && !sec.toLowerCase().includes('<html')) {
        const contact = /^contact:\s*(.+)$/im.exec(sec);
        const expires = day(/^expires:\s*(.+)$/im.exec(sec)?.[1]?.trim());
        out.push(finding('ok', 'security.txt is published', `${contact ? `Contact ${code(contact[1], 70)}` : ''}${expires ? `  ·  valid until ${stamp(expires, 'D')}` : ''}`, 5, 5));
    }
    else
        out.push(finding('info', 'No security.txt', 'There is no published contact for reporting security problems.', 0, 5));
    const body = text(robots);
    if (body && !body.slice(0, 400).toLowerCase().includes('<html')) {
        const rules = (body.match(/^disallow:\s*\S/gim) ?? []).length;
        const maps = (body.match(/^sitemap:\s*\S/gim) ?? []).length;
        out.push(finding('info', 'robots.txt is published', `${plural(rules, 'disallow rule')}, ${plural(maps, 'sitemap')}.`));
    }
    else
        out.push(finding('info', 'No robots.txt', 'The site gives crawlers no instructions.'));
    return out;
}

const vcardName = (entity) => {
    try {
        for (const item of entity.vcardArray[1])
            if (item[0] === 'fn' && item[3])
                return String(item[3]);
    }
    catch { /* not a vCard */ }
    return null;
};
/** [findings, facts] where facts are [icon, label, value] rows for the overview. */
export function domainFindings(rdap, network, ip, now = new Date()) {
    const out = [];
    const facts = [];
    if (rdap) {
        const events = Object.fromEntries((rdap.events ?? []).filter((e) => e && typeof e === 'object').map((e) => [e.eventAction, day(e.eventDate)]));
        const registrar = (rdap.entities ?? []).filter((e) => e && typeof e === 'object' && (e.roles ?? []).includes('registrar')).map(vcardName).find(Boolean) ?? null;
        const name = String(rdap.ldhName ?? '').toLowerCase();
        if (registrar) {
            out.push(finding('info', 'Registrar', code(registrar, 70)));
            facts.push(['server', 'Registrar', plain(clip(registrar, 50))]);
        }
        if (events.registration) {
            const years = Math.floor((now.getTime() - events.registration.getTime()) / (365 * 86_400_000));
            out.push(finding('info', 'Registered', `${stamp(events.registration, 'D')}  ·  ${plural(years, 'year')} ago${name ? `  ·  ${code(name, 60)}` : ''}`));
            facts.push(['calendar', 'Registered', stamp(events.registration, 'D')]);
        }
        if (events.expiration) {
            const days = Math.floor((events.expiration.getTime() - now.getTime()) / 86_400_000);
            out.push(finding(days < 30 ? 'warn' : 'info', 'Registration ends', `${stamp(events.expiration, 'D')} (${plural(days, 'day')})`));
        }
        const statuses = (rdap.status ?? []).map(String).slice(0, 5);
        if (statuses.length) {
            const locked = statuses.some((status) => status.includes('transfer prohibited'));
            out.push(finding(locked ? 'ok' : 'info', locked ? 'Transfer lock is on' : 'No transfer lock', statuses.map((status) => code(status, 40)).join(', ')));
        }
    }
    else
        out.push(finding('info', 'No registration record', 'None was found over RDAP. Some registries do not publish one.'));
    if (ip)
        out.push(finding('info', 'Address', code(ip, 60)));
    if (network) {
        const owner = (network.entities ?? []).filter((e) => e && typeof e === 'object').map(vcardName).find(Boolean) ?? null;
        const label = [network.name, owner, network.country].filter(Boolean).map(String).join('  ·  ');
        if (label) {
            out.push(finding('info', 'Hosted on', code(label, 100)));
            facts.push(['globe', 'Hosted on', plain(clip(label, 60))]);
        }
    }
    return [out, facts];
}

/* --------------------------------------------------------------- gathering */
const maybe = (promise) => promise.catch(() => null);
const UA = 'bounty-discord-bot/1.0 (+https://rival.cx)';
async function json(url, accept) {
    const r = await fetch(url, { headers: { accept, 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
    if (!r.ok)
        throw new Error(`${r.status}`);
    return r.json();
}
/** Public DNS over HTTPS. Returns { answers, signed }. */
async function lookupDns(name, kind, number) {
    const data = await json(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${kind}`, 'application/dns-json');
    let answers = (data.Answer ?? []).filter((a) => a && a.type === number).map((a) => String(a.data ?? ''));
    if (kind === 'TXT')
        answers = answers.map((a) => (a.match(/"((?:[^"\\]|\\.)*)"/g) ?? []).map((part) => part.slice(1, -1)).join('') || a);
    return { answers: answers.map((a) => a.trim().replace(/\.$/, '')), signed: Boolean(data.AD) };
}
async function rdapDomain(host) {
    const labels = host.split('.');
    // www.shop.example.co.uk: try it as written, then with the leading labels taken off.
    for (let start = 0; start < Math.min(3, Math.max(1, labels.length - 1)); start += 1) {
        const found = await maybe(json(`https://rdap.org/domain/${labels.slice(start).join('.')}`, 'application/rdap+json'));
        if (found)
            return found;
    }
    return null;
}
/** The certificate a host presents on 443, read without trusting it. Never throws. */
export function certificate(host, address) {
    return new Promise((resolve) => {
        const fail = (error) => resolve({ ok: false, error, names: [] });
        let socket;
        try {
            socket = tls.connect({ host: address, port: 443, servername: host, rejectUnauthorized: false, timeout: 8000 }, () => {
                const cert = socket.getPeerCertificate();
                const out = {
                    ok: socket.authorized,
                    error: socket.authorized ? null : String(socket.authorizationError ?? 'not trusted').replace(/_/g, ' ').toLowerCase(),
                    subject: cert?.subject?.CN ?? null,
                    issuer: cert?.issuer?.O ?? cert?.issuer?.CN ?? null,
                    notAfter: cert?.valid_to ?? null,
                    names: String(cert?.subjectaltname ?? '').split(',').map((n) => n.trim().replace(/^DNS:/, '')).filter(Boolean),
                    protocol: socket.getProtocol?.() ?? null,
                    cipher: socket.getCipher?.()?.name ?? null,
                };
                socket.end();
                resolve(out);
            });
        }
        catch (err) {
            return fail(err?.message ?? 'could not connect');
        }
        socket.on('timeout', () => { socket.destroy(); fail('the server took too long to answer on port 443'); });
        socket.on('error', (err) => fail(err?.code === 'ECONNREFUSED' ? 'nothing answers on port 443' : (err?.message ?? 'could not connect')));
    });
}

/** Fetches everything and builds the report. Throws GrabError (safe to show) when there is nothing to check. */
export async function scan(target) {
    const url = toUrl(target);
    const host = url.hostname.toLowerCase();
    const found = await dns.lookup(host, { all: true }).catch(() => []);
    if (!found.length)
        throw new GrabError('That domain does not exist (no DNS record).');
    if (found.some((a) => privateAddress(a.address)))
        throw new GrabError('That site points to a private address, so it cannot be checked.');
    // IPv4 first: not every host can reach IPv6.
    const address = [...found].sort((a, b) => a.family - b.family)[0].address;
    const base = host.startsWith('www.') ? host.slice(4) : host;
    const page = (path, max, proto = 'https') => maybe(fetchSafe(`${proto}://${host}${path}`, { max, truncate: true, timeout: 10_000 }));
    const [httpsPage, httpPage, cert, txt, dmarc, caa, mx, ns, rdap, network, securityTxt, robots] = await Promise.all([
        page('/', 512 * 1024), page('/', 64 * 1024, 'http'), certificate(host, address),
        maybe(lookupDns(base, 'TXT', 16)), maybe(lookupDns(`_dmarc.${base}`, 'TXT', 16)), maybe(lookupDns(base, 'CAA', 257)),
        maybe(lookupDns(base, 'MX', 15)), maybe(lookupDns(base, 'NS', 2)),
        rdapDomain(base), maybe(json(`https://rdap.org/ip/${address}`, 'application/rdap+json')),
        page('/.well-known/security.txt', 16 * 1024), page('/robots.txt', 64 * 1024),
    ]);
    if (!httpsPage && !httpPage && !cert.ok)
        throw new GrabError('That site could not be reached, so there is nothing to check.');
    const now = new Date();
    const main = httpsPage ?? httpPage;
    const ip = main?.address ?? address;
    const [domain, facts] = domainFindings(rdap && typeof rdap === 'object' ? rdap : null, network && typeof network === 'object' ? network : null, ip, now);
    const transport = checkTransport(httpsPage, httpPage, cert, now);
    return {
        host, url: main?.url ?? url.href, ip, scannedAt: now,
        sections: {
            https: transport, headers: checkHeaders(main), cookies: checkCookies(main),
            // If the DNS service itself did not answer, say that, rather than report every record as missing.
            dns: !txt && !dmarc && !caa && !mx && !ns
                ? [finding('info', 'DNS records could not be read', 'The public DNS service did not answer, so SPF, DMARC, DNSSEC and CAA were not checked this time.')]
                : checkDns({
                    txt: txt?.answers ?? [], dmarc: dmarc?.answers ?? [], caa: caa?.answers ?? [],
                    mx: (mx?.answers ?? []).map((item) => item.split(' ').slice(1).join(' ') || item), ns: ns?.answers ?? [], dnssec: Boolean(ns?.signed),
                }),
            domain, files: checkFiles(securityTxt, robots),
        },
        facts: [['lock', 'HTTPS', transport.find((f) => f.title.startsWith('Certificate') || f.title.startsWith('No working'))?.title ?? 'Unknown'], ...facts],
        raw: Object.entries(main?.headers ?? {}).flatMap(([name, value]) => (Array.isArray(value) ? value : [value]).map((v) => [name, String(v)])).slice(0, 40),
    };
}

/* -------------------------------------------------------------------- card */
function show(findings, limit = 3300) {
    const out = [];
    let used = 0;
    for (const f of findings) {
        const block = `${emoji(ICON[f.status])}  **${f.title}**${f.detail ? `\n-# ${f.detail}` : ''}`;
        if (used + block.length > limit) {
            out.push(`-# and ${findings.length - out.length} more`);
            break;
        }
        out.push(block);
        used += block.length + 1;
    }
    return out.join('\n');
}

export function reportPanel(client, token, report, section = 'overview', { update = false } = {}) {
    const [key, title, about, icon] = SECTIONS.find((s) => s[0] === section) ?? SECTIONS[0];
    const score = scoreOf(report);
    const s = sheet(client)
        .header('shield2', 'Website security', `${plain(report.host)}  ·  checked ${stamp(report.scannedAt, 'R')}`)
        .rule();
    if (key === 'overview') {
        s.text(`# Grade ${gradeOf(score)}\n**${score}** out of 100  ·  ${count(report, 'ok')} passed  ·  ${plural(count(report, 'warn'), 'warning')}  ·  ${plural(count(report, 'bad'), 'problem')}\n${bar(score, 100, 12)}`)
            .rule().lines(report.facts.slice(0, 5)).rule();
        const all = allOf(report);
        const fixes = [...all.filter((f) => f.status === 'bad'), ...all.filter((f) => f.status === 'warn')];
        s.text(fixes.length ? `${emoji('bolt')}  **Fix first**\n${show(fixes.slice(0, 4), 1500)}` : `${emoji('check2')}  **Nothing to fix**\n-# Every check passed.`);
    }
    else if (key === 'raw') {
        const lines = report.raw.slice(0, 28).map(([name, value]) => `${name}: ${clip(value.replace(/\s+/g, ' '), 90)}`.replace(/`/g, "'"));
        s.text(`${emoji(icon)}  **${title}**\n\`\`\`\n${clip(lines.join('\n'), 3000) || 'No headers were returned.'}\n\`\`\``);
    }
    else {
        s.text(`${emoji(icon)}  **${title}**\n-# ${about}`).rule({ line: false }).text(show(report.sections[key] ?? []) || '-# Nothing to show.');
    }
    return s.rule({ large: true })
        .row(menu({
            id: cid.build(NS, 'section', token), placeholder: 'See another part of the report',
            options: SECTIONS.map(([value, label, text_, symbol]) => ({ label, value, about: text_, icon: symbol, chosen: value === key })),
        }))
        .row(btn({ url: report.url.startsWith('http') ? report.url : `https://${report.host}`, label: 'Open site', icon: 'link2' }), btn({ id: cid.build(NS, 'again', token), label: 'Check again', icon: 'reset' }))
        .footer('A passive check: it reads only what the site shows any visitor. It is not a penetration test.')
        .payload({ update });
}

/* ------------------------------------------------------------ command, menu */
/** token → { report, owner }. The menu rebuilds any view from this without fetching again. */
const reports = new Map();
function keep(report, owner) {
    const token = randomBytes(6).toString('hex');
    if (reports.size >= MAX_REPORTS)
        reports.delete(reports.keys().next().value);
    reports.set(token, { report, owner });
    setTimeout(() => reports.delete(token), REPORT_TTL_MS).unref?.();
    return token;
}
async function run(target) {
    try {
        return await scan(target);
    }
    catch (err) {
        if (err instanceof GrabError)
            throw new UsageError(err.message);
        throw new UpstreamError('That site could not be checked right now. Try again in a moment.');
    }
}

export const websecurity = defineCommand({
    name: 'websecurity',
    aliases: ['pentest', 'webscan', 'headers', 'sitecheck'],
    module: 'Utility',
    dmSafe: true,
    description: 'Grade a website\'s security from the outside: HTTPS, headers, cookies, DNS and domain',
    usage: 'websecurity <site>',
    optionHints: { site: 'The website to check, like rival.cx' },
    examples: ['websecurity github.com'],
    cooldown: { uses: 2, windowMs: COOLDOWN_MS },
    execute: async (ctx) => {
        const raw = ctx.args[0];
        if (!raw)
            throw new UsageError('Give a website address.', `Like \`${ctx.guildConfig.prefix}websecurity github.com\`.`);
        const report = await run(raw);
        return ctx.send(reportPanel(ctx.client, keep(report, ctx.author.id), report));
    },
});

export function registerWebSecurity(client) {
    client.registerComponent({
        namespace: NS,
        anywhere: true,
        async execute(interaction, [action, token]) {
            const entry = reports.get(token);
            if (!entry) {
                await interaction.reply({ content: `${emoji('warn2')} That report has expired. Run \`/websecurity\` again.`, flags: MessageFlags.Ephemeral });
                return;
            }
            if (action === 'section' && interaction.isStringSelectMenu()) {
                // Anyone reading the report may look through it; it is the same public information for everyone.
                await interaction.update(reportPanel(client, token, entry.report, interaction.values[0], { update: true }));
                return;
            }
            if (action === 'again' && interaction.isButton()) {
                if (interaction.user.id !== entry.owner) {
                    await interaction.reply({ content: `${emoji('lock')} Only the person who ran this can check again. Run \`/websecurity\` yourself.`, flags: MessageFlags.Ephemeral });
                    return;
                }
                const bucket = await consume(`bounty:websec:${entry.owner}`, 1, COOLDOWN_MS);
                if (bucket.limited) {
                    await interaction.reply({ content: `${emoji('clock')} Give it ${Math.ceil(bucket.retryAfterMs / 1000)} more seconds before checking again.`, flags: MessageFlags.Ephemeral });
                    return;
                }
                await interaction.deferUpdate();
                entry.report = await run(entry.report.host);
                await interaction.editReply(reportPanel(client, token, entry.report, 'overview', { update: true }));
            }
        },
    });
}
