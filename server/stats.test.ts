import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dayKey, dayStart, StatsStore } from './stats.js';

const D1 = Date.parse('2026-12-01T10:00:00+01:00');
const DAY = 24 * 3600_000;

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'stats-'));
  const clock = { t: D1 };
  const make = () => new StatsStore(dir, () => clock.t);
  return { dir, clock, make, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('Tag wechselt um Mitternacht Europe/Berlin', () => {
  assert.equal(dayKey(Date.parse('2026-12-01T23:30:00+01:00')), '2026-12-01');
  assert.equal(dayKey(Date.parse('2026-12-02T00:30:00+01:00')), '2026-12-02');
});

test('Änderung seit Tagesbeginn, auch nach Neustart', () => {
  const s = setup();
  const a = s.make();
  assert.equal(a.record('cc:open', 10), 0, 'erster Wert: keine Änderung');
  assert.equal(a.record('cc:open', 13), 3);
  assert.equal(a.record('cc:open', 12), 2);
  const b = s.make(); // wie nach Server-Neustart
  assert.equal(b.delta('cc:open'), 2);
  assert.equal(b.record('cc:open', 12), 2);
  s.done();
});

test('Neuer Tag beginnt mit dem zuletzt bekannten Wert, Vortag bleibt erhalten', () => {
  const s = setup();
  const a = s.make();
  a.record('social:tiktok:likes', 100);
  a.record('social:tiktok:likes', 107);
  s.clock.t = Date.parse('2026-12-01T23:50:00+01:00');
  a.record('social:tiktok:likes', 107); // unverändert, aber kurz vor Mitternacht gemessen
  s.clock.t = D1 + DAY;
  assert.equal(a.delta('social:tiktok:likes'), 0, 'neuer Tag ohne Aufzeichnung: 0');
  assert.equal(a.record('social:tiktok:likes', 105), -2, 'negativ möglich');
  const days = a.series(30)['social:tiktok:likes'].days;
  assert.deepEqual(days.map((d) => [d.date, d.start, d.end, d.min, d.max, d.delta]), [
    ['2026-12-01', 100, 107, 100, 107, 7],
    ['2026-12-02', 107, 105, 105, 107, -2],
  ]);
  s.done();
});

test('Nach einer Pause zählt nicht der Zuwachs mehrerer Tage als „heute“', () => {
  const s = setup();
  s.make().record('social:tiktok:likes', 2040);
  s.clock.t = D1 + 6 * DAY;
  const a = s.make();
  assert.equal(a.record('social:tiktok:likes', 2235), 0, 'erste Messung nach der Pause ist der Tagesanfang');
  s.clock.t += 3600_000;
  assert.equal(a.record('social:tiktok:likes', 2240), 5);
  assert.deepEqual(a.series(1)['social:tiktok:likes'].days[0], { date: '2026-12-07', start: 2235, end: 2240, min: 2235, max: 2240, delta: 5 });
  s.done();
});

test('Server über Mitternacht aus: die nähere Messung ist der Tagesanfang', () => {
  for (const [last, first, delta] of [
    ['2026-12-01T23:50:00+01:00', '2026-12-02T00:05:00+01:00', 3], // normaler Betrieb
    ['2026-12-01T20:00:00+01:00', '2026-12-02T09:00:00+01:00', 3], // abends aus, morgens an
    ['2026-12-01T10:00:00+01:00', '2026-12-02T00:10:00+01:00', 0], // erst kurz nach Mitternacht an
  ] as const) {
    const s = setup();
    s.clock.t = Date.parse(last);
    s.make().record('cc:open', 10);
    s.clock.t = Date.parse(first);
    assert.equal(s.make().record('cc:open', 13), delta, `${last} → ${first}`);
    s.done();
  }
});

test('Tagesbeginn in Berlin, auch bei Zeitumstellung', () => {
  for (const [at, start] of [
    ['2026-12-31T00:10:00+01:00', '2026-12-31T00:00:00+01:00'],
    ['2026-07-01T23:59:00+02:00', '2026-07-01T00:00:00+02:00'],
    ['2026-03-29T12:00:00+02:00', '2026-03-29T00:00:00+01:00'],
    ['2026-10-25T12:00:00+01:00', '2026-10-25T00:00:00+02:00'],
  ]) assert.equal(dayStart(Date.parse(at)), Date.parse(start), at);
});

test('Gescheitertes Speichern wird beim nächsten Wert nachgeholt', () => {
  const s = setup();
  const a = s.make();
  mkdirSync(join(s.dir, 'state.json')); // Umbenennen schlägt fehl
  a.record('cc:open', 10);
  rmdirSync(join(s.dir, 'state.json'));
  a.record('cc:open', 10); // unverändert
  assert.equal(JSON.parse(readFileSync(join(s.dir, 'state.json'), 'utf8')).metrics['cc:open'].value, 10);
  s.done();
});

test('Höchst- und Tiefststand gelten über den gewählten Zeitraum hinaus', () => {
  const s = setup();
  const a = s.make();
  a.record('cc:open', 40);
  a.record('cc:open', 55);
  s.clock.t = D1 + DAY;
  a.record('cc:open', 30);
  s.clock.t = D1 + 5 * DAY;
  a.record('cc:open', 31);
  const m = a.series(1)['cc:open'];
  assert.deepEqual(m.days.map((d) => d.date), ['2026-12-06']);
  assert.equal(m.since, '2026-12-01');
  assert.deepEqual(m.high, { value: 55, date: '2026-12-01' }, 'erster Tag mit dem Höchststand');
  assert.deepEqual(m.low, { value: 30, date: '2026-12-02' });
  s.done();
});

test('Ereignisprotokoll enthält nur Änderungen, CSV hat Kopfzeile', () => {
  const s = setup();
  const a = s.make();
  a.record('cc:open', 5);
  a.record('cc:open', 5);
  a.record('cc:open', 6);
  const lines = readFileSync(join(s.dir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.id, l.v]), [['cc:open', 5], ['cc:open', 6]]);
  const csv = a.csv(30).split('\n');
  assert.equal(csv[0], 'Datum;Kennzahl;Start;Ende;Änderung;Minimum;Maximum');
  assert.equal(csv[1], '2026-12-01;cc:open;5;6;1;5;6');
  s.done();
});

test('Defekte state.json: neu beginnen statt abstürzen', () => {
  const s = setup();
  s.make().record('cc:open', 1);
  writeFileSync(join(s.dir, 'state.json'), '{kaputt');
  const warn: string[] = [];
  const b = new StatsStore(s.dir, () => s.clock.t, (m) => warn.push(m));
  assert.equal(b.delta('cc:open'), 0);
  assert.equal(b.record('cc:open', 4), 0);
  assert.equal(warn.length, 1);
  s.done();
});
