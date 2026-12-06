/**
 * Reddit lookups (subreddits, a subreddit's posts, search, one post): read by bounty's AI with its
 * own browser (core/aiweb.js). The model opens the Reddit pages through its provider's tools, so
 * Reddit's block on server addresses no longer matters and no Reddit key is needed.
 *
 * `redditPost` below still reads a post's raw JSON for `lookup media`, which needs the exact file
 * links (an AI-read link to a video file is not reliable). With REDDIT_CLIENT_ID and
 * REDDIT_CLIENT_SECRET that goes through Reddit's OAuth API; without them, the public .json pages.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { appToken, dropToken, env } from '../keys.js';
import { BOT_UA, clean, iso, parseUrl, qs, request } from '../http.js';
import { aiLookup, link, list, num, picture, text } from '../../aiweb.js';

const SERVICE = 'Reddit';
const UA = `bounty-discord-bot/1.0 (${BOT_UA})`;

async function token() {
    const id = env('REDDIT_CLIENT_ID');
    const secret = env('REDDIT_CLIENT_SECRET');
    if (!id || !secret)
        return null;
    return appToken('reddit', async () => {
        const body = await request('https://www.reddit.com/api/v1/access_token', {
            service: SERVICE,
            method: 'POST',
            headers: { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA },
            body: 'grant_type=client_credentials',
            authHint: 'Check REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET in .env.',
        });
        return { token: body.access_token, expiresIn: body.expires_in };
    });
}

async function rd(path, params, notFound) {
    const bearer = await token();
    const url = bearer
        ? `https://oauth.reddit.com${path}${qs({ ...params, raw_json: 1 })}`
        : `https://www.reddit.com${path}.json${qs({ ...params, raw_json: 1 })}`;
    try {
        return await request(url, { service: SERVICE, notFound, headers: { 'user-agent': UA, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) } });
    }
    catch (err) {
        if (bearer && /rejected the bot's API key/.test(err.message))
            dropToken('reddit');
        throw err;
    }
}

const sub = (s) => String(s ?? '').trim().replace(/^\/?r\//i, '').replace(/\/.*$/, '');

/** Post id from any Reddit post link (including redd.it and share links). */
async function postId(input) {
    let url = parseUrl(input, 'a Reddit post link');
    if (/\/s\/[^/]+/.test(url.pathname)) {
        // Share links (reddit.com/r/x/s/abc) redirect to the real post.
        const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) }).catch(() => null);
        if (res?.url)
            url = new URL(res.url);
    }
    if (/(^|\.)redd\.it$/.test(url.hostname))
        return url.pathname.split('/').filter(Boolean)[0];
    const m = url.pathname.match(/\/comments\/([a-z0-9]+)/i);
    if (!m)
        throw new UsageError('That does not look like a Reddit post link.');
    return m[1];
}

export async function redditPost(input) {
    const id = await postId(input);
    const [listing, comments] = await rd(`/comments/${id}`, { limit: 5, sort: 'top' }, 'That Reddit post does not exist or was removed.');
    const d = listing?.data?.children?.[0]?.data;
    if (!d)
        throw new NotFoundError('That Reddit post does not exist or was removed.');
    return { post: d, comments: (comments?.data?.children ?? []).filter((c) => c.kind === 't1').map((c) => c.data) };
}

const POST_SHAPE = { title: 'post title', url: 'https://www.reddit.com/r/…/comments/…', score: 1234, comments: 56, author: 'username without u/', posted: 'YYYY-MM-DD' };
const isReddit = (u) => /(^|\.)(reddit\.com|redd\.it)$/i.test((() => { try { return new URL(u).hostname; } catch { return ''; } })());
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? '')) ? String(v).slice(0, 10) : undefined);
/** A post from the AI's answer, in the shape the lists show. Only links to Reddit itself are kept. */
function postItem(p, subreddit) {
    const url = link(p?.url);
    return clean({
        title: text(p?.title, 200),
        url: url && isReddit(url) ? url : undefined,
        score: num(p?.score) ?? undefined,
        comment_count: num(p?.comments) ?? undefined,
        subreddit: subreddit ? `r/${subreddit}` : text(p?.subreddit, 40) || undefined,
        author: text(p?.author, 40) ? `u/${text(p.author, 40).replace(/^u\//, '')}` : undefined,
        posted: day(p?.posted),
    });
}
const checkSub = (s) => {
    const name = sub(s);
    if (!/^[A-Za-z0-9_]{2,21}$/.test(name))
        throw new UsageError('That is not a subreddit name. Names are 2 to 21 letters, numbers or _.');
    return name;
};

export const routes = {
    '/v1/reddit/subreddit': async ({ subreddit }) => {
        const name = checkSub(subreddit);
        const d = await aiLookup({
            id: `reddit:sub:${name.toLowerCase()}`,
            task: `Report what Reddit shows about the subreddit r/${name}: its title, description, member count, when it was made, whether it is NSFW, and its icon. If Reddit says it does not exist, is banned or is private, say not found with that reason.`,
            urls: [`https://www.reddit.com/r/${name}/about.json`, `https://www.reddit.com/r/${name}/`],
            query: `r/${name} subreddit`,
            mustRead: 'reddit.com',
            shape: { found: true, title: 'the subreddit\'s title', description: 'its public description', members: 123456, online_now: 1234, created: 'YYYY-MM-DD', nsfw: false, icon: 'https://… icon picture' },
            notFound: 'No subreddit by that name.',
            ttl: 1800,
        });
        return clean({
            title: text(d.title, 120) || `r/${name}`,
            description: text(d.description, 500) || undefined,
            subscribers: num(d.members) ?? undefined,
            online_now: num(d.online_now) ?? undefined,
            created: day(d.created),
            nsfw: typeof d.nsfw === 'boolean' ? d.nsfw : undefined,
            icon: picture(d.icon, 'reddit.com') || undefined,
        });
    },

    '/v1/reddit/subreddit/posts': async ({ subreddit }) => {
        const name = checkSub(subreddit);
        const d = await aiLookup({
            id: `reddit:posts:${name.toLowerCase()}`,
            task: `List the current hot posts in r/${name}, as Reddit shows them now, up to 15, leaving out pinned (stickied) posts. Give each post's own link.`,
            urls: [`https://www.reddit.com/r/${name}/hot.json?limit=20`, `https://www.reddit.com/r/${name}/`],
            query: `r/${name} reddit`,
            mustRead: 'reddit.com',
            shape: { found: true, posts: [POST_SHAPE] },
            notFound: 'No subreddit by that name.',
            ttl: 600,
        });
        return list(d.posts, 15).map((p) => postItem(p, name)).filter((p) => p.title);
    },

    '/v1/reddit/search': async ({ query }) => {
        const q = String(query ?? '').trim().slice(0, 120);
        if (!q)
            throw new UsageError('Give something to search for.');
        const d = await aiLookup({
            id: `reddit:search:${q.toLowerCase().replace(/\s+/g, ' ')}`,
            task: `Find Reddit posts about "${q}", most relevant first, up to 15. Only posts on reddit.com, each with its own link.`,
            urls: [`https://www.reddit.com/search.json?q=${encodeURIComponent(q)}&limit=15&sort=relevance&type=link`],
            query: `site:reddit.com ${q}`,
            shape: { found: true, posts: [{ ...POST_SHAPE, subreddit: 'r/name' }] },
            notFound: 'No Reddit posts matched that search.',
            ttl: 900,
        });
        return list(d.posts, 15).map((p) => postItem(p)).filter((p) => p.title && p.url);
    },

    '/v1/reddit/post/comments': async ({ url }) => {
        const u = parseUrl(url, 'a Reddit post link');
        if (!isReddit(u.href) || !(/\/comments\/[a-z0-9]+/i.test(u.pathname) || /\/s\/[^/]+/.test(u.pathname) || /(^|\.)redd\.it$/i.test(u.hostname)))
            throw new UsageError('That does not look like a Reddit post link.');
        const page = /(^|\.)redd\.it$/i.test(u.hostname) ? `https://${u.hostname}${u.pathname}` : `https://www.reddit.com${u.pathname.replace(/\/$/, '')}`;
        const d = await aiLookup({
            id: `reddit:post:${u.hostname}${u.pathname.toLowerCase()}`,
            task: `Open this Reddit post and report it: its title, text, subreddit, author, score, upvote ratio, number of comments, when it was posted, the top comment, and the link or picture it shares. If it was deleted or removed, say not found.`,
            urls: [/\/comments\//.test(page) ? `${page}.json` : page, page],
            query: '',
            search: false,
            mustRead: 'reddit.com',
            shape: { found: true, title: 'post title', body: 'the post\'s text, if any', subreddit: 'r/name', author: 'username', score: 1234, upvote_ratio: 0.95, comments: 56, posted: 'YYYY-MM-DD', top_comment: { author: 'username', text: 'what it says' }, shared_link: 'https://… if the post links somewhere', image: 'https://… if the post is a picture' },
            notFound: 'That Reddit post does not exist or was removed.',
            ttl: 600,
        });
        const ratio = Number(d.upvote_ratio);
        const top = d.top_comment && typeof d.top_comment === 'object' ? d.top_comment : null;
        const topText = top ? text(top.text, 400).replace(/\s+/g, ' ') : '';
        return clean({
            title: text(d.title, 200),
            body: text(d.body, 1500) || undefined,
            subreddit: text(d.subreddit, 40) || undefined,
            author: text(d.author, 40) ? `u/${text(d.author, 40).replace(/^u\//, '')}` : undefined,
            score: num(d.score) ?? undefined,
            upvote_ratio: ratio > 0 && ratio <= 1 ? `${Math.round(ratio * 100)}%` : undefined,
            comment_count: num(d.comments) ?? undefined,
            posted: day(d.posted),
            top_comment: topText ? `u/${text(top.author, 40).replace(/^u\//, '') || '?'}: ${topText.slice(0, 120)}${topText.length > 120 ? '…' : ''}` : undefined,
            link: link(d.shared_link) || undefined,
            image: picture(d.image, 'reddit.com') || undefined,
        });
    },
};
