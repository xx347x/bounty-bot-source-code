/**
 * Members-only gate (off by default): when on, nobody can use bounty unless they are in the
 * bounty server, discord.gg/rivalbot. It applies everywhere a command can run:
 * other servers, DMs, and user-installed use.
 *
 *   - Slash commands answer with a hidden message only the person who ran it sees.
 *   - Typed commands cannot be hidden (Discord has no such thing for a normal
 *     message), so they get a short reply that deletes itself.
 *
 * OFF since 2026-11-23 (hesis). Switch it back on with `MEMBERS_GATE=on` in .env (the old MEMBERS_ONLY
 * line is ignored, whatever it says). Override the home server with
 * `HOME_GUILD_ID` (otherwise it is looked up from the invite code once, at first use).
 *
 * The bot has to be in the home server to see who is in it. If it is not, or
 * Discord cannot be asked, the gate lets people through (and logs loudly) rather
 * than locking everybody out, you included.
 */
import { logger } from './logger.js';

export const GATE_INVITE_CODE = 'rivalbot';
export const GATE_INVITE_URL = 'https://discord.gg/rivalbot';
export const GATE_MESSAGE = 'rival is a premium bot, you must be in the discord server to use it';
export const gateText = () => `${GATE_MESSAGE}\n${GATE_INVITE_URL}`;

// Off. The old switch, MEMBERS_ONLY, is no longer read at all (2026-11-23, hesis: "idk how, just do it
// yourself"): he could not check the bot's .env for a leftover MEMBERS_ONLY=true line, so no line there can
// turn the rule on any more. It only comes back with the new name, MEMBERS_GATE=on.
const enabled = () => /^(1|true|on|yes)$/i.test(process.env.MEMBERS_GATE ?? '');
let homeId = /^\d{17,20}$/.test(process.env.HOME_GUILD_ID ?? '') ? process.env.HOME_GUILD_ID : null;
let lookup = null;
let warnedAt = 0;
const warn = (msg, extra) => {
    // Once every 10 minutes, so a misconfiguration is loud but not a flood.
    if (Date.now() - warnedAt > 600_000) {
        warnedAt = Date.now();
        logger.error(extra ?? {}, msg);
    }
};
/** user id -> expiry of a recent "yes, they are in the server". */
const members = new Map();
const MEMBER_TTL = 10 * 60_000;
/** user id -> expiry of a recent "no, they are not": so someone outside the server costs Discord one question a minute, not one per command. */
const strangers = new Map();
const STRANGER_TTL = 60_000;

/**
 * Everyone in the home server, kept in memory, so the check is a lookup and nobody waits on Discord.
 *
 * Before (until 2026-11-23) every person's check was a request to Discord: the bot keeps only 200 members
 * of a server in its cache, so almost nobody was found there, and the answer was remembered for ten minutes
 * at most (never, for someone not in the server). Developers skip the check, so the bot answered them at once
 * while everyone else queued behind those requests; as more people used the bot the queue grew until slash
 * commands ran out of their three seconds. Now the list is read once through the gateway, kept right by the
 * join and leave events, and read again every six hours in case an event was missed.
 */
let roster = null;
let rosterAt = 0;
let rosterLoading = null;
let watching = false;
const ROSTER_EVERY = 6 * 3600_000;

function watch(client) {
    if (watching)
        return;
    watching = true;
    client.on('guildMemberAdd', (member) => { if (member.guild.id === homeId) { roster?.add(member.id); strangers.delete(member.id); } });
    client.on('guildMemberRemove', (member) => { if (member.guild.id === homeId) { roster?.delete(member.id); members.delete(member.id); } });
}
function loadRoster(client, guild) {
    if (rosterLoading)
        return rosterLoading;
    watch(client);
    rosterLoading = guild.members.fetch({ time: 120_000 })
        .then((all) => { roster = new Set(all.keys()); rosterAt = Date.now(); logger.info({ members: roster.size }, 'members-only: home server list loaded'); })
        .catch((err) => { warn('members-only: could not load the home server list, checking people one at a time', { err: err?.message }); })
        .finally(() => { rosterLoading = null; });
    return rosterLoading;
}
/** For tests and for the status of the gate. */
export const gateState = () => ({ enabled: enabled(), loaded: Boolean(roster), members: roster?.size ?? 0, loadedAt: rosterAt });

/** The home server's id (from HOME_GUILD_ID, or looked up once from the invite). */
export async function homeGuildId(client) {
    if (homeId)
        return homeId;
    lookup ??= client.fetchInvite(GATE_INVITE_CODE)
        .then((invite) => { homeId = invite.guild?.id ?? null; return homeId; })
        .catch((err) => { lookup = null; warn('members-only: could not read discord.gg/rivalbot, set HOME_GUILD_ID in .env', { err: err?.message }); return null; });
    return lookup;
}

/** Someone was just added to the home server (the website's login switch): let them in straight away. */
export function noteMember(userId) {
    members.set(userId, Date.now() + MEMBER_TTL);
}
/** How long a command may wait on Discord for one person's check before they are simply let through. */
const CHECK_PATIENCE = 2000;

/** True when this person may use the bot. Never throws, and never keeps a command waiting more than two seconds. */
export async function mayUseBounty(client, userId) {
    if (!enabled() || client.isDeveloper?.(userId))
        return true;
    if (roster?.has(userId) || (members.get(userId) ?? 0) > Date.now())
        return true;
    if ((strangers.get(userId) ?? 0) > Date.now())
        return false;
    const id = await homeGuildId(client);
    const guild = id ? client.guilds.cache.get(id) : null;
    if (!guild) {
        warn('members-only: rival is not in the home server, so nobody can be checked. Letting everyone through. Add the bot to the rival server or set HOME_GUILD_ID.');
        return true;
    }
    // The whole list, once, and again every six hours. Nobody waits for it: until it is in, people are asked about one at a time.
    if (!roster || Date.now() - rosterAt > ROSTER_EVERY)
        void loadRoster(client, guild);
    // Not on the list (or no list yet): ask Discord about this one person, in case a join was missed.
    const asked = guild.members.fetch({ user: userId, force: false })
        .then(() => { members.set(userId, Date.now() + MEMBER_TTL); roster?.add(userId); return true; })
        .catch((err) => {
            // 10007 = Unknown Member: they are not in the server. Anything else is Discord having a bad moment.
            if (err?.code === 10007) {
                strangers.set(userId, Date.now() + STRANGER_TTL);
                if (strangers.size > 20_000)
                    for (const [key, until] of strangers) if (until < Date.now()) strangers.delete(key);
                return false;
            }
            warn('members-only: could not check membership, letting people through', { err: err?.message });
            return true;
        });
    // If Discord is slow to answer, the person is let through this once rather than left without a reply.
    let timer;
    const patience = new Promise((done) => { timer = setTimeout(() => done(true), CHECK_PATIENCE); timer.unref?.(); });
    return Promise.race([asked, patience]).finally(() => clearTimeout(timer));
}
