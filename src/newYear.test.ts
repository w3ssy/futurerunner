import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newYearState } from './newYear';

const at = (iso: string, search = '') => newYearState(Date.parse(iso), search);

test('Countdown nur am 31.12. (Europe/Berlin)', () => {
  assert.equal(at('2026-12-30T23:59:59+01:00'), null);
  assert.deepEqual(at('2026-12-31T00:00:00+01:00'), { kind: 'countdown', year: 2027, seconds: 86_400 });
  assert.deepEqual(at('2026-12-31T23:59:50.005+01:00'), { kind: 'countdown', year: 2027, seconds: 10 });
  assert.deepEqual(at('2026-12-31T23:59:59.005+01:00'), { kind: 'countdown', year: 2027, seconds: 1 });
});

test('Neujahrsgruß von 0 bis 2 Uhr', () => {
  assert.deepEqual(at('2027-01-01T00:00:00+01:00'), { kind: 'greeting', year: 2027 });
  assert.deepEqual(at('2027-01-01T01:59:59+01:00'), { kind: 'greeting', year: 2027 });
  assert.equal(at('2027-01-01T02:00:00+01:00'), null);
});

test('?event erzwingt bzw. unterdrückt den Countdown', () => {
  assert.equal(at('2026-12-30T00:00:00+01:00', '?event=silvester')?.kind, 'countdown');
  assert.equal(at('2026-12-31T12:00:00+01:00', '?event=aus'), null);
});
