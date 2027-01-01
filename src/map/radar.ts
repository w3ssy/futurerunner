import type { RadarPayload } from '../../shared/types';
import { formatTime } from '../format';
import { loadBaseMap, trace, type BaseMap } from './baseMap';
import { worldX, worldY, type Size, type View } from './geo';
import { paintRain } from './rainPaint';

type Bounds = RadarPayload['bounds'];
export type RadarFrame = RadarPayload['frames'][number];

/** Ältere Messungen zeigt das kleine Feld nicht mehr: Dort ist kein Platz für den Hinweis. */
export const RADAR_MAX_AGE_MS = 60 * 60_000;

export const frameLabel = (f: RadarFrame) =>
  f.minutes > 0 ? `Vorhersage ${formatTime(f.at)} (+${f.minutes} min)` : `Messung ${formatTime(f.at)}${f.minutes ? ` (−${-f.minutes} min)` : ''}`;

/** Breite des weichen Rands in Bildpunkten, schmaler als der Überstand im Server (MARGIN). */
const FADE_PX = 50;

let mask: { w: number; h: number; inside: Uint8Array } | null = null;
/** Bildpunkte in Deutschland: Nur dort fällt fehlendes Radar auf, am Bildrand im Ausland ist es normal. */
function germany(map: BaseMap, [s, west, n, e]: Bounds, w: number, h: number): Uint8Array {
  if (mask?.w === w && mask.h === h) return mask.inside;
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [w, h];
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  trace(ctx, map.germany, { x: (worldX(west) + worldX(e)) / 2, y: (worldY(s) + worldY(n)) / 2, scale: w / (worldX(e) - worldX(west)) }, { w, h });
  ctx.fill('evenodd');
  const { data } = ctx.getImageData(0, 0, w, h);
  mask = { w, h, inside: Uint8Array.from({ length: w * h }, (_, i) => data[i * 4 + 3] >> 7) };
  return mask.inside;
}

function painted(img: HTMLImageElement, map: BaseMap, bounds: Bounds): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [img.naturalWidth, img.naturalHeight];
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { width: w, height: h } = canvas;
  paintRain(data.data, w, h, germany(map, bounds, w, h));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const edge = Math.min(x, y, w - 1 - x, h - 1 - y);
      if (edge < FADE_PX) data.data[(y * w + x) * 4 + 3] *= edge / FADE_PX;
    }
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/** Lädt Radarbilder nur bei Bedarf; fertige bleiben, solange sie in der Zeitleiste stehen. */
export class RadarImages {
  private readonly images = new Map<string, { image: HTMLCanvasElement | null; state: 'loading' | 'ready' | 'failed' }>();
  constructor(private readonly onChange: () => void) {}

  load(id: string, bounds: Bounds) {
    if (this.images.has(id)) return;
    const entry = { image: null as HTMLCanvasElement | null, state: 'loading' as 'loading' | 'ready' | 'failed' };
    this.images.set(id, entry);
    const img = new Image();
    const failed = () => {
      entry.state = 'failed';
      this.onChange();
    };
    img.onload = () =>
      loadBaseMap().then((map) => {
        entry.image = painted(img, map, bounds);
        entry.state = 'ready';
        this.onChange();
      }, failed);
    img.onerror = failed;
    img.src = `/api/radar/${id}`;
  }
  state(id: string) {
    return this.images.get(id)?.state ?? null;
  }
  ready(id: string): HTMLCanvasElement | null {
    return this.images.get(id)?.image ?? null;
  }
  /** Neue Zeitleiste: Altes vergessen, Gescheitertes darf es noch einmal versuchen. */
  keep(ids: string[]) {
    for (const [id, e] of this.images) if (e.state === 'failed' || !ids.includes(id)) this.images.delete(id);
  }
}

/** Bild und Karte sind beide Web-Mercator, deshalb genügt Strecken auf die Grenzen. */
export function drawRadar(ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, [s, w, n, e]: RadarPayload['bounds'], v: View, size: Size, compact: boolean) {
  const x = (worldX(w) - v.x) * v.scale + size.w / 2;
  const y = (worldY(n) - v.y) * v.scale + size.h / 2;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = compact ? 0.8 : 0.9;
  ctx.drawImage(img, x, y, (worldX(e) - worldX(w)) * v.scale, (worldY(s) - worldY(n)) * v.scale);
  ctx.globalAlpha = 1;
}
