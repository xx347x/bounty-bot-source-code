/**
 * Two quick answers people otherwise open a browser for:
 *
 *   discord status    is Discord having problems right now? (discordstatus.com's public summary)
 *   tools songlink    one song or album link in, the same thing on every platform out (song.link)
 */
import { ActionRowBuilder } from 'discord.js';
import { remember } from '../../core/cache.js';
import { emoji } from '../../core/emoji.js';
import { NotFoundError, UpstreamError, UsageError } from '../../core/errors.js';
import { btn, clip, notice, plain, sheet } from '../../core/sheet.js';

async function getJson(url, what) {
    const r = await fetch(url, { signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'bounty-discord-bot/1.0 (+https://rival.cx)', accept: 'application/json' } }).catch(() => null);
    if (!r)
        throw new UpstreamError(`${what} did not answer. Try again in a moment.`);
    if (r.status === 404 || r.status === 400)
        return null;
    if (!r.ok)
        throw new UpstreamError(`${what} had a problem (${r.status}). Try again in a moment.`);
    return r.json().catch(() => null);
}

/* ----------------------------------------------------------- discord status */
const STATE = {
    none: ['check2', 'All systems operational'], minor: ['warn2', 'Minor problems'], major: ['cross2', 'Major outage'],
    critical: ['cross2', 'Critical outage'], maintenance: ['info2', 'Maintenance'],
};
const words = (value) => String(value ?? '').replace(/_/g, ' ');
/** [icon, headline, body] from a Statuspage summary. */
export function statusText(data) {
    const indicator = String(data?.status?.indicator ?? 'none');
    const [icon, headline] = STATE[indicator] ?? ['info2', String(data?.status?.description ?? 'Unknown')];
    const broken = (data?.components ?? []).filter((c) => c && typeof c === 'object' && c.status && c.status !== 'operational' && !c.group);
    const lines = broken.slice(0, 8).map((c) => `${emoji('warn2')}  **${plain(String(c.name))}**  ${words(c.status)}`);
    for (const incident of (data?.incidents ?? []).filter((i) => i && typeof i === 'object').slice(0, 3)) {
        const latest = incident.incident_updates?.[0]?.body ?? '';
        lines.push(`${emoji('info2')}  **${plain(clip(String(incident.name ?? 'Incident'), 100))}**  ·  ${words(incident.status)}${latest ? `\n-# ${plain(clip(String(latest), 300))}` : ''}`);
    }
    return [icon, headline, lines.join('\n') || '-# Nothing is reported as broken right now.'];
}
export const discordStatusCommand = {
    name: 'status', aliases: ['outage', 'down', 'isdiscorddown'], module: 'Lookups', dmSafe: true,
    description: 'Is Discord having problems right now?',
    usage: 'discord status',
    cooldown: { uses: 4, windowMs: 20_000 },
    execute: async (ctx) => {
        const data = await remember('bounty:discordstatus', 60, () => getJson('https://discordstatus.com/api/v2/summary.json', 'Discord\'s status page'));
        const [icon, headline, body] = statusText(data ?? {});
        return ctx.send(notice(icon, `Discord: ${headline}`, body, {
            note: 'From discordstatus.com',
            rows: [new ActionRowBuilder().addComponents(btn({ url: 'https://discordstatus.com', label: 'Status page', icon: 'link2' }))],
        }));
    },
};

/* ---------------------------------------------------------------- song link */
const PLATFORMS = [['spotify', 'Spotify'], ['appleMusic', 'Apple Music'], ['youtubeMusic', 'YouTube Music'], ['youtube', 'YouTube'], ['soundcloud', 'SoundCloud'],
    ['deezer', 'Deezer'], ['tidal', 'Tidal'], ['amazonMusic', 'Amazon Music']];
/** { title, cover, links: [[platform, url]] } from a song.link answer. */
export function songLinks(data) {
    const entity = data?.entitiesByUniqueId?.[data?.entityUniqueId] ?? {};
    const title = [entity.title, entity.artistName].filter(Boolean).map(String).join(' by ') || 'This song';
    const links = PLATFORMS
        .map(([key, name]) => [name, String(data?.linksByPlatform?.[key]?.url ?? '')])
        .filter(([, url]) => url.startsWith('https://') && url.length <= 512);
    const cover = typeof entity.thumbnailUrl === 'string' && entity.thumbnailUrl.startsWith('https://') ? entity.thumbnailUrl : null;
    return { title, cover, links };
}
export const songLinkCommand = {
    name: 'songlink', aliases: ['song', 'songlinks', 'odesli', 'everywhere'], module: 'Utility', dmSafe: true,
    description: 'Paste a song or album link, get it on every platform',
    usage: 'tools songlink <link>',
    optionHints: { link: 'A song or album link from Spotify, Apple Music, YouTube, SoundCloud…' },
    examples: ['songlink https://open.spotify.com/track/…'],
    cooldown: { uses: 4, windowMs: 30_000 },
    execute: async (ctx) => {
        const raw = (ctx.args[0] ?? '').replace(/^<|>$/g, '');
        let url;
        try {
            url = new URL(raw);
        }
        catch {
            throw new UsageError('Give a link to a song or an album.', 'Copy it from Spotify, Apple Music, YouTube, SoundCloud, Deezer or Tidal.');
        }
        if (!/^https?:$/.test(url.protocol) || raw.length > 500)
            throw new UsageError('Give a normal web link to a song or an album.');
        const data = await remember(`bounty:songlink:${url.href}`, 3600, () => getJson(`https://api.song.link/v1-alpha.1/links?url=${encodeURIComponent(url.href)}`, 'song.link'));
        const { title, cover, links } = songLinks(data);
        if (!links.length)
            throw new NotFoundError('I could not match that link to a song. Use a link to one song or album.');
        const s = sheet(ctx.client)
            .header('music2', plain(clip(title, 120)), `On ${links.length} platform${links.length === 1 ? '' : 's'}`, cover ? { thumb: cover } : {})
            .rule();
        for (let i = 0; i < Math.min(links.length, 10); i += 5)
            s.row(links.slice(i, i + 5).map(([name, link]) => btn({ url: link, label: name })));
        return ctx.send(s.footer('Links by song.link', { strip: false }).payload());
    },
};
