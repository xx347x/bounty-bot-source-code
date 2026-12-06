/**
 * Media tools. (The quote card moved to quote.js, which has its own config panel.)
 *
 * Every command here takes an image the easy way: attach it, reply to a
 * message that has one, mention a user to use their avatar, or paste a URL.
 * Nobody should have to copy an image address on a phone.
 *
 * All processing is sharp, which is already a dependency. Video and audio
 * work would need ffmpeg, which this host does not have — those commands are
 * deliberately absent rather than shipped broken.
 */
import sharp from 'sharp';
import { AttachmentBuilder } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError, UpstreamError } from '../../../core/errors.js';
import { fetchAvatar } from '../../../core/render.js';
/** Largest image we will pull in, so one huge upload cannot exhaust memory. */
const MAX_BYTES = 8 * 1024 * 1024;
/**
 * Finds an image from, in order: an attachment, the replied-to message, a
 * mentioned user's avatar, a URL, then the caller's own avatar.
 */
export async function resolveImage(ctx) {
    const message = ctx.message;
    // Works for a prefix message and a slash upload box alike.
    const fromAttachment = ctx.attachment('image');
    if (fromAttachment)
        return grab(fromAttachment.url, fromAttachment.name);
    // Replying to a message with an image is the easiest route on mobile.
    if (message?.reference?.messageId) {
        const replied = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
        const att = replied?.attachments.find((a) => a.contentType?.startsWith('image/'));
        if (att)
            return grab(att.url, att.name);
        // A card keeps its picture in a gallery or thumbnail, not an embed.
        const cardImage = JSON.stringify(replied?.components?.map((c) => c.toJSON()) ?? [])
            .match(/"media":\{"url":"(https?:[^"]+)"/)?.[1];
        const embedImage = replied?.embeds[0]?.image?.url ?? replied?.embeds[0]?.thumbnail?.url ?? cardImage;
        if (embedImage)
            return grab(embedImage, 'image.png');
    }
    const mentionId = ctx.args[0]?.match(/^<@!?(\d{17,20})>$/)?.[1];
    if (mentionId) {
        const user = await ctx.client.users.fetch(mentionId).catch(() => null);
        if (user)
            return { buffer: await fetchAvatar(user.displayAvatarURL({ size: 512, extension: 'png' })), name: 'avatar.png' };
    }
    const url = ctx.args.find((a) => /^https?:\/\/\S+\.(png|jpe?g|webp|gif)(\?\S*)?$/i.test(a));
    if (url)
        return grab(url, 'image.png');
    // Nothing given: use the caller's avatar, which is almost always what they
    // meant when they ran a filter with no arguments.
    return { buffer: await fetchAvatar(ctx.author.displayAvatarURL({ size: 512, extension: 'png' })), name: 'avatar.png' };
}
async function grab(url, name) {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!response?.ok)
        throw new UpstreamError('That image could not be downloaded.');
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > MAX_BYTES)
        throw new UsageError('That image is too big. Keep it under 8MB.');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_BYTES)
        throw new UsageError('That image is too big. Keep it under 8MB.');
    return { buffer, name };
}
/** Builds a filter command from a sharp pipeline. */
function filter(name, aliases, description, apply, ext = 'png') {
    return defineCommand({
        name,
        aliases,
        module: 'Fun',
        dmSafe: true,
        description,
        usage: `${name} [image] [user]`,
        cooldown: { uses: 3, windowMs: 12_000 },
        execute: async (ctx) => {
            const { buffer } = await resolveImage(ctx);
            const pipeline = sharp(buffer, { animated: ext === 'gif' }).rotate();
            const out = await (await apply(pipeline, ctx))
                .toFormat(ext)
                .toBuffer()
                .catch(() => { throw new UpstreamError('That image could not be processed. Try a PNG or JPG.'); });
            return ctx.send({ files: [new AttachmentBuilder(out, { name: `${name}.${ext}` })] });
        },
    });
}
/* ------------------------------------------------------------- filters */
const filters = [
    filter('deepfry', ['fry'], 'Deep-fry an image until it hurts', (img) => img.modulate({ saturation: 4, brightness: 1.25 })
        .sharpen({ sigma: 4 })
        .jpeg({ quality: 8 })
        .gamma(2.4), 'jpeg'),
    filter('grayscale', ['greyscale', 'bw'], 'Drain the colour out of an image', (img) => img.grayscale()),
    filter('blur', [], 'Blur an image', (img, ctx) => {
        const amount = Math.min(Math.max(Number(ctx.args.find((a) => /^\d+$/.test(a)) ?? 8), 1), 40);
        return img.blur(amount);
    }),
    filter('flip', ['mirror'], 'Flip an image horizontally', (img) => img.flop()),
    filter('flop', ['upsidedown'], 'Turn an image upside down', (img) => img.flip()),
    filter('invert', ['negate'], 'Invert the colours', (img) => img.negate({ alpha: false })),
    filter('pixelate', ['pixel'], 'Pixelate an image', async (img) => {
        const meta = await img.metadata();
        const w = meta.width ?? 512;
        // Shrink hard then blow it back up with no smoothing.
        return sharp(await img.resize(Math.max(Math.round(w / 24), 8)).toBuffer())
            .resize(w, undefined, { kernel: 'nearest' });
    }),
    filter('sepia', [], 'Old-photograph tint', (img) => img.recomb([[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]])),
    filter('sharpen', [], 'Sharpen an image', (img) => img.sharpen({ sigma: 3 })),
    filter('wide', ['stretch'], 'Stretch an image wide', async (img) => {
        const meta = await img.metadata();
        return img.resize((meta.width ?? 512) * 2, meta.height ?? 512, { fit: 'fill' });
    }),
    filter('tint', ['colour'], 'Tint an image a colour', (img, ctx) => {
        const hex = ctx.args.find((a) => /^#?[0-9a-f]{6}$/i.test(a))?.replace('#', '') ?? '5b74ff';
        return img.tint(`#${hex}`);
    }),
    filter('circle', ['round'], 'Crop an image to a circle', async (img) => {
        const meta = await img.metadata();
        const size = Math.min(meta.width ?? 512, meta.height ?? 512);
        const mask = Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/></svg>`);
        return sharp(await img.resize(size, size, { fit: 'cover' }).toBuffer())
            .composite([{ input: mask, blend: 'dest-in' }]);
    }),
];
/** Rotating the frames of a still image makes a spinning gif. */
const spin = defineCommand({
    name: 'spin',
    module: 'Fun',
    dmSafe: true,
    description: 'Spin an image into a gif',
    usage: 'spin [image, reply, @user or url]',
    cooldown: { uses: 2, windowMs: 20_000 },
    execute: async (ctx) => {
        const { buffer } = await resolveImage(ctx);
        const size = 256;
        const base = await sharp(buffer).resize(size, size, { fit: 'cover' }).png().toBuffer();
        // Eight frames, one per 45 degrees. More frames is smoother and heavier;
        // eight reads as a spin and keeps the file small.
        const frames = await Promise.all(Array.from({ length: 8 }, (_, i) => sharp(base).rotate(i * 45, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .toBuffer()));
        const gif = await sharp(Buffer.concat(frames), {
            raw: undefined,
            animated: true,
            pages: frames.length,
        }).gif({ loop: 0, delay: 80 }).toBuffer()
            .catch(async () => sharp(frames[0]).gif().toBuffer());
        return ctx.send({ files: [new AttachmentBuilder(gif, { name: 'spin.gif' })] });
    },
});
/* ----------------------------------------------------------- grouping */
/** One parent, because Discord allows only 100 top-level slash commands. */
export const media = defineCommand({
    name: 'media',
    module: 'Fun',
    dmSafe: true,
    description: 'Edit an image — attach it, reply to it, or mention someone',
    subcommands: Object.fromEntries([...filters, spin].map((c) => [c.name, c])),
});
//# sourceMappingURL=media.js.map