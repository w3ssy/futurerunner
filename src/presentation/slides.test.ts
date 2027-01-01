import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EVENT_MS, report, SLIDES, startShow, step, tick, togglePause, visibleSlide, type MapEvent, type Show, type SlideId } from './slides';

const all = () => true;
const only = (...ids: SlideId[]) => (id: SlideId) => ids.includes(id);
const event = (key: string): MapEvent => ({ key, id: key, title: key });

test('läuft in Reihenfolge durch und beginnt von vorn', () => {
  let s = startShow(0);
  let now = 0;
  const seen: SlideId[] = [];
  for (const { ms } of SLIDES) {
    seen.push(s.slide);
    assert.equal(tick(s, now + ms - 1, all), s);
    now += ms;
    s = tick(s, now, all);
  }
  assert.deepEqual(seen, SLIDES.map((x) => x.id));
  assert.equal(s.slide, 'home');
});

test('überspringt Folien ohne Daten, auch rückwärts und mitten in der Folie', () => {
  const s = startShow(0);
  assert.equal(step(s, 1, 0, only('home', 'social')).slide, 'social');
  assert.equal(step(s, -1, 0, only('home', 'country', 'control')).slide, 'control');
  const social: Show = { ...s, slide: 'social' };
  assert.equal(tick(social, 1, only('home', 'country')).slide, 'home');
});

test('ohne andere Folien bleibt die Karte stehen', () => {
  const s = tick(startShow(0), 45_000, only('home'));
  assert.equal(s.slide, 'home');
  assert.equal(s.since, 45_000);
  assert.equal(step({ ...s, slide: 'news' }, 1, 0, () => false).slide, 'home');
});

test('Pause hält die Restzeit an, Blättern geht trotzdem', () => {
  let s = togglePause(startShow(0), 40_000);
  assert.equal(tick(s, 500_000, all), s);
  assert.equal(step(s, 1, 500_000, all).slide, 'country');
  s = togglePause(s, 500_000);
  assert.equal(tick(s, 504_999, all).slide, 'home');
  assert.equal(tick(s, 505_000, all).slide, 'country');
});

test('Pause nach dem Blättern beginnt die Folie mit voller Dauer', () => {
  let s = togglePause(startShow(0), 1_000);
  s = togglePause(step(s, 1, 10_000, all), 60_000);
  assert.equal(tick(s, 79_999, all).slide, 'country');
  assert.equal(tick(s, 80_000, all).slide, 'city');
});

test('Ereignis springt einmal zur Karte und kehrt zur unterbrochenen Folie zurück', () => {
  let s: Show = { ...startShow(0), slide: 'news' };
  s = report(s, [event('a')], 5_000);
  assert.equal(visibleSlide(s), 'home');
  s = report(s, [event('a')], 20_000);
  assert.equal(s.queue.length, 0);
  s = tick(s, 5_000 + EVENT_MS, all);
  assert.equal(s.event, null);
  assert.equal(visibleSlide(s), 'news');
  assert.equal(report(s, [event('a')], 70_000).event, null);
});

test('nach einer erneuten Anmeldung springt dasselbe Ereignis nicht noch einmal', () => {
  const before = report(startShow(0), [event('a')], 0);
  assert.equal(report(startShow(1_000, before.known), [event('a')], 1_000).event, null);
});

test('mehrere Ereignisse laufen nacheinander', () => {
  let s = report(startShow(0), [event('a'), event('b')], 0);
  assert.equal(s.event?.key, 'a');
  s = tick(s, EVENT_MS, all);
  assert.equal(s.event?.key, 'b');
  assert.equal(step(s, 1, EVENT_MS, all).event, null);
});

test('angehalten wartet ein Ereignis bis zum Fortsetzen', () => {
  let s = togglePause({ ...startShow(0), slide: 'city' }, 1_000);
  s = report(s, [event('a')], 2_000);
  assert.equal(visibleSlide(s), 'city');
  assert.equal(togglePause(s, 3_000).event?.key, 'a');
});

test('kurz verschwundenes Ereignis springt nicht erneut, nach langer Zeit schon', () => {
  let s = tick(report(startShow(0), [event('a')], 0), EVENT_MS, all);
  s = report(s, [event('a')], 10 * 60_000);
  assert.equal(s.event, null);
  s = report(s, [event('a')], 41 * 60_000);
  assert.equal(s.event?.key, 'a');
});
