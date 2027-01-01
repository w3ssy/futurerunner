import type { Line } from './baseMap';

/** Art einer Warnung, abgeleitet aus ihrem Namen: DWD und NINA liefern keine gemeinsame Kennung. */
export type WarningKind = keyof typeof WARNING_ICON;

/** Linienzeichen im 16er Raster, für Karte (Path2D) und Oberfläche (SVG). */
export const WARNING_ICON = {
  wind: 'M2 6h7.5a2 2 0 1 0-2-2M2 9h10.5a2 2 0 1 1-2 2M2 12h4.5',
  snow: 'M8 2v12M2.8 5l10.4 6M13.2 5 2.8 11M6.3 2.8 8 4.5l1.7-1.7M6.3 13.2 8 11.5l1.7 1.7',
  thunder: 'M9 1.5 4 9h3.5l-1 5.5L12 6.5H8.5Z',
  rain: 'M4.5 9a2.6 2.6 0 0 1 .2-5.2 3.4 3.4 0 0 1 6.5.9A2.2 2.2 0 0 1 11.5 9ZM5.5 11l-1 3M8.5 11l-1 3M11.5 11l-1 3',
  // Auto mit Schleuderspur
  ice: 'M3.5 8l1.2-4.5h6.6L12.5 8ZM4.5 8v1.5M11.5 8v1.5M4.5 11.5c-1.5 1 1.5 2 0 3M11.5 11.5c-1.5 1 1.5 2 0 3',
  // Thermometer
  frost: 'M5.5 9V3.5a1.5 1.5 0 0 1 3 0V9a3 3 0 1 1-3 0ZM7 7v4.5M11 4h3M11 7h3',
  fog: 'M2 4h9M4 7h10M2 10h8M5 13h9',
  heat: 'M8 5a3 3 0 1 0 0 6 3 3 0 1 0 0-6M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M13 3l-1 1M4 12l-1 1',
  // Haus im Wasser
  flood: 'M4 8V5l4-3 4 3v3M1.5 10.5c1.1-1 2.2-1 3.250 0s2.2 1 3.250 0 2.2-1 3.250 0 2.2 1 3.250 0M1.5 13.5c1.1-1 2.2-1 3.250 0s2.2 1 3.250 0 2.2-1 3.250 0 2.2 1 3.250 0',
  water: 'M8 2c2.5 3.2 4 5.2 4 7.5a4 4 0 0 1-8 0C4 7.2 5.5 5.2 8 2Z',
  fire: 'M8 1.5c.5 2.5 4 4 4 8a4 4 0 0 1-8 0c0-1.8 1-2.8 1.7-4 .5 1 .9 1.5 1.5 1.7C7.8 5.5 7 3.5 8 1.5Z',
  bomb: 'M6.5 5.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9M9.5 6.5l2-2c0-2 2-2.5 3-1.5',
  chemical: 'M6 2h4M6.7 2v4L3 13.5h10L9.3 6V2M5 10h6',
  // Stecker
  outage: 'M5.5 2v3.5M10.5 2v3.5M3.5 5.5h9V8a4.5 4.5 0 0 1-9 0ZM8 12.5V15',
  other: 'M8 3v6.5M8 12.5v.5',
} as const;

export const KIND_NAME: Record<WarningKind, string> = {
  wind: 'Wind', snow: 'Schnee', thunder: 'Gewitter', rain: 'Regen', ice: 'Glätte', frost: 'Frost', fog: 'Nebel', heat: 'Hitze oder UV',
  flood: 'Hochwasser', water: 'Trinkwasser', fire: 'Brand oder Rauch', bomb: 'Kampfmittel', chemical: 'Gefahrstoff', outage: 'Ausfall', other: 'Warnung',
};

/** Die Reihenfolge zählt: „Schweres Gewitter mit Orkanböen“ ist ein Gewitter. */
const WEATHER: [RegExp, WarningKind][] = [
  [/gewitter/i, 'thunder'],
  [/schnee/i, 'snow'],
  [/glätte|glatteis/i, 'ice'],
  [/regen/i, 'rain'],
  [/böen|sturm|orkan|wind/i, 'wind'],
  [/frost/i, 'frost'],
  [/nebel/i, 'fog'],
  [/hitze|wärme|\buv/i, 'heat'],
  [/tauwetter/i, 'flood'],
];
const CIVIL: [RegExp, WarningKind][] = [
  [/trinkwasser|abkoch/i, 'water'],
  [/hochwasser|überschwemm|überflut|sturmflut/i, 'flood'],
  [/bombe|kampfmittel|blindgänger|entschärfung/i, 'bomb'],
  [/brand(?!enburg)|feuer(?!werk|wehr)|(?<!b)rauch/i, 'fire'],
  [/gefahrstoff|chemi|giftig|\bgas(?!ausfall|versorgung)/i, 'chemical'],
  [/ausfall|störung|stromversorgung|gasversorgung/i, 'outage'],
];
const find = (rules: [RegExp, WarningKind][], name: string): WarningKind => rules.find(([re]) => re.test(name))?.[1] ?? 'other';
export const weatherKind = (event: string) => find(WEATHER, event);
export const civilKind = (title: string) => find(CIVIL, title);

export interface Shape {
  id: string;
  kind: WarningKind;
  level: number;
  /** false = erst angekündigt */
  active: boolean;
  /** Teilgebiete aus Ringen in Weltkoordinaten */
  areas: Line[][];
}
export type Mark = Pick<Shape, 'kind' | 'level' | 'active'>;
/** Zeichen einer Fläche, in Weltkoordinaten. */
export interface Spot extends Mark {
  x: number;
  y: number;
  /** Abstand zum nächsten Rand der sichtbaren Fläche. */
  room: number;
}

function contains(s: Shape, x: number, y: number): boolean {
  return s.areas.some((rings) => {
    const b = rings[0].box;
    if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false;
    let inside = false;
    for (const { xy } of rings) {
      for (let i = 0, j = xy.length - 2; i < xy.length; j = i, i += 2) {
        if (xy[i + 1] > y !== xy[j + 1] > y && x < ((xy[j] - xy[i]) * (y - xy[i + 1])) / (xy[j + 1] - xy[i + 1]) + xy[i]) inside = !inside;
      }
    }
    return inside;
  });
}

/** Gleichartige Warnungen bilden zusammen eine Ebene. */
export interface WarningLayer extends Mark {
  shapes: Shape[];
  /** In der Liste ausgewählt. */
  chosen: boolean;
}

function surface(s: Shape): number {
  const ring = ({ xy }: Pick<Line, 'xy'>) => {
    let sum = 0;
    for (let i = 0, j = xy.length - 2; i < xy.length; j = i, i += 2) sum += xy[j] * xy[i + 1] - xy[i] * xy[j + 1];
    return Math.abs(sum) / 2;
  };
  return s.areas.reduce((all, [outer, ...holes]) => all + ring(outer) - holes.reduce((h, r) => h + ring(r), 0), 0);
}

/**
 * Ebenen von unten nach oben, die obere verdeckt die untere: höchste Stufe oben, dann Gültiges vor Angekündigtem,
 * dann das kleinere Gebiet, weil es im größeren sonst nicht zu sehen wäre. Eine ausgewählte Warnung liegt über allem.
 */
export function stack(shapes: Shape[], chosen: Shape | null = null): WarningLayer[] {
  const layers = new Map<string, WarningLayer & { size: number }>();
  for (const s of shapes) {
    if (s === chosen) continue;
    const key = `${s.kind}|${s.level}|${s.active}`;
    let layer = layers.get(key);
    if (!layer) layers.set(key, (layer = { kind: s.kind, level: s.level, active: s.active, shapes: [], chosen: false, size: 0 }));
    layer.shapes.push(s);
    layer.size += surface(s);
  }
  const sorted: WarningLayer[] = [...layers.values()].sort((a, b) => a.level - b.level || Number(a.active) - Number(b.active) || b.size - a.size);
  if (chosen) sorted.push({ kind: chosen.kind, level: chosen.level, active: chosen.active, shapes: [chosen], chosen: true });
  return sorted;
}

/** Oberste Warnung an einem Punkt. */
export function topAt(layers: WarningLayer[], x: number, y: number): Shape | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const hit = layers[i].shapes.find((s) => contains(s, x, y));
    if (hit) return hit;
  }
  return null;
}

/** Rasterweite zum Suchen der Zeichenplätze, gut 1 km in Deutschland. */
const CELL = 5e-5;
/** Große Flächen bekommen in diesem Abstand ein weiteres Zeichen, damit beim Hineinzoomen eines im Bild bleibt. */
const REPEAT_PX = 380;
/** Platz um ein Zeichen; kleinere Flächen bekommen ihres erst beim Hineinzoomen. */
const ROOM_PX = 11;

/** Je sichtbarer Fläche ein Zeichen, möglichst weit weg von ihrem Rand. Die Plätze hängen nicht vom Ausschnitt ab. */
export class WarningSpots {
  /** Mögliche Plätze je zusammenhängender Fläche, der mit dem meisten Platz zuerst. */
  private readonly regions: Spot[][];
  private zoom = NaN;
  private spots: Spot[] = [];

  constructor(layers: WarningLayer[]) {
    this.regions = regionsOf(layers);
  }

  at(scale: number): Spot[] {
    const zoom = Math.floor(2 * Math.log2(scale));
    if (zoom === this.zoom) return this.spots;
    this.zoom = zoom;
    const px = 2 ** (zoom / 2);
    this.spots = this.regions.flatMap((region) => {
      const chosen: Spot[] = [];
      for (const s of region) {
        if (s.room * px < ROOM_PX) break;
        if (chosen.every((c) => Math.hypot(c.x - s.x, c.y - s.y) * px >= REPEAT_PX)) chosen.push(s);
      }
      return chosen;
    });
    return this.spots;
  }
}

function regionsOf(layers: WarningLayer[]): Spot[][] {
  const boxes = layers.flatMap((l) => l.shapes.flatMap((s) => s.areas.map(([outer]) => outer.box)));
  if (!boxes.length) return [];
  // Ein Feld Rand ringsum erspart Prüfungen an den Kanten
  const min = (i: 0 | 1) => Math.floor(boxes.reduce((m, b) => Math.min(m, b[i]), Infinity) / CELL) - 1;
  const max = (i: 2 | 3) => Math.ceil(boxes.reduce((m, b) => Math.max(m, b[i]), -Infinity) / CELL) + 1;
  const [x0, y0] = [min(0), min(1)];
  const [w, h] = [max(2) - x0 + 1, max(3) - y0 + 1];
  /** Nummer der obersten Ebene, 0 = keine. */
  const top = new Uint16Array(w * h);
  layers.forEach((l, n) => {
    for (const s of l.shapes) for (const rings of s.areas) fillCells(top, w, x0, y0, rings, n + 1);
  });

  // Abstand zur nächsten anderen Ebene in zwei Durchgängen (gerade 1, schräg 1,4)
  const room = new Float32Array(w * h);
  const sweep = (from: number, to: number, step: 1 | -1) => {
    for (let i = from; i !== to; i += step) {
      if (!top[i]) continue;
      let d = step === 1 ? Infinity : room[i];
      for (const [o, cost] of [[-1, 1], [-w, 1], [-w - 1, 1.4], [-w + 1, 1.4]]) {
        const j = i + o * step;
        d = Math.min(d, (top[j] === top[i] ? room[j] : 0) + cost);
      }
      room[i] = d;
    }
  };
  sweep(w, w * (h - 1), 1);
  sweep(w * (h - 1) - 1, w - 1, -1);

  const regions: Spot[][] = [];
  const seen = new Uint8Array(w * h);
  for (let start = 0; start < top.length; start++) {
    if (!top[start] || seen[start]) continue;
    const { kind, level, active } = layers[top[start] - 1];
    const cells = [start];
    seen[start] = 1;
    for (let c = 0; c < cells.length; c++) {
      for (const o of [-1, 1, -w, w]) {
        const j = cells[c] + o;
        if (seen[j] || top[j] !== top[start]) continue;
        seen[j] = 1;
        cells.push(j);
      }
    }
    cells.sort((a, b) => room[b] - room[a]);
    regions.push(cells.map((i) => ({ x: (x0 + (i % w) + 0.5) * CELL, y: (y0 + Math.floor(i / w) + 0.5) * CELL, room: room[i] * CELL, kind, level, active })));
  }
  return regions;
}

/** Füllt alle Felder, deren Mitte im Gebiet liegt (gerade/ungerade, Löcher bleiben frei). */
function fillCells(grid: Uint16Array, w: number, x0: number, y0: number, rings: Line[], value: number) {
  const rows = new Map<number, number[]>();
  for (const { xy } of rings) {
    for (let i = 0, j = xy.length - 2; i < xy.length; j = i, i += 2) {
      const [ax, ay, bx, by] = [xy[j] / CELL - x0, xy[j + 1] / CELL - y0, xy[i] / CELL - x0, xy[i + 1] / CELL - y0];
      for (let row = Math.ceil(Math.min(ay, by) - 0.5); row + 0.5 < Math.max(ay, by); row++) {
        const x = ax + ((row + 0.5 - ay) / (by - ay)) * (bx - ax);
        const list = rows.get(row);
        if (list) list.push(x);
        else rows.set(row, [x]);
      }
    }
  }
  for (const [row, xs] of rows) {
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const [from, to] = [Math.ceil(xs[i] - 0.5), Math.ceil(xs[i + 1] - 0.5)];
      if (to > from) grid.fill(value, row * w + from, row * w + to);
    }
  }
}
