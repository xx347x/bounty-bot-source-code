/**
 * Where bounty starts, on every host: `npm start`, and the "index.js" a panel host runs by default.
 * In a git clone (Wispbyte) it first hands over to updater.js, which runs the bot as a child process and
 * restarts it on each new commit from GitHub; that child comes back through here with BOUNTY_CHILD=1.
 *
 * Before handing over to dist/index.js it makes sure the two image libraries can load. They are native
 * code (sharp and @napi-rs/canvas), and on a new host that is the usual reason the bot will not start:
 *   - the host's installer left out the part built for this machine: it is fetched here;
 *   - the machine cannot run sharp's native build at all (an old or masked CPU): sharp's slower,
 *     portable build is fetched and used instead.
 * What is fetched goes into .runtime/ and is linked into node_modules, because a host that runs
 * `npm install` on every start removes anything package.json does not list. Linking again needs no
 * network, so only the first start on a host is slow. A host where everything loads pays nothing.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULES = join(HERE, 'node_modules');
const RUNTIME = join(HERE, '.runtime');
const require = createRequire(import.meta.url);
const say = (text) => console.log(`[start] ${text}`);

const major = Number(process.versions.node.split('.')[0]);
if (major < 20) {
    console.error(`[start] bounty needs Node.js 20 or newer and this server runs ${process.versions.node}. Pick a newer Node.js image in the host's startup settings, then start again.`);
    process.exit(1);
}

// Auto-update (updater.js): unless this is already the bot running under the updater, the updater runs
// it and pulls each push from GitHub. It only comes back here when it cannot run (turned off, not a git
// clone, no git), and the bot then starts in this process as it always did.
if (process.env.BOUNTY_CHILD !== '1') {
    const { superviseIfPossible } = await import('./updater.js');
    await superviseIfPossible();
}

/** Loads a library the way the bot will. A failed load is not remembered, so it can be tried again after a repair. */
function loads(name) {
    try {
        require(name);
        return null;
    }
    catch (err) {
        return err;
    }
}
const firstLine = (err) => String(err?.message ?? err).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 12).join(' | ');
/** "linux-x64" on most hosts, "linuxmusl-x64" on Alpine: the names sharp gives its builds. */
function platform() {
    const musl = process.platform === 'linux' && !process.report?.getReport?.().header?.glibcVersionRuntime;
    return { musl, sharp: `${process.platform}${musl ? 'musl' : ''}-${process.arch}`, canvas: `${process.platform}-${process.arch}-${musl ? 'musl' : 'gnu'}` };
}
/** The exact versions a library wants of its own optional parts. */
function wanted(pkg) {
    try {
        return JSON.parse(readFileSync(join(MODULES, pkg, 'package.json'), 'utf8')).optionalDependencies ?? {};
    }
    catch {
        return {};
    }
}
/** Fetches packages into .runtime/. `--force` is for the portable build, which npm otherwise refuses on a normal machine. */
function fetch(specs) {
    mkdirSync(RUNTIME, { recursive: true });
    // Its own package.json, so each fetch adds to what is kept there instead of replacing it.
    if (!existsSync(join(RUNTIME, 'package.json')))
        writeFileSync(join(RUNTIME, 'package.json'), '{ "name": "bounty-runtime", "private": true }\n');
    say(`fetching ${specs.join(', ')} (first start on this host only)`);
    const run = spawnSync('npm', ['install', '--prefix', RUNTIME, '--no-audit', '--no-fund', '--force', '--loglevel=error', ...specs], { cwd: HERE, stdio: 'inherit', shell: process.platform === 'win32', timeout: 240_000 });
    return run.status === 0;
}
/** Makes a package kept in .runtime/ visible in node_modules. True when it is there afterwards. */
function link(name) {
    const from = join(RUNTIME, 'node_modules', name);
    const to = join(MODULES, name);
    if (!existsSync(from))
        return false;
    if (existsSync(to))
        return true;
    // A link left from an earlier start whose target has gone.
    try {
        if (lstatSync(to).isSymbolicLink())
            rmSync(to, { force: true });
    }
    catch { /* nothing there */ }
    mkdirSync(dirname(to), { recursive: true });
    try {
        symlinkSync(from, to, 'junction');
    }
    catch {
        cpSync(from, to, { recursive: true });
    }
    return existsSync(to);
}
const kept = (name) => existsSync(join(RUNTIME, 'node_modules', name));

function repairSharp(err) {
    const p = platform();
    const want = wanted('sharp');
    const native = [`@img/sharp-${p.sharp}`, `@img/sharp-libvips-${p.sharp}`].filter((n) => want[n]);
    say(`sharp did not load: ${firstLine(err)}`);
    // 1. The part built for this machine is simply not there.
    if (native.length && native.some((n) => !existsSync(join(MODULES, n)))) {
        if (native.every(kept) || fetch(native.map((n) => `${n}@${want[n]}`)))
            native.forEach(link);
        if (!loads('sharp')) {
            say('sharp is working (native build).');
            return true;
        }
    }
    // 2. It is there and this machine cannot use it: take it out of the way and use the portable build.
    if (!want['@img/sharp-wasm32'])
        return false;
    if (!kept('@img/sharp-wasm32') && !fetch([`@img/sharp-wasm32@${want['@img/sharp-wasm32']}`]))
        return false;
    for (const n of native.slice(0, 1))
        rmSync(join(MODULES, n), { recursive: true, force: true });
    link('@img/sharp-wasm32');
    const still = loads('sharp');
    if (still) {
        say(`sharp still does not load: ${firstLine(still)}`);
        return false;
    }
    say('sharp is working (portable build: image commands are a little slower on this host).');
    return true;
}
function repairCanvas(err) {
    const name = `@napi-rs/canvas-${platform().canvas}`;
    const version = wanted('@napi-rs/canvas')[name];
    say(`canvas did not load: ${firstLine(err)}`);
    if (!version)
        return false;
    if (!existsSync(join(MODULES, name)) && (kept(name) || fetch([`${name}@${version}`])))
        link(name);
    const still = loads('@napi-rs/canvas');
    if (still) {
        say(`canvas still does not load: ${firstLine(still)}`);
        return false;
    }
    say('canvas is working.');
    return true;
}

if (!existsSync(join(MODULES, 'sharp')) || !existsSync(join(MODULES, 'discord.js'))) {
    say('packages are not installed yet: running npm install');
    spawnSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: HERE, stdio: 'inherit', shell: process.platform === 'win32', timeout: 600_000 });
}
let ok = true;
const sharpError = loads('sharp');
if (sharpError)
    ok = repairSharp(sharpError) && ok;
const canvasError = loads('@napi-rs/canvas');
if (canvasError)
    ok = repairCanvas(canvasError) && ok;
if (!ok) {
    console.error('[start] An image library could not be made to work on this host, so bounty cannot start here. The lines above say why; send them to whoever looks after the bot.');
    process.exit(1);
}

await import('./dist/index.js');
