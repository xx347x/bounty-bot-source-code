/**
 * Asks the search worker (./worker.js) for bounty's move. One worker, started on first use and kept;
 * if it fails or takes far too long, the move is worked out here instead with a short search.
 *
 *   think(kind, game, level) → the move, the same shape as the engine's own legal moves
 */
import { Worker } from 'node:worker_threads';
import { search } from './ai.js';

/** How hard bounty thinks at each level: the deepest it goes, the most time it takes, and how often it slips. */
export const LEVELS = {
    chess: { easy: { depth: 1, ms: 400, blunder: 0.25 }, normal: { depth: 4, ms: 2000 }, hard: { depth: 7, ms: 4500 } },
    checkers: { easy: { depth: 2, ms: 400, blunder: 0.3 }, normal: { depth: 7, ms: 1500 }, hard: { depth: 14, ms: 3500 } },
    connect4: { easy: { depth: 2, ms: 400, blunder: 0.25 }, normal: { depth: 6, ms: 1200 }, hard: { depth: 11, ms: 3000 } },
};
let worker = null, next = 0;
const waiting = new Map();
function start() {
    if (worker) return worker;
    worker = new Worker(new URL('./worker.js', import.meta.url));
    worker.unref();
    worker.on('message', ({ id, move, error }) => {
        const job = waiting.get(id);
        if (!job) return;
        waiting.delete(id);
        clearTimeout(job.timer);
        if (error) job.reject(new Error(error));
        else job.resolve(move);
    });
    const fail = (err) => {
        for (const job of waiting.values()) { clearTimeout(job.timer); job.reject(err instanceof Error ? err : new Error('search worker stopped')); }
        waiting.clear();
        worker = null;
    };
    worker.on('error', fail);
    worker.on('exit', () => fail(new Error('search worker exited')));
    return worker;
}
function stateOf(kind, game) {
    if (kind === 'chess') return { fen: game.fen() };
    if (kind === 'checkers') return { board: game.board, black: game.black, quiet: game.quiet };
    return { cols: game.cols, first: game.first };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export async function think(kind, game, level = 'normal') {
    const opts = LEVELS[kind]?.[level] ?? LEVELS[kind].normal;
    const legal = game.legalMoves();
    try {
        const move = await new Promise((resolve, reject) => {
            const id = ++next;
            const timer = setTimeout(() => { waiting.delete(id); reject(new Error('search took too long')); }, opts.ms + 5_000);
            waiting.set(id, { resolve, reject, timer });
            start().postMessage({ id, kind, state: stateOf(kind, game), opts });
        });
        const found = legal.find((m) => same(m, move));
        if (found !== undefined) return found;
    }
    catch { /* fall through to a quick search here */ }
    return search(game.fork ? game.fork() : game.copy(), { depth: 2, ms: 300, blunder: opts.blunder ?? 0 });
}
