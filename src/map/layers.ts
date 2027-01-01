import type { CivilWarning, HazardsPayload, WeatherWarning } from '../../shared/types';
import { distanceKm, inBox, type Box, type LatLon } from './geo';

export const LAYERS = [
  { id: 'flights', label: 'Flugzeuge', source: 'adsb.fi', group: 'live', on: true },
  { id: 'radar', label: 'Regenradar', source: 'DWD', group: 'live', on: true },
  { id: 'warnings', label: 'Unwetterwarnungen', source: 'DWD', group: 'live', on: true },
  { id: 'nina', label: 'NINA-Warnungen', source: 'BBK', group: 'live', on: true },
  { id: 'quakes', label: 'Erdbeben, 30 Tage', source: 'EMSC', group: 'live', on: true },
  { id: 'radiation', label: 'Strahlung', source: 'BfS', group: 'live', on: false },
  { id: 'internet', label: 'Internet-Störungen', source: 'Köln und NRW · RIPE Atlas, IODA', group: 'live', on: true },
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

/** Umgrenzung eines Rings; wird bei jeder Kartenbewegung gebraucht, deshalb nur einmal berechnet. */
const ringBoxes = new WeakMap<number[], Box>();
function boxOf(r: number[]): Box {
  let box = ringBoxes.get(r);
  if (!box) {
    const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < r.length; i += 2) {
      b[0] = Math.min(b[0], r[i]);
      b[1] = Math.min(b[1], r[i + 1]);
      b[2] = Math.max(b[2], r[i]);
      b[3] = Math.max(b[3], r[i + 1]);
    }
    ringBoxes.set(r, (box = b));
  }
  return box;
}

/** Schneidet die Strecke a–b das Rechteck? (Liang-Barsky) */
function crosses(aLat: number, aLon: number, bLat: number, bLon: number, [s, w, n, e]: Box): boolean {
  let [from, to] = [0, 1];
  for (const [start, delta, lo, hi] of [[aLat, bLat - aLat, s, n], [aLon, bLon - aLon, w, e]]) {
    if (!delta) {
      if (start < lo || start > hi) return false;
      continue;
    }
    const [t0, t1] = [(lo - start) / delta, (hi - start) / delta];
    from = Math.max(from, Math.min(t0, t1));
    to = Math.min(to, Math.max(t0, t1));
  }
  return from <= to;
}

/** Liegt ein Teil des Gebiets im Ausschnitt? */
export function touches(w: { areas: number[][][] }, box: Box): boolean {
  const [s, west, n, e] = box;
  const near = w.areas.filter(([outer]) => {
    const b = boxOf(outer);
    return b[0] <= n && b[2] >= s && b[1] <= e && b[3] >= west;
  });
  if (!near.length) return false;
  // Kein Rand im Bild: Dann liegt der Ausschnitt ganz im Gebiet oder ganz daneben
  return (
    near.flat().some((r) => {
      for (let i = 2; i < r.length; i += 2) if (crosses(r[i - 2], r[i - 1], r[i], r[i + 1], box)) return true;
      return false;
    }) || covers({ areas: near }, { lat: (s + n) / 2, lon: (west + e) / 2 })
  );
}

export interface InView<T> {
  w: T;
  /** Abstand zur Kartenmitte; 0 = gilt dort. */
  km: number;
  /** Zusammengefasste gleichartige Warnungen in anderen Gebieten. */
  more: number;
}
/**
 * Warnungen im Ausschnitt: erst was in der Kartenmitte gilt, dann nach Stufe und Entfernung.
 * Abseits der Mitte steht jede Art (`kind`) nur einmal da, mit ihrer nächsten Warnung.
 */
export function inViewFrom<T extends { level: number; areas: number[][][] }>(list: T[], centre: LatLon, box: Box, kind: (w: T) => string): InView<T>[] {
  const all = list
    .filter((w) => touches(w, box))
    .map((w) => ({ w, km: covers(w, centre) ? 0 : kmToArea(w.areas, centre), more: 0 }))
    .sort((a, b) => Number(a.km > 0) - Number(b.km > 0) || b.w.level - a.w.level || a.km - b.km);
  const first = new Map<string, InView<T>>();
  return all.filter((x) => {
    if (!x.km) return true;
    const known = first.get(kind(x.w));
    if (known) known.more++;
    else first.set(kind(x.w), x);
    return !known;
  });
}
/** Alles im Ausschnitt, das Nächste zur Kartenmitte zuerst. */
export const nearestIn = <T extends LatLon>(list: T[], centre: LatLon, box: Box): { item: T; km: number }[] =>
  list.filter((p) => inBox(p, box)).map((item) => ({ item, km: distanceKm(centre, item) })).sort((a, b) => a.km - b.km);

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
