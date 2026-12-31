import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HazardsPayload, WeatherWarning } from '../../shared/types.js';
import { parseLayers, warningsAt } from './layers.js';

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
    quakes: none,
    radiation: none,
  };
  assert.deepEqual(warningsAt(h, { lat: 50.94, lon: 6.97 }).map((w) => w.id), ['sturm', 'frost']);
  assert.deepEqual(warningsAt(h, { lat: 53, lon: 7 }), []);
  assert.deepEqual(warningsAt(null, { lat: 50, lon: 7 }), []);
});
