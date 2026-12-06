/**
 * The live voice leaderboard as a picture, drawn like Discord's member list (hesis, 2026-11-26: first "their pfps
 * next to their name on the left and their badges on the right", then, with a screenshot of the member list, "more
 * like this with their nameplate, name style, role colour in the server, and tag").
 *
 *   renderVoiceBoard({ rows }) → PNG Buffer
 *   row: { rank, name, time ("3 hours"), avatar (Buffer | null), decorationUrl, plateUrl, plateTint ("#rrggbb"),
 *          style (a name style from nameLookOf: their font, and their top role's colour here), tag ({ tag, badgeUrl }),
 *          badges: ['activedev', 'nitro', …] }
 *
 * Each row: the rank, their server picture with its decoration, their name in their display-name font and their
 * role colour (a gradient for an enhanced role), their server tag as a pill, the time under it after a speaker, and
 * their Discord badges on the right. Their nameplate runs behind the row from the name to the edge, fading in from
 * the left, as Discord draws it. Up to ten rows make one column; more make two. The name, tag and nameplate helpers
 * are the ones `,userinfo`'s strip uses (core/usercard.js), so both read a profile the same way.
 *
 * Since 2026-11-26 ("make this a png not a full image") the picture has no background: a see-through PNG whose rows
 * sit straight on the card, with nameplates fading to see-through. The text is drawn light, for Discord's dark themes.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvasLib, drawCircleImage, ellipsize, fillRound, fontString, loadEmojiImage, loadImage, measure, newCanvas, roundRectPath, toPng } from '../../core/canvaskit.js';
import { fillPath24 } from '../../core/socialkit.js';
import { drawStyledName, nameFont } from '../../core/namestyle.js';
import { runsOf } from '../../core/usercard.js';

const BADGE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'assets', 'badges');
const SANS = 'BountySans, "Noto Sans", sans-serif';
const F = (size, weight = 400) => fontString(SANS, size, { weight });
const SCALE = 2;
/** The member list's own colours. */
/**
 * Light text keeps a soft dark edge: with no panel behind it, a light-theme card would otherwise show white on white.
 * Canvas shadows are not scaled with the drawing, hence the blur times SCALE.
 */
const edged = (ctx, draw) => { ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 3 * SCALE; ctx.shadowOffsetY = 0.5 * SCALE; const out = draw(); ctx.restore(); return out; };
const C = { text: '#f2f3f5', soft: '#b5bac1', mute: '#949ba4', line: 'rgba(255,255,255,0.07)' };
const RANK = ['#f0c674', '#d4d7dc', '#d99a6c'];
const SPEAKER = 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z';
const ONE_COLUMN = 10;
const MAX_BADGES = 5;

/** Badge art, read once and kept (there are about 80 small files). */
const badgeArt = new Map();
async function badgeImage(key) {
    if (!/^[a-z0-9_]+$/.test(key))
        return null;
    if (!badgeArt.has(key)) {
        const buf = await readFile(path.join(BADGE_DIR, `${key}.png`)).catch(() => null);
        badgeArt.set(key, buf ? await loadImage(buf).catch(() => null) : null);
    }
    return badgeArt.get(key);
}
/** Only badges that have art, so the row never shows an empty gap. */
export async function drawableBadges(keys) {
    const out = [];
    for (const key of keys ?? [])
        if (await badgeImage(key))
            out.push(key);
    return out;
}

/** Their name in their style, emoji as pictures. Returns the width drawn. */
async function drawName(ctx, name, x, baseline, size, style) {
    let cx = x;
    for (const run of runsOf(name)) {
        if (run.char) {
            const img = await loadEmojiImage({ char: run.char });
            if (img)
                ctx.drawImage(img, cx + 1, baseline - size * 0.82, size * 0.9, size * 0.9);
            cx += size * 0.9 + 3;
        }
        else {
            cx += drawStyledName(ctx, run.text, cx, baseline, { size, style, fallback: C.text, weight: 600 });
        }
    }
    return cx - x;
}

/** The nameplate behind a row: covering from `x0` to the right edge, fading in from the left. */
function drawPlate(ctx, art, tint, x0, y, x1, h) {
    const w = x1 - x0;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y, w, h);
    ctx.clip();
    if (tint) {
        const g = ctx.createLinearGradient(x0, 0, x1, 0);
        g.addColorStop(0, `${tint}00`);
        g.addColorStop(1, `${tint}38`);
        ctx.fillStyle = g;
        ctx.fillRect(x0, y, w, h);
    }
    if (art?.width && art?.height) {
        const s = Math.max(w / art.width, h / art.height);
        ctx.drawImage(art, x1 - art.width * s, y + (h - art.height * s) / 2, art.width * s, art.height * s);
        // The picture has no background of its own (hesis: "make this a png not a full image"), so the plate fades
        // to see-through on the left instead of into a colour. `destination-in` keeps what is drawn here at the
        // gradient's strength; the clip above keeps it to this row.
        const fade = ctx.createLinearGradient(x0, 0, x1, 0);
        fade.addColorStop(0, 'rgba(0,0,0,0)');
        fade.addColorStop(0.3, 'rgba(0,0,0,0.35)');
        fade.addColorStop(1, 'rgba(0,0,0,1)');
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = fade;
        ctx.fillRect(x0, y, w, h);
        ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
}

export async function renderVoiceBoard({ rows = [] } = {}) {
    await canvasLib();
    const twoCols = rows.length > ONE_COLUMN;
    const PAD = 10;
    const ROW = 72;
    const COL_GAP = 10;
    const colW = twoCols ? 540 : 700;
    const W = PAD * 2 + colW * (twoCols ? 2 : 1) + (twoCols ? COL_GAP : 0);
    const perCol = twoCols ? Math.ceil(rows.length / 2) : rows.length;
    const H = PAD * 2 + perCol * ROW;
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    ctx.save();
    // No panel behind the rows: a see-through PNG, so the list sits on the card itself rather than reading as a
    // picture pasted into it. The rounded clip still trims a nameplate at the corners.
    roundRectPath(ctx, 0, 0, W, H, 22);
    ctx.clip();
    // Everything a row needs from the network, at once (nameplates, decorations and tag badges are cached by address).
    const pics = await Promise.all(rows.map((r) => Promise.all([
        r.avatar ? loadImage(r.avatar, { cache: false }).catch(() => null) : null,
        r.decorationUrl ? loadImage(r.decorationUrl).catch(() => null) : null,
        r.plateUrl ? loadImage(r.plateUrl).catch(() => null) : null,
        r.tag?.badgeUrl ? loadImage(r.tag.badgeUrl).catch(() => null) : null,
    ])));
    for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const [avatar, decoration, plate, tagBadge] = pics[i];
        const col = twoCols && i >= perCol ? 1 : 0;
        const x = PAD + col * (colW + COL_GAP);
        const y = PAD + (i - col * perCol) * ROW;
        const rank = r.rank ?? i + 1;
        const AV = 46;
        const ax = x + 46;
        const ay = y + (ROW - AV) / 2;
        const tx = ax + AV + 16;
        const right = x + colW;
        if (plate)
            drawPlate(ctx, plate, r.plateTint ?? null, tx - 10, y + 1, right, ROW - 2);
        // Rank, picture and decoration.
        ctx.save();
        ctx.font = F(rank > 99 ? 13 : 16, 700);
        ctx.fillStyle = RANK[rank - 1] ?? C.mute;
        ctx.textAlign = 'center';
        edged(ctx, () => ctx.fillText(String(rank), x + 22, y + ROW / 2 + 6));
        ctx.restore();
        drawCircleImage(ctx, avatar, ax, ay, AV, '#5865f2', String(r.name ?? '').match(/[\p{L}\p{N}]/u)?.[0] ?? '?');
        if (decoration) {
            const d = AV * 1.2;
            ctx.drawImage(decoration, ax - (d - AV) / 2, ay - (d - AV) / 2, d, d);
        }
        // Badges on the right, in a dark pill so they read over a nameplate.
        const keys = (r.badges ?? []).slice(0, MAX_BADGES);
        const extra = (r.badges?.length ?? 0) - keys.length;
        const B = 18;
        let pillLeft = right - 12;
        if (keys.length) {
            const imgs = (await Promise.all(keys.map(badgeImage))).filter(Boolean);
            const extraW = extra > 0 ? measure(F(12, 700), `+${extra}`) + 6 : 0;
            const pw = 8 + imgs.length * (B + 4) - 4 + extraW + 8;
            pillLeft = right - 12 - pw;
            fillRound(ctx, pillLeft, y + (ROW - 28) / 2, pw, 28, 9, 'rgba(17,16,20,0.55)');
            let bx = pillLeft + 8;
            for (const img of imgs) {
                const s = Math.min(B / img.width, B / img.height);
                ctx.drawImage(img, bx + (B - img.width * s) / 2, y + (ROW - img.height * s) / 2, img.width * s, img.height * s);
                bx += B + 4;
            }
            if (extraW) {
                ctx.font = F(12, 700);
                ctx.fillStyle = C.soft;
                ctx.fillText(`+${extra}`, bx + 2, y + ROW / 2 + 4.5);
            }
        }
        // The name in their style, then their server tag.
        const size = 19;
        const nameBase = y + 31;
        let tagW = 0;
        const tagFont = F(12.5, 600);
        if (r.tag)
            tagW = 6 + (tagBadge ? 14 + 4 : 0) + measure(tagFont, r.tag.tag) + 7;
        const room = Math.max(60, pillLeft - 12 - tx - (r.tag ? tagW + 8 : 0));
        const shown = ellipsize(nameFont(r.style, size, { weight: 600 }), r.name ?? 'Unknown', room);
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = 3 * SCALE;
        ctx.shadowOffsetY = 0.5 * SCALE;
        const nw = await drawName(ctx, shown, tx, nameBase, size, r.style);
        ctx.restore();
        if (r.tag) {
            const px = tx + nw + 8;
            const py = nameBase - 15;
            fillRound(ctx, px, py, tagW, 20, 6, 'rgba(255,255,255,0.09)');
            let cx = px + 6;
            if (tagBadge) {
                ctx.drawImage(tagBadge, cx, py + 3, 14, 14);
                cx += 18;
            }
            ctx.font = tagFont;
            ctx.fillStyle = C.text;
            edged(ctx, () => ctx.fillText(r.tag.tag, cx, py + 14.5));
        }
        // Their time in voice, after a speaker, where Discord shows what someone is doing.
        edged(ctx, () => {
            fillPath24(ctx, SPEAKER, tx + 8, y + 50, 15, C.soft);
            ctx.font = F(14.5, 500);
            ctx.fillStyle = C.soft;
            ctx.fillText(r.time ?? '', tx + 21, y + 55);
        });
        // A hairline between rows, from the name to the edge, as in Discord's list.
        if (i - col * perCol < perCol - 1 && i < rows.length - 1) {
            ctx.fillStyle = C.line;
            ctx.fillRect(tx, y + ROW - 0.5, right - tx, 1);
        }
    }
    ctx.restore();
    return toPng(canvas);
}
