/**
 * DnD.
 *
 * Tabletop helpers: dice with keep-highest/lowest, ability-score sets,
 * initiative order, critical-hit effects, tavern names and quick NPCs.
 * Pure JavaScript, node:crypto for the dice. Nothing fetched or stored.
 * Typed-only: the slash list is full.
 */
import { randomInt } from 'node:crypto';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';

const pick = (a) => a[randomInt(a.length)];
const d = (n) => randomInt(n) + 1;
const mod = (s) => Math.floor((s - 10) / 2);
const sgn = (n) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);
const clean = (s) => String(s).replace(/@/g, '@\u200b').slice(0, 40);
const head = (t) => `${emoji('sparkle2_pink')} **${t}**`;

/** 4d6kh3, 2d20kl1, d20+5, 3d8-2. Up to 100 dice of up to 1000 sides. */
function rollExpr(text) {
    const m = /^(\d{0,3})d(\d{1,4})(?:(kh|kl|k)(\d{1,3}))?([+-]\d{1,5})?$/i.exec(text.replace(/\s+/g, ''));
    if (!m)
        throw new UsageError('Give dice like d20, 2d6+3, 4d6kh3 (keep highest 3) or 2d20kl1 (keep lowest 1).');
    const n = m[1] ? Number(m[1]) : 1; const sides = Number(m[2]); const add = m[5] ? Number(m[5]) : 0;
    if (n < 1 || n > 100 || sides < 2)
        throw new UsageError('Use 1 to 100 dice with at least 2 sides.');
    const keep = m[4] ? Number(m[4]) : n; const low = (m[3] ?? '').toLowerCase() === 'kl';
    if (keep < 1 || keep > n)
        throw new UsageError(`You can only keep between 1 and ${n} dice.`);
    const rolls = Array.from({ length: n }, () => d(sides));
    const order = rolls.map((v, i) => [v, i]).sort((a, b) => (low ? a[0] - b[0] : b[0] - a[0]));
    const kept = new Set(order.slice(0, keep).map((x) => x[1]));
    const total = rolls.filter((_, i) => kept.has(i)).reduce((a, b) => a + b, 0) + add;
    return { rolls, kept, total, add, n, sides, keep, label: `${n === 1 ? '' : n}d${sides}${m[3] ? `${m[3].toLowerCase()}${keep}` : ''}${add ? sgn(add) : ''}` };
}
const showRolls = (r) => r.rolls.map((v, i) => (r.kept.has(i) ? `${v}` : `~~${v}~~`)).join(', ');

const S = {};
const def = (name, aliases, description, usage, example, fn) => {
    S[name] = { name, aliases, module: 'Lookups', description, usage: `dnd ${usage}`, examples: [`dnd ${example}`], execute: async (ctx) => ctx.reply(String(fn(ctx.args.filter((x) => x !== ''), ctx))) };
};

def('roll', ['dice', 'r'], 'Roll dice like 4d6kh3 or 2d20kl1+5', 'roll <dice> [more dice]', 'roll 2d20kl1+5', (a) => {
    if (!a.length)
        throw new UsageError('Usage: dnd roll <dice>, like d20, 2d6+3 or 4d6kh3');
    if (a.length > 6)
        throw new UsageError('Roll up to 6 sets of dice at once.');
    const lines = a.map((x) => { const r = rollExpr(x); return `**${r.label}** → ${r.n > 1 || r.keep !== r.n ? `[${showRolls(r)}]${r.add ? ` ${sgn(r.add)}` : ''} = ` : r.add ? `${r.rolls[0]} ${sgn(r.add)} = ` : ''}**${r.total}**${r.n === 1 && r.sides === 20 ? (r.rolls[0] === 20 ? ' (natural 20!)' : r.rolls[0] === 1 ? ' (natural 1)' : '') : ''}`; });
    return `${head('Dice')}\n${lines.join('\n')}`;
});
def('stats', ['abilities', 'abilityscores'], 'Roll a full set of ability scores (4d6, drop lowest)', 'stats', 'stats', () => {
    const names = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA']; const rows = names.map((n) => { const r = rollExpr('4d6kh3'); return { n, r, v: r.total }; });
    const sum = rows.reduce((x, y) => x + y.v, 0); const mods = rows.reduce((x, y) => x + mod(y.v), 0);
    return `${head('Ability scores (4d6, drop the lowest)')}\n\`\`\`\n${rows.map((x) => `${x.n}  ${String(x.v).padStart(2)}  (${sgn(mod(x.v))})   dice ${x.r.rolls.join(' ')}`).join('\n')}\n\`\`\`\nTotal **${sum}**, modifiers add up to **${sgn(mods)}**${sum < 70 || mods < 0 ? '. A low set: many tables allow a reroll.' : ''}`;
});
def('initiative', ['init'], 'Roll and sort initiative for a list of names', 'initiative <name[+mod]> <name[+mod]> …', 'initiative Aria+3 Goblin+2 Orc', (a) => {
    if (a.length < 2)
        throw new UsageError('Give at least two names, optionally with a modifier: dnd initiative Aria+3 Goblin+2 Orc-1');
    if (a.length > 20)
        throw new UsageError('That is more than 20 combatants.');
    const list = a.map((x) => { const m = /^(.*?)([+-]\d{1,2})?$/.exec(x); const name = clean(m[1] || 'unnamed'); const bonus = m[2] ? Number(m[2]) : 0; const r = d(20); return { name, bonus, r, t: r + bonus }; });
    list.sort((x, y) => y.t - x.t || y.bonus - x.bonus || y.r - x.r);
    return `${head('Initiative order')}\n${list.map((x, i) => `${i + 1}. **${x.name}** ${x.t} (d20 ${x.r}${x.bonus ? ` ${sgn(x.bonus)}` : ''})`).join('\n')}\n-# Ties are broken by the higher modifier, then the higher roll.`;
});
const CRITS = ['Maximum damage, then roll as normal and add it.', 'Double all the damage dice, and the target is knocked prone.', 'The blow staggers the target: it has disadvantage on its next attack.', 'A deep wound: the target takes 1d6 bleeding damage at the start of each turn until healed.', 'The attack knocks the target’s weapon from its hand.', 'Your next attack before the end of your next turn has advantage.', 'Roll the damage dice twice, take the higher, then double it.', 'The target is stunned until the end of its next turn.', 'A glancing, showy strike: double damage and every ally within 30 feet gains inspiration.', 'The target’s armour is cracked: its AC drops by 1 until it gets a long rest.', 'The strike pushes the target 10 feet and it must pass a Strength save or fall prone.', 'Double damage, and you may make one more attack as a free action.'];
def('crit', ['critical', 'crithit'], 'A random critical-hit effect', 'crit', 'crit', () => `${head('Critical hit')}\n${pick(CRITS)}\n-# Optional table for the Dungeon Master. Check it suits your game.`);
const TA = ['Gilded', 'Sleeping', 'Drunken', 'Rusty', 'Laughing', 'Wandering', 'Broken', 'Silver', 'Crooked', 'Merry', 'Hungry', 'Golden', 'Weary', 'Prancing', 'Black', 'Singing', 'Smoky', 'Lucky', 'Hollow', 'Red'];
const TB = ['Dragon', 'Goblet', 'Anvil', 'Stag', 'Lantern', 'Griffin', 'Barrel', 'Raven', 'Crown', 'Toad', 'Boar', 'Wagon', 'Tankard', 'Owl', 'Fox', 'Cauldron', 'Horseshoe', 'Wyvern', 'Kettle', 'Lamb'];
def('tavern', ['inn', 'pub'], 'A random tavern name with a quirk', 'tavern', 'tavern', () => `${head(`The ${pick(TA)} ${pick(TB)}`)}\nKnown for: ${pick(['its stew, which is never quite the same twice', 'a bard who only knows one song', 'a one-eyed cat that collects the coins', 'a back room where no-one admits to going', 'beer brewed in a dragon-scale cauldron', 'a notice board covered in odd jobs', 'a dice game nobody has ever won', 'a landlord who knows everyone’s secrets'])}.\nHappening tonight: ${pick(['a card game is getting heated', 'a stranger is paying for everyone’s drinks', 'a fight is about to break out', 'someone is selling a map, no questions asked', 'a travelling storyteller has a crowd', 'the cellar door is open and nobody’s watching it'])}.`);
const FIRST = ['Bram', 'Elowen', 'Garrick', 'Isolde', 'Torvin', 'Mira', 'Dunstan', 'Sable', 'Orla', 'Fenwick', 'Kestrel', 'Maeve', 'Hob', 'Lysa', 'Perrin', 'Tamsin', 'Wick', 'Yara', 'Corwin', 'Nell'];
const LAST = ['Ashdown', 'Brightwater', 'Coldbrook', 'Dunmere', 'Fairweather', 'Greyholt', 'Hollowell', 'Ironside', 'Longstride', 'Marlowe', 'Nightingale', 'Oakenshield', 'Pennywhistle', 'Quillfeather', 'Redmayne', 'Stonebridge', 'Thistlewood', 'Underhill', 'Whitlock', 'Yarrow'];
def('npc', ['character', 'randomnpc'], 'A quick NPC with a quirk', 'npc', 'npc', () => `${head(`${pick(FIRST)} ${pick(LAST)}`)}\n${pick(['Human', 'Elf', 'Dwarf', 'Halfling', 'Gnome', 'Half-orc', 'Tiefling', 'Dragonborn'])} ${pick(['blacksmith', 'merchant', 'guard', 'priest', 'farmer', 'scholar', 'thief', 'innkeeper', 'sailor', 'herbalist'])}, ${pick(['young', 'middle-aged', 'old', 'ageless-looking'])}\nLooks: ${pick(['a missing front tooth', 'ink-stained fingers', 'an enormous hat', 'a scar through one eyebrow', 'bright mismatched boots', 'a nervous twitch'])}\nQuirk: ${pick(['hums constantly', 'never gives a straight answer', 'collects odd buttons', 'is terrified of birds', 'talks to their dog as if it were a person', 'tells everyone about their cousin the knight'])}\nWants: ${pick(['to pay off a debt', 'to find a missing sibling', 'a quiet life', 'revenge on a rival', 'to be famous', 'to hide a secret'])}`);

export const dnd = defineCommand({
    name: 'dnd',
    aliases: ['dungeons'],
    module: 'Lookups',
    description: 'Tabletop helpers: dice, ability scores, initiative, crits, taverns and NPCs',
    cooldown: { uses: 10, windowMs: 20_000, scope: 'user' },
    subcommands: S,
});
