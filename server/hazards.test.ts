import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HazardsService, parseQuakes, parseRadiation, parseWarnings } from './hazards.js';

const NOW = Date.parse('2026-12-31T21:00:00Z');
const square = [[[6, 50], [8, 50], [8, 52], [6, 52], [6, 50]]];
const warning = (props: Record<string, unknown> = {}, geometry: unknown = { type: 'MultiPolygon', coordinates: [square] }) => ({
  geometry,
  properties: { EVENT: 'SCHWERE STURMBÖEN', SEVERITY: 'Moderate', STATUS: 'Actual', MSGTYPE: 'Alert', ONSET: '2027-01-01T09:00:00Z', EXPIRES: '2027-01-01T14:00:00Z', DESCRIPTION: 'Text', ...props },
});
const quake = (props: Record<string, unknown> = {}) => ({ properties: { unid: 'a', lat: 50.08, lon: 7.33, mag: 0.4, depth: 7, evtype: 'ke', time: '2026-12-28T22:50:16.9Z', ...props } });
const station = (props: Record<string, unknown> = {}) => ({
  geometry: { type: 'Point', coordinates: [6.95, 50.99] },
  properties: { id: 'DEZ0582', name: 'Köln-Weidenpesch', site_status: 1, value: 0.107, end_measure: '2026-12-31T20:00:00Z', ...props },
});

test('Warnungen: Titel, Stufe, Koordinaten; gleiche Warnung wird zusammengefasst', () => {
  const list = parseWarnings({ features: [warning(), warning(), warning({ EVENT: 'FROST', SEVERITY: 'Minor' }, { type: 'Polygon', coordinates: square })] }, NOW);
  assert.deepEqual(list.map((w) => [w.event, w.level, w.areas.length]), [['Frost', 1, 1], ['Schwere Sturmböen', 2, 2]]);
  assert.deepEqual(list[0].areas[0][0].slice(0, 4), [50, 6, 50, 8]);
});

test('Warnungen: abgelaufene, aufgehobene und kaputte entfallen, fremdes Format ist ein Fehler', () => {
  const bad = [warning({ EXPIRES: '2026-12-31T20:00:00Z' }), warning({ MSGTYPE: 'Cancel' }), warning({ STATUS: 'Test' }), warning({ SEVERITY: 'X' }), warning({}, null), null];
  assert.deepEqual(parseWarnings({ features: bad }, NOW), []);
  assert.throws(() => parseWarnings({ error: 'x' }, NOW));
});

test('Beben und Strahlung: nur Erdbeben und Stationen in Betrieb', () => {
  assert.equal(parseQuakes({ features: [quake(), quake({ evtype: 'kx' }), quake({ mag: null })] }).length, 1);
  const list = parseRadiation({ features: [station(), station({ site_status: 2 }), station({ value: null })] });
  assert.deepEqual(list, [{ id: 'DEZ0582', name: 'Köln-Weidenpesch', lat: 50.99, lon: 6.95, value: 0.107, at: '2026-12-31T20:00:00.000Z' }]);
});

test('Lagedaten: Im 2-Minuten-Takt der Karte sind NINA jedes Mal und DWD jedes zweite Mal frisch, auch bei langsamer Antwort', async () => {
  let now = NOW;
  const calls: Record<string, number> = { dwd: 0, emsc: 0, bfs: 0, nina: 0 };
  const svc = new HazardsService({
    dwdUrl: 'https://dwd.test/ows', emscUrl: 'https://emsc.test/q', bfsUrl: 'https://bfs.test/ows', ninaUrl: 'https://nina.test', bbox: [49.5, 4.6, 52.4, 9.4],
    retryAfterFailureMs: 90_000, timeoutMs: 15_000, now: () => now,
    fetchImpl: (async (url: string | URL) => {
      const key = new URL(String(url)).hostname.split('.')[0];
      calls[key]++;
      return Response.json(key === 'nina' ? [] : { features: [] });
    }) as typeof fetch,
  });
  for (let poll = 0; poll < 3; poll++) {
    now = NOW + poll * 120_000;
    const answer = svc.get();
    now += 14_000;
    await answer;
  }
  assert.deepEqual([calls.nina, calls.dwd, calls.emsc], [15, 2, 2]);
});

test('Lagedaten: Quellen sind unabhängig, werden gecacht und melden Ausfälle', async () => {
  let now = NOW;
  let down = false;
  const calls: Record<string, number> = { dwd: 0, emsc: 0, bfs: 0, nina: 0 };
  const fetchImpl = (async (url: string | URL) => {
    const key = new URL(String(url)).hostname.split('.')[0];
    calls[key]++;
    if (key === 'dwd') return down ? new Response('', { status: 500 }) : Response.json({ features: [warning()] });
    if (key === 'emsc') return new Response(null, { status: 204 });
    if (key === 'nina') return Response.json([]);
    return Response.json({ features: [station()] });
  }) as typeof fetch;
  const svc = new HazardsService({
    dwdUrl: 'https://dwd.test/ows', emscUrl: 'https://emsc.test/q', bfsUrl: 'https://bfs.test/ows', ninaUrl: 'https://nina.test', bbox: [49.5, 4.6, 52.4, 9.4],
    retryAfterFailureMs: 120_000, timeoutMs: 1000, fetchImpl, now: () => now,
  });
  const [a] = await Promise.all([svc.get(), svc.get()]);
  assert.deepEqual(calls, { dwd: 1, emsc: 1, bfs: 1, nina: 5 });
  assert.deepEqual([a.warnings.items.length, a.quakes.items.length, a.radiation.items.length], [1, 0, 1]);
  assert.equal(a.quakes.error, null);

  now += 6 * 60_000;
  down = true;
  const b = await svc.get();
  assert.deepEqual([b.warnings.items.length, b.warnings.error, b.radiation.error], [1, 'DWD nicht erreichbar', null]);
  await svc.get();
  assert.deepEqual(calls, { dwd: 2, emsc: 2, bfs: 1, nina: 10 });

  now = Date.parse('2027-01-01T14:00:01Z');
  assert.equal((await svc.get()).warnings.items.length, 0, 'abgelaufene Warnung verschwindet auch bei Ausfall');
});
