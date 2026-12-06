/**
 * The website's store (2026-11-23): a few database functions on the website's own database that bounty
 * can call directly, without going through rival.cx.
 *
 * Why: bounty used to tell the website where it is by POSTing to https://rival.cx/api/public/bot-link,
 * but rival.cx sits behind Cloudflare's bot challenge, which answers a script from a server with a
 * "Just a moment…" page, so the website never heard. Now bounty also writes the same offer here, and the
 * website reads it whenever it can't reach bounty (its src/lib/bot-base.server.ts tryOffer). Plain notes of
 * what bounty's API did at start (the port it listens on, an error opening it) go here too, so a dashboard
 * that says "offline" can be worked out without anyone reading this console.
 *
 * Every function checks a proof only bounty and the website's server can make: hex sha256 of
 * "site-store:" + DASHBOARD_SHARED_SECRET (the website's BOT_API_SECRET). The address and key below are the
 * website database's public ones (the same two every visitor's browser gets), so nothing secret is here.
 * Nothing secret is ever sent either: ports, addresses, versions and error words only.
 */
import { createHash } from 'node:crypto';
import { logger } from '../../core/logger.js';

const STORE = { url: 'https://hyskuzxtrxradvnwrjzv.supabase.co', key: 'sb_publishable_QywJgsHYsGqcHdSaljWHhQ_IpDzXNMe' };
/**
 * Where to try, in order: the website database named in this bot's .env (NEXT_PUBLIC_SUPABASE_URL with
 * NEXT_PUBLIC_SUPABASE_ANON_KEY, or SUPABASE_URL with SUPABASE_PUBLISHABLE_KEY), then the address above.
 * The one above was the website's database while it was built on Lovable; on 2026-11-26 its name no longer
 * existed (ENOTFOUND from the live bot every two minutes), so a database the bot is told about comes first.
 */
function stores() {
    const pick = (url, key) => (/^https:\/\//.test(String(url ?? '').trim()) && key ? { url: url.trim().replace(/\/+$/, ''), key: key.trim() } : null);
    const list = [
        pick(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
        pick(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY),
        STORE,
    ].filter(Boolean);
    return list.filter((st, i) => list.findIndex((o) => o.url === st.url) === i);
}
/** url -> time to try it again: the name does not exist, or the database has no such function. */
const resting = new Map();
/** The store that answered last, tried first. */
let good = null;
/** Why the last try failed, said again while every store is resting. */
let lastWhy = 'no website database answered';

function proof() {
    const secret = process.env.DASHBOARD_SHARED_SECRET;
    return secret ? createHash('sha256').update(`site-store:${secret}`).digest('hex') : null;
}

/** One call. Resolves { ok, data } or { ok: false, why }; never throws. */
export async function storeCall(name, args) {
    const p = proof();
    if (!p)
        return { ok: false, why: 'DASHBOARD_SHARED_SECRET is not set' };
    const all = stores();
    const order = [...all.filter((st) => st.url === good), ...all.filter((st) => st.url !== good)];
    const live = order.filter((st) => (resting.get(st.url) ?? 0) <= Date.now());
    // Every one of them failed in the last hour: say so again without asking.
    if (!live.length)
        return { ok: false, why: lastWhy };
    let why = 'no website database answered';
    for (const st of live) {
        try {
            const headers = { apikey: st.key, 'content-type': 'application/json' };
            // Older (JWT) keys go in Authorization too; the newer sb_publishable_ ones must not.
            if (!st.key.startsWith('sb_'))
                headers.authorization = `Bearer ${st.key}`;
            const res = await fetch(`${st.url}/rest/v1/rpc/${name}`, {
                method: 'POST', headers,
                body: JSON.stringify({ p_proof: p, ...args }),
                signal: AbortSignal.timeout(8000),
            });
            if (res.ok) {
                good = st.url;
                return { ok: true, data: await res.json().catch(() => null) };
            }
            const text = (await res.text().catch(() => '')).slice(0, 200);
            why = `${res.status} ${text}`;
            // No such function on that database: it is not the website's store. Asked again in an hour.
            if (res.status === 404)
                resting.set(st.url, Date.now() + 60 * 60_000);
        }
        catch (err) {
            why = err?.cause?.code ?? err?.message ?? 'no answer';
            // The name does not exist: asked again in an hour, not every two minutes.
            if (why === 'ENOTFOUND')
                resting.set(st.url, Date.now() + 60 * 60_000);
        }
    }
    lastWhy = why;
    return { ok: false, why };
}

let warned = false;
/** A short note for whoever is fixing the dashboard link. Fire and forget. */
export function report(kind, detail) {
    void storeCall('site_diag_add', { p_kind: `bot-${kind}`.slice(0, 40), p_detail: { ...detail, at: new Date().toISOString() } }).then((r) => {
        if (!r.ok && !warned) {
            warned = true;
            logger.warn(`could not leave a note for the website (${r.why}). The dashboard link still works the old way.`);
        }
    });
}

/** Where bounty can be reached, for the website to try: { candidates: [...], about: {...} }. */
export function offer(o) {
    return storeCall('bot_offer_set', { p_offer: o });
}
