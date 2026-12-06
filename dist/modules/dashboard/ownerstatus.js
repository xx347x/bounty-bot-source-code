/**
 * Whether bounty's owner is online, for the "about hesis" card on rival.cx's homepage (2026-11-23).
 * The site draws Discord's status dot beside his picture only from this answer, never a made-up one.
 *
 * The bot keeps no presences in memory (PresenceManager: 0), so this asks the gateway about that one
 * person in the bounty server, at most once a minute, and remembers the answer. Only the status word
 * goes out: online, idle, dnd or offline (Discord reports invisible as offline), or null when it
 * could not be read.
 */
import { homeGuildId } from '../../core/gate.js';
import { logger } from '../../core/logger.js';

export const SITE_OWNER_ID = process.env.SITE_OWNER_ID && /^\d{17,20}$/.test(process.env.SITE_OWNER_ID) ? process.env.SITE_OWNER_ID : '1502542760731869235';
/** Gateway opcode 8, Request Guild Members. */
const REQUEST_GUILD_MEMBERS = 8;
const EVERY = 60_000;
const WAIT = 4_000;
let last = { at: 0, status: null };
let asking = null;

function ask(client) {
    return new Promise((done) => {
        void (async () => {
            const id = await homeGuildId(client);
            const guild = id ? client.guilds.cache.get(id) : null;
            if (!guild)
                return done(null);
            const nonce = `own${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
            let timer;
            const onRaw = (packet) => {
                if (packet?.t !== 'GUILD_MEMBERS_CHUNK' || packet.d?.nonce !== nonce)
                    return;
                clearTimeout(timer);
                client.off('raw', onRaw);
                const here = (packet.d.members ?? []).some((m) => m.user?.id === SITE_OWNER_ID);
                const presence = (packet.d.presences ?? []).find((p) => p.user?.id === SITE_OWNER_ID);
                // In the server with no presence in the answer means offline (or invisible).
                done(presence?.status ?? (here ? 'offline' : null));
            };
            timer = setTimeout(() => { client.off('raw', onRaw); done(null); }, WAIT);
            timer.unref?.();
            client.on('raw', onRaw);
            try {
                guild.shard.send({ op: REQUEST_GUILD_MEMBERS, d: { guild_id: guild.id, user_ids: [SITE_OWNER_ID], presences: true, nonce } });
            }
            catch (err) {
                clearTimeout(timer);
                client.off('raw', onRaw);
                logger.warn({ err: err?.message }, 'owner status: could not ask the gateway');
                done(null);
            }
        })();
    });
}

/** { status } — remembered for a minute; a failed read keeps the last good answer for five minutes. */
export async function ownerStatus(client) {
    if (Date.now() - last.at < EVERY)
        return { status: last.status };
    asking ??= ask(client).then((status) => {
        if (status || Date.now() - last.at > 5 * EVERY)
            last = { at: Date.now(), status: ['online', 'idle', 'dnd', 'offline'].includes(status) ? status : null };
        else
            last = { ...last, at: Date.now() - EVERY + 15_000 };
        return last;
    }).finally(() => { asking = null; });
    return { status: (await asking).status };
}
