/**
 * Discord message renderer.
 *
 * Draws a message the way Discord's dark theme does — avatar, name, timestamp,
 * text, the exact spacing and colours — as an SVG, then rasterises it with
 * sharp. No browser, no canvas library; sharp is already a dependency for the
 * logging engine, so this costs nothing extra on the host.
 *
 * Every image carries a small watermark in the corner that cannot be turned
 * off. These are meme tools, and a convincing fake of a real person saying
 * something they never said is also a harassment tool. The mark keeps it
 * obviously a joke on a second look without ruining the joke on the first.
 */
import sharp from 'sharp';
// One image at a time, and no pixel cache. On a 1GB host sharp will happily
// use several hundred megabytes per concurrent operation, which is the
// fastest route to an out-of-memory kill.
sharp.concurrency(1);
sharp.cache(false);
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const W = 720;
const PAD = 16;
const AVATAR = 40;
const GUTTER = 16;
const FONT = "Inter, 'gg sans', 'Noto Sans', 'DejaVu Sans', Arial, sans-serif";
/** Background presets, sampled from the real client. */
export const THEMES = {
    dark: { bg: '#313338', text: '#dbdee1', name: '#f2f3f5', muted: '#949ba4' },
    ash: { bg: '#2b2d31', text: '#dbdee1', name: '#f2f3f5', muted: '#949ba4' },
    onyx: { bg: '#1e1f22', text: '#dbdee1', name: '#f2f3f5', muted: '#949ba4' },
    light: { bg: '#ffffff', text: '#313338', name: '#060607', muted: '#5c5e66' },
};
/** Font stacks people can pick between. */
export const FONTS = {
    default: "Inter, 'gg sans', 'Noto Sans', 'DejaVu Sans', Arial, sans-serif",
    mono: "'JetBrains Mono', 'DejaVu Sans Mono', monospace",
    serif: "'DejaVu Serif', Georgia, serif",
    rounded: "'Comic Neue', 'DejaVu Sans', sans-serif",
};
/** Discord dark theme, sampled from the real client. */
const C = {
    bg: '#313338',
    text: '#dbdee1',
    name: '#f2f3f5',
    muted: '#949ba4',
    bot: '#5865f2',
    mention: '#c9cdfb',
    mentionBg: 'rgba(88,101,242,.3)',
    code: '#1e1f22',
};
/** Word-wraps text to a pixel width using a simple average-glyph estimate. */
function wrap(text, maxChars) {
    const out = [];
    for (const paragraph of text.split('\n')) {
        let line = '';
        for (const word of paragraph.split(' ')) {
            const next = line ? `${line} ${word}` : word;
            if (next.length > maxChars && line) {
                out.push(line);
                line = word;
            }
            else
                line = next;
        }
        out.push(line);
    }
    return out;
}
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/**
 * Turns Discord-style markup in one line into tspans: **bold**, *italic*,
 * `code`, and <@mentions> rendered as pills. Enough to look right; not a
 * full parser.
 */
function styled(line) {
    let out = '';
    const re = /(\*\*(.+?)\*\*)|(\*(.+?)\*)|(`(.+?)`)|(<@!?(\d+)>|@\w+)/g;
    let last = 0;
    let m;
    while ((m = re.exec(line))) {
        out += esc(line.slice(last, m.index));
        if (m[2])
            out += `<tspan font-weight="700">${esc(m[2])}</tspan>`;
        else if (m[4])
            out += `<tspan font-style="italic">${esc(m[4])}</tspan>`;
        else if (m[6])
            out += `<tspan font-family="monospace" fill="${C.text}">${esc(m[6])}</tspan>`;
        else if (m[7])
            out += `<tspan fill="${C.mention}" font-weight="500">${esc(m[7].startsWith('<') ? '@user' : m[7])}</tspan>`;
        last = m.index + m[0].length;
    }
    out += esc(line.slice(last));
    return out;
}
let markCache = null;
async function watermark() {
    if (markCache)
        return markCache;
    try {
        const dir = path.dirname(fileURLToPath(import.meta.url));
        const png = await readFile(path.join(dir, '..', '..', 'assets', 'mark-white.png'));
        markCache = `data:image/png;base64,${png.toString('base64')}`;
    }
    catch {
        markCache = '';
    }
    return markCache;
}
/** Renders one or more messages as a single PNG. */
export async function renderMessages(messages, options = {}) {
    const theme = THEMES[options.theme ?? 'dark'] ?? THEMES.dark;
    const font = FONTS[options.font ?? 'default'] ?? FONTS.default;
    const mark = await watermark();
    const lineH = 22;
    const charsPerLine = 62;
    // Measure first so the canvas is exactly the right height.
    const REACTION_H = 30;
    const blocks = messages.map((m) => {
        const lines = wrap(m.content, charsPerLine);
        const extra = m.reactions?.length ? REACTION_H : 0;
        return { m, lines, height: Math.max(AVATAR, 24 + lines.length * lineH) + 14 + extra };
    });
    const H = PAD * 2 + blocks.reduce((sum, b) => sum + b.height, 0) + 6;
    let y = PAD;
    let body = '';
    const avatars = [];
    for (const { m, lines, height } of blocks) {
        const textX = PAD + AVATAR + GUTTER;
        avatars.push({ buf: m.avatar, top: y });
        const nameFill = m.nameColour ? `#${m.nameColour}` : theme.name;
        const stamp = m.timestamp ?? 'Today at 9:41 PM';
        // Rough text width for placing the BOT pill and timestamp after the name.
        const nameW = m.username.length * 8.6;
        const botPill = m.bot
            ? `<rect x="${textX + nameW + 8}" y="${y + 2}" width="34" height="17" rx="4" fill="${C.bot}"/>
         <text x="${textX + nameW + 25}" y="${y + 14}" font-family="${font}" font-size="10.5" font-weight="700" fill="#fff" text-anchor="middle">APP</text>`
            : '';
        const stampX = textX + nameW + (m.bot ? 50 : 8);
        body += `
      <text x="${textX}" y="${y + 15}" font-family="${font}" font-size="16" font-weight="600" fill="${nameFill}">${esc(m.username)}</text>
      ${botPill}
      <text x="${stampX}" y="${y + 15}" font-family="${font}" font-size="12" fill="${theme.muted}">${esc(stamp)}</text>`;
        lines.forEach((line, i) => {
            body += `<text x="${textX}" y="${y + 24 + 15 + i * lineH}" font-family="${font}" font-size="16" fill="${theme.text}">${styled(line)}</text>`;
        });
        if (m.reactions?.length) {
            const rowY = y + 24 + lines.length * lineH + 4;
            let x = textX;
            for (const [react, count] of m.reactions.slice(0, 6)) {
                const w = 26 + String(count).length * 8;
                body += `<rect x="${x}" y="${rowY}" width="${w + 14}" height="22" rx="7" fill="rgba(255,255,255,.06)" stroke="rgba(255,255,255,.08)"/>`
                    + `<text x="${x + 8}" y="${rowY + 16}" font-family="${font}" font-size="13">${esc(react)}</text>`
                    + `<text x="${x + 26}" y="${rowY + 16}" font-family="${font}" font-size="12" fill="${theme.muted}">${count}</text>`;
                x += w + 20;
            }
        }
        y += height;
    }
    const markSvg = mark
        ? `<image href="${mark}" x="${W - 26}" y="${H - 26}" width="16" height="16" opacity="0.28"/>
       <text x="${W - 32}" y="${H - 14}" font-family="${font}" font-size="10" fill="${C.muted}" opacity="0.5" text-anchor="end">rival</text>`
        : `<text x="${W - 12}" y="${H - 12}" font-family="${font}" font-size="10" fill="${C.muted}" opacity="0.5" text-anchor="end">rival</text>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <rect width="${W}" height="${H}" fill="${theme.bg}"/>
    ${body}
    ${markSvg}
  </svg>`;
    // Compose: background SVG first, then each avatar as a circle on top.
    const composites = await Promise.all(avatars.map(async ({ buf, top }) => {
        const circle = Buffer.from(`<svg width="${AVATAR}" height="${AVATAR}"><circle cx="${AVATAR / 2}" cy="${AVATAR / 2}" r="${AVATAR / 2}"/></svg>`);
        const round = await sharp(buf).resize(AVATAR, AVATAR).composite([{ input: circle, blend: 'dest-in' }]).png().toBuffer();
        return { input: round, left: PAD, top };
    }));
    return sharp(Buffer.from(svg)).composite(composites).png().toBuffer();
}
/** Fetches an avatar as a buffer, with a grey fallback so a bad URL never fails the render. */
export async function fetchAvatar(url) {
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) }).catch(() => null);
    if (r?.ok)
        return Buffer.from(await r.arrayBuffer());
    return sharp({ create: { width: 64, height: 64, channels: 4, background: '#80848e' } }).png().toBuffer();
}
/* --------------------------------------------------------- quote cards */
/**
 * The quote-bot card: greyscale avatar bleeding into black on the left, the
 * quote set in light type on the right, name and handle underneath.
 */
export async function renderQuote(opts) {
    const W = 1200;
    const H = 630;
    const mark = await watermark();
    // Avatar fills the left half, desaturated, fading into the background.
    const photo = await sharp(opts.avatar)
        .resize(W / 2, H, { fit: 'cover', position: 'attention' })
        .grayscale()
        .modulate({ brightness: 0.85 })
        .toBuffer();
    // Text lives entirely right of this line — never closer to the photo,
    // never wrapped by guesswork disconnected from the actual canvas.
    const textRight = W - 60;
    const textLeft = W / 2 + 90;
    const maxTextWidth = textRight - textLeft;
    const size = opts.text.length > 180 ? 34 : opts.text.length > 90 ? 44 : 54;
    // ~0.56× font size is a reasonable average glyph width for this font at
    // this weight — wrapping against real pixels, not a fixed character
    // count, is what keeps a long line from ever reaching toward the image.
    const perLine = Math.max(8, Math.floor(maxTextWidth / (size * 0.56)));
    const lines = wrap(opts.text, perLine).slice(0, 8);
    const lineH = size * 1.32;
    const blockH = lines.length * lineH;
    const startY = H / 2 - blockH / 2 - 10;
    const quote = lines.map((line, i) => `<text x="${textRight}" y="${startY + i * lineH}" font-family="${FONT}" font-size="${size}" fill="#fff" text-anchor="end">${styled(line)}</text>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>
      <linearGradient id="fade" x1="0" x2="1">
        <stop offset="0" stop-color="#000" stop-opacity="0"/>
        <stop offset="0.04" stop-color="#000" stop-opacity="0"/>
        <stop offset="0.30" stop-color="#000" stop-opacity="0.45"/>
        <stop offset="0.47" stop-color="#000" stop-opacity="0.94"/>
        <stop offset="0.52" stop-color="#000" stop-opacity="1"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${W}" height="${H}" fill="url(#fade)"/>
    ${quote}
    <text x="${textRight}" y="${startY + blockH + 46}" font-family="${FONT}" font-size="26" font-style="italic" fill="#d8d8d8" text-anchor="end">- ${esc(opts.name)}</text>
    <text x="${textRight}" y="${startY + blockH + 80}" font-family="${FONT}" font-size="20" fill="#8c8c8c" text-anchor="end">@${esc(opts.handle)}</text>
    ${mark ? `<image href="${mark}" x="${W - 116}" y="${H - 40}" width="16" height="16" opacity="0.5"/>` : ''}
    <text x="${W - 26}" y="${H - 27}" font-family="${FONT}" font-size="15" fill="#6f6f6f" text-anchor="end">rival</text>
  </svg>`;
    // Photo underneath, then the gradient and text SVG over the top.
    return sharp({ create: { width: W, height: H, channels: 4, background: '#000' } })
        .composite([{ input: photo, left: 0, top: 0 }, { input: Buffer.from(svg), left: 0, top: 0 }])
        .png()
        .toBuffer();
}
//# sourceMappingURL=render.js.map