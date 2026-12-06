/**
 * The arcade's commands. They sit under `games` (`/games chess`, `,games hearts`; `,chess` and the
 * other short forms work too), because bounty is at Discord's 100 slash commands.
 */
import { AttachmentBuilder } from 'discord.js';
import { sql } from 'drizzle-orm';
import { UsageError } from '../../core/errors.js';
import { renderLeaderboard } from '../../core/leaderboardimg.js';
import { fillProfiles, setHidden, isHidden } from '../../core/profiles.js';
import { readCommandOptions } from '../../core/options.js';
import { addShortcuts } from '../../core/registry.js';
import { db } from '../../db/index.js';
import { C, TITLES, active, challenge, give, lobby, who } from './core.js';
import { CheckersSession, ChessSession, Connect4Session } from './boards.js';
import { EightsSession, HeartsSession, HoldemSession, WordsSession } from './tables.js';
import { RATED, eloBoard, titleFor } from './elo.js';

const LEVELS = ['easy', 'normal', 'hard'];
const STAKE = 'Optional stake each: a number, 2.5k, half or all. The winner takes the pot';
const CONTROLS = { name: 'controls', type: 'string', description: 'Easy: Left / Right and numbered buttons instead of menus and typing', choices: [{ name: 'Easy', value: 'easy' }, { name: 'Full', value: 'full' }] };
/** Typed: `,chess bot --easy` (or `simple`) starts with the easy controls; `easy` on its own is bounty's level. */
const EASY_WORDS = ['--easy', 'simple', 'easymode', 'easycontrols'];
const DUEL_OPTIONS = [
    { name: 'opponent', type: 'user', description: 'Who to challenge. Leave empty for an open challenge, or pick rival to play the bot' },
    { name: 'bet', type: 'string', description: STAKE },
    { name: 'level', type: 'string', description: 'How strong rival plays when you play rival', choices: LEVELS.map((l) => ({ name: l[0].toUpperCase() + l.slice(1), value: l })) },
    CONTROLS,
];
const slash = (ctx) => ctx.interaction?.isChatInputCommand?.();

async function duelArgs(ctx) {
    if (slash(ctx)) {
        const o = await readCommandOptions(ctx, DUEL_OPTIONS);
        return { opponent: o.opponent ?? null, bet: o.bet ?? null, level: o.level ?? 'normal', easy: o.controls === 'easy' };
    }
    let opponent = null, bet = null, level = 'normal', easy = false;
    for (const raw of ctx.args.map(String)) {
        const a = raw.toLowerCase();
        if (EASY_WORDS.includes(a)) easy = true;
        else if (LEVELS.includes(a)) level = a;
        else if (['bot', 'rival', 'bounty', 'ai', 'cpu', 'computer'].includes(a)) opponent = ctx.client.user;
        else if (/^<@!?\d+>$/.test(raw) || /^\d{15,21}$/.test(raw)) opponent = await ctx.client.users.fetch(raw.replace(/\D/g, '')).catch(() => null);
        else bet = raw;
    }
    return { opponent, bet, level, easy };
}
function duel(Kind, key, description) {
    return {
        name: key, module: 'Fun', description,
        usage: `games ${key} [@opponent|bot] [bet] [easy|normal|hard] [--easy]`,
        examples: [`games ${key}`, `games ${key} @friend 500`, `games ${key} bot hard`, `games ${key} bot --easy`],
        slashOptions: DUEL_OPTIONS,
        execute: async (ctx) => {
            const { opponent, bet, level, easy } = await duelArgs(ctx);
            const scope = ctx.scopeId;
            return challenge(ctx, {
                title: TITLES[key], opponent, betRaw: bet,
                start: (target, users, stake) => new Kind({ scope, users, bet: stake, easy }).begin(target),
                solo: (target, user) => {
                    if (active.has(user.id)) throw new UsageError("You're already in a game.", 'Finish it, or leave it with `/games forfeit`.');
                    return new Kind({ scope, users: [user], level, easy }).begin(target);
                },
            });
        },
    };
}
function table(Kind, key, { description, blurb, seats, stakeWord = 'Stake', low = C.MIN_BET, option = 'bet', optionText = STAKE, wrap = null }) {
    const options = [{ name: option, type: 'string', description: optionText }, CONTROLS];
    return {
        name: key, module: 'Fun', description,
        usage: `games ${key} [${option}] [--easy]`,
        examples: [`games ${key}`, `games ${key} 500`, `games ${key} --easy`],
        slashOptions: options,
        execute: async (ctx) => {
            let raw = null, easy = false;
            if (slash(ctx)) { const o = await readCommandOptions(ctx, options); raw = o[option] ?? null; easy = o.controls === 'easy'; }
            else for (const a of ctx.args.map(String)) { if (EASY_WORDS.includes(a.toLowerCase())) easy = true; else raw ??= a; }
            const scope = ctx.scopeId;
            return lobby(ctx, {
                title: TITLES[key], blurb, betRaw: raw, seats, stakeWord, low,
                start: async (target, users, stake) => {
                    if (wrap) stake = await wrap(scope, users, stake);
                    const session = new Kind({ scope, users, bet: stake, buyin: stake });
                    session.easy = easy;
                    return session.begin(target);
                },
            });
        },
    };
}

export const arcadeCommands = {
    chess: duel(ChessSession, 'chess', 'Chess on a drawn board, against someone or against rival'),
    checkers: duel(CheckersSession, 'checkers', 'Checkers (draughts), against someone or against rival'),
    connect4: { ...duel(Connect4Session, 'connect4', 'Connect Four, against someone or against rival'), aliases: ['c4', 'connectfour'] },
    words: table(WordsSession, 'words', {
        description: 'A crossword tile game for 2 to 4 players on a 15×15 board', seats: [2, 4],
        blurb: 'Build words on the board crossword-style. Your tiles stay hidden; only you can see them.',
    }),
    holdem: table(HoldemSession, 'holdem', {
        description: "A no-limit Texas hold'em table for 2 to 6 players", seats: [2, 6], stakeWord: 'Buy-in', low: C.HOLDEM_MIN_BUYIN,
        option: 'buyin', optionText: 'Coins each player brings to the table as chips. Leave empty for a free table',
        blurb: 'No-limit hold\'em. Your hole cards are shown only to you. Leave whenever you like and keep your chips.',
    }),
    eights: { ...table(EightsSession, 'eights', {
        description: 'Crazy Eights for 2 to 4 players: first to empty their hand wins', seats: [2, 4],
        blurb: 'Match the suit or the rank. 8 is wild, 2 makes the next player draw two, Jack skips, Ace reverses.',
    }), aliases: ['crazyeights'] },
    hearts: table(HeartsSession, 'hearts', {
        description: 'Hearts at a four-seat table; rival plays any empty seats', seats: [1, 4],
        blurb: 'Classic trick-taking: avoid hearts and the queen of spades. Start alone or with friends; rival plays any empty seats.',
        // Nobody to play for coins against: a lone player's stake goes back.
        wrap: async (scope, users, stake) => { if (stake && users.length < 2) { await give(scope, users[0].id, stake, stake); return 0; } return stake; },
    }),
    record: {
        name: 'record', aliases: ['arcadestats'], module: 'Fun', description: 'Wins, losses and draws in every arcade game',
        usage: 'games record [@user]',
        execute: async (ctx) => {
            const member = await ctx.resolveMember(0, { required: false, fallbackToAuthor: true }).catch(() => null);
            const user = member?.user ?? member ?? ctx.author;
            const name = member?.displayName ?? user.globalName ?? user.username;
            const { rows } = await db.execute(sql `select game, wins, losses, draws from arcade_stats where scope_id = ${ctx.scopeId} and user_id = ${user.id} order by game`);
            if (!rows.length) return ctx.send({ title: `${name}'s record`, description: `${name} hasn't finished an arcade game here yet. Start one with \`/games chess\`.` });
            const lines = rows.map((r) => `**${TITLES[r.game] ?? r.game}**: ${r.wins} won, ${r.losses} lost, ${r.draws} drawn`);
            const wins = rows.reduce((t, r) => t + r.wins, 0), games = rows.reduce((t, r) => t + r.wins + r.losses + r.draws, 0);
            return ctx.send({ title: `${name}'s record`, description: `${lines.join('\n')}\n\n${wins} wins from ${games} games` });
        },
    },
    move: {
        name: 'move', aliases: ['mv'], module: 'Fun', dmSafe: true,
        description: 'Type your move in the chess, checkers or Connect Four game you are in',
        usage: 'games move <move>',
        examples: ['games move pawn f5', 'games move Nf3', 'games move e2 e4', 'games move knight to c3', 'games move castle', 'games move 4'],
        slashOptions: [{ name: 'move', type: 'string', required: true, description: 'Like pawn f5, Nf3, e2 e4 or castle; a column number in Connect Four' }],
        execute: async (ctx) => {
            const text = slash(ctx) ? (await readCommandOptions(ctx, [{ name: 'move', type: 'string' }])).move : ctx.args.join(' ');
            const session = active.get(ctx.author.id);
            if (!session) throw new UsageError("You aren't in a game.", 'Start one with `,chess`, `,checkers` or `,c4`.');
            if (typeof session.typed !== 'function') throw new UsageError(`In ${session.title}, use the buttons on the game.`, 'Typed moves work in chess, checkers and Connect Four.');
            return session.typed(ctx, text);
        },
    },
    elo: {
        name: 'elo', aliases: ['ratings', 'rating', 'elotop', 'elolb'], module: 'Fun', dmSafe: true,
        description: 'The bounty-wide Elo leaderboard for chess, checkers or Connect Four, as a picture',
        usage: 'games elo [chess|checkers|connect4]',
        examples: ['games elo', 'games elo checkers'],
        slashOptions: [{ name: 'game', type: 'string', description: 'Which game (chess if left empty)', choices: [...RATED].map((value) => ({ name: TITLES[value], value })) }],
        execute: async (ctx) => {
            const raw = slash(ctx) ? (await readCommandOptions(ctx, [{ name: 'game', type: 'string' }])).game : String(ctx.args[0] ?? '').toLowerCase();
            const game = !raw ? 'chess' : [...RATED].find((k) => k === raw || TITLES[k].toLowerCase() === raw || (raw === 'c4' && k === 'connect4') || (raw === 'draughts' && k === 'checkers'));
            if (!game) throw new UsageError('Elo is kept for chess, checkers and Connect Four.', 'Like `,elo chess` or `,elo c4`.');
            if (!slash(ctx)) void ctx.channel?.sendTyping?.().catch(() => undefined);
            const data = await eloBoard(game, { me: ctx.author.id });
            await fillProfiles(ctx.client, data.top);
            const rows = data.top.map((r, i) => ({ rank: i + 1, name: r.name || 'someone', avatar: r.avatar, tag: titleFor(Number(r.rating)), value: String(r.rating), me: r.user_id === ctx.author.id }));
            const you = data.mine ? `Your rating: ${data.mine.rating} (#${data.mine.rank} of ${data.total}, ${data.mine.games} game${data.mine.games === 1 ? '' : 's'})` : `You have no ${TITLES[game]} rating yet: play with ,${game === 'connect4' ? 'c4' : game}`;
            const png = await renderLeaderboard({
                title: `${TITLES[game]} leaderboard`, subtitle: 'Bounty-wide Elo · every server, games against rival included', column: 'Rating',
                rows, footer: you, empty: `Nobody has a ${TITLES[game]} rating yet.`,
            });
            return ctx.say('', { files: [new AttachmentBuilder(png, { name: `${game}-elo.png` })] });
        },
    },
    privacy: {
        name: 'privacy', aliases: ['hideme', 'boardprivacy'], module: 'Fun', dmSafe: true,
        description: "Take yourself off (or put yourself back on) rival's bounty-wide leaderboards and rival.cx",
        usage: 'games privacy [hide|show]',
        slashOptions: [{ name: 'shown', type: 'boolean', description: 'True to be shown on the boards, false to be hidden (switches if left empty)' }],
        execute: async (ctx) => {
            let hidden;
            if (slash(ctx)) { const o = await readCommandOptions(ctx, [{ name: 'shown', type: 'boolean' }]); hidden = o.shown === undefined || o.shown === null ? null : !o.shown; }
            else { const a = String(ctx.args[0] ?? '').toLowerCase(); hidden = ['hide', 'off', 'private', 'remove'].includes(a) ? true : ['show', 'on', 'public', 'add'].includes(a) ? false : null; }
            if (hidden === null) hidden = !(await isHidden(ctx.author.id));
            await setHidden(ctx.author, hidden);
            return ctx.ok(hidden
                ? "You're off every bounty-wide leaderboard (Elo, the meters, rival.cx/leaderboards). Your games and rolls still count; `,games privacy show` puts you back."
                : "You're back on the bounty-wide leaderboards.");
        },
    },
    leaderboard: {
        name: 'leaderboard', aliases: ['arcadetop'], module: 'Fun', description: 'The players with the most wins in one arcade game',
        usage: 'games leaderboard <chess|checkers|connect4|words|holdem|eights|hearts>',
        slashOptions: [{ name: 'game', type: 'string', required: true, description: 'Which game', choices: Object.entries(TITLES).map(([value, name]) => ({ name, value })) }],
        execute: async (ctx) => {
            const raw = slash(ctx) ? (await readCommandOptions(ctx, [{ name: 'game', type: 'string' }])).game : String(ctx.args[0] ?? '').toLowerCase();
            const game = Object.keys(TITLES).find((k) => k === raw || TITLES[k].toLowerCase() === raw || (raw === 'c4' && k === 'connect4') || (raw === 'poker' && k === 'holdem'));
            if (!game) throw new UsageError('Which game?', `One of: ${Object.keys(TITLES).join(', ')}.`);
            const { rows } = await db.execute(sql `select s.user_id, s.wins, s.losses, s.draws, p.name, p.avatar from arcade_stats s
                left join player_profiles p on p.user_id = s.user_id
                where s.scope_id = ${ctx.scopeId} and s.game = ${game} and s.wins > 0 order by s.wins desc, s.losses asc limit 10`);
            await fillProfiles(ctx.client, rows);
            // Here a name is the one this server knows them by.
            for (const r of rows) r.name = ctx.guild?.members?.cache?.get(r.user_id)?.displayName ?? r.name;
            const png = await renderLeaderboard({
                title: `${TITLES[game]} · most wins`, subtitle: ctx.guild ? `In ${ctx.guild.name}` : 'Here', column: 'Wins',
                rows: rows.map((r, i) => ({ rank: i + 1, name: r.name || 'someone', avatar: r.avatar, value: `${r.wins}`, me: r.user_id === ctx.author.id })),
                footer: rows.length ? `Won · lost · drawn: ${rows.slice(0, 3).map((r) => `${r.name || 'someone'} ${r.wins}·${r.losses}·${r.draws}`).join('   ')}` : '',
                empty: 'Nobody has won a game here yet.',
            });
            return ctx.say('', { files: [new AttachmentBuilder(png, { name: `${game}-wins.png` })] });
        },
    },
    forfeit: {
        name: 'forfeit', aliases: ['resign', 'quitgame'], module: 'Fun', dmSafe: true, description: 'Leave the arcade game you are in, wherever its message is',
        execute: async (ctx) => {
            const me = who(ctx);
            const session = active.get(me.id);
            if (!session) throw new UsageError("You aren't in a game.");
            const error = await session.locked(async () => {
                if (session.over || !session.order.includes(me.id)) { active.delete(me.id); return null; }
                try { await session.quit(me.id); return null; }
                catch (err) { return err; } // all-in at the poker table
            });
            if (error) throw new UsageError(error.message);
            return ctx.ok(`You left your ${session.title} game.`);
        },
    },
};
addShortcuts({
    chess: 'games chess', checkers: 'games checkers', draughts: 'games checkers', connect4: 'games connect4', c4: 'games connect4',
    wordtiles: 'games words', holdem: 'games holdem', texasholdem: 'games holdem', eights: 'games eights', crazyeights: 'games eights',
    hearts: 'games hearts', forfeit: 'games forfeit',
    move: 'games move', elo: 'games elo', chesstop: 'games elo chess', chesslb: 'games elo chess', elolb: 'games elo',
});
