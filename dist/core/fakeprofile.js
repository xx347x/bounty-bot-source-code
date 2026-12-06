/**
 * Fake Discord profile renderer (canvas), used by `/generate fake-profile`.
 *
 * Draws the user-profile card: banner, avatar with a status dot, badges, name
 * and username (with pronouns), custom status, an About Me / Member Since panel,
 * mutual servers and friends, a "Playing" activity card, and the action buttons.
 *
 * Badges are only ever the ones the real account has (read from its public
 * flags); there is deliberately no way to add a badge the person does not have.
 * No watermark; the disclosure sits in the card under the image (see fakegen.js).
 *
 * renderFakeProfile(profile) → PNG Buffer
 *
 * profile: {
 *   theme: 'dark' | 'light', amoled?: boolean,
 *   name, username, pronouns?, clanTag?: { tag, badge?: Image }, appTag?: 'app' | 'verified',
 *   avatar?: Image, status: 'online' | 'idle' | 'dnd' | 'offline', customStatus?,
 *   banner?: Image, bannerColour?: '#rrggbb',
 *   badges?: [{ img?: Image, colour, label }],
 *   bio?, memberSince?, serverSince?: { name, icon?: Image, date },
 *   added?: string (Friends Since date), friend?: boolean (shows "Friends" on the button), mutualFriends?: string, mutualServers?: string,
 *   playing?: { name, icon?: Image, party?, time?, streak?, trending?: string, ask?: boolean },
 *   showButtons?: boolean,
 *   platform?: 'mobile', minimized?: boolean, decoration?: Image (avatar decoration),
 *   layout?: 'popout' | 'full' | 'classic' (default classic here; fakegen picks the default), connections?: [{ type, name }],
 *   mutualAvatar?: Image
 * }
 */
import {
    DISPLAY_FONTS, canvasLib, clamp, drawCircleImage, drawCoverImage, drawRich, ellipsize, fillRound, fontString,
    layoutRich, measure, newCanvas, parseBlocks, preloadEmoji, roundRectPath, themeOf, toPng, THEMES,
} from './canvaskit.js';
import { drawArrow, drawConnectionIcon } from './fakeconnections.js';
import { renderProfileNew } from './fakeprofilenew.js';
import { drawStyledName, linearGradient, nameFont as styledNameFont } from './namestyle.js';

const W = 380;
const M = 16;
const PANEL_PAD = 12;
const BANNER_H = 120;
const AVATAR = 84;

const STATUS_COLOURS = { online: '#23a55a', idle: '#f0b232', dnd: '#f23f43', offline: '#80848e' };

/** Mean colour of an image, used for the default banner like Discord's profile theme. */
async function averageColour(img) {
    try {
        const { createCanvas } = await canvasLib();
        const c = createCanvas(1, 1);
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0, 1, 1);
        const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
        return `rgb(${r},${g},${b})`;
    }
    catch {
        return '#5865f2';
    }
}

/** A stable pastel for placeholder circles (mutual avatars, default game icon). */
function pastel(seed, i = 0) {
    let h = 7;
    for (const ch of `${seed}${i}`)
        h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `hsl(${h} 55% 52%)`;
}

function drawStatusDot(ctx, cx, cy, r, status, ring) {
    ctx.fillStyle = ring;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = STATUS_COLOURS[status] ?? STATUS_COLOURS.offline;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    if (status === 'idle') {
        // The crescent: a disc of the ring colour bitten out of the corner.
        ctx.fillStyle = ring;
        ctx.beginPath();
        ctx.arc(cx - r * 0.38, cy - r * 0.38, r * 0.62, 0, Math.PI * 2);
        ctx.fill();
    }
    else if (status === 'dnd') {
        ctx.fillStyle = ring;
        roundRectPath(ctx, cx - r * 0.58, cy - r * 0.17, r * 1.16, r * 0.34, r * 0.17);
        ctx.fill();
    }
    else if (status === 'offline') {
        ctx.fillStyle = ring;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
        ctx.fill();
    }
}

/** A tiny stand-in for the Discord mark: a blurple rounded shape with two eyes. */
function drawDiscordMark(ctx, x, y, s = 16) {
    fillRound(ctx, x, y + s * 0.1, s, s * 0.78, s * 0.3, '#5865f2');
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x + s * 0.34, y + s * 0.5, s * 0.1, 0, Math.PI * 2);
    ctx.arc(x + s * 0.66, y + s * 0.5, s * 0.1, 0, Math.PI * 2);
    ctx.fill();
}

function drawChevron(ctx, x, y, colour) {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x + 4, y);
    ctx.lineTo(x, y + 4);
    ctx.stroke();
    ctx.restore();
}

/** The mobile status icon: a small phone in the status colour, with the screen cut out. */
function drawPhone(ctx, cx, cy, status, ring) {
    const w = 17;
    const h = 26;
    fillRound(ctx, cx - w / 2 - 4, cy - h / 2 - 4, w + 8, h + 8, 9, ring);
    fillRound(ctx, cx - w / 2, cy - h / 2, w, h, 4, STATUS_COLOURS[status] ?? STATUS_COLOURS.offline);
    fillRound(ctx, cx - w / 2 + 2.5, cy - h / 2 + 4.5, w - 5, h - 11, 1.5, ring);
}

export async function renderFakeProfile(p) {
    await canvasLib();
    // The newer layouts (compact popout, full profile) live in fakeprofilenew.js; 'classic' is drawn below.
    if (p.layout === 'popout' || p.layout === 'full' || p.layout === 'mobile')
        return renderProfileNew(p);
    // Minimized: just the header (banner, avatar, names, custom status).
    if (p.minimized)
        p = { ...p, bio: null, memberSince: null, serverSince: null, added: null, mutualFriends: null, mutualServers: null, playing: null, showButtons: false };
    const theme = p.amoled ? THEMES.amoled : themeOf(p.theme);
    const cfg = DISPLAY_FONTS.default;
    const F = (size, weight = 400, extra = {}) => fontString(cfg.family, size, { weight, ...extra });
    const innerW = W - M * 2 - PANEL_PAD * 2;
    const rich = (text, o = {}) => {
        const blocks = parseBlocks(text, { markdown: true });
        return { blocks, make: () => layoutRich(blocks, { family: cfg.family, theme, width: innerW, size: 14, lineHeight: 19, ...o }) };
    };

    // Emoji in the bio and custom status need their images before layout.
    const bio = p.bio ? rich(p.bio) : null;
    const status = p.customStatus ? rich(p.customStatus, { width: W - M * 2, color: theme.panelText }) : null;
    await Promise.all([bio && preloadEmoji(bio.blocks), status && preloadEmoji(status.blocks)].filter(Boolean));
    const bioL = bio?.make();
    const statusL = status?.make();

    /* ---------------------------------------------------- measure panel rows */
    const sections = [];
    if (bioL)
        sections.push({ h: 20 + bioL.height, draw: (ctx, x, y) => { heading(ctx, 'About Me', x, y); drawRich(ctx, bioL, x, y + 20); } });
    const dates = [];
    if (p.memberSince)
        dates.push({ mark: 'discord', text: p.memberSince });
    if (p.serverSince?.date)
        dates.push({ mark: 'server', text: p.serverSince.date, server: p.serverSince });
    if (dates.length) {
        sections.push({
            h: 20 + 20,
            draw: (ctx, x, y) => {
                heading(ctx, 'Member Since', x, y);
                let dx = x;
                dates.forEach((d, i) => {
                    if (i > 0) {
                        ctx.fillStyle = theme.faint;
                        ctx.beginPath();
                        ctx.arc(dx + 6, y + 31, 2, 0, Math.PI * 2);
                        ctx.fill();
                        dx += 16;
                    }
                    if (d.mark === 'discord')
                        drawDiscordMark(ctx, dx, y + 21, 16);
                    else
                        drawCircleImage(ctx, d.server.icon ?? null, dx, y + 21, 16, pastel(d.server.name ?? 'server'), d.server.name ?? 's');
                    ctx.font = F(14, 400);
                    ctx.fillStyle = theme.panelText;
                    ctx.fillText(d.text, dx + 22, y + 34);
                    dx += 22 + measure(F(14, 400), d.text) + 8;
                });
            },
        });
    }
    if (p.added) {
        sections.push({
            h: 20 + 20,
            draw: (ctx, x, y) => {
                heading(ctx, 'Friends Since', x, y);
                ctx.font = F(14, 400);
                ctx.fillStyle = theme.panelText;
                ctx.fillText(p.added, x, y + 34);
            },
        });
    }
    if (p.connections?.length) {
        const list = p.connections.slice(0, 6);
        sections.push({
            h: 20 + list.length * 28 - 4,
            draw: (ctx, x, y) => {
                heading(ctx, 'Connections', x, y);
                list.forEach((c, i) => {
                    const top = y + 22 + i * 28;
                    drawConnectionIcon(ctx, c.type, x, top, 24, { dark: theme.name !== 'light' });
                    ctx.font = F(14, 500);
                    ctx.fillStyle = theme.panelText;
                    const text = ellipsize(F(14, 500), c.name, innerW - 60);
                    ctx.fillText(text, x + 32, top + 17);
                    drawArrow(ctx, x + 32 + measure(F(14, 500), text) + 6, top + 8, 8, theme.panelText);
                });
            },
        });
    }
    const mutuals = [];
    if (p.mutualServers)
        mutuals.push({ label: `${p.mutualServers} Mutual ${p.mutualServers === '1' ? 'Server' : 'Servers'}`, seed: 'servers', round: false });
    if (p.mutualFriends)
        mutuals.push({ label: `${p.mutualFriends} Mutual ${p.mutualFriends === '1' ? 'Friend' : 'Friends'}`, seed: 'friends', round: true });
    for (const m of mutuals) {
        sections.push({
            h: 28,
            draw: (ctx, x, y) => {
                // Overlapping icons, each ringed in the panel colour so they read as a stack.
                for (let i = 0; i < 3; i++) {
                    const bx = x + i * 14;
                    ctx.fillStyle = pastel(m.seed, i);
                    ctx.strokeStyle = theme.panel;
                    ctx.lineWidth = 2.5;
                    if (m.round) {
                        ctx.beginPath();
                        ctx.arc(bx + 10, y + 14, 10, 0, Math.PI * 2);
                    }
                    else {
                        roundRectPath(ctx, bx, y + 4, 20, 20, 6);
                    }
                    ctx.stroke();
                    ctx.fill();
                }
                ctx.font = F(14, 500);
                ctx.fillStyle = theme.panelText;
                ctx.fillText(m.label, x + 62, y + 19);
                drawChevron(ctx, x + innerW - 6, y + 14, theme.muted);
            },
        });
    }

    const panelH = sections.length
        ? PANEL_PAD * 2 + sections.reduce((s, sec) => s + sec.h, 0) + (sections.length - 1) * 25
        : 0;

    /* ------------------------------------------------------ playing section */
    let playing = null;
    if (p.playing?.name) {
        const g = p.playing;
        const lines = [];
        if (g.party)
            lines.push({ text: g.party, font: F(13, 400), colour: theme.muted });
        if (g.time)
            lines.push({ text: g.time, font: F(13, 400), colour: theme.muted });
        if (g.streak)
            lines.push({ text: `🔥 ${g.streak}`, font: F(13, 500), colour: '#f0b232', emoji: true });
        const textH = 20 + lines.length * 18 + (g.trending ? 22 : 0);
        const rowH = Math.max(60, textH);
        playing = { g, lines, rowH, h: PANEL_PAD * 2 + 22 + rowH + (g.ask ? 44 : 0) };
        // The streak line carries an emoji; load it as an image so it renders on any host.
        if (g.streak) {
            const { loadEmojiImage } = await import('./canvaskit.js');
            playing.flame = await loadEmojiImage({ char: '🔥' });
        }
    }

    /* --------------------------------------------------------- header geometry */
    const nameY = BANNER_H + AVATAR / 2 + 18;
    let headerH = 62;
    if (statusL)
        headerH += statusL.height + 6;
    const buttonsH = p.showButtons ? 52 : 0;
    const H = Math.ceil(nameY + headerH + (panelH ? panelH + 12 : 0) + (playing ? playing.h + 12 : 0) + buttonsH + 30);

    /* ------------------------------------------------------------------ draw */
    const { canvas, ctx } = await newCanvas(W, H, 2);
    // Card.
    roundRectPath(ctx, 0, 0, W, H, 12);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = theme.card;
    ctx.fillRect(0, 0, W, H);

    // Banner: an uploaded image, else the chosen colour, else the avatar's own colour.
    if (p.banner) {
        drawCoverImage(ctx, p.banner, 0, 0, W, BANNER_H, 0);
    }
    else if (p.bannerGradient) {
        ctx.fillStyle = linearGradient(ctx, p.bannerGradient.colours, 0, 0, W, BANNER_H, p.bannerGradient.angle ?? 135);
        ctx.fillRect(0, 0, W, BANNER_H);
    }
    else {
        ctx.fillStyle = p.bannerColour ?? (p.avatar ? await averageColour(p.avatar) : '#5865f2');
        ctx.fillRect(0, 0, W, BANNER_H);
    }
    ctx.restore();
    roundRectPath(ctx, 0.5, 0.5, W - 1, H - 1, 12);
    ctx.strokeStyle = theme.name === 'light' ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Avatar with a ring that matches the card, then the status dot.
    const ax = M;
    const ay = BANNER_H - AVATAR / 2;
    ctx.fillStyle = theme.card;
    ctx.beginPath();
    ctx.arc(ax + AVATAR / 2, ay + AVATAR / 2, AVATAR / 2 + 6, 0, Math.PI * 2);
    ctx.fill();
    drawCircleImage(ctx, p.avatar ?? null, ax, ay, AVATAR, '#5865f2', p.name);
    if (p.decoration)
        ctx.drawImage(p.decoration, ax - AVATAR * 0.1, ay - AVATAR * 0.1, AVATAR * 1.2, AVATAR * 1.2);
    if (p.platform === 'mobile')
        drawPhone(ctx, ax + AVATAR - 9, ay + AVATAR - 11, p.status ?? 'online', theme.card);
    else
        drawStatusDot(ctx, ax + AVATAR - 10, ay + AVATAR - 10, 10, p.status ?? 'online', theme.card);

    // Badges, in a pill at the right of the avatar row.
    if (p.badges?.length) {
        const shown = p.badges.slice(0, 8);
        const w = shown.length * 24 + 12;
        const bx = W - M - w;
        const by = BANNER_H + 10;
        fillRound(ctx, bx, by, w, 28, 8, theme.panel);
        shown.forEach((b, i) => {
            const cx = bx + 12 + i * 24;
            if (b.img) {
                ctx.drawImage(b.img, cx, by + 4, 20, 20);
            }
            else {
                ctx.fillStyle = b.colour ?? '#5865f2';
                ctx.beginPath();
                ctx.arc(cx + 10, by + 14, 8, 0, Math.PI * 2);
                ctx.fill();
            }
        });
    }

    // Names.
    let y = nameY;
    const nameFont = styledNameFont(p.nameStyle ?? null, 21, { family: cfg.family, weight: 700 });
    const name = ellipsize(nameFont, p.name, W - M * 2 - 120);
    drawStyledName(ctx, name, M, y + 12, { size: 21, style: p.nameStyle ?? null, fallback: theme.header, family: cfg.family, weight: 700 });
    let nx = M + measure(nameFont, name) + 8;
    if (p.appTag) {
        const verified = p.appTag === 'verified';
        const tw = measure(F(11, 700), 'APP');
        const tagW = tw + 10 + (verified ? 13 : 0);
        fillRound(ctx, nx, y + 1, tagW, 16, 4, theme.appTag);
        let tx = nx + 5;
        if (verified) {
            ctx.save();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.6;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(tx + 1, y + 9);
            ctx.lineTo(tx + 3.8, y + 11.8);
            ctx.lineTo(tx + 9, y + 5.8);
            ctx.stroke();
            ctx.restore();
            tx += 12;
        }
        ctx.font = F(11, 700);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('APP', tx, y + 12.5);
        nx += tagW + 6;
    }
    if (p.clanTag) {
        const f = F(12, 700);
        const tw = measure(f, p.clanTag.tag);
        const badge = p.clanTag.badge ? 14 : 0;
        const tagW = tw + 12 + (badge ? badge + 3 : 0);
        fillRound(ctx, nx, y, tagW, 19, 5, theme.tagBg);
        let tx = nx + 6;
        if (p.clanTag.badge) {
            ctx.drawImage(p.clanTag.badge, tx, y + 2.5, badge, badge);
            tx += badge + 3;
        }
        ctx.font = f;
        ctx.fillStyle = theme.tagText;
        ctx.fillText(p.clanTag.tag, tx, y + 13.5);
    }
    y += 26;
    const sub = p.pronouns ? `${p.username} • ${p.pronouns}` : p.username;
    ctx.font = F(14, 400);
    ctx.fillStyle = theme.panelText;
    ctx.fillText(ellipsize(F(14, 400), sub, W - M * 2), M, y + 8);
    y += 22;
    if (statusL) {
        drawRich(ctx, statusL, M, y);
        y += statusL.height + 6;
    }
    y += 8;

    // Panel with its sections.
    function heading(c, text, x, top) {
        c.font = F(12, 700);
        c.fillStyle = theme.header;
        c.fillText(text, x, top + 12);
    }
    if (panelH) {
        fillRound(ctx, M, y, W - M * 2, panelH, 8, theme.panel);
        let sy = y + PANEL_PAD;
        sections.forEach((sec, i) => {
            sec.draw(ctx, M + PANEL_PAD, sy);
            sy += sec.h;
            if (i < sections.length - 1) {
                ctx.fillStyle = theme.divider;
                ctx.fillRect(M + PANEL_PAD, sy + 12, innerW, 1);
                sy += 25;
            }
        });
        y += panelH + 12;
    }

    // Playing.
    if (playing) {
        const { g } = playing;
        fillRound(ctx, M, y, W - M * 2, playing.h, 8, theme.panel);
        const px = M + PANEL_PAD;
        let py = y + PANEL_PAD;
        ctx.font = F(11, 700);
        ctx.fillStyle = theme.muted;
        ctx.fillText('PLAYING A GAME', px, py + 11);
        py += 22;
        // Icon: the supplied one, or a neutral game controller block.
        if (g.icon) {
            drawCoverImage(ctx, g.icon, px, py, 60, 60, 8);
        }
        else {
            fillRound(ctx, px, py, 60, 60, 8, pastel(g.name));
            ctx.fillStyle = 'rgba(255,255,255,0.9)';
            fillRound(ctx, px + 14, py + 22, 32, 18, 8, 'rgba(255,255,255,0.92)');
            ctx.fillStyle = pastel(g.name);
            ctx.fillRect(px + 20, py + 29, 8, 3);
            ctx.fillRect(px + 22.5, py + 26.5, 3, 8);
            ctx.beginPath();
            ctx.arc(px + 38, py + 29, 2, 0, Math.PI * 2);
            ctx.arc(px + 42, py + 33, 2, 0, Math.PI * 2);
            ctx.fill();
        }
        let ty = py + 14;
        const tx = px + 72;
        const tw = W - M - PANEL_PAD - tx;
        ctx.font = F(14, 700);
        ctx.fillStyle = theme.header;
        ctx.fillText(ellipsize(F(14, 700), g.name, tw), tx, ty);
        for (const line of playing.lines) {
            ty += 18;
            if (line.emoji && playing.flame) {
                ctx.drawImage(playing.flame, tx, ty - 11, 14, 14);
                ctx.font = line.font;
                ctx.fillStyle = line.colour;
                ctx.fillText(ellipsize(line.font, line.text.replace(/^🔥\s*/, ''), tw - 20), tx + 19, ty);
            }
            else {
                ctx.font = line.font;
                ctx.fillStyle = line.colour;
                ctx.fillText(ellipsize(line.font, line.text, tw), tx, ty);
            }
        }
        if (g.trending) {
            ty += 10;
            const label = g.trending;
            const f = F(11, 700);
            const lw = measure(f, label) + 20;
            fillRound(ctx, tx, ty, lw, 17, 8.5, 'rgba(242,63,67,0.18)');
            ctx.fillStyle = '#f23f43';
            ctx.beginPath();
            ctx.arc(tx + 9, ty + 8.5, 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.font = f;
            ctx.fillText(label, tx + 16, ty + 12.5);
        }
        if (g.ask) {
            const by = py + playing.rowH + 10;
            fillRound(ctx, px, by, W - M * 2 - PANEL_PAD * 2, 32, 6, '#5865f2');
            ctx.font = F(14, 600);
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.fillText('Ask to Join', M + (W - M * 2) / 2, by + 21);
            ctx.textAlign = 'left';
        }
        y += playing.h + 12;
    }

    // Buttons: Send Message, Add Friend / Friends, and a "…" square.
    if (p.showButtons) {
        const dots = 36;
        const gap = 8;
        const bw = (W - M * 2 - dots - gap * 2) / 2;
        const text = theme.name === 'light' ? '#313338' : '#ffffff';
        ctx.font = F(14, 600);
        ctx.textAlign = 'center';
        fillRound(ctx, M, y, bw, 36, 6, '#5865f2');
        ctx.fillStyle = '#ffffff';
        ctx.fillText('Send Message', M + bw / 2, y + 23);
        fillRound(ctx, M + bw + gap, y, bw, 36, 6, theme.button);
        ctx.fillStyle = text;
        ctx.fillText(p.friend || p.added ? 'Friends' : 'Add Friend', M + bw + gap + bw / 2, y + 23);
        const dotsX = W - M - dots;
        fillRound(ctx, dotsX, y, dots, 36, 6, theme.button);
        ctx.fillStyle = text;
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.arc(dotsX + 11 + i * 7, y + 18, 2, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.textAlign = 'left';
        y += 48;
    }

    return toPng(canvas);
}
