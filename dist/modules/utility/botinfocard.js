/**
 * The `/bot info` picture since 23:04 on 2026-11-25 (hesis: "looks ai, make the image simple as… the banner in the top,
 * no dropdown gradient, the bot logo top left, and then bounty's stats listed down, very simple and neat").
 *
 *   [ bounty's live banner, edge to edge, no fade ]
 *   (pfp)                       overlapping the banner's bottom edge, on the left
 *   bounty
 *   Statistics
 *   Servers ............................ 412
 *   Users ........................... 48,213
 *   … one stat a row, hairlines between, then the system numbers
 *
 * Warm near-black from bounty's new look (its cat), white numbers, grey labels. A missing banner is a plain mauve
 * block; a missing pfp a plain circle.
 */
import { premiumOff } from '../../core/premium.js';
import { fontString, loadImage, newCanvas, roundRectPath, toPng } from '../../core/canvaskit.js';

const SANS = 'BountySans, "Noto Sans", sans-serif';
const W = 800;
const BANNER_H = 260;
const PFP = 124;
const PAD = 44;
const ROW = 58;
const CARD = '#121012';
const LINE = '#262024';
const LABEL = '#9b9095';
const font = (size, weight = 400) => fontString(SANS, size, { weight });
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));

/**
 * @param {object} o
 * @param {Buffer|null} o.banner  bounty's live Discord banner
 * @param {Buffer|null} o.avatar  bounty's live Discord pfp
 * @param {object} o.stats        statistics() from botinfo.js
 * @param {number|null} o.premium premium users
 * @param {string} [o.name]
 */
export async function botInfoPng({ banner, avatar, stats, premium, name = 'rival' }) {
    const rows = [
        ['Servers', num(stats.guilds)],
        ['Users', num(stats.users)],
        stats.installs != null ? ['Installs', num(stats.installs)] : 'skip',
        ...(premiumOff() ? [] : [['Premium users', num(premium)]]),
        ['Commands', num(stats.commands)],
        ['Slash commands', num(stats.slash)],
        ['Lines of code', num(stats.lines)],
        ['Modules', num(stats.modules)],
        null,
        ['CPU', `${stats.cpu}%`],
        ['Memory', stats.ram],
        ['Ping', String(stats.ping).replace(/\.\d+ms$/, 'ms')],
        ['Uptime', String(stats.uptime).replace(/ \d+s$/, '')],
    ].filter((r) => r !== 'skip');

    const nameY = BANNER_H + PFP / 2 + 58;
    const subY = nameY + 34;
    const listY = subY + 34;
    const H = listY + rows.reduce((h, r) => h + (r ? ROW : 22), 0) + PAD - 14;

    const { canvas, ctx } = await newCanvas(W, H, 2);
    const [bannerImg, avatarImg] = await Promise.all([banner ? loadImage(banner) : null, avatar ? loadImage(avatar) : null]);

    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 26);
    ctx.clip();
    ctx.fillStyle = CARD;
    ctx.fillRect(0, 0, W, H);

    // The banner, as it is.
    if (bannerImg) {
        const scale = Math.max(W / bannerImg.width, BANNER_H / bannerImg.height);
        const dw = bannerImg.width * scale;
        const dh = bannerImg.height * scale;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W, BANNER_H);
        ctx.clip();
        ctx.drawImage(bannerImg, (W - dw) / 2, (BANNER_H - dh) / 2, dw, dh);
        ctx.restore();
    }
    else {
        ctx.fillStyle = '#3d2f35';
        ctx.fillRect(0, 0, W, BANNER_H);
    }

    // The pfp, top left, sitting on the banner's edge in a ring of the card's colour.
    const px = PAD + PFP / 2;
    const py = BANNER_H;
    ctx.beginPath();
    ctx.arc(px, py, PFP / 2 + 7, 0, Math.PI * 2);
    ctx.fillStyle = CARD;
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, PFP / 2, 0, Math.PI * 2);
    ctx.clip();
    if (avatarImg) {
        const s = Math.max(PFP / avatarImg.width, PFP / avatarImg.height);
        ctx.drawImage(avatarImg, px - (avatarImg.width * s) / 2, py - (avatarImg.height * s) / 2, avatarImg.width * s, avatarImg.height * s);
    }
    else {
        ctx.fillStyle = '#5a444e';
        ctx.fillRect(px - PFP / 2, py - PFP / 2, PFP, PFP);
    }
    ctx.restore();

    // The name and one grey word.
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = font(38, 700);
    ctx.fillText(name, PAD, nameY);
    ctx.fillStyle = LABEL;
    ctx.font = font(22, 500);
    ctx.fillText('Statistics', PAD, subY);

    // The list: label on the left, number on the right, a hairline above each.
    let y = listY;
    for (const r of rows) {
        if (!r) {
            y += 22;
            continue;
        }
        ctx.fillStyle = LINE;
        ctx.fillRect(PAD, y, W - PAD * 2, 1);
        const base = y + ROW / 2 + 9;
        ctx.textAlign = 'left';
        ctx.fillStyle = LABEL;
        ctx.font = font(25, 500);
        ctx.fillText(r[0], PAD, base);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffffff';
        ctx.font = font(25, 600);
        ctx.fillText(r[1], W - PAD, base);
        y += ROW;
    }
    ctx.restore();

    ctx.save();
    roundRectPath(ctx, 0.5, 0.5, W - 1, H - 1, 26);
    ctx.strokeStyle = '#221c1f';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    return toPng(canvas);
}
