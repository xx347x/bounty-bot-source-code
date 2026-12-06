/**
 * `/generate fake-vc` (hesis, 2026-11-23): a Discord voice channel with whoever you name in it, three ways.
 *
 *   desktop  the call as the desktop app shows it: a tile per person, tinted from their avatar, a name
 *            pill in each tile's corner, the control bar underneath
 *   mobile   the same call on a phone: tiles stacked, names under the avatars, the control tray
 *   list     the channel as it sits in the channel list: the channel, then a row per person
 *
 * Each person is { name, avatar, tag: { tag, badgeUrl } | null, muted, deafened, speaking }. The first
 * person is "you": the controls show their microphone. Everything is drawn as shapes (no screenshots of
 * Discord are used), and a picture that fails to load is left out.
 */
import { drawCircleImage, drawPersonGlyph, canvasLib, fillRound, fontString, loadImage, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { drawRichText, ellipsizeRich, measureRich, preloadEmojiFor } from './socialkit.js';

const SANS = 'BountySans, "Noto Sans", sans-serif';
const GREEN = '#23a55a';
const RED = '#f23f43';
const MUTED = '#949ba4';
const WHITE = '#f2f3f5';

export const VC_MAX = { desktop: 9, mobile: 6, list: 12 };

/* ----------------------------------------------------------------- icons */

/** A diagonal slash through an icon, with a gap in the background colour so it reads at any size. */
function slash(ctx, cx, cy, s, colour, bg, gap = 0.3) {
    ctx.save();
    ctx.lineCap = 'round';
    for (const [c, w] of [[bg, s * gap], [colour, s * 0.1]]) {
        if (!c)
            continue;
        ctx.strokeStyle = c;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(cx + s * 0.38, cy - s * 0.4);
        ctx.lineTo(cx - s * 0.38, cy + s * 0.4);
        ctx.stroke();
    }
    ctx.restore();
}

/** One UI icon, centred on (cx, cy) in a box of `s`. `off` adds the slash; `bg` is what is behind it. */
export function vcIcon(ctx, name, cx, cy, s, colour, { off = false, bg = null } = {}) {
    ctx.save();
    ctx.fillStyle = colour;
    ctx.strokeStyle = colour;
    ctx.lineWidth = s * 0.1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (name === 'mic') {
        fillRound(ctx, cx - s * 0.15, cy - s * 0.44, s * 0.3, s * 0.52, s * 0.15, colour);
        ctx.beginPath();
        ctx.arc(cx, cy - s * 0.06, s * 0.28, Math.PI * 0.08, Math.PI * 0.92);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx, cy + s * 0.24);
        ctx.lineTo(cx, cy + s * 0.42);
        ctx.moveTo(cx - s * 0.14, cy + s * 0.42);
        ctx.lineTo(cx + s * 0.14, cy + s * 0.42);
        ctx.stroke();
    }
    else if (name === 'deafen') {
        // Headphones: the band, then an ear cup on each side. The cups start a little above the band's ends so the
        // slash (which runs through the lower left) leaves a clean stub of the left cup instead of a stray corner.
        ctx.lineWidth = s * 0.11;
        ctx.lineCap = 'butt';
        ctx.beginPath();
        ctx.arc(cx, cy + s * 0.02, s * 0.34, Math.PI, Math.PI * 2);
        ctx.stroke();
        fillRound(ctx, cx - s * 0.42, cy - s * 0.04, s * 0.2, s * 0.42, s * 0.07, colour);
        fillRound(ctx, cx + s * 0.22, cy - s * 0.04, s * 0.2, s * 0.42, s * 0.07, colour);
    }
    else if (name === 'camera') {
        fillRound(ctx, cx - s * 0.44, cy - s * 0.26, s * 0.6, s * 0.52, s * 0.1, colour);
        ctx.beginPath();
        ctx.moveTo(cx + s * 0.2, cy);
        ctx.lineTo(cx + s * 0.44, cy - s * 0.22);
        ctx.lineTo(cx + s * 0.44, cy + s * 0.22);
        ctx.closePath();
        ctx.fill();
    }
    else if (name === 'speaker') {
        ctx.beginPath();
        ctx.moveTo(cx - s * 0.42, cy - s * 0.14);
        ctx.lineTo(cx - s * 0.22, cy - s * 0.14);
        ctx.lineTo(cx + s * 0.02, cy - s * 0.38);
        ctx.lineTo(cx + s * 0.02, cy + s * 0.38);
        ctx.lineTo(cx - s * 0.22, cy + s * 0.14);
        ctx.lineTo(cx - s * 0.42, cy + s * 0.14);
        ctx.closePath();
        ctx.fill();
        for (const r of [0.2, 0.36]) {
            ctx.beginPath();
            ctx.arc(cx + s * 0.06, cy, s * r, -Math.PI * 0.3, Math.PI * 0.3);
            ctx.stroke();
        }
    }
    else if (name === 'chat') {
        ctx.beginPath();
        ctx.ellipse(cx, cy - s * 0.04, s * 0.42, s * 0.34, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cx - s * 0.36, cy + s * 0.1);
        ctx.lineTo(cx - s * 0.44, cy + s * 0.42);
        ctx.lineTo(cx - s * 0.1, cy + s * 0.26);
        ctx.closePath();
        ctx.fill();
    }
    else if (name === 'share') {
        roundRectPath(ctx, cx - s * 0.42, cy - s * 0.36, s * 0.84, s * 0.56, s * 0.08);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - s * 0.2, cy + s * 0.42);
        ctx.lineTo(cx + s * 0.2, cy + s * 0.42);
        ctx.moveTo(cx - s * 0.12, cy);
        ctx.lineTo(cx + s * 0.14, cy - s * 0.1);
        ctx.moveTo(cx + s * 0.02, cy - s * 0.22);
        ctx.lineTo(cx + s * 0.16, cy - s * 0.1);
        ctx.lineTo(cx + s * 0.04, cy + s * 0.04);
        ctx.stroke();
    }
    else if (name === 'activities') {
        const u = s * 0.17;
        ctx.beginPath();
        ctx.arc(cx - s * 0.2, cy - s * 0.2, u, 0, Math.PI * 2);
        ctx.fill();
        fillRound(ctx, cx + s * 0.2 - u, cy + s * 0.2 - u, u * 2, u * 2, u * 0.4, colour);
        ctx.beginPath();
        ctx.moveTo(cx + s * 0.2, cy - s * 0.2 - u * 1.1);
        ctx.lineTo(cx + s * 0.2 + u * 1.1, cy - s * 0.2 + u * 0.9);
        ctx.lineTo(cx + s * 0.2 - u * 1.1, cy - s * 0.2 + u * 0.9);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
            const r = i % 2 ? u * 0.5 : u * 1.2;
            const a = (Math.PI / 4) * i - Math.PI / 2;
            ctx.lineTo(cx - s * 0.2 + Math.cos(a) * r, cy + s * 0.2 + Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
    }
    else if (name === 'dots') {
        for (const dx of [-0.3, 0, 0.3]) {
            ctx.beginPath();
            ctx.arc(cx + s * dx, cy, s * 0.085, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    else if (name === 'hangup') {
        ctx.lineWidth = s * 0.2;
        ctx.beginPath();
        ctx.arc(cx, cy + s * 0.46, s * 0.56, Math.PI * 1.27, Math.PI * 1.73);
        ctx.stroke();
        for (const dx of [-1, 1])
            fillRound(ctx, cx + dx * s * 0.36 - s * 0.13, cy - s * 0.04, s * 0.26, s * 0.24, s * 0.07, colour);
    }
    else if (name === 'popout') {
        ctx.beginPath();
        ctx.moveTo(cx + s * 0.02, cy - s * 0.36);
        ctx.lineTo(cx - s * 0.36, cy - s * 0.36);
        ctx.lineTo(cx - s * 0.36, cy + s * 0.36);
        ctx.lineTo(cx + s * 0.36, cy + s * 0.36);
        ctx.lineTo(cx + s * 0.36, cy - s * 0.02);
        ctx.moveTo(cx + s * 0.04, cy - s * 0.04);
        ctx.lineTo(cx + s * 0.4, cy - s * 0.4);
        ctx.moveTo(cx + s * 0.16, cy - s * 0.4);
        ctx.lineTo(cx + s * 0.4, cy - s * 0.4);
        ctx.lineTo(cx + s * 0.4, cy - s * 0.16);
        ctx.stroke();
    }
    else if (name === 'fullscreen') {
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            ctx.beginPath();
            ctx.moveTo(cx + sx * s * 0.38, cy + sy * s * 0.14);
            ctx.lineTo(cx + sx * s * 0.38, cy + sy * s * 0.38);
            ctx.lineTo(cx + sx * s * 0.14, cy + sy * s * 0.38);
            ctx.stroke();
        }
    }
    else if (name === 'chevron' || name === 'chevron-right') {
        ctx.beginPath();
        if (name === 'chevron') {
            ctx.moveTo(cx - s * 0.26, cy - s * 0.12);
            ctx.lineTo(cx, cy + s * 0.14);
            ctx.lineTo(cx + s * 0.26, cy - s * 0.12);
        }
        else {
            ctx.moveTo(cx - s * 0.12, cy - s * 0.26);
            ctx.lineTo(cx + s * 0.14, cy);
            ctx.lineTo(cx - s * 0.12, cy + s * 0.26);
        }
        ctx.stroke();
    }
    else if (name === 'adduser') {
        // The shared person-and-plus glyph; its box is a little larger than `s` so it weighs the same as its neighbours.
        drawPersonGlyph(ctx, cx, cy, s * 1.2, colour, 'plus');
    }
    ctx.restore();
    if (off)
        slash(ctx, cx, cy, s, colour, bg, name === 'deafen' ? 0.2 : 0.3);
}

/* ---------------------------------------------------------------- pieces */

/** A dark version of an avatar's mean colour, which is what Discord tints a call tile with. */
async function tileColour(img) {
    if (!img)
        return '#1e1f24';
    try {
        const { createCanvas } = await canvasLib();
        // Shrunk to 12 by 12 and averaged, so one bright spot in the middle does not decide it.
        const n = 12;
        const c = createCanvas(n, n);
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0, n, n);
        const d = x.getImageData(0, 0, n, n).data;
        let r = 0;
        let g = 0;
        let b = 0;
        let k = 0;
        for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 40)
                continue;
            r += d[i];
            g += d[i + 1];
            b += d[i + 2];
            k += 1;
        }
        if (!k)
            return '#1e1f24';
        const dim = (v) => Math.round(8 + (v / k) * 0.2);
        return `rgb(${dim(r)},${dim(g)},${dim(b)})`;
    }
    catch {
        return '#1e1f24';
    }
}

async function loadPeople(people) {
    const out = await Promise.all(people.map(async (p) => {
        const [avatar, badge] = await Promise.all([loadImage(p.avatar), loadImage(p.tag?.badgeUrl)]);
        return { ...p, name: String(p.name ?? '').trim() || 'Unknown', img: avatar, badge, tile: await tileColour(avatar) };
    }));
    const emoji = await preloadEmojiFor(out.map((p) => p.name));
    return { list: out, emoji };
}

/** How wide a person's label is: their mute and deafen marks, their name, their server tag. */
function labelParts(p, size, maxName) {
    const font = fontString(SANS, size, { weight: 500 });
    const name = ellipsizeRich(font, size, p.name, maxName);
    const icons = (p.muted ? 1 : 0) + (p.deafened ? 1 : 0);
    const iconW = icons * (size * 1.15 + 4) + (icons ? 4 : 0);
    const tagFont = fontString(SANS, size * 0.82, { weight: 700 });
    const tagW = p.tag ? 6 + (p.badge ? size * 0.95 + 3 : 0) + measureRich(tagFont, size * 0.82, p.tag.tag) + 6 : 0;
    return { font, name, iconW, nameW: measureRich(font, size, name), tagFont, tagW, total: iconW + measureRich(font, size, name) + (p.tag ? 8 + tagW : 0) };
}

/** Draws that label from x, centred on cy. `bg` is the colour behind it (for the icon slashes). */
function drawLabel(ctx, p, parts, x, cy, size, emoji, { colour = WHITE, bg = '#111214', tagBg = 'rgba(255,255,255,0.1)' } = {}) {
    let cx = x;
    for (const [on, name] of [[p.muted, 'mic'], [p.deafened, 'deafen']]) {
        if (!on)
            continue;
        vcIcon(ctx, name, cx + size * 0.58, cy, size * 1.15, colour, { off: true, bg });
        cx += size * 1.15 + 4;
    }
    if (parts.iconW)
        cx += 4;
    drawRichText(ctx, parts.name, cx, cy + size * 0.36, { font: parts.font, size, colour, emoji });
    cx += parts.nameW;
    if (p.tag) {
        cx += 8;
        const h = size * 1.45;
        fillRound(ctx, cx, cy - h / 2, parts.tagW, h, 5, tagBg);
        let tx = cx + 6;
        if (p.badge) {
            ctx.drawImage(p.badge, tx, cy - size * 0.475, size * 0.95, size * 0.95);
            tx += size * 0.95 + 3;
        }
        drawRichText(ctx, p.tag.tag, tx, cy + size * 0.3, { font: parts.tagFont, size: size * 0.82, colour: WHITE, emoji });
    }
}

function tile(ctx, p, x, y, w, h, radius, avatarSize) {
    fillRound(ctx, x, y, w, h, radius, p.tile);
    if (p.speaking) {
        ctx.save();
        ctx.strokeStyle = GREEN;
        ctx.lineWidth = 2;
        roundRectPath(ctx, x + 1, y + 1, w - 2, h - 2, radius);
        ctx.stroke();
        ctx.restore();
    }
    drawCircleImage(ctx, p.img, x + (w - avatarSize) / 2, y + (h - avatarSize) / 2, avatarSize, '#5865f2', p.name);
}

/* ---------------------------------------------------------------- desktop */

async function drawDesktop(s) {
    const W = 1280;
    const H = 720;
    const { canvas, ctx } = await newCanvas(W, H, 1.5);
    const { list, emoji } = await loadPeople(s.people.slice(0, VC_MAX.desktop));
    const channelEmoji = await preloadEmojiFor(s.channel);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);

    // The bar across the top: the channel, and the chat button at the far end.
    vcIcon(ctx, 'speaker', 26, 24, 20, '#b5bac1');
    drawRichText(ctx, ellipsizeRich(fontString(SANS, 17, { weight: 600 }), 17, s.channel, 700), 44, 30, { font: fontString(SANS, 17, { weight: 600 }), size: 17, colour: WHITE, emoji: channelEmoji });
    vcIcon(ctx, 'chat', W - 22, 24, 20, '#b5bac1');
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(0, 48, W, 1);

    // The tiles: 16:9 each, as many columns as the count needs, centred in the room above the controls.
    const n = list.length;
    const cols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
    const rows = Math.ceil(n / cols);
    const gap = 8;
    const top = 60;
    const room = H - 96 - top;
    const tw = Math.min((W - 16 - (cols - 1) * gap) / cols, ((room - (rows - 1) * gap) / rows) * (16 / 9));
    const th = tw * (9 / 16);
    const gridH = rows * th + (rows - 1) * gap;
    const y0 = top + Math.max(0, (room - gridH) * (rows === 1 ? 0.25 : 0.5));
    list.forEach((p, i) => {
        const row = Math.floor(i / cols);
        const inRow = row === rows - 1 ? n - row * cols : cols;
        const rowW = inRow * tw + (inRow - 1) * gap;
        const x = (W - rowW) / 2 + (i % cols) * (tw + gap);
        const y = y0 + row * (th + gap);
        tile(ctx, p, x, y, tw, th, 8, Math.min(160, th * 0.45));
        const size = 14;
        const parts = labelParts(p, size, tw - 80);
        const pw = parts.total + 16;
        fillRound(ctx, x + 4, y + th - 36, pw, 32, 8, 'rgba(17,18,20,0.92)');
        drawLabel(ctx, p, parts, x + 12, y + th - 20, size, emoji);
    });

    // The controls: microphone and camera, then share, activities and more, then leave.
    const me = list[0];
    const by = H - 66;
    const bh = 50;
    const total = 140 + 8 + 146 + 8 + 56;
    let bx = (W - total) / 2;
    fillRound(ctx, bx, by, 140, bh, 12, '#1c1d22');
    if (me?.muted)
        fillRound(ctx, bx + 5, by + 5, 61, bh - 10, 8, 'rgba(242,63,67,0.2)');
    vcIcon(ctx, 'mic', bx + 25, by + bh / 2, 20, me?.muted ? RED : '#dbdee1', { off: Boolean(me?.muted), bg: me?.muted ? '#3a1c21' : '#1c1d22' });
    vcIcon(ctx, 'chevron', bx + 54, by + bh / 2, 12, me?.muted ? RED : '#dbdee1');
    vcIcon(ctx, 'camera', bx + 94, by + bh / 2, 20, '#dbdee1', { off: true, bg: '#1c1d22' });
    vcIcon(ctx, 'chevron', bx + 124, by + bh / 2, 12, '#dbdee1');
    bx += 148;
    fillRound(ctx, bx, by, 146, bh, 12, '#1c1d22');
    ['share', 'activities', 'dots'].forEach((name, i) => vcIcon(ctx, name, bx + 26 + i * 47, by + bh / 2, 20, '#dbdee1'));
    bx += 154;
    fillRound(ctx, bx, by, 56, bh, 12, '#da373c');
    vcIcon(ctx, 'hangup', bx + 28, by + bh / 2, 22, '#ffffff');
    vcIcon(ctx, 'popout', W - 72, by + bh / 2, 20, '#dbdee1');
    vcIcon(ctx, 'fullscreen', W - 28, by + bh / 2, 20, '#dbdee1');
    return toPng(canvas);
}

/* ----------------------------------------------------------------- mobile */

/** A phone's status bar: the time, then signal, wifi and battery. */
function statusBar(ctx, time, W) {
    ctx.fillStyle = '#ffffff';
    ctx.font = fontString(SANS, 17, { weight: 600 });
    ctx.fillText(time, 30, 31);
    const bx = W - 88;
    [5, 8, 11, 14].forEach((h, i) => {
        ctx.globalAlpha = i < 3 ? 1 : 0.35;
        fillRound(ctx, bx + i * 5.2, 31 - h, 3.2, h, 1, '#ffffff');
    });
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    for (const r of [9.5, 6]) {
        ctx.beginPath();
        ctx.arc(W - 57, 32, r, Math.PI * 1.25, Math.PI * 1.75);
        ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(W - 57, 30.5, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.1;
    ctx.globalAlpha = 0.5;
    roundRectPath(ctx, W - 42.5, 19.5, 23, 12, 3.5);
    ctx.stroke();
    fillRound(ctx, W - 18.5, 23.5, 1.6, 4, 0.8, '#ffffff');
    ctx.globalAlpha = 1;
    fillRound(ctx, W - 40.5, 21.5, 15, 8, 2, '#ffffff');
}

async function drawMobile(s) {
    const W = 390;
    const H = 844;
    const { canvas, ctx } = await newCanvas(W, H, 2.5);
    const { list, emoji } = await loadPeople(s.people.slice(0, VC_MAX.mobile));
    const channelEmoji = await preloadEmojiFor(s.channel);
    ctx.fillStyle = '#111214';
    ctx.fillRect(0, 0, W, H);
    statusBar(ctx, s.time || '9:41', W);

    // The row under the status bar: close, the channel, then speaker, invite and chat.
    const ry = 48;
    fillRound(ctx, 16, ry, 34, 34, 10, '#000000');
    vcIcon(ctx, 'chevron', 33, ry + 17, 16, WHITE);
    const cf = fontString(SANS, 16, { weight: 600 });
    const cname = ellipsizeRich(cf, 16, s.channel, 118);
    const cw = measureRich(cf, 16, cname) + 46;
    fillRound(ctx, 62, ry, cw, 34, 10, '#000000');
    drawRichText(ctx, cname, 75, ry + 23, { font: cf, size: 16, colour: WHITE, emoji: channelEmoji });
    vcIcon(ctx, 'chevron-right', 62 + cw - 17, ry + 17, 13, WHITE);
    fillRound(ctx, W - 140, ry, 34, 34, 10, '#ffffff');
    vcIcon(ctx, 'speaker', W - 123, ry + 17, 18, '#111214');
    fillRound(ctx, W - 94, ry, 34, 34, 10, '#000000');
    vcIcon(ctx, 'adduser', W - 78, ry + 17, 18, WHITE);
    fillRound(ctx, W - 48, ry, 34, 34, 10, '#000000');
    vcIcon(ctx, 'chat', W - 31, ry + 18, 17, WHITE);

    // The tiles: one or two stacked, then two columns.
    const n = list.length;
    const cols = n <= 2 ? 1 : 2;
    const rows = Math.ceil(n / cols);
    const gap = 12;
    const top = 92;
    const bottom = H - 124;
    const tw = (W - 24 - (cols - 1) * gap) / cols;
    const th = Math.min((bottom - top - (rows - 1) * gap) / rows, n === 1 ? 420 : 9999);
    const y0 = top + (bottom - top - (rows * th + (rows - 1) * gap)) / 2;
    list.forEach((p, i) => {
        const row = Math.floor(i / cols);
        const last = row === rows - 1 && n - row * cols < cols;
        const x = last ? (W - tw) / 2 : 12 + (i % cols) * (tw + gap);
        const y = y0 + row * (th + gap);
        tile(ctx, p, x, y, tw, th, 16, cols === 1 ? 80 : 64);
        const size = cols === 1 ? 15 : 13;
        const parts = labelParts(p, size, tw - 70);
        const pw = parts.total + 20;
        const py = y + th - 12 - 28;
        fillRound(ctx, x + (tw - pw) / 2, py, pw, 28, 8, p.tag && !parts.iconW ? 'rgba(0,0,0,0)' : 'rgba(10,10,12,0.85)');
        drawLabel(ctx, p, parts, x + (tw - pw) / 2 + 10, py + 14, size, emoji, { bg: '#0a0a0c', tagBg: 'rgba(255,255,255,0.12)' });
    });

    // The tray: camera, microphone, share, activities, leave.
    const ty = H - 112;
    ctx.save();
    roundRectPath(ctx, 12.5, ty + 0.5, W - 25, 79, 22);
    ctx.fillStyle = '#17181c';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    fillRound(ctx, W / 2 - 16, ty + 8, 32, 4, 2, 'rgba(255,255,255,0.3)');
    const me = list[0];
    const cy = ty + 46;
    const step = (W - 24) / 5;
    vcIcon(ctx, 'camera', 12 + step * 0.5, cy, 26, '#dbdee1', { off: true, bg: '#17181c' });
    vcIcon(ctx, 'mic', 12 + step * 1.5, cy, 26, me?.muted ? RED : '#dbdee1', { off: Boolean(me?.muted), bg: '#17181c' });
    vcIcon(ctx, 'share', 12 + step * 2.5, cy, 26, '#dbdee1');
    vcIcon(ctx, 'activities', 12 + step * 3.5, cy, 26, '#dbdee1');
    fillRound(ctx, 12 + step * 4.5 - 24, cy - 24, 48, 48, 12, '#c93b40');
    vcIcon(ctx, 'hangup', 12 + step * 4.5, cy, 24, '#ffffff');
    fillRound(ctx, W / 2 - 67, H - 13, 134, 5, 2.5, 'rgba(255,255,255,0.9)');
    return toPng(canvas);
}

/* ------------------------------------------------------------------- list */

async function drawList(s) {
    const { list, emoji } = await loadPeople(s.people.slice(0, VC_MAX.list));
    const channelEmoji = await preloadEmojiFor(s.channel);
    const W = 470;
    const rowH = 44;
    const H = 14 + 44 + list.length * rowH + 10;
    const { canvas, ctx } = await newCanvas(W, H, 2.5);
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 14);
    ctx.clip();
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0f0e1a');
    g.addColorStop(1, '#0b0b10');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    const live = list.length > 0;
    vcIcon(ctx, 'speaker', 30, 36, 22, live ? GREEN : MUTED);
    const cf = fontString(SANS, 21, { weight: 500 });
    const timerFont = fontString('BountyMono, monospace', 18, { weight: 400 });
    const room = W - 56 - 24 - (s.timer ? 70 : 0);
    drawRichText(ctx, ellipsizeRich(cf, 21, s.channel, room), 56, 43, { font: cf, size: 21, colour: MUTED, emoji: channelEmoji });
    if (s.timer) {
        ctx.font = timerFont;
        ctx.fillStyle = '#5fb37c';
        ctx.textAlign = 'right';
        ctx.fillText(s.timer, W - 26, 42);
        ctx.textAlign = 'left';
    }
    list.forEach((p, i) => {
        const cy = 14 + 44 + i * rowH + rowH / 2;
        if (p.speaking) {
            ctx.beginPath();
            ctx.arc(73, cy, 17, 0, Math.PI * 2);
            ctx.fillStyle = GREEN;
            ctx.fill();
        }
        drawCircleImage(ctx, p.img, 58, cy - 15, 30, '#5865f2', p.name);
        const marks = (p.muted ? 1 : 0) + (p.deafened ? 1 : 0);
        const quiet = { ...p, muted: false, deafened: false };
        const parts = labelParts(quiet, 20, W - 100 - 30 - marks * 30 - (p.tag ? 90 : 0));
        drawLabel(ctx, quiet, parts, 100, cy, 20, emoji, { colour: p.speaking ? WHITE : MUTED, tagBg: 'rgba(255,255,255,0.09)' });
        let ix = W - 38;
        for (const [on, name] of [[p.deafened, 'deafen'], [p.muted, 'mic']]) {
            if (!on)
                continue;
            vcIcon(ctx, name, ix, cy, 20, MUTED, { off: true, bg: '#0d0c15' });
            ix -= 30;
        }
    });
    return toPng(canvas);
}

/** PNG bytes. `s` is { view, channel, people, time, timer }. */
export async function renderFakeVc(s) {
    if (s.view === 'mobile')
        return drawMobile(s);
    if (s.view === 'list')
        return drawList(s);
    return drawDesktop(s);
}
