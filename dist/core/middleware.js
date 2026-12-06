/**
 * Dispatch middleware. Each guard throws a `BountyError`; the dispatcher
 * catches once and renders once. Guards run in cost order — the cheap
 * in-memory checks reject before we touch Redis or Postgres.
 */
import { ChannelType, PermissionsBitField } from 'discord.js';
import { BotPermissionError, CooldownError, HandledError, HierarchyError, PermissionError, UsageError, } from './errors.js';
import { consume, key } from './cache.js';
import { fakePermsOf } from './fakeperms.js';
/**
 * Whether a command may run outside a server (a DM, or a user-installed command
 * used somewhere bounty is not). The nearest explicit `dmSafe` wins, so a
 * server-only subcommand (`info role`) stays server-only under a parent that
 * is mostly fine in DMs (`info`).
 */
export function isDMSafe(chain) {
    for (let i = chain.length - 1; i >= 0; i -= 1) {
        if (chain[i].dmSafe !== undefined)
            return Boolean(chain[i].dmSafe);
    }
    return false;
}
/** Union of metadata down the chain: a parent's requirements bind its children. */
function collect(chain, pick) {
    return chain.flatMap((c) => pick(c) ?? []);
}
/* ------------------------------------------------------------- the gates */
const blacklist = async (ctx) => {
    if (ctx.userConfig.blacklisted) {
        throw new PermissionError('Your access to Rival was revoked.', ctx.userConfig.blacklistReason ?? 'Appeal in the support server.');
    }
    if (ctx.guildConfig.blacklisted) {
        throw new PermissionError('This server is blocked from using Rival.');
    }
};
const moduleEnabled = async (ctx, { command, path }) => {
    // Module toggles and overrides are per-server settings; a DM has none.
    if (ctx.inDM)
        return;
    if (ctx.guildConfig.disabledModules.includes(command.module)) {
        throw new PermissionError(`The ${command.module} module is turned off in this server.`, `An admin can turn it on with \`${ctx.guildConfig.prefix}module enable ${command.module.toLowerCase()}\`.`);
    }
    const override = ctx.guildConfig.commandOverrides[path] ?? ctx.guildConfig.commandOverrides[command.name];
    if (!override)
        return;
    if (override.disabled) {
        throw new PermissionError('That command is disabled here.');
    }
    if (override.channels?.length && !override.channels.includes(ctx.channel.id)) {
        const list = override.channels.slice(0, 3).map((id) => `<#${id}>`).join(', ');
        throw new PermissionError(`That command only works in ${list}.`);
    }
    if (override.roles?.length && !override.roles.some((id) => ctx.member.roles.cache.has(id))) {
        throw new PermissionError('You do not have a role that can run that command.');
    }
};
const channelType = async (ctx, { command }) => {
    // DMs and group DMs are always allowed for a dmSafe command. The default
    // list is guild-only, which was rejecting every user-install command in a
    // DM before it ever ran.
    // Outside a server there may be no channel object at all (a user-installed
    // command in someone else's DM), so there is nothing to check.
    if (ctx.inDM && (command.dmSafe || !ctx.channel))
        return;
    const allowed = command.channelTypes ?? [
        ChannelType.GuildText, ChannelType.PublicThread, ChannelType.PrivateThread,
        ChannelType.GuildAnnouncement, ChannelType.GuildVoice,
        ChannelType.DM, ChannelType.GroupDM,
    ];
    if (!allowed.includes(ctx.channel.type)) {
        throw new UsageError('That command does not work in this kind of channel.');
    }
};
const ownership = async (ctx, { chain }) => {
    // Developers: DEVELOPER_IDS, plus bounty's admins (OWNER_ID, PREMIUM_ADMIN_IDS and whoever owns the
    // application in the Developer Portal), so the owner never has to be typed into .env to use them.
    const isDev = async () => {
        if (ctx.client.isDeveloper(ctx.author.id))
            return true;
        const premium = await import('./premium.js');
        await premium.loadAppOwners(ctx.client);
        return premium.isAdmin(ctx.author.id);
    };
    if (chain.some((c) => c.developerOnly) && !(await isDev())) {
        // Silence rather than confirm the command exists.
        throw new PermissionError('Unknown command.');
    }
    // There is no server owner in a DM, so an ownerOnly command cannot apply.
    if (chain.some((c) => c.ownerOnly) && !ctx.inDM && ctx.guild.ownerId !== ctx.author.id) {
        // `ownerOnly: 'trusted'`: the owner, or a member they gave `ownership` (antinuke's trusted admins).
        const trustedOk = chain.every((c) => !c.ownerOnly || c.ownerOnly === 'trusted')
            && await import('../modules/moderation/antinuke/config.js').then(async (m) => (await m.configOf(ctx.guild.id)).adminIds.includes(ctx.author.id)).catch(() => false);
        if (!trustedOk)
            throw new PermissionError(chain.some((c) => c.ownerOnly === 'trusted') ? 'Only the server owner, or someone they gave `ownership`, can run that.' : 'Only the server owner can run that.');
    }
};
/**
 * What the person must have: everything the parents ask for, unless a subcommand says
 * `userPermissions: []`, which opens it (and anything under it) to everyone — `,embedcolor me`
 * under the server's `,embedcolor`, `,steal list`, `,honeypot counter`. Before, the parent's
 * permission was always added, so those empty lists did nothing.
 */
export function requiredUserPermissions(chain) {
    let from = 0;
    chain.forEach((c, i) => { if (Array.isArray(c.userPermissions) && c.userPermissions.length === 0 && i > 0) from = i; });
    return collect(chain.slice(from), (c) => c.userPermissions);
}
const userPermissions = async (ctx, { chain }) => {
    const required = requiredUserPermissions(chain);
    if (!required.length)
        return;
    // Discord permissions do not exist in a DM; everyone is equal there.
    if (ctx.inDM)
        return;
    let missing = ctx.member.permissions.missing(required);
    if (missing.length && !ctx.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
        // Fake permissions: a role the server granted this permission for
        // bounty's commands counts, even without the real Discord permission.
        const fake = fakePermsOf(ctx.member, ctx.guildConfig);
        if (fake.has('Administrator'))
            return;
        missing = missing.filter((perm) => !fake.has(perm));
        if (missing.length)
            throw new PermissionError(`You need ${format(missing)} to do that.`);
    }
};
/** Whether this person passes a command's permission line (fake permissions included), without running anything. */
export async function mayRun(ctx, resolved) {
    try {
        await userPermissions(ctx, resolved);
        return true;
    }
    catch {
        return false;
    }
}
const botPermissions = async (ctx, { chain }) => {
    const required = collect(chain, (c) => c.botPermissions);
    if (!required.length)
        return;
    // Bounty has no member object in a DM, so there is nothing to check.
    if (ctx.inDM)
        return;
    // Channel-level, not guild-level: overwrites are where permissions actually fail.
    const effective = ctx.channel.permissionsFor(ctx.me);
    const missing = effective?.missing(required) ?? [];
    if (missing.length)
        throw new BotPermissionError(missing, `<#${ctx.channel.id}>`);
};
const cooldown = async (ctx, { command, path }) => {
    if (!command.cooldown)
        return;
    const { uses, windowMs, scope = 'user' } = command.cooldown;
    // In a DM there is no server (and sometimes no channel): the person is the scope.
    const scopeId = scope === 'guild' ? ctx.guild?.id ?? ctx.author.id : scope === 'channel' ? ctx.channel?.id ?? ctx.author.id : ctx.author.id;
    const bucket = await consume(key.cooldown(path, scopeId), uses, windowMs);
    if (bucket.limited)
        throw new CooldownError(bucket.retryAfterMs);
};
/**
 * Premium commands (`premium: true` on the command or a parent). Anyone with premium, or anyone in a
 * premium server, goes straight through. Everyone else gets a private card saying what they tried,
 * what premium unlocks and a Buy button, and the command stops there.
 */
/** While Premium is switched off (core/premium.js), `,premium` and everything under it says so. bounty's admins still get the real commands. */
const premiumPaused = async (ctx, { chain }) => {
    if (chain[0]?.name !== 'premium')
        return;
    const premium = await import('./premium.js');
    if (!premium.premiumOff())
        return;
    await premium.loadAppOwners(ctx.client);
    if (premium.isAdmin(ctx.author.id))
        return;
    await ctx.send({ description: premium.PREMIUM_OFF_NOTE });
    throw new HandledError('Premium is switched off.');
};
const premiumOnly = async (ctx, { chain, path }) => {
    // The nearest explicit flag wins, so a free child (`pro perks`) under a premium parent stays free.
    const flagged = [...chain].reverse().find((c) => c.premium !== undefined);
    if (!flagged?.premium)
        return;
    const premium = await import('./premium.js');
    await premium.loadAppOwners(ctx.client);
    if (await premium.isPremiumUser(ctx.author.id))
        return;
    if (ctx.guild && await premium.isPremiumGuild(ctx.guild.id))
        return;
    const { sendUpsell } = await import('../modules/premium/shop.js');
    await sendUpsell(ctx, path.replace(/\./g, ' '));
    throw new HandledError('This is a premium command.');
};
export const pipeline = [
    blacklist, moduleEnabled, channelType, ownership,
    userPermissions, botPermissions, premiumPaused, premiumOnly, cooldown,
];
export async function runPipeline(ctx, resolved) {
    for (const guard of pipeline)
        await guard(ctx, resolved);
}
/* --------------------------------------------------- hierarchy utilities */
/**
 * Both checks that moderation commands forget: the bot must outrank the
 * target, and so must the moderator. Server owner outranks everyone.
 */
export function assertHierarchy(actor, target, action = 'moderate') {
    if (target.id === target.guild.ownerId) {
        throw new HierarchyError(`You cannot ${action} the server owner.`);
    }
    if (actor.id === target.id) {
        throw new UsageError(`You cannot ${action} yourself.`);
    }
    const me = target.guild.members.me;
    if (me.roles.highest.comparePositionTo(target.roles.highest) <= 0) {
        throw new HierarchyError(`Rival's role is not above ${target}.`, 'Drag the Rival role higher in Server Settings → Roles.');
    }
    if (actor.id !== actor.guild.ownerId &&
        actor.roles.highest.comparePositionTo(target.roles.highest) <= 0) {
        throw new HierarchyError(`${target} has a role equal to or above yours.`);
    }
}
/** Same idea for role targets: `,role color @VIP` on a role above the bot. */
export function assertRoleEditable(actor, roleId) {
    const role = actor.guild.roles.cache.get(roleId);
    if (!role)
        return;
    const me = actor.guild.members.me;
    if (role.managed) {
        throw new HierarchyError(`${role} is managed by an integration and cannot be edited.`);
    }
    if (me.roles.highest.comparePositionTo(role) <= 0) {
        throw new HierarchyError(`${role} sits above Rival's highest role.`);
    }
    if (actor.id !== actor.guild.ownerId && actor.roles.highest.comparePositionTo(role) <= 0) {
        throw new HierarchyError(`${role} sits above your highest role.`);
    }
}
const format = (perms) => perms.map((p) => p.replace(/([a-z])([A-Z])/g, '$1 $2')).join(', ');
//# sourceMappingURL=middleware.js.map