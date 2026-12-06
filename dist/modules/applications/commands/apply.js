/**
 * `,apply`: staff applications. See ../engine.js for how they work.
 *
 * Typed it is `,apply` and its subcommands. Slash commands are at Discord's limit of 100, so on slash
 * it lives inside `/ticket` as `/ticket apply …` (UNDER in core/slash.js).
 */
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, PermissionError, UsageError } from '../../../core/errors.js';
import { readCommandOptions } from '../../../core/options.js';
import * as apps from '../engine.js';

const isSlash = (ctx) => Boolean(ctx.interaction?.isChatInputCommand?.());
const FORM = { name: 'form', type: 'string', maxLength: 32, primary: true, description: 'Which form, by name (like staff)' };
const APP = { name: 'application', type: 'string', required: true, maxLength: 40, description: 'Its number, or @someone for their newest' };
const REASON = { name: 'reason', type: 'string', maxLength: 500, description: 'Why (sent to them if the form DMs results)' };
const WHO = { name: 'user', type: 'user', required: true, description: 'Whose applications' };
const WHERE = { name: 'channel', type: 'channel', channelTypes: [0, 5], description: 'Where to post it (default here)' };
const TITLE = { name: 'title', type: 'string', maxLength: 80, description: 'The title people see (default from the name)' };

/** Sends a finished body: privately on slash, as a reply when typed. */
async function sendBody(ctx, body, { privately = false } = {}) {
    if (isSlash(ctx)) {
        const i = ctx.interaction;
        i.__answering = true;
        const flags = Number(body.flags ?? 0) | (privately ? Number(MessageFlags.Ephemeral) : 0);
        if (i.deferred || i.replied)
            return i.followUp({ ...body, flags });
        return i.reply({ ...body, flags });
    }
    return ctx.message.reply({ ...body, allowedMentions: { ...(body.allowedMentions ?? { parse: [] }), repliedUser: false } });
}
const guildOnly = (ctx) => {
    if (!ctx.guild)
        throw new UsageError('Applications are made in a server.');
};
/** An ApplyError is something to tell the person as it is. */
const said = (err) => {
    if (err instanceof apps.ApplyError)
        throw new UsageError(err.message);
    throw err;
};
async function formRef(ctx) {
    return isSlash(ctx) ? (await readCommandOptions(ctx, [FORM])).form ?? '' : ctx.rest(0);
}
async function mustFind(ctx, ref) {
    const { form, forms } = await apps.findForm(ctx.guild.id, ref);
    if (form)
        return form;
    if (!forms.length)
        throw new NotFoundError('This server has no application forms yet.', 'Make one with `,apply config` (Manage Server).');
    throw new NotFoundError(ref ? `No form called \`${ref}\`.` : 'Which form?', `This server has ${forms.map((f) => `\`${f.name}\``).join(', ')}.`);
}
/** `12`, `#12`, or @someone / their ID for their newest application that is waiting. */
async function findApplication(ctx, raw) {
    const ref = String(raw ?? '').trim();
    const number = ref.match(/^#?(\d{1,9})$/)?.[1];
    if (number) {
        const app = await apps.appById(number);
        if (!app || app.guildId !== ctx.guild.id)
            throw new NotFoundError(`No application #${number} in this server.`);
        return app;
    }
    const id = ref.match(/^<@!?(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(ref) ? ref : null);
    if (!id)
        throw new UsageError('Give an application number or mention someone.', 'Like `,apply accept 12 Welcome!` or `,apply deny @user Not active enough`.');
    const app = await apps.pendingOf(ctx.guild.id, id);
    if (!app)
        throw new NotFoundError(`<@${id}> has no application waiting.`);
    return app;
}

async function start(ctx) {
    guildOnly(ctx);
    const ref = await formRef(ctx);
    const { form, forms } = await apps.findForm(ctx.guild.id, ref);
    if (!forms.length)
        throw new NotFoundError('This server has no applications yet.', 'Staff can make one with `,apply config`.');
    if (!form) {
        if (ref)
            throw new NotFoundError(`No application called \`${ref}\`.`, `This server has ${forms.map((f) => `\`${f.name}\``).join(', ')}.`);
        return sendBody(ctx, apps.chooserBody(forms.filter((f) => f.open).length ? forms.filter((f) => f.open) : forms), { privately: true });
    }
    if (isSlash(ctx)) {
        ctx.interaction.__answering = true;
        return apps.applyFrom(ctx.interaction, form);
    }
    const check = await apps.eligibility(ctx.member, form);
    if (check.error)
        throw new UsageError(check.error);
    // A pop-up form can only open from a button.
    if (form.mode === 'form')
        return sendBody(ctx, apps.pressApplyBody(form));
    const text = await apps.startChat(ctx.client, ctx.guild, ctx.member, form).catch(said);
    return ctx.ok(text);
}

async function config(ctx) {
    guildOnly(ctx);
    const ref = await formRef(ctx);
    const { form } = await apps.findForm(ctx.guild.id, ref);
    if (ref && !form)
        await mustFind(ctx, ref);
    return sendBody(ctx, await apps.configPanel(ctx.guild, form?.id ?? null), { privately: true });
}

async function create(ctx) {
    guildOnly(ctx);
    let name;
    let title;
    if (isSlash(ctx)) {
        const o = await readCommandOptions(ctx, [{ ...FORM, required: true }, TITLE]);
        name = o.form;
        title = o.title ?? '';
    }
    else {
        name = ctx.args[0] ?? '';
        title = ctx.rest(1);
    }
    if (!name)
        throw new UsageError('Give the form a name.', 'Like `,apply create staff Staff application`.');
    const form = await apps.createForm(ctx.guild.id, { name, title, by: ctx.author.id }).catch(said);
    return sendBody(ctx, await apps.configPanel(ctx.guild, form.id, { note: `Made **${form.title}** (\`${form.name}\`) with five starter questions. Pick a log channel, then change anything you like.` }), { privately: true });
}

async function remove(ctx) {
    guildOnly(ctx);
    const form = await mustFind(ctx, await formRef(ctx));
    // Deleting takes a second press on the panel, so a typo never deletes the wrong form.
    return sendBody(ctx, await apps.configPanel(ctx.guild, form.id, { confirmDelete: true, note: `Delete **${form.title}** and every application made with it? This can't be undone.` }), { privately: true });
}

async function list(ctx) {
    guildOnly(ctx);
    const forms = await apps.listForms(ctx.guild.id);
    if (!forms.length)
        throw new NotFoundError('This server has no application forms yet.', 'Make one with `,apply config` (Manage Server).');
    const staff = apps.isManager(ctx.member) || forms.some((f) => apps.isReviewer(ctx.member, f));
    const lines = await Promise.all(forms.map(async (f) => {
        const waiting = staff ? await apps.countWaiting(f.id) : 0;
        return `**${f.title}** · \`${f.name}\` · ${f.open ? 'open' : 'closed'}\n-# ${apps.MODES[f.mode]?.label ?? f.mode} · ${f.questions.length} questions${staff ? ` · ${waiting} waiting` : ''}${f.logChannelId ? ` · goes to <#${f.logChannelId}>` : ''}`;
    }));
    return ctx.send({ title: 'Applications', description: `${lines.join('\n\n')}\n\n-# Apply with \`,apply <name>\`.` });
}

async function panel(ctx) {
    guildOnly(ctx);
    let ref;
    let channel;
    if (isSlash(ctx)) {
        const o = await readCommandOptions(ctx, [{ ...FORM, required: true }, WHERE]);
        ref = o.form;
        channel = o.channel ?? ctx.channel;
    }
    else {
        const mention = ctx.message.mentions.channels?.first?.();
        ref = ctx.args.filter((a) => !/^<#\d+>$/.test(a)).join(' ');
        channel = mention ?? ctx.channel;
    }
    const form = await mustFind(ctx, ref);
    const problems = apps.problemsOf(form);
    if (problems.length)
        throw new UsageError(`**${form.title}** isn't ready: ${problems.join(' and ')}.`, `Finish it with \`,apply config ${form.name}\`.`);
    const missing = channel.permissionsFor?.(ctx.guild.members.me)?.missing?.([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]) ?? [];
    if (missing.length)
        throw new PermissionError(`rival can't send messages in ${channel}.`);
    await channel.send(apps.panelBody(form));
    return ctx.ok(channel.id === ctx.channel.id ? `Posted the Apply button for **${form.title}**.` : `Posted the Apply button for **${form.title}** in ${channel}.`);
}

function decision(accept) {
    return async (ctx) => {
        guildOnly(ctx);
        let ref;
        let reason;
        if (isSlash(ctx)) {
            const o = await readCommandOptions(ctx, [APP, REASON]);
            ref = o.application;
            reason = o.reason ?? '';
        }
        else {
            ref = ctx.args[0];
            reason = ctx.rest(1);
        }
        const app = await findApplication(ctx, ref);
        const out = await apps.decide(ctx.client, { guild: ctx.guild, appId: app.id, reviewer: ctx.member, accept, reason }).catch(said);
        await apps.refreshCard(ctx.client, out.app, out.form).catch(() => undefined);
        return ctx.ok(`${accept ? 'Accepted' : 'Denied'} <@${out.app.userId}>'s **${out.form.title}** application (#${out.app.id}).${out.notes.length ? `\n${out.notes.join('\n')}` : ''}`);
    };
}

async function view(ctx) {
    guildOnly(ctx);
    const ref = isSlash(ctx) ? (await readCommandOptions(ctx, [APP])).application : ctx.args[0];
    const app = await findApplication(ctx, ref);
    const form = await apps.formById(app.formId);
    if (!form)
        throw new NotFoundError('That application form was deleted.');
    if (!apps.isReviewer(ctx.member, form))
        throw new PermissionError(`Only staff who review **${form.title}** applications can read them.`);
    return sendBody(ctx, await apps.reviewMessage(ctx.client, ctx.guild, app, form), { privately: true });
}

async function history(ctx) {
    guildOnly(ctx);
    const user = isSlash(ctx) ? (await readCommandOptions(ctx, [WHO])).user : await ctx.resolveUser(0, { fallbackToAuthor: false });
    const forms = await apps.listForms(ctx.guild.id);
    const own = user.id === ctx.author.id;
    if (!own && !apps.isManager(ctx.member) && !forms.some((f) => apps.isReviewer(ctx.member, f)))
        throw new PermissionError('Only staff who review applications can see other people\'s.');
    const rows = await apps.historyOf(ctx.guild.id, user.id);
    if (!rows.length)
        return ctx.ok(`${own ? 'You have' : `<@${user.id}> has`} no applications here.`);
    const titles = new Map(forms.map((f) => [f.id, f.title]));
    const word = { in_progress: 'being filled in', pending: 'waiting', accepted: 'accepted', denied: 'denied', cancelled: 'cancelled', expired: 'timed out' };
    const lines = rows.map((a) => {
        const by = a.reviewerId && (a.status === 'accepted' || a.status === 'denied') ? ` by <@${a.reviewerId}>` : '';
        const when = a.decidedAt ?? a.submittedAt ?? a.createdAt;
        return `**#${a.id}** ${titles.get(a.formId) ?? 'Deleted form'} · ${word[a.status] ?? a.status}${by} <t:${Math.floor(new Date(when).getTime() / 1000)}:R>${a.reason ? `\n-# ${a.reason.slice(0, 150)}` : ''}`;
    });
    return ctx.send({ title: `Applications · ${user.username}`, description: lines.join('\n') });
}

/** Premium: how many apply, how many get in, how long they wait and who does the reviewing. */
async function stats(ctx) {
    guildOnly(ctx);
    const ref = await formRef(ctx);
    const forms = await apps.listForms(ctx.guild.id);
    if (!apps.isManager(ctx.member) && !forms.some((f) => apps.isReviewer(ctx.member, f)))
        throw new PermissionError('Only staff who review applications can see the numbers.');
    const form = ref ? await mustFind(ctx, ref) : null;
    const s = await apps.statsOf(ctx.guild.id, form?.id ?? null);
    if (!s.sent && !s.abandoned)
        return ctx.ok(form ? `Nobody has applied with **${form.title}** yet.` : 'Nobody has applied here yet.');
    const span = (ms) => (ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : ms < 172_800_000 ? `${(ms / 3_600_000).toFixed(1)} hours` : `${(ms / 86_400_000).toFixed(1)} days`);
    const pct = (x) => `${Math.round(x * 100)}%`;
    const started = s.sent + s.abandoned;
    const how = { form: 'pop-up form', dm: 'DMs', ticket: 'ticket' };
    return ctx.send({
        title: `Application stats · ${form ? form.title : 'every form'}`,
        fields: [
            { name: 'Sent', value: `**${s.sent}** in total\n${s.week} this week · ${s.month} in 30 days`, inline: true },
            { name: 'Decided', value: `**${s.accepted}** accepted · **${s.denied}** denied${s.acceptRate === null ? '' : `\n${pct(s.acceptRate)} get in`}`, inline: true },
            { name: 'Waiting', value: s.pending ? `**${s.pending}** to review${s.oldestPendingAt ? `\nOldest sent <t:${Math.floor(s.oldestPendingAt / 1000)}:R>` : ''}` : 'Nothing to review', inline: true },
            { name: 'Time to a decision', value: s.medianWaitMs === null ? 'None decided yet' : `**${span(s.medianWaitMs)}** for the middle one`, inline: true },
            { name: 'Gave up', value: started ? `**${s.abandoned}** cancelled or timed out\n${pct(s.abandoned / started)} of those started` : 'None', inline: true },
            { name: 'How they applied', value: Object.entries(s.byMode).filter(([, n]) => n).map(([m, n]) => `${how[m] ?? m}: **${n}**`).join('\n') || 'None', inline: true },
            ...(s.reviewers.length ? [{ name: 'Reviewers', value: s.reviewers.map((r) => `<@${r.id}> · **${r.accepted + r.denied}** decided (${r.accepted} in, ${r.denied} out)`).join('\n') }] : []),
        ],
    });
}

async function cancel(ctx) {
    guildOnly(ctx);
    const ref = await formRef(ctx);
    const forms = await apps.listForms(ctx.guild.id);
    const form = ref ? await mustFind(ctx, ref) : null;
    const mine = (await apps.historyOf(ctx.guild.id, ctx.author.id, 30))
        .filter((a) => (a.status === 'in_progress' || a.status === 'pending') && (!form || a.formId === form.id));
    if (!mine.length)
        throw new NotFoundError(form ? `You have no **${form.title}** application to cancel.` : 'You have no application to cancel.');
    for (const app of mine)
        await apps.cancelApp(ctx.client, app, { quiet: true });
    const names = [...new Set(mine.map((a) => forms.find((f) => f.id === a.formId)?.title ?? 'application'))];
    return ctx.ok(`Cancelled your ${names.map((n) => `**${n}**`).join(', ')} application${mine.length === 1 ? '' : 's'}.`);
}

const manage = { userPermissions: [PermissionFlagsBits.ManageGuild] };
export const apply = defineCommand({
    name: 'apply',
    aliases: ['application', 'applications', 'apps'],
    module: 'Tickets',
    description: 'Staff applications: apply, or set them up with a pop-up form, DMs or a ticket',
    usage: 'apply [form]',
    // Slash has `/ticket apply start`; the bare root is the typed shortcut.
    slashRun: false,
    examples: ['apply', 'apply staff', 'apply config', 'apply panel staff #apply-here', 'apply accept 12 Welcome to the team!', 'apply deny @user Not active enough yet'],
    slashOptions: [FORM],
    execute: start,
    subcommands: {
        start: {
            name: 'start', module: 'Tickets',
            description: 'Apply for something in this server',
            usage: 'apply start [form]', examples: ['apply start staff'],
            slashOptions: [FORM], execute: start,
        },
        config: {
            name: 'config', aliases: ['setup', 'settings', 'edit', 'customise', 'customize'], module: 'Tickets', ...manage,
            description: 'Set up applications: questions, how people apply, log channel, reviewers, roles, rules',
            usage: 'apply config [form]', examples: ['apply config', 'apply config staff'],
            slashOptions: [FORM], execute: config,
        },
        create: {
            name: 'create', aliases: ['new', 'add', 'make'], module: 'Tickets', ...manage,
            description: 'Make a new application form',
            usage: 'apply create <name> [title]', examples: ['apply create staff Staff application', 'apply create partner'],
            slashOptions: [{ ...FORM, required: true, description: 'The name people type (like staff)' }, TITLE], execute: create,
        },
        delete: {
            name: 'delete', aliases: ['remove', 'del'], module: 'Tickets', ...manage,
            description: 'Delete a form and its applications (asks first)',
            usage: 'apply delete <form>', examples: ['apply delete partner'],
            slashOptions: [{ ...FORM, required: true }], execute: remove,
        },
        list: {
            name: 'list', aliases: ['forms', 'all'], module: 'Tickets',
            description: 'The application forms in this server',
            usage: 'apply list', execute: list,
        },
        panel: {
            name: 'panel', aliases: ['post', 'button'], module: 'Tickets', ...manage,
            description: 'Post the Apply button for a form',
            usage: 'apply panel <form> [#channel]', examples: ['apply panel staff', 'apply panel staff #applications'],
            slashOptions: [{ ...FORM, required: true }, WHERE], execute: panel,
        },
        accept: {
            name: 'accept', aliases: ['approve', 'yes'], module: 'Tickets',
            description: 'Accept an application (reviewers)',
            usage: 'apply accept <number or @user> [reason]', examples: ['apply accept 12 Welcome to the team!', 'apply accept @user'],
            slashOptions: [APP, REASON], execute: decision(true),
        },
        deny: {
            name: 'deny', aliases: ['reject', 'decline', 'no'], module: 'Tickets',
            description: 'Deny an application (reviewers)',
            usage: 'apply deny <number or @user> [reason]', examples: ['apply deny 12 Not active enough yet', 'apply deny @user'],
            slashOptions: [APP, REASON], execute: decision(false),
        },
        view: {
            name: 'view', aliases: ['show', 'read', 'open'], module: 'Tickets',
            description: 'Read an application (reviewers)',
            usage: 'apply view <number or @user>', examples: ['apply view 12'],
            slashOptions: [APP], execute: view,
        },
        history: {
            name: 'history', aliases: ['user', 'past'], module: 'Tickets',
            description: "Someone's applications here (reviewers, or your own)",
            usage: 'apply history <user>', examples: ['apply history @user'],
            slashOptions: [WHO], execute: history,
        },
        stats: {
            name: 'stats', aliases: ['numbers', 'analytics'], module: 'Tickets', premium: true,
            description: 'Premium: how many apply, how many get in and how long they wait',
            usage: 'apply stats [form]', examples: ['apply stats', 'apply stats staff'],
            slashOptions: [FORM], execute: stats,
        },
        cancel: {
            name: 'cancel', aliases: ['withdraw', 'stop'], module: 'Tickets',
            description: 'Cancel your own application',
            usage: 'apply cancel [form]', examples: ['apply cancel', 'apply cancel staff'],
            slashOptions: [FORM], execute: cancel,
        },
    },
});
