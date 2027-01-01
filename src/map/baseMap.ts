import mapUrl from '../assets/map/base-map.json?url';
import type { Layers } from './layers';
import { clipRegion, drawGround, drawOutline, drawWorldGround, drawWorldLabels, drawWorldLines, COAST, type WorldMap } from './worldMap';
import { isOverview, pxPerKm, toScreen, worldX, worldY, type LatLon, type Size, type View } from './geo';

/** Kartengrundlage aus scripts/build-map.mjs (OpenStreetMap, Küsten und Seen Natural Earth), Linien als ganzzahlige Differenzen. */
interface RawMap {
  licence: string;
  scale: number;
  rhine: number[][];
  rivers: number[][];
  roads: number[][];
  land: number[][];
  lakes: number[][];
  /** Umriss Deutschlands samt Küstenmeer */
  germany: number[][];
  countries: number[][];
  states: number[][];
  city: number[][];
  runways: number[][];
  airports: (LatLon & { code: string; main?: boolean })[];
  places: (LatLon & { name: string; rank: number })[];
}
/** Linie in Welt-Koordinaten mit Umgrenzung, damit Unsichtbares übersprungen wird. */
export interface Line {
  xy: Float64Array;
  box: [number, number, number, number];
}
type LineLayer = 'rhine' | 'rivers' | 'roads' | 'land' | 'lakes' | 'germany' | 'countries' | 'states' | 'city' | 'runways';
export type BaseMap = Record<LineLayer, Line[]> & Pick<RawMap, 'airports' | 'places'> & { germanyAreas: number[][][] };

export function decode(raw: number[], scale: number): Line {
  const xy = new Float64Array(raw.length);
  const box: Line['box'] = [Infinity, Infinity, -Infinity, -Infinity];
  let lat = 0;
  let lon = 0;
  for (let i = 0; i < raw.length; i += 2) {
    lat += raw[i];
    lon += raw[i + 1];
    const x = (xy[i] = worldX(lon / scale));
    const y = (xy[i + 1] = worldY(lat / scale));
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return { xy, box };
}

/** Linie als [lat, lon, lat, lon, …] in Grad, wie die Flächen der Warnungen. */
function degrees(raw: number[], scale: number): number[] {
  const out: number[] = [];
  raw.forEach((d, i) => out.push((i > 1 ? out[i - 2] : 0) + d));
  return out.map((v) => v / scale);
}

let pending: Promise<BaseMap> | null = null;
/** Lädt die Karte einmal je Seite; nach einem Fehler ist ein neuer Versuch möglich. */
export function loadBaseMap(): Promise<BaseMap> {
  pending ??= fetch(mapUrl)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<RawMap>;
    })
    .then((raw) => {
      const lines = (k: LineLayer) => raw[k].map((l) => decode(l, raw.scale));
      return {
        rhine: lines('rhine'),
        rivers: lines('rivers'),
        roads: lines('roads'),
        land: lines('land'),
        lakes: lines('lakes'),
        germany: lines('germany'),
        germanyAreas: raw.germany.map((l) => [degrees(l, raw.scale)]),
        countries: lines('countries'),
        states: lines('states'),
        city: lines('city'),
        runways: lines('runways'),
        airports: raw.airports,
        places: raw.places,
      };
    })
    .catch((err: unknown) => {
      pending = null;
      throw err;
    });
  return pending;
}

export function trace(ctx: CanvasRenderingContext2D, lines: Line[], v: View, size: Size) {
  const hw = size.w / 2 / v.scale;
  const hh = size.h / 2 / v.scale;
  ctx.beginPath();
  for (const { xy, box } of lines) {
    if (box[2] < v.x - hw || box[0] > v.x + hw || box[3] < v.y - hh || box[1] > v.y + hh) continue;
    for (let i = 0; i < xy.length; i += 2) {
      const px = (xy[i] - v.x) * v.scale + size.w / 2;
      const py = (xy[i + 1] - v.y) * v.scale + size.h / 2;
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    }
  }
}

/** Belegte Flächen, damit sich Beschriftungen nicht überdecken. */
export class LabelSpace {
  private boxes: [number, number, number, number][] = [];
  claim(x: number, y: number, w: number, h: number): boolean {
    if (this.boxes.some((b) => x < b[2] && x + w > b[0] && y < b[3] && y + h > b[1])) return false;
    this.boxes.push([x, y, x + w, y + h]);
    return true;
  }
}

const RINGS_KM = [25, 50, 100, 150];
/** Darunter (Bildpunkte je km) ist etwa halb Deutschland zu sehen: nur Großes zeichnen, Städte vor Flughäfen. */
const WIDE_PX_PER_KM = 2;
/** Erst ab hier ist Platz für die vielen kleinen Flugplätze. */
const AIRFIELD_PX_PER_KM = 6;
export const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

/** world fehlt im kleinen Feld und solange die Weltkarte lädt. */
export function drawBase(ctx: CanvasRenderingContext2D, map: BaseMap, world: WorldMap | null, v: View, size: Size, home: LatLon, compact: boolean, layers: Layers, underlay: () => void) {
  const km = pxPerKm(v);
  const overview = !compact && isOverview(v);
  // Klein bleibt der Grund frei, damit das Stadtbild durchscheint
  ctx.clearRect(0, 0, size.w, size.h);
  if (!compact) {
    ctx.fillStyle = '#071015';
    ctx.fillRect(0, 0, size.w, size.h);
  }
  if (world) drawWorldGround(ctx, world, v, size);
  if (!compact && !overview) drawGround(ctx, map, v, size);
  underlay();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (world) drawWorldLines(ctx, world, v, size, overview);
  if (overview) {
    const labels = new LabelSpace();
    drawOutline(ctx, map.germany, v, size);
    if (world && layers.places) drawWorldLabels(ctx, world, v, size, labels, true);
    return;
  }

  const stroke = (lines: Line[], color: string, width: number, dash: number[] = []) => {
    trace(ctx, lines, v, size);
    ctx.setLineDash(dash);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.setLineDash([]);
  };

  trace(ctx, map.city, v, size);
  ctx.fillStyle = 'rgba(255, 154, 46, 0.07)';
  ctx.fill();
  if (!compact) {
    ctx.save();
    clipRegion(ctx, v, size);
    stroke(map.land, COAST, 1);
    ctx.restore();
  }
  stroke(map.states, 'rgba(242, 234, 216, 0.16)', 1, [4, 4]);
  stroke(map.countries, 'rgba(242, 234, 216, 0.42)', 1.2, [8, 3, 2, 3]);
  drawOutline(ctx, map.germany, v, size);
  stroke(map.rivers, '#1d4a5c', Math.max(0.8, Math.min(3, km * 0.06)));
  // Der Rhein ist bei Köln rund 350 m breit
  stroke(map.rhine, '#2b7590', Math.max(1.6, km * 0.35));
  if (layers.roads) stroke(map.roads, 'rgba(201, 193, 174, 0.3)', Math.max(0.6, Math.min(2.2, km * 0.12)));
  stroke(map.city, 'rgba(255, 154, 46, 0.5)', 1);
  if (km > WIDE_PX_PER_KM) stroke(map.runways, '#e8e0cc', Math.max(1.4, km * 0.06));

  // Entfernungsringe um den Standort
  const [hx, hy] = toScreen(home, v, size);
  ctx.textBaseline = 'middle';
  for (const r of layers.rings ? RINGS_KM : []) {
    const px = r * km;
    if (px < 24) continue;
    ctx.beginPath();
    ctx.arc(hx, hy, px, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(207, 238, 248, 0.13)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Flughäfen und Orte; kleinere erst beim Hineinzoomen
  const labels = new LabelSpace();
  const label = (p: LatLon, text: string, font: string, color: string, dot: string | null) => {
    const [x, y] = toScreen(p, v, size);
    if (x < 4 || y < 8 || x > size.w - 4 || y > size.h - 8) return;
    ctx.font = font;
    ctx.textAlign = 'left';
    const w = ctx.measureText(text).width;
    if (!labels.claim(x - 4, y - 8, w + 14, 16)) return;
    if (dot) {
      ctx.fillStyle = dot;
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x + 6, y + 0.5);
  };
  const airportFont = `600 12px "IBM Plex Mono", monospace`;
  if (compact) {
    for (const code of layers.places ? ['CGN', 'DUS'] : []) {
      const a = map.airports.find((p) => p.code === code);
      if (a) label(a, code, airportFont, '#cfeef8', '#cfeef8');
    }
    return;
  }
  const wide = km < WIDE_PX_PER_KM;
  const airportLabels = () => {
    for (const a of map.airports) if (layers.places && (a.main || km > AIRFIELD_PX_PER_KM)) label(a, a.code, airportFont, '#cfeef8', '#cfeef8');
  };
  if (!wide) airportLabels();
  const maxRank = km > 28 ? 3 : km > 9 ? 2 : km > 4.5 ? 1 : 0;
  for (const p of map.places) {
    if (!layers.places || p.rank > maxRank) continue;
    const big = p.rank === 0;
    label(p, p.name, `${big ? 600 : 500} ${big ? 15 : 13}px ${FONT}`, big ? 'rgba(242, 234, 216, 0.85)' : 'rgba(242, 234, 216, 0.6)', 'rgba(242, 234, 216, 0.55)');
  }
  if (wide) airportLabels();
  ctx.font = `500 12px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(207, 238, 248, 0.6)';
  for (const r of layers.rings ? RINGS_KM : []) {
    const y = hy - r * km - 8;
    if (r * km >= 24 && labels.claim(hx - 20, y - 8, 40, 16)) ctx.fillText(`${r} km`, hx, y);
  }
  if (world && layers.places) drawWorldLabels(ctx, world, v, size, labels, false);
}
