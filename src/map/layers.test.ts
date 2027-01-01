import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CivilWarning, HazardsPayload, WeatherWarning } from '../../shared/types.js';
import { civilNear, inViewFrom, nearestIn, parseLayers, touches, warningsAt } from './layers.js';

const box = (s: number, w: number, n: number, e: number) => [s, w, s, e, n, e, n, w, s, w];
const warning = (id: string, level: 1 | 2, areas: number[][][]): WeatherWarning => ({ id, event: id, level, onset: '2027-01-01T09:00:00Z', expires: '2027-01-01T14:00:00Z', description: '', areas });
const none = { items: [], fetchedAt: null, error: null };

test('Ebenen: Auswahl wird gelesen, Unbrauchbares ergibt den Standard', () => {
  assert.equal(parseLayers('{"flights":false,"fremd":true}').flights, false);
  assert.equal('fremd' in parseLayers('{"fremd":true}'), false);
  for (const s of [null, 'kaputt', 'null', '{"flights":"ja"}']) assert.equal(parseLayers(s).flights, true);
});

test('Warnungen am Ort: Gebiete, Löcher und Reihenfolge', () => {
  const h: HazardsPayload = {
    warnings: { ...none, items: [warning('frost', 1, [[box(50, 6, 52, 8)]]), warning('sturm', 2, [[box(48, 6, 49, 8)], [box(50, 6, 52, 8)]]), warning('loch', 2, [[box(50, 6, 52, 8), box(50.5, 6.5, 51.5, 7.5)]])] },
    nina: none,
    quakes: none,
    radiation: none,
  };
  assert.deepEqual(warningsAt(h, { lat: 50.94, lon: 6.97 }).map((w) => w.id), ['sturm', 'frost']);
  assert.deepEqual(warningsAt(h, { lat: 53, lon: 7 }), []);
  assert.deepEqual(warningsAt(null, { lat: 50, lon: 7 }), []);
});

test('NINA in der Nähe: erst was am Ort gilt, dann Stufe und Entfernung', () => {
  const civil = (id: string, level: 1 | 3, areas: number[][][]): CivilWarning => ({ id, title: id, level, onset: '', expires: null, sender: '', description: null, instruction: null, web: null, areas });
  const p = { lat: 50.9375, lon: 6.9736 };
  // 0,01° Breite ≈ 1,11 km
  const items = [
    civil('nah', 1, [[box(50.9475, 6.9, 50.96, 7.05)]]),
    civil('gefahr', 3, [[box(50.88, 6.9, 50.8875, 7.05)]]),
    civil('hier', 1, [[box(50.9, 6.9, 51, 7)]]),
    civil('fern', 3, [[box(50, 6, 50.8, 8)]]),
  ];
  const list = civilNear({ warnings: none, nina: { ...none, items }, quakes: none, radiation: none }, p);
  assert.deepEqual(list.map((x) => x.w.id), ['hier', 'gefahr', 'nah']);
  assert.equal(list[0].km, 0);
  assert.ok(Math.abs(list[2].km - 1.11) < 0.02, `${list[2].km}`);
});

test('Ausschnitt: Gebiet berührt, umschließt oder verfehlt ihn', () => {
  const view = [50, 6, 51, 8] as const;
  const at = (...rings: number[][]) => touches({ areas: [rings] }, view);
  assert.ok(at(box(50.4, 6.5, 50.6, 7)), 'ganz im Bild');
  assert.ok(at(box(45, 0, 55, 12)), 'umschließt das Bild');
  assert.ok(at(box(50.4, 0, 50.6, 12)), 'läuft quer durch, ohne Ecke im Bild');
  assert.ok(!at(box(52, 6, 53, 8)));
  assert.ok(!at(box(45, 0, 55, 12), box(49, 5, 52, 9)), 'Bild liegt im Loch');
  // Umgrenzung überlappt, die Fläche nicht
  assert.ok(!at([49, 5, 53, 5, 53, 9, 52.9, 5.1, 49, 5]));
});

test('Ausschnitt: Mitte zuerst, dann Stufe und Entfernung; Gleichartiges abseits nur einmal', () => {
  const list = [
    warning('frost', 1, [[box(50.4, 6.9, 50.6, 7.1)]]),
    warning('frost', 1, [[box(50.3, 6.8, 50.7, 7.2)]]),
    warning('glätte', 1, [[box(50.8, 6.9, 50.9, 7.1)]]),
    warning('glätte', 1, [[box(50.6, 6.9, 50.7, 7.1)]]),
    warning('sturm', 2, [[box(50.9, 7.5, 51, 7.9)]]),
    warning('fern', 2, [[box(53, 9, 54, 10)]]),
  ];
  const out = inViewFrom(list, { lat: 50.5, lon: 7 }, [50, 6, 51, 8], (w) => w.event);
  assert.deepEqual(out.map((x) => [x.w.event, x.more]), [['frost', 0], ['frost', 0], ['sturm', 0], ['glätte', 1]]);
  assert.ok(Math.abs(out[3].km - 11.1) < 0.1, 'die nähere steht da');
});

test('Ausschnitt: nur Sichtbares, das Nächste zur Mitte zuerst', () => {
  const p = (id: string, lat: number, lon: number) => ({ id, lat, lon });
  const out = nearestIn([p('a', 50.9, 7), p('b', 50.6, 7), p('weg', 52, 7)], { lat: 50.5, lon: 7 }, [50, 6, 51, 8]);
  assert.deepEqual(out.map((x) => x.item.id), ['b', 'a']);
});
