/**
 * Copies bounty's old database into the one it runs on now, once (hesis, 2026-12-03: "the live stats, how do we
 * restore them"). The old Neon project ran out of its free hours on 30 November and bounty moved to a new, empty one
 * (see the Project doc claude/bounty-database-switch.md).
 *
 * How to use it: put the old project's address in the bot's .env as OLD_DATABASE_URL (the person who owns it enters
 * it; it is never written anywhere else) and restart. A minute after start the copy runs in the background, logs what
 * it did per table, and records itself in db_merges so it never runs twice. Then take OLD_DATABASE_URL out again.
 * The old project is only read, never changed.
 *
 * What wins:
 *  - Counters ADD (old total + what was counted since the switch): commands run, messages, reactions, voice time,
 *    busy hours, XP and message counts, coins. That is what puts the live stats back where they were and carries on.
 *  - Everything else: what is already in the new database wins (a setting changed since the switch is kept); old
 *    rows only fill what is missing.
 *  - Rows with a running number (cases, tickets, giveaways…): the old ones get numbers after the new ones, and every
 *    row pointing at them is moved along with them, so nothing is overwritten and links stay right.
 * A row that can't go in (it clashes with one made since, or points at something that couldn't) is skipped and
 * counted; the copy never stops halfway because of one row.
 */
import pg from 'pg';
import { connectionSettings } from './index.js';
import { logger } from '../core/logger.js';

const NAME = 'old-neon-2026-11-30';
const BATCH = 500;

/** table → { column: how }. 'add' sums, 'max' keeps the larger, 'min' the earlier, 'merge' joins JSON objects. */
const COUNTERS = {
    usage_totals: { commands: 'add', first_used_at: 'min' },
    usage_daily: { commands: 'add' },
    activity_messages: { count: 'add' },
    activity_reactions: { count: 'add' },
    activity_hours: { count: 'add' },
    activity_voice: { seconds: 'add', longest: 'max' },
    activity_voice_channels: { seconds: 'add' },
    level_users: { xp: 'add', messages: 'add', level: 'max', last_message_at: 'max' },
    economy_users: { wallet: 'add', bank: 'add', total_earned: 'add', total_gambled: 'add', streak: 'max', bank_limit: 'max', items: 'merge' },
};
const SKIP = new Set(['__drizzle_migrations', 'db_merges']);

const q = (name) => `"${String(name).replace(/"/g, '""')}"`;

async function shape(client) {
    const tables = (await client.query(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)).rows.map((r) => r.table_name);
    const cols = (await client.query(`select table_name, column_name, data_type, column_default from information_schema.columns where table_schema = 'public' order by ordinal_position`)).rows;
    const pks = (await client.query(`
        select c.relname as table_name, a.attname as column_name
        from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey)
        where i.indisprimary and n.nspname = 'public'`)).rows;
    const fks = (await client.query(`
        select cl.relname as table_name, att.attname as column_name, fcl.relname as ref_table, fatt.attname as ref_column
        from pg_constraint con
        join pg_class cl on cl.oid = con.conrelid join pg_namespace n on n.oid = cl.relnamespace
        join pg_class fcl on fcl.oid = con.confrelid
        join lateral unnest(con.conkey, con.confkey) as k(col, fcol) on true
        join pg_attribute att on att.attrelid = con.conrelid and att.attnum = k.col
        join pg_attribute fatt on fatt.attrelid = con.confrelid and fatt.attnum = k.fcol
        where con.contype = 'f' and n.nspname = 'public'`)).rows;
    const out = new Map();
    for (const t of tables)
        out.set(t, { columns: [], types: {}, pk: [], serial: [], fks: [] });
    for (const c of cols) {
        const t = out.get(c.table_name);
        if (!t)
            continue;
        t.columns.push(c.column_name);
        t.types[c.column_name] = c.data_type;
        t.defaults ??= {};
        t.defaults[c.column_name] = c.column_default;
        if (String(c.column_default ?? '').startsWith('nextval('))
            t.serial.push(c.column_name);
    }
    for (const p of pks)
        out.get(p.table_name)?.pk.push(p.column_name);
    for (const f of fks)
        out.get(f.table_name)?.fks.push(f);
    return out;
}

/** Parents before children. */
function order(tables) {
    const done = new Set();
    const list = [];
    const visit = (name, seen = new Set()) => {
        if (done.has(name) || seen.has(name) || !tables.has(name))
            return;
        seen.add(name);
        for (const f of tables.get(name).fks)
            if (f.ref_table !== name)
                visit(f.ref_table, seen);
        done.add(name);
        list.push(name);
    };
    for (const name of tables.keys())
        visit(name);
    return list;
}

function updateClause(table, columns, how) {
    const sets = [];
    for (const c of columns) {
        const rule = how[c];
        if (rule === 'add')
            sets.push(`${q(c)} = coalesce(${q(table)}.${q(c)}, 0) + coalesce(excluded.${q(c)}, 0)`);
        else if (rule === 'max')
            sets.push(`${q(c)} = greatest(${q(table)}.${q(c)}, excluded.${q(c)})`);
        else if (rule === 'min')
            sets.push(`${q(c)} = least(${q(table)}.${q(c)}, excluded.${q(c)})`);
        else if (rule === 'merge')
            sets.push(`${q(c)} = coalesce(excluded.${q(c)}, '{}'::jsonb) || coalesce(${q(table)}.${q(c)}, '{}'::jsonb)`);
    }
    return sets.join(', ');
}

/**
 * Second pass (2026-12-03, after the first copy): on 30 November bounty had already made blank rows for most servers
 * (`guilds` and other per-server settings), so "new rows win" kept those blanks and the old settings were skipped
 * (210 servers' prefixes, colours and the rest). This pass goes over every table without counters or running
 * numbers again and, where a row exists in both, takes the old value for each column the new row still has at its
 * default. A value someone actually changed since the switch stays. Counters and numbered rows are left alone, so
 * nothing is added twice. Runs once, recorded in db_merges like the first.
 */
const FILL = 'old-neon-2026-11-30-fill';
export async function fillDefaultsFromOld(newPool) {
    const url = process.env.OLD_DATABASE_URL;
    if (!url)
        return;
    const mark = await newPool.query(`select done_at from db_merges where name = $1`, [FILL]).catch(() => null);
    if (!mark || mark.rows.length)
        return;
    const RAW = new Set([114, 3802, 1082, 1114, 1184]);
    const types = { getTypeParser: (oid, format) => (RAW.has(oid) ? (v) => v : pg.types.getTypeParser(oid, format)) };
    const old = new pg.Client({ ...connectionSettings(url), types });
    try {
        await old.connect();
    }
    catch (err) {
        logger.warn({ err: err?.message }, 'old database fill: could not reach OLD_DATABASE_URL');
        return;
    }
    const started = Date.now();
    try {
        const [from, to] = await Promise.all([shape(old), shape(newPool)]);
        let tablesDone = 0, filled = 0;
        for (const [name, t] of to) {
            if (!from.has(name) || SKIP.has(name) || COUNTERS[name] || t.serial.length || !t.pk.length)
                continue;
            const columns = t.columns.filter((c) => from.get(name).columns.includes(c));
            const fillable = columns.filter((c) => !t.pk.includes(c) && !/now\(\)|CURRENT_TIMESTAMP|nextval\(/i.test(String(t.defaults?.[c] ?? '')));
            if (!fillable.length)
                continue;
            // The column's default as SQL; a column without one counts as default when it is null.
            const isDefault = (c) => (t.defaults?.[c] != null
                ? `(${q(name)}.${q(c)} is null or ${q(name)}.${q(c)} = (${t.defaults[c]}))`
                : `${q(name)}.${q(c)} is null`);
            const set = fillable.map((c) => `${q(c)} = case when ${isDefault(c)} then excluded.${q(c)} else ${q(name)}.${q(c)} end`).join(', ');
            const json = columns.filter((c) => t.types[c] === 'json' || t.types[c] === 'jsonb');
            const orderBy = t.pk.map(q).join(', ');
            let offset = 0, n = 0;
            for (;;) {
                const batch = (await old.query(`select ${columns.map(q).join(', ')} from ${q(name)} order by ${orderBy} limit ${BATCH} offset ${offset}`)).rows;
                if (!batch.length)
                    break;
                offset += batch.length;
                const rows = batch.map((row) => columns.map((c) => (row[c] != null && json.includes(c) && typeof row[c] !== 'string' ? JSON.stringify(row[c]) : row[c])));
                const write = (list) => {
                    const params = [];
                    const values = list.map((vals) => `(${vals.map((v) => { params.push(v); return `$${params.length}`; }).join(', ')})`).join(', ');
                    return newPool.query(`insert into ${q(name)} (${columns.map(q).join(', ')}) values ${values} on conflict (${t.pk.map(q).join(', ')}) do update set ${set}`, params);
                };
                const res = await write(rows).catch(() => null);
                if (res)
                    n += res.rowCount ?? 0;
                else
                    for (const one of rows)
                        n += (await write([one]).catch(() => null))?.rowCount ?? 0;
            }
            tablesDone += 1;
            filled += n;
            if (n)
                logger.info({ table: name, rows: n }, 'old database fill: table done');
        }
        await newPool.query(`insert into db_merges (name, done_at, report) values ($1, now(), $2) on conflict (name) do nothing`, [FILL, JSON.stringify({ tables: tablesDone, rows: filled })]);
        logger.info({ tables: tablesDone, rows: filled, seconds: Math.round((Date.now() - started) / 1000) }, 'old database fill finished; take OLD_DATABASE_URL out of .env');
    }
    catch (err) {
        logger.error({ err: err?.message }, 'old database fill stopped; it runs again on the next start');
    }
    finally {
        await old.end().catch(() => undefined);
    }
}

export async function mergeOldDatabase(newPool) {
    const url = process.env.OLD_DATABASE_URL;
    if (!url)
        return;
    const mark = await newPool.query(`select done_at from db_merges where name = $1`, [NAME]).catch(() => null);
    if (!mark) {
        logger.warn('old database copy: the db_merges table is missing, so it did not run');
        return;
    }
    if (mark.rows.length) {
        logger.info({ doneAt: mark.rows[0].done_at }, 'old database copy already done');
        return fillDefaultsFromOld(newPool);
    }
    // Dates as written (no shift into the server's time zone), JSON kept as text so it goes back in unchanged.
    const RAW = new Set([114, 3802, 1082, 1114, 1184]); // json, jsonb, date, timestamp, timestamptz
    const types = { getTypeParser: (oid, format) => (RAW.has(oid) ? (v) => v : pg.types.getTypeParser(oid, format)) };
    const old = new pg.Client({ ...connectionSettings(url), types });
    try {
        await old.connect();
    }
    catch (err) {
        logger.warn({ err: err?.message }, 'old database copy: could not reach OLD_DATABASE_URL');
        return;
    }
    const started = Date.now();
    const report = {};
    try {
        const [from, to] = await Promise.all([shape(old), shape(newPool)]);
        const tables = new Map([...to].filter(([name]) => from.has(name) && !SKIP.has(name)));
        // Old running numbers move past the new ones: offset per (table, column).
        const shift = new Map();
        for (const [name, t] of tables)
            for (const col of t.serial) {
                const r = await newPool.query(`select coalesce(max(${q(col)}), 0)::bigint as n from ${q(name)}`);
                const n = Number(r.rows[0].n);
                if (n > 0)
                    shift.set(`${name}.${col}`, n);
            }
        const doneTables = new Set((await newPool.query(`select name from db_merges where name like $1`, [`${NAME}:%`])).rows.map((x) => x.name.slice(NAME.length + 1)));
        for (const name of order(tables)) {
            if (doneTables.has(name))
                continue;
            const t = tables.get(name);
            const columns = t.columns.filter((c) => from.get(name).columns.includes(c));
            const how = COUNTERS[name] ?? {};
            const moves = {};
            for (const c of t.serial)
                if (shift.has(`${name}.${c}`))
                    moves[c] = shift.get(`${name}.${c}`);
            for (const f of t.fks)
                if (shift.has(`${f.ref_table}.${f.ref_column}`))
                    moves[f.column_name] = shift.get(`${f.ref_table}.${f.ref_column}`);
            const set = Object.keys(how).length && t.pk.length ? updateClause(name, columns.filter((c) => how[c]), how) : '';
            const conflict = set ? `on conflict (${t.pk.map(q).join(', ')}) do update set ${set}` : 'on conflict do nothing';
            const json = columns.filter((c) => t.types[c] === 'json' || t.types[c] === 'jsonb');
            const orderBy = (t.pk.length ? t.pk : columns.slice(0, 1)).map(q).join(', ');
            let copied = 0, skipped = 0, offset = 0;
            // Each table in one transaction, marked done inside it: a copy cut short (a restart) never adds a counter
            // twice, it starts that table again from nothing.
            const tx = await newPool.connect();
            await tx.query('begin');
            try {
            for (;;) {
                const batch = (await old.query(`select ${columns.map(q).join(', ')} from ${q(name)} order by ${orderBy} limit ${BATCH} offset ${offset}`)).rows;
                if (!batch.length)
                    break;
                offset += batch.length;
                const rows = batch.map((row) => columns.map((c) => {
                    let v = row[c];
                    if (v != null && moves[c] != null)
                        v = String(BigInt(v) + BigInt(moves[c]));
                    if (v != null && json.includes(c) && typeof v !== 'string')
                        v = JSON.stringify(v);
                    return v;
                }));
                const insert = async (list) => {
                    const params = [];
                    const values = list.map((vals) => `(${vals.map((v) => { params.push(v); return `$${params.length}`; }).join(', ')})`).join(', ');
                    await tx.query('savepoint row_try');
                    try {
                        const res = await tx.query(`insert into ${q(name)} (${columns.map(q).join(', ')}) values ${values} ${conflict}`, params);
                        await tx.query('release savepoint row_try');
                        return res;
                    }
                    catch (err) {
                        await tx.query('rollback to savepoint row_try');
                        throw err;
                    }
                };
                try {
                    const res = await insert(rows);
                    copied += res.rowCount ?? 0;
                    skipped += rows.length - (res.rowCount ?? 0);
                }
                catch {
                    // One bad row spoils a batch: go one by one.
                    for (const one of rows) {
                        const res = await insert([one]).catch(() => null);
                        if (res?.rowCount)
                            copied += 1;
                        else
                            skipped += 1;
                    }
                }
            }
            await tx.query(`insert into db_merges (name, done_at, report) values ($1, now(), $2) on conflict (name) do nothing`, [`${NAME}:${name}`, JSON.stringify({ copied, skipped })]);
            await tx.query('commit');
            }
            catch (err) {
                await tx.query('rollback').catch(() => undefined);
                throw err;
            }
            finally {
                tx.release();
            }
            for (const col of t.serial)
                await newPool.query(`select setval(pg_get_serial_sequence($1, $2), greatest((select coalesce(max(${q(col)}), 0) from ${q(name)}), 1))`, [name, col]).catch(() => undefined);
            report[name] = { copied, skipped };
            if (offset)
                logger.info({ table: name, copied, skipped, counted: Object.keys(how).length ? 'added together' : 'new rows win' }, 'old database copy: table done');
        }
        await newPool.query(`insert into db_merges (name, done_at, report) values ($1, now(), $2) on conflict (name) do nothing`, [NAME, JSON.stringify(report)]);
        logger.info({ tables: Object.keys(report).length, seconds: Math.round((Date.now() - started) / 1000) }, 'old database copy finished; take OLD_DATABASE_URL out of .env');
    }
    catch (err) {
        logger.error({ err: err?.message }, 'old database copy stopped; nothing was marked done, so it runs again on the next start');
    }
    finally {
        await old.end().catch(() => undefined);
    }
}
