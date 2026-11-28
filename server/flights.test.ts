import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FlightsService, FlightsUnavailableError, parseStates } from './flights.js';

const NOW = Date.parse('2026-11-28T20:00:00+01:00');
const T = Math.floor(NOW / 1000);

function state(over: Partial<Record<number, unknown>> = {}) {
  const s: unknown[] = ['3c4965', 'CFG2CD  ', 'Germany', T, T, 6.8856, 50.8394, 8808.72, false, 216.77, 297.72, 4.23, null, 8976.36, '2546', false, 0];
  for (const [k, v] of Object.entries(over)) s[Number(k)] = v;
  return s;
}

const opts = {
  baseUrl: 'https://opensky.test/api',
  tokenUrl: 'https://auth.test/token',
  clientId: null,
  clientSecret: null,
  bbox: [50.78, 6.7, 51.1, 7.3] as [number, number, number, number],
  cacheTtlMs: 240_000,
  retryAfterFailureMs: 300_000,
  timeoutMs: 1000,
};

test('Flüge: Zustandsvektoren werden ausgewertet', () => {
  const [f] = parseStates({ time: T, states: [state()] });
  assert.equal(f.id, '3c4965');
  assert.equal(f.callsign, 'CFG2CD');
  assert.equal(f.altM, 8976);
  assert.equal(f.trackDeg, 297.72);
  assert.equal(f.at, new Date(T * 1000).toISOString());
});

test('Flüge: am Boden, unvollständig oder unplausibel wird verworfen', () => {
  const flights = parseStates({
    states: [
      state({ 8: true }),
      state({ 5: null }),
      state({ 13: null, 7: null }),
      state({ 0: 'xyz' }),
      state({ 13: 99_999 }),
      state({ 13: null, 7: 1200 }),
      'kaputt',
    ],
  });
  assert.equal(flights.length, 1);
  assert.equal(flights[0].altM, 1200);
  assert.deepEqual(parseStates({ states: null }), []);
  assert.deepEqual(parseStates(null), []);
});

test('Flüge: Cache, 429 mit Wartezeit, danach veraltet', async () => {
  let now = NOW;
  let calls = 0;
  let mode: 'ok' | '429' = 'ok';
  const fetchImpl = (async () => {
    calls++;
    if (mode === '429') return new Response('', { status: 429, headers: { 'x-rate-limit-retry-after-seconds': '600' } });
    return Response.json({ time: T, states: [state()] });
  }) as typeof fetch;
  const svc = new FlightsService({ ...opts, fetchImpl, now: () => now });

  const a = await svc.get();
  assert.equal(a.flights.length, 1);
  assert.equal(a.pollSeconds, 240);
  await svc.get();
  assert.equal(calls, 1, 'innerhalb des Cache kein neuer Abruf');

  mode = '429';
  now += 241_000;
  const b = await svc.get();
  assert.equal(calls, 2);
  assert.equal(b.stale, true);
  assert.match(b.staleReason ?? '', /kontingent/i);

  now += 300_000; // noch innerhalb der 600 s von OpenSky
  await svc.get();
  assert.equal(calls, 2, 'Wartezeit von OpenSky wird eingehalten');
});

test('Flüge: ohne jemals erfolgreiche Daten gibt es einen Fehler', async () => {
  const fetchImpl = (async () => new Response('', { status: 500 })) as typeof fetch;
  const svc = new FlightsService({ ...opts, fetchImpl, now: () => NOW });
  await assert.rejects(svc.get(), FlightsUnavailableError);
});

test('Flüge: mit Konto wird ein Token geholt und wiederverwendet', async () => {
  const seen: string[] = [];
  let now = NOW;
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    if (String(url).startsWith('https://auth.test')) {
      seen.push('token');
      return Response.json({ access_token: 'abc', expires_in: 1800 });
    }
    seen.push(String(new Headers(init?.headers).get('authorization')));
    return Response.json({ states: [] });
  }) as typeof fetch;
  const svc = new FlightsService({ ...opts, clientId: 'id', clientSecret: 'secret', cacheTtlMs: 30_000, fetchImpl, now: () => now });
  await svc.get();
  now += 31_000;
  await svc.get();
  assert.deepEqual(seen, ['token', 'Bearer abc', 'Bearer abc']);
});
