/**
 * The compact picture strip at the top of lookup cards (hesis, 2026-11-25: "make the embed smaller, it's huge,
 * compact it, and use images like the Spotify lookup image thing. I don't want it to be plain text for all of it").
 * The same strip as `spotify play` and the Last.fm card (lastfm/nowcard.js): the item's picture on the left and
 * blurred behind, its name, its "by" line, and up to three facts; the platform's name small in the corner.
 */
import { ellipsize, measure, toPng } from '../../core/canvaskit.js';
import { runs, STRIP_W, stripBase, stripFont } from '../lastfm/nowcard.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Card markdown → words for the picture: links keep their text, Discord times become dates, emoji go. */
export function plain(s) {
    return String(s ?? '')
        .replace(/^-#\s*/gm, '')
        .replace(/<t:(\d+)(?::[a-zA-Z])?>/g, (_, n) => { const d = new Date(Number(n) * 1000); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; })
        .replace(/<a?:\w+:\d+>/g, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\\([\\*_~`|>#[\]@])/g, '$1')
        .replace(/[`~|]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/** "by **Artist** · 2019" → runs of [text, colour, weight], the bold parts brighter. Spaces at the edges are kept. */
function subtitleRuns(s) {
    const firstLine = String(s ?? '').split('\n')[0].replace(/^-#\s*/, '');
    return firstLine.split('**').map((part, i) => {
        const lead = /^\s/.test(part) ? ' ' : '';
        const tail = /\s$/.test(part) ? ' ' : '';
        const t = plain(part);
        return t ? [`${lead}${t}${tail}`, i % 2 ? 'rgba(255,255,255,0.86)' : 'rgba(255,255,255,0.62)', i % 2 ? 500 : 400] : null;
    }).filter(Boolean);
}

/** { picture, title, subtitle (card markdown), facts: [[label, value], …], label } → PNG. */
export async function infoStripPng({ picture, title, subtitle, facts = [], label }) {
    const { canvas, ctx, tx } = await stripBase(picture);
    const W = STRIP_W;
    let rightEdge = W - 20;
    if (label) {
        const lf = stripFont(11.5, 700);
        const text = ellipsize(lf, String(label).toUpperCase(), 160);
        const lw = measure(lf, text);
        ctx.font = lf;
        ctx.fillStyle = 'rgba(255,255,255,0.62)';
        ctx.fillText(text, W - 20 - lw, 27);
        rightEdge = W - 20 - lw - 24;
    }
    const sub = subtitleRuns(subtitle);
    const hasFacts = facts.length > 0;
    // Three lines when there is a "by" line and facts; otherwise the title and one line, centred a little lower.
    const yTitle = sub.length && hasFacts ? 46 : 54;
    ctx.font = stripFont(21, 700);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(ellipsize(stripFont(21, 700), plain(title) || 'Result', rightEdge - tx), tx, yTitle);
    let y = yTitle + 27;
    if (sub.length) {
        runs(ctx, sub, tx, y, 15.5, W - 20 - tx);
        y += 26;
    }
    if (hasFacts) {
        const parts = [];
        facts.slice(0, 3).forEach(([k, v], i) => {
            if (i)
                parts.push(['  ·  ', 'rgba(255,255,255,0.4)', 400]);
            parts.push([`${plain(k)} `, 'rgba(255,255,255,0.58)', 400], [plain(v), 'rgba(255,255,255,0.9)', 600]);
        });
        runs(ctx, parts, tx, Math.min(y, 101), 13.5, W - 20 - tx);
    }
    return toPng(canvas);
}
