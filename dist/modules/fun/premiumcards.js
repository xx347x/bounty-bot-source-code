/**
 * Premium cards: three pictures in bounty's own designs, made from a member's name and avatar.
 *
 *   /generate wanted         an old-west wanted poster with a reward
 *   /generate trading-card   a collectable card with stats worked out from the account
 *   /generate award          a certificate for whatever you say they earned
 *
 * None of these copies another product's look: every shape here is drawn below. Each one is a
 * Premium command (`premium: true` where they are registered in commands/generate.js).
 */
import { UsageError } from '../../core/errors.js';
import { clamp, drawCoverImage, ellipsize, fillRound, loadImage, measure, newCanvas, roundRectPath, toPng } from '../../core/canvaskit.js';

const SERIF = 'BountySerif, "Liberation Serif", serif';
const SANS = 'BountySans, sans-serif';
const BLOCK = 'BountyImpact, BountySans, sans-serif';

/** A small repeatable random stream, so the same person always gets the same card. */
function seeded(text) {
    let h = 2166136261;
    for (const ch of String(text))
        h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return () => {
        h += 0x6D2B79F5;
        let t = Math.imul(h ^ (h >>> 15), 1 | h);
        t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Who the card is about: { id, name, handle, avatar (an image or null), createdAt, joinedAt, role }. */
export async function subjectOf(ctx, user, member = null) {
    const who = user ?? ctx.author;
    const m = member && typeof member.displayAvatarURL === 'function' ? member
        : who.id === ctx.author.id && ctx.member && typeof ctx.member.displayAvatarURL === 'function' ? ctx.member
            : await ctx.guild?.members.fetch(who.id).catch(() => null) ?? null;
    const url = (m ?? who).displayAvatarURL({ extension: 'png', size: 512, forceStatic: true });
    const top = m?.roles?.highest && m.roles.highest.id !== ctx.guild?.id ? m.roles.highest : null;
    return {
        id: who.id,
        name: m?.displayName ?? who.globalName ?? who.username,
        handle: who.username,
        avatar: await loadImage(url).catch(() => null),
        createdAt: who.createdAt ?? new Date(who.createdTimestamp ?? Date.now()),
        joinedAt: m?.joinedAt ?? null,
        role: top ? { name: top.name, colour: top.color ? `#${top.color.toString(16).padStart(6, '0')}` : null } : null,
    };
}

const centre = (ctx, text, x, y) => { ctx.textAlign = 'center'; ctx.fillText(text, x, y); ctx.textAlign = 'left'; };
/** Shrinks the size until the text fits the width (down to `min`), then cuts it with an ellipsis. */
function fitFont(make, text, maxWidth, size, min) {
    let s = size;
    while (s > min && measure(make(s), text) > maxWidth)
        s -= 1;
    return { font: make(s), text: ellipsize(make(s), text, maxWidth), size: s };
}
function wrap(font, text, maxWidth, maxLines) {
    const lines = [];
    let line = '';
    for (const word of String(text).split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (measure(font, next) <= maxWidth) { line = next; continue; }
        if (line)
            lines.push(line);
        line = word;
        if (lines.length === maxLines)
            break;
    }
    if (line && lines.length < maxLines)
        lines.push(line);
    else if (lines.length === maxLines)
        lines[maxLines - 1] = ellipsize(font, `${lines[maxLines - 1]} …`, maxWidth);
    return lines.map((l) => ellipsize(font, l, maxWidth));
}
/** The avatar in one flat tint (sepia for the poster), drawn into a rectangle. */
function tinted(ctx, img, x, y, w, h, tint) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    if (img)
        drawCoverImage(ctx, img, x, y, w, h, 0);
    else { ctx.fillStyle = '#8a8a8a'; ctx.fillRect(x, y, w, h); }
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = '#808080';
    ctx.fillRect(x, y, w, h);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = tint;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
}

/* ------------------------------------------------------------------ wanted poster */

export function readReward(raw) {
    if (raw == null || String(raw).trim() === '')
        return null;
    const m = /^\$?\s*([\d.,]+)\s*([kmb])?$/i.exec(String(raw).trim());
    if (!m)
        throw new UsageError('Give the reward as a number, like `50000` or `2.5m`.');
    const n = Number(m[1].replace(/,/g, '')) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]?.toLowerCase()] ?? 1);
    if (!Number.isFinite(n) || n < 0)
        throw new UsageError('Give the reward as a number, like `50000` or `2.5m`.');
    return Math.min(Math.round(n), 999_999_999_999);
}

export async function drawWanted(subject, { reward = null, crime = '' } = {}) {
    const W = 600, H = 820;
    const { canvas, ctx } = await newCanvas(W, H);
    const rand = seeded(`wanted:${subject.id}`);
    // Paper: a warm base, darker towards the edges, with specks and a few creases.
    ctx.fillStyle = '#e3cf9f';
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W / 2, H / 2, 120, W / 2, H / 2, 560);
    glow.addColorStop(0, 'rgba(255,244,214,.55)');
    glow.addColorStop(1, 'rgba(96,62,24,.55)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 900; i += 1) {
        ctx.fillStyle = `rgba(74,48,20,${(0.03 + rand() * 0.09).toFixed(3)})`;
        ctx.fillRect(rand() * W, rand() * H, 1 + rand() * 2.2, 1 + rand() * 2.2);
    }
    ctx.strokeStyle = 'rgba(90,60,25,.13)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 5; i += 1) {
        ctx.beginPath();
        ctx.moveTo(rand() * W, 0);
        ctx.lineTo(rand() * W, H);
        ctx.stroke();
    }
    const ink = '#3a2410';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 5;
    ctx.strokeRect(22, 22, W - 44, H - 44);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(32, 32, W - 64, H - 64);
    ctx.fillStyle = ink;
    ctx.font = `400 124px ${BLOCK}`;
    centre(ctx, 'WANTED', W / 2, 152);
    ctx.font = `700 28px ${SERIF}`;
    centre(ctx, 'DEAD  OR  ALIVE', W / 2, 192);
    // The picture, in sepia, in a double frame.
    const px = 150, py = 214, ps = 300;
    ctx.fillStyle = ink;
    ctx.fillRect(px - 8, py - 8, ps + 16, ps + 16);
    tinted(ctx, subject.avatar, px, py, ps, ps, '#ecd0a4');
    ctx.strokeStyle = 'rgba(227,207,159,.8)';
    ctx.lineWidth = 2;
    ctx.strokeRect(px + 6, py + 6, ps - 12, ps - 12);
    // Name, what for, and the reward.
    const why = String(crime ?? '').trim();
    const whyFont = `italic 400 22px ${SERIF}`;
    const whyLines = why ? wrap(whyFont, `For ${why.replace(/^for\s+/i, '')}`, W - 130, 2) : [];
    // Everything under the picture moves down a little when there are fewer lines, so it stays centred.
    let y = 586 + (2 - whyLines.length) * 14;
    const name = fitFont((s) => `400 ${s}px ${BLOCK}`, subject.name.toUpperCase(), W - 120, 56, 28);
    ctx.fillStyle = ink;
    ctx.font = name.font;
    centre(ctx, name.text, W / 2, y);
    ctx.font = whyFont;
    for (const line of whyLines) {
        y += 28;
        centre(ctx, line, W / 2, y);
    }
    ctx.fillRect(110, y + 16, W - 220, 2);
    ctx.font = `700 22px ${SERIF}`;
    centre(ctx, 'R E W A R D', W / 2, y + 46);
    const amount = reward ?? Math.round((5 + rand() * 995)) * 1000;
    const sum = fitFont((s) => `400 ${s}px ${BLOCK}`, `${amount.toLocaleString('en-GB')} COINS`, W - 120, 50, 26);
    ctx.font = sum.font;
    centre(ctx, sum.text, W / 2, y + 46 + 54);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ trading card */

export const RARITIES = [
    { key: 'common', label: 'Common', from: '#8d939e', to: '#c9ced6' },
    { key: 'rare', label: 'Rare', from: '#3f7de0', to: '#7fd0ff' },
    { key: 'epic', label: 'Epic', from: '#8a4be0', to: '#e08bff' },
    { key: 'legendary', label: 'Legendary', from: '#e09a1f', to: '#ffe27a' },
];
/** Older accounts are rarer: under a year common, then rare, epic from four years, legendary from seven. */
export function rarityOf(createdAt, now = Date.now()) {
    const years = (now - new Date(createdAt).getTime()) / (365.25 * 86_400_000);
    return RARITIES[years >= 7 ? 3 : years >= 4 ? 2 : years >= 1 ? 1 : 0];
}
export const STAT_NAMES = ['Yap', 'Aura', 'Luck', 'Lurk'];
/** Four stats from 1 to 99 that are always the same for the same account. */
export function statsFor(id) {
    const rand = seeded(`card:${id}`);
    return STAT_NAMES.map((name) => ({ name, value: 1 + Math.floor(rand() * 99) }));
}

export async function drawTradingCard(subject, { now = Date.now() } = {}) {
    const W = 520, H = 740;
    const { canvas, ctx } = await newCanvas(W, H);
    const rarity = rarityOf(subject.createdAt, now);
    const edge = ctx.createLinearGradient(0, 0, W, H);
    edge.addColorStop(0, rarity.from);
    edge.addColorStop(0.5, rarity.to);
    edge.addColorStop(1, rarity.from);
    fillRound(ctx, 0, 0, W, H, 30, edge);
    fillRound(ctx, 10, 10, W - 20, H - 20, 22, '#0d0d10');
    // Header: name and rarity.
    const name = fitFont((s) => `700 ${s}px ${SANS}`, subject.name, W - 190, 30, 18);
    ctx.fillStyle = '#ffffff';
    ctx.font = name.font;
    ctx.fillText(name.text, 34, 60);
    ctx.font = `600 13px ${SANS}`;
    const tagW = measure(ctx.font, rarity.label.toUpperCase()) + 22;
    const tag = ctx.createLinearGradient(W - 34 - tagW, 0, W - 34, 0);
    tag.addColorStop(0, rarity.from);
    tag.addColorStop(1, rarity.to);
    fillRound(ctx, W - 34 - tagW, 40, tagW, 26, 13, tag);
    ctx.fillStyle = '#0d0d10';
    centre(ctx, rarity.label.toUpperCase(), W - 34 - tagW / 2, 58);
    // The picture.
    const ax = 34, ay = 84, aw = W - 68, ah = 330;
    if (subject.avatar)
        drawCoverImage(ctx, subject.avatar, ax, ay, aw, ah, 16);
    else
        fillRound(ctx, ax, ay, aw, ah, 16, '#26262c');
    ctx.save();
    roundRectPath(ctx, ax, ay, aw, ah, 16);
    ctx.clip();
    const shade = ctx.createLinearGradient(0, ay + ah - 110, 0, ay + ah);
    shade.addColorStop(0, 'rgba(13,13,16,0)');
    shade.addColorStop(1, 'rgba(13,13,16,.85)');
    ctx.fillStyle = shade;
    ctx.fillRect(ax, ay + ah - 110, aw, 110);
    ctx.restore();
    ctx.lineWidth = 2;
    ctx.strokeStyle = edge;
    roundRectPath(ctx, ax, ay, aw, ah, 16);
    ctx.stroke();
    ctx.fillStyle = '#d7d7dc';
    ctx.font = `500 15px ${SANS}`;
    ctx.fillText(ellipsize(ctx.font, `@${subject.handle}`, aw - 40), ax + 18, ay + ah - 18);
    // Facts.
    const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Unknown');
    const facts = [['On Discord since', day(subject.createdAt)], ...(subject.joinedAt ? [['Joined here', day(subject.joinedAt)]] : []), ...(subject.role ? [['Top role', subject.role.name]] : [])];
    let y = ay + ah + 36;
    for (const [label, value] of facts.slice(0, 3)) {
        ctx.fillStyle = '#8d8d93';
        ctx.font = `500 15px ${SANS}`;
        ctx.fillText(label, 34, y);
        ctx.fillStyle = '#ececee';
        ctx.font = `600 15px ${SANS}`;
        ctx.textAlign = 'right';
        ctx.fillText(ellipsize(ctx.font, value, 250), W - 34, y);
        ctx.textAlign = 'left';
        y += 28;
    }
    // Stats, two to a row.
    const stats = statsFor(subject.id);
    const top = H - 34 - 2 * 62;
    stats.forEach((s, i) => {
        const bx = 34 + (i % 2) * ((W - 68 + 14) / 2);
        const by = top + Math.floor(i / 2) * 62;
        const bw = (W - 68 - 14) / 2;
        fillRound(ctx, bx, by, bw, 50, 12, '#17171b');
        ctx.fillStyle = '#8d8d93';
        ctx.font = `600 12px ${SANS}`;
        ctx.fillText(s.name.toUpperCase(), bx + 14, by + 21);
        fillRound(ctx, bx + 14, by + 31, bw - 80, 6, 3, '#26262c');
        const bar = ctx.createLinearGradient(bx + 14, 0, bx + bw - 66, 0);
        bar.addColorStop(0, rarity.from);
        bar.addColorStop(1, rarity.to);
        fillRound(ctx, bx + 14, by + 31, Math.max(6, (bw - 80) * clamp(s.value / 99, 0, 1)), 6, 3, bar);
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 22px ${SANS}`;
        ctx.textAlign = 'right';
        ctx.fillText(String(s.value), bx + bw - 14, by + 34);
        ctx.textAlign = 'left';
    });
    return toPng(canvas);
}

/* ------------------------------------------------------------------ award certificate */

export async function drawAward(subject, { title, from = '', date = new Date() } = {}) {
    const what = String(title ?? '').trim();
    if (!what)
        throw new UsageError('Say what the award is for.', 'Example: `/generate award title: Most messages at 4am`');
    const W = 900, H = 620;
    const { canvas, ctx } = await newCanvas(W, H);
    ctx.fillStyle = '#f6f1e4';
    ctx.fillRect(0, 0, W, H);
    const wash = ctx.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, 620);
    wash.addColorStop(0, 'rgba(255,255,255,.7)');
    wash.addColorStop(1, 'rgba(214,196,150,.45)');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, W, H);
    const gold = '#a67c1a', ink = '#23201a';
    ctx.strokeStyle = gold;
    ctx.lineWidth = 6;
    ctx.strokeRect(24, 24, W - 48, H - 48);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(36, 36, W - 72, H - 72);
    // Corner flourishes: a quarter ring in each corner.
    for (const [cx, cy, start] of [[36, 36, 0], [W - 36, 36, 0.5], [W - 36, H - 36, 1], [36, H - 36, 1.5]]) {
        ctx.beginPath();
        ctx.arc(cx, cy, 26, start * Math.PI, (start + 0.5) * Math.PI);
        ctx.stroke();
    }
    ctx.fillStyle = gold;
    ctx.font = `700 17px ${SANS}`;
    centre(ctx, 'C E R T I F I C A T E   O F   A C H I E V E M E N T', W / 2, 96);
    ctx.fillStyle = ink;
    ctx.font = `italic 400 22px ${SERIF}`;
    centre(ctx, 'This is proudly presented to', W / 2, 150);
    // Avatar in a gold ring, then the name.
    const size = 104, ax = W / 2 - size / 2, ay = 172;
    ctx.beginPath();
    ctx.arc(W / 2, ay + size / 2, size / 2 + 6, 0, Math.PI * 2);
    ctx.fillStyle = gold;
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(W / 2, ay + size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
    if (subject.avatar)
        ctx.drawImage(subject.avatar, ax, ay, size, size);
    else { ctx.fillStyle = '#cfc7b2'; ctx.fillRect(ax, ay, size, size); }
    ctx.restore();
    const name = fitFont((s) => `700 ${s}px ${SERIF}`, subject.name, W - 220, 58, 30);
    ctx.fillStyle = ink;
    ctx.font = name.font;
    centre(ctx, name.text, W / 2, 348);
    ctx.fillStyle = gold;
    ctx.fillRect(W / 2 - 170, 366, 340, 2);
    ctx.fillStyle = ink;
    ctx.font = `italic 400 22px ${SERIF}`;
    centre(ctx, 'for', W / 2, 402);
    const font = `700 30px ${SERIF}`;
    ctx.font = font;
    let y = 444;
    for (const line of wrap(font, what, W - 200, 2)) {
        centre(ctx, line, W / 2, y);
        y += 38;
    }
    // Date on the left, who gave it on the right, a seal in the middle.
    const base = H - 78;
    ctx.fillStyle = ink;
    ctx.fillRect(90, base, 220, 1.5);
    ctx.fillRect(W - 310, base, 220, 1.5);
    ctx.font = `400 18px ${SERIF}`;
    centre(ctx, new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), 200, base - 10);
    centre(ctx, ellipsize(ctx.font, from || 'rival', 210), W - 200, base - 10);
    ctx.fillStyle = '#6b6658';
    ctx.font = `500 13px ${SANS}`;
    centre(ctx, 'DATE', 200, base + 20);
    centre(ctx, 'AWARDED BY', W - 200, base + 20);
    // The seal: a 16-point star with a ring.
    ctx.save();
    ctx.translate(W / 2, base - 8);
    ctx.fillStyle = gold;
    ctx.beginPath();
    for (let i = 0; i < 32; i += 1) {
        const r = i % 2 ? 30 : 38;
        const a = (i / 32) * Math.PI * 2;
        ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#f6f1e4';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return toPng(canvas);
}
