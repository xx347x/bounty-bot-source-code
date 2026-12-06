/**
 * bounty's leaderboard pictures (2026-11-28), laid out like chess.com's leaderboard (hesis sent a screenshot of it:
 * "I want there to be an Elo leaderboard, make it like shown. As an image"): a dark table, gold, silver and bronze
 * tiles for the top three and "#4" after them, a square avatar, a small red title tag (GM, IM… on the Elo boards),
 * the name in bold and the score on the right. The joke-meter boards (`,bitches top`, `,iq top`…) and the arcade
 * wins boards use it too, so every board looks the same ("I want them to be in images tho, no plain text").
 *
 *   renderLeaderboard({ title, subtitle, column, rows: [{ rank, name, avatar, tag, value, me }], footer, empty })
 *
 * `avatar` is a URL or null (then a coloured square with their initial); `me` lightly marks the reader's own row.
 */
import { canvasLib, fillRound, loadImage, measure, newCanvas, roundRectPath, toPng } from './canvaskit.js';

const W = 640;
const PAD = 20;
const ROW = 72;
const HEAD = 54;
const FONT = 'BountyPoppins, BountyDiscord, BountySans, "Noto Sans", Arial, sans-serif';
const f = (size, weight = 700) => `${weight} ${size}px ${FONT}`;
const C = {
    page: '#312e2b', table: '#262421', rowA: '#262421', rowB: '#2b2926', me: '#3a3631', line: '#3c3935',
    text: '#ffffff', muted: '#bababa', faint: '#989795',
    gold: '#f6c234', goldEdge: '#ffe08a', silver: '#c6c5c3', silverEdge: '#e8e7e5', bronze: '#a66220', bronzeEdge: '#c27a2f',
    tag: '#7c2a2a', tagText: '#ffffff',
};
const SWATCH = ['#5865f2', '#eb459e', '#3ba55c', '#faa61a', '#ed4245', '#9b59b6', '#1abc9c', '#e67e22'];

function fitted(ctx, text, font, max) {
    ctx.font = font;
    if (ctx.measureText(text).width <= max)
        return text;
    let s = text;
    while (s.length > 1 && ctx.measureText(`${s}…`).width > max)
        s = s.slice(0, -1);
    return `${s}…`;
}

function rankTile(ctx, rank, x, y) {
    const size = 40;
    const style = rank === 1 ? [C.gold, C.goldEdge, C.text] : rank === 2 ? [C.silver, C.silverEdge, C.text] : rank === 3 ? [C.bronze, C.bronzeEdge, C.gold] : null;
    if (!style) {
        ctx.font = f(rank >= 100 ? 15 : 19);
        ctx.fillStyle = C.muted;
        ctx.textAlign = 'center';
        ctx.fillText(`#${rank}`, x + size / 2, y + size / 2 + 7);
        ctx.textAlign = 'left';
        return;
    }
    const [fill, edge, ink] = style;
    fillRound(ctx, x, y, size, size, 4, fill);
    // A lighter rim on top and left, as the tiles on chess.com have.
    ctx.save();
    roundRectPath(ctx, x, y, size, size, 4);
    ctx.clip();
    ctx.fillStyle = edge;
    ctx.fillRect(x, y, size, 2);
    ctx.fillRect(x, y, 2, size);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(x, y + size - 3, size, 3);
    ctx.restore();
    ctx.font = f(24, 800);
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillText(String(rank), x + size / 2 + 1, y + size / 2 + 10);
    ctx.fillStyle = ink;
    ctx.fillText(String(rank), x + size / 2, y + size / 2 + 9);
    ctx.textAlign = 'left';
}

function avatarSquare(ctx, img, x, y, size, name) {
    ctx.save();
    roundRectPath(ctx, x, y, size, size, 4);
    ctx.clip();
    if (img) {
        ctx.drawImage(img, x, y, size, size);
    }
    else {
        const letter = String(name || '?').trim()[0]?.toUpperCase() ?? '?';
        ctx.fillStyle = SWATCH[(letter.codePointAt(0) ?? 0) % SWATCH.length];
        ctx.fillRect(x, y, size, size);
        ctx.font = f(Math.round(size * 0.48));
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(letter, x + size / 2, y + size / 2 + size * 0.17);
        ctx.textAlign = 'left';
    }
    ctx.restore();
}

/** The picture, as PNG bytes. */
export async function renderLeaderboard({ title, subtitle = '', column = 'Score', rows = [], footer = '', empty = 'Nobody is on this board yet.' }) {
    await canvasLib();
    const avatars = await Promise.all(rows.map((r) => (r.avatar ? loadImage(r.avatar).catch(() => null) : null)));
    const top = subtitle ? 86 : 64;
    const body = rows.length ? rows.length * ROW : 90;
    const H = top + HEAD + body + (footer ? 48 : 16) + PAD;
    const { canvas, ctx } = await newCanvas(W, H, 2);
    ctx.fillStyle = C.page;
    ctx.fillRect(0, 0, W, H);

    // Title and the line under it.
    ctx.fillStyle = C.text;
    ctx.font = f(24, 800);
    ctx.fillText(fitted(ctx, title, f(24, 800), W - PAD * 2), PAD, 42);
    if (subtitle) {
        ctx.fillStyle = C.faint;
        ctx.font = f(14, 500);
        ctx.fillText(fitted(ctx, subtitle, f(14, 500), W - PAD * 2), PAD, 68);
    }

    // The table.
    const tx = PAD, tw = W - PAD * 2, ty = top;
    const tableH = HEAD + body;
    ctx.save();
    roundRectPath(ctx, tx, ty, tw, tableH, 8);
    ctx.clip();
    ctx.fillStyle = C.table;
    ctx.fillRect(tx, ty, tw, tableH);
    // Header row: "Player" over the names, the score's name over the scores.
    const rankX = tx + 28, avX = tx + 92, nameX = avX + 56, valueR = tx + tw - 24;
    ctx.fillStyle = '#211f1c';
    ctx.fillRect(tx, ty, tw, HEAD);
    ctx.font = f(17, 700);
    ctx.fillStyle = C.muted;
    ctx.fillText('Player', nameX, ty + HEAD / 2 + 6);
    ctx.textAlign = 'right';
    ctx.fillText(column, valueR, ty + HEAD / 2 + 6);
    ctx.textAlign = 'left';

    if (!rows.length) {
        ctx.font = f(16, 500);
        ctx.fillStyle = C.faint;
        ctx.textAlign = 'center';
        ctx.fillText(empty, tx + tw / 2, ty + HEAD + body / 2 + 6);
        ctx.textAlign = 'left';
    }
    rows.forEach((r, i) => {
        const y = ty + HEAD + i * ROW;
        ctx.fillStyle = r.me ? C.me : i % 2 ? C.rowB : C.rowA;
        ctx.fillRect(tx, y, tw, ROW);
        rankTile(ctx, r.rank, rankX, y + (ROW - 40) / 2);
        avatarSquare(ctx, avatars[i], avX, y + (ROW - 44) / 2, 44, r.name);
        // Score first, so the name knows how much room it has.
        ctx.font = f(19, 800);
        const value = String(r.value ?? '');
        const valueW = Math.min(measure(f(19, 800), value), 200);
        ctx.fillStyle = C.text;
        ctx.textAlign = 'right';
        ctx.fillText(fitted(ctx, value, f(19, 800), 200), valueR, y + ROW / 2 + 7);
        ctx.textAlign = 'left';
        let x = nameX;
        if (r.tag) {
            ctx.font = f(13, 800);
            const w = measure(f(13, 800), r.tag) + 12;
            fillRound(ctx, x, y + ROW / 2 - 12, w, 24, 4, C.tag);
            ctx.fillStyle = C.tagText;
            ctx.fillText(r.tag, x + 6, y + ROW / 2 + 5);
            x += w + 9;
        }
        ctx.fillStyle = C.text;
        ctx.font = f(19, 700);
        ctx.fillText(fitted(ctx, String(r.name || 'someone'), f(19, 700), valueR - valueW - 24 - x), x, y + ROW / 2 + 7);
        if (i)
            ctx.fillStyle = C.line, ctx.fillRect(tx, y, tw, 1);
    });
    ctx.restore();

    if (footer) {
        ctx.font = f(14, 500);
        ctx.fillStyle = C.faint;
        ctx.fillText(fitted(ctx, footer, f(14, 500), W - PAD * 2), PAD, ty + tableH + 32);
    }
    return toPng(canvas);
}
