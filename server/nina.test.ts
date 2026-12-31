import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IncompleteError, NinaLoader, parseDetail, parseList, plainText } from './nina.js';

const NOW = Date.parse('2026-12-31T21:00:00Z');
const listed = (id: string, over: Record<string, unknown> = {}) => ({
  id, version: 1, startDate: '2026-12-31T20:00:00+01:00', severity: 'Minor', type: 'Alert', i18nTitle: { de: `Titel ${id}` }, ...over,
});
const area = (lon: number, lat: number) => ({
  features: [{ geometry: { type: 'Polygon', coordinates: [[[lon, lat], [lon + 0.01, lat], [lon + 0.01, lat + 0.01], [lon, lat]]] } }],
});
const detail = (over: Record<string, unknown> = {}) => ({
  status: 'Actual',
  info: [{ language: 'de', description: 'Rauch.<br/>Fenster zu.', instruction: 'Meiden', web: 'https://koeln.test/', parameter: [{ valueName: 'sender_langname', value: 'Stadt Köln' }] }],
  ...over,
});

test('NINA-Liste: Entwarnung, Abgelaufenes und Unbrauchbares entfällt', () => {
  const list = parseList(
    [listed('a'), listed('b', { type: 'Cancel' }), listed('c', { expiresDate: '2026-12-31T20:00:00Z' }), listed('../d'), listed('e', { severity: 'Unknown' }), listed('f', { severity: 'Extreme' }), null],
    'mowas', NOW,
  );
  assert.deepEqual(list.map((w) => [w.id, w.level, w.expires]), [['a', 1, null], ['e', 1, null], ['f', 4, null]]);
  assert.throws(() => parseList({ message: 'umgebaut' }, 'mowas', NOW));
});

test('NINA-Text: reiner Text, Absender, nur echte Webadressen; Tests entfallen', () => {
  assert.equal(plainText('A &amp; B<br/><br/><br/><br/><b>C</b> &#228; &lt;x&gt;', 99), 'A & B\n\nC ä <x>');
  assert.equal(plainText('abcdef', 3), 'abc …');
  assert.equal(plainText('<br/>', 9), null);
  assert.deepEqual(parseDetail(detail()), { sender: 'Stadt Köln', description: 'Rauch.\nFenster zu.', instruction: 'Meiden', web: 'https://koeln.test/' });
  assert.equal(parseDetail({ status: 'Actual', info: [{ web: 'javascript:alert(1)' }] })!.web, null);
  assert.equal(parseDetail(detail({ status: 'Test' })), null);
});

function setup() {
  const calls: string[] = [];
  const files: Record<string, unknown> = {
    'mowas/mapData.json': [listed('koeln'), listed('muenchen')], 'katwarn/mapData.json': [], 'biwapp/mapData.json': [], 'lhp/mapData.json': [], 'police/mapData.json': [],
    'warnings/koeln.geojson': area(6.97, 50.93), 'warnings/koeln.json': detail(),
    'warnings/muenchen.geojson': area(11.5, 48.1), 'warnings/muenchen.json': detail(),
  };
  const fetchImpl = (async (url: string | URL) => {
    const path = String(url).replace('https://nina.test/', '');
    calls.push(path);
    return path in files ? Response.json(files[path]) : new Response('', { status: 500 });
  }) as typeof fetch;
  const nina = new NinaLoader({ url: 'https://nina.test', bbox: [49.5, 4.6, 52.4, 9.4], timeoutMs: 1000, fetchImpl, now: () => NOW });
  return { nina, files, calls };
}

test('NINA: Texte nur für den Kartenausschnitt, Bekanntes wird nicht neu geholt', async () => {
  const { nina, files, calls } = setup();
  const [w, ...rest] = await nina.load();
  assert.equal(rest.length, 0);
  assert.deepEqual([w.id, w.sender, w.areas[0][0].slice(0, 2)], ['koeln', 'Stadt Köln', [50.93, 6.97]]);
  assert.equal(calls.includes('warnings/muenchen.json'), false);

  calls.length = 0;
  await nina.load();
  assert.equal(calls.length, 5, 'nur die Listen');

  calls.length = 0;
  files['mowas/mapData.json'] = [listed('koeln', { version: 2, severity: 'Severe' })];
  assert.equal((await nina.load())[0].level, 3);
  assert.deepEqual(calls.slice(5), ['warnings/koeln.geojson', 'warnings/koeln.json']);

  files['mowas/mapData.json'] = [listed('koeln', { type: 'Cancel' })];
  assert.deepEqual(await nina.load(), []);
});

test('NINA: Teilausfall behält Bekanntes und meldet sich als unvollständig', async () => {
  const { nina, files } = setup();
  await nina.load();
  const partial = async () => {
    const err = await nina.load().then(() => null, (e: unknown) => e);
    assert.ok(err instanceof IncompleteError);
    return err.items;
  };
  // Neue Fassung ohne abrufbaren Text: alte bleibt; ganz neue Warnung fehlt
  files['mowas/mapData.json'] = [listed('koeln', { version: 2 }), listed('neu')];
  delete files['warnings/koeln.json'];
  assert.deepEqual((await partial()).map((w) => w.id), ['koeln']);
  // Liste eines Absenders fällt aus
  delete files['mowas/mapData.json'];
  assert.deepEqual((await partial()).map((w) => w.id), ['koeln']);
  // Alles fällt aus: gewöhnlicher Fehler
  for (const k of Object.keys(files)) delete files[k];
  await assert.rejects(nina.load(), (e) => !(e instanceof IncompleteError));
});
