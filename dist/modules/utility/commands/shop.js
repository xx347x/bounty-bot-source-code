/**
 * Shops and order queues (hesis, 2026-12-03, from screenshots of a server's "bot bundles" price list and its
 * "queue" channel: "a shop system, so servers can have shops, queues, etc… a shop create").
 *
 *  - `shop add` puts an item in the server's shop: a name, a price (free text, like "10€ · 3.8k wt"), an optional
 *    line under it and what it includes. `shop post #channel` posts the shop: one card with every item and a menu
 *    to order from. Picking an item asks how many and anything to add, then the order goes to the queue.
 *  - `shop queue #channel` is where orders go. Each order is a message ("new order!", customer, item, quantity,
 *    payment, fastpass, status) with buttons for staff: Noted, Working on, Completed, and Paid. Staff are people
 *    with Manage Server or Manage Messages, or the role set with `shop staff @role`.
 *  - `shop order @customer <item>` lets staff add an order by hand (with --quantity, --paid, --fastpass).
 *  - `shop ticket <panel>` adds an "Open a ticket" button under the shop, for a ticket panel of the server's.
 * Prices are words: bounty never takes payment for a server's shop.
 */
import { ActionRowBuilder, ButtonStyle, ChannelType, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle } from 'discord.js';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { readCommandOptions } from '../../../core/options.js';
import { button, card, menu, whisper } from '../../../core/v2card.js';
import { db, schema } from '../../../db/index.js';

const NS = 'shop';
export const MAX_ITEMS = 25;
const STATUS = {
    new: { label: 'new', mark: '🆕' },
    noted: { label: 'noted', mark: '📝' },
    working: { label: 'working on', mark: '🛠️' },
    completed: { label: 'completed', mark: '✅' },
};
const manage = [PermissionFlagsBits.ManageGuild];

/* ---------------------------------------------------------------- reading */
async function settingsOf(guildId) {
    const [row] = await db.select().from(schema.shopSettings).where(eq(schema.shopSettings.guildId, guildId)).limit(1);
    return row ?? { guildId, title: 'Shop', description: null, queueChannelId: null, staffRoleId: null, ticketPanelId: null };
}
async function saveSettings(guildId, patch) {
    await db.insert(schema.shopSettings).values({ guildId, ...patch, updatedAt: new Date() })
        .onConflictDoUpdate({ target: schema.shopSettings.guildId, set: { ...patch, updatedAt: new Date() } });
}
export const itemsOf = (guildId) => db.select().from(schema.shopItems).where(eq(schema.shopItems.guildId, guildId)).orderBy(asc(schema.shopItems.position), asc(schema.shopItems.id));

async function findItem(guildId, words) {
    const items = await itemsOf(guildId);
    const want = String(words ?? '').trim().toLowerCase();
    if (!want)
        return null;
    if (/^\d+$/.test(want) && items[Number(want) - 1])
        return items[Number(want) - 1];
    return items.find((i) => i.name.toLowerCase() === want) ?? items.find((i) => i.name.toLowerCase().includes(want)) ?? null;
}

const isStaff = (member, settings) => Boolean(member && (member.permissions.has(PermissionFlagsBits.ManageGuild)
    || member.permissions.has(PermissionFlagsBits.ManageMessages)
    || (settings.staffRoleId && member.roles.cache.has(settings.staffRoleId))));

/* ---------------------------------------------------------------- the shop card */
function itemBlock(item, i) {
    const lines = [`**${i + 1}. ${item.name}**`, `${item.price}${item.tagline ? `\n${item.tagline}` : ''}`];
    if (item.includes?.length)
        lines.push('-# what does it include?', ...item.includes.slice(0, 12).map((x) => `> ${x}`));
    return lines.join('\n');
}
async function shopCard(guildId) {
    const [settings, items] = await Promise.all([settingsOf(guildId), itemsOf(guildId)]);
    const body = [settings.description ?? '', items.map(itemBlock).join('\n\n') || 'Nothing for sale yet.'].filter(Boolean).join('\n\n');
    const rows = [];
    if (items.length)
        rows.push([menu(cid.build(NS, 'pick', guildId), 'Order something', items.slice(0, 25).map((it, i) => ({ label: `${i + 1}. ${it.name}`, value: String(it.id), description: it.price })))]);
    if (settings.ticketPanelId)
        rows.push([button(cid.build('tkt', 'open', String(settings.ticketPanelId)), 'Open a ticket', { style: ButtonStyle.Secondary })]);
    return card({ title: settings.title || 'Shop', body: body.slice(0, 3800), rows });
}

/* ---------------------------------------------------------------- orders */
function orderCard(order) {
    const s = STATUS[order.status] ?? STATUS.new;
    const body = [
        `**new order!** \`#${order.number}\``,
        `• **customer:** <@${order.customerId}>`,
        `• **item:** ${order.itemName}`,
        `• **quantity:** ${order.quantity}`,
        `• **payment:** ${order.paid ? 'yes' : 'no'}`,
        `• **fastpass:** ${order.fastpass ? 'yes' : 'no'}`,
        order.note ? `• **note:** ${order.note}` : null,
        `• **status:** ${s.mark} ${s.label}`,
    ].filter(Boolean).join('\n');
    const done = order.status === 'completed';
    const rows = [[
        button(cid.build(NS, 'st', String(order.id), 'noted'), 'noted', { disabled: done || order.status === 'noted', emoji: '📝' }),
        button(cid.build(NS, 'st', String(order.id), 'working'), 'working on', { disabled: done || order.status === 'working', emoji: '🛠️' }),
        button(cid.build(NS, 'st', String(order.id), 'completed'), 'completed', { disabled: done, emoji: '✅' }),
        button(cid.build(NS, 'paid', String(order.id)), order.paid ? 'mark unpaid' : 'mark paid', { emoji: '💸' }),
    ]];
    return card({ body, rows });
}
async function placeOrder(guild, { item, customerId, quantity = '1', paid = false, fastpass = false, note = null }) {
    const settings = await settingsOf(guild.id);
    const channel = settings.queueChannelId ? guild.channels.cache.get(settings.queueChannelId) : null;
    if (!channel?.isTextBased())
        throw new UsageError('This shop has no queue channel yet.', 'Staff can set one with `shop queue #channel`.');
    const [{ next }] = await db.select({ next: sql`coalesce(max(${schema.shopOrders.number}), 0) + 1` }).from(schema.shopOrders).where(eq(schema.shopOrders.guildId, guild.id));
    const [order] = await db.insert(schema.shopOrders).values({
        guildId: guild.id, number: Number(next), itemName: item.name.slice(0, 80), customerId, quantity: String(quantity).slice(0, 60) || '1',
        paid, fastpass, note: note ? String(note).slice(0, 500) : null, channelId: channel.id,
    }).returning();
    const msg = await channel.send(orderCard(order)).catch(() => null);
    if (!msg)
        throw new UsageError(`rival can't post in ${channel}.`, 'It needs View Channel and Send Messages there.');
    await db.update(schema.shopOrders).set({ messageId: msg.id }).where(eq(schema.shopOrders.id, order.id));
    return { order, channel };
}

/* ---------------------------------------------------------------- buttons and menus */
export function registerShop(client) {
    client.registerComponent({
        namespace: NS,
        async execute(interaction, [action, a, b]) {
            if (interaction.isStringSelectMenu() && action === 'pick') {
                if (a !== interaction.guildId)
                    return whisper(interaction, 'This shop belongs to another server.');
                const [item] = await db.select().from(schema.shopItems).where(and(eq(schema.shopItems.id, Number(interaction.values[0])), eq(schema.shopItems.guildId, interaction.guildId))).limit(1);
                if (!item)
                    return whisper(interaction, 'That item isn\'t in the shop any more.');
                const modal = new ModalBuilder().setCustomId(cid.build(NS, 'order', String(item.id))).setTitle(`Order: ${item.name}`.slice(0, 45)).addComponents(
                    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('qty').setLabel('How many?').setStyle(TextInputStyle.Short).setValue('1').setMaxLength(40).setRequired(true)),
                    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('note').setLabel('Anything to add? (optional)').setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(false)));
                return interaction.showModal(modal);
            }
            if (interaction.isModalSubmit() && action === 'order') {
                const [item] = await db.select().from(schema.shopItems).where(and(eq(schema.shopItems.id, Number(a)), eq(schema.shopItems.guildId, interaction.guildId))).limit(1);
                if (!item)
                    return whisper(interaction, 'That item isn\'t in the shop any more.');
                try {
                    const { order, channel } = await placeOrder(interaction.guild, {
                        item, customerId: interaction.user.id,
                        quantity: interaction.fields.getTextInputValue('qty').trim(), note: interaction.fields.getTextInputValue('note').trim() || null,
                    });
                    return whisper(interaction, `Ordered **${item.name}**: your order is \`#${order.number}\` in ${channel}. Staff will update it there.`);
                }
                catch (err) {
                    return whisper(interaction, err instanceof UsageError ? err.message : 'That order didn\'t go through. Try again.');
                }
            }
            if (interaction.isButton() && (action === 'st' || action === 'paid')) {
                const settings = await settingsOf(interaction.guildId);
                if (!isStaff(interaction.member, settings))
                    return whisper(interaction, 'Only the shop\'s staff can update orders.');
                const [order] = await db.select().from(schema.shopOrders).where(and(eq(schema.shopOrders.id, Number(a)), eq(schema.shopOrders.guildId, interaction.guildId))).limit(1);
                if (!order)
                    return whisper(interaction, 'That order is gone.');
                const patch = action === 'paid' ? { paid: !order.paid } : STATUS[b] ? { status: b } : {};
                const [next] = await db.update(schema.shopOrders).set({ ...patch, updatedAt: new Date() }).where(eq(schema.shopOrders.id, order.id)).returning();
                return interaction.update(orderCard(next));
            }
        },
    });
}

/* ---------------------------------------------------------------- commands */
const ADD_OPTIONS = [
    { name: 'name', type: 'string', primary: true, required: true, maxLength: 200, description: 'The item\'s name (or: name | price | what it includes)' },
    { name: 'price', type: 'string', maxLength: 60, description: 'The price, in your words: 10€, 3.8k wt, 500 robux' },
    { name: 'includes', type: 'string', maxLength: 1000, aliases: ['include', 'features'], description: 'What it includes, separated by commas' },
    { name: 'tagline', type: 'string', maxLength: 120, aliases: ['line', 'about'], description: 'One line under the price' },
];
const ORDER_OPTIONS = [
    { name: 'customer', type: 'user', required: true, description: 'Who the order is for' },
    { name: 'item', type: 'string', primary: true, required: true, maxLength: 80, description: 'The item: its name or number' },
    { name: 'quantity', type: 'string', maxLength: 60, aliases: ['qty', 'amount'], description: 'How many, in your words (default 1)' },
    { name: 'paid', type: 'boolean', description: 'Already paid?' },
    { name: 'fastpass', type: 'boolean', aliases: ['fast'], description: 'Skips the line' },
    { name: 'note', type: 'string', maxLength: 500, description: 'Anything to add' },
];
export const splitList = (raw) => String(raw ?? '').split(/\n|,|;/).map((x) => x.trim()).filter(Boolean).slice(0, 12).map((x) => x.slice(0, 80));

export const shop = defineCommand({
    name: 'shop', aliases: ['store', 'shops'], module: 'Utility',
    description: 'Your server\'s own shop: items with prices, a panel to order from, and an order queue for staff',
    usage: 'shop [add | remove | list | post | queue | staff | ticket | title | order | orders]',
    examples: ['shop add Simple bundle | 25€ · 10.2k wt | ticket system, queue system, vouch system', 'shop queue #queue', 'shop post #shop', 'shop order @someone Simple bundle --fastpass'],
    execute: async (ctx) => {
        if (!ctx.guild)
            throw new UsageError('Shops are per server.');
        return ctx.send(await shopCard(ctx.guild.id));
    },
    subcommands: {
        add: {
            name: 'add', aliases: ['create', 'new', 'item'], module: 'Utility', userPermissions: manage,
            description: 'Put an item in the shop',
            usage: 'shop add <name> | <price> | <what it includes, comma separated>',
            slashOptions: ADD_OPTIONS,
            execute: async (ctx) => {
                const o = await readCommandOptions(ctx, ADD_OPTIONS);
                let [name, price, includes] = [o.name, o.price, o.includes];
                if (String(name ?? '').includes('|')) {
                    const parts = String(name).split('|').map((x) => x.trim());
                    name = parts[0];
                    price ??= parts[1];
                    includes ??= parts.slice(2).join(',');
                }
                name = String(name ?? '').trim().slice(0, 80);
                if (!name || !price)
                    throw new UsageError('Give the item a name and a price.', 'Example: `shop add Simple bundle | 25€ | ticket system, queue system`');
                const items = await itemsOf(ctx.guild.id);
                if (items.length >= MAX_ITEMS)
                    throw new UsageError(`A shop holds up to ${MAX_ITEMS} items.`, 'Take one out with `shop remove`.');
                await db.insert(schema.shopItems).values({ guildId: ctx.guild.id, name, price: String(price).trim().slice(0, 60), tagline: o.tagline ? String(o.tagline).slice(0, 120) : null, includes: splitList(includes), position: items.length });
                return ctx.ok(`Added **${name}** to the shop. \`shop post #channel\` posts it.`);
            },
        },
        remove: {
            name: 'remove', aliases: ['delete', 'del'], module: 'Utility', userPermissions: manage,
            description: 'Take an item out of the shop',
            usage: 'shop remove <name or number>',
            execute: async (ctx) => {
                const item = await findItem(ctx.guild.id, ctx.rest(0));
                if (!item)
                    throw new UsageError('No item in the shop matches that.', 'See them with `shop list`.');
                await db.delete(schema.shopItems).where(eq(schema.shopItems.id, item.id));
                return ctx.ok(`Took **${item.name}** out of the shop. Posted shops update when posted again.`);
            },
        },
        list: {
            name: 'list', aliases: ['items', 'view'], module: 'Utility',
            description: 'See the shop',
            execute: async (ctx) => ctx.send(await shopCard(ctx.guild.id)),
        },
        post: {
            name: 'post', aliases: ['send', 'panel'], module: 'Utility', userPermissions: manage,
            description: 'Post the shop in a channel, with a menu to order from',
            usage: 'shop post [#channel]',
            execute: async (ctx) => {
                const id = ctx.args[0]?.match(/^<#(\d{17,20})>$/)?.[1] ?? ctx.args[0];
                const channel = id ? ctx.guild.channels.cache.get(id) : ctx.channel;
                if (!channel?.isTextBased() || channel.type === ChannelType.GuildVoice)
                    throw new UsageError('Mention a text channel.');
                if (!(await itemsOf(ctx.guild.id)).length)
                    throw new UsageError('The shop is empty.', 'Add something with `shop add`.');
                const sent = await channel.send(await shopCard(ctx.guild.id)).catch(() => null);
                if (!sent)
                    throw new UsageError(`rival can't post in ${channel}.`);
                return ctx.ok(`Posted the shop in ${channel}.`);
            },
        },
        queue: {
            name: 'queue', aliases: ['orderschannel', 'queuechannel'], module: 'Utility', userPermissions: manage,
            description: 'Where new orders are posted for staff',
            usage: 'shop queue <#channel>',
            execute: async (ctx) => {
                const id = ctx.args[0]?.match(/^<#(\d{17,20})>$/)?.[1] ?? ctx.args[0];
                const channel = id ? ctx.guild.channels.cache.get(id) : null;
                if (!channel?.isTextBased())
                    throw new UsageError('Mention the channel orders should go to.', 'Example: `shop queue #queue`');
                await saveSettings(ctx.guild.id, { queueChannelId: channel.id });
                return ctx.ok(`Orders go to ${channel} now.`);
            },
        },
        staff: {
            name: 'staff', aliases: ['role'], module: 'Utility', userPermissions: manage,
            description: 'A role that can update orders (besides Manage Server or Manage Messages)',
            usage: 'shop staff <@role | off>',
            execute: async (ctx) => {
                if (/^(off|none|clear)$/i.test(ctx.args[0] ?? '')) {
                    await saveSettings(ctx.guild.id, { staffRoleId: null });
                    return ctx.ok('Only people with Manage Server or Manage Messages can update orders now.');
                }
                const role = await ctx.resolveRole(0);
                await saveSettings(ctx.guild.id, { staffRoleId: role.id });
                return ctx.ok(`${role} can update orders now.`);
            },
        },
        ticket: {
            name: 'ticket', aliases: ['tickets'], module: 'Utility', userPermissions: manage,
            description: 'Add an "Open a ticket" button under the shop, for one of your ticket panels',
            usage: 'shop ticket <panel number | off>',
            execute: async (ctx) => {
                if (/^(off|none|clear)$/i.test(ctx.args[0] ?? '')) {
                    await saveSettings(ctx.guild.id, { ticketPanelId: null });
                    return ctx.ok('The shop has no ticket button now.');
                }
                const panels = await db.select().from(schema.ticketPanels).where(eq(schema.ticketPanels.guildId, ctx.guild.id)).orderBy(schema.ticketPanels.id);
                if (!panels.length)
                    throw new UsageError('This server has no ticket panel yet.', 'Make one with `ticket setup`.');
                const want = String(ctx.args[0] ?? '').trim();
                const panel = want ? panels.find((p) => String(p.id) === want || String(p.title ?? '').toLowerCase() === want.toLowerCase()) : panels[0];
                if (!panel)
                    throw new UsageError('No ticket panel matches that.', `Your panels: ${panels.map((p) => `${p.id} (${p.title ?? 'Support'})`).join(', ')}`);
                await saveSettings(ctx.guild.id, { ticketPanelId: panel.id });
                return ctx.ok(`The shop's "Open a ticket" button opens tickets from **${panel.title ?? 'Support'}** now. Post the shop again to show it.`);
            },
        },
        title: {
            name: 'title', aliases: ['name', 'about', 'description'], module: 'Utility', userPermissions: manage,
            description: 'The shop\'s heading and a line under it',
            usage: 'shop title <heading> | [line under it]',
            execute: async (ctx) => {
                const [title, ...rest] = ctx.rest(0).split('|').map((x) => x.trim());
                if (!title)
                    throw new UsageError('Give the shop a heading.', 'Example: `shop title bot bundles | prices in euros or wt`');
                await saveSettings(ctx.guild.id, { title: title.slice(0, 100), description: rest.join(' | ').slice(0, 500) || null });
                return ctx.ok('Updated the shop\'s heading. Post it again to show it.');
            },
        },
        order: {
            name: 'order', aliases: ['addorder', 'new-order'], module: 'Utility',
            description: 'Add an order to the queue by hand (staff)',
            usage: 'shop order <@customer> <item> [--quantity 2] [--paid] [--fastpass] [--note …]',
            slashOptions: ORDER_OPTIONS,
            execute: async (ctx) => {
                const settings = await settingsOf(ctx.guild.id);
                if (!isStaff(ctx.member, settings))
                    throw new UsageError('Only the shop\'s staff can add orders by hand.', 'Order from the shop\'s menu instead.');
                const o = await readCommandOptions(ctx, ORDER_OPTIONS);
                if (!o.customer)
                    throw new UsageError('Mention who the order is for.');
                const item = (await findItem(ctx.guild.id, o.item)) ?? { name: String(o.item ?? '').trim().slice(0, 80) };
                if (!item.name)
                    throw new UsageError('Name the item.');
                const { order, channel } = await placeOrder(ctx.guild, { item, customerId: o.customer.id, quantity: o.quantity ?? '1', paid: Boolean(o.paid), fastpass: Boolean(o.fastpass), note: o.note ?? null });
                return ctx.ok(`Order \`#${order.number}\` for ${o.customer} is in ${channel}.`);
            },
        },
        orders: {
            name: 'orders', aliases: ['open', 'pending'], module: 'Utility',
            description: 'Orders that aren\'t completed yet',
            execute: async (ctx) => {
                const rows = await db.select().from(schema.shopOrders).where(and(eq(schema.shopOrders.guildId, ctx.guild.id), sql`${schema.shopOrders.status} <> 'completed'`))
                    .orderBy(desc(schema.shopOrders.fastpass), asc(schema.shopOrders.number)).limit(20);
                if (!rows.length)
                    return ctx.ok('No open orders. The queue is clear.');
                const link = (r) => (r.channelId && r.messageId ? ` [open](https://discord.com/channels/${ctx.guild.id}/${r.channelId}/${r.messageId})` : '');
                return ctx.send(card({
                    title: 'Open orders',
                    body: rows.map((r) => `\`#${r.number}\` ${r.fastpass ? '⚡ ' : ''}**${r.itemName}** × ${r.quantity} for <@${r.customerId}> · ${STATUS[r.status]?.mark ?? ''} ${STATUS[r.status]?.label ?? r.status}${r.paid ? ' · paid' : ''}${link(r)}`).join('\n'),
                }));
            },
        },
    },
});
