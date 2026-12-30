import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ControlCenterPayload, SocialPayload, StatsMetric } from '../shared/types.js';

/**
 * Dauerhafte Statistik der Kennzahlen (Control Center und Social).
 *
 * Zwei Dateien in <DATA_DIR>/stats:
 *  - events.jsonl: jede Änderung eines Werts als eine Zeile {"t":ISO,"id":…,"v":…} (nur
 *    anhängen, nie überschreiben) – daraus lässt sich später jede Auswertung ableiten.
 *  - state.json: aktueller Wert und je Kalendertag (Europe/Berlin) Tagesanfang, Tagesende,
 *    Minimum und Maximum. „+X / −X heute“ ist auch nach einem Neuladen oder Neustart noch da.
 *
 * Tagesanfang ist der letzte Wert vor Mitternacht. Lief der Server um Mitternacht nicht, zählt
 * die Messung, die näher an Mitternacht liegt – sonst stünde nach einer Pause der Zuwachs
 * mehrerer Tage als „heute“ da.
 */

export interface StatsDay {
  /** Wert zu Tagesbeginn (letzter Wert vor Mitternacht, nach einer Aufzeichnungspause der erste des Tages) */
  start: number;
  /** zuletzt gesehener Wert des Tages */
  end: number;
  min: number;
  max: number;
}

interface MetricState {
  value: number;
  /** Zeitpunkt der letzten Änderung (ISO) */
  changedAt: string;
  /** Zeitpunkt der letzten Messung, auch ohne Änderung (ISO, auf SEEN_STEP_MS genau); fehlt in älteren Dateien */
  seenAt?: string;
  /** Kalendertag der letzten Aufzeichnung */
  date: string;
  days: Record<string, StatsDay>;
}

interface StateFile {
  version: 1;
  metrics: Record<string, MetricState>;
}

const KEEP_DAYS = 1100;
/** Messungen ohne Änderung nur so oft festhalten, damit nicht jeder Abruf die Datei schreibt. */
const SEEN_STEP_MS = 5 * 60_000;
/** So nah vor Mitternacht gilt der letzte Wert immer als Tagesanfang (deutlich mehr als ein Abrufintervall). */
const NEAR_MIDNIGHT_MS = 60 * 60_000;
const berlinDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Kalendertag (YYYY-MM-DD) in Europe/Berlin. */
export function dayKey(ms: number): string {
  return berlinDay.format(new Date(ms));
}

/** Beginn des Kalendertags von `ms` in Europe/Berlin (auch an Tagen mit Zeitumstellung). */
export function dayStart(ms: number): number {
  const date = dayKey(ms);
  const utc = Date.parse(`${date}T00:00:00Z`);
  // Berlin ist UTC+1 oder UTC+2: Mitternacht ist der frühere Zeitpunkt, der schon zum Tag gehört
  return dayKey(utc - 2 * 3_600_000) === date ? utc - 2 * 3_600_000 : utc - 3_600_000;
}

/** Control-Center-Kennzahlen aufzeichnen; liefert die Tagesänderung je Kennzahl. Veraltete Daten werden nicht gezählt. */
export function recordControlCenter(stats: StatsStore, p: ControlCenterPayload): Record<string, number> {
  const values = { open: p.work.open, tickets: p.work.ticketsOpen, done7d: p.work.done7d };
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(values)) out[k] = p.stale ? stats.delta(`cc:${k}`) : stats.record(`cc:${k}`, v);
  return out;
}

/** Social-Zahlen aufzeichnen. Nur echte Werte (Status „connected“), nie Demo- oder Fehlerzahlen. */
export function recordSocial(stats: StatsStore, p: SocialPayload): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of p.items) {
    for (const [kind, v] of [['followers', m.followers], ['likes', m.likes]] as const) {
      if (v === null) continue;
      const id = `social:${m.platform}:${kind}`;
      out[`${m.platform}:${kind}`] = m.status === 'connected' ? stats.record(id, v) : stats.delta(id);
    }
  }
  return out;
}

export class StatsStore {
  private state: StateFile = { version: 1, metrics: {} };
  private readonly stateFile: string;
  private readonly eventsFile: string;
  private writable = true;
  /** letzter Schreibversuch gescheitert (unter Windows z. B. kurz gesperrte Datei): beim nächsten Wert nachholen */
  private unsaved = false;

  constructor(
    dir: string,
    private readonly now: () => number = Date.now,
    private readonly onWarn: (msg: string) => void = () => {},
  ) {
    this.stateFile = join(dir, 'state.json');
    this.eventsFile = join(dir, 'events.jsonl');
    try {
      mkdirSync(dir, { recursive: true });
    } catch (err) {
      this.writable = false;
      this.onWarn(`Statistik: Ordner nicht beschreibbar (${String(err)}) – Werte bleiben nur im Speicher`);
    }
    try {
      const parsed = JSON.parse(readFileSync(this.stateFile, 'utf8')) as StateFile;
      if (parsed?.version === 1 && parsed.metrics && typeof parsed.metrics === 'object') this.state = parsed;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') this.onWarn(`Statistik: state.json unlesbar, neu begonnen (${String(err)})`);
    }
  }

  /** Neuen Messwert aufzeichnen. Gibt die Änderung seit Tagesbeginn zurück. */
  record(id: string, value: number): number {
    if (!Number.isFinite(value)) return this.delta(id);
    const t = this.now();
    const date = dayKey(t);
    let m = this.state.metrics[id];
    let dirty = false;

    if (!m) {
      m = { value, changedAt: new Date(t).toISOString(), seenAt: new Date(t).toISOString(), date, days: { [date]: { start: value, end: value, min: value, max: value } } };
      this.state.metrics[id] = m;
      this.appendEvent(t, id, value);
      dirty = true;
    } else {
      if (m.date !== date || !m.days[date]) {
        const midnight = dayStart(t);
        const before = midnight - Date.parse(m.seenAt ?? m.changedAt);
        const start = before <= NEAR_MIDNIGHT_MS || before <= t - midnight ? m.value : value;
        m.date = date;
        m.days[date] = { start, end: value, min: Math.min(start, value), max: Math.max(start, value) };
        this.prune(m);
        dirty = true;
      }
      if (value !== m.value) {
        const d = m.days[date];
        m.value = value;
        m.changedAt = new Date(t).toISOString();
        d.end = value;
        d.min = Math.min(d.min, value);
        d.max = Math.max(d.max, value);
        this.appendEvent(t, id, value);
        dirty = true;
      }
      if (dirty || t - Date.parse(m.seenAt ?? m.changedAt) >= SEEN_STEP_MS) {
        m.seenAt = new Date(t).toISOString();
        dirty = true;
      }
    }
    if (dirty || this.unsaved) this.persist();
    return value - m.days[m.date].start;
  }

  /** Änderung seit Tagesbeginn, ohne etwas aufzuzeichnen (z. B. bei veralteten Daten). */
  delta(id: string): number {
    const m = this.state.metrics[id];
    if (!m) return 0;
    const d = m.days[dayKey(this.now())];
    return d ? m.value - d.start : 0;
  }

  /** Verlauf je Kennzahl für die Auswertung, neueste Tage zuletzt. Höchst- und Tiefststand gelten für die ganze Aufzeichnung. */
  series(days: number): Record<string, StatsMetric> {
    const out: Record<string, StatsMetric> = {};
    for (const [id, m] of Object.entries(this.state.metrics)) {
      const all = Object.keys(m.days).sort();
      if (!all.length) continue;
      const high = { value: m.days[all[0]].max, date: all[0] };
      const low = { value: m.days[all[0]].min, date: all[0] };
      for (const date of all) {
        const d = m.days[date];
        if (d.max > high.value) Object.assign(high, { value: d.max, date });
        if (d.min < low.value) Object.assign(low, { value: d.min, date });
      }
      const dates = all.slice(-days);
      out[id] = { current: m.value, since: all[0], high, low, days: dates.map((date) => ({ date, ...m.days[date], delta: m.days[date].end - m.days[date].start })) };
    }
    return out;
  }

  /** Dieselben Tageswerte als CSV (Excel, deutsches Format mit Semikolon). */
  csv(days: number): string {
    const rows = ['Datum;Kennzahl;Start;Ende;Änderung;Minimum;Maximum'];
    for (const [id, s] of Object.entries(this.series(days))) {
      for (const d of s.days) rows.push([d.date, id, d.start, d.end, d.delta, d.min, d.max].join(';'));
    }
    return `${rows.join('\n')}\n`;
  }

  private prune(m: MetricState) {
    const dates = Object.keys(m.days).sort();
    for (const d of dates.slice(0, Math.max(0, dates.length - KEEP_DAYS))) delete m.days[d];
  }

  private appendEvent(t: number, id: string, v: number) {
    if (!this.writable) return;
    try {
      appendFileSync(this.eventsFile, `${JSON.stringify({ t: new Date(t).toISOString(), id, v })}\n`);
    } catch (err) {
      this.onWarn(`Statistik: events.jsonl nicht beschreibbar (${String(err)})`);
    }
  }

  private persist() {
    if (!this.writable) return;
    try {
      const tmp = `${this.stateFile}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state));
      renameSync(tmp, this.stateFile);
      this.unsaved = false;
    } catch (err) {
      this.unsaved = true;
      this.onWarn(`Statistik: state.json nicht beschreibbar (${String(err)})`);
    }
  }
}
