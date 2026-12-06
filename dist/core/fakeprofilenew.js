/**
 * The newer Discord profile layouts for `/generate fake-profile`:
 *
 *   'popout'  the compact card that opens when you click someone: avatar (with its decoration), status badge,
 *             name, username and badges, the mutual friends / servers line, a bio, and the "Message @name" box.
 *   'full'    the large profile view: left column with avatar, status bubble, name, buttons, Member Since,
 *             Connections and Note; right pane with the Activity / Mutual Friends / Mutual Servers tabs.
 *
 * Sizes and colours were measured from real screenshots (popout 304 wide, full profile 950 wide). The same
 * profile object as renderFakeProfile (see fakeprofile.js) is used, plus:
 *   layout?: 'popout' | 'full', connections?: [{ type, name }], mutualAvatar?: Image
 *
 * renderProfileNew(profile) → PNG Buffer
 */
import {
    DISPLAY_FONTS, canvasLib, path2D, drawPersonGlyph, drawCircleImage, drawCoverImage, drawRich, ellipsize, fillRound, fontString,
    layoutRich, measure, newCanvas, parseBlocks, preloadEmoji, roundRectPath, themeOf, toPng,
} from './canvaskit.js';
import { drawArrow, drawConnectionIcon } from './fakeconnections.js';
import { drawStyledName, linearGradient, nameFont } from './namestyle.js';
import { renderProfileScreen } from './fakeprofilesheets.js';

const PALETTES = {
    // Discord's regular dark theme (the full profile on a normal dark client).
    dark: {
        dark: true, card: '#1a1a1e', leftCard: '#232328', border: '#2c2c31', control: '#2e2e34', controlLine: '#35353b', input: '#2b2b31', pill: '#18181b',
        bubble: '#2b2b31', bubbleLine: '#45454c', text: '#f2f3f5', body: '#dbdee1', muted: '#a0a1a5', placeholder: '#949ba4',
        addBg: '#5865f2', addText: '#ffffff', icon: '#ffffff', rule: '#2c2c31', tab: '#f9f9f9', tabOff: '#b5bac1', panel: '#232328', popout: '#111214',
    },
    // Pure black, as on an AMOLED client.
    amoled: {
        dark: true, card: '#000000', border: '#27272b', control: '#141414', controlLine: '#1c1c1c', input: '#1f1f1f', pill: '#121213',
        bubble: '#212225', bubbleLine: '#3c3d41', text: '#f2f3f5', body: '#dbdee1', muted: '#a0a1a5', placeholder: '#949ba4',
        addBg: '#555555', addText: '#ffffff', icon: '#ffffff', rule: '#0c0c0c', tab: '#f9f9f9', tabOff: '#dbdee1', panel: '#101010', popout: '#000000',
    },
    light: {
        dark: false, card: '#ffffff', leftCard: '#f2f3f5', border: '#e3e5e8', control: '#e3e5e8', controlLine: '#d4d7dc', input: '#ebedef', pill: '#f2f3f5',
        bubble: '#f2f3f5', bubbleLine: '#d4d7dc', text: '#060607', body: '#313338', muted: '#5c5e66', placeholder: '#5c5e66',
        addBg: '#5865f2', addText: '#ffffff', icon: '#060607', rule: '#e3e5e8', tab: '#060607', tabOff: '#4e5058', panel: '#f2f3f5', popout: '#ffffff',
    },
};

/** The palette for a profile: Light, AMOLED or the regular Dark; text flips if a profile gradient is bright. */
function paletteOf(p, withGradient = true) {
    let pal = p.theme === 'light' ? PALETTES.light : p.amoled ? PALETTES.amoled : PALETTES.dark;
    const g = withGradient ? p.profileGradient?.colours : null;
    if (g?.length) {
        const lum = g.reduce((a, c) => a + luminance(c), 0) / g.length;
        const bright = lum > 0.55;
        pal = bright
            ? { ...pal, dark: false, text: '#060607', body: '#1f2024', muted: '#3b3d43', placeholder: '#4e5058', icon: '#060607', tab: '#060607', tabOff: '#313338', pill: 'rgba(255,255,255,0.45)', control: 'rgba(255,255,255,0.45)', controlLine: 'rgba(0,0,0,0.12)', input: 'rgba(255,255,255,0.45)', bubble: 'rgba(255,255,255,0.6)', bubbleLine: 'rgba(0,0,0,0.15)', panel: 'rgba(255,255,255,0.35)', rule: 'rgba(0,0,0,0.12)' }
            : { ...pal, dark: true, text: '#ffffff', body: '#eceef1', muted: '#d0d3d8', pill: 'rgba(0,0,0,0.32)', control: 'rgba(0,0,0,0.30)', controlLine: 'rgba(255,255,255,0.10)', input: 'rgba(0,0,0,0.30)', bubble: 'rgba(0,0,0,0.38)', bubbleLine: 'rgba(255,255,255,0.14)', panel: 'rgba(0,0,0,0.26)', rule: 'rgba(255,255,255,0.12)' };
    }
    return pal;
}

function luminance(hex) {
    const n = parseInt(String(hex).slice(1, 7), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** Paints a profile gradient (or flat colour) over a rectangle. */
function paintGradient(ctx, spec, x, y, w, h) {
    ctx.fillStyle = linearGradient(ctx, spec.colours, x, y, w, h, spec.angle ?? 160);
    ctx.fillRect(x, y, w, h);
}

/** The banner: a picture, a gradient, or one colour. Returns false when the profile has none. */
function paintBanner(ctx, p, x, y, w, h) {
    if (p.banner)
        drawCoverImage(ctx, p.banner, x, y, w, h, 0);
    else if (p.bannerGradient)
        paintGradient(ctx, p.bannerGradient, x, y, w, h);
    else if (p.bannerColour) {
        ctx.fillStyle = p.bannerColour;
        ctx.fillRect(x, y, w, h);
    }
}
const hasBannerOf = (p) => Boolean(p.banner || p.bannerGradient || p.bannerColour);

/** What the empty Activity pane says, by status (Discord varies it). */
const EMPTY_ACTIVITY = {
    online: ['just chilling', 'Nothing going on right now...ask them what they are up to'],
    idle: ['touching grass', 'They must be touching grass...ask them what that\u2019s like'],
    dnd: ['busy', 'They\u2019re locked in right now...maybe leave them be'],
    offline: ['stealth', 'They\u2019re in stealth mode \u{1F977} ask them about their ninja training techniques'],
};

const STATUS_COLOURS = { online: '#23a55a', idle: '#ffc04e', dnd: '#da3e44', offline: '#80848e' };

/* ------------------------------------------------------------- small pieces */

function circle(ctx, cx, cy, r, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
}

/** The status badge at the avatar's corner: a ring in the card colour around the icon. */
function drawStatus(ctx, cx, cy, r, status, ring, mobile) {
    circle(ctx, cx, cy, r + 4, ring);
    const colour = STATUS_COLOURS[status] ?? STATUS_COLOURS.offline;
    if (mobile) {
        roundRectPath(ctx, cx - r * 0.62, cy - r * 1.05, r * 1.24, r * 2.1, r * 0.3);
        ctx.fillStyle = colour;
        ctx.fill();
        roundRectPath(ctx, cx - r * 0.44, cy - r * 0.72, r * 0.88, r * 1.3, r * 0.1);
        ctx.fillStyle = ring;
        ctx.fill();
        return;
    }
    circle(ctx, cx, cy, r, colour);
    if (status === 'idle') {
        circle(ctx, cx - r * 0.38, cy - r * 0.38, r * 0.62, ring);
    }
    else if (status === 'dnd') {
        roundRectPath(ctx, cx - r * 0.7, cy - r * 0.22, r * 1.4, r * 0.44, r * 0.22);
        ctx.fillStyle = ring;
        ctx.fill();
    }
    else if (status === 'offline') {
        circle(ctx, cx, cy, r * 0.55, ring);
    }
}

/** The add friend / friends glyph (shared with the other generators). `size` is the side of its box. */
const iconPerson = (ctx, cx, cy, colour, extra = 'plus', size = 20) => drawPersonGlyph(ctx, cx, cy, size, colour, extra);

function iconBubble(ctx, cx, cy, colour) {
    ctx.save();
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.ellipse(cx, cy - 0.5, 6.6, 5.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy + 2);
    ctx.lineTo(cx - 6.6, cy + 6.6);
    ctx.lineTo(cx - 2, cy + 4.2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

function iconDots(ctx, cx, cy, colour) {
    for (const dx of [-5.5, 0, 5.5])
        circle(ctx, cx + dx, cy, 1.8, colour);
}

function iconSmile(ctx, cx, cy, fill, ink) {
    circle(ctx, cx, cy, 7.6, fill);
    circle(ctx, cx - 2.7, cy - 1.8, 1.2, ink);
    circle(ctx, cx + 2.7, cy - 1.8, 1.2, ink);
    ctx.save();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy + 0.4, 3.9, 0.35, Math.PI - 0.35);
    ctx.stroke();
    ctx.restore();
}

function iconClose(ctx, cx, cy, colour, size = 5) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - size, cy - size);
    ctx.lineTo(cx + size, cy + size);
    ctx.moveTo(cx + size, cy - size);
    ctx.lineTo(cx - size, cy + size);
    ctx.stroke();
    ctx.restore();
}

/** Pastel for stand-in circles (a mutual friend's avatar when none was supplied). */
function pastel(seed) {
    let h = 7;
    for (const ch of String(seed))
        h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `hsl(${h} 50% 50%)`;
}

/** The badges, in a pill. Returns its width. */
function drawBadgePill(ctx, pal, badges, x, cy, icon, { max = 0, family = null } = {}) {
    // Discord's phone app shows six badges, then "+N" for the rest (MrSavage: 6 icons and "+4").
    const extra = max && badges.length > max ? badges.length - max : 0;
    const shown = badges.slice(0, extra ? max : 8);
    const gap = 4;
    const moreFont = family ? fontString(family, icon * 0.95, { weight: 500 }) : null;
    const moreW = extra && moreFont ? measure(moreFont, `+${extra}`) + gap + 2 : 0;
    const w = shown.length * icon + (shown.length - 1) * gap + 10 + moreW;
    const h = max ? 26 : 24;
    fillRound(ctx, x, cy - h / 2, w, h, 8, pal.pill);
    shown.forEach((b, i) => {
        const bx = x + 5 + i * (icon + gap);
        if (b.img) {
            ctx.drawImage(b.img, bx, cy - icon / 2, icon, icon);
        }
        else {
            circle(ctx, bx + icon / 2, cy, icon / 2 - 1, b.colour ?? '#5865f2');
        }
    });
    if (moreW) {
        ctx.font = moreFont;
        ctx.fillStyle = pal.text;
        ctx.textBaseline = 'middle';
        ctx.fillText(`+${extra}`, x + 5 + shown.length * (icon + gap) + 1, cy + 0.5);
        ctx.textBaseline = 'alphabetic';
    }
    return w;
}

/** APP and server tags after the name. Returns the width used. */
function drawTags(ctx, pal, p, x, baseline, family) {
    let used = 0;
    if (p.appTag) {
        const verified = p.appTag === 'verified';
        const f = fontString(family, 10, { weight: 700 });
        const tw = measure(f, 'APP');
        const w = tw + 9 + (verified ? 12 : 0);
        fillRound(ctx, x, baseline - 14, w, 15, 4, '#5865f2');
        let tx = x + 4.5;
        if (verified) {
            ctx.save();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(tx + 1, baseline - 6.4);
            ctx.lineTo(tx + 3.6, baseline - 3.8);
            ctx.lineTo(tx + 8.6, baseline - 9.4);
            ctx.stroke();
            ctx.restore();
            tx += 12;
        }
        ctx.font = f;
        ctx.fillStyle = '#ffffff';
        ctx.fillText('APP', tx, baseline - 3);
        used += w + 6;
    }
    if (p.clanTag) {
        const f = fontString(family, 12, { weight: 700 });
        const badge = p.clanTag.badge ? 12 : 0;
        const w = measure(f, p.clanTag.tag) + 11 + (badge ? badge + 3 : 0);
        fillRound(ctx, x + used, baseline - 15, w, 18, 5, pal.pill);
        let tx = x + used + 5.5;
        if (p.clanTag.badge) {
            ctx.drawImage(p.clanTag.badge, tx, baseline - 12.5, badge, badge);
            tx += badge + 3;
        }
        ctx.font = f;
        ctx.fillStyle = pal.body;
        ctx.fillText(p.clanTag.tag, tx, baseline - 2);
        used += w + 6;
    }
    return used;
}

/**
 * The status as Discord shows it beside the avatar: a thought bubble for text, and a small round bubble for a
 * lone emoji. Returns what is needed to draw it.
 */
async function statusBubble(text, family, size) {
    const blocks = parseBlocks(text, { markdown: true });
    await preloadEmoji(blocks);
    const runs = blocks.length === 1 ? blocks[0].runs : null;
    if (runs?.length === 1 && runs[0].type === 'emoji' && runs[0].img)
        return { emoji: runs[0].img };
    return { blocks, family, size };
}

function drawThoughtBubble(ctx, pal, x, y, w, h) {
    // Two little circles trail from the top-left corner, like a thought.
    for (const [bx, by, br] of [[x + 2, y - 10, 5], [x + 16, y - 1, 9]]) {
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fillStyle = pal.bubble;
        ctx.fill();
        ctx.strokeStyle = pal.bubbleLine;
        ctx.lineWidth = 1.5;
        ctx.stroke();
    }
    fillRound(ctx, x, y, w, h, h / 2, pal.bubble, pal.bubbleLine);
    // Hide the pill's outline where the bump joins it.
    circle(ctx, x + 16, y + 1, 8, pal.bubble);
}

/** Draws the status bubble beside the avatar. `x`, `y`: top-left of the pill; maxW: the room it has. */
function placeBubble(ctx, pal, bubble, x, y, maxW, fillWhenWrapped = false) {
    if (bubble.emoji) {
        const d = 26;
        circle(ctx, x + 2, y - 8, 4, pal.bubbleLine);
        ctx.fillStyle = pal.bubble;
        fillRound(ctx, x - d / 2, y, d, d, d / 2, pal.bubble, pal.bubbleLine);
        ctx.drawImage(bubble.emoji, x - 8.5, y + 4.5, 17, 17);
        return;
    }
    const layout = layoutRich(bubble.blocks, {
        family: bubble.family, theme: themeOf(pal.dark ? 'dark' : 'light'), width: maxW - 26, size: bubble.size, lineHeight: 18,
        color: pal.text, jumbo: false,
    });
    const wrapped = fillWhenWrapped && layout.height > 28;
    const w = wrapped ? maxW : Math.min(maxW, Math.ceil(layout.width) + 26);
    const h = Math.max(35, layout.height + 17);
    drawThoughtBubble(ctx, pal, x, y, w, h);
    drawRich(ctx, layout, x + 13, y + (h - layout.height) / 2);
}

function activityLines(g) {
    return [g.party, g.time, g.streak].filter(Boolean);
}

/* ---------------------------------------------------------- shared helpers */

/** Colour of a gradient at 0..1 down the card, for the ring around an avatar or status. */
function sampleSpec(spec, t) {
    const list = spec.colours;
    if (list.length === 1)
        return list[0];
    const x = Math.min(0.9999, Math.max(0, t)) * (list.length - 1);
    const i = Math.floor(x);
    const f = x - i;
    const a = parseInt(list[i].slice(1), 16);
    const b = parseInt(list[i + 1].slice(1), 16);
    const mix = (sh) => Math.round(((a >> sh) & 255) * (1 - f) + ((b >> sh) & 255) * f);
    return `rgb(${mix(16)},${mix(8)},${mix(0)})`;
}

/** The colour already painted at a point (in drawing units): what a cut-out there shows through. */
function pixelAt(ctx, x, y) {
    try {
        const m = ctx.getTransform();
        const d = ctx.getImageData(Math.round(x * m.a + m.e), Math.round(y * m.d + m.f), 1, 1).data;
        return d[3] > 250 ? `rgb(${d[0]},${d[1]},${d[2]})` : null;
    }
    catch {
        return null;
    }
}

/**
 * The ring around an avatar on a gradient card: the card itself, repainted inside a circle, so the ring carries
 * the gradient exactly as it is behind it (one flat colour shows up as a disc on a slanted gradient).
 */
function gradientRing(ctx, spec, cx, cy, r, x, y, w, h) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    paintGradient(ctx, spec, x, y, w, h);
    ctx.restore();
}

/** Centres every line of a laid-out block inside the block's width (layouts are left-aligned as built). */
function centreLines(layout, width) {
    const lines = new Map();
    for (const it of layout.items) {
        if (it.kind !== 'text' && it.kind !== 'emoji')
            continue;
        const line = lines.get(it.top) ?? { items: [], right: 0 };
        line.items.push(it);
        line.right = Math.max(line.right, it.x + (it.w ?? 0));
        lines.set(it.top, line);
    }
    for (const line of lines.values()) {
        const dx = (width - line.right) / 2;
        for (const it of line.items)
            it.x += dx;
    }
    return layout;
}

/** Up to three overlapping avatars, like the mutual friends strip. Returns its width. */
function drawMutualAvatars(ctx, avatars, x, y, size, ring, seed) {
    const list = avatars.length ? avatars.slice(0, 3) : [null];
    const step = size * 0.62;
    list.forEach((img, i) => {
        const ax = x + i * step;
        circle(ctx, ax + size / 2, y + size / 2, size / 2 + (list.length > 1 ? 1.5 : 0), ring);
        drawCircleImage(ctx, img ?? null, ax, y, size, pastel(`${seed}${i}`), '');
    });
    return size + (list.length - 1) * step;
}

const plural = (n, one, many) => `${n} Mutual ${String(n) === '1' ? one : many}`;
const nameFontOf = (p, family, size) => nameFont(p.nameStyle ?? null, size, { family, weight: 700 });

/** Draws the (styled) name, cut to `maxW`. Returns { width, text }. */
function drawName(ctx, p, pal, family, x, baseline, size, maxW) {
    const font = nameFontOf(p, family, size);
    const text = ellipsize(font, p.name, maxW);
    const width = drawStyledName(ctx, text, x, baseline, { size, style: p.nameStyle ?? null, fallback: pal.text, family, weight: 700 });
    return { width, text };
}

/** The little "Message @name" / emoji icons are drawn above; this fills the card background. */
function paintCard(ctx, p, pal, x, y, w, h, radius, base) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, radius);
    ctx.clip();
    ctx.fillStyle = base;
    ctx.fillRect(x, y, w, h);
    if (p.profileGradient)
        paintGradient(ctx, p.profileGradient, x, y, w, h);
    ctx.restore();
}

/* ------------------------------------------------------------------ popout */

async function renderPopout(p) {
    await canvasLib();
    const pal = { ...paletteOf(p) };
    pal.card = p.profileGradient ? 'transparent' : pal.popout;
    const family = DISPLAY_FONTS.default.family;
    const F = (size, weight = 400, italic = false) => fontString(family, size, { weight, italic });
    const W = 304;
    const AV = 80;
    const AX = 16;
    const BANNER = 105;
    const AY = BANNER - 45;
    const mini = Boolean(p.minimized);
    const avatars = p.mutualAvatars?.length ? p.mutualAvatars : (p.mutualAvatar ? [p.mutualAvatar] : []);

    const bio = !mini && p.bio ? parseBlocks(p.bio, { markdown: true }) : null;
    const bubble = p.customStatus ? await statusBubble(p.customStatus, family, 12.5) : null;
    if (bio)
        await preloadEmoji(bio);
    const bioL = bio ? layoutRich(bio, { family, theme: themeOf(pal.dark ? 'dark' : 'light'), width: W - 34, size: 13, lineHeight: 19, color: pal.text }) : null;

    let y = 198;
    const mutual = !mini && (p.mutualFriends || p.mutualServers);
    let mutualTop = 0;
    if (mutual) {
        y += 17;
        mutualTop = y;
        y += 16;
    }
    let bioTop = 0;
    if (bioL) {
        y += mutual ? 15 : 17;
        bioTop = y;
        y += bioL.height;
    }
    const game = !mini && p.playing?.name ? p.playing : null;
    let gameTop = 0;
    if (game) {
        y += 14;
        gameTop = y;
        y += 64;
    }
    let inputTop = 0;
    if (!mini) {
        y += 16;
        inputTop = y;
        y += 44;
    }
    const H = Math.ceil(y + (mini ? 18 : 15));
    const ringAt = (yy) => (p.profileGradient ? sampleSpec(p.profileGradient, yy / H) : pal.popout);

    const { canvas, ctx } = await newCanvas(W, H, 2);
    paintCard(ctx, p, pal, 0, 0, W, H, 8, pal.popout);
    const hasBanner = hasBannerOf(p);
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 8);
    ctx.clip();
    if (hasBanner)
        paintBanner(ctx, p, 0, 0, W, BANNER);
    else if (!p.profileGradient) {
        ctx.fillStyle = pal.dark ? '#040404' : '#f2f3f5';
        ctx.fillRect(0, BANNER, W, 1);
    }
    ctx.restore();
    roundRectPath(ctx, 0.5, 0.5, W - 1, H - 1, 8);
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Top-right round buttons.
    for (const [cx, kind] of [[234.5, p.friend || p.added ? 'check' : 'plus'], [274.5, 'dots']]) {
        circle(ctx, cx, 22.5, 16, hasBanner ? 'rgba(0,0,0,0.45)' : ringAt(22));
        ctx.strokeStyle = hasBanner ? 'rgba(255,255,255,0.08)' : pal.controlLine;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(cx, 22.5, 15.5, 0, Math.PI * 2);
        ctx.stroke();
        const ink = hasBanner ? '#ffffff' : pal.icon;
        if (kind === 'dots')
            iconDots(ctx, cx, 22.5, ink);
        else
            iconPerson(ctx, cx, 22.5, ink, kind, 18);
    }

    // Avatar, its decoration and the status badge.
    if (hasBanner && p.profileGradient)
        gradientRing(ctx, p.profileGradient, AX + AV / 2, AY + AV / 2, AV / 2 + 5, 0, 0, W, H);
    else if (hasBanner)
        circle(ctx, AX + AV / 2, AY + AV / 2, AV / 2 + 5, ringAt(AY + AV / 2));
    // The status badge's ring is a cut-out: on a gradient it takes the colour that is really behind it.
    const statusRing = (p.profileGradient ? pixelAt(ctx, AX + AV / 2 + 27, AY + AV / 2 + 28) : null) ?? ringAt(AY + AV / 2 + 28);
    drawCircleImage(ctx, p.avatar ?? null, AX, AY, AV, '#5865f2', p.name);
    if (p.decoration)
        ctx.drawImage(p.decoration, AX - AV * 0.1, AY - AV * 0.1, AV * 1.2, AV * 1.2);
    drawStatus(ctx, AX + AV / 2 + 27, AY + AV / 2 + 28, 8, p.status ?? 'online', statusRing, p.platform === 'mobile');
    if (bubble) {
        if (bubble.emoji)
            placeBubble(ctx, pal, bubble, AX + 8, AY + AV - 26, 0);
        else
            placeBubble(ctx, pal, bubble, AX + AV + 20, AY + 32, W - (AX + AV + 20) - 16);
    }

    // Names.
    ctx.textBaseline = 'alphabetic';
    const nm = drawName(ctx, p, pal, family, 17, 169, 19, W - 34 - 90);
    drawTags(ctx, pal, p, 17 + nm.width + 8, 169, family);
    const sub = p.pronouns ? `${p.username} • ${p.pronouns}` : p.username;
    const subFont = F(13, 400);
    const subText = ellipsize(subFont, sub, p.badges?.length ? 150 : W - 34);
    ctx.font = subFont;
    ctx.fillStyle = pal.body;
    ctx.fillText(subText, 17, 191);
    if (p.badges?.length)
        drawBadgePill(ctx, pal, p.badges, 17 + measure(subFont, subText) + 9, 186.5, 16);

    if (mutual) {
        const cy = mutualTop + 8;
        const f = F(12, 500);
        const usedW = p.mutualFriends ? drawMutualAvatars(ctx, avatars, 17, mutualTop, 16, ringAt(mutualTop), p.name) : 0;
        let x = p.mutualFriends ? 17 + usedW + 5 : 17;
        ctx.font = f;
        ctx.fillStyle = pal.muted;
        const parts = [];
        if (p.mutualFriends)
            parts.push(plural(p.mutualFriends, 'Friend', 'Friends'));
        if (p.mutualServers)
            parts.push(plural(p.mutualServers, 'Server', 'Servers'));
        parts.forEach((t, i) => {
            if (i) {
                circle(ctx, x + 9, cy, 1.8, pal.muted);
                x += 18;
            }
            ctx.fillText(t, x, cy + 4.6);
            x += measure(f, t);
        });
    }
    if (bioL)
        drawRich(ctx, bioL, 17, bioTop);

    if (game) {
        fillRound(ctx, 17, gameTop, 268, 64, 8, pal.panel, pal.controlLine);
        if (game.icon)
            drawCoverImage(ctx, game.icon, 29, gameTop + 12, 40, 40, 8);
        else
            fillRound(ctx, 29, gameTop + 12, 40, 40, 8, pastel(game.name));
        const lines = activityLines(game);
        ctx.font = F(14, 700);
        ctx.fillStyle = pal.text;
        ctx.fillText(ellipsize(F(14, 700), game.name, 190), 81, gameTop + (lines.length ? 29 : 37));
        ctx.font = F(12, 400);
        ctx.fillStyle = pal.muted;
        if (lines.length)
            ctx.fillText(ellipsize(F(12, 400), lines.join(' • '), 190), 81, gameTop + 47);
    }

    if (!mini) {
        fillRound(ctx, 17, inputTop, 268, 44, 8, pal.input);
        ctx.font = F(13, 400);
        ctx.fillStyle = pal.placeholder;
        ctx.fillText(ellipsize(F(13, 400), `Message @${p.name}`, 200), 36, inputTop + 27);
        ctx.fillStyle = pal.text;
        ctx.fillRect(32, inputTop + 12, 2, 20);
        iconSmile(ctx, 257, inputTop + 22, pal.dark ? '#b5bac1' : '#80848e', pal.input);
    }
    return toPng(canvas);
}

/* -------------------------------------------------------------- full profile */

/** One row of the Mutual Friends / Mutual Servers panes. */
function drawListRow(ctx, pal, F, x, y, w, img, title, subtitle, round, seed) {
    fillRound(ctx, x, y, w, 56, 8, pal.panel);
    if (round)
        drawCircleImage(ctx, img ?? null, x + 12, y + 8, 40, pastel(seed), title);
    else if (img)
        drawCoverImage(ctx, img, x + 12, y + 8, 40, 40, 12);
    else
        fillRound(ctx, x + 12, y + 8, 40, 40, 12, pastel(seed));
    if (!round && !img) {
        ctx.font = F(16, 700);
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(title.slice(0, 1).toUpperCase(), x + 32, y + 34);
        ctx.textAlign = 'left';
    }
    ctx.font = F(14, 600);
    ctx.fillStyle = pal.text;
    ctx.fillText(ellipsize(F(14, 600), title, w - 80), x + 64, subtitle ? y + 25 : y + 33);
    if (subtitle) {
        ctx.font = F(12, 400);
        ctx.fillStyle = pal.muted;
        ctx.fillText(ellipsize(F(12, 400), subtitle, w - 80), x + 64, y + 42);
    }
}

async function renderFull(p) {
    await canvasLib();
    const pal = paletteOf(p);
    const rp = paletteOf(p, false);
    const family = DISPLAY_FONTS.default.family;
    const F = (size, weight = 400, italic = false) => fontString(family, size, { weight, italic });
    const W = 950;
    const LX = 75;
    const AV = 116;
    const BANNER = 182;
    const AY = BANNER - AV / 2;
    const CARD_X = 43;
    const CARD_W = 402;
    const CARD_TOP = pal.leftCard ? 40 : 0;
    const connections = p.connections ?? [];
    const hasBanner = hasBannerOf(p);

    const bubble = p.customStatus ? await statusBubble(p.customStatus, family, 12.5) : null;
    const tab = p.tab === 'friends' || p.tab === 'servers' ? p.tab : 'activity';
    const friendRows = (p.mutualFriendList ?? []).slice(0, 8);
    const serverRows = (p.mutualServerList ?? []).slice(0, 8);
    const empty = EMPTY_ACTIVITY[p.status] ?? EMPTY_ACTIVITY.online;
    const emptyBlocks = parseBlocks(empty[1], { markdown: false });
    await preloadEmoji(emptyBlocks);

    let y = 341;
    const buttonsTop = y;
    y += 32;
    const sections = [];
    if (p.memberSince)
        sections.push({ kind: 'since' });
    if (connections.length)
        sections.push({ kind: 'connections' });
    sections.push({ kind: 'note' });
    let sectionY = 409;
    const placed = sections.map((s) => {
        const top = sectionY;
        let after = 66;
        if (s.kind === 'connections')
            after = 76 + (connections.length - 1) * 32;
        sectionY += after;
        return { ...s, label: top };
    });
    const listRows = tab === 'friends' ? Math.max(friendRows.length, 0) : tab === 'servers' ? serverRows.length : 0;
    const bottom = Math.max(sectionY - 20 + 90, listRows ? 118 + listRows * 64 + 40 : 0);
    const H = Math.max(782, Math.ceil(bottom));
    const ringAt = (yy) => (p.profileGradient ? sampleSpec(p.profileGradient, (yy - CARD_TOP) / (H - CARD_TOP)) : (pal.leftCard ?? pal.card));

    const { canvas, ctx } = await newCanvas(W, H, 2);
    ctx.fillStyle = rp.card;
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic';

    // The left column: a rounded card on regular themes, the bare black on AMOLED.
    if (pal.leftCard || p.profileGradient)
        paintCard(ctx, p, pal, CARD_X, CARD_TOP, CARD_W, H - CARD_TOP + 20, 16, pal.leftCard ?? pal.card);
    if (hasBanner) {
        ctx.save();
        roundRectPath(ctx, CARD_X, CARD_TOP, CARD_W, BANNER - CARD_TOP, 0);
        ctx.clip();
        if (pal.leftCard) {
            roundRectPath(ctx, CARD_X, CARD_TOP, CARD_W, BANNER - CARD_TOP + 40, 16);
            ctx.clip();
        }
        paintBanner(ctx, p, CARD_X, CARD_TOP, CARD_W, BANNER - CARD_TOP);
        ctx.restore();
    }
    else if (!pal.leftCard) {
        ctx.fillStyle = pal.dark ? '#0b0b0b' : '#f2f3f5';
        ctx.fillRect(CARD_X, BANNER - 1, CARD_W, 1);
    }

    // Close button.
    fillRound(ctx, 916, 0, 32, 32, 8, rp.control);
    iconClose(ctx, 932, 16, rp.icon, 5);

    // Avatar, its decoration, status.
    if (hasBanner && p.profileGradient)
        gradientRing(ctx, p.profileGradient, LX + AV / 2, AY + AV / 2, AV / 2 + 6, CARD_X, CARD_TOP, CARD_W, H - CARD_TOP + 20);
    else if (hasBanner)
        circle(ctx, LX + AV / 2, AY + AV / 2, AV / 2 + 6, ringAt(AY + AV / 2));
    const statusRing = (p.profileGradient ? pixelAt(ctx, LX + AV / 2 + 38, AY + AV / 2 + 38) : null) ?? ringAt(AY + AV / 2 + 38);
    drawCircleImage(ctx, p.avatar ?? null, LX, AY, AV, '#5865f2', p.name);
    if (p.decoration)
        ctx.drawImage(p.decoration, LX - AV * 0.1, AY - AV * 0.1, AV * 1.2, AV * 1.2);
    drawStatus(ctx, LX + AV / 2 + 38, AY + AV / 2 + 38, 12, p.status ?? 'online', statusRing, p.platform === 'mobile');
    if (bubble) {
        if (bubble.emoji)
            placeBubble(ctx, pal, bubble, LX + 20, AY + AV - 34, 0);
        else
            placeBubble(ctx, pal, bubble, LX + AV + 24, AY + 49, 330);
    }

    // Names, badges.
    const nm = drawName(ctx, p, pal, family, LX, 285, 22, 330);
    drawTags(ctx, pal, p, LX + nm.width + 8, 285, family);
    const sub = p.pronouns ? `${p.username} • ${p.pronouns}` : p.username;
    const subFont = F(14, 400);
    const subText = ellipsize(subFont, sub, p.badges?.length ? 190 : 330);
    ctx.font = subFont;
    ctx.fillStyle = pal.body;
    ctx.fillText(subText, LX, 310);
    if (p.badges?.length)
        drawBadgePill(ctx, pal, p.badges, LX + measure(subFont, subText) + 8, 304.5, 18);

    // Buttons: Add Friend / Friends, message, more.
    const friend = Boolean(p.friend || p.added);
    const addW = friend ? 104 : 120;
    fillRound(ctx, LX, buttonsTop, addW, 32, 8, friend ? pal.control : pal.addBg);
    // Icon and label sit in the button as one centred group (16 px icon box, 6 px gap).
    const addLabel = friend ? 'Friends' : 'Add Friend';
    const addFont = F(13, 600);
    const addLeft = LX + (addW - (18 + 6 + measure(addFont, addLabel))) / 2;
    iconPerson(ctx, addLeft + 9, buttonsTop + 16, friend ? pal.icon : pal.addText, friend ? 'check' : 'plus', 18);
    ctx.font = addFont;
    ctx.fillStyle = friend ? pal.text : pal.addText;
    ctx.fillText(addLabel, addLeft + 24, buttonsTop + 21);
    const mx = LX + addW + 9;
    fillRound(ctx, mx, buttonsTop, 32, 32, 8, pal.control);
    iconBubble(ctx, mx + 16, buttonsTop + 16, pal.icon);
    fillRound(ctx, mx + 41, buttonsTop, 32, 32, 8, pal.control);
    iconDots(ctx, mx + 41 + 16, buttonsTop + 16, pal.icon);

    // Sections.
    const label = (text, base) => {
        ctx.font = F(11.5, 600);
        ctx.fillStyle = pal.text;
        ctx.fillText(text, LX, base);
    };
    for (const s of placed) {
        if (s.kind === 'since') {
            label('Member Since', s.label);
            ctx.font = F(13, 400);
            ctx.fillStyle = pal.text;
            ctx.fillText(p.memberSince, LX, s.label + 26);
        }
        else if (s.kind === 'connections') {
            label('Connections', s.label);
            connections.forEach((c, i) => {
                const top = s.label + 16 + i * 32;
                drawConnectionIcon(ctx, c.type, LX, top, 24, { dark: pal.dark });
                ctx.font = F(13, 500);
                ctx.fillStyle = pal.text;
                const text = ellipsize(F(13, 500), c.name, 260);
                ctx.fillText(text, LX + 32, top + 17);
                drawArrow(ctx, LX + 32 + measure(F(13, 500), text) + 6, top + 7, 8, pal.text);
            });
        }
        else {
            label('Note (only visible to you)', s.label);
            ctx.font = F(13, 400, true);
            ctx.fillStyle = pal.body;
            ctx.fillText('Click to add a note', LX, s.label + 22);
        }
    }

    // Right pane: the tabs and what is under the active one.
    const mf = p.mutualFriends ? plural(p.mutualFriends, 'Friend', 'Friends') : 'No Mutual Friends';
    const ms = p.mutualServers ? plural(p.mutualServers, 'Server', 'Servers') : 'No Mutual Servers';
    const tabFont = F(12.8, 600);
    let tx = 475;
    [['Activity', 'activity'], [mf, 'friends'], [ms, 'servers']].forEach(([text, key]) => {
        const active = key === tab;
        ctx.font = tabFont;
        ctx.fillStyle = active ? rp.tab : rp.tabOff;
        ctx.fillText(text, tx, 73);
        const w = measure(tabFont, text);
        if (active) {
            ctx.fillStyle = rp.tab;
            ctx.fillRect(tx, 89, w, 2);
        }
        tx += w + 25;
    });
    ctx.fillStyle = rp.rule;
    ctx.fillRect(475, 90, 430, 1);

    if (tab === 'friends' || tab === 'servers') {
        const rows = tab === 'friends' ? friendRows : serverRows;
        if (!rows.length) {
            ctx.textAlign = 'center';
            ctx.font = F(14, 600);
            ctx.fillStyle = rp.text;
            ctx.fillText(tab === 'friends' ? 'No friends in common' : 'No servers in common', 699, 395);
            ctx.textAlign = 'left';
        }
        rows.forEach((r, i) => {
            const top = 108 + i * 64;
            if (tab === 'friends')
                drawListRow(ctx, rp, F, 475, top, 430, r.avatar, r.name, r.username, true, r.name + i);
            else
                drawListRow(ctx, rp, F, 475, top, 430, r.icon, r.name, null, false, r.name + i);
        });
        return toPng(canvas);
    }

    const game = p.playing?.name ? p.playing : null;
    if (game) {
        const top = 118;
        fillRound(ctx, 475, top, 430, 96, 8, rp.panel, rp.controlLine);
        if (game.icon)
            drawCoverImage(ctx, game.icon, 491, top + 16, 64, 64, 8);
        else
            fillRound(ctx, 491, top + 16, 64, 64, 8, pastel(game.name));
        const lines = activityLines(game);
        ctx.font = F(16, 700);
        ctx.fillStyle = rp.text;
        ctx.fillText(ellipsize(F(16, 700), game.name, 330), 571, top + (lines.length ? 40 : 52));
        ctx.font = F(13, 400);
        ctx.fillStyle = rp.muted;
        lines.slice(0, 2).forEach((line, i) => ctx.fillText(ellipsize(F(13, 400), line, 330), 571, top + 60 + i * 18));
    }
    else {
        const cx = 699;
        ctx.textAlign = 'center';
        ctx.font = F(14, 600);
        ctx.fillStyle = rp.text;
        ctx.fillText(ellipsize(F(14, 600), `${p.name} doesn’t have any activity to share here`, 380), cx, 395);
        // The subtitle wraps to two lines at the pane's width; emoji are drawn as pictures.
        const layout = layoutRich(emptyBlocks, { family, theme: themeOf(rp.dark ? 'dark' : 'light'), width: 322, size: 13, lineHeight: 18.5, color: rp.body, jumbo: false });
        drawRich(ctx, centreLines(layout, layout.width), cx - layout.width / 2, 408);
        ctx.textAlign = 'left';
        const by = 408 + layout.height + 24;
        fillRound(ctx, 651, by, 96, 32, 8, rp.control);
        iconBubble(ctx, 670, by + 16, rp.icon);
        ctx.font = F(13, 600);
        ctx.fillStyle = rp.text;
        ctx.fillText('Message', 681, by + 20.5);
    }
    return toPng(canvas);
}

/* ------------------------------------------------------------ mobile profile */

const DISCORD_LOGO = 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z';
const CALL_PATH = 'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z';
const pathCache = {};
/** Fills a 24x24-grid SVG path, scaled to `size` and centred on (cx, cy). */
function drawPath24(ctx, d, cx, cy, size, colour) {
    pathCache[d] ??= new (path2D())(d);
    ctx.save();
    ctx.translate(cx - size / 2, cy - size / 2);
    ctx.scale(size / 24, size / 24);
    ctx.fillStyle = colour;
    ctx.fill(pathCache[d]);
    ctx.restore();
}

/** Discord's mark in the "Member Since" row. */
const drawDiscordGlyph = (ctx, x, cy, w, colour) => drawPath24(ctx, DISCORD_LOGO, x + w / 2, cy, w * 1.05, colour);

/** The verified tick that follows a verified connection. */
function drawVerified(ctx, cx, cy, r, colour, ink) {
    ctx.save();
    ctx.fillStyle = colour;
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const rr = i % 2 ? r * 0.86 : r;
        ctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = r * 0.24;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.42, cy + r * 0.02);
    ctx.lineTo(cx - r * 0.1, cy + r * 0.36);
    ctx.lineTo(cx + r * 0.46, cy - r * 0.32);
    ctx.stroke();
    ctx.restore();
}

const GLOBE_PATH = 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z';
const TIKTOK_PATH = 'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z';

/**
 * Connection icons as the phone app draws them: a filled globe for websites, TikTok's note on a white disc;
 * everything else uses the shared icons.
 */
function drawMobileConnectionIcon(ctx, type, x, y, s, dark) {
    const cx = x + s / 2;
    const cy = y + s / 2;
    if (type === 'domain') {
        drawPath24(ctx, GLOBE_PATH, cx, cy, s * 1.18, dark ? '#ffffff' : '#060607');
        return;
    }
    if (type === 'tiktok') {
        circle(ctx, cx, cy, s / 2 + 1, dark ? '#ffffff' : '#000000');
        const n = s * 0.56;
        drawPath24(ctx, TIKTOK_PATH, cx - n * 0.06, cy - n * 0.05, n, '#25f4ee');
        drawPath24(ctx, TIKTOK_PATH, cx + n * 0.06, cy + n * 0.05, n, '#fe2c55');
        drawPath24(ctx, TIKTOK_PATH, cx, cy, n, dark ? '#000000' : '#ffffff');
        return;
    }
    drawConnectionIcon(ctx, type, x + 0.5, y + 0.5, s - 1, { dark });
}

/** The "add a note" glyph at the end of the Note row. */
function drawNoteAdd(ctx, cx, cy, colour) {
    ctx.save();
    ctx.fillStyle = colour;
    ctx.strokeStyle = colour;
    ctx.lineCap = 'round';
    roundRectPath(ctx, cx - 11, cy - 11, 20, 4.2, 1.2); ctx.fill();
    roundRectPath(ctx, cx - 11, cy - 4, 20, 4.2, 1.2); ctx.fill();
    roundRectPath(ctx, cx - 11, cy + 3, 12, 4.2, 1.2); ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx + 8, cy + 5); ctx.lineTo(cx + 8, cy + 13);
    ctx.moveTo(cx + 4, cy + 9); ctx.lineTo(cx + 12, cy + 9);
    ctx.stroke();
    ctx.restore();
}

/**
 * The mobile profile sheet, measured from real iOS screenshots (390 pt wide, 3x):
 *   banner 135 tall, avatar 80 at y 95, 32x32 buttons top right (friend tick + ...), name / username / mutuals,
 *   40 pt buttons (Add Friend + message + call, or Message + Call when friends, or Edit Profile on your own),
 *   Main / Activity tabs (Wishlist as well on your own), then Bio, Member Since, Friends Since, Connections and Note.
 */
async function renderMobile(p) {
    await canvasLib();
    const pal = paletteOf(p);
    const family = DISPLAY_FONTS.default.family;
    const F = (size, weight = 400, italic = false) => fontString(family, size, { weight, italic });
    const W = 390;
    const AV = 80;
    const BANNER = 135;
    const AY = 95;
    const PAD = 16;
    const avatars = p.mutualAvatars?.length ? p.mutualAvatars : (p.mutualAvatar ? [p.mutualAvatar] : []);
    const bio = p.bio ? parseBlocks(p.bio, { markdown: true }) : null;
    const bubble = p.customStatus ? await statusBubble(p.customStatus, family, 12.5) : null;
    if (bio)
        await preloadEmoji(bio);
    const BIO_LH = 25.5;
    const bioL = bio ? layoutRich(bio, { family, theme: { ...themeOf(pal.dark ? 'dark' : 'light'), link: pal.dark ? '#5b94f0' : '#006ce7', linkPlain: true }, width: W - PAD * 2, size: 15.5, lineHeight: BIO_LH, color: pal.text }) : null;
    const game = p.playing?.name ? p.playing : null;
    const mutual = p.mutualFriends || p.mutualServers;
    const connections = p.connections ?? [];
    const isSelf = Boolean(p.self);
    const friend = !isSelf && Boolean(p.friend || p.added);
    const hasBanner = hasBannerOf(p);

    // A tall status bubble (two lines) pushes everything below it down, as in Discord.
    const BUB_X = PAD + AV + 10;
    const BUB_Y = AY + 36;
    let bubbleH = 0;
    if (bubble && !bubble.emoji) {
        const bl = layoutRich(bubble.blocks, { family: bubble.family, theme: themeOf(pal.dark ? 'dark' : 'light'), width: W - BUB_X - PAD - 26, size: 15.5, lineHeight: 20, color: pal.text, jumbo: false });
        bubbleH = Math.max(35, bl.height + 17);
    }
    const shift = bubbleH ? Math.max(0, BUB_Y + bubbleH + 55 - 222) : 0;
    const nameBase = 222 + (shift ? shift + 7 : 0);
    const userBase = 251 + (shift ? shift + 7 : 0);
    const mutualCy = 282 + (shift ? shift + 5 : 0);
    const buttonsTop = (mutual ? 316 : 290) + (shift ? shift + 2 : 0);
    const tabsCy = buttonsTop + 74;
    // Board only shows on profiles that have one (Discord's newer pinned board), so it is a switch.
    const tabNames = isSelf ? ['Main', 'Activity', 'Wishlist'] : p.board ? ['Main', 'Board', 'Activity'] : ['Main', 'Activity'];
    let cur = buttonsTop + 125;
    let gameTop = 0;
    if (game) {
        gameTop = buttonsTop + 98;
        cur = gameTop + 104 + 36;
    }
    const sec = {};
    if (bioL) {
        sec.bio = cur;
        const textTop = cur + 35 - BIO_LH / 2;
        sec.bioTop = textTop;
        cur = textTop + bioL.height + 48 - BIO_LH / 2;
    }
    const hasFriendsSince = friend && p.added;
    const hasCards = connections.length > 0;
    sec.since = cur;
    cur += hasFriendsSince ? 74.7 : 67;
    if (hasFriendsSince) {
        sec.fsince = sec.since + 74.7;
        cur = sec.fsince + 67;
    }
    let cardsBottom = (hasFriendsSince ? sec.fsince : sec.since) + 29 + 27 - 16;
    if (hasCards) {
        sec.conn = cur;
        sec.connTop = cur + 18.5;
        cardsBottom = sec.connTop + connections.length * 56;
        cur = cardsBottom + 16;
    }
    else {
        cur = cardsBottom + 16;
    }
    sec.noteTop = cur;
    // `minHeight`: the screens drawn over the sheet (fakeprofilesheets.js) need it as tall as the phone shows it.
    const H = Math.max(p.minHeight ?? 0, Math.ceil(sec.noteTop + 56 + 44));
    // The sheet itself: Discord's lowest dark surface on the regular theme (#121214, measured on iOS), black on AMOLED.
    const sheet = pal.dark ? (pal.leftCard ? '#121214' : '#000000') : '#ffffff';
    const ringAt = (yy) => (p.profileGradient ? sampleSpec(p.profileGradient, yy / H) : sheet);
    const cardFill = pal.dark ? 'rgba(255,255,255,0.105)' : 'rgba(0,0,0,0.045)';

    const { canvas, ctx } = await newCanvas(W, H, 2);
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 16);
    ctx.clip();
    ctx.fillStyle = sheet;
    ctx.fillRect(0, 0, W, H);
    if (p.profileGradient)
        paintGradient(ctx, p.profileGradient, 0, 0, W, H);
    if (hasBanner)
        paintBanner(ctx, p, 0, 0, W, BANNER);
    ctx.restore();

    // Grab handle and the top-right buttons (friend tick, then ...), 32 x 32 on a dim square.
    fillRound(ctx, W / 2 - 18, 7, 36, 4, 2, 'rgba(255,255,255,0.9)');
    const sq = hasBanner ? 'rgba(0,0,0,0.55)' : (pal.dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)');
    const sqInk = hasBanner ? '#ffffff' : pal.icon;
    const sqY = isSelf ? 19 : 15;
    // On a plain sheet (no banner) someone else's profile shows the bare dots; the square appears over a banner and on your own.
    if (hasBanner || isSelf || p.profileGradient)
        fillRound(ctx, W - PAD - 32, sqY, 32, 32, 10, sq);
    for (const dx of [-5, 0, 5])
        circle(ctx, W - PAD - 16 + dx, sqY + 16, 1.5, sqInk);
    if (friend) {
        fillRound(ctx, W - PAD - 32 - 8 - 32, sqY, 32, 32, 10, sq);
        iconPerson(ctx, W - PAD - 32 - 8 - 16, sqY + 16, sqInk, 'check', 18);
    }

    if (p.profileGradient)
        gradientRing(ctx, p.profileGradient, PAD + AV / 2, AY + AV / 2, AV / 2 + 5, 0, 0, W, H);
    else if (hasBanner)
        circle(ctx, PAD + AV / 2, AY + AV / 2, AV / 2 + 5, ringAt(AY + AV / 2));
    const statusRing = (p.profileGradient ? pixelAt(ctx, PAD + AV / 2 + 32, AY + AV / 2 + 32) : null) ?? ringAt(AY + AV / 2 + 32);
    drawCircleImage(ctx, p.avatar ?? null, PAD, AY, AV, '#5865f2', p.name);
    if (p.decoration)
        ctx.drawImage(p.decoration, PAD - AV * 0.1, AY - AV * 0.1, AV * 1.2, AV * 1.2);
    drawStatus(ctx, PAD + AV / 2 + 32, AY + AV / 2 + 32, 8, p.status ?? 'online', statusRing, p.platform === 'mobile');
    if (bubble) {
        if (bubble.emoji)
            placeBubble(ctx, pal, bubble, PAD + 8, AY + AV - 26, 0);
        else
            placeBubble(ctx, { ...pal, bubbleLine: pal.bubble }, { ...bubble, size: 15.5 }, BUB_X, BUB_Y, W - BUB_X - PAD, true);
    }

    ctx.textBaseline = 'alphabetic';
    const nm = drawName(ctx, p, pal, family, PAD, nameBase, 24.5, W - PAD * 2 - 90);
    drawTags(ctx, pal, p, PAD + nm.width + 8, nameBase, family);
    const sub = p.pronouns ? `${p.username} \u2022 ${p.pronouns}` : p.username;
    const subFont = F(15.5, 400);
    const subText = ellipsize(subFont, sub, p.badges?.length ? 170 : W - PAD * 2);
    ctx.font = subFont;
    ctx.fillStyle = pal.body;
    ctx.fillText(subText, PAD, userBase);
    if (p.badges?.length)
        drawBadgePill(ctx, pal, p.badges, PAD + measure(subFont, subText) + 10, userBase - 5.5, 18, { max: 6, family });

    if (mutual) {
        const f = F(14.5, 400);
        let x = PAD;
        if (p.mutualFriends)
            x += drawMutualAvatars(ctx, avatars, PAD, mutualCy - 10, 20, ringAt(mutualCy), p.name) + 7;
        else if (p.mutualServerList?.some((r) => r.icon)) {
            const icons = p.mutualServerList.filter((r) => r.icon).slice(0, 3);
            icons.forEach((r, i) => {
                ctx.save();
                roundRectPath(ctx, PAD + i * 15, mutualCy - 10, 20, 20, 6);
                ctx.clip();
                drawCoverImage(ctx, r.icon, PAD + i * 15, mutualCy - 10, 20, 20, 0);
                ctx.restore();
            });
            x += 20 + (icons.length - 1) * 15 + 7;
        }
        ctx.font = f;
        ctx.fillStyle = pal.body;
        const parts = [];
        if (p.mutualFriends)
            parts.push(plural(p.mutualFriends, 'Friend', 'Friends'));
        if (p.mutualServers)
            parts.push(plural(p.mutualServers, 'Server', 'Servers'));
        parts.forEach((t, i) => {
            if (i) {
                circle(ctx, x + 13, mutualCy, 2, pal.body);
                x += 26;
            }
            ctx.fillText(t, x, mutualCy + 5);
            x += measure(f, t);
        });
    }

    // Buttons, measured on iOS (regular dark): 40 pt tall, 12 pt corners, #222126 with a faint lighter rim; Add Friend
    // is the one brand-coloured button (#5865f2, white label). Message, Call and Pending Request are the grey ones.
    let grey = pal.dark ? (pal.leftCard ? '#222126' : '#1c1c1f') : '#e9eaed';
    let rim = pal.dark ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.05)';
    let brand = '#5b65e9';
    let brandInk = '#ffffff';
    // On a coloured profile theme Discord tints the buttons with the theme's accent (a saturated version of its hue).
    if (p.profileGradient?.colours?.length && pal.dark) {
        const n = parseInt(String(p.profileGradient.colours[0]).slice(1, 7), 16);
        const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        if (mx - mn > 0.06) {
            let h = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
            h = (h * 60 + 360) % 360;
            grey = `hsl(${Math.round(h)} 68% 37%)`;
            brand = grey;
            brandInk = pal.text;
            rim = 'rgba(255,255,255,0.06)';
        }
    }
    else if (p.profileGradient) {
        // A bright theme: the buttons are the theme's own translucent controls, Add Friend included.
        grey = pal.control;
        brand = pal.control;
        brandInk = pal.text;
    }
    const RADIUS = 9;
    const button = (x, y, w, fill) => {
        fillRound(ctx, x, y, w, 40, RADIUS, fill);
        roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, 39, RADIUS - 0.5);
        ctx.strokeStyle = rim;
        ctx.lineWidth = 1;
        ctx.stroke();
    };
    // Icon + label as one centred group (16 pt icon box, 5 gap), like Discord's buttons.
    const group = (text, cx, by, drawIcon, iconW = 15, ink = pal.text) => {
        ctx.font = F(14.5, 500);
        const tw = measure(ctx.font, text);
        const total = iconW + 5 + tw;
        const left = cx - total / 2;
        drawIcon(left + iconW / 2, by - 5.5);
        ctx.fillStyle = ink;
        ctx.textAlign = 'left';
        ctx.fillText(text, left + iconW + 5, by);
    };
    const bubbleIcon = (cx, cy, s = 1.25) => { ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s); iconBubble(ctx, 0, 0, pal.icon); ctx.restore(); };
    // Handset with the two little sound waves Discord draws beside it.
    // A bold handset with the two waves tucked into its curve (measured: the whole mark is about 14 pt).
    const callIcon = (cx, cy, size = 15) => {
        drawPath24(ctx, CALL_PATH, cx - size * 0.05, cy + size * 0.05, size * 1.04, pal.icon);
        ctx.save();
        ctx.strokeStyle = pal.icon;
        ctx.lineWidth = Math.max(1.3, size * 0.1);
        ctx.lineCap = 'round';
        const ox = cx + size * 0.08;
        const oy = cy - size * 0.08;
        for (const r of [size * 0.19, size * 0.37]) {
            ctx.beginPath();
            ctx.arc(ox, oy, r, -Math.PI / 2 + 0.1, -0.1);
            ctx.stroke();
        }
        ctx.restore();
    };
    const BY = buttonsTop;
    if (isSelf) {
        button(PAD, BY, W - PAD * 2, grey);
        group('Edit Profile', W / 2, BY + 25.5, (x, y) => drawPath24(ctx, 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z', x, y + 0.5, 17, pal.icon));
    }
    else if (friend) {
        const bw2 = (W - PAD * 2 - 12) / 2;
        button(PAD, BY, bw2, grey);
        group('Message', PAD + bw2 / 2, BY + 25.5, (x, y) => bubbleIcon(x, y + 0.5, 1.02));
        button(PAD + bw2 + 12, BY, bw2, grey);
        group('Call', PAD + bw2 + 12 + bw2 / 2, BY + 25.5, (x, y) => callIcon(x, y + 0.5, 15));
    }
    else {
        const bw = 40;
        const addW = W - PAD * 2 - (bw + 12) * 2;
        if (p.pending) {
            // A friend request that was sent and not answered yet: grey, with the little clock on the figure.
            button(PAD, BY, addW, grey);
            group('Pending Request', PAD + addW / 2, BY + 25.5, (x, y) => drawPersonGlyph(ctx, x, y + 0.5, 15.5, pal.icon, 'clock', grey));
        }
        else {
            button(PAD, BY, addW, brand);
            group('Add Friend', PAD + addW / 2, BY + 25.5, (x, y) => drawPersonGlyph(ctx, x, y + 0.5, 15.5, brandInk, 'plus'), 15, brandInk);
        }
        button(PAD + addW + 12, BY, bw, grey);
        bubbleIcon(PAD + addW + 12 + 20, BY + 20, 1.02);
        button(PAD + addW + 12 + bw + 12, BY, bw, grey);
        callIcon(PAD + addW + 24 + bw + 20, BY + 20, 15);
    }

    // Tabs: equal columns, underline 34 narrower than the column.
    const tabsX = 14.5;
    const tabW = (W - tabsX * 2) / tabNames.length;
    // The open tab is brand-coloured on a plain sheet (light blurple label over a blurple line); a themed profile keeps its own text colour.
    const tabOn = p.profileGradient ? pal.text : (pal.dark ? '#949cf7' : '#4654c0');
    const tabLine = p.profileGradient ? pal.text : '#5865f2';
    tabNames.forEach((t, i) => {
        ctx.font = F(14.5, i === 0 ? 600 : 500);
        ctx.fillStyle = i === 0 ? tabOn : pal.tabOff;
        ctx.textAlign = 'center';
        ctx.fillText(t, tabsX + tabW * i + tabW / 2, tabsCy + 5.5);
        if (i === 0) {
            ctx.fillStyle = tabLine;
            roundRectPath(ctx, tabsX + tabW * i + 17, tabsCy + 22, tabW - 34, 2, 1);
            ctx.fill();
        }
    });
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.rule;
    ctx.fillRect(PAD, tabsCy + 24.5, W - PAD * 2, 1);

    if (game) {
        fillRound(ctx, PAD, gameTop, W - PAD * 2, 104, 14, pal.panel, pal.controlLine);
        ctx.font = F(14, 500);
        ctx.fillStyle = pal.text;
        ctx.fillText(`Playing ${game.name}`.replace(/^Playing (Watching .*)$/, '$1'), PAD + 16, gameTop + 28);
        if (game.icon)
            drawCoverImage(ctx, game.icon, PAD + 16, gameTop + 40, 52, 52, 6);
        else
            fillRound(ctx, PAD + 16, gameTop + 40, 52, 52, 6, pastel(game.name));
        const lines = activityLines(game);
        ctx.font = F(15, 700);
        ctx.fillStyle = pal.text;
        ctx.fillText(ellipsize(F(15, 700), game.name, 250), PAD + 82, gameTop + (lines.length ? 58 : 70));
        ctx.font = F(13, 400);
        ctx.fillStyle = pal.muted;
        lines.slice(0, 2).forEach((line, i) => ctx.fillText(ellipsize(F(13, 400), line, 250), PAD + 82, gameTop + 76 + i * 16));
    }

    const head = (text, cy) => {
        ctx.font = F(14.5, 400);
        ctx.fillStyle = pal.text;
        ctx.fillText(text, PAD, cy + 5);
    };
    if (bioL) {
        head('Bio', sec.bio);
        drawRich(ctx, bioL, PAD, sec.bioTop);
    }
    const dateRow = (title, cy, text, glyph) => {
        head(title, cy);
        if (glyph)
            drawDiscordGlyph(ctx, PAD, cy + 29, 16, pal.dark ? '#a3a6ad' : '#5c5e66');
        ctx.font = F(15.5, 400);
        ctx.fillStyle = pal.text;
        ctx.fillText(text ?? '', PAD + (glyph ? 23 : 0), cy + 29 + 5.5);
    };
    dateRow('Member Since', sec.since, p.memberSince, true);
    if (hasFriendsSince)
        dateRow('Friends Since', sec.fsince, p.added, false);

    if (hasCards) {
        head('Connections', sec.conn);
        fillRound(ctx, PAD, sec.connTop, W - PAD * 2, connections.length * 56, 14, cardFill);
        connections.forEach((c, i) => {
            const cy = sec.connTop + i * 56 + 28;
            drawMobileConnectionIcon(ctx, c.type, PAD + 17, cy - 11, 22, pal.dark);
            const nf = F(16, 500);
            const text = ellipsize(nf, c.name, 220);
            ctx.font = nf;
            ctx.fillStyle = pal.text;
            ctx.fillText(text, PAD + 56, cy + 6);
            drawVerified(ctx, PAD + 56 + measure(nf, text) + 12, cy, 7.5, pal.dark ? '#ffffff' : '#060607', pal.dark ? '#111111' : '#ffffff');
            drawArrow(ctx, W - PAD - 30, cy - 5.5, 11, pal.muted);
            if (i < connections.length - 1) {
                ctx.fillStyle = pal.rule;
                ctx.fillRect(PAD + 56, cy + 28, W - PAD * 2 - 56, 1);
            }
        });
    }
    fillRound(ctx, PAD, sec.noteTop, W - PAD * 2, 56, 14, cardFill);
    ctx.font = F(15, 500);
    ctx.fillStyle = pal.text;
    ctx.fillText('Note (only visible to you)', PAD + 12, sec.noteTop + 33.5);
    drawNoteAdd(ctx, W - PAD - 28, sec.noteTop + 25, pal.text);
    return toPng(canvas);
}

const y0 = (_y, base) => base;

function iconPhone(ctx, cx, cy, colour) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(-6, -7);
    ctx.quadraticCurveTo(-8, -3, -2, 4);
    ctx.quadraticCurveTo(4, 9, 8, 7);
    ctx.lineTo(8, 4);
    ctx.lineTo(4, 2);
    ctx.lineTo(2, 4);
    ctx.quadraticCurveTo(-2, 2, -4, -2);
    ctx.lineTo(-2, -4);
    ctx.lineTo(-4, -8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

// A `screen` (the "..." menu, Remove Friend, Ignore, Report, Apps, Invite to Servers) is something the mobile profile opens.
export const renderProfileNew = (p) => (p.screen ? renderProfileScreen(p, renderMobile)
    : p.layout === 'full' ? renderFull(p) : p.layout === 'mobile' ? renderMobile(p) : renderPopout(p));
