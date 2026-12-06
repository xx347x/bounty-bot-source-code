/**
 * Fake Discord "You broke Discord's rules" notice, used by `/generate fake-report`.
 *
 * Draws the Safety notice Discord shows after a message is removed: the title with the
 * reason in bold, YOUR RECENT ACTIVITY (the message, its author, server tag and time in a
 * bordered box), and WHAT THIS MEANS FOR YOU (the restriction bullets). Sizes and colours
 * were measured from a real 920px screenshot, so the default picture is 920 wide like it.
 * No watermark; the disclosure sits in the card under the image (see fakegen.js), the same
 * as every other generator, and media consent applies to the person shown.
 *
 * renderFakeReport(s) → PNG Buffer
 *
 * s: {
 *   theme?: 'dark' | 'light',
 *   reason: string,                       (the bold part of the title)
 *   name, nameColour?: string|null, avatar?: Image,
 *   clanTag?: { tag, badge?: Image } | null,
 *   time: string, message: string,
 *   bullets: string[],                    (already worded, dates filled in)
 * }
 */
import { canvasLib, drawCircleImage, ellipsize, fillRound, fontString, measure, newCanvas, roundRectPath, toPng } from './canvaskit.js';

const W = 920;
const LEFT = 40;
const RIGHT = 880;
const FAMILY = '"gg sans", BountySans, "Noto Sans", Arial, sans-serif';

const PALETTES = {
    dark: {
        bg: '#313338', title: '#ffffff', eyebrow: '#949ba4', border: '#46484d', name: '#ffffff', time: '#949ba4',
        text: '#dcddde', bullet: '#dcddde', pill: '#41434a', pillText: '#ffffff',
    },
    light: {
        bg: '#ffffff', title: '#060607', eyebrow: '#5c5e66', border: '#dfe0e3', name: '#060607', time: '#5c5e66',
        text: '#313338', bullet: '#313338', pill: '#ebebed', pillText: '#060607',
    },
};

const F = {
    title: fontString(FAMILY, 38, { weight: 400 }),
    titleBold: fontString(FAMILY, 38, { weight: 700 }),
    eyebrow: fontString(FAMILY, 20, { weight: 600 }),
    name: fontString(FAMILY, 26, { weight: 400 }),
    tag: fontString(FAMILY, 19, { weight: 700 }),
    time: fontString(FAMILY, 19, { weight: 400 }),
    message: fontString(FAMILY, 27, { weight: 400 }),
    bullet: fontString(FAMILY, 25, { weight: 400 }),
};

/** Greedy word wrap that also breaks words longer than a line. */
function wrap(font, text, maxWidth, maxLines = 99) {
    const lines = [];
    for (const para of String(text ?? '').split(/\r?\n/)) {
        let line = '';
        for (const word of para.split(/\s+/).filter(Boolean)) {
            let w = word;
            while (measure(font, w) > maxWidth) {
                let cut = w.length - 1;
                while (cut > 1 && measure(font, w.slice(0, cut)) > maxWidth)
                    cut -= 1;
                if (line) {
                    lines.push(line);
                    line = '';
                }
                lines.push(w.slice(0, cut));
                w = w.slice(cut);
            }
            const next = line ? `${line} ${w}` : w;
            if (line && measure(font, next) > maxWidth) {
                lines.push(line);
                line = w;
            }
            else
                line = next;
        }
        lines.push(line);
    }
    if (lines.length > maxLines) {
        const kept = lines.slice(0, maxLines);
        kept[maxLines - 1] = ellipsize(font, `${kept[maxLines - 1]} …`, maxWidth);
        return kept;
    }
    return lines;
}

/**
 * The title is two weights on one run of text ("You broke Discord's rules for **spam**").
 * Words are laid out one by one so the bold part wraps with the rest.
 */
function titleLines(reason, maxWidth) {
    const words = [
        ...'You broke Discord\'s rules for'.split(' ').map((w) => ({ w, bold: false })),
        ...String(reason || 'Spam').split(/\s+/).filter(Boolean).map((w) => ({ w, bold: true })),
    ];
    const lines = [[]];
    let x = 0;
    const space = measure(F.title, ' ');
    for (const word of words) {
        const font = word.bold ? F.titleBold : F.title;
        let text = word.w;
        if (measure(font, text) > maxWidth)
            text = ellipsize(font, text, maxWidth);
        const width = measure(font, text);
        const cur = lines[lines.length - 1];
        if (cur.length && x + space + width > maxWidth) {
            lines.push([]);
            x = 0;
        }
        const line = lines[lines.length - 1];
        if (line.length)
            x += space;
        line.push({ text, font, x });
        x += width;
    }
    return lines.slice(0, 3);
}

/** A small cut diamond, for a server tag with no badge picture. */
function gem(ctx, x, y, size) {
    const s = size;
    ctx.save();
    const facets = [
        ['#e9eaec', [[0.5, 0.18], [0.78, 0.18], [0.66, 0.38], [0.5, 0.38]]],
        ['#ffffff', [[0.22, 0.18], [0.5, 0.18], [0.5, 0.38], [0.34, 0.38]]],
        ['#c7c9cd', [[0.06, 0.38], [0.34, 0.38], [0.5, 0.9]]],
        ['#f4f5f6', [[0.34, 0.38], [0.66, 0.38], [0.5, 0.9]]],
        ['#aeb1b6', [[0.66, 0.38], [0.94, 0.38], [0.5, 0.9]]],
        ['#d9dbde', [[0.06, 0.38], [0.22, 0.18], [0.34, 0.38]]],
        ['#bfc2c6', [[0.78, 0.18], [0.94, 0.38], [0.66, 0.38]]],
    ];
    for (const [colour, pts] of facets) {
        ctx.fillStyle = colour;
        ctx.beginPath();
        pts.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * s, y + py * s) : ctx.moveTo(x + px * s, y + py * s)));
        ctx.closePath();
        ctx.fill();
    }
    ctx.strokeStyle = '#6d7076';
    ctx.lineWidth = Math.max(1, s / 14);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x + 0.22 * s, y + 0.18 * s);
    ctx.lineTo(x + 0.78 * s, y + 0.18 * s);
    ctx.lineTo(x + 0.94 * s, y + 0.38 * s);
    ctx.lineTo(x + 0.5 * s, y + 0.9 * s);
    ctx.lineTo(x + 0.06 * s, y + 0.38 * s);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
}

/** The server tag pill ("💎 HOF"). Returns its width. */
function drawTag(ctx, p, x, top, tag) {
    const textW = measure(F.tag, tag.tag);
    const icon = 22;
    const w = 9 + icon + 6 + textW + 10;
    fillRound(ctx, x, top, w, 31, 8, p.pill);
    if (tag.badge)
        ctx.drawImage(tag.badge, x + 9, top + 4.5, icon, icon);
    else if (tag.gem !== false)
        gem(ctx, x + 8, top + 2, icon + 3);
    ctx.font = F.tag;
    ctx.fillStyle = p.pillText;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(tag.tag, x + 9 + icon + 6, top + 23);
    return w;
}

export async function renderFakeReport(s) {
    await canvasLib();
    const p = PALETTES[s.theme] ?? PALETTES.dark;
    const title = titleLines(s.reason, RIGHT - LEFT);
    const messageLines = wrap(F.message, s.message || ' ', RIGHT - 152 - 24, 4);
    const bulletLines = (s.bullets ?? []).map((b) => wrap(F.bullet, b, RIGHT - 72, 3));

    // ---- vertical layout, measured from the screenshot (title baseline 101, box 201-321, bullets 56 apart)
    const TITLE_PITCH = 48;
    const titleBase = 101;
    const shift = (title.length - 1) * TITLE_PITCH;
    const eyebrow1 = 169 + shift;
    const boxTop = 201 + shift;
    const extraMsg = (messageLines.length - 1) * 36;
    const boxH = 121 + extraMsg;
    const eyebrow2 = boxTop + boxH + 54;
    let y = eyebrow2 + 59;
    const placed = bulletLines.map((lines) => {
        const at = y;
        y += 56 + (lines.length - 1) * 46;
        return { lines, at };
    });
    const H = Math.max(y + 11, eyebrow2 + 60);

    const { canvas, ctx } = await newCanvas(W, H, 1);
    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic';

    // ---- title
    title.forEach((line, i) => {
        for (const part of line) {
            ctx.font = part.font;
            ctx.fillStyle = p.title;
            ctx.fillText(part.text, LEFT + part.x, titleBase + i * TITLE_PITCH);
        }
    });

    const eyebrow = (text, base) => {
        ctx.font = F.eyebrow;
        ctx.fillStyle = p.eyebrow;
        let x = LEFT;
        // Discord's eyebrow headings are spaced out slightly (0.02em).
        for (const ch of text) {
            ctx.fillText(ch, x, base);
            x += measure(F.eyebrow, ch);
        }
    };

    // ---- YOUR RECENT ACTIVITY
    eyebrow('YOUR RECENT ACTIVITY', eyebrow1);
    ctx.save();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 2;
    roundRectPath(ctx, LEFT + 1, boxTop + 1, RIGHT - LEFT - 1, boxH - 1, 16);
    ctx.stroke();
    ctx.restore();

    const avatarTop = boxTop + 20;
    drawCircleImage(ctx, s.avatar ?? null, 60, avatarTop, 72, '#5865f2', s.name);
    const nameBase = boxTop + 50;
    ctx.font = F.name;
    ctx.fillStyle = s.nameColour || p.name;
    const nameText = ellipsize(F.name, s.name || 'Someone', 360);
    ctx.fillText(nameText, 152, nameBase);
    let x = 152 + measure(F.name, nameText) + 14;
    if (s.clanTag?.tag)
        x += drawTag(ctx, p, x, boxTop + 25, s.clanTag) + 13;
    else
        x += 1;
    ctx.font = F.time;
    ctx.fillStyle = p.time;
    ctx.fillText(s.time || '', x, nameBase);
    ctx.font = F.message;
    ctx.fillStyle = p.text;
    messageLines.forEach((line, i) => ctx.fillText(line, 153, boxTop + 88 + i * 36));

    // ---- WHAT THIS MEANS FOR YOU
    eyebrow('WHAT THIS MEANS FOR YOU', eyebrow2);
    ctx.font = F.bullet;
    for (const b of placed) {
        ctx.fillStyle = p.bullet;
        ctx.beginPath();
        ctx.arc(46.5, b.at - 7.5, 6.5, 0, Math.PI * 2);
        ctx.fill();
        b.lines.forEach((line, i) => ctx.fillText(line, 72, b.at + i * 46));
    }
    return toPng(canvas);
}
