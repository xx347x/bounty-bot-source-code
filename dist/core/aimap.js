/**
 * Maps for AI answers: "where is England" gets a picture of the map with England circled.
 *
 * Nothing here uses a map service's tiles. bounty draws the map itself from Natural Earth's
 * outlines (public domain, packed into assets/maps/world.json.gz by assets/maps/build.mjs):
 *
 *   1. The place is looked up. Countries and the parts of one (England, Scotland, Flanders, the
 *      Azores…) are found in Natural Earth by name, with no request at all. Anything else (a city,
 *      a state, a landmark, an address) is asked of OpenStreetMap's Nominatim, which sends back a
 *      point, and an outline when the place has one. Nominatim allows one request a second from
 *      a named app and asks to be credited, so requests wait their turn, every answer is cached
 *      for 30 days, and the picture says "© OpenStreetMap contributors" when it was used.
 *   2. The map is framed so the place fills about half the picture (never closer than a few
 *      degrees, so a city still shows where it is), drawn in bounty's dark colours with country
 *      borders, lakes, a few country names and cities, then the place in rose with a hand-drawn
 *      circle round it and its name above.
 *
 * placeMap(query) → { buffer (PNG), name, context, lat, lon, osm, links: { google, apple } } or null.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { remember } from './cache.js';
import { canvasLib } from './canvaskit.js';
import { logger } from './logger.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const WORLD_FILE = path.join(here, '..', '..', 'assets', 'maps', 'world.json.gz');
const UA = 'bounty-discord-bot/1.0 (+https://rival.cx)';

const W = 1200;
const H = 675;
const ASPECT = W / H;

const COLOURS = {
    water: '#11161d',
    waterDeep: '#0c1016',
    land: '#25242b',
    border: '#3c3a45',
    grid: 'rgba(255,255,255,0.035)',
    countryLabel: 'rgba(214,208,224,0.42)',
    city: '#d2ccd9',
    cityLabel: '#b9b3c3',
    halo: 'rgba(12,14,18,0.92)',
    target: 'rgba(193,130,162,0.34)',
    targetEdge: '#c182a2',
    ring: '#f0a8cb',
    pillBg: 'rgba(22,19,26,0.94)',
    pillEdge: 'rgba(193,130,162,0.85)',
    small: 'rgba(255,255,255,0.42)',
};
const FONT = 'BountySans, "Noto Sans", Arial, sans-serif';

/* -------------------------------------------------------------- the outlines */
let world = null;
let dropTimer = null;
/** The packed outlines, unpacked on first use and let go after 30 idle minutes. */
function loadWorld() {
    clearTimeout(dropTimer);
    dropTimer = setTimeout(() => { world = null; }, 30 * 60_000);
    dropTimer.unref?.();
    if (world)
        return world;
    const raw = JSON.parse(gunzipSync(readFileSync(WORLD_FILE)).toString('utf8'));
    const prep = (list, scale) => list.map((f) => ({ ...f, scale, box: boxOfPacked(f.g, scale) }));
    world = {
        c50: prep(raw.c50, raw.s50),
        c10: prep(raw.c10, raw.s10),
        parts: prep(raw.parts, raw.s10),
        lakes: raw.lakes.map((g) => ({ g, scale: raw.s50, box: boxOfPacked(g, raw.s50) })),
        places: raw.places,
    };
    return world;
}

/** A packed ring (steps of rounded degrees) as [[lon, lat], …]. */
function unpackRing(r, scale) {
    const out = new Array(r.length / 2);
    let x = 0, y = 0;
    for (let i = 0; i < r.length; i += 2) {
        x += r[i]; y += r[i + 1];
        out[i / 2] = [x / scale, y / scale];
    }
    return out;
}
function boxOfPacked(g, scale) {
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const poly of g) {
        const r = poly[0];
        let x = 0, y = 0;
        for (let i = 0; i < r.length; i += 2) {
            x += r[i]; y += r[i + 1];
            if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y;
        }
    }
    return { w: w / scale, s: s / scale, e: e / scale, n: n / scale };
}
const unpackGeo = (g, scale) => g.map((poly) => poly.map((r) => unpackRing(r, scale)));

/* ------------------------------------------------------------- projection */
const clampLat = (lat) => Math.max(-85, Math.min(85, lat));
const X = (lon) => (lon + 180) / 360;
const Y = (lat) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (clampLat(lat) * Math.PI) / 360)) / (2 * Math.PI);
const lonOf = (x) => x * 360 - 180;
const latOf = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

/* ---------------------------------------------------------------- finding */
const norm = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();
const ALIASES = {
    'uk': 'united kingdom', 'great britain': 'united kingdom', 'britain': 'united kingdom', 'usa': 'united states',
    'us': 'united states', 'america': 'united states',
    'uae': 'united arab emirates', 'drc': 'democratic republic of the congo', 'holland': 'netherlands', 'czechia': 'czech republic',
    'korea': 'south korea', 'ivory coast': "cote d'ivoire",
    'burma': 'myanmar', 'swaziland': 'eswatini', 'turkiye': 'turkey', 'northern ireland': 'n ireland',
};

/** A country or a named part of one, from Natural Earth, or null. */
function naturalEarth(query) {
    const asked = norm(query);
    if (!asked || asked.length < 2)
        return null;
    const { c10, parts } = loadWorld();
    // `display` is the name as it was asked for ("United States", not "United States of America"), or
    // Natural Earth's own when the place was found through a nickname ("uk").
    const lookup = (q, display) => {
        const hit = (f) => f.a.some((n) => norm(n) === q);
        const country = c10.find(hit);
        if (country)
            return { name: display ?? country.n, context: null, polys: unpackGeo(country.g, country.scale), lat: country.ly, lon: country.lx, kind: 'country', a3: country.a3, osm: false };
        const part = parts.find(hit);
        if (part) {
            const parent = c10.find((c) => c.a3 === part.a3);
            return { name: display ?? part.n, context: parent?.n ?? null, polys: unpackGeo(part.g, part.scale), lat: part.ly, lon: part.lx, kind: 'area', osm: false };
        }
        return null;
    };
    const typed = String(query).trim();
    return lookup(asked, typed.length <= 40 ? typed : null) ?? (ALIASES[asked] ? lookup(norm(ALIASES[asked]), null) : null);
}

/* Nominatim: one request a second, from one queue, for the whole bot. */
let nominatimTail = Promise.resolve();
function nominatimTurn() {
    const turn = nominatimTail.then(() => new Promise((resolve) => setTimeout(resolve, 1100)));
    const mine = nominatimTail;
    nominatimTail = turn;
    return mine;
}
async function nominatim(query) {
    const q = String(query).trim().slice(0, 120);
    return remember(`bounty:aimap:osm:${norm(q)}`, 30 * 24 * 3600, async () => {
        await nominatimTurn();
        const url = `https://nominatim.openstreetmap.org/search?${new URLSearchParams({
            q, format: 'jsonv2', limit: '1', polygon_geojson: '1', polygon_threshold: '0.004', 'accept-language': 'en',
        })}`;
        const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(7000) }).catch(() => null);
        if (!res?.ok)
            return null;
        const [top] = await res.json().catch(() => []);
        if (!top)
            return { none: true };
        // Only what the map needs is kept (and cached).
        return {
            name: top.name || String(top.display_name ?? '').split(',')[0],
            display: top.display_name ?? '',
            lat: Number(top.lat), lon: Number(top.lon),
            box: Array.isArray(top.boundingbox) ? top.boundingbox.map(Number) : null,
            geojson: top.geojson ?? null,
            type: top.addresstype ?? top.type ?? '',
        };
    });
}

/** "Paris, Ile-de-France, Metropolitan France, France" → "Île-de-France, France" (the last two, without the name). */
function contextOf(display, name) {
    const bits = String(display).split(',').map((s) => s.trim()).filter((s) => s && s !== name && !/^\d/.test(s));
    return bits.length ? bits.slice(-2).join(', ') : null;
}

async function findPlace(query) {
    const ne = naturalEarth(query);
    if (ne)
        return ne;
    const osm = await nominatim(query).catch((err) => { logger.debug({ err: err?.message }, 'nominatim failed'); return null; });
    if (!osm || osm.none || !Number.isFinite(osm.lat) || !Number.isFinite(osm.lon))
        return null;
    const g = osm.geojson;
    let polys = null, lines = null;
    if (g?.type === 'Polygon')
        polys = [g.coordinates];
    else if (g?.type === 'MultiPolygon')
        polys = g.coordinates;
    else if (g?.type === 'LineString')
        lines = [g.coordinates];
    else if (g?.type === 'MultiLineString')
        lines = g.coordinates;
    // A country found by Nominatim under another name is drawn from Natural Earth, which matches the map.
    return { name: osm.name, context: contextOf(osm.display, osm.name), polys, lines, lat: osm.lat, lon: osm.lon, kind: polys ? 'area' : lines ? 'line' : 'point', osm: true };
}

/* ------------------------------------------------------------- framing */
/** Projected box of a ring list, shifted by `dx` whole worlds. */
function projBox(rings, dx = 0) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of rings)
        for (const [lon, lat] of r) {
            const x = X(lon) + dx, y = Y(lat);
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
    return { x0, y0, x1, y1 };
}
const area = (b) => (b.x1 - b.x0) * (b.y1 - b.y0);
const gap = (a, b) => Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1), Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
const merge = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });

/**
 * The parts of the place worth framing: the biggest piece, plus every piece near it (and near those),
 * so Japan keeps its islands but France leaves out French Guiana and the US leaves out Hawaii.
 * Each kept piece carries the whole-world shift that puts it beside the main one (Russia's far east).
 */
/** Countries most maps show without their far-off parts: the contiguous states, not the North Pacific with Alaska. */
const TIGHT = { USA: 0.1 };

function cluster(pieces, a3 = null) {
    const boxes = pieces.map((rings) => projBox(rings));
    let main = 0;
    boxes.forEach((b, i) => { if (area(b) > area(boxes[main])) main = i; });
    const reach = Math.max((TIGHT[a3] ?? 0.25) * Math.max(boxes[main].x1 - boxes[main].x0, boxes[main].y1 - boxes[main].y0), 0.004);
    const kept = new Map([[main, 0]]);
    let frame = boxes[main];
    for (let grew = true; grew;) {
        grew = false;
        pieces.forEach((rings, i) => {
            if (kept.has(i))
                return;
            for (const dx of [0, -1, 1]) {
                const b = dx ? projBox(rings, dx) : boxes[i];
                if (gap(b, frame) <= reach) {
                    kept.set(i, dx);
                    frame = merge(frame, b);
                    grew = true;
                    return;
                }
            }
        });
    }
    // Every piece is still coloured in (Alaska shows in rose when it is on the map), each at the
    // whole-world shift that puts it nearest the frame; only the kept ones are framed and circled.
    const shapes = pieces.map((rings, i) => {
        if (kept.has(i))
            return { rings, dx: kept.get(i) };
        const dx = [0, -1, 1].reduce((best, d) => (gap(projBox(rings, d), frame) < gap(projBox(rings, best), frame) ? d : best), 0);
        return { rings, dx };
    });
    return { frame, shapes };
}

function viewFor(place) {
    let frame, shapes = [];
    if (place.polys?.length) {
        const c = cluster(place.polys, place.a3);
        frame = c.frame;
        shapes = c.shapes;
    }
    else if (place.lines?.length) {
        frame = projBox(place.lines);
    }
    else {
        const x = X(place.lon), y = Y(place.lat);
        frame = { x0: x, y0: y, x1: x, y1: y };
    }
    const tw = frame.x1 - frame.x0, th = frame.y1 - frame.y0;
    // A point gets about 14° of longitude around it, enough for the coasts and borders that say where it is;
    // an outline fills about half the picture.
    const least = place.kind === 'point' ? 14 / 360 : 4 / 360;
    let w = Math.max(tw / 0.52, (th / 0.58) * ASPECT, least);
    w = Math.min(w, 1);
    const h = w / ASPECT;
    const cx = (frame.x0 + frame.x1) / 2, cy = (frame.y0 + frame.y1) / 2;
    const y0 = Math.max(0, Math.min(1 - h, cy - h / 2));
    return { x0: cx - w / 2, y0, w, h, frame, shapes };
}

/* ----------------------------------------------------------------- drawing */
function ringPath(ctx, ring, view, dx) {
    const sx = W / view.w, sy = H / view.h;
    let started = false, lastX = 0, lastY = 0;
    for (const [lon, lat] of ring) {
        const px = (X(lon) + dx - view.x0) * sx, py = (Y(lat) - view.y0) * sy;
        if (!started) {
            ctx.moveTo(px, py);
            started = true;
        }
        else if (Math.abs(px - lastX) + Math.abs(py - lastY) >= 0.6) {
            ctx.lineTo(px, py);
        }
        else
            continue;
        lastX = px; lastY = py;
    }
    ctx.closePath();
}

/** The whole-world shifts at which a box shows in the view. */
function shiftsFor(box, view) {
    const out = [];
    for (const dx of [-1, 0, 1]) {
        const x0 = X(box.w) + dx, x1 = X(box.e) + dx;
        if (x1 < view.x0 || x0 > view.x0 + view.w)
            continue;
        if (Y(box.s) < view.y0 || Y(box.n) > view.y0 + view.h)
            continue;
        out.push(dx);
    }
    return out;
}

function drawLayer(ctx, features, view, { fill, stroke, lineWidth = 1 }) {
    for (const f of features) {
        const shifts = shiftsFor(f.box, view);
        if (!shifts.length)
            continue;
        ctx.beginPath();
        for (const dx of shifts)
            for (const poly of f.g)
                for (const r of poly)
                    ringPath(ctx, unpackRing(r, f.scale), view, dx);
        if (fill) {
            ctx.fillStyle = fill;
            ctx.fill('evenodd');
        }
        if (stroke) {
            ctx.strokeStyle = stroke;
            ctx.lineWidth = lineWidth;
            ctx.stroke();
        }
    }
}

function drawGrid(ctx, view) {
    const spanDeg = view.w * 360;
    const step = spanDeg > 180 ? 30 : spanDeg > 60 ? 10 : spanDeg > 20 ? 5 : spanDeg > 8 ? 2 : 1;
    ctx.strokeStyle = COLOURS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const lonStart = Math.floor(lonOf(view.x0) / step) * step;
    for (let lon = lonStart; lon <= lonOf(view.x0 + view.w); lon += step) {
        const px = (X(lon) - view.x0) * (W / view.w);
        ctx.moveTo(px, 0);
        ctx.lineTo(px, H);
    }
    const latTop = latOf(view.y0), latBottom = latOf(view.y0 + view.h);
    for (let lat = Math.floor(latBottom / step) * step; lat <= latTop; lat += step) {
        const py = (Y(lat) - view.y0) * (H / view.h);
        ctx.moveTo(0, py);
        ctx.lineTo(W, py);
    }
    ctx.stroke();
}

/** Seeded wobble, so the same place always gets the same circle. */
function seeded(text) {
    let h = 2166136261;
    for (const ch of String(text))
        h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return () => {
        h = Math.imul(h ^ (h >>> 15), 2246822507);
        h = Math.imul(h ^ (h >>> 13), 3266489909);
        return ((h ^= h >>> 16) >>> 0) / 4294967296;
    };
}

/** A marker-pen loop round (cx, cy), a little more than once round, like someone circled it. */
function drawRing(ctx, cx, cy, rx, ry, name) {
    const rnd = seeded(name);
    const p1 = rnd() * Math.PI * 2, p2 = rnd() * Math.PI * 2, tilt = (rnd() - 0.5) * 0.25;
    const start = -2.4 + rnd() * 0.4;
    const turns = Math.PI * 2 * 1.1;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    ctx.strokeStyle = COLOURS.ring;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(240,168,203,0.55)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    for (let i = 0; i <= 160; i++) {
        const t = start + (turns * i) / 160;
        const grow = 1 + 0.06 * Math.max(0, i / 160 - 0.85) / 0.15;
        const k = (1 + 0.03 * Math.sin(3 * t + p1) + 0.018 * Math.sin(5 * t + p2)) * grow;
        const x = Math.cos(t) * rx * k, y = Math.sin(t) * ry * k;
        if (i === 0)
            ctx.moveTo(x, y);
        else
            ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
}

function drawPin(ctx, x, y) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = COLOURS.targetEdge;
    ctx.beginPath();
    ctx.arc(x, y - 24, 12, Math.PI * 0.82, Math.PI * 2.18);
    ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y - 24, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function haloText(ctx, text, x, y, colour) {
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = COLOURS.halo;
    ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = colour;
    ctx.fillText(text, x, y);
}

const overlaps = (a, list) => list.some((b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y);
const ringReach = (x, y, e) => Math.sqrt(((x - e.cx) / e.rx) ** 2 + ((y - e.cy) / e.ry) ** 2);
const insideEllipse = (x, y, e) => e && ringReach(x, y, e) < 1;
/** Does a label's box sit across the circle's line? Then the line would run through the words. */
function onRing(box, e) {
    if (!e)
        return false;
    const r = [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]].map(([x, y]) => ringReach(x, y, e));
    return Math.min(...r) < 1.14 && Math.max(...r) > 0.9;
}

function drawCountryNames(ctx, view, countries, skip, ring, taken) {
    const maxRank = view.w > 0.5 ? 3 : view.w > 0.2 ? 4 : view.w > 0.08 ? 5 : 7;
    ctx.font = `600 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const c of [...countries].sort((a, b) => a.lr - b.lr)) {
        if (c.lr > maxRank || c.a3 === skip || c.lx == null)
            continue;
        for (const dx of shiftsFor(c.box, view)) {
            const x = (X(c.lx) + dx - view.x0) * (W / view.w), y = (Y(c.ly) - view.y0) * (H / view.h);
            const wide = (X(c.box.e) - X(c.box.w)) * (W / view.w);
            const label = c.n.toUpperCase().split('').join(' ');
            const tw = ctx.measureText(label).width;
            if (x < 20 || x > W - 20 || y < 20 || y > H - 40 || wide < Math.min(tw * 0.8, 120) || insideEllipse(x, y, ring))
                continue;
            const box = { x: x - tw / 2 - 4, y: y - 10, w: tw + 8, h: 20 };
            if (overlaps(box, taken) || onRing(box, ring))
                continue;
            taken.push(box);
            haloText(ctx, label, x, y, COLOURS.countryLabel);
        }
    }
}

function drawCities(ctx, view, places, ring, taken) {
    const most = view.w > 0.5 ? 1 : view.w > 0.2 ? 2 : view.w > 0.08 ? 4 : view.w > 0.03 ? 6 : 10;
    ctx.font = `500 13px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let drawn = 0;
    for (const [name, lon, lat, rank, capital] of [...places].sort((a, b) => a[3] - b[3] || b[4] - a[4])) {
        if (drawn >= 14 || rank > most || (view.w > 0.5 && !capital))
            continue;
        for (const dx of [-1, 0, 1]) {
            const x = (X(lon) + dx - view.x0) * (W / view.w), y = (Y(lat) - view.y0) * (H / view.h);
            if (x < 12 || x > W - 120 || y < 14 || y > H - 40)
                continue;
            const tw = ctx.measureText(name).width;
            const box = { x: x - 5, y: y - 9, w: tw + 16, h: 18 };
            if (overlaps(box, taken) || onRing(box, ring))
                continue;
            taken.push(box);
            ctx.fillStyle = COLOURS.halo;
            ctx.beginPath();
            ctx.arc(x, y, capital ? 4.6 : 3.8, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = COLOURS.city;
            ctx.beginPath();
            ctx.arc(x, y, capital ? 3 : 2.3, 0, Math.PI * 2);
            ctx.fill();
            haloText(ctx, name, x + 8, y, COLOURS.cityLabel);
            drawn += 1;
        }
    }
}

function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

/** The place's name in a dark pill, above the circle (below it when there is no room). */
function drawPill(ctx, name, context, ring, taken) {
    ctx.font = `700 21px ${FONT}`;
    const nameW = ctx.measureText(name).width;
    ctx.font = `500 13px ${FONT}`;
    const ctxW = context ? ctx.measureText(context).width : 0;
    const w = Math.min(W - 40, Math.max(nameW, ctxW) + 36), h = context ? 58 : 40;
    let x = ring.cx - w / 2;
    let y = ring.cy - ring.ry - h - 16;
    if (y < 14)
        y = ring.cy + ring.ry + 16;
    if (y + h > H - 34)
        y = 14;
    x = Math.max(14, Math.min(W - w - 14, x));
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 16;
    roundRect(ctx, x, y, w, h, 14);
    ctx.fillStyle = COLOURS.pillBg;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = COLOURS.pillEdge;
    ctx.stroke();
    ctx.restore();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f6f1f8';
    ctx.font = `700 21px ${FONT}`;
    ctx.fillText(name, x + w / 2, y + (context ? 21 : h / 2 + 1), w - 24);
    if (context) {
        ctx.fillStyle = 'rgba(232,220,236,0.66)';
        ctx.font = `500 13px ${FONT}`;
        ctx.fillText(context, x + w / 2, y + 42, w - 24);
    }
    taken.push({ x, y, w, h });
}

async function render(place) {
    const { createCanvas } = await canvasLib();
    const data = loadWorld();
    const view = viewFor(place);
    const detailed = view.w < 0.12;
    const countries = detailed ? data.c10 : data.c50;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');

    const sea = ctx.createLinearGradient(0, 0, 0, H);
    sea.addColorStop(0, COLOURS.water);
    sea.addColorStop(1, COLOURS.waterDeep);
    ctx.fillStyle = sea;
    ctx.fillRect(0, 0, W, H);
    drawGrid(ctx, view);

    drawLayer(ctx, countries, view, { fill: COLOURS.land });
    drawLayer(ctx, data.lakes, view, { fill: COLOURS.water });
    drawLayer(ctx, countries, view, { stroke: COLOURS.border, lineWidth: detailed ? 1.1 : 0.9 });

    // The place itself.
    const sx = W / view.w, sy = H / view.h;
    const fb = view.frame;
    let rx, ry, cx, cy;
    if (view.shapes.length) {
        ctx.beginPath();
        for (const { rings, dx } of view.shapes)
            for (const r of rings)
                ringPath(ctx, r, view, dx);
        ctx.fillStyle = COLOURS.target;
        ctx.fill('evenodd');
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = COLOURS.targetEdge;
        ctx.stroke();
    }
    else if (place.lines?.length) {
        ctx.beginPath();
        for (const line of place.lines)
            line.forEach(([lon, lat], i) => {
                const px = (X(lon) - view.x0) * sx, py = (Y(lat) - view.y0) * sy;
                if (i === 0)
                    ctx.moveTo(px, py);
                else
                    ctx.lineTo(px, py);
            });
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.strokeStyle = COLOURS.targetEdge;
        ctx.stroke();
    }
    cx = ((fb.x0 + fb.x1) / 2 - view.x0) * sx;
    cy = ((fb.y0 + fb.y1) / 2 - view.y0) * sy;
    rx = Math.max(((fb.x1 - fb.x0) * sx) / 2 * 1.2 + 12, 34);
    ry = Math.max(((fb.y1 - fb.y0) * sy) / 2 * 1.2 + 12, 34);
    rx = Math.min(rx, W / 2 - 12);
    ry = Math.min(ry, H / 2 - 12);
    const ring = { cx, cy, rx, ry };

    const taken = [{ x: 0, y: H - 30, w: W, h: 30 }];
    if (place.kind === 'point') {
        drawPin(ctx, cx, cy);
        taken.push({ x: cx - 14, y: cy - 40, w: 28, h: 42 });
    }
    // The pill is placed first so names keep clear of it, but drawn last so nothing covers it.
    const pillTaken = [];
    const probe = createCanvas(4, 4).getContext('2d');
    drawPill(probe, place.name, place.context, ring, pillTaken);
    taken.push(...pillTaken);
    drawCountryNames(ctx, view, countries, place.kind === 'country' ? place.a3 : null, ring, taken);
    drawCities(ctx, view, data.places, ring, taken);
    drawRing(ctx, cx, cy, rx, ry, place.name);
    drawPill(ctx, place.name, place.context, ring, []);

    // Darker corners, then the small print.
    const shade = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, W * 0.72);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.38)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
    ctx.font = `500 12px ${FONT}`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = COLOURS.small;
    ctx.fillText(place.osm ? 'Map: Natural Earth · © OpenStreetMap contributors' : 'Map: Natural Earth', 14, H - 12);
    ctx.textAlign = 'right';
    ctx.font = `700 13px ${FONT}`;
    ctx.fillStyle = 'rgba(193,130,162,0.8)';
    ctx.fillText('rival', W - 14, H - 12);
    return canvas.encode('png');
}

/* ------------------------------------------------------------------ links */
function mapLinks(place) {
    const q = [place.name, place.context].filter(Boolean).join(', ');
    const ll = `${place.lat.toFixed(5)},${place.lon.toFixed(5)}`;
    return {
        google: `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: place.kind === 'point' ? ll : q })}`,
        apple: `https://maps.apple.com/?${new URLSearchParams({ q, ll })}`,
    };
}

/**
 * A map of `query` with it circled. Null when the place can't be found or drawn; a map is
 * a bonus on an answer, so nothing here ever throws.
 */
export async function placeMap(query) {
    const q = String(query ?? '').trim();
    if (q.length < 2 || q.length > 120)
        return null;
    try {
        const place = await findPlace(q);
        if (!place)
            return null;
        const buffer = await render(place);
        return { buffer, name: place.name, context: place.context, lat: place.lat, lon: place.lon, osm: place.osm, links: mapLinks(place) };
    }
    catch (err) {
        logger.warn({ err: err?.message, query: q }, 'could not draw a map');
        return null;
    }
}

/** For tests: what a query resolves to without drawing it. */
export const _test = { naturalEarth, viewFor, render, findPlace };
