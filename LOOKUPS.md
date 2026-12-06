# Lookups: keys and where data comes from

Every lookup command (`lookup ...`, `instagram`, `tiktok`, `snapchat`, `xuser`, `github ...`) runs on
Bounty's own lookup engine in `dist/core/lookup/`. Each platform has its own provider in
`dist/core/lookup/providers/` that talks to that platform directly. There is no middleman service.

Most platforms need **no key at all**. The ones that do say "… lookups are not set up on this bot yet"
until their key is added. Everything else keeps working without them.

Add keys to `keys.env` next to `.env` on the host (or to `.env`, or the panel's Variables tab), then restart.
`keys.env` is never part of a bounty update, so uploading a new version (which carries a `.env`) does not wipe
keys kept there. A key set in `.env` wins over the same key in `keys.env`. The startup log prints a
`Lookups:` line showing which keys it found and which platforms still need one.

## Needs a key (all free)

| Platform | Variables | Where to get it |
|---|---|---|
| Twitch | `TWITCH_CLIENT_ID`, `TWITCH_SECRET` | dev.twitch.tv/console → Register application (same keys as Twitch stream alerts) |
| YouTube | `YOUTUBE_API_KEY` (or `GOOGLE_API_KEY`) | console.cloud.google.com → enable "YouTube Data API v3" → Credentials → API key |
| Genius (song info, artists) | `GENIUS_ACCESS_TOKEN` | genius.com/api-clients → New API client → "Generate access token" |
| Valorant | `HENRIK_API_KEY` | HenrikDev API (docs.henrikdev.xyz) → get a key from their Discord. Uses v2 account, v3 mmr and v4 matches (region + pc/console). |

## Optional (works without, better with)

| Variable | What it does |
|---|---|
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Spotify through its Web API (developer.spotify.com/dashboard → Create app, any redirect URL, tick Web API → Settings): exact numbers like popularity. Without them, or when Spotify refuses, bounty's AI reads the open.spotify.com pages instead. |
| `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET` | Only for `lookup media` on Reddit posts (the raw post, for exact video links). The `lookup reddit` commands are read by bounty's AI and need no Reddit key. |
| `GITHUB_TOKEN` | A GitHub token with no scopes: 5,000 requests an hour instead of 60. |
| `COINGECKO_API_KEY` | A free CoinGecko "demo" key: higher rate limit for crypto. |
| `SOUNDCLOUD_CLIENT_ID` | Pins SoundCloud's client id. Without it the bot finds the current one itself. |
| `MICROLINK_API_KEY` | More element screenshots per day (`lookup web element`). |

## Where each platform's data comes from

| Platform | Source | Key |
|---|---|---|
| Crypto | CoinGecko API | optional |
| GitHub | GitHub REST API; github.com/trending page for trending | optional |
| Reddit (`lookup reddit`) | bounty's AI with its own browser (core/aiweb.js) | an AI key |
| Spotify | Spotify Web API with keys; otherwise bounty's AI reading open.spotify.com | optional |
| Biolinks (guns.lol, haunt.gg…), TV shows | bounty's AI with its own browser (core/aiweb.js) | an AI key |
| Bluesky | Bluesky public AppView API | none |
| Minecraft | Mojang API, mc-heads.net for heads | none |
| Apple Music | iTunes Search / Lookup API | none |
| Lyrics (plain and synced) | LRCLIB (lrclib.net) | none |
| Telegram | t.me/s public channel preview | none |
| Pinterest | Pinterest widget API; pinterest.com data for search and board lists | none |
| Kick | kick.com's own clip JSON | none |
| SoundCloud | SoundCloud api-v2 | none (optional pin) |
| X / Twitter | FxTwitter API (profiles and single posts) | none |
| TikTok | TikWM API | none |
| Instagram | Instagram's public profile data and post preview tags | none |
| Snapchat | Snapchat public profile and Spotlight pages | none |
| Media links | TikTok, X, Reddit, Bluesky providers above | none |
| Element screenshots | Microlink | optional |
| Spotify, Twitch, YouTube, Genius, Valorant | their official APIs (HenrikDev for Valorant) | required |

Instagram, Kick and (without OAuth keys) Reddit sometimes block requests from server addresses.
When that happens the command says so instead of failing silently.

## Retired with the move off Nerve

No free source serves these, so they were removed rather than left broken:
`instagram reels`, `instagram trending`, `instagram comments`, `instagram download`,
`instagram search`, `xuser tweets`, the four `transcript` subcommands, `lookup spotify featured`
(Spotify no longer shares it with new apps) and `lookup web scrollvideo`.

## Adding a platform

1. Write `dist/core/lookup/providers/<name>.js` exporting
   `routes = { '/v1/<name>/<thing>': async (params) => data }` (paths can have `:id` parts).
2. Import it in `dist/core/lookup/index.js` and add it to `PROVIDERS`.
3. Call `bountyApi('/v1/<name>/<thing>', { ... })` from a command, and show the result with
   `renderObject` / `renderList` from `modules/lookups/commands/bounty-lookup.js`.
4. If it needs a key, read it with `needKey('<Service>', 'VAR_NAME')` and add the variable to
   `LOOKUP_KEYS` in `dist/core/lookup/keys.js` and to this file.

## Lookups done by the AI

Biolinks (`bio`), TV shows (`search tv`), Reddit (`lookup reddit`) and Spotify without keys are read by bounty's
AI with its own browser (`dist/core/aiweb.js`, `browse()` in `dist/core/ai.js`). bounty does not fetch those
sites itself:

1. Gemini (`GEMINI_API_KEYS`) with Google's `url_context` tool, which opens the pages, and `google_search`.
2. If Gemini is out of quota or down: Ollama Cloud (`OLLAMA_API_KEYS`) with Ollama's `web_fetch` and `web_search`,
   model `AI_OLLAMA_BROWSE_MODEL` (default `gpt-oss:120b`).

The answer is refused when the model read and searched nothing, or when a profile was asked for and it did not
read that site. Links and pictures must be https, and pictures must be on the site itself or a known image host.
Answers are cached (profiles 15 minutes, TV 3 hours, Reddit 10 to 30 minutes, Spotify an hour).
