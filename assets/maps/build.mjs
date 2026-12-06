/**
 * Packs Natural Earth's outlines (public domain, naturalearthdata.com) into world.json.gz, which
 * core/aimap.js draws its maps from. Run it again only to update the outlines:
 *
 *   node assets/maps/build.mjs <folder with the Natural Earth .geojson files>
 *
 * It needs ne_50m_admin_0_countries, ne_10m_admin_0_countries, ne_10m_admin_0_map_units,
 * ne_50m_lakes and ne_50m_populated_places_simple (github.com/nvkelso/natural-earth-vector, geojson/).
 *
 * Coordinates are rounded (to 0.01° for the 50m set, 0.005° for the 10m set) and each point is
 * written as the step from the one before, which is what makes the file small.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const from = process.argv[2];
if (!from) {
    console.error('usage: node assets/maps/build.mjs <natural earth geojson folder>');
    process.exit(1);
}
const load = (name) => JSON.parse(readFileSync(path.join(from, `${name}.geojson`), 'utf8')).features;
const polys = (g) => (!g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);

function packRing(r, scale) {
    const out = [];
    let lx = 0, ly = 0, first = true;
    for (const [x, y] of r) {
        const qx = Math.round(x * scale), qy = Math.round(y * scale);
        if (!first && qx === lx && qy === ly)
            continue;
        out.push(qx - lx, qy - ly);
        lx = qx; ly = qy; first = false;
    }
    return out.length >= 6 ? out : null;
}
const packGeo = (g, scale) => polys(g).map((p) => p.map((r) => packRing(r, scale)).filter(Boolean)).filter((p) => p.length);

// A part's own names only: its ADMIN and FORMAL_EN are the whole country's ("France" for French Guiana).
const names = (p, part) => [...new Set((part ? [p.NAME, p.NAME_EN, p.NAME_LONG, p.SUBUNIT, p.NAME_ALT]
    : [p.NAME, p.NAME_EN, p.NAME_LONG, p.ADMIN, p.GEOUNIT, p.SUBUNIT, p.FORMAL_EN, p.NAME_ALT, p.BRK_NAME]).filter(Boolean))];

function countries(features, scale, part = false) {
    return features.map(({ properties: p, geometry }) => ({
        n: part ? p.NAME_LONG || p.NAME : p.NAME,
        a: names(p, part),
        iso: p.ISO_A2_EH && p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH : null,
        a3: p.ADM0_A3,
        lx: p.LABEL_X, ly: p.LABEL_Y, lr: p.LABELRANK,
        g: packGeo(geometry, scale),
    })).filter((c) => c.g.length);
}

const c50 = countries(load('ne_50m_admin_0_countries'), 100);
const c10 = countries(load('ne_10m_admin_0_countries'), 200);
// Map units that are part of a country (England, Scotland, Wales, Flanders, the Azores…), not the country itself.
const units = load('ne_10m_admin_0_map_units');
const perCountry = new Map();
for (const u of units)
    perCountry.set(u.properties.ADM0_A3, (perCountry.get(u.properties.ADM0_A3) ?? 0) + 1);
const countryNames = new Set(c10.flatMap((c) => c.a.map((n) => n.toLowerCase())));
const parts = countries(units.filter((u) => perCountry.get(u.properties.ADM0_A3) > 1 && !countryNames.has(String(u.properties.NAME).toLowerCase())
    && !/DMZ|UNDOF/.test(u.properties.NAME)), 200, true);
const lakes = load('ne_50m_lakes').map((f) => packGeo(f.geometry, 100)).filter((g) => g.length);
const places = load('ne_50m_populated_places_simple').map(({ properties: p }) => [p.name, Math.round(p.longitude * 100) / 100, Math.round(p.latitude * 100) / 100, p.scalerank, p.adm0cap ? 1 : 0]);

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'world.json.gz');
writeFileSync(out, gzipSync(JSON.stringify({ v: 1, s50: 100, s10: 200, c50, c10, parts, lakes, places }), { level: 9 }));
console.log(`${out}: ${c50.length} countries (50m), ${c10.length} (10m), ${parts.length} parts, ${lakes.length} lakes, ${places.length} places`);
