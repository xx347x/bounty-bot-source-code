/**
 * `/ai character`: the commands for AI characters. What a character is, when it answers and the rules it
 * keeps are in ./characters.js; this file is only the typed and slash ways in. It sits beside the engine and
 * not in commands/, because every command exported from a commands/ folder is loaded as a top-level command,
 * and bounty has none of those to spare (Discord allows 100).
 *
 *   ,ai character                                   the card: every character, with buttons for everything
 *   ,ai character create <name> | <personality>     (attach a picture, or add it later)
 *   ,ai character edit <name> | <new personality>
 *   ,ai character picture <name> [link]             (or attach the picture; nothing = remove it)
 *   ,ai character channel <name> <#channel>         adds the channel, or removes it if it is already there
 *   ,ai character on <name>   /   off <name>
 *   ,ai character delete <name>
 *
 * A name with spaces works as typed: the longest character name the words start with is the one meant.
 */
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { NotFoundError, UsageError } from '../../core/errors.js';
import { addShortcuts } from '../../core/registry.js';
import { readCommandOptions } from '../../core/options.js';
import { emoji } from '../../core/emoji.js';
import { MAX_CHANNELS, NAME_MAX, PERSONA_MAX, channelNote, characterPanel, charactersOf, deleteCharacter, listPanel, makeAvatar, makeCharacter, reworkCharacter, setChannels, setEnabled, setPicture, } from './characters.js';

const STAFF = [PermissionFlagsBits.ManageGuild];
const p = (ctx) => ctx.guildConfig.prefix;

/** The character the words start with, and the words after its name. */
async function take(ctx, words = ctx.args) {
    const list = await charactersOf(ctx.guild.id, { fresh: true });
    if (!list.length)
        throw new NotFoundError('This server has no AI characters yet.', `Make one with \`${p(ctx)}ai character create\`, or open the card: \`${p(ctx)}ai character\`.`);
    if (!words.length)
        throw new UsageError('Say which character.', `Here: ${list.map((c) => `**${c.name}**`).join(', ')}.`);
    const line = words.join(' ');
    const found = list
        .filter((c) => line.toLowerCase() === c.name.toLowerCase() || line.toLowerCase().startsWith(`${c.name.toLowerCase()} `))
        .sort((a, b) => b.name.length - a.name.length)[0];
    if (!found)
        throw new NotFoundError(`No character here is called \`${words[0].slice(0, 40)}\`.`, `Here: ${list.map((c) => `**${c.name}**`).join(', ')}.`);
    return { c: found, rest: line.slice(found.name.length).trim() };
}
/** `name | text`, `"two words" text`, or `name text`. */
function nameAndText(raw) {
    const bar = raw.indexOf('|');
    if (bar > 0)
        return [raw.slice(0, bar).trim(), raw.slice(bar + 1).trim()];
    const quoted = /^"([^"]+)"\s*([\s\S]*)$/.exec(raw);
    if (quoted)
        return [quoted[1].trim(), quoted[2].trim()];
    const space = raw.search(/\s/);
    return space < 0 ? [raw, ''] : [raw.slice(0, space), raw.slice(space + 1).trim()];
}
function channelFrom(ctx, raw) {
    const id = /^<#(\d{17,20})>$/.exec(raw)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
    const name = raw.replace(/^#/, '').toLowerCase();
    const channel = id ? ctx.guild.channels.cache.get(id) : ctx.guild.channels.cache.find((ch) => ch.name === name && (ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement));
    if (!channel)
        throw new UsageError('Mention a text channel.', `Example: \`${p(ctx)}ai character channel Vex #general\``);
    return channel;
}
const show = async (ctx, id, note) => ctx.send(await characterPanel(ctx.client, ctx.guild, ctx.author.id, id, note));

const CREATE = [
    { name: 'name', description: 'What it is called, 2 to 32 characters', type: 'string', required: true, maxLength: NAME_MAX, minLength: 2 },
    { name: 'personality', description: 'Who it is and how it talks, in a sentence or two', type: 'string', required: true, maxLength: PERSONA_MAX },
    { name: 'picture', description: 'Its picture (optional)', type: 'attachment' },
];
const EDIT = [
    { name: 'name', description: 'The character to change', type: 'string', required: true, maxLength: NAME_MAX },
    { name: 'personality', description: 'Its new personality', type: 'string', required: true, maxLength: PERSONA_MAX },
];
const PICTURE = [
    { name: 'name', description: 'The character', type: 'string', required: true, maxLength: NAME_MAX },
    { name: 'picture', description: 'The new picture', type: 'attachment' },
    { name: 'link', description: 'Or a link to it. Leave both empty to remove the picture', type: 'string', maxLength: 400 },
];
const CHANNEL = [
    { name: 'name', description: 'The character', type: 'string', required: true, maxLength: NAME_MAX },
    { name: 'channel', description: 'Where it should talk (pick it again to take it out)', type: 'channel', required: true, channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement] },
];

export const aiCharacterCommand = {
    name: 'character', aliases: ['characters', 'char', 'chatbot', 'persona'], module: 'Utility', dmSafe: false,
    description: 'AI characters: named personalities that chat in the channels you pick',
    usage: 'ai character',
    slashRunName: 'panel',
    userPermissions: STAFF,
    execute: async (ctx) => ctx.send(await listPanel(ctx.client, ctx.guild, ctx.author.id)),
    subcommands: {
        create: {
            name: 'create', aliases: ['new', 'add', 'make'], module: 'Utility',
            description: 'Make an AI character: a name, a personality and, if you like, a picture',
            usage: 'ai character create <name> | <personality>',
            examples: ['ai character create Captain Vex | a dramatic space pirate who narrates everything like a ship\'s log'],
            slashOptions: CREATE,
            cooldown: { uses: 3, windowMs: 60_000 },
            userPermissions: STAFF,
            execute: async (ctx) => {
                let name, persona;
                if (ctx.isSlash) {
                    const o = await readCommandOptions(ctx, CREATE);
                    [name, persona] = [o.name, o.personality];
                }
                else
                    [name, persona] = nameAndText(ctx.rest());
                if (!name || !persona)
                    throw new UsageError('Give a name and a personality.', `Example: \`${p(ctx)}ai character create Captain Vex | a dramatic space pirate who narrates everything like a ship's log\``);
                const made = await makeCharacter(ctx.guild, { name, persona, pictureUrl: ctx.attachment('picture')?.url ?? null, by: ctx.author.id });
                return show(ctx, made.id, `${emoji('check2')} Made. Pick where ${made.name} talks in the menu below.`);
            },
        },
        edit: {
            name: 'edit', aliases: ['personality', 'describe', 'rewrite'], module: 'Utility',
            description: 'Change a character\'s personality',
            usage: 'ai character edit <name> | <new personality>',
            slashOptions: EDIT,
            cooldown: { uses: 4, windowMs: 60_000 },
            userPermissions: STAFF,
            execute: async (ctx) => {
                let c, persona;
                if (ctx.isSlash) {
                    const o = await readCommandOptions(ctx, EDIT);
                    ({ c } = await take(ctx, String(o.name ?? '').split(/\s+/).filter(Boolean)));
                    persona = o.personality;
                }
                else {
                    const found = await take(ctx);
                    c = found.c;
                    persona = found.rest.replace(/^\|\s*/, '');
                }
                if (!persona)
                    throw new UsageError('Give the new personality.', `Example: \`${p(ctx)}ai character edit ${c.name} | grumpy but secretly kind\``);
                await reworkCharacter(ctx.client, ctx.guild, c, { persona });
                return show(ctx, c.id, `${emoji('check2')} Saved.`);
            },
        },
        picture: {
            name: 'picture', aliases: ['avatar', 'pfp', 'pic', 'image'], module: 'Utility',
            description: 'Give a character a picture (attach it or paste a link), or remove it',
            usage: 'ai character picture <name> [link]',
            slashOptions: PICTURE,
            cooldown: { uses: 4, windowMs: 60_000 },
            userPermissions: STAFF,
            execute: async (ctx) => {
                let c, link;
                if (ctx.isSlash) {
                    const o = await readCommandOptions(ctx, PICTURE);
                    ({ c } = await take(ctx, String(o.name ?? '').split(/\s+/).filter(Boolean)));
                    link = o.picture?.url ?? o.link ?? '';
                }
                else {
                    const found = await take(ctx);
                    c = found.c;
                    link = ctx.attachment('picture')?.url ?? found.rest.replace(/^<|>$/g, '');
                }
                await setPicture(ctx.client, c, link ? await makeAvatar(link) : null);
                return show(ctx, c.id, link ? `${emoji('check2')} New picture.` : 'Picture removed.');
            },
        },
        channel: {
            name: 'channel', aliases: ['channels', 'in', 'where'], module: 'Utility',
            description: `Add a channel a character talks in (up to ${MAX_CHANNELS}), or take one out`,
            usage: 'ai character channel <name> <#channel>',
            slashOptions: CHANNEL,
            userPermissions: STAFF,
            execute: async (ctx) => {
                let c, channel;
                if (ctx.isSlash) {
                    const o = await readCommandOptions(ctx, CHANNEL);
                    ({ c } = await take(ctx, String(o.name ?? '').split(/\s+/).filter(Boolean)));
                    channel = ctx.guild.channels.cache.get(o.channel?.id);
                    if (!channel)
                        throw new UsageError('Pick a text channel.');
                }
                else {
                    const found = await take(ctx);
                    c = found.c;
                    // "add" and "remove" are fine to type, but the channel alone already says it.
                    channel = channelFrom(ctx, found.rest.replace(/^(add|remove)\s+/i, ''));
                }
                // Channels that were deleted since drop out here.
                const has = Object.keys(c.channels ?? {}).filter((id) => ctx.guild.channels.cache.has(id));
                const wanted = has.includes(channel.id) ? has.filter((id) => id !== channel.id) : [...has, channel.id];
                const res = await setChannels(ctx.client, ctx.guild, c, wanted, ctx.author.tag);
                return show(ctx, c.id, channelNote(res));
            },
        },
        on: {
            name: 'on', aliases: ['enable', 'start', 'wake'], module: 'Utility',
            description: 'Switch a character on',
            usage: 'ai character on <name>',
            userPermissions: STAFF,
            execute: async (ctx) => {
                const { c } = await take(ctx);
                await setEnabled(c, true);
                return show(ctx, c.id, `${emoji('check2')} ${c.name} is on.`);
            },
        },
        off: {
            name: 'off', aliases: ['disable', 'stop', 'mute'], module: 'Utility',
            description: 'Switch a character off: it stays quiet until you switch it on again',
            usage: 'ai character off <name>',
            userPermissions: STAFF,
            execute: async (ctx) => {
                const { c } = await take(ctx);
                await setEnabled(c, false);
                return show(ctx, c.id, `${c.name} is off and stays quiet.`);
            },
        },
        delete: {
            name: 'delete', aliases: ['remove', 'del'], module: 'Utility',
            description: 'Delete a character and the webhooks rival made for it',
            usage: 'ai character delete <name>',
            userPermissions: STAFF,
            execute: async (ctx) => {
                const { c } = await take(ctx);
                await deleteCharacter(ctx.client, c);
                return ctx.send(await listPanel(ctx.client, ctx.guild, ctx.author.id, `${emoji('check2')} ${c.name} is deleted.`));
            },
        },
    },
};

// `,chatbot` is what people who have used this elsewhere will type first.
addShortcuts({ chatbot: 'ai character', characters: 'ai character', aicharacter: 'ai character', aicharacters: 'ai character', aichar: 'ai character' });
