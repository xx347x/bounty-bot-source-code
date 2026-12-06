/**
 * bounty's Discord profile banner, assets/brand/profile-banner.jpg, cut to Discord's 5:2. Since 2026-11-27 it is the
 * cat on a deck chair in the shallows with fish shadows going past, turned 90 degrees to the left at hesis's word so
 * the tall picture lies wide (it was the sleeping cat from 2026-11-26).
 *
 * On every start bounty compares that file with the one it last put on its profile and, if it changed, sets it
 * (PATCH /users/@me, the same as changing it in the Developer Portal). Which file it set is remembered in
 * .runtime/profile-banner.sha (git ignores .runtime/), so a new picture is uploaded once, not on every start.
 * Discord allows only a few profile changes an hour: a refusal is logged and tried again on the next start.
 * To change the banner, replace the file; to stop bounty touching it, delete the file.
 *
 * `/bot info` and the other cards that show bounty's banner read the live one from Discord, so they follow by
 * themselves; assets/banner.jpg (the same picture at 1280x400) is what they use when Discord has none.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from './logger.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = path.join(ROOT, 'assets', 'brand', 'profile-banner.jpg');
const MARK = path.join(ROOT, '.runtime', 'profile-banner.sha');

export async function syncProfileBanner(client) {
    try {
        const picture = await readFile(FILE).catch(() => null);
        if (!picture || !client.user)
            return;
        const sha = createHash('sha1').update(picture).digest('hex');
        if ((await readFile(MARK, 'utf8').catch(() => '')).trim() === sha)
            return;
        await client.user.setBanner(picture);
        await mkdir(path.dirname(MARK), { recursive: true });
        await writeFile(MARK, sha);
        logger.info('profile banner set from assets/brand/profile-banner.jpg');
    }
    catch (err) {
        // Cosmetic: never stops the bot. Rate limits and refusals are tried again on the next start.
        logger.warn({ err: err?.message, code: err?.code ?? err?.status }, 'profile banner not set; trying again on the next start');
    }
}
