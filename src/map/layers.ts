import type { HazardsPayload, WeatherWarning } from '../../shared/types';
import type { LatLon } from './geo';

export const LAYERS = [
  { id: 'flights', label: 'Flugzeuge', source: 'adsb.lol', group: 'live', on: true },
  { id: 'warnings', label: 'Unwetterwarnungen', source: 'DWD', group: 'live', on: true },
  { id: 'quakes', label: 'Erdbeben, 30 Tage', source: 'EMSC', group: 'live', on: true },
  { id: 'radiation', label: 'Strahlung', source: 'BfS', group: 'live', on: false },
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
const covers = (w: WeatherWarning, p: LatLon) => w.areas.some((rings) => rings.filter((r) => inRing(p, r)).length % 2 === 1);

/** Warnungen an einem Ort, die höchste Stufe zuerst. */
export const warningsAt = (h: HazardsPayload | null, p: LatLon): WeatherWarning[] =>
  (h?.warnings.items ?? []).filter((w) => covers(w, p)).sort((a, b) => b.level - a.level || a.onset.localeCompare(b.onset));

/** Natürliche Strahlung liegt in Deutschland meist zwischen 0,05 und 0,2 µSv/h. */
export const RADIATION_USUAL_MAX = 0.2;
