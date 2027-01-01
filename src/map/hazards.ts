import type { CivilWarning, Earthquake, HazardsPayload, RadiationStation, WeatherWarning } from '../../shared/types';
import { trace, type Line } from './baseMap';
import { latOf, pxPerKm, toScreen, worldX, worldY, type LatLon, type Size, type View } from './geo';
import { covers, RADIATION_USUAL_MAX, type Layers } from './layers';
import { civilKind, stack, topAt, WARNING_ICON, WarningSpots, weatherKind, type WarningKind, type WarningLayer } from './warningKinds';

/** Farben der DWD-Warnstufen, für den dunklen Grund leicht aufgehellt. */
export const WARNING_COLOR: Record<WeatherWarning['level'], string> = { 1: '#ffe14d', 2: '#ff9d2e', 3: '#ff5a4a', 4: '#d07bff' };
export const WARNING_LABEL: Record<WeatherWarning['level'], string> = { 1: 'Stufe 1', 2: 'Stufe 2 (markant)', 3: 'Stufe 3 (Unwetter)', 4: 'Stufe 4 (extrem)' };
/** NINA in eigener Farbe, damit sich die Flächen von Unwettern unterscheiden; ab „Gefahr“ rot. */
export const CIVIL_COLOR: Record<CivilWarning['level'], string> = { 1: '#7fd0ff', 2: '#7fd0ff', 3: '#ff5a4a', 4: '#ff5a4a' };
export const CIVIL_LABEL: Record<CivilWarning['level'], string> = { 1: 'Gefahreninformation', 2: 'Warnung', 3: 'Gefahr', 4: 'Extreme Gefahr' };
const QUAKE = '#f48fd0';
const radiationColor = (v: number) => (v > RADIATION_USUAL_MAX ? '#ff6b52' : '#8be0bd');
const micro = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
export const mag = (m: number) => m.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const dose = (v: number) => `${micro.format(v)} µSv/h`;
const quakeRadius = (m: number) => 4 + Math.max(0, m) * 3.5;

type Area = { areas: number[][][] };
/** Umrechnung in Weltkoordinaten nur einmal je Datenstand; je Teilgebiet der Außenring zuerst. */
const worldCache = new WeakMap<Area, Line[][]>();
function world(w: Area): Line[][] {
  let areas = worldCache.get(w);
  if (!areas) {
    areas = w.areas.map((rings) =>
      rings.map((r) => {
        const xy = new Float64Array(r.length);
        const box: Line['box'] = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < r.length; i += 2) {
          const x = (xy[i] = worldX(r[i + 1]));
          const y = (xy[i + 1] = worldY(r[i]));
          box[0] = Math.min(box[0], x);
          box[1] = Math.min(box[1], y);
          box[2] = Math.max(box[2], x);
          box[3] = Math.max(box[3], y);
        }
        return { xy, box };
      }),
    );
    worldCache.set(w, areas);
  }
  return areas;
}

const DARK = '#071015';
/** Path2D gibt es nur im Browser, daher erst beim Zeichnen anlegen. */
const icons = new Map<WarningKind, Path2D>();
function drawIcon(ctx: CanvasRenderingContext2D, kind: WarningKind, x: number, y: number, px: number, color: string) {
  let path = icons.get(kind);
  if (!path) icons.set(kind, (path = new Path2D(WARNING_ICON[kind])));
  ctx.save();
  ctx.translate(x - px / 2, y - px / 2);
  ctx.scale(px / 16, px / 16);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.7;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.stroke(path);
  ctx.restore();
}

/** Je Datenstand, Auswahl und Minute: Angekündigtes wird gültig, Abgelaufenes verschwindet. */
let stacked: { items: WeatherWarning[]; selected: string | null; minute: number; layers: WarningLayer[]; spots: WarningSpots } | null = null;
function stackOf(items: WeatherWarning[], selected: string | null, now: number) {
  const minute = Math.floor(now / 60_000);
  if (stacked?.items !== items || stacked.minute !== minute || stacked.selected !== selected) {
    const list = items
      .filter((w) => Date.parse(w.expires) > now)
      .map((w) => ({ id: w.id, kind: weatherKind(w.event), level: w.level, active: Date.parse(w.onset) <= now, areas: world(w) }));
    const layers = stack(list, list.find((s) => s.id === selected) ?? null);
    stacked = { items, selected, minute, layers, spots: new WarningSpots(layers) };
  }
  return stacked;
}

let sheet: HTMLCanvasElement | null = null;
/**
 * Warnflächen als Ebenen: Jede löscht erst, was unter ihr liegt, damit sich die Farben nicht mischen.
 * Gültige sind kräftig, angekündigte blass mit gestricheltem Rand.
 */
export function drawWarnings(ctx: CanvasRenderingContext2D, items: WeatherWarning[], v: View, size: Size, now: number, selected: string | null) {
  const { layers } = stackOf(items, selected, now);
  if (!layers.length) return;
  sheet ??= document.createElement('canvas');
  const { width, height } = ctx.canvas;
  if (sheet.width !== width || sheet.height !== height) [sheet.width, sheet.height] = [width, height];
  const c = sheet.getContext('2d')!;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, width, height);
  c.setTransform(ctx.getTransform());
  for (const l of layers) {
    c.fillStyle = c.strokeStyle = WARNING_COLOR[l.level as WeatherWarning['level']];
    // Erst alle Ränder, dann die Flächen: So bleibt nur der äußere Umriss der ganzen Ebene stehen
    c.globalAlpha = l.chosen ? 1 : l.active ? 0.8 : 0.5;
    c.lineWidth = l.chosen ? 5 : 3;
    c.setLineDash(l.active ? [] : [5, 5]);
    for (const s of l.shapes) {
      trace(c, s.areas.flat(), v, size);
      c.stroke();
    }
    for (const s of l.shapes) {
      trace(c, s.areas.flat(), v, size);
      c.globalCompositeOperation = 'destination-out';
      c.globalAlpha = 1;
      c.fill('evenodd');
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = l.chosen ? 0.32 : l.active ? 0.17 : 0.08;
      c.fill('evenodd');
    }
  }
  c.setLineDash([]);
  c.globalAlpha = 1;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(sheet, 0, 0);
  ctx.restore();
}

const visible = (x: number, y: number, size: Size) => x > -40 && y > -40 && x < size.w + 40 && y < size.h + 40;

/** Rundes Zeichen in einer Warnfläche: gültig ausgefüllt, angekündigt nur umrandet. */
function drawBadge(ctx: CanvasRenderingContext2D, kind: WarningKind, x: number, y: number, v: View, color: string, active: boolean, selected: boolean) {
  // Weit weg liegen viele Gebiete dicht beieinander
  const r = pxPerKm(v) < 3 ? 9 : 12;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = active ? color : DARK;
  ctx.strokeStyle = selected ? '#fff7e8' : active ? DARK : color;
  ctx.lineWidth = selected ? 2.5 : 1.5;
  ctx.fill();
  ctx.stroke();
  drawIcon(ctx, kind, x, y, r * 1.35, active ? DARK : color);
}

/** Je sichtbarer Warnfläche ein Zeichen für die Art. */
export function drawWarningMarks(ctx: CanvasRenderingContext2D, items: WeatherWarning[], v: View, size: Size, now: number, selected: string | null) {
  for (const s of stackOf(items, selected, now).spots.at(v.scale)) {
    const x = (s.x - v.x) * v.scale + size.w / 2;
    const y = (s.y - v.y) * v.scale + size.h / 2;
    if (visible(x, y, size)) drawBadge(ctx, s.kind, x, y, v, WARNING_COLOR[s.level as WeatherWarning['level']], s.active, false);
  }
}

/** Unwetterwarnung unter dem Zeiger: die oberste, also die sichtbare. */
export const hitWarning = (items: WeatherWarning[], selected: string | null, px: number, py: number, v: View, size: Size, now: number): string | null =>
  topAt(stackOf(items, selected, now).layers, v.x + (px - size.w / 2) / v.scale, v.y + (py - size.h / 2) / v.scale)?.id ?? null;

/** Umriss in Weltkoordinaten: [links, oben, rechts, unten] des größten Teilgebiets. */
const boxCache = new WeakMap<CivilWarning, [number, number, number, number]>();
function mainBox(w: CivilWarning) {
  let best = boxCache.get(w);
  if (!best) {
    let max = -1;
    for (const [{ box: b }] of world(w)) {
      const area = (b[2] - b[0]) * (b[3] - b[1]);
      if (area > max) [max, best] = [area, b];
    }
    boxCache.set(w, best!);
  }
  return best!;
}
function civilMark(w: CivilWarning, v: View, size: Size): [number, number] {
  const [l, t, r, b] = mainBox(w);
  return [((l + r) / 2 - v.x) * v.scale + size.w / 2, ((t + b) / 2 - v.y) * v.scale + size.h / 2];
}

/** NINA: Fläche plus rundes Zeichen (im kleinen Feld ein Dreieck), weil manche Gebiete auf der Karte nur wenige Pixel groß sind. */
export function drawCivil(ctx: CanvasRenderingContext2D, list: CivilWarning[], v: View, size: Size, compact: boolean, selected: string | null) {
  for (const w of list) {
    const active = w.id === selected;
    ctx.fillStyle = ctx.strokeStyle = CIVIL_COLOR[w.level];
    trace(ctx, world(w).flat(), v, size);
    ctx.globalAlpha = active ? 0.3 : 0.16;
    ctx.fill('evenodd');
    ctx.globalAlpha = active ? 1 : 0.8;
    ctx.lineWidth = active ? 2.5 : 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (const w of list) {
    const [x, y] = civilMark(w, v, size);
    if (!compact) {
      drawBadge(ctx, civilKind(w.title), x, y, v, CIVIL_COLOR[w.level], true, w.id === selected);
      continue;
    }
    const r = 5;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y + r * 0.75);
    ctx.lineTo(x - r, y + r * 0.75);
    ctx.closePath();
    ctx.fillStyle = CIVIL_COLOR[w.level];
    ctx.strokeStyle = w.id === selected ? '#fff7e8' : '#071015';
    ctx.lineWidth = w.id === selected ? 2.5 : 1.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.fill();
  }
}

/** Warnung unter dem Zeiger: Zeichen vor Fläche, bei mehreren Flächen die kleinste. */
export function hitCivil(list: CivilWarning[], px: number, py: number, v: View, size: Size, reach: number): string | null {
  const near = list
    .map((w) => ({ w, d: Math.hypot(...(civilMark(w, v, size).map((c, i) => c - (i ? py : px)) as [number, number])) }))
    .filter((x) => x.d < reach)
    .sort((a, b) => a.d - b.d)[0];
  if (near) return near.w.id;
  const p = { lat: latOf(v.y + (py - size.h / 2) / v.scale), lon: (v.x + (px - size.w / 2) / v.scale) * 360 - 180 };
  const area = (w: CivilWarning) => {
    const [l, t, r, b] = mainBox(w);
    return (r - l) * (b - t);
  };
  return list.filter((w) => covers(w, p)).sort((a, b) => area(a) - area(b))[0]?.id ?? null;
}

export function drawPoints(ctx: CanvasRenderingContext2D, h: HazardsPayload, layers: Layers, v: View, size: Size, compact: boolean, selected: string | null) {
  const mark = (x: number, y: number, r: number) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#fff7e8';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  };
  ctx.font = '600 12px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (layers.radiation) {
    const values = !compact && pxPerKm(v) > 14;
    for (const s of h.radiation.items) {
      const [x, y] = toScreen(s, v, size);
      if (!visible(x, y, size)) continue;
      ctx.fillStyle = radiationColor(s.value);
      // Raute, damit Messstellen nicht wie Orte aussehen
      const r = compact ? 1.8 : pxPerKm(v) < 3 ? 2.2 : 4;
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.fill();
      if (values) ctx.fillText(micro.format(s.value), x, y - 11);
      if (s.id === selected) mark(x, y, 10);
    }
  }
  if (layers.quakes) {
    for (const q of h.quakes.items) {
      const [x, y] = toScreen(q, v, size);
      if (!visible(x, y, size)) continue;
      const r = quakeRadius(q.magnitude) * (compact ? 0.5 : 1);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = ctx.strokeStyle = QUAKE;
      ctx.globalAlpha = 0.25;
      ctx.fill();
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (!compact && (q.magnitude >= 1.5 || pxPerKm(v) > 14)) ctx.fillText(mag(q.magnitude), x, y - r - 8);
      if (q.id === selected) mark(x, y, r + 5);
    }
  }
}

export type HazardPoint = { kind: 'quake'; item: Earthquake } | { kind: 'radiation'; item: RadiationStation };

/** Alle anklickbaren Punkte der eingeschalteten Ebenen. */
export function hazardPoints(h: HazardsPayload | null, layers: Layers): HazardPoint[] {
  if (!h) return [];
  return [
    ...(layers.quakes ? h.quakes.items.map((item) => ({ kind: 'quake' as const, item })) : []),
    ...(layers.radiation ? h.radiation.items.map((item) => ({ kind: 'radiation' as const, item })) : []),
  ];
}
export function hitPoint(points: { item: LatLon & { id: string } }[], px: number, py: number, v: View, size: Size, reach: number): string | null {
  let best: string | null = null;
  let min = reach;
  for (const { item } of points) {
    const [x, y] = toScreen(item, v, size);
    const d = Math.hypot(x - px, y - py);
    if (d < min) [min, best] = [d, item.id];
  }
  return best;
}
