/** Rechenteil der Live-Karte: Web-Mercator-Ausschnitt, Bewegung und Abstände. */

export interface LatLon {
  lat: number;
  lon: number;
}
/** Kartenausschnitt: Mitte und Bildpunkte je Welt-Einheit (Welt = 0…1 in Mercator). */
export interface View {
  x: number;
  y: number;
  scale: number;
}
export interface Size {
  w: number;
  h: number;
}

const RAD = Math.PI / 180;
const EARTH_KM = 40_075.017;
export const MIN_SPAN_KM = 12;
export const MAX_SPAN_KM = 380;

export const worldX = (lon: number) => (lon + 180) / 360;
export const worldY = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) / (2 * Math.PI);
export const latOf = (y: number) => (2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2) / RAD;

/** Bildpunkte je Kilometer auf der Breite der Kartenmitte. */
export const pxPerKm = (v: View) => v.scale / (EARTH_KM * Math.cos(latOf(v.y) * RAD));

/** Ausschnitt um einen Punkt, der in der kürzeren Bildseite spanKm zeigt. */
export function viewAround(p: LatLon, spanKm: number, size: Size): View {
  return { x: worldX(p.lon), y: worldY(p.lat), scale: (Math.min(size.w, size.h) / spanKm) * EARTH_KM * Math.cos(p.lat * RAD) };
}

export function toScreen(p: LatLon, v: View, size: Size): [number, number] {
  return [(worldX(p.lon) - v.x) * v.scale + size.w / 2, (worldY(p.lat) - v.y) * v.scale + size.h / 2];
}

/** Zoomen, wobei der Kartenpunkt unter (px, py) stehen bleibt. */
export function zoomAt(v: View, factor: number, px: number, py: number, size: Size): View {
  const span = Math.min(size.w, size.h) / pxPerKm(v);
  const f = span / Math.max(MIN_SPAN_KM, Math.min(MAX_SPAN_KM, span / factor));
  const scale = v.scale * f;
  const dx = px - size.w / 2;
  const dy = py - size.h / 2;
  return { x: v.x + dx / v.scale - dx / scale, y: v.y + dy / v.scale - dy / scale, scale };
}

/** Verschieben; die Mitte bleibt im Gebiet, für das es Kartendaten gibt. */
export function pan(v: View, dx: number, dy: number, center: LatLon, maxKm: number): View {
  const limit = (maxKm / (EARTH_KM * Math.cos(center.lat * RAD)));
  const cx = worldX(center.lon);
  const cy = worldY(center.lat);
  const clamp = (n: number, c: number) => Math.max(c - limit, Math.min(c + limit, n));
  return { ...v, x: clamp(v.x - dx / v.scale, cx), y: clamp(v.y - dy / v.scale, cy) };
}

export function distanceKm(a: LatLon, b: LatLon): number {
  const s = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return (EARTH_KM / Math.PI) * Math.asin(Math.sqrt(s));
}

/** So weit wird eine Position höchstens fortgeschrieben (Kurven kennt die Rechnung nicht). */
const MAX_EXTRAPOLATE_S = 60;

/** Position zum Zeitpunkt now: geradeaus mit Kurs und Tempo weitergerechnet. */
export function moved(a: LatLon & { speedMs: number; trackDeg: number; at: string }, now: number): LatLon {
  const s = Math.max(0, Math.min(MAX_EXTRAPOLATE_S, (now - Date.parse(a.at)) / 1000));
  const km = (a.speedMs * s) / 1000;
  const perDeg = EARTH_KM / 360;
  return {
    lat: a.lat + (km * Math.cos(a.trackDeg * RAD)) / perDeg,
    lon: a.lon + (km * Math.sin(a.trackDeg * RAD)) / (perDeg * Math.cos(a.lat * RAD)),
  };
}

export type AltitudeBand = 'low' | 'mid' | 'high';
export const altitudeBand = (altM: number): AltitudeBand => (altM < 3000 ? 'low' : altM < 8000 ? 'mid' : 'high');
