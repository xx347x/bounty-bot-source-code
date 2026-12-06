/**
 * The "Menu + background" picture for `/generate user-switcher`.
 *
 * Instead of a bare menu on a flat colour, this draws a Discord window the way it looks when you
 * open your own menu and hover Switch Accounts: your profile menu (Edit Profile, status, Badges,
 * Orbs, Switch Accounts, Copy User ID) with the account list flying out of it, your user bar at the
 * bottom (avatar, status dot, name, mute / deafen / settings), a mouse cursor on Switch Accounts,
 * and a direct-message chat behind it all. Colours and positions were measured from a real
 * screenshot; the picture is 800 x 404 drawn at 2x, so the default comes out at 1600 x 808.
 *
 * renderFakeSwitcherScene(s) → PNG Buffer
 *
 * s: {
 *   theme?: 'dark' | 'light' | 'amoled',
 *   accounts: [{ name, avatar?: Image, active?: boolean, disabled?: boolean }],   (the flyout)
 *   manage?: boolean,                       (the divider and "Manage Accounts"; default true)
 *   me: { name, username, avatar?: Image },  (whose menu and user bar this is)
 *   status?: 'online' | 'idle' | 'dnd' | 'invisible',   (default 'dnd', as in the reference)
 *   userBar?: boolean,                      (default true)
 *   cursor?: boolean,                       (default true)
 *   layout?: 'chat' | 'servers' | 'blank',  (default 'chat'; 'servers' adds the server rail, 'blank' drops the chat)
 *   chat?: { with: { name, avatar?: Image }, time?: string, lines: [{ me, text, reply? }] },
 * }
 */
import {
    DISPLAY_FONTS, canvasLib, drawCircleImage, ellipsize, fillRound, fontString, measure, newCanvas, roundRectPath, toPng,
} from './canvaskit.js';

/* --------------------------------------------------------------- geometry */

const W = 800;
const BASE_H = 404;
const RAIL = 72;
const POP_X = 7;
const POP_W = 302;
const CARD_X = 24;
const CARD_W = 268;
const CHAT_X = 375.5;
const TEXT_X = 448;
const TEXT_X0 = TEXT_X;
const AVATAR_X = 392;
const AVATAR_X0 = AVATAR_X;
const INPUT_TOP = 334.5;
const LAST_BOTTOM = 322;
const FLY_X = 296.5;
const FLY_MIN_W = 219;
const ROW_H = 40;
const MAX_ACCOUNTS = 5;
const MAX_CHAT_LINES = 10;

const STATUS_LABEL = { online: 'Online', idle: 'Idle', dnd: 'Do Not Disturb', invisible: 'Invisible' };

/* ---------------------------------------------------------------- palettes */

const PALETTES = {
    dark: {
        outer: '#101012', gap: '#121214', panel: '#242429', card: '#2c2d32', hover: '#38393e', divider: '#38393e', bar: '#202024',
        chat: '#222327', chatEdge: '#1a1a1e', input: '#212226', inputEdge: '#2a2b30', fly: '#28282d', flyEdge: '#35353a',
        muteBg: '#341f24', text: '#abacb2', bright: '#fbfbfb', name: '#fbfbfb', time: '#81828a', msg: '#e3e4e8', replyName: '#adadae',
        replyText: '#d6d7dc', spine: '#474851', placeholder: '#6c6d76', red: '#da3e44', rail: '#101012', shadow: 'rgba(0,0,0,0.45)',
        cursorFill: '#ffffff', cursorLine: '#000000',
    },
    amoled: {
        outer: '#000000', gap: '#000000', panel: '#0c0c0e', card: '#16161a', hover: '#222226', divider: '#222226', bar: '#0c0c0e',
        chat: '#000000', chatEdge: '#141416', input: '#0c0c0e', inputEdge: '#1c1c20', fly: '#101013', flyEdge: '#26262a',
        muteBg: '#2a1519', text: '#abacb2', bright: '#fbfbfb', name: '#fbfbfb', time: '#81828a', msg: '#e3e4e8', replyName: '#adadae',
        replyText: '#d6d7dc', spine: '#3a3b42', placeholder: '#6c6d76', red: '#da3e44', rail: '#000000', shadow: 'rgba(0,0,0,0.7)',
        cursorFill: '#ffffff', cursorLine: '#000000',
    },
    light: {
        outer: '#e3e5e8', gap: '#e3e5e8', panel: '#f2f3f5', card: '#ffffff', hover: '#e3e5e8', divider: '#e3e5e8', bar: '#ebedef',
        chat: '#ffffff', chatEdge: '#e3e5e8', input: '#ebedef', inputEdge: '#e3e5e8', fly: '#ffffff', flyEdge: '#d4d7dc',
        muteBg: '#fbe3e4', text: '#4e5058', bright: '#060607', name: '#060607', time: '#5c5e66', msg: '#313338', replyName: '#4e5058',
        replyText: '#313338', spine: '#c4c9ce', placeholder: '#80848e', red: '#d83c3e', rail: '#e3e5e8', shadow: 'rgba(0,0,0,0.2)',
        cursorFill: '#ffffff', cursorLine: '#000000',
    },
};

/* ------------------------------------------------------------------- icons */

function chevron(ctx, x, y, colour, dir = 'right', size = 4) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (dir === 'right') {
        ctx.moveTo(x - size / 2, y - size);
        ctx.lineTo(x + size / 2, y);
        ctx.lineTo(x - size / 2, y + size);
    }
    else {
        ctx.moveTo(x - size, y - size / 2);
        ctx.lineTo(x, y + size / 2);
        ctx.lineTo(x + size, y - size / 2);
    }
    ctx.stroke();
    ctx.restore();
}

function pencil(ctx, cx, cy, colour) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = colour;
    roundRectPath(ctx, -2.4, -8.5, 4.8, 11, 1.2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-2.4, 3.6);
    ctx.lineTo(2.4, 3.6);
    ctx.lineTo(0, 8.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

/** The status shape: a coloured disc, with the cut-out Discord uses for Idle, Do Not Disturb and Invisible. */
function statusDot(ctx, cx, cy, r, status, cut) {
    ctx.save();
    if (status === 'online') {
        ctx.fillStyle = '#23a55a';
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
    }
    else if (status === 'idle') {
        ctx.fillStyle = '#f0b232';
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = cut;
        ctx.beginPath();
        ctx.arc(cx - r * 0.45, cy - r * 0.45, r * 0.62, 0, Math.PI * 2);
        ctx.fill();
    }
    else if (status === 'invisible') {
        ctx.fillStyle = '#80848e';
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = cut;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
        ctx.fill();
    }
    else {
        ctx.fillStyle = '#f23f43';
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        fillRound(ctx, cx - r * 0.55, cy - r * 0.18, r * 1.1, r * 0.36, r * 0.18, cut);
    }
    ctx.restore();
}

function bellSlash(ctx, cx, cy, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = 1.7;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy + 3.5);
    ctx.quadraticCurveTo(cx - 3.6, cy + 2.2, cx - 3.6, cy - 1.2);
    ctx.bezierCurveTo(cx - 3.6, cy - 5.2, cx + 3.6, cy - 5.2, cx + 3.6, cy - 1.2);
    ctx.quadraticCurveTo(cx + 3.6, cy + 2.2, cx + 5, cy + 3.5);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + 6, 1.5, 0, Math.PI);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - 6.5, cy - 6.5);
    ctx.lineTo(cx + 6.5, cy + 7);
    ctx.stroke();
    ctx.restore();
}

function medal(ctx, cx, cy, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy - 1.8, 5.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy - 1.8, 1.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - 3.2, cy + 2.6);
    ctx.lineTo(cx - 4.6, cy + 8);
    ctx.lineTo(cx, cy + 6.2);
    ctx.lineTo(cx + 4.6, cy + 8);
    ctx.lineTo(cx + 3.2, cy + 2.6);
    ctx.stroke();
    ctx.restore();
}

function orbs(ctx, cx, cy, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - 4.2);
    ctx.lineTo(cx + 4.2, cy);
    ctx.lineTo(cx, cy + 4.2);
    ctx.lineTo(cx - 4.2, cy);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
}

function personDisc(ctx, cx, cy, colour, cut) {
    ctx.save();
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = cut;
    ctx.beginPath();
    ctx.arc(cx, cy - 2.4, 2.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, cy + 5.6, 5.2, 3.6, 0, Math.PI, 0);
    ctx.fill();
    ctx.restore();
}

function idBox(ctx, cx, cy, colour, cut, family) {
    fillRound(ctx, cx - 8, cy - 6.5, 16, 13, 3, colour);
    ctx.fillStyle = cut;
    ctx.font = fontString(family, 8, { weight: 700 });
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ID', cx, cy + 0.6);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
}

function micMuted(ctx, cx, cy, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    roundRectPath(ctx, cx - 2.8, cy - 8, 5.6, 10, 2.8);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - 5.8, cy - 1);
    ctx.quadraticCurveTo(cx - 5.8, cy + 5, cx, cy + 5);
    ctx.quadraticCurveTo(cx + 5.8, cy + 5, cx + 5.8, cy - 1);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy + 5);
    ctx.lineTo(cx, cy + 8);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy - 8);
    ctx.lineTo(cx + 8, cy + 8);
    ctx.stroke();
    ctx.restore();
}

function headphones(ctx, cx, cy, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, 7.4, Math.PI * 1.02, Math.PI * 1.98);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 7.4, cy - 0.4);
    ctx.lineTo(cx - 7.4, cy + 1.2);
    ctx.moveTo(cx + 7.4, cy - 0.4);
    ctx.lineTo(cx + 7.4, cy + 1.2);
    ctx.stroke();
    fillRound(ctx, cx - 8.6, cy - 0.6, 4.2, 8, 2, colour);
    fillRound(ctx, cx + 4.4, cy - 0.6, 4.2, 8, 2, colour);
    ctx.restore();
}

function cog(ctx, cx, cy, colour, hole) {
    ctx.save();
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(cx, cy, 6.2, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 8; i++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((Math.PI / 4) * i);
        roundRectPath(ctx, -2, -9, 4, 5, 1);
        ctx.fill();
        ctx.restore();
    }
    ctx.fillStyle = hole;
    ctx.beginPath();
    ctx.arc(cx, cy, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

/** The pointing-hand mouse cursor, fingertip at (tx, ty). Every part is outlined first, then filled, so the outline merges. */
function pointer(ctx, tx, ty, pal) {
    ctx.save();
    ctx.translate(tx, ty);
    ctx.lineJoin = 'round';
    const parts = [
        [-2.3, 0, 4.6, 12, 2.3],      // index finger
        [2.3, 7.2, 3.8, 9, 1.9],      // middle knuckle
        [6, 8.2, 3.6, 8.6, 1.8],      // ring knuckle
        [9.5, 9.4, 3.4, 7.6, 1.7],    // little knuckle
        [-2.3, 9, 14.6, 10.5, 4],     // palm
        [-7, 10.6, 5.2, 4.4, 2.2],    // thumb
        [-0.5, 16, 11.6, 6.2, 2.4],   // wrist
    ];
    ctx.fillStyle = pal.cursorLine;
    ctx.strokeStyle = pal.cursorLine;
    ctx.lineWidth = 2.6;
    for (const [x, y, w, h, r] of parts) {
        roundRectPath(ctx, x, y, w, h, r);
        ctx.stroke();
    }
    ctx.fillStyle = pal.cursorFill;
    for (const [x, y, w, h, r] of parts) {
        roundRectPath(ctx, x, y, w, h, r);
        ctx.fill();
    }
    // The creases between the folded fingers.
    ctx.strokeStyle = pal.cursorLine;
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    for (const x of [5.9, 9.4]) {
        ctx.beginPath();
        ctx.moveTo(x, 11.4);
        ctx.lineTo(x, 15.6);
        ctx.stroke();
    }
    ctx.restore();
}

/* ------------------------------------------------------------- small text */

/** "5:36 AM" / "17:36" → minutes since midnight and the style, or null for any other text. */
function parseClock(text) {
    const m = String(text ?? '').trim().match(/^(\d{1,2}):(\d{2})(?:\s?([AaPp])[Mm])?$/);
    if (!m)
        return null;
    let h = Number(m[1]);
    const min = Number(m[2]);
    if (min > 59)
        return null;
    const ampm = m[3]?.toUpperCase() ?? null;
    if (ampm) {
        if (h < 1 || h > 12)
            return null;
        h = (h % 12) + (ampm === 'P' ? 12 : 0);
    }
    else if (h > 23) {
        return null;
    }
    return { minutes: h * 60 + min, twelve: Boolean(ampm) };
}

function formatClock(clock, plus) {
    const total = (((clock.minutes + plus) % 1440) + 1440) % 1440;
    const h = Math.floor(total / 60);
    const min = String(total % 60).padStart(2, '0');
    if (!clock.twelve)
        return `${String(h).padStart(2, '0')}:${min}`;
    return `${h % 12 || 12}:${min} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** The time shown on group `i`: the base time, going up a minute every second group. Text that is not a time is repeated. */
export function groupTime(base, i) {
    const clock = parseClock(base);
    return clock ? formatClock(clock, Math.floor(i / 2)) : String(base ?? '');
}

function wrap(font, text, maxWidth, maxLines = 4) {
    const out = [];
    for (const paragraph of String(text).split('\n')) {
        let line = '';
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
            let w = word;
            while (measure(font, w) > maxWidth) {
                // A word wider than the whole line: break it where it stops fitting.
                let n = w.length - 1;
                while (n > 1 && measure(font, w.slice(0, n)) > maxWidth)
                    n--;
                if (line) {
                    out.push(line);
                    line = '';
                }
                out.push(w.slice(0, n));
                w = w.slice(n);
            }
            const next = line ? `${line} ${w}` : w;
            if (line && measure(font, next) > maxWidth) {
                out.push(line);
                line = w;
            }
            else {
                line = next;
            }
        }
        out.push(line);
    }
    const lines = out.filter((l, i) => l || i < out.length - 1 || out.length === 1);
    if (lines.length > maxLines) {
        const kept = lines.slice(0, maxLines);
        kept[maxLines - 1] = ellipsize(font, `${kept[maxLines - 1]} ${lines.slice(maxLines).join(' ')}`, maxWidth);
        return kept;
    }
    return lines.length ? lines : [''];
}

/* -------------------------------------------------------------- the chat */

/** Groups the chat lines the way Discord does: a new group when the speaker changes or a line is a reply. */
function layoutChat(chat, me, fonts, maxWidth) {
    const partner = chat.with;
    const groups = [];
    const lines = (chat.lines ?? []).slice(-MAX_CHAT_LINES);
    let prev = null;
    for (const line of lines) {
        const startNew = !groups.length || groups.at(-1).me !== Boolean(line.me) || (line.reply && prev);
        if (startNew) {
            groups.push({
                me: Boolean(line.me),
                reply: line.reply && prev ? { name: prev.me ? me.name : partner.name, text: prev.text, me: Boolean(prev.me) } : null,
                msgs: [],
            });
        }
        const lineList = wrap(fonts.msg, line.text, maxWidth);
        groups.at(-1).msgs.push({ lines: lineList, h: lineList.length * 22 + 4 });
        prev = line;
    }
    groups.forEach((g, i) => {
        g.time = groupTime(chat.time, i);
        g.head = 30 + (g.reply ? 23 : 0);
        g.h = g.head + 8.5 + g.msgs.reduce((sum, m) => sum + m.h, 0);
    });
    return groups;
}

function drawChat(ctx, pal, family, o, me, bottom, ox, geo = { W, shift: 0 }) {
    const AVATAR_X = AVATAR_X0 + geo.shift;
    const TEXT_X = TEXT_X0 + geo.shift;
    const W = geo.W;
    const fonts = {
        msg: fontString(family, 14.5, { weight: 400 }), name: fontString(family, 14.2, { weight: 600 }), time: fontString(family, 11, { weight: 500 }),
        reply: fontString(family, 12.7, { weight: 400 }), replyName: fontString(family, 12.7, { weight: 500 }),
    };
    const textW = W - TEXT_X - 18;
    const groups = layoutChat(o.chat, me, fonts, textW);
    let y = bottom - groups.reduce((sum, g) => sum + g.h, 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox + CHAT_X, -2000, W - CHAT_X, 2000 + INPUT_TOP + 4);
    ctx.clip();
    for (const g of groups) {
        const who = g.me ? me : o.chat.with;
        const nameY = y + g.head;
        if (g.reply) {
            const ry = nameY - 24.5;
            const quoted = g.reply.me ? me : o.chat.with;
            // The spine: up from the avatar, round the corner, across to the quoted message.
            ctx.strokeStyle = pal.spine;
            ctx.lineWidth = 2;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(ox + AVATAR_X + 20, nameY - 9);
            ctx.lineTo(ox + AVATAR_X + 20, ry + 4);
            ctx.quadraticCurveTo(ox + AVATAR_X + 20, ry, ox + AVATAR_X + 24, ry);
            ctx.lineTo(ox + TEXT_X - 4, ry);
            ctx.stroke();
            drawCircleImage(ctx, quoted.avatar ?? null, ox + TEXT_X + 2, ry - 7, 14, '#5865f2', quoted.name);
            ctx.textBaseline = 'middle';
            ctx.font = fonts.replyName;
            ctx.fillStyle = pal.replyName;
            const tag = `@${g.reply.name}`;
            const tagW = measure(fonts.replyName, tag);
            ctx.fillText(tag, ox + TEXT_X + 22, ry + 1);
            ctx.font = fonts.reply;
            ctx.fillStyle = pal.replyText;
            const room = W - (TEXT_X + 22 + tagW + 6) - 18;
            ctx.fillText(ellipsize(fonts.reply, g.reply.text.replace(/\s+/g, ' '), Math.max(40, room)), ox + TEXT_X + 22 + tagW + 6, ry + 1);
        }
        drawCircleImage(ctx, who.avatar ?? null, ox + AVATAR_X, nameY - 9, 40, '#5865f2', who.name);
        ctx.textBaseline = 'middle';
        ctx.font = fonts.name;
        ctx.fillStyle = pal.name;
        const shown = ellipsize(fonts.name, who.name, 200);
        ctx.fillText(shown, ox + TEXT_X, nameY + 1);
        ctx.font = fonts.time;
        ctx.fillStyle = pal.time;
        ctx.fillText(g.time, ox + TEXT_X + measure(fonts.name, shown) + 9, nameY + 1.5);
        let my = nameY + 8.5;
        ctx.font = fonts.msg;
        ctx.fillStyle = pal.msg;
        for (const m of g.msgs) {
            m.lines.forEach((l, i) => ctx.fillText(l, ox + TEXT_X, my + 2 + 11 + i * 22 + 1));
            my += m.h;
        }
        y += g.h;
    }
    ctx.restore();
    ctx.textBaseline = 'alphabetic';
}

function drawInput(ctx, pal, family, partnerName, ox, dy, W0 = W) {
    const W = W0;
    ctx.save();
    ctx.translate(0, dy);
    roundRectPath(ctx, ox + 400.5, INPUT_TOP, W + 40 - 400.5, 56.5, 8);
    ctx.fillStyle = pal.input;
    ctx.fill();
    ctx.strokeStyle = pal.inputEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = pal.text;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ox + 412 - 6, 362.5);
    ctx.lineTo(ox + 412 + 6, 362.5);
    ctx.moveTo(ox + 412, 356.5);
    ctx.lineTo(ox + 412, 368.5);
    ctx.stroke();
    const font = fontString(family, 13.9, { weight: 400 });
    ctx.font = font;
    ctx.fillStyle = pal.placeholder;
    ctx.textBaseline = 'middle';
    ctx.fillText(ellipsize(font, `Message @${partnerName}`, 300), ox + 433, 363.5);
    ctx.restore();
    ctx.textBaseline = 'alphabetic';
}

/* --------------------------------------------------------------- the rail */

const RAIL_COLOURS = ['#5865f2', '#eb459e', '#3ba55c', '#faa61a', '#ed4245'];

function drawRail(ctx, pal, family, H) {
    ctx.fillStyle = pal.rail;
    ctx.fillRect(0, 0, RAIL, H);
    // Home (the Discord button), a divider, then a few servers.
    fillRound(ctx, 12, 8, 48, 48, 16, '#5865f2');
    ctx.fillStyle = '#ffffff';
    fillRound(ctx, 24, 24, 24, 16, 8, '#ffffff');
    fillRound(ctx, 0, 20, 4, 24, 2, pal.bright);
    ctx.fillStyle = pal.divider;
    ctx.fillRect(22, 66, 28, 2);
    for (let i = 0; i < 4; i++) {
        const cy = 100 + i * 56;
        ctx.fillStyle = RAIL_COLOURS[(i + 1) % RAIL_COLOURS.length];
        ctx.beginPath();
        ctx.arc(36, cy, 24, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = fontString(family, 18, { weight: 700 });
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('GMDP'[i], 36, cy + 1);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
}

/* ----------------------------------------------------------------- the menu */

function drawMenu(ctx, pal, family, o, me, status) {
    const label = fontString(family, 12.8, { weight: 500 });
    // The panel behind the menu: it runs off the top of the picture, its bottom corners are round.
    fillRound(ctx, POP_X, -30, POP_W, 30 + 332.5, 10, pal.panel);

    // Card 1: Edit Profile, status, Badges, Orbs.
    fillRound(ctx, CARD_X, 8, CARD_W, 194.5, 8, pal.card);
    const rows = [32.5, 81, 130, 179];
    for (const y of [56.5, 105.5, 154.5]) {
        ctx.fillStyle = pal.divider;
        ctx.fillRect(CARD_X + 12, y, CARD_W - 24, 1);
    }
    ctx.font = label;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.text;
    pencil(ctx, 48, rows[0], pal.text);
    ctx.fillText('Edit Profile', 64, rows[0] - 0.5);
    statusDot(ctx, 48, rows[1], 7.5, status, pal.card);
    ctx.fillStyle = pal.text;
    ctx.fillText(STATUS_LABEL[status], 64, rows[1] - 0.5);
    medal(ctx, 48, rows[2], pal.text);
    ctx.fillStyle = pal.text;
    ctx.fillText('Badges', 64, rows[2] - 0.5);
    orbs(ctx, 48, rows[3], pal.text);
    ctx.fillStyle = pal.text;
    ctx.fillText('0 Orbs', 64, rows[3] - 0.5);
    // NEW tag on Edit Profile.
    fillRound(ctx, 234, rows[0] - 8, 42, 16, 8, '#5865f2');
    ctx.font = fontString(family, 10.5, { weight: 700 });
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText('NEW', 255, rows[0] + 0.8);
    ctx.textAlign = 'left';
    if (status === 'dnd')
        bellSlash(ctx, 238, rows[1], pal.text);
    chevron(ctx, 268.5, rows[1], pal.text);
    chevron(ctx, 268.5, rows[3], pal.text);

    // Card 2: Switch Accounts (hovered, because its menu is open), Copy User ID.
    fillRound(ctx, CARD_X, 215, CARD_W, 97, 8, pal.card);
    fillRound(ctx, CARD_X + 8, 223, CARD_W - 16, 32, 6, pal.hover);
    personDisc(ctx, 48, 239, pal.bright, pal.hover);
    ctx.font = label;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.bright;
    ctx.fillText('Switch Accounts', 64, 238.5);
    chevron(ctx, 268.5, 239, pal.bright);
    ctx.fillStyle = pal.divider;
    ctx.fillRect(CARD_X + 12, 263.5, CARD_W - 24, 1);
    idBox(ctx, 48, 288, pal.text, pal.card, family);
    ctx.font = label;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.text;
    ctx.fillText('Copy User ID', 64, 287.5);
    ctx.textBaseline = 'alphabetic';
}

function drawUserBar(ctx, pal, family, me, status) {
    fillRound(ctx, 8, 338.5, 358.5, 57, 8, pal.bar);
    drawCircleImage(ctx, me.avatar ?? null, 20, 350.5, 32, '#5865f2', me.name);
    // The status dot sits on the avatar's corner, with a ring in the bar's colour around it.
    ctx.fillStyle = pal.bar;
    ctx.beginPath();
    ctx.arc(47, 378, 8.2, 0, Math.PI * 2);
    ctx.fill();
    statusDot(ctx, 47, 378, 6, status, pal.bar);
    ctx.textBaseline = 'middle';
    const nameFont = fontString(family, 13.7, { weight: 600 });
    ctx.font = nameFont;
    ctx.fillStyle = pal.name;
    ctx.fillText(ellipsize(nameFont, me.name, 138), 60, 358.5);
    const subFont = fontString(family, 11, { weight: 400 });
    ctx.font = subFont;
    ctx.fillStyle = pal.text;
    ctx.fillText(ellipsize(subFont, me.username, 138), 60, 376);
    ctx.textBaseline = 'alphabetic';
    // Muted mic with its drop-down, then deafen and settings.
    fillRound(ctx, 208, 351, 49, 32, 6, pal.muteBg);
    ctx.fillStyle = pal.bar;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(240.5, 351, 1, 32);
    ctx.globalAlpha = 1;
    micMuted(ctx, 223.5, 367.5, pal.red);
    chevron(ctx, 249, 367.5, pal.red, 'down', 3.6);
    headphones(ctx, 281, 367.5, pal.text);
    chevron(ctx, 306, 367.5, pal.text, 'down', 3.6);
    cog(ctx, 338, 367.5, pal.text, pal.bar);
}

/** How wide the account flyout is: the longest name and its tick, never narrower than Discord's own. */
function flyoutWidth(family, accounts) {
    const name = fontString(family, 12.3, { weight: 500 });
    const widest = Math.max(0, ...accounts.map((a) => measure(name, ellipsize(name, a.label, 200))));
    return Math.max(FLY_MIN_W, 345 - FLY_X + widest + 14 + 18 + 18);
}

function drawFlyout(ctx, pal, family, o, accounts, manage) {
    const name = fontString(family, 12.3, { weight: 500 });
    const nameX = 345;
    const w = flyoutWidth(family, accounts);
    const h = manage ? ROW_H * accounts.length + 68 : ROW_H * accounts.length + 16;
    const y0 = Math.min(209.5, o.bottom - h);
    ctx.save();
    ctx.shadowColor = pal.shadow;
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    fillRound(ctx, FLY_X, y0, w, h, 8, pal.fly);
    ctx.restore();
    roundRectPath(ctx, FLY_X + 0.5, y0 + 0.5, w - 1, h - 1, 8);
    ctx.strokeStyle = pal.flyEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
    let y = y0 + 8;
    ctx.textBaseline = 'middle';
    for (const a of accounts) {
        const cy = y + ROW_H / 2;
        drawCircleImage(ctx, a.avatar ?? null, FLY_X + 16, cy - 12, 24, '#5865f2', a.label);
        ctx.textBaseline = 'middle';
        const shown = ellipsize(name, a.label, 200);
        ctx.font = name;
        ctx.fillStyle = pal.bright;
        ctx.fillText(shown, nameX, cy);
        // The tick (or warning) sits at the right edge of the row, like Discord's own submenu.
        const ix = FLY_X + w - 16 - 9;
        if (a.disabled) {
            ctx.fillStyle = '#f23f43';
            ctx.beginPath();
            ctx.arc(ix, cy, 9, 0, Math.PI * 2);
            ctx.fill();
            fillRound(ctx, ix - 1.2, cy - 5, 2.4, 6.6, 1.2, '#ffffff');
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(ix, cy + 4.4, 1.5, 0, Math.PI * 2);
            ctx.fill();
        }
        else if (a.active) {
            ctx.fillStyle = '#5865f2';
            ctx.beginPath();
            ctx.arc(ix, cy, 9, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(ix - 3.6, cy + 0.3);
            ctx.lineTo(ix - 1.1, cy + 2.8);
            ctx.lineTo(ix + 3.8, cy - 2.7);
            ctx.stroke();
        }
        y += ROW_H;
    }
    if (manage) {
        y += 9;
        ctx.fillStyle = pal.divider;
        ctx.fillRect(FLY_X + 8.5, Math.round(y), w - 17, 1);
        ctx.font = name;
        ctx.fillStyle = pal.bright;
        ctx.textBaseline = 'middle';
        ctx.fillText('Manage Accounts', FLY_X + 17, y + 25.5);
    }
    ctx.textBaseline = 'alphabetic';
}

/* ------------------------------------------------------------------- scene */

export async function renderFakeSwitcherScene(s) {
    await canvasLib();
    const pal = PALETTES[s.theme] ?? PALETTES.dark;
    const family = DISPLAY_FONTS.default.family;
    const status = STATUS_LABEL[s.status] ? s.status : 'dnd';
    const layout = ['chat', 'servers', 'blank'].includes(s.layout) ? s.layout : 'chat';
    const manage = s.manage !== false;
    const me = { name: s.me?.name ?? 'you', username: s.me?.username ?? s.me?.name ?? 'you', avatar: s.me?.avatar ?? null };
    const accounts = (s.accounts ?? []).slice(0, MAX_ACCOUNTS).map((a) => ({
        label: a.label ?? a.name, avatar: a.avatar ?? null, active: Boolean(a.active), disabled: Boolean(a.disabled),
    }));
    const ox = layout === 'servers' ? RAIL : 0;
    // Discord's flyout sits over the chat. Drawn as-is it hides the names and messages, so the chat is moved right
    // until it clears the flyout, and the window grows by the same amount.
    const hasChat = layout !== 'blank' && Boolean(s.chat?.lines?.length);
    const shift = hasChat ? Math.max(0, Math.ceil(FLY_X + flyoutWidth(family, accounts) + 22 - AVATAR_X0)) : 0;
    const SW = W + shift;
    const width = SW + ox;
    const { canvas, ctx } = await newCanvas(width, BASE_H, 2);

    ctx.fillStyle = pal.outer;
    ctx.fillRect(0, 0, width, BASE_H);
    if (layout === 'servers')
        drawRail(ctx, pal, family, BASE_H);

    ctx.save();
    ctx.translate(ox, 0);
    // The gap between the menu and the chat, then the chat itself with its hairline edge.
    ctx.fillStyle = pal.gap;
    ctx.fillRect(POP_X + POP_W, 0, CHAT_X - POP_X - POP_W, BASE_H);
    ctx.fillStyle = pal.chat;
    ctx.fillRect(CHAT_X, 0, SW - CHAT_X, BASE_H);
    ctx.fillStyle = pal.chatEdge;
    ctx.fillRect(CHAT_X - 0.5, 0, 1, BASE_H);
    ctx.restore();

    if (layout !== 'blank' && s.chat?.lines?.length) {
        const partner = { name: s.chat.with?.name ?? 'Someone', avatar: s.chat.with?.avatar ?? null };
        drawChat(ctx, pal, family, { ...s, chat: { ...s.chat, with: partner } }, me, LAST_BOTTOM, ox, { W: SW, shift });
    }
    if (layout !== 'blank')
        drawInput(ctx, pal, family, s.chat?.with?.name ?? 'Someone', ox, 0, SW);

    ctx.save();
    ctx.translate(ox, 0);
    drawMenu(ctx, pal, family, s, me, status);
    if (s.userBar !== false)
        drawUserBar(ctx, pal, family, me, status);
    // A tall list slides up to stay clear of the user bar, the way Discord moves a menu that would run off the screen.
    drawFlyout(ctx, pal, family, { bottom: s.userBar !== false ? 334 : BASE_H - 8 }, accounts, manage);
    if (s.cursor !== false)
        pointer(ctx, 240, 233, pal);
    ctx.restore();

    return toPng(canvas);
}
