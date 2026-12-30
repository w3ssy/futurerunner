import { berlinToday } from './format';

/**
 * Jahreswechsel in Europe/Berlin: am 31.12. ganztägig Countdown bis Mitternacht, danach bis
 * 2 Uhr der Neujahrsgruß (wie das Silvesterfeuerwerk in world/calendar.ts).
 * Zum Testen zeigt ?event=silvester den Countdown an jedem Tag, ?event=aus schaltet ihn ab.
 */
export type NewYearState = { kind: 'countdown'; year: number; seconds: number } | { kind: 'greeting'; year: number };

const GREETING_MS = 2 * 3_600_000;

/** 1. Januar 0 Uhr in Berlin; im Januar gilt immer Winterzeit (UTC+1). */
const newYearAt = (year: number) => Date.UTC(year, 0, 1) - 3_600_000;

export function newYearState(now: number, search = window.location.search): NewYearState | null {
  const event = new URLSearchParams(search).get('event');
  if (event !== null && event !== 'silvester') return null;

  const today = berlinToday(now);
  const year = Number(today.slice(0, 4));
  if (now - newYearAt(year) < GREETING_MS) return { kind: 'greeting', year };
  if (event === 'silvester' || today.endsWith('-12-31')) {
    return { kind: 'countdown', year: year + 1, seconds: Math.ceil((newYearAt(year + 1) - now) / 1000) };
  }
  return null;
}
