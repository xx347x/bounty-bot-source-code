/**
 * `/customise namestyle`: style bounty's name in this server.
 *
 * Two layers, used together or apart:
 *
 *   Discord style   Discord's own Display Name Styles (12 fonts: Tempo, Sakura, 8Bit, Vampyre...;
 *                   8 effects: Solid, Gradient, Neon, Toon, Pop, Glow, Prism, Gummy) set on bounty's
 *                   server profile with display_name_font_id / display_name_effect_id /
 *                   display_name_colors on `PATCH /guilds/{id}/members/@me`. Discord does not document
 *                   these fields for bots (its docs list nick, avatar, banner, bio), but the route accepts
 *                   them; if Discord ever stops, the command says so and the layers below still work.
 *                   IDs from the community API reference (docs.discord.food, Display Name Font/Effect).
 *
 * and, built from plain nickname text:
 *
 *   font    the nickname rewritten in Unicode lettering (script, gothic, bubble, small caps, ...),
 *           which every Discord client shows, Nitro or not
 *   frame   decoration around it: ✦ bounty ✦, ꒰ bounty ꒱, ꧁ bounty ꧂, ...
 *   colour  a hex, a two-colour gradient or a named style (holographic, sunset, ...), through the
 *           "bounty colour" role that /customise profile color already uses (botprofile.js)
 *
 *   /customise namestyle                      opens the builder: live preview, menus, Apply
 *   /customise namestyle text: font: frame: color: color2:   applies straight away
 *   ,customise namestyle --font script --frame sparkles --color #ff0080
 *
 * `/botprofile` (nick, avatar, banner, bio, pronouns, color, reset) lives at `/customise profile` on the slash
 * menu; typed `,botprofile ...` is unchanged.
 *
 * `/customise cards <cards|embeds>`: every reply here as a card (Components V2, the default) or a classic embed
 * (core/cardstyle.js, core/classic.js).
 */
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, DiscordAPIError, MessageFlags, ModalBuilder,
    PermissionFlagsBits, Routes, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder,
    TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { randomBytes } from 'node:crypto';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { extraLocked } from '../../../core/extras.js';
import { readCommandOptions } from '../../../core/options.js';
import { interactionPremium } from '../../../core/premiumgate.js';
import { envOf, setNameColour, COLOUR_ROLE_NAMES, PRESET_LIST } from './botprofile.js';
import { CARD_STYLES, isClassic } from '../../../core/cardstyle.js';
import { saveCardStyle } from '../cardstyle-store.js';
import { eq } from 'drizzle-orm';
import { db, schema, invalidateGuild } from '../../../db/index.js';

const NS = 'namestyle';
const MAX_NICK = 32;

/* ------------------------------------------------------------------ lettering */
const cp = (n) => String.fromCodePoint(n);
/** A Mathematical Alphanumeric alphabet: uppercase, lowercase and digit starts, plus Unicode's holes. */
function alphabet(upper, lower, digit = null, holes = {}) {
    return (ch) => {
        if (holes[ch])
            return holes[ch];
        const c = ch.codePointAt(0);
        if (c >= 65 && c <= 90 && upper)
            return cp(upper + c - 65);
        if (c >= 97 && c <= 122 && lower)
            return cp(lower + c - 97);
        if (c >= 48 && c <= 57 && digit)
            return cp(digit + c - 48);
        return ch;
    };
}
const table = (map, fallbackLower = false) => (ch) => map[ch] ?? (fallbackLower ? map[ch.toLowerCase()] : undefined) ?? ch;
const SCRIPT_HOLES = { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' };
const FRAKTUR_HOLES = { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' };
const DOUBLE_HOLES = { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' };
const SMALL_CAPS = Object.fromEntries('abcdefghijklmnopqrstuvwxyz'.split('').map((c, i) => [c, 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'[i]]));
const TINY = Object.fromEntries([...'abcdefghijklmnopqrstuvwxyz0123456789'].map((c, i) => [c, [...'ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖᑫʳˢᵗᵘᵛʷˣʸᶻ⁰¹²³⁴⁵⁶⁷⁸⁹'][i]]));
const FLIP = {
    ...Object.fromEntries([...'abcdefghijklmnopqrstuvwxyz'].map((c, i) => [c, [...'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz'][i]])),
    ...Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c, i) => [c, [...'∀ᗺƆᗡƎℲ⅁HIſʞ˥WNOԀΌᴚS⊥∩ΛMX⅄Z'][i]])),
    ...Object.fromEntries([...'0123456789'].map((c, i) => [c, [...'0ƖᄅƐㄣϛ9ㄥ86'][i]])),
    '.': '˙', ',': '\'', '!': '¡', '?': '¿', '\'': ',', '(': ')', ')': '(', '[': ']', ']': '[', '<': '>', '>': '<', '_': '‾', '&': '⅋',
};
const BUBBLE = (ch) => {
    const c = ch.codePointAt(0);
    if (c >= 65 && c <= 90) return cp(0x24b6 + c - 65);
    if (c >= 97 && c <= 122) return cp(0x24d0 + c - 97);
    if (c === 48) return '⓪';
    if (c >= 49 && c <= 57) return cp(0x2460 + c - 49);
    return ch;
};
const BUBBLE_BLACK = (ch) => {
    const u = ch.toUpperCase().codePointAt(0);
    if (u >= 65 && u <= 90) return cp(0x1f150 + u - 65);
    if (u === 48) return '⓿';
    if (u >= 49 && u <= 57) return cp(0x2776 + u - 49);
    return ch;
};
const SQUARES = (start) => (ch) => { const u = ch.toUpperCase().codePointAt(0); return u >= 65 && u <= 90 ? cp(start + u - 65) : ch; };
const WIDE = (ch) => { const c = ch.codePointAt(0); return c === 32 ? '　' : c >= 0x21 && c <= 0x7e ? cp(c + 0xfee0) : ch; };

/** Every lettering style: label for the menus, and how to turn plain text into it. */
export const FONTS = {
    normal: { label: 'Normal', map: (ch) => ch },
    bold: { label: 'Bold', map: alphabet(0x1d400, 0x1d41a, 0x1d7ce) },
    italic: { label: 'Italic', map: alphabet(0x1d434, 0x1d44e, null, { h: 'ℎ' }) },
    'bold-italic': { label: 'Bold italic', map: alphabet(0x1d468, 0x1d482, 0x1d7ce) },
    script: { label: 'Script', map: alphabet(0x1d49c, 0x1d4b6, null, SCRIPT_HOLES) },
    'bold-script': { label: 'Bold script', map: alphabet(0x1d4d0, 0x1d4ea, 0x1d7ce) },
    gothic: { label: 'Gothic', map: alphabet(0x1d504, 0x1d51e, null, FRAKTUR_HOLES) },
    'bold-gothic': { label: 'Bold gothic', map: alphabet(0x1d56c, 0x1d586, 0x1d7ce) },
    outline: { label: 'Outline', map: alphabet(0x1d538, 0x1d552, 0x1d7d8, DOUBLE_HOLES) },
    sans: { label: 'Sans', map: alphabet(0x1d5a0, 0x1d5ba, 0x1d7e2) },
    'sans-bold': { label: 'Sans bold', map: alphabet(0x1d5d4, 0x1d5ee, 0x1d7ec) },
    'sans-italic': { label: 'Sans italic', map: alphabet(0x1d608, 0x1d622, 0x1d7e2) },
    'sans-bold-italic': { label: 'Sans bold italic', map: alphabet(0x1d63c, 0x1d656, 0x1d7ec) },
    mono: { label: 'Monospace', map: alphabet(0x1d670, 0x1d68a, 0x1d7f6) },
    'small-caps': { label: 'Small caps', map: table(SMALL_CAPS, true) },
    bubble: { label: 'Bubble', map: BUBBLE },
    'bubble-black': { label: 'Bubble (filled)', map: BUBBLE_BLACK },
    squares: { label: 'Squares', map: SQUARES(0x1f130) },
    'squares-black': { label: 'Squares (filled)', map: SQUARES(0x1f170) },
    wide: { label: 'Wide', map: WIDE },
    tiny: { label: 'Tiny', map: table(TINY, true) },
    'upside-down': { label: 'Upside down', map: table(FLIP), reverse: true },
    underline: { label: 'Underline', map: (ch) => (ch === ' ' ? ch : `${ch}̲`) },
    strike: { label: 'Strikethrough', map: (ch) => (ch === ' ' ? ch : `${ch}̶`) },
    spaced: { label: 'Spaced out', join: ' ' },
};

/** Decorations around the name: [left, right]. */
export const FRAMES = {
    none: { label: 'None', parts: ['', ''] },
    sparkles: { label: 'Sparkles', parts: ['✦ ', ' ✦'] },
    stars: { label: 'Stars', parts: ['★ ', ' ★'] },
    twinkle: { label: 'Twinkle', parts: ['✧ ', ' ✧'] },
    hearts: { label: 'Hearts', parts: ['♡ ', ' ♡'] },
    moons: { label: 'Moons', parts: ['☾ ', ' ☽'] },
    brackets: { label: 'Brackets', parts: ['『', '』'] },
    lenticular: { label: 'Bold brackets', parts: ['【', '】'] },
    corners: { label: 'Corners', parts: ['「', '」'] },
    kawaii: { label: 'Soft', parts: ['꒰ ', ' ꒱'] },
    wings: { label: 'Wings', parts: ['꧁ ', ' ꧂'] },
    vines: { label: 'Vines', parts: ['༺ ', ' ༻'] },
    diamonds: { label: 'Diamonds', parts: ['◆ ', ' ◆'] },
    lightning: { label: 'Lightning', parts: ['⚡ ', ' ⚡'] },
    crown: { label: 'Crown', parts: ['👑 ', ''] },
    flowers: { label: 'Flowers', parts: ['❀ ', ' ❀'] },
    dots: { label: 'Dots', parts: ['⋆ ', ' ⋆'] },
    angel: { label: 'Angel', parts: ['˚₊‧ ', ' ‧₊˚'] },
    arrows: { label: 'Arrows', parts: ['» ', ' «'] },
    waves: { label: 'Waves', parts: ['～ ', ' ～'] },
    swords: { label: 'Swords', parts: ['⚔ ', ' ⚔'] },
    fire: { label: 'Fire', parts: ['🔥 ', ' 🔥'] },
    skulls: { label: 'Skulls', parts: ['☠ ', ' ☠'] },
    music: { label: 'Music', parts: ['♪ ', ' ♫'] },
    blossom: { label: 'Blossom', parts: ['🌸 ', ' 🌸'] },
};

/* ------------------------------------------------------------------ Discord's own styles */
export const DISCORD_FONTS = {
    default: { label: 'gg sans (default)', id: 11 }, tempo: { label: 'Tempo', id: 12 }, sakura: { label: 'Sakura', id: 3 },
    jellybean: { label: 'Jellybean', id: 4 }, modern: { label: 'Modern', id: 6 }, medieval: { label: 'Medieval', id: 7 },
    '8bit': { label: '8Bit', id: 8 }, vampyre: { label: 'Vampyre', id: 10 }, 'monkey-bars': { label: 'Monkey Bars', id: 13 },
    mainframe: { label: 'Mainframe', id: 14 }, headbang: { label: 'Headbang', id: 15 }, journal: { label: 'Journal', id: 16 },
};
/** colours: how many the effect takes (min, max). */
export const DISCORD_EFFECTS = {
    solid: { label: 'Solid', id: 1, colours: [1, 1], about: 'one colour' },
    gradient: { label: 'Gradient', id: 2, colours: [2, 2], about: 'two-colour gradient' },
    neon: { label: 'Neon', id: 3, colours: [1, 1], about: 'glow around the name' },
    toon: { label: 'Toon', id: 4, colours: [1, 1], about: 'soft gradient with an outline' },
    pop: { label: 'Pop', id: 5, colours: [1, 1], about: 'coloured drop shadow' },
    glow: { label: 'Glow', id: 6, colours: [1, 5], about: 'glowing gradient' },
    prism: { label: 'Prism', id: 7, colours: [1, 5], about: 'scrolling rainbow, up to 5 colours' },
    gummy: { label: 'Gummy', id: 8, colours: [1, 5], about: 'squishy bouncing letters, up to 5 colours' },
};
const PRISM_DEFAULT = [0xff5f6d, 0xffc371, 0x7bed9f, 0x70a1ff, 0xc56cf0];
/** "#ff0080 #7928ca, 00ff88" → [0xff0080, 0x7928ca, 0x00ff88]; throws on anything that is not a hex. */
function hexList(...raw) {
    const words = raw.filter(Boolean).join(' ').split(/[\s,>]+/).filter(Boolean);
    return words.map((w) => {
        const m = w.replace(/^#|^0x/i, '').match(/^([0-9a-f]{6}|[0-9a-f]{3})$/i);
        if (!m)
            throw new UsageError(`\`${w}\` is not a colour.`, 'Use hex colours like #ff0080.');
        const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
        return parseInt(h, 16);
    });
}
/** The colours Discord wants for an effect: enough of them, not too many. */
function coloursFor(effectKey, given) {
    const fx = DISCORD_EFFECTS[effectKey];
    let list = given.slice(0, fx.colours[1]);
    if (!list.length)
        list = effectKey === 'prism' || effectKey === 'gummy' || effectKey === 'glow' ? PRISM_DEFAULT.slice(0, fx.colours[1]) : [0xffffff];
    if (effectKey === 'gradient' && list.length < 2)
        list = [list[0], 0x7928ca];
    return list;
}
async function applyDiscordStyle(guild, { font, effect, colours }, actor) {
    const body = font === null && effect === null
        ? { display_name_font_id: 0, display_name_effect_id: 0, display_name_colors: [] }
        : {
            display_name_font_id: DISCORD_FONTS[font ?? 'default'].id,
            display_name_effect_id: DISCORD_EFFECTS[effect ?? 'solid'].id,
            display_name_colors: coloursFor(effect ?? 'solid', colours),
        };
    try {
        await guild.client.rest.patch(Routes.guildMember(guild.id, '@me'), { body, reason: `Name style set by ${actor}` });
    }
    catch (err) {
        if (err instanceof DiscordAPIError) {
            if (err.status === 429)
                throw new UsageError('Discord says the style was changed too recently.', 'Wait a few seconds and try again.');
            if (err.status === 403 || err.code === 50013)
                throw new UsageError('Discord will not let rival change its style here.', 'Give rival the Change Nickname permission.');
            throw new UsageError('Discord did not accept that Discord style.', 'Discord does not officially document name styles for bots and may have changed how they work. The Unicode lettering, frames and role colours still work.');
        }
        throw err;
    }
}

/** Plain text → the styled nickname. */
export function styleName(text, font = 'normal', frame = 'none') {
    const f = FONTS[font] ?? FONTS.normal;
    let chars = [...String(text ?? '')];
    if (f.map)
        chars = chars.map(f.map);
    if (f.reverse)
        chars.reverse();
    const body = chars.join(f.join ?? '');
    const [l, r] = (FRAMES[frame] ?? FRAMES.none).parts;
    return `${l}${body}${r}`;
}
/** Discord counts a nickname's length in characters; combining marks (underline, strike) count too. */
const lengthOf = (s) => [...s].length;

const FONT_CHOICES = Object.entries(FONTS).map(([value, f]) => ({ name: f.label, value }));
const FRAME_CHOICES = Object.entries(FRAMES).map(([value, f]) => ({ name: f.label, value }));

/* ------------------------------------------------------------------ applying */
async function applyNick(guild, nick, actor) {
    try {
        await guild.client.rest.patch(Routes.guildMember(guild.id, '@me'), { body: { nick }, reason: `Name style set by ${actor}` });
    }
    catch (err) {
        if (err instanceof DiscordAPIError) {
            if (err.status === 403 || err.code === 50013)
                throw new UsageError('Discord will not let rival change its nickname here.', 'Give rival the Change Nickname permission.');
            if (err.status === 429)
                throw new UsageError('Discord says the name was changed too recently.', 'Wait a few seconds and try again.');
            if (err.status === 400)
                throw new UsageError('Discord did not accept that name.', 'Try a shorter text, or another font or frame.');
        }
        throw err;
    }
}

/** Puts a finished style on bounty. Returns the lines to show. */
async function applyStyle(env, { text, font, frame, colour1, colour2, colours, dfont, effect }) {
    const nick = styleName(text, font, frame);
    if (!text.trim())
        throw new UsageError('There is no text to style.');
    if (lengthOf(nick) > MAX_NICK)
        throw new UsageError(`That comes out at ${lengthOf(nick)} characters; Discord allows ${MAX_NICK}.`, 'Use shorter text, a smaller frame, or a font without extra marks (underline, strikethrough and spaced out double the length).');
    const official = Boolean(dfont || effect);
    // Discord's fonts and effects are free (the `namestyle.effects` extra is switched off in core/extras.js).
    if (effect && effect !== 'solid' && extraLocked('namestyle.effects') && !(await env.premium()))
        throw new UsageError(`⭐ The **${DISCORD_EFFECTS[effect].label}** effect is a rival Premium extra.`, 'Fonts, lettering, frames and Solid colour are free. Get the effects with `/premium buy`.');
    // With a Discord style the colours are the style's; without, they colour the name through the role.
    const styleColours = official ? hexList(colour1, colour2, colours) : [];
    await applyNick(env.guild, nick === env.guild.client.user.username ? null : nick, env.actor);
    const lines = [`rival is now **${nick}** in this server.`];
    if (official) {
        await applyDiscordStyle(env.guild, { font: dfont ?? 'default', effect: effect ?? 'solid', colours: styleColours }, env.actor);
        const fx = effect ?? 'solid';
        lines.push(`Discord style: **${DISCORD_FONTS[dfont ?? 'default'].label}** · **${DISCORD_EFFECTS[fx].label}** (${coloursFor(fx, styleColours).map((c) => `#${c.toString(16).padStart(6, '0')}`).join(' → ')}).`);
        lines.push('-# The font shows everywhere; the effect and colours show where Discord shows name styles (profiles, the member list). Anyone with Display Name Styles turned off in Accessibility sees plain text.');
    }
    else if (colour1) {
        lines.push(await setNameColour(env, colour1, colour2));
    }
    return lines.join('\n');
}

/* ------------------------------------------------------------------ the builder */
const drafts = new Map();
const TTL = 30 * 60_000;
function sweep() {
    for (const [k, d] of drafts)
        if (Date.now() - d.touched > TTL)
            drafts.delete(k);
}
function colourLabel(d) {
    const list = [d.colour1, d.colour2, d.colours].filter(Boolean).join(' ');
    return list || 'unchanged';
}
function styleLabel(d) {
    if (!d.dfont && !d.effect)
        return 'none';
    return `${DISCORD_FONTS[d.dfont ?? 'default'].label} · ${DISCORD_EFFECTS[d.effect ?? 'solid'].label}`;
}

function panel(d, { note = null, done = false } = {}) {
    const nick = styleName(d.text, d.font, d.frame);
    const len = lengthOf(nick);
    const b = (action, ...args) => cid.build(NS, action, d.id, ...args);
    const fontMenu = new StringSelectMenuBuilder().setCustomId(b('font')).setPlaceholder('Lettering (Unicode)')
        .addOptions(Object.entries(FONTS).map(([value, f]) => ({ label: `${f.label}`.slice(0, 100), description: styleName('rival', value).slice(0, 100), value, default: value === d.font })));
    const frameMenu = new StringSelectMenuBuilder().setCustomId(b('frame')).setPlaceholder('Frame')
        .addOptions(Object.entries(FRAMES).map(([value, f]) => ({ label: f.label, description: styleName('rival', 'normal', value).slice(0, 100), value, default: value === d.frame })));
    const dfontMenu = new StringSelectMenuBuilder().setCustomId(b('dfont')).setPlaceholder('Discord font (Tempo, 8Bit, Vampyre...)')
        .addOptions([{ label: 'No Discord font', value: 'none', default: !d.dfont }, ...Object.entries(DISCORD_FONTS).map(([value, f]) => ({ label: f.label, value, default: value === d.dfont }))]);
    const effectMenu = new StringSelectMenuBuilder().setCustomId(b('effect')).setPlaceholder('Discord effect (Neon, Prism, Gummy...)')
        .addOptions([{ label: 'No Discord effect', value: 'none', default: !d.effect }, ...Object.entries(DISCORD_EFFECTS).map(([value, f]) => ({ label: value === 'solid' ? f.label : `⭐ ${f.label}`, description: f.about, value, default: value === d.effect }))]);
    const btn = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(b(id)).setLabel(label).setStyle(style).setDisabled(done);
    const container = new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent('### Name style\nMix Unicode lettering and a frame (previewed below as real text) with Discord\'s own fonts and effects, set the colours, then **Apply**.'))
        .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${nick || ' '}\n-# ${len}/${MAX_NICK} characters${len > MAX_NICK ? ' · too long, shorten the text or pick a smaller frame' : ''} · colour: ${colourLabel(d)} · Discord style: ${styleLabel(d)}${d.dfont || d.effect ? ' (shows once applied)' : ''}`))
        .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
        .addActionRowComponents(new ActionRowBuilder().addComponents(fontMenu.setDisabled(done)))
        .addActionRowComponents(new ActionRowBuilder().addComponents(frameMenu.setDisabled(done)))
        .addActionRowComponents(new ActionRowBuilder().addComponents(dfontMenu.setDisabled(done)))
        .addActionRowComponents(new ActionRowBuilder().addComponents(effectMenu.setDisabled(done)))
        .addActionRowComponents(new ActionRowBuilder().addComponents(
            btn('text', 'Edit text'), btn('colour', 'Colour'), btn('random', 'Random'),
            btn('apply', 'Apply', ButtonStyle.Success), btn('reset', 'Reset', ButtonStyle.Danger),
        ));
    if (note)
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(note));
    return { flags: MessageFlags.IsComponentsV2, components: [container], allowedMentions: { parse: [] } };
}

function newDraft(userId, guildId, text) {
    sweep();
    const d = { id: randomBytes(5).toString('hex'), userId, guildId, text: text || 'rival', font: 'normal', frame: 'none', colour1: null, colour2: null, colours: null, dfont: null, effect: null, touched: Date.now() };
    drafts.set(d.id, d);
    return d;
}

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

export function registerNameStyle(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, id]) {
            const d = drafts.get(id);
            if (!d)
                return interaction.reply(ephemeral('This name style builder timed out. Run `/customise namestyle` again.'));
            if (interaction.user.id !== d.userId)
                return interaction.reply(ephemeral('This builder is someone else\'s. Run `/customise namestyle` for your own.'));
            d.touched = Date.now();
            const redraw = (note, done = false) => interaction.update(panel(d, { note, done }));
            switch (action) {
                case 'font':
                    if (FONTS[interaction.values?.[0]]) d.font = interaction.values[0];
                    return redraw();
                case 'frame':
                    if (FRAMES[interaction.values?.[0]]) d.frame = interaction.values[0];
                    return redraw();
                case 'dfont': {
                    const v = interaction.values?.[0];
                    d.dfont = DISCORD_FONTS[v] ? v : null;
                    return redraw();
                }
                case 'effect': {
                    const v = interaction.values?.[0];
                    d.effect = DISCORD_EFFECTS[v] ? v : null;
                    return redraw(d.effect ? `-# ${DISCORD_EFFECTS[d.effect].label}: ${DISCORD_EFFECTS[d.effect].about}. Set colours with **Colour**.` : null);
                }
                case 'random': {
                    const fonts = Object.keys(FONTS).filter((f) => !['underline', 'strike', 'spaced'].includes(f));
                    const frames = Object.keys(FRAMES);
                    for (let i = 0; i < 20; i++) {
                        d.font = fonts[Math.floor(Math.random() * fonts.length)];
                        d.frame = frames[Math.floor(Math.random() * frames.length)];
                        if (lengthOf(styleName(d.text, d.font, d.frame)) <= MAX_NICK) break;
                    }
                    const dfonts = Object.keys(DISCORD_FONTS), effects = Object.keys(DISCORD_EFFECTS);
                    d.dfont = Math.random() < 0.6 ? dfonts[Math.floor(Math.random() * dfonts.length)] : null;
                    d.effect = d.dfont ? effects[Math.floor(Math.random() * effects.length)] : null;
                    return redraw();
                }
                case 'text':
                    return interaction.showModal(new ModalBuilder().setCustomId(cid.build(NS, 'textm', d.id)).setTitle('Name text').addComponents(
                        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel('Text to style (plain letters work best)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(MAX_NICK).setValue(d.text.slice(0, MAX_NICK))),
                    ));
                case 'textm': {
                    const text = interaction.fields.getTextInputValue('text').trim();
                    if (text) d.text = text.slice(0, MAX_NICK);
                    return redraw();
                }
                case 'colour':
                    return interaction.showModal(new ModalBuilder().setCustomId(cid.build(NS, 'colourm', d.id)).setTitle('Name colour').addComponents(
                        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('c1').setLabel('Colour: #hex or a style (blank for none)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(20).setPlaceholder('#ff0080 · holographic · sunset').setValue(d.colour1 ?? '')),
                        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('c2').setLabel('Second colour for a gradient (optional)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(20).setPlaceholder('#7928ca').setValue(d.colour2 ?? '')),
                        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('c3').setLabel('More colours: Prism, Gummy, Glow (up to 3)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(40).setPlaceholder('#ffc371 #7bed9f #70a1ff').setValue(d.colours ?? '')),
                    ));
                case 'colourm': {
                    d.colour1 = interaction.fields.getTextInputValue('c1').trim() || null;
                    d.colour2 = d.colour1 ? interaction.fields.getTextInputValue('c2').trim() || null : null;
                    d.colours = d.colour1 ? interaction.fields.getTextInputValue('c3').trim() || null : null;
                    return redraw(d.colour1 ? null : '-# No colour: rival keeps the colour it has now.');
                }
                case 'apply': {
                    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild))
                        return interaction.reply(ephemeral('You need Manage Server to change how rival looks here.'));
                    const env = { guild: interaction.guild, me: interaction.guild.members.me, actor: interaction.user.tag, premium: () => interactionPremium(interaction) };
                    try {
                        const result = await applyStyle(env, d);
                        drafts.delete(d.id);
                        return redraw(result, true);
                    }
                    catch (err) {
                        if (err instanceof UsageError)
                            return redraw(`**${err.message}**${err.hint ? `\n-# ${err.hint}` : ''}`);
                        throw err;
                    }
                }
                case 'reset': {
                    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild))
                        return interaction.reply(ephemeral('You need Manage Server to change how rival looks here.'));
                    await applyNick(interaction.guild, null, interaction.user.tag).catch(() => null);
                    await applyDiscordStyle(interaction.guild, { font: null, effect: null, colours: [] }, interaction.user.tag).catch(() => null);
                    const role = interaction.guild.members.me?.roles.cache.find((r) => COLOUR_ROLE_NAMES.includes(r.name) && !r.managed);
                    if (role) await role.delete(`Name style reset by ${interaction.user.tag}`).catch(() => null);
                    drafts.delete(d.id);
                    return redraw('rival\'s name, Discord style and colour are back to normal here.', true);
                }
                default:
                    return undefined;
            }
        },
    });
}

/* ------------------------------------------------------------------ the command */
const NAMESTYLE_OPTIONS = [
    { name: 'text', description: 'Text to style (default: rival)', type: 'string', maxLength: MAX_NICK },
    { name: 'font', description: 'Lettering style', type: 'string', choices: FONT_CHOICES },
    { name: 'frame', description: 'Decoration around the name', type: 'string', choices: FRAME_CHOICES },
    { name: 'discord_font', description: 'Discord\'s own font: Tempo, Sakura, 8Bit, Vampyre, Journal...', type: 'string', choices: Object.entries(DISCORD_FONTS).map(([value, f]) => ({ name: f.label, value })), aliases: ['dfont', 'discordfont'] },
    { name: 'effect', description: 'Discord\'s own effect: Solid, Gradient, Neon, Toon, Pop, Glow, Prism, Gummy', type: 'string', choices: Object.entries(DISCORD_EFFECTS).map(([value, f]) => ({ name: `${f.label} (${f.about})`, value })) },
    { name: 'color', description: 'Colour: #hex, or a style: holographic, sunset...', type: 'string', maxLength: 20, aliases: ['colour'] },
    { name: 'color2', description: 'Second colour (gradients)', type: 'string', maxLength: 20, aliases: ['colour2'] },
    { name: 'colors', description: 'More colours for Prism, Gummy or Glow: #a #b #c', type: 'string', maxLength: 40, aliases: ['colours'] },
    { name: 'reset', description: 'Put rival\'s name, Discord style and colour back to normal', type: 'boolean' },
];

const namestyle = defineCommand({
    name: 'namestyle', aliases: ['name', 'nickstyle', 'font'], module: 'Utility',
    userPermissions: [PermissionFlagsBits.ManageGuild],
    botPermissions: [PermissionFlagsBits.ChangeNickname],
    cooldown: { uses: 3, windowMs: 15_000 },
    description: 'Style rival\'s name here: Discord fonts and effects, lettering, frames, colours',
    usage: 'customise namestyle [--discord_font tempo] [--effect neon] [--font script] [--frame sparkles] [--text name] [--color #hex] [--color2 #hex] [--colors "#a #b #c"] [--reset]',
    examples: ['customise namestyle', 'customise namestyle --discord_font 8bit --effect neon --color #00ffcc', 'customise namestyle --discord_font vampyre --effect prism', 'customise namestyle --font bold-script --frame sparkles', 'customise namestyle --reset'],
    slashOptions: NAMESTYLE_OPTIONS,
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('Name styles are per server. Run this in a server.');
        const o = await readCommandOptions(ctx, NAMESTYLE_OPTIONS);
        const font = o.font && FONTS[o.font] ? o.font : null;
        const frame = o.frame && FRAMES[o.frame] ? o.frame : null;
        if (o.font && !font)
            throw new UsageError('That is not one of the fonts.', `Fonts: ${Object.keys(FONTS).join(', ')}`);
        if (o.frame && !frame)
            throw new UsageError('That is not one of the frames.', `Frames: ${Object.keys(FRAMES).join(', ')}`);
        if (o.reset) {
            await applyNick(ctx.guild, null, ctx.author.tag);
            await applyDiscordStyle(ctx.guild, { font: null, effect: null, colours: [] }, ctx.author.tag).catch(() => null);
            const role = ctx.me?.roles.cache.find((r) => COLOUR_ROLE_NAMES.includes(r.name) && !r.managed);
            if (role) await role.delete(`Name style reset by ${ctx.author.tag}`).catch(() => null);
            return ctx.ok('rival\'s name, Discord style and colour are back to normal here.');
        }
        const dfont = o.discord_font && DISCORD_FONTS[o.discord_font] ? o.discord_font : null;
        const effect = o.effect && DISCORD_EFFECTS[o.effect] ? o.effect : null;
        if (o.discord_font && !dfont)
            throw new UsageError('That is not one of Discord\'s fonts.', `Discord fonts: ${Object.keys(DISCORD_FONTS).join(', ')}`);
        if (o.effect && !effect)
            throw new UsageError('That is not one of Discord\'s effects.', `Effects: ${Object.keys(DISCORD_EFFECTS).join(', ')}`);
        // Anything given: apply straight away. Nothing given: open the builder.
        if (o.text || font || frame || o.color || dfont || effect) {
            const result = await applyStyle(envOf(ctx), { text: o.text || 'rival', font: font ?? 'normal', frame: frame ?? 'none', colour1: o.color || null, colour2: o.color2 || null, colours: o.colors || null, dfont, effect });
            return ctx.ok(`${result}\n-# Run \`/customise namestyle\` with no options for the builder. Styles: ${PRESET_LIST}`);
        }
        const d = newDraft(ctx.author.id, ctx.guild.id, 'rival');
        const body = panel(d);
        if (ctx.isSlash && ctx.interaction) {
            ctx.interaction.__answering = true;
            const flags = Number(body.flags) | Number(MessageFlags.Ephemeral);
            if (ctx.interaction.deferred || ctx.interaction.replied)
                return ctx.interaction.followUp({ ...body, flags });
            return ctx.interaction.reply({ ...body, flags });
        }
        return ctx.message.reply({ ...body, allowedMentions: { parse: [], repliedUser: false } });
    },
});

/* ------------------------------------------------------------- card style */
const STYLE_WORDS = { cards: 'cards', card: 'cards', v2: 'cards', cv2: 'cards', components: 'cards', new: 'cards', default: 'cards', reset: 'cards',
    embeds: 'embeds', embed: 'embeds', classic: 'embeds', old: 'embeds', legacy: 'embeds' };
const CARD_OPTIONS = [{ name: 'style', description: 'Cards (Components V2) or classic embeds', type: 'string', primary: true,
    choices: [{ name: 'Cards (Components V2, the default)', value: 'cards' }, { name: 'Classic embeds', value: 'embeds' }] }];
const cards = defineCommand({
    name: 'cards', aliases: ['cardstyle', 'style', 'embeds', 'look', 'cv2'], module: 'Utility',
    description: 'Cards (Components V2) or classic embeds for every rival reply in this server',
    usage: 'customise cards [cards|embeds]',
    examples: ['customise cards embeds', 'customise cards cards'],
    userPermissions: [PermissionFlagsBits.ManageGuild],
    slashOptions: CARD_OPTIONS,
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('The card style is set in a server.');
        const o = await readCommandOptions(ctx, CARD_OPTIONS);
        const raw = String(o.style ?? ctx.args?.[0] ?? '').trim().toLowerCase();
        const current = isClassic(ctx.guild.id) ? 'embeds' : 'cards';
        const prefix = ctx.guildConfig?.prefix ?? ',';
        if (!raw) {
            return ctx.send({
                title: 'How rival\'s replies look here',
                description: [
                    `Right now: **${current === 'cards' ? 'cards' : 'classic embeds'}**.`,
                    '',
                    '**Cards** are Discord\'s newer layout (Components V2): text, pictures and buttons in one block, with no coloured stripe. Every reply is one.',
                    '**Classic embeds** are the older look: a coloured stripe down the side (your `embedcolor`), a title, fields and an image. Panels built as cards are shown as embeds too.',
                    '',
                    `Switch with \`${prefix}customise cards embeds\` or \`${prefix}customise cards cards\`, or on the dashboard.`,
                    '-# Messages already sent keep their look: Discord won\'t let a message change between the two.',
                ].join('\n'),
            });
        }
        const style = STYLE_WORDS[raw];
        if (!CARD_STYLES.includes(style))
            throw new UsageError('Say `cards` or `embeds`.', `Example: \`${prefix}customise cards embeds\``);
        if (style === current)
            return ctx.ok(`Already on **${style === 'cards' ? 'cards' : 'classic embeds'}** here.`);
        await saveCardStyle(ctx.guild.id, style);
        // This reply already goes out in the new look.
        return ctx.ok(style === 'embeds'
            ? `Done: rival answers with **classic embeds** here now, in your embed colour (\`${prefix}embedcolor\`). \`${prefix}customise cards cards\` goes back.`
            : `Done: rival answers with **cards** here again. \`${prefix}customise cards embeds\` switches back to classic embeds.`);
    },
});

/* ---------------------------------------------------------- dashboard access */
const DASH_OPTIONS = [
    { name: 'action', description: 'add, remove, list or clear', type: 'string', primary: true,
        choices: [{ name: 'Add a role', value: 'add' }, { name: 'Remove a role', value: 'remove' }, { name: 'List', value: 'list' }, { name: 'Remove them all', value: 'clear' }] },
    { name: 'role', description: 'The role to let in or take out', type: 'role' },
];
const MAX_DASH_ROLES = 10;
/**
 * `customise dashboard`: the server owner lets roles into bounty's dashboard for this server (hesis, 2026-12-03:
 * "make it so owners of servers can enable that their server admins have access to the server on the dashboard").
 * Anyone with Manage Server (and so Administrator) is let in already; this is for staff roles without it. Only the
 * owner can change it, since it hands out access to every setting.
 */
const dashboard = defineCommand({
    name: 'dashboard', aliases: ['dash', 'access', 'staff'], module: 'Utility',
    description: 'Let staff roles into rival\'s dashboard for this server (owner only)',
    usage: 'customise dashboard [add @role | remove @role | list | clear]',
    examples: ['customise dashboard add @Admins', 'customise dashboard remove @Admins', 'customise dashboard list'],
    userPermissions: [PermissionFlagsBits.ManageGuild],
    slashOptions: DASH_OPTIONS,
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('Dashboard access is set in a server.');
        const prefix = ctx.guildConfig?.prefix ?? ',';
        const action = String(ctx.args?.[0] ?? 'list').toLowerCase();
        const [row] = await db.select({ roles: schema.guilds.dashboardRoles }).from(schema.guilds).where(eq(schema.guilds.id, ctx.guild.id)).limit(1);
        let roles = Array.isArray(row?.roles) ? row.roles.map(String) : [];
        if (action === 'list' || !['add', 'remove', 'clear'].includes(action)) {
            const live = roles.map((id) => ctx.guild.roles.cache.get(id)).filter(Boolean);
            return ctx.send({
                title: 'Who can use the dashboard here',
                description: [
                    '**Always:** the server owner and anyone with **Manage Server** (Administrator includes it).',
                    live.length ? `**Also let in by the owner:** ${live.map((r) => `${r}`).join(', ')}` : '**Also let in by the owner:** no roles yet.',
                    '',
                    `The owner adds a role with \`${prefix}customise dashboard add @role\` and takes one out with \`${prefix}customise dashboard remove @role\`.`,
                    '-# People with one of these roles see the server on rival.cx/dashboard and can change its settings there.',
                ].join('\n'),
            });
        }
        if (ctx.author.id !== ctx.guild.ownerId)
            throw new UsageError('Only the server owner can change who uses the dashboard.', 'It gives access to every rival setting in this server.');
        if (action === 'clear')
            roles = [];
        else {
            ctx.args = ctx.args.slice(1);
            const role = await ctx.resolveRole(0);
            if (action === 'add') {
                if (role.id === ctx.guild.id)
                    throw new UsageError('@everyone can\'t be let into the dashboard.', 'Pick your staff role.');
                if (role.managed)
                    throw new UsageError('That role belongs to a bot or integration.');
                if (roles.includes(role.id))
                    return ctx.ok(`${role} can already use the dashboard here.`);
                if (roles.length >= MAX_DASH_ROLES)
                    throw new UsageError(`Up to ${MAX_DASH_ROLES} roles can be let in.`, `Take one out with \`${prefix}customise dashboard remove @role\`.`);
                roles = [...roles, role.id];
            }
            else {
                if (!roles.includes(role.id))
                    return ctx.ok(`${role} wasn't let in.`);
                roles = roles.filter((id) => id !== role.id);
            }
        }
        await db.update(schema.guilds).set({ dashboardRoles: roles }).where(eq(schema.guilds.id, ctx.guild.id));
        await invalidateGuild(ctx.guild.id);
        return ctx.ok(action === 'clear' ? 'Only you and people with Manage Server can use the dashboard here now.'
            : action === 'add' ? 'Done: that role can use rival\'s dashboard for this server now, at rival.cx/dashboard.'
                : 'Done: that role can\'t use the dashboard here any more.');
    },
});

export const customise = defineCommand({
    name: 'customise',
    aliases: ['customize', 'custom'],
    module: 'Utility',
    description: 'Customise rival in this server: cards or embeds, name style, nickname, colour, avatar, banner, bio',
    usage: 'customise [namestyle|cards|dashboard]',
    examples: ['customise namestyle', 'customise namestyle --font script --frame wings', 'customise cards embeds'],
    userPermissions: [PermissionFlagsBits.ManageGuild],
    slashRun: false,
    execute: async (ctx) => namestyle.execute(ctx),
    subcommands: { namestyle, cards, dashboard },
});
