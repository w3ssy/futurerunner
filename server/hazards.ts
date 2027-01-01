import type { CivilWarning, Earthquake, HazardSource, HazardsPayload, RadiationStation, WeatherWarning } from '../shared/types.js';
import { features, iso, num, polygonsOf, str } from './geojson.js';
import { IncompleteError, NinaLoader } from './nina.js';

export interface HazardsOptions {
  dwdUrl: string;
  emscUrl: string;
  bfsUrl: string;
  ninaUrl: string;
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
/* Die Karte fragt alle 2 Minuten. Der Cache zählt ab Ende des Abrufs (höchstens 15 s später) und muss vorher
   ablaufen, sonst bekommt jede zweite Abfrage noch den alten Stand. */
const NINA_TTL = 100_000;
const WARNINGS_TTL = 220_000;
const QUAKES_TTL = 220_000;

const LEVELS: Record<string, WeatherWarning['level']> = { Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };
/** „SCHWERE STURMBÖEN“ → „Schwere Sturmböen“ */
const titleCase = (s: string) => s.toLocaleLowerCase('de-DE').replace(/(^|[\s/-])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toLocaleUpperCase('de-DE'));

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
    const areas = polygonsOf(f.geometry, 3);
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

/** Eine Quelle mit Cache und Wartezeit nach Fehlern; der letzte Stand bleibt bei einem Ausfall erhalten. */
export class Source<T> {
  private items: T[] = [];
  private at: number | null = null;
  private failure: { at: number; reason: string } | null = null;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly provider: string,
    private readonly ttlMs: number,
    private readonly load: () => Promise<T[]>,
    private readonly o: Pick<HazardsOptions, 'retryAfterFailureMs' | 'log'> & { now: () => number },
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
    this.o.log?.info({ provider: this.provider }, 'Externer Abruf');
    try {
      this.items = await this.load();
      this.at = this.o.now();
      this.failure = null;
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      const partial = err instanceof IncompleteError;
      if (partial) this.items = err.items as T[];
      this.failure = { at: this.o.now(), reason: `${this.provider} ${partial ? 'unvollständig' : timedOut ? 'antwortet nicht rechtzeitig' : 'nicht erreichbar'}` };
      this.o.log?.warn({ provider: this.provider, err: String(err) }, 'Lagedaten-Abruf fehlgeschlagen');
    }
  }
}

/** Unwetter- und NINA-Warnungen, Erdbeben und Strahlungsmesswerte für Deutschland; holt nur auf Anfrage. */
export class HazardsService {
  private readonly warnings: Source<WeatherWarning>;
  private readonly nina: Source<CivilWarning>;
  private readonly quakes: Source<Earthquake>;
  private readonly radiation: Source<RadiationStation>;
  private readonly now: () => number;

  constructor(opts: HazardsOptions) {
    const now = (this.now = opts.now ?? Date.now);
    const o = { ...opts, now, fetchImpl: opts.fetchImpl ?? fetch };
    const [s, w, n, e] = opts.bbox;
    const json = <T,>(url: () => string, parse: (body: unknown) => T[]) => async () => {
      const res = await o.fetchImpl(url(), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(opts.timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // EMSC antwortet mit 204, wenn es im Zeitraum kein Beben gab
      return res.status === 204 ? [] : parse(await res.json());
    };
    const wfs = (url: string, version: string, type: string, bbox: string) =>
      `${url}?${new URLSearchParams({ service: 'WFS', version, request: 'GetFeature', typeName: type, outputFormat: 'application/json', bbox })}`;
    this.warnings = new Source(
      'DWD',
      WARNINGS_TTL,
      json(() => wfs(opts.dwdUrl, '2.0.0', 'dwd:Warnungen_Gemeinden_vereinigt', `${s},${w},${n},${e},urn:ogc:def:crs:EPSG::4326`), (b) => parseWarnings(b, now())),
      o,
    );
    const nina = new NinaLoader({ url: opts.ninaUrl, bbox: opts.bbox, timeoutMs: opts.timeoutMs, fetchImpl: o.fetchImpl, now });
    this.nina = new Source('NINA', NINA_TTL, () => nina.load(), o);
    this.quakes = new Source(
      'EMSC',
      QUAKES_TTL,
      json(
        () =>
          `${opts.emscUrl}?${new URLSearchParams({
            format: 'json', limit: '300', minlat: `${s}`, maxlat: `${n}`, minlon: `${w}`, maxlon: `${e}`,
            start: new Date(now() - QUAKE_DAYS * 24 * 60 * MINUTE).toISOString().slice(0, 10),
          })}`,
        parseQuakes,
      ),
      o,
    );
    // Stundenmittel – öfter als alle 20 Minuten abzurufen bringt nichts
    this.radiation = new Source('BfS', 20 * MINUTE, json(() => wfs(opts.bfsUrl, '1.1.0', 'opendata:odlinfo_odl_1h_latest', `${w},${s},${e},${n},EPSG:4326`), parseRadiation), o);
  }

  async get(): Promise<HazardsPayload> {
    const [warnings, nina, quakes, radiation] = await Promise.all([this.warnings.get(), this.nina.get(), this.quakes.get(), this.radiation.get()]);
    // Zwischen zwei Abrufen abgelaufene Warnungen nicht mehr zeigen
    const valid = (x: { expires: string | null }) => !x.expires || Date.parse(x.expires) > this.now();
    return { warnings: { ...warnings, items: warnings.items.filter(valid) }, nina: { ...nina, items: nina.items.filter(valid) }, quakes, radiation };
  }
}
