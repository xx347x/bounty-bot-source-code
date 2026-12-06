/**
 * rival.cx/verify's half of Roblox verification (modules/roverify). Only requests the website signed for a
 * person reach here (dashboard/server.js checks), and everything acts on that person's own links; no route takes
 * someone else's Discord ID. The website's browser proxy doesn't forward /api/roblox/…, so these are only called
 * from the website's own server.
 *
 *   GET  /api/roblox/me                 { accounts: [{ id, name, displayName, default, method, linkedAt, avatar }], picks: [{ guildId, guildName, robloxId }] }
 *   POST /api/roblox/link               { robloxId, name, displayName, guildId? }   after Roblox's own sign-in, done by the website
 *   POST /api/roblox/code               { username }                               starts a profile-code check: { code, user, expiresIn }
 *   POST /api/roblox/code/check         { guildId? }                               links when the code is in the profile
 *   PUT  /api/roblox/default            { robloxId }
 *   PUT  /api/roblox/server             { guildId, robloxId | null }
 *   POST /api/roblox/unlink             { robloxId }
 * After a link, the person's roles are brought up to date in the server they came from (guildId), if bounty is there.
 */
import { consume } from '../../core/cache.js';
import { LinkError, accountsOf, checkCode, saveLink, serverPicksOf, setDefault, setServerAccount, startCode, unlink } from './links.js';
import { headshots, isRobloxId, userById } from './roblox.js';

const guildIdOf = (v) => (/^\d{17,20}$/.test(String(v ?? '')) ? String(v) : null);

export async function robloxRoute(client, req, res, p, method, userId, { send, readJson, HttpError }) {
    const limit = async (key, n, ms) => {
        const r = await consume(`bounty:rv:rl:${key}:${userId}`, n, ms);
        if (r.limited)
            throw new HttpError(429, 'Slow down a little and try again in a minute.');
    };
    const after = async (guildId) => {
        if (!guildId)
            return null;
        const { updateAfterLink } = await import('./commands/roverify.js');
        return updateAfterLink(client, guildId, userId).catch(() => null);
    };
    try {
        if (p === '/api/roblox/me' && method === 'GET') {
            const accounts = await accountsOf(userId);
            const pics = await headshots(accounts.map((a) => a.robloxId)).catch(() => new Map());
            const picks = (await serverPicksOf(userId)).map((x) => ({ ...x, guildName: client.guilds.cache.get(x.guildId)?.name ?? null }));
            return send(res, 200, {
                accounts: accounts.map((a) => ({ id: a.robloxId, name: a.robloxName, displayName: a.displayName, default: a.isDefault, method: a.method, linkedAt: a.linkedAt, avatar: pics.get(a.robloxId) ?? null })),
                picks,
            });
        }
        if (p === '/api/roblox/link' && method === 'POST') {
            await limit('link', 20, 3600_000);
            const body = await readJson(req);
            if (!isRobloxId(body?.robloxId))
                throw new HttpError(400, 'Missing the Roblox account.');
            // The website did Roblox's sign-in; the name is read again from Roblox so it is current.
            const user = await userById(body.robloxId).catch(() => null) ?? { id: String(body.robloxId), name: String(body.name ?? '').slice(0, 40), displayName: String(body.displayName ?? '').slice(0, 60) };
            if (!user.name)
                throw new HttpError(400, 'Missing the Roblox username.');
            const saved = await saveLink(userId, user, 'oauth');
            return send(res, 200, { linked: { id: saved.robloxId, name: saved.robloxName }, updated: await after(guildIdOf(body?.guildId)) });
        }
        if (p === '/api/roblox/code' && method === 'POST') {
            await limit('code', 8, 600_000);
            const body = await readJson(req);
            return send(res, 200, await startCode(userId, body?.username));
        }
        if (p === '/api/roblox/code/check' && method === 'POST') {
            await limit('check', 30, 600_000);
            const body = await readJson(req);
            const saved = await checkCode(userId);
            return send(res, 200, { linked: { id: saved.robloxId, name: saved.robloxName }, updated: await after(guildIdOf(body?.guildId)) });
        }
        if (p === '/api/roblox/default' && method === 'PUT') {
            const body = await readJson(req);
            await setDefault(userId, String(body?.robloxId ?? ''));
            return send(res, 200, { ok: true });
        }
        if (p === '/api/roblox/server' && method === 'PUT') {
            const body = await readJson(req);
            const guildId = guildIdOf(body?.guildId);
            if (!guildId)
                throw new HttpError(400, 'Pick a server.');
            await setServerAccount(userId, guildId, body?.robloxId ? String(body.robloxId) : null);
            return send(res, 200, { ok: true, updated: await after(guildId) });
        }
        if (p === '/api/roblox/unlink' && method === 'POST') {
            const body = await readJson(req);
            const gone = await unlink(userId, String(body?.robloxId ?? ''));
            return send(res, 200, { ok: true, unlinked: gone.robloxName });
        }
    }
    catch (err) {
        if (err instanceof LinkError)
            throw new HttpError(400, err.message);
        throw err;
    }
    throw new HttpError(404, 'Not found.');
}
