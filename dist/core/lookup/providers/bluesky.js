/**
 * Bluesky: the public AppView API (public.api.bsky.app). No key needed.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { clean, iso, parseUrl, qs, request } from '../http.js';

const SERVICE = 'Bluesky';
const xrpc = (method, params, notFound) => request(`https://public.api.bsky.app/xrpc/${method}${qs(params)}`, { service: SERVICE, notFound: notFound ?? 'No Bluesky account by that handle.', onError: notFoundOn400 });

/** Bluesky answers 400 "Profile not found" / "Actor not found" rather than 404. */
async function notFoundOn400(res) {
    if (res.status !== 400)
        return;
    const body = await res.clone().json().catch(() => null);
    if (/not found|could not find|unable to resolve/i.test(body?.message ?? ''))
        throw new NotFoundError('Nothing on Bluesky matches that.');
}

/** "@user", "user", "user.bsky.social" or a did. */
function actor(input) {
    const a = String(input ?? '').trim().replace(/^@/, '');
    if (!a)
        throw new UsageError('Give a Bluesky handle, like user.bsky.social.');
    if (a.startsWith('did:') || a.includes('.'))
        return a;
    return `${a}.bsky.social`;
}
const postUrl = (handle, uri) => `https://bsky.app/profile/${handle}/post/${uri.split('/').pop()}`;
const imageOf = (embed) => embed?.images?.[0]?.fullsize ?? embed?.media?.images?.[0]?.fullsize ?? embed?.thumbnail ?? embed?.external?.thumb;

export async function blueskyPost(input) {
    const url = parseUrl(input, 'a Bluesky post link');
    const m = url.pathname.match(/\/profile\/([^/]+)\/post\/([^/?#]+)/);
    if (!m)
        throw new UsageError('That does not look like a Bluesky post link.');
    let did = m[1];
    if (!did.startsWith('did:'))
        did = (await xrpc('com.atproto.identity.resolveHandle', { handle: did })).did;
    const thread = await xrpc('app.bsky.feed.getPostThread', { uri: `at://${did}/app.bsky.feed.post/${m[2]}`, depth: 0, parentHeight: 0 }, 'That Bluesky post does not exist or was deleted.');
    return thread.thread?.post;
}

export const routes = {
    '/v1/bluesky/profile': async ({ handle }) => {
        const p = await xrpc('app.bsky.actor.getProfile', { actor: actor(handle) });
        return clean({
            display_name: p.displayName,
            handle: `@${p.handle}`,
            description: p.description,
            followers_count: p.followersCount,
            following_count: p.followsCount,
            posts_count: p.postsCount,
            joined: iso(p.createdAt),
            avatar: p.avatar,
        });
    },

    '/v1/bluesky/user/posts': async ({ handle }) => {
        const feed = await xrpc('app.bsky.feed.getAuthorFeed', { actor: actor(handle), limit: 20, filter: 'posts_no_replies' });
        return (feed.feed ?? [])
            .filter((f) => !f.reason) // skip reposts of other people's posts
            .slice(0, 15)
            .map(({ post }) => clean({
                text: post.record?.text || '(image or link)',
                url: postUrl(post.author.handle, post.uri),
                like_count: post.likeCount,
                repost_count: post.repostCount,
                reply_count: post.replyCount,
            }));
    },

    '/v1/bluesky/post': async ({ url }) => {
        const post = await blueskyPost(url);
        return clean({
            author: `${post.author.displayName ? `${post.author.displayName} ` : ''}(@${post.author.handle})`,
            body: post.record?.text,
            like_count: post.likeCount,
            repost_count: post.repostCount,
            reply_count: post.replyCount,
            quote_count: post.quoteCount,
            posted: iso(post.record?.createdAt ?? post.indexedAt),
            image: imageOf(post.embed),
        });
    },
};
