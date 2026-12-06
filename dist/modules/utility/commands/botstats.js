/**
 * ,botstats: Bounty's own live numbers, shown as two stage channels. Bot owner only.
 *
 *     12,000 Members          members across every server Bounty is in,
 *                             rounded to the nearest 1,000 (exact under 1,000)
 *     Across 45 Servers       the exact number of servers
 *
 * Typed commands (prefix only, no slash slot, hidden from the help menu):
 *   ,botstats            where things stand
 *   ,botstats setup      create the two stage channels in THIS server (no category)
 *   ,botstats refresh    update them now
 *   ,botstats remove     delete them and stop
 *
 * Only the bot owner can use it: the Discord application's owner (or team),
 * DEVELOPER_IDS, or OWNER_ID in core/premium.js. Anyone else gets
 * "Unknown command.", so the command does not even confirm it exists.
 *
 * Live: a check runs every minute and straight after Bounty joins or leaves a
 * server. A channel is only renamed when its text actually changed, and no more
 * than once every 5 minutes, because Discord allows 2 renames per channel per
 * 10 minutes. With the members number rounded to 1,000 that is rarely hit.
 *
 * The two channel ids are kept in data/botstats.json (next to package.json),
 * so there is no database migration. Delete that file to forget the channels.
 */
import { ChannelType, DiscordAPIError, Events, PermissionFlagsBits } from 'discord.js';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineCommand } from '../../../core/command.js';
import { PermissionError, UsageError } from '../../../core/errors.js';
import { logger } from '../../../core/logger.js';
import { OWNER_ID } from '../../../core/premium.js';
import { totalMembers } from '../../../core/presence.js';

/* ------------------------------------------------------------ wording */
/** Change the look of the two channels here. */
const fmt = (n) => Number(n).toLocaleString('en-US');
const roundMembers = (n) => (n < 1000 ? n : Math.round(n / 1000) * 1000);
export const membersName = (n) => `${fmt(roundMembers(n))} Members`;
export const serversName = (n) => `Across ${fmt(n)} Server${n === 1 ? '' : 's'}`;

const CHECK_MS = 60_000;
/** Two renames per 10 minutes is Discord's limit; 5 minutes apart stays under it. */
const MIN_GAP_MS = 5 * 60_000;

/* -------------------------------------------------------- persistence */
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'data', 'botstats.json');
let state; // undefined = not read yet, null = not set up
const lastRename = new Map();

async function getState() {
    if (state !== undefined)
        return state;
    try {
        const raw = JSON.parse(await readFile(FILE, 'utf8'));
        state = raw?.guildId && raw?.membersId && raw?.serversId ? raw : null;
    }
    catch {
        state = null;
    }
    return state;
}
async function saveState(next) {
    state = next;
    if (!next) {
        await writeFile(FILE, '{}\n').catch(() => undefined);
        return;
    }
    await mkdir(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.tmp`;
    await writeFile(tmp, JSON.stringify(next, null, 2) + '\n');
    await rename(tmp, FILE);
}

/* ------------------------------------------------------------- updater */
/** Gives up waiting on a rename; Discord may still apply it later. */
const within = (promise, ms) => Promise.race([
    promise.then(() => true, () => false),
    new Promise((resolve) => setTimeout(() => resolve(false), ms).unref()),
]);

const currentNumbers = (client) => ({
    members: totalMembers(client),
    servers: client.guilds.cache.size,
});

let running = false;
/** Renames whichever channel is out of date. Safe to call as often as you like. */
export async function refreshBotStats(client) {
    const result = { configured: false, updated: 0, same: 0, waiting: 0, missing: [] };
    if (running)
        return { ...result, configured: true, busy: true };
    running = true;
    try {
        const cfg = await getState();
        if (!cfg)
            return result;
        result.configured = true;
        const guild = client.guilds.cache.get(cfg.guildId);
        if (!guild?.available) {
            result.missing.push('server');
            return result;
        }
        const now = currentNumbers(client);
        const wanted = [['membersId', membersName(now.members)], ['serversId', serversName(now.servers)]];
        for (const [field, name] of wanted) {
            const channel = guild.channels.cache.get(cfg[field]);
            if (!channel) {
                result.missing.push(field === 'membersId' ? 'members' : 'servers');
                continue;
            }
            if (channel.name === name) {
                result.same += 1;
                continue;
            }
            if (Date.now() - (lastRename.get(channel.id) ?? 0) < MIN_GAP_MS) {
                result.waiting += 1;
                continue;
            }
            lastRename.set(channel.id, Date.now());
            if (await within(channel.setName(name, 'Live Rival stats'), 15_000))
                result.updated += 1;
            else
                result.waiting += 1;
        }
        return result;
    }
    finally {
        running = false;
    }
}

let started = false;
/** Starts the live updates. Call once, before login (index.js does). */
export function startBotStats(client) {
    if (started)
        return;
    started = true;
    const run = () => void refreshBotStats(client).catch((err) => logger.warn({ err }, 'bot stats refresh failed'));
    client.once(Events.ClientReady, () => setTimeout(run, 10_000).unref());
    setInterval(run, CHECK_MS).unref();
    // A join or leave changes the server number: check soon, once per burst.
    let soon = null;
    const bump = () => {
        if (soon)
            return;
        soon = setTimeout(() => { soon = null; run(); }, 5_000);
        soon.unref();
    };
    client.on(Events.GuildCreate, bump);
    client.on(Events.GuildDelete, bump);
}

/* ------------------------------------------------------------ command */
/**
 * Who counts as the bot owner: whoever Discord says owns the application (or
 * every member of its team), anyone in DEVELOPER_IDS, and OWNER_ID from
 * core/premium.js. The Discord owner is looked up once and remembered.
 */
let appOwners = null;
async function discordOwners(client) {
    if (appOwners)
        return appOwners;
    const ids = new Set();
    try {
        const app = await client.application.fetch();
        const owner = app.owner;
        if (owner?.members) {
            // A team: the team owner and every member.
            if (owner.ownerId)
                ids.add(String(owner.ownerId));
            for (const id of owner.members.keys())
                ids.add(String(id));
        }
        else if (owner?.id) {
            ids.add(String(owner.id));
        }
        appOwners = ids;
    }
    catch (err) {
        // Not remembered, so the next try asks Discord again.
        logger.warn({ err }, 'could not look up the bot owner from Discord');
    }
    return ids;
}
async function isBotOwner(client, userId) {
    const id = String(userId);
    if (id === String(OWNER_ID) || client.isDeveloper?.(id))
        return true;
    return (await discordOwners(client)).has(id);
}
const ownerOnly = async (ctx) => {
    if (await isBotOwner(ctx.client, ctx.author.id))
        return;
    // Silence rather than confirm the command exists, but leave a trail in the console.
    logger.warn({ userId: ctx.author.id }, 'botstats refused: not the bot owner');
    throw new PermissionError('Unknown command.');
};

const mention = (id) => `<#${id}>`;

async function status(ctx) {
    await ownerOnly(ctx);
    const cfg = await getState();
    const p = ctx.guildConfig?.prefix ?? ',';
    const now = currentNumbers(ctx.client);
    if (!cfg) {
        return ctx.send({
            title: 'Rival live stats',
            description: `Not set up. Run \`${p}botstats setup\` in the server you want them in.\n\n` +
                `They would read **${membersName(now.members)}** and **${serversName(now.servers)}**.`,
        });
    }
    const guild = ctx.client.guilds.cache.get(cfg.guildId);
    const alive = (id) => Boolean(guild?.channels.cache.get(id));
    const line = (label, id, text) => `**${label}:** ${alive(id) ? mention(id) : '*deleted*'}  →  ${text}`;
    return ctx.send({
        title: 'Rival live stats',
        description: [
            `Showing in **${guild?.name ?? cfg.guildId}**. Checked every minute, renamed at most every 5 minutes.`,
            '',
            line('Members', cfg.membersId, `${membersName(now.members)} (exact: ${fmt(now.members)})`),
            line('Servers', cfg.serversId, serversName(now.servers)),
            !alive(cfg.membersId) || !alive(cfg.serversId) ? `\nA channel is gone. Run \`${p}botstats setup\` to put it back.` : '',
        ].join('\n'),
    });
}

/** Turns Discord's refusal into something that says what to fix. */
function explain(err) {
    if (err instanceof DiscordAPIError) {
        if (err.code === 50013)
            return new UsageError('Rival is missing a permission here.', 'It needs Manage Channels in this server.');
        if (err.status === 400 || err.code === 50035)
            return new UsageError('Discord would not create a stage channel here.', 'Stage channels need Community turned on: Server Settings → Enable Community. ' + String(err.message).slice(0, 120));
        return new UsageError(`Discord refused it: ${String(err.message).slice(0, 150)}`);
    }
    return err;
}

async function makeStage(guild, name, client) {
    return guild.channels.create({
        name,
        type: ChannelType.GuildStageVoice,
        // No parent: no category. Everyone can see them, nobody can join; it is a display.
        permissionOverwrites: [
            { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel], deny: [PermissionFlagsBits.Connect] },
            { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.ManageChannels] },
        ],
        reason: 'Rival live stats',
    });
}

const setup = {
    name: 'setup', aliases: ['create', 'on', 'start'], module: 'Utility', hidden: true,
    description: 'Create the two live stat stage channels in this server',
    usage: 'botstats setup',
    execute: async (ctx) => {
        await ownerOnly(ctx);
        if (!ctx.guild)
            throw new UsageError('Run this inside the server you want the channels in.');
        const cfg = await getState();
        const p = ctx.guildConfig?.prefix ?? ',';
        // Already running somewhere else and still alive: do not make a second set.
        if (cfg && cfg.guildId !== ctx.guild.id) {
            const elsewhere = ctx.client.guilds.cache.get(cfg.guildId);
            if (elsewhere?.channels.cache.has(cfg.membersId) || elsewhere?.channels.cache.has(cfg.serversId)) {
                throw new UsageError(`They already exist in **${elsewhere.name}**.`, `Run \`${p}botstats remove\` first to move them here.`);
            }
        }
        const here = cfg && cfg.guildId === ctx.guild.id ? cfg : null;
        const now = currentNumbers(ctx.client);
        const next = { guildId: ctx.guild.id, membersId: here?.membersId, serversId: here?.serversId };
        const made = [];
        const created = [];
        try {
            if (!ctx.guild.channels.cache.has(next.membersId)) {
                const c = await makeStage(ctx.guild, membersName(now.members), ctx.client);
                next.membersId = c.id;
                created.push(c);
                lastRename.set(c.id, Date.now());
                made.push('members');
            }
            if (!ctx.guild.channels.cache.has(next.serversId)) {
                const c = await makeStage(ctx.guild, serversName(now.servers), ctx.client);
                next.serversId = c.id;
                created.push(c);
                lastRename.set(c.id, Date.now());
                made.push('servers');
            }
        }
        catch (err) {
            // Half a set is no use: take back what was made so a retry starts clean.
            for (const c of created)
                await c.delete('Live Rival stats setup failed').catch(() => undefined);
            throw explain(err);
        }
        await saveState(next);
        if (!made.length)
            return ctx.ok(`Both channels already exist: ${mention(next.membersId)} and ${mention(next.serversId)}.`);
        return ctx.ok(`Live stats are on: ${mention(next.membersId)} and ${mention(next.serversId)}.\nThey update on their own from here.`);
    },
};

const refresh = {
    name: 'refresh', aliases: ['update', 'now', 'sync'], module: 'Utility', hidden: true,
    description: 'Update the live stat channels now',
    usage: 'botstats refresh',
    execute: async (ctx) => {
        await ownerOnly(ctx);
        const r = await refreshBotStats(ctx.client);
        const p = ctx.guildConfig?.prefix ?? ',';
        if (!r.configured)
            throw new UsageError('Live stats are not set up.', `Run \`${p}botstats setup\` first.`);
        if (r.missing.length)
            throw new UsageError(`Missing: ${r.missing.join(', ')}.`, `Run \`${p}botstats setup\` to put the channels back.`);
        if (r.busy)
            return ctx.warn('An update is already running. Try again in a moment.');
        if (r.waiting)
            return ctx.warn('Discord limits renames, so one channel will update within 5 minutes by itself.');
        return ctx.ok(r.updated ? `Updated ${r.updated} channel${r.updated === 1 ? '' : 's'}.` : 'Already up to date.');
    },
};

const remove = {
    name: 'remove', aliases: ['off', 'delete', 'stop', 'clear'], module: 'Utility', hidden: true,
    description: 'Delete the live stat channels and stop updating them',
    usage: 'botstats remove',
    execute: async (ctx) => {
        await ownerOnly(ctx);
        const cfg = await getState();
        if (!cfg)
            return ctx.warn('Live stats are not set up.');
        const guild = ctx.client.guilds.cache.get(cfg.guildId);
        for (const id of [cfg.membersId, cfg.serversId])
            await guild?.channels.cache.get(id)?.delete('Live Rival stats removed').catch(() => undefined);
        await saveState(null);
        return ctx.ok('Live stat channels removed.');
    },
};

export const botstats = defineCommand({
    name: 'botstats',
    aliases: ['bstats', 'bountystats'],
    module: 'Utility',
    hidden: true,
    slash: false,
    description: 'Bot owner only: live member and server counts as stage channels',
    usage: 'botstats [setup|refresh|remove]',
    execute: status,
    subcommands: { setup, refresh, remove },
});
