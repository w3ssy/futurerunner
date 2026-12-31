/** Kleine Helfer für die GeoJSON-Quellen der Lagekarte. */

export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
export const iso = (v: unknown): string | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

export interface Feature {
  id?: unknown;
  geometry?: { type?: unknown; coordinates?: unknown } | null;
  properties?: Record<string, unknown> | null;
}
/** Wirft bei fremdem Format, damit ein Umbau der Quelle nicht wie „keine Meldungen“ aussieht. */
export function features(input: unknown): Feature[] {
  const list = (input as { features?: unknown } | null)?.features;
  if (!Array.isArray(list)) throw new Error('Unerwartetes Format');
  return list.filter((f): f is Feature => !!f && typeof f === 'object');
}

function ring(points: unknown, digits: number): number[] {
  const out: number[] = [];
  if (!Array.isArray(points)) return out;
  const f = 10 ** digits;
  for (const p of points as unknown[]) {
    const lon = Array.isArray(p) ? num(p[0]) : null;
    const lat = Array.isArray(p) ? num(p[1]) : null;
    if (lat === null || lon === null) continue;
    const [a, o] = [Math.round(lat * f) / f, Math.round(lon * f) / f];
    if (out.at(-2) !== a || out.at(-1) !== o) out.push(a, o);
  }
  return out;
}

/** Polygone → Ringe → [lat, lon, lat, lon, …], gerundet auf `digits` Stellen (3 ≈ 100 m, 4 ≈ 10 m). */
export function polygonsOf(geometry: Feature['geometry'], digits: number): number[][][] {
  const c = geometry?.coordinates;
  const polygons = geometry?.type === 'Polygon' ? [c] : geometry?.type === 'MultiPolygon' && Array.isArray(c) ? c : [];
  return (polygons as unknown[])
    .map((poly) => (Array.isArray(poly) ? poly.map((r) => ring(r, digits)).filter((r) => r.length >= 6) : []))
    .filter((poly) => poly.length);
}
