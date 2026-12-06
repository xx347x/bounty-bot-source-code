/**
 * Fake Discord server views, used by `/generate fake-discord-server`.
 *
 *   mobile-profile   the iPhone server sheet: banner, icon, name and badge, description,
 *                    "Discoverable Server" pill, online/members, Boosts/Invite/Notifications, menus
 *   mobile-invite    the iPhone invite screen: splash behind, "You've been invited to join" card
 *                    (or "You're already a member of"), Accept Invite with the inviter's avatar
 *   desktop-invite   the invite embed in a desktop chat, under the message that posted the link
 *   desktop-profile  the desktop server profile card
 *
 * Mobile sizes were measured from iPhone screenshots (390pt wide, drawn at 3x = 1170px like them);
 * desktop ones follow Discord's desktop client at 2x. No watermark; the disclosure goes under the
 * picture like every other generator.
 *
 * renderFakeServer(s) → PNG Buffer, s = {
 *   view, name, description, icon?, banner?, splash?: Image, online, members, boosts,
 *   badge: 'discoverable'|'verified'|'partnered'|null, member: boolean, settings: boolean,
 *   time: '13:21', code: 'abc', created?: Date,
 *   inviter?: { name, avatar?: Image }, unread?: boolean,
 * }
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvasLib, drawCircleImage, ellipsize, emojiAt, fillRound, fontString, loadEmojiImage, measure, newCanvas, roundRectPath, toPng } from './canvaskit.js';

const FAMILY = '"gg sans", BountySans, "Noto Sans", Arial, sans-serif';
const SF = '"SF Pro Text", BountySans, Arial, sans-serif';
const f = (size, weight = 400, fam = FAMILY) => fontString(fam, size, { weight });
const num = (n) => Number(n ?? 0).toLocaleString('en-US');
const C = {
    sheet: '#393a41', chip: '#44454c', card: '#404148', cardLine: '#4b4b53', inviteCard: '#242429', second: '#323237',
    text: '#ffffff', body: '#dbdee1', muted: '#b5bac1', dim: '#949ba4', green: '#23a55a', grey: '#80848e', blurple: '#5865f2', pink: '#ff73fa',
};


/* ---- text with emoji: names like "i love you /bby 🖤" draw the emoji as a picture (Twemoji) ---- */
const EMOJI = new Map();
function segments(text) {
    const out = [];
    let buf = '';
    const str = String(text ?? '');
    for (let i = 0; i < str.length;) {
        const e = emojiAt(str, i);
        if (e) {
            if (buf)
                out.push({ t: buf });
            buf = '';
            out.push({ t: e, emoji: true });
            i += e.length;
        }
        else {
            const ch = String.fromCodePoint(str.codePointAt(i));
            buf += ch;
            i += ch.length;
        }
    }
    if (buf)
        out.push({ t: buf });
    return out;
}
const sizeOf = (font) => Number(String(font).match(/(\d+(?:\.\d+)?)px/)?.[1] ?? 16);
function measureE(font, text) {
    const size = sizeOf(font);
    return segments(text).reduce((w, sg) => w + (sg.emoji ? size * 1.2 : measure(font, sg.t)), 0);
}
/** fillText that draws emoji as pictures. `align` is 'left' or 'center'; the font must already be set. */
function fillE(ctx, text, x, y, align = 'left') {
    const font = ctx.font;
    const size = sizeOf(font);
    const prev = ctx.textAlign;
    ctx.textAlign = 'left';
    let cx = align === 'center' ? x - measureE(font, text) / 2 : x;
    for (const sg of segments(text)) {
        if (sg.emoji) {
            const img = EMOJI.get(sg.t);
            if (img)
                ctx.drawImage(img, cx + size * 0.1, y - size * 0.86, size, size);
            cx += size * 1.2;
        }
        else {
            ctx.fillText(sg.t, cx, y);
            cx += measure(font, sg.t);
        }
    }
    ctx.textAlign = prev;
}
async function preloadEmoji(...texts) {
    const wanted = new Set(texts.flatMap((t) => segments(t).filter((sg) => sg.emoji).map((sg) => sg.t)));
    await Promise.all([...wanted].filter((e) => !EMOJI.has(e)).map(async (e) => {
        const img = await loadEmojiImage({ char: e }).catch(() => null);
        if (img)
            EMOJI.set(e, img);
    }));
}

function wrap(font, text, maxW, maxLines) {
    const lines = [];
    for (const para of String(text ?? '').split(/\r?\n/)) {
        let line = '';
        for (const word of para.split(/\s+/).filter(Boolean)) {
            const next = line ? `${line} ${word}` : word;
            if (line && measureE(font, next) > maxW) {
                lines.push(line);
                line = word;
            }
            else
                line = next;
        }
        if (line)
            lines.push(line);
    }
    if (lines.length > maxLines) {
        const kept = lines.slice(0, maxLines);
        kept[maxLines - 1] = ellipsize(font, `${kept[maxLines - 1]} …`, maxW);
        return kept;
    }
    return lines.map((l) => (measureE(font, l) > maxW ? ellipsize(font, l, maxW) : l));
}

/** Cover-fit an image into a box (no rounding; clip first if needed). */
function cover(ctx, img, x, y, w, h) {
    const s = Math.max(w / img.width, h / img.height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.drawImage(img, x + (w - img.width * s) / 2, y + (h - img.height * s) / 2, img.width * s, img.height * s);
    ctx.restore();
}

/** The server icon in a rounded square; no icon → blurple with the name's initials. */
function icon(ctx, img, x, y, size, radius, name) {
    ctx.save();
    roundRectPath(ctx, x, y, size, size, radius);
    ctx.clip();
    if (img)
        cover(ctx, img, x, y, size, size);
    else {
        ctx.fillStyle = C.blurple;
        ctx.fillRect(x, y, size, size);
        const initials = String(name ?? '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 3);
        ctx.fillStyle = '#ffffff';
        ctx.font = f(Math.round(size * 0.32), 600);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(initials, x + size / 2, y + size / 2 + 1);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();
}

/** Discord's scalloped server badge: white with a globe (discoverable), green tick (verified), blurple tick (partnered). */
function badge(ctx, kind, cx, cy, r) {
    if (!kind)
        return;
    const fill = kind === 'verified' ? '#23a55a' : kind === 'partnered' ? '#5865f2' : '#ffffff';
    ctx.save();
    ctx.fillStyle = fill;
    ctx.beginPath();
    const bumps = 8;
    for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const rr = r * (0.9 + 0.1 * Math.cos(a * bumps));
        const px = cx + rr * Math.cos(a);
        const py = cy + rr * Math.sin(a);
        if (i)
            ctx.lineTo(px, py);
        else
            ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = r * 0.13;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (kind === 'discoverable') {
        ctx.strokeStyle = '#111214';
        const g = r * 0.5;
        ctx.beginPath();
        ctx.arc(cx, cy, g, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(cx, cy, g * 0.45, g, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - g, cy);
        ctx.lineTo(cx + g, cy);
        ctx.stroke();
    }
    else {
        ctx.strokeStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.38, cy + r * 0.02);
        ctx.lineTo(cx - r * 0.1, cy + r * 0.3);
        ctx.lineTo(cx + r * 0.4, cy - r * 0.28);
        ctx.stroke();
    }
    ctx.restore();
}

/** iPhone status bar: the time on the left, signal, wifi and battery on the right. */
function statusBar(ctx, time, colour = '#ffffff') {
    ctx.fillStyle = colour;
    ctx.font = f(17, 600, SF);
    ctx.fillText(time || '13:21', 31, 32);
    // Signal: 4 bars, the last two dimmer.
    const bx = 302;
    [5, 8, 11, 14].forEach((h, i) => {
        ctx.globalAlpha = i < 2 ? 1 : 0.35;
        fillRound(ctx, bx + i * 5.2, 31 - h, 3.2, h, 1, colour);
    });
    ctx.globalAlpha = 1;
    // Wifi.
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    for (const [r] of [[9.5], [6]]) {
        ctx.beginPath();
        ctx.arc(333, 32, r, Math.PI * 1.25, Math.PI * 1.75);
        ctx.stroke();
    }
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(333, 31.5);
    ctx.lineTo(330, 28.6);
    ctx.arc(333, 31.5, 4.1, Math.PI * 1.25, Math.PI * 1.75);
    ctx.closePath();
    ctx.fill();
    // Battery.
    ctx.lineWidth = 1.1;
    ctx.globalAlpha = 0.5;
    roundRectPath(ctx, 347.5, 19.5, 23, 12, 3.5);
    ctx.stroke();
    fillRound(ctx, 371.5, 23.5, 1.6, 4, 0.8, colour);
    ctx.globalAlpha = 1;
    fillRound(ctx, 349.5, 21.5, 10, 8, 2, colour);
}

/* ---- the little icons on the mobile sheet's round buttons ---- */
const ICON_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'icons');
const tinted = new Map();
/** One of bounty's icons (assets/icons), recoloured to a flat colour like Discord's own glyphs. */
async function glyph(name, colour = '#ffffff') {
    const key = `${name}:${colour}`;
    if (tinted.has(key))
        return tinted.get(key);
    let out = null;
    try {
        const lib = await canvasLib();
        const img = await lib.loadImage(await readFile(path.join(ICON_DIR, `${name}.png`)));
        const c = lib.createCanvas(img.width, img.height);
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0);
        x.globalCompositeOperation = 'source-in';
        x.fillStyle = colour;
        x.fillRect(0, 0, img.width, img.height);
        out = await lib.loadImage(c.toBuffer('image/png'));
    }
    catch { /* drawn fallback */ }
    tinted.set(key, out);
    return out;
}
function boostIcon(ctx, cx, cy) {
    ctx.save();
    ctx.strokeStyle = C.pink;
    ctx.fillStyle = C.pink;
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    const hex = (r) => {
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
            const a = (i * Math.PI) / 3 + Math.PI / 2;
            const px = cx + r * Math.cos(a) * 0.78;
            const py = cy + r * Math.sin(a);
            i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        }
        ctx.closePath();
    };
    hex(11);
    ctx.stroke();
    hex(6);
    ctx.fill();
    ctx.restore();
}
function inviteIcon(ctx, cx, cy) {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx - 2, cy - 6, 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx - 6, cy + 1, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - 12, cy + 10);
    ctx.quadraticCurveTo(cx - 10, cy + 2, cx - 2, cy + 1);
    ctx.quadraticCurveTo(cx + 5, cy + 2, cx + 4, cy + 10);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + 9, cy + 1);
    ctx.lineTo(cx + 9, cy + 11);
    ctx.moveTo(cx + 4, cy + 6);
    ctx.lineTo(cx + 14, cy + 6);
    ctx.stroke();
    ctx.restore();
}
function bellIcon(ctx, cx, cy) {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy + 5);
    ctx.quadraticCurveTo(cx - 8, cy - 11, cx, cy - 11);
    ctx.quadraticCurveTo(cx + 8, cy - 11, cx + 9, cy + 5);
    ctx.lineTo(cx + 11, cy + 7);
    ctx.lineTo(cx - 11, cy + 7);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy + 9.5, 3, 0, Math.PI);
    ctx.fill();
    ctx.restore();
}
function gearIcon(ctx, cx, cy) {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    for (let i = 0; i <= 96; i++) {
        const a = (i / 96) * Math.PI * 2;
        const r = 9 + (Math.cos(a * 8) > 0.3 ? 3 : 0);
        i ? ctx.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)) : ctx.moveTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = C.chip;
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

/* ------------------------------------------------------------ mobile profile */

async function mobileProfile(s) {
    const glyphs = { invite: await glyph('user'), bell: await glyph('bell'), gear: await glyph('settings') };
    const W = 390;
    const H = 844;
    const { canvas, ctx } = await newCanvas(W, H, 3);
    ctx.fillStyle = '#09090a';
    ctx.fillRect(0, 0, W, H);
    // The screen behind the sheet, dimmed: a chat button and the server header card.
    fillRound(ctx, 12, 48, 48, 48, 16, '#151517');
    ctx.fillStyle = '#3a3b40';
    ctx.beginPath();
    ctx.ellipse(36, 70, 10, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(28, 76);
    ctx.lineTo(25, 84);
    ctx.lineTo(33, 79);
    ctx.fill();
    fillRound(ctx, 73, 48, 340, 120, 24, '#111113');
    ctx.save();
    roundRectPath(ctx, 73, 48, 340, 120, 24);
    ctx.clip();
    if (s.banner) {
        ctx.globalAlpha = 0.18;
        cover(ctx, s.banner, 73, 48, 340, 120);
        ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.font = f(22, 700);
    fillE(ctx, wrap(f(22, 700), s.name, 240, 1)[0] ?? '', 90, 86);
    ctx.font = f(16, 500);
    ctx.fillText(`${num(s.members)} Members${s.badge ? ` • ${s.badge === 'discoverable' ? 'Discoverable' : s.badge === 'verified' ? 'Verified' : 'Partnered'}` : ''}`, 90, 106);
    ctx.restore();
    statusBar(ctx, s.time);

    // The sheet.
    const top = 103;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, top + 22);
    ctx.arcTo(0, top, 22, top, 22);
    ctx.lineTo(W - 22, top);
    ctx.arcTo(W, top, W, top + 22, 22);
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = C.sheet;
    ctx.fillRect(0, top, W, H - top);
    const bannerH = 218;
    if (s.banner)
        cover(ctx, s.banner, 0, top, W, bannerH);
    else {
        const g = ctx.createLinearGradient(0, top, W, top + bannerH);
        g.addColorStop(0, '#2b2d6e');
        g.addColorStop(1, '#5865f2');
        ctx.fillStyle = g;
        ctx.fillRect(0, top, W, bannerH);
    }
    ctx.restore();
    fillRound(ctx, 177, top + 9, 36, 4.5, 2.25, 'rgba(255,255,255,0.28)');

    // Icon with a ring of sheet colour.
    fillRound(ctx, 12, 289, 68, 68, 23, C.sheet);
    icon(ctx, s.icon, 16, 293, 60, 19, s.name);

    // Name, description, pill.
    let y = 398;
    const nameF = f(23, 600);
    const nameX = s.badge ? 49 : 16;
    const nameLines = wrap(nameF, s.name, W - nameX - 16, 2);
    badge(ctx, s.badge, 28, 390, 12.5);
    ctx.fillStyle = C.text;
    ctx.font = nameF;
    nameLines.forEach((l, i) => fillE(ctx, l, nameX, y + i * 30));
    y += (nameLines.length - 1) * 30 + 31;
    if (s.description) {
        const df = f(15.9, 400);
        ctx.font = df;
        ctx.fillStyle = C.body;
        for (const l of wrap(df, s.description, W - 32, 4)) {
            fillE(ctx, l, 16, y);
            y += 20;
        }
        y += 6;
    }
    else
        y += 2;
    if (s.badge) {
        const label = s.badge === 'discoverable' ? 'Discoverable Server' : s.badge === 'verified' ? 'Verified Server' : 'Discord Partner';
        const pf = f(14, 400);
        const pw = 45 + measure(pf, label) + 14;
        fillRound(ctx, 16, y - 4, pw, 27, 13.5, C.chip);
        badge(ctx, s.badge, 30, y + 9.5, 8);
        ctx.font = pf;
        ctx.fillStyle = C.body;
        ctx.fillText(label, 45, y + 15);
        y += 23 + 32;
    }
    else
        y += 10;
    // Online / members.
    const cf = f(15.8, 400);
    ctx.font = cf;
    ctx.fillStyle = C.green;
    ctx.beginPath();
    ctx.arc(20, y - 6, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.body;
    const online = `${num(s.online)} Online`;
    ctx.fillText(online, 28, y);
    const mx = 28 + measure(cf, online) + 16;
    ctx.fillStyle = '#9d9ea5';
    ctx.beginPath();
    ctx.arc(mx + 4, y - 6, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.body;
    ctx.fillText(`${num(s.members)} Members`, mx + 12, y);
    // Round buttons.
    const btnTop = y + 33;
    const buttons = [['boost', `${num(s.boosts)} Boosts`], ['invite', 'Invite'], ['bell', 'Notifications']];
    if (s.settings)
        buttons.push(['gear', 'Settings']);
    const centers = buttons.length === 4 ? [45, 140, 245, 349] : [60, 185, 320];
    buttons.forEach(([kind, label], i) => {
        const cx = centers[i];
        fillRound(ctx, cx - 24, btnTop, 48, 48, 14, C.chip);
        const cy = btnTop + 24;
        const g = glyphs[kind];
        if (kind === 'boost')
            boostIcon(ctx, cx, cy);
        else if (g && kind === 'invite') {
            ctx.drawImage(g, cx - 13, cy - 11, 22, 22);
            ctx.save();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2.4;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(cx + 10, cy + 1);
            ctx.lineTo(cx + 10, cy + 11);
            ctx.moveTo(cx + 5, cy + 6);
            ctx.lineTo(cx + 15, cy + 6);
            ctx.stroke();
            ctx.restore();
        }
        else if (g)
            ctx.drawImage(g, cx - 12, cy - 12, 24, 24);
        else if (kind === 'invite')
            inviteIcon(ctx, cx, cy);
        else if (kind === 'bell')
            bellIcon(ctx, cx, cy);
        else
            gearIcon(ctx, cx, cy);
        ctx.font = f(13.6, 400);
        ctx.fillStyle = C.muted;
        ctx.textAlign = 'center';
        ctx.fillText(label, cx, btnTop + 70);
        ctx.textAlign = 'left';
    });
    // Menus.
    let my = btnTop + 92;
    const menu = (rows) => {
        const h = rows.length * 50 + 10;
        fillRound(ctx, 16, my, W - 32, h, 16, C.card);
        rows.forEach(([label, dim], i) => {
            if (i)
                fillRound(ctx, 28, my + 5 + i * 50, W - 44, 1, 0, C.cardLine);
            ctx.font = f(16.8, 400);
            ctx.fillStyle = dim ? C.dim : C.text;
            ctx.fillText(label, 29, my + 5 + i * 50 + 31);
        });
        my += h + 26;
    };
    menu([['Mark As Read', !s.unread], [s.settings ? 'Browse Channels' : 'Channels & Roles', false]]);
    menu([[s.settings ? 'Create Channel' : 'Edit Per-server Profile', false], ['Hide Muted Channels', false]]);
    return toPng(canvas);
}

/* ------------------------------------------------------------- mobile invite */

async function mobileInvite(s) {
    const W = 390;
    const H = 844;
    const { canvas, ctx } = await newCanvas(W, H, 3);
    ctx.fillStyle = '#09090a';
    ctx.fillRect(0, 0, W, H);
    const bg = s.splash ?? s.banner ?? s.icon;
    if (bg) {
        ctx.save();
        ctx.filter = s.splash ? 'blur(1.5px)' : 'blur(10px)';
        cover(ctx, bg, -8, -8, W + 16, H + 16);
        ctx.restore();
        if (!s.splash) {
            ctx.fillStyle = 'rgba(0,0,0,0.35)';
            ctx.fillRect(0, 0, W, H);
        }
    }
    statusBar(ctx, s.time);
    const cardX = 20;
    const cardW = W - 40;
    const nameF = f(27.5, 600);
    const nameLines = wrap(nameF, s.name, cardW - 44, 5);
    const hasIcon = Boolean(s.icon);
    // Measured from iPhone screenshots: icon 64, then 40pt to each text baseline, 29pt to the counts, 29pt to the buttons.
    const h = (hasIcon ? 40 + 64 + 40 : 56) + 40 + (nameLines.length - 1) * 36 + 29 + 29 + 49 + 8 + 48 + 32;
    const top = Math.round((H - h) / 2);
    fillRound(ctx, cardX, top, cardW, h, 22, C.inviteCard);
    let y = top;
    if (hasIcon) {
        icon(ctx, s.icon, W / 2 - 32, top + 40, 64, 18, s.name);
        y = top + 40 + 64 + 40;
    }
    else
        y = top + 56;
    ctx.textAlign = 'center';
    ctx.font = f(15.5, 400);
    ctx.fillStyle = C.body;
    ctx.fillText(s.member ? "You're already a member of" : "You've been invited to join", W / 2, y);
    y += 40;
    ctx.font = nameF;
    ctx.fillStyle = C.text;
    nameLines.forEach((l, i) => fillE(ctx, l, W / 2, y + i * 36, 'center'));
    y += (nameLines.length - 1) * 36 + 29;
    // Counts, centred as one line.
    const cf = f(13.5, 500);
    const on = `${num(s.online)} Online`;
    const mem = `${num(s.members)} Members`;
    const total = 12 + measure(cf, on) + 20 + 12 + measure(cf, mem);
    let x = W / 2 - total / 2;
    ctx.textAlign = 'left';
    ctx.font = cf;
    ctx.fillStyle = C.green;
    ctx.beginPath();
    ctx.arc(x + 4, y - 5, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.body;
    ctx.fillText(on, x + 12, y);
    x += 12 + measure(cf, on) + 20;
    ctx.fillStyle = C.grey;
    ctx.beginPath();
    ctx.arc(x + 4, y - 5, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.body;
    ctx.fillText(mem, x + 12, y);
    y += 29;
    // Buttons.
    const bx = cardX + 17;
    const bw = cardW - 34;
    fillRound(ctx, bx, y, bw, 49, 15, C.blurple, 'rgba(255,255,255,0.12)');
    const label = s.member ? 'Go to Server' : 'Accept Invite';
    const lf = f(17.5, 600);
    const lw = measure(lf, label) + (s.inviter ? 30 : 0);
    let lx = W / 2 - lw / 2;
    if (s.inviter) {
        drawCircleImage(ctx, s.inviter.avatar ?? null, lx, y + 12, 25, '#404249', s.inviter.name);
        lx += 30;
    }
    ctx.font = lf;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, lx, y + 31);
    y += 57;
    fillRound(ctx, bx, y, bw, 48, 15, C.second, 'rgba(255,255,255,0.04)');
    ctx.fillStyle = '#ffffff';
    ctx.font = lf;
    ctx.textAlign = 'center';
    ctx.fillText(s.member ? 'Dismiss' : 'No Thanks', W / 2, y + 31);
    ctx.textAlign = 'left';
    return toPng(canvas);
}

/* ------------------------------------------------------------ desktop invite */

async function desktopInvite(s) {
    const W = 560;
    const EMBED_X = 72;
    const EMBED_W = 432;
    const bannerH = s.splash || s.banner ? 108 : 0;
    const H = 16 + 44 + 8 + bannerH + 104 + 16;
    const { canvas, ctx } = await newCanvas(W, H, 2);
    ctx.fillStyle = '#313338';
    ctx.fillRect(0, 0, W, H);
    // The message that posted the link.
    const who = s.inviter ?? { name: 'rival' };
    drawCircleImage(ctx, who.avatar ?? null, 16, 18, 40, '#5865f2', who.name);
    ctx.font = f(16, 500);
    ctx.fillStyle = '#f2f3f5';
    const nm = ellipsize(f(16, 500), who.name, 260);
    ctx.fillText(nm, EMBED_X, 34);
    ctx.font = f(12, 400);
    ctx.fillStyle = C.dim;
    ctx.fillText(`Today at ${s.time || '13:41'}`, EMBED_X + measure(f(16, 500), nm) + 8, 34);
    ctx.font = f(16, 400);
    ctx.fillStyle = '#00a8fc';
    ctx.fillText(`https://discord.gg/${s.code || 'invite'}`, EMBED_X, 56);
    // The embed.
    const top = 68;
    const eh = bannerH + 104;
    ctx.save();
    roundRectPath(ctx, EMBED_X, top, EMBED_W, eh, 8);
    ctx.clip();
    ctx.fillStyle = '#2b2d31';
    ctx.fillRect(EMBED_X, top, EMBED_W, eh);
    if (bannerH)
        cover(ctx, s.splash ?? s.banner, EMBED_X, top, EMBED_W, bannerH);
    ctx.restore();
    let y = top + bannerH + 16;
    ctx.font = f(12, 700);
    ctx.fillStyle = C.muted;
    let ex = EMBED_X + 16;
    for (const ch of s.member ? "YOU'RE ALREADY A MEMBER OF" : "YOU'VE BEEN INVITED TO JOIN A SERVER") {
        ctx.fillText(ch, ex, y + 10);
        ex += measure(f(12, 700), ch) + 0.24;
    }
    y += 24;
    icon(ctx, s.icon, EMBED_X + 16, y, 50, 16, s.name);
    const tx = EMBED_X + 16 + 50 + 16;
    const btnW = 94;
    const maxName = EMBED_X + EMBED_W - 16 - btnW - 16 - tx - (s.badge ? 22 : 0);
    let nx = tx;
    if (s.badge) {
        badge(ctx, s.badge, nx + 8, y + 13, 8.5);
        nx += 22;
    }
    ctx.font = f(16, 600);
    ctx.fillStyle = '#f2f3f5';
    fillE(ctx, wrap(f(16, 600), s.name, maxName, 1)[0] ?? '', nx, y + 19);
    ctx.font = f(14, 400);
    let cx = tx;
    const dot = (colour) => {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(cx + 4, y + 37, 4, 0, Math.PI * 2);
        ctx.fill();
        cx += 12;
    };
    dot(C.green);
    ctx.fillStyle = C.muted;
    const on = `${num(s.online)} Online`;
    ctx.fillText(on, cx, y + 42);
    cx += measure(f(14, 400), on) + 12;
    dot(C.grey);
    ctx.fillStyle = C.muted;
    ctx.fillText(`${num(s.members)} Members`, cx, y + 42);
    const bx = EMBED_X + EMBED_W - 16 - btnW;
    fillRound(ctx, bx, y + 5, btnW, 40, 8, s.member ? '#4e5058' : '#248046');
    ctx.font = f(14, 600);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(s.member ? 'Joined' : 'Join', bx + btnW / 2, y + 30);
    ctx.textAlign = 'left';
    return toPng(canvas);
}

/* ----------------------------------------------------------- desktop profile */

async function desktopProfile(s) {
    const CW = 340;
    const pad = 16;
    const W = CW + pad * 2;
    const descF = f(14, 400);
    const descLines = s.description ? wrap(descF, s.description, CW - 32, 4) : [];
    const nameF = f(20, 700);
    const nameLines = wrap(nameF, s.name, CW - 32 - (s.badge ? 26 : 0), 2);
    const bannerH = 120;
    const h = bannerH + 44 + nameLines.length * 26 + 30 + (descLines.length ? descLines.length * 19 + 14 : 0) + 24 + 56;
    const H = h + pad * 2;
    const { canvas, ctx } = await newCanvas(W, H, 2);
    ctx.fillStyle = '#1e1f22';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    roundRectPath(ctx, pad, pad, CW, h, 12);
    ctx.clip();
    ctx.fillStyle = '#232428';
    ctx.fillRect(pad, pad, CW, h);
    if (s.banner ?? s.splash)
        cover(ctx, s.banner ?? s.splash, pad, pad, CW, bannerH);
    else {
        const g = ctx.createLinearGradient(pad, pad, pad + CW, pad + bannerH);
        g.addColorStop(0, '#2b2d6e');
        g.addColorStop(1, '#5865f2');
        ctx.fillStyle = g;
        ctx.fillRect(pad, pad, CW, bannerH);
    }
    ctx.restore();
    fillRound(ctx, pad + 12, pad + bannerH - 40, 80, 80, 26, '#232428');
    icon(ctx, s.icon, pad + 16, pad + bannerH - 36, 72, 22, s.name);
    let y = pad + bannerH + 44 + 20;
    let nx = pad + 16;
    if (s.badge) {
        badge(ctx, s.badge, nx + 10, y - 7, 10);
        nx += 26;
    }
    ctx.font = nameF;
    ctx.fillStyle = '#f2f3f5';
    nameLines.forEach((l, i) => fillE(ctx, l, nx, y + i * 26));
    y += (nameLines.length - 1) * 26 + 26;
    ctx.font = f(14, 400);
    let cx = pad + 16;
    for (const [colour, label] of [[C.green, `${num(s.online)} Online`], [C.grey, `${num(s.members)} Members`]]) {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(cx + 4, y - 5, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = C.muted;
        ctx.fillText(label, cx + 12, y);
        cx += 12 + measure(f(14, 400), label) + 14;
    }
    y += 8;
    if (descLines.length) {
        y += 18;
        ctx.font = descF;
        ctx.fillStyle = C.body;
        descLines.forEach((l, i) => fillE(ctx, l, pad + 16, y + i * 19));
        y += (descLines.length - 1) * 19 + 6;
    }
    y += 18;
    ctx.font = f(12, 400);
    ctx.fillStyle = C.dim;
    const est = s.created ? new Date(s.created).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : null;
    ctx.fillText([est ? `Est. ${est}` : null, `${num(s.boosts)} Boosts`].filter(Boolean).join('  •  '), pad + 16, y);
    y += 14;
    const bw = (CW - 32 - 8) / 2;
    fillRound(ctx, pad + 16, y, bw, 38, 8, s.member ? '#248046' : C.blurple);
    fillRound(ctx, pad + 16 + bw + 8, y, bw, 38, 8, '#4e5058');
    ctx.font = f(14, 600);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(s.member ? 'Go to Server' : 'Join Server', pad + 16 + bw / 2, y + 24);
    ctx.fillText('Invite', pad + 16 + bw + 8 + bw / 2, y + 24);
    ctx.textAlign = 'left';
    return toPng(canvas);
}

export const SERVER_VIEWS = {
    'mobile-profile': mobileProfile,
    'mobile-invite': mobileInvite,
    'desktop-invite': desktopInvite,
    'desktop-profile': desktopProfile,
};

export async function renderFakeServer(s) {
    await canvasLib();
    await preloadEmoji(s.name, s.description);
    return (SERVER_VIEWS[s.view] ?? mobileProfile)(s);
}
