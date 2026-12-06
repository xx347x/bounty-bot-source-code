/**
 * The bot's Discord username. hesis renamed bounty to rival on 2026-12-04, so on every start the bot checks its own
 * username and, if it is not NAME, changes it (PATCH /users/@me, the same as renaming it in the Developer Portal).
 * Discord allows two username changes an hour: a refusal is logged and tried again on the next start. Set
 * BOT_USERNAME in .env to use another name, or BOT_USERNAME=off to leave the name alone.
 *
 * Until Discord lets the username change (hesis, 2026-12-05: "can't you change the bot's username or display name
 * yourself"), rival gives itself the nickname NAME in every server where it has no nickname of its own or one that
 * still says bounty, so it already shows as rival in member lists and chat. A nickname a server chose is left alone.
 * Once the username is NAME, those nicknames are taken off again (they would only repeat it).
 */
import { logger } from './logger.js';

const NAME = 'rival';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Nicknames in every server: NAME while the username isn't, nothing once it is. */
async function syncNicknames(client, want) {
    const renamed = client.user.username === want;
    let changed = 0;
    for (const guild of client.guilds.cache.values()) {
        const me = guild.members.me;
        if (!me)
            continue;
        const nick = me.nickname;
        const target = renamed
            ? (nick === want ? null : undefined)
            : (!nick || /bounty/i.test(nick) ? want : undefined);
        if (target === undefined || nick === target)
            continue;
        const ok = await me.setNickname(target, renamed ? 'rival: the username is rival now' : 'rival: the bot was renamed from bounty').then(() => true).catch(() => false);
        if (ok)
            changed += 1;
        await sleep(1500);
    }
    if (changed)
        logger.info({ changed, mode: renamed ? 'cleared' : 'set' }, 'server nicknames updated for the rename');
}

export async function syncProfileName(client) {
    try {
        const want = String(process.env.BOT_USERNAME ?? NAME).trim();
        if (!client.user || !want || /^(off|none|false|0)$/i.test(want))
            return;
        if (client.user.username !== want) {
            const before = client.user.username;
            await client.user.setUsername(want).then(() => logger.info({ before, now: want }, 'username changed'))
                // Cosmetic: never stops the bot. Rate limits and refusals are tried again on the next start.
                .catch((err) => logger.warn({ err: err?.message, code: err?.code ?? err?.status }, 'username not changed; trying again on the next start'));
        }
        void syncNicknames(client, want).catch((err) => logger.debug({ err: err?.message }, 'nickname sync failed'));
    }
    catch (err) {
        logger.warn({ err: err?.message }, 'profile name check failed');
    }
}
