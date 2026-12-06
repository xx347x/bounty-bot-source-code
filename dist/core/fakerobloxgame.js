/**
 * Fake Roblox web profile, in-game player list and in-game chat, used by `/generate fake-roblox-profile`,
 * `/generate fake-roblox-players` and `/generate fake-roblox-chat`. Measured from screenshots.
 *
 * renderFakeRobloxProfile(s) → PNG Buffer
 * s: {
 *   theme?: 'dark' | 'light', displayName, username, avatar?: Image (headshot), body?: Image (full avatar),
 *   verified?: boolean, online?: boolean, connections, followers, following, bio?: string,
 *   relation?: 'own' | 'stranger' | 'friend', tab?: 'about' | 'creations',
 * }
 *
 * renderFakeRobloxPlayers(s) → PNG Buffer
 * s: {
 *   view?: 'list' (the top-right list) | 'card' (the list with a player's card open) | 'menu' (the Esc menu's People tab),
 *   backdrop?: 'baseplate' | 'grass' | 'night' | 'dark' | 'transparent' (list only), image?: Image,
 *   players: [{ displayName, username, avatar?: Image (headshot), body?: Image (whole avatar, for the menu), friend?: boolean,
 *              verified?: boolean, stat?: string }]  (up to 12),
 *   selected?: number, relation?: 'request' | 'pending' | 'friend',
 *   stat?: string (a leaderboard column, like "Money"), team?: { name, colour, total },
 *   topbar?: { mode?: 'normal' | 'menu' | 'playtest' | 'popup', voice?: boolean },
 * }
 *
 * renderFakeRobloxChat(s) → PNG Buffer
 * s: {
 *   backdrop?, image?, lines: [{ name?, text, system?: boolean }]  (up to 12), list?: boolean (player list too),
 *   typing?: string (text in the chat bar), topbar?: (as above),
 * }
 *
 * Roblox's Builder Sans is used if the host has it; the bundled Inter stands in otherwise.
 */
import { canvasLib, drawCoverImage, fillRound, fontString, measure, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { drawRichText, ellipsizeRich, fillPath24, measureRich, preloadEmojiFor, wrapRich } from './socialkit.js';
import {
    BLOCK, CAMERA_O, CHAT, COG_O, EXAMINE, FLAG_ALERT_O, GRID, HELP_O, INVITE_O, LIST, PEOPLE, PEOPLE_OUT, PERSON, REPORT, SEND, USER_CHECK_O,
    USER_MINUS, USER_PLUS, USER_PLUS_O,
} from './socialicons.js';

const FAMILY = 'BountyBuilder, "Builder Sans", "Gotham SSm", BountySans, "Noto Sans", Arial, sans-serif';
const F = (size, weight = 400) => fontString(FAMILY, size, { weight });
const SCALE = 2;

/** Roblox's chat name colours, picked from the name exactly the way the game does it. */
const NAME_COLOURS = ['#fd2943', '#01a2ff', '#02b857', '#b480ff', '#da8541', '#f5cd30', '#e8bac8', '#d7c59a'];
export function robloxNameColour(name) {
    const s = String(name ?? '');
    let value = 0;
    for (let i = 0; i < s.length; i++) {
        let c = s.charCodeAt(i);
        let reverse = s.length - i;
        if (s.length % 2 === 1)
            reverse -= 1;
        if (reverse % 4 >= 2)
            c = -c;
        value += c;
    }
    return NAME_COLOURS[((value % NAME_COLOURS.length) + NAME_COLOURS.length) % NAME_COLOURS.length];
}

const TEAM_COLOURS = { red: '#c4281c', blue: '#0d69ac', green: '#287f47', yellow: '#f5cd30', orange: '#da8541', purple: '#6b327c', pink: '#e8bac8', white: '#f2f3f3', black: '#1b2a35' };
export const robloxTeamColour = (name) => TEAM_COLOURS[String(name ?? '').toLowerCase()] ?? (/^#[0-9a-f]{6}$/i.test(String(name)) ? String(name) : TEAM_COLOURS.red);

function circle(ctx, cx, cy, r, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
}

/** A headshot: Roblox thumbnails are transparent, so a disc (or tile) shows behind. */
function headshot(ctx, img, x, y, size, bg, { round = true, radius = 8 } = {}) {
    ctx.save();
    if (round) {
        ctx.beginPath();
        ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    }
    else {
        roundRectPath(ctx, x, y, size, size, radius);
    }
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.clip();
    if (img)
        ctx.drawImage(img, x, y, size, size);
    else
        fillPath24(ctx, PERSON, x + size / 2, y + size / 2 + size * 0.06, size * 0.7, 'rgba(255,255,255,0.55)');
    ctx.restore();
}

/** Roblox's verified badge: a blue square tilted 15 degrees, with an upright white tick. */
export function verifiedBadge(ctx, cx, cy, size) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.save();
    ctx.rotate((15 * Math.PI) / 180);
    const side = size * 0.8165;
    ctx.fillStyle = '#0066ff';
    ctx.fillRect(-side / 2, -side / 2, side, side);
    ctx.restore();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = size * 0.11;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    ctx.moveTo(-0.195 * size, 0.007 * size);
    ctx.lineTo(-0.078 * size, 0.124 * size);
    ctx.lineTo(0.194 * size, -0.192 * size);
    ctx.stroke();
    ctx.restore();
}

const shadowed = (ctx, draw) => {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 2.5;
    ctx.shadowOffsetY = 1;
    draw();
    ctx.restore();
};

/* --------------------------------------------------------------- the profile */

const PROFILE = {
    dark: { bg: '#121215', clear: 'rgba(18,18,21,0)', stage0: '#1c1d22', stage1: '#121215', text: '#f7f7f8', sub: '#bbbcbe', chip: '#25272d', rule: '#2e3036', disc: '#22242a' },
    light: { bg: '#ffffff', clear: 'rgba(255,255,255,0)', stage0: '#eef0f2', stage1: '#ffffff', text: '#191b1d', sub: '#606162', chip: '#f0f1f3', rule: '#e3e4e6', disc: '#e3e5e8' },
};

export async function renderFakeRobloxProfile(s) {
    await canvasLib();
    const pal = PROFILE[s.theme === 'light' ? 'light' : 'dark'];
    const W = 1000;
    const displayName = String(s.displayName || s.username || 'Player').slice(0, 30);
    const username = String(s.username || displayName).replace(/^@/, '').slice(0, 30);
    const bio = String(s.bio ?? '').replace(/\\n/g, '\n').slice(0, 300);
    const emoji = await preloadEmojiFor(displayName, bio);
    const bioLines = bio ? wrapRich(F(14), 14, bio, W - 64).slice(0, 3) : [];
    const bioH = bioLines.length ? bioLines.length * 21 + 22 : 0;
    const H = 408 + bioH + 52;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    // The stage the avatar stands on.
    const g = ctx.createLinearGradient(0, 0, 0, 280);
    g.addColorStop(0, pal.stage0);
    g.addColorStop(1, pal.stage1);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, 280);
    if (s.body) {
        const bh = 262;
        const bw = bh * (s.body.width / s.body.height);
        ctx.drawImage(s.body, W / 2 - bw / 2, 8, bw, bh);
        const fade = ctx.createLinearGradient(0, 222, 0, 272);
        fade.addColorStop(0, pal.clear);
        fade.addColorStop(1, pal.bg);
        ctx.fillStyle = fade;
        ctx.fillRect(W / 2 - bw / 2 - 4, 222, bw + 8, 52);
    }
    fillRound(ctx, W - 104, 9, 50, 46, 8, pal.chip);
    drawRichText(ctx, '3D', W - 79, 37, { font: F(14, 600), size: 14, colour: pal.text, align: 'center' });

    // Headshot, name, buttons
    headshot(ctx, s.avatar ?? null, 32, 223, 122, pal.disc);
    if (s.online !== false) {
        circle(ctx, 134, 327, 13.5, pal.bg);
        circle(ctx, 134, 327, 11, '#0a9bff');
        fillPath24(ctx, PERSON, 134, 327, 14, '#ffffff');
    }
    const nameW = drawRichText(ctx, ellipsizeRich(F(27, 700), 27, displayName, 420), 166, 283, { font: F(27, 700), size: 27, colour: pal.text, emoji });
    if (s.verified)
        verifiedBadge(ctx, 166 + nameW + 20, 273, 25);
    drawRichText(ctx, `@${username}`, 166, 306, { font: F(15), size: 15, colour: pal.text });

    const relation = s.relation ?? 'own';
    const labels = relation === 'own' ? ['Edit Profile', 'Edit Avatar'] : relation === 'friend' ? ['Message', 'Join'] : ['Add Connection', 'Follow'];
    let bx = W - 43 - 38;
    fillRound(ctx, bx, 265, 38, 38, 8, pal.chip);
    for (const dx of [-5, 0, 5])
        circle(ctx, bx + 19 + dx, 284, 1.7, pal.text);
    [...labels].reverse().forEach((label, i) => {
        const primary = relation === 'stranger' && i === 1;
        const w = Math.max(131, measure(F(13.5, 600), label) + 44);
        bx -= w + 8;
        fillRound(ctx, bx, 265, w, 38, 8, primary ? '#335fff' : pal.chip);
        drawRichText(ctx, label, bx + w / 2, 289, { font: F(13.5, 600), size: 13.5, colour: primary ? '#ffffff' : pal.text, align: 'center' });
    });

    // "87 Connections" chips
    let cx = 32;
    for (const [n, word] of [[s.connections ?? '0', 'Connections'], [s.followers ?? '0', 'Followers'], [s.following ?? '0', 'Following']]) {
        const text = `${n} ${word}`;
        const w = measure(F(13.5, 600), text) + 24;
        fillRound(ctx, cx, 360, w, 31, 15.5, pal.chip);
        drawRichText(ctx, text, cx + 12, 380.5, { font: F(13.5, 600), size: 13.5, colour: pal.text });
        cx += w + 8;
    }
    let y = 408;
    if (bioLines.length) {
        bioLines.forEach((line, i) => drawRichText(ctx, line, 32, y + 16 + i * 21, { font: F(14), size: 14, colour: pal.sub, emoji }));
        y += bioH;
    }
    // Tabs
    const active = s.tab === 'creations' ? 1 : 0;
    const half = (W - 64) / 2;
    ['About', 'Creations'].forEach((label, i) => {
        drawRichText(ctx, label, 32 + half * i + half / 2, y + 28, { font: F(14, 600), size: 14, colour: i === active ? pal.text : pal.sub, align: 'center' });
    });
    ctx.fillStyle = pal.rule;
    ctx.fillRect(32, y + 49, W - 64, 1);
    ctx.fillStyle = pal.text;
    ctx.fillRect(32 + half * active, y + 48, half, 2);
    return toPng(canvas);
}

/* ---------------------------------------------------------------- the scene */

function drawScene(ctx, W, H, kind, image) {
    if (image) {
        drawCoverImage(ctx, image, 0, 0, W, H, 0);
        return;
    }
    if (kind === 'dark') {
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, '#24262a');
        g.addColorStop(1, '#15161a');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        return;
    }
    const night = kind === 'night';
    const horizon = Math.round(H * 0.44);
    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, night ? '#05070f' : '#4f95e6');
    sky.addColorStop(1, night ? '#1a2238' : '#cfe6fb');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, horizon);
    const ground = ctx.createLinearGradient(0, horizon, 0, H);
    const [g0, g1] = kind === 'grass' ? ['#6aa85a', '#3f7d33'] : night ? ['#3a3d44', '#24262b'] : ['#b3b7bc', '#84888d'];
    ground.addColorStop(0, g0);
    ground.addColorStop(1, g1);
    ctx.fillStyle = ground;
    ctx.fillRect(0, horizon, W, H - horizon);
    if (kind !== 'grass') {
        // The baseplate's studs grid, in perspective.
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, horizon, W, H - horizon);
        ctx.clip();
        ctx.strokeStyle = night ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1;
        for (let i = -30; i <= 30; i++) {
            ctx.beginPath();
            ctx.moveTo(W / 2, horizon);
            ctx.lineTo(W / 2 + i * 90, H);
            ctx.stroke();
        }
        for (let k = 1; k <= 16; k++) {
            const yy = horizon + (H - horizon) * Math.pow(k / 16, 2.1);
            ctx.beginPath();
            ctx.moveTo(0, yy);
            ctx.lineTo(W, yy);
            ctx.stroke();
        }
        ctx.restore();
    }
}

/* ------------------------------------------------------------- the top bar */
/*
 * Roblox's in-game top bar (2025 redesign), measured from screenshots at 1x:
 *  - the Roblox button: a 44px circle at (12, 8)
 *  - 11px gap, then a 44px-tall pill holding one 44px slot per button: menu (☰, or ✕ in a lighter
 *    circle while the menu is open), chat, and the mic when voice chat is on
 *  - the open menu: a 190px panel 10px under the bar, 8px padding, 56px rows, icon centred 32px in,
 *    label 60px in
 *  - playtesting in Studio turns the bar white, and the first time it shows a "Ready to playtest?" card
 *
 * opts: { mode?: 'normal' | 'menu' | 'playtest' | 'popup', voice?: boolean }
 */
const BAR = { X: 12, Y: 8, H: 44, GAP: 11, SLOT: 44 };
const MENU_PANEL = { W: 190, ROW: 56, PAD: 8, GAP: 10 };
export const TOPBAR_MODES = ['normal', 'menu', 'playtest', 'popup'];
const barMode = (opts) => (TOPBAR_MODES.includes(opts?.mode) ? opts.mode : 'normal');
const MENU_ITEMS = ['Report', 'Self View', 'Capture', 'Leaderboard', 'Emotes', 'Inventory', 'Respawn'];

/** How far down the bar (and an open menu or popup) reaches, so the canvas can be tall enough. */
export function topBarBottom(opts) {
    const mode = barMode(opts);
    const top = BAR.Y + BAR.H + MENU_PANEL.GAP;
    if (mode === 'menu')
        return top + MENU_PANEL.PAD * 2 + MENU_ITEMS.length * MENU_PANEL.ROW + 12;
    if (mode === 'popup')
        return top + 190;
    return BAR.Y + BAR.H;
}

/** Stroke helper: every icon here is a 2px round-capped line drawing in a 24px box around (cx, cy). */
function pen(ctx, colour, width = 2) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
}
function line(ctx, x1, y1, x2, y2) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
}
function strokeRound(ctx, x, y, w, h, r) {
    roundRectPath(ctx, x, y, w, h, r);
    ctx.stroke();
}

const ICONS = {
    logo(ctx, cx, cy, colour, bg) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((15 * Math.PI) / 180);
        ctx.fillStyle = colour;
        ctx.fillRect(-10, -10, 20, 20);
        ctx.fillStyle = bg;
        ctx.fillRect(-3.5, -3.5, 7, 7);
        ctx.restore();
    },
    burger(ctx, cx, cy, c) {
        pen(ctx, c);
        for (const dy of [-6, 0, 6])
            line(ctx, cx - 9, cy + dy, cx + 9, cy + dy);
    },
    close(ctx, cx, cy, c, size = 7.5) {
        pen(ctx, c);
        line(ctx, cx - size, cy - size, cx + size, cy + size);
        line(ctx, cx + size, cy - size, cx - size, cy + size);
    },
    chat(ctx, cx, cy, c) {
        pen(ctx, c, 1.9);
        // A rounded square bubble with its tail at the bottom left, and three lines of "text".
        const x = cx - 9, y = cy - 9.5, w = 18, h = 16, r = 4;
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.arcTo(x + w, y, x + w, y + r, r);
        ctx.lineTo(x + w, y + h - r);
        ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
        ctx.lineTo(x + 7, y + h);
        ctx.lineTo(x + 2.5, y + h + 3.5);
        ctx.lineTo(x + 2.5, y + h - 0.5);
        ctx.arcTo(x, y + h - 0.5, x, y + h - r, 2.5);
        ctx.lineTo(x, y + r);
        ctx.arcTo(x, y, x + r, y, r);
        ctx.closePath();
        ctx.stroke();
        line(ctx, x + 4.5, y + 4.6, x + 13.5, y + 4.6);
        line(ctx, x + 4.5, y + 8, x + 13.5, y + 8);
        line(ctx, x + 4.5, y + 11.4, x + 10, y + 11.4);
    },
    micOff(ctx, cx, cy, c, slash) {
        pen(ctx, c, 1.9);
        strokeRound(ctx, cx - 3.5, cy - 10, 7, 12.5, 3.5);
        ctx.beginPath();
        ctx.arc(cx, cy - 1, 7, 0.1 * Math.PI, 0.9 * Math.PI);
        ctx.stroke();
        line(ctx, cx, cy + 6, cx, cy + 9.5);
        line(ctx, cx - 4, cy + 9.5, cx + 4, cy + 9.5);
        // The slash, with a gap cut either side so it reads on top of the mic.
        ctx.save();
        pen(ctx, slash, 2);
        line(ctx, cx - 9, cy - 9, cx + 9, cy + 9);
        ctx.restore();
    },
    Report(ctx, cx, cy, c) {
        pen(ctx, c);
        ctx.beginPath();
        ctx.moveTo(cx, cy - 10);
        ctx.quadraticCurveTo(cx + 5, cy - 7, cx + 9, cy - 7.5);
        ctx.lineTo(cx + 9, cy - 1);
        ctx.quadraticCurveTo(cx + 8, cy + 6, cx, cy + 10);
        ctx.quadraticCurveTo(cx - 8, cy + 6, cx - 9, cy - 1);
        ctx.lineTo(cx - 9, cy - 7.5);
        ctx.quadraticCurveTo(cx - 5, cy - 7, cx, cy - 10);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - 3.8, cy - 0.5);
        ctx.lineTo(cx - 1, cy + 2.6);
        ctx.lineTo(cx + 4.2, cy - 3);
        ctx.stroke();
    },
    'Self View'(ctx, cx, cy, c) {
        pen(ctx, c);
        ctx.beginPath();
        ctx.arc(cx - 1, cy + 1, 9.5, -0.32 * Math.PI, 1.82 * Math.PI);
        ctx.stroke();
        circle(ctx, cx - 4.4, cy - 1.5, 1.4, c);
        circle(ctx, cx + 2.4, cy - 1.5, 1.4, c);
        ctx.beginPath();
        ctx.arc(cx - 1, cy + 2, 4.6, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        // The sparkle at the top right.
        ctx.fillStyle = c;
        ctx.beginPath();
        const sx = cx + 8, sy = cy - 8.5;
        ctx.moveTo(sx, sy - 4.5);
        ctx.quadraticCurveTo(sx + 0.6, sy - 0.6, sx + 4.5, sy);
        ctx.quadraticCurveTo(sx + 0.6, sy + 0.6, sx, sy + 4.5);
        ctx.quadraticCurveTo(sx - 0.6, sy + 0.6, sx - 4.5, sy);
        ctx.quadraticCurveTo(sx - 0.6, sy - 0.6, sx, sy - 4.5);
        ctx.fill();
    },
    Capture(ctx, cx, cy, c) {
        pen(ctx, c);
        ctx.beginPath();
        ctx.moveTo(cx - 10, cy - 4);
        ctx.arcTo(cx - 10, cy - 6.5, cx - 7.5, cy - 6.5, 2.5);
        ctx.lineTo(cx - 5, cy - 6.5);
        ctx.lineTo(cx - 3, cy - 9);
        ctx.lineTo(cx + 3, cy - 9);
        ctx.lineTo(cx + 5, cy - 6.5);
        ctx.lineTo(cx + 7.5, cy - 6.5);
        ctx.arcTo(cx + 10, cy - 6.5, cx + 10, cy - 4, 2.5);
        ctx.lineTo(cx + 10, cy + 6.5);
        ctx.arcTo(cx + 10, cy + 9, cx + 7.5, cy + 9, 2.5);
        ctx.lineTo(cx - 7.5, cy + 9);
        ctx.arcTo(cx - 10, cy + 9, cx - 10, cy + 6.5, 2.5);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy + 1.2, 3.8, 0, Math.PI * 2);
        ctx.stroke();
    },
    Leaderboard(ctx, cx, cy, c) {
        pen(ctx, c);
        ctx.beginPath();
        ctx.moveTo(cx - 6, cy - 9);
        ctx.lineTo(cx + 6, cy - 9);
        ctx.lineTo(cx + 6, cy - 3);
        ctx.quadraticCurveTo(cx + 6, cy + 3, cx, cy + 3);
        ctx.quadraticCurveTo(cx - 6, cy + 3, cx - 6, cy - 3);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - 6, cy - 7);
        ctx.lineTo(cx - 10, cy - 7);
        ctx.quadraticCurveTo(cx - 10, cy - 1, cx - 5.5, cy - 0.5);
        ctx.moveTo(cx + 6, cy - 7);
        ctx.lineTo(cx + 10, cy - 7);
        ctx.quadraticCurveTo(cx + 10, cy - 1, cx + 5.5, cy - 0.5);
        ctx.stroke();
        line(ctx, cx, cy + 3, cx, cy + 7.5);
        line(ctx, cx - 5, cy + 9.5, cx + 5, cy + 9.5);
        line(ctx, cx - 3, cy + 7.5, cx + 3, cy + 7.5);
    },
    Emotes(ctx, cx, cy, c) {
        pen(ctx, c);
        // A face (top left) with a smaller one tucked in front of it (bottom right).
        strokeRound(ctx, cx - 10, cy - 10, 14, 14, 5);
        circle(ctx, cx - 5.8, cy - 4.8, 1.2, c);
        circle(ctx, cx - 0.4, cy - 4.8, 1.2, c);
        ctx.beginPath();
        ctx.arc(cx - 3.1, cy - 2.6, 3.2, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        strokeRound(ctx, cx + 0.5, cy + 0.5, 9.5, 9.5, 3.5);
        circle(ctx, cx + 3.6, cy + 4.2, 1, c);
        circle(ctx, cx + 7, cy + 4.2, 1, c);
    },
    Inventory(ctx, cx, cy, c) {
        pen(ctx, c);
        ctx.beginPath();
        ctx.moveTo(cx - 3.5, cy - 6.5);
        ctx.lineTo(cx - 3.5, cy - 8);
        ctx.quadraticCurveTo(cx - 3.5, cy - 10, cx - 1.5, cy - 10);
        ctx.lineTo(cx + 1.5, cy - 10);
        ctx.quadraticCurveTo(cx + 3.5, cy - 10, cx + 3.5, cy - 8);
        ctx.lineTo(cx + 3.5, cy - 6.5);
        ctx.stroke();
        strokeRound(ctx, cx - 8, cy - 6.5, 16, 16.5, 5);
        strokeRound(ctx, cx - 4.5, cy + 1.5, 9, 5.5, 1.8);
        line(ctx, cx - 4.5, cy + 3.5, cx + 4.5, cy + 3.5);
    },
    Respawn(ctx, cx, cy, c) {
        pen(ctx, c);
        // A person inside a circular arrow.
        ctx.beginPath();
        ctx.arc(cx, cy, 9.5, -0.35 * Math.PI, 1.45 * Math.PI);
        ctx.stroke();
        const ax = cx + 9.5 * Math.cos(-0.35 * Math.PI), ay = cy + 9.5 * Math.sin(-0.35 * Math.PI);
        line(ctx, ax, ay, ax - 4.2, ay - 0.6);
        line(ctx, ax, ay, ax + 0.4, ay + 4.2);
        ctx.beginPath();
        ctx.arc(cx, cy - 2.5, 2.6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy + 6.5, 5, 1.15 * Math.PI, 1.85 * Math.PI);
        ctx.stroke();
    },
};

/** The bar itself: Roblox button, then the pill. Draw it before anything that sits under an open menu. */
function topBar(ctx, W, opts = {}) {
    const mode = barMode(opts);
    const light = mode === 'playtest' || mode === 'popup';
    const bg = light ? 'rgba(247,247,248,0.97)' : 'rgba(18,19,22,0.86)';
    const fg = light ? '#1b1d1f' : '#ffffff';
    const lift = () => {
        ctx.shadowColor = 'rgba(0,0,0,0.18)';
        ctx.shadowBlur = light ? 8 : 0;
        ctx.shadowOffsetY = light ? 1 : 0;
    };
    const { X, Y, H, GAP, SLOT } = BAR;
    ctx.save();
    lift();
    fillRound(ctx, X, Y, H, H, H / 2, bg);
    ctx.restore();
    ICONS.logo(ctx, X + H / 2, Y + H / 2, fg, light ? '#f7f7f8' : '#121316');

    const slots = [mode === 'menu' ? 'close' : 'burger', 'chat', ...(opts.voice ? ['micOff'] : [])];
    const px = X + H + GAP;
    ctx.save();
    lift();
    fillRound(ctx, px, Y, SLOT * slots.length, H, H / 2, bg);
    ctx.restore();
    slots.forEach((name, i) => {
        const cx = px + SLOT / 2 + i * SLOT;
        const cy = Y + H / 2;
        if (name === 'close') {
            circle(ctx, cx, cy, 18, 'rgba(255,255,255,0.16)');
            ICONS.close(ctx, cx, cy, fg);
        }
        else if (name === 'micOff') {
            ICONS.micOff(ctx, cx, cy, fg, light ? '#e5484d' : fg);
        }
        else {
            ICONS[name](ctx, cx, cy, fg);
        }
    });
}

/** What opens under the bar: the menu panel, or the playtest card. Draw it last, on top of everything. */
function topBarOverlay(ctx, W, opts = {}) {
    const mode = barMode(opts);
    const top = BAR.Y + BAR.H + MENU_PANEL.GAP;
    if (mode === 'menu') {
        const { W: PW, ROW, PAD } = MENU_PANEL;
        const PH = PAD * 2 + MENU_ITEMS.length * ROW;
        fillRound(ctx, BAR.X, top, PW, PH, 10, 'rgba(22,23,26,0.96)');
        MENU_ITEMS.forEach((label, i) => {
            const cy = top + PAD + i * ROW + ROW / 2;
            ICONS[label](ctx, BAR.X + 32, cy, '#ffffff');
            ctx.fillStyle = '#ffffff';
            ctx.font = F(16, 600);
            ctx.textBaseline = 'alphabetic';
            ctx.fillText(label, BAR.X + 60, cy + 5.5);
        });
        return;
    }
    if (mode !== 'popup')
        return;
    // "Ready to playtest?": a white card under the pill, its caret pointing at the chat button.
    const x = BAR.X + BAR.H + BAR.GAP;
    const w = 320;
    const y = top + 2;
    const caretX = x + BAR.SLOT * 1.5;
    const body = wrapRich(F(14.5, 400), 14.5, 'The white Roblox menu indicates that you are playtesting. Always follow Roblox Community Standards.', w - 32);
    const bodyTop = y + 50;
    const btnY = bodyTop + body.length * 20 + 2;
    const h = btnY + 40 + 12 - y;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.22)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#ffffff';
    roundRectPath(ctx, x, y, w, h, 10);
    ctx.moveTo(caretX - 9, y + 0.5);
    ctx.lineTo(caretX, y - 8);
    ctx.lineTo(caretX + 9, y + 0.5);
    ctx.fill();
    ctx.restore();
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#1b1d1f';
    ctx.font = F(17, 700);
    ctx.fillText('Ready to playtest?', x + 16, y + 31);
    ICONS.close(ctx, x + w - 24, y + 25, '#1b1d1f', 6);
    body.forEach((row, i) => drawRichText(ctx, row, x + 16, bodyTop + 4 + i * 20, { font: F(14.5, 400), size: 14.5, colour: '#55595e' }));
    const bw = (w - 24 - 8) / 2;
    fillRound(ctx, x + 12, btnY, bw - 7, 40, 8, '#335fff');
    fillRound(ctx, x + 12 + bw - 7 + 8, btnY, bw + 7, 40, 8, '#e3e5e8');
    ctx.font = F(15.5, 500);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('Continue', x + 12 + (bw - 7) / 2, btnY + 25.5);
    ctx.fillStyle = '#1b1d1f';
    ctx.fillText('Learn more', x + 12 + bw - 7 + 8 + (bw + 7) / 2, btnY + 25.5);
    ctx.textAlign = 'left';
}

/* ------------------------------------------------------------- player lists */

const ROW = 36;
function listMetrics(s) {
    const players = (s.players ?? []).slice(0, 12);
    const hasStat = Boolean(s.stat);
    const nameW = Math.max(120, ...players.map((p) => measureRich(F(14.5, 500), 14.5, p.displayName) + (p.verified ? 18 : 0))) + 46;
    const statW = hasStat ? Math.max(64, ...players.map((p) => measure(F(14.5, 500), String(p.stat ?? '0'))), measure(F(14.5, 700), String(s.team?.total ?? ''))) + 22 : 0;
    const w = Math.min(330, Math.round(nameW + statW + 12));
    const h = (hasStat ? 24 : 0) + (s.team ? ROW : 0) + players.length * ROW;
    return { players, hasStat, w, h };
}

/** Draws the list with its top-left at (x, y). Returns each player's row y. */
function drawList(ctx, s, x, y, m, emoji) {
    const { players, hasStat, w, h } = m;
    const rowsY = [];
    ctx.save();
    roundRectPath(ctx, x, y, w, h, 6);
    ctx.clip();
    ctx.fillStyle = 'rgba(25,27,29,0.62)';
    ctx.fillRect(x, y, w, h);
    let cy = y;
    if (hasStat) {
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(x, cy, w, 24);
        drawRichText(ctx, 'People', x + 12, cy + 16, { font: F(11.5, 600), size: 11.5, colour: 'rgba(255,255,255,0.85)' });
        drawRichText(ctx, String(s.stat).slice(0, 14), x + w - 12, cy + 16, { font: F(11.5, 600), size: 11.5, colour: 'rgba(255,255,255,0.85)', align: 'right' });
        cy += 24;
    }
    if (s.team) {
        ctx.save();
        ctx.globalAlpha = 0.62;
        ctx.fillStyle = robloxTeamColour(s.team.colour);
        ctx.fillRect(x, cy, w, ROW);
        ctx.restore();
        shadowed(ctx, () => {
            drawRichText(ctx, ellipsizeRich(F(14.5, 700), 14.5, String(s.team.name || 'Team'), w - 100), x + 12, cy + 23.5, { font: F(14.5, 700), size: 14.5, colour: '#ffffff', emoji });
            if (hasStat && s.team.total)
                drawRichText(ctx, String(s.team.total), x + w - 12, cy + 23.5, { font: F(14.5, 700), size: 14.5, colour: '#ffffff', align: 'right' });
        });
        cy += ROW;
    }
    players.forEach((p, i) => {
        rowsY.push(cy);
        if (i === s.selected && s.view === 'card') {
            ctx.fillStyle = 'rgba(255,255,255,0.14)';
            ctx.fillRect(x, cy, w, ROW);
        }
        if (i > 0 || hasStat || s.team) {
            ctx.fillStyle = 'rgba(255,255,255,0.14)';
            ctx.fillRect(x, cy, w, 1);
        }
        if (p.friend)
            fillPath24(ctx, PEOPLE, x + 19, cy + ROW / 2, 16, '#ffffff');
        const max = w - 34 - (hasStat ? measure(F(14.5, 500), String(p.stat ?? '0')) + 26 : 12);
        const nw = drawRichText(ctx, ellipsizeRich(F(14.5, 500), 14.5, p.displayName, max - (p.verified ? 18 : 0)), x + 34, cy + 23.5, { font: F(14.5, 500), size: 14.5, colour: 'rgba(255,255,255,0.94)', emoji });
        if (p.verified)
            verifiedBadge(ctx, x + 34 + nw + 10, cy + ROW / 2, 13);
        if (hasStat)
            drawRichText(ctx, String(p.stat ?? '0'), x + w - 12, cy + 23.5, { font: F(14.5, 500), size: 14.5, colour: 'rgba(255,255,255,0.94)', align: 'right' });
        cy += ROW;
    });
    ctx.restore();
    return rowsY;
}

function drawCard(ctx, s, p, x, y, emoji) {
    const CW = 292;
    const HEAD = 66;
    const RH = 46;
    const relation = s.relation ?? 'request';
    const rows = [
        relation === 'friend' ? [USER_MINUS, 'Unfriend'] : relation === 'pending' ? [USER_PLUS, 'Cancel Request'] : [USER_PLUS, 'Friend Request'],
        [EXAMINE, 'Examine Avatar'], [BLOCK, 'Block'], [REPORT, 'Report Abuse'],
    ];
    const h = HEAD + rows.length * RH;
    ctx.save();
    roundRectPath(ctx, x, y, CW, h, 6);
    ctx.clip();
    ctx.fillStyle = 'rgba(46,48,51,0.94)';
    ctx.fillRect(x, y, CW, h);
    ctx.fillStyle = 'rgba(25,27,29,0.5)';
    ctx.fillRect(x, y, CW, HEAD);
    ctx.restore();
    // The avatar pokes out over the top of the card.
    const size = 84;
    if (p.avatar)
        ctx.drawImage(p.avatar, x + 8, y + HEAD - size, size, size);
    else
        fillPath24(ctx, PERSON, x + 8 + size / 2, y + HEAD - size / 2 + 6, size * 0.8, 'rgba(255,255,255,0.5)');
    const cardNameW = drawRichText(ctx, ellipsizeRich(F(17, 700), 17, p.displayName, CW - 112 - (p.verified ? 22 : 0)), x + 102, y + 30, { font: F(17, 700), size: 17, colour: '#ffffff', emoji });
    if (p.verified)
        verifiedBadge(ctx, x + 102 + cardNameW + 12, y + 24, 15);
    drawRichText(ctx, ellipsizeRich(F(12.5), 12.5, `@${p.username}`, CW - 112), x + 102, y + 49, { font: F(12.5), size: 12.5, colour: 'rgba(255,255,255,0.72)' });
    rows.forEach(([icon, label], i) => {
        const ry = y + HEAD + i * RH;
        ctx.fillStyle = 'rgba(255,255,255,0.13)';
        ctx.fillRect(x, ry, CW, 1);
        fillPath24(ctx, icon, x + 27, ry + RH / 2, 23, '#ffffff');
        drawRichText(ctx, label, x + 56, ry + RH / 2 + 5.5, { font: F(15.5, 600), size: 15.5, colour: '#ffffff' });
    });
    return { w: CW, h };
}

/** The Esc menu's People tab: tabs, Invite Connections, "In this server" as a grid of avatars, Leave / Respawn / Resume. */
const MENU = { W: 820, PX: 40, PW: 740, PY: 36, CARD_W: 128, CARD_H: 177, GAP: 10.5, COLS: 5 };
const menuHeight = (count) => {
    const rows = Math.max(1, Math.ceil(count / MENU.COLS));
    return 180 + rows * MENU.CARD_H + (rows - 1) * MENU.GAP + 41 + 42 + 18;
};
function drawMenu(ctx, s, W, H, players, emoji) {
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.fillRect(0, 0, W, H);
    const { PX: px, PW, PY: py, CARD_W, CARD_H, GAP, COLS } = MENU;
    const PH = menuHeight(players.length);
    fillRound(ctx, px, py, PW, PH, 10, 'rgba(17,18,21,0.95)');

    // Tabs
    const tabs = [[PEOPLE_OUT, 'People'], [COG_O, 'Settings'], [CAMERA_O, 'Captures'], [FLAG_ALERT_O, 'Report'], [HELP_O, 'Help']];
    const tw = (PW - 40) / tabs.length;
    tabs.forEach(([icon, label], i) => {
        const on = i === 0;
        const colour = on ? '#ffffff' : 'rgba(255,255,255,0.6)';
        const textW = measure(F(13.5, 500), label);
        const start = px + 20 + tw * i + (tw - (textW + 32)) / 2;
        fillPath24(ctx, icon, start + 10, py + 26, 21, colour);
        drawRichText(ctx, label, start + 32, py + 31, { font: F(13.5, 500), size: 13.5, colour });
    });
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(px + 20, py + 52, PW - 38, 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(px + 20, py + 51, tw, 2);

    // Invite Connections
    fillRound(ctx, px + 28, py + 68, PW - 56, 42, 8, '#1f2229');
    fillPath24(ctx, INVITE_O, px + 28 + 25, py + 89, 21, '#ffffff');
    drawRichText(ctx, 'Invite Connections', px + 28 + 47, py + 94, { font: F(13, 500), size: 13, colour: '#ffffff' });

    // "In this server" and the grid / list switch
    drawRichText(ctx, 'In this server', px + 28, py + 151, { font: F(17, 700), size: 17, colour: '#ffffff' });
    const tx = px + PW - 28 - 79;
    fillRound(ctx, tx, py + 124, 79, 42, 8, '#1a1c21');
    fillRound(ctx, tx + 4, py + 128, 37, 34, 6, '#2c2f36');
    fillPath24(ctx, GRID, tx + 22.5, py + 145, 17, '#ffffff');
    fillPath24(ctx, LIST, tx + 59, py + 145, 17, '#ffffff');

    // The cards
    const gx = px + (PW - (COLS * CARD_W + (COLS - 1) * GAP)) / 2;
    players.forEach((p, i) => {
        const x = gx + (i % COLS) * (CARD_W + GAP);
        const y = py + 180 + Math.floor(i / COLS) * (CARD_H + GAP);
        fillRound(ctx, x, y, CARD_W, CARD_H, 8, '#1d1f24');
        const pic = p.body ?? p.avatar;
        if (pic) {
            const size = 118;
            ctx.drawImage(pic, x + (CARD_W - size) / 2, y + 8, size, size);
        }
        else {
            fillPath24(ctx, PERSON, x + CARD_W / 2, y + 70, 76, 'rgba(255,255,255,0.35)');
        }
        const me = i === (s.me ?? 0);
        const maxW = CARD_W - 14 - (me ? 0 : 40);
        const badge = p.verified ? 15 : 0;
        const nw = drawRichText(ctx, ellipsizeRich(F(12.5, 700), 12.5, p.displayName, maxW - badge), x + 7, y + 148, { font: F(12.5, 700), size: 12.5, colour: '#ffffff', emoji });
        if (p.verified)
            verifiedBadge(ctx, x + 7 + nw + 9, y + 143.5, 12);
        drawRichText(ctx, ellipsizeRich(F(11.5), 11.5, `@${p.username}`, maxW), x + 7, y + 164, { font: F(11.5), size: 11.5, colour: '#c9cacd' });
        if (!me) {
            fillRound(ctx, x + CARD_W - 42, y + CARD_H - 42, 35, 35, 6, '#2b2e36');
            fillPath24(ctx, p.friend ? USER_CHECK_O : USER_PLUS_O, x + CARD_W - 24.5, y + CARD_H - 24.5, 20, '#ffffff');
        }
    });

    // Leave / Respawn / Resume
    const keys = [['L', 'Leave', '#24262c'], ['R', 'Respawn', '#24262c'], ['ESC', 'Resume', '#22307c']];
    const bw = (PW - 34 - 14) / 3;
    const by = py + PH - 18 - 42;
    keys.forEach(([key, label, bg], i) => {
        const x = px + 17 + i * (bw + 7);
        fillRound(ctx, x, by, bw, 42, 8, bg);
        const kw = Math.max(34, measure(F(11, 700), key) + 16);
        const lw = measure(F(13.5, 700), label);
        const start = x + (bw - (kw + 8 + lw)) / 2;
        fillRound(ctx, start, by + 8, kw, 26, 5, 'rgba(255,255,255,0.11)');
        drawRichText(ctx, key, start + kw / 2, by + 25, { font: F(11, 700), size: 11, colour: '#ffffff', align: 'center' });
        drawRichText(ctx, label, start + kw + 8, by + 26, { font: F(13.5, 700), size: 13.5, colour: '#ffffff' });
    });
}

export async function renderFakeRobloxPlayers(s) {
    await canvasLib();
    const view = ['card', 'menu'].includes(s.view) ? s.view : 'list';
    const m = listMetrics(s);
    const emoji = await preloadEmojiFor(m.players.map((p) => p.displayName), s.team?.name ?? '');
    if (view === 'menu') {
        const W = MENU.W;
        const H = menuHeight(m.players.length) + MENU.PY * 2;
        const { canvas, ctx } = await newCanvas(W, H, SCALE);
        drawScene(ctx, W, H, s.backdrop === 'transparent' ? 'baseplate' : s.backdrop, s.image);
        drawMenu(ctx, s, W, H, m.players, emoji);
        return toPng(canvas);
    }
    if (view === 'list' && s.backdrop === 'transparent' && !s.image) {
        const { canvas, ctx } = await newCanvas(m.w, m.h, SCALE);
        drawList(ctx, { ...s, view }, 0, 0, m, emoji);
        return toPng(canvas);
    }
    const W = 760;
    const selected = Math.min(Math.max(Number(s.selected) || 0, 0), Math.max(m.players.length - 1, 0));
    const cardH = 66 + 4 * 46;
    const H = Math.max(428, 52 + m.h + 24, view === 'card' ? 52 + cardH + 40 : 0, topBarBottom(s.topbar));
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    drawScene(ctx, W, H, s.backdrop === 'transparent' ? 'baseplate' : s.backdrop, s.image);
    topBar(ctx, W, s.topbar);
    const lx = W - 10 - m.w;
    const rowsY = drawList(ctx, { ...s, view, selected }, lx, 52, m, emoji);
    if (view === 'card' && m.players[selected]) {
        const cy = Math.min(Math.max(rowsY[selected] - 8, 52 + 22), H - cardH - 12);
        drawCard(ctx, s, m.players[selected], lx - 292 - 6, cy, emoji);
    }
    topBarOverlay(ctx, W, s.topbar);
    return toPng(canvas);
}

/* --------------------------------------------------------------------- chat */

export async function renderFakeRobloxChat(s) {
    await canvasLib();
    const lines = (s.lines ?? []).slice(0, 12).map((l) => ({ name: String(l.name ?? '').slice(0, 24), text: String(l.text ?? '').slice(0, 200), system: Boolean(l.system) || !l.name }));
    const emoji = await preloadEmojiFor(lines.map((l) => `${l.name} ${l.text}`));
    const CW = 400;
    const size = 15.5;
    const lh = 21;
    const laid = lines.map((l) => {
        const full = l.system ? l.text : `${l.name}: ${l.text}`;
        return { ...l, rows: wrapRich(F(size, 500), size, full, CW - 24).slice(0, 4) };
    });
    const bodyH = Math.max(laid.reduce((n, l) => n + l.rows.length * lh + 3, 0) + 14, 60);
    const names = [...new Set(lines.filter((l) => !l.system).map((l) => l.name))].slice(0, 8);
    const listOn = s.list !== false && names.length > 0;
    const m = listOn ? listMetrics({ players: names.map((n) => ({ displayName: n })) }) : null;
    const W = 760;
    const TOP = BAR.Y + BAR.H + 8;
    const H = Math.max(428, TOP + bodyH + 44 + 30, listOn ? 52 + m.h + 24 : 0, topBarBottom(s.topbar));
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    drawScene(ctx, W, H, s.backdrop === 'transparent' ? 'baseplate' : s.backdrop, s.image);
    topBar(ctx, W, s.topbar);
    if (listOn)
        drawList(ctx, { view: 'list' }, W - 10 - m.w, 52, m, emoji);

    // The chat window
    const x = 10;
    let y = TOP;
    ctx.save();
    roundRectPath(ctx, x, y, CW, bodyH + 44, 8);
    ctx.clip();
    ctx.fillStyle = 'rgba(25,27,29,0.42)';
    ctx.fillRect(x, y, CW, bodyH + 44);
    ctx.restore();
    y += 8;
    for (const l of laid) {
        l.rows.forEach((row, i) => {
            const base = y + i * lh + 15.5;
            shadowed(ctx, () => {
                if (l.system) {
                    drawRichText(ctx, row, x + 12, base, { font: F(size, 500), size, colour: '#d6d7d9', emoji });
                    return;
                }
                const prefix = `${l.name}:`;
                if (i === 0 && row.startsWith(prefix)) {
                    const pw = drawRichText(ctx, prefix, x + 12, base, { font: F(size, 500), size, colour: robloxNameColour(l.name), emoji });
                    drawRichText(ctx, row.slice(prefix.length), x + 12 + pw, base, { font: F(size, 500), size, colour: '#ffffff', emoji });
                }
                else {
                    drawRichText(ctx, row, x + 12, base, { font: F(size, 500), size, colour: '#ffffff', emoji });
                }
            });
        });
        y += l.rows.length * lh + 3;
    }
    // The chat bar
    const by = TOP + bodyH + 4;
    fillRound(ctx, x + 8, by, CW - 16, 32, 6, 'rgba(25,27,29,0.72)');
    const typing = String(s.typing ?? '').slice(0, 60);
    drawRichText(ctx, typing || 'To chat click here or press / key', x + 20, by + 21, { font: F(14, 500), size: 14, colour: typing ? '#ffffff' : 'rgba(255,255,255,0.55)', emoji });
    fillPath24(ctx, SEND, x + CW - 28, by + 16, 18, typing ? '#ffffff' : 'rgba(255,255,255,0.45)');
    topBarOverlay(ctx, W, s.topbar);
    return toPng(canvas);
}
