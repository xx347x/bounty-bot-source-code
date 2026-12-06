/**
 * Conditions for custom binds and custom deny-list entries (modules/roverify), e.g.
 *
 *     IsInGroup(964829128) and GetRank(964829128) >= 50 and not HasRole(123456789012345678)
 *     HasGamepass(1234567) or HasBadge(2124445684)
 *     AccountAge < 30
 *
 * Never run as JavaScript: the text is read by the small parser below into a tree, and the tree is worked out
 * against what bounty already knows about the person (their groups and ranks, items, badges and Discord roles).
 *
 *   IsInGroup(group)          in the group, any rank
 *   GetRank(group)            their rank number in it (0 when not in it)
 *   HasRank(group, rank)      exactly that rank; HasRank(group, min, max) for a range
 *   HasAsset(id), HasGamepass(id), HasBadge(id)
 *   HasRole(discord role id)  has that role in this server
 *   IsUser(roblox user id)    is that Roblox account
 *   AccountAge                days since the Roblox account was made
 *   and, or, not (also &&, ||, !), brackets, == != > >= < <=, numbers, true, false
 */
export class ConditionError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ConditionError';
    }
}

export const MAX_CODE = 400;
const MAX_CALLS = 25;
const FUNCS = {
    isingroup: { args: [1, 1], need: 'groups' },
    getrank: { args: [1, 1], need: 'groups' },
    hasrank: { args: [2, 3], need: 'groups' },
    hasasset: { args: [1, 1], need: 'assets' },
    hasgamepass: { args: [1, 1], need: 'passes' },
    haspass: { args: [1, 1], need: 'passes' },
    hasbadge: { args: [1, 1], need: 'badges' },
    hasrole: { args: [1, 1], need: null },
    isuser: { args: [1, 1], need: null },
    accountage: { args: [0, 0], need: 'created' },
};
/** The names as people should write them, for help text. */
export const FUNC_NAMES = ['IsInGroup', 'GetRank', 'HasRank', 'HasAsset', 'HasGamepass', 'HasBadge', 'HasRole', 'IsUser', 'AccountAge'];

function tokenize(src) {
    const out = [];
    const re = /\s*(?:(\d{1,20})|([A-Za-z_][A-Za-z0-9_]*)|(&&|\|\||==|!=|>=|<=|[()<>,!=]))/y;
    let i = 0;
    while (i < src.length) {
        if (/^\s*$/.test(src.slice(i)))
            break;
        re.lastIndex = i;
        const m = re.exec(src);
        if (!m)
            throw new ConditionError(`I can't read the condition from "${src.slice(i, i + 12).trim()}".`);
        i = re.lastIndex;
        if (m[1] !== undefined)
            out.push({ t: 'num', v: m[1] });
        else if (m[2] !== undefined) {
            const w = m[2].toLowerCase();
            if (w === 'and' || w === 'or' || w === 'not')
                out.push({ t: 'op', v: w === 'and' ? '&&' : w === 'or' ? '||' : '!' });
            else if (w === 'true' || w === 'false')
                out.push({ t: 'bool', v: w === 'true' });
            else
                out.push({ t: 'name', v: m[2] });
        }
        else
            out.push({ t: 'op', v: m[3] === '=' ? '==' : m[3] });
    }
    return out;
}

/** Reads a condition into a tree, or throws ConditionError with a sentence that says what's wrong. */
export function parseCondition(src) {
    const text = String(src ?? '').trim();
    if (!text)
        throw new ConditionError('The condition is empty.');
    if (text.length > MAX_CODE)
        throw new ConditionError(`Keep a condition under ${MAX_CODE} characters.`);
    const toks = tokenize(text);
    let pos = 0, calls = 0;
    const peek = () => toks[pos];
    const isOp = (v) => peek()?.t === 'op' && peek().v === v;
    const expect = (v) => {
        if (!isOp(v))
            throw new ConditionError(`Expected "${v}"${peek() ? ` before "${peek().v}"` : ' at the end'}.`);
        pos++;
    };
    const depth = { n: 0 };
    const guard = (fn) => {
        if (++depth.n > 30)
            throw new ConditionError('The condition has too many brackets inside each other.');
        try {
            return fn();
        }
        finally {
            depth.n--;
        }
    };
    const orExpr = () => guard(() => {
        let left = andExpr();
        while (isOp('||')) {
            pos++;
            left = { k: 'or', a: left, b: andExpr() };
        }
        return left;
    });
    const andExpr = () => {
        let left = notExpr();
        while (isOp('&&')) {
            pos++;
            left = { k: 'and', a: left, b: notExpr() };
        }
        return left;
    };
    const notExpr = () => guard(() => {
        if (isOp('!')) {
            pos++;
            return { k: 'not', a: notExpr() };
        }
        return cmpExpr();
    });
    const cmpExpr = () => {
        const left = atom();
        const op = peek();
        if (op?.t === 'op' && ['==', '!=', '>', '>=', '<', '<='].includes(op.v)) {
            pos++;
            return { k: 'cmp', op: op.v, a: left, b: atom() };
        }
        return left;
    };
    const atom = () => {
        const tok = peek();
        if (!tok)
            throw new ConditionError('The condition ends too soon.');
        if (tok.t === 'num') {
            pos++;
            return { k: 'num', v: tok.v };
        }
        if (tok.t === 'bool') {
            pos++;
            return { k: 'bool', v: tok.v };
        }
        if (isOp('(')) {
            pos++;
            const inner = orExpr();
            expect(')');
            return inner;
        }
        if (tok.t === 'name') {
            pos++;
            const key = tok.v.toLowerCase();
            const spec = FUNCS[key];
            if (!spec)
                throw new ConditionError(`"${tok.v}" isn't something rival knows. Use ${FUNC_NAMES.join(', ')}.`);
            if (++calls > MAX_CALLS)
                throw new ConditionError(`Use at most ${MAX_CALLS} checks in one condition.`);
            const args = [];
            if (isOp('(')) {
                pos++;
                if (!isOp(')')) {
                    for (;;) {
                        const a = peek();
                        if (a?.t !== 'num')
                            throw new ConditionError(`${tok.v} takes ID or rank numbers, like ${tok.v}(123456).`);
                        args.push(a.v);
                        pos++;
                        if (isOp(',')) {
                            pos++;
                            continue;
                        }
                        break;
                    }
                }
                expect(')');
            }
            const [lo, hi] = spec.args;
            if (args.length < lo || args.length > hi)
                throw new ConditionError(`${tok.v} takes ${lo === hi ? lo : `${lo} to ${hi}`} number${hi === 1 ? '' : 's'}.`);
            return { k: 'call', f: key, args };
        }
        throw new ConditionError(`I didn't expect "${tok.v}" there.`);
    };
    const tree = orExpr();
    if (pos < toks.length)
        throw new ConditionError(`I didn't expect "${toks[pos].v}" there.`);
    return tree;
}

/** What has to be looked up to work a condition out: { groups, created, assets: Set, passes: Set, badges: Set }. */
export function needsOf(tree, into = { groups: false, created: false, assets: new Set(), passes: new Set(), badges: new Set() }) {
    if (!tree)
        return into;
    if (tree.k === 'call') {
        const need = FUNCS[tree.f].need;
        if (need === 'groups')
            into.groups = true;
        else if (need === 'created')
            into.created = true;
        else if (need)
            into[need].add(String(tree.args[0]));
    }
    needsOf(tree.a, into);
    needsOf(tree.b, into);
    return into;
}

/**
 * Works a condition out. `facts`: { robloxId, groups: Map(groupId → { rank }), assets: Map(id → true|false|null),
 * passes: Map(...), badges: Set(id), roles: Set(discord role id), created: Date|null }. An item bounty couldn't see
 * (a private inventory) counts as not owned, and is added to `facts.hidden`.
 */
export function evaluate(tree, facts) {
    const val = (n) => {
        switch (n.k) {
            case 'num': return Number(n.v);
            case 'bool': return n.v;
            case 'not': return !truthy(val(n.a));
            case 'and': return truthy(val(n.a)) && truthy(val(n.b));
            case 'or': return truthy(val(n.a)) || truthy(val(n.b));
            case 'cmp': {
                const a = num(val(n.a)), b = num(val(n.b));
                switch (n.op) {
                    case '==': return a === b;
                    case '!=': return a !== b;
                    case '>': return a > b;
                    case '>=': return a >= b;
                    case '<': return a < b;
                    default: return a <= b;
                }
            }
            case 'call': return call(n.f, n.args.map(String));
            default: return false;
        }
    };
    const truthy = (v) => (typeof v === 'number' ? v !== 0 : Boolean(v));
    const num = (v) => (typeof v === 'boolean' ? Number(v) : Number(v) || 0);
    const owned = (map, id, label) => {
        const v = map?.get(id);
        if (v === null)
            (facts.hidden ??= new Set()).add(`${label} ${id}`);
        return v === true;
    };
    const call = (f, args) => {
        const g = () => facts.groups?.get(args[0]);
        switch (f) {
            case 'isingroup': return Boolean(g());
            case 'getrank': return g()?.rank ?? 0;
            case 'hasrank': {
                const rank = g()?.rank;
                if (rank === undefined)
                    return false;
                return args.length === 3 ? rank >= Number(args[1]) && rank <= Number(args[2]) : rank === Number(args[1]);
            }
            case 'hasasset': return owned(facts.assets, args[0], 'Asset');
            case 'hasgamepass':
            case 'haspass': return owned(facts.passes, args[0], 'Gamepass');
            case 'hasbadge': return facts.badges?.has(args[0]) ?? false;
            case 'hasrole': return facts.roles?.has(args[0]) ?? false;
            case 'isuser': return String(facts.robloxId) === args[0];
            case 'accountage': return facts.created ? Math.floor((Date.now() - new Date(facts.created).getTime()) / 86_400_000) : 0;
            default: return false;
        }
    };
    return truthy(val(tree));
}

/** Checks a condition and gives it back tidied (one space between words), or throws ConditionError. */
export function cleanCondition(src) {
    parseCondition(src);
    return String(src).trim().replace(/\s+/g, ' ');
}
