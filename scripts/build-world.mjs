// Baut die grobe Weltkarte der Lagekarte aus Natural Earth (1:50 Mio., gemeinfrei):
//   node scripts/build-world.mjs   →   src/assets/map/world-map.json
// Die Umgebung von Köln kommt genauer aus scripts/build-map.mjs.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../src/assets/map/world-map.json', import.meta.url));
const SOURCE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson';
const SCALE = 100; // 0,01° ≈ 1 km
const TOLERANCE = 0.03; // Grad
const SOUTH = -60; // Antarktis entfällt, Mercator würde sie riesig zeichnen

async function load(name) {
  const res = await fetch(`${SOURCE}/${name}.geojson`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const { features } = await res.json();
  console.log(`${name}: ${features.length} Objekte`);
  return features;
}

/** Douglas-Peucker auf [lon, lat]. Bei Ringen fallen Anfang und Ende zusammen, der Abstand zählt dann zum Punkt. */
function simplify(line) {
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = line[a];
    const [dx, dy] = [line[b][0] - ax, line[b][1] - ay];
    const len2 = dx * dx + dy * dy;
    let [worst, at] = [TOLERANCE, -1];
    for (let i = a + 1; i < b; i++) {
      const [px, py] = line[i];
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
      if (d > worst) [worst, at] = [d, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  return line.filter((_, i) => keep[i]);
}

/** Ganzzahlig und als Differenzen: [lat, lon, dLat, dLon, …], wie in koeln-map.json */
function encode(line) {
  const out = [];
  let [pLat, pLon] = [0, 0];
  for (const [lon, lat] of simplify(line)) {
    const [a, o] = [Math.round(lat * SCALE), Math.round(lon * SCALE)];
    if (out.length && a === pLat && o === pLon) continue;
    out.push(a - pLat, o - pLon);
    [pLat, pLon] = [a, o];
  }
  return out;
}
const parts = ({ type, coordinates: c }) => (type === 'Polygon' || type === 'MultiLineString' ? c : type === 'MultiPolygon' ? c.flat() : [c]);
const north = (line) => line.some(([, lat]) => lat > SOUTH);
/** Mindestens drei Ecken plus Schluss, sonst keine Fläche. */
const rings = (features) => features.flatMap((f) => parts(f.geometry)).filter(north).map(encode).filter((r) => r.length >= 8);
const r2 = (n) => Math.round(n * 100) / 100;

const [land, lakes, borders, places, countries] = await Promise.all(
  ['ne_50m_land', 'ne_50m_lakes', 'ne_50m_admin_0_boundary_lines_land', 'ne_50m_populated_places', 'ne_50m_admin_0_countries'].map(load),
);

const world = {
  licence: 'Natural Earth (gemeinfrei)',
  scale: SCALE,
  land: rings(land),
  lakes: rings(lakes.filter((f) => f.properties.scalerank <= 3)),
  borders: borders.flatMap((f) => parts(f.geometry)).map(encode).filter((l) => l.length >= 4),
  // zoom = Stufe, ab der die Beschriftung erscheint (0 = Welt auf 256 px)
  countries: countries
    .map(({ properties: p }) => ({ name: p.NAME_DE ?? p.NAME, lat: r2(p.LABEL_Y), lon: r2(p.LABEL_X), zoom: p.MIN_LABEL }))
    .filter((c) => c.lat > SOUTH)
    .sort((a, b) => a.zoom - b.zoom),
  places: places
    .map(({ properties: p, geometry: g }) => ({ name: p.NAME_DE ?? p.NAME, lat: r2(g.coordinates[1]), lon: r2(g.coordinates[0]), zoom: p.MIN_ZOOM, pop: p.POP_MAX }))
    .filter((c) => c.lat > SOUTH)
    .sort((a, b) => a.zoom - b.zoom || b.pop - a.pop)
    .map(({ pop: _pop, ...p }) => p),
};
const json = JSON.stringify(world);
writeFileSync(OUT, json + '\n');
console.log(`${(json.length / 1024).toFixed(0)} KB:`, Object.fromEntries(Object.entries(world).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])));
