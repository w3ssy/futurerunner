import metaJson from '../assets/scene2d/meta.json';
import maskUrl from '../assets/scene2d/mask.webp';
import monorailUrl from '../assets/scene2d/sprites/monorail.webp';
import bridgeTrainUrl from '../assets/scene2d/sprites/bridge-train.webp';
import rhineBoatUrl from '../assets/scene2d/sprites/rhine-boat.webp';
import airplaneUrl from '../assets/scene2d/sprites/airplane.webp';
import bridgeLatticeUrl from '../assets/scene2d/sprites/bridge-lattice.webp';
import catWalkUrl from '../assets/scene2d/sprites/cat-walk.webp';
import catStandUrl from '../assets/scene2d/sprites/cat-stand.webp';
import catSitUrl from '../assets/scene2d/sprites/cat-sit.webp';
import gullFlyUrl from '../assets/scene2d/sprites/gull-fly.webp';
import gullSitUrl from '../assets/scene2d/sprites/gull-sit.webp';
import type { SceneTime, SceneWeather } from '../scene';

export interface Scene2dMeta {
  width: number;
  height: number;
  waterTop: number;
  waterBottom: number;
  neon: { rect: [number, number, number, number]; glow: [number, number, number, number] };
  lights: { x: number; y: number; kind: 'red' | 'cyan' }[];
  railTop: [number, number][];
  monorail: [number, number, number][];
  bridge: { x0: number; x1: number; y0: number; y1: number };
}

export const META = metaJson as unknown as Scene2dMeta;
export const MASK_URL = maskUrl;
export const SPRITE_URLS = {
  monorail: monorailUrl,
  bridgeTrain: bridgeTrainUrl,
  rhineBoat: rhineBoatUrl,
  airplane: airplaneUrl,
  bridgeLattice: bridgeLatticeUrl,
  catWalk: catWalkUrl,
  catStand: catStandUrl,
  catSit: catSitUrl,
  gullFly: gullFlyUrl,
  gullSit: gullSitUrl,
} as const;

export type PlateState = 'klar' | 'nass' | 'schnee';

const FILES = import.meta.glob<string>('../assets/scene2d/*.webp', { eager: true, import: 'default' });
export const PLATES: Record<string, { big: string; small: string }> = {};

for (const [path, url] of Object.entries(FILES)) {
  const m = path.match(/\/([a-z]+-[a-z]+?)(-1024)?\.webp$/);
  if (!m) continue;
  const entry = (PLATES[m[1]] ??= { big: '', small: '' });
  if (m[2]) entry.small = url;
  else entry.big = url;
}

export interface AtmosphereLook {
  /** Basisbild-Key: <tageszeit>-<klar|nass|schnee> */
  plateKey: string;
  /** Dynamische Wolkendecke 0–1 */
  clouds: number;
  /** Dynamischer Bodennebel/Rheindunst 0–1 */
  fog: number;
  /** Leichte Abdunklung/Entsättigung der Ferne bei geschlossener Wolkendecke 0–1 */
  overcast: number;
  /** Sternenfunkeln in klarer Nacht 0–1 */
  stars: number;
}

/** Ordnet Tageszeit & Wetterlage das passende Basisbild und dynamische Atmosphäre zu. */
export function lookFor(time: SceneTime, weather: SceneWeather): AtmosphereLook {
  const state: PlateState = weather === 'regen' ? 'nass' : weather === 'schnee' ? 'schnee' : 'klar';
  const plateKey = `${time}-${state}`;
  switch (weather) {
    case 'klar':
      return { plateKey, clouds: 0.04, fog: 0.0, overcast: 0.0, stars: time === 'nacht' ? 1 : 0 };
    case 'bewoelkt':
      return { plateKey, clouds: 0.72, fog: 0.08, overcast: 0.24, stars: 0 };
    case 'nebel':
      return { plateKey, clouds: 0.48, fog: 0.88, overcast: 0.38, stars: 0 };
    case 'regen':
      return { plateKey, clouds: 0.92, fog: 0.2, overcast: 0.42, stars: 0 };
    case 'schnee':
      return { plateKey, clouds: 0.68, fog: 0.16, overcast: 0.18, stars: 0 };
  }
}

/** Handlauf-Höhe (px in META-Koordinaten) bei Bildkoordinate x. */
export function railTopAt(x: number): number {
  const r = META.railTop;
  if (!r.length) return META.height * 0.76;
  const i = r.findIndex((p) => p[0] >= x);
  if (i < 0) return r[r.length - 1][1];
  if (i === 0) return r[0][1];
  const [x0, y0] = r[i - 1];
  const [x1, y1] = r[i];
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
}

/** Perspektivischer Maßstab auf dem Geländer: links nah (x=0 → 1.02), rechts fern (x=1540 → 0.68). */
export function railScaleAt(x: number): number {
  const u = Math.max(0, Math.min(1, x / 1540));
  return 1.02 - 0.34 * u;
}
