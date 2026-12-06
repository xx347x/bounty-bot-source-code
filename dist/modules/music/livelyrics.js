/**
 * Live lyrics (hesis, 2026-11-25: "instead of just the lyrics, send the embed and edit it in sync with the song's
 * lyrics… a Spotify lyric inspiration"). For the song playing in voice, the lyrics card follows the song line by line.
 * What it shows since 2026-11-27 (hesis: "all I want is the lyrics", then, after a version drawn as a picture:
 * "real text, cover on right please, and use a divider if possible"): real text and nothing else.
 *
 *   ┃ next line            small and grey        [ the cover ]
 *   ┃ **current line**     small too, in bold    (the section's picture: Discord only puts it on the right)
 *   ┃ previous line        small and grey
 *
 * The divider is the quote's bar (>>>), which Discord draws on the left of the words; it has no upright line that
 * can stand between text and a picture on the right. When the card stops following, one small line says why.
 *
 * The timing is LRCLIB's synced lyrics (LRC "[mm:ss.xx] line"), set against the player's position (livePosition,
 * which counts on from Lavalink's last update). The card is edited only when the line changes, at most about once a
 * second, and stops when the song changes, the player stops, or Discord no longer lets it edit (an interaction reply
 * can be edited for 15 minutes). Songs with no synced lyrics get the plain lyrics card instead.
 *
 * The 30-second Spotify previews (/spotify play) are not synced: the preview is cut from somewhere in the song and
 * the service does not say where, so there is nothing to line the words up against.
 */
import { ContainerBuilder, MessageFlags, SectionBuilder, TextDisplayBuilder, ThumbnailBuilder } from 'discord.js';
import { livePosition } from './spotify-card.js';

const TICK = 300;
/** Discord shows an edit a little after it is sent, so each line goes up this much early. */
const LEAD = 350;
/** At most one edit this often, even through fast lines. */
const MIN_GAP = 900;

/** "[01:02.34] words" (several stamps on one line allowed) → [{ t: 62340, line: 'words' }], sorted. */
export function parseLrc(text) {
    const out = [];
    for (const raw of String(text ?? '').split(/\r?\n/)) {
        const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
        if (!stamps.length)
            continue;
        const line = raw.replace(/\[[^\]]*\]/g, '').trim();
        for (const m of stamps) {
            const t = (Number(m[1]) * 60 + Number(m[2].replace(':', '.'))) * 1000;
            if (Number.isFinite(t))
                out.push({ t, line });
        }
    }
    return out.sort((a, b) => a.t - b.t);
}

/** The line playing at `ms`: -1 before the first one. */
export function lineAt(lines, ms) {
    let lo = 0;
    let hi = lines.length - 1;
    let found = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (lines[mid].t <= ms) {
            found = mid;
            lo = mid + 1;
        }
        else
            hi = mid - 1;
    }
    return found;
}

/**
 * One lyric cut to what fits on one row of the card on a phone, beside the cover (hesis, 2026-11-27: "make the lyrics
 * maximise at 1 line … more than 1 line on a current lyric or previous move the embed around too much"). A lyric that
 * wraps makes the card taller and shorter as the song goes. Wide letters (Chinese, Japanese, Korean, emoji) count twice.
 * Long lines are cut into rows before they get here (splitLong, below), so oneRow is only a last guard now.
 */
export const ONE_ROW = 34;
/** How much of a row one letter takes: wide letters (Chinese, Japanese, Korean, emoji) count twice. */
const charWidth = (c) => (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u.test(c) ? 2 : 1);
const widthOf = (s) => {
    let n = 0;
    for (const c of String(s ?? ''))
        n += charWidth(c);
    return n;
};
/**
 * A lyric as rows that each fit one row of the card (`room`), in whole words and balanced so the rows come out about
 * the same length (a 40-letter line becomes two rows of about 20, not a row of 34 and one stray word). A word wider
 * than a row (or a line of Chinese or Japanese, which has no spaces) is broken between letters.
 */
export function rowsOf(line, room = ONE_ROW) {
    const text = String(line ?? '').replace(/\s+/g, ' ').trim();
    if (widthOf(text) <= room)
        return [text];
    // { w, glue }: glue means "no space before this", for the pieces of a word that was broken.
    const words = [];
    for (const w of text.split(' ')) {
        if (widthOf(w) <= room) {
            words.push({ w, glue: false });
            continue;
        }
        // Even pieces: a word two rows wide becomes two halves, not a full row and a scrap.
        const piece = Math.ceil(widthOf(w) / Math.ceil(widthOf(w) / room));
        let bit = '';
        let glue = false;
        for (const c of w) {
            if (bit && widthOf(bit) + charWidth(c) > piece) {
                words.push({ w: bit, glue });
                bit = '';
                glue = true;
            }
            bit += c;
        }
        if (bit)
            words.push({ w: bit, glue });
    }
    const wrap = (max) => {
        const rows = [];
        let cur = '';
        for (const { w, glue } of words) {
            const next = cur ? `${cur}${glue ? '' : ' '}${w}` : w;
            if (cur && widthOf(next) > max) {
                rows.push(cur);
                cur = w;
            }
            else
                cur = next;
        }
        if (cur)
            rows.push(cur);
        return rows;
    };
    const fewest = wrap(room);
    // The narrowest rows that still take no more rows than the fewest possible: that is the balanced wrap.
    for (let max = Math.ceil(widthOf(text) / fewest.length); max < room; max++) {
        const rows = wrap(max);
        if (rows.length === fewest.length && rows.every((r) => widthOf(r) <= room))
            return rows;
    }
    return fewest;
}
/**
 * Synced lyrics where every line too long for one row of the card is cut into rows that are shown one after another
 * while the line is sung (hesis, 2026-11-28: "make it so the lyrics in bounty don't cut off"). Each row gets a share
 * of the line's time by its length, so nothing ends in "\u2026" any more and the card keeps its height (one row a line,
 * 2026-11-27). The time a line is sung is the gap to the next line, but no more than about a tenth of a second a
 * letter, so a line before a long instrumental does not hold its first half for twenty seconds.
 */
export function splitLong(lines, room = ONE_ROW) {
    const out = [];
    (lines ?? []).forEach(({ t, line }, i) => {
        const rows = rowsOf(line, room);
        if (rows.length < 2) {
            out.push({ t, line });
            return;
        }
        let next = null;
        for (let j = i + 1; j < lines.length; j++) {
            if (lines[j].t > t) {
                next = lines[j].t;
                break;
            }
        }
        const total = rows.reduce((n, r) => n + widthOf(r), 0);
        const span = Math.min((next ?? t + 6000) - t, Math.max(1500, total * 100));
        let before = 0;
        for (const row of rows) {
            out.push({ t: Math.round(t + (span * before) / total), line: row });
            before += widthOf(row);
        }
    });
    // Stable, so lines that share a time stay in their order.
    return out.sort((a, b) => a.t - b.t);
}
export function oneRow(line, room = ONE_ROW) {
    const chars = [...String(line ?? '').replace(/\s+/g, ' ').trim()];
    const wide = charWidth;
    let used = 0, cut = chars.length;
    for (let i = 0; i < chars.length; i++) {
        used += wide(chars[i]);
        if (used > room) { cut = i; break; }
    }
    if (cut === chars.length)
        return chars.join('');
    // Back to the last whole word when that does not throw away much, then the "…" (which takes the last place).
    let kept = chars.slice(0, Math.max(1, cut - 1)).join('');
    const space = kept.lastIndexOf(' ');
    if (space > kept.length * 0.6)
        kept = kept.slice(0, space);
    return `${kept.replace(/[\s,;:.\-–—]+$/, '')}…`;
}
const safe = (line) => {
    const t = String(line ?? '').trim();
    if (!t)
        return '♪';
    return plainLine(oneRow(t));
};
/** Text that cannot turn into markdown, a mention or an emoji, and cannot start a heading, list or quote. */
export const plainLine = (t) => String(t ?? '').replace(/([*_`~|\\<>[\]])/g, '\\$1').replace(/^([#>-])/, '\\$1');
const td = (s) => new TextDisplayBuilder().setContent(s);
/**
 * One frame of the card for line `idx` (-1 before the first line). `coverUrl` is the song's cover; `note` is the
 * small line under the card once it has stopped following.
 */
export async function lyricsFrame(result, idx, { note = null, coverUrl = null } = {}) {
    const lines = result.synced;
    // The words as they are; null where there is no line (before the first, after the last).
    const at = (i) => (i >= 0 && i < lines.length ? String(lines[i].line ?? '').trim().slice(0, 300) || '♪' : null);
    const container = new ContainerBuilder();
    const show = (i) => (at(i) === null ? '\u200b' : safe(at(i)));
    const quote = td(`>>> -# ${show(idx + 1)}\n-# **${idx >= 0 ? show(idx) : '♪'}**\n-# ${show(idx - 1)}`);
    if (coverUrl)
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(quote).setThumbnailAccessory(new ThumbnailBuilder().setURL(coverUrl)));
    else
        container.addTextDisplayComponents(quote);
    if (note)
        container.addTextDisplayComponents(td(`-# ${note}`));
    // `attachments: []` clears the picture a card from the drawn version may still carry.
    return { components: [container], attachments: [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/**
 * The same three lines for the now-playing card itself (hesis, 2026-11-27: "make the lyrics optional to add below
 * the Spotify play card as well, not just a separate embed command"; the server's `lyrics` player setting). The card
 * is as wide as the message, so more of a line fits than beside a cover, and the line being sung is normal-size
 * text: white, where small text is grey. `track.lyrics` is put there by the music service (the synced lyrics, or
 * null when the song has none); with none, the card has no lyrics block. Returns the text, or null.
 */
export const CARD_ROW = 40;
export function cardLyrics(queue, { preview = false } = {}) {
    if (preview)
        return '>>> -# The line that comes next\n**The line being sung**\n-# The line before it';
    const lines = queue?.current?.lyrics?.synced;
    if (!lines?.length)
        return null;
    const idx = lineAt(lines, livePosition(queue) + CARD_LEAD);
    const show = (i, room) => (i >= 0 && i < lines.length ? plainLine(oneRow(String(lines[i].line ?? '').trim() || '♪', room)) || '♪' : '\u200b');
    return `>>> -# ${show(idx + 1, CARD_ROW + 8)}\n**${idx >= 0 ? show(idx, CARD_ROW) : '♪'}**\n-# ${show(idx - 1, CARD_ROW + 8)}`;
}
/** The card moves about once a second, so its line is picked a little ahead of the song. */
const CARD_LEAD = 500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Songs whose card is following along right now, by guild, so a second request replaces the first. */
const running = new Map();

/**
 * Follows `queue.current` with the card: `edit(body)` is how to change the message (an interaction reply or a
 * channel message), `alive()` says whether the player is still the same one. Resolves when it stops. Never throws.
 */
export async function followLyrics({ queue, result, edit, alive = () => true, maxMs = 14 * 60_000, key = null, coverUrl = null }) {
    const track = queue.current;
    const started = Date.now();
    const me = Symbol('lyrics');
    if (key)
        running.set(key, me);
    let shown = null;
    let lastEdit = 0;
    let why = null;
    for (;;) {
        if (key && running.get(key) !== me) {
            why = 'Following along in a newer lyrics card.';
            break;
        }
        if (!alive() || queue.current !== track) {
            why = 'The song changed. Press Lyrics again for the new one.';
            break;
        }
        if (Date.now() - started > maxMs) {
            why = 'Stopped following along. Press Lyrics again to pick it back up.';
            break;
        }
        const pos = livePosition(queue);
        const idx = lineAt(result.synced, pos + LEAD);
        if (idx !== shown && Date.now() - lastEdit >= MIN_GAP) {
            shown = idx;
            lastEdit = Date.now();
            const ok = await edit(await lyricsFrame(result, idx, { coverUrl })).then(() => true, () => false);
            if (!ok)
                return;
        }
        await sleep(queue.paused ? 1000 : TICK);
    }
    if (key && running.get(key) === me)
        running.delete(key);
    await edit(await lyricsFrame(result, shown ?? -1, { note: why, coverUrl })).catch(() => undefined);
}

/** True when `result` (from findLyrics) can follow the song line by line. */
export const canFollow = (result) => Boolean(result && !result.instrumental && result.synced?.length >= 3);
