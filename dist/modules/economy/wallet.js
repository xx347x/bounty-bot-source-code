/**
 * The wallet, for code outside the economy command files (the arcade, the extra economy in ./more.js).
 * Same table and the same rules as commands/games.js (`row`, `adjust`), written here so nothing has to
 * import a command file and risk a load-order cycle.
 *
 *   cash(scope, user)                       the wallet, 0 for someone with no row yet
 *   credit(scope, user, amount, { earned }) adds coins; returns the new wallet
 *   debit(scope, user, amount, { gambled }) takes coins only when they are there; the new wallet, or null
 */
import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { lazyEmoji } from '../../core/emoji.js';
import { MOST } from './shared.js';

const COIN = lazyEmoji('coin');
export const money = (n) => `${COIN} **${Math.round(Number(n) || 0).toLocaleString('en-GB')}**`;
export const coins = (n) => Math.round(Number(n) || 0).toLocaleString('en-GB');
const mine = (scope, user) => and(eq(schema.economyUsers.guildId, scope), eq(schema.economyUsers.userId, user));
async function ensure(scope, user) {
    await db.insert(schema.economyUsers).values({ guildId: scope, userId: user }).onConflictDoNothing();
}
export async function cash(scope, user) {
    const [found] = await db.select({ wallet: schema.economyUsers.wallet }).from(schema.economyUsers).where(mine(scope, user)).limit(1);
    return found?.wallet ?? 0;
}
export async function credit(scope, user, amount, { earned = 0 } = {}) {
    amount = Math.max(0, Math.floor(amount));
    await ensure(scope, user);
    const [after] = await db.update(schema.economyUsers).set({
        wallet: sql `least(${schema.economyUsers.wallet} + ${amount}, ${MOST})`,
        totalEarned: sql `least(${schema.economyUsers.totalEarned} + ${Math.max(0, Math.floor(earned))}, ${MOST})`,
        updatedAt: new Date(),
    }).where(mine(scope, user)).returning({ wallet: schema.economyUsers.wallet });
    return after?.wallet ?? 0;
}
export async function debit(scope, user, amount, { gambled = 0 } = {}) {
    amount = Math.max(0, Math.floor(amount));
    if (!amount) return cash(scope, user);
    await ensure(scope, user);
    const [after] = await db.update(schema.economyUsers).set({
        wallet: sql `${schema.economyUsers.wallet} - ${amount}`,
        totalGambled: sql `least(${schema.economyUsers.totalGambled} + ${Math.max(0, Math.floor(gambled))}, ${MOST})`,
        updatedAt: new Date(),
    }).where(and(mine(scope, user), sql `${schema.economyUsers.wallet} >= ${amount}`)).returning({ wallet: schema.economyUsers.wallet });
    return after ? after.wallet : null;
}
/** '250', '1.5k', '2m', 'all', 'half', '25%' → a whole number, or null when it cannot be read. */
export function parseAmount(raw, balance) {
    let s = String(raw ?? '').trim().toLowerCase().replace(/[,_$\s]/g, '');
    if (!s) return null;
    if (s === 'all' || s === 'max') return balance;
    if (s === 'half') return Math.floor(balance / 2);
    if (s.endsWith('%')) { const p = Number(s.slice(0, -1)); return Number.isFinite(p) ? Math.floor(balance * p / 100) : null; }
    const mult = { k: 1_000, m: 1_000_000, b: 1_000_000_000 }[s.slice(-1)] ?? 1;
    if (mult !== 1) s = s.slice(0, -1);
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n * mult) : null;
}
