/**
 * `/ai models`: pick which AI answers you.
 *
 * One Components V2 panel, visible to the channel but usable only by the person who opened
 * it. It has one dropdown per company (four companies a page, with Previous / Next), each
 * listing that company's models. Picking a text model changes what `/ai ask`, `summarize`,
 * `explain`, `rewrite` and mentions use for that person; picking an image model changes
 * `/ai image`. The choice is saved per person, and "Reset" goes back to the bot's default.
 *
 * The models come from core/aimodels.js and are reached through AI_API_KEY + AI_BASE_URL.
 */
import { premiumOff } from '../../core/premium.js';
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SeparatorBuilder, SeparatorSpacingSize,
    StringSelectMenuBuilder, StringSelectMenuOptionBuilder,
} from 'discord.js';
import { eq } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { card } from '../../core/branding.js';
import { emoji } from '../../core/emoji.js';
import { UpstreamError } from '../../core/errors.js';
import { PAGE_SIZE, UNSUPPORTED, aiPlan, endpointLabel, findModel, menuCompanies, onNavy, refreshFreeModels } from '../../core/aimodels.js';
import { hasIcon } from '../../core/emoji.js';
import { isPremiumUser } from '../../core/premium.js';
import { db, schema } from '../../db/index.js';
import { logger } from '../../core/logger.js';

const NS = 'aimodels';
const T = schema.aiModelPrefs;

/* ----------------------------------------------------------------- storage */

/**
 * `{ model, imageModel }` for a person; empty values when they never picked (or the database is down).
 * A saved model that is no longer usable (Premium ran out, or the bot's NavyAI plan cannot call it) is
 * treated as "bot default", so an answer never fails because of an old choice.
 */
export async function prefsOf(userId) {
    try {
        const [row] = await db.select().from(T).where(eq(T.userId, userId)).limit(1);
        const ok = async (id) => {
            if (!id)
                return null;
            const m = findModel(id);
            // Gone from the menu (the endpoint does not list it, e.g. a NavyAI model from before) or not callable.
            if (!m || !m.available)
                return null;
            if (m?.pro && !(await isPremiumUser(userId)))
                return null;
            return id;
        };
        return {
            model: await ok(row?.model ?? null), imageModel: await ok(row?.imageModel ?? null),
            // `/ai config` (see ./config.js). Null means the default.
            style: row?.style ?? null, tone: row?.tone ?? null, language: row?.language ?? null, instructions: row?.instructions ?? null,
        };
    }
    catch (err) {
        logger.debug({ err: err?.message }, 'could not read AI model preference');
        return { model: null, imageModel: null, style: null, tone: null, language: null, instructions: null };
    }
}

/** The menus: one per company, and a company with more than 25 models gets a second menu. */
function menus() {
    const out = [];
    for (const c of menuCompanies()) {
        for (let i = 0; i < c.models.length; i += 25)
            out.push({ ...c, part: i / 25, models: c.models.slice(i, i + 25), parts: Math.ceil(c.models.length / 25) });
    }
    return out;
}
const pages = () => Math.max(1, Math.ceil(menus().length / PAGE_SIZE));

export async function savePrefs(userId, changes) {
    const values = { userId, ...changes, updatedAt: new Date() };
    await db.insert(T).values(values).onConflictDoUpdate({ target: T.userId, set: { ...changes, updatedAt: values.updatedAt } });
}

/* ------------------------------------------------------------------- panel */

const modelOption = (id, kind, flags, selected, companyKey) => {
    const pro = String(flags ?? '').includes('pro');
    const o = new StringSelectMenuOptionBuilder().setLabel(id).setValue(id)
        .setDescription(`${kind === 'image' ? 'Image model (used by /ai image)' : 'Text model'}${pro && !premiumOff() ? ' · Premium' : ''}`)
        // The company's logo when it has been uploaded, otherwise a chat / image icon.
        .setEmoji(emoji(hasIcon(`ai_${companyKey}`) ? `ai_${companyKey}` : (kind === 'image' ? 'image' : 'chat')));
    if (selected)
        o.setDefault(true);
    return o;
};

/** The whole message for one page of companies. */
export function buildPanel(owner, page, prefs) {
    const last = pages() - 1;
    page = Math.min(Math.max(Number(page) || 0, 0), last);
    const companies = menus().slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
    const id = (action, ...args) => cid.build(NS, action, owner.id, ...args);

    const built = card({
        sections: [
            [
                `## ${emoji('sparkle2')} AI models`,
                `${emoji('chat')} **Text:** ${prefs.model ? `\`${prefs.model}\`` : 'bot default'}   ${emoji('image')} **Images:** ${prefs.imageModel ? `\`${prefs.imageModel}\`` : 'bot default'}`,
                `Pick a model${onNavy() ? ' from any company' : ''}. A text model is used by \`/ai ask\`, \`summarize\`, \`explain\`, \`rewrite\` and when you mention me; an image model is used by \`/ai image\`.`,
                premiumOff() || !menuCompanies().some((c) => c.models.some(([id]) => findModel(id)?.pro)) ? null
                    : `${emoji('crown')} Models marked **Premium** need rival Premium: \`/premium buy\`.`,
                !onNavy() ? (menuCompanies().length
                    ? `-# Every model rival's AI service (${endpointLabel()}) offers: ${menuCompanies().reduce((n, c) => n + c.models.length, 0)} model${menuCompanies().reduce((n, c) => n + c.models.length, 0) === 1 ? '' : 's'}.`
                    : `-# The model list is loading. Try \`/ai models\` again in a few seconds.`)
                    : aiPlan() === 'free' ? `-# Every model here is free on NavyAI (${menuCompanies().reduce((n, c) => n + c.models.length, 0)} models).` : null,
                `-# Page ${page + 1} of ${last + 1} · ${companies.map((c) => (c.parts > 1 ? `${c.label} ${c.part + 1}/${c.parts}` : c.label)).join(', ')}${onNavy() ? `\n-# Voice, transcription, embedding and moderation models (${UNSUPPORTED.length}) are not listed: they cannot chat.` : ''}`,
            ].join('\n'),
        ],
    });
    const container = built.components[0];
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));

    for (const company of companies) {
        // A single-choice menu can show only one choice as picked: the text model, or else the image model.
        const current = company.models.find(([m]) => m === prefs.model)?.[0] ?? company.models.find(([m]) => m === prefs.imageModel)?.[0];
        container.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(id('pick', page, company.key, company.part))
            .setPlaceholder((current ? `${company.label}: ${current}` : `${company.label}${company.parts > 1 ? ` (${company.part + 1}/${company.parts})` : ''} · ${company.models.length} model${company.models.length === 1 ? '' : 's'}`).slice(0, 150))
            .setMinValues(1).setMaxValues(1)
            .addOptions(company.models.map(([m, kind]) => modelOption(m, kind, findModel(m)?.pro ? 'pro' : '', m === current, company.key)))));
    }
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(id('page', page - 1)).setLabel('Previous').setEmoji(emoji('back')).setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
        new ButtonBuilder().setCustomId(id('page', page + 1)).setLabel('Next').setEmoji(emoji('next')).setStyle(ButtonStyle.Secondary).setDisabled(page >= last),
        new ButtonBuilder().setCustomId(id('reset', page)).setLabel('Reset to default').setEmoji(emoji('reset')).setStyle(ButtonStyle.Danger)
            .setDisabled(!prefs.model && !prefs.imageModel),
    ));
    return { components: built.components, flags: MessageFlags.IsComponentsV2 };
}

/** The first message, for `/ai models`. */
export async function openPanel(ctx) {
    if (!process.env.AI_API_KEY)
        throw new UpstreamError('Model choice is not set up on this bot yet.', 'The host adds AI_API_KEY and AI_BASE_URL to bounty/.env.');
    // The endpoint's list is read at start-up; if that has not answered yet, wait a moment for it.
    await Promise.race([refreshFreeModels().catch(() => null), new Promise((r) => setTimeout(r, 4000))]);
    return ctx.send(buildPanel(ctx.author, 0, await prefsOf(ctx.author.id)));
}

/* ---------------------------------------------------------------- handlers */

const ephemeral = (interaction, content) => (interaction.deferred || interaction.replied
    ? interaction.followUp({ content, flags: MessageFlags.Ephemeral })
    : interaction.reply({ content, flags: MessageFlags.Ephemeral }));

export function registerAiModels(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, ownerId, page, companyKey]) {
            // Everyone can see the panel; only the person who opened it can use it.
            if (interaction.user.id !== ownerId) {
                await ephemeral(interaction, `That panel belongs to <@${ownerId}>. Run \`/ai models\` to pick your own.`);
                return;
            }
            await interaction.deferUpdate();
            let prefs = await prefsOf(ownerId);

            if (action === 'pick' && interaction.isAnySelectMenu()) {
                const picked = findModel(interaction.values[0]);
                const company = menuCompanies().find((c) => c.key === companyKey);
                // The value must be a model that company's menu really offers.
                if (!picked || !picked.available || !company?.models.some(([m]) => m === picked.id)) {
                    await ephemeral(interaction, 'That model is not on the list.');
                    return;
                }
                if (picked.pro && !(await isPremiumUser(ownerId))) {
                    await ephemeral(interaction, `${emoji('crown')} **${picked.id}** is a Premium model. Get rival Premium with \`/premium buy\` to use Claude, GPT-6, Gemini 4 and the other top models.`);
                    await interaction.editReply(buildPanel(interaction.user, page, prefs));
                    return;
                }
                const changes = picked.kind === 'image' ? { imageModel: picked.id } : { model: picked.id };
                await savePrefs(ownerId, changes);
                prefs = { ...prefs, ...(picked.kind === 'image' ? { imageModel: picked.id } : { model: picked.id }) };
            }
            else if (action === 'reset' && interaction.isButton()) {
                await savePrefs(ownerId, { model: null, imageModel: null });
                prefs = { ...prefs, model: null, imageModel: null };
            }
            await interaction.editReply(buildPanel(interaction.user, page, prefs));
        },
    });
}
