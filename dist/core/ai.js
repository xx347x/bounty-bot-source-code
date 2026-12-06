/**
 * bounty's AI: one place that talks to every provider.
 *
 * Text goes to the first provider that answers, in this order:
 *   1. any OpenAI-compatible endpoint, if AI_API_KEY is set (navy: AI_BASE_URL=https://api.navy/v1)
 *   2. Google Gemini       GEMINI_API_KEYS  (model AI_GEMINI_MODEL, default gemini-3-flash-preview, then
 *                          every other Flash model the keys can use: Google counts its free limits per
 *                          model, so when one model is used up for the day the next still answers)
 *   3. Ollama Cloud        OLLAMA_API_KEYS  (model AI_OLLAMA_MODEL, default gemma4:31b)
 * Each list can hold several keys, comma separated. Keys take turns, and a key
 * that is rate-limited or refused is rested for a while so the next one is used.
 *
 * Images: the endpoint's image model (navy: flux.2-klein, or AI_ENDPOINT_IMAGE_MODEL),
 * then Gemini's image model when the keys have quota for it, otherwise the free
 * Pollinations service (no key; adds a small watermark).
 */
import { logger } from './logger.js';

export class AiError extends Error {
}

/**
 * The model the person picked did not answer. Carries the model that failed and the one
 * that would answer instead, so the command can ask "try that one?" rather than switching quietly.
 */
export class ModelUnavailable extends AiError {
    constructor(model, fallback) {
        super(`${model} is not answering right now.`);
        this.model = model;
        this.fallback = fallback;
    }
}

/** The OpenAI-compatible endpoint, without a trailing slash. */
const baseUrl = () => (process.env.AI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
const onNavy = () => {
    try {
        return /(^|\.)api\.navy$/i.test(new URL(baseUrl()).hostname);
    }
    catch {
        return false;
    }
};
/** gpt-4o-mini does not exist on navy, so a navy key without AI_MODEL gets a model navy has. */
/** Who the models are reached through, for "our provider (X) is facing an outage". */
export const providerName = () => {
    if (onNavy())
        return 'NavyAI';
    try {
        return new URL(baseUrl()).hostname.replace(/^(api|www)\./, '');
    }
    catch {
        return 'our AI provider';
    }
};
/**
 * Any other OpenAI-compatible endpoint (codeify.cc since 2026-11-28): its own /models list is read on the
 * first question and every six hours, and the model is picked from what it really serves, so AI_MODEL is not
 * needed. A model the endpoint says it does not have is skipped from then on.
 */
const endpointModels = { at: 0, ids: [], bad: new Set(), reading: null };
const NOT_CHAT_MODEL = /embed|whisper|tts|transcri|moderation|dall-e|image|imagen|flux|stable-diffusion|sdxl|realtime|audio|speech|veo|sora|rerank/i;
// The everyday chat models first: quick, cheap, good at short replies. Then anything that sounds like one.
const PREFERRED = [/^gpt-4o-mini$/, /^gpt-4\.1-mini$/, /^gpt-5(\.\d+)?-mini$/, /^gemini-[\d.]+-flash$/, /^gemini-flash(-latest)?$/, /claude.*haiku/, /^deepseek-(chat|v3)/, /^gpt-4o$/, /^gpt-4\.1$/, /-mini$/, /flash/, /^gpt-/, /claude/, /gemini/, /llama|qwen|mistral|deepseek/];
export async function refreshEndpointModels({ force = false } = {}) {
    const key = (process.env.AI_API_KEY ?? '').trim().replace(/^["'`]+|["'`]+$/g, '');
    if (!key || !process.env.AI_BASE_URL || onNavy())
        return endpointModels.ids;
    if (!force && endpointModels.at && Date.now() - endpointModels.at < 6 * 60 * 60_000)
        return endpointModels.ids;
    endpointModels.reading ??= (async () => {
        try {
            const res = await fetch(`${baseUrl()}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8_000) });
            const body = res.ok ? await res.json().catch(() => null) : null;
            const ids = (Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : []).map((m) => String(m?.id ?? m ?? '')).filter((id) => id && !NOT_CHAT_MODEL.test(id));
            endpointModels.at = Date.now();
            if (ids.length) {
                endpointModels.ids = ids;
                logger.info({ endpoint: baseUrl(), models: ids.length, ids: ids.slice(0, 15), using: defaultModel() }, 'ai endpoint models read');
            }
            else
                logger.warn({ endpoint: baseUrl(), status: res.status }, 'ai endpoint gave no model list; using AI_MODEL or gpt-4o-mini');
        }
        catch (err) {
            endpointModels.at = Date.now() - 6 * 60 * 60_000 + 10 * 60_000; // try again in ten minutes
            logger.warn({ endpoint: baseUrl(), err: err?.message }, 'ai endpoint model list could not be read');
        }
        finally {
            endpointModels.reading = null;
        }
        return endpointModels.ids;
    })();
    return endpointModels.reading;
}
function pickEndpointModel() {
    const ids = endpointModels.ids.filter((id) => !endpointModels.bad.has(id));
    for (const want of PREFERRED) {
        const hit = ids.find((id) => want.test(id));
        if (hit)
            return hit;
    }
    return ids[0] ?? 'gpt-4o-mini';
}
const defaultModel = () => process.env.AI_MODEL ?? (onNavy() ? 'gemini-2.5-flash' : pickEndpointModel());
const defaultImageModel = () => process.env.AI_ENDPOINT_IMAGE_MODEL ?? (onNavy() ? 'flux.2-klein' : null);
/**
 * When the endpoint refuses the key itself (no credit, a paused plan, a wrong
 * key), every message would be refused the same way, so the endpoint is left
 * alone for ten minutes and the reason is logged once instead of per message.
 */
let endpointRestUntil = 0;
const endpointResting = () => Date.now() < endpointRestUntil;
function endpointRefused(status, msg, model) {
    // "No such model": the next question gets another model from the endpoint's list.
    if ((status === 404 || status === 400) && /model/i.test(String(msg ?? '')) && model && !process.env.AI_MODEL) {
        endpointModels.bad.add(model);
        logger.warn({ status, model, reason: msg, next: defaultModel() }, 'ai endpoint does not have this model; using another');
        return;
    }
    if (status === 401 || status === 402 || status === 403) {
        // A paused plan or a billing wall does not lift in ten minutes: ask again in an hour, not every ten minutes.
        const minutes = /paused|billing|purchase|plan|credit/i.test(String(msg ?? '')) ? 60 : 10;
        if (!endpointResting())
            logger.warn({ status, reason: msg, endpoint: baseUrl() }, `ai endpoint refused the key; trying the other providers for ${minutes} minutes`);
        endpointRestUntil = Date.now() + minutes * 60_000;
        return;
    }
    logger.warn({ status, model, reason: msg }, 'ai endpoint refused');
}
const list = (name) => (process.env[name] ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/* ------------------------------------------------------------- key discovery */
/**
 * Keys are found under whatever name they were pasted with, not only the three names above.
 * Every .env entry whose name mentions an AI service (GEMINI_API_KEY, GEMINI_KEY_2, OPENAI_API_KEY,
 * GROQ_API_KEY, OPENROUTER_KEY, ANTHROPIC_API_KEY, …) or is a bare API_KEY / KEY_1 is read, split on
 * commas and spaces, and each key is sorted by its look (AIza… is Gemini, gsk_… is Groq, sk-or-… is
 * OpenRouter, sk-ant-… is Anthropic, xai-… is xAI, csk-… is Cerebras, nvapi-… is NVIDIA) or, when the
 * key itself does not say, by the name it was given. Quotes around a key are dropped.
 *
 * Providers other than Gemini and Ollama are reached through their OpenAI-compatible endpoints.
 * Each one's model can be changed with AI_<PROVIDER>_MODEL (AI_GROQ_MODEL=…).
 */
export const COMPAT = {
    openai: { label: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    openrouter: { label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', model: 'openrouter/auto' },
    groq: { label: 'Groq', base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
    anthropic: { label: 'Anthropic', base: 'https://api.anthropic.com/v1', model: 'claude-haiku-4-5' },
    xai: { label: 'xAI', base: 'https://api.x.ai/v1', model: 'grok-3-mini' },
    deepseek: { label: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    mistral: { label: 'Mistral', base: 'https://api.mistral.ai/v1', model: 'mistral-small-latest' },
    cerebras: { label: 'Cerebras', base: 'https://api.cerebras.ai/v1', model: 'llama-3.3-70b' },
    nvidia: { label: 'NVIDIA', base: 'https://integrate.api.nvidia.com/v1', model: 'meta/llama-3.3-70b-instruct' },
    together: { label: 'Together', base: 'https://api.together.xyz/v1', model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo' },
    navy: { label: 'NavyAI', base: 'https://api.navy/v1', model: 'gemini-2.5-flash' },
};
const AI_NAME = /GEMINI|GOOGLE_?AI|GENAI|OPENAI|OPEN_?ROUTER|GROQ|ANTHROPIC|CLAUDE|XAI|GROK|DEEPSEEK|MISTRAL|NAVY|OLLAMA|CEREBRAS|NVIDIA|TOGETHER|^AI_|_AI_|LLM|GPT/;
const NOT_AI = /^(DISCORD|HELPER|STRIPE|DATABASE|REDIS|LASTFM|NERVE|SPOTIFY|YOUTUBE|TWITCH|GITHUB|STEAM|WEATHER|GOOGLE_API_KEY$|GOOGLE_CSE|GENIUS|HENRIK|REDDIT|COINGECKO|SOUNDCLOUD|MICROLINK)/;
const KEYISH = /(API_?KEYS?|KEYS?|TOKENS?|SECRET)(_?\d+)?$/;
/** What a key is, from how it looks; null when it does not say. */
function kindOfKey(key) {
    if (/^AIza[\w-]{20,}$/.test(key)) return 'gemini';
    // Google's newer Gemini "auth keys" (AI Studio now only makes these).
    if (/^AQ\.[\w-]{20,}$/.test(key)) return 'gemini';
    // Ollama Cloud keys: 32 hex characters, a dot, then a 24-character secret.
    if (/^[0-9a-f]{32}\.[\w-]{20,}$/.test(key)) return 'ollama';
    if (/^sk-or-/.test(key)) return 'openrouter';
    if (/^gsk_/.test(key)) return 'groq';
    if (/^sk-ant-/.test(key)) return 'anthropic';
    if (/^xai-/.test(key)) return 'xai';
    if (/^csk-/.test(key)) return 'cerebras';
    if (/^nvapi-/.test(key)) return 'nvidia';
    return null;
}
/** What a key is, from the name it was saved under. */
function kindOfName(name) {
    const n = name.toUpperCase();
    for (const [re, kind] of [[/GEMINI|GOOGLE_?AI|GENAI/, 'gemini'], [/OLLAMA/, 'ollama'], [/OPEN_?ROUTER/, 'openrouter'], [/GROQ/, 'groq'], [/ANTHROPIC|CLAUDE/, 'anthropic'],
        [/XAI|GROK/, 'xai'], [/DEEPSEEK/, 'deepseek'], [/MISTRAL/, 'mistral'], [/CEREBRAS/, 'cerebras'], [/NVIDIA/, 'nvidia'], [/TOGETHER/, 'together'], [/NAVY/, 'navy'], [/OPENAI|GPT/, 'openai']]) {
        if (re.test(n))
            return kind;
    }
    return null;
}
let found = null;
let foundFrom = '';
/** { gemini: [keys], ollama: [keys], compat: { groq: [keys], … } }, worked out once per .env. */
export function discoveredKeys() {
    const sig = Object.keys(process.env).filter((k) => KEYISH.test(k) || AI_NAME.test(k)).sort().map((k) => `${k}=${(process.env[k] ?? '').length}`).join('|');
    if (found && sig === foundFrom)
        return found;
    const out = { gemini: [], ollama: [], compat: {} };
    const add = (kind, key) => {
        if (kind === 'gemini' || kind === 'ollama') {
            if (!out[kind].includes(key))
                out[kind].push(key);
        }
        else if (COMPAT[kind]) {
            out.compat[kind] ??= [];
            if (!out.compat[kind].includes(key))
                out.compat[kind].push(key);
        }
    };
    for (const [name, raw] of Object.entries(process.env)) {
        if (!raw || name === 'AI_API_KEY' || name === 'AI_BASE_URL' || /_(MODEL|URL|PLAN|VISION)$/.test(name) || NOT_AI.test(name))
            continue;
        const aiNamed = AI_NAME.test(name) && KEYISH.test(name);
        const bare = /^(API_?KEYS?|KEYS?)(_?\d+)?$/.test(name);
        if (!aiNamed && !bare)
            continue;
        for (const piece of String(raw).split(/[\s,;]+/)) {
            const key = piece.trim().replace(/^["'`]+|["'`]+$/g, '');
            if (key.length < 16)
                continue;
            const kind = kindOfKey(key) ?? (aiNamed ? kindOfName(name) : null);
            if (kind)
                add(kind, key);
        }
    }
    // An AI_API_KEY that is really a Gemini / Groq / … key, sent to the wrong address, goes to its own service.
    const main = (process.env.AI_API_KEY ?? '').trim().replace(/^["'`]+|["'`]+$/g, '');
    const mainKind = main ? kindOfKey(main) : null;
    if (mainKind && !process.env.AI_BASE_URL)
        add(mainKind, main);
    found = out;
    foundFrom = sig;
    return out;
}
/** Is AI_API_KEY usable as it is (not a key for another service with no AI_BASE_URL)? */
const mainKeyUsable = () => {
    const main = (process.env.AI_API_KEY ?? '').trim();
    return Boolean(main) && !(kindOfKey(main) && !process.env.AI_BASE_URL);
};
/** A one-line summary for the startup log and `,ai status`: "Gemini ×3, Groq ×1". */
export function keySummary() {
    const k = discoveredKeys();
    const parts = [];
    if (mainKeyUsable())
        parts.push(`${providerName()} (AI_API_KEY)`);
    if (k.gemini.length) parts.push(`Gemini ×${k.gemini.length}`);
    if (k.ollama.length) parts.push(`Ollama ×${k.ollama.length}`);
    for (const [kind, keys] of Object.entries(k.compat))
        parts.push(`${COMPAT[kind].label} ×${keys.length}`);
    return parts.join(', ') || 'none';
}
/** key → time it may be used again */
const resting = new Map();
const turn = new Map();
function keysFor(provider, envName) {
    const k = discoveredKeys();
    const keys = envName === 'GEMINI_API_KEYS' ? k.gemini : envName === 'OLLAMA_API_KEYS' ? k.ollama : (k.compat[envName] ?? list(envName));
    if (!keys.length)
        return [];
    const start = (turn.get(provider) ?? 0) % keys.length;
    turn.set(provider, start + 1);
    const now = Date.now();
    return [...keys.slice(start), ...keys.slice(0, start)].filter((k) => (resting.get(k) ?? 0) <= now);
}
const rest = (key, status) => resting.set(key, Date.now() + (status === 401 || status === 403 ? 30 * 60_000 : status === 429 ? 90_000 : 20_000));

/* ------------------------------------------------------------ Gemini's limits */
/**
 * Google counts Gemini's limits per model (and per Google project, not per key), and the free ones are
 * small: a model can be used up for the day while the others have every request left. So a "too many
 * requests" rests that key for that model only, never the whole key. It used to rest the key, which
 * meant one busy model stopped every other Gemini model from being tried at all.
 */
const restingModel = new Map(); // `${key}|${model}` -> time it may be used again
const missingModel = new Map(); // model -> time to try it again (Google said it does not exist)
/**
 * model -> { until, strikes }: Google said the model itself is overloaded ("high demand", 503). That is about
 * the model, not the key, so every key leaves it alone for a while: a minute, then two, five, ten while it keeps
 * happening. Before (2026-11-26) a 503 rested only that key for 20 seconds, so each question asked the same
 * overloaded model once per key, then every other model the same way: up to 27 refused calls and about 40
 * seconds before Ollama was asked, on every question, all night.
 */
const busyModel = new Map();
const BUSY_STEPS = [60_000, 120_000, 300_000, 600_000];
const modelBusy = (model) => (busyModel.get(model)?.until ?? 0) > Date.now();
function overloaded(model) {
    const was = busyModel.get(model);
    const strikes = was && Date.now() - was.until < 10 * 60_000 ? was.strikes + 1 : 0;
    busyModel.set(model, { until: Date.now() + BUSY_STEPS[Math.min(strikes, BUSY_STEPS.length - 1)], strikes });
}
const modelRested = (key, model) => (restingModel.get(`${key}|${model}`) ?? 0) > Date.now();
const geminiKeys = (provider, model) => (modelBusy(model) ? [] : keysFor(provider, 'GEMINI_API_KEYS').filter((key) => !modelRested(key, model)));
/** How long Google asked to be left alone, from its RetryInfo (`"retryDelay": "32505s"`) or its words ("retry in 9h1m45s"). Milliseconds, or 0. */
export function retryAfter(said) {
    const exact = Number(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(said)?.[1]);
    if (exact)
        return exact * 1000;
    const words = /retry in ((?:\d+(?:\.\d+)?[hms])+)/i.exec(said)?.[1];
    if (!words)
        return 0;
    let ms = 0;
    for (const [, n, unit] of words.matchAll(/(\d+(?:\.\d+)?)([hms])/g))
        ms += Number(n) * (unit === 'h' ? 3_600_000 : unit === 'm' ? 60_000 : 1000);
    return ms;
}
/** What went wrong lately, by provider, so the message people get can say "out of requests" when that is what happened. */
const refusals = [];
function noteRefusal(provider, kind) {
    refusals.push({ at: Date.now(), provider, kind });
    if (refusals.length > 200)
        refusals.splice(0, 100);
}
/** Rests what Google refused, for as long as it said to. Returns 'key', 'daily', 'minute' or 'busy'. */
function geminiRefused(key, model, status, body) {
    if (status === 401 || status === 403) {
        rest(key, status);
        noteRefusal('gemini', 'key');
        return 'key';
    }
    if (status === 429) {
        const said = JSON.stringify(body?.error ?? {}).slice(0, 6000);
        const daily = /PerDay|per day|daily/i.test(said);
        const wait = retryAfter(said);
        // A daily limit: left alone for as long as Google says (it comes back at midnight Pacific), at least ten
        // minutes and at most a day; an hour when it doesn't say. A per-minute one: the wait Google names.
        restingModel.set(`${key}|${model}`, Date.now() + (daily
            ? Math.min(24 * 60 * 60_000, Math.max(10 * 60_000, wait || 60 * 60_000))
            : Math.min(5 * 60_000, Math.max(20_000, wait || 60_000))));
        noteRefusal('gemini', daily ? 'daily' : 'minute');
        return daily ? 'daily' : 'minute';
    }
    // 500, 503 and the rest: Google is struggling with this model, whichever key asks.
    overloaded(model);
    noteRefusal('gemini', 'busy');
    return 'busy';
}

/** Flash models: the current one, Flash-Lite, numbered ones, their previews. Not image, voice, live or dated builds. */
const isFlash = (name) => /^gemini-(?:\d+(?:\.\d+)?-)?flash(?:-lite)?(?:-latest|-preview)?$/.test(name);
/** Full models before Lite ones, newest first, and a "latest" alias before the numbered models it points at. */
function rankFlash(names) {
    const score = (name) => {
        const version = Number(/^gemini-(\d+(?:\.\d+)?)-/.exec(name)?.[1] ?? 99);
        return (name.includes('-lite') ? 0 : 1000) + version + (name.endsWith('-preview') ? -0.01 : 0);
    };
    return [...new Set(names)].sort((a, b) => score(b) - score(a));
}
/** Used when Google's own list can't be read. Names that do not exist cost one refused call every six hours. */
const GEMINI_KNOWN = ['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'];
let geminiList = { at: 0, models: [] };
/** Every Flash model these keys can use, asked from Google itself every six hours, so a model Google retires or adds needs no update here. */
async function geminiModels() {
    if (geminiList.models.length && Date.now() - geminiList.at < 6 * 60 * 60_000)
        return geminiList.models;
    for (const key of discoveredKeys().gemini) {
        if ((resting.get(key) ?? 0) > Date.now())
            continue;
        const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(Math.max(2_000, budget(6_000))) }).catch(() => null);
        const body = res?.ok ? await res.json().catch(() => null) : null;
        const names = (Array.isArray(body?.models) ? body.models : [])
            .filter((m) => (m?.supportedGenerationMethods ?? []).includes('generateContent'))
            .map((m) => String(m?.name ?? '').replace(/^models\//, '')).filter(isFlash);
        if (names.length) {
            geminiList = { at: Date.now(), models: rankFlash(names) };
            return geminiList.models;
        }
    }
    // Google's list could not be read: the known names for now, and ask again in ten minutes.
    geminiList = { at: Date.now() - 6 * 60 * 60_000 + 10 * 60_000, models: GEMINI_KNOWN };
    return geminiList.models;
}
/** The Gemini models to try, in order: the configured one first, then the lighter one if one is named, then everything else that exists. */
const geminiFirst = () => process.env.AI_GEMINI_MODEL ?? 'gemini-3-flash-preview';
async function geminiOrder({ rest: others = true } = {}) {
    const named = [geminiFirst(), ...(process.env.AI_GEMINI_LITE_MODEL ? [process.env.AI_GEMINI_LITE_MODEL] : [])];
    const all = others ? [...named, ...(await geminiModels())] : named;
    return [...new Set(all)].filter((model) => (missingModel.get(model) ?? 0) <= Date.now());
}
/**
 * Asks Gemini, model after model, until one answers. At most eight models, and none once the caller's time is
 * nearly up. When two models in a row say Google is overloaded, or Gemini has had 12 seconds, it stops: the rest
 * are almost always overloaded too, and the next provider should get the time instead.
 */
const GEMINI_SHARE = 25_000;
/**
 * The models to fall back on, in order. Flash-Lite models come first: on the free tier they allow many times
 * more requests a day than the full Flash models (gemini-3-flash allows 20), and they are rarely the ones
 * Google calls overloaded. Then 2.5 Flash, then the other full models, then any Lite models left.
 * (2026-11-28: the newest full models were all "high demand" at once and the search stopped after two of them,
 * so every question ended in "Every AI provider is busy" while the Lite models had their whole allowance.)
 */
export function fallbackOrder(models, first) {
    const rest = models.filter((m) => m !== first);
    const lite = rest.filter((m) => m.includes('-lite'));
    const full = rest.filter((m) => !m.includes('-lite'));
    return [...new Set([...lite.slice(0, 3), ...full.filter((m) => m === 'gemini-2.5-flash'), ...full, ...lite.slice(3)])].slice(0, 10);
}
async function geminiAny(opts) {
    const started = Date.now();
    let busy = 0;
    const one = async (model, timeoutMs) => {
        const wasBusy = modelBusy(model);
        const text = await gemini(model, timeoutMs ? { ...opts, timeoutMs } : opts);
        busy = !text && !wasBusy && modelBusy(model) ? busy + 1 : 0;
        return text;
    };
    // The configured model is asked before Google's list is, so the usual case costs no extra call.
    const first = await one(geminiFirst());
    if (first)
        return { text: first, model: geminiFirst() };
    for (const model of fallbackOrder(await geminiOrder(), geminiFirst())) {
        // Four overloaded models in a row means Google is struggling everywhere: let the next provider have the time.
        if (outOfTime() || busy >= 4 || Date.now() - started > GEMINI_SHARE)
            return null;
        if (modelBusy(model))
            continue;
        // A model that is going to say "overloaded" can take a while to say it; a fallback gets 15 seconds.
        const text = await one(model, model.includes('-lite') ? 15_000 : 20_000);
        if (text)
            return { text, model };
    }
    return null;
}

export const aiReady = () => {
    const k = discoveredKeys();
    return Boolean(mainKeyUsable() || k.gemini.length || k.ollama.length || Object.keys(k.compat).length);
};

export const SYSTEM = [
    'You are rival, a friendly Discord bot. Answer clearly and helpfully.',
    'Use Discord markdown (bold, lists, code blocks) but no tables and no headings larger than ###.',
    'Keep answers under 1500 characters unless the user asks for something long.',
    'Never write @everyone or @here. Do not pretend to run commands or take actions.',
].join(' ');

/* ---------------------------------------------------------------- providers */
async function gemini(model, { system, messages, maxTokens, json = false, timeoutMs = 20_000 + Math.round((maxTokens ?? 900) * 5) }, retried = false) {
    const contents = messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [...(m.images ?? []).map((img) => ({ inlineData: { mimeType: img.mime, data: img.data } })), { text: m.content || ' ' }],
    }));
    if ((missingModel.get(model) ?? 0) > Date.now())
        return null;
    for (const key of geminiKeys('gemini', model)) {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { maxOutputTokens: maxTokens, temperature: json ? 0.2 : 0.7, ...(json ? { responseMimeType: 'application/json' } : {}) } }),
            signal: AbortSignal.timeout(Math.max(2_000, budget(timeoutMs))),
        }).catch((err) => { lastReason.set('gemini', `could not reach Google (${err?.message ?? 'network'})`); noteRefusal('gemini', 'unreachable'); return null; });
        if (!res) { if (outOfTime()) break; continue; }
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            warnOnce(`gemini:${res.status}:${model}`, { status: res.status, model, reason: body.error?.message }, 'gemini refused a request');
            if (res.status === 404) {
                // Google does not have this model (retired, or never on these keys): leave it alone for six hours.
                missingModel.set(model, Date.now() + 6 * 60 * 60_000);
                break;
            }
            if (res.status === 400) break; // the request did not suit this model: the next model is tried
            // Overloaded is about the model, so the other keys are not asked; out of requests is per key.
            if (geminiRefused(key, model, res.status, body) === 'busy') break;
            continue;
        }
        const text = (body.candidates?.[0]?.content?.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
        const cut = body.candidates?.[0]?.finishReason === 'MAX_TOKENS';
        // Cut off at the length limit: ask once more with room to finish, and keep this answer if that fails.
        if (cut && !retried && !json) {
            const again = await gemini(model, { system, messages, maxTokens: roomier(maxTokens), json, timeoutMs }, true).catch(() => null);
            if (again)
                return again;
        }
        if (text)
            return cut && !json ? endCleanly(text) : text;
        if (body.candidates?.[0]?.finishReason === 'SAFETY' || body.promptFeedback?.blockReason)
            throw new AiError('The AI would not answer that.');
        // An empty answer (the model spent its whole allowance thinking) would be empty from the next key too.
        break;
    }
    return null;
}

/** Ollama Cloud models to try, in order: AI_OLLAMA_MODEL first, then ones on the free cloud plan. */
// qwen3-coder:480b was retired on 15 July 2026 (Ollama answers 410 and suggests glm-5.3-flash).
const OLLAMA_FALLBACKS = ['gpt-oss:120b', 'gpt-oss:20b', 'glm-5.3-flash', 'glm-5.3-flash:cloud'];
/** model -> time to try it again: Ollama said it does not have it (or not on this plan). Asked again every six hours. */
const ollamaMissing = new Map();
/** { text, model } from the first Ollama model that answers, or null. */
async function ollama(model, opts) {
    for (const m of [...new Set([model, ...OLLAMA_FALLBACKS])]) {
        if ((ollamaMissing.get(m) ?? 0) > Date.now())
            continue;
        if (outOfTime())
            return null;
        const text = await ollamaOnce(m, opts);
        if (text)
            return { text, model: m };
        if (!ollamaMissingModel)
            return null;
        ollamaMissing.set(m, Date.now() + 6 * 60 * 60_000);
    }
    return null;
}
let ollamaMissingModel = false;
async function ollamaOnce(model, { system, messages, maxTokens, json = false, timeoutMs = 60_000 }, retried = false) {
    ollamaMissingModel = false;
    const msgs = [{ role: 'system', content: system }, ...messages.map((m) => ({ role: m.role, content: m.content || ' ', ...(m.images?.length ? { images: m.images.map((i) => i.data) } : {}) }))];
    for (const key of keysFor('ollama', 'OLLAMA_API_KEYS')) {
        const res = await fetch('https://ollama.com/api/chat', {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
            body: JSON.stringify({ model, messages: msgs, stream: false, think: false, ...(json ? { format: 'json' } : {}), options: { num_predict: maxTokens, temperature: json ? 0.2 : 0.7 } }),
            signal: AbortSignal.timeout(Math.max(2_000, budget(timeoutMs))),
        }).catch(() => null);
        if (!res) { if (outOfTime()) break; continue; }
        const body = await res.json().catch(() => ({}));
        if (!res.ok && res.status === 410) {
            // Retired: not busy and not the key. The caller moves on to the next model and skips this one.
            warnOnce(`ollama:410:${model}`, { status: 410, model, reason: body.error ?? body.message }, 'ollama model retired');
            ollamaMissingModel = true;
            break;
        }
        if (!res.ok) {
            rest(key, res.status);
            // Ollama's free plan has an allowance per five hours and per week; running out of either is not "busy".
            noteRefusal('ollama', res.status === 401 || res.status === 403 ? 'key' : res.status === 402 || (res.status === 429 && /week|session|usage|limit reached|quota|upgrade/i.test(String(body.error ?? body.message ?? ''))) ? 'daily' : res.status === 429 ? 'minute' : 'busy');
            warnOnce(`ollama:${res.status}:${model}`, { status: res.status, model, reason: body.error ?? body.message }, 'ollama refused a request');
            if (res.status === 402 || res.status === 404) {
                // The model is not on this plan or does not exist: the caller tries the next model.
                ollamaMissingModel = true;
                resting.delete(key);
                break;
            }
            continue;
        }
        const text = String(body.message?.content ?? '').trim();
        const cut = body.done_reason === 'length';
        if (cut && !retried && !json) {
            const again = await ollamaOnce(model, { system, messages, maxTokens: roomier(maxTokens), json, timeoutMs }, true).catch(() => null);
            if (again)
                return again;
        }
        if (text)
            return cut && !json ? endCleanly(text) : text;
    }
    return null;
}

const warned = new Map();
/** The last thing each provider said when it refused, for `,ai status`. */
const lastReason = new Map();
/** Logs a provider's refusal at most every 10 minutes per kind, with the reason it gave (never the key). */
function warnOnce(id, info, msg) {
    lastReason.set(id.split(':')[0], `${info.status ?? ''} ${String(info.reason ?? '').slice(0, 160)}`.trim());
    if (Date.now() - (warned.get(id) ?? 0) < 10 * 60_000)
        return;
    warned.set(id, Date.now());
    logger.warn(info, msg);
}

/**
 * The last resort, when every keyed provider has said no: Pollinations' text API. It works without a key
 * (about one request every 15 seconds for the whole bot), so it still answers when NavyAI's plan is paused,
 * Gemini's free allowance is used up and Ollama's credit has run out. A free key from enter.pollinations.ai
 * in POLLINATIONS_API_KEY lifts that limit. Its current address (gen.pollinations.ai) is asked first, then
 * the older one. Turned off with AI_POLLINATIONS=off; AI_POLLINATIONS_MODEL picks its model.
 */
const POLLINATIONS = ['https://gen.pollinations.ai/v1/chat/completions', 'https://text.pollinations.ai/openai'];
async function pollinations({ system, messages, maxTokens, timeoutMs = 45_000 }) {
    if (process.env.AI_POLLINATIONS === 'off')
        return null;
    const model = process.env.AI_POLLINATIONS_MODEL ?? 'openai';
    const key = (process.env.POLLINATIONS_API_KEY ?? '').trim().replace(/^["'`]+|["'`]+$/g, '');
    const body = JSON.stringify({ model, max_tokens: maxTokens, private: true, referrer: 'rival.cx', messages: [{ role: 'system', content: system }, ...messages.map((m) => ({ role: m.role, content: m.content || ' ' }))] });
    for (const url of POLLINATIONS) {
        if (outOfTime())
            return null;
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
            body,
            signal: AbortSignal.timeout(Math.max(2_000, budget(timeoutMs))),
        }).catch((err) => { lastReason.set('pollinations', `could not reach Pollinations (${err?.message ?? 'network'})`); return null; });
        if (!res)
            continue;
        const out = await res.json().catch(() => null);
        if (!res.ok) {
            warnOnce(`pollinations:${res.status}:${url}`, { status: res.status, model, url, reason: out?.error?.message ?? out?.error ?? out?.message }, 'pollinations refused a request');
            // Too many requests is about the bot's whole allowance: the older address shares it.
            if (res.status === 429) { noteRefusal('pollinations', 'minute'); return null; }
            continue;
        }
        const choice = out?.choices?.[0];
        const raw = choice?.message?.content;
        const text = (Array.isArray(raw) ? raw.map((t) => t.text ?? '').join('') : String(raw ?? '')).trim();
        if (text)
            return { text: choice?.finish_reason === 'length' ? endCleanly(text) : text, model: `pollinations/${out?.model ?? model}` };
    }
    noteRefusal('pollinations', 'busy');
    return null;
}

/** One of the OpenAI-compatible services found by key discovery (Groq, OpenRouter, Anthropic, …). */
async function compatProvider(kind, { system, messages, maxTokens, timeoutMs = 45_000 }, retried = false) {
    const cfg = COMPAT[kind];
    const model = process.env[`AI_${kind.toUpperCase()}_MODEL`] ?? cfg.model;
    for (const key of keysFor(kind, kind)) {
        const res = await fetch(`${cfg.base}/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, ...(kind === 'openrouter' ? { 'http-referer': 'https://rival.cx', 'x-title': 'rival' } : {}) },
            body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, ...messages.map(openaiMessage)] }),
            signal: AbortSignal.timeout(Math.max(2_000, budget(timeoutMs))),
        }).catch((err) => { lastReason.set(kind, `could not reach ${cfg.label} (${err?.message ?? 'network'})`); return null; });
        if (!res)
            continue;
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            rest(key, res.status);
            warnOnce(`${kind}:${res.status}`, { status: res.status, model, reason: body.error?.message ?? body.message }, `${cfg.label} refused a request`);
            if (res.status === 404 || res.status === 400)
                break;
            continue;
        }
        const text = body.choices?.[0]?.message?.content;
        const out = (Array.isArray(text) ? text.map((t) => t.text ?? '').join('') : String(text ?? '')).trim();
        const cut = body.choices?.[0]?.finish_reason === 'length';
        if (cut && !retried) {
            const again = await compatProvider(kind, { system, messages, maxTokens: roomier(maxTokens), timeoutMs }, true).catch(() => null);
            if (again)
                return again;
        }
        if (out)
            return cut ? endCleanly(out) : out;
    }
    return null;
}

/** A message in OpenAI's shape; pictures go along as data URLs. */
const openaiMessage = (m) => (m.images?.length
    ? { role: m.role, content: [{ type: 'text', text: m.content || ' ' }, ...m.images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.data}` } }))] }
    : { role: m.role, content: m.content });
/** The text of a chat answer, whether the endpoint sends it as a string or as a list of parts. Not trimmed. */
const contentText = (c) => (Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('') : typeof c === 'string' ? c : '');
/** Asked after an answer stopped at the length limit, with the answer so far as the assistant's turn. */
const CONTINUE = 'Your answer was cut off. Continue exactly where it stopped: no repeating, no preamble, no "continuing".';
/**
 * One request to the endpoint: `{ text, cut, finish, usage }`, `{ refused: true, status, body }` or `{ failed: err }`.
 * `maxTokens` 0 sends no limit at all (the endpoint's own applies).
 */
async function endpointOnce({ key, system, messages, maxTokens, model, timeoutMs }) {
    const res = await fetch(`${baseUrl()}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, ...(maxTokens ? { max_tokens: maxTokens } : {}), messages: [{ role: 'system', content: system }, ...messages.map(openaiMessage)] }),
        signal: AbortSignal.timeout(Math.max(2_000, budget(timeoutMs))),
    }).catch((err) => ({ failed: err }));
    if (res.failed)
        return { failed: res.failed };
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
        return { refused: true, status: res.status, body };
    const choice = body.choices?.[0];
    return { text: contentText(choice?.message?.content), cut: choice?.finish_reason === 'length', finish: choice?.finish_reason ?? null, usage: body.usage ?? null, status: res.status };
}
async function openaiCompatible({ system, messages, maxTokens, model = defaultModel(), timeoutMs = 45_000 }, retried = false) {
    const key = (process.env.AI_API_KEY ?? '').trim().replace(/^["'`]+|["'`]+$/g, '');
    if (!key || !mainKeyUsable() || endpointResting())
        return null;
    const started = Date.now();
    const args = { key, system, messages, maxTokens, model, timeoutMs };
    // Room for one more request: inside the caller's deadline, and not past 1.5x this call's own allowance in all.
    const roomLeft = () => budget(timeoutMs) > 5_000 && Date.now() - started < timeoutMs * 1.5;
    let r = await endpointOnce(args);
    if (r.failed) {
        const err = r.failed;
        const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
        // "fetch failed" hides the reason (a reset connection, a TLS or DNS error) in err.cause.
        logger.warn({ err: err.message, cause: err.cause?.code ?? err.cause?.message, model, timedOut }, 'ai endpoint unreachable');
        // A dropped connection is often a blip: ask once more straight away. A timeout has used the time up.
        if (!retried && !timedOut && budget(timeoutMs) > 5_000) {
            await new Promise((done) => setTimeout(done, 400));
            return openaiCompatible({ system, messages, maxTokens, model, timeoutMs }, true);
        }
        noteRefusal('openai', 'unreachable');
        return null;
    }
    if (r.refused) {
        const wasDefault = model === defaultModel();
        endpointRefused(r.status, r.body.error?.message ?? r.body.message, model);
        // The endpoint does not have the model it was given by default: ask once more with the next one on its list.
        if (wasDefault && !retried && endpointModels.bad.has(model) && defaultModel() !== model)
            return openaiCompatible({ system, messages, maxTokens, model: defaultModel(), timeoutMs }, true);
        noteRefusal('openai', r.status === 429 ? 'busy' : 'refused');
        return null;
    }
    if (r.cut)
        warnOnce(`endpoint-cut:${model}:${maxTokens}`, { model, maxTokens, chars: r.text.length, usage: r.usage }, 'ai endpoint answer hit the length limit; finishing it');
    // Cut off before a word of the answer: a thinking model spent the allowance thinking. Ask again with more room,
    // then with no limit of ours at all.
    if (r.cut && !r.text.trim()) {
        for (const room of [roomier(maxTokens), 0]) {
            if (!roomLeft())
                break;
            const again = await endpointOnce({ ...args, maxTokens: room });
            if (again.text?.trim()) {
                r = again;
                break;
            }
        }
    }
    // Cut off partway (bounty's limit or the endpoint's own): ask it to carry on from where it stopped, up to twice,
    // so the answer is whole (hesis, 2026-11-28: ",ai ask is cutting off fix").
    let whole = r.text ?? '';
    let cut = Boolean(r.cut);
    for (let i = 0; cut && whole.trim() && i < 2 && roomLeft(); i++) {
        const more = await endpointOnce({ ...args, messages: [...messages, { role: 'assistant', content: whole }, { role: 'user', content: CONTINUE }] });
        const next = more.text ?? '';
        if (!next.trim())
            break;
        // Some models start over instead of carrying on; then the new answer replaces the old one.
        const head = whole.trim().slice(0, 40);
        whole = head && next.trim().startsWith(head) ? next : whole + next;
        cut = Boolean(more.cut);
    }
    if (whole.trim())
        return cut ? endCleanly(whole.trim()) : whole.trim();
    warnOnce(`endpoint-empty:${model}`, { model, finish: r.finish ?? null, status: r.status }, 'ai endpoint answered with no text');
    noteRefusal('openai', 'empty');
    return null;
}

/**
 * How each provider has done lately: name -> { okAt, failAt }. A provider that failed in the last ten minutes,
 * and has not answered since, is asked after the others. When Gemini is out of requests or overloaded, Ollama
 * answers first and quickly, and Gemini is tried first again ten minutes after its last failure.
 */
const health = new Map();
const HEALTH_MS = 10 * 60_000;
const note = (name, ok) => health.set(name, { ...health.get(name), [ok ? 'okAt' : 'failAt']: Date.now() });
const failing = (name) => {
    const h = health.get(name);
    return Boolean(h?.failAt) && Date.now() - h.failAt < HEALTH_MS && (h.okAt ?? 0) < h.failAt;
};
/** The general providers with the failing ones moved last (keeping their order otherwise). */
const byHealth = (list) => [...list.filter(([name]) => !failing(name)), ...list.filter(([name]) => failing(name))];

/** The providers to try, in order. `model` is one the person picked in `/ai models`. */
function buildChain({ system, messages, maxTokens, vision = false, model = null, json = false }) {
    const picked = model && mainKeyUsable() && !vision ? [['openai', () => openaiCompatible({ system, messages, maxTokens, model, timeoutMs: 90_000 }), model]] : [];
    return [...picked, ...byHealth([
        // A model the person picked in `/ai models` goes first (above); if it fails, the usual chain answers instead.
        // Pictures go to the endpoint only when its model can see (navy's default can, or AI_VISION=on).
        ...(mainKeyUsable() && (!vision || onNavy() || process.env.AI_VISION === 'on') ? [['openai', () => openaiCompatible({ system, messages, maxTokens }), defaultModel()]] : []),
        // Gemini: the configured model, then every other Flash model the keys can use (each has its own daily allowance).
        ['gemini', () => geminiAny({ system, messages, maxTokens, json }), geminiFirst()],
        // Every other service a key was found for (Groq, OpenRouter, Anthropic…). Pictures only go to those that can see.
        ...Object.keys(discoveredKeys().compat).filter((kind) => !vision || ['openai', 'openrouter', 'anthropic', 'xai'].includes(kind))
            .map((kind) => [kind, () => compatProvider(kind, { system, messages, maxTokens }), process.env[`AI_${kind.toUpperCase()}_MODEL`] ?? COMPAT[kind].model]),
        ...(vision ? [] : [['ollama', () => ollama(process.env.AI_OLLAMA_MODEL ?? 'gemma4:31b', { system, messages, maxTokens, json }), ollamaPlanned()]]),
    ]),
    // No key needed, so it is always last: it answers only when everything above has said no.
    ...(vision ? [] : [['pollinations', () => pollinations({ system, messages, maxTokens }), `pollinations/${process.env.AI_POLLINATIONS_MODEL ?? 'openai'}`]])];
}
/** The Ollama model that will be asked first: the configured one, unless Ollama said it does not have it. */
const ollamaPlanned = () => [...new Set([process.env.AI_OLLAMA_MODEL ?? 'gemma4:31b', ...OLLAMA_FALLBACKS])].find((m) => (ollamaMissing.get(m) ?? 0) <= Date.now()) ?? (process.env.AI_OLLAMA_MODEL ?? 'gemma4:31b');

/** The model id that will be tried first, so a "thinking" card can name it before the answer arrives. */
export const plannedModel = ({ model = null, vision = false } = {}) => buildChain({ system: '', messages: [], maxTokens: 1, vision, model })[0]?.[2] ?? null;

/**
 * Asks the AI. `messages` is [{ role: 'user' | 'assistant', content, images? }],
 * images being [{ mime, data(base64) }]. Returns { text, model }.
 *
 * With `askFallback`, when the model the person picked does not answer this throws
 * ModelUnavailable instead of quietly using the next model, so they can choose.
 *
 * `persona` is the person's own `/ai config` (length, tone, language, instructions) as a sentence
 * or two. It is added after the system prompt, so the rules above it still come first.
 */
export async function chat({ messages, system = SYSTEM, maxTokens = 900, vision = false, model = null, askFallback = false, persona = '', json = false, raw = false, deadlineMs = 0, maxChars = 3900 }) {
    if (!aiReady())
        throw new AiError('AI is not set up on this bot yet.');
    // The endpoint's model list, before the first question to it (then every six hours in the background).
    if (mainKeyUsable() && !onNavy() && !process.env.AI_MODEL) {
        if (!endpointModels.at)
            await refreshEndpointModels().catch(() => undefined);
        else
            void refreshEndpointModels().catch(() => undefined);
    }
    if (persona)
        system = `${system}\n\n${persona}`;
    const chain = buildChain({ system, messages, maxTokens, vision, model, json });
    const pickedFirst = Boolean(model && mainKeyUsable() && !vision);
    const started = Date.now();
    // With a deadline, every provider call gets only the time that is left, and none is started
    // when too little is left: a slow provider can no longer hold a request past what its caller waits.
    return withDeadline(deadlineMs, async () => {
    for (let i = 0; i < chain.length; i++) {
        const [name, run, used] = chain[i];
        if (outOfTime())
            throw new AiError('The AI took too long to answer. Try again in a moment.');
        try {
            // A provider answers with its text, or with { text, model } when it chose between several models itself.
            const out = await run();
            const text = typeof out === 'string' ? out : out?.text;
            // The person's own pick is not a provider's health: it failing says nothing about the usual chain.
            if (!(i === 0 && pickedFirst))
                note(name, Boolean(text));
            if (text)
                return { text: raw ? clean(text, Infinity) : clean(text, maxChars), model: (typeof out === 'object' && out?.model) || used, provider: name };
        }
        catch (err) {
            if (err instanceof AiError)
                throw err;
            note(name, false);
            logger.warn({ err: err.message, provider: name }, 'ai provider failed');
        }
        if (i === 0 && askFallback && pickedFirst && chain.length > 1)
            throw new ModelUnavailable(used, chain[1][2]);
    }
    const why = whyBusy(started);
    logger.warn({ reasons: why.reasons }, 'ai: no provider answered');
    throw new AiError(why.message);
    });
}

/**
 * What to tell someone when nothing answered, from what the providers said during this request. Keys that
 * have run out of requests are not "busy": saying so sends people back to try again a minute later for nothing.
 */
function whyBusy(since) {
    // Providers that are being rested are not asked at all, so a request can fail without a single refusal
    // of its own: then the last hour's refusals (the reason they are resting) say why.
    const now = refusals.filter((r) => r.at >= since);
    const seen = now.length ? now : refusals.filter((r) => r.at >= Date.now() - 60 * 60_000);
    const reasons = [...new Set(seen.map((r) => `${r.provider}:${r.kind}`))];
    const kinds = new Set(seen.map((r) => r.kind));
    if (kinds.size && [...kinds].every((kind) => kind === 'daily' || kind === 'minute'))
        return { reasons, message: kinds.has('daily')
            ? 'rival\'s AI has used up its requests for now. They come back on their own: try again later.'
            : 'rival\'s AI is getting a lot of requests right now. Try again in a minute.' };
    if (kinds.size && [...kinds].every((kind) => kind === 'key'))
        return { reasons, message: 'rival\'s AI keys are being refused, so it can\'t answer until they are fixed.' };
    return { reasons, message: 'Every AI provider is busy right now. Try again in a minute.' };
}

/** No mass pings, and nothing past Discord's limits (unless the caller asks for the whole text). */
export const clean = (text, max = 3900) => {
    const out = text.replace(/@(everyone|here)/g, '@​$1').replace(/<@&(\d+)>/g, '@role');
    // Too long for where it is going: end at a whole sentence, not mid-word.
    return out.length > max ? endCleanly(out.slice(0, max)) : out;
};
/**
 * A larger allowance for asking again after an answer was cut off at the length limit. Thinking models count
 * their thinking against it, so a short limit can run out partway through the answer itself.
 */
const roomier = (maxTokens) => Math.min(8000, Math.max(2500, (maxTokens ?? 900) * 4));
/**
 * An answer that was still cut off at the length limit ends at its last whole sentence (or line) rather than
 * mid-word, with an open code block closed. When there is no sentence end in the last 40%, it ends with "…".
 */
export function endCleanly(text) {
    let t = String(text ?? '').trimEnd();
    if (!t)
        return t;
    let end = -1;
    for (const m of t.matchAll(/[.!?…](?=["')\]*]*(\s|$))|\n/g))
        end = m.index + m[0].length;
    if (end >= t.length * 0.6)
        t = t.slice(0, end).trimEnd();
    else
        t = `${t.replace(/\s+\S*$/, '').replace(/[,;:\-–—\s]+$/, '')}…`;
    if ((t.match(/```/g) ?? []).length % 2)
        t += '\n```';
    return t;
}

/* -------------------------------------------------------------- deadlines */
/**
 * The deadline of the chat() call in progress, kept per async call chain so two requests at once never
 * share one. budget(ms) is the smaller of ms and the time left; outOfTime() is true with under 3 seconds left.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
const deadlineStore = new AsyncLocalStorage();
const withDeadline = (ms, fn) => (ms > 0 ? deadlineStore.run({ until: Date.now() + ms }, fn) : fn());
const budget = (ms) => { const d = deadlineStore.getStore(); return d ? Math.min(ms, d.until - Date.now()) : ms; };
const outOfTime = () => { const d = deadlineStore.getStore(); return Boolean(d) && d.until - Date.now() < 3_000; };

/* ---------------------------------------------------------------- browsing */
/**
 * Asks a model that can go on the web itself, for lookups that used to scrape pages (core/aiweb.js).
 *
 *   1. Gemini with its own tools: url_context reads the pages named in the prompt, google_search finds
 *      anything else. Google does the fetching, not bounty.
 *   2. Ollama Cloud: its web_fetch and web_search APIs. The pages named are read first and handed to the
 *      model, which can ask for more pages or a search as tool calls.
 *
 * Returns { text, read: [{ url, ok }], sources: [{ url, title }], searched, provider, model }, or null
 * when no provider answered. `read` and `sources` say what the model actually looked at, so a caller can
 * refuse an answer that came from nothing but the model's memory.
 */
const OLLAMA_BROWSE_MODELS = () => [...new Set([process.env.AI_OLLAMA_BROWSE_MODEL ?? 'gpt-oss:120b', 'gpt-oss:20b'])];
const PAGE_CHARS = 14_000;

export async function browse({ system, prompt, urls = [], query = '', search = true, maxTokens = 4000 }) {
    // The configured model first; Google's list of the others is only asked for when that one did not answer.
    // A model that is out of requests, or can't use the tools, is passed over for the next (five at most).
    let out = await geminiBrowse(geminiFirst(), { system, prompt, search, maxTokens });
    if (!out) {
        for (const model of (await geminiOrder()).filter((m) => m !== geminiFirst() && !m.includes('-lite')).slice(0, 4)) {
            out = await geminiBrowse(model, { system, prompt, search, maxTokens });
            if (out)
                break;
        }
    }
    return out ?? ollamaBrowse({ system, prompt, urls, query, search, maxTokens });
}

async function geminiBrowse(model, { system, prompt, search, maxTokens }) {
    if ((missingModel.get(model) ?? 0) > Date.now())
        return null;
    const tools = [{ url_context: {} }, ...(search ? [{ google_search: {} }] : [])];
    for (const key of geminiKeys('gemini-browse', model)) {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: prompt }] }], tools, generationConfig: { maxOutputTokens: maxTokens, temperature: 0.1 } }),
            signal: AbortSignal.timeout(60_000),
        }).catch((err) => { lastReason.set('gemini', `could not reach Google (${err?.message ?? 'network'})`); return null; });
        if (!res)
            continue;
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            warnOnce(`gemini:browse:${res.status}:${model}`, { status: res.status, model, reason: body.error?.message }, 'gemini refused a browsing request');
            if (res.status === 400 || res.status === 404) {
                // The model, or its tools, not the key: the next model is tried.
                if (res.status === 404)
                    missingModel.set(model, Date.now() + 6 * 60 * 60_000);
                return null;
            }
            if (geminiRefused(key, model, res.status, body) === 'busy') return null;
            continue;
        }
        const cand = body.candidates?.[0];
        const text = (cand?.content?.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
        if (!text) {
            if (cand?.finishReason === 'SAFETY' || body.promptFeedback?.blockReason)
                throw new AiError('The AI would not look that up.');
            continue;
        }
        const meta = cand.urlContextMetadata ?? cand.url_context_metadata ?? {};
        const read = (meta.urlMetadata ?? meta.url_metadata ?? []).map((m) => ({
            url: m.retrievedUrl ?? m.retrieved_url ?? '',
            ok: /SUCCESS$/.test(String(m.urlRetrievalStatus ?? m.url_retrieval_status ?? '')),
        }));
        const grounding = cand.groundingMetadata ?? {};
        const sources = (grounding.groundingChunks ?? []).map((c) => ({ url: c.web?.uri ?? '', title: c.web?.title ?? '' })).filter((c) => c.url);
        return { text, read, sources, searched: (grounding.webSearchQueries ?? []).length > 0, provider: 'gemini', model };
    }
    return null;
}

/** Ollama Cloud's own fetcher and search, with this key. */
async function ollamaWeb(key, path, payload) {
    const res = await fetch(`https://ollama.com/api/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25_000),
    }).catch(() => null);
    if (!res)
        return { ok: false, status: 0, body: {} };
    return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
}
const pageText = (url, page) => `PAGE ${url}\nTITLE: ${String(page.title ?? '').slice(0, 200)}\n${String(page.content ?? '').slice(0, PAGE_CHARS)}`;
const searchText = (query, results) => `SEARCH "${query}"\n${(results ?? []).slice(0, 6).map((r, i) => `${i + 1}. ${r.title ?? ''} <${r.url ?? ''}>\n${String(r.content ?? '').slice(0, 1500)}`).join('\n\n') || '(no results)'}`;

const OLLAMA_TOOLS = [
    { type: 'function', function: { name: 'web_fetch', description: 'Read one web page. Returns its title and text.', parameters: { type: 'object', properties: { url: { type: 'string', description: 'The full https:// address' } }, required: ['url'] } } },
    { type: 'function', function: { name: 'web_search', description: 'Search the web. Returns titles, links and text from the top results.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
];

async function ollamaBrowse({ system, prompt, urls, query, search, maxTokens }) {
    for (const key of keysFor('ollama-browse', 'OLLAMA_API_KEYS')) {
        const read = [];
        const sources = [];
        const pages = [];
        let refused = false;
        for (const url of urls.slice(0, 3)) {
            const got = await ollamaWeb(key, 'web_fetch', { url });
            if (got.status === 401 || got.status === 403 || got.status === 429) {
                refused = true;
                rest(key, got.status);
                warnOnce(`ollama:web:${got.status}`, { status: got.status, reason: got.body.error }, 'ollama refused a web fetch');
                break;
            }
            read.push({ url, ok: got.ok && Boolean(got.body.content) });
            if (got.ok)
                pages.push(pageText(url, got.body));
        }
        if (refused)
            continue;
        let searched = false;
        if (search && query && !pages.length) {
            const got = await ollamaWeb(key, 'web_search', { query, max_results: 5 });
            if (got.ok) {
                searched = true;
                for (const r of got.body.results ?? [])
                    if (r.url) sources.push({ url: r.url, title: r.title ?? '' });
                pages.push(searchText(query, got.body.results));
            }
        }
        const messages = [
            { role: 'system', content: system },
            { role: 'user', content: `${prompt}\n\n${pages.length ? `What the browser found:\n\n${pages.join('\n\n---\n\n')}` : 'The browser could not read those pages yet; use the tools.'}` },
        ];
        for (const model of OLLAMA_BROWSE_MODELS()) {
            for (let round = 0; round < 4; round++) {
                const res = await fetch('https://ollama.com/api/chat', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
                    body: JSON.stringify({ model, messages, stream: false, think: 'low', tools: round === 3 ? undefined : search ? OLLAMA_TOOLS : OLLAMA_TOOLS.slice(0, 1), options: { num_predict: maxTokens, temperature: 0.1 } }),
                    signal: AbortSignal.timeout(90_000),
                }).catch(() => null);
                if (!res)
                    break;
                const body = await res.json().catch(() => ({}));
                if (!res.ok) {
                    warnOnce(`ollama:browse:${res.status}:${model}`, { status: res.status, model, reason: body.error }, 'ollama refused a browsing request');
                    break;
                }
                const msg = body.message ?? {};
                const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls.slice(0, 3) : [];
                if (!calls.length) {
                    const text = String(msg.content ?? '').trim();
                    if (text)
                        return { text, read, sources, searched, provider: 'ollama', model };
                    break;
                }
                messages.push({ role: 'assistant', content: msg.content ?? '', tool_calls: calls });
                for (const call of calls) {
                    const name = call.function?.name;
                    let args = call.function?.arguments ?? {};
                    if (typeof args === 'string') {
                        try { args = JSON.parse(args); } catch { args = {}; }
                    }
                    let out = 'That tool is not available.';
                    if (name === 'web_fetch' && /^https?:\/\//i.test(String(args.url ?? ''))) {
                        const got = await ollamaWeb(key, 'web_fetch', { url: String(args.url) });
                        read.push({ url: String(args.url), ok: got.ok && Boolean(got.body.content) });
                        out = got.ok ? pageText(String(args.url), got.body) : `Could not read that page (${got.status || 'no answer'}).`;
                    }
                    else if (name === 'web_search' && search && args.query) {
                        const got = await ollamaWeb(key, 'web_search', { query: String(args.query).slice(0, 200), max_results: 5 });
                        if (got.ok) {
                            searched = true;
                            for (const r of got.body.results ?? [])
                                if (r.url) sources.push({ url: r.url, title: r.title ?? '' });
                        }
                        out = got.ok ? searchText(String(args.query), got.body.results) : 'The search did not answer.';
                    }
                    messages.push({ role: 'tool', tool_name: name, content: out });
                }
            }
        }
    }
    return null;
}

/* ---------------------------------------------------------------- images */
let geminiImageRestUntil = 0;
/** The image model that will be tried first, for a "drawing.." card. */
export const plannedImageModel = (model = null) => model ?? (endpointResting() ? null : defaultImageModel()) ?? 'Gemini';
/**
 * Every picture goes through sharp before it is sent: decoded, turned the right way up and saved again as a plain
 * JPEG (PNG if it has see-through parts), so the file is always one Discord can show, whatever the service sent
 * (hesis, 2026-11-28: "I don't think images are rendering on the ,ai image command"). Something that does not decode
 * as a picture counts as that service failing, and the next one is asked. Null when it is not a picture.
 */
async function asPicture(buffer, source) {
    try {
        const { default: sharp } = await import('sharp');
        const img = sharp(buffer, { failOn: 'none' }).rotate();
        const meta = await img.metadata();
        if (!meta.width || !meta.height)
            throw new Error('no size');
        const alpha = Boolean(meta.hasAlpha);
        const out = alpha ? await img.png().toBuffer() : await img.jpeg({ quality: 90 }).toBuffer();
        logger.info({ source, format: meta.format, width: meta.width, height: meta.height, bytes: out.length }, 'ai image made');
        return { buffer: out, mime: alpha ? 'image/png' : 'image/jpeg', source };
    }
    catch (err) {
        logger.warn({ source, err: String(err?.message ?? err), bytes: buffer?.length ?? 0, start: buffer?.subarray?.(0, 24).toString('utf8').replace(/[^\x20-\x7e]/g, '.') }, 'ai image service sent something that is not a picture');
        return null;
    }
}
/** Downloads a picture; `{ buffer }`, or `{ status, type }` when it is not one. */
async function download(url, { headers = {}, timeout = 90_000 } = {}) {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) }).catch((err) => ({ failed: err }));
    if (res.failed)
        return { status: 0, type: '', err: res.failed.name === 'TimeoutError' ? 'timed out' : res.failed.message };
    const type = String(res.headers.get('content-type') ?? '');
    if (!res.ok || !type.startsWith('image/')) {
        const text = await res.text().catch(() => '');
        return { status: res.status, type, err: text.slice(0, 160) };
    }
    return { buffer: Buffer.from(await res.arrayBuffer()), type };
}
/** Returns { buffer, mime, source }. */
export async function image(prompt, { model = null } = {}) {
    model ??= endpointResting() ? null : defaultImageModel();
    if (model && mainKeyUsable()) {
        // A model the person picked in `/ai models`; on any failure the usual services below take over.
        const res = await fetch(`${baseUrl()}/images/generations`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.AI_API_KEY}` },
            body: JSON.stringify({ model, prompt, n: 1 }),
            signal: AbortSignal.timeout(120_000),
        }).catch(() => null);
        const body = res ? await res.json().catch(() => ({})) : {};
        if (res && !res.ok) {
            warnOnce(`endpoint-image:${res.status}:${model}`, { status: res.status, model, reason: body.error?.message ?? body.message }, 'ai endpoint refused a picture');
            endpointRefused(res.status, body.error?.message ?? body.message, model);
        }
        const item = res?.ok ? body.data?.[0] : null;
        let pic = null;
        if (item?.b64_json)
            pic = await asPicture(Buffer.from(item.b64_json, 'base64'), model);
        else if (item?.url) {
            const got = await download(item.url, { timeout: 60_000 });
            if (got.buffer)
                pic = await asPicture(got.buffer, model);
        }
        if (pic)
            return pic;
    }
    if (Date.now() > geminiImageRestUntil) {
        for (const key of keysFor('gemini-image', 'GEMINI_API_KEYS')) {
            const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.AI_IMAGE_MODEL ?? 'gemini-2.5-flash-image'}:generateContent`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
                body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
                signal: AbortSignal.timeout(90_000),
            }).catch(() => null);
            if (!res) continue;
            const body = await res.json().catch(() => ({}));
            const part = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
            if (res.ok && part) {
                const pic = await asPicture(Buffer.from(part.inlineData.data, 'base64'), 'Gemini');
                if (pic)
                    return pic;
                continue;
            }
            if (res.status === 429 || res.status === 403) {
                // Free keys have no image quota; stop asking for an hour.
                warnOnce(`gemini-image:${res.status}`, { status: res.status, reason: body.error?.message?.slice(0, 200) }, 'gemini will not draw on these keys; resting it for an hour');
                geminiImageRestUntil = Date.now() + 3_600_000;
                break;
            }
        }
    }
    // Pollinations: its current address with a key when there is one (POLLINATIONS_API_KEY), then the old keyless one.
    const seed = Math.floor(Math.random() * 1e9);
    const text = encodeURIComponent(prompt.slice(0, 800));
    const query = `width=1024&height=1024&nologo=true&safe=true&seed=${seed}`;
    const key = (process.env.POLLINATIONS_API_KEY ?? '').trim().replace(/^["'`]+|["'`]+$/g, '');
    const tries = [
        ...(key ? [{ url: `https://gen.pollinations.ai/image/${text}?model=${process.env.AI_POLLINATIONS_IMAGE_MODEL ?? 'flux'}&${query}`, headers: { authorization: `Bearer ${key}` } }] : []),
        { url: `https://image.pollinations.ai/prompt/${text}?${query}`, headers: {} },
    ];
    let busy = false;
    for (const t of tries) {
        const got = await download(t.url, { headers: t.headers });
        if (got.buffer) {
            const pic = await asPicture(got.buffer, 'Pollinations');
            if (pic)
                return pic;
            continue;
        }
        busy ||= got.status === 402 || got.status === 429;
        logger.warn({ host: new URL(t.url).hostname, status: got.status, type: got.type, err: got.err }, 'pollinations did not draw');
    }
    // The free tier allows one picture every few seconds from bounty's address, for everyone together.
    if (busy)
        throw new AiError('The free image service makes one picture at a time for everyone, and someone just used it. Try again in a minute.');
    throw new AiError('The image service did not answer. Try again in a minute.');
}

/** Downloads a Discord attachment as base64 for the AI to look at (images only, up to 8 MB). */
export async function fetchImage(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const mime = res?.headers.get('content-type') ?? '';
    if (!res?.ok || !/^image\/(png|jpe?g|webp|gif)/.test(mime))
        return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024)
        return null;
    return { mime: mime.split(';')[0], data: buf.toString('base64') };
}

/**
 * `,ai status`: asks every provider a one-word question and reports what each said, so a key that
 * is wrong, out of credit or pointed at the wrong service shows up by name. Never shows a key.
 */
export async function testProviders() {
    // Room for a thinking model to think before it says its one word; with 16 tokens those looked broken when they were not.
    const probe = { system: 'Reply with the single word: ok', messages: [{ role: 'user', content: 'ping' }], maxTokens: 400 };
    const out = [];
    const k = discoveredKeys();
    const time = async (label, model, run, id) => {
        const t = Date.now();
        lastReason.delete(id);
        try {
            const got = await run();
            const text = typeof got === 'string' ? got : got?.text;
            out.push({ label, model: (typeof got === 'object' && got?.model) || model, ok: Boolean(text), ms: Date.now() - t, note: text ? null : (lastReason.get(id) ? `refused: ${lastReason.get(id)}` : 'no answer (out of quota, wrong model or unreachable)') });
        }
        catch (err) {
            out.push({ label, model, ok: false, ms: Date.now() - t, note: String(err?.message ?? err).slice(0, 120) });
        }
    };
    const raw = (process.env.AI_API_KEY ?? '').trim();
    if (raw && !mainKeyUsable())
        out.push({ label: 'AI_API_KEY', model: '-', ok: false, ms: 0, note: `this looks like a ${COMPAT[kindOfKey(raw)]?.label ?? 'Gemini'} key, so it is used for that service instead (or set AI_BASE_URL)` });
    if (mainKeyUsable()) {
        endpointRestUntil = 0;
        await time(`${providerName()} (AI_API_KEY)`, defaultModel(), () => openaiCompatible(probe), 'main');
    }
    if (k.gemini.length) {
        for (const key of k.gemini) resting.delete(key);
        restingModel.clear();
        missingModel.clear();
        busyModel.clear();
        geminiList = { at: 0, models: [] };
        // Every Flash model the keys can use, one line each: Google's limits are per model, so one can be out while the rest answer.
        for (const model of (await geminiOrder()).slice(0, 10))
            await time(model === geminiFirst() ? `Gemini (${k.gemini.length} key${k.gemini.length === 1 ? '' : 's'})` : 'Gemini', model, () => gemini(model, probe), 'gemini');
    }
    if (k.ollama.length) {
        for (const key of k.ollama) resting.delete(key);
        ollamaMissing.clear();
        await time(`Ollama (${k.ollama.length})`, process.env.AI_OLLAMA_MODEL ?? 'gemma4:31b', () => ollama(process.env.AI_OLLAMA_MODEL ?? 'gemma4:31b', probe), 'ollama');
    }
    for (const [kind, keys] of Object.entries(k.compat)) {
        for (const key of keys) resting.delete(key);
        await time(`${COMPAT[kind].label} (${keys.length})`, process.env[`AI_${kind.toUpperCase()}_MODEL`] ?? COMPAT[kind].model, () => compatProvider(kind, probe), kind);
    }
    // Every provider was just asked afresh: what failed before no longer decides the order.
    health.clear();
    return out;
}
