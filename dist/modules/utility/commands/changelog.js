/**
 * /changelog: what's new in bounty.
 *
 *   /changelog              the newest update
 *   /changelog update:#20   an older one
 *
 * A plain Discord-style Components V2 card, like rival.cx/changelog: the rival.cx strip, the
 * version, title, headline, New / Improvement / Fix tags, date and author (their avatar, round, on
 * the right), then each section with every feature quoted and a small "How:" line. A version picker
 * and Older / Newer buttons move between updates. Anyone can use the buttons; someone who didn't run the command gets their own
 * private copy instead of changing the original.
 *
 * The updates themselves are in ../update-log.js (newest first). Add a new one at the top there.
 */
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder,
    MessageFlags, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder,
} from 'discord.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import { cid } from '../../../core/client.js';
import { getGuildConfig } from '../../../db/index.js';
import { UPDATES } from '../update-log.js';

const NS = 'changelog';
/** Whose avatar is on the header: the person who writes the updates (hesis, as on rival.cx/changelog). CHANGELOG_AUTHOR_ID in .env changes it. */
const AUTHOR_ID = () => (/^\d{17,20}$/.test(process.env.CHANGELOG_AUTHOR_ID ?? '') ? process.env.CHANGELOG_AUTHOR_ID : '1502542760731869235');
const SUPPORT_URL = process.env.SUPPORT_INVITE_URL ?? 'https://discord.gg/yvNUk6tEHa';
const siteUrl = () => (process.env.PUBLIC_URL || 'https://rival.cx').replace(/\/+$/, '');

const text = (s) => new TextDisplayBuilder().setContent(s);
const rule = (divider = true) => new SeparatorBuilder().setDivider(divider).setSpacing(SeparatorSpacingSize.Small);
const unix = (iso) => Math.floor(new Date(`${iso}T12:00:00Z`).getTime() / 1000);
const withIcon = (b, name) => {
    try {
        return b.setEmoji(emoji(name));
    }
    catch {
        return b;
    }
};

let authorCache = { at: 0, user: null };
async function author(client) {
    if (authorCache.user && Date.now() - authorCache.at < 30 * 60_000)
        return authorCache.user;
    const user = await client.users.fetch(AUTHOR_ID()).catch(() => null);
    authorCache = { at: Date.now(), user };
    return user;
}

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'assets');
/** The thin rival.cx strip that also tops /botinfo. */
let stripCache;
async function strip() {
    if (stripCache !== undefined)
        return stripCache;
    stripCache = await readFile(path.join(ASSETS, 'botinfo-banner.png')).catch(() => null);
    return stripCache;
}
/** The author's avatar cut into a circle (transparent corners), so the thumbnail shows round. */
const circles = new Map();
async function circleAvatar(url) {
    if (!url)
        return null;
    if (circles.has(url))
        return circles.get(url);
    let out = null;
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (res.ok) {
            const { default: sharp } = await import('sharp');
            const mask = Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="128" fill="#fff"/></svg>');
            out = await sharp(Buffer.from(await res.arrayBuffer())).resize(256, 256, { fit: 'cover' })
                .composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
        }
    }
    catch { /* thumbnail is optional */ }
    if (circles.size > 20)
        circles.clear();
    circles.set(url, out);
    return out;
}

const TAG_ICON = { new: 'sparkle2', improvement: 'bolt', fix: 'hammer' };
const tagLine = (tags = []) => tags.map((t) => `${emoji(TAG_ICON[String(t).toLowerCase()] ?? 'tag')} **${t}**`).join('  ');
const dateLong = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * The whole card for update number `index` (0 = newest), with controls owned by `ownerId`.
 *
 *   [ rival.cx strip ]
 *   ─────────────
 *   bounty 5.19.0 · Premium, pfps & drops          ( author, round )
 *   headline
 *   New  Improvement · 14 November 2026 · by @hesis
 *   ─────────────
 *   **New generators**
 *   > Fake report: …
 *   > -# How: `/generate fake-report …`
 *   …
 *   ─────────────
 *   [ Jump to a version v ]
 *   [ < Older ] [ Newer > ] [ Full changelog ]
 */
export async function changelogMessage(client, prefix, index, ownerId) {
    const i = Math.min(Math.max(0, index), UPDATES.length - 1);
    const u = UPDATES[i];
    const fill = (s) => String(s).replaceAll('{p}', prefix);
    const who = await author(client);
    const [banner, face] = await Promise.all([
        strip(), circleAvatar((who ?? client.user)?.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true })),
    ]);
    const files = [];
    const c = new ContainerBuilder();
    if (banner) {
        files.push(new AttachmentBuilder(banner, { name: 'changelog-banner.png' }));
        c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://changelog-banner.png')))
            .addSeparatorComponents(rule());
    }
    const head = text([
        `### rival ${u.version ?? `#${u.number}`}${i === 0 ? ' · latest' : ''}`,
        `**${u.title}**`,
        fill(u.headline),
        `-# ${tagLine(u.tags)}${u.tags?.length ? ' · ' : ''}${dateLong(u.date)}${who ? ` · by <@${who.id}>` : ''}`,
    ].join('\n'));
    if (face) {
        files.push(new AttachmentBuilder(face, { name: 'changelog-author.png' }));
        c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(head).setThumbnailAccessory(new ThumbnailBuilder().setURL('attachment://changelog-author.png')));
    }
    else
        c.addTextDisplayComponents(head);
    c.addSeparatorComponents(rule());
    const blocks = u.sections.map((section) => {
        const lines = [`**${emoji(section.emoji)} ${section.title}**`];
        for (const item of section.items) {
            const t = typeof item === 'string' ? item : item.text;
            lines.push(`> ${fill(t)}`);
            if (typeof item !== 'string' && item.how)
                lines.push(`> -# How: \`${fill(item.how).replace(/`/g, "'")}\``);
        }
        return lines.join('\n');
    });
    c.addTextDisplayComponents(text(blocks.join('\n\n')));
    c.addSeparatorComponents(rule());
    if (UPDATES.length > 1) {
        c.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(cid.build(NS, 'pick', ownerId)).setPlaceholder('Jump to a version')
            .addOptions(UPDATES.slice(0, 25).map((x, n) => ({
                label: `${x.version ?? `#${x.number}`} · ${x.title}`.slice(0, 100),
                description: `${dateLong(x.date)}${x.tags?.length ? ` · ${x.tags.join(', ')}` : ''}`.slice(0, 100),
                value: String(n), default: n === i,
            })))));
    }
    c.addActionRowComponents(new ActionRowBuilder().addComponents(
        withIcon(new ButtonBuilder().setCustomId(cid.build(NS, 'go', i + 1, ownerId)).setLabel('Older').setStyle(ButtonStyle.Secondary).setDisabled(i >= UPDATES.length - 1), 'back'),
        withIcon(new ButtonBuilder().setCustomId(cid.build(NS, 'go', i - 1, ownerId)).setLabel('Newer').setStyle(ButtonStyle.Secondary).setDisabled(i === 0), 'next'),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Full changelog').setURL(`${siteUrl()}/changelog`),
        ...(/^https:\/\//.test(SUPPORT_URL) ? [new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Support').setURL(SUPPORT_URL)] : []),
    ));
    return { components: [c], files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, keepIcons: true };
}

export const changelog = defineCommand({
    name: 'changelog',
    aliases: ['changes', 'whatsnew', 'patchnotes', 'news'],
    module: 'Utility',
    dmSafe: true,
    description: "What's new in bounty: the latest updates, with how to use each feature",
    usage: 'changelog [version]',
    examples: ['changelog', 'changelog 5.18.0'],
    slashOptions: [{
        name: 'update', description: 'An older update (the newest by default)', type: 'string',
        choices: UPDATES.slice(0, 25).map((u) => ({ name: `${u.version ?? `#${u.number}`} · ${u.title}`.slice(0, 100), value: String(u.number) })),
    }],
    cooldown: { uses: 3, windowMs: 10_000 },
    execute: async (ctx) => {
        const raw = ctx.interaction?.isChatInputCommand?.() ? ctx.interaction.options.getString('update') : ctx.args[0];
        let index = 0;
        if (raw) {
            const want = String(raw).trim().replace(/^[#v]/i, '');
            index = UPDATES.findIndex((u) => String(u.number) === want || u.version === want);
            if (index < 0)
                throw new UsageError(`There is no update #${String(raw).replace(/^#/, '').slice(0, 10)}.`, `Try ${UPDATES.slice(0, 3).map((u) => `\`${u.version ?? u.number}\``).join(', ')}.`);
        }
        return ctx.send(await changelogMessage(ctx.client, ctx.guildConfig?.prefix ?? ',', index, ctx.author.id));
    },
});

/** Older / Newer / the picker. */
export function registerChangelog(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, a, b]) {
            let index;
            let owner;
            if (action === 'go') {
                index = Number(a);
                owner = b;
            }
            else if (action === 'pick' && interaction.isStringSelectMenu?.()) {
                index = Number(interaction.values?.[0]);
                owner = a;
            }
            else
                return;
            if (!Number.isInteger(index))
                return;
            const prefix = interaction.guildId ? (await getGuildConfig(interaction.guildId).catch(() => null))?.prefix ?? ',' : ',';
            // Someone else's card: give them their own private copy instead of flipping theirs.
            if (owner !== interaction.user.id) {
                const { keepIcons, ...body } = await changelogMessage(interaction.client, prefix, index, interaction.user.id);
                return interaction.reply({ ...body, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
            }
            await interaction.deferUpdate();
            const { keepIcons, ...body } = await changelogMessage(interaction.client, prefix, index, owner);
            return interaction.editReply({ ...body, attachments: [] });
        },
    });
}
