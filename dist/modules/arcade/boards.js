/** Chess, checkers and Connect Four: two players, or one player against bounty. */
import { think } from './engines/think.js';
import { Chess, NAMES as PIECE, square, squareName } from './engines/chess.js';
import { Checkers, squareName as ckSquare } from './engines/checkers.js';
import { COLS, Connect4, ROWS } from './engines/connect4.js';
import { chessBoard, checkersBoard, connect4Board } from './render.js';
import { ButtonStyle, C, Session, answers, ask, hold, whisper } from './core.js';
import { BOT_RATING, RATED, rateGame, ratingsOf, titleFor } from './elo.js';
import { UsageError } from '../../core/errors.js';
import { card, menu } from '../../core/v2card.js';

export const BOT = '-1';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Two sides taking turns. order[0] moves first. */
class Duel extends Session {
    sides = ['White', 'Black'];
    canDraw = true;
    constructor({ scope, users, bet = 0, level = 'normal', easy = false }) {
        super({ scope, users, bet });
        this.easy = Boolean(easy);
        this.page = 0;
        const ids = users.map((u) => u.id);
        if (ids.length === 1) { ids.push(BOT); this.bots.set(BOT, C.BOT_NAME); }
        if (Math.random() < 0.5) ids.reverse();
        this.order = ids;
        this.level = level;
        this.game = this.newGame();
        this.selected = null;
        this.drawFrom = null;
        this.thinking = false;
        /** Elo by player (./elo.js), read when the game begins; the change after it ends. */
        this.ratings = new Map();
        this.changes = null;
        /** Moves made: a game that ends before both sides have moved is not rated. */
        this.moves = 0;
        this.botAvatar = null;
    }
    /** A player's rating: theirs, or bounty's for its level. */
    ratingOf(uid) { return uid === BOT ? BOT_RATING[this.level] ?? BOT_RATING.normal : this.ratings.get(uid)?.rating ?? null; }
    /** "hesis (1216)" / "bounty (hard, 1700)": a name with its Elo, for the text over the board. */
    rated(uid) {
        const r = this.ratingOf(uid);
        if (!RATED.has(this.key) || r === null) return this.mention(uid);
        return `${this.mention(uid)} (${uid === BOT ? `${this.level}, ` : ''}${r})`;
    }
    /** The two players for the picture's panels: name, avatar, Elo (and its change once it is over), title tag. */
    panel(uid) {
        const rating = this.ratingOf(uid);
        const change = this.changes?.find((c) => c.id === uid);
        return {
            name: uid === BOT ? `${C.BOT_NAME} (${this.level})` : this.name(uid),
            avatar: uid === BOT ? this.botAvatar : this.users.get(uid)?.avatar ?? null,
            rating: change ? change.after : rating,
            delta: change && !change.bot ? change.delta : null,
            title: rating !== null ? titleFor(change ? change.after : rating) : null,
            bot: uid === BOT,
            toMove: !this.over && this.current === uid,
        };
    }
    get current() { return this.firstToMove() ? this.order[0] : this.order[1]; }
    other(uid) { return uid === this.order[0] ? this.order[1] : this.order[0]; }
    get solo() { return this.order.includes(BOT); }
    winText(reason) { return reason; }
    async begin(target) {
        await hold(this.id, this.scope, this.stakers.map((u) => [u, this.bet]));
        this.ratings = await ratingsOf(this.key, [...this.users.keys()]);
        try { this.botAvatar = target?.client?.user?.displayAvatarURL?.({ extension: 'png', size: 64, forceStatic: true }) ?? null; } catch { /* none */ }
        if (this.current === BOT) {
            this.thinking = true;
            await this.show(target);
            await this.botTurn();
            this.thinking = false;
            if (!this.over) this.arm();
            return this.show();
        }
        this.arm();
        return this.show(target);
    }
    async settle() {
        const out = this.game.outcome();
        if (!out) return false;
        const firstWon = out.whiteWon ?? out.blackWon ?? out.firstWon ?? null;
        if (firstWon === null) await this.finish([], `Draw: ${out.reason}.`, { draw: true });
        else {
            const winner = firstWon ? this.order[0] : this.order[1];
            await this.finish([winner], `${this.winText(out.reason)} ${this.name(winner)} wins.`);
        }
        return true;
    }
    /** bounty's move: searched off the main thread (engines/think.js), never quicker than a beat, so the thinking shows. */
    async botTurn() {
        const started = Date.now();
        const move = await think(this.key, this.game, this.level);
        const wait = C.BOT_MIN_THINK_MS - (Date.now() - started);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        this.note = `${C.BOT_NAME} played **${this.describe(move)}**.`;
        this.game.push(move);
        this.moves += 1;
        await this.settle();
    }
    /** Makes the current player's move. Called inside the lock. */
    async play(target, move) {
        this.note = `${this.name(this.current)} played **${this.describe(move)}**.`;
        this.game.push(move);
        this.moves += 1;
        this.selected = null;
        this.page = 0;
        this.drawFrom = null;
        if (await this.settle()) return this.show(target);
        if (this.current === BOT) {
            this.thinking = true;
            this.disarm();
            await this.show(target);
            await this.botTurn();
            this.thinking = false;
            if (!this.over) this.arm();
            return this.show();
        }
        this.arm();
        return this.show(target);
    }
    /** Ends the game as usual, then rates it (./elo.js) and says what it did to both ratings. */
    async finish(winners, text, opts = {}) {
        if (this.over) return;
        await super.finish(winners, text, opts);
        if (!RATED.has(this.key) || this.moves < 2) return;
        const [a, b] = this.order;
        const scoreA = opts.draw ? 0.5 : winners.includes(a) ? 1 : winners.includes(b) ? 0 : null;
        if (scoreA === null) return;
        const sideOf = (uid) => ({ id: uid, bot: uid === BOT, rating: this.ratingOf(uid) ?? 1200, games: this.ratings.get(uid)?.games ?? 0 });
        try {
            this.changes = await rateGame(this.key, sideOf(a), sideOf(b), scoreA);
            const bit = (c) => (c.bot ? `${C.BOT_NAME} ${c.after}` : `${this.name(c.id)} ${c.after} (${c.delta >= 0 ? '+' : '−'}${Math.abs(c.delta)})`);
            this.after = `-# Elo: ${this.changes.map(bit).join(' · ')}`;
        }
        catch { /* the result stands; only the rating is missed */ }
    }
    /** Gives up. Called inside the lock. */
    async quit(uid, target = null) {
        const winner = this.other(uid);
        await this.finish([winner], `${this.name(uid)} resigned. ${this.name(winner)} wins.`);
        return this.show(target);
    }
    async expire() {
        const loser = this.current, winner = this.other(loser);
        await this.finish([winner], `${this.name(loser)} ran out of time. ${this.name(winner)} wins.`);
    }
    headline() {
        const [a, b] = this.order;
        const lines = [`**${this.sides[0]}** ${this.rated(a)}  vs  **${this.sides[1]}** ${this.rated(b)}`];
        if (!this.over) {
            if (this.thinking) lines.push(`${C.BOT_NAME} is thinking...`);
            else lines.push(`${this.firstToMove() ? this.sides[0] : this.sides[1]} to move: ${this.mention(this.current)}, ${this.clock()}`);
        }
        if (this.note) lines.push(this.note);
        if (this.easy && !this.over && this.easyHint) lines.push(`-# ${this.easyHint}`);
        return lines.join('\n');
    }
    footer() {
        const base = super.footer();
        return this.solo ? [base, `Level: ${this.level}`].filter(Boolean).join(' · ') : base;
    }
    lastRow(extra = []) {
        const row = [...extra];
        if (this.canDraw && !this.solo) {
            const waiting = this.drawFrom !== null;
            row.push(this.btn('draw', waiting ? 'Accept draw' : 'Offer draw', { style: waiting ? ButtonStyle.Success : ButtonStyle.Secondary }));
        }
        row.push(this.btn('resign', 'Resign', { style: ButtonStyle.Danger }));
        return row;
    }
    async handle(interaction, action, args) {
        if (action === 'easy') return this.toggleEasy(interaction);
        // While bounty thinks the lock is held; answer now rather than let the press time out in the queue.
        if (this.thinking) return whisper(interaction, `${C.BOT_NAME} is thinking. Your turn comes in a moment.`);
        return this.locked(async () => {
            if (action === 'resign') { if (await this.check(interaction)) return this.quit(interaction.user.id, interaction); return; }
            if (action === 'draw') {
                if (!(await this.check(interaction))) return;
                if (this.drawFrom !== null && this.drawFrom !== interaction.user.id) await this.finish([], 'Draw agreed.', { draw: true });
                else { this.drawFrom = interaction.user.id; this.note = `${this.name(interaction.user.id)} offers a draw.`; }
                return this.show(interaction);
            }
            if (this.thinking) return whisper(interaction, `${C.BOT_NAME} is still thinking.`);
            if (!(await this.check(interaction, this.current))) return;
            if (action === 'pick') { this.selected = Number(interaction.values[0]); return this.show(interaction); }
            if (['left', 'right', 'more', 'num', 'dropc'].includes(action)) return this.easyAct(interaction, action, args);
            return this.move(interaction, action, args);
        });
    }
    /** The panels above and below the board: the side drawn at the bottom (`bottomSide`) and the other. */
    players() {
        const bottom = this.bottomSide();
        return { top: this.panel(this.other(bottom)), bottom: this.panel(bottom) };
    }
    bottomSide() { return this.order[0]; }
    /**
     * A move typed as a command (hesis, 2026-11-28: "make it so they can just do ,move pawn F5"): read by the game
     * (`typedMove`), then played as if pressed. The board comes back as a new message under the command, and the
     * old one says where it went, so the game follows the chat.
     */
    async typed(ctx, text) {
        if (this.thinking) throw new UsageError(`${C.BOT_NAME} is thinking. Your turn comes in a moment.`);
        return this.locked(async () => {
            if (this.over) throw new UsageError('This game is over.');
            if (!this.order.includes(ctx.author.id)) throw new UsageError("You aren't playing in this game.");
            if (this.current !== ctx.author.id) throw new UsageError("It isn't your turn.", `It's ${this.name(this.current)}'s move.`);
            const move = this.typedMove(String(text ?? '').trim());
            const old = this.message;
            this.hook = null;
            await this.play(ctx, move);
            if (old && old !== this.message) await old.edit(card({ title: this.title, body: '-# This game carried on below.' })).catch(() => undefined);
        });
    }
    /** A typed number picks a numbered square under the easy controls. Null when it is not that. */
    easyNumber(text) {
        if (!/^\d{1,2}$/.test(text) || !this.easy) return null;
        this.easyFix();
        const move = this.easyTargets()[Number(text) - 1];
        if (!move) throw new UsageError(`There is no square numbered ${text} for the chosen piece.`, 'Choose another piece with the Left and Right buttons first.');
        return move;
    }
    /* ---------------------------------------------------------- easy controls (chess and checkers) */
    easyHint = 'Easy controls: **Left** and **Right** choose a piece, then press the number on the square it should go to.';
    flipped() { return false; }
    /** [column, row] of a square as the board is drawn. */
    viewPos(sq) { const f = sq % 8, r = Math.floor(sq / 8); return this.flipped() ? [7 - f, r] : [f, 7 - r]; }
    easyMoves() { return this.game.legalMoves(); }
    moveEnd(m) { return m[1]; }
    /** Squares of the pieces that can move, left to right across the board. */
    easyPieces() {
        const from = [...new Set(this.easyMoves().map((m) => m[0]))];
        return from.sort((a, b) => { const [ca, ra] = this.viewPos(a), [cb, rb] = this.viewPos(b); return (ca - cb) || (rb - ra); });
    }
    /** The chosen piece's moves, numbered in reading order of where they land. */
    easyTargets() {
        return this.easyMoves().filter((m) => m[0] === this.selected).sort((a, b) => {
            const [ca, ra] = this.viewPos(this.moveEnd(a)), [cb, rb] = this.viewPos(this.moveEnd(b));
            return (ra - rb) || (ca - cb);
        });
    }
    easyLive() { return this.easy && !this.over && !this.thinking && this.current !== BOT; }
    easyFix() {
        const pieces = this.easyPieces();
        if (!pieces.includes(this.selected)) { this.selected = pieces[0] ?? null; this.page = 0; }
        return pieces;
    }
    easyNumbers() {
        const map = new Map();
        this.easyTargets().slice(this.page * 10, this.page * 10 + 10).forEach((m, i) => { const sq = this.moveEnd(m); if (!map.has(sq)) map.set(sq, this.page * 10 + i + 1); });
        return map;
    }
    easyRows() {
        this.easyFix();
        const targets = this.easyTargets();
        const pages = Math.ceil(targets.length / 10);
        const nav = [this.btn('left', '◀ Left'), this.btn('right', 'Right ▶')];
        if (pages > 1) nav.push(this.btn('more', `More moves (${this.page + 1}/${pages})`));
        const nums = targets.slice(this.page * 10, this.page * 10 + 10).map((_, i) => this.btn('num', String(this.page * 10 + i + 1), { style: ButtonStyle.Primary }, this.page * 10 + i));
        return [nav, nums.slice(0, 5), nums.slice(5, 10), this.lastRow([this.easyButton()])];
    }
    async easyAct(interaction, action, args) {
        const pieces = this.easyFix();
        if (action === 'left' || action === 'right') {
            const n = pieces.length;
            if (!n) return this.show(interaction);
            const i = pieces.indexOf(this.selected);
            this.selected = pieces[(((i + (action === 'left' ? -1 : 1)) % n) + n) % n];
            this.page = 0;
            return this.show(interaction);
        }
        if (action === 'more') {
            const pages = Math.ceil(this.easyTargets().length / 10) || 1;
            this.page = (this.page + 1) % pages;
            return this.show(interaction);
        }
        if (action === 'num') {
            const move = this.easyTargets()[Number(args[0])];
            if (!move) return whisper(interaction, 'That move is no longer available.');
            return this.play(interaction, move);
        }
    }
}

export class ChessSession extends Duel {
    key = 'chess';
    title = 'Chess';
    newGame() { return new Chess(); }
    firstToMove() { return this.game.white; }
    describe(move) { return this.game.san(move); }
    winText() { return 'Checkmate.'; }
    // The board turns round for Black when a person plays Black against bounty.
    flipped() { return this.solo && this.order[1] !== BOT; }
    bottomSide() { return this.flipped() ? this.order[1] : this.order[0]; }
    /**
     * Reads a typed move: standard notation (e4, Nf3, exd5, O-O, e8=Q), from-to squares (e2 e4, e2e4), or words
     * ("pawn f5", "knight to c3", "queen takes d5", "castle", "castle queenside", "pawn e8 queen"). When more than
     * one piece fits, it says which ones and how to pick.
     */
    typedMove(text) {
        const g = this.game;
        const n = this.easyNumber(text);
        if (n) return n;
        if (!text) throw new UsageError('Which move?', 'Like `,move pawn f5`, `,move Nf3` or `,move e2 e4`.');
        const direct = g.parse(text);
        if (direct) return direct;
        const legal = g.legalMoves();
        const kind = (m) => g.board[m[0]].toUpperCase();
        const words = text.toLowerCase().replace(/[.,!?;:()]/g, ' ').split(/\s+/).filter(Boolean)
            .filter((w) => !['to', 'takes', 'take', 'captures', 'capture', 'x', 'on', 'the', 'my', 'move', 'moves', 'go', 'goes', 'at', 'and', 'promote', 'promotes', 'promotion', 'into', 'a', '='].includes(w));
        const joined = words.join(' ');
        const squares = joined.match(/[a-h][1-8]/g) ?? [];
        // Castling: "castle", "castles", "castle kingside", "castle long", "o-o-o".
        if (!squares.length && /(^|\s)(castle|castles|castling|o-o|0-0|o-o-o|0-0-0)(\s|$)/.test(joined)) {
            const castles = legal.filter((m) => kind(m) === 'K' && Math.abs(m[1] - m[0]) === 2);
            const long = /long|queen\s?side|o-o-o|0-0-0/.test(joined), short = /short|king\s?side/.test(joined);
            const pick = castles.filter((m) => (long ? m[1] % 8 === 2 : short ? m[1] % 8 === 6 : true));
            if (pick.length === 1) return pick[0];
            if (!castles.length) throw new UsageError("You can't castle right now.");
            throw new UsageError('Castle which way?', '`,move castle kingside` or `,move castle queenside`.');
        }
        const PIECES = { pawn: 'P', pawns: 'P', p: 'P', knight: 'N', horse: 'N', n: 'N', kn: 'N', bishop: 'B', b: 'B', rook: 'R', castle: 'R', r: 'R', queen: 'Q', q: 'Q', king: 'K', k: 'K' };
        const named = words.filter((w) => PIECES[w]).map((w) => PIECES[w]);
        let piece = named[0] ?? null;
        let promo = named[1] ?? null;
        let found;
        if (squares.length >= 2) {
            const from = square(squares[0]), to = square(squares[1]);
            found = legal.filter((m) => m[0] === from && m[1] === to);
        }
        else if (squares.length === 1) {
            const to = square(squares[0]);
            found = legal.filter((m) => m[1] === to);
            if (piece) {
                const byPiece = found.filter((m) => kind(m) === piece);
                // "e8 queen": no queen can get there, but a pawn can and become one.
                if (!byPiece.length && 'QRBN'.includes(piece) && found.some((m) => kind(m) === 'P' && m[2])) { promo = piece; piece = 'P'; found = found.filter((m) => kind(m) === 'P'); }
                else found = byPiece;
            }
        }
        else throw new UsageError(`I couldn't read \`${text.slice(0, 40)}\` as a move.`, 'Say the square it goes to, like `,move pawn f5`, `,move Nf3` or `,move e2 e4`.');
        if (found.some((m) => m[2])) found = found.filter((m) => m[2] === (promo ?? 'Q').toLowerCase());
        if (found.length === 1) return found[0];
        const what = piece ? PIECE[piece].toLowerCase() : 'piece';
        const where = squares.at(-1);
        if (!found.length) {
            const options = legal.filter((m) => !piece || kind(m) === piece).slice(0, 8).map((m) => g.san(m));
            throw new UsageError(`No ${what} of yours can move to ${where}.`, options.length ? `Moves you could make: ${options.join(', ')}${legal.length > 8 ? '…' : ''}` : '');
        }
        throw new UsageError(`More than one ${what} can go to ${where}: ${found.map((m) => g.san(m)).join(' or ')}.`, `Type one of those, or say where it comes from: \`,move ${squareName(found[0][0])} ${where}\`.`);
    }
    /** Easy controls promote to a queen; the menus still offer the other pieces. */
    easyMoves() { return this.game.legalMoves().filter((m) => !m[2] || m[2] === 'q'); }
    async picture() {
        if (this.easyLive()) {
            this.easyFix();
            return chessBoard(this.game, { selected: this.selected, flip: this.flipped(), numbers: this.easyNumbers(), players: this.players() });
        }
        const targets = this.over ? [] : this.game.legalMoves().filter((m) => m[0] === this.selected).map((m) => m[1]);
        return chessBoard(this.game, { selected: this.over ? null : this.selected, targets, flip: this.flipped(), players: this.players() });
    }
    headline() { return super.headline() + (!this.over && this.game.inCheck() ? '\n**Check.**' : ''); }
    rows() {
        if (this.thinking) return [];
        if (this.easy) return this.easyRows();
        const g = this.game;
        const byPiece = new Map();
        for (const m of g.legalMoves()) { if (!byPiece.has(m[0])) byPiece.set(m[0], []); byPiece.get(m[0]).push(m); }
        const rank = 'KQRBNP';
        const pieces = [...byPiece.keys()].sort((a, b) => (rank.indexOf(g.board[a].toUpperCase()) - rank.indexOf(g.board[b].toUpperCase())) || a - b);
        const rows = [[menu(this.id_('pick'), 'Choose a piece to move', pieces.map((s) => ({
            label: `${PIECE[g.board[s].toUpperCase()]} on ${squareName(s)}`, value: String(s),
            description: plural(byPiece.get(s).length, 'move'), default: s === this.selected,
        })))]];
        if (byPiece.has(this.selected)) {
            rows.push([menu(this.id_('to'), 'Move it to...', byPiece.get(this.selected).map((m) => {
                const what = g.board[m[0]].toUpperCase() === 'K' && Math.abs(m[1] - m[0]) === 2 ? 'castle'
                    : m[2] ? `promote to ${PIECE[m[2].toUpperCase()].toLowerCase()}` : g.isCapture(m) ? 'capture' : 'move';
                return { label: g.san(m), value: `${m[0]}.${m[1]}.${m[2]}`, description: `${what} to ${squareName(m[1])}` };
            }))]);
        }
        rows.push(this.lastRow([this.btn('type', 'Type a move'), this.easyButton()]));
        return rows;
    }
    async move(interaction, action) {
        if (action === 'to') {
            const [s, t, p] = interaction.values[0].split('.');
            const move = this.game.legalMoves().find((m) => m[0] === Number(s) && m[1] === Number(t) && m[2] === (p ?? ''));
            if (!move) return whisper(interaction, 'That move is no longer available.');
            return this.play(interaction, move);
        }
        if (action === 'type') {
            if (interaction.isModalSubmit?.()) {
                const text = answers(interaction)[0];
                const move = this.game.parse(text);
                if (!move) return whisper(interaction, `\`${text.slice(0, 20)}\` isn't a legal move here. Try something like \`Nf3\` or \`e2e4\`, or pick from the menus.`);
                return this.play(interaction, move);
            }
            return ask(interaction, this.id_('type'), 'Type a move', [['Your move', 'e4, Nf3, exd5, O-O, e8=Q or e2e4']]);
        }
    }
}

export class CheckersSession extends Duel {
    key = 'checkers';
    title = 'Checkers';
    sides = ['Black', 'White'];
    newGame() { return new Checkers(); }
    firstToMove() { return this.game.black; }
    describe(move) { return this.game.notation(move); }
    winText(reason) { return reason[0].toUpperCase() + reason.slice(1) + '.'; }
    // Black starts at the top; turn the board round when a person plays Black against bounty.
    flipped() { return this.solo && this.order[0] !== BOT; }
    bottomSide() { return this.flipped() ? this.order[0] : this.order[1]; }
    /** "c3 d4", "c3-d4", "c3xe5xg7"; a number under the easy controls. */
    typedMove(text) {
        const n = this.easyNumber(text);
        if (n) return n;
        const move = this.game.parse(text);
        if (move) return move;
        const some = this.game.legalMoves().slice(0, 6).map((m) => this.game.notation(m));
        throw new UsageError(`\`${text.slice(0, 30)}\` isn't a legal move here.`, `Give the squares, like \`,move ${some[0] ?? 'c3 d4'}\`. Moves you could make: ${some.join(', ')}.`);
    }
    moveEnd(m) { return m[m.length - 1]; }
    async picture() {
        if (this.easyLive()) {
            this.easyFix();
            return checkersBoard(this.game, { selected: this.selected, flip: this.flipped(), numbers: this.easyNumbers(), players: this.players() });
        }
        const targets = this.over ? [] : this.game.legalMoves().filter((m) => m[0] === this.selected).map((m) => m[m.length - 1]);
        return checkersBoard(this.game, { selected: this.over ? null : this.selected, targets, flip: this.flipped(), players: this.players() });
    }
    rows() {
        if (this.thinking) return [];
        if (this.easy) return this.easyRows();
        const g = this.game;
        const byPiece = new Map();
        for (const m of g.legalMoves()) { if (!byPiece.has(m[0])) byPiece.set(m[0], []); byPiece.get(m[0]).push(m); }
        const forced = g.legalMoves().some((m) => g.captures(m));
        const rows = [[menu(this.id_('pick'), forced ? 'Capturing is compulsory: choose a piece' : 'Choose a piece to move', [...byPiece.keys()].sort((a, b) => a - b).map((s) => ({
            label: `${'BW'.includes(g.board[s]) ? 'King' : 'Man'} on ${ckSquare(s)}`, value: String(s),
            description: plural(byPiece.get(s).length, 'move'), default: s === this.selected,
        })))]];
        if (byPiece.has(this.selected)) {
            rows.push([menu(this.id_('to'), 'Move it to...', byPiece.get(this.selected).map((m, n) => {
                const took = g.captures(m);
                return { label: g.notation(m), value: String(n), description: took ? plural(took, 'capture') : `to ${ckSquare(m[m.length - 1])}` };
            }))]);
        }
        rows.push(this.lastRow([this.easyButton()]));
        return rows;
    }
    async move(interaction, action) {
        if (action !== 'to') return;
        const moves = this.game.legalMoves().filter((m) => m[0] === this.selected);
        const move = moves[Number(interaction.values[0])];
        if (!move) return whisper(interaction, 'That move is no longer available.');
        return this.play(interaction, move);
    }
}

export class Connect4Session extends Duel {
    key = 'connect4';
    title = 'Connect Four';
    sides = ['Red', 'Yellow'];
    canDraw = false;
    newGame() { return new Connect4(); }
    firstToMove() { return this.game.first; }
    describe(move) { return `column ${move + 1}`; }
    winText() { return 'Four in a row.'; }
    /** A column number, 1 to 7. */
    typedMove(text) {
        const col = Number(String(text).match(/\d+/)?.[0]) - 1;
        if (!(col >= 0 && col < COLS)) throw new UsageError('Which column?', `A number from 1 to ${COLS}, like \`,move 4\`.`);
        if (!this.game.legalMoves().includes(col)) throw new UsageError(`Column ${col + 1} is full.`);
        return col;
    }
    cursor = 3;
    easyHint = 'Easy controls: **Move left** and **Move right** slide the disc over a column, then **Drop** it.';
    picture() { return connect4Board(this.game, { cursor: this.easyLive() ? this.cursor : null }); }
    rows() {
        if (this.thinking) return [];
        if (this.easy) {
            return [[this.btn('left', '◀ Move left', { disabled: this.cursor === 0 }), this.btn('dropc', 'Drop', { style: ButtonStyle.Primary, disabled: this.game.cols[this.cursor].length >= ROWS }),
                this.btn('right', 'Move right ▶', { disabled: this.cursor === COLS - 1 })], this.lastRow([this.easyButton()])];
        }
        const drops = Array.from({ length: COLS }, (_, c) => this.btn('drop', String(c + 1), { style: ButtonStyle.Primary, disabled: this.game.cols[c].length >= ROWS }, c));
        return [drops.slice(0, 4), [...drops.slice(4), ...this.lastRow([this.easyButton()])]];
    }
    async easyAct(interaction, action) {
        if (action === 'left' || action === 'right') {
            this.cursor = Math.max(0, Math.min(COLS - 1, this.cursor + (action === 'left' ? -1 : 1)));
            return this.show(interaction);
        }
        if (action === 'dropc') {
            if (!this.game.legalMoves().includes(this.cursor)) return whisper(interaction, 'That column is full. Move left or right first.');
            return this.play(interaction, this.cursor);
        }
    }
    async move(interaction, action, args) {
        if (action !== 'drop') return;
        const col = Number(args[0]);
        if (!this.game.legalMoves().includes(col)) return whisper(interaction, 'That column is full.');
        return this.play(interaction, col);
    }
}
