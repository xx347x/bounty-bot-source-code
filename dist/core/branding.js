/**
 * Every embed the bot sends is built here. Commands never construct an
 * EmbedBuilder directly — that is how colour drift and inconsistent footers
 * creep into a bot with 200 commands.
 */
import { emoji, iconUrl } from './emoji.js';
import { SKY, STATUS_ACCENT } from './v2.js';
import { ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, SectionBuilder, ThumbnailBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, } from 'discord.js';
/** Brand palette: clean greys and white. Cards are clear (no accent); icons are white with grey details. */
export const PALETTE = {
    /** No accent: the clear house card. */
    sky: SKY,
    /** The house grey, for the few cards that wear an accent. */
    skyDeep: 0x80848e,
    skyPale: 0xdbdee1,
    void: 0x0b0b0c,
    deep: 0x151517,
    /** bounty's cat (2026-11-25): its fur and the rose of the website's lit words. */
    violet: 0x5a444e,
    lilac: 0xc99bb0,
    /** Was the lavender of the old icons; now the light grey of the new ones. */
    lavender: 0xb5bac1,
    success: 0x5bd6a0,
    warn: 0xe8b44d,
    danger: 0xf0566b,
    /**
     * Discord's own embed background. Using it as the embed colour makes the
     * coloured stripe down the left disappear, so the embed reads as one clean
     * block instead of a card with a line on it.
     */
    invisible: 0x2b2d31,
    /** Kept for old call sites; both now mean "no accent". */
    grey: SKY,
    pink: SKY,
    /**
     * Muted per-purpose tints. Barely-there on purpose — enough that a
     * giveaway and a ban notice are not identical at a glance, not so much
     * that a busy channel looks like a fruit bowl.
     */
    tintGiveaway: 0x3a2f1e,
    tintModeration: 0x3a2424,
    tintSecurity: 0x24303a,
    tintEconomy: 0x2f3324,
    tintMusic: 0x33262c,
    tintSocial: 0x24333a,
};
/** A hairline divider. Thin box-drawing, not em dashes, so it stays 1px. */
export const divider = (width = 30) => `\n${'─'.repeat(width)}\n`;
/** Divider with a sparkle icon sitting in the middle. */
export const starDivider = (width = 14) => `\n${'─'.repeat(width)} ${emoji('sparkle2')} ${'─'.repeat(width)}\n`;
/** Small chevron, for bullet points and field prefixes. */
export const STAR = '▸';
/**
 * A card with a genuine hairline separator.
 *
 * A text divider — a run of box-drawing characters — wraps onto a second line
 * on narrow screens and looks broken. Components V2 draws a real 1px rule
 * that always spans the card exactly, which is what this uses.
 *
 * `sections` are rendered in order with a separator between each.
 */
/** Discord only accepts http, https or attachment URLs for media. */
const usableUrl = (url) => typeof url === 'string' && /^(https?|attachment):/.test(url);
export function card(opts) {
    // No accent color, on purpose: every reference screenshot (Seize's
    // botinfo, Heist's discord/roblox/X cards) is a single flat container
    // with no colored line down the left edge. `opts.colour` is accepted but
    // intentionally unused — commands that used to pass Spotify green or a
    // role's color no longer need to stop doing so.
    // Clear cards: no coloured stripe down the edge.
    const container = new ContainerBuilder();
    const sections = opts.sections.filter((x) => Boolean(x));
    sections.forEach((text, i) => {
        if (i > 0) {
            container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
        }
        // A thumbnail has to be attached to a section component to sit beside
        // the text rather than below it.
        if (i === 0 && usableUrl(opts.thumbnail)) {
            container.addSectionComponents(new SectionBuilder()
                .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
                .setThumbnailAccessory(new ThumbnailBuilder().setURL(opts.thumbnail)));
        }
        else {
            container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
        }
    });
    if (usableUrl(opts.image)) {
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(opts.image)));
    }
    if (opts.buttons)
        container.addActionRowComponents(opts.buttons);
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
}
/** Every module shares the clear house look now. */
export function tintFor(_module) {
    return SKY;
}
/**
 * A stat line for lookup embeds: an emoji, a bold label, and the value in
 * inline code. Code formatting matters — it makes IDs and counts scannable
 * and tappable-to-copy rather than melting into the prose.
 */
export const stat = (icon, label, value) => `${icon} **${label}:** \`${value}\``;
/** A section heading with an icon, used above a stat block. */
export const heading = (icon, text) => `### ${icon}  ${text}`;
/** Same, but for a value that should stay plain — a mention or a link. */
export const statPlain = (icon, label, value) => `${icon} **${label}:** ${value}`;
/** Joins stat lines into the block used under the divider. */
export const statBlock = (...lines) => lines.filter(Boolean).join('\n');
export const bold = (text) => `**${text}**`;
const TONE_COLOR = {
    success: PALETTE.success,
    warn: PALETTE.warn,
    danger: PALETTE.danger,
    live: PALETTE.lilac,
};
/** Font Awesome icons prefixed to a description, looked up when used. */
const GLYPH_ICONS = { success: 'check2', warn: 'warn2', danger: 'cross2', live: 'dot' };
export const GLYPH = new Proxy({}, {
    get: (_t, tone) => (GLYPH_ICONS[tone] ? `${emoji(GLYPH_ICONS[tone])} ` : ''),
});
/**
 * The colour of an embed (and of the card made from it).
 *
 * Tone picks it again since 2026-11-28 (hesis: "if bounty responds it has done it make the color green. And if it
 * can't, red, ect."): done is green, a warning amber, a failure red (STATUS_ACCENT in v2.js), whatever colour the
 * server or person chose, because the colour is the answer there. Everything else keeps one look: the colour someone
 * chose with `,embedcolor`, else none. (From 2026-11 until then every embed was the same colour.)
 */
/** Colours that were the default at some point, so they mean "not chosen". */
const LEGACY_DEFAULTS = new Set(['272727', '555555', '5B2E9D', '2B2D31', '5BD6A0', 'F27CB1', '6CC4FF']);
/**
 * The accent someone chose with `,embedcolor` (their own first, then the
 * server's), or undefined when nobody chose one. Cards that have a colour of
 * their own (the help menu, role menus) use it when it is set, so a server's
 * colour reaches them too.
 */
export function chosenAccent(guildConfig, userConfig) {
    for (const raw of [userConfig?.embedColor, guildConfig?.embedColor]) {
        if (!raw || LEGACY_DEFAULTS.has(String(raw).replace('#', '').toUpperCase()))
            continue;
        const n = Number.parseInt(String(raw).replace('#', ''), 16);
        if (!Number.isNaN(n))
            return n;
    }
    return undefined;
}
function resolveColor(ctx, tone) {
    if (STATUS_ACCENT[tone] !== undefined)
        return STATUS_ACCENT[tone];
    const raw = ctx.userConfig?.embedColor ?? ctx.guildConfig?.embedColor;
    // A stored value that only ever came from an old default is not a choice,
    // so it must not stop the current default applying.
    const hex = raw && LEGACY_DEFAULTS.has(raw.toUpperCase()) ? null : raw;
    // `,embedcolor invisible` stores this sentinel.
    if (hex && hex.toUpperCase() === '2B2D31')
        return PALETTE.invisible;
    if (!hex)
        return PALETTE.invisible;
    const parsed = Number.parseInt(hex.replace('#', ''), 16);
    return Number.isNaN(parsed) ? PALETTE.invisible : parsed;
}
/**
 * The small mark stamped into embed footers. Set on ready from the bot's own
 * avatar URL, which is always reachable and needs no hosting. Overridable with
 * BRAND_ICON_URL once the website is live.
 */
let brandIcon = process.env.BRAND_ICON_URL || undefined;
export function setBrandIcon(url) { if (!process.env.BRAND_ICON_URL)
    brandIcon = url; }
/**
 * The small picture beside a footer. bounty has no logo for now (hesis, 2026-11-22: text only until he
 * has one), so footers are text unless BRAND_ICON_URL is set. Set that to a picture address to bring one back.
 */
export const getBrandIcon = () => process.env.BRAND_ICON_URL || undefined;
/**
 * bounty's logo as a picture address, for a card's thumbnail or the checkout page, or null when there is none.
 */
export function brandLogoUrl(client = null, size = 256) {
    // No logo for now: every caller lays its card out as text when this is null. BRAND_ICON_URL brings one back.
    return process.env.BRAND_ICON_URL || null;
}
export function buildEmbed(ctx, opts) {
    const tone = opts.tone ?? 'neutral';
    const embed = new EmbedBuilder().setColor(opts.color ?? resolveColor(ctx, tone));
    // No default author byline. A command can still set one explicitly
    // (opts.author = {...}) when the author line is the point of the embed,
    // but the invoker is no longer stamped onto every reply by default.
    if (opts.author) {
        embed.setAuthor({ name: opts.author.name, iconURL: opts.author.iconURL, url: opts.author.url });
    }
    if (opts.title)
        embed.setTitle(opts.title);
    if (opts.url)
        embed.setURL(opts.url);
    if (opts.description)
        embed.setDescription(GLYPH[tone] + opts.description);
    // Field labels are plain text: an icon on every label was decoration, not information.
    if (opts.fields?.length)
        embed.addFields(opts.fields);
    if (opts.thumbnail)
        embed.setThumbnail(opts.thumbnail);
    if (opts.image)
        embed.setImage(opts.image);
    // No default brand stamp. A footer only appears when a command sets one
    // on purpose (a disclaimer like "Generated · not a real message", or a
    // server owner's own configured footer text) — never as decoration.
    const custom = ctx.guildConfig?.footerText;
    const footerText = opts.footer ?? custom ?? undefined;
    const icon = ctx.guildConfig?.footerIconUrl ?? getBrandIcon();
    if (footerText) {
        embed.setFooter({ text: footerText, iconURL: icon });
    }
    const wantsTimestamp = opts.timestamp ?? ctx.guildConfig?.timestampStyle !== 'none';
    if (wantsTimestamp)
        embed.setTimestamp();
    return embed;
}
/* ------------------------------------------------------------ formatting */
/** Discord relative timestamp: renders in the reader's own locale and clock. */
export const ts = (date, style = 'R') => `<t:${Math.floor((date instanceof Date ? date.getTime() : date) / 1000)}:${style}>`;
/** 3661000 → "1h 1m 1s". Used by giveaways, timeouts and cooldowns alike. */
export function humanDuration(ms) {
    if (ms < 1000)
        return `${ms}ms`;
    const units = [
        [86_400_000, 'd'], [3_600_000, 'h'], [60_000, 'm'], [1000, 's'],
    ];
    const parts = [];
    let left = ms;
    for (const [size, label] of units) {
        const value = Math.floor(left / size);
        if (value > 0) {
            parts.push(`${value}${label}`);
            left -= value * size;
        }
        if (parts.length === 2)
            break;
    }
    return parts.join(' ') || '0s';
}
/** A text progress bar, used by `,spotify` and `,rank`. */
export function progressBar(fraction, width = 14) {
    const filled = Math.round(Math.min(Math.max(fraction, 0), 1) * width);
    return '─'.repeat(Math.max(filled - 1, 0)) + (filled > 0 ? '◉' : '') + '─'.repeat(width - filled);
}
/**
 * A progress bar as one unbroken line: heavy for the part played, thin for the rest (━━━━━━──────).
 * Box-drawing characters join up with no gaps in Discord's code font, which emoji pieces never do,
 * so put it in `code` or a code block, where every phone and desktop draws it the same width.
 */
export function lineBar(fraction, width = 20) {
    const ratio = Math.min(Math.max(Number(fraction) || 0, 0), 1);
    const filled = Math.round(ratio * width);
    return '━'.repeat(filled) + '─'.repeat(width - filled);
}
export const buttonRow = (...buttons) => new ActionRowBuilder().addComponents(buttons);
export const selectRow = (menu) => new ActionRowBuilder().addComponents(menu);
export function button(opts) {
    const b = new ButtonBuilder().setStyle(opts.url ? ButtonStyle.Link : opts.style ?? ButtonStyle.Secondary);
    if (opts.url)
        b.setURL(opts.url);
    else
        b.setCustomId(opts.id);
    if (opts.label)
        b.setLabel(opts.label);
    if (opts.emoji)
        b.setEmoji(opts.emoji);
    if (opts.disabled)
        b.setDisabled(true);
    return b;
}
//# sourceMappingURL=branding.js.map