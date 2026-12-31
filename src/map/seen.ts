import type { CivilWarning, WeatherWarning } from '../../shared/types';

/** Schon gesehene Warnungen für Köln je Quelle; null = Quelle hat in diesem Browser noch nie geantwortet. */
export interface Seen {
  dwd: string[] | null;
  nina: string[] | null;
}
type Feed = keyof Seen;

/** Ohne Zeiten: Der DWD verlängert und verschiebt laufend, neu ist nur eine andere Art oder Stufe. */
export const weatherKey = (w: WeatherWarning) => `${w.event}|${w.level}`;
export const civilKey = (w: CivilWarning) => `${w.id}|${w.level}`;

export function parseSeen(stored: string | null): Seen {
  let v: Partial<Record<Feed, unknown>> = {};
  try {
    v = (JSON.parse(stored ?? 'null') as typeof v | null) ?? {};
  } catch {
    /* beschädigt: von vorn */
  }
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((k): k is string => typeof k === 'string') : null);
  return { dwd: list(v.dwd), nina: list(v.nina) };
}

/**
 * Neuer Datenstand; null = Quelle gestört, dann bleibt alles, wie es war.
 * Was beim allerersten Mal schon gilt, ist nicht neu. Beendete Warnungen werden vergessen,
 * damit sie beim nächsten Mal wieder auffallen.
 */
export function updateSeen(seen: Seen, present: Seen): Seen {
  const next = (f: Feed) => {
    const [old, now] = [seen[f], present[f]];
    return now && old ? old.filter((k) => now.includes(k)) : old ?? now;
  };
  return { dwd: next('dwd'), nina: next('nina') };
}

export const markSeen = (seen: Seen, shown: { dwd: string[]; nina: string[] }): Seen => {
  const add = (f: Feed) => seen[f] && [...new Set([...seen[f], ...shown[f]])];
  return { dwd: add('dwd'), nina: add('nina') };
};

export const isNew = (seen: Seen, feed: Feed, key: string) => seen[feed] !== null && !seen[feed].includes(key);
