/**
 * Screenshot of one element on a page, for `lookup web element`, through
 * Microlink (microlink.io): free for light use with no key, MICROLINK_API_KEY
 * for more. The whole-page `/tools screenshot` command has its own setup in
 * modules/lookups/commands/web.js.
 */
import { UpstreamError, UsageError } from '../../errors.js';
import { env } from '../keys.js';
import { parseUrl, qs, request } from '../http.js';

export const routes = {
    '/v1/screenshot/element': async ({ url, selector }) => {
        const target = parseUrl(url, 'a website address');
        if (!selector)
            throw new UsageError('Give a CSS selector, like `.hero` or `#main`.');
        const key = env('MICROLINK_API_KEY');
        const base = key ? 'https://pro.microlink.io' : 'https://api.microlink.io';
        const meta = await request(`${base}/${qs({ url: target.href, screenshot: true, meta: false, element: selector, waitUntil: 'networkidle2' })}`, {
            service: 'Microlink',
            timeout: 30_000,
            headers: key ? { 'x-api-key': key } : {},
        });
        const shot = meta?.data?.screenshot?.url;
        if (meta?.status !== 'success' || !shot)
            throw new UpstreamError('Could not screenshot that element.', `Check that \`${selector}\` exists on the page.`);
        const { buffer, contentType } = await request(shot, { service: 'Microlink', as: 'buffer', timeout: 20_000 });
        const ext = contentType.includes('jpeg') ? 'jpg' : contentType.includes('webp') ? 'webp' : 'png';
        return { buffer, ext };
    },
};
