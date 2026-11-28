import type { Flight, FlightsPayload } from '../shared/types.js';

export const FLIGHTS_SOURCE = 'OpenSky Network';

export interface FlightsOptions {
  baseUrl: string;
  tokenUrl: string;
  clientId: string | null;
  clientSecret: string | null;
  bbox: [number, number, number, number];
  cacheTtlMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

export class FlightsUnavailableError extends Error {}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Zustandsvektoren von OpenSky auswerten (Feldreihenfolge laut API):
 * 0 icao24, 1 callsign, 5 lon, 6 lat, 7 baro_altitude, 8 on_ground, 9 velocity,
 * 10 true_track, 11 vertical_rate, 13 geo_altitude, 3 time_position.
 * Nur Flugzeuge in der Luft mit vollständiger Position.
 */
export function parseStates(input: unknown): Flight[] {
  const states = (input as { states?: unknown })?.states;
  if (!Array.isArray(states)) return [];
  const out: Flight[] = [];
  for (const s of states) {
    if (!Array.isArray(s) || s[8] === true) continue;
    const id = typeof s[0] === 'string' && /^[0-9a-f]{6}$/i.test(s[0]) ? s[0].toLowerCase() : null;
    const lon = num(s[5]);
    const lat = num(s[6]);
    const alt = num(s[13]) ?? num(s[7]);
    const t = num(s[3]);
    if (!id || lon === null || lat === null || alt === null || t === null) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || alt < -50 || alt > 20_000) continue;
    const callsign = typeof s[1] === 'string' ? s[1].trim().slice(0, 8) || null : null;
    out.push({
      id,
      callsign,
      lat,
      lon,
      altM: Math.round(alt),
      speedMs: Math.max(0, Math.min(400, num(s[9]) ?? 0)),
      trackDeg: ((num(s[10]) ?? 0) % 360 + 360) % 360,
      verticalMs: Math.max(-60, Math.min(60, num(s[11]) ?? 0)),
      at: new Date(t * 1000).toISOString(),
    });
  }
  return out;
}

/**
 * Flugzeuge über Köln/Bonn. Holt nur, wenn das Dashboard fragt, und höchstens im
 * Cache-Takt – ohne Konto reicht das Tageskontingent (400 Credits) so für Dauerbetrieb.
 */
export class FlightsService {
  private last: { at: number; data: Flight[] } | null = null;
  private lastFailure: { at: number; reason: string; retryMs: number } | null = null;
  private inflight: Promise<void> | null = null;
  private token: { value: string; until: number } | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: FlightsOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async get(): Promise<FlightsPayload> {
    const now = this.now();
    const fresh = this.last !== null && now - this.last.at < this.opts.cacheTtlMs;
    const coolingDown = this.lastFailure !== null && now - this.lastFailure.at < this.lastFailure.retryMs;
    if (!fresh && !coolingDown) {
      this.inflight ??= this.refresh().finally(() => {
        this.inflight = null;
      });
      await this.inflight;
    }
    if (!this.last) throw new FlightsUnavailableError(this.lastFailure?.reason ?? 'Flugdaten nicht erreichbar');
    const stale = this.lastFailure !== null && this.lastFailure.at >= this.last.at;
    return {
      source: FLIGHTS_SOURCE,
      flights: this.last.data,
      pollSeconds: Math.round(this.opts.cacheTtlMs / 1000),
      fetchedAt: new Date(this.last.at).toISOString(),
      stale,
      staleReason: stale ? this.lastFailure!.reason : null,
    };
  }

  /** OAuth2-Token (Client Credentials) für OpenSky-Konten; ohne Konto anonym. */
  private async authHeader(): Promise<Record<string, string>> {
    const { clientId, clientSecret, tokenUrl } = this.opts;
    if (!clientId || !clientSecret) return {};
    if (this.token && this.token.until > this.now()) return { authorization: `Bearer ${this.token.value}` };
    const res = await this.fetchImpl(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
      signal: AbortSignal.timeout(this.opts.timeoutMs),
    });
    if (!res.ok) throw new Error(`Token HTTP ${res.status}`);
    const body = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof body.access_token !== 'string') throw new Error('Token fehlt');
    const ttl = (num(body.expires_in) ?? 1800) * 1000;
    this.token = { value: body.access_token, until: this.now() + Math.max(60_000, ttl - 60_000) };
    return { authorization: `Bearer ${this.token.value}` };
  }

  private async refresh(): Promise<void> {
    const [lamin, lomin, lamax, lomax] = this.opts.bbox;
    this.opts.log?.info({ provider: 'opensky', requests: 1 }, 'Externer Abruf');
    try {
      const res = await this.fetchImpl(
        `${this.opts.baseUrl}/states/all?lamin=${lamin}&lomin=${lomin}&lamax=${lamax}&lomax=${lomax}`,
        { headers: { accept: 'application/json', ...(await this.authHeader()) }, signal: AbortSignal.timeout(this.opts.timeoutMs) },
      );
      if (res.status === 429) {
        // Kontingent erschöpft: so lange warten, wie OpenSky es sagt
        const wait = Number(res.headers.get('x-rate-limit-retry-after-seconds'));
        const retryMs = Number.isFinite(wait) && wait > 0 ? Math.min(wait * 1000, 24 * 3_600_000) : 3_600_000;
        this.lastFailure = { at: this.now(), reason: 'Tageskontingent von OpenSky erschöpft', retryMs };
        this.opts.log?.warn({ provider: 'opensky', retryMs }, 'OpenSky-Kontingent erschöpft');
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.last = { at: this.now(), data: parseStates(await res.json()) };
      this.lastFailure = null;
    } catch (err) {
      const reason =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
          ? 'Zeitüberschreitung bei OpenSky'
          : 'Flugdaten nicht erreichbar';
      this.lastFailure = { at: this.now(), reason, retryMs: this.opts.retryAfterFailureMs };
      this.opts.log?.warn({ provider: 'opensky', err: String(err) }, 'Flugdaten-Abruf fehlgeschlagen');
    }
  }
}
