/**
 * `/quote config`: the quote card's look, edited from a panel.
 *
 * The panel is one Components V2 message that everyone in the channel can see (it is not
 * hidden). It shows a live preview, then a select menu for each part of the look:
 * scene, font, size, text colour and image effects, then Save / Rename / New / Delete.
 * Only the person who opened it can change it; anyone else who clicks is told so.
 *
 * Changes are saved as they are made, so a panel left half-finished loses nothing.
 * "Save" makes the preset the one `/quote` uses. A person can keep up to 10 presets.
 */
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder,
    SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, StringSelectMenuOptionBuilder,
    TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { and, asc, eq } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { UsageError, NotFoundError } from '../../core/errors.js';
import { card } from '../../core/branding.js';
import { emoji as icon } from '../../core/emoji.js';
import { hexColour, loadImage } from '../../core/canvaskit.js';
import {
    CUSTOM_SIZE, DEFAULT_CONFIG, EFFECTS, QUOTE_FONTS, SCENES, SIZES, normalizeConfig, randomColours, renderQuoteImage,
} from '../../core/quoteimage.js';
import { db, schema } from '../../db/index.js';
import { logger } from '../../core/logger.js';

const NS = 'quote';
export const MAX_PRESETS = 10;
const PREVIEW_TEXT = 'This is my preset. It’s really cool!';

/* ----------------------------------------------------------------- storage */

const T = schema.quotePresets;

export const presetsOf = (userId) => db.select().from(T).where(eq(T.userId, userId)).orderBy(asc(T.id));

async function getPreset(userId, id) {
    const [row] = await db.select().from(T).where(and(eq(T.userId, userId), eq(T.id, Number(id)))).limit(1);
    return row ?? null;
}

/** A person's own preset by name (case does not matter), or null. */
export async function presetByName(userId, name) {
    const wanted = String(name ?? '').trim().toLowerCase();
    if (!wanted)
        return null;
    return (await presetsOf(userId)).find((p) => p.name.toLowerCase() === wanted) ?? null;
}

/** The preset `/quote` draws with: the active one, else the first, else null (the built-in look). */
export async function activePreset(userId) {
    const rows = await presetsOf(userId);
    return rows.find((p) => p.active) ?? rows[0] ?? null;
}

export async function createPreset(userId, name, { active = false, config = DEFAULT_CONFIG } = {}) {
    const clean = String(name).trim().slice(0, 32);
    if (!clean)
        throw new UsageError('Give the preset a name.');
    const rows = await presetsOf(userId);
    if (rows.some((p) => p.name.toLowerCase() === clean.toLowerCase()))
        throw new UsageError(`You already have a preset called **${clean}**.`);
    if (rows.length >= MAX_PRESETS)
        throw new UsageError(`${MAX_PRESETS} presets is the limit.`, 'Delete one you no longer use first.');
    const [row] = await db.insert(T).values({ userId, name: clean, config: normalizeConfig(config), active: active || rows.length === 0 }).returning();
    return row;
}

const saveConfig = (preset, patch) => db.update(T)
    .set({ config: normalizeConfig({ ...preset.config, ...patch }), updatedAt: new Date() })
    .where(eq(T.id, preset.id)).returning().then(([row]) => row);

async function makeActive(userId, id) {
    await db.update(T).set({ active: false }).where(eq(T.userId, userId));
    await db.update(T).set({ active: true, updatedAt: new Date() }).where(and(eq(T.userId, userId), eq(T.id, id)));
}

/* ---------------------------------------------------------------- the panel */

const sizeLabel = (config) => (typeof config.size === 'number' ? `${config.size}px` : config.size);

function summary(preset) {
    const c = normalizeConfig(preset.config);
    const bits = [
        `scene **${SCENES[c.scene].label}**`,
        `font **${QUOTE_FONTS[c.font].label}**`,
        `size **${sizeLabel(c)}**`,
    ];
    const extra = [];
    if (c.primary || c.secondary)
        extra.push(`colours ${[c.primary && `\`${c.primary}\``, c.secondary && `\`${c.secondary}\``].filter(Boolean).join(' ')}`);
    if (c.effects.length)
        extra.push(`effects ${c.effects.map((e) => `**${EFFECTS[e].label}**`).join(', ')}`);
    return [`-# ${bits.join(' · ')}`, ...(extra.length ? [`-# ${extra.join(' · ')}`] : [])].join('\n');
}

const option = (label, value, { description, emoji, selected } = {}) => {
    const o = new StringSelectMenuOptionBuilder().setLabel(label.slice(0, 100)).setValue(value);
    if (description)
        o.setDescription(description.slice(0, 100));
    if (emoji)
        o.setEmoji(/^[a-z0-9_]+$/.test(emoji) ? icon(emoji) : emoji);
    if (selected)
        o.setDefault(true);
    return o;
};
const selectRow = (id, placeholder, options, { min = 1, max = 1 } = {}) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
    .setCustomId(id).setPlaceholder(placeholder.slice(0, 150)).setMinValues(min).setMaxValues(Math.min(max, options.length)).addOptions(options));

/** The whole message for a preset, with a fresh preview picture attached. */
export async function buildPanel(preset, owner, { member = null, presets = null } = {}) {
    const c = normalizeConfig(preset.config);
    const all = presets ?? await presetsOf(owner.id);
    const id = (action) => cid.build(NS, action, owner.id, preset.id);

    const name = member?.displayName ?? owner.globalName ?? owner.username;
    const avatar = await loadImage(owner.displayAvatarURL({ extension: 'png', size: 512 }));
    const png = await renderQuoteImage({ text: PREVIEW_TEXT, name, handle: owner.username, avatar, config: c });
    const file = new AttachmentBuilder(png, { name: `quote-preview-${Date.now().toString(36)}.png` });

    const built = card({
        sections: [
            `## ${preset.name}${preset.active ? `  ·  ${icon('check2')} in use` : ''}\n${summary(preset)}`,
        ],
        image: `attachment://${file.name}`,
    });
    const container = built.components[0];
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));

    if (all.length > 1) {
        container.addActionRowComponents(selectRow(id('preset'), `Preset: ${preset.name}`,
            all.map((p) => option(p.name, String(p.id), { emoji: p.active ? 'check2' : 'palette', selected: p.id === preset.id }))));
    }
    container.addActionRowComponents(
        selectRow(id('scene'), SCENES[c.scene].label, Object.entries(SCENES).map(([key, s]) => option(s.label, key, { description: s.hint, emoji: s.emoji, selected: key === c.scene }))),
        selectRow(id('font'), QUOTE_FONTS[c.font].label, Object.entries(QUOTE_FONTS).map(([key, f]) => option(f.label, key, { emoji: 'font', selected: key === c.font }))),
        selectRow(id('size'), `Font Size: ${typeof c.size === 'number' ? `${c.size}px` : c.size[0].toUpperCase() + c.size.slice(1)}`, [
            ...Object.keys(SIZES).map((key) => option(`Font Size: ${key[0].toUpperCase()}${key.slice(1)}`, key, { emoji: 'textsize', selected: key === c.size })),
            option('Custom size...', 'custom', { emoji: 'ruler', selected: typeof c.size === 'number' }),
        ]),
        selectRow(id('color'), `Text Color: ${c.primary || c.secondary ? 'Custom' : 'Default'}`, [
            option(`Text Color: ${c.primary || c.secondary ? 'Custom' : 'Default'}`, 'default', { emoji: 'palette', selected: true, description: 'Choose this to go back to the scene colours' }),
            option('Set primary color', 'primary', { emoji: 'brush', description: 'The quote text' }),
            option('Set secondary color', 'secondary', { emoji: 'pen', description: 'The name and @username' }),
            option('Randomise colors', 'random', { emoji: 'dice' }),
        ]),
        selectRow(id('effects'), 'Image Effects', Object.entries(EFFECTS).map(([key, e]) => option(e.label, key, { description: e.hint, emoji: e.emoji, selected: c.effects.includes(key) })), { min: 0, max: Object.keys(EFFECTS).length }),
        new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(id('save')).setLabel('Save').setEmoji(icon('save')).setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(id('rename')).setLabel('Rename').setEmoji(icon('rename')).setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(id('new')).setLabel('New').setEmoji(icon('plus')).setStyle(ButtonStyle.Secondary).setDisabled(all.length >= MAX_PRESETS),
            new ButtonBuilder().setCustomId(id('delete')).setLabel('Delete').setEmoji(icon('trash')).setStyle(ButtonStyle.Danger),
        ),
    );
    return { components: built.components, flags: MessageFlags.IsComponentsV2, files: [file], attachments: [] };
}

/** The first message, for `/quote config`. Public: nothing here is ephemeral. */
export async function openPanel(ctx, requestedName) {
    let preset;
    if (requestedName) {
        preset = await presetByName(ctx.author.id, requestedName) ?? await createPreset(ctx.author.id, requestedName);
    }
    else {
        preset = await activePreset(ctx.author.id) ?? await createPreset(ctx.author.id, 'default', { active: true });
    }
    const panel = await buildPanel(preset, ctx.author, { member: ctx.member });
    return ctx.send(panel);
}

/* ---------------------------------------------------------------- handlers */

const modal = (id, title, label, { placeholder, value, max = 32, min = 1 } = {}) => {
    const input = new TextInputBuilder().setCustomId('value').setLabel(label.slice(0, 45)).setStyle(TextInputStyle.Short)
        .setRequired(true).setMinLength(min).setMaxLength(max);
    if (placeholder)
        input.setPlaceholder(placeholder);
    if (value)
        input.setValue(String(value).slice(0, max));
    return new ModalBuilder().setCustomId(id).setTitle(title.slice(0, 45)).addComponents(new ActionRowBuilder().addComponents(input));
};

const ephemeral = (interaction, content) => (interaction.deferred || interaction.replied
    ? interaction.followUp({ content, flags: MessageFlags.Ephemeral })
    : interaction.reply({ content, flags: MessageFlags.Ephemeral }));

export function registerQuote(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, ownerId, presetId]) {
            // Everyone can see the panel; only the person who opened it can use it.
            if (interaction.user.id !== ownerId) {
                await ephemeral(interaction, `That panel belongs to <@${ownerId}>. Run \`/quote config\` to make your own.`);
                return;
            }
            const userId = ownerId;
            const preset = await getPreset(userId, presetId);
            if (!preset) {
                await ephemeral(interaction, 'That preset no longer exists. Run `/quote config` again.');
                return;
            }
            const show = async (row, extra = {}) => interaction.editReply(await buildPanel(row, interaction.user, { member: interaction.member, ...extra }));

            /* ---- submitted modals ---- */
            if (interaction.isModalSubmit()) {
                const value = interaction.fields.getTextInputValue('value').trim();
                if (action === 'm_rename' || action === 'm_new') {
                    await interaction.deferUpdate();
                    try {
                        if (action === 'm_rename') {
                            const clash = (await presetsOf(userId)).find((p) => p.id !== preset.id && p.name.toLowerCase() === value.toLowerCase());
                            if (clash)
                                throw new UsageError(`You already have a preset called **${clash.name}**.`);
                            const [row] = await db.update(T).set({ name: value.slice(0, 32), updatedAt: new Date() }).where(eq(T.id, preset.id)).returning();
                            await show(row);
                        }
                        else {
                            const row = await createPreset(userId, value, { config: preset.config });
                            await show(row);
                        }
                    }
                    catch (err) {
                        if (err instanceof UsageError) {
                            await ephemeral(interaction, err.message);
                            return;
                        }
                        throw err;
                    }
                    return;
                }
                await interaction.deferUpdate();
                if (action === 'm_size') {
                    const n = Number.parseInt(value, 10);
                    if (!Number.isFinite(n) || n < CUSTOM_SIZE.min || n > CUSTOM_SIZE.max) {
                        await ephemeral(interaction, `Give a size between ${CUSTOM_SIZE.min} and ${CUSTOM_SIZE.max}.`);
                        return;
                    }
                    await show(await saveConfig(preset, { size: n }));
                    return;
                }
                if (action === 'm_primary' || action === 'm_secondary') {
                    const hex = hexColour(value);
                    if (!hex) {
                        await ephemeral(interaction, 'That is not a hex colour. Use something like `#ff66aa`.');
                        return;
                    }
                    await show(await saveConfig(preset, { [action === 'm_primary' ? 'primary' : 'secondary']: hex }));
                }
                return;
            }

            /* ---- buttons ---- */
            if (interaction.isButton()) {
                if (action === 'rename') {
                    await interaction.showModal(modal(cid.build(NS, 'm_rename', userId, preset.id), 'Rename preset', 'New name', { value: preset.name }));
                    return;
                }
                if (action === 'new') {
                    await interaction.showModal(modal(cid.build(NS, 'm_new', userId, preset.id), 'New preset', 'Name (starts as a copy of this one)', { placeholder: 'e.g. night mode' }));
                    return;
                }
                await interaction.deferUpdate();
                if (action === 'save') {
                    await makeActive(userId, preset.id);
                    await show({ ...preset, active: true });
                    await ephemeral(interaction, `**${preset.name}** is now the look \`/quote\` uses.`);
                    return;
                }
                if (action === 'delete') {
                    await db.delete(T).where(eq(T.id, preset.id));
                    const rest = await presetsOf(userId);
                    if (!rest.length) {
                        const gone = card({ sections: [`## Preset deleted\n-# **${preset.name}** is gone. Run \`/quote config\` to start a new one.`] });
                        await interaction.editReply({ ...gone, attachments: [] });
                        return;
                    }
                    if (!rest.some((p) => p.active))
                        await makeActive(userId, rest[0].id);
                    const next = (await presetsOf(userId)).find((p) => p.active) ?? rest[0];
                    await show(next);
                }
                return;
            }

            /* ---- select menus ---- */
            const [value] = interaction.values;
            if (action === 'size' && value === 'custom') {
                await interaction.showModal(modal(cid.build(NS, 'm_size', userId, preset.id), 'Custom text size', `Size in pixels (${CUSTOM_SIZE.min}-${CUSTOM_SIZE.max})`, { value: typeof preset.config.size === 'number' ? String(preset.config.size) : '', max: 3, placeholder: '28' }));
                return;
            }
            if (action === 'color' && (value === 'primary' || value === 'secondary')) {
                const current = normalizeConfig(preset.config)[value];
                await interaction.showModal(modal(cid.build(NS, `m_${value}`, userId, preset.id), `Set ${value} color`, 'Hex colour', { value: current ?? '', placeholder: '#ff66aa', max: 9 }));
                return;
            }
            await interaction.deferUpdate();
            let row = preset;
            switch (action) {
                case 'scene': row = await saveConfig(preset, { scene: value }); break;
                case 'font': row = await saveConfig(preset, { font: value }); break;
                case 'size': row = await saveConfig(preset, { size: value }); break;
                case 'effects': row = await saveConfig(preset, { effects: interaction.values }); break;
                case 'color':
                    row = await saveConfig(preset, value === 'random'
                        ? randomColours(normalizeConfig(preset.config).scene)
                        : { primary: null, secondary: null });
                    break;
                case 'preset': {
                    const target = await getPreset(userId, value);
                    if (!target)
                        throw new NotFoundError('That preset is gone.');
                    row = target;
                    break;
                }
                default:
                    logger.debug({ action }, 'unknown quote control');
                    return;
            }
            await show(row);
        },
    });
}
