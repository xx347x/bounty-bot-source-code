/**
 * bounty Premium.
 *
 * Premium belongs to a person. Buying it (monthly or yearly) or being given
 * it by a bounty admin makes them premium, and gives them server slots: they
 * switch premium on for that many servers they manage. Admins can also switch
 * premium on for a server directly, with or without an end date.
 *
 * Every check goes through here, so the bot, the dashboard and the website all
 * agree on who and what is premium.
 */
import { and, asc, eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { forget, remember } from './cache.js';

/** The bounty owner. More admins can be added with PREMIUM_ADMIN_IDS. */
export const OWNER_ID = '1524897264055746560';
const idList = (raw) => String(raw ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d{17,20}$/.test(s));
/**
 * Who counts as a bounty admin: OWNER_ID, PREMIUM_ADMIN_IDS, DEVELOPER_IDS, and whoever Discord says owns the
 * bot's application (or every member of its team). The application owner is filled in by loadAppOwners(),
 * which the admin commands await first, so the bot's real owner never has to be typed into .env.
 */
const appOwners = new Set();
let appOwnersLoaded = false;
export const adminIds = () => new Set([OWNER_ID, ...idList(process.env.PREMIUM_ADMIN_IDS), ...idList(process.env.DEVELOPER_IDS), ...appOwners]);
export const isAdmin = (userId) => adminIds().has(String(userId));
export async function loadAppOwners(client) {
    if (appOwnersLoaded || !client?.application)
        return;
    try {
        const app = await client.application.fetch();
        const owner = app.owner;
        if (owner?.members) {
            if (owner.ownerId)
                appOwners.add(String(owner.ownerId));
            for (const id of owner.members.keys())
                appOwners.add(String(id));
        }
        else if (owner?.id) {
            appOwners.add(String(owner.id));
        }
        appOwnersLoaded = true;
    }
    catch { /* asked again next time */ }
}
/** isAdmin, after making sure the application owner is known. */
export async function isAdminAsync(client, userId) {
    await loadAppOwners(client);
    return isAdmin(userId);
}

/** Prices are in pence (see CURRENCY), matching https://rival.cx/premium. */
export const CURRENCY = 'gbp';
export const PLANS = {
    monthly: { label: 'Monthly', price: 699, interval: 'month', slots: 1 },
    yearly: { label: 'Yearly', price: 5999, interval: 'year', slots: 1 },
    // No longer sold. Kept so lifetime purchases made earlier stay valid and show up in the stats.
    lifetime: { label: 'Lifetime', price: 1500, interval: null, slots: 2, legacy: true },
};
/** The plans people can buy now, in the order they are shown. */
export const SOLD_PLANS = ['monthly', 'yearly'];
/** £6.99, £59.99. */
export const formatPrice = (pence) => `£${(pence / 100).toFixed(2)}`;

/** Free and premium limits. Anything here can be read with limit(). */
export const LIMITS = {
    autoresponders: { free: 50, premium: 250 },
    automodWords: { free: 300, premium: 1500 },
    backups: { free: 10, premium: 25 },
    tags: { free: 200, premium: 500 },
    /** Per person, not per server: counts when they have Premium or set the reminder in a premium server. */
    reminders: { free: 25, premium: 100 },
    /** Channels `,pingonjoin` mentions new members in. */
    joinPingChannels: { free: 3, premium: 10 },
    /** AI characters a server can have (`/ai character`). */
    aiCharacters: { free: 3, premium: 10 },
};

/**
 * Shown on the website, the dashboard and in ,premium. Keep it honest.
 * Every command is free; each line here is an extra on top of one (the newer ones are switched in core/extras.js).
 */
export const PERKS = [
    { icon: 'fa-coins', title: 'Premium economy', text: '25% more coins from daily, work and crime, plus ,weekly (15,000 coins) and ,monthly (75,000 coins) payouts.' },
    { icon: 'fa-award', title: 'Premium cards', text: '/generate wanted, trading-card and award: a wanted poster with a reward, a collectable card that is rarer the older the account, and a certificate for anything.' },
    { icon: 'fa-shield-halved', title: 'Security check', text: '/pro audit scores your server out of 100 and lists what to tighten: admin bots, loose channels, powerful roles, 2FA.' },
    { icon: 'fa-chart-pie', title: 'Application stats', text: ',apply stats shows how many apply, how many get in, how long they wait and who reviews the most.' },
    { icon: 'fa-box-archive', title: 'Bigger limits', text: '25 server backups instead of 10, 500 tags instead of 200, 100 reminders at once instead of 25, 10 ping-on-join channels instead of 3, and 10 AI characters instead of 3.' },
    { icon: 'fa-file-export', title: 'More exports', text: '/pro newaccounts and /pro boosters: members with new accounts, and everyone boosting, as spreadsheets.' },
    { icon: 'fa-table-columns', title: 'Stats layouts', text: 'Pick how /server stats looks: Compact, Avatars, a Podium for the top 3, Bars against the leader, Midnight with server totals, or a Light card.' },
    { icon: 'fa-image', title: 'Your own welcome cards', text: 'Your colour and your background picture on welcome, goodbye and boost cards.' },
    { icon: 'fa-paper-plane', title: 'Telegram extras', text: 'Bubble colours, the phone keyboard and a typed draft on fake Telegram chats.' },
    { icon: 'fa-forward-fast', title: 'Faster auto-posting', text: 'Ten pfp and banner channels each instead of two, posting as often as every minute instead of every ten.' },
    { icon: 'fa-mobile-screen', title: 'Realistic generators', text: 'Every /generate image gets a Realism menu: iPhone or Android status bar with your clock and battery, phone resolution, screenshot compression.' },
    { icon: 'fa-chart-line', title: 'Deeper server stats', text: ',server members adds 90-day and yearly trends, retention, peak join hours and the next milestone; ,server growth becomes a 30-day chart; ,server joins shows the whole week with account ages.' },
    { icon: 'fa-id-card', title: 'Deep user lookups', text: '/discord user gets a Deep look: server tag, avatar decoration, nameplate, name style, name history and their activity here.' },
    { icon: 'fa-memory', title: 'Smarter AI', text: 'Three times the conversation memory (kept 3 hours), answers about twice as long, and catch-ups of up to 500 messages.' },
    { icon: 'fa-brain', title: 'Premium AI models', text: 'Claude Sonnet 5.5, GPT-6, Gemini 4 and the other top models in /ai models.' },
    { icon: 'fa-link', title: '15 more biolink sites', text: '/bio link looks up feds.lol, miwa.lol, slat.cc, Carrd, Lnk.Bio, AllMyLinks and more, or any biolink you paste.' },
    { icon: 'fa-pen-ruler', title: 'Embed builder tools', text: 'Import JSON from Discohook, send embeds under any name and avatar, and have AI write them.' },
    { icon: 'fa-clock-rotate-left', title: 'Longer activity history', text: ',stats looks back 90 days and 6 months, and backfill reads up to 180 days.' },
    { icon: 'fa-gauge', title: 'More live counters', text: '20 counter channels instead of 10, plus messages today, joins this week, leaves today and emojis.' },
    { icon: 'fa-heart-pulse', title: 'Server health', text: ',server info adds emoji and sticker slots, boost progress, online and bot share, new accounts and safety settings.' },
    { icon: 'fa-wand-magic-sparkles', title: '3× AI', text: 'Three times the daily AI questions and images: 120 a day instead of 40. A premium server\'s AI characters reply three times as often too: 600 a day instead of 200.' },
    { icon: 'fa-server', title: 'Premium servers', text: 'Switch premium on for a server you manage, and move it whenever you like.' },
    { icon: 'fa-comment-dots', title: '5× autoresponders', text: 'Up to 250 autoresponders per server instead of 50.' },
    { icon: 'fa-filter', title: '5× blocked words', text: 'Up to 1,500 automod blocked words and phrases instead of 300.' },
    { icon: 'fa-user-clock', title: 'New account filter', text: 'Automod removes messages from accounts younger than the age you pick.' },
    { icon: 'fa-face-grin-squint', title: 'Emoji spam filter', text: 'Automod removes messages with more emojis than you allow.' },
    { icon: 'fa-align-justify', title: 'Wall of text filter', text: 'Automod removes messages with more lines than you allow.' },
    { icon: 'fa-globe', title: 'Bigger website downloads', text: '/website download saves up to 150 pages and 160 MB instead of 25 pages.' },
    { icon: 'fa-toolbox', title: 'Full exports', text: '/pro adds the sticker pack, transcripts up to 2,000 messages instead of 100, and member lists past 500 rows.' },
    { icon: 'fa-palette', title: 'Dashboard themes', text: 'Twelve colour themes for the dashboard, or a gradient of your own two colours. Anyone can try them on.' },
    { icon: 'fa-crown', title: 'Premium badge', text: 'A premium badge on the dashboard and in ,premium, and our thanks for keeping rival running.' },
];

/**
 * The perk list for one Discord message, which holds 4000 characters of text in all. Perks are written
 * out in full, newest first, until the budget runs out; the rest are named on one line with a pointer
 * to the website, so the card never fails to send as the list grows.
 */
export function perkLines(full, { budget = 3300 } = {}) {
    const lines = [];
    let used = 0;
    let i = 0;
    for (; i < PERKS.length; i += 1) {
        const line = full(PERKS[i]);
        if (used + line.length + 1 > budget)
            break;
        lines.push(line);
        used += line.length + 1;
    }
    if (i < PERKS.length)
        lines.push(`-# And ${PERKS.length - i} more: ${PERKS.slice(i).map((p) => p.title).join(', ')}. All of it is at rival.cx/premium`.slice(0, 600));
    return lines;
}

const ACTIVE = ['active', 'past_due'];
const live = (row, now = Date.now()) => ACTIVE.includes(row.status) && (!row.currentPeriodEnd || new Date(row.currentPeriodEnd).getTime() > now);

const userKey = (id) => `bounty:premium:user:${id}`;
const guildKey = (id) => `bounty:premium:guild:${id}`;

/** { active, plans, slots, until } for a person. `until` null = forever. */
export async function userPremium(userId) {
    if (isAdmin(userId))
        return { active: true, admin: true, plans: ['admin'], slots: 99, until: null };
    return remember(userKey(userId), 120, async () => {
        const rows = await db.select().from(schema.premiumSubscriptions).where(eq(schema.premiumSubscriptions.userId, String(userId)));
        const on = rows.filter((r) => live(r));
        const ends = on.map((r) => (r.currentPeriodEnd ? new Date(r.currentPeriodEnd).getTime() : Infinity));
        const until = ends.length ? Math.max(...ends) : null;
        return {
            active: on.length > 0,
            admin: false,
            plans: [...new Set(on.map((r) => r.plan))],
            slots: on.reduce((a, r) => a + r.slots, 0),
            until: until === Infinity ? null : until,
        };
    });
}

/**
 * { active, via: 'grant' | 'user', userId, expiresAt } for a server.
 * A user's servers count in the order they were switched on, so losing a slot
 * turns off the newest one first.
 */
export async function guildPremium(guildId) {
    return remember(guildKey(guildId), 120, async () => {
        const [row] = await db.select().from(schema.premiumGuilds).where(eq(schema.premiumGuilds.guildId, String(guildId))).limit(1);
        if (!row)
            return { active: false };
        if (row.grantedBy && !row.userId) {
            const active = !row.expiresAt || new Date(row.expiresAt).getTime() > Date.now();
            return { active, via: 'grant', grantedBy: row.grantedBy, expiresAt: row.expiresAt };
        }
        const owner = await userPremium(row.userId);
        if (!owner.active)
            return { active: false, via: 'user', userId: row.userId, reason: 'expired' };
        const mine = await db.select({ guildId: schema.premiumGuilds.guildId }).from(schema.premiumGuilds)
            .where(eq(schema.premiumGuilds.userId, row.userId)).orderBy(asc(schema.premiumGuilds.createdAt));
        const rank = mine.findIndex((g) => g.guildId === String(guildId));
        return { active: rank >= 0 && rank < owner.slots, via: 'user', userId: row.userId, expiresAt: owner.until, reason: rank >= owner.slots ? 'slots' : undefined };
    });
}

/**
 * The switch (hesis, 2026-11-27: "Remove premium, we're removing it for now. We'll re-institute it later. So save
 * it, for when I bring it back", and, asked what happens to the extras meanwhile: "Free for everyone").
 *
 * Premium is OFF unless .env says PREMIUM=on. While it is off:
 *  - every check below says yes, so every extra, bigger limit and premium command works for everyone;
 *  - nothing sells or mentions it: `,premium` and the shop's buttons answer with one line (core/middleware.js,
 *    modules/premium/shop.js), the hints under free results are empty (core/premiumgate.js, core/extras.js), the
 *    ⭐ on premium commands and menus is left off (starText);
 *  - nothing is deleted: the tables, who was given what, gifts in storage, the Stripe code and webhook, the
 *    commands and this file's plans and perks all stay as they are. userPremium / guildPremium still read the real
 *    rows (the admin tools and the dashboard's own records use them).
 * To bring it back: PREMIUM=on in the bot's .env and a restart, and PREMIUM_ON = true in the website's
 * src/lib/premium-switch.ts.
 */
export const premiumOff = () => !/^(on|1|true|yes)$/i.test(String(process.env.PREMIUM ?? '').trim());
/** What people are told when they reach for Premium while it is off. */
export const PREMIUM_OFF_NOTE = 'rival Premium is switched off for now. Everything it added is free for everyone until it comes back.';
/** A label that marks something as Premium ("⭐ Realism (Premium): …"), without the mark while Premium is off. */
export const starText = (text) => (premiumOff() ? String(text).replace(/^⭐ /, '').replace(/ \(Premium\)/, '').replace('(Premium; ', '(') : text);
export const isPremiumGuild = async (guildId) => premiumOff() || (await guildPremium(guildId).catch(() => ({ active: false }))).active;
export const isPremiumUser = async (userId) => premiumOff() || (await userPremium(userId).catch(() => ({ active: false }))).active;

/** The limit that applies to a server right now. */
export async function limit(guildId, name) {
    const l = LIMITS[name];
    return (await isPremiumGuild(guildId)) ? l.premium : l.free;
}

/** Drops cached answers after anything changes. */
export async function invalidateUser(userId) {
    const guilds = await db.select({ guildId: schema.premiumGuilds.guildId }).from(schema.premiumGuilds)
        .where(eq(schema.premiumGuilds.userId, String(userId))).catch(() => []);
    await forget(userKey(userId), ...guilds.map((g) => guildKey(g.guildId)));
}
export const invalidateGuild = (guildId) => forget(guildKey(guildId));

/** The servers a user has switched premium on for, oldest first. */
export async function userGuilds(userId) {
    return db.select().from(schema.premiumGuilds).where(eq(schema.premiumGuilds.userId, String(userId))).orderBy(asc(schema.premiumGuilds.createdAt));
}

export class PremiumError extends Error {
}

/** Switches premium on for a server using one of the user's slots. */
export async function activateGuild(userId, guildId) {
    const me = await userPremium(userId);
    if (!me.active)
        throw new PremiumError('You do not have premium. Get it at the premium page on the website.');
    const [existing] = await db.select().from(schema.premiumGuilds).where(eq(schema.premiumGuilds.guildId, String(guildId))).limit(1);
    if (existing?.userId === String(userId))
        return { already: true };
    if (existing && (existing.grantedBy || (await guildPremium(guildId)).active))
        throw new PremiumError('This server already has premium.');
    const used = (await userGuilds(userId)).length;
    if (used >= me.slots)
        throw new PremiumError(me.slots === 1 ? 'You are already using your premium server. Switch it off there first.' : `You are using all ${me.slots} of your premium servers. Switch one off first.`);
    await db.insert(schema.premiumGuilds).values({ guildId: String(guildId), userId: String(userId) })
        .onConflictDoUpdate({ target: schema.premiumGuilds.guildId, set: { userId: String(userId), grantedBy: null, expiresAt: null, createdAt: new Date() } });
    await invalidateUser(userId);
    await invalidateGuild(guildId);
    return { already: false };
}

/** Switches premium off for a server the user switched on. */
export async function deactivateGuild(userId, guildId, { admin = false } = {}) {
    const cond = admin ? eq(schema.premiumGuilds.guildId, String(guildId))
        : and(eq(schema.premiumGuilds.guildId, String(guildId)), eq(schema.premiumGuilds.userId, String(userId)));
    const gone = await db.delete(schema.premiumGuilds).where(cond).returning();
    await invalidateGuild(guildId);
    if (gone[0]?.userId)
        await invalidateUser(gone[0].userId);
    return gone.length > 0;
}

/**
 * Moves a server's premium to another server exactly as it is: whose it is (the buyer's slot, or a staff
 * grant), when it ends, and its place in the owner's slots (createdAt is kept, so the newest server is
 * still the one that loses premium first). The new server is written before the old one is removed, so a
 * failure part-way leaves premium where it was. Returns the moved row.
 */
export async function transferGuild(fromGuildId, toGuildId, { by = null } = {}) {
    const from = String(fromGuildId);
    const to = String(toGuildId);
    if (from === to)
        throw new PremiumError('Those are the same server.');
    const [row] = await db.select().from(schema.premiumGuilds).where(eq(schema.premiumGuilds.guildId, from)).limit(1);
    if (!row)
        throw new PremiumError('That server does not have premium to move.');
    const [there] = await db.select().from(schema.premiumGuilds).where(eq(schema.premiumGuilds.guildId, to)).limit(1);
    if (there && (await guildPremium(to)).active)
        throw new PremiumError('The new server already has premium.');
    const note = [row.note, `moved from ${from}${by ? ` by ${by}` : ''} on ${new Date().toISOString().slice(0, 10)}`].filter(Boolean).join(' · ').slice(-500);
    const values = { userId: row.userId, grantedBy: row.grantedBy, expiresAt: row.expiresAt, note, createdAt: row.createdAt };
    await db.insert(schema.premiumGuilds).values({ guildId: to, ...values })
        .onConflictDoUpdate({ target: schema.premiumGuilds.guildId, set: values });
    await db.delete(schema.premiumGuilds).where(eq(schema.premiumGuilds.guildId, from));
    await invalidateGuild(from);
    await invalidateGuild(to);
    if (row.userId)
        await invalidateUser(row.userId);
    return { ...row, guildId: to, note };
}

/** Admin: give a person premium, optionally for a number of days. */
export async function grantUser(adminId, userId, { slots = 1, days = null, note = null } = {}) {
    const [row] = await db.insert(schema.premiumSubscriptions).values({
        userId: String(userId), plan: 'granted', status: 'active', slots,
        currentPeriodEnd: days ? new Date(Date.now() + days * 86_400_000) : null,
        grantedBy: String(adminId), note,
    }).returning();
    await invalidateUser(userId);
    return row;
}

/** Admin: end one subscription or grant now (Stripe billing is not touched). */
export async function revokeSubscription(id) {
    const [row] = await db.update(schema.premiumSubscriptions)
        .set({ status: 'revoked', currentPeriodEnd: new Date(), updatedAt: new Date() })
        .where(eq(schema.premiumSubscriptions.id, Number(id))).returning();
    if (row)
        await invalidateUser(row.userId);
    return row;
}

/** Admin: switch premium on for a server directly. */
export async function grantGuild(adminId, guildId, { days = null, note = null } = {}) {
    await db.insert(schema.premiumGuilds).values({
        guildId: String(guildId), userId: null, grantedBy: String(adminId), note,
        expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null,
    }).onConflictDoUpdate({
        target: schema.premiumGuilds.guildId,
        set: { userId: null, grantedBy: String(adminId), note, expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null, createdAt: new Date() },
    });
    await invalidateGuild(guildId);
}

/**
 * How many people have Premium right now: everyone with a live purchase or grant, each counted once
 * however many they hold. For the website's plans ("join 24 subscribers"). A number only, nobody named.
 */
export async function memberCount() {
    return remember('bounty:premium:members', 60, async () => {
        const rows = await db.select({
            userId: schema.premiumSubscriptions.userId,
            status: schema.premiumSubscriptions.status,
            currentPeriodEnd: schema.premiumSubscriptions.currentPeriodEnd,
        }).from(schema.premiumSubscriptions);
        const now = Date.now();
        return new Set(rows.filter((r) => live(r, now)).map((r) => r.userId)).size;
    });
}

/** Admin overview: every subscription and premium server. */
export async function overview() {
    const subs = await db.select().from(schema.premiumSubscriptions);
    const guilds = await db.select().from(schema.premiumGuilds);
    const now = Date.now();
    return {
        subs: subs.map((s) => ({ ...s, live: live(s, now) })).sort((a, b) => Number(b.live) - Number(a.live) || new Date(b.createdAt) - new Date(a.createdAt)),
        guilds: await Promise.all(guilds.map(async (g) => ({ ...g, active: (await guildPremium(g.guildId).catch(() => ({ active: false }))).active }))),
    };
}

