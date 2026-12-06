/**
 * `/bot info`: bounty's statistics card.
 *
 * The About tab is one picture now (botinfocard.js, hesis 2026-11-25): bounty's live banner fading into the card,
 * the live pfp in a ring, "Stats" and the numbers with dividers. The other tabs are still text, as below.
 *
 *   [ thin rival.cx banner ]
 *   ─────────────
 *   all of bounty's powerful statistics shown below
 *   ─────────────
 *   ### Bot Statistics          (logo on the right)
 *   > Users / Installed Users / Guilds / Commands / Slash Commands / Lines / Modules
 *   ### System Statistics
 *   > CPU / RAM / Discord Latency / Uptime
 *   ─────────────
 *   [ About v ]   (dropdown: About / one entry per area of bounty's numbers / Credits)
 *
 * The areas (Commands, Servers, Tickets, Giveaways, Moderation, Server activity, Levels, Economy,
 * Community, Utility) come from modules/stats/botwide.js: all-time totals across every server, the
 * records, the most used commands and the split by category.
 *   [ Website ] [ Invite ] [ Docs ] [ Support ]
 *
 * The banner is assets/botinfo-banner.png (the thin "rival.cx" strip); without that
 * file it falls back to bounty's live Discord profile banner (cropped thin), then
 * assets/banner-thin.jpg. The picture is assets/botinfo-pfp.png (a transparent cut-out of bounty's
 * pfp); without that file, no picture, only text. Only the person who ran the command can use the dropdown.
 */
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder,
    MediaGalleryItemBuilder, MessageFlags, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize,
    StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder, version as djsVersion,
} from 'discord.js';
import sharp from 'sharp';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, isNull, or, gt, sql, inArray } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { db, schema } from '../../db/index.js';
import { humanDuration, ts } from '../../core/branding.js';
import { emoji } from '../../core/emoji.js';
import { flatten } from './commands/browser.js';
import { botwideStats } from '../stats/botwide.js';
import { botInfoPng } from './botinfocard.js';

const NS = 'botinfo';
const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'assets');
const BANNER = 'bounty-banner.jpg';
const BANNER_PNG = 'bounty-banner.png';
const LOGO = 'bounty-logo.png';
const CARD_PNG = 'botinfo.png';

const text = (content) => new TextDisplayBuilder().setContent(content);
const rule = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const num = (n) => Number(n ?? 0).toLocaleString('en-US');
const row = (label, value, trailing = '') => `${label} » \`${value}\`${trailing}`;

/** Read once; a missing file just means the card goes out without that picture. */
const fileCache = new Map();
async function asset(file, name) {
    if (!fileCache.has(file)) {
        fileCache.set(file, readFile(path.join(ASSETS, file)).catch(() => null));
    }
    const buf = await fileCache.get(file);
    return buf ? new AttachmentBuilder(buf, { name }) : null;
}

/** Download a picture; null on any failure so the caller can fall back. */
async function download(url) {
    if (!url)
        return null;
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
    }
    catch {
        return null;
    }
}

/**
 * bounty's CURRENT Discord profile picture and banner, looked up live and kept
 * for ten minutes so changing them in the Developer Portal shows up quickly.
 * The avatar is always a PNG; the banner is cropped into a thin strip.
 */
const BANNER_W = 1280;
const BANNER_H = 130;
const live = { at: 0, pending: null, avatar: null, banner: null, bannerFull: null };
async function loadLive(client) {
    if (live.pending)
        return live.pending;
    if (live.at && Date.now() - live.at < 10 * 60_000)
        return live;
    live.pending = (async () => {
        const user = client.user ? await client.user.fetch(true).catch(() => client.user) : null;
        const avatarBuf = user ? await download(user.displayAvatarURL({ extension: 'png', forceStatic: true, size: 512 })) : null;
        const bannerBuf = user?.banner ? await download(user.bannerURL({ extension: 'png', forceStatic: true, size: 1024 })) : null;
        live.avatar = avatarBuf
            ? await sharp(avatarBuf).resize(512, 512, { fit: 'cover' }).png().toBuffer().catch(() => null)
            : null;
        live.banner = bannerBuf
            ? await sharp(bannerBuf).resize(BANNER_W, BANNER_H, { fit: 'cover', position: 'centre' }).jpeg({ quality: 90 }).toBuffer().catch(() => null)
            : null;
        // The big picture on the About tab uses the whole banner, not the thin strip.
        live.bannerFull = bannerBuf
            ? await sharp(bannerBuf).resize(1200, 440, { fit: 'cover', position: 'centre' }).png().toBuffer().catch(() => null)
            : null;
        live.at = Date.now();
        live.pending = null;
        return live;
    })();
    return live.pending;
}

/** The live picture if there is one, else the file shipped in assets/. */
async function pictures(client) {
    const l = await loadLive(client).catch(() => live);
    const banner = await asset('botinfo-banner.png', BANNER_PNG)
        ?? (l.banner ? new AttachmentBuilder(l.banner, { name: BANNER }) : await asset('banner-thin.jpg', BANNER));
    // The transparent cut-out in assets/ wins over the live (square) avatar: it sits cleaner on the card.
    // assets/botinfo-pfp.png is bounty's cat with its arms out (commissioned art, 2026-12-02). Take the file
    // away and the card goes back to text only.
    const logo = await asset('botinfo-pfp.png', LOGO);
    return { banner, logo };
}

/** Users with at least one active, unexpired premium purchase. Null if the database cannot say. */
async function premiumUsers() {
    try {
        const [r] = await db
            .select({ n: sql`count(distinct ${schema.premiumSubscriptions.userId})`.mapWith(Number) })
            .from(schema.premiumSubscriptions)
            .where(and(
                // Same rule as core/premium.js: active or past_due (Stripe still retrying a card), and not ended.
                inArray(schema.premiumSubscriptions.status, ['active', 'past_due']),
                or(isNull(schema.premiumSubscriptions.currentPeriodEnd), gt(schema.premiumSubscriptions.currentPeriodEnd, new Date())),
            ));
        return r?.n ?? 0;
    }
    catch {
        return null;
    }
}

const links = () => {
    const site = (process.env.PUBLIC_URL ?? 'https://rival.cx').replace(/\/$/, '');
    const support = process.env.SUPPORT_INVITE_URL ?? 'https://discord.gg/yvNUk6tEHa';
    return { site, support, premium: `${site}/premium` };
};

/**
 * The areas in the dropdown, one per group of numbers in modules/stats/botwide.js. Listed here (and not
 * read from the numbers) so the menu is the same whether or not the database answered.
 */
const AREAS = [
    ['commands', 'Commands', 'How many have been run, and which ones'],
    ['servers', 'Servers', 'How many, how big'],
    ['tickets', 'Tickets', 'Opened, closed and the records'],
    ['giveaways', 'Giveaways', 'Giveaways, entries and winners'],
    ['moderation', 'Moderation', 'Cases by action'],
    ['activity', 'Server activity', 'Messages, voice time and joins'],
    ['levels', 'Levels', 'XP and the highest level reached'],
    ['economy', 'Economy', 'Coins out there, earned and bet, and the records'],
    ['community', 'Community', 'Starboard, polls, suggestions, counting'],
    ['tools', 'Utility', 'Tags, embeds, reminders and the rest'],
];
const isArea = (view) => AREAS.some(([id]) => id === view);

/** One line of an area: "> Tickets opened: **1,204**", with its unit and note when it has them. */
const statLine = (s) => `> ${s.label}: **${num(s.value)}**${s.unit ? ` ${s.unit}` : ''}${s.note ? ` · ${s.note}` : ''}`;

/** The text blocks for one area of bounty's numbers. */
function areaBlocks(area) {
    const blocks = [];
    if (area.stats.length)
        blocks.push([`### ${area.label}`, ...area.stats.map(statLine)].join('\n'));
    if (area.records?.length)
        blocks.push(['### Records', ...area.records.map(statLine)].join('\n'));
    if (area.top?.rows?.length)
        blocks.push([`### ${area.top.title}`, ...area.top.rows.slice(0, 10).map((r, i) => `> ${i + 1}. \`${r.name}\` **${num(r.value)}**${r.tag ? ` · ${r.tag}` : ''}`)].join('\n'));
    if (area.split?.rows?.length)
        blocks.push([`### ${area.split.title}`, `> ${area.split.rows.slice(0, 12).map((r) => `${r.name} **${num(r.value)}**`).join(' · ')}`].join('\n'));
    return blocks;
}

function menuRow(token, active) {
    const menu = new StringSelectMenuBuilder()
        .setCustomId(cid.build(NS, 'view', token))
        .setPlaceholder('View')
        .addOptions([
            { label: 'About', value: 'about', description: 'Servers, users, commands and the system', default: active === 'about' },
            ...AREAS.map(([value, label, description]) => ({ label, value, description, default: active === value })),
            { label: 'Credits', value: 'credits', description: 'Who makes rival and what it is built with', default: active === 'credits' },
        ]);
    return new ActionRowBuilder().addComponents(menu);
}

function buttonRow(client) {
    const { site, support } = links();
    const invite = client.application
        ? `https://discord.com/oauth2/authorize?client_id=${client.application.id}&permissions=8&scope=bot+applications.commands`
        : support;
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Website').setURL(site),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Invite').setURL(invite),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Docs').setURL(`${site}/commands.html`),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Support').setURL(support),
    );
}

/* ---- the numbers on the About tab ---- */

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let codeStats = null;
/** Lines of code and modules, counted once (they only change on a restart). */
async function countCode() {
    if (codeStats)
        return codeStats;
    let lines = 0;
    const walk = async (dir) => {
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const e of entries) {
            const full = path.join(dir, e.name);
            if (e.isDirectory())
                await walk(full);
            else if (e.name.endsWith('.js'))
                lines += (await readFile(full, 'utf8').catch(() => '')).split('\n').length;
        }
    };
    await walk(DIST);
    const modules = (await readdir(path.join(DIST, 'modules'), { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).length;
    codeStats = { lines, modules };
    return codeStats;
}

/** Slash command count: every subcommand people can pick in the / menu. */
let slashCache = { at: 0, n: 0 };
async function slashCount(client) {
    if (slashCache.n && Date.now() - slashCache.at < 30 * 60_000)
        return slashCache.n;
    const cmds = client.application?.commands?.cache?.size ? client.application.commands.cache : await client.application?.commands?.fetch().catch(() => null);
    let n = 0;
    for (const cmd of cmds?.values?.() ?? []) {
        const subs = (cmd.options ?? []).filter((o) => o.type === 1 || o.type === 2);
        if (!subs.length) {
            n += 1;
            continue;
        }
        for (const o of subs)
            n += o.type === 2 ? (o.options ?? []).length : 1;
    }
    slashCache = { at: Date.now(), n };
    return n;
}

/** CPU used by bounty over a quarter of a second, as a share of one core. */
async function cpuPercent() {
    const start = process.cpuUsage();
    const t = process.hrtime.bigint();
    await new Promise((r) => setTimeout(r, 250));
    const used = process.cpuUsage(start);
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    return Math.min(100, Math.round(((used.user + used.system) / 1000 / ms) * 100));
}

const shortDuration = (ms) => {
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${d ? `${d}d ` : ''}${d || h ? `${h}h ` : ''}${m}m ${s % 60}s`;
};

async function statistics(client) {
    const [code, slash, cpu, app] = await Promise.all([
        countCode(), slashCount(client), cpuPercent(),
        client.application?.fetch?.().catch(() => client.application) ?? null,
    ]);
    const rss = process.memoryUsage().rss;
    return {
        users: client.guilds.cache.reduce((n, g) => n + (g.memberCount ?? 0), 0),
        installs: app?.approximateUserInstallCount ?? null,
        guilds: client.guilds.cache.size,
        commands: flatten(client).length,
        slash,
        lines: code.lines,
        modules: code.modules,
        cpu,
        ram: rss >= 1024 ** 3 ? `${(rss / 1024 ** 3).toFixed(1)}GB` : `${Math.round(rss / 1024 ** 2)}MB`,
        ping: `${Math.max(client.ws.ping, 0).toFixed(2)}ms`,
        uptime: shortDuration(client.uptime ?? 0),
    };
}

/** The whole message for one tab. */
export async function renderBotInfo(client, view = 'about', token = 'x') {
    const [{ banner, logo }, premium] = await Promise.all([
        pictures(client), view === 'about' ? premiumUsers() : null,
    ]);
    // The About tab is a single picture with the banner inside it, so the thin strip and logo go only on the other tabs.
    const files = view === 'about' ? [] : [banner, logo].filter(Boolean);
    const { site, support, premium: premiumUrl } = links();
    const developer = 'https://discord.com/users/1502542760731869235';
    const container = new ContainerBuilder();

    if (banner && view !== 'about') {
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${banner.name}`)));
        container.addSeparatorComponents(rule());
    }

    if (view === 'credits') {
        const dev = ['### Development', `> Founder & developer: [h3sis](${developer})`, '> Design, commands and hosting: h3sis'].join('\n');
        if (logo) {
            container.addSectionComponents(new SectionBuilder()
                .addTextDisplayComponents(text(dev))
                .setThumbnailAccessory(new ThumbnailBuilder().setURL(`attachment://${LOGO}`)));
        }
        else {
            container.addTextDisplayComponents(text(dev));
        }
        container.addSeparatorComponents(rule());
        container.addTextDisplayComponents(text([
            '### Built with',
            `> [discord.js](https://discord.js.org) \`${djsVersion}\` · Discord API`,
            '> [Shoukaku](https://github.com/shipgirlproject/Shoukaku) + Lavalink · music',
            '> [Drizzle ORM](https://orm.drizzle.team) + PostgreSQL · data',
            '> [Sharp](https://sharp.pixelplumbing.com) + [skia-canvas](https://github.com/Brooooooklyn/canvas) · images and cards',
        ].join('\n')));
        container.addSeparatorComponents(rule());
        container.addTextDisplayComponents(text([
            '### Special thanks',
            '> Everyone in the [support server](' + support + ') who reports bugs and suggests features',
            '> Every server and member that uses rival',
            '> Artwork belongs to its original artists',
        ].join('\n')));
        container.addSeparatorComponents(rule());
        container.addTextDisplayComponents(text(`-# Want to be credited here? Join the [support server](${support}) and ask.`));
    }
    else if (isArea(view)) {
        const all = await botwideStats(client);
        const area = all.areas.find((a) => a.id === view);
        const blocks = area ? areaBlocks(area) : [];
        container.addTextDisplayComponents(text("all of **rival's** powerful statistics shown below"));
        container.addSeparatorComponents(rule());
        if (!blocks.length) {
            container.addTextDisplayComponents(text(`### ${AREAS.find(([id]) => id === view)?.[1] ?? 'Statistics'}\n> These numbers could not be read just now. Try again in a minute.`));
        }
        else {
            const [first, ...rest] = blocks;
            if (logo) {
                container.addSectionComponents(new SectionBuilder()
                    .addTextDisplayComponents(text(first))
                    .setThumbnailAccessory(new ThumbnailBuilder().setURL(`attachment://${LOGO}`)));
            }
            else {
                container.addTextDisplayComponents(text(first));
            }
            for (const block of rest)
                container.addTextDisplayComponents(text(block));
            container.addSeparatorComponents(rule());
            const since = view === 'commands' && all.since ? ` Commands have been counted since ${new Date(`${all.since}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}.` : '';
            container.addTextDisplayComponents(text(`-# Across every server rival is in. Refreshed every five minutes.${since} More at ${site}/status`));
        }
    }
    else {
        // The About tab is one picture (hesis, 2026-11-25): the live banner fading into the card, the live pfp,
        // "Stats" and the numbers. Drawn once per run, so it never flashes or reloads.
        const [st, l] = await Promise.all([statistics(client), loadLive(client).catch(() => live)]);
        const bannerBuf = l.bannerFull ?? (await readFile(path.join(ASSETS, 'banner.jpg')).catch(() => null));
        const png = await botInfoPng({
            banner: bannerBuf, avatar: l.avatar, stats: st, premium,
            site: site.replace(/^https?:\/\//, ''),
        }).catch(() => null);
        if (png) {
            files.push(new AttachmentBuilder(png, { name: CARD_PNG }));
            container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${CARD_PNG}`)));
            const since = Math.floor((Date.now() - (client.uptime ?? 0)) / 1000);
            container.addTextDisplayComponents(text(`-# Online since <t:${since}:R> · Run it again for fresh numbers · More at ${site}/status`));
        }
        else {
            container.addTextDisplayComponents(text([
                '### Bot Statistics',
                `> Users: **${num(st.users)}** · Guilds: **${num(st.guilds)}** · Commands: **${num(st.commands)}**`,
                premium != null ? `> Premium Users: **${num(premium)}**` : null,
                '### System Statistics',
                `> CPU: **${st.cpu}%** · RAM: **${st.ram}** · Latency: **${st.ping}** · Uptime: **${st.uptime}**`,
            ].filter(Boolean).join('\n')));
        }
    }

    container.addSeparatorComponents(rule());
    container.addActionRowComponents(menuRow(token, view));
    container.addActionRowComponents(buttonRow(client));
    return { components: [container], flags: MessageFlags.IsComponentsV2, files, attachments: [], keepIcons: true, allowedMentions: { parse: [] } };
}

/** token → who may use the dropdown. */
const owners = new Map();
/** token → the tab on screen, so the live refresh redraws the right one. */
const views = new Map();
const LIVE_FOR = 14 * 60_000; // a slash reply can only be edited for 15 minutes
/**
 * Keeps a /botinfo card live: every 30 seconds for 14 minutes it is redrawn with fresh numbers
 * (premium users, servers, users, CPU, RAM, ping, uptime). Stops early if the message is deleted
 * or can no longer be edited.
 */
export function keepBotInfoLive(client, message, token) {
    // The About tab is a picture now. Redrawing it every 30 seconds made it reload on screen (hesis did not want
    // that), so it is drawn once; "Online since" under it counts up by itself. Only the tab is tracked.
    if (!message?.edit)
        return;
    views.set(token, 'about');
    setTimeout(() => views.delete(token), LIVE_FOR).unref?.();
}
export function newBotInfoToken(owner) {
    const token = Math.random().toString(36).slice(2, 10);
    owners.set(token, owner);
    setTimeout(() => owners.delete(token), 15 * 60_000).unref();
    return token;
}

export function registerBotInfo(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, token]) {
            if (action !== 'view' || !interaction.isStringSelectMenu())
                return;
            const owner = owners.get(token);
            if (!owner) {
                await interaction.reply({ content: 'This card has expired. Run `/bot info` again.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
                return;
            }
            if (owner !== interaction.user.id) {
                await interaction.reply({ content: `That card belongs to <@${owner}>. Run \`/bot info\` yourself to use your own.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => undefined);
                return;
            }
            await interaction.deferUpdate();
            const picked = interaction.values[0];
            const view = picked === 'credits' || isArea(picked) ? picked : 'about';
            if (views.has(token))
                views.set(token, view);
            // attachments: [] drops the old pictures, so switching tabs does not stack copies of the banner.
            await interaction.editReply({ ...(await renderBotInfo(client, view, token)), attachments: [] });
        },
    });
}
