/**
 * Fake Telegram screens (the iPhone app, dark mode), used by `/generate fake-telegram-*`.
 * 390 pt wide at 3x (1170 px), a full 844 pt screen like an iPhone 12–14. Measured from real
 * screenshots: glass capsule buttons, the floating tab bar, gradient outgoing bubbles, the doodle
 * wallpaper (our own doodles, in the same spirit), bold system text.
 *
 * renderFakeTelegramChats(s) → PNG     the Chats tab
 * s: { rows: [{ name, avatar?: Image, preview, time?, unread?: string, muted?, verified?, ticks?: 'sent'|'read' }] (up to 9),
 *      me?: { avatar?: Image, name? }, clock?, pill?, player?: true | 'Title — Artist' }
 *
 * renderFakeTelegramChat(s) → PNG      one conversation, text bar included
 * s: { peer: { name, avatar?: Image, status? }, me?: { name? },
 *      items: [{ type: 'msg', me, text, time?, read?, reply?: { name, text } } | { type: 'service', text }] (up to 14),
 *      accent?: 'purple'|'blue'|'green'|'pink'|'orange', keyboard?, draft?, frame?: 'full'|'bubbles', clock?, pill? }
 *
 * renderFakeTelegramChannel(s) → PNG   a channel's posts
 * s: { channel: { name, avatar?: Image, sub? ("3 subscribers") },
 *      items: [{ type: 'post', text, author?, avatar?: Image, views?, time? } | { type: 'service', text }] (up to 8),
 *      role?: 'admin'|'subscriber'|'visitor', clock?, pill?, player? }
 *
 * renderFakeTelegramProfile(s) → PNG   a channel's or a person's profile page
 * s: { kind: 'channel'|'user', header?: 'avatar'|'photo', name, sub, avatar?: Image, online?,
 *      rows: [{ label, value, blue?, qr? }], admin?: { admins, subscribers } | null, clock?, pill? }
 *
 * renderFakeTelegramCalls(s) → PNG     the Calls tab
 * s: { rows: [{ name, avatar?: Image, kind: 'outgoing'|'incoming'|'missed', detail?, date?, video? }] (up to 9), clock?, pill? }
 */
import { canvasLib, drawCircleImage, drawCoverImage, fillRound, fontString, measure, newCanvas, path2D, roundRectPath, toPng } from './canvaskit.js';
import { drawRichText, ellipsizeRich, measureRich, preloadEmojiFor, seedOf, wrapRich } from './socialkit.js';
import { BADGE, BELL, CHAT, COG, COMPOSE, MIC, PEOPLE, SEARCH, SHIELD, VIDEO } from './socialicons.js';

const W = 390;
const H = 844;
const SCALE = 3;
const FAMILY = 'BountySans, "SF Pro Text", Inter, "Noto Sans", Arial, sans-serif';
const F = (size, weight = 600) => fontString(FAMILY, size, { weight });
const BLUE = '#3b82f6';
const GREY = '#8e8e93';
const CARD = '#1c1c1e';
const RED = '#ff453a';
const GREEN = '#6dc264';
const INCOMING = 'rgba(40,36,50,0.97)';

const PHONE = 'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z';
const EYE = 'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z';
const CLIP = 'M16.5 6v11.5c0 2.21-1.79 4-4 4s-4-1.79-4-4V5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5v10.5c0 .55-.45 1-1 1s-1-.45-1-1V6H10v9.5c0 1.38 1.12 2.5 2.5 2.5s2.5-1.12 2.5-2.5V5c0-2.21-1.79-4-4-4S7 2.79 7 5v12.5c0 3.04 2.46 5.5 5.5 5.5s5.5-2.46 5.5-5.5V6h-1.5z';
const REPLY = 'M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z';
const ACCOUNT = 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z';
const FORUM = 'M21 6h-2v9H6v2c0 .55.45 1 1 1h11l4 4V7c0-.55-.45-1-1-1zm-4 6V3c0-.55-.45-1-1-1H3c-.55 0-1 .45-1 1v14l4-4h10c.55 0 1-.45 1-1z';
const PLANE = 'M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42z';

/* ------------------------------------------------------------------ small helpers */

function icon(ctx, d, cx, cy, size, colour, { rotate = 0, flip = false } = {}) {
    const P = path2D();
    ctx.save();
    ctx.translate(cx, cy);
    if (rotate)
        ctx.rotate(rotate);
    ctx.scale((flip ? -1 : 1) * size / 24, size / 24);
    ctx.translate(-12, -12);
    ctx.fillStyle = colour;
    ctx.fill(new P(d));
    ctx.restore();
}
function stroke(ctx, points, colour, width = 2) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.restore();
}
const text = (ctx, s, x, y, size, weight, colour, extra = {}) => drawRichText(ctx, String(s), x, y, { font: F(size, weight), size, colour, ...extra });

/** The frosted capsules and circles the app's buttons sit in. */
function glass(ctx, x, y, w, h, r = h / 2, fill = 'rgba(27,27,29,0.93)') {
    fillRound(ctx, x, y, w, h, r, fill);
    ctx.save();
    roundRectPath(ctx, x + 0.3, y + 0.3, w - 0.6, h - 0.6, Math.max(r - 0.3, 0));
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 0.6;
    ctx.stroke();
    ctx.restore();
}

const AV_GRADS = [['#ff885e', '#ff516a'], ['#ffcd6a', '#ffa85c'], ['#82b1ff', '#665fff'], ['#a0de7e', '#54cb68'], ['#53edd6', '#28c9b7'], ['#72d5fd', '#2a9ef1'], ['#e0a2f3', '#d669ed']];
/** A picture, or Telegram's coloured disc with initials when there is none. */
function avatar(ctx, img, x, y, d, name) {
    if (img) {
        drawCircleImage(ctx, img, x, y, d);
        return;
    }
    const [a, b] = AV_GRADS[seedOf(name) % AV_GRADS.length];
    const g = ctx.createLinearGradient(0, y, 0, y + d);
    g.addColorStop(0, a);
    g.addColorStop(1, b);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
    ctx.fill();
    const words = String(name || '?').trim().split(/\s+/).filter(Boolean);
    const first = (w) => [...(w ?? '')].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? '';
    const initials = (first(words[0]) + (words.length > 1 ? first(words[words.length - 1]) : '')).toUpperCase() || '?';
    const size = d * 0.4;
    text(ctx, initials, x + d / 2, y + d / 2 + size * 0.36, size, 600, '#ffffff', { align: 'center' });
}

function chevron(ctx, cx, cy, colour, dir = -1, size = 8, width = 2.4) {
    stroke(ctx, [[cx - dir * size / 2, cy - size], [cx + dir * size / 2, cy], [cx - dir * size / 2, cy + size]], colour, width);
}
/** One tick (sent) or two (read). `x` is the right edge. */
function ticks(ctx, x, y, colour, read = false, size = 1) {
    const k = size;
    stroke(ctx, [[x - 9 * k, y - 0.5 * k], [x - 5.8 * k, y + 3 * k], [x, y - 4.2 * k]], colour, 1.5 * k);
    if (read)
        stroke(ctx, [[x - 13.4 * k, y + 0.6 * k], [x - 11 * k, y + 3 * k], [x - 5.2 * k, y - 4.2 * k]], colour, 1.5 * k);
}

function statusBar(ctx, { clock = '9:41', pill = false } = {}) {
    text(ctx, String(clock).slice(0, 5), 29.5, 30.6, 17, 600, '#ffffff');
    [4, 6.4, 8.8, 11.2].forEach((h, i) => fillRound(ctx, 302.3 + i * 4.6, 30.2 - h, 3, h, 1, i < 3 ? '#ffffff' : 'rgba(255,255,255,0.35)'));
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (const r of [6.2, 10]) {
        ctx.beginPath();
        ctx.arc(333.3, 30.4, r, Math.PI * 1.27, Math.PI * 1.73);
        ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(333.3, 30.6);
    ctx.arc(333.3, 30.6, 3.4, Math.PI * 1.25, Math.PI * 1.75);
    ctx.closePath();
    ctx.fill();
    roundRectPath(ctx, 347.5, 19.2, 23.4, 11.6, 3.6);
    ctx.strokeStyle = 'rgba(255,255,255,0.42)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    fillRound(ctx, 349.3, 21, 14.6, 8, 2.2, '#ffffff');
    fillRound(ctx, 371.9, 23.1, 1.4, 3.9, 0.7, 'rgba(255,255,255,0.42)');
    if (pill) {
        fillRound(ctx, 148.7, 5, 92, 21.7, 10.85, '#2f7ff6');
        icon(ctx, PLANE, 162.5, 16, 14.5, '#ffffff');
        ctx.save();
        try { ctx.letterSpacing = '0.4px'; } catch { /* older canvas */ }
        text(ctx, 'TELEGRAM', 173.5, 19.7, 10.5, 700, '#ffffff');
        ctx.restore();
    }
}

/* ------------------------------------------------------------------ wallpaper */

function rng(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
        a = Math.imul(a ^ (a >>> 15), 1 | a);
        a = (a + Math.imul(a ^ (a >>> 7), 61 | a)) ^ a;
        return ((a ^ (a >>> 14)) >>> 0) / 4294967296;
    };
}
/** Little outline doodles, each drawn in a box about 24 units across. */
const DOODLES = [
    (c) => { c.moveTo(0, 8); c.bezierCurveTo(-14, -2, -6, -12, 0, -4); c.bezierCurveTo(6, -12, 14, -2, 0, 8); },
    (c) => { for (let i = 0; i < 10; i++) { const r = i % 2 ? 4.5 : 10; const a = -Math.PI / 2 + i * Math.PI / 5; c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } c.closePath(); },
    (c) => { c.arc(0, 0, 9, 0, Math.PI * 2); c.moveTo(-3.5, -2.5); c.arc(-3.8, -2.5, 0.6, 0, Math.PI * 2); c.moveTo(4.1, -2.5); c.arc(3.8, -2.5, 0.6, 0, Math.PI * 2); c.moveTo(-4, 2.5); c.quadraticCurveTo(0, 6.5, 4, 2.5); },
    (c) => { c.moveTo(-9, 5); c.bezierCurveTo(-14, 5, -13, -2, -8, -2); c.bezierCurveTo(-8, -9, 2, -10, 3, -4); c.bezierCurveTo(9, -6, 12, 2, 8, 5); c.closePath(); },
    (c) => { c.moveTo(-11, 0); c.bezierCurveTo(-8, -8, -4, 8, 0, 0); c.bezierCurveTo(4, -8, 8, 8, 11, 0); },
    (c) => { c.arc(0, 0, 9, Math.PI * 0.35, Math.PI * 1.65); c.quadraticCurveTo(2, 0, 4.1, 8); },
    (c) => { c.arc(0, 0, 3, 0, Math.PI * 2); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; c.moveTo(Math.cos(a) * 4, Math.sin(a) * 4); c.arc(Math.cos(a) * 7, Math.sin(a) * 7, 3, 0, Math.PI * 2); } },
    (c) => { c.moveTo(-8, -9); c.lineTo(9, -6); c.lineTo(-2, 10); c.closePath(); c.moveTo(1, -3); c.arc(0, -3, 1.2, 0, Math.PI * 2); c.moveTo(-1, 3); c.arc(-2, 3, 1.1, 0, Math.PI * 2); },
    (c) => { c.moveTo(3, -11); c.lineTo(-6, 1); c.lineTo(0, 1); c.lineTo(-3, 11); c.lineTo(7, -2); c.lineTo(1, -2); c.closePath(); },
    (c) => { c.moveTo(-6, -2); c.lineTo(0, 11); c.lineTo(6, -2); c.moveTo(-7, -3); c.arc(0, -3, 7, Math.PI, 0); c.closePath(); },
    (c) => { c.rect(-10, -6, 20, 13); c.moveTo(-10, -6); c.lineTo(0, 2); c.lineTo(10, -6); },
    (c) => { c.moveTo(-3, 8); c.arc(-5.5, 8, 2.6, 0, Math.PI * 2); c.moveTo(-3, 8); c.lineTo(-3, -8); c.lineTo(7, -10); c.lineTo(7, 5); c.moveTo(7, 5); c.arc(4.5, 5, 2.6, 0, Math.PI * 2); },
    (c) => { c.arc(0, 0, 6, 0, Math.PI * 2); c.moveTo(-11, 3); c.bezierCurveTo(-6, 8, 8, -2, 11, -4); },
    (c) => { c.moveTo(-4, 10); c.lineTo(-4, -2); c.bezierCurveTo(-10, -4, -8, -11, 0, -10); c.bezierCurveTo(8, -11, 10, -4, 4, -2); c.lineTo(4, 10); c.closePath(); },
];
function wallpaper(ctx, w, h, seed = 7) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    const rand = rng(seed);
    ctx.save();
    ctx.strokeStyle = 'rgba(126,92,196,0.30)';
    ctx.lineWidth = 1.25;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const cell = 54;
    for (let gy = -1; gy * cell < h + cell; gy++) {
        for (let gx = -1; gx * cell < w + cell; gx++) {
            const draw = DOODLES[Math.floor(rand() * DOODLES.length)];
            const x = gx * cell + (gy % 2 ? cell / 2 : 0) + (rand() - 0.5) * 22;
            const y = gy * cell + (rand() - 0.5) * 22;
            const k = 0.95 + rand() * 0.75;
            ctx.save();
            ctx.translate(x + cell / 2, y + cell / 2);
            ctx.rotate((rand() - 0.5) * 1.3);
            ctx.scale(k, k);
            ctx.lineWidth = 1.25 / k;
            ctx.beginPath();
            draw(ctx);
            ctx.stroke();
            ctx.restore();
        }
    }
    ctx.restore();
}

/* ------------------------------------------------------------------ shared chrome */

/** Back button, the title capsule (name over a grey line) and the picture, over a fade. */
function chatHeader(ctx, { title, sub, img, emoji }) {
    const fade = ctx.createLinearGradient(0, 0, 0, 128);
    fade.addColorStop(0, 'rgba(0,0,0,0.94)');
    fade.addColorStop(0.62, 'rgba(0,0,0,0.72)');
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, W, 128);
    glass(ctx, 16, 57.3, 44, 43.4);
    chevron(ctx, 36.6, 79, '#ffffff', -1, 7.2, 2.5);
    const name = ellipsizeRich(F(17.5, 700), 17.5, title, 196);
    const line = ellipsizeRich(F(12.5, 600), 12.5, sub ?? '', 196);
    const cw = Math.min(246, Math.max(140, Math.max(measureRich(F(17.5, 700), 17.5, name), measureRich(F(12.5, 600), 12.5, line)) + 58));
    glass(ctx, (W - cw) / 2, 57.3, cw, 43.4);
    text(ctx, name, W / 2, line ? 77.8 : 85, 17.5, 700, '#ffffff', { align: 'center', emoji });
    if (line)
        text(ctx, line, W / 2, 93.2, 12.5, 600, '#9d9da3', { align: 'center' });
    ctx.fillStyle = 'rgba(40,40,44,0.95)';
    ctx.beginPath();
    ctx.arc(352, 79, 21.7, 0, Math.PI * 2);
    ctx.fill();
    avatar(ctx, img, 332, 59, 40, title);
}

function playerBar(ctx, y, title = '') {
    glass(ctx, 16, y, 358, 39);
    fillRound(ctx, 31, y + 12.5, 3.6, 14, 1, '#ffffff');
    fillRound(ctx, 37.6, y + 12.5, 3.6, 14, 1, '#ffffff');
    const label = typeof title === 'string' ? title.trim() : '';
    if (label) {
        const [head, ...tail] = label.split(/\s+[-–—]\s+/);
        const rest = tail.join(' — ');
        const shown = ellipsizeRich(F(14.5, 700), 14.5, head, rest ? 130 : 250);
        const full = rest ? `${shown} — ${ellipsizeRich(F(14.5, 500), 14.5, rest, 120)}` : shown;
        const w = measureRich(F(14.5, 700), 14.5, shown) + (rest ? measureRich(F(14.5, 500), 14.5, full.slice(shown.length)) : 0);
        const x = (W - w) / 2;
        text(ctx, shown, x, y + 24.6, 14.5, 700, '#ffffff');
        if (rest)
            text(ctx, full.slice(shown.length), x + measureRich(F(14.5, 700), 14.5, shown), y + 24.6, 14.5, 500, '#9d9da3');
    }
    stroke(ctx, [[345.5, y + 14], [356.5, y + 25]], '#ffffff', 1.9);
    stroke(ctx, [[356.5, y + 14], [345.5, y + 25]], '#ffffff', 1.9);
    stroke(ctx, [[30, y + 38.2], [104, y + 38.2]], '#ffffff', 1.6);
}

function stickerIcon(ctx, cx, cy, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, 8.6, Math.PI * 0.08, Math.PI * 1.58);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 1.2, cy - 8.5);
    ctx.quadraticCurveTo(cx + 0.6, cy + 0.8, cx + 8.5, cy + 2.1);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 1.2, cy - 8.5);
    ctx.lineTo(cx + 8.5, cy + 2.1);
    ctx.stroke();
    ctx.restore();
}

/**
 * The bar at the bottom. `mode`: 'message' (attach, field, mic), 'broadcast' (the admin's channel bar),
 * or a word like Mute / Join for people who can't post.
 */
function composer(ctx, y, { mode = 'message', draft = '', img = null, name = '', emoji } = {}) {
    if (mode !== 'message' && mode !== 'broadcast') {
        glass(ctx, 72.7, y, 244.6, 39);
        text(ctx, mode, W / 2, y + 25.6, 17.5, 700, mode === 'Join' ? BLUE : '#ffffff', { align: 'center' });
        glass(ctx, 26.7, y, 39, 39);
        icon(ctx, SEARCH, 46.2, y + 19.5, 21, '#ffffff');
        glass(ctx, 324.7, y, 39, 39);
        icon(ctx, REPLY, 344.2, y + 19.5, 20, '#ffffff', { flip: true });
        return;
    }
    glass(ctx, 26.7, y, 39, 39);
    icon(ctx, CLIP, 46.2, y + 19.5, 24, '#ffffff', { rotate: Math.PI / 4 });
    glass(ctx, 72.7, y, 244.6, 39);
    let x = 85;
    if (mode === 'broadcast') {
        avatar(ctx, img, 75.6, y + 2.9, 33.2, name);
        x = 116;
    }
    const typed = String(draft ?? '').trim();
    if (typed) {
        const shown = ellipsizeRich(F(18, 500), 18, typed, 317 - x - 32);
        text(ctx, shown, x, y + 26, 18, 500, '#ffffff', { emoji });
        fillRound(ctx, x + measureRich(F(18, 500), 18, shown) + 1.5, y + 9.5, 2, 21, 1, BLUE);
    }
    else {
        text(ctx, mode === 'broadcast' ? 'Broadcast' : 'Message', x, y + 26, 18, 600, '#77777c');
    }
    if (mode === 'broadcast')
        icon(ctx, BELL, 268, y + 19.5, 22, '#8e8e93');
    stickerIcon(ctx, 298, y + 19.5, '#8e8e93');
    if (typed) {
        ctx.fillStyle = BLUE;
        ctx.beginPath();
        ctx.arc(344.2, y + 19.5, 19.5, 0, Math.PI * 2);
        ctx.fill();
        stroke(ctx, [[344.2, y + 28], [344.2, y + 11.5]], '#ffffff', 2.6);
        stroke(ctx, [[337.2, y + 18], [344.2, y + 11], [351.2, y + 18]], '#ffffff', 2.6);
    }
    else {
        glass(ctx, 324.7, y, 39, 39);
        icon(ctx, MIC, 344.2, y + 19.5, 24, '#ffffff');
    }
}

const KEYBOARD_H = 336;
/** The dark iPhone keyboard, with the word being typed in the middle of the suggestion bar. */
function keyboard(ctx, y, draft = '') {
    ctx.fillStyle = '#232325';
    ctx.fillRect(0, y, W, KEYBOARD_H);
    const word = String(draft ?? '').trim().split(/\s+/).pop() ?? '';
    if (word)
        text(ctx, `“${ellipsizeRich(F(16, 400), 16, word, 100)}”`, W / 2, y + 28.5, 16, 400, '#ffffff', { align: 'center' });
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(130, y + 11, 0.7, 24);
    ctx.fillRect(260, y + 11, 0.7, 24);
    const key = (x, ky, w, label, dark = false, size = 23) => {
        fillRound(ctx, x, ky + 1, w, 43, 5.5, 'rgba(0,0,0,0.55)');
        fillRound(ctx, x, ky, w, 43, 5.5, dark ? '#454548' : '#6b6b6f');
        if (label)
            text(ctx, label, x + w / 2, ky + (size > 18 ? 29.5 : 27.5), size, 400, '#ffffff', { align: 'center' });
    };
    const top = y + 53;
    [...'qwertyuiop'].forEach((ch, i) => key(3 + i * 38.5, top, 32.5, ch));
    [...'asdfghjkl'].forEach((ch, i) => key(22.3 + i * 38.5, top + 54, 32.5, ch));
    [...'zxcvbnm'].forEach((ch, i) => key(60.8 + i * 38.5, top + 108, 32.5, ch));
    key(3, top + 108, 43.5, '', true);
    stroke(ctx, [[17.5, top + 132], [24.7, top + 121], [32, top + 132], [28, top + 132], [28, top + 139], [21.5, top + 139], [21.5, top + 132], [17.5, top + 132]], '#ffffff', 1.6);
    key(343.5, top + 108, 43.5, '', true);
    stroke(ctx, [[356, top + 129.5], [361.5, top + 122.5], [375, top + 122.5], [375, top + 136.5], [361.5, top + 136.5], [356, top + 129.5]], '#ffffff', 1.6);
    stroke(ctx, [[364.2, top + 126.3], [370.4, top + 132.7]], '#ffffff', 1.5);
    stroke(ctx, [[370.4, top + 126.3], [364.2, top + 132.7]], '#ffffff', 1.5);
    key(3, top + 162, 88, '123', true, 16);
    key(97, top + 162, 196, 'space', false, 16);
    key(299, top + 162, 88, 'return', true, 16);
    // emoji and dictation, then the home bar
    ctx.save();
    ctx.strokeStyle = '#d0d0d4';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.arc(39, y + 293, 11.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(39, y + 294, 6.4, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
    ctx.fillStyle = '#d0d0d4';
    ctx.beginPath();
    ctx.arc(35, y + 289.5, 1.3, 0, Math.PI * 2);
    ctx.arc(43, y + 289.5, 1.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    icon(ctx, MIC, 351, y + 293, 27, '#d0d0d4');
    fillRound(ctx, W / 2 - 67, y + KEYBOARD_H - 13, 134, 5, 2.5, '#ffffff');
}

/** The floating tab bar on the Chats and Calls tabs. */
function tabBar(ctx, active) {
    glass(ctx, 22, 761.7, 346, 60, 30, 'rgba(26,26,28,0.95)');
    const tabs = [['contacts', 'Contacts', ACCOUNT, 27], ['calls', 'Calls', PHONE, 25], ['chats', 'Chats', FORUM, 26], ['settings', 'Settings', COG, 27]];
    tabs.forEach(([key, label, d, size], i) => {
        const cx = 22 + 346 * (i + 0.5) / 4 + (i === 0 ? 4.5 : i === 3 ? -4.5 : 0);
        const on = key === active;
        if (on)
            fillRound(ctx, cx - 45.6, 765.4, 91.2, 52.6, 26.3, 'rgba(0,0,0,0.5)');
        icon(ctx, d, cx, 784.5, size, on ? BLUE : '#ffffff');
        text(ctx, label, cx, 808.6, 10.5, 700, on ? BLUE : '#ffffff', { align: 'center' });
    });
}

/** The top row of a tab: Edit, the title beside your picture, and the round buttons. */
function tabHeader(ctx, { title, me, buttons }) {
    glass(ctx, 16, 57.3, 55.7, 43.4);
    text(ctx, 'Edit', 43.9, 85, 17, 700, '#ffffff', { align: 'center' });
    const tw = measure(F(20.5, 700), title);
    const x = (W - (30.6 + 6 + tw)) / 2;
    const ring = ctx.createLinearGradient(x, 64, x + 30.6, 94.6);
    ring.addColorStop(0, '#34c8e0');
    ring.addColorStop(1, '#4cd964');
    ctx.save();
    ctx.strokeStyle = ring;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.arc(x + 15.3, 79, 14.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    avatar(ctx, me?.avatar ?? null, x + 3.6, 67.3, 23.4, me?.name ?? 'me');
    text(ctx, title, x + 36.6, 86.2, 20.5, 700, '#ffffff');
    if (buttons.includes('story')) {
        glass(ctx, 274.3, 57.3, 43.4, 43.4);
        ctx.save();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(296, 79, 9.6, Math.PI * 0.5, Math.PI * 1.92);
        ctx.stroke();
        ctx.setLineDash([2.6, 3.4]);
        ctx.beginPath();
        ctx.arc(296, 79, 9.6, Math.PI * 1.98, Math.PI * 2.44);
        ctx.stroke();
        ctx.restore();
        stroke(ctx, [[291.6, 79], [300.4, 79]], '#ffffff', 1.9);
        stroke(ctx, [[296, 74.6], [296, 83.4]], '#ffffff', 1.9);
    }
    ctx.fillStyle = BLUE;
    ctx.beginPath();
    ctx.arc(352, 79, 21.7, 0, Math.PI * 2);
    ctx.fill();
    if (buttons.includes('compose'))
        icon(ctx, COMPOSE, 352, 79, 25, '#ffffff');
    else
        icon(ctx, PHONE, 352, 79, 23, '#ffffff');
}

/* ------------------------------------------------------------------ chats tab */

export async function renderFakeTelegramChats(s) {
    await canvasLib();
    const rows = (s.rows ?? []).slice(0, 9);
    const emoji = await preloadEmojiFor(rows.map((r) => `${r.name} ${r.preview}`));
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    tabHeader(ctx, { title: 'Chats', me: s.me, buttons: ['story', 'compose'] });
    fillRound(ctx, 16, 111.3, 358, 43.4, 21.7, CARD);
    const sw = measure(F(17.5, 600), 'Search');
    icon(ctx, SEARCH, (W - sw) / 2 - 12, 133.4, 23, GREY);
    text(ctx, 'Search', (W - sw) / 2 + 12 + sw / 2, 139.3, 17.5, 600, GREY, { align: 'center' });
    let top = 163.3;
    if (s.player) {
        playerBar(ctx, 165.3, s.player);
        top = 208;
    }
    rows.forEach((r, i) => {
        const cy = top + 40 + i * 80;
        avatar(ctx, r.avatar ?? null, 16, cy - 30, 60, r.name);
        const x = 86.7;
        const right = 372.7;
        const stamp = String(r.time ?? '');
        const tw = stamp ? measure(F(16.5, 500), stamp) : 0;
        if (stamp)
            text(ctx, stamp, right, cy - 15, 16.5, 500, GREY, { align: 'right' });
        let nameRight = right - tw - (stamp ? 10 : 0);
        if (r.ticks) {
            ticks(ctx, nameRight + 2, cy - 20.5, BLUE, r.ticks === 'read', 1.25);
            nameRight -= r.ticks === 'read' ? 26 : 20;
        }
        const unread = r.unread && String(r.unread) !== '0' ? String(r.unread) : '';
        let previewRight = right - 6;
        if (unread) {
            const bw = Math.max(23, measure(F(14.5, 700), unread) + 13);
            fillRound(ctx, right - bw, cy + 6.5, bw, 23, 11.5, r.muted ? '#48484c' : BLUE);
            text(ctx, unread, right - bw / 2, cy + 23.2, 14.5, 700, '#ffffff', { align: 'center' });
            previewRight = right - bw - 10;
        }
        const nameMax = nameRight - x - (r.verified ? 22 : 0);
        const name = ellipsizeRich(F(18.5, 700), 18.5, r.name, nameMax);
        text(ctx, name, x, cy - 14.6, 18.5, 700, '#ffffff', { emoji });
        if (r.verified) {
            const bx = x + measureRich(F(18.5, 700), 18.5, name) + 11.5;
            icon(ctx, BADGE, bx, cy - 21, 19, BLUE);
            stroke(ctx, [[bx - 3.6, cy - 20.8], [bx - 1.1, cy - 18.3], [bx + 3.7, cy - 23.6]], '#ffffff', 1.7);
        }
        const lines = wrapRich(F(17, 600), 17, String(r.preview ?? ''), previewRight - x);
        lines.slice(0, 2).forEach((line, n) => {
            const cut = n === 1 && lines.length > 2 ? ellipsizeRich(F(17, 600), 17, `${line} ${lines[2]}`, previewRight - x) : line;
            text(ctx, cut, x, cy + 5.6 + n * 22, 17, 600, GREY, { emoji });
        });
        ctx.fillStyle = 'rgba(255,255,255,0.13)';
        ctx.fillRect(86, cy + 39.6, W - 86 - 16, 0.6);
    });
    const shade = ctx.createLinearGradient(0, 730, 0, H);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(0.55, 'rgba(0,0,0,0.75)');
    shade.addColorStop(1, 'rgba(0,0,0,0.9)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 730, W, H - 730);
    tabBar(ctx, 'chats');
    statusBar(ctx, s);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ calls tab */

export async function renderFakeTelegramCalls(s) {
    await canvasLib();
    const rows = (s.rows ?? []).slice(0, 9);
    const emoji = await preloadEmojiFor(rows.map((r) => r.name));
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    tabHeader(ctx, { title: 'Calls', me: s.me, buttons: ['call'] });
    // All / Missed
    glass(ctx, 107, 113.3, 176, 36.4);
    fillRound(ctx, 110, 116.3, 85, 30.4, 15.2, 'rgba(255,255,255,0.13)');
    text(ctx, 'All', 152.5, 137, 15.5, 700, '#ffffff', { align: 'center' });
    text(ctx, 'Missed', 238, 137, 15.5, 700, GREY, { align: 'center' });
    rows.forEach((r, i) => {
        const cy = 163.3 + 35 + i * 70;
        const missed = r.kind === 'missed';
        avatar(ctx, r.avatar ?? null, 16, cy - 25, 50, r.name);
        const x = 78;
        const date = String(r.date ?? '');
        text(ctx, date, 338, cy + 5.6, 16.5, 500, GREY, { align: 'right' });
        ctx.save();
        ctx.strokeStyle = BLUE;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(360.5, cy, 10.6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        fillRound(ctx, 359.6, cy - 2.2, 1.9, 8, 0.9, BLUE);
        ctx.fillStyle = BLUE;
        ctx.beginPath();
        ctx.arc(360.5, cy - 5.4, 1.3, 0, Math.PI * 2);
        ctx.fill();
        const nameMax = 338 - measure(F(16.5, 500), date) - 12 - x;
        text(ctx, ellipsizeRich(F(18.5, 700), 18.5, r.name, nameMax), x, cy - 4.4, 18.5, 700, missed ? RED : '#ffffff', { emoji });
        // little phone with an arrow, or a camera for a video call
        if (r.video)
            icon(ctx, VIDEO, x + 7.5, cy + 13.4, 16, GREY);
        else
            icon(ctx, PHONE, x + 6.5, cy + 13.6, 13, GREY);
        if (!r.video && r.kind !== 'missed') {
            const out = r.kind === 'outgoing';
            const ax = x + 13.5;
            const ay = cy + 9.5;
            stroke(ctx, out ? [[ax, ay + 4.5], [ax + 4.5, ay]] : [[ax + 4.5, ay], [ax, ay + 4.5]], GREY, 1.4);
            stroke(ctx, out ? [[ax + 1.2, ay], [ax + 4.5, ay], [ax + 4.5, ay + 3.3]] : [[ax, ay + 1.2], [ax, ay + 4.5], [ax + 3.3, ay + 4.5]], GREY, 1.4);
        }
        const label = r.kind === 'missed' ? 'Missed' : r.kind === 'incoming' ? 'Incoming' : 'Outgoing';
        const detail = r.detail ? `${label} (${r.detail})` : label;
        text(ctx, ellipsizeRich(F(15.5, 600), 15.5, detail, 230), x + 22, cy + 18.6, 15.5, 600, GREY);
        ctx.fillStyle = 'rgba(255,255,255,0.13)';
        ctx.fillRect(78, cy + 34.7, W - 78 - 16, 0.6);
    });
    const shade = ctx.createLinearGradient(0, 730, 0, H);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(0.55, 'rgba(0,0,0,0.75)');
    shade.addColorStop(1, 'rgba(0,0,0,0.9)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 730, W, H - 730);
    tabBar(ctx, 'calls');
    statusBar(ctx, s);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ bubbles */

const TXT = 19.5;
const LH = 25.3;
const MAX_TEXT = 315;
const ACCENTS = {
    purple: ['#9c60d2', '#7f49f0', '#3f6df6'],
    blue: ['#4a9bf7', '#3684f6', '#2f6ff0'],
    green: ['#58c96a', '#34b25f', '#1f9a72'],
    pink: ['#f070a8', '#d457c8', '#8c5cf0'],
    orange: ['#f7a54c', '#f07c40', '#e2526c'],
};

function bubblePath(ctx, x, y, w, h, [tl, tr, br, bl]) {
    ctx.beginPath();
    ctx.moveTo(x + tl, y);
    ctx.lineTo(x + w - tr, y);
    ctx.arcTo(x + w, y, x + w, y + tr, tr);
    ctx.lineTo(x + w, y + h - br);
    ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
    ctx.lineTo(x + bl, y + h);
    ctx.arcTo(x, y + h, x, y + h - bl, bl);
    ctx.lineTo(x, y + tl);
    ctx.arcTo(x, y, x + tl, y, tl);
    ctx.closePath();
}
/** The little hook on the last bubble of a run. (x, y) is the bubble's bottom corner; dir 1 = right side. */
function tailPath(ctx, x, y, dir) {
    ctx.beginPath();
    ctx.moveTo(x - dir * 0.2, y - 15);
    ctx.quadraticCurveTo(x + dir * 0.2, y - 4, x + dir * 6.6, y - 0.2);
    ctx.quadraticCurveTo(x - dir * 2, y + 1, x - dir * 11, y - 3.2);
    ctx.closePath();
}

/** Measures one bubble: wrapped text, where the time sits, an optional name line and quoted reply. */
function layBubble(body, { foot, maxText = MAX_TEXT, name = '', reply = null }) {
    const font = F(TXT, 600);
    const rows = wrapRich(font, TXT, String(body ?? ''), maxText);
    if (!rows.length)
        rows.push('');
    const widths = rows.map((r) => measureRich(font, TXT, r));
    const last = widths[widths.length - 1];
    const inline = last + 10 + foot <= maxText;
    let inner = Math.max(...widths, inline ? last + 10 + foot : foot);
    if (name)
        inner = Math.max(inner, Math.min(maxText, measureRich(F(16.5, 700), 16.5, name)));
    let quote = null;
    if (reply) {
        const qn = ellipsizeRich(F(15, 700), 15, reply.name, maxText - 20);
        const qt = ellipsizeRich(F(15, 600), 15, String(reply.text ?? '').replace(/\s+/g, ' '), maxText - 20);
        inner = Math.max(inner, Math.min(maxText, Math.max(measureRich(F(15, 700), 15, qn), measureRich(F(15, 600), 15, qt)) + 16));
        quote = { name: qn, text: qt };
    }
    const headH = (name ? 21 : 0) + (quote ? 54.3 : 0);
    return { rows, inline, w: inner + 21, h: headH + rows.length * LH + 10.1 + (inline ? 0 : 15.5), headH, name, quote };
}

function servicePill(ctx, label, cy, emoji) {
    const shown = ellipsizeRich(F(16, 700), 16, label, 300);
    const w = measureRich(F(16, 700), 16, shown) + 13;
    fillRound(ctx, (W - w) / 2, cy - 11.2, w, 22.4, 11.2, 'rgba(30,26,40,0.86)');
    text(ctx, shown, W / 2, cy + 5.7, 16, 700, '#ffffff', { align: 'center', emoji });
}

/* ------------------------------------------------------------------ one conversation */

export async function renderFakeTelegramChat(s) {
    await canvasLib();
    const peer = { name: String(s.peer?.name || 'user').slice(0, 40), avatar: s.peer?.avatar ?? null, status: s.peer?.status ?? 'last seen recently' };
    const myName = String(s.me?.name || 'You').slice(0, 40);
    const items = (s.items ?? []).slice(-14);
    const emoji = await preloadEmojiFor(peer.name, s.draft ?? '', items.map((m) => `${m.text} ${m.reply?.text ?? ''}`));
    const bubblesOnly = s.frame === 'bubbles';

    const laid = items.map((m, i) => {
        if (m.type === 'service')
            return { ...m, h: 22.4 };
        const stamp = String(m.time ?? '');
        const foot = measure(F(12.5, 500), stamp) + (m.me ? 17 + (m.read ? 4.5 : 0) : 0);
        const reply = m.reply?.text ? { name: m.reply.name || (m.me ? peer.name : myName), text: m.reply.text } : null;
        const next = items[i + 1];
        const prev = items[i - 1];
        const same = (o) => o && o.type !== 'service' && Boolean(o.me) === Boolean(m.me);
        return { ...m, stamp, foot, ...layBubble(m.text, { foot, reply }), first: !same(prev), last: !same(next) };
    });
    const gapAfter = (m, n) => (!n ? 0 : m.type === 'service' || n.type === 'service' ? 7 : Boolean(m.me) === Boolean(n.me) ? 2.7 : 7.7);
    const total = laid.reduce((sum, m, i) => sum + m.h + gapAfter(m, laid[i + 1]), 0);

    const keys = !bubblesOnly && s.keyboard;
    const barY = keys ? H - KEYBOARD_H - 39 - 8.5 : 776.7;
    const height = bubblesOnly ? Math.ceil(total + 28) : H;
    const { canvas, ctx } = await newCanvas(W, height, SCALE);
    wallpaper(ctx, W, height, seedOf(peer.name) % 9973 + 3);

    const grad = ctx.createLinearGradient(0, bubblesOnly ? 0 : 96, 0, bubblesOnly ? Math.max(height, 300) : 776);
    const [c0, c1, c2] = ACCENTS[s.accent] ?? ACCENTS.purple;
    grad.addColorStop(0, c0);
    grad.addColorStop(0.5, c1);
    grad.addColorStop(1, c2);

    let y = bubblesOnly ? 14 : barY - 17.4 - total;
    laid.forEach((m, i) => {
        if (m.type === 'service') {
            servicePill(ctx, m.text, y + 11.2, emoji);
        }
        else {
            const x = m.me ? 380 - m.w : 10;
            const big = 17.5;
            const small = 7;
            const radii = m.me ? [big, m.first ? big : small, m.last ? big : small, big] : [m.first ? big : small, big, big, m.last ? big : small];
            const fill = m.me ? grad : INCOMING;
            ctx.fillStyle = fill;
            if (m.last) {
                tailPath(ctx, m.me ? x + m.w : x, y + m.h, m.me ? 1 : -1);
                ctx.fill();
            }
            bubblePath(ctx, x, y, m.w, m.h, radii);
            ctx.fill();
            let ty = y;
            if (m.quote) {
                const qx = x + 8;
                const qw = m.w - 16;
                ctx.save();
                roundRectPath(ctx, qx, y + 8, qw, 42.4, 6);
                ctx.clip();
                ctx.fillStyle = m.me ? 'rgba(255,255,255,0.17)' : 'rgba(255,255,255,0.085)';
                ctx.fillRect(qx, y + 8, qw, 42.4);
                ctx.fillStyle = m.me ? '#ffffff' : GREEN;
                ctx.fillRect(qx, y + 8, 3, 42.4);
                ctx.restore();
                text(ctx, m.quote.name, qx + 10, y + 24.2, 15, 700, m.me ? '#ffffff' : GREEN, { emoji });
                text(ctx, ellipsizeRich(F(15, 600), 15, m.quote.text, qw - 18), qx + 10, y + 43.6, 15, 600, '#ffffff', { emoji });
                ty += 54.3;
            }
            m.rows.forEach((row, n) => text(ctx, row, x + 10.5, ty + 21.7 + n * LH, TXT, 600, '#ffffff', { emoji }));
            const fy = y + m.h - 7.2;
            const dim = m.me ? 'rgba(255,255,255,0.66)' : 'rgba(255,255,255,0.45)';
            const right = x + m.w - 10.5;
            if (m.me) {
                ticks(ctx, right, fy - 4.2, dim, Boolean(m.read));
                text(ctx, m.stamp, right - 13.5 - (m.read ? 4.5 : 0), fy, 12.5, 500, dim, { align: 'right' });
            }
            else {
                text(ctx, m.stamp, right, fy, 12.5, 500, dim, { align: 'right' });
            }
        }
        y += m.h + gapAfter(m, laid[i + 1]);
    });
    if (bubblesOnly)
        return toPng(canvas);

    chatHeader(ctx, { title: peer.name, sub: peer.status, img: peer.avatar, emoji });
    const fade = ctx.createLinearGradient(0, barY - 22, 0, barY + 60);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,0.85)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, barY - 22, W, 90);
    if (keys)
        keyboard(ctx, H - KEYBOARD_H, s.draft);
    composer(ctx, barY, { mode: 'message', draft: s.draft, emoji });
    statusBar(ctx, s);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ a channel */

export async function renderFakeTelegramChannel(s) {
    await canvasLib();
    const channel = { name: String(s.channel?.name || 'channel').slice(0, 40), avatar: s.channel?.avatar ?? null, sub: s.channel?.sub ?? '1 subscriber' };
    const items = (s.items ?? []).slice(-8);
    const emoji = await preloadEmojiFor(channel.name, items.map((m) => `${m.text} ${m.author ?? ''}`));
    const MAXT = 253;
    const laid = items.map((m) => {
        if (m.type === 'service')
            return { ...m, h: 22.4 };
        const stamp = String(m.time ?? '');
        const views = String(m.views ?? '');
        const foot = measure(F(12.5, 500), stamp) + (views ? measure(F(12.5, 500), views) + 24 : 0);
        return { ...m, stamp, views, ...layBubble(m.text, { foot, maxText: MAXT, name: m.author || channel.name }) };
    });
    const gapAfter = (m, n) => (!n ? 0 : m.type === 'service' && n.type === 'service' ? 6.3 : 7);
    const total = laid.reduce((sum, m, i) => sum + m.h + gapAfter(m, laid[i + 1]), 0);
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    wallpaper(ctx, W, H, seedOf(channel.name) % 9973 + 11);
    const barY = 776.7;
    let y = barY - 17.4 - total;
    laid.forEach((m, i) => {
        if (m.type === 'service') {
            servicePill(ctx, m.text, y + 11.2, emoji);
        }
        else {
            const x = 48.3;
            ctx.fillStyle = INCOMING;
            tailPath(ctx, x, y + m.h, -1);
            ctx.fill();
            bubblePath(ctx, x, y, m.w, m.h, [17.5, 17.5, 17.5, 17.5]);
            ctx.fill();
            text(ctx, ellipsizeRich(F(16.5, 700), 16.5, m.name, MAXT), x + 10.5, y + 20, 16.5, 700, GREEN, { emoji });
            m.rows.forEach((row, n) => text(ctx, row, x + 10.5, y + 21 + 21.7 + n * LH, TXT, 600, '#ffffff', { emoji }));
            const fy = y + m.h - 7.2;
            const right = x + m.w - 10.5;
            const dim = 'rgba(255,255,255,0.45)';
            text(ctx, m.stamp, right, fy, 12.5, 500, dim, { align: 'right' });
            if (m.views) {
                const vx = right - measure(F(12.5, 500), m.stamp) - 5;
                text(ctx, m.views, vx, fy, 12.5, 500, dim, { align: 'right' });
                icon(ctx, EYE, vx - measure(F(12.5, 500), m.views) - 10.5, fy - 4.3, 15, dim);
            }
            avatar(ctx, m.avatar ?? channel.avatar, 7.3, y + m.h - 33.3, 33.3, m.name);
            const sx = Math.min(x + m.w + 9.7, 350);
            ctx.fillStyle = 'rgba(38,34,48,0.95)';
            ctx.beginPath();
            ctx.arc(sx + 14.7, y + m.h - 14.7, 14.7, 0, Math.PI * 2);
            ctx.fill();
            icon(ctx, REPLY, sx + 14.7, y + m.h - 14.7, 19, '#ffffff', { flip: true });
        }
        y += m.h + gapAfter(m, laid[i + 1]);
    });
    chatHeader(ctx, { title: channel.name, sub: channel.sub, img: channel.avatar, emoji });
    if (s.player)
        playerBar(ctx, 111.3, s.player);
    const fade = ctx.createLinearGradient(0, barY - 22, 0, barY + 60);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,0.85)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, barY - 22, W, 90);
    const role = s.role ?? 'admin';
    const poster = [...items].reverse().find((m) => m.type !== 'service');
    composer(ctx, barY, role === 'admin'
        ? { mode: 'broadcast', img: s.me?.avatar ?? poster?.avatar ?? channel.avatar, name: poster?.author || channel.name }
        : { mode: role === 'visitor' ? 'Join' : 'Mute' });
    statusBar(ctx, s);
    return toPng(canvas);
}

/* ------------------------------------------------------------------ profile pages */

function qrIcon(ctx, x, y, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.7;
    for (const [dx, dy] of [[0, 0], [10.6, 0], [0, 10.6]]) {
        roundRectPath(ctx, x + dx, y + dy, 7.6, 7.6, 2);
        ctx.stroke();
    }
    ctx.fillStyle = colour;
    for (const [dx, dy] of [[11, 11], [16.2, 11], [13.6, 13.6], [11, 16.2], [16.2, 16.2]])
        ctx.fillRect(x + dx, y + dy, 2, 2);
    ctx.restore();
}
function barsIcon(ctx, cx, cy, colour) {
    fillRound(ctx, cx - 9, cy - 4.5, 3.4, 9, 1.7, colour);
    fillRound(ctx, cx - 1.7, cy - 10, 3.4, 20, 1.7, colour);
    fillRound(ctx, cx + 5.6, cy - 4.5, 3.4, 9, 1.7, colour);
}
function dotsIcon(ctx, cx, cy, colour) {
    ctx.fillStyle = colour;
    for (const dx of [-8.4, 0, 8.4]) {
        ctx.beginPath();
        ctx.arc(cx + dx, cy, 2.5, 0, Math.PI * 2);
        ctx.fill();
    }
}
const BUTTON_ICONS = {
    'live stream': (ctx, cx, cy, c) => barsIcon(ctx, cx, cy, c),
    mute: (ctx, cx, cy, c) => icon(ctx, BELL, cx, cy, 25, c),
    discuss: (ctx, cx, cy, c) => icon(ctx, CHAT, cx, cy + 0.5, 25, c),
    message: (ctx, cx, cy, c) => icon(ctx, CHAT, cx, cy + 0.5, 25, c),
    more: (ctx, cx, cy, c) => dotsIcon(ctx, cx, cy, c),
    share: (ctx, cx, cy, c) => icon(ctx, REPLY, cx, cy, 24, c, { flip: true }),
    call: (ctx, cx, cy, c) => icon(ctx, PHONE, cx, cy, 23, c),
    video: (ctx, cx, cy, c) => icon(ctx, VIDEO, cx, cy, 27, c),
    join: (ctx, cx, cy, c) => { stroke(ctx, [[cx - 8, cy], [cx + 8, cy]], c, 2.6); stroke(ctx, [[cx, cy - 8], [cx, cy + 8]], c, 2.6); },
};
function profileButtons(ctx, y, labels, overPhoto) {
    labels.slice(0, 4).forEach((label, i) => {
        const x = 16.3 + i * 91.4;
        fillRound(ctx, x, y, 82.7, 57.4, 15, overPhoto ? 'rgba(38,38,40,0.62)' : CARD);
        const colour = overPhoto ? '#ffffff' : '#4a8df8';
        (BUTTON_ICONS[label] ?? BUTTON_ICONS.more)(ctx, x + 41.35, y + 20.2, colour);
        text(ctx, label, x + 41.35, y + 46.2, 11.5, 700, colour, { align: 'center' });
    });
}

/** The "share link / description" card. Returns where it ends. */
function infoCard(ctx, top, rows, emoji) {
    const VAL = 18;
    const laid = rows.map((r) => ({ ...r, lines: wrapRich(F(VAL, 600), VAL, String(r.value ?? ''), r.qr ? 300 : 326).slice(0, 6) }));
    const heights = laid.map((r) => 50 + (Math.max(r.lines.length, 1) - 1) * 20.2 + 18.4);
    const total = heights.reduce((a, b) => a + b, 0);
    fillRound(ctx, 16.3, top, 357.4, total, 26, CARD);
    let y = top;
    laid.forEach((r, i) => {
        text(ctx, r.label, 32.3, y + 27.8, 15, 600, '#ffffff');
        r.lines.forEach((line, n) => text(ctx, line, 32.3, y + 50.2 + n * 20.2, VAL, 600, r.blue ? '#4a8df8' : '#ffffff', { emoji }));
        if (r.qr)
            qrIcon(ctx, 338.6, y + 24.5, '#4a8df8');
        y += heights[i];
        if (i < laid.length - 1) {
            ctx.fillStyle = 'rgba(255,255,255,0.12)';
            ctx.fillRect(32.3, y - 0.3, 326, 0.6);
        }
    });
    return top + total;
}

function slidersIcon(ctx, cx, cy) {
    stroke(ctx, [[cx - 7, cy - 4], [cx + 7, cy - 4]], '#ffffff', 1.8);
    stroke(ctx, [[cx - 7, cy + 4], [cx + 7, cy + 4]], '#ffffff', 1.8);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx - 3.5, cy - 4, 3.1, 0, Math.PI * 2);
    ctx.arc(cx + 3.5, cy + 4, 3.1, 0, Math.PI * 2);
    ctx.fill();
}
/** Administrators / Subscribers / Channel Settings: what the owner sees under the description. */
function adminCard(ctx, top, admin) {
    const rows = [
        ['Administrators', String(admin.admins ?? '1'), ['#6ad36e', '#34b84f'], (cx, cy) => icon(ctx, SHIELD, cx, cy, 20, '#ffffff')],
        ['Subscribers', String(admin.subscribers ?? '1'), ['#5aa9ff', '#2f7ff6'], (cx, cy) => icon(ctx, PEOPLE, cx, cy, 21, '#ffffff')],
        ['Channel Settings', '', ['#ffc34d', '#f59a23'], (cx, cy) => slidersIcon(ctx, cx, cy)],
    ];
    fillRound(ctx, 16.3, top, 357.4, rows.length * 53.8, 26, CARD);
    rows.forEach(([label, count, [a, b], draw], i) => {
        const cy = top + 26.9 + i * 53.8;
        const g = ctx.createLinearGradient(0, cy - 15, 0, cy + 15);
        g.addColorStop(0, a);
        g.addColorStop(1, b);
        fillRound(ctx, 32.3, cy - 14.9, 29.8, 29.8, 7.5, g);
        draw(47.2, cy);
        text(ctx, label, 77.7, cy + 6.9, 19, 600, '#ffffff');
        if (count)
            text(ctx, count, 340, cy + 6.6, 18.5, 500, GREY, { align: 'right' });
        chevron(ctx, 355.5, cy, '#5c5c61', 1, 5.6, 2.1);
        if (i < rows.length - 1) {
            ctx.fillStyle = 'rgba(255,255,255,0.12)';
            ctx.fillRect(76, cy + 26.6, 282.3, 0.6);
        }
    });
}

export async function renderFakeTelegramProfile(s) {
    await canvasLib();
    const name = String(s.name || 'channel').slice(0, 40);
    const sub = String(s.sub ?? '');
    const rows = (s.rows ?? []).filter((r) => String(r.value ?? '').trim());
    const emoji = await preloadEmojiFor(name, rows.map((r) => r.value));
    const photo = s.header === 'photo' && s.avatar;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    const channel = s.kind !== 'user';
    const labels = s.buttons ?? (channel ? (s.admin ? ['live stream', 'mute', 'discuss', 'more'] : ['mute', 'discuss', 'share', 'more']) : ['message', 'call', 'video', 'more']);
    let cardTop;
    if (photo) {
        const PH = 487.4;
        drawCoverImage(ctx, s.avatar, 0, 0, W, PH);
        // the lower part of the photo blurs and darkens under the name (faded in, so there is no edge)
        try {
            const layer = await newCanvas(W, PH, 1);
            layer.ctx.filter = 'blur(22px)';
            drawCoverImage(layer.ctx, s.avatar, -30, -10, W + 60, PH + 40);
            layer.ctx.filter = 'none';
            layer.ctx.globalCompositeOperation = 'destination-in';
            const mask = layer.ctx.createLinearGradient(0, 270, 0, 372);
            mask.addColorStop(0, 'rgba(0,0,0,0)');
            mask.addColorStop(1, 'rgba(0,0,0,1)');
            layer.ctx.fillStyle = mask;
            layer.ctx.fillRect(0, 0, W, PH);
            ctx.drawImage(layer.canvas, 0, 0, W, PH);
        }
        catch { /* no filter support: the gradient below still darkens it */ }
        const soft = ctx.createLinearGradient(0, 290, 0, 350);
        soft.addColorStop(0, 'rgba(0,0,0,0)');
        soft.addColorStop(1, 'rgba(0,0,0,0.34)');
        ctx.fillStyle = soft;
        ctx.fillRect(0, 290, W, 60);
        const dark = ctx.createLinearGradient(0, 350, 0, PH);
        dark.addColorStop(0, 'rgba(0,0,0,0.34)');
        dark.addColorStop(1, 'rgba(0,0,0,0.72)');
        ctx.fillStyle = dark;
        ctx.fillRect(0, 350, W, PH - 350);
        const topShade = ctx.createLinearGradient(0, 0, 0, 120);
        topShade.addColorStop(0, 'rgba(0,0,0,0.38)');
        topShade.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = topShade;
        ctx.fillRect(0, 0, W, 120);
        text(ctx, ellipsizeRich(F(22.5, 700), 22.5, name, 350), 16.3, 367.3, 22.5, 700, '#ffffff', { emoji });
        text(ctx, sub, 16.3, 389.6, 15.5, 600, s.online ? '#7fb6ff' : 'rgba(255,255,255,0.78)');
        profileButtons(ctx, 414.3, labels, true);
        cardTop = 503.3;
    }
    else {
        avatar(ctx, s.avatar ?? null, 145, 69, 100, name);
        text(ctx, ellipsizeRich(F(28, 700), 28, name, 350), W / 2, 204.4, 28, 700, '#ffffff', { align: 'center', emoji });
        text(ctx, sub, W / 2, 228.8, 17, 600, s.online ? '#4a8df8' : GREY, { align: 'center' });
        profileButtons(ctx, 267.3, labels, false);
        cardTop = 357.3;
    }
    const bottom = rows.length ? infoCard(ctx, cardTop, rows, emoji) : cardTop - 24.3;
    if (channel && s.admin)
        adminCard(ctx, bottom + 24.3, s.admin);
    // top buttons
    const over = photo ? 'rgba(24,24,26,0.72)' : undefined;
    glass(ctx, 16, 57.3, 44, 43.4, 21.7, over);
    chevron(ctx, 36.6, 79, '#ffffff', -1, 7.2, 2.5);
    if (s.admin || !channel) {
        if (channel) {
            glass(ctx, 262.3, 57.3, 43.4, 43.4, 21.7, over);
            ctx.save();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.9;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.arc(284, 79, 9.6, Math.PI * 0.5, Math.PI * 1.92);
            ctx.stroke();
            ctx.setLineDash([2.6, 3.4]);
            ctx.beginPath();
            ctx.arc(284, 79, 9.6, Math.PI * 1.98, Math.PI * 2.44);
            ctx.stroke();
            ctx.restore();
            stroke(ctx, [[279.6, 79], [288.4, 79]], '#ffffff', 1.9);
            stroke(ctx, [[284, 74.6], [284, 83.4]], '#ffffff', 1.9);
        }
        if (s.admin || s.own) {
            glass(ctx, 318.3, 57.3, 55.4, 43.4, 21.7, over);
            text(ctx, 'Edit', 346, 85, 17, 700, '#ffffff', { align: 'center' });
        }
    }
    statusBar(ctx, s);
    return toPng(canvas);
}
