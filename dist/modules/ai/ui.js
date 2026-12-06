/**
 * How every AI reply looks.
 *
 *   thinking   `••• ChatGPT is thinking..`, one small line in a card
 *   answer     a big title (what was asked), a rule, the answer, a rule, then small print:
 *              model · usage · "Results are AI generated" · Premium link.
 *              Chats also get a "Reply 1/3" button under the card.
 *   outage     "Our provider is facing an outage on this model. Try X as a fall-back?"
 *              with [Try X] and [Retry] inside the card
 *   error      the same card shape with just [Retry]
 *
 * Every payload sets `keepIcons`, because the bot otherwise strips its own icons from the
 * start of headings and small print (see undecorate in core/emoji.js).
 */
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags,
    SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder,
} from 'discord.js';
import { card } from '../../core/branding.js';
import { cid } from '../../core/client.js';
import { emoji } from '../../core/emoji.js';
import { findModel } from '../../core/aimodels.js';
import { providerName } from '../../core/ai.js';
import { chunks, fmtUsed } from './shared.js';
import { addExtras } from './rich.js';

export const NS = 'aichat';
/** How many follow-up replies one conversation card chain allows. */
export const MAX_REPLIES = 3;

const site = () => (process.env.PUBLIC_URL ?? 'https://rival.cx').replace(/\/$/, '');

/* ------------------------------------------------------------ model names */
const WORDS = {
    gpt: 'GPT', oss: 'OSS', glm: 'GLM', ai: 'AI', it: 'IT', deepseek: 'DeepSeek', minimax: 'MiniMax',
    mimo: 'MiMo', c4ai: 'C4AI', xai: 'xAI', chatgpt: 'ChatGPT', openai: 'OpenAI', navyai: 'NavyAI',
};
/** `gemini-3.1-flash-lite` → `Gemini 3.1 Flash Lite`. */
export function prettyModel(id) {
    if (!id)
        return 'AI';
    // Dated snapshots ("gpt-5-2026-08-01", "claude-3-5-sonnet-20241022") read as the model itself.
    // "anthropic/claude-sonnet-4.5" (OpenRouter) and "models/gemini-3-pro" are named by their last part.
    const words = String(id).split('/').pop().replace(/:latest$/, '').replace(/[-_@](20\d\d-?\d\d-?\d\d|\d{4})$/, '').split(/[-_:\s]+/).filter(Boolean)
        .map((w) => WORDS[w.toLowerCase()] ?? (/^\d/.test(w) ? w : w[0].toUpperCase() + w.slice(1)));
    /* "claude-sonnet-5-5" is Sonnet 5.5, not "5 5": short version numbers in a row join with a dot (dates stay apart) */
    const out = [];
    for (const w of words) {
        const last = out.at(-1);
        if (/^\d{1,2}$/.test(w) && last && /^\d{1,2}(\.\d{1,2})*$/.test(last))
            out[out.length - 1] = `${last}.${w}`;
        else
            out.push(w);
    }
    return out.join(' ');
}

/** The company a model id belongs to, as a lowercase key (`google`, `openai`…), or null. */
function companyKey(id) {
    const listed = findModel(id)?.key;
    if (listed)
        return listed;
    const m = String(id).toLowerCase();
    for (const [needle, key] of [['claude', 'anthropic'], ['gemini', 'google'], ['gemma', 'google'], ['gpt', 'openai'], ['llama', 'meta'], ['mistral', 'mistral'],
        ['codestral', 'mistral'], ['deepseek', 'deepseek'], ['qwen', 'qwen'], ['glm', 'zai'], ['grok', 'xai'], ['kimi', 'moonshot'], ['flux', 'bfl'],
        ['sonar', 'perplexity'], ['command', 'cohere'], ['minimax', 'minimax'], ['nemotron', 'nvidia'], ['mimo', 'xiaomi']])
        if (m.includes(needle))
            return key;
    return null;
}
/**
 * The company's logo when one has been uploaded as `ai_<company>` (drop `ai_google.png`,
 * `ai_openai.png`… into assets/icons and the bot uploads them), otherwise a sparkle.
 */
export function modelIcon(id) {
    const key = companyKey(id);
    const icon = key ? emoji(`ai_${key}`) : null;
    return icon && icon !== '▫️' ? icon : emoji('sparkle2');
}

/* ---------------------------------------------------------------- pieces */
const oneLine = (text, max) => {
    const t = String(text ?? '').replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
/** The big line at the top: what was asked. */
export const titleLine = (text) => `## ${oneLine(text, 150) || 'AI'}`;

/** Small print: logo and model, usage, the AI notice, and a Premium link for people on the free limit. */
export function footerLine(model, q) {
    const parts = [
        `${modelIcon(model)} ${prettyModel(model)}`,
        q ? (q.own ? 'Your own key' : fmtUsed(q)) : null,
        'Results are AI generated',
        q && !q.premium ? `[Premium](${site()}/premium.html) users get higher limits` : null,
    ];
    return `-# ${parts.filter(Boolean).join(' • ')}`;
}

const button = (customId, label, style) => new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);

/* ----------------------------------------------------------------- cards */
/** `••• Gemini 3.1 Flash Lite is thinking..` */
export function thinkingCard(model, verb = 'thinking') {
    // The company logo and an animated spinner while the model works.
    return { ...card({ sections: [`${emoji('loading')} ${modelIcon(model)} **${prettyModel(model)}** is ${verb}…`] }), keepIcons: true };
}

/**
 * A finished answer. `reply` is { owner, n } to add the "Reply n/3" button, or null.
 * Long answers go out as several cards; the first is returned as `first`, the rest as `more`.
 */
export function answerCards({ title, text, model, q, reply = null, image = null, files = null, extras = null }) {
    const parts = text ? chunks(text, 3300) : [''];
    const built = (i) => {
        const last = i === parts.length - 1;
        // The map, picture and links go with the last part of the answer, above the small print.
        const withExtras = last && extras;
        const payload = card({
            sections: [i === 0 ? titleLine(title) : null, parts[i], last && !withExtras ? footerLine(model, q) : null],
            image: i === 0 ? image : null,
        });
        if (withExtras) {
            const container = payload.components[0];
            addExtras(container, extras);
            container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
            container.addTextDisplayComponents(new TextDisplayBuilder().setContent(footerLine(model, q)));
        }
        if (last && reply && reply.n <= MAX_REPLIES) {
            payload.components.push(new ActionRowBuilder().addComponents(button(cid.build(NS, 'reply', reply.owner, reply.n), `Reply ${reply.n}/${MAX_REPLIES}`, ButtonStyle.Secondary)));
        }
        const attach = [...(i === 0 && files ? files : []), ...(withExtras ? extras.files : [])];
        return { ...payload, keepIcons: true, ...(attach.length ? { files: attach } : {}) };
    };
    return { first: built(0), more: parts.slice(1).map((_, i) => built(i + 1)) };
}

/** An image result: the prompt as the title, the picture, a rule, then the small print. */
export function imageCard({ prompt, model, q, image, files }) {
    const container = new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(titleLine(prompt)))
        .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(image)))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(footerLine(model, q)));
    return { components: [container], flags: MessageFlags.IsComponentsV2, files, keepIcons: true };
}

/** "Our provider (NavyAI) is currently facing an outage on this model." with [Try X] [Retry]. */
export function outageCard({ token, fallback }) {
    const row = new ActionRowBuilder().addComponents(
        button(cid.build(NS, 'fallback', token), `Try ${prettyModel(fallback)}`, ButtonStyle.Secondary),
        button(cid.build(NS, 'retry', token), 'Retry', ButtonStyle.Secondary),
    );
    return {
        ...card({
            sections: [`Our provider (${providerName()}) is currently facing an outage on this model.\nWould you like to try **${prettyModel(fallback)}** as a fall-back?`],
            buttons: row,
        }),
        keepIcons: true,
    };
}

/** Something else went wrong: say so, and offer Retry when the request was saved. */
export function errorCard(message, token = null) {
    const row = token ? new ActionRowBuilder().addComponents(button(cid.build(NS, 'retry', token), 'Retry', ButtonStyle.Secondary)) : null;
    return { ...card({ sections: [message], buttons: row }), keepIcons: true };
}
