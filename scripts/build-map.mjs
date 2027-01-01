// Baut die Kartengrundlage der Live-Karte für Deutschland aus OpenStreetMap (Overpass API),
// Küsten und Seen aus Natural Earth (1:10 Mio., gemeinfrei):
//   node scripts/build-map.mjs   →   src/assets/map/base-map.json
// Rund um Köln ist sie am feinsten.
// Die Karte liegt danach fest im Projekt; im Betrieb werden keine Kartenserver abgefragt.
// Daten: © OpenStreetMap-Mitwirkende, ODbL 1.0 (Hinweis steht in der Karte).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../src/assets/map/base-map.json', import.meta.url));
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const REGION = [47.2, 4.6, 55.1, 15.1]; // wie REGION in src/map/geo.ts
const BBOX = REGION.join();
const NATURAL_EARTH = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson';
const HOME = [50.9375, 6.9736];
const SCALE = 1e4; // 0,0001° ≈ 11 m

async function overpass(name, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(OVERPASS, {
      method: 'POST',
      headers: { 'user-agent': 'map-build-script' },
      body: new URLSearchParams({ data: `[out:json][timeout:300][maxsize:1073741824];${body}` }),
      signal: AbortSignal.timeout(330_000),
    });
    if (res.ok) {
      const { elements } = await res.json();
      console.log(`${name}: ${elements.length} Objekte`);
      if (!elements.length) throw new Error(`${name}: keine Daten`);
      return elements;
    }
    if (attempt === 3) throw new Error(`${name}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 30_000));
  }
}

const KX = Math.cos((HOME[0] * Math.PI) / 180) * 111_320;
const KY = 111_320;
const xy = ([lat, lon]) => [(lon - HOME[1]) * KX, (lat - HOME[0]) * KY];
const points = (geometry) => geometry.map((p) => [p.lat, p.lon]);

/** Wege mit gemeinsamen Endpunkten zu langen Linien verbinden. */
function stitch(lines) {
  const key = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
  const ends = new Map();
  const add = (k, i) => ends.set(k, [...(ends.get(k) ?? []), i]);
  lines.forEach((l, i) => {
    add(key(l[0]), i);
    add(key(l.at(-1)), i);
  });
  const used = new Set();
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (used.has(i)) continue;
    used.add(i);
    let line = lines[i].slice();
    for (const side of ['end', 'start']) {
      for (;;) {
        const tip = side === 'end' ? line.at(-1) : line[0];
        const next = (ends.get(key(tip)) ?? []).find((j) => !used.has(j));
        if (next === undefined) break;
        used.add(next);
        let seg = lines[next];
        const startsHere = key(seg[0]) === key(tip);
        if (side === 'end') line = line.concat((startsHere ? seg : seg.toReversed()).slice(1));
        else line = (startsHere ? seg.toReversed() : seg).slice(0, -1).concat(line);
      }
    }
    out.push(line);
  }
  return out;
}

/** Erlaubte Abweichung in Metern, nach Abstand von Köln. */
const tolerance = (m) => (m < 25_000 ? 18 : m < 150_000 ? 90 : 200);

/** Douglas-Peucker; rund um Köln feiner als am Rand. */
function simplify(line) {
  const pts = line.map(xy);
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a];
    const dx = pts[b][0] - ax;
    const dy = pts[b][1] - ay;
    const len2 = dx * dx + dy * dy;
    let worst = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
      const tol = tolerance(Math.hypot(px, py));
      if (d / tol > worst) [worst, at] = [d / tol, i];
    }
    if (worst > 1) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

const length = (line) => line.map(xy).reduce((s, p, i, a) => (i ? s + Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) : 0), 0);

/** Autobahnen haben zwei Fahrbahnen: Teile, die dicht neben einer schon gezeichneten Linie laufen, entfallen. */
function dropParallel(lines, dist) {
  const grid = new Map();
  const cell = (x, y) => `${Math.floor(x / dist)},${Math.floor(y / dist)}`;
  const near = (x, y) => {
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const [qx, qy] of grid.get(cell(x + i * dist, y + j * dist)) ?? []) if (Math.hypot(qx - x, qy - y) < dist) return true;
    return false;
  };
  const out = [];
  for (const line of lines.toSorted((a, b) => length(b) - length(a))) {
    const dense = [];
    line.forEach((p, i) => {
      if (i) {
        const q = line[i - 1];
        const n = Math.ceil(length([q, p]) / (dist / 2));
        for (let k = 1; k < n; k++) dense.push([q[0] + ((p[0] - q[0]) * k) / n, q[1] + ((p[1] - q[1]) * k) / n]);
      }
      dense.push(p);
    });
    const parts = [];
    let part = [];
    for (const p of dense) {
      if (near(...xy(p))) {
        // Anschluss an die vorhandene Linie behalten, damit an Kreuzen keine Lücke bleibt
        if (part.length) parts.push([...part, p]);
        part = [];
      } else part.push(p);
    }
    if (part.length) parts.push(part);
    for (const p of parts) if (p.length > 1 && length(p) > 500) out.push(p);
    for (const p of dense) {
      const [x, y] = xy(p);
      const k = cell(x, y);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push([x, y]);
    }
  }
  return out;
}

/** Ganzzahlig und als Differenzen: [lat, lon, dLat, dLon, …] */
function encode(line) {
  const out = [];
  let [pLat, pLon] = [0, 0];
  for (const [lat, lon] of simplify(line)) {
    const a = Math.round(lat * SCALE);
    const o = Math.round(lon * SCALE);
    out.push(a - pLat, o - pLon);
    [pLat, pLon] = [a, o];
  }
  return out;
}
const lines = (els, minLen = 0) => stitch(els.map((e) => points(e.geometry))).filter((l) => length(l) >= minLen);
const r4 = (n) => Math.round(n * SCALE) / SCALE;

const roads = await overpass('Autobahnen', `way[highway=motorway](${BBOX});out geom qt;`);
const rivers = await overpass(
  'Flüsse',
  `way[waterway=river][name~"^(Rhein|Rijn|Waal|Nederrijn|Lek|Mosel|Moselle|Maas|Meuse|La Meuse|Ruhr|Sieg|Lippe|Erft|Wupper|Rur|Roer|Ahr|Lahn|Main|IJssel|Elbe|Weser|Donau|Oder|Neckar|Ems|Aller|Leine|Fulda|Werra|Saale|Havel|Spree|Mulde|Lausitzer Neiße|Isar|Inn|Lech|Iller|Regen|Naab)$"](${BBOX});out geom qt;`,
);
/** Umriss Deutschlands (samt Küstenmeer): dort gelten Warnungen und Messwerte. */
const country = await overpass('Deutschland', 'rel[boundary=administrative][admin_level="2"]["ISO3166-1"="DE"];out geom;');
const borders = await overpass('Grenzen', `way[boundary=administrative][admin_level~"^[24]$"](${BBOX});out geom qt;`);
const city = await overpass('Köln', 'rel[boundary=administrative]["de:amtlicher_gemeindeschluessel"="05315000"];out geom;');
const runways = await overpass('Startbahnen', `way[aeroway=runway][surface~"asphalt|concrete"](${BBOX});out geom qt;`);
const airports = await overpass('Flughäfen', `nwr[aeroway=aerodrome][iata](${BBOX});out center tags;`);
const places = await overpass('Orte', `node[place~"^(city|town)$"][population](${BBOX});out;`);
const suburbs = await overpass('Stadtteile', 'node[place=suburb](50.83,6.77,51.09,7.16);out;');

/** Ring auf ein Rechteck zuschneiden (Sutherland-Hodgman), Punkte [lat, lon]. */
function clip(ring, [s, w, n, e]) {
  const sides = [[0, s, 1], [0, n, -1], [1, w, 1], [1, e, -1]];
  return sides.reduce((points, [axis, limit, sign]) => {
    const inside = (p) => (p[axis] - limit) * sign >= 0;
    return points.flatMap((p, i) => {
      const q = points.at(i - 1);
      const t = (limit - q[axis]) / (p[axis] - q[axis]);
      const cut = [q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t];
      return inside(p) ? (inside(q) ? [p] : [cut, p]) : inside(q) ? [cut] : [];
    });
  }, ring);
}
/** Flächen aus Natural Earth, etwas über das Gebiet hinaus, damit die Schnittkanten außerhalb liegen. */
async function naturalEarth(name) {
  const res = await fetch(`${NATURAL_EARTH}/${name}.geojson`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const { features } = await res.json();
  const [s, w, n, e] = REGION;
  const rings = features
    .flatMap(({ geometry: g }) => (g.type === 'Polygon' ? g.coordinates : g.coordinates.flat()))
    .map((ring) => clip(ring.map(([lon, lat]) => [lat, lon]), [s - 0.5, w - 0.5, n + 0.5, e + 0.5]))
    .filter((ring) => ring.length >= 4);
  if (!rings.length) throw new Error(`${name}: keine Daten`);
  return rings.map(encode);
}

const refs = (e) => /^A ?(\d+)$/.exec((e.tags.ref ?? '').split(';')[0].trim())?.[1];
const byRef = Map.groupBy(roads, (e) => refs(e) ?? '');
const roadLines = dropParallel([...byRef.values()].flatMap((els) => lines(els, 300)), 120);
const outline = country[0].members.filter((m) => m.type === 'way' && m.role !== 'inner');
const germanWays = new Set(outline.map((m) => m.ref));
/** Flughäfen, die auch in der Gesamtansicht einen Platz bekommen. */
const MAIN_AIRPORTS = new Set(['CGN', 'DUS', 'FRA', 'MUC', 'BER', 'HAM', 'STR', 'HAJ', 'NUE', 'LEJ', 'BRE', 'AMS', 'BRU', 'LUX', 'ZRH']);
const mainRivers = new Set(['Rhein', 'Rijn', 'Waal']);
const seen = new Set();
const unique = (key) => !seen.has(key) && seen.add(key);

const map = {
  licence: '© OpenStreetMap-Mitwirkende (ODbL)',
  scale: SCALE,
  rhine: lines(rivers.filter((e) => mainRivers.has(e.tags.name)), 1500).map(encode),
  rivers: [...Map.groupBy(rivers.filter((e) => !mainRivers.has(e.tags.name)), (e) => e.tags.name).values()].flatMap((els) => lines(els, 1500)).map(encode),
  roads: roadLines.map(encode),
  land: await naturalEarth('ne_10m_land'),
  lakes: await naturalEarth('ne_10m_lakes'),
  germany: stitch(outline.map((m) => points(m.geometry))).filter((l) => length(l) > 2000).map(encode),
  // Die deutsche Grenze steckt schon in `germany`
  countries: lines(borders.filter((e) => e.tags.admin_level === '2' && !germanWays.has(e.id)), 500).map(encode),
  states: lines(borders.filter((e) => e.tags.admin_level === '4' && !germanWays.has(e.id)), 500).map(encode),
  city: stitch(city[0].members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => points(m.geometry))).map(encode),
  runways: runways.filter((e) => length(points(e.geometry)) > 1400).map((e) => encode(points(e.geometry))),
  airports: airports
    .map((e) => ({ code: e.tags.iata, lat: r4(e.lat ?? e.center.lat), lon: r4(e.lon ?? e.center.lon), ...(MAIN_AIRPORTS.has(e.tags.iata) ? { main: true } : {}) }))
    .filter((a) => /^[A-Z]{3}$/.test(a.code) && unique(a.code)),
  // rank 0 = immer, 1 = Region, 2 = nah, 3 = Stadtteil
  places: [
    ...places.map((e) => {
      const pop = Number(String(e.tags.population).replace(/\D/g, ''));
      return { name: e.tags['name:de'] ?? e.tags.name, lat: r4(e.lat), lon: r4(e.lon), pop, rank: pop >= 250_000 ? 0 : pop >= 90_000 ? 1 : 2 };
    }),
    ...suburbs.map((e) => ({ name: e.tags.name, lat: r4(e.lat), lon: r4(e.lon), pop: 0, rank: 3 })),
  ]
    .filter((p) => p.name && (p.rank !== 2 || p.pop >= 30_000))
    .sort((a, b) => a.rank - b.rank || b.pop - a.pop)
    .map(({ pop: _pop, ...p }) => p),
};
const json = JSON.stringify(map);
writeFileSync(OUT, json + '\n');
console.log(`${(json.length / 1024).toFixed(0)} KB:`, Object.fromEntries(Object.entries(map).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])));
console.log(map.airports.map((a) => a.code).join(' '), '|', map.places.filter((p) => p.rank === 0).map((p) => p.name).join(', '));
