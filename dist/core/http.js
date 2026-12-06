/**
 * JSON over HTTP for the lookup commands that call free public APIs.
 *
 * Every call has a timeout and names the service in its error, so a slow or
 * broken API turns into "Wikipedia did not answer" instead of a hang or a
 * stack trace. A 404 is not an error: it resolves to null ("nothing found").
 */
import { UpstreamError } from './errors.js';

/** Several of these APIs ask callers to say who they are. */
export const USER_AGENT = 'bounty-discord-bot/1.0 (https://rival.cx)';

export async function getJson(url, what, { headers = {}, timeoutMs = 8000, method = 'GET', body } = {}) {
    const res = await fetch(url, {
        method,
        body,
        headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...headers },
        signal: AbortSignal.timeout(timeoutMs),
    }).catch(() => null);
    if (!res)
        throw new UpstreamError(`${what} did not answer. Try again in a moment.`);
    if (res.status === 404)
        return null;
    if (res.status === 429)
        throw new UpstreamError(`${what} is getting too many requests. Try again in a minute.`);
    if (!res.ok)
        throw new UpstreamError(`${what} had a problem (${res.status}). Try again in a moment.`);
    return res.json().catch(() => {
        throw new UpstreamError(`${what} sent something unreadable. Try again in a moment.`);
    });
}

export const postJson = (url, what, payload, opts = {}) => getJson(url, what, {
    ...opts,
    method: 'POST',
    headers: { 'content-type': 'application/json', ...opts.headers },
    body: JSON.stringify(payload),
});

/** HTML from an API (summaries, synopses) as plain Discord text. */
export const stripHtml = (html) => String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim();

/** Cuts text at a sentence or word near `max`, never mid-word. */
export function clip(text, max) {
    const s = String(text ?? '').trim();
    if (s.length <= max)
        return s;
    const cut = s.slice(0, max);
    const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('\n'));
    return `${(stop > max * 0.6 ? cut.slice(0, stop + 1) : cut.slice(0, cut.lastIndexOf(' '))).trim()}…`;
}
