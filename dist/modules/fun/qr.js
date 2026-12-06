/**
 * QR codes: dark on white (what phone cameras read best), rendered by a free
 * public API and shown in the usual card. Lives under `generate`.
 */
import { UsageError } from '../../core/errors.js';
import { addShortcuts } from '../../core/registry.js';
import { sendGenerated } from './gencustomize.js';

export const qrCommand = {
    name: 'qr', aliases: ['qrcode'], module: 'Fun', dmSafe: true,
    description: 'Turn a link or any text into a QR code',
    usage: 'generate qr <link or text>',
    examples: ['qr https://rival.cx'],
    execute: async (ctx) => {
        const text = ctx.rest();
        if (!text)
            throw new UsageError('Give a link or some text to encode.');
        if (text.length > 900)
            throw new UsageError('Keep it under 900 characters so phones can still scan it.');
        return sendGenerated(ctx, 'qr', { text });
    },
};
addShortcuts({ qr: 'generate qr', qrcode: 'generate qr' });
