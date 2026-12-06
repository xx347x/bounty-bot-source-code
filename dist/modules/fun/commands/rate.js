/**
 * Rate: fun meters. `,rate cool @someone` gives a percentage and a bar.
 *
 * The number is fixed per person, meter and day (a hash, not Math.random), so asking twice gives the same
 * answer and there is no rerolling until tomorrow. Nothing here is about who someone is: only silly traits.
 */
import { createHash } from 'node:crypto';
import { defineCommand } from '../../../core/command.js';

const METERS = [
    ['cool', 'How cool someone is', '😎'], ['smart', 'Brain power', '🧠'], ['funny', 'How funny they are', '😂'],
    ['sus', 'How sus they are today', '📮'], ['simp', 'Simp level', '💘'], ['nerd', 'Nerd level', '🤓'],
    ['gamer', 'Gamer level', '🎮'], ['chad', 'Chad energy', '🗿'], ['clown', 'Clown level', '🤡'],
    ['lucky', 'How lucky they are today', '🍀'], ['rizz', 'Rizz level', '😏'], ['drip', 'How much drip', '💧'],
    ['aura', 'Aura points', '✨'], ['npc', 'How NPC they are acting', '🤖'], ['main', 'Main character energy', '🎬'],
    ['sleepy', 'How sleepy they are', '😴'], ['hungry', 'How hungry they are', '🍔'], ['chaos', 'Chaos level', '🌪️'],
    ['wholesome', 'How wholesome they are', '🥰'], ['toxic', 'How toxic (in game) they are', '☢️'], ['brave', 'Courage level', '🦁'],
    ['lazy', 'How lazy they are today', '🦥'], ['crazy', 'How unhinged they are today', '🌀'], ['villain', 'Villain arc progress', '😈'],
    ['hero', 'Hero energy', '🦸'], ['goofy', 'How goofy they are', '🥴'], ['based', 'How based they are', '🗣️'],
    ['cringe', 'Cringe level', '😬'], ['vibe', 'Vibe check', '🎶'], ['skill', 'Skill issue level', '📉'],
    ['luck', 'Gambling luck today', '🎰'], ['pookie', 'Pookie level', '🎀'],
];
const VERDICT = [[95, 'off the charts'], [80, 'very'], [60, 'pretty'], [40, 'kind of'], [20, 'a little'], [0, 'barely']];

function score(meter, userId) {
    const day = new Date().toISOString().slice(0, 10);
    return createHash('sha256').update(`${meter}:${userId}:${day}`).digest().readUInt16BE(0) % 101;
}

const subcommands = Object.fromEntries(METERS.map(([name, description, icon]) => [name, {
    name, module: 'Fun', dmSafe: true, description: `${description} (fixed for the day)`,
    usage: `rate ${name} [user]`,
    examples: [`rate ${name} @someone`],
    execute: async (ctx) => {
        const user = await ctx.resolveUser(0, { fallbackToAuthor: true });
        const n = score(name, user.id);
        const word = VERDICT.find(([min]) => n >= min)[1];
        return ctx.say(`${icon} **${user.globalName ?? user.username}** is **${n}%** ${name} (${word})`);
    },
}]));

export const rate = defineCommand({
    name: 'rate',
    aliases: ['meter', 'howmuch'],
    module: 'Fun',
    dmSafe: true,
    description: 'Fun meters: cool, smart, sus, rizz, aura and more',
    cooldown: { uses: 8, windowMs: 20_000, scope: 'user' },
    subcommands,
});
