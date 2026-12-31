import { PANELS, type PanelId } from './panels';

/* Freie Anordnung der Felder im Stadtfenster: reine Geometrie, ohne DOM (siehe useArrange.ts).
   Gespeichert werden Anteile der Innenfläche statt Pixel, damit die Anordnung in jeder
   Fenstergröße passt. Höhen ergeben sich aus dem Inhalt und kommen gemessen von außen. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Size {
  w: number;
  h: number;
}
export type Rects = Partial<Record<PanelId, Rect>>;

/** Platz eines Felds. Alle Zahlen sind Anteile (0–1) der Innenfläche. */
export interface Spot {
  x: number;
  /** Abstand der oberen (`top`) bzw. unteren Kante (`bottom`) vom jeweiligen Rand. */
  y: number;
  w: number;
  from: 'top' | 'bottom';
  /** Hängt direkt unter (`top`) bzw. steht auf (`bottom`) diesem Feld und rückt nach, wenn es sich einklappt. */
  on?: PanelId;
}
export type Arrangement = Partial<Record<PanelId, Spot>>;

/** Das unsichtbare Raster. */
export const COLS = 48;
export const ROWS = 32;
/** So nah (px) an einer Nachbarkante zählt die Kante statt des Rasters. */
const MAGNET = 14;
const TOUCH = 3;
const EPS = 0.75;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, Math.max(min, max)));
const ids = (rects: Rects) => PANELS.filter((id) => rects[id]);
const overlapsX = (a: Rect, b: Rect) => a.x < b.x + b.w - EPS && a.x + a.w > b.x + EPS;
const overlapsY = (a: Rect, b: Rect) => a.y < b.y + b.h - EPS && a.y + a.h > b.y + EPS;
export const overlaps = (a: Rect, b: Rect) => overlapsX(a, b) && overlapsY(a, b);
const shared = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const inside = (r: Rect, area: Size): Rect => ({ ...r, x: clamp(r.x, 0, area.w - r.w), y: clamp(r.y, 0, area.h - r.h) });

export function hasOverlap(rects: Rects): boolean {
  const all = ids(rects).map((id) => rects[id]!);
  return all.some((a, i) => all.slice(i + 1).some((b) => overlaps(a, b)));
}

/** Nächstgelegener freier Platz; ohne freien Platz der mit der kleinsten Überdeckung. */
function nearestFree(want: Rect, taken: Rect[], area: Size, gap: number, slot?: Rect): Rect {
  const start = inside(want, area);
  if (!taken.some((t) => overlaps(start, t))) return start;
  const edges = slot ? [...taken, slot] : taken;
  const xs = [start.x, 0, area.w - want.w, ...edges.flatMap((t) => [t.x, t.x + t.w - want.w, t.x + t.w + gap, t.x - gap - want.w])];
  const ys = [start.y, 0, area.h - want.h, ...edges.flatMap((t) => [t.y, t.y + t.h - want.h, t.y + t.h + gap, t.y - gap - want.h])];
  let best = start;
  let bestCost = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const r = inside({ ...want, x, y }, area);
      const cover = taken.reduce((sum, t) => sum + (overlaps(r, t) ? shared(r, t) : 0), 0);
      const cost = cover * 1e6 + Math.hypot(r.x - start.x, r.y - start.y);
      if (cost < bestCost) [best, bestCost] = [r, cost];
    }
  }
  return best;
}

/** Breiten in Pixeln; schmaler als `minW` wird kein Feld. */
export function widths(plan: Arrangement, area: Size, minW: Record<PanelId, number>): Record<PanelId, number> {
  return Object.fromEntries(PANELS.map((id) => [id, clamp((plan[id]?.w ?? 0) * area.w, Math.min(minW[id], area.w), area.w)])) as Record<PanelId, number>;
}

/** Rechnet die gespeicherte Anordnung für die aktuelle Fläche aus. Felder ohne Platz suchen sich oben links einen. */
export function place(plan: Arrangement, sizes: Partial<Record<PanelId, Size>>, area: Size, gap: number): Rects {
  const out: Rects = {};
  const taken: Rect[] = [];
  const present = PANELS.filter((id) => sizes[id]);
  const visit = (id: PanelId, path: PanelId[]) => {
    if (out[id] || path.includes(id)) return;
    const { w, h } = sizes[id]!;
    const spot = plan[id] ?? { x: 0, y: 0, w: 0, from: 'top' as const };
    const on = spot.on && sizes[spot.on] ? spot.on : undefined;
    if (on) visit(on, [...path, id]);
    const base = on && out[on];
    const y =
      spot.from === 'top' ? (base ? base.y + base.h + gap : spot.y * area.h) : (base ? base.y - gap : (1 - spot.y) * area.h) - h;
    out[id] = nearestFree({ x: spot.x * area.w, y, w, h }, taken, area, gap);
    taken.push(out[id]);
  };
  // Neue Felder zuletzt, damit sie keinem den Platz nehmen
  for (const id of present) if (plan[id]) visit(id, []);
  for (const id of present) visit(id, []);
  return out;
}

/** Leitet aus Rechtecken die Anordnung ab: Randbezug, Stapel und Anteile. */
export function describe(rects: Rects, area: Size, gap: number, old: Arrangement = {}): Arrangement {
  const all = ids(rects).sort((a, b) => rects[a]!.y - rects[b]!.y);
  const under = (a: PanelId, b: PanelId) =>
    a !== b && overlapsX(rects[a]!, rects[b]!) && Math.abs(rects[a]!.y - (rects[b]!.y + rects[b]!.h + gap)) <= TOUCH;
  const onFloor = (id: PanelId) => rects[id]!.y + rects[id]!.h >= area.h - TOUCH;
  const from: Partial<Record<PanelId, Spot['from']>> = {};
  // Was unten aufsteht, bleibt unten; was von oben herabhängt, bleibt oben
  for (const id of all) if (onFloor(id)) from[id] = 'bottom';
  for (const id of all) if (!from[id] && (rects[id]!.y <= TOUCH || all.some((o) => from[o] === 'top' && under(id, o)))) from[id] = 'top';
  for (const id of [...all].reverse()) if (!from[id] && all.some((o) => from[o] === 'bottom' && under(o, id))) from[id] = 'bottom';
  for (const id of all) {
    if (from[id]) continue;
    const r = rects[id]!;
    from[id] = all.some((o) => from[o] === 'top' && under(id, o)) || r.y + r.h / 2 < area.h / 2 ? 'top' : 'bottom';
  }
  // Felder, die gerade nicht angezeigt werden, behalten ihren Platz
  const plan: Arrangement = { ...old };
  for (const id of all) {
    const r = rects[id]!;
    const top = from[id] === 'top';
    const on = all.find((o) => from[o] === from[id] && (top ? under(id, o) : under(o, id)));
    plan[id] = {
      x: r.x / area.w,
      y: (top ? r.y : area.h - r.y - r.h) / area.h,
      // Breite nicht neu ableiten: In schmalen Fenstern gilt die Mindestbreite, die sonst haften bliebe
      w: old[id]?.w ?? r.w / area.w,
      from: from[id]!,
      ...(on ? { on } : {}),
    };
  }
  return plan;
}

/** Rastet eine freie Position ein: an Rändern und Nachbarkanten, sonst im Raster. */
export function snap(r: Rect, others: Rect[], area: Size, gap: number): Rect {
  const near = (value: number, stops: number[], step: number) => {
    const best = stops.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a));
    return Math.abs(best - value) <= MAGNET ? best : Math.round(value / step) * step;
  };
  const x = near(r.x, [0, area.w - r.w, ...others.flatMap((o) => [o.x, o.x + o.w - r.w, o.x + o.w + gap, o.x - gap - r.w])], area.w / COLS);
  const y = near(r.y, [0, area.h - r.h, ...others.flatMap((o) => [o.y, o.y + o.h - r.h, o.y + o.h + gap, o.y - gap - r.h])], area.h / ROWS);
  return inside({ ...r, x, y }, area);
}

/** Setzt ein Feld auf `target`; verdeckte Felder weichen auf den nächsten freien Platz aus.
    `null`, wenn dafür kein Platz ist. */
export function moveTo(base: Rects, id: PanelId, target: Rect, area: Size, gap: number): Rects | null {
  const others = ids(base).filter((o) => o !== id);
  const hit = others.filter((o) => overlaps(base[o]!, target));
  const stay = others.filter((o) => !hit.includes(o));
  let best: Rects | null = null;
  let bestCost = Infinity;
  const slot = base[id]!;
  /** Überwiegend verdeckte Felder tauschen den Platz, sofern sie dort hineinpassen. */
  const swap = (r: Rect, taken: Rect[]): Rect | null => {
    if (shared(r, target) < (r.w * r.h) / 2) return null;
    const y = slot.y + slot.h >= area.h - TOUCH ? slot.y + slot.h - r.h : slot.y;
    const there = inside({ ...r, x: slot.x, y }, area);
    return taken.some((t) => overlaps(there, t)) ? null : there;
  };
  const bySize = [...hit].sort((a, b) => base[b]!.w * base[b]!.h - base[a]!.w * base[a]!.h);
  // Wer zuerst ausweicht, nimmt anderen Platz weg: beide Reihenfolgen versuchen
  for (const order of [bySize, [...bySize].reverse()]) {
    const out: Rects = { [id]: target };
    for (const o of stay) out[o] = base[o];
    let cost = 0;
    for (const o of order) {
      const taken = ids(out).map((k) => out[k]!);
      const r = swap(base[o]!, taken) ?? nearestFree(base[o]!, taken, area, gap, slot);
      out[o] = r;
      cost += Math.hypot(r.x - base[o]!.x, r.y - base[o]!.y);
    }
    // War es vorher schon zu eng, ist eine Überdeckung kein Grund zum Ablehnen
    if (cost < bestCost && (!hasOverlap(out) || hasOverlap(base))) [best, bestCost] = [out, cost];
  }
  return best;
}

/* ── Cookie ── */

const COOKIE = 'fr-layout';
const UNIT = 10_000;
const YEAR_S = 365 * 86_400;

/** Kompakt und ohne Sonderzeichen: `clock.0.0.1878.t~weather.0.1520.1878.t.clock` */
export function encode(plan: Arrangement): string {
  const n = (v: number) => clamp(Math.round(v * UNIT), 0, UNIT);
  return PANELS.filter((id) => plan[id])
    .map((id) => {
      const s = plan[id]!;
      return [id, n(s.x), n(s.y), n(s.w), s.from[0], ...(s.on ? [s.on] : [])].join('.');
    })
    .join('~');
}

export function decode(text: string): Arrangement | null {
  const isPanel = (v: string | undefined): v is PanelId => PANELS.includes(v as PanelId);
  const plan: Arrangement = {};
  for (const part of text.split('~')) {
    const [id, x, y, w, from, on] = part.split('.');
    const nums = [x, y, w].map((v) => (/^\d{1,5}$/.test(v ?? '') ? Number(v) / UNIT : NaN));
    if (!isPanel(id) || nums.some((v) => !(v <= 1)) || nums[2] === 0 || (from !== 't' && from !== 'b')) continue;
    plan[id] = { x: nums[0], y: nums[1], w: nums[2], from: from === 't' ? 'top' : 'bottom', ...(isPanel(on) && on !== id ? { on } : {}) };
  }
  return Object.keys(plan).length ? plan : null;
}

export function readCookie(cookies: string): Arrangement | null {
  const entry = cookies.split('; ').find((c) => c.startsWith(`${COOKIE}=`));
  return entry ? decode(entry.slice(COOKIE.length + 1)) : null;
}

/** Text für `document.cookie`; `null` löscht das Cookie. */
export function cookieFor(plan: Arrangement | null, secure: boolean): string {
  return `${COOKIE}=${plan ? encode(plan) : ''}; Max-Age=${plan ? YEAR_S : 0}; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
}
