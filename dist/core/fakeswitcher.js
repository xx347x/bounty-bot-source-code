/**
 * Fake Discord account-switcher renderer (canvas), used by `/generate user-switcher`.
 *
 * Draws the little menu Discord shows when you tap your name: one row per account
 * (avatar and name), a blue tick on the active one or a red warning on a disabled
 * one, then a divider and "Manage Accounts". The menu sits on a transparent
 * background with a soft shadow. When `framed` is on ("Menu + background") the whole
 * Discord scene is drawn instead (your profile menu, user bar, cursor and chat around the
 * account list); that lives in fakeswitcher-scene.js. No watermark; the disclosure sits in
 * the card under the image (see fakegen.js).
 *
 * renderFakeSwitcher(s) → PNG Buffer
 *
 * s: {
 *   theme?: 'dark' | 'light' | 'amoled',
 *   accounts: [{ name, avatar?: Image, active?: boolean, disabled?: boolean }],
 *   manage?: boolean   (the divider and "Manage Accounts" row; default true),
 *   framed?: boolean   (draw the full scene, see fakeswitcher-scene.js; default false),
 * }
 */
import {
    DISPLAY_FONTS, canvasLib, drawCircleImage, ellipsize, fillRound, fontString, newCanvas, roundRectPath, toPng,
} from './canvaskit.js';
import { renderFakeSwitcherScene } from './fakeswitcher-scene.js';

const MENU_W = 300;
const PAD_Y = 8;
const ROW_H = 62;
const MANAGE_H = 58;
const DIVIDER_GAP = 8;
const SIDE = 18;
const AVATAR = 36;
const MARGIN = 26;
const MAX_ACCOUNTS = 5;

const PALETTES = {
    dark: {
        menu: '#232428', border: 'rgba(255,255,255,0.07)', divider: '#3b3d43', text: '#f2f3f5', shadow: 'rgba(0,0,0,0.55)',
    },
    amoled: {
        menu: '#0c0c0e', border: 'rgba(255,255,255,0.08)', divider: '#2a2b30', text: '#f2f3f5', shadow: 'rgba(0,0,0,0.8)',
    },
    light: {
        menu: '#ffffff', border: 'rgba(0,0,0,0.08)', divider: '#e3e5e8', text: '#060607', shadow: 'rgba(0,0,0,0.25)',
    },
};

/** The blue round tick that marks the active account. */
function drawTick(ctx, cx, cy) {
    ctx.fillStyle = '#5865f2';
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 4.6, cy + 0.4);
    ctx.lineTo(cx - 1.4, cy + 3.6);
    ctx.lineTo(cx + 4.8, cy - 3.4);
    ctx.stroke();
    ctx.restore();
}

/** The red warning that marks a disabled account: a red disc with an exclamation mark. */
function drawWarning(ctx, cx, cy) {
    ctx.fillStyle = '#f23f43';
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    fillRound(ctx, cx - 1.5, cy - 6, 3, 8, 1.5, '#ffffff');
    ctx.beginPath();
    ctx.arc(cx, cy + 5, 1.9, 0, Math.PI * 2);
    ctx.fill();
}

export async function renderFakeSwitcher(s) {
    await canvasLib();
    if (s.framed)
        return renderFakeSwitcherScene(s);
    const palette = PALETTES[s.theme] ?? PALETTES.dark;
    const family = DISPLAY_FONTS.default.family;
    const accounts = (s.accounts ?? []).slice(0, MAX_ACCOUNTS);
    const manage = s.manage !== false;

    const menuH = PAD_Y * 2 + accounts.length * ROW_H + (manage ? DIVIDER_GAP + 1 + MANAGE_H : 0);
    const margin = MARGIN;
    const W = MENU_W + margin * 2;
    const H = menuH + margin * 2;
    const { canvas, ctx } = await newCanvas(W, H, 2);

    // The menu: shadow first, then the fill, then a hairline border.
    ctx.save();
    ctx.shadowColor = palette.shadow;
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 6;
    fillRound(ctx, margin, margin, MENU_W, menuH, 14, palette.menu);
    ctx.restore();
    roundRectPath(ctx, margin + 0.5, margin + 0.5, MENU_W - 1, menuH - 1, 14);
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    const nameFont = fontString(family, 17, { weight: 600 });
    const x0 = margin + SIDE;
    const nameX = x0 + AVATAR + 14;
    const iconX = margin + MENU_W - SIDE - 11;
    const nameMax = iconX - 11 - 12 - nameX;
    let y = margin + PAD_Y;

    for (const a of accounts) {
        const cy = y + ROW_H / 2;
        drawCircleImage(ctx, a.avatar ?? null, x0, cy - AVATAR / 2, AVATAR, '#5865f2', a.name);
        ctx.fillStyle = palette.text;
        ctx.font = nameFont;
        ctx.textBaseline = 'middle';
        ctx.fillText(ellipsize(nameFont, a.name, nameMax), nameX, cy + 1);
        ctx.textBaseline = 'alphabetic';
        if (a.disabled)
            drawWarning(ctx, iconX, cy);
        else if (a.active)
            drawTick(ctx, iconX, cy);
        y += ROW_H;
    }

    if (manage) {
        y += DIVIDER_GAP;
        ctx.fillStyle = palette.divider;
        ctx.fillRect(x0 - 2, Math.round(y), MENU_W - (SIDE - 2) * 2, 1);
        y += 1;
        ctx.fillStyle = palette.text;
        ctx.font = nameFont;
        ctx.textBaseline = 'middle';
        ctx.fillText('Manage Accounts', x0, y + MANAGE_H / 2 + 1);
        ctx.textBaseline = 'alphabetic';
    }

    return toPng(canvas);
}
