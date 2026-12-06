/**
 * What bounty posts in its own server by itself (hesis, 2026-11-22):
 *
 *   Updates (UPDATE_CHANNEL_ID, the main server's updates channel): each new entry of the update log,
 *   once, a minute after start. "Once" is checked against the channel itself (bounty's last messages
 *   there), so nothing needs storing and a restart never posts it twice. Entries older than two weeks are
 *   not posted (an old copy of bounty starting up must not announce old news), and neither is a small one
 *   (`quiet: true` in the update log, since 2026-11-27). It never pings anyone
 *   (since 2026-11-23; UPDATE_PING is ignored).
 *
 *   Status (STATUS_CHANNEL_ID): bounty online (with how long it was down), updating (and what is new) or
 *   restarting, the connection to
 *   Discord lost and back, the database down and back, and the gateway ping staying very slow. At most
 *   one of each kind every two minutes.
 *
 * Both only post when bounty can see the channel, so a copy of bounty run elsewhere stays quiet.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContainerBuilder, Events, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { emoji } from './emoji.js';
import { logger } from './logger.js';

export const UPDATE_CHANNEL = () => process.env.UPDATE_CHANNEL_ID ?? '1550476157185556480';
export const STATUS_CHANNEL = () => process.env.STATUS_CHANNEL_ID ?? '1574099750591135814';
const started = Date.now();
const lastPosted = new Map();
const fmt = (n) => Number(n ?? 0).toLocaleString('en-GB');
const since = (ms) => {
    const s = Math.round(ms / 1000);
    if (s < 90)
        return `${s} second${s === 1 ? '' : 's'}`;
    const m = Math.round(s / 60);
    if (m < 90)
        return `${m} minute${m === 1 ? '' : 's'}`;
    const h = Math.round(m / 60);
    return h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.round(h / 24)} days`;
};
async function channelOf(client, id) {
    const ch = client.channels.cache.get(id) ?? await client.channels.fetch(id).catch(() => null);
    return ch?.isTextBased?.() ? ch : null;
}

/* ------------------------------------------------------------------ status */
/**
 * bounty's own icons (assets/icons), as everywhere else in the bot. The status feed starts only once
 * they are loaded (index.js), so the plain emoji here are only for a bot that has none uploaded at all.
 */
const icon = (name, fallback) => {
    const e = emoji(name);
    return /^<a?:\w+:\d+>$/.test(e) ? e : fallback;
};
/** The coloured light in front of each status: bounty's own status dots. */
const TONE = { up: ['hb_dot_ok', '🟢'], warn: ['hb_dot_warn', '🟡'], down: ['hb_dot_bad', '🔴'], db: ['hb_dot_warn', '🟠'] };
function statusCard(tone, title, lines) {
    const [name, fallback] = TONE[tone] ?? TONE.warn;
    const c = new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent([`### ${icon(name, fallback)}  ${title}`, ...lines.filter(Boolean), `-# ${icon('clock', '🕒')} <t:${Math.floor(Date.now() / 1000)}:f>`].join('\n')));
    return { components: [c], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
/** Posts one status card, at most one of each `kind` every two minutes. */
export async function postStatus(client, kind, tone, title, lines = []) {
    if (Date.now() - (lastPosted.get(kind) ?? 0) < 120_000)
        return false;
    const ch = await channelOf(client, STATUS_CHANNEL());
    if (!ch)
        return false;
    lastPosted.set(kind, Date.now());
    return ch.send(statusCard(tone, title, lines)).then(() => true).catch((err) => { logger.warn({ err: err?.message }, 'status post failed'); return false; });
}
const numbers = (client) => {
    const members = client.guilds.cache.reduce((n, g) => n + (g.memberCount ?? 0), 0);
    const ping = client.ws.ping >= 0 ? `${Math.round(client.ws.ping)}ms` : null;
    return `${icon('server', '🖥️')} **${fmt(client.guilds.cache.size)}** servers · **${fmt(members)}** members${ping ? ` · ${icon('bolt', '⚡')} **${ping}** ping` : ''}`;
};

/*
 * Updating or restarting (hesis, 2026-11-26: "make it say updating, and what it's updating, instead of
 * restarting"). A deploy puts the new files on disk first and restarts the bot after, so on its way down bounty
 * can read CHANGES.md again: the change notes above the one it started with are what the update brings. None
 * means a plain restart. Each note's heading is "# Update notes (date): what changed"; the words after the colon
 * are what the status card says.
 */
const CHANGES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'CHANGES.md');
function noteHeadings() {
    try {
        return readFileSync(CHANGES, 'utf8').split('\n').filter((l) => /^# Update notes/.test(l)).slice(0, 12);
    }
    catch {
        return [];
    }
}
const startedWith = noteHeadings()[0] ?? null;
/** "the voice leaderboard looks like Discord's member list", from its heading. */
const summary = (heading) => heading.replace(/^# Update notes(\s*\([^)]*\))?\s*:?\s*/, '').replace(/\s*\((?:\d+\.\d+\.\d+|#\d+)[^)]*\)\s*$/, '').trim();
/** What the files on disk bring that the running bot doesn't have: the newer notes' summaries, newest first. */
export function pendingChanges() {
    const now = noteHeadings();
    if (!startedWith)
        return [];
    const at = now.indexOf(startedWith);
    return (at === -1 ? now.slice(0, 1) : now.slice(0, at)).map(summary).filter(Boolean);
}
const sentence = (s) => (s ? `${s[0].toUpperCase()}${s.slice(1)}` : s);

/** How long bounty was gone: from its last "restarting" or "updating" post in the status channel, if there is one. */
async function downFor(client) {
    const ch = await channelOf(client, STATUS_CHANNEL());
    const recent = await ch?.messages?.fetch({ limit: 10 }).catch(() => null);
    const bye = recent?.find?.((m) => m.author?.id === client.user?.id && /restarting|updating|shutting down/i.test(JSON.stringify(m.components ?? [])));
    const hello = recent?.find?.((m) => m.author?.id === client.user?.id && /is online/i.test(JSON.stringify(m.components ?? [])));
    if (bye && (!hello || bye.createdTimestamp > hello.createdTimestamp))
        return { ms: Date.now() - bye.createdTimestamp, updated: /is updating/i.test(JSON.stringify(bye.components ?? [])) };
    return null;
}

export async function startStatusFeed(client, version = null) {
    const down = await downFor(client).catch(() => null);
    const latest = startedWith ? summary(startedWith) : null;
    await postStatus(client, 'online', 'up', down?.updated ? 'rival is online, updated' : 'rival is online', [
        `${icon('reset', '🔄')} ${down ? `Back after ${since(down.ms)} away, ready` : 'Ready'} in ${since(Date.now() - started)}.`,
        down?.updated && latest ? `${icon('sparkle2', '✨')} Now running: ${sentence(latest)}.` : null,
        `${numbers(client)}${version ? ` · **v${version}**` : ''}`,
    ]);
    // The connection to Discord: said when it has been gone for 30 seconds, and again when it is back.
    let lostAt = null;
    let lostTimer = null;
    let toldLost = false;
    client.on(Events.ShardDisconnect, () => {
        lostAt ??= Date.now();
        clearTimeout(lostTimer);
        lostTimer = setTimeout(() => { toldLost = true; void postStatus(client, 'lost', 'down', 'rival lost its connection to Discord', [`${icon('warn2', '⚠️')} Commands won't answer until it is back. It reconnects by itself.`]); }, 30_000);
        lostTimer.unref?.();
    });
    const back = () => {
        clearTimeout(lostTimer);
        if (toldLost)
            void postStatus(client, 'back', 'up', 'rival is connected again', [`${icon('check2', '✅')} It was gone for ${since(Date.now() - (lostAt ?? Date.now()))}.`, numbers(client)]);
        lostAt = null;
        toldLost = false;
    };
    client.on(Events.ShardResume, back);
    client.on(Events.ShardReady, back);
    // The database, and a ping that stays very slow, checked every 30 seconds.
    let dbDownSince = null;
    let slow = 0;
    let toldSlow = false;
    const { databaseDown, databaseAnswers } = await import('../db/index.js');
    setInterval(async () => {
        const dbDown = databaseDown();
        if (dbDown && !dbDownSince) {
            dbDownSince = Date.now();
            void postStatus(client, 'db-down', 'db', 'Saved settings are unavailable', [`${icon('warn2', '⚠️')} Commands still answer, on the last settings rival saw. Changes can't be saved until it is back.`]);
        }
        else if (!dbDown && dbDownSince && await databaseAnswers()) {
            void postStatus(client, 'db-up', 'up', 'Saved settings are back', [`${icon('check2', '✅')} They were unavailable for ${since(Date.now() - dbDownSince)}.`]);
            dbDownSince = null;
        }
        const ping = client.ws.ping;
        slow = ping > 1500 ? slow + 1 : 0;
        if (slow === 4 && !toldSlow) {
            toldSlow = true;
            void postStatus(client, 'slow', 'warn', 'rival is slow to answer', [`${icon('bolt', '⚡')} Discord's connection is taking ${Math.round(ping)}ms. Commands may take a moment.`]);
        }
        else if (toldSlow && ping > 0 && ping < 500) {
            toldSlow = false;
            void postStatus(client, 'fast', 'up', 'rival is answering normally again', [numbers(client)]);
        }
    }, 30_000).unref?.();
}
/**
 * Called on SIGTERM / SIGINT: "bounty is updating" with what the update brings when new change notes are on disk
 * (a deploy), otherwise "bounty is restarting". Waits at most 2.5 seconds.
 */
export async function postRestarting(client) {
    const changes = pendingChanges();
    const card = changes.length
        ? ['updating', 'rival is updating', [
            ...changes.slice(0, 3).map((c) => `${icon('sparkle2', '✨')} ${sentence(c)}`),
            changes.length > 3 ? `-# And ${changes.length - 3} more.` : null,
            `${icon('reset', '🔄')} It will be back in a moment.`,
        ]]
        : ['restarting', 'rival is restarting', [`${icon('reset', '🔄')} It will be back in a moment.`]];
    await Promise.race([
        postStatus(client, card[0], 'warn', card[1], card[2]),
        new Promise((r) => setTimeout(r, 2500)),
    ]).catch(() => undefined);
}

/* ------------------------------------------------------------------ updates */
export async function postNewUpdate(client) {
    const { UPDATES } = await import('../modules/utility/update-log.js');
    const { updateMessage } = await import('../modules/utility/commands/update.js');
    // Only big updates are announced (hesis, 2026-11-27: "only update about big updates, not small things like this,
    // in updates channel"). A release marked `quiet: true` in the update log still shows in /changelog and on the
    // site, but is never posted here; the newest release that is not quiet is the one checked.
    const UPDATE_LOG = UPDATES.find((u) => !u.quiet);
    if (!UPDATE_LOG || Date.now() - new Date(`${UPDATE_LOG.date}T12:00:00Z`).getTime() > 14 * 86_400_000)
        return false;
    const ch = await channelOf(client, UPDATE_CHANNEL());
    if (!ch)
        return false;
    const recent = await ch.messages.fetch({ limit: 30 }).catch(() => null);
    if (!recent)
        return false;
    const tag = new RegExp(`Update #${UPDATE_LOG.number}\\b|update #${UPDATE_LOG.number}\\b`);
    if (recent.some((m) => m.author?.id === client.user?.id && tag.test(JSON.stringify(m.components ?? []) + (m.content ?? ''))))
        return false;
    // Updates never ping anyone (hesis, 2026-11-23); UPDATE_PING is no longer read.
    const ok = await ch.send(await updateMessage(client, ',', { log: UPDATE_LOG })).then(() => true).catch((err) => { logger.warn({ err: err?.message }, 'update post failed'); return false; });
    if (ok)
        logger.info({ number: UPDATE_LOG.number }, 'posted the new update');
    return ok;
}
