/**
 * Who people are on bounty's bounty-wide leaderboards (2026-11-28): the name and avatar shown next to a score on the
 * leaderboard pictures (core/leaderboardimg.js) and on rival.cx/leaderboards, kept in `player_profiles`.
 *
 * A profile is written when someone does something that puts them on a board (a joke-meter roll, an arcade game) and
 * at most once an hour per person unless their name or avatar changed, so it costs nothing to call often.
 * `hidden` takes someone off every board, the pictures and the website alike (`/games privacy`).
 */
import { sql } from 'drizzle-orm';
import { logger } from './logger.js';
import { db } from '../db/index.js';

const written = new Map(); // user id → { key, at }

/** The name a leaderboard shows: their display name (not a server nickname, the boards span every server). */
export const profileName = (user) => String(user?.globalName ?? user?.username ?? 'someone').slice(0, 64);
/** Their avatar at 128 px, a still picture. */
export const profileAvatar = (user) => {
    try {
        return user?.displayAvatarURL?.({ extension: 'png', size: 128, forceStatic: true }) ?? null;
    }
    catch {
        return null;
    }
};

/** Notes who `user` is for the boards. Never throws, never waits on the database for long. */
export async function noteProfile(user) {
    if (!user?.id || user.bot)
        return;
    const name = profileName(user);
    const avatar = profileAvatar(user);
    const key = `${name}\n${avatar ?? ''}`;
    const last = written.get(user.id);
    if (last && last.key === key && Date.now() - last.at < 3_600_000)
        return;
    written.set(user.id, { key, at: Date.now() });
    if (written.size > 20_000)
        written.delete(written.keys().next().value);
    await db.execute(sql `insert into player_profiles (user_id, name, avatar, updated_at) values (${user.id}, ${name}, ${avatar}, now())
        on conflict (user_id) do update set name = excluded.name, avatar = excluded.avatar, updated_at = now()`)
        .catch((err) => logger.warn({ err: String(err?.message ?? err) }, 'profile not saved'));
}

/** Takes someone off (or puts them back on) every bounty-wide board. */
export async function setHidden(user, hidden) {
    await noteProfile(user);
    await db.execute(sql `insert into player_profiles (user_id, name, avatar, hidden) values (${user.id}, ${profileName(user)}, ${profileAvatar(user)}, ${hidden})
        on conflict (user_id) do update set hidden = excluded.hidden`);
}
export async function isHidden(userId) {
    const { rows } = await db.execute(sql `select hidden from player_profiles where user_id = ${userId}`).catch(() => ({ rows: [] }));
    return Boolean(rows[0]?.hidden);
}

/**
 * Fills in missing names and avatars for board rows (`{ user_id, name, avatar }`) from Discord, for people who
 * were on a board before profiles were kept, and saves them. At most `limit` look-ups.
 */
export async function fillProfiles(client, rows, limit = 12) {
    let asked = 0;
    for (const row of rows) {
        if (row.name && row.avatar)
            continue;
        if (asked++ >= limit || !client?.users)
            break;
        const user = client.users.cache.get(row.user_id) ?? await client.users.fetch(row.user_id).catch(() => null);
        if (!user)
            continue;
        row.name ||= profileName(user);
        row.avatar ||= profileAvatar(user);
        void noteProfile(user);
    }
    return rows;
}
