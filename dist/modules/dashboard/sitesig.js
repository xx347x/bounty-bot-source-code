/**
 * Checks that a request really came from the website (rival.cx), for one signed-in person, and
 * was not changed or sent twice on the way.
 *
 * The website logs people in itself and calls this API from its server. It signs every request with
 * DASHBOARD_SHARED_SECRET (BOT_API_SECRET on the website) and sends:
 *   x-bounty-user   the person's Discord ID
 *   x-bounty-ts     when it was sent (ms)
 *   x-bounty-nonce  a one-time code
 *   x-bounty-sig2   hex HMAC-SHA256(secret, the lines below joined with "\n")
 *                     v2 · user · ts · nonce · METHOD · path with query · hex SHA-256 of the body
 *   x-bounty-sig    the older signature, over "<user>.<ts>" only
 *
 * sig2 ties the signature to one exact request, and the one-time code means it works once. The older
 * signature said only "this person, around now", so a copy of it could be used for five minutes on
 * any request. It is still accepted until the first sig2 request arrives (a website from before
 * sig2), and never again after that.
 *
 * The website's half is src/lib/bot-sign.server.ts in the site's repository. Change both together.
 * No imports from the rest of the bot, so the tests can load this file on its own.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const WINDOW = 5 * 60_000;
const USER = /^\d{17,20}$/;
const HEX = /^[0-9a-f]{64}$/;
const NONCE = /^[A-Za-z0-9_-]{16,64}$/;

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const one = (v) => String(Array.isArray(v) ? v[0] : v ?? '');

/** The exact text sig2 signs. */
export const canonical = ({ user, ts, nonce, method, target, bodyHash }) => ['v2', user, ts, nonce, String(method).toUpperCase(), target, bodyHash].join('\n');

/** The person's display name as the website sent it: percent-encoded when it was not plain ASCII. */
export function decodeName(raw) {
    const text = one(raw).slice(0, 400);
    try { return decodeURIComponent(text).slice(0, 64); } catch { return text.slice(0, 64); }
}

/**
 * One checker per process. `state.v2Seen` flips to true on the first good sig2 request (the caller
 * keeps it across restarts); from then on the older signature is refused.
 */
export function createSiteVerifier({ secret, state = { v2Seen: false }, onFirstV2 = () => {}, now = () => Date.now() } = {}) {
    const used = new Map(); // one-time code → when it stops mattering
    const prune = (t) => { if (used.size > 2000) for (const [n, until] of used) if (until < t) used.delete(n); };

    /**
     * @param {{ headers: object, method: string, target: string, body?: Buffer | string }} req
     *   `target` is the request line's path and query exactly as received (req.url).
     * @returns {{ user: string, name: string, version: 1 | 2 } | null}
     */
    return function verify(req) {
        const key = typeof secret === 'function' ? secret() : secret;
        if (!key) return null;
        const h = req.headers ?? {};
        const user = one(h['x-bounty-user']);
        const tsText = one(h['x-bounty-ts']);
        const ts = Number(tsText);
        if (!USER.test(user) || !/^\d{10,16}$/.test(tsText)) return null;
        const t = now();
        if (Math.abs(t - ts) > WINDOW) return null;
        const name = decodeName(h['x-bounty-name']);

        const sig2 = one(h['x-bounty-sig2']);
        if (sig2) {
            const nonce = one(h['x-bounty-nonce']);
            if (!HEX.test(sig2) || !NONCE.test(nonce)) return null;
            const body = req.body == null ? Buffer.alloc(0) : Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body), 'utf8');
            const bodyHash = createHash('sha256').update(body).digest('hex');
            const expected = createHmac('sha256', key).update(canonical({ user, ts: tsText, nonce, method: req.method ?? 'GET', target: req.target, bodyHash })).digest('hex');
            if (!same(expected, sig2)) return null;
            // A good signature that has been used before is a copy of someone's request.
            prune(t);
            if (used.has(nonce)) return null;
            used.set(nonce, ts + WINDOW);
            if (!state.v2Seen) { state.v2Seen = true; try { onFirstV2(); } catch { /* remembering it is best effort */ } }
            return { user, name, version: 2 };
        }

        if (state.v2Seen) return null;
        const sig = one(h['x-bounty-sig']);
        if (!HEX.test(sig)) return null;
        const expected = createHmac('sha256', key).update(`${user}.${tsText}`).digest('hex');
        return same(expected, sig) ? { user, name, version: 1 } : null;
    };
}
