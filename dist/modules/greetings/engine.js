/**
 * Welcome, goodbye and boost cards.
 *
 * All three are the same machine: a template, a set of variables, a channel,
 * and an optional embed. Keeping them one engine means a fix to variable
 * rendering or the delete-after timer lands in all three at once.
 */
import { AttachmentBuilder, EmbedBuilder, Events, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, PermissionFlagsBits, } from 'discord.js';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { forget, remember, TTL } from '../../core/cache.js';
import { logger } from '../../core/logger.js';
import { hasLayout, renderLayout } from '../../core/layout.js';
import { loadImage } from '../../core/canvaskit.js';
import { renderGreetCard } from '../../core/welcomecard.js';
/** Documented in `,welcome variables` — keep the two lists in step. */
export const VARIABLES = [
    ['{user}', 'mention, like @cav'],
    ['{user.name}', 'username, no mention'],
    ['{user.tag}', 'username with discriminator'],
    ['{user.id}', 'their ID'],
    ['{user.avatar}', 'avatar URL, for an embed thumbnail'],
    ['{user.created}', 'when the account was made'],
    ['{guild.name}', 'server name'],
    ['{guild.count}', 'member count, e.g. 1,204'],
    ['{guild.count.ordinal}', 'member count with a suffix, e.g. 1,204th'],
    ['{guild.icon}', 'server icon URL'],
    ['{guild.boosts}', 'boost count'],
    ['{guild.tier}', 'boost tier'],
    ['{inviter}', 'who invited them, when known'],
    ['{invite.code}', 'the invite code used'],
];
export class GreetingEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.GuildMemberAdd, (member) => {
            void (async () => {
                // Invite tracking is already resolving this join; wait briefly so the
                // card can name who invited them.
                const attribution = await this.client.inviteTracking
                    ?.awaitAttribution(member.guild.id, member.id)
                    .catch(() => null);
                await this.fire('welcome', {
                    member,
                    inviterId: attribution?.inviterId ?? null,
                    code: attribution?.code ?? null,
                });
            })().catch((err) => logger.warn({ err, guildId: member.guild.id }, 'welcome failed'));
            void this.applyAutoRoles(member).catch(() => undefined);
        });
        this.client.on(Events.GuildMemberRemove, (member) => {
            // bounty keeps only a couple of hundred members per server in memory, so in a big server
            // most people who leave arrive "partial": Discord still sends who they were, which is all
            // a goodbye needs. Skipping partials meant goodbyes almost never posted.
            if (!member?.user || member.user.id === this.client.user?.id)
                return;
            void this.fire('goodbye', { member }).catch((err) => logger.warn({ err, guildId: member.guild?.id }, 'goodbye failed'));
        });
        this.client.on(Events.GuildMemberUpdate, (before, after) => {
            if (!isNewBoost(before, after))
                return;
            void this.fire('boost', { member: after }).catch((err) => logger.warn({ err, guildId: after.guild?.id }, 'boost message failed'));
        });
    }
    /** Called by the invite engine so `{inviter}` can be filled in. */
    async fire(kind, context) {
        const config = await this.config(context.member.guild.id, kind);
        if (!config?.enabled)
            return;
        const payload = await withCard(config, context, render(config, context, kind), kind);
        if (config.channelId) {
            const channel = context.member.guild.channels.cache.get(config.channelId);
            const canSend = channel?.permissionsFor(context.member.guild.members.me)
                ?.has(PermissionFlagsBits.SendMessages | PermissionFlagsBits.EmbedLinks);
            if (!channel)
                logger.info({ guildId: context.member.guild.id, kind }, 'greeting channel is gone');
            else if (!canSend)
                logger.info({ guildId: context.member.guild.id, kind, channelId: channel.id }, 'greeting channel: rival cannot post there');
            if (channel && canSend) {
                const sent = await channel.send(payload).catch((err) => {
                    logger.warn({ err, guildId: context.member.guild.id, kind }, 'greeting could not be sent');
                    return null;
                });
                // A card that hangs around forever turns the channel into a wall.
                if (sent && config.deleteAfter > 0) {
                    setTimeout(() => void sent.delete().catch(() => undefined), config.deleteAfter * 1000)
                        .unref();
                }
            }
        }
        if (config.dmEnabled && config.dmContent && kind !== 'goodbye') {
            await context.member.send({
                content: substitute(config.dmContent, context),
            }).catch(() => undefined); // Closed DMs are normal, not an error.
        }
    }
    async applyAutoRoles(member) {
        const config = await this.config(member.guild.id, 'welcome');
        if (!config?.autoRoleIds.length)
            return;
        const me = member.guild.members.me;
        const assignable = config.autoRoleIds
            .map((id) => member.guild.roles.cache.get(id))
            .filter((role) => Boolean(role) && !role.managed && me.roles.highest.comparePositionTo(role) > 0);
        if (!assignable.length)
            return;
        await member.roles.add(assignable, 'Autorole on join').catch((err) => logger.warn({ err, guildId: member.guild.id }, 'autorole failed'));
    }
    async config(guildId, kind) {
        return remember(`bounty:greet:${guildId}:${kind}`, TTL.guildConfig, async () => {
            const [row] = await db.select().from(schema.greetConfigs).where(and(eq(schema.greetConfigs.guildId, guildId), eq(schema.greetConfigs.kind, kind))).limit(1);
            return row ?? null;
        });
    }
    static invalidate(guildId, kind) {
        return forget(`bounty:greet:${guildId}:${kind}`);
    }
}
/** Who was thanked for a boost recently, so one boost is never thanked twice. guild:user → time. */
const thanked = new Map();
/**
 * True when this update is someone starting to boost. When bounty had not kept the member in memory,
 * `before` is partial and says nothing about boosting, so it used to look like a new boost every time
 * an old booster changed a role or nickname. Then only a boost that started in the last ten minutes counts.
 */
export function isNewBoost(before, after, now = Date.now()) {
    const since = after?.premiumSinceTimestamp ?? (after?.premiumSince ? new Date(after.premiumSince).getTime() : null);
    if (!since)
        return false;
    if (!before?.partial && (before?.premiumSince || before?.premiumSinceTimestamp))
        return false;
    if (before?.partial && now - since > 10 * 60_000)
        return false;
    const key = `${after.guild?.id}:${after.id}`;
    if (now - (thanked.get(key) ?? 0) < 10 * 60_000)
        return false;
    thanked.set(key, now);
    if (thanked.size > 5000)
        thanked.delete(thanked.keys().next().value);
    return true;
}
const FALLBACK = {
    welcome: (m) => `Welcome ${m}.`,
    goodbye: (m) => `**${m.user?.username ?? 'Someone'}** left.`,
    boost: (m) => `Thank you for boosting, ${m}.`,
};

/* ---------------------------------------------------------- rendering */
/** The design fields of a saved card (the dashboard's card designer), as renderGreetCard takes them. */
export const cardStyle = (card) => ({ overlay: card.overlay, font: card.font, textColor: card.textColor, title: card.title, showCount: card.showCount, showIcon: card.showIcon });
const isV2 = (flags) => typeof flags === 'number' ? (flags & MessageFlags.IsComponentsV2) !== 0
    : Array.isArray(flags) ? flags.some((f) => isV2(f)) : flags?.has?.(MessageFlags.IsComponentsV2) ?? false;
/**
 * Adds the picture card when `,welcome card on` is set: under the text, as the embed's image, or as a
 * media block at the end of a dashboard-built card. A card that fails to draw never blocks the greeting.
 */
export async function withCard(config, context, payload, kind) {
    const card = config.imageCard;
    if (!card?.enabled)
        return payload;
    try {
        const member = context.member;
        const guild = member.guild;
        const user = member.user ?? member;
        const iconUrl = guild.iconURL?.({ extension: 'png', size: 256 }) ?? null;
        const bannerUrl = card.background || guild.bannerURL?.({ extension: 'png', size: 1024 }) || null;
        const avatarUrl = typeof member.displayAvatarURL === 'function' ? member.displayAvatarURL({ extension: 'png', size: 256 })
            : user.displayAvatarURL?.({ extension: 'png', size: 256 }) ?? null;
        const [avatar, guildIcon, banner] = await Promise.all([
            loadImage(avatarUrl),
            iconUrl ? loadImage(iconUrl) : null,
            bannerUrl ? loadImage(bannerUrl) : null,
        ]);
        const png = await renderGreetCard({
            kind, avatar, guildIcon, banner, guildName: guild.name, displayName: member.displayName ?? user.globalName ?? user.username, username: user.username,
            count: kind === 'boost' ? guild.premiumSubscriptionCount ?? 0 : guild.memberCount, accent: card.color || '#9da0a7',
            style: cardStyle(card),
        });
        const name = `${kind}-card.png`;
        const file = new AttachmentBuilder(png, { name });
        const out = { ...payload, files: [...(payload.files ?? []), file] };
        if (isV2(payload.flags)) {
            out.components = [...(payload.components ?? []), new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${name}`))];
        }
        else if (payload.embeds?.length) {
            const first = EmbedBuilder.from(payload.embeds[0]);
            if (!first.data.image)
                first.setImage(`attachment://${name}`);
            out.embeds = [first, ...payload.embeds.slice(1)];
        }
        return out;
    }
    catch (err) {
        logger.warn({ err, guildId: context.member.guild.id }, 'greeting image card failed');
        return payload;
    }
}
export function render(config, context, kind = config?.kind ?? 'welcome') {
    // A card built on the dashboard replaces the text and embed entirely. It is the server's own
    // wording, so its emojis stay (keepIcons), like a text greeting's.
    if (hasLayout(config.layout))
        return { ...renderLayout(config.layout, (s) => substitute(s, context), { users: [context.member.id], roles: [] }), keepIcons: true };
    const payload = {};
    if (config.content) {
        payload.content = substitute(config.content, context);
        // Mentions in a greeting are the point, but only for the person joining.
        payload.allowedMentions = { users: [context.member.id], roles: [] };
    }
    const embedJson = embedOf(config.embedJson);
    if (embedJson) {
        const filled = substituteDeep(embedJson, context);
        try {
            payload.embeds = [EmbedBuilder.from(filled)];
        }
        catch {
            // A malformed embed should not swallow the greeting entirely.
            payload.content = payload.content ?? substitute(config.content ?? '', context);
        }
    }
    if (!payload.content && !payload.embeds?.length) {
        payload.content = (FALLBACK[kind] ?? FALLBACK.welcome)(context.member);
        payload.allowedMentions = { users: [context.member.id], roles: [] };
    }
    // A text-only greeting is the server's own wording: send it as typed.
    else if (!payload.embeds?.length) {
        payload.plain = true;
    }
    return payload;
}
/**
 * The embed to use from what was saved: an embed object, or a whole message as Discohook and the
 * embed builder export it ({ content, embeds: [...] }), in which case the first embed. Null when
 * there is nothing an embed can be made from.
 */
export function embedOf(saved) {
    if (!saved || typeof saved !== 'object')
        return null;
    const one = Array.isArray(saved.embeds) ? saved.embeds[0] : Array.isArray(saved) ? saved[0] : saved;
    if (!one || typeof one !== 'object')
        return null;
    const keys = ['title', 'description', 'url', 'color', 'fields', 'author', 'footer', 'image', 'thumbnail', 'timestamp'];
    return keys.some((k) => one[k] != null && one[k] !== '') ? one : null;
}
export function substitute(template, { member, inviterId, code }) {
    if (typeof template !== 'string')
        return template;
    const guild = member.guild;
    const count = guild.memberCount ?? 0;
    const user = member.user ?? member;
    const mention = `<@${member.id ?? user.id}>`;
    const avatar = typeof member.displayAvatarURL === 'function' ? member.displayAvatarURL({ size: 512 })
        : typeof user.displayAvatarURL === 'function' ? user.displayAvatarURL({ size: 512 }) : '';
    return template
        .replaceAll('{user.mention}', mention)
        .replaceAll('{user.name}', user.username ?? '')
        .replaceAll('{user.tag}', user.tag ?? user.username ?? '')
        .replaceAll('{user.id}', member.id ?? user.id)
        .replaceAll('{user.avatar}', avatar)
        .replaceAll('{user.created}', user.createdTimestamp ? `<t:${Math.floor(user.createdTimestamp / 1000)}:R>` : 'unknown')
        .replaceAll('{user}', mention)
        .replaceAll('{guild.name}', guild.name)
        .replaceAll('{guild.count.ordinal}', ordinal(count))
        .replaceAll('{guild.count}', count.toLocaleString('en-GB'))
        .replaceAll('{guild.icon}', guild.iconURL({ size: 512 }) ?? '')
        .replaceAll('{guild.boosts}', String(guild.premiumSubscriptionCount ?? 0))
        .replaceAll('{guild.tier}', String(guild.premiumTier ?? 0))
        .replaceAll('{inviter}', inviterId ? `<@${inviterId}>` : 'someone')
        .replaceAll('{invite.code}', code ?? 'unknown');
}
/** Walks an embed JSON tree replacing variables in every string leaf. */
function substituteDeep(value, context) {
    if (typeof value === 'string')
        return substitute(value, context);
    if (Array.isArray(value))
        return value.map((v) => substituteDeep(v, context));
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value)
            .map(([k, v]) => [k, substituteDeep(v, context)]));
    }
    return value;
}
function ordinal(n) {
    const s = n.toLocaleString('en-GB');
    const last2 = n % 100;
    if (last2 >= 11 && last2 <= 13)
        return `${s}th`;
    return `${s}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}
/** Used by `,welcome test` so the preview matches the real thing exactly. */
export function previewContext(member) {
    return { member, inviterId: member.id, code: 'preview' };
}
export const guildOf = (member) => member.guild;
//# sourceMappingURL=engine.js.map