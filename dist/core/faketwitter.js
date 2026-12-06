/**
 * Fake X / Twitter posts and profiles, used by `/generate fake-tweet` and `/generate fake-twitter-profile`.
 *
 * renderFakeTweet(s) → PNG Buffer
 *   view 'card'  just the post: picture, name, tick, @handle, text, optional image, time line, counts, icons.
 *   view 'page'  the whole page: "Post" bar, the post, the reply box, then replies (threads joined by a line).
 *
 * s: {
 *   view?: 'card' | 'page', theme?: 'light' | 'dim' | 'dark',
 *   author: { name, handle, avatar?: Image, verified?: 'blue' | 'gold' | 'grey' | false, square?: boolean },
 *   text: string, image?: Image,
 *   time?: string ("6:00 PM"), date?: string ("Apr 26, 2023"), source?: string ("Twitter for iPhone"), views?: string,
 *   retweets?: string, quotes?: string, likes?: string, bookmarks?: string, liked?: boolean, actions?: boolean,
 *   viewer?: Image (the picture in the reply box),
 *   replies?: [{ name, handle, avatar?, verified?, text, date?, replies?, retweets?, likes?, views?, thread?: boolean }],
 * }
 *
 * renderFakeTwitterProfile(s) → PNG Buffer
 * s: {
 *   theme?, name, handle, avatar?, banner?, verified?, square?, bio?, location?, link?, joined?, following, followers,
 *   posts?: string, follow?: 'follow' | 'following' | 'own', followsYou?: boolean, tab?: 'posts' | 'replies' | 'media' | 'likes',
 *   tweet?: { text, date, replies, retweets, likes, views, pinned?: boolean },
 * }
 *
 * X uses its own Chirp font; the bundled Inter stands in (Chirp is used if the host has it).
 */
import { canvasLib, drawCircleImage, drawCoverImage, fillRound, fontString, measure, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { drawRichText, ellipsizeRich, fillPath24, measureRich, preloadEmojiFor, seedOf, strokePath24, wrapRich } from './socialkit.js';
import { BADGE, CALENDAR, LINK, MAIL, PIN } from './socialicons.js';

const W = 600;
const SCALE = 2;
const PAD = 16;
const FAMILY = 'Chirp, "TwitterChirp", BountySans, "Noto Sans", Arial, sans-serif';
const F = (size, weight = 400) => fontString(FAMILY, size, { weight });
const BLUE = '#1d9bf0';
const PINK = '#f91880';

const PALETTE = {
    light: { bg: '#ffffff', text: '#0f1419', sub: '#536471', rule: '#eff3f4', border: '#cfd9de', hover: '#f7f9f9', button: '#0f1419', buttonText: '#ffffff' },
    dim: { bg: '#15202b', text: '#f7f9f9', sub: '#8b98a5', rule: '#38444d', border: '#38444d', hover: '#1e2732', button: '#eff3f4', buttonText: '#0f1419' },
    dark: { bg: '#000000', text: '#e7e9ea', sub: '#71767b', rule: '#2f3336', border: '#2f3336', hover: '#16181c', button: '#eff3f4', buttonText: '#0f1419' },
};
const AVATAR_COLOURS = ['#1d9bf0', '#7856ff', '#f91880', '#ff7a00', '#00ba7c', '#ffd400'];
const BADGE_COLOUR = { blue: BLUE, gold: '#e2b719', grey: '#829aab' };

/* X's own outline icons, as strokes on a 24 grid. */
const I_REPLY = 'M12 4.2c4.5 0 8.1 3.1 8.1 7 0 3.3-2.6 6-6.1 6.8l-4.3 2.9v-2.8c-3.3-.9-5.8-3.6-5.8-6.9 0-3.9 3.6-7 8.1-7z';
const I_RETWEET = 'M4.2 8l3.3-3.3L10.8 8M7.5 5v10.3a2 2 0 0 0 2 2h3.7M19.8 16l-3.3 3.3-3.3-3.3M16.5 19V8.7a2 2 0 0 0-2-2h-3.7';
const I_LIKE = 'M12 20.3l-1.3-1.2C6.2 15 3.6 12.700 3.600 9.700 3.600 7.400 5.400 5.600 7.700 5.600c1.600 0 3.100.800 4.300 2.300 1.200-1.500 2.700-2.300 4.300-2.300 2.300 0 4.100 1.800 4.100 4.100 0 3-2.600 5.300-7.100 9.400z';
const I_VIEWS = 'M5 20v-9M10 20V4.500M15 20v-7M20 20V8';
const I_BOOKMARK = 'M6.500 4.500h11v15.300L12 16l-5.500 3.800z';
const I_SHARE = 'M12 15.500V4.500M7.800 8.300L12 4.200l4.200 4.100M4.800 14.500v3.800a1.500 1.500 0 0 0 1.500 1.500h11.400a1.500 1.500 0 0 0 1.500-1.500v-3.800';
const I_BACK = 'M19.500 12H5M11 5.500L4.500 12 11 18.500';
const I_PIN_POST = 'M9 4h6l-.800 5.500 2.800 3v1.500H7V12.500l2.800-3zM12 14v6';

const paletteOf = (theme) => PALETTE[theme === 'dim' || theme === 'light' ? theme : theme === 'dark' ? 'dark' : 'light'];

/** "@x", "#tag" and links are blue, like the real thing. */
const BLUE_TOKEN = /((?:^|(?<=\s))[@#][\p{L}\p{N}_]{1,50}|https?:\/\/\S+|\b[\w-]+\.(?:com|net|org|gg|io|co|me|tv|ly|app|dev|xyz|rest)(?:\/\S*)?)/gu;

function drawTweetLine(ctx, line, x, baseline, { font, size, colour, emoji }) {
    let cx = x;
    for (const piece of line.split(BLUE_TOKEN)) {
        if (!piece)
            continue;
        BLUE_TOKEN.lastIndex = 0;
        const blue = BLUE_TOKEN.test(piece) && /^([@#]|https?:|[\w-]+\.)/.test(piece);
        BLUE_TOKEN.lastIndex = 0;
        cx += drawRichText(ctx, piece, cx, baseline, { font, size, colour: blue ? BLUE : colour, emoji });
    }
}

function avatarOf(ctx, person, x, y, size) {
    if (person.square) {
        ctx.save();
        roundRectPath(ctx, x, y, size, size, size * 0.16);
        ctx.clip();
        if (person.avatar)
            drawCoverImage(ctx, person.avatar, x, y, size, size, 0);
        else {
            ctx.fillStyle = AVATAR_COLOURS[seedOf(person.handle) % AVATAR_COLOURS.length];
            ctx.fillRect(x, y, size, size);
        }
        ctx.restore();
        return;
    }
    drawCircleImage(ctx, person.avatar, x, y, size, AVATAR_COLOURS[seedOf(person.handle) % AVATAR_COLOURS.length], (person.name || '?')[0].toUpperCase());
}

function badge(ctx, kind, x, cy, size) {
    if (!kind)
        return 0;
    fillPath24(ctx, BADGE, x + size / 2 + 2, cy, size, BADGE_COLOUR[kind] ?? BLUE);
    return size + 2;
}

/** Name + tick, cut to fit. Returns the x after it. */
function nameLine(ctx, person, x, baseline, maxW, pal, emoji, size = 15) {
    const font = F(size, 700);
    const tickW = person.verified ? size * 1.25 + 2 : 0;
    const name = ellipsizeRich(font, size, person.name, maxW - tickW);
    const w = drawRichText(ctx, name, x, baseline, { font, size, colour: pal.text, emoji });
    return x + w + badge(ctx, person.verified, x + w, baseline - size * 0.36, size * 1.25);
}

const stroke = (ctx, d, cx, cy, size, colour, width = 1.75) => strokePath24(ctx, d, cx, cy, size, colour, width * (24 / size));

function person(p) {
    const handle = String(p?.handle || p?.name || 'user').replace(/^@+/, '').replace(/\s+/g, '').slice(0, 30) || 'user';
    const verified = p?.verified === true ? 'blue' : ['blue', 'gold', 'grey'].includes(p?.verified) ? p.verified : false;
    return { name: String(p?.name || handle).slice(0, 50), handle, avatar: p?.avatar ?? null, verified, square: Boolean(p?.square) };
}

/** A row of counts under a reply / timeline post. */
function actionRow(ctx, x, y, width, counts, pal, { liked = false } = {}) {
    const items = [[I_REPLY, counts.replies], [I_RETWEET, counts.retweets], [I_LIKE, counts.likes, liked], [I_VIEWS, counts.views]];
    const gap = (width - 40) / 4;
    items.forEach(([d, n, on], i) => {
        const cx = x + 9 + i * gap;
        if (on) {
            ctx.save();
            fillPath24(ctx, `${I_LIKE}`, cx, y, 18.5, PINK);
            ctx.restore();
        }
        else {
            stroke(ctx, d, cx, y, 18.5, pal.sub, 1.55);
        }
        if (n)
            drawRichText(ctx, String(n), cx + 15, y + 4.6, { font: F(13), size: 13, colour: on ? PINK : pal.sub });
    });
    stroke(ctx, I_BOOKMARK, x + width - 34, y, 18.5, pal.sub, 1.55);
    stroke(ctx, I_SHARE, x + width - 9, y, 18.5, pal.sub, 1.55);
}

/** Lays one timeline-style post out (a reply, or the post on a profile). */
function measureRow(r, textW) {
    const lines = wrapRich(F(15), 15, r.text, textW);
    return { lines, height: 12 + 20 + lines.length * 20 + 12 + 20 + 12 + (r.pinned ? 20 : 0) };
}
function drawRow(ctx, r, y, pal, emoji, { threadTo = null } = {}) {
    const p = r.person;
    const x = PAD + 40 + 12;
    const textW = W - x - PAD;
    const { lines } = measureRow(r, textW);
    let top = y + 12;
    if (r.pinned) {
        stroke(ctx, I_PIN_POST, PAD + 31, top + 6, 14, pal.sub, 1.5);
        drawRichText(ctx, 'Pinned', x, top + 11, { font: F(13, 700), size: 13, colour: pal.sub });
        top += 20;
    }
    if (threadTo !== null) {
        ctx.fillStyle = pal.border;
        ctx.fillRect(PAD + 19, top + 44, 2, threadTo - (top + 44) - 4);
    }
    avatarOf(ctx, p, PAD, top, 40);
    const dots = W - PAD - 10;
    const meta = ` @${p.handle} · ${r.date}`;
    const after = nameLine(ctx, p, x, top + 15, textW - 30 - Math.min(measure(F(15), meta), 190), pal, emoji);
    drawRichText(ctx, ellipsizeRich(F(15), 15, meta, dots - 24 - after), after, top + 15, { font: F(15), size: 15, colour: pal.sub, emoji });
    for (const dx of [-7, 0, 7])
        dot(ctx, dots + dx - 2, top + 10, 1.5, pal.sub);
    lines.forEach((line, i) => drawTweetLine(ctx, line, x, top + 20 + 16 + i * 20, { font: F(15), size: 15, colour: pal.text, emoji }));
    actionRow(ctx, x, top + 20 + lines.length * 20 + 12 + 10, textW, r, pal);
}

function dot(ctx, cx, cy, r, colour) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
}
const rule = (ctx, y, pal, x = 0, w = W) => {
    ctx.fillStyle = pal.rule;
    ctx.fillRect(x, y, w, 1);
};

function replyOf(r, i) {
    return {
        person: person(r), text: String(r.text ?? '').slice(0, 500), date: String(r.date || ['2h', '1h', '45m', '32m', '12m', '5m'][i % 6]),
        replies: r.replies ?? '', retweets: r.retweets ?? '', likes: r.likes ?? '', views: r.views ?? '', thread: Boolean(r.thread), pinned: Boolean(r.pinned),
    };
}

/* ------------------------------------------------------------------ the post */

export async function renderFakeTweet(s) {
    await canvasLib();
    const pal = paletteOf(s.theme);
    const page = s.view === 'page';
    const author = person(s.author);
    const text = String(s.text ?? '').replace(/\\n/g, '\n').slice(0, 1000);
    const replies = page ? (s.replies ?? []).slice(0, 8).map(replyOf) : [];
    const emoji = await preloadEmojiFor(text, author.name, replies.map((r) => `${r.text} ${r.person.name}`));

    const big = !page && text.length <= 110 && !s.image && s.size !== 'small';
    const size = big ? 23 : 17;
    const lh = big ? 30 : 24;
    const textW = W - PAD * 2;
    const lines = text ? wrapRich(F(size), size, text, textW) : [];
    let imgH = 0;
    if (s.image)
        imgH = Math.max(160, Math.min(520, Math.round(textW * (s.image.height / s.image.width))));
    // The old look (with a source line) says Retweets; today's X says Reposts.
    const stats = [[s.retweets, s.source ? 'Retweets' : 'Reposts', s.source ? 'Retweet' : 'Repost'], [s.quotes, s.source ? 'Quote Tweets' : 'Quotes', s.source ? 'Quote Tweet' : 'Quote'], [s.likes, 'Likes', 'Like'], [s.bookmarks, 'Bookmarks', 'Bookmark']].filter(([n]) => n && String(n) !== '0');
    const showActions = s.actions !== false;

    const topBar = page ? 53 : 0;
    const head = 12 + 40;
    const body = (lines.length ? 12 + lines.length * lh : 4) + (imgH ? 12 + imgH : 0);
    const meta = 16 + 20 + 16;
    const statsH = stats.length ? 1 + 16 + 20 + 16 : 0;
    const actionsH = showActions ? 1 + 48 : 0;
    const composer = page ? 1 + 68 : 0;
    const rowSizes = replies.map((r) => measureRow(r, W - (PAD + 52) - PAD).height);
    const repliesH = rowSizes.reduce((n, h) => n + h + 1, 0);
    const H = topBar + head + body + meta + statsH + actionsH + composer + repliesH + (page ? 0 : 1);

    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);
    let y = 0;
    if (page) {
        stroke(ctx, I_BACK, PAD + 10, 26.5, 20, pal.text, 2);
        drawRichText(ctx, 'Post', PAD + 56, 33.5, { font: F(20, 700), size: 20, colour: pal.text });
        y = topBar;
    }
    // Header
    avatarOf(ctx, author, PAD, y + 12, 40);
    nameLine(ctx, author, PAD + 52, y + 12 + 16, W - PAD * 2 - 52 - 40, pal, emoji);
    drawRichText(ctx, ellipsizeRich(F(15), 15, `@${author.handle}`, W - PAD * 2 - 92), PAD + 52, y + 12 + 36, { font: F(15), size: 15, colour: pal.sub });
    for (const dx of [-7, 0, 7])
        dot(ctx, W - PAD - 10 + dx, y + 12 + 12, 1.6, pal.sub);
    y += head;
    if (lines.length) {
        y += 12;
        lines.forEach((line, i) => drawTweetLine(ctx, line, PAD, y + i * lh + size * 0.98, { font: F(size), size, colour: pal.text, emoji }));
        y += lines.length * lh;
    }
    else {
        y += 4;
    }
    if (imgH) {
        y += 12;
        drawCoverImage(ctx, s.image, PAD, y, textW, imgH, 16);
        roundRectPath(ctx, PAD + 0.5, y + 0.5, textW - 1, imgH - 1, 16);
        ctx.strokeStyle = pal.border;
        ctx.lineWidth = 1;
        ctx.stroke();
        y += imgH;
    }
    // "6:00 PM · Apr 26, 2023 · 7,695 Views"  (or the older "· Twitter for iPhone")
    y += 16;
    let mx = PAD;
    mx += drawRichText(ctx, [s.time, s.date].filter(Boolean).join(' · '), mx, y + 15, { font: F(15), size: 15, colour: pal.sub });
    if (s.source) {
        mx += drawRichText(ctx, ' · ', mx, y + 15, { font: F(15), size: 15, colour: pal.sub });
        drawRichText(ctx, String(s.source).slice(0, 40), mx, y + 15, { font: F(15), size: 15, colour: BLUE });
    }
    else if (s.views) {
        mx += drawRichText(ctx, ' · ', mx, y + 15, { font: F(15), size: 15, colour: pal.sub });
        mx += drawRichText(ctx, String(s.views), mx, y + 15, { font: F(15, 700), size: 15, colour: pal.text });
        drawRichText(ctx, ' Views', mx, y + 15, { font: F(15), size: 15, colour: pal.sub });
    }
    y += 20 + 16;
    if (stats.length) {
        rule(ctx, y, pal, PAD, W - PAD * 2);
        let sx = PAD;
        for (const [n, many, one] of stats) {
            sx += drawRichText(ctx, String(n), sx, y + 1 + 16 + 15, { font: F(15, 700), size: 15, colour: pal.text });
            sx += drawRichText(ctx, ` ${String(n) === '1' ? one : many}`, sx, y + 1 + 16 + 15, { font: F(15), size: 15, colour: pal.sub }) + 20;
        }
        y += statsH;
    }
    if (showActions) {
        rule(ctx, y, pal, PAD, W - PAD * 2);
        const icons = [I_REPLY, I_RETWEET, I_LIKE, I_BOOKMARK, I_SHARE];
        const span = W - PAD * 2 - 80;
        icons.forEach((d, i) => {
            const cx = PAD + 40 + (span / (icons.length - 1)) * i;
            if (d === I_LIKE && s.liked)
                fillPath24(ctx, I_LIKE, cx, y + 25, 22.5, PINK);
            else
                stroke(ctx, d, cx, y + 25, 22.5, pal.sub, 1.7);
        });
        y += actionsH;
    }
    if (page) {
        rule(ctx, y, pal);
        drawCircleImage(ctx, s.viewer ?? null, PAD, y + 1 + 14, 40, '#7856ff', 'Y');
        drawRichText(ctx, 'Post your reply', PAD + 52, y + 1 + 41, { font: F(20), size: 20, colour: pal.sub });
        ctx.save();
        ctx.globalAlpha = 0.5;
        fillRound(ctx, W - PAD - 78, y + 1 + 16, 78, 36, 18, BLUE);
        ctx.restore();
        drawRichText(ctx, 'Reply', W - PAD - 39, y + 1 + 39.5, { font: F(15, 700), size: 15, colour: '#ffffff', align: 'center' });
        y += composer;
        replies.forEach((r, i) => {
            if (i === 0 || !replies[i - 1].thread)
                rule(ctx, y, pal);
            const next = y + 1 + rowSizes[i];
            drawRow(ctx, r, y + 1, pal, emoji, { threadTo: r.thread && replies[i + 1] ? next + 1 + 12 : null });
            y = next;
        });
    }
    else {
        rule(ctx, H - 1, pal);
    }
    return toPng(canvas);
}

/* --------------------------------------------------------------- the profile */

export async function renderFakeTwitterProfile(s) {
    await canvasLib();
    const pal = paletteOf(s.theme);
    const p = person(s);
    const bio = String(s.bio ?? '').replace(/\\n/g, '\n').slice(0, 320);
    const tweet = s.tweet?.text ? replyOf({ ...s.tweet, name: p.name, handle: p.handle, avatar: p.avatar, verified: p.verified, square: p.square }, 0) : null;
    const emoji = await preloadEmojiFor(p.name, bio, s.location ?? '', tweet?.text ?? '');
    const bioLines = bio ? wrapRich(F(15), 15, bio, W - PAD * 2) : [];
    const metaBits = [s.location ? [PIN, String(s.location).slice(0, 30), pal.sub] : null, s.link ? [LINK, String(s.link).replace(/^https?:\/\//, '').slice(0, 40), BLUE] : null, [CALENDAR, `Joined ${s.joined || 'March 2020'}`, pal.sub]].filter(Boolean);

    const TOP = 53;
    const BANNER = 200;
    const tweetH = tweet ? measureRow(tweet, W - (PAD + 52) - PAD).height + 1 : 0;
    const infoTop = TOP + BANNER + 67 + 12;
    const H = infoTop + 26 + 20 + (bioLines.length ? 12 + bioLines.length * 20 : 0) + 12 + 20 + 12 + 20 + 16 + 53 + 1 + tweetH;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    // Top bar
    stroke(ctx, I_BACK, PAD + 10, 26.5, 20, pal.text, 2);
    nameLine(ctx, p, PAD + 56, 24, W - 140, pal, emoji, 20);
    drawRichText(ctx, `${s.posts || '1,204'} posts`, PAD + 56, 43, { font: F(13), size: 13, colour: pal.sub });

    // Banner + picture
    if (s.banner)
        drawCoverImage(ctx, s.banner, 0, TOP, W, BANNER, 0);
    else {
        ctx.fillStyle = s.theme === 'light' || !s.theme ? '#cfd9de' : '#333639';
        ctx.fillRect(0, TOP, W, BANNER);
    }
    const ay = TOP + BANNER - 67;
    if (p.square)
        fillRound(ctx, PAD - 4, ay - 4, 142, 142, 26, pal.bg);
    else
        dot(ctx, PAD + 67, ay + 67, 71, pal.bg);
    avatarOf(ctx, p, PAD, ay, 134);

    // Buttons
    const by = TOP + BANNER + 12;
    const follow = s.follow ?? 'follow';
    const label = follow === 'own' ? 'Edit profile' : follow === 'following' ? 'Following' : 'Follow';
    const bw = Math.round(measure(F(15, 700), label)) + 34;
    const bx = W - PAD - bw;
    if (follow === 'follow') {
        fillRound(ctx, bx, by, bw, 36, 18, pal.button);
        drawRichText(ctx, label, bx + bw / 2, by + 23.5, { font: F(15, 700), size: 15, colour: pal.buttonText, align: 'center' });
    }
    else {
        roundRectPath(ctx, bx + 0.5, by + 0.5, bw - 1, 35, 18);
        ctx.strokeStyle = pal.border;
        ctx.lineWidth = 1;
        ctx.stroke();
        drawRichText(ctx, label, bx + bw / 2, by + 23.5, { font: F(15, 700), size: 15, colour: pal.text, align: 'center' });
    }
    if (follow !== 'own') {
        [[MAIL, 1], [null, 2]].forEach(([icon, n]) => {
            const cx = bx - n * 44 + 18;
            ctx.beginPath();
            ctx.arc(cx, by + 18, 17.5, 0, Math.PI * 2);
            ctx.strokeStyle = pal.border;
            ctx.lineWidth = 1;
            ctx.stroke();
            if (icon)
                fillPath24(ctx, icon, cx, by + 18, 19, pal.text);
            else
                for (const dx of [-5.5, 0, 5.5])
                    dot(ctx, cx + dx, by + 18, 1.7, pal.text);
        });
    }

    // Name, handle, bio
    let y = infoTop;
    nameLine(ctx, p, PAD, y + 20, W - PAD * 2, pal, emoji, 20);
    y += 26;
    let hx = PAD + drawRichText(ctx, `@${p.handle}`, PAD, y + 15, { font: F(15), size: 15, colour: pal.sub });
    if (s.followsYou) {
        const tw = measure(F(11, 500), 'Follows you') + 10;
        fillRound(ctx, hx + 6, y + 2, tw, 17, 4, pal.hover === '#f7f9f9' ? '#eff3f4' : pal.rule);
        drawRichText(ctx, 'Follows you', hx + 11, y + 14.5, { font: F(11, 500), size: 11, colour: pal.sub });
        hx += tw;
    }
    y += 20;
    if (bioLines.length) {
        y += 12;
        bioLines.forEach((line, i) => drawTweetLine(ctx, line, PAD, y + 15 + i * 20, { font: F(15), size: 15, colour: pal.text, emoji }));
        y += bioLines.length * 20;
    }
    y += 12;
    let mx = PAD;
    for (const [icon, text, colour] of metaBits) {
        fillPath24(ctx, icon, mx + 9, y + 10, 18.5, pal.sub);
        mx += 23;
        mx += drawRichText(ctx, text, mx, y + 15, { font: F(15), size: 15, colour, emoji }) + 12;
    }
    y += 20 + 12;
    let fx = PAD;
    for (const [n, word] of [[s.following || '128', 'Following'], [s.followers || '12.4K', 'Followers']]) {
        fx += drawRichText(ctx, String(n), fx, y + 15, { font: F(14, 700), size: 14, colour: pal.text });
        fx += drawRichText(ctx, ` ${word}`, fx, y + 15, { font: F(14), size: 14, colour: pal.sub }) + 20;
    }
    y += 20 + 16;

    // Tabs
    const tabs = [['posts', 'Posts'], ['replies', 'Replies'], ['highlights', 'Highlights'], ['media', 'Media'], ['likes', 'Likes']];
    const active = tabs.some(([k]) => k === s.tab) ? s.tab : 'posts';
    const tw = W / tabs.length;
    tabs.forEach(([key, text], i) => {
        const on = key === active;
        const cx = tw * i + tw / 2;
        drawRichText(ctx, text, cx, y + 32, { font: F(15, on ? 700 : 500), size: 15, colour: on ? pal.text : pal.sub, align: 'center' });
        if (on) {
            const uw = measure(F(15, 700), text);
            fillRound(ctx, cx - uw / 2, y + 49, uw, 4, 2, BLUE);
        }
    });
    y += 53;
    rule(ctx, y, pal);
    if (tweet)
        drawRow(ctx, tweet, y + 1, pal, emoji);
    return toPng(canvas);
}

export const measureTweetText = measureRich;
