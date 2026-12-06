/**
 * Generate commands.
 *
 *   /generate fake-message   a fake Discord message, drawn as an image
 *   /generate fake-convo          a fake back-and-forth, drawn the same way
 *   /generate fake-profile   a fake Discord profile card
 *   /generate fake-user-switcher  a fake Discord account-switcher menu
 *   /generate fake-discord-apply  a fake application review card (approved / denied / pending)
 *   /generate fake-imposter       a "Your role is imposter" card with an avatar and a caption
 *   /generate fake-youtube-video  one YouTube video card: thumbnail, title, channel, views (phone or desktop)
 *   /generate fake-youtube-profile  a YouTube channel page as the phone app shows it
 *   /generate fake-tiktok-profile  a TikTok profile page as the iPhone app shows it
 *   /generate fake-roblox-switcher  Roblox's Switch Accounts sheet (app) or popup (website)
 *   /generate fake-roblox-profile   a Roblox profile page (real avatar and numbers, all editable)
 *   /generate fake-roblox-players   the in-game player list, a player's card, or the Esc menu's People tab
 *   /generate fake-roblox-chat      the in-game chat window
 *   /generate fake-tweet            an X post: just the post, or the full page with replies
 *   /generate fake-twitter-profile  an X profile page
 *   /generate fake-tiktok-messages  the TikTok inbox, or one chat
 *   /generate fake-tiktok-video     a TikTok video as it looks while you scroll
 *   /generate fake-telegram-chat    a Telegram conversation, text bar (and keyboard) included
 *   /generate fake-telegram-chats   Telegram's Chats tab
 *   /generate fake-telegram-channel a Telegram channel's posts
 *   /generate fake-telegram-profile a Telegram profile page: a person's or a channel's
 *   /generate fake-telegram-calls   Telegram's Calls tab (call history)
 *   /generate fake-report         Discord's "You broke Discord's rules for …" notice for someone's message
 *   /generate fake-member-list    a Discord member list: avatars, status dots, role colours
 *   /generate fake-user           one person's row in the member list: nameplate, name style, tag, status
 *   /generate fake-vc             a voice channel with whoever you name in it: desktop, phone or channel list
 *   /generate fake-discord-server a server's profile or invite, as the iPhone app or the desktop client shows it
 *   /generate qr, quote, ship, achievement
 *
 * The three image commands share one engine (core/fakemessage.js and
 * core/fakeprofile.js) and one option list (modules/fun/fakegen.js), so convo
 * behaves exactly like fake-message. Emoji are fetched by name (`:pepe:` from this
 * server or any server bounty is in). Every result carries the "generated with bounty for
 * entertainment" line under it (fake-report included), and people who turn off media consent
 * can't be used.
 */
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { qrCommand } from '../qr.js';
import { readCommandOptions as readOptions } from '../../../core/options.js';
import { sendGenerated } from '../gencustomize.js';
import { needExtra } from '../../../core/extras.js';
import { drawAward, drawTradingCard, drawWanted, readReward, subjectOf } from '../premiumcards.js';
import {
    APPLY_OPTIONS, CONVO_OPTIONS, IMPOSTER_OPTIONS, MESSAGE_OPTIONS, PROFILE_OPTIONS, SWITCHER_OPTIONS, YOUTUBE_OPTIONS, applyAccount, defaultApplyQuestions, defaultSwitcherChat,
    parseApplyAnswers, startingAccounts, YT_CHANNEL_OPTIONS, TIKTOK_OPTIONS, ROBLOX_OPTIONS, parseRobloxNames, robloxAccounts,
    REPORT_OPTIONS, reportAccount, MEMBER_LIST_OPTIONS, memberListPeople, parseStatuses,
    SERVER_OPTIONS, loadServer, inviterOf, parseCount,
    TWEET_OPTIONS, X_PROFILE_OPTIONS, TIKTOK_DM_OPTIONS, TIKTOK_VIDEO_OPTIONS, ROBLOX_PROFILE_OPTIONS, ROBLOX_PLAYERS_OPTIONS, ROBLOX_CHAT_OPTIONS,
    ROBLOX_PLAYERS_MAX, parseInboxRows, parseRobloxChat, parseTikTokChat, parseTweetReplies, robloxProfile,
    TG_CHAT_OPTIONS, TG_CHATS_OPTIONS, TG_CHANNEL_OPTIONS, TG_PROFILE_OPTIONS, TG_CALLS_OPTIONS, parseTelegramChat, parseTelegramChats, parseTelegramPosts, parseTelegramCalls,
    assertMediaConsent, generatedCard, withRenderSlot,
    MEMBER_STATUS_CHOICES, nameStyleFrom, colourSpecFrom,
} from '../fakegen.js';
import { NAME_EFFECT_CHOICES, NAME_FONT_CHOICES } from '../../../core/namestyle.js';
import { drawUserHeader, serverTagOf } from '../../../core/usercard.js';
import { renderFakeVc, VC_MAX } from '../../../core/fakevc.js';
import { memberPresence } from '../../../core/members.js';

/** Image generation is the heaviest thing the bot does, so it gets its own small cooldown. */
const IMAGE_COOLDOWN = { uses: 3, windowMs: 15_000 };
/** The most lines one convo image may hold. */
const MAX_CONVO_LINES = 10;
/** A single `|`, but not the pair that wraps a ||spoiler||. */
const LINE_BREAK = /(?<!\|)\|(?!\|)/;
const LONE_USER = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/;

/** How far apart two option names are (plain edit distance; the names are short). */
function nameDistance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let prev = row[0];
        row[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const keep = row[j];
            row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
            prev = keep;
        }
    }
    return row[b.length];
}

/**
 * The generators' options, read strictly: a typed `--word` that is not one of this generator's options is an
 * error with the closest real name, instead of quietly ending up inside the text or changing nothing.
 */
async function readCommandOptions(ctx, spec) {
    const o = await readOptions(ctx, spec);
    if (!o.unknownFlags?.length)
        return o;
    const names = spec.flatMap((s) => [s.name, ...(s.aliases ?? [])]).map((n) => n.replace(/_/g, '-'));
    const bad = [...new Set(o.unknownFlags)].slice(0, 3);
    const hints = bad.map((flag) => {
        const want = flag.replace(/_/g, '-').replace(/^no-/, '');
        const best = names
            .map((n) => ({ n, d: n.includes(want) || want.includes(n) ? 0.5 : nameDistance(want, n) }))
            .sort((x, y) => x.d - y.d)[0];
        return best && best.d <= Math.max(2, Math.floor(want.length / 3)) ? `\`--${flag}\` → \`--${best.n}\`` : null;
    }).filter(Boolean);
    throw new UsageError(
        `${bad.map((f) => `\`--${f}\``).join(', ')} ${bad.length === 1 ? 'is not an option' : 'are not options'} of this generator.`,
        `${hints.length ? `Did you mean ${hints.join(', ')}? ` : ''}If it is part of your text, put the text in "quotes".`,
    );
}

/** What every Telegram generator starts from: the picked person, you (for the header picture and reply names), the clock. */
async function telegramBase(ctx, o) {
    const time = o.time?.trim() ?? '';
    if (time && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(time))
        throw new UsageError('The clock has to look like 19:26.', 'Hours and minutes, 24-hour.');
    return {
        account: o.user ? await applyAccount(ctx, o.user, o.members?.user ?? null) : null,
        self: { name: ctx.member?.displayName ?? ctx.author.globalName ?? ctx.author.username, avatar: ctx.author.displayAvatarURL?.({ extension: 'png', size: 128 }) ?? null },
        name: o.name?.trim() ?? '', time, pill: Boolean(o.pill), made: Date.now(), ext: { avatar: o.avatar },
    };
}

/** Looks a user up by id for the older `<@a> | <@b> | lines` typed form. */
async function userById(ctx, id) {
    const member = ctx.guild ? await ctx.guild.members.fetch(id).catch(() => null) : null;
    const user = member?.user ?? await ctx.client.users.fetch(id).catch(() => null);
    return user ? { user, member } : null;
}

/**
 * Splits the convo text into lines. For typed commands, the older form that
 * began with the two people (`<@a> | <@b> | hey | hi`) still works: lone mentions
 * at the front fill whichever of `user` and `user2` is still empty.
 */
async function convoLines(ctx, o) {
    const parts = String(o.text ?? '').split(LINE_BREAK).map((p) => p.trim());
    while (parts.length && parts[0] === '')
        parts.shift();
    if (!ctx.isSlash) {
        for (let i = 0; i < 2 && parts.length > 1; i++) {
            const id = parts[0].match(LONE_USER)?.slice(1).find(Boolean);
            if (!id || (o.user && o.user2))
                break;
            const found = await userById(ctx, id);
            if (!found)
                break;
            if (!o.user) {
                o.user = found.user;
                o.members.user = found.member;
            }
            else {
                o.user2 = found.user;
                o.members.user2 = found.member;
            }
            parts.shift();
        }
    }
    return parts.filter(Boolean);
}

/* ---- Premium cards (drawn in premiumcards.js): wanted, trading-card, award ---- */
const WHO_OPTION = { name: 'user', type: 'user', description: 'Who it is about (default you)' };
const WANTED_OPTIONS = [
    WHO_OPTION,
    { name: 'crime', type: 'string', primary: true, maxLength: 120, description: 'What they are wanted for' },
    { name: 'reward', type: 'string', maxLength: 16, description: 'The reward in coins, like 50000 or 2.5m (default random)' },
];
const CARD_OPTIONS = [WHO_OPTION];
const AWARD_OPTIONS = [
    { name: 'title', type: 'string', required: true, primary: true, maxLength: 120, description: 'What the award is for' },
    WHO_OPTION,
    { name: 'from', type: 'string', maxLength: 40, description: 'Who awards it (default you)' },
];
/* ---- fake-user and fake-vc (drawn in core/usercard.js and core/fakevc.js) ---- */
const ACTIVITY_KINDS = { playing: 0, streaming: 1, listening: 2, watching: 3, competing: 5 };
const FAKE_USER_OPTIONS = [
    { name: 'text', type: 'string', primary: true, maxLength: 80, aliases: ['status_text', 'custom_status'], description: 'The line under the name (default their real status)' },
    WHO_OPTION,
    { name: 'name', type: 'string', maxLength: 32, description: 'The name to show (default theirs)' },
    { name: 'status', type: 'string', choices: MEMBER_STATUS_CHOICES, description: 'The status dot (default their real one)' },
    { name: 'activity', type: 'string', description: 'The icon before the line', choices: [
            { name: 'None', value: 'none' }, { name: 'Playing', value: 'playing' }, { name: 'Listening', value: 'listening' },
            { name: 'Watching', value: 'watching' }, { name: 'Streaming', value: 'streaming' }, { name: 'Competing', value: 'competing' },
        ] },
    { name: 'tag', type: 'string', maxLength: 8, description: 'Server tag, up to 4 letters, or "none" (default theirs)' },
    { name: 'name_font', type: 'string', choices: NAME_FONT_CHOICES, description: 'Display name font (default theirs)' },
    { name: 'name_effect', type: 'string', choices: NAME_EFFECT_CHOICES, description: 'Display name effect' },
    { name: 'name_color', type: 'string', maxLength: 80, aliases: ['name_colour'], description: 'Name colour #hex (two: gradient)' },
    { name: 'background', type: 'string', maxLength: 80, aliases: ['plate', 'nameplate'], description: 'Colours in place of their nameplate: #hex, or two' },
];
const VC_VIEW_CHOICES = [{ name: 'Desktop call', value: 'desktop' }, { name: 'Phone call', value: 'mobile' }, { name: 'Channel list', value: 'list' }];
const FAKE_VC_OPTIONS = [
    { name: 'users', type: 'string', primary: true, maxLength: 400, aliases: ['people', 'members'], description: 'Who is in the call: @a @b @c (default you)' },
    { name: 'channel', type: 'string', maxLength: 40, aliases: ['name'], description: 'The channel name (default the one you are in, or General)' },
    { name: 'view', type: 'string', choices: VC_VIEW_CHOICES, description: 'Desktop call, phone call or the channel list (default desktop)' },
    { name: 'muted', type: 'string', maxLength: 40, description: 'Who is muted, by position: 1 3, or all' },
    { name: 'deafened', type: 'string', maxLength: 40, description: 'Who is deafened, by position: 2, or all' },
    { name: 'speaking', type: 'string', maxLength: 40, description: 'Who is speaking (green ring), by position: 1, or all' },
    { name: 'time', type: 'string', maxLength: 8, description: 'Phone clock (phone view) or call timer (list view), like 01:30' },
];
/** "1 3" or "all" → the positions (from 1) it names; a wrong word is a usage error. */
function positions(raw, count, what) {
    const text = String(raw ?? '').trim().toLowerCase();
    if (!text || /^(none|no|nobody)$/.test(text))
        return new Set();
    if (/^(all|everyone)$/.test(text))
        return new Set(Array.from({ length: count }, (_, i) => i));
    const out = new Set();
    for (const w of text.split(/[\s,|]+/).filter(Boolean)) {
        const n = Number(w);
        if (!Number.isInteger(n) || n < 1 || n > count)
            throw new UsageError(`"${w.slice(0, 20)}" is not one of the ${count} ${count === 1 ? 'person' : 'people'} in the call.`, `For ${what}, give positions like \`1 3\`, or \`all\`.`);
        out.add(n - 1);
    }
    return out;
}
/** Checks media consent, draws one of the Premium cards and sends it with the usual note underneath. */
async function sendCard(ctx, o, name, draw) {
    const user = o.user ?? ctx.author;
    await assertMediaConsent(ctx, user);
    const png = await withRenderSlot(async () => draw(await subjectOf(ctx, user, o.members?.user ?? null)));
    return ctx.send(generatedCard(png, `${name}.png`, null));
}

export const generate = defineCommand({
    name: 'generate',
    aliases: ['gen', 'fake'],
    module: 'Fun',
    dmSafe: true,
    description: 'Fake messages, profiles, YouTube, TikTok, Roblox, QR codes and more',
    subcommands: {
        qr: qrCommand,
        'fake-message': {
            name: 'fake-message', aliases: ['message', 'msg', 'fm', 'fakemessage', 'fakemsg'], module: 'Fun', dmSafe: true,
            description: 'A fake Discord message from anyone, drawn as an image',
            usage: 'generate fake-message <text> [user] [--theme light] [--display-font comic-sans] [--reactions "Skull:5 Fire:3"] …',
            examples: [
                'generate fake-message @cav I love mondays',
                'generate fake-message @cav nice one --theme light --display-font comic-sans --reactions "Skull:5 Fire:3"',
                'generate fake-message hello --timestamp 16:32 --mention-highlight --divider',
            ],
            slashOptions: MESSAGE_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, MESSAGE_OPTIONS);
                if (!o.text?.trim())
                    throw new UsageError('Give the text to put in their mouth.', 'Example: `/generate fake-message text: I love mondays user: @cav`');
                return sendGenerated(ctx, 'message', { o });
            },
        },
        quote: {
            name: 'quote', module: 'Fun', dmSafe: true,
            description: 'A fake inspirational quote card',
            usage: 'generate quote <text>',
            execute: async (ctx) => {
                const text = ctx.rest();
                if (!text)
                    throw new UsageError('Give the quote.');
                return sendGenerated(ctx, 'quote', { text });
            },
        },
        'fake-convo': {
            name: 'fake-convo', aliases: ['convo', 'conversation', 'fakeconvo'], module: 'Fun', dmSafe: true,
            description: 'A fake back-and-forth between two people, drawn like fake-message',
            usage: 'generate fake-convo <line | line | line …> [user] [user2] [--theme light] …',
            examples: [
                'generate fake-convo hey | hi! | how are you | good thanks',
                'generate fake-convo @alice hey | hi | what are you up to --user2 @bob --theme light',
            ],
            slashOptions: CONVO_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, CONVO_OPTIONS);
                const lines = await convoLines(ctx, o);
                if (!lines.length)
                    throw new UsageError('Give the lines, separated by |.', 'Example: `/generate fake-convo text: hey | hi! | how are you`');
                if (lines.length > MAX_CONVO_LINES)
                    throw new UsageError(`${MAX_CONVO_LINES} lines is the limit for one image.`, 'Split it into two convos.');

                return sendGenerated(ctx, 'convo', { o, lines });
            },
        },
        'fake-profile': {
            name: 'fake-profile', aliases: ['profile', 'fakeprofile', 'fp'], module: 'Fun', dmSafe: true,
            description: 'A fake Discord profile card with real avatar, name and badges',
            usage: 'generate fake-profile [user] [bio] [--layout popout|full|classic|mobile] [--name-font 8bit --name-color "#ff0080 #7928ca"] [--mutual-friend @user] [--connections "spotify:name | tiktok:name"] [--status idle] [--theme light] [--pending] [--screen menu|remove|ignore|report|apps|invite] …',
            examples: [
                'generate fake-profile @cav',
                'generate fake-profile @cav i like cheese --pronouns he/him --status dnd --show-buttons',
                'generate fake-profile --playing Minecraft --party "3 of 5" --streak 7 --trending --ask-to-join',
                'generate fake-profile @cav --layout full --connections "spotify:cav | tiktok:cav" --custom-status "hello"',
                'generate fake-profile @cav --mutual-friends 1 --mutual-servers 11 --status dnd',
                'generate fake-profile @cav --name-font medieval --name-effect neon --name-color "#ff3df0"',
                'generate fake-profile @cav --banner-color "#ff0080 #7928ca" --profile-color "#1e1b4b #312e81"',
                'generate fake-profile @cav --mutual-friends "@alice 123456789012345678" --mutual-servers "https://discord.gg/abc | Rival HQ"',
                'generate fake-profile @cav --pending',
                'generate fake-profile @cav --screen menu',
                'generate fake-profile @cav --screen remove --added on',
                'generate fake-profile @cav --screen invite --servers "Hioi:2 | DevAudit:3"',
            ],
            // Discord allows 25 options; the ones marked typedOnly still work typed (`--hide-clantags`).
            slashOptions: PROFILE_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, PROFILE_OPTIONS);
                return sendGenerated(ctx, 'profile', { o });
            },
        },
        'fake-user-switcher': {
            name: 'fake-user-switcher', aliases: ['user-switcher', 'switcher', 'userswitcher', 'accounts', 'account-switcher'], module: 'Fun', dmSafe: true,
            description: 'A fake Discord account-switcher menu with up to five accounts',
            usage: 'generate fake-user-switcher [user] [user2] [--theme light] [--status idle] [--no-background] …',
            examples: [
                'generate fake-user-switcher',
                'generate fake-user-switcher @cav --user2 @alice --user3 @bob',
                'generate fake-user-switcher @cav --theme light --status online --no-cursor',
                'generate fake-user-switcher --no-background --no-manage-accounts',
            ],
            slashOptions: SWITCHER_OPTIONS,
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, SWITCHER_OPTIONS);
                const accounts = await startingAccounts(ctx, o);
                return sendGenerated(ctx, 'switcher', {
                    accounts, active: accounts[0].id, theme: o.theme ?? 'dark',
                    manage: o.manage_accounts !== false, framed: o.background !== false,
                    // The scene around the menu (Menu + background): all of it can be changed from Customize.
                    status: o.status ?? 'dnd', userBar: o.user_bar !== false, cursor: o.cursor !== false, layout: 'chat',
                    bar: {}, chat: defaultSwitcherChat(),
                });
            },
        },
        'fake-discord-apply': {
            name: 'fake-discord-apply', aliases: ['discord-apply', 'apply', 'application', 'discordapply', 'app'], module: 'Fun', dmSafe: true,
            description: 'A fake Discord application card: approved, denied or pending, with the form answers',
            usage: 'generate fake-discord-apply [answers] [user] [--status denied] [--reason "..."] [--by name] [--theme light] …',
            examples: [
                'generate fake-discord-apply',
                'generate fake-discord-apply "Why join?: i like it here | Age: 17" --reason "looks good"',
                'generate fake-discord-apply @cav --status denied --reason "read the rules again" --by Moderator',
                'generate fake-discord-apply --status pending --theme light --no-rules',
            ],
            slashOptions: APPLY_OPTIONS,
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, APPLY_OPTIONS);
                const questions = parseApplyAnswers(o.answers);
                const user = o.user ?? ctx.author;
                const account = await applyAccount(ctx, user, o.user ? (o.members?.user ?? null) : (ctx.member ?? null));
                return sendGenerated(ctx, 'apply', {
                    account, status: o.status ?? 'approved', theme: o.theme ?? 'dark', rules: o.rules !== false,
                    questions: questions.length ? questions : defaultApplyQuestions(),
                    reason: o.reason ?? '', by: o.by ?? '', date: o.date ?? '', joined: o.joined ?? '', applied: o.applied ?? '',
                });
            },
        },
        'fake-imposter': {
            name: 'fake-imposter', aliases: ['imposter', 'among-us', 'amongus', 'role', 'sus'], module: 'Fun', dmSafe: true,
            description: 'A "Your role is imposter" card with your avatar and a caption',
            usage: 'generate fake-imposter [text] [user] [--role crewmate] [--word "..."] [--color #FF0000] [--image] …',
            examples: [
                'generate fake-imposter idk',
                'generate fake-imposter idk @cav',
                'generate fake-imposter --role crewmate "trust me"',
                'generate fake-imposter --word sus --color #ffcc00 --no-pixelate',
            ],
            slashOptions: IMPOSTER_OPTIONS,
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, IMPOSTER_OPTIONS);
                // Someone else's avatar only when asked for; otherwise the card draws the person who ran it.
                const account = o.user ? await applyAccount(ctx, o.user, o.members?.user ?? null) : null;
                return sendGenerated(ctx, 'imposter', {
                    account, role: o.role ?? 'imposter', text: o.text ?? '', word: o.word ?? '', color: o.color ?? '',
                    pixelate: o.pixelate !== false, figure: o.figure !== false, ext: o.image ? { image: o.image } : {},
                });
            },
        },
        'fake-youtube-video': {
            name: 'fake-youtube-video', aliases: ['youtube', 'yt', 'fake-youtube', 'fakeyoutube', 'youtube-video', 'fyt'], module: 'Fun', dmSafe: true,
            description: 'One fake YouTube video card',
            usage: 'generate fake-youtube-video <title> [--channel name] [--thumbnail image] [--avatar image] [--views 1.2M] [--uploaded "3 days ago"] [--duration 12:34] [--theme dark] …',
            examples: [
                'generate fake-youtube-video I built a house in 24 hours',
                'generate yt "I built a house in 24 hours" --channel Builder --views 2.4M --uploaded "3 days ago" --duration 24:01',
                'generate yt cool video @cav --theme dark --rounded --progress 60',
                'generate yt no ads --no-verified --no-menu --duration none',
            ],
            slashOptions: YOUTUBE_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, YOUTUBE_OPTIONS);
                if (!o.title?.trim())
                    throw new UsageError('Give the video title.', 'Example: `/generate fake-youtube-video title: I built a house in 24 hours`');
                // Someone else's name and picture only when asked for; the card draws the person who ran it otherwise.
                const account = o.user ? await applyAccount(ctx, o.user, o.members?.user ?? null) : null;
                return sendGenerated(ctx, 'youtube', {
                    layout: o.layout ?? 'mobile', theme: o.theme,
                    title: o.title.trim(), channel: o.channel?.trim() ?? '', views: o.views ?? '', uploaded: o.uploaded ?? '', duration: o.duration ?? '',
                    verified: o.verified !== false, rounded: o.rounded === true, menu: o.menu !== false,
                    progress: Math.min(100, Math.max(0, Math.round(o.progress ?? 0))) || undefined,
                    account, ext: { thumbnail: o.thumbnail, avatar: o.avatar },
                });
            },
        },
        'fake-youtube-profile': {
            name: 'fake-youtube-profile', aliases: ['youtube-profile', 'ytprofile', 'yt-profile', 'youtube-channel', 'ytchannel', 'channel'], module: 'Fun', dmSafe: true,
            description: 'A fake YouTube channel page, like the phone app',
            usage: 'generate fake-youtube-profile [name] [user] [--handle name] [--subscribers 526M] [--videos 1K] [--description "..."] [--link Instagram] [--more-links 2] [--video-title "..."] [--theme light] …',
            examples: [
                'generate fake-youtube-profile',
                'generate ytprofile MrCookie --subscribers 526M --videos 1K --description "SUBSCRIBE FOR A COOKIE!" --link Instagram --more-links 2',
                'generate ytprofile @cav --no-subscribed --theme light --tab videos',
            ],
            slashOptions: YT_CHANNEL_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, YT_CHANNEL_OPTIONS);
                const account = o.user ? await applyAccount(ctx, o.user, o.members?.user ?? null) : null;
                return sendGenerated(ctx, 'ytchannel', {
                    account, name: o.name?.trim() ?? '', handle: o.handle?.trim() ?? '', subscribers: o.subscribers ?? '', videos: o.videos ?? '',
                    description: o.description ?? '', link: o.link ?? '', more_links: o.more_links ?? 0,
                    video_title: o.video_title ?? '', video_views: o.video_views ?? '', video_uploaded: o.video_uploaded ?? '',
                    subscribed: o.subscribed !== false, verified: o.verified !== false, theme: o.theme ?? 'dark', tab: o.tab ?? 'home',
                    ext: { avatar: o.avatar, banner: o.banner, thumbnail: o.thumbnail },
                });
            },
        },
        'fake-tiktok-profile': {
            name: 'fake-tiktok-profile', aliases: ['tiktok-profile', 'tiktok', 'tt', 'fake-tiktok', 'tiktokprofile', 'ttprofile'], module: 'Fun', dmSafe: true,
            description: 'A fake TikTok profile page, like the iPhone app',
            usage: 'generate fake-tiktok-profile [username] [user] [--followers 94.2M] [--following 636] [--likes 2.3B] [--bio "..."] [--link linktr.ee/you] [--category Artist] [--views "7M 3.7M"] [--pinned 3] …',
            examples: [
                'generate fake-tiktok-profile',
                'generate tiktok bellapoarch --name "Bella Poarch" --category Artist --followers 94.2M --following 636 --likes 2.3B --link Linktr.ee/Bellapoarch --subscription --music --pinned 3',
                'generate tiktok @cav --bio "Mouth Music Man\\nBusiness: me@mail.com" --email --follow following',
            ],
            slashOptions: TIKTOK_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, TIKTOK_OPTIONS);
                const account = o.user ? await applyAccount(ctx, o.user, o.members?.user ?? null) : null;
                const pinned = o.pinned ?? 0;
                if (pinned < 0 || pinned > 3)
                    throw new UsageError('Up to 3 videos can be pinned.');
                return sendGenerated(ctx, 'tiktok', {
                    account, username: o.username?.trim().replace(/^@+/, '') ?? '', name: o.name?.trim() ?? '',
                    followers: o.followers ?? '', following: o.following ?? '', likes: o.likes ?? '',
                    bio: o.bio ?? '', link: o.link ?? '', category: o.category ?? '', views: o.views ?? '', pinned,
                    follow: o.follow ?? 'follow', verified: o.verified !== false, instagram: o.instagram !== false,
                    subscription: Boolean(o.subscription), youtube: Boolean(o.youtube), email: Boolean(o.email), music: Boolean(o.music),
                    playlist: o.playlist ?? '', theme: o.theme ?? 'light',
                    ext: { avatar: o.avatar, video1: o.video1, video2: o.video2, video3: o.video3, video4: o.video4, video5: o.video5, video6: o.video6 },
                });
            },
        },
        'fake-roblox-switcher': {
            name: 'fake-roblox-switcher', aliases: ['roblox-switcher', 'rbx-switcher', 'robloxswitcher', 'roblox-accounts', 'rbxswitch'], module: 'Fun', dmSafe: true,
            description: 'A fake Roblox Switch Accounts menu with real headshots',
            usage: 'generate fake-roblox-switcher <usernames> [--style app|web] [--theme light] [--no-add]',
            examples: [
                'generate fake-roblox-switcher Roblox builderman',
                'generate roblox-switcher Roblox Julli4n builderman --style web',
            ],
            slashOptions: ROBLOX_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, ROBLOX_OPTIONS);
                const names = parseRobloxNames(o.accounts);
                if (!names.length)
                    throw new UsageError('Give at least one Roblox username.', 'Example: `/generate fake-roblox-switcher accounts: Roblox builderman`');
                const accounts = await robloxAccounts(names);
                return sendGenerated(ctx, 'roblox', {
                    accounts, active: 0, names: names.join(' '), style: o.style ?? 'app', theme: o.theme ?? 'dark', add: o.add !== false,
                });
            },
        },
        'fake-roblox-profile': {
            name: 'fake-roblox-profile', aliases: ['roblox-profile', 'rbx-profile', 'robloxprofile', 'rbxprofile'], module: 'Fun', dmSafe: true,
            description: 'A fake Roblox profile page with the real avatar',
            usage: 'generate fake-roblox-profile <username> [--display_name "..."] [--bio "..."] [--connections 87] [--followers 474] [--following 17] [--buttons own|stranger|friend] [--verified] [--theme light]',
            examples: [
                'generate fake-roblox-profile builderman',
                'generate roblox-profile Roblox --followers 1M+ --verified --buttons stranger',
            ],
            slashOptions: ROBLOX_PROFILE_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, ROBLOX_PROFILE_OPTIONS);
                const [username] = parseRobloxNames(o.username, 1, 'profile');
                if (!username)
                    throw new UsageError('Give a Roblox username.', 'Example: `/generate fake-roblox-profile username: builderman`');
                return sendGenerated(ctx, 'rbxprofile', {
                    account: await robloxProfile(username), name: username, displayName: o.display_name?.trim() || undefined, bio: o.bio ?? undefined,
                    connections: o.connections ?? '', followers: o.followers ?? '', following: o.following ?? '',
                    relation: o.buttons ?? 'own', verified: o.verified ?? undefined, online: o.online !== false, theme: o.theme ?? 'dark',
                });
            },
        },
        'fake-roblox-players': {
            name: 'fake-roblox-players', aliases: ['roblox-players', 'rbx-players', 'roblox-playerlist', 'roblox-leaderboard', 'roblox-esc', 'rbxplayers', 'playerlist'], module: 'Fun', dmSafe: true,
            description: 'A fake Roblox in-game player list, player card or Esc menu',
            usage: 'generate fake-roblox-players <usernames> [--view list|card|menu] [--selected 1] [--card request|pending|friend] [--friends "2 4"] [--backdrop baseplate|grass|night|dark|transparent] [--stat Money --values "520874 65174"] [--team Criminal --team_color red --team_total 727330] [--topbar normal|menu|playtest|popup] [--voice]',
            examples: [
                'generate fake-roblox-players Roblox builderman Shedletsky',
                'generate roblox-players Roblox builderman Shedletsky --view card --selected 2 --card friend',
                'generate roblox-players Roblox builderman --stat Money --values "520874 65174" --team Criminal',
                'generate roblox-esc Roblox builderman Shedletsky stickmasterluke --view menu --friends 2',
                'generate roblox-players Roblox builderman --topbar menu',
            ],
            slashOptions: ROBLOX_PLAYERS_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, ROBLOX_PLAYERS_OPTIONS);
                const names = parseRobloxNames(o.players, ROBLOX_PLAYERS_MAX, 'player list');
                if (!names.length)
                    throw new UsageError('Give at least one Roblox username.', 'Example: `/generate fake-roblox-players players: Roblox builderman`');
                const accounts = await robloxAccounts(names, { bodies: true });
                const selected = Math.min(Math.max((o.selected ?? 1) - 1, 0), accounts.length - 1);
                return sendGenerated(ctx, 'rbxplayers', {
                    accounts, names: names.join(' '), view: o.view ?? (o.selected || o.card ? 'card' : 'list'), selected, relation: o.card ?? 'request',
                    friends: o.friends ?? '', backdrop: o.backdrop ?? 'baseplate', stat: o.stat ?? '', values: o.values ?? '',
                    team: o.team ?? '', teamColour: o.team_color ?? '', teamTotal: o.team_total ?? '', ext: { image: o.image },
                    topbar: o.topbar ?? 'normal', voice: Boolean(o.voice),
                });
            },
        },
        'fake-roblox-chat': {
            name: 'fake-roblox-chat', aliases: ['roblox-chat', 'rbx-chat', 'robloxchat', 'rbxchat'], module: 'Fun', dmSafe: true,
            description: 'A fake Roblox in-game chat window',
            usage: 'generate fake-roblox-chat <Name: text | Name: text> [--backdrop baseplate|grass|night|dark] [--typing "..."] [--no-list] [--topbar normal|menu|playtest|popup] [--voice]',
            examples: [
                'generate fake-roblox-chat builderman: anyone trading? | Shedletsky: what do you have',
                'generate roblox-chat Your friend builderman has joined the experience. | builderman: hi --backdrop night',
                'generate roblox-chat builderman: is this working? --topbar popup --voice',
            ],
            slashOptions: ROBLOX_CHAT_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, ROBLOX_CHAT_OPTIONS);
                if (!parseRobloxChat(o.messages).length)
                    throw new UsageError('The chat needs at least one message.', 'Format: `Name: text | Name: text`');
                return sendGenerated(ctx, 'rbxchat', {
                    messages: o.messages, backdrop: o.backdrop ?? 'baseplate', typing: o.typing ?? '', list: o.list !== false, ext: { image: o.image },
                    topbar: o.topbar ?? 'normal', voice: Boolean(o.voice),
                });
            },
        },
        'fake-tweet': {
            name: 'fake-tweet', aliases: ['tweet', 'fake-x', 'x-post', 'xpost', 'twitter', 'faketweet', 'fake-twitter'], module: 'Fun', dmSafe: true,
            description: 'A fake X (Twitter) post: just the post, or the full page',
            usage: 'generate fake-tweet <text> [user] [--name "..."] [--handle name] [--view card|page] [--verified blue|gold|grey|none] [--likes 161K] [--retweets 22K] [--views 7.6M] [--replies "Name: text | >text"] [--theme light|dim|dark] [--source "Twitter for iPhone"]',
            examples: [
                'generate fake-tweet just got rival premium',
                'generate tweet @cav good morning --likes 161K --retweets 22K --views 7.6M --theme dark',
                'generate tweet what is your biggest red flag? --view page --replies "Dan: people who skip leg day | >true | Mia: no rival in the server"',
            ],
            slashOptions: TWEET_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, TWEET_OPTIONS);
                if (!o.text?.trim() && !o.image)
                    throw new UsageError('What does the post say?', 'Example: `/generate fake-tweet text: good morning`');
                const account = o.user ? await applyAccount(ctx, o.user, o.members?.user ?? null) : null;
                if (o.replies)
                    parseTweetReplies(o.replies, {});
                return sendGenerated(ctx, 'tweet', {
                    account, text: o.text ?? '', name: o.name?.trim() ?? '', handle: o.handle?.trim().replace(/^@+/, '') ?? '',
                    view: o.view ?? (o.replies ? 'page' : 'card'), verified: o.verified ?? 'blue', theme: o.theme ?? 'light',
                    likes: o.likes ?? '', retweets: o.retweets ?? '', quotes: o.quotes ?? '', bookmarks: o.bookmarks ?? '', views: o.views ?? '',
                    replies: o.replies ?? '', time: o.time ?? '', date: o.date ?? '', source: o.source ?? '', liked: Boolean(o.liked),
                    stamp: Date.now(), ext: { avatar: o.avatar, image: o.image },
                });
            },
        },
        'fake-twitter-profile': {
            name: 'fake-twitter-profile', aliases: ['twitter-profile', 'x-profile', 'xprofile', 'fake-x-profile', 'twitterprofile'], module: 'Fun', dmSafe: true,
            description: 'A fake X (Twitter) profile page',
            usage: 'generate fake-twitter-profile [handle] [user] [--name "..."] [--bio "..."] [--followers 12.4K] [--following 128] [--verified blue|gold|grey|none] [--follow follow|following|own] [--location London] [--link rival.cx] [--joined "March 2020"] [--pinned "..."] [--theme dim]',
            examples: [
                'generate fake-twitter-profile',
                'generate x-profile bountyrest --name Rival --bio "The all-in-one Discord bot" --followers 12.4K --link rival.cx --verified gold --theme dark',
            ],
            slashOptions: X_PROFILE_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, X_PROFILE_OPTIONS);
                const account = o.user ? await applyAccount(ctx, o.user, o.members?.user ?? null) : null;
                return sendGenerated(ctx, 'xprofile', {
                    account, handle: o.handle?.trim().replace(/^@+/, '') ?? '', name: o.name?.trim() ?? '', bio: o.bio ?? '',
                    followers: o.followers ?? '', following: o.following ?? '', posts: o.posts ?? '', verified: o.verified ?? 'blue',
                    follow: o.follow ?? 'follow', theme: o.theme ?? 'light', location: o.location ?? '', link: o.link ?? '', joined: o.joined ?? '',
                    pinned: o.pinned ?? '', follows_you: Boolean(o.follows_you), stamp: Date.now(), ext: { avatar: o.avatar, banner: o.banner },
                });
            },
        },
        'fake-tiktok-messages': {
            name: 'fake-tiktok-messages', aliases: ['tiktok-messages', 'tiktok-dm', 'tiktok-dms', 'tiktok-inbox', 'tiktok-chat', 'ttdm', 'ttinbox'], module: 'Fun', dmSafe: true,
            description: 'A fake TikTok inbox, or one TikTok chat',
            usage: 'generate fake-tiktok-messages [messages] [user] [--view inbox|chat] [--name "..."] [--theme dark] [--status Seen] [--typing] [--system] [--badge 9]',
            examples: [
                'generate fake-tiktok-messages',
                'generate tiktok-chat @cav hey | >hi | are you coming tonight | >yeah --view chat --status Seen',
                'generate tiktok-inbox "mia: sent you a video (2) | jordan: Active now (wave) (online) | Sam: lol ok" --system --theme dark',
            ],
            slashOptions: TIKTOK_DM_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, TIKTOK_DM_OPTIONS);
                const account = o.user ? await applyAccount(ctx, o.user, o.members?.user ?? null) : null;
                // "hey | >hi" reads as a chat; "Name: preview" reads as the inbox.
                const view = o.view ?? (o.messages && (/(^|\|)\s*>/.test(o.messages) || !/:/.test(o.messages)) ? 'chat' : 'inbox');
                if (view === 'chat')
                    parseTikTokChat(o.messages);
                else
                    parseInboxRows(o.messages);
                return sendGenerated(ctx, 'ttdm', {
                    account, view, messages: o.messages ?? '', name: o.name?.trim() ?? '', username: o.username?.trim().replace(/^@+/, '') ?? '',
                    theme: o.theme ?? 'light', status: o.status ?? '', typing: Boolean(o.typing), stamp: o.stamp ?? '', system: Boolean(o.system),
                    badge: o.badge ?? '', made: Date.now(), ext: { avatar: o.avatar },
                });
            },
        },
        'fake-tiktok-video': {
            name: 'fake-tiktok-video', aliases: ['tiktok-video', 'tiktok-post', 'ttvideo', 'fake-tiktok-post', 'fyp'], module: 'Fun', dmSafe: true,
            description: 'A fake TikTok video, as it looks while you scroll',
            usage: 'generate fake-tiktok-video [caption] [user] [image] [--username name] [--likes 1.2M] [--comments 8412] [--saves 94.1K] [--shares 21.3K] [--sound "..."] [--verified] [--liked] [--saved] [--following] [--tab following]',
            examples: [
                'generate fake-tiktok-video trying this again #fyp',
                'generate tiktok-video @cav day in my life #vlog --likes 1.2M --comments 8412 --verified --liked',
            ],
            slashOptions: TIKTOK_VIDEO_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, TIKTOK_VIDEO_OPTIONS);
                const account = o.user ? await applyAccount(ctx, o.user, o.members?.user ?? null) : null;
                return sendGenerated(ctx, 'ttvideo', {
                    account, caption: o.caption ?? '', username: o.username?.trim().replace(/^@+/, '') ?? '', sound: o.sound ?? '',
                    likes: o.likes ?? '', comments: o.comments ?? '', saves: o.saves ?? '', shares: o.shares ?? '',
                    verified: Boolean(o.verified), liked: Boolean(o.liked), saved: Boolean(o.saved), following: Boolean(o.following),
                    tab: o.tab ?? 'foryou', ext: { avatar: o.avatar, image: o.image },
                });
            },
        },
        'fake-telegram-chat': {
            name: 'fake-telegram-chat', aliases: ['telegram-chat', 'telegram-convo', 'fake-telegram-convo', 'telegram-dm', 'telegram-message', 'fake-telegram-message', 'tgchat', 'tgdm'], module: 'Fun', dmSafe: true,
            description: 'A fake Telegram conversation, text bar included',
            usage: 'generate fake-telegram-chat [messages] [user] [--name "..."] [--status online] [--accent blue] [--keyboard] [--draft "..."] [--unread] [--frame bubbles] [--time 19:26] [--pill]',
            examples: [
                'generate fake-telegram-chat',
                'generate telegram-chat @cav yo | >what | did you see it | >^yeah just now --status online',
                'generate telegram-convo "# Today | you up? | >yeah (01:12)" --name Mason --keyboard --draft "one sec"',
            ],
            slashOptions: TG_CHAT_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, TG_CHAT_OPTIONS);
                parseTelegramChat(o.messages);
                // The chat itself is free. Bubble colours, the keyboard and a typed draft are Premium extras.
                if (o.keyboard || o.draft?.trim() || (o.accent && o.accent !== 'purple'))
                    await needExtra(ctx, 'telegram.extras');
                return sendGenerated(ctx, 'tgchat', {
                    ...await telegramBase(ctx, o), messages: o.messages ?? '', status: o.status?.trim() ?? '', accent: o.accent ?? 'purple',
                    keyboard: Boolean(o.keyboard), draft: o.draft ?? '', unread: Boolean(o.unread), frame: o.frame ?? 'full',
                });
            },
        },
        'fake-telegram-chats': {
            name: 'fake-telegram-chats', aliases: ['telegram-chats', 'telegram-inbox', 'fake-telegram-inbox', 'telegram-list', 'tgchats', 'tginbox'], module: 'Fun', dmSafe: true,
            description: 'A fake Telegram chat list (the Chats tab)',
            usage: 'generate fake-telegram-chats [chats] [user] [--name "..."] [--player "Song — Artist"] [--time 19:26] [--pill]',
            examples: [
                'generate fake-telegram-chats',
                'generate telegram-chats "Mason: you coming? (2) | Ava: see you then (read) | the boys: who has the aux (14) (muted) | Telegram: New login (verified)"',
            ],
            slashOptions: TG_CHATS_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, TG_CHATS_OPTIONS);
                parseTelegramChats(o.chats);
                return sendGenerated(ctx, 'tgchats', { ...await telegramBase(ctx, o), chats: o.chats ?? '', player: o.player ?? '' });
            },
        },
        'fake-telegram-channel': {
            name: 'fake-telegram-channel', aliases: ['telegram-channel', 'telegram-post', 'fake-telegram-post', 'tgchannel', 'tgpost'], module: 'Fun', dmSafe: true,
            description: 'A fake Telegram channel with its posts',
            usage: 'generate fake-telegram-channel [posts] [user] [--name "..."] [--subscribers 3] [--role subscriber|visitor] [--author "..."] [--player "..."] [--time 19:26] [--pill]',
            examples: [
                'generate fake-telegram-channel',
                'generate telegram-channel "# September 23 | # Channel created | first post (10) | big update tomorrow (1.2K)" --name "hesis feed" --subscribers 3',
            ],
            slashOptions: TG_CHANNEL_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, TG_CHANNEL_OPTIONS);
                parseTelegramPosts(o.posts);
                return sendGenerated(ctx, 'tgchannel', {
                    ...await telegramBase(ctx, o), posts: o.posts ?? '', subscribers: o.subscribers?.trim() ?? '', role: o.role ?? 'admin',
                    author: o.author?.trim() ?? '', player: o.player ?? '',
                });
            },
        },
        'fake-telegram-profile': {
            name: 'fake-telegram-profile', aliases: ['telegram-profile', 'telegram-channel-profile', 'fake-telegram-channel-profile', 'tgprofile'], module: 'Fun', dmSafe: true,
            description: 'A fake Telegram profile page: a person or a channel',
            usage: 'generate fake-telegram-profile [name] [user] [--type channel] [--header photo] [--status online] [--link @name] [--description "..."] [--subscribers 3] [--admins 1] [--visitor] [--phone "..."] [--time 19:26] [--pill]',
            examples: [
                'generate fake-telegram-profile @cav --status online --description "building things"',
                'generate telegram-channel-profile "hesis feed" --type channel --subscribers 3 --link t.me/hesisfeed --description "updates and drops"',
                'generate telegram-profile @cav --header photo',
            ],
            slashOptions: TG_PROFILE_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, TG_PROFILE_OPTIONS);
                // With nobody picked and no name, it is your own profile.
                const base = await telegramBase(ctx, o.user || o.name ? o : { ...o, user: ctx.author, members: { user: ctx.member ?? null } });
                return sendGenerated(ctx, 'tgprofile', {
                    ...base, type: o.type ?? 'user', header: o.header ?? 'avatar', status: o.status?.trim() ?? '', link: o.link?.trim() ?? '',
                    description: o.description ?? '', subscribers: o.subscribers?.trim() ?? '', admins: o.admins?.trim() ?? '', visitor: Boolean(o.visitor), phone: o.phone?.trim() ?? '',
                });
            },
        },
        'fake-telegram-calls': {
            name: 'fake-telegram-calls', aliases: ['telegram-calls', 'telegram-call-history', 'fake-telegram-call-history', 'tgcalls'], module: 'Fun', dmSafe: true,
            description: 'A fake Telegram call history (the Calls tab)',
            usage: 'generate fake-telegram-calls [calls] [user] [--name "..."] [--time 19:26] [--pill]',
            examples: [
                'generate fake-telegram-calls',
                'generate telegram-calls "Mason: outgoing 2 min | Ava: missed | Kai: incoming 14 sec (video) | Mum: missed (Mon)"',
            ],
            slashOptions: TG_CALLS_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, TG_CALLS_OPTIONS);
                parseTelegramCalls(o.calls);
                return sendGenerated(ctx, 'tgcalls', { ...await telegramBase(ctx, o), calls: o.calls ?? '' });
            },
        },
        'fake-report': {
            name: 'fake-report', aliases: ['report', 'discord-report', 'fakereport', 'violation', 'tos', 'rules'], module: 'Fun', dmSafe: true,
            description: 'Discord rules-violation notice',
            usage: 'generate fake-report [message] [user] [--reason Spam] [--time "1:33 PM"] [--until "Nov 14, 2026"] [--tag HOF] [--theme light]',
            examples: [
                'generate fake-report test',
                'generate fake-report @cav ur so bad --reason Harassment',
                'generate fake-report hi --reason "Hateful conduct" --until "Dec 1, 2026" --tag HOF --theme light',
            ],
            slashOptions: REPORT_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, REPORT_OPTIONS);
                const user = o.user ?? ctx.author;
                const account = await reportAccount(ctx, user, o.user ? (o.members?.user ?? null) : (ctx.member ?? null));
                return sendGenerated(ctx, 'report', {
                    account, message: o.message?.trim() || 'test', reason: o.reason?.trim() || '', time: o.time?.trim() || '',
                    until: o.until?.trim() || '', status_until: o.status_until?.trim() || '', theme: o.theme ?? 'dark',
                    ext: o.tag ? { tag: o.tag.trim().slice(0, 4) } : {},
                });
            },
        },
        'fake-member-list': {
            name: 'fake-member-list', aliases: ['member-list', 'memberlist', 'user-list', 'userlist', 'members', 'ml'], module: 'Fun', dmSafe: true,
            description: 'Discord member list',
            usage: 'generate fake-member-list [@a @b @c …] [--status online|idle|dnd|offline|streaming] [--statuses "online idle dnd"] [--header] [--theme light]',
            examples: [
                'generate fake-member-list @hesis @rival',
                'generate member-list @a @b @c --status online --header',
                'generate member-list @a @b --statuses "dnd idle" --theme amoled',
            ],
            slashOptions: MEMBER_LIST_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, MEMBER_LIST_OPTIONS);
                const people = await memberListPeople(ctx, o.users);
                const one = o.statuses ? parseStatuses(o.statuses) : [];
                people.forEach((p, i) => { p.status = one[i] ?? null; });
                return sendGenerated(ctx, 'memberlist', {
                    people, status: o.status ?? 'real', statusText: o.statuses || undefined, header: Boolean(o.header), theme: o.theme ?? 'dark', roleColours: true,
                });
            },
        },
        'fake-user': {
            name: 'fake-user', aliases: ['fake-discord-user', 'discord-user', 'fakeuser', 'user-row', 'nameplate', 'fake-nameplate'], module: 'Fun', dmSafe: true,
            description: 'Someone\'s row in the member list: nameplate, name style, tag and status',
            usage: 'generate fake-user [user] [status text] [--name ..] [--status dnd] [--activity playing] [--tag VIP] [--name-font vampyre --name-color "#d4574e #e0a070"] [--background "#7928ca #ff0080"]',
            examples: [
                'generate fake-user @cav',
                'generate fake-user @cav Dont change for no one --activity playing --status dnd',
                'generate fake-user --name Spooky --tag VIP --name-font vampyre --name-color "#d4574e #e0a070"',
                'generate fake-user @cav --background "#2a2638 #5b4a86" --tag none',
            ],
            slashOptions: FAKE_USER_OPTIONS,
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, FAKE_USER_OPTIONS);
                const picked = o.user ?? ctx.author;
                await assertMediaConsent(ctx, picked);
                const user = await picked.fetch(true).catch(() => picked);
                const member = ctx.guild ? await ctx.guild.members.fetch(user.id).catch(() => null) : null;
                const [raw, presence] = await Promise.all([
                    ctx.client.rest.get(`/users/${user.id}`).catch(() => null),
                    member ? memberPresence(ctx.guild, user.id).catch(() => null) : null,
                ]);
                const over = {};
                if (o.name?.trim())
                    over.name = o.name.trim();
                if (o.name_font || o.name_effect || o.name_color)
                    over.style = nameStyleFrom(o);
                if (o.tag?.trim()) {
                    const text = o.tag.trim();
                    if (/^(none|off|no)$/i.test(text))
                        over.tag = null;
                    else if ([...text].length > 4)
                        throw new UsageError('A server tag is 4 letters at most.', 'Example: `--tag VIP`, or `--tag none` for no tag.');
                    else
                        over.tag = { tag: text, badgeUrl: serverTagOf(raw ?? user)?.badgeUrl ?? null };
                }
                if (o.text?.trim() || o.activity) {
                    const kind = o.activity && o.activity !== 'none' ? ACTIVITY_KINDS[o.activity] ?? null : null;
                    const text = o.text?.trim() ?? '';
                    over.line = text || kind != null ? { kind, emoji: null, text } : null;
                }
                if (o.background?.trim())
                    over.background = colourSpecFrom(o.background, 'background');
                const real = presence?.activities?.some((a) => Number(a.type) === 1) ? 'streaming' : presence?.status && presence.status !== 'invisible' ? presence.status : 'offline';
                const status = o.status && o.status !== 'real' ? o.status : member ? real : 'online';
                const png = await withRenderSlot(() => drawUserHeader({ user, raw, member, status, presence, over }));
                return ctx.send(generatedCard(png, 'user.png', null));
            },
        },
        'fake-vc': {
            name: 'fake-vc', aliases: ['fake-discord-vc', 'discord-vc', 'vc', 'fakevc', 'voice', 'fake-voice', 'fake-call', 'call'], module: 'Fun', dmSafe: true,
            description: 'A voice channel with whoever you name in it: desktop, phone or channel list',
            usage: 'generate fake-vc [@a @b @c …] [--channel General] [--view desktop|mobile|list] [--muted "1 3"] [--deafened 2] [--speaking 1] [--time 01:30]',
            examples: [
                'generate fake-vc @hesis @cosmin',
                'generate fake-vc @a @b @c --channel "music 24/7" --view mobile --time 01:30',
                'generate vc @a @b --view list --time 0:14 --deafened 1',
                'generate vc @a @b @c @d --muted "1 3" --speaking 2',
            ],
            slashOptions: FAKE_VC_OPTIONS,
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, FAKE_VC_OPTIONS);
                const view = ['desktop', 'mobile', 'list'].includes(o.view) ? o.view : 'desktop';
                const found = await memberListPeople(ctx, o.users);
                if (found.length > VC_MAX[view])
                    throw new UsageError(`That view fits ${VC_MAX[view]} people at most.`, `You named ${found.length}.`);
                const time = o.time?.trim() ?? '';
                if (time && !/^\d{1,2}:[0-5]\d(:[0-5]\d)?$/.test(time))
                    throw new UsageError('The time has to look like 01:30 or 0:14.');
                const muted = o.muted ? positions(o.muted, found.length, 'muted') : null;
                const deafened = o.deafened ? positions(o.deafened, found.length, 'deafened') : null;
                const speaking = positions(o.speaking, found.length, 'speaking');
                const people = found.map((p, i) => {
                    // Their real microphone and headphones when they are in a call here and nothing was said about them.
                    const voice = ctx.guild?.voiceStates?.cache?.get(p.id) ?? null;
                    const user = ctx.client.users.cache.get(p.id) ?? null;
                    return {
                        name: p.name, avatar: p.avatar, tag: serverTagOf(user),
                        muted: muted ? muted.has(i) : Boolean(voice?.channelId && (voice.selfMute || voice.serverMute)),
                        deafened: deafened ? deafened.has(i) : Boolean(voice?.channelId && (voice.selfDeaf || voice.serverDeaf)),
                        speaking: speaking.has(i),
                    };
                });
                const channel = o.channel?.trim() || ctx.member?.voice?.channel?.name || 'General';
                const png = await withRenderSlot(() => renderFakeVc({ view, channel: channel.slice(0, 40), people, time: view === 'mobile' ? time : '', timer: view === 'list' ? time : '' }));
                return ctx.send(generatedCard(png, 'voice.png', null));
            },
        },
        'fake-discord-server': {
            name: 'fake-discord-server', aliases: ['server', 'discord-server', 'fakeserver', 'guild', 'fake-invite', 'invite-card'], module: 'Fun', dmSafe: true,
            description: 'Server profile or invite, mobile or desktop',
            usage: 'generate fake-discord-server [invite] [--view mobile-profile|mobile-invite|desktop-invite|desktop-profile] [--name ..] [--members 61k] [--online 15.8k] [--boosts 57] [--badge verified] [--member] [--time 13:41]',
            examples: [
                'generate fake-discord-server',
                'generate server discord.gg/rivalbot --view mobile-invite',
                'generate server --view desktop-invite --members 1.2m --online 300k --badge partnered',
            ],
            slashOptions: SERVER_OPTIONS.filter((o) => !o.typedOnly),
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, SERVER_OPTIONS);
                const server = await loadServer(ctx, o.invite?.trim() || null);
                const count = (raw, what) => {
                    if (raw == null || String(raw).trim() === '')
                        return undefined;
                    const n = parseCount(raw);
                    if (n === null)
                        throw new UsageError(`The ${what} has to be a number, like 61k.`);
                    return n;
                };
                return sendGenerated(ctx, 'server', {
                    server, view: o.view ?? 'mobile-profile', name: o.name?.trim() || undefined, description: o.description ?? undefined,
                    members: count(o.member_count, 'member count'), online: count(o.online, 'online count'), boosts: count(o.boosts, 'boost count'),
                    badge: o.badge, member: o.member, time: o.time, inviter: inviterOf(ctx.author, ctx.member && typeof ctx.member.displayAvatarURL === 'function' ? ctx.member : null),
                });
            },
        },
        'fake-ship': {
            name: 'fake-ship', aliases: ['ship'], module: 'Fun', dmSafe: true,
            description: 'Fake a ship percentage between two people',
            usage: 'generate fake-ship <a> <b>',
            execute: async (ctx) => {
                const a = ctx.args[0];
                const b = ctx.args[1];
                if (!a || !b)
                    throw new UsageError('Give two names.');
                return sendGenerated(ctx, 'ship', { a, b });
            },
        },
        wanted: {
            name: 'wanted', aliases: ['wanted-poster', 'poster'], module: 'Fun', dmSafe: true, premium: true,
            description: 'Premium: a wanted poster of someone, with a reward',
            usage: 'generate wanted [user] [what for] [--reward 50000]',
            examples: ['generate wanted @cav', 'generate wanted @cav stealing the last slice --reward 250000'],
            slashOptions: WANTED_OPTIONS,
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, WANTED_OPTIONS);
                const reward = readReward(o.reward);
                return sendCard(ctx, o, 'wanted', (subject) => drawWanted(subject, { reward, crime: (o.crime ?? '').slice(0, 120) }));
            },
        },
        'trading-card': {
            name: 'trading-card', aliases: ['tradingcard', 'tcg', 'membercard'], module: 'Fun', dmSafe: true, premium: true,
            description: 'Premium: a collectable card of someone, rarer the older their account',
            usage: 'generate trading-card [user]',
            examples: ['generate trading-card', 'generate trading-card @cav'],
            slashOptions: CARD_OPTIONS,
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => sendCard(ctx, await readCommandOptions(ctx, CARD_OPTIONS), 'trading-card', (subject) => drawTradingCard(subject)),
        },
        award: {
            name: 'award', aliases: ['certificate', 'cert'], module: 'Fun', dmSafe: true, premium: true,
            description: 'Premium: a certificate for whatever you say someone earned',
            usage: 'generate award <what for> [user] [--from "the mods"]',
            examples: ['generate award Most messages at 4am @cav', 'generate award Best mod --from "the whole server"'],
            slashOptions: AWARD_OPTIONS,
            cooldown: IMAGE_COOLDOWN,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, AWARD_OPTIONS);
                if (!o.title?.trim())
                    throw new UsageError('Say what the award is for.', 'Example: `/generate award title: Most messages at 4am`');
                const from = (o.from ?? '').trim().slice(0, 40) || (ctx.member?.displayName ?? ctx.author.globalName ?? ctx.author.username);
                return sendCard(ctx, o, 'award', (subject) => drawAward(subject, { title: o.title.trim().slice(0, 120), from }));
            },
        },
        'fake-achievement': {
            name: 'fake-achievement', aliases: ['achievement', 'minecraft'], module: 'Fun', dmSafe: true,
            description: 'A fake Minecraft achievement',
            usage: 'generate fake-achievement <text>',
            execute: async (ctx) => {
                const text = ctx.rest();
                if (!text)
                    throw new UsageError('What did they achieve?');
                return sendGenerated(ctx, 'achievement', { text });
            },
        },
    },
});
