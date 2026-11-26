import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertFor, hourly, parseMeasurements, parseStation, RhineService, RhineUnavailableError, trendOf } from './rhine.js';

const NOW = Date.parse('2026-11-27T00:00:00+01:00');
const iso = (t: number) => new Date(t).toISOString();

function station(level: unknown, state = 'normal') {
  return {
    shortname: 'KÖLN',
    timeseries: [
      { shortname: 'Q', currentMeasurement: { timestamp: iso(NOW - 15 * 60_000), value: 2010 } },
      { shortname: 'W', currentMeasurement: { timestamp: iso(NOW), value: level, stateMnwMhw: state } },
      { shortname: 'WT', currentMeasurement: { timestamp: iso(NOW), value: 5.4 } },
    ],
  };
}

/** 48 h alle 15 min, linear von `from` auf `to` cm. */
function series(from: number, to: number) {
  const n = 48 * 4;
  return Array.from({ length: n + 1 }, (_, i) => ({ timestamp: iso(NOW - (n - i) * 15 * 60_000), value: from + ((to - from) * i) / n }));
}

test('Rhein: Station wird ausgewertet, Unplausibles verworfen', () => {
  const s = parseStation(station(317));
  assert.ok(s);
  assert.equal(s.levelCm, 317);
  assert.equal(s.state, 'normal');
  assert.equal(s.waterTempC, 5.4);
  assert.equal(s.dischargeM3s, 2010);
  assert.equal(parseStation(station('317')), null);
  assert.equal(parseStation(station(99999)), null);
  assert.equal(parseStation({}), null);
  assert.equal(parseStation(station(317, 'commented'))?.state, 'unknown');
});

test('Rhein: Messreihe sortiert, ungültige Werte entfallen', () => {
  const m = parseMeasurements([
    { timestamp: iso(NOW), value: 300 },
    { timestamp: 'kaputt', value: 1 },
    { timestamp: iso(NOW - 3_600_000), value: Number.NaN },
    { timestamp: iso(NOW - 7_200_000), value: 290 },
  ]);
  assert.deepEqual(m.map((p) => p.v), [290, 300]);
});

test('Rhein: Tendenz aus den letzten 3 Stunden', () => {
  // 48 h von 300 auf 396 cm = 2 cm/h → knapp nicht „steigend“
  assert.equal(trendOf(parseMeasurements(series(300, 396))).trend, 'gleich');
  // 48 h von 300 auf 492 cm = 4 cm/h
  const up = trendOf(parseMeasurements(series(300, 492)));
  assert.equal(up.trend, 'steigend');
  assert.equal(up.perHour, 4);
  assert.equal(trendOf(parseMeasurements(series(500, 260))).trend, 'fallend');
  assert.equal(trendOf([]).perHour, null);
});

test('Rhein: Verlauf stündlich, höchstens 48 Punkte', () => {
  const h = hourly(parseMeasurements(series(300, 400)));
  assert.equal(h.length, 48);
  assert.equal(h.at(-1)!.v, 400);
});

test('Rhein: Kölner Hochwassermarken', () => {
  assert.equal(alertFor(619), null);
  assert.equal(alertFor(620), 'mark1');
  assert.equal(alertFor(830), 'mark2');
});

test('Rhein-Dienst: Cache, Veraltet-Markierung und 503-Fall', async () => {
  let t = NOW;
  let ok = true;
  let calls = 0;
  const fetchImpl = (async (url: string | URL) => {
    calls++;
    if (!ok) throw new Error('offline');
    const body = String(url).includes('/measurements.json') ? series(300, 492) : station(492);
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const opts = { baseUrl: 'https://pegel.example/v2', station: 'KÖLN', cacheTtlMs: 900_000, retryAfterFailureMs: 300_000, timeoutMs: 1000, fetchImpl, now: () => t };

  ok = false;
  await assert.rejects(new RhineService(opts).get(), RhineUnavailableError);

  ok = true;
  calls = 0;
  const svc = new RhineService(opts);
  const first = await svc.get();
  assert.equal(calls, 2);
  assert.equal(first.levelCm, 492);
  assert.equal(first.trend, 'steigend');
  assert.equal(first.alert, null);
  assert.equal(first.stale, false);
  assert.equal(first.history.length, 48);

  t += 60_000;
  await svc.get();
  assert.equal(calls, 2);

  t += 900_000;
  ok = false;
  const stale = await svc.get();
  assert.equal(stale.stale, true);
  assert.equal(stale.levelCm, 492);

  t += 60_000;
  await svc.get();
  assert.equal(calls, 4);
});
