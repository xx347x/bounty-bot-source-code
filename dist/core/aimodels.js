/**
 * The models `/ai models` offers, grouped by company, as served by NavyAI (https://api.navy/v1,
 * OpenAI-compatible). Set AI_BASE_URL=https://api.navy/v1 and AI_API_KEY=sk-navy-… in .env.
 *
 *   [id, kind, flags]   kind 'chat' (text) or 'image'; flags:
 *     'pro'    bounty Premium only (the top models: Claude, GPT-6, Gemini 4, Grok 4…)
 *     'max'    needs NavyAI Max or Ultra (Claude Opus); hidden on Plus
 *     'ultra'  needs NavyAI Ultra
 *
 * AI_PLAN in .env says which NavyAI plan the key is on: free | plus (default) | max | ultra. Models the
 * plan cannot call are left out of the menu, so nobody picks something that only errors. On free, the menu is
 * exactly NavyAI's free list, read live from its /v1/models (see refreshFreeModels below). Plus includes
 * NavyAI's premium models and Claude Sonnet; Max adds Claude Opus; Ultra is everything.
 *
 * Any other OpenAI-compatible endpoint (AI_BASE_URL, e.g. codeify.cc; hesis, 2026-11-28: "Make ai models only the
 * models from the key I gave not navy anymore"): the menu is exactly what that endpoint's /models lists, nothing
 * from the NavyAI list below. Models are grouped by maker when the name says so (claude → Anthropic, gpt → OpenAI…);
 * the rest sit under the endpoint's own name ("Codeify"). Nobody can pick a model the endpoint does not serve, and
 * a choice saved earlier that it does not serve counts as "bot default" (modules/ai/models.js, prefsOf).
 *
 * Each company has a logo: the bot downloads it on start-up from the open-source LobeHub icon set and
 * uploads it as an application emoji (`ai_<key>`), so the dropdowns and answer cards show it (see
 * REMOTE_ICONS in core/emoji.js). Voice, transcription, embedding, video and moderation models are not
 * chat models, so they are listed in UNSUPPORTED instead.
 */

const LOBE = (id, color = true) => [
    `https://raw.githubusercontent.com/lobehub/lobe-icons/refs/heads/master/packages/static-png/dark/${id}${color ? '-color' : ''}.png`,
    `https://unpkg.com/@lobehub/icons-static-png@latest/dark/${id}${color ? '-color' : ''}.png`,
    `https://raw.githubusercontent.com/lobehub/lobe-icons/refs/heads/master/packages/static-png/dark/${id}.png`,
    `https://unpkg.com/@lobehub/icons-static-png@latest/dark/${id}.png`,
];

export const COMPANIES = [
    { key: 'anthropic', label: 'Anthropic', logo: LOBE('claude'), models: [
        ['claude-sonnet-5.5', 'chat', 'pro'], ['claude-sonnet-5', 'chat', 'pro'], ['claude-sonnet-4.6', 'chat', 'pro'],
        ['claude-opus-5.5', 'chat', 'pro max'], ['claude-opus-5', 'chat', 'pro max'], ['claude-opus-4.8', 'chat', 'pro max'],
        ['claude-opus-4.7', 'chat', 'pro max'], ['claude-opus-4.6', 'chat', 'pro max'],
    ] },
    { key: 'openai', label: 'OpenAI', logo: LOBE('openai', false), models: [
        ['gpt-6.1-sol', 'chat', 'pro'], ['gpt-6-sol', 'chat', 'pro'], ['gpt-6-astra', 'chat', 'pro'], ['gpt-6-luna', 'chat', 'pro'],
        ['gpt-5.6-sol', 'chat', 'pro'], ['gpt-5.6-terra', 'chat', 'pro'], ['gpt-5.6-luna', 'chat'], ['gpt-5.5', 'chat'],
        ['gpt-oss-120b', 'chat'], ['gpt-oss-20b', 'chat'], ['gpt-image-2', 'image', 'pro'], ['gpt-image-1.5', 'image'],
    ] },
    { key: 'google', label: 'Google', logo: LOBE('gemini'), models: [
        ['gemini-4-argon', 'chat', 'pro'], ['gemini-4-carbon', 'chat', 'pro'], ['gemini-3.1-pro-preview', 'chat', 'pro'], ['gemini-2.5-pro', 'chat', 'pro'],
        ['gemini-3.8-flash', 'chat'], ['gemini-3.8-flash-thinking', 'chat'], ['gemini-3.7-flash', 'chat'], ['gemini-3.7-flash-thinking', 'chat'],
        ['gemini-3.6-flash', 'chat'], ['gemini-3.6-flash-thinking', 'chat'], ['gemini-3.5-flash', 'chat'], ['gemini-3.5-flash-thinking', 'chat'],
        ['gemini-3.5-flash-lite', 'chat'], ['gemini-3.5-flash-lite-thinking', 'chat'], ['gemini-3-flash-preview', 'chat'], ['gemini-3-flash-preview-thinking', 'chat'],
        ['gemini-3.1-flash-lite', 'chat'], ['gemini-3.1-flash-lite-thinking', 'chat'], ['gemini-2.5-flash', 'chat'], ['gemini-2.5-flash-thinking', 'chat'],
        ['gemini-2.5-flash-lite', 'chat'], ['gemma-4-31b-it', 'chat'], ['gemma-4-26b-a4b-it', 'chat'],
        ['gemini-3-pro-image', 'image', 'pro'], ['gemini-3.1-flash-image', 'image'], ['gemini-3.1-flash-lite-image', 'image'], ['gemini-2.5-flash-image', 'image'], ['nano-banana-2.1', 'image'], ['nano-banana-2', 'image'],
    ] },
    { key: 'xai', label: 'xAI', logo: LOBE('grok', false), models: [
        ['grok-4.7', 'chat', 'pro'], ['grok-4.6', 'chat', 'pro'], ['grok-4.5', 'chat', 'pro'], ['grok-4.3', 'chat'],
        ['grok-4.20-reasoning', 'chat'], ['grok-4.20-non-reasoning', 'chat'], ['grok-uncensored', 'chat'],
    ] },
    { key: 'deepseek', label: 'DeepSeek', logo: LOBE('deepseek'), models: [
        ['deepseek-v4.1-flash', 'chat'], ['deepseek-v4.1-flash-1017', 'chat'], ['deepseek-v4-pro', 'chat', 'pro'], ['deepseek-v4-pro-0813', 'chat', 'pro'],
        ['deepseek-v4-flash', 'chat'], ['deepseek-v4-flash-0731', 'chat'], ['deepseek-v3.2', 'chat'], ['deepseek-reasoner', 'chat'], ['deepseek-chat', 'chat'],
    ] },
    { key: 'mistral', label: 'Mistral', logo: LOBE('mistral'), models: [
        ['mistral-large-4', 'chat'], ['mistral-large-latest', 'chat'], ['mistral-large-2512', 'chat'], ['mistral-medium-3-5', 'chat'],
        ['mistral-medium-latest', 'chat'], ['mistral-medium-2508', 'chat'], ['mistral-small-2603', 'chat'], ['mistral-small-latest', 'chat'],
        ['codestral-latest', 'chat'], ['codestral-2508', 'chat'],
    ] },
    { key: 'moonshot', label: 'Moonshot', logo: LOBE('kimi'), models: [['kimi-k3', 'chat', 'pro'], ['kimi-k2.7-code', 'chat'], ['kimi-k2.6', 'chat']] },
    { key: 'qwen', label: 'Qwen', logo: LOBE('qwen'), models: [['qwen3.8-27b', 'chat'], ['qwen3.6-27b', 'chat']] },
    { key: 'zai', label: 'Z.ai', logo: LOBE('zhipu'), models: [['glm-5.3', 'chat'], ['glm-5.3-flash', 'chat'], ['glm-5.2', 'chat'], ['glm-5.1', 'chat']] },
    { key: 'perplexity', label: 'Perplexity', logo: LOBE('perplexity'), models: [
        ['sonar', 'chat'], ['sonar-pro', 'chat'], ['sonar-reasoning-pro', 'chat', 'pro'], ['sonar-deep-research', 'chat', 'pro'],
    ] },
    { key: 'cohere', label: 'Cohere', logo: LOBE('cohere'), models: [
        ['command-a', 'chat'], ['command-a-plus', 'chat'], ['command-a-reasoning', 'chat'], ['command-a-vision', 'chat'],
        ['command-r', 'chat'], ['command-r-7b', 'chat'], ['command-r-plus', 'chat'], ['c4ai-aya-expanse-32b', 'chat'], ['c4ai-aya-vision-32b', 'chat'],
    ] },
    { key: 'minimax', label: 'MiniMax', logo: LOBE('minimax'), models: [['minimax-m3', 'chat'], ['minimax-m2.7', 'chat']] },
    { key: 'nvidia', label: 'Nvidia', logo: LOBE('nvidia'), models: [['nemotron-3-super', 'chat']] },
    { key: 'xiaomi', label: 'Xiaomi', logo: LOBE('xiaomimimo', false), models: [['mimo-v2.6-flash', 'chat']] },
    { key: 'meta', label: 'Meta', logo: LOBE('meta'), models: [['llama-3.1-8b-ludicrous', 'chat']] },
    { key: 'bfl', label: 'Black Forest Labs', logo: LOBE('bfl', false), models: [['flux.2-klein', 'image']] },
    { key: 'prunaai', label: 'PrunaAI', logo: [], models: [['p-image', 'image']] },
    { key: 'navyai', label: 'NavyAI', logo: [], models: [
        ['devious-uncensored', 'chat'], ['laborratse-de-uncensored', 'chat'], ['laborratse-uncensored', 'chat'],
        ['revenant-uncensored', 'chat'], ['schizogpt', 'chat'],
    ] },
    { key: 'venice', label: 'Venice', logo: [], models: [
        ['venice-uncensored', 'chat'], ['venice-uncensored-role-play', 'chat'], ['deepseek-v3.2-venice', 'chat'],
        ['deepseek-v4-flash-venice', 'chat'], ['glm-4.7-flash-heretic', 'chat'], ['glm-5-venice', 'chat'],
        ['glm-5.1-venice', 'chat'], ['glm-5.2-venice', 'chat'],
    ] },
];

/** Not chat or image models, so not offered. */
export const UNSUPPORTED = [
    'eleven_flash_v2', 'eleven_flash_v2_5', 'eleven_multilingual_v2', 'eleven_turbo_v2', 'eleven_turbo_v2_5', 'eleven_v3', 'eleven_v4',
    'eleven_v4_turbo', 'scribe_v2', 'whisper-large-v3', 'whisper-large-v3-turbo', 'omni-moderation-latest', 'gemini-3.8-flash-tts',
    'gemini-embedding-2-preview', 'gemini-embedding-001', 'veo-3.1',
];

/** Which NavyAI plan the key is on, and what that plan can call. */
const PLAN_RANK = { free: 0, plus: 1, max: 2, ultra: 3 };
export const aiPlan = () => (PLAN_RANK[String(process.env.AI_PLAN ?? 'plus').toLowerCase()] === undefined ? 'plus' : String(process.env.AI_PLAN ?? 'plus').toLowerCase());
/** The lowest NavyAI plan that can call a model: the top models need Plus, Claude Opus needs Max. */
const needs = (flags) => (flags.includes('ultra') ? 3 : flags.includes('max') ? 2 : flags.includes('pro') ? 1 : 0);

/* ------------------------------------------------------------ the free plan */
/**
 * On AI_PLAN=free the menu is every model NavyAI serves free (`premium: false` and no `required_plan` in its
 * /v1/models list), nothing else. The list is read from NavyAI with the bot's key on start-up and every six
 * hours, so a model NavyAI makes free (or stops giving free) shows up without a code change. Until the first
 * read answers, or when it fails, this copy of NavyAI's free list (read 27 Nov 2026) is used.
 */
const FREE_FALLBACK = new Set([
    'gemini-3.1-flash-lite', 'gemini-3.1-flash-lite-thinking', 'gemini-3-flash-preview', 'gemini-3-flash-preview-thinking', 'gemini-2.5-flash',
    'gemini-2.5-flash-thinking', 'gemini-2.5-flash-lite', 'gemma-4-31b-it', 'gemma-4-26b-a4b-it', 'nano-banana-2.1', 'nano-banana-2',
    'mistral-small-2603', 'mistral-small-latest', 'mistral-medium-3-5', 'mistral-medium-2508', 'mistral-medium-latest', 'mistral-large-4',
    'mistral-large-2512', 'mistral-large-latest', 'codestral-2508', 'codestral-latest',
    'sonar', 'sonar-pro', 'sonar-reasoning-pro', 'sonar-deep-research',
    'command-a-plus', 'command-a', 'command-a-vision', 'command-a-reasoning', 'command-r-7b', 'command-r', 'command-r-plus', 'c4ai-aya-expanse-32b', 'c4ai-aya-vision-32b',
    'gpt-oss-20b', 'gpt-oss-120b',
    'deepseek-v4.1-flash-1017', 'deepseek-v4.1-flash', 'deepseek-v4-flash-0731', 'deepseek-v4-flash', 'deepseek-v4-pro-0813', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner', 'deepseek-v3.2',
    'kimi-k2.7-code', 'kimi-k2.6', 'glm-5.3', 'glm-5.3-flash', 'glm-5.2', 'glm-5.1', 'qwen3.8-27b', 'qwen3.6-27b', 'mimo-v2.6-flash', 'minimax-m3', 'nemotron-3-super',
    'llama-3.1-8b-ludicrous', 'schizogpt', 'devious-uncensored', 'revenant-uncensored', 'laborratse-uncensored', 'laborratse-de-uncensored',
    'venice-uncensored', 'venice-uncensored-role-play', 'deepseek-v4-flash-venice', 'deepseek-v3.2-venice', 'glm-5-venice', 'glm-5.1-venice', 'glm-5.2-venice', 'glm-4.7-flash-heretic',
    'grok-uncensored', 'flux.2-klein', 'p-image',
]);
/** NavyAI's owned_by → the menu's company. */
const OWNER = {
    google: 'google', openai: 'openai', anthropic: 'anthropic', xai: 'xai', deepseek: 'deepseek', mistral: 'mistral', mistralai: 'mistral',
    moonshot: 'moonshot', moonshotai: 'moonshot', alibaba: 'qwen', qwen: 'qwen', zai: 'zai', 'z.ai': 'zai', zhipu: 'zai', zhipuai: 'zai',
    perplexity: 'perplexity', cohere: 'cohere', minimax: 'minimax', nvidia: 'nvidia', xiaomi: 'xiaomi', meta: 'meta', 'meta-llama': 'meta',
    'blackforest-ai': 'bfl', bfl: 'bfl', 'pruna-ai': 'prunaai', prunaai: 'prunaai', navyai: 'navyai', venice: 'venice',
};
/** Voice, transcription, embedding, video and moderation models: they cannot chat. */
const NOT_CHAT = /^(eleven_|scribe_|whisper|omni-moderation|veo-)|embedding|-tts$/;
let live = null; // { at, free: Set, extra: Map<company key, [id, kind][]>, all: [{ id, kind, key }] }
let reading = null;
const base = () => (process.env.AI_BASE_URL ?? '').replace(/\/+$/, '');
/** Is the endpoint NavyAI? Only NavyAI's menu uses the company list and plans above. */
export const onNavy = () => {
    try {
        return /(^|\.)api\.navy$/i.test(new URL(base()).hostname);
    }
    catch {
        return false;
    }
};
/** The endpoint's name for the menu: https://codeify.cc/v1 → "Codeify". */
export const endpointLabel = () => {
    try {
        const name = new URL(base()).hostname.replace(/^(api|www)\./i, '').split('.')[0];
        return name ? name[0].toUpperCase() + name.slice(1) : 'AI';
    }
    catch {
        return 'AI';
    }
};
/** The maker a model's name gives away, for grouping another endpoint's list. Null: it goes under the endpoint. */
const MAKER = [
    [/^(claude|anthropic)/, 'anthropic'], [/^(gpt|chatgpt|o\d(-|$)|dall-e)/, 'openai'], [/^(gemini|gemma|nano-banana|imagen)/, 'google'],
    [/^grok/, 'xai'], [/^deepseek/, 'deepseek'], [/^(mistral|codestral|magistral|devstral|ministral)/, 'mistral'], [/^kimi/, 'moonshot'],
    [/^(qwen|qwq)/, 'qwen'], [/^glm/, 'zai'], [/^(llama|meta-llama)/, 'meta'], [/^sonar/, 'perplexity'], [/^(command|c4ai)/, 'cohere'],
    [/^minimax/, 'minimax'], [/^(nemotron|nvidia)/, 'nvidia'], [/^flux/, 'bfl'],
];
const makerOf = (id) => MAKER.find(([re]) => re.test(String(id).toLowerCase().replace(/^[\w-]+\//, '')))?.[1] ?? null;
/** Reads NavyAI's model list (at most every six hours, never two reads at once). Never throws. */
export async function refreshFreeModels({ force = false } = {}) {
    const key = (process.env.AI_API_KEY ?? '').trim().replace(/^["'`]+|["'`]+$/g, '');
    // Any OpenAI-compatible endpoint lists its models the same way; one with no plan fields (codeify) has every
    // listed model in the menu, so nobody can pick a model it does not serve.
    if (!key || !base())
        return live;
    if (!force && live && Date.now() - live.at < 6 * 60 * 60_000)
        return live;
    reading ??= (async () => {
        try {
            const res = await fetch(`${base()}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
            if (!res.ok)
                throw new Error(`status ${res.status}`);
            const body = await res.json();
            const free = new Set();
            const extra = new Map();
            // Another endpoint: every model it lists that can chat or draw, grouped by maker (see MAKER).
            if (!onNavy()) {
                const all = [];
                for (const m of Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : []) {
                    const id = String(m?.id ?? m ?? '');
                    if (!id || NOT_CHAT.test(id) || all.some((x) => x.id === id))
                        continue;
                    const out = [...(m?.output_modalities ?? []), m?.modality ?? ''].join(' ');
                    const kind = m?.supports_image_output || (/image/.test(out) && !/text/.test(out)) || /^(dall-e|gpt-image|imagen|flux)/i.test(id) ? 'image' : 'chat';
                    all.push({ id, kind, key: makerOf(id) ?? 'endpoint' });
                }
                if (all.length)
                    live = { at: Date.now(), free: new Set(all.map((x) => x.id)), extra, all };
                else
                    throw new Error('empty model list');
                return live;
            }
            for (const m of body?.data ?? []) {
                if (!m?.id || m.premium || m.required_plan || NOT_CHAT.test(m.id))
                    continue;
                free.add(m.id);
                if (BY_ID.has(m.id))
                    continue;
                const out = [...(m.output_modalities ?? []), m.modality ?? ''].join(' ');
                const kind = m.supports_image_output || (/image/.test(out) && !/text/.test(out)) ? 'image' : 'chat';
                const company = OWNER[String(m.owned_by ?? '').toLowerCase()] ?? 'navyai';
                if (!extra.has(company))
                    extra.set(company, []);
                extra.get(company).push([m.id, kind]);
            }
            if (free.size)
                live = { at: Date.now(), free, extra };
        }
        catch {
            // Try again in ten minutes rather than on every menu.
            if (live)
                live.at = Date.now() - 6 * 60 * 60_000 + 10 * 60_000;
            else
                live = { at: Date.now() - 6 * 60 * 60_000 + 10 * 60_000, free: null, extra: new Map() };
        }
        finally {
            reading = null;
        }
        return live;
    })();
    return reading;
}
const freeSet = () => live?.free ?? FREE_FALLBACK;
/** Is the model one NavyAI serves on the free plan? */
export const isFree = (id) => freeSet().has(String(id));

const BY_ID = new Map();
for (const company of COMPANIES) {
    for (const [id, kind, flags = ''] of company.models)
        BY_ID.set(id, { id, kind, company: company.label, key: company.key, pro: flags.includes('pro'), needs: needs(flags) });
}
/** A free model NavyAI added that the list above does not have yet. */
const extraModel = (id) => {
    for (const [key, models] of live?.extra ?? []) {
        const hit = models.find(([m]) => m === id);
        if (hit) {
            const c = COMPANIES.find((x) => x.key === key);
            return { id, kind: hit[1], company: c?.label ?? 'NavyAI', key, pro: false, needs: 0 };
        }
    }
    return null;
};

/** `{ id, kind, company, key, pro, available }` for a model id from the menu, or null for anything else. */
export const findModel = (id) => {
    if (!onNavy()) {
        const hit = live?.all?.find((x) => x.id === String(id));
        if (!hit)
            return null;
        const label = COMPANIES.find((c) => c.key === hit.key)?.label ?? endpointLabel();
        return { id: hit.id, kind: hit.kind, company: label, key: hit.key, pro: false, needs: 0, available: true };
    }
    const m = BY_ID.get(String(id)) ?? extraModel(String(id));
    if (!m)
        return null;
    // On the free plan nothing NavyAI gives away free is held back for bounty Premium: everyone can pick every free model.
    if (aiPlan() === 'free')
        return { ...m, pro: m.pro && !isFree(m.id), available: isFree(m.id) };
    return { ...m, available: m.needs <= PLAN_RANK[aiPlan()] };
};

/** The companies with only the models this plan can call (companies left with none are dropped). */
export const menuCompanies = () => {
    refreshFreeModels().catch(() => { });
    if (!onNavy()) {
        // Only what the endpoint lists: makers in the usual order, then everything else under the endpoint's name.
        const groups = [...COMPANIES.map((c) => ({ ...c, models: [] })), { key: 'endpoint', label: endpointLabel(), logo: [], models: [] }];
        for (const m of live?.all ?? [])
            groups.find((g) => g.key === m.key)?.models.push([m.id, m.kind]);
        return groups.filter((g) => g.models.length);
    }
    return COMPANIES
        .map((c) => ({ ...c, models: [...c.models, ...(aiPlan() === 'free' ? live?.extra?.get(c.key) ?? [] : [])].filter(([id]) => findModel(id)?.available) }))
        .filter((c) => c.models.length);
};

/** Company emoji names, for core/emoji.js to download and upload (`ai_<key>` → candidate URLs). */
export const COMPANY_LOGOS = Object.fromEntries(COMPANIES.filter((c) => c.logo?.length).map((c) => [`ai_${c.key}`, c.logo]));

export const PAGE_SIZE = 4;
export const pageCount = () => Math.ceil(menuCompanies().length / PAGE_SIZE);

// Read the live list once the bot starts, so the first `/ai models` already has it.
setTimeout(() => refreshFreeModels().catch(() => { }), 5_000).unref?.();
