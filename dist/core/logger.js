import { createRequire } from 'node:module';
import pino from 'pino';
import { isDatabaseOutage } from './outage.js';
/**
 * While the database is out, every message used to log a full stack trace
 * per check (automod, counting, sticky, honeypot…), burying everything else.
 * Each kind of message now logs one short line, then stays quiet for ten minutes.
 */
const OUTAGE_QUIET_MS = 10 * 60_000;
const outageSeen = new Map();
function quietOutages(args, method) {
    const [first, msg] = args;
    const err = first && typeof first === 'object' ? first.err : null;
    if (err && isDatabaseOutage(err)) {
        const kind = typeof msg === 'string' ? msg : 'database';
        const now = Date.now();
        if (now - (outageSeen.get(kind) ?? 0) < OUTAGE_QUIET_MS)
            return;
        outageSeen.set(kind, now);
        const { err: _drop, ...rest } = first;
        // Drizzle's "Failed query" carries no code; the database's own error is its cause.
        let root = err;
        for (let i = 0; i < 3 && root.cause && typeof root.cause === 'object'; i++)
            root = root.cause;
        const reason = root === err ? undefined : String(root.message ?? '').slice(0, 200);
        return method.apply(this, [{ ...rest, dbOutage: String(root.code ?? err.code ?? 'unknown'), ...(reason ? { reason } : {}) }, `${kind} (database unavailable; repeats hidden for 10 minutes)`]);
    }
    return method.apply(this, args);
}
/**
 * A log line must stay readable. Errors from Discord carry the request they
 * were answering, files and all, and a Buffer serialises as every byte in a
 * comma list: one failed upload filled the console with thousands of numbers.
 * Bytes and long number lists are summarised, the request body is dropped, and
 * deep or huge objects are cut short.
 */
function tidy(value, depth = 0, seen = new WeakSet()) {
    if (value === null || typeof value !== 'object')
        return typeof value === 'string' && value.length > 4000 ? `${value.slice(0, 4000)}… (${value.length} chars)` : value;
    if (Buffer.isBuffer(value) || ArrayBuffer.isView(value))
        return `<${value.byteLength} bytes>`;
    if (value instanceof ArrayBuffer)
        return `<${value.byteLength} bytes>`;
    if (value.type === 'Buffer' && Array.isArray(value.data))
        return `<${value.data.length} bytes>`;
    if (seen.has(value) || depth > 6)
        return '[…]';
    seen.add(value);
    if (Array.isArray(value)) {
        if (value.length > 50 && value.every((v) => typeof v === 'number'))
            return `<${value.length} numbers>`;
        const kept = value.slice(0, 50).map((v) => tidy(v, depth + 1, seen));
        return value.length > 50 ? [...kept, `… ${value.length - 50} more`] : kept;
    }
    const out = {};
    if (value instanceof Error) {
        out.type = value.name;
        out.message = value.message;
        out.stack = value.stack;
    }
    for (const [k, v] of Object.entries(value)) {
        if (k === 'requestBody' || k === 'files')
            out[k] = '[omitted]';
        else
            out[k] = tidy(v, depth + 1, seen);
    }
    if (value instanceof Error && value.cause)
        out.cause = tidy(value.cause, depth + 1, seen);
    return out;
}
/**
 * Pretty logs are a development nicety, and `pino-pretty` is a dev dependency.
 * A production install will not have it, so resolve it before asking pino to
 * load it — otherwise the process dies at startup with a transport error,
 * which is a miserable first thing to see on a new host.
 */
function prettyAvailable() {
    if (process.env.NODE_ENV === 'production')
        return false;
    try {
        createRequire(import.meta.url).resolve('pino-pretty');
        return true;
    }
    catch {
        return false;
    }
}
export const logger = pino({
    level: process.env.LOG_LEVEL ?? 'info',
    hooks: { logMethod: quietOutages },
    // Errors go through pino's own serializer first (it names the type), then get tidied.
    serializers: { err: (e) => tidy(pino.stdSerializers.err(e)) },
    formatters: {
        log: (object) => {
            const { err, ...rest } = object;
            const clean = tidy(rest);
            return err === undefined ? clean : { ...clean, err };
        },
    },
    // Tokens must never reach a log sink, even inside a serialised error.
    redact: {
        // `command.args` is what ioredis attaches to a failed command; for AUTH
        // that is the Redis password.
        paths: ['token', '*.token', 'tokenCiphertext', '*.tokenCiphertext', 'headers.authorization', 'command.args', '*.command.args'],
        censor: '[redacted]',
    },
    transport: prettyAvailable()
        ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } }
        : undefined,
});
//# sourceMappingURL=logger.js.map