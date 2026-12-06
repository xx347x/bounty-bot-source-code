# Rebuilding the bundled Cadence

`cadence/cadence` is Cadence (https://github.com/relateful/Cadence) built for
Linux x86-64 with voice. It was cross-compiled on Windows; on a Linux machine
with Docker, Cadence's own `Dockerfile` is simpler (copy `/usr/local/bin/cadence`
and `/usr/local/lib/libdave.so` out of the image).

## What was used

- Go **1.26.9** (Cadence's `go.mod` pins `toolchain go1.26.9`), from go.dev.
- Zig **0.13.0** as the C compiler for Linux (`zig cc -target x86_64-linux-gnu.2.34`).
  It only compiles the cgo C files: the binary is linked by **Go's own linker**
  (`-linkmode=internal`). The first build was linked by zig/lld and crashed with
  SIGSEGV on PebbleHost before printing anything.
- libopus **1.3.1-3** from Debian 12: headers from `libopus-dev`, and `libopus.so.0`
  from `libopus0`, linked dynamically (the internal linker cannot take objects out of
  a static C archive). It ships as `runtime/libopus.so.0`.
- libdave **v1.1.0** from https://github.com/discord/libdave/releases (tag `v1.1.0/cpp`,
  asset `libdave-Linux-X64-boringssl.zip`): `include/dave/*.h`, `lib/libdave.so`.
- A stand-in `pkg-config` (Windows has none) answering for the two packages cgo asks for:
  - `opus`: `--cflags` → `-I<debian>/usr/include/opus`, `--libs` → `-L<dir with only libopus.so> -lopus -lm`
  - `dave`: `--cflags` → `-I<libdave>/include/dave` (godave includes `"dave.h"` directly),
    `--libs` → `-L<libdave>/lib -ldave`

## Build

```bash
export CGO_ENABLED=1 GOOS=linux GOARCH=amd64
export CC="zig cc -target x86_64-linux-gnu.2.34" CXX="zig c++ -target x86_64-linux-gnu.2.34"
export PKG_CONFIG=/path/to/stand-in/pkg-config CGO_LDFLAGS_ALLOW='.*' CGO_CFLAGS_ALLOW='.*'
go build -tags native,nolibopusfile -trimpath \
  -ldflags "-s -w -linkmode=internal -r \$ORIGIN/runtime" -o cadence ./cmd/cadence
```

`-r $ORIGIN/runtime` sets the binary's RUNPATH, so it finds `runtime/` next to itself.
(The first build used `lib/`; a host updated from it may still have that folder. It is
no longer read, and is safe to delete.)

## The runtime in runtime/

Discord's prebuilt `libdave.so` needs glibc 2.38 (three `__isoc23_strto*` functions)
and GLIBCXX 3.4.32, newer than many hosts. So `runtime/` carries, unmodified, from
Ubuntu 24.04: `libstdc++.so.6` and `libgcc_s.so.1` (gcc-14 14.2.0-4ubuntu2~24.04.1),
and `runtime/glibc/` carries `ld-linux-x86-64.so.2`, `libc.so.6`, `libm.so.6`,
`libpthread.so.0`, `libdl.so.2`, `libresolv.so.2` (libc6 2.39-0ubuntu8.9).

`dist/modules/music/cadence.js` starts Cadence through that loader:
`runtime/glibc/ld-linux-x86-64.so.2 --library-path runtime/glibc:runtime ./cadence`. If that
fails and the host's glibc is 2.38 or newer, it runs `./cadence` on the host's
glibc with `LD_LIBRARY_PATH=runtime`; glibc lives in its own folder so that start
never picks up the bundled one.

## Checking a new build

The binary should need only `libpthread.so.0`, `libc.so.6`, `libopus.so.0` and
`libdave.so`, with RUNPATH `$ORIGIN/runtime`, and no glibc symbol newer than 2.2.5.
A Windows build without the `native` tag runs search and the API with
`CADENCE_ALLOW_NO_VOICE=true`, which is enough to test bounty's music engine
against it before shipping. Voice itself can only be checked on the Linux host.

After replacing the binary, update the commit in `NOTICE.md`.
