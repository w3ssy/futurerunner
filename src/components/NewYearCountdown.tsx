import type { NewYearState } from '../newYear';

const two = (n: number) => String(n).padStart(2, '0');

/** Zeile unter der Sekundenskala: Countdown bis Mitternacht bzw. Neujahrsgruß. */
export function NewYearCountdown({ state }: { state: NewYearState }) {
  if (state.kind === 'greeting') {
    return (
      <p className="new-year" data-final role="status">
        Frohes neues Jahr {state.year}
      </p>
    );
  }
  const s = state.seconds;
  return (
    <p className="new-year" role="timer" data-final={s <= 60 || undefined}>
      <span className="new-year-label">{state.year} in</span>{' '}
      <span className="new-year-time">
        {two(Math.floor(s / 3600))}:{two(Math.floor((s % 3600) / 60))}:{two(s % 60)}
      </span>
    </p>
  );
}
