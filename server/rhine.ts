import type { RhineAlert, RhinePayload, RhinePoint, RhineState, RhineTrend } from '../shared/types.js';

export const RHINE_SOURCE = 'PEGELONLINE (WSV)';

export interface RhineOptions {
  /** Basis der PEGELONLINE-REST-API v2. */
  baseUrl: string;
  /** Pegelname, z. B. „KÖLN“. */
  station: string;
  cacheTtlMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

export class RhineUnavailableError extends Error {}

/**
 * Kölner Hochwassermarken (Pegel Köln): Ab Marke I gilt für die Schifffahrt
 * eingeschränkter Betrieb, ab Marke II wird sie eingestellt.
 */
export const MARK_I_CM = 620;
export const MARK_II_CM = 830;

/** Tendenz aus der Änderung der letzten 3 Stunden; ab ±2 cm/h steigend bzw. fallend. */
const TREND_WINDOW_MS = 3 * 3_600_000;
const TREND_THRESHOLD = 2;
const HISTORY_HOURS = 48;

const STATES = new Set<RhineState>(['low', 'normal', 'high']);

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Messreihe prüfen: nur endliche Werte mit gültigem Zeitstempel, aufsteigend sortiert. */
export function parseMeasurements(input: unknown): { t: number; v: number }[] {
  if (!Array.isArray(input)) return [];
  const out: { t: number; v: number }[] = [];
  for (const m of input) {
    if (!m || typeof m !== 'object') continue;
    const o = m as Record<string, unknown>;
    const v = num(o.value);
    const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
    if (v === null || !Number.isFinite(t) || v < -100 || v > 2000) continue;
    out.push({ t, v });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Tendenz in cm/h über die letzten 3 h (null, wenn die Reihe zu kurz ist). */
export function trendOf(series: { t: number; v: number }[]): { trend: RhineTrend; perHour: number | null } {
  const last = series.at(-1);
  if (!last) return { trend: 'gleich', perHour: null };
  const ref = [...series].reverse().find((p) => last.t - p.t >= TREND_WINDOW_MS);
  if (!ref) return { trend: 'gleich', perHour: null };
  const perHour = ((last.v - ref.v) / (last.t - ref.t)) * 3_600_000;
  const rounded = Math.round(perHour * 10) / 10;
  return { trend: perHour > TREND_THRESHOLD ? 'steigend' : perHour < -TREND_THRESHOLD ? 'fallend' : 'gleich', perHour: rounded };
}

/** Auf einen Wert pro Stunde verdichten (jeweils der letzte), höchstens 48 Punkte. */
export function hourly(series: { t: number; v: number }[]): RhinePoint[] {
  const byHour = new Map<number, { t: number; v: number }>();
  for (const p of series) byHour.set(Math.floor(p.t / 3_600_000), p);
  return [...byHour.values()].slice(-HISTORY_HOURS).map((p) => ({ t: new Date(p.t).toISOString(), v: p.v }));
}

export function alertFor(levelCm: number): RhineAlert {
  if (levelCm >= MARK_II_CM) return 'mark2';
  if (levelCm >= MARK_I_CM) return 'mark1';
  return null;
}

/** Stationsantwort (mit Zeitreihen und aktuellen Messungen) auswerten. */
export function parseStation(input: unknown): {
  levelCm: number;
  measuredAt: string;
  state: RhineState;
  waterTempC: number | null;
  dischargeM3s: number | null;
} | null {
  if (!input || typeof input !== 'object') return null;
  const ts = (input as Record<string, unknown>).timeseries;
  if (!Array.isArray(ts)) return null;
  const current = (name: string) => {
    const s = ts.find((x) => x && typeof x === 'object' && (x as Record<string, unknown>).shortname === name) as
      | Record<string, unknown>
      | undefined;
    const m = s?.currentMeasurement;
    return m && typeof m === 'object' ? (m as Record<string, unknown>) : null;
  };
  const w = current('W');
  const level = num(w?.value);
  const at = typeof w?.timestamp === 'string' ? Date.parse(w.timestamp) : NaN;
  if (level === null || !Number.isFinite(at) || level < -100 || level > 2000) return null;
  const rawState = w?.stateMnwMhw;
  const state: RhineState = typeof rawState === 'string' && STATES.has(rawState as RhineState) ? (rawState as RhineState) : 'unknown';
  const temp = num(current('WT')?.value);
  const q = num(current('Q')?.value);
  return {
    levelCm: level,
    measuredAt: new Date(at).toISOString(),
    state,
    waterTempC: temp !== null && temp > -5 && temp < 40 ? temp : null,
    dischargeM3s: q !== null && q >= 0 && q < 30_000 ? q : null,
  };
}

/**
 * Rheinpegel Köln aus PEGELONLINE, serverseitig gecacht.
 * Gleicher Schutz wie bei den anderen Quellen: Cache-Fenster, ein gemeinsamer
 * laufender Abruf, Wartezeit nach Fehlern, letzter Stand bleibt sichtbar.
 */
export class RhineService {
  private last: { data: Omit<RhinePayload, 'fetchedAt' | 'stale' | 'staleReason'>; at: number } | null = null;
  private lastFailure: { at: number; reason: string } | null = null;
  private inflight: Promise<void> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: RhineOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async get(): Promise<RhinePayload> {
    const now = this.now();
    const fresh = this.last !== null && now - this.last.at < this.opts.cacheTtlMs;
    const coolingDown = this.lastFailure !== null && now - this.lastFailure.at < this.opts.retryAfterFailureMs;
    if (!fresh && !coolingDown) {
      this.inflight ??= this.refresh().finally(() => {
        this.inflight = null;
      });
      await this.inflight;
    }
    if (!this.last) throw new RhineUnavailableError(this.lastFailure?.reason ?? 'Pegel Köln nicht erreichbar');
    const stale = this.lastFailure !== null && this.lastFailure.at >= this.last.at;
    return {
      ...this.last.data,
      fetchedAt: new Date(this.last.at).toISOString(),
      stale,
      staleReason: stale ? this.lastFailure!.reason : null,
    };
  }

  private async json(path: string): Promise<unknown> {
    const res = await this.fetchImpl(`${this.opts.baseUrl}${path}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(this.opts.timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  private async refresh(): Promise<void> {
    this.opts.log?.info({ provider: 'pegelonline', requests: 2 }, 'Externer Abruf');
    const station = encodeURIComponent(this.opts.station);
    try {
      const [stationRaw, seriesRaw] = await Promise.all([
        this.json(`/stations/${station}.json?includeTimeseries=true&includeCurrentMeasurement=true`),
        this.json(`/stations/${station}/W/measurements.json?start=P2D`),
      ]);
      const current = parseStation(stationRaw);
      if (!current) throw new Error('Unerwartete Antwort');
      const series = parseMeasurements(seriesRaw);
      // Aktuellen Wert anhängen, falls die Reihe ihn noch nicht enthält
      const at = Date.parse(current.measuredAt);
      if (!series.length || series.at(-1)!.t < at) series.push({ t: at, v: current.levelCm });
      const { trend, perHour } = trendOf(series);
      this.last = {
        at: this.now(),
        data: {
          source: RHINE_SOURCE,
          station: this.opts.station,
          ...current,
          trend,
          trendCmPerHour: perHour,
          history: hourly(series),
          alert: alertFor(current.levelCm),
        },
      };
      this.lastFailure = null;
    } catch (err) {
      const reason =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
          ? 'Zeitüberschreitung bei PEGELONLINE'
          : 'Pegel Köln nicht erreichbar';
      this.lastFailure = { at: this.now(), reason };
      this.opts.log?.warn({ provider: 'pegelonline', err: String(err) }, 'Pegel-Abruf fehlgeschlagen');
    }
  }
}
