/**
 * Username and vanity drops: names that are free to take right now.
 *
 *  - Discord usernames are checked with the endpoint Discord's own sign-up page uses to say "this
 *    username is available" (`POST /unique-username/username-attempt-unauthed`). It is not part of
 *    the documented bot API, so Discord can rate-limit it, put a captcha on it or change it at any
 *    time; when it stops answering, drops pause and the log says why.
 *  - Server vanity URLs are checked with the normal invite lookup (`GET /invites/{code}`): a code
 *    Discord says does not exist is not in use by any server.
 *
 * One scanner runs for the whole bot (not one per server), at a gentle pace that respects every
 * rate limit Discord sends back, and each name is only checked once a week. What it finds is posted
 * to every `/username drop` channel in batches.
 */
import { Routes } from 'discord.js';
import { redis } from '../../core/cache.js';
import { logger } from '../../core/logger.js';

/** Short words people like as names. Most are taken; the scanner finds the ones that come free. */
const WORDS = `aura void haze glow nova lune zeph kiro miko yuki rei sora kai luna nyx onyx jade ruby opal mist dusk dawn
ember frost blaze storm drift echo flux grim hex ivy jinx karma lotus lyric myth neon nomad omen pixel quill raven
rogue sage shade siren solace sonic spark sylph tidal toxic venom vex vibe wisp wraith zen zenith zero arc ash bane
bliss bolt cove crux cyan dove fable fang fawn fern flare fury gale ghost grace halo hymn iris jolt kismet lark loom
lux lynx mars mint moth muse nebula noir nook oasis orbit petal plume prism pulse quartz rift rune scar slate snow
soul star sway thorn trace vale velvet verse viper vow wave wren yarn zest blue cloud cherry candy honey peach plum
berry mango kiwi lime cocoa latte mocha sugar spice salt pepper cider maple olive basil clove coral pearl amber
ivory sable onyx cobalt indigo violet scarlet crimson azure teal lilac rose poppy daisy tulip lily orchid aster
angel demon saint sin vice grief ache bleed blood bone cross crow fear gloom grave hollow lost mourn numb pale rot
scream sick tomb weep wilt wound cult kult kawaii chibi senpai baka neko kitsune oni ronin samurai shogun tengu yokai
akuma hikari kage kumo mizu yami yume ame hana hoshi kaze tsuki`.split(/\s+/).filter((w) => w.length >= 4);

const C = 'bcdfghjklmnprstvwxyz';
const V = 'aeiou';
const pick = (s) => s[Math.floor(Math.random() * s.length)];
/** A short name that is easy to say: kavo, lumi, zerok, nyra… */
function pronounceable() {
    const shapes = ['cvcv', 'cvcv', 'cvvc', 'cvcc', 'vcvc', 'cvcvc', 'cvccv', 'cvcvv'];
    return pick(shapes).split('').map((t) => (t === 'c' ? pick(C) : pick(V))).join('');
}
/** The next name to try, mixing liked words, spelling twists and made-up ones. */
export function candidate() {
    const r = Math.random();
    if (r < 0.35) {
        const w = pick(WORDS);
        const twist = Math.random();
        if (twist < 0.5)
            return w;
        if (twist < 0.65)
            return `${w}s`;
        if (twist < 0.8)
            return w.replace(/s/g, 'z').replace(/c/g, 'k');
        return `${w}x`;
    }
    return pronounceable();
}

const SEEN = 'bounty:drops:seen:';
const WEEK = 7 * 86_400;
/** True the first time a name is offered this week (so each one is only checked once). */
async function fresh(type, name) {
    const ok = await redis.set(`${SEEN}${type}:${name}`, '1', 'EX', WEEK, 'NX').catch(() => 'OK');
    return ok === 'OK';
}

/** Whether a Discord username is free. null = Discord did not say (rate-limited, captcha, down). */
export async function usernameFree(name) {
    try {
        const res = await fetch('https://discord.com/api/v9/unique-username/username-attempt-unauthed', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (rival username drops; +https://rival.cx)' },
            body: JSON.stringify({ username: name }),
            signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 429) {
            const body = await res.json().catch(() => ({}));
            return { free: null, retryAfter: Math.ceil(Number(body.retry_after ?? res.headers.get('retry-after') ?? 30) * 1000) };
        }
        if (!res.ok)
            return { free: null, retryAfter: 60_000, status: res.status };
        const body = await res.json().catch(() => null);
        if (typeof body?.taken !== 'boolean')
            return { free: null, retryAfter: 120_000, status: 'no answer' };
        return { free: !body.taken };
    }
    catch {
        return { free: null, retryAfter: 60_000 };
    }
}

/** Whether a vanity code is unused. null = could not tell. */
export async function vanityFree(client, code) {
    try {
        await client.rest.get(Routes.invite(code));
        return { free: false };
    }
    catch (err) {
        if (err?.code === 10006 || err?.status === 404)
            return { free: true };
        if (err?.status === 429)
            return { free: null, retryAfter: Math.ceil(Number(err?.rawError?.retry_after ?? 30) * 1000) };
        return { free: null, retryAfter: 30_000 };
    }
}

export const USERNAME_OK = /^[a-z0-9_.]{2,32}$/;
export const VANITY_OK = /^[a-z0-9-]{2,32}$/;

/**
 * The scanner. `onFound(type, name)` is called for each free name. Runs while `wanted()` says some
 * server has a drops channel; otherwise it idles and checks nothing.
 */
export class DropScanner {
    client;
    onFound;
    wanted;
    timer = null;
    nextUser = 0;
    nextVanity = 0;
    warned = 0;
    constructor(client, { onFound, wanted }) {
        this.client = client;
        this.onFound = onFound;
        this.wanted = wanted;
    }
    start() {
        if (this.timer)
            return;
        // Usernames: about one check every 6 seconds. Vanities: one every 8.
        this.timer = setInterval(() => void this.tick().catch(() => undefined), 2000);
        this.timer.unref?.();
    }
    async tick() {
        const want = this.wanted();
        const now = Date.now();
        if (want.usernames && now >= this.nextUser) {
            this.nextUser = now + 6000;
            const name = candidate();
            if (USERNAME_OK.test(name) && name.length >= 4 && await fresh('u', name)) {
                const r = await usernameFree(name);
                if (r.free === null) {
                    // Give the name back so it is tried again later, and slow down.
                    await redis.del(`${SEEN}u:${name}`).catch(() => undefined);
                    this.nextUser = Date.now() + (r.retryAfter ?? 60_000);
                    if (now - this.warned > 30 * 60_000) {
                        this.warned = now;
                        logger.warn({ status: r.status ?? 429, waitMs: r.retryAfter }, 'username drops: Discord is not answering username checks right now; slowing down');
                    }
                }
                else if (r.free)
                    await this.onFound('username', name);
            }
        }
        if (want.vanities && now >= this.nextVanity) {
            this.nextVanity = now + 8000;
            const code = candidate().replace(/[^a-z0-9-]/g, '');
            if (VANITY_OK.test(code) && code.length >= 4 && await fresh('v', code)) {
                const r = await vanityFree(this.client, code);
                if (r.free === null) {
                    await redis.del(`${SEEN}v:${code}`).catch(() => undefined);
                    this.nextVanity = Date.now() + (r.retryAfter ?? 30_000);
                }
                else if (r.free)
                    await this.onFound('vanity', code);
            }
        }
    }
}
