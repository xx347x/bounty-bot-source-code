/**
 * Fake Discord application card renderer (canvas), used by `/generate discord-apply`.
 *
 * Draws the application review card a whitelist/apply bot shows: the applicant (avatar, name,
 * username, close button), a status box (Approved / Denied / Pending, who and when, the reason),
 * an "Agreed to Rules" row, the form questions and answers, and an Account box with the Discord
 * join date and the application date. Sizes and colours were measured from a real screenshot
 * (the default picture is 680 wide, like it). No watermark; the disclosure sits in the card under
 * the image (see fakegen.js).
 *
 * renderFakeApply(s) → PNG Buffer
 *
 * s: {
 *   theme?: 'dark' | 'light',
 *   name, username, avatar?: Image,
 *   status?: 'approved' | 'denied' | 'pending',
 *   by?: string, date?: string, reason?: string,
 *   rules?: boolean            (the "Agreed to Rules" row; default true),
 *   questions: [{ q, a }],     (up to 5),
 *   joined?: string, applied?: string,
 * }
 */
import {
    DISPLAY_FONTS, canvasLib, drawCircleImage, ellipsize, fillRound, fontString, measure, newCanvas, roundRectPath, toPng,
} from './canvaskit.js';

const W = 680;
const SIDE = 16;
const BOX_X = 40;
const BOX_W = 601;
const SECTION_R = 26;
const BOX_R = 22;

const PALETTES = {
    dark: {
        page: '#1e1f22', section: '#25262a', box: '#2c2e33', border: '#484b53', divider: '#37393f', input: '#26282c',
        text: '#ffffff', body: '#dbdee1', muted: '#b5bac1', label: '#949ba4', icon: '#b5bac1', iconInk: '#2c2e33', close: '#b5bac1',
    },
    light: {
        page: '#e3e5e8', section: '#f2f3f5', box: '#ffffff', border: '#c4c9ce', divider: '#e3e5e8', input: '#f7f8f9',
        text: '#060607', body: '#2e3338', muted: '#4e5058', label: '#5c5e66', icon: '#5c5e66', iconInk: '#ffffff', close: '#4e5058',
    },
};

const STATUS = {
    approved: { label: 'Approved', colour: '#1e6e32' },
    denied: { label: 'Denied', colour: '#c8363b' },
    pending: { label: 'Pending', colour: '#b9852a' },
};

/** Greedy word wrap that also breaks words longer than a line. Returns at most `maxLines` lines. */
function wrap(font, text, maxWidth, maxLines) {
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
            else {
                line = next;
            }
        }
        lines.push(line);
    }
    while (lines.length > 1 && lines[lines.length - 1] === '')
        lines.pop();
    if (lines.length > maxLines) {
        const kept = lines.slice(0, maxLines);
        kept[maxLines - 1] = ellipsize(font, `${kept[maxLines - 1]} …`, maxWidth);
        return kept;
    }
    return lines;
}

function statusIcon(ctx, kind, cx, cy, r) {
    ctx.fillStyle = STATUS[kind].colour;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = r * 0.17;
    ctx.beginPath();
    if (kind === 'approved') {
        ctx.moveTo(cx - r * 0.38, cy + r * 0.02);
        ctx.lineTo(cx - r * 0.1, cy + r * 0.32);
        ctx.lineTo(cx + r * 0.42, cy - r * 0.3);
    }
    else if (kind === 'denied') {
        ctx.moveTo(cx - r * 0.3, cy - r * 0.3);
        ctx.lineTo(cx + r * 0.3, cy + r * 0.3);
        ctx.moveTo(cx + r * 0.3, cy - r * 0.3);
        ctx.lineTo(cx - r * 0.3, cy + r * 0.3);
    }
    else {
        ctx.moveTo(cx, cy - r * 0.46);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx + r * 0.32, cy + r * 0.2);
    }
    ctx.stroke();
    ctx.restore();
}

/** The "Agreed to Rules" icon: a filled tile with a tick in it and a book edge underneath. */
function rulesIcon(ctx, x, y, p) {
    ctx.fillStyle = p.icon;
    roundRectPath(ctx, x, y, 21, 21, 4);
    ctx.fill();
    ctx.strokeStyle = p.icon;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x + 25, y + 7);
    ctx.lineTo(x + 25, y + 25);
    ctx.lineTo(x + 3, y + 25);
    ctx.stroke();
    ctx.strokeStyle = p.iconInk;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(x + 5.5, y + 9.5);
    ctx.lineTo(x + 9.5, y + 13.5);
    ctx.lineTo(x + 16.5, y + 6.5);
    ctx.stroke();
}

function closeIcon(ctx, cx, cy, colour) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = 3.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 13, cy - 13);
    ctx.lineTo(cx + 13, cy + 13);
    ctx.moveTo(cx + 13, cy - 13);
    ctx.lineTo(cx - 13, cy + 13);
    ctx.stroke();
}

export async function renderFakeApply(s) {
    await canvasLib();
    const p = PALETTES[s.theme] ?? PALETTES.dark;
    const family = DISPLAY_FONTS.default.family;
    const status = STATUS[s.status] ? s.status : 'approved';
    const questions = (s.questions ?? []).slice(0, 5);
    const rules = s.rules !== false;

    const fName = fontString(family, 28, { weight: 600 });
    const fUser = fontString(family, 20);
    const fStatus = fontString(family, 24, { weight: 600 });
    const fSmall = fontString(family, 20);
    const fRow = fontString(family, 23, { weight: 600 });
    const fLabel = fontString(family, 24, { weight: 500 });
    const fAnswer = fontString(family, 24);
    const fHead = fontString(family, 26, { weight: 600 });
    const fAcct = fontString(family, 24);
    const fAcctVal = fontString(family, 24, { weight: 600 });

    // ---- measure first: the answer boxes and the reason grow with their text.
    const ANSWER_W = BOX_W - 34;
    const blocks = questions.map((qa) => {
        const qLines = wrap(fLabel, qa.q || 'Question', BOX_W, 2);
        const aLines = wrap(fAnswer, qa.a || '', ANSWER_W, 6);
        return { qLines, aLines, boxH: Math.max(112, 34 + aLines.length * 32 + 14) };
    });
    const reasonLines = s.reason ? wrap(fSmall, s.reason, BOX_W - 84 - 28 - measure(fSmall, 'Reason: '), 3) : [];
    const statusH = 144 + Math.max(0, reasonLines.length - 1) * 26;

    const statusTop = 156;
    const sec1Bottom = statusTop + statusH + 31;
    const sec2Top = sec1Bottom + 27;
    const rulesTop = sec2Top + 20;
    let y = rulesTop + (rules ? 72 : -30);
    const placed = blocks.map((b) => {
        const labelY = y + 58 - (b.qLines.length - 1) * 0;
        const boxTop = labelY + 37 + (b.qLines.length - 1) * 29;
        y = boxTop + b.boxH;
        return { ...b, labelY, boxTop };
    });
    const headY = y + 59;
    const acctTop = headY + 33;
    const sec2Bottom = acctTop + 146 + 33;
    const H = sec2Bottom + 31;

    const { canvas, ctx } = await newCanvas(W, H, 2);
    ctx.fillStyle = p.page;
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'middle';

    // ---- section 1: who applied, and what happened
    fillRound(ctx, SIDE, 20, W - SIDE * 2, sec1Bottom - 20, SECTION_R, p.section);
    drawCircleImage(ctx, s.avatar ?? null, BOX_X, 44, 80, '#5865f2', s.name);
    ctx.textBaseline = 'middle';
    ctx.fillStyle = p.text;
    ctx.font = fName;
    ctx.fillText(ellipsize(fName, s.name, 400), 141, 67);
    ctx.fillStyle = p.muted;
    ctx.font = fUser;
    ctx.fillText(ellipsize(fUser, s.username || s.name, 400), 141, 101);
    closeIcon(ctx, 618, 85, p.close);

    fillRound(ctx, BOX_X + 0.5, statusTop + 0.5, BOX_W - 1, statusH - 1, BOX_R + 2, p.box, p.border);
    const midY = statusTop + statusH / 2;
    statusIcon(ctx, status, 82, midY, 20);
    ctx.fillStyle = p.text;
    ctx.font = fStatus;
    ctx.fillText(STATUS[status].label, 124, statusTop + 34);
    ctx.font = fSmall;
    ctx.fillStyle = p.muted;
    const who = s.by ? `By ${s.by} \u2022 ${s.date}` : s.date;
    ctx.fillText(ellipsize(fSmall, who, BOX_W - 124 - 24), 124, statusTop + 70);
    if (reasonLines.length) {
        ctx.fillStyle = p.muted;
        ctx.fillText('Reason:', 124, statusTop + 110);
        const labelW = measure(fSmall, 'Reason: ');
        ctx.fillStyle = p.text;
        reasonLines.forEach((line, i) => ctx.fillText(line, 124 + labelW, statusTop + 110 + i * 26));
    }

    // ---- section 2: rules, answers and the account
    fillRound(ctx, SIDE, sec2Top, W - SIDE * 2, sec2Bottom - sec2Top, SECTION_R, p.section);
    if (rules) {
        fillRound(ctx, BOX_X + 0.5, rulesTop + 0.5, BOX_W - 1, 71, BOX_R, p.box, p.border);
        rulesIcon(ctx, 59, rulesTop + 22, p);
        ctx.textBaseline = 'middle';
        ctx.fillStyle = p.text;
        ctx.font = fRow;
        ctx.fillText('Agreed to Rules', 100, rulesTop + 37);
        statusIcon(ctx, 'approved', 608, rulesTop + 36, 15);
    }
    for (const b of placed) {
        ctx.textBaseline = 'middle';
        ctx.fillStyle = p.label;
        ctx.font = fLabel;
        b.qLines.forEach((line, i) => ctx.fillText(line, BOX_X, b.labelY + i * 29));
        fillRound(ctx, BOX_X + 0.5, b.boxTop + 0.5, BOX_W - 1, b.boxH - 1, BOX_R, p.input, p.border);
        ctx.fillStyle = p.body;
        ctx.font = fAnswer;
        b.aLines.forEach((line, i) => ctx.fillText(line, BOX_X + 17, b.boxTop + 37 + i * 32));
    }
    ctx.fillStyle = p.label;
    ctx.font = fHead;
    ctx.fillText('Account', BOX_X, headY);
    fillRound(ctx, BOX_X + 0.5, acctTop + 0.5, BOX_W - 1, 145, BOX_R, p.box, p.border);
    ctx.fillStyle = p.divider;
    ctx.fillRect(BOX_X + 1, acctTop + 72, BOX_W - 2, 2);
    const rows = [['Discord Join Date', s.joined], ['Application Date', s.applied]];
    rows.forEach(([label, value], i) => {
        const cy = acctTop + 37 + i * 71;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = p.muted;
        ctx.font = fAcct;
        ctx.fillText(label, 68, cy);
        ctx.fillStyle = p.text;
        ctx.font = fAcctVal;
        ctx.textAlign = 'right';
        ctx.fillText(value ?? '', 611, cy - 1);
        ctx.textAlign = 'left';
    });
    ctx.textBaseline = 'alphabetic';
    return toPng(canvas);
}
