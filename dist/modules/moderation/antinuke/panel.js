/**
 * The antinuke panel: `,antinuke` (or `/antinuke run`). One compact card with everything, and a "Change a
 * setting" menu that swaps it for one section with its controls. Only the server owner and the trusted
 * admins can use it; only the owner can change who the trusted admins are.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, ContainerBuilder, MentionableSelectMenuBuilder, MessageFlags, PermissionFlagsBits, RoleSelectMenuBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, UserSelectMenuBuilder } from 'discord.js';
import { cid } from '../../../core/client.js';
import { emoji } from '../../../core/emoji.js';
import { logger } from '../../../core/logger.js';
import { configOf, limitOf, mayConfigure, PUNISHMENTS, RULE, RULES, saveConfig, SETUP_LIMITS, WINDOWS } from './config.js';
import * as snaps from './snapshots.js';

export const NS = 'an';
const text = (s) => new TextDisplayBuilder().setContent(s);
const line = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const seconds = (n) => (n >= 60 ? `${n / 60} minute${n === 60 ? '' : 's'}` : `${n} seconds`);
const at = (d) => `<t:${Math.floor(new Date(d).getTime() / 1000)}:R>`;
function opt(name) {
    const e = emoji(name);
    const m = /^<(a?):(\w+):(\d+)>$/.exec(e);
    return m ? { id: m[3], name: m[2], animated: Boolean(m[1]) } : { name: e };
}
const back = () => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid.build(NS, 'home')).setLabel('Back').setStyle(ButtonStyle.Secondary));
const card = (container, rows = []) => ({ flags: MessageFlags.IsComponentsV2, components: [container, ...rows], allowedMentions: { parse: [] } });

/** What bounty is missing to do its job here, in short lines. */
export function problems(guild, cfg) {
    const me = guild.members.me;
    if (!me)
        return [];
    const need = [['ViewAuditLog', 'View Audit Log'], ['BanMembers', 'Ban Members'], ['ManageRoles', 'Manage Roles'], ['ManageChannels', 'Manage Channels'], ['ManageWebhooks', 'Manage Webhooks'], ['ManageGuild', 'Manage Server']];
    const missing = need.filter(([bit]) => !me.permissions.has(PermissionFlagsBits[bit])).map(([, name]) => name);
    const out = [];
    if (missing.length)
        out.push(`rival is missing **${missing.join(', ')}**, so it can't do all of this. Administrator covers every one.`);
    const above = guild.roles.cache.filter((r) => !r.managed && r.id !== guild.id && r.permissions.has(PermissionFlagsBits.Administrator) && me.roles.highest.comparePositionTo(r) < 0).size;
    if (above)
        out.push(`${above} admin role${above === 1 ? ' is' : 's are'} above rival's role, so rival can't stop ${above === 1 ? 'its' : 'their'} members. Drag rival's role to the top in Server Settings → Roles.`);
    const bots = guild.members.cache.filter((m) => m.user.bot && m.id !== me.id && !cfg.whitelistIds.includes(m.id) && m.permissions.has(PermissionFlagsBits.ManageChannels)).size;
    if (cfg.enabled && bots)
        out.push(`${bots} other bot${bots === 1 ? '' : 's'} with Manage Channels ${bots === 1 ? 'is' : 'are'} not exempt. Exempt the ones you trust (ticket bots and the like), or they get stopped too.`);
    return out;
}

/** The card with everything on it. */
export async function overview(guild, note = null) {
    const cfg = await configOf(guild.id);
    const last = await snaps.latest(guild.id).catch(() => null);
    const on = RULES.filter((r) => limitOf(cfg, r.id));
    const off = RULES.filter((r) => !limitOf(cfg, r.id));
    const c = new ContainerBuilder();
    c.addTextDisplayComponents(text([
        `## ${emoji('gi_shield')}  Antinuke`,
        'Stops anyone wrecking the server, and puts it back if they try.',
        `**Rules** ${cfg.enabled ? 'On' : 'Off'} · **Punishment** ${PUNISHMENTS[cfg.punishment]?.label ?? cfg.punishment} · **Window** ${seconds(cfg.windowSeconds)}`,
        `**Nuke shield** ${cfg.shield ? `On${cfg.autoRestore ? ', puts things back' : ', does not put things back'}` : 'Off'} · **Backup** ${last ? `${at(last.createdAt)} (${last.channelCount} channels, ${last.roleCount} roles)` : 'none yet'}`,
    ].join('\n')));
    c.addSeparatorComponents(line());
    const ruleLines = [];
    for (let i = 0; i < on.length; i += 3)
        ruleLines.push(on.slice(i, i + 3).map((r) => `\`${limitOf(cfg, r.id)}\` ${r.label}`).join(' · '));
    c.addTextDisplayComponents(text([
        cfg.enabled ? (ruleLines.join('\n') || '-# Every rule is off.') : '-# The rules are off. The nuke shield still watches for a full nuke.',
        cfg.enabled && off.length ? `-# Off: ${off.map((r) => r.label).join(', ')}` : null,
        `**Trusted admins** ${cfg.adminIds.length ? cfg.adminIds.map((id) => `<@${id}>`).join(' ') : 'only the owner'} · **Exempt** ${cfg.whitelistIds.length ? cfg.whitelistIds.map((id) => (guild.roles.cache.has(id) ? `<@&${id}>` : `<@${id}>`)).join(' ') : 'nobody'}`,
        `**Log** ${cfg.logChannelId ? `<#${cfg.logChannelId}>` : 'moderation log, and the owner\'s DMs'}${cfg.pingRoleId ? ` · **Ping** <@&${cfg.pingRoleId}>` : ''}`,
    ].filter(Boolean).join('\n')));
    const issues = problems(guild, cfg);
    if (issues.length || note) {
        c.addSeparatorComponents(line());
        c.addTextDisplayComponents(text([...issues.map((i) => `${emoji('warn2_amber')} ${i}`), note ? `-# ${note}` : null].filter(Boolean).join('\n')));
    }
    const menu = new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'section')).setPlaceholder('Change a setting').addOptions(
        { label: cfg.enabled ? 'Turn the rules off' : 'Turn the rules on', value: 'toggle', description: cfg.enabled ? 'The nuke shield keeps watching' : 'Every rule at its normal limit', emoji: opt(cfg.enabled ? 'unlock' : 'lock') },
        { label: 'Rules', value: 'rules', description: 'Choose which rules are on', emoji: opt('gi_list') },
        { label: 'Limits', value: 'limits', description: 'How many of an action trips a rule', emoji: opt('gi_numbers') },
        { label: 'Punishment and window', value: 'punish', description: 'What happens, and how long actions are counted', emoji: opt('hammer') },
        { label: 'Nuke shield and backups', value: 'shield', description: 'Spot a nuke, put the server back, restore a backup', emoji: opt('gi_shield') },
        { label: 'Exempt', value: 'exempt', description: 'Members, roles and bots that are never stopped', emoji: opt('gi_verified') },
        { label: 'Trusted admins', value: 'admins', description: 'Can change antinuke and are never stopped (owner only)', emoji: opt('gi_crown') },
        { label: 'Log and ping', value: 'log', description: 'Where reports go, and who gets pinged', emoji: opt('gi_bell') },
    );
    return card(c, [new ActionRowBuilder().addComponents(menu)]);
}

/** One section with its controls. */
export async function section(guild, name, arg = null) {
    const cfg = await configOf(guild.id);
    const c = new ContainerBuilder();
    const rows = [];
    const head = (title, sub) => c.addTextDisplayComponents(text(`### ${title}\n${sub}`));
    if (name === 'rules') {
        head(`${emoji('gi_list')}  Rules`, `Pick the rules that are on. Each trips at its limit within ${seconds(cfg.windowSeconds)}.${cfg.enabled ? '' : '\n-# The rules are off: picking some turns them on.'}`);
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'rules')).setPlaceholder('Rules that are on').setMinValues(0).setMaxValues(RULES.length)
            .addOptions(RULES.map((r) => ({ label: r.label, value: r.id, default: Boolean(limitOf(cfg, r.id)) })))));
    }
    else if (name === 'limits') {
        if (!arg) {
            head(`${emoji('gi_numbers')}  Limits`, 'Pick a rule, then how many of that action by one person trips it.');
            rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'limitrule')).setPlaceholder('Which rule?')
                .addOptions(RULES.map((r) => ({ label: r.label, value: r.id, description: limitOf(cfg, r.id) ? `Trips at ${limitOf(cfg, r.id)}` : 'Off' })))));
        }
        else {
            const now = limitOf(cfg, arg);
            head(`${emoji('gi_numbers')}  ${RULE[arg].label}`, `How many in ${seconds(cfg.windowSeconds)} trips it? Now: **${now || 'off'}**.`);
            rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'limit', arg)).setPlaceholder('Limit')
                .addOptions([0, 1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30].map((n) => ({ label: n ? String(n) : 'Off', value: String(n), default: n === now })))));
        }
    }
    else if (name === 'punish') {
        head(`${emoji('hammer')}  Punishment and window`, 'What happens to someone who trips a rule, and how long their actions are counted. Bots are always banned, and whoever added them is punished too.');
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'punishment')).setPlaceholder('Punishment')
            .addOptions(Object.entries(PUNISHMENTS).map(([value, p]) => ({ label: p.label, value, description: p.about, default: value === cfg.punishment })))));
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'window')).setPlaceholder('Window')
            .addOptions(WINDOWS.map((n) => ({ label: `Count over ${seconds(n)}`, value: String(n), default: n === cfg.windowSeconds })))));
    }
    else if (name === 'shield') {
        const list = await snaps.list(guild.id, 3).catch(() => []);
        head(`${emoji('gi_shield')}  Nuke shield and backups`, [
            `Spots a nuke (5 channels or roles deleted in a minute, 10 channels made, 10 members removed, 5 webhooks, or ${cfg.pingLimit} @everyone pings in one channel), stops whoever did it, deletes what they made and puts back what they deleted. Works even with the rules off.`,
            `**Shield** ${cfg.shield ? 'On' : 'Off'} · **Put things back** ${cfg.autoRestore ? 'On' : 'Off'} · **Pings** ${cfg.pingLimit} in a channel`,
            list.length ? `**Backups** ${list.map((b) => `${at(b.createdAt)} (${b.channelCount} ch, ${b.roleCount} roles)`).join(' · ')}` : '**Backups** none yet: rival takes one every few hours.',
            '-# Restore puts back the channels and roles a backup has that the server lost. It never deletes anything.',
        ].join('\n'));
        rows.push(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(cid.build(NS, 'shield')).setLabel(cfg.shield ? 'Shield: on' : 'Shield: off').setStyle(cfg.shield ? ButtonStyle.Success : ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(cid.build(NS, 'autorestore')).setLabel(cfg.autoRestore ? 'Put back: on' : 'Put back: off').setStyle(cfg.autoRestore ? ButtonStyle.Success : ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(cid.build(NS, 'backup')).setLabel('Back up now').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(cid.build(NS, 'restore')).setLabel('Restore…').setStyle(ButtonStyle.Secondary).setDisabled(!list.length),
        ));
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'pinglimit')).setPlaceholder('@everyone pings that count as a nuke')
            .addOptions([5, 8, 10, 15, 20, 30].map((n) => ({ label: `${n} pings in one channel in a minute`, value: String(n), default: n === cfg.pingLimit })))));
    }
    else if (name === 'restore') {
        const list = await snaps.list(guild.id, 5).catch(() => []);
        head(`${emoji('gi_reset')}  Restore a backup`, 'Pick a backup. rival puts back the channels and roles in it that the server no longer has, with their permissions, and gives people their roles back. Nothing is deleted.');
        const opts = [];
        for (const b of list) {
            const row = await snaps.byId(guild.id, b.id).catch(() => null);
            const miss = row ? snaps.countMissing(guild, row) : { roles: 0, channels: 0 };
            opts.push({ label: `${new Date(b.createdAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`, value: String(b.id), description: `${b.channelCount} channels, ${b.roleCount} roles · puts back ${miss.channels} channels, ${miss.roles} roles` });
        }
        if (opts.length)
            rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'restorepick')).setPlaceholder('Which backup?').addOptions(opts)));
        else
            c.addTextDisplayComponents(text('-# There are no backups yet.'));
    }
    else if (name === 'confirm') {
        const row = await snaps.byId(guild.id, arg).catch(() => null);
        const miss = row ? snaps.countMissing(guild, row) : { roles: 0, channels: 0 };
        head(`${emoji('gi_reset')}  Restore this backup?`, row ? `From ${at(row.createdAt)}. rival will make **${miss.channels} channels** and **${miss.roles} roles** the server no longer has. This takes a few minutes; nothing is deleted.` : 'That backup is gone.');
        if (row && (miss.roles || miss.channels))
            rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid.build(NS, 'restoreyes', arg)).setLabel(`Put back ${miss.channels + miss.roles} things`).setStyle(ButtonStyle.Danger)));
        else if (row)
            c.addTextDisplayComponents(text('-# The server already has everything in this backup.'));
    }
    else if (name === 'exempt') {
        head(`${emoji('gi_verified')}  Exempt`, 'Members, roles and bots that are never stopped. Add the bots you trust (ticket bots and the like): other bots are treated like anyone else.');
        const menu = new MentionableSelectMenuBuilder().setCustomId(cid.build(NS, 'exempt')).setPlaceholder('Members, bots and roles').setMinValues(0).setMaxValues(25);
        const users = cfg.whitelistIds.filter((id) => !guild.roles.cache.has(id)).slice(0, 25);
        const roles = cfg.whitelistIds.filter((id) => guild.roles.cache.has(id)).slice(0, 25 - users.length);
        if (users.length)
            menu.addDefaultUsers(...users);
        if (roles.length)
            menu.addDefaultRoles(...roles);
        rows.push(new ActionRowBuilder().addComponents(menu));
    }
    else if (name === 'admins') {
        head(`${emoji('gi_crown')}  Trusted admins`, 'People who can change antinuke and are never stopped. Only the server owner can change this list. Pick only people you would trust with the server.');
        const menu = new UserSelectMenuBuilder().setCustomId(cid.build(NS, 'admins')).setPlaceholder('Trusted admins').setMinValues(0).setMaxValues(10);
        if (cfg.adminIds.length)
            menu.setDefaultUsers(...cfg.adminIds.slice(0, 10));
        rows.push(new ActionRowBuilder().addComponents(menu));
    }
    else if (name === 'log') {
        head(`${emoji('gi_bell')}  Log and ping`, 'Where reports go (empty: the moderation log; the owner always gets a DM about a nuke), and a role to ping with them.');
        const ch = new ChannelSelectMenuBuilder().setCustomId(cid.build(NS, 'logch')).setPlaceholder('Report channel').setMinValues(0).setMaxValues(1).setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
        if (cfg.logChannelId)
            ch.setDefaultChannels(cfg.logChannelId);
        const role = new RoleSelectMenuBuilder().setCustomId(cid.build(NS, 'pingrole')).setPlaceholder('Role to ping (optional)').setMinValues(0).setMaxValues(1);
        if (cfg.pingRoleId)
            role.setDefaultRoles(cfg.pingRoleId);
        rows.push(new ActionRowBuilder().addComponents(ch), new ActionRowBuilder().addComponents(role));
    }
    return card(c, [...rows, back()]);
}

/** Turning the rules on for the first time sets every rule to its normal limit. */
export async function turnOn(guildId) {
    const cfg = await configOf(guildId);
    const limits = cfg.exists && Object.keys(cfg.thresholds ?? {}).length ? { ...SETUP_LIMITS(), ...cfg.thresholds } : SETUP_LIMITS();
    await saveConfig(guildId, { enabled: true, thresholds: limits });
}

export function registerAntinukePanel(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, arg]) {
            const guild = interaction.guild;
            if (!guild)
                return undefined;
            const cfg = await configOf(guild.id);
            if (!mayConfigure(guild, cfg, interaction.user.id))
                return interaction.reply({ content: 'Only the server owner and trusted admins can change antinuke. Everyone else is who it guards against.', flags: MessageFlags.Ephemeral });
            const values = interaction.values ?? [];
            const home = (note) => overview(guild, note).then((p) => interaction.update(p));
            switch (action) {
                case 'home':
                    return home();
                case 'section': {
                    const pick = values[0];
                    if (pick === 'toggle') {
                        if (cfg.enabled)
                            await saveConfig(guild.id, { enabled: false });
                        else
                            await turnOn(guild.id);
                        return home(cfg.enabled ? 'The rules are off. The nuke shield keeps watching.' : 'The rules are on.');
                    }
                    if (pick === 'admins' && interaction.user.id !== guild.ownerId)
                        return interaction.reply({ content: 'Only the server owner can change the trusted admins.', flags: MessageFlags.Ephemeral });
                    return interaction.update(await section(guild, pick));
                }
                case 'rules': {
                    const limits = {};
                    for (const r of RULES)
                        limits[r.id] = values.includes(r.id) ? (limitOf(cfg, r.id) || r.limit) : 0;
                    await saveConfig(guild.id, { thresholds: limits, enabled: cfg.enabled || values.length > 0 });
                    return home(`${values.length} rule${values.length === 1 ? '' : 's'} on.`);
                }
                case 'limitrule':
                    return interaction.update(await section(guild, 'limits', values[0]));
                case 'limit': {
                    if (!RULE[arg])
                        return home();
                    const n = Math.max(0, Math.min(50, Number(values[0]) || 0));
                    const limits = { ...Object.fromEntries(RULES.map((r) => [r.id, limitOf(cfg, r.id)])), [arg]: n };
                    await saveConfig(guild.id, { thresholds: limits, enabled: cfg.enabled || n > 0 });
                    return home(n ? `${RULE[arg].label} trips at ${n}.` : `${RULE[arg].label} is off.`);
                }
                case 'punishment':
                    if (!PUNISHMENTS[values[0]])
                        return home();
                    await saveConfig(guild.id, { punishment: values[0] });
                    return interaction.update(await section(guild, 'punish'));
                case 'window':
                    await saveConfig(guild.id, { windowSeconds: WINDOWS.includes(Number(values[0])) ? Number(values[0]) : 30 });
                    return interaction.update(await section(guild, 'punish'));
                case 'shield':
                    await saveConfig(guild.id, { shield: !cfg.shield });
                    return interaction.update(await section(guild, 'shield'));
                case 'autorestore':
                    await saveConfig(guild.id, { autoRestore: !cfg.autoRestore });
                    return interaction.update(await section(guild, 'shield'));
                case 'pinglimit':
                    await saveConfig(guild.id, { pingLimit: Math.max(3, Math.min(50, Number(values[0]) || 10)) });
                    return interaction.update(await section(guild, 'shield'));
                case 'backup': {
                    await interaction.deferUpdate();
                    await snaps.take(guild, 'manual', { force: true });
                    return interaction.editReply(await section(guild, 'shield'));
                }
                case 'restore':
                    return interaction.update(await section(guild, 'restore'));
                case 'restorepick':
                    return interaction.update(await section(guild, 'confirm', values[0]));
                case 'restoreyes': {
                    const row = await snaps.byId(guild.id, arg).catch(() => null);
                    if (!row)
                        return home('That backup is gone.');
                    await interaction.update(await overview(guild, 'Restoring the backup. rival will say here when it is done.'));
                    void snaps.restoreMissing(guild, row).then(async (r) => {
                        const body = {
                            content: `${emoji('check2_green')} Restore done: put back **${r.channels} channels** and **${r.roles} roles**${r.members ? `, and gave ${r.members} roles back to members` : ''}.${r.failed.length ? `\n-# Could not put back: ${r.failed.slice(0, 5).join('; ')}` : ''}`,
                            allowedMentions: { parse: [] },
                        };
                        // A long restore outlives the interaction (15 minutes): then it goes to the channel, or the person.
                        await interaction.followUp(body).catch(() => interaction.channel?.send(body)).catch(() => interaction.user.send(body)).catch(() => undefined);
                    }).catch((err) => logger.warn({ err, guild: guild.id }, 'antinuke restore failed'));
                    return undefined;
                }
                case 'exempt': {
                    const ids = [...new Set(values)].slice(0, 50);
                    await saveConfig(guild.id, { whitelistIds: ids });
                    return home(ids.length ? `${ids.length} exempt.` : 'Nobody is exempt now.');
                }
                case 'admins': {
                    if (interaction.user.id !== guild.ownerId)
                        return interaction.reply({ content: 'Only the server owner can change the trusted admins.', flags: MessageFlags.Ephemeral });
                    const ids = values.filter((id) => id !== guild.ownerId).slice(0, 10);
                    await saveConfig(guild.id, { adminIds: ids });
                    return home(ids.length ? `${ids.length} trusted admin${ids.length === 1 ? '' : 's'}.` : 'Only you can change antinuke now.');
                }
                case 'logch':
                    await saveConfig(guild.id, { logChannelId: values[0] ?? null });
                    return interaction.update(await section(guild, 'log'));
                case 'pingrole':
                    await saveConfig(guild.id, { pingRoleId: values[0] ?? null });
                    return interaction.update(await section(guild, 'log'));
                default:
                    return home();
            }
        },
    });
}
