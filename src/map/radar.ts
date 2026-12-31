import type { RadarPayload } from '../../shared/types';
import { formatTime } from '../format';
import { worldX, worldY, type Size, type View } from './geo';
import { paintRain } from './rainPaint';

export type RadarFrame = RadarPayload['frames'][number];

/** Ältere Messungen zeigt das kleine Feld nicht mehr: Dort ist kein Platz für den Hinweis. */
export const RADAR_MAX_AGE_MS = 60 * 60_000;

export const frameLabel = (f: RadarFrame) =>
  f.minutes > 0 ? `Vorhersage ${formatTime(f.at)} (+${f.minutes} min)` : `Messung ${formatTime(f.at)}${f.minutes ? ` (−${-f.minutes} min)` : ''}`;

function painted(img: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [img.naturalWidth, img.naturalHeight];
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  paintRain(data.data, canvas.width, canvas.height);
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/** Lädt Radarbilder nur bei Bedarf; fertige bleiben, solange sie in der Zeitleiste stehen. */
export class RadarImages {
  private readonly images = new Map<string, { image: HTMLCanvasElement | null; state: 'loading' | 'ready' | 'failed' }>();
  constructor(private readonly onChange: () => void) {}

  load(id: string) {
    if (this.images.has(id)) return;
    const entry = { image: null as HTMLCanvasElement | null, state: 'loading' as 'loading' | 'ready' | 'failed' };
    this.images.set(id, entry);
    const img = new Image();
    img.onload = () => {
      entry.image = painted(img);
      entry.state = 'ready';
      this.onChange();
    };
    img.onerror = () => {
      entry.state = 'failed';
      this.onChange();
    };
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
