/**
 * Updating everyone in a server at once (modules/roverify), like RoWifi's update-all: every member, or everyone with
 * one role. One run per server at a time, three runs an hour. It goes one person at a time and waits between the
 * ones it changes, so Discord's and Roblox's rate limits are never hit; a big server takes a while, and the card
 * shows how far it got. Anyone with Manage Server can stop it.
 */
import { consume } from '../../core/cache.js';
import { logger } from '../../core/logger.js';
import { accountsForMany } from './links.js';
import { applyUpdate, loadSettings, logTo, planUpdate } from './update.js';

const running = new Map(); // guildId → job
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const jobOf = (guildId) => running.get(guildId) ?? null;
export const MAX_MEMBERS = 25_000;

/**
 * Starts a run. Returns the job: { total, done, linked, changed, kicked, failed, stopped, finished, startedAt, roleId,
 * by }. `onProgress(job)` is called every few seconds and once at the end. Throws a plain Error with a sentence
 * when a run can't start.
 */
export async function startUpdateAll(guild, { roleId = null, by, onProgress = () => undefined } = {}) {
    if (running.has(guild.id))
        throw new Error('An update of everyone is already running here. Stop it first, or wait for it to finish.');
    const { limited, retryAfterMs } = await consume(`bounty:rv:updall:${guild.id}`, 3, 60 * 60_000);
    if (limited)
        throw new Error(`Everyone can be updated three times an hour. Try again in ${Math.ceil(retryAfterMs / 60_000)} minutes.`);
    const settings = await loadSettings(guild.id);
    const job = { total: 0, done: 0, linked: 0, changed: 0, kicked: 0, failed: 0, stopped: false, finished: false, startedAt: Date.now(), roleId, by };
    running.set(guild.id, job);
    void (async () => {
        let ticker = null;
        try {
            const members = await guild.members.fetch({ time: 120_000 }).catch(() => guild.members.cache);
            const list = [...members.values()].filter((m) => !m.user.bot && (!roleId || m.roles.cache.has(roleId))).slice(0, MAX_MEMBERS);
            job.total = list.length;
            const accounts = await accountsForMany(guild.id, list.map((m) => m.id));
            job.linked = list.filter((m) => accounts.has(m.id)).length;
            ticker = setInterval(() => { void Promise.resolve(onProgress(job)).catch(() => undefined); }, 6000);
            for (const member of list) {
                if (job.stopped)
                    break;
                const account = accounts.get(member.id) ?? null;
                try {
                    let plan = await planUpdate(guild, member, { settings, account }).catch(async (err) => {
                        // Roblox said slow down: wait, then try this person once more.
                        if (!/busy|did not answer/i.test(err?.message ?? ''))
                            throw err;
                        await sleep(30_000);
                        return planUpdate(guild, member, { settings, account });
                    });
                    const nick = plan.nickname;
                    const renames = Boolean(nick.value && !nick.blocked && nick.value !== (member.nickname ?? member.user.globalName ?? member.user.username));
                    const busy = !plan.skip && (plan.add.some((id) => !plan.blocked.includes(id)) || plan.remove.some((id) => !plan.blocked.includes(id)) || renames || plan.punish);
                    if (busy) {
                        const done = await applyUpdate(guild, member, plan, 'bounty: Roblox update-all');
                        if (done.added.length || done.removed.length || done.renamed)
                            job.changed++;
                        if (done.punished)
                            job.kicked++;
                        if (done.failed.length)
                            job.failed++;
                        await sleep(900);
                    }
                    else if (account)
                        await sleep(150);
                    plan = null;
                }
                catch (err) {
                    job.failed++;
                    logger.debug({ err: err?.message, guild: guild.id, member: member.id }, 'roverify: update-all member failed');
                }
                job.done++;
            }
        }
        catch (err) {
            job.error = err?.message ?? 'unknown error';
            logger.warn({ err: job.error, guild: guild.id }, 'roverify: update-all failed');
        }
        finally {
            if (ticker)
                clearInterval(ticker);
            job.finished = true;
            running.delete(guild.id);
            await Promise.resolve(onProgress(job)).catch(() => undefined);
            void logTo(guild, `🔄 ${job.stopped ? 'Update-all stopped' : 'Update-all finished'}${by ? ` (started by <@${by}>)` : ''}: ${job.done} of ${job.total} members checked, ${job.changed} changed${job.kicked ? `, ${job.kicked} removed by the deny list` : ''}${job.failed ? `, ${job.failed} couldn't be updated` : ''}.`);
        }
    })();
    return job;
}

/** Stops a run after the person it is on. Returns whether one was running. */
export function stopUpdateAll(guildId) {
    const job = running.get(guildId);
    if (!job)
        return false;
    job.stopped = true;
    return true;
}
