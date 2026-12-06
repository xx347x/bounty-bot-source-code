/**
 * How a server's now-playing card looks (`music player`, hesis 2026-11-23: "a Spotify config or something
 * to customize the thing"). Saved as guilds.music_player; a server that never changed anything gets the
 * defaults below. Since 2026-11-24 ("make the embed way smaller, use the embed from before … no color on
 * the side") that is the compact card with no coloured edge and one song under "next".
 *
 *   style      classic (compact: the drawn picture from before, with the new controls) | spotify (big album cover)
 *   cover      large (the drawn picture, or the album cover on the big card) | small (the cover at the side) | off
 *   colour     none | album (the cover's own colour) | green | server (the server's embed colour) | a #hex
 *   progress   the progress line with the time played and the time left
 *   upNext     how many songs of the queue to show under the controls (0-5)
 *   requester  who asked for the song, in the small line under the progress
 *   controls   full (two rows) | compact (one row) | off
 *   header     the "PLAYING FROM …" line at the top, with the ⋯ menu
 *   lyrics     the line being sung, with the one before and after, at the bottom of the card (off unless a server turns it on)
 */
export const PLAYER_DEFAULTS = Object.freeze({
    style: 'classic', cover: 'large', colour: 'none', progress: true, upNext: 1, requester: true, controls: 'full', header: true, lyrics: false,
});
export const STYLE_CHOICES = [
    { value: 'classic', label: 'Compact', about: 'The picture card from before, with the new controls' },
    { value: 'spotify', label: 'Big cover', about: 'The album cover across the card, like the Spotify app' },
];
export const COVER_CHOICES = [
    { value: 'large', label: 'Picture', about: 'The drawn picture (Compact) or the big album cover (Big cover)' },
    { value: 'small', label: 'Small cover', about: 'The cover at the side, like the bar at the bottom of the app' },
    { value: 'off', label: 'No cover', about: 'Text and controls only' },
];
export const COLOUR_CHOICES = [
    { value: 'none', label: 'No colour', about: 'A plain card, no coloured edge' },
    { value: 'album', label: 'Album colour', about: 'The edge takes the colour of the song\'s cover' },
    { value: 'green', label: 'Green', about: 'The green of the play button' },
    { value: 'server', label: 'Server colour', about: 'This server\'s embed colour' },
    { value: 'custom', label: 'Your own colour…', about: 'Type a hex colour' },
];
export const CONTROL_CHOICES = [
    { value: 'full', label: 'Full controls' },
    { value: 'compact', label: 'One row' },
    { value: 'off', label: 'No buttons' },
];
export const SPOTIFY_GREEN = 0x1ed760;
const pick = (list, value, fallback) => (list.some((c) => c.value === value) ? value : fallback);
const HEX = /^#?([0-9a-f]{6})$/i;

/** A saved value (possibly old, partial or hand-edited) as a complete, valid set of settings. */
export function playerSettings(raw, serverColour = null) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const colour = HEX.test(String(r.colour ?? '')) ? `#${HEX.exec(r.colour)[1].toLowerCase()}` : pick(COLOUR_CHOICES.filter((c) => c.value !== 'custom'), r.colour, PLAYER_DEFAULTS.colour);
    const upNext = Number.isInteger(r.upNext) ? Math.max(0, Math.min(5, r.upNext)) : PLAYER_DEFAULTS.upNext;
    return {
        style: pick(STYLE_CHOICES, r.style, PLAYER_DEFAULTS.style),
        cover: pick(COVER_CHOICES, r.cover, PLAYER_DEFAULTS.cover),
        colour,
        progress: typeof r.progress === 'boolean' ? r.progress : PLAYER_DEFAULTS.progress,
        upNext,
        requester: typeof r.requester === 'boolean' ? r.requester : PLAYER_DEFAULTS.requester,
        controls: pick(CONTROL_CHOICES, r.controls, PLAYER_DEFAULTS.controls),
        header: typeof r.header === 'boolean' ? r.header : PLAYER_DEFAULTS.header,
        lyrics: typeof r.lyrics === 'boolean' ? r.lyrics : PLAYER_DEFAULTS.lyrics,
        serverColour: HEX.test(String(serverColour ?? '')) ? parseInt(HEX.exec(serverColour)[1], 16) : null,
    };
}

/** Only what differs from the defaults is saved, so a later change of default reaches servers that never chose. */
export function toSaved(settings) {
    const out = {};
    for (const [k, v] of Object.entries(PLAYER_DEFAULTS))
        if (settings[k] !== undefined && settings[k] !== v)
            out[k] = settings[k];
    return Object.keys(out).length ? out : null;
}

/** The card's edge colour, as a number, or null for none. `accent` is the cover's own colour when known. */
export function accentFor(settings, accent) {
    switch (settings.colour) {
        case 'album': return Number.isInteger(accent) ? accent : SPOTIFY_GREEN;
        case 'green': return SPOTIFY_GREEN;
        case 'server': return settings.serverColour ?? null;
        case 'none': return null;
        default: return HEX.test(settings.colour) ? parseInt(HEX.exec(settings.colour)[1], 16) : null;
    }
}

/** One line describing the settings, for the panel and logs. */
export function describe(settings) {
    const label = (list, v) => list.find((c) => c.value === v)?.label ?? v;
    return [
        label(STYLE_CHOICES, settings.style),
        label(COVER_CHOICES, settings.cover),
        HEX.test(settings.colour) ? settings.colour : label(COLOUR_CHOICES, settings.colour),
        label(CONTROL_CHOICES, settings.controls),
    ].join(' · ');
}
