/**
 * Role guard: who may hand out which roles.
 *
 *   Protected roles    only the server owner and the people or roles allowed for it may give one.
 *                      Given by anyone else, bounty takes it straight back.
 *   Quarantined roles  nobody may be given one (except by the owner). bounty takes it straight back,
 *                      whoever gave it, its own automatic roles included.
 *   Allowances         per protected role (or for every protected role): the members and roles that may
 *                      give it.
 *
 * How it knows who gave a role: Discord's audit log, which it sends to bots as it is written
 * (GUILD_AUDIT_LOG_ENTRY_CREATE; needs the Guild Moderation intent and View Audit Log here). A role bounty
 * itself gives on someone's behalf (`,role`, the dashboard, the assistant) is checked against that person
 * before it is given (`guardBlocks`), so in the audit log those show up as bounty and are let through.
 * Roles bounty gives by itself (autorole, reaction roles, level rewards) were set up by the server: they
 * go through for protected roles, and are taken back for quarantined ones.
 *
 * hesis asked for this on 2026-11-22, from a screenshot of another bot's role guard. The idea is common;
 * the wording and layout here are bounty's own.
 */
import { ActionRowBuilder, AuditLogEvent, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, ContainerBuilder, Events, MentionableSelectMenuBuilder, MessageFlags, PermissionFlagsBits, RoleSelectMenuBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, } from 'discord.js';
import { eq } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { buildEmbed } from '../../core/branding.js';
import { emoji } from '../../core/emoji.js';
import { forget, remember, TTL } from '../../core/cache.js';
import { logger } from '../../core/logger.js';
import { db, schema } from '../../db/index.js';

export const NS = 'rguard';
/** Discord's select menus hold at most 25, and that is plenty for roles like these. */
export const MAX_ROLES = 25;
export const MAX_ALLOWED = 25;
const EVERY = '*';
const t = schema.roleGuards;

/* ---------------------------------------------------------------- config */
export const config = (guildId) => remember(`bounty:rguard:${guildId}`, TTL.guildConfig, async () => {
    const [row] = await db.select().from(t).where(eq(t.guildId, guildId)).limit(1);
    return row ?? null;
});
/** The setup with every list present, for reading. */
export async function setupOf(guildId) {
    const row = await config(guildId).catch(() => null);
    return {
        exists: Boolean(row),
        enabled: row?.enabled ?? true,
        protectedRoleIds: row?.protectedRoleIds ?? [],
        quarantinedRoleIds: row?.quarantinedRoleIds ?? [],
        allowances: row?.allowances ?? {},
        logChannelId: row?.logChannelId ?? null,
    };
}
export async function save(guildId, patch) {
    await db.insert(schema.guilds).values({ id: guildId }).onConflictDoNothing();
    await db.insert(t).values({ guildId, ...patch, updatedAt: new Date() })
        .onConflictDoUpdate({ target: t.guildId, set: { ...patch, updatedAt: new Date() } });
    await forget(`bounty:rguard:${guildId}`);
}
export async function reset(guildId) {
    await db.delete(t).where(eq(t.guildId, guildId));
    await forget(`bounty:rguard:${guildId}`);
}
/** Keeps allowances only for roles that are still protected (and "every protected role"). */
const pruneAllowances = (allowances, protectedIds) => Object.fromEntries(Object.entries(allowances).filter(([key, list]) => (key === EVERY || protectedIds.includes(key)) && list?.length));

/** Sets the protected roles. A role cannot be protected and quarantined at once, so it leaves the other list. */
export async function setProtected(guildId, ids) {
    const s = await setupOf(guildId);
    const list = [...new Set(ids)].slice(0, MAX_ROLES);
    await save(guildId, { protectedRoleIds: list, quarantinedRoleIds: s.quarantinedRoleIds.filter((id) => !list.includes(id)), allowances: pruneAllowances(s.allowances, list) });
}
export async function setQuarantined(guildId, ids) {
    const s = await setupOf(guildId);
    const list = [...new Set(ids)].slice(0, MAX_ROLES);
    const prot = s.protectedRoleIds.filter((id) => !list.includes(id));
    await save(guildId, { quarantinedRoleIds: list, protectedRoleIds: prot, allowances: pruneAllowances(s.allowances, prot) });
}
/** Sets who may give one protected role (or '*': every protected role). An empty list removes the allowance. */
export async function setAllowance(guildId, key, entries) {
    const s = await setupOf(guildId);
    const next = { ...s.allowances };
    const clean = [];
    for (const e of entries) {
        if (e && /^\d{17,20}$/.test(e.id) && (e.type === 'user' || e.type === 'role') && !clean.some((c) => c.id === e.id))
            clean.push({ id: e.id, type: e.type });
    }
    if (clean.length)
        next[key] = clean.slice(0, MAX_ALLOWED);
    else
        delete next[key];
    await save(guildId, { allowances: pruneAllowances(next, s.protectedRoleIds) });
}

/* ---------------------------------------------------------------- the rule */
/** May `member` (a GuildMember, or null for someone not in the server) give protected role `roleId`? */
export function allowedFor(setup, guild, member, userId, roleId) {
    if (userId === guild.ownerId)
        return true;
    const lists = [setup.allowances[roleId] ?? [], setup.allowances[EVERY] ?? []].flat();
    return lists.some((e) => (e.type === 'user' ? e.id === userId : Boolean(member?.roles?.cache?.has(e.id))));
}
/**
 * Which of `roleIds` would role guard take back if `userId` gave them? For bounty's own commands, to say no
 * before giving a role instead of giving it and having it taken back.
 * Returns [{ id, why: 'protected' | 'quarantined' }].
 */
export async function guardBlocks(guild, userId, roleIds) {
    const s = await setupOf(guild.id);
    if (!s.enabled || (!s.protectedRoleIds.length && !s.quarantinedRoleIds.length))
        return [];
    const member = guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null);
    const out = [];
    for (const id of roleIds) {
        if (s.quarantinedRoleIds.includes(id) && userId !== guild.ownerId)
            out.push({ id, why: 'quarantined' });
        else if (s.protectedRoleIds.includes(id) && !allowedFor(s, guild, member, userId, id))
            out.push({ id, why: 'protected' });
    }
    return out;
}
/** One sentence for a refusal from guardBlocks. */
export function blockedText(blocked) {
    const q = blocked.filter((b) => b.why === 'quarantined').map((b) => `<@&${b.id}>`);
    const p = blocked.filter((b) => b.why === 'protected').map((b) => `<@&${b.id}>`);
    const parts = [];
    if (q.length)
        parts.push(`${q.join(', ')} ${q.length === 1 ? 'is' : 'are'} quarantined, so nobody can be given ${q.length === 1 ? 'it' : 'them'}.`);
    if (p.length)
        parts.push(`${p.join(', ')} ${p.length === 1 ? 'is a protected role' : 'are protected roles'}, and you're not allowed to hand ${p.length === 1 ? 'it' : 'them'} out.`);
    return parts.join(' ');
}

/* ---------------------------------------------------------------- the watcher */
export class RoleGuardEngine {
    client;
    constructor(client) {
        this.client = client;
    }
    attach() {
        this.client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
            if (entry?.action !== AuditLogEvent.MemberRoleUpdate || !guild)
                return;
            void this.inspect(entry, guild).catch((err) => logger.warn({ err, guild: guild.id }, 'role guard check failed'));
        });
    }
    async inspect(entry, guild) {
        const added = (entry.changes ?? []).filter((c) => c.key === '$add').flatMap((c) => c.new ?? []).map((r) => r?.id).filter(Boolean);
        if (!added.length)
            return;
        const s = await setupOf(guild.id);
        if (!s.enabled || (!s.protectedRoleIds.length && !s.quarantinedRoleIds.length))
            return;
        const executorId = entry.executorId ?? null;
        const targetId = entry.targetId ?? entry.target?.id ?? null;
        if (!targetId)
            return;
        const byBounty = executorId === this.client.user?.id;
        const byOwner = executorId === guild.ownerId;
        const executor = executorId && !byBounty ? guild.members.cache.get(executorId) ?? await guild.members.fetch(executorId).catch(() => null) : null;
        const takeBack = [];
        for (const id of added) {
            if (s.quarantinedRoleIds.includes(id)) {
                if (!byOwner)
                    takeBack.push({ id, why: 'quarantined' });
            }
            else if (s.protectedRoleIds.includes(id)) {
                // bounty checked the person before giving it (see guardBlocks), or gave it by a rule the server set up.
                if (!byBounty && !allowedFor(s, guild, executor, executorId, id))
                    takeBack.push({ id, why: 'protected' });
            }
        }
        if (!takeBack.length)
            return;
        const member = guild.members.cache.get(targetId) ?? await guild.members.fetch(targetId).catch(() => null);
        const me = guild.members.me;
        const canRemove = (id) => {
            const role = guild.roles.cache.get(id);
            return Boolean(role && me?.permissions.has(PermissionFlagsBits.ManageRoles) && me.roles.highest.comparePositionTo(role) > 0 && !role.managed);
        };
        const removable = takeBack.filter((b) => member?.roles.cache.has(b.id) && canRemove(b.id));
        const stuck = takeBack.filter((b) => !removable.includes(b) && member?.roles.cache.has(b.id));
        if (removable.length) {
            await member.roles.remove(removable.map((b) => b.id), `Role guard: ${executorId ? `given by ${executor?.user?.tag ?? executorId}, ` : ''}not allowed`)
                .catch((err) => { stuck.push(...removable.splice(0)); logger.warn({ err, guild: guild.id }, 'role guard could not take a role back'); });
        }
        await this.report(guild, s, { targetId, executorId, byBounty, removed: removable, stuck });
    }
    async report(guild, s, { targetId, executorId, byBounty, removed, stuck }) {
        const lines = [];
        const mention = (list) => list.map((b) => `<@&${b.id}>`).join(', ');
        if (removed.length)
            lines.push(`Took ${mention(removed)} back from <@${targetId}>.`);
        if (stuck.length)
            lines.push(`**Could not take ${mention(stuck)} back** from <@${targetId}>: rival needs Manage Roles and its role above ${stuck.length === 1 ? 'that role' : 'those roles'}.`);
        if (!lines.length)
            return;
        const who = byBounty ? 'one of rival\'s automatic roles' : executorId ? `<@${executorId}>` : 'someone the audit log does not name';
        const kinds = [...new Set([...removed, ...stuck].map((b) => b.why))];
        lines.push(`-# Given by ${who}. ${kinds.includes('quarantined') ? 'Quarantined roles cannot be handed out. ' : ''}${kinds.includes('protected') ? 'Only the owner and allowances can hand out protected roles.' : ''}`.trim());
        const embed = buildEmbed({}, { tone: stuck.length ? 'danger' : 'warning', title: 'Role guard', description: lines.join('\n') });
        const channel = s.logChannelId ? guild.channels.cache.get(s.logChannelId) : null;
        if (channel?.isTextBased?.()) {
            await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => undefined);
            return;
        }
        await this.client.logging?.push?.(guild, 'moderation', { embed })?.catch?.(() => undefined);
    }
}

/* ---------------------------------------------------------------- the panel */
const SECTIONS = {
    protected: { label: 'Protected roles', icon: 'shield2', about: 'Only the owner and allowances can hand these out' },
    quarantined: { label: 'Quarantined roles', icon: 'lock', about: 'Nobody can be given these' },
    allowances: { label: 'Allowances', icon: 'gi_users', about: 'Who may hand out each protected role' },
    log: { label: 'Log channel', icon: 'hammer', about: 'Where a role taken back is reported' },
};
const text = (s) => new TextDisplayBuilder().setContent(s);
const line = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const roleList = (ids, guild) => {
    const live = ids.filter((id) => guild.roles.cache.has(id));
    return live.length ? live.map((id) => `<@&${id}>`).join(' ') : null;
};
const whoList = (list) => list.map((e) => (e.type === 'role' ? `<@&${e.id}>` : `<@${e.id}>`)).join(' ');

/** What is wrong with bounty's own access here, in plain words. Empty when it can do its job. */
function problems(guild, s) {
    const me = guild.members.me;
    const out = [];
    if (!me)
        return out;
    if (!me.permissions.has(PermissionFlagsBits.ViewAuditLog))
        out.push('rival needs **View Audit Log** to see who gives a role.');
    if (!me.permissions.has(PermissionFlagsBits.ManageRoles))
        out.push('rival needs **Manage Roles** to take a role back.');
    const above = [...s.protectedRoleIds, ...s.quarantinedRoleIds].map((id) => guild.roles.cache.get(id)).filter((r) => r && me.roles.highest.comparePositionTo(r) <= 0);
    if (above.length)
        out.push(`${above.map((r) => `<@&${r.id}>`).join(', ')} ${above.length === 1 ? 'is' : 'are'} above rival's highest role, so rival can't take ${above.length === 1 ? 'it' : 'them'} back. Move rival's role higher in Server Settings → Roles.`);
    return out;
}

/** The overview: every section in short, then a menu to change one. `note` is a line about what just changed. */
export async function overview(guild, ownerId, note = null) {
    const s = await setupOf(guild.id);
    const allowKeys = Object.keys(s.allowances).filter((k) => s.allowances[k]?.length);
    const c = new ContainerBuilder();
    c.addTextDisplayComponents(text([
        `## ${emoji('gi_shield')}  Role guard`,
        'Decide who can hand out your important roles. A role given by someone who isn\'t allowed is taken straight back.',
    ].join('\n')));
    c.addSeparatorComponents(line());
    const prot = roleList(s.protectedRoleIds, guild);
    const quar = roleList(s.quarantinedRoleIds, guild);
    c.addTextDisplayComponents(text([
        `### ${emoji(SECTIONS.protected.icon)}  ${SECTIONS.protected.label}`,
        prot ? `${prot}\n-# Only the owner and allowances can hand these out.` : '-# None yet.',
        `### ${emoji(SECTIONS.quarantined.icon)}  ${SECTIONS.quarantined.label}`,
        quar ? `${quar}\n-# Nobody can be given these. rival takes them back at once.` : '-# None yet.',
        `### ${emoji(SECTIONS.allowances.icon)}  ${SECTIONS.allowances.label}`,
        allowKeys.length
            ? allowKeys.map((k) => `${k === EVERY ? '**Every protected role**' : `<@&${k}>`}: ${whoList(s.allowances[k])}`).join('\n')
            : '-# None. Only the server owner can hand out protected roles.',
        `### ${emoji(SECTIONS.log.icon)}  ${SECTIONS.log.label}`,
        s.logChannelId ? `<#${s.logChannelId}>` : '-# The moderation log, if this server has one.',
    ].join('\n')));
    const issues = problems(guild, s);
    if (issues.length || !s.enabled || note) {
        c.addSeparatorComponents(line());
        c.addTextDisplayComponents(text([
            !s.enabled ? `${emoji('warn2_amber')} **Paused.** Nothing is taken back until it is turned on.` : null,
            ...issues.map((i) => `${emoji('warn2_amber')} ${i}`),
            note ? `-# ${note}` : null,
        ].filter(Boolean).join('\n')));
    }
    const menu = new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'section', ownerId)).setPlaceholder('Change a setting')
        .addOptions(...Object.entries(SECTIONS).map(([value, sec]) => ({ label: sec.label, value, description: sec.about, emoji: emojiOption(sec.icon) })),
        { label: s.enabled ? 'Pause role guard' : 'Turn role guard on', value: 'toggle', description: s.enabled ? 'Stop taking roles back, keep the setup' : 'Start taking roles back again', emoji: emojiOption(s.enabled ? 'unlock' : 'lock') });
    return { flags: MessageFlags.IsComponentsV2, components: [c, new ActionRowBuilder().addComponents(menu)], allowedMentions: { parse: [] } };
}
/** A custom emoji as a select option wants it, or a plain one. */
function emojiOption(name) {
    const e = emoji(name);
    const m = /^<(a?):(\w+):(\d+)>$/.exec(e);
    return m ? { id: m[3], name: m[2], animated: Boolean(m[1]) } : { name: e };
}
const back = (ownerId) => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid.build(NS, 'home', ownerId)).setLabel('Back').setStyle(ButtonStyle.Secondary));

/** One section with its controls. `key` is the protected role being edited, for allowances. */
export async function sectionView(guild, ownerId, section, key = null) {
    const s = await setupOf(guild.id);
    const c = new ContainerBuilder();
    const rows = [];
    const head = (title, sub) => c.addTextDisplayComponents(text(`## ${title}\n${sub}`));
    if (section === 'protected' || section === 'quarantined') {
        const sec = SECTIONS[section];
        const ids = (section === 'protected' ? s.protectedRoleIds : s.quarantinedRoleIds).filter((id) => guild.roles.cache.has(id));
        head(`${emoji(sec.icon)}  ${sec.label}`, section === 'protected'
            ? 'Pick the roles only the owner and allowances can hand out. Given by anyone else, rival takes them back.\n-# A role picked here leaves the quarantined list.'
            : 'Pick the roles nobody can be given. rival takes them back from anyone who gets one, unless the owner gave it.\n-# A role picked here leaves the protected list.');
        rows.push(new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(cid.build(NS, `set${section === 'protected' ? 'p' : 'q'}`, ownerId))
            .setPlaceholder(`Pick ${section} roles (up to ${MAX_ROLES})`).setMinValues(0).setMaxValues(MAX_ROLES).setDefaultRoles(...ids)));
    }
    else if (section === 'allowances') {
        const prot = s.protectedRoleIds.filter((id) => guild.roles.cache.has(id));
        if (!prot.length) {
            head(`${emoji(SECTIONS.allowances.icon)}  Allowances`, 'There are no protected roles yet. Protect a role first, then choose who may hand it out.');
        }
        else if (!key) {
            head(`${emoji(SECTIONS.allowances.icon)}  Allowances`, 'Pick a protected role, then the members and roles allowed to hand it out. The server owner always can.');
            rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'akey', ownerId)).setPlaceholder('Which role?')
                .addOptions({ label: 'Every protected role', value: EVERY, description: s.allowances[EVERY]?.length ? `${s.allowances[EVERY].length} allowed` : 'Nobody yet' },
                ...prot.slice(0, 24).map((id) => ({ label: guild.roles.cache.get(id).name.slice(0, 100), value: id, description: s.allowances[id]?.length ? `${s.allowances[id].length} allowed` : 'Only the owner' })))));
        }
        else {
            const name = key === EVERY ? 'every protected role' : `<@&${key}>`;
            const current = s.allowances[key] ?? [];
            head(`${emoji(SECTIONS.allowances.icon)}  Allowances`, `Who may hand out ${name}? Pick members and roles. Clear the picker to remove them all.`);
            const menu = new MentionableSelectMenuBuilder().setCustomId(cid.build(NS, 'aset', ownerId, key)).setPlaceholder('Members and roles').setMinValues(0).setMaxValues(MAX_ALLOWED);
            const users = current.filter((e) => e.type === 'user').map((e) => e.id);
            const roles = current.filter((e) => e.type === 'role').map((e) => e.id);
            if (users.length)
                menu.addDefaultUsers(...users);
            if (roles.length)
                menu.addDefaultRoles(...roles);
            rows.push(new ActionRowBuilder().addComponents(menu));
        }
    }
    else if (section === 'log') {
        head(`${emoji(SECTIONS.log.icon)}  Log channel`, 'Pick where rival reports a role it took back. Leave it empty to use the server\'s moderation log.');
        const menu = new ChannelSelectMenuBuilder().setCustomId(cid.build(NS, 'log', ownerId)).setPlaceholder('A text channel').setMinValues(0).setMaxValues(1)
            .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
        if (s.logChannelId)
            menu.setDefaultChannels(s.logChannelId);
        rows.push(new ActionRowBuilder().addComponents(menu));
    }
    return { flags: MessageFlags.IsComponentsV2, components: [c, ...rows, back(ownerId)], allowedMentions: { parse: [] } };
}

/** The panel's menus and buttons. Only the server owner may change anything, as with antinuke. */
export function registerRoleGuard(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, ownerId, key]) {
            const guild = interaction.guild;
            if (!guild)
                return;
            const trusted = interaction.user.id === guild.ownerId
                || await import('./antinuke/config.js').then(async (m) => (await m.configOf(guild.id)).adminIds.includes(interaction.user.id)).catch(() => false);
            if (!trusted) {
                await interaction.reply({ content: 'Only the server owner, or someone they gave `ownership`, can change role guard. Everyone else with Manage Roles is who it guards against.', flags: MessageFlags.Ephemeral });
                return;
            }
            const values = interaction.values ?? [];
            if (action === 'home')
                return interaction.update(await overview(guild, ownerId));
            if (action === 'section') {
                const pick = values[0];
                if (pick === 'toggle') {
                    const s = await setupOf(guild.id);
                    await save(guild.id, { enabled: !s.enabled });
                    return interaction.update(await overview(guild, ownerId, s.enabled ? 'Paused. Your setup is kept.' : 'Role guard is on.'));
                }
                return interaction.update(await sectionView(guild, ownerId, SECTIONS[pick] ? pick : 'protected'));
            }
            if (action === 'setp' || action === 'setq') {
                const ids = values.filter((id) => id !== guild.id && !guild.roles.cache.get(id)?.managed);
                if (action === 'setp')
                    await setProtected(guild.id, ids);
                else
                    await setQuarantined(guild.id, ids);
                const label = action === 'setp' ? 'protected' : 'quarantined';
                return interaction.update(await overview(guild, ownerId, ids.length ? `${ids.length} ${label} role${ids.length === 1 ? '' : 's'} saved.` : `No ${label} roles now.`));
            }
            if (action === 'akey')
                return interaction.update(await sectionView(guild, ownerId, 'allowances', values[0] ?? null));
            if (action === 'aset') {
                const users = interaction.users ? [...interaction.users.keys()] : [];
                const entries = values.map((id) => ({ id, type: users.includes(id) ? 'user' : 'role' }));
                await setAllowance(guild.id, key ?? EVERY, entries);
                return interaction.update(await overview(guild, ownerId, entries.length ? 'Allowance saved.' : 'Allowance removed.'));
            }
            if (action === 'log') {
                await save(guild.id, { logChannelId: values[0] ?? null });
                return interaction.update(await overview(guild, ownerId, values[0] ? `Reports go to <#${values[0]}>.` : 'Reports go to the moderation log.'));
            }
        },
    });
}
