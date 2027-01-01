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
/** Gebiet der Live-Daten [Süd, West, Nord, Ost], wie BBOX in scripts/build-map.mjs und hazards.bbox im Server. */
export const REGION = [49.5, 4.6, 52.4, 9.4] as const;
/** Schmaler als so viele Bildpunkte zeigt die Karte das Gebiet nur noch als Rahmen. */
const OVERVIEW_PX = 160;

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

/** Die Welt ohne Antarktis, in Mercator. */
const WORLD = { x0: 0, x1: 1, y0: worldY(83.7), y1: worldY(-58) };
/** Kleinster Maßstab: Die ganze Welt passt ins Bild. */
export const minScale = (size: Size) => Math.min(size.w, size.h / (WORLD.y1 - WORLD.y0));
export const worldView = (size: Size): View => ({ x: 0.5, y: (WORLD.y0 + WORLD.y1) / 2, scale: minScale(size) });

/** Zoomstufe wie bei Kartendiensten: 0 = Welt auf 256 Bildpunkten. */
export const zoomLevel = (v: View) => Math.log2(v.scale / 256);
/** So weit weg, dass Flugzeuge und Messpunkte nur noch ein Haufen wären. */
export const isOverview = (v: View) => ((REGION[3] - REGION[1]) / 360) * v.scale < OVERVIEW_PX;
export function inView(p: LatLon, v: View, size: Size): boolean {
  const [x, y] = toScreen(p, v, size);
  return x >= 0 && y >= 0 && x <= size.w && y <= size.h;
}

/** Hält die Karte im Bild: Ränder der Welt bleiben außen, was ganz hineinpasst, steht mittig. */
export function clampView(v: View, size: Size): View {
  const fit = (c: number, from: number, to: number, px: number) => {
    const half = px / 2 / v.scale;
    return to - from <= 2 * half ? (from + to) / 2 : Math.max(from + half, Math.min(to - half, c));
  };
  return { ...v, x: fit(v.x, WORLD.x0, WORLD.x1, size.w), y: fit(v.y, WORLD.y0, WORLD.y1, size.h) };
}

/** Zoomen, wobei der Kartenpunkt unter (px, py) stehen bleibt. */
export function zoomAt(v: View, factor: number, px: number, py: number, size: Size): View {
  const span = Math.min(size.w, size.h) / pxPerKm(v);
  const scale = Math.max(minScale(size), v.scale * (span / Math.max(MIN_SPAN_KM, span / factor)));
  const dx = px - size.w / 2;
  const dy = py - size.h / 2;
  return { x: v.x + dx / v.scale - dx / scale, y: v.y + dy / v.scale - dy / scale, scale };
}

/** Verschieben bis an den Rand der Welt. */
export const pan = (v: View, dx: number, dy: number, size: Size): View => clampView({ ...v, x: v.x - dx / v.scale, y: v.y - dy / v.scale }, size);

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
