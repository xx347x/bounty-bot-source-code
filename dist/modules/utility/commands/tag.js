/**
 * ,tag: save text once, post it any time.
 *
 *   ,tag create rules Read #rules before posting.     (Manage Messages)
 *   ,rules        or  ,tag rules                       (anyone)
 *   ,tag edit / rename / delete / list / info / raw
 *
 * Tags can use {user} {username} {server} {channel} {args} {badge:name}. See ../tags.js.
 */
import { PermissionFlagsBits } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UsageError } from '../../../core/errors.js';
import { ts } from '../../../core/branding.js';
import { db, schema } from '../../../db/index.js';
import { MAX_TAGS, NAME, countUse, fillTag, findTag, forgetNames, tagKey, tagMessage, tagsOf } from '../tags.js';

const T = schema.tags;
const manage = [PermissionFlagsBits.ManageMessages];

async function mustFind(ctx, name) {
    if (!name)
        throw new UsageError('Name a tag.', `\`${ctx.guildConfig.prefix}tag list\` shows them.`);
    const tag = await findTag(ctx.guild.id, name);
    if (!tag)
        throw new NotFoundError(`There is no tag called \`${tagKey(name).slice(0, 32)}\`.`, `\`${ctx.guildConfig.prefix}tag list\` shows them.`);
    return tag;
}
/** A name for a new tag: short, plain, and not already a bounty command (or `,name` would never reach it). */
function checkName(ctx, raw) {
    const name = tagKey(raw);
    if (!NAME.test(name))
        throw new UsageError('A tag name is up to 32 letters, numbers, - or _, with no spaces.');
    if (SUBCOMMANDS.has(name) || ctx.client.commands.resolve(name))
        throw new UsageError(`\`${ctx.guildConfig.prefix}${name}\` is already a rival command. Pick another name.`);
    return name;
}
async function post(ctx, name, args) {
    const tag = await mustFind(ctx, name);
    await ctx.send(tagMessage(fillTag(tag.content, { user: ctx.author, guild: ctx.guild, channel: ctx.channel, args })));
    void countUse(tag.id);
}

const create = {
    name: 'create', aliases: ['add', 'new', 'make'], module: 'Utility', userPermissions: manage,
    description: 'Save a tag: text anyone can post with ,name',
    usage: 'tag create <name> <text>',
    optionHints: { name: 'One word, like rules', text: 'What it posts. {user} {server} {channel} {args} {badge:nitro} work' },
    examples: ['tag create rules Read #rules before posting, {user}.'],
    execute: async (ctx) => {
        const name = checkName(ctx, ctx.args[0]);
        const content = ctx.rest(1);
        if (!content)
            throw new UsageError('Give the text the tag should post.');
        if (content.length > 2000)
            throw new UsageError('A tag is at most 2000 characters, the most one message can hold.');
        const existing = await tagsOf(ctx.guild.id);
        const { limit, LIMITS } = await import('../../../core/premium.js');
        const most = await limit(ctx.guild.id, 'tags');
        if (existing.length >= most)
            throw new UsageError(`This server has ${most} tags, the most it can have.`, most < LIMITS.tags.premium
                ? `Delete one first, or keep up to ${LIMITS.tags.premium} with Premium (\`/premium buy\`).`
                : 'Delete one first.');
        const [made] = await db.insert(T).values({ guildId: ctx.guild.id, name, content, ownerId: ctx.author.id })
            .onConflictDoNothing().returning({ id: T.id });
        if (!made)
            throw new UsageError(`There is already a tag called \`${name}\`. Use \`${ctx.guildConfig.prefix}tag edit ${name}\` to change it.`);
        forgetNames(ctx.guild.id);
        return ctx.ok(`Saved. Anyone can post it with \`${ctx.guildConfig.prefix}${name}\`.`);
    },
};

const edit = {
    name: 'edit', aliases: ['update', 'set'], module: 'Utility', userPermissions: manage,
    description: 'Change what a tag says',
    usage: 'tag edit <name> <text>',
    optionHints: { text: 'What it should post now' },
    examples: ['tag edit rules Read #rules and #faq before posting.'],
    execute: async (ctx) => {
        const tag = await mustFind(ctx, ctx.args[0]);
        const content = ctx.rest(1);
        if (!content || content.length > 2000)
            throw new UsageError('Give the new text, up to 2000 characters.');
        await db.update(T).set({ content, updatedAt: new Date() }).where(eq(T.id, tag.id));
        return ctx.ok(`Updated \`${tag.name}\`.`);
    },
};

const rename = {
    name: 'rename', aliases: ['move'], module: 'Utility', userPermissions: manage,
    description: 'Give a tag a new name',
    usage: 'tag rename <name> <new name>',
    optionHints: { new_name: 'One word' },
    examples: ['tag rename rules serverrules'],
    execute: async (ctx) => {
        const tag = await mustFind(ctx, ctx.args[0]);
        const name = checkName(ctx, ctx.args[1]);
        if (await findTag(ctx.guild.id, name))
            throw new UsageError(`There is already a tag called \`${name}\`.`);
        await db.update(T).set({ name, updatedAt: new Date() }).where(eq(T.id, tag.id));
        forgetNames(ctx.guild.id);
        return ctx.ok(`Renamed \`${tag.name}\` to \`${name}\`.`);
    },
};

const remove = {
    name: 'delete', aliases: ['remove', 'del'], module: 'Utility', userPermissions: manage,
    description: 'Delete a tag',
    usage: 'tag delete <name>',
    examples: ['tag delete rules'],
    execute: async (ctx) => {
        const tag = await mustFind(ctx, ctx.args[0]);
        await db.delete(T).where(and(eq(T.id, tag.id), eq(T.guildId, ctx.guild.id)));
        forgetNames(ctx.guild.id);
        return ctx.ok(`Deleted \`${tag.name}\`.`);
    },
};

const list = {
    name: 'list', aliases: ['all', 'ls'], module: 'Utility',
    description: 'Every tag in this server',
    usage: 'tag list [search]',
    examples: ['tag list', 'tag list rule'],
    execute: async (ctx) => {
        const search = tagKey(ctx.args[0] ?? '');
        const rows = (await tagsOf(ctx.guild.id)).filter((t) => !search || t.name.includes(search));
        if (!rows.length) {
            return ctx.send({
                description: search ? `No tags match \`${search.slice(0, 32)}\`.` : `No tags yet. Staff can save one with \`${ctx.guildConfig.prefix}tag create name text\`.`,
                timestamp: false,
            });
        }
        return ctx.send({
            title: search ? `Tags matching "${search}"` : 'Tags',
            description: rows.map((t) => `\`${ctx.guildConfig.prefix}${t.name}\``).join(' ').slice(0, 3800),
            footer: `${rows.length} tag${rows.length === 1 ? '' : 's'} · post one by typing its name`,
            timestamp: false,
        });
    },
};

const info = {
    name: 'info', aliases: ['about', 'who'], module: 'Utility',
    description: 'Who made a tag, and how often it is used',
    usage: 'tag info <name>',
    examples: ['tag info rules'],
    execute: async (ctx) => {
        const tag = await mustFind(ctx, ctx.args[0]);
        return ctx.send({
            title: `${ctx.guildConfig.prefix}${tag.name}`,
            fields: [
                { name: 'Made by', value: `<@${tag.ownerId}>`, inline: true },
                { name: 'Used', value: `${tag.uses.toLocaleString('en-GB')} time${tag.uses === 1 ? '' : 's'}`, inline: true },
                { name: 'Made', value: ts(tag.createdAt, 'R'), inline: true },
                ...(tag.updatedAt - tag.createdAt > 60_000 ? [{ name: 'Last changed', value: ts(tag.updatedAt, 'R'), inline: true }] : []),
                { name: 'Length', value: `${tag.content.length} characters`, inline: true },
            ],
            timestamp: false,
        });
    },
};

const raw = {
    name: 'raw', aliases: ['source', 'text'], module: 'Utility',
    description: 'A tag\'s text as written, to copy or fix',
    usage: 'tag raw <name>',
    examples: ['tag raw rules'],
    execute: async (ctx) => {
        const tag = await mustFind(ctx, ctx.args[0]);
        return ctx.send({ title: tag.name, description: `\`\`\`\n${tag.content.replace(/```/g, '`​``').slice(0, 3800)}\n\`\`\``, timestamp: false });
    },
};

const children = [create, edit, rename, remove, list, info, raw];
/** Words that are the tag command's own, so no tag may take them. */
const SUBCOMMANDS = new Set(children.flatMap((c) => [c.name, ...(c.aliases ?? [])]));

export const tag = defineCommand({
    name: 'tag',
    aliases: ['tags'],
    module: 'Utility',
    description: 'Saved text anyone can post: ,tag name, or just ,name',
    usage: 'tag <name>',
    examples: ['tag rules', 'tag list'],
    cooldown: { uses: 5, windowMs: 10_000 },
    execute: async (ctx) => (ctx.args.length ? post(ctx, ctx.args[0], ctx.rest(1)) : list.execute(ctx)),
    subcommands: Object.fromEntries(children.map((c) => [c.name, c])),
});
