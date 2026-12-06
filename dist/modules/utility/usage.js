/**
 * `/settings usage`: how much someone uses bounty.
 *
 * Every command that finishes is counted for the person who ran it: a running total, a count per
 * day (UTC) and a count per command. The counts wait in memory and are written out in one go every
 * half minute (and at shutdown), so counting never adds a database round trip to a command and the
 * database can sleep while nobody is using the bot.
 *
 * The panel shows the totals, a streak, today's AI allowance, the last seven days and the person's
 * most used commands. It is visible to the channel but only its owner can use the controls.
 */
import { MessageFlags } from 'discord.js';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { cid } from '../../core/client.js';
import { emoji } from '../../core/emoji.js';
import { logger } from '../../core/logger.js';
import { db, schema } from '../../db/index.js';
import { btn, menu, num, ownerOnly, plain, sheet, spark, stamp } from '../../core/sheet.js';
import { allowanceText } from '../ai/shared.js';

const NS = 'usage';
const FLUSH_MS = 30_000;
/** If the database stays out, stop holding more than this many separate counters. */
const MAX_PENDING = 20_000;
const DAY = 86_400_000;
const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/* ---------------------------------------------------------------- counting */
export class UsageEngine {
    client;
    /** "user\nday\ncommand" → how many since the last write. */
    pending = new Map();
    timer = null;
    writing = null;
    constructor(client) {
        this.client = client;
    }
    /** Counts one finished command. Never throws and never waits. */
    note(userId, path) {
        try {
            const command = String(path ?? '').replace(/\./g, ' ').trim().slice(0, 64);
            if (!userId || !command)
                return;
            const key = `${userId}\n${dayKey()}\n${command}`;
            if (!this.pending.has(key) && this.pending.size >= MAX_PENDING)
                return;
            this.pending.set(key, (this.pending.get(key) ?? 0) + 1);
            if (!this.timer) {
                this.timer = setTimeout(() => {
                    this.timer = null;
                    void this.flush().catch((err) => logger.debug({ err: err?.message }, 'usage counts could not be written yet'));
                }, FLUSH_MS);
                this.timer.unref?.();
            }
        }
        catch { /* counting must never break a command */ }
    }
    /** Writes what is waiting. If it fails the counts go back in the queue for the next try. */
    async flush() {
        if (this.writing)
            await this.writing.catch(() => undefined);
        if (!this.pending.size)
            return;
        const batch = this.pending;
        this.pending = new Map();
        this.writing = this.write(batch).then(() => {
            // For the live count on rival.cx/stats (modules/stats/live.js).
            let n = 0;
            for (const v of batch.values())
                n += v;
            import('../stats/live.js').then((m) => m.noteWritten('commands', n)).catch(() => undefined);
        }, (err) => {
            for (const [key, n] of batch)
                this.pending.set(key, (this.pending.get(key) ?? 0) + n);
            throw err;
        }).finally(() => { this.writing = null; });
        return this.writing;
    }
    async write(batch) {
        const totals = new Map();
        const daily = new Map();
        const commands = new Map();
        const bump = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n);
        for (const [key, n] of batch) {
            const [userId, day, command] = key.split('\n');
            bump(totals, userId, n);
            bump(daily, `${userId}\n${day}`, n);
            bump(commands, `${userId}\n${command}`, n);
        }
        const T = schema.usageTotals;
        const D = schema.usageDaily;
        const C = schema.usageCommands;
        await db.transaction(async (tx) => {
            for (const rows of chunk([...totals].map(([userId, n]) => ({ userId, commands: n })), 500))
                await tx.insert(T).values(rows).onConflictDoUpdate({ target: T.userId, set: { commands: sql `${T.commands} + excluded.commands` } });
            for (const rows of chunk([...daily].map(([key, n]) => ({ userId: key.split('\n')[0], day: key.split('\n')[1], commands: n })), 500))
                await tx.insert(D).values(rows).onConflictDoUpdate({ target: [D.userId, D.day], set: { commands: sql `${D.commands} + excluded.commands` } });
            for (const rows of chunk([...commands].map(([key, n]) => ({ userId: key.split('\n')[0], command: key.split('\n')[1], uses: n })), 500))
                await tx.insert(C).values(rows).onConflictDoUpdate({ target: [C.userId, C.command], set: { uses: sql `${C.uses} + excluded.uses` } });
        });
    }
    /** Everything the panel shows for one person. Writes out waiting counts first so the numbers are current. */
    async read(userId, now = Date.now()) {
        await this.flush().catch(() => undefined);
        const T = schema.usageTotals;
        const D = schema.usageDaily;
        const C = schema.usageCommands;
        const [[total], days, top, [distinct]] = await Promise.all([
            db.select().from(T).where(eq(T.userId, userId)).limit(1),
            db.select({ day: D.day, commands: D.commands }).from(D)
                .where(and(eq(D.userId, userId), gte(D.day, dayKey(now - 400 * DAY)))).orderBy(desc(D.day)),
            db.select({ command: C.command, uses: C.uses }).from(C).where(eq(C.userId, userId)).orderBy(desc(C.uses), C.command).limit(10),
            db.select({ n: sql `count(*)::int` }).from(C).where(eq(C.userId, userId)),
        ]);
        return summarise({ total, days, top, distinct: distinct?.n ?? 0 }, now);
    }
}
/** Turns the stored rows into the panel's numbers. Kept apart from the database so it can be tested. */
export function summarise({ total, days, top, distinct }, now = Date.now()) {
    const byDay = new Map(days.map((d) => [String(d.day).slice(0, 10), Number(d.commands) || 0]));
    const today = dayKey(now);
    const month = today.slice(0, 7);
    let streak = 0;
    // A streak that has not been continued yet today still counts up to yesterday.
    for (let t = byDay.has(today) ? now : now - DAY; byDay.has(dayKey(t)); t -= DAY)
        streak += 1;
    return {
        total: Number(total?.commands) || 0,
        firstUsed: total?.firstUsedAt ?? null,
        today: byDay.get(today) ?? 0,
        month: [...byDay].filter(([day]) => day.startsWith(month)).reduce((n, [, c]) => n + c, 0),
        streak,
        week: Array.from({ length: 7 }, (_, i) => {
            const t = now - (6 - i) * DAY;
            return { name: new Date(t).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }), count: byDay.get(dayKey(t)) ?? 0 };
        }),
        top: top.map((r) => [r.command, Number(r.uses) || 0]),
        distinct,
    };
}

/* ------------------------------------------------------------------- panel */
function weekChart(week) {
    const col = (v) => {
        const text = String(v);
        const left = Math.floor((5 - text.length) / 2);
        return ' '.repeat(Math.max(left, 0)) + text + ' '.repeat(Math.max(5 - text.length - left, 0));
    };
    const bars = spark(week.map((d) => d.count));
    return ['```', week.map((d) => col(d.name)).join('').trimEnd(), week.map((d) => col(d.count)).join('').trimEnd(), bars.map(col).join('').trimEnd(), '```'].join('\n');
}

export function usagePanel(client, user, usage, allowance, view = 'overview', { update = false } = {}) {
    const id = (action, ...args) => cid.build(NS, action, user.id, ...args);
    const since = usage.firstUsed ? `using rival since ${stamp(usage.firstUsed, 'D')}` : 'just getting started';
    const s = sheet(client)
        .header('gi_stats', 'Your rival usage', `${plain(user.globalName ?? user.username)}  ·  ${since}`, { thumb: user.displayAvatarURL({ size: 256, extension: 'png' }) })
        .rule();
    if (!usage.total) {
        s.text(`${emoji('info2')}  Nothing counted yet. Every command you run from now on shows up here.`);
    }
    else {
        s.text([
            `${emoji('bolt')}  **${num(usage.total)}**  command${usage.total === 1 ? '' : 's'} all time`,
            `${emoji('calendar')}  **${num(usage.month)}**  this month  ·  **${num(usage.today)}**  today`,
            `${emoji('fire')}  **${usage.streak}**-day streak  ·  ${num(usage.distinct)} different command${usage.distinct === 1 ? '' : 's'}`,
        ].join('\n'));
    }
    s.rule().text(allowance).rule();
    if (view === 'top') {
        const rows = usage.top.map(([name, uses], i) => `\`${String(i + 1).padStart(2)}\`  **${plain(name)}**  ${num(uses)}  ·  ${Math.round(100 * uses / Math.max(1, usage.total))}%`);
        s.text(`${emoji('trophy')}  **Most used**\n${rows.join('\n') || '-# Nothing yet.'}`);
    }
    else {
        s.text(`${emoji('chart')}  **Last 7 days**\n${weekChart(usage.week)}`);
        if (usage.top.length)
            s.text(`${emoji('trophy')}  **Favourite**  ${plain(usage.top[0][0])}  ·  ${num(usage.top[0][1])} use${usage.top[0][1] === 1 ? '' : 's'}`);
    }
    return s.rule({ large: true })
        .row(menu({
            id: id('view'), placeholder: 'Choose a view',
            options: [
                { label: 'Overview', value: 'overview', about: 'Totals, AI allowance and the last 7 days', icon: 'gi_stats', chosen: view !== 'top' },
                { label: 'Most used', value: 'top', about: 'Your top 10 commands', icon: 'trophy', chosen: view === 'top' },
            ],
        }))
        .row(btn({ id: id('refresh', view), label: 'Refresh', icon: 'reset' }), btn({ id: id('ai'), label: 'AI settings', icon: 'settings' }))
        .footer('Counted from the day this was added to rival. Days are UTC.')
        .payload({ update });
}

/** The whole message for one person, read fresh. */
export async function buildUsage(client, user, view = 'overview', opts = {}) {
    const [usage, allowance] = await Promise.all([client.usage.read(user.id), allowanceText(user.id)]);
    return usagePanel(client, user, usage, allowance, view, opts);
}

export function registerUsage(client) {
    client.registerComponent({
        namespace: NS,
        anywhere: true,
        async execute(interaction, [action, ownerId, view]) {
            if (!(await ownerOnly(interaction, ownerId, 'Run `/settings usage` to see your own.')))
                return;
            if (action === 'open' && interaction.isButton()) {
                const body = await buildUsage(client, interaction.user);
                await interaction.reply({ ...body, flags: body.flags | MessageFlags.Ephemeral });
                return;
            }
            if (action === 'ai' && interaction.isButton()) {
                const { openAiConfig } = await import('../ai/config.js');
                await openAiConfig(interaction);
                return;
            }
            const next = action === 'view' && interaction.isStringSelectMenu() ? interaction.values[0] : view;
            await interaction.deferUpdate();
            await interaction.editReply(await buildUsage(client, interaction.user, next === 'top' ? 'top' : 'overview', { update: true }));
        },
    });
}

/** `settings usage`, and what `ai limits` shows. */
export const usageCommand = {
    name: 'usage', aliases: ['stats', 'mystats', 'myusage'], module: 'Utility', dmSafe: true,
    description: 'How much you use bounty: commands run, your streak and what is left of today\'s AI',
    usage: 'settings usage',
    cooldown: { uses: 4, windowMs: 20_000 },
    execute: async (ctx) => ctx.send(await buildUsage(ctx.client, ctx.author)),
};
