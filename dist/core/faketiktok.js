/**
 * Fake TikTok profile (the iPhone app, light mode), used by `/generate fake-tiktok-profile`.
 *
 * Measured from three iPhone screenshots (375 pt wide, drawn at 3x): the top bar (back, name, bell, share),
 * the 96 pt picture, @username with the blue tick, an optional category ("Artist"), Following / Followers /
 * Likes, the red Follow + Message + dropdown buttons, the bio, the link line and the Instagram / Subscription
 * line, the tab icons, an optional playlist bar, and two rows of the video grid with "Pinned" badges and view
 * counts.
 *
 * renderFakeTikTok(s) → PNG Buffer
 *
 * s: {
 *   theme?: 'light' | 'dark', name, username, avatar?: Image, verified?: boolean (default true),
 *   category?: string, following, followers, likes,
 *   bio?: string (newlines kept), link?: string, email?: boolean, instagram?: boolean, youtube?: boolean, subscription?: boolean,
 *   follow?: 'follow' | 'following' | 'friends', music?: boolean (the sounds tab), playlist?: string,
 *   videos: [{ image?: Image, views: string, pinned?: boolean }]  (6 shown),
 * }
 */
import { canvasLib, drawCircleImage, drawCoverImage, fillRound, fontString, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { drawRichText, ellipsizeRich, fillPath24, measureRich, preloadEmojiFor, seedOf, strokePath24, wrapRich } from './socialkit.js';

const W = 375;
const SCALE = 3;
const FAMILY = 'BountyTikTok, "TikTok Sans", BountySans, "Noto Sans", Arial, sans-serif';

const PALETTE = {
    light: { bg: '#ffffff', text: '#161823', sub: '#75767c', soft: '#f1f1f2', rule: '#e3e4e6', icon: '#161823', iconOff: '#8a8b91', grid: '#f1f1f2' },
    dark: { bg: '#121212', text: '#ffffff', sub: '#a6a7ab', soft: '#2f2f2f', rule: '#2f2f2f', icon: '#ffffff', iconOff: '#8a8b91', grid: '#1f1f1f' },
};
const RED = '#fe2c55';
const CYAN = '#20d5ec';

const BELL = 'M12 22c1.1 0 2-.9 2-2h-4c0 1.1.89 2 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2zm-2 1H8v-6c0-2.48 1.51-4.5 4-4.5s4 2.02 4 4.5v6z';
const SHARE = 'M13.5 4.5l7 6.8-7 6.8v-4.2c-4.8 0-8 1.5-10.5 5 1-5 4-9.7 10.5-10.6z';
const NOTE = 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z';

function chevronLeft(ctx, cx, cy, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + 5, cy - 10);
    ctx.lineTo(cx - 5, cy);
    ctx.lineTo(cx + 5, cy + 10);
    ctx.stroke();
    ctx.restore();
}

function tick(ctx, cx, cy, r) {
    ctx.fillStyle = CYAN;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = r * 0.32;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.45, cy + r * 0.02);
    ctx.lineTo(cx - r * 0.12, cy + r * 0.34);
    ctx.lineTo(cx + r * 0.46, cy - r * 0.3);
    ctx.stroke();
}

function chainIcon(ctx, cx, cy, colour) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-Math.PI / 4);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.7;
    roundRectPath(ctx, -8.5, -3.2, 9, 6.4, 3.2);
    ctx.stroke();
    roundRectPath(ctx, -0.5, -3.2, 9, 6.4, 3.2);
    ctx.stroke();
    ctx.restore();
}

function instagramIcon(ctx, cx, cy) {
    ctx.save();
    const g = ctx.createLinearGradient(cx - 9, cy + 9, cx + 9, cy - 9);
    g.addColorStop(0, '#feda75');
    g.addColorStop(0.35, '#fa7e1e');
    g.addColorStop(0.6, '#d62976');
    g.addColorStop(1, '#962fbf');
    ctx.strokeStyle = g;
    ctx.fillStyle = g;
    ctx.lineWidth = 1.9;
    roundRectPath(ctx, cx - 7.5, cy - 7.5, 15, 15, 4.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + 4, cy - 4, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function youtubeIcon(ctx, cx, cy) {
    fillRound(ctx, cx - 9, cy - 6.5, 18, 13, 4, '#ff0000');
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx - 2.5, cy - 3.5);
    ctx.lineTo(cx + 3.8, cy);
    ctx.lineTo(cx - 2.5, cy + 3.5);
    ctx.closePath();
    ctx.fill();
}

/** TikTok's subscription mark: a pink outlined star with a little sparkle. */
function subscriptionIcon(ctx, cx, cy) {
    ctx.save();
    const g = ctx.createLinearGradient(cx - 9, cy, cx + 9, cy);
    g.addColorStop(0, '#ff4f6d');
    g.addColorStop(1, '#fe2c55');
    ctx.strokeStyle = g;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5 - 0.25;
        const r = i % 2 ? 4 : 9;
        ctx[i ? 'lineTo' : 'moveTo'](cx - 1 + Math.cos(a) * r, cy + 1 + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + 8, cy - 9);
    ctx.lineTo(cx + 8, cy - 4);
    ctx.moveTo(cx + 5.5, cy - 6.5);
    ctx.lineTo(cx + 10.5, cy - 6.5);
    ctx.stroke();
    ctx.restore();
}

function emailIcon(ctx, cx, cy, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    roundRectPath(ctx, cx - 9, cy - 6.5, 18, 13, 1.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 8.5, cy - 5.5);
    ctx.lineTo(cx, cy + 1);
    ctx.lineTo(cx + 8.5, cy - 5.5);
    ctx.stroke();
    ctx.restore();
}

/** The grid tab icon: three columns of two bars, and a small ▼ beside it. */
function gridTabIcon(ctx, cx, cy, colour) {
    ctx.fillStyle = colour;
    for (const dx of [-7, 0, 7]) {
        fillRound(ctx, cx - 10 + dx - 1.2, cy - 10, 2.6, 8.5, 1.3, colour);
        fillRound(ctx, cx - 10 + dx - 1.2, cy + 1.5, 2.6, 8.5, 1.3, colour);
    }
    ctx.beginPath();
    ctx.moveTo(cx + 6, cy - 2.5);
    ctx.lineTo(cx + 15, cy - 2.5);
    ctx.lineTo(cx + 10.5, cy + 2.5);
    ctx.closePath();
    ctx.fill();
}

function repostIcon(ctx, cx, cy, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy + 9);
    ctx.lineTo(cx - 6, cy - 9);
    ctx.moveTo(cx - 10, cy - 5);
    ctx.lineTo(cx - 6, cy - 9.5);
    ctx.lineTo(cx - 2, cy - 5);
    ctx.moveTo(cx + 6, cy - 9);
    ctx.lineTo(cx + 6, cy + 9);
    ctx.moveTo(cx + 2, cy + 5);
    ctx.lineTo(cx + 6, cy + 9.5);
    ctx.lineTo(cx + 10, cy + 5);
    ctx.stroke();
    ctx.restore();
}

function playOutline(ctx, x, cy) {
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 3;
    ctx.beginPath();
    ctx.moveTo(x, cy - 5.5);
    ctx.lineTo(x + 9, cy);
    ctx.lineTo(x, cy + 5.5);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
}

export async function renderFakeTikTok(s) {
    await canvasLib();
    const pal = PALETTE[s.theme === 'dark' ? 'dark' : 'light'];
    const F = (size, weight = 400) => fontString(FAMILY, size, { weight });
    const username = String(s.username ?? '').replace(/^@+/, '').trim() || 'user';
    const name = String(s.name ?? '').trim() || username;
    const bioLines = s.bio ? wrapRich(F(14.5), 14.5, String(s.bio), W - 60).slice(0, 6) : [];
    const emoji = await preloadEmojiFor(name, username, bioLines, s.category ?? '', s.link ?? '', s.playlist ?? '');

    // Vertical plan (pt), from the screenshots.
    const userBase = 177;
    const catBase = s.category ? 199 : null;
    const numBase = s.category ? 238 : 213;
    const labelBase = numBase + 18;
    const btnTop = numBase + 27.3;
    const btnBottom = btnTop + 44;
    let y = btnBottom;
    const bioBases = bioLines.map((_, i) => btnBottom + 25 + i * 17);
    if (bioLines.length)
        y = bioBases.at(-1);
    const line1 = [];
    if (s.link)
        line1.push({ kind: 'link', text: s.link });
    if (s.email)
        line1.push({ kind: 'email', text: 'Email' });
    const line2 = [];
    if (s.instagram)
        line2.push({ kind: 'instagram', text: 'Instagram' });
    if (s.youtube)
        line2.push({ kind: 'youtube', text: 'YouTube' });
    if (s.subscription)
        line2.push({ kind: 'subscription', text: 'Subscription' });
    let line1Base = null;
    let line2Base = null;
    if (line1.length) {
        line1Base = bioLines.length ? y + 24 : btnBottom + 31;
        y = line1Base;
    }
    if (line2.length) {
        line2Base = line1Base ? y + 30 : bioLines.length ? y + 26 : btnBottom + 31;
        y = line2Base;
    }
    const tabsCy = (line1.length || line2.length || bioLines.length) ? y + 35 : btnBottom + 40;
    const ruleY = tabsCy + 21;
    let gridTop = ruleY;
    const playlist = String(s.playlist ?? '').trim();
    if (playlist)
        gridTop = ruleY + 32 + 35 + 11;
    const cellW = (W - 2) / 3;
    const cellH = 165;
    const H = Math.round(gridTop + cellH * 2 + 1);

    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    /* ---- top bar */
    chevronLeft(ctx, 22, 27, pal.icon);
    const tf = F(17.5, 700);
    drawRichText(ctx, ellipsizeRich(tf, 17.5, name, 172), W / 2, 33, { font: tf, size: 17.5, colour: pal.text, emoji, align: 'center' });
    fillPath24(ctx, BELL, 303, 27, 25, pal.icon);
    strokePath24(ctx, SHARE, 347, 27, 25, pal.icon, 1.7);

    /* ---- picture, name, category */
    drawCircleImage(ctx, s.avatar ?? null, W / 2 - 48, 57, 96, '#d0d1d3', username);
    const uf = F(17.5, 700);
    const handle = `@${username}`;
    const tickR = s.verified === false ? 0 : 6.6;
    const shown = ellipsizeRich(uf, 17.5, handle, W - 60 - (tickR ? 18 : 0));
    const hw = measureRich(uf, 17.5, shown) + (tickR ? tickR * 2 + 5 : 0);
    drawRichText(ctx, shown, W / 2 - hw / 2, userBase, { font: uf, size: 17.5, colour: pal.text, emoji });
    if (tickR)
        tick(ctx, W / 2 + hw / 2 - tickR, userBase - 6, tickR);
    if (catBase)
        drawRichText(ctx, ellipsizeRich(F(14.5), 14.5, s.category, 260), W / 2, catBase, { font: F(14.5), size: 14.5, colour: pal.sub, emoji, align: 'center' });

    /* ---- stats */
    const stats = [[s.following, 'Following'], [s.followers, 'Followers'], [s.likes, 'Likes']];
    stats.forEach(([n, label], i) => {
        const cx = W / 2 + (i - 1) * 92;
        drawRichText(ctx, String(n ?? '0'), cx, numBase, { font: F(17.5, 700), size: 17.5, colour: pal.text, align: 'center' });
        drawRichText(ctx, label, cx, labelBase, { font: F(13.5), size: 13.5, colour: pal.sub, align: 'center' });
        if (i)
            ctx.fillStyle = pal.rule, ctx.fillRect(W / 2 + (i - 1.5) * 92, numBase - 9, 0.7, 13);
    });

    /* ---- buttons */
    const follow = s.follow === 'following' || s.follow === 'friends' ? s.follow : 'follow';
    const bx = W / 2 - (110 + 4 + 110 + 4 + 43) / 2;
    fillRound(ctx, bx, btnTop, 110, 44, 4, follow === 'follow' ? RED : pal.soft);
    fillRound(ctx, bx + 114, btnTop, 110, 44, 4, pal.soft);
    fillRound(ctx, bx + 228, btnTop, 43, 44, 4, pal.soft);
    const bf = F(15.5, 600);
    drawRichText(ctx, follow === 'follow' ? 'Follow' : follow === 'friends' ? 'Friends' : 'Following', bx + 55, btnTop + 28, { font: bf, size: 15.5, colour: follow === 'follow' ? '#ffffff' : pal.text, align: 'center' });
    drawRichText(ctx, 'Message', bx + 114 + 55, btnTop + 28, { font: bf, size: 15.5, colour: pal.text, align: 'center' });
    ctx.fillStyle = pal.text;
    ctx.beginPath();
    ctx.moveTo(bx + 228 + 21.5 - 6, btnTop + 19);
    ctx.lineTo(bx + 228 + 21.5 + 6, btnTop + 19);
    ctx.lineTo(bx + 228 + 21.5, btnTop + 26);
    ctx.closePath();
    ctx.fill();

    /* ---- bio and links */
    bioLines.forEach((l, i) => drawRichText(ctx, l, W / 2, bioBases[i], { font: F(14.5), size: 14.5, colour: pal.text, emoji, align: 'center' }));
    const drawItems = (items, base) => {
        const f = F(14.5, 500);
        const gap = 18;
        const widths = items.map((it) => 18 + 5 + measureRich(f, 14.5, it.text));
        const total = widths.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
        let x = W / 2 - total / 2;
        items.forEach((it, i) => {
            const icx = x + 9;
            const icy = base - 5.5;
            if (it.kind === 'link')
                chainIcon(ctx, icx, icy, pal.text);
            else if (it.kind === 'email')
                emailIcon(ctx, icx, icy, pal.text);
            else if (it.kind === 'instagram')
                instagramIcon(ctx, icx, icy);
            else if (it.kind === 'youtube')
                youtubeIcon(ctx, icx, icy);
            else
                subscriptionIcon(ctx, icx, icy);
            drawRichText(ctx, it.text, x + 23, base, { font: f, size: 14.5, colour: pal.text, emoji });
            x += widths[i];
            if (i < items.length - 1) {
                ctx.fillStyle = pal.rule;
                ctx.fillRect(x + gap / 2 - 0.5, base - 13, 1, 16);
                x += gap;
            }
        });
    };
    if (line1.length) {
        // A long link is cut so the line still fits.
        const room = W - 60 - (s.email ? 80 : 0);
        line1[0].text = line1[0].kind === 'link' ? ellipsizeRich(F(14.5, 500), 14.5, line1[0].text, room) : line1[0].text;
        drawItems(line1, line1Base);
    }
    if (line2.length)
        drawItems(line2, line2Base);

    /* ---- tabs */
    const tabs = s.music ? ['music', 'grid', 'repost'] : ['grid', 'repost'];
    const step = tabs.length === 3 ? 114.5 : 171.4;
    tabs.forEach((t, i) => {
        const cx = W / 2 + (i - (tabs.length - 1) / 2) * step;
        if (t === 'music')
            fillPath24(ctx, NOTE, cx, tabsCy, 24, pal.iconOff);
        else if (t === 'grid') {
            gridTabIcon(ctx, cx + 2, tabsCy, pal.icon);
            fillRound(ctx, cx - 24, ruleY - 2.5, 48, 2.2, 1, pal.icon);
        }
        else
            repostIcon(ctx, cx, tabsCy, pal.iconOff);
    });
    ctx.fillStyle = pal.rule;
    ctx.fillRect(0, ruleY - 0.2, W, 0.6);

    if (playlist) {
        const py = ruleY + 32;
        fillRound(ctx, 16, py, W - 32, 35, 4, pal.soft);
        const pf = F(15, 600);
        const pw = measureRich(pf, 15, playlist) + 26;
        const px = W / 2 - pw / 2;
        ctx.save();
        ctx.strokeStyle = pal.text;
        ctx.lineWidth = 1.6;
        roundRectPath(ctx, px + 2, py + 12, 13, 13, 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(px + 5, py + 9.5);
        ctx.lineTo(px + 18, py + 9.5);
        ctx.lineTo(px + 18, py + 22);
        ctx.stroke();
        ctx.fillStyle = pal.text;
        ctx.beginPath();
        ctx.moveTo(px + 6.5, py + 15);
        ctx.lineTo(px + 11.5, py + 18.5);
        ctx.lineTo(px + 6.5, py + 22);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        drawRichText(ctx, ellipsizeRich(pf, 15, playlist, W - 90), px + 26, py + 23, { font: pf, size: 15, colour: pal.text, emoji });
    }

    /* ---- video grid */
    const videos = (s.videos ?? []).slice(0, 6);
    for (let i = 0; i < 6; i++) {
        const v = videos[i] ?? {};
        const col = i % 3;
        const row = Math.floor(i / 3);
        const x = col * (cellW + 1);
        const yy = gridTop + row * (cellH + 1);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, yy, cellW, cellH);
        ctx.clip();
        if (v.image) {
            drawCoverImage(ctx, v.image, x, yy, cellW, cellH, 0);
        }
        else if (s.avatar) {
            // No picture for this one: the profile picture, zoomed and shifted a little per cell, with a soft shade.
            const z = 1.25 + (seedOf(`${username}${i}`) % 40) / 100;
            const w = cellH * z;
            drawCoverImage(ctx, s.avatar, x + cellW / 2 - w / 2 + ((i % 3) - 1) * 10, yy + cellH / 2 - w / 2, w, w, 0);
            ctx.fillStyle = 'rgba(0,0,0,0.12)';
            ctx.fillRect(x, yy, cellW, cellH);
        }
        else {
            ctx.fillStyle = pal.grid;
            ctx.fillRect(x, yy, cellW, cellH);
        }
        // A soft dark fade at the bottom so the count stays readable, like the app.
        const g = ctx.createLinearGradient(0, yy + cellH - 45, 0, yy + cellH);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,0.28)');
        ctx.fillStyle = g;
        ctx.fillRect(x, yy + cellH - 45, cellW, 45);
        ctx.restore();
        if (v.pinned) {
            const pf = F(12.5, 500);
            const pw = measureRich(pf, 12.5, 'Pinned') + 9;
            fillRound(ctx, x + 6, yy + 6, pw, 15.5, 2.5, RED);
            drawRichText(ctx, 'Pinned', x + 6 + pw / 2, yy + 18, { font: pf, size: 12.5, colour: '#ffffff', align: 'center' });
        }
        playOutline(ctx, x + 7.5, yy + cellH - 12);
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.4)';
        ctx.shadowBlur = 3;
        drawRichText(ctx, String(v.views ?? ''), x + 24, yy + cellH - 6.5, { font: F(15, 600), size: 15, colour: '#ffffff' });
        ctx.restore();
    }
    return toPng(canvas);
}
