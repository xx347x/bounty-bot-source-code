/**
 * The joke meters' GIFs (hesis, 2026-11-28): `,bitches` first ("sends a gif of a guy who's lonely, has a gf, has
 * loads of girls with him, and then just like guys with hundreds of girls. With the text "User has bitches amount"
 * in white text in a box above the gif"), then `,aura`, `,iq` and `,dih` the same way ("Do the same gif commands
 * for iq, ect, all those things"). `,lean` has none: it is about drinking a codeine mix, and a GIF would only
 * glamorise it.
 *
 * The GIF comes from Giphy (a short hand-picked list per meter and band, below) and gets a dark strip on top with
 * the line in white. Made with sharp (already a dependency) and @napi-rs/canvas for the lettering, so the bundled
 * font is used and the host needs no fonts of its own.
 *
 * Nothing here may stop the joke: if Giphy is down, a GIF has been taken off Giphy, the canvas library is missing
 * or the result is too big, `meterGif` returns no picture and the command answers with its text line and the plain
 * Giphy link instead (Discord plays that link on its own).
 *
 * A minute and a half after start-up every listed GIF is checked once ("meter gifs checked" in the log). One that
 * is gone is skipped from then on, so a dead link never shows.
 */
import sharp from 'sharp';
import { canvasLib, fetchBuffer } from '../../core/canvaskit.js';
import { logger } from '../../core/logger.js';

/**
 * Giphy GIF ids by meter and band (the id is the last part of a giphy.com/gifs/... address), picked to be funny
 * and safe for any server: nothing suggestive. `bands` gives each band's lowest number, highest band first.
 */
export const METER_GIFS = {
    bitches: {
        bands: [['hundreds', 50], ['loads', 2], ['girlfriend', 1], ['lonely', 0]],
        // 0: on his own.
        lonely: ['l0HlI6M8H4ledfa00', 'KanJGPDgzrOGJNLbnF', '9ARdMiwMlY4tg6qszf'],
        // 1: with his girlfriend.
        girlfriend: ['JxksgQhY8xxdu', 'KFoBKZvxGB56nZtRvr', 'HnjOLXU3VWvVQMFS2h', 'U2mjz5410KQXnAJmXX'],
        // 2 to 49: loads of girls with him.
        loads: ['11qkd5cGlrOyac', 'QOTQPxTvaklfhNx5J6'],
        // 50 and up: hundreds of girls (screaming fans, crowds chasing him).
        hundreds: ['3oz8xVPdsiFn9F6s4o', 'Uv97R2OpP5vwGh2mzJ', 'l3vR1RKWOfO3oGHTO', '3o6ZsV0La9mS0gXkNG'],
    },
    aura: {
        bands: [['broken', 1000], ['main', 50], ['glow', 4], ['none', 0]],
        // Barely any: "all my aura gone", minus aura.
        none: ['H8OIFFxSc5ATjRjnp7', 'iHMKydW2RT6wylrPaw'],
        // A faint glow.
        glow: ['lzD7EL9LEC8Gpj4lDs', 'NxAvPyaGizXRGfZK15'],
        // Main character: the aura-farming boat dance.
        main: ['IrdcoWgTk2EaJJaEjx', 'Uaed60LRhPMdKPKrFy', 'irHuA4wP5Nu26kuEQz', 'pXSEIHOMFJaG7VU2vy', 'IJBp5R6twGBbDkJUj0'],
        // Broken containment: a full power-up.
        broken: ['JQor01Q39WMFqFmyGw', 'XCy2JyWoKcrWoaOauU'],
    },
    iq: {
        bands: [['beyond', 1000], ['genius', 50], ['room', 4], ['cell', 0]],
        // One brain cell.
        cell: ['l46CyJmS9KUbokzsI', 'VdOKPMXNAqJxIMJTKA', 'IsinoywHdEigyBu0Kd'],
        // Room temperature.
        room: ['cxcQ6UJAVZ81BMQZYg', 's2pr9CVOvU4NMBsnYf'],
        // Doing fine to genius: big brain, Einstein.
        genius: ['3ukGO1NQjtFFuCrcnO', 'ksxd0WFSIOzrW', 'l3vRgnooYcEivUT0Q', 'jmEC1Sxx7iXFC'],
        // Beyond science: the galaxy brain.
        beyond: ['xThuWl1CsJUCg2qEDu', 'NONyiiOLxtYD9dWNtL', 'l44QzsOLXxcrigdgI'],
    },
    dih: {
        bands: [['space', 1000], ['huge', 50], ['decent', 4], ['tiny', 0]],
        // Needs a magnifying glass.
        tiny: ['aDfOp3vj0qyHe4pz3v'],
        // Jaw drop.
        decent: ['17tnbluPmougIyLc9S', 'h4xUutyolrOfDWam0Y'],
        // Shocked.
        huge: ['QuLfgsxiTQaazvesxM', 'e0qyHPTerVqsM6K9wj', 'XZkt2jNo5Z8DHuJx6A'],
        // Visible from space.
        space: ['3o72EWRoJGQfqYDtqU', 'DAMEF8h3kojsQWBEOc'],
    },
};
/** The band a number falls in for a meter. */
export const bandFor = (meter, n) => METER_GIFS[meter].bands.find(([, low]) => n >= low)?.[0] ?? METER_GIFS[meter].bands.at(-1)[0];
export const gifUrl = (id) => `https://media.giphy.com/media/${id}/giphy.gif`;

/** Ids Giphy no longer serves (found by the start-up check or a failed download). */
const dead = new Set();
/** Downloaded GIFs, so a popular one is fetched once. Only files under 3 MB are kept, at most 12. */
const sources = new Map();

/** A GIF id for the number, chosen at random from the ones still alive (the nearest band if a band has none left). */
export function pickGif(meter, n) {
    const bands = METER_GIFS[meter].bands.map(([name]) => name);
    const at = bands.indexOf(bandFor(meter, n));
    // This band, then the ones beside it, nearest first.
    const order = [at, ...bands.flatMap((_, i) => [at - i - 1, at + i + 1])].filter((i) => i >= 0 && i < bands.length);
    for (const i of order) {
        const alive = METER_GIFS[meter][bands[i]].filter((id) => !dead.has(id));
        if (alive.length)
            return alive[Math.floor(Math.random() * alive.length)];
    }
    return null;
}

async function source(id) {
    const kept = sources.get(id);
    if (kept)
        return kept;
    let buffer;
    try {
        buffer = await fetchBuffer(gifUrl(id), { max: 12 * 1024 * 1024, timeout: 8000 });
    }
    catch (err) {
        if (/HTTP 4\d\d/.test(String(err?.message)))
            dead.add(id);
        throw err;
    }
    if (buffer.length < 3 * 1024 * 1024) {
        if (sources.size >= 12)
            sources.delete(sources.keys().next().value);
        sources.set(id, buffer);
    }
    return buffer;
}

/** The caption strip as raw RGBA: white bold text on a dark box, the font shrunk (then wrapped) to fit. */
async function captionStrip(text, width) {
    const { createCanvas } = await canvasLib();
    const pad = Math.round(width * 0.04);
    const room = width - pad * 2;
    const measure = createCanvas(8, 8).getContext('2d');
    const fontAt = (px) => `700 ${px}px BountyPoppins, BountySans, sans-serif`;
    const max = Math.round(width / 12);
    const min = Math.max(12, Math.round(width / 24));
    const wide = (line) => measure.measureText(line).width;
    // The biggest size where the line fits on one row, or (once the font has shrunk by a quarter) on two rows split
    // where they come out most even, so a name is not left with one word hanging under it.
    const words = text.split(' ');
    let size = max;
    let lines = null;
    for (; size >= min && !lines; size--) {
        measure.font = fontAt(size);
        if (wide(text) <= room) {
            lines = [text];
            break;
        }
        if (size > max * 0.75 || words.length < 2)
            continue;
        let best = null;
        for (let cut = 1; cut < words.length; cut++) {
            const pair = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
            const worst = Math.max(wide(pair[0]), wide(pair[1]));
            if (worst <= room && (!best || worst < best.worst))
                best = { pair, worst };
        }
        if (best) {
            lines = best.pair;
            break;
        }
    }
    if (!lines) {
        // Nothing fits even at the smallest size (a very long unbroken name): wrap greedily, splitting long words.
        size = min;
        measure.font = fontAt(size);
        lines = [];
        let line = '';
        for (const word of words) {
            const next = line ? `${line} ${word}` : word;
            if (wide(next) <= room) {
                line = next;
                continue;
            }
            if (line)
                lines.push(line);
            line = word;
            while (wide(line) > room && line.length > 1) {
                let cut = line.length - 1;
                while (cut > 1 && wide(line.slice(0, cut)) > room)
                    cut -= 1;
                lines.push(line.slice(0, cut));
                line = line.slice(cut);
            }
        }
        if (line)
            lines.push(line);
        lines = lines.slice(0, 3);
    }
    const lineHeight = Math.round(size * 1.25);
    const height = pad * 2 + lineHeight * lines.length;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#111214';
    ctx.fillRect(0, 0, width, height);
    ctx.font = fontAt(size);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((line, i) => ctx.fillText(line, width / 2, pad + lineHeight * i + lineHeight / 2));
    const { data } = ctx.getImageData(0, 0, width, height);
    return { raw: Buffer.from(data.buffer, data.byteOffset, data.byteLength), height };
}

/** Discord's upload limit for a server without boosts is 10 MB; stay well under it. */
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * `gif` with `text` on a dark strip above it, at `width` pixels wide and at most `maxFrames` frames (longer GIFs
 * keep every second or third frame, each held for longer, so they play at the same speed).
 */
async function captioned(gif, text, width, maxFrames) {
    const meta = await sharp(gif, { animated: true }).metadata();
    const scale = Math.min(1, width / meta.width);
    const w = Math.max(64, Math.round(meta.width * scale));
    const { data, info } = await sharp(gif, { animated: true })
        .resize({ width: w })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
    const pages = meta.pages ?? 1;
    const frameHeight = info.pageHeight ?? Math.round(info.height / pages);
    const frameBytes = w * frameHeight * 4;
    const frames = Math.floor(data.length / frameBytes);
    const step = Math.max(1, Math.ceil(frames / maxFrames));
    const strip = await captionStrip(text, w);
    const parts = [];
    const delays = [];
    for (let i = 0; i < frames; i += step) {
        parts.push(strip.raw, data.subarray(i * frameBytes, (i + 1) * frameBytes));
        let held = 0;
        for (let j = i; j < Math.min(frames, i + step); j++) {
            const d = meta.delay?.[j] ?? 100;
            // Browsers and Discord play anything under 20 ms at 100 ms; do the same so the speed matches.
            held += d < 20 ? 100 : d;
        }
        delays.push(Math.min(held, 65_000));
    }
    const pageHeight = strip.height + frameHeight;
    return sharp(Buffer.concat(parts), {
        raw: { width: w, height: pageHeight * delays.length, channels: 4, pageHeight, premultiplied: Boolean(info.premultiplied) },
    })
        .gif({ delay: delays, loop: 0, effort: 3 })
        .toBuffer();
}

/**
 * The finished GIF for meter `meter`, line `text` (e.g. "cav has 3 bitches") and number `n`. Returns
 * `{ buffer, id }`; on failure `buffer` is null and `id` is still given (if the GIF exists) so the caller can link it.
 */
export async function meterGif(meter, text, n) {
    const id = pickGif(meter, n);
    if (!id)
        return { buffer: null, id: null };
    try {
        const gif = await source(id);
        for (const [width, maxFrames] of [[320, 50], [260, 40], [200, 30]]) {
            const buffer = await captioned(gif, text, width, maxFrames);
            if (buffer.length <= MAX_BYTES)
                return { buffer, id };
        }
        logger.warn({ id, meter }, 'meter gif too big even when shrunk');
    }
    catch (err) {
        logger.warn({ err: String(err?.message ?? err), id, meter }, 'meter gif could not be made');
    }
    return { buffer: null, id: dead.has(id) ? null : id };
}

/** Checks every listed GIF once, a while after start-up, and logs what Giphy no longer has. */
async function checkGifs() {
    const missing = [];
    let ok = 0;
    for (const id of Object.values(METER_GIFS).flatMap(({ bands, ...lists }) => Object.values(lists).flat())) {
        try {
            const res = await fetch(gifUrl(id), { method: 'HEAD', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'bounty-image-generator' } });
            if (res.ok)
                ok += 1;
            else if (res.status >= 400 && res.status < 500) {
                dead.add(id);
                missing.push(id);
            }
        }
        catch {
            // A network blip says nothing about the GIF; leave it in.
        }
    }
    logger.info({ ok, missing }, 'meter gifs checked');
}
if (process.env.BITCHES_GIF_CHECK !== 'off' && process.env.METER_GIF_CHECK !== 'off')
    setTimeout(() => void checkGifs().catch(() => undefined), 90_000).unref?.();
