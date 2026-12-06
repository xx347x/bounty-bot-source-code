/**
 * The picture at the top of every premium card: `,premium`, the panel, the upsell, the buy card and
 * the DM someone gets when they are given premium.
 *
 * It is a file, not a drawing: assets/brand/bounty-premium.png, bounty's logo beside "bounty Premium"
 * on a clear background, so it sits on the card with nothing behind it. Put a picture of your own at
 * assets/premium-art.png and that one is used instead, exactly as it is.
 *
 * premiumBanner() → PNG Buffer (read once, then kept), or null when neither file is there. The cards
 * work without a picture.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets');
const FILES = ['premium-art.png', path.join('brand', 'bounty-premium.png')];
let cached = null;

export async function premiumBanner() {
    if (cached)
        return cached;
    for (const name of FILES) {
        const png = await readFile(path.join(ASSETS, name)).catch(() => null);
        if (png) {
            cached = png;
            return cached;
        }
    }
    return null;
}
