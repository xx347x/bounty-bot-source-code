/**
 * The Minecraft card (hesis, 2026-11-24, with a screenshot of another bot's: "update lookups, I like these"):
 * the name with the player's UUID under it and their head on the right, the whole skin rendered full body
 * under that, then NameMC and Download skin (Cape too, when there is one).
 *
 * Data: Mojang's public API through `/v1/minecraft/profile` (core/lookup/providers/minecraft.js). The renders
 * are mc-heads.net's, made from the player's own skin. There is no Minecraft mark in the title: Mojang's logo
 * is not in the icon set the bot uses, and it isn't drawn by hand.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SectionBuilder, TextDisplayBuilder, ThumbnailBuilder } from 'discord.js';
import { UsageError } from '../../core/errors.js';
import { emoji, hasIcon } from '../../core/emoji.js';
import { bountyApi } from '../../core/lookup/index.js';

/** Mojang hands texture links out as http; the same files are served over https. */
const secure = (u) => String(u).replace(/^http:\/\//i, 'https://');
const esc = (s) => String(s ?? '').replace(/([\\*_~`|>[\]])/g, '\\$1');

export async function minecraftCard(ctx) {
    const username = ctx.args[0]?.trim();
    if (!username)
        throw new UsageError('Give a Minecraft Java username.', 'Example: `minecraft Notch`');
    const p = await bountyApi('/v1/minecraft/profile', { username }, 300);
    const flat = String(p.uuid).replace(/-/g, '');
    const namemc = p.namemc ?? `https://namemc.com/profile/${flat}`;
    const c = new ContainerBuilder();
    c.addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent([
            `## ${emoji('game')} [${esc(p.name)}](${namemc})`,
            `\`${p.uuid}\``,
            `-# ${[p.skin_type ?? null, p.has_cape ? 'has a cape' : null].filter(Boolean).join(' · ') || 'Minecraft Java'}`,
        ].join('\n')))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(`https://mc-heads.net/avatar/${flat}/128`)));
    c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder()
        .setURL(`https://mc-heads.net/body/${flat}/400`).setDescription(`${p.name}'s skin, full body`)));
    const buttons = [];
    const nm = new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(namemc).setLabel('NameMC');
    if (hasIcon('brand_namemc'))
        nm.setEmoji(emoji('brand_namemc'));
    buttons.push(nm);
    if (p.skin)
        buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(secure(p.skin)).setLabel('Download skin').setEmoji(emoji('image')));
    if (p.cape)
        buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(secure(p.cape)).setLabel('Cape'));
    c.addActionRowComponents(new ActionRowBuilder().addComponents(...buttons));
    return ctx.send({ components: [c], flags: MessageFlags.IsComponentsV2, keepIcons: true, allowedMentions: { parse: [] } });
}
