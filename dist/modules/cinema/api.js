/**
 * The cinema's two routes for rival.cx/cinema/<id> (the website's server asks them for its visitors):
 *
 *   GET  /api/public/cinema/<id>?v=<version>&wait=<seconds>[&host=<token>]
 *        The room (engine.js publicState). With `wait`, the answer is held until the room changes from `v` or the
 *        wait runs out (at most 25 s), so a pause reaches everyone at once without anyone asking every second.
 *        `isHost` says whether the token is this room's host token.
 *   POST /api/public/cinema/<id>/control  { host, action, pos }
 *        The host's controls: play, pause, toggle, seek (to pos), back, forward, restart, end. Only with the host token.
 *
 * The room's id (12 random characters) is the way in, like a ticket link; nothing here names anyone but the host.
 * Called before the dashboard's general limit, because every viewer comes through the website's one server; each
 * room has its own limit instead.
 */
import { consume } from '../../core/cache.js';
import { control, endCinema, isHostToken, isId, load, publicState, waitFor } from './engine.js';

const ACTIONS = new Set(['play', 'pause', 'toggle', 'seek', 'back', 'forward', 'restart', 'end']);

export async function cinemaRoute(req, res, url, { send, readBytes }) {
    const rest = url.pathname.slice('/api/public/cinema/'.length).split('/');
    const [id, sub = ''] = rest;
    const headers = { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' };
    if (!isId(id) || rest.length > 2)
        return send(res, 404, { error: 'No cinema here.' }, headers);
    const limit = await consume(`bounty:cinema:rl:${id}`, 3000, 60_000);
    if (limit.limited)
        return send(res, 429, { error: 'Too many requests for this cinema right now.' }, { ...headers, 'retry-after': String(Math.ceil(limit.retryAfterMs / 1000)) });
    const state = await load(id);
    if (!state)
        return send(res, 404, { error: 'This cinema has closed, or the link is wrong.' }, headers);
    const method = req.method ?? 'GET';
    if (!sub && method === 'GET') {
        const host = isHostToken(state, url.searchParams.get('host'));
        const v = Number(url.searchParams.get('v'));
        const wait = Math.min(Math.max(Number(url.searchParams.get('wait')) || 0, 0), 25) * 1000;
        const next = Number.isFinite(v) && v > 0 && wait ? await waitFor(state, v, wait) : state;
        return send(res, 200, publicState(next, { host }), headers);
    }
    if (sub === 'control' && method === 'POST') {
        let body = {};
        try {
            const raw = await readBytes(req, 4000);
            body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
        }
        catch {
            return send(res, 400, { error: 'That was not valid JSON.' }, headers);
        }
        if (!isHostToken(state, body.host))
            return send(res, 403, { error: 'Only the host can control this cinema.' }, headers);
        const action = String(body.action ?? '');
        if (!ACTIONS.has(action))
            return send(res, 400, { error: 'Unknown control.' }, headers);
        if (state.ended)
            return send(res, 409, { error: 'This cinema has closed.' }, headers);
        if (action === 'end')
            await endCinema(state, { by: state.hostId });
        else
            await control(state, action, Number(body.pos));
        return send(res, 200, publicState(state, { host: true }), headers);
    }
    return send(res, 405, { error: 'Not allowed.' }, headers);
}
