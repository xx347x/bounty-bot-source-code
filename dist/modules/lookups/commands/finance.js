/**
 * Finance.
 *
 * Money maths: loans and mortgages, interest, growth, savings, tips, VAT,
 * pay, discounts, margins, break-even, retirement, debt payoff and renting
 * versus buying. Pure JavaScript. Nothing is fetched, nothing is stored, no
 * keys, no packages. Every answer is arithmetic on the numbers you type, and
 * the projections say which assumptions they use. Information only, not
 * financial advice.
 *
 * Amounts can carry a currency sign and commas (£1,200), or a k or m (12k,
 * 1.5m). Rates are percent a year (5 or 5%). Terms are years (25) or 25y,
 * 300m for months. The sign you type (£, $ or €) is the one used in the
 * answer; with none, it is £. Typed-only: the slash list is full.
 */
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';

const SIGNS = '£$€¥₹';
const MAX_MONEY = 1e12;
const sym = (a) => { for (const x of a) {
    const m = new RegExp(`[${SIGNS}]`).exec(x);
    if (m)
        return m[0];
} return '£'; };
const fmt = (n, d = 2) => n.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (s, n) => `${n < 0 ? '−' : ''}${s}${fmt(Math.abs(n))}`;
const pct = (n, d = 2) => `${fmt(n, d)}%`;
/** "£1,200", "12k", "1.5m", "5%" -> number. */
function parse(raw, what, { min = 0, max = MAX_MONEY, allowZero = true } = {}) {
    const t = String(raw ?? '').trim().toLowerCase().replace(new RegExp(`[${SIGNS},%\\s]`, 'g'), '');
    const m = /^(-?\d*\.?\d+)([km]?)$/.exec(t);
    if (!m)
        throw new UsageError(`${what} should be a number, like 2500, 12k or £1,200.`);
    const v = Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1);
    if (!Number.isFinite(v))
        throw new UsageError(`${what} should be a number.`);
    if (v < min || v > max || (!allowZero && v === 0))
        throw new UsageError(`${what} should be ${allowZero ? '' : 'more than 0 and '}between ${min.toLocaleString('en-GB')} and ${max.toLocaleString('en-GB')}.`);
    return v;
}
const money$ = (raw, what, o = {}) => parse(raw, what, { min: 0, ...o });
const rate = (raw, what = 'The rate') => parse(raw, what, { min: 0, max: 1000 });
/** A term in months: 25 or 25y = years, 300m / 300mo = months. */
function term(raw, what = 'The term') {
    const t = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '');
    const m = /^(\d*\.?\d+)(y|yr|yrs|year|years|m|mo|mos|month|months)?$/.exec(t);
    if (!m)
        throw new UsageError(`${what} should be years (25 or 25y) or months (300m).`);
    const months = Math.round(Number(m[1]) * (m[2] && m[2][0] === 'm' ? 1 : 12));
    if (months < 1 || months > 1200)
        throw new UsageError(`${what} should be between 1 month and 100 years.`);
    return months;
}
const need = (a, n, usage) => { if (a.filter((x) => x !== '').length < n)
    throw new UsageError(`Usage: ${usage}`); };
const years = (m) => (m % 12 === 0 ? `${m / 12} year${m === 12 ? '' : 's'}` : m < 12 ? `${m} month${m === 1 ? '' : 's'}` : `${Math.floor(m / 12)} years ${m % 12} months`);
const head = (t) => `${emoji('chart_green')} **${t}**`;
const NOTE = '-# Arithmetic on what you typed, for information only. It is not financial advice.';
/** Fixed monthly payment for a loan. */
const payment = (P, annual, n) => { const r = annual / 1200; return r === 0 ? P / n : (P * r) / (1 - (1 + r) ** -n); };

const S = {};
const def = (name, aliases, description, usage, example, fn) => {
    S[name] = { name, aliases, module: 'Lookups', description, usage: `finance ${usage}`, examples: [`finance ${example}`],
        execute: async (ctx) => ctx.reply(String(fn(ctx.args.filter((x) => x !== ''), ctx))) };
};

def('loan', ['payment', 'repayment'], 'Monthly payment and total interest on a loan', 'loan <amount> <rate%> <term>', 'loan 10000 6 5y', (a) => {
    need(a, 3, 'finance loan <amount> <rate%> <term>. Example: finance loan 10000 6 5y');
    const s = sym(a); const P = money$(a[0], 'The amount', { allowZero: false }); const r = rate(a[1]); const n = term(a[2]);
    const pay = payment(P, r, n); const total = pay * n;
    return `${head(`Loan of ${money(s, P)} at ${pct(r)} over ${years(n)}`)}\nMonthly payment: **${money(s, pay)}**\nTotal paid: **${money(s, total)}**\nTotal interest: **${money(s, total - P)}** (${pct(((total - P) / P) * 100, 1)} of the loan)\n${NOTE}`;
});
def('mortgage', ['mortgagecalc', 'amortisation', 'amortization'], 'Mortgage payment and a year-by-year balance', 'mortgage <price> <rate%> <term> [deposit or deposit%]', 'mortgage 300k 4.5 25 10%', (a) => {
    need(a, 3, 'finance mortgage <price> <rate%> <term> [deposit or deposit%]. Example: finance mortgage 300k 4.5 25 10%');
    const s = sym(a); const price = money$(a[0], 'The price', { allowZero: false }); const r = rate(a[1]); const n = term(a[2]);
    let dep = 0;
    if (a[3]) { dep = /%/.test(a[3]) ? (price * parse(a[3], 'The deposit', { max: 100 })) / 100 : money$(a[3], 'The deposit'); }
    if (dep >= price)
        throw new UsageError('The deposit has to be less than the price.');
    const P = price - dep; const pay = payment(P, r, n); const mr = r / 1200;
    let bal = P; const rows = [];
    for (let m = 1; m <= n; m += 1) {
        const int = bal * mr; const prin = Math.min(bal, pay - int); bal -= prin;
        if (m % 12 === 0 || m === n)
            rows.push([Math.ceil(m / 12), bal]);
    }
    const pick = rows.length <= 8 ? rows : [...rows.slice(0, 5), rows[Math.floor(rows.length / 2)], rows.at(-1)];
    const table = pick.map(([y, b]) => `Year ${String(y).padStart(3)}: ${money(s, Math.max(0, b))} left`).join('\n');
    return `${head(`Mortgage of ${money(s, P)} at ${pct(r)} over ${years(n)}`)}${dep ? `\nPrice ${money(s, price)}, deposit ${money(s, dep)} (${pct((dep / price) * 100, 1)})` : ''}\nMonthly payment: **${money(s, pay)}**\nTotal paid: **${money(s, pay * n)}**, of which interest **${money(s, pay * n - P)}**\n\`\`\`\n${table}\n\`\`\`\n${NOTE}`;
});
def('compound', ['compoundinterest', 'growth'], 'Compound interest, with optional monthly deposits', 'compound <start> <rate%> <years> [monthly deposit] [compounds a year]', 'compound 1000 5 10 100', (a) => {
    need(a, 3, 'finance compound <start> <rate%> <years> [monthly deposit] [compounds a year]. Example: finance compound 1000 5 10 100');
    const s = sym(a); const P = money$(a[0], 'The start amount'); const r = rate(a[1]); const y = parse(a[2], 'The years', { max: 100, allowZero: false });
    const dep = a[3] ? money$(a[3], 'The monthly deposit') : 0; const f = a[4] ? parse(a[4], 'Compounds a year', { min: 1, max: 365, allowZero: false }) : 12;
    const months = Math.round(y * 12); const per = r / 100 / f; let bal = P;
    for (let m = 1; m <= months; m += 1) {
        bal *= (1 + per) ** (f / 12);
        bal += dep;
    }
    const put = P + dep * months;
    return `${head(`${money(s, P)} at ${pct(r)} for ${years(months)}`)}\nCompounded ${f === 12 ? 'monthly' : f === 1 ? 'yearly' : `${f} times a year`}${dep ? `, with ${money(s, dep)} added each month` : ''}\nEnds at: **${money(s, bal)}**\nYou put in: ${money(s, put)} • interest earned: **${money(s, bal - put)}**\n${NOTE}`;
});
def('interest', ['simpleinterest', 'si'], 'Simple interest', 'interest <amount> <rate%> <term>', 'interest 5000 3.5 4y', (a) => {
    need(a, 3, 'finance interest <amount> <rate%> <term>. Example: finance interest 5000 3.5 4y');
    const s = sym(a); const P = money$(a[0], 'The amount'); const r = rate(a[1]); const n = term(a[2]);
    const i = (P * r * n) / 1200;
    return `${head(`Simple interest on ${money(s, P)} at ${pct(r)} for ${years(n)}`)}\nInterest: **${money(s, i)}**\nTotal: **${money(s, P + i)}**\n${NOTE}`;
});
def('roi', ['returnoninvestment', 'return'], 'Return on investment, and per year', 'roi <cost> <final value> [years]', 'roi 2000 2600 3', (a) => {
    need(a, 2, 'finance roi <cost> <final value> [years]. Example: finance roi 2000 2600 3');
    const s = sym(a); const c = money$(a[0], 'The cost', { allowZero: false }); const v = money$(a[1], 'The final value');
    const gain = v - c; const r = (gain / c) * 100; let extra = '';
    if (a[2]) { const y = term(a[2]) / 12; extra = `\nPer year (compound): **${pct(((v / c) ** (1 / y) - 1) * 100)}** over ${fmt(y, y % 1 ? 1 : 0)} year${y === 1 ? '' : 's'}`; }
    return `${head('Return on investment')}\nGain: **${money(s, gain)}** on ${money(s, c)}\nROI: **${pct(r)}**${extra}\n${NOTE}`;
});
def('cagr', ['annualgrowth', 'annualised'], 'Compound annual growth rate', 'cagr <start> <end> <years>', 'cagr 1000 1800 6', (a) => {
    need(a, 3, 'finance cagr <start> <end> <years>. Example: finance cagr 1000 1800 6');
    const s = sym(a); const p = money$(a[0], 'The start value', { allowZero: false }); const e = money$(a[1], 'The end value'); const y = term(a[2], 'The years') / 12;
    const g = ((e / p) ** (1 / y) - 1) * 100;
    return `${head('Compound annual growth rate')}\n${money(s, p)} to ${money(s, e)} over ${fmt(y, y % 1 ? 1 : 0)} year${y === 1 ? '' : 's'}: **${pct(g)} a year**\nTotal change: ${pct(((e - p) / p) * 100)}\n${NOTE}`;
});
def('inflation', ['purchasingpower', 'realvalue'], 'What money is worth after years of inflation', 'inflation <amount> <rate%> <years>', 'inflation 1000 3 10', (a) => {
    need(a, 3, 'finance inflation <amount> <rate%> <years>. Example: finance inflation 1000 3 10');
    const s = sym(a); const P = money$(a[0], 'The amount'); const r = rate(a[1]); const y = term(a[2], 'The years') / 12; const k = (1 + r / 100) ** y;
    return `${head(`${money(s, P)} with inflation at ${pct(r)} for ${fmt(y, y % 1 ? 1 : 0)} year${y === 1 ? '' : 's'}`)}\nSomething that costs ${money(s, P)} today costs about **${money(s, P * k)}** by then.\n${money(s, P)} saved today would buy only what **${money(s, P / k)}** buys now (it loses ${pct((1 - 1 / k) * 100, 1)} of its value).\n${NOTE}`;
});
def('savings', ['savinggoal', 'goal'], 'How long until you reach a savings goal', 'savings <goal> <saved so far> <monthly> [rate%]', 'savings 10000 1500 250 4', (a) => {
    need(a, 3, 'finance savings <goal> <saved so far> <monthly> [rate%]. Example: finance savings 10000 1500 250 4');
    const s = sym(a); const goal = money$(a[0], 'The goal', { allowZero: false }); const have = money$(a[1], 'The amount saved'); const mo = money$(a[2], 'The monthly saving'); const r = a[3] ? rate(a[3]) : 0;
    if (have >= goal)
        return `${head('Savings goal')}\nYou are already there: ${money(s, have)} against a goal of ${money(s, goal)}.`;
    if (mo === 0 && r === 0)
        throw new UsageError('With nothing saved each month and no interest, the goal is never reached.');
    let bal = have; let m = 0; const mr = r / 1200;
    while (bal < goal && m < 1200) { bal = bal * (1 + mr) + mo; m += 1; }
    if (bal < goal)
        return `${head('Savings goal')}\nAt that pace the goal is more than 100 years away.`;
    const when = new Date(); when.setUTCMonth(when.getUTCMonth() + m);
    return `${head(`Saving ${money(s, goal)}`)}\nStarting at ${money(s, have)}, adding ${money(s, mo)} a month${r ? ` at ${pct(r)} interest` : ''}\nYou get there in **${years(m)}**, around **${when.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}**.\n${NOTE}`;
});
def('splitbill', ['split', 'billsplit'], 'Split a bill between people, with a tip', 'splitbill <total> <people> [tip%]', 'splitbill 84.50 4 10', (a) => {
    need(a, 2, 'finance splitbill <total> <people> [tip%]. Example: finance splitbill 84.50 4 10');
    const s = sym(a); const total = money$(a[0], 'The total', { allowZero: false }); const n = parse(a[1], 'The number of people', { min: 1, max: 500, allowZero: false });
    if (!Number.isInteger(n))
        throw new UsageError('The number of people should be a whole number.');
    const t = a[2] ? parse(a[2], 'The tip', { max: 200 }) : 0; const tip = (total * t) / 100; const all = total + tip;
    return `${head(`Splitting ${money(s, total)} ${n} ways`)}\n${t ? `Tip ${pct(t, 1)}: ${money(s, tip)} • bill with tip: ${money(s, all)}\n` : ''}Each person pays: **${money(s, all / n)}**${Math.round((all / n) * 100) * n !== Math.round(all * 100) ? `\n-# Rounded to the penny, so the shares add up to ${money(s, Math.round((all / n) * 100) / 100 * n)}.` : ''}`;
});
def('tip', ['tipping', 'gratuity'], 'Tip amounts for a bill', 'tip <bill> [percent]', 'tip 42.80 12.5', (a) => {
    need(a, 1, 'finance tip <bill> [percent]. Example: finance tip 42.80 12.5');
    const s = sym(a); const b = money$(a[0], 'The bill', { allowZero: false });
    if (a[1]) { const p = parse(a[1], 'The percent', { max: 200 }); const t = (b * p) / 100; return `${head(`${pct(p, 1)} tip on ${money(s, b)}`)}\nTip: **${money(s, t)}**\nTotal: **${money(s, b + t)}**`; }
    return `${head(`Tips on ${money(s, b)}`)}\n${[10, 12.5, 15, 18, 20].map((p) => `${String(p).padStart(4)}%  tip ${money(s, (b * p) / 100)}  total ${money(s, b * (1 + p / 100))}`).join('\n')}`.replace(/^(.*\n)/, '$1```\n').concat('\n```');
});
def('vat', ['salestax', 'tax'], 'Add or remove VAT or sales tax', 'vat <amount> [rate%] [add|remove]', 'vat 120 20 remove', (a) => {
    need(a, 1, 'finance vat <amount> [rate%] [add|remove]. Example: finance vat 120 20 remove');
    const s = sym(a); const words = a.filter((x) => /^[a-z]+$/i.test(x)); const nums = a.filter((x) => !/^[a-z]+$/i.test(x));
    const remove = words.some((w) => /^(remove|rem|ex|excl|exclude|from|inc|incl|including|strip|out)$/i.test(w));
    const amt = money$(nums[0], 'The amount'); const r = nums[1] ? rate(nums[1]) : 20; const k = 1 + r / 100;
    return remove
        ? `${head(`Taking ${pct(r, 1)} VAT out of ${money(s, amt)}`)}\nBefore VAT: **${money(s, amt / k)}**\nVAT: **${money(s, amt - amt / k)}**`
        : `${head(`Adding ${pct(r, 1)} VAT to ${money(s, amt)}`)}\nVAT: **${money(s, amt * (k - 1))}**\nWith VAT: **${money(s, amt * k)}**\n-# To take VAT out of a price that already has it, add “remove”.`;
});
def('salary', ['pay', 'wage', 'hourly'], 'Hourly pay to yearly and back', 'salary <amount> [hourly|yearly] [hours=37.5] [weeks=52]', 'salary 15.50 hourly hours=40', (a) => {
    need(a, 1, 'finance salary <amount> [hourly|yearly] [hours=37.5] [weeks=52]. Example: finance salary 15.50 hourly hours=40');
    const s = sym(a); let hours = 37.5; let weeks = 52; let mode = ''; let amt;
    for (const x of a) {
        let m;
        if ((m = /^hours?=(.+)$/i.exec(x)))
            hours = parse(m[1], 'The hours a week', { max: 100, allowZero: false });
        else if ((m = /^weeks?=(.+)$/i.exec(x)))
            weeks = parse(m[1], 'The weeks a year', { max: 52, allowZero: false });
        else if (/^(h|hr|hour|hourly|ph|perhour)$/i.test(x))
            mode = 'h';
        else if (/^(y|yr|year|yearly|annual|annually|pa)$/i.test(x))
            mode = 'y';
        else if (amt === undefined)
            amt = money$(x, 'The amount', { allowZero: false });
    }
    if (amt === undefined)
        throw new UsageError('Give an amount, like: finance salary 15.50 hourly');
    const guessed = !mode; if (guessed)
        mode = amt < 500 ? 'h' : 'y';
    const year = mode === 'h' ? amt * hours * weeks : amt; const hour = year / (hours * weeks);
    return `${head(`${money(s, amt)} ${mode === 'h' ? 'an hour' : 'a year'}`)}\n\`\`\`\nHourly   ${money(s, hour)}\nDaily    ${money(s, (year / weeks / hours) * (hours / 5))}  (${fmt(hours / 5, 1)} h)\nWeekly   ${money(s, year / weeks)}\nMonthly  ${money(s, year / 12)}\nYearly   ${money(s, year)}\n\`\`\`\nBased on ${fmt(hours, hours % 1 ? 1 : 0)} hours a week and ${weeks} weeks a year. These are before tax.${guessed ? `\n-# I took it as ${mode === 'h' ? 'hourly' : 'yearly'} because of its size. Add “hourly” or “yearly” to be sure.` : ''}`;
});
def('discount', ['sale', 'off'], 'Price after one or more discounts', 'discount <price> <percent> [percent…]', 'discount 80 25 10', (a) => {
    need(a, 2, 'finance discount <price> <percent> [percent…]. Example: finance discount 80 25 10 (25% off, then 10% off that)');
    const s = sym(a); const p = money$(a[0], 'The price'); const ds = a.slice(1, 5).map((x) => parse(x, 'A discount', { max: 100 }));
    let cur = p; const steps = ds.map((d) => { const before = cur; cur = before * (1 - d / 100); return `${pct(d, 1)} off ${money(s, before)} = ${money(s, cur)}`; });
    return `${head(`${money(s, p)} after ${ds.map((d) => `${fmt(d, d % 1 ? 1 : 0)}%`).join(' then ')} off`)}\nYou pay: **${money(s, cur)}**\nYou save: **${money(s, p - cur)}** (${pct(p ? ((p - cur) / p) * 100 : 0, 1)} in total)${ds.length > 1 ? `\n${steps.join('\n')}` : ''}`;
});
def('markup', ['margin', 'profitmargin'], 'Markup, margin and profit from cost and price', 'markup <cost> <price>  |  markup <cost> <n>% markup|margin', 'markup 50 80', (a) => {
    need(a, 2, 'finance markup <cost> <price>, or finance markup <cost> 40% markup (or margin). Example: finance markup 50 80');
    const s = sym(a); const cost = money$(a[0], 'The cost', { allowZero: false }); let price;
    if (/%/.test(a[1])) {
        const p = parse(a[1], 'The percent', { max: 10000 }); const asMargin = /^margin$/i.test(a[2] ?? '');
        if (asMargin && p >= 100)
            throw new UsageError('A margin has to be under 100%.');
        price = asMargin ? cost / (1 - p / 100) : cost * (1 + p / 100);
    }
    else
        price = money$(a[1], 'The price', { allowZero: false });
    const profit = price - cost;
    return `${head('Markup and margin')}\nCost ${money(s, cost)} • price **${money(s, price)}** • profit **${money(s, profit)}**\nMarkup (profit on cost): **${pct((profit / cost) * 100)}**\nMargin (profit on price): **${pct((profit / price) * 100)}**`;
});
def('breakeven', ['bep'], 'How many units to cover your costs', 'breakeven <fixed costs> <price per unit> <cost per unit>', 'breakeven 5000 25 10', (a) => {
    need(a, 3, 'finance breakeven <fixed costs> <price per unit> <cost per unit>. Example: finance breakeven 5000 25 10');
    const s = sym(a); const fixed = money$(a[0], 'The fixed costs'); const price = money$(a[1], 'The price per unit', { allowZero: false }); const vc = money$(a[2], 'The cost per unit');
    if (price <= vc)
        throw new UsageError(`Each unit costs ${money(s, vc)} and sells for ${money(s, price)}, so it never breaks even.`);
    const units = fixed / (price - vc);
    return `${head('Break-even point')}\nEach unit earns ${money(s, price - vc)} towards fixed costs of ${money(s, fixed)}.\nYou break even at **${fmt(Math.ceil(units), 0)} units** (${fmt(units, 1)} exactly), which is **${money(s, Math.ceil(units) * price)}** in sales.`;
});
def('rule72', ['doubling', 'doubletime'], 'Years to double your money', 'rule72 <rate%>  |  rule72 <years>y', 'rule72 6', (a) => {
    need(a, 1, 'finance rule72 <rate%>, or finance rule72 10y for the rate that doubles in 10 years');
    if (/y(ears?|rs?)?$/i.test(a[0])) { const y = parse(a[0].replace(/y.*$/i, ''), 'The years', { max: 200, allowZero: false }); return `${head(`Doubling in ${fmt(y, y % 1 ? 1 : 0)} years`)}\nRule of 72: about **${pct(72 / y, 1)}** a year.\nExactly: **${pct((2 ** (1 / y) - 1) * 100)}** a year.`; }
    const r = rate(a[0]); if (r === 0)
        throw new UsageError('At 0% your money never doubles.');
    return `${head(`Doubling at ${pct(r, 1)} a year`)}\nRule of 72: about **${fmt(72 / r, 1)} years**.\nExactly: **${fmt(Math.log(2) / Math.log(1 + r / 100), 1)} years** with yearly compounding.`;
});
def('retirement', ['pension', 'retire'], 'Rough retirement pot projection', 'retirement <age now> <retire age> <pot now> <monthly saving> [rate%]', 'retirement 30 67 15k 300 5', (a) => {
    need(a, 4, 'finance retirement <age now> <retire age> <pot now> <monthly saving> [rate%]. Example: finance retirement 30 67 15k 300 5');
    const s = sym(a); const now = parse(a[0], 'Your age', { min: 16, max: 100 }); const end = parse(a[1], 'The retirement age', { min: 16, max: 110 });
    if (end <= now)
        throw new UsageError('The retirement age has to be after your age now.');
    const pot = money$(a[2], 'The pot'); const mo = money$(a[3], 'The monthly saving'); const r = a[4] ? rate(a[4]) : 5; const n = Math.round((end - now) * 12); const mr = r / 1200;
    let bal = pot; for (let m = 0; m < n; m += 1)
        bal = bal * (1 + mr) + mo;
    const put = pot + mo * n;
    return `${head(`Retiring at ${end}, ${fmt(end - now, 0)} years away`)}\nStarting pot ${money(s, pot)}, saving ${money(s, mo)} a month, growth ${pct(r, 1)} a year\nPot at ${end}: **${money(s, bal)}** (you put in ${money(s, put)})\nA 4% yearly withdrawal would be about **${money(s, bal * 0.04)}** a year (${money(s, (bal * 0.04) / 12)} a month), a common rule of thumb.\n-# The growth is held steady and inflation, fees and tax are ignored. Real returns vary a lot.`;
});

/** Pays off debts month by month, putting any extra on the first debt in the order. */
function payoff(debts, extra, order) {
    const d = debts.map((x) => ({ ...x })); let months = 0; let interest = 0; const done = [];
    while (d.some((x) => x.bal > 0.005) && months < 1200) {
        months += 1; let pool = extra;
        for (const x of d) { if (x.bal <= 0.005)
            continue; const i = (x.bal * x.rate) / 1200; x.bal += i; interest += i; }
        for (const x of d) { if (x.bal <= 0.005)
            continue; const p = Math.min(x.bal, x.min); x.bal -= p; pool += x.min - p; }
        for (const x of [...d].sort(order)) { if (x.bal <= 0.005 || pool <= 0)
            continue; const p = Math.min(x.bal, pool); x.bal -= p; pool -= p; }
        for (const x of d)
            if (x.bal <= 0.005 && !done.includes(x.name)) { done.push(x.name); x.bal = 0; }
    }
    return { months, interest, stuck: d.some((x) => x.bal > 0.005), done };
}
def('debt', ['payoff', 'snowball', 'avalanche'], 'Debt payoff plan: snowball versus avalanche', 'debt <extra a month> | <name> <balance> <rate%> <minimum> | …', 'debt 100 | card 2000 22 50 | loan 5000 7 120', (a) => {
    const text = a.join(' '); const parts = text.split('|').map((x) => x.trim()).filter(Boolean);
    if (parts.length < 2)
        throw new UsageError('Usage: finance debt <extra a month> | <name> <balance> <rate%> <minimum> | <name> <balance> <rate%> <minimum>. Example: finance debt 100 | card 2000 22 50 | loan 5000 7 120');
    const s = sym(a); const extra = money$(parts[0], 'The extra a month');
    if (parts.length > 9)
        throw new UsageError('That is a lot of debts. Give up to 8.');
    const debts = parts.slice(1).map((p) => { const w = p.split(/\s+/); if (w.length < 4)
        throw new UsageError(`“${p.slice(0, 40)}” needs a name, balance, rate and minimum payment, like: card 2000 22 50`); const min = money$(w.at(-1), 'A minimum payment'); const r = rate(w.at(-2)); const bal = money$(w.at(-3), 'A balance'); return { name: w.slice(0, -3).join(' ').replace(/@/g, '@\u200b').slice(0, 24) || 'debt', bal, rate: r, min }; });
    const never = debts.find((x) => x.min + extra <= (x.bal * x.rate) / 1200 && x.bal > 0);
    const snow = payoff(debts, extra, (x, y) => x.bal - y.bal); const aval = payoff(debts, extra, (x, y) => y.rate - x.rate);
    if (snow.stuck && aval.stuck)
        throw new UsageError(`${never ? `The payments on “${never.name}” don’t cover its interest, so it never shrinks. ` : 'That plan takes over 100 years. '}Raise the minimum or the extra.`);
    const total = debts.reduce((n, x) => n + x.bal, 0); const line = (n, r) => (r.stuck ? `**${n}**: not paid off in 100 years` : `**${n}**: debt-free in **${years(r.months)}**, interest **${money(s, r.interest)}**\n  order cleared: ${r.done.join(' → ')}`);
    const diff = snow.interest - aval.interest;
    return `${head(`Paying off ${money(s, total)} across ${debts.length} debt${debts.length === 1 ? '' : 's'}`)}\nExtra ${money(s, extra)} a month on top of the minimums.\n${line('Snowball (smallest balance first)', snow)}\n${line('Avalanche (highest rate first)', aval)}\n${!snow.stuck && !aval.stuck ? (Math.abs(diff) < 0.5 ? 'Both cost about the same here.' : `${diff > 0 ? 'Avalanche' : 'Snowball'} saves **${money(s, Math.abs(diff))}** in interest.`) : ''}\n${NOTE}`;
});
def('rent', ['rentvsbuy', 'buyvsrent'], 'Rough rent versus buy comparison', 'rent <home price> <monthly rent> [deposit%] [mortgage rate%] [years]', 'rent 250k 1100 10 5 10', (a) => {
    need(a, 2, 'finance rent <home price> <monthly rent> [deposit%=10] [mortgage rate%=5] [years=10]. Example: finance rent 250k 1100 10 5 10');
    const s = sym(a); const price = money$(a[0], 'The home price', { allowZero: false }); const rent = money$(a[1], 'The monthly rent', { allowZero: false });
    const dp = a[2] ? parse(a[2], 'The deposit', { max: 95 }) : 10; const r = a[3] ? rate(a[3]) : 5; const yrs = a[4] ? term(a[4], 'The years') / 12 : 10;
    if (yrs > 40)
        throw new UsageError('Keep the years to 40 or fewer.');
    const dep = (price * dp) / 100; const loan = price - dep; const mTerm = 300; const pay = payment(loan, r, mTerm); const mr = r / 1200;
    const growth = 0.03; const rentRise = 0.03; const upkeep = 0.01; const invest = 0.04; const n = Math.round(yrs * 12);
    let bal = loan; let paid = 0; let up = 0; let rentPaid = 0;
    for (let m = 0; m < n; m += 1) {
        const i = bal * mr; const prin = Math.min(bal, pay - i); bal -= prin; paid += pay;
        up += (price * (1 + growth) ** (m / 12) * upkeep) / 12; rentPaid += rent * (1 + rentRise) ** Math.floor(m / 12);
    }
    const value = price * (1 + growth) ** yrs; const equity = value - bal; const buyNet = dep + paid + up - equity; const gain = dep * ((1 + invest) ** yrs - 1); const rentNet = rentPaid - gain;
    const cheaper = buyNet < rentNet ? 'Buying' : 'Renting';
    return `${head(`Rent or buy over ${fmt(yrs, yrs % 1 ? 1 : 0)} years`)}\nHome ${money(s, price)}, deposit ${pct(dp, 1)} (${money(s, dep)}), mortgage ${pct(r, 2)} over 25 years (${money(s, pay)} a month). Rent ${money(s, rent)} a month.\n**Buying** costs a net **${money(s, buyNet)}**: deposit, mortgage payments and upkeep, minus ${money(s, equity)} of equity at the end.\n**Renting** costs a net **${money(s, rentNet)}**: all the rent, minus ${money(s, gain)} the deposit would have earned invested.\nOn these numbers **${cheaper}** comes out ahead by about **${money(s, Math.abs(buyNet - rentNet))}**.\n-# Assumptions: home prices rise 3% a year, rent rises 3%, upkeep is 1% of the value a year, savings earn 4%. No buying or selling fees or taxes. Change any of them and the answer can flip.`;
});
const CURRENCIES = [['GBP', 'Pound sterling', '£'], ['USD', 'US dollar', '$'], ['EUR', 'Euro', '€'], ['JPY', 'Japanese yen', '¥'], ['CHF', 'Swiss franc', 'Fr'], ['CAD', 'Canadian dollar', '$'], ['AUD', 'Australian dollar', '$'], ['NZD', 'New Zealand dollar', '$'], ['CNY', 'Chinese yuan', '¥'], ['HKD', 'Hong Kong dollar', '$'], ['SGD', 'Singapore dollar', '$'], ['INR', 'Indian rupee', '₹'], ['KRW', 'South Korean won', '₩'], ['SEK', 'Swedish krona', 'kr'], ['NOK', 'Norwegian krone', 'kr'], ['DKK', 'Danish krone', 'kr'], ['PLN', 'Polish zloty', 'zł'], ['CZK', 'Czech koruna', 'Kč'], ['HUF', 'Hungarian forint', 'Ft'], ['TRY', 'Turkish lira', '₺'], ['ZAR', 'South African rand', 'R'], ['BRL', 'Brazilian real', 'R$'], ['MXN', 'Mexican peso', '$'], ['AED', 'UAE dirham', 'د.إ'], ['SAR', 'Saudi riyal', '﷼'], ['ILS', 'Israeli shekel', '₪'], ['THB', 'Thai baht', '฿'], ['IDR', 'Indonesian rupiah', 'Rp'], ['MYR', 'Malaysian ringgit', 'RM'], ['PHP', 'Philippine peso', '₱'], ['VND', 'Vietnamese dong', '₫'], ['EGP', 'Egyptian pound', 'E£'], ['NGN', 'Nigerian naira', '₦'], ['KES', 'Kenyan shilling', 'KSh'], ['ARS', 'Argentine peso', '$'], ['CLP', 'Chilean peso', '$'], ['COP', 'Colombian peso', '$'], ['RON', 'Romanian leu', 'lei'], ['ISK', 'Icelandic króna', 'kr'], ['UAH', 'Ukrainian hryvnia', '₴']];
def('currencies', ['currencycodes', 'codes'], 'List common currency codes, or search one', 'currencies [search]', 'currencies pound', (a) => {
    const q = a.join(' ').trim().toLowerCase();
    const list = q ? CURRENCIES.filter(([c, n]) => c.toLowerCase().includes(q) || n.toLowerCase().includes(q)) : CURRENCIES;
    if (!list.length)
        return `${emoji('warn2_amber')} No common currency matches “${q.slice(0, 40).replace(/@/g, '@\u200b')}”.`;
    return `${head(q ? `Currencies matching “${q.slice(0, 40).replace(/@/g, '@\u200b')}”` : `${list.length} common currencies`)}\n\`\`\`\n${list.map(([c, n, g]) => `${c}  ${n.padEnd(22)} ${g}`).join('\n')}\n\`\`\`\n-# ISO 4217 codes for the commonly used ones, not every currency. This bot doesn’t fetch exchange rates.`;
});

export const finance = defineCommand({
    name: 'finance',
    aliases: ['fin'],
    module: 'Lookups',
    description: 'Money maths: loans, mortgages, interest, savings, tips, VAT, pay and more',
    cooldown: { uses: 8, windowMs: 20_000, scope: 'user' },
    subcommands: S,
});
