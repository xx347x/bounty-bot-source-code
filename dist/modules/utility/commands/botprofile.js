/**
 * Bot profile (per server).
 *
 * Changes how Bounty looks in ONE server: its nickname, avatar, banner and bio.
 * Nothing global changes, other servers are untouched, and `reset` puts a field
 * back to Bounty's normal profile.
 *
 *   /botprofile view
 *   /botprofile nick <name>
 *   /botprofile avatar <image>
 *   /botprofile banner <image>
 *   /botprofile bio <text>
 *   /botprofile pronouns <text>        server pronouns: Discord documents them for people, not bots, so this asks
 *                                      and says plainly whether Discord confirmed it
 *   /botprofile color <#hex> [#hex2]   name colour (a second colour makes a gradient where the server has role styles)
 *   /botprofile reset <avatar|banner|bio|pronouns|nick|color|all>
 *
 * Name colour: Discord has no per-server colour for a bot's profile, but a member's name takes the
 * colour of their highest coloured role. So bounty makes a role called "bounty colour", puts it just
 * under its own role, gives it to itself and colours it. Needs Manage Roles. If bounty's own
 * (integration) role has a colour, that one shows instead, and the reply says so.
 *
 * Discord exposes this only through `PATCH /guilds/{id}/members/@me`, which
 * discord.js has no friendly wrapper for in every version, so it is called
 * directly through the REST client.
 *
 *  - Manage Server required, because it changes how the bot presents itself
 *    to everyone in the server.
 *  - Images only come from Discord's own CDN (an attachment on the command),
 *    so the bot never fetches an arbitrary address a user typed.
 *  - Discord rate-limits avatar and banner changes; when it refuses, the
 *    reason is passed on instead of a generic failure.
 */
import { PermissionFlagsBits, Routes, DiscordAPIError } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { parseHex } from '../../../core/command.js';
import { readCommandOptions } from '../../../core/options.js';
import { AttachmentBuilder, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import { emoji } from '../../../core/emoji.js';
import { premiumHint } from '../../../core/premiumgate.js';
import { extraLocked, hasExtra } from '../../../core/extras.js';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_BIO = 190;
const MAX_NICK = 32;
const MAX_PRONOUNS = 40;
const CDN_HOST = /(^|\.)(discordapp\.com|discordapp\.net|discord\.com)$/i;
const FIELDS = ['avatar', 'banner', 'bio', 'nick'];

const perms = {
    userPermissions: [PermissionFlagsBits.ManageGuild],
    cooldown: { uses: 3, windowMs: 30_000 },
};

/** Sniffs the real image type from the first bytes; a header can lie. */
function imageType(buf) {
    if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
        return 'image/png';
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
        return 'image/jpeg';
    if (buf.length > 6 && buf.subarray(0, 3).toString('ascii') === 'GIF')
        return 'image/gif';
    if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP')
        return 'image/webp';
    return null;
}

/** Downloads the attached image and returns it as the data URI Discord wants. */
async function imageDataUri(ctx, what) {
    const file = ctx.attachment('image');
    if (!file) {
        throw new UsageError(`Attach an image for the ${what}.`, `Upload a PNG, JPG, GIF or WebP with the command, e.g. \`/botprofile ${what}\` and pick the image.`);
    }
    let host;
    try {
        host = new URL(file.url).hostname;
    }
    catch {
        host = '';
    }
    if (!CDN_HOST.test(host))
        throw new UsageError('That image has to be uploaded to Discord, not linked from elsewhere.');
    const res = await fetch(file.url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!res?.ok)
        throw new UsageError('Could not download that image. Try uploading it again.');
    if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES)
        throw new UsageError('That image is too big.', 'Keep it under 8 MB.');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_IMAGE_BYTES)
        throw new UsageError('That image is too big.', 'Keep it under 8 MB.');
    const type = imageType(buf);
    if (!type)
        throw new UsageError('That is not a PNG, JPG, GIF or WebP image.');
    return `data:${type};base64,${buf.toString('base64')}`;
}

/** Sends the change to Discord, turning a refusal into something readable. */
export async function patchMe(ctx, body, reason) {
    try {
        return await ctx.client.rest.patch(Routes.guildMember(ctx.guild.id, '@me'), { body, reason });
    }
    catch (err) {
        if (err instanceof DiscordAPIError) {
            if (err.status === 429)
                throw new UsageError('Discord says that was changed too recently.', 'Wait a bit and try again.');
            if (err.status === 403)
                throw new UsageError('Discord will not let the bot change that here.', 'For a nickname, Rival needs the Change Nickname permission.');
            throw new UsageError(`Discord refused it: ${String(err.message).slice(0, 150)}`);
        }
        throw err;
    }
}

const cdn = (ctx, kind, hash) => hash
    ? `https://cdn.discordapp.com/guilds/${ctx.guild.id}/users/${ctx.client.user.id}/${kind}/${hash}.${hash.startsWith('a_') ? 'gif' : 'png'}?size=512`
    : null;

const view = defineCommand({
    name: 'view', aliases: ['show', 'status'], module: 'Utility', ...perms,
    description: 'Show how Rival currently looks in this server',
    usage: 'botprofile view',
    execute: async (ctx) => {
        const data = await ctx.client.rest.get(Routes.guildMember(ctx.guild.id, '@me')).catch(() => null);
        const nick = data?.nick ?? ctx.me?.nickname ?? null;
        const avatar = cdn(ctx, 'avatars', data?.avatar);
        const banner = cdn(ctx, 'banners', data?.banner);
        const bio = data?.bio ?? null;
        if (await hasExtra(ctx, 'namestyle.presets')) {
            const png = await profilePreview(ctx, data).catch(() => null);
            if (png) {
                const roleC = colourRoleOf(ctx)?.color;
                const card = new ContainerBuilder()
                    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://bounty-here.png')))
                    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
                        `## Rival in ${ctx.guild.name}`,
                        `**Nickname:** ${nick ?? '*default*'} · **Name colour:** ${roleC ? `\`${hex6(roleC)}\`` : '*default*'}`,
                        `**Avatar:** ${avatar ? `[custom](${avatar})` : '*default*'} · **Banner:** ${banner ? `[custom](${banner})` : '*default*'}`,
                        `-# Name styles: \`/botprofile color holographic\` or ${PRESET_LIST}`,
                    ].join('\n')));
                return ctx.send({ flags: MessageFlags.IsComponentsV2, components: [card], files: [new AttachmentBuilder(png, { name: 'bounty-here.png' })], allowedMentions: { parse: [] } });
            }
        }
        return ctx.send({
            title: 'Rival in this server',
            description: [
                `**Nickname:** ${nick ?? '*default*'}`,
                `**Avatar:** ${avatar ? `[custom](${avatar})` : '*default*'}`,
                `**Banner:** ${banner ? `[custom](${banner})` : '*default*'}`,
                `**Bio:** ${bio ? bio.slice(0, 190) : '*default*'}`,
                `**Name colour:** ${colourRoleOf(ctx)?.color ? `\`${hex6(colourRoleOf(ctx).color)}\`` : '*default*'}`,
                '',
                '-# Change with `/botprofile nick`, `color`, `avatar`, `banner` or `bio`. Put things back with `/botprofile reset`.',
                extraLocked('namestyle.presets') ? premiumHint('a drawn preview of the profile, and holographic or gradient name styles') : null,
            ].filter((l) => l !== null).join('\n'),
        });
    },
});

const nick = defineCommand({
    name: 'nick', aliases: ['nickname', 'name'], module: 'Utility', ...perms,
    description: 'Change Rival\'s nickname in this server',
    usage: 'botprofile nick <name>',
    examples: ['botprofile nick Sheriff'],
    slashOptions: [{ name: 'name', description: 'The new nickname (up to 32 characters)', type: 'string', required: true, maxLength: MAX_NICK }],
    execute: async (ctx) => {
        const o = await readCommandOptions(ctx, nick.slashOptions);
        const name = String(o.name ?? '').trim();
        if (!name)
            throw new UsageError('Give a nickname.', 'To go back to the normal name, use `/botprofile reset nick`.');
        if (name.length > MAX_NICK)
            throw new UsageError(`A nickname is at most ${MAX_NICK} characters.`);
        await patchMe(ctx, { nick: name }, `Bot nickname set by ${ctx.author.tag}`);
        return ctx.ok(`Rival is now called **${name}** in this server.`);
    },
});

const avatar = defineCommand({
    name: 'avatar', aliases: ['pfp', 'icon', 'picture'], module: 'Utility', ...perms,
    description: 'Change Rival\'s avatar in this server',
    usage: 'botprofile avatar <image>',
    slashOptions: [{ name: 'image', description: 'The new avatar (PNG, JPG, GIF or WebP)', type: 'attachment', required: true }],
    execute: async (ctx) => {
        const image = await imageDataUri(ctx, 'avatar');
        await patchMe(ctx, { avatar: image }, `Bot avatar set by ${ctx.author.tag}`);
        return ctx.ok('Rival has a new avatar in this server.');
    },
});

const banner = defineCommand({
    name: 'banner', aliases: ['cover'], module: 'Utility', ...perms,
    description: 'Change Rival\'s profile banner in this server',
    usage: 'botprofile banner <image>',
    slashOptions: [{ name: 'image', description: 'The new banner (PNG, JPG, GIF or WebP, wide works best)', type: 'attachment', required: true }],
    execute: async (ctx) => {
        const image = await imageDataUri(ctx, 'banner');
        await patchMe(ctx, { banner: image }, `Bot banner set by ${ctx.author.tag}`);
        return ctx.ok('Rival has a new banner in this server.');
    },
});

const bio = defineCommand({
    name: 'bio', aliases: ['about', 'description'], module: 'Utility', ...perms,
    description: 'Change Rival\'s bio in this server',
    usage: 'botprofile bio <text>',
    examples: ['botprofile bio Keeping the peace since 2026'],
    slashOptions: [{ name: 'text', description: `The new bio (up to ${MAX_BIO} characters)`, type: 'string', required: true, maxLength: MAX_BIO }],
    execute: async (ctx) => {
        const o = await readCommandOptions(ctx, bio.slashOptions);
        const text = String(o.text ?? '').trim();
        if (!text)
            throw new UsageError('Give the bio text.', 'To clear it, use `/botprofile reset bio`.');
        if (text.length > MAX_BIO)
            throw new UsageError(`A bio is at most ${MAX_BIO} characters.`, `That one is ${text.length}.`);
        await patchMe(ctx, { bio: text }, `Bot bio set by ${ctx.author.tag}`);
        return ctx.ok('Rival\'s bio is updated in this server.');
    },
});


/**
 * Name styles (free since 2026-11-22; the `namestyle.presets` extra in core/extras.js). `holographic` is Discord's own holographic role style (it only accepts these exact
 * three values); the rest are two-colour gradients. All of them need the server's Enhanced Role Styles.
 */
export const HOLOGRAPHIC = { primary_color: 11127295, secondary_color: 16759788, tertiary_color: 16761760 };
export const PRESETS = {
    sunset: [0xff5f6d, 0xffc371], ocean: [0x2193b0, 0x6dd5ed], candy: [0xff0080, 0x7928ca], toxic: [0x56ab2f, 0xa8e063],
    ice: [0x83a4d4, 0xb6fbff], fire: [0xf12711, 0xf5af19], gold: [0xf7971e, 0xffd200], blood: [0x8e0e00, 0xff4b2b],
    vapor: [0x8a2be2, 0x00d4ff], mint: [0x00b09b, 0x96c93d], rose: [0xee9ca7, 0xffdde1], midnight: [0x4b6cb7, 0x182848],
    bounty: [0x588cff, 0x9fc3ff], galaxy: [0x7f00ff, 0xe100ff], peach: [0xffb88c, 0xde6262], lava: [0xff512f, 0xdd2476],
};
export const PRESET_LIST = ['holographic', ...Object.keys(PRESETS)].map((k) => `\`${k}\``).join(' ');

export const COLOUR_ROLE = 'rival colour';
/** The role's name now, and what it was called before the bot was renamed (2026-12-04), so an old one is still found. */
export const COLOUR_ROLE_NAMES = [COLOUR_ROLE, 'bounty colour'];
const hex6 = (n) => `#${n.toString(16).padStart(6, '0')}`;
/** The role that colours bounty's name here, if it has one. */
const colourRoleOf = (ctx) => ctx.me?.roles.cache.find((r) => COLOUR_ROLE_NAMES.includes(r.name) && !r.managed) ?? null;

const color = defineCommand({
    name: 'color', aliases: ['colour', 'namecolor', 'namecolour'], module: 'Utility', ...perms,
    botPermissions: [PermissionFlagsBits.ManageRoles],
    description: 'Change the colour of Rival\'s name in this server (two colours: gradient)',
    usage: 'botprofile color <#hex> [#hex2]',
    examples: ['botprofile color #ff0080', 'botprofile color #ff0080 #7928ca'],
    slashOptions: [
        { name: 'color', description: 'A colour like #ff0080, or a style: holographic, sunset, ocean, candy…', type: 'string', required: true, maxLength: 20 },
        { name: 'color2', description: 'Second colour for a gradient (servers with role styles)', type: 'string', maxLength: 20 },
    ],
    execute: async (ctx) => {
        const o = await readCommandOptions(ctx, color.slashOptions);
        return ctx.ok(await setNameColour(envOf(ctx), o.color, o.color2));
    },
});

/** What setNameColour needs, from a command run. The name style builder builds the same from an interaction. */
export const envOf = (ctx) => ({ guild: ctx.guild, me: ctx.me, actor: ctx.author.tag, premium: async () => (await ctx.premium()).any });

/** Find or make the "bounty colour" role, place it just under bounty's top role and give it to bounty. */
async function colourRole(env, colour, reason) {
    let role = env.me.roles.cache.find((r) => COLOUR_ROLE_NAMES.includes(r.name) && !r.managed) ?? null;
    if (!role) {
        role = await env.guild.roles.create({ name: COLOUR_ROLE, color: colour, permissions: [], mentionable: false, hoist: false, reason });
        const below = env.me.roles.highest.position - 1;
        if (below > role.position)
            await role.setPosition(below).catch(() => null);
        await env.me.roles.add(role, reason);
    }
    return role;
}

/**
 * Colour bounty's name here: a hex, two hexes (a gradient where the server has Enhanced Role Styles), or a
 * named style (`holographic`, `sunset`, ...). Returns the confirmation text; throws a UsageError otherwise.
 */
export async function setNameColour(env, raw1, raw2) {
    const preset = String(raw1 ?? '').trim().toLowerCase().replace(/^holo(gram|graphic)?$/, 'holographic');
    if (preset === 'holographic' || PRESETS[preset])
        return applyPremiumStyle(env, preset);
    const words = String(raw1 ?? '').trim().split(/\s+/);
    const first = parseHex(words[0] ?? '');
    const second = raw2 || words[1] ? parseHex(String(raw2 ?? words[1])) : null;
    if (first === null)
        throw new UsageError('That is not a colour.', 'Use a hex colour like `#ff0080`.');
    if ((raw2 || words[1]) && second === null)
        throw new UsageError('The second colour is not a hex colour.');
    const reason = `Bot name colour set by ${env.actor}`;
    try {
        const role = await colourRole(env, first, reason);
        const gradient = second !== null && env.guild.features?.includes('ENHANCED_ROLE_COLORS');
        if (gradient)
            await env.guild.client.rest.patch(Routes.guildRole(env.guild.id, role.id), { body: { colors: { primary_color: first, secondary_color: second, tertiary_color: null } }, reason });
        else
            await role.setColor(first, reason);
        const notes = [];
        if (second !== null && !gradient)
            notes.push('-# Gradients need the server\'s Enhanced Role Styles (Boost level 2), so only the first colour is used.');
        if (extraLocked('namestyle.presets') && !(await env.premium()))
            notes.push(premiumHint(`holographic and named styles: ${PRESET_LIST}`));
        else if (second === null)
            notes.push(`-# Styles: \`holographic\` or ${PRESET_LIST}`);
        const top = env.me.roles.highest;
        if (top.id !== role.id && top.color && top.position > role.position)
            notes.push(`-# ${top} has its own colour, which shows instead. Set it to the default colour in Server Settings → Roles.`);
        return [`Rival's name is now **${hex6(first)}**${gradient ? ` → **${hex6(second)}**` : ''} in this server.`, ...notes].join('\n');
    }
    catch (err) {
        if (err instanceof DiscordAPIError && (err.status === 403 || err.code === 50013))
            throw new UsageError('Discord will not let Rival manage that role.', 'Give Rival Manage Roles and keep its role near the top of the list.');
        throw err;
    }
}

/** Discord's holographic style, or a named gradient, on bounty's name. Free unless `namestyle.presets` is switched back on. */
async function applyPremiumStyle(env, preset) {
    if (extraLocked('namestyle.presets') && !(await env.premium()))
        throw new UsageError(`${emoji('crown')} Named styles like **${preset}** are a rival Premium extra.`, `Hex colours stay free. Premium adds: ${PRESET_LIST}. Get it with \`/premium buy\`.`);
    if (!env.guild.features?.includes('ENHANCED_ROLE_COLORS'))
        throw new UsageError('This server cannot show gradient or holographic names yet.', 'Discord only allows them with Enhanced Role Styles (Boost level 2). A hex colour like `#ff0080` works everywhere.');
    const colors = preset === 'holographic' ? HOLOGRAPHIC : { primary_color: PRESETS[preset][0], secondary_color: PRESETS[preset][1], tertiary_color: null };
    const reason = `Bot name style set by ${env.actor}`;
    try {
        const role = await colourRole(env, colors.primary_color, reason);
        await env.guild.client.rest.patch(Routes.guildRole(env.guild.id, role.id), { body: { colors }, reason });
    }
    catch (err) {
        if (err instanceof DiscordAPIError && (err.status === 403 || err.code === 50013))
            throw new UsageError('Discord will not let Rival manage that role.', 'Give Rival Manage Roles and keep its role near the top of the list.');
        throw err;
    }
    const label = preset === 'holographic' ? 'holographic' : `${preset} (${hex6(colors.primary_color)} → ${hex6(colors.secondary_color)})`;
    return `Rival's name is now **${label}** in this server.`;
}

/** `/botprofile view` also draws bounty's profile card as people here see it. */
async function profilePreview(ctx, data) {
    const [{ buildProfile }, { renderFakeProfile }] = await Promise.all([import('../../fun/fakegen.js'), import('../../../core/fakeprofile.js')]);
    const bannerUrl = cdn(ctx, 'banners', data?.banner);
    const o = {
        user: ctx.client.user, members: { user: ctx.me }, layout: 'popout', theme: 'dark',
        bio: data?.bio ?? undefined, banner: bannerUrl ? { url: bannerUrl } : undefined, decorations: true,
    };
    const fakeCtx = { client: ctx.client, guild: ctx.guild, author: ctx.author, member: ctx.me, inDM: false, isSlash: ctx.isSlash };
    const p = await buildProfile(fakeCtx, o);
    return renderFakeProfile(p);
}

const pronouns = defineCommand({
    name: 'pronouns', aliases: ['pronoun'], module: 'Utility', ...perms,
    description: 'Give Rival pronouns on its profile in this server',
    usage: 'botprofile pronouns <text>',
    examples: ['botprofile pronouns it/its', 'botprofile reset pronouns'],
    slashOptions: [{ name: 'text', description: `The pronouns (up to ${MAX_PRONOUNS} characters)`, type: 'string', required: true, maxLength: MAX_PRONOUNS }],
    execute: async (ctx) => {
        const o = await readCommandOptions(ctx, pronouns.slashOptions);
        const text = String(o.text ?? '').trim();
        if (!text)
            throw new UsageError('Give the pronouns.', 'To clear them, use `/botprofile reset pronouns`.');
        if (text.length > MAX_PRONOUNS)
            throw new UsageError(`Pronouns are at most ${MAX_PRONOUNS} characters.`, `That is ${text.length}.`);
        const member = await patchMe(ctx, { pronouns: text }, `Bot pronouns set by ${ctx.author.tag}`);
        // Discord documents server pronouns for people only; when it answers with them, they took.
        if (member?.pronouns === text)
            return ctx.ok(`Rival's pronouns here are **${text}**.`);
        return ctx.warn('Discord took the request but did not confirm the pronouns, so they may not show: Discord only documents server pronouns for people, not bots. Check rival\'s profile here.');
    },
});

const reset = defineCommand({
    name: 'reset', aliases: ['clear', 'default'], module: 'Utility', ...perms,
    description: 'Put Rival\'s nickname, colour, avatar, banner, bio or pronouns back to normal here',
    usage: 'botprofile reset <avatar|banner|bio|pronouns|nick|color|all>',
    examples: ['botprofile reset avatar', 'botprofile reset all'],
    slashOptions: [{
            name: 'what', description: 'What to put back to normal', type: 'string', required: true,
            choices: [...FIELDS, 'pronouns', 'color', 'all'].map((f) => ({ name: f === 'nick' ? 'nickname' : f, value: f })),
        }],
    execute: async (ctx) => {
        const o = await readCommandOptions(ctx, reset.slashOptions);
        const what = String(o.what ?? '').toLowerCase().replace('nickname', 'nick').replace('colour', 'color');
        if (what !== 'all' && what !== 'color' && what !== 'pronouns' && !FIELDS.includes(what))
            throw new UsageError('Say what to reset.', 'One of: avatar, banner, bio, pronouns, nick, color, all.');
        // Pronouns go on their own, so a refusal (Discord documents them for people only) never blocks the rest.
        if (what === 'pronouns') {
            await patchMe(ctx, { pronouns: null }, `Bot pronouns reset by ${ctx.author.tag}`);
            return ctx.ok('Rival has no pronouns set here now.');
        }
        if (what === 'all')
            await patchMe(ctx, { pronouns: null }, `Bot profile reset by ${ctx.author.tag}`).catch(() => null);
        if (what === 'color' || what === 'all') {
            const role = colourRoleOf(ctx);
            if (role)
                await role.delete(`Bot name colour reset by ${ctx.author.tag}`).catch(() => null);
            if (what === 'color')
                return ctx.ok(role ? 'Rival\'s name is back to its normal colour here.' : 'Rival has no custom name colour here.');
        }
        const wanted = what === 'all' ? FIELDS : [what];
        const body = Object.fromEntries(wanted.map((f) => [f, null]));
        await patchMe(ctx, body, `Bot profile reset by ${ctx.author.tag}`);
        return ctx.ok(what === 'all'
            ? 'Rival is back to its normal profile in this server.'
            : `Rival's ${what === 'nick' ? 'nickname' : what} is back to normal in this server.`);
    },
});

const children = [view, nick, color, avatar, banner, bio, pronouns, reset];

export const botprofile = defineCommand({
    name: 'botprofile',
    aliases: ['serverprofile', 'botme'],
    module: 'Utility',
    description: 'Change how Rival looks in this server: nickname, name colour, avatar, banner, bio, pronouns',
    usage: 'botprofile [view|nick|avatar|banner|bio|pronouns|reset]',
    examples: ['botprofile view', 'botprofile nick Sheriff', 'botprofile reset all'],
    ...perms,
    // Slash always picks a subcommand; the typed `,botprofile` on its own shows the current look.
    slashRun: false,
    execute: async (ctx) => view.execute(ctx),
    subcommands: Object.fromEntries(children.map((c) => [c.name, c])),
});
