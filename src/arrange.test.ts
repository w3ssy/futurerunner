import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COLS, ROWS, cookieFor, decode, describe, encode, hasOverlap, moveTo, place, readCookie, snap, type Rects } from './arrange';
import type { PanelId } from './panels';

const area = { w: 1200, h: 800 };
const gap = 8;
/** Entspricht der Standard-Anordnung. */
const base: Rects = {
  clock: { x: 0, y: 0, w: 300, h: 120 },
  weather: { x: 0, y: 128, w: 300, h: 160 },
  rhine: { x: 0, y: 296, w: 300, h: 100 },
  map: { x: 308, y: 0, w: 280, h: 220 },
  ticker: { x: 0, y: 556, w: 596, h: 36 },
  forecast: { x: 0, y: 600, w: 596, h: 200 },
  control: { x: 604, y: 600, w: 596, h: 200 },
};
const sizes = (r: Rects, change: Partial<Record<PanelId, number>> = {}) =>
  Object.fromEntries(Object.entries(r).map(([id, v]) => [id, { w: v.w, h: change[id as PanelId] ?? v.h }]));

test('Anordnung übersteht Ableiten, Cookie und Ausrechnen', () => {
  const plan = readCookie(`a=1; ${cookieFor(describe(base, area, gap), false).split(';')[0]}; b=2`)!;
  const again = place(plan, sizes(base), area, gap);
  for (const id of Object.keys(base) as PanelId[]) {
    for (const k of ['x', 'y', 'w', 'h'] as const) assert.ok(Math.abs(again[id]![k] - base[id]![k]) < 0.5, `${id}.${k}: ${again[id]![k]}`);
  }
});

test('Stapel rücken beim Einklappen nach, oben wie unten', () => {
  const plan = describe(base, area, gap);
  assert.equal(plan.weather!.on, 'clock');
  assert.equal(plan.ticker!.on, 'forecast');
  const r = place(plan, sizes(base, { clock: 34, forecast: 34 }), area, gap);
  assert.equal(r.weather!.y, 42);
  assert.equal(r.rhine!.y, 210);
  assert.equal(r.forecast!.y, 766);
  assert.equal(r.ticker!.y, 722);
});

test('Kleineres Fenster: nichts überdeckt sich oder ragt hinaus', () => {
  const small = { w: 900, h: 700 };
  const r = place(describe(base, area, gap), { ...sizes(base), clock: { w: 300, h: 120 }, forecast: { w: 446, h: 200 }, ticker: { w: 446, h: 36 }, control: { w: 446, h: 200 } }, small, gap);
  assert.equal(hasOverlap(r), false);
  for (const v of Object.values(r)) assert.ok(v.x >= 0 && v.y >= 0 && v.x + v.w <= small.w + 1 && v.y + v.h <= small.h + 1);
});

test('Einrasten: Nachbarkante vor Raster, nie außerhalb', () => {
  const r = { x: 0, y: 0, w: 280, h: 220 };
  assert.deepEqual(snap({ ...r, x: 318, y: 6 }, [base.clock!], area, gap), { ...r, x: 308, y: 0 });
  const free = snap({ ...r, x: 713, y: 333 }, [], area, gap);
  assert.equal(free.x % (area.w / COLS), 0);
  assert.equal(free.y % (area.h / ROWS), 0);
  assert.deepEqual(snap({ ...r, x: 5000, y: -900 }, [], area, gap), { ...r, x: 920, y: 0 });
});

test('Verdeckte Felder weichen aus, die übrigen bleiben stehen', () => {
  const r = moveTo(base, 'map', { ...base.map!, x: 0, y: 0 }, area, gap)!;
  assert.deepEqual(r.map, { ...base.map!, x: 0, y: 0 });
  assert.equal(hasOverlap(r), false);
  for (const id of ['rhine', 'ticker', 'forecast', 'control'] as const) assert.deepEqual(r[id], base[id]);
});

test('Tausch: Control Center auf die Vorschau gezogen', () => {
  const r = moveTo(base, 'control', { ...base.control!, x: 0 }, area, gap)!;
  assert.deepEqual(r.forecast, { ...base.forecast!, x: 604 });
  assert.deepEqual(r.ticker, base.ticker);
});

test('Kein Platz zum Ausweichen: Zug wird abgelehnt', () => {
  const tight: Rects = { clock: { x: 0, y: 0, w: 100, h: 60 }, control: { x: 0, y: 60, w: 100, h: 40 } };
  assert.equal(moveTo(tight, 'clock', { x: 0, y: 20, w: 100, h: 60 }, { w: 100, h: 100 }, 0), null);
});

test('Fehlende Felder behalten ihren Platz, unbekannte finden einen', () => {
  const plan = describe(base, area, gap);
  const { rhine: _, ...without } = base;
  assert.deepEqual(describe(without, area, gap, plan).rhine, plan.rhine);
  const { map: __, ...noMap } = plan;
  const r = place(noMap, sizes(base), area, gap);
  assert.ok(r.map);
  assert.equal(hasOverlap(r), false);
});

test('Cookie: kaputte Einträge werden übergangen, Kreise blockieren nicht', () => {
  assert.equal(decode(''), null);
  assert.equal(decode('<script>.1.2.3.t~clock.99999.0.5.t~map.0.0.0.t~rhine.1.x.3.t'), null);
  const ring = decode('clock.0.0.2500.t.weather~weather.0.0.2500.t.clock~quatsch')!;
  assert.deepEqual(Object.keys(ring), ['clock', 'weather']);
  assert.equal(hasOverlap(place(ring, sizes({ clock: base.clock, weather: base.weather }), area, gap)), false);
  assert.ok(encode(describe(base, area, gap)).length < 300);
  assert.match(cookieFor(null, true), /^fr-layout=; Max-Age=0; .*Secure$/);
});
