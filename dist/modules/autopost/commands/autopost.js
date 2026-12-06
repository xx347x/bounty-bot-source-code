/**
 * Auto-posting channels.
 *
 *   /pfps channel <category> <#channel> [every]    girl, boy, anime, edgy… pfps posted there on a timer
 *   /pfps remove <category|all>                    stop one feed (or every pfp feed)
 *   /pfps list                                     what is set up here
 *   /pfps random <category>                        one pfp now, here
 *   /banners …                                     the same, for wide profile banners
 *   /username drop <#channel> [usernames|vanities|both]   free usernames (4+ letters) and vanity URLs
 *   /username stop                                 stop drops here
 *   /username check <name>                         is this username / vanity free right now?
 *
 * The posting is done by engine.js; pictures come from sources.js and drops from drops.js.
 * Every command here is free: two channels per kind, posting every 10 minutes or slower. Premium (the
 * `autopost.fast` extra in core/extras.js) allows ten channels and any speed down to every minute.
 */
import { premiumOff } from '../../../core/premium.js';
import { ChannelType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UsageError } from '../../../core/errors.js';
import { hasExtra, needExtra } from '../../../core/extras.js';
import { FREE_FEEDS, FREE_MINUTES } from '../engine.js';
import { emoji } from '../../../core/emoji.js';
import { CATEGORIES, CATEGORY_CHOICES } from '../sources.js';
import { pictureMessage } from '../engine.js';
import { USERNAME_OK, VANITY_OK, usernameFree, vanityFree } from '../drops.js';

const MAX_FEEDS = 10;
const INTERVALS = [1, 2, 5, 10, 15, 30, 60];
const INTERVAL_CHOICES = INTERVALS.map((m) => ({ name: m === 60 ? 'Every hour' : m === 1 ? 'Every minute' : `Every ${m} minutes`, value: String(m) }));
const DROP_TYPES = [
    { name: 'Usernames and vanity URLs', value: 'both' },
    { name: 'Usernames only', value: 'usernames' },
    { name: 'Vanity URLs only', value: 'vanities' },
];
const manage = { userPermissions: [PermissionFlagsBits.ManageGuild] };

/** Reads a command's options the same way for slash and typed (`,pfps channel girl #pfps 5`). */
function read(ctx) {
    const i = ctx.interaction;
    if (i?.isChatInputCommand?.()) {
        const str = (n) => i.options.getString(n) ?? undefined;
        return { category: str('category'), every: str('every'), type: str('type'), name: str('name'), channel: i.options.getChannel('channel') ?? undefined };
    }
    const out = {};
    for (const word of ctx.args) {
        const w = word.toLowerCase();
        const ch = word.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(word) ? word : null);
        if (ch)
            out.channel = ctx.guild?.channels.cache.get(ch);
        else if (CATEGORIES[w] || w === 'all')
            out.category ??= w;
        else if (/^\d{1,3}m?$/.test(w))
            out.every = w.replace('m', '');
        else if (DROP_TYPES.some((t) => t.value === w))
            out.type = w;
        else
            out.name ??= word;
    }
    return out;
}

const categoryName = (c) => `${CATEGORIES[c]?.emoji ?? ''} ${CATEGORIES[c]?.label ?? c}`.trim();

function needCategory(o, { all = false } = {}) {
    const c = String(o.category ?? '').toLowerCase();
    if (CATEGORIES[c] || (all && c === 'all'))
        return c;
    throw new UsageError('Pick a category.', `One of: ${Object.keys(CATEGORIES).map((k) => `\`${k}\``).join(', ')}${all ? ', `all`' : ''}.`);
}

function needChannel(ctx, o) {
    const ch = o.channel ?? ctx.channel;
    if (!ch?.isTextBased?.() || ch.type === ChannelType.GuildVoice)
        throw new UsageError('Pick a text channel.');
    const perms = ch.permissionsFor?.(ctx.me);
    const missing = perms?.missing([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]) ?? [];
    if (missing.length)
        throw new UsageError(`Rival can't post in ${ch}.`, 'It needs View Channel, Send Messages and Embed Links there.');
    return ch;
}

const engine = (ctx) => {
    if (!ctx.client.autopost)
        throw new UsageError('Auto-posting is starting up. Try again in a moment.');
    return ctx.client.autopost;
};

/** /pfps and /banners share everything but the word. */
function feedCommand(kind) {
    const word = kind === 'banner' ? 'banners' : 'pfps';
    const thing = kind === 'banner' ? 'banner' : 'pfp';
    const categoryOpt = (desc, all = false) => ({ name: 'category', description: desc, type: 'string', required: true, choices: all ? [...CATEGORY_CHOICES, { name: 'All', value: 'all' }] : CATEGORY_CHOICES });
    return defineCommand({
        name: word,
        aliases: kind === 'banner' ? ['bannerfeed', 'banner-feed'] : ['pfpfeed', 'pfp-feed'],
        module: 'Fun',
        description: kind === 'banner'
            ? 'Banner channels: girl, boy, anime and edgy profile banners posted on their own'
            : 'Pfp channels: girl, boy, anime, edgy and irl pfps posted on their own',
        usage: `${word} <channel|remove|list|random>`,
        slashRun: false,
        execute: async (ctx) => ctx.send({
            title: `${emoji('image')} ${kind === 'banner' ? 'Banner' : 'Pfp'} channels`,
            description: [
                `\`${word} channel <category> #channel [minutes]\` post ${thing}s there on a timer`,
                premiumOff() ? `-# ${MAX_FEEDS} channels, as fast as every minute.` : `-# ${FREE_FEEDS} channels, every ${FREE_MINUTES} minutes or slower. ${emoji('prem_crown')} Premium: ${MAX_FEEDS} channels, as fast as every minute.`,
                `\`${word} remove <category|all>\` stop a channel`,
                `\`${word} list\` what is set up here`,
                `\`${word} random <category>\` one ${thing} now`,
                '',
                `Categories: ${Object.keys(CATEGORIES).map((k) => `\`${k}\``).join(', ')}`,
            ].join('\n'),
        }),
        subcommands: {
            channel: {
                name: 'channel', aliases: ['set', 'add', 'setup'], module: 'Fun', ...manage,
                description: `Post ${thing}s of one category into a channel, on a timer`,
                usage: `${word} channel <category> <#channel> [minutes]`,
                examples: [`${word} channel girl #girl-${word}`, `${word} channel boy #boy-${word} 5`],
                slashOptions: [
                    categoryOpt('Which kind'),
                    { name: 'channel', description: 'Where to post (this channel by default)', type: 'channel' },
                    { name: 'every', description: premiumOff() ? 'How often (every 10 minutes by default)' : 'How often (every 10 minutes by default; faster than that is Premium)', type: 'string', choices: INTERVAL_CHOICES },
                ],
                execute: async (ctx) => {
                    const o = read(ctx);
                    const category = needCategory(o);
                    const channel = needChannel(ctx, o);
                    const fast = await hasExtra(ctx, 'autopost.fast');
                    const minutes = Number(o.every ?? (fast ? 2 : FREE_MINUTES));
                    if (!INTERVALS.includes(minutes))
                        throw new UsageError('Pick how often.', `One of: ${INTERVALS.join(', ')} minutes.`);
                    const e = engine(ctx);
                    const mine = e.list(ctx.guild.id, kind);
                    // Free: a couple of channels on a slow timer. Asking for more than that is the Premium extra.
                    if (minutes < FREE_MINUTES || (!mine.some((f) => f.category === category) && mine.length >= FREE_FEEDS))
                        await needExtra(ctx, 'autopost.fast');
                    if (!mine.some((f) => f.category === category) && mine.length >= MAX_FEEDS)
                        throw new UsageError(`This server already has ${MAX_FEEDS} ${thing} channels.`, `Remove one with \`${word} remove\`.`);
                    await e.set({ guildId: ctx.guild.id, kind, category, channelId: channel.id, intervalMinutes: minutes, createdBy: ctx.author.id });
                    return ctx.ok(`${categoryName(category)} ${thing}s will be posted in ${channel} ${minutes === 1 ? 'every minute' : `every ${minutes} minutes`}. The first one is on its way.`);
                },
            },
            remove: {
                name: 'remove', aliases: ['stop', 'delete', 'off'], module: 'Fun', ...manage,
                description: `Stop a ${thing} channel (or all of them)`,
                usage: `${word} remove <category|all>`,
                slashOptions: [categoryOpt('Which one to stop', true)],
                execute: async (ctx) => {
                    const category = needCategory(read(ctx), { all: true });
                    const n = await engine(ctx).remove(ctx.guild.id, kind, category === 'all' ? null : category);
                    if (!n)
                        throw new NotFoundError(category === 'all' ? `There are no ${thing} channels here.` : `There is no ${categoryName(category)} ${thing} channel here.`);
                    return ctx.ok(category === 'all' ? `Stopped ${n} ${thing} channel${n === 1 ? '' : 's'}.` : `Stopped the ${categoryName(category)} ${thing} channel.`);
                },
            },
            list: {
                name: 'list', aliases: ['show', 'view'], module: 'Fun',
                description: `The ${thing} channels set up here`,
                usage: `${word} list`,
                execute: async (ctx) => {
                    const feeds = engine(ctx).list(ctx.guild.id, kind);
                    return ctx.send({
                        title: `${emoji('image')} ${kind === 'banner' ? 'Banner' : 'Pfp'} channels`,
                        description: feeds.length
                            ? feeds.map((f) => `${categoryName(f.category)} → <#${f.channelId}> · every ${f.intervalMinutes === 1 ? 'minute' : `${f.intervalMinutes} min`}`).join('\n')
                            : `None yet. Set one up with \`${word} channel\`.`,
                    });
                },
            },
            random: {
                name: 'random', aliases: ['get', 'one', 'now'], module: 'Fun', dmSafe: true,
                description: `One ${thing} from a category, right now`,
                usage: `${word} random <category>`,
                slashOptions: [categoryOpt('Which kind')],
                cooldown: { uses: 3, windowMs: 15_000 },
                execute: async (ctx) => {
                    const category = needCategory(read(ctx));
                    const item = await engine(ctx).freshPicture(ctx.guild?.id ?? `dm-${ctx.author.id}`, kind, category);
                    if (!item)
                        throw new NotFoundError(`Couldn't find a new ${thing} right now.`, 'Pinterest may be busy; try again in a minute.');
                    return ctx.send(pictureMessage(kind, category, item));
                },
            },
        },
    });
}

export const pfps = feedCommand('pfp');
export const banners = feedCommand('banner');

export const username = defineCommand({
    name: 'username',
    aliases: ['usernames', 'drops', 'uname'],
    module: 'Fun',
    description: 'Username drops: free Discord usernames (4+ letters) and vanity URLs',
    usage: 'username <drop|stop|check>',
    slashRun: false,
    execute: async (ctx) => ctx.send({
        title: `${emoji('prem_target')} Username drops`,
        description: [
            `\`username drop #channel [usernames|vanities|both]\` post free usernames and vanity URLs there`,
            '`username stop` stop drops here',
            '`username check <name>` is a username or vanity free right now?',
        ].join('\n'),
    }),
    subcommands: {
        drop: {
            name: 'drop', aliases: ['drops', 'channel', 'set'], module: 'Fun', ...manage,
            description: 'Drop free usernames (4+ letters) and vanity URLs into a channel',
            usage: 'username drop <#channel> [usernames|vanities|both]',
            examples: ['username drop #drops', 'username drop #drops vanities'],
            slashOptions: [
                { name: 'channel', description: 'Where to post drops (this channel by default)', type: 'channel' },
                { name: 'type', description: 'Usernames, vanity URLs or both (both by default)', type: 'string', choices: DROP_TYPES },
            ],
            execute: async (ctx) => {
                const o = read(ctx);
                const channel = needChannel(ctx, o);
                const type = DROP_TYPES.some((t) => t.value === o.type) ? o.type : 'both';
                const e = engine(ctx);
                await e.remove(ctx.guild.id, 'drops');
                await e.set({ guildId: ctx.guild.id, kind: 'drops', category: type, channelId: channel.id, intervalMinutes: 3, createdBy: ctx.author.id });
                return ctx.ok(`${DROP_TYPES.find((t) => t.value === type).name} will drop in ${channel} as soon as they are found (checked all the time, posted every few minutes).`);
            },
        },
        stop: {
            name: 'stop', aliases: ['off', 'remove'], module: 'Fun', ...manage,
            description: 'Stop username drops here',
            usage: 'username stop',
            execute: async (ctx) => {
                const n = await engine(ctx).remove(ctx.guild.id, 'drops');
                if (!n)
                    throw new NotFoundError('Drops are not set up here.');
                return ctx.ok('Username drops are off here.');
            },
        },
        check: {
            name: 'check', aliases: ['available', 'lookup'], module: 'Fun', dmSafe: true,
            description: 'Is a username or vanity URL free right now?',
            usage: 'username check <name>',
            examples: ['username check kavo'],
            slashOptions: [{ name: 'name', description: 'The username or vanity to check', type: 'string', required: true, maxLength: 32 }],
            cooldown: { uses: 3, windowMs: 20_000 },
            execute: async (ctx) => {
                const name = String(read(ctx).name ?? '').trim().toLowerCase().replace(/^@|^discord\.gg\//g, '');
                if (!name)
                    throw new UsageError('Give a name to check.');
                const [u, v] = await Promise.all([
                    USERNAME_OK.test(name) ? usernameFree(name) : { free: undefined },
                    VANITY_OK.test(name) ? vanityFree(ctx.client, name) : { free: undefined },
                ]);
                const say = (r, what) => (r.free === undefined ? `${emoji('cross2_red')} not a valid ${what}`
                    : r.free === null ? `${emoji('warn2_amber')} Discord didn't answer, try again in a bit`
                        : r.free ? `${emoji('check2_green')} **free**` : `${emoji('cross2_red')} taken`);
                return ctx.send({
                    title: `${emoji('prem_target')} \`${name}\``,
                    description: [`**Username** @${name}: ${say(u, 'username')}`, `**Vanity** discord.gg/${name}: ${say(v, 'vanity')}`].join('\n'),
                    footer: 'Free right now; anyone can take it first.',
                });
            },
        },
    },
});
