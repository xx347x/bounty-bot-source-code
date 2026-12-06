/**
 * The Customize panel under every `/generate` result.
 *
 * Every generator (fake-message, convo, fake-profile, quote, ship, achievement, qr) sends its result
 * through `sendGenerated`, which keeps what it was made from in a short-lived session and puts a
 * Customize button under the result. The button turns the same message into a Components V2 panel:
 * the picture on top, then a card of menus and buttons. Each change redraws the picture in place, and
 * Done goes back to the plain result. Only the person who ran the command can use the panel.
 *
 * Kept out of `commands/` on purpose (the registry loads every file in there).
 * Sessions live in memory; after a restart an old Customize button says so and asks for a new run.
 */
import { starText } from '../../core/premium.js';
import { randomBytes } from 'node:crypto';
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder,
    MediaGalleryItemBuilder, MessageFlags, ModalBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder,
    TextDisplayBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} from 'discord.js';
import { UsageError } from '../../core/errors.js';
import { parseHex } from '../../core/command.js';
import { emoji } from '../../core/emoji.js';
import { hexColour, loadImage } from '../../core/canvaskit.js';
import { renderFakeMessages } from '../../core/fakemessage.js';
import { NAME_EFFECTS, NAME_EFFECT_CHOICES, NAME_FONTS, NAME_FONT_CHOICES } from '../../core/namestyle.js';
import { BACKGROUND_CHOICES } from '../../core/nitrobackgrounds.js';
import { renderFakeProfile } from '../../core/fakeprofile.js';
import { renderFakeSwitcher } from '../../core/fakeswitcher.js';
import { renderFakeApply } from '../../core/fakeapply.js';
import { renderFakeImposter } from '../../core/fakeimposter.js';
import { renderFakeYouTube } from '../../core/fakeyoutube.js';
import { renderFakeYouTubeChannel } from '../../core/fakeytchannel.js';
import { renderFakeTikTok } from '../../core/faketiktok.js';
import { renderFakeRobloxSwitcher } from '../../core/fakeroblox.js';
import { renderFakeTweet, renderFakeTwitterProfile } from '../../core/faketwitter.js';
import { renderFakeTikTokChat, renderFakeTikTokInbox, renderFakeTikTokVideo } from '../../core/faketiktokdm.js';
import { renderFakeTelegramCalls, renderFakeTelegramChannel, renderFakeTelegramChat, renderFakeTelegramChats, renderFakeTelegramProfile } from '../../core/faketelegram.js';
import { renderFakeRobloxChat, renderFakeRobloxPlayers, renderFakeRobloxProfile } from '../../core/fakerobloxgame.js';
import { renderFakeReport } from '../../core/fakereport.js';
import { renderFakeMemberList } from '../../core/fakememberlist.js';
import { renderFakeServer } from '../../core/fakeserver.js';
import { applyRealism, nowClock, realismOn } from '../../core/realism.js';
import { premiumOf, premiumOnlyReply } from '../../core/premiumgate.js';
import { EXTRAS, interactionHasExtra } from '../../core/extras.js';
import {
    ADDABLE_BADGES, APPLY_STATUS_CHOICES, NITRO_TIERS, PROFILE_LAYOUT_CHOICES, PROFILE_TAB_CHOICES, FONT_CHOICES, IMPOSTER_ROLE_CHOICES, GEN_NS, STATUS_CHOICES, SWITCHER_LAYOUTS, SWITCHER_MAX, SWITCHER_STATUS_CHOICES, THEME_CHOICES,
    applyAccount, applyAnswersText, buildApply, buildImposter, buildMessage, buildProfile, buildYouTube, nameStyleFrom, buildSwitcher, parseApplyAnswers, chatLinesText, customizeRow, disclosureNote, messageRenderOptions, nowStamp,
    parseChatLines, personFor, renderFailure, sceneClock, stampSeries, switcherAccount, withRenderSlot,
    YOUTUBE_LAYOUT_CHOICES, YT_TAB_CHOICES, TIKTOK_FOLLOW_CHOICES, ROBLOX_STYLE_CHOICES, ROBLOX_MAX,
    buildYouTubeChannel, buildTikTok, buildRoblox, parseRobloxNames, robloxAccounts,
    REPORT_REASONS, REPORT_RESTRICTIONS, buildReport, reportAccount,
    MEMBER_LIST_MAX, MEMBER_STATUS_CHOICES, buildMemberList, memberListPerson, parseStatuses,
    SERVER_VIEW_CHOICES, SERVER_BADGE_CHOICES, buildServer, loadServer, inviterOf, parseCount,
    X_THEME_CHOICES, X_BADGE_CHOICES, X_FOLLOW_CHOICES, TWEET_VIEW_CHOICES, buildTweet, buildTwitterProfile, parseTweetReplies,
    TIKTOK_DM_VIEW_CHOICES, TIKTOK_TAB_CHOICES, buildTikTokMessages, buildTikTokVideo, parseInboxRows, parseTikTokChat,
    ROBLOX_RELATION_CHOICES, ROBLOX_VIEW_CHOICES, ROBLOX_CARD_CHOICES, ROBLOX_BACKDROP_CHOICES, ROBLOX_TOPBAR_CHOICES, ROBLOX_PLAYERS_MAX,
    buildRobloxProfile, buildRobloxPlayers, buildRobloxChat, parseRobloxChat, robloxProfile,
    TG_ACCENT_CHOICES, TG_ROLE_CHOICES, TG_TYPE_CHOICES, TG_HEADER_CHOICES, buildTelegramChat, buildTelegramChats, buildTelegramChannel, buildTelegramProfile, buildTelegramCalls,
    parseTelegramChat, parseTelegramChats, parseTelegramPosts, parseTelegramCalls,
} from './fakegen.js';

const TTL = 45 * 60_000;
const MAX_SESSIONS = 150;
const LINE_BREAK = /(?<!\|)\|(?!\|)/;
const SESSIONS = new Map();

/* ---------------------------------------------------------------- helpers */

const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const cid = (action, sid, arg) => `bounty:${GEN_NS}:${action}:${sid}${arg ? `:${arg}` : ''}`;
const nameOf = (user, member) => member?.displayName ?? user.globalName ?? user.username;

async function renderPng(make) {
    try {
        return await withRenderSlot(make);
    }
    catch (err) {
        throw renderFailure(err);
    }
}

function hexOf(raw, what) {
    const n = parseHex(String(raw));
    const hex = n === null ? hexColour(raw) : `#${n.toString(16).padStart(6, '0')}`;
    if (!hex)
        throw new UsageError(`That ${what} is not a hex colour.`, 'Use something like #5865F2.');
    return hex;
}

const restyle = (person, name, colour) => {
    if (!colour)
        return { ...person, name: name || person.name };
    // A colour picked in Customize replaces their real name colours (their font stays).
    const hex = hexOf(colour, 'name colour');
    return { ...person, name: name || person.name, nameColour: hex, nameStyle: person.nameStyle ? { ...person.nameStyle, effect: 'solid', colours: [hex] } : null };
};

/** Turns what was typed into the name-style fields ("8bit", "Monkey Bars", "neon") into the stored keys. */
function normaliseNameStyle(o, suffix = '') {
    const fontKey = `name_font${suffix}`;
    const effectKey = `name_effect${suffix}`;
    const find = (table, raw, what) => {
        const t = String(raw).trim().toLowerCase().replace(/[\s_]+/g, '-');
        const hit = Object.entries(table).find(([k, v]) => k === t || String(v.label ?? v).toLowerCase().replace(/[\s_]+/g, '-') === t);
        if (!hit)
            throw new UsageError(`"${raw}" is not a ${what}.`, `Choose from: ${Object.entries(table).map(([k, v]) => v.label ?? v).join(', ')}.`);
        return hit[0];
    };
    if (o[fontKey])
        o[fontKey] = find(NAME_FONTS, o[fontKey], 'name font');
    if (o[effectKey])
        o[effectKey] = find(NAME_EFFECTS, o[effectKey], 'name effect');
}

/** The second person's name style in a convo (name_font2, name_effect2, name_color2). */
const secondStyle = (o) => ({ ...o, name_font: o.name_font2, name_effect: o.name_effect2, name_color: o.name_color2 });

async function someone(style = null) {
    return {
        name: 'Someone', nameColour: null, clanTag: null, appTag: null, nameStyle: style,
        avatar: await loadImage('https://cdn.discordapp.com/embed/avatars/0.png'),
    };
}

const getPath = (obj, path) => path.split('.').reduce((v, k) => v?.[k], obj);
function setPath(obj, path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    const target = keys.reduce((v, k) => v[k], obj);
    if (value === undefined)
        delete target[last];
    else
        target[last] = value;
}

/** A copy of the state the panel can change without touching the live one until the redraw works. */
const branch = (st) => ({
    ...st,
    o: st.o ? { ...st.o, members: { ...st.o.members } } : undefined,
    ext: st.ext ? { ...st.ext } : undefined,
    lines: st.lines ? [...st.lines] : undefined,
    accounts: st.accounts ? st.accounts.map((a) => ({ ...a })) : undefined,
    bar: st.bar ? { ...st.bar } : undefined,
    chat: st.chat ? { ...st.chat, with: { ...st.chat.with }, lines: [...(st.chat.lines ?? [])] } : undefined,
});

/* ----------------------------------------------------------- field forms */

/** A modal: its fields read and write paths in the state ('o.bio', 'ext.name', ...). */
const form = (title, fields) => ({ title, fields });
const f = (path, label, max = 100, extra = {}) => ({ path, label, max, ...extra });

function readField(st, fld) {
    const v = getPath(st, fld.path);
    if (fld.type === 'file')
        return v?.url ?? '';
    if (fld.type === 'lines')
        return (v ?? []).join(' | ');
    if (fld.type === 'chat')
        return chatLinesText(v);
    if (fld.type === 'qa')
        return applyAnswersText(v);
    return v == null ? '' : String(v);
}

function writeField(next, fld, raw) {
    const v = String(raw ?? '').trim();
    if (fld.type === 'lines') {
        next.lines = v.split(LINE_BREAK).map((x) => x.trim()).filter(Boolean);
        if (next.lines.length > 10)
            throw new UsageError('10 lines is the limit for one image.', 'Split it into two convos.');
        return;
    }
    if (fld.type === 'chat') {
        next.chat.lines = parseChatLines(v);
        return;
    }
    if (fld.type === 'qa') {
        next.questions = parseApplyAnswers(v);
        if (!next.questions.length)
            throw new UsageError('Give at least one question.', 'Format: Question: answer | Question: answer');
        return;
    }
    let value = v || undefined;
    if (value && fld.type === 'file') {
        if (!/^https?:\/\/\S+$/i.test(value))
            throw new UsageError(`${fld.label} has to be a link starting with https://.`);
        value = { url: value, name: value.split('/').pop()?.split('?')[0] || 'image', contentType: null, size: 0 };
    }
    if (value && fld.type === 'percent') {
        if (!/^\d{1,3}$/.test(value) || Number(value) > 100)
            throw new UsageError('The percentage has to be a whole number from 0 to 100.');
        value = Number(value);
    }
    setPath(next, fld.path, value);
}

function buildModal(s, name) {
    const def = KINDS[s.kind].forms[name];
    const modal = new ModalBuilder().setCustomId(cid('form', s.id, name)).setTitle(clip(def.title, 45));
    for (const fld of def.fields) {
        const input = new TextInputBuilder().setCustomId(fld.path).setLabel(clip(fld.label, 45))
            .setStyle(fld.long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(false).setMaxLength(fld.max);
        const cur = readField(s.state, fld).slice(0, fld.max);
        if (cur)
            input.setValue(cur);
        modal.addComponents(new ActionRowBuilder().addComponents(input));
    }
    return modal;
}

/* -------------------------------------------------------------- UI pieces */

const stringRow = (s, field, placeholder, options, { multi = false } = {}) => {
    const menu = new StringSelectMenuBuilder().setCustomId(cid('sel', s.id, field)).setPlaceholder(clip(placeholder, 100))
        .addOptions(options.map((o) => ({ label: clip(o.label, 100), value: o.value, ...(o.default ? { default: true } : {}) })));
    if (multi)
        menu.setMinValues(0).setMaxValues(options.length);
    return new ActionRowBuilder().addComponents(menu);
};
const userRow = (s, field, placeholder) => new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder().setCustomId(cid('sel', s.id, field)).setPlaceholder(placeholder),
);
/** A user menu that can hold several people (mutual friends), with the current ones pre-selected. */
const userMenu = (s, field, placeholder, current = []) => {
    const menu = new UserSelectMenuBuilder().setCustomId(cid('sel', s.id, field)).setPlaceholder(placeholder).setMinValues(0).setMaxValues(8);
    const ids = current.map((u) => u.id).filter(Boolean).slice(0, 8);
    if (ids.length)
        menu.setDefaultUsers?.(ids);
    return menu;
};
/**
 * Every panel button is grey with a white icon, so the panel has no colour of its own. The icon comes from
 * what the button is for (its form or switch name); `icon` overrides it.
 */
const BUTTON_ICONS = {
    ask: {
        accounts: 'gi_users', activity: 'gi_bell', channel: 'gi_at', chat: 'gi_chat', colours: 'gi_theme', connections: 'gi_link', dates: 'gi_clock',
        details: 'gi_text', embed: 'gi_layout', header: 'gi_layout', invite: 'gi_link', links: 'gi_link', more: 'gi_more', mutuals: 'gi_users',
        person: 'gi_user', picture: 'gi_image', pictures: 'gi_image', profile: 'gi_user', questions: 'gi_list', reactions: 'gi_heart', reply: 'gi_reply',
        server: 'gi_flag', stats: 'gi_numbers', statuses: 'gi_list', style: 'gi_wand', text: 'gi_text', video: 'gi_video', videos: 'gi_video',
        custom: 'gi_plus', bar: 'gi_user', post: 'gi_text', account: 'gi_user', replies: 'gi_reply', messages: 'gi_chat', players: 'gi_users',
        board: 'gi_trophy', friends: 'gi_heart', extras: 'gi_more', pinned: 'gi_pin', scene: 'gi_scene', chatbar: 'gi_typing', place: 'gi_place',
        chats: 'gi_chat', posts: 'gi_text', calls: 'gi_phone',
    },
    tog: {
        add: 'gi_plus', theme: 'gi_theme', verified: 'gi_verified', liked: 'gi_heart', saved: 'gi_bookmark', following: 'gi_users', typing: 'gi_typing',
        system: 'gi_bell', list: 'gi_list', online: 'gi_view', followsyou: 'gi_users', status: 'gi_view', unread: 'gi_bell', username: 'gi_at',
        member: 'gi_user', settings: 'gi_more', figure: 'gi_image', pixelate: 'gi_image', rules: 'gi_list', subscribed: 'gi_bell', platform: 'gi_phone',
        board: 'gi_trophy', menu: 'gi_list', header: 'gi_layout', frame: 'gi_layout', colours: 'gi_theme', rounded: 'gi_layout',
        keyboard: 'gi_typing', pill: 'gi_phone', playerBar: 'gi_music', read: 'gi_view', owner: 'gi_user',
    },
};
const iconOf = (action, arg) => BUTTON_ICONS[action]?.[arg] ?? (action === 'ask' ? 'gi_text' : 'gi_customize');
const btn = (s, action, arg, label, _changed = false, icon = null) => new ButtonBuilder()
    .setCustomId(cid(action, s.id, arg)).setLabel(label).setStyle(ButtonStyle.Secondary).setEmoji(emoji(icon ?? iconOf(action, arg)));
const done = (s) => new ButtonBuilder().setCustomId(cid('done', s.id)).setLabel('Done').setStyle(ButtonStyle.Secondary).setEmoji(emoji('gi_done'));
const buttons = (...row) => new ActionRowBuilder().addComponents(...row);
const labelOf = (list, value, fallback) => list.find((c) => c.value === value)?.name ?? fallback;
const onOff = (v) => (v ? 'On' : 'Off');

/* ------------------------------------------------------------ the kinds */

const MESSAGE_TOGGLES = [
    ['edited', 'Mark as edited', 'toggle'], ['highlight', 'Mention highlight', 'mention_highlight'],
    ['divider', 'Date divider', 'divider'], ['plain', 'Plain text (no markdown)', 'no_markdown'],
    ['spoilers', 'Reveal spoilers', 'reveal_spoilers'], ['username', 'Show username', 'use_username'],
    ['noclan', 'Hide server tag', 'hide_clantags'], ['verified', 'Verified app tick', 'verified_app'],
];
const MESSAGE_THEMES = THEME_CHOICES;

const NAME_STYLE_FORM = form('Name style', [
    f('o.name_font', 'Font: Tempo, Sakura, Medieval, 8Bit, Headbang...', 20), f('o.name_effect', 'Effect: Gradient, Neon, Toon, Pop, Gummy, Prism', 20),
    f('o.name_color', 'Colour(s): #ff0080, or two: #ff0080 #7928ca', 80),
]);
const replyForm = form('Reply', [f('o.reply_author', 'Replying to (name)', 40), f('o.reply_text', 'Their message', 300, { long: true })]);
const reactionsForm = form('Reactions', [f('o.reactions', 'Reactions, like Skull:5 Fire:3', 300)]);
const embedForm = form('Embed', [
    f('o.embed_title', 'Title', 256), f('o.embed_description', 'Description', 2000, { long: true }),
    f('o.embed_footer', 'Footer', 200), f('o.embed_fields', 'Fields: Name:Value | Name:Value', 1000),
    f('o.embed_image', 'Image link', 1000, { type: 'file' }),
]);

/** fake-message and convo share the selects and most buttons. */
function messageRows(s, convo) {
    const { o, ext } = s.state;
    const rows = [userRow(s, 'user', 'Switch to another user…')];
    if (convo)
        rows.push(userRow(s, 'user2', 'Switch the second user…'));
    rows.push(
        stringRow(s, 'theme', labelOf(THEME_CHOICES, o.theme ?? 'dark', 'Dark'), MESSAGE_THEMES.map((c) => ({ label: c.name, value: c.value }))),
        stringRow(s, 'background', `Background: ${labelOf(BACKGROUND_CHOICES, o.background ?? 'default', 'Default (flat colour)')}`, BACKGROUND_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
        stringRow(s, 'font', labelOf(FONT_CHOICES, o.display_font ?? 'default', 'Default'), FONT_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
        stringRow(s, 'toggles', 'Options', MESSAGE_TOGGLES.map(([value, label, key]) => ({ label, value, default: Boolean(o[key]) })), { multi: true }),
    );
    const hasEmbed = ['embed_title', 'embed_description', 'embed_footer', 'embed_fields', 'embed_image'].some((k) => o[k]);
    rows.push(
        buttons(
            btn(s, 'ask', 'text', 'Text', Boolean(ext.name || ext.name2 || o.image)),
            btn(s, 'ask', 'reply', 'Reply', Boolean(o.reply_author || o.reply_text || o.reply_user)),
            btn(s, 'ask', 'reactions', 'Reactions', Boolean(o.reactions)),
            btn(s, 'ask', 'embed', 'Embed', hasEmbed),
            btn(s, 'ask', 'colours', 'Colours', Boolean(ext.name_colour || ext.name_colour2 || o.embed_color)),
        ),
        buttons(btn(s, 'ask', 'style', 'Name style', Boolean(o.name_font || o.name_effect || o.name_color)), done(s)),
    );
    return rows;
}

function messageSelect(next, field, interaction) {
    const o = next.o;
    const user = interaction.users?.first();
    const member = interaction.members?.first() ?? null;
    if (field === 'user' || field === 'user2') {
        const key = field;
        o[key] = user;
        o.members[key] = member;
        if (field === 'user')
            delete next.ext.name;
        else
            delete next.ext.name2;
    }
    else if (field === 'theme') {
        o.theme = interaction.values[0];
    }
    else if (field === 'background') {
        o.background = interaction.values[0] === 'default' ? undefined : interaction.values[0];
    }
    else if (field === 'font') {
        o.display_font = interaction.values[0];
    }
    else if (field === 'toggles') {
        for (const [value, , key] of MESSAGE_TOGGLES)
            o[key] = interaction.values.includes(value);
    }
}

async function drawMessage(ctx, st) {
    const { o, ext } = st;
    if (!o.text?.trim())
        throw new UsageError('Give the text to put in their mouth.');
    const target = o.user ?? ctx.author;
    const person = restyle(await personFor(ctx, target, o.user ? o.members?.user ?? null : ctx.member, o), ext.name, ext.name_colour);
    const [stamp] = stampSeries(o.timestamp, 1);
    const message = await buildMessage(ctx, o, person, o.text, stamp, true);
    return { png: await renderPng(() => renderFakeMessages([message], messageRenderOptions(o))), name: 'message.png' };
}

async function drawConvo(ctx, st) {
    const { o, ext, lines } = st;
    if (!lines?.length)
        throw new UsageError('Give the lines, separated by |.', 'Example: `hey | hi! | how are you`');
    const first = o.user ?? ctx.author;
    const [a, b] = await Promise.all([
        personFor(ctx, first, o.user ? o.members?.user ?? null : ctx.member, o),
        o.user2 ? personFor(ctx, o.user2, o.members?.user2 ?? null, secondStyle(o)) : someone(nameStyleFrom(secondStyle(o))),
    ]);
    const people = [restyle(a, ext.name, ext.name_colour), restyle(b, ext.name2, ext.name_colour2)];
    const stamps = stampSeries(o.timestamp, lines.length);
    const last = lines.length - 1;
    const messages = await Promise.all(lines.map((line, i) => buildMessage(ctx, o, people[i % 2], line, stamps[i], i === last)));
    return { png: await renderPng(() => renderFakeMessages(messages, messageRenderOptions(o))), name: 'conversation.png' };
}

const PROFILE_BADGES = (group) => ADDABLE_BADGES.filter((b) => b.group === group);
const PROFILE_THEMES = [{ name: 'Dark', value: 'dark' }, { name: 'Light', value: 'light' }, { name: 'AMOLED', value: 'amoled' }];
const PROFILE_PAGES = [['look', 'Look'], ['name', 'Name & text'], ['badges', 'Badges'], ['people', 'Mutuals & activity']];
const NITRO_OPTIONS = [
    { label: 'Auto (what the account really has)', value: 'auto' }, { label: 'No Nitro badge', value: 'none' }, { label: 'Nitro', value: 'nitro' },
    ...NITRO_TIERS.map((t) => ({ label: `Nitro ${t[0].toUpperCase()}${t.slice(1)}`, value: `nitro_${t}` })),
];
const BOOST_OPTIONS = [
    { label: 'Auto (what the account really has)', value: 'auto' }, { label: 'No booster badge', value: 'none' },
    ...ADDABLE_BADGES.filter((b) => b.key.startsWith('boost')).map((b) => ({ label: b.label, value: b.key })),
];

const profileForms = {
    activity: form('Activity', [
        f('o.playing', 'Game', 60), f('o.party', 'Party, like 3 of 5', 40), f('o.playing_time', 'Time played, like 2h', 40),
        f('o.streak', 'Streak, like 7', 40), f('o.trending', 'Trending (on, or your own text)', 30),
    ]),
    text: form('Profile text', [
        f('o.display_name', 'Display name', 32), f('o.username_text', 'Username', 32), f('o.bio', 'About me', 400, { long: true }),
        f('o.pronouns', 'Pronouns', 40), f('o.custom_status', 'Custom status', 128),
    ]),
    colours: form('Name, banner and profile colours', [
        f('o.name_color', 'Name colour(s): #ff0080, or #ff0080 #7928ca', 80),
        f('o.banner_color', 'Banner colour or gradient: #5865F2 / #a #b @135', 80),
        f('o.profile_color', 'Whole-profile background colour or gradient', 80),
    ]),
    connections: form('Connections', [f('o.connections', 'spotify:name | tiktok:name | …', 400, { long: true })]),
    mutuals: form('Mutual friends and servers', [
        f('o.mutual_friends', 'Friends: a number, or @mentions / user IDs', 400, { long: true }),
        f('o.mutual_servers', 'Servers: a number, or IDs / invite links / names split by |', 400, { long: true }),
        f('o.member_since', 'Member Since text', 40), f('o.added', 'Friends Since (a date, or on)', 40),
    ]),
};

/** Servers the bot shares with the person who ran the command (up to 25 fit one menu). */
function sharedGuilds(s) {
    const guilds = s.client?.guilds?.cache;
    if (!guilds)
        return [];
    return [...guilds.values()].filter((g) => g.members?.cache?.has(s.owner)).slice(0, 25);
}

const PROFILE = {
    forms: profileForms,
    afterForm(next, name) {
        if (name === 'colours')
            nameStyleFrom(next.o);
    },
    async draw(ctx, st) {
        const profile = await buildProfile(ctx, st.o);
        const png = await renderPng(() => renderFakeProfile(profile));
        return { png, name: 'profile.png', facts: { nitro: profile.hasNitro } };
    },
    rows(s) {
        const { o } = s.state;
        const page = s.page ?? 'look';
        const nav = buttons(...PROFILE_PAGES.map(([key, label]) => new ButtonBuilder().setCustomId(cid('page', s.id, key)).setLabel(label)
            // The page you are on is greyed out rather than coloured.
            .setStyle(ButtonStyle.Secondary).setDisabled(key === page)));
        const rows = [nav];
        if (page === 'look') {
            const themeNow = o.amoled ? 'amoled' : (o.theme ?? 'dark');
            rows.push(
                userRow(s, 'user', 'Switch to another user…'),
                stringRow(s, 'layout', `Layout: ${labelOf(PROFILE_LAYOUT_CHOICES, o.layout ?? 'mobile', 'Mobile profile')}`, PROFILE_LAYOUT_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
                stringRow(s, 'theme', `Theme: ${labelOf(PROFILE_THEMES, themeNow, 'Dark')}`, PROFILE_THEMES.map((c) => ({ label: c.name, value: c.value }))),
                stringRow(s, 'status', `Status: ${labelOf(STATUS_CHOICES, o.status ?? 'online', 'Online')}`, STATUS_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
                buttons(
                    btn(s, 'ask', 'colours', 'Colours & gradients', Boolean(o.banner_color || o.profile_color || o.name_color)),
                    btn(s, 'tog', 'platform', `Mobile icon: ${onOff(o.platform === 'mobile')}`, o.platform === 'mobile'),
                    btn(s, 'tog', 'min', `Minimized: ${onOff(o.minimized)}`, Boolean(o.minimized)),
                    btn(s, 'tog', 'decos', `Decorations: ${onOff(o.decorations !== false)}`, o.decorations === false),
                    btn(s, 'tog', 'board', `Board tab: ${onOff(o.board)}`, Boolean(o.board)),
                ),
            );
        }
        else if (page === 'name') {
            const hasText = Boolean(o.display_name || o.username_text || o.bio || o.pronouns || o.custom_status);
            rows.push(
                stringRow(s, 'nfont', `Name font: ${NAME_FONTS[o.name_font]?.label ?? 'gg sans (default)'}`, NAME_FONT_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
                stringRow(s, 'neffect', `Name effect: ${NAME_EFFECTS[o.name_effect] ?? 'Automatic (solid, or gradient with two colours)'}`,
                    [{ label: 'Automatic', value: 'auto' }, ...NAME_EFFECT_CHOICES.map((c) => ({ label: c.name, value: c.value }))]),
                buttons(
                    btn(s, 'ask', 'colours', 'Name colour(s)', Boolean(o.name_color)),
                    btn(s, 'ask', 'text', 'Name, bio & status', hasText),
                    btn(s, 'ask', 'connections', 'Connections', Boolean(o.connections)),
                    btn(s, 'tog', 'username', `Show username: ${onOff(o.use_username)}`, Boolean(o.use_username)),
                ),
            );
        }
        else if (page === 'badges') {
            const extra = o.extra_badges ?? [];
            const nitroNow = o.nitro_tier ?? (o.nitro === false ? 'none' : o.nitro === true ? 'nitro' : 'auto');
            const boostNow = o.hide_boost ? 'none' : (extra.find((k) => k.startsWith('boost')) ?? 'auto');
            rows.push(
                stringRow(s, 'nitro', `Nitro badge: ${NITRO_OPTIONS.find((x) => x.value === nitroNow)?.label ?? 'Auto'}`, NITRO_OPTIONS),
                stringRow(s, 'boost', `Booster badge: ${BOOST_OPTIONS.find((x) => x.value === boostNow)?.label ?? 'Auto'}`, BOOST_OPTIONS),
                stringRow(s, 'badges1', 'Add other badges', PROFILE_BADGES(1).map((b) => ({ label: b.label, value: b.key, default: extra.includes(b.key) })), { multi: true }),
                buttons(btn(s, 'tog', 'hidebadges', `Hide all badges: ${onOff(o.hide_badges)}`, Boolean(o.hide_badges))),
            );
        }
        else {
            const guilds = sharedGuilds(s);
            rows.push(
                new ActionRowBuilder().addComponents(userMenu(s, 'mutual_users', 'Pick mutual friends (DMs, group chats, servers)…', o.mutual_users)),
            );
            if (guilds.length) {
                const chosen = o.mutual_guilds ?? [];
                rows.push(stringRow(s, 'mutual_guilds', 'Pick mutual servers…', guilds.map((g) => ({ label: g.name, value: g.id, default: chosen.includes(g.id) })), { multi: true }));
            }
            rows.push(
                stringRow(s, 'tab', `Open tab: ${labelOf(PROFILE_TAB_CHOICES, o.tab ?? 'activity', 'Activity')} (Full profile)`, PROFILE_TAB_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
                buttons(
                    btn(s, 'ask', 'mutuals', 'Counts, IDs & invites', Boolean(o.mutual_friends || o.mutual_servers)),
                    btn(s, 'ask', 'activity', 'Activity', Boolean(o.playing)),
                ),
            );
        }
        rows.push(buttons(done(s)));
        return rows;
    },
    select(next, field, interaction) {
        const o = next.o;
        const v = interaction.values?.[0];
        if (field === 'user') {
            o.user = interaction.users.first();
            o.members.user = interaction.members?.first() ?? null;
            delete o.display_name;
            delete o.username_text;
        }
        else if (field === 'layout') {
            o.layout = PROFILE_LAYOUT_CHOICES.some((c) => c.value === v) ? v : undefined;
        }
        else if (field === 'status') {
            o.status = v;
        }
        else if (field === 'theme') {
            o.theme = v === 'light' ? 'light' : 'dark';
            o.amoled = v === 'amoled';
        }
        else if (field === 'tab') {
            o.tab = v;
        }
        else if (field === 'nfont') {
            o.name_font = v === 'default' ? undefined : v;
        }
        else if (field === 'neffect') {
            o.name_effect = v === 'auto' ? undefined : v;
        }
        else if (field === 'nitro') {
            // One Nitro badge: this replaces the real one rather than adding a second.
            o.nitro = undefined;
            o.nitro_tier = v === 'auto' ? undefined : v;
        }
        else if (field === 'boost') {
            o.extra_badges = (o.extra_badges ?? []).filter((k) => !k.startsWith('boost'));
            o.hide_boost = v === 'none';
            if (v !== 'auto' && v !== 'none')
                o.extra_badges.push(v);
        }
        else if (field === 'badges1') {
            const group = PROFILE_BADGES(1).map((b) => b.key);
            o.extra_badges = [...(o.extra_badges ?? []).filter((k) => !group.includes(k)), ...interaction.values];
        }
        else if (field === 'mutual_users') {
            o.mutual_users = [...(interaction.users?.values() ?? [])];
        }
        else if (field === 'mutual_guilds') {
            o.mutual_guilds = [...interaction.values];
        }
    },
    toggle(next, name) {
        const o = next.o;
        if (name === 'min')
            o.minimized = !o.minimized;
        else if (name === 'decos')
            o.decorations = o.decorations === false;
        else if (name === 'platform')
            o.platform = o.platform === 'mobile' ? undefined : 'mobile';
        else if (name === 'username')
            o.use_username = !o.use_username;
        else if (name === 'hidebadges')
            o.hide_badges = !o.hide_badges;
        else if (name === 'board')
            o.board = !o.board;
    },
};

const MESSAGE = {
    forms: {
        text: form('Message', [
            f('o.text', 'Message text', 2000, { long: true }), f('ext.name', 'Display name', 32),
            f('o.timestamp', 'Timestamp, like 16:32', 40), f('o.image', 'Image link', 1000, { type: 'file' }),
        ]),
        reply: replyForm, reactions: reactionsForm, embed: embedForm,
        colours: form('Colours', [f('ext.name_colour', 'Name colour, like #5865F2', 20), f('o.embed_color', 'Embed colour, like #5865F2', 20)]),
        style: NAME_STYLE_FORM,
    },
    afterForm: (next, name) => { if (name === 'style') normaliseNameStyle(next.o); },
    draw: drawMessage,
    rows: (s) => messageRows(s, false),
    select: messageSelect,
};

const CONVO = {
    forms: {
        text: form('Conversation', [
            f('lines', 'Lines, separated by |', 1500, { long: true, type: 'lines' }), f('ext.name', 'First name', 32),
            f('ext.name2', 'Second name', 32), f('o.timestamp', 'Timestamp, like 16:32', 40),
        ]),
        reply: replyForm, reactions: reactionsForm, embed: embedForm,
        colours: form('Colours', [
            f('ext.name_colour', 'First name colour', 20), f('ext.name_colour2', 'Second name colour', 20), f('o.embed_color', 'Embed colour', 20),
        ]),
        style: form('Name styles', [
            f('o.name_font', 'First name: font (Tempo, 8Bit, Medieval...)', 20), f('o.name_effect', 'First name: effect (Neon, Gradient...)', 20),
            f('o.name_color', 'First name: colour(s), like #ff0080 #7928ca', 80),
            f('o.name_font2', 'Second name: font', 20), f('o.name_color2', 'Second name: colour(s)', 80),
        ]),
    },
    afterForm: (next, name) => { if (name === 'style') { normaliseNameStyle(next.o); normaliseNameStyle(next.o, '2'); } },
    draw: drawConvo,
    rows: (s) => messageRows(s, true),
    select: messageSelect,
};

/* ---- text generators: quote, ship, achievement, qr ---- */

const QUOTE_STYLES = [{ name: 'Italic', value: 'italic' }, { name: 'Bold', value: 'bold' }, { name: 'Plain', value: 'plain' }, { name: 'Block quote', value: 'block' }];
const QUOTE = {
    forms: { text: form('Quote', [f('text', 'The quote', 1000, { long: true }), f('who', 'Attributed to', 60)]) },
    draw(ctx, st) {
        if (!st.text?.trim())
            throw new UsageError('Give the quote.');
        const q = `"${st.text.slice(0, 1000)}"`;
        const styled = { italic: `*${q}*`, bold: `**${q}**`, plain: q, block: `> ${q.replace(/\n/g, '\n> ')}` }[st.style ?? 'italic'];
        return { text: `${styled}\n\n— ${st.who || ctx.author.username}, probably` };
    },
    rows: (s) => [
        userRow(s, 'user', 'Switch to another user…'),
        stringRow(s, 'style', labelOf(QUOTE_STYLES, s.state.style ?? 'italic', 'Italic'), QUOTE_STYLES.map((c) => ({ label: c.name, value: c.value }))),
        buttons(btn(s, 'ask', 'text', 'Text', Boolean(s.state.who)), done(s)),
    ],
    select(next, field, interaction) {
        if (field === 'user')
            next.who = nameOf(interaction.users.first(), interaction.members?.first());
        else
            next.style = interaction.values[0];
    },
};

const SHIP_BARS = [{ name: 'Blocks', value: 'blocks', on: '█', off: '░' }, { name: 'Dots', value: 'dots', on: '●', off: '○' }, { name: 'Shaded', value: 'shaded', on: '▓', off: '░' }];
const SHIP = {
    forms: { text: form('Ship', [f('a', 'First name', 60), f('b', 'Second name', 60), f('pct', 'Percentage (0-100, blank for random)', 3, { type: 'percent' })]) },
    draw(ctx, st) {
        if (!st.a || !st.b)
            throw new UsageError('Give two names.');
        let hash = 0;
        for (const c of [st.a, st.b].sort().join(''))
            hash = (hash * 31 + c.charCodeAt(0)) % 101;
        const pct = st.pct ?? hash;
        const bar = SHIP_BARS.find((x) => x.value === (st.style ?? 'blocks')) ?? SHIP_BARS[0];
        const n = Math.round(pct / 10);
        return { text: `${st.a} ${emoji('heart')} ${st.b}\n\n\`${bar.on.repeat(n)}${bar.off.repeat(10 - n)}\` **${pct}%**` };
    },
    rows: (s) => [
        userRow(s, 'a', 'Pick the first person…'),
        userRow(s, 'b', 'Pick the second person…'),
        stringRow(s, 'style', labelOf(SHIP_BARS, s.state.style ?? 'blocks', 'Blocks'), SHIP_BARS.map((c) => ({ label: c.name, value: c.value }))),
        buttons(btn(s, 'ask', 'text', 'Text', s.state.pct != null), done(s)),
    ],
    select(next, field, interaction) {
        if (field === 'style')
            next.style = interaction.values[0];
        else
            next[field] = nameOf(interaction.users.first(), interaction.members?.first());
    },
};

const HEADERS = ['Achievement Get!', 'Advancement Made!', 'Challenge Complete!', 'Goal Reached!'];
const ACHIEVEMENT = {
    forms: { text: form('Achievement', [f('text', 'What did they achieve?', 100)]) },
    draw(ctx, st) {
        if (!st.text?.trim())
            throw new UsageError('What did they achieve?');
        return { text: `### ${emoji('trophy')} ${st.header ?? HEADERS[0]}\n**${st.text.slice(0, 100)}**` };
    },
    rows: (s) => [
        stringRow(s, 'header', s.state.header ?? HEADERS[0], HEADERS.map((h) => ({ label: h, value: h }))),
        buttons(btn(s, 'ask', 'text', 'Text'), done(s)),
    ],
    select(next, field, interaction) {
        next.header = interaction.values[0];
    },
};

const QR_SIZES = [{ name: 'Small', value: '240' }, { name: 'Medium', value: '480' }, { name: 'Large', value: '720' }];
const QR_SCHEMES = {
    classic: ['Classic', '0c0d0d', 'ffffff'], inverted: ['Inverted', 'ffffff', '0c0d0d'], blurple: ['Blurple', '5865f2', 'ffffff'],
    green: ['Green', '1f8b4c', 'ffffff'], rose: ['Rose', 'be185d', 'ffffff'],
};
const QR = {
    forms: { text: form('QR code', [f('text', 'Link or text', 900, { long: true })]) },
    draw(ctx, st) {
        const text = st.text?.trim();
        if (!text)
            throw new UsageError('Give a link or some text to encode.');
        if (text.length > 900)
            throw new UsageError('Keep it under 900 characters so phones can still scan it.');
        const [, dark, light] = QR_SCHEMES[st.scheme ?? 'classic'];
        const size = st.size ?? '480';
        const image = `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=16&ecc=M&color=${dark}&bgcolor=${light}&data=${encodeURIComponent(text)}`;
        const isLink = /^https?:\/\//i.test(text);
        return { image, text: `### ${emoji('qr')} QR code\n${isLink ? `Scan to open <${text.slice(0, 200)}>` : `-# ${text.slice(0, 200)}${text.length > 200 ? '…' : ''}`}` };
    },
    rows: (s) => [
        stringRow(s, 'size', labelOf(QR_SIZES, s.state.size ?? '480', 'Medium'), QR_SIZES.map((c) => ({ label: c.name, value: c.value }))),
        stringRow(s, 'scheme', QR_SCHEMES[s.state.scheme ?? 'classic'][0], Object.entries(QR_SCHEMES).map(([value, [label]]) => ({ label, value }))),
        buttons(btn(s, 'ask', 'text', 'Text'), done(s)),
    ],
    select(next, field, interaction) {
        next[field] = interaction.values[0];
    },
};

/* ---- user-switcher: the account menu ---- */

/** A one-select row that lists the accounts, for "make active", "toggle disabled" and "remove". */
const accountRow = (s, field, placeholder) => stringRow(s, field, placeholder, s.state.accounts.map((a) => ({
    label: a.disabled ? `${a.name} (disabled)` : a.name, value: a.id,
})));

const SWITCHER = {
    forms: {
        custom: form('Custom account', [
            f('ext.cname', 'Account name', 32), f('ext.cavatar', 'Avatar link (https://…)', 1000, { type: 'file' }),
        ]),
        // "Menu + background": the user bar at the bottom of the scene. Blank means the active account's own.
        bar: form('User bar name', [
            f('bar.name', 'Display name (blank: the account\'s)', 32), f('bar.username', 'Username (blank: the account\'s)', 32),
            f('bar.avatar', 'Avatar link (https://…)', 1000, { type: 'file' }),
        ]),
        // "Menu + background": the chat behind the menu. `|` splits messages, `>` is you, `^` replies to the one before.
        chat: form('Chat', [
            f('chat.with.name', 'Who you are chatting with', 32), f('chat.with.avatar', 'Their avatar link (https://…)', 1000, { type: 'file' }),
            f('chat.time', 'Time, like 5:36 AM', 20), f('chat.lines', 'Messages: | splits, > you, ^ reply', 4000, { long: true, type: 'chat' }),
        ]),
    },
    async draw(ctx, st) {
        if (!st.accounts?.length)
            throw new UsageError('There has to be at least one account in the menu.');
        return { png: await renderPng(async () => renderFakeSwitcher(await buildSwitcher(st))), name: 'switcher.png' };
    },
    rows(s) {
        const { manage, framed, status, layout, userBar, cursor, bar, chat } = s.state;
        const addUsers = new UserSelectMenuBuilder().setCustomId(cid('sel', s.id, 'add')).setPlaceholder('Add users as accounts…')
            .setMinValues(1).setMaxValues(SWITCHER_MAX);
        const rows = [
            new ActionRowBuilder().addComponents(addUsers),
            accountRow(s, 'active', 'Make an account the active one…'),
            accountRow(s, 'disable', 'Toggle an account disabled (red warning)…'),
            accountRow(s, 'remove', 'Remove an account…'),
        ];
        // Only the full scene has a status, a background and a user bar.
        if (framed) {
            rows.push(
                stringRow(s, 'status', labelOf(SWITCHER_STATUS_CHOICES, status ?? 'dnd', 'Do Not Disturb'), SWITCHER_STATUS_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
                stringRow(s, 'layout', labelOf(SWITCHER_LAYOUTS, layout ?? 'chat', 'Chat'), SWITCHER_LAYOUTS.map((c) => ({ label: c.name, value: c.value }))),
            );
        }
        rows.push(
            buttons(btn(s, 'ask', 'custom', 'Add custom account')),
            buttons(btn(s, 'tog', 'manage', `Manage Accounts: ${onOff(manage !== false)}`, manage !== false)),
        );
        if (!framed) {
            rows.push(buttons(btn(s, 'tog', 'frame', `Menu + background: ${onOff(framed)}`, Boolean(framed)), done(s)));
            return rows;
        }
        rows.push(
            buttons(btn(s, 'tog', 'frame', `Menu + background: ${onOff(framed)}`, Boolean(framed))),
            buttons(btn(s, 'tog', 'userbar', `User bar: ${onOff(userBar !== false)}`, userBar !== false), btn(s, 'tog', 'cursor', `Cursor: ${onOff(cursor !== false)}`, cursor !== false)),
            buttons(
                btn(s, 'ask', 'bar', 'User bar name'),
                btn(s, 'ask', 'chat', 'Chat', Boolean(chat?.with?.name || chat?.with?.avatar || bar?.avatar)),
                done(s),
            ),
        );
        return rows;
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'add') {
            const ctx = { author: interaction.user, guild: interaction.guild ?? null, client: interaction.client, member: null };
            for (const user of interaction.users.values()) {
                if (next.accounts.some((a) => a.id === user.id))
                    continue;
                if (next.accounts.length >= SWITCHER_MAX)
                    throw new UsageError(`The menu holds up to ${SWITCHER_MAX} accounts.`, 'Remove one first.');
                next.accounts.push(await switcherAccount(ctx, user, interaction.members?.get(user.id) ?? null));
            }
            return;
        }
        if (field === 'status') {
            if (SWITCHER_STATUS_CHOICES.some((c) => c.value === value))
                next.status = value;
            return;
        }
        if (field === 'layout') {
            if (SWITCHER_LAYOUTS.some((c) => c.value === value))
                next.layout = value;
            return;
        }
        const account = next.accounts.find((a) => a.id === value);
        if (!account)
            throw new UsageError('That account is no longer in the menu.');
        if (field === 'active') {
            next.active = account.id;
            // The user bar follows the active account, so a name typed for the old one no longer applies.
            next.bar = {};
        }
        else if (field === 'disable') {
            account.disabled = !account.disabled;
        }
        else if (field === 'remove') {
            if (next.accounts.length <= 1)
                throw new UsageError('Keep at least one account in the menu.', 'Add another one first, then remove this one.');
            next.accounts = next.accounts.filter((a) => a.id !== account.id);
            if (next.active === account.id) {
                next.active = next.accounts[0].id;
                next.bar = {};
            }
        }
    },
    toggle(next, name) {
        if (name === 'manage')
            next.manage = next.manage === false;
        else if (name === 'frame')
            next.framed = !next.framed;
        else if (name === 'userbar')
            next.userBar = next.userBar === false;
        else if (name === 'cursor')
            next.cursor = next.cursor === false;
    },
    /** The custom-account form fills `ext.cname` and `ext.cavatar`; this turns them into an account and clears them. */
    afterForm(next, arg) {
        if (arg === 'chat') {
            // Clearing the time must not leave the clock to move on every redraw.
            next.chat.time ??= sceneClock(2);
            return;
        }
        if (arg === 'bar')
            return;
        const name = next.ext.cname?.trim();
        const avatar = next.ext.cavatar?.url;
        delete next.ext.cname;
        delete next.ext.cavatar;
        if (!name && !avatar)
            return;
        if (!name)
            throw new UsageError('Give the account a name.');
        if (next.accounts.length >= SWITCHER_MAX)
            throw new UsageError(`The menu holds up to ${SWITCHER_MAX} accounts.`, 'Remove one first.');
        next.accounts.push({ id: `c${randomBytes(3).toString('hex')}`, name, avatar: avatar ?? null, disabled: false });
    },
};

/* ---- discord-apply: the application card ---- */

const APPLY = {
    forms: {
        // Blank fields fall back to the applicant (reviewer) and to today (dates).
        details: form('Application details', [
            f('by', 'Reviewed by (blank: the applicant)', 40), f('date', 'Review date (blank: today)', 40),
            f('reason', 'Reason', 200), f('joined', 'Discord Join Date (blank: their real one)', 40),
            f('applied', 'Application Date (blank: today)', 40),
        ]),
        questions: form('Form answers', [f('questions', 'Question: answer | Question: answer', 1500, { long: true, type: 'qa' })]),
        // Overrides for the person at the top of the card. Blank means the applicant's own.
        person: form('Applicant', [
            f('ext.name', 'Display name (blank: theirs)', 32), f('ext.username', 'Username (blank: theirs)', 32),
            f('ext.avatar', 'Avatar link (https://\u2026)', 1000, { type: 'file' }),
        ]),
    },
    async draw(ctx, st) {
        if (!st.account)
            throw new UsageError('There has to be an applicant.');
        return { png: await renderPng(async () => renderFakeApply(await buildApply(st))), name: 'apply.png' };
    },
    rows(s) {
        const { status, theme, rules, by, date, reason, joined, applied, questions, ext } = s.state;
        return [
            userRow(s, 'user', 'Switch to another applicant\u2026'),
            stringRow(s, 'status', labelOf(APPLY_STATUS_CHOICES, status ?? 'approved', 'Approved'), APPLY_STATUS_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
            stringRow(s, 'theme', labelOf(THEME_CHOICES, theme ?? 'dark', 'Dark'), THEME_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
            buttons(
                btn(s, 'ask', 'questions', 'Form answers', Boolean(questions?.length && !(questions.length === 1 && questions[0].a === 'idk'))),
                btn(s, 'ask', 'details', 'Details', Boolean(by || date || reason || joined || applied)),
                btn(s, 'ask', 'person', 'Applicant', Boolean(ext?.name || ext?.username || ext?.avatar)),
            ),
            buttons(btn(s, 'tog', 'rules', `Agreed to Rules: ${onOff(rules !== false)}`, rules === false), done(s)),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user') {
            const user = interaction.users.first();
            const ctx = { author: interaction.user, guild: interaction.guild ?? null, client: interaction.client, member: null };
            next.account = await applyAccount(ctx, user, interaction.members?.get(user.id) ?? null);
            // A name or picture typed for the old applicant no longer applies.
            next.ext = {};
            return;
        }
        if (field === 'status' && APPLY_STATUS_CHOICES.some((c) => c.value === value))
            next.status = value;
        else if (field === 'theme' && THEME_CHOICES.some((c) => c.value === value))
            next.theme = value;
    },
    toggle(next, name) {
        if (name === 'rules')
            next.rules = next.rules === false;
    },
};

/* ---- imposter: the "Your role is ..." card ---- */

const IMPOSTER = {
    forms: {
        text: form('Imposter card', [f('text', 'Small line under the picture', 80), f('word', 'Big word (blank: the role)', 24), f('color', 'Colour, like #FF0000 (blank: the role colour)', 20)]),
        picture: form('Picture', [f('ext.image', 'Image link (https://\u2026), blank: the avatar', 1000, { type: 'file' })]),
    },
    async draw(ctx, st) {
        // Nobody picked: show the person who ran the command.
        if (!st.account && !st.ext?.image && st.figure !== false)
            st.account = await applyAccount(ctx, ctx.author, ctx.member ?? null);
        return { png: await renderPng(async () => renderFakeImposter(await buildImposter(st))), name: 'imposter.png' };
    },
    rows(s) {
        const { role, text, word, color, ext, pixelate, figure } = s.state;
        return [
            userRow(s, 'user', 'Show someone else\u2019s avatar\u2026'),
            stringRow(s, 'role', labelOf(IMPOSTER_ROLE_CHOICES, role ?? 'imposter', 'Imposter'), IMPOSTER_ROLE_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
            buttons(
                btn(s, 'ask', 'text', 'Text and colour', Boolean(text || word || color)),
                btn(s, 'ask', 'picture', 'Picture link', Boolean(ext?.image)),
            ),
            buttons(btn(s, 'tog', 'pixelate', `Pixels: ${onOff(pixelate !== false)}`, pixelate === false), btn(s, 'tog', 'figure', `Picture: ${onOff(figure !== false)}`, figure === false), done(s)),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user') {
            const user = interaction.users.first();
            const ctx = { author: interaction.user, guild: interaction.guild ?? null, client: interaction.client, member: null };
            next.account = await applyAccount(ctx, user, interaction.members?.get(user.id) ?? null);
            // An uploaded picture was for the old person.
            next.ext = {};
            return;
        }
        if (field === 'role' && IMPOSTER_ROLE_CHOICES.some((c) => c.value === value))
            next.role = value;
    },
    toggle(next, name) {
        if (name === 'pixelate')
            next.pixelate = next.pixelate === false;
        else if (name === 'figure')
            next.figure = next.figure === false;
    },
};

/* ---- youtube: one video card ---- */

const YOUTUBE = {
    forms: {
        details: form('Video details', [
            f('title', 'Video title', 150), f('channel', 'Channel name (blank: the picked person)', 50),
            f('views', 'Views. Example: 1.2M or 201000', 30), f('uploaded', 'Uploaded. Example: 3 days ago', 30),
            f('duration', 'Length. Example: 12:34, or none', 12),
        ]),
        pictures: form('Pictures and progress', [
            f('ext.thumbnail', 'Thumbnail link (https://\u2026)', 1000, { type: 'file' }),
            f('ext.avatar', 'Channel picture link (https://\u2026)', 1000, { type: 'file' }),
            f('progress', 'Red watched bar, 0 to 100 (blank: none)', 3, { type: 'percent' }),
        ]),
    },
    async draw(ctx, st) {
        // Nobody picked and nothing typed for the channel: it is the person who ran the command.
        if (!st.account && !st.channel && !st.ext?.avatar)
            st.account = await applyAccount(ctx, ctx.author, ctx.member ?? null);
        return { png: await renderPng(async () => renderFakeYouTube(await buildYouTube(st))), name: 'youtube.png' };
    },
    rows(s) {
        const { theme, channel, views, uploaded, duration, ext, progress, verified, rounded, menu, layout } = s.state;
        const desktop = layout === 'desktop';
        return [
            userRow(s, 'user', 'Use a Discord user as the channel\u2026'),
            stringRow(s, 'layout', `Layout: ${labelOf(YOUTUBE_LAYOUT_CHOICES, desktop ? 'desktop' : 'mobile', 'Phone')}`, YOUTUBE_LAYOUT_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
            stringRow(s, 'theme', `Theme: ${labelOf(THEME_CHOICES, theme ?? (desktop ? 'light' : 'dark'), 'Dark')}`, THEME_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
            buttons(
                btn(s, 'ask', 'details', 'Video details', Boolean(channel || views || uploaded || duration)),
                btn(s, 'ask', 'pictures', 'Pictures', Boolean(ext?.thumbnail || ext?.avatar || progress)),
            ),
            buttons(
                btn(s, 'tog', 'verified', `Verified: ${onOff(verified !== false)}`, verified === false),
                btn(s, 'tog', 'rounded', `Rounded: ${onOff(rounded === true)}`, rounded === true),
                btn(s, 'tog', 'menu', `Menu: ${onOff(menu !== false)}`, menu === false),
                done(s),
            ),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user') {
            const user = interaction.users.first();
            const ctx = { author: interaction.user, guild: interaction.guild ?? null, client: interaction.client, member: null };
            next.account = await applyAccount(ctx, user, interaction.members?.get(user.id) ?? null);
            // A name or picture typed for the old channel no longer applies.
            next.channel = undefined;
            next.ext = { ...next.ext, avatar: undefined };
            return;
        }
        if (field === 'theme' && THEME_CHOICES.some((c) => c.value === value))
            next.theme = value;
        else if (field === 'layout' && YOUTUBE_LAYOUT_CHOICES.some((c) => c.value === value))
            next.layout = value;
    },
    toggle(next, name) {
        if (name === 'verified')
            next.verified = next.verified === false;
        else if (name === 'rounded')
            next.rounded = next.rounded !== true;
        else if (name === 'menu')
            next.menu = next.menu === false;
    },
};


/* ---- youtube channel page ---- */

/** Picking a Discord user for the youtube channel / tiktok cards: their name and picture, typed overrides cleared. */
async function pickAccount(next, interaction, clear) {
    const user = interaction.users.first();
    const ctx = { author: interaction.user, guild: interaction.guild ?? null, client: interaction.client, member: null };
    next.account = await applyAccount(ctx, user, interaction.members?.get(user.id) ?? null);
    for (const key of clear)
        next[key] = undefined;
    next.ext = { ...next.ext, avatar: undefined };
}

const YTCHANNEL = {
    forms: {
        channel: form('Channel', [
            f('name', 'Channel name (blank: the picked person)', 50), f('handle', '@handle (blank: from the name)', 40),
            f('subscribers', 'Subscribers. Example: 526M', 16), f('videos', 'Videos. Example: 1K', 16),
            f('description', 'Description line', 200, { long: true }),
        ]),
        links: form('Links and pictures', [
            f('link', 'First link. Example: Instagram (blank: none)', 40), f('more_links', 'How many more links (0 to 99)', 2, { type: 'percent' }),
            f('ext.avatar', 'Channel picture link (https://…)', 1000, { type: 'file' }),
            f('ext.banner', 'Banner link (https://…)', 1000, { type: 'file' }),
        ]),
        video: form('Featured video', [
            f('video_title', 'Title (blank with no thumbnail: no video)', 150), f('ext.thumbnail', 'Thumbnail link (https://…)', 1000, { type: 'file' }),
            f('video_views', 'Views. Example: 41M', 30), f('video_uploaded', 'Uploaded. Example: 2 days ago', 30),
        ]),
    },
    async draw(ctx, st) {
        if (!st.account && !st.name && !st.ext?.avatar)
            st.account = await applyAccount(ctx, ctx.author, ctx.member ?? null);
        return { png: await renderPng(async () => renderFakeYouTubeChannel(await buildYouTubeChannel(st))), name: 'youtube-channel.png' };
    },
    rows(s) {
        const st = s.state;
        return [
            userRow(s, 'user', 'Use a Discord user as the channel…'),
            stringRow(s, 'theme', `Theme: ${labelOf(THEME_CHOICES, st.theme ?? 'dark', 'Dark')}`, THEME_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
            stringRow(s, 'tab', `Tab: ${labelOf(YT_TAB_CHOICES, st.tab ?? 'home', 'Home')}`, YT_TAB_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
            buttons(
                btn(s, 'ask', 'channel', 'Channel', Boolean(st.name || st.handle || st.subscribers || st.videos || st.description)),
                btn(s, 'ask', 'links', 'Links & pictures', Boolean(st.link || st.ext?.avatar || st.ext?.banner)),
                btn(s, 'ask', 'video', 'Featured video', Boolean(st.video_title || st.ext?.thumbnail)),
            ),
            buttons(
                btn(s, 'tog', 'subscribed', `Subscribed: ${onOff(st.subscribed !== false)}`, st.subscribed === false),
                btn(s, 'tog', 'verified', `Verified: ${onOff(st.verified !== false)}`, st.verified === false),
                done(s),
            ),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user')
            return pickAccount(next, interaction, ['name', 'handle']);
        if (field === 'theme' && THEME_CHOICES.some((c) => c.value === value))
            next.theme = value;
        else if (field === 'tab' && YT_TAB_CHOICES.some((c) => c.value === value))
            next.tab = value;
    },
    toggle(next, name) {
        if (name === 'subscribed')
            next.subscribed = next.subscribed === false;
        else if (name === 'verified')
            next.verified = next.verified === false;
    },
};

/* ---- tiktok profile ---- */

const TIKTOK = {
    forms: {
        profile: form('Profile', [
            f('username', 'Username (blank: the picked person)', 40), f('name', 'Name in the top bar', 40),
            f('category', 'Category. Example: Artist (blank: none)', 30),
            f('bio', 'Bio (new lines are kept)', 300, { long: true }), f('link', 'Bio link (blank: none)', 80),
        ]),
        stats: form('Numbers', [
            f('following', 'Following. Example: 636', 16), f('followers', 'Followers. Example: 94.2M', 16),
            f('likes', 'Likes. Example: 2.3B', 16), f('views', 'Views on the six videos, like 7M 3.7M', 120),
            f('playlist', 'Playlist bar. Example: Product Reviews', 40),
        ]),
        videos: form('Video pictures (links)', [1, 2, 3, 4, 5].map((i) => f(`ext.video${i}`, `Video ${i} picture (https://…)`, 1000, { type: 'file' }))),
        more: form('More pictures', [
            f('ext.video6', 'Video 6 picture (https://…)', 1000, { type: 'file' }),
            f('ext.avatar', 'Profile picture link (https://…)', 1000, { type: 'file' }),
            f('pinned', 'How many videos are pinned (0 to 3)', 1, { type: 'percent' }),
        ]),
    },
    async draw(ctx, st) {
        if (!st.account && !st.username && !st.ext?.avatar)
            st.account = await applyAccount(ctx, ctx.author, ctx.member ?? null);
        return { png: await renderPng(async () => renderFakeTikTok(await buildTikTok(st))), name: 'tiktok.png' };
    },
    rows(s) {
        const st = s.state;
        const pics = [1, 2, 3, 4, 5, 6].some((i) => st.ext?.[`video${i}`]);
        return [
            userRow(s, 'user', 'Use a Discord user…'),
            stringRow(s, 'follow', `Button: ${labelOf(TIKTOK_FOLLOW_CHOICES, st.follow ?? 'follow', 'Follow')}`, TIKTOK_FOLLOW_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
            stringRow(s, 'links', 'Links shown under the bio', [
                { label: 'Instagram', value: 'instagram', default: st.instagram !== false },
                { label: 'Subscription', value: 'subscription', default: Boolean(st.subscription) },
                { label: 'YouTube', value: 'youtube', default: Boolean(st.youtube) },
                { label: 'Email (next to the link)', value: 'email', default: Boolean(st.email) },
                { label: 'Sounds tab', value: 'music', default: Boolean(st.music) },
            ], { multi: true }),
            buttons(
                btn(s, 'ask', 'profile', 'Profile', Boolean(st.username || st.name || st.bio || st.link || st.category)),
                btn(s, 'ask', 'stats', 'Numbers', Boolean(st.following || st.followers || st.likes || st.views || st.playlist)),
                btn(s, 'ask', 'videos', 'Video pictures', pics),
                btn(s, 'ask', 'more', 'More', Boolean(st.ext?.video6 || st.ext?.avatar || st.pinned)),
            ),
            buttons(
                btn(s, 'tog', 'verified', `Verified: ${onOff(st.verified !== false)}`, st.verified === false),
                btn(s, 'tog', 'theme', `Theme: ${st.theme === 'dark' ? 'Dark' : 'Light'}`, st.theme === 'dark'),
                done(s),
            ),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user')
            return pickAccount(next, interaction, ['username', 'name']);
        if (field === 'follow' && TIKTOK_FOLLOW_CHOICES.some((c) => c.value === value))
            next.follow = value;
        else if (field === 'links') {
            const on = new Set(interaction.values ?? []);
            next.instagram = on.has('instagram');
            next.subscription = on.has('subscription');
            next.youtube = on.has('youtube');
            next.email = on.has('email');
            next.music = on.has('music');
        }
    },
    toggle(next, name) {
        if (name === 'verified')
            next.verified = next.verified === false;
        else if (name === 'theme')
            next.theme = next.theme === 'dark' ? 'light' : 'dark';
    },
    afterForm(next, name) {
        if (name === 'more' && next.pinned > 3)
            throw new UsageError('Up to 3 videos can be pinned.');
    },
};

/* ---- roblox account switcher ---- */

const ROBLOX = {
    forms: {
        accounts: form('Roblox accounts', [f('names', 'Usernames, separated by spaces. First is signed in', 200, { long: true })]),
    },
    async draw(ctx, st) {
        if (!st.accounts?.length)
            throw new UsageError('There has to be at least one account.');
        return { png: await renderPng(async () => renderFakeRobloxSwitcher(await buildRoblox(st))), name: 'roblox-switcher.png' };
    },
    rows(s) {
        const st = s.state;
        return [
            stringRow(s, 'style', `Look: ${labelOf(ROBLOX_STYLE_CHOICES, st.style ?? 'app', 'App sheet')}`, ROBLOX_STYLE_CHOICES.map((c) => ({ label: c.name, value: c.value }))),
            stringRow(s, 'active', 'Signed-in account (app sheet tick)…', st.accounts.map((a, i) => ({ label: `${a.displayName} (@${a.username})`, value: String(i), default: i === (st.active ?? 0) }))),
            buttons(
                btn(s, 'ask', 'accounts', 'Accounts', true),
                btn(s, 'tog', 'add', `Add Account: ${onOff(st.add !== false)}`, st.add === false),
                btn(s, 'tog', 'theme', `Theme: ${st.theme === 'light' ? 'Light' : 'Dark'}`, st.theme === 'light'),
                done(s),
            ),
        ];
    },
    select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'style' && ROBLOX_STYLE_CHOICES.some((c) => c.value === value))
            next.style = value;
        else if (field === 'active' && next.accounts[Number(value)])
            next.active = Number(value);
    },
    toggle(next, name) {
        if (name === 'add')
            next.add = next.add === false;
        else if (name === 'theme')
            next.theme = next.theme === 'light' ? 'dark' : 'light';
    },
    async afterForm(next, name) {
        if (name !== 'accounts')
            return;
        const names = parseRobloxNames(next.names);
        if (!names.length)
            throw new UsageError('Give at least one Roblox username.');
        next.accounts = await robloxAccounts(names);
        next.active = 0;
    },
};

/* ---- report: Discord's "You broke Discord's rules" notice ---- */

const REPORT = {
    forms: {
        text: form('Notice text', [
            f('reason', 'Reason (bold end of the title)', 60), f('message', 'Their message', 300, { long: true }),
            f('time', 'Message time, like 1:33 PM (blank: now)', 20),
        ]),
        dates: form('Dates', [
            f('until', 'Limited access until (blank: today)', 30), f('status_until', 'Account status until (blank: 2 years)', 30),
        ]),
        person: form('Person', [
            f('ext.name', 'Name (blank: theirs)', 32), f('ext.tag', 'Server tag, up to 4 letters (- for none)', 4),
            f('ext.avatar', 'Avatar link (https://…)', 1000, { type: 'file' }),
        ]),
    },
    async draw(ctx, st) {
        if (!st.account)
            throw new UsageError('There has to be someone in the notice.');
        return { png: await renderPng(async () => renderFakeReport(await buildReport(st))), name: 'report.png' };
    },
    rows(s) {
        const st = s.state;
        const on = st.restrictions ?? REPORT_RESTRICTIONS.map((r) => r.value);
        const reason = st.reason || 'Spam';
        return [
            userRow(s, 'user', 'Show someone else’s message…'),
            stringRow(s, 'reason', `Reason: ${reason}`, REPORT_REASONS.map((r) => ({ label: r, value: r, default: r === reason }))),
            stringRow(s, 'limits', 'Limited access to…', REPORT_RESTRICTIONS.map((r) => ({ label: r.label, value: r.value, default: on.includes(r.value) })), { multi: true }),
            buttons(
                btn(s, 'ask', 'text', 'Text', Boolean(st.time || (st.message && st.message !== 'test'))),
                btn(s, 'ask', 'dates', 'Dates', Boolean(st.until || st.status_until)),
                btn(s, 'ask', 'person', 'Person', Boolean(st.ext?.name || st.ext?.tag || st.ext?.avatar)),
            ),
            buttons(
                btn(s, 'tog', 'removed', `Content removed: ${onOff(st.removed !== false)}`, st.removed === false),
                btn(s, 'tog', 'status', `Account status: ${onOff(st.status !== false)}`, st.status === false),
                btn(s, 'tog', 'theme', `Theme: ${st.theme === 'light' ? 'Light' : 'Dark'}`, st.theme === 'light'),
                done(s),
            ),
        ];
    },
    async select(next, field, interaction) {
        if (field === 'user') {
            const user = interaction.users.first();
            const ctx = { author: interaction.user, guild: interaction.guild ?? null, client: interaction.client, member: null };
            next.account = await reportAccount(ctx, user, interaction.members?.get(user.id) ?? null);
            next.ext = {};
            return;
        }
        if (field === 'reason' && REPORT_REASONS.includes(interaction.values?.[0]))
            next.reason = interaction.values[0];
        else if (field === 'limits')
            next.restrictions = REPORT_RESTRICTIONS.map((r) => r.value).filter((v) => interaction.values.includes(v));
    },
    toggle(next, name) {
        if (name === 'removed')
            next.removed = next.removed === false;
        else if (name === 'status')
            next.status = next.status === false;
        else if (name === 'theme')
            next.theme = next.theme === 'light' ? 'dark' : 'light';
    },
};

/* ---- member list ---- */

const LIST_THEMES = ['dark', 'light', 'amoled'];
const LIST_THEME_LABEL = { dark: 'Dark', light: 'Light', amoled: 'AMOLED' };
const MEMBER_LIST = {
    forms: {
        statuses: form('Statuses', [f('statusText', 'One per person, in order: online idle dnd', 200)]),
        activity: form('Activity lines', [f('activityText', 'One per person, | between (blank: none)', 1000, { long: true })]),
        header: form('Heading', [f('headerText', 'Heading text (blank: ONLINE — count)', 40)]),
    },
    async draw(ctx, st) {
        if (!st.people?.length)
            throw new UsageError('There has to be at least one person in the list.');
        return { png: await renderPng(async () => renderFakeMemberList(await buildMemberList(st))), name: 'member-list.png' };
    },
    rows(s) {
        const st = s.state;
        const pick = new UserSelectMenuBuilder().setCustomId(cid('sel', s.id, 'people')).setPlaceholder('Choose who is in the list…')
            .setMinValues(1).setMaxValues(MEMBER_LIST_MAX);
        const ids = st.people.map((p) => p.id).filter((id) => /^\d{17,20}$/.test(id)).slice(0, MEMBER_LIST_MAX);
        if (ids.length)
            pick.setDefaultUsers?.(ids);
        const all = st.status ?? 'real';
        const theme = st.theme ?? 'dark';
        return [
            new ActionRowBuilder().addComponents(pick),
            stringRow(s, 'status', `Everyone: ${labelOf(MEMBER_STATUS_CHOICES, all, 'Real')}`, MEMBER_STATUS_CHOICES.map((c) => ({ label: c.name, value: c.value, default: c.value === all }))),
            buttons(
                btn(s, 'ask', 'statuses', 'One by one', st.people.some((p) => p.status)),
                btn(s, 'ask', 'activity', 'Activity lines', st.people.some((p) => p.activity)),
                btn(s, 'ask', 'header', 'Heading text', Boolean(st.headerText)),
            ),
            buttons(
                btn(s, 'tog', 'header', `Heading: ${onOff(Boolean(st.header))}`, Boolean(st.header)),
                btn(s, 'tog', 'colours', `Role colours: ${onOff(st.roleColours !== false)}`, st.roleColours === false),
                btn(s, 'tog', 'theme', `Theme: ${LIST_THEME_LABEL[theme]}`, theme !== 'dark'),
                done(s),
            ),
        ];
    },
    async select(next, field, interaction) {
        if (field === 'status') {
            const v = interaction.values?.[0];
            if (MEMBER_STATUS_CHOICES.some((c) => c.value === v)) {
                next.status = v;
                // "Everyone" wins over statuses set one by one.
                next.people = next.people.map((p) => ({ ...p, status: null }));
                next.statusText = undefined;
            }
            return;
        }
        if (field !== 'people')
            return;
        const ctx = { author: interaction.user, guild: interaction.guild ?? null, client: interaction.client, member: null };
        const old = new Map(next.people.map((p) => [p.id, p]));
        const people = [];
        for (const user of interaction.users.values()) {
            const fresh = await memberListPerson(ctx, user, interaction.members?.get(user.id) ?? null);
            const kept = old.get(user.id);
            people.push(kept ? { ...fresh, status: kept.status, activity: kept.activity } : fresh);
        }
        next.people = people;
    },
    toggle(next, name) {
        if (name === 'header')
            next.header = !next.header;
        else if (name === 'colours')
            next.roleColours = next.roleColours === false;
        else if (name === 'theme')
            next.theme = LIST_THEMES[(LIST_THEMES.indexOf(next.theme ?? 'dark') + 1) % LIST_THEMES.length];
    },
    afterForm(next, name) {
        next.people = next.people.map((p) => ({ ...p }));
        if (name === 'statuses') {
            const list = parseStatuses(next.statusText);
            next.people.forEach((p, i) => { p.status = list[i] ?? null; });
            if (list.length)
                next.status = 'real';
        }
        else if (name === 'activity') {
            const lines = String(next.activityText ?? '').split('|').map((x) => x.trim().slice(0, 60));
            next.people.forEach((p, i) => { p.activity = lines[i] ?? ''; });
        }
    },
};

/* ---- fake discord server: mobile/desktop profile and invite ---- */

const SERVER = {
    forms: {
        server: form('Server', [
            f('name', 'Name (blank: the real one)', 100), f('description', 'Description (blank: the real one)', 300, { long: true }),
            f('membersText', 'Members, like 60999 or 61k', 12), f('onlineText', 'Online, like 15872 or 15.8k', 12), f('boostsText', 'Boosts', 6),
        ]),
        pictures: form('Pictures (- removes one)', [
            f('ext.icon', 'Icon link (https://…)', 1000, { type: 'file' }), f('ext.banner', 'Banner link (profile)', 1000, { type: 'file' }),
            f('ext.splash', 'Invite background link', 1000, { type: 'file' }),
        ]),
        invite: form('Invite & clock', [
            f('reload', 'Load another server from an invite', 100), f('code', 'Invite code shown (desktop)', 32), f('time', 'Clock, like 13:41', 8),
        ]),
    },
    async draw(ctx, st) {
        return { png: await renderPng(async () => renderFakeServer(await buildServer(st))), name: 'server.png' };
    },
    rows(s) {
        const st = s.state;
        const view = st.view ?? 'mobile-profile';
        const badge = st.badge ?? st.server.badge ?? 'none';
        const member = st.member ?? st.server.member;
        const settings = st.settings ?? st.server.settings;
        return [
            stringRow(s, 'view', labelOf(SERVER_VIEW_CHOICES, view, 'Mobile profile'), SERVER_VIEW_CHOICES.map((c) => ({ label: c.name, value: c.value, default: c.value === view }))),
            stringRow(s, 'badge', `Badge: ${labelOf(SERVER_BADGE_CHOICES, badge, 'No badge')}`, SERVER_BADGE_CHOICES.map((c) => ({ label: c.name, value: c.value, default: c.value === badge }))),
            userRow(s, 'inviter', 'Who sent the invite…'),
            buttons(
                btn(s, 'ask', 'server', 'Name & numbers', Boolean(st.name || st.description != null || st.members != null || st.online != null || st.boosts != null)),
                btn(s, 'ask', 'pictures', 'Pictures', Boolean(st.ext?.icon || st.ext?.banner || st.ext?.splash)),
                btn(s, 'ask', 'invite', 'Invite & clock', Boolean(st.code || st.time)),
            ),
            buttons(
                btn(s, 'tog', 'member', `Already a member: ${onOff(member)}`, member !== st.server.member),
                btn(s, 'tog', 'settings', `Settings button: ${onOff(settings)}`, settings !== st.server.settings),
                btn(s, 'tog', 'unread', `Unread: ${onOff(Boolean(st.unread))}`, Boolean(st.unread)),
                done(s),
            ),
        ];
    },
    async select(next, field, interaction) {
        const v = interaction.values?.[0];
        if (field === 'view' && SERVER_VIEW_CHOICES.some((c) => c.value === v))
            next.view = v;
        else if (field === 'badge' && SERVER_BADGE_CHOICES.some((c) => c.value === v))
            next.badge = v;
        else if (field === 'inviter') {
            const user = interaction.users.first();
            next.inviter = inviterOf(user, interaction.members?.get(user.id) && typeof interaction.members.get(user.id).displayAvatarURL === 'function' ? interaction.members.get(user.id) : null);
        }
    },
    toggle(next, name) {
        if (name === 'member')
            next.member = !(next.member ?? next.server.member);
        else if (name === 'settings')
            next.settings = !(next.settings ?? next.server.settings);
        else if (name === 'unread')
            next.unread = !next.unread;
    },
    async afterForm(next, name, interaction) {
        if (name === 'server') {
            for (const [text, key] of [['membersText', 'members'], ['onlineText', 'online'], ['boostsText', 'boosts']]) {
                if (!next[text]) {
                    next[key] = undefined;
                    continue;
                }
                const n = parseCount(next[text]);
                if (n === null)
                    throw new UsageError(`"${next[text]}" is not a number.`, 'Use something like 60999 or 61k.');
                next[key] = n;
            }
            if (next.description === undefined)
                next.description = undefined;
        }
        else if (name === 'invite' && next.reload) {
            const ctx = { client: interaction.client, author: interaction.user, guild: interaction.guild ?? null, member: interaction.member ?? null };
            next.server = await loadServer(ctx, next.reload);
            next.reload = undefined;
            next.ext = {};
            next.name = undefined;
            next.description = undefined;
        }
    },
};


/* =====================================================================================================
 * Social kinds: X posts and profiles, TikTok messages and videos, Roblox profile, player list and chat.
 * ===================================================================================================== */

const pick = (s, field, label, choices, current, fallback) => stringRow(s, field, `${label}: ${labelOf(choices, current, fallback)}`, choices.map((c) => ({ label: c.name, value: c.value })));
const oneOf = (choices, value) => choices.some((c) => c.value === value);
const PICTURE_FORM = form('Backdrop picture', [f('ext.image', 'Screenshot link (https://…). Blank: the built-in backdrop', 1000, { type: 'file' })]);

/* ---- X post ---- */

const TWEET = {
    forms: {
        post: form('Post', [
            f('text', 'What the post says', 560, { long: true }), f('time', 'Time, like 6:00 PM (blank: when it was made)', 12),
            f('date', 'Date, like Apr 26, 2023 (blank: today)', 20), f('source', 'Source, like Twitter for iPhone (blank: views)', 40),
            f('ext.image', 'Picture link (https://…)', 1000, { type: 'file' }),
        ]),
        account: form('Account', [
            f('name', 'Display name (blank: the picked person)', 50), f('handle', '@handle (blank: the picked person)', 30),
            f('ext.avatar', 'Profile picture link (https://…)', 1000, { type: 'file' }),
        ]),
        stats: form('Numbers', [
            f('likes', 'Likes. Example: 161K', 16), f('retweets', 'Reposts. Example: 22K', 16), f('quotes', 'Quotes. Example: 40', 16),
            f('bookmarks', 'Bookmarks. Example: 512', 16), f('views', 'Views. Example: 7.6M', 16),
        ]),
        replies: form('Replies (full page)', [f('replies', 'Name: text | Name: text   (> = the poster answers)', 900, { long: true })]),
    },
    async draw(ctx, st) {
        if (!st.account && !st.name && !st.handle)
            st.account = await applyAccount(ctx, ctx.author, ctx.member ?? null);
        if (!String(st.text ?? '').trim() && !st.ext?.image)
            throw new UsageError('The post needs some text or a picture.');
        return { png: await renderPng(async () => renderFakeTweet(await buildTweet(st))), name: 'tweet.png' };
    },
    rows(s) {
        const st = s.state;
        return [
            userRow(s, 'user', 'Post as a Discord user…'),
            pick(s, 'view', 'Shows', TWEET_VIEW_CHOICES, st.view ?? 'card', 'Just the post'),
            pick(s, 'verified', 'Tick', X_BADGE_CHOICES, st.verified ?? 'blue', 'Blue tick'),
            pick(s, 'theme', 'Theme', X_THEME_CHOICES, st.theme ?? 'light', 'Light'),
            buttons(btn(s, 'ask', 'post', 'Post'), btn(s, 'ask', 'account', 'Account'), btn(s, 'ask', 'stats', 'Numbers'), btn(s, 'ask', 'replies', 'Replies')),
            buttons(btn(s, 'tog', 'liked', `Liked: ${onOff(st.liked)}`), done(s)),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user')
            return pickAccount(next, interaction, ['name', 'handle']);
        if (field === 'view' && oneOf(TWEET_VIEW_CHOICES, value))
            next.view = value;
        else if (field === 'verified' && oneOf(X_BADGE_CHOICES, value))
            next.verified = value;
        else if (field === 'theme' && oneOf(X_THEME_CHOICES, value))
            next.theme = value;
        return undefined;
    },
    toggle(next, name) {
        if (name === 'liked')
            next.liked = !next.liked;
    },
    afterForm(next, name) {
        if (name !== 'replies')
            return;
        parseTweetReplies(next.replies, {});
        // Replies only show on the full page, so adding some switches to it.
        if (String(next.replies ?? '').trim())
            next.view = 'page';
    },
};

/* ---- X profile ---- */

const XPROFILE = {
    forms: {
        profile: form('Profile', [
            f('name', 'Display name (blank: the picked person)', 50), f('handle', '@handle (blank: the picked person)', 30),
            f('bio', 'Bio (new lines are kept)', 320, { long: true }), f('location', 'Location (blank: none)', 30), f('link', 'Link (blank: none)', 60),
        ]),
        stats: form('Numbers', [
            f('followers', 'Followers. Example: 12.4K', 16), f('following', 'Following. Example: 128', 16),
            f('posts', 'Posts (top bar). Example: 1,204', 16), f('joined', 'Joined. Example: March 2020', 20),
        ]),
        pictures: form('Pictures (links)', [
            f('ext.avatar', 'Profile picture link (https://…)', 1000, { type: 'file' }), f('ext.banner', 'Banner link (https://…)', 1000, { type: 'file' }),
        ]),
        pinned: form('Pinned post', [f('pinned', 'Pinned post under the tabs (blank: none)', 400, { long: true })]),
    },
    async draw(ctx, st) {
        if (!st.account && !st.name && !st.handle)
            st.account = await applyAccount(ctx, ctx.author, ctx.member ?? null);
        return { png: await renderPng(async () => renderFakeTwitterProfile(await buildTwitterProfile(st))), name: 'x-profile.png' };
    },
    rows(s) {
        const st = s.state;
        return [
            userRow(s, 'user', 'Use a Discord user…'),
            pick(s, 'follow', 'Button', X_FOLLOW_CHOICES, st.follow ?? 'follow', 'Follow'),
            pick(s, 'verified', 'Tick', X_BADGE_CHOICES, st.verified ?? 'blue', 'Blue tick'),
            pick(s, 'theme', 'Theme', X_THEME_CHOICES, st.theme ?? 'light', 'Light'),
            buttons(btn(s, 'ask', 'profile', 'Profile'), btn(s, 'ask', 'stats', 'Numbers'), btn(s, 'ask', 'pictures', 'Pictures'), btn(s, 'ask', 'pinned', 'Pinned post')),
            buttons(btn(s, 'tog', 'followsyou', `Follows you: ${onOff(st.follows_you)}`), done(s)),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user')
            return pickAccount(next, interaction, ['name', 'handle']);
        if (field === 'follow' && oneOf(X_FOLLOW_CHOICES, value))
            next.follow = value;
        else if (field === 'verified' && oneOf(X_BADGE_CHOICES, value))
            next.verified = value;
        else if (field === 'theme' && oneOf(X_THEME_CHOICES, value))
            next.theme = value;
        return undefined;
    },
    toggle(next, name) {
        if (name === 'followsyou')
            next.follows_you = !next.follows_you;
    },
};

/* ---- TikTok inbox / chat ---- */

const TTDM = {
    forms: {
        messages: form('Messages', [f('messages', 'Chat: hey | >hi    Inbox: Name: preview (2) | Name: … (wave)', 1200, { long: true })]),
        person: form('The other person', [
            f('name', 'Name (blank: the picked person)', 40), f('username', '@username (chat)', 30),
            f('ext.avatar', 'Picture link (https://…)', 1000, { type: 'file' }),
        ]),
        extras: form('More', [
            f('status', 'Under your last message, like Seen (chat)', 30), f('stamp', 'Time above the chat, like Today 1:01 PM', 30),
            f('badge', 'Red number on the Inbox tab (inbox)', 3),
        ]),
    },
    async draw(_ctx, st) {
        const data = await buildTikTokMessages(st);
        return { png: await renderPng(async () => (data.view === 'chat' ? renderFakeTikTokChat(data) : renderFakeTikTokInbox(data))), name: `tiktok-${data.view}.png` };
    },
    rows(s) {
        const st = s.state;
        const chat = st.view === 'chat';
        return [
            pick(s, 'view', 'Shows', TIKTOK_DM_VIEW_CHOICES, st.view ?? 'inbox', 'Inbox'),
            userRow(s, 'user', 'The other person: a Discord user…'),
            buttons(btn(s, 'ask', 'messages', chat ? 'Messages' : 'Chats'), btn(s, 'ask', 'person', 'Person'), btn(s, 'ask', 'extras', 'More')),
            buttons(
                btn(s, 'tog', 'theme', `Theme: ${st.theme === 'dark' ? 'Dark' : 'Light'}`),
                chat ? btn(s, 'tog', 'typing', `Typing: ${onOff(st.typing)}`) : btn(s, 'tog', 'system', `Activity rows: ${onOff(st.system)}`),
                done(s),
            ),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user')
            return pickAccount(next, interaction, ['name', 'username']);
        if (field === 'view' && oneOf(TIKTOK_DM_VIEW_CHOICES, value))
            next.view = value;
        return undefined;
    },
    toggle(next, name) {
        if (name === 'theme')
            next.theme = next.theme === 'dark' ? 'light' : 'dark';
        else if (name === 'typing')
            next.typing = !next.typing;
        else if (name === 'system')
            next.system = !next.system;
    },
    afterForm(next, name) {
        if (name !== 'messages')
            return;
        if (next.view === 'chat')
            parseTikTokChat(next.messages);
        else
            parseInboxRows(next.messages);
    },
};

/* ---- TikTok video ---- */

const TTVIDEO = {
    forms: {
        video: form('Video', [
            f('caption', 'Caption. #tags and @mentions go bold', 220, { long: true }), f('sound', 'Sound line (blank: original sound)', 60),
            f('ext.image', 'Video picture link (https://…)', 1000, { type: 'file' }),
        ]),
        account: form('Account', [f('username', 'Username (blank: the picked person)', 30), f('ext.avatar', 'Profile picture link (https://…)', 1000, { type: 'file' })]),
        stats: form('Numbers', [
            f('likes', 'Likes. Example: 1.2M', 16), f('comments', 'Comments. Example: 8412', 16),
            f('saves', 'Saves. Example: 94.1K', 16), f('shares', 'Shares. Example: 21.3K', 16),
        ]),
    },
    async draw(ctx, st) {
        if (!st.account && !st.username)
            st.account = await applyAccount(ctx, ctx.author, ctx.member ?? null);
        return { png: await renderPng(async () => renderFakeTikTokVideo(await buildTikTokVideo(st))), name: 'tiktok-video.png' };
    },
    rows(s) {
        const st = s.state;
        return [
            userRow(s, 'user', 'Posted by a Discord user…'),
            pick(s, 'tab', 'Tab', TIKTOK_TAB_CHOICES, st.tab ?? 'foryou', 'For You'),
            buttons(btn(s, 'ask', 'video', 'Video'), btn(s, 'ask', 'account', 'Account'), btn(s, 'ask', 'stats', 'Numbers')),
            buttons(
                btn(s, 'tog', 'verified', `Verified: ${onOff(st.verified)}`), btn(s, 'tog', 'liked', `Liked: ${onOff(st.liked)}`),
                btn(s, 'tog', 'saved', `Saved: ${onOff(st.saved)}`), btn(s, 'tog', 'following', `Following: ${onOff(st.following)}`), done(s),
            ),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user')
            return pickAccount(next, interaction, ['username']);
        if (field === 'tab' && oneOf(TIKTOK_TAB_CHOICES, value))
            next.tab = value;
        return undefined;
    },
    toggle(next, name) {
        if (['verified', 'liked', 'saved', 'following'].includes(name))
            next[name] = !next[name];
    },
};

/* ---- Roblox profile ---- */

const RBXPROFILE = {
    forms: {
        account: form('Roblox account', [f('name', 'Roblox username (their avatar and numbers are fetched)', 20)]),
        profile: form('Profile', [f('displayName', 'Display name (blank: theirs)', 30), f('bio', 'About text (blank: theirs)', 300, { long: true })]),
        stats: form('Numbers', [f('connections', 'Connections (blank: theirs)', 12), f('followers', 'Followers (blank: theirs)', 12), f('following', 'Following (blank: theirs)', 12)]),
    },
    async draw(_ctx, st) {
        if (!st.account?.username)
            throw new UsageError('Give a Roblox username.');
        return { png: await renderPng(async () => renderFakeRobloxProfile(await buildRobloxProfile(st))), name: 'roblox-profile.png' };
    },
    rows(s) {
        const st = s.state;
        const verified = st.verified ?? Boolean(st.account?.verified);
        return [
            pick(s, 'relation', 'Buttons', ROBLOX_RELATION_CHOICES, st.relation ?? 'own', 'Your own profile'),
            buttons(btn(s, 'ask', 'account', 'Account'), btn(s, 'ask', 'profile', 'Profile'), btn(s, 'ask', 'stats', 'Numbers')),
            buttons(
                btn(s, 'tog', 'verified', `Verified: ${onOff(verified)}`), btn(s, 'tog', 'online', `Online: ${onOff(st.online !== false)}`),
                btn(s, 'tog', 'theme', `Theme: ${st.theme === 'light' ? 'Light' : 'Dark'}`), done(s),
            ),
        ];
    },
    select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'relation' && oneOf(ROBLOX_RELATION_CHOICES, value))
            next.relation = value;
    },
    toggle(next, name) {
        if (name === 'verified')
            next.verified = !(next.verified ?? Boolean(next.account?.verified));
        else if (name === 'online')
            next.online = next.online === false;
        else if (name === 'theme')
            next.theme = next.theme === 'light' ? 'dark' : 'light';
    },
    async afterForm(next, name) {
        if (name !== 'account')
            return;
        const [username] = parseRobloxNames(next.name, 1, 'profile');
        if (!username)
            throw new UsageError('Give a Roblox username.');
        next.account = await robloxProfile(username);
        // A new account starts from its own name, text and numbers.
        for (const key of ['displayName', 'bio', 'connections', 'followers', 'following', 'verified'])
            next[key] = undefined;
    },
};

/* ---- Roblox player list / card / Esc menu ---- */

const RBXPLAYERS = {
    forms: {
        players: form('Players', [f('names', `Roblox usernames, separated by spaces (up to ${ROBLOX_PLAYERS_MAX})`, 300, { long: true })]),
        board: form('Leaderboard', [
            f('stat', 'Column name, like Money (blank: no column)', 14), f('values', 'Values in player order, like 520874 65174 0', 200),
            f('team', 'Team row, like Criminal (blank: none)', 24), f('teamColour', 'Team colour: red, blue, green… or a hex', 10),
            f('teamTotal', 'Team total in the column', 14),
        ]),
        friends: form('Friends', [f('friends', 'Which players are friends, like 2 4 (blank: none)', 40)]),
        scene: PICTURE_FORM,
    },
    async draw(_ctx, st) {
        if (!st.accounts?.length)
            throw new UsageError('There has to be at least one player.');
        return { png: await renderPng(async () => renderFakeRobloxPlayers(await buildRobloxPlayers(st))), name: 'roblox-players.png' };
    },
    rows(s) {
        const st = s.state;
        const view = st.view ?? 'list';
        const rows = [pick(s, 'view', 'Shows', ROBLOX_VIEW_CHOICES, view, 'Player list')];
        if (view === 'card') {
            rows.push(
                stringRow(s, 'selected', `Card for: ${st.accounts[st.selected ?? 0]?.displayName ?? 'the first player'}`, st.accounts.map((a, i) => ({ label: `${a.displayName} (@${a.username})`, value: String(i) }))),
                pick(s, 'relation', 'First button', ROBLOX_CARD_CHOICES, st.relation ?? 'request', 'Friend Request'),
            );
        }
        rows.push(
            pick(s, 'backdrop', 'Backdrop', ROBLOX_BACKDROP_CHOICES, st.backdrop ?? 'baseplate', 'Baseplate'),
        );
        if (view !== 'menu')
            rows.push(pick(s, 'topbar', 'Top bar', ROBLOX_TOPBAR_CHOICES, st.topbar ?? 'normal', 'Normal'));
        rows.push(
            buttons(btn(s, 'ask', 'players', 'Players'), btn(s, 'ask', 'board', 'Leaderboard'), btn(s, 'ask', 'friends', 'Friends'), btn(s, 'ask', 'scene', 'Backdrop picture'), done(s)),
        );
        if (view !== 'menu')
            rows.push(buttons(btn(s, 'tog', 'voice', `Voice chat: ${onOff(Boolean(st.voice))}`)));
        return rows;
    },
    select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'view' && oneOf(ROBLOX_VIEW_CHOICES, value))
            next.view = value;
        else if (field === 'selected' && next.accounts[Number(value)])
            next.selected = Number(value);
        else if (field === 'relation' && oneOf(ROBLOX_CARD_CHOICES, value))
            next.relation = value;
        else if (field === 'backdrop' && oneOf(ROBLOX_BACKDROP_CHOICES, value))
            next.backdrop = value;
        else if (field === 'topbar' && oneOf(ROBLOX_TOPBAR_CHOICES, value))
            next.topbar = value;
    },
    toggle(next, name) {
        if (name === 'voice')
            next.voice = !next.voice;
    },
    async afterForm(next, name) {
        if (name !== 'players')
            return;
        const names = parseRobloxNames(next.names, ROBLOX_PLAYERS_MAX, 'player list');
        if (!names.length)
            throw new UsageError('Give at least one Roblox username.');
        next.accounts = await robloxAccounts(names);
        next.selected = Math.min(next.selected ?? 0, next.accounts.length - 1);
    },
};

/* ---- Roblox chat ---- */

const RBXCHAT = {
    forms: {
        messages: form('Chat messages', [f('messages', 'Name: text | Name: text   (no name = grey system line)', 1200, { long: true })]),
        chatbar: form('Chat bar', [f('typing', 'Text in the chat bar (blank: the usual hint)', 60)]),
        scene: PICTURE_FORM,
    },
    async draw(_ctx, st) {
        const data = await buildRobloxChat(st);
        if (!data.lines.length)
            throw new UsageError('The chat needs at least one message.', 'Format: Name: text | Name: text');
        return { png: await renderPng(async () => renderFakeRobloxChat(data)), name: 'roblox-chat.png' };
    },
    rows(s) {
        const st = s.state;
        const backdrops = ROBLOX_BACKDROP_CHOICES.filter((c) => c.value !== 'transparent');
        return [
            pick(s, 'backdrop', 'Backdrop', backdrops, st.backdrop ?? 'baseplate', 'Baseplate'),
            pick(s, 'topbar', 'Top bar', ROBLOX_TOPBAR_CHOICES, st.topbar ?? 'normal', 'Normal'),
            buttons(btn(s, 'ask', 'messages', 'Messages'), btn(s, 'ask', 'chatbar', 'Chat bar'), btn(s, 'ask', 'scene', 'Backdrop picture')),
            buttons(btn(s, 'tog', 'list', `Player list: ${onOff(st.list !== false)}`), btn(s, 'tog', 'voice', `Voice chat: ${onOff(Boolean(st.voice))}`), done(s)),
        ];
    },
    select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'backdrop' && oneOf(ROBLOX_BACKDROP_CHOICES, value))
            next.backdrop = value;
        else if (field === 'topbar' && oneOf(ROBLOX_TOPBAR_CHOICES, value))
            next.topbar = value;
    },
    toggle(next, name) {
        if (name === 'list')
            next.list = next.list === false;
        else if (name === 'voice')
            next.voice = !next.voice;
    },
    afterForm(next, name) {
        if (name === 'messages')
            parseRobloxChat(next.messages);
    },
};

/* ---- Telegram ---- */

const TG_CLOCK = f('time', 'Clock on the status bar, like 19:26 (blank: now)', 5);
/** Bubble colours, the keyboard and a typed draft are the Telegram chat's Premium extras. */
async function tgExtra(interaction) {
    if (!(await interactionHasExtra(interaction, 'telegram.extras')))
        throw new UsageError(`⭐ ${EXTRAS['telegram.extras'].label} are a rival Premium extra: ${EXTRAS['telegram.extras'].what}.`, 'Get Premium with `/premium buy`. The chat itself stays free.');
}
const tgToggle = (next, name, more = []) => {
    if (['pill', ...more].includes(name))
        next[name] = !next[name];
};
const tgSelect = (clear) => async (next, field, interaction) => (field === 'user' ? pickAccount(next, interaction, clear) : undefined);

const TGCHAT = {
    forms: {
        messages: form('Messages', [f('messages', 'hey | >hi   (> you, ^ reply to the one before, # pill)', 1500, { long: true })]),
        person: form('The other person', [
            f('name', 'Name (blank: the picked person)', 40), f('status', 'Under the name, like online or last seen recently', 40),
            f('ext.avatar', 'Picture link (https://…)', 1000, { type: 'file' }),
        ]),
        extras: form('Text bar and clock', [f('draft', starText('⭐ Typed in the bar (Premium; blank: none)'), 120), TG_CLOCK]),
    },
    async draw(_ctx, st) {
        const data = await buildTelegramChat(st);
        return { png: await renderPng(() => renderFakeTelegramChat(data)), name: 'telegram-chat.png' };
    },
    rows(s) {
        const st = s.state;
        return [
            userRow(s, 'user', 'The other person: a Discord user…'),
            pick(s, 'accent', starText('⭐ Your bubbles'), TG_ACCENT_CHOICES, st.accent ?? 'purple', 'Purple to blue'),
            buttons(btn(s, 'ask', 'messages', 'Messages'), btn(s, 'ask', 'person', 'Person'), btn(s, 'ask', 'extras', 'Text bar')),
            buttons(
                btn(s, 'tog', 'keyboard', starText(`⭐ Keyboard: ${onOff(st.keyboard)}`)), btn(s, 'tog', 'read', `Read: ${onOff(!st.unread)}`),
                btn(s, 'tog', 'frame', st.frame === 'bubbles' ? 'Just bubbles' : 'Full screen'), btn(s, 'tog', 'pill', `Top pill: ${onOff(st.pill)}`), done(s),
            ),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user')
            return pickAccount(next, interaction, ['name']);
        if (field === 'accent' && oneOf(TG_ACCENT_CHOICES, value)) {
            if (value !== 'purple')
                await tgExtra(interaction);
            next.accent = value;
        }
        return undefined;
    },
    async toggle(next, name, s) {
        if (name === 'read')
            next.unread = !next.unread;
        else if (name === 'frame')
            next.frame = next.frame === 'bubbles' ? 'full' : 'bubbles';
        else if (name === 'keyboard') {
            // Turning it off is always allowed; turning it on is the Premium part.
            if (!next.keyboard && !s?.premium)
                throw new UsageError(`⭐ The phone keyboard is a rival Premium extra (${EXTRAS['telegram.extras'].what}).`, 'Get Premium with `/premium buy`. The chat itself stays free.');
            next.keyboard = !next.keyboard;
        }
        else
            tgToggle(next, name);
    },
    async afterForm(next, name, interaction) {
        if (name === 'messages')
            parseTelegramChat(next.messages);
        if (name === 'extras' && String(next.draft ?? '').trim())
            await tgExtra(interaction);
    },
};

const TGCHATS = {
    forms: {
        chats: form('Chats', [f('chats', 'Name: preview (2) | Name: … (read) (muted) (verified) (19:02)', 1500, { long: true })]),
        person: form('One person in the list', [f('name', 'Name (blank: the picked person)', 40), f('ext.avatar', 'Picture link (https://…)', 1000, { type: 'file' })]),
        extras: form('Audio bar and clock', [f('player', 'Audio bar title, like Song — Artist (blank: none)', 60), TG_CLOCK]),
    },
    async draw(_ctx, st) {
        const data = await buildTelegramChats(st);
        return { png: await renderPng(() => renderFakeTelegramChats(data)), name: 'telegram-chats.png' };
    },
    rows(s) {
        const st = s.state;
        return [
            userRow(s, 'user', 'A chat with a Discord user…'),
            buttons(btn(s, 'ask', 'chats', 'Chats'), btn(s, 'ask', 'person', 'Person'), btn(s, 'ask', 'extras', 'Audio bar'), btn(s, 'tog', 'pill', `Top pill: ${onOff(st.pill)}`), done(s)),
        ];
    },
    select: tgSelect(['name']),
    toggle: (next, name) => tgToggle(next, name),
    afterForm(next, name) {
        if (name === 'chats')
            parseTelegramChats(next.chats);
    },
};

const TGCHANNEL = {
    forms: {
        posts: form('Posts', [f('posts', 'Post | # Channel created | Post (1.2K) (19:19)   # pill, (n) views', 1500, { long: true })]),
        channel: form('Channel', [
            f('name', 'Channel name', 40), f('subscribers', 'Subscribers, like 3 or 1.2K', 12), f('author', 'Name signed on the posts', 40),
            f('ext.avatar', 'Channel picture link (https://…)', 1000, { type: 'file' }),
        ]),
        extras: form('Audio bar and clock', [f('player', 'Audio bar title (blank: none)', 60), TG_CLOCK]),
    },
    async draw(_ctx, st) {
        const data = await buildTelegramChannel(st);
        return { png: await renderPng(() => renderFakeTelegramChannel(data)), name: 'telegram-channel.png' };
    },
    rows(s) {
        const st = s.state;
        return [
            userRow(s, 'user', 'Posted by a Discord user…'),
            pick(s, 'role', 'Seen by', TG_ROLE_CHOICES, st.role ?? 'admin', 'Owner'),
            buttons(btn(s, 'ask', 'posts', 'Posts'), btn(s, 'ask', 'channel', 'Channel'), btn(s, 'ask', 'extras', 'Audio bar'), btn(s, 'tog', 'pill', `Top pill: ${onOff(st.pill)}`), done(s)),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user')
            return pickAccount(next, interaction, ['author']);
        if (field === 'role' && oneOf(TG_ROLE_CHOICES, value))
            next.role = value;
        return undefined;
    },
    toggle: (next, name) => tgToggle(next, name),
    afterForm(next, name) {
        if (name === 'posts')
            parseTelegramPosts(next.posts);
    },
};

const TGPROFILE = {
    forms: {
        profile: form('Profile', [
            f('name', 'Name (blank: the picked person)', 40), f('status', 'Under the name: online, 3 subscribers…', 40),
            f('link', '@username, or the channel\'s t.me link', 60), f('description', 'Bio / description', 240, { long: true }),
            f('ext.avatar', 'Picture link (https://…)', 1000, { type: 'file' }),
        ]),
        extras: form('More', [
            f('subscribers', 'Subscribers (channel)', 12), f('admins', 'Administrators (channel)', 6), f('phone', 'Phone number row (person)', 24), TG_CLOCK,
        ]),
    },
    async draw(_ctx, st) {
        const data = await buildTelegramProfile(st);
        return { png: await renderPng(() => renderFakeTelegramProfile(data)), name: 'telegram-profile.png' };
    },
    rows(s) {
        const st = s.state;
        const channel = st.type === 'channel';
        return [
            userRow(s, 'user', 'Use a Discord user\'s name and picture…'),
            pick(s, 'type', 'Profile of', TG_TYPE_CHOICES, st.type ?? 'user', 'Person'),
            pick(s, 'header', 'Top', TG_HEADER_CHOICES, st.header ?? 'avatar', 'Round picture'),
            buttons(
                btn(s, 'ask', 'profile', 'Profile'), btn(s, 'ask', 'extras', 'More'),
                ...(channel ? [btn(s, 'tog', 'owner', `Owner view: ${onOff(!st.visitor)}`)] : []), btn(s, 'tog', 'pill', `Top pill: ${onOff(st.pill)}`), done(s),
            ),
        ];
    },
    async select(next, field, interaction) {
        const value = interaction.values?.[0];
        if (field === 'user')
            return pickAccount(next, interaction, ['name']);
        if (field === 'type' && oneOf(TG_TYPE_CHOICES, value))
            next.type = value;
        else if (field === 'header' && oneOf(TG_HEADER_CHOICES, value))
            next.header = value;
        return undefined;
    },
    toggle(next, name) {
        if (name === 'owner')
            next.visitor = !next.visitor;
        else
            tgToggle(next, name);
    },
};

const TGCALLS = {
    forms: {
        calls: form('Calls', [f('calls', 'Name: outgoing 2 min | Name: missed | Name: incoming 14 sec (video)', 1200, { long: true })]),
        person: form('One person in the list', [f('name', 'Name (blank: the picked person)', 40), f('ext.avatar', 'Picture link (https://…)', 1000, { type: 'file' })]),
        extras: form('Clock', [TG_CLOCK]),
    },
    async draw(_ctx, st) {
        const data = await buildTelegramCalls(st);
        return { png: await renderPng(() => renderFakeTelegramCalls(data)), name: 'telegram-calls.png' };
    },
    rows(s) {
        return [
            userRow(s, 'user', 'A call with a Discord user…'),
            buttons(btn(s, 'ask', 'calls', 'Calls'), btn(s, 'ask', 'person', 'Person'), btn(s, 'ask', 'extras', 'Clock'), btn(s, 'tog', 'pill', `Top pill: ${onOff(s.state.pill)}`), done(s)),
        ];
    },
    select: tgSelect(['name']),
    toggle: (next, name) => tgToggle(next, name),
    afterForm(next, name) {
        if (name === 'calls')
            parseTelegramCalls(next.calls);
    },
};

const KINDS = { tgchat: TGCHAT, tgchats: TGCHATS, tgchannel: TGCHANNEL, tgprofile: TGPROFILE, tgcalls: TGCALLS, tweet: TWEET, xprofile: XPROFILE, ttdm: TTDM, ttvideo: TTVIDEO, rbxprofile: RBXPROFILE, rbxplayers: RBXPLAYERS, rbxchat: RBXCHAT, server: SERVER, report: REPORT, memberlist: MEMBER_LIST, ytchannel: YTCHANNEL, tiktok: TIKTOK, roblox: ROBLOX, switcher: SWITCHER, apply: APPLY, imposter: IMPOSTER, youtube: YOUTUBE, profile: PROFILE, message: MESSAGE, convo: CONVO, quote: QUOTE, ship: SHIP, achievement: ACHIEVEMENT, qr: QR };

/* --------------------------------------------------------- premium realism */

/** Mobile server views already draw their own phone status bar. */
const ownStatusBar = (s) => (s.kind === 'server' && /^mobile/.test(s.state.view ?? 'mobile-profile'))
    || (/^tg/.test(s.kind) && !(s.kind === 'tgchat' && s.state.frame === 'bubbles'));
const REAL_OPTIONS = [
    { value: 'ios', label: 'iPhone status bar', description: 'Clock, signal, Wi-Fi and battery on top', bar: true },
    { value: 'android', label: 'Android status bar', description: 'The Android version of the same', bar: true },
    { value: 'phone', label: 'Phone resolution', description: 'Sized like a real iPhone screenshot (1170 px)' },
    { value: 'jpeg', label: 'Screenshot compression', description: 'Saved like a screenshot that was sent around' },
    { value: 'clock', label: 'Set the clock and battery…', description: 'The time and battery % on the status bar' },
    { value: 'off', label: 'Turn realism off', description: 'Back to the plain image' },
];
function realismSummary(r) {
    if (!realismOn(r))
        return 'off';
    return [r.bar === 'ios' ? 'iPhone bar' : r.bar === 'android' ? 'Android bar' : null, r.bar ? `${r.time || nowClock()} · ${r.battery ?? 76}%` : null, r.phone ? 'phone size' : null, r.jpeg ? 'compressed' : null].filter(Boolean).join(' · ');
}
/** The ⭐ Realism menu under every image result's Customize panel. */
function realismRow(s) {
    const r = s.real ?? {};
    const on = (v) => (v === 'ios' || v === 'android' ? r.bar === v : Boolean(r[v]));
    const options = REAL_OPTIONS.filter((o) => !(o.bar && ownStatusBar(s)) && !(o.value === 'clock' && ownStatusBar(s))).map((o) => ({
        label: `${on(o.value) ? '✓ ' : ''}${o.label}`, value: o.value, description: o.description,
    }));
    return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(cid('real', s.id))
        .setPlaceholder(clip(starText(`⭐ Realism (Premium): ${realismSummary(r)}`), 150))
        .addOptions(options));
}
/** Runs a kind's draw, then the session's realism on top of the picture. */
async function drawWithRealism(s, ctx, state) {
    const last = await KINDS[s.kind].draw(ctx, state);
    if (last?.png && realismOn(s.real)) {
        const out = await applyRealism(last.png, { ...s.real, bar: ownStatusBar({ ...s, state }) ? null : s.real.bar });
        return { ...last, png: out.buffer, name: last.name.replace(/\.png$/i, `.${out.ext}`) };
    }
    return last;
}
const COMPONENT_LIMIT = 40;
const countComponents = (rows) => rows.reduce((n, row) => n + 1 + (row.components?.length ?? 0), 0);

/* ------------------------------------------------------ messages & sessions */

/** The result card (`panel` false) or the Customize panel (`panel` true) for a session. */
function view(s, panel) {
    const r = s.last;
    const rows = panel ? KINDS[s.kind].rows(s) : [];
    // gallery (2) + container + note + kind rows + the realism row (2) must stay within Discord's 40.
    if (panel && r.png && countComponents(rows) + 6 <= COMPONENT_LIMIT)
        rows.push(realismRow(s));
    const panelCard = () => new ContainerBuilder().addActionRowComponents(...rows).addTextDisplayComponents(disclosureNote());
    const body = { flags: MessageFlags.IsComponentsV2, attachments: [], allowedMentions: { parse: [] } };
    if (r.png) {
        const gallery = new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${r.name}`));
        const card = panel ? panelCard() : new ContainerBuilder().addTextDisplayComponents(disclosureNote()).addActionRowComponents(customizeRow(s.id));
        return { ...body, components: [gallery, card], files: [new AttachmentBuilder(r.png, { name: r.name })] };
    }
    const preview = new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(r.text));
    if (r.image)
        preview.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(r.image)));
    if (panel)
        return { ...body, components: [preview, panelCard()], files: [] };
    preview.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(disclosureNote()).addActionRowComponents(customizeRow(s.id));
    return { ...body, components: [preview], files: [] };
}

function sweep() {
    const now = Date.now();
    for (const [id, s] of SESSIONS) {
        if (now - s.touched > TTL)
            SESSIONS.delete(id);
    }
    while (SESSIONS.size >= MAX_SESSIONS)
        SESSIONS.delete(SESSIONS.keys().next().value);
}

/**
 * Draws a generator's result, sends it with a Customize button, and remembers what it was made from.
 * `state` is the kind's own data: `{ o, ext }` for messages and profiles, plus `lines` for convo, or
 * plain fields for quote, ship, achievement and qr.
 */
export async function sendGenerated(ctx, kind, state) {
    const def = KINDS[kind];
    state.ext ??= {};
    if (state.o) {
        state.o.members ??= {};
        // Fixed now, so redrawing the panel never moves the clock.
        if (kind === 'message')
            state.o.timestamp ??= nowStamp();
        if (kind === 'convo')
            state.o.timestamp ??= nowStamp((state.lines.length - 1) * 2);
    }
    sweep();
    const s = {
        id: randomBytes(4).toString('hex'), kind, page: 'look', client: ctx.client, owner: ctx.author.id, author: ctx.author, member: ctx.member ?? null,
        state, last: null, facts: null, touched: Date.now(), queue: Promise.resolve(),
        premium: (await ctx.premium?.())?.any ?? false, real: null,
    };
    s.last = await def.draw(ctx, state);
    s.facts = s.last.facts ?? null;
    SESSIONS.set(s.id, s);
    return ctx.send(view(s, false));
}

const ctxOf = (interaction, s) => ({ guild: interaction.guild ?? null, client: interaction.client, author: s.author, member: s.member, isSlash: true });
const reply = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
const enqueue = (s, fn) => {
    const run = s.queue.then(fn);
    s.queue = run.catch(() => undefined);
    return run;
};

async function redraw(interaction, s, mutate) {
    await interaction.deferUpdate();
    await enqueue(s, async () => {
        const next = branch(s.state);
        await mutate(next);
        const last = await drawWithRealism(s, ctxOf(interaction, s), next);
        s.state = next;
        s.last = last;
        s.facts = last.facts ?? s.facts;
        await interaction.editReply(view(s, true));
    });
}

/** Handles every Customize control: the button, the menus, the modals and Done. */
export function registerGenerate(client) {
    client.registerComponent({
        namespace: GEN_NS,
        async execute(interaction, [action, sid, arg]) {
            const s = SESSIONS.get(sid);
            if (!s)
                return reply(interaction, 'This one can no longer be customized (it is old, or the bot restarted). Run the command again to make a new one.');
            if (interaction.user.id !== s.owner)
                return reply(interaction, `Only **${s.author.globalName ?? s.author.username}** can customize this one. Run the command yourself to make your own.`);
            s.touched = Date.now();
            const def = KINDS[s.kind];
            switch (action) {
                case 'customize':
                    return interaction.update(view(s, true));
                case 'done':
                    return interaction.update(view(s, false));
                case 'page':
                    s.page = arg;
                    return interaction.update(view(s, true));
                case 'ask':
                    return interaction.showModal(buildModal(s, arg));
                case 'sel':
                    return redraw(interaction, s, (next) => def.select(next, arg, interaction));
                case 'tog':
                    return redraw(interaction, s, (next) => def.toggle(next, arg, s));
                case 'real': {
                    if (!s.premium && !(s.premium = (await premiumOf(interaction.user.id, interaction.guildId)).any))
                        return interaction.reply(premiumOnlyReply('Realism'));
                    const pick = interaction.values?.[0];
                    if (pick === 'clock') {
                        const r = s.real ?? {};
                        return interaction.showModal(new ModalBuilder().setCustomId(cid('realform', s.id)).setTitle('Status bar').addComponents(
                            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('time').setLabel('Clock, like 19:12').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(8).setValue(r.time || nowClock())),
                            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('battery').setLabel('Battery %, + for charging (like 64 or 80+)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(5).setValue(`${r.battery ?? 76}${r.charging ? '+' : ''}`)),
                            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('signal').setLabel('Signal bars, 0 to 4').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(1).setValue(String(r.signal ?? 3)))));
                    }
                    const r = { ...(s.real ?? {}) };
                    if (pick === 'off')
                        s.real = null;
                    else if (pick === 'ios' || pick === 'android')
                        s.real = { ...r, bar: r.bar === pick ? null : pick };
                    else if (pick === 'phone' || pick === 'jpeg')
                        s.real = { ...r, [pick]: !r[pick] };
                    return redraw(interaction, s, () => undefined);
                }
                case 'realform': {
                    if (!interaction.isModalSubmit())
                        return undefined;
                    const time = interaction.fields.getTextInputValue('time').trim();
                    if (time && !/^([01]?\d|2[0-3])[:.][0-5]\d$/.test(time))
                        return reply(interaction, 'The clock has to look like 19:12.');
                    const rawBattery = interaction.fields.getTextInputValue('battery').trim();
                    const battery = rawBattery ? Math.min(100, Math.max(1, Number.parseInt(rawBattery, 10) || 76)) : 76;
                    const signal = Math.min(4, Math.max(0, Number.parseInt(interaction.fields.getTextInputValue('signal'), 10)));
                    const r = s.real ?? {};
                    s.real = { ...r, bar: r.bar ?? 'ios', time: time.replace('.', ':'), battery, charging: rawBattery.endsWith('+'), signal: Number.isFinite(signal) ? signal : 3 };
                    return redraw(interaction, s, () => undefined);
                }
                case 'form': {
                    if (!interaction.isModalSubmit())
                        return undefined;
                    const fields = def.forms[arg].fields;
                    return redraw(interaction, s, (next) => {
                        for (const fld of fields)
                            writeField(next, fld, interaction.fields.getTextInputValue(fld.path));
                        return def.afterForm?.(next, arg, interaction);
                    });
                }
                default:
                    return undefined;
            }
        },
    });
}
