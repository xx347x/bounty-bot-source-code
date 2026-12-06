/**
 * Stripe, without the Stripe package: Checkout for buying, the billing portal
 * for cancelling, and a webhook that turns payments into premium.
 *
 * Settings (bounty/.env, set by the owner, never typed anywhere else):
 *   STRIPE_SECRET_KEY       sk_live_… (or sk_test_… while testing)
 *   STRIPE_WEBHOOK_SECRET   whsec_… from the webhook endpoint in Stripe
 *   STRIPE_PRICE_MONTHLY    optional: a Price ID to use instead of £6.99 a month
 *   STRIPE_PRICE_YEARLY     optional: a Price ID to use instead of £59.99 a year
 *
 * Webhook endpoint in Stripe: https://<your site>/api/stripe/webhook with the
 * events checkout.session.completed, customer.subscription.updated and
 * customer.subscription.deleted (and charge.refunded to end refunded lifetimes).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { redis } from '../../core/cache.js';
import { logger } from '../../core/logger.js';
import { activateGuild, CURRENCY, invalidateUser, PLANS } from '../../core/premium.js';
import { addGifts, GIFT_LINK_IDS, refundGifts } from '../../core/gifts.js';

const API = 'https://api.stripe.com/v1';
/**
 * The keys as Stripe needs them: spaces, line breaks and quotes pasted around them are removed
 * ("sk_live_…" pasted with smart quotes, or a trailing space, used to make every call fail).
 */
const cleanKey = (v) => String(v ?? '').trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
export const stripeKey = () => cleanKey(process.env.STRIPE_SECRET_KEY);
export const webhookSecret = () => cleanKey(process.env.STRIPE_WEBHOOK_SECRET);
export const stripeReady = () => Boolean(stripeKey());
export const webhookReady = () => Boolean(webhookSecret());
/** Test-mode keys only take Stripe's test cards. */
export const stripeTestMode = () => stripeKey().includes('_test_');

export class StripeError extends Error {
    /** stripeMessage: Stripe's own reason, shown to bounty admins and in the console. */
    constructor(status, message, stripeMessage = null) { super(message); this.status = status; this.stripeMessage = stripeMessage; }
}

/** Stripe wants nested objects as form fields: line_items[0][price]=… */
export function formEncode(obj, prefix = '', out = new URLSearchParams()) {
    for (const [k, v] of Object.entries(obj)) {
        if (v === undefined || v === null)
            continue;
        const name = prefix ? `${prefix}[${k}]` : k;
        if (typeof v === 'object')
            formEncode(v, name, out);
        else
            out.append(name, String(v));
    }
    return out;
}

async function call(path, params, { version = null } = {}) {
    if (!stripeReady())
        throw new StripeError(503, 'Payments are not set up yet.');
    const res = await fetch(`${API}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${stripeKey()}`, 'content-type': 'application/x-www-form-urlencoded', ...(version ? { 'stripe-version': version } : {}) },
        body: formEncode(params),
    }).catch((err) => {
        throw new StripeError(502, 'Could not reach Stripe.', `network: ${err?.cause?.code ?? err?.message}`);
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
        const why = body?.error?.message ?? `HTTP ${res.status}`;
        logger.warn({ status: res.status, error: why, code: body?.error?.code, param: body?.error?.param, path }, 'stripe request failed');
        const err = new StripeError(502, 'Stripe could not start the payment. Try again in a minute.', why);
        err.param = body?.error?.param ?? null;
        throw err;
    }
    return body;
}


/**
 * Checkout dressed like rival.cx: black page, light grey Pay button, Inter, rounded corners and the
 * bot's avatar. Needs the 2025-09-30.clover API (branding_settings), so that version is pinned on
 * the Checkout call only. Every colour can be changed in .env (CHECKOUT_BG, CHECKOUT_BUTTON).
 */
const CHECKOUT_VERSION = '2025-09-30.clover';
const hex = (v, fallback) => (/^#[0-9a-f]{6}$/i.test(String(v ?? '')) ? v : fallback);
function checkoutBranding(image) {
    const icon = /^https:\/\//.test(process.env.CHECKOUT_ICON_URL ?? image ?? '') ? (process.env.CHECKOUT_ICON_URL ?? image) : null;
    return {
        display_name: (process.env.CHECKOUT_NAME || 'rival').slice(0, 60),
        background_color: hex(process.env.CHECKOUT_BG, '#0B0B0C'),
        button_color: hex(process.env.CHECKOUT_BUTTON, '#E3E5E8'),
        border_style: 'rounded',
        font_family: 'inter',
        ...(icon ? { icon: { type: 'url', url: icon } } : {}),
    };
}
/** Creates the session with branding; if this Stripe account refuses any of it, tries again plain. */
async function createSession(params, image) {
    try {
        return await call('/checkout/sessions', { ...params, branding_settings: checkoutBranding(image) }, { version: CHECKOUT_VERSION });
    }
    catch (err) {
        if (!(err instanceof StripeError) || !/branding|version|ui_mode|icon/i.test(`${err.param ?? ''} ${err.stripeMessage ?? ''}`))
            throw err;
        logger.warn({ why: err.stripeMessage }, 'checkout branding refused; using the plain Stripe page');
        const { ui_mode: mode, ...rest } = params;
        return call('/checkout/sessions', mode ? { ...rest, ui_mode: mode } : rest, { version: CHECKOUT_VERSION }).catch(() => call('/checkout/sessions', rest));
    }
}

/** The Checkout page for a plan. Returns its URL. */
export async function createCheckout({ plan, user, publicUrl, guildId = null, guildName = null, ticketChannelId = null, successUrl = null, cancelUrl = null, image = null, embedded = false, __session: returnSession = false }) {
    // The website's older premium page asked for "lifetime"; that is now the yearly plan.
    if (plan === 'lifetime')
        plan = 'yearly';
    const p = PLANS[plan];
    if (!p || p.legacy)
        throw new StripeError(400, 'Pick monthly or yearly.');
    // Price IDs belong to live mode. With a test key they would make Checkout fail, so the built-in price is used instead.
    const priceId = stripeKey().includes('_live_') ? (plan === 'monthly' ? process.env.STRIPE_PRICE_MONTHLY : process.env.STRIPE_PRICE_YEARLY) : null;
    const [previous] = await db.select({ customer: schema.premiumSubscriptions.stripeCustomerId }).from(schema.premiumSubscriptions)
        .where(eq(schema.premiumSubscriptions.userId, user.id)).limit(1);
    const metadata = { userId: user.id, plan, username: user.username ?? '', ...(guildId ? { guildId } : {}), ...(ticketChannelId ? { ticketChannelId } : {}) };
    const session = await createSession({
        mode: p.interval ? 'subscription' : 'payment',
        line_items: {
            0: priceId ? { price: priceId, quantity: 1 } : {
                quantity: 1,
                price_data: {
                    currency: CURRENCY, unit_amount: p.price,
                    product_data: {
                        name: `rival Premium · ${p.label}`,
                        description: `${guildName ? `For ${String(guildName).slice(0, 60)}. ` : ''}Premium AI models, 150-page website downloads, Pro tools and higher limits. Renews every ${p.interval}; cancel any time.`,
                        // The picture on Stripe's page: PREMIUM_IMAGE_URL, or the bot's avatar.
                        ...(/^https:\/\//.test(process.env.PREMIUM_IMAGE_URL ?? image ?? '') ? { images: [process.env.PREMIUM_IMAGE_URL ?? image] } : {}),
                    },
                    ...(p.interval ? { recurring: { interval: p.interval } } : {}),
                },
            },
        },
        client_reference_id: user.id,
        metadata,
        ...(p.interval ? { subscription_data: { metadata } } : { customer_creation: previous?.customer ? undefined : 'always', payment_intent_data: { metadata } }),
        ...(previous?.customer ? { customer: previous.customer } : {}),
        allow_promotion_codes: 'true',
        locale: 'auto',
        // A line under the Pay button saying what happens next.
        custom_text: { submit: { message: guildName
            ? `rival Premium switches on for ${String(guildName).slice(0, 80)} as soon as the payment goes through. Cancel any time from /premium.`
            : 'rival Premium switches on for your account as soon as the payment goes through. Cancel any time from /premium.' } },
        // Embedded: the payment form sits inside rival.cx's own checkout sheet and comes back to it.
        ...(embedded
            ? { ui_mode: 'embedded', return_url: `${publicUrl}/premium?paid=1&session_id={CHECKOUT_SESSION_ID}` }
            : { success_url: successUrl ?? `${publicUrl}/premium?paid=1&session_id={CHECKOUT_SESSION_ID}`, cancel_url: cancelUrl ?? `${publicUrl}/premium?cancelled=1` }),
        // Unpaid links stop working after 23 hours. Stripe allows 30 minutes to 24 hours; asking for exactly 24
        // was refused whenever the server's clock ran a few seconds fast.
        expires_at: Math.floor(Date.now() / 1000) + 23 * 3600,
    }, image);
    if (embedded) {
        if (!session.client_secret)
            throw new StripeError(502, 'Stripe did not return an embedded checkout.');
        return { clientSecret: session.client_secret, id: session.id };
    }
    // Only ever send people to Stripe's own checkout.
    if (!String(session.url ?? '').startsWith('https://checkout.stripe.com/'))
        throw new StripeError(502, 'Stripe returned an unexpected checkout link.');
    return returnSession ? session : session.url;
}

/** The same as createCheckout, but returns { id, url } so the bot can check the payment later. */
export async function createCheckoutSession(opts) {
    const session = await createCheckout({ ...opts, __session: true });
    return { id: session.id, url: session.url };
}

/** Reads a Checkout Session back from Stripe (used by the "I've paid" button when no webhook is set up). */
export async function getCheckout(id) {
    if (!stripeReady())
        throw new StripeError(503, 'Payments are not set up yet.');
    if (!/^cs_(test|live)_[A-Za-z0-9]{10,100}$/.test(String(id)))
        throw new StripeError(400, 'That is not a checkout session.');
    const res = await fetch(`${API}/checkout/sessions/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${stripeKey()}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
        throw new StripeError(502, 'Stripe could not find that payment.');
    return body;
}

/**
 * Applies a session the bot read back itself, exactly like the webhook would. Safe to call more than once:
 * the purchase row is keyed on the session id.
 */
export async function applyCheckout(session) {
    return handleEvent({ id: `poll_${session.id}`, type: 'checkout.session.completed', data: { object: session } });
}

/** Things to tell when a purchase goes through (the premium shop posts in the buyer's ticket). */
const paidListeners = new Set();
export const onPremiumPaid = (fn) => { paidListeners.add(fn); return () => paidListeners.delete(fn); };

/** Stripe's page for cancelling or changing a card. */
export async function createPortal({ userId, publicUrl }) {
    const [row] = await db.select({ customer: schema.premiumSubscriptions.stripeCustomerId }).from(schema.premiumSubscriptions)
        .where(and(eq(schema.premiumSubscriptions.userId, userId))).limit(1);
    if (!row?.customer)
        throw new StripeError(404, 'You have no Stripe purchases to manage.');
    const portal = await call('/billing_portal/sessions', { customer: row.customer, return_url: `${publicUrl}/premium` });
    if (!String(portal.url ?? '').startsWith('https://billing.stripe.com/'))
        throw new StripeError(502, 'Stripe returned an unexpected billing link.');
    return portal.url;
}

/**
 * Checks the Stripe-Signature header against the raw body.
 * Throws when it does not match or is older than five minutes.
 */
export function verifySignature(raw, header, secret = webhookSecret(), now = Date.now()) {
    if (!secret)
        throw new StripeError(503, 'Webhook secret is not set.');
    const pairs = String(header ?? '').split(',').map((p) => p.trim().split('='));
    const t = Number(pairs.find(([k]) => k === 't')?.[1]);
    const sigs = pairs.filter(([k, v]) => k === 'v1' && v).map(([, v]) => v);
    if (!t || !sigs.length)
        throw new StripeError(400, 'Missing signature.');
    if (Math.abs(now / 1000 - t) > 300)
        throw new StripeError(400, 'Signature is too old.');
    const expected = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
    const ok = sigs.some((s) => s.length === expected.length && timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
    if (!ok)
        throw new StripeError(400, 'Bad signature.');
    return JSON.parse(raw);
}

const periodEnd = (sub) => {
    const s = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
    return s ? new Date(s * 1000) : null;
};
const statusOf = (s) => (['active', 'trialing'].includes(s) ? 'active' : s === 'past_due' ? 'past_due' : 'canceled');

/** Applies one webhook event. Safe to receive twice. */
export async function handleEvent(event) {
    const fresh = await redis.set(`bounty:stripe:evt:${event.id}`, '1', 'EX', 7 * 86_400, 'NX').catch(() => 'OK');
    if (fresh !== 'OK')
        return 'duplicate';
    const o = event.data?.object ?? {};
    const t = schema.premiumSubscriptions;

    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
        if (!['paid', 'no_payment_required'].includes(o.payment_status))
            return 'unpaid';
        const userId = o.client_reference_id ?? o.metadata?.userId;
        // A gift (the gift payment links): it goes into the buyer's gift storage instead of their account.
        const giftPlan = o.metadata?.gift === '1'
            ? (o.metadata?.plan === 'yearly' ? 'yearly' : 'monthly')
            : GIFT_LINK_IDS[typeof o.payment_link === 'string' ? o.payment_link : o.payment_link?.id] ?? null;
        if (giftPlan) {
            if (!/^\d{17,20}$/.test(userId ?? '')) {
                logger.warn({ session: o.id }, 'premium gift paid without a Discord ID: add it by hand with ,premium gifts add');
                return 'no user';
            }
            const paymentIntent = typeof o.payment_intent === 'string' ? o.payment_intent : o.payment_intent?.id ?? null;
            const added = await addGifts(userId, giftPlan, 1, { source: 'purchase', ref: `stripe:${o.id}`, paymentIntent, note: 'bought with Stripe' });
            logger.info({ userId, plan: giftPlan, added: added.length }, 'premium gift purchased');
            if (added.length) {
                for (const fn of paidListeners)
                    Promise.resolve(fn({ userId, plan: giftPlan, gift: true, guild: null, ticketChannelId: null, sessionId: o.id })).catch(() => undefined);
            }
            return 'gift stored';
        }
        const plan = ['monthly', 'yearly', 'lifetime'].includes(o.metadata?.plan) ? o.metadata.plan : 'monthly';
        if (!/^\d{17,20}$/.test(userId ?? ''))
            return 'no user';
        const values = {
            userId, plan, status: 'active', slots: PLANS[plan].slots,
            stripeCustomerId: typeof o.customer === 'string' ? o.customer : o.customer?.id ?? null,
            stripeSubscriptionId: typeof o.subscription === 'string' ? o.subscription : o.subscription?.id ?? null,
            stripeSessionId: o.id,
            // Subscriptions get a provisional end date; the subscription events keep it exact.
            currentPeriodEnd: plan === 'monthly' ? new Date(Date.now() + 32 * 86_400_000) : plan === 'yearly' ? new Date(Date.now() + 367 * 86_400_000) : null,
            updatedAt: new Date(),
        };
        await db.insert(t).values(values).onConflictDoUpdate({ target: t.stripeSessionId, set: values });
        await invalidateUser(userId);
        logger.info({ userId, plan }, 'premium purchased');
        // Bought for a particular server (the premium shop, or /premium buy run in a server): switch it on there.
        const guildId = /^\d{17,20}$/.test(o.metadata?.guildId ?? '') ? o.metadata.guildId : null;
        let guild = null;
        if (guildId) {
            guild = await activateGuild(userId, guildId).then((r) => ({ id: guildId, ok: true, already: r.already }))
                .catch((err) => ({ id: guildId, ok: false, error: err?.message }));
        }
        for (const fn of paidListeners)
            Promise.resolve(fn({ userId, plan, guild, ticketChannelId: o.metadata?.ticketChannelId ?? null, sessionId: o.id })).catch(() => undefined);
        return 'activated';
    }
    if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
        const deleted = event.type === 'customer.subscription.deleted';
        const patch = {
            status: deleted ? 'canceled' : statusOf(o.status),
            currentPeriodEnd: deleted ? new Date((o.ended_at ?? Date.now() / 1000) * 1000) : periodEnd(o),
            cancelAtPeriodEnd: Boolean(o.cancel_at_period_end),
            updatedAt: new Date(),
        };
        const rows = await db.update(t).set(patch).where(eq(t.stripeSubscriptionId, o.id)).returning();
        // The subscription event can arrive before checkout.session.completed.
        if (!rows.length && !deleted && /^\d{17,20}$/.test(o.metadata?.userId ?? '')) {
            await db.insert(t).values({ userId: o.metadata.userId, plan: o.metadata.plan === 'yearly' ? 'yearly' : 'monthly', slots: PLANS[o.metadata.plan === 'yearly' ? 'yearly' : 'monthly'].slots, stripeSubscriptionId: o.id,
                stripeCustomerId: typeof o.customer === 'string' ? o.customer : null, ...patch }).onConflictDoNothing();
            await invalidateUser(o.metadata.userId);
            return 'created';
        }
        for (const r of rows)
            await invalidateUser(r.userId);
        return rows.length ? 'updated' : 'unknown subscription';
    }
    if (event.type === 'charge.refunded') {
        // A refunded gift: unused gifts from it go, and a gift already given stops.
        const intent = typeof o.payment_intent === 'string' ? o.payment_intent : o.payment_intent?.id ?? null;
        if (o.refunded && intent && (await refundGifts(intent).catch(() => 0)) > 0)
            return 'gift refunded';
        // A refunded lifetime purchase stops being premium.
        const session = o.payment_intent;
        const userId = o.metadata?.userId;
        if (userId && o.refunded) {
            await db.update(t).set({ status: 'revoked', updatedAt: new Date(), note: `refunded ${session ?? ''}`.trim() })
                .where(and(eq(t.userId, userId), eq(t.plan, 'lifetime')));
            await invalidateUser(userId);
            return 'refunded';
        }
    }
    return 'ignored';
}

/**
 * Checks the whole Stripe setup and says exactly what is wrong (`,premium stripe`). Never shows the key.
 * Steps: the key is there and looks right, Stripe accepts it, a real test checkout can be created (it is
 * expired straight away so nobody can pay it), and the webhook secret.
 */
export async function diagnoseStripe({ publicUrl, user }) {
    const out = [];
    const add = (ok, label, detail) => out.push({ ok, label, detail });
    let envText = '';
    try {
        envText = (await import('node:fs')).readFileSync('.env', 'utf8');
    }
    catch { /* no .env file next to the bot */ }
    const key = stripeKey();
    if (!key) {
        const commented = /^\s*#\s*STRIPE_SECRET_KEY\s*=\s*\S/m.test(envText);
        add(false, 'Secret key', commented
            ? 'It is in .env but the line starts with #, so it is a comment. Delete the "# " at the start of the STRIPE_SECRET_KEY line and restart.'
            : 'STRIPE_SECRET_KEY is not set. Add STRIPE_SECRET_KEY=sk_live_… to .env (no # in front) and restart the bot.');
        return out;
    }
    const masked = `\`${key.slice(0, 8)}…${key.slice(-4)}\``;
    if (!/^(sk|rk)_(live|test)_[A-Za-z0-9]{20,}$/.test(key)) {
        add(false, 'Secret key', `${masked} does not look like a Stripe secret key. It should start with sk_live_ (or sk_test_), from Stripe → Developers → API keys. A publishable key (pk_) will not work.`);
        return out;
    }
    add(true, 'Secret key', `${masked} (${key.includes('_live_') ? 'live mode' : 'TEST mode: real cards will not work'})`);
    try {
        const res = await fetch(`${API}/balance`, { headers: { authorization: `Bearer ${key}` } });
        const body = await res.json().catch(() => ({}));
        const restricted = key.startsWith('rk_');
        if (!res.ok && !(restricted && res.status === 403)) {
            add(false, 'Stripe accepts the key', body?.error?.message ?? `HTTP ${res.status}`);
            return out;
        }
        add(true, 'Stripe accepts the key', res.ok
            ? `balance currencies: ${(body.available ?? []).map((b) => b.currency.toUpperCase()).join(', ') || 'none yet'}`
            : 'restricted key (it may not read the balance; that is fine)');
        if (restricted)
            add(true, 'Restricted key', 'needs Checkout Sessions: Write, and Customer portal: Write for "Manage subscription". A standard secret key (sk_) avoids permission problems.');
    }
    catch (err) {
        add(false, 'Reach Stripe', `The bot's server could not reach api.stripe.com (${err?.cause?.code ?? err?.message}).`);
        return out;
    }
    try {
        const s = await createCheckout({ plan: 'monthly', user, publicUrl, __session: true });
        add(true, 'Create a checkout', 'Stripe made a £6.99/month checkout page (expired again straight away).');
        await call(`/checkout/sessions/${s.id}/expire`, {}).catch(() => null);
    }
    catch (err) {
        const why = err?.stripeMessage ?? err?.message;
        add(false, 'Create a checkout', /no valid payment method types/i.test(why ?? '')
            ? 'Stripe has card payments switched off on this account, almost always because the account is not verified yet. Open dashboard.stripe.com, finish the "Verify your identity" / "Action required" banner (correct your details or upload ID), and wait for Card payments to show Active under Settings → Payment methods. Nothing in the bot needs changing.'
            : /permission/i.test(why ?? '')
            ? `${why}\nIn Stripe → Developers → API keys, edit this restricted key and set **Checkout Sessions** to **Write** (or use the standard sk_ secret key).`
            : why);
    }
    add(webhookReady(), 'Webhook secret', webhookReady()
        ? `set. Stripe should send events to ${publicUrl}/api/stripe/webhook`
        : 'not set. That is fine: buyers press "I\'ve paid" and the bot checks Stripe itself. Add STRIPE_WEBHOOK_SECRET for automatic renewals and cancellations.');
    return out;
}
