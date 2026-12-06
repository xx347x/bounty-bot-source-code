/**
 * GitHub and Fortnite lookups.
 *
 * Both use free public APIs with no key needed:
 *  - GitHub's REST API (60 requests/hour unauthenticated, which the cache
 *    keeps us well under).
 *  - Fortnite-API.com, a community API that mirrors the game's shop, map and
 *    player stats.
 *
 * Not built, and why: Xbox and PlayStation have no free public API. The only
 * routes are paid aggregators or scraping login-walled pages that change
 * constantly, so a lookup command for them would be broken more often than it
 * worked. Left out rather than shipped half-working.
 */
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UpstreamError, UsageError } from '../../../core/errors.js';
import { ts, divider, stat, statPlain, statBlock, card } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
import { remember } from '../../../core/cache.js';
async function json(url, ttl, headers) {
    return remember(`bounty:api:${url}`, ttl, async () => {
        const response = await fetch(url, {
            headers: { 'user-agent': 'Bounty-Bot', accept: 'application/json', ...headers },
            signal: AbortSignal.timeout(9000),
        }).catch(() => null);
        if (!response)
            throw new UpstreamError('That service did not respond in time.');
        if (response.status === 404)
            throw new NotFoundError('Not found.');
        if (response.status === 403)
            throw new UpstreamError('The service is rate limiting us. Try again shortly.');
        if (!response.ok)
            throw new UpstreamError(`The service returned ${response.status}.`);
        return response.json();
    });
}
export const github = defineCommand({
    name: 'github',
    aliases: ['gh'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Look up a GitHub user or repository',
    usage: 'github <user> [repo]',
    examples: ['github torvalds', 'github torvalds linux'],
    cooldown: { uses: 5, windowMs: 12_000 },
    execute: async (ctx) => {
        const user = ctx.args[0]?.replace(/^@/, '');
        if (!user)
            throw new UsageError('Give a GitHub username.');
        // `github user repo` looks up the repository instead.
        if (ctx.args[1])
            return repository(ctx, user, ctx.args[1]);
        const data = await json(`https://api.github.com/users/${encodeURIComponent(user)}`, 300)
            .catch(() => { throw new NotFoundError(`No GitHub user called \`${user}\`.`); });
        return ctx.send(card({
            thumbnail: data.avatar_url,
            sections: [
                statBlock(`## [${data.name ?? data.login}](${data.html_url})`, statPlain(emoji('id_pink'), 'Username', `\`@${data.login}\``), data.bio ? `> ${data.bio.slice(0, 300)}` : null),
                statBlock(stat(emoji('inbox_blue'), 'Repos', data.public_repos), stat(emoji('members_blue'), 'Followers', data.followers.toLocaleString('en-GB')), stat(emoji('chevron_pink'), 'Following', data.following.toLocaleString('en-GB')), statPlain(emoji('calendar_pink'), 'Joined', ts(new Date(data.created_at), 'D')), data.location ? statPlain(emoji('globe_blue'), 'Location', data.location) : null, data.company ? statPlain(emoji('bank_green'), 'Company', data.company) : null),
            ],
        }));
    },
    subcommands: {
        repo: {
            name: 'repo', module: 'Lookups', dmSafe: true,
            description: 'Look up a repository',
            usage: 'github repo <user/repo>',
            examples: ['github repo torvalds/linux'],
            execute: async (ctx) => {
                const [owner, name] = (ctx.args[0] ?? '').split('/');
                if (!owner || !name)
                    throw new UsageError('Use `owner/repo`.');
                return repository(ctx, owner, name);
            },
        },
    },
});
async function repository(ctx, owner, name) {
    const data = await json(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, 300)
        .catch(() => { throw new NotFoundError(`No repository \`${owner}/${name}\`.`); });
    return ctx.send(card({
        sections: [
            statBlock(`## [${data.full_name}](${data.html_url})`, data.description?.slice(0, 400) || null),
            statBlock(stat(emoji('star2_amber'), 'Stars', data.stargazers_count.toLocaleString('en-GB')), stat(emoji('chevron_pink'), 'Forks', data.forks_count.toLocaleString('en-GB')), stat(emoji('warn2_amber'), 'Open issues', data.open_issues_count), data.language ? statPlain(emoji('tag_pink'), 'Language', data.language) : null, data.license ? statPlain(emoji('shield2_blue'), 'Licence', data.license.name) : null, statPlain(emoji('calendar_pink'), 'Updated', ts(new Date(data.updated_at)))),
            data.topics?.length ? statBlock(`### ${emoji('tag_pink')}  Topics`, data.topics.slice(0, 8).map((t) => `\`${t}\``).join(' ')) : null,
        ],
    }));
}
/* ----------------------------------------------------------- Fortnite */
/** Fortnite-API.com needs a free key for stats; map and shop are open. */
const fnKey = () => process.env.FORTNITE_API_KEY;
export const fortnite = defineCommand({
    name: 'fortnite',
    aliases: ['fn'],
    module: 'Lookups',
    dmSafe: true,
    description: 'Fortnite shop, map and player stats',
    cooldown: { uses: 4, windowMs: 12_000 },
    subcommands: {
        map: {
            name: 'map', module: 'Lookups', dmSafe: true,
            description: 'The current Fortnite map',
            execute: async (ctx) => {
                const data = await json('https://fortnite-api.com/v1/map', 3600);
                return ctx.send(card({
                    image: data.data.images.pois,
                    sections: [`-# [without labels](${data.data.images.blank})`],
                }));
            },
        },
        shop: {
            name: 'shop', module: 'Lookups', dmSafe: true,
            description: 'Today\'s item shop',
            execute: async (ctx) => {
                const data = await json('https://fortnite-api.com/v2/shop/br', 1800);
                const items = data.data.entries
                    .flatMap((e) => (e.brItems ?? []).map((i) => ({ name: i.name, rarity: i.rarity.displayValue, price: e.finalPrice })))
                    .slice(0, 20);
                if (!items.length)
                    throw new NotFoundError('The shop data was empty. Try again shortly.');
                return ctx.send(card({
                    sections: [
                        statBlock(`## Fortnite item shop`, items.map((i) => `**${i.name}** · ${i.rarity} · ${i.price} V-Bucks`).join('\n')),
                        `-# ${data.data.entries.length} entries in the shop today`,
                    ],
                }));
            },
        },
        news: {
            name: 'news', module: 'Lookups', dmSafe: true,
            description: 'Battle Royale news',
            execute: async (ctx) => {
                const data = await json('https://fortnite-api.com/v2/news', 1800);
                const news = data.data.br.motds ?? [];
                if (!news.length)
                    throw new NotFoundError('No news right now.');
                return ctx.send(card({
                    sections: [statBlock(`## Fortnite news`, news.slice(0, 5).map((n) => `**${n.title}**\n${n.body.slice(0, 200)}`).join('\n\n'))],
                }));
            },
        },
        stats: {
            name: 'stats', aliases: ['user', 'player'], module: 'Lookups', dmSafe: true,
            description: 'A player\'s stats',
            usage: 'fortnite stats <username>',
            execute: async (ctx) => {
                if (!fnKey()) {
                    throw new UpstreamError('Fortnite player stats aren\'t available right now.', 'The map and item shop still work.');
                }
                const name = ctx.rest();
                if (!name)
                    throw new UsageError('Give the player\'s name.');
                const data = await json(`https://fortnite-api.com/v2/stats/br/v2?name=${encodeURIComponent(name)}`, 300, { Authorization: fnKey() })
                    .catch(() => { throw new NotFoundError(`No stats for \`${name}\`. They may have stats set to private.`); });
                const o = data.data.stats.all.overall;
                return ctx.send(card({
                    sections: [
                        statBlock(`## ${data.data.account.name}`, stat(emoji('trophy_amber'), 'Wins', o.wins.toLocaleString('en-GB')), statPlain(emoji('chart_green'), 'Win rate', `${o.winRate.toFixed(1)}%`)),
                        statBlock(statPlain(emoji('warn2_amber'), 'K/D', o.kd.toFixed(2)), stat(emoji('fire_red'), 'Kills', o.kills.toLocaleString('en-GB')), stat(emoji('members_blue'), 'Matches', o.matches.toLocaleString('en-GB')), statPlain(emoji('crown_amber'), 'Battle pass', `Level ${data.data.battlePass.level}`)),
                    ],
                }));
            },
        },
    },
});
