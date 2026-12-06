/**
 * Tells the website (rival.cx) where this bot's API is, so the dashboard connects by itself.
 *
 * The website runs on Cloudflare Workers, which can't call a bare IP address, so a host that only gives
 * an IP and a port (Wispbyte: 78.154.103.35:11982) has to be reached by a name. sslip.io and nip.io are
 * public names that point at whatever IP is written in them (78-154-103-35.sslip.io → 78.154.103.35),
 * so nothing has to be registered. On start and every ten minutes, bounty works out its public address,
 * sends the website a few ways to reach it, signed with DASHBOARD_SHARED_SECRET, and the website keeps the
 * first one it can actually reach (its src/routes/api/public/bot-link.ts). Moving host, or the host
 * changing the IP, needs nothing typed anywhere.
 *
 * Settings (.env): PUBLIC_URL (the website), DASHBOARD_SHARED_SECRET (the same as BOT_API_SECRET on the
 * website). BOT_PUBLIC_URL, when set, is tried first (a domain of your own pointing at the bot).
 * What happened is said once in the console, in words.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { logger } from '../../core/logger.js';
import { offer, report } from './sitestore.js';

// Every ten minutes (it was thirty until 2026-11-23): the website keeps the address it last reached, so
// after the address changes the dashboard is back within minutes instead of half an hour.
const EVERY_MS = 10 * 60_000;
const RETRY_MS = 2 * 60_000;
/**
 * When the website last made a signed request here (server.js calls siteReached). A website that is reaching
 * bounty by itself (BOT_API_URL on the website) does not need this link, so a failed link is then only said
 * once, as a note, instead of a warning every two minutes that reads as if the dashboard were down.
 */
let siteSeenAt = 0;
export const siteReached = () => { siteSeenAt = Date.now(); };
const siteRecently = () => Date.now() - siteSeenAt < 60 * 60_000;
let lastOfferWhy = null;
const isPublicV4 = (ip) => {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip ?? '').trim());
    if (!m)
        return false;
    const [a, b] = [Number(m[1]), Number(m[2])];
    return !(a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127));
};
/** This machine's public IPv4: the host's own setting when it is one, otherwise asked of the internet. */
export async function publicIp() {
    for (const name of ['SERVER_IP', 'PUBLIC_IP', 'HOST_IP']) {
        if (isPublicV4(process.env[name]))
            return process.env[name].trim();
    }
    for (const url of ['https://api.ipify.org', 'https://ipv4.icanhazip.com', 'https://ifconfig.me/ip']) {
        const text = await fetch(url, { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
        if (isPublicV4(text.trim()))
            return text.trim();
    }
    return null;
}
/** The addresses to offer the website, best first. */
export function candidatesFor(ip, port) {
    const out = [];
    if (process.env.BOT_PUBLIC_URL)
        out.push(process.env.BOT_PUBLIC_URL.trim().replace(/\/+$/, ''));
    if (ip && port) {
        out.push(`http://${ip.replace(/\./g, '-')}.sslip.io:${port}`);
        out.push(`http://${ip}.nip.io:${port}`);
    }
    return [...new Set(out)].slice(0, 4);
}
export const linkSignature = (secret, { ts, nonce, candidates }) => createHmac('sha256', secret).update(`link\n${ts}\n${nonce}\n${candidates.join(' ')}`).digest('hex');

/** One attempt. Returns { ok, message }; never throws. */
export async function linkOnce(port) {
    const site = String(process.env.PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
    const secret = process.env.DASHBOARD_SHARED_SECRET;
    if (!/^https:\/\//.test(site))
        return { ok: false, final: true, message: 'PUBLIC_URL is not set to the website (https://rival.cx), so the dashboard can\'t be told where rival is' };
    if (!secret)
        return { ok: false, final: true, message: 'DASHBOARD_SHARED_SECRET is not set in .env. Set it, and set BOT_API_SECRET on the website to the same value' };
    const ip = await publicIp();
    const candidates = candidatesFor(ip, port);
    const facts = {
        port,
        hostPort: Number(process.env.SERVER_PORT || 0) || null,
        envPort: Number(process.env.DASHBOARD_PORT || process.env.PORT || 0) || null,
        ip: ip ?? null,
        node: process.versions.node,
        upSeconds: Math.round(process.uptime()),
    };
    // Written where the website can always read it, even when rival.cx's Cloudflare challenge stops
    // the POST below (sitestore.js). The website tries these itself when it can't reach bounty.
    const offered = await offer({ candidates, about: facts, ts: Date.now() });
    // Said once per reason, not on every try.
    if (!offered.ok && offered.why !== lastOfferWhy && !siteRecently())
        logger.warn(`could not leave rival's address for the website (${offered.why})`);
    lastOfferWhy = offered.ok ? null : offered.why;
    if (!candidates.length)
        return { ok: false, message: 'could not work out this server\'s public IP. Set BOT_PUBLIC_URL in .env to the address the website should use' };
    const ts = Date.now();
    const nonce = randomBytes(18).toString('base64url');
    // What the website writes down beside a failed link, so the fault can be read there. Not signed.
    const about = facts;
    const body = JSON.stringify({ candidates, ts, nonce, about });
    let res;
    try {
        res = await fetch(`${site}/api/public/bot-link`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-bounty-link': linkSignature(secret, { ts, nonce, candidates }) },
            body,
            signal: AbortSignal.timeout(30_000),
        });
    }
    catch (err) {
        if (offered.ok)
            return { ok: true, url: candidates[0], saved: true, message: 'the website did not answer the direct link; it will find rival from the address left for it' };
        return { ok: false, message: `could not reach the website (${err?.cause?.code ?? err?.message ?? 'no answer'})` };
    }
    const answer = await res.json().catch(() => null);
    if (!answer && res.headers.get('cf-mitigated') === 'challenge') {
        // Cloudflare's bot check in front of rival.cx stopped this request. The offer written above
        // is how the website finds bounty instead, so this is not a failure of the link.
        report('link-post-challenged', { status: res.status, offered: offered.ok, candidates });
        return offered.ok ? { ok: true, url: candidates[0], saved: true, message: 'rival.cx\'s Cloudflare check stopped the direct link; the website will find rival from the address left for it' } : { ok: false, message: `rival.cx's Cloudflare check stopped the link, and the address could not be left for the website either (${offered.why})` };
    }
    if (res.status === 404 || !answer)
        return { ok: false, final: true, message: `the website has no link route yet (it answered ${res.status}): publish the latest website` };
    if (answer.ok)
        return { ok: true, url: answer.url, saved: answer.saved, message: answer.message };
    if (answer.reason === 'unreachable')
        return { ok: false, message: `${answer.message} Tried: ${(answer.tried ?? []).map((t) => `${t.url} (${t.error})`).join(', ')}` };
    return { ok: false, final: ['secret-missing', 'bad-signature'].includes(answer.reason), message: answer.message ?? answer.reason ?? `the website answered ${res.status}` };
}

/** Links now (shortly after the API starts listening) and every ten minutes; retries sooner after a miss. */
export function startSiteLink(port) {
    let lastOk = null;
    let misses = 0;
    const run = async () => {
        const r = await linkOnce(port).catch((err) => ({ ok: false, message: err?.message ?? 'failed' }));
        if (r.ok) {
            if (lastOk !== r.url)
                logger.info({ url: r.url, saved: r.saved }, `website linked: the dashboard reaches rival at ${r.url}`);
            if (!r.saved)
                logger.warn(r.message);
            lastOk = r.url;
            misses = 0;
        }
        else if (siteRecently()) {
            // The website is reaching bounty anyway: nothing is wrong that anyone has to fix.
            if (misses >= 0)
                logger.info(`the website is reaching rival by itself (its BOT_API_URL), so the automatic link is not needed now (${r.message})`);
            misses = -1;
        }
        else {
            misses = Math.max(misses, 0) + 1;
            // Said in full the first time and every tenth after, so the console isn't flooded.
            if (misses === 1 || misses % 10 === 0)
                logger.warn(`dashboard not linked: ${r.message}`);
        }
        // A link the website reached but could not keep is sent again soon, like a miss.
        const next = (r.ok && r.saved !== false) || r.final || misses > 15 || misses < 0 ? EVERY_MS : RETRY_MS;
        setTimeout(() => void run(), next).unref?.();
    };
    setTimeout(() => void run(), 15_000).unref?.();
}
