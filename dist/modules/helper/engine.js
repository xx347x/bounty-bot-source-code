/**
 * The helper: answers posts in support forums with AI, hands them to the team
 * when it should, and welcomes posts in suggestion forums with a numbered,
 * voteable card.
 *
 * Support post lifecycle (per thread, stored in helper_threads):
 *   bot   → the assistant answers the poster (debounced, so three quick messages get one answer)
 *   team  → handed to staff (by the AI, the poster, "Still broken" too often, too many replies,
 *           or staff speaking in the post). The assistant stays quiet until "Hand back to bot".
 *   solved → "Fixed it" was pressed. A new message from the poster reopens it.
 *
 * Which forums, the staff role and every switch are set with `,helper` (developers only).
 */
import {
    ActionRowBuilder, ChannelType, Events, MessageFlags, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { cid } from '../../core/client.js';
import { logger } from '../../core/logger.js';
import { AiError, chat, fetchImage } from '../../core/ai.js';
import * as premium from '../../core/premium.js';
import { getGuildConfig } from '../../db/index.js';
import { countVotes, getConfig, getThread, nextSuggestionNumber, setThread, vote } from './store.js';
import { exampleOf, findCommand, liveStatus, searchCommands, topLevelNames } from './knowledge.js';
import {
    COLORS, NS, SUGGESTION_STATUSES, answerCard, commandCard, handoffCard, noticeCard, reopenedCard, sharedCodeCard, statusCard,
    emoji, suggestionCard, takeoverCard,
} from './cards.js';

const ANSWER_DELAY_MS = 4000;
const FIRST_ANSWER_DELAY_MS = 2500;
const SHARED_MARK = 'Shared by <@';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ helpers */

/** Every bit of text in a message: content, embeds, and Components V2 text displays. */
export function messageText(message) {
    const parts = [];
    if (message.content)
        parts.push(message.content);
    for (const e of message.embeds ?? []) {
        if (e.title)
            parts.push(e.title);
        if (e.description)
            parts.push(e.description);
    }
    const walk = (c) => {
        const j = typeof c?.toJSON === 'function' ? c.toJSON() : c;
        if (!j)
            return;
        if (j.type === 10 && j.content)
            parts.push(j.content);
        for (const child of j.components ?? [])
            walk(child);
    };
    for (const c of message.components ?? [])
        walk(c);
    return parts.join('\n');
}

/** The message's components as JSON with every (non-link) button and menu switched off. */
function disabledCopy(message) {
    const off = (c) => {
        const j = typeof c?.toJSON === 'function' ? c.toJSON() : { ...c };
        if (j.type === 2 && j.style !== 5)
            return { ...j, disabled: true };
        if ([3, 5, 6, 7, 8].includes(j.type))
            return { ...j, disabled: true };
        return Array.isArray(j.components) ? { ...j, components: j.components.map(off) } : j;
    };
    return { components: (message.components ?? []).map(off), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, keepIcons: true };
}

/** Pulls the AI's JSON out of whatever it wrote around it. */
export function parseAnswer(raw) {
    const fallback = { reply: String(raw ?? '').trim(), command: null, status: false, escalate: false, why: '' };
    const body = String(raw ?? '').replace(/```(?:json)?/gi, '');
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start === -1 || end <= start)
        return fallback;
    try {
        const parsed = JSON.parse(body.slice(start, end + 1));
        return {
            reply: String(parsed.reply ?? '').trim(),
            command: typeof parsed.command === 'string' && parsed.command.trim() ? parsed.command.trim() : null,
            status: parsed.status === true,
            escalate: parsed.escalate === true,
            why: String(parsed.why ?? '').trim(),
        };
    }
    catch {
        return fallback;
    }
}

const isForum = (channel) => channel?.type === ChannelType.GuildForum || channel?.type === ChannelType.GuildMedia;

/* ------------------------------------------------------------------- engine */

export class HelperEngine {
    /** The helper bot: reads the forums, posts, gets the button presses. */
    client;
    /** bounty itself: its commands, status and developers are what the helper knows about. */
    bounty;
    timers = new Map();
    busy = new Set();
    again = new Set();

    constructor(client, bounty) {
        this.client = client;
        this.bounty = bounty;
    }

    get botName() {
        return this.bounty.user?.username ?? 'rival';
    }

    attach() {
        this.client.on(Events.ThreadCreate, (thread, newlyCreated) => void this.onThreadCreate(thread, newlyCreated).catch((err) => logger.warn({ err: err?.message }, 'helper: new post failed')));
        this.client.on(Events.MessageCreate, (message) => void this.onMessage(message).catch((err) => logger.warn({ err: err?.message }, 'helper: message failed')));
        this.client.registerComponent({ namespace: NS, execute: (interaction, args) => this.onComponent(interaction, args) });
    }

    async isStaff(member, config) {
        const id = member?.id ?? member?.user?.id;
        if (!id)
            return false;
        await premium.loadAppOwners(this.bounty);
        if (premium.isAdmin(id) || this.bounty.isDeveloper(id))
            return true;
        if (config.staffRoleId && member.roles?.cache?.has(config.staffRoleId))
            return true;
        return Boolean(member.permissions?.has?.(PermissionFlagsBits.ManageThreads));
    }

    /** Forum tags by name: add some, take some away. Needs Manage Threads; quietly skipped without it. */
    async tags(thread, { add = [], remove = [] }) {
        const available = thread.parent?.availableTags ?? [];
        const idsOf = (names) => names.filter(Boolean).map((n) => available.find((t) => t.name.toLowerCase() === String(n).toLowerCase())?.id).filter(Boolean);
        const adding = idsOf(add);
        const removing = new Set(idsOf(remove));
        const current = thread.appliedTags ?? [];
        const next = [...new Set([...current.filter((id) => !removing.has(id)), ...adding])].slice(0, 5);
        if (next.length === current.length && next.every((id) => current.includes(id)))
            return;
        await thread.setAppliedTags(next).catch(() => undefined);
    }

    /** Forum posts can't be written to until the poster's first message exists. */
    async waitForStarter(thread) {
        for (let i = 0; i < 6; i++) {
            const starter = await thread.fetchStarterMessage().catch(() => null);
            if (starter)
                return starter;
            await sleep(1500);
        }
        return null;
    }

    /* -------------------------------------------------------------- events */

    async onThreadCreate(thread, newlyCreated) {
        if (!newlyCreated || !thread.guild || !thread.parentId)
            return;
        const config = await getConfig(thread.guild.id);
        if (!config.enabled)
            return;
        if (config.supportForums.includes(thread.parentId))
            return this.onSupportPost(thread, config);
        if (config.suggestionForums.includes(thread.parentId))
            return this.onSuggestion(thread, config);
        return undefined;
    }

    async onSupportPost(thread, config) {
        await setThread(thread.id, thread.guild.id, { kind: 'support', mode: 'bot', turns: 0, broken: 0, solved: false });
        await this.waitForStarter(thread);
        if (!config.ai)
            return this.handoff(thread, config, `New post: "${thread.name}". AI answers are switched off, so it goes straight to the team.`);
        return this.schedule(thread, FIRST_ANSWER_DELAY_MS);
    }

    async onMessage(message) {
        if (message.author.bot || !message.guild || !message.channel?.isThread?.())
            return;
        const thread = message.channel;
        const config = await getConfig(message.guild.id);
        if (!config.enabled || !config.supportForums.includes(thread.parentId))
            return;
        let state = await getThread(thread.id);
        if (state && state.kind !== 'support')
            return;
        // A post from before the helper was set up: look after it from now on.
        state ??= await setThread(thread.id, message.guild.id, { kind: 'support', mode: 'bot' });
        // Commands typed in a post are for bounty itself, not a question.
        const prefix = (await getGuildConfig(message.guild.id).catch(() => null))?.prefix ?? ',';
        if (message.content.startsWith(prefix))
            return;
        const fromPoster = message.author.id === thread.ownerId;
        if (!fromPoster && await this.isStaff(message.member, config)) {
            if (config.staffTakeover && state.mode === 'bot') {
                this.cancel(thread.id);
                await setThread(thread.id, message.guild.id, { mode: 'team', claimedBy: message.author.id });
                await thread.send(takeoverCard(message.author.id)).catch(() => undefined);
            }
            return;
        }
        if (config.opOnly && !fromPoster)
            return;
        if (state.mode !== 'bot')
            return;
        if (state.solved) {
            await setThread(thread.id, message.guild.id, { solved: false });
            await this.tags(thread, { remove: [config.solvedTag] });
        }
        if (!config.ai)
            return;
        this.schedule(thread, ANSWER_DELAY_MS);
    }

    async onSuggestion(thread, config) {
        const uid = await nextSuggestionNumber(thread.guild.id);
        await setThread(thread.id, thread.guild.id, { kind: 'suggestion', mode: 'team', uid, status: 'pending' });
        if (config.renameSuggestions && !/^\[#\d+\]/.test(thread.name))
            await thread.setName(`[#${uid}] ${thread.name}`.slice(0, 100)).catch(() => undefined);
        await this.waitForStarter(thread);
        const owner = await this.client.users.fetch(thread.ownerId).catch(() => null);
        await thread.send(suggestionCard({
            userId: thread.ownerId, username: owner?.username ?? 'unknown', uid, threadId: thread.id,
            bannerUrl: config.bannerUrl, staffMenu: config.suggestionStatus,
        })).catch((err) => logger.warn({ err: err?.message }, 'helper: suggestion card failed'));
    }

    /* ------------------------------------------------------------- answering */

    cancel(threadId) {
        clearTimeout(this.timers.get(threadId));
        this.timers.delete(threadId);
    }

    schedule(thread, delay) {
        this.cancel(thread.id);
        this.timers.set(thread.id, setTimeout(() => {
            this.timers.delete(thread.id);
            void this.answer(thread).catch((err) => logger.warn({ err: err?.message }, 'helper: answer failed'));
        }, delay));
    }

    async answer(thread) {
        if (this.busy.has(thread.id)) {
            this.again.add(thread.id);
            return;
        }
        this.busy.add(thread.id);
        try {
            await this.answerOnce(thread);
        }
        finally {
            this.busy.delete(thread.id);
            if (this.again.delete(thread.id))
                this.schedule(thread, 500);
        }
    }

    async answerOnce(thread) {
        const config = await getConfig(thread.guild.id);
        const state = await getThread(thread.id);
        if (!config.enabled || !config.ai || !state || state.mode !== 'bot')
            return;
        const turns = state.turns + 1;
        if (turns > config.maxTurns)
            return this.handoff(thread, config, 'This thread has gone back and forth long enough to need a person.');
        await setThread(thread.id, thread.guild.id, { turns });
        await thread.sendTyping().catch(() => undefined);
        const typing = setInterval(() => void thread.sendTyping().catch(() => undefined), 8000);
        let parsed;
        let history;
        try {
            history = await this.history(thread);
            if (!history.messages.length)
                return undefined;
            const prefix = (await getGuildConfig(thread.guild.id).catch(() => null))?.prefix ?? ',';
            const checks = await liveStatus(this.bounty).catch(() => []);
            const system = this.systemPrompt({ thread, config, prefix, question: history.question, checks, turns });
            const result = await chat({ messages: history.messages, system, maxTokens: 900, vision: history.images, model: config.model || null });
            parsed = parseAnswer(result.text);
            parsed.prefix = prefix;
            parsed.checks = checks;
        }
        catch (err) {
            if (!(err instanceof AiError))
                logger.warn({ err: err?.message }, 'helper: ai failed');
            return this.handoff(thread, config, `The assistant could not answer (${err instanceof AiError ? err.message : 'AI error'}). Post: "${thread.name}".`);
        }
        finally {
            clearInterval(typing);
        }
        // Someone handed it over (or staff took over) while the AI was thinking.
        if ((await getThread(thread.id))?.mode !== 'bot')
            return undefined;
        if (parsed.escalate || !parsed.reply)
            return this.handoff(thread, config, parsed.why || await this.summarise(thread, history));
        await thread.send(answerCard(parsed.reply, { shareCode: config.shareCode }));
        if (parsed.status && config.statusCard && parsed.checks.length)
            await thread.send(statusCard(this.botName, parsed.checks)).catch(() => undefined);
        if (parsed.command && config.commandCards) {
            const command = findCommand(this.bounty, parsed.command);
            if (command)
                await thread.send(commandCard(command, parsed.prefix, config.docsUrl)).catch(() => undefined);
        }
        return undefined;
    }

    /** The post as a conversation for the AI: { messages, question, images }. */
    async history(thread) {
        const fetched = await thread.messages.fetch({ limit: 40 }).catch(() => null);
        const list = [...(fetched?.values() ?? [])].filter((m) => !m.system).reverse();
        const me = this.client.user.id;
        const messages = [];
        const push = (role, content) => {
            const last = messages[messages.length - 1];
            if (last && last.role === role)
                last.content = `${last.content}\n\n${content}`;
            else
                messages.push({ role, content });
        };
        const posterLines = [];
        for (const m of list) {
            if (m.author.id === me) {
                const t = messageText(m);
                if (t.includes(SHARED_MARK)) {
                    push('user', `(shared code)\n${t.replace(/^.*Shared by <@\d+>\s*/s, '')}`);
                    continue;
                }
                const cleaned = t.split('\n').filter((line) => !line.startsWith('-#')).join('\n').trim();
                if (cleaned)
                    push('assistant', cleaned.slice(0, 1500));
                continue;
            }
            const who = m.author.id === thread.ownerId ? 'Poster' : m.member?.displayName ?? m.author.username;
            const files = [...m.attachments.values()].map((a) => `[attached: ${a.name}]`).join(' ');
            const body = `${m.content}${files ? `\n${files}` : ''}`.trim();
            if (!body)
                continue;
            push('user', `${who}: ${body}`);
            if (m.author.id === thread.ownerId)
                posterLines.push(m.content);
        }
        while (messages.length && messages[0].role !== 'user')
            messages.shift();
        if (messages.length)
            messages[0].content = `Post title: ${thread.name}\n\n${messages[0].content}`;
        // Keep the newest ~12k characters.
        let total = 0;
        for (let i = messages.length - 1; i >= 0; i--) {
            total += messages[i].content.length;
            if (total > 12_000) {
                messages.splice(0, i + 1);
                break;
            }
        }
        while (messages.length && messages[0].role !== 'user')
            messages.shift();
        // Screenshots from the poster's latest messages, so the AI can see the error.
        let images = false;
        const last = messages[messages.length - 1];
        if (last?.role === 'user') {
            const pics = list.filter((m) => m.author.id === thread.ownerId).slice(-3)
                .flatMap((m) => [...m.attachments.values()]).filter((a) => a.contentType?.startsWith('image/')).slice(-2);
            const loaded = (await Promise.all(pics.map((a) => fetchImage(a.url).catch(() => null)))).filter(Boolean);
            if (loaded.length) {
                last.images = loaded;
                images = true;
            }
        }
        return { messages, images, question: [thread.name, ...posterLines.slice(-4)].join('\n') };
    }

    systemPrompt({ thread, config, prefix, question, checks, turns }) {
        const name = this.botName;
        const relevant = searchCommands(this.bounty, question, 20);
        const commands = relevant.map((c) => `- ${prefix}${c.path} — ${c.description || 'no description'} | usage: ${prefix}${c.usage}${c.aliases.length ? ` | aliases: ${c.aliases.join(', ')}` : ''}`).join('\n');
        return [
            `You are the support assistant for ${name}, a Discord bot. You are replying inside a post in its support forum (server: ${thread.guild.name}).`,
            `Help the poster fix their problem with ${name}'s commands and the knowledge below. Be short, friendly and concrete: numbered steps, exact commands written with the prefix "${prefix}".`,
            'Only state what the knowledge, the command list or the status supports. Never invent commands, settings, prices, links or policies. If one detail is missing, ask one short question instead of guessing.',
            'Escalate to the team (escalate: true) when: it looks like a bug in the bot; it needs staff access (billing, premium, payments, refunds, bans, account or server whitelisting); the poster asks for a person; or earlier answers in this post did not fix it and you have nothing new to try.',
            'Answer in the language the poster writes in. Never ping roles, @everyone or @here.',
            '',
            'Reply with ONLY one JSON object, no other text:',
            '{"reply": "Discord markdown answer, under 1200 characters (empty when escalating)", "command": "the one most relevant command path from the list without the prefix, e.g. \\"antinuke whitelist\\", or null", "status": true if they report the bot or a feature being down or not responding, otherwise false, "escalate": true or false, "why": "when escalating: 1-2 sentences for staff saying what the problem is and what was already checked"}',
            '',
            `This is answer number ${turns} in this post (the team takes over after ${config.maxTurns}).`,
            config.docsUrl ? `Docs: ${config.docsUrl.replace('{command}', '<command>')}` : null,
            checks.length ? `Live status right now: ${checks.map((c) => `${c.name} ${c.ok ? 'operational' : 'OUTAGE'}`).join(', ')}.` : null,
            '',
            `Commands that may be relevant:\n${commands || '(none matched; ask what they are trying to do)'}`,
            `All top-level commands: ${topLevelNames(this.bounty).join(', ').slice(0, 2500)}`,
            config.knowledge ? `\nKnowledge base from the team (trust this over anything else):\n${config.knowledge}` : null,
            config.instructions ? `\nExtra instructions from the team:\n${config.instructions}` : null,
        ].filter((x) => x !== null).join('\n');
    }

    /** One or two sentences for staff, for the "Why:" line. */
    async summarise(thread, history = null) {
        try {
            history ??= await this.history(thread);
            const transcript = history.messages.map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`).join('\n').slice(-6000);
            const { text } = await chat({
                system: 'Summarise this support thread for the support team in 1-2 plain sentences: what the poster needs and what was already tried. No greeting, no markdown.',
                messages: [{ role: 'user', content: transcript || `Post title: ${thread.name}` }],
                maxTokens: 160,
            });
            return text.replace(/\s+/g, ' ').trim().slice(0, 600);
        }
        catch {
            return `Post: "${thread.name}".`;
        }
    }

    async handoff(thread, config, why) {
        this.cancel(thread.id);
        await setThread(thread.id, thread.guild.id, { mode: 'team' });
        await this.tags(thread, { add: [config.staffTag], remove: [config.solvedTag] });
        await thread.send(handoffCard({ why, staffRoleId: config.staffRoleId })).catch((err) => logger.warn({ err: err?.message }, 'helper: handoff card failed'));
    }

    /** `,helper handback` and the button: the assistant answers this post again. */
    async handBack(thread, config, userId) {
        await setThread(thread.id, thread.guild.id, { mode: 'bot', turns: 0, broken: 0, solved: false, claimedBy: null });
        await this.tags(thread, { remove: [config.staffTag] });
        await thread.send(noticeCard(`${emoji('robot')} Back to the assistant`, `Ask again and I will pick it up.\n\n-# Handed back by <@${userId}>`, COLORS.answer));
    }

    /* ------------------------------------------------------------- buttons */

    async onComponent(interaction, [action, arg]) {
        const thread = interaction.channel;
        if (!thread?.isThread?.() || !interaction.guild)
            return interaction.reply({ content: 'This only works inside a forum post.', flags: MessageFlags.Ephemeral, plain: true });
        const config = await getConfig(interaction.guild.id);
        const state = (await getThread(thread.id)) ?? { kind: 'support', mode: 'bot', broken: 0 };
        const poster = interaction.user.id === thread.ownerId;
        const staff = await this.isStaff(interaction.member, config);
        const deny = (msg) => interaction.reply({ content: msg, flags: MessageFlags.Ephemeral, plain: true });
        const posterOrStaff = poster || staff;
        switch (action) {
            case 'solved': {
                if (!posterOrStaff)
                    return deny('Only the person who opened this post (or staff) can mark it fixed.');
                await interaction.update(disabledCopy(interaction.message));
                this.cancel(thread.id);
                await setThread(thread.id, interaction.guild.id, { solved: true });
                await this.tags(thread, { add: [config.solvedTag], remove: [config.staffTag] });
                await thread.send(noticeCard(`${emoji('check2')} Solved`, `Marked as fixed by <@${interaction.user.id}>.${config.closeOnSolved ? ' This post will be archived shortly; post again in it any time to reopen it.' : ''}`, COLORS.ok));
                if (config.closeOnSolved)
                    setTimeout(() => void thread.setArchived(true, 'Marked solved').catch(() => undefined), 15_000).unref?.();
                return undefined;
            }
            case 'broken': {
                if (!posterOrStaff)
                    return deny('Only the person who opened this post (or staff) can say that.');
                await interaction.update(disabledCopy(interaction.message));
                const broken = (state.broken ?? 0) + 1;
                await setThread(thread.id, interaction.guild.id, { broken, solved: false, mode: state.mode === 'team' ? 'team' : 'bot' });
                await this.tags(thread, { remove: [config.solvedTag] });
                if (state.mode === 'team')
                    return undefined;
                if (broken >= config.maxBroken)
                    return this.handoff(thread, config, await this.summarise(thread));
                await thread.send(reopenedCard(thread.ownerId));
                return undefined;
            }
            case 'human': {
                if (!posterOrStaff)
                    return deny('Only the person who opened this post (or staff) can ask for the team.');
                await interaction.update(disabledCopy(interaction.message));
                if (state.mode === 'team')
                    return undefined;
                const summary = await this.summarise(thread);
                return this.handoff(thread, config, `The poster asked for a person. ${summary}`);
            }
            case 'code': {
                if (!posterOrStaff)
                    return deny('Only the person who opened this post (or staff) can share code here.');
                return interaction.showModal(new ModalBuilder().setCustomId(cid.build(NS, 'codesub')).setTitle('Share a script or error')
                    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
                        .setCustomId('code').setLabel('Paste it here').setStyle(TextInputStyle.Paragraph)
                        .setPlaceholder('The script, config or full error message').setRequired(true).setMaxLength(3500))));
            }
            case 'codesub': {
                const code = interaction.fields.getTextInputValue('code');
                await interaction.reply({ content: `${emoji('check2')} Shared in the post.`, flags: MessageFlags.Ephemeral, plain: true });
                await thread.send(sharedCodeCard(interaction.user.id, code));
                if (state.mode === 'bot' && config.ai)
                    this.schedule(thread, 800);
                return undefined;
            }
            case 'copy': {
                const command = findCommand(this.bounty, String(arg ?? '').replace(/\./g, ' '));
                if (!command)
                    return deny('That command no longer exists.');
                const prefix = (await getGuildConfig(interaction.guild.id).catch(() => null))?.prefix ?? ',';
                return interaction.reply({ content: `${prefix}${exampleOf(command.usage)}`, flags: MessageFlags.Ephemeral, plain: true });
            }
            case 'claim': {
                if (!staff)
                    return deny('Only staff can claim posts.');
                await setThread(thread.id, interaction.guild.id, { claimedBy: interaction.user.id, mode: 'team' });
                return interaction.update(handoffCard({ why: whyOf(interaction.message), staffRoleId: config.staffRoleId, claimedBy: interaction.user.id }));
            }
            case 'known': {
                if (!staff)
                    return deny('Only staff can mark known issues.');
                await interaction.deferUpdate();
                await this.tags(thread, { add: [config.knownTag] });
                await thread.send(noticeCard(`${emoji('siren')} Known issue`, `<@${interaction.user.id}> marked this as a known issue. The team is tracking it and will update this post when it is fixed.`, COLORS.warn));
                return undefined;
            }
            case 'back': {
                if (!staff)
                    return deny('Only staff can hand a post back to the assistant.');
                await interaction.update(handoffCard({ why: whyOf(interaction.message), staffRoleId: config.staffRoleId, claimedBy: state.claimedBy, handedBack: true }));
                return this.handBack(thread, config, interaction.user.id);
            }
            case 'resume': {
                if (!staff)
                    return deny('Only staff can hand a post back to the assistant.');
                await interaction.update(disabledCopy(interaction.message));
                return this.handBack(thread, config, interaction.user.id);
            }
            case 'close': {
                if (!posterOrStaff)
                    return deny('Only the person who opened this post (or staff) can close it.');
                this.cancel(thread.id);
                await interaction.update(handoffCard({ why: whyOf(interaction.message), staffRoleId: config.staffRoleId, claimedBy: state.claimedBy, closed: true }));
                await setThread(thread.id, interaction.guild.id, { mode: 'team' });
                await thread.send(noticeCard(`${emoji('lock')} Closed`, `Closed by <@${interaction.user.id}>.`, COLORS.grey));
                setTimeout(() => void thread.setLocked(true, 'Closed').then(() => thread.setArchived(true, 'Closed')).catch(() => undefined), 3000).unref?.();
                return undefined;
            }
            case 'vote': {
                if (state.kind !== 'suggestion')
                    return deny('This is not a suggestion.');
                const result = await vote(thread.id, interaction.user.id, arg === 'down' ? -1 : 1);
                await interaction.update(await this.suggestionView(thread, config, state, result));
                return interaction.followUp({ content: result.mine === 0 ? 'Vote removed.' : `You voted ${result.mine === 1 ? `up ${emoji('up')}` : `down ${emoji('down')}`}.`, flags: MessageFlags.Ephemeral, plain: true });
            }
            case 'sstatus': {
                if (!staff)
                    return deny('Only staff can change a suggestion\'s status.');
                const status = interaction.values?.[0];
                if (!SUGGESTION_STATUSES[status])
                    return deny('Unknown status.');
                const next = await setThread(thread.id, interaction.guild.id, { kind: 'suggestion', status, claimedBy: interaction.user.id });
                await interaction.update(await this.suggestionView(thread, config, next, await countVotes(thread.id)));
                const labels = Object.values(SUGGESTION_STATUSES).map((s) => s.label);
                await this.tags(thread, { add: [SUGGESTION_STATUSES[status].label, status], remove: [...labels, ...Object.keys(SUGGESTION_STATUSES)].filter((n) => n.toLowerCase() !== status && n !== SUGGESTION_STATUSES[status].label) });
                await thread.send(noticeCard(`${emoji(SUGGESTION_STATUSES[status].glyph)} ${SUGGESTION_STATUSES[status].label}`, `<@${thread.ownerId}>, your suggestion was marked **${SUGGESTION_STATUSES[status].label.toLowerCase()}** by <@${interaction.user.id}>.`, SUGGESTION_STATUSES[status].color, { users: [thread.ownerId] }));
                if (['implemented', 'denied', 'duplicate'].includes(status))
                    setTimeout(() => void thread.setArchived(true, `Suggestion ${status}`).catch(() => undefined), 15_000).unref?.();
                return undefined;
            }
            default:
                return deny('That control is no longer supported.');
        }
    }

    async suggestionView(thread, config, state, counts) {
        const owner = await this.client.users.fetch(thread.ownerId).catch(() => null);
        return suggestionCard({
            userId: thread.ownerId, username: owner?.username ?? 'unknown', uid: state.uid ?? '?', threadId: thread.id,
            up: counts.up, down: counts.down, status: state.status ?? 'pending', bannerUrl: config.bannerUrl,
            staffMenu: config.suggestionStatus, by: state.status && state.status !== 'pending' ? state.claimedBy : null,
        });
    }
}

/** The "Why:" text from a handoff card, so editing the card keeps it. */
function whyOf(message) {
    const line = messageText(message).split('\n').find((l) => l.includes('Why:**'));
    return line ? line.replace(/^.*Why:\*\*\s*/, '').trim() : '';
}

