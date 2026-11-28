/**
 * Kölner Anlässe für die 3D-Welt – aus dem Datum berechnet (Ortszeit des Browsers).
 *
 *  weihnachtsmarkt  Montag nach Totensonntag bis 23. Dezember: Lichterketten
 *  silvester        31.12. 18 Uhr bis 1.1. 2 Uhr: Feuerwerk, Höhepunkt um Mitternacht
 *  karneval         11.11. ab 11:11 und Weiberfastnacht 11:11 bis Veilchendienstag: Konfetti
 *  lichter          Kölner Lichter (2. Samstag im Juli) 21:30–24 Uhr: Feuerwerk über dem Rhein
 *
 * Zum Testen: ?event=weihnachtsmarkt | silvester | karneval | lichter | aus
 */

export type CityEvent = 'weihnachtsmarkt' | 'silvester' | 'karneval' | 'lichter';

export interface EventState {
  kind: CityEvent | null;
  /** Feuerwerk: Raketen pro Sekunde (0 = keins). */
  fireworks: number;
  /** Konfettidichte 0–1. */
  confetti: number;
  /** Lichterketten 0–1. */
  garlands: number;
}

const DAY = 86_400_000;
const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

/** Ostersonntag (gregorianisch, anonymer Algorithmus). */
export function easter(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

/** Erster Advent: vierter Sonntag vor Weihnachten. */
export function firstAdvent(year: number): Date {
  const xmas = new Date(year, 11, 25);
  const back = xmas.getDay() === 0 ? 7 : xmas.getDay();
  return new Date(year, 11, 25 - back - 21);
}

function override(): CityEvent | 'aus' | null {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get('event');
  return v === 'weihnachtsmarkt' || v === 'silvester' || v === 'karneval' || v === 'lichter' || v === 'aus' ? v : null;
}

const NONE: EventState = { kind: null, fireworks: 0, confetti: 0, garlands: 0 };

export function eventAt(now: number): EventState {
  const forced = override();
  if (forced === 'aus') return NONE;
  if (forced) return stateFor(forced, now, true);
  const kind = activeEvent(now);
  return kind ? stateFor(kind, now, false) : NONE;
}

export function activeEvent(now: number): CityEvent | null {
  const d = new Date(now);
  const y = d.getFullYear();

  // Silvester (über den Jahreswechsel)
  if (now >= at(y, 12, 31, 18) || now < at(y, 1, 1, 2)) return 'silvester';

  // Kölner Lichter: zweiter Samstag im Juli
  const firstJuly = new Date(y, 6, 1);
  const sat = 1 + ((6 - firstJuly.getDay() + 7) % 7) + 7;
  if (now >= at(y, 7, sat, 21, 30) && now < at(y, 7, sat + 1)) return 'lichter';

  // Karneval: 11.11. und Straßenkarneval
  if (now >= at(y, 11, 11, 11, 11) && now < at(y, 11, 12)) return 'karneval';
  const ash = easter(y).getTime() - 46 * DAY; // Aschermittwoch 0 Uhr
  if (now >= ash - 6 * DAY + (11 * 60 + 11) * 60_000 && now < ash) return 'karneval';

  // Weihnachtsmärkte: Montag nach Totensonntag bis 23.12.
  const start = firstAdvent(y).getTime() - 6 * DAY;
  if (now >= start && now < at(y, 12, 24)) return 'weihnachtsmarkt';
  return null;
}

function stateFor(kind: CityEvent, now: number, forced: boolean): EventState {
  const d = new Date(now);
  switch (kind) {
    case 'weihnachtsmarkt':
      return { kind, fireworks: 0, confetti: 0, garlands: 1 };
    case 'karneval':
      return { kind, fireworks: 0, confetti: 0.7, garlands: 0 };
    case 'silvester': {
      if (forced) return { kind, fireworks: 1.6, confetti: 0, garlands: 0 };
      // Minuten relativ zu Mitternacht
      const midnight = d.getHours() >= 12 ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() : new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const min = (now - midnight) / 60_000;
      const rate = min < -5 ? 0.06 + Math.max(0, 1 + min / 60) * 0.25 : min < 25 ? 1.8 : Math.max(0.05, 0.6 - (min - 25) / 120);
      return { kind, fireworks: rate, confetti: 0, garlands: 0 };
    }
    case 'lichter': {
      if (forced) return { kind, fireworks: 1.1, confetti: 0, garlands: 0 };
      const h = d.getHours() + d.getMinutes() / 60;
      return { kind, fireworks: h >= 22.5 && h < 23.25 ? 1.2 : 0.15, confetti: 0, garlands: 0 };
    }
  }
}
