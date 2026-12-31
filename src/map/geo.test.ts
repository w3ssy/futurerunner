import { test } from 'node:test';
import assert from 'node:assert/strict';
import { altitudeBand, distanceKm, latOf, MAX_SPAN_KM, MIN_SPAN_KM, moved, pan, pxPerKm, toScreen, viewAround, worldY, zoomAt } from './geo.js';

const KOELN = { lat: 50.9375, lon: 6.9736 };
const DUS = { lat: 51.2895, lon: 6.7668 };
const size = { w: 1200, h: 700 };
const near = (a: number, b: number, tol: number) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

test('Karte: Mercator hin und zurück, Mitte und Maßstab', () => {
  near(latOf(worldY(50.9375)), 50.9375, 1e-9);
  const v = viewAround(KOELN, 100, size);
  assert.deepEqual(toScreen(KOELN, v, size), [600, 350]);
  near(pxPerKm(v), 7, 0.001);
  const [x, y] = toScreen(DUS, v, size);
  assert.ok(x < 600 && y < 350, 'Düsseldorf liegt nordwestlich');
  near(Math.hypot(x - 600, y - 350) / 7, distanceKm(KOELN, DUS), 0.5);
});

test('Karte: Zoom hält den Punkt unter dem Zeiger und die Grenzen ein', () => {
  const v = viewAround(KOELN, 100, size);
  const [px, py] = toScreen(DUS, v, size);
  const [qx, qy] = toScreen(DUS, zoomAt(v, 1.7, px, py, size), size);
  near(qx, px, 0.01);
  near(qy, py, 0.01);
  near(700 / pxPerKm(zoomAt(v, 1000, 600, 350, size)), MIN_SPAN_KM, 0.01);
  near(700 / pxPerKm(zoomAt(v, 0.001, 600, 350, size)), MAX_SPAN_KM, 0.01);
});

test('Karte: Verschieben folgt der Maus und endet am Kartenrand', () => {
  const v = viewAround(KOELN, 100, size);
  const [x] = toScreen(KOELN, pan(v, 50, 0, KOELN, 150), size);
  near(x, 650, 0.01);
  const far = pan(v, 1e6, 0, KOELN, 150);
  near(distanceKm(KOELN, { lat: latOf(far.y), lon: far.x * 360 - 180 }), 150, 1);
});

test('Karte: Flugzeuge werden höchstens 60 s fortgeschrieben', () => {
  const at = '2026-12-31T20:00:00Z';
  const t = Date.parse(at);
  const a = { ...KOELN, speedMs: 250, trackDeg: 90, at };
  near(distanceKm(KOELN, moved(a, t + 10_000)), 2.5, 0.02);
  near(distanceKm(KOELN, moved(a, t + 600_000)), 15, 0.1);
  assert.deepEqual(moved(a, t - 5000), KOELN);
  assert.deepEqual([500, 3000, 11_000].map(altitudeBand), ['low', 'mid', 'high']);
});
