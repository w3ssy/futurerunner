// Baut Rechenzentren und Vermittlungsstellen der Lagekarte aus OpenStreetMap (Overpass API):
//   node scripts/build-internet.mjs   →   src/assets/map/internet-sites.json
// Daten: © OpenStreetMap-Mitwirkende, ODbL 1.0 (Hinweis steht in der Karte).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../src/assets/map/internet-sites.json', import.meta.url));
const BBOX = '47.2,4.6,55.1,15.1'; // wie scripts/build-map.mjs

const res = await fetch('https://overpass-api.de/api/interpreter', {
  method: 'POST',
  headers: { 'user-agent': 'map-build-script' },
  body: new URLSearchParams({
    data: `[out:json][timeout:180];(nwr[telecom~"^(exchange|data_center)$"](${BBOX});nwr[building=data_center](${BBOX}););out tags center;`,
  }),
  signal: AbortSignal.timeout(200_000),
});
if (!res.ok) throw new Error(`Overpass: HTTP ${res.status}`);
const { elements } = await res.json();
if (!elements.length) throw new Error('Overpass: keine Daten');

const r4 = (n) => Math.round(n * 1e4) / 1e4;
const entry = ({ type, id, lat, lon, center, tags: t }) => {
  const street = t['addr:street'] ? [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ') : null;
  const address = [street, t['addr:city']].filter(Boolean).join(', ');
  return {
    id: `${type[0]}${id}`,
    lat: r4(lat ?? center.lat),
    lon: r4(lon ?? center.lon),
    ...(t.name && t.name !== t.operator ? { name: t.name } : {}),
    ...(t.operator ? { operator: t.operator } : {}),
    ...(address ? { address } : {}),
  };
};
/** Gelände und Gebäude desselben Rechenzentrums sind oft beide eingetragen: gleicher Name im Umkreis von rund 300 m. */
const unique = (list) =>
  list.filter((a, i) => !list.slice(0, i).some((b) => (a.name ?? a.operator) === (b.name ?? b.operator) && Math.abs(a.lat - b.lat) < 0.003 && Math.abs(a.lon - b.lon) < 0.004));
const isExchange = (e) => e.tags.telecom === 'exchange';
const data = {
  licence: '© OpenStreetMap-Mitwirkende (ODbL)',
  // Sendemasten sind vereinzelt falsch als Rechenzentrum eingetragen
  dataCenters: unique(elements.filter((e) => !isExchange(e) && e.tags.man_made !== 'tower').map(entry)),
  exchanges: unique(elements.filter(isExchange).map(entry)),
};
const json = JSON.stringify(data);
writeFileSync(OUT, json + '\n');
console.log(`${(json.length / 1024).toFixed(0)} KB, ${data.dataCenters.length} Rechenzentren, ${data.exchanges.length} Vermittlungsstellen`);
