/**
 * ,helper — set up and run the support helper, which is part of bounty itself (no second bot).
 *
 *   ,helper settings          the settings panel: pick the support and suggestion forums (or create
 *                             them), the staff role, features, limits, knowledge and tags
 *   ,helper test <question>   what the assistant would answer, without posting in a forum
 *   ,helper handoff [why]     (inside a support post) hand it to the team now
 *   ,helper handback          (inside a support post) let the assistant answer again
 *   ,helper reset             every helper setting back to default (suggestion numbers are kept)
 *
 * bounty developers only (the bot's owner in the Developer Portal, DEVELOPER_IDS, PREMIUM_ADMIN_IDS).
 * If HELPER_GUILD_ID is set in .env, the helper can only be set up in that server (bounty's own).
 */
import { defineCommand } from '../../../core/command.js';
import { reaction } from '../../../core/emoji.js';
import { AiError, chat } from '../../../core/ai.js';
import { UsageError } from '../../../core/errors.js';
import { getConfig, getThread, resetConfig } from '../store.js';
import { panelMessage } from '../panel.js';
import { answerCard, commandCard, statusCard } from '../cards.js';
import { findCommand, liveStatus } from '../knowledge.js';
import { parseAnswer } from '../engine.js';

const officialOnly = (ctx) => {
    const only = process.env.HELPER_GUILD_ID?.trim();
    if (only && /^\d{17,20}$/.test(only) && ctx.guild?.id !== only)
        throw new UsageError('The helper can only be set up in rival\'s official server.', 'HELPER_GUILD_ID in .env says which server that is.');
};
const engineOf = (ctx) => {
    if (!ctx.client.helper)
        throw new UsageError('The helper did not start. Check the log for "support helper failed to start".');
    return ctx.client.helper;
};
const inSupportPost = async (ctx) => {
    const config = await getConfig(ctx.guild.id);
    const thread = ctx.channel;
    if (!thread?.isThread?.() || !config.supportForums.includes(thread.parentId))
        throw new UsageError('Run this inside a post in one of the support forums.');
    return { thread, config };
};

export const helper = defineCommand({
    name: 'helper',
    aliases: ['supporthelper', 'forumhelper'],
    module: 'Utility',
    developerOnly: true,
    description: 'Set up the support forum assistant and suggestion forums (rival developers only)',
    usage: 'helper <settings|test|handoff|handback|reset>',
    execute: async (ctx) => {
        officialOnly(ctx);
        return ctx.send(panelMessage(ctx.guild, await getConfig(ctx.guild.id)));
    },
    subcommands: {
        settings: {
            name: 'settings', aliases: ['panel', 'setup', 'config'], module: 'Utility', developerOnly: true,
            description: 'Forums, staff role, features, knowledge and tags',
            usage: 'helper settings',
            execute: async (ctx) => {
                officialOnly(ctx);
                return ctx.send(panelMessage(ctx.guild, await getConfig(ctx.guild.id)));
            },
        },
        reset: {
            name: 'reset', module: 'Utility', developerOnly: true,
            description: 'Every helper setting back to default (suggestion numbers are kept)',
            usage: 'helper reset',
            execute: async (ctx) => {
                officialOnly(ctx);
                return ctx.send(panelMessage(ctx.guild, await resetConfig(ctx.guild.id)));
            },
        },
        test: {
            name: 'test', aliases: ['try', 'preview'], module: 'Utility', developerOnly: true,
            description: 'See what the assistant would answer, without posting in a forum',
            usage: 'helper test <question>',
            execute: async (ctx) => {
                officialOnly(ctx);
                const question = ctx.args.join(' ').trim();
                if (!question)
                    throw new UsageError('Give a question someone might post.', 'Example: `,helper test the bot cant dm people on ban`');
                const engine = engineOf(ctx);
                const config = await getConfig(ctx.guild.id);
                const prefix = ctx.guildConfig?.prefix ?? ',';
                const checks = await liveStatus(ctx.client).catch(() => []);
                const system = engine.systemPrompt({ thread: { guild: ctx.guild, name: 'Test' }, config, prefix, question, checks, turns: 1 });
                let parsed;
                try {
                    const { text, model } = await chat({ messages: [{ role: 'user', content: `Post title: Test\n\nPoster: ${question}` }], system, maxTokens: 900, model: config.model || null });
                    parsed = { ...parseAnswer(text), model };
                }
                catch (err) {
                    throw new UsageError(err instanceof AiError ? err.message : 'The AI did not answer.', 'Run `,ai status` to see which AI keys work.');
                }
                if (parsed.escalate || !parsed.reply)
                    return ctx.send({ content: `**Would hand this to the team.**\nWhy: ${parsed.why || '(no reason given)'}\n-# Model: ${parsed.model}`, plain: true });
                await ctx.send(answerCard(parsed.reply, { done: `Preview (${parsed.model}). Nothing was posted to a forum.` }));
                if (parsed.status && config.statusCard && checks.length)
                    await ctx.send(statusCard(engine.botName, checks));
                const command = parsed.command && config.commandCards ? findCommand(ctx.client, parsed.command) : null;
                if (command)
                    await ctx.send(commandCard(command, prefix, config.docsUrl));
                return undefined;
            },
        },
        handoff: {
            name: 'handoff', aliases: ['team', 'staff'], module: 'Utility', developerOnly: true,
            description: 'Hand this support post to the team now',
            usage: 'helper handoff [why]',
            execute: async (ctx) => {
                const { thread, config } = await inSupportPost(ctx);
                const engine = engineOf(ctx);
                await engine.handoff(thread, config, ctx.args.join(' ').trim() || await engine.summarise(thread));
                {
                    const r = reaction('hb_check2');
                    return ctx.message?.react?.(r === '▫️' ? '✅' : r).catch(() => undefined);
                }
            },
        },
        handback: {
            name: 'handback', aliases: ['bot', 'resume'], module: 'Utility', developerOnly: true,
            description: 'Let the assistant answer this support post again',
            usage: 'helper handback',
            execute: async (ctx) => {
                const { thread, config } = await inSupportPost(ctx);
                if ((await getThread(thread.id))?.mode === 'bot')
                    throw new UsageError('The assistant is already answering this post.');
                return engineOf(ctx).handBack(thread, config, ctx.author.id);
            },
        },
    },
});
