/**
 * People's own AI keys ("bring your own key"; hesis, 2026-11-26: "make it so people can link their own api key to
 * bounty, so when they use /ai ask it detects the model and company logo, and responds with that model").
 *
 *   linkKey(userId, key)   finds the provider from the key's shape, asks the provider for its models (which is
 *                          also the check that the key works), picks a sensible default model, and stores it
 *   linkedKey(userId)      the stored link, or null; the key stays encrypted until a request needs it
 *   ownChat(link, …)       a request with the person's key and model: { text, thoughts, model }
 *
 * Providers: Anthropic, OpenAI, Google (Gemini), xAI, Groq, OpenRouter, DeepSeek and Mistral.
 *
 * Keys are stored with AES-256-GCM. The encryption key comes from BYOK_SECRET in .env, or, when that isn't set,
 * DASHBOARD_SHARED_SECRET or DISCORD_CLIENT_SECRET (so it works on hosts that have not added one). Changing that
 * secret makes stored keys unreadable: people are then asked to link theirs again, nothing breaks. A key is never
 * logged, never shown again (only its last four characters) and never sent anywhere but its own provider.
 *
 * `thoughts` are the model's own thinking where the provider returns it: Anthropic (extended thinking), Gemini
 * (thought summaries), DeepSeek's reasoner and OpenRouter/Groq reasoning models. Others return none.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { AiError, endCleanly } from './ai.js';
import { logger } from './logger.js';

export const PROVIDERS = {
    anthropic: { label: 'Anthropic', base: 'https://api.anthropic.com/v1' },
    openai: { label: 'OpenAI', base: 'https://api.openai.com/v1' },
    gemini: { label: 'Google', base: 'https://generativelanguage.googleapis.com/v1beta' },
    xai: { label: 'xAI', base: 'https://api.x.ai/v1' },
    groq: { label: 'Groq', base: 'https://api.groq.com/openai/v1' },
    openrouter: { label: 'OpenRouter', base: 'https://openrouter.ai/api/v1' },
    deepseek: { label: 'DeepSeek', base: 'https://api.deepseek.com/v1' },
    mistral: { label: 'Mistral', base: 'https://api.mistral.ai/v1' },
};

/* ------------------------------------------------------------------ keeping keys */
let cipherKey = null;
function secretKey() {
    if (cipherKey)
        return cipherKey;
    const secret = process.env.BYOK_SECRET || process.env.DASHBOARD_SHARED_SECRET || process.env.DISCORD_CLIENT_SECRET;
    if (!secret || secret.length < 16)
        return null;
    cipherKey = scryptSync(secret, 'bounty-byok-v1', 32);
    return cipherKey;
}
export const canStoreKeys = () => Boolean(secretKey());
function seal(plain) {
    const key = secretKey();
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${body.toString('base64')}`;
}
function open(sealed) {
    const key = secretKey();
    const [v, iv, tag, body] = String(sealed).split(':');
    if (v !== 'v1' || !key)
        return null;
    try {
        const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
        d.setAuthTag(Buffer.from(tag, 'base64'));
        return Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8');
    }
    catch {
        return null;
    }
}

/* ------------------------------------------------------------------ talking to providers */
const t = (ms) => AbortSignal.timeout(ms);
function headersFor(provider, key) {
    if (provider === 'anthropic')
        return { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
    if (provider === 'gemini')
        return { 'x-goog-api-key': key, 'content-type': 'application/json' };
    return { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(provider === 'openrouter' ? { 'http-referer': 'https://rival.cx', 'x-title': 'rival' } : {}) };
}
/** What a provider's refusal means, in words. Never echoes the key. */
function refusal(provider, status, body) {
    const who = PROVIDERS[provider]?.label ?? 'The provider';
    // Providers sometimes quote part of the key back ("sk-proj-****abcd"); none of it is repeated.
    const said = String(body?.error?.message ?? body?.message ?? body?.error ?? '')
        .replace(/\b(sk|key|AIza|gsk|xai|pplx|or)[-_\w*.]{4,}/gi, 'your key').slice(0, 160);
    if (status === 401 || status === 403)
        return `${who} refused your key. It may have been deleted, mistyped or limited to other models. Link a working one with /ai key.`;
    if (status === 402 || /credit|billing|quota|balance/i.test(said))
        return `${who} says your account is out of credit or over its limit${said ? `: ${said}` : '.'}`;
    if (status === 429)
        return `${who} is rate limiting your key. Try again in a minute.`;
    if (status === 404)
        return `${who} doesn't have that model for your key. Pick another with /ai key.`;
    return `${who} answered ${status}${said ? `: ${said}` : ''}.`;
}

/** The chat models a key can use, newest and most capable first. Throws AiError when the key doesn't work. */
async function listModels(provider, key) {
    const cfg = PROVIDERS[provider];
    const url = provider === 'gemini' ? `${cfg.base}/models?pageSize=200` : `${cfg.base}/models`;
    const res = await fetch(url, { headers: headersFor(provider, key), signal: t(10_000) }).catch(() => null);
    if (!res)
        throw new AiError(`${cfg.label} could not be reached. Try again in a minute.`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
        throw new AiError(refusal(provider, res.status, body));
    let ids = [];
    if (provider === 'gemini')
        ids = (body.models ?? []).filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent')).map((m) => String(m.name).replace(/^models\//, ''));
    else
        ids = (body.data ?? []).map((m) => String(m.id));
    return rank(provider, ids.filter((id) => chatModel(provider, id)));
}

const NOT_CHAT = /embed|embedding|whisper|tts|transcribe|audio|realtime|dall-e|image|moderation|search|similarity|edit|babbage|davinci|curie|ada|instruct|aqa|vision-preview|guard|veo|imagen|lyria|live|native-audio|computer-use|robotics|learnlm|gemma-3n|ocr|codestral-embed|rerank/i;
function chatModel(provider, id) {
    if (NOT_CHAT.test(id))
        return false;
    if (provider === 'openai')
        return /^(gpt-|o\d|chatgpt-)/.test(id);
    if (provider === 'anthropic')
        return /^claude/.test(id);
    if (provider === 'gemini')
        return /^gemini/.test(id);
    return true;
}
/** Bigger version numbers first; within a version the flagship first; mini/lite/nano and old previews later. */
function score(provider, id) {
    const s = id.toLowerCase();
    const nums = (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => n < 1000);
    const version = (nums[0] ?? 0) + (nums[1] && nums[1] < 10 && /\d[-.]\d/.test(s) ? nums[1] / 10 : 0);
    let tier = 0;
    if (/opus|pro|ultra|large|grok-4|reasoner/.test(s)) tier += provider === 'anthropic' ? 1 : 2;
    if (/sonnet|medium|turbo/.test(s)) tier += provider === 'anthropic' ? 2 : 1;
    if (/mini|lite|nano|small|haiku|flash-8b|instant|tiny/.test(s)) tier -= 2;
    if (/flash/.test(s)) tier -= 0.5;
    if (/preview|exp|beta|\d{4}-\d{2}-\d{2}|latest/.test(s)) tier -= 0.25;
    if (provider === 'openrouter' && /^(anthropic|openai|google)\//.test(s)) tier += 3;
    return version * 10 + tier;
}
const rank = (provider, ids) => [...new Set(ids)].sort((a, b) => score(provider, b) - score(provider, a));

/** Which providers a key could belong to, most likely first. */
function candidates(key) {
    if (/^sk-ant-/.test(key)) return ['anthropic'];
    if (/^(AIza[\w-]{20,}|AQ\.[\w-]{20,})$/.test(key)) return ['gemini'];
    if (/^xai-/.test(key)) return ['xai'];
    if (/^gsk_/.test(key)) return ['groq'];
    if (/^sk-or-/.test(key)) return ['openrouter'];
    if (/^sk-(proj|svcacct|admin)-/.test(key)) return ['openai'];
    if (/^sk-[a-f0-9]{32}$/.test(key)) return ['deepseek', 'openai'];
    if (/^sk-/.test(key)) return ['openai', 'deepseek'];
    if (/^[A-Za-z0-9]{32}$/.test(key)) return ['mistral'];
    return ['openai', 'mistral'];
}

/* ------------------------------------------------------------------ linking */
const cache = new Map();
const CACHE_MS = 60_000;

export async function linkedKey(userId) {
    const hit = cache.get(userId);
    if (hit && hit.at > Date.now() - CACHE_MS)
        return hit.row;
    const [row] = await db.select().from(schema.aiUserKeys).where(eq(schema.aiUserKeys.userId, String(userId))).limit(1).catch(() => []);
    const out = row ? { userId: row.userId, provider: row.provider, keyEnc: row.keyEnc, tail: row.keyTail, model: row.model, models: row.models ?? [], useOwn: row.useOwn } : null;
    cache.set(userId, { at: Date.now(), row: out });
    return out;
}
/** Is this person's own key switched on? */
export const usesOwnKey = async (userId) => Boolean((await linkedKey(userId))?.useOwn);

/** Checks and stores a key. Returns the link (without the key). Throws AiError with a reason. */
export async function linkKey(userId, raw) {
    const key = String(raw ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').replace(/^Bearer\s+/i, '');
    if (key.length < 20 || key.length > 300 || /\s/.test(key))
        throw new AiError('That doesn\'t look like an API key. Paste the whole key, with nothing around it.');
    if (!canStoreKeys())
        throw new AiError('Saving your own key isn\'t available right now. Try again later.');
    let found = null;
    let lastError = null;
    for (const provider of candidates(key)) {
        try {
            const models = await listModels(provider, key);
            if (models.length) {
                found = { provider, models };
                break;
            }
            lastError = new AiError(`${PROVIDERS[provider].label} accepted the key but lists no chat models for it.`);
        }
        catch (err) {
            lastError = err;
        }
    }
    if (!found)
        throw lastError instanceof AiError ? lastError : new AiError('That key didn\'t work with any provider rival knows.');
    const row = {
        userId: String(userId), provider: found.provider, keyEnc: seal(key), keyTail: key.slice(-4), model: found.models[0],
        models: found.models.slice(0, 60), useOwn: true, updatedAt: new Date(),
    };
    await db.insert(schema.aiUserKeys).values(row).onConflictDoUpdate({ target: schema.aiUserKeys.userId, set: row });
    cache.delete(String(userId));
    logger.info({ userId, provider: found.provider, models: found.models.length }, 'ai key linked');
    return linkedKey(userId);
}
export async function setModel(userId, model) {
    const link = await linkedKey(userId);
    if (!link || !link.models.includes(model))
        throw new AiError('Pick one of the models listed for your key.');
    await db.update(schema.aiUserKeys).set({ model, updatedAt: new Date() }).where(eq(schema.aiUserKeys.userId, String(userId)));
    cache.delete(String(userId));
    return linkedKey(userId);
}
export async function setUseOwn(userId, on) {
    await db.update(schema.aiUserKeys).set({ useOwn: Boolean(on), updatedAt: new Date() }).where(eq(schema.aiUserKeys.userId, String(userId)));
    cache.delete(String(userId));
    return linkedKey(userId);
}
export async function unlinkKey(userId) {
    await db.delete(schema.aiUserKeys).where(eq(schema.aiUserKeys.userId, String(userId)));
    cache.delete(String(userId));
}

/* ------------------------------------------------------------------ asking */
const anthropicContent = (m) => (m.images?.length
    ? [...m.images.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.data } })), { type: 'text', text: m.content || ' ' }]
    : m.content || ' ');
const openaiContent = (m) => (m.images?.length
    ? [{ type: 'text', text: m.content || ' ' }, ...m.images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.data}` } }))]
    : m.content || ' ');

async function post(url, headers, body, ms) {
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: t(ms) }).catch((err) => ({ failed: err }));
    if (res.failed)
        return { status: 0, body: { error: { message: res.failed?.name === 'TimeoutError' ? 'it took too long to answer' : 'it could not be reached' } } };
    return { status: res.status, body: await res.json().catch(() => ({})) };
}

/**
 * When a provider refuses a request because the answer size asked for is more than the model allows, the size it
 * does allow (read from its refusal), else null.
 */
function allowedMax(r, sent) {
    if (r.status !== 400)
        return null;
    const said = JSON.stringify(r.body ?? '');
    if (!/max_?(completion_|output_)?tokens|maxOutputTokens|output tokens/i.test(said))
        return null;
    const sizes = [...said.matchAll(/\b(\d{3,7})\b/g)].map((m) => Number(m[1])).filter((n) => n >= 512 && n < sent);
    return sizes.length ? Math.max(...sizes) : null;
}
/** Sends with room for `max` tokens; a model that allows less is asked again with what it allows. */
async function sized(send, max) {
    const r = await send(max);
    const cap = allowedMax(r, max);
    return cap ? send(cap) : r;
}
/** Which way of asking for thinking each Claude model took, so later requests don't repeat a refused one. */
const claudeThinking = new Map();
const outOfRoom = (who) => new AiError(`${who} ran out of room before it finished answering. Try a shorter ask.`);

/**
 * One request with the person's key. `messages` is [{ role, content, images? }]. With `thinking`, the model's own
 * thinking is asked for where the provider offers it; a provider or model that refuses that is asked again without.
 * Returns { text, thoughts, model }.
 *
 * Thinking counts towards the answer size on every provider, and current models think whether asked to or not, so
 * each request leaves room for it on top of `maxTokens`.
 */
export async function ownChat(link, { system = '', messages, maxTokens = 1500, thinking = false, model = null, timeoutMs = 120_000 }) {
    const key = open(link.keyEnc);
    if (!key)
        throw new AiError('rival can\'t read your saved key any more (its settings changed). Link it again with /ai key.');
    const provider = link.provider;
    const cfg = PROVIDERS[provider];
    const use = model ?? link.model;
    const headers = headersFor(provider, key);

    if (provider === 'anthropic') {
        const base = { model: use, system, messages: messages.map((m) => ({ role: m.role, content: anthropicContent(m) })) };
        const budget = Math.min(4000, Math.max(1024, Math.floor(maxTokens / 3)));
        // Anthropic's models differ in how thinking is asked for (docs: build-with-claude/thinking, the table):
        //  - Claude 5 and Opus 4.7/4.8 take "adaptive" and refuse a set budget; they hide the thinking text unless
        //    a summary is asked for, and the Claude 5 models think even when nothing is asked.
        //  - Claude 4.5 and older take a set budget ("enabled") and refuse "adaptive".
        const shapes = {
            adaptive: (max) => ({ ...base, max_tokens: max, thinking: { type: 'adaptive', display: 'summarized' } }),
            enabled: (max) => ({ ...base, max_tokens: max, thinking: { type: 'enabled', budget_tokens: Math.max(1024, Math.min(budget, max - 512)) } }),
            none: (max) => ({ ...base, max_tokens: max }),
        };
        const room = { adaptive: maxTokens + 8000, enabled: maxTokens + budget, none: maxTokens + 6000 };
        const known = claudeThinking.get(use);
        const all = ['adaptive', 'enabled', 'none'];
        const order = !thinking ? ['none'] : known ? [known, ...all.filter((m) => m !== known)] : all;
        let r;
        for (const mode of order) {
            r = await sized((max) => post(`${cfg.base}/messages`, headers, shapes[mode](max), timeoutMs), room[mode]);
            if (r.status !== 400) {
                if (thinking && r.status === 200)
                    claudeThinking.set(use, mode);
                break;
            }
        }
        if (r.status !== 200)
            throw new AiError(refusal(provider, r.status, r.body));
        const blocks = r.body.content ?? [];
        const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
        if (!text && r.body.stop_reason === 'max_tokens')
            throw outOfRoom(cfg.label);
        return {
            text: r.body.stop_reason === 'max_tokens' ? endCleanly(text) : text,
            thoughts: blocks.filter((b) => b.type === 'thinking' && b.thinking).map((b) => String(b.thinking).trim()),
            model: r.body.model ?? use,
        };
    }

    if (provider === 'gemini') {
        const contents = messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [...(m.images ?? []).map((img) => ({ inlineData: { mimeType: img.mime, data: img.data } })), { text: m.content || ' ' }],
        }));
        const body = (max, extra = {}) => ({ systemInstruction: system ? { parts: [{ text: system }] } : undefined, contents, generationConfig: { maxOutputTokens: max, ...extra } });
        const url = `${cfg.base}/models/${encodeURIComponent(use)}:generateContent`;
        let r = thinking ? await sized((max) => post(url, headers, body(max, { thinkingConfig: { includeThoughts: true } }), timeoutMs), maxTokens + 6000) : null;
        if (!r || r.status === 400)
            r = await sized((max) => post(url, headers, body(max), timeoutMs), maxTokens + 4000);
        if (r.status !== 200)
            throw new AiError(refusal(provider, r.status, r.body));
        const cand = r.body.candidates?.[0] ?? {};
        const parts = cand.content?.parts ?? [];
        const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
        if (!text && cand.finishReason === 'MAX_TOKENS')
            throw outOfRoom(cfg.label);
        return { text: cand.finishReason === 'MAX_TOKENS' ? endCleanly(text) : text, thoughts: parts.filter((p) => p.text && p.thought).map((p) => p.text.trim()), model: use };
    }

    // OpenAI and the providers that speak its language.
    const msgs = [...(system ? [{ role: 'system', content: system }] : []), ...messages.map((m) => ({ role: m.role, content: openaiContent(m) }))];
    const fields = provider === 'openai' ? ['max_completion_tokens', 'max_tokens'] : ['max_tokens', 'max_completion_tokens'];
    const send = (field) => sized((max) => post(`${cfg.base}/chat/completions`, headers, { model: use, messages: msgs, [field]: max }, timeoutMs), maxTokens + 3000);
    let r = await send(fields[0]);
    // Newer OpenAI models want the size under one name and older ones under the other.
    if (r.status === 400 && /max_tokens|max_completion_tokens/.test(JSON.stringify(r.body)))
        r = await send(fields[1]);
    if (r.status !== 200)
        throw new AiError(refusal(provider, r.status, r.body));
    const choice = r.body.choices?.[0] ?? {};
    const msg = choice.message ?? {};
    const text = (Array.isArray(msg.content) ? msg.content.map((c) => c.text ?? '').join('') : String(msg.content ?? '')).trim();
    if (!text && choice.finish_reason === 'length')
        throw outOfRoom(cfg.label);
    const reasoning = msg.reasoning_content ?? msg.reasoning ?? null;
    return { text: choice.finish_reason === 'length' ? endCleanly(text) : text, thoughts: reasoning ? [String(reasoning).trim()] : [], model: r.body.model ?? use };
}

/** For a test: what the key shape suggests, without any request. */
export const _test = { candidates, rank, chatModel };
