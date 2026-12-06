/**
 * The bot's search, for any engine with legalMoves(), push(), fork() (or copy()), scoreIfOver(moves) and
 * evaluate(). Engines that also have noisyMoves() and gain() get a quiescence search (captures are played
 * out past the depth limit, so the bot never stops counting halfway through an exchange) and captures-first
 * ordering.
 *
 *   search(game, { depth, ms, blunder })   iterative deepening, one ply deeper each round until the depth
 *                                          or the time runs out; the last finished round's move is played
 *   bestMove(game, depth, blunder)         the old fixed-depth call, kept for anything that still uses it
 */
import { shuffle } from './cards.js';
const INF = 1e9, MATE = 100_000;
class Timeout extends Error {}
const branch = (game) => (typeof game.fork === 'function' ? game.fork() : game.copy());
function ordered(game, moves, first = null) {
    let list = moves;
    if (typeof game.gain === 'function') {
        const scored = moves.map((m) => [m, game.gain(m)]);
        scored.sort((a, b) => b[1] - a[1]);
        list = scored.map(([m]) => m);
    }
    if (first) {
        const i = list.findIndex((m) => JSON.stringify(m) === first);
        if (i > 0) list = [list[i], ...list.slice(0, i), ...list.slice(i + 1)];
    }
    return list;
}
function searcher(deadline) {
    let nodes = 0;
    const tick = () => { if ((++nodes & 1023) === 0 && Date.now() > deadline) throw new Timeout(); };
    function quiesce(game, alpha, beta, left) {
        tick();
        const stand = game.evaluate();
        if (stand >= beta) return stand;
        if (stand > alpha) alpha = stand;
        if (!left) return alpha;
        for (const move of ordered(game, game.noisyMoves())) {
            const child = branch(game);
            child.push(move);
            const score = -quiesce(child, -beta, -alpha, left - 1);
            if (score >= beta) return score;
            if (score > alpha) alpha = score;
        }
        return alpha;
    }
    function negamax(game, depth, alpha, beta, ply) {
        tick();
        const moves = game.legalMoves();
        const over = game.scoreIfOver(moves);
        if (over !== null && over !== undefined) return over <= -MATE ? over + ply : over; // a quicker mate scores higher
        if (depth <= 0) return typeof game.noisyMoves === 'function' ? quiesce(game, alpha, beta, 6) : game.evaluate();
        let best = -INF;
        for (const move of ordered(game, moves)) {
            const child = branch(game);
            child.push(move);
            const score = -negamax(child, depth - 1, -beta, -alpha, ply + 1);
            if (score > best) best = score;
            if (best > alpha) alpha = best;
            if (alpha >= beta) break;
        }
        return best;
    }
    return { negamax, nodes: () => nodes };
}
/** The move to play. `blunder` is the chance of a random legal move instead (what makes easy easy). */
export function search(game, { depth = 3, ms = 1000, blunder = 0 } = {}) {
    const moves = [...game.legalMoves()];
    if (!moves.length) return null;
    if (moves.length === 1) return moves[0];
    if (blunder && Math.random() < blunder) return moves[Math.floor(Math.random() * moves.length)];
    shuffle(moves); // equal moves are picked at random, so games differ
    const deadline = Date.now() + ms;
    const { negamax } = searcher(deadline);
    let best = ordered(game, moves)[0], previous = null;
    for (let d = 1; d <= depth; d++) {
        let roundBest = null, alpha = -INF;
        try {
            for (const move of ordered(game, moves, previous)) {
                const child = branch(game);
                child.push(move);
                const score = -negamax(child, d - 1, -INF, -alpha, 1);
                if (roundBest === null || score > alpha) { alpha = score; roundBest = move; }
            }
        }
        catch (err) {
            if (err instanceof Timeout) break; // keep the last finished round's move
            throw err;
        }
        best = roundBest;
        previous = JSON.stringify(best);
        if (alpha >= MATE - 1000) break; // found a forced mate
    }
    return best;
}
export function bestMove(game, depth, blunder = 0) {
    return search(game, { depth, ms: 60_000, blunder });
}
