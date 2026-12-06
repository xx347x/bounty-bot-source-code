/**
 * Fake YouTube channel page (the phone app), used by `/generate fake-youtube-profile`.
 *
 * Measured from an iPhone screenshot of a channel in dark mode (390 pt wide, drawn at 3x like the phone):
 * the top bar (YouTube mark, channel name, search, menu), the rounded banner, the 72 pt channel picture,
 * name with the verified tick, @handle, "subscribers • videos", the one-line description with "...more",
 * the links line, the Subscribe / Subscribed pill, the Home / Videos / Shorts / Playlists / Posts tabs, and
 * optionally the featured video under them. Light mode too.
 *
 * renderFakeYouTubeChannel(s) → PNG Buffer
 *
 * s: {
 *   theme?: 'dark' | 'light', name, handle, avatar?: Image, banner?: Image,
 *   subscribers: string ("526m"), videos: string ("1k"), description?: string,
 *   link?: string ("Instagram"), moreLinks?: number, verified?: boolean (default true),
 *   subscribed?: boolean (default true: the grey "Subscribed" pill; false: the white "Subscribe" one),
 *   tab?: 'home' | 'videos' | 'shorts' | 'playlists' | 'posts',
 *   featured?: { thumbnail?: Image, title, views, uploaded } | null,
 * }
 */
import { canvasLib, drawCircleImage, drawCoverImage, fillRound, fontString, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { FAMILY, registerRoboto } from './fakeyoutube.js';
import { drawRichText, ellipsizeRich, fillPath24, measureRich, preloadEmojiFor, wrapRich } from './socialkit.js';

const W = 390;
const PAD = 16;
const SCALE = 3;

const PALETTE = {
    dark: { bg: '#0f0f0f', text: '#f1f1f1', sub: '#aaaaaa', pill: '#272727', pillText: '#f1f1f1', cta: '#f1f1f1', ctaText: '#0f0f0f', rule: '#3f3f3f', link: '#3ea6ff', tick: '#f1f1f1', tickInk: '#0f0f0f', empty: '#272727' },
    light: { bg: '#ffffff', text: '#0f0f0f', sub: '#606060', pill: '#f2f2f2', pillText: '#0f0f0f', cta: '#0f0f0f', ctaText: '#ffffff', rule: '#e5e5e5', link: '#065fd4', tick: '#606060', tickInk: '#ffffff', empty: '#e5e5e5' },
};

const SEARCH = 'M20.87 20.17l-5.59-5.59C16.35 13.35 17 11.75 17 10c0-3.87-3.13-7-7-7s-7 3.13-7 7 3.13 7 7 7c1.75 0 3.35-.65 4.58-1.71l5.59 5.59.7-.71zM10 16c-3.31 0-6-2.69-6-6s2.69-6 6-6 6 2.69 6 6-2.69 6-6 6z';
const LINK = 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z';
const TABS = [['home', 'Home'], ['videos', 'Videos'], ['shorts', 'Shorts'], ['live', 'Live'], ['playlists', 'Playlists'], ['posts', 'Posts'], ['store', 'Store']];

function drawLogo(ctx, x, cy) {
    // The red rounded play button (27 x 19 pt).
    fillRound(ctx, x, cy - 9.5, 27.5, 19.5, 5.5, '#ff0033');
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(x + 11, cy - 4.6);
    ctx.lineTo(x + 18.3, cy);
    ctx.lineTo(x + 11, cy + 4.6);
    ctx.closePath();
    ctx.fill();
}

function drawKebab(ctx, cx, cy, colour) {
    ctx.fillStyle = colour;
    for (const dy of [-7, 0, 7]) {
        ctx.beginPath();
        ctx.arc(cx, cy + dy, 2.2, 0, Math.PI * 2);
        ctx.fill();
    }
}

/** The verified tick after a channel name: a filled disc with a tick cut out. */
function drawTick(ctx, cx, cy, r, colour, ink) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = r * 0.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.45, cy + r * 0.02);
    ctx.lineTo(cx - r * 0.12, cy + r * 0.36);
    ctx.lineTo(cx + r * 0.48, cy - r * 0.34);
    ctx.stroke();
}

const DISC = ['#c2185b', '#7b1fa2', '#512da8', '#303f9f', '#1976d2', '#00796b', '#388e3c', '#e64a19', '#5d4037', '#455a64'];
const discOf = (name) => DISC[[...String(name)].reduce((n, c) => n + c.codePointAt(0), 0) % DISC.length];

export async function renderFakeYouTubeChannel(s) {
    await canvasLib();
    const roboto = await registerRoboto();
    const pal = PALETTE[s.theme === 'light' ? 'light' : 'dark'];
    // Sizes are tuned for the bundled stand-in (Inter, which runs wide); real Roboto is narrower, so it is drawn a little larger.
    const F = (size, weight = 400) => fontString(FAMILY, roboto ? size * 1.07 : size, { weight });
    const name = String(s.name ?? '').trim() || 'Channel';
    const handle = String(s.handle ?? '').trim() || `@${name.replace(/\s+/g, '')}`;
    const desc = String(s.description ?? '').replace(/\s+/g, ' ').trim();
    const featured = s.featured ?? null;
    const emoji = await preloadEmojiFor(name, desc, featured?.title ?? '');

    // Vertical plan (pt), from the screenshot.
    const hasBanner = Boolean(s.banner);
    const top = hasBanner ? 72 : 60;
    const bannerH = 57.5;
    const avatarTop = hasBanner ? top + bannerH + 16 : top + 4;
    const AV = 72;
    const infoTop = avatarTop;
    const after = avatarTop + AV;
    const descY = after + 26;
    const hasLinks = Boolean(s.link);
    const linksY = desc ? descY + 30 : after + 26;
    const buttonTop = hasLinks ? linksY + 17 : desc ? descY + 17 : after + 18;
    const tabsY = buttonTop + 40 + 40;
    const ruleY = tabsY + 25;
    let H = ruleY + 14;
    let featuredLines = [];
    if (featured) {
        featuredLines = wrapRich(F(14.5, 500), 14.5, featured.title || 'Untitled video', W - PAD * 2 - 36 - 12 - 26).slice(0, 3);
        if (featuredLines.length > 2) {
            featuredLines = featuredLines.slice(0, 2);
            featuredLines[1] = ellipsizeRich(F(14.5, 500), 14.5, `${featuredLines[1]} ${'x'.repeat(200)}`, W - PAD * 2 - 36 - 12 - 26);
        }
        H = ruleY + 13 + (W * 9) / 16 + 12 + featuredLines.length * 19 + 20 + 16;
    }

    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    /* ---- top bar */
    drawLogo(ctx, 12, 32);
    drawRichText(ctx, ellipsizeRich(F(19, 700), 19, name, 220), 53.5, 39, { font: F(19, 700), size: 19, colour: pal.text, emoji });
    fillPath24(ctx, SEARCH, 318, 32, 28, pal.text);
    drawKebab(ctx, 366, 32, pal.text);

    /* ---- banner */
    if (hasBanner) {
        ctx.save();
        roundRectPath(ctx, PAD, top, W - PAD * 2, bannerH, 10);
        ctx.clip();
        drawCoverImage(ctx, s.banner, PAD, top, W - PAD * 2, bannerH, 0);
        ctx.restore();
    }

    /* ---- picture, name, handle, counts */
    drawCircleImage(ctx, s.avatar ?? null, PAD, avatarTop, AV, discOf(name), [...name][0] ?? '');
    const tx = PAD + AV + 16;
    const room = W - tx - PAD;
    const nameFont = F(23, 700);
    const tickR = s.verified === false ? 0 : 8.2;
    const shownName = ellipsizeRich(nameFont, 23, name, room - (tickR ? tickR * 2 + 10 : 0));
    const nw = drawRichText(ctx, shownName, tx, infoTop + 24, { font: nameFont, size: 23, colour: pal.text, emoji });
    if (tickR)
        drawTick(ctx, tx + nw + 8 + tickR, infoTop + 16.5, tickR, pal.tick, pal.tickInk);
    drawRichText(ctx, ellipsizeRich(F(12.5, 500), 12.5, handle, room), tx, infoTop + 48, { font: F(12.5, 500), size: 12.5, colour: pal.text });
    const counts = [s.subscribers ? `${s.subscribers} subscribers` : '', s.videos ? `${s.videos} videos` : ''].filter(Boolean).join(' • ');
    drawRichText(ctx, ellipsizeRich(F(12, 400), 12, counts, room), tx, infoTop + 67, { font: F(12, 400), size: 12, colour: pal.sub });

    /* ---- description and links */
    if (desc) {
        const more = '...more';
        const mf = F(11.8, 600);
        const df = F(11.8, 400);
        const moreW = measureRich(mf, 11.8, more);
        const text = ellipsizeRich(df, 11.8, desc, W - PAD * 2 - moreW - 4, '');
        const cut = text.length < desc.length;
        const w = drawRichText(ctx, text + (cut ? '' : ' '), PAD, descY, { font: df, size: 11.8, colour: pal.sub, emoji });
        drawRichText(ctx, more, PAD + w + (cut ? 1 : 0), descY, { font: mf, size: 11.8, colour: pal.text });
    }
    if (hasLinks) {
        fillPath24(ctx, LINK, PAD + 7, linksY - 4, 16, pal.link);
        const lf = F(12, 400);
        const lw = drawRichText(ctx, ellipsizeRich(lf, 12, s.link, 200), PAD + 17, linksY, { font: lf, size: 12, colour: pal.link });
        if (s.moreLinks > 0) {
            const t = ` and ${s.moreLinks} more link${s.moreLinks === 1 ? '' : 's'}`;
            drawRichText(ctx, t, PAD + 17 + lw, linksY, { font: F(12, 500), size: 12, colour: pal.text });
        }
    }

    /* ---- subscribe pill */
    const subscribed = s.subscribed !== false;
    fillRound(ctx, PAD, buttonTop, W - PAD * 2, 40, 20, subscribed ? pal.pill : pal.cta);
    ctx.font = F(13.5, 500);
    ctx.fillStyle = subscribed ? pal.pillText : pal.ctaText;
    ctx.textAlign = 'center';
    ctx.fillText(subscribed ? 'Subscribed' : 'Subscribe', W / 2, buttonTop + 24.5);
    ctx.textAlign = 'left';

    /* ---- tabs */
    const active = TABS.some(([k]) => k === s.tab) ? s.tab : 'home';
    const shownTabs = TABS.filter(([k]) => k !== 'live' || active === 'live');
    const tf = F(16, 500);
    let x = PAD + 1;
    for (const [key, label] of shownTabs) {
        const w = measureRich(tf, 16, label);
        ctx.font = tf;
        ctx.fillStyle = key === active ? pal.text : pal.sub;
        ctx.fillText(label, x, tabsY + 6);
        if (key === active)
            fillRound(ctx, x - 2.5, ruleY - 3, w + 5, 2.5, 1.25, pal.text);
        x += w + 26.6;
        if (x > W + 40)
            break;
    }
    ctx.fillStyle = pal.rule;
    ctx.fillRect(0, ruleY - 0.5, W, 0.7);

    /* ---- featured video */
    if (featured) {
        const ty = ruleY + 13;
        const th = (W * 9) / 16;
        if (featured.thumbnail)
            drawCoverImage(ctx, featured.thumbnail, 0, ty, W, th, 0);
        else {
            ctx.fillStyle = pal.empty;
            ctx.fillRect(0, ty, W, th);
        }
        const by = ty + th + 12;
        drawCircleImage(ctx, s.avatar ?? null, 12, by, 36, discOf(name), [...name][0] ?? '');
        featuredLines.forEach((line, i) => drawRichText(ctx, line, 12 + 36 + 12, by + 15 + i * 19, { font: F(14.5, 500), size: 14.5, colour: pal.text, emoji }));
        const meta = [name, featured.views, featured.uploaded].filter(Boolean).join(' • ');
        drawRichText(ctx, ellipsizeRich(F(12, 400), 12, meta, W - 60 - 40), 60, by + 15 + featuredLines.length * 19 + 2, { font: F(12, 400), size: 12, colour: pal.sub });
        drawKebab(ctx, W - 18, by + 10, pal.text);
    }
    return toPng(canvas);
}

/**
 * One video as the phone app shows it in the feed (`/generate fake-youtube-video`, mobile layout): the
 * thumbnail edge to edge with its length badge (and the red watched bar), then the channel picture, the
 * title (two lines at most) and "Channel • views • uploaded", with the menu dots on the right.
 *
 * s: { theme?, title, channel, views, uploaded, duration?, thumbnail?, avatar?, menu?, progress? }
 */
export async function renderFakeYouTubeVideoMobile(s) {
    await canvasLib();
    const roboto = await registerRoboto();
    const pal = PALETTE[s.theme === 'light' ? 'light' : 'dark'];
    const F = (size, weight = 400) => fontString(FAMILY, roboto ? size * 1.07 : size, { weight });
    const title = String(s.title ?? '').replace(/\s+/g, ' ').trim() || 'Untitled video';
    const channel = String(s.channel ?? '').trim() || 'Channel';
    const emoji = await preloadEmojiFor(title, channel);
    const tw = W - 12 - 36 - 12 - 34;
    let lines = wrapRich(F(14.5, 500), 14.5, title, tw);
    if (lines.length > 2)
        lines = [lines[0], ellipsizeRich(F(14.5, 500), 14.5, lines.slice(1).join(' '), tw)];
    const th = (W * 9) / 16;
    const H = Math.ceil(th + 12 + lines.length * 19 + 20 + 18);
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);
    if (s.thumbnail)
        drawCoverImage(ctx, s.thumbnail, 0, 0, W, th, 0);
    else {
        ctx.fillStyle = pal.empty;
        ctx.fillRect(0, 0, W, th);
    }
    const progress = Math.max(0, Math.min(100, Math.round(Number(s.progress) || 0)));
    if (progress > 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.fillRect(0, th - 3, W, 3);
        ctx.fillStyle = '#ff0033';
        ctx.fillRect(0, th - 3, (W * progress) / 100, 3);
    }
    const duration = String(s.duration ?? '').trim();
    if (duration) {
        const bf = F(12, 500);
        const bw = measureRich(bf, 12, duration) + 8;
        const bx = W - 8 - bw;
        const by = th - 8 - 18 - (progress > 0 ? 3 : 0);
        fillRound(ctx, bx, by, bw, 18, 4, 'rgba(0,0,0,0.8)');
        drawRichText(ctx, duration, bx + 4, by + 13, { font: bf, size: 12, colour: '#ffffff' });
    }
    const by = th + 12;
    drawCircleImage(ctx, s.avatar ?? null, 12, by, 36, discOf(channel), [...channel][0] ?? '');
    lines.forEach((line, i) => drawRichText(ctx, line, 60, by + 15 + i * 19, { font: F(14.5, 500), size: 14.5, colour: pal.text, emoji }));
    const meta = [channel, s.views, s.uploaded].map((x) => String(x ?? '').trim()).filter(Boolean).join(' \u2022 ');
    drawRichText(ctx, ellipsizeRich(F(12, 400), 12, meta, tw), 60, by + 15 + lines.length * 19 + 2, { font: F(12, 400), size: 12, colour: pal.sub, emoji });
    if (s.menu !== false)
        drawKebab(ctx, W - 18, by + 10, pal.text);
    return toPng(canvas);
}
