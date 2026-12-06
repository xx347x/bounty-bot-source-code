/**
 * `/lookup weather` (also `weather`): the weather now, the next hours and the week ahead.
 *
 * Open-Meteo for both the place search and the forecast (free, no key). The card has a dropdown
 * for the two views and a °C / °F switch; the switch is remembered per person. A card's place is
 * kept in Redis for a few hours under a short token, since a button id cannot carry a place.
 */
import { randomBytes } from 'node:crypto';
import { MessageFlags } from 'discord.js';
import { cid } from '../../core/client.js';
import { redis, remember } from '../../core/cache.js';
import { emoji } from '../../core/emoji.js';
import { NotFoundError, UpstreamError, UsageError } from '../../core/errors.js';
import { btn, menu, plain, sheet } from '../../core/sheet.js';

const NS = 'weather';
const PLACE_TTL = 6 * 3600;
const placeKey = (token) => `bounty:wx:place:${token}`;
const unitsKey = (userId) => `bounty:wx:units:${userId}`;

/** WMO weather codes → [label, icon] */
const WMO = {
    0: ['Clear', 'sun'], 1: ['Mostly clear', 'sun'], 2: ['Partly cloudy', 'cloudsun'], 3: ['Overcast', 'cloud'],
    45: ['Fog', 'fog'], 48: ['Freezing fog', 'fog'],
    51: ['Light drizzle', 'rain'], 53: ['Drizzle', 'rain'], 55: ['Heavy drizzle', 'rain'], 56: ['Freezing drizzle', 'rain'], 57: ['Freezing drizzle', 'rain'],
    61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'], 66: ['Freezing rain', 'rain'], 67: ['Freezing rain', 'rain'],
    71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'], 77: ['Snow grains', 'snow'],
    80: ['Showers', 'rain'], 81: ['Showers', 'rain'], 82: ['Heavy showers', 'rain'], 85: ['Snow showers', 'snow'], 86: ['Snow showers', 'snow'],
    95: ['Thunderstorm', 'storm'], 96: ['Thunderstorm with hail', 'storm'], 99: ['Thunderstorm with hail', 'storm'],
};
const look = (wmo) => WMO[wmo] ?? ['Unknown', 'cloud'];
const degrees = (value) => (typeof value === 'number' ? `${Math.round(value)}°` : '-');
const chance = (value) => (typeof value === 'number' ? `${Math.round(value)}% rain` : 'rain unknown');

async function getJson(url) {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'bounty-discord-bot' } }).catch(() => null);
    if (!r)
        throw new UpstreamError('The weather service did not answer. Try again in a moment.');
    if (!r.ok)
        throw new UpstreamError(`The weather service had a problem (${r.status}). Try again in a moment.`);
    return r.json();
}
/** The best match for what someone typed: { name, admin1, country, latitude, longitude }. */
export async function findPlace(query) {
    const geo = await remember(`bounty:geo:${query.toLowerCase()}`, 86_400, () => getJson(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&name=${encodeURIComponent(query)}`));
    const place = geo?.results?.[0];
    if (!place)
        throw new NotFoundError(`No place called \`${query.slice(0, 40).replace(/`/g, "'")}\` was found.`);
    return { name: place.name, admin1: place.admin1 ?? null, country: place.country ?? null, latitude: place.latitude, longitude: place.longitude };
}
/** The forecast for a place, cached for ten minutes. */
export function forecast(place, fahrenheit) {
    const params = 'current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m'
        + '&hourly=temperature_2m,weather_code,precipitation_probability&forecast_hours=12'
        + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset&forecast_days=7&timezone=auto'
        + (fahrenheit ? '&temperature_unit=fahrenheit&wind_speed_unit=mph' : '');
    return remember(`bounty:wx:${place.latitude}:${place.longitude}:${fahrenheit ? 'f' : 'c'}`, 600,
        () => getJson(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&${params}`));
}

/** The next hours as [HH:MM, temperature, icon, rain chance]. */
export function hoursAhead(data, most = 6) {
    const hourly = data.hourly ?? {};
    const now = String(data.current?.time ?? '');
    const times = hourly.time ?? [];
    const first = Math.max(0, times.findIndex((t) => t > now));
    return times.slice(first, first + most).map((t, i) => {
        const at = first + i;
        return [String(t).slice(11, 16), degrees(hourly.temperature_2m?.[at]), look(hourly.weather_code?.[at])[1], hourly.precipitation_probability?.[at]];
    });
}
/** The week as [day label, high, low, icon, rain chance]. */
export function daysAhead(data) {
    const daily = data.daily ?? {};
    return (daily.time ?? []).slice(0, 7).map((day, i) => {
        const date = new Date(`${day}T12:00:00Z`);
        const label = Number.isNaN(date.getTime()) ? String(day) : date.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', timeZone: 'UTC' });
        return [label, degrees(daily.temperature_2m_max?.[i]), degrees(daily.temperature_2m_min?.[i]), look(daily.weather_code?.[i])[1], daily.precipitation_probability_max?.[i]];
    });
}

export function weatherPanel(client, token, ownerId, place, data, { fahrenheit = false, view = 'now', update = false } = {}) {
    const current = data.current ?? {};
    const daily = data.daily ?? {};
    const [label, icon] = look(current.weather_code);
    const where = [place.admin1, place.country].filter(Boolean).filter((v, i, all) => v !== place.name && all.indexOf(v) === i).join(', ');
    const clock = String(current.time ?? '').slice(11, 16);
    const sun = [['up', daily.sunrise?.[0]], ['down', daily.sunset?.[0]]].filter(([, at]) => at).map(([word, at]) => `${word} ${String(at).slice(11, 16)}`).join('  ·  ');
    const id = (action, ...args) => cid.build(NS, action, ownerId, token, ...args);
    const s = sheet(client)
        .header(icon, `Weather in ${plain(place.name)}`, `${where ? `${plain(where)}  ·  ` : ''}local time ${clock || '-'}`)
        .rule()
        .text(`# ${degrees(current.temperature_2m)}${fahrenheit ? 'F' : 'C'}\n${emoji(icon)}  **${label}**  ·  feels like ${degrees(current.apparent_temperature)}`)
        .lines([
            ['wind', 'Wind', `${typeof current.wind_speed_10m === 'number' ? Math.round(current.wind_speed_10m) : '-'} ${fahrenheit ? 'mph' : 'km/h'}`],
            ['droplet', 'Humidity', `${current.relative_humidity_2m ?? '-'}%  ·  ${chance(daily.precipitation_probability_max?.[0])} today`],
            ['sun', 'Sun', sun || '-'],
        ])
        .rule();
    if (view === 'week')
        s.text(`${emoji('calendar')}  **The week ahead**\n${daysAhead(data).map(([day, high, low, symbol, rain]) => `\`${day}\`  ${emoji(symbol)}  **${high}** / ${low}  ·  ${chance(rain)}`).join('\n') || '-# No forecast.'}`);
    else
        s.text(`${emoji('clock')}  **Next hours**\n${hoursAhead(data).map(([hour, temp, symbol, rain]) => `\`${hour}\`  ${emoji(symbol)}  **${temp}**  ·  ${chance(rain)}`).join('\n') || '-# No forecast.'}`);
    return s.rule({ large: true })
        .row(menu({
            id: id('view', fahrenheit ? 'f' : 'c'), placeholder: 'Choose a view',
            options: [
                { label: 'Now and the next hours', value: 'now', icon: 'clock', chosen: view !== 'week' },
                { label: 'The week ahead', value: 'week', icon: 'calendar', chosen: view === 'week' },
            ],
        }))
        .row(btn({ id: id('units', fahrenheit ? 'c' : 'f', view === 'week' ? 'week' : 'now'), label: fahrenheit ? 'Show °C' : 'Show °F', icon: 'thermo' }))
        .footer('Weather data by Open-Meteo.com')
        .payload({ update });
}

export const weatherCommand = {
    name: 'weather', aliases: ['w', 'forecast'], module: 'Lookups', dmSafe: true,
    description: 'The weather now, the next hours and the week ahead, for any city',
    usage: 'lookup weather <city>',
    examples: ['weather London', 'weather Tokyo'],
    cooldown: { uses: 5, windowMs: 20_000 },
    execute: async (ctx) => {
        const query = ctx.rest();
        if (!query)
            throw new UsageError('Which city?', `Example: ${ctx.guildConfig.prefix}weather London`);
        const place = await findPlace(query.slice(0, 80));
        const fahrenheit = (await redis.get(unitsKey(ctx.author.id)).catch(() => null)) === 'f';
        const data = await forecast(place, fahrenheit);
        const token = randomBytes(6).toString('hex');
        await redis.set(placeKey(token), JSON.stringify(place), 'EX', PLACE_TTL).catch(() => undefined);
        return ctx.send(weatherPanel(ctx.client, token, ctx.author.id, place, data, { fahrenheit }));
    },
};

export function registerWeather(client) {
    client.registerComponent({
        namespace: NS,
        anywhere: true,
        async execute(interaction, [action, ownerId, token, a, b]) {
            if (interaction.user.id !== ownerId) {
                await interaction.reply({ content: `${emoji('lock')} That forecast belongs to <@${ownerId}>. Run \`/lookup weather\` for your own.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
                return;
            }
            const saved = await redis.get(placeKey(token)).catch(() => null);
            let place = null;
            try {
                place = saved ? JSON.parse(saved) : null;
            }
            catch { /* unreadable: treated as gone */ }
            if (!place) {
                await interaction.reply({ content: `${emoji('clock')} That forecast is too old to change. Run \`/lookup weather\` again.`, flags: MessageFlags.Ephemeral });
                return;
            }
            await interaction.deferUpdate();
            let fahrenheit;
            let view;
            if (action === 'units' && interaction.isButton()) {
                fahrenheit = a === 'f';
                view = b === 'week' ? 'week' : 'now';
                await redis.set(unitsKey(ownerId), fahrenheit ? 'f' : 'c').catch(() => undefined);
            }
            else if (action === 'view' && interaction.isStringSelectMenu()) {
                fahrenheit = a === 'f';
                view = interaction.values[0] === 'week' ? 'week' : 'now';
            }
            else
                return;
            await interaction.editReply(weatherPanel(client, token, ownerId, place, await forecast(place, fahrenheit), { fahrenheit, view, update: true }));
        },
    });
}
