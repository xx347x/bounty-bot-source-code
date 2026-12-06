/**
 * Runs an AI request and shows it as a card, and handles the buttons on those cards.
 *
 * Every `,ai` command builds a "job" (a plain object: what to ask, how to title the answer)
 * and hands it to startJob(). Keeping the request as data is what lets the buttons work:
 *
 *   [Reply 1/3]            opens a box for a follow-up; the answer comes as a new card
 *   [Try <model>] [Retry]  re-run the saved job when a model is down
 *
 * Jobs that need a button later are saved in Redis for 15 minutes (see savePending).
 */
import { ActionRowBuilder, AttachmentBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { cid } from '../../core/client.js';
import { UsageError } from '../../core/errors.js';
import { logger } from '../../core/logger.js';
import { AiError, ModelUnavailable, SYSTEM, chat, clean, fetchImage, image, plannedImageModel, plannedModel } from '../../core/ai.js';
import { linkedKey, ownChat } from '../../core/byok.js';
import { prefsOf } from './models.js';
import { personaPrompt } from './config.js';
import { OWN_QUOTA, loadPending, memoryKey, remember, remembered, savePending, useQuota } from './shared.js';
import { MAX_REPLIES, NS, answerCards, errorCard, imageCard, outageCard, thinkingCard } from './ui.js';
import { SHOW_PROMPT, gather, logExtras, splitShow, wanted } from './rich.js';

/* -------------------------------------------------------------- jobs */

/** Infinity does not survive JSON, so unlimited is written down as a flag. */
const packQuota = (q) => (q ? { unlimited: q.left === Infinity, left: q.left === Infinity ? 0 : q.left, limit: q.limit === Infinity ? 0 : q.limit, premium: Boolean(q.premium), own: Boolean(q.own) } : null);
const unpackQuota = (p) => (p ? (p.unlimited ? { left: Infinity, limit: Infinity, premium: true, own: Boolean(p.own) } : p) : null);
/** The person's own key, when it is linked and switched on (core/byok.js). Only conversations use it. */
const ownKeyFor = async (job) => (job.kind === 'ask' ? await linkedKey(job.userId).catch(() => null) : null);

/** A chat with memory: `,ai ask` and the Reply button. `n` is which reply the button will offer. */
export async function askJob({ userId, channelId, question, imageUrls = [], context = '', n = 1 }) {
    const key = memoryKey(channelId, userId);
    const history = await remembered(key);
    const content = `${context}${question || 'What is in this image?'}`;
    return {
        kind: 'ask', userId, channelId, n,
        title: question || 'What is in this image?',
        // 2,000 tokens (was the 900 default): room for a full answer; one that still runs over is carried on (core/ai.js).
        chat: { messages: [...history, { role: 'user', content }], imageUrls, vision: imageUrls.length > 0, maxTokens: 2000 },
        memory: { key, user: content },
    };
}

/** One-shot text jobs (explain, rewrite, summarize, describe): no memory, no Reply button. */
export const textJob = ({ kind, userId, channelId, title, system, maxTokens, content, imageUrls = [], usePicked = true }) => ({
    kind, userId, channelId, title,
    chat: { system, maxTokens, messages: [{ role: 'user', content }], imageUrls, vision: imageUrls.length > 0, usePicked },
});

export const imageJob = ({ userId, channelId, prompt }) => ({ kind: 'image', userId, channelId, title: prompt, image: { prompt } });

/** The model that will answer first, so the thinking card can name it. */
async function modelFor(job, { fallback = false } = {}) {
    const own = await ownKeyFor(job);
    if (own?.useOwn)
        return own.model;
    const prefs = await prefsOf(job.userId);
    if (job.kind === 'image')
        return plannedImageModel(fallback ? null : prefs.imageModel);
    const picked = !fallback && job.chat.usePicked !== false ? prefs.model : null;
    return plannedModel({ model: picked, vision: job.chat.vision });
}

/** Does the work. Returns { first, more } (card payloads) or throws. */
async function produce(job, { fallback = false } = {}) {
    const q = unpackQuota(job.q);
    const prefs = await prefsOf(job.userId);

    if (job.kind === 'image') {
        const img = await image(job.image.prompt, { model: fallback ? null : prefs.imageModel });
        const ext = img.mime.includes('png') ? 'png' : img.mime.includes('webp') ? 'webp' : 'jpg';
        const file = new AttachmentBuilder(img.buffer, { name: `bounty-ai.${ext}` });
        return { first: imageCard({ prompt: job.image.prompt, model: img.source, q, image: `attachment://bounty-ai.${ext}`, files: [file] }), more: [] };
    }

    const images = [];
    for (const url of job.chat.imageUrls ?? []) {
        const img = await fetchImage(url);
        if (img)
            images.push(img);
    }
    if (job.chat.imageUrls?.length && !images.length)
        throw new AiError('I could not load that image. Try sending it again.');
    const last = job.chat.messages.length - 1;
    const messages = job.chat.messages.map((m, i) => (i === last && images.length ? { ...m, images } : m));
    const picked = !fallback && job.chat.usePicked !== false ? prefs.model : null;
    // Premium answers can run about twice as long.
    const maxTokens = q?.premium ? Math.round((job.chat.maxTokens ?? 900) * 2) : job.chat.maxTokens;
    // A conversation follows the person's `/ai config`, and may show a map, a picture or links (rich.js);
    // one-shot jobs (summarize, rewrite…) have their own brief.
    const asking = job.kind === 'ask';
    const persona = asking ? [personaPrompt(prefs), SHOW_PROMPT].filter(Boolean).join('\n\n') : '';
    // With their own key linked and on, the person's own model answers, on their account.
    const own = await ownKeyFor(job);
    const res = own?.useOwn
        ? await ownChat(own, { system: `${SYSTEM}\n\n${persona}`, messages, maxTokens: maxTokens ?? 1500 }).then((r) => ({ text: clean(r.text), model: r.model }))
        : await chat({ messages, system: job.chat.system, maxTokens, vision: images.length > 0, model: picked, askFallback: !fallback, persona,
            // The answer cards split a long answer over several cards (ui.js), so a long answer is not cut short here.
            maxChars: asking ? 10_000 : 3900 });
    if (!res.text)
        throw new AiError('The AI sent back an empty answer. Try again.');
    let text = res.text;
    let extras = null;
    if (asking) {
        const split = splitShow(res.text);
        text = split.text;
        const show = wanted(split.show, job.title);
        extras = await gather(show);
        logExtras(show, extras);
        if (!text && !extras)
            throw new AiError('The AI sent back an empty answer. Try again.');
    }
    if (job.memory)
        await remember(job.memory.key, { role: 'user', content: job.memory.user }, { role: 'assistant', content: text });
    return answerCards({
        title: job.title, text, model: res.model, q, extras,
        reply: asking ? { owner: job.userId, n: job.n ?? 1 } : null,
    });
}

/**
 * Runs the job and puts the result on screen with `edit`; any further cards go through `send`.
 * Returns true when an answer was shown, false when a failure card was.
 */
async function settle(job, edit, send, opts) {
    try {
        const { first, more } = await produce(job, opts);
        await edit(first);
        for (const extra of more)
            await send(extra);
        return true;
    }
    catch (err) {
        if (err instanceof UsageError)
            throw err;
        const token = await savePending(job);
        if (err instanceof ModelUnavailable)
            await edit(outageCard({ token, fallback: err.fallback }));
        else if (err instanceof AiError)
            await edit(errorCard(err.message, token));
        else {
            logger.warn({ err: err?.message }, 'ai job failed');
            await edit(errorCard('Something went wrong. Try again in a minute.', token));
        }
        return false;
    }
}

/**
 * For a command: shows "<model> is thinking..", then swaps it for the answer.
 * `quota` is what useQuota returned, for the usage count in the small print.
 */
export async function startJob(ctx, job, quota) {
    job.q = packQuota(quota);
    // Used as an app in a server bounty isn't in, there is no channel: everything goes through the reply.
    await ctx.channel?.sendTyping?.().catch(() => undefined);
    const placeholder = await ctx.send(thinkingCard(await modelFor(job), job.kind === 'image' ? 'drawing' : 'thinking'));
    const edit = (payload) => (placeholder?.edit ? placeholder.edit(payload) : Promise.reject(new Error('no message'))).catch(() => ctx.send(payload));
    return settle(job, edit, (payload) => (ctx.channel?.send ? ctx.channel.send(payload) : ctx.send(payload)));
}

/* --------------------------------------------------------- buttons */

const say = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

/** Greys out the Reply button on the card that was answered, so one card is not answered twice. */
async function retire(message) {
    try {
        const rows = message.components.map((c) => c.toJSON());
        const bottom = rows[rows.length - 1];
        if (bottom?.type !== 1)
            return;
        bottom.components = bottom.components.map((b) => ({ ...b, disabled: true }));
        await message.edit({ components: rows, flags: MessageFlags.IsComponentsV2, keepIcons: true });
    }
    catch (err) {
        logger.debug({ err: err?.message }, 'could not grey out the reply button');
    }
}

export function registerAiChat(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, a, b]) {
            /* [Reply n/3]: ask what the follow-up is */
            if (action === 'reply' && interaction.isButton()) {
                if (interaction.user.id !== a)
                    return say(interaction, `Only <@${a}> can reply to this. Start your own with \`/ai\`.`);
                const modal = new ModalBuilder().setCustomId(cid.build(NS, 'send', a, b)).setTitle(`Reply ${b}/${MAX_REPLIES}`)
                    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel('Your reply')
                        .setStyle(TextInputStyle.Paragraph).setMinLength(1).setMaxLength(2000).setRequired(true)));
                return interaction.showModal(modal);
            }

            /* the box was filled in: answer as a new card */
            if (action === 'send' && interaction.isModalSubmit()) {
                const n = Number(b) || 1;
                if (interaction.user.id !== a || n > MAX_REPLIES)
                    return say(interaction, 'That reply is not available.');
                const q = (await linkedKey(a).catch(() => null))?.useOwn ? OWN_QUOTA : await useQuota(a, 'text');
                if (!q.ok)
                    return say(interaction, `You have used all ${q.limit} AI requests for today. It resets 24 hours after your first one.`);
                const job = await askJob({ userId: a, channelId: interaction.channelId, question: interaction.fields.getTextInputValue('text').trim(), n: n + 1 });
                job.q = packQuota(q);
                await interaction.reply({ ...thinkingCard(await modelFor(job)), allowedMentions: { parse: [] } });
                const ok = await settle(job, (p) => interaction.editReply(p), (p) => interaction.followUp(p));
                if (ok && interaction.isFromMessage?.())
                    await retire(interaction.message);
                return;
            }

            /* [Try <model>] and [Retry]: run the saved job again */
            if ((action === 'fallback' || action === 'retry') && interaction.isButton()) {
                const job = await loadPending(a);
                if (!job)
                    return say(interaction, 'That request expired. Ask again.');
                if (interaction.user.id !== job.userId)
                    return say(interaction, `Only <@${job.userId}> can use these buttons.`);
                const fallback = action === 'fallback';
                await interaction.deferUpdate();
                await interaction.editReply(thinkingCard(await modelFor(job, { fallback }), job.kind === 'image' ? 'drawing' : 'thinking'));
                await settle(job, (p) => interaction.editReply(p), (p) => interaction.followUp(p), { fallback });
            }
        },
    });
}
