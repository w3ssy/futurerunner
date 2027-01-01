import type { InternetPayload, InternetProbe, RegionReach } from '../shared/types.js';
import { num, str } from './geojson.js';
import { Source } from './hazards.js';

export interface InternetOptions {
  atlasUrl: string;
  iodaUrl: string;
  lat: number;
  lon: number;
  radiusKm: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

const HOUR = 3_600_000;
/** Etwas kürzer als der Takt der Karte (5 min), sonst bekommt jede zweite Abfrage den alten Stand. */
const TTL = 270_000;
/** Länger getrennte Messpunkte sind meist abgebaut und sagen nichts über das Netz. */
const LOST_MAX_MS = 24 * HOUR;
/** Nordrhein-Westfalen bei IODA */
const REGION = { code: '828', name: 'Nordrhein-Westfalen' };
/** Ältere Werte beschreiben die Lage nicht mehr; üblich sind 20 bis 30 Minuten Verzug. */
const REACH_MAX_AGE_MS = 2 * HOUR;
const REACH_MIN_VALUES = 20;

/** Namen laut RIPE-Register, gekürzt. */
const NETWORKS: Record<number, string> = {
  680: 'DFN', 3209: 'Vodafone', 3320: 'Telekom', 6805: 'Telefónica (O2)', 6830: 'Liberty Global', 8220: 'Colt', 8422: 'NetCologne',
  8881: '1&1 Versatel', 20676: 'Plusnet', 31334: 'Vodafone Kabel', 60294: 'Deutsche Glasfaser',
};

/** Messpunkte von RIPE Atlas: verbundene und solche, die in den letzten 24 Stunden ausgefallen sind. */
export function parseProbes(input: unknown, now: number): InternetProbe[] {
  const results = (input as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw new Error('Unerwartetes Format');
  const out: InternetProbe[] = [];
  for (const p of results) {
    const id = num(p?.id);
    const lon = num(p?.geometry?.coordinates?.[0]);
    const lat = num(p?.geometry?.coordinates?.[1]);
    const since = num(p?.status_since);
    const status = p?.status?.id;
    if (id === null || lat === null || lon === null || since === null || (status !== 1 && status !== 2)) continue;
    const connected = status === 1;
    if (!connected && now - since * 1000 > LOST_MAX_MS) continue;
    const asn = num(p.asn_v4);
    out.push({ id: `atlas-${id}`, lat, lon, asn, network: asn === null ? null : (NETWORKS[asn] ?? null), anchor: p.is_anchor === true, connected, since: new Date(since * 1000).toISOString() });
  }
  return out;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];

/** Wie viele Netzblöcke (/24) in NRW auf Ping antworten, verglichen mit dem Mittelwert (Median) der letzten 24 Stunden. */
export function parseReach(input: unknown, now: number): RegionReach {
  const data = (input as { data?: unknown } | null)?.data;
  const series = (Array.isArray(data) ? data.flat() : []).find((s) => str(s?.datasource) === 'ping-slash24');
  const [from, step] = [num(series?.from), num(series?.step)];
  if (from === null || !step || !Array.isArray(series.values)) throw new Error('Unerwartetes Format');
  const points = (series.values as unknown[]).flatMap((v, i) => (typeof v === 'number' && Number.isFinite(v) ? [{ at: (from + i * step) * 1000, v }] : []));
  const last = points.at(-1);
  if (!last || points.length < REACH_MIN_VALUES || now - last.at > REACH_MAX_AGE_MS) throw new Error('Keine aktuellen Werte');
  const usual = median(points.map((p) => p.v));
  if (usual <= 0) throw new Error('Keine aktuellen Werte');
  return { name: REGION.name, at: new Date(last.at).toISOString(), blocks: last.v, changePercent: (last.v / usual - 1) * 100 };
}

/** Zustand des Internets um Köln: Messpunkte (RIPE Atlas) und Erreichbarkeit in NRW (IODA); holt nur auf Anfrage. */
export class InternetService {
  private readonly probes: Source<InternetProbe>;
  private readonly region: Source<RegionReach>;

  constructor(opts: InternetOptions) {
    const now = opts.now ?? Date.now;
    const fetchImpl = opts.fetchImpl ?? fetch;
    const o = { ...opts, now };
    const json = async (url: string): Promise<unknown> => {
      const res = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(opts.timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    };
    const probeQuery = new URLSearchParams({
      radius: `${opts.lat},${opts.lon}:${opts.radiusKm}`, status__in: '1,2', page_size: '500', fields: 'id,asn_v4,geometry,status,status_since,is_anchor',
    });
    this.probes = new Source('RIPE Atlas', TTL, async () => parseProbes(await json(`${opts.atlasUrl}/probes/?${probeQuery}`), now()), o);
    this.region = new Source(
      'IODA',
      TTL,
      async () => {
        const until = Math.floor(now() / 1000);
        const query = new URLSearchParams({ from: `${until - 24 * 3600}`, until: `${until}`, datasource: 'ping-slash24' });
        return [parseReach(await json(`${opts.iodaUrl}/signals/raw/region/${REGION.code}?${query}`), now())];
      },
      o,
    );
  }

  async get(): Promise<InternetPayload> {
    const [probes, region] = await Promise.all([this.probes.get(), this.region.get()]);
    return { probes, region };
  }
}
