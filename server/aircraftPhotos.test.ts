import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AircraftPhotoService, AircraftPhotoUnavailableError, confirms, parsePhoto } from './aircraftPhotos.js';

const entry = { image: 'https://airport-data.com/images/t/1.jpg', link: 'https://airport-data.com/aircraft/photo/1', photographer: 'Erika Muster' };
const opts = { url: 'https://airport-data.com/api/ac_thumb.json', registryUrl: 'https://registry.test/aircraft', cacheTtlMs: 10_000, retryAfterFailureMs: 5000, timeoutMs: 1000 };
const REG = 'D-AIBD';
const known = { response: { aircraft: { registration: REG } } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('Flugzeugfoto: nur vollständige Angaben mit Adressen der Quelle', () => {
  assert.deepEqual(parsePhoto({ data: [entry] }), entry);
  for (const over of [{ image: 'https://evil.test/1.jpg' }, { image: 'https://notairport-data.com/1.jpg' }, { link: 'javascript:alert(1)' }, { link: 'http://airport-data.com/1' }, { photographer: ' ' }]) {
    assert.equal(parsePhoto({ data: [{ ...entry, ...over }] }), null);
  }
  for (const bad of [null, {}, { data: [] }, { data: [null] }]) assert.equal(parsePhoto(bad), null);
});

test('Flugzeugfoto: Bild kommt eingebettet, gemeinsamer Abruf und Cache', async () => {
  let now = 0;
  const urls: string[] = [];
  const fetchImpl = (async (url: string) => {
    urls.push(url);
    if (url.startsWith(opts.registryUrl)) return json(known);
    return url.endsWith('.jpg') ? new Response('abc', { headers: { 'content-type': 'image/jpeg' } }) : json({ data: [entry] });
  }) as unknown as typeof fetch;
  const s = new AircraftPhotoService({ ...opts, fetchImpl, now: () => now });
  const [a, b] = await Promise.all([s.get('3c6444', REG), s.get('3c6444', 'DAIBD')]);
  assert.deepEqual(a, { image: 'data:image/jpeg;base64,YWJj', link: entry.link, photographer: entry.photographer });
  assert.equal(a, b);
  await s.get('3c6444', REG);
  assert.deepEqual(urls, [`${opts.registryUrl}/3c6444`, `${opts.url}?m=3c6444&n=1`, entry.image]);
  now = 10_001;
  await s.get('3c6444', REG);
  assert.equal(urls.length, 6);
});

test('Flugzeugfoto: „kein Foto“ wird gemerkt, Fehler nur kurz', async () => {
  let now = 0;
  let calls = 0;
  let status = 404;
  const fetchImpl = (async () => (calls++, json({}, status))) as unknown as typeof fetch;
  const s = new AircraftPhotoService({ ...opts, fetchImpl, now: () => now });
  assert.equal(await s.get('aaaaaa', REG), null);
  assert.equal(await s.get('aaaaaa', REG), null);
  assert.equal(calls, 1);
  status = 500;
  await assert.rejects(s.get('bbbbbb', REG), AircraftPhotoUnavailableError);
  await assert.rejects(s.get('cccccc', REG), AircraftPhotoUnavailableError);
  assert.equal(calls, 2);
  now = 5000;
  status = 404;
  assert.equal(await s.get('bbbbbb', REG), null);
});

test('Flugzeugfoto: neu vergebene ICAO-Adresse zeigt nicht das Foto des Vorgängers', async () => {
  assert.equal(confirms(known, 'D-AIBD'), true);
  for (const [body, reg] of [[known, 'LX-HMC'], [known, ''], [null, REG], [{ response: 'unknown aircraft' }, REG], [{ response: { aircraft: { registration: '' } } }, '-']] as const) {
    assert.equal(confirms(body, reg), false);
  }
  const urls: string[] = [];
  const fetchImpl = (async (url: string) => (urls.push(url), json(known))) as unknown as typeof fetch;
  assert.equal(await new AircraftPhotoService({ ...opts, fetchImpl }).get('4d0296', 'LX-HMC'), null);
  assert.deepEqual(urls, [`${opts.registryUrl}/4d0296`]);
});
