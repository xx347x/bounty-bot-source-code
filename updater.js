/**
 * Updates without taking bounty offline (hesis, 2026-11-23: "a push reaches the running bot"; 2026-12-04: "can u do
 * updates without making the bot offline").
 *
 * index.js hands over to this. It stays small and runs the bot itself as a child process. Every couple of minutes it
 * asks GitHub for the newest commit; when there is one it brings the files in, then swaps:
 *
 *   1. a second copy of the bot starts on the new files while the old one keeps answering. It loads every module and
 *      runs the migrations (the slow part, 10-20 seconds), then waits (dist/index.js waitForTurn);
 *   2. the old copy is stopped (it closes its Discord connection and the dashboard port);
 *   3. the new copy is told to go: it attaches its listeners and logs in, a few seconds.
 *
 * So the gap is the old copy closing plus one Discord login, instead of a whole server restart. Music that was
 * playing stops, as with any restart.
 *
 * If the new copy can't load, the old one is left running and the old files are put back. If the new copy stops
 * within two minutes of taking over, the old files are put back and the old version is started again.
 *
 * Where new commits come from:
 *   - a git clone: `git fetch` and a fast-forward merge, as before;
 *   - anything else (Wispbyte's GitHub deploy uploads files without .git): GitHub's API, with a read-only key in
 *     .env as BOUNTY_GITHUB_TOKEN (a fine-grained token with only "Contents: read" on the repository). Repository
 *     BOUNTY_REPO (default h3sis/bountybot), branch BOUNTY_BRANCH (default main). The files of each version it
 *     applied are listed in .bounty-release.json, so a file the repository dropped is removed here too.
 * With neither, the bot just runs (index.js starts it in its own process, as it always did).
 *
 * A commit whose message has [skip deploy] or [skip update] is not applied. .env: BOUNTY_AUTO_UPDATE=off turns all
 * of this off; BOUNTY_AUTO_UPDATE_MINUTES (1-60, default 2) sets how often GitHub is asked. Changes to this file
 * itself take effect the next time the server is restarted from the panel.
 */
import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const MANIFEST = join(HERE, '.bounty-release.json');
const say = (text) => console.log(`[update] ${text}`);
/** Git can print the remote's address, and on a panel that address may carry a token: never show it. */
const hide = (s) => String(s ?? '').replace(/(https?:\/\/)[^\s@/]+@/gi, '$1***@').replace(/(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '$1***').trim();
const firstLine = (s) => hide(s).split('\n').map((l) => l.trim()).filter(Boolean)[0] ?? '';

function git(args, timeout = 60_000) {
    return new Promise((resolve) => {
        execFile('git', ['-c', `safe.directory=${HERE}`, '-C', HERE, ...args], {
            timeout, maxBuffer: 4 * 1024 * 1024,
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout ?? '').trim(), err: err ? (stderr || err.message) : '', missing: err?.code === 'ENOENT' }));
    });
}

/* ------------------------------------------------------------------ GitHub's API (no git clone) */
/** Never written or removed by an update: settings, installed packages, the host's own files. */
const KEEP = [/^\.env$/, /\.env$/, /^node_modules\//, /^\.runtime\//, /^\.wispbyte\//, /^\.git\//, /^\.bounty-/];
const kept = (path) => KEEP.some((re) => re.test(path));

function token() {
    return String(process.env.BOUNTY_GITHUB_TOKEN || process.env.GITHUB_TOKEN || '').trim();
}
async function gh(path, { raw = false } = {}) {
    const res = await fetch(`https://api.github.com${path}`, {
        headers: { authorization: `Bearer ${token()}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'bounty-updater' },
        signal: AbortSignal.timeout(raw ? 120_000 : 20_000),
        redirect: 'follow',
    });
    if (!res.ok)
        throw new Error(res.status === 401 ? 'GitHub turned the key down (BOUNTY_GITHUB_TOKEN): it may have expired'
            : res.status === 404 ? 'GitHub says the repository is not there, or the key cannot read it'
                : `GitHub answered ${res.status}`);
    return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
}
/** A .tar file's regular files: [{ path, data }]. Directories and links are left out. Understands pax and GNU long names. */
function untar(buf) {
    const files = [];
    let off = 0, paxPath = null, longName = null;
    while (off + 512 <= buf.length) {
        const h = buf.subarray(off, off + 512);
        if (h.every((b) => b === 0))
            break;
        const field = (a, b) => h.subarray(a, b).toString('utf8').replace(/\0[\s\S]*$/, '');
        const size = parseInt(field(124, 136).trim() || '0', 8) || 0;
        const type = h[156] === 0 ? '0' : String.fromCharCode(h[156]);
        const body = buf.subarray(off + 512, off + 512 + size);
        off += 512 + Math.ceil(size / 512) * 512;
        if (type === 'x') {
            paxPath = body.toString('utf8').match(/\d+ path=([^\n]*)\n/)?.[1] ?? null;
            continue;
        }
        if (type === 'g')
            continue;
        if (type === 'L') {
            longName = body.toString('utf8').replace(/\0[\s\S]*$/, '');
            continue;
        }
        const prefix = field(345, 500);
        const name = paxPath ?? longName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
        paxPath = null;
        longName = null;
        if (type === '0' || type === '7')
            files.push({ path: name, data: Buffer.from(body) });
    }
    return files;
}
/** The repository at a commit, as { path → Buffer }, without the top folder GitHub puts everything in. */
async function treeAt(repo, sha) {
    const tar = untar(gunzipSync(await gh(`/repos/${repo}/tarball/${sha}`, { raw: true })));
    const out = new Map();
    for (const f of tar) {
        const path = f.path.split('/').slice(1).join('/');
        if (!path || path.split('/').includes('..') || path.startsWith('/'))
            continue;
        out.set(path, f.data);
    }
    if (!out.has('package.json') || !out.has('index.js'))
        throw new Error('the download from GitHub did not look like bounty (no package.json or index.js)');
    return out;
}
function readManifest() {
    try {
        return JSON.parse(readFileSync(MANIFEST, 'utf8'));
    }
    catch {
        return null;
    }
}
/** Puts a version's files in place. Returns { changed: [paths], undo() } — undo puts every file back as it was. */
function applyTree(tree, previous) {
    const backup = new Map(); // path → Buffer | null (null: it wasn't there)
    const changed = [];
    const abs = (p) => {
        const full = normalize(join(HERE, p));
        if (!full.startsWith(HERE + sep))
            throw new Error(`refusing to write outside the bot's folder: ${p}`);
        return full;
    };
    const read = (p) => (existsSync(abs(p)) ? readFileSync(abs(p)) : null);
    for (const [path, data] of tree) {
        if (kept(path))
            continue;
        const now = read(path);
        if (now && now.equals(data))
            continue;
        backup.set(path, now);
        mkdirSync(dirname(abs(path)), { recursive: true });
        writeFileSync(abs(path), data);
        changed.push(path);
    }
    // Files the last applied version had and this one doesn't.
    for (const path of previous?.files ?? []) {
        if (tree.has(path) || kept(path))
            continue;
        const now = read(path);
        if (now === null)
            continue;
        backup.set(path, now);
        rmSync(abs(path), { force: true });
        changed.push(path);
    }
    const undo = () => {
        for (const [path, data] of backup) {
            if (data === null)
                rmSync(abs(path), { force: true });
            else {
                mkdirSync(dirname(abs(path)), { recursive: true });
                writeFileSync(abs(path), data);
            }
        }
    };
    return { changed, undo };
}

/**
 * Runs the bot under the updater. Resolves false straight away when that is not possible here (turned off, or
 * neither a git clone nor a GitHub key), and index.js then starts the bot itself as before. Otherwise it never
 * resolves: this process lives as long as the bot does.
 */
export async function superviseIfPossible() {
    if (/^(0|off|false|no)$/i.test(String(process.env.BOUNTY_AUTO_UPDATE ?? '').trim())) {
        say('auto-update is off (BOUNTY_AUTO_UPDATE). Restart from the panel to pick up a push.');
        return false;
    }
    const repo = String(process.env.BOUNTY_REPO || 'h3sis/bountybot').trim();
    let mode = null, branch = String(process.env.BOUNTY_BRANCH || 'main').trim(), running = '';
    if (existsSync(join(HERE, '.git'))) {
        const head = await git(['rev-parse', 'HEAD'], 15_000);
        if (head.ok) {
            const named = await git(['rev-parse', '--abbrev-ref', 'HEAD'], 15_000);
            branch = named.ok && named.out && named.out !== 'HEAD' ? named.out : branch;
            mode = 'git';
            running = head.out;
        }
        else
            say(head.missing ? 'git is not installed here.' : `git could not read this folder (${firstLine(head.err)}).`);
    }
    if (!mode && token()) {
        mode = 'api';
        running = readManifest()?.sha ?? '';
    }
    if (!mode) {
        say('this folder is not a git clone and BOUNTY_GITHUB_TOKEN is not set, so updates need a restart from the panel.');
        return false;
    }
    const minutes = Math.min(60, Math.max(1, Number(process.env.BOUNTY_AUTO_UPDATE_MINUTES) || 2));

    let child = null; // the copy that is answering
    let stopping = false;
    let busy = false;
    let probation = null; // { until, undo } right after a swap
    const skipped = new Set();
    let lastFetchError = 0;

    /** Starts a copy of the bot. `standby`: it loads and waits for "go" (dist/index.js waitForTurn). */
    const spawnBot = (standby) => spawn(process.execPath, [...process.execArgv, join(HERE, 'index.js')], {
        cwd: HERE, stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
        env: { ...process.env, BOUNTY_CHILD: '1', ...(standby ? { BOUNTY_STANDBY: '1' } : {}) },
    });
    const adopt = (proc) => {
        child = proc;
        proc.on('exit', (code, signal) => {
            if (proc !== child)
                return; // an old copy that was replaced
            child = null;
            if (stopping)
                process.exit(0);
            if (probation && Date.now() < probation.until) {
                // The new version fell over straight after taking over: put the old files back and start them.
                const { undo } = probation;
                probation = null;
                say(`the new version stopped (exit ${code ?? signal}) right after taking over; putting the previous version back`);
                try {
                    undo();
                }
                catch (err) {
                    say(`could not put every file back: ${firstLine(err?.message ?? err)}`);
                }
                adopt(spawnBot(false));
                return;
            }
            // The bot stopped by itself (a crash, a fatal startup error): stop too, with its exit code, as before.
            process.exit(code ?? (signal ? 1 : 0));
        });
    };
    const stop = (proc, signal = 'SIGTERM', ms = 20_000) => new Promise((resolve) => {
        if (!proc || proc.exitCode !== null || proc.signalCode !== null)
            return resolve();
        proc.once('exit', () => resolve());
        proc.kill(signal);
        setTimeout(() => { if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL'); }, ms).unref();
    });
    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.on(signal, () => {
            stopping = true;
            if (!child)
                process.exit(0);
            void stop(child, signal);
            setTimeout(() => process.exit(0), 25_000).unref();
        });
    }

    /**
     * Swaps to the files now on disk: a new copy loads beside the running one, then takes over. Returns true when
     * it did. `undo` puts the old files back (on failure here, or if the new copy stops soon after).
     */
    async function swap(undo) {
        const next = spawnBot(true);
        const ready = await new Promise((resolve) => {
            const timer = setTimeout(() => resolve(false), 180_000);
            next.on('message', (m) => { if (m?.bounty === 'standby') { clearTimeout(timer); resolve(true); } });
            next.once('exit', () => { clearTimeout(timer); resolve(false); });
        });
        if (!ready) {
            await stop(next, 'SIGKILL', 1000);
            say('the new version did not load (its lines are above); the running bot was left alone');
            if (undo) {
                try {
                    undo();
                    say('the previous files were put back');
                }
                catch (err) {
                    say(`could not put every file back: ${firstLine(err?.message ?? err)}. Restart from the panel after fixing it.`);
                }
            }
            return false;
        }
        const old = child;
        child = null; // so the old copy's exit is not taken for a crash
        try {
            old?.send?.({ bounty: 'handover' });
        }
        catch { /* its channel may be gone */ }
        const t0 = Date.now();
        await stop(old);
        adopt(next);
        next.send({ bounty: 'go' });
        probation = undo ? { until: Date.now() + 120_000, undo } : null;
        say(`swapped to the new version (the old one took ${((Date.now() - t0) / 1000).toFixed(1)} s to close)`);
        return true;
    }

    async function checkGit() {
        const fetched = await git(['fetch', '--quiet', 'origin', branch], 90_000);
        if (!fetched.ok)
            throw new Error(fetched.err);
        const [local, remote] = await Promise.all([git(['rev-parse', 'HEAD']), git(['rev-parse', 'FETCH_HEAD'])]);
        if (!local.ok || !remote.ok || local.out === remote.out || skipped.has(remote.out))
            return;
        const from = local.out.slice(0, 7), to = remote.out.slice(0, 7);
        if (!(await git(['merge-base', '--is-ancestor', 'HEAD', 'FETCH_HEAD'])).ok) {
            skipped.add(remote.out);
            say(`GitHub has ${to}, but it does not follow on from ${from} here, so nothing was changed. Restart from the panel to update.`);
            return;
        }
        const subject = (await git(['log', '-1', '--format=%s', 'FETCH_HEAD'])).out.slice(0, 120);
        if (/\[skip (deploy|update)\]/i.test(subject)) {
            skipped.add(remote.out);
            return;
        }
        const changed = (await git(['diff', '--name-only', 'HEAD', 'FETCH_HEAD'])).out.split('\n').filter(Boolean);
        const merged = await git(['merge', '--ff-only', '--quiet', 'FETCH_HEAD'], 90_000);
        if (!merged.ok) {
            skipped.add(remote.out);
            say(/would be overwritten/i.test(merged.err)
                ? `could not apply ${to}: files edited on the server itself are in the way, and git will not overwrite them. Undo those edits (or reinstall from GitHub), then restart from the panel.`
                : `could not apply ${to}: ${firstLine(merged.err)}. Restart from the panel to update.`);
            return;
        }
        say(`updated ${from} → ${to}: ${subject}`);
        const undo = () => { spawnSync('git', ['-c', `safe.directory=${HERE}`, '-C', HERE, 'reset', '--keep', from], { stdio: 'inherit' }); };
        await install(changed);
        if (!(await swap(undo)))
            skipped.add(remote.out);
    }

    async function checkApi() {
        const [latest] = await gh(`/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=1`);
        const sha = String(latest?.sha ?? '');
        if (!sha || sha === running || skipped.has(sha))
            return;
        const subject = String(latest?.commit?.message ?? '').split('\n')[0].slice(0, 120);
        if (/\[skip (deploy|update)\]/i.test(latest?.commit?.message ?? '')) {
            skipped.add(sha);
            return;
        }
        const tree = await treeAt(repo, sha);
        const previous = readManifest();
        const { changed, undo } = applyTree(tree, previous);
        const record = () => {
            writeFileSync(MANIFEST, JSON.stringify({ sha, at: new Date().toISOString(), files: [...tree.keys()].filter((p) => !kept(p)) }));
            running = sha;
        };
        if (!changed.length) {
            // Already these files (a panel deploy put them here): just remember which version this is.
            record();
            return;
        }
        say(`updating to ${sha.slice(0, 7)}: ${subject} (${changed.length} file${changed.length === 1 ? '' : 's'} changed)`);
        await install(changed);
        if (await swap(undo))
            record();
        else
            skipped.add(sha);
    }

    /** npm install when the package list changed, before the new copy loads. */
    async function install(changed) {
        if (!changed.some((f) => f === 'package.json' || f === 'package-lock.json'))
            return;
        say('package.json changed: running npm install');
        const run = spawnSync('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: HERE, stdio: 'inherit', shell: process.platform === 'win32', timeout: 600_000 });
        if (run.status !== 0)
            say('npm install did not finish cleanly; trying the new version anyway.');
    }

    async function check() {
        if (busy || stopping || !child)
            return;
        busy = true;
        try {
            await (mode === 'git' ? checkGit() : checkApi());
            lastFetchError = 0;
        }
        catch (err) {
            // Once, then at most every half hour: GitHub or the network being down is not news every two minutes.
            if (Date.now() - lastFetchError > 30 * 60_000) {
                lastFetchError = Date.now();
                say(`could not check GitHub (${firstLine(err?.message ?? err)}). Trying again in ${minutes} min.`);
            }
        }
        finally {
            busy = false;
        }
    }

    say(`watching GitHub (${mode === 'git' ? 'git' : repo}, ${branch}) every ${minutes} min${running ? `; running ${running.slice(0, 7)}` : ''}. Updates swap in without a restart.`);
    adopt(spawnBot(false));
    // The first check soon after starting, so a version pushed while the server was down is picked up.
    setTimeout(() => void check(), 45_000).unref();
    setInterval(() => void check(), minutes * 60_000);
    return new Promise(() => { /* lives as long as the bot */ });
}
