import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AirspaceService, AirspaceUnavailableError, parseAircraft } from './airspace.js';

const NOW = Date.parse('2026-12-31T20:00:00Z');
const plane = (over: Record<string, unknown> = {}) => ({
  hex: '3C4965', flight: 'DLH4AB  ', r: 'D-AIZC', t: 'A320', alt_baro: 10_000, alt_geom: 10_100, gs: 300, track: 90,
  baro_rate: -600, squawk: '1000', category: 'A3', lat: 50.9, lon: 7.1, seen_pos: 2, ...over,
});
const opts = { baseUrl: 'https://air.test/v2', lat: 50.94, lon: 6.97, radiusNm: 100, cacheTtlMs: 10_000, retryAfterFailureMs: 30_000, timeoutMs: 1000 };

test('Luftraum: Einheiten und Felder werden umgerechnet', () => {
  const [a] = parseAircraft({ ac: [plane()] }, NOW);
  assert.equal(a.id, '3c4965');
  assert.equal(a.callsign, 'DLH4AB');
  assert.equal(a.altM, 3078);
  assert.equal(Math.round(a.speedMs), 154);
  assert.equal(a.verticalMs.toFixed(2), '-3.05');
  assert.equal(a.at, new Date(NOW - 2000).toISOString());
  assert.equal(a.military, false);
  assert.equal(a.emergency, null);
});

test('Luftraum: Militär und Notfallcodes', () => {
  const list = parseAircraft({ ac: [plane({ dbFlags: 1 }), plane({ hex: 'aaaaaa', squawk: '7700' }), plane({ hex: 'bbbbbb', dbFlags: 8, squawk: '7600' })] }, NOW);
  assert.deepEqual(list.map((a) => [a.military, a.emergency]), [[true, null], [false, 'emergency'], [false, 'radio']]);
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
  const fetchImpl = (async () => {
    calls++;
    return limited ? new Response('', { status: 429, headers: { 'retry-after': '120' } }) : Response.json({ ac: [plane()] });
  }) as typeof fetch;
  const svc = new AirspaceService({ ...opts, fetchImpl, now: () => now });
  const [a] = await Promise.all([svc.get(), svc.get()]);
  assert.equal(calls, 1);
  assert.equal(a.aircraft.length, 1);
  assert.equal(a.center.radiusKm, 185);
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
