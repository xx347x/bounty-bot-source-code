/**
 * The command browser and the install greeting.
 *
 * Both are built with Components V2 containers rather than embeds. That is
 * what gives the full-width divider lines and lets the banner sit flush at the
 * top — an embed cannot do either, and its coloured stripe cannot be removed,
 * only recoloured. A container has one accent down the side which we set to
 * Discord's own background so it disappears entirely.
 */
import { AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, ActionRowBuilder, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, SectionBuilder, ThumbnailBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, } from 'discord.js';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { PALETTE, brandLogoUrl, chosenAccent } from '../../../core/branding.js';
import { emoji as coreEmoji, iconAccent } from '../../../core/emoji.js';
/** The help menu's icons: the same white-and-grey set as everywhere else (`hb_` names resolve to it). */
const emoji = (name) => {
    const e = coreEmoji(`hb_${String(name).replace(/_(pink|green|amber|red|blue|violet)$/, '')}`);
    return e && e !== '▫️' ? e : coreEmoji(name);
};
import { getGuildConfig, getUserConfig } from '../../../db/index.js';
import { askButton } from '../../onboarding/askrival.js';
import { EmbedBuilder } from 'discord.js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const NS = 'cmds';
const HELP_CAT = fileURLToPath(new URL('../../../../assets/brand/cat-wave.png', import.meta.url));
const HELP_CAT_NAME = 'bounty-cat-wave.png';
const BANNER_URL = process.env.BRAND_BANNER_URL;
const DEVELOPER_URL = 'https://discord.com/users/1502542760731869235';
const SUPPORT_URL = process.env.SUPPORT_INVITE_URL ?? 'https://discord.gg/yvNUk6tEHa';
const line = () => new SeparatorBuilder()
    .setDivider(true)
    .setSpacing(SeparatorSpacingSize.Small);
const text = (value) => new TextDisplayBuilder().setContent(value);
/** Flattens the tree into one list of runnable commands, sorted by name. */
/** How many commands genuinely work with no server around them. */
export function dmSafeCount(client) {
    let total = 0;
    const walk = (command, inherited) => {
        const safe = command.dmSafe ?? inherited;
        if (command.execute && safe)
            total += 1;
        for (const child of Object.values(command.subcommands ?? {}).filter((x) => !x.hidden))
            walk(child, safe);
    };
    for (const command of client.commands.commands.values())
        if (!command.hidden)
            walk(command, false);
    return total;
}
export function flatten(client) {
    const out = [];
    const walk = (command, trail) => {
        const path = [...trail, command.name];
        if (command.execute) {
            out.push({ path: path.join(' '), description: command.description, module: command.module });
        }
        for (const child of Object.values(command.subcommands ?? {}).filter((x) => !x.hidden))
            walk(child, path);
    };
    for (const command of client.commands.commands.values())
        if (!command.hidden)
            walk(command, []);
    return out.sort((a, b) => a.path.localeCompare(b.path));
}
/* ------------------------------------------------------------ help menu */
/**
 * The help menu: a home card with every category, a dropdown to jump between
 * categories, page buttons inside each one, and a search box. Every control
 * carries the id of whoever opened it, so one person's menu cannot be flipped
 * by someone else scrolling past.
 */
const PER_CATEGORY_PAGE = 8;
const CATEGORY = {
    Moderation: { icon: 'hammer', blurb: 'Bans, jail, warnings, antinuke, honeypot and purges' },
    Utility: { icon: 'settings', blurb: 'Tags, webhooks, web tools, conversions, logging, reminders' },
    Lookups: { icon: 'search', blurb: 'Profiles, plus anime, TV, books, games, recipes, Pokémon and Wikipedia' },
    Fun: { icon: 'dice', blurb: 'Games, image edits, quotes and silly generators' },
    Economy: { icon: 'coin', blurb: 'Work, gamble, trade and climb the leaderboard' },
    VoiceMaster: { icon: 'claim', blurb: 'Temporary voice channels that members control' },
    Tickets: { icon: 'ticket', blurb: 'Support panels, claims and transcripts' },
    LastFM: { icon: 'music2', blurb: 'Now playing, charts and listening leaderboards' },
    Aesthetic: { icon: 'sparkle2', blurb: 'Roles, role menus, vanity roles and reaction roles' },
    Giveaways: { icon: 'gift', blurb: 'Timed giveaways with requirements and rerolls' },
    Roleplay: { icon: 'heart', blurb: 'Hug, kiss, slap, pat and more, with anime GIFs' },
};
const categoryName = (m) => (m === 'LastFM' ? 'Last.fm' : m);
const catIcon = (m) => emoji(CATEGORY[m]?.icon ?? 'dots');
/** One clean grey for the whole help menu, matching the icons. */
const HOME_ACCENT = 0x80848E;
const catAccent = () => HOME_ACCENT;
/** Every runnable command with its module, usage and description. */
function entries(client) {
    const out = [];
    const walk = (command, trail) => {
        const path = [...trail, command.name];
        if (command.execute)
            out.push({ path: path.join(' '), description: command.description ?? '', module: command.module ?? 'Utility', usage: command.usage ?? null });
        for (const child of Object.values(command.subcommands ?? {}).filter((x) => !x.hidden))
            walk(child, path);
    };
    for (const command of client.commands.commands.values())
        if (!command.hidden)
            walk(command, []);
    return out.sort((a, b) => a.path.localeCompare(b.path));
}
function modulesOf(list) {
    const counts = {};
    for (const e of list)
        counts[e.module] = (counts[e.module] ?? 0) + 1;
    return Object.keys(counts).sort((a, b) => counts[b] - counts[a]).map((m) => ({ module: m, count: counts[m] }));
}
const safeQuery = (q) => String(q ?? '').toLowerCase().replace(/[^a-z0-9 _-]/g, '').trim().slice(0, 30).replace(/ /g, '_');
/** The category dropdown: Home, every category, and Search (which opens the search box). */
function categorySelect(client, owner, selected) {
    const mods = modulesOf(entries(client));
    const menu = new StringSelectMenuBuilder()
        .setCustomId(cid.build(NS, 'cat', owner))
        .setPlaceholder('Browse a category…')
        .addOptions(new StringSelectMenuOptionBuilder().setLabel('Home').setValue('home')
        .setDescription('Back to the overview').setEmoji(emoji('home')).setDefault(selected === 'home'), ...mods.slice(0, 23).map(({ module, count }) => new StringSelectMenuOptionBuilder()
        .setLabel(`${categoryName(module)} · ${count}`)
        .setValue(module)
        .setDescription((CATEGORY[module]?.blurb ?? `${count} commands`).slice(0, 100))
        .setEmoji(catIcon(module))
        .setDefault(selected === module)), new StringSelectMenuOptionBuilder().setLabel('Search commands').setValue('search')
        .setDescription('Find a command by name or what it does').setEmoji(emoji('search')));
    return new ActionRowBuilder().addComponents(menu);
}
/* ------------------------------------------------------------ the banner */
const BANNER_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'assets', 'banner.jpg');
let profileBanner = null;
let bannerCheckedAt = 0;
/** bounty's own profile banner, looked up at most once an hour. */
async function refreshBanner(client) {
    if (!client.user || Date.now() - bannerCheckedAt < 3_600_000)
        return;
    bannerCheckedAt = Date.now();
    const user = await client.user.fetch(true).catch(() => null);
    profileBanner = user?.bannerURL({ size: 1024 }) ?? null;
}
/**
 * The banner across the top of the help menu: BRAND_BANNER_URL if the host set
 * one, else bounty's Discord profile banner, else the website's banner, which
 * ships with the bot and goes along with the message as a file.
 */
function helpBanner() {
    if (/^https?:\/\//.test(BANNER_URL ?? ''))
        return { url: BANNER_URL };
    if (profileBanner)
        return { url: profileBanner };
    if (existsSync(BANNER_FILE))
        return { url: 'attachment://bounty-banner.jpg', file: { attachment: BANNER_FILE, name: 'bounty-banner.jpg' } };
    return null;
}
/**
 * The overview: the banner, who bounty is beside its avatar, the prefix and
 * how much there is, then one dropdown for every category.
 */
/**
 * The help home (hesis, 2026-11-23, after seize's): bounty's banner, "bounty help" with the name as a
 * link, one line on how to use it, the counts and the Docs / Commands / Support links, then the
 * category menu (it reads "Home" while here) and two icon buttons: search and delete.
 */
const SITE = (process.env.PUBLIC_URL || 'https://rival.cx').replace(/\/+$/, '');
export function buildHelpHome(client, prefix, owner = '0', accent) {
    void refreshBanner(client);
    const list = entries(client);
    const mods = modulesOf(list);
    const banner = helpBanner();
    const container = new ContainerBuilder().setAccentColor(accent ?? HOME_ACCENT);
    if (banner)
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(banner.url)));
    const intro = text([
        `## [rival](${SITE}) help`,
        `Browse categories below or use \`${prefix}help <command>\` for details.`,
        `\`${list.length.toLocaleString('en-GB')}\` commands · \`${mods.length}\` categories · [Docs](${SITE}/docs) · [Commands](${SITE}/commands) · [Support](${SUPPORT_URL})`,
    ].join('\n'));
    // bounty's cat with its arms out (commissioned art, 2026-12-02) sits beside the intro.
    const cat = existsSync(HELP_CAT) ? new AttachmentBuilder(HELP_CAT, { name: HELP_CAT_NAME }) : null;
    if (cat)
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(intro)
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(`attachment://${HELP_CAT_NAME}`)));
    else
        container.addTextDisplayComponents(intro);
    container.addSeparatorComponents(line());
    container.addActionRowComponents(categorySelect(client, owner, 'home'));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(cid.build(NS, 'find', owner)).setEmoji(emoji('search')).setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(cid.build(NS, 'del', owner)).setEmoji(emoji('trash')).setStyle(ButtonStyle.Secondary)));
    return { components: [container], flags: MessageFlags.IsComponentsV2, keepIcons: true, files: [banner?.file, cat].filter(Boolean), attachments: [] };
}
/**
 * Plain `help` (hesis, 2026-12-05, with another bot's help as the example: "make it look like that but add our server
 * invite above, and make the image in the embed our QR code, not the bot pfp"). The support server's invite goes in a
 * message of its own just before this, so Discord draws its server card above; this is a classic embed with the QR
 * code for that server beside the text, the categories in a menu, and Search, Dashboard, Support and Ask rival.
 * Anything picked from it opens privately for the person who picked it (helpFromClassic in the handler below).
 */
const POPULAR = ['antinuke', 'voicemaster', 'ticket', 'modmail', 'verify', 'giveaway'];
export function buildHelpClassic(client, prefix, owner, accent, qrFile) {
    const have = POPULAR.filter((name) => client.commands.commands.has(name));
    const embed = new EmbedBuilder().setColor(accent ?? HOME_ACCENT).setTitle('rival.cx').setURL(SITE)
        .setDescription([
            'One bot for moderation, security, tickets, levels, music and the rest of running a server, set up from chat or the dashboard.',
            `Pick a category from the menu below, or use \`${prefix}help <command>\` to see how one works.`,
            have.length ? `${emoji('fire')} **Popular** · ${have.map((n) => `\`${prefix}${n}\``).join(' · ')}` : null,
        ].filter(Boolean).join('\n\n'));
    if (qrFile)
        embed.setThumbnail(`attachment://${qrFile.name}`);
    const select = categorySelect(client, owner, null);
    select.components[0].setPlaceholder('Pick a category');
    const buttons = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(cid.build(NS, 'find', owner)).setLabel('Search').setEmoji(emoji('search')).setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Dashboard').setURL(`${SITE}/dashboard`),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Support').setURL(SUPPORT_LINK),
        askButton());
    return { embeds: [embed], components: [select, buttons], files: qrFile ? [qrFile.file] : [] };
}
const SUPPORT_LINK = 'https://discord.gg/rivalbot';
/** One category (or search results), a page at a time. */
export function buildHelpList(client, prefix, view, page = 0, owner = '0', query = '', accent) {
    const all = entries(client);
    const isSearch = view === 'search';
    const q = query.replace(/_/g, ' ');
    const list = isSearch
        ? all.filter((e) => e.path.includes(q) || e.description.toLowerCase().includes(q))
        : all.filter((e) => e.module === view);
    const pages = Math.max(Math.ceil(list.length / PER_CATEGORY_PAGE), 1);
    const current = Math.min(Math.max(Number(page) || 0, 0), pages - 1);
    const slice = list.slice(current * PER_CATEGORY_PAGE, (current + 1) * PER_CATEGORY_PAGE);
    const container = new ContainerBuilder().setAccentColor(accent ?? (isSearch ? HOME_ACCENT : catAccent(view)));
    const title = isSearch ? `${emoji('search')}  Results for “${q}”` : `${catIcon(view)}  ${categoryName(view)}`;
    container.addTextDisplayComponents(text(`## ${title}\n-# ${list.length} command${list.length === 1 ? '' : 's'}` +
        `${isSearch ? '' : ` · ${CATEGORY[view]?.blurb ?? ''}`}`));
    container.addSeparatorComponents(line());
    container.addTextDisplayComponents(text(slice.length
        ? slice.map((e) => `**\`${prefix}${e.path}\`**${isSearch ? ` · ${categoryName(e.module)}` : ''}\n-# ${e.description}` +
            (e.usage && e.usage !== e.path ? `  ·  \`${prefix}${e.usage}\`` : '')).join('\n')
        : 'Nothing matched. Try a shorter word, or pick a category below.'));
    container.addSeparatorComponents(line());
    const go = (p) => cid.build(NS, 'v', isSearch ? 'search' : view, String(p), owner, ...(isSearch ? [query] : []));
    const pager = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${go(0)}:f`).setEmoji(emoji('previous')).setStyle(ButtonStyle.Secondary).setDisabled(current === 0), new ButtonBuilder().setCustomId(go(current - 1)).setEmoji(emoji('back')).setStyle(ButtonStyle.Secondary).setDisabled(current === 0), new ButtonBuilder().setCustomId(cid.build(NS, 'noop', owner)).setLabel(`${current + 1} / ${pages}`).setStyle(ButtonStyle.Secondary).setDisabled(true), new ButtonBuilder().setCustomId(go(current + 1)).setEmoji(emoji('next')).setStyle(ButtonStyle.Secondary).setDisabled(current >= pages - 1), new ButtonBuilder().setCustomId(`${go(pages - 1)}:l`).setEmoji(emoji('skip')).setStyle(ButtonStyle.Secondary).setDisabled(current >= pages - 1));
    container.addActionRowComponents(categorySelect(client, owner, isSearch ? null : view));
    container.addActionRowComponents(pager);
    container.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid.build(NS, 'v', 'home', '0', owner)).setLabel('Home').setEmoji(emoji('info')).setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId(cid.build(NS, 'find', owner)).setLabel('Search').setEmoji(emoji('search')).setStyle(ButtonStyle.Secondary)));
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
}
/** Kept for anything still calling the old name. */
export function buildCommandPage(client, prefix, page, module) {
    return module && module !== 'all' ? buildHelpList(client, prefix, module, page) : buildHelpHome(client, prefix);
}
const searchBox = (owner) => new ModalBuilder().setCustomId(cid.build(NS, 'q', owner)).setTitle('Search commands')
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q').setLabel('What are you looking for?')
    .setPlaceholder('ban, lastfm, ticket, avatar…').setStyle(TextInputStyle.Short).setMinLength(1).setMaxLength(30).setRequired(true)));
export function registerCommandBrowser(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, ...args]) {
            const [config, userConfig] = await Promise.all([
                interaction.inCachedGuild() ? getGuildConfig(interaction.guildId).catch(() => null) : null,
                getUserConfig(interaction.user.id).catch(() => null),
            ]);
            const prefix = config?.prefix ?? ',';
            const accent = chosenAccent(config, userConfig);
            // The owner is always the last id-shaped argument; '0' means anyone.
            const owner = args.find((a) => /^\d{17,20}$/.test(a)) ?? '0';
            if (owner !== '0' && owner !== interaction.user.id) {
                await interaction.reply({ content: 'This menu belongs to someone else. Run `/help` to get your own.', flags: MessageFlags.Ephemeral });
                return;
            }
            const me = interaction.user.id;
            // From the classic help (buildHelpClassic) the message isn't a card, so the next page opens privately.
            const classic = interaction.message && !interaction.message.flags?.has?.(MessageFlags.IsComponentsV2);
            const update = (payload) => classic
                ? interaction.reply({ components: payload.components, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, files: payload.files ?? [] })
                : interaction.update({ components: payload.components, flags: MessageFlags.IsComponentsV2, files: payload.files ?? [], attachments: [], keepIcons: payload.keepIcons });
            if (action === 'cat' && interaction.isStringSelectMenu()) {
                const picked = interaction.values[0];
                if (picked === 'search')
                    return interaction.showModal(searchBox(me));
                return update(picked === 'home' ? buildHelpHome(client, prefix, me, accent) : buildHelpList(client, prefix, picked, 0, me, '', accent));
            }
            if (action === 'v' && interaction.isButton()) {
                const [view, page, , query] = args;
                return update(view === 'home' ? buildHelpHome(client, prefix, me, accent) : buildHelpList(client, prefix, view, Number(page) || 0, me, query ?? '', accent));
            }
            // The bin on the help home: the person who ran help takes the menu away.
            if (action === 'del' && interaction.isButton()) {
                await interaction.deferUpdate().catch(() => undefined);
                await interaction.message?.delete().catch(() => interaction.deleteReply().catch(() => undefined));
                return;
            }
            if (action === 'find' && interaction.isButton())
                return interaction.showModal(searchBox(me));
            if (action === 'q' && interaction.isModalSubmit()) {
                const query = safeQuery(interaction.fields.getTextInputValue('q'));
                if (!query) {
                    await interaction.reply({ content: 'Search with letters or numbers.', flags: MessageFlags.Ephemeral });
                    return;
                }
                const payload = buildHelpList(client, prefix, 'search', 0, me, query, accent);
                if (interaction.isFromMessage())
                    return update(payload);
                return interaction.reply({ ...payload, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
            }
            // Old "Browse commands" buttons from before the help menu existed.
            if (action === 'page' && interaction.isButton()) {
                const [page, module] = args;
                return update(module && module !== 'all' ? buildHelpList(client, prefix, module, Number(page) || 0, me, '', accent) : buildHelpHome(client, prefix, me, accent));
            }
        },
    });
}
export const commands = defineCommand({
    name: 'commands',
    aliases: ['cmds', 'cmdlist'],
    module: 'Utility',
    dmSafe: true,
    description: 'Browse every command by category',
    usage: 'commands [category]',
    execute: async (ctx) => {
        const wanted = ctx.args[0]?.toLowerCase();
        const module = modulesOf(entries(ctx.client)).map((m) => m.module).find((m) => m.toLowerCase() === wanted || categoryName(m).toLowerCase() === wanted);
        return ctx.send(module
            ? buildHelpList(ctx.client, ctx.guildConfig.prefix, module, 0, ctx.author.id, '', chosenAccent(ctx.guildConfig, ctx.userConfig))
            : buildHelpHome(ctx.client, ctx.guildConfig.prefix, ctx.author.id, chosenAccent(ctx.guildConfig, ctx.userConfig)));
    },
});
/* ------------------------------------------------------------- greeting */
/**
 * Server install greeting. Banner flush at the top, divider lines between
 * sections, links on one row at the bottom.
 */
export function guildWelcomeV2(client, prefix, commandCount) {
    const container = new ContainerBuilder();
    if (BANNER_URL) {
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(BANNER_URL)));
        container.addSeparatorComponents(line());
    }
    container.addTextDisplayComponents(text(`# rival \n` +
        `**${commandCount} commands.** Prefix \`${prefix}\`, or slash — same commands, ` +
        'either way. Nothing is locked behind premium.'));
    container.addSeparatorComponents(line());
    // Grouped by what someone actually wants on day one, rather than a flat list.
    container.addTextDisplayComponents(text(`**Run one of these first**\n` +
        `\`${prefix}voicemaster setup\`  ·  \`${prefix}ticket setup\`  ·  \`${prefix}log split\`\n\n` +
        `**Lock it down**\n` +
        `\`${prefix}antinuke setup\`  ·  \`${prefix}verification setup\`\n\n` +
        `**Have a go right now**\n` +
        `\`${prefix}daily\`  ·  \`${prefix}slots 100\`  ·  \`${prefix}avatar\`  ·  \`${prefix}8ball will this work\``));
    container.addSeparatorComponents(line());
    container.addTextDisplayComponents(text(`-# Change the prefix with \`${prefix}prefix\` · recolour everything with ` +
        `\`${prefix}embedcolor\` · full list below\n-# Not sure if rival does something? Press **Ask rival** and ask it.`));
    // Ask rival (onboarding/askrival.js): "can I do this with rival?", answered privately with the commands and the dashboard page.
    container.addActionRowComponents(new ActionRowBuilder().addComponents(askButton(), new ButtonBuilder()
        .setCustomId(cid.build(NS, 'page', '0', 'all'))
        .setLabel('Browse commands')
        .setEmoji(emoji('search'))
        .setStyle(ButtonStyle.Secondary), new ButtonBuilder().setLabel('Support server').setStyle(ButtonStyle.Link).setURL(SUPPORT_URL)));
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
}
/**
 * Account install greeting, sent by DM. Different content on purpose: none of
 * the server setup applies to someone who added Bounty to their account.
 */
export function userWelcomeV2(client, user, commandCount, dmCount) {
    const container = new ContainerBuilder();
    if (BANNER_URL) {
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(BANNER_URL)));
        container.addSeparatorComponents(line());
    }
    container.addTextDisplayComponents(text(`## Welcome to Rival, ${user.username} \n` +
        'Rival is on **your account**, so its commands come with you into any ' +
        'server, group chat or DM — even ones the bot is not in.'));
    container.addSeparatorComponents(line());
    container.addTextDisplayComponents(text(`**${dmCount} of them work right here**, with no server needed:\n` +
        '`/avatar` — pull anyone\'s avatar in full resolution\n' +
        '`/userinfo` — account age, badges and join date\n' +
        '`/pastnames` — every name change on record\n' +
        '`/remind` — nudge yourself later\n' +
        '`/commands` — browse the full list'));
    container.addSeparatorComponents(line());
    container.addTextDisplayComponents(text(`**The other ${commandCount - dmCount}**\n` +
        'Voice channels, tickets, giveaways, logging and moderation need Rival ' +
        'in the server itself.'));
    container.addSeparatorComponents(line());
    container.addTextDisplayComponents(text(`[Support](${SUPPORT_URL}) • [Developer](${DEVELOPER_URL})`));
    return { components: [container], flags: MessageFlags.IsComponentsV2 };
}
//# sourceMappingURL=browser.js.map