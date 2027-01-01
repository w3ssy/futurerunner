import { test } from 'node:test';
import assert from 'node:assert/strict';
import { altitudeBand, distanceKm, latOf, centreOf, clampView, countryView, inBox, isOverview, MIN_SPAN_KM, minScale, moved, pan, pxPerKm, toScreen, viewAround, visibleBox, worldView, worldY, zoomAt } from './geo.js';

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
  near(zoomAt(v, 0.00001, 600, 350, size).scale, minScale(size), 0.01);
});

test('Karte: Verschieben folgt der Maus und endet am Rand der Welt', () => {
  const v = viewAround(KOELN, 100, size);
  const [x] = toScreen(KOELN, pan(v, 50, 0, size), size);
  near(x, 650, 0.01);
  const west = pan(v, 1e9, 0, size);
  near(toScreen({ lat: 0, lon: -180 }, west, size)[0], 0, 0.01);
});

test('Karte: Die ganze Welt passt ins Bild und steht mittig', () => {
  for (const s of [size, { w: 390, h: 700 }]) {
    const v = worldView(s);
    for (const p of [{ lat: 83, lon: -179 }, { lat: -55, lon: 179 }]) {
      const [x, y] = toScreen(p, v, s);
      assert.ok(x >= 0 && x <= s.w && y >= 0 && y <= s.h);
    }
    const moved = clampView({ ...v, x: 0.1, y: 0.9 }, s);
    near(moved.x, 0.5, 1e-9);
    near(moved.y, v.y, 1e-9);
    assert.ok(isOverview(v));
  }
  assert.ok(!isOverview(viewAround(KOELN, 110, size)));
});

test('Karte: Ausschnitt und Mitte in Grad, ganz Deutschland passt ins Bild', () => {
  const v = viewAround(KOELN, 100, size);
  const [s, w, n, e] = visibleBox(v, size);
  near(distanceKm({ lat: s, lon: 6.9736 }, { lat: n, lon: 6.9736 }), 100, 0.5);
  near(centreOf(v).lat, KOELN.lat, 1e-9);
  near((w + e) / 2, KOELN.lon, 1e-9);
  assert.ok(inBox(DUS, [s, w, n, e]) && !inBox({ lat: 52.52, lon: 13.4 }, [s, w, n, e]));
  for (const sz of [size, { w: 390, h: 700 }]) {
    const de = countryView(sz);
    assert.ok(!isOverview(de), 'zeigt Live-Daten');
    for (const p of [{ lat: 55.05, lon: 8.4 }, { lat: 47.3, lon: 10.2 }, { lat: 51, lon: 5.9 }, { lat: 51.3, lon: 15 }]) assert.ok(inBox(p, visibleBox(de, sz)));
  }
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
