import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Follower } from './follow.js';

const start = { x: 0, y: 0, scale: 1000 };

test('Folgen: gleitet ohne Sprung zum bewegten Ziel und bleibt dann dran', () => {
  const f = new Follower();
  let v = start;
  let biggest = 0;
  let last = Infinity;
  let moving = true;
  let t = 0;
  for (; moving && t < 5000; t += 16) {
    const target = { x: 0.5 + t * 1e-6, y: 0.2 };
    const s = f.step(v, target, t, false);
    biggest = Math.max(biggest, Math.hypot(s.view.x - v.x, s.view.y - v.y) * v.scale);
    const left = Math.hypot(s.view.x - target.x, s.view.y - target.y);
    assert.ok(left <= last + 1e-9, 'kommt stetig näher');
    [v, moving, last] = [s.view, s.moving, left];
  }
  assert.ok(t > 800 && t < 1100, `${t}`);
  assert.ok(biggest < 40, `größter Schritt ${biggest}`);
  assert.equal(v.y, 0.2);
  const next = f.step(v, { x: v.x + 0.002, y: 0.2 }, t, false);
  assert.deepEqual([next.view.x, next.moving], [v.x + 0.002, false]);
});

test('Folgen: winzige Bewegung lässt die Karte stehen, reduzierte Bewegung springt', () => {
  const f = new Follower();
  assert.equal(f.step(start, { x: 0.0001, y: 0 }, 0, false).view, start);
  assert.deepEqual(f.step(start, { x: 0.9, y: 0.1 }, 0, true), { view: { x: 0.9, y: 0.1, scale: 1000 }, moving: false });
});
