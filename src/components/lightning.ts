/**
 * Wetterleuchten hinter den Wolken: Die Ebene .fx-lightning hellt per color-dodge
 * vor allem die ohnehin helleren Wolkenpartien auf. Jeder Blitz wählt eine andere
 * Stelle am Himmel und flackert ein- bis zweimal – weich und örtlich begrenzt,
 * damit nichts stroboskopartig wirkt.
 */

export type LightningLevel = 'off' | 'rare' | 'sometimes' | 'often';

/** Pause zwischen zwei Blitzen in Sekunden [min, max]. */
export const PAUSE: Record<Exclude<LightningLevel, 'off'>, [number, number]> = {
  often: [6, 16],
  sometimes: [25, 60],
  rare: [70, 160],
};

/** Hellere Wolkenpartien im Bild (Anteil an Breite/Höhe) und Größe des Leuchtens. */
export const SPOTS: { x: number; y: number; w: number; h: number }[] = [
  { x: 78, y: 10, w: 22, h: 22 }, // hinter den Türmen rechts
  { x: 68, y: 6, w: 18, h: 16 }, // Wolkenband oben Mitte
  { x: 57, y: 27, w: 14, h: 16 }, // hinter dem Dom
  { x: 44, y: 26, w: 16, h: 18 }, // Himmel links über der Skyline
  { x: 73, y: 22, w: 14, h: 14 }, // zwischen Hochbahn und Türmen
];

export const FLASH: Keyframe[][] = [
  // einfacher Schlag mit Nachglühen
  [
    { opacity: 0, offset: 0 },
    { opacity: 0.85, offset: 0.06 },
    { opacity: 0.25, offset: 0.16 },
    { opacity: 0.55, offset: 0.24 },
    { opacity: 0, offset: 1 },
  ],
  // Doppelschlag
  [
    { opacity: 0, offset: 0 },
    { opacity: 0.7, offset: 0.05 },
    { opacity: 0.1, offset: 0.14 },
    { opacity: 0.95, offset: 0.3 },
    { opacity: 0.3, offset: 0.42 },
    { opacity: 0, offset: 1 },
  ],
  // fernes, weiches Wetterleuchten
  [
    { opacity: 0, offset: 0 },
    { opacity: 0.45, offset: 0.2 },
    { opacity: 0, offset: 1 },
  ],
];

export interface Lightning {
  setLevel(level: LightningLevel): void;
  stop(): void;
}

/** el: Container, dessen .fx-lightning-Kinder gemeinsam aufleuchten. */
export function startLightning(el: HTMLElement, initial: LightningLevel): Lightning {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let level = initial;
  let timer = 0;
  let lastSpot = -1;

  function schedule(first = false) {
    window.clearTimeout(timer);
    if (level === 'off') return;
    const [min, max] = PAUSE[level];
    // Der erste Blitz kommt etwas früher, damit man ihn nicht minutenlang sucht
    const wait = (first ? min * 0.5 : min) + Math.random() * (max - min);
    timer = window.setTimeout(strike, wait * 1000);
  }

  function strike() {
    if (!reduced.matches && !document.hidden) {
      let i = Math.floor(Math.random() * SPOTS.length);
      if (i === lastSpot) i = (i + 1) % SPOTS.length;
      lastSpot = i;
      const spot = SPOTS[i];
      el.style.setProperty('--lx', `${spot.x + (Math.random() - 0.5) * 4}%`);
      el.style.setProperty('--ly', `${spot.y + (Math.random() - 0.5) * 4}%`);
      el.style.setProperty('--lw', `${spot.w}%`);
      el.style.setProperty('--lh', `${spot.h}%`);
      const shape = FLASH[Math.floor(Math.random() * FLASH.length)];
      const timing = { duration: 900 + Math.random() * 700, easing: 'ease-out' };
      // Jede Ebene einzeln animieren: Eine gemeinsame Opacity am Container würde
      // eine isolierte Gruppe bilden und das Mischen mit dem Foto verhindern.
      el.querySelectorAll<HTMLElement>('.fx-lightning').forEach((layer) => layer.animate(shape, timing));
    }
    schedule();
  }

  schedule(true);

  return {
    setLevel(next) {
      if (next === level) return;
      level = next;
      schedule(true);
    },
    stop() {
      window.clearTimeout(timer);
    },
  };
}
