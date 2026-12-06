/**
 * ,ai — chat, images, summaries and explanations.
 *
 * Providers, keys and fallbacks live in core/ai.js. Every use counts against a
 * per-person daily limit (premium users get 3×, bounty admins are unlimited).
 *
 * How the replies look (the thinking line, the title / answer / small print card, the
 * Reply button, the outage card) is in ../ui.js; running a request and its buttons is in ../jobs.js.
 */
import { PermissionFlagsBits } from 'discord.js';
import { eq } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { UsageError, UpstreamError } from '../../../core/errors.js';
import { humanDuration } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { aiReady, keySummary, testProviders } from '../../../core/ai.js';
import { logger } from '../../../core/logger.js';

// One line at start-up saying which AI keys were found (never the keys themselves).
logger.info({ ai: keySummary() }, 'ai keys found');
import { db, invalidateGuild, schema } from '../../../db/index.js';
import { openPanel } from '../models.js';
import { AI_UNLIMITED, allowanceText, forgetConversation, memoryKey, useQuota } from '../shared.js';
import { aiConfigCommand } from '../config.js';
import { cid } from '../../../core/client.js';
import { btn, sheet } from '../../../core/sheet.js';
import { isAdmin, isPremiumUser } from '../../../core/premium.js';
import { askJob, imageJob, startJob, textJob } from '../jobs.js';
import { linkedKey } from '../../../core/byok.js';
import { OWN_QUOTA } from '../shared.js';
import { keyPanel, looksLikeKey } from '../keys.js';
import { runBuild } from '../build.js';
import { sendPrivately } from '../../../core/sheet.js';
import { aiCharacterCommand } from '../charactercmd.js';

function needReady() {
    if (!aiReady())
        throw new UpstreamError('AI is not set up on this bot yet.', 'No AI key was found in bounty/.env. Add one (GEMINI_API_KEY=AIza…, GROQ_API_KEY=gsk_…, OPENAI_API_KEY=sk-…, …) and restart.');
}
async function spend(ctx, kind = 'text') {
    const q = await useQuota(ctx.author.id, kind);
    if (!q.ok)
        throw new UsageError(`You have used all ${q.limit} AI ${kind === 'image' ? 'images' : 'requests'} for today.`, `It resets 24 hours after your first one. Premium gives 3× more: ${ctx.guildConfig.prefix}premium`);
    return q;
}
/** The message this one replies to, if any. */
const repliedTo = async (ctx) => {
    const id = ctx.message?.reference?.messageId;
    return id ? ctx.channel.messages.fetch(id).catch(() => null) : null;
};
/** Links to the images on the command message and the message it replies to (the job downloads them). */
function imageUrlsFrom(...messages) {
    const urls = [];
    // A slash command's picture comes in its `image` upload box (slashAttachment), not on a message.
    const ctx = messages.find((m) => m?.isSlash !== undefined && typeof m.attachment === 'function');
    if (ctx) {
        messages = messages.filter((m) => m !== ctx);
        const up = ctx.isSlash ? ctx.attachment('image') : null;
        if (up?.url && /\.(png|jpe?g|gif|webp)(\?|$)/i.test(up.url))
            urls.push(up.url);
        messages = [ctx.message, ...messages];
    }
    for (const m of messages.filter(Boolean)) {
        for (const a of m.attachments?.values() ?? [])
            if ((a.contentType ?? '').startsWith('image/')) urls.push(a.url);
        for (const e of m.embeds ?? [])
            if (e.image?.url) urls.push(e.image.url); else if (e.thumbnail?.url) urls.push(e.thumbnail.url);
    }
    return urls.slice(0, 3);
}
/**
 * Where the conversation lives. Used as an app in a server bounty isn't in, Discord sends the channel's ID
 * but no channel, so the ID is read from the interaction (and the person, as a last resort).
 */
const channelIdOf = (ctx) => ctx.channel?.id ?? ctx.interaction?.channelId ?? `u${ctx.author.id}`;
const ids = (ctx) => ({ userId: ctx.author.id, channelId: channelIdOf(ctx) });

export const ai = defineCommand({
    name: 'ai',
    aliases: ['gpt', 'gemini'],
    module: 'Utility',
    dmSafe: true,
    description: 'Chat with AI, make images, summarize channels and more',
    usage: 'ai <question>',
    // ,ai <question> is the same as ,ai ask <question>.
    execute: (ctx) => {
        if (ctx.args.length || ctx.message?.attachments?.size)
            return ai.subcommands.ask.execute(ctx);
        const p = ctx.guildConfig.prefix;
        const line = (cmd, what) => '`' + p + cmd + '` ' + what;
        return ctx.send({
            title: `${emoji('sparkle2')} rival AI`,
            description: [
                line('ai <question>', 'ask anything (attach an image to ask about it). Answers show a map, a picture, a Roblox avatar or links when they help'),
                line('ai image <idea>', 'make an image'),
                line('ai summarize', 'catch up on this channel'),
                line('ai explain', '(reply to a message) explain it simply'),
                line('ai rewrite', 'fix spelling or change the tone'),
                line('ai describe', 'describe an image'),
                line('ai models', 'pick which AI model answers you'),
                line('ai key', 'link your own AI key (Claude, OpenAI, Gemini…) and answer with your model'),
                line('ai build <idea>', 'build a website with your key, step by step'),
                line('ai config', 'answer length, tone, language and your own instructions'),
                line('ai character', 'AI characters with their own name, picture and personality, chatting in the channels you pick (staff)'),
                'Or just mention me with a question.',
            ].join('\n'),
            footer: `${p}ai limits shows what you have left today`,
        });
    },
    subcommands: {
        ask: {
            name: 'ask', aliases: ['chat', 'q'], module: 'Utility', dmSafe: true,
            description: 'Ask anything. It remembers the chat, reads images, and shows maps, pictures and links when they help',
            usage: 'ai ask <question>',
            slashAttachment: 'A picture to ask about (optional)',
            examples: ['ai ask explain the offside rule simply', 'ai ask where is England', 'ai ask what does a red panda look like', 'ai ask what is in this picture (with an image)'],
            cooldown: { uses: 6, windowMs: 60_000 },
            execute: async (ctx) => {
                const question = ctx.rest();
                const ref = await repliedTo(ctx);
                const imageUrls = imageUrlsFrom(ctx, ref);
                if (!question && !imageUrls.length)
                    throw new UsageError('Ask something.', `Example: ${ctx.guildConfig.prefix}ai ask how do black holes form`);
                if (question.length > 2000)
                    throw new UsageError('Keep it under 2000 characters.');
                // On their own key (/ai key) nothing comes off bounty's allowance, and bounty's own keys aren't needed.
                const own = (await linkedKey(ctx.author.id).catch(() => null))?.useOwn;
                if (!own)
                    needReady();
                const q = own ? OWN_QUOTA : await spend(ctx);
                const context = ref?.content ? `(Replying to ${ref.author.username}: "${ref.content.slice(0, 1500)}")\n` : '';
                return startJob(ctx, await askJob({ ...ids(ctx), question, imageUrls, context }), q);
            },
        },
        image: {
            name: 'image', aliases: ['img', 'imagine', 'draw'], module: 'Utility', dmSafe: true,
            description: 'Make an image from a description',
            usage: 'ai image <description>',
            examples: ['ai image a corgi wearing sunglasses, watercolor style'],
            cooldown: { uses: 3, windowMs: 60_000 },
            execute: async (ctx) => {
                const prompt = ctx.rest();
                if (!prompt)
                    throw new UsageError('Describe the image you want.');
                if (prompt.length > 800)
                    throw new UsageError('Keep the description under 800 characters.');
                needReady();
                const q = await spend(ctx, 'image');
                return startJob(ctx, imageJob({ ...ids(ctx), prompt }), q);
            },
        },
        describe: {
            name: 'describe', aliases: ['vision', 'see', 'look'], module: 'Utility', dmSafe: true,
            description: 'Describe an image (attach one, or reply to a message with one)',
            usage: 'ai describe [question]',
            slashAttachment: 'The picture to describe',
            cooldown: { uses: 4, windowMs: 60_000 },
            execute: async (ctx) => {
                const ref = await repliedTo(ctx);
                const imageUrls = imageUrlsFrom(ctx, ref);
                if (!imageUrls.length)
                    throw new UsageError(ctx.isSlash ? 'Add a picture in the `image` box.' : 'Attach an image, or reply to a message that has one.');
                needReady();
                const q = await spend(ctx);
                const question = ctx.rest();
                return startJob(ctx, textJob({
                    ...ids(ctx), kind: 'describe', title: question || 'Describe this image', imageUrls, usePicked: false,
                    content: question || 'Describe this image in detail. If there is text in it, include it.',
                }), q);
            },
        },
        summarize: {
            name: 'summarize', aliases: ['summary', 'tldr', 'catchup'], module: 'Utility',
            description: 'Catch up: a short summary of the recent messages in this channel',
            usage: 'ai summarize [messages, 10-100, premium up to 500]',
            examples: ['ai summarize', 'ai tldr 100', 'ai tldr 500'],
            cooldown: { uses: 2, windowMs: 60_000 },
            execute: async (ctx) => {
                const premium = (await ctx.premium()).any;
                const n = Math.min(Math.max(Number.parseInt(ctx.args[0] ?? '50', 10) || 50, 10), premium ? 500 : 100);
                needReady();
                // Used as an app somewhere bounty isn't, Discord gives no channel to read.
                if (!ctx.channel?.messages?.fetch)
                    throw new UsageError("rival can't read the messages here.", 'Run it in a server rival is in, or in your DMs with rival.');
                // Discord hands back 100 at a time, so longer premium catch-ups page backwards.
                const all = [];
                let before = ctx.message?.id;
                while (all.length < n) {
                    const page = await ctx.channel.messages.fetch({ limit: Math.min(100, n - all.length), ...(before ? { before } : {}) }).catch(() => null);
                    if (!page?.size)
                        break;
                    all.push(...page.values());
                    before = page.last().id;
                    if (page.size < 100)
                        break;
                }
                const lines = all.reverse()
                    .filter((m) => m.content && !m.author.bot)
                    .map((m) => `${m.member?.displayName ?? m.author.username}: ${m.content.slice(0, 400)}`);
                if (lines.length < 3)
                    throw new UsageError('Not enough to summarize.', 'There are not enough recent messages from people here.');
                const q = await spend(ctx);
                return startJob(ctx, textJob({
                    ...ids(ctx), kind: 'summarize', title: `Catch-up: last ${lines.length} messages`, maxTokens: lines.length > 120 ? 1000 : 700,
                    system: 'You summarize Discord conversations. Write 3 to 8 short bullet points covering the main topics, decisions and questions, naming who said what. Plain and neutral. No preamble.',
                    content: lines.join('\n').slice(premium ? -48_000 : -14_000),
                }), q);
            },
        },
        explain: {
            name: 'explain', aliases: ['eli5', 'what'], module: 'Utility', dmSafe: true,
            description: 'Explain a message simply (reply to it), or explain anything you type',
            usage: 'ai explain [text] (or reply to a message)',
            cooldown: { uses: 5, windowMs: 60_000 },
            execute: async (ctx) => {
                const ref = await repliedTo(ctx);
                const text = ctx.rest() || ref?.content;
                if (!text)
                    throw new UsageError('Reply to a message, or type what you want explained.');
                needReady();
                const q = await spend(ctx);
                return startJob(ctx, textJob({
                    ...ids(ctx), kind: 'explain', title: text, maxTokens: 600, content: text.slice(0, 3000),
                    system: 'Explain the following simply, as if to a curious teenager. Define jargon and slang. Short paragraphs or bullets. No preamble.',
                }), q);
            },
        },
        rewrite: {
            name: 'rewrite', aliases: ['fix', 'improve'], module: 'Utility', dmSafe: true,
            description: 'Rewrite text: fix the spelling, or change its tone',
            usage: 'ai rewrite [tone] | <text>',
            examples: ['ai rewrite i dont no what u mean', 'ai rewrite formal | yo can u send the file'],
            cooldown: { uses: 5, windowMs: 60_000 },
            execute: async (ctx) => {
                const raw = ctx.rest() || (await repliedTo(ctx))?.content || '';
                const bar = raw.indexOf('|');
                const tone = bar > 0 && bar < 40 ? raw.slice(0, bar).trim() : '';
                const text = bar > 0 && bar < 40 ? raw.slice(bar + 1).trim() : raw;
                if (!text)
                    throw new UsageError('Give the text to rewrite.', 'Example: ai rewrite formal | yo can u send the file');
                needReady();
                const q = await spend(ctx);
                return startJob(ctx, textJob({
                    ...ids(ctx), kind: 'rewrite', title: `${tone ? `${tone}: ` : ''}${text}`, maxTokens: 600, content: text.slice(0, 3000),
                    system: `Rewrite the user's text${tone ? ` in a ${tone} tone` : ' with correct spelling, grammar and punctuation, keeping its meaning and voice'}. Reply with only the rewritten text.`,
                }), q);
            },
        },
        key: {
            name: 'key', aliases: ['apikey', 'byok', 'ownkey', 'mykey'], module: 'Utility', dmSafe: true,
            description: 'Link your own AI key (Claude, OpenAI, Gemini…) so the AI answers with your model',
            usage: 'ai key',
            execute: async (ctx) => {
                // A key typed into a channel is out in the open: take it down and say so.
                if (!ctx.isSlash && (ctx.args.length || looksLikeKey(ctx.message?.content))) {
                    await ctx.message?.delete().catch(() => undefined);
                    await ctx.warn('Never paste an API key in a channel: I deleted your message. Anyone who saw it could use it, so make a new key, then use `/ai key` (or this command alone): the key goes in a private form.');
                    return;
                }
                return sendPrivately(ctx, await keyPanel(ctx.author.id));
            },
        },
        build: {
            name: 'build', aliases: ['website', 'site', 'web', 'webbuild'], module: 'Utility', dmSafe: true,
            description: 'Build a website with your own AI key, showing each step as it goes',
            usage: 'ai build <idea>',
            examples: ['ai build a landing page for my Minecraft server called Emberfall', 'ai build a portfolio for a photographer, dark and minimal'],
            cooldown: { uses: 2, windowMs: 10 * 60_000 },
            execute: async (ctx) => {
                const idea = ctx.rest().trim();
                if (!idea)
                    throw new UsageError('Say what the site is for.', `Example: ${ctx.guildConfig?.prefix ?? ','}ai build a landing page for my Minecraft server called Emberfall`);
                if (idea.length > 1500)
                    throw new UsageError('Keep it under 1500 characters.');
                const link = await linkedKey(ctx.author.id).catch(() => null);
                if (!link?.useOwn)
                    throw new UsageError('Building a site uses your own AI key.', 'Link one with `/ai key`: Claude, OpenAI, Gemini, Grok, Groq, OpenRouter, DeepSeek or Mistral. It runs on your account, not rival\'s allowance.');
                return runBuild(ctx, idea, link);
            },
        },
        models: {
            name: 'models', aliases: ['model', 'picker'], module: 'Utility', dmSafe: true,
            description: 'Pick which AI model answers you, from a menu of companies',
            execute: (ctx) => openPanel(ctx),
        },
        status: {
            name: 'status', aliases: ['test', 'keys', 'health'], module: 'Utility', dmSafe: true, developerOnly: true,
            description: 'Test every AI key and show which ones work (bot developers only)',
            usage: 'ai status',
            execute: async (ctx) => {
                const results = await testProviders();
                const lines = results.length
                    ? results.map((r) => `${r.ok ? emoji('check2_green') : emoji('cross2_red')} **${r.label}** · \`${r.model}\`${r.ok ? ` · ${r.ms}ms` : `\n-# ${r.note}`}`)
                    : [`${emoji('cross2_red')} No AI keys were found in .env.`];
                return ctx.send({
                    title: `${emoji('robot')} AI providers`,
                    description: [`Keys found: **${keySummary()}**`, '', ...lines].join('\n').slice(0, 4000),
                    footer: 'Names are read from .env at start-up; restart after editing it. Keys are never shown.',
                });
            },
        },
        reset: {
            name: 'reset', aliases: ['forget', 'new', 'clear'], module: 'Utility', dmSafe: true,
            description: 'Start a fresh conversation (the AI forgets this chat)',
            execute: async (ctx) => {
                await forgetConversation(memoryKey(channelIdOf(ctx), ctx.author.id));
                return ctx.ok('Fresh start. The AI forgot your conversation here.');
            },
        },
        limits: {
            name: 'limits', aliases: ['usage', 'quota', 'left'], module: 'Utility', dmSafe: true,
            description: 'How many AI requests and images you have left today',
            execute: async (ctx) => {
                const uid = ctx.author.id;
                const free = !AI_UNLIMITED && !isAdmin(uid) && !(await isPremiumUser(uid).catch(() => false));
                return ctx.send(sheet(ctx.client)
                    .header('bolt', 'Your AI today', AI_UNLIMITED ? 'No daily limits: use it as much as you like.' : 'Each allowance resets 24 hours after you first use it.')
                    .rule()
                    .text(await allowanceText(uid))
                    .rule({ large: true })
                    .row(btn({ id: cid.build('aiconfig', 'open', uid), label: 'AI settings', icon: 'settings' }), btn({ id: cid.build('usage', 'open', uid), label: 'Your usage', icon: 'gi_stats' }))
                    .footer(free ? 'Premium gives 3× more: /premium buy' : null)
                    .payload());
            },
        },
        config: aiConfigCommand,
        character: aiCharacterCommand,
        channel: {
            name: 'channel', aliases: ['chatchannel', 'setchannel'], module: 'Utility', dmSafe: false,
            description: 'Pick a channel where rival chats with everyone automatically (or "off")',
            usage: 'ai channel <#channel | off>',
            // The usage alone made /ai channel one required channel picker, so "off" could not be given there and
            // nobody could turn the AI channel off with the slash command (hesis, 2026-12-01). Both are optional now:
            // pick a channel, or choose "Turn it off".
            slashOptions: [
                { name: 'channel', type: 'channel', description: 'The channel rival chats in', channelTypes: [0, 5] },
                { name: 'off', type: 'string', description: 'Turn the AI channel off', choices: [{ name: 'Turn it off', value: 'off' }] },
            ],
            userPermissions: [PermissionFlagsBits.ManageGuild],
            execute: async (ctx) => {
                // "off" wins wherever it is, so "/ai channel channel:#x off:Turn it off" turns it off rather than on.
                const raw = ctx.args.some((a) => /^(off|none|disable|remove)$/i.test(a)) ? 'off' : (ctx.args[0] ?? '');
                if (!raw)
                    return ctx.send({ description: ctx.guildConfig.aiChannelId ? `rival chats in <#${ctx.guildConfig.aiChannelId}>. Turn it off with \`${ctx.guildConfig.prefix}ai channel off\`.` : `No AI channel yet. Pick one with \`${ctx.guildConfig.prefix}ai channel #channel\`.` });
                const off = /^(off|none|disable|remove)$/i.test(raw);
                const id = off ? null : raw.match(/^<#(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
                const ch = id ? ctx.guild.channels.cache.get(id) : null;
                if (!off && !ch?.isTextBased())
                    throw new UsageError('Mention a text channel, or say off.');
                await db.insert(schema.guilds).values({ id: ctx.guild.id }).onConflictDoNothing();
                await db.update(schema.guilds).set({ aiChannelId: off ? null : ch.id }).where(eq(schema.guilds.id, ctx.guild.id));
                await invalidateGuild(ctx.guild.id);
                return ctx.ok(off ? 'The AI channel is off.' : `rival now chats in ${ch}. Messages starting with the prefix still run commands.`);
            },
        },
    },
});
