/**
 * Personal settings: `/settings`.
 *
 * Per-user preferences that follow someone into every server: private replies, media consent, whether
 * other people can see the name and avatar history bounty keeps for them, their embed colour, their
 * timezone, their Last.fm account and their AI model. Everything can be changed from the one panel.
 *
 * The panel matches the newer ones (VoiceMaster config, the generators' Customize panel): one container
 * with no side colour, grey buttons with white icons, and a short note line that says what just changed.
 * Only the person who opened it can use it; on slash it is only shown to them.
 *
 * Media consent matters most here. The generators put words in someone's mouth using their real name
 * and avatar, so anyone has to be able to opt out of being a target, and it has to be their choice,
 * not a server admin's.
 */
import { usageCommand } from '../usage.js';
import { addShortcuts } from '../../../core/registry.js';
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, ModalBuilder, SectionBuilder,
    SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, TextInputBuilder, TextInputStyle, ThumbnailBuilder,
} from 'discord.js';
import { eq } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { readCommandOptions } from '../../../core/options.js';
import { BountyError, UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import { forget, key } from '../../../core/cache.js';
import { premiumOff, userPremium } from '../../../core/premium.js';
import { logger } from '../../../core/logger.js';
import { db, invalidateUser, schema } from '../../../db/index.js';
import { buildPanel as aiPanel, prefsOf as aiPrefsOf } from '../../ai/models.js';
import { lastfmUserExists } from '../../lastfm/commands/lastfm.js';

const NS = 'settings';
const SITE = 'https://rival.cx';

/* ---------------------------------------------------------------- storage */

async function load(userId) {
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
    return {
        embedColor: row?.embedColor ?? null,
        ghostMode: row?.ghostMode ?? false,
        mediaConsent: row?.mediaConsent ?? true,
        historyOptOut: row?.historyOptOut ?? false,
        lastfmUsername: row?.lastfmUsername ?? null,
        timezone: row?.timezone ?? null,
    };
}

async function save(userId, patch) {
    await db.insert(schema.users).values({ id: userId, ...patch })
        .onConflictDoUpdate({ target: schema.users.id, set: patch });
    await invalidateUser(userId);
}

/** Deletes every name, avatar and banner bounty recorded for a person. Returns how many went. */
async function clearHistory(userId) {
    const names = await db.delete(schema.nameHistory).where(eq(schema.nameHistory.userId, userId)).returning({ id: schema.nameHistory.id });
    const assets = await db.delete(schema.assetHistory).where(eq(schema.assetHistory.userId, userId)).returning({ id: schema.assetHistory.id });
    await forget(key.names(userId), key.avatarHistory(userId), key.bannerHistory(userId));
    return names.length + assets.length;
}

async function historyCount(userId) {
    const [names, assets] = await Promise.all([
        db.select({ id: schema.nameHistory.id }).from(schema.nameHistory).where(eq(schema.nameHistory.userId, userId)).limit(500),
        db.select({ id: schema.assetHistory.id }).from(schema.assetHistory).where(eq(schema.assetHistory.userId, userId)).limit(500),
    ]);
    return names.length + assets.length;
}

/** "tokyo", "new york", "Europe/London" → the runtime's own zone name, or null. */
export function findZone(query) {
    const zones = Intl.supportedValuesOf?.('timeZone') ?? [];
    const needle = query.trim().toLowerCase().replace(/\s+/g, '_');
    if (!needle)
        return null;
    if (['utc', 'gmt', 'z'].includes(needle))
        return 'UTC';
    return zones.find((z) => z.toLowerCase() === needle)
        ?? zones.find((z) => z.toLowerCase().endsWith(`/${needle}`))
        ?? zones.find((z) => z.toLowerCase().includes(needle))
        ?? null;
}

const localTime = (zone) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', weekday: 'short' }).format(new Date());

/** "#5b2e9d", "5B2E9D" → "5B2E9D"; "", "reset" → null; anything else throws. */
function hexOf(raw) {
    const v = String(raw ?? '').trim().replace(/^#/, '');
    if (!v || ['reset', 'none', 'default', 'off'].includes(v.toLowerCase()))
        return null;
    if (!/^[0-9a-f]{6}$/i.test(v))
        throw new UsageError('Colours look like `#B5BAC1`.', 'Leave it empty to go back to the server colour.');
    return v.toUpperCase();
}

/* ------------------------------------------------------------------ panel */

const on = (v) => (v ? '**On**' : '**Off**');
const sep = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const text = (lines) => new TextDisplayBuilder().setContent(lines.filter((l) => l !== null && l !== undefined).join('\n'));
const row = (...items) => new ActionRowBuilder().addComponents(...items);

/** A grey button with a white icon. `arg` rides along after the owner id. */
const button = (owner, action, label, icon, { disabled = false, arg } = {}) => new ButtonBuilder()
    .setCustomId(arg === undefined ? cid.build(NS, action, owner) : cid.build(NS, action, owner, arg))
    .setLabel(label).setEmoji(emoji(icon)).setStyle(ButtonStyle.Secondary).setDisabled(disabled);
const link = (url, label, icon) => new ButtonBuilder().setURL(url).setLabel(label).setEmoji(emoji(icon)).setStyle(ButtonStyle.Link);

/**
 * The whole panel. `extra` is what the panel only knows when asked (premium, AI model), `note` is the line
 * at the bottom that says what just changed, and `confirm` swaps Clear history for a confirm button.
 */
function panel(user, s, extra, { note = '', confirm = null } = {}) {
    const owner = user.id;
    const premium = extra.premium;
    const ai = extra.ai;
    const avatar = user.displayAvatarURL?.({ extension: 'png', size: 128 }) ?? null;

    const head = text([
        `### ${emoji('gi_settings')}  Settings`,
        `-# ${user.globalName ?? user.username}'s settings, in every server rival is in. Changes save straight away.`,
    ]);
    const container = new ContainerBuilder();
    if (avatar)
        container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(head).setThumbnailAccessory(new ThumbnailBuilder().setURL(avatar)));
    else
        container.addTextDisplayComponents(head);

    // Compact (hesis, 2026-11-22: the old panel explained every setting on its own lines and was huge).
    // Every setting is still here, each on one short line, with two rows of buttons.
    const aiLine = ai === null ? 'not set up'
        : ai.model || ai.imageModel ? [ai.model ? `\`${ai.model}\`` : null, ai.imageModel ? `images \`${ai.imageModel}\`` : null].filter(Boolean).join(', ')
            : 'default';
    const premiumLine = premium.admin ? 'active (bot admin)'
        : premium.active ? `active${premium.until ? ` until <t:${Math.floor(premium.until / 1000)}:D>` : ''}`
            : 'not active';
    container.addSeparatorComponents(sep()).addTextDisplayComponents(text([
        `**Private replies** ${on(s.ghostMode)} · **Media consent** ${on(s.mediaConsent)} · **History** ${s.historyOptOut ? '**Hidden**' : '**Visible**'}`,
        `**Colour** ${s.embedColor ? `\`#${s.embedColor}\`` : 'server default'} · **Timezone** ${s.timezone ? `\`${s.timezone}\` (${localTime(s.timezone)})` : 'UTC'}`,
        `**Last.fm** ${s.lastfmUsername ? `\`${s.lastfmUsername}\`` : 'not linked'} · **AI** ${aiLine}${premiumOff() ? '' : ` · **Premium** ${premiumLine}`}`,
        '-# Media consent lets others put you in generated pictures. History is the past names and avatars others can look up.',
    ])).addActionRowComponents(row(
        button(owner, 'ghost', s.ghostMode ? 'Private: on' : 'Private: off', 'gi_privacy'),
        button(owner, 'media', s.mediaConsent ? 'Media: on' : 'Media: off', 'gi_image'),
        button(owner, 'history', s.historyOptOut ? 'History: hidden' : 'History: visible', s.historyOptOut ? 'gi_eye_off' : 'gi_view'),
        confirm === null
            ? button(owner, 'clear', 'Clear history', 'gi_trash')
            : button(owner, 'clearyes', confirm ? `Delete ${confirm}` : 'Nothing to clear', 'gi_trash', { disabled: !confirm }),
    )).addActionRowComponents(row(
        button(owner, 'colour', 'Colour', 'gi_palette'),
        button(owner, 'zone', 'Timezone', 'gi_globe'),
        button(owner, 'lastfm', 'Last.fm', 'gi_lastfm'),
        button(owner, 'ai', 'AI model', 'gi_robot', { disabled: ai === null }),
        ...(premiumOff() ? [] : [link(`${SITE}/premium`, 'Premium', 'gi_crown')]),
    ));
    if (note)
        container.addTextDisplayComponents(text([note]));
    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** Premium and AI model, read only when the panel is drawn. Neither may stop the panel opening. */
async function extrasFor(userId) {
    const [premium, ai] = await Promise.all([
        userPremium(userId).catch(() => ({ active: false })),
        process.env.AI_API_KEY ? aiPrefsOf(userId).catch(() => ({ model: null, imageModel: null })) : null,
    ]);
    return { premium, ai };
}

/* ----------------------------------------------------------------- modals */

const input = (id, label, value, { max = 100, placeholder = '' } = {}) => new ActionRowBuilder().addComponents(new TextInputBuilder()
    .setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(max)
    .setValue(String(value ?? '').slice(0, max)).setPlaceholder(placeholder));

const MODALS = {
    colour: (s) => ['Embed colour', input('value', 'Hex colour (empty: server default)', s.embedColor ? `#${s.embedColor}` : '', { max: 7, placeholder: '#B5BAC1' })],
    zone: (s) => ['Timezone', input('value', 'City or zone (empty: not set)', s.timezone ?? '', { max: 48, placeholder: 'London, or America/New_York' })],
    lastfm: (s) => ['Last.fm', input('value', 'Last.fm username (empty: unlink)', s.lastfmUsername ?? '', { max: 64, placeholder: 'your Last.fm username' })],
};

/* ---------------------------------------------------------------- actions */

/** One change from the panel. Returns `{ patch, note, confirm }`; throws UsageError for bad input. */
async function apply(action, s, interaction) {
    const value = () => interaction.fields.getTextInputValue('value').trim();
    switch (action) {
        case 'ghost':
            return { patch: { ghostMode: !s.ghostMode }, note: !s.ghostMode
                ? `${emoji('gi_privacy')} Private replies are on. Only you will see rival's answers to your slash commands.`
                : `${emoji('gi_privacy')} Private replies are off. Your slash commands answer in the open again.` };
        case 'media':
            return { patch: { mediaConsent: !s.mediaConsent }, note: !s.mediaConsent
                ? `${emoji('gi_image')} Media consent is on. Other people can use you in generated pictures again.`
                : `${emoji('gi_image')} Media consent is off. Nobody else can put you in a generated picture now.` };
        case 'history':
            return { patch: { historyOptOut: !s.historyOptOut }, note: !s.historyOptOut
                ? `${emoji('gi_eye_off')} Your name & avatar history is hidden. Only you can look it up now.`
                : `${emoji('gi_view')} Your name & avatar history is visible to other people again.` };
        case 'clear': {
            const count = await historyCount(interaction.user.id);
            return { confirm: count, note: count
                ? `${emoji('gi_trash')} This deletes **${count}** recorded name${count === 1 ? '' : 's'}, avatar${count === 1 ? '' : 's'} and banner${count === 1 ? '' : 's'} for good. Press **Delete ${count}** to go ahead.`
                : `${emoji('gi_trash')} rival has nothing recorded for you, so there is nothing to clear.` };
        }
        case 'clearyes': {
            const gone = await clearHistory(interaction.user.id);
            return { note: `${emoji('gi_trash')} Deleted ${gone} recorded entr${gone === 1 ? 'y' : 'ies'}.` };
        }
        case 'resetlook':
            return { patch: { embedColor: null, timezone: null }, note: `${emoji('gi_reset')} Back to the server colour, and times are read as UTC.` };
        case 'colour': {
            const hex = hexOf(value());
            return { patch: { embedColor: hex }, note: hex ? `${emoji('gi_palette')} Your replies now use \`#${hex}\`.` : `${emoji('gi_palette')} Back to the server colour.` };
        }
        case 'zone': {
            const raw = value();
            if (!raw || ['reset', 'none', 'clear', 'off'].includes(raw.toLowerCase()))
                return { patch: { timezone: null }, note: `${emoji('gi_globe')} Timezone cleared. Times you type are read as UTC.` };
            const zone = findZone(raw);
            if (!zone)
                throw new UsageError(`No timezone matching \`${raw.slice(0, 40).replace(/`/g, "'")}\`.`, 'Try the nearest big city, or a zone like `Europe/Paris`.');
            return { patch: { timezone: zone }, note: `${emoji('gi_globe')} Your timezone is \`${zone}\` (${localTime(zone)} there now).` };
        }
        case 'lastfm': {
            const name = value();
            if (!name)
                return { patch: { lastfmUsername: null }, note: `${emoji('gi_lastfm')} Last.fm unlinked.` };
            if (!/^[A-Za-z][\w-]{1,14}$/.test(name))
                throw new UsageError('That is not a Last.fm username.', 'They are 2 to 15 letters, numbers, - or _, starting with a letter.');
            // Checked against Last.fm first, so a typo fails here and not on the next `fm`.
            await lastfmUserExists(name);
            return { patch: { lastfmUsername: name }, note: `${emoji('gi_lastfm')} Linked to **${name}**. Try \`/lastfm nowplaying\`.` };
        }
        default:
            return { note: '' };
    }
}

export function registerSettings(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, owner]) {
            // Panels from before the update had no owner in the id: just ask for a fresh one.
            if (!owner || !/^\d+$/.test(owner)) {
                return interaction.reply({ content: 'This settings panel is out of date. Run `/settings` again.', flags: MessageFlags.Ephemeral });
            }
            if (interaction.user.id !== owner) {
                return interaction.reply({ content: 'These are someone else\'s settings. Run `/settings` to change your own.', flags: MessageFlags.Ephemeral });
            }
            const userId = interaction.user.id;
            const s = await load(userId);

            // Buttons that open a form, or another panel, answer first.
            if (MODALS[action] && !interaction.isModalSubmit()) {
                const [title, field] = MODALS[action](s);
                return interaction.showModal(new ModalBuilder().setCustomId(cid.build(NS, action, owner)).setTitle(title).addComponents(field));
            }
            if (action === 'ai') {
                const prefs = await aiPrefsOf(userId).catch(() => ({ model: null, imageModel: null }));
                return interaction.reply({ ...aiPanel(interaction.user, 0, prefs), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
            }

            await interaction.deferUpdate();
            let result;
            try {
                result = await apply(action, s, interaction);
            }
            catch (err) {
                if (!(err instanceof BountyError))
                    logger.warn({ err, action }, 'settings change failed');
                const hint = err?.hint ? ` ${err.hint}` : '';
                result = { note: `${emoji('cross2')} ${err?.message ?? 'That did not work.'}${hint}` };
            }
            if (result.patch)
                await save(userId, result.patch);
            const next = { ...s, ...(result.patch ?? {}) };
            await interaction.editReply(panel(interaction.user, next, await extrasFor(userId), { note: result.note, confirm: result.confirm ?? null }));
        },
    });
}

/* ---------------------------------------------------------------- command */

/** `on`, `off`, or nothing (flip). */
function switchOf(raw, current) {
    const v = String(raw ?? '').toLowerCase();
    if (!v)
        return !current;
    if (['on', 'yes', 'true', 'enable', 'allow'].includes(v))
        return true;
    if (['off', 'no', 'false', 'disable', 'deny', 'revoke'].includes(v))
        return false;
    throw new UsageError('Say `on` or `off`.');
}

const SWITCH_CHOICES = [{ name: 'On', value: 'on' }, { name: 'Off', value: 'off' }];
const SWITCH_OPTIONS = [{ name: 'to', description: 'On or off (leave empty to flip it)', choices: SWITCH_CHOICES, primary: true }];
const HISTORY_OPTIONS = [{
    name: 'action', description: 'Show it, hide it from other people, or delete it', required: true, primary: true,
    choices: [{ name: 'Hide from other people', value: 'hide' }, { name: 'Show to other people', value: 'show' }, { name: 'Delete it all', value: 'clear' }],
}];

export const settings = defineCommand({
    name: 'settings',
    aliases: ['preferences', 'prefs'],
    module: 'Utility',
    dmSafe: true,
    description: 'Your personal rival settings and usage: privacy, media consent, colour, timezone and more',
    execute: async (ctx) => {
        const [s, extra] = await Promise.all([load(ctx.author.id), extrasFor(ctx.author.id)]);
        const body = panel(ctx.author, s, extra);
        // Personal: on slash only you see it, whatever Private replies is set to.
        if (ctx.isSlash)
            body.flags = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;
        return ctx.send(body);
    },
    subcommands: {
        usage: usageCommand,
        consent: {
            name: 'consent', aliases: ['media', 'mediaconsent'], module: 'Utility', dmSafe: true,
            description: 'Let others put you in generated pictures (on or off)',
            usage: 'settings consent [on|off]',
            slashOptions: SWITCH_OPTIONS,
            execute: async (ctx) => {
                const [s, o] = await Promise.all([load(ctx.author.id), readCommandOptions(ctx, SWITCH_OPTIONS)]);
                const mediaConsent = switchOf(o.to, s.mediaConsent);
                await save(ctx.author.id, { mediaConsent });
                return ctx.ok(mediaConsent ? 'Media consent is on. Other people can use you in generated pictures.' : 'Media consent is off. Nobody else can put you in a generated picture.');
            },
        },
        private: {
            name: 'private', aliases: ['ghost', 'privatereplies'], module: 'Utility', dmSafe: true,
            description: 'Only you see rival\'s answers to your slash commands (on or off)',
            usage: 'settings private [on|off]',
            slashOptions: SWITCH_OPTIONS,
            execute: async (ctx) => {
                const [s, o] = await Promise.all([load(ctx.author.id), readCommandOptions(ctx, SWITCH_OPTIONS)]);
                const ghostMode = switchOf(o.to, s.ghostMode);
                await save(ctx.author.id, { ghostMode });
                return ctx.ok(ghostMode ? 'Private replies are on.' : 'Private replies are off.');
            },
        },
        history: {
            name: 'history', aliases: ['names'], module: 'Utility', dmSafe: true,
            description: 'Hide or show your name & avatar history, or clear it',
            usage: 'settings history <show|hide|clear>',
            slashOptions: HISTORY_OPTIONS,
            execute: async (ctx) => {
                const what = String((await readCommandOptions(ctx, HISTORY_OPTIONS)).action ?? '').toLowerCase().trim();
                if (['clear', 'delete', 'wipe'].includes(what)) {
                    const gone = await clearHistory(ctx.author.id);
                    return ctx.ok(`Deleted ${gone} recorded entr${gone === 1 ? 'y' : 'ies'}.`);
                }
                if (!['show', 'hide', 'visible', 'hidden', 'on', 'off'].includes(what))
                    throw new UsageError('Say `show`, `hide` or `clear`.');
                const historyOptOut = ['hide', 'hidden', 'off'].includes(what);
                await save(ctx.author.id, { historyOptOut });
                return ctx.ok(historyOptOut ? 'Your name & avatar history is hidden from other people.' : 'Your name & avatar history is visible again.');
            },
        },
        color: {
            name: 'color', aliases: ['colour'], module: 'Utility', dmSafe: true,
            description: 'Your own embed colour, used everywhere',
            usage: 'settings color <hex|reset>',
            execute: async (ctx) => {
                if (!ctx.args[0])
                    throw new UsageError('Give a hex colour like `#B5BAC1`, or `reset`.');
                const embedColor = hexOf(ctx.args[0]);
                await save(ctx.author.id, { embedColor });
                return ctx.ok(embedColor ? `Your embeds are now \`#${embedColor}\`.` : 'Back to the server default.');
            },
        },
        timezone: {
            name: 'timezone', aliases: ['tz', 'zone'], module: 'Utility', dmSafe: true,
            description: 'Your timezone, so times you type (like in timestamp) are read in it',
            usage: 'settings timezone <city or zone | reset>',
            examples: ['settings timezone london', 'settings timezone America/New_York', 'settings timezone reset'],
            execute: async (ctx) => {
                const query = ctx.rest();
                const clearing = ['reset', 'none', 'clear', 'off'].includes(query.toLowerCase());
                if (!query)
                    throw new UsageError('Give a city or a zone, or `reset`.', 'Like `settings timezone london` or `settings timezone America/New_York`.');
                const zone = clearing ? null : findZone(query);
                if (!clearing && !zone)
                    throw new UsageError(`No timezone matching \`${query.slice(0, 40).replace(/`/g, "'")}\`.`, 'Try the nearest big city, or a zone like `Europe/Paris`.');
                await save(ctx.author.id, { timezone: zone });
                if (clearing)
                    return ctx.ok('Timezone cleared. Times you type are read as UTC.');
                return ctx.ok(`Your timezone is now \`${zone}\` (it is ${localTime(zone)} there).`);
            },
        },
    },
});

addShortcuts({ usage: 'settings usage', mystats: 'settings usage', myusage: 'settings usage' });
