/**
 * The extra economy (ported from the heist "ecox" add-on), only the parts bounty did not already have.
 *
 *   /earn hourly · crate · stash      timed claims: an hourly streak, a free supply crate every 30 minutes,
 *                                     and a stash that fills while you are away (and can be raided)
 *   /earn raid · revenge · shield     raid someone's stash, hit back within the hour, or shield yours
 *   /earn wanted · heist · alerts     bounties on people, a crew heist on the central bank, what happened to you
 *   /gamble limbo · plinko · keno · baccarat · wheel · race · videopoker · duel
 *   /economy world                    the world event, this server's central bank and the last day's numbers
 *   ,timers                           gains the new timers, "Claim everything ready" and "Remind me"
 *
 * Everything is kept per economy scope, like the wallet. Amounts and odds are in CFG (./world.js).
 */
import { cid } from '../../core/client.js';
import { UsageError } from '../../core/errors.js';
import { humanDuration } from '../../core/branding.js';
import { readCommandOptions } from '../../core/options.js';
import { addShortcuts } from '../../core/registry.js';
import { ButtonStyle, button, card, whisper } from '../../core/v2card.js';
import { lazyEmoji } from '../../core/emoji.js';
import { sql } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { noteQuest } from './shared.js';
import { cash, coins, credit, debit, money, parseAmount } from './wallet.js';
import { CFG, alert, bank, clearCooldown, event, one, pickWeighted, randInt, readyAt, rel, remind, rows, settle, shieldUntil, stashCap, stashFullAt, stashPending, stashRate, stashRow, treasury, tryCooldown } from './world.js';

const NS = 'eco2';
const COIN = lazyEmoji('coin');
const pct = (x) => `${Math.round(x * 100)}%`;
const slash = (ctx) => ctx.interaction?.isChatInputCommand?.();
const nameOf = (m) => m?.displayName ?? m?.user?.globalName ?? m?.globalName ?? m?.user?.username ?? m?.username ?? 'Someone';
const scopeOf = (i) => i.guildId ?? `dm-${i.user.id}`;
/** Slash options by name, or the typed words in the same order. */
async function options(ctx, spec) {
    if (slash(ctx)) return readCommandOptions(ctx, spec);
    const out = {};
    spec.filter((o) => o.type !== 'user').forEach((o, i) => { out[o.name] = ctx.args[i + spec.filter((x) => x.type === 'user').length] ?? undefined; });
    return out;
}
async function target(ctx) {
    let user, name;
    if (slash(ctx)) { // by name: Discord does not keep the options in the order they were declared
        user = ctx.interaction.options.getUser('user');
        if (!user) throw new UsageError('Name someone.');
        name = nameOf(ctx.interaction.options.getMember('user') ?? user);
    }
    else {
        const member = await ctx.resolveMember(0, { required: true });
        user = member.user ?? member;
        name = nameOf(member);
    }
    if (user.id === ctx.author.id || user.bot) throw new UsageError('Pick someone else.');
    return { id: user.id, name };
}

/* ------------------------------------------------------------------ timed claims */
async function claimHourly(scope, uid) {
    const wait = await tryCooldown(scope, uid, 'hourly', CFG.HOURLY_CD);
    if (wait) return { ok: false, line: `**Hourly** is ready ${rel(wait)}` };
    const row = await one(sql `select streak, last_at from eco_streaks where scope_id = ${scope} and user_id = ${uid} and key = 'hourly'`);
    const kept = row && (Date.now() - new Date(row.last_at).getTime()) / 1000 <= CFG.HOURLY_STREAK_WINDOW;
    const streak = kept ? row.streak + 1 : 1;
    await db.execute(sql `insert into eco_streaks (scope_id, user_id, key, streak, best, last_at) values (${scope}, ${uid}, 'hourly', ${streak}, ${streak}, now())
        on conflict (scope_id, user_id, key) do update set streak = ${streak}, best = greatest(eco_streaks.best, ${streak}), last_at = now()`);
    const bonus = Math.min(streak - 1, CFG.HOURLY_STREAK_MAX) * CFG.HOURLY_STREAK_STEP;
    const pay = Math.floor(randInt(...CFG.HOURLY_PAY) * (1 + bonus) * (event().claim ?? 1));
    await credit(scope, uid, pay, { earned: pay });
    return { ok: true, line: `**Hourly** paid ${money(pay)}${streak > 1 ? ` · streak **${streak}** (+${pct(bonus)})` : ''}` };
}
async function claimCrate(scope, uid) {
    const wait = await tryCooldown(scope, uid, 'crate', CFG.CRATE_CD);
    if (wait) return { ok: false, line: `**Crate** lands ${rel(wait)}` };
    const [name, , low, high] = pickWeighted(CFG.CRATE_TIERS, (t) => t[1]);
    const pay = Math.floor(randInt(low, high) * (event().claim ?? 1));
    await credit(scope, uid, pay, { earned: pay });
    return { ok: true, line: `**${name} crate** held ${money(pay)}` };
}
async function claimStash(scope, uid) {
    const row = await stashRow(scope, uid);
    const pending = stashPending(row);
    if (pending < 1) return { ok: false, line: `**Stash** is empty; it fills at ${money(stashRate(row.level) * 60)} an hour` };
    // The last_collect guard makes a double press pay once.
    const done = await one(sql `update eco_stash set last_collect = now(), stolen = 0 where scope_id = ${scope} and user_id = ${uid} and last_collect = ${row.last_collect} returning user_id`);
    if (!done) return { ok: false, line: '**Stash** was just collected' };
    const pay = Math.floor(pending * (event().claim ?? 1));
    await credit(scope, uid, pay, { earned: pay });
    return { ok: true, line: `**Stash** paid ${money(pay)}${Number(row.stolen) ? ` (${coins(row.stolen)} was stolen in raids)` : ''}` };
}
const CLAIMS = { hourly: claimHourly, crate: claimCrate, stash: claimStash };
async function single(ctx, key, title) {
    const { ok, line } = await CLAIMS[key](ctx.scopeId, ctx.author.id);
    return ctx.send({ tone: ok ? 'success' : 'warn', title, description: line, footer: `Wallet: ${coins(await cash(ctx.scopeId, ctx.author.id))}` });
}
const STASH_OPTIONS = [{ name: 'action', type: 'string', description: 'Collect it, or upgrade it to earn faster and hold more', choices: [{ name: 'Collect', value: 'collect' }, { name: 'Upgrade', value: 'upgrade' }] }];
async function upgradeStash(ctx) {
    const scope = ctx.scopeId, uid = ctx.author.id;
    const row = await stashRow(scope, uid);
    if (row.level >= CFG.STASH_MAX_LEVEL) throw new UsageError('Your stash is already at the highest level.');
    const cost = CFG.STASH_UPGRADE_BASE * row.level * row.level;
    if ((await debit(scope, uid, cost)) === null) throw new UsageError(`Level ${row.level + 1} costs ${money(cost)} on you.`);
    await db.execute(sql `update eco_stash set level = level + 1 where scope_id = ${scope} and user_id = ${uid}`);
    await bank(scope, cost);
    return ctx.send({ tone: 'success', title: 'Stash upgraded', description: `Level **${row.level + 1}**: earns ${money(stashRate(row.level + 1) * 60)} an hour and holds up to ${money(stashCap(row.level + 1))}.`, footer: `Paid ${coins(cost)}` });
}

/** The lines `,timers` adds: [name, ms left] pairs, and a few lines about the stash, the shield and the event. */
export async function extraTimers(scope, uid) {
    const left = async (key) => { const at = await readyAt(scope, uid, key); return at ? at.getTime() - Date.now() : 0; };
    const [hourly, crate, raid, heist, row, shield] = await Promise.all([left('hourly'), left('crate'), left('raid'), left('heist'), stashRow(scope, uid), shieldUntil(scope, uid)]);
    const pending = stashPending(row), full = stashFullAt(row);
    const e = event();
    const lines = [
        `Stash (level ${row.level}): ${coins(pending)} of ${coins(stashCap(row.level))}, ${full <= new Date() ? 'full, no longer earning' : `full ${rel(full)}`}`,
        shield ? `Shield up until ${rel(shield)}` : 'No shield: your stash can be raided',
        ...(e.id !== 'calm' ? [`World event: **${e.name}**. ${e.desc}`] : []),
    ];
    const timers = [['hourly', hourly], ['crate', crate], ...(pending > 0 ? [['stash', 0]] : []), ['raid', raid], ['heist', heist]];
    return { timers, lines };
}
export const timerButtons = (uid) => [button(cid.build(NS, 'claimall', uid), 'Claim everything ready', { style: ButtonStyle.Success }), button(cid.build(NS, 'remind', uid), 'Remind me')];

/* ------------------------------------------------------------------ raids, revenge, shields, bounties */
async function collectBounty(scope, hunter, targetId) {
    const row = await one(sql `delete from eco_bounties where scope_id = ${scope} and target_id = ${targetId} returning amount`);
    const amount = Number(row?.amount ?? 0);
    if (amount) await credit(scope, hunter, amount, { earned: amount });
    return amount;
}
async function raid(ctx) {
    const scope = ctx.scopeId, uid = ctx.author.id;
    const them = await target(ctx);
    const row = await stashRow(scope, them.id);
    if (new Date(row.immune_until) > new Date()) throw new UsageError(`${them.name} was raided recently and is on alert until ${rel(row.immune_until)}.`);
    const pending = stashPending(row);
    if (pending < CFG.RAID_MIN_STASH) throw new UsageError(`${them.name}'s stash is nearly empty. Not worth the risk.`);
    const wait = await tryCooldown(scope, uid, 'raid', CFG.RAID_CD);
    if (wait) throw new UsageError(`Your crew is resting. Next raid ${rel(wait)}.`);
    const shielded = await shieldUntil(scope, them.id);
    if (!shielded && Math.random() < CFG.RAID_CHANCE + (event().crime ?? 0)) {
        const loot = Math.floor(pending * (CFG.RAID_TAKE[0] + Math.random() * (CFG.RAID_TAKE[1] - CFG.RAID_TAKE[0])));
        await db.execute(sql `update eco_stash set stolen = stolen + ${loot}, immune_until = now() + ${CFG.RAID_IMMUNITY} * interval '1 second' where scope_id = ${scope} and user_id = ${them.id}`);
        await credit(scope, uid, loot, { earned: loot });
        const bounty = await collectBounty(scope, uid, them.id);
        await db.execute(sql `insert into eco_raids (scope_id, attacker, target, amount, success) values (${scope}, ${uid}, ${them.id}, ${loot}, true)`);
        await alert(scope, them.id, `${nameOf(ctx.member ?? ctx.author)} raided your stash${ctx.guild ? ` in ${ctx.guild.name}` : ''} and took ${coins(loot)} coins. You have ${CFG.REVENGE_WINDOW / 60} minutes to hit back: \`/earn revenge\``);
        return ctx.send({ tone: 'success', title: 'Raid successful', description: `<@${uid}> cleaned out ${money(loot)} from <@${them.id}>'s stash.${bounty ? `\nBounty collected: ${money(bounty)}` : ''}`, footer: `They have ${CFG.REVENGE_WINDOW / 60} minutes to take revenge` });
    }
    const [share, cap] = CFG.RAID_FAIL_FINE;
    let fine = Math.min(Math.floor((await cash(scope, uid)) * share), cap);
    if (fine && (await debit(scope, uid, fine)) !== null) await credit(scope, them.id, fine);
    else fine = 0;
    await db.execute(sql `insert into eco_raids (scope_id, attacker, target, amount, success) values (${scope}, ${uid}, ${them.id}, 0, false)`);
    await alert(scope, them.id, `${nameOf(ctx.member ?? ctx.author)} tried to raid your stash${ctx.guild ? ` in ${ctx.guild.name}` : ''} and failed. You were paid ${coins(fine)} coins in damages.`);
    return ctx.send({ tone: 'danger', title: 'Raid failed', description: `${shielded ? 'Their shield held.' : 'You tripped the alarm.'} <@${uid}> paid <@${them.id}> ${money(fine)} in damages.` });
}
async function revenge(ctx) {
    const scope = ctx.scopeId, uid = ctx.author.id;
    const row = await one(sql `update eco_raids set avenged = true where id = (select id from eco_raids where scope_id = ${scope} and target = ${uid} and success and not avenged
        and at > now() - ${CFG.REVENGE_WINDOW} * interval '1 second' order by at desc limit 1) returning attacker, amount`);
    if (!row) throw new UsageError('Nobody has raided you in the last hour, or you have already settled the score.');
    const attacker = row.attacker;
    if (Math.random() < CFG.REVENGE_CHANCE) {
        let take = Math.min(Math.floor(Number(row.amount) * CFG.REVENGE_MULT), await cash(scope, attacker));
        if (take <= 0 || (await debit(scope, attacker, take)) === null) take = 0;
        await credit(scope, uid, take, { earned: take });
        const bounty = await collectBounty(scope, uid, attacker);
        await alert(scope, attacker, `${nameOf(ctx.member ?? ctx.author)} took revenge and seized ${coins(take)} of your coins.`);
        return ctx.send({ tone: 'success', title: 'Revenge served', description: `<@${uid}> tracked down <@${attacker}> and took back ${money(take)}.${bounty ? `\nBounty collected: ${money(bounty)}` : ''}` });
    }
    return ctx.send({ tone: 'danger', title: 'They got away', description: `<@${attacker}> saw you coming. Your one shot at revenge is gone.` });
}
async function shield(ctx) {
    const scope = ctx.scopeId, uid = ctx.author.id;
    const current = await shieldUntil(scope, uid);
    if (current && (current.getTime() - Date.now()) / 3_600_000 > CFG.SHIELD_MAX_HOURS - 1) throw new UsageError(`Your shield is already at the ${CFG.SHIELD_MAX_HOURS} hour most.`);
    const cost = Math.floor(CFG.SHIELD_COST * (event().shield ?? 1));
    if ((await debit(scope, uid, cost)) === null) throw new UsageError(`A shield costs ${money(cost)} right now.`);
    const row = await one(sql `insert into eco_shields (scope_id, user_id, until) values (${scope}, ${uid}, now() + ${CFG.SHIELD_HOURS} * interval '1 hour')
        on conflict (scope_id, user_id) do update set until = least(greatest(eco_shields.until, now()) + ${CFG.SHIELD_HOURS} * interval '1 hour', now() + ${CFG.SHIELD_MAX_HOURS} * interval '1 hour') returning until`);
    await bank(scope, cost);
    return ctx.send({ tone: 'success', title: 'Shield up', description: `Your stash is safe from raids until ${rel(row.until)}.`, footer: `Paid ${coins(cost)} · ${CFG.SHIELD_HOURS} hours each, up to ${CFG.SHIELD_MAX_HOURS}` });
}
const WANTED_OPTIONS = [{ name: 'user', type: 'user', description: 'Who to put a price on. Leave empty to see the most wanted list' }, { name: 'amount', type: 'string', description: `Coins to add to their bounty (at least ${CFG.BOUNTY_MIN.toLocaleString('en-GB')})` }];
async function wanted(ctx) {
    const scope = ctx.scopeId;
    const named = slash(ctx) ? ctx.interaction.options.getUser('user') : (ctx.args.length ? true : null);
    if (!named) {
        const list = await rows(sql `select target_id, amount from eco_bounties where scope_id = ${scope} order by amount desc limit 10`);
        return ctx.send({ title: 'Most wanted', description: list.map((r, n) => `\`${String(n + 1).padStart(2)}\` <@${r.target_id}> ${money(r.amount)}`).join('\n') || 'No open bounties.', footer: 'Paid to the next person who raids them successfully' });
    }
    const them = await target(ctx);
    const raw = (await options(ctx, WANTED_OPTIONS)).amount;
    const value = parseAmount(raw, await cash(scope, ctx.author.id));
    if (value === null || value < CFG.BOUNTY_MIN) throw new UsageError(`The smallest bounty is ${money(CFG.BOUNTY_MIN)}.`);
    if ((await debit(scope, ctx.author.id, value)) === null) throw new UsageError("You don't have that much on you.");
    const row = await one(sql `insert into eco_bounties (scope_id, target_id, amount) values (${scope}, ${them.id}, ${value})
        on conflict (scope_id, target_id) do update set amount = eco_bounties.amount + ${value} returning amount`);
    await alert(scope, them.id, `Someone put a bounty on you${ctx.guild ? ` in ${ctx.guild.name}` : ''}. It now stands at ${coins(row.amount)} coins.`);
    return ctx.send({ tone: 'warn', title: 'Bounty posted', description: `<@${them.id}> now has ${money(row.amount)} on their head.`, footer: 'Paid to the next person who raids them successfully' });
}
async function alerts(ctx) {
    const uid = ctx.author.id;
    const list = await rows(sql `select body, seen, at from eco_alerts where user_id = ${uid} order by at desc limit 10`);
    await db.execute(sql `update eco_alerts set seen = true where user_id = ${uid} and not seen`);
    const body = list.map((r) => `${r.seen ? '' : '**New** '}${rel(r.at)} ${r.body}`).join('\n') || 'Nothing happened while you were away.';
    const payload = card({ title: 'Alerts', body, rows: [[button(cid.build(NS, 'dms', uid), 'Turn alert DMs on or off')]] });
    return ctx.send(payload);
}

/* ------------------------------------------------------------------ the crew heist */
const heists = new Map();
async function enlist(h, scope, uid, name) {
    if (h.crew.has(uid)) return "You're already in the crew.";
    if (h.crew.size >= CFG.HEIST_CREW[1]) return 'The crew is full.';
    const wait = await readyAt(scope, uid, 'heist');
    if (wait) return `You're still hot from the last heist. Ready ${rel(wait)}.`;
    if ((await debit(scope, uid, CFG.HEIST_ENTRY)) === null) return `You need ${money(CFG.HEIST_ENTRY)} on you for gear.`;
    await tryCooldown(scope, uid, 'heist', CFG.HEIST_CD);
    h.crew.set(uid, name);
    return null;
}
const heistChance = (h) => Math.max(0.05, Math.min(CFG.HEIST_MAX_CHANCE, CFG.HEIST_BASE_CHANCE + CFG.HEIST_CHANCE_PER_MEMBER * h.crew.size + (event().crime ?? 0)));
const heistCard = (h) => card({
    title: 'Heist: the central bank',
    body: `**${h.leaderName}** is putting a crew together.\nCrew (${h.crew.size}/${CFG.HEIST_CREW[1]}): ${[...h.crew.keys()].map((u) => `<@${u}>`).join(', ')}\nSuccess chance: **${pct(heistChance(h))}** (more crew, better odds)`,
    rows: [[button(cid.build(NS, 'hjoin', h.id), 'Join the crew', { style: ButtonStyle.Success }), button(cid.build(NS, 'hgo', h.id), 'Go now')]],
    footer: `Gear costs ${coins(CFG.HEIST_ENTRY)} each. Leaves ${rel(h.leaves)}.`,
});
async function heist(ctx) {
    const scope = ctx.scopeId;
    const h = { id: Math.random().toString(36).slice(2, 10), scope, leader: ctx.author.id, leaderName: nameOf(ctx.member ?? ctx.author), crew: new Map(), message: null, timer: null, leaves: new Date(Date.now() + CFG.HEIST_LOBBY_SECONDS * 1000), done: false };
    const problem = await enlist(h, scope, ctx.author.id, h.leaderName);
    if (problem) throw new UsageError(problem);
    heists.set(h.id, h);
    h.message = await ctx.send(heistCard(h));
    h.timer = setTimeout(() => void runHeist(h).catch(() => undefined), CFG.HEIST_LOBBY_SECONDS * 1000);
    h.timer.unref?.();
}
async function runHeist(h, interaction = null) {
    if (h.done) return;
    h.done = true;
    clearTimeout(h.timer);
    heists.delete(h.id);
    const edit = async (payload) => {
        if (interaction && !interaction.replied && !interaction.deferred) { await interaction.update(payload); interaction = null; return; }
        await h.message?.edit?.(payload).catch(() => undefined);
    };
    if (h.crew.size < CFG.HEIST_CREW[0]) {
        for (const uid of h.crew.keys()) { await credit(h.scope, uid, CFG.HEIST_ENTRY); await clearCooldown(h.scope, uid, 'heist'); }
        return edit(card({ title: 'Heist called off', tone: 'warn', body: `A heist needs at least ${CFG.HEIST_CREW[0]} people. Gear money refunded.` }));
    }
    await bank(h.scope, CFG.HEIST_ENTRY * h.crew.size);
    const chance = heistChance(h);
    for (const line of ['The crew slips in through the service tunnel...', 'The drill is through. The vault door is moving...']) {
        await edit(card({ title: 'Heist in progress', body: line }));
        await new Promise((r) => setTimeout(r, 2500));
    }
    if (Math.random() < chance) {
        let loot = [...h.crew.keys()].reduce((t) => t + randInt(...CFG.HEIST_LOOT_PER_MEMBER), 0);
        loot += Math.min(CFG.HEIST_TREASURY_CAP, Math.floor(Math.max(0, await treasury(h.scope)) * CFG.HEIST_TREASURY_SHARE));
        loot = Math.floor(loot * (event().crime_pay ?? 1));
        const each = Math.floor(loot / h.crew.size);
        for (const uid of h.crew.keys()) await credit(h.scope, uid, each, { earned: each });
        await bank(h.scope, -each * h.crew.size);
        return edit(card({ title: 'Heist successful', tone: 'success', body: `The crew cleared ${money(each * h.crew.size)} from the central bank.\nEach member takes ${money(each)}: ${[...h.crew.keys()].map((u) => `<@${u}>`).join(', ')}` }));
    }
    const lines = [];
    for (const uid of h.crew.keys()) {
        if (Math.random() < 0.5) {
            let fine = Math.min(CFG.HEIST_CAUGHT_FINE, await cash(h.scope, uid));
            if (fine && (await debit(h.scope, uid, fine)) !== null) await bank(h.scope, fine);
            else fine = 0;
            lines.push(`<@${uid}> was caught and fined ${money(fine)}`);
        }
        else lines.push(`<@${uid}> escaped empty-handed`);
    }
    return edit(card({ title: 'Heist failed', tone: 'danger', body: `The alarm went off.\n${lines.join('\n')}` }));
}

/* ------------------------------------------------------------------ the new casino games */
const EDGE = 0.97;
/** P(point >= x) = 0.97 / x. 1.00 means it crashed at once. */
export const crashPoint = () => Math.max(1, Math.min(1000, Math.floor(100 * EDGE / (1 - Math.random())) / 100));
export const PLINKO = {
    low: [10, 3, 1.6, 1.4, 1.1, 1, 0.5, 1, 1.1, 1.4, 1.6, 3, 10],
    medium: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
    high: [170, 24, 8.1, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 8.1, 24, 170],
};
const KENO_NUMBERS = 40, KENO_DRAWN = 10, KENO_RTP = 0.95, KENO_CAP = 500;
const comb = (n, k) => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
const kenoProb = (picks, hits) => comb(picks, hits) * comb(KENO_NUMBERS - picks, KENO_DRAWN - hits) / comb(KENO_NUMBERS, KENO_DRAWN);
/** Payouts shaped so rarer results pay more, capped, then scaled so the return to player is 95% before rounding. */
function kenoTable(picks) {
    const first = picks <= 2 ? 1 : Math.round(picks * 0.25) + 1;
    const tiers = []; for (let h = first; h <= picks; h++) tiers.push(h);
    const pays = new Map(tiers.map((h) => [h, Math.min(KENO_CAP, kenoProb(picks, h) ** -0.75)]));
    for (let round = 0; round < 20; round++) {
        const free = tiers.filter((h) => pays.get(h) < KENO_CAP);
        const fixed = tiers.filter((h) => !free.includes(h)).reduce((t, h) => t + pays.get(h) * kenoProb(picks, h), 0);
        const loose = free.reduce((t, h) => t + pays.get(h) * kenoProb(picks, h), 0);
        if (!free.length || loose <= 0) break;
        const scale = (KENO_RTP - fixed) / loose;
        for (const h of free) pays.set(h, Math.min(KENO_CAP, pays.get(h) * scale));
    }
    return new Map([...pays].map(([h, p]) => [h, Number(p.toPrecision(3))]));
}
export const KENO = new Map(Array.from({ length: 10 }, (_, i) => [i + 1, kenoTable(i + 1)]));
export const WHEEL = [...new Array(10).fill(0), 1.2, 1.2, 1.2, 1.5, 1.5, 1.5, 2, 2, 3, 4];
export const HORSES = [['Midnight Run', 0.30], ['Vault Breaker', 0.22], ['Silent Alarm', 0.18], ['Getaway', 0.14], ['Inside Job', 0.10], ['Long Shot', 0.06]];
export const raceOdds = (i) => Math.round(0.95 / HORSES[i][1] * 100) / 100;
const RANKS = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
const face = (c) => `\`${RANKS[c[0]] ?? c[0]}${SUIT[c[1]]}\``;
function deck(n = 1) {
    const d = [];
    for (let k = 0; k < n; k++) for (let r = 2; r <= 14; r++) for (const s of 'shdc') d.push([r, s]);
    for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
    return d;
}
const baccValue = (c) => (c[0] === 14 ? 1 : c[0] >= 10 ? 0 : c[0]);
export const baccTotal = (hand) => hand.reduce((t, c) => t + baccValue(c), 0) % 10;
/** Baccarat with the real third-card rules: [player, banker, 'player' | 'banker' | 'tie']. */
export function baccarat() {
    const d = deck(8);
    const player = [d.pop(), d.pop()], banker = [d.pop(), d.pop()];
    if (baccTotal(player) < 8 && baccTotal(banker) < 8) {
        let third = null;
        if (baccTotal(player) <= 5) { player.push(d.pop()); third = baccValue(player[2]); }
        const b = baccTotal(banker);
        const draw = third === null ? b <= 5
            : b <= 2 || (b === 3 && third !== 8) || (b === 4 && third >= 2 && third <= 7) || (b === 5 && third >= 4 && third <= 7) || (b === 6 && (third === 6 || third === 7));
        if (draw) banker.push(d.pop());
    }
    const p = baccTotal(player), b = baccTotal(banker);
    return [player, banker, p > b ? 'player' : b > p ? 'banker' : 'tie'];
}
export const baccReturn = (side, result) => (side === result ? { player: 2, banker: 1.95, tie: 9 }[side] : result === 'tie' ? 1 : 0);
/** Jacks or Better, 9/6. Total returned per 1 staked, so "Jacks or better" gives the bet back. */
export const POKER_PAYS = { 'Royal flush': 800, 'Straight flush': 50, 'Four of a kind': 25, 'Full house': 9, Flush: 6, Straight: 4, 'Three of a kind': 3, 'Two pair': 2, 'Jacks or better': 1 };
export function pokerHand(hand) {
    const ranks = hand.map((c) => c[0]).sort((a, b) => a - b);
    const counts = new Map();
    for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
    const shape = [...counts.values()].sort((a, b) => b - a);
    const flush = new Set(hand.map((c) => c[1])).size === 1;
    const straight = counts.size === 5 && (ranks[4] - ranks[0] === 4 || ranks.join() === '2,3,4,5,14');
    if (straight && flush) return ranks[0] === 10 ? 'Royal flush' : 'Straight flush';
    if (shape[0] === 4) return 'Four of a kind';
    if (shape[0] === 3 && shape[1] === 2) return 'Full house';
    if (flush) return 'Flush';
    if (straight) return 'Straight';
    if (shape[0] === 3) return 'Three of a kind';
    if (shape[0] === 2 && shape[1] === 2) return 'Two pair';
    if (shape[0] === 2 && [...counts].some(([r, n]) => n === 2 && r >= 11)) return 'Jacks or better';
    return 'Nothing';
}

const AMOUNT = { name: 'amount', type: 'string', required: true, description: 'How much to bet: a number, 2.5k, half or all' };
async function takeBet(scope, uid, raw) {
    const balance = await cash(scope, uid);
    let amount = parseAmount(raw, balance);
    if (amount === null) throw new UsageError('How much?', 'A number like `500` or `2.5k`, or `half` or `all`.');
    amount = Math.min(amount, CFG.MAX_BET);
    if (amount < CFG.MIN_BET) throw new UsageError(`The smallest bet is ${money(CFG.MIN_BET)}.`);
    if ((await debit(scope, uid, amount, { gambled: amount })) === null) throw new UsageError(`You only have ${money(balance)} on you.`);
    return amount;
}
function verdict(bet, payout) {
    if (payout > bet) return ['success', `Won ${money(payout)} (profit ${coins(payout - bet)})`];
    if (payout === bet) return ['warn', `Push. Your ${money(bet)} came back.`];
    if (payout > 0) return ['danger', `Got back ${money(payout)} of your ${coins(bet)}`];
    return ['danger', `Lost ${money(bet)}`];
}
/** Pays a finished round, counts a win toward the daily challenge, and builds the result card. */
async function finishRound(scope, uid, game, title, body, bet, payout) {
    const paid = await settle(scope, uid, game, bet, payout);
    const [tone, line] = verdict(bet, paid);
    const quest = paid > bet ? await noteQuest(scope, uid, 'win', String(COIN)) : '';
    return { tone, title, description: `${body}\n\n${line}${quest}`, footer: `Bet ${coins(bet)} · Wallet ${coins(await cash(scope, uid))}` };
}
const busy = new Set();

const casino = {
    limbo: {
        name: 'limbo', module: 'Economy', dmSafe: true, description: 'Pick a target multiplier; win when the roll lands on or above it',
        usage: 'gamble limbo <amount> [target]', examples: ['gamble limbo 500 2', 'gamble limbo 100 10'],
        slashOptions: [AMOUNT, { name: 'target', type: 'number', description: 'The multiplier you are aiming for, 1.01 to 1000 (higher pays more, hits less)' }],
        execute: async (ctx) => {
            const o = await options(ctx, casino.limbo.slashOptions);
            const t = Number(o.target ?? 2);
            if (!Number.isFinite(t) || t < 1.01 || t > 1000) throw new UsageError('The target is a multiplier from 1.01 to 1000.');
            const bet = await takeBet(ctx.scopeId, ctx.author.id, o.amount);
            const roll = crashPoint();
            return ctx.send(await finishRound(ctx.scopeId, ctx.author.id, 'limbo', 'Limbo', `Target **${t.toFixed(2)}×** (${(EDGE / t * 100).toFixed(1)}% chance)\nRolled **${roll.toFixed(2)}×**`, bet, roll >= t ? bet * t : 0));
        },
    },
    plinko: {
        name: 'plinko', module: 'Economy', dmSafe: true, description: 'Drop a ball through 12 rows of pegs',
        usage: 'gamble plinko <amount> [low|medium|high]', examples: ['gamble plinko 500', 'gamble plinko 100 high'],
        slashOptions: [AMOUNT, { name: 'risk', type: 'string', description: 'Higher risk: bigger edges, emptier middle', choices: ['low', 'medium', 'high'].map((v) => ({ name: v[0].toUpperCase() + v.slice(1), value: v })) }],
        execute: async (ctx) => {
            const o = await options(ctx, casino.plinko.slashOptions);
            const risk = String(o.risk ?? 'medium').toLowerCase();
            if (!PLINKO[risk]) throw new UsageError('The risk is low, medium or high.');
            const bet = await takeBet(ctx.scopeId, ctx.author.id, o.amount);
            const path = Array.from({ length: 12 }, () => (Math.random() < 0.5 ? 0 : 1));
            const slot = path.reduce((a, b) => a + b, 0), mult = PLINKO[risk][slot];
            let pos = 0;
            const lines = path.map((step, r) => { const line = ' '.repeat(12 - r) + Array.from({ length: r + 1 }, (_, j) => (j === pos ? 'O' : '.')).join(' '); pos += step; return line; });
            const slots = PLINKO[risk].map((m, j) => (j === slot ? `[${m}]` : String(m))).join(' ');
            return ctx.send(await finishRound(ctx.scopeId, ctx.author.id, 'plinko', 'Plinko', `\`\`\`\n${lines.join('\n')}\n\`\`\`\`${slots}\`\nLanded on **${mult}×** (${risk} risk)`, bet, bet * mult));
        },
    },
    keno: {
        name: 'keno', module: 'Economy', dmSafe: true, description: 'Pick up to 10 numbers from 1 to 40; 10 are drawn',
        usage: 'gamble keno <amount> [numbers… | random 6]', examples: ['gamble keno 200 random 6', 'gamble keno 200 4 8 15 16 23 40'],
        slashOptions: [AMOUNT, { name: 'numbers', type: 'string', description: "Your numbers separated by spaces, or how many to pick at random (e.g. 'random 6')" }],
        execute: async (ctx) => {
            const amount = slash(ctx) ? ctx.interaction.options.getString('amount') : ctx.args[0];
            const text = slash(ctx) ? ctx.interaction.options.getString('numbers') ?? 'random 5' : (ctx.args.slice(1).join(' ') || 'random 5');
            const words = text.replace(/,/g, ' ').toLowerCase().split(/\s+/).filter(Boolean);
            let picks;
            if (words[0] === 'random') {
                const count = words.length > 1 ? Number(words[1]) : 5;
                if (!(count >= 1 && count <= 10)) throw new UsageError('Give 1 to 10 different numbers between 1 and 40, or `random 6`.');
                picks = new Set();
                while (picks.size < count) picks.add(randInt(1, KENO_NUMBERS));
            }
            else {
                picks = new Set(words.map(Number));
                if (!(picks.size >= 1 && picks.size <= 10) || [...picks].some((n) => !Number.isInteger(n) || n < 1 || n > KENO_NUMBERS)) throw new UsageError('Give 1 to 10 different numbers between 1 and 40, or `random 6`.');
            }
            const bet = await takeBet(ctx.scopeId, ctx.author.id, amount);
            const drawn = new Set();
            while (drawn.size < KENO_DRAWN) drawn.add(randInt(1, KENO_NUMBERS));
            const hits = [...picks].filter((n) => drawn.has(n)).length;
            const cells = Array.from({ length: KENO_NUMBERS }, (_, i) => { const n = i + 1, s = String(n).padStart(2, '0'); return picks.has(n) && drawn.has(n) ? `[${s}]` : picks.has(n) ? `(${s})` : drawn.has(n) ? `*${s} ` : ` ${s} `; });
            const grid = Array.from({ length: 5 }, (_, r) => cells.slice(r * 8, r * 8 + 8).join(' ')).join('\n');
            const table = KENO.get(picks.size);
            const pays = [...table].map(([h, m]) => `${h} hits ${m}×`).join(' · ');
            return ctx.send(await finishRound(ctx.scopeId, ctx.author.id, 'keno', 'Keno', `\`\`\`\n${grid}\n\`\`\`\`[hit]\` \`(your miss)\` \`*drawn\`\n**${hits}** of your ${picks.size} numbers hit.\n-# ${pays}`, bet, bet * (table.get(hits) ?? 0)));
        },
    },
    baccarat: {
        name: 'baccarat', aliases: ['bacc'], module: 'Economy', dmSafe: true, description: 'Bet on player, banker or a tie, with the real third-card rules',
        usage: 'gamble baccarat <amount> <player|banker|tie>', examples: ['gamble baccarat 500 banker'],
        slashOptions: [AMOUNT, { name: 'side', type: 'string', required: true, description: 'Player pays 1:1, banker 0.95:1, tie 8:1', choices: ['player', 'banker', 'tie'].map((v) => ({ name: v[0].toUpperCase() + v.slice(1), value: v })) }],
        execute: async (ctx) => {
            const o = await options(ctx, casino.baccarat.slashOptions);
            const side = String(o.side ?? '').toLowerCase();
            if (!['player', 'banker', 'tie'].includes(side)) throw new UsageError('Back the player, the banker or a tie.', 'For example `gamble baccarat 500 banker`.');
            const bet = await takeBet(ctx.scopeId, ctx.author.id, o.amount);
            const [player, banker, result] = baccarat();
            const body = `**Player** ${player.map(face).join(' ')}  total **${baccTotal(player)}**\n**Banker** ${banker.map(face).join(' ')}  total **${baccTotal(banker)}**\nResult: **${result[0].toUpperCase() + result.slice(1)}**. You backed ${side}.`;
            return ctx.send(await finishRound(ctx.scopeId, ctx.author.id, 'baccarat', 'Baccarat', body, bet, bet * baccReturn(side, result)));
        },
    },
    wheel: {
        name: 'wheel', module: 'Economy', dmSafe: true, description: 'Spin the 20-segment prize wheel',
        usage: 'gamble wheel <amount>', examples: ['gamble wheel 500'], slashOptions: [AMOUNT],
        execute: async (ctx) => {
            const bet = await takeBet(ctx.scopeId, ctx.author.id, (await options(ctx, [AMOUNT])).amount);
            const spot = Math.floor(Math.random() * WHEEL.length);
            const ring = [-3, -2, -1, 0, 1, 2, 3].map((d) => WHEEL[(spot + d + WHEEL.length) % WHEEL.length]);
            const strip = ring.map((m, d) => (d === 3 ? `[${m}×]` : `${m}×`)).join('  ');
            return ctx.send(await finishRound(ctx.scopeId, ctx.author.id, 'wheel', 'Wheel', `\`${strip}\`\nLanded on **${WHEEL[spot]}×**`, bet, bet * WHEEL[spot]));
        },
    },
    race: {
        name: 'race', aliases: ['horses'], module: 'Economy', dmSafe: true, description: 'Back a horse and watch the race',
        usage: 'gamble race <amount> <horse 1-6>', examples: ['gamble race 500 1', 'gamble race 100 6'],
        slashOptions: [AMOUNT, { name: 'horse', type: 'integer', required: true, description: 'Favourites win more often, long shots pay more', choices: HORSES.map(([n], i) => ({ name: `${n} (pays ${raceOdds(i)}×)`, value: i + 1 })) }],
        execute: async (ctx) => {
            const o = await options(ctx, casino.race.slashOptions);
            const raw = String(o.horse ?? '').toLowerCase();
            const pick = HORSES.findIndex(([n], i) => String(i + 1) === raw || n.toLowerCase().startsWith(raw) && raw.length > 2);
            if (pick < 0) throw new UsageError('Which horse?', HORSES.map(([n], i) => `${i + 1}. ${n} (pays ${raceOdds(i)}×)`).join('\n'));
            const bet = await takeBet(ctx.scopeId, ctx.author.id, o.amount);
            const winner = HORSES.indexOf(pickWeighted(HORSES, (h) => h[1]));
            const final = HORSES.map((_, i) => (i === winner ? 20 : randInt(13, 19)));
            const frames = [0.3, 0.6, 0.85].map((share) => final.map((f) => Math.max(0, Math.min(19, Math.floor(f * share + (Math.random() * 3 - 1.5)))))).concat([final]);
            const track = (pos) => '```\n' + HORSES.map(([n], i) => `${i === pick ? '>' : ' '}${n.padEnd(14)}|${'-'.repeat(pos[i])}#${' '.repeat(20 - pos[i])}|`).join('\n') + '\n```';
            const sent = await ctx.send({ title: 'Race', description: `They're off!\n${track(frames[0])}` });
            for (const frame of frames.slice(1, -1)) {
                await new Promise((r) => setTimeout(r, 1300));
                await sent?.edit?.({ embeds: [ctx.embed({ title: 'Race', description: `They're off!\n${track(frame)}` })] }).catch(() => undefined);
            }
            await new Promise((r) => setTimeout(r, 1300));
            const result = await finishRound(ctx.scopeId, ctx.author.id, 'race', 'Race', `${track(final)}\n**${HORSES[winner][0]}** wins. You backed ${HORSES[pick][0]}.`, bet, winner === pick ? bet * raceOdds(pick) : 0);
            return sent?.edit ? sent.edit({ embeds: [ctx.embed(result)] }) : ctx.send(result);
        },
    },
    videopoker: {
        name: 'videopoker', aliases: ['vp', 'draw'], module: 'Economy', dmSafe: true, description: 'Five-card draw video poker, jacks or better: hold what you like, then draw',
        usage: 'gamble videopoker <amount>', examples: ['gamble videopoker 500'], slashOptions: [AMOUNT],
        execute: async (ctx) => {
            const key = `${ctx.scopeId}:${ctx.author.id}`;
            if (busy.has(key)) throw new UsageError('Finish the hand you are already playing first.');
            const bet = await takeBet(ctx.scopeId, ctx.author.id, (await options(ctx, [AMOUNT])).amount);
            const g = { id: Math.random().toString(36).slice(2, 10), key, scope: ctx.scopeId, uid: ctx.author.id, bet, deck: deck(), held: [false, false, false, false, false], done: false, message: null, timer: null };
            g.hand = [g.deck.pop(), g.deck.pop(), g.deck.pop(), g.deck.pop(), g.deck.pop()];
            busy.add(key);
            hands.set(g.id, g);
            g.message = await ctx.send(pokerCard(g));
            g.timer = setTimeout(() => void drawPoker(g).catch(() => undefined), 90_000); // an idle hand draws with what it holds
            g.timer.unref?.();
        },
    },
    duel: {
        name: 'duel', module: 'Economy', description: 'Challenge someone to a winner-takes-all roll',
        usage: 'gamble duel <@user> <amount>', examples: ['gamble duel @friend 500'],
        slashOptions: [{ name: 'user', type: 'user', required: true, description: 'Who to challenge' }, AMOUNT],
        execute: async (ctx) => {
            const them = await target(ctx);
            const key = `${ctx.scopeId}:${ctx.author.id}`;
            if (busy.has(key)) throw new UsageError('You already have a duel waiting.');
            const bet = await takeBet(ctx.scopeId, ctx.author.id, (await options(ctx, casino.duel.slashOptions)).amount);
            const d = { id: Math.random().toString(36).slice(2, 10), key, scope: ctx.scopeId, from: { id: ctx.author.id, name: nameOf(ctx.member ?? ctx.author) }, to: them, bet, done: false, message: null, timer: null };
            busy.add(key);
            duels.set(d.id, d);
            d.message = await ctx.send(card({
                title: 'Duel', body: `<@${d.from.id}> challenges <@${them.id}> for ${money(bet)} each.\nThe higher roll takes the pot.`,
                rows: [[button(cid.build(NS, 'dyes', d.id), 'Accept', { style: ButtonStyle.Success }), button(cid.build(NS, 'dno', d.id), 'Decline', { style: ButtonStyle.Danger })]],
                footer: `${pct(CFG.RAKE)} of the pot goes to the central bank. Expires in 60 seconds.`,
            }));
            d.timer = setTimeout(() => void endDuel(d, null, false).catch(() => undefined), 60_000);
            d.timer.unref?.();
        },
    },
};
const hands = new Map();
function pokerCard(g, result = null) {
    const cards = g.hand.map(face).join('  ');
    const pays = Object.entries(POKER_PAYS).map(([n, m]) => `${n} ${m}×`).join(' · ');
    if (result) return card({ ...result, body: result.description, footer: `${result.footer} · ${pays}` });
    return card({
        title: 'Video poker',
        body: `${cards}\nRight now: **${pokerHand(g.hand)}**. Choose the cards to hold, then draw.`,
        rows: [g.hand.map((c, n) => button(cid.build(NS, 'vph', g.id, n), `${g.held[n] ? 'Held' : 'Hold'} ${RANKS[c[0]] ?? c[0]}${SUIT[c[1]]}`, { style: g.held[n] ? ButtonStyle.Primary : ButtonStyle.Secondary })),
            [button(cid.build(NS, 'vpd', g.id), 'Draw', { style: ButtonStyle.Success })]],
        footer: `Bet ${coins(g.bet)} · ${pays}`,
    });
}
async function drawPoker(g, interaction = null) {
    if (g.done) return;
    g.done = true;
    clearTimeout(g.timer);
    hands.delete(g.id);
    busy.delete(g.key);
    g.hand = g.hand.map((c, n) => (g.held[n] ? c : g.deck.pop()));
    const name = pokerHand(g.hand);
    const mult = POKER_PAYS[name] ?? 0;
    const result = await finishRound(g.scope, g.uid, 'videopoker', 'Video poker', `${g.hand.map(face).join('  ')}\n**${name}**${mult ? `, which returns ${mult}× your bet` : ''}`, g.bet, g.bet * mult);
    const payload = pokerCard(g, result);
    if (interaction) return interaction.update(payload);
    return g.message?.edit?.(payload).catch(() => undefined);
}
const duels = new Map();
async function endDuel(d, interaction, accepted) {
    if (d.done) return;
    d.done = true;
    clearTimeout(d.timer);
    duels.delete(d.id);
    busy.delete(d.key);
    const send = (payload) => (interaction ? interaction.update(payload) : d.message?.edit?.(payload).catch(() => undefined));
    if (!accepted) {
        await credit(d.scope, d.from.id, d.bet);
        return send(card({ title: 'Duel', tone: 'warn', body: `${d.to.name} didn't take the duel. Your ${money(d.bet)} is back.` }));
    }
    let a = 0, b = 0;
    while (a === b) { a = randInt(1, 100); b = randInt(1, 100); }
    const [winner, loser] = a > b ? [d.from, d.to] : [d.to, d.from];
    const prize = Math.floor(d.bet * 2 * (1 - CFG.RAKE));
    await credit(d.scope, winner.id, prize, { earned: prize - d.bet });
    await bank(d.scope, d.bet * 2 - prize);
    for (const m of [winner, loser]) await db.execute(sql `insert into eco_gamelog (scope_id, user_id, game, bet, payout) values (${d.scope}, ${m.id}, 'duel', ${d.bet}, ${m === winner ? prize : 0})`);
    return send(card({ title: 'Duel', tone: 'success', body: `<@${d.from.id}> rolled **${a}**\n<@${d.to.id}> rolled **${b}**\n\n<@${winner.id}> takes ${money(prize)}.` }));
}

/* ------------------------------------------------------------------ the world */
export const worldCmd = {
    name: 'world', module: 'Economy', description: "The world event, this server's central bank and the last day's numbers",
    execute: async (ctx) => {
        const scope = ctx.scopeId, e = event();
        const day = await one(sql `select coalesce(sum(bet), 0) as bet, coalesce(sum(payout), 0) as paid, count(*) as rounds, count(distinct user_id) as players from eco_gamelog where scope_id = ${scope} and at > now() - interval '24 hours'`);
        const big = await one(sql `select user_id, game, payout - bet as profit from eco_gamelog where scope_id = ${scope} and at > now() - interval '24 hours' order by payout - bet desc limit 1`);
        const raids = await one(sql `select count(*) as n, coalesce(sum(amount), 0) as taken from eco_raids where scope_id = ${scope} and at > now() - interval '24 hours'`);
        const bounty = await one(sql `select coalesce(sum(amount), 0) as total from eco_bounties where scope_id = ${scope}`);
        const lines = [
            `**${e.name}**: ${e.desc} Ends ${rel(e.until)}.`,
            '',
            `**Casino, last 24 hours**: ${money(day.bet)} bet over ${coins(day.rounds)} rounds by ${coins(day.players)} players, ${coins(day.paid)} paid back`,
            ...(big && Number(big.profit) > 0 ? [`Biggest win: <@${big.user_id}> made ${money(big.profit)} on ${big.game}`] : []),
            `**Raids, last 24 hours**: ${coins(raids.n)} tries, ${money(raids.taken)} stolen · open bounties ${money(bounty.total)}`,
            `**Central bank**: ${money(await treasury(scope))}`,
        ];
        return ctx.send({ title: 'World economy', description: lines.join('\n'), footer: `A new world event every ${CFG.EVENT_HOURS} hours · casino losses, fines and fees fill the central bank; heists empty it` });
    },
};

/* ------------------------------------------------------------------ /earn */
export const earnExtras = {
    hourly: { name: 'hourly', module: 'Economy', dmSafe: true, description: 'Claim your hourly reward; claims close together build a streak bonus', execute: (ctx) => single(ctx, 'hourly', 'Hourly reward') },
    crate: { name: 'crate', aliases: ['supply'], module: 'Economy', dmSafe: true, description: 'Open the free supply crate that lands every 30 minutes', execute: (ctx) => single(ctx, 'crate', 'Supply crate') },
    stash: {
        name: 'stash', module: 'Economy', dmSafe: true, description: 'Collect what your stash earned while you were away, or upgrade it',
        usage: 'stash [upgrade]', slashOptions: STASH_OPTIONS,
        execute: async (ctx) => (String((await options(ctx, STASH_OPTIONS)).action ?? '').toLowerCase() === 'upgrade' ? upgradeStash(ctx) : single(ctx, 'stash', 'Stash')),
    },
    raid: { name: 'raid', module: 'Economy', description: "Raid someone's unclaimed stash. Fail and you pay them damages", usage: 'raid <@user>', slashOptions: [{ name: 'user', type: 'user', required: true, description: 'Whose stash to hit' }], execute: raid },
    revenge: { name: 'revenge', module: 'Economy', description: 'Hit back at the last person who raided you, with the odds on your side', execute: revenge },
    shield: { name: 'shield', module: 'Economy', description: `Block every raid on your stash for ${CFG.SHIELD_HOURS} hours`, execute: shield },
    wanted: { name: 'wanted', aliases: ['bounties'], module: 'Economy', description: 'Put a price on someone, or see the most wanted list', usage: 'wanted [@user] [amount]', slashOptions: WANTED_OPTIONS, execute: wanted },
    heist: { name: 'heist', module: 'Economy', description: 'Gather a crew and hit the central bank', execute: heist },
    alerts: { name: 'alerts', module: 'Economy', dmSafe: true, description: 'What happened to your stash while you were away', execute: alerts },
};
export const casinoExtras = Object.values(casino);

/* ------------------------------------------------------------------ buttons */
export function registerMore(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, id, arg]) {
            const uid = interaction.user.id, scope = scopeOf(interaction);
            if (action === 'claimall' || action === 'remind' || action === 'dms') {
                if (uid !== id) return whisper(interaction, 'These buttons are for the person who asked.');
                if (action === 'dms') {
                    const row = await one(sql `insert into eco_prefs (user_id, dm) values (${uid}, false) on conflict (user_id) do update set dm = not eco_prefs.dm returning dm`);
                    return whisper(interaction, `Alert DMs are now ${row.dm ? 'on' : 'off'}.`);
                }
                if (action === 'claimall') {
                    const got = [];
                    for (const fn of Object.values(CLAIMS)) { const r = await fn(scope, uid); if (r.ok) got.push(r.line); }
                    return whisper(interaction, got.length ? `${got.join('\n')}\n-# Wallet: ${coins(await cash(scope, uid))}` : 'Nothing is ready yet.');
                }
                const waits = [];
                for (const key of ['hourly', 'crate']) { const at = await readyAt(scope, uid, key); if (at) waits.push([key, at]); }
                const full = stashFullAt(await stashRow(scope, uid));
                if (full > new Date()) waits.push(['stash', full]);
                for (const [key, at] of waits) await remind(scope, uid, key, at);
                return whisper(interaction, waits.length ? `I'll DM you as each one is ready: ${waits.map(([k, at]) => `${k} ${rel(at)}`).join(', ')}.` : 'Everything is already ready.');
            }
            if (action === 'hjoin' || action === 'hgo') {
                const h = heists.get(id);
                if (!h) return whisper(interaction, 'This heist has already left.');
                if (action === 'hgo') {
                    if (uid !== h.leader) return whisper(interaction, 'Only the crew leader can go early.');
                    return runHeist(h, interaction);
                }
                const problem = await enlist(h, h.scope, uid, interaction.member?.displayName ?? interaction.user.globalName ?? interaction.user.username);
                if (problem) return whisper(interaction, problem);
                return interaction.update(heistCard(h));
            }
            if (action === 'vph' || action === 'vpd') {
                const g = hands.get(id);
                if (!g) return whisper(interaction, 'This hand is over.');
                if (uid !== g.uid) return whisper(interaction, "This is someone else's hand. Start your own with `/gamble videopoker`.");
                if (action === 'vpd') return drawPoker(g, interaction);
                g.held[Number(arg)] = !g.held[Number(arg)];
                return interaction.update(pokerCard(g));
            }
            if (action === 'dyes' || action === 'dno') {
                const d = duels.get(id);
                if (!d) return whisper(interaction, 'This duel is over.');
                if (action === 'dno') {
                    if (uid !== d.to.id && uid !== d.from.id) return whisper(interaction, "This isn't your duel.");
                    return endDuel(d, interaction, false);
                }
                if (uid !== d.to.id) return whisper(interaction, `This duel is for ${d.to.name}.`);
                if ((await debit(d.scope, uid, d.bet, { gambled: d.bet })) === null) return whisper(interaction, `You need ${money(d.bet)} on you to accept.`);
                return endDuel(d, interaction, true);
            }
        },
    });
}
/** `,raid` and the rest, as typed: the commands live under `earn` and `gamble`. */
addShortcuts({
    hourly: 'earn hourly', crate: 'earn crate', supply: 'earn crate', stash: 'earn stash',
    raid: 'earn raid', revenge: 'earn revenge', shield: 'earn shield', wanted: 'earn wanted', bounties: 'earn wanted', heist: 'earn heist', alerts: 'earn alerts',
    limbo: 'gamble limbo', plinko: 'gamble plinko', keno: 'gamble keno', baccarat: 'gamble baccarat', wheel: 'gamble wheel',
    race: 'gamble race', videopoker: 'gamble videopoker', vp: 'gamble videopoker', duel: 'gamble duel',
});
export { humanDuration };
