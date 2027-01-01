import mapUrl from '../assets/map/world-map.json?url';
import { decode, FONT, trace, type BaseMap, type LabelSpace, type Line } from './baseMap';
import { REGION, toScreen, worldX, worldY, zoomLevel, type LatLon, type Size, type View } from './geo';

/** Grobe Weltkarte aus scripts/build-world.mjs (Natural Earth). */
interface RawWorld {
  scale: number;
  land: number[][];
  lakes: number[][];
  borders: number[][];
  countries: Label[];
  places: Label[];
}
/** zoom = Zoomstufe, ab der die Beschriftung erscheint. */
type Label = LatLon & { name: string; zoom: number };
export type WorldMap = Record<'land' | 'lakes' | 'borders', Line[]> & Pick<RawWorld, 'countries' | 'places'>;

const SEA = '#0b2029';
const LAND = '#071015';
export const COAST = 'rgba(95, 160, 185, 0.6)';
/** Ab hier füllt ein Land das Bild, sein Name stört dann nur. */
const COUNTRY_MAX_ZOOM = 7;

let pending: Promise<WorldMap> | null = null;
/** Wird erst mit der großen Karte geladen; nach einem Fehler ist ein neuer Versuch möglich. */
export function loadWorldMap(): Promise<WorldMap> {
  pending ??= fetch(mapUrl)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<RawWorld>;
    })
    .then((raw) => {
      const lines = (l: number[][]) => l.map((x) => decode(x, raw.scale));
      return { land: lines(raw.land), lakes: lines(raw.lakes), borders: lines(raw.borders), countries: raw.countries, places: raw.places };
    })
    .catch((err: unknown) => {
      pending = null;
      throw err;
    });
  return pending;
}

/** Datengebiet in Bildpunkten: links, oben, Breite, Höhe. */
function regionRect(v: View, size: Size): [number, number, number, number] {
  const [s, w, n, e] = REGION;
  const [x0, y0] = toScreen({ lat: n, lon: w }, v, size);
  const [x1, y1] = toScreen({ lat: s, lon: e }, v, size);
  return [x0, y0, x1 - x0, y1 - y0];
}

/** Meer und Land als Flächen, unter Radar und Warnungen. */
export function drawWorldGround(ctx: CanvasRenderingContext2D, world: WorldMap, v: View, size: Size) {
  ctx.fillStyle = SEA;
  ctx.fillRect(0, 0, size.w, size.h);
  trace(ctx, world.land, v, size);
  ctx.fillStyle = LAND;
  ctx.fill('evenodd');
  trace(ctx, world.lakes, v, size);
  ctx.fillStyle = SEA;
  ctx.fill('evenodd');
}

/** Küsten und Grenzen; im Datengebiet übernimmt die genaue Karte, außer in der Übersicht. */
export function drawWorldLines(ctx: CanvasRenderingContext2D, world: WorldMap, v: View, size: Size, overview: boolean) {
  ctx.save();
  if (!overview) {
    ctx.beginPath();
    ctx.rect(0, 0, size.w, size.h);
    ctx.rect(...regionRect(v, size));
    ctx.clip('evenodd');
  }
  // Durchgezogen: Gestrichelt wären die langen Linien beim Hineinzoomen sehr langsam
  trace(ctx, world.land, v, size);
  ctx.strokeStyle = COAST;
  ctx.lineWidth = 1;
  ctx.stroke();
  trace(ctx, world.borders, v, size);
  ctx.strokeStyle = 'rgba(242, 234, 216, 0.28)';
  ctx.stroke();
  ctx.restore();
}

/** Zeichnen auf das Gebiet der genauen Karte begrenzen; dort endet sie mit Schnittkanten. */
export function clipRegion(ctx: CanvasRenderingContext2D, v: View, size: Size) {
  ctx.beginPath();
  ctx.rect(...regionRect(v, size));
  ctx.clip();
}

/** Genauere Küsten und Seen im Datengebiet; Deutschland etwas heller, weil es nur dort alle Live-Daten gibt. */
export function drawGround(ctx: CanvasRenderingContext2D, map: Pick<BaseMap, 'land' | 'lakes' | 'germany'>, v: View, size: Size) {
  ctx.save();
  clipRegion(ctx, v, size);
  ctx.fillStyle = SEA;
  ctx.fillRect(0, 0, size.w, size.h);
  for (const [lines, color] of [[map.land, LAND], [map.germany, 'rgba(242, 234, 216, 0.05)'], [map.lakes, SEA]] as const) {
    trace(ctx, lines, v, size);
    ctx.fillStyle = color;
    ctx.fill('evenodd');
  }
  ctx.restore();
}

/** Deutsche Grenze: Außerhalb heißt „leer“ nicht „nichts los“. */
export function drawOutline(ctx: CanvasRenderingContext2D, germany: Line[], v: View, size: Size) {
  trace(ctx, germany, v, size);
  ctx.strokeStyle = 'rgba(255, 154, 46, 0.6)';
  ctx.lineWidth = 1.3;
  ctx.stroke();
}

/** Länder und Städte; im Datengebiet nur in der Übersicht, sonst stehen dort die Orte der genauen Karte. */
export function drawWorldLabels(ctx: CanvasRenderingContext2D, world: WorldMap, v: View, size: Size, labels: LabelSpace, overview: boolean) {
  const z = zoomLevel(v);
  const [s, w, n, e] = REGION;
  const onScreen = (p: LatLon): [number, number] | null => {
    if (!overview && p.lat > s && p.lat < n && p.lon > w && p.lon < e) return null;
    const x = (worldX(p.lon) - v.x) * v.scale + size.w / 2;
    const y = (worldY(p.lat) - v.y) * v.scale + size.h / 2;
    return x < 4 || y < 8 || x > size.w - 4 || y > size.h - 8 ? null : [x, y];
  };
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = `600 13px ${FONT}`;
  ctx.fillStyle = 'rgba(207, 238, 248, 0.62)';
  for (const c of z < COUNTRY_MAX_ZOOM ? world.countries : []) {
    if (c.zoom > z + 0.5) break;
    const at = onScreen(c);
    if (!at) continue;
    const text = c.name.toLocaleUpperCase('de-DE');
    const width = ctx.measureText(text).width;
    if (labels.claim(at[0] - width / 2 - 4, at[1] - 9, width + 8, 18)) ctx.fillText(text, at[0], at[1]);
  }
  ctx.textAlign = 'left';
  ctx.font = `500 13px ${FONT}`;
  for (const p of world.places) {
    if (p.zoom > z + 0.5) break;
    const at = onScreen(p);
    if (!at || !labels.claim(at[0] - 4, at[1] - 8, ctx.measureText(p.name).width + 14, 16)) continue;
    ctx.fillStyle = 'rgba(242, 234, 216, 0.55)';
    ctx.fillRect(at[0] - 1.5, at[1] - 1.5, 3, 3);
    ctx.fillStyle = 'rgba(242, 234, 216, 0.72)';
    ctx.fillText(p.name, at[0] + 6, at[1] + 0.5);
  }
}
