import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { StatsMetric } from '../shared/types';
import { historyView, niceTicks } from './history';

const day = (date: string, start: number, end: number) => ({ date, start, end, min: Math.min(start, end), max: Math.max(start, end), delta: end - start });
const metric = (days: StatsMetric['days']): StatsMetric => ({
  current: days[days.length - 1].end,
  since: days[0].date,
  high: { value: 0, date: days[0].date },
  low: { value: 0, date: days[0].date },
  days,
});

test('Änderung nach einer Aufzeichnungslücke nennt den tatsächlichen Ausgangstag', () => {
  const v = historyView(metric([day('2026-12-01', 37, 37), day('2026-12-30', 37, 8)]), 7, '2026-12-30');
  assert.equal(v.from, '2026-12-24');
  assert.equal(v.days.length, 1);
  assert.deepEqual(v.before, { date: '2026-12-01', value: 37 });
  assert.deepEqual(v.change, { value: -29, since: '2026-12-01', perDay: -1 });
});

test('Erster Tag der Aufzeichnung: Änderung ja, Tagesschnitt nein', () => {
  const v = historyView(metric([day('2026-12-30', 5, 7)]), 30, '2026-12-30');
  assert.deepEqual(v.change, { value: 2, since: '2026-12-30', perDay: null });
});

test('Zeitraum ohne Aufzeichnung', () => {
  const v = historyView(metric([day('2026-10-01', 5, 7)]), 7, '2026-12-30');
  assert.equal(v.days.length, 0);
  assert.equal(v.change, null);
});

test('Achsenwerte sind ganzzahlig und schließen den Bereich ein', () => {
  for (const [a, b] of [[0, 0], [2, 2], [5, 6], [37, 41], [253, 270], [1357, 2235]]) {
    const t = niceTicks(a, b);
    assert.ok(t[0] <= a && t[t.length - 1] >= b && t[0] >= 0, `${a}–${b}: ${t}`);
    assert.ok(t.every(Number.isInteger) && t.length >= 2 && t.length <= 7, `${a}–${b}: ${t}`);
  }
});
