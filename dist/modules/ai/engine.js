/**
 * AI that answers without a command:
 *  - "@bounty <question>" anywhere, when the text is not a command;
 *  - every message in the server's AI channel (,ai channel #channel).
 * Replying to one of bounty's AI answers continues the same conversation.
 */
import { Events, PermissionFlagsBits } from 'discord.js';
import { getGuildConfig } from '../../db/index.js';
import { logger } from '../../core/logger.js';
import { prefsOf } from './models.js';
import { personaPrompt } from './config.js';
import { AiError, aiReady, chat, fetchImage } from '../../core/ai.js';
import { chunks, memoryKey, remember, remembered, useQuota } from './shared.js';
import { SHOW_PROMPT, gather, plainExtras, splitShow, wanted } from './rich.js';

const CHANNEL_SYSTEM = [
    'You are rival, a friendly Discord bot chatting in a group channel. Several people talk to you; each message starts with their name.',
    'Reply naturally and briefly (usually 1 to 4 sentences), like a helpful member of the server. Use Discord markdown sparingly.',
    'Never write @everyone or @here. Do not start your reply with your own name.',
].join(' ');

export class AiEngine {
    client;
    /** guildId:userId → last reply time, so one person cannot flood the channel. */
    recent = new Map();
    /** Users already told they ran out today (so they are told once). */
    warned = new Set();
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.MessageCreate, (message) => {
            if (message.author?.bot || message.webhookId || !message.inGuild?.())
                return;
            void this.handle(message).catch((err) => logger.warn({ err: err.message }, 'ai reply failed'));
        });
        setInterval(() => { this.warned.clear(); }, 3_600_000).unref?.();
    }
    async handle(message) {
        if (!aiReady())
            return;
        const me = this.client.user.id;
        const mention = new RegExp(`^<@!?${me}>\\s*`).exec(message.content);
        const config = await getGuildConfig(message.guildId);
        const inAiChannel = config.aiChannelId && message.channelId === config.aiChannelId;
        let text;
        if (mention) {
            text = message.content.slice(mention[0].length).trim();
            // A bare mention shows the prefix; a command is the dispatcher's job.
            if (!text || this.client.commands.resolve(text))
                return;
        }
        else if (inAiChannel) {
            if (message.content.startsWith(config.prefix))
                return;
            text = message.content.trim();
        }
        else if (message.reference?.messageId) {
            // Replying to one of our AI answers keeps the conversation going.
            const ref = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
            if (ref?.author.id !== me || !this.aiMessages?.has(ref.id))
                return;
            text = message.content.trim();
        }
        else
            return;
        const images = [];
        for (const a of message.attachments.values())
            if ((a.contentType ?? '').startsWith('image/') && images.length < 2) {
                const img = await fetchImage(a.url);
                if (img) images.push(img);
            }
        if (!text && !images.length)
            return;
        const perms = message.channel.permissionsFor(message.guild.members.me);
        if (!perms?.has(PermissionFlagsBits.SendMessages))
            return;
        // One AI reply per person every 2.5 seconds. A message sent sooner used to be dropped without a word, which
        // read as bounty not answering; now it waits its turn (at most one waiting per person, the newest wins).
        const k = `${message.guildId}:${message.author.id}`;
        const wait = (this.recent.get(k) ?? 0) + 2500 - Date.now();
        if (this.recent.size > 5000)
            this.recent.clear();
        this.recent.set(k, Date.now() + Math.max(wait, 0));
        if (wait > 0) {
            const turn = Symbol('turn');
            this.waiting ??= new Map();
            this.waiting.set(k, turn);
            await new Promise((done) => setTimeout(done, wait));
            if (this.waiting.get(k) !== turn)
                return;
            this.waiting.delete(k);
        }
        // Chatting with bounty in a server (its AI channel, a mention or a reply to it) has no daily limit (hesis,
        // 2026-12-02: "make sure it has infinite responses in a server, not just a limit"). The daily allowance in
        // shared.js still applies to /ai ask, images and the other /ai commands.
        await message.channel.sendTyping().catch(() => undefined);
        const name = message.member?.displayName ?? message.author.username;
        const key = inAiChannel ? memoryKey(message.channelId, null) : memoryKey(message.channelId, message.author.id);
        const content = inAiChannel ? `${name}: ${text || '(sent an image)'}` : text || 'What is in this image?';
        try {
            const history = await remembered(key);
            const prefs = inAiChannel ? null : await prefsOf(message.author.id);
            const res = await chat({
                system: inAiChannel ? CHANNEL_SYSTEM : undefined,
                // A ceiling, not the length: the prompt keeps channel replies short. Thinking models spend part of
                // this before they answer, and 400 cut channel replies off partway through.
                maxTokens: inAiChannel ? 2500 : 3000,
                vision: images.length > 0,
                model: prefs?.model ?? null,
                // A mention can show a map, a picture or links like /ai does (rich.js); the shared AI channel stays plain chat.
                persona: inAiChannel ? '' : [personaPrompt(prefs), SHOW_PROMPT].filter(Boolean).join('\n\n'),
                messages: [...history, { role: 'user', content, images }],
            });
            const split = inAiChannel ? { text: res.text, show: null } : splitShow(res.text);
            const extras = split.show ? await gather(wanted(split.show, text)) : null;
            const answer = split.text || (extras ? '\u200b' : '');
            if (!answer)
                throw new AiError('The AI sent back an empty answer. Try again.');
            await remember(key, { role: 'user', content }, { role: 'assistant', content: split.text });
            const parts = chunks(answer);
            // The place, picture or account the extras are about, in small print under the answer when it fits.
            if (extras?.caption && parts[parts.length - 1].length + extras.caption.length < 1990)
                parts[parts.length - 1] = `${parts[parts.length - 1]}\n${extras.caption}`.trim();
            const { files, components } = await plainExtras(extras);
            // The map, pictures and buttons go with the last part.
            const tail = (i) => (i === parts.length - 1 ? { files, components } : {});
            let last = await message.reply({ content: parts[0], plain: true, allowedMentions: { repliedUser: false, parse: [] }, ...tail(0) });
            for (const [i, part] of parts.slice(1).entries())
                last = await message.channel.send({ content: part, plain: true, allowedMentions: { parse: [] }, ...tail(i + 1) });
            this.markAi(last);
        }
        catch (err) {
            if (err instanceof AiError)
                await message.reply({ content: err.message, plain: true, allowedMentions: { repliedUser: false } }).catch(() => undefined);
            else
                throw err;
        }
    }
    /** Remembers which messages are AI answers, so replying to them continues the chat. */
    markAi(msg) {
        this.aiMessages ??= new Set();
        this.aiMessages.add(msg.id);
        if (this.aiMessages.size > 2000)
            this.aiMessages = new Set([...this.aiMessages].slice(-1000));
    }
}
