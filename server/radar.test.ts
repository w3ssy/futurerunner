import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RadarService, RadarUnavailableError } from './radar.js';

const START = Date.parse('2026-12-31T23:13:00Z');
const MIN = 60_000;

function setup() {
  const s = { now: START, delay: 8, down: false, hiccups: 0, asked: [] as string[] };
  const fetchImpl = (async (url: string) => {
    const q = new URL(url).searchParams;
    const [ref, at] = [q.get('DIM_REFERENCE_TIME')!, q.get('time')!];
    s.asked.push(`${ref.slice(11, 16)} ${at.slice(11, 16)}`);
    if (s.hiccups-- > 0) return new Response('', { status: 502 });
    if (s.down) return new Response('', { status: 500 });
    if (Date.parse(ref) > s.now - s.delay * MIN) return new Response('<x code="InvalidDimensionValue"/>', { headers: { 'content-type': 'text/xml' } });
    return new Response(`${ref}${at}`, { headers: { 'content-type': 'image/png; mode=8bit' } });
  }) as unknown as typeof fetch;
  const svc = new RadarService({ dwdUrl: 'https://dwd.test/ows', bbox: [49.5, 4.6, 52.4, 9.4], retryAfterFailureMs: 90_000, timeoutMs: 1000, fetchImpl, now: () => s.now });
  return { s, svc };
}

test('Radar: sucht die neueste Messung und baut die Zeitleiste', async () => {
  const { s, svc } = setup();
  const [p] = await Promise.all([svc.get(), svc.get()]);
  assert.deepEqual(s.asked, ['23:10 23:10', '23:05 23:05']);
  assert.equal(p.reference, '2026-12-31T23:05:00.000Z');
  assert.deepEqual([p.frames.length, p.frames[0].minutes, p.frames.at(-1)!.minutes, p.error], [19, -60, 120, null]);
  await svc.get();
  assert.equal(s.asked.length, 2, 'nicht bei jeder Anfrage nachsehen');
  s.now += 5 * MIN;
  assert.equal((await svc.get()).reference, '2026-12-31T23:10:00.000Z');
});

test('Radar: Vergangenes ist Messung, Künftiges Vorhersage; Bilder werden nur einmal geholt', async () => {
  const { s, svc } = setup();
  const { frames } = await svc.get();
  s.asked.length = 0;
  const [past, now, future] = [-10, 0, 30].map((m) => frames.find((f) => f.minutes === m)!.id);
  for (const id of [past, now, future, future]) assert.ok(await svc.image(id));
  assert.deepEqual(s.asked, ['22:55 22:55', '23:05 23:35']);
});

test('Radar: kurzer Aussetzer bei einem Bild wird überbrückt', async () => {
  const { s, svc } = setup();
  const { frames } = await svc.get();
  s.asked.length = 0;
  s.hiccups = 1;
  assert.ok(await svc.image(frames.at(-1)!.id));
  assert.equal(s.asked.length, 2);
});

test('Radar: fremde Kennungen lösen keinen Abruf aus', async () => {
  const { s, svc } = setup();
  const ref = Math.floor(START / MIN / 5) * 5 - 5;
  for (const id of ['x', '../a', `${ref}-${ref + 125}`, `${ref}-${ref - 5}`, `${ref + 1}-${ref + 1}`, `${ref + 60}-${ref + 60}`, `${ref - 600}-${ref - 600}`]) assert.equal(await svc.image(id), null, id);
  assert.equal(s.asked.length, 0);
});

test('Radar: Ausfall wird gemeldet, letzter Stand bleibt, danach Erholung', async () => {
  const { s, svc } = setup();
  s.down = true;
  await assert.rejects(svc.get(), RadarUnavailableError);
  s.down = false;
  s.now += 2 * MIN;
  const ok = await svc.get();
  assert.equal(ok.error, null);
  s.down = true;
  s.now += 5 * MIN;
  const bad = await svc.get();
  assert.deepEqual([bad.reference, bad.error], [ok.reference, 'DWD-Radar nicht erreichbar']);
  await assert.rejects(svc.image(bad.frames[0].id), RadarUnavailableError);
  s.down = false;
  s.now += 2 * MIN;
  assert.equal((await svc.get()).error, null);
  // DWD antwortet, liefert aber nichts Neues mehr
  s.delay = 10_000;
  s.now += 45 * MIN;
  assert.equal((await svc.get()).error, 'DWD-Radar nicht erreichbar');
});
