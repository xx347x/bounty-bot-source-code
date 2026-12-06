/**
 * bounty's Discord profile picture (hesis, 2026-12-02: the cat in a Santa hat with a camera, on black; before that the cat in sunglasses),
 * assets/brand/profile-avatar.png.
 *
 * Works like profilebanner.js: on every start bounty compares that file with the one it last put on its profile and,
 * if it changed, sets it (PATCH /users/@me, the same as changing it in the Developer Portal). Which file it set is
 * remembered in .runtime/profile-avatar.sha (git ignores .runtime/), so a new picture is uploaded once, not on every
 * start. Discord allows only a few profile changes an hour: a refusal is logged and tried again on the next start.
 * To change the picture, replace the file; to stop bounty touching it, delete the file.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from './logger.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = path.join(ROOT, 'assets', 'brand', 'profile-avatar.png');
const MARK = path.join(ROOT, '.runtime', 'profile-avatar.sha');

export async function syncProfileAvatar(client) {
    try {
        const picture = await readFile(FILE).catch(() => null);
        if (!picture || !client.user)
            return;
        const sha = createHash('sha1').update(picture).digest('hex');
        if ((await readFile(MARK, 'utf8').catch(() => '')).trim() === sha)
            return;
        await client.user.setAvatar(picture);
        await mkdir(path.dirname(MARK), { recursive: true });
        await writeFile(MARK, sha);
        logger.info('profile picture set from assets/brand/profile-avatar.png');
    }
    catch (err) {
        // Cosmetic: never stops the bot. Rate limits and refusals are tried again on the next start.
        logger.warn({ err: err?.message, code: err?.code ?? err?.status }, 'profile picture not set; trying again on the next start');
    }
}
