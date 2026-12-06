/**
 * Web tools: screenshots and a surface security scan.
 *
 * Neither of these can run a browser or a real scanner on a 1 GB host, so both
 * use approaches that need no local heavy dependency:
 *  - Screenshots go through an external rendering service (Microlink's free
 *    tier by default; swap for any provider with SCREENSHOT_API).
 *  - The security check (../security.js) is deliberately passive, not an
 *    attack. Firing real exploit traffic at a domain from a shared bot is
 *    both illegal without permission and a fast way to get the host's IP
 *    blocked, so it only reports what the site volunteers about itself.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder } from 'discord.js';
import { cid } from '../../../core/client.js';
import { defineCommand } from '../../../core/command.js';
import { NotFoundError, UpstreamError, UsageError } from '../../../core/errors.js';
import { card, statBlock } from '../../../core/branding.js';
import { emoji } from '../../../core/emoji.js';
/** Accepts bare domains and adds https, then refuses anything not public web. */
export function normaliseUrl(input) {
    let raw = input.trim();
    if (!/^https?:\/\//i.test(raw))
        raw = `https://${raw}`;
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        throw new UsageError('That is not a valid web address.');
    }
    if (!/^https?:$/.test(url.protocol))
        throw new UsageError('Only http and https addresses work.');
    // Block anything pointed at the host's own network — a shared bot must not be
    // a proxy into localhost or a private range.
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') ||
        /^(127\.|10\.|192\.168\.|169\.254\.|::1|fc00:|fe80:)/.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
        throw new UsageError('That address points at a private network, which is not allowed.');
    }
    return url;
}
/* ------------------------------------------------------------ screenshot */
const screenshot = defineCommand({
    name: 'screenshot',
    aliases: ['ss', 'webshot', 'capture'],
    module: 'Utility',
    dmSafe: true,
    description: 'Screenshot any website',
    usage: 'tools screenshot <url>',
    examples: ['screenshot github.com'],
    cooldown: { uses: 3, windowMs: 20_000 },
    execute: async (ctx) => {
        const raw = ctx.args[0];
        if (!raw)
            throw new UsageError('Give a website address.');
        const url = normaliseUrl(raw);
        const started = Date.now();
        const reply = await ctx.send({ description: `Rendering **${url.hostname}**…` });
        // Provider is swappable. The default is a public rendering endpoint that
        // returns the image directly, so nothing needs a browser locally.
        const endpoint = process.env.SCREENSHOT_API
            ? process.env.SCREENSHOT_API.replace('{url}', encodeURIComponent(url.href))
            : `https://api.microlink.io/?url=${encodeURIComponent(url.href)}&screenshot=true&meta=false&embed=screenshot.url`;
        // The default returns an image; a custom API is assumed to as well, unless
        // it is Microlink, which we read as JSON to pull the hosted image URL.
        const usingMicrolink = !process.env.SCREENSHOT_API;
        try {
            if (usingMicrolink) {
                const jsonEndpoint = `https://api.microlink.io/?url=${encodeURIComponent(url.href)}&screenshot=true&meta=false`;
                const response = await fetch(jsonEndpoint, { signal: AbortSignal.timeout(25_000) });
                const body = await response.json();
                const image = body.data?.screenshot?.url;
                if (body.status !== 'success' || !image) {
                    throw new UpstreamError('The renderer could not capture that page.');
                }
                return reply.edit({
                    embeds: [ctx.embed({
                            title: `${url.hostname}`,
                            url: url.href,
                            image,
                            footer: `Rendered in ${((Date.now() - started) / 1000).toFixed(1)}s`,
                        })],
                });
            }
            // Custom provider returning an image directly.
            return reply.edit({
                embeds: [ctx.embed({
                        title: `${url.hostname}`,
                        url: url.href,
                        image: endpoint,
                        footer: `Rendered in ${((Date.now() - started) / 1000).toFixed(1)}s`,
                    })],
            });
        }
        catch (err) {
            await reply.edit({
                content: `${emoji('warn2_amber')} **Could not screenshot that** — `
                    + (err instanceof UpstreamError ? err.message
                        : 'the page took too long, blocked the renderer, or does not exist.'),
                embeds: [],
            });
            return reply;
        }
    },
});
/**
 * `/websecurity` is in ../security.js: a graded report (HTTPS and certificate, headers, cookies,
 * DNS and email, domain and hosting, published files) behind one dropdown. It is exported from
 * here so the command loader, which reads this folder, registers it.
 */
export { websecurity, registerWebSecurity } from '../security.js';
const dns = defineCommand({
    name: 'dns',
    aliases: ['dnslookup', 'nslookup'],
    module: 'Utility',
    dmSafe: true,
    description: 'Look up a domain\'s DNS records',
    usage: 'tools dns <domain>',
    examples: ['dns github.com'],
    cooldown: { uses: 4, windowMs: 12_000 },
    execute: async (ctx) => {
        const raw = ctx.args[0]?.replace(/^https?:\/\//, '').split('/')[0];
        if (!raw)
            throw new UsageError('Give a domain.');
        // DNS over HTTPS, so no DNS library and no local resolver config needed.
        const types = ['A', 'AAAA', 'MX', 'TXT', 'NS'];
        const results = await Promise.all(types.map(async (type) => {
            const response = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(raw)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(6000) }).catch(() => null);
            const body = await response?.json().catch(() => null);
            return { type, records: (body?.Answer ?? []).map((a) => a.data).slice(0, 4) };
        }));
        const withRecords = results.filter((r) => r.records.length);
        if (!withRecords.length)
            throw new NotFoundError(`No DNS records found for \`${raw}\`.`);
        return ctx.send({
            title: `DNS · ${raw}`,
            fields: withRecords.map((r) => ({
                name: r.type,
                value: r.records.map((rec) => `\`${rec.slice(0, 100)}\``).join('\n'),
                inline: true,
            })),
        });
    },
});
/**
 * Screenshot and DNS live under `/tools` (see utility/commands/tools.js) to
 * stay within Discord's 100 slash commands. Exported inside an object so the
 * loader does not also register them at the top level.
 */
export const webTools = { dns, screenshot };
//# sourceMappingURL=web.js.map