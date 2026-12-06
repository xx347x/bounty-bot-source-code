/**
 * Fake Discord message renderer (canvas).
 *
 * Draws one or more messages the way the Discord client does (cozy layout): avatar,
 * name with optional clan tag and APP tag, timestamp, markdown text, a reply
 * above it, an attached image, an embed, and reaction pills. Used by
 * `/generate fake-message` and `/generate convo`, which is why both look identical.
 *
 * Emoji draw as pictures everywhere: in the text, in names, in the reply line and
 * in the embed footer. Custom emoji come from Discord's CDN, the rest from Twemoji.
 * There is no watermark. People who turn off media consent in /settings can't be used.
 *
 * renderFakeMessages(messages, options) → PNG Buffer
 *
 * message: {
 *   name, nameColour?, avatar?: Image, letter?,
 *   clanTag?: { tag, badge?: Image },
 *   appTag?: 'app' | 'verified',
 *   timestamp, content, edited?, highlight?,
 *   image?: Image, reactions?: [{ char?, url?, img?, label?, count, me? }],
 *   reply?: { name, nameColour?, avatar?, text },
 *   embed?: { title, description, colour, fields: [{ name, value, inline }], footer, image?: Image },
 * }
 * options: { theme: 'dark' | 'light', background?: key of BACKGROUNDS (a Nitro gradient; overrides theme), font: key of DISPLAY_FONTS, markdown, revealSpoilers, divider: 'October 27, 2026' | null }
 */
import {
    DISPLAY_FONTS, canvasLib, drawCircleImage, drawCoverImage, drawRich, ellipsize, fillRound, fitWithin,
    fontString, layoutRich, measure, newCanvas, parseBlocks, parseInline, preloadEmoji, roundRectPath, shortCount,
    themeOf, toPng, loadEmojiImage,
} from './canvaskit.js';
import { backgroundOf, paintBackground } from './nitrobackgrounds.js';
import { drawStyledName, nameFont as styledNameFont } from './namestyle.js';

/** The widest the picture gets; it is cut down to what the messages need (at least MIN_W), see renderFakeMessages. */
const W = 720;
const MIN_W = 400;
const AV_X = 16;
const AV = 40;
const TEXT_X = 72;
const RIGHT = 16;
const TEXT_W = W - TEXT_X - RIGHT;
const EMBED_MAX = 520;
/** Pixels per point: four times, sharper than the 3x before (hesis, 2026-11-28: "the quality of the image ... rly bad"). */
const SCALE = 4;

/** Everything that depends on the chosen font/theme, built once per render. */
function styleFor(options) {
    // A Nitro gradient decides light/dark text itself, and makes the boxes on top see-through.
    const bg = backgroundOf(options.background);
    let theme = themeOf(bg ? bg.mode : options.theme);
    if (bg) {
        const glass = bg.mode === 'light' ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.28)';
        theme = { ...theme, embedBg: glass, reactionBg: glass, codeBg: glass, tagBg: glass };
    }
    const cfg = DISPLAY_FONTS[options.font] ?? DISPLAY_FONTS.default;
    return {
        theme, bg, cfg, family: cfg.family,
        nameFont: fontString(cfg.family, 16, { weight: cfg.bold ? 600 : 400 }),
        stampFont: fontString(cfg.family, 12, { weight: cfg.bold ? 500 : 400 }),
        tagFont: fontString(cfg.family, 13, { weight: cfg.bold ? 700 : 400 }),
        appFont: fontString(cfg.family, 10, { weight: cfg.bold ? 700 : 400 }),
        replyNameFont: fontString(cfg.family, 14, { weight: cfg.bold ? 600 : 400 }),
        replyFont: fontString(cfg.family, 14, {}),
        small: fontString(cfg.family, 12, { weight: cfg.bold ? 500 : 400 }),
        markdown: options.markdown !== false,
        reveal: Boolean(options.revealSpoilers),
        // Parsed text, shared between "load its emoji" and "lay it out", so the images
        // loaded onto the parsed runs are the ones layout sees.
        parsed: new Map(),
        lines: new Map(),
        // This picture's width (set in renderFakeMessages once the messages are measured).
        W,
    };
}

/**
 * One line of text (a name, the reply preview, the embed footer) as runs, so its
 * emoji draw as pictures. Line breaks become spaces.
 */
function lineOf(st, text, markdown = false) {
    const key = `${markdown ? 1 : 0}|${text}`;
    let runs = st.lines.get(key);
    if (!runs) {
        runs = parseInline(String(text ?? '').replace(/\s*\n+\s*/g, ' '), { markdown });
        st.lines.set(key, runs);
    }
    return runs;
}

/**
 * Draws one line of runs at `baseline`, emoji as pictures a little taller than the
 * text, and cuts it off with … at `maxW`. Returns the width it used.
 */
function drawLine(ctx, runs, x, baseline, { font, size, color, maxW }) {
    const box = Math.round(size * 1.25);
    const end = x + maxW;
    let cx = x;
    ctx.font = font;
    ctx.fillStyle = color;
    for (const r of runs) {
        if (r.type === 'emoji' && r.img) {
            if (cx + box + 2 > end) {
                if (cx + measure(font, '…') <= end) {
                    ctx.fillText('…', cx, baseline);
                    cx += measure(font, '…');
                }
                break;
            }
            ctx.drawImage(r.img, cx + 1, baseline - size * 0.36 - box / 2, box, box);
            cx += box + 2;
            continue;
        }
        // Text, a mention, or an emoji whose picture could not be fetched (its :name:).
        const text = r.type === 'emoji' ? r.alt : r.text;
        if (!text)
            continue;
        const w = measure(font, text);
        if (cx + w > end) {
            const cut = ellipsize(font, text, end - cx);
            ctx.fillText(cut, cx, baseline);
            cx += measure(font, cut);
            break;
        }
        ctx.fillText(text, cx, baseline);
        cx += w;
    }
    return cx - x;
}

function blocksFor(st, text, markdown = st.markdown) {
    const key = `${markdown ? 1 : 0}|${text}`;
    let blocks = st.parsed.get(key);
    if (!blocks) {
        blocks = parseBlocks(text, { markdown });
        st.parsed.set(key, blocks);
    }
    return blocks;
}

const rich = (st, text, o = {}) => layoutRich(blocksFor(st, text), {
    family: st.family, bold: st.cfg.bold, theme: st.theme, revealSpoilers: st.reveal, ...o,
});

/** Single-line plain text (titles, field names): no markdown, but emoji still draw as images. */
const plain = (st, text, o = {}) => layoutRich(blocksFor(st, text, false), {
    family: st.family, bold: st.cfg.bold, theme: st.theme, revealSpoilers: st.reveal, boldAll: true, ...o,
});

/* ---------------------------------------------------------------- embeds */

function measureEmbed(st, embed) {
    const innerX = 16; // 4px bar + 12px padding
    const embedW = Math.min(TEXT_W, EMBED_MAX);
    const innerW = embedW - innerX - 16;
    const parts = { embedW, innerX, innerW, rows: [] };
    let y = 8;
    if (embed.title) {
        const l = plain(st, embed.title, { width: innerW, size: 16, lineHeight: 22, color: st.theme.header, jumbo: false });
        parts.title = { l, y };
        y += l.height + 4;
    }
    if (embed.description) {
        // Discord shows emoji-only text large in messages, never inside embeds.
        const l = rich(st, embed.description, { width: innerW, size: 14, lineHeight: 19, jumbo: false });
        parts.description = { l, y };
        y += l.height + 8;
    }
    const fields = (embed.fields ?? []).slice(0, 25);
    for (let i = 0; i < fields.length;) {
        const row = [fields[i]];
        i += 1;
        if (row[0].inline) {
            while (i < fields.length && fields[i].inline && row.length < 3) {
                row.push(fields[i]);
                i += 1;
            }
        }
        const gap = 8;
        const colW = (innerW - gap * (row.length - 1)) / row.length;
        const cells = row.map((f, k) => {
            const nameL = plain(st, f.name, { width: colW, size: 14, lineHeight: 18, color: st.theme.header, jumbo: false });
            const valueL = rich(st, f.value, { width: colW, size: 14, lineHeight: 18, jumbo: false });
            return { x: k * (colW + gap), nameL, valueL, h: nameL.height + 2 + valueL.height };
        });
        const h = Math.max(...cells.map((c) => c.h));
        parts.rows.push({ y, cells, h });
        y += h + 8;
    }
    if (embed.image) {
        const size = fitWithin(embed.image.width, embed.image.height, Math.min(innerW, 400), 300);
        parts.image = { ...size, y: y + 2, img: embed.image };
        y += size.h + 10;
    }
    if (embed.footer) {
        parts.footer = { runs: lineOf(st, embed.footer), y: y + 2 };
        y += 22;
    }
    parts.h = Math.max(y + 8, 40);
    return parts;
}

function drawEmbed(ctx, st, embed, p, x, y) {
    const { theme } = st;
    const colour = embed.colour ?? theme.embedBorder;
    // Left bar, then the body with its own rounded right-hand corners.
    ctx.save();
    roundRectPath(ctx, x, y, p.embedW, p.h, 4);
    ctx.clip();
    ctx.fillStyle = theme.embedBg;
    ctx.fillRect(x, y, p.embedW, p.h);
    ctx.fillStyle = colour;
    ctx.fillRect(x, y, 4, p.h);
    ctx.restore();
    roundRectPath(ctx, x + 0.5, y + 0.5, p.embedW - 1, p.h - 1, 4);
    ctx.strokeStyle = theme.name === 'light' ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    ctx.stroke();
    const ix = x + p.innerX;
    if (p.title)
        drawRich(ctx, p.title.l, ix, y + p.title.y);
    if (p.description)
        drawRich(ctx, p.description.l, ix, y + p.description.y);
    for (const row of p.rows) {
        for (const c of row.cells) {
            drawRich(ctx, c.nameL, ix + c.x, y + row.y);
            drawRich(ctx, c.valueL, ix + c.x, y + row.y + c.nameL.height + 2);
        }
    }
    if (p.image)
        drawCoverImage(ctx, p.image.img, ix, y + p.image.y, p.image.w, p.image.h, 4);
    if (p.footer)
        drawLine(ctx, p.footer.runs, ix, y + p.footer.y + 12, { font: st.small, size: 12, color: theme.muted, maxW: p.innerW });
}

/* --------------------------------------------------------------- one message */

function measureMessage(st, m, first) {
    const p = { top: first ? 10 : 17 };
    let y = p.top;
    if (m.reply) {
        p.replyY = y;
        y += 22;
    }
    p.headerY = y;
    y += 22;
    if (m.content?.trim()) {
        let text = m.content;
        const l = rich(st, text, { width: TEXT_W, size: 16, lineHeight: 22 });
        p.text = { l, y };
        y += l.height;
        if (m.edited) {
            // "(edited)" follows the last line of text. After a code block there is no
            // such line, so it gets a small line of its own.
            if (l.tail) {
                p.editedAt = { x: l.tail.x + 4, top: l.tail.top, lh: l.tail.lh };
            }
            else {
                p.editedAt = { x: 0, top: l.height + 2, lh: 14 };
                y += 16;
            }
        }
    }
    else if (m.edited) {
        p.editedAt = { x: 0, top: 0, lh: 22 };
        p.text = { l: { items: [], height: 22, width: 0, theme: st.theme, revealSpoilers: st.reveal }, y };
        y += 22;
    }
    if (m.image) {
        const size = fitWithin(m.image.width, m.image.height, Math.min(TEXT_W, 500), 350);
        p.image = { ...size, y: y + 4 };
        y += size.h + 8;
    }
    if (m.embed) {
        p.embed = { ...measureEmbed(st, m.embed), y: y + 4 };
        y += p.embed.h + 8;
    }
    if (m.reactions?.length) {
        p.reactionsY = y + 6;
        y += 6 + 24 + 2;
    }
    p.bottom = y + 2;
    p.h = p.bottom;
    return p;
}

/** The little "APP" tag, with a check mark when it is a verified app. Returns its width. */
function drawAppTag(ctx, st, x, baseline, kind) {
    const checked = kind === 'verified';
    const textW = measure(st.appFont, 'APP');
    const w = (checked ? 14 : 0) + textW + 8;
    const h = 15;
    const top = baseline - 12;
    fillRound(ctx, x, top, w, h, 3.5, st.theme.appTag);
    let tx = x + 4;
    if (checked) {
        ctx.save();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(tx + 1, top + 7.8);
        ctx.lineTo(tx + 3.8, top + 10.6);
        ctx.lineTo(tx + 9, top + 4.6);
        ctx.stroke();
        ctx.restore();
        tx += 12;
    }
    ctx.font = st.appFont;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('APP', tx, baseline - 1.2);
    return w;
}

/** The server tag pill's width: its badge, then the tag in bold, as Discord draws it after the name. */
const clanTagWidth = (st, tag) => measure(st.tagFont, tag.tag) + 12 + (tag.badge ? 14 + 4 : 0);
function drawClanTag(ctx, st, x, baseline, tag) {
    const w = clanTagWidth(st, tag);
    const h = 20;
    const top = baseline - 15;
    fillRound(ctx, x, top, w, h, 5, st.theme.tagBg);
    let tx = x + 6;
    if (tag.badge) {
        ctx.drawImage(tag.badge, tx, top + 3, 14, 14);
        tx += 14 + 4;
    }
    ctx.font = st.tagFont;
    ctx.fillStyle = st.theme.tagText;
    ctx.fillText(tag.tag, tx, top + 14.5);
    return w;
}

function drawReply(ctx, st, m, p, y) {
    const { theme } = st;
    const r = m.reply;
    const mid = y + p.replyY + 11;
    // The spine: from the top of the avatar, up and round to the reply.
    ctx.save();
    ctx.strokeStyle = theme.replySpine;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(AV_X + AV / 2, y + p.headerY + 2);
    ctx.lineTo(AV_X + AV / 2, mid + 6);
    ctx.arcTo(AV_X + AV / 2, mid, AV_X + AV / 2 + 6, mid, 6);
    ctx.lineTo(TEXT_X - 6, mid);
    ctx.stroke();
    ctx.restore();
    let x = TEXT_X;
    drawCircleImage(ctx, r.avatar ?? null, x, mid - 8, 16, '#5865f2', r.name);
    x += 16 + 4;
    x += drawLine(ctx, lineOf(st, `@${r.name}`), x, mid + 5, { font: st.replyNameFont, size: 14, color: r.nameColour ?? theme.replyText, maxW: 220 }) + 6;
    drawLine(ctx, lineOf(st, r.text?.trim() ? r.text : 'Click to see attachment', true), x, mid + 5, { font: st.replyFont, size: 14, color: theme.replyText, maxW: st.W - RIGHT - x });
}

function drawReactions(ctx, st, list, x, y) {
    const { theme } = st;
    let rx = x;
    for (const r of list.slice(0, 12)) {
        const label = shortCount(r.count);
        const countFont = fontString(st.family, 13, { weight: st.cfg.bold ? 600 : 400 });
        const iconW = r.img ? 16 : r.label ? measure(countFont, r.label) : 16;
        const w = 8 + iconW + 6 + measure(countFont, label) + 8;
        fillRound(ctx, rx, y, w, 24, 8, r.me ? 'rgba(88,101,242,0.15)' : theme.reactionBg, r.me ? '#5865f2' : theme.reactionBorder);
        if (r.img) {
            ctx.drawImage(r.img, rx + 8, y + 4, 16, 16);
        }
        else if (r.label) {
            ctx.font = countFont;
            ctx.fillStyle = theme.reactionCount;
            ctx.fillText(r.label, rx + 8, y + 16);
        }
        ctx.font = countFont;
        ctx.fillStyle = r.me ? (theme.name === 'light' ? '#3c45a5' : '#c9cdfb') : theme.reactionCount;
        ctx.fillText(label, rx + 8 + iconW + 6, y + 16.5);
        rx += w + 4;
    }
}

function drawMessage(ctx, st, m, p, y) {
    const { theme } = st;
    if (m.highlight) {
        ctx.fillStyle = theme.highlight;
        ctx.fillRect(0, y + p.top - 6, st.W, p.h - p.top + 6);
        ctx.fillStyle = theme.highlightBar;
        ctx.fillRect(0, y + p.top - 6, 2, p.h - p.top + 6);
    }
    if (m.reply)
        drawReply(ctx, st, m, p, y);
    const hy = y + p.headerY;
    drawCircleImage(ctx, m.avatar ?? null, AV_X, hy + 2, AV, '#5865f2', m.name);
    // Their avatar decoration, drawn over the avatar a fifth larger all round, as Discord does in chat.
    if (m.decoration)
        ctx.drawImage(m.decoration, AV_X - AV * 0.1, hy + 2 - AV * 0.1, AV * 1.2, AV * 1.2);

    // Header: name, tags, timestamp.
    const base = hy + 16.5;
    let x;
    if (m.nameStyle) {
        // A Display Name Style (font, effect, colours): drawn as plain text so the effect can wrap the glyphs.
        const f = styledNameFont(m.nameStyle, 16, { family: st.cfg.family, weight: st.cfg.bold ? 600 : 400 });
        const shown = ellipsize(f, m.name, 300);
        x = TEXT_X + drawStyledName(ctx, shown, TEXT_X, base, { size: 16, style: m.nameStyle, fallback: m.nameColour ?? theme.header, family: st.cfg.family, weight: st.cfg.bold ? 600 : 400 }) + 4;
    }
    else {
        x = TEXT_X + drawLine(ctx, lineOf(st, m.name), TEXT_X, base, { font: st.nameFont, size: 16, color: m.nameColour ?? theme.header, maxW: 300 }) + 4;
    }
    if (m.clanTag)
        x += drawClanTag(ctx, st, x + 2, base, m.clanTag) + 4;
    if (m.appTag)
        x += drawAppTag(ctx, st, x, base, m.appTag) + 4;
    ctx.font = st.stampFont;
    ctx.fillStyle = theme.muted;
    ctx.fillText(m.timestamp, x + 4, base - 0.5);

    if (p.text) {
        drawRich(ctx, p.text.l, TEXT_X, y + p.text.y);
        if (p.editedAt) {
            const f = fontString(st.family, 10, {});
            ctx.font = f;
            ctx.fillStyle = theme.muted;
            const ty = y + p.text.y + p.editedAt.top + (p.editedAt.lh + 8) / 2;
            ctx.fillText('(edited)', TEXT_X + p.editedAt.x, ty);
        }
    }
    if (p.image)
        drawCoverImage(ctx, m.image, TEXT_X, y + p.image.y, p.image.w, p.image.h, 8);
    if (p.embed)
        drawEmbed(ctx, st, m.embed, p.embed, TEXT_X, y + p.embed.y);
    if (p.reactionsY !== undefined)
        drawReactions(ctx, st, m.reactions, TEXT_X, y + p.reactionsY);
}

/* --------------------------------------------------------------- the image */

/**
 * How wide a message needs the picture to be: its header (name, tags, time), its text, picture, embed, reactions
 * and reply line, whichever is widest. Used to cut the picture down to the messages, so it is not mostly empty
 * space and shows large in Discord (hesis, 2026-11-28: "make the image bigger").
 */
function widthOf(st, m, p) {
    let w = 0;
    const nameW = m.nameStyle
        ? Math.min(300, measure(styledNameFont(m.nameStyle, 16, { family: st.cfg.family, weight: st.cfg.bold ? 600 : 400 }), m.name))
        : Math.min(300, measure(st.nameFont, m.name) + 4);
    let header = nameW + 4;
    if (m.clanTag)
        header += 2 + clanTagWidth(st, m.clanTag) + 4;
    if (m.appTag)
        header += measure(st.appFont, 'APP') + 8 + (m.appTag === 'verified' ? 14 : 0) + 4;
    header += 4 + measure(st.stampFont, m.timestamp ?? '');
    w = Math.max(w, header);
    if (p.text)
        w = Math.max(w, p.text.l.width + (p.editedAt ? measure(fontString(st.family, 10, {}), '(edited)') + 6 : 0));
    if (p.image)
        w = Math.max(w, p.image.w);
    if (p.embed)
        w = Math.max(w, p.embed.embedW);
    if (m.reactions?.length)
        w = Math.max(w, m.reactions.slice(0, 12).length * 64);
    if (m.reply)
        w = Math.max(w, Math.min(TEXT_W, 20 + measure(st.replyNameFont, `@${m.reply.name}`) + 6 + measure(st.replyFont, String(m.reply.text ?? '').replace(/\s+/g, ' '))));
    return w;
}

/** The "October 27, 2026" rule between days. */
function drawDivider(ctx, st, text, y) {
    const { theme } = st;
    const mid = y + 18;
    ctx.fillStyle = theme.divider;
    const font = fontString(st.family, 12, { weight: st.cfg.bold ? 600 : 400 });
    const w = measure(font, text) + 14;
    if (st.bg) {
        // Over a gradient there is no flat colour to knock the line out with, so draw it in two halves.
        ctx.fillRect(16, mid, (st.W - w) / 2 - 16, 1);
        ctx.fillRect((st.W + w) / 2, mid, (st.W - w) / 2 - 16, 1);
    }
    else {
        ctx.fillRect(16, mid, st.W - 32, 1);
        ctx.fillStyle = theme.bg;
        ctx.fillRect((st.W - w) / 2, mid - 10, w, 21);
    }
    ctx.font = font;
    ctx.fillStyle = theme.faint;
    ctx.textAlign = 'center';
    ctx.fillText(text, st.W / 2, mid + 4.5);
    ctx.textAlign = 'left';
}

/** Loads the emoji images a message needs (reactions and text), in parallel. */
async function prepare(st, m) {
    const jobs = [];
    for (const r of m.reactions ?? [])
        if (!r.img && (r.char || r.url))
            jobs.push(loadEmojiImage(r.char ? { char: r.char } : { url: r.url }).then((img) => { r.img = img; }));
    const marked = [m.content, m.embed?.description, ...(m.embed?.fields ?? []).map((f) => f.value)].filter(Boolean);
    const unmarked = [m.embed?.title, ...(m.embed?.fields ?? []).map((f) => f.name)].filter(Boolean);
    for (const text of marked)
        jobs.push(preloadEmoji(blocksFor(st, text)));
    for (const text of unmarked)
        jobs.push(preloadEmoji(blocksFor(st, text, false)));
    const lines = [lineOf(st, m.name), m.reply && lineOf(st, `@${m.reply.name}`), m.reply?.text?.trim() && lineOf(st, m.reply.text, true), m.embed?.footer && lineOf(st, m.embed.footer)];
    for (const runs of lines.filter(Boolean))
        jobs.push(preloadEmoji([{ runs }]));
    await Promise.all(jobs);
}

export async function renderFakeMessages(messages, options = {}) {
    await canvasLib();
    const st = styleFor(options);
    await Promise.all(messages.map((m) => prepare(st, m)));

    const plans = messages.map((m, i) => measureMessage(st, m, i === 0 && !options.divider));
    const dividerH = options.divider ? 40 : 0;
    const H = Math.ceil(dividerH + plans.reduce((sum, p) => sum + p.h, 0) + 14);
    // As wide as the widest message needs (text wraps at the full width first), never under MIN_W.
    const need = Math.max(...messages.map((m, i) => widthOf(st, m, plans[i])), options.divider ? measure(st.small, options.divider) + 120 : 0);
    st.W = Math.round(Math.min(W, Math.max(MIN_W, TEXT_X + need + RIGHT + 8)));
    const width = st.W;

    // Drawn at four times the size, so it stays sharp when Discord shows it large or someone zooms in; a very tall
    // conversation drops to 3x (then 2x) so the picture stays a sensible size in memory and under Discord's limit.
    const scale = [SCALE, 3, 2].find((k) => width * H * k * k <= 28_000_000) ?? 2;
    const { canvas, ctx } = await newCanvas(width, H, scale);
    if (st.bg) {
        paintBackground(ctx, width, H, st.bg);
    }
    else {
        ctx.fillStyle = st.theme.bg;
        ctx.fillRect(0, 0, width, H);
    }
    let y = 0;
    if (options.divider) {
        drawDivider(ctx, st, options.divider, y + 4);
        y += dividerH;
    }
    messages.forEach((m, i) => {
        drawMessage(ctx, st, m, plans[i], y);
        y += plans[i].h;
    });
    return toPng(canvas);
}
