import type { Aircraft } from '../../shared/types';
import { LabelSpace } from './baseMap';
import { iconPath, KIND_COLOR } from './kinds';
import { altitudeBand, distanceKm, moved, pxPerKm, toScreen, type AltitudeBand, type LatLon, type Size, type View } from './geo';

export const BAND_COLOR: Record<AltitudeBand, string> = { low: '#ff9a2e', mid: '#f2ead8', high: '#7fc9e6' };
export const BAND_LABEL: Record<AltitudeBand, string> = { low: 'unter 3.000 m', mid: '3.000–8.000 m', high: 'über 8.000 m' };
const ALERT = '#ff6b52';
export const EMERGENCY_LABEL = { hijack: 'Entführung (7500)', radio: 'Funkausfall (7600)', emergency: 'Notfall (7700)' } as const;

/** Kantenlänge des Zeichens vor dem Namen. */
const ICON = 11;
/** Path2D gibt es nur im Browser, daher erst beim Zeichnen anlegen. */
const paths = new Map<string, Path2D>();
function path2d(d: string): Path2D {
  let p = paths.get(d);
  if (!p) paths.set(d, (p = new Path2D(d)));
  return p;
}

const TRAIL_MS = 5 * 60_000;
/** Ein neuer Messwert verschiebt das Symbol weich statt sprunghaft. */
const SETTLE_MS = 1500;
const MAX_SETTLE_KM = 6;
/** So lange bleibt ein nicht mehr gemeldetes Flugzeug grau stehen; die letzten Sekunden blendet es aus. */
export const LOST_MS = 60_000;
const FADE_MS = 5000;
const LOST_COLOR = '#8f969a';
const LOST_ALPHA = 0.6;
/** Ältere Positionen (z. B. nach einer Pause im Hintergrund) gar nicht erst als „kein Signal“ zeigen. */
const LOST_MAX_AGE_MS = 2 * 60_000;

interface Track {
  a: Aircraft;
  trail: { p: LatLon; t: number }[];
  offset: LatLon;
  since: number;
  /** Seit wann das Flugzeug in den Daten fehlt. */
  lostAt: number | null;
}

/** Restzeit bis zum Ausblenden; mit Signal unbegrenzt. */
const lostLeft = (t: Track, now: number) => (t.lostAt === null ? Infinity : t.lostAt + LOST_MS - now);

/** Merkt sich Flugzeuge zwischen den Abrufen: Spur und weicher Übergang auf neue Messwerte. */
export class Tracks {
  private readonly map = new Map<string, Track>();

  update(list: Aircraft[], now: number) {
    const seen = new Set<string>();
    for (const a of list) {
      seen.add(a.id);
      const old = this.map.get(a.id);
      if (!old) {
        this.map.set(a.id, { a, trail: [{ p: { lat: a.lat, lon: a.lon }, t: Date.parse(a.at) }], offset: { lat: 0, lon: 0 }, since: 0, lostAt: null });
        continue;
      }
      if (old.a.at === a.at && old.lostAt === null) continue;
      const shown = this.position(old, now);
      old.lostAt = null;
      const next = moved(a, now);
      old.offset = distanceKm(shown, next) < MAX_SETTLE_KM ? { lat: shown.lat - next.lat, lon: shown.lon - next.lon } : { lat: 0, lon: 0 };
      old.since = now;
      old.a = a;
      old.trail.push({ p: { lat: a.lat, lon: a.lon }, t: Date.parse(a.at) });
      old.trail = old.trail.filter((q) => now - q.t < TRAIL_MS);
    }
    for (const [id, t] of this.map) {
      if (seen.has(id)) continue;
      t.lostAt ??= now;
      if (lostLeft(t, now) <= 0 || now - Date.parse(t.a.at) > LOST_MAX_AGE_MS) this.map.delete(id);
    }
  }

  /** Ohne Signal bleibt das Flugzeug dort stehen, wo es zuletzt gezeichnet wurde. */
  private position(t: Track, time: number): LatLon {
    const now = t.lostAt ?? time;
    const p = moved(t.a, now);
    const k = Math.max(0, 1 - (now - t.since) / SETTLE_MS) ** 2;
    return { lat: p.lat + t.offset.lat * k, lon: p.lon + t.offset.lon * k };
  }

  /** Letzter Stand, auch ohne Signal; null, wenn das Flugzeug ausgeblendet ist. */
  get(id: string, now: number): { a: Aircraft; pos: LatLon; left: number } | null {
    const t = this.map.get(id);
    const left = t ? lostLeft(t, now) : 0;
    return t && left > 0 ? { a: t.a, pos: this.position(t, now), left } : null;
  }

  /** Gezeichnete Position; null, wenn das Flugzeug ausgeblendet ist. */
  where(id: string, now: number): LatLon | null {
    return this.get(id, now)?.pos ?? null;
  }

  draw(ctx: CanvasRenderingContext2D, v: View, size: Size, now: number, selected: string | null, compact: boolean) {
    const labels = new LabelSpace();
    const labelAll = !compact && pxPerKm(v) > 4;
    // Ganz Deutschland im Bild sind mehrere Hundert: kleinere Zeichen
    const zoom = compact ? 0.55 : pxPerKm(v) < 1.5 ? 0.6 : 1;
    // Ausgewählte und auffällige zuletzt zeichnen, dafür zuerst beschriften
    const weight = (t: Track) => (t.a.id === selected ? 3 : t.a.emergency ? 2 : t.a.kind !== 'civil' ? 1 : 0);
    const alpha = (t: Track) => (t.lostAt === null ? 1 : LOST_ALPHA * Math.min(1, lostLeft(t, now) / FADE_MS));
    const items = [...this.map.values()].filter((t) => lostLeft(t, now) > 0).map((t) => ({ t, pos: toScreen(this.position(t, now), v, size) }));
    items.sort((a, b) => weight(a.t) - weight(b.t));

    for (const { t, pos: [x, y] } of items) {
      const { a } = t;
      if (x < -200 || y < -200 || x > size.w + 200 || y > size.h + 200) continue;
      const isSelected = a.id === selected;
      const lost = t.lostAt !== null;
      const alert = a.emergency && !lost;
      const color = lost ? LOST_COLOR : a.emergency ? ALERT : a.kind !== 'civil' ? KIND_COLOR[a.kind] : BAND_COLOR[altitudeBand(a.altM)];

      if (!compact) {
        ctx.beginPath();
        t.trail.forEach((q, i) => {
          const [qx, qy] = toScreen(q.p, v, size);
          if (i) ctx.lineTo(qx, qy);
          else ctx.moveTo(qx, qy);
        });
        ctx.lineTo(x, y);
        ctx.strokeStyle = color;
        ctx.globalAlpha = (isSelected ? 0.9 : 0.35) * alpha(t);
        ctx.lineWidth = isSelected ? 2 : 1.2;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      ctx.save();
      ctx.globalAlpha = alpha(t);
      ctx.translate(x, y);
      if (isSelected || alert) {
        ctx.beginPath();
        ctx.arc(0, 0, alert ? 14 + 4 * Math.sin(now / 250) : 15, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.rotate((a.trackDeg * Math.PI) / 180);
      ctx.scale(zoom, zoom);
      const shape = path2d(a.helicopter ? HELICOPTER : PLANE);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = 'rgba(3, 8, 11, 0.9)';
      ctx.stroke(shape);
      ctx.fillStyle = color;
      ctx.fill(shape);
      ctx.restore();
    }
    if (compact) return;

    ctx.font = '500 12px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(3, 8, 11, 0.85)';
    for (const { t, pos: [x, y] } of items.reverse()) {
      if (!labelAll && !weight(t)) continue;
      const text = aircraftName(t.a);
      if (!labels.claim(x + 12, y - 8, ctx.measureText(text).width + ICON + 8, 16)) continue;
      const { kind } = t.a;
      const lost = t.lostAt !== null;
      ctx.globalAlpha = alpha(t);
      const icon = path2d(iconPath(kind, t.a.helicopter));
      ctx.save();
      ctx.translate(x + 13, y - ICON / 2);
      ctx.scale(ICON / 12, ICON / 12);
      ctx.stroke(icon);
      ctx.fillStyle = lost ? LOST_COLOR : KIND_COLOR[kind];
      ctx.fill(icon, 'evenodd');
      ctx.restore();
      const left = x + 13 + ICON + 4;
      ctx.strokeText(text, left, y);
      ctx.fillStyle = lost ? LOST_COLOR : t.a.emergency ? ALERT : kind !== 'civil' ? KIND_COLOR[kind] : '#f4ecdb';
      ctx.fillText(text, left, y);
    }
    ctx.globalAlpha = 1;
  }

  /** Flugzeug am nächsten zum Punkt, höchstens reach Bildpunkte entfernt. */
  hit(px: number, py: number, v: View, size: Size, now: number, reach: number): string | null {
    let best: string | null = null;
    let min = reach;
    for (const t of this.map.values()) {
      if (lostLeft(t, now) <= 0) continue;
      const [x, y] = toScreen(this.position(t, now), v, size);
      const d = Math.hypot(x - px, y - py);
      if (d < min) [min, best] = [d, t.a.id];
    }
    return best;
  }
}

/** Umrisse von oben, Nase nach Norden. */
const PLANE =
  'M0 -9 1.6 -5.5V-2L9 3V5L1.6 2.6 1.1 6.4 3.6 8.4V9.6L0 8.6 -3.6 9.6V8.4L-1.1 6.4 -1.6 2.6 -9 5V3L-1.6 -2V-5.5Z';
/** Rumpf mit Heckrotor, darüber zwei gekreuzte Rotorblätter. */
const HELICOPTER =
  'M0 -6C2.6 -6 3.2 -3 2.6 0L0.9 4V9H2.8V10.4H-2.8V9H-0.9V4L-2.6 0C-3.2 -3 -2.6 -6 0 -6Z' +
  'M-7.6 -6.6 -6.6 -7.6 7.6 6.6 6.6 7.6ZM6.6 -7.6 7.6 -6.6 -6.6 7.6 -7.6 6.6Z';

export const aircraftName = (a: Aircraft) => a.callsign ?? a.registration ?? a.id.replace('~', '').toUpperCase();

const TYPES: Record<string, string> = {
  A109: 'Leonardo AW109', A139: 'Leonardo AW139', A169: 'Leonardo AW169', EC30: 'Airbus H130', EC55: 'Airbus H155', NH90: 'NHIndustries NH90', R44: 'Robinson R44', R66: 'Robinson R66',
  A20N: 'Airbus A320neo', A21N: 'Airbus A321neo', A306: 'Airbus A300-600', A319: 'Airbus A319', A320: 'Airbus A320', A321: 'Airbus A321',
  A332: 'Airbus A330-200', A333: 'Airbus A330-300', A339: 'Airbus A330-900neo', A343: 'Airbus A340-300', A346: 'Airbus A340-600',
  A359: 'Airbus A350-900', A35K: 'Airbus A350-1000', A388: 'Airbus A380', A400: 'Airbus A400M', B38M: 'Boeing 737 MAX 8',
  B734: 'Boeing 737-400', B737: 'Boeing 737-700', B738: 'Boeing 737-800', B739: 'Boeing 737-900', B744: 'Boeing 747-400', B748: 'Boeing 747-8',
  B752: 'Boeing 757-200', B763: 'Boeing 767-300', B772: 'Boeing 777-200', B77L: 'Boeing 777F', B77W: 'Boeing 777-300ER', B788: 'Boeing 787-8',
  B789: 'Boeing 787-9', B78X: 'Boeing 787-10', AT76: 'ATR 72', BCS1: 'Airbus A220-100', BCS3: 'Airbus A220-300', C172: 'Cessna 172',
  CRJ9: 'Bombardier CRJ900', E190: 'Embraer E190', E195: 'Embraer E195', E295: 'Embraer E195-E2', EC35: 'Airbus H135', EC45: 'Airbus H145', MD11: 'McDonnell Douglas MD-11',
};
export const typeName = (type: string | null) => (type ? TYPES[type] ?? type : 'unbekannter Typ');
