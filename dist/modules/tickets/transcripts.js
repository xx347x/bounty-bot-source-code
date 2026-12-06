/**
 * Ticket transcripts kept on rival.cx: rival.cx/transcripts/<token>.
 *
 * When a ticket closes, its messages are copied here (newest 500, oldest first) and the opener gets a
 * DM with the link: "Here is the transcript for your ticket #632 in bounty: <link>". The page itself is
 * on the website, which reads it from this bot at /api/public/transcripts/<token> (dashboard/server.js).
 *
 * Mentions are turned into names when the transcript is saved, so the page never needs to look anyone
 * up. Custom emoji stay as <:name:id> and the page draws them. Pictures and files are links to Discord's
 * own copies: Discord expires those links after a while, so old transcripts may show them as plain
 * links that no longer open. The token is 24 random bytes: the link is the only way to read one.
 *
 * Only the premium shop's tickets use this for now (hesis asked for it there).
 */
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { logger } from '../../core/logger.js';

const MAX_MESSAGES = 500;
const MAX_CONTENT = 4000;
const TOKEN = /^[A-Za-z0-9_-]{20,40}$/;
export const site = () => (process.env.PUBLIC_URL ?? 'https://rival.cx').replace(/\/$/, '');
export const transcriptUrl = (token) => `${site()}/transcripts/${token}`;
export const isToken = (value) => TOKEN.test(String(value ?? ''));

/** Every text a Components V2 message shows, in order (bounty's own cards have no plain content). */
function cardText(components) {
    const out = [];
    const walk = (node) => {
        const n = typeof node?.toJSON === 'function' ? node.toJSON() : node;
        if (!n)
            return;
        if (n.type === 10 && n.content)
            out.push(n.content);
        for (const child of [...(n.components ?? []), ...(n.accessory ? [n.accessory] : [])])
            walk(child);
    };
    for (const c of components ?? [])
        walk(c);
    return out.join('\n');
}
/** <@id> → @name, <@&id> → @role, <#id> → #channel, from what the message and the server know. */
function named(text, message, guild) {
    return text
        .replace(/<@!?(\d{17,20})>/g, (all, id) => {
            const u = message.mentions?.users?.get?.(id) ?? guild?.members?.cache?.get(id)?.user;
            const m = guild?.members?.cache?.get(id);
            return u ? `@${m?.displayName ?? u.globalName ?? u.username}` : '@someone';
        })
        .replace(/<@&(\d{17,20})>/g, (all, id) => `@${guild?.roles?.cache?.get(id)?.name ?? 'a role'}`)
        .replace(/<#(\d{17,20})>/g, (all, id) => `#${guild?.channels?.cache?.get(id)?.name ?? 'a channel'}`)
        .replace(/<t:(\d{1,13})(?::[tTdDfFR])?>/g, (all, s) => new Date(Number(s) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC');
}
const IMAGE = /\.(png|jpe?g|gif|webp|avif)(\?|$)/i;

/** One message as the page shows it. */
export function snapshot(message, guild) {
    const member = guild?.members?.cache?.get(message.author?.id);
    const raw = [message.content ?? '', cardText(message.components)].filter(Boolean).join('\n');
    return {
        id: message.id,
        author: {
            id: message.author?.id ?? '0',
            name: (member?.displayName ?? message.author?.globalName ?? message.author?.username ?? 'Unknown').slice(0, 80),
            avatar: message.author?.displayAvatarURL?.({ size: 64, extension: 'png' }) ?? null,
            bot: Boolean(message.author?.bot),
        },
        at: (message.createdAt ?? new Date()).toISOString(),
        content: named(raw, message, guild).slice(0, MAX_CONTENT),
        attachments: [...(message.attachments?.values?.() ?? [])].slice(0, 10).map((a) => ({
            name: String(a.name ?? 'file').slice(0, 120), url: a.url, size: Number(a.size) || 0,
            image: Boolean(a.contentType?.startsWith?.('image/') || IMAGE.test(a.name ?? '')),
        })),
        embeds: (message.embeds ?? []).slice(0, 5).map((e) => ({
            title: e.title ? named(String(e.title), message, guild).slice(0, 256) : null,
            description: e.description ? named(String(e.description), message, guild).slice(0, 2000) : null,
        })).filter((e) => e.title || e.description),
    };
}
/** The channel's messages, oldest first, up to MAX_MESSAGES. */
export async function collect(channel) {
    const all = [];
    let before;
    while (all.length < MAX_MESSAGES) {
        const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
        const list = [...(batch?.values?.() ?? [])];
        if (!list.length)
            break;
        all.push(...list);
        before = list[list.length - 1].id;
        if (list.length < 100)
            break;
    }
    return all.slice(0, MAX_MESSAGES).reverse().map((m) => snapshot(m, channel.guild));
}
/**
 * Copies the channel into a transcript and returns its token, or null if it could not be saved (the
 * ticket still closes). `number` is the ticket's number as people see it.
 */
export async function saveTranscript(channel, { number = null, kind = null, ownerId, closedBy = null, openedAt = null }) {
    try {
        const messages = await collect(channel);
        const token = randomBytes(24).toString('base64url');
        const guild = channel.guild;
        await db.insert(schema.ticketTranscripts).values({
            token, guildId: guild.id, guildName: String(guild.name ?? 'a server').slice(0, 100),
            guildIcon: guild.iconURL?.({ size: 128, extension: 'png' }) ?? null,
            channelName: String(channel.name ?? 'ticket').slice(0, 100),
            number, kind, ownerId, closedBy, openedAt, messages,
        });
        return token;
    }
    catch (err) {
        logger.warn({ err, channel: channel?.id }, 'ticket transcript could not be saved');
        return null;
    }
}
/** For the website: the transcript as JSON, or null. */
export async function readTranscript(token) {
    if (!isToken(token))
        return null;
    const [row] = await db.select().from(schema.ticketTranscripts).where(eq(schema.ticketTranscripts.token, token)).limit(1);
    if (!row)
        return null;
    return {
        guild: { name: row.guildName, icon: row.guildIcon },
        channel: row.channelName, number: row.number, kind: row.kind,
        openedAt: row.openedAt?.toISOString?.() ?? null, closedAt: row.closedAt?.toISOString?.() ?? null,
        messages: row.messages ?? [],
    };
}
/** "Here is the transcript for your ticket #632 in bounty: <link>". false when their DMs are closed. */
export async function dmTranscript(client, userId, { token, number, guildName }) {
    const user = await client.users.fetch(userId).catch(() => null);
    if (!user)
        return false;
    const label = number ? `#${number}` : '';
    return user.send({
        content: `Here is the transcript for your ticket ${label} in **${guildName}**: ${transcriptUrl(token)}`.replace('ticket  in', 'ticket in'),
        allowedMentions: { parse: [] },
    }).then(() => true).catch(() => false);
}
