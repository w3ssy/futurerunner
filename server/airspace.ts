import type { Aircraft, AirspacePayload } from '../shared/types.js';

export const AIRSPACE_SOURCE = 'adsb.lol';

export interface AirspaceOptions {
  baseUrl: string;
  lat: number;
  lon: number;
  radiusNm: number;
  cacheTtlMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

export class AirspaceUnavailableError extends Error {}

const FT = 0.3048;
const KNOT = 0.514444;
/** Ältere Positionen sind auf der Karte irreführend. */
const MAX_POSITION_AGE_S = 60;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.trim().slice(0, max) || null : null);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const EMERGENCY: Record<string, Aircraft['emergency']> = { '7500': 'hijack', '7600': 'radio', '7700': 'emergency' };

/**
 * Antwort von adsb.lol (Format von readsb/ADSBexchange v2) auswerten.
 * Nur Luftfahrzeuge in der Luft mit frischer Position; Höhen in Fuß, Tempo in Knoten.
 */
export function parseAircraft(input: unknown, now: number): Aircraft[] {
  const list = (input as { ac?: unknown } | null)?.ac;
  if (!Array.isArray(list)) return [];
  const out = new Map<string, Aircraft>();
  for (const a of list as Record<string, unknown>[]) {
    if (!a || typeof a !== 'object' || a.alt_baro === 'ground') continue;
    // „~“ kennzeichnet Adressen, die keine echte ICAO-Adresse sind (z. B. TIS-B)
    const id = typeof a.hex === 'string' && /^~?[0-9a-f]{6}$/i.test(a.hex) ? a.hex.toLowerCase() : null;
    const lat = num(a.lat);
    const lon = num(a.lon);
    const alt = num(a.alt_geom) ?? num(a.alt_baro);
    const age = num(a.seen_pos);
    if (!id || lat === null || lon === null || alt === null || age === null || age > MAX_POSITION_AGE_S) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || alt < -1500 || alt > 70_000) continue;
    // Kategorie C: Bodenfahrzeuge und feste Hindernisse
    if (typeof a.category === 'string' && a.category.startsWith('C')) continue;
    out.set(id, {
      id,
      callsign: text(a.flight, 8),
      registration: text(a.r, 12),
      type: text(a.t, 4),
      lat,
      lon,
      altM: Math.max(0, Math.round(alt * FT)),
      speedMs: clamp((num(a.gs) ?? 0) * KNOT, 0, 800),
      trackDeg: (((num(a.track) ?? num(a.true_heading) ?? 0) % 360) + 360) % 360,
      verticalMs: clamp(((num(a.geom_rate) ?? num(a.baro_rate) ?? 0) * FT) / 60, -100, 100),
      military: ((num(a.dbFlags) ?? 0) & 1) === 1,
      emergency: (typeof a.squawk === 'string' && EMERGENCY[a.squawk]) || null,
      at: new Date(now - Math.max(0, age) * 1000).toISOString(),
    });
  }
  return [...out.values()];
}

/** Luftraum um Köln für die Live-Karte. Holt nur auf Anfrage und höchstens im Cache-Takt. */
export class AirspaceService {
  private last: { at: number; data: Aircraft[] } | null = null;
  private lastFailure: { at: number; reason: string; retryMs: number } | null = null;
  private inflight: Promise<void> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: AirspaceOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async get(): Promise<AirspacePayload> {
    const now = this.now();
    const fresh = this.last !== null && now - this.last.at < this.opts.cacheTtlMs;
    const coolingDown = this.lastFailure !== null && now - this.lastFailure.at < this.lastFailure.retryMs;
    if (!fresh && !coolingDown) {
      this.inflight ??= this.refresh().finally(() => {
        this.inflight = null;
      });
      await this.inflight;
    }
    if (!this.last) throw new AirspaceUnavailableError(this.lastFailure?.reason ?? 'Luftraumdaten nicht erreichbar');
    const { lat, lon, radiusNm } = this.opts;
    return {
      source: AIRSPACE_SOURCE,
      center: { lat, lon, radiusKm: Math.round(radiusNm * 1.852) },
      aircraft: this.last.data,
      fetchedAt: new Date(this.last.at).toISOString(),
      stale: this.lastFailure !== null,
      staleReason: this.lastFailure?.reason ?? null,
    };
  }

  private async refresh(): Promise<void> {
    const { baseUrl, lat, lon, radiusNm, timeoutMs, retryAfterFailureMs, log } = this.opts;
    log?.info({ provider: 'adsb.lol', requests: 1 }, 'Externer Abruf');
    try {
      const res = await this.fetchImpl(`${baseUrl}/point/${lat}/${lon}/${radiusNm}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 429) {
        const wait = Number(res.headers.get('retry-after'));
        const retryMs = clamp(Number.isFinite(wait) ? wait * 1000 : 0, 60_000, 3_600_000);
        this.lastFailure = { at: this.now(), reason: 'adsb.lol bremst die Abfragen', retryMs };
        log?.warn({ provider: 'adsb.lol', retryMs }, 'Abfragelimit erreicht');
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body: unknown = await res.json();
      if (!Array.isArray((body as { ac?: unknown } | null)?.ac)) throw new Error('Unerwartetes Format');
      const at = this.now();
      this.last = { at, data: parseAircraft(body, at) };
      this.lastFailure = null;
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      const reason = timedOut ? 'Zeitüberschreitung bei adsb.lol' : 'Luftraumdaten nicht erreichbar';
      this.lastFailure = { at: this.now(), reason, retryMs: retryAfterFailureMs };
      log?.warn({ provider: 'adsb.lol', err: String(err) }, 'Luftraum-Abruf fehlgeschlagen');
    }
  }
}
