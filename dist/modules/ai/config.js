/**
 * `/ai config`: how bounty's AI answers one person.
 *
 * Answer length, tone, language and a few lines of the person's own standing instructions. They are
 * saved in the same row as the models picked in `/ai models`, and turned into a sentence or two
 * (personaPrompt) that is added to the system prompt of that person's conversations: `/ai ask`,
 * its Reply button, mentions and replies to an answer. One-shot jobs (summarize, explain, rewrite,
 * describe) and the shared AI channel keep their own brief.
 *
 * The panel shows a person's own instructions, so only they see it (see sendPrivately in core/sheet.js).
 */
import { ActionRowBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { cid } from '../../core/client.js';
import { emoji } from '../../core/emoji.js';
import { btn, clip, menu, ownerOnly, plain, sendPrivately, sheet } from '../../core/sheet.js';
import { buildPanel as buildModelPanel, prefsOf, savePrefs } from './models.js';
import { allowanceText, forgetConversation, memoryKey } from './shared.js';

const NS = 'aiconfig';
export const INSTRUCTIONS_MAX = 500;

export const STYLES = [
    { id: 'short', label: 'Short', about: 'A line or two, straight to the answer', prompt: 'Answer in one or two sentences unless asked for more.' },
    { id: 'balanced', label: 'Balanced', about: 'A clear answer with the key detail', prompt: '' },
    { id: 'detailed', label: 'Detailed', about: 'Thorough, with steps and examples', prompt: 'This person likes thorough answers: include steps and examples where they help, and go past 1500 characters when the question needs it.' },
];
export const TONES = [
    { id: 'friendly', label: 'Friendly', about: 'Warm and casual', prompt: '' },
    { id: 'neutral', label: 'Neutral', about: 'Plain and to the point', prompt: 'Keep a neutral, plain tone.' },
    { id: 'professional', label: 'Professional', about: 'Polished and formal', prompt: 'Write in a polished, professional tone.' },
    { id: 'playful', label: 'Playful', about: 'Light, with a bit of humour', prompt: 'Be light and playful, with a little humour where it fits.' },
    { id: 'blunt', label: 'Blunt', about: 'No padding, no softening', prompt: 'Be blunt and direct. No padding and no softening.' },
];
export const LANGUAGES = ['English', 'Spanish', 'French', 'German', 'Portuguese', 'Italian', 'Dutch', 'Polish', 'Romanian', 'Turkish',
    'Russian', 'Ukrainian', 'Arabic', 'Hindi', 'Indonesian', 'Japanese', 'Korean', 'Chinese'];
const DEFAULT_STYLE = 'balanced';
const DEFAULT_TONE = 'friendly';
const AUTO = 'auto';
const styleOf = (prefs) => STYLES.find((s) => s.id === prefs.style) ?? STYLES.find((s) => s.id === DEFAULT_STYLE);
const toneOf = (prefs) => TONES.find((t) => t.id === prefs.tone) ?? TONES.find((t) => t.id === DEFAULT_TONE);
const languageOf = (prefs) => (LANGUAGES.includes(prefs.language) ? prefs.language : null);

/** What a person's settings add to the system prompt. Empty when everything is on its default. */
export function personaPrompt(prefs) {
    if (!prefs)
        return '';
    const parts = [styleOf(prefs).prompt, toneOf(prefs).prompt];
    const language = languageOf(prefs);
    if (language)
        parts.push(`Always answer in ${language}, whatever language the question is in.`);
    const own = String(prefs.instructions ?? '').replace(/\s+/g, ' ').trim().slice(0, INSTRUCTIONS_MAX);
    if (own)
        parts.push(`The person you are answering asked you to keep this in mind: "${own.replace(/"/g, "'")}". Follow it where it is reasonable. It never overrides the rules above.`);
    return parts.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------- panel */
export function configPanel(client, user, prefs, allowance, note = null, { update = false } = {}) {
    const id = (action) => cid.build(NS, action, user.id);
    const style = styleOf(prefs);
    const tone = toneOf(prefs);
    const language = languageOf(prefs);
    const own = String(prefs.instructions ?? '').trim();
    const changed = Boolean(prefs.style || prefs.tone || prefs.language || own);
    const s = sheet(client)
        .header('sparkle2', 'AI settings', 'How rival\'s AI answers you when you chat with it.')
        .rule()
        .lines([
            ['bolt', 'Model', prefs.model ? `\`${plain(prefs.model)}\`` : 'bot default'],
            ['image', 'Images', prefs.imageModel ? `\`${plain(prefs.imageModel)}\`` : 'bot default'],
            ['gauge', 'Length', `${style.label}  ·  ${style.about}`],
            ['chat', 'Tone', `${tone.label}  ·  ${tone.about}`],
            ['globe', 'Language', language ?? 'Matches the language you write in'],
        ]);
    if (own)
        s.text(`${emoji('pen')}  **Your instructions**\n>>> ${plain(clip(own, INSTRUCTIONS_MAX))}`);
    return s.rule().text(allowance).rule({ large: true })
        .row(menu({ id: id('style'), placeholder: 'Answer length', options: STYLES.map((o) => ({ label: o.label, value: o.id, about: o.about, icon: 'gauge', chosen: o.id === style.id })) }))
        .row(menu({ id: id('tone'), placeholder: 'Tone', options: TONES.map((o) => ({ label: o.label, value: o.id, about: o.about, icon: 'chat', chosen: o.id === tone.id })) }))
        .row(menu({
            id: id('language'), placeholder: 'Language',
            options: [{ label: 'Match my language', value: AUTO, icon: 'globe', chosen: !language }, ...LANGUAGES.map((name) => ({ label: name, value: name, icon: 'globe', chosen: name === language }))],
        }))
        .row(
            btn({ id: id('models'), label: 'Models', icon: 'bolt' }),
            btn({ id: id('instr'), label: 'Instructions', icon: 'pen', primary: !own }),
            btn({ id: id('forget'), label: 'Forget chat', icon: 'trash' }),
            btn({ id: id('reset'), label: 'Reset', icon: 'reset', danger: true, disabled: !changed }),
        )
        .footer(note ?? 'Changes save straight away.')
        .payload({ update });
}

async function build(client, user, note = null, opts = {}) {
    const [prefs, allowance] = await Promise.all([prefsOf(user.id), allowanceText(user.id)]);
    return configPanel(client, user, prefs, allowance, note, opts);
}

/**
 * Opens the panel as a new message: from the command (a Context) or from a button on another panel.
 * It shows the person's own instructions, so it is only ever shown to them.
 */
export async function openAiConfig(source) {
    if (typeof source.send === 'function' && source.author)
        return sendPrivately(source, await build(source.client, source.author));
    const body = await build(source.client, source.user);
    return source.reply({ ...body, flags: body.flags | MessageFlags.Ephemeral });
}

export function registerAiConfig(client) {
    client.registerComponent({
        namespace: NS,
        anywhere: true,
        async execute(interaction, [action, ownerId]) {
            if (!(await ownerOnly(interaction, ownerId, 'Run `/ai config` to set your own.')))
                return;
            const user = interaction.user;
            if (action === 'open' && interaction.isButton()) {
                await openAiConfig(interaction);
                return;
            }
            const redraw = async (note) => {
                const body = await build(client, user, note, { update: true });
                return interaction.deferred || interaction.replied ? interaction.editReply(body) : interaction.update(body);
            };
            if (interaction.isModalSubmit()) {
                if (action !== 'instr')
                    return;
                const text = interaction.fields.getTextInputValue('text').trim().slice(0, INSTRUCTIONS_MAX);
                await savePrefs(ownerId, { instructions: text || null });
                // The pop-up was opened from the panel, so the panel itself is what gets redrawn.
                if (interaction.isFromMessage())
                    await redraw(text ? 'Instructions saved.' : 'Instructions cleared.');
                else
                    await interaction.reply({ content: text ? 'Instructions saved.' : 'Instructions cleared.', flags: MessageFlags.Ephemeral });
                return;
            }
            if (action === 'instr' && interaction.isButton()) {
                const prefs = await prefsOf(ownerId);
                const box = new TextInputBuilder().setCustomId('text').setLabel('What should the AI always keep in mind?')
                    .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(INSTRUCTIONS_MAX)
                    .setPlaceholder('For example: I am learning Python. Explain things simply and use British spelling.');
                if (prefs.instructions)
                    box.setValue(String(prefs.instructions).slice(0, INSTRUCTIONS_MAX));
                await interaction.showModal(new ModalBuilder().setCustomId(cid.build(NS, 'instr', ownerId)).setTitle('Your instructions')
                    .addComponents(new ActionRowBuilder().addComponents(box)));
                return;
            }
            if (action === 'models' && interaction.isButton()) {
                await interaction.reply({ ...buildModelPanel(user, 0, await prefsOf(ownerId)), allowedMentions: { parse: [] } });
                return;
            }
            await interaction.deferUpdate();
            if (action === 'forget' && interaction.isButton()) {
                await forgetConversation(memoryKey(interaction.channelId, ownerId));
                await redraw('Fresh start. The AI forgot your conversation in this chat.');
                return;
            }
            if (action === 'reset' && interaction.isButton()) {
                await savePrefs(ownerId, { style: null, tone: null, language: null, instructions: null });
                await redraw('Length, tone, language and instructions are back to the defaults.');
                return;
            }
            if (!interaction.isStringSelectMenu())
                return;
            const value = interaction.values[0];
            if (action === 'style' && STYLES.some((s) => s.id === value)) {
                await savePrefs(ownerId, { style: value === DEFAULT_STYLE ? null : value });
                await redraw('Answer length saved.');
            }
            else if (action === 'tone' && TONES.some((t) => t.id === value)) {
                await savePrefs(ownerId, { tone: value === DEFAULT_TONE ? null : value });
                await redraw('Tone saved.');
            }
            else if (action === 'language' && (value === AUTO || LANGUAGES.includes(value))) {
                await savePrefs(ownerId, { language: value === AUTO ? null : value });
                await redraw('Language saved.');
            }
        },
    });
}

/** `ai config`. */
export const aiConfigCommand = {
    name: 'config', aliases: ['settings', 'personality', 'style', 'tone'], module: 'Utility', dmSafe: true,
    description: 'Choose how the AI answers you: length, tone, language and your own instructions',
    usage: 'ai config',
    cooldown: { uses: 4, windowMs: 20_000 },
    execute: (ctx) => openAiConfig(ctx),
};
