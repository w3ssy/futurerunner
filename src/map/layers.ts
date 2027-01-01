import type { CivilWarning, HazardsPayload, WeatherWarning } from '../../shared/types';
import { distanceKm, type LatLon } from './geo';

export const LAYERS = [
  { id: 'flights', label: 'Flugzeuge', source: 'adsb.fi', group: 'live', on: true },
  { id: 'radar', label: 'Regenradar', source: 'DWD', group: 'live', on: true },
  { id: 'warnings', label: 'Unwetterwarnungen', source: 'DWD', group: 'live', on: true },
  { id: 'nina', label: 'NINA-Warnungen', source: 'BBK', group: 'live', on: true },
  { id: 'quakes', label: 'Erdbeben, 30 Tage', source: 'EMSC', group: 'live', on: true },
  { id: 'radiation', label: 'Strahlung', source: 'BfS', group: 'live', on: false },
  { id: 'internet', label: 'Internet-Störungen', source: 'RIPE Atlas, IODA', group: 'live', on: true },
  { id: 'exchanges', label: 'Internet-Standorte', source: null, group: 'base', on: false },
  { id: 'places', label: 'Orte', source: null, group: 'base', on: true },
  { id: 'roads', label: 'Autobahnen', source: null, group: 'base', on: true },
  { id: 'rings', label: 'Entfernung', source: null, group: 'base', on: true },
] as const;
export type LayerId = (typeof LAYERS)[number]['id'];
export type Layers = Record<LayerId, boolean>;

/** Gespeicherte Auswahl; Unbekanntes und Fehlendes fällt auf den Standard zurück. */
export function parseLayers(stored: string | null): Layers {
  let saved: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(stored ?? '{}');
    if (v && typeof v === 'object') saved = v as Record<string, unknown>;
  } catch {
    /* beschädigt: Standard */
  }
  return Object.fromEntries(LAYERS.map((l) => [l.id, typeof saved[l.id] === 'boolean' ? saved[l.id] : l.on])) as Layers;
}

/** Punkt in Ring (gerade/ungerade); Ring als [lat, lon, lat, lon, …] */
function inRing(p: LatLon, r: number[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const [aLat, aLon, bLat, bLon] = [r[i], r[i + 1], r[j], r[j + 1]];
    if (aLat > p.lat !== bLat > p.lat && p.lon < ((bLon - aLon) * (p.lat - aLat)) / (bLat - aLat) + aLon) inside = !inside;
  }
  return inside;
}
export const covers = (w: { areas: number[][][] }, p: LatLon) => w.areas.some((rings) => rings.filter((r) => inRing(p, r)).length % 2 === 1);

/** Warnungen an einem Ort, die höchste Stufe zuerst. */
export const warningsAt = (h: HazardsPayload | null, p: LatLon): WeatherWarning[] =>
  (h?.warnings.items ?? []).filter((w) => covers(w, p)).sort((a, b) => b.level - a.level || a.onset.localeCompare(b.onset));

/** Abstand zur nächsten Kante; auf wenige Kilometer genau genug mit ebener Rechnung. */
function kmToArea(areas: number[][][], p: LatLon): number {
  const squash = Math.cos((p.lat * Math.PI) / 180);
  let min = Infinity;
  for (const r of areas.flat()) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const [ax, ay, bx, by] = [(r[j + 1] - p.lon) * squash, r[j] - p.lat, (r[i + 1] - p.lon) * squash, r[i] - p.lat];
      const len = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = len ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len)) : 0;
      const [x, y] = [ax + t * (bx - ax), ay + t * (by - ay)];
      if (Math.hypot(x, y) < min) min = Math.hypot(x, y);
    }
  }
  return distanceKm(p, { lat: p.lat + min, lon: p.lon });
}

/** NINA-Gebiete sind oft nur ein Straßenzug: Auch was in der Nähe gilt, zählt. */
export const NEAR_KM = 10;
export interface NearWarning {
  w: CivilWarning;
  /** 0 = gilt am Ort selbst. */
  km: number;
}
/** NINA-Warnungen am Ort und im Umkreis: erst was am Ort gilt, dann nach Stufe und Entfernung. */
export const civilNear = (h: HazardsPayload | null, p: LatLon): NearWarning[] =>
  (h?.nina.items ?? [])
    .map((w) => ({ w, km: covers(w, p) ? 0 : kmToArea(w.areas, p) }))
    .filter((x) => x.km <= NEAR_KM)
    .sort((a, b) => Number(a.km > 0) - Number(b.km > 0) || b.w.level - a.w.level || a.km - b.km);

/** Natürliche Strahlung liegt in Deutschland meist zwischen 0,05 und 0,2 µSv/h. */
export const RADIATION_USUAL_MAX = 0.2;
