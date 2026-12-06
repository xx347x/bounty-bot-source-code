/**
 * The card every lookup is drawn on (lookup …, urban, define, the Spotify preview…).
 * Used by modules/lookups/commands/bounty-lookup.js (renderObject, renderList) and the hand-made lookups.
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, FileBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, ThumbnailBuilder } from 'discord.js';
import { emoji, hasIcon } from '../../core/emoji.js';
import { logger } from '../../core/logger.js';

const URL_RE = /^https?:\/\//i;
/* --------------------------------------------------------- the card */
/**
 * Every lookup card has one shape, kept compact since 2026-11-25 (hesis: "make the embed smaller, it's huge,
 * compact it, and use images like the Spotify lookup image thing"):
 *
 *   [ picture │ Name                         PLATFORM ]   a drawn strip (lookups/strip.js), when the item has
 *   [         │ by Artist · extra                      ]   a picture; otherwise "### (icon) [Name](link)", the
 *   [         │ Label value · Label value · Label value]   "by" line, and the picture as a thumbnail
 *   a short description
 *   Label **value** · Label **value** · Label **value**    the rest of the details, three to a line
 *   `1` First item                                         at most six, then "+N more"
 *   [Open in Spotify]
 *
 * No footer line and no closing divider. The strip is drawn when the card is sent (ctx.send calls finishStrip);
 * the text version is always built too and is what goes out if the picture can't be drawn.
 */
export const PLATFORMS = {
    spotify: { label: 'Spotify', icon: 'music2', hosts: ['spotify.com', 'spotify.link'] },
    applemusic: { label: 'Apple Music', icon: 'music2', hosts: ['music.apple.com'] },
    soundcloud: { label: 'SoundCloud', icon: 'headphones', hosts: ['soundcloud.com'] },
    genius: { label: 'Genius', icon: 'lyrics', hosts: ['genius.com'] },
    reddit: { label: 'Reddit', icon: 'chat', hosts: ['reddit.com', 'redd.it'] },
    twitch: { label: 'Twitch', icon: 'live', hosts: ['twitch.tv'] },
    kick: { label: 'Kick', icon: 'live', hosts: ['kick.com'] },
    youtube: { label: 'YouTube', icon: 'play', hosts: ['youtube.com', 'youtu.be'] },
    telegram: { label: 'Telegram', icon: 'mail', hosts: ['t.me', 'telegram.me'] },
    pinterest: { label: 'Pinterest', icon: 'image', hosts: ['pinterest.com', 'pin.it'] },
    bluesky: { label: 'Bluesky', icon: 'cloud', hosts: ['bsky.app'] },
    crypto: { label: 'CoinGecko', icon: 'coin', hosts: ['coingecko.com'] },
    github: { label: 'GitHub', icon: 'terminal', hosts: ['github.com'] },
    instagram: { label: 'Instagram', icon: 'camera', hosts: ['instagram.com'] },
    tiktok: { label: 'TikTok', icon: 'play', hosts: ['tiktok.com'] },
    snapchat: { label: 'Snapchat', icon: 'ghost', hosts: ['snapchat.com'] },
    x: { label: 'X', icon: 'twitter', hosts: ['x.com', 'twitter.com', 'fxtwitter.com', 'vxtwitter.com'] },
    minecraft: { label: 'Minecraft', icon: 'game', hosts: ['namemc.com', 'minecraft.net'] },
    valorant: { label: 'Valorant', icon: 'game', hosts: ['tracker.gg'] },
    web: { label: 'the browser', icon: 'globe', hosts: [] },
};
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^(www|m|open|music)\./, '').toLowerCase(); } catch { return ''; } };
const onHost = (u, hosts) => { const h = hostOf(u); return hosts.some((x) => h === x || h.endsWith(`.${x}`)); };
/** The platform a card is about: the one named, or the one its link (or any link in the data) points at. */
export function platformOf(name, url, data) {
    if (name && PLATFORMS[name])
        return { key: name, ...PLATFORMS[name] };
    const links = [url, ...Object.values(data && typeof data === 'object' && !Array.isArray(data) ? data : {}).filter((v) => typeof v === 'string' && URL_RE.test(v))].filter(Boolean);
    for (const link of links)
        for (const [key, p] of Object.entries(PLATFORMS))
            if (p.hosts.length && onHost(link, p.hosts))
                return { key, ...p };
    return null;
}
const platformIcon = (p) => (p ? (hasIcon(p.key) ? emoji(p.key) : emoji(p.icon)) : '');
/** Text from a provider, safe inside a heading or a link: no brackets, no line breaks, no mass pings. */
export const tidy = (v, max = 120) => String(v ?? '').replace(/[[\]]/g, '').replace(/@(everyone|here)/gi, '@​$1').replace(/\s+/g, ' ').trim().slice(0, max);
const escapeName = (s) => String(s ?? '').replace(/[\\*_~`|>#[\]@]/g, '\\$&');
/** "-# bounty · requested by hesis" (the bot's own name, so a second instance shows its own). */
export function footerLine(ctx) {
    const bot = ctx?.client?.user?.username ?? 'rival';
    const who = ctx?.member?.displayName ?? ctx?.author?.globalName ?? ctx?.author?.username;
    return `-# ${escapeName(bot)}${who ? ` · requested by ${escapeName(who)}` : ''}`;
}
const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const textBlock = (c) => new TextDisplayBuilder().setContent(c);
const usable = (u) => typeof u === 'string' && /^(https?|attachment):\/\//.test(u);
/** Keeps a card under Discord's 4000 characters of text in total. */
const clipLines = (lines, budget) => {
    const out = [];
    let used = 0;
    for (const l of lines) {
        if (used + l.length + 1 > budget)
            break;
        out.push(l);
        used += l.length + 1;
    }
    return out;
};
const LIST_MAX = 6;
const PER_LINE = 3;
/** Details three to a line, "Label **value** · Label **value**". */
function detailLines(details) {
    const pairs = details.map(([k, v]) => `${k} **${v}**`);
    const out = [];
    for (let i = 0; i < pairs.length; i += PER_LINE)
        out.push(pairs.slice(i, i + PER_LINE).join(' · '));
    return out;
}
const shorten = (t, max) => { const v = String(t ?? '').trim(); return v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v; };
/** A detail worth drawing in the strip: short, and not a link or a mention. */
const drawable = ([, v]) => typeof v !== 'object' && String(v).length <= 26 && !/\]\(|^https?:|<[@#]/.test(String(v));

function body({ description, details, list, listMore, text, file, footnote, button, url, platform }, box) {
    const lines = clipLines(detailLines(details), 1200);
    const shown = list.slice(0, LIST_MAX);
    const items = clipLines(shown.map((t, i) => `\`${i + 1}\` ${t}`), 1800 - lines.join('\n').length);
    const more = listMore + (list.length - items.length);
    const parts = [
        description ? shorten(description, 220) : '',
        String(text ?? '').slice(0, 1500),
        lines.join('\n'),
        items.length ? `${items.join('\n')}${more > 0 ? `\n-# +${more} more` : ''}` : '',
    ].filter(Boolean);
    if (parts.length)
        box.addTextDisplayComponents(textBlock(parts.join('\n\n')));
    if (file)
        box.addFileComponents(new FileBuilder().setURL(`attachment://${file}`));
    if (footnote)
        box.addTextDisplayComponents(textBlock(`-# ${footnote}`));
    if (button && url && /^https?:\/\//.test(url))
        box.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(`Open in ${platform?.label ?? 'the browser'}`.slice(0, 80))));
    return box;
}

/**
 * The card itself. Every lookup goes through here.
 *   details  [[label, value], …]   three to a line, the first three short ones drawn in the strip
 *   list     [text, …]              numbered `1`, `2`… (six at most)
 *   file     'name.mp3'             an attached file shown in the card
 *   body     free text (lyrics, prices)
 */
export function lookupCard({ ctx, platform = null, title, url, subtitle, description, thumbnail, image, body: text = '', details = [], list = [], listMore = 0, footnote, file, button = true }) {
    const icon = platformIcon(platform);
    const name = tidy(title, 120) || 'Result';
    const kept = details.filter(([, v]) => v !== null && v !== undefined && v !== '');
    const common = { description, list, listMore, text, file, footnote, button, url, platform };
    // The text version, always built: what goes out if the strip can't be drawn, or when there is no picture.
    const box = new ContainerBuilder();
    const head = [`### ${icon ? `${icon} ` : ''}${url ? `[${name}](${url})` : name}`, subtitle].filter(Boolean).join('\n').slice(0, 1000);
    if (usable(thumbnail))
        box.addSectionComponents(new SectionBuilder().addTextDisplayComponents(textBlock(head)).setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnail)));
    else
        box.addTextDisplayComponents(textBlock(head));
    if (usable(image))
        box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(image)));
    body({ ...common, details: kept }, box);
    const payload = { components: [box], flags: MessageFlags.IsComponentsV2, keepIcons: true, allowedMentions: { parse: [] } };
    // The picture version: only for a card about one thing with its own picture (not a picture card or a list).
    if (usable(thumbnail) && !/^attachment:/.test(thumbnail) && !usable(image)) {
        // Nothing that just repeats the name; a profile's display name stands where a "by" line would be.
        const same = (v) => String(v).replace(/^@/, '').toLowerCase() === name.replace(/^@/, '').toLowerCase();
        const pool = kept.filter(([, v]) => !same(v));
        const display = !subtitle ? pool.find(([k, v]) => /^(display )?name$/i.test(k) && drawable([k, v])) : null;
        const facts = pool.filter((d) => d !== display && drawable(d)).slice(0, 3);
        const rest = pool.filter((d) => d !== display && !facts.includes(d));
        const alt = new ContainerBuilder().addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder()
            .setURL('attachment://lookup.png').setDescription(name.slice(0, 1000))));
        body({ ...common, details: rest }, alt);
        payload.__strip = { draw: { picture: thumbnail, title: name, subtitle: subtitle ?? (display ? `**${display[1]}**` : null), facts, label: platform?.label ?? null }, alt: { ...payload, components: [alt] } };
    }
    return payload;
}

/**
 * Draws a card's strip and swaps it in (called from ctx.send for any payload carrying `__strip`).
 * On any failure the text version goes out instead; a card is never lost to its picture.
 */
export async function finishStrip(payload) {
    const { __strip: strip, ...rest } = payload;
    if (!strip)
        return rest;
    try {
        const { infoStripPng } = await import('./strip.js');
        const png = await infoStripPng(strip.draw);
        const { __strip: _, ...alt } = strip.alt;
        return { ...rest, ...alt, components: alt.components, files: [...(rest.files ?? []), new AttachmentBuilder(png, { name: 'lookup.png' })] };
    }
    catch (err) {
        logger.warn({ err: err?.message }, 'lookup strip could not be drawn; sending the text card');
        return rest;
    }
}
