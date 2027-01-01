import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blur, paintRain, RAIN_SCALE, rainColor, rainLevel } from './rainPaint.js';

test('Regenfarben: Stufen des DWD werden erkannt, Grau und Rand sind keine Daten', () => {
  assert.deepEqual([rainLevel(255, 255, 255, 0), rainLevel(51, 255, 255, 255), rainLevel(0, 0, 254, 255)], [0, 1, 15]);
  assert.deepEqual([rainLevel(126, 126, 126, 77), rainLevel(252, 0, 255, 223)], [-1, -1]);
  assert.equal(RAIN_SCALE.length, 15);
});

test('Regenfarben: Deckkraft wächst mit der Stärke', () => {
  const alpha = Array.from({ length: 31 }, (_, i) => rainColor(i / 2)[3]);
  assert.equal(alpha[0], 0);
  assert.ok(alpha.every((a, i) => !i || a >= alpha[i - 1]));
});

test('Regenfarben: Glättung erhält Flächen und die Gesamtmenge', () => {
  assert.ok(blur(new Float32Array(20 * 12).fill(3), 20, 12, 2, 2).every((v) => Math.abs(v - 3) < 1e-4));
  const dot = new Float32Array(21 * 15);
  dot[7 * 21 + 10] = 1;
  const out = blur(dot, 21, 15, 2, 2);
  assert.ok(Math.abs(out.reduce((a, b) => a + b) - 1) < 1e-4);
  assert.equal(out.indexOf(Math.max(...out)), 7 * 21 + 10, 'bleibt an Ort und Stelle');
});

test('Regenfarben: Trockenes bleibt durchsichtig, Regen deckt, Lücken sind grau', () => {
  const w = 30;
  const px = new Uint8ClampedArray(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 20; x < w; x++) px.set([1, 153, 52, 255], (y * w + x) * 4);
  px.set([126, 126, 126, 77], 0);
  const abroad = px.slice();
  paintRain(px, w, w);
  const at = (x: number, y: number) => [...px.slice((y * w + x) * 4, (y * w + x) * 4 + 4)];
  assert.equal(at(8, 15)[3], 0);
  assert.ok(at(27, 15)[3] > 120);
  assert.ok(at(19, 15)[3] > 0 && at(19, 15)[3] < at(27, 15)[3], 'weicher Rand');
  assert.deepEqual(at(0, 0).slice(0, 3), [126, 126, 126]);
  paintRain(abroad, w, w, new Uint8Array(w * w));
  assert.equal(abroad[3], 0, 'wo keine Daten zu erwarten sind, bleibt es frei');
});
