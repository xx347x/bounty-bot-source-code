/**
 * Roleplay: hug, kiss, slap and friends, each with an anime GIF under a line of plain text ("mia hugged rin").
 *
 * GIFs come from nekos.best (free, no key). bounty remembers how many times
 * each pair has done each thing ("mia has hugged rin 12 times"), and the
 * person on the receiving end gets a button to return it.
 *
 * Lives under `fun roleplay` for the slash menu, with every action also
 * reachable as a plain prefix command: `,hug @user`.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { isClassic } from '../../core/cardstyle.js';
import { cid } from '../../core/client.js';
import { redis } from '../../core/cache.js';
import { emoji } from '../../core/emoji.js';
import { UsageError } from '../../core/errors.js';
import { logger } from '../../core/logger.js';
import { addShortcuts } from '../../core/registry.js';

/**
 * name → [what they do, past tense, needs a target?, icon]
 * Solo actions (blush, cry, dance…) work with or without someone.
 */
export const ACTIONS = {
    hug: ['hugs', 'hugged', true, 'heart'],
    kiss: ['kisses', 'kissed', true, 'heart'],
    cuddle: ['cuddles', 'cuddled', true, 'heart'],
    pat: ['pats', 'patted', true, 'hello'],
    poke: ['pokes', 'poked', true, 'hello'],
    slap: ['slaps', 'slapped', true, 'hello'],
    punch: ['punches', 'punched', true, 'bolt'],
    bite: ['bites', 'bit', true, 'bolt'],
    kick: ['kicks', 'kicked', true, 'bolt'],
    highfive: ['high-fives', 'high-fived', true, 'hello'],
    handhold: ['holds hands with', 'held hands with', true, 'heart'],
    tickle: ['tickles', 'tickled', true, 'sparkle2'],
    feed: ['feeds', 'fed', true, 'coffee'],
    nom: ['noms on', 'nommed on', true, 'coffee'],
    peck: ['gives a little kiss to', 'pecked', true, 'heart'],
    yeet: ['yeets', 'yeeted', true, 'bolt'],
    stare: ['stares at', 'stared at', true, 'eye'],
    wave: ['waves at', 'waved at', false, 'hello'],
    wink: ['winks at', 'winked at', false, 'sparkle2'],
    blush: ['blushes at', 'blushed at', false, 'heart'],
    cry: ['cries on', 'cried on', false, 'dot'],
    dance: ['dances with', 'danced with', false, 'music2'],
    laugh: ['laughs at', 'laughed at', false, 'sparkle2'],
    pout: ['pouts at', 'pouted at', false, 'dot'],
};
/**
 * Added later (all nekos.best GIF sets). Prefix-only: the slash group already
 * holds Discord's maximum of 25, so these sit after "stats" and the slash
 * builder leaves them out, while ,bonk @someone works as normal.
 */
export const EXTRA_ACTIONS = {
    bonk: ['bonks', 'bonked', true, 'bolt'],
    boop: ['boops', 'booped', true, 'hello'],
    carry: ['carries', 'carried', true, 'heart'],
    kabedon: ['pins against the wall', 'pinned', true, 'heart'],
    handshake: ['shakes hands with', 'shook hands with', true, 'hello'],
    lappillow: ['rests on the lap of', 'rested on', true, 'heart'],
    blowkiss: ['blows a kiss to', 'blew a kiss to', true, 'heart'],
    shoot: ['shoots', 'shot', true, 'bolt'],
    baka: ['calls baka:', 'called baka', true, 'dot'],
    thumbsup: ['gives a thumbs up to', 'gave a thumbs up to', false, 'sparkle2'],
    salute: ['salutes', 'saluted', false, 'hello'],
    clap: ['claps for', 'clapped for', false, 'sparkle2'],
    smile: ['smiles at', 'smiled at', false, 'heart'],
    smug: ['looks smug at', 'looked smug at', false, 'sparkle2'],
    sip: ['sips tea at', 'sipped tea at', false, 'coffee'],
    wag: ['wags at', 'wagged at', false, 'heart'],
    nod: ['nods at', 'nodded at', false, 'hello'],
    nope: ['says nope to', 'said nope to', false, 'dot'],
    shrug: ['shrugs at', 'shrugged at', false, 'dot'],
    facepalm: ['facepalms at', 'facepalmed at', false, 'dot'],
    angry: ['is angry at', 'got angry at', false, 'bolt'],
    shocked: ['is shocked by', 'was shocked by', false, 'bolt'],
    confused: ['is confused by', 'was confused by', false, 'dot'],
    think: ['thinks about', 'thought about', false, 'dot'],
    teehee: ['giggles at', 'giggled at', false, 'sparkle2'],
    bleh: ['sticks their tongue out at', 'stuck their tongue out at', false, 'dot'],
    happy: ['is happy with', 'was happy with', false, 'heart'],
    bored: ['is bored of', 'was bored of', false, 'dot'],
    yawn: ['yawns at', 'yawned at', false, 'dot'],
    sleep: ['falls asleep on', 'fell asleep on', false, 'dot'],
    lurk: ['lurks behind', 'lurked behind', false, 'eye'],
    run: ['runs from', 'ran from', false, 'bolt'],
    nya: ['nyas at', 'nya-ed at', false, 'heart'],
    tableflip: ['flips a table at', 'flipped a table at', false, 'bolt'],
};
/** What a solo action says when nobody is named. */
const ALONE = { wave: 'waves', wink: 'winks', blush: 'blushes', cry: 'cries', dance: 'dances', laugh: 'laughs', pout: 'pouts',
    thumbsup: 'gives a thumbs up', salute: 'salutes', clap: 'claps', smile: 'smiles', smug: 'looks smug', sip: 'sips some tea', wag: 'wags',
    nod: 'nods', nope: 'says nope', shrug: 'shrugs', facepalm: 'facepalms', angry: 'is angry', shocked: 'is shocked', confused: 'is confused',
    think: 'is thinking', teehee: 'giggles', bleh: 'sticks their tongue out', happy: 'is happy', bored: 'is bored', yawn: 'yawns',
    sleep: 'falls asleep', lurk: 'lurks', run: 'runs away', nya: 'nyas', tableflip: 'flips a table' };

async function gif(action) {
    try {
        const r = await fetch(`https://nekos.best/api/v2/${action === 'boop' ? 'poke' : action}`, { signal: AbortSignal.timeout(5000) });
        if (!r.ok)
            return null;
        const data = await r.json();
        const hit = data?.results?.[0];
        return hit?.url ? { url: hit.url, anime: hit.anime_name ?? null } : null;
    }
    catch (err) {
        logger.debug({ err: err?.message, action }, 'roleplay gif fetch failed');
        return null;
    }
}
/** Counts per pair and per person. Best effort: a Redis hiccup never blocks the hug. */
async function count(action, from, to) {
    try {
        const pair = to ? await redis.incr(`bounty:rp:${action}:${from}:${to}`) : null;
        await redis.hincrby(`bounty:rp:stats:${from}`, `${action}:given`, 1);
        if (to)
            await redis.hincrby(`bounty:rp:stats:${to}`, `${action}:got`, 1);
        return pair;
    }
    catch {
        return null;
    }
}
const nameOf = (m) => m?.displayName ?? m?.username ?? m?.user?.username ?? 'someone';

/**
 * One action, the way roleplay bots are known for it (hesis, 2026-11-27: "anime gifs with text above that says
 * 'user hugged user'"): a line of plain text, then the GIF on its own, no card round them. Shared by the command
 * and the "back" button. A server on classic embeds gets the same line with the GIF in a bare embed.
 */
async function perform(client, action, actor, target, guildId = null) {
    const [does, did, , icon] = ACTIONS[action];
    const self = target && target.id === actor.id;
    const [picture, times] = await Promise.all([gif(action), target && !self ? count(action, actor.id, target.id) : count(action, actor.id, null)]);
    const line = !target ? `**${nameOf(actor)}** ${ALONE[action] ?? does}`
        : self ? `**${nameOf(actor)}** ${did} themselves`
            : action === 'baka' ? `**${nameOf(actor)}** called **${nameOf(target)}** a baka`
                : `**${nameOf(actor)}** ${did} **${nameOf(target)}**`;
    const small = [
        times && !self ? `${times === 1 ? 'for the first time' : `that's ${times} times now`}` : null,
        picture?.anime ? `from ${picture.anime}` : null,
    ].filter(Boolean).join(' · ');
    const text = `${line}${small ? `\n-# ${small}` : ''}`;
    // The one on the receiving end can send it right back.
    const rows = target && !self && ACTIONS[action][2]
        ? [new ActionRowBuilder().addComponents(new ButtonBuilder()
                .setCustomId(cid.build('rp', 'back', action, actor.id, target.id))
                .setLabel(`${action[0].toUpperCase()}${action.slice(1)} back`)
                .setEmoji(emoji(icon))
                .setStyle(ButtonStyle.Secondary))]
        : [];
    if (guildId && isClassic(guildId))
        return { content: text, embeds: picture?.url ? [{ image: { url: picture.url } }] : [], components: rows, plain: true };
    if (!picture?.url)
        return { content: text, components: rows, plain: true };
    return {
        flags: MessageFlags.IsComponentsV2,
        components: [
            new TextDisplayBuilder().setContent(text),
            new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(picture.url).setDescription(`${action} GIF`)),
            ...rows,
        ],
    };
}

function actionCommand(action) {
    const [does, , needsTarget] = ACTIONS[action];
    return {
        name: action, module: 'Roleplay', dmSafe: false,
        description: `${does[0].toUpperCase()}${does.slice(1)} someone`,
        usage: `${action} ${needsTarget ? '<user>' : '[user]'}`,
        execute: async (ctx) => {
            const target = ctx.args[0] ? await ctx.resolveMember(0, { required: true }) : null;
            if (!target && needsTarget)
                throw new UsageError(`Mention who to ${action}.`, `Example: ${ctx.guildConfig.prefix}${action} @someone`);
            return ctx.send(await perform(ctx.client, action, ctx.member ?? ctx.author, target, ctx.guild?.id ?? null));
        },
    };
}

const statsCommand = {
    name: 'stats', aliases: ['count', 'counts'], module: 'Roleplay',
    description: 'How many hugs, kisses and slaps you have given and got',
    usage: 'roleplay stats [user]',
    execute: async (ctx) => {
        const member = await ctx.resolveMember(0, { fallbackToAuthor: true, required: false }) ?? ctx.member;
        const raw = await redis.hgetall(`bounty:rp:stats:${member.id}`).catch(() => ({}));
        const rows = Object.keys(ACTIONS).map((a) => [a, Number(raw[`${a}:given`] ?? 0), Number(raw[`${a}:got`] ?? 0)])
            .filter(([, g, r]) => g || r).sort((x, y) => (y[1] + y[2]) - (x[1] + x[2]));
        if (!rows.length)
            return ctx.ok(`**${nameOf(member)}** has not done any roleplay yet. Try \`${ctx.guildConfig.prefix}hug @someone\`.`);
        return ctx.send({
            title: `${nameOf(member)}'s roleplay`,
            thumbnail: member.displayAvatarURL?.({ size: 128 }),
            description: rows.slice(0, 15).map(([a, g, r]) => `${emoji(ACTIONS[a][3])} **${a}** · gave **${g}** · got **${r}**`).join('\n'),
        });
    },
};

/** `fun roleplay …`, slotted into the fun group. */
export const roleplayGroup = {
    name: 'roleplay', aliases: ['rp'], module: 'Roleplay',
    description: 'Hug, kiss, slap, pat and more, with anime GIFs',
    subcommands: Object.fromEntries([...Object.keys(ACTIONS).map(actionCommand), statsCommand].map((c) => [c.name, c])),
};
// The extras join ACTIONS (so buttons, stats and GIFs know them) after the
// slash-visible list is built, and are added to the group after "stats".
Object.assign(ACTIONS, EXTRA_ACTIONS);
for (const a of Object.keys(EXTRA_ACTIONS))
    roleplayGroup.subcommands[a] = { ...actionCommand(a), slash: false };
/** Every action name, for the prefix shortcuts. */
export const ROLEPLAY_SHORTCUTS = Object.fromEntries(Object.keys(ACTIONS).map((a) => [a, `fun roleplay ${a}`]));
addShortcuts(ROLEPLAY_SHORTCUTS);

export function registerRoleplay(client) {
    client.registerComponent({
        namespace: 'rp',
        async execute(interaction, [kind, action, fromId, toId]) {
            if (kind !== 'back' || !interaction.isButton() || !ACTIONS[action])
                return;
            if (interaction.user.id !== toId) {
                await interaction.reply({ content: `Only the person who got ${ACTIONS[action][1]} can send it back.`, flags: MessageFlags.Ephemeral });
                return;
            }
            const guild = interaction.guild;
            const [actor, target] = await Promise.all([guild.members.fetch(toId).catch(() => interaction.user), guild.members.fetch(fromId).catch(() => null)]);
            if (!target) {
                await interaction.reply({ content: 'They are not here any more.', flags: MessageFlags.Ephemeral });
                return;
            }
            // Take the button off the original so it can only be returned once.
            await interaction.update({ components: [] }).catch(() => undefined);
            const body = await perform(client, action, actor, target, guild.id);
            await interaction.followUp({ ...body, allowedMentions: { parse: [] } });
        },
    });
}
