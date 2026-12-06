/**
 * Fake Roblox account switcher, used by `/generate fake-roblox-switcher`. Two looks, both measured from
 * screenshots:
 *
 *   'app'  the app's "Switch Accounts" sheet: X, centred title, a rule, then one row per account (round
 *          headshot, display name, @username) with a green tick on the signed-in one, and "Add Account".
 *   'web'  the website's "Switch Account" modal: the same rows with a white "Switch" button each, and an
 *          outlined "Add" button on the Add Account row, over the dimmed page.
 *
 * renderFakeRobloxSwitcher(s) → PNG Buffer
 *
 * s: {
 *   style?: 'app' | 'web', theme?: 'dark' | 'light',
 *   accounts: [{ displayName, username, avatar?: Image, active?: boolean }]  (up to 6),
 *   add?: boolean (the Add Account row; default true),
 * }
 */
import { canvasLib, drawCoverImage, fillRound, fontString, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { drawRichText, ellipsizeRich, preloadEmojiFor } from './socialkit.js';

const FAMILY = 'BountyBuilder, "Builder Sans", "Gotham SSm", BountySans, "Noto Sans", Arial, sans-serif';
const F = (size, weight = 400) => fontString(FAMILY, size, { weight });
const GREEN = '#00b06f';

const PAL = {
    dark: {
        panel: '#393b3d', modal: '#3a3b3d', backdrop: '#111214', rule: '#4d4e51', webRule: '#626365', text: '#ffffff', name: '#e9e9ea',
        sub: '#bdbebe', icon: '#ffffff', disc: '#4f5153', plus: '#808285', button: '#ffffff', buttonText: '#393b3d', outline: '#b3b4b6',
    },
    light: {
        panel: '#ffffff', modal: '#ffffff', backdrop: '#a9abad', rule: '#e3e4e5', webRule: '#d4d5d7', text: '#191b1d', name: '#191b1d',
        sub: '#606162', icon: '#191b1d', disc: '#e3e4e5', plus: '#9b9c9d', button: '#191b1d', buttonText: '#ffffff', outline: '#606162',
    },
};

function close(ctx, cx, cy, size, colour, width) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - size, cy - size);
    ctx.lineTo(cx + size, cy + size);
    ctx.moveTo(cx + size, cy - size);
    ctx.lineTo(cx - size, cy + size);
    ctx.stroke();
    ctx.restore();
}

/** A headshot in a circle. Roblox headshots have a transparent background, so the disc colour shows behind. */
function headshot(ctx, img, x, y, size, disc, round = true) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    if (round) {
        ctx.fillStyle = disc;
        ctx.fill();
    }
    ctx.clip();
    if (img)
        drawCoverImage(ctx, img, x, y, size, size, 0);
    ctx.restore();
}

async function renderApp(s, pal, accounts, add, emoji) {
    const W = 312;
    const ROW = 62;
    const first = 81;
    const H = Math.round(first + (accounts.length + (add ? 1 : 0) - 1) * ROW + 44);
    const { canvas, ctx } = await newCanvas(W, H, 4);
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 8);
    ctx.clip();
    ctx.fillStyle = pal.panel;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    close(ctx, 22, 23.5, 6.6, pal.icon, 1.6);
    drawRichText(ctx, 'Switch Accounts', W / 2, 28.5, { font: F(14.5, 700), size: 14.5, colour: pal.text, align: 'center' });
    ctx.fillStyle = pal.rule;
    ctx.fillRect(19, 42, W - 38, 0.8);

    accounts.forEach((a, i) => {
        const cy = first + i * ROW;
        headshot(ctx, a.avatar, 20, cy - 19, 38, pal.disc);
        const room = W - 71 - (a.active ? 50 : 20);
        drawRichText(ctx, ellipsizeRich(F(11.6, 700), 11.6, a.displayName, room), 71, cy - 2, { font: F(11.6, 700), size: 11.6, colour: pal.text, emoji });
        drawRichText(ctx, ellipsizeRich(F(10, 400), 10, `@${a.username}`, room), 71, cy + 13.5, { font: F(10, 400), size: 10, colour: pal.sub, emoji });
        if (a.active) {
            ctx.save();
            ctx.strokeStyle = GREEN;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(284, cy - 2, 8.3, 0, Math.PI * 2);
            ctx.stroke();
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(280, cy - 1.8);
            ctx.lineTo(282.8, cy + 1);
            ctx.lineTo(288.4, cy - 5);
            ctx.stroke();
            ctx.restore();
        }
    });
    if (add) {
        const cy = first + accounts.length * ROW;
        ctx.fillStyle = pal.disc;
        ctx.beginPath();
        ctx.arc(39, cy, 19, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = pal.plus;
        ctx.fillRect(34, cy - 0.5, 10, 1.1);
        ctx.fillRect(38.45, cy - 5, 1.1, 10);
        drawRichText(ctx, 'Add Account', 71, cy + 4, { font: F(11.6, 700), size: 11.6, colour: pal.text });
    }
    return toPng(canvas);
}

async function renderWeb(s, pal, accounts, add, emoji) {
    const MW = 364;
    const M = 24;
    const ROW = 66.5;
    const first = 102;
    const rows = accounts.length + (add ? 1 : 0);
    const MH = Math.round(first + (rows - 1) * ROW + 48);
    const W = MW + M * 2;
    const H = MH + M * 2;
    const { canvas, ctx } = await newCanvas(W, H, 3);
    ctx.fillStyle = pal.backdrop;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(M, M);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 16;
    fillRound(ctx, 0, 0, MW, MH, 8, pal.modal);
    ctx.restore();

    close(ctx, 30, 31, 6.8, pal.icon, 1.7);
    drawRichText(ctx, 'Switch Account', MW / 2, 40, { font: F(15.5, 700), size: 15.5, colour: pal.text, align: 'center' });
    ctx.fillStyle = pal.webRule;
    ctx.fillRect(0, 57, MW, 0.9);

    const button = (x, y, label, outlined) => {
        if (outlined) {
            roundRectPath(ctx, x + 0.5, y + 0.5, 82, 28.5, 7);
            ctx.strokeStyle = pal.outline;
            ctx.lineWidth = 1;
            ctx.stroke();
        }
        else {
            fillRound(ctx, x, y, 83, 29.5, 7, pal.button);
        }
        drawRichText(ctx, label, x + 41.5, y + 19.5, { font: F(12.8, 500), size: 12.8, colour: outlined ? pal.text : pal.buttonText, align: 'center' });
    };
    accounts.forEach((a, i) => {
        const cy = first + i * ROW;
        headshot(ctx, a.avatar, 24, cy - 18.5, 37, pal.disc, !a.avatar);
        const room = 255 - 77 - 8;
        drawRichText(ctx, ellipsizeRich(F(12, 700), 12, a.displayName, room), 77, cy - 6, { font: F(12, 700), size: 12, colour: pal.name, emoji });
        drawRichText(ctx, ellipsizeRich(F(10.5, 400), 10.5, `@${a.username}`, room), 77, cy + 15, { font: F(10.5, 400), size: 10.5, colour: pal.sub, emoji });
        button(260, cy - 15, 'Switch', false);
    });
    if (add) {
        const cy = first + accounts.length * ROW;
        ctx.save();
        ctx.strokeStyle = pal.sub;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(42.5, cy, 16.5, 0, Math.PI * 2);
        ctx.moveTo(42.5 - 9, cy);
        ctx.lineTo(42.5 + 9, cy);
        ctx.moveTo(42.5, cy - 9);
        ctx.lineTo(42.5, cy + 9);
        ctx.stroke();
        ctx.restore();
        drawRichText(ctx, 'Add Account', 77, cy + 4.5, { font: F(12, 700), size: 12, colour: pal.sub });
        button(260, cy - 15, 'Add', true);
    }
    ctx.restore();
    return toPng(canvas);
}

export async function renderFakeRobloxSwitcher(s) {
    await canvasLib();
    const pal = PAL[s.theme === 'light' ? 'light' : 'dark'];
    const accounts = (s.accounts ?? []).slice(0, 6).map((a) => ({
        displayName: String(a.displayName || a.username || 'Player'),
        username: String(a.username || a.displayName || 'player').replace(/^@+/, ''),
        avatar: a.avatar ?? null,
        active: Boolean(a.active),
    }));
    const add = s.add !== false;
    const emoji = await preloadEmojiFor(accounts.map((a) => `${a.displayName} ${a.username}`));
    return s.style === 'web' ? renderWeb(s, pal, accounts, add, emoji) : renderApp(s, pal, accounts, add, emoji);
}
