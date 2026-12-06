/**
 * GitHub: the REST API for users, repos and activity (GITHUB_TOKEN optional,
 * raises the limit from 60 to 5,000 requests an hour), and the public
 * github.com/trending page, which has no API, for trending repos and people.
 */
import { NotFoundError } from '../../errors.js';
import { env } from '../keys.js';
import { clean, decodeHtml, iso, qs, request } from '../http.js';

const SERVICE = 'GitHub';
function gh(path, params) {
    const token = env('GITHUB_TOKEN');
    return request(`https://api.github.com${path}${qs(params)}`, {
        service: SERVICE,
        headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        notFound: 'No GitHub user by that name.',
    });
}
const langSlug = (lang) => (lang ? `/${encodeURIComponent(String(lang).toLowerCase().replace(/\s+/g, '-'))}` : '');
const num = (s) => (s ? Number(String(s).replace(/[^\d]/g, '')) : undefined);
const trendingPage = (kind, language, since) => request(`https://github.com/trending${kind}${langSlug(language)}${qs({ since: since ?? 'daily' })}`, { service: SERVICE, as: 'text', browser: true });

const EVENT_TEXT = {
    PushEvent: (e) => `Pushed ${e.payload?.size ?? e.payload?.commits?.length ?? ''} commit${(e.payload?.size ?? 1) === 1 ? '' : 's'} to ${e.repo.name}`,
    CreateEvent: (e) => `Created ${e.payload?.ref_type ?? 'something'}${e.payload?.ref ? ` ${e.payload.ref}` : ''} in ${e.repo.name}`,
    DeleteEvent: (e) => `Deleted ${e.payload?.ref_type} ${e.payload?.ref} in ${e.repo.name}`,
    WatchEvent: (e) => `Starred ${e.repo.name}`,
    ForkEvent: (e) => `Forked ${e.repo.name}`,
    IssuesEvent: (e) => `${cap(e.payload?.action)} issue #${e.payload?.issue?.number} in ${e.repo.name}`,
    IssueCommentEvent: (e) => `Commented on #${e.payload?.issue?.number} in ${e.repo.name}`,
    PullRequestEvent: (e) => `${cap(e.payload?.action)} pull request #${e.payload?.pull_request?.number ?? e.payload?.number} in ${e.repo.name}`,
    PullRequestReviewEvent: (e) => `Reviewed #${e.payload?.pull_request?.number} in ${e.repo.name}`,
    ReleaseEvent: (e) => `Released ${e.payload?.release?.tag_name ?? ''} of ${e.repo.name}`,
    PublicEvent: (e) => `Made ${e.repo.name} public`,
};
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');

export const routes = {
    '/v1/github/user/repositories': async ({ username }) => {
        const repos = await gh(`/users/${encodeURIComponent(username)}/repos`, { per_page: 100, sort: 'updated' });
        return repos
            .filter((r) => !r.fork)
            .sort((a, b) => b.stargazers_count - a.stargazers_count)
            .slice(0, 20)
            .map((r) => clean({
                name: r.description ? `${r.name} — ${r.description}` : r.name,
                url: r.html_url,
                star_count: r.stargazers_count,
                fork_count: r.forks_count,
                language: r.language,
            }));
    },

    '/v1/github/user/activity': async ({ username }) => {
        const events = await gh(`/users/${encodeURIComponent(username)}/events/public`, { per_page: 30 });
        return events.map((e) => clean({
            text: (EVENT_TEXT[e.type] ?? ((x) => `${x.type.replace(/Event$/, '')} in ${x.repo.name}`))(e).replace(/\s+/g, ' '),
            url: `https://github.com/${e.repo.name}`,
            when: iso(e.created_at),
        }));
    },

    /** { repositories: [{ rank, full_name, url, language, stars_today, description }] } */
    '/v1/github/trending/repositories': async ({ language, since }) => {
        const html = await trendingPage('', language, since);
        const repositories = [];
        for (const block of html.split('<article class="Box-row').slice(1)) {
            const full = block.match(/<h2[^>]*>[\s\S]*?href="\/([^"/]+\/[^"/]+)"/)?.[1];
            if (!full)
                continue;
            repositories.push(clean({
                rank: repositories.length + 1,
                full_name: full,
                url: `https://github.com/${full}`,
                description: decodeHtml(block.match(/<p class="col-9[^"]*">([\s\S]*?)<\/p>/)?.[1]),
                language: decodeHtml(block.match(/itemprop="programmingLanguage">([^<]+)</)?.[1]),
                stars: num(block.match(/\/stargazers"[^>]*>[\s\S]*?([\d,]+)\s*<\/a>/)?.[1]),
                stars_today: num(block.match(/([\d,]+)\s+stars?\s+(?:today|this week|this month)/)?.[1]),
            }));
        }
        if (!repositories.length)
            throw new NotFoundError('Nothing trending for that.');
        return { repositories };
    },

    '/v1/github/trending/developers': async ({ language, since }) => {
        const html = await trendingPage('/developers', language, since);
        const people = [];
        for (const block of html.split('<article class="Box-row').slice(1)) {
            const login = block.match(/id="pa-([^"]+)"/)?.[1] ?? block.match(/<p class="f4[^"]*">[\s\S]*?href="\/([^"/]+)"/)?.[1];
            if (!login)
                continue;
            const name = decodeHtml(block.match(/<h1 class="h3[^"]*">[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/)?.[1]);
            const repo = block.match(/<h1 class="h4[^"]*">[\s\S]*?href="\/([^"]+)"/)?.[1];
            people.push(clean({
                name: name && name !== login ? `${name} (@${login})` : `@${login}`,
                url: `https://github.com/${login}`,
                popular_repo: repo?.split('/')[1],
                avatar: block.match(/<img[^>]+class="[^"]*avatar[^"]*"[^>]+src="([^"]+)"/)?.[1] ?? block.match(/<img[^>]+src="([^"]+)"[^>]+class="[^"]*avatar/)?.[1],
            }));
        }
        if (!people.length)
            throw new NotFoundError('Nobody trending right now.');
        return people;
    },
};
