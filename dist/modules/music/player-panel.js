/**
 * `music player`: the panel that sets how the now-playing card looks in a server (player-style.js), with
 * the card itself drawn underneath as a preview: the song playing now, or a sample when nothing is.
 * Anyone can open it; changing it takes Manage Server. Changes save straight away and the card that is
 * playing is redrawn with them.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, ModalBuilder, SectionBuilder, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle, } from 'discord.js';
import { cid } from '../../core/client.js';
import { emoji } from '../../core/emoji.js';
import { COLOUR_CHOICES, COVER_CHOICES, PLAYER_DEFAULTS, STYLE_CHOICES, describe, toSaved } from './player-style.js';
import { compactCard, componentCount, spotifyCard } from './spotify-card.js';

export const PANEL_NS = 'mplayer';
const text = (content) => new TextDisplayBuilder().setContent(content);
const HEX = /^#?([0-9a-f]{6})$/i;

/** Songs for the preview when nothing is playing. Their covers are looked up once (albumCover caches them). */
export const SAMPLE_SONGS = [
    { title: 'Blinding Lights', author: 'The Weeknd', length: 200_040 },
    { title: 'Levitating', author: 'Dua Lipa', length: 203_064 },
    { title: 'Espresso', author: 'Sabrina Carpenter', length: 175_459 },
];

/** A stand-in queue for the preview: the real one when music is playing, else the sample songs. */
export function previewQueue(real, samples, requesterId) {
    if (real?.current)
        return { ...real, sessionId: 'preview' };
    const [current, ...tracks] = samples;
    return {
        sessionId: 'preview', current: { ...current, requester: requesterId, from: { kind: 'search', label: 'blinding lights' } },
        tracks, history: [{}], paused: false, volume: 100, loop: 'off', position: 72_000, positionAt: Date.now(),
        voiceChannelId: '0', shuffleMode: false,
    };
}

export function playerPanel(guildId, settings, queue, { note = null, canEdit = true, banner = null } = {}) {
    const id = (action) => cid.build(PANEL_NS, action, guildId);
    const isDefault = !toSaved(settings);
    const settingsBox = new ContainerBuilder();
    const reset = new ButtonBuilder().setCustomId(id('reset')).setStyle(ButtonStyle.Danger).setLabel('Reset').setEmoji(emoji('reset')).setDisabled(isDefault || !canEdit);
    settingsBox.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(
        `## Music player\n-# How the now-playing card looks in this server. Changes save straight away and reach the song playing now.\n-# ${describe(settings)}`,
    )).setButtonAccessory(reset));
    const select = (action, placeholder, choices, current) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(id(action)).setPlaceholder(placeholder).setDisabled(!canEdit)
        .addOptions(choices.map((c) => ({ label: c.label, value: c.value, description: c.about?.slice(0, 100), default: c.value === current }))));
    const colourNow = HEX.test(settings.colour) ? 'custom' : settings.colour;
    const colourChoices = COLOUR_CHOICES.map((c) => (c.value === 'custom' && HEX.test(settings.colour) ? { ...c, label: `Your own colour (${settings.colour})` } : c));
    settingsBox.addActionRowComponents(
        select('style', 'Style', STYLE_CHOICES, settings.style),
        select('cover', 'Cover', COVER_CHOICES, settings.cover),
        select('colour', 'Colour', colourChoices, colourNow),
    );
    const onOff = (v) => (v ? 'on' : 'off');
    const toggle = (action, label, on) => new ButtonBuilder().setCustomId(id(action)).setLabel(label)
        .setStyle(on ? ButtonStyle.Primary : ButtonStyle.Secondary).setDisabled(!canEdit);
    settingsBox.addActionRowComponents(new ActionRowBuilder().addComponents(
        toggle('progress', `Progress: ${onOff(settings.progress)}`, settings.progress),
        toggle('requester', `Requester: ${onOff(settings.requester)}`, settings.requester),
        toggle('header', `Header: ${onOff(settings.header)}`, settings.header),
        toggle('upnext', `Up next: ${settings.upNext}`, settings.upNext > 0),
        toggle('controls', `Buttons: ${settings.controls === 'full' ? 'full' : settings.controls === 'compact' ? 'one row' : 'off'}`, settings.controls !== 'off'),
    ));
    settingsBox.addActionRowComponents(new ActionRowBuilder().addComponents(
        toggle('lyrics', `Lyrics on the card: ${onOff(settings.lyrics)}`, settings.lyrics),
    ));
    if (note || !canEdit)
        settingsBox.addTextDisplayComponents(text(`-# ${note ?? 'You need Manage Server to change these.'}`));

    // The card underneath, as it looks here now (its buttons do nothing). `banner` is the drawn picture for
    // the compact card, attached to the panel by panelFor.
    const card = (look) => (look.style === 'spotify'
        ? spotifyCard(queue, { settings: look, preview: true })
        : compactCard(queue, { settings: look, preview: true, banner })).components[0];
    const body = { components: [settingsBox, card(settings)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
    // Discord takes 40 components at most. Should a preview ever go past that, it loses its "next in queue".
    if (componentCount(body) > 40)
        body.components[1] = card({ ...settings, upNext: 0 });
    return body;
}

/** The box "Your own colour…" opens. */
export function colourModal(guildId, current) {
    const box = new TextInputBuilder().setCustomId('hex').setLabel('Colour (hex)').setStyle(TextInputStyle.Short)
        .setRequired(true).setMinLength(6).setMaxLength(7).setPlaceholder('#1ed760');
    if (HEX.test(current ?? ''))
        box.setValue(current);
    return new ModalBuilder().setCustomId(cid.build(PANEL_NS, 'hex', guildId)).setTitle('Card colour').addComponents(new ActionRowBuilder().addComponents(box));
}

/** Applies one panel change to the settings. Returns the new settings, or null when the value is not valid. */
export function applyChange(settings, action, value) {
    const next = { ...settings };
    switch (action) {
        case 'style': if (!STYLE_CHOICES.some((c) => c.value === value)) return null; next.style = value; break;
        case 'cover': if (!COVER_CHOICES.some((c) => c.value === value)) return null; next.cover = value; break;
        case 'colour': if (!COLOUR_CHOICES.some((c) => c.value === value) || value === 'custom') return null; next.colour = value; break;
        case 'hex': {
            const m = HEX.exec(String(value ?? '').trim());
            if (!m)
                return null;
            next.colour = `#${m[1].toLowerCase()}`;
            break;
        }
        case 'progress': next.progress = !next.progress; break;
        case 'requester': next.requester = !next.requester; break;
        case 'header': next.header = !next.header; break;
        case 'lyrics': next.lyrics = !next.lyrics; break;
        case 'upnext': next.upNext = (next.upNext + 1) % 6; break;
        case 'controls': next.controls = next.controls === 'full' ? 'compact' : next.controls === 'compact' ? 'off' : 'full'; break;
        case 'reset': return { ...PLAYER_DEFAULTS, serverColour: settings.serverColour };
        default: return null;
    }
    return next;
}
