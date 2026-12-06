/**
 * What the helper knows about bounty itself: every command (for the AI to pick
 * from and for command cards) and the live status of its services.
 */
import { PermissionsBitField } from 'discord.js';
import { sql } from 'drizzle-orm';
import { db, databaseDown } from '../../db/index.js';
import { redis } from '../../core/cache.js';
import { aiReady } from '../../core/ai.js';

/* --------------------------------------------------------------- commands */
let index = null;
let indexedFrom = null;

const STOP = new Set(('the and for you your with that this have from are was but not can how what when why does did its it\'s '
    + 'just like get got use using make want need help please bot rival there they them then than into out who will would could '
    + 'should still also any all some one again been being dont doesnt cant isnt wont work working works').split(' '));
const words = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter((w) => w.length > 2 && !STOP.has(w));

/** Every runnable command as a flat list: { path, description, usage, aliases, perms, top }. */
export function commandIndex(client) {
    if (index && indexedFrom === client.commands.commands.size)
        return index;
    const out = [];
    const walk = (node, trail, perms) => {
        if (!node || node.hidden || node.developerOnly)
            return;
        const path = [...trail, node.name];
        const need = [...perms, ...(node.userPermissions ?? [])];
        if (typeof node.execute === 'function') {
            out.push({
                path: path.join(' '),
                description: node.description ?? '',
                usage: node.usage ?? path.join(' '),
                aliases: node.aliases ?? [],
                perms: need,
                top: trail.length === 0,
                terms: new Set([...words(path.join(' ')), ...words((node.aliases ?? []).join(' ')), ...words(node.description)]),
            });
        }
        for (const sub of Object.values(node.subcommands ?? {}))
            walk(sub, path, need);
    };
    for (const command of client.commands.commands.values())
        walk(command, [], []);
    index = out;
    indexedFrom = client.commands.commands.size;
    return index;
}

/** The commands that best match a question, best first. */
export function searchCommands(client, text, limit = 20) {
    const asked = words(text);
    if (!asked.length)
        return [];
    const lower = String(text).toLowerCase();
    const scored = [];
    for (const c of commandIndex(client)) {
        let score = 0;
        const pathWords = c.path.split(' ');
        for (const w of asked) {
            if (pathWords.includes(w))
                score += 5;
            else if (c.aliases.includes(w))
                score += 4;
            else if (c.terms.has(w))
                score += 1;
        }
        // Someone who typed the command itself ("antinuke whitelist") gets it first.
        if (lower.includes(c.path))
            score += 4 * pathWords.length;
        if (score)
            scored.push([score - pathWords.length * 0.1, c]);
    }
    return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, c]) => c);
}

export function findCommand(client, path) {
    const wanted = String(path ?? '').toLowerCase().replace(/^[^a-z0-9]+/, '').trim().replace(/\s+/g, ' ');
    if (!wanted)
        return null;
    const all = commandIndex(client);
    return all.find((c) => c.path === wanted)
        ?? all.find((c) => c.path.endsWith(` ${wanted}`))
        // An alias at the end: "antinuke wl" → "antinuke whitelist".
        ?? all.find((c) => {
            const parts = wanted.split(' ');
            const last = parts.pop();
            return c.path.split(' ').slice(0, -1).join(' ') === parts.join(' ') && c.aliases.includes(last);
        })
        ?? null;
}

/** Top-level command names, so the AI knows roughly what exists. */
export const topLevelNames = (client) => commandIndex(client).filter((c) => c.top).map((c) => c.path);

const humanPerm = (name) => name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/Guild/g, 'Server');
export function permissionNames(perms) {
    if (!perms?.length)
        return [];
    try {
        return [...new Set(new PermissionsBitField(perms).toArray().map(humanPerm))];
    }
    catch {
        return [];
    }
}

/** "antinuke whitelist <user|role>" → "antinuke whitelist @user". */
export function exampleOf(usage) {
    return String(usage)
        .replace(/\[[^\]]*\]/g, '')
        .replace(/<([^>]+)>/g, (_, inner) => {
            const first = inner.split('|')[0].trim().toLowerCase();
            if (/user|member|person|target/.test(first))
                return '@user';
            if (/role/.test(first))
                return '@role';
            if (/channel/.test(first))
                return '#channel';
            if (/duration|time/.test(first))
                return '10m';
            if (/reason/.test(first))
                return 'spamming';
            return first.replace(/\s+/g, '-');
        })
        .replace(/\s+/g, ' ')
        .trim();
}

/** The docs link for a command: {command} in the docs URL becomes e.g. "antinuke-whitelist". */
export function docsLink(docsUrl, path) {
    if (!docsUrl || !/^https?:\/\//i.test(docsUrl))
        return null;
    return docsUrl.includes('{command}') ? docsUrl.replace('{command}', encodeURIComponent(path.replace(/\s+/g, '-'))) : docsUrl;
}

/* ----------------------------------------------------------------- status */
const timed = (promise, ms = 3000) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms).unref?.())]);

/** [{ name, ok, note }] for the status card and for the AI. */
export async function liveStatus(client) {
    const checks = [];
    const ping = client.ws?.ping;
    checks.push({ name: 'Gateway', ok: client.isReady(), note: Number.isFinite(ping) && ping >= 0 ? `${Math.round(ping)}ms` : null });
    checks.push({ name: 'Commands', ok: client.commands.commands.size > 0, note: `${commandIndex(client).length} loaded` });
    let dbOk = !databaseDown();
    if (dbOk)
        dbOk = await timed(db.execute(sql`select 1`)).then(() => true, () => false);
    checks.push({ name: 'Database', ok: dbOk });
    checks.push({ name: 'Cache', ok: await timed(redis.ping()).then((r) => r === 'PONG', () => false) });
    checks.push({ name: 'AI', ok: aiReady(), note: aiReady() ? null : 'not set up' });
    if (client.music)
        checks.push({ name: 'Music', ok: Boolean(client.music.available) });
    return checks;
}
