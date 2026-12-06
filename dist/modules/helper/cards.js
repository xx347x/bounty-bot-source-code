/**
 * Every card the helper posts. Components V2 throughout, matching the rest of bounty.
 */
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder,
    MessageFlags, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder,
} from 'discord.js';
import { cid } from '../../core/client.js';
import { docsLink, exampleOf, permissionNames } from './knowledge.js';
import { emoji as coreEmoji } from '../../core/emoji.js';

export const NS = 'helper';
export const COLORS = { answer: 0x80848e, warn: 0xe8b44d, team: 0xb5bac1, ok: 0x3ba55d, bad: 0xed4245, idea: 0x80848e, grey: 0x4f545c };

export const text = (s) => new TextDisplayBuilder().setContent(String(s).slice(0, 3900));
export const rule = (divider = true) => new SeparatorBuilder().setDivider(divider).setSpacing(SeparatorSpacingSize.Small);
export const v2 = (containers, mentions = { parse: [] }) => ({
    components: Array.isArray(containers) ? containers : [containers],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: mentions,
    keepIcons: true,
});
const button = (action, label, style, icon, ...args) => {
    const b = new ButtonBuilder().setCustomId(cid.build(NS, action, ...args)).setLabel(label).setStyle(style);
    if (icon)
        b.setEmoji(icon);
    return b;
};
const row = (...buttons) => new ActionRowBuilder().addComponents(...buttons);
/**
 * The helper's icons: bounty's own white-and-grey icons (the `hb_` names now resolve to the main set;
 * only the three status lights keep art of their own), so every helper card looks like one set. Until the upload finishes they show as the unicode
 * stand-ins below.
 */
const ICONS = {
    unlock: '🔓', headphones: '🎧', pen: '📝', members: '👥', terminal: '💻', braces: '🧩', tag: '🏷️', check2: '✅',
    siren: '🚨', robot: '🤖', lock: '🔒', settings: '⚙️', warn2: '⚠️', reset: '🔄', claim: '🙋', layers: '📋', book: '📖',
    clock: '🕒', info: '🤔', bolt: '🚀', reject: '⛔', link2: '📎', sparkle2: '💡', up: '⬆️', down: '⬇️', chat: '💬',
    dot_ok: '🟢', dot_bad: '🔴', dot_warn: '🟡', plus: '➕', list: '🎚️', bullhorn: '📣', globe: '🌐', hourglass: '⏳',
    star2: '⭐', key: '🔑', shield2: '🛡️', search: '🔎', calendar: '📅', loop: '🔁', ticket: '🎫', verify: '✔️',
};
/** A helper icon by name, or its unicode stand-in until the icons are uploaded. */
export const emoji = (name) => {
    const e = coreEmoji(`hb_${name}`);
    return e && e !== '▫️' ? e : (ICONS[name] ?? '▫️');
};
const unicode = (name, fallback) => {
    const e = coreEmoji(`hb_${name}`);
    return e && e !== '▫️' ? e : fallback;
};

/* ----------------------------------------------------------------- support */

export function answerCard(reply, { shareCode = true, done = null } = {}) {
    const c = new ContainerBuilder().setAccentColor(COLORS.answer)
        .addTextDisplayComponents(text(reply))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text('-# AI answer, so it can be wrong. Ask the team if something looks off.'));
    if (done) {
        c.addTextDisplayComponents(text(`-# ${done}`));
        return v2(c);
    }
    const buttons = [
        button('solved', 'Fixed it', ButtonStyle.Success, unicode('check2', '✅')),
        button('broken', 'Still broken', ButtonStyle.Secondary, unicode('reset', '🔄')),
    ];
    if (shareCode)
        buttons.push(button('code', 'Share a script', ButtonStyle.Secondary, unicode('braces', '🧩')));
    buttons.push(button('human', 'Ask a person', ButtonStyle.Secondary, unicode('headphones', '🎧')));
    c.addActionRowComponents(row(...buttons));
    return v2(c);
}

export function reopenedCard(userId) {
    const c = new ContainerBuilder().setAccentColor(COLORS.warn)
        .addTextDisplayComponents(text(`## ${emoji('unlock')} Reopened`))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text(`<@${userId}>, sorry, that did not do it. Say what still happens and I will try something different.`));
    return v2(c, { users: [userId] });
}

export function handoffCard({ why, staffRoleId, claimedBy = null, closed = false, handedBack = false }) {
    const c = new ContainerBuilder().setAccentColor(COLORS.team)
        .addTextDisplayComponents(text(`## ${emoji('headphones')} Handed to the team`))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text('This one needs a member of the team, so I am leaving the thread to them and will not reply here again.'))
        .addTextDisplayComponents(text(`> **${emoji('pen')} Why:** ${String(why || 'The person asked for a member of the team.').replace(/\n+/g, ' ').slice(0, 700)}`));
    if (staffRoleId)
        c.addTextDisplayComponents(text(`${emoji('members')} <@&${staffRoleId}>`));
    if (claimedBy)
        c.addTextDisplayComponents(text(`-# Claimed by <@${claimedBy}>`));
    if (handedBack)
        c.addTextDisplayComponents(text('-# Handed back to the assistant.'));
    c.addActionRowComponents(row(
        button('claim', claimedBy ? 'Claimed' : 'Claim', claimedBy ? ButtonStyle.Success : ButtonStyle.Secondary, unicode('claim', '🙋')).setDisabled(Boolean(claimedBy) || closed || handedBack),
        button('known', 'Mark known issue', ButtonStyle.Secondary, unicode('siren', '🚨')).setDisabled(closed),
    ));
    c.addActionRowComponents(row(
        button('back', 'Hand back to bot', ButtonStyle.Secondary, unicode('robot', '🤖')).setDisabled(closed || handedBack),
        button('close', closed ? 'Closed' : 'Close', ButtonStyle.Danger, unicode('lock', '🔒')).setDisabled(closed),
    ));
    return v2(c, { roles: staffRoleId && !claimedBy && !closed && !handedBack ? [staffRoleId] : [] });
}

export function noticeCard(title, body, color = COLORS.grey, mentions = { parse: [] }) {
    const c = new ContainerBuilder().setAccentColor(color)
        .addTextDisplayComponents(text(`## ${title}`))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text(body));
    return v2(c, mentions);
}

export function takeoverCard(staffId) {
    const c = new ContainerBuilder().setAccentColor(COLORS.team)
        .addTextDisplayComponents(text(`${emoji('headphones')} <@${staffId}> has joined, so the assistant is stepping back.`))
        .addActionRowComponents(row(button('resume', 'Hand back to bot', ButtonStyle.Secondary, unicode('robot', '🤖'))));
    return v2(c);
}

export function commandCard(command, prefix, docsUrl) {
    const perms = permissionNames(command.perms);
    const lines = [
        `### ${emoji('terminal')} ${prefix}${command.path}`,
        command.description || 'No description.',
        `**Usage:** \`${prefix}${command.usage}\``,
        perms.length ? `**You need:** ${perms.join(', ')}` : null,
        command.aliases.length ? `**Aliases:** ${command.aliases.join(', ')}` : null,
        `\`\`\`\n${prefix}${exampleOf(command.usage)}\n\`\`\``,
    ].filter(Boolean);
    const c = new ContainerBuilder().setAccentColor(COLORS.grey)
        .addTextDisplayComponents(text(`## ${emoji('terminal')} Command`))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text(lines.join('\n')));
    const buttons = [button('copy', 'Copy example', ButtonStyle.Secondary, unicode('layers', '📋'), command.path.replace(/\s+/g, '.').slice(0, 80))];
    const link = docsLink(docsUrl, command.path);
    if (link)
        buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(link).setLabel('Docs').setEmoji(unicode('book', '📖')));
    c.addActionRowComponents(row(...buttons));
    return v2(c);
}

export function statusCard(name, checks) {
    const allOk = checks.every((x) => x.ok);
    const c = new ContainerBuilder().setAccentColor(allOk ? COLORS.ok : COLORS.bad)
        .addTextDisplayComponents(text(`## ${emoji(allOk ? 'dot_ok' : 'dot_bad')} ${name} status`))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text(checks.map((x) => `${emoji(x.ok ? 'dot_ok' : 'dot_bad')} **${x.name}** ${x.ok ? 'operational' : 'outage'}${x.note ? ` · ${x.note}` : ''}`).join('\n')))
        .addTextDisplayComponents(text(`-# Checked <t:${Math.floor(Date.now() / 1000)}:R>`));
    return v2(c);
}

export const sharedCodeCard = (userId, code) => {
    const fenced = code.includes('```') ? code.replace(/```/g, '`​``') : code;
    const c = new ContainerBuilder().setAccentColor(COLORS.grey)
        .addTextDisplayComponents(text(`${emoji('braces')} Shared by <@${userId}>`))
        .addTextDisplayComponents(text(`\`\`\`\n${fenced.slice(0, 3600)}\n\`\`\``));
    return v2(c);
};

/* ------------------------------------------------------------- suggestions */

export const SUGGESTION_STATUSES = {
    // `icon` is unicode (forum tags can only use unicode); `glyph` is the blue helper icon for cards.
    pending: { label: 'Pending review', icon: '🕒', glyph: 'clock', color: COLORS.idea },
    considering: { label: 'Under consideration', icon: '🤔', glyph: 'info', color: COLORS.warn },
    approved: { label: 'Approved', icon: '✅', glyph: 'check2', color: COLORS.ok },
    implemented: { label: 'Implemented', icon: '🚀', glyph: 'bolt', color: COLORS.ok },
    denied: { label: 'Denied', icon: '⛔', glyph: 'reject', color: COLORS.bad },
    duplicate: { label: 'Duplicate', icon: '📎', glyph: 'link2', color: COLORS.grey },
};

export function suggestionCard({ userId, username, uid, threadId, up = 0, down = 0, status = 'pending', bannerUrl = null, staffMenu = true, by = null }) {
    const s = SUGGESTION_STATUSES[status] ?? SUGGESTION_STATUSES.pending;
    const c = new ContainerBuilder().setAccentColor(s.color);
    if (bannerUrl && /^https?:\/\//i.test(bannerUrl))
        c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(bannerUrl)));
    c.addTextDisplayComponents(text(`## ${emoji('sparkle2')} Suggestion Received`))
        .addSeparatorComponents(rule())
        .addTextDisplayComponents(text(`Thanks <@${userId}> for creating a thread. Your suggestion has been received and added to the review queue.`))
        .addTextDisplayComponents(text('> Reviews can take a little while depending on how many suggestions are waiting.\n> Vote below if you want this too.'))
        .addTextDisplayComponents(text([
            `**${emoji('list')} UID:** \`${uid}\``,
            `**${emoji('tag')} Username:** @${username}`,
            `**${emoji(s.glyph)} Status:** ${s.label}${by ? ` · by <@${by}>` : ''}`,
        ].join('\n')))
        .addTextDisplayComponents(text(`-# ID: ${shortId(threadId)}`));
    c.addActionRowComponents(row(
        button('vote', String(up), ButtonStyle.Secondary, unicode('up', '⬆️'), 'up'),
        button('vote', String(down), ButtonStyle.Secondary, unicode('down', '⬇️'), 'down'),
    ));
    if (staffMenu) {
        c.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(cid.build(NS, 'sstatus'))
            .setPlaceholder('Staff: set the status')
            .addOptions(Object.entries(SUGGESTION_STATUSES).map(([value, x]) => ({ label: x.label, value, emoji: unicode(x.glyph, x.icon), default: value === status })))));
    }
    return v2(c, { users: [userId] });
}

/** A stable short hex id for a thread, like the "ID: 3c7d3e…" line in the screenshots. */
export function shortId(threadId) {
    let h1 = 0x811c9dc5, h2 = 0x1b873593;
    for (const ch of String(threadId)) {
        h1 = Math.imul(h1 ^ ch.charCodeAt(0), 16777619);
        h2 = Math.imul(h2 ^ ch.charCodeAt(0), 2246822519);
    }
    return [(h1 >>> 0).toString(16).padStart(8, '0'), (h2 >>> 0).toString(16).padStart(8, '0'), (/^\d+$/.test(String(threadId)) ? BigInt(threadId).toString(16) : '').slice(-8)].join('').slice(0, 24);
}
