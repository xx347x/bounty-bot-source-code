/**
 * Image welcome, goodbye and boost cards (`,welcome card on`).
 *
 * A wide dark card: the server's banner (or its icon, blown up and blurred) behind a tinted fade, the
 * member's avatar in a ring, "WELCOME TO" over the server name, their name and @username, a member-number
 * pill, the server icon in a tile at the top right and a small bounty mark.
 *
 *   renderGreetCard({ kind, avatar, guildIcon, banner, guildName, displayName, username, count, accent, style }) → PNG
 *
 * `style` is the server's own design from the dashboard's card designer (all optional; nothing set draws the
 * card exactly as before): `overlay` 0 to 100 (how dark the fade over the background is, 80 by default),
 * `font` (a key of CARD_FONTS), `textColor` (#rrggbb for the name and the server's name), `title` (the small
 * words above the server's name, {server} allowed), `showCount` and `showIcon` (the member pill and the
 * server icon tile, both on by default).
 */
import { canvasLib, drawCoverImage, ellipsize, fillRound, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LOGO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'logo.png');
const SANS = 'BountySans, "gg sans", Inter, Arial, sans-serif';
/** The typefaces the designer offers: key → [label, family]. All are bundled (assets/fonts) and registered by canvaskit. */
export const CARD_FONTS = {
    sans: ['Clean', SANS],
    rounded: ['Rounded', `QMPlusRounded, ${SANS}`],
    serif: ['Serif', `BountySerif, "Liberation Serif", serif`],
    mono: ['Mono', `BountyMono, "Liberation Mono", monospace`],
    display: ['Display', `BountyImpact, Anton, ${SANS}`],
    gothic: ['Bold gothic', `QDelaGothic, ${SANS}`],
    comic: ['Comic', `BountyComic, ${SANS}`],
    pixel: ['Pixel', `BountyPixel, ${SANS}`],
    fancy: ['Fancy', `BountyPapyrus, serif`],
};

const TITLES = { welcome: 'Welcome to', goodbye: 'Goodbye from', boost: 'Thanks for boosting' };

let logoPromise = null;
const logo = () => (logoPromise ??= Promise.all([canvasLib(), readFile(LOGO)]).then(([lib, buf]) => lib.loadImage(buf)).catch(() => null));

const hexToRgb = (hex) => {
    const n = Number.parseInt(String(hex ?? '').replace('#', ''), 16);
    return Number.isNaN(n) ? [35, 165, 90] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Image | null for each picture; `accent` is a hex string (the tint and the icon tile). */
export async function renderGreetCard({ kind = 'welcome', avatar = null, guildIcon = null, banner = null, guildName, displayName, username, count, accent = '#9da0a7', style = {} }) {
    const W = 1000, H = 330;
    const { canvas, ctx } = await newCanvas(W, H, 2);
    const [r, g, b] = hexToRgb(accent);
    const family = CARD_FONTS[style.font]?.[1] ?? SANS;
    const font = (size, weight = 700) => `${weight} ${size}px ${family}`;
    // 80 is the card as it always was; 0 shows the background as it is, 100 nearly hides it.
    const shade = Math.max(0, Math.min(100, Number.isFinite(Number(style.overlay)) ? Number(style.overlay) : 80)) / 80;
    const ink = /^#[0-9a-f]{6}$/i.test(String(style.textColor ?? '')) ? style.textColor : '#ffffff';
    const [ir, ig, ib] = hexToRgb(ink);
    const showCount = style.showCount !== false, showIcon = style.showIcon !== false;

    fillRound(ctx, 0, 0, W, H, 26, '#0c0c0e');
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 26);
    ctx.clip();

    // Background: the banner, or the icon blown up and blurred.
    const bg = banner ?? guildIcon;
    if (bg) {
        ctx.save();
        ctx.globalAlpha = banner ? 0.55 : 0.32;
        try { ctx.filter = banner ? 'blur(2px)' : 'blur(26px)'; } catch { /* no filter support */ }
        if (banner) drawCoverImage(ctx, bg, 0, 0, W, H);
        else ctx.drawImage(bg, W * 0.3, -H * 0.6, W * 0.9, W * 0.9);
        ctx.restore();
    }
    // Accent fade from the right, darkness on the left for the text.
    const tint = ctx.createLinearGradient(0, 0, W, 0);
    const a = (v) => Math.min(1, v * shade).toFixed(3);
    tint.addColorStop(0, `rgba(10,10,12,${a(0.92)})`);
    tint.addColorStop(0.55, `rgba(${Math.round(r * 0.25)},${Math.round(g * 0.25)},${Math.round(b * 0.25)},${a(0.78)})`);
    tint.addColorStop(1, `rgba(${r},${g},${b},${a(0.42)})`);
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // Avatar with a white ring.
    const ax = 60, ay = (H - 220) / 2, as = 220;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 6;
    ctx.beginPath(); ctx.arc(ax + as / 2, ay + as / 2, as / 2 + 6, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath(); ctx.arc(ax + as / 2, ay + as / 2, as / 2, 0, Math.PI * 2); ctx.clip();
    if (avatar) ctx.drawImage(avatar, ax, ay, as, as);
    else { ctx.fillStyle = '#4e5058'; ctx.fillRect(ax, ay, as, as); }
    ctx.restore();

    // Text.
    const tx = ax + as + 46, maxW = W - tx - (showIcon ? 150 : 40);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = `rgba(${ir},${ig},${ib},0.7)`;
    ctx.font = font(17, 800);
    const title = String(style.title ?? '').trim() ? String(style.title).replace(/\{server\}/gi, guildName ?? '') : (TITLES[kind] ?? TITLES.welcome);
    ctx.fillText(ellipsize(font(17, 800), title.toUpperCase(), maxW), tx, 92);
    ctx.fillStyle = ink;
    ctx.font = font(44, 900);
    ctx.fillText(ellipsize(font(44, 900), String(guildName ?? '').toUpperCase(), maxW), tx, 140);
    ctx.font = font(32, 800);
    ctx.fillText(ellipsize(font(32, 800), displayName ?? username ?? '', maxW), tx, 196);
    ctx.fillStyle = `rgba(${ir},${ig},${ib},0.62)`;
    ctx.font = font(19, 600);
    ctx.fillText(ellipsize(font(19, 600), `@${username ?? ''}`, maxW), tx, 226);
    if (count && showCount) {
        const label = kind === 'boost' ? `BOOST #${count}` : `MEMBER #${Number(count).toLocaleString('en-GB')}`;
        ctx.font = font(15, 900);
        const pw = ctx.measureText(label).width + 28;
        fillRound(ctx, tx, 248, pw, 32, 16, '#ffffff');
        ctx.fillStyle = '#0c0c0e';
        ctx.fillText(label, tx + 14, 270);
    }

    // Server icon tile, top right.
    const ts = 96, tX = W - ts - 34, tY = 30;
    if (showIcon) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
    fillRound(ctx, tX, tY, ts, ts, 22, `rgb(${r},${g},${b})`, 'rgba(255,255,255,0.85)');
    ctx.restore();
    if (guildIcon) {
        ctx.save(); roundRectPath(ctx, tX + 4, tY + 4, ts - 8, ts - 8, 18); ctx.clip();
        ctx.drawImage(guildIcon, tX + 4, tY + 4, ts - 8, ts - 8); ctx.restore();
    } else {
        ctx.fillStyle = '#ffffff'; ctx.font = font(40, 900); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(guildName ?? '?').slice(0, 1).toUpperCase(), tX + ts / 2, tY + ts / 2 + 2);
    }
    }

    // bounty mark, bottom right.
    const mark = await logo();
    if (mark) {
        ctx.save(); ctx.globalAlpha = 0.7;
        ctx.beginPath(); ctx.arc(W - 48, H - 40, 13, 0, Math.PI * 2); ctx.clip();
        ctx.drawImage(mark, W - 61, H - 53, 26, 26); ctx.restore();
    }
    return toPng(canvas);
}
