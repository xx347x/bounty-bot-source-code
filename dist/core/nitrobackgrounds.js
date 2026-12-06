/**
 * Discord's Nitro "Appearance" gradient themes, as backgrounds for the fake-message and convo pictures.
 *
 * Each entry: angle in CSS degrees (0 = to the top, clockwise), stops as [colour, position 0..100],
 * `mode` = whether Discord shows dark or light text on it, and `shade` = a flat overlay that keeps the
 * text readable (Discord does the same on top of its gradients).
 *
 * Angles and stop positions follow Discord's own theme definitions. The colours are matched by eye to
 * the themes in the client, so they are close rather than pixel-exact.
 */
const d = (key, name, mode, angle, stops, shade) => ({ key, name, mode, angle, stops, shade: shade ?? (mode === 'dark' ? 0.22 : 0) });

export const BACKGROUNDS = [
    d('aurora', 'Aurora', 'dark', 239.16, [['#062053', 10.39], ['#0a4a8a', 26.87], ['#0f7f86', 48.31], ['#27b08a', 64.98], ['#7fd98f', 92.5]]),
    d('blurple-twilight', 'Blurple Twilight', 'dark', 47.61, [['#261d83', 11.18], ['#2c3fe7', 64.54]], 0.15),
    d('chroma-glow', 'Chroma Glow', 'dark', 128.92, [['#0eb5bf', 3.94], ['#218be0', 26.1], ['#6a55e6', 39.82], ['#b343cf', 56.89], ['#e8438f', 76.45]], 0.3),
    d('citrus-sherbert', 'Citrus Sherbert', 'light', 180, [['#f3b336', 31.1], ['#ee8558', 67.09]]),
    d('cotton-candy', 'Cotton Candy', 'light', 180.14, [['#f4abb8', 8.5], ['#b1c2fc', 94.28]]),
    d('crimson-moon', 'Crimson Moon', 'dark', 64.92, [['#050000', 16.17], ['#950909', 72]], 0.1),
    d('desert-khaki', 'Desert Khaki', 'light', 38.99, [['#e7dbd0', 12.92], ['#e3d9b8', 32.92], ['#e0d6a3', 52.11]]),
    d('forest', 'Forest', 'dark', 162.27, [['#142215', 11.2], ['#1f3a22', 29.93], ['#3b4a2a', 48.64], ['#7a7040', 67.85], ['#a98e4b', 83.54]], 0.2),
    d('hanami', 'Hanami', 'light', 38.08, [['#efaab3', 3.56], ['#e6cdb4', 35.49], ['#a6daa2', 68.78]]),
    d('lofi-vibes', 'LoFi Vibes', 'light', 179.52, [['#c8b6e2', 7.08], ['#e8b8c8', 34.94], ['#f2d2b0', 65.12], ['#b8d8e8', 96.23]]),
    d('mars', 'Mars', 'dark', 170.82, [['#2a0f0a', 14.61], ['#b5482a', 74.62]], 0.15),
    d('midnight-blurple', 'Midnight Blurple', 'dark', 48.17, [['#0d0f4a', 11.21], ['#3b3fd9', 61.92]], 0.15),
    d('mint-apple', 'Mint Apple', 'light', 180, [['#c6f0d4', 6.15], ['#a9dd95', 48.7], ['#e5f08a', 93.07]]),
    d('neon-nights', 'Neon Nights', 'dark', 180, [['#3a0a6b', 0], ['#c21fa0', 50], ['#1fd1e0', 100]], 0.3),
    d('retro-raincloud', 'Retro Raincloud', 'light', 148.71, [['#e8d8f2', 5.64], ['#a8c8e8', 26.38], ['#a8c8e8', 49.92], ['#e8d8f2', 73.12]]),
    d('retro-storm', 'Retro Storm', 'dark', 148.71, [['#2a1448', 5.64], ['#4a2b78', 26.38], ['#4a2b78', 49.92], ['#2a1448', 73.12]], 0.1),
    d('sepia', 'Sepia', 'dark', 69.98, [['#3b2a1e', 14.14], ['#7a5c3e', 60.35]], 0.1),
    d('strawberry-lemonade', 'Strawberry Lemonade', 'dark', 161.03, [['#b3204f', 18.79], ['#d94a6f', 49.76], ['#e8c04a', 80.72]], 0.25),
    d('sunrise', 'Sunrise', 'light', 154.19, [['#f6c46a', 8.62], ['#f28f6b', 48.07], ['#b86fc0', 76.04]]),
    d('sunset', 'Sunset', 'dark', 141.68, [['#2a1a5e', 27.57], ['#d1506b', 71.25]], 0.2),
    d('under-the-sea', 'Under the Sea', 'dark', 179.14, [['#0a5a7a', 1.91], ['#0b3d6b', 48.99], ['#07204a', 96.35]], 0.15),
];

/** Select-menu options for the Customize panel: "Default" first, then the themes (22 of Discord's 25 slots). */
export const BACKGROUND_CHOICES = [{ name: 'Default (flat colour)', value: 'default' }, ...BACKGROUNDS.map((b) => ({ name: b.name, value: b.key }))];

/** The background for a key, or null for none / unknown (so a typo falls back to the flat theme). */
export const backgroundOf = (key) => BACKGROUNDS.find((b) => b.key === String(key ?? '').toLowerCase()) ?? null;

/** Paints the gradient over the whole W x H picture, the way CSS `linear-gradient(<angle>, ...)` would. */
export function paintBackground(ctx, W, H, bg) {
    const rad = (bg.angle * Math.PI) / 180;
    const dx = Math.sin(rad);
    const dy = -Math.cos(rad);
    const len = Math.abs(W * dx) + Math.abs(H * dy);
    const cx = W / 2;
    const cy = H / 2;
    const grad = ctx.createLinearGradient(cx - (dx * len) / 2, cy - (dy * len) / 2, cx + (dx * len) / 2, cy + (dy * len) / 2);
    let last = 0;
    for (const [colour, pos] of bg.stops) {
        last = Math.min(1, Math.max(last, pos / 100));
        grad.addColorStop(last, colour);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    if (bg.shade) {
        ctx.fillStyle = `rgba(0,0,0,${bg.shade})`;
        ctx.fillRect(0, 0, W, H);
    }
}
