import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InternetService, parseProbes, parseReach } from './internet.js';

const NOW = Date.parse('2027-01-01T12:00:00Z');
const ago = (h: number) => NOW / 1000 - h * 3600;
const probe = (id: number, status: number, hours: number, more: object = {}) => ({
  id, asn_v4: 8422, geometry: { type: 'Point', coordinates: [6.95, 50.94] }, status: { id: status }, status_since: ago(hours), is_anchor: false, ...more,
});
/** 24 h in 10-Minuten-Schritten, die letzten beiden Werte fehlen wie in echt. */
const reach = (last: number) => ({ data: [[{ datasource: 'bgp', from: 0, step: 300, values: [1] }, { datasource: 'ping-slash24', from: ago(24), step: 600, values: [...Array(141).fill(39_000), last, null, null] }]] });

test('Messpunkte: verbundene und frisch ausgefallene, lange getrennte entfallen', () => {
  const list = parseProbes({ results: [probe(1, 1, 500), probe(2, 2, 3, { asn_v4: 64_500 }), probe(3, 2, 30), probe(4, 3, 1), probe(5, 1, 1, { geometry: null }), null] }, NOW);
  assert.deepEqual(list.map((p) => [p.id, p.connected, p.network, p.asn]), [['atlas-1', true, 'NetCologne', 8422], ['atlas-2', false, null, 64_500]]);
  assert.deepEqual([list[0].lat, list[0].lon], [50.94, 6.95]);
  assert.throws(() => parseProbes({ detail: 'Fehler' }, NOW));
});

test('Erreichbarkeit: letzter Wert gegen den Tagesmittelwert, Altes und Leeres ist ein Fehler', () => {
  const r = parseReach(reach(35_100), NOW);
  assert.equal(r.blocks, 35_100);
  assert.equal(Math.round(r.changePercent), -10);
  assert.equal(r.at, '2027-01-01T11:30:00.000Z');
  assert.throws(() => parseReach(reach(39_000), NOW + 3 * 3_600_000), /aktuell/);
  assert.throws(() => parseReach({ data: [[]] }, NOW), /Format/);
});

test('Internet-Dienst: Quellen unabhängig, Cache, Ausfall behält den Stand', async () => {
  let now = NOW;
  let down = false;
  const calls = { atlas: 0, ioda: 0 };
  const fetchImpl = (async (url: string | URL) => {
    const key = new URL(String(url)).hostname.split('.')[0] as 'atlas' | 'ioda';
    calls[key]++;
    if (key === 'ioda' && down) return new Response('', { status: 502 });
    return Response.json(key === 'atlas' ? { results: [probe(1, 1, 5)] } : reach(39_000));
  }) as typeof fetch;
  const svc = new InternetService({ atlasUrl: 'https://atlas.test', iodaUrl: 'https://ioda.test', lat: 50.9, lon: 6.9, radiusKm: 50, retryAfterFailureMs: 300_000, timeoutMs: 1000, fetchImpl, now: () => now });
  await Promise.all([svc.get(), svc.get()]);
  await svc.get();
  assert.deepEqual(calls, { atlas: 1, ioda: 1 });
  now += 5 * 60_000;
  down = true;
  const b = await svc.get();
  assert.deepEqual(calls, { atlas: 2, ioda: 2 });
  assert.deepEqual([b.probes.error, b.region.error, b.region.items.length], [null, 'IODA nicht erreichbar', 1]);
});
