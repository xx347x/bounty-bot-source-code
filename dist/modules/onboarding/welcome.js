/**
 * The message Bounty sends the moment it is added, to a server or to an
 * account.
 *
 * One payload builder for both paths, because the two entry points arrive
 * through completely different Discord plumbing: a server install fires the
 * `guildCreate` gateway event, an account install only shows up as an
 * `APPLICATION_AUTHORIZED` webhook event over HTTP. Same greeting either way.
 */
import { ButtonStyle, OAuth2Scopes, PermissionsBitField, } from 'discord.js';
import { buildEmbed, button, buttonRow, starDivider } from '../../core/branding.js';
import { cid } from '../../core/client.js';
export const WELCOME_NS = 'welcome';
/** Upload `bounty-banner.png` somewhere permanent and point this at it. */
const BANNER_URL = process.env.BRAND_BANNER_URL;
const DEVELOPER_URL = 'https://discord.com/users/1502542760731869235';
const SUPPORT_URL = process.env.SUPPORT_INVITE_URL ?? 'https://discord.gg/yvNUk6tEHa';
/** Everything Bounty needs to run every module without asking twice. */
const REQUIRED_PERMISSIONS = new PermissionsBitField([
    'ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles', 'ReadMessageHistory',
    'AddReactions', 'UseExternalEmojis', 'ManageMessages', 'ManageChannels',
    'ManageRoles', 'MoveMembers', 'MuteMembers', 'DeafenMembers',
    'KickMembers', 'BanMembers', 'ModerateMembers', 'ManageNicknames',
    'CreatePublicThreads', 'ManageThreads',
]);
export function inviteUrl(client) {
    return client.generateInvite({
        scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands],
        permissions: REQUIRED_PERMISSIONS,
    });
}
/* --------------------------------------------------------- server install */
export function guildWelcome(client, guild, prefix) {
    const embed = buildEmbed({}, {
        // Matches Discord's embed background, so there is no coloured stripe.
        title: `Thanks for adding Rival`,
        description: `Every command starts with \`${prefix}\`, and every one of them works as a ` +
            `slash command too.\nChange the prefix with \`${prefix}prefix <new>\`, or ping ` +
            `<@${client.user.id}> if you forget it.` + starDivider(),
        fields: [
            {
                name: `Set these up first`,
                value: `\`${prefix}voicemaster setup\` — **join-to-create** voice channels with a panel\n` +
                    `\`${prefix}verification setup\` — **gate the server** behind a verify button\n` +
                    `\`${prefix}log split\` — **18 log categories**, sorted into their own channels`,
            },
            {
                name: `Try these right now`,
                value: `\`${prefix}avatar\` · \`${prefix}userinfo\` · \`${prefix}spotify\`\n` +
                    `\`${prefix}gstart 24h 1 Nitro\` · \`${prefix}purge 50\` · \`${prefix}snipe\``,
            },
            {
                name: `Make it yours`,
                value: `\`${prefix}embedcolor <hex>\` recolours every embed Rival sends.\n` +
                    `\`${prefix}embedcolor invisible\` removes the coloured stripe entirely.\n` +
                    `\`${prefix}alias add avh avatarhistory\` makes your own shortcuts.`,
            },
        ],
        footer: 'Run help to see all 120+ commands',
    });
    if (BANNER_URL)
        embed.setImage(BANNER_URL);
    return {
        embeds: [embed],
        components: [
            buttonRow(button({ id: cid.build(WELCOME_NS, 'quickstart'), label: 'Quick start', style: ButtonStyle.Secondary }), button({ label: 'Support server', url: SUPPORT_URL }), button({ label: 'Developer', url: DEVELOPER_URL })),
        ],
    };
}
/* -------------------------------------------------------- account install */
/**
 * Sent by DM when someone adds Bounty to their account rather than a server.
 * The tone shifts because none of the server setup applies to them yet.
 */
export function userWelcome(client, user) {
    const embed = buildEmbed({}, {
        title: `Welcome to Rival, ${user.username}`,
        description: 'Rival is on your account now, so its commands come with you into any ' +
            'server, group chat or DM — even ones the bot is not in.',
        fields: [
            {
                name: 'What you can do anywhere',
                value: '`/avatar` — pull anyone\'s avatar in full resolution\n' +
                    '`/userinfo` — account age, badges and join date\n' +
                    '`/spotify` — what someone is listening to right now\n' +
                    '`/fm` — your own Last.fm now playing card',
            },
            {
                name: 'Link your accounts',
                value: '`/lastfm set <username>` for scrobbles and charts',
            },
            {
                name: 'Want the full thing?',
                value: 'Voice channels, tickets, giveaways and moderation need Rival in the ' +
                    'server itself. Add it below and run `,voicemaster setup`.',
            },
        ],
        footer: 'Only you can see Rival responses in servers it has not joined',
    });
    if (BANNER_URL)
        embed.setImage(BANNER_URL);
    return {
        embeds: [embed],
        components: [
            buttonRow(button({ label: 'Add to a server', url: inviteUrl(client) }), button({ label: 'Support server', url: SUPPORT_URL })),
        ],
    };
}
/* ------------------------------------------------------------ quick start */
/** The ephemeral shown by the Quick start button, so the channel stays clean. */
export function quickStart(prefix) {
    return buildEmbed({}, {
        title: 'Three minutes to a working setup',
        description: `**1.** \`${prefix}voicemaster setup\`\n` +
            'Creates a join-to-create channel, a category, and a button panel. Anyone ' +
            'who joins gets their own channel they can lock, hide, rename and hand over.\n\n' +
            `**2.** \`${prefix}ticket setup\`\n` +
            'Posts a dropdown panel. Each topic can have its own category, staff roles ' +
            'and questions, and every close writes an HTML transcript.\n\n' +
            `**3.** \`${prefix}embed color #B5BAC1\`\n` +
            'Sets the accent on every embed Rival sends here.\n\n' +
            `**4.** \`${prefix}antinuke setup\`\n` +
            'Rate limits channel deletes, role deletes and bot invites before someone ' +
            'with Administrator has a bad day.',
        footer: 'Nothing here is permanent — every setup command has a reset',
    });
}
//# sourceMappingURL=welcome.js.map