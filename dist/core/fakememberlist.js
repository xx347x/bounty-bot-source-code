/**
 * Fake Discord member list, used by `/generate fake-member-list`.
 *
 * Draws the right-hand member list the way Discord shows it: a round avatar with its
 * status dot cut into the corner (online, idle moon, do-not-disturb bar, offline ring,
 * streaming), the name (role colour when it has one, dimmed when offline) and an optional
 * activity line, with an optional "ONLINE — 2" heading. Measured from a real 582px
 * screenshot, which is Discord's list at 2x: 64px avatars, 88px rows.
 *
 * renderFakeMemberList(s) → PNG Buffer
 *
 * s: {
 *   theme?: 'dark' | 'light' | 'amoled',
 *   header?: string | null,
 *   people: [{ name, avatar?: Image, status: 'online'|'idle'|'dnd'|'offline'|'streaming', colour?: string|null, activity?: string }],
 * }
 */
import { canvasLib, drawCircleImage, ellipsize, fontString, measure, newCanvas, toPng } from './canvaskit.js';

const FAMILY = '"gg sans", BountySans, "Noto Sans", Arial, sans-serif';
const MIN_W = 582;
const PAD_X = 48;
const PAD_Y = 28;
const AV = 64;
const ROW = 88;
const NAME_X = PAD_X + AV + 24;

const PALETTES = {
    dark: { bg: '#121214', name: '#dbdee1', offline: '#abacb2', activity: '#949ba4', header: '#949ba4' },
    amoled: { bg: '#000000', name: '#dbdee1', offline: '#a2a3a9', activity: '#949ba4', header: '#949ba4' },
    light: { bg: '#f2f3f5', name: '#313338', offline: '#80848e', activity: '#5c5e66', header: '#5c5e66' },
};
export const STATUS_COLOURS = { online: '#23a55a', idle: '#f0b232', dnd: '#f23f43', offline: '#80848e', streaming: '#593695' };

const F = {
    name: fontString(FAMILY, 28, { weight: 500 }),
    activity: fontString(FAMILY, 22, { weight: 400 }),
    header: fontString(FAMILY, 22, { weight: 600 }),
};

/** The status dot, with the ring of background around it that cuts it out of the avatar. */
function statusDot(ctx, status, cx, cy, bg) {
    const r = 10;
    const colour = STATUS_COLOURS[status] ?? STATUS_COLOURS.offline;
    ctx.save();
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = bg;
    if (status === 'offline') {
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
        ctx.fill();
    }
    else if (status === 'idle') {
        ctx.beginPath();
        ctx.arc(cx - r * 0.42, cy - r * 0.42, r * 0.62, 0, Math.PI * 2);
        ctx.fill();
    }
    else if (status === 'dnd') {
        const w = r * 1.25;
        const h = r * 0.45;
        ctx.beginPath();
        ctx.moveTo(cx - w / 2 + h / 2, cy - h / 2);
        ctx.arcTo(cx + w / 2, cy - h / 2, cx + w / 2, cy + h / 2, h / 2);
        ctx.arcTo(cx + w / 2, cy + h / 2, cx - w / 2, cy + h / 2, h / 2);
        ctx.arcTo(cx - w / 2, cy + h / 2, cx - w / 2, cy - h / 2, h / 2);
        ctx.arcTo(cx - w / 2, cy - h / 2, cx + w / 2, cy - h / 2, h / 2);
        ctx.closePath();
        ctx.fill();
    }
    else if (status === 'streaming') {
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.3, cy - r * 0.45);
        ctx.lineTo(cx + r * 0.5, cy);
        ctx.lineTo(cx - r * 0.3, cy + r * 0.45);
        ctx.closePath();
        ctx.fill();
    }
    ctx.restore();
}

export async function renderFakeMemberList(s) {
    await canvasLib();
    const p = PALETTES[s.theme] ?? PALETTES.dark;
    const people = (s.people ?? []).slice(0, 12);
    const header = s.header ? String(s.header).toUpperCase() : null;
    const widest = Math.max(0, ...people.map((m) => Math.max(measure(F.name, m.name ?? ''), m.activity ? measure(F.activity, m.activity) : 0)));
    const W = Math.min(900, Math.max(MIN_W, Math.ceil(NAME_X + widest + PAD_X)));
    const top = PAD_Y + (header ? 52 : 0);
    const H = top + people.length * ROW - (ROW - AV) + PAD_Y;

    const { canvas, ctx } = await newCanvas(W, H, 1);
    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic';
    if (header) {
        ctx.font = F.header;
        ctx.fillStyle = p.header;
        ctx.fillText(ellipsize(F.header, header, W - PAD_X * 2), PAD_X - 4, PAD_Y + 22);
    }
    const maxName = W - NAME_X - 24;
    people.forEach((m, i) => {
        const y = top + i * ROW;
        drawCircleImage(ctx, m.avatar ?? null, PAD_X, y, AV, '#5865f2', m.name);
        statusDot(ctx, m.status ?? 'offline', PAD_X + 54, y + 54, p.bg);
        const offline = (m.status ?? 'offline') === 'offline';
        ctx.font = F.name;
        ctx.fillStyle = m.colour && !offline ? m.colour : offline ? p.offline : p.name;
        const nameBase = m.activity ? y + 30 : y + 41;
        ctx.fillText(ellipsize(F.name, m.name ?? 'Someone', maxName), NAME_X, nameBase);
        if (m.activity) {
            ctx.font = F.activity;
            ctx.fillStyle = p.activity;
            ctx.fillText(ellipsize(F.activity, m.activity, maxName), NAME_X, y + 60);
        }
    });
    return toPng(canvas);
}
