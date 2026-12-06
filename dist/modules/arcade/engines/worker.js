/** Runs the bot's search off the main thread, so a long think never holds up the rest of bounty. */
import { parentPort } from 'node:worker_threads';
import { search } from './ai.js';
import { Checkers } from './checkers.js';
import { Chess } from './chess.js';
import { Connect4 } from './connect4.js';

export function rebuild(kind, state) {
    if (kind === 'chess') return new Chess(state.fen);
    if (kind === 'checkers') {
        const g = new Checkers();
        g.board = state.board.slice(); g.black = state.black; g.quiet = state.quiet;
        return g;
    }
    const g = new Connect4();
    g.cols = state.cols.map((c) => c.slice()); g.first = state.first;
    return g;
}
parentPort?.on('message', ({ id, kind, state, opts }) => {
    try { parentPort.postMessage({ id, move: search(rebuild(kind, state), opts) }); }
    catch (err) { parentPort.postMessage({ id, error: String(err?.message ?? err) }); }
});
