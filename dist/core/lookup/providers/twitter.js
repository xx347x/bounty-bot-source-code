/**
 * X / Twitter: X's own API is paid, so this uses FxTwitter's free public API
 * (api.fxtwitter.com, the service behind fxtwitter.com embeds). No key needed.
 * It serves profiles and single posts; it does not list a user's timeline.
 */
import { NotFoundError, UsageError } from '../../errors.js';
import { clean, iso, parseUrl, request } from '../http.js';

const SERVICE = 'X';
const fx = (path, notFound) => request(`https://api.fxtwitter.com${path}`, { service: SERVICE, notFound });

const handleOf = (input) => {
    const s = String(input ?? '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, '').split(/[/?#]/)[0];
    if (!/^\w{1,15}$/.test(s))
        throw new UsageError('Give an X handle, like `@nasa`.');
    return s;
};
function statusId(input) {
    const s = String(input ?? '').trim();
    if (/^\d{5,}$/.test(s))
        return s;
    const id = parseUrl(s, 'a post link').pathname.match(/\/status(?:es)?\/(\d+)/)?.[1];
    if (!id)
        throw new UsageError('That does not look like a link to a post on X.');
    return id;
}

export async function tweet(input) {
    const body = await fx(`/status/${statusId(input)}`, 'That post does not exist, was deleted, or is from a private account.');
    if (!body.tweet)
        throw new NotFoundError('That post does not exist, was deleted, or is from a private account.');
    return body.tweet;
}

export const routes = {
    '/v1/twitter/profile': async ({ handle }) => {
        const body = await fx(`/${handleOf(handle)}`, 'No X account with that handle (or it is suspended).');
        const u = body.user;
        if (!u)
            throw new NotFoundError('No X account with that handle (or it is suspended).');
        return clean({
            display_name: u.name,
            handle: `@${u.screen_name}`,
            description: u.description || undefined,
            followers_count: u.followers,
            following_count: u.following,
            post_count: u.tweets,
            likes_count: u.likes,
            location: u.location || undefined,
            website: u.website?.url,
            joined: iso(u.joined),
            verified: u.verification?.verified || undefined,
            avatar: u.avatar_url?.replace('_normal', '_400x400'),
        });
    },

    '/v1/twitter/tweet': async ({ url }) => {
        const t = await tweet(url);
        const photo = t.media?.photos?.[0]?.url ?? t.media?.videos?.[0]?.thumbnail_url;
        return clean({
            author: `${t.author?.name} (@${t.author?.screen_name})`,
            body: t.text || undefined,
            like_count: t.likes,
            repost_count: t.retweets,
            reply_count: t.replies,
            view_count: t.views ?? undefined,
            posted: iso(t.created_timestamp) ?? iso(t.created_at),
            link: t.url,
            image: photo,
        });
    },
};
