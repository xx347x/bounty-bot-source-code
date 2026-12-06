/**
 * /helper on the helper bot. bounty developers only (the bot's owner from the
 * Developer Portal, DEVELOPER_IDS, PREMIUM_ADMIN_IDS); everyone else is turned away.
 * Discord shows it to members with Manage Server by default; a server can change that
 * in Server Settings → Integrations.
 */
import { MessageFlags } from 'discord.js';
import { AiError, chat } from '../../core/ai.js';
import { getGuildConfig } from '../../db/index.js';
import { getConfig, getThread, resetConfig } from './store.js';
import { isHelperDeveloper, panelMessage } from './panel.js';
import { answerCard, commandCard, statusCard } from './cards.js';
import { findCommand, liveStatus } from './knowledge.js';
import { parseAnswer } from './engine.js';

const SUB = 1;
const STRING = 3;
export const SLASH_COMMANDS = [{
    name: 'helper',
    description: 'Set up and run the support helper (rival developers only)',
    default_member_permissions: '32', // Manage Server
    contexts: [0],
    options: [
        { type: SUB, name: 'settings', description: 'Forums, staff role, features, knowledge and tags (only you see it)' },
        { type: SUB, name: 'test', description: 'See what the assistant would answer, without posting anywhere',
            options: [{ type: STRING, name: 'question', description: 'A question someone might post', required: true, max_length: 1500 }] },
        { type: SUB, name: 'handoff', description: 'Hand this post to the team now',
            options: [{ type: STRING, name: 'why', description: 'What staff should know (blank = AI summary)', required: false, max_length: 600 }] },
        { type: SUB, name: 'handback', description: 'Let the assistant answer this post again' },
        { type: SUB, name: 'reset', description: 'Every helper setting back to default (suggestion numbers are kept)' },
    ],
}];

const hidden = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, plain: true });
const ephemeralV2 = (body) => ({ ...body, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });

export async function handleSlash(interaction, { bounty, engine }) {
    if (interaction.commandName !== 'helper')
        return undefined;
    if (!(await isHelperDeveloper(bounty, interaction.user.id)))
        return hidden(interaction, 'Only the rival team can use /helper.');
    if (!interaction.guild)
        return hidden(interaction, 'Run this in a server.');
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    switch (sub) {
        case 'settings':
            return interaction.reply(ephemeralV2(panelMessage(guild, await getConfig(guild.id))));
        case 'reset':
            return interaction.reply(ephemeralV2(panelMessage(guild, await resetConfig(guild.id))));
        case 'test':
            return test(interaction, engine, bounty);
        case 'handoff':
        case 'handback': {
            const thread = interaction.channel;
            const config = await getConfig(guild.id);
            if (!thread?.isThread?.() || !config.supportForums.includes(thread.parentId))
                return hidden(interaction, 'Run this inside a post in one of the support forums.');
            if (sub === 'handback') {
                if ((await getThread(thread.id))?.mode === 'bot')
                    return hidden(interaction, 'The assistant is already answering this post.');
                await hidden(interaction, 'Handed back to the assistant.');
                return engine.handBack(thread, config, interaction.user.id);
            }
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            await engine.handoff(thread, config, interaction.options.getString('why') || await engine.summarise(thread));
            return interaction.editReply({ content: 'Handed to the team.', plain: true });
        }
        default:
            return hidden(interaction, 'Unknown option.');
    }
}

async function test(interaction, engine, bounty) {
    const guild = interaction.guild;
    const question = interaction.options.getString('question', true);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const config = await getConfig(guild.id);
    const prefix = (await getGuildConfig(guild.id).catch(() => null))?.prefix ?? ',';
    const checks = await liveStatus(bounty).catch(() => []);
    const system = engine.systemPrompt({ thread: { guild, name: 'Test' }, config, prefix, question, checks, turns: 1 });
    let parsed;
    try {
        const { text, model } = await chat({ messages: [{ role: 'user', content: `Post title: Test\n\nPoster: ${question}` }], system, maxTokens: 900, model: config.model || null });
        parsed = { ...parseAnswer(text), model };
    }
    catch (err) {
        return interaction.editReply({ content: err instanceof AiError ? err.message : 'The AI did not answer.', plain: true });
    }
    if (parsed.escalate || !parsed.reply)
        return interaction.editReply({ content: `**Would hand this to the team.**\nWhy: ${parsed.why || '(no reason given)'}\n-# Model: ${parsed.model}`, plain: true });
    // A deferred reply can't become a Components V2 card, so the cards go out as follow-ups.
    await interaction.followUp(ephemeralV2(answerCard(parsed.reply, { done: `Preview (${parsed.model}). Nothing was posted to a forum.` })));
    if (parsed.status && config.statusCard && checks.length)
        await interaction.followUp(ephemeralV2(statusCard(engine.botName, checks)));
    const command = parsed.command && config.commandCards ? findCommand(bounty, parsed.command) : null;
    if (command)
        await interaction.followUp(ephemeralV2(commandCard(command, prefix, config.docsUrl)));
    return undefined;
}
