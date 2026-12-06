/**
 * Update.
 *
 * Posts the release notes from ../update-log.js as a Components V2 card. It never pings anyone
 * (hesis, 2026-11-23: no pings in updates): no @everyone, no role, whatever UPDATE_PING says. Only
 * the bounty developer can run it, and it has no slash command: it is not for server members, and
 * the slash list is full anyway.
 *
 *   ,updatelog           post in the changelog channel
 *                        (here, if this server does not have that channel)
 *   ,updatelog #channel  post in another channel
 *   ,updatelog preview   post here, to check how it looks
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, PermissionFlagsBits, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { PermissionError, UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import { UPDATE_LOG } from '../update-log.js';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'assets');

/**
 * Who may post update logs: bounty's owner, hesis (its developer, 1502542760731869235; added 2026-11-23
 * when the command turned him away), and anyone in DEVELOPER_IDS in .env.
 */
const UPDATE_POSTERS = new Set(['1524897264055746560', '1502542760731869235']);
const mayPost = (id) => UPDATE_POSTERS.has(id) || String(process.env.DEVELOPER_IDS ?? '').split(',').map((s) => s.trim()).includes(id);
/**
 * Where updates go: the main bounty server's updates channel. bounty posts each new one there by itself
 * (core/updatefeed.js); `,updatelog` still posts by hand.
 */
export const CHANGELOG_CHANNEL = process.env.UPDATE_CHANNEL_ID ?? '1550476157185556480';
const SUPPORT_URL = process.env.SUPPORT_INVITE_URL ?? 'https://discord.gg/yvNUk6tEHa';
const BANNER = 'bounty-update.jpg';

const site = () => (process.env.PUBLIC_URL || 'https://rival.cx').replace(/\/+$/, '');

/**
 * The update card: the banner, "bounty update #58" with the headline and date, each section with its
 * items (and how to try them), then links. Never a ping: `ping` is accepted from older callers and ignored.
 */
export async function updateMessage(client, prefix, { ping, log = UPDATE_LOG } = {}) {
    const date = new Date(`${log.date}T12:00:00Z`);
    const when = `<t:${Math.floor(date.getTime() / 1000)}:D>`;
    const fill = (s) => s.replaceAll('{p}', prefix);
    const art = await readFile(path.join(ASSETS, 'banner.jpg')).catch(() => null);

    const container = new ContainerBuilder();
    if (art)
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${BANNER}`).setDescription('rival')));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${emoji('bullhorn')}  ${log.title}\n${fill(log.headline)}\n-# Update #${log.number} · v${log.version} · ${when}`));
    for (const section of log.sections) {
        container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent([`### ${emoji(section.emoji)}  ${section.title}`, ...section.items.map((item) => (typeof item === 'string'
            ? (item.startsWith('-# ') ? fill(item) : `${emoji('dot')} ${fill(item)}`)
            : `${emoji('dot')} ${fill(item.text)}${item.how ? `\n-# Try \`${fill(item.how)}\`` : ''}`))].join('\n')));
    }
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${emoji('info')} Run \`${prefix}help\` to see everything rival can do.`));
    const links = [
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Read it on the site').setURL(`${site()}/changelog/${log.number}`).setEmoji(emoji('book')),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Dashboard').setURL(`${site()}/dashboard`).setEmoji(emoji('settings')),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Commands').setURL(`${site()}/commands`).setEmoji(emoji('list')),
    ];
    if (/^https:\/\//.test(SUPPORT_URL))
        links.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Support').setURL(SUPPORT_URL).setEmoji(emoji('hello')));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(links));

    void ping;
    return {
        components: [container],
        files: art ? [new AttachmentBuilder(art, { name: BANNER })] : [],
        flags: MessageFlags.IsComponentsV2,
        // Nobody is pinged, even if the notes mention @everyone, a role or a person.
        allowedMentions: { parse: [], roles: [], users: [] },
    };
}

export const update = defineCommand({
    // Was `,update` until 2026-12-04, when `update` became the Roblox update (modules/roverify).
    name: 'updatelog',
    aliases: ['postupdate', 'publishupdate'],
    module: 'Utility',
    description: 'Post the latest rival update log (rival developer only)',
    usage: 'updatelog [#channel | preview]',
    examples: ['updatelog', 'updatelog #announcements', 'updatelog preview'],
    // Prefix only: see the note at the top.
    slash: false,
    hidden: true,
    execute: async (ctx) => {
        if (!mayPost(ctx.author.id))
            throw new PermissionError('Only the rival developer can post update logs.', `Your ID is \`${ctx.author.id}\`.`);
        const preview = ctx.args[0]?.toLowerCase() === 'preview';
        const channelId = ctx.args[0]?.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(ctx.args[0] ?? '') ? ctx.args[0] : null);
        // No channel given: the changelog channel when this server has it, otherwise here.
        const changelog = !preview && !channelId ? ctx.guild?.channels.cache.get(CHANGELOG_CHANNEL) : null;
        const target = channelId ? ctx.guild?.channels.cache.get(channelId) : changelog ?? ctx.channel;
        if (!target?.isTextBased())
            throw new UsageError('That is not a text channel in this server.');
        const perms = ctx.guild ? target.permissionsFor(ctx.me) : null;
        if (perms && !perms.has(PermissionFlagsBits.SendMessages))
            throw new UsageError(`rival cannot send messages in ${target}.`);
        await target.send(await updateMessage(ctx.client, ','));
        await ctx.message?.delete().catch(() => undefined);
        // A short note when it went elsewhere; otherwise the announcement itself is the reply.
        if (target.id !== ctx.channel.id) {
            const note = `Posted in ${target}.`;
            const reply = await ctx.channel.send({ content: note, plain: true, allowedMentions: { parse: [] } }).catch(() => null);
            if (reply)
                setTimeout(() => reply.delete().catch(() => undefined), 8000);
        }
    },
});
