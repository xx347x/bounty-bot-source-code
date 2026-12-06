/**
 * Math.
 *
 * Quick maths: an expression solver, statistics, number theory, fractions,
 * bases, roman numerals, algebra helpers and geometry. Pure JavaScript, no
 * packages, nothing fetched, nothing stored. `solve` has its own small
 * parser and never uses eval.
 *
 * `,math solve 2*(3+4)^2`, `,math average 4 8 15 16 23 42`. Typed-only.
 */
import { randomInt } from 'node:crypto';
import { defineCommand } from '../../../core/command.js';
import { UsageError } from '../../../core/errors.js';
import { emoji } from '../../../core/emoji.js';

/* ------------------------------------------------------------ helpers */
const fmt = (n) => {
    if (typeof n === 'bigint')
        return n.toString();
    if (!Number.isFinite(n))
        return Number.isNaN(n) ? 'undefined' : n > 0 ? '∞' : '-∞';
    if (Number.isInteger(n) && Math.abs(n) < 1e21)
        return String(n);
    const a = Math.abs(n);
    if (a >= 1e15 || (a < 1e-7 && a > 0))
        return n.toExponential(9).replace(/\.?0+e/, 'e');
    return String(Number(n.toPrecision(12)));
};
const big = (b) => {
    const s = b.toString();
    return s.length > 1500 ? `${s.slice(0, 30)}… (${s.length} digits)` : s;
};
const need = (cond, msg) => { if (!cond)
    throw new UsageError(msg); };
const sep = (s) => String(s).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/* ----------------------------------------------- expression evaluator */
const factNum = (n) => { if (n < 0 || n !== Math.floor(n))
    return NaN; if (n > 170)
    return Infinity; let r = 1; for (let i = 2; i <= n; i += 1)
    r *= i; return r; };
const FUN = {
    sqrt: Math.sqrt, cbrt: Math.cbrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos,
    atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, ln: Math.log, log: Math.log10, log10: Math.log10,
    log2: Math.log2, exp: Math.exp, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round, trunc: Math.trunc,
    sign: Math.sign, fact: factNum, rad: (x) => (x * Math.PI) / 180, deg: (x) => (x * 180) / Math.PI,
    min: Math.min, max: Math.max, pow: Math.pow, hypot: Math.hypot, mod: (a, b) => ((a % b) + b) % b,
};
const CONST = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI, phi: (1 + Math.sqrt(5)) / 2 };
export function evalExpr(src, verbose = false) {
    const s = String(src).toLowerCase().replace(/×/g, '*').replace(/÷/g, '/').replace(/π/g, 'pi').replace(/√/g, 'sqrt').replace(/\*\*/g, '^').replace(/\s+/g, ' ').trim();
    need(s.length > 0, 'Give an expression, like 2*(3+4)^2.');
    need(s.length <= 200, 'That expression is too long (200 characters max).');
    const toks = [];
    const re = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|([a-z][a-z0-9_]*)|([-+*/^%(),!]))/gy;
    let m;
    let last = 0;
    while (last < s.length && (m = re.exec(s))) {
        last = re.lastIndex;
        toks.push(m[1] !== undefined ? { t: 'n', v: Number(m[1]) } : m[2] !== undefined ? { t: 'i', v: m[2] } : { t: 'o', v: m[3] });
    }
    need(last >= s.length, `I can’t read “${s.slice(last).trim().slice(0, 12)}” as maths.`);
    let p = 0;
    let depth = 0;
    const peek = () => toks[p];
    const isOp = (v) => peek()?.t === 'o' && peek().v === v;
    const enter = () => { depth += 1; need(depth < 60, 'That is nested too deeply.'); };
    function expr() { enter(); let v = term(); while (isOp('+') || isOp('-')) {
        const o = toks[p++].v;
        const r = term();
        v = o === '+' ? v + r : v - r;
    } depth -= 1; return v; }
    function term() { let v = unary(); for (;;) {
        if (isOp('*') || isOp('/') || isOp('%')) {
            const o = toks[p++].v;
            const r = unary();
            v = o === '*' ? v * r : o === '/' ? v / r : v % r;
        }
        else if (peek() && (peek().t === 'i' || isOp('(')))
            v *= unary();
        else
            return v;
    } }
    function unary() { if (isOp('-')) {
        p += 1;
        return -unary();
    } if (isOp('+')) {
        p += 1;
        return unary();
    } return power(); }
    function power() { let v = postfix(); if (isOp('^')) {
        p += 1;
        enter();
        const e = unary();
        depth -= 1;
        v = v ** e;
    } return v; }
    function postfix() { let v = primary(); while (isOp('!')) {
        p += 1;
        v = factNum(v);
    } return v; }
    function primary() {
        const t = toks[p++];
        need(t, 'The expression ends too early.');
        if (t.t === 'n')
            return t.v;
        if (t.t === 'o' && t.v === '(') {
            const v = expr();
            need(isOp(')'), 'A bracket is not closed.');
            p += 1;
            return v;
        }
        if (t.t === 'i') {
            if (isOp('(') && FUN[t.v]) {
                p += 1;
                const args = [];
                if (!isOp(')'))
                    do {
                        if (isOp(','))
                            p += 1;
                        args.push(expr());
                    } while (isOp(','));
                need(isOp(')'), 'A bracket is not closed.');
                p += 1;
                return FUN[t.v](...args);
            }
            if (t.v in CONST)
                return CONST[t.v];
            throw new UsageError(`I don’t know “${t.v.slice(0, 12)}”.${verbose ? ` Functions: ${Object.keys(FUN).join(', ')}. Constants: pi, e, tau, phi.` : ''}`);
        }
        throw new UsageError(`Unexpected “${t.v}”.`);
    }
    const v = expr();
    if (p < toks.length)
        throw new UsageError(`Unexpected “${toks[p].v}”.`);
    return v;
}

/* --------------------------------------------------- argument parsing */
const num = (s, what = 'a number') => {
    need(s !== undefined && s !== '', `Give ${what}.`);
    const raw = String(s).replace(/(?<=\d),(?=\d{3}\b)/g, '');
    const v = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(raw) ? Number(raw) : evalExpr(raw);
    need(Number.isFinite(v), `${what[0].toUpperCase()}${what.slice(1)} must be a real number.`);
    return v;
};
const int = (s, what = 'a whole number', lo = -Infinity, hi = Infinity) => {
    const v = num(s, what);
    need(Number.isInteger(v), `Give ${what} (no decimals).`);
    need(v >= lo && v <= hi, `${what[0].toUpperCase()}${what.slice(1)} must be between ${sep(lo)} and ${sep(hi)}.`);
    return v;
};
const list = (args, min = 1) => {
    const out = args.join(' ').split(/[\s,;]+/).filter(Boolean).map((x) => num(x, 'a list of numbers'));
    need(out.length >= min, `Give at least ${min} number${min > 1 ? 's' : ''}, separated by spaces or commas.`);
    need(out.length <= 2000, 'That list is too long (2,000 numbers max).');
    return out;
};
const kv = (args) => { const o = {}; for (const a of args) {
    const m = /^([a-z]+)=(.+)$/i.exec(a);
    if (m)
        o[m[1].toLowerCase()] = num(m[2], m[1]);
} return o; };
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b)
    [a, b] = [b, a % b]; return a; };
const gcdBig = (a, b) => { while (b)
    [a, b] = [b, a % b]; return a < 0n ? -a : a; };
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const variance = (v, sample) => { const m = mean(v); return v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - (sample ? 1 : 0)); };
const modPow = (b, e, m) => { let r = 1n; b %= m; while (e > 0n) {
    if (e & 1n)
        r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
} return r; };
function isPrimeBig(n) {
    if (n < 2n)
        return false;
    for (const q of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n]) {
        if (n === q)
            return true;
        if (n % q === 0n)
            return false;
    }
    let d = n - 1n;
    let r = 0;
    while (d % 2n === 0n) {
        d /= 2n;
        r += 1;
    }
    for (const a of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n]) {
        let x = modPow(a, d, n);
        if (x === 1n || x === n - 1n)
            continue;
        let comp = true;
        for (let i = 1; i < r; i += 1) {
            x = (x * x) % n;
            if (x === n - 1n) {
                comp = false;
                break;
            }
        }
        if (comp)
            return false;
    }
    return true;
}
const bigArg = (s, what, hi = 10n ** 18n) => { let v; try {
    v = BigInt(String(s).replace(/,/g, '').trim());
}
catch {
    throw new UsageError(`Give ${what} (digits only).`);
} need(v >= 0n && v <= hi, `${what[0].toUpperCase()}${what.slice(1)} must be between 0 and ${sep(hi)}.`); return v; };
const factorize = (n) => { const f = []; for (let d = 2; d * d <= n; d += d === 2 ? 1 : 2)
    while (n % d === 0) {
        f.push(d);
        n /= d;
    } if (n > 1)
    f.push(n); return f; };
const fraction = (n, d) => { const g = gcd(n, d) || 1; return [n / g, d / g]; };
const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const choose = (n, k) => { k = k > n - k ? n - k : k; let r = 1n; for (let i = 1n; i <= k; i += 1n)
    r = (r * (n - k + i)) / i; return r; };
const perm = (n, k) => { let r = 1n; for (let i = 0n; i < k; i += 1n)
    r *= n - i; return r; };
const pt = (a, n) => { need(a.length === n || a.length === (n / 2) * 3, `Give ${n} numbers (x1 y1 x2 y2), or ${(n / 2) * 3} for 3D.`); return a; };

/* --------------------------------------------------------- the commands */
const S = {};
const def = (name, aliases, description, usage, example, run) => {
    S[name] = { name, aliases, module: 'Utility', description, usage: `math ${usage}`, examples: [`math ${example}`], execute: async (ctx) => ctx.reply(await run(ctx.args, ctx)) };
};

def('solve', ['calc', 'eval', 'calculate'], 'Evaluate any expression', 'solve <expression>', 'solve 2*(3+4)^2', (a) => { const e = a.join(' '); return `**${e.replace(/@/g, '@\u200b')} = ${fmt(evalExpr(e, true))}**`; });
def('average', ['mean', 'avg'], 'Mean of a list', 'average <numbers>', 'average 4 8 15 16 23 42', (a) => { const v = list(a); return `**Mean ${fmt(mean(v))}** from ${v.length} numbers (sum ${fmt(v.reduce((x, y) => x + y, 0))})`; });
def('median', [], 'Median of a list', 'median <numbers>', 'median 3 1 4 1 5', (a) => { const v = list(a).sort((x, y) => x - y); const h = v.length >> 1; return `**Median ${fmt(v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2)}**\nSorted: ${v.slice(0, 40).map(fmt).join(', ')}${v.length > 40 ? '…' : ''}`; });
def('mode', [], 'Most common value', 'mode <numbers>', 'mode 1 2 2 3 3 3', (a) => { const v = list(a); const c = new Map(); for (const x of v)
    c.set(x, (c.get(x) ?? 0) + 1); const top = Math.max(...c.values()); const modes = [...c].filter(([, n]) => n === top).map(([x]) => fmt(x)); return top === 1 ? 'No number repeats, so there is no mode.' : `**Mode ${modes.join(', ')}** (appears ${top} times)`; });
def('stddev', ['sd', 'std'], 'Standard deviation', 'stddev <numbers>', 'stddev 2 4 4 4 5 5 7 9', (a) => { const v = list(a, 2); return `**Population σ ${fmt(Math.sqrt(variance(v, false)))}**\nSample s ${fmt(Math.sqrt(variance(v, true)))} • mean ${fmt(mean(v))} • n ${v.length}`; });
def('variance', ['var'], 'Variance', 'variance <numbers>', 'variance 2 4 4 4 5 5 7 9', (a) => { const v = list(a, 2); return `**Population variance ${fmt(variance(v, false))}**\nSample variance ${fmt(variance(v, true))} • mean ${fmt(mean(v))} • n ${v.length}`; });
def('sum', ['add', 'total'], 'Sum a list', 'sum <numbers>', 'sum 1 2 3 4', (a) => { const v = list(a); return `**Sum ${fmt(v.reduce((x, y) => x + y, 0))}** (${v.length} numbers)`; });
def('product', ['multiply'], 'Multiply a list', 'product <numbers>', 'product 2 3 4', (a) => { const v = list(a); return `**Product ${fmt(v.reduce((x, y) => x * y, 1))}** (${v.length} numbers)`; });
def('minmax', ['range', 'extremes'], 'Min, max and range', 'minmax <numbers>', 'minmax 5 2 9 1', (a) => { const v = list(a); const lo = Math.min(...v); const hi = Math.max(...v); return `**Min ${fmt(lo)} • Max ${fmt(hi)} • Range ${fmt(hi - lo)}** (${v.length} numbers)`; });
def('gcd', ['hcf'], 'Greatest common divisor', 'gcd <numbers>', 'gcd 48 18', (a) => { const v = list(a, 2); need(v.every(Number.isSafeInteger), 'Give whole numbers.'); return `**GCD ${v.reduce(gcd)}**`; });
def('lcm', [], 'Least common multiple', 'lcm <numbers>', 'lcm 4 6', (a) => { const v = list(a, 2); need(v.every((x) => Number.isSafeInteger(x) && x !== 0), 'Give non-zero whole numbers.'); const r = v.reduce((x, y) => Math.abs(x * y) / gcd(x, y)); need(Number.isSafeInteger(r), 'That LCM is too large.'); return `**LCM ${r}**`; });
def('factorial', ['fact'], 'n!', 'factorial <n>', 'factorial 20', (a) => { const n = int(a[0], 'n', 0, 3000); let r = 1n; for (let i = 2n; i <= BigInt(n); i += 1n)
    r *= i; return `**${n}! = ${big(r)}**`; });
def('fibonacci', ['fib'], 'n-th Fibonacci number', 'fibonacci <n>', 'fibonacci 50', (a) => { const n = int(a[0], 'n', 0, 20000); let x = 0n; let y = 1n; for (let i = 0; i < n; i += 1)
    [x, y] = [y, x + y]; return `**F(${n}) = ${big(x)}**`; });
def('isprime', ['prime'], 'Is it prime?', 'isprime <n>', 'isprime 97', (a) => { const n = bigArg(a[0], 'n'); if (isPrimeBig(n))
    return `**${sep(n)} is prime**`; if (n < 2n)
    return `**${n} is not prime** (primes start at 2)`; let f = null; for (let d = 2n; d < 100000n && d * d <= n; d += 1n)
    if (n % d === 0n) {
        f = d;
        break;
    } return `**${sep(n)} is not prime**${f ? `, it divides by ${f}` : ''}`; });
def('primefactors', ['factorise', 'factorize', 'pf'], 'Prime factorisation', 'primefactors <n>', 'primefactors 360', (a) => { const n = int(a[0], 'n', 2, 1e15); const f = factorize(n); const c = {}; for (const x of f)
    c[x] = (c[x] ?? 0) + 1; return `**${sep(n)} = ${Object.entries(c).map(([p, k]) => (k > 1 ? `${p}^${k}` : p)).join(' × ')}**${f.length === 1 ? ' (prime)' : ''}`; });
def('nextprime', [], 'Next prime after n', 'nextprime <n>', 'nextprime 100', (a) => { let n = bigArg(a[0], 'n', 10n ** 18n) + 1n; while (!isPrimeBig(n))
    n += 1n; return `**Next prime: ${sep(n)}**`; });
def('primes', ['sieve'], 'Primes up to n', 'primes <n>', 'primes 50', (a) => { const n = int(a[0], 'n', 2, 5_000_000); const s = new Uint8Array(n + 1); const out = []; for (let i = 2; i <= n; i += 1) {
    if (!s[i]) {
        out.push(i);
        for (let j = i * i; j <= n; j += i)
            s[j] = 1;
    }
} const txt = out.join(', '); return `**${sep(out.length)} primes up to ${sep(n)}**\n${txt.length > 1500 ? `${txt.slice(0, 1500).replace(/, \d*$/, '')}…` : txt}`; });
def('sqrt', ['root'], 'Square root', 'sqrt <n>', 'sqrt 144', (a) => { const n = num(a[0], 'n'); if (n < 0)
    return `**√${fmt(n)} = ${fmt(Math.sqrt(-n))}i** (imaginary)`; const r = Math.sqrt(n); return `**√${fmt(n)} = ${fmt(r)}**${Number.isInteger(r) ? ' (a perfect square)' : ''}`; });
def('cbrt', ['cuberoot'], 'Cube root', 'cbrt <n>', 'cbrt 27', (a) => { const n = num(a[0], 'n'); const r = Math.cbrt(n); return `**∛${fmt(n)} = ${fmt(r)}**${Number.isInteger(r) ? ' (a perfect cube)' : ''}`; });
def('pow', ['power', 'exp'], 'Power', 'pow <base> <exponent>', 'pow 2 10', (a) => { const b = num(a[0], 'the base'); const e = num(a[1], 'the exponent'); return `**${fmt(b)}^${fmt(e)} = ${fmt(b ** e)}**`; });
def('log', ['logarithm', 'ln'], 'Logarithm, any base', 'log <n> [base]', 'log 1000 10', (a) => { const n = num(a[0], 'n'); need(n > 0, 'The log needs a number above 0.'); const b = a[1] ? num(a[1], 'the base') : 10; need(b > 0 && b !== 1, 'The base must be above 0 and not 1.'); return `**log${fmt(b)}(${fmt(n)}) = ${fmt(Math.log(n) / Math.log(b))}**\nln ${fmt(Math.log(n))} • log₂ ${fmt(Math.log2(n))} • log₁₀ ${fmt(Math.log10(n))}`; });
def('percent', ['pct', 'percentage'], 'X% of Y', 'percent <x> <y>', 'percent 15 200', (a) => { const x = num(a[0], 'the percentage'); const y = num(a[1], 'the number'); return `**${fmt(x)}% of ${fmt(y)} = ${fmt((x / 100) * y)}**\nAdd it: ${fmt(y * (1 + x / 100))} • take it off: ${fmt(y * (1 - x / 100))}`; });
def('percentchange', ['change', 'pctchange'], '% change between two numbers', 'percentchange <from> <to>', 'percentchange 80 100', (a) => { const f = num(a[0], 'the start value'); const t = num(a[1], 'the end value'); need(f !== 0, 'The start value can’t be 0.'); const c = ((t - f) / Math.abs(f)) * 100; return `**${c >= 0 ? '+' : ''}${fmt(c)}%** (${fmt(f)} → ${fmt(t)}, ${c >= 0 ? 'an increase' : 'a decrease'} of ${fmt(Math.abs(t - f))})`; });
def('percentof', ['whatpercent'], 'X is what % of Y', 'percentof <x> <y>', 'percentof 25 200', (a) => { const x = num(a[0], 'x'); const y = num(a[1], 'y'); need(y !== 0, 'y can’t be 0.'); return `**${fmt(x)} is ${fmt((x / y) * 100)}% of ${fmt(y)}**`; });
def('ratio', [], 'Simplify a ratio', 'ratio <a:b[:c]>', 'ratio 1920:1080', (a) => { const v = a.join(' ').split(/[:\s/,]+/).filter(Boolean).map((x) => num(x, 'the ratio parts')); need(v.length >= 2 && v.length <= 4 && v.every((x) => Number.isInteger(x) && x > 0), 'Give 2 to 4 whole numbers like 1920:1080.'); const g = v.reduce(gcd); return `**${v.map((x) => x / g).join(':')}**${v.length === 2 ? `\n${fmt(v[0] / v[1])} : 1 • ${fmt(v[1] / v[0])} : 1` : ''}`; });
def('simplify', ['reduce'], 'Simplify a fraction', 'simplify <a/b>', 'simplify 18/24', (a) => { const m = /^(-?\d+)\s*\/\s*(-?\d+)$/.exec(a.join('')); need(m, 'Give a fraction like 18/24.'); const n = Number(m[1]); const d = Number(m[2]); need(d !== 0, 'The bottom can’t be 0.'); const [sn, sd] = fraction(n, d); const w = Math.trunc(sn / sd); return `**${n}/${d} = ${sd < 0 ? -sn : sn}/${Math.abs(sd)}**${Math.abs(w) >= 1 && Math.abs(sd) > 1 ? `\nMixed number: ${w} ${Math.abs(sn % sd)}/${Math.abs(sd)}` : ''}\nDecimal ${fmt(n / d)}`; });
def('roman', ['numeral'], 'Number to Roman numerals and back', 'roman <number | numeral>', 'roman 1994', (a) => { const t = a.join('').toUpperCase(); if (/^[IVXLCDM]+$/.test(t)) {
    let n = 0;
    let i = 0;
    for (const [v, s] of ROMAN)
        while (t.startsWith(s, i)) {
            n += v;
            i += s.length;
        }
    let back = '';
    let x = n;
    for (const [v, s] of ROMAN)
        while (x >= v) {
            back += s;
            x -= v;
        }
    need(i === t.length && back === t && n > 0, 'That isn’t a valid Roman numeral.');
    return `**${t} = ${n}**`;
} const n = int(t, 'a number from 1 to 3999', 1, 3999); let r = ''; let x = n; for (const [v, s] of ROMAN)
    while (x >= v) {
        r += s;
        x -= v;
    } return `**${n} = ${r}**`; });
def('ordinal', ['nth'], '1st, 2nd, 3rd', 'ordinal <numbers>', 'ordinal 1 2 3 11 22', (a) => list(a).slice(0, 40).map((n) => { need(Number.isInteger(n), 'Give whole numbers.'); const m = Math.abs(n) % 100; const s = m >= 11 && m <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][Math.abs(n) % 10] ?? 'th'; return `${n}${s}`; }).join(', '));
def('base', ['radix', 'convertbase'], 'Convert between bases 2-36', 'base <number> <from> <to>', 'base ff 16 2', (a) => { const from = int(a[1] ?? 10, 'the starting base', 2, 36); const to = int(a[2] ?? (from === 10 ? 2 : 10), 'the target base', 2, 36); const t = String(a[0] ?? '').toLowerCase(); need(t.length > 0 && t.length <= 200, 'Give a number to convert.'); let v = 0n; for (const ch of t) {
    const d = DIGITS.indexOf(ch);
    need(d >= 0 && d < from, `“${ch}” isn’t a digit in base ${from}.`);
    v = v * BigInt(from) + BigInt(d);
} let out = ''; let x = v; do {
    out = DIGITS[Number(x % BigInt(to))] + out;
    x /= BigInt(to);
} while (x > 0n); return `**${t} (base ${from}) = ${out.toUpperCase()} (base ${to})**\nDecimal ${big(v)}`; });
def('scientific', ['sci'], 'Scientific notation', 'scientific <number>', 'scientific 123456', (a) => { const n = num(a[0], 'a number'); if (n === 0)
    return '**0 = 0 × 10⁰**'; const e = Math.floor(Math.log10(Math.abs(n))); const mant = n / 10 ** e; return `**${fmt(n)} = ${Number(mant.toPrecision(10))} × 10^${e}**\nE notation: ${n.toExponential()}`; });
def('round', [], 'Round to N places', 'round <number> [places]', 'round 3.14159 2', (a) => { const n = num(a[0], 'a number'); const p = int(a[1] ?? 0, 'the decimal places', -10, 15); const f = 10 ** p; return `**${fmt(Math.round(n * f) / f)}**\nDown ${fmt(Math.floor(n * f) / f)} • up ${fmt(Math.ceil(n * f) / f)} • truncated ${fmt(Math.trunc(n * f) / f)}`; });
def('quadratic', ['quad'], 'Solve ax² + bx + c', 'quadratic <a> <b> <c>', 'quadratic 1 -3 2', (a) => { const [x, y, z] = [num(a[0], 'a'), num(a[1], 'b'), num(a[2], 'c')]; need(x !== 0, '`a` can’t be 0, or it isn’t a quadratic.'); const d = y * y - 4 * x * z; const vx = -y / (2 * x); const head = `**${fmt(x)}x² ${y < 0 ? '−' : '+'} ${fmt(Math.abs(y))}x ${z < 0 ? '−' : '+'} ${fmt(Math.abs(z))} = 0**\nDiscriminant ${fmt(d)}`; const vert = `Vertex (${fmt(vx)}, ${fmt(x * vx * vx + y * vx + z)})`; if (d > 0)
    return `${head}\nx₁ = ${fmt((-y + Math.sqrt(d)) / (2 * x))}, x₂ = ${fmt((-y - Math.sqrt(d)) / (2 * x))}\n${vert}`; if (d === 0)
    return `${head}\nOne root: x = ${fmt(vx)}\n${vert}`; const im = Math.sqrt(-d) / (2 * Math.abs(x)); return `${head}\nNo real roots. Complex: x = ${fmt(vx)} ± ${fmt(im)}i\n${vert}`; });
def('permutation', ['npr', 'perm'], 'nPr', 'permutation <n> <r>', 'permutation 10 3', (a) => { const n = int(a[0], 'n', 0, 5000); const r = int(a[1], 'r', 0, n); return `**${n}P${r} = ${big(perm(BigInt(n), BigInt(r)))}**`; });
def('combination', ['ncr', 'choose', 'comb'], 'nCr', 'combination <n> <r>', 'combination 52 5', (a) => { const n = int(a[0], 'n', 0, 5000); const r = int(a[1], 'r', 0, n); return `**${n}C${r} = ${big(choose(BigInt(n), BigInt(r)))}**`; });
def('collatz', [], 'Collatz sequence', 'collatz <n>', 'collatz 27', (a) => { let n = int(a[0], 'n', 1, 1e12); const seq = [n]; let peak = n; while (n !== 1 && seq.length < 10000) {
    n = n % 2 ? 3 * n + 1 : n / 2;
    seq.push(n);
    peak = Math.max(peak, n);
} const txt = seq.join(' → '); return `**${seq.length - 1} steps** to reach 1 • peak ${sep(peak)}\n${txt.length > 1400 ? `${txt.slice(0, 1400).replace(/ → \d*$/, '')} …` : txt}`; });
def('triangular', ['tri'], 'Triangular numbers', 'triangular <n>', 'triangular 10', (a) => { const n = int(a[0], 'n', 0, 1e9); const k = (Math.sqrt(8 * n + 1) - 1) / 2; return `**T(${n}) = ${sep((n * (n + 1)) / 2)}**\nFirst ten: ${Array.from({ length: 10 }, (_, i) => ((i + 1) * (i + 2)) / 2).join(', ')}\n${n} ${Number.isInteger(k) ? `is itself triangular (T(${k}))` : 'is not a triangular number'}`; });
def('pascal', ['pascaltriangle'], 'Pascal’s triangle row', 'pascal <row>', 'pascal 6', (a) => { const n = int(a[0], 'the row', 0, 60); const row = Array.from({ length: n + 1 }, (_, k) => choose(BigInt(n), BigInt(k))); return `**Row ${n}:** ${row.join(' ')}\nSum ${2n ** BigInt(n)}`; });
def('pythagoras', ['pythag', 'triangle'], 'Solve a right triangle', 'pythagoras a=<n> b=<n> | a=<n> c=<n>', 'pythagoras a=3 b=4', (a) => { const o = kv(a); const known = ['a', 'b', 'c'].filter((k) => k in o); need(known.length === 2 && known.every((k) => o[k] > 0), 'Give exactly two sides as a=, b= or c= (c is the longest).'); let { a: x, b: y, c: z } = o; if (z === undefined)
    z = Math.hypot(x, y);
else {
    const known1 = x ?? y;
    need(z > known1, 'c is the longest side, so it must be bigger than the other one.');
    const other = Math.sqrt(z * z - known1 * known1);
    if (x === undefined)
        x = other;
    else
        y = other;
} const A = (Math.atan2(x, y) * 180) / Math.PI; return `**a ${fmt(x)} • b ${fmt(y)} • c ${fmt(z)}**\nArea ${fmt((x * y) / 2)} • perimeter ${fmt(x + y + z)}\nAngles ${fmt(A)}°, ${fmt(90 - A)}°, 90°`; });
def('circle', ['circ'], 'Circumference, area, diameter', 'circle <r=|d=|c=|a=><n>', 'circle r=5', (a) => { let r; if (a.length === 1 && !a[0].includes('=')) {
    r = num(a[0], 'the radius');
}
else {
    const o = kv(a);
    r = o.r ?? (o.d !== undefined ? o.d / 2 : o.c !== undefined ? o.c / (2 * Math.PI) : o.a !== undefined ? Math.sqrt(o.a / Math.PI) : undefined);
    need(r !== undefined, 'Give one of r=, d=, c= (circumference) or a= (area).');
} need(r > 0, 'It needs to be above 0.'); return `**Radius ${fmt(r)} • diameter ${fmt(2 * r)}**\nCircumference ${fmt(2 * Math.PI * r)} • area ${fmt(Math.PI * r * r)}`; });
def('slope', ['gradient'], 'Slope between two points', 'slope <x1> <y1> <x2> <y2>', 'slope 1 2 4 8', (a) => { const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((k, i) => num(a[i], k)); const dx = x2 - x1; const dy = y2 - y1; if (dx === 0)
    return `**Vertical line** x = ${fmt(x1)} (the slope is undefined)`; const m = dy / dx; return `**Slope ${fmt(m)}** • angle ${fmt((Math.atan(m) * 180) / Math.PI)}°\nLine: y = ${fmt(m)}x ${y1 - m * x1 < 0 ? '−' : '+'} ${fmt(Math.abs(y1 - m * x1))}\nDistance ${fmt(Math.hypot(dx, dy))}`; });
def('distance', ['dist'], 'Distance between two points', 'distance <x1> <y1> <x2> <y2>', 'distance 0 0 3 4', (a) => { const v = pt(a.map((x) => num(x, 'a coordinate')), 4); const h = v.length / 2; return `**Distance ${fmt(Math.hypot(...v.slice(0, h).map((x, i) => v[h + i] - x)))}**`; });
def('midpoint', ['mid'], 'Midpoint of two points', 'midpoint <x1> <y1> <x2> <y2>', 'midpoint 0 0 4 6', (a) => { const v = pt(a.map((x) => num(x, 'a coordinate')), 4); const h = v.length / 2; return `**Midpoint (${v.slice(0, h).map((x, i) => fmt((x + v[h + i]) / 2)).join(', ')})**`; });
def('degrees', ['radians', 'angle'], 'Degrees to radians and back', 'degrees <n> [deg|rad]', 'degrees 180', (a) => { const m = /^(.*?)(deg|rad)?$/i.exec(a.join('').trim()); const unit = (m[2] ?? (a[1] ?? 'deg')).toLowerCase(); const n = num(m[1] || a[0], 'the angle'); return unit.startsWith('r') ? `**${fmt(n)} rad = ${fmt((n * 180) / Math.PI)}°**` : `**${fmt(n)}° = ${fmt((n * Math.PI) / 180)} rad**\n= ${fmt(n / 180)}π • ${fmt(n / 360)} turns`; });
def('digitsum', ['digits', 'digitalroot'], 'Digit sum and digital root', 'digitsum <n>', 'digitsum 98765', (a) => { const t = String(a[0] ?? '').replace(/[^\d]/g, ''); need(t.length > 0 && t.length <= 500, 'Give a whole number.'); const s = [...t].reduce((x, d) => x + Number(d), 0); const root = s === 0 ? 0 : 1 + ((s - 1) % 9); return `**Digit sum ${s} • digital root ${root}**\n${t.length} digits • reversed ${t.slice(0, 60).split('').reverse().join('')}`; });
def('perfect', ['abundant', 'deficient'], 'Perfect, abundant or deficient?', 'perfect <n>', 'perfect 28', (a) => { const n = int(a[0], 'n', 1, 1e10); let s = n === 1 ? 0 : 1; const d = [1]; for (let i = 2; i * i <= n; i += 1)
    if (n % i === 0) {
        s += i;
        d.push(i);
        if (i * i !== n) {
            s += n / i;
            d.push(n / i);
        }
    } const kind = s === n ? 'perfect' : s > n ? 'abundant' : 'deficient'; return `**${sep(n)} is ${kind}**\nProper divisors add up to ${sep(s)}${d.length <= 30 && n > 1 ? `: ${d.sort((x, y) => x - y).join(' + ')}` : ''}`; });
def('random', ['rand', 'rng'], 'Random number in a range', 'random [min] [max] [count]', 'random 1 100 5', (a) => { const lo = int(a[0] ?? 1, 'the minimum', -1e12, 1e12); const hi = int(a[1] ?? 100, 'the maximum', -1e12, 1e12); const c = int(a[2] ?? 1, 'the count', 1, 50); need(hi > lo, 'The maximum must be above the minimum.'); need(hi - lo < 2 ** 48, 'That range is too wide.'); const out = Array.from({ length: c }, () => randomInt(lo, hi + 1)); return `**${out.join(', ')}**\n-# Between ${sep(lo)} and ${sep(hi)}`; });

/* ------------------------------------------- 2026-11-08g: 18 more maths */
const mi = (k) => emoji(k);
const hd = (k, t) => `${mi(k)} **${t}**`;
const erf = (x) => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return s * y; };
const normCdf = (z) => 0.5 * (1 + erf(z / Math.SQRT2));
const lnChoose = (n, k) => { k = Math.min(k, n - k); let s = 0; for (let i = 1; i <= k; i += 1)
    s += Math.log((n - k + i) / i); return s; };
const pos = (v, what) => { need(v > 0, `${what[0].toUpperCase()}${what.slice(1)} must be above 0.`); return v; };
const baseCmd = (name, base, prefix, label) => def(name, [], `Number in ${label}, with the other bases`, `${name} <number>`, `${name} 255`, (a) => {
    const t = String(a[0] ?? '').toLowerCase().replace(/[,_]/g, '');
    need(t.length > 0 && t.length <= 60, `Give a number (decimal, or with a 0x, 0b or 0o prefix).`);
    let v;
    try {
        v = /^-?(0x|0b|0o)/.test(t) ? BigInt(t.replace(/^-/, '')) * (t[0] === '-' ? -1n : 1n) : BigInt(t);
    }
    catch {
        throw new UsageError(`“${a[0]}” isn’t a whole number. Use digits, or a 0x, 0b or 0o prefix.`);
    }
    need(v >= -(10n ** 30n) && v <= 10n ** 30n, 'Keep it under 10^30.');
    const s = (b) => (v < 0n ? '-' : '') + (v < 0n ? -v : v).toString(b).toUpperCase();
    const main = { 2: s(2), 8: s(8), 16: s(16) }[base];
    return `${hd('chart_green', `${t} in ${label}: ${main.startsWith('-') ? '-' : ''}${prefix}${main.replace('-', '')}`)}\nDecimal \`${v}\`\nBinary \`${s(2)}\` • octal \`${s(8)}\` • hex \`${s(16)}\``;
});
baseCmd('bin', 2, '0b', 'binary');
baseCmd('hex', 16, '0x', 'hexadecimal');
baseCmd('oct', 8, '0o', 'octal');
def('fraction', ['tofraction', 'frac'], 'Decimal to fraction', 'fraction <decimal>', 'fraction 0.375', (a) => {
    const t = String(a[0] ?? '').replace(/,/g, '');
    need(/^-?(\d+\.?\d*|\.\d+)$/.test(t) && t.length <= 18, 'Give a decimal like 0.375 or 2.5.');
    const neg = t[0] === '-';
    const [w = '0', f = ''] = t.replace('-', '').split('.');
    let n = BigInt((w || '0') + f);
    let d = 10n ** BigInt(f.length);
    const g = (x, y) => (y ? g(y, x % y) : x);
    const k = g(n, d) || 1n;
    n /= k;
    d /= k;
    const whole = n / d;
    const mixed = whole > 0n && n % d !== 0n ? ` • mixed number ${neg ? '-' : ''}${whole} ${n % d}/${d}` : '';
    return `${hd('chart_green', `${t} = ${neg ? '-' : ''}${n}/${d}`)}\nPercent ${fmt(Number(t) * 100)}%${mixed}`;
});
def('decimal', ['todecimal', 'fracdec'], 'Fraction to decimal', 'decimal <a/b | whole a/b>', 'decimal 22/7', (a) => {
    const m = /^(?:(-?\d+)\s+)?(-?\d+)\s*\/\s*(\d+)$/.exec(a.join(' ').trim());
    need(m, 'Give a fraction like 22/7, or a mixed number like 1 3/4.');
    const whole = BigInt(m[1] ?? 0);
    const neg = (m[1] ?? m[2]).startsWith('-');
    const d = BigInt(m[3]);
    need(d !== 0n, 'The bottom can’t be 0.');
    let n = BigInt(m[2]);
    if (m[1] !== undefined)
        n = (whole < 0n || neg ? -1n : 1n) * (BigInt(Math.abs(Number(whole))) * d + (n < 0n ? -n : n));
    need(d < 10n ** 9n, 'Keep the bottom under a billion.');
    const sign = n < 0n ? '-' : '';
    let r = n < 0n ? -n : n;
    const ip = r / d;
    r %= d;
    const seen = new Map();
    let digits = '';
    while (r !== 0n && !seen.has(r) && digits.length < 60) {
        seen.set(r, digits.length);
        r *= 10n;
        digits += (r / d).toString();
        r %= d;
    }
    let out;
    let note = 'It ends.';
    if (r === 0n)
        out = digits ? `${ip}.${digits}` : `${ip}`;
    else {
        const at = seen.get(r);
        out = at === undefined ? `${ip}.${digits}…` : `${ip}.${digits.slice(0, at)}(${digits.slice(at)})`;
        note = at === undefined ? 'It repeats for a long time.' : `It repeats: ${digits.length - at} digit${digits.length - at > 1 ? 's' : ''} in the loop.`;
    }
    return `${hd('chart_green', `${a.join(' ')} = ${sign}${out}`)}\n${note} As a percent: ${fmt((Number(n) / Number(d)) * 100)}%`;
});
def('rounddiv', ['divmod', 'remainder'], 'Division with remainder', 'rounddiv <a> <b>', 'rounddiv 47 5', (a) => {
    const x = int(a[0], 'the number to divide');
    const y = int(a[1], 'the divisor');
    need(y !== 0, 'You can’t divide by 0.');
    const q = Math.trunc(x / y);
    const r = x - q * y;
    return `${hd('chart_green', `${sep(x)} ÷ ${sep(y)} = ${sep(q)} remainder ${sep(r)}`)}\nDecimal ${fmt(x / y)} • floor ${Math.floor(x / y)} • ceiling ${Math.ceil(x / y)}\nCheck: ${sep(q)} × ${sep(y)} + ${sep(r)} = ${sep(x)}`;
});
def('probability', ['prob', 'odds'], 'Odds from favourable and total outcomes', 'probability <favourable> <total>', 'probability 4 52', (a) => {
    const f = num(a[0], 'the favourable outcomes');
    const t = num(a[1], 'the total outcomes');
    need(t > 0 && f >= 0 && f <= t, 'The total must be above 0 and the favourable outcomes can’t be more than the total.');
    const p = f / t;
    return `${hd('chart_green', `Probability ${fmt(p)} (${fmt(p * 100)}%)`)}\n${f > 0 ? `About 1 in ${fmt(t / f)}` : 'Never happens'} • odds ${fmt(f)} to ${fmt(t - f)} for, ${fmt(t - f)} to ${fmt(f)} against\nOpposite: ${fmt(1 - p)} (${fmt((1 - p) * 100)}%)`;
});
const SHAPES = {
    area: {
        circle: [['radius'], (r) => Math.PI * r * r], square: [['side'], (s) => s * s], rectangle: [['width', 'height'], (w, h) => w * h],
        triangle: [['base', 'height'], (b, h) => (b * h) / 2], trapezoid: [['side a', 'side b', 'height'], (x, y, h) => ((x + y) / 2) * h],
        parallelogram: [['base', 'height'], (b, h) => b * h], rhombus: [['diagonal 1', 'diagonal 2'], (p, q) => (p * q) / 2],
        ellipse: [['semi-axis a', 'semi-axis b'], (x, y) => Math.PI * x * y], sector: [['radius', 'angle in degrees'], (r, d) => (Math.PI * r * r * d) / 360],
        polygon: [['number of sides', 'side length'], (n, s) => (n * s * s) / (4 * Math.tan(Math.PI / n))],
    },
    perimeter: {
        circle: [['radius'], (r) => 2 * Math.PI * r], square: [['side'], (s) => 4 * s], rectangle: [['width', 'height'], (w, h) => 2 * (w + h)],
        triangle: [['side a', 'side b', 'side c'], (x, y, z) => x + y + z], trapezoid: [['side a', 'side b', 'side c', 'side d'], (a1, b1, c1, d1) => a1 + b1 + c1 + d1],
        parallelogram: [['side a', 'side b'], (x, y) => 2 * (x + y)], rhombus: [['side'], (s) => 4 * s],
        ellipse: [['semi-axis a', 'semi-axis b'], (x, y) => Math.PI * (3 * (x + y) - Math.sqrt((3 * x + y) * (x + 3 * y)))],
        polygon: [['number of sides', 'side length'], (n, s) => n * s],
    },
    volume: {
        cube: [['side'], (s) => s ** 3], box: [['length', 'width', 'height'], (l, w, h) => l * w * h], sphere: [['radius'], (r) => (4 / 3) * Math.PI * r ** 3],
        hemisphere: [['radius'], (r) => (2 / 3) * Math.PI * r ** 3], cylinder: [['radius', 'height'], (r, h) => Math.PI * r * r * h],
        cone: [['radius', 'height'], (r, h) => (Math.PI * r * r * h) / 3], pyramid: [['base length', 'base width', 'height'], (l, w, h) => (l * w * h) / 3],
        torus: [['major radius', 'minor radius'], (R, r) => 2 * Math.PI * Math.PI * R * r * r],
    },
};
const ALIASES = { cuboid: 'box', rect: 'rectangle', tri: 'triangle', poly: 'polygon', ball: 'sphere', can: 'cylinder', donut: 'torus' };
const shapeCmd = (kind, unit, extra) => def(kind, [], `${kind[0].toUpperCase()}${kind.slice(1)} of a shape`, `${kind} <shape> <measurements>`, `${kind} ${kind === 'volume' ? 'cylinder 3 10' : 'rectangle 4 6'}`, (a) => {
    const names = Object.keys(SHAPES[kind]);
    let key = String(a[0] ?? '').toLowerCase();
    key = ALIASES[key] ?? key;
    need(SHAPES[kind][key], `Shapes: ${names.join(', ')}. Example: ${kind} ${kind === 'volume' ? 'cylinder 3 10' : 'rectangle 4 6'}`);
    const [labels, fn] = SHAPES[kind][key];
    const v = labels.map((l, i) => pos(num(a[i + 1], `the ${l}`), `the ${l}`));
    if (key === 'polygon')
        need(Number.isInteger(v[0]) && v[0] >= 3 && v[0] <= 1000, 'A polygon needs a whole number of sides, from 3 to 1,000.');
    if (key === 'sector')
        need(v[1] <= 360, 'The angle can’t be more than 360.');
    if (kind === 'area' && key === 'triangle' && a.length >= 4) {
        const [x, y, z] = [pos(num(a[1], 'side a'), 'side a'), pos(num(a[2], 'side b'), 'side b'), pos(num(a[3], 'side c'), 'side c')];
        need(x + y > z && x + z > y && y + z > x, 'Those three sides can’t make a triangle.');
        const s = (x + y + z) / 2;
        return `${hd('chart_green', `Area of the triangle ${fmt(Math.sqrt(s * (s - x) * (s - y) * (s - z)))}${unit}`)}\nFrom three sides (Heron’s formula) • perimeter ${fmt(x + y + z)}`;
    }
    if (kind === 'perimeter' && key === 'triangle')
        need(v[0] + v[1] > v[2] && v[0] + v[2] > v[1] && v[1] + v[2] > v[0], 'Those three sides can’t make a triangle.');
    const result = fn(...v);
    return `${hd('chart_green', `${kind[0].toUpperCase()}${kind.slice(1)} of the ${key} ${fmt(result)}${unit}`)}\n${labels.map((l, i) => `${l} ${fmt(v[i])}`).join(' • ')}${extra?.(key, v) ?? ''}\n-# Use any one unit. The answer is in that unit${kind === 'area' ? ' squared' : kind === 'volume' ? ' cubed' : ''}.`;
});
shapeCmd('area', '', (key, v) => (key === 'triangle' ? '\nTip: give three sides (area triangle 3 4 5) to use Heron’s formula.' : ''));
shapeCmd('perimeter', '', () => '');
shapeCmd('volume', '', (key, v) => (key === 'sphere' ? `\nSurface area ${fmt(4 * Math.PI * v[0] ** 2)}` : key === 'cube' ? `\nSurface area ${fmt(6 * v[0] ** 2)}` : key === 'cylinder' ? `\nSurface area ${fmt(2 * Math.PI * v[0] * (v[0] + v[1]))}` : key === 'box' ? `\nSurface area ${fmt(2 * (v[0] * v[1] + v[0] * v[2] + v[1] * v[2]))}` : ''));
def('trig', ['sincos', 'trigonometry'], 'sin, cos, tan of an angle', 'trig <angle> [deg|rad]', 'trig 30', (a) => {
    const m = /^(.*?)(deg|rad|°)?$/i.exec(a.join('').trim());
    const unit = (m[2] ?? a[1] ?? 'deg').toLowerCase();
    const ang = num(m[1] || a[0], 'the angle');
    const r = unit.startsWith('r') ? ang : (ang * Math.PI) / 180;
    const clean = (x) => (Math.abs(x) < 1e-12 ? 0 : x);
    const [s, c] = [clean(Math.sin(r)), clean(Math.cos(r))];
    const t = c === 0 ? 'undefined' : fmt(clean(Math.tan(r)));
    return `${hd('chart_green', `${fmt(ang)}${unit.startsWith('r') ? ' rad' : '°'}`)}\nsin ${fmt(s)} • cos ${fmt(c)} • tan ${t}\ncsc ${s === 0 ? 'undefined' : fmt(1 / s)} • sec ${c === 0 ? 'undefined' : fmt(1 / c)} • cot ${s === 0 ? 'undefined' : fmt(c / s)}\n${unit.startsWith('r') ? `Degrees ${fmt((ang * 180) / Math.PI)}` : `Radians ${fmt(r)}`}`;
});
def('zscore', ['z', 'zvalue'], 'Z-score and percentile', 'zscore <value> <mean> <standard deviation>', 'zscore 85 70 10', (a) => {
    const x = num(a[0], 'the value');
    const mu = num(a[1], 'the mean');
    const sd = pos(num(a[2], 'the standard deviation'), 'the standard deviation');
    const z = (x - mu) / sd;
    const p = normCdf(z);
    return `${hd('chart_green', `Z-score ${fmt(z)}`)}\n${fmt(x)} is ${fmt(Math.abs(z))} standard deviation${Math.abs(z) === 1 ? '' : 's'} ${z < 0 ? 'below' : z > 0 ? 'above' : 'at'} the mean\nPercentile ${fmt(p * 100)}% (${fmt((1 - p) * 100)}% score higher) • assumes a normal distribution`;
});
def('palindromic', ['palindrome', 'nextpalindrome'], 'Next palindromic number', 'palindromic <n>', 'palindromic 12321', (a) => {
    const s = String(a[0] ?? '').replace(/,/g, '');
    need(/^\d{1,60}$/.test(s), 'Give a whole number (60 digits at most).');
    const isPal = (t) => t === [...t].reverse().join('');
    const n = BigInt(s);
    const L = s.length;
    const mirror = (h) => h + [...(L % 2 ? h.slice(0, -1) : h)].reverse().join('');
    const half = s.slice(0, Math.ceil(L / 2));
    let cand = BigInt(mirror(half));
    if (cand <= n) {
        const h2 = (BigInt(half) + 1n).toString();
        cand = h2.length > half.length ? 10n ** BigInt(L) + 1n : BigInt(mirror(h2));
    }
    return `${hd('chart_green', `Next palindrome after ${sep(s)}: ${sep(cand)}`)}\n${sep(s)} ${isPal(s) ? 'is' : 'isn’t'} a palindrome itself • ${sep(cand - n)} away`;
});
def('sequence', ['seq', 'nextterms'], 'Spot a sequence and give the next terms', 'sequence <3 or more numbers>', 'sequence 2 4 8 16', (a) => {
    const v = list(a, 3);
    need(v.length <= 40, 'Give 40 numbers at most.');
    const d1 = v.slice(1).map((x, i) => x - v[i]);
    const next = (gen) => Array.from({ length: 5 }, (_, i) => fmt(gen(i + 1))).join(', ');
    const eq = (arr) => arr.every((x) => Math.abs(x - arr[0]) < 1e-9 * Math.max(1, Math.abs(arr[0])));
    let kind;
    let rule;
    let nxt;
    const n = v.length;
    if (eq(d1)) {
        kind = 'Arithmetic';
        rule = `add ${fmt(d1[0])} each time`;
        nxt = next((i) => v[n - 1] + d1[0] * i);
    }
    else if (v.every((x) => x !== 0) && eq(v.slice(1).map((x, i) => x / v[i]))) {
        const r = v[1] / v[0];
        kind = 'Geometric';
        rule = `multiply by ${fmt(r)} each time`;
        nxt = next((i) => v[n - 1] * r ** i);
    }
    else if (n >= 4 && eq(d1.slice(1).map((x, i) => x - d1[i]))) {
        const dd = d1[1] - d1[0];
        kind = 'Quadratic';
        rule = `the gaps change by ${fmt(dd)} each time`;
        nxt = next((i) => v[n - 1] + d1[n - 2] * i + (dd * i * (i + 1)) / 2);
    }
    else if (n >= 4 && v.slice(2).every((x, i) => Math.abs(x - v[i + 1] - v[i]) < 1e-9)) {
        kind = 'Fibonacci-style';
        rule = 'each term is the sum of the two before';
        const t = [...v];
        for (let i = 0; i < 5; i += 1)
            t.push(t[t.length - 1] + t[t.length - 2]);
        nxt = t.slice(n).map(fmt).join(', ');
    }
    else
        throw new UsageError('I can spot arithmetic, geometric, quadratic and Fibonacci-style sequences, and this isn’t one of them.');
    return `${hd('chart_green', `${kind} sequence`)}\nRule: ${rule}\nNext five: ${nxt}`;
});
const parseEq = (s) => {
    const side = (t) => {
        const o = { x: 0, y: 0, c: 0 };
        const re = /([+-]?)(\d*\.?\d*)([xy]?)/gi;
        let m;
        const clean = t.replace(/\s+/g, '');
        need(/^[0-9xy+\-.*]+$/i.test(clean), 'Equations can only use numbers, x, y, + and -.');
        while ((m = re.exec(clean)) && m[0] !== '') {
            const k = m[2] === '' ? (m[3] ? 1 : 0) : Number(m[2]);
            const sg = m[1] === '-' ? -1 : 1;
            if (m[3])
                o[m[3].toLowerCase()] += sg * k;
            else
                o.c += sg * k;
        }
        return o;
    };
    const [l, r] = s.split('=');
    need(l !== undefined && r !== undefined && s.split('=').length === 2, `“${s}” isn’t an equation. Write it like 2x+3y=13.`);
    const L = side(l);
    const R = side(r);
    return [L.x - R.x, L.y - R.y, R.c - L.c];
};
def('linear', ['simultaneous', 'system'], 'Solve two equations in x and y', 'linear <equation 1> ; <equation 2>', 'linear 2x+3y=13 ; x-y=1', (a) => {
    let parts = a.join(' ').split(/\s*(?:;|,|\band\b)\s*/i).filter(Boolean);
    if (parts.length < 2)
        parts = a.filter((x) => x.includes('='));
    need(parts.length === 2, 'Give two equations, like linear 2x+3y=13 ; x-y=1');
    const [a1, b1, c1] = parseEq(parts[0]);
    const [a2, b2, c2] = parseEq(parts[1]);
    const det = a1 * b2 - a2 * b1;
    if (Math.abs(det) < 1e-12) {
        const same = Math.abs(a1 * c2 - a2 * c1) < 1e-9 && Math.abs(b1 * c2 - b2 * c1) < 1e-9;
        return `${hd('warn2_amber', same ? 'Infinitely many solutions' : 'No solution')}\n${same ? 'The two equations describe the same line.' : 'The lines are parallel, so they never meet.'}`;
    }
    const x = (c1 * b2 - c2 * b1) / det;
    const y = (a1 * c2 - a2 * c1) / det;
    return `${hd('chart_green', `x = ${fmt(x)}, y = ${fmt(y)}`)}\n${parts[0].replace(/\s+/g, '')} and ${parts[1].replace(/\s+/g, '')}`;
});
def('binomial', ['binom'], 'Binomial probability', 'binomial <trials> <successes> <chance of success>', 'binomial 10 3 0.5', (a) => {
    const n = int(a[0], 'the number of trials', 1, 100000);
    const k = int(a[1], 'the number of successes', 0, n);
    let p = num(a[2], 'the chance of success (0 to 1, or a % like 50%)');
    if (String(a[2]).endsWith('%'))
        p = parseFloat(a[2]) / 100;
    need(p >= 0 && p <= 1, 'The chance must be between 0 and 1 (or 0% to 100%).');
    const pmf = (j) => (p === 0 ? (j === 0 ? 1 : 0) : p === 1 ? (j === n ? 1 : 0) : Math.exp(lnChoose(n, j) + j * Math.log(p) + (n - j) * Math.log(1 - p)));
    const lo = Math.max(0, k - 2000);
    let cdf = 0;
    for (let j = lo; j <= k; j += 1)
        cdf += pmf(j);
    cdf = Math.min(1, cdf);
    const exact = pmf(k);
    return `${hd('chart_green', `P(exactly ${k}) = ${fmt(exact)} (${fmt(exact * 100)}%)`)}\nAt most ${k}: ${fmt(cdf)} • at least ${k}: ${fmt(Math.min(1, Math.max(0, 1 - cdf + exact)))}\nMean ${fmt(n * p)} • standard deviation ${fmt(Math.sqrt(n * p * (1 - p)))}`;
});
def('dice', ['diceprob', 'diceodds'], 'Probability of a dice total', 'dice <N>d<S> <total>', 'dice 2d6 7', (a) => {
    const m = /^(\d+)d(\d+)$/i.exec(String(a[0] ?? ''));
    need(m, 'Give the dice like 2d6 (up to 20 dice, up to 100 sides), then the total.');
    const [cnt, sides] = [Number(m[1]), Number(m[2])];
    need(cnt >= 1 && cnt <= 20 && sides >= 2 && sides <= 100, 'Up to 20 dice with 2 to 100 sides.');
    let dist = [1];
    for (let i = 0; i < cnt; i += 1) {
        const nd = new Array(dist.length + sides - 1).fill(0);
        dist.forEach((p, s) => { for (let f = 1; f <= sides; f += 1)
            nd[s + f - 1] += p / sides; });
        dist = nd;
    }
    const min = cnt;
    const max = cnt * sides;
    if (a[1] === undefined)
        return `${hd('chart_green', `${cnt}d${sides}`)}\nRange ${min} to ${max} • average ${fmt((cnt * (sides + 1)) / 2)} • most likely ${fmt(min - 1 + dist.indexOf(Math.max(...dist)) + 1)}\nGive a total for odds: dice ${cnt}d${sides} ${Math.round((min + max) / 2)}`;
    const t = int(a[1], 'the total', 0, 100000);
    const at = t >= min && t <= max ? dist[t - min] : 0;
    const ge = dist.slice(Math.max(0, t - min)).reduce((x, y) => x + y, 0);
    const le = t < min ? 0 : dist.slice(0, t - min + 1).reduce((x, y) => x + y, 0);
    return `${hd('chart_green', `${cnt}d${sides} making ${t}: ${fmt(at * 100)}%`)}\n${at > 0 ? `About 1 in ${fmt(1 / at)}` : 'Not possible'} • ${t} or more ${fmt(Math.min(1, ge) * 100)}% • ${t} or less ${fmt(Math.min(1, le) * 100)}%`;
});
def('correlation', ['correl', 'pearson'], 'Correlation of two lists', 'correlation <x numbers> | <y numbers>', 'correlation 1 2 3 4 5 | 2 4 5 4 6', (a) => {
    const parts = a.join(' ').split(/\s*(?:\||\bvs\b)\s*/i);
    need(parts.length === 2, 'Put a | between the two lists, like correlation 1 2 3 4 | 2 4 5 9');
    const x = list([parts[0]], 3);
    const y = list([parts[1]], 3);
    need(x.length === y.length, `The lists need the same length (${x.length} and ${y.length}).`);
    const mx = x.reduce((s, v) => s + v, 0) / x.length;
    const my = y.reduce((s, v) => s + v, 0) / y.length;
    const sxy = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0);
    const sxx = x.reduce((s, v) => s + (v - mx) ** 2, 0);
    const syy = y.reduce((s, v) => s + (v - my) ** 2, 0);
    need(sxx > 0 && syy > 0, 'Each list needs at least two different values.');
    const r = sxy / Math.sqrt(sxx * syy);
    const ar = Math.abs(r);
    const word = ar >= 0.9 ? 'very strong' : ar >= 0.7 ? 'strong' : ar >= 0.4 ? 'moderate' : ar >= 0.2 ? 'weak' : 'almost no';
    const slope = sxy / sxx;
    return `${hd('chart_green', `Correlation r = ${fmt(r)}`)}\nA ${word} ${r < 0 ? 'negative' : 'positive'} relationship from ${x.length} pairs • r² ${fmt(r * r)}\nBest-fit line: y = ${fmt(slope)}x ${my - slope * mx < 0 ? '−' : '+'} ${fmt(Math.abs(my - slope * mx))}\n-# Correlation isn’t causation.`;
});


/* ------------------------------------------- 2026-11-08h: 5 more maths */
function magicSquare(n) {
    const m = Array.from({ length: n }, () => Array(n).fill(0));
    const odd = (size, grid, add = 0) => { let i = 0; let j = (size - 1) / 2; for (let k = 1; k <= size * size; k += 1) {
        grid[i][j] = k + add;
        const ni = (i - 1 + size) % size;
        const nj = (j + 1) % size;
        if (grid[ni][nj]) {
            i = (i + 1) % size;
        }
        else {
            i = ni;
            j = nj;
        }
    } };
    if (n % 2 === 1) {
        odd(n, m);
    }
    else if (n % 4 === 0) {
        let k = 1;
        for (let i = 0; i < n; i += 1)
            for (let j = 0; j < n; j += 1) {
                m[i][j] = (i % 4 === j % 4) || ((i % 4) + (j % 4) === 3) ? n * n + 1 - k : k;
                k += 1;
            }
    }
    else {
        const h = n / 2;
        const sub = Array.from({ length: h }, () => Array(h).fill(0));
        odd(h, sub);
        for (let i = 0; i < h; i += 1)
            for (let j = 0; j < h; j += 1) {
                m[i][j] = sub[i][j];
                m[i + h][j + h] = sub[i][j] + h * h;
                m[i][j + h] = sub[i][j] + 2 * h * h;
                m[i + h][j] = sub[i][j] + 3 * h * h;
            }
        const k = (n - 2) / 4;
        for (let i = 0; i < h; i += 1) {
            const cols = [];
            for (let j = 0; j < k; j += 1)
                cols.push(i === (h - 1) / 2 ? j + 1 : j);
            for (let j = n - k + 1; j < n; j += 1)
                cols.push(j);
            for (const j of cols)
                [m[i][j], m[i + h][j]] = [m[i + h][j], m[i][j]];
        }
    }
    return m;
}
const grid = (rows) => { const cells = rows.map((r) => r.map((v) => fmt(v))); const w = Math.max(...cells.flat().map((c) => c.length)); return cells.map((r) => r.map((c) => c.padStart(w)).join('  ')).join('\n'); };
def('magic', ['magicsquare'], 'Magic square of any size from 3 to 15', 'magic <size>', 'magic 4', (a) => { const n = int(a[0], 'the size', 3, 15); const m = magicSquare(n); return `${hd('chart_green', `${n}×${n} magic square`)}\n\`\`\`\n${grid(m)}\n\`\`\`\nEvery row, column and diagonal adds up to **${sep((n * (n * n + 1)) / 2)}**.`; });
def('histogram', ['hist', 'distribution'], 'Text histogram of a list of numbers', 'histogram <numbers> [bins=5]', 'histogram 1 2 2 3 3 3 4 4 5 bins=5', (a) => {
    const binArg = a.find((x) => /^bins?=\d+$/i.test(x));
    const v = list(a.filter((x) => x !== binArg), 2);
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    need(hi > lo, 'The numbers need at least two different values.');
    const bins = binArg ? Number(binArg.split('=')[1]) : Math.min(12, Math.max(3, Math.ceil(Math.log2(v.length) + 1)));
    need(bins >= 2 && bins <= 20, 'Use between 2 and 20 bins.');
    const w = (hi - lo) / bins;
    const counts = Array(bins).fill(0);
    for (const x of v)
        counts[Math.min(bins - 1, Math.floor((x - lo) / w))] += 1;
    const labels = counts.map((_, i) => `${fmt(Number((lo + i * w).toPrecision(6)))} to ${fmt(Number((lo + (i + 1) * w).toPrecision(6)))}`);
    const lw = Math.max(...labels.map((l) => l.length));
    const top = Math.max(...counts);
    return `${hd('chart_green', `Histogram of ${v.length} numbers`)}\n\`\`\`\n${counts.map((c, i) => `${labels[i].padStart(lw)} | ${'█'.repeat(Math.max(c ? 1 : 0, Math.round((c / top) * 24)))}${c ? ' ' : ''}${c}`).join('\n')}\n\`\`\`\nMin ${fmt(lo)} • max ${fmt(hi)} • ${bins} bins of width ${fmt(Number(w.toPrecision(6)))}`;
});
def('normaldist', ['normal', 'bellcurve'], 'Normal distribution probabilities', 'normaldist <mean> <sd> <x> [y]', 'normaldist 100 15 130', (a) => {
    const mu = num(a[0], 'the mean');
    const sd = num(a[1], 'the standard deviation');
    need(sd > 0, 'The standard deviation must be above zero.');
    const x = num(a[2], 'x');
    const pct = (p) => `${(Math.min(1, Math.max(0, p)) * 100).toFixed(2)}%`;
    const z = (x - mu) / sd;
    if (a[3] === undefined)
        return `${hd('chart_green', `P(X ≤ ${fmt(x)}) = ${pct(normCdf(z))}`)}\nP(X > ${fmt(x)}) = ${pct(1 - normCdf(z))} • z-score ${fmt(Number(z.toFixed(4)))}\nMean ${fmt(mu)}, standard deviation ${fmt(sd)}`;
    const y = num(a[3], 'y');
    const [lo, hi] = x <= y ? [x, y] : [y, x];
    return `${hd('chart_green', `P(${fmt(lo)} < X < ${fmt(hi)}) = ${pct(normCdf((hi - mu) / sd) - normCdf((lo - mu) / sd))}`)}\nz-scores ${fmt(Number(((lo - mu) / sd).toFixed(4)))} to ${fmt(Number(((hi - mu) / sd).toFixed(4)))}\nMean ${fmt(mu)}, standard deviation ${fmt(sd)}`;
});
const CNUM = '(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?';
function parseC(s) {
    const t = String(s ?? '').replace(/\s/g, '').toLowerCase().replace(/j$/, 'i');
    const unit = (u) => (u === '' || u === '+' ? 1 : u === '-' ? -1 : Number(u));
    let m = new RegExp(`^[+-]?${CNUM}$`).exec(t);
    if (m)
        return [Number(t), 0];
    m = new RegExp(`^([+-]?${CNUM})([+-](?:${CNUM})?)i$`).exec(t);
    if (m)
        return [Number(m[1]), unit(m[2])];
    m = new RegExp(`^([+-]?(?:${CNUM})?)i$`).exec(t);
    if (m)
        return [0, unit(m[1])];
    throw new UsageError('Write complex numbers without spaces, like 3+4i, 2-i, 5 or -2i.');
}
const cfmt = ([re, im]) => { const c = (x) => (Math.abs(x) < 1e-10 ? 0 : x); const r = c(re); const i = c(im); if (i === 0)
    return fmt(r); if (r === 0)
    return `${i === 1 ? '' : i === -1 ? '−' : fmt(i)}i`; return `${fmt(r)} ${i < 0 ? '−' : '+'} ${Math.abs(i) === 1 ? '' : fmt(Math.abs(i))}i`; };
const wrapC = (z) => { const s = cfmt(z); return /[ ]/.test(s) ? `(${s})` : s; };
def('complex', ['cx', 'imaginary'], 'Complex number arithmetic', 'complex <a+bi> [+|-|*|/|^ <c+di>]', 'complex 3+4i * 1-2i', (a) => {
    need(a.length === 1 || a.length === 3, 'Give one number (3+4i) or two with an operator between them: 3+4i * 1-2i');
    const z = parseC(a[0]);
    if (a.length === 1) {
        const mod = Math.hypot(z[0], z[1]);
        const arg = Math.atan2(z[1], z[0]);
        const sq = Math.sqrt((mod + z[0]) / 2);
        const sqi = Math.sign(z[1] || 1) * Math.sqrt((mod - z[0]) / 2);
        return `${hd('chart_green', cfmt(z))}\nModulus ${fmt(mod)} • argument ${fmt(arg)} rad (${fmt((arg * 180) / Math.PI)}°)\nConjugate ${cfmt([z[0], -z[1]])} • principal square root ${cfmt([sq, sqi])}\nPolar form ${fmt(mod)}(cos ${fmt(arg)} + i sin ${fmt(arg)})`;
    }
    const op = a[1];
    need(['+', '-', '*', '/', '^', 'x', '×', '÷'].includes(op), 'The operator must be +, -, *, / or ^, with spaces around it.');
    const w = parseC(a[2]);
    let r;
    if (op === '+')
        r = [z[0] + w[0], z[1] + w[1]];
    else if (op === '-')
        r = [z[0] - w[0], z[1] - w[1]];
    else if (op === '*' || op === 'x' || op === '×')
        r = [z[0] * w[0] - z[1] * w[1], z[0] * w[1] + z[1] * w[0]];
    else if (op === '/' || op === '÷') {
        const d = w[0] ** 2 + w[1] ** 2;
        need(d > 0, 'You can’t divide by zero.');
        r = [(z[0] * w[0] + z[1] * w[1]) / d, (z[1] * w[0] - z[0] * w[1]) / d];
    }
    else {
        need(w[1] === 0 && Number.isInteger(w[0]) && Math.abs(w[0]) <= 100, 'The power must be a whole number from -100 to 100.');
        need(!(z[0] === 0 && z[1] === 0 && w[0] < 0), 'Zero has no negative powers.');
        const mod = Math.hypot(z[0], z[1]) ** w[0];
        const arg = Math.atan2(z[1], z[0]) * w[0];
        r = [mod * Math.cos(arg), mod * Math.sin(arg)];
    }
    return `${hd('chart_green', `${wrapC(z)} ${op} ${wrapC(w)} = ${cfmt(r)}`)}\nModulus of the result ${fmt(Math.hypot(r[0], r[1]))}`;
});
const readMatrices = (text) => text.split('|').map((m) => { const rows = m.split(';').map((r) => r.trim().split(/[\s,]+/).filter(Boolean).map((x) => num(x, 'a number in the matrix'))).filter((r) => r.length); need(rows.length >= 1 && rows.length <= 8, 'A matrix can have 1 to 8 rows.'); need(rows.every((r) => r.length === rows[0].length), 'Every row needs the same number of entries.'); need(rows[0].length <= 8, 'A matrix can have up to 8 columns.'); return rows; });
function elimination(m) {
    const n = m.length;
    const a = m.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
    let det = 1;
    for (let c = 0; c < n; c += 1) {
        let p = c;
        for (let r = c + 1; r < n; r += 1)
            if (Math.abs(a[r][c]) > Math.abs(a[p][c]))
                p = r;
        if (Math.abs(a[p][c]) < 1e-12)
            return { det: 0, inv: null };
        if (p !== c) {
            [a[p], a[c]] = [a[c], a[p]];
            det = -det;
        }
        det *= a[c][c];
        const d = a[c][c];
        for (let j = 0; j < 2 * n; j += 1)
            a[c][j] /= d;
        for (let r = 0; r < n; r += 1)
            if (r !== c) {
                const f = a[r][c];
                for (let j = 0; j < 2 * n; j += 1)
                    a[r][j] -= f * a[c][j];
            }
    }
    return { det, inv: a.map((r) => r.slice(n)) };
}
const tidy = (rows) => rows.map((r) => r.map((x) => Number(x.toPrecision(10)) + 0));
def('matrix', ['mat', 'matrices'], 'Matrix determinant, inverse, transpose, add and multiply', 'matrix <det|inverse|transpose|trace|add|multiply> <rows split by ;>  (two matrices split by |)', 'matrix multiply 1 2; 3 4 | 5 6; 7 8', (a) => {
    const op = String(a[0] ?? '').toLowerCase();
    const ops = { det: 'det', determinant: 'det', inverse: 'inverse', inv: 'inverse', transpose: 'transpose', trace: 'trace', add: 'add', multiply: 'multiply', mul: 'multiply', times: 'multiply' };
    need(ops[op], 'Choose det, inverse, transpose, trace, add or multiply. Example: matrix det 1 2; 3 4');
    const mats = readMatrices(a.slice(1).join(' '));
    const A = mats[0];
    const kind = ops[op];
    const show = (title, rows) => `${hd('chart_green', title)}\n\`\`\`\n${grid(tidy(rows))}\n\`\`\``;
    if (kind === 'transpose')
        return show(`Transpose (${A[0].length}×${A.length})`, A[0].map((_, j) => A.map((r) => r[j])));
    if (kind === 'add' || kind === 'multiply') {
        need(mats.length === 2, 'Give two matrices with a | between them: matrix multiply 1 2; 3 4 | 5 6; 7 8');
        const B = mats[1];
        if (kind === 'add') {
            need(A.length === B.length && A[0].length === B[0].length, 'To add, both matrices need the same size.');
            return show('Sum', A.map((r, i) => r.map((x, j) => x + B[i][j])));
        }
        need(A[0].length === B.length, `To multiply, the first matrix’s columns (${A[0].length}) must match the second matrix’s rows (${B.length}).`);
        return show(`Product (${A.length}×${B[0].length})`, A.map((r) => B[0].map((_, j) => r.reduce((s, x, k) => s + x * B[k][j], 0))));
    }
    need(A.length === A[0].length, `That matrix is ${A.length}×${A[0].length}. This needs a square matrix.`);
    if (kind === 'trace')
        return `${hd('chart_green', `Trace ${fmt(A.reduce((s, r, i) => s + r[i], 0))}`)}\nThe sum of the diagonal of a ${A.length}×${A.length} matrix.`;
    const { det, inv } = elimination(A);
    if (kind === 'det')
        return `${hd('chart_green', `Determinant ${fmt(Number(det.toPrecision(10)) + 0)}`)}\n${det === 0 ? 'It is zero, so the matrix is singular and has no inverse.' : `Not zero, so the ${A.length}×${A.length} matrix can be inverted.`}`;
    need(inv, 'The determinant is zero, so this matrix is singular and has no inverse.');
    return show(`Inverse (determinant ${fmt(Number(det.toPrecision(10)))})`, inv);
});

export const math = defineCommand({
    name: 'math',
    aliases: ['maths'],
    module: 'Utility',
    description: 'Quick maths: expressions, statistics, primes, fractions, bases and geometry',
    cooldown: { uses: 8, windowMs: 20_000, scope: 'user' },
    subcommands: S,
});
