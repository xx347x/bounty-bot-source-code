/**
 * "Ask rival" (hesis, 2026-12-05: "when bounty's added to a server it has a button which redirects them to whatever
 * they wanna know about for their server and if bounty has it, like an ask: can I do this with bounty, what's in it").
 *
 * A button on the join message (and on `,help`'s home). Pressing it asks "What do you want to do in your server?";
 * rival answers privately: whether it can, how (the exact commands, from its real command list), and a button to the
 * dashboard page and the docs for it. Without AI it still answers, from the command search alone.
 *
 * The answer only names commands that exist: the model picks from the matching commands it was shown, and anything it
 * names that isn't one is dropped. Dashboard pages come from a fixed list, so every link opens a real page.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, ModalBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { cid } from '../../core/client.js';
import { logger } from '../../core/logger.js';
import { aiReady, chat } from '../../core/ai.js';
import { getGuildConfig } from '../../db/index.js';
import { findCommand, searchCommands, topLevelNames } from '../helper/knowledge.js';

export const ASK_NS = 'askr';
const site = () => (process.env.PUBLIC_URL || 'https://rival.cx').replace(/\/+$/, '');
const text = (s) => new TextDisplayBuilder().setContent(String(s).slice(0, 3900) || '​');
const rule = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
/** The website's dashboard pages, by id, so a link always opens a real one (site: components/dashboard/nav.ts). */
const PAGES = {
    general: 'General settings', commands: 'Commands', access: 'Dashboard access', moderation: 'Moderation', cases: 'Mod cases',
    logging: 'Logging', tickets: 'Tickets', modmail: 'ModMail', hardbans: 'Hardbans', fakeperms: 'Fake permissions',
    antinuke: 'Antinuke', automod: 'Auto moderation', honeypot: 'Honeypot', verification: 'Join gate', roblox: 'Roblox verification',
    greetings: 'Welcome & new members', leveling: 'Leveling', inviterewards: 'Invite rewards', leaderboards: 'Leaderboards',
    starboard: 'Starboard', counting: 'Counting', reactionroles: 'Reaction roles', sticky: 'Sticky messages',
    autoresponders: 'Autoresponders', giveaways: 'Giveaways', feeds: 'Social feeds', counters: 'Stat counters', shop: 'Shop',
    swearjar: 'Swear jar', voicemaster: 'VoiceMaster', music: 'Music', botprofile: 'Bot profile', embeds: 'Embed builder',
    analytics: 'Analytics', members: 'Members',
};
const VERDICTS = { yes: 'Yes, rival can do that', partly: 'Partly', no: 'Not yet' };

/** The button, for any message that wants it. */
export const askButton = () => new ButtonBuilder().setCustomId(cid.build(ASK_NS, 'open')).setLabel('Ask rival').setEmoji('💬').setStyle(ButtonStyle.Primary);

/* A few questions a minute per person: it is an AI call each time. */
const recent = new Map();
function tooMany(userId) {
    const now = Date.now();
    const list = (recent.get(userId) ?? []).filter((t) => t > now - 120_000);
    if (list.length >= 5)
        return true;
    list.push(now);
    recent.set(userId, list);
    if (recent.size > 5000)
        recent.clear();
    return false;
}

function askModal() {
    return new ModalBuilder().setCustomId(cid.build(ASK_NS, 'q')).setTitle('Ask rival').addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('q').setLabel('What do you want to do in your server?').setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('e.g. Can I give roles by Roblox group rank? How do I stop raids? Is there a ticket system?')
        .setMinLength(3).setMaxLength(400).setRequired(true)));
}

/** { verdict, answer, commands: [{ path, usage, description }], page } from the AI, or from the search alone. */
async function think(client, question, prefix) {
    const found = searchCommands(client, question, 25);
    const shown = found.map((c) => `- ${c.path} — ${c.description || 'no description'} | usage: ${prefix}${c.usage}`).join('\n');
    const fallback = () => ({
        verdict: found.length ? 'yes' : 'no',
        answer: found.length ? 'These look like what you need:' : 'I couldn\'t find a command for that. Try different words, or ask in the support server.',
        commands: found.slice(0, 4),
        page: null,
    });
    if (!aiReady())
        return fallback();
    try {
        const { text: raw } = await chat({
            system: [
                'You are rival, an all-in-one Discord bot, answering a server admin who just added you and asks whether you can do something and how.',
                'Use ONLY the command list below. Never invent commands, features, prices or links. If nothing fits, say so plainly and suggest the closest thing that exists, if any.',
                `Commands are typed with the prefix "${prefix}" or used as slash commands.`,
                'Reply with ONLY one JSON object:',
                '{"verdict": "yes" | "partly" | "no", "answer": "2-4 short sentences in Discord markdown, friendly and concrete, under 600 characters; mention commands in backticks with the prefix", "commands": ["up to 4 command paths from the list, without the prefix, most useful first"], "page": "one dashboard page id from the list where this is set up, or null"}',
                '',
                `Dashboard page ids: ${Object.entries(PAGES).map(([id, label]) => `${id} (${label})`).join(', ')}`,
                '',
                `Matching commands:\n${shown || '(none matched)'}`,
                `All top-level commands: ${topLevelNames(client).join(', ').slice(0, 2500)}`,
            ].join('\n'),
            messages: [{ role: 'user', content: question }],
            maxTokens: 500,
            json: true,
            deadlineMs: 12_000,
        });
        const parsed = JSON.parse(String(raw).replace(/^```(?:json)?|```$/g, '').trim());
        const commands = (Array.isArray(parsed.commands) ? parsed.commands : []).map((p) => findCommand(client, p)).filter(Boolean).slice(0, 4);
        return {
            verdict: VERDICTS[parsed.verdict] ? parsed.verdict : commands.length ? 'yes' : 'no',
            answer: String(parsed.answer ?? '').slice(0, 900) || fallback().answer,
            commands,
            page: PAGES[parsed.page] ? parsed.page : null,
        };
    }
    catch (err) {
        logger.debug({ err: err?.message }, 'ask rival: AI answer failed, using the search');
        return fallback();
    }
}

function answerCard(guildId, question, result, prefix) {
    const box = new ContainerBuilder()
        .addTextDisplayComponents(text(`-# You asked: ${question.replace(/\s+/g, ' ').slice(0, 200)}\n### ${VERDICTS[result.verdict]}\n${result.answer}`));
    if (result.commands.length) {
        box.addSeparatorComponents(rule());
        box.addTextDisplayComponents(text(result.commands.map((c) => `\`${prefix}${c.usage}\`\n-# ${c.description || c.path}`).join('\n')));
    }
    const buttons = [
        ...(result.page && guildId ? [new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${site()}/dashboard/${guildId}/${result.page}`).setLabel(`Open ${PAGES[result.page]}`.slice(0, 80))] : []),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${site()}/commands`).setLabel('All commands'),
        new ButtonBuilder().setCustomId(cid.build(ASK_NS, 'open')).setLabel('Ask something else').setStyle(ButtonStyle.Secondary),
    ];
    box.addActionRowComponents(new ActionRowBuilder().addComponents(...buttons));
    return { components: [box], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
}

export function registerAskRival(client) {
    client.registerComponent({
        namespace: ASK_NS,
        anywhere: true,
        async execute(interaction, [action]) {
            if (action === 'open' && interaction.isButton())
                return interaction.showModal(askModal());
            if (action !== 'q' || !interaction.isModalSubmit())
                return;
            if (tooMany(interaction.user.id))
                return interaction.reply({ content: 'That\'s a lot of questions at once. Give it a minute and ask again.', flags: MessageFlags.Ephemeral });
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const question = interaction.fields.getTextInputValue('q').trim();
            const prefix = interaction.guildId ? (await getGuildConfig(interaction.guildId).catch(() => null))?.prefix ?? ',' : ',';
            const result = await think(client, question, prefix);
            const card = answerCard(interaction.guildId, question, result, prefix);
            return interaction.editReply({ components: card.components, flags: MessageFlags.IsComponentsV2, allowedMentions: card.allowedMentions });
        },
    });
}
/** For tests. */
export const _test = { think, answerCard, PAGES };
