/**
 * Shared logic for `/generate fake-message`, `/generate convo` and `/generate fake-profile`.
 *
 * - the option lists (what Discord shows in the slash command, and what the typed
 *   `--flag` form accepts)
 * - turning those options plus the chosen users into the plain data the renderers
 *   (core/fakemessage.js, core/fakeprofile.js) draw
 *
 * Kept out of `commands/` on purpose: the command registry loads every file in
 * there, and this one exports no commands.
 */
import { starText } from '../../core/premium.js';
import { UsageError } from '../../core/errors.js';
import { parseHex } from '../../core/command.js';
import {
    emojiAt, emojiFromName, hexColour, loadImage, mentionMark, RenderUnavailableError,
} from '../../core/canvaskit.js';
import { logger } from '../../core/logger.js';
import { decorationUrlOf, nameLookOf, serverTagOf } from '../../core/usercard.js';
import { emoji } from '../../core/emoji.js';
import { getUserConfig } from '../../db/index.js';
import { ageBadge } from '../../core/badges.js';
import { connectionKey, connectionNames } from '../../core/fakeconnections.js';
import { NAME_EFFECT_CHOICES, NAME_FONT_CHOICES, nameStyleOf, parseColourSpec } from '../../core/namestyle.js';
import { readFile } from 'node:fs/promises';
import { compact, countText, seedOf } from '../../core/socialkit.js';
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder,
    MediaGalleryItemBuilder, MessageFlags, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder,
} from 'discord.js';

/* ------------------------------------------------- the card under every generator */

export const GEN_NS = 'gen';
const DISCLOSURE = 'This image has been generated with **Rival** for entertainment purposes.\nYou can always toggle Media Consent in `/settings`.';

/** The small grey disclosure line, shared by the result card and the Customize panel. */
export const disclosureNote = () => new TextDisplayBuilder().setContent(`-# ${DISCLOSURE.replace(/\n/g, '\n-# ')}`);

/** The Customize button. `sid` is the session made in gencustomize.js; the panel it opens is built there. */
export const customizeRow = (sid) => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`bounty:${GEN_NS}:customize:${sid}`).setLabel('Customize').setStyle(ButtonStyle.Secondary).setEmoji(emoji('gi_customize')),
);

/**
 * The reply every image generator ends with: the picture shown large, then a
 * card holding the small disclosure line and the Customize button. The label
 * lives here rather than inside the image, so the picture stays clean.
 */
export function generatedCard(png, name, sid) {
    const file = new AttachmentBuilder(png, { name });
    const gallery = new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${name}`));
    const card = new ContainerBuilder().addTextDisplayComponents(disclosureNote());
    if (sid)
        card.addActionRowComponents(customizeRow(sid));
    return { components: [gallery, card], flags: MessageFlags.IsComponentsV2, files: [file], attachments: [] };
}

/** The same disclosure under the generators that make text or a link rather than a picture. */
export function generatedText(text, { image = null, sid = null } = {}) {
    const container = new ContainerBuilder();
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
    if (image)
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(image)));
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(disclosureNote());
    if (sid)
        container.addActionRowComponents(customizeRow(sid));
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

/* ------------------------------------------------------------ option lists */

/** The four looks /generate fake-profile can draw. */
export const PROFILE_LAYOUT_CHOICES = [
    { name: 'Mobile profile', value: 'mobile' },
    { name: 'Popout (compact card)', value: 'popout' },
    { name: 'Full profile', value: 'full' },
    { name: 'Classic card', value: 'classic' },
];
export const PROFILE_TAB_CHOICES = [
    { name: 'Activity', value: 'activity' },
    { name: 'Mutual Friends', value: 'friends' },
    { name: 'Mutual Servers', value: 'servers' },
];
export const THEME_CHOICES = [{ name: 'Dark', value: 'dark' }, { name: 'Light', value: 'light' }];
export const FONT_CHOICES = [
    { name: 'Default', value: 'default' },
    { name: 'Comic Sans', value: 'comic-sans' },
    { name: 'Impact', value: 'impact' },
    { name: 'Times New Roman', value: 'times-new-roman' },
    { name: 'Papyrus', value: 'papyrus' },
];
export const STATUS_CHOICES = [
    { name: 'Online', value: 'online' },
    { name: 'Idle', value: 'idle' },
    { name: 'Do Not Disturb', value: 'dnd' },
    { name: 'Offline', value: 'offline' },
];

const opt = (name, description, extra = {}) => ({ name, description, ...extra });

/** The styling and content options shared by fake-message and convo (the first four differ). */
const SHARED_STYLE = [
    opt('theme', 'Dark or light', { choices: THEME_CHOICES }),
    opt('display_font', 'Message font', { choices: FONT_CHOICES, aliases: ['font'] }),
];
/** Discord Display Name Styles: font, effect and colour(s). One colour is solid, two a gradient, five a prism. */
const NAME_STYLE = [
    opt('name_font', 'Display name font', { choices: NAME_FONT_CHOICES }),
    opt('name_effect', 'Display name effect', { choices: NAME_EFFECT_CHOICES }),
    opt('name_color', 'Name colour #hex (two: gradient)', { maxLength: 80, aliases: ['name_colour'] }),
];
const MESSAGE_EXTRAS = [
    opt('timestamp', 'Timestamp, like 16:32', { maxLength: 40, aliases: ['time', 'ts'] }),
    opt('mention_highlight', 'Yellow mention highlight', { type: 'boolean', aliases: ['highlight'] }),
    opt('reactions', 'Reactions, like Skull:5 Fire:3', { maxLength: 300, aliases: ['react', 'reaction'] }),
    opt('divider', 'Date divider above', { type: 'boolean' }),
    opt('no_markdown', 'Show the text exactly as typed, without bold/italic/etc', { type: 'boolean', aliases: ['plain', 'raw'], typedOnly: true }),
    opt('reveal_spoilers', 'Show ||spoiler|| text instead of hiding it', { type: 'boolean', typedOnly: true }),
    opt('toggle', 'Show (edited)', { type: 'boolean', aliases: ['edited'] }),
    opt('use_username', 'Username instead of display name', { type: 'boolean' }),
    opt('hide_clantags', 'Hide the server tag', { type: 'boolean', aliases: ['hide_clantag'] }),
    opt('verified_app', 'Show the verified app checkmark badge', { type: 'boolean', typedOnly: true }),
];
const REPLY_OPTIONS = [
    opt('reply_user', 'Replying to', { type: 'user' }),
    opt('reply_author', 'Replied-to name', { maxLength: 40 }),
    opt('reply_text', 'Replied-to text', { maxLength: 300 }),
];
const EMBED_OPTIONS = [
    opt('embed_title', 'Embed title', { maxLength: 256 }),
    opt('embed_description', 'Embed description', { maxLength: 2000, aliases: ['embed_desc'] }),
    opt('embed_color', 'Embed colour #hex', { maxLength: 20, aliases: ['embed_colour'] }),
    opt('embed_fields', 'Fields: Name:Value | Name:Value', { maxLength: 1000 }),
    opt('embed_footer', 'Embed footer text', { maxLength: 200 }),
    opt('embed_image', 'Embed image', { type: 'attachment' }),
];

/** /generate fake-message: 25 options, the most Discord allows. */
export const MESSAGE_OPTIONS = [
    opt('text', 'Message text', { required: true, primary: true, maxLength: 2000 }),
    opt('user', 'The user to spoof', { type: 'user' }),
    ...SHARED_STYLE,
    ...NAME_STYLE,
    opt('image', 'Attached image', { type: 'attachment' }),
    ...MESSAGE_EXTRAS,
    ...REPLY_OPTIONS,
    opt('reply_avatar', 'Replied-to avatar', { type: 'attachment' }),
    ...EMBED_OPTIONS,
];

/**
 * /generate convo: the same look and the same switches as fake-message. Lines in
 * `text` alternate between the two people; the attachment, reply, embed, reactions
 * and (edited) mark apply to the final message.
 */
export const CONVO_OPTIONS = [
    opt('text', 'Messages split by |, alternating people', { required: true, primary: true, maxLength: 4000 }),
    opt('user', 'First person (you by default)', { type: 'user' }),
    opt('user2', 'The second person', { type: 'user' }),
    ...SHARED_STYLE,
    ...NAME_STYLE,
    opt('image', 'Attached image (last message)', { type: 'attachment' }),
    ...MESSAGE_EXTRAS,
    ...REPLY_OPTIONS,
    ...EMBED_OPTIONS,
];

/**
 * /generate fake-profile. Discord allows 25 options on the slash form; the ones marked typedOnly still work typed
 * (`--party "3 of 5"`) and from the Customize panel.
 */
export const PROFILE_OPTIONS = [
    opt('user', 'The user to spoof', { type: 'user' }),
    opt('bio', 'About Me text. \\n starts a new line', { maxLength: 400, primary: true }),
    opt('pronouns', 'Pronouns', { maxLength: 40 }),
    opt('custom_status', 'Custom status (can start with an emoji)', { maxLength: 128, aliases: ['status_text'] }),
    opt('status', 'Status', { choices: STATUS_CHOICES }),
    opt('layout', 'Mobile (default), popout, full or classic', { choices: PROFILE_LAYOUT_CHOICES }),
    opt('theme', 'Dark or light', { choices: THEME_CHOICES }),
    opt('name_font', 'Display name font', { choices: NAME_FONT_CHOICES }),
    opt('name_effect', 'Display name effect', { choices: NAME_EFFECT_CHOICES }),
    opt('name_color', 'Name colour #hex (two: gradient)', { maxLength: 80, aliases: ['name_colour'] }),
    opt('banner_color', 'Banner colour or gradient: #hex #hex', { maxLength: 80, aliases: ['banner_colour'] }),
    opt('banner', 'A banner image', { type: 'attachment' }),
    opt('profile_color', 'Card colour or gradient', { maxLength: 80, aliases: ['profile_colour', 'card_color'] }),
    opt('connections', 'Connections: spotify:name | tiktok:name', { maxLength: 400, aliases: ['connection'] }),
    opt('mutual_friends', 'A number, or @mentions / IDs', { maxLength: 400, aliases: ['mutuals'] }),
    opt('mutual_friend', 'A mutual friend', { type: 'user' }),
    opt('mutual_friend2', 'A second mutual friend', { type: 'user' }),
    opt('mutual_friend3', 'A third mutual friend', { type: 'user' }),
    opt('mutual_servers', 'A number, or IDs / invites / names split by |', { maxLength: 400 }),
    opt('playing', 'Game being played', { maxLength: 60 }),
    opt('member_since', 'Member Since, like Mar 14, 2019', { maxLength: 40 }),
    opt('added', 'Friends Since date, or on', { maxLength: 40, bare: 'on' }),
    opt('amoled', 'Pure-black AMOLED theme', { type: 'boolean' }),
    opt('show_buttons', 'Show the buttons (popout)', { type: 'boolean' }),
    opt('hide_badges', 'Hide the badges', { type: 'boolean' }),
    // Typed (`--flag`) and Customize only: the slash form is full.
    opt('tab', 'Full profile: which tab is open (Activity, Mutual Friends, Mutual Servers)', { choices: PROFILE_TAB_CHOICES, typedOnly: true }),
    opt('nitro', 'Nitro badge: auto, none, nitro, or a tier (bronze, silver, gold, platinum, diamond, emerald, ruby, opal)', { maxLength: 12, typedOnly: true }),
    opt('use_username', 'Username instead of display name', { type: 'boolean', typedOnly: true }),
    opt('hide_clantags', 'Hide the server tag', { type: 'boolean', aliases: ['hide_clantag'], typedOnly: true }),
    opt('playing_icon', 'Icon for the game', { type: 'attachment', typedOnly: true }),
    opt('party', 'Party text. Example: 3 of 5', { maxLength: 40, typedOnly: true }),
    opt('playing_time', 'Time played. Example: 1:32:10 or 2h', { maxLength: 40, typedOnly: true }),
    opt('streak', 'Streak text. Example: 7 (shows 7 day streak)', { maxLength: 40, typedOnly: true }),
    opt('trending', 'Show a Trending tag (on, or your own text)', { maxLength: 30, bare: 'on', typedOnly: true }),
    opt('ask_to_join', 'Show the Ask to Join button', { type: 'boolean', typedOnly: true }),
    opt('board', 'Mobile: show the Board tab (Main / Board / Activity)', { type: 'boolean', typedOnly: true }),
    opt('pending', 'Mobile: a sent friend request (Pending Request instead of Add Friend)', { type: 'boolean', typedOnly: true, aliases: ['pending_request', 'requested'] }),
    opt('screen', 'Mobile: what a button opens (menu, remove, ignore, report, apps, invite)', { maxLength: 30, typedOnly: true, aliases: ['open', 'sheet'] }),
    opt('apps', 'Apps screen: bot mentions or names split by | (rival by default)', { maxLength: 300, typedOnly: true }),
    opt('servers', 'Invite screen: Name:members | Name:members (the servers you own by default)', { maxLength: 500, typedOnly: true }),
];

/** The statuses the user-switcher scene can show (the profile card's "Offline" is called Invisible in Discord's own menu). */
export const SWITCHER_STATUS_CHOICES = [
    { name: 'Online', value: 'online' },
    { name: 'Idle', value: 'idle' },
    { name: 'Do Not Disturb', value: 'dnd' },
    { name: 'Invisible', value: 'invisible' },
];
/** What sits behind the menu in the user-switcher scene. */
export const SWITCHER_LAYOUTS = [
    { name: 'Chat', value: 'chat' },
    { name: 'Servers + chat', value: 'servers' },
    { name: 'Empty background', value: 'blank' },
];

/** /generate user-switcher: up to five accounts, plus what changes how it is drawn. */
export const SWITCHER_OPTIONS = [
    opt('user', 'The first account (defaults to you)', { type: 'user' }),
    opt('user2', 'A second account', { type: 'user' }),
    opt('user3', 'A third account', { type: 'user' }),
    opt('user4', 'A fourth account', { type: 'user' }),
    opt('user5', 'A fifth account', { type: 'user' }),
    opt('theme', 'Dark or Light menu', { choices: THEME_CHOICES }),
    opt('manage_accounts', 'Manage Accounts row (on by default)', { type: 'boolean', aliases: ['manage'] }),
    opt('background', 'Draw the whole Discord window (on by default)', { type: 'boolean', aliases: ['framed', 'menu_background'] }),
    opt('status', 'Your status (Do Not Disturb by default)', { choices: SWITCHER_STATUS_CHOICES }),
    opt('user_bar', 'User bar (on by default)', { type: 'boolean', aliases: ['userbar'] }),
    opt('cursor', 'Mouse cursor (on by default)', { type: 'boolean' }),
];

export const APPLY_STATUS_CHOICES = [
    { name: 'Approved', value: 'approved' },
    { name: 'Denied', value: 'denied' },
    { name: 'Pending', value: 'pending' },
];

/** /generate discord-apply: a fake application review card. */
export const APPLY_OPTIONS = [
    opt('user', 'Who applied (defaults to you)', { type: 'user' }),
    opt('status', 'Approved, Denied or Pending (Approved by default)', { choices: APPLY_STATUS_CHOICES }),
    opt('answers', 'Question: answer | Question: answer (up to 5)', { maxLength: 1500, primary: true, aliases: ['questions', 'form'] }),
    opt('reason', 'Reason on the status box', { maxLength: 200 }),
    opt('by', 'Reviewer (the applicant by default)', { maxLength: 40, aliases: ['reviewer'] }),
    opt('date', 'Review date (today by default)', { maxLength: 40 }),
    opt('joined', 'Discord Join Date (their real one by default)', { maxLength: 40 }),
    opt('applied', 'Application Date (today by default)', { maxLength: 40 }),
    opt('theme', 'Dark or Light card', { choices: THEME_CHOICES }),
    opt('rules', 'Show the Agreed to Rules row (on by default)', { type: 'boolean' }),
];

export const IMPOSTER_ROLE_CHOICES = [
    { name: 'Imposter', value: 'imposter' },
    { name: 'Crewmate', value: 'crewmate' },
];

/** /generate imposter: a "Your role is ..." card with the person's avatar (or an image) underneath. */
export const IMPOSTER_OPTIONS = [
    opt('text', 'Line under the picture, like idk', { maxLength: 80, primary: true, aliases: ['caption'] }),
    opt('user', 'Whose avatar to show (defaults to you)', { type: 'user' }),
    opt('role', 'Imposter (red) or Crewmate (cyan). Imposter by default', { choices: IMPOSTER_ROLE_CHOICES }),
    opt('word', 'Your own big word instead of the role', { maxLength: 24, aliases: ['title'] }),
    opt('color', 'Colour of the lettering as hex, like #FF0000', { maxLength: 20, aliases: ['colour'] }),
    opt('image', 'Show this picture instead of an avatar', { type: 'attachment' }),
    opt('pixelate', 'Chunky pixels (on by default)', { type: 'boolean', aliases: ['pixels'] }),
    opt('figure', 'Show a picture at all (on by default)', { type: 'boolean', aliases: ['picture'] }),
];

export const YOUTUBE_LAYOUT_CHOICES = [{ name: 'Phone (default)', value: 'mobile' }, { name: 'Desktop grid', value: 'desktop' }];

/**
 * /generate fake-youtube-video: ONE video card. The slash form keeps to the essentials (the server caps how much
 * text /generate may hold); the rest are typed-only flags and live in the Customize panel too.
 */
export const YOUTUBE_OPTIONS = [
    opt('title', 'The video title', { required: true, primary: true, maxLength: 150, aliases: ['text', 'name'] }),
    opt('channel', 'Channel name (yours by default)', { maxLength: 50, aliases: ['creator', 'author'] }),
    opt('thumbnail', 'The thumbnail picture', { type: 'attachment', aliases: ['thumb', 'image'] }),
    opt('avatar', 'The channel picture', { type: 'attachment', aliases: ['pfp', 'icon'] }),
    opt('user', 'Use this person as the channel', { type: 'user' }),
    opt('views', 'Views. Example: 1.2M', { maxLength: 30, aliases: ['view'] }),
    opt('uploaded', 'Upload time. Example: 3 days ago', { maxLength: 30, aliases: ['time', 'date', 'age'] }),
    opt('duration', 'Length. Example: 12:34', { maxLength: 12, aliases: ['length'] }),
    opt('layout', 'Phone (default) or desktop grid card', { choices: YOUTUBE_LAYOUT_CHOICES }),
    opt('theme', 'Dark (phone default) or light', { choices: THEME_CHOICES, typedOnly: true }),
    opt('verified', 'Verified tick next to the channel (on by default)', { type: 'boolean', typedOnly: true }),
    opt('rounded', 'Rounded thumbnail corners, the newer look', { type: 'boolean', typedOnly: true }),
    opt('menu', 'The three-dot menu (on by default)', { type: 'boolean', typedOnly: true }),
    opt('progress', 'Red watched bar, 0 to 100', { type: 'integer', typedOnly: true }),
];

/* --------------------------------------------------------------- utilities */

const MAX_IMAGE = 8 * 1024 * 1024;
let active = 0;
const waiting = [];

/**
 * At most two renders at once. Each canvas is a few megabytes of pixels, and the
 * bot runs on a small host; a queue is better than an out-of-memory kill.
 */
export async function withRenderSlot(fn) {
    if (active >= 2)
        await new Promise((resolve) => waiting.push(resolve));
    active += 1;
    try {
        return await fn();
    }
    finally {
        active -= 1;
        waiting.shift()?.();
    }
}

const TRUE = /^(on|true|yes|y|1)$/i;
const FALSE = /^(off|false|no|n|0|none)$/i;

/** An uploaded image (or null). Refuses non-images and anything over 8 MB. */
export async function imageOption(file, what) {
    if (!file)
        return null;
    if (file.contentType && !file.contentType.startsWith('image/'))
        throw new UsageError(`The ${what} has to be an image.`, 'Attach a PNG, JPG, WebP or GIF.');
    if (file.size && file.size > MAX_IMAGE)
        throw new UsageError(`The ${what} is too large.`, 'Images up to 8 MB work.');
    const img = await loadImage(file.url, { max: MAX_IMAGE });
    if (!img)
        throw new UsageError(`Could not read the ${what}.`, 'Try uploading it again, or use a PNG or JPG.');
    return img;
}

const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const longDateFmt = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const shortDate = (d) => dateFmt.format(d);
export const longDate = (d = new Date()) => longDateFmt.format(d);

/* ------------------------------------------------------------- timestamps */

const CLOCK = /^(\d{1,2}):(\d{2})(?:\s?([ap])\.?m\.?)?$/i;

/** "16:32" → "Today at 16:32"; anything else is shown as typed. */
export function stampText(input) {
    const t = String(input ?? '').trim();
    if (!t)
        return null;
    // "yesterday 23:14" / "yesterday at 11:14 pm" → "Yesterday at 11:14 PM", as Discord writes it.
    const y = t.match(/^y(?:esterday|day)?\s+(?:at\s+)?(\d{1,2}):(\d{2})(?:\s?([ap])\.?m\.?)?$/i);
    if (y)
        return `Yesterday at ${y[1]}:${y[2]}${y[3] ? ` ${y[3].toUpperCase()}M` : ''}`;
    const m = t.match(CLOCK);
    if (!m)
        return t.slice(0, 40);
    return `Today at ${m[1]}:${m[2]}${m[3] ? ` ${m[3].toUpperCase()}M` : ''}`;
}

export function nowStamp(minutesAgo = 0) {
    const d = new Date(Date.now() - minutesAgo * 60_000);
    // Newer ICU puts a narrow no-break space before AM/PM; a plain space keeps the text matchable.
    return `Today at ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).replace(/[\u202f\u00a0]/g, ' ')}`;
}

/** Adds minutes to a "Today at H:MM [AM|PM]" stamp, keeping its style. Other text is returned unchanged. */
function stampPlus(stamp, minutes) {
    const m = stamp.match(/^Today at (\d{1,2}):(\d{2})(?: ([AP])M)?$/);
    if (!m)
        return stamp;
    let h = Number(m[1]);
    let min = Number(m[2]) + minutes;
    if (m[3]) {
        // 12-hour clock.
        h = (h % 12) + (m[3] === 'P' ? 12 : 0);
        h = (h + Math.floor(min / 60)) % 24;
        min %= 60;
        const suffix = h >= 12 ? 'PM' : 'AM';
        return `Today at ${((h + 11) % 12) + 1}:${String(min).padStart(2, '0')} ${suffix}`;
    }
    h = (h + Math.floor(min / 60)) % 24;
    min %= 60;
    // A 24-hour clock is zero-padded, like Discord's own: 09:05, 00:01.
    return `Today at ${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Timestamps for `count` consecutive messages. */
export function stampSeries(input, count) {
    const custom = stampText(input);
    if (custom && !/^Today at \d/.test(custom))
        return Array.from({ length: count }, () => custom);
    const first = custom ?? nowStamp((count - 1) * 2);
    return Array.from({ length: count }, (_, i) => stampPlus(first, i * 2));
}

/* ----------------------------------------------------------- people & text */

/**
 * A custom emoji by name: this server's first, then any server bounty is in.
 * An exact match beats one that differs only in case. `pepe~1` (Discord's name
 * for the second emoji called pepe) finds the second.
 */
export function findCustomEmoji(ctx, name) {
    const m = String(name ?? '').replace(/^:|:$/g, '').match(/^(\w{2,32})(?:~(\d{1,2}))?$/);
    if (!m)
        return null;
    const [, base, nth] = m;
    const lower = base.toLowerCase();
    const usable = (e) => e.available !== false && e.id;
    // client.emojis.cache is rebuilt from every server on each read, so read it once.
    const pools = [ctx.guild?.emojis?.cache, ctx.client?.emojis?.cache].filter(Boolean);
    for (const exact of [true, false]) {
        for (const pool of pools) {
            const hits = [...pool.values()].filter((e) => usable(e) && (exact ? e.name === base : e.name?.toLowerCase() === lower));
            const hit = hits[nth ? Number(nth) : 0];
            if (hit)
                return hit;
        }
    }
    return null;
}
const emojiTag = (e) => `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`;
const EMOJI_LINK = /https:\/\/(?:media|cdn)\.discordapp\.(?:com|net)\/emojis\/(\d{17,20})\.(png|gif|webp|jpe?g)(?:\?\S*)?/gi;

/**
 * Fetches emoji the text only names: `:pepe:` becomes that custom emoji (from this
 * server or any server bounty is in) and an emoji link becomes the emoji. Discord's
 * own shortcodes (`:skull:`, `:flag_us:`) win, like in the app. Code is left alone.
 */
export function withEmojiNames(ctx, text) {
    if (!text || (!text.includes(':') && !text.includes('/emojis/')))
        return text;
    let cache = null;
    const find = (name) => {
        cache ??= { guild: ctx.guild, client: { emojis: { cache: ctx.client?.emojis?.cache } } };
        return findCustomEmoji(cache, name);
    };
    return String(text)
        .replace(EMOJI_LINK, (_, id, ext) => `<${ext.toLowerCase() === 'gif' ? 'a' : ''}:emoji:${id}>`)
        .replace(/```[\s\S]*?```|`[^`\n]*`|<a?:\w{2,32}:\d{17,20}>|:(\w{2,32}(?:~\d{1,2})?):/g, (whole, name) => {
            if (!name || emojiFromName(name))
                return whole;
            const found = find(name);
            return found ? emojiTag(found) : whole;
        });
}

/**
 * Replaces <@id>, <@&id> and <#id> with their names, marked so they draw as pills,
 * and fetches the emoji the text names (see withEmojiNames).
 */
export async function withMentions(ctx, text) {
    if (!text)
        return text;
    text = withEmojiNames(ctx, text);
    const ids = [...new Set([...text.matchAll(/<@!?(\d{17,20})>/g)].map((m) => m[1]))].slice(0, 10);
    const names = new Map();
    await Promise.all(ids.map(async (id) => {
        const member = ctx.guild?.members.cache.get(id) ?? await ctx.guild?.members.fetch(id).catch(() => null);
        const user = member?.user ?? await ctx.client.users.fetch(id).catch(() => null);
        if (user)
            names.set(id, member?.displayName ?? user.globalName ?? user.username);
    }));
    return text
        .replace(/<@!?(\d{17,20})>/g, (_, id) => mentionMark(`@${names.get(id) ?? 'unknown-user'}`))
        .replace(/<@&(\d{17,20})>/g, (_, id) => mentionMark(`@${ctx.guild?.roles.cache.get(id)?.name ?? 'role'}`))
        .replace(/<#(\d{17,20})>/g, (_, id) => mentionMark(`#${ctx.guild?.channels.cache.get(id)?.name ?? 'channel'}`));
}

/**
 * The raw API user, which carries what discord.js leaves out: their display-name style (font, effect, colours),
 * avatar decoration and server tag. Kept ten minutes, so a conversation or a Customize redraw asks once.
 */
const rawUsers = new Map();
async function rawUserOf(ctx, user) {
    const kept = rawUsers.get(user.id);
    if (kept && Date.now() - kept.at < 10 * 60_000)
        return kept.raw;
    const raw = await ctx.client?.rest?.get?.(`/users/${user.id}`).catch(() => null) ?? null;
    if (rawUsers.size > 500)
        rawUsers.delete(rawUsers.keys().next().value);
    rawUsers.set(user.id, { at: Date.now(), raw });
    return raw;
}

/**
 * Their server tag as Discord shows it after the name: the tag and its badge (hesis, 2026-11-28: "use discord's real
 * discord message ... the tag, pfp"). The badge is read at 64 px so it stays sharp at three times the size; Discord
 * moved it from clan-badges/ to guild-tag-badges/, so both are tried.
 */
async function clanTagOf(user, raw) {
    const tag = serverTagOf(raw ?? user) ?? serverTagOf(user);
    if (!tag)
        return null;
    let badge = tag.badgeUrl ? await loadImage(tag.badgeUrl) : null;
    if (!badge && tag.badgeUrl)
        badge = await loadImage(tag.badgeUrl.replace('/guild-tag-badges/', '/clan-badges/'));
    return { tag: tag.tag, badge };
}

/** The member for a user, when the command is in a server and they are in it. */
async function memberOf(ctx, user, known) {
    // A slash command can hand over the raw API member when the server is not cached.
    if (known && typeof known.displayAvatarURL === 'function')
        return known;
    if (!ctx.guild)
        return null;
    return ctx.guild.members.cache.get(user.id) ?? await ctx.guild.members.fetch(user.id).catch(() => null);
}

/**
 * Anyone can turn off "media consent" in /settings, which stops other people putting words in
 * their mouth with their real name and avatar. Using yourself is always fine.
 */
export async function assertMediaConsent(ctx, user) {
    if (!user || user.id === ctx.author.id)
        return;
    const config = await getUserConfig(user.id).catch(() => null);
    if (config?.mediaConsent === false) {
        throw new UsageError(`**${user.globalName ?? user.username}** has turned off media consent, so they can't be used here.`, 'They can switch it back on with `/settings`.');
    }
}

/** The Display Name Style the options ask for (null for the default look). Bad colours are a usage error. */
export function nameStyleFrom(o) {
    try {
        return nameStyleOf({ font: o.name_font, effect: o.name_effect, colour: o.name_color });
    }
    catch (err) {
        throw new UsageError(err.message, 'Example: `--name-color "#ff0080 #7928ca"`');
    }
}

/** A colour (or gradient) option as { colours, angle }, or null. */
export function colourSpecFrom(raw, what) {
    try {
        return parseColourSpec(raw, 6);
    }
    catch (err) {
        throw new UsageError(`That ${what} is not valid. ${err.message}`);
    }
}

/** Name, colour, avatar and tags for one person, as the renderer wants them. */
export async function personFor(ctx, user, knownMember, o) {
    await assertMediaConsent(ctx, user);
    const member = await memberOf(ctx, user, knownMember);
    const name = o.use_username ? user.username : (member?.displayName ?? user.globalName ?? user.username);
    const colour = member?.displayHexColor && member.displayHexColor !== '#000000' ? member.displayHexColor : null;
    const raw = await rawUserOf(ctx, user);
    // The avatar at 256 px (drawn at 120 px in the 3x picture), their avatar decoration, and their server tag.
    const decorationUrl = o.hide_decoration ? null : decorationUrlOf(raw, 160);
    const [avatar, clanTag, decoration] = await Promise.all([
        loadImage((member ?? user).displayAvatarURL({ extension: 'png', size: 256, forceStatic: true })),
        o.hide_clantags ? null : clanTagOf(user, raw),
        decorationUrl ? loadImage(decorationUrl) : null,
    ]);
    // A name style typed into the options wins; otherwise their real one: their display-name font, and the colour
    // Discord gives them here (their top role's colour, or its gradient), else their own name colours.
    const nameStyle = nameStyleFrom(o) ?? nameLookOf(raw, member).style;
    return {
        user, member, name, nameColour: colour, avatar, clanTag, nameStyle, decoration,
        appTag: o.verified_app ? 'verified' : user.bot ? 'app' : null,
    };
}

/* -------------------------------------------------------------- reactions */

/**
 * "Skull:5 Fire:3 <:pepe:123456789012345678>:2 pepe:4" → pills for the renderer.
 * A name is a Discord shortcode, or a custom emoji from this server or any server
 * bounty is in; an emoji link works too.
 */
export function parseReactions(ctx, input) {
    if (!input)
        return [];
    input = String(input).replace(EMOJI_LINK, (_, id) => `<:emoji:${id}>`);
    const out = [];
    const re = /(<a?:\w{2,32}:\d{17,20}>|[^\s,]+?)(?::(\d{1,7}))?(?=[\s,]|$)/g;
    let m;
    while ((m = re.exec(input)) && out.length < 12) {
        const [, token, countText] = m;
        const count = Math.min(999_999, Math.max(1, Number(countText ?? 1)));
        const custom = token.match(/^<a?:(\w{2,32}):(\d{17,20})>$/);
        if (custom) {
            out.push({ url: `https://cdn.discordapp.com/emojis/${custom[2]}.png?size=64`, label: custom[1], count });
            continue;
        }
        const unicode = emojiAt(token, 0);
        if (unicode && unicode === token) {
            out.push({ char: unicode, count });
            continue;
        }
        const named = emojiFromName(token);
        if (named) {
            out.push({ char: named, count });
            continue;
        }
        const guildEmoji = findCustomEmoji(ctx, token);
        if (guildEmoji) {
            out.push({ url: `https://cdn.discordapp.com/emojis/${guildEmoji.id}.png?size=64`, label: guildEmoji.name, count });
            continue;
        }
        // Not an emoji we know: show the word itself so nothing is silently dropped.
        out.push({ label: token.slice(0, 12), count });
    }
    return out;
}

/* ------------------------------------------------------------------ embeds */

/** "Rule 1:Be nice | Rule 2:No spam:block" → fields. Inline unless marked :block. */
export function parseFields(input) {
    if (!input)
        return [];
    return input.split('|').map((part) => part.trim()).filter(Boolean).slice(0, 25).map((part) => {
        const i = part.indexOf(':');
        if (i < 1)
            return { name: part.slice(0, 256), value: '​', inline: true };
        let value = part.slice(i + 1).trim();
        let inline = true;
        const block = value.match(/^(.*?):(?:block|full|stack)$/i);
        if (block) {
            value = block[1].trim();
            inline = false;
        }
        return { name: part.slice(0, i).trim().slice(0, 256), value: (value || '​').slice(0, 1024), inline };
    });
}

async function buildEmbed(ctx, o) {
    const embed = {
        title: o.embed_title ? await withMentions(ctx, o.embed_title) : null,
        description: o.embed_description ? await withMentions(ctx, o.embed_description) : null,
        fields: await Promise.all(parseFields(o.embed_fields).map(async (f) => ({ ...f, name: await withMentions(ctx, f.name), value: await withMentions(ctx, f.value) }))),
        footer: o.embed_footer ? await withMentions(ctx, o.embed_footer) : null,
        colour: null,
        image: await imageOption(o.embed_image, 'embed image'),
    };
    if (o.embed_color) {
        const parsed = parseHex(o.embed_color);
        embed.colour = parsed === null ? hexColour(o.embed_color) : `#${parsed.toString(16).padStart(6, '0')}`;
        if (!embed.colour)
            throw new UsageError('That embed colour is not a hex colour.', 'Use something like #5865F2.');
    }
    const has = embed.title || embed.description || embed.fields.length || embed.footer || embed.image || embed.colour;
    return has ? embed : null;
}

async function buildReply(ctx, o) {
    if (!o.reply_user && !o.reply_author && !o.reply_text && !o.reply_avatar)
        return null;
    let name = o.reply_author ?? null;
    let colour = null;
    let avatar = null;
    if (o.reply_user) {
        const person = await personFor(ctx, o.reply_user, o.members?.reply_user ?? null, { ...o, hide_clantags: true });
        name ??= person.name;
        colour = person.nameColour;
        avatar = person.avatar;
    }
    if (o.reply_avatar)
        avatar = await imageOption(o.reply_avatar, 'reply avatar');
    return { name: name ?? 'Unknown', nameColour: colour, avatar, text: await withMentions(ctx, o.reply_text ?? '') };
}

/* --------------------------------------------------------------- messages */

/**
 * Everything the message renderer needs for one message.
 * `extras` (reply, image, embed, reactions, edited, highlight) are only attached
 * when this is the message they belong to.
 */
export async function buildMessage(ctx, o, person, content, stamp, withExtras) {
    const message = {
        name: person.name, nameColour: person.nameColour, avatar: person.avatar, decoration: person.decoration ?? null,
        nameStyle: person.nameStyle ?? null, clanTag: person.clanTag, appTag: person.appTag,
        // Discord shows only the time for a message sent today ("1:34 PM"), "Yesterday at 11:14 PM" for yesterday.
        timestamp: String(stamp ?? '').replace(/^Today at /, ''), content: await withMentions(ctx, content),
    };
    if (withExtras) {
        const [image, embed, reply] = await Promise.all([imageOption(o.image, 'image'), buildEmbed(ctx, o), buildReply(ctx, o)]);
        Object.assign(message, {
            image, embed, reply, edited: Boolean(o.toggle), highlight: Boolean(o.mention_highlight),
            reactions: parseReactions(ctx, o.reactions),
        });
    }
    return message;
}

export const messageRenderOptions = (o) => ({
    theme: o.theme ?? 'dark',
    // Nitro gradient chosen in Customize (not a slash option: fake-message already uses all 25).
    background: o.background && o.background !== 'default' ? o.background : null,
    font: o.display_font ?? 'default',
    markdown: !o.no_markdown,
    revealSpoilers: Boolean(o.reveal_spoilers),
    divider: o.divider ? longDate() : null,
});

/* ---------------------------------------------------------------- profiles */

/**
 * Badge art lives on Discord's own CDN (https://cdn.discordapp.com/badge-icons/<hash>.png),
 * so the profile shows the genuine icons without the bot shipping a copy of them.
 *
 * Only badges the account really has are drawn, and in Discord's own order:
 *   - the public account flags (staff, partner, HypeSquad, bug hunter, active developer, ...)
 *   - Nitro, which Discord does not hand to bots as a flag. An animated avatar or a
 *     banner can only exist on a Nitro account, so either one is taken as the sign.
 *   - Server Booster, from the member's boost start in this server, in the tier Discord
 *     shows for that many months of boosting.
 *   - Account age (Discord, 2026), from the account's creation date. Its art ships with
 *     bounty (assets/badges/age_*.png) rather than coming from the CDN.
 * `hide_badges` turns the whole row off. The Customize panel can add cosmetic badges (ADDABLE_BADGES),
 * never the ones that imply Discord staff or a partnership.
 */
const FLAG_BADGES = [
    ['Staff', '5e74e9b61934fc1f67c65515d1f7e60d', '#5865f2'],
    ['Partner', '3f9748e53446a137a052f3454e2de41e', '#5865f2'],
    ['CertifiedModerator', 'fee1624003e2fee35cb398e125dc479b', '#5865f2'],
    ['Hypesquad', 'bf01d1073931f921909045f3a39fd264', '#f0b232'],
    ['HypeSquadOnlineHouse1', '8a88d63823d8a71cd5e390baa45efa02', '#9b84ee'],
    ['HypeSquadOnlineHouse2', '011940fd013da3f7fb926e4a1cd2e618', '#f47b67'],
    ['HypeSquadOnlineHouse3', '3aa41de486fa12454c3761e8e223442e', '#45ddc0'],
    ['BugHunterLevel1', '2717692c7dca7289b35297368a940dd0', '#3ba55d'],
    ['BugHunterLevel2', '848f79194d4be5ff5f81505cbd0ce1e6', '#f0b232'],
    ['ActiveDeveloper', '6bdc42827a38498929a4920da12695d9', '#23a55a'],
    ['PremiumEarlySupporter', '7060786766c9c840eb3019e725d2b358', '#a8b5ff'],
    ['VerifiedDeveloper', '6df5892e0f35b051f8b61eace34f4967', '#5865f2'],
];
const NITRO_BADGE = ['nitro', '2ba85e8026a8614b640c2837bcdfe21b', '#bb7eff'];
/** [months boosting, badge hash], longest first. */
const BOOST_BADGES = [
    [24, 'ec92202290b48d0879b7413d2dde3bab'], [18, '7142225d31238f6387d9f09efaa02759'],
    [15, 'cb3ae83c15e970e8f3d410bc62cb8b99'], [12, '991c9f39ee33d7537d9f408c4144ab38'],
    [9, '996b3e870e8a22ce519b3a50e6bdd52f'], [6, 'df199d2050d3ed4ebf84d64ae83989f8'],
    [3, '72bed924410c304dbe3d00a6e593ff59'], [2, '0e4080d1d333bc7ad29ef6507b6a1fab'],
    [1, '51040c70d4f20a921ad6674ff86fc95c'],
];
const BADGE_URL = (hash) => `https://cdn.discordapp.com/badge-icons/${hash}.png`;
const warnedBadges = new Set();

export function badgeList(user, member) {
    const flags = user.flags?.toArray?.() ?? [];
    const out = FLAG_BADGES
        .filter(([flag]) => flags.includes(flag))
        .map(([label, hash, colour]) => ({ label, hash, colour }));
    const animated = (hash) => typeof hash === 'string' && hash.startsWith('a_');
    if (!user.bot && (animated(user.avatar) || user.banner || animated(member?.avatar) || member?.banner || user.avatarDecorationData)) {
        out.push({ label: NITRO_BADGE[0], hash: NITRO_BADGE[1], colour: NITRO_BADGE[2] });
    }
    if (member?.premiumSince) {
        const months = (Date.now() - member.premiumSince.getTime()) / (30.44 * 86_400_000);
        const tier = BOOST_BADGES.find(([m]) => months >= m) ?? BOOST_BADGES.at(-1);
        out.push({ label: 'booster', hash: tier[1], colour: '#f47fff' });
    }
    const age = ageBadge(user);
    if (age)
        out.push({ label: 'account age', file: age.key, colour: '#43b581' });
    return out;
}
const BADGE_FILES = new URL('../../../assets/badges/', import.meta.url);
const badgeFiles = new Map();
/** A badge bundled with bounty, read once. */
function badgeFile(key) {
    if (!badgeFiles.has(key))
        badgeFiles.set(key, readFile(new URL(`${key}.png`, BADGE_FILES)).then((buf) => loadImage(buf)).catch(() => null));
    return badgeFiles.get(key);
}

/**
 * Badges the Customize panel may add on top of the real ones: cosmetic and community badges only.
 * Staff, Partner, Certified Moderator, Verified Developer and the other badges that say "Discord
 * vouches for this account" are deliberately not offered. `flag` is the real flag it duplicates.
 */
export const ADDABLE_BADGES = [
    { key: 'bravery', label: 'HypeSquad Bravery', group: 1, flag: 'HypeSquadOnlineHouse1', colour: '#9b84ee' },
    { key: 'brilliance', label: 'HypeSquad Brilliance', group: 1, flag: 'HypeSquadOnlineHouse2', colour: '#f47b67' },
    { key: 'balance', label: 'HypeSquad Balance', group: 1, flag: 'HypeSquadOnlineHouse3', colour: '#45ddc0' },
    { key: 'hypesquad', label: 'HypeSquad Events', group: 1, flag: 'Hypesquad', colour: '#f0b232' },
    { key: 'bughunter', label: 'Bug Hunter', group: 1, flag: 'BugHunterLevel1', colour: '#3ba55d' },
    { key: 'bughunter2', label: 'Bug Hunter (Gold)', group: 1, flag: 'BugHunterLevel2', colour: '#f0b232' },
    { key: 'earlysupporter', label: 'Early Supporter', group: 1, flag: 'PremiumEarlySupporter', colour: '#a8b5ff' },
    { key: 'activedev', label: 'Active Developer', group: 1, flag: 'ActiveDeveloper', colour: '#23a55a' },
    { key: 'slashcmds', label: 'Supports Commands', group: 1, colour: '#5865f2' },
    { key: 'legacyname', label: 'Originally known as', group: 1, colour: '#80848e' },
    { key: 'orbs', label: 'Orbs', group: 1, colour: '#bb7eff' },
    { key: 'quest', label: 'Quest Completer', group: 1, colour: '#5865f2' },
    { key: 'clown', label: 'Clown', group: 1, colour: '#f23f43' },
    { key: 'nitro', label: 'Nitro', group: 2, flag: 'nitro', colour: '#bb7eff' },
    ...['bronze', 'silver', 'gold', 'platinum', 'diamond', 'emerald', 'ruby', 'opal']
        .map((t) => ({ key: `nitro_${t}`, label: `Nitro ${t[0].toUpperCase()}${t.slice(1)}`, group: 2, colour: '#bb7eff' })),
    ...[1, 2, 3, 6, 9, 12, 15, 18, 24]
        .map((m, i) => ({ key: `boost${i + 1}`, label: `Server Booster (${m} month${m === 1 ? '' : 's'})`, group: 2, colour: '#f47fff' })),
];

export const NITRO_TIERS = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'emerald', 'ruby', 'opal'];
const isNitroBadge = (b) => b.label === 'nitro' || b.file === 'nitro' || /^nitro_/.test(b.file ?? '');
const isBoostBadge = (b) => b.label === 'booster' || /^boost\d/.test(b.file ?? '');
const isAgeBadge = (b) => /^age_/.test(b.file ?? '');
/** Discord's order on a profile: account flags, cosmetic extras, then Nitro, the booster badge and account age. */
const badgeRank = (b) => (isNitroBadge(b) ? 2 : isBoostBadge(b) ? 3 : isAgeBadge(b) ? 4 : b.extra ? 1 : 0);

/** The Nitro choice (`--nitro gold`, the Customize menu) as a badge file key, 'none', or null for the real one. */
export function nitroChoice(tweak) {
    const raw = String(tweak.nitro_tier ?? tweak.nitro ?? '').trim().toLowerCase();
    if (tweak.nitro === false || /^(none|off|no|false|hide)$/.test(raw))
        return 'none';
    if (tweak.nitro === true || /^(on|yes|true|nitro)$/.test(raw))
        return 'nitro';
    const tier = raw.replace(/^nitro[_ -]?/, '');
    return NITRO_TIERS.includes(tier) ? `nitro_${tier}` : null;
}

/**
 * The badge row. There is only ever one Nitro badge and one booster badge: choosing a Nitro tier (or a boost
 * level) replaces the real one instead of being drawn beside it.
 */
async function badgesOf(user, member, tweak = {}) {
    let list = badgeList(user, member);
    const choice = nitroChoice(tweak);
    const extras = (tweak.extra ?? []).map((k) => ADDABLE_BADGES.find((b) => b.key === k)).filter(Boolean);
    // A tier picked in the old multi-select still counts as the Nitro choice.
    const picked = extras.filter((d) => d.key === 'nitro' || d.key.startsWith('nitro_')).at(-1);
    const nitro = choice && choice !== 'nitro' ? choice : (picked?.key ?? choice);
    if (nitro === 'none')
        list = list.filter((b) => !isNitroBadge(b));
    else if (nitro)
        list = [...list.filter((b) => !isNitroBadge(b)), { label: nitro === 'nitro' ? 'nitro' : ADDABLE_BADGES.find((d) => d.key === nitro)?.label ?? nitro, file: nitro, colour: '#bb7eff' }];
    const boost = extras.filter((d) => d.key.startsWith('boost')).at(-1);
    if (tweak.hideBoost)
        list = list.filter((b) => !isBoostBadge(b));
    else if (boost)
        list = [...list.filter((b) => !isBoostBadge(b)), { label: boost.label, file: boost.key, colour: boost.colour }];
    for (const def of extras) {
        if (def.key === 'nitro' || def.key.startsWith('nitro_') || def.key.startsWith('boost'))
            continue;
        if (def.flag && list.some((b) => b.label === def.flag || b.label === def.flag.toLowerCase()))
            continue;
        if (list.some((b) => b.file === def.key))
            continue;
        list = [...list, { label: def.label, file: def.key, colour: def.colour, extra: true }];
    }
    list = list.map((b, i) => ({ b, i })).sort((x, y) => badgeRank(x.b) - badgeRank(y.b) || x.i - y.i).map((x) => x.b);
    return Promise.all(list.map(async (b) => {
        const img = b.file ? await badgeFile(b.file) : await loadImage(BADGE_URL(b.hash));
        if (!img && !warnedBadges.has(b.hash ?? b.file)) {
            warnedBadges.add(b.hash ?? b.file);
            logger.warn({ badge: b.label, hash: b.hash, file: b.file }, 'could not load a profile badge icon; drawing a plain dot instead');
        }
        return { img, colour: b.colour, label: b.label };
    }));
}

/** "3 of 5" / "3/5" → "In a party (3 of 5)"; other text is shown as typed. */
function partyText(input) {
    const t = String(input ?? '').trim();
    const m = t.match(/^(\d+)\s*(?:of|\/)\s*(\d+)$/i);
    return m ? `In a party (${m[1]} of ${m[2]})` : t;
}

/** "2h" / "45m" → "for 2 hours" / "for 45 minutes"; "1:32:10" → "1:32:10 elapsed"; else as typed. */
function playTime(input) {
    const t = String(input ?? '').trim();
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t))
        return `${t} elapsed`;
    const m = t.match(/^(\d+(?:\.\d+)?)\s*(s|sec|secs|m|min|mins|h|hr|hrs|d|day|days|hour|hours|minute|minutes)$/i);
    if (!m)
        return t;
    const unit = { s: 'second', sec: 'second', secs: 'second', m: 'minute', min: 'minute', mins: 'minute', minute: 'minute', minutes: 'minute', h: 'hour', hr: 'hour', hrs: 'hour', hour: 'hour', hours: 'hour', d: 'day', day: 'day', days: 'day' }[m[2].toLowerCase()];
    return `for ${m[1]} ${unit}${Number(m[1]) === 1 ? '' : 's'}`;
}

/** `--screen`, forgiving about how it is typed ("remove-friend", "Report User Profile", "..."). */
function profileScreenOf(raw) {
    const t = String(raw ?? '').trim().toLowerCase();
    if (!t)
        return null;
    const key = t.replace(/[^a-z.]/g, '');
    const found = key.startsWith('.') || key.startsWith('menu') || key.startsWith('more') ? 'menu'
        : key.startsWith('remove') || key.startsWith('unfriend') ? 'remove'
            : key.startsWith('ignore') ? 'ignore'
                : key.startsWith('report') ? 'report'
                    : key.startsWith('app') ? 'apps'
                        : key.startsWith('invite') || key.startsWith('server') ? 'invite' : null;
    if (!found)
        throw new UsageError('That is not one of the profile screens.', 'Pick one: `menu`, `remove`, `ignore`, `report`, `apps` or `invite`.');
    return found;
}

/** The Apps screen's rows: bots that were mentioned (their real name and picture), typed names, or bounty itself. */
async function profileApps(ctx, raw) {
    const picture = (user) => loadImage(user.displayAvatarURL({ extension: 'png', size: 128 }));
    const parts = String(raw ?? '').split(/(?<!\|)\|(?!\|)|\s+(?=<@)|(?<=>)\s+/).map((t) => t.trim()).filter(Boolean).slice(0, 10);
    if (!parts.length)
        return [{ name: ctx.client.user.displayName ?? ctx.client.user.username, icon: await picture(ctx.client.user) }];
    const out = [];
    for (const part of parts) {
        const id = part.match(/^<@!?(\d{17,20})>$|^(\d{17,20})$/)?.slice(1).find(Boolean);
        if (!id) {
            out.push({ name: part.slice(0, 32), icon: null });
            continue;
        }
        const user = await ctx.client.users.fetch(id).catch(() => null);
        if (!user?.bot)
            throw new UsageError('The Apps screen lists bots.', 'Mention a bot, or type a name: `--apps "heist | rival"`.');
        out.push({ name: user.displayName ?? user.username, icon: await picture(user) });
    }
    return out;
}

/** The Invite to Servers screen's rows: what was typed, or the servers the person running the command owns that bounty is in. */
async function profileInviteServers(ctx, raw) {
    const typed = String(raw ?? '').split(/(?<!\|)\|(?!\|)/).map((t) => t.trim()).filter(Boolean).slice(0, 12);
    if (typed.length) {
        return {
            owned: true,
            list: typed.map((t) => {
                const m = /^(.*?)(?::\s*([\d,.]+\s*[km]?))?$/i.exec(t);
                const name = (m?.[1] ?? t).trim().slice(0, 60) || 'Server';
                return { name, icon: null, members: parseCount(m?.[2]) ?? (seedOf(name) % 38) + 2 };
            }),
        };
    }
    const row = async (g) => ({
        name: g.name, members: g.memberCount ?? 1,
        icon: g.iconURL() ? await loadImage(g.iconURL({ extension: 'png', size: 64 })) : null,
    });
    const owned = [...ctx.client.guilds.cache.values()].filter((g) => g.ownerId === ctx.author.id).slice(0, 12);
    if (owned.length)
        return { owned: true, list: await Promise.all(owned.map(row)) };
    if (ctx.guild)
        return { owned: false, list: [await row(ctx.guild)] };
    return { owned: true, list: [{ name: `${ctx.author.username}'s server`, icon: null, members: 2 }] };
}

/** Everything the profile renderer needs. */
export async function buildProfile(ctx, o) {
    const given = o.user ?? ctx.author;
    // A fresh fetch is what carries the banner, accent colour and flags.
    const user = await ctx.client.users.fetch(given.id, { force: true }).catch(() => given);
    const person = await personFor(ctx, user, o.user ? o.members?.user ?? null : ctx.member, o);
    const { member } = person;

    // Banner: an upload, then a chosen colour or gradient, then the account's own banner or accent colour.
    let banner = await imageOption(o.banner, 'banner');
    let bannerColour = null;
    let bannerGradient = null;
    if (!banner && o.banner_color) {
        const spec = colourSpecFrom(o.banner_color, 'banner colour');
        if (spec?.colours.length > 1)
            bannerGradient = spec;
        else if (spec)
            bannerColour = spec.colours[0];
    }
    const profileGradient = colourSpecFrom(o.profile_color, 'profile colour');
    const nameStyle = nameStyleFrom(o);
    if (!banner && !bannerColour && !bannerGradient && user.banner)
        banner = await loadImage(user.bannerURL({ size: 600, extension: 'png' }));
    if (!banner && !bannerColour && !bannerGradient && user.hexAccentColor)
        bannerColour = user.hexAccentColor;

    const hasNitro = badgeList(user, member).some((b) => b.label === 'nitro');
    let decoration = null;
    if (o.decorations !== false) {
        const url = user.avatarDecorationURL?.({ size: 240 });
        if (url)
            decoration = await loadImage(`${url}${url.includes('?') ? '&' : '?'}passthrough=false`);
    }

    const connections = parseConnections(o.connections);
    const mutuals = await resolveMutuals(ctx, o, given);
    const memberSince = o.member_since ? o.member_since : shortDate(user.createdAt);
    const serverSince = !o.member_since && member?.joinedAt && ctx.guild
        ? {
            name: ctx.guild.name, date: shortDate(member.joinedAt),
            icon: ctx.guild.iconURL() ? await loadImage(ctx.guild.iconURL({ extension: 'png', size: 64 })) : null,
        }
        : null;

    const addedRaw = (o.added ?? '').trim();
    const friendOnly = TRUE.test(addedRaw);
    const trending = (o.trending ?? '').trim();
    const streak = (o.streak ?? '').trim();
    // A typed `\n` in the About Me starts a new line (the slash form cannot hold a real line break).
    const [customStatus, bio] = await Promise.all([withMentions(ctx, o.custom_status), withMentions(ctx, o.bio ? String(o.bio).replace(/\\n/g, '\n') : o.bio)]);

    // A screen is drawn for (and over) the mobile profile, whatever layout was picked.
    const screen = profileScreenOf(o.screen);
    return {
        screen, menuMain: Boolean(ctx.guild && member),
        apps: screen === 'apps' ? await profileApps(ctx, o.apps) : null,
        inviteServers: screen === 'invite' ? await profileInviteServers(ctx, o.servers) : null,
        theme: o.theme ?? 'dark', amoled: Boolean(o.amoled), layout: screen ? 'mobile' : o.layout ?? 'mobile', board: Boolean(o.board), pending: Boolean(o.pending), connections,
        tab: o.tab ?? 'activity', nameStyle, bannerGradient, profileGradient,
        mutualAvatar: mutuals.avatars[0] ?? null, mutualAvatars: mutuals.avatars,
        mutualFriendList: mutuals.friends, mutualServerList: mutuals.servers,
        name: o.display_name || person.name, username: o.username_text || user.username, pronouns: o.pronouns || null,
        clanTag: person.clanTag, appTag: user.bot ? (user.flags?.has?.('VerifiedBot') || o.verified_app ? 'verified' : 'app') : null,
        avatar: person.avatar, status: o.status ?? 'online', customStatus: customStatus || null,
        banner, bannerColour,
        badges: o.hide_badges ? [] : await badgesOf(user, member, { nitro: o.nitro, nitro_tier: o.nitro_tier, extra: o.extra_badges, hideBoost: o.hide_boost }),
        platform: o.platform ?? null, minimized: Boolean(o.minimized), decoration,
        self: user.id === ctx.author.id && !TRUE.test(addedRaw),
        hasNitro, hasDecoration: Boolean(user.avatarDecorationData),
        bio: bio || null, memberSince, serverSince,
        added: addedRaw && !friendOnly && !FALSE.test(addedRaw) ? addedRaw : null,
        friend: friendOnly || Boolean(addedRaw && !FALSE.test(addedRaw)),
        mutualFriends: mutuals.friendCount ? String(mutuals.friendCount) : null, mutualServers: mutuals.serverCount ? String(mutuals.serverCount) : null,
        playing: o.playing ? {
            name: o.playing, icon: await imageOption(o.playing_icon, 'game icon'),
            party: o.party ? partyText(o.party) : null,
            time: o.playing_time ? playTime(o.playing_time) : null,
            streak: streak ? (/^\d+$/.test(streak) ? `${streak} day streak` : streak) : null,
            trending: trending && !FALSE.test(trending) ? (TRUE.test(trending) ? 'Trending' : trending) : null,
            ask: Boolean(o.ask_to_join),
        } : null,
        showButtons: Boolean(o.show_buttons),
    };
}

/* ------------------------------------------------------- mutual friends & servers */

const ID_OR_MENTION = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/;
const COUNT = /^\d{1,5}$/;
const INVITE = /(?:discord\.gg|discord(?:app)?\.com\/invite)\/([\w-]{2,32})/i;
const MAX_MUTUAL_LIST = 8;

/** Someone by user object or ID, as a mutual friend row. Media consent applies, like any other use of a person. */
async function friendRow(ctx, user, member = null) {
    await assertMediaConsent(ctx, user);
    const m = member ?? await memberOf(ctx, user, null);
    const avatar = await loadImage((m ?? user).displayAvatarURL({ extension: 'png', size: 128 }));
    return { id: user.id, name: m?.displayName ?? user.globalName ?? user.username, username: user.username, avatar };
}

/** A server for the Mutual Servers list: one the bot shares with you, a public one by ID, or any invite link. */
async function serverRow(ctx, token) {
    const text = token.trim();
    if (!text)
        return null;
    const iconOf = async (g) => {
        const url = g.iconURL?.({ extension: 'png', size: 128 });
        return url ? loadImage(url) : null;
    };
    const cache = ctx.client?.guilds?.cache;
    const invite = text.match(INVITE)?.[1];
    if (invite) {
        const inv = await ctx.client.fetchInvite(invite).catch(() => null);
        if (!inv?.guild)
            throw new UsageError(`I could not open the invite \`${invite}\`.`, 'It may be expired. A server ID works too.');
        return { id: inv.guild.id, name: inv.guild.name, icon: await iconOf(inv.guild) };
    }
    let guild = null;
    if (/^\d{17,20}$/.test(text))
        guild = cache?.get(text) ?? null;
    else
        guild = [...(cache?.values() ?? [])].find((g) => g.name.toLowerCase() === text.toLowerCase()) ?? null;
    if (guild) {
        // Only servers you are in, so this cannot be used to look up a private server by ID.
        const you = guild.members.cache.get(ctx.author.id) ?? await guild.members.fetch(ctx.author.id).catch(() => null);
        if (!you)
            throw new UsageError(`You are not in **${guild.name}**, so it can't be shown as a mutual server.`, 'Use a server you are in, or paste one of its invite links.');
        return { id: guild.id, name: guild.name, icon: await iconOf(guild) };
    }
    if (/^\d{17,20}$/.test(text)) {
        const preview = await ctx.client.fetchGuildPreview?.(text).catch(() => null);
        if (preview)
            return { id: preview.id, name: preview.name, icon: await iconOf(preview) };
        throw new UsageError(`I can't find a server with the ID \`${text}\`.`, 'Servers that are not public can be added with an invite link instead.');
    }
    // A name is only a stand-in: a made-up server with that name and a letter for its icon.
    return { id: null, name: text.slice(0, 40), icon: null };
}

/**
 * Everything behind "N Mutual Friends / N Mutual Servers":
 *   friends   the user pickers (`mutual_friend`, `mutual_friend2`, `mutual_friend3`, the Customize menu) plus any
 *             @mentions or user IDs typed in `mutual_friends`; a bare number is just the count
 *   servers   `mutual_servers` (IDs, invite links, names, or a count) plus the Customize menu
 * The count is the larger of the number typed and the people or servers actually listed.
 */
export async function resolveMutuals(ctx, o, shown) {
    const rows = new Map();
    const add = async (user, member) => {
        if (user && user.id !== shown.id && !rows.has(user.id) && rows.size < MAX_MUTUAL_LIST)
            rows.set(user.id, await friendRow(ctx, user, member));
    };
    for (const key of ['mutual_friend', 'mutual_friend2', 'mutual_friend3'])
        await add(o[key], o.members?.[key] ?? null);
    for (const user of o.mutual_users ?? [])
        await add(user, null);
    let friendCount = 0;
    for (const token of String(o.mutual_friends ?? '').split(/[\s,;|]+/).filter(Boolean)) {
        const id = token.match(ID_OR_MENTION)?.slice(1).find(Boolean);
        if (id) {
            const user = await ctx.client.users.fetch(id).catch(() => null);
            if (!user)
                throw new UsageError(`I can't find a user with the ID \`${id}\`.`, 'Check the ID, or pick them with the mutual_friend option.');
            await add(user, null);
        }
        else if (COUNT.test(token)) {
            friendCount = Math.max(friendCount, Number(token));
        }
        else {
            throw new UsageError(`"${token.slice(0, 30)}" is not a number, an @mention or a user ID.`, 'Example: `3`, or `@alice @bob`, or `123456789012345678`.');
        }
    }
    const servers = [];
    let serverCount = 0;
    const serverText = String(o.mutual_servers ?? '').trim();
    if (COUNT.test(serverText)) {
        serverCount = Number(serverText);
    }
    else if (serverText) {
        for (const part of serverText.split(/\s*\|\s*|\n+/).flatMap((x) => (INVITE.test(x) || /^\d{17,20}$/.test(x.trim()) ? x.split(/[\s,]+/) : [x])).slice(0, MAX_MUTUAL_LIST)) {
            const row = await serverRow(ctx, part.replace(/^,|,$/g, ''));
            if (row)
                servers.push(row);
        }
    }
    for (const id of o.mutual_guilds ?? []) {
        if (servers.some((x) => x.id === id) || servers.length >= MAX_MUTUAL_LIST)
            continue;
        const row = await serverRow(ctx, id).catch(() => null);
        if (row)
            servers.push(row);
    }
    const friends = [...rows.values()];
    const total = Math.max(friendCount, friends.length);
    // With no one picked, the little avatar is the person who ran the command (they are a friend of whoever is shown).
    let avatars = friends.map((f) => f.avatar).filter(Boolean);
    if (!avatars.length && total && shown.id !== ctx.author.id)
        avatars = [await loadImage(ctx.author.displayAvatarURL({ extension: 'png', size: 64 }))].filter(Boolean);
    return { friends, servers, avatars, friendCount: total, serverCount: Math.max(serverCount, servers.length) };
}

/** The most connections a profile shows. */
export const CONNECTIONS_MAX = 6;
const CONNECTION_SPLIT = /(?<!\|)\|(?!\|)/;

/** `spotify:hesis | tiktok:hesis` → [{ type, name }]. Unknown services are refused, with the list of known ones. */
export function parseConnections(raw) {
    const out = [];
    for (const part of String(raw ?? '').split(CONNECTION_SPLIT)) {
        const text = part.trim();
        if (!text)
            continue;
        const at = text.indexOf(':');
        const word = (at === -1 ? text : text.slice(0, at)).trim();
        const name = (at === -1 ? '' : text.slice(at + 1)).trim();
        const type = connectionKey(word);
        if (!type)
            throw new UsageError(`I don't know "${word}" as a connection.`, `Try: ${connectionNames()}.`);
        if (!name)
            throw new UsageError(`Give a name for ${word}.`, 'Format: spotify:hesis | tiktok:hesis');
        out.push({ type, name: name.slice(0, 40) });
    }
    if (out.length > CONNECTIONS_MAX)
        throw new UsageError(`A profile shows up to ${CONNECTIONS_MAX} connections.`, 'Remove a few.');
    return out;
}

/** Logs and rethrows with a friendlier message when the renderer is not installed. */
export function renderFailure(err) {
    if (err instanceof RenderUnavailableError)
        return err;
    logger.error({ err }, 'image generation failed');
    return err;
}

/* ------------------------------------------------------------ user-switcher */

/** The most accounts the switcher menu holds. */
export const SWITCHER_MAX = 5;

/** One account row for a real person: their server name (or display name) and avatar link. */
export async function switcherAccount(ctx, user, knownMember = null) {
    await assertMediaConsent(ctx, user);
    const member = await memberOf(ctx, user, knownMember);
    return {
        id: user.id,
        name: member?.displayName ?? user.globalName ?? user.username,
        // Discord's account list shows the username, so the full scene uses this.
        username: user.username,
        avatar: (member ?? user).displayAvatarURL({ extension: 'png', size: 128 }),
        disabled: false,
    };
}

/**
 * The accounts a `/generate user-switcher` starts with: the chosen users in order (the person who ran it
 * when none were chosen), without repeats.
 */
export async function startingAccounts(ctx, o) {
    const people = [];
    for (const key of ['user', 'user2', 'user3', 'user4', 'user5']) {
        if (o[key] && !people.some((p) => p.user.id === o[key].id))
            people.push({ user: o[key], member: o.members?.[key] ?? null });
    }
    if (!people.length)
        people.push({ user: ctx.author, member: ctx.member ?? null });
    return Promise.all(people.map((p) => switcherAccount(ctx, p.user, p.member)));
}

/* ---- the scene behind the menu ("Menu + background") ---- */

const SWITCHER_LINE_BREAK = /(?<!\|)\|(?!\|)/;
/** The most messages the scene's chat holds, and the longest one. */
export const SWITCHER_CHAT_MAX = 10;
const SWITCHER_CHAT_TEXT = 300;
const SWITCHER_PARTNER_AVATAR = 'https://cdn.discordapp.com/embed/avatars/0.png';

/** "5:36 AM" for a moment `minutesAgo` minutes back (UTC, like the other generators' clocks). */
export function sceneClock(minutesAgo = 0) {
    const d = new Date(Date.now() - minutesAgo * 60_000);
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).replace(/[\u202f\u00a0]/g, ' ');
}

/** The chat the scene starts with: the same little conversation as the reference picture. */
export function defaultSwitcherChat() {
    return {
        with: { name: 'Someone' },
        time: sceneClock(2),
        lines: [
            { me: false, text: 'the homework from yesterday' },
            { me: true, text: 'oh no' },
            { me: true, text: 'i completely forgot' },
            { me: false, reply: true, text: 'i have mine' },
            { me: false, text: 'send me yours when youre done' },
            { me: true, reply: true, text: 'bro i havent even started' },
        ],
    };
}

/**
 * The chat box text → messages. Messages are separated by |. A message starts with `>` when you say it
 * (otherwise the other person does) and with `^` when it replies to the message before it; the two can
 * be combined (`>^`). Nothing in front means the other person, with no reply.
 */
export function parseChatLines(raw) {
    const out = [];
    for (const part of String(raw ?? '').split(SWITCHER_LINE_BREAK)) {
        let text = part.trim();
        let me = false;
        let reply = false;
        for (;;) {
            if (text.startsWith('>')) {
                me = true;
                text = text.slice(1).trimStart();
            }
            else if (text.startsWith('^')) {
                reply = true;
                text = text.slice(1).trimStart();
            }
            else {
                break;
            }
        }
        if (text)
            out.push({ me, reply, text: text.slice(0, SWITCHER_CHAT_TEXT) });
    }
    if (out.length > SWITCHER_CHAT_MAX)
        throw new UsageError(`The chat holds up to ${SWITCHER_CHAT_MAX} messages.`, 'Shorten it, or split it into two pictures.');
    return out;
}

/** The inverse of parseChatLines, for filling the form back in. */
export const chatLinesText = (lines) => (lines ?? []).map((l) => `${l.me ? '>' : ''}${l.reply ? '^' : ''}${l.text}`).join(' | ');

/**
 * The plain data core/fakeswitcher.js draws, from the session state.
 * With "Menu + background" on, the picture is the whole scene: the menu and user bar belong to the active
 * account (its name and avatar, unless the User bar name form changed them) and the chat is the one in `st.chat`.
 */
export async function buildSwitcher(st) {
    const accounts = await Promise.all(st.accounts.map(async (a) => ({
        name: a.name,
        label: a.username ?? a.name,
        avatar: a.avatar ? await loadImage(a.avatar) : null,
        active: a.id === st.active,
        disabled: Boolean(a.disabled),
    })));
    const out = { theme: st.theme ?? 'dark', accounts, manage: st.manage !== false, framed: Boolean(st.framed) };
    if (!out.framed)
        return out;
    const owner = st.accounts.find((a) => a.id === st.active) ?? st.accounts[0];
    const bar = st.bar ?? {};
    const chat = st.chat ?? defaultSwitcherChat();
    const name = bar.name || owner.name;
    const [avatar, partnerAvatar] = await Promise.all([
        loadImage(bar.avatar?.url ?? owner.avatar),
        loadImage(chat.with?.avatar?.url ?? SWITCHER_PARTNER_AVATAR),
    ]);
    return {
        ...out,
        status: st.status === 'offline' ? 'invisible' : (st.status ?? 'dnd'),
        userBar: st.userBar !== false,
        cursor: st.cursor !== false,
        layout: st.layout ?? 'chat',
        me: { name, username: bar.username || owner.username || name, avatar },
        chat: { with: { name: chat.with?.name || 'Someone', avatar: partnerAvatar }, time: chat.time ?? sceneClock(2), lines: chat.lines ?? [] },
    };
}

/* ------------------------------------------------------------ discord-apply */

/** The most questions one application card holds, and how long each part may be. */
export const APPLY_MAX_QUESTIONS = 5;
const APPLY_Q = 120;
const APPLY_A = 500;
const APPLY_LINE_BREAK = /(?<!\|)\|(?!\|)/;

/** `Question: answer | Question: answer` → [{ q, a }]. A part with no colon is a question with an empty answer. */
export function parseApplyAnswers(raw) {
    const out = [];
    for (const part of String(raw ?? '').split(APPLY_LINE_BREAK)) {
        const text = part.trim();
        if (!text)
            continue;
        const at = text.indexOf(':');
        const q = (at === -1 ? text : text.slice(0, at)).trim();
        const a = (at === -1 ? '' : text.slice(at + 1)).trim();
        if (q)
            out.push({ q: q.slice(0, APPLY_Q), a: a.slice(0, APPLY_A) });
    }
    if (out.length > APPLY_MAX_QUESTIONS)
        throw new UsageError(`An application card holds up to ${APPLY_MAX_QUESTIONS} questions.`, 'Shorten the form, or split it into two cards.');
    return out;
}

/** The questions back as the text the form shows, for the Customize modal. */
export const applyAnswersText = (questions) => (questions ?? []).map((x) => `${x.q}: ${x.a}`).join(' | ');

/** The question a card starts with when none were typed. */
export const defaultApplyQuestions = () => [{ q: 'Why do you want to join?', a: 'idk' }];

/** Account data for the card: the same shape the switcher keeps, plus when the Discord account was made. */
export async function applyAccount(ctx, user, knownMember = null) {
    const base = await switcherAccount(ctx, user, knownMember);
    return { ...base, created: user.createdAt ? user.createdAt.toISOString() : null };
}

/** The state → what core/fakeapply.js draws. Blank fields fall back to the applicant and to today. */
export async function buildApply(st) {
    const acct = st.account;
    const ext = st.ext ?? {};
    const name = ext.name || acct.name;
    const username = ext.username || acct.username || name;
    const avatar = await loadImage(ext.avatar?.url ?? acct.avatar);
    return {
        theme: st.theme ?? 'dark',
        name, username, avatar,
        status: st.status ?? 'approved',
        by: st.by || username,
        date: st.date || longDate(),
        reason: st.reason ?? '',
        rules: st.rules !== false,
        questions: st.questions?.length ? st.questions : defaultApplyQuestions(),
        joined: st.joined || (acct.created ? longDate(new Date(acct.created)) : longDate()),
        applied: st.applied || longDate(),
    };
}

/* ------------------------------------------------------------ imposter */

/** The state → what core/fakeimposter.js draws. */
export async function buildImposter(st) {
    const ext = st.ext ?? {};
    let figure = null;
    if (st.figure !== false) {
        const uploaded = ext.image?.url ? await loadImage(ext.image.url, { max: MAX_IMAGE }) : null;
        if (ext.image?.url && !uploaded)
            throw new UsageError('Could not read the image.', 'Try uploading it again, or use a PNG or JPG.');
        figure = uploaded ?? (st.account?.avatar ? await loadImage(st.account.avatar) : null);
    }
    let colour = null;
    if (st.color) {
        const n = parseHex(String(st.color));
        colour = n === null ? hexColour(st.color) : `#${n.toString(16).padStart(6, '0')}`;
        if (!colour)
            throw new UsageError('That colour is not a hex colour.', 'Use something like #FF0000.');
    }
    return {
        role: st.role ?? 'imposter', word: st.word ?? '', colour, caption: st.text ?? '',
        figure, pixelate: st.pixelate !== false,
    };
}

/* ------------------------------------------------------------ fake youtube */

/** 1234 → "1.2K", 201000 → "201K", 1234567 → "1.2M" (YouTube rounds down). */
function compactCount(n) {
    const down = (v) => Math.floor(v * 10) / 10;
    const trim = (v) => String(v).replace(/\.0$/, '');
    if (n < 1000)
        return String(n);
    if (n < 10_000)
        return `${trim(down(n / 1000))}K`;
    if (n < 1_000_000)
        return `${Math.floor(n / 1000)}K`;
    if (n < 10_000_000)
        return `${trim(down(n / 1_000_000))}M`;
    if (n < 1_000_000_000)
        return `${Math.floor(n / 1_000_000)}M`;
    return `${trim(down(n / 1_000_000_000))}B`;
}

/** "201000", "201K" and "201K views" all come out as "201K views"; nothing typed gives a believable number. */
export function formatViews(raw) {
    const t = String(raw ?? '').trim();
    if (!t)
        return '1.2M views';
    if (/^[\d,\s]+$/.test(t)) {
        const n = Number(t.replace(/[,\s]/g, ''));
        if (Number.isFinite(n))
            return n === 1 ? '1 view' : `${compactCount(n)} views`;
    }
    return /\b(views?|watching|plays)\b/i.test(t) ? t : `${t} views`;
}

/** "3 days" becomes "3 days ago"; anything else is shown as typed ("Streamed 2 days ago"). */
export function formatUploaded(raw) {
    const t = String(raw ?? '').trim();
    if (!t)
        return '2 weeks ago';
    return /^\d+\s*(second|sec|minute|min|hour|hr|day|week|month|year)s?$/i.test(t) ? `${t} ago` : t;
}

/** Blank gives a normal-looking length; "none" (or off, no, hide, -) takes the badge away. */
export function formatDuration(raw) {
    const t = String(raw ?? '').trim();
    if (!t)
        return '10:24';
    return /^(none|off|no|hide|hidden|-)$/i.test(t) ? '' : t.slice(0, 12);
}

/** The state → what core/fakeyoutube.js draws. */
export async function buildYouTube(st) {
    const ext = st.ext ?? {};
    let thumbnail = null;
    if (ext.thumbnail?.url) {
        thumbnail = await loadImage(ext.thumbnail.url, { max: MAX_IMAGE });
        if (!thumbnail)
            throw new UsageError('Could not read the thumbnail.', 'Try uploading it again, or use a PNG or JPG.');
    }
    let avatar = null;
    const avatarUrl = ext.avatar?.url ?? st.account?.avatar;
    if (avatarUrl) {
        avatar = await loadImage(avatarUrl, { max: MAX_IMAGE });
        if (!avatar && ext.avatar?.url)
            throw new UsageError('Could not read the channel picture.', 'Try uploading it again, or use a PNG or JPG.');
    }
    const layout = st.layout === 'desktop' ? 'desktop' : 'mobile';
    return {
        layout,
        // The phone card is dark by default (like the app); the desktop grid card stays light.
        theme: st.theme ?? (layout === 'desktop' ? 'light' : 'dark'),
        title: st.title ?? '',
        channel: st.channel || st.account?.name || '',
        views: formatViews(st.views),
        uploaded: formatUploaded(st.uploaded),
        duration: formatDuration(st.duration),
        thumbnail, avatar,
        verified: st.verified !== false,
        rounded: st.rounded === true,
        menu: st.menu !== false,
        progress: st.progress ?? 0,
    };
}

/* ------------------------------------------------- fake youtube channel, tiktok, roblox */


export const YT_TAB_CHOICES = [
    { name: 'Home', value: 'home' }, { name: 'Videos', value: 'videos' }, { name: 'Shorts', value: 'shorts' },
    { name: 'Live', value: 'live' }, { name: 'Playlists', value: 'playlists' }, { name: 'Posts', value: 'posts' },
];

/** /generate fake-youtube-profile: the channel page on a phone. */
export const YT_CHANNEL_OPTIONS = [
    opt('name', 'Channel name (yours by default)', { maxLength: 50, primary: true, aliases: ['channel', 'title'] }),
    opt('user', 'Use this person as the channel', { type: 'user' }),
    opt('avatar', 'Channel picture', { type: 'attachment', aliases: ['pfp', 'icon'] }),
    opt('banner', 'Banner picture', { type: 'attachment' }),
    opt('handle', 'The @handle', { maxLength: 40 }),
    opt('subscribers', 'Subscribers. Example: 526M', { maxLength: 16, aliases: ['subs'] }),
    opt('videos', 'Videos. Example: 1K', { maxLength: 16 }),
    opt('description', 'Description line', { maxLength: 200, aliases: ['desc', 'bio'] }),
    opt('link', 'First link. Example: Instagram', { maxLength: 40 }),
    opt('more_links', 'How many more links', { type: 'integer' }),
    opt('thumbnail', 'Featured video thumbnail', { type: 'attachment', aliases: ['thumb', 'video'] }),
    opt('video_title', 'Featured video title', { maxLength: 150 }),
    opt('subscribed', 'Grey Subscribed pill (on by default)', { type: 'boolean' }),
    opt('theme', 'Dark (default) or light', { choices: THEME_CHOICES, typedOnly: true }),
    opt('verified', 'Verified tick (on by default)', { type: 'boolean', typedOnly: true }),
    opt('tab', 'Which tab is underlined', { choices: YT_TAB_CHOICES, typedOnly: true }),
    opt('video_views', 'Featured video views. Example: 41M views', { maxLength: 30, typedOnly: true }),
    opt('video_uploaded', 'Featured video upload time. Example: 2 days ago', { maxLength: 30, typedOnly: true }),
];

export const TIKTOK_FOLLOW_CHOICES = [
    { name: 'Follow (red)', value: 'follow' }, { name: 'Following', value: 'following' }, { name: 'Friends', value: 'friends' },
];

/** /generate fake-tiktok-profile: the profile page on an iPhone. */
export const TIKTOK_OPTIONS = [
    opt('username', 'Username (yours by default)', { maxLength: 40, primary: true, aliases: ['handle'] }),
    opt('user', 'Use this person', { type: 'user' }),
    opt('avatar', 'Profile picture', { type: 'attachment', aliases: ['pfp'] }),
    opt('name', 'Name in the top bar', { maxLength: 40, aliases: ['display_name'] }),
    opt('followers', 'Followers. Example: 94.2M', { maxLength: 16 }),
    opt('following', 'Following. Example: 636', { maxLength: 16 }),
    opt('likes', 'Likes. Example: 2.3B', { maxLength: 16 }),
    opt('bio', 'Bio. \\n starts a new line', { maxLength: 300 }),
    opt('link', 'Bio link. Example: linktr.ee/you', { maxLength: 80 }),
    opt('category', 'Category under the name. Example: Artist', { maxLength: 30 }),
    opt('video1', 'First video picture', { type: 'attachment' }),
    opt('video2', 'Second video picture', { type: 'attachment' }),
    opt('video3', 'Third video picture', { type: 'attachment' }),
    opt('views', 'Views on the videos, like 7M 3.7M 16.4M', { maxLength: 120 }),
    opt('follow', 'Follow button state', { choices: TIKTOK_FOLLOW_CHOICES, typedOnly: true }),
    opt('pinned', 'How many videos are pinned (0 to 3)', { type: 'integer', typedOnly: true }),
    opt('video4', 'Fourth video picture', { type: 'attachment', typedOnly: true }),
    opt('video5', 'Fifth video picture', { type: 'attachment', typedOnly: true }),
    opt('video6', 'Sixth video picture', { type: 'attachment', typedOnly: true }),
    opt('verified', 'Blue tick (on by default)', { type: 'boolean', typedOnly: true }),
    opt('instagram', 'Instagram link (on by default)', { type: 'boolean', typedOnly: true }),
    opt('subscription', 'Subscription link', { type: 'boolean', typedOnly: true }),
    opt('youtube', 'YouTube link', { type: 'boolean', typedOnly: true }),
    opt('email', 'Email button next to the link', { type: 'boolean', typedOnly: true }),
    opt('music', 'Sounds tab', { type: 'boolean', typedOnly: true }),
    opt('playlist', 'Playlist bar above the videos. Example: Product Reviews', { maxLength: 40, typedOnly: true }),
    opt('theme', 'Light (default) or dark', { choices: THEME_CHOICES, typedOnly: true }),
];

export const ROBLOX_STYLE_CHOICES = [{ name: 'App sheet', value: 'app' }, { name: 'Website popup', value: 'web' }];
export const ROBLOX_MAX = 6;

/** /generate fake-roblox-switcher. Real Roblox usernames: their display names and headshots are fetched. */
export const ROBLOX_OPTIONS = [
    opt('accounts', 'Roblox usernames, separated by spaces or commas. The first is signed in', { required: true, primary: true, maxLength: 200, aliases: ['users', 'usernames'] }),
    opt('style', 'App sheet (default) or website popup', { choices: ROBLOX_STYLE_CHOICES }),
    opt('theme', 'Dark (default) or light', { choices: THEME_CHOICES, typedOnly: true }),
    opt('add', 'Add Account row (on by default)', { type: 'boolean', typedOnly: true }),
];

/* ---- youtube channel ---- */

/** The state → what core/fakeytchannel.js draws. Blank fields fall back to the picked person. */
export async function buildYouTubeChannel(st) {
    const ext = st.ext ?? {};
    const acct = st.account ?? null;
    const load = async (file, what) => {
        if (!file?.url)
            return null;
        const img = await loadImage(file.url, { max: MAX_IMAGE });
        if (!img)
            throw new UsageError(`Could not read the ${what}.`, 'Try uploading it again, or use a PNG or JPG.');
        return img;
    };
    const [avatar, banner, thumbnail] = await Promise.all([
        ext.avatar?.url ? load(ext.avatar, 'channel picture') : (acct?.avatar ? loadImage(acct.avatar) : null),
        load(ext.banner, 'banner'),
        load(ext.thumbnail, 'thumbnail'),
    ]);
    const name = st.name || acct?.name || 'Channel';
    const handle = st.handle ? `@${String(st.handle).replace(/^@+/, '')}` : `@${(acct?.username ?? name).replace(/\s+/g, '')}`;
    const featured = thumbnail || st.video_title
        ? { thumbnail, title: st.video_title || 'New video', views: formatViews(st.video_views), uploaded: formatUploaded(st.video_uploaded) }
        : null;
    return {
        theme: st.theme ?? 'dark', name, handle, avatar, banner,
        subscribers: countText(st.subscribers, '1.2M'), videos: countText(st.videos, '214'),
        description: st.description ?? '', link: st.link ?? '', moreLinks: Math.max(0, Math.min(99, Number(st.more_links) || 0)),
        verified: st.verified !== false, subscribed: st.subscribed !== false, tab: st.tab ?? 'home', featured,
    };
}

/* ---- tiktok ---- */

const TIKTOK_DEFAULT_VIEWS = ['1.2M', '845.3K', '2.1M', '612.4K', '3.4M', '97.2K'];

/** The state → what core/faketiktok.js draws. */
export async function buildTikTok(st) {
    const ext = st.ext ?? {};
    const acct = st.account ?? null;
    let avatar = null;
    if (ext.avatar?.url) {
        avatar = await loadImage(ext.avatar.url, { max: MAX_IMAGE });
        if (!avatar)
            throw new UsageError('Could not read the profile picture.', 'Try uploading it again, or use a PNG or JPG.');
    }
    else if (acct?.avatar) {
        avatar = await loadImage(acct.avatar);
    }
    const pics = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => (ext[`video${i}`]?.url ? loadImage(ext[`video${i}`].url, { max: MAX_IMAGE }) : null)));
    const views = String(st.views ?? '').split(/[\s,|]+/).filter(Boolean);
    const pinned = Math.max(0, Math.min(3, Number(st.pinned ?? 0) || 0));
    const username = String(st.username || acct?.username || 'user').replace(/^@+/, '').replace(/\s+/g, '').slice(0, 40);
    return {
        theme: st.theme ?? 'light', username, name: st.name || acct?.name || username, avatar,
        verified: st.verified !== false, category: st.category ?? '',
        following: countText(st.following, '128'), followers: countText(st.followers, '12.4K'), likes: countText(st.likes, '284.1K'),
        bio: String(st.bio ?? '').replace(/\\n/g, '\n'), link: st.link ?? '',
        instagram: st.instagram !== false, subscription: Boolean(st.subscription), youtube: Boolean(st.youtube), email: Boolean(st.email),
        follow: st.follow ?? 'follow', music: Boolean(st.music), playlist: st.playlist ?? '',
        videos: pics.map((image, i) => ({ image, views: views[i] ?? TIKTOK_DEFAULT_VIEWS[i], pinned: i < pinned })),
    };
}

/* ---- roblox switcher ---- */

/** "Roblox, builderman | someone" → up to ROBLOX_MAX names. */
export function parseRobloxNames(raw, max = ROBLOX_MAX, what = 'switcher') {
    const names = String(raw ?? '').split(/[\s,|]+/).map((n) => n.replace(/^@+/, '').trim()).filter(Boolean);
    const unique = [...new Map(names.map((n) => [n.toLowerCase(), n])).values()];
    if (unique.length > max)
        throw new UsageError(`The ${what} holds up to ${max} accounts.`);
    if (unique.some((n) => !/^[A-Za-z0-9_]{3,20}$/.test(n)))
        throw new UsageError('That does not look like a Roblox username.', 'Usernames are 3 to 20 letters, numbers or underscores.');
    return unique;
}

async function robloxJson(url, init) {
    const res = await fetch(url, {
        ...init, headers: { accept: 'application/json', 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (!res?.ok)
        return null;
    return res.json().catch(() => null);
}

/**
 * Roblox pictures for these users, by id. Only a finished picture counts: Roblox answers "Pending" while it is still
 * drawing one (asked again up to three times), and for an avatar it won't show ("Blocked", "Error") it hands back
 * its grey "unavailable" placeholder, which used to end up in the middle of the fake profile (hesis, 2026-12-02).
 * Anything not finished is left out, so the card draws its own default instead.
 */
async function robloxThumbs(kind, ids, size) {
    const out = new Map();
    let todo = [...new Set(ids.map(Number).filter(Boolean))];
    for (let round = 0; todo.length && round < 4; round++) {
        if (round)
            await new Promise((r) => setTimeout(r, 1500));
        const res = await robloxJson(`https://thumbnails.roblox.com/v1/users/${kind}?userIds=${todo.join(',')}&size=${size}&format=Png&isCircular=false`);
        const pending = [];
        for (const d of res?.data ?? []) {
            if (d.state === 'Completed' && d.imageUrl)
                out.set(Number(d.targetId), d.imageUrl);
            else if (d.state === 'Pending')
                pending.push(Number(d.targetId));
        }
        todo = pending;
    }
    return out;
}

/**
 * Looks the usernames up on Roblox: display name, exact username and headshot URL. A name Roblox does not
 * know (or Roblox being down) still gives a row, with the name as typed and a blank headshot.
 */
export async function robloxAccounts(names, { bodies = false } = {}) {
    const found = await robloxJson('https://users.roblox.com/v1/usernames/users', { method: 'POST', body: JSON.stringify({ usernames: names, excludeBannedUsers: false }) });
    const byName = new Map((found?.data ?? []).map((u) => [String(u.requestedUsername ?? u.name).toLowerCase(), u]));
    const ids = [...byName.values()].map((u) => u.id);
    const thumbs = (kind) => (ids.length ? robloxThumbs(kind, ids, '150x150') : Promise.resolve(new Map()));
    // `bodies`: the whole avatar as well as the headshot (the in-game menu shows the whole avatar).
    const [headById, bodyById] = await Promise.all([thumbs('avatar-headshot'), bodies ? thumbs('avatar') : new Map()]);
    return names.map((n) => {
        const u = byName.get(n.toLowerCase());
        const id = u ? Number(u.id) : null;
        return {
            id: u?.id ?? null, username: u?.name ?? n, displayName: u?.displayName ?? n, verified: Boolean(u?.hasVerifiedBadge),
            avatar: u ? headById.get(id) ?? null : null, body: u ? bodyById.get(id) ?? null : null,
        };
    });
}

/** The state → what core/fakeroblox.js draws. */
export async function buildRoblox(st) {
    const accounts = await Promise.all((st.accounts ?? []).map(async (a, i) => ({
        displayName: a.displayName, username: a.username, active: i === (st.active ?? 0),
        avatar: a.avatar ? await loadImage(a.avatar) : null,
    })));
    return { style: st.style ?? 'app', theme: st.theme ?? 'dark', accounts, add: st.add !== false };
}

/* ------------------------------------------------------- fake report (rules notice) */

/** The four "limited access" lines on Discord's notice, in its order. */
export const REPORT_RESTRICTIONS = [
    { value: 'dms', label: 'Direct messages', text: 'direct messages' },
    { value: 'friends', label: 'Friend requests', text: 'friend requests' },
    { value: 'servers', label: 'Servers', text: 'servers' },
    { value: 'attachments', label: 'Uploading attachments', text: 'uploading attachments' },
];
/** Reasons Discord's notices use, for the menu. Anything can be typed instead. */
export const REPORT_REASONS = ['Spam', 'Harassment', 'Hateful conduct', 'Violent content', 'Self-promotion', 'Impersonation', 'Platform manipulation', 'Malicious links'];

/** /generate fake-report. Only the first three show on the slash command; the rest work typed and in Customize. */
export const REPORT_OPTIONS = [
    opt('user', 'Who (you by default)', { type: 'user' }),
    opt('message', 'Their message', { maxLength: 300, primary: true, aliases: ['text', 'msg'] }),
    opt('reason', 'Reason (Spam by default)', { maxLength: 60 }),
    opt('time', 'Message time, like 1:33 PM (now by default)', { maxLength: 20, typedOnly: true, aliases: ['timestamp'] }),
    opt('until', 'Limits end, like Nov 14, 2026 (today by default)', { maxLength: 30, typedOnly: true }),
    opt('status_until', 'Account status date (2 years from now by default)', { maxLength: 30, typedOnly: true, aliases: ['account_until'] }),
    opt('tag', 'Server tag next to the name (their real one by default)', { maxLength: 4, typedOnly: true, aliases: ['clantag'] }),
    opt('theme', 'Dark or light', { choices: THEME_CHOICES, typedOnly: true }),
];

/** "1:33 PM", now (UTC, like every other generator clock). */
export function clockNow() {
    return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).replace(/[  ]/g, ' ');
}
/** "Nov 14, 2026", `years` from today. */
export const reportDate = (years = 0) => {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() + years);
    return shortDate(d);
};

/** The person in the box: name, avatar link and server tag, with media consent checked. */
export async function reportAccount(ctx, user, knownMember = null) {
    await assertMediaConsent(ctx, user);
    const member = await memberOf(ctx, user, knownMember);
    const g = user.primaryGuild;
    const tag = g?.tag && g.identityEnabled !== false ? g.tag : null;
    return {
        id: user.id,
        name: member?.displayName ?? user.globalName ?? user.username,
        avatar: (member ?? user).displayAvatarURL({ extension: 'png', size: 128 }),
        tag,
        badge: tag && g.badge && g.identityGuildId ? `https://cdn.discordapp.com/clan-badges/${g.identityGuildId}/${g.badge}.png?size=32` : null,
    };
}

/** The bullet lines, worded exactly as Discord words them. */
export function reportBullets(st) {
    const until = st.until || reportDate(0);
    const on = st.restrictions ?? REPORT_RESTRICTIONS.map((r) => r.value);
    const lines = REPORT_RESTRICTIONS.filter((r) => on.includes(r.value)).map((r) => `You have limited access to ${r.text} until ${until}.`);
    if (st.removed !== false)
        lines.push('One or more pieces of content you posted was removed.');
    if (st.status !== false)
        lines.push(`This violation affects your account status until ${st.status_until || reportDate(2)}.`);
    return lines;
}

/** The state → what core/fakereport.js draws. */
export async function buildReport(st) {
    const acct = st.account;
    const ext = st.ext ?? {};
    const tagText = ext.tag === '-' ? null : (ext.tag || acct.tag);
    const [avatar, badge] = await Promise.all([
        loadImage(ext.avatar?.url ?? acct.avatar),
        tagText && !ext.tag && acct.badge ? loadImage(acct.badge) : null,
    ]);
    return {
        theme: st.theme ?? 'dark',
        reason: st.reason || 'Spam',
        name: ext.name || acct.name, nameColour: null, avatar,
        clanTag: tagText ? { tag: tagText.slice(0, 4), badge } : null,
        time: st.time || clockNow(),
        message: st.message || 'test',
        bullets: reportBullets(st),
    };
}

/* ------------------------------------------------------------- fake member list */

export const MEMBER_LIST_MAX = 10;
export const MEMBER_STATUS_CHOICES = [
    { name: 'Real', value: 'real' },
    { name: 'Online', value: 'online' },
    { name: 'Idle', value: 'idle' },
    { name: 'Do Not Disturb', value: 'dnd' },
    { name: 'Offline', value: 'offline' },
    { name: 'Streaming', value: 'streaming' },
];
const MEMBER_STATUSES = new Set(['online', 'idle', 'dnd', 'offline', 'streaming']);

/** /generate fake-member-list. */
export const MEMBER_LIST_OPTIONS = [
    opt('users', `@a @b @c, up to ${MEMBER_LIST_MAX}`, { maxLength: 400, primary: true, aliases: ['people', 'members'] }),
    opt('status', 'Everyone\'s status', { choices: MEMBER_STATUS_CHOICES }),
    opt('statuses', 'One status per person, in order: online idle dnd', { maxLength: 200, typedOnly: true }),
    opt('header', 'Show the "ONLINE — 2" heading', { type: 'boolean', typedOnly: true }),
    opt('theme', 'Dark, light or AMOLED', { choices: [...THEME_CHOICES, { name: 'AMOLED', value: 'amoled' }], typedOnly: true }),
];

/** One row: name, avatar link, role colour and their real status when Discord shares it. */
export async function memberListPerson(ctx, user, knownMember = null) {
    await assertMediaConsent(ctx, user);
    const member = await memberOf(ctx, user, knownMember);
    const real = member?.presence?.status;
    return {
        id: user.id,
        name: member?.displayName ?? user.globalName ?? user.username,
        avatar: (member ?? user).displayAvatarURL({ extension: 'png', size: 128 }),
        colour: member?.displayHexColor && member.displayHexColor !== '#000000' ? member.displayHexColor : null,
        real: MEMBER_STATUSES.has(real) ? real : 'offline',
        status: null,
        activity: '',
    };
}

/** "@a @b 123…" (or names, in a server) → people, without repeats. The person who ran it when empty. */
export async function memberListPeople(ctx, raw) {
    const tokens = String(raw ?? '').split(/[\s,|]+/).filter(Boolean);
    const found = [];
    for (const t of tokens) {
        if (found.length >= MEMBER_LIST_MAX)
            break;
        const id = t.match(/^<@!?(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(t) ? t : null);
        let user = null;
        let member = null;
        if (id) {
            member = ctx.guild ? await ctx.guild.members.fetch(id).catch(() => null) : null;
            user = member?.user ?? await ctx.client.users.fetch(id).catch(() => null);
        }
        else if (ctx.guild) {
            member = (await ctx.guild.members.fetch({ query: t.replace(/^@/, ''), limit: 1 }).catch(() => null))?.first() ?? null;
            user = member?.user ?? null;
        }
        if (!user)
            throw new UsageError(`Could not find **${t.replace(/[*_`]/g, '').slice(0, 40)}**.`, 'Mention people, or give their IDs.');
        if (!found.some((p) => p.user.id === user.id))
            found.push({ user, member });
    }
    if (!found.length)
        found.push({ user: ctx.author, member: ctx.member ?? null });
    return Promise.all(found.map((p) => memberListPerson(ctx, p.user, p.member)));
}

/** "online idle dnd" → one status per person, in order. Unknown words are an error. */
export function parseStatuses(raw) {
    const alias = { on: 'online', green: 'online', away: 'idle', moon: 'idle', busy: 'dnd', red: 'dnd', off: 'offline', invisible: 'offline', stream: 'streaming', live: 'streaming', real: 'real' };
    return String(raw ?? '').toLowerCase().split(/[\s,|]+/).filter(Boolean).map((w) => {
        const s = alias[w] ?? w;
        if (!MEMBER_STATUSES.has(s) && s !== 'real')
            throw new UsageError(`"${w}" is not a status.`, 'Use online, idle, dnd, offline, streaming or real.');
        return s;
    });
}

const statusOf = (p, all) => {
    const s = p.status ?? (all && all !== 'real' ? all : null);
    return s && s !== 'real' ? s : p.real ?? 'offline';
};

/** The state → what core/fakememberlist.js draws. */
export async function buildMemberList(st) {
    const people = await Promise.all((st.people ?? []).map(async (p) => ({
        name: p.name, avatar: await loadImage(p.avatar), status: statusOf(p, st.status),
        colour: st.roleColours === false ? null : p.colour, activity: p.activity || '',
    })));
    let header = null;
    if (st.header) {
        if (st.headerText)
            header = st.headerText;
        else {
            const online = people.filter((p) => p.status !== 'offline').length;
            header = online === people.length ? `Online — ${online}` : online === 0 ? `Offline — ${people.length}` : `Online — ${online}`;
        }
    }
    return { theme: st.theme ?? 'dark', header, people };
}

/* ------------------------------------------------------------- fake discord server */

export const SERVER_VIEW_CHOICES = [
    { name: 'Mobile profile', value: 'mobile-profile' },
    { name: 'Mobile invite', value: 'mobile-invite' },
    { name: 'Desktop invite', value: 'desktop-invite' },
    { name: 'Desktop profile', value: 'desktop-profile' },
];
export const SERVER_BADGE_CHOICES = [
    { name: 'Discoverable', value: 'discoverable' },
    { name: 'Verified', value: 'verified' },
    { name: 'Partnered', value: 'partnered' },
    { name: 'No badge', value: 'none' },
];

/** /generate fake-discord-server. Only the first two show on the slash command; the rest work typed and in Customize. */
export const SERVER_OPTIONS = [
    opt('invite', 'Invite (this server by default)', { maxLength: 100, primary: true, aliases: ['server', 'code', 'link'] }),
    opt('view', 'Which view', { choices: SERVER_VIEW_CHOICES, aliases: ['layout', 'style'] }),
    opt('name', 'Server name', { maxLength: 100, typedOnly: true }),
    opt('description', 'Server description', { maxLength: 300, typedOnly: true, aliases: ['desc', 'bio'] }),
    // Not called `members`: readCommandOptions keeps the server members of user options under that key.
    opt('member_count', 'Member count, like 60999 or 61k', { maxLength: 12, typedOnly: true, aliases: ['members', 'membercount'] }),
    opt('online', 'Online count, like 15872 or 15.8k', { maxLength: 12, typedOnly: true }),
    opt('boosts', 'Boost count', { maxLength: 6, typedOnly: true }),
    opt('badge', 'Discoverable, verified, partnered or none', { choices: SERVER_BADGE_CHOICES, typedOnly: true }),
    opt('time', 'Phone clock, like 13:21', { maxLength: 8, typedOnly: true }),
    opt('member', 'Show "already a member"', { type: 'boolean', typedOnly: true, aliases: ['joined'] }),
];

/** "60,999", "61k", "1.2m" → a whole number. Null for nonsense. */
export function parseCount(raw) {
    const t = String(raw ?? '').trim().toLowerCase().replace(/[,\s_]/g, '');
    const m = t.match(/^(\d+(?:\.\d+)?)([km])?$/);
    if (!m)
        return null;
    return Math.round(Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1));
}

const badgeOf = (features = []) => (features.includes('VERIFIED') ? 'verified' : features.includes('PARTNERED') ? 'partnered' : features.includes('DISCOVERABLE') ? 'discoverable' : null);
const inviteCode = (raw) => String(raw ?? '').trim().replace(/^<|>$/g, '').replace(/^(https?:\/\/)?(www\.)?(discord\.gg|discord(app)?\.com\/invite)\//i, '').replace(/[/?#].*$/, '');

/**
 * Everything the views need about a real server: from an invite (any server), or this server.
 * Pictures are kept as links and loaded when drawn.
 */
export async function loadServer(ctx, rawInvite) {
    const author = ctx.author;
    if (rawInvite) {
        const code = inviteCode(rawInvite);
        if (!/^[\w-]{2,32}$/.test(code))
            throw new UsageError('That does not look like an invite.', 'Use a link like discord.gg/rivalbot or just the code.');
        const inv = await ctx.client.fetchInvite(code, { withCounts: true }).catch(() => null);
        if (!inv?.guild)
            throw new UsageError('That invite is invalid or expired.', 'Make sure it still works in Discord.');
        const g = inv.guild;
        const real = ctx.client.guilds.cache.get(g.id);
        const member = real ? await real.members.fetch(author.id).catch(() => null) : null;
        return {
            name: g.name, description: g.description ?? real?.description ?? '',
            icon: g.iconURL?.({ extension: 'png', size: 256 }) ?? null,
            banner: g.bannerURL?.({ extension: 'png', size: 1024 }) ?? real?.bannerURL?.({ extension: 'png', size: 1024 }) ?? null,
            splash: g.splashURL?.({ extension: 'png', size: 1024 }) ?? null,
            members: inv.memberCount ?? real?.memberCount ?? 0, online: inv.presenceCount ?? 0,
            boosts: g.premiumSubscriptionCount ?? real?.premiumSubscriptionCount ?? 0,
            badge: badgeOf(g.features), created: g.createdAt?.toISOString?.() ?? null, code: inv.code,
            member: Boolean(member), settings: Boolean(member?.permissions?.has?.('ManageGuild')),
        };
    }
    if (!ctx.guild)
        throw new UsageError('Give an invite link.', 'In a DM there is no server to show, so name one: `invite: discord.gg/rivalbot`.');
    const g = await ctx.client.guilds.fetch({ guild: ctx.guild.id, withCounts: true, force: true }).catch(() => ctx.guild);
    return {
        name: g.name, description: g.description ?? '',
        icon: g.iconURL({ extension: 'png', size: 256 }), banner: g.bannerURL({ extension: 'png', size: 1024 }), splash: g.splashURL({ extension: 'png', size: 1024 }),
        members: g.approximateMemberCount ?? g.memberCount ?? 0, online: g.approximatePresenceCount ?? 0,
        boosts: g.premiumSubscriptionCount ?? 0, badge: badgeOf(g.features), created: g.createdAt?.toISOString?.() ?? null,
        code: g.vanityURLCode ?? 'invite', member: true, settings: Boolean(ctx.member?.permissions?.has?.('ManageGuild')),
    };
}

/** The inviter on the Accept Invite button and the desktop chat message. */
export const inviterOf = (user, member = null) => ({
    name: member?.displayName ?? user.globalName ?? user.username,
    avatar: (member ?? user).displayAvatarURL({ extension: 'png', size: 128 }),
});

/** The state → what core/fakeserver.js draws. */
export async function buildServer(st) {
    const ext = st.ext ?? {};
    const pic = (k) => (ext[k] === '-' ? null : ext[k]?.url ?? st.server[k]);
    const [icon, banner, splash, inviterAvatar] = await Promise.all([
        loadImage(pic('icon')), loadImage(pic('banner')), loadImage(pic('splash')), st.inviter?.avatar ? loadImage(st.inviter.avatar) : null,
    ]);
    const sv = st.server;
    return {
        view: st.view ?? 'mobile-profile',
        name: st.name || sv.name, description: st.description ?? sv.description ?? '',
        icon, banner, splash,
        members: st.members ?? sv.members, online: st.online ?? sv.online, boosts: st.boosts ?? sv.boosts,
        badge: st.badge === 'none' ? null : (st.badge ?? sv.badge),
        member: st.member ?? sv.member, settings: st.settings ?? sv.settings, unread: Boolean(st.unread),
        time: st.time || new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }), code: st.code || sv.code, created: sv.created ? new Date(sv.created) : null,
        inviter: st.inviter ? { name: st.inviter.name, avatar: inviterAvatar } : null,
    };
}

/* =====================================================================================================
 * Social generators: X (Twitter) posts and profiles, TikTok messages and videos, Roblox profile,
 * in-game player list and in-game chat. Each has an option list (what the command takes), and a
 * `build…` that turns the saved state into what its renderer in core/ draws.
 * ===================================================================================================== */

const loadPicture = async (file, what) => {
    if (!file?.url)
        return null;
    const img = await loadImage(file.url, { max: MAX_IMAGE });
    if (!img)
        throw new UsageError(`Could not read the ${what}.`, 'Try uploading it again, or use a PNG or JPG.');
    return img;
};
const cleanHandle = (raw, fallback = 'user') => String(raw || fallback).replace(/^@+/, '').replace(/[^\p{L}\p{N}_.]/gu, '').slice(0, 30) || fallback;

/* ---- X / Twitter ---- */

export const X_THEME_CHOICES = [{ name: 'Light', value: 'light' }, { name: 'Dim', value: 'dim' }, { name: 'Dark', value: 'dark' }];
export const X_BADGE_CHOICES = [{ name: 'Blue tick', value: 'blue' }, { name: 'Gold tick (business)', value: 'gold' }, { name: 'Grey tick (government)', value: 'grey' }, { name: 'No tick', value: 'none' }];
export const TWEET_VIEW_CHOICES = [{ name: 'Just the post', value: 'card' }, { name: 'Full page (with replies)', value: 'page' }];
export const X_FOLLOW_CHOICES = [{ name: 'Follow', value: 'follow' }, { name: 'Following', value: 'following' }, { name: 'Edit profile (your own)', value: 'own' }];

/** /generate fake-tweet: one post, alone or as the whole page with replies. */
export const TWEET_OPTIONS = [
    opt('text', 'What the post says', { required: true, primary: true, maxLength: 560, aliases: ['tweet', 'post'] }),
    opt('user', 'Post as this person (you by default)', { type: 'user' }),
    opt('name', 'Display name', { maxLength: 50 }),
    opt('handle', 'The @handle', { maxLength: 30, aliases: ['username'] }),
    opt('avatar', 'Profile picture', { type: 'attachment', aliases: ['pfp'] }),
    opt('image', 'Picture in the post', { type: 'attachment', aliases: ['media'] }),
    opt('view', 'Just the post (default) or the full page', { choices: TWEET_VIEW_CHOICES }),
    opt('verified', 'Tick next to the name (blue by default)', { choices: X_BADGE_CHOICES, aliases: ['badge', 'tick'] }),
    opt('likes', 'Likes. Example: 161K', { maxLength: 16 }),
    opt('retweets', 'Reposts. Example: 22K', { maxLength: 16, aliases: ['reposts'] }),
    opt('views', 'Views. Example: 7.6M', { maxLength: 16 }),
    opt('replies', 'Full page replies: Name: text | Name: text', { maxLength: 900 }),
    opt('theme', 'Light (default), dim or dark', { choices: X_THEME_CHOICES }),
    opt('quotes', 'Quotes. Example: 40', { maxLength: 16, typedOnly: true }),
    opt('bookmarks', 'Bookmarks. Example: 512', { maxLength: 16, typedOnly: true }),
    opt('time', 'Time, like 6:00 PM (now by default)', { maxLength: 12, typedOnly: true }),
    opt('date', 'Date, like Apr 26, 2023 (today by default)', { maxLength: 20, typedOnly: true }),
    opt('source', 'Old-style source line, like Twitter for iPhone', { maxLength: 40, typedOnly: true }),
    opt('liked', 'Red heart (you liked it)', { type: 'boolean', typedOnly: true }),
];

/** /generate fake-twitter-profile */
export const X_PROFILE_OPTIONS = [
    opt('handle', 'The @handle (yours by default)', { maxLength: 30, primary: true, aliases: ['username'] }),
    opt('user', 'Use this person', { type: 'user' }),
    opt('name', 'Display name', { maxLength: 50 }),
    opt('avatar', 'Profile picture', { type: 'attachment', aliases: ['pfp'] }),
    opt('banner', 'Banner picture', { type: 'attachment', aliases: ['header'] }),
    opt('bio', 'Bio. \\n starts a new line', { maxLength: 320 }),
    opt('followers', 'Followers. Example: 12.4K', { maxLength: 16 }),
    opt('following', 'Following. Example: 128', { maxLength: 16 }),
    opt('verified', 'Tick next to the name (blue by default)', { choices: X_BADGE_CHOICES, aliases: ['badge', 'tick'] }),
    opt('follow', 'Follow button', { choices: X_FOLLOW_CHOICES }),
    opt('theme', 'Light (default), dim or dark', { choices: X_THEME_CHOICES }),
    opt('location', 'Location line', { maxLength: 30, typedOnly: true }),
    opt('link', 'Link line', { maxLength: 60, typedOnly: true }),
    opt('joined', 'Joined, like March 2020', { maxLength: 20, typedOnly: true }),
    opt('posts', 'Post count in the top bar', { maxLength: 16, typedOnly: true }),
    opt('pinned', 'A pinned post under the tabs', { maxLength: 400, typedOnly: true }),
    opt('follows_you', '"Follows you" label', { type: 'boolean', typedOnly: true }),
];

const xBadgeOf = (v) => (v === 'none' || v === false ? false : ['blue', 'gold', 'grey'].includes(v) ? v : 'blue');
const xClock = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).replace(/[\u202f\u00a0]/g, ' ');
const REPLY_AGES = ['2h', '1h', '54m', '41m', '33m', '21m', '12m', '5m'];

/** "Name: text | >text" → replies. `>` in front means the poster answers the reply above it (a thread). */
export function parseTweetReplies(raw, author) {
    const out = [];
    for (const part of String(raw ?? '').split(SWITCHER_LINE_BREAK)) {
        let text = part.trim();
        if (!text)
            continue;
        if (text.startsWith('>')) {
            text = text.slice(1).trim();
            if (out.length)
                out[out.length - 1].thread = true;
            out.push({ ...author, text });
            continue;
        }
        const m = /^([^:]{1,50}):\s*([\s\S]+)$/.exec(text);
        const name = (m ? m[1] : 'user').trim();
        out.push({ name: name.replace(/^@+/, ''), handle: cleanHandle(name.replace(/\s+/g, ''), 'user'), verified: false, text: m ? m[2].trim() : text });
    }
    if (out.length > 8)
        throw new UsageError('The page holds up to 8 replies.');
    return out.map((r, i) => {
        const seed = seedOf(`${r.text}${i}`);
        const likes = seed % 180 + 1;
        return { ...r, text: r.text.slice(0, 500), date: REPLY_AGES[Math.min(i, REPLY_AGES.length - 1)], replies: String(seed % 9 || ''), retweets: String(seed % 14 || ''), likes: String(likes), views: compact(likes * (31 + seed % 40)) };
    });
}

async function xPerson(st) {
    const ext = st.ext ?? {};
    const acct = st.account ?? null;
    const avatar = ext.avatar?.url ? await loadPicture(ext.avatar, 'profile picture') : (acct?.avatar ? await loadImage(acct.avatar) : null);
    const name = st.name || acct?.name || 'User';
    return { name, handle: cleanHandle(st.handle || acct?.username || name.replace(/\s+/g, '')), avatar, verified: xBadgeOf(st.verified) };
}

/** The state → what core/faketwitter.js renderFakeTweet draws. */
export async function buildTweet(st) {
    const author = await xPerson(st);
    const when = new Date(st.stamp ?? Date.now());
    const page = st.view === 'page';
    const replies = page ? parseTweetReplies(st.replies, { name: author.name, handle: author.handle, avatar: author.avatar, verified: author.verified }) : [];
    return {
        view: page ? 'page' : 'card', theme: st.theme ?? 'light', author,
        text: String(st.text ?? '').replace(/\\n/g, '\n'), image: await loadPicture(st.ext?.image, 'picture'),
        time: st.time || xClock(when), date: st.date || shortDate(when), source: st.source ?? '',
        views: countText(st.views, '', { decimalsUnder: 100 }), retweets: countText(st.retweets, ''), quotes: countText(st.quotes, ''),
        likes: countText(st.likes, ''), bookmarks: countText(st.bookmarks, ''), liked: Boolean(st.liked), replies,
    };
}

/** The state → what core/faketwitter.js renderFakeTwitterProfile draws. */
export async function buildTwitterProfile(st) {
    const p = await xPerson(st);
    const pinned = String(st.pinned ?? '').trim();
    const seed = seedOf(pinned);
    return {
        theme: st.theme ?? 'light', ...p, banner: await loadPicture(st.ext?.banner, 'banner'),
        bio: String(st.bio ?? '').replace(/\\n/g, '\n'), location: st.location ?? '', link: st.link ?? '', joined: st.joined || 'March 2020',
        following: countText(st.following, '128'), followers: countText(st.followers, '12.4K'), posts: countText(st.posts, '1,204'),
        follow: st.follow ?? 'follow', followsYou: Boolean(st.follows_you),
        tweet: pinned ? { text: pinned, pinned: true, date: shortDate(new Date(st.stamp ?? Date.now())).replace(/, \d{4}$/, ''), replies: String(seed % 40 + 2), retweets: String(seed % 90 + 5), likes: String(seed % 900 + 40), views: compact((seed % 900 + 40) * 37) } : null,
    };
}

/* ---- TikTok messages and video ---- */

export const TIKTOK_DM_VIEW_CHOICES = [{ name: 'Inbox (the list of chats)', value: 'inbox' }, { name: 'Chat (one conversation)', value: 'chat' }];
const INBOX_TIMES = ['1:01 PM', '12:47 PM', '9:26 AM', 'Yesterday', 'Yesterday', 'Mon', 'Sun', '11/09', '11/02'];
export const TIKTOK_INBOX_MAX = 9;
export const TIKTOK_CHAT_MAX = 14;

/** /generate fake-tiktok-messages: the inbox, or one chat. */
export const TIKTOK_DM_OPTIONS = [
    opt('messages', 'Chat: hey | >hi (> is you). Inbox: Name: preview (2) | Name: preview (wave)', { maxLength: 1200, primary: true, aliases: ['chats', 'text'] }),
    opt('view', 'Inbox (default) or one chat', { choices: TIKTOK_DM_VIEW_CHOICES }),
    opt('user', 'The other person (their name and picture)', { type: 'user' }),
    opt('name', 'The other person\'s name', { maxLength: 40 }),
    opt('avatar', 'The other person\'s picture', { type: 'attachment', aliases: ['pfp'] }),
    opt('theme', 'Light (default) or dark', { choices: THEME_CHOICES }),
    opt('username', 'Their @username (chat)', { maxLength: 30, typedOnly: true }),
    opt('status', 'Under your last message, like Seen (chat)', { maxLength: 30, typedOnly: true }),
    opt('typing', 'They are typing (chat)', { type: 'boolean', typedOnly: true }),
    opt('stamp', 'Time above the chat, like Today 1:01 PM', { maxLength: 30, typedOnly: true }),
    opt('system', 'New followers / Activity / System rows (inbox)', { type: 'boolean', typedOnly: true }),
    opt('badge', 'Red number on the Inbox tab (inbox)', { maxLength: 3, typedOnly: true }),
];

/** "Name: preview (3) | Name: preview (wave)" → inbox rows. */
export function parseInboxRows(raw) {
    const rows = [];
    for (const part of String(raw ?? '').split(SWITCHER_LINE_BREAK)) {
        let text = part.trim();
        if (!text)
            continue;
        const row = { unread: '', wave: false, online: false };
        for (;;) {
            const m = /\s*\((\d{1,3}\+?|wave|online)\)\s*$/i.exec(text);
            if (!m)
                break;
            const flag = m[1].toLowerCase();
            if (flag === 'wave')
                row.wave = true;
            else if (flag === 'online')
                row.online = true;
            else
                row.unread = flag;
            text = text.slice(0, m.index);
        }
        const m = /^([^:]{1,40}):\s*([\s\S]*)$/.exec(text);
        row.name = (m ? m[1] : text).trim().slice(0, 40);
        row.preview = (m ? m[2] : '').trim().slice(0, 120) || (row.wave ? `Say hi to ${row.name}` : 'sent a message');
        rows.push(row);
    }
    if (rows.length > TIKTOK_INBOX_MAX)
        throw new UsageError(`The inbox holds up to ${TIKTOK_INBOX_MAX} chats.`);
    return rows;
}

/** The state → what core/faketiktokdm.js draws (`inbox` or `chat`). */
export async function buildTikTokMessages(st) {
    const acct = st.account ?? null;
    const avatar = st.ext?.avatar?.url ? await loadPicture(st.ext.avatar, 'picture') : (acct?.avatar ? await loadImage(acct.avatar) : null);
    const name = st.name || acct?.name || 'mia';
    const theme = st.theme ?? 'light';
    if (st.view === 'chat') {
        const lines = parseTikTokChat(st.messages);
        return {
            view: 'chat', theme, peer: { name, username: cleanHandle(st.username || acct?.username || name.replace(/\s+/g, '').toLowerCase()), avatar },
            lines: lines.length ? lines : [{ me: false, text: 'heyy' }, { me: true, text: 'hi' }],
            stamp: st.stamp || `Today ${xClock(new Date(st.made ?? Date.now()))}`, status: st.status ?? '', typing: Boolean(st.typing),
        };
    }
    let rows = parseInboxRows(st.messages);
    if (!rows.length)
        rows = parseInboxRows(`${name}: hey are you there (2) | jordan.k: shared a video (1) | Sam: Active 12 minutes ago (wave) | coach_dee: Active now (wave) (online) | lena: Say hi to lena`);
    let t = 0;
    return {
        view: 'inbox', theme, system: Boolean(st.system), inboxBadge: st.badge || String(rows.reduce((n, r) => n + (Number.parseInt(r.unread, 10) || 0), 0) || ''),
        rows: rows.map((r) => ({ ...r, avatar: r.name.toLowerCase() === name.toLowerCase() ? avatar : null, time: r.wave ? '' : INBOX_TIMES[Math.min(t++, INBOX_TIMES.length - 1)] })),
    };
}

/** Chat text → lines. Same rules as the Discord chat box: `|` between messages, `>` in front of yours. */
export function parseTikTokChat(raw) {
    const out = [];
    for (const part of String(raw ?? '').split(SWITCHER_LINE_BREAK)) {
        let text = part.trim();
        const me = text.startsWith('>');
        if (me)
            text = text.slice(1).trim();
        if (text)
            out.push({ me, text: text.slice(0, 400) });
    }
    if (out.length > TIKTOK_CHAT_MAX)
        throw new UsageError(`The chat holds up to ${TIKTOK_CHAT_MAX} messages.`, 'Shorten it, or split it into two pictures.');
    return out;
}

export const TIKTOK_TAB_CHOICES = [{ name: 'For You', value: 'foryou' }, { name: 'Following', value: 'following' }];

/** /generate fake-tiktok-video: a video as it looks while you scroll. */
export const TIKTOK_VIDEO_OPTIONS = [
    opt('caption', 'The caption. #tags and @mentions go bold', { maxLength: 220, primary: true, aliases: ['text'] }),
    opt('image', 'The video picture (tall pictures fit best)', { type: 'attachment', aliases: ['video', 'thumbnail'] }),
    opt('user', 'Posted by this person (you by default)', { type: 'user' }),
    opt('username', 'Username', { maxLength: 30, aliases: ['handle'] }),
    opt('avatar', 'Profile picture', { type: 'attachment', aliases: ['pfp'] }),
    opt('likes', 'Likes. Example: 1.2M', { maxLength: 16 }),
    opt('comments', 'Comments. Example: 8412', { maxLength: 16 }),
    opt('saves', 'Saves. Example: 94.1K', { maxLength: 16, aliases: ['bookmarks'] }),
    opt('shares', 'Shares. Example: 21.3K', { maxLength: 16 }),
    opt('sound', 'Sound line (original sound by default)', { maxLength: 60, typedOnly: true, aliases: ['music'] }),
    opt('verified', 'Blue tick', { type: 'boolean', typedOnly: true }),
    opt('liked', 'Red heart (you liked it)', { type: 'boolean', typedOnly: true }),
    opt('saved', 'Yellow bookmark (you saved it)', { type: 'boolean', typedOnly: true }),
    opt('following', 'Hide the + on the picture (you follow them)', { type: 'boolean', typedOnly: true }),
    opt('tab', 'For You (default) or Following', { choices: TIKTOK_TAB_CHOICES, typedOnly: true }),
];

/** The state → what core/faketiktokdm.js renderFakeTikTokVideo draws. */
export async function buildTikTokVideo(st) {
    const acct = st.account ?? null;
    const avatar = st.ext?.avatar?.url ? await loadPicture(st.ext.avatar, 'profile picture') : (acct?.avatar ? await loadImage(acct.avatar) : null);
    const username = cleanHandle(st.username || acct?.username || 'user');
    return {
        image: await loadPicture(st.ext?.image, 'video picture'), username, avatar, verified: Boolean(st.verified),
        caption: st.caption ?? '', sound: st.sound || `original sound - ${username}`,
        likes: countText(st.likes, '24.1K'), comments: countText(st.comments, '312'), saves: countText(st.saves, '1,204'), shares: countText(st.shares, '586'),
        liked: Boolean(st.liked), saved: Boolean(st.saved), following: Boolean(st.following), tab: st.tab ?? 'foryou',
    };
}

/* ---- Roblox profile, player list, chat ---- */

export const ROBLOX_RELATION_CHOICES = [{ name: 'Your own profile (Edit Profile)', value: 'own' }, { name: 'Someone else (Add Connection)', value: 'stranger' }, { name: 'A friend (Message, Join)', value: 'friend' }];
export const ROBLOX_VIEW_CHOICES = [{ name: 'Player list (top right)', value: 'list' }, { name: 'Player list with a player\'s card open', value: 'card' }, { name: 'Esc menu (People tab)', value: 'menu' }];
export const ROBLOX_CARD_CHOICES = [{ name: 'Friend Request', value: 'request' }, { name: 'Cancel Request (already sent)', value: 'pending' }, { name: 'Unfriend (already friends)', value: 'friend' }];
export const ROBLOX_BACKDROP_CHOICES = [
    { name: 'Baseplate', value: 'baseplate' }, { name: 'Grass', value: 'grass' }, { name: 'Night', value: 'night' }, { name: 'Dark', value: 'dark' },
    { name: 'Transparent (list only)', value: 'transparent' },
];
/** The top-left Roblox bar: closed, menu open, or Studio's white playtest bar (with or without its first-time card). */
export const ROBLOX_TOPBAR_CHOICES = [
    { name: 'Normal', value: 'normal' }, { name: 'Roblox menu open', value: 'menu' },
    { name: 'Playtesting (white bar)', value: 'playtest' }, { name: 'Playtesting + "Ready to playtest?" card', value: 'popup' },
];
export const ROBLOX_PLAYERS_MAX = 12;
export const ROBLOX_CHAT_MAX = 12;

/** /generate fake-roblox-profile: a real Roblox account's page; anything can be overridden. */
export const ROBLOX_PROFILE_OPTIONS = [
    opt('username', 'Roblox username (their avatar and numbers are fetched)', { required: true, primary: true, maxLength: 20, aliases: ['user', 'account'] }),
    opt('display_name', 'Display name (theirs by default)', { maxLength: 30, aliases: ['name'] }),
    opt('bio', 'About text (theirs by default)', { maxLength: 300, aliases: ['about'] }),
    opt('connections', 'Connections. Example: 87', { maxLength: 12, aliases: ['friends'] }),
    opt('followers', 'Followers. Example: 474', { maxLength: 12 }),
    opt('following', 'Following. Example: 17', { maxLength: 12 }),
    opt('buttons', 'Whose view it is', { choices: ROBLOX_RELATION_CHOICES, aliases: ['relation'] }),
    opt('verified', 'Blue verified badge', { type: 'boolean' }),
    opt('online', 'Blue online dot (on by default)', { type: 'boolean', typedOnly: true }),
    opt('theme', 'Dark (default) or light', { choices: THEME_CHOICES, typedOnly: true }),
];

/** /generate fake-roblox-players: the in-game list, a player's card, or the Esc menu. */
export const ROBLOX_PLAYERS_OPTIONS = [
    opt('players', 'Roblox usernames, separated by spaces (up to 12)', { required: true, primary: true, maxLength: 300, aliases: ['users', 'usernames', 'accounts'] }),
    opt('view', 'Player list (default), a player\'s card, or the Esc menu', { choices: ROBLOX_VIEW_CHOICES }),
    opt('selected', 'Whose card is open: 1 is the first player', { type: 'integer', aliases: ['player'] }),
    opt('card', 'First button on the card', { choices: ROBLOX_CARD_CHOICES, aliases: ['relation'] }),
    opt('friends', 'Which players are friends, like 2 4', { maxLength: 40 }),
    opt('backdrop', 'What is behind it', { choices: ROBLOX_BACKDROP_CHOICES, aliases: ['background', 'bg'] }),
    opt('image', 'Your own game screenshot behind it', { type: 'attachment', aliases: ['screenshot'] }),
    opt('stat', 'Leaderboard column, like Money', { maxLength: 14, aliases: ['leaderstat'] }),
    opt('values', 'The column\'s values in order, like 520874 65174 0', { maxLength: 200 }),
    opt('team', 'Team row above the players, like Criminal', { maxLength: 24 }),
    opt('team_color', 'Team colour: red, blue, green, yellow, orange, purple, pink or a hex', { maxLength: 10, typedOnly: true, aliases: ['team_colour'] }),
    opt('team_total', 'Team total in the column', { maxLength: 14, typedOnly: true }),
    opt('topbar', 'The Roblox bar at the top left: normal, menu open, or playtesting', { choices: ROBLOX_TOPBAR_CHOICES, aliases: ['menu', 'bar'] }),
    opt('voice', 'Voice chat on (muted mic in the bar)', { type: 'boolean', aliases: ['mic'] }),
];

/** /generate fake-roblox-chat: the in-game chat window. */
export const ROBLOX_CHAT_OPTIONS = [
    opt('messages', 'Name: text | Name: text. No name makes a grey system line', { required: true, primary: true, maxLength: 1200, aliases: ['chat', 'text'] }),
    opt('backdrop', 'What is behind it', { choices: ROBLOX_BACKDROP_CHOICES.filter((c) => c.value !== 'transparent'), aliases: ['background', 'bg'] }),
    opt('image', 'Your own game screenshot behind it', { type: 'attachment', aliases: ['screenshot'] }),
    opt('typing', 'Text in the chat bar', { maxLength: 60 }),
    opt('list', 'Player list on the right (on by default)', { type: 'boolean' }),
    opt('topbar', 'The Roblox bar at the top left: normal, menu open, or playtesting', { choices: ROBLOX_TOPBAR_CHOICES, aliases: ['menu', 'bar'] }),
    opt('voice', 'Voice chat on (muted mic in the bar)', { type: 'boolean', aliases: ['mic'] }),
];

const robloxCount = (n) => (n == null ? null : n < 10_000 ? Number(n).toLocaleString('en-US') : `${compact(n)}+`);

/** One Roblox account with everything the profile page shows. Missing pieces come back null. */
export async function robloxProfile(name) {
    const [acct] = await robloxAccounts([name]);
    if (!acct?.id)
        return { ...acct, body: null, description: '', verified: false, friends: null, followers: null, following: null };
    const id = acct.id;
    const [user, head, body, friends, followers, following] = await Promise.all([
        robloxJson(`https://users.roblox.com/v1/users/${id}`),
        robloxThumbs('avatar-headshot', [id], '420x420'),
        robloxThumbs('avatar', [id], '420x420'),
        robloxJson(`https://friends.roblox.com/v1/users/${id}/friends/count`),
        robloxJson(`https://friends.roblox.com/v1/users/${id}/followers/count`),
        robloxJson(`https://friends.roblox.com/v1/users/${id}/followings/count`),
    ]);
    return {
        ...acct, avatar: head.get(Number(id)) ?? acct.avatar, body: body.get(Number(id)) ?? null,
        description: String(user?.description ?? '').trim(), verified: Boolean(user?.hasVerifiedBadge),
        friends: robloxCount(friends?.count), followers: robloxCount(followers?.count), following: robloxCount(following?.count),
    };
}

/** The state → what core/fakerobloxgame.js renderFakeRobloxProfile draws. */
export async function buildRobloxProfile(st) {
    const a = st.account ?? {};
    const [avatar, body] = await Promise.all([a.avatar ? loadImage(a.avatar) : null, a.body ? loadImage(a.body) : null]);
    return {
        theme: st.theme ?? 'dark', displayName: st.displayName || a.displayName || a.username, username: a.username, avatar, body,
        verified: st.verified ?? Boolean(a.verified), online: st.online !== false,
        connections: st.connections || a.friends || '0', followers: st.followers || a.followers || '0', following: st.following || a.following || '0',
        bio: st.bio ?? a.description ?? '', relation: st.relation ?? 'own',
    };
}

/** The state → what core/fakerobloxgame.js renderFakeRobloxPlayers draws. */
export async function buildRobloxPlayers(st) {
    const values = String(st.values ?? '').split(/[\s|]+/).filter(Boolean);
    const friends = new Set(String(st.friends ?? '').split(/[\s,|]+/).map((n) => Number.parseInt(n, 10) - 1).filter((n) => n >= 0));
    const view = st.view ?? 'list';
    const needPictures = view !== 'list';
    const players = await Promise.all((st.accounts ?? []).map(async (a, i) => ({
        displayName: a.displayName, username: a.username, friend: friends.has(i), verified: Boolean(a.verified),
        avatar: needPictures && a.avatar ? await loadImage(a.avatar) : null,
        body: view === 'menu' && (a.body || a.avatar) ? await loadImage(a.body || a.avatar) : null,
        stat: values[i] != null ? (/^\d+$/.test(values[i]) ? Number(values[i]).toLocaleString('en-US') : values[i].slice(0, 12)) : '0',
    })));
    const team = String(st.team ?? '').trim();
    return {
        view, players, selected: st.selected ?? 0, relation: st.relation ?? 'request',
        backdrop: st.backdrop ?? 'baseplate', image: await loadPicture(st.ext?.image, 'screenshot'),
        stat: st.stat ?? '', team: team ? { name: team, colour: st.teamColour || 'red', total: st.teamTotal ?? '' } : null,
        topbar: { mode: st.topbar ?? 'normal', voice: Boolean(st.voice) },
    };
}

/** "Name: text | text" → chat lines; a part without "Name:" is a grey system line. */
export function parseRobloxChat(raw) {
    const out = [];
    for (const part of String(raw ?? '').split(SWITCHER_LINE_BREAK)) {
        const text = part.trim();
        if (!text)
            continue;
        const m = /^([A-Za-z0-9_ .]{1,24}):\s*([\s\S]+)$/.exec(text);
        out.push(m ? { name: m[1].trim(), text: m[2].trim().slice(0, 200) } : { text: text.slice(0, 200), system: true });
    }
    if (out.length > ROBLOX_CHAT_MAX)
        throw new UsageError(`The chat window holds up to ${ROBLOX_CHAT_MAX} messages.`, 'Shorten it, or split it into two pictures.');
    return out;
}

/** The state → what core/fakerobloxgame.js renderFakeRobloxChat draws. */
export async function buildRobloxChat(st) {
    return {
        lines: parseRobloxChat(st.messages), backdrop: st.backdrop ?? 'baseplate', image: await loadPicture(st.ext?.image, 'screenshot'),
        typing: st.typing ?? '', list: st.list !== false,
        topbar: { mode: st.topbar ?? 'normal', voice: Boolean(st.voice) },
    };
}

/* =====================================================================================================
 * Telegram (the iPhone app, dark mode): one chat, the Chats tab, a channel, a profile page and the
 * Calls tab. Same shape as the others: an option list, a parser for the typed text, and a `build…`
 * that turns the saved state into what core/faketelegram.js draws.
 * ===================================================================================================== */

export const TG_ACCENT_CHOICES = [{ name: 'Purple to blue (default)', value: 'purple' }, { name: 'Blue', value: 'blue' }, { name: 'Green', value: 'green' }, { name: 'Pink', value: 'pink' }, { name: 'Orange', value: 'orange' }];
export const TG_FRAME_CHOICES = [{ name: 'Full screen', value: 'full' }, { name: 'Just the bubbles', value: 'bubbles' }];
export const TG_ROLE_CHOICES = [{ name: 'Owner (Broadcast bar)', value: 'admin' }, { name: 'Subscriber (Mute)', value: 'subscriber' }, { name: 'Visitor (Join)', value: 'visitor' }];
export const TG_TYPE_CHOICES = [{ name: 'Person', value: 'user' }, { name: 'Channel', value: 'channel' }];
export const TG_HEADER_CHOICES = [{ name: 'Round picture', value: 'avatar' }, { name: 'Full photo', value: 'photo' }];
export const TG_CHAT_MAX = 14;
export const TG_ROWS_MAX = 9;
export const TG_POSTS_MAX = 8;
const TG_SHARED = [
    opt('time', 'Clock on the status bar, like 19:26', { maxLength: 5, typedOnly: true, aliases: ['clock'] }),
    opt('pill', 'Blue TELEGRAM pill on the status bar', { type: 'boolean', typedOnly: true }),
];

/** /generate fake-telegram-chat: one conversation, text bar (and keyboard) included. */
export const TG_CHAT_OPTIONS = [
    opt('messages', 'hey | >hi (> is you). ^ replies to the one before, # is a date pill', { maxLength: 1500, primary: true, aliases: ['text', 'chat'] }),
    opt('user', 'The other person (their name and picture)', { type: 'user' }),
    opt('name', 'The other person\'s name', { maxLength: 40 }),
    opt('avatar', 'The other person\'s picture', { type: 'attachment', aliases: ['pfp'] }),
    opt('status', 'Under their name, like online', { maxLength: 40 }),
    opt('accent', starText('Colour of your bubbles (Premium)'), { choices: TG_ACCENT_CHOICES, aliases: ['colour', 'color'] }),
    opt('keyboard', starText('Show the phone keyboard (Premium)'), { type: 'boolean' }),
    opt('draft', starText('Text typed in the bar, not sent yet (Premium)'), { maxLength: 120, aliases: ['typing'] }),
    opt('unread', 'One tick on your last messages (not read yet)', { type: 'boolean', typedOnly: true }),
    opt('frame', 'Full screen (default) or just the bubbles', { choices: TG_FRAME_CHOICES, typedOnly: true }),
    ...TG_SHARED,
];
/** /generate fake-telegram-chats: the Chats tab. */
export const TG_CHATS_OPTIONS = [
    opt('chats', 'Name: preview (2) | Name: preview (read) | Name: … (muted) (verified)', { maxLength: 1500, primary: true, aliases: ['messages', 'text'] }),
    opt('user', 'A chat with this person (their name and picture)', { type: 'user' }),
    opt('name', 'That person\'s name', { maxLength: 40 }),
    opt('avatar', 'That person\'s picture', { type: 'attachment', aliases: ['pfp'] }),
    opt('player', 'Audio bar under Search: a title, like Song — Artist', { maxLength: 60 }),
    ...TG_SHARED,
];
/** /generate fake-telegram-channel: a channel's posts. */
export const TG_CHANNEL_OPTIONS = [
    opt('posts', 'Post | # Channel created | Post (1.2K). # is a grey pill, (n) the views', { maxLength: 1500, primary: true, aliases: ['messages', 'text'] }),
    opt('name', 'Channel name', { maxLength: 40 }),
    opt('user', 'Who posts (their name and picture)', { type: 'user' }),
    opt('avatar', 'Channel picture', { type: 'attachment', aliases: ['pfp'] }),
    opt('subscribers', 'Subscribers, like 3 or 1.2K', { maxLength: 12, aliases: ['subs'] }),
    opt('role', 'Who is looking: owner (default), subscriber or visitor', { choices: TG_ROLE_CHOICES }),
    opt('author', 'Name signed on the posts', { maxLength: 40, typedOnly: true }),
    opt('player', 'Audio bar under the header: a title', { maxLength: 60, typedOnly: true }),
    ...TG_SHARED,
];
/** /generate fake-telegram-profile: a person's or a channel's profile page. */
export const TG_PROFILE_OPTIONS = [
    opt('name', 'Name on the profile', { maxLength: 40, primary: true }),
    opt('user', 'Use this person\'s name and picture', { type: 'user' }),
    opt('avatar', 'Profile picture', { type: 'attachment', aliases: ['pfp'] }),
    opt('type', 'A person (default) or a channel', { choices: TG_TYPE_CHOICES }),
    opt('header', 'Round picture (default) or full photo', { choices: TG_HEADER_CHOICES }),
    opt('status', 'Under the name: online, 3 subscribers…', { maxLength: 40, aliases: ['line'] }),
    opt('link', '@username, or the channel\'s t.me link', { maxLength: 60, aliases: ['username'] }),
    opt('description', 'Bio or channel description', { maxLength: 240, aliases: ['bio', 'about'] }),
    opt('subscribers', 'Subscribers (channel)', { maxLength: 12, typedOnly: true, aliases: ['subs'] }),
    opt('admins', 'Administrators (channel)', { maxLength: 6, typedOnly: true }),
    opt('visitor', 'Not your own channel: no Edit or admin rows', { type: 'boolean', typedOnly: true }),
    opt('phone', 'Phone number row (person)', { maxLength: 24, typedOnly: true, aliases: ['mobile'] }),
    ...TG_SHARED,
];
/** /generate fake-telegram-calls: the Calls tab. */
export const TG_CALLS_OPTIONS = [
    opt('calls', 'Name: outgoing 2 min | Name: missed | Name: incoming 14 sec (video)', { maxLength: 1200, primary: true, aliases: ['history', 'text'] }),
    opt('user', 'A call with this person (their name and picture)', { type: 'user' }),
    opt('name', 'That person\'s name', { maxLength: 40 }),
    opt('avatar', 'That person\'s picture', { type: 'attachment', aliases: ['pfp'] }),
    ...TG_SHARED,
];

const TG_TZ = () => process.env.TZ || 'Europe/London';
const two = (n) => String(n).padStart(2, '0');
/** Minutes since midnight for the screen's clock: the typed one ("19:26"), else when it was made. */
function tgBase(st) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(st.time ?? '').trim());
    if (m && Number(m[1]) < 24 && Number(m[2]) < 60)
        return Number(m[1]) * 60 + Number(m[2]);
    const [h, min] = new Date(st.made ?? Date.now()).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TG_TZ() }).split(':').map(Number);
    return h * 60 + min;
}
const tgClock = (minutes) => { const m = ((Math.round(minutes) % 1440) + 1440) % 1440; return `${two(Math.floor(m / 60))}:${two(m % 60)}`; };
const tgBar = (st) => ({ clock: tgClock(tgBase(st)), pill: Boolean(st.pill) });
const tgDay = (st, daysAgo = 0) => new Date((st.made ?? Date.now()) - daysAgo * 86_400_000);
const tgMonthDay = (d) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: TG_TZ() });
const tgWeekday = (d) => d.toLocaleDateString('en-US', { weekday: 'short', timeZone: TG_TZ() });
const tgShortDate = (d) => d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: TG_TZ() });
/** The times a list shows going down: today, then weekdays, then dates. */
const tgListTimes = (st) => {
    const base = tgBase(st);
    return [tgClock(base - 3), tgClock(base - 41), tgClock(base - 187), tgWeekday(tgDay(st, 1)), tgWeekday(tgDay(st, 2)), tgWeekday(tgDay(st, 4)), tgShortDate(tgDay(st, 9)), tgShortDate(tgDay(st, 23)), tgShortDate(tgDay(st, 54))];
};
const TG_TIME = /^(?:\d{1,2}:\d{2}(?:\s?[ap]m)?|mon|tue|wed|thu|fri|sat|sun|yesterday|today|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?)$/i;
/** Pulls trailing "(flag)" words off a typed row; `take(flag)` says whether it knew the flag. */
function tgFlags(raw, take) {
    let text = String(raw ?? '').trim();
    for (;;) {
        const m = /\s*\(([^()]{1,16})\)\s*$/.exec(text);
        if (!m || !take(m[1].trim()))
            break;
        text = text.slice(0, m.index);
    }
    return text.trim();
}
const tgPerson = async (st, fallback) => {
    const acct = st.account ?? null;
    return {
        name: String(st.name || acct?.name || fallback).slice(0, 40),
        avatar: st.ext?.avatar?.url ? await loadPicture(st.ext.avatar, 'picture') : (acct?.avatar ? await loadImage(acct.avatar) : null),
    };
};
const tgSelf = async (st) => ({ name: st.self?.name || 'You', avatar: st.self?.avatar ? await loadImage(st.self.avatar).catch(() => null) : null });

/** "hey | >hi | ^what | # Today" → chat items. `>` is you, `^` quotes the message before, `#` is a grey pill. */
export function parseTelegramChat(raw) {
    const out = [];
    for (const part of String(raw ?? '').split(SWITCHER_LINE_BREAK)) {
        let text = part.trim();
        if (!text)
            continue;
        if (text.startsWith('#')) {
            const label = text.slice(1).trim().slice(0, 60);
            if (label)
                out.push({ type: 'service', text: label });
            continue;
        }
        const me = text.startsWith('>');
        if (me)
            text = text.slice(1).trim();
        const reply = text.startsWith('^');
        if (reply)
            text = text.slice(1).trim();
        let time = '';
        text = tgFlags(text, (flag) => (/^\d{1,2}:\d{2}$/.test(flag) && !time ? Boolean(time = flag) : false));
        if (text)
            out.push({ type: 'msg', me, reply, time, text: text.replace(/\\n/g, '\n').slice(0, 500) });
    }
    if (out.length > TG_CHAT_MAX)
        throw new UsageError(`The chat holds up to ${TG_CHAT_MAX} messages.`, 'Shorten it, or split it into two pictures.');
    return out;
}

/** The state → what renderFakeTelegramChat draws. */
export async function buildTelegramChat(st) {
    const peer = await tgPerson(st, 'Mason');
    const self = await tgSelf(st);
    let items = parseTelegramChat(st.messages);
    if (!items.length)
        items = parseTelegramChat('# Today | yo you there | >yeah what\'s up | did you see the update | >^just saw it | >looks clean');
    // Times count back from the clock: a minute or two between messages, more when the speaker changes.
    let at = tgBase(st);
    const stamps = [];
    for (let i = items.length - 1; i >= 0; i--) {
        const m = items[i];
        if (m.type !== 'msg')
            continue;
        stamps[i] = at;
        const prev = items.slice(0, i).reverse().find((x) => x.type === 'msg');
        if (prev)
            at -= prev.me === m.me ? seedOf(`${m.text}${i}`) % 2 : 1 + (seedOf(`${prev.text}${i}`) % 3);
    }
    const lastTheirs = items.map((m) => m.type === 'msg' && !m.me).lastIndexOf(true);
    const built = items.map((m, i) => {
        if (m.type !== 'msg')
            return m;
        const prev = items.slice(0, i).reverse().find((x) => x.type === 'msg');
        return {
            type: 'msg', me: m.me, text: m.text, time: m.time || tgClock(stamps[i]), read: !(st.unread && i > lastTheirs),
            reply: m.reply && prev ? { name: prev.me ? self.name : peer.name, text: prev.text } : null,
        };
    });
    return {
        ...tgBar(st), peer: { ...peer, status: st.status || 'last seen recently' }, me: { name: self.name }, items: built,
        accent: st.accent ?? 'purple', keyboard: Boolean(st.keyboard), draft: st.draft ?? '', frame: st.frame === 'bubbles' ? 'bubbles' : 'full',
    };
}

/** "Name: preview (2) (muted) | Name: preview (read) (19:02)" → the rows of the Chats tab. */
export function parseTelegramChats(raw) {
    const rows = [];
    for (const part of String(raw ?? '').split(SWITCHER_LINE_BREAK)) {
        if (!part.trim())
            continue;
        const row = { unread: '', muted: false, verified: false, ticks: null, time: '' };
        const text = tgFlags(part, (flag) => {
            const k = flag.toLowerCase();
            if (/^\d{1,4}\+?$/.test(k))
                row.unread = k;
            else if (k === 'muted' || k === 'mute')
                row.muted = true;
            else if (k === 'verified' || k === 'tick')
                row.verified = true;
            else if (k === 'read' || k === 'seen')
                row.ticks = 'read';
            else if (k === 'sent')
                row.ticks = 'sent';
            else if (TG_TIME.test(k))
                row.time = flag;
            else
                return false;
            return true;
        });
        const m = /^([^:]{1,40}):\s*([\s\S]*)$/.exec(text);
        row.name = (m ? m[1] : text).trim().slice(0, 40);
        row.preview = (m ? m[2] : '').trim().replace(/\\n/g, '\n').slice(0, 160) || 'Photo';
        if (row.name)
            rows.push(row);
    }
    if (rows.length > TG_ROWS_MAX)
        throw new UsageError(`The list holds up to ${TG_ROWS_MAX} chats.`);
    return rows;
}

/** The state → what renderFakeTelegramChats draws. */
export async function buildTelegramChats(st) {
    const person = await tgPerson(st, 'Mason');
    let rows = parseTelegramChats(st.chats);
    if (!rows.length)
        rows = parseTelegramChats(`${person.name}: you coming tonight? (2) | Saved Messages: Photo (sent) | Telegram: New login. Dear user, we detected a login into your account from a new device (verified) | the boys: Kai: who has the aux (14) (muted) | Ava: see you then (read) | Work: Meeting moved to 3 | Mum: call me when you can (1)`);
    const times = tgListTimes(st);
    const self = await tgSelf(st);
    return {
        ...tgBar(st), me: self, player: st.player?.trim() ? st.player.trim() : Boolean(st.playerBar),
        rows: rows.map((r, i) => ({ ...r, time: r.time || times[Math.min(i, times.length - 1)], avatar: r.name.toLowerCase() === person.name.toLowerCase() ? person.avatar : null })),
    };
}

/** "Post text (1.2K) | # Channel created | Another post" → a channel's items. */
export function parseTelegramPosts(raw) {
    const out = [];
    for (const part of String(raw ?? '').split(SWITCHER_LINE_BREAK)) {
        const text = part.trim();
        if (!text)
            continue;
        if (text.startsWith('#')) {
            const label = text.slice(1).trim().slice(0, 60);
            if (label)
                out.push({ type: 'service', text: label });
            continue;
        }
        const post = { type: 'post', views: '', time: '' };
        post.text = tgFlags(text, (flag) => {
            if (/^\d{1,2}:\d{2}$/.test(flag) && !post.time)
                post.time = flag;
            else if (/^\d[\d.,]*\s?[km]?$/i.test(flag) && !post.views)
                post.views = flag.toUpperCase().replace(/\s/g, '');
            else
                return false;
            return true;
        }).replace(/\\n/g, '\n').slice(0, 600);
        if (post.text)
            out.push(post);
    }
    if (out.length > TG_POSTS_MAX)
        throw new UsageError(`The channel holds up to ${TG_POSTS_MAX} posts and pills.`, 'Shorten it, or split it into two pictures.');
    return out;
}
const tgSubs = (raw, fallback = '3') => {
    const v = String(raw ?? '').trim() || fallback;
    return /[a-z]{3,}/i.test(v) ? v.slice(0, 40) : `${v} subscriber${v === '1' ? '' : 's'}`;
};

/** The state → what renderFakeTelegramChannel draws. */
export async function buildTelegramChannel(st) {
    const acct = st.account ?? null;
    const poster = acct?.avatar ? await loadImage(acct.avatar) : null;
    const picture = st.ext?.avatar?.url ? await loadPicture(st.ext.avatar, 'channel picture') : poster;
    const name = String(st.name || (acct ? `${acct.name} feed` : 'my channel')).slice(0, 40);
    const author = String(st.author || acct?.name || name).slice(0, 40);
    let items = parseTelegramPosts(st.posts);
    if (!items.length)
        items = parseTelegramPosts(`# ${tgMonthDay(tgDay(st, 54))} | # Channel created | # ${tgMonthDay(tgDay(st))} | first post. updates go here`);
    let at = tgBase(st) - 1;
    const posts = items.filter((m) => m.type === 'post').length;
    let n = 0;
    return {
        ...tgBar(st), channel: { name, avatar: picture, sub: tgSubs(st.subscribers) }, role: st.role ?? 'admin',
        player: st.player?.trim() ? st.player.trim() : false, me: { avatar: poster ?? picture },
        items: items.map((m) => {
            if (m.type !== 'post')
                return m;
            n++;
            return { ...m, author, avatar: poster ?? picture, time: m.time || tgClock(at - (posts - n) * 7), views: m.views || String(1 + (seedOf(`${m.text}${n}`) % 9) + (posts - n) * 3) };
        }),
    };
}

/** The state → what renderFakeTelegramProfile draws. */
export async function buildTelegramProfile(st) {
    const channel = st.type === 'channel';
    const person = await tgPerson(st, channel ? 'my channel' : 'Mason');
    const slug = cleanHandle(st.account?.username || person.name.replace(/\s+/g, '').toLowerCase(), channel ? 'channel' : 'user');
    const link = String(st.link ?? '').trim();
    const sub = st.status?.trim() || (channel ? tgSubs(st.subscribers) : 'last seen recently');
    const rows = channel
        ? [{ label: 'share link', value: link ? link.replace(/^https?:\/\//i, '') : `t.me/${slug}`, blue: true, qr: true }, { label: 'description', value: st.description ?? '' }]
        : [{ label: 'mobile', value: st.phone ?? '' }, { label: 'username', value: `@${cleanHandle(link.replace(/^(https?:\/\/)?t\.me\//i, '') || slug)}`, blue: true, qr: true }, { label: 'bio', value: st.description ?? '' }];
    return {
        ...tgBar(st), kind: channel ? 'channel' : 'user', header: st.header === 'photo' && person.avatar ? 'photo' : 'avatar',
        name: person.name, sub, online: /^online$/i.test(sub), avatar: person.avatar, rows,
        admin: channel && !st.visitor ? { admins: String(st.admins || '1').slice(0, 6), subscribers: String(st.subscribers || /^[\d.,]+\s?[km]?/i.exec(sub)?.[0] || '3').trim().slice(0, 8) } : null,
    };
}

/** "Name: outgoing 2 min | Name: missed | Name: incoming 14 sec (video) (Mon)" → the Calls tab's rows. */
export function parseTelegramCalls(raw) {
    const rows = [];
    for (const part of String(raw ?? '').split(SWITCHER_LINE_BREAK)) {
        if (!part.trim())
            continue;
        const row = { video: false, date: '', kind: 'outgoing', detail: '' };
        const text = tgFlags(part, (flag) => {
            if (/^video$/i.test(flag))
                row.video = true;
            else if (TG_TIME.test(flag))
                row.date = flag;
            else
                return false;
            return true;
        });
        const m = /^([^:]{1,40}):\s*([\s\S]*)$/.exec(text);
        row.name = (m ? m[1] : text).trim().slice(0, 40);
        const rest = (m ? m[2] : '').trim();
        const k = /^(outgoing|out|incoming|in|missed|miss|cancell?ed|declined)\b[\s,:-]*/i.exec(rest);
        if (k) {
            const word = k[1].toLowerCase();
            row.kind = word.startsWith('in') ? 'incoming' : word.startsWith('miss') || word === 'declined' ? 'missed' : 'outgoing';
            row.detail = rest.slice(k[0].length).trim().slice(0, 24);
        }
        else {
            row.detail = rest.slice(0, 24);
        }
        if (row.kind === 'missed')
            row.detail = '';
        if (row.name)
            rows.push(row);
    }
    if (rows.length > TG_ROWS_MAX)
        throw new UsageError(`The list holds up to ${TG_ROWS_MAX} calls.`);
    return rows;
}

/** The state → what renderFakeTelegramCalls draws. */
export async function buildTelegramCalls(st) {
    const person = await tgPerson(st, 'Mason');
    let rows = parseTelegramCalls(st.calls);
    if (!rows.length)
        rows = parseTelegramCalls(`${person.name}: outgoing 2 min | ${person.name}: missed | Ava: incoming 14 sec | Kai: outgoing 1 hr 12 min (video) | Mum: missed | ${person.name}: incoming 47 sec`);
    const times = tgListTimes(st);
    return {
        ...tgBar(st), me: await tgSelf(st),
        rows: rows.map((r, i) => ({ ...r, date: r.date || times[Math.min(i, times.length - 1)], avatar: r.name.toLowerCase() === person.name.toLowerCase() ? person.avatar : null })),
    };
}
