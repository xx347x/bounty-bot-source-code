/**
 * The bundled Cadence audio node (https://github.com/relateful/Cadence, MIT).
 *
 * Cadence speaks Lavalink's v4 protocol, so Shoukaku talks to it unchanged.
 * When `bounty/cadence/cadence` exists (a Linux build, shipped in the bot zip),
 * bounty starts it as a child process on 127.0.0.1 with a fresh random
 * password, waits until it answers, and points music at it. There is nothing
 * to set up: no port to open, no password to copy. It stops with bounty, and
 * comes back by itself if it ever crashes.
 *
 * Skipped when LAVALINK_NODES is set (your own server wins), when CADENCE=off,
 * or off Linux. Cadence's own settings (CADENCE_*, DEEZER_*, SPOTIFY_*,
 * APPLE_MUSIC_*, SOUNDCLOUD_*) are passed through from bounty's environment;
 * nothing else is, so Cadence never sees bounty's token or database.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from '../../core/logger.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DIR = path.join(ROOT, 'cadence');
const BIN = path.join(DIR, 'cadence');
/**
 * libdave, libopus and the C++ runtime. Cadence's own RUNPATH points here too.
 * (The first bundle used lib/, which an update leaves behind; it is not read.)
 */
const LIB = path.join(DIR, 'runtime');
/**
 * Discord's prebuilt libdave needs glibc 2.38+, newer than many hosts have, so
 * a glibc from Ubuntu 24.04 ships in runtime/glibc/ (see cadence/NOTICE.md) and
 * Cadence is first started through that loader. It is a folder of its own so
 * that a start on the host's glibc never picks up the bundled one.
 */
const GLIBC = path.join(LIB, 'glibc');
const LOADER = path.join(GLIBC, 'ld-linux-x86-64.so.2');
/** Only these reach Cadence, besides the basics a process needs. */
const PASS_THROUGH = /^(CADENCE_|DEEZER_|SPOTIFY_|APPLE_MUSIC_|SOUNDCLOUD_)/;
const READY_TIMEOUT_MS = 20_000;

/** True when a bundled Cadence would be started on this machine. */
export const bundledCadenceAvailable = () => !process.env.LAVALINK_NODES?.trim()
    && process.env.CADENCE !== 'off'
    && cadenceCanPlay()
    && process.platform === 'linux'
    && existsSync(BIN);

/**
 * Whether Cadence has a source it can actually play. Cadence decodes MP3 only,
 * and SoundCloud now streams AAC alone (its one MP3-looking entry, `audio/mpegurl`,
 * answers 404), so without Deezer every song fails. Then the public Lavalink
 * servers, which decode AAC and play YouTube, are the better choice.
 * `CADENCE=on` starts it regardless.
 */
const cadenceCanPlay = () => process.env.CADENCE === 'on'
    || Boolean(process.env.DEEZER_ARL?.trim() && process.env.DEEZER_MASTER_KEY?.trim());

/**
 * Starts the bundled Cadence and resolves to its Shoukaku node once it is
 * answering, or to null if it is not here or would not start.
 */
export async function startBundledCadence() {
    if (!bundledCadenceAvailable()) {
        if (!cadenceCanPlay() && !process.env.LAVALINK_NODES?.trim() && process.env.CADENCE !== 'off' && existsSync(BIN)) {
            logger.info('bundled Cadence not started: it can only play Deezer (SoundCloud streams AAC, which Cadence cannot decode) and DEEZER_ARL / DEEZER_MASTER_KEY are not set; CADENCE=on starts it anyway');
        }
        return null;
    }
    for (const file of [BIN, LOADER]) {
        try {
            if (existsSync(file))
                chmodSync(file, 0o755);
        }
        catch { /* already executable, or the host decides */ }
    }
    const port = Number(process.env.CADENCE_PORT ?? 2333);
    const password = randomBytes(24).toString('hex');
    const env = {
        PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
        HOME: process.env.HOME ?? DIR,
        TZ: process.env.TZ ?? 'UTC',
        // HTTPS to the music sources needs CA certificates; use the bundled ones if the host has none.
        ...(hostHasCerts() ? {} : { SSL_CERT_FILE: path.join(DIR, 'cacert.pem') }),
        GOTRACEBACK: 'crash',
        // Sensible for one small host shared with the bot: one analysis worker, a short queue.
        CADENCE_ANALYSIS_WORKERS: '1',
        CADENCE_ANALYSIS_QUEUE: '8',
        CADENCE_LOG_LEVEL: 'warn',
        CADENCE_STATE_FILE: path.join(DIR, 'state.json'),
        ...Object.fromEntries(Object.entries(process.env).filter(([k]) => PASS_THROUGH.test(k))),
        CADENCE_PASSWORD: password,
        CADENCE_ADDRESS: `127.0.0.1:${port}`,
    };
    const supervisor = new CadenceProcess(env, port, password);
    const tried = [];
    for (const mode of launchModes()) {
        const failure = await supervisor.start(mode);
        if (!failure)
            return { name: 'cadence', url: `127.0.0.1:${port}`, auth: password, secure: false };
        tried.push({ via: mode.name, ...failure });
    }
    logger.warn({ tried }, 'bundled Cadence did not start; music falls back to the public servers');
    // Find out why in the background; music carries on with the public servers meanwhile.
    void diagnose(env).catch((err) => logger.warn({ err: err?.message }, 'bundled Cadence diagnosis failed'));
    return null;
}

/**
 * The ways Cadence can be started here, best first: through the bundled glibc,
 * then on the host's own glibc when that is new enough for libdave (2.38+).
 */
function launchModes() {
    const modes = [];
    if (existsSync(LOADER)) {
        modes.push({
            name: 'bundled glibc',
            command: LOADER,
            args: ['--library-path', `${GLIBC}:${LIB}`, BIN],
            libraryPath: `${GLIBC}:${LIB}`,
        });
    }
    const glibc = hostGlibc();
    if (glibc && (glibc[0] > 2 || (glibc[0] === 2 && glibc[1] >= 38)))
        modes.push({ name: `host glibc ${glibc.join('.')}`, command: BIN, args: [], libraryPath: LIB });
    return modes;
}

/** The host's glibc version as [major, minor], or null on musl or if unknown. */
function hostGlibc() {
    try {
        const version = process.report?.getReport?.().header?.glibcVersionRuntime;
        const match = /^(\d+)\.(\d+)/.exec(version ?? '');
        return match ? [Number(match[1]), Number(match[2])] : null;
    }
    catch {
        return null;
    }
}

class CadenceProcess {
    env;
    port;
    password;
    child = null;
    stopping = false;
    restarts = 0;
    constructor(env, port, password) {
        this.env = env;
        this.port = port;
        this.password = password;
        const stop = () => { this.stopping = true; this.child?.kill('SIGTERM'); };
        process.once('exit', stop);
        process.once('SIGTERM', stop);
        process.once('SIGINT', stop);
    }
    mode = null;
    /**
     * Launches Cadence one way and waits for it to answer. Resolves to null once
     * it does, or to what went wrong (how it exited, its last lines) if it never did.
     */
    async start(mode = this.mode) {
        this.mode = mode;
        const output = [];
        const env = { ...this.env, LD_LIBRARY_PATH: [mode.libraryPath, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') };
        let child;
        try {
            child = spawn(mode.command, mode.args, { cwd: DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
        }
        catch (err) {
            return { exited: err.code ?? err.message, output };
        }
        this.child = child;
        const onLine = (chunk) => {
            for (const line of String(chunk).split('\n').filter(Boolean)) {
                output.push(line);
                if (output.length > 20)
                    output.shift();
                relay(line);
            }
        };
        child.stdout.on('data', onLine);
        child.stderr.on('data', onLine);
        let exited = null;
        child.once('exit', (code, signal) => {
            exited = { code, signal };
            this.child = null;
            if (!this.stopping && this.restarts < 50 && this.ready)
                this.restartSoon(code, signal);
        });
        child.once('error', (err) => { exited = { code: null, signal: err.message }; });
        this.ready = false;
        const deadline = Date.now() + READY_TIMEOUT_MS;
        while (Date.now() < deadline && !exited) {
            if (await this.answers()) {
                this.ready = true;
                logger.info({ port: this.port, via: mode.name }, 'bundled Cadence audio node started');
                return null;
            }
            await new Promise((r) => setTimeout(r, 400));
        }
        child.kill('SIGKILL');
        return { exited: exited ?? 'no answer in time', output: output.slice(-6) };
    }
    async answers() {
        try {
            const res = await fetch(`http://127.0.0.1:${this.port}/version`, {
                headers: { Authorization: this.password }, signal: AbortSignal.timeout(1500),
            });
            return res.ok;
        }
        catch {
            return false;
        }
    }
    restartSoon(code, signal) {
        this.restarts += 1;
        const delay = Math.min(60_000, 2_000 * this.restarts);
        logger.warn({ code, signal, inMs: delay }, 'bundled Cadence stopped; restarting it');
        setTimeout(() => void this.start().then((failure) => {
            if (failure)
                logger.warn({ via: this.mode.name, ...failure }, 'bundled Cadence did not come back');
        }), delay).unref?.();
    }
}

/**
 * Works out why Cadence would not start, and logs it as one line: the host's
 * Linux, glibc and CPU, whether the bundled loader runs at all, which
 * libraries it resolves, and the loader's last steps before Cadence died.
 */
async function diagnose(env) {
    const run = (command, args, extraEnv = {}, ms = 8_000) => new Promise((resolve) => {
        let out = '';
        const keep = (chunk) => { out = (out + chunk).slice(-6_000); };
        let child;
        try {
            child = spawn(command, args, { cwd: DIR, env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
        }
        catch (err) {
            resolve({ error: err.message });
            return;
        }
        child.stdout.on('data', keep);
        child.stderr.on('data', keep);
        const timer = setTimeout(() => child.kill('SIGKILL'), ms);
        child.once('error', (err) => { clearTimeout(timer); resolve({ error: err.message }); });
        child.once('exit', (code, signal) => {
            clearTimeout(timer);
            resolve({ code, signal, lines: out.trim().split('\n').map((l) => l.trim().slice(0, 200)).filter(Boolean) });
        });
    });
    const read = (file) => {
        try {
            return readFileSync(file, 'utf8');
        }
        catch {
            return null;
        }
    };
    const cpu = read('/proc/cpuinfo') ?? '';
    const flags = new Set((/^flags\s*:\s*(.*)$/m.exec(cpu)?.[1] ?? '').split(' '));
    const libraryPath = `${GLIBC}:${LIB}`;
    const inBundle = { LD_LIBRARY_PATH: libraryPath };
    const version = await run(LOADER, ['--version'], inBundle);
    const list = await run(LOADER, ['--library-path', libraryPath, '--list', BIN], inBundle);
    // LD_DEBUG makes the loader narrate each library it loads and initialises,
    // ending in "transferring control" if it reached Cadence's own code.
    const trace = await run(LOADER, ['--library-path', libraryPath, BIN], { ...inBundle, LD_DEBUG: 'libs,init' });
    const glibc = hostGlibc();
    logger.warn({
        host: {
            kernel: os.release(),
            os: /^PRETTY_NAME="?([^"\n]*)/m.exec(read('/etc/os-release') ?? '')?.[1] ?? null,
            glibc: glibc ? glibc.join('.') : 'none (musl?)',
            cpu: /^model name\s*:\s*(.*)$/m.exec(cpu)?.[1] ?? null,
            cpuFlags: ['avx2', 'avx512f', 'shstk', 'ibt', 'sse4_2'].filter((f) => flags.has(f)),
            preload: read('/etc/ld.so.preload')?.trim() || null,
            addressSpace: /^Max address space\s+(\S+)/m.exec(read('/proc/self/limits') ?? '')?.[1] ?? null,
        },
        loader: version.lines?.[0] ?? version,
        libraries: list.lines ?? list,
        librariesExit: list.code ?? list.signal ?? list.error,
        lastSteps: (trace.lines ?? []).slice(-12),
        died: trace.signal ?? trace.code ?? trace.error,
    }, 'bundled Cadence diagnosis');
}

/** Whether the host has a CA bundle Go will find on its own. */
function hostHasCerts() {
    return ['/etc/ssl/certs/ca-certificates.crt', '/etc/pki/tls/certs/ca-bundle.crt', '/etc/ssl/cert.pem', '/etc/ssl/ca-bundle.pem']
        .some((file) => existsSync(file));
}
/** Cadence logs JSON lines; pass on warnings and errors, keep the rest quiet. */
function relay(line) {
    let entry;
    try {
        entry = JSON.parse(line);
    }
    catch {
        // Not JSON: usually the loader failing (a missing library), which matters.
        logger.warn({ cadence: line.slice(0, 300) }, 'cadence');
        return;
    }
    const level = String(entry.level ?? '').toLowerCase();
    if (level === 'warn' || level === 'error')
        logger.warn({ cadence: entry.msg, ...pick(entry) }, 'cadence');
}
const pick = (entry) => Object.fromEntries(Object.entries(entry)
    .filter(([k]) => !['time', 'level', 'msg'].includes(k))
    .slice(0, 6));
