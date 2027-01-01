import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Aircraft } from '../../shared/types.js';
import { LOST_MS, Tracks } from './aircraft.js';
import { distanceKm, viewAround } from './geo.js';

const T0 = Date.parse('2027-01-01T12:00:00Z');
const size = { w: 800, h: 600 };
const plane = (at: number, lat = 51): Aircraft => ({
  id: '3c6444', callsign: 'DLH1', registration: null, type: null, helicopter: false, lat, lon: 7, altM: 9000,
  speedMs: 200, trackDeg: 0, verticalMs: 0, kind: 'civil', operator: null, emergency: null, at: new Date(at).toISOString(),
});

test('Kein Signal: bleibt an der letzten Stelle stehen und verschwindet nach Ablauf', () => {
  const tracks = new Tracks();
  tracks.update([plane(T0)], T0);
  const lostAt = T0 + 10_000;
  const before = tracks.where('3c6444', lostAt)!;
  tracks.update([], lostAt);
  tracks.update([], lostAt + 10_000);
  const end = lostAt + LOST_MS;
  assert.deepEqual(tracks.where('3c6444', end - 1), before);
  const v = viewAround(before, 100, size);
  assert.equal(tracks.hit(400, 300, v, size, end - 1, 18), '3c6444');
  assert.equal(tracks.where('3c6444', end), null);
  assert.equal(tracks.hit(400, 300, v, size, end, 18), null);
});

test('Kein Signal: kehrt es zurück, geht es ohne Sprung weiter', () => {
  const tracks = new Tracks();
  tracks.update([plane(T0)], T0);
  tracks.update([], T0 + 10_000);
  const back = T0 + 20_000;
  const before = tracks.where('3c6444', back)!;
  tracks.update([plane(back, 51.036)], back);
  assert.ok(distanceKm(before, tracks.where('3c6444', back)!) < 0.01);
  assert.equal(tracks.get('3c6444', back + LOST_MS * 2)?.left, Infinity);
});

test('Kein Signal: uralte Positionen verschwinden sofort', () => {
  const tracks = new Tracks();
  tracks.update([plane(T0)], T0);
  tracks.update([], T0 + 10 * 60_000);
  assert.equal(tracks.where('3c6444', T0 + 10 * 60_000), null);
});
