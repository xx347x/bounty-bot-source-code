/**
 * The Valorant card (hesis, 2026-11-24, with a screenshot of another bot's: "update lookups, I like these").
 * One picture, two panels: the account on top (player card, Riot ID, rank icon, peak, region, level, this
 * season's win rate, a chip with rank, RR and leaderboard place, and the last game's RR), then one game at
 * a time (map art, mode, length, when, the result and score, the agent, K / D / A, ACS, damage and
 * headshot %). Under it: ◀ Game N of M ▶, Overview (the last ten games summed up) and a Tracker link.
 *
 * Data: `/v1/valorant/card` (core/lookup/providers/valorant.js, HenrikDev). Pictures come from
 * valorant-api.com's media host by the ids Henrik gives; one that won't load is left out, never faked.
 * Only the person who ran the lookup can page it; a card stays live for 15 minutes.
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags } from 'discord.js';
import { cid } from '../../core/client.js';
import { UsageError } from '../../core/errors.js';
import { emoji, hasIcon } from '../../core/emoji.js';
import { drawCoverImage, ellipsize, fillRound, fontString, loadImage, measure, newCanvas, roundRectPath, toPng } from '../../core/canvaskit.js';
import { bountyApi } from '../../core/lookup/index.js';

const NS = 'valcard';
const SANS = 'BountySans, "Noto Sans", sans-serif';
const W = 900;
const PAD = 16;
const HEAD_H = 150;
const GAME_H = 232;
const H = PAD + HEAD_H + 14 + GAME_H + PAD;
const GREEN = '#5fd38d';
const RED = '#ff5f6d';
const MUTED = '#ab9fa5';
const font = (size, weight = 400) => fontString(SANS, size, { weight });

/* ------------------------------------------------------------------ words */
export function splitRiotId(input) {
    const raw = String(input ?? '').trim();
    const idx = raw.lastIndexOf('#');
    if (idx <= 0 || idx === raw.length - 1)
        throw new UsageError('Give a Riot ID in the form `Name#Tag`.', 'Example: `TenZ#0000`');
    return { name: raw.slice(0, idx).trim(), tag: raw.slice(idx + 1).trim() };
}
const REGIONS = new Set(['na', 'eu', 'ap', 'kr', 'latam', 'br']);
/** `alym#0706`, `na alym#0706` or `alym#0706 na`. */
export function parseInput(args) {
    const words = [...args];
    let affinity = null;
    if (words.length > 1 && REGIONS.has(words[0].toLowerCase()))
        affinity = words.shift().toLowerCase();
    else if (words.length > 1 && REGIONS.has(words.at(-1).toLowerCase()))
        affinity = words.pop().toLowerCase();
    return { ...splitRiotId(words.join(' ')), affinity };
}
function ago(iso) {
    const t = Date.parse(iso ?? '');
    if (!Number.isFinite(t))
        return null;
    const s = Math.max(0, (Date.now() - t) / 1000);
    const unit = (n, w) => `${n} ${w}${n === 1 ? '' : 's'} ago`;
    if (s < 60)
        return 'just now';
    if (s < 3600)
        return unit(Math.floor(s / 60), 'minute');
    if (s < 86400)
        return unit(Math.floor(s / 3600), 'hour');
    if (s < 86400 * 30)
        return unit(Math.floor(s / 86400), 'day');
    return unit(Math.floor(s / (86400 * 30)), 'month');
}
const clock = (ms) => (Number.isFinite(ms) && ms > 0 ? `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}` : null);
const n = (x) => Number(x ?? 0).toLocaleString('en-US');
const resultWord = (g) => (g.result === 'win' ? (g.placement ? '1ST' : 'VICTORY') : g.result === 'draw' ? 'DRAW' : g.result === 'place' ? ordinal(g.placement) : 'DEFEAT');
const resultColour = (g) => (g.result === 'win' ? GREEN : g.result === 'loss' ? RED : '#dccdd4');
function ordinal(k) {
    if (!k)
        return '—';
    const s = ['TH', 'ST', 'ND', 'RD'];
    const v = k % 100;
    return `${k}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/* ---------------------------------------------------------------- drawing */
function shade(ctx, x, y, w, h, r, stops) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    for (const [at, c] of stops)
        g.addColorStop(at, c);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
}
function rim(ctx, x, y, w, h, r) {
    roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();
}
function text(ctx, s, x, y, size, colour, weight = 400) {
    ctx.font = font(size, weight);
    ctx.fillStyle = colour;
    ctx.fillText(s, x, y);
    return measure(font(size, weight), s);
}
function pill(ctx, s, x, y, colour = '#f2f2f5', bg = 'rgba(255,255,255,0.10)') {
    const f = font(14, 600);
    const w = measure(f, s) + 22;
    fillRound(ctx, x, y, w, 28, 14, bg);
    ctx.font = f;
    ctx.fillStyle = colour;
    ctx.fillText(s, x + 11, y + 19);
    return w;
}

async function drawHead(ctx, d, imgs) {
    const x = PAD, y = PAD, w = W - PAD * 2, h = HEAD_H;
    fillRound(ctx, x, y, w, h, 18, '#17161c');
    if (imgs.wide) {
        ctx.save();
        ctx.globalAlpha = 0.55;
        drawCoverImage(ctx, imgs.wide, x, y, w, h, 18);
        ctx.restore();
    }
    shade(ctx, x, y, w, h, 18, [[0, 'rgba(20,15,18,0.94)'], [0.55, 'rgba(20,15,18,0.80)'], [1, 'rgba(20,15,18,0.45)']]);
    rim(ctx, x, y, w, h, 18);
    const av = 102;
    const ax = x + 22, ay = y + (h - av) / 2;
    if (imgs.small)
        drawCoverImage(ctx, imgs.small, ax, ay, av, av, 18);
    else
        fillRound(ctx, ax, ay, av, av, 18, '#2a2832');
    const tx = ax + av + 22;
    const maxName = w - (tx - x) - 60;
    const nameText = ellipsize(font(30, 700), `${d.name}#${d.tag}`, maxName);
    const nw = text(ctx, nameText, tx, y + 50, 30, '#ffffff', 700);
    if (imgs.rank)
        ctx.drawImage(imgs.rank, tx + nw + 10, y + 26, 30, 30);
    const r = d.rank;
    const facts = [
        r?.peak ? `${r.peak} Peak` : null,
        `${String(d.region).toUpperCase()} Region`,
        d.platform === 'console' ? 'Console' : null,
        d.level != null ? `Level ${n(d.level)}` : null,
        r?.games ? `${Math.round((r.wins / r.games) * 100)}% WR` : null,
    ].filter(Boolean).join('  ·  ');
    text(ctx, ellipsize(font(16), facts, w - (tx - x) - 24), tx, y + 80, 16, MUTED);
    let cx = tx;
    const cy = y + 98;
    if (r && !r.unranked) {
        cx += pill(ctx, [r.tier, `${r.rr} RR`, r.leaderboard ? `#${n(r.leaderboard)}` : null].filter(Boolean).join(' · '), cx, cy) + 10;
        if (Number.isFinite(Number(r.last_change)))
            text(ctx, `${r.last_change >= 0 ? '+' : ''}${r.last_change} last game`, cx, cy + 19, 14, r.last_change >= 0 ? GREEN : RED, 600);
    }
    else {
        pill(ctx, 'Unranked this act', cx, cy, '#dccdd4');
    }
}

async function drawGame(ctx, g, imgs) {
    const x = PAD, y = PAD + HEAD_H + 14, w = W - PAD * 2, h = GAME_H;
    fillRound(ctx, x, y, w, h, 18, '#171215');
    if (imgs.map) {
        ctx.save();
        ctx.globalAlpha = 0.7;
        drawCoverImage(ctx, imgs.map, x, y, w, h, 18);
        ctx.restore();
    }
    shade(ctx, x, y, w, h, 18, [[0, 'rgba(18,13,16,0.92)'], [0.5, 'rgba(18,13,16,0.62)'], [1, 'rgba(18,13,16,0.30)']]);
    rim(ctx, x, y, w, h, 18);
    const lx = x + 24;
    text(ctx, ellipsize(font(26, 700), g.map, 420), lx, y + 44, 26, '#ffffff', 700);
    text(ctx, [g.mode, clock(g.length_ms), ago(g.started_at)].filter(Boolean).join('     '), lx, y + 72, 15, MUTED);
    // result and score, right
    const rx = x + w - 24;
    ctx.textAlign = 'right';
    text(ctx, resultWord(g), rx, y + 40, 15, resultColour(g), 700);
    if (g.score)
        text(ctx, g.score, rx, y + 82, 38, '#ffffff', 700);
    ctx.textAlign = 'left';
    // agent, K/D/A, ACS · DMG · HS
    const ag = 92, agy = y + h - ag - 24;
    if (imgs.agent)
        drawCoverImage(ctx, imgs.agent, lx, agy, ag, ag, 14);
    else
        fillRound(ctx, lx, agy, ag, ag, 14, 'rgba(255,255,255,0.06)');
    const sx = lx + ag + 20;
    text(ctx, g.agent.toUpperCase(), sx, agy + 18, 14, MUTED, 600);
    const kda = `${g.kills} / ${g.deaths} / ${g.assists}`;
    const kw = text(ctx, kda, sx, agy + 52, 28, '#ffffff', 700);
    text(ctx, 'KDA', sx + kw + 8, agy + 52, 15, MUTED, 600);
    let mx = sx;
    for (const [label, value] of [['ACS', g.acs], ['DMG', g.damage ? n(g.damage) : null], ['HS', g.hs != null ? `${g.hs}%` : null]]) {
        if (value == null)
            continue;
        mx += text(ctx, label, mx, agy + 84, 14, MUTED, 600) + 6;
        mx += text(ctx, String(value), mx, agy + 84, 15, '#ffffff', 600) + 18;
    }
}

async function drawOverview(ctx, d, imgs) {
    const x = PAD, y = PAD + HEAD_H + 14, w = W - PAD * 2, h = GAME_H;
    fillRound(ctx, x, y, w, h, 18, '#171215');
    rim(ctx, x, y, w, h, 18);
    const games = d.matches;
    const lx = x + 24;
    text(ctx, games.length ? `Last ${games.length} game${games.length === 1 ? '' : 's'}` : 'No recent games', lx, y + 42, 22, '#ffffff', 700);
    if (!games.length) {
        text(ctx, 'Henrik has no recent matches stored for this account.', lx, y + 72, 15, MUTED);
        return;
    }
    const wins = games.filter((g) => g.result === 'win').length;
    const losses = games.filter((g) => g.result === 'loss').length;
    const sum = (k) => games.reduce((s, g) => s + Number(g[k] ?? 0), 0);
    const k = sum('kills'), de = sum('deaths'), a = sum('assists');
    const withAcs = games.filter((g) => g.acs != null);
    const withHs = games.filter((g) => g.hs != null);
    const stats = [
        ['Record', `${wins}W ${losses}L`],
        ['K/D', de ? (k / de).toFixed(2) : String(k)],
        ['Avg KDA', `${Math.round(k / games.length)} / ${Math.round(de / games.length)} / ${Math.round(a / games.length)}`],
        ['Avg ACS', withAcs.length ? String(Math.round(withAcs.reduce((s, g) => s + g.acs, 0) / withAcs.length)) : '—'],
        ['HS%', withHs.length ? `${Math.round(withHs.reduce((s, g) => s + g.hs, 0) / withHs.length)}%` : '—'],
    ];
    const colW = (w - 48) / stats.length;
    stats.forEach(([label, value], i) => {
        const sx = lx + i * colW;
        text(ctx, label, sx, y + 80, 14, MUTED, 600);
        text(ctx, value, sx, y + 110, 22, '#ffffff', 700);
    });
    // results strip, oldest on the left
    const sq = 30, gap = 8;
    let px = lx;
    const py = y + 140;
    for (const g of [...games].reverse()) {
        fillRound(ctx, px, py, sq, sq, 7, g.result === 'win' ? 'rgba(95,211,141,0.85)' : g.result === 'loss' ? 'rgba(255,95,109,0.85)' : 'rgba(220,205,212,0.5)');
        ctx.font = font(13, 700);
        ctx.fillStyle = '#101015';
        ctx.textAlign = 'center';
        ctx.fillText(g.result === 'win' ? 'W' : g.result === 'loss' ? 'L' : g.result === 'draw' ? 'D' : String(g.placement ?? '?'), px + sq / 2, py + 20);
        ctx.textAlign = 'left';
        px += sq + gap;
    }
    // most played agent
    const counts = new Map();
    for (const g of games)
        counts.set(g.agent, (counts.get(g.agent) ?? 0) + 1);
    const [top, times] = [...counts.entries()].sort((p, q) => q[1] - p[1])[0];
    const pick = games.find((g) => g.agent === top);
    const icon = imgs.agents.get(pick?.agent_image);
    const ax = x + w - 24 - 60;
    if (icon)
        drawCoverImage(ctx, icon, ax, py - 14, 60, 60, 12);
    ctx.textAlign = 'right';
    text(ctx, 'Most played', ax - 12, py + 8, 13, MUTED, 600);
    text(ctx, `${top} · ${times}`, ax - 12, py + 32, 17, '#ffffff', 700);
    ctx.textAlign = 'left';
}

/** page -1 is the overview, 0… are the games newest first. */
export async function renderValorant(d, page) {
    const game = page >= 0 ? d.matches[page] : null;
    const [small, wide, rank, map, agent, ...agentImgs] = await Promise.all([
        loadImage(d.card_small), loadImage(d.card_wide), loadImage(d.rank?.icon ?? d.rank?.peak_icon ?? null),
        game ? loadImage(game.map_image) : null, game ? loadImage(game.agent_image) : null,
        ...(page < 0 ? [...new Set(d.matches.map((g) => g.agent_image))].map((u) => loadImage(u).then((img) => [u, img])) : []),
    ]);
    const { canvas, ctx } = await newCanvas(W, H, 2);
    await drawHead(ctx, d, { small, wide, rank });
    if (game)
        await drawGame(ctx, game, { map, agent });
    else
        await drawOverview(ctx, d, { agents: new Map(agentImgs) });
    return toPng(canvas);
}

/* -------------------------------------------------------------- the card */
const sessions = new Map();
function open(data, owner) {
    const token = Math.random().toString(36).slice(2, 10);
    sessions.set(token, { data, owner });
    setTimeout(() => sessions.delete(token), 15 * 60_000).unref();
    return token;
}
const trackerUrl = (d) => `https://tracker.gg/valorant/profile/riot/${encodeURIComponent(`${d.name}#${d.tag}`)}/overview`;

async function message(d, token, page) {
    const games = d.matches.length;
    const at = games ? Math.min(Math.max(page, -1), games - 1) : -1;
    const png = await renderValorant(d, at);
    const file = new AttachmentBuilder(png, { name: 'valorant.png' });
    const c = new ContainerBuilder()
        .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://valorant.png')
        .setDescription(`${d.name}#${d.tag}${at >= 0 ? ` — ${d.matches[at].map}, ${d.matches[at].mode}` : ' — overview'}`)));
    if (games) {
        const go = (to, glyph, off) => new ButtonBuilder().setCustomId(cid.build(NS, 'pg', token, to)).setStyle(ButtonStyle.Secondary).setEmoji(emoji(glyph)).setDisabled(off);
        c.addActionRowComponents(new ActionRowBuilder().addComponents(
            go(Math.max(at - 1, 0), 'back', at <= 0),
            new ButtonBuilder().setCustomId(cid.build(NS, 'noop', token)).setStyle(ButtonStyle.Secondary).setDisabled(true)
                .setLabel(at >= 0 ? `Game ${at + 1} of ${games}` : `${games} recent game${games === 1 ? '' : 's'}`),
            go(Math.min(at + 1, games - 1), 'next', at >= games - 1),
        ));
    }
    const tracker = new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(trackerUrl(d)).setLabel('Tracker');
    if (hasIcon('brand_valorant'))
        tracker.setEmoji(emoji('brand_valorant'));
    const row = new ActionRowBuilder();
    if (games)
        row.addComponents(new ButtonBuilder().setCustomId(cid.build(NS, 'pg', token, at >= 0 ? -1 : 0)).setStyle(ButtonStyle.Secondary).setLabel(at >= 0 ? 'Overview' : 'Games'));
    row.addComponents(tracker);
    c.addActionRowComponents(row);
    return { components: [c], files: [file], attachments: [], flags: MessageFlags.IsComponentsV2, keepIcons: true, allowedMentions: { parse: [] } };
}

/** `,valorant alym#0706` and `lookup valorant account alym#0706`: the card, opening on the newest game. */
export async function valorantCard(ctx) {
    if (!ctx.args.length)
        throw new UsageError('Give a Riot ID.', 'Example: `valorant TenZ#0000` (add a region like `na` to look somewhere else).');
    const { name, tag, affinity } = parseInput(ctx.args);
    const data = await bountyApi('/v1/valorant/card', { name, tag, ...(affinity ? { affinity } : {}) }, 120);
    const token = open(data, ctx.author.id);
    return ctx.send(await message(data, token, 0));
}

export function registerValorantCard(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, token, page]) {
            if (action === 'noop')
                return interaction.deferUpdate().catch(() => undefined);
            const s = sessions.get(token);
            if (!s)
                return interaction.reply({ content: `${emoji('warn2_amber')} This card has expired. Run the lookup again.`, flags: MessageFlags.Ephemeral });
            if (s.owner && interaction.user.id !== s.owner)
                return interaction.reply({ content: `${emoji('warn2_amber')} That card belongs to <@${s.owner}>. Run the lookup yourself to open your own.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
            await interaction.deferUpdate();
            await interaction.editReply(await message(s.data, token, Number(page) || 0));
        },
    });
}
