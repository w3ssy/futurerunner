import type { StatsDayPoint, StatsMetric } from '../shared/types';

/** Rechnen mit Kalendertagen (YYYY-MM-DD) und Aufbereitung des Verlaufs für das Diagramm. */

const DAY = 86_400_000;
const toMs = (date: string) => Date.parse(`${date}T12:00:00Z`);
export const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / DAY);
export const addDays = (date: string, n: number) => new Date(toMs(date) + n * DAY).toISOString().slice(0, 10);

export interface HistoryView {
  /** Erster und letzter Tag der Zeitachse. */
  from: string;
  to: string;
  days: StatsDayPoint[];
  /** Stand vor dem ersten gezeigten Tag; null, wenn die Aufzeichnung erst danach beginnt. */
  before: { date: string; value: number } | null;
  /** Änderung seit `since`; ohne Aufzeichnung im Zeitraum null. */
  change: { value: number; since: string; perDay: number | null } | null;
}

/** Ausschnitt der letzten `range` Kalendertage bis heute. Tage ohne Aufzeichnung bleiben Lücken. */
export function historyView(metric: StatsMetric, range: number, today: string): HistoryView {
  const from = addDays(today, 1 - range);
  const days = metric.days.filter((d) => d.date >= from && d.date <= today);
  const prev = metric.days.filter((d) => d.date < from).at(-1);
  const before = prev ? { date: prev.date, value: prev.end } : null;
  if (!days.length) return { from, to: today, days, before, change: null };

  const last = days[days.length - 1];
  const since = before?.date ?? days[0].date;
  const value = last.end - (before?.value ?? days[0].start);
  const span = daysBetween(since, last.date);
  return { from, to: today, days, before, change: { value, since, perDay: span > 0 ? value / span : null } };
}

/** Glatte, ganzzahlige Achsenwerte, die [min, max] einschließen. */
export function niceTicks(min: number, max: number, target = 4): number[] {
  if (min === max) {
    min = Math.max(0, min - 1);
    max += 1;
  }
  const raw = (max - min) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, ([1, 2, 5, 10].find((f) => f * mag >= raw) ?? 10) * mag);
  const ticks: number[] = [];
  for (let v = Math.floor(min / step) * step; ; v += step) {
    ticks.push(v);
    if (v >= max) return ticks;
  }
}
