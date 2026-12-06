/**
 * "Your role is ..." card renderer (canvas), used by `/generate imposter`.
 *
 * A black 16:9 card with a small line of pixel text, the role in big pixel letters, a picture
 * underneath (the person's avatar, or an uploaded image, drawn as chunky pixels) and an optional
 * caption. No game artwork is drawn: the picture is always the person's own avatar or an image they
 * supply. No watermark; the disclosure sits in the card under the image (see fakegen.js).
 *
 * renderFakeImposter(s) → PNG Buffer
 *
 * s: {
 *   role?: 'imposter' | 'crewmate',  (sets the word and the colour)
 *   word?: string,                   (replaces the big word)
 *   colour?: string,                 (hex; replaces the role colour)
 *   caption?: string,                (small line under the picture)
 *   figure?: Image | null,           (the picture; null = no picture)
 *   pixelate?: boolean,              (chunky pixels, on by default)
 * }
 */
import { canvasLib, fontString, measure, newCanvas, toPng } from './canvaskit.js';

const W = 860;
const H = 484;
const FAMILY = 'BountyPixel, "Pixelify Sans", "Press Start 2P", monospace';

export const IMPOSTER_ROLES = {
    imposter: { word: 'imposter', colour: '#d41717' },
    crewmate: { word: 'crewmate', colour: '#8cf2ff' },
};

/** Draws `text` centred at `cx`, one letter at a time so the spacing is the same everywhere. */
function spaced(ctx, text, cx, y, gap) {
    const chars = [...text];
    const widths = chars.map((c) => ctx.measureText(c).width);
    const total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, chars.length - 1);
    let x = cx - total / 2;
    chars.forEach((c, i) => {
        ctx.fillText(c, x, y);
        x += widths[i] + gap;
    });
}

const spacedWidth = (ctx, text, gap) => {
    const chars = [...text];
    return chars.reduce((a, c) => a + ctx.measureText(c).width, 0) + gap * Math.max(0, chars.length - 1);
};

/** Largest size (px, whole numbers) at which the word still fits in `maxW`. */
function fitSize(ctx, text, start, min, maxW, gapOf) {
    for (let size = start; size > min; size -= 2) {
        ctx.font = fontString(FAMILY, size, { weight: 700 });
        if (spacedWidth(ctx, text, gapOf(size)) <= maxW)
            return size;
    }
    return min;
}

/** The picture as a chunky-pixel circle with a ring, centred at (cx, cy). */
async function drawFigure(ctx, img, cx, cy, size, colour, pixelate) {
    const { createCanvas } = await canvasLib();
    const r = size / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = '#0b0b0b';
    ctx.fillRect(cx - r, cy - r, size, size);
    // Cover-fit the picture into a square first, so wide images are cropped rather than squashed.
    const side = Math.min(img.width, img.height);
    const sx = (img.width - side) / 2;
    const sy = (img.height - side) / 2;
    if (pixelate) {
        const cells = 32;
        const small = createCanvas(cells, cells);
        const sctx = small.getContext('2d');
        sctx.imageSmoothingEnabled = true;
        sctx.drawImage(img, sx, sy, side, side, 0, 0, cells, cells);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(small, cx - r, cy - r, size, size);
        ctx.imageSmoothingEnabled = true;
    }
    else {
        ctx.drawImage(img, sx, sy, side, side, cx - r, cy - r, size, size);
    }
    ctx.restore();
    ctx.lineWidth = 5;
    ctx.strokeStyle = colour;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 2.5, 0, Math.PI * 2);
    ctx.stroke();
}

export async function renderFakeImposter(s) {
    await canvasLib();
    const role = IMPOSTER_ROLES[s.role] ?? IMPOSTER_ROLES.imposter;
    const colour = s.colour || role.colour;
    const word = String(s.word || role.word).slice(0, 24);
    const caption = String(s.caption ?? '').trim().slice(0, 80);
    const figure = s.figure ?? null;

    const { canvas, ctx } = await newCanvas(W, H, 2);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = colour;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    // Vertical layout. With a picture: title near the top, picture in the middle, caption at the bottom.
    // Without one, the block is centred.
    const hasFigure = Boolean(figure);
    const titleY = hasFigure ? 88 : 150;
    const wordY = hasFigure ? 178 : 270;
    const figureCy = 330;
    const figureSize = 150;

    ctx.font = fontString(FAMILY, 40, { weight: 700 });
    spaced(ctx, 'Your role is', W / 2, titleY, 2);

    const gap = (size) => Math.round(size * 0.07);
    const size = fitSize(ctx, word, 108, 36, W - 60, gap);
    ctx.font = fontString(FAMILY, size, { weight: 700 });
    spaced(ctx, word, W / 2, wordY, gap(size));

    if (hasFigure)
        await drawFigure(ctx, figure, W / 2, figureCy, figureSize, colour, s.pixelate !== false);

    if (caption) {
        let cs = 32;
        ctx.font = fontString(FAMILY, cs, { weight: 700 });
        while (cs > 14 && measure(ctx.font, caption) > W - 80) {
            cs -= 2;
            ctx.font = fontString(FAMILY, cs, { weight: 700 });
        }
        spaced(ctx, caption, W / 2, hasFigure ? 449 : 350, 1);
    }
    return toPng(canvas);
}
