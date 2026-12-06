/**
 * The `,helper settings` panel (bounty developers only): pick the support and suggestion forums, the staff
 * role, switch features on and off, and edit limits, links, tags and the knowledge
 * the AI answers from. Every control checks the presser is a bounty developer.
 */
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, ContainerBuilder, MessageFlags,
    ModalBuilder, PermissionFlagsBits, RoleSelectMenuBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { cid } from '../../core/client.js';
import { aiReady } from '../../core/ai.js';
import * as premium from '../../core/premium.js';
import { TOGGLES, getConfig, saveConfig } from './store.js';
import { COLORS, SUGGESTION_STATUSES, emoji, rule, text } from './cards.js';

export const CFG = 'helpercfg';
const FORUMS = [ChannelType.GuildForum, ChannelType.GuildMedia];
const NEEDED = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ManageThreads, PermissionFlagsBits.ReadMessageHistory];

/** The bot's owner (Developer Portal), DEVELOPER_IDS and PREMIUM_ADMIN_IDS. */
export async function isHelperDeveloper(bounty, userId) {
    return (await premium.isAdminAsync(bounty, userId)) || bounty.isDeveloper(userId);
}

const on = (x) => (x ? '`on`' : '`off`');
const list = (ids, kind = '#') => (ids.length ? ids.map((id) => (kind === '#' ? `<#${id}>` : `<@&${id}>`)).join(', ') : '*none*');

/** Missing permissions per chosen forum, so the panel can say why nothing happens. */
function problems(guild, config) {
    const out = [];
    const me = guild.members.me;
    for (const id of [...config.supportForums, ...config.suggestionForums]) {
        const forum = guild.channels.cache.get(id);
        if (!forum) {
            out.push(`<#${id}> no longer exists; pick the forums again.`);
            continue;
        }
        const missing = me ? forum.permissionsFor(me)?.missing(NEEDED) ?? [] : [];
        if (missing.length)
            out.push(`${forum} — I need ${missing.map((p) => `**${p.replace(/([a-z])([A-Z])/g, '$1 $2')}**`).join(', ')}.`);
    }
    if (config.ai && config.supportForums.length && !aiReady())
        out.push('No working AI key was found in .env, so every support post goes straight to the team. Run `,ai status` to check the keys.');
    return out;
}

export function panelMessage(guild, config) {
    const existing = (ids) => ids.filter((id) => guild.channels.cache.has(id));
    const warn = problems(guild, config);
    const summary = [
        `**Status:** ${config.enabled ? `${emoji('check2')} running` : `${emoji('hourglass')} paused`}`,
        `**Support forums:** ${list(config.supportForums)}`,
        `**Suggestion forums:** ${list(config.suggestionForums)}`,
        `**Staff role:** ${config.staffRoleId ? `<@&${config.staffRoleId}>` : '*none* (Manage Threads counts as staff)'}`,
        `**Hand to the team after:** ${config.maxBroken}× "Still broken" or ${config.maxTurns} answers`,
        `**Tags:** solved \`${config.solvedTag || '—'}\` · known issue \`${config.knownTag || '—'}\` · needs staff \`${config.staffTag || '—'}\``,
        `**Docs link:** ${config.docsUrl ?? '*none*'} · **AI model:** ${config.model ?? 'bot default'}`,
        `**Knowledge:** ${config.knowledge.length} characters${config.instructions ? ` + ${config.instructions.length} of instructions` : ''} · **Suggestions so far:** ${config.counter}`,
        `**Features:** ${TOGGLES.map(([k, label]) => `${label} ${on(config[k])}`).join(' · ')}`,
    ];
    const c = new ContainerBuilder().setAccentColor(config.enabled ? COLORS.answer : COLORS.grey)
        .addTextDisplayComponents(text(`## ${emoji('settings')} Helper settings\nAnswers support posts with AI, hands them to the team when it should, and numbers suggestions with voting. Changes save as you make them.`))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text(summary.join('\n')));
    if (warn.length)
        c.addTextDisplayComponents(text(`### ${emoji('warn2')} Needs attention\n${warn.map((w) => `- ${w}`).join('\n')}`));
    c.addSeparatorComponents(rule());

    const support = new ChannelSelectMenuBuilder().setCustomId(cid.build(CFG, 'support')).setChannelTypes(...FORUMS)
        .setPlaceholder('Support forums (AI answers here)').setMinValues(0).setMaxValues(10);
    const sForums = existing(config.supportForums);
    if (sForums.length)
        support.setDefaultChannels(...sForums);
    const suggestions = new ChannelSelectMenuBuilder().setCustomId(cid.build(CFG, 'suggestions')).setChannelTypes(...FORUMS)
        .setPlaceholder('Suggestion forums (numbered + voting)').setMinValues(0).setMaxValues(10);
    const gForums = existing(config.suggestionForums);
    if (gForums.length)
        suggestions.setDefaultChannels(...gForums);
    const role = new RoleSelectMenuBuilder().setCustomId(cid.build(CFG, 'role')).setPlaceholder('Staff role (pinged on handoff)').setMinValues(0).setMaxValues(1);
    if (config.staffRoleId && guild.roles.cache.has(config.staffRoleId))
        role.setDefaultRoles(config.staffRoleId);
    const features = new StringSelectMenuBuilder().setCustomId(cid.build(CFG, 'features')).setPlaceholder('Features').setMinValues(0).setMaxValues(TOGGLES.length)
        .addOptions(TOGGLES.map(([value, label, description]) => ({ label, value, description, default: Boolean(config[value]) })));

    c.addActionRowComponents(new ActionRowBuilder().addComponents(support))
        .addActionRowComponents(new ActionRowBuilder().addComponents(suggestions))
        .addActionRowComponents(new ActionRowBuilder().addComponents(role))
        .addActionRowComponents(new ActionRowBuilder().addComponents(features))
        .addActionRowComponents(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(cid.build(CFG, 'limits')).setLabel('Limits & links').setEmoji(emoji('list')).setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(cid.build(CFG, 'knowledge')).setLabel('Knowledge').setEmoji(emoji('book')).setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(cid.build(CFG, 'tags')).setLabel('Tags').setEmoji(emoji('tag')).setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(cid.build(CFG, 'power')).setLabel(config.enabled ? 'Pause' : 'Resume').setEmoji(emoji(config.enabled ? 'hourglass' : 'bolt'))
                .setStyle(config.enabled ? ButtonStyle.Danger : ButtonStyle.Success),
        ))
        .addActionRowComponents(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(cid.build(CFG, 'mksupport')).setLabel('Create a support forum').setEmoji(emoji('headphones')).setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(cid.build(CFG, 'mksuggest')).setLabel('Create a suggestions forum').setEmoji(emoji('sparkle2')).setStyle(ButtonStyle.Secondary),
        ))
        .addTextDisplayComponents(text('-# Pick existing forums in the menus above, or let rival create new ones with the right tags and permissions. The helper answers as rival itself.'));
    return { components: [c], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, keepIcons: true };
}

const input = (id, label, { value, max = 100, paragraph = false, placeholder = '', required = false } = {}) => {
    const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setMaxLength(max).setRequired(required);
    if (placeholder)
        t.setPlaceholder(placeholder.slice(0, 100));
    if (value !== null && value !== undefined && String(value).length)
        t.setValue(String(value).slice(0, max));
    return new ActionRowBuilder().addComponents(t);
};

function modalFor(kind, config) {
    const m = new ModalBuilder().setCustomId(cid.build(CFG, `${kind}sub`));
    if (kind === 'limits') {
        return m.setTitle('Limits & links').addComponents(
            input('maxBroken', '"Still broken" presses before handoff (1-10)', { value: config.maxBroken, max: 2, required: true }),
            input('maxTurns', 'AI answers per post before handoff (1-50)', { value: config.maxTurns, max: 2, required: true }),
            input('docsUrl', 'Docs link ({command} = command name)', { value: config.docsUrl, max: 200, placeholder: 'https://rival.cx/commands#{command}' }),
            input('bannerUrl', 'Suggestion card banner image link', { value: config.bannerUrl, max: 300, placeholder: 'https://i.imgur.com/....png' }),
            input('model', 'AI model id (empty = bot default)', { value: config.model, max: 80, placeholder: 'gemini-2.5-flash' }),
        );
    }
    if (kind === 'knowledge') {
        return m.setTitle('What the assistant knows').addComponents(
            input('knowledge', 'Knowledge: FAQ, known issues, how-tos', { value: config.knowledge, max: 4000, paragraph: true, placeholder: 'Q: Bot cannot DM on bans? A: The member has DMs off for this server...' }),
            input('instructions', 'Extra instructions (tone, rules)', { value: config.instructions, max: 1000, paragraph: true, placeholder: 'Always point premium questions to /premium buy.' }),
        );
    }
    return m.setTitle('Forum tags (exact tag names)').addComponents(
        input('solvedTag', 'Tag added when solved', { value: config.solvedTag, max: 20, placeholder: 'Solved' }),
        input('knownTag', 'Tag added for a known issue', { value: config.knownTag, max: 20, placeholder: 'Known issue' }),
        input('staffTag', 'Tag added when handed to the team', { value: config.staffTag, max: 20, placeholder: 'Needs staff' }),
    );
}

const urlOrNull = (raw) => {
    const v = String(raw ?? '').trim();
    return /^https?:\/\/\S+$/i.test(v) ? v : null;
};
const clampInt = (raw, min, max, fallback) => {
    const n = Number.parseInt(raw, 10);
    return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
};


/**
 * Creates a forum for the helper: tags it uses (support: Question, Bug, Solved, Known issue, Needs staff;
 * suggestions: one per status), posting guidelines, and the permissions bounty needs in it.
 */
async function createForum(guild, kind, config) {
    const me = guild.members.me;
    if (!me?.permissions.has(PermissionFlagsBits.ManageChannels))
        return { error: 'I need **Manage Channels** in this server to create a forum.' };
    const tags = kind === 'support'
        ? [
            { name: 'Question', emoji: { name: '⁉️' } }, { name: 'Bug', emoji: { name: '🐛' } },
            { name: config.solvedTag || 'Solved', emoji: { name: '✅' }, moderated: true },
            { name: config.knownTag || 'Known issue', emoji: { name: '🚨' }, moderated: true },
            { name: config.staffTag || 'Needs staff', emoji: { name: '🎧' }, moderated: true },
        ]
        : [
            { name: 'Feature Suggestions', emoji: { name: '💡' } },
            ...Object.values(SUGGESTION_STATUSES).map((st) => ({ name: st.label, emoji: { name: st.icon }, moderated: true })),
        ];
    const allow = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ManageThreads,
        PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.UseExternalEmojis];
    try {
        const forum = await guild.channels.create({
            name: kind === 'support' ? 'support' : 'suggestions',
            type: ChannelType.GuildForum,
            topic: kind === 'support'
                ? 'Ask for help with rival here. Say what you tried and what happened; rival answers straight away and hands it to the team when it needs a person.'
                : 'Suggest something for rival. One idea per post; vote on the ones you want.',
            availableTags: tags.slice(0, 20),
            defaultReactionEmoji: kind === 'suggestions' ? { name: '👍' } : undefined,
            permissionOverwrites: [{ id: me.id, allow }],
            reason: `rival helper: ${kind} forum`,
        });
        return { forum };
    }
    catch (err) {
        return { error: `Discord would not create the forum: ${String(err?.message ?? err).slice(0, 200)}` };
    }
}

/** `client` gets the presses (bounty itself now); `bounty` decides who counts as a developer. */
export function registerHelperPanel(client, bounty) {
    client.registerComponent({
        namespace: CFG,
        async execute(interaction, [action]) {
            if (!interaction.guild)
                return undefined;
            if (!(await isHelperDeveloper(bounty, interaction.user.id)))
                return interaction.reply({ content: 'Only rival developers can change the helper.', flags: MessageFlags.Ephemeral, plain: true });
            const guildId = interaction.guild.id;
            const config = await getConfig(guildId);
            const refresh = async (next) => {
                const body = panelMessage(interaction.guild, next);
                return interaction.isModalSubmit() && !interaction.isFromMessage() ? interaction.reply(body) : interaction.update(body);
            };
            switch (action) {
                case 'support': {
                    const ids = [...interaction.values];
                    return refresh(await saveConfig(guildId, { supportForums: ids, suggestionForums: config.suggestionForums.filter((id) => !ids.includes(id)) }));
                }
                case 'suggestions': {
                    const ids = [...interaction.values];
                    return refresh(await saveConfig(guildId, { suggestionForums: ids, supportForums: config.supportForums.filter((id) => !ids.includes(id)) }));
                }
                case 'role':
                    return refresh(await saveConfig(guildId, { staffRoleId: interaction.values[0] ?? null }));
                case 'features': {
                    const picked = new Set(interaction.values);
                    return refresh(await saveConfig(guildId, Object.fromEntries(TOGGLES.map(([k]) => [k, picked.has(k)]))));
                }
                case 'power':
                    return refresh(await saveConfig(guildId, { enabled: !config.enabled }));
                case 'mksupport':
                case 'mksuggest': {
                    const kind = action === 'mksupport' ? 'support' : 'suggestions';
                    const made = await createForum(interaction.guild, kind, config);
                    if (made.error)
                        return interaction.reply({ content: made.error, flags: MessageFlags.Ephemeral, plain: true });
                    const patch = kind === 'support'
                        ? { supportForums: [...config.supportForums, made.forum.id].slice(-10) }
                        : { suggestionForums: [...config.suggestionForums, made.forum.id].slice(-10) };
                    return refresh(await saveConfig(guildId, patch));
                }
                case 'limits':
                case 'knowledge':
                case 'tags':
                    return interaction.showModal(modalFor(action, config));
                case 'limitssub': {
                    const f = interaction.fields;
                    return refresh(await saveConfig(guildId, {
                        maxBroken: clampInt(f.getTextInputValue('maxBroken'), 1, 10, config.maxBroken),
                        maxTurns: clampInt(f.getTextInputValue('maxTurns'), 1, 50, config.maxTurns),
                        docsUrl: urlOrNull(f.getTextInputValue('docsUrl')),
                        bannerUrl: urlOrNull(f.getTextInputValue('bannerUrl')),
                        model: f.getTextInputValue('model').trim() || null,
                    }));
                }
                case 'knowledgesub': {
                    const f = interaction.fields;
                    return refresh(await saveConfig(guildId, {
                        knowledge: f.getTextInputValue('knowledge').trim(),
                        instructions: f.getTextInputValue('instructions').trim(),
                    }));
                }
                case 'tagssub': {
                    const f = interaction.fields;
                    return refresh(await saveConfig(guildId, {
                        solvedTag: f.getTextInputValue('solvedTag').trim() || null,
                        knownTag: f.getTextInputValue('knownTag').trim() || null,
                        staffTag: f.getTextInputValue('staffTag').trim() || null,
                    }));
                }
                default:
                    return interaction.reply({ content: 'That control is no longer supported.', flags: MessageFlags.Ephemeral, plain: true });
            }
        },
    });
}
