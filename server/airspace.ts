import type { Aircraft, AirspacePayload } from '../shared/types.js';
import type { AircraftRegistry } from './aircraftRegistry.js';

export interface AirspaceOptions {
  /** Hauptquelle adsb.fi: 1 Abruf je Sekunde erlaubt, kein Tageslimit genannt. */
  fiUrl: string;
  /** Reserve adsb.lol: ohne Schlüssel nur 500 Abrufe am Tag. */
  lolUrl: string;
  lat: number;
  lon: number;
  radiusNm: number;
  cacheTtlMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  registry?: AircraftRegistry;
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

/** Gängige Hubschraubertypen (ICAO-Kürzel), falls das Flugzeug keine Kategorie sendet, z. B. bei MLAT. */
const HELICOPTER_TYPES = new Set(
  ('A109 A119 A129 A139 A149 A169 A189 ALO2 ALO3 AS32 AS3B AS50 AS55 AS65 B06 B105 B212 B222 B407 B412 B427 B429 B430 B505 BK17 ' +
    'EC20 EC25 EC30 EC35 EC45 EC55 EC75 EH10 EN28 EN48 EXPL G2CA GAZL H160 H269 H47 H500 H53 H53S H60 H64 LYNX MI24 MI8 NH90 ' +
    'PUMA R22 R44 R66 S61 S76 S92 TIGR UH1').split(' '),
);

/** Kategorie A7 = Drehflügler; deutsche Hubschrauber tragen immer Kennzeichen mit D-H. */
const isHelicopter = (category: unknown, type: string | null, registration: string | null) =>
  category === 'A7' || HELICOPTER_TYPES.has(type ?? '') || Boolean(registration?.startsWith('D-H'));

const EMERGENCY: Record<string, Aircraft['emergency']> = { '7500': 'hijack', '7600': 'radio', '7700': 'emergency' };

/**
 * Antwort von adsb.fi oder adsb.lol (Format von readsb/ADSBexchange v2) auswerten.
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
    const registration = text(a.r, 12);
    const type = text(a.t, 4);
    out.set(id, {
      id,
      callsign: text(a.flight, 8),
      registration,
      type,
      helicopter: isHelicopter(a.category, type, registration),
      lat,
      lon,
      altM: Math.max(0, Math.round(alt * FT)),
      speedMs: clamp((num(a.gs) ?? 0) * KNOT, 0, 800),
      trackDeg: (((num(a.track) ?? num(a.true_heading) ?? 0) % 360) + 360) % 360,
      verticalMs: clamp(((num(a.geom_rate) ?? num(a.baro_rate) ?? 0) * FT) / 60, -100, 100),
      kind: ((num(a.dbFlags) ?? 0) & 1) === 1 ? 'military' : 'civil',
      operator: null,
      emergency: (typeof a.squawk === 'string' && EMERGENCY[a.squawk]) || null,
      at: new Date(now - Math.max(0, age) * 1000).toISOString(),
    });
  }
  return [...out.values()];
}

interface Source {
  name: 'adsb.fi' | 'adsb.lol';
  url: string;
  /** Vorher nicht erneut fragen (Fehler, Abfragelimit oder Schonung des Kontingents). */
  nextAt: number;
}

const DAY_MS = 86_400_000;

/**
 * Pause, die das gemeldete Restkontingent bis zum Zurücksetzen reichen lässt.
 * Bis zur Hälfte des Kontingents gilt der normale Takt, danach wird der Rest gleichmäßig verteilt.
 */
export function quotaPauseMs(headers: Headers): number {
  const read = (name: string) => Number.parseInt(headers.get(name) ?? '', 10);
  const [limit, remaining, resetS] = [read('x-ratelimit-limit'), read('x-ratelimit-remaining'), read('x-ratelimit-reset')];
  if (![limit, remaining, resetS].every(Number.isFinite) || resetS < 0 || remaining > limit / 2) return 0;
  return clamp((resetS * 1000) / Math.max(1, remaining), 0, DAY_MS);
}

/**
 * Luftraum über Deutschland für die Live-Karte. Holt nur auf Anfrage und höchstens im Cache-Takt.
 * Fällt die Hauptquelle aus, springt die Reserve ein, bis die Hauptquelle wieder antwortet.
 */
export class AirspaceService {
  private last: { at: number; data: Aircraft[]; source: string } | null = null;
  private failure: string | null = null;
  private inflight: Promise<void> | null = null;
  private readonly sources: Source[];
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: AirspaceOptions) {
    const { fiUrl, lolUrl, lat, lon, radiusNm } = opts;
    this.sources = [
      { name: 'adsb.fi', url: `${fiUrl}/lat/${lat}/lon/${lon}/dist/${radiusNm}`, nextAt: 0 },
      { name: 'adsb.lol', url: `${lolUrl}/point/${lat}/${lon}/${radiusNm}`, nextAt: 0 },
    ];
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async get(): Promise<AirspacePayload> {
    const fresh = this.last !== null && this.now() - this.last.at < this.opts.cacheTtlMs;
    if (!fresh) {
      this.inflight ??= this.refresh().finally(() => {
        this.inflight = null;
      });
      await this.inflight;
    }
    if (!this.last) throw new AirspaceUnavailableError(this.failure ?? 'Luftraumdaten nicht erreichbar');
    const { lat, lon, radiusNm, registry } = this.opts;
    void registry?.refreshIfDue();
    // Die geschonte Reserve liefert seltener; ältere Positionen dann als veraltet kennzeichnen
    const old = this.now() - this.last.at > MAX_POSITION_AGE_S * 1000;
    const staleReason = this.failure ?? (old ? 'Reservequelle wird seltener abgefragt' : null);
    return {
      source: this.last.source,
      center: { lat, lon, radiusKm: Math.round(radiusNm * 1.852) },
      aircraft: registry ? this.last.data.map((a) => registry.classify(a)) : this.last.data,
      fetchedAt: new Date(this.last.at).toISOString(),
      stale: staleReason !== null,
      staleReason,
    };
  }

  private async refresh(): Promise<void> {
    for (const source of this.sources) {
      if (this.now() < source.nextAt) continue;
      const failure = await this.fetchFrom(source);
      if (!failure) {
        this.failure = null;
        return;
      }
      this.failure = failure;
    }
  }

  /** Liefert den Grund, wenn der Abruf scheitert. */
  private async fetchFrom(source: Source): Promise<string | null> {
    const { timeoutMs, retryAfterFailureMs, log } = this.opts;
    const provider = source.name;
    log?.info({ provider, requests: 1 }, 'Externer Abruf');
    try {
      const res = await this.fetchImpl(source.url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 429) {
        const wait = Number(res.headers.get('retry-after'));
        const retryMs = clamp(Number.isFinite(wait) ? wait * 1000 : 0, 60_000, DAY_MS);
        source.nextAt = this.now() + retryMs;
        log?.warn({ provider, retryMs }, 'Abfragelimit erreicht');
        return `${provider} bremst die Abfragen`;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body: unknown = await res.json();
      if (!Array.isArray((body as { ac?: unknown } | null)?.ac)) throw new Error('Unerwartetes Format');
      const at = this.now();
      this.last = { at, data: parseAircraft(body, at), source: provider };
      source.nextAt = at + quotaPauseMs(res.headers);
      return null;
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      source.nextAt = this.now() + retryAfterFailureMs;
      log?.warn({ provider, err: String(err) }, 'Luftraum-Abruf fehlgeschlagen');
      return timedOut ? `Zeitüberschreitung bei ${provider}` : 'Luftraumdaten nicht erreichbar';
    }
  }
}
