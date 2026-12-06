/**
 * `/giveaway config`: how giveaways work in this server, edited from a panel.
 *
 * The panel is one Components V2 message that everyone in the channel can see (it is not
 * hidden). It has three pages, switched with the buttons along the top:
 *
 *   Setup         how people enter (button, reaction or both), how the result is announced
 *                 (a message, a thread with the winners, or both), where, who is pinged,
 *                 the reaction emoji, default winners and length
 *   Requirements  required / blocked roles, who may host, account and server age, boosters
 *   Messages      the winner message, the "nobody entered" message and the thread name
 *
 * Anyone with Manage Server can use it; everyone else who presses a control is told so.
 * Every change is saved the moment it is made. A giveaway copies what it needs when it
 * starts, so editing the panel never changes one that is already running.
 */
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, MessageFlags,
    ModalBuilder, PermissionFlagsBits, RoleSelectMenuBuilder, SeparatorBuilder, SeparatorSpacingSize,
    StringSelectMenuBuilder, StringSelectMenuOptionBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { eq } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { parseDuration } from '../../core/command.js';
import { UsageError } from '../../core/errors.js';
import { card, humanDuration } from '../../core/branding.js';
import { emoji as icon } from '../../core/emoji.js';
import { db, schema } from '../../db/index.js';
import { normalizeDesign, normalizeForm } from './design.js';

const NS = 'gwc';
const ID = /^\d{17,20}$/;
const DAY = 86_400_000;

export const ENTRY_MODES = {
    button: { label: 'Button', icon: 'radio', hint: 'People press Enter on the giveaway' },
    reaction: { label: 'Reaction', icon: 'confetti', hint: 'People react with the emoji to enter' },
    both: { label: 'Button and reaction', icon: 'sparkle2', hint: 'Either one counts, once' },
};
export const RESULT_MODES = {
    message: { label: 'Message', icon: 'chat', hint: 'Post the winners as a message' },
    thread: { label: 'Thread', icon: 'thread', hint: 'Open a thread with the winners and the host' },
    both: { label: 'Message and thread', icon: 'bullhorn', hint: 'Both of the above' },
};
export const TOKENS = ['{winners}', '{prize}', '{host}', '{link}', '{count}'];

export const DEFAULTS = {
    entryMode: 'button',
    emoji: '🎉',
    resultMode: 'message',
    announceChannelId: null,
    pingRoleId: null,
    hostRoleIds: [],
    dmWinners: true,
    allowLeave: true,
    winners: 1,
    durationMs: DAY,
    requiredRoleIds: [],
    blockedRoleIds: [],
    minAccountAgeDays: 0,
    minJoinAgeDays: 0,
    requireBoost: false,
    winText: null,
    noEntryText: null,
    threadName: null,
};
export const DEFAULT_WIN_TEXT = '{winners} won **{prize}**!';
export const DEFAULT_NO_ENTRY_TEXT = 'Nobody entered **{prize}**.';
export const DEFAULT_THREAD_NAME = '{prize} winners';
export const LIMITS = { minDuration: 30_000, maxDuration: 60 * DAY, maxWinners: 50, maxRoles: 5, maxDays: 3650 };

/* --------------------------------------------------------------- the values */

const ids = (list, max = LIMITS.maxRoles) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((x) => ID.test(x)))].slice(0, max);
const int = (value, fallback, min, max) => {
    const n = Number.parseInt(value, 10);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const oneOf = (value, allowed, fallback) => (Object.hasOwn(allowed, value) ? value : fallback);
const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

/** Anything stored (or typed) in, a complete, safe settings object out. */
export function normalizeSettings(raw = {}) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
        entryMode: oneOf(r.entryMode, ENTRY_MODES, DEFAULTS.entryMode),
        emoji: parseEmoji(r.emoji) ?? DEFAULTS.emoji,
        resultMode: oneOf(r.resultMode, RESULT_MODES, DEFAULTS.resultMode),
        announceChannelId: ID.test(r.announceChannelId ?? '') ? r.announceChannelId : null,
        pingRoleId: ID.test(r.pingRoleId ?? '') ? r.pingRoleId : null,
        hostRoleIds: ids(r.hostRoleIds),
        dmWinners: Boolean(r.dmWinners ?? DEFAULTS.dmWinners),
        allowLeave: Boolean(r.allowLeave ?? DEFAULTS.allowLeave),
        winners: int(r.winners, DEFAULTS.winners, 1, LIMITS.maxWinners),
        durationMs: int(r.durationMs, DEFAULTS.durationMs, LIMITS.minDuration, LIMITS.maxDuration),
        requiredRoleIds: ids(r.requiredRoleIds),
        blockedRoleIds: ids(r.blockedRoleIds),
        minAccountAgeDays: int(r.minAccountAgeDays, 0, 0, LIMITS.maxDays),
        minJoinAgeDays: int(r.minJoinAgeDays, 0, 0, LIMITS.maxDays),
        requireBoost: Boolean(r.requireBoost),
        winText: text(r.winText, 500),
        noEntryText: text(r.noEntryText, 500),
        threadName: text(r.threadName, 90),
        // The message design and the winner form, set on the dashboard (./design.js). null = bounty's own card, no form.
        design: normalizeDesign(r.design),
        form: normalizeForm(r.form),
    };
}

/**
 * A reaction emoji: a plain emoji, or a server emoji written `<:name:id>`. Returns the form
 * that is stored, or null if it is neither.
 */
export function parseEmoji(input) {
    const s = String(input ?? '').trim();
    if (!s)
        return null;
    const custom = s.match(/^<(a?):(\w{2,32}):(\d{17,20})>$/);
    if (custom)
        return `<${custom[1]}:${custom[2]}:${custom[3]}>`;
    if (s.length <= 16 && /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[0-9#*]️?⃣)/u.test(s))
        return s;
    return null;
}

/** What two spellings of the same emoji share, so a reaction can be matched to the setting. */
export const emojiKey = (stored) => {
    const custom = String(stored ?? '').match(/^<a?:\w+:(\d+)>$/);
    return custom ? custom[1] : String(stored ?? '').replace(/️/g, '');
};
export const reactionKey = (emoji) => (emoji.id ?? String(emoji.name ?? '').replace(/️/g, ''));
/** The form `message.react()` takes. */
export const reactable = (stored) => String(stored).replace(/^<(a?:\w+:\d+)>$/, '$1');

/** `{winners}` and friends, filled in. Unknown braces are left alone. */
export const fill = (template, vars) => String(template).replace(/\{(winners|prize|host|link|count)\}/g, (_, k) => String(vars[k] ?? ''));

/* ------------------------------------------------------------------ storage */

export async function getSettings(guildId) {
    const [row] = await db.select().from(schema.giveawaySettings).where(eq(schema.giveawaySettings.guildId, guildId)).limit(1);
    return normalizeSettings(row?.config);
}

export async function saveSettings(guildId, patch) {
    const next = normalizeSettings({ ...(await getSettings(guildId)), ...patch });
    await db.insert(schema.giveawaySettings).values({ guildId, config: next })
        .onConflictDoUpdate({ target: schema.giveawaySettings.guildId, set: { config: next, updatedAt: new Date() } });
    return next;
}

const resetSettings = (guildId) => db.delete(schema.giveawaySettings).where(eq(schema.giveawaySettings.guildId, guildId));

/** The bits of the settings a giveaway keeps once it has started. */
export const snapshot = (s) => ({
    allowLeave: s.allowLeave, dmWinners: s.dmWinners, announceChannelId: s.announceChannelId,
    pingRoleId: s.pingRoleId, winText: s.winText, noEntryText: s.noEntryText, threadName: s.threadName,
    ...(s.design ? { design: s.design } : {}), ...(s.form ? { form: s.form } : {}),
});
/** The entry gates, in the shape a giveaway's `requirements` column has. */
export const requirementsFrom = (s) => ({
    ...(s.requiredRoleIds.length ? { requiredRoleIds: s.requiredRoleIds } : {}),
    ...(s.blockedRoleIds.length ? { blockedRoleIds: s.blockedRoleIds } : {}),
    ...(s.minAccountAgeDays ? { minAccountAgeDays: s.minAccountAgeDays } : {}),
    ...(s.minJoinAgeDays ? { minJoinAgeDays: s.minJoinAgeDays } : {}),
    ...(s.requireBoost ? { requireBoost: true } : {}),
});

/** Manage Server, or one of the roles the panel names as hosts. */
export const canHost = (member, s) => Boolean(member?.permissions?.has(PermissionFlagsBits.ManageGuild))
    || s.hostRoleIds.some((id) => member?.roles?.cache?.has(id));

/* ---------------------------------------------------------------- the panel */

const PAGES = {
    setup: { label: 'Setup', icon: 'settings' },
    requirements: { label: 'Requirements', icon: 'lock' },
    messages: { label: 'Messages', icon: 'chat' },
};
const mention = (idList) => idList.map((i) => `<@&${i}>`).join(' ');
const onOff = (v) => (v ? '**On**' : '**Off**');
const days = (n) => (n ? `**${n}** day${n === 1 ? '' : 's'}` : '**none**');

function sampleVars(guildName) {
    return { winners: '<@123456789012345678>', prize: 'Nitro Classic', host: '<@234567890123456789>', link: `https://discord.com/channels/0/0/0`, count: 42, guild: guildName };
}

function pageText(page, s, guildId) {
    if (page === 'setup') {
        return [
            `**Entry:** ${icon(ENTRY_MODES[s.entryMode].icon)} ${ENTRY_MODES[s.entryMode].label}${s.entryMode === 'button' ? '' : ` · react with ${s.emoji}`}`,
            `**Results:** ${icon(RESULT_MODES[s.resultMode].icon)} ${RESULT_MODES[s.resultMode].label}${s.announceChannelId ? ` in <#${s.announceChannelId}>` : ' in the giveaway’s own channel'}`,
            `**Ping on start:** ${s.pingRoleId ? `<@&${s.pingRoleId}>` : '**nobody**'}`,
            `**Defaults:** **${s.winners}** winner${s.winners === 1 ? '' : 's'} · **${humanDuration(s.durationMs)}**`,
            `**Leaving:** ${onOff(s.allowLeave)} (press Enter again to leave) · **DM winners:** ${onOff(s.dmWinners)}`,
        ].join('\n');
    }
    if (page === 'requirements') {
        return [
            `**Required roles:** ${s.requiredRoleIds.length ? `${mention(s.requiredRoleIds)} (any one)` : '**none**'}`,
            `**Blocked roles:** ${s.blockedRoleIds.length ? mention(s.blockedRoleIds) : '**none**'}`,
            `**Account age:** ${days(s.minAccountAgeDays)} · **Time in server:** ${days(s.minJoinAgeDays)}`,
            `**Boosters only:** ${onOff(s.requireBoost)}`,
            `**Who can host:** Manage Server${s.hostRoleIds.length ? ` and ${mention(s.hostRoleIds)}` : ' only'}`,
        ].join('\n');
    }
    const vars = sampleVars();
    return [
        `**Winner message**\n> ${fill(s.winText ?? DEFAULT_WIN_TEXT, vars)}`,
        `**Nobody entered**\n> ${fill(s.noEntryText ?? DEFAULT_NO_ENTRY_TEXT, vars)}`,
        `**Thread name**\n> ${fill(s.threadName ?? DEFAULT_THREAD_NAME, vars).slice(0, 100)}`,
        `-# You can use ${TOKENS.map((t) => `\`${t}\``).join(' ')}`,
        // The full card design and the winner form are bigger than a panel, so they live on the dashboard.
        `**Giveaway card and winner form:** ${s.design ? 'custom card' : 'rival’s card'} · ${s.form ? `winner form with **${s.form.questions.length}** question${s.form.questions.length === 1 ? '' : 's'}` : 'no winner form'}\n-# Design both on the dashboard: ${dashboardLink(guildId)}`,
    ].join('\n\n');
}

const dashboardLink = (guildId) => `${(process.env.PUBLIC_URL || 'https://rival.cx').replace(/\/+$/, '')}/dashboard/${guildId}/giveaways`;

const option = (label, value, { description, emoji, selected } = {}) => {
    const o = new StringSelectMenuOptionBuilder().setLabel(label.slice(0, 100)).setValue(value);
    if (description)
        o.setDescription(description.slice(0, 100));
    if (emoji)
        o.setEmoji(icon(emoji));
    if (selected)
        o.setDefault(true);
    return o;
};
const row = (...components) => new ActionRowBuilder().addComponents(...components);
const button = (page, action, label, emoji, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder()
    .setCustomId(cid.build(NS, action, page)).setLabel(label).setEmoji(icon(emoji)).setStyle(style).setDisabled(disabled);
const toggle = (page, action, label, on) => button(page, action, `${label}: ${on ? 'On' : 'Off'}`, on ? 'check2' : 'cross2', on ? ButtonStyle.Success : ButtonStyle.Secondary);

/** The panel for one page, as a message body (Components V2, not hidden). */
export function buildSettingsPanel(guild, page, s) {
    page = PAGES[page] ? page : 'setup';
    const known = (list) => list.filter((i) => guild.roles.cache.has(i));
    const roleSelect = (action, placeholder, selected, max) => {
        const menu = new RoleSelectMenuBuilder().setCustomId(cid.build(NS, action, page)).setPlaceholder(placeholder)
            .setMinValues(0).setMaxValues(max);
        const defaults = known(selected);
        if (defaults.length)
            menu.setDefaultRoles(...defaults);
        return row(menu);
    };

    const built = card({
        sections: [
            `## ${icon('gift')}  Giveaway settings\n-# ${PAGES[page].label} · changes save as you make them`,
            pageText(page, s, guild.id),
        ],
    });
    const container = built.components[0];
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));

    container.addActionRowComponents(row(
        ...Object.entries(PAGES).map(([key, p]) => button(key, 'page', p.label, p.icon, ButtonStyle.Secondary, key === page)),
        button(page, 'reset', 'Reset', 'reset', ButtonStyle.Danger),
    ));

    if (page === 'setup') {
        const channelMenu = new ChannelSelectMenuBuilder().setCustomId(cid.build(NS, 'channel', page))
            .setPlaceholder('Post results in… (empty = the giveaway’s channel)').setMinValues(0).setMaxValues(1)
            .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
        if (s.announceChannelId && guild.channels.cache.has(s.announceChannelId))
            channelMenu.setDefaultChannels(s.announceChannelId);
        container.addActionRowComponents(
            row(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'entry', page)).setPlaceholder('How people enter')
                .addOptions(Object.entries(ENTRY_MODES).map(([key, m]) => option(`Entry: ${m.label}`, key, { description: m.hint, emoji: m.icon, selected: key === s.entryMode })))),
            row(new StringSelectMenuBuilder().setCustomId(cid.build(NS, 'result', page)).setPlaceholder('How the result is announced')
                .addOptions(Object.entries(RESULT_MODES).map(([key, m]) => option(`Result: ${m.label}`, key, { description: m.hint, emoji: m.icon, selected: key === s.resultMode })))),
            row(channelMenu),
            roleSelect('ping', 'Ping a role when a giveaway starts…', s.pingRoleId ? [s.pingRoleId] : [], 1),
            row(
                button(page, 'emoji', `Emoji: ${s.emoji.startsWith('<') ? 'custom' : s.emoji}`, 'smile'),
                button(page, 'defaults', 'Winners & time', 'trophy'),
                toggle(page, 'leave', 'Leaving', s.allowLeave),
                toggle(page, 'dm', 'DM winners', s.dmWinners),
            ),
        );
    }
    else if (page === 'requirements') {
        container.addActionRowComponents(
            roleSelect('required', 'Required roles (any one)…', s.requiredRoleIds, LIMITS.maxRoles),
            roleSelect('blocked', 'Blocked roles…', s.blockedRoleIds, LIMITS.maxRoles),
            roleSelect('hosts', 'Roles that can host (besides Manage Server)…', s.hostRoleIds, LIMITS.maxRoles),
            row(
                button(page, 'ages', 'Account & server age', 'calendar'),
                toggle(page, 'boost', 'Boosters only', s.requireBoost),
            ),
        );
    }
    else {
        container.addActionRowComponents(row(
            button(page, 'win', 'Winner message', 'trophy'),
            button(page, 'none', 'Nobody entered', 'shrug'),
            button(page, 'thread', 'Thread name', 'thread'),
        ));
    }
    return { components: built.components, flags: MessageFlags.IsComponentsV2 };
}

/** `/giveaway config`: the first message. Public, nothing here is hidden. */
export async function openSettingsPanel(ctx) {
    if (!ctx.guild)
        throw new UsageError('Giveaway settings belong to a server.');
    return ctx.send(buildSettingsPanel(ctx.guild, 'setup', await getSettings(ctx.guild.id)));
}

/* ---------------------------------------------------------------- the modals */

const input = (id, label, { value, placeholder, max = 100, min = 0, paragraph = false, required = false } = {}) => {
    const t = new TextInputBuilder().setCustomId(id).setLabel(label.slice(0, 45))
        .setStyle(paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(required).setMaxLength(max);
    if (min)
        t.setMinLength(min);
    if (placeholder)
        t.setPlaceholder(placeholder.slice(0, 100));
    if (value)
        t.setValue(String(value).slice(0, max));
    return row(t);
};
const modal = (action, page, title, ...inputs) => new ModalBuilder().setCustomId(cid.build(NS, action, page)).setTitle(title.slice(0, 45)).addComponents(...inputs);

function modalFor(action, page, s) {
    switch (action) {
        case 'emoji':
            return modal('m_emoji', page, 'Reaction emoji', input('emoji', 'Emoji', { value: s.emoji, placeholder: '🎉 or a server emoji', max: 64, required: true }));
        case 'defaults':
            return modal('m_defaults', page, 'Winners and time',
                input('winners', `Winners (1-${LIMITS.maxWinners})`, { value: s.winners, max: 2, required: true }),
                input('duration', 'How long (like 24h, 3d, 90m)', { value: humanDuration(s.durationMs).replace(/\s/g, ''), max: 20, required: true }));
        case 'ages':
            return modal('m_ages', page, 'Age requirements',
                input('account', 'Account at least this many days old', { value: s.minAccountAgeDays || '', placeholder: '0 = no limit', max: 4 }),
                input('join', 'In the server at least this many days', { value: s.minJoinAgeDays || '', placeholder: '0 = no limit', max: 4 }));
        case 'win':
            return modal('m_win', page, 'Winner message', input('text', `Use ${TOKENS.join(' ')}`, { value: s.winText ?? '', placeholder: DEFAULT_WIN_TEXT, max: 500, paragraph: true }));
        case 'none':
            return modal('m_none', page, 'Nobody entered', input('text', `Use ${TOKENS.join(' ')}`, { value: s.noEntryText ?? '', placeholder: DEFAULT_NO_ENTRY_TEXT, max: 500, paragraph: true }));
        case 'thread':
            return modal('m_thread', page, 'Thread name', input('text', 'Use {prize} {count}', { value: s.threadName ?? '', placeholder: DEFAULT_THREAD_NAME, max: 90 }));
        default:
            return null;
    }
}

/** What a submitted modal changes, or a sentence saying why it cannot. */
function patchFromModal(action, get) {
    const days = (raw) => {
        const v = String(raw ?? '').trim();
        if (!v)
            return 0;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n > LIMITS.maxDays)
            throw new UsageError(`Days has to be a whole number from 0 to ${LIMITS.maxDays}.`);
        return n;
    };
    switch (action) {
        case 'm_emoji': {
            const emoji = parseEmoji(get('emoji'));
            if (!emoji)
                throw new UsageError('That is not an emoji I can react with.', 'Use a normal emoji, or a server emoji pasted like `<:name:123456789012345678>`.');
            return { emoji };
        }
        case 'm_defaults': {
            const winners = Number(String(get('winners')).trim());
            if (!Number.isInteger(winners) || winners < 1 || winners > LIMITS.maxWinners)
                throw new UsageError(`Winners has to be between 1 and ${LIMITS.maxWinners}.`);
            const durationMs = parseDuration(String(get('duration')).trim());
            if (!durationMs || durationMs < LIMITS.minDuration || durationMs > LIMITS.maxDuration)
                throw new UsageError('Give a length between 30 seconds and 60 days, like `24h` or `3d`.');
            return { winners, durationMs };
        }
        case 'm_ages':
            return { minAccountAgeDays: days(get('account')), minJoinAgeDays: days(get('join')) };
        case 'm_win':
            return { winText: get('text') };
        case 'm_none':
            return { noEntryText: get('text') };
        case 'm_thread':
            return { threadName: get('text') };
        default:
            return null;
    }
}

/* --------------------------------------------------------------- the handler */

const ephemeral = (interaction, content) => (interaction.deferred || interaction.replied
    ? interaction.followUp({ content, flags: MessageFlags.Ephemeral })
    : interaction.reply({ content, flags: MessageFlags.Ephemeral }));

export function registerGiveawayConfig(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, page = 'setup']) {
            if (!interaction.guild)
                return;
            // Everyone can see the panel; only people who manage the server can use it.
            const allowed = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
            if (!allowed) {
                await ephemeral(interaction, 'You need **Manage Server** to change giveaway settings.');
                return;
            }
            const guildId = interaction.guild.id;
            const show = async (to = page) => interaction.editReply(buildSettingsPanel(interaction.guild, to, await getSettings(guildId)));

            if (interaction.isModalSubmit()) {
                await interaction.deferUpdate();
                try {
                    const patch = patchFromModal(action, (k) => interaction.fields.getTextInputValue(k));
                    if (patch)
                        await saveSettings(guildId, patch);
                }
                catch (err) {
                    if (err instanceof UsageError) {
                        await ephemeral(interaction, `${err.message}${err.hint ? `\n-# ${err.hint}` : ''}`);
                        return;
                    }
                    throw err;
                }
                await show();
                return;
            }

            if (interaction.isButton()) {
                const current = await getSettings(guildId);
                const form = modalFor(action, page, current);
                if (form) {
                    await interaction.showModal(form);
                    return;
                }
                await interaction.deferUpdate();
                if (action === 'page') {
                    await show(page);
                    return;
                }
                if (action === 'reset')
                    await resetSettings(guildId);
                else if (action === 'leave')
                    await saveSettings(guildId, { allowLeave: !current.allowLeave });
                else if (action === 'dm')
                    await saveSettings(guildId, { dmWinners: !current.dmWinners });
                else if (action === 'boost')
                    await saveSettings(guildId, { requireBoost: !current.requireBoost });
                await show();
                return;
            }

            // Select menus (string, channel and role).
            await interaction.deferUpdate();
            const values = interaction.values ?? [];
            const everyone = interaction.guild.id;
            const roles = values.filter((v) => v !== everyone);
            switch (action) {
                case 'entry': await saveSettings(guildId, { entryMode: values[0] }); break;
                case 'result': await saveSettings(guildId, { resultMode: values[0] }); break;
                case 'channel': await saveSettings(guildId, { announceChannelId: values[0] ?? null }); break;
                case 'ping': await saveSettings(guildId, { pingRoleId: roles[0] ?? null }); break;
                case 'required': await saveSettings(guildId, { requiredRoleIds: roles }); break;
                case 'blocked': await saveSettings(guildId, { blockedRoleIds: roles }); break;
                case 'hosts': await saveSettings(guildId, { hostRoleIds: roles }); break;
                default: return;
            }
            await show();
        },
    });
}
