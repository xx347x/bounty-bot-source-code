/**
 * The picture at the top of `,userinfo`, drawn like a row of Discord's member list (hesis, 2026-11-23,
 * from two screenshots of it): their avatar with its decoration and a status dot cut into the corner,
 * their name in their display-name font and their role colour (or their own name colours), their server
 * tag as a small pill after it, and under it what they are doing and their custom status. Behind it all,
 * their nameplate when they have one (else their banner), fading into the dark on the left.
 *
 * The name is drawn in the typeface their display-name style uses where that typeface is an open font
 * (bundled in assets/fonts/name), and in the closest bundled font otherwise. Any picture that fails to
 * load is simply left out, so the strip always renders.
 */
import { drawCircleImage, emojiAt, ellipsize, fillRound, fontString, loadEmojiImage, loadImage, measure, newCanvas, roundRectPath, toPng } from './canvaskit.js';
import { drawStyledName, nameFont } from './namestyle.js';

const W = 1000;
const H = 170;
const SCALE = 2;
const BASE = '#2b2a30';
const SANS = 'BountySans, "Noto Sans", sans-serif';

/** Discord's status colours. */
const STATUS = { online: '#23a55a', idle: '#f0b232', dnd: '#f23f43', offline: '#80848e', invisible: '#80848e', streaming: '#8c50ff' };

const hex = (n) => `#${Number(n).toString(16).padStart(6, '0')}`;

/** A guild tag (Discord's "server tag"): { tag, badgeUrl } or null. Takes a discord.js user or the raw API user. */
export function serverTagOf(user) {
    const g = user?.primaryGuild ?? user?.primary_guild ?? null;
    const enabled = g?.identityEnabled ?? g?.identity_enabled;
    const guildId = g?.identityGuildId ?? g?.identity_guild_id;
    if (!g || enabled === false || !g.tag)
        return null;
    const badgeUrl = guildId && /^[\w]{6,64}$/.test(g.badge ?? '') ? `https://cdn.discordapp.com/guild-tag-badges/${guildId}/${g.badge}.png?size=64` : null;
    return { tag: String(g.tag).slice(0, 8), badgeUrl };
}

/**
 * Discord's display-name typefaces by the id the API sends (`display_name_styles.font_id`). Six are open
 * fonts bundled in assets/fonts/name (and Pixelify, already here); the other four are drawn with the
 * closest bundled font. 11 is gg sans, drawn with the default.
 */
const FALLBACK = 'BountySans, "Noto Sans", sans-serif';
const FACES = {
    1: { family: `NBangers, BountyImpact, ${FALLBACK}`, weight: 400 }, // Bangers
    2: { family: `NBioRhyme, BountySerif, serif`, weight: 700 }, // BioRhyme
    3: { family: `NCherryBomb, QMPlusRounded, ${FALLBACK}`, weight: 400 }, // Cherry Bomb One
    4: { family: `NChicle, BountyComic, ${FALLBACK}`, weight: 400 }, // Chicle
    5: { family: 'QInconsolata, BountyMono, monospace', weight: 700 }, // Compagnon (a typewriter face)
    6: { family: `NMuseoModerno, ${FALLBACK}`, weight: 700 }, // MuseoModerno
    7: { family: 'BountyPapyrus, Almendra, fantasy', weight: 700 }, // Neo Castel (blackletter)
    8: { family: `BountyPixel, ${FALLBACK}`, weight: 700 }, // Pixelify Sans
    9: { family: `QDelaGothic, ${FALLBACK}`, weight: 400 }, // Ribes (heavy display)
    10: { family: 'QZenOldMincho, BountySerif, serif', weight: 700 }, // Sinistre (sharp serif)
};
const EFFECT_IDS = { 1: 'solid', 2: 'gradient', 3: 'neon', 4: 'toon', 5: 'pop', 6: 'gummy', 7: 'prism' };

/**
 * How their name is drawn: their display-name font always; in a server the colour comes from their top
 * coloured role (a gradient for an enhanced role colour), as Discord does there; elsewhere their own
 * name colours and effect. `colour` is the main colour as a number, for the card's accent stripe.
 */
export function nameLookOf(raw, member) {
    const s = raw?.display_name_styles ?? null;
    const face = FACES[s?.font_id] ?? null;
    const base = face ? { font: 'custom', face } : { font: 'default' };
    const role = member?.roles?.color ?? null;
    if (role && (role.color || role.colors?.primaryColor)) {
        const c = role.colors ?? {};
        const list = [c.primaryColor ?? role.color, c.secondaryColor, c.tertiaryColor].filter((v) => typeof v === 'number' && v > 0).map(hex);
        return { style: { ...base, effect: list.length > 1 ? 'gradient' : 'solid', colours: list }, colour: c.primaryColor ?? role.color };
    }
    if (s) {
        const colours = (Array.isArray(s.colors) ? s.colors : []).filter((v) => typeof v === 'number').map(hex);
        const effect = EFFECT_IDS[s.effect_id] ?? (colours.length > 1 ? 'gradient' : 'solid');
        return { style: { ...base, effect, colours: colours.length ? colours : ['#f2f3f5'] }, colour: typeof s.colors?.[0] === 'number' ? s.colors[0] : null };
    }
    return { style: null, colour: null };
}

/** Their nameplate's picture (the still one) from the raw API user, or null. Also used by the voice leaderboard. */
export function nameplateUrlOf(raw) {
    const asset = raw?.collectibles?.nameplate?.asset;
    return asset && /^[\w/.-]+\/$/.test(asset) ? `https://cdn.discordapp.com/assets/collectibles/${asset}static.png` : null;
}
/** Their avatar decoration's picture from the raw API user, or null. */
export function decorationUrlOf(raw, size = 240) {
    const deco = raw?.avatar_decoration_data?.asset ?? null;
    return deco && /^[\w]+$/.test(deco) ? `https://cdn.discordapp.com/avatar-decoration-presets/${deco}.png?size=${size}&passthrough=false` : null;
}
/** Nameplate colour themes (the tint behind the art), by the palette name the API sends. */
export const PLATE_TINT = {
    crimson: '#900007', berry: '#893a99', sky: '#0080b7', teal: '#086460', forest: '#2d5401', bubble_gum: '#dc3e97',
    violet: '#730bc8', cobalt: '#0131c2', clover: '#047b20', lemon: '#f6cd12', white: '#ffffff',
};

/** The activity shown in the strip: what they are doing (not the custom status), or null. */
const ACTIVITY_WORD = { 0: 'Playing', 1: 'Streaming', 2: 'Listening to', 3: 'Watching', 5: 'Competing in' };
export function presenceLine(presence) {
    const list = presence?.activities ?? [];
    const custom = list.find((a) => Number(a.type) === 4) ?? null;
    const doing = list.find((a) => [0, 1, 2, 3, 5].includes(Number(a.type))) ?? null;
    const text = custom?.state ? String(custom.state) : doing ? `${ACTIVITY_WORD[Number(doing.type)]} ${doing.name}` : '';
    const e = custom?.emoji ?? null;
    const emojiRun = e?.id ? { url: `https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? 'gif' : 'png'}?size=64` } : e?.name ? { char: e.name } : null;
    if (!text && !emojiRun && !doing)
        return null;
    return { kind: doing ? Number(doing.type) : null, emoji: emojiRun, text };
}

/* ----------------------------------------------------------------- icons */

/** Small activity icons in Discord's member-list colours, drawn as shapes so they stay sharp. */
export function drawActivityIcon(ctx, kind, x, cy, s) {
    ctx.save();
    if (kind === 2) { // listening: a pair of notes
        ctx.fillStyle = '#23a55a';
        ctx.strokeStyle = '#23a55a';
        ctx.lineWidth = s * 0.11;
        ctx.beginPath();
        ctx.ellipse(x + s * 0.27, cy + s * 0.26, s * 0.17, s * 0.13, -0.35, 0, Math.PI * 2);
        ctx.ellipse(x + s * 0.8, cy + s * 0.16, s * 0.17, s * 0.13, -0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x + s * 0.42, cy + s * 0.24);
        ctx.lineTo(x + s * 0.42, cy - s * 0.38);
        ctx.lineTo(x + s * 0.95, cy - s * 0.48);
        ctx.lineTo(x + s * 0.95, cy + s * 0.14);
        ctx.stroke();
    }
    else if (kind === 1) { // streaming: a purple screen with a play mark
        fillRound(ctx, x, cy - s * 0.38, s, s * 0.72, s * 0.14, '#8c50ff');
        ctx.fillStyle = BASE;
        ctx.beginPath();
        ctx.moveTo(x + s * 0.4, cy - s * 0.18);
        ctx.lineTo(x + s * 0.68, cy - s * 0.02);
        ctx.lineTo(x + s * 0.4, cy + s * 0.14);
        ctx.closePath();
        ctx.fill();
    }
    else if (kind === 3) { // watching: a screen on a stand
        fillRound(ctx, x, cy - s * 0.4, s, s * 0.66, s * 0.12, '#23a55a');
        ctx.fillStyle = '#23a55a';
        ctx.fillRect(x + s * 0.3, cy + s * 0.34, s * 0.4, s * 0.09);
    }
    else if (kind === 5) { // competing: a trophy
        ctx.fillStyle = '#f0b232';
        ctx.beginPath();
        ctx.moveTo(x + s * 0.2, cy - s * 0.42);
        ctx.lineTo(x + s * 0.8, cy - s * 0.42);
        ctx.quadraticCurveTo(x + s * 0.8, cy + s * 0.12, x + s * 0.5, cy + s * 0.14);
        ctx.quadraticCurveTo(x + s * 0.2, cy + s * 0.12, x + s * 0.2, cy - s * 0.42);
        ctx.fill();
        ctx.fillRect(x + s * 0.44, cy + s * 0.1, s * 0.12, s * 0.2);
        ctx.fillRect(x + s * 0.28, cy + s * 0.28, s * 0.44, s * 0.12);
    }
    else { // playing: a controller
        ctx.fillStyle = '#23a55a';
        const top = cy - s * 0.3;
        ctx.beginPath();
        ctx.moveTo(x + s * 0.28, top);
        ctx.lineTo(x + s * 0.72, top);
        ctx.quadraticCurveTo(x + s * 0.98, top, x + s, cy + s * 0.2);
        ctx.quadraticCurveTo(x + s * 1.02, cy + s * 0.42, x + s * 0.84, cy + s * 0.4);
        ctx.quadraticCurveTo(x + s * 0.72, cy + s * 0.38, x + s * 0.64, cy + s * 0.18);
        ctx.lineTo(x + s * 0.36, cy + s * 0.18);
        ctx.quadraticCurveTo(x + s * 0.28, cy + s * 0.38, x + s * 0.16, cy + s * 0.4);
        ctx.quadraticCurveTo(x - s * 0.02, cy + s * 0.42, x, cy + s * 0.2);
        ctx.quadraticCurveTo(x + s * 0.02, top, x + s * 0.28, top);
        ctx.fill();
        ctx.fillStyle = BASE;
        const u = s * 0.07;
        ctx.fillRect(x + s * 0.25 - u * 0.5, cy - s * 0.1 - u * 1.6, u, u * 3.2); // d-pad
        ctx.fillRect(x + s * 0.25 - u * 1.6, cy - s * 0.1 - u * 0.5, u * 3.2, u);
        ctx.beginPath();
        ctx.arc(x + s * 0.72, cy - s * 0.16, u * 0.8, 0, Math.PI * 2);
        ctx.arc(x + s * 0.82, cy - s * 0.04, u * 0.8, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

/** The status dot, in a ring cut out of the avatar like Discord's, in each status's own shape. */
function drawStatus(ctx, status, cx, cy, r) {
    ctx.beginPath();
    ctx.arc(cx, cy, r + 6, 0, Math.PI * 2);
    ctx.fillStyle = BASE;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = STATUS[status] ?? STATUS.offline;
    ctx.fill();
    ctx.fillStyle = BASE;
    if (status === 'idle') {
        ctx.beginPath();
        ctx.arc(cx - r * 0.42, cy - r * 0.42, r * 0.6, 0, Math.PI * 2);
        ctx.fill();
    }
    else if (status === 'dnd') {
        fillRound(ctx, cx - r * 0.58, cy - r * 0.16, r * 1.16, r * 0.32, r * 0.16, BASE);
    }
    else if (status === 'streaming') {
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.3, cy - r * 0.45);
        ctx.lineTo(cx + r * 0.5, cy);
        ctx.lineTo(cx - r * 0.3, cy + r * 0.45);
        ctx.closePath();
        ctx.fill();
    }
    else if (status !== 'online') {
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.48, 0, Math.PI * 2);
        ctx.fill();
    }
}

/** Splits text into plain runs and emoji runs, so emoji are drawn as pictures. */
export function runsOf(text) {
    const out = [];
    let buf = '';
    for (let i = 0; i < text.length;) {
        const e = emojiAt(text, i);
        if (e) {
            if (buf)
                out.push({ text: buf });
            buf = '';
            out.push({ char: e });
            i += e.length;
        }
        else {
            const ch = String.fromCodePoint(text.codePointAt(i));
            buf += ch;
            i += ch.length;
        }
    }
    if (buf)
        out.push({ text: buf });
    return out;
}

/* ------------------------------------------------------------------ strip */

/**
 * PNG bytes of the strip.
 *   user      the discord.js user (fetched, for the banner)
 *   raw       the raw API user (`GET /users/:id`), for the nameplate, name style, decoration and tag
 *   member    the server member, for the server name and role colour (null in DMs or when not in it)
 *   status    'online' | 'idle' | 'dnd' | 'offline' | 'streaming', or null to leave the dot out
 *   presence  for the line under the name (null leaves it out)
 *   over      what `/generate fake-user` changes; a key that is left out keeps the real thing:
 *             name, style (a name style, or null for the default look), tag ({ tag, badgeUrl } or null),
 *             line ({ kind, emoji, text } or null), background ({ colours } in place of the nameplate)
 */
export async function drawUserHeader({ user, raw = null, member = null, status = null, presence = null, over = {} }) {
    const { canvas, ctx } = await newCanvas(W, H, SCALE);
    const plate = raw?.collectibles?.nameplate ?? null;
    const plateUrl = plate?.asset && /^[\w/.-]+\/$/.test(plate.asset) ? `https://cdn.discordapp.com/assets/collectibles/${plate.asset}static.png` : null;
    const bannerUrl = user.bannerURL?.({ size: 1024, extension: 'png' }) ?? null;
    const avatarUrl = (member?.displayAvatarURL?.({ size: 256, extension: 'png' })) ?? user.displayAvatarURL?.({ size: 256, extension: 'png' }) ?? null;
    const deco = raw?.avatar_decoration_data?.asset ?? null;
    const decoUrl = deco && /^[\w]+$/.test(deco) ? `https://cdn.discordapp.com/avatar-decoration-presets/${deco}.png?size=240&passthrough=false` : null;
    const tag = over.tag !== undefined ? over.tag : serverTagOf(raw ?? user);
    const line = over.line !== undefined ? over.line : presenceLine(presence);
    const custom = over.background?.colours?.length ? over.background.colours : null;
    const [art, avatar, decoration, badge, lineEmoji] = await Promise.all([
        custom ? null : loadImage(plateUrl).then((img) => img ?? loadImage(bannerUrl)),
        loadImage(avatarUrl), loadImage(decoUrl), loadImage(tag?.badgeUrl),
        line?.emoji ? loadEmojiImage(line.emoji) : null,
    ]);
    const fromPlate = Boolean(plateUrl && art && art.width && art.height && art.height < art.width / 2.2);

    // The row: dark, with their nameplate (or banner) on the right, fading into the dark on the left.
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 26);
    ctx.clip();
    ctx.fillStyle = BASE;
    ctx.fillRect(0, 0, W, H);
    const tint = custom ? null : PLATE_TINT[plate?.palette] ?? (typeof user.accentColor === 'number' ? hex(user.accentColor) : null);
    if (custom) {
        // Their own colours: one fades in from the left, two or more run left to right the same way.
        const g = ctx.createLinearGradient(W * 0.3, 0, W, 0);
        const list = custom.length === 1 ? [custom[0], custom[0]] : custom;
        g.addColorStop(0, `${list[0]}00`);
        list.forEach((c, i) => g.addColorStop(Math.min(1, 0.45 + (0.55 * i) / (list.length - 1)), `${c}d0`));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
    }
    if (tint) {
        const g = ctx.createLinearGradient(0, 0, W, 0);
        g.addColorStop(0.25, 'rgba(0,0,0,0)');
        g.addColorStop(1, `${tint}40`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
    }
    if (art?.width && art?.height) {
        // A nameplate spans the row; a banner is fitted to the row's height and sits at the right.
        const scale = fromPlate ? Math.max(W / art.width, H / art.height) : H / art.height * 1.05;
        const dw = art.width * scale;
        const dh = art.height * scale;
        const dx = W - dw;
        ctx.drawImage(art, dx, (H - dh) / 2, dw, dh);
        const fade = ctx.createLinearGradient(Math.max(0, dx), 0, W, 0);
        fade.addColorStop(0, BASE);
        fade.addColorStop(fromPlate ? 0.35 : 0.45, `${BASE}b0`);
        fade.addColorStop(1, `${BASE}00`);
        ctx.fillStyle = fade;
        ctx.fillRect(Math.max(0, dx), 0, W - Math.max(0, dx), H);
        if (dx > 0) {
            ctx.fillStyle = BASE;
            ctx.fillRect(0, 0, dx + 1, H);
        }
    }
    ctx.restore();

    // The avatar, its decoration over it, and the status dot.
    const size = 112;
    const ax = 30;
    const ay = (H - size) / 2;
    drawCircleImage(ctx, avatar, ax, ay, size, '#5865f2', user.username ?? '');
    if (decoration) {
        const d = size * 1.2;
        ctx.drawImage(decoration, ax - (d - size) / 2, ay - (d - size) / 2, d, d);
    }
    if (status)
        drawStatus(ctx, status, ax + size - 17, ay + size - 17, 17);

    // The name, in their font and colour, then the server tag pill.
    const name = String(over.name ?? member?.displayName ?? user.globalName ?? user.username ?? '').trim() || 'Unknown';
    const look = over.style !== undefined ? { style: over.style } : nameLookOf(raw, member);
    const nameSize = 54;
    const nx = ax + size + 30;
    const nameBase = line ? 84 : H / 2 + nameSize * 0.36;
    const pillH = 46;
    let pillW = 0;
    let tagFont = '';
    if (tag) {
        tagFont = fontString(SANS, 28, { weight: 600 });
        pillW = 14 + (badge ? 30 + 8 : 0) + measure(tagFont, tag.tag) + 16;
    }
    const roomForName = W - nx - 36 - (tag ? pillW + 16 : 0);
    const shown = ellipsize(nameFont(look.style, nameSize, { weight: 600 }), name, roomForName);
    let x = nx;
    for (const run of runsOf(shown)) {
        if (run.char) {
            const img = await loadEmojiImage({ char: run.char });
            if (img)
                ctx.drawImage(img, x + 2, nameBase - nameSize * 0.82, nameSize * 0.9, nameSize * 0.9);
            x += nameSize * 0.9 + 4;
        }
        else {
            x += drawStyledName(ctx, run.text, x, nameBase, { size: nameSize, style: look.style, fallback: '#f2f3f5', weight: 600 });
        }
    }
    if (tag) {
        const px = x + 16;
        const py = nameBase - nameSize * 0.36 - pillH / 2;
        fillRound(ctx, px, py, pillW, pillH, 11, 'rgba(255,255,255,0.08)');
        let tx = px + 14;
        if (badge) {
            ctx.drawImage(badge, tx, py + (pillH - 30) / 2, 30, 30);
            tx += 38;
        }
        ctx.font = tagFont;
        ctx.fillStyle = '#f2f3f5';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag.tag, tx, py + pillH / 2 + 1);
        ctx.textBaseline = 'alphabetic';
    }

    // What they are doing: the activity icon, a dot, then their custom status (emoji first).
    if (line) {
        const cy = 124;
        const s = 32;
        let lx = nx + 2;
        const font = fontString(SANS, 30, { weight: 500 });
        if (line.kind != null) {
            drawActivityIcon(ctx, line.kind, lx, cy, s);
            lx += s + 12;
            if (line.text || lineEmoji) {
                ctx.font = font;
                ctx.fillStyle = '#b5bac1';
                ctx.textBaseline = 'middle';
                ctx.fillText('•', lx, cy);
                lx += measure(font, '•') + 12;
            }
        }
        if (lineEmoji) {
            ctx.drawImage(lineEmoji, lx, cy - 16, 32, 32);
            lx += 40;
        }
        if (line.text) {
            ctx.font = font;
            ctx.fillStyle = '#b5bac1';
            ctx.textBaseline = 'middle';
            const text = ellipsize(font, line.text.replace(/\s+/g, ' '), W - lx - 36);
            for (const run of runsOf(text)) {
                if (run.char) {
                    const img = await loadEmojiImage({ char: run.char });
                    if (img)
                        ctx.drawImage(img, lx + 1, cy - 15, 30, 30);
                    lx += 34;
                }
                else {
                    ctx.fillText(run.text, lx, cy);
                    lx += measure(font, run.text);
                }
            }
        }
        ctx.textBaseline = 'alphabetic';
    }
    return toPng(canvas);
}
