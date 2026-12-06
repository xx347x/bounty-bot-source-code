/**
 * ,premium — see your premium, switch it on for a server, and (for bounty
 * admins) give or take it away without touching the dashboard.
 *
 * Prefix-only: bounty is at Discord's 100 slash command limit.
 */
import { PermissionFlagsBits } from 'discord.js';
import { desc, eq } from 'drizzle-orm';
import { defineCommand } from '../../../core/command.js';
import { PermissionError, UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';
import { ts } from '../../../core/branding.js';
import * as premium from '../../../core/premium.js';
import { db, schema } from '../../../db/index.js';
import { buyCard, giftsStoredMessage, panelMessage, PREMIUM_ACCENT, sendGift } from '../shop.js';
import * as gifts from '../../../core/gifts.js';
import { addShortcuts } from '../../../core/registry.js';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder } from 'discord.js';
import { cid } from '../../../core/client.js';

const PERK_ICONS = ['prem_crown', 'prem_bolt', 'prem_lock', 'prem_target', 'prem_check', 'prem_check', 'prem_diamond', 'prem_gift', 'prem_card', 'prem_diamond', 'prem_check'];
/** `,premium`: the banner, your status and this server's, the perks, and buttons to buy or see prices. */
async function statusCard() {
    const { premiumBanner } = await import('../../../core/premiumbanner.js');
    const png = await premiumBanner().catch(() => null);
    return ({ you, server, active, guild }) => {
        const c = new ContainerBuilder().setAccentColor(PREMIUM_ACCENT);
        if (png)
            c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://bounty-premium.png')));
        const rule = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
        c.addTextDisplayComponents(new TextDisplayBuilder().setContent([`## ${emoji('prem_crown')} rival Premium`, you, server].filter(Boolean).join('\n')))
            .addSeparatorComponents(rule())
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(premium.PERKS.slice(0, 6).map((x, i) => `${emoji(PERK_ICONS[i] ?? 'prem_check')} **${x.title}**\n-# ${x.text}`).join('\n')))
            .addSeparatorComponents(rule());
        const row = new ActionRowBuilder();
        if (!active) {
            row.addComponents(
                new ButtonBuilder().setCustomId(cid.build('pshop', 'buy', 'monthly', '0')).setLabel(`Monthly · ${premium.formatPrice(premium.PLANS.monthly.price)}`).setStyle(ButtonStyle.Success).setEmoji(emoji('prem_card')),
                new ButtonBuilder().setCustomId(cid.build('pshop', 'buy', 'yearly', '0')).setLabel(`Yearly · ${premium.formatPrice(premium.PLANS.yearly.price)}`).setStyle(ButtonStyle.Secondary).setEmoji(emoji('prem_diamond')),
            );
        }
        row.addComponents(
            new ButtonBuilder().setCustomId(cid.build('pshop', 'info', 'pricing')).setLabel('Pricing').setStyle(ButtonStyle.Secondary).setEmoji(emoji('prem_diamond')),
            new ButtonBuilder().setCustomId(cid.build('pshop', 'info', 'perks')).setLabel('All perks').setStyle(ButtonStyle.Secondary).setEmoji(emoji('prem_gift')),
            new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${site()}/premium`).setLabel('Website'),
        );
        c.addActionRowComponents(row)
            .addTextDisplayComponents(new TextDisplayBuilder().setContent('-# Thank you for keeping rival running.'));
        return { components: [c], files: png ? [new AttachmentBuilder(png, { name: 'bounty-premium.png' })] : [], flags: MessageFlags.IsComponentsV2, keepIcons: true };
    };
}

const site = () => (process.env.PUBLIC_URL ?? 'https://rival.cx').replace(/\/$/, '');
const until = (ms) => (ms ? `until ${ts(new Date(ms), 'D')}` : 'forever');
const adminOnly = async (ctx) => {
    if (!(await premium.isAdminAsync(ctx.client, ctx.author.id)))
        throw new PermissionError('Only rival admins can do that.', `Your ID is \`${ctx.author.id}\`. The bot's owner (from the Discord Developer Portal), DEVELOPER_IDS and PREMIUM_ADMIN_IDS in .env count as admins.`);
};
const days = (raw) => {
    if (!raw || /^(forever|perm|permanent|lifetime)$/i.test(raw))
        return null;
    const n = Number.parseInt(raw, 10);
    if (!Number.isInteger(n) || n < 1 || n > 3650)
        throw new UsageError('Days must be 1 to 3650, or "forever".');
    return n;
};
/** The most people one `,premium grant` gives premium to. */
const GRANT_AT_ONCE = 15;
const idArg = (raw) => raw?.match(/^<@!?(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(raw ?? '') ? raw : null);

const needManage = (ctx) => {
    if (ctx.guild.ownerId !== ctx.author.id && !ctx.member.permissions.has(PermissionFlagsBits.ManageGuild))
        throw new PermissionError('You need Manage Server here to change its premium.');
};

// ,givepremium @user 30 is ,premium grant @user 30 (admins). ,giftpremium @user gives one of your gifts.
addShortcuts({ givepremium: 'premium grant', giveprem: 'premium grant', giftpremium: 'premium gift', premiumgifts: 'premium gifts', mygifts: 'premium gifts' });

const giftWord = (n) => `gift${n === 1 ? '' : 's'}`;
/** "2 × 1 month, 1 × 1 year", or "none". */
const giftCounts = ({ monthly, yearly }) => [monthly ? `**${monthly} × 1 month**` : null, yearly ? `**${yearly} × 1 year**` : null].filter(Boolean).join(', ') || '**none**';
const SOURCE = { purchase: 'bought', giveaway: 'won in a giveaway', admin: 'from the rival team' };
/** The ID mentioned anywhere in the words, or the author for "me" / "myself". */
const someoneIn = (ctx, words) => {
    for (const w of words) {
        if (/^(me|myself|self)$/i.test(w))
            return ctx.author.id;
        const id = idArg(w);
        if (id)
            return id;
    }
    return null;
};
const asGiftError = (err) => {
    if (err instanceof gifts.GiftError)
        throw new UsageError(err.message);
    throw err;
};

/** `,premium gifts`: how many gifts someone can give, where they came from, and the last ones given. */
async function storageCard(ctx, ownerId) {
    const mine = ownerId === ctx.author.id;
    const p = ctx.guildConfig?.prefix ?? ',';
    const box = await gifts.giftStorage(ownerId);
    const total = box.counts.monthly + box.counts.yearly;
    const c = new ContainerBuilder().setAccentColor(PREMIUM_ACCENT);
    const rule = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent([
        `## ${emoji('prem_gift')} ${mine ? 'Your gift storage' : 'Gift storage'}`,
        mine ? null : `<@${ownerId}>`,
        total
            ? `${mine ? 'You can' : 'They can'} give **${total} Premium ${giftWord(total)}**: ${giftCounts(box.counts)}.`
            : `${mine ? 'You have' : 'They have'} no Premium gifts to give right now.`,
    ].filter(Boolean).join('\n')));
    if (box.ready.length) {
        const lines = box.ready.slice(0, 10).map((r) => `${emoji(r.plan === 'yearly' ? 'prem_diamond' : 'prem_card')} **${gifts.GIFT_PLANS[r.plan]?.label ?? r.plan}** · ${SOURCE[r.source] ?? r.source} ${ts(new Date(r.createdAt), 'R')}`);
        if (box.ready.length > 10)
            lines.push(`-# And ${box.ready.length - 10} more.`);
        c.addSeparatorComponents(rule()).addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
    }
    if (box.given.length) {
        c.addSeparatorComponents(rule()).addTextDisplayComponents(new TextDisplayBuilder().setContent([
            '**Given**',
            ...box.given.slice(0, 5).map((r) => `${emoji('check2')} ${gifts.GIFT_PLANS[r.plan]?.label ?? r.plan} to ${r.redeemedBy === ownerId ? (mine ? 'yourself' : 'themselves') : `<@${r.redeemedBy}>`} ${r.redeemedAt ? ts(new Date(r.redeemedAt), 'R') : ''}`.trim()),
        ].join('\n')));
    }
    c.addSeparatorComponents(rule()).addTextDisplayComponents(new TextDisplayBuilder().setContent(total
        ? `-# Give one with \`${p}premium gift @someone\`${box.counts.yearly ? ` (add \`yearly\` for a year)` : ''}. Mention yourself to use it.`
        : `-# Buy a gift with \`${p}premium buy\`, or win one in a rival Premium giveaway.`));
    if (mine) {
        c.addActionRowComponents(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(gifts.giftLink('monthly', ownerId)).setLabel(`Gift a month · ${premium.formatPrice(premium.PLANS.monthly.price)}`).setEmoji(emoji('prem_gift')),
            new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(gifts.giftLink('yearly', ownerId)).setLabel(`Gift a year · ${premium.formatPrice(premium.PLANS.yearly.price)}`).setEmoji(emoji('prem_gift')),
        ));
    }
    return { components: [c], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] }, keepIcons: true };
}

export const premiumCommand = defineCommand({
    name: 'premium',
    aliases: ['prem', 'donate'],
    module: 'Utility',
    description: 'rival Premium: your status, perks and premium servers',
    usage: 'premium',
    slash: false,
    // Off the help lists while Premium is switched off (core/premium.js); core/middleware.js answers it with one line.
    hidden: premium.premiumOff(),
    execute: async (ctx) => {
        const me = await premium.userPremium(ctx.author.id);
        const here = ctx.guild ? await premium.guildPremium(ctx.guild.id) : { active: false };
        const used = me.active ? (await premium.userGuilds(ctx.author.id)).length : 0;
        const p = ctx.guildConfig.prefix;
        const card = await statusCard();
        const held = await gifts.readyCount(ctx.author.id).catch(() => 0);
        const you = me.active
            ? `${emoji('prem_check')} **You have premium** ${me.admin ? '(admin)' : until(me.until)}\n-# Using **${used}/${me.slots}** premium server${me.slots === 1 ? '' : 's'}.`
            : `${emoji('prem_lock')} **You don't have premium yet.** From **${premium.formatPrice(premium.PLANS.monthly.price)} a month** or **${premium.formatPrice(premium.PLANS.yearly.price)} a year**.`;
        const giftLine = held ? `\n${emoji('prem_gift')} **You have ${held} Premium ${giftWord(held)} to give.** See them with \`${p}premium gifts\`.` : '';
        const server = ctx.guild
            ? (here.active
                ? `${emoji('prem_crown')} **${ctx.guild.name} has premium** ${here.via === 'grant' ? `(given by rival ${until(here.expiresAt && new Date(here.expiresAt).getTime())})` : here.userId ? `from <@${here.userId}>` : ''}`
                : me.active ? `${emoji('prem_target')} **${ctx.guild.name}** has no premium. Switch it on with \`${p}premium activate\`.` : `${emoji('prem_target')} **${ctx.guild.name}** has no premium.`)
            : null;
        return ctx.send(card({ you: you + giftLine, server, active: me.active, guild: ctx.guild ?? null, prefix: p }));
    },
    subcommands: {
        buy: {
            name: 'buy', aliases: ['purchase', 'get', 'upgrade'], module: 'Utility',
            description: 'Buy rival Premium with Stripe (monthly or one-time)',
            usage: 'premium buy',
            execute: async (ctx) => ctx.send(await buyCard(ctx.author, ctx.guild ?? null)),
        },
        gift: {
            name: 'gift', aliases: ['send', 'redeem'], module: 'Utility',
            description: 'Give one of your Premium gifts to someone (or yourself)',
            usage: 'premium gift <user> [monthly|yearly]',
            execute: async (ctx) => {
                const p = ctx.guildConfig?.prefix ?? ',';
                const to = someoneIn(ctx, ctx.args);
                const plan = ctx.args.map(gifts.planOf).find(Boolean) ?? null;
                if (!to) {
                    const held = await gifts.readyCount(ctx.author.id);
                    throw new UsageError(
                        held ? 'Mention who to give a Premium gift to.' : 'You have no Premium gifts to give.',
                        held
                            ? `You have ${held} ${giftWord(held)}. Eg: \`${p}premium gift @someone\`, or \`${p}premium gift @someone yearly\` for a year.`
                            : `Buy one with \`${p}premium buy\` (the Gift buttons), or win one in a rival Premium giveaway. \`${p}premium gifts\` shows your storage.`,
                    );
                }
                const user = await ctx.client.users.fetch(to).catch(() => null);
                if (!user)
                    throw new UsageError(`No Discord account has the ID \`${to}\`.`);
                if (user.bot)
                    throw new UsageError('Bots cannot have Premium.');
                const { gift } = await gifts.giveGift(ctx.author.id, user.id, plan).catch(asGiftError);
                const label = gifts.GIFT_PLANS[gift.plan].label;
                const left = await gifts.readyCount(ctx.author.id);
                const self = user.id === ctx.author.id;
                const told = self ? true : await sendGift(user, { from: ctx.author.globalName ?? ctx.author.displayName ?? ctx.author.username, days: gifts.GIFT_PLANS[gift.plan].days, slots: premium.PLANS[gift.plan]?.slots ?? 1 });
                return ctx.ok([
                    self
                        ? `${emoji('prem_gift')} **You used a ${label} gift.** You have Premium ${until(Date.now() + gifts.GIFT_PLANS[gift.plan].days * 86_400_000)}.`
                        : `${emoji('prem_gift')} **You gave <@${user.id}> ${label} of rival Premium.** ${told ? 'I sent them a DM saying it is from you.' : 'I could not DM them, so tell them yourself.'}`,
                    `-# ${left ? `You have ${left} ${giftWord(left)} left.` : 'That was your last gift.'} Switch premium on for a server with \`${p}premium activate\`.`,
                ].join('\n'));
            },
        },
        gifts: {
            name: 'gifts', aliases: ['storage', 'giftstorage', 'mygifts'], module: 'Utility',
            description: 'Your gift storage: the Premium you can give away',
            usage: 'premium gifts',
            execute: async (ctx) => {
                const p = ctx.guildConfig?.prefix ?? ',';
                const [first, ...rest] = ctx.args;
                // Admin: ,premium gifts add @user [count] [monthly|yearly] · ,premium gifts take @user [count] · ,premium gifts @user
                if (/^(add|give|put)$/i.test(first ?? '') || /^(take|remove|revoke)$/i.test(first ?? '')) {
                    await adminOnly(ctx);
                    const adding = /^(add|give|put)$/i.test(first);
                    const ownerId = someoneIn(ctx, rest);
                    if (!ownerId)
                        throw new UsageError('Mention whose storage it is.', `Eg: \`${p}premium gifts ${adding ? 'add @someone 2 yearly' : 'take @someone 1'}\``);
                    const count = Number(rest.find((w) => /^\d{1,2}$/.test(w)) ?? 1);
                    if (!Number.isInteger(count) || count < 1 || count > 50)
                        throw new UsageError('Give 1 to 50 gifts at a time.');
                    const plan = rest.map(gifts.planOf).find(Boolean) ?? (adding ? 'monthly' : null);
                    if (!adding) {
                        const taken = await gifts.takeGifts(ownerId, count, plan);
                        return ctx.ok(taken.length ? `Took **${taken.length}** unused ${giftWord(taken.length)} from <@${ownerId}>.` : `<@${ownerId}> had no unused gifts${plan ? ` of ${gifts.GIFT_PLANS[plan].label}` : ''}.`);
                    }
                    const user = await ctx.client.users.fetch(ownerId).catch(() => null);
                    if (!user || user.bot)
                        throw new UsageError(user ? 'Bots cannot hold gifts.' : `No Discord account has the ID \`${ownerId}\`.`);
                    const added = await gifts.addGifts(ownerId, plan, count, { source: 'admin', by: ctx.author.id, note: `added in ${ctx.guild?.name ?? 'DMs'}` }).catch(asGiftError);
                    const dm = await user.send(giftsStoredMessage({ count: added.length, plan, why: 'admin' })).then(() => true).catch(() => false);
                    return ctx.ok(`Put **${added.length} × ${gifts.GIFT_PLANS[plan].label}** in <@${ownerId}>'s gift storage. ${dm ? 'I DMed them.' : 'I could not DM them, so tell them yourself.'}`);
                }
                const other = someoneIn(ctx, ctx.args);
                if (other && other !== ctx.author.id) {
                    await adminOnly(ctx);
                    return ctx.send(await storageCard(ctx, other));
                }
                return ctx.send(await storageCard(ctx, ctx.author.id));
            },
        },
        stripe: {
            name: 'stripe', aliases: ['payments', 'checkstripe'], module: 'Utility', hidden: true,
            description: 'Admin: check the Stripe setup and say exactly what is wrong',
            usage: 'premium stripe',
            execute: async (ctx) => {
                await adminOnly(ctx);
                const { diagnoseStripe } = await import('../stripe.js');
                const steps = await diagnoseStripe({ publicUrl: site(), user: ctx.author });
                const allOk = steps.every((s) => s.ok || s.label === 'Webhook secret');
                return ctx.send({
                    tone: allOk ? 'success' : 'danger',
                    title: allOk ? 'Stripe is working' : 'Stripe is not working yet',
                    description: steps.map((s) => `${s.ok ? emoji('check2_green') : s.label === 'Webhook secret' ? emoji('dot') : emoji('cross2_red')} **${s.label}:** ${s.detail}`).join('\n'),
                    footer: allOk ? 'Payments are live. Try /premium buy.' : 'Fix the red line, restart the bot, then run ,premium stripe again.',
                });
            },
        },
        panel: {
            name: 'panel', aliases: ['shop'], module: 'Utility', hidden: true,
            description: 'Admin: post the premium shop panel (Purchase / Transfer / Other) in this channel',
            usage: 'premium panel',
            execute: async (ctx) => {
                await adminOnly(ctx);
                if (!ctx.guild)
                    throw new UsageError('Post the panel in a server channel.');
                await ctx.channel.send(await panelMessage(ctx.client));
                if (ctx.message)
                    return ctx.message.delete().catch(() => null);
                return ctx.ok('Premium panel posted.');
            },
        },
        activate: {
            name: 'activate', aliases: ['on', 'enable', 'use'], module: 'Utility',
            description: 'Use one of your premium servers here',
            execute: async (ctx) => {
                needManage(ctx);
                try {
                    const r = await premium.activateGuild(ctx.author.id, ctx.guild.id);
                    return ctx.ok(r.already ? `${ctx.guild.name} already has your premium.` : `${emoji('prem_crown')} **${ctx.guild.name} now has premium.** Thank you!`);
                }
                catch (err) {
                    if (err instanceof premium.PremiumError)
                        throw new UsageError(err.message);
                    throw err;
                }
            },
        },
        deactivate: {
            name: 'deactivate', aliases: ['off', 'disable', 'remove'], module: 'Utility',
            description: 'Stop using your premium here (frees the slot)',
            execute: async (ctx) => {
                needManage(ctx);
                const done = await premium.deactivateGuild(ctx.author.id, ctx.guild.id);
                if (!done)
                    throw new UsageError('You have not switched premium on here.');
                return ctx.ok(`Premium is off for ${ctx.guild.name}. The slot is free to use elsewhere.`);
            },
        },
        servers: {
            name: 'servers', aliases: ['list'], module: 'Utility',
            description: 'Where you have switched premium on',
            execute: async (ctx) => {
                const me = await premium.userPremium(ctx.author.id);
                const rows = await premium.userGuilds(ctx.author.id);
                if (!rows.length)
                    return ctx.send({ description: me.active ? `You have not switched premium on anywhere yet. Run \`${ctx.guildConfig.prefix}premium activate\` in a server you manage.` : 'You do not have premium.' });
                return ctx.send({
                    title: `${emoji('prem_crown')} Your premium servers (${rows.length}/${me.slots})`,
                    description: rows.map((r, i) => `${i < me.slots ? emoji('check2') : emoji('cross2')} **${ctx.client.guilds.cache.get(r.guildId)?.name ?? r.guildId}** · since ${ts(new Date(r.createdAt), 'D')}`).join('\n'),
                });
            },
        },
        grant: {
            name: 'grant', aliases: ['give'], module: 'Utility', hidden: true,
            description: 'Admin: give people premium and DM them that you did',
            usage: 'premium grant <user> [more users] [days|forever] [servers]',
            execute: async (ctx) => {
                await adminOnly(ctx);
                // Everyone named first, then how long and how many servers: ,premium grant @a @b 30 2
                const ids = [];
                let at = 0;
                while (idArg(ctx.args[at])) {
                    const id = idArg(ctx.args[at++]);
                    if (!ids.includes(id))
                        ids.push(id);
                }
                if (!ids.length)
                    throw new UsageError('Mention a user or give their ID.', `Example: ${ctx.guildConfig?.prefix ?? ','}premium grant @user 30`);
                if (ids.length > GRANT_AT_ONCE)
                    throw new UsageError(`That is ${ids.length} people. Give premium to ${GRANT_AT_ONCE} at a time at most.`);
                const d = days(ctx.args[at]);
                const slots = ctx.args[at + 1] ? Number(ctx.args[at + 1]) : 1;
                if (!Number.isInteger(slots) || slots < 0 || slots > 25)
                    throw new UsageError('Servers must be 0 to 25.');
                // Check every account before anyone is given anything, so a typo in one ID gives nobody half a grant.
                const people = [];
                for (const id of ids) {
                    const user = await ctx.client.users.fetch(id).catch(() => null);
                    if (!user)
                        throw new UsageError(`No Discord account has the ID \`${id}\`. Nobody was given premium.`);
                    if (user.bot)
                        throw new UsageError(`<@${id}> is a bot. Nobody was given premium.`);
                    people.push(user);
                }
                const from = ctx.author.globalName ?? ctx.author.displayName ?? ctx.author.username;
                const told = [];
                for (const user of people) {
                    await premium.grantUser(ctx.author.id, user.id, { slots, days: d, note: `granted in ${ctx.guild?.name ?? 'DMs'}` });
                    told.push(await sendGift(user, { from, days: d, slots }));
                }
                const what = `premium ${d ? `for ${d} day${d === 1 ? '' : 's'}` : 'forever'} with ${slots} server${slots === 1 ? '' : 's'}`;
                if (people.length === 1) {
                    return ctx.ok(`<@${people[0].id}> has ${what}. ${told[0]
                        ? 'I sent them a DM saying it is from you.'
                        : 'I could not DM them (their DMs are closed, or they share no server with rival), so tell them yourself.'}`);
                }
                const missed = told.filter((sent) => !sent).length;
                return ctx.ok([
                    `**${people.length} people** have ${what}.`,
                    ...people.map((user, i) => `${told[i] ? emoji('check2') : emoji('cross2')} <@${user.id}> · ${told[i] ? 'told by DM' : 'could not be DMed'}`),
                    missed ? `-# ${missed === 1 ? 'One person has' : `${missed} people have`} DMs closed or shares no server with rival, so tell them yourself.` : '-# Everyone got a DM saying it is from you.',
                ].join('\n'));
            },
        },
        revoke: {
            name: 'revoke', module: 'Utility', hidden: true,
            description: 'Admin: end every premium someone has (Stripe billing is not cancelled)',
            usage: 'premium revoke <user>',
            execute: async (ctx) => {
                await adminOnly(ctx);
                const userId = idArg(ctx.args[0]);
                if (!userId)
                    throw new UsageError('Mention a user or give their ID.');
                const rows = await db.select().from(schema.premiumSubscriptions).where(eq(schema.premiumSubscriptions.userId, userId)).orderBy(desc(schema.premiumSubscriptions.createdAt));
                const live = rows.filter((r) => ['active', 'past_due'].includes(r.status));
                for (const r of live)
                    await premium.revokeSubscription(r.id);
                const billed = live.some((r) => r.stripeSubscriptionId);
                return ctx.ok(live.length ? `Ended ${live.length} premium for <@${userId}>.${billed ? ' They still have a Stripe subscription; cancel it in Stripe so they stop being charged.' : ''}` : `<@${userId}> had no active premium.`);
            },
        },
        grantserver: {
            name: 'grantserver', aliases: ['giveserver'], module: 'Utility', hidden: true,
            description: 'Admin: give a server premium',
            usage: 'premium grantserver [server ID] [days|forever]',
            execute: async (ctx) => {
                await adminOnly(ctx);
                const guildId = idArg(ctx.args[0]) ?? ctx.guild?.id;
                const d = days(idArg(ctx.args[0]) ? ctx.args[1] : ctx.args[0]);
                if (!guildId)
                    throw new UsageError('Give a server ID.');
                await premium.grantGuild(ctx.author.id, guildId, { days: d, note: `granted by command` });
                return ctx.ok(`**${ctx.client.guilds.cache.get(guildId)?.name ?? guildId}** has premium ${d ? `for ${d} days` : 'forever'}.`);
            },
        },
        transfer: {
            name: 'transfer', aliases: ['move', 'moveserver'], module: 'Utility', hidden: true,
            description: 'Admin: move a server\'s premium to another server, as it is',
            usage: 'premium transfer <from server ID or invite> <to server ID or invite>',
            execute: async (ctx) => {
                await adminOnly(ctx);
                const resolve = async (raw) => {
                    const id = idArg(raw);
                    if (id)
                        return { id, name: ctx.client.guilds.cache.get(id)?.name ?? null };
                    const code = String(raw ?? '').trim().replace(/^<|>$/g, '').replace(/^(https?:\/\/)?(www\.)?(discord\.gg|discord(app)?\.com\/invite)\//i, '').replace(/[/?#].*$/, '');
                    if (!/^[\w-]{2,32}$/.test(code))
                        return null;
                    const inv = await ctx.client.fetchInvite(code).catch(() => null);
                    return inv?.guild ? { id: inv.guild.id, name: inv.guild.name } : null;
                };
                const from = await resolve(ctx.args[0]);
                const to = await resolve(ctx.args[1]);
                if (!from || !to)
                    throw new UsageError('Give the server it is on now, then the server to move it to (an ID or an invite for each).', 'Eg: `premium transfer 123456789012345678 discord.gg/newserver`');
                try {
                    const moved = await premium.transferGuild(from.id, to.id, { by: ctx.author.id });
                    return ctx.ok(`Premium moved from **${from.name ?? from.id}** to **${to.name ?? to.id}**${moved.userId ? `, still on <@${moved.userId}>'s premium` : ', still a staff grant'}${moved.expiresAt ? ` until ${ts(new Date(moved.expiresAt), 'D')}` : ''}.`);
                }
                catch (err) {
                    if (err instanceof premium.PremiumError)
                        throw new UsageError(err.message);
                    throw err;
                }
            },
        },
        removeserver: {
            name: 'removeserver', aliases: ['takeserver'], module: 'Utility', hidden: true,
            description: 'Admin: take premium off a server',
            usage: 'premium removeserver [server ID]',
            execute: async (ctx) => {
                await adminOnly(ctx);
                const guildId = idArg(ctx.args[0]) ?? ctx.guild?.id;
                const done = await premium.deactivateGuild(null, guildId, { admin: true });
                return ctx.ok(done ? 'Premium removed from that server.' : 'That server did not have premium.');
            },
        },
    },
});
