/**
 * More image effects for ,media (and their short forms, like ,caption).
 * Same rules as media.js: attach, reply, mention or paste a link; sharp only.
 */
import sharp from 'sharp';
import { AttachmentBuilder } from 'discord.js';
import { UsageError, UpstreamError } from '../../../core/errors.js';
import { addShortcuts } from '../../../core/registry.js';
import { media, resolveImage } from './media.js';

const FONT = "Impact, 'Anton', 'Arial Black', 'DejaVu Sans', sans-serif";
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
/** Text from the command, minus any image link or mention. */
const textOf = (ctx) => ctx.args.filter((a) => !/^https?:\/\//.test(a) && !/^<@!?\d+>$/.test(a)).join(' ').trim();
/** Wraps text to about `max` characters per line. */
function wrap(text, max) {
    const lines = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
        if ((line + ' ' + word).trim().length > max && line) { lines.push(line); line = word; }
        else line = (line + ' ' + word).trim();
    }
    if (line) lines.push(line);
    return lines.slice(0, 8);
}
const num = (ctx, def, min, max) => Math.min(Math.max(Number(ctx.args.find((a) => /^-?\d+(\.\d+)?$/.test(a)) ?? def), min), max);

function effect(name, aliases, description, run, usage = `${name} [image | reply | @user]`) {
    return {
        name, aliases, module: 'Fun', dmSafe: true, description, usage,
        cooldown: { uses: 3, windowMs: 12_000 },
        execute: async (ctx) => {
            const { buffer } = await resolveImage(ctx);
            const base = sharp(buffer).rotate();
            const meta = await base.metadata().catch(() => null);
            if (!meta?.width) throw new UpstreamError('That image could not be read. Try a PNG or JPG.');
            const out = await run(base, ctx, meta).catch((err) => { if (err instanceof UsageError) throw err; throw new UpstreamError('That image could not be processed.'); });
            const [buf, ext] = Buffer.isBuffer(out) ? [out, 'png'] : out;
            return ctx.send({ files: [new AttachmentBuilder(buf, { name: `${name}.${ext}` })] });
        },
    };
}
/** Downscales big images so text sizes stay sensible and work stays quick. */
async function fit(img, width = 800) {
    return sharp(await img.resize({ width, withoutEnlargement: true }).png().toBuffer());
}

const effects = [
    effect('caption', ['cap'], 'Add a white caption bar on top, meme style', async (img, ctx) => {
        const text = textOf(ctx);
        if (!text) throw new UsageError('What should the caption say?', 'Example: caption when the code works first try');
        const pic = await fit(img);
        const { width } = await pic.metadata();
        const size = Math.max(Math.round(width / 14), 22);
        const lines = wrap(text, Math.max(Math.floor(width / (size * 0.55)), 8));
        const barH = Math.round(lines.length * size * 1.2 + size * 0.9);
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${barH}"><rect width="100%" height="100%" fill="#fff"/>${lines.map((l, i) => `<text x="50%" y="${Math.round(size * 0.45 + (i + 1) * size * 1.2 - size * 0.25)}" font-family="${FONT}" font-size="${size}" fill="#000" text-anchor="middle">${esc(l)}</text>`).join('')}</svg>`;
        const body = await pic.png().toBuffer();
        const { height } = await sharp(body).metadata();
        return sharp({ create: { width, height: height + barH, channels: 4, background: '#ffffff' } })
            .composite([{ input: Buffer.from(svg), top: 0, left: 0 }, { input: body, top: barH, left: 0 }]).png().toBuffer();
    }, 'caption <text> [image | reply | @user]'),
    effect('meme', ['impact'], 'Classic meme text: top | bottom', async (img, ctx) => {
        const raw = textOf(ctx);
        if (!raw) throw new UsageError('Give the text: top | bottom', 'Example: meme one does not simply | run this command');
        const [top, bottom = ''] = raw.split('|').map((s) => s.trim().toUpperCase());
        const pic = await fit(img);
        const { width, height } = await pic.metadata();
        const size = Math.max(Math.round(width / 10), 24);
        const per = Math.max(Math.floor(width / (size * 0.55)), 6);
        const block = (text, fromTop) => wrap(text, per).map((l, i, all) => {
            const y = fromTop ? size * 1.05 + i * size * 1.05 : height - size * 0.35 - (all.length - 1 - i) * size * 1.05;
            return `<text x="50%" y="${Math.round(y)}" font-family="${FONT}" font-size="${size}" fill="#fff" stroke="#000" stroke-width="${Math.max(size / 12, 2)}" paint-order="stroke" text-anchor="middle">${esc(l)}</text>`;
        }).join('');
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${block(top, true)}${bottom ? block(bottom, false) : ''}</svg>`;
        return pic.composite([{ input: Buffer.from(svg) }]).png().toBuffer();
    }, 'meme <top> | <bottom> [image | reply | @user]'),
    effect('speechbubble', ['bubble', 'sb'], 'Cut a speech bubble into the top of an image', async (img) => {
        const pic = await fit(img, 600);
        const { width, height } = await pic.metadata();
        const h = Math.round(Math.min(height * 0.28, width * 0.3));
        const tailX = Math.round(width * 0.62);
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><ellipse cx="${width / 2}" cy="${-h * 0.25}" rx="${width * 0.72}" ry="${h * 1.1}" fill="#000"/><polygon points="${tailX - width * 0.05},${h * 0.7} ${tailX + width * 0.06},${h * 0.7} ${tailX - width * 0.08},${h * 1.55}" fill="#000"/></svg>`;
        return pic.ensureAlpha().composite([{ input: Buffer.from(svg), blend: 'dest-out' }]).png().toBuffer();
    }),
    effect('glitch', ['corrupt'], 'Glitch an image: shifted colours and torn rows', async (img) => {
        const pic = await fit(img, 640);
        const { data, info } = await pic.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const { width: w, height: h, channels: c } = info;
        const out = Buffer.from(data);
        const shift = Math.max(Math.round(w / 60), 3);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = (y * w + x) * c;
            out[i] = data[(y * w + Math.min(x + shift, w - 1)) * c];
            out[i + 2] = data[(y * w + Math.max(x - shift, 0)) * c + 2];
        }
        // A few torn rows slid sideways.
        for (let k = 0; k < 9; k++) {
            const y0 = Math.floor(Math.random() * h), band = Math.floor(Math.random() * (h / 25)) + 2, dx = Math.floor((Math.random() - 0.5) * w * 0.15);
            for (let y = y0; y < Math.min(y0 + band, h); y++) {
                const row = Buffer.from(out.subarray(y * w * c, (y + 1) * w * c));
                for (let x = 0; x < w; x++) row.copy(out, (y * w + x) * c, ((x - dx + w) % w) * c, ((x - dx + w) % w) * c + c);
            }
        }
        return sharp(out, { raw: { width: w, height: h, channels: c } }).png().toBuffer();
    }),
    effect('jpeg', ['jpg', 'needsmorejpeg'], 'Needs more JPEG', async (img) => [await img.jpeg({ quality: 2, chromaSubsampling: '4:2:0' }).toBuffer(), 'jpg']),
    effect('rotate', ['turn'], 'Rotate an image (degrees, default 90)', async (img, ctx) => img.rotate(num(ctx, 90, -360, 360), { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(), 'rotate [degrees] [image]'),
    effect('bright', ['brighten', 'brightness'], 'Brighten (or darken below 1) an image', async (img, ctx) => img.modulate({ brightness: num(ctx, 1.5, 0.1, 4) }).png().toBuffer(), 'bright [0.1-4] [image]'),
    effect('contrast', [], 'Boost the contrast (default 1.6)', async (img, ctx) => {
        const a = num(ctx, 1.6, 0.2, 4);
        return img.linear(a, -(128 * a) + 128).png().toBuffer();
    }, 'contrast [0.2-4] [image]'),
    effect('saturate', ['saturation', 'vibrant'], 'Make colours louder (default 2)', async (img, ctx) => img.modulate({ saturation: num(ctx, 2, 0, 8) }).png().toBuffer(), 'saturate [0-8] [image]'),
    effect('hue', ['hueshift'], 'Shift every colour around the wheel (degrees)', async (img, ctx) => img.modulate({ hue: Math.round(num(ctx, 120, -360, 360)) }).png().toBuffer(), 'hue [degrees] [image]'),
    effect('vaporwave', ['aesthetic', 'vapor'], 'Pink and blue vaporwave look', async (img) => {
        const pic = await fit(img, 700);
        const { width, height } = await pic.metadata();
        const grad = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="v" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff71ce"/><stop offset="1" stop-color="#01cdfe"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#v)"/></svg>`;
        return pic.modulate({ saturation: 1.4 }).composite([{ input: Buffer.from(grad), blend: 'soft-light' }]).png().toBuffer();
    }),
];
for (const e of effects)
    media.subcommands[e.name] = e;

// ,deepfry instead of ,media deepfry, for every effect.
addShortcuts(Object.fromEntries(Object.keys(media.subcommands).flatMap((n) => [[n, `media ${n}`], ...(media.subcommands[n].aliases ?? []).map((a) => [a, `media ${n}`])])));
export {};
