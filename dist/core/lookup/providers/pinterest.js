/**
 * Pinterest: Pinterest's public widget API (the one its embed buttons use)
 * for pins and boards, and its website's own data endpoints for search and a
 * user's board list. No key needed. Pinterest changes the website endpoints
 * without notice, so those two can break; pins and boards are the stable ones.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { clean, iso, qs, request } from '../http.js';

const SERVICE = 'Pinterest';
const widget = (path) => request(`https://widgets.pinterest.com/v3/pidgets/${path}`, { service: SERVICE, notFound: 'Pinterest has nothing public there.' });
function site(resource, sourceUrl, options) {
    return request(`https://www.pinterest.com/resource/${resource}/get/${qs({ source_url: sourceUrl, data: JSON.stringify({ options, context: {} }) })}`, {
        service: SERVICE,
        browser: true,
        headers: { 'x-pinterest-pws-handler': 'www/[username].js', 'x-requested-with': 'XMLHttpRequest' },
    });
}
const pinUrl = (id) => `https://www.pinterest.com/pin/${id}/`;
const bestImage = (images) => images?.orig?.url ?? images?.['736x']?.url ?? images?.['564x']?.url ?? images?.['474x']?.url ?? Object.values(images ?? {})[0]?.url;
const username = (input) => {
    const s = String(input ?? '').trim().replace(/^@/, '').replace(/^https?:\/\/([a-z]+\.)?pinterest\.[a-z.]+\//i, '').split('/')[0];
    if (!/^[\w.-]{2,}$/.test(s))
        throw new UsageError('Give a Pinterest username.');
    return s;
};

export const routes = {
    '/v1/pinterest/pin': async ({ id }) => {
        const pinId = String(id ?? '').match(/(\d{6,})/)?.[1];
        if (!pinId)
            throw new UsageError('Give a pin link or its number, like `pinterest.com/pin/123456789/`.');
        const p = (await widget(`pins/info/${qs({ pin_ids: pinId })}`)).data?.[0];
        if (!p)
            throw new NotFoundError('That pin does not exist or is private.');
        return clean({
            title: p.title || p.grid_title || undefined,
            description: p.description?.trim() || undefined,
            pinned_by: p.pinner ? `${p.pinner.full_name} (@${p.pinner.username})` : undefined,
            board: p.board?.name,
            save_count: p.aggregated_pin_data?.aggregated_stats?.saves ?? p.repin_count,
            source: p.link || undefined,
            pin: pinUrl(p.id),
            image: bestImage(p.images),
        });
    },

    '/v1/pinterest/board': async ({ username: user, board }) => {
        const slug = String(board ?? '').trim().toLowerCase().replace(/\s+/g, '-');
        const data = (await widget(`boards/${encodeURIComponent(username(user))}/${encodeURIComponent(slug)}/pins/`)).data ?? {};
        const b = data.board;
        if (!b)
            throw new NotFoundError('No public board by that name.');
        return clean({
            title: b.name,
            description: b.description || undefined,
            owner: data.user ? `${data.user.full_name} (@${data.user.username})` : undefined,
            pin_count: b.pin_count,
            follower_count: b.follower_count,
            latest_pins: (data.pins ?? []).slice(0, 6).map((p) => (p.description || p.title || 'untitled').trim().slice(0, 40)),
            board: b.url?.startsWith('http') ? b.url : `https://www.pinterest.com${b.url ?? `/${user}/${slug}/`}`,
            image: b.image_thumbnail_url ?? bestImage(data.pins?.[0]?.images),
        });
    },

    '/v1/pinterest/user/boards': async ({ username: user }) => {
        const name = username(user);
        const fromSite = await site('BoardsResource', `/${name}/`, { username: name, field_set_key: 'profile_grid_item', page_size: 25, privacy_filter: 'all', sort: 'last_pinned_to' })
            .then((r) => r.resource_response?.data)
            .catch(() => null);
        if (Array.isArray(fromSite) && fromSite.length) {
            return fromSite.filter((b) => b.name).map((b) => clean({
                name: b.name,
                url: `https://www.pinterest.com${b.url}`,
                pin_count: b.pin_count,
                follower_count: b.follower_count,
            }));
        }
        // Fallback: the boards that the user's latest public pins sit on.
        const pins = (await widget(`users/${encodeURIComponent(name)}/pins/`)).data?.pins ?? [];
        const seen = new Map();
        for (const p of pins) {
            if (p.board?.name && !seen.has(p.board.name))
                seen.set(p.board.name, clean({ name: p.board.name, url: p.board.url?.startsWith('http') ? p.board.url : `https://www.pinterest.com${p.board.url ?? ''}` }));
        }
        return [...seen.values()];
    },

    '/v1/pinterest/search': async ({ query }) => {
        const r = await site('BaseSearchResource', `/search/pins/?q=${encodeURIComponent(query)}`, { query, scope: 'pins', page_size: 15, rs: 'typed' });
        const results = r.resource_response?.data?.results ?? [];
        return results.filter((p) => p.id).slice(0, 15).map((p) => clean({
            title: (p.title || p.grid_title || p.description || 'Untitled pin').trim(),
            url: pinUrl(p.id),
            save_count: p.aggregated_pin_data?.aggregated_stats?.saves,
            created: iso(p.created_at),
            image: bestImage(p.images),
        }));
    },
};
