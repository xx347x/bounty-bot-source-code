# Bundled Cadence audio node

bounty's music runs through this folder. On Linux, `dist/modules/music/cadence.js`
starts `cadence` here as a child process on 127.0.0.1 with a fresh random
password. It first goes through the bundled loader in `runtime/glibc/`, so it runs
the same whatever Linux the host has; if that fails and the host's own glibc is
2.38 or newer, it uses the host's. Nothing here needs setting up.

## What is in it

| File | What | Version | Licence | Source |
| --- | --- | --- | --- | --- |
| `cadence` | Cadence, the audio node (Linux x86-64, built with voice: `-tags native,nolibopusfile`, linked by Go's own linker) | commit `783c5c87fc3e19ad2cc5b8d0401695b1b2589fc5` | MIT, `LICENSES/cadence/LICENSE` | https://github.com/relateful/Cadence |
| `runtime/libdave.so` | Discord's DAVE end-to-end voice encryption (BoringSSL build) | v1.1.0 | MIT, plus BoringSSL, mlspp and nlohmann-json in `LICENSES/libdave/` | https://github.com/discord/libdave/releases/tag/v1.1.0%2Fcpp |
| `runtime/libopus.so.0` | Opus audio codec, unmodified, from Debian 12 | 1.3.1-3 | BSD-3-Clause, `LICENSES/libopus-copyright` | https://tracker.debian.org/pkg/opus |
| `runtime/libstdc++.so.6`, `runtime/libgcc_s.so.1` | GCC C++ runtime, unmodified, from Ubuntu 24.04 | 14.2.0-4ubuntu2~24.04.1 | GPL-3 with the GCC Runtime Library Exception, `LICENSES/libstdc++-copyright` | https://launchpad.net/ubuntu/+source/gcc-14/14.2.0-4ubuntu2~24.04.1 |
| `runtime/glibc/ld-linux-x86-64.so.2`, `libc.so.6`, `libm.so.6`, `libpthread.so.0`, `libdl.so.2`, `libresolv.so.2` | GNU C library, unmodified, from Ubuntu 24.04 (libdave needs glibc 2.38 or newer) | 2.39-0ubuntu8.9 | LGPL-2.1+, `LICENSES/glibc-copyright` | https://launchpad.net/ubuntu/+source/glibc/2.39-0ubuntu8.9 |
| `cacert.pem` | Mozilla's CA certificates, used only if the host has none of its own | from curl.se | MPL-2.0 | https://curl.se/docs/caextract.html |

glibc sits in its own folder so that, when the host's glibc is used instead,
nothing from the bundled one is picked up by mistake.

## Music sources

Cadence decodes MP3 only. SoundCloud now streams AAC alone (checked 2026-10-16:
every track offers AAC HLS, and its one `audio/mpegurl` entry answers 404), so
SoundCloud songs fail in Cadence. Deezer is the source it can play: it needs a
Deezer account (`DEEZER_ARL`) and `DEEZER_MASTER_KEY` in `bounty/.env`. bounty
therefore starts Cadence only when both are set (or `CADENCE=on`); otherwise music
uses the public Lavalink servers, which play YouTube and SoundCloud.

bounty passes every `CADENCE_*`, `DEEZER_*`, `SPOTIFY_*`, `APPLE_MUSIC_*` and
`SOUNDCLOUD_*` variable through to Cadence. Spotify and Apple Music links are
matched to Deezer, so they play once Deezer is set up. YouTube is not supported
by Cadence.

## If it does not start

bounty logs `bundled Cadence did not start` with each attempt, then
`bundled Cadence diagnosis`: the host's Linux, glibc and CPU, which libraries
load, and the last steps of the loader before it stopped. Music uses the public
servers meanwhile.

## Turning it off

Set `CADENCE=off` to skip it, or `LAVALINK_NODES` to use your own audio node instead.
