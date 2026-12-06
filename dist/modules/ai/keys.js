/**
 * `/ai key`: link your own AI key (core/byok.js). A private card, from screenshots of nothing in particular: hesis
 * asked for people to be able to use their own key, with /ai ask showing their model and its company's logo.
 *
 * The key is only ever typed into a form (a Discord modal), which nobody else sees. A key pasted after the
 * typed command (`,ai key sk-…`) is deleted at once and the person is told to make a new one, since the channel
 * saw it. The card shows the provider's logo, the last four characters, the model in use, a menu of the models
 * the key can use, whether /ai uses the key or bounty's own AI, and Replace / Remove.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, ModalBuilder, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { cid } from '../../core/client.js';
import { emoji } from '../../core/emoji.js';
import { AiError } from '../../core/ai.js';
import { PROVIDERS, linkKey, linkedKey, setModel, setUseOwn, unlinkKey } from '../../core/byok.js';
import { modelIcon, prettyModel } from './ui.js';

export const NS = 'aikey';
const td = (s) => new TextDisplayBuilder().setContent(s);
const emojiOf = (str) => { const m = /^<(a?):(\w+):(\d+)>$/.exec(String(str ?? '')); return m ? { id: m[3], name: m[2], animated: Boolean(m[1]) } : str || undefined; };
const btn = (id, label, style = ButtonStyle.Secondary, icon = null) => { const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style); if (icon) b.setEmoji(emojiOf(emoji(icon))); return b; };
const COMPANY = { anthropic: 'claude', openai: 'gpt', gemini: 'gemini', xai: 'grok', groq: 'llama', openrouter: 'openrouter', deepseek: 'deepseek', mistral: 'mistral' };

/** The card. `note` is a line on top after a change. */
export async function keyPanel(userId, note = null) {
    const link = await linkedKey(userId);
    const c = new ContainerBuilder();
    if (note)
        c.addTextDisplayComponents(td(`-# ${note}`));
    if (!link) {
        c.addTextDisplayComponents(td(`## ${emoji('sparkle2')} Your own AI key`))
            .addTextDisplayComponents(td([
                'Link a key from your own AI account and `/ai ask` answers with your model, with its company\'s logo. `/ai build` uses it to build you a website, step by step.',
                '',
                'Works with **Claude** (Anthropic), **OpenAI**, **Gemini** (Google), **Grok** (xAI), **Groq**, **OpenRouter**, **DeepSeek** and **Mistral**. rival works out which from the key.',
            ].join('\n')))
            .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
            .addTextDisplayComponents(td('-# The key goes in a private form, is stored encrypted, is only ever sent to its own provider, and is never shown again (only its last four characters). Requests use your account and your credit. Remove it any time.'))
            .addActionRowComponents(new ActionRowBuilder().addComponents(btn(cid.build(NS, 'link', userId), 'Link a key', ButtonStyle.Primary, 'sparkle2')));
        return { components: [c], flags: MessageFlags.IsComponentsV2, keepIcons: true };
    }
    const label = PROVIDERS[link.provider]?.label ?? link.provider;
    c.addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(td(`## ${modelIcon(link.model || COMPANY[link.provider])} ${label}`), td(`Key ending in \`${link.tail}\` • answering with **${prettyModel(link.model)}**`))
        .setButtonAccessory(btn(cid.build(NS, 'toggle', userId), link.useOwn ? 'On' : 'Off', link.useOwn ? ButtonStyle.Success : ButtonStyle.Secondary)));
    c.addTextDisplayComponents(td(link.useOwn
        ? '-# `/ai ask` and `/ai build` use your key. It doesn\'t count against rival\'s daily AI limit.'
        : '-# Off: `/ai ask` uses rival\'s own AI again. `/ai build` still needs your key on.'));
    if (link.models.length)
        c.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(cid.build(NS, 'model', userId)).setPlaceholder('Pick a model')
            .addOptions(link.models.slice(0, 25).map((id) => ({ label: prettyModel(id).slice(0, 100), description: id.slice(0, 100), value: id.slice(0, 100), default: id === link.model, emoji: emojiOf(modelIcon(id)) })))));
    c.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
        .addActionRowComponents(new ActionRowBuilder().addComponents(
            btn(cid.build(NS, 'link', userId), 'Replace key', ButtonStyle.Secondary, 'reset'),
            btn(cid.build(NS, 'remove', userId), 'Remove key', ButtonStyle.Danger),
        ));
    return { components: [c], flags: MessageFlags.IsComponentsV2, keepIcons: true };
}

/** A key pasted in a channel: the message is deleted and the person told why. */
export function looksLikeKey(text) {
    return /\b(sk-[\w-]{16,}|sk-ant-[\w-]{16,}|AIza[\w-]{20,}|xai-[\w-]{16,}|gsk_[\w-]{16,}|AQ\.[\w-]{20,})\b/.test(String(text ?? ''));
}

export function registerAiKeys(client) {
    client.registerComponent({
        namespace: NS,
        // Personal cards that need neither the server nor the channel: they also work where bounty is someone's own install.
        anywhere: true,
        async execute(interaction, [action, owner]) {
            if (interaction.user.id !== owner)
                return interaction.reply({ content: 'This card is someone else\'s. Use `/ai key` for your own.', flags: MessageFlags.Ephemeral });
            const refresh = async (note) => interaction.update({ ...(await keyPanel(owner, note)) }).catch(async () => interaction.editReply({ ...(await keyPanel(owner, note)) }));
            if (action === 'link' && interaction.isButton()) {
                const modal = new ModalBuilder().setCustomId(cid.build(NS, 'save', owner)).setTitle('Link your AI key')
                    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('key').setLabel('API key')
                        .setPlaceholder('sk-ant-…, sk-…, AIza…, xai-…, gsk_…').setStyle(TextInputStyle.Short).setMinLength(20).setMaxLength(300).setRequired(true)));
                return interaction.showModal(modal);
            }
            if (action === 'save' && interaction.isModalSubmit()) {
                await interaction.deferUpdate().catch(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));
                try {
                    const link = await linkKey(owner, interaction.fields.getTextInputValue('key'));
                    return interaction.editReply(await keyPanel(owner, `${emoji('check2')} Linked. ${PROVIDERS[link.provider]?.label} lists ${link.models.length} model${link.models.length === 1 ? '' : 's'} for your key.`));
                }
                catch (err) {
                    return interaction.editReply(await keyPanel(owner, `${emoji('cross2')} ${err instanceof AiError ? err.message : 'That key could not be checked. Try again in a minute.'}`));
                }
            }
            if (action === 'model' && interaction.isStringSelectMenu()) {
                try {
                    const link = await setModel(owner, interaction.values[0]);
                    return refresh(`${emoji('check2')} Now answering with ${prettyModel(link.model)}.`);
                }
                catch (err) {
                    return refresh(err.message);
                }
            }
            if (action === 'toggle' && interaction.isButton()) {
                const link = await linkedKey(owner);
                if (!link)
                    return refresh(null);
                await setUseOwn(owner, !link.useOwn);
                return refresh(link.useOwn ? 'Your key is off: rival\'s own AI answers again.' : 'Your key is on.');
            }
            if (action === 'remove' && interaction.isButton()) {
                await unlinkKey(owner);
                return refresh(`${emoji('check2')} Removed. rival no longer has your key. You can also delete the key in your provider's dashboard.`);
            }
        },
    });
}
