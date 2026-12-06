/**
 * Slash commands, generated from the same tree the prefix parser uses.
 *
 * There is one command list in this bot. `,vc lock` and `/vc lock` resolve to
 * the same node and run the same function — nothing is written twice, so the
 * two can never drift apart.
 *
 * Discord imposes limits the prefix parser never had to care about:
 *
 *   - 100 top-level commands per application
 *   - 25 subcommands per command, and 25 subcommands per group
 *   - exactly 3 levels: command → group → subcommand
 *   - names must be lowercase, 1-32 chars, no spaces
 *
 * Anything that breaks those is skipped and logged loudly at boot rather than
 * failing the whole registration, which is what Discord does if you send it a
 * malformed payload: it rejects the entire list, not the bad entry.
 */
import { ApplicationCommandOptionType, MessageFlags, Routes, } from 'discord.js';
import { Context } from './command.js';
import { slashOptionsFor } from './options.js';
import { isDMSafe, runPipeline } from './middleware.js';
import { sendConfigHint } from './confighint.js';
import { mayUseBounty, gateText } from './gate.js';
import { getGuildConfig, getUserConfig } from '../db/index.js';
import { reportError } from '../events/messageCreate.js';
import { logger } from './logger.js';
import { contextMenuPayload } from './contextmenu.js';
/**
 * Where a command can be used.
 *
 * `integration_types` 0 = installed to a server, 1 = installed to an account.
 * `contexts` 0 = in a server, 1 = in the bot's DMs, 2 = in any other DM.
 *
 * Most commands need a server: they read roles, channels or settings, and have
 * nothing to act on in a DM. Those stay server-only. Commands marked dmSafe
 * are offered everywhere, which is what makes them show up when the app is
 * added to an account rather than a server.
 */
function installTargets(command) {
    return command.dmSafe
        ? { integration_types: [0, 1], contexts: [0, 1, 2] }
        : { integration_types: [0], contexts: [0] };
}
/**
 * How every command gets onto the slash menu.
 *
 * Discord allows 100 top-level slash commands per application, 25 children per
 * command (or per group), 3 levels (command > group > subcommand) and 8000
 * characters of definition per top-level command. The old builder spent one of
 * the 100 slots on every root and silently dropped whatever did not fit, so most
 * commands (lookups, warn, unban, lock, voicemaster, qr, math...) were prefix-only,
 * and any root with more than 25 children lost everything past the 25th.
 *
 * Now nothing is dropped for being big or for lack of a slot:
 *   1. Every runnable command gets a route. Only developer-only and hidden ones are skipped.
 *   2. A root too large for one command (over 25 children or 8000 chars) is split into
 *      several top-level commands named for what they hold (SPLITS): `/text-style`,
 *      `/text-cipher`, `/math-stats`... Letter ranges are only the fallback for a root
 *      that has no entry in SPLITS.
 *   3. Small commands share a named page (PAGES): `/community`, `/social`,
 *      `/calculators`, `/mod`..., so they stop costing a whole slot each.
 *   4. ESSENTIAL roots, the fake-generation commands and anything with groups of its
 *      own keep a top-level slot.
 * A route table maps (top-level, group, subcommand) back to the real command path, so
 * the prefix side is untouched and `,warn` and `/mod warn` run the same function.
 */
const ESSENTIAL = [
    'verification', 'voicemaster', 'voice', 'ticket', 'giveaway', 'antinuke', 'honeypot',
    'log', 'welcome', 'goodbye', 'starboard', 'leveling', 'rank', 'counting',
    'embed', 'commands', 'help', 'purge', 'ban', 'kick', 'timeout', 'warn', 'unban',
    'role', 'music', 'play', 'feed', 'economy', 'fun', 'media', 'quote', 'games',
    'generate', 'reactionrole', 'sticky', 'invites', 'settings',
    'lookup', 'bio', 'ai', 'lastfm', 'userinfo', 'serverinfo', 'avatar', 'bot',
    // Big or popular commands that used to be buried in a catch-all page (`/util-i-w`, `/eco`...).
    // They have their own slash command so the name says what it does.
    'antiraid', 'boosterrole', 'vanity', 'finance', 'dnd', 'earn', 'gamble', 'items',
    'invite', 'translate', 'search', 'premium',
    // /customise namestyle, and /customise profile (the typed `,botprofile`), in what was /botprofile's slot.
    'customise',
    // /stats server, /stats user, /stats voice, /stats messages (hesis, 2026-11-27: out of /community). This is the 100th slot.
    'stats',
    // Used to sit on `/everyday`, `/chat-tools`, `/funstuff`, `/lookups` and `/discord`. Each is
    // now a slash command named exactly what it does.
    'ping', 'remind', 'tools', 'say', 'snipe', 'tag', 'confess',
    'roblox', 'discord', 'info', 'emoji',
    // New families: each keeps its own name (`/website download`, not `/lookups website download`).
    'website', 'trivia', 'pro',
    // Auto-posting: /pfps channel, /banners channel, /username drop.
    'pfps', 'banners', 'username',
    // /poll create, /poll config, /poll end.
    'poll',
    // /cinema start, /cinema pause... (2026-12-03). Its slot came from /servericon, which is /server icon now.
    'cinema',
    // Roblox verification like RoWifi (2026-12-04): /verify and /update. Their slots came from /changelog (now
    // /info changelog) and /websecurity (now /tools websecurity); typed, both are unchanged.
    'verify', 'update',
];

/**
 * Subcommands that get a top-level slash command of their own, under a plain one-word name:
 * `bot info` is `/botinfo`, `tools screenshot` is `/screenshot`. The typed command is untouched.
 */
const OWN_NAME = {
    'bot info': 'botinfo',
    // `tools screenshot` gave up `/screenshot` to make room for `/poll`; it is still `/tools screenshot`.
};
/**
 * Commands shown as a subcommand of another slash command, where the name reads naturally:
 * `/server stats`, `/settings prefix`, `/settings alias add`, `/discord banner`.
 * `move: true` also takes the command off the top level (it would otherwise cost a slot);
 * without it the command keeps its own slot too. The typed command is unchanged either way.
 */
const UNDER = [
    { src: 'stats server', top: 'server', name: 'stats' },
    { src: 'prefix', top: 'settings', name: 'prefix', move: true },
    { src: 'embedcolor', top: 'settings', name: 'embedcolor', move: true },
    { src: 'afk', top: 'settings', name: 'afk', move: true },
    { src: 'alias', top: 'settings', name: 'alias', move: true },
    { src: 'banner', top: 'discord', name: 'banner', move: true },
    { src: 'botprofile', top: 'customise', name: 'profile', move: true },
    // At Discord's 100 slash commands: applications live inside /ticket (`,apply` when typed).
    { src: 'apply', top: 'ticket', name: 'apply', move: true },
    // Ping on join sits with the other new-member messages (`,pingonjoin` when typed).
    { src: 'pingonjoin', top: 'welcome', name: 'pingonjoin', move: true },
    // Role guard guards against the same people antinuke does (`,roleguard` when typed).
    { src: 'roleguard', top: 'antinuke', name: 'roleguard', move: true },
    // 2026-11-27's new commands, placed under commands that have room so none costs a slot (bounty is at 100).
    // Typed, each is its own command (`,access`, `,myban`, `,aura`...).
    { src: 'access', top: 'tools', name: 'access', move: true },
    { src: 'revokefiles', top: 'tools', name: 'revokefiles', move: true },
    { src: 'talk', top: 'tools', name: 'talk', move: true },
    { src: 'myban', top: 'ban', name: 'myban', move: true },
    { src: 'ownership', top: 'antinuke', name: 'ownership', move: true },
    { src: 'antinsfw', top: 'server', name: 'antinsfw', move: true },
    { src: 'dropdownrole', top: 'reactionrole', name: 'dropdown', move: true },
    { src: 'aura', top: 'fun', name: 'aura', move: true },
    { src: 'bitches', top: 'fun', name: 'bitches', move: true },
    { src: 'dih', top: 'fun', name: 'dih', move: true },
    { src: 'iq', top: 'fun', name: 'iq', move: true },
    { src: 'lean', top: 'fun', name: 'lean', move: true },
    { src: 'sports', top: 'feed', name: 'sports', move: true },
    // A subcommand can move too: `/bot` would otherwise become a command of its own again for this one and push bounty
    // to 101 (`bot info` is `/botinfo`). Typed it is `,bot clear`, `,bc`.
    { src: 'bot clear', top: 'purge', name: 'commands', move: true },
    // Gave its slot to /cinema (2026-12-03): `/server icon`, `/server icon banner`. Typed it is still `,servericon`.
    { src: 'servericon', top: 'server', name: 'icon', move: true },
    // Gave their slots to /verify and /update (2026-12-04).
    { src: 'changelog', top: 'info', name: 'changelog', move: true },
    { src: 'websecurity', top: 'tools', name: 'websecurity', move: true },
    // Roblox verification's setup and accounts, beside the Roblox lookups: /roblox binds rank, /roblox account view.
    { src: 'binds', top: 'roblox', name: 'binds', move: true },
    { src: 'account', top: 'roblox', name: 'account', move: true },
    // Deny lists and update-all (2026-12-04): /roblox denylist user, /roblox updateall.
    { src: 'denylist', top: 'roblox', name: 'denylist', move: true },
    { src: 'updateall', top: 'roblox', name: 'updateall', move: true },
    // ModMail (2026-12-05) sits with tickets: /ticket modmail reply. Typed it is `,modmail`, `,mm`.
    { src: 'modmail', top: 'ticket', name: 'modmail', move: true },
    // The colours in a picture (2026-12-05): /tools hex. Typed it is `,hex`.
    { src: 'hex', top: 'tools', name: 'hex', move: true },
    // TikTok reposting on or off (2026-12-05): /settings reposter. Typed it is `,reposter`.
    { src: 'reposter', top: 'settings', name: 'reposter', move: true },
    // Leaderboard boards in a channel (2026-12-05): /server boards. Typed it is `,boards`.
    { src: 'boards', top: 'server', name: 'boards', move: true },
];
/** Prefix-only: another slash command already does the job (`/emoji steal`). */
const NO_SLASH = new Set(['steal']);
const MAX_TOP_LEVEL = 100;
/** Shout before the cap is hit, not after registration silently truncates. */
const CROWDED = 90;
const MAX_CHILDREN = 25;
/** Discord rejects a command over 8000 characters; stay clear of the edge. */
const SIZE_BUDGET = 7800;
const NAME = /^[a-z0-9_-]{1,32}$/;

/**
 * Parents whose children are shown at the top level of the slash menu. Empty now: the generators stay
 * under `/generate` (`/generate fake-profile`, `/generate fake-message`...), as the typed form does.
 */
const FLATTEN = [];
/** Children that stay under their parent even though the parent is flattened. */
const KEEP_NESTED = new Set();
/**
 * Nested groups that become a top-level command of their own: `fun roleplay` has
 * ~60 actions, which is a command, not a subgroup of /fun.
 */
const LIFT = ['fun roleplay'];
/**
 * Roleplay actions that also get their own top-level command (`/hug @user`), on top of
 * their place in `/roleplay-*`. They are the first thing trimmed if the 100 cap ever bites.
 */
const FLAT_ROLEPLAY = [];
/** Slash names for the shared per-module category commands. */
const CATEGORY_NAMES = {
    Moderation: 'mod', Utility: 'utility', Lookups: 'lookups', Fun: 'funstuff',
    Aesthetic: 'aesthetic', Economy: 'eco', LastFM: 'fm', VoiceMaster: 'vc',
    Giveaways: 'giveaways', Tickets: 'tickets', Roleplay: 'rp',
};
/**
 * Readable names for roots too big for one slash command.
 *
 * A root over 25 children (or 8000 characters) has to be spread over several top-level
 * commands. Splitting by letter gave `/text-a-g`, `/math-l-p`, which tells nobody what is
 * inside. Each part here is named for what it does, and its description says so in the picker.
 * Anything not listed (a command added later) lands in `<root>-more`, never dropped.
 * Max 25 children per part; every part is re-checked against the size budget anyway.
 */
const SPLITS = {
    // Named groups instead of letter ranges (hesis, 2026-12-01: "don't put shi like a-j after fun, it looks weird").
    fun: [
        { group: 'jokes', name: 'fun', description: 'Jokes, puns, riddles, facts and shower thoughts',
            items: ['joke', 'dadjoke', 'pun', 'programmingjoke', 'christmasjoke', 'knockknock', 'riddle', 'oneliner', 'fact', 'uselessfact', 'shower', 'lifehack', 'excuse', 'conspiracy'] },
        { name: 'fun-party', description: 'Games with friends: truth or dare, would you rather, dice, picks and teams',
            items: ['truth', 'dare', 'neverhaveiever', 'wouldyourather', 'topic', 'rps', 'dice', 'choose', 'pick', 'teams', 'shuffle', 'coinstreak', 'guessnumber', 'dailychallenge', 'countdownfun', 'magic8', 'percent', 'rate', 'ship'] },
        { name: 'fun-meters', description: 'Meters, roasts, compliments and pickup lines',
            items: ['aura', 'bitches', 'dih', 'iq', 'lean', 'rizz', 'vibecheck', 'roast', 'compliment', 'pickupline', 'nickname'] },
        { name: 'fun-fortune', description: 'Fortunes, horoscopes, tarot, quotes and advice',
            items: ['fortune', 'horoscope', 'tarot', 'tarotspread', 'runes', 'numerology', 'iching', 'luckynumbers', 'advice', 'affirmation', 'quote', 'stoic', 'wisdom'] },
        { name: 'fun-names', description: 'Name and idea makers: bands, heroes, villains, planets, plots',
            items: ['bandname', 'fantasyname', 'planetname', 'superhero', 'villain', 'startup', 'plot', 'writingprompt'] },
    ],
    rate: [
        { group: 'praise', name: 'rate', description: 'Rate someone on something good: aura, rizz, drip, skill…',
            items: ['aura', 'based', 'brave', 'chad', 'cool', 'drip', 'funny', 'gamer', 'goofy', 'hero', 'luck', 'lucky', 'main', 'pookie', 'rizz', 'skill', 'smart', 'vibe', 'wholesome'] },
        { name: 'rate-roast', description: 'Rate someone on something less good: sus, cringe, npc, toxic…',
            items: ['chaos', 'clown', 'crazy', 'cringe', 'hungry', 'lazy', 'nerd', 'npc', 'simp', 'sleepy', 'sus', 'toxic', 'villain'] },
    ],
    roleplay: [
        { group: 'love', name: 'roleplay', description: 'Hugs, kisses, cuddles, pats and the rest',
            items: ['hug', 'kiss', 'cuddle', 'pat', 'peck', 'boop', 'blowkiss', 'blush', 'handhold', 'kabedon', 'lappillow', 'nom', 'tickle', 'feed', 'carry'] },
        { name: 'roleplay-fight', description: 'Slap, punch, bonk, bite and yeet',
            items: ['slap', 'punch', 'bonk', 'bite', 'kick', 'poke', 'shoot', 'yeet', 'tableflip'] },
        { name: 'roleplay-mood', description: 'How you feel: happy, cry, angry, smug, shrug…',
            items: ['happy', 'laugh', 'smile', 'cry', 'angry', 'pout', 'bored', 'confused', 'shocked', 'smug', 'shrug', 'facepalm', 'think', 'teehee', 'yawn', 'nope', 'baka', 'bleh'] },
        { name: 'roleplay-do', description: 'Wave, dance, clap, high five and more, and your roleplay stats',
            items: ['wave', 'dance', 'clap', 'highfive', 'handshake', 'thumbsup', 'salute', 'nod', 'wink', 'wag', 'nya', 'lurk', 'run', 'sip', 'stare', 'sleep', 'stats'] },
    ],
    generate: [
        { group: 'discord', name: 'generate', description: 'Make fake Discord messages, profiles, servers, quotes and more',
            items: ['fake-message', 'fake-convo', 'fake-profile', 'fake-user-switcher', 'fake-discord-apply', 'fake-imposter', 'fake-report', 'fake-member-list', 'fake-user', 'fake-vc', 'fake-discord-server', 'quote', 'fake-ship', 'fake-achievement', 'qr'] },
        { name: 'generate-social', description: 'Make fake X, TikTok, Telegram, YouTube and Roblox posts, profiles, chats and lists',
            items: ['fake-tweet', 'fake-twitter-profile', 'fake-tiktok-profile', 'fake-tiktok-messages', 'fake-tiktok-video', 'fake-telegram-chat', 'fake-telegram-chats', 'fake-telegram-channel', 'fake-telegram-profile', 'fake-telegram-calls', 'fake-youtube-video', 'fake-youtube-profile', 'fake-roblox-profile', 'fake-roblox-players', 'fake-roblox-chat', 'fake-roblox-switcher'] },
        { name: 'generate-cards', description: 'Make wanted posters, trading cards and awards',
            items: ['wanted', 'trading-card', 'award'] },
    ],
    log: [
        { group: 'setup', name: 'log', description: 'Set up logging: where it goes, pause, test, ignore channels',
            items: ['all', 'set', 'list', 'look', 'reset', 'pause', 'resume', 'test', 'ignore', 'unignore', 'mirror', 'split', 'webhook', 'webhooks'] },
        { name: 'log-events', description: 'Choose which events get logged: messages, members, roles, voice...',
            items: ['automod', 'avatars', 'boosts', 'bots', 'channels', 'emojis', 'images', 'invites', 'members', 'messages', 'moderation', 'nicknames', 'reactions', 'roles', 'server', 'threads', 'voice'] },
    ],
    date: [
        { group: 'calc', name: 'date', description: 'Date maths: add, subtract, age, days between, week numbers, time zones',
            items: ['add', 'subtract', 'diff', 'since', 'until', 'age', 'weekday', 'weeknumber', 'workdays', 'nextweekday', 'dayofyear', 'daysinmonth', 'quarter', 'leapyear', 'calendar', 'timestamps', 'convert', 'worldclock', 'dst'] },
        { name: 'date-fun', description: 'Date trivia: zodiac, moon phase, season, Easter, birthstone, generation',
            items: ['birthstone', 'chinesezodiac', 'easter', 'generation', 'julian', 'moonphase', 'season', 'zodiac'] },
    ],
    dev: [
        { name: 'dev-data', description: 'Developer data tools: JSON, CSV, YAML, XML, SQL, HTML, Markdown, CSS',
            items: ['csv2json', 'json', 'json2csv', 'json2yaml', 'jsonmin', 'jsonvalidate', 'xml2json', 'yaml2json', 'sql', 'html2md', 'md2html', 'htmlescape', 'htmlunescape', 'escapemd', 'lineendings', 'beautifycss', 'minifycss', 'asciitable', 'slug'] },
        { name: 'dev-hash', description: 'Developer hashes, encodings and IDs: base58, sha, hmac, JWT, ULID, nanoid',
            items: ['base32', 'base58', 'crc32', 'hmac', 'jwt', 'nanoid', 'randomhex', 'sha3', 'sha512', 'ulid'] },
        { name: 'dev-web', description: 'Developer web and system tools: HTTP, URLs, cron, chmod, semver, regex',
            items: ['httpheaders', 'httpstatus', 'mime', 'querystring', 'urlparse', 'useragent', 'ipcalc', 'chmod', 'errno', 'exitcode', 'cron', 'cronnext', 'epoch', 'gitignore', 'license', 'semver', 'regexexplain', 'bitwise', 'bytes'] },
        { name: 'dev-discord', description: 'Developer Discord helpers: snowflakes, permissions, intents, OAuth URLs',
            items: ['colorint', 'embedjson', 'intents', 'oauthurl', 'permcalc', 'permissions', 'snowflake', 'snowflakegen', 'timestamp'] },
    ],
    image: [
        { group: 'edit', name: 'image', description: 'Edit a picture: resize, crop, rotate, convert, compress, borders, shapes',
            items: ['resize', 'crop', 'pad', 'square', 'rotate', 'flip', 'mirror', 'zoom', 'upscale', 'compress', 'convert', 'jpeg', 'info', 'dominant', 'icon', 'banner', 'sticker', 'transparent', 'border', 'circle', 'roundcorners', 'shadow'] },
        { name: 'image-effects', description: 'Picture filters and effects: blur, sepia, pixelate, deepfry, vignette',
            items: ['ascii', 'blur', 'brightness', 'contrast', 'deepfry', 'duotone', 'edges', 'emboss', 'emojify', 'grayscale', 'hue', 'invert', 'noise', 'pixelate', 'posterize', 'rgbsplit', 'saturate', 'scanlines', 'sepia', 'sharpen', 'spotlight', 'threshold', 'tint', 'vignette', 'wave'] },
    ],
    math: [
        { group: 'basics', name: 'math', description: 'Everyday maths: percentages, fractions, rounding, roots, number bases',
            items: ['base', 'bin', 'decimal', 'hex', 'oct', 'percent', 'percentchange', 'percentof', 'ratio', 'fraction', 'simplify', 'round', 'rounddiv', 'pow', 'sqrt', 'cbrt', 'log', 'sum', 'product', 'minmax', 'scientific', 'roman', 'ordinal', 'gcd', 'lcm'] },
        { name: 'math-stats', description: 'Statistics and probability: average, median, std dev, dice, combinations',
            items: ['average', 'binomial', 'combination', 'correlation', 'dice', 'factorial', 'histogram', 'median', 'mode', 'normaldist', 'permutation', 'probability', 'random', 'stddev', 'variance', 'zscore'] },
        { name: 'math-geometry', description: 'Geometry and algebra: area, volume, trig, slope, quadratic, matrices',
            items: ['area', 'circle', 'complex', 'degrees', 'distance', 'linear', 'matrix', 'midpoint', 'perimeter', 'pythagoras', 'quadratic', 'slope', 'solve', 'trig', 'volume'] },
        { name: 'math-numbers', description: 'Number theory: primes, fibonacci, collatz, pascal, perfect numbers',
            items: ['collatz', 'digitsum', 'fibonacci', 'isprime', 'magic', 'nextprime', 'palindromic', 'pascal', 'perfect', 'primefactors', 'primes', 'sequence', 'triangular'] },
    ],
    text: [
        { name: 'text-style', description: 'Fancy text: bold, cursive, bubble, zalgo, upside down, owoify, pirate',
            items: ['alternate', 'bold', 'braille', 'bubble', 'clap', 'cursive', 'doublestruck', 'emojify', 'gothic', 'mockcase', 'monospace', 'owoify', 'pirate', 'regional', 'smallcaps', 'spaced', 'spoiler', 'strike', 'typo', 'underline', 'unzalgo', 'upsidedown', 'vaporwave', 'zalgo'] },
        { name: 'text-format', description: 'Change case and clean up text: upper, snake, kebab, title, trim, sort',
            items: ['camel', 'capitalize', 'constant', 'dedupe', 'initials', 'kebab', 'lines', 'lorem', 'lower', 'pascal', 'repeat', 'reverse', 'reversewords', 'sentence', 'shuffle', 'slugify', 'snake', 'sortlines', 'stripemoji', 'swapcase', 'title', 'trim', 'truncate', 'upper', 'wrap'] },
        { name: 'text-cipher', description: 'Ciphers and encodings: morse, caesar, rot13, binary, NATO, hexdump',
            items: ['atbash', 'binarytext', 'caesar', 'charinfo', 'hexdump', 'leet', 'morse', 'nato', 'numbertowords', 'rot13', 'unicode', 'vigenere', 'wordstonumber'] },
        { name: 'text-analyze', description: 'Analyse text: word count, readability, extract emails/links, diff, regex',
            items: ['acronym', 'anagram', 'diff', 'extractemails', 'extractnumbers', 'extracturls', 'flesch', 'frequency', 'palindrome', 'readtime', 'regex', 'sentiment', 'syllables', 'tally', 'vowels', 'wordcount'] },
    ],
};
/**
 * Named pages for the small leftover commands that share a slash command.
 * These used to be `/util`, `/util-b-h`, `/util-i-w`, `/lookups-2`: split by letter and by
 * whether they work in DMs, so nothing about the name said what was inside.
 *
 * A page can only hold commands that agree on DM support (Discord sets that per top-level
 * command), so each page below lists only commands of one kind.
 * Commands not listed fall back to their module's page (`/mod`, ...).
 */
const PAGES = {
    community: {
        description: 'Server community: birthdays, boost messages, clownboard, confessions, counters, suggestions, swear jar, shops',
        commands: ['birthday', 'boostmsg', 'bumpreminder', 'clownboard', 'confessions', 'counters', 'inviterewards', 'leaderboard', 'suggest', 'suggestion', 'swear', 'shop'],
    },
    // One page, not two (`/calculators`, `/generators`): the spare slot keeps `/social` under Discord's 100.
    toolbox: {
        description: 'Converters and makers: units, colours, health, QR codes, secure passwords, fake test data',
        commands: ['color', 'health', 'unit', 'fake', 'password', 'qr'],
    },
    social: {
        description: 'Look up profiles: GitHub, Instagram, TikTok, X, Snapchat, Spotify, Fortnite',
        commands: ['fortnite', 'github', 'instagram', 'snapchat', 'spotify', 'tiktok', 'xuser'],
    },
    // Full at 25: a new moderation command needs another one moved out (confessions went to community).
    mod: {
        description: 'More moderation: ban and kick messages, pins, topics, webhooks, mute images and reactions, lock nicknames',
        commands: ['forcenick', 'imute', 'iunmute', 'picperms', 'pin', 'punishmessage', 'rmute', 'runmute', 'stripstaff', 'topic', 'unpin', 'webhook'],
    },
};
const PAGE_OF = new Map(Object.entries(PAGES).flatMap(([page, p]) => p.commands.map((c) => [c, page])));
/** The page a small command shares: its named page, else its module's default one. */
const pageNameFor = (node) => PAGE_OF.get(node.name)
    ?? (CATEGORY_NAMES[node.module ?? 'Utility'] ?? `more-${String(node.module ?? 'Utility').toLowerCase()}`);
/**
 * (top-level name / group / subcommand) -> the real command path it runs.
 * Filled by buildSlashCommands, read by the interaction handler.
 */
const ROUTES = new Map();
const routeKey = (top, group, sub) => `${top}/${group ?? ''}/${sub ?? ''}`;
/** The real command path a slash invocation runs (used by the handler and by tests). */
export const slashRouteFor = (top, group, sub) => ROUTES.get(routeKey(top, group, sub));
/** The other way round: the words to type for a command path (['giveaway', 'config'] → "giveaway config"), or null. */
export function slashNameFor(words) {
    const want = words.join(' ');
    for (const [k, v] of ROUTES)
        if (v.join(' ') === want)
            return k.split('/').filter(Boolean).join(' ').replace(/ run$/, '');
    return null;
}

/** Discord requires a description; ours are already written for help output. */
const describe = (command) => command.description.slice(0, 100) || 'No description';
/**
 * Real named options, derived from the command's usage string.
 *
 * `timeout <user> <duration> [reason]` becomes three labelled boxes — user,
 * duration, reason — with the right picker on each, instead of one box called
 * "args" that expects you to already know the syntax.
 *
 * Option order is preserved, so the values can be flattened back into the same
 * argument array the prefix parser produces and both paths stay identical.
 */
const OPTION_TYPES = [
    // An upload box, so images can be attached to a slash command at all.
    [/^(image|file|attachment|banner|photo|picture|media)$/i, ApplicationCommandOptionType.Attachment],
    [/^(user|member|target|who)s?$/i, ApplicationCommandOptionType.User],
    [/^role$/i, ApplicationCommandOptionType.Role],
    [/^(#?channel|from_?channel|to_?channel)$/i, ApplicationCommandOptionType.Channel],
    [/^(amount|count|number|limit|seconds|kbps|winners|page|threshold|bitrate)$/i,
        ApplicationCommandOptionType.Integer],
];
/** Words that describe the value, used when the usage gives no better name. */
function optionType(name) {
    for (const [pattern, type] of OPTION_TYPES)
        if (pattern.test(name))
            return type;
    return ApplicationCommandOptionType.String;
}
/** Turns `<user>` / `[reason]` / `<#channel>` into a usable option name. */
function cleanName(raw) {
    return raw
        .replace(/^[<[]|[>\]]$/g, '')
        .split('|')[0]
        .replace(/[^a-z0-9_ -]/gi, '')
        .trim()
        .replace(/\s+/g, '_')
        .toLowerCase()
        .slice(0, 32);
}
/**
 * `slashAttachment: 'what it is for'` on a command whose options are guessed from its usage adds one optional
 * upload box named `image` at the end, read with ctx.attachment('image'). A typed command takes a picture by
 * attaching it to the message; before this, the slash forms of `/image …` and `/ai describe` had no way to be
 * given one at all (they edited your avatar, or refused).
 */
function withUpload(command, options) {
    if (!command.slashAttachment || options.length >= 25 || options.some((o) => o.type === ApplicationCommandOptionType.Attachment || o.name === 'image'))
        return options;
    return [...options, { type: ApplicationCommandOptionType.Attachment, name: 'image', description: String(command.slashAttachment).slice(0, 100), required: false }];
}
export function argsOption(command) {
    if (command.slashOptions)
        return guessedOrDeclared(command);
    return withUpload(command, guessedOrDeclared(command));
}
function guessedOrDeclared(command) {
    // A command that declares real options (choices, toggles, attachments) is
    // not guessed from its usage string. See core/options.js.
    if (command.slashOptions) {
        try {
            return slashOptionsFor(command.slashOptions);
        }
        catch (err) {
            // One bad spec must not stop every other slash command registering.
            logger.error({ err, command: command.name }, 'invalid slashOptions — registering this command without options');
            return [];
        }
    }
    const usage = command.usage;
    if (!usage) {
        // No documented arguments: offer one free-text box only if there is an
        // example suggesting it takes something.
        if (!command.examples?.length)
            return [];
        return [{
                type: ApplicationCommandOptionType.String,
                name: 'input',
                description: `Eg: ${command.examples[0]}`.slice(0, 100),
                required: false,
            }];
    }
    const tokens = [...usage.matchAll(/([<[])([^>\]]+)([>\]])/g)];
    if (!tokens.length)
        return [];
    const seen = new Set();
    const options = [];
    for (const [, open, body] of tokens) {
        let name = cleanName(body);
        if (!name || !NAME.test(name))
            name = 'value';
        // Discord rejects duplicate option names, which `<from> <to>` can produce.
        let unique = name;
        let n = 2;
        while (seen.has(unique))
            unique = `${name}${n++}`.slice(0, 32);
        seen.add(unique);
        // `<on|off>` is a yes/no question, so give Discord a real toggle rather
        // than a text box someone has to guess the wording for.
        const isToggle = /^(on\|off|off\|on|yes\|no|true\|false|enable\|disable)$/i.test(body.trim());
        options.push({
            type: isToggle ? ApplicationCommandOptionType.Boolean : optionType(name),
            name: isToggle ? 'enabled' : unique,
            description: (command.optionHints?.[isToggle ? 'enabled' : unique]
                ?? describeOption(unique, body)).slice(0, 100),
            required: open === '<',
        });
    }
    // Discord requires every required option before every optional one.
    return options.sort((a, b) => Number(Boolean(b.required)) - Number(Boolean(a.required)));
}
/** Plain-language hint under each box, since the name alone is often terse. */
function describeOption(name, raw) {
    const hints = {
        duration: 'How long, like 10m, 2h or 7d',
        reason: 'Why. Shown in the log and the DM',
        prize: 'What people are winning',
        winners: 'How many winners',
        hex: 'A colour like #B5BAC1',
        text: 'The text to use',
        amount: 'How many',
        user: 'Who this applies to',
        role: 'Which role',
        channel: 'Which channel',
    };
    const clean = raw.replace(/[<>[\]]/g, '').replace(/_/g, ' ');
    // Reads as an instruction rather than a placeholder.
    return hints[name] ?? `The ${clean}`;
}
/** Flattens whatever the user filled in back into a prefix-style line. */
/** A stand-in guild row for DMs, so nothing has to special-case its absence. */
function dmGuildDefaults() {
    return {
        id: 'dm', prefix: ',', embedColor: '272727', footerText: null, footerIconUrl: null,
        timestampStyle: 'relative', locale: 'en-GB', premiumUntil: null, blacklisted: false,
        blacklistReason: null, disabledModules: [], commandOverrides: {},
        joinedAt: new Date(), updatedAt: new Date(),
    };
}
function collectArgs(interaction) {
    const parts = [];
    for (const option of interaction.options.data.flatMap(flattenOption)) {
        // eslint-disable-next-line no-continue
        if (option.attachment)
            continue;
        if (typeof option.value === 'boolean') {
            parts.push(option.value ? 'on' : 'off');
            continue;
        }
        if (option.user)
            parts.push(`<@${option.user.id}>`);
        else if (option.role)
            parts.push(`<@&${option.role.id}>`);
        else if (option.channel)
            parts.push(`<#${option.channel.id}>`);
        else if (option.value !== undefined && option.value !== null)
            parts.push(String(option.value));
    }
    return parts.join(' ').trim();
}
function flattenOption(option) {
    // Subcommand and group wrappers carry the real options underneath.
    if (option.options?.length)
        return option.options.flatMap(flattenOption);
    return option.type === ApplicationCommandOptionType.Subcommand ||
        option.type === ApplicationCommandOptionType.SubcommandGroup
        ? []
        : [option];
}
/* ------------------------------------------------------------ packing */
/** Discord's own count: names, descriptions and choice text, recursively. */
const optSize = (o) => (o.name?.length ?? 0) + (o.description?.length ?? 0)
    + (o.choices ?? []).reduce((n, c) => n + String(c.name).length + String(c.value).length, 0)
    + (o.options ?? []).reduce((n, c) => n + optSize(c), 0);
/** Developer-only and hidden commands are the only ones kept off the slash menu. */
const isOff = (c) => Boolean(c.developerOnly || c.hidden);
/** Subcommands that an UNDER entry moved under another command, so their own parent leaves them out. */
const MOVED_KIDS = new WeakSet();
const visibleKids = (c, skip) => Object.values(c.subcommands ?? {})
    .filter((k) => !isOff(k) && NAME.test(k.name) && !skip?.has(k) && !MOVED_KIDS.has(k));
const leafOption = (node, name = node.name) => ({
    type: ApplicationCommandOptionType.Subcommand,
    name,
    description: describe(node),
    options: argsOption(node),
});
const chunked = (list, n) => {
    const out = [];
    for (let i = 0; i < list.length; i += n)
        out.push(list.slice(i, i + n));
    return out;
};
/**
 * The name added to an overflow part when a command has to be split and no theme in SPLITS covers it. It used to be
 * the letters it held (`fun-a-j`, `roleplay-t-y`), which hesis found weird (2026-12-01), so it is "more", then
 * "more2"…; the themes in SPLITS are how a split should be named, and this is only a fallback.
 */
let overflow = 0;
function rangeLabel(_names) {
    overflow += 1;
    return overflow === 1 ? 'more' : `more${overflow}`;
}
/**
 * One root as a list of items that can each be a child of a top-level command:
 * a Subcommand (leaf) or a SubcommandGroup. Every item remembers the real
 * command path behind each of its leaves.
 */
function itemsFor(root, words, skip) {
    const items = [];
    // Discord will not run a command that has subcommands, so its own action becomes `run`.
    if (root.execute && root.slashRun !== false && visibleKids(root, skip).length) {
        // `slashRunName` gives that action a better word than `run` (`/server stats view`).
        const runName = root.slashRunName ?? 'run';
        items.push({
            name: runName, option: leafOption(root, runName),
            routes: [{ group: null, sub: runName, words }],
        });
    }
    for (const child of visibleKids(root, skip)) {
        const cw = [...words, child.name];
        const kids = visibleKids(child);
        if (!kids.length) {
            if (!child.execute)
                continue;
            items.push({
                name: child.name, option: leafOption(child),
                routes: [{ group: null, sub: child.name, words: cw }],
            });
            continue;
        }
        // A child with children of its own becomes a group. A group holds 25, so a
        // bigger one is split by letters (`history`, `history-n-z`) rather than truncated.
        const leaves = [];
        if (child.execute && child.slashRun !== false)
            leaves.push({ node: child, name: child.slashRunName ?? 'run', words: cw });
        for (const k of kids) {
            leaves.push({ node: k, name: k.name, words: [...cw, k.name] });
            // Discord stops at three levels. A fourth (`feed youtube message view`) is exposed
            // beside its parent as `message-view`, so it still has a slash form.
            for (const deep of visibleKids(k)) {
                if (deep.execute && !visibleKids(deep).length) {
                    leaves.push({ node: deep, name: `${k.name}-${deep.name}`.slice(0, 32), words: [...cw, k.name, deep.name] });
                }
            }
        }
        chunked(leaves, MAX_CHILDREN).forEach((chunk, i) => {
            const gname = i === 0 ? child.name : `${child.name}-${rangeLabel(chunk.map((l) => l.name))}`.slice(0, 32);
            items.push({
                name: gname,
                group: true,
                option: {
                    type: ApplicationCommandOptionType.SubcommandGroup,
                    name: gname,
                    description: describe(child),
                    options: chunk.map((l) => leafOption(l.node, l.name)),
                },
                routes: chunk.map((l) => ({ group: gname, sub: l.name, words: l.words })),
            });
        });
    }
    return items;
}
/** Splits by the named themes in SPLITS, then re-splits any part still over a limit. */
function themedParts(rootName, description, items, themes, sizeOf) {
    const byName = new Map(items.map((i) => [i.name, i]));
    const claimed = new Set();
    const parts = [];
    for (const theme of themes) {
        const list = theme.items.map((n) => byName.get(n)).filter(Boolean);
        list.forEach((i) => claimed.add(i));
        if (list.length)
            parts.push({ name: theme.name, group: theme.group, description: theme.description, items: list });
    }
    // The root's own action (`run`) belongs with the first part.
    // (Only when no theme already holds an item called run: roleplay has a "run" action of its own.)
    const run = byName.get('run');
    if (run && parts.length && !claimed.has(run)) {
        parts[0].items.unshift(run);
        claimed.add(run);
    }
    // Commands added after this table was written: still reachable, just not themed yet.
    const rest = items.filter((i) => !claimed.has(i));
    if (rest.length)
        parts.push({ name: `${rootName}-more`, description: `${description} (more)`, items: rest });
    const out = [];
    for (const part of parts) {
        let cur = [];
        const chunks = [];
        for (const item of part.items) {
            if (cur.length && (cur.length >= MAX_CHILDREN || sizeOf([...cur, item]) > SIZE_BUDGET)) {
                chunks.push(cur);
                cur = [];
            }
            cur.push(item);
        }
        if (cur.length)
            chunks.push(cur);
        chunks.forEach((list, i) => out.push({
            name: i === 0 ? part.name : `${part.name}-${rangeLabel(list.map((x) => x.name))}`.slice(0, 32),
            group: i === 0 ? part.group : undefined,
            description: part.description,
            items: list,
        }));
    }
    return out;
}
/**
 * A root that had to be split (`/math`, `/math-stats`, `/math-geometry`…) costs one of the 100 top-level
 * slots per part. When every item is a plain subcommand and each part fits in a group (25), the parts
 * become subcommand groups of ONE top-level command instead: `/math stats median`, `/text style bold`.
 * That frees slots for new commands. Returns null when it does not fit, so the split is kept.
 */
function asGroups(rootName, description, parts) {
    if (parts.length < 2 || parts.length > MAX_CHILDREN || parts.some((p) => p.items.length > MAX_CHILDREN || p.items.some((i) => i.group)))
        return null;
    const used = new Set();
    const groups = parts.map((part) => {
        let g = part.name === rootName ? (part.group ?? 'main')
            : part.name.startsWith(`${rootName}-`) ? part.name.slice(rootName.length + 1) : part.name;
        g = g.replace(/[^a-z0-9_-]/g, '').slice(0, 32) || 'more';
        while (used.has(g))
            g = `${g}-2`.slice(0, 32);
        used.add(g);
        return {
            name: g, group: true,
            option: {
                type: ApplicationCommandOptionType.SubcommandGroup, name: g,
                description: String(part.description ?? `${description} (${g})`).slice(0, 100),
                options: part.items.map((i) => i.option),
            },
            routes: part.items.flatMap((i) => i.routes.map((r) => ({ group: g, sub: r.sub, words: r.words }))),
        };
    });
    const size = groups.reduce((n, i) => n + optSize(i.option), 0) + rootName.length + description.length + 40;
    return size <= SIZE_BUDGET ? [{ name: rootName, description, items: groups }] : null;
}
/** Splits items into top-level commands that each obey the 25 and 8000 limits. */
function partsFor(rootName, description, items) {
    const split = partsForSplit(rootName, description, items);
    return asGroups(rootName, description, split) ?? split;
}
function partsForSplit(rootName, description, items) {
    const sizeOf = (list) => list.reduce((n, i) => n + optSize(i.option), 0) + rootName.length + description.length + 40;
    if (items.length <= MAX_CHILDREN && sizeOf(items) <= SIZE_BUDGET)
        return [{ name: rootName, items }];
    if (SPLITS[rootName])
        return themedParts(rootName, description, items, SPLITS[rootName], sizeOf);
    const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name));
    const parts = [];
    let cur = [];
    for (const item of sorted) {
        if (cur.length && (cur.length >= MAX_CHILDREN || sizeOf([...cur, item]) > SIZE_BUDGET)) {
            parts.push(cur);
            cur = [];
        }
        cur.push(item);
    }
    if (cur.length)
        parts.push(cur);
    const used = new Set();
    return parts.map((list, i) => {
        let name = `${rootName}-${rangeLabel(list.map((x) => x.name))}`.slice(0, 32);
        if (used.has(name))
            name = `${rootName}-${i + 1}`.slice(0, 32);
        used.add(name);
        return { name, items: list };
    });
}
/** A command shown inside another slash command: a subcommand, or a group when it has children. */
function underItem(node, name, words) {
    const kids = visibleKids(node);
    if (!kids.length) {
        return node.execute
            ? { name, option: leafOption(node, name), routes: [{ group: null, sub: name, words }] }
            : null;
    }
    const inner = itemsFor(node, words);
    // Discord stops at three levels, so a command with groups of its own cannot sit inside another.
    if (!inner.length || inner.some((i) => i.group))
        return null;
    return {
        name, group: true,
        option: {
            type: ApplicationCommandOptionType.SubcommandGroup, name, description: describe(node),
            options: inner.map((i) => ({ ...i.option, type: ApplicationCommandOptionType.Subcommand })),
        },
        routes: inner.flatMap((i) => i.routes.map((r) => ({ group: name, sub: r.sub, words: r.words }))),
    };
}
/** Registers a finished top-level command's routes and returns its payload entry. */
function emit(top, description, items, targets) {
    for (const item of items) {
        for (const r of item.routes)
            ROUTES.set(routeKey(top, r.group, r.sub), r.words);
    }
    return { name: top, description: description.slice(0, 100), options: items.map((i) => i.option), ...targets };
}
export function buildSlashCommands(client) {
    ROUTES.clear();
    overflow = 0;
    const skipped = [];
    const registry = client.commands;
    const walk = (path) => {
        let node = registry.commands.get(path.split(' ')[0]);
        for (const word of path.split(' ').slice(1))
            node = node?.subcommands?.[word];
        return node;
    };
    // Nodes lifted out of their parent (fun roleplay), and the parents whose children are flattened.
    const lifted = new Set();
    const roots = [];
    for (const path of LIFT) {
        const node = walk(path);
        if (!node) {
            skipped.push(`lift: "${path}" was not found`);
            continue;
        }
        lifted.add(node);
        roots.push({ node, words: path.split(' '), lifted: true });
    }
    for (const root of registry.commands.values())
        roots.push({ node: root, words: [root.name], lifted: false });
    const movedRoots = new Set(UNDER.filter((u) => u.move && !u.src.includes(' ')).map((u) => walk(u.src)).filter(Boolean));
    for (const u of UNDER) {
        const node = u.move && u.src.includes(' ') ? walk(u.src) : null;
        if (node)
            MOVED_KIDS.add(node);
    }
    const standalone = [];
    const category = new Map();
    const pageModule = new Map();
    const stand = (entry) => standalone.push(entry);
    // Subcommands that get a one-word slash command of their own (`/botinfo`, `/screenshot`).
    const owned = new Set();
    for (const [path, name] of Object.entries(OWN_NAME)) {
        const node = walk(path);
        if (!node || isOff(node) || !node.execute || !NAME.test(name)) {
            skipped.push(`own name: \"${path}\" could not become /${name}`);
            continue;
        }
        owned.add(node);
        ROUTES.set(routeKey(name, null, null), path.split(' '));
        stand({ name, description: describe(node), options: argsOption(node), priority: 0, ...installTargets(node) });
    }
    for (const { node, words, lifted: wasLifted } of roots) {
        if (isOff(node) || !NAME.test(node.name))
            continue;
        // Shown inside another slash command, or deliberately prefix-only.
        if (movedRoots.has(node) || NO_SLASH.has(node.name))
            continue;
        const targets = installTargets(node);
        // FLATTEN: each child of this root becomes a top-level command of its own.
        // A child whose name is already a command (`/qr`, `/quote`) stays under the root.
        if (FLATTEN.includes(words.join(' '))) {
            const stays = [];
            for (const child of visibleKids(node)) {
                const flat = child.execute && !Object.keys(child.subcommands ?? {}).length
                    && !KEEP_NESTED.has(`${words.join(' ')} ${child.name}`)
                    && !(registry.commands.has(child.name) && child.name !== node.name);
                if (!flat) {
                    stays.push(child);
                    continue;
                }
                ROUTES.set(routeKey(child.name, null, null), [...words, child.name]);
                stand({
                    name: child.name, description: describe(child), options: argsOption(child),
                    priority: 1, ...installTargets(child),
                });
            }
            if (stays.length) {
                const kept = itemsFor({ ...node, subcommands: Object.fromEntries(stays.map((c) => [c.name, c])) }, words);
                stand({ ...emit(node.name, describe(node), kept, targets), priority: 1 });
            }
            else if (node.execute) {
                ROUTES.set(routeKey(node.name, null, null), words);
                stand({ name: node.name, description: describe(node), options: argsOption(node), priority: 1, ...targets });
            }
            continue;
        }
        const children = visibleKids(node, lifted);
        // A root whose only slash-worthy children now have their own command (`bot` -> `/botinfo`)
        // would just be an empty shell taking a slot.
        if (children.length && !node.execute && children.every((k) => owned.has(k)))
            continue;
        // Leaf command: no subcommands at all.
        if (!children.length) {
            if (!node.execute)
                continue;
            const unit = {
                kind: 'leaf', node, words, targets,
                item: {
                    name: node.name, option: leafOption(node),
                    routes: [{ group: null, sub: node.name, words }],
                },
            };
            if (ESSENTIAL.includes(node.name)) {
                ROUTES.set(routeKey(node.name, null, null), words);
                stand({ name: node.name, description: describe(node), options: argsOption(node), priority: 0, ...targets });
            }
            else {
                const key = `${pageNameFor(node)}|${Boolean(node.dmSafe)}`;
                pageModule.set(key, node.module ?? 'Utility');
                if (!category.has(key))
                    category.set(key, []);
                category.get(key).push(unit);
            }
            continue;
        }
        const items = itemsFor(node, words, lifted);
        // Commands shown inside this one (`/server stats`, `/settings prefix`, `/discord banner`).
        for (const u of UNDER) {
            if (u.top !== node.name || items.some((i) => i.name === u.name))
                continue;
            const from = walk(u.src);
            const item = from && !isOff(from) ? underItem(from, u.name, u.src.split(' ')) : null;
            if (item)
                items.push(item);
            else
                skipped.push(`under: \"${u.src}\" could not go inside /${u.top}`);
        }
        const hasGroups = items.some((i) => i.group);
        const parts = partsFor(node.name, describe(node), items);
        const mergeable = parts.length === 1 && !hasGroups && !parts[0].items.some((i) => i.group) && !ESSENTIAL.includes(node.name) && !wasLifted;
        if (mergeable) {
            const key = `${pageNameFor(node)}|${Boolean(node.dmSafe)}`;
            pageModule.set(key, node.module ?? 'Utility');
            if (!category.has(key))
                category.set(key, []);
            category.get(key).push({ kind: 'group', node, words, targets, items });
            continue;
        }
        parts.forEach((part) => {
            const top = part.name;
            stand({
                ...emit(top, part.description ?? (describe(node) + (parts.length > 1 ? ` (${rangeLabel(part.items.map((x) => x.name))})` : '')), part.items, targets),
                priority: ESSENTIAL.includes(node.name) ? 0 : 2,
            });
        });
    }
    // Popular roleplay actions, also reachable as `/hug`. Never shadows a real command.
    for (const node of lifted) {
        const base = LIFT.find((l) => walk(l) === node).split(' ');
        for (const name of FLAT_ROLEPLAY) {
            const child = node.subcommands?.[name];
            if (!child?.execute || isOff(child) || registry.commands.has(name) || standalone.some((e) => e.name === name))
                continue;
            ROUTES.set(routeKey(name, null, null), [...base, name]);
            stand({ name, description: describe(child), options: argsOption(child), priority: 4, ...installTargets(child) });
        }
    }
    // Named pages for the small leftovers: /community birthday set, /chat-tools tag add, /mod imute.
    const used = new Set(standalone.map((e) => e.name));
    for (const [key, units] of category) {
        const [pageName, dm] = key.split('|');
        const dmSafe = dm === 'true';
        const module = pageModule.get(key) ?? 'Utility';
        const named = PAGES[pageName];
        // The same module can have a page that works in DMs and one that is server-only, and
        // Discord needs them as two commands. The server-only one is named for that
        // (`/util-server`) instead of getting a bare number (`/util-2`).
        const bothWays = !named && category.has(`${pageName}|true`) && category.has(`${pageName}|false`);
        const base = (bothWays && !dmSafe ? `${pageName}-server` : pageName).slice(0, 32);
        const targets = dmSafe ? { integration_types: [0, 1], contexts: [0, 1, 2] } : { integration_types: [0], contexts: [0] };
        const entries = units
            .sort((a, b) => a.node.name.localeCompare(b.node.name))
            .map((u) => (u.kind === 'leaf'
            ? { name: u.node.name, option: u.item.option, routes: u.item.routes }
            : {
                name: u.node.name,
                option: {
                    type: ApplicationCommandOptionType.SubcommandGroup, name: u.node.name,
                    description: describe(u.node),
                    options: u.items.map((i) => ({ ...i.option, type: ApplicationCommandOptionType.Subcommand })),
                },
                // A merged group: each leaf of the original root now sits under the group.
                routes: u.items.flatMap((i) => i.routes.map((r) => ({ group: u.node.name, sub: r.sub, words: r.words }))),
            }));
        const sizeOf = (list) => list.reduce((n, i) => n + optSize(i.option), 0) + 80;
        let cur = [];
        const pages = [];
        for (const e of entries) {
            if (cur.length && (cur.length >= MAX_CHILDREN || sizeOf([...cur, e]) > SIZE_BUDGET)) {
                pages.push(cur);
                cur = [];
            }
            cur.push(e);
        }
        if (cur.length)
            pages.push(cur);
        pages.forEach((list, i) => {
            // A page that outgrows one command is named by the letters it holds (`community-a-l`), never a number.
            let name = pages.length === 1 ? base
                : `${base}-${rangeLabel(list.map((x) => x.name))}`.slice(0, 32);
            let n = 2;
            while (used.has(name))
                name = `${name}-${n++}`.slice(0, 32); // last resort only
            used.add(name);
            const blurb = named?.description ?? `${module} commands that ${dmSafe ? 'work anywhere' : 'need a server'} (${rangeLabel(list.map((x) => x.name))})`;
            stand({ ...emit(name, blurb, list, targets), priority: 3 });
        });
    }
    // Essentials first, then the flattened generators, then the rest.
    const rank = (e) => {
        const i = ESSENTIAL.indexOf(e.name);
        return i === -1 ? 1000 : i;
    };
    standalone.sort((a, b) => (a.priority - b.priority) || (rank(a) - rank(b)) || a.name.localeCompare(b.name));
    const payload = standalone.map(({ priority, ...entry }) => entry);
    if (payload.length > MAX_TOP_LEVEL) {
        const dropped = payload.slice(MAX_TOP_LEVEL).map((c) => c.name);
        logger.error({ dropped, total: payload.length }, 'OVER THE SLASH CAP — these have no slash command, prefix only');
        skipped.push(`no slash command: ${dropped.join(', ')}`);
        payload.length = MAX_TOP_LEVEL;
    }
    for (const entry of payload) {
        const size = optSize(entry);
        if (size > 8000)
            skipped.push(`${entry.name} is ${size} characters, over Discord's 8000`);
    }
    if (skipped.length)
        logger.warn({ skipped }, 'some commands are prefix-only');
    if (payload.length >= CROWDED) {
        logger.warn({ count: payload.length, limit: MAX_TOP_LEVEL }, 'nearing Discord\'s top-level command cap');
    }
    return payload;
}
/** Pushes the list to Discord. Global registration propagates within an hour. */
export async function registerSlashCommands(client) {
    // The right-click commands (Apps › Save Message…) are their own kind and do not count towards the 100 slash commands.
    const body = [...buildSlashCommands(client), ...contextMenuPayload()];
    try {
        /**
         * Always global.
         *
         * Guild-scoped registration appears instantly, which is handy while
         * developing, but it only covers one server and it does not replace the
         * global set — Discord lists both, so every command shows twice. For a
         * bot people actually add, global is the only correct answer, and any
         * guild-scoped leftovers are cleared so nothing is duplicated.
         */
        await client.rest.put(Routes.applicationCommands(client.user.id), { body });
        let cleared = 0;
        for (const guild of client.guilds.cache.values()) {
            const existing = await client.rest
                .get(Routes.applicationGuildCommands(client.user.id, guild.id))
                .catch(() => null);
            if (existing?.length) {
                await client.rest.put(Routes.applicationGuildCommands(client.user.id, guild.id), { body: [] })
                    .catch(() => undefined);
                cleared += existing.length;
            }
        }
        if (cleared) {
            logger.info({ cleared }, 'removed duplicate guild-scoped commands');
        }
        logger.info({ count: body.length }, 'slash commands registered globally — Discord can take up to an hour to show changes');
    }
    catch (err) {
        // Not fatal: the prefix commands still work, and a bad deploy should not
        // take the bot offline.
        logger.error({ err }, 'slash registration failed — prefix commands still work');
    }
}
/* ------------------------------------------------------------- execution */
export function registerSlashHandler(client) {
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.isChatInputCommand())
            return;
        // Servers bounty is in arrive cached. Anything else is a DM, or a
        // user-installed command used in a server bounty is not in or in someone
        // else's DM, where Discord sends neither the server nor the channel. Those
        // run like a DM (Context falls back to a per-user scope), which is exactly
        // what the user-installable (dmSafe) commands are built for.
        // Members-only: anyone outside the bounty server gets a message only they can see.
        if (!(await mayUseBounty(client, interaction.user.id))) {
            await interaction.reply({ content: gateText(), flags: MessageFlags.Ephemeral }).catch(() => undefined);
            return;
        }
        const outside = !interaction.inCachedGuild();
        // Rebuild the dotted path Discord took apart into command/group/subcommand.
        const group = interaction.options.getSubcommandGroup(false);
        const sub = interaction.options.getSubcommand(false);
        // The route table built at registration says which real command this slash path runs.
        // An old registration Discord has not refreshed yet falls back to the literal path.
        const routed = ROUTES.get(routeKey(interaction.commandName, group, sub));
        const segments = routed
            ? routed
            : [interaction.commandName, group, sub === 'run' ? null : sub].filter((s) => Boolean(s));
        // Rebuild the argument line in declared order. Mentions are rendered the
        // way the prefix parser already expects, so resolvers work untouched.
        // Commands with declared options read them straight off the interaction
        // (core/options.js), so there is no argument line to rebuild for them.
        const base = client.commands.resolve(segments.join(' '));
        const raw = base?.command.slashOptions ? '' : collectArgs(interaction);
        const resolved = raw ? client.commands.resolve([...segments, raw].join(' ').trim()) : base;
        if (!resolved) {
            await interaction.reply({
                content: 'That command is no longer available.',
                flags: MessageFlags.Ephemeral,
            }).catch(() => undefined);
            return;
        }
        if (outside && !isDMSafe(resolved.chain)) {
            await interaction.reply({
                content: 'That command only works in a server rival is in.',
                flags: MessageFlags.Ephemeral,
            }).catch(() => undefined);
            return;
        }
        const [guildConfig, userConfig] = await Promise.all([
            // Outside a server bounty is in, use a default row so commands still have a
            // prefix, an embed colour and a timestamp style (and no row is made for it).
            outside ? dmGuildDefaults() : getGuildConfig(interaction.guildId),
            getUserConfig(interaction.user.id),
        ]);
        // Context accepts a cached-guild interaction; in a DM the guild getters
        // simply return undefined, which scopeId and inDM already handle.
        const ctx = new Context(client, interaction, resolved.args, resolved.path, guildConfig, userConfig);
        ctx.publicReply = Boolean(resolved.command.publicReply);
        try {
            /**
             * Deliberately not deferring up front.
             *
             * Deferring makes every reply an edited placeholder, and a placeholder
             * cannot carry the Components V2 flag — so eagerly deferring broke
             * every container command. The timer further down defers only if the
             * command is actually slow, which leaves fast commands free to reply
             * directly and set their own flags.
             */
            await runPipeline(ctx, resolved);
            // Counted as soon as it starts (rival.cx/stats and `/settings usage`), the same as a typed command in
            // events/messageCreate.js: a long command (an AI answer, a game) shows at once, and one that ends in an
            // error message (a wrong argument) still ran. Refusals before this (cooldown, permissions) do not count.
            client.usage?.note(interaction.user.id, resolved.path);
            if (!resolved.command.execute) {
                await ctx.send({
                    title: `/${resolved.path.replace(/\./g, ' ')}`,
                    description: Object.values(resolved.command.subcommands ?? {})
                        .map((c) => `\`${c.name}\` — ${c.description}`).join('\n') || 'Nothing to run here.',
                });
                return;
            }
            // Only a genuinely slow command needs a defer; Discord drops the token
            // at three seconds, so this fires comfortably before that.
            const slow = setTimeout(() => {
                // `__answering` is set by respond() the moment a reply starts. Without
                // it the defer could land while the real reply was mid-flight, and
                // one of the two would be rejected as "already acknowledged".
                if (!interaction.replied && !interaction.deferred && !interaction.__answering) {
                    interaction.__pendingDefer = interaction.deferReply({
                        flags: ctx.privately ? MessageFlags.Ephemeral : undefined,
                    }).catch(() => undefined);
                }
            }, 2000);
            try {
                await resolved.command.execute(ctx);
            }
            finally {
                clearTimeout(slow);
            }
            // Posted something with its own settings (a giveaway, the VoiceMaster panel…): a private "you can
            // configure this" with a grey button (core/confighint.js). It can stand in for the "Done." below.
            await sendConfigHint(ctx, resolved);
            // A command that produced no visible output still owes Discord a reply.
            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({ content: 'Done.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
            }
        }
        catch (err) {
            await reportError(ctx, err, resolved.path);
        }
    });
}
//# sourceMappingURL=slash.js.map