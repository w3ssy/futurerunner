import type { View } from './geo';

const GLIDE_MS = 900;
/** Größere Abstände werden weich überbrückt, kleinere sind die normale Bewegung des Flugzeugs. */
const GLIDE_FROM_PX = 40;
/** Darunter bleibt die Karte stehen; jede Verschiebung zeichnet die Grundkarte neu. */
const STEP_PX = 0.5;

const ease = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);

/** Hält die Kartenmitte auf einem bewegten Ziel: erst weich hin, dann mit. */
export class Follower {
  private glide: { dx: number; dy: number; start: number } | null = null;

  stop() {
    this.glide = null;
  }

  /** Nächster Ausschnitt; moving = im nächsten Bild geht es weiter. */
  step(v: View, target: { x: number; y: number }, t: number, instant: boolean): { view: View; moving: boolean } {
    const [dx, dy] = [v.x - target.x, v.y - target.y];
    const px = Math.hypot(dx, dy) * v.scale;
    if (instant) this.glide = null;
    else if (!this.glide && px > GLIDE_FROM_PX) this.glide = { dx, dy, start: t };
    if (this.glide) {
      const k = Math.min(1, Math.max(0, (t - this.glide.start) / GLIDE_MS));
      const rest = 1 - ease(k);
      const view = { ...v, x: target.x + this.glide.dx * rest, y: target.y + this.glide.dy * rest };
      if (k >= 1) this.glide = null;
      return { view, moving: k < 1 };
    }
    return { view: px < STEP_PX ? v : { ...v, x: target.x, y: target.y }, moving: false };
  }
}
