/**
 * Dashboard tabs that are lists rather than one settings row: reward roles,
 * reaction roles, sticky messages, feeds, giveaways, tickets, cases, command
 * rules, autoresponders, member growth and the leaderboards.
 *
 * Every write is scoped to the server in the URL, and every channel or role
 * id is checked against that server before it is stored.
 */
import { headcount } from '../../core/members.js';
import { ChannelType } from 'discord.js';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db, schema, invalidateGuild } from '../../db/index.js';
import { forget } from '../../core/cache.js';
import { panelMessage, ticketLook } from '../tickets/commands/ticket.js';
import { canManageFakePerms, cleanFakePerms, FAKE_PERMISSIONS } from '../../core/fakeperms.js';
import { AutoresponderEngine, MAX_AUTORESPONDERS } from '../utility/autoresponder.js';
import { cleanLayout, LayoutError } from '../../core/layout.js';
import { limit, LIMITS } from '../../core/premium.js';

export class DashError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}
const ID = /^\d{17,20}$/;
const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const role = (guild, id) => {
    if (!ID.test(String(id ?? '')) || !guild.roles.cache.has(String(id)) || String(id) === guild.id)
        throw new DashError(400, 'Pick a role from this server.');
    return String(id);
};
const channel = (guild, id) => {
    const ch = ID.test(String(id ?? '')) ? guild.channels.cache.get(String(id)) : null;
    if (!ch || !TEXT.includes(ch.type))
        throw new DashError(400, 'Pick a text channel from this server.');
    return ch.id;
};
const int = (v, min, max, label) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max)
        throw new DashError(400, `${label} must be a whole number from ${min} to ${max}.`);
    return n;
};
async function names(guild, ids) {
    const out = {};
    for (const id of [...new Set(ids)].filter(Boolean)) {
        const m = guild.members.cache.get(id) ?? await guild.members.fetch(id).catch(() => null);
        const u = m?.user ?? await guild.client.users.fetch(id).catch(() => null);
        out[id] = { name: m?.displayName ?? u?.username ?? 'Unknown user', avatar: (m ?? u)?.displayAvatarURL?.({ size: 64, extension: 'png' }) ?? null };
    }
    return out;
}
/* ---------------------------------------------------- ticket panel checks */
const str = (v, max, label, { required = false } = {}) => {
    const t = typeof v === 'string' ? v.trim() : v == null ? '' : null;
    if (t === null)
        throw new DashError(400, `${label} must be text.`);
    if (!t) {
        if (required)
            throw new DashError(400, `${label} can't be empty.`);
        return null;
    }
    if (t.length > max)
        throw new DashError(400, `${label} must be ${max} characters or fewer.`);
    return t;
};
const hex = (v, label) => {
    if (v == null || v === '')
        return null;
    const t = String(v).replace(/^#/, '');
    if (!/^[0-9a-f]{6}$/i.test(t))
        throw new DashError(400, `${label} must be a colour like #b5bac1.`);
    return t.toLowerCase();
};
const url = (v, label) => {
    const t = str(v, 500, label);
    if (!t)
        return null;
    let u;
    try { u = new URL(t); }
    catch { throw new DashError(400, `${label} must be a full link starting with https://.`); }
    if (u.protocol !== 'https:')
        throw new DashError(400, `${label} must start with https://.`);
    return u.toString();
};
const emojiText = (v, label) => {
    const t = str(v, 64, label);
    if (!t)
        return null;
    if (!/^<a?:\w{2,32}:\d{17,20}>$/.test(t) && !/^\p{Extended_Pictographic}/u.test(t) && !/^[\u{1F1E6}-\u{1F1FF}]{2}$/u.test(t))
        throw new DashError(400, `${label} must be one emoji, or a custom one like <:name:id>.`);
    return t;
};
const category = (guild, id) => {
    if (id == null || id === '')
        return null;
    const ch = ID.test(String(id)) ? guild.channels.cache.get(String(id)) : null;
    if (!ch || ch.type !== ChannelType.GuildCategory)
        throw new DashError(400, 'Pick a category from this server.');
    return ch.id;
};
const slug = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'topic';
/** Everything the dashboard may change on a panel, checked against the server. */
function panelPatch(guild, b) {
    const patch = {};
    if ('title' in b)
        patch.title = str(b.title, 256, 'Title', { required: true });
    if ('description' in b)
        patch.description = str(b.description, 2000, 'Description');
    if ('color' in b)
        patch.color = hex(b.color, 'Accent colour');
    if ('categoryId' in b)
        patch.categoryId = category(guild, b.categoryId);
    if ('transcriptChannelId' in b)
        patch.transcriptChannelId = b.transcriptChannelId ? channel(guild, b.transcriptChannelId) : null;
    if ('supportRoleIds' in b) {
        if (!Array.isArray(b.supportRoleIds) || b.supportRoleIds.length > 10)
            throw new DashError(400, 'Pick up to 10 support roles.');
        patch.supportRoleIds = [...new Set(b.supportRoleIds.map((id) => role(guild, id)))];
    }
    if ('channelNameTemplate' in b) {
        const t = str(b.channelNameTemplate, 64, 'Channel name', { required: true });
        if (!/\{number\}|\{user\}/.test(t))
            throw new DashError(400, 'Channel name needs {number} or {user} so every ticket gets its own name.');
        patch.channelNameTemplate = t;
    }
    if ('perUserLimit' in b)
        patch.perUserLimit = int(b.perUserLimit, 1, 10, 'Tickets per member');
    if ('options' in b) {
        if (!Array.isArray(b.options) || !b.options.length || b.options.length > 25)
            throw new DashError(400, 'A panel needs between 1 and 25 topics.');
        const used = new Set();
        patch.options = b.options.map((o, i) => {
            const label = str(o?.label, 80, `Topic ${i + 1} name`, { required: true });
            let value = typeof o?.value === 'string' && /^[a-z0-9_-]{1,40}$/.test(o.value) ? o.value : slug(label);
            while (used.has(value))
                value = `${value.slice(0, 36)}-${i + 1}`;
            used.add(value);
            const out = { value, label };
            const description = str(o?.description, 100, `Topic ${i + 1} description`);
            const em = emojiText(o?.emoji, `Topic ${i + 1} emoji`);
            const greeting = str(o?.greeting, 2000, `Topic ${i + 1} greeting`);
            const categoryId = category(guild, o?.categoryId);
            if (description) out.description = description;
            if (em) out.emoji = em;
            if (greeting) out.greeting = greeting;
            if (categoryId) out.categoryId = categoryId;
            if (Array.isArray(o?.supportRoleIds) && o.supportRoleIds.length)
                out.supportRoleIds = [...new Set(o.supportRoleIds.slice(0, 10).map((id) => role(guild, id)))];
            return out;
        });
    }
    if ('links' in b) {
        if (!Array.isArray(b.links) || b.links.length > 5)
            throw new DashError(400, 'A panel can have up to 5 link buttons.');
        patch.links = b.links.map((l, i) => {
            const out = { label: str(l?.label, 40, `Link ${i + 1} label`, { required: true }), url: url(l?.url, `Link ${i + 1} address`) };
            if (!out.url)
                throw new DashError(400, `Link ${i + 1} needs an address.`);
            const em = emojiText(l?.emoji, `Link ${i + 1} emoji`);
            if (em) out.emoji = em;
            return out;
        });
    }
    if ('appearance' in b) {
        const a = b.appearance ?? {};
        const style = ['primary', 'secondary', 'success', 'danger'].includes(a.buttonStyle) ? a.buttonStyle : 'secondary';
        patch.appearance = {
            showIcon: a.showIcon !== false,
            divider: a.divider !== false,
            thumbnail: url(a.thumbnail, 'Thumbnail'),
            banner: url(a.banner, 'Banner image'),
            bannerPosition: a.bannerPosition === 'bottom' ? 'bottom' : 'top',
            footer: str(a.footer, 200, 'Footer'),
            placeholder: str(a.placeholder, 150, 'Dropdown placeholder'),
            buttonLabel: str(a.buttonLabel, 80, 'Button label'),
            buttonEmoji: emojiText(a.buttonEmoji, 'Button emoji'),
            buttonStyle: style,
            welcomeTitle: str(a.welcomeTitle, 200, 'Welcome title'),
            welcomeColor: hex(a.welcomeColor, 'Welcome colour'),
            topicPicker: a.topicPicker === 'menu' ? 'menu' : 'button',
        };
    }
    return patch;
}
/** Everything the editor needs about one panel. */
const panelOut = (p) => ({
    id: p.id, title: p.title, description: p.description, color: p.color, channelId: p.channelId, messageId: p.messageId,
    categoryId: p.categoryId, transcriptChannelId: p.transcriptChannelId, supportRoleIds: p.supportRoleIds ?? [],
    channelNameTemplate: p.channelNameTemplate, perUserLimit: p.perUserLimit, options: p.options ?? [], links: p.links ?? [],
    appearance: ticketLook(p), topics: (p.options ?? []).length,
});
/** Edits the panel message in place, or posts it again if someone deleted it. */
async function publishPanel(guild, panel) {
    const ch = guild.channels.cache.get(panel.channelId);
    if (!ch?.isTextBased())
        throw new DashError(400, 'The panel channel no longer exists. Delete this panel and make a new one.');
    const existing = panel.messageId ? await ch.messages.fetch(panel.messageId).catch(() => null) : null;
    try {
        if (existing) {
            await existing.edit(panelMessage(panel));
            return panel.messageId;
        }
        const msg = await ch.send(panelMessage(panel));
        await db.update(schema.ticketPanels).set({ messageId: msg.id }).where(eq(schema.ticketPanels.id, panel.id));
        return msg.id;
    }
    catch (err) {
        // Discord rejects bad image links and emoji here; say so plainly.
        throw new DashError(400, `Discord refused the panel: ${String(err?.message ?? err).slice(0, 180)}`);
    }
}

const ensureGuild = (guild) => db.insert(schema.guilds).values({ id: guild.id }).onConflictDoNothing();
const rowsOf = async (q) => (await db.execute(q)).rows ?? [];

/** Handles /api/guilds/:id/<sub>. Returns undefined when the route is not ours. */
export async function collections(client, guild, sub, method, body) {
    const g = guild.id;

    /* ---------------------------------------------------- level reward roles */
    if (sub === 'levelroles') {
        const t = schema.levelRoles;
        if (method === 'POST') {
            const level = int(body.level, 1, 1000, 'Level');
            const roleId = role(guild, body.roleId);
            await ensureGuild(guild);
            await db.insert(t).values({ guildId: g, level, roleId }).onConflictDoNothing();
        }
        if (method === 'DELETE')
            await db.delete(t).where(and(eq(t.guildId, g), eq(t.level, int(body.level, 1, 1000, 'Level')), eq(t.roleId, String(body.roleId))));
        return { items: await db.select().from(t).where(eq(t.guildId, g)).orderBy(t.level) };
    }

    /* ---------------------------------------------------- invite reward roles */
    if (sub === 'inviterewards') {
        const t = schema.inviteRewards;
        if (method === 'POST') {
            await ensureGuild(guild);
            await db.insert(t).values({ guildId: g, threshold: int(body.threshold, 1, 100000, 'Invites'), roleId: role(guild, body.roleId) });
        }
        if (method === 'DELETE')
            await db.delete(t).where(and(eq(t.guildId, g), eq(t.id, int(body.id, 1, 2 ** 31, 'id'))));
        return { items: await db.select().from(t).where(eq(t.guildId, g)).orderBy(t.threshold) };
    }

    /* ---------------------------------------------------- reaction roles */
    if (sub === 'reactionroles') {
        const t = schema.reactionRoles;
        if (method === 'DELETE')
            await db.delete(t).where(and(eq(t.guildId, g), eq(t.messageId, String(body.messageId)), eq(t.emoji, String(body.emoji))));
        return { items: await db.select().from(t).where(eq(t.guildId, g)).orderBy(desc(t.createdAt)) };
    }

    /* ---------------------------------------------------- sticky messages */
    if (sub === 'sticky') {
        const t = schema.stickyMessages;
        if (method === 'PATCH') {
            const id = channel(guild, body.channelId);
            await db.update(t).set({ enabled: Boolean(body.enabled) }).where(and(eq(t.guildId, g), eq(t.channelId, id)));
            await forget(`bounty:sticky:${id}`);
        }
        if (method === 'DELETE') {
            const id = String(body.channelId);
            await db.delete(t).where(and(eq(t.guildId, g), eq(t.channelId, id)));
            await forget(`bounty:sticky:${id}`);
        }
        return { items: await db.select().from(t).where(eq(t.guildId, g)) };
    }

    /* ---------------------------------------------------- feeds */
    if (sub === 'feeds') {
        const t = schema.feeds;
        if (method === 'DELETE')
            await db.delete(t).where(and(eq(t.guildId, g), eq(t.id, int(body.id, 1, 2 ** 31, 'id'))));
        const items = await db.select().from(t).where(eq(t.guildId, g)).orderBy(desc(t.createdAt));
        return { items: items.map((f) => ({ id: f.id, platform: f.platform, handle: f.handle, channelId: f.channelId, pingRoleId: f.pingRoleId, lastChecked: f.lastChecked })) };
    }

    /* ---------------------------------------------------- hardbans */
    if (sub === 'hardbans') {
        const engine = client.hardbans;
        if (!engine)
            throw new DashError(503, 'Hardbans are still starting up.');
        if (method === 'POST') {
            const userId = String(body.userId ?? '').trim();
            if (!ID.test(userId))
                throw new DashError(400, 'Give a user ID (17–20 digits).');
            if (userId === client.user.id)
                throw new DashError(400, 'rival cannot hardban itself.');
            const member = await guild.members.fetch(userId).catch(() => null);
            if (member && (member.id === guild.ownerId || member.roles.highest.position >= guild.members.me.roles.highest.position))
                throw new DashError(400, 'That member is above rival in the role list, so rival cannot ban them.');
            const user = member?.user ?? await client.users.fetch(userId).catch(() => null);
            if (!user)
                throw new DashError(404, 'No Discord user has that ID.');
            const reason = String(body.reason ?? '').trim().slice(0, 400) || null;
            await engine.add(guild, userId, body._actor, reason);
        }
        if (method === 'DELETE') {
            if (!ID.test(String(body.userId ?? '')))
                throw new DashError(400, 'Give a user ID.');
            await engine.remove(guild, String(body.userId));
        }
        const rows = await engine.list(g);
        const who = await names(guild, rows.flatMap((r) => [r.userId, r.moderatorId]));
        return { items: rows.map((r) => ({ userId: r.userId, user: who[r.userId], moderator: who[r.moderatorId], reason: r.reason, createdAt: r.createdAt })) };
    }

    /* ---------------------------------------------------- counters */
    if (sub === 'counters') {
        const t = schema.counterChannels;
        if (method === 'DELETE')
            await db.delete(t).where(and(eq(t.guildId, g), eq(t.channelId, String(body.channelId))));
        return { items: await db.select().from(t).where(eq(t.guildId, g)) };
    }

    /* ------------------------------------- giveaway message design and winner form */
    // The dashboard's Giveaways → Message and Winner form (../giveaways/design.js). Saved for the whole server and
    // copied into each giveaway when it starts.
    if (sub === 'giveaway-design' && (method === 'GET' || method === 'PUT')) {
        const { getSettings, saveSettings } = await import('../giveaways/settings.js');
        const d = await import('../giveaways/design.js');
        if (method === 'PUT') {
            const design = body?.design == null ? null : d.normalizeDesign(body.design);
            const form = body?.form == null ? null : d.normalizeForm(body.form);
            if (body?.design && !design && (body.design.title || body.design.description))
                throw new DashError(400, 'The message needs a title or a description.');
            if (form && form.sendTo !== 'host')
                form.sendTo = channel(guild, form.sendTo);
            for (const [what, url] of [['picture', body?.design?.image], ['thumbnail', body?.design?.thumbnail]])
                if (url && !/^https:\/\//i.test(String(url)))
                    throw new DashError(400, `The ${what} must be an https:// link.`);
            await ensureGuild(guild);
            await saveSettings(g, { design, form });
        }
        const s = await getSettings(g);
        return {
            design: s.design, form: s.form,
            // How people enter, so the dashboard's preview ends with the same line the real card does.
            entry: { mode: s.entryMode, emoji: s.emoji, winText: s.winText },
            vars: d.VARS.map(([name, what]) => ({ name, what })),
            types: Object.entries(d.QUESTION_TYPES).map(([id, label]) => ({ id, label })),
            limits: { design: d.DESIGN_LIMITS, form: d.FORM_LIMITS },
        };
    }
    /* ---------------------------------- what winners sent in their winner forms */
    if (sub === 'giveaway-claims' && method === 'GET') {
        const t = schema.giveawayClaims;
        const gw = schema.giveaways;
        const rows = await db.select({ id: t.id, giveawayId: t.giveawayId, userId: t.userId, answers: t.answers, at: t.submittedAt, prize: gw.prize, winners: gw.winnerIds })
            .from(t).innerJoin(gw, eq(gw.id, t.giveawayId)).where(eq(gw.guildId, g)).orderBy(desc(t.submittedAt)).limit(50);
        const who = await names(guild, rows.map((r) => r.userId));
        return { items: rows.map((r) => ({ id: r.id, giveawayId: r.giveawayId, prize: r.prize, at: r.at, user: who[r.userId] ?? { id: r.userId, name: r.userId }, winner: (r.winners ?? []).includes(r.userId), answers: r.answers ?? [] })) };
    }

    /* ---------------------------------------------------- giveaways (read only) */
    if (sub === 'giveaways' && method === 'GET') {
        const t = schema.giveaways;
        const items = await db.select().from(t).where(eq(t.guildId, g)).orderBy(desc(t.createdAt)).limit(50);
        const who = await names(guild, items.flatMap((x) => [x.hostId, ...(x.winnerIds ?? [])]));
        return { items: items.map((x) => ({ id: x.id, prize: x.prize, status: x.status, winners: x.winnerCount, entries: x.entryCount, endsAt: x.endsAt, channelId: x.channelId, messageId: x.messageId, host: who[x.hostId], winnerNames: (x.winnerIds ?? []).map((id) => who[id]?.name ?? id) })) };
    }

    /* ---------------------------------------------------- fake permissions */
    if (sub === 'fakeperms') {
        const actor = body?._actor ? await guild.members.fetch(body._actor).catch(() => null) : null;
        const canEdit = canManageFakePerms(actor);
        if (method === 'PUT') {
            if (!canEdit)
                throw new DashError(403, 'Only the server owner and real Administrators can change fake permissions.');
            const map = cleanFakePerms(guild, body?.map);
            await ensureGuild(guild);
            await db.update(schema.guilds).set({ fakePermissions: map, updatedAt: new Date() }).where(eq(schema.guilds.id, g));
            await invalidateGuild(g);
        }
        if (method === 'GET' || method === 'PUT') {
            const [row] = await db.select({ map: schema.guilds.fakePermissions }).from(schema.guilds).where(eq(schema.guilds.id, g)).limit(1);
            return {
                map: cleanFakePerms(guild, row?.map ?? {}),
                canEdit,
                permissions: FAKE_PERMISSIONS.map(([name, label, what]) => ({ name, label, what })),
            };
        }
    }

    /* ---------------------------------------------------- autoresponders */
    if (sub === 'autoresponders') {
        const t = schema.autoresponders;
        if (method === 'POST') {
            // Add, or edit when an id is given.
            const trigger = String(body?.trigger ?? '').trim().toLowerCase();
            const response = String(body?.response ?? '').trim();
            let layout = null;
            try {
                layout = cleanLayout(body?.layout ?? null);
            }
            catch (err) {
                throw new DashError(400, err instanceof LayoutError ? err.message : 'That card is not valid.');
            }
            if (!trigger || trigger.length > 100)
                throw new DashError(400, 'The trigger must be 1 to 100 characters.');
            if ((!layout && !response) || response.length > 2000)
                throw new DashError(400, 'The reply must be 1 to 2000 characters.');
            const match = ['exact', 'contains', 'starts'].includes(body?.match) ? body.match : 'contains';
            const cooldownSeconds = int(body?.cooldownSeconds ?? 5, 0, 3600, 'Cooldown');
            const values = { trigger, response, layout, match, cooldownSeconds };
            const [clash] = await db.select({ id: t.id }).from(t).where(and(eq(t.guildId, g), eq(t.trigger, trigger))).limit(1);
            const id = body?.id ? Number(body.id) : null;
            if (clash && clash.id !== id)
                throw new DashError(409, `There is already an autoresponder for "${trigger}".`);
            if (id) {
                const done = await db.update(t).set(values).where(and(eq(t.id, id), eq(t.guildId, g))).returning();
                if (!done.length)
                    throw new DashError(404, 'That autoresponder is gone.');
            }
            else {
                const [{ n }] = await db.select({ n: sql `count(*)::int` }).from(t).where(eq(t.guildId, g));
                const max = await limit(g, 'autoresponders');
                if (n >= max)
                    throw new DashError(402, `This server can have up to ${max} autoresponders${max < LIMITS.autoresponders.premium ? `. Premium raises it to ${LIMITS.autoresponders.premium}` : ''}.`);
                await ensureGuild(guild);
                await db.insert(t).values({ guildId: g, ...values, createdBy: body?._actor ?? null });
            }
            await AutoresponderEngine.invalidate(g);
        }
        if (method === 'DELETE') {
            await db.delete(t).where(and(eq(t.guildId, g), eq(t.id, Number(body?.id))));
            await AutoresponderEngine.invalidate(g);
        }
        const items = await db.select().from(t).where(eq(t.guildId, g)).orderBy(desc(t.uses), t.trigger);
        return { items, max: await limit(g, 'autoresponders'), premiumMax: LIMITS.autoresponders.premium };
    }

    /* ---------------------------------------------------- ticket panels: edit, create, delete */
    const panelRoute = sub.match(/^tickets\/panels(?:\/(\d+))?$/);
    if (panelRoute) {
        const t = schema.ticketPanels;
        const id = panelRoute[1] ? Number(panelRoute[1]) : null;
        const own = async () => {
            const [p] = await db.select().from(t).where(and(eq(t.id, id), eq(t.guildId, g))).limit(1);
            if (!p)
                throw new DashError(404, 'That panel is gone.');
            return p;
        };
        if (id && method === 'PUT') {
            const current = await own();
            const patch = panelPatch(guild, body ?? {});
            const next = { ...current, ...patch };
            // Post first: if Discord rejects the new look, nothing is saved.
            await publishPanel(guild, next);
            const [saved] = await db.update(t).set(patch).where(and(eq(t.id, id), eq(t.guildId, g))).returning();
            return { panel: panelOut(saved) };
        }
        if (id && method === 'DELETE') {
            const current = await own();
            const ch = guild.channels.cache.get(current.channelId);
            if (current.messageId && ch?.isTextBased())
                await ch.messages.delete(current.messageId).catch(() => undefined);
            await db.delete(t).where(and(eq(t.id, id), eq(t.guildId, g)));
            return { ok: true };
        }
        if (!id && method === 'POST') {
            const channelId = channel(guild, body?.channelId);
            const patch = panelPatch(guild, { title: 'Support', options: [{ label: 'Support', description: 'General help' }], ...(body ?? {}) });
            if (!patch.categoryId) {
                const cat = await guild.channels.create({
                    name: 'tickets', type: ChannelType.GuildCategory,
                    permissionOverwrites: [{ id: guild.roles.everyone.id, deny: ['ViewChannel'] }],
                }).catch(() => null);
                if (!cat)
                    throw new DashError(400, 'rival could not make a tickets category. Give it Manage Channels, or pick a category.');
                patch.categoryId = cat.id;
            }
            await ensureGuild(guild);
            const [row] = await db.insert(t).values({ guildId: g, channelId, ...patch }).returning();
            try {
                await publishPanel(guild, row);
            }
            catch (err) {
                await db.delete(t).where(eq(t.id, row.id));
                throw err;
            }
            const [saved] = await db.select().from(t).where(eq(t.id, row.id)).limit(1);
            return { panel: panelOut(saved) };
        }
        throw new DashError(405, 'Not allowed.');
    }

    /* ---------------------------------------------------- tickets */
    if (sub === 'tickets' && method === 'GET') {
        const panels = await db.select().from(schema.ticketPanels).where(eq(schema.ticketPanels.guildId, g));
        const open = await db.select().from(schema.tickets).where(and(eq(schema.tickets.guildId, g), sql `${schema.tickets.status} IN ('open','claimed')`)).orderBy(desc(schema.tickets.openedAt)).limit(50);
        const counts = await rowsOf(sql `SELECT status, COUNT(*)::int AS n FROM tickets WHERE guild_id = ${g} GROUP BY status`);
        const who = await names(guild, open.flatMap((x) => [x.ownerId, x.claimedBy]));
        return {
            panels: panels.map(panelOut),
            open: open.map((x) => ({ number: x.number, channelId: x.channelId, topic: x.topic, status: x.status, owner: who[x.ownerId], claimedBy: x.claimedBy ? who[x.claimedBy] : null, openedAt: x.openedAt, messages: x.messageCount })),
            counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
        };
    }

    /* ---------------------------------------------------- moderation cases (read only) */
    if (sub.startsWith('cases') && method === 'GET') {
        const t = schema.modCases;
        const items = await db.select().from(t).where(eq(t.guildId, g)).orderBy(desc(t.caseNumber)).limit(100);
        const who = await names(guild, items.flatMap((x) => [x.targetId, x.moderatorId]));
        const kinds = await rowsOf(sql `SELECT kind, COUNT(*)::int AS n FROM mod_cases WHERE guild_id = ${g} GROUP BY kind`);
        return {
            // Lockdowns and slowmodes target a channel rather than a person.
            items: items.map((x) => ({ number: x.caseNumber, kind: x.kind, target: guild.channels.cache.has(x.targetId)
                    ? { id: x.targetId, name: `#${guild.channels.cache.get(x.targetId).name}`, avatar: null }
                    : { id: x.targetId, ...who[x.targetId] }, moderator: who[x.moderatorId], reason: x.reason, active: x.active, createdAt: x.createdAt, expiresAt: x.expiresAt })),
            kinds: Object.fromEntries(kinds.map((k) => [k.kind, k.n])),
        };
    }

    /* ---------------------------------------------------- per-command rules */
    if (sub === 'commands') {
        const [row] = await db.select({ o: schema.guilds.commandOverrides }).from(schema.guilds).where(eq(schema.guilds.id, g)).limit(1);
        let overrides = row?.o ?? {};
        if (method === 'PUT') {
            const path = String(body.path ?? '');
            if (!client.commands.commands.has(path.split(' ')[0]))
                throw new DashError(400, 'Unknown command.');
            const rule = {
                ...(body.disabled ? { disabled: true } : {}),
                ...(Array.isArray(body.channels) && body.channels.length ? { channels: body.channels.slice(0, 25).map((c) => channel(guild, c)) } : {}),
                ...(Array.isArray(body.roles) && body.roles.length ? { roles: body.roles.slice(0, 25).map((r) => role(guild, r)) } : {}),
            };
            // Keep anything else stored on the rule (say's log channel, for one).
            const kept = { ...(overrides[path] ?? {}) };
            delete kept.disabled; delete kept.channels; delete kept.roles;
            const merged = { ...kept, ...rule };
            overrides = { ...overrides };
            if (Object.keys(merged).length)
                overrides[path] = merged;
            else
                delete overrides[path];
            await ensureGuild(guild);
            await db.update(schema.guilds).set({ commandOverrides: overrides, updatedAt: new Date() }).where(eq(schema.guilds.id, g));
            await invalidateGuild(g);
        }
        const list = [...client.commands.commands.values()].filter((c) => !c.hidden)
            .map((c) => ({ name: c.name, module: c.module, description: c.description, subcommands: Object.keys(c.subcommands ?? {}).length }))
            .sort((a, b) => a.module.localeCompare(b.module) || a.name.localeCompare(b.name));
        return { commands: list, overrides };
    }

    /* ---------------------------------------------------- member growth */
    if (sub === 'members' && method === 'GET') {
        const days = { week: 7, month: 30, quarter: 90, year: 365 }[body.range] ?? 30;
        const start = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
        const daily = await rowsOf(sql `SELECT to_char(day, 'YYYY-MM-DD') AS day, event_type, COUNT(*)::int AS n FROM activity_members
            WHERE guild_id = ${g} AND day >= ${start} GROUP BY day, event_type`);
        const series = [];
        for (let i = 0; i < days; i++) {
            const d = new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
            series.push({ day: d, joins: daily.find((r) => r.day === d && r.event_type === 'join')?.n ?? 0, leaves: daily.find((r) => r.day === d && r.event_type === 'leave')?.n ?? 0 });
        }
        const inviters = await rowsOf(sql `SELECT inviter_id, COUNT(*) FILTER (WHERE valid AND NOT fake AND left_at IS NULL)::int AS n FROM invite_attribution
            WHERE guild_id = ${g} AND inviter_id IS NOT NULL GROUP BY inviter_id ORDER BY n DESC LIMIT 10`).catch(() => []);
        const who = await names(guild, inviters.map((r) => r.inviter_id));
        const heads = await headcount(guild).catch(() => null);
        return {
            total: guild.memberCount, humans: heads?.humans ?? null, bots: heads?.bots ?? null,
            boosts: guild.premiumSubscriptionCount ?? 0, tier: guild.premiumTier,
            createdAt: guild.createdAt, series,
            inviters: inviters.filter((r) => r.n > 0).map((r) => ({ ...who[r.inviter_id], id: r.inviter_id, n: r.n })),
        };
    }

    /* ---------------------------------------------------- leaderboards */
    if (sub === 'leaderboards' && method === 'GET') {
        const eco = await db.select().from(schema.economyUsers).where(eq(schema.economyUsers.guildId, g))
            .orderBy(sql `${schema.economyUsers.wallet} + ${schema.economyUsers.bank} DESC`).limit(15).catch(() => []);
        const counting = await db.select().from(schema.countingUsers).where(eq(schema.countingUsers.guildId, g))
            .orderBy(desc(schema.countingUsers.counted)).limit(15).catch(() => []);
        const who = await names(guild, [...eco.map((e) => e.userId), ...counting.map((c) => c.userId)]);
        return {
            economy: eco.map((e) => ({ ...who[e.userId], id: e.userId, wallet: e.wallet, bank: e.bank, total: e.wallet + e.bank })),
            counting: counting.map((c) => ({ ...who[c.userId], id: c.userId, counted: c.counted, ruined: c.ruined })),
        };
    }
    return undefined;
}
