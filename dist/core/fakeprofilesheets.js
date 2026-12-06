/**
 * What the mobile profile's buttons open (hesis, 2026-11-23), measured from iOS screenshots at 390 pt wide:
 *
 *   menu    the "..." menu over the dimmed profile
 *   remove  the Remove Friend dialog over the blurred profile (what the friend tick opens)
 *   ignore  the "Ignore <name>?" sheet
 *   report  the first page of Report User Profile
 *   apps    the Apps sheet (the apps that can be used on this person)
 *   invite  the Invite to Servers sheet
 *
 * `p` is the same profile the mobile layout draws, plus `screen`, `apps` ([{ name, icon }]), `inviteServers`
 * ({ owned, list: [{ name, icon, members }] }) and `menuMain` (the menu's "View Main Profile" row).
 * Text sizes are the ones that give bounty's font (Inter) the widths Discord's own font has in the screenshots.
 */
import {
    DISPLAY_FONTS, canvasLib, drawCircleImage, drawCoverImage, ellipsize, fillRound, fontString, loadImage, measure,
    newCanvas, roundRectPath, toPng,
} from './canvaskit.js';
import { drawArrow } from './fakeconnections.js';

const W = 390;
/** The sheet as the phone shows it under a dialog: from its top edge to the bottom of the screen. */
export const SCREEN_SHEET_HEIGHT = 741;
export const PROFILE_SCREENS = ['menu', 'remove', 'ignore', 'report', 'apps', 'invite'];

const DARK = {
    dark: true, surface: '#25242a', row: '#2e2d33', line: '#3b3a40', field: '#201f25', fieldLine: '#38373d', page: '#1a1a1e',
    pageCard: '#242429', pageLine: '#2c2c2f', text: '#ffffff', body: '#f0eff4', muted: '#b5b4ba', placeholder: '#99989e',
    icon: '#abacb1', handle: '#3c3b41', menu: '#2c2d32', menuLine: '#38393e', button: '#333238', invite: '#3b3a40',
    brand: '#5b65e9', next: '#5865f2', danger: '#c23d40', red: '#ef8079', redSoft: '#e38373', link: '#5e94ec',
    rim: 'rgba(255,255,255,0.06)',
};
const LIGHT = {
    dark: false, surface: '#ffffff', row: '#f2f3f5', line: '#e1e2e6', field: '#ebedef', fieldLine: '#dcdee2', page: '#ffffff',
    pageCard: '#f2f3f5', pageLine: '#dcdee2', text: '#060607', body: '#2e3035', muted: '#5c5e66', placeholder: '#6d6f78',
    icon: '#6d6f78', handle: '#c9cbd1', menu: '#ffffff', menuLine: '#e6e7ea', button: '#e3e5e8', invite: '#e3e5e8',
    brand: '#5865f2', next: '#5865f2', danger: '#d83a42', red: '#d83a42', redSoft: '#c9414a', link: '#006ce7',
    rim: 'rgba(0,0,0,0.07)',
};

/** Text measured from its top edge in the screenshots sits this much lower than the middle of its capitals. */
const LOWER = 1.1;
const family = () => DISPLAY_FONTS.default.family;
const F = (size, weight = 400) => fontString(family(), size, { weight });

/** Text placed by the middle of its capital letters, which is how the screenshots were measured. */
function label(ctx, text, x, capMiddle, size, weight, colour, align = 'left') {
    ctx.font = F(size, weight);
    ctx.fillStyle = colour;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, x, capMiddle + size * 0.36 + LOWER);
    ctx.textAlign = 'left';
}
/** The same, for text that sits in the middle of a button, a row or a field. */
const centred = (ctx, text, x, middle, size, weight, colour, align) => label(ctx, text, x, middle - LOWER, size, weight, colour, align);

/** Splits text into lines no wider than `width`. */
function wrap(text, font, width) {
    const lines = [];
    let line = '';
    for (const word of String(text).split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (line && measure(font, next) > width) {
            lines.push(line);
            line = word;
        }
        else {
            line = next;
        }
    }
    if (line)
        lines.push(line);
    return lines;
}

function stroke(ctx, colour, width, draw) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    draw();
    ctx.stroke();
    ctx.restore();
}
function disc(ctx, cx, cy, r, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
}
const iconClose = (ctx, cx, cy, colour, arm = 6.5, width = 2.3) => stroke(ctx, colour, width, () => {
    ctx.moveTo(cx - arm, cy - arm);
    ctx.lineTo(cx + arm, cy + arm);
    ctx.moveTo(cx + arm, cy - arm);
    ctx.lineTo(cx - arm, cy + arm);
});
const iconSearch = (ctx, cx, cy, colour) => stroke(ctx, colour, 1.6, () => {
    ctx.arc(cx - 1.5, cy - 1.5, 5.3, 0, Math.PI * 2);
    ctx.moveTo(cx + 2.6, cy + 2.6);
    ctx.lineTo(cx + 6.6, cy + 6.6);
});
const iconChevron = (ctx, cx, cy, colour) => stroke(ctx, colour, 2, () => {
    ctx.moveTo(cx - 3, cy - 6);
    ctx.lineTo(cx + 3, cy);
    ctx.lineTo(cx - 3, cy + 6);
});
function iconCheck(ctx, cx, cy, fill, ink) {
    disc(ctx, cx, cy, 11, fill);
    stroke(ctx, ink, 2.2, () => {
        ctx.moveTo(cx - 5, cy + 0.4);
        ctx.lineTo(cx - 1.6, cy + 3.8);
        ctx.lineTo(cx + 5, cy - 3.4);
    });
}
function iconInfo(ctx, cx, cy, fill, ink) {
    disc(ctx, cx, cy, 11, fill);
    disc(ctx, cx + 0.6, cy - 5, 1.5, ink);
    stroke(ctx, ink, 2.3, () => {
        ctx.moveTo(cx + 0.4, cy - 1.2);
        ctx.lineTo(cx - 0.6, cy + 5.4);
    });
}
const iconBlock = (ctx, cx, cy, colour) => stroke(ctx, colour, 2.2, () => {
    ctx.arc(cx, cy, 9.8, 0, Math.PI * 2);
    ctx.moveTo(cx - 6.9, cy + 6.9);
    ctx.lineTo(cx + 6.9, cy - 6.9);
});
/** The crossed-out eye on the avatar of the Ignore sheet. */
function iconEyeOff(ctx, cx, cy, colour, behind) {
    stroke(ctx, colour, 1.7, () => {
        ctx.moveTo(cx - 8, cy);
        ctx.quadraticCurveTo(cx, cy - 8.4, cx + 8, cy);
        ctx.quadraticCurveTo(cx, cy + 8.4, cx - 8, cy);
        ctx.closePath();
    });
    disc(ctx, cx, cy, 2.5, colour);
    stroke(ctx, behind, 4.4, () => {
        ctx.moveTo(cx - 6.6, cy + 7);
        ctx.lineTo(cx + 6.6, cy - 7);
    });
    stroke(ctx, colour, 1.7, () => {
        ctx.moveTo(cx - 6.6, cy + 7);
        ctx.lineTo(cx + 6.6, cy - 7);
    });
}

/** A button with its label in the middle. */
function button(ctx, pal, x, y, w, h, radius, fill, text, size, ink = '#ffffff', weight = 500, rim = true) {
    fillRound(ctx, x, y, w, h, radius, fill);
    if (rim) {
        roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius - 0.5);
        ctx.strokeStyle = pal.rim;
        ctx.lineWidth = 1;
        ctx.stroke();
    }
    centred(ctx, text, x + w / 2, y + h / 2, size, weight, ink, 'center');
}

/** The grab handle at the top of a sheet. */
const handle = (ctx, pal, y) => fillRound(ctx, W / 2 - 18, y, 36, 4, 2, pal.handle);

/** A search field with its magnifier and placeholder. */
function searchField(ctx, pal, y, h, radius, iconX, textX, text, size) {
    fillRound(ctx, 16, y, W - 32, h, radius, pal.field);
    roundRectPath(ctx, 16.5, y + 0.5, W - 33, h - 1, radius - 0.5);
    ctx.strokeStyle = pal.fieldLine;
    ctx.lineWidth = 1;
    ctx.stroke();
    iconSearch(ctx, iconX, y + h / 2, pal.placeholder);
    centred(ctx, text, textX, y + h / 2, size, 400, pal.placeholder);
}

/** A server's icon: its picture, or its initials on blurple, as Discord shows a server with no icon. */
function serverIcon(ctx, server, x, y, size) {
    if (server.icon) {
        drawCoverImage(ctx, server.icon, x, y, size, size, size * 0.3);
        return;
    }
    fillRound(ctx, x, y, size, size, size * 0.3, '#5865f2');
    const initials = String(server.name).split(/\s+/).filter(Boolean).map((word) => [...word][0]).join('').slice(0, 3) || '?';
    centred(ctx, initials, x + size / 2, y + size / 2, initials.length > 2 ? 12.5 : initials.length > 1 ? 15 : 16.5, 500, '#ffffff', 'center');
}

/** A new sheet: a rounded card in the sheet colour, `h` tall. */
async function sheet(pal, h, fill = pal.surface, radius = 16) {
    const { canvas, ctx } = await newCanvas(W, h, 2);
    roundRectPath(ctx, 0, 0, W, h, radius);
    ctx.clip();
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, W, h);
    return { canvas, ctx };
}

/** The profile sheet itself, as a canvas to draw over. `blur` softens it first, `dim` darkens it. */
async function backdrop(p, renderMobile, { blur = 0, dim = 0.8 } = {}) {
    const png = await renderMobile({ ...p, screen: null, minHeight: SCREEN_SHEET_HEIGHT });
    const picture = await loadImage(png, { cache: false });
    const h = picture.height / 2;
    const { canvas, ctx } = await newCanvas(W, h, 2);
    ctx.save();
    roundRectPath(ctx, 0, 0, W, h, 16);
    ctx.clip();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, h);
    if (blur) {
        // A little larger than the sheet, so the blur has picture to draw from at the edges.
        ctx.filter = `blur(${blur * 2}px)`;
        ctx.drawImage(picture, -6, -6, W + 12, h + 12);
        ctx.filter = 'none';
    }
    else {
        ctx.drawImage(picture, 0, 0, W, h);
    }
    ctx.fillStyle = `rgba(0,0,0,${dim})`;
    ctx.fillRect(0, 0, W, h);
    ctx.restore();
    return { canvas, ctx, h };
}

/* -------------------------------------------------------------------- menu */

async function renderMenu(p, pal, renderMobile) {
    const { canvas, ctx } = await backdrop(p, renderMobile, { dim: 0.8 });
    const items = [
        ...(p.menuMain ? [['View Main Profile']] : []),
        ['Invite to Server'], ['Copy Username'], ['Copy User ID'], ['Apps'],
        ['Ignore', false, true], ['Block', true], ['Report User Profile', true],
    ];
    const ROW = 46.67;
    const x = W - 16 - 218;
    const y = 59;
    const height = items.reduce((sum, [, , gap], i) => sum + ROW + (i ? (gap ? 4 : 1) : 0), 0);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    fillRound(ctx, x, y, 218, height, 16, pal.menu);
    ctx.restore();
    ctx.save();
    roundRectPath(ctx, x, y, 218, height, 16);
    ctx.clip();
    let top = y;
    items.forEach(([text, red, gap], i) => {
        if (i) {
            const line = gap ? 4 : 1;
            ctx.fillStyle = pal.menuLine;
            ctx.fillRect(x, top, 218, line);
            top += line;
        }
        centred(ctx, text, x + 20.3, top + ROW / 2, 16.3, 400, red ? (pal.dark ? '#e68678' : pal.red) : pal.text);
        top += ROW;
    });
    ctx.restore();
    roundRectPath(ctx, x + 0.5, y + 0.5, 217, height - 1, 15.5);
    ctx.strokeStyle = pal.rim;
    ctx.lineWidth = 1;
    ctx.stroke();
    return toPng(canvas);
}

/* ------------------------------------------------------------------ remove */

async function renderRemove(p, pal, renderMobile) {
    const { canvas, ctx } = await backdrop(p, renderMobile, { blur: 7, dim: 0.82 });
    const bodyFont = F(16, 400);
    const lines = wrap(`Are you sure you want to remove ${p.name} from your friends?`, bodyFont, 300).slice(0, 4);
    // The measured dialog has two lines of text; each further line makes it that much taller.
    const extra = (lines.length - 2) * 21.3;
    const x = 16;
    const y = 196;
    const h = 245.7 + extra;
    fillRound(ctx, x, y, W - 32, h, 28, pal.surface);
    roundRectPath(ctx, x + 0.5, y + 0.5, W - 33, h - 1, 27.5);
    ctx.strokeStyle = pal.rim;
    ctx.lineWidth = 1;
    ctx.stroke();
    label(ctx, ellipsize(F(18.7, 600), `Remove '${p.name}'`, 300), W / 2, y + 36.8, 18.7, 600, pal.text, 'center');
    lines.forEach((line, i) => label(ctx, line, W / 2, y + 70 + i * 21.3, 16, 400, pal.body, 'center'));
    button(ctx, pal, 41, y + 129 + extra, 308, 40, 9, pal.danger, 'Remove Friend', 13.9);
    button(ctx, pal, 41, y + 181 + extra, 308, 40, 9, pal.button, 'Nevermind', 13.8, pal.text);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ ignore */

async function renderIgnore(p, pal) {
    const { canvas, ctx } = await sheet(pal, 684);
    handle(ctx, pal, 9.7);
    drawCircleImage(ctx, p.avatar ?? null, 163, 45.7, 64, '#5865f2', p.name);
    disc(ctx, 218.5, 101, 16.6, pal.surface);
    disc(ctx, 218.5, 101, 14, pal.row);
    ctx.save();
    ctx.translate(218.5, 101);
    ctx.scale(1.28, 1.28);
    iconEyeOff(ctx, 0, 0, pal.icon, pal.row);
    ctx.restore();
    label(ctx, ellipsize(F(22.8, 600), `Ignore ${p.name}?`, 340), W / 2, 142.7, 22.8, 600, pal.text, 'center');
    label(ctx, 'Get space without letting them know', W / 2, 175.3, 16.4, 400, pal.body, 'center');

    const X = 15.7;
    const CW = 357.7;
    fillRound(ctx, X, 204.3, CW, 216, 14, pal.row);
    const rows = [
        { top: 204.3, icon: 'check', title: ['Hide their profile and messages'], sub: 'You can unhide them at any time' },
        { top: 268.7, icon: 'check', title: ['Mute their notifications and activity'], sub: 'You\'ll see less of them on Discord' },
        { top: 333, icon: 'info', title: ['They can still message you and see', 'your activity'], sub: 'They won\'t know you ignored them', h: 87 },
    ];
    for (const row of rows) {
        const middle = row.top + (row.h ?? 64.3) / 2 + (row.h ? 0.5 : 0);
        (row.icon === 'check' ? iconCheck : iconInfo)(ctx, 43.7, middle, pal.icon, pal.row);
        row.title.forEach((line, i) => label(ctx, line, 72, row.top + 21.9 + i * 22.3, 15.9, 400, pal.text));
        label(ctx, row.sub, 72, row.top + 42.2 + (row.title.length - 1) * 22.3 + (row.title.length > 1 ? 1.4 : 0), 12.2, 400, pal.muted);
        if (row !== rows[0]) {
            ctx.fillStyle = pal.line;
            ctx.fillRect(71.7, row.top - 0.5, X + CW - 71.7, 1);
        }
    }

    label(ctx, 'Not enough?', 16, 446.3, 15.4, 500, pal.muted);
    fillRound(ctx, X, 467.3, CW, 64.3, 14, pal.row);
    iconBlock(ctx, 43.7, 499.4, pal.red);
    label(ctx, 'Block instead', 72, 489, 15.9, 400, pal.red);
    label(ctx, 'Stop direct contact and limit what they view', 72, 508.2, 12.3, 400, pal.redSoft);
    iconChevron(ctx, 348.7, 499.4, pal.icon);

    button(ctx, pal, X, 556, CW, 48, 12, pal.brand, 'Ignore', 15.2, '#ffffff', 600);
    const need = 'Need more info? ';
    const link = 'Explore feature guide';
    const left = (W - measure(F(13.9, 400), need + link)) / 2;
    label(ctx, need, left, 625.3, 13.9, 400, pal.body);
    label(ctx, link, left + measure(F(13.9, 400), need), 625.3, 13.9, 400, pal.link);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ report */

async function renderReport(p, pal) {
    // The page under the phone's status bar: the screenshot's own heights, less the bar.
    const UP = 47;
    const { canvas, ctx } = await sheet(pal, 844 - UP, pal.page, 0);
    iconClose(ctx, 362.3, 69 - UP, pal.dark ? '#abacb2' : pal.icon, 6.5, 2);
    label(ctx, 'Report User Profile', W / 2, 117.3 - UP, 24.4, 600, pal.text, 'center');
    const lines = wrap('Reports help us keep Discord safe - this user will not be notified that you reported them.', F(16, 400), 344);
    lines.forEach((line, i) => label(ctx, line, W / 2, 154.5 - UP + i * 22.3, 16, 400, pal.body, 'center'));

    label(ctx, 'Selected User', 16.3, 229.2 - UP, 14, 500, pal.body);
    const cardTop = 248.3 - UP;
    roundRectPath(ctx, 16.5, cardTop + 0.5, W - 33, 72, 8);
    ctx.strokeStyle = pal.pageLine;
    ctx.lineWidth = 1;
    ctx.stroke();
    drawCircleImage(ctx, p.avatar ?? null, 29, cardTop + 12.5, 48, '#5865f2', p.name);
    label(ctx, ellipsize(F(14.7, 600), p.name, 270), 85.7, cardTop + 27.2, 14.7, 600, pal.text);
    label(ctx, ellipsize(F(14, 400), p.username, 270), 86, cardTop + 48.4, 14, 400, pal.body);

    label(ctx, 'Learn More', 16.3, 347.8 - UP, 14, 500, pal.body);
    const learnTop = 366.3 - UP;
    fillRound(ctx, 16, learnTop, W - 32, 76.7, 4, pal.pageCard);
    label(ctx, 'Learn more about content that breaks', 33.3, learnTop + 25.7, 16.1, 600, pal.text);
    label(ctx, 'Discord\'s rules', 33.3, learnTop + 48, 16.1, 600, pal.text);
    drawArrow(ctx, 349, learnTop + 33.5, 10, pal.dark ? '#abacb2' : pal.icon);

    ctx.fillStyle = pal.dark ? '#29292d' : pal.line;
    ctx.fillRect(0, 740.7 - UP, W, 1);
    button(ctx, pal, 16.3, 758 - UP, 357.3, 39.6, 9, pal.next, 'Next', 13.8, '#ffffff', 600);
    return toPng(canvas);
}

/* -------------------------------------------------------------------- apps */

async function renderApps(p, pal) {
    const apps = (p.apps ?? []).slice(0, 10);
    const { canvas, ctx } = await sheet(pal, 787);
    iconClose(ctx, 28, 28, pal.text, 6.8, 2.5);
    label(ctx, 'Apps', W / 2, 27, 17.5, 600, pal.text, 'center');
    searchField(ctx, pal, 56, 41, 12, 36.7, 53.3, 'Search commands', 15.7);
    label(ctx, 'Apps', 16, 123.8, 13.6, 600, pal.text);
    const ROW = 55.7;
    const top = 142;
    if (apps.length)
        fillRound(ctx, 16, top, W - 32, ROW * apps.length, 16, pal.row);
    apps.forEach((app, i) => {
        const y = top + i * ROW;
        if (i) {
            ctx.fillStyle = pal.line;
            ctx.fillRect(72, y - 0.5, W - 16 - 72, 1);
        }
        drawCircleImage(ctx, app.icon ?? null, 28, y + ROW / 2 - 16, 32, '#5865f2', app.name);
        centred(ctx, ellipsize(F(15.7, 400), app.name, 250), 73.3, y + ROW / 2, 15.7, 400, pal.text);
        iconChevron(ctx, 349, y + ROW / 2, pal.icon);
    });
    return toPng(canvas);
}

/* ------------------------------------------------------------------ invite */

async function renderInvite(p, pal) {
    const servers = (p.inviteServers?.list ?? []).slice(0, 12);
    const H = SCREEN_SHEET_HEIGHT;
    const { canvas, ctx } = await sheet(pal, H);
    handle(ctx, pal, 8);
    label(ctx, 'Invite to Servers', W / 2, 39.2, 18, 600, pal.text, 'center');
    searchField(ctx, pal, 69, 53, 16, 40, 57, 'Search your servers', 15.6);
    label(ctx, 'Invites expire in 7 days.', 16.7, 139.2, 11.8, 400, pal.muted);
    label(ctx, p.inviteServers?.owned === false ? 'Your servers' : 'Owned by you', 16.3, 181.8, 13.5, 600, pal.text);
    const ROW = 64.67;
    const top = 199;
    const X = 15.7;
    const CW = 357.7;
    if (servers.length) {
        // A list longer than the screen runs off the bottom of the sheet, as it does on the phone.
        const full = ROW * servers.length;
        fillRound(ctx, X, top, CW, full, 16, pal.row);
    }
    servers.forEach((server, i) => {
        const y = top + i * ROW;
        if (y > H)
            return;
        if (i) {
            ctx.fillStyle = pal.line;
            ctx.fillRect(71.7, y - 0.5, X + CW - 71.7, 1);
        }
        serverIcon(ctx, server, 28.7, y + 17.5, 30);
        label(ctx, ellipsize(F(15.3, 400), server.name, 212), 72, y + 22.7, 15.3, 400, pal.text);
        const count = Number(server.members) || 0;
        label(ctx, `${count.toLocaleString('en-US')} ${count === 1 ? 'Member' : 'Members'}`, 72, y + 42.5, 11.9, 400, pal.dark ? '#d3d3d9' : pal.muted);
        button(ctx, pal, 296, y + 16, 65.3, 33.3, 8, pal.invite, 'Invite', 13.9, pal.text, 500, false);
    });
    return toPng(canvas);
}

/** Draws one of the screens for a profile. `renderMobile` is the mobile layout's own renderer (for what sits behind). */
export async function renderProfileScreen(p, renderMobile) {
    await canvasLib();
    const pal = p.theme === 'light' ? LIGHT : DARK;
    switch (p.screen) {
        case 'menu': return renderMenu(p, pal, renderMobile);
        case 'remove': return renderRemove(p, pal, renderMobile);
        case 'ignore': return renderIgnore(p, pal);
        case 'report': return renderReport(p, pal);
        case 'apps': return renderApps(p, pal);
        case 'invite': return renderInvite(p, pal);
        default: return renderMobile(p);
    }
}
