/** Alle Anzeigen in Europe/Berlin und deutscher Schreibweise. */
export const TZ = 'Europe/Berlin';

const timeFmt = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const secFmt = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, second: '2-digit' });
const longDateFmt = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
const shortDateNowFmt = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, weekday: 'short', day: '2-digit', month: '2-digit' });
const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const hourFmt = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' });
// Kalenderdaten (YYYY-MM-DD) werden als UTC-Mittag interpretiert, damit kein Tag verrutscht.
const weekdayShort = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'short' });
const weekdayLong = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'long' });
const dayMonth = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit' });
const intFmt = new Intl.NumberFormat('de-DE');
const oneDecimal = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const calendar = (date: string) => new Date(`${date}T12:00:00Z`);

export function clockParts(now: number): { hhmm: string; ss: string } {
  return { hhmm: timeFmt.format(now), ss: secFmt.format(now).padStart(2, '0') };
}

export const formatTime = (iso: string | number) => timeFmt.format(typeof iso === 'number' ? iso : Date.parse(iso));
export const formatLongDate = (now: number) => longDateFmt.format(now);
/** „So 29.11.“ – kurzes Datum für den Kopf der Wetterspalte. */
export const formatShortDate = (now: number) => shortDateNowFmt.format(now).replace('.,', '');
export const berlinToday = (now: number) => ymdFmt.format(now);
export const berlinHour = (now: number) => Number(hourFmt.formatToParts(now).find((p) => p.type === 'hour')?.value ?? 0);

export function dayName(date: string, today: string, long = false): string {
  const diff = Math.round((calendar(date).getTime() - calendar(today).getTime()) / 86_400_000);
  if (diff === 0) return 'Heute';
  if (diff === 1) return 'Morgen';
  return (long ? weekdayLong : weekdayShort).format(calendar(date)).replace('.', '');
}

export const shortDate = (date: string) => dayMonth.format(calendar(date));

/** Temperatur mit echtem Minuszeichen, gerundet. */
export function temp(value: number): string {
  const r = Math.round(value);
  return `${r < 0 ? '−' : ''}${Math.abs(r)}°`;
}

export const cm = (value: number) => `${oneDecimal.format(value)} cm`;
export const count = (value: number) => intFmt.format(value);

export function relativeAge(iso: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'gerade eben';
  if (minutes < 60) return `vor ${minutes} Min.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  return `vor ${days} ${days === 1 ? 'Tag' : 'Tagen'}`;
}

export function compass(deg: number): string {
  const dirs = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
}

// ── Starttermine ─────────────────────────────────────────────────────────

const launchDayFmt = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, weekday: 'short', day: '2-digit', month: '2-digit' });
const launchMonthFmt = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, month: 'long', year: 'numeric' });
const hourOnlyFmt = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' });

/**
 * Starttermin in Europe/Berlin, so genau wie die Quelle es weiß:
 * Sekunde/Minute → „Fr. 27.11., 14:32 Uhr“, Stunde → „ca. 14 Uhr“, Tag → nur Datum, gröber → Monat.
 */
export function launchWhen(iso: string, precisionId: number | null): string {
  const t = Date.parse(iso);
  const day = launchDayFmt.format(t);
  const p = precisionId ?? 1;
  if (p <= 1) return `${day}, ${timeFmt.format(t)} Uhr`;
  if (p === 2) return `${day}, ca. ${hourOnlyFmt.formatToParts(t).find((x) => x.type === 'hour')?.value} Uhr`;
  if (p <= 5) return day;
  if (p === 6) return `Woche ab ${day}`;
  return launchMonthFmt.format(t);
}

/** „T− 2 Std. 14 Min.“ bzw. „T+ 12 Min.“ */
export function countdown(iso: string, now: number): string {
  const diff = Date.parse(iso) - now;
  const sign = diff >= 0 ? 'T−' : 'T+';
  const mins = Math.floor(Math.abs(diff) / 60_000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return `${sign} ${d} T. ${h} Std.`;
  if (h > 0) return `${sign} ${h} Std. ${m} Min.`;
  return `${sign} ${m} Min.`;
}

/** Sekundengenau für den Countdown-Bildschirm: „T− 00:42:10“. */
export function countdownClock(iso: string, now: number): string {
  const diff = Date.parse(iso) - now;
  const s = Math.floor(Math.abs(diff) / 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${diff >= 0 ? 'T−' : 'T+'} ${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

const LAUNCH_STATUS: Record<number, string> = {
  1: 'Go',
  2: 'Termin offen',
  3: 'Erfolgreich',
  4: 'Fehlschlag',
  5: 'Angehalten',
  6: 'Im Flug',
  7: 'Teilerfolg',
  8: 'Unbestätigt',
};
export const launchStatus = (id: number, fallback: string) => LAUNCH_STATUS[id] ?? fallback;
