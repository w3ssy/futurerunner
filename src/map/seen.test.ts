import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNew, markSeen, parseSeen, updateSeen } from './seen.js';

test('Neue Warnungen: Bestand beim ersten Mal gilt als gesehen, Späteres ist neu', () => {
  let seen = updateSeen(parseSeen(null), { dwd: ['frost|1'], nina: null });
  assert.equal(isNew(seen, 'dwd', 'frost|1'), false);
  assert.equal(isNew(seen, 'nina', 'a|3'), false, 'Quelle hat noch nie geantwortet');
  seen = updateSeen(seen, { dwd: ['frost|1', 'sturm|2'], nina: [] });
  assert.equal(isNew(seen, 'dwd', 'sturm|2'), true);
  assert.equal(isNew(seen, 'nina', 'a|3'), true);
  seen = markSeen(seen, { dwd: ['frost|1', 'sturm|2'], nina: [] });
  assert.equal(isNew(seen, 'dwd', 'sturm|2'), false);
});

test('Neue Warnungen: Ausfall vergisst nichts, Beendetes fällt beim nächsten Mal wieder auf', () => {
  const seen = { dwd: ['frost|1'], nina: ['a|3'] };
  assert.deepEqual(updateSeen(seen, { dwd: null, nina: null }), seen);
  assert.equal(isNew(updateSeen(seen, { dwd: [], nina: ['a|3'] }), 'dwd', 'frost|1'), true);
});

test('Neue Warnungen: gespeicherter Stand wird gelesen, Beschädigtes ergibt von vorn', () => {
  assert.deepEqual(parseSeen('{"dwd":["x",1],"nina":"y"}'), { dwd: ['x'], nina: null });
  for (const s of [null, 'kaputt', 'null', '5']) assert.deepEqual(parseSeen(s), { dwd: null, nina: null });
});
