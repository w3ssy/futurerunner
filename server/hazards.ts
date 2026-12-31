import type { Earthquake, HazardSource, HazardsPayload, RadiationStation, WeatherWarning } from '../shared/types.js';

export interface HazardsOptions {
  dwdUrl: string;
  emscUrl: string;
  bfsUrl: string;
  /** Ausschnitt [Süd, West, Nord, Ost] – so groß wie die Kartengrundlage. */
  bbox: [number, number, number, number];
  retryAfterFailureMs: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

const QUAKE_DAYS = 30;
const MINUTE = 60_000;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const iso = (v: unknown): string | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

interface Feature {
  id?: unknown;
  geometry?: { type?: unknown; coordinates?: unknown } | null;
  properties?: Record<string, unknown> | null;
}
/** Wirft bei fremdem Format, damit ein Umbau der Quelle nicht wie „keine Meldungen“ aussieht. */
function features(input: unknown): Feature[] {
  const list = (input as { features?: unknown } | null)?.features;
  if (!Array.isArray(list)) throw new Error('Unerwartetes Format');
  return list.filter((f): f is Feature => !!f && typeof f === 'object');
}

const LEVELS: Record<string, WeatherWarning['level']> = { Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };
/** „SCHWERE STURMBÖEN“ → „Schwere Sturmböen“ */
const titleCase = (s: string) => s.toLocaleLowerCase('de-DE').replace(/(^|[\s/-])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toLocaleUpperCase('de-DE'));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function ring(points: unknown): number[] {
  const out: number[] = [];
  if (!Array.isArray(points)) return out;
  for (const p of points as unknown[]) {
    const lon = Array.isArray(p) ? num(p[0]) : null;
    const lat = Array.isArray(p) ? num(p[1]) : null;
    if (lat === null || lon === null) continue;
    const [a, o] = [r3(lat), r3(lon)];
    if (out.at(-2) !== a || out.at(-1) !== o) out.push(a, o);
  }
  return out;
}

/** DWD-Warnungen (GeoServer, dwd:Warnungen_Gemeinden_vereinigt). Gleiche Warnung in mehreren Gebieten wird zusammengefasst. */
export function parseWarnings(input: unknown, now: number): WeatherWarning[] {
  const out = new Map<string, WeatherWarning>();
  for (const f of features(input)) {
    const p = f.properties ?? {};
    const event = str(p.EVENT);
    const level = LEVELS[String(p.SEVERITY)];
    const onset = iso(p.ONSET);
    const expires = iso(p.EXPIRES);
    if (!event || !level || !onset || !expires || Date.parse(expires) <= now) continue;
    if (p.STATUS !== 'Actual' || p.MSGTYPE === 'Cancel') continue;
    const c = f.geometry?.coordinates;
    const polygons = f.geometry?.type === 'Polygon' ? [c] : f.geometry?.type === 'MultiPolygon' && Array.isArray(c) ? c : [];
    const areas = (polygons as unknown[])
      .map((poly) => (Array.isArray(poly) ? poly.map(ring).filter((r) => r.length >= 6) : []))
      .filter((poly) => poly.length);
    if (!areas.length) continue;
    const id = [event, level, onset, expires].join('|');
    const known = out.get(id);
    if (known) known.areas.push(...areas);
    else out.set(id, { id, event: titleCase(event), level, onset, expires, description: (str(p.DESCRIPTION) ?? '').slice(0, 600), areas });
  }
  return [...out.values()].sort((a, b) => a.level - b.level || a.onset.localeCompare(b.onset));
}

/** Beben von EMSC; Sprengungen und andere Ereignisse (evtype endet nicht auf „e“) entfallen. */
export function parseQuakes(input: unknown): Earthquake[] {
  const out: Earthquake[] = [];
  for (const { properties: p } of features(input)) {
    const lat = num(p?.lat);
    const lon = num(p?.lon);
    const magnitude = num(p?.mag);
    const at = iso(p?.time);
    const id = str(p?.unid);
    if (!id || lat === null || lon === null || magnitude === null || !at || !/^[ks]e$/.test(String(p?.evtype))) continue;
    out.push({ id, lat, lon, magnitude, depthKm: num(p?.depth), at });
  }
  return out;
}

/** Messstellen des BfS; nur Stationen in Betrieb mit Wert. */
export function parseRadiation(input: unknown): RadiationStation[] {
  const out: RadiationStation[] = [];
  for (const { properties: p, geometry } of features(input)) {
    const c = Array.isArray(geometry?.coordinates) ? geometry.coordinates : [];
    const lon = num(c[0]);
    const lat = num(c[1]);
    const value = num(p?.value);
    const at = iso(p?.end_measure);
    const id = str(p?.id);
    const name = str(p?.name);
    if (!id || !name || lat === null || lon === null || value === null || value < 0 || !at || p?.site_status !== 1) continue;
    out.push({ id, name, lat, lon, value, at });
  }
  return out;
}

class Source<T> {
  private items: T[] = [];
  private at: number | null = null;
  private failure: { at: number; reason: string } | null = null;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly provider: string,
    private readonly ttlMs: number,
    private readonly url: () => string,
    private readonly parse: (body: unknown) => T[],
    private readonly o: HazardsOptions & { fetchImpl: typeof fetch; now: () => number },
  ) {}

  async get(): Promise<HazardSource<T>> {
    const now = this.o.now();
    const fresh = this.at !== null && now - this.at < this.ttlMs;
    const coolingDown = this.failure !== null && now - this.failure.at < this.o.retryAfterFailureMs;
    if (!fresh && !coolingDown) {
      this.inflight ??= this.refresh().finally(() => {
        this.inflight = null;
      });
      await this.inflight;
    }
    return { items: this.items, fetchedAt: this.at === null ? null : new Date(this.at).toISOString(), error: this.failure?.reason ?? null };
  }

  private async refresh() {
    this.o.log?.info({ provider: this.provider, requests: 1 }, 'Externer Abruf');
    try {
      const res = await this.o.fetchImpl(this.url(), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(this.o.timeoutMs) });
      // EMSC antwortet mit 204, wenn es im Zeitraum kein Beben gab
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.items = res.status === 204 ? [] : this.parse(await res.json());
      this.at = this.o.now();
      this.failure = null;
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      this.failure = { at: this.o.now(), reason: `${this.provider} ${timedOut ? 'antwortet nicht rechtzeitig' : 'nicht erreichbar'}` };
      this.o.log?.warn({ provider: this.provider, err: String(err) }, 'Lagedaten-Abruf fehlgeschlagen');
    }
  }
}

/** Unwetterwarnungen, Erdbeben und Strahlungsmesswerte rund um Köln; holt nur auf Anfrage. */
export class HazardsService {
  private readonly warnings: Source<WeatherWarning>;
  private readonly quakes: Source<Earthquake>;
  private readonly radiation: Source<RadiationStation>;
  private readonly now: () => number;

  constructor(opts: HazardsOptions) {
    const now = (this.now = opts.now ?? Date.now);
    const o = { ...opts, now, fetchImpl: opts.fetchImpl ?? fetch };
    const [s, w, n, e] = opts.bbox;
    const wfs = (url: string, version: string, type: string, bbox: string) =>
      `${url}?${new URLSearchParams({ service: 'WFS', version, request: 'GetFeature', typeName: type, outputFormat: 'application/json', bbox })}`;
    this.warnings = new Source(
      'DWD',
      5 * MINUTE,
      () => wfs(opts.dwdUrl, '2.0.0', 'dwd:Warnungen_Gemeinden_vereinigt', `${s},${w},${n},${e},urn:ogc:def:crs:EPSG::4326`),
      (b) => parseWarnings(b, now()),
      o,
    );
    this.quakes = new Source(
      'EMSC',
      5 * MINUTE,
      () =>
        `${opts.emscUrl}?${new URLSearchParams({
          format: 'json', limit: '300', minlat: `${s}`, maxlat: `${n}`, minlon: `${w}`, maxlon: `${e}`,
          start: new Date(now() - QUAKE_DAYS * 24 * 60 * MINUTE).toISOString().slice(0, 10),
        })}`,
      parseQuakes,
      o,
    );
    // Stundenmittel – öfter als alle 20 Minuten abzurufen bringt nichts
    this.radiation = new Source('BfS', 20 * MINUTE, () => wfs(opts.bfsUrl, '1.1.0', 'opendata:odlinfo_odl_1h_latest', `${w},${s},${e},${n},EPSG:4326`), parseRadiation, o);
  }

  async get(): Promise<HazardsPayload> {
    const [warnings, quakes, radiation] = await Promise.all([this.warnings.get(), this.quakes.get(), this.radiation.get()]);
    // Zwischen zwei Abrufen abgelaufene Warnungen nicht mehr zeigen
    return { warnings: { ...warnings, items: warnings.items.filter((x) => Date.parse(x.expires) > this.now()) }, quakes, radiation };
  }
}
