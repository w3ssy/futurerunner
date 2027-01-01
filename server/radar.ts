import type { RadarPayload } from '../shared/types.js';

export interface RadarOptions {
  dwdUrl: string;
  /** Ausschnitt [Süd, West, Nord, Ost] – so groß wie die Kartengrundlage. */
  bbox: [number, number, number, number];
  retryAfterFailureMs: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

export class RadarUnavailableError extends Error {}

const MINUTE = 60_000;
/** Neue Messung alle 5 Minuten, beim DWD rund 5 bis 10 Minuten später abrufbar. */
const STEP = 5;
const CHECK_MS = 40_000;
/** So weit zurück wird nach der neuesten Messung gesucht; älter gilt als Ausfall. */
const SEARCH_MIN = 30;
/** Zeitleiste der Karte in Minuten um die neueste Messung. */
const PAST_MIN = 60;
const FORECAST_MIN = 120;
const FRAME_STEP = 10;
/** Bilder bleiben etwas länger gültig als die Zeitleiste, falls ein Browser noch die vorige Liste hat. */
const KEEP_MIN = PAST_MIN + 60;
/** Rund 0,7 km je Bildpunkt; das Radar selbst löst 1 km auf. */
const WIDTH = 1100;
/** So viel Grad reicht das Bild über den Ausschnitt hinaus: Dort blendet die Karte den Regen weich aus. */
const MARGIN = 0.6;
/** Einzelne Bilder scheitern beim DWD gelegentlich kurz; dann einmal nachfassen. */
const IMAGE_RETRY_MS = 700;

const EARTH_RADIUS_M = 6_378_137;
const mercator = (lat: number, lon: number): [number, number] => [
  (EARTH_RADIUS_M * lon * Math.PI) / 180,
  EARTH_RADIUS_M * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
];
const iso = (min: number) => new Date(min * MINUTE).toISOString();

/**
 * Regenradar des DWD (RV: Messung und Vorhersage, mm/h) als fertige Bilder.
 * Zeiten sind Minuten seit 1970. Jedes Bild gehört zu Bezugszeit und Gültigkeit und ändert sich nie mehr;
 * Vergangenes ist immer die Messung selbst, keine alte Vorhersage.
 */
export class RadarService {
  private reference: number | null = null;
  private fetchedAt = 0;
  private checkedAt = -Infinity;
  private failure: { at: number; reason: string } | null = null;
  private inflight: Promise<void> | null = null;
  private readonly images = new Map<string, Promise<Buffer | null>>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly bounds: RadarOptions['bbox'];

  constructor(private readonly o: RadarOptions) {
    const [s, w, n, e] = o.bbox;
    this.bounds = [s - MARGIN, w - MARGIN, n + MARGIN, e + MARGIN];
    this.fetchImpl = o.fetchImpl ?? fetch;
    this.now = o.now ?? Date.now;
  }

  async get(): Promise<RadarPayload> {
    const now = this.now();
    const wait = this.failure ? this.o.retryAfterFailureMs : CHECK_MS;
    if (now - this.checkedAt >= wait) {
      this.inflight ??= this.check().finally(() => {
        this.inflight = null;
      });
    }
    await this.inflight;
    const ref = this.reference;
    if (ref === null) throw new RadarUnavailableError(this.failure?.reason ?? 'Regenradar nicht erreichbar');
    const frames: RadarPayload['frames'] = [];
    for (let m = -PAST_MIN; m <= FORECAST_MIN; m += FRAME_STEP) frames.push({ minutes: m, at: iso(ref + m), id: `${Math.min(ref, ref + m)}-${ref + m}` });
    return { reference: iso(ref), bounds: this.bounds, frames, fetchedAt: new Date(this.fetchedAt).toISOString(), error: this.failure?.reason ?? null };
  }

  /** Bild aus der Zeitleiste; null bei unbekannter Kennung oder wenn der DWD keines hat. */
  async image(id: string): Promise<Buffer | null> {
    const m = /^(\d{8})-(\d{8})$/.exec(id);
    if (!m) return null;
    const [ref, at] = [Number(m[1]), Number(m[2])];
    const nowMin = this.now() / MINUTE;
    if (ref % STEP || at % STEP || ref > nowMin || ref < nowMin - KEEP_MIN - SEARCH_MIN || at < ref || at > ref + FORECAST_MIN) return null;
    try {
      return await this.load(ref, at).catch(async (err: unknown) => {
        this.o.log?.warn({ provider: 'DWD-Radar', err: String(err) }, 'Radarbild: zweiter Versuch');
        await new Promise((r) => setTimeout(r, IMAGE_RETRY_MS));
        return this.load(ref, at);
      });
    } catch (err) {
      this.o.log?.warn({ provider: 'DWD-Radar', err: String(err) }, 'Radarbild nicht abrufbar');
      throw new RadarUnavailableError('Radarbild nicht abrufbar');
    }
  }

  /** Sucht rückwärts die neueste Messung, die es schon gibt. */
  private async check() {
    this.checkedAt = this.now();
    const newest = Math.floor(this.checkedAt / MINUTE / STEP) * STEP;
    try {
      const oldest = Math.max(newest - SEARCH_MIN, (this.reference ?? 0) + STEP);
      let found = false;
      for (let ref = newest; ref >= oldest && !found; ref -= STEP) {
        if (!(await this.load(ref, ref))) continue;
        this.reference = ref;
        found = true;
      }
      if (!found && (this.reference ?? 0) < newest - SEARCH_MIN) throw new Error('keine neuen Daten');
      this.fetchedAt = this.now();
      this.failure = null;
    } catch (err) {
      this.failure = { at: this.now(), reason: 'DWD-Radar nicht erreichbar' };
      this.o.log?.warn({ provider: 'DWD-Radar', err: String(err) }, 'Radar-Abruf fehlgeschlagen');
    }
    const limit = this.now() / MINUTE - KEEP_MIN - SEARCH_MIN;
    for (const key of this.images.keys()) if (Number(key.slice(0, 8)) < limit) this.images.delete(key);
  }

  private load(ref: number, at: number): Promise<Buffer | null> {
    const key = `${ref}-${at}`;
    let image = this.images.get(key);
    if (!image) {
      image = this.fetchImage(ref, at);
      this.images.set(key, image);
      // Fehlende und gescheiterte Bilder beim nächsten Mal neu versuchen
      image.then(
        (b) => b ?? this.images.delete(key),
        () => this.images.delete(key),
      );
    }
    return image;
  }

  private async fetchImage(ref: number, at: number): Promise<Buffer | null> {
    const [s, w, n, e] = this.bounds;
    const [x0, y0] = mercator(s, w);
    const [x1, y1] = mercator(n, e);
    this.o.log?.info({ provider: 'DWD-Radar', requests: 1 }, 'Externer Abruf');
    const res = await this.fetchImpl(
      `${this.o.dwdUrl}?${new URLSearchParams({
        service: 'WMS', version: '1.3.0', request: 'GetMap', layers: 'dwd:Radar_rv_product_1x1km_ger', styles: '',
        crs: 'EPSG:3857', bbox: [x0, y0, x1, y1].map((v) => v.toFixed(1)).join(), width: String(WIDTH), height: String(Math.round((WIDTH * (y1 - y0)) / (x1 - x0))),
        format: 'image/png8', transparent: 'true', time: iso(at), DIM_REFERENCE_TIME: iso(ref),
      })}`,
      { signal: AbortSignal.timeout(this.o.timeoutMs) },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (res.headers.get('content-type')?.startsWith('image/png')) return Buffer.from(await res.arrayBuffer());
    // Fehler kommen mit Status 200 als XML; ein noch nicht vorhandener Zeitpunkt ist keiner
    const text = await res.text();
    if (text.includes('InvalidDimensionValue')) return null;
    throw new Error(`Unerwartete Antwort: ${text.slice(0, 200)}`);
  }
}
