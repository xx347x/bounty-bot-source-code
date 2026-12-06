/**
 * `,hex` (hesis, 2026-12-05, with another bot's as the example): the colours in a picture. Someone's avatar (yours by
 * default, or a mention), a custom emoji, a sticker, an attachment, a link, or the message you reply to. Up to five
 * colours with how much of the picture each takes, their complement, swatches drawn as a picture, a menu to copy one
 * and a button for the palette as text. Slash: /tools hex.
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, StickerFormatType, StringSelectMenuBuilder } from 'discord.js';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { COLOR_NAMES } from './color.js';

const NS = 'hexp';
const MAX_BYTES = 8 * 1024 * 1024;
const hex2 = (n) => Math.round(n).toString(16).padStart(2, '0');
const toHex = ([r, g, b]) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;
const fromHex = (h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
const rgbText = ([r, g, b]) => `rgb(${r}, ${g}, ${b})`;
const NAMED = Object.entries(COLOR_NAMES).map(([name, h]) => [name, fromHex(h)]);
const nearestName = (c) => NAMED.reduce((best, [name, n]) => {
    const d = (c[0] - n[0]) ** 2 + (c[1] - n[1]) ** 2 + (c[2] - n[2]) ** 2;
    return d < best[1] ? [name, d] : best;
}, ['', Infinity])[0];
const complement = ([r, g, b]) => [255 - r, 255 - g, 255 - b];

/** Only https, and never this machine or a private address. */
function safeUrl(raw) {
    try {
        const u = new URL(String(raw));
        if (u.protocol !== 'https:')
            return null;
        if (/^(localhost|.*\.local|.*\.internal)$/i.test(u.hostname) || /^[\d.]+$/.test(u.hostname) || u.hostname.includes(':'))
            return null;
        return u.href;
    }
    catch {
        return null;
    }
}
async function download(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'follow' });
    if (!res.ok)
        throw new UsageError('That picture couldn\'t be opened.');
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES)
        throw new UsageError('That picture is too big (8 MB at most).');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES)
        throw new UsageError('That picture is too big (8 MB at most).');
    return buf;
}
/** Up to five main colours, biggest first: [{ rgb, share }]. */
export async function paletteOf(buffer) {
    const sharp = (await import('sharp')).default;
    const { data, info } = await sharp(buffer, { animated: false }).resize(96, 96, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
        .catch(() => { throw new UsageError('That isn\'t a picture rival can read.'); });
    const buckets = new Map();
    let total = 0;
    for (let i = 0; i < data.length; i += info.channels) {
        if (data[i + 3] < 125)
            continue;
        const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
        const b = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
        b.r += data[i];
        b.g += data[i + 1];
        b.b += data[i + 2];
        b.n += 1;
        buckets.set(key, b);
        total += 1;
    }
    if (!total)
        throw new UsageError('That picture is see-through all over.');
    const sorted = [...buckets.values()].sort((a, b) => b.n - a.n).map((b) => ({ rgb: [b.r / b.n, b.g / b.n, b.b / b.n].map(Math.round), n: b.n }));
    const picked = [];
    for (const c of sorted) {
        const near = picked.find((p) => Math.hypot(p.rgb[0] - c.rgb[0], p.rgb[1] - c.rgb[1], p.rgb[2] - c.rgb[2]) < 48);
        if (near)
            near.n += c.n;
        else if (picked.length < 5)
            picked.push({ ...c });
    }
    return picked.sort((a, b) => b.n - a.n).map((p) => ({ rgb: p.rgb, share: p.n / total }));
}
/** The swatches as a picture, each labelled with its hex in a colour that reads on it. */
async function swatches(colors) {
    const sharp = (await import('sharp')).default;
    const w = 120, h = 110, gap = 12;
    const width = colors.length * w + (colors.length - 1) * gap;
    const cells = colors.map(({ rgb }, i) => {
        const x = i * (w + gap);
        const light = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) > 150;
        return `<rect x="${x}" y="0" width="${w}" height="${h}" rx="16" fill="${toHex(rgb)}"/>`
            + `<text x="${x + w / 2}" y="${h - 14}" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="15" font-weight="bold" fill="${light ? '#333333' : '#ffffff'}" fill-opacity="0.85">${toHex(rgb)}</text>`;
    }).join('');
    return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}">${cells}</svg>`)).png().toBuffer();
}
const EMOJI = /<(a?):\w{2,32}:(\d{17,20})>/;
const STICKER_OK = new Set([StickerFormatType.PNG, StickerFormatType.APNG, StickerFormatType.GIF]);
/** Where the picture comes from: { url, source, who }. */
async function sourceOf(ctx) {
    const attached = ctx.attachment();
    if (attached)
        return { url: attached.url, source: 'Image' };
    const raw = ctx.rest();
    const emoji = EMOJI.exec(raw);
    if (emoji)
        return { url: `https://cdn.discordapp.com/emojis/${emoji[2]}.${emoji[1] ? 'gif' : 'png'}?size=160`, source: 'Emoji' };
    const link = raw.match(/https:\/\/\S+/)?.[0];
    if (link) {
        const url = safeUrl(link);
        if (!url)
            throw new UsageError('Give an https link to a picture.');
        return { url, source: 'URL' };
    }
    const id = raw.match(/\d{17,20}/)?.[0];
    if (id) {
        const member = ctx.guild ? await ctx.guild.members.fetch(id).catch(() => null) : null;
        const user = member?.user ?? await ctx.client.users.fetch(id).catch(() => null);
        if (!user)
            throw new UsageError('Couldn\'t find that person.');
        return { url: (member ?? user).displayAvatarURL({ extension: 'png', size: 256, forceStatic: true }), source: 'Avatar', who: member ?? user };
    }
    // Replying to a message: its picture, sticker or emoji, or the avatar of whoever sent it.
    const replied = ctx.message?.reference?.messageId ? await ctx.message.fetchReference().catch(() => null) : null;
    if (replied) {
        const pic = replied.attachments.find((a) => a.contentType?.startsWith('image/'));
        if (pic)
            return { url: pic.url, source: 'Image' };
        const sticker = replied.stickers.find((s) => STICKER_OK.has(s.format));
        if (sticker)
            return { url: `https://media.discordapp.net/stickers/${sticker.id}.png?size=160`, source: 'Sticker' };
        const e = EMOJI.exec(replied.content ?? '');
        if (e)
            return { url: `https://cdn.discordapp.com/emojis/${e[2]}.png?size=160`, source: 'Emoji' };
        const member = replied.member ?? replied.author;
        return { url: member.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true }), source: 'Avatar', who: member };
    }
    const me = ctx.member ?? ctx.author;
    return { url: me.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true }), source: 'Avatar', who: me };
}

export const hex = defineCommand({
    name: 'hex',
    aliases: ['palette', 'dominant'],
    module: 'Utility',
    dmSafe: true,
    description: 'The colours in an avatar, emoji, sticker or picture, with a palette to copy from',
    usage: 'hex [user | emoji | link]',
    slashAttachment: 'A picture to take the colours from',
    cooldown: { uses: 4, windowMs: 15_000, scope: 'user' },
    execute: async (ctx) => {
        const from = await sourceOf(ctx);
        const colors = await paletteOf(await download(from.url));
        const main = colors[0].rgb;
        const name = nearestName(main);
        const embed = new EmbedBuilder().setColor(Number.parseInt(toHex(main).slice(1), 16))
            .setTitle(`${toHex(main)}${name ? ` · ${name}` : ''}`)
            .setDescription([
                colors.map((c, i) => `${i + 1}. ${toHex(c.rgb)} · ${rgbText(c.rgb)} (${Math.max(1, Math.round(c.share * 100))}%)`).join('\n'),
                '',
                `**Complementary:** ${toHex(complement(main))} · ${rgbText(complement(main))}`,
                `**Source:** ${from.source}`,
            ].join('\n'))
            .setImage('attachment://palette.png');
        if (from.who)
            embed.setAuthor({ name: from.who.displayName ?? from.who.username, iconURL: from.who.displayAvatarURL({ size: 64 }) });
        const hexes = colors.map((c) => toHex(c.rgb));
        return ctx.send({
            embeds: [embed],
            files: [new AttachmentBuilder(await swatches(colors), { name: 'palette.png' })],
            components: [
                new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'copy')).setPlaceholder('Copy a color')
                    .addOptions(colors.map((c) => ({ label: toHex(c.rgb), value: toHex(c.rgb), description: rgbText(c.rgb) })))),
                new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid.build(NS, 'text', hexes.map((h) => h.slice(1)).join('.'))).setLabel('Palette as text').setStyle(ButtonStyle.Secondary)),
            ],
        });
    },
});
export function registerHex(client) {
    client.registerComponent({
        namespace: NS,
        anywhere: true,
        async execute(interaction, [action, list]) {
            if (action === 'copy' && interaction.isStringSelectMenu())
                return interaction.reply({ content: interaction.values[0], flags: MessageFlags.Ephemeral });
            if (action === 'text' && interaction.isButton()) {
                const hexes = String(list ?? '').split('.').filter((h) => /^[0-9a-f]{6}$/i.test(h)).map((h) => `#${h}`);
                return interaction.reply({ content: `\`\`\`\n${hexes.map((h) => `${h}  ${rgbText(fromHex(h))}`).join('\n')}\n\`\`\``, flags: MessageFlags.Ephemeral });
            }
        },
    });
}
export const _test = { swatches };
