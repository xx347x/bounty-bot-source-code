/**
 * Discord's profile badges, as emoji: HypeSquad and its houses, Nitro and its
 * tiers, server-boost levels, bug hunter, early supporter, quests and more.
 * The pictures are Discord's own, in assets/badges, uploaded with bounty's
 * icons as `badge_<name>` (see emoji.js).
 *
 * A bot sees only part of someone's badges:
 *   - the public flags (staff, partner, HypeSquad and the houses, bug hunter,
 *     early supporter, verified bot developer, active developer, moderator alumni);
 *   - Nitro, worked out from an animated avatar or a profile banner;
 *   - in a server, the booster badge, whose level follows how long they have boosted;
 *   - the account age badge (Discord, 2026): one a year from the account's creation
 *     date, Seed at 1 year up to Primordial at 10+, worked out the same way Discord does.
 * Nitro tiers, quests, orbs, the legacy-username badge, and the 2026 streaming, game
 * time, game variety and gifting badges are never shown to bots. Their emoji are
 * still here for the bot to use (see BADGE_GROUPS).
 */
import { UserFlags } from 'discord.js';
import { emoji, hasIcon } from './emoji.js';

/** Public flags, in the order Discord's own profile lists them. */
const FLAG_BADGES = [
    [UserFlags.Staff, 'staff', 'Discord Staff'],
    [UserFlags.Partner, 'partner', 'Partnered Server Owner'],
    [UserFlags.CertifiedModerator, 'certifiedmod', 'Moderator Programs Alumni'],
    [UserFlags.Hypesquad, 'hypesquad', 'HypeSquad Events'],
    [UserFlags.HypeSquadOnlineHouse1, 'bravery', 'HypeSquad Bravery'],
    [UserFlags.HypeSquadOnlineHouse2, 'brilliance', 'HypeSquad Brilliance'],
    [UserFlags.HypeSquadOnlineHouse3, 'balance', 'HypeSquad Balance'],
    [UserFlags.BugHunterLevel1, 'bughunter', 'Bug Hunter'],
    [UserFlags.BugHunterLevel2, 'bughunter2', 'Gold Bug Hunter'],
    [UserFlags.ActiveDeveloper, 'activedev', 'Active Developer'],
    [UserFlags.VerifiedDeveloper, 'verifieddev', 'Early Verified Bot Developer'],
    [UserFlags.PremiumEarlySupporter, 'earlysupporter', 'Early Supporter'],
];
/** Months of boosting each booster badge level needs: level 1 at 1 month … level 9 at 24. */
const BOOST_MONTHS = [1, 2, 3, 6, 9, 12, 15, 18, 24];

/** The booster badge level (1-9) for someone boosting since `since`, or 0. */
export function boostLevel(since) {
    if (!since)
        return 0;
    const months = (Date.now() - new Date(since).getTime()) / (30.44 * 86_400_000);
    let level = 1;
    for (let i = 0; i < BOOST_MONTHS.length; i += 1) {
        if (months >= BOOST_MONTHS[i])
            level = i + 1;
    }
    return level;
}
/** Nitro, as far as a bot can tell: only Nitro gives an animated avatar or a profile banner. */
export const likelyNitro = (user) => Boolean(user?.banner || user?.avatar?.startsWith('a_'));

/** Account age badges, one a year: Seed at 1 year … Primordial at 10 years and up. */
export const AGE_TIERS = ['seed', 'sprout', 'bud', 'sapling', 'blossom', 'redwood', 'sequoia', 'bristlecone', 'stromatolite', 'primordial'];
const title = (s) => s.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const madeAt = (user) => user?.createdAt ?? (user?.createdTimestamp ? new Date(user.createdTimestamp) : null);

/** Whole years since the account was made, by the calendar: the badge moves up on the anniversary. */
export function accountYears(user, now = new Date()) {
    const made = madeAt(user);
    if (!made)
        return 0;
    let years = now.getUTCFullYear() - made.getUTCFullYear();
    if (now.getUTCMonth() < made.getUTCMonth() || (now.getUTCMonth() === made.getUTCMonth() && now.getUTCDate() < made.getUTCDate()))
        years -= 1;
    return Math.max(0, years);
}
/** The account age badge someone has, or null under a year old (and for apps, which don't get one). */
export function ageBadge(user, now = new Date()) {
    if (!user || user.bot)
        return null;
    const years = accountYears(user, now);
    if (years < 1)
        return null;
    const tier = AGE_TIERS[Math.min(years, 10) - 1];
    return { key: `age_${tier}`, label: `${title(tier)} · ${years >= 10 ? '10+ years' : `${years} year${years === 1 ? '' : 's'}`} on Discord` };
}
/** The next account age badge and the day it arrives, or null once they are Primordial. */
export function nextAgeBadge(user, now = new Date()) {
    const made = madeAt(user);
    if (!made || user.bot)
        return null;
    const next = accountYears(user, now) + 1;
    if (next > 10)
        return null;
    const at = new Date(made);
    at.setUTCFullYear(made.getUTCFullYear() + next);
    const tier = AGE_TIERS[next - 1];
    return { key: `age_${tier}`, label: title(tier), at };
}

/** Every badge bounty can see on someone, as `{ key, label }`, in profile order. */
export function badgesOf(user, member = null) {
    const flags = Number(user?.flags?.bitfield ?? 0);
    const out = FLAG_BADGES.filter(([flag]) => (flags & flag) === flag).map(([, key, label]) => ({ key, label }));
    if (!user?.bot && likelyNitro(user))
        out.push({ key: 'nitro', label: 'Nitro' });
    const level = boostLevel(member?.premiumSince);
    if (level)
        out.push({ key: `boost${level}`, label: `Server Booster (level ${level})` });
    const age = ageBadge(user);
    if (age)
        out.push(age);
    return out;
}
/** A badge's emoji once uploaded; empty before that, rather than a stand-in square. */
export const badgeIcon = (key) => (hasIcon(`badge_${key}`) ? emoji(`badge_${key}`) : '');
/** The row of badge emoji, like the one on a Discord profile. */
export const badgeRow = (badges) => badges.map((b) => badgeIcon(b.key)).filter(Boolean).join(' ');
/** "<emoji> Label" per badge, one a line. */
export const badgeLines = (badges) => badges.map((b) => `${badgeIcon(b.key)} ${b.label}`.trim()).join('\n');

const tiers = (prefix, names, what) => names.map((n, i) => [`${prefix}_${n}`, `${title(n)}${what ? ` · ${what[i]}` : ''}`]);
/**
 * Every badge emoji bounty has, grouped, for `discord badgelist`. `[key, name]` pairs;
 * `seen` says whether bounty can see that badge on people (the rest are emoji to use).
 */
export const BADGE_GROUPS = [
    { id: 'discord', title: 'Discord', seen: true, badges: [
        ['staff', 'Discord Staff'], ['partner', 'Partnered Server Owner'], ['certifiedmod', 'Moderator Programs Alumni'],
        ['bughunter', 'Bug Hunter'], ['bughunter2', 'Gold Bug Hunter'], ['activedev', 'Active Developer'],
        ['verifieddev', 'Early Verified Bot Developer'], ['earlysupporter', 'Early Supporter'],
        ['legacyname', 'Originally known as (private)'], ['quest', 'Completed a Quest (private)'], ['orbs', 'Orbs Apprentice (private)'],
        ['lastmeadow', 'Last Meadow Online (private)'], ['clown', 'A clown, for a limited time (private)'],
    ] },
    { id: 'hypesquad', title: 'HypeSquad', seen: true, badges: [
        ['hypesquad', 'HypeSquad Events'], ['bravery', 'House of Bravery'], ['brilliance', 'House of Brilliance'], ['balance', 'House of Balance'],
    ] },
    { id: 'age', title: 'Account age', seen: true, note: 'One a year from the day the account was made. rival shows it on everyone.',
        badges: tiers('age', AGE_TIERS, ['1 year', '2 years', '3 years', '4 years', '5 years', '6 years', '7 years', '8 years', '9 years', '10+ years']) },
    { id: 'nitro', title: 'Nitro', seen: true, note: 'rival sees Nitro from an animated avatar or a banner. The tier, by months subscribed, stays private.',
        badges: [['nitro', 'Nitro'], ...tiers('nitro', ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'emerald', 'ruby', 'opal'],
            ['1 month', '3 months', '6 months', '1 year', '2 years', '3 years', '5 years', '6+ years'])] },
    { id: 'boost', title: 'Server boosting', seen: true, note: 'rival works the level out from how long someone has boosted this server.',
        badges: BOOST_MONTHS.map((m, i) => [`boost${i + 1}`, `Level ${i + 1} · ${m < 12 ? `${m} month${m === 1 ? '' : 's'}` : m % 12 ? `${Math.floor(m / 12)} year ${m % 12} months` : `${m / 12} year${m === 12 ? '' : 's'}`}`]) },
    { id: 'streaming', title: 'Streaming', seen: false, note: 'Screen sharing in voice: 1 hour up to 5,000 hours.',
        badges: tiers('stream', ['newcomer', 'fledgling', 'breakout', 'standout', 'trendsetter', 'headliner', 'star', 'sensation', 'visionary', 'phenomenon']) },
    { id: 'gametime', title: 'Game time', seen: false, note: 'Time in detected games: 1 hour up to 5,000 hours.',
        badges: tiers('gametime', ['casual', 'recreational', 'dedicated', 'committed', 'serious', 'devoted', 'seasoned', 'ironclad', 'unshakeable', 'eternal']) },
    { id: 'variety', title: 'Game variety', seen: false, note: 'Different detected games played: 2 up to 100.',
        badges: tiers('variety', ['sampler', 'dabbler', 'enthusiast', 'ranger', 'explorer', 'adventurer', 'voyager', 'maverick', 'polymath', 'universalist']) },
    { id: 'gifting', title: 'Gifting', seen: false, note: 'Nitro gifts sent.',
        badges: tiers('gift', ['patron', 'champion', 'luminary', 'icon', 'hero', 'legend'], ['1 gift', '2 gifts', '3 gifts', '6 gifts', '10 gifts', '20 gifts']) },
    { id: 'apps', title: 'Apps', seen: false, note: 'Shown on bots and apps.',
        badges: [['slashcmds', 'Supports Commands'], ['automodbadge', 'Uses AutoMod'], ['premiumapp', 'Premium App']] },
];
/** A badge group by id, title or the start of either ("age", "game time", "stream"). */
export function badgeGroup(input) {
    const q = String(input ?? '').toLowerCase().replace(/[\s_-]+/g, '');
    if (!q)
        return null;
    const plain = (s) => s.toLowerCase().replace(/[\s_-]+/g, '');
    return BADGE_GROUPS.find((g) => g.id === q || plain(g.title) === q)
        ?? BADGE_GROUPS.find((g) => g.id.startsWith(q) || plain(g.title).startsWith(q)) ?? null;
}
/** Every badge emoji bounty has, as [group title, keys], for older callers. */
export const BADGE_CATALOGUE = BADGE_GROUPS.map((g) => [g.title, g.badges.map(([key]) => key)]);
/** `{badge:bravery}` in a tag or a vanity message becomes that badge's emoji (nothing if there's no such badge). */
export const fillBadges = (text) => String(text).replace(/\{badge:([a-z0-9_]+)\}/gi, (_, key) => badgeIcon(key.toLowerCase()));
