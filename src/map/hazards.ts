import type { CivilWarning, Earthquake, HazardsPayload, RadiationStation, WeatherWarning } from '../../shared/types';
import { latOf, pxPerKm, toScreen, worldX, worldY, type LatLon, type Size, type View } from './geo';
import { covers, RADIATION_USUAL_MAX, type Layers } from './layers';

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
/** Umrechnung in Weltkoordinaten nur einmal je Datenstand. */
const worldCache = new WeakMap<Area, Float64Array[][]>();
function world(w: Area): Float64Array[][] {
  let areas = worldCache.get(w);
  if (!areas) {
    areas = w.areas.map((rings) => rings.map((r) => Float64Array.from(r, (_v, i) => (i % 2 ? worldY(r[i - 1]) : worldX(r[i + 1])))));
    worldCache.set(w, areas);
  }
  return areas;
}

function tracePath(ctx: CanvasRenderingContext2D, w: Area, v: View, size: Size) {
  ctx.beginPath();
  for (const rings of world(w)) {
    for (const r of rings) {
      for (let i = 0; i < r.length; i += 2) {
        const x = (r[i] - v.x) * v.scale + size.w / 2;
        const y = (r[i + 1] - v.y) * v.scale + size.h / 2;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.closePath();
    }
  }
}

/** Warnflächen: gültige gefüllt, angekündigte nur schwach mit gestricheltem Rand. */
export function drawWarnings(ctx: CanvasRenderingContext2D, list: WeatherWarning[], v: View, size: Size, now: number) {
  for (const w of list) {
    tracePath(ctx, w, v, size);
    const active = Date.parse(w.onset) <= now;
    ctx.fillStyle = ctx.strokeStyle = WARNING_COLOR[w.level];
    ctx.globalAlpha = active ? 0.12 : 0.015;
    ctx.fill('evenodd');
    ctx.globalAlpha = active ? 0.55 : 0.25;
    ctx.lineWidth = 1;
    ctx.setLineDash(active ? [] : [5, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
}

/** Umriss in Weltkoordinaten: [links, oben, rechts, unten] des größten Teilgebiets. */
const boxCache = new WeakMap<CivilWarning, [number, number, number, number]>();
function mainBox(w: CivilWarning) {
  let best = boxCache.get(w);
  if (!best) {
    let max = -1;
    for (const [outer] of world(w)) {
      const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < outer.length; i += 2) {
        b[0] = Math.min(b[0], outer[i]);
        b[1] = Math.min(b[1], outer[i + 1]);
        b[2] = Math.max(b[2], outer[i]);
        b[3] = Math.max(b[3], outer[i + 1]);
      }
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

/** NINA: Fläche plus Warndreieck, weil manche Gebiete auf der Karte nur wenige Pixel groß sind. */
export function drawCivil(ctx: CanvasRenderingContext2D, list: CivilWarning[], v: View, size: Size, compact: boolean, selected: string | null) {
  for (const w of list) {
    const active = w.id === selected;
    ctx.fillStyle = ctx.strokeStyle = CIVIL_COLOR[w.level];
    tracePath(ctx, w, v, size);
    ctx.globalAlpha = active ? 0.3 : 0.16;
    ctx.fill('evenodd');
    ctx.globalAlpha = active ? 1 : 0.8;
    ctx.lineWidth = active ? 2.5 : 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (const w of list) {
    const [x, y] = civilMark(w, v, size);
    const r = compact ? 5 : 9;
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
    if (compact) continue;
    ctx.fillStyle = '#071015';
    ctx.fillRect(x - 1, y - 4, 2, 6);
    ctx.fillRect(x - 1, y + 3.5, 2, 2);
  }
}

/** Warnung unter dem Zeiger: Dreieck vor Fläche, bei mehreren Flächen die kleinste. */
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
  const visible = (x: number, y: number) => x > -40 && y > -40 && x < size.w + 40 && y < size.h + 40;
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
      if (!visible(x, y)) continue;
      ctx.fillStyle = radiationColor(s.value);
      // Raute, damit Messstellen nicht wie Orte aussehen
      const r = compact ? 1.8 : 4;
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
      if (!visible(x, y)) continue;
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
