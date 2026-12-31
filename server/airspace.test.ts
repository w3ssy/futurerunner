import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AirspaceService, AirspaceUnavailableError, parseAircraft, quotaPauseMs } from './airspace.js';

const NOW = Date.parse('2026-12-31T20:00:00Z');
const plane = (over: Record<string, unknown> = {}) => ({
  hex: '3C4965', flight: 'DLH4AB  ', r: 'D-AIZC', t: 'A320', alt_baro: 10_000, alt_geom: 10_100, gs: 300, track: 90,
  baro_rate: -600, squawk: '1000', category: 'A3', lat: 50.9, lon: 7.1, seen_pos: 2, ...over,
});
const opts = { fiUrl: 'https://fi.test/api/v3', lolUrl: 'https://lol.test/v2', lat: 50.94, lon: 6.97, radiusNm: 100, cacheTtlMs: 10_000, retryAfterFailureMs: 30_000, timeoutMs: 1000 };

test('Luftraum: Einheiten und Felder werden umgerechnet', () => {
  const [a] = parseAircraft({ ac: [plane()] }, NOW);
  assert.equal(a.id, '3c4965');
  assert.equal(a.callsign, 'DLH4AB');
  assert.equal(a.altM, 3078);
  assert.equal(Math.round(a.speedMs), 154);
  assert.equal(a.verticalMs.toFixed(2), '-3.05');
  assert.equal(a.at, new Date(NOW - 2000).toISOString());
  assert.equal(a.kind, 'civil');
  assert.equal(a.emergency, null);
});

test('Luftraum: Militär und Notfallcodes', () => {
  const list = parseAircraft({ ac: [plane({ dbFlags: 1 }), plane({ hex: 'aaaaaa', squawk: '7700' }), plane({ hex: 'bbbbbb', dbFlags: 8, squawk: '7600' })] }, NOW);
  assert.deepEqual(list.map((a) => [a.kind, a.emergency]), [['military', null], ['civil', 'emergency'], ['civil', 'radio']]);
});

test('Luftraum: Hubschrauber nach Kategorie, Typ oder Kennzeichen', () => {
  const heli = (over: Record<string, unknown>) => parseAircraft({ ac: [plane(over)] }, NOW)[0].helicopter;
  assert.equal(heli({}), false);
  assert.equal(heli({ category: 'A7', t: undefined, r: undefined }), true);
  assert.equal(heli({ category: undefined, t: 'EC35', r: 'PH-PXX' }), true);
  assert.equal(heli({ category: undefined, t: undefined, r: 'D-HVBH' }), true);
  assert.equal(heli({ category: undefined, t: undefined, r: undefined }), false);
});

test('Luftraum: Boden, Fahrzeuge, alte und kaputte Einträge entfallen', () => {
  const ac = [
    plane({ alt_baro: 'ground' }), plane({ category: 'C2' }), plane({ seen_pos: 90 }), plane({ lat: undefined }),
    plane({ hex: 'xyz' }), plane({ alt_geom: null, alt_baro: null }), null, 'kaputt',
  ];
  assert.deepEqual(parseAircraft({ ac }, NOW), []);
  assert.deepEqual(parseAircraft(null, NOW), []);
});

test('Luftraum: Cache, gemeinsamer Abruf, 429 mit Wartezeit', async () => {
  let now = NOW;
  let calls = 0;
  let limited = false;
  const fetchImpl = (async (url: string) => {
    if (url.startsWith('https://lol.test')) throw new TypeError('fetch failed');
    assert.equal(url, 'https://fi.test/api/v3/lat/50.94/lon/6.97/dist/100');
    calls++;
    return limited ? new Response('', { status: 429, headers: { 'retry-after': '120' } }) : Response.json({ ac: [plane()] });
  }) as unknown as typeof fetch;
  const svc = new AirspaceService({ ...opts, fetchImpl, now: () => now });
  const [a] = await Promise.all([svc.get(), svc.get()]);
  assert.equal(calls, 1);
  assert.equal(a.aircraft.length, 1);
  assert.equal(a.center.radiusKm, 185);
  assert.equal(a.source, 'adsb.fi');
  now += 11_000;
  limited = true;
  assert.equal((await svc.get()).stale, true);
  now += 100_000;
  await svc.get();
  assert.equal(calls, 2, 'Wartezeit wird eingehalten');
  now += 21_000;
  limited = false;
  assert.equal((await svc.get()).stale, false);
  assert.equal(calls, 3);
});

test('Luftraum: ohne erfolgreiche Daten oder bei fremdem Format gibt es einen Fehler', async () => {
  for (const res of [() => new Response('', { status: 500 }), () => Response.json({ error: 'x' })]) {
    await assert.rejects(new AirspaceService({ ...opts, fetchImpl: (async () => res()) as typeof fetch, now: () => NOW }).get(), AirspaceUnavailableError);
  }
});

test('Luftraum: Reserve springt ein, Hauptquelle übernimmt wieder', async () => {
  let now = NOW;
  let fiOk = false;
  const calls = { fi: 0, lol: 0 };
  const fetchImpl = (async (url: string) => {
    if (url.startsWith('https://fi.test')) {
      calls.fi++;
      return fiOk ? Response.json({ ac: [plane()] }) : new Response('', { status: 503 });
    }
    calls.lol++;
    assert.equal(url, 'https://lol.test/v2/point/50.94/6.97/100');
    return Response.json({ ac: [plane()] }, { headers: { 'x-ratelimit-limit': '500, 500;w=86400', 'x-ratelimit-remaining': '100', 'x-ratelimit-reset': '9000' } });
  }) as unknown as typeof fetch;
  const svc = new AirspaceService({ ...opts, fetchImpl, now: () => now });
  const first = await svc.get();
  assert.deepEqual([first.source, first.stale, calls.fi, calls.lol], ['adsb.lol', false, 1, 1]);
  // Hauptquelle wartet 30 s, Reserve 9000 s / 100 Abrufe = 90 s
  now += 20_000;
  assert.equal((await svc.get()).stale, false);
  assert.deepEqual(calls, { fi: 1, lol: 1 });
  now += 11_000;
  assert.equal((await svc.get()).stale, true, 'Hauptquelle weiter gestört, Reserve pausiert');
  assert.deepEqual(calls, { fi: 2, lol: 1 });
  now += 31_000;
  fiOk = true;
  const back = await svc.get();
  assert.deepEqual([back.source, back.stale, calls.fi, calls.lol], ['adsb.fi', false, 3, 1]);
});

test('Luftraum: Restkontingent wird erst ab der Hälfte gestreckt', () => {
  const pause = (remaining: string, reset = '43200') => quotaPauseMs(new Headers({ 'x-ratelimit-limit': '500, 500;w=86400', 'x-ratelimit-remaining': remaining, 'x-ratelimit-reset': reset }));
  assert.equal(pause('400'), 0);
  assert.equal(pause('200'), 216_000);
  assert.equal(pause('0'), 43_200_000);
  assert.equal(pause('kaputt'), 0);
  assert.equal(quotaPauseMs(new Headers()), 0);
});
