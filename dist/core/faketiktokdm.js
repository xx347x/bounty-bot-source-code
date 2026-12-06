/**
 * Fake TikTok inbox, direct-message thread and video screen, used by `/generate fake-tiktok-messages`
 * and `/generate fake-tiktok-video`. 375 pt wide at 3x, like the profile.
 *
 * renderFakeTikTokInbox(s) → PNG Buffer
 * s: {
 *   theme?: 'light' | 'dark', system?: boolean (the "New followers / Activity / System notifications" rows),
 *   rows: [{ name, avatar?: Image, preview, time?, unread?: string, wave?: boolean, online?: boolean, bold?: boolean }]  (up to 9),
 *   inboxBadge?: string, friendsBadge?: string,
 * }
 *
 * renderFakeTikTokChat(s) → PNG Buffer
 * s: {
 *   theme?, peer: { name, username, avatar?: Image, online?: boolean },
 *   lines: [{ me: boolean, text }], stamp?: string ("Today 1:01 PM"), status?: string ("Seen"), typing?: boolean,
 * }
 *
 * renderFakeTikTokVideo(s) → PNG Buffer
 * s: {
 *   image?: Image, username, avatar?: Image, verified?: boolean, caption, sound?: string,
 *   likes, comments, saves, shares, liked?: boolean, saved?: boolean, following?: boolean, tab?: 'foryou' | 'following',
 * }
 */
import { canvasLib, drawCircleImage, drawCoverImage, fillRound, fontString, measure, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { drawRichText, ellipsizeRich, fillPath24, measureRich, preloadEmojiFor, seedOf, wrapRich } from './socialkit.js';
import { BELL, BOOKMARK, CHAT, COMPOSE, FLAG_O, HOME, LIKED, MIC, PEOPLE, PEOPLE_O, PERSON_O, SEARCH, SMILE, WAVE } from './socialicons.js';

const W = 375;
const SCALE = 3;
const FAMILY = 'BountyTikTok, "TikTok Sans", BountySans, "Noto Sans", Arial, sans-serif';
const F = (size, weight = 400) => fontString(FAMILY, size, { weight });
const RED = '#fe2c55';
const CYAN = '#25f4ee';
const BLUE = '#20a4f3';
const PAL = {
    light: { bg: '#ffffff', text: '#161823', sub: '#8a8b91', soft: '#f1f1f2', rule: '#e8e8ea', off: '#8a8b91', bubble: '#f1f1f2', field: '#f1f1f2' },
    dark: { bg: '#121212', text: '#ffffff', sub: '#8a8b91', soft: '#2a2a2a', rule: '#262626', off: '#8a8b91', bubble: '#2a2a2a', field: '#2a2a2a' },
};
const DISCS = ['#ff8a65', '#4db6ac', '#7986cb', '#f06292', '#ffd54f', '#81c784', '#ba68c8'];
const palOf = (theme) => PAL[theme === 'dark' ? 'dark' : 'light'];
const disc = (name) => DISCS[seedOf(name) % DISCS.length];

function chevron(ctx, cx, cy, colour, dir = -1, size = 9, width = 2.2) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - dir * size / 2, cy - size);
    ctx.lineTo(cx + dir * size / 2, cy);
    ctx.moveTo(cx + dir * size / 2, cy);
    ctx.lineTo(cx - dir * size / 2, cy + size);
    ctx.stroke();
    ctx.restore();
}

function badge(ctx, text, cx, cy, ring) {
    const label = String(text);
    const w = Math.max(16, measure(F(11, 600), label) + 9);
    if (ring)
        fillRound(ctx, cx - w / 2 - 1.5, cy - 9.5, w + 3, 19, 9.5, ring);
    fillRound(ctx, cx - w / 2, cy - 8, w, 16, 8, RED);
    drawRichText(ctx, label, cx, cy + 4, { font: F(11, 600), size: 11, colour: '#ffffff', align: 'center' });
}

/** The tab bar every TikTok screen ends with. `dark` forces the black bar the video screen has. */
function bottomNav(ctx, y, pal, { active = 'inbox', inboxBadge = '', friendsBadge = '', dark = false } = {}) {
    const bg = dark ? '#000000' : pal.bg;
    const on = dark ? '#ffffff' : pal.text;
    const off = dark ? '#b0b0b4' : pal.off;
    ctx.fillStyle = bg;
    ctx.fillRect(0, y, W, 83);
    ctx.fillStyle = dark ? '#2a2a2a' : pal.rule;
    ctx.fillRect(0, y, W, 0.5);
    const tabs = [['home', 'Home', HOME], ['friends', 'Friends', PEOPLE_O], ['plus'], ['inbox', 'Inbox', CHAT], ['profile', 'Profile', PERSON_O]];
    tabs.forEach(([key, label, icon], i) => {
        const cx = W / 10 + (W / 5) * i;
        if (key === 'plus') {
            fillRound(ctx, cx - 22.5, y + 9, 38, 28, 8, CYAN);
            fillRound(ctx, cx - 15.5, y + 9, 38, 28, 8, RED);
            fillRound(ctx, cx - 19, y + 9, 38, 28, 8, dark ? '#ffffff' : pal.text);
            ctx.fillStyle = dark ? '#000000' : pal.bg;
            ctx.fillRect(cx - 7, y + 22, 14, 2);
            ctx.fillRect(cx - 1, y + 16, 2, 14);
            return;
        }
        const colour = key === active ? on : off;
        fillPath24(ctx, icon, cx, y + 19, 25, colour);
        drawRichText(ctx, label, cx, y + 44, { font: F(10, key === active ? 600 : 500), size: 10, colour, align: 'center' });
        const b = key === 'inbox' ? inboxBadge : key === 'friends' ? friendsBadge : '';
        if (b && String(b) !== '0')
            badge(ctx, b, cx + 12, y + 10, bg);
    });
    fillRound(ctx, W / 2 - 67, y + 70, 134, 5, 2.5, on);
}

/* -------------------------------------------------------------------- inbox */

export async function renderFakeTikTokInbox(s) {
    await canvasLib();
    const pal = palOf(s.theme);
    const rows = (s.rows ?? []).slice(0, 9);
    const system = s.system
        ? [
            { name: 'New followers', preview: s.followersLine || 'See who started following you.', colour: BLUE, icon: PEOPLE, chevron: true },
            { name: 'Activity', preview: s.activityLine || 'Likes, comments and mentions.', colour: RED, icon: BELL, chevron: true },
            { name: 'System notifications', preview: s.systemLine || 'TikTok: account updates.', colour: '#161b3d', icon: CHAT, time: s.systemTime || '8:26 AM' },
        ]
        : [];
    const all = [...system, ...rows];
    const emoji = await preloadEmojiFor(all.map((r) => `${r.name} ${r.preview}`));
    const ROW = 72;
    const HEAD = 50;
    const H = HEAD + all.length * ROW + 8 + 83;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    // Header: "Inbox" with the little green status chip, and the compose button.
    const tw = measure(F(17, 700), 'Inbox');
    drawRichText(ctx, 'Inbox', W / 2 - 12, 31, { font: F(17, 700), size: 17, colour: pal.text, align: 'center' });
    fillRound(ctx, W / 2 - 12 + tw / 2 + 6, 17, 24, 16, 8, pal.soft);
    ctx.fillStyle = '#2dd05f';
    ctx.beginPath();
    ctx.arc(W / 2 - 12 + tw / 2 + 15, 25, 3.6, 0, Math.PI * 2);
    ctx.fill();
    chevron(ctx, W / 2 - 12 + tw / 2 + 24, 25, pal.sub, 1, 2.6, 1.1);
    fillPath24(ctx, COMPOSE, W - 28, 25, 24, pal.text);

    all.forEach((r, i) => {
        const y = HEAD + i * ROW;
        const cy = y + ROW / 2;
        if (r.icon) {
            ctx.fillStyle = r.colour;
            ctx.beginPath();
            ctx.arc(44, cy, 28, 0, Math.PI * 2);
            ctx.fill();
            fillPath24(ctx, r.icon, 44, cy, 30, '#ffffff');
        }
        else {
            drawCircleImage(ctx, r.avatar ?? null, 16, cy - 28, 56, disc(r.name), r.name);
            if (r.online) {
                ctx.fillStyle = pal.bg;
                ctx.beginPath();
                ctx.arc(64, cy + 20, 8.5, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#2dd05f';
                ctx.beginPath();
                ctx.arc(64, cy + 20, 6, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        const x = 86;
        let right = W - 16;
        let nameRight = right;
        if (r.wave) {
            const bw = 94;
            roundRectPath(ctx, right - bw + 0.5, cy - 15.5, bw - 1, 31, 4);
            ctx.strokeStyle = pal.rule;
            ctx.lineWidth = 1;
            ctx.stroke();
            drawRichText(ctx, 'Send a', right - bw + 11, cy + 5, { font: F(14, 500), size: 14, colour: pal.text });
            fillPath24(ctx, WAVE, right - 21, cy, 17, '#f5b82e');
            right -= bw + 10;
        }
        else if (r.chevron) {
            chevron(ctx, right - 5, cy, pal.text, 1, 5.5, 1.6);
            right -= 22;
        }
        else {
            const unread = r.unread && String(r.unread) !== '0';
            if (r.time) {
                drawRichText(ctx, String(r.time), right, cy - 7, { font: F(12), size: 12, colour: pal.sub, align: 'right' });
                nameRight = right - measure(F(12), String(r.time)) - 10;
            }
            if (unread) {
                badge(ctx, r.unread, right - 9, cy + (r.time ? 13 : 0));
                right -= 28;
                if (!r.time)
                    nameRight = right;
            }
        }
        if (r.wave || r.chevron)
            nameRight = right;
        drawRichText(ctx, ellipsizeRich(F(15, 600), 15, r.name, nameRight - x), x, cy - 5, { font: F(15, 600), size: 15, colour: pal.text, emoji });
        const strong = r.bold || (r.unread && String(r.unread) !== '0');
        drawRichText(ctx, ellipsizeRich(F(14, strong ? 600 : 400), 14, String(r.preview ?? ''), right - x), x, cy + 16, { font: F(14, strong ? 600 : 400), size: 14, colour: strong ? pal.text : pal.sub, emoji });
    });
    bottomNav(ctx, H - 83, pal, { active: 'inbox', inboxBadge: s.inboxBadge, friendsBadge: s.friendsBadge });
    return toPng(canvas);
}

/* --------------------------------------------------------------------- chat */

export async function renderFakeTikTokChat(s) {
    await canvasLib();
    const pal = palOf(s.theme);
    const peer = { name: String(s.peer?.name || 'user').slice(0, 40), username: String(s.peer?.username || '').replace(/^@/, ''), avatar: s.peer?.avatar ?? null, online: s.peer?.online !== false };
    const lines = (s.lines ?? []).slice(0, 14).map((l) => ({ me: Boolean(l.me), text: String(l.text ?? '').slice(0, 400) }));
    const emoji = await preloadEmojiFor(peer.name, lines.map((l) => l.text));
    const MAXW = 232;
    const size = 15;
    const laid = lines.map((l, i) => {
        const rows = wrapRich(F(size), size, l.text, MAXW - 24);
        const w = Math.max(...rows.map((r) => measureRich(F(size), size, r)), 8) + 24;
        const lastOfRun = !lines[i + 1] || lines[i + 1].me !== l.me;
        return { ...l, rows, w, h: rows.length * 20 + 18, lastOfRun };
    });
    const HEAD = 56;
    const intro = 150;
    const body = laid.reduce((n, l) => n + l.h + (l.lastOfRun ? 12 : 3), 0);
    const statusH = s.status ? 18 : 0;
    const typingH = s.typing ? 46 : 0;
    const H = HEAD + intro + 30 + body + statusH + typingH + 10 + 56 + 34;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    // Header
    chevron(ctx, 21, 28, pal.text, -1, 8.5, 2.3);
    drawCircleImage(ctx, peer.avatar, 42, 12, 32, disc(peer.name), peer.name);
    drawRichText(ctx, ellipsizeRich(F(16, 700), 16, peer.name, 190), 84, peer.online ? 25 : 33.5, { font: F(16, 700), size: 16, colour: pal.text, emoji });
    if (peer.online)
        drawRichText(ctx, 'Active now', 84, 42, { font: F(12), size: 12, colour: pal.sub });
    fillPath24(ctx, FLAG_O, W - 62, 28, 23, pal.text);
    for (const dx of [-6.5, 0, 6.5]) {
        ctx.fillStyle = pal.text;
        ctx.beginPath();
        ctx.arc(W - 24 + dx, 28, 1.9, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.fillStyle = pal.rule;
    ctx.fillRect(0, HEAD - 0.5, W, 0.5);

    // The little profile block TikTok opens every thread with.
    let y = HEAD + 20;
    drawCircleImage(ctx, peer.avatar, W / 2 - 36, y, 72, disc(peer.name), peer.name);
    drawRichText(ctx, ellipsizeRich(F(17, 700), 17, peer.name, 300), W / 2, y + 96, { font: F(17, 700), size: 17, colour: pal.text, emoji, align: 'center' });
    if (peer.username)
        drawRichText(ctx, `@${peer.username}`, W / 2, y + 116, { font: F(13), size: 13, colour: pal.sub, align: 'center' });
    y = HEAD + intro;
    drawRichText(ctx, String(s.stamp || 'Today 1:01 PM'), W / 2, y + 14, { font: F(12), size: 12, colour: pal.sub, align: 'center' });
    y += 30;

    for (const l of laid) {
        const x = l.me ? W - 16 - l.w : 56;
        fillRound(ctx, x, y, l.w, l.h, 18, l.me ? BLUE : pal.bubble);
        l.rows.forEach((row, i) => drawRichText(ctx, row, x + 12, y + 9 + 15 + i * 20, { font: F(size), size, colour: l.me ? '#ffffff' : pal.text, emoji }));
        if (!l.me && l.lastOfRun)
            drawCircleImage(ctx, peer.avatar, 16, y + l.h - 32, 32, disc(peer.name), peer.name);
        y += l.h + (l.lastOfRun ? 12 : 3);
    }
    if (s.status) {
        drawRichText(ctx, String(s.status).slice(0, 30), W - 18, y + 3, { font: F(12), size: 12, colour: pal.sub, align: 'right' });
        y += statusH;
    }
    if (s.typing) {
        drawCircleImage(ctx, peer.avatar, 16, y + 2, 32, disc(peer.name), peer.name);
        fillRound(ctx, 56, y, 58, 36, 18, pal.bubble);
        [0, 1, 2].forEach((i) => {
            ctx.fillStyle = pal.sub;
            ctx.globalAlpha = 0.45 + i * 0.25;
            ctx.beginPath();
            ctx.arc(74 + i * 11, y + 18, 3.4, 0, Math.PI * 2);
            ctx.fill();
        });
        ctx.globalAlpha = 1;
    }

    // Composer
    const cy = H - 34 - 56;
    ctx.fillStyle = pal.rule;
    ctx.fillRect(0, cy, W, 0.5);
    fillRound(ctx, 16, cy + 9, W - 32, 38, 19, pal.field);
    drawRichText(ctx, 'Message...', 32, cy + 33, { font: F(15), size: 15, colour: pal.sub });
    fillPath24(ctx, SMILE, W - 70, cy + 28, 23, pal.text);
    fillPath24(ctx, MIC, W - 38, cy + 28, 23, pal.text);
    fillRound(ctx, W / 2 - 67, H - 13, 134, 5, 2.5, pal.text);
    return toPng(canvas);
}

/* -------------------------------------------------------------------- video */

const HEART = LIKED;
const COMMENT = 'M12 3C6.5 3 2 6.6 2 11.2c0 2.6 1.500 4.900 3.800 6.400L5 21.500l4.300-2.300c.900.200 1.800.300 2.700.300 5.500 0 10-3.700 10-8.300S17.500 3 12 3zm-4.500 9.500a1.300 1.300 0 1 1 0-2.600 1.300 1.300 0 0 1 0 2.600zm4.500 0a1.300 1.300 0 1 1 0-2.600 1.300 1.300 0 0 1 0 2.600zm4.500 0a1.300 1.300 0 1 1 0-2.600 1.300 1.300 0 0 1 0 2.600z';
const ARROW = 'M13.200 3.500l8.300 8.100-8.300 8.100v-4.900c-5.200 0-8.300 1.600-10.700 5.200.700-5.400 3.500-10.500 10.700-11.500z';
const NOTE = 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z';

export async function renderFakeTikTokVideo(s) {
    await canvasLib();
    const H = 812;
    const NAV = 83;
    const username = String(s.username || 'user').replace(/^@/, '').slice(0, 30);
    const caption = String(s.caption ?? '').replace(/\\n/g, '\n').slice(0, 220);
    const sound = String(s.sound || `original sound - ${username}`).slice(0, 60);
    const emoji = await preloadEmojiFor(caption, sound);
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    const vh = H - NAV;
    if (s.image)
        drawCoverImage(ctx, s.image, 0, 0, W, vh, 0);
    else {
        const g = ctx.createLinearGradient(0, 0, W, vh);
        g.addColorStop(0, '#2b2d42');
        g.addColorStop(1, '#0d0e14');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, vh);
    }
    // Shade top and bottom so the white text reads on any picture.
    for (const [y0, y1, a0, a1] of [[0, 130, 0.38, 0], [vh - 300, vh, 0, 0.6]]) {
        const g = ctx.createLinearGradient(0, y0, 0, y1);
        g.addColorStop(0, `rgba(0,0,0,${a0})`);
        g.addColorStop(1, `rgba(0,0,0,${a1})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, y0, W, y1 - y0);
    }

    // Top tabs
    const following = s.tab === 'following';
    const tabs = [['Following', following], ['For You', !following]];
    let tx = W / 2 - 78;
    for (const [label, on] of tabs) {
        const w = measure(F(17, on ? 700 : 600), label);
        ctx.globalAlpha = on ? 1 : 0.62;
        drawRichText(ctx, label, tx, 72, { font: F(17, on ? 700 : 600), size: 17, colour: '#ffffff' });
        ctx.globalAlpha = 1;
        if (on)
            fillRound(ctx, tx + w / 2 - 14, 80, 28, 3, 1.5, '#ffffff');
        tx += w + 22;
    }
    fillPath24(ctx, SEARCH, W - 30, 66, 26, '#ffffff');

    // Right rail
    const rx = W - 34;
    let ry = vh - 388;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(rx, ry + 24, 25, 0, Math.PI * 2);
    ctx.fill();
    drawCircleImage(ctx, s.avatar ?? null, rx - 23.5, ry + 0.5, 47, disc(username), username);
    if (!s.following) {
        ctx.fillStyle = RED;
        ctx.beginPath();
        ctx.arc(rx, ry + 49, 10.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(rx - 5, ry + 48, 10, 2);
        ctx.fillRect(rx - 1, ry + 44, 2, 10);
    }
    ry += 78;
    const rail = [[HEART, s.likes, s.liked ? RED : '#ffffff', 36], [COMMENT, s.comments, '#ffffff', 34], [BOOKMARK, s.saves, s.saved ? '#face15' : '#ffffff', 34], [ARROW, s.shares, '#ffffff', 34]];
    for (const [icon, count, colour, size] of rail) {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.35)';
        ctx.shadowBlur = 6;
        fillPath24(ctx, icon, rx, ry + 17, size, colour);
        ctx.restore();
        drawRichText(ctx, String(count ?? ''), rx, ry + 49, { font: F(12, 600), size: 12, colour: '#ffffff', align: 'center' });
        ry += 63;
    }
    // The spinning record
    ctx.fillStyle = '#1d1d1f';
    ctx.beginPath();
    ctx.arc(rx, ry + 22, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3a3a3d';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(rx, ry + 22, 16, 0, Math.PI * 2);
    ctx.stroke();
    drawCircleImage(ctx, s.avatar ?? null, rx - 12, ry + 10, 24, disc(username), username);

    // Caption block
    const maxW = W - 16 - 84;
    const capLines = caption ? wrapRich(F(15), 15, caption, maxW).slice(0, 3) : [];
    let by = vh - 22 - 20 - capLines.length * 20 - (capLines.length ? 8 : 0) - 22;
    const nw = drawRichText(ctx, ellipsizeRich(F(17, 700), 17, username, maxW - 24), 12, by + 17, { font: F(17, 700), size: 17, colour: '#ffffff' });
    if (s.verified) {
        ctx.fillStyle = '#20d5ec';
        ctx.beginPath();
        ctx.arc(12 + nw + 12, by + 11, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.9;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(12 + nw + 8.6, by + 11.2);
        ctx.lineTo(12 + nw + 11, by + 13.6);
        ctx.lineTo(12 + nw + 15.4, by + 8.6);
        ctx.stroke();
    }
    by += 22 + 8;
    capLines.forEach((line, i) => {
        let cx = 12;
        for (const piece of line.split(/([#@][\p{L}\p{N}_.]+)/u)) {
            if (!piece)
                continue;
            const tag = /^[#@]/.test(piece);
            cx += drawRichText(ctx, piece, cx, by + 15 + i * 20, { font: F(15, tag ? 700 : 400), size: 15, colour: '#ffffff', emoji });
        }
    });
    by += capLines.length * 20 + (capLines.length ? 6 : 0);
    fillPath24(ctx, NOTE, 19, by + 9, 15, '#ffffff');
    drawRichText(ctx, ellipsizeRich(F(14), 14, sound, maxW - 22), 32, by + 14, { font: F(14), size: 14, colour: '#ffffff', emoji });

    bottomNav(ctx, vh, PAL.dark, { active: 'home', inboxBadge: s.inboxBadge, dark: true });
    return toPng(canvas);
}
