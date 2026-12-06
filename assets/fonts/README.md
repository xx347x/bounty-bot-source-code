# Fonts used by the image generators (`/generate fake-message`, `/generate fake-profile`, `/generate convo`)

All of these are free to bundle (SIL Open Font License 1.1 unless noted). They stand in for the
proprietary fonts the command options are named after, because those cannot be shipped with the bot:

| Command option      | Bundled font                  | Licence |
|---------------------|-------------------------------|---------|
| Default             | Inter                         | OFL 1.1 |
| Comic Sans          | Comic Relief (Comic Sans-metric clone) | OFL 1.1 |
| Impact              | Anton                         | OFL 1.1 |
| Times New Roman     | Liberation Serif (Times New Roman-metric clone) | OFL 1.1 |
| Papyrus             | Almendra (closest free look)  | OFL 1.1 |
| Code blocks         | Liberation Mono               | OFL 1.1 |

If the host already has the real Comic Sans MS / Impact / Times New Roman / Papyrus installed, the
renderer prefers them automatically (see `core/canvaskit.js`).

`PixelifySans-Bold.woff2` (alias `BountyPixel`) — Pixelify Sans Bold, Latin subset, SIL OFL 1.1. The pixel lettering on `/generate imposter`.

## `quote/` — the `/quote config` font menu

Latin subsets (plus one Japanese subset of M PLUS Rounded 1c, used as the fallback for kana and kanji in
every quote font) of fonts from Google Fonts via Fontsource. All are SIL Open Font License 1.1:
M PLUS Rounded 1c, Dela Gothic One, DotGothic16, Hachi Maru Pop, Rampart One, Reggae One,
RocknRoll One, Zen Old Mincho, Yuji Syuku, Yusei Magic, Inconsolata. "Papyrus" in that menu is Almendra above.

## Display name styles (`--name-font`)

Discord's own name fonts are proprietary, so each is drawn with a bundled font (core/namestyle.js):
Tempo = Inter Medium Italic, Sakura = Yuji Syuku, Jellybean = Hachi Maru Pop, Modern = Inter SemiBold, Medieval = Almendra,
8Bit = Pixelify Sans, Vampyre = Zen Old Mincho, Monkey Bars = Comic Relief, Mainframe = Inconsolata, Headbang = Anton,
Journal = Liberation Serif Italic. To use a closer font, register it in `core/canvaskit.js` and put its alias first in that font's `family`.

## `name/` — real display-name typefaces on `,userinfo`

Discord's API names the typeface behind each display-name style (`display_name_styles.font_id`). The ones
that are open fonts are bundled here as Latin subsets from Google Fonts via Fontsource, all SIL Open Font
License 1.1: Bangers, BioRhyme (Bold), Cherry Bomb One, Chicle, MuseoModerno (Bold). Pixelify Sans is above.
Compagnon, Neo Castel, Ribes and Sinistre are not bundled; `core/usercard.js` draws them with Inconsolata,
Almendra, Dela Gothic One and Zen Old Mincho.

## `/generate fake-youtube-video` (optional Roboto)

YouTube draws everything in Roboto. It is not bundled; the card falls back to Inter (already here) and looks right either way.
For the closest match, drop `Roboto-Regular.ttf` and `Roboto-Medium.ttf` (Apache License 2.0, from fonts.google.com/specimen/Roboto)
into this folder and restart. Both must be present; they are picked up automatically (alias `BountyRoboto`, core/fakeyoutube.js).

## `discord/` — Figtree, for the fake Discord generators

Discord draws everything in gg sans, its own font, which cannot be shipped. Figtree (SIL Open Font License 1.1,
github.com/erikdkennedy/figtree, Latin subset via Fontsource, licence in `discord/OFL-Figtree.txt`) is the closest
free match and is registered as `BountyDiscord`, ahead of Inter in `DISPLAY_FONTS.default` and `NAME_FONTS.default`
(core/canvaskit.js, core/namestyle.js), so fake messages, convos, profiles and switchers use it.
