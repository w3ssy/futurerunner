/* Aus den Stufenfarben des DWD werden weiche Wolken: Stufe je Bildpunkt zurücklesen, glätten, neu einfärben. */

/** Stufen des DWD: Farbe im gelieferten Bild und Untergrenze in mm/h. */
const DWD_STEPS: [number, number, number, string][] = [
  [51, 255, 255, '0,1'], [26, 204, 154, '0,2'], [1, 153, 52, '0,4'], [77, 179, 27, '1'], [153, 204, 1, '2'], [204, 230, 1, '3'], [255, 255, 1, '5'],
  [255, 196, 1, '7,5'], [255, 137, 1, '10'], [255, 69, 1, '15'], [254, 0, 0, '30'], [229, 0, 76, '45'], [204, 0, 152, '75'], [102, 0, 203, '100'], [0, 0, 254, '150'],
];

/** Eigener Farbverlauf [Stufe, r, g, b, Deckkraft]; ohne Gelb bei schwachem Regen, das gehört den Warnflächen. */
const RAMP: [number, number, number, number, number][] = [
  [0.15, 150, 205, 235, 0],
  [1, 140, 200, 235, 0.3],
  [2.5, 92, 168, 235, 0.5],
  [4.5, 56, 120, 235, 0.66],
  [6.5, 92, 78, 232, 0.76],
  [8, 160, 66, 220, 0.82],
  [10, 232, 62, 140, 0.88],
  [12, 255, 110, 60, 0.92],
  [15, 255, 225, 110, 0.95],
];
/** Ohne Radardaten: grau statt scheinbar trocken. */
const NO_DATA = [126, 126, 126, 0.28] as const;

export function rainColor(level: number): [number, number, number, number] {
  if (level <= RAMP[0][0]) return [RAMP[0][1], RAMP[0][2], RAMP[0][3], 0];
  const i = RAMP.findIndex((s) => s[0] >= level);
  if (i < 0) return RAMP[RAMP.length - 1].slice(1) as [number, number, number, number];
  const [a, b] = [RAMP[i - 1], RAMP[i]];
  const t = (level - a[0]) / (b[0] - a[0]);
  return [1, 2, 3, 4].map((k) => a[k] + (b[k] - a[k]) * t) as [number, number, number, number];
}

/** Farbskala der Karte: Farbe je Stufe und ihre Untergrenze in mm/h. */
export const RAIN_SCALE = DWD_STEPS.map(([, , , from], i) => {
  const [r, g, b] = rainColor(i + 1).map(Math.round);
  return { color: `rgb(${r} ${g} ${b})`, from };
});

/** Stufe 1…15, 0 = trocken, -1 = keine Daten (Grau und der Rand der Abdeckung). */
export function rainLevel(r: number, g: number, b: number, a: number): number {
  if (a === 0) return 0;
  if (a === 255) {
    for (let i = 0; i < DWD_STEPS.length; i++) {
      const s = DWD_STEPS[i];
      if (Math.abs(r - s[0]) + Math.abs(g - s[1]) + Math.abs(b - s[2]) < 24) return i + 1;
    }
  }
  return -1;
}

/** Gleitender Mittelwert über eine Achse; mehrfach angewandt fast eine Gauß-Glocke. */
function blurAxis(src: Float32Array, dst: Float32Array, lines: number, length: number, lineStep: number, step: number, radius: number) {
  for (let l = 0; l < lines; l++) {
    const at = (i: number) => src[l * lineStep + Math.max(0, Math.min(length - 1, i)) * step];
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += at(i);
    for (let i = 0; i < length; i++) {
      dst[l * lineStep + i * step] = sum / (2 * radius + 1);
      sum += at(i + radius + 1) - at(i - radius);
    }
  }
}
export function blur(field: Float32Array, w: number, h: number, radius: number, passes: number): Float32Array {
  let a = field;
  let b = new Float32Array(field.length);
  for (let p = 0; p < passes; p++) {
    blurAxis(a, b, h, w, w, 1, radius);
    blurAxis(b, a, w, h, 1, w, radius);
  }
  return a;
}

/** Färbt ein DWD-Bild (RGBA) an Ort und Stelle um; fehlende Daten nur, wo `expected` gesetzt ist (ohne Angabe überall). */
export function paintRain(px: Uint8ClampedArray, w: number, h: number, expected?: Uint8Array) {
  const levels = new Float32Array(w * h);
  const missing = new Uint8Array(w * h);
  for (let i = 0; i < levels.length; i++) {
    const l = rainLevel(px[i * 4], px[i * 4 + 1], px[i * 4 + 2], px[i * 4 + 3]);
    if (l < 0) missing[i] = 1;
    else levels[i] = l;
  }
  // Ein Rasterfeld ist knapp 1,5 Bildpunkte breit: so viel Glättung, dass die Stufen verschwinden, Schauer aber bleiben
  const smooth = blur(levels, w, h, 1, 2);
  const table = Array.from({ length: 15 * 16 + 1 }, (_, i) => rainColor(i / 16));
  for (let i = 0; i < smooth.length; i++) {
    const c = missing[i] && (!expected || expected[i]) ? NO_DATA : table[Math.min(table.length - 1, Math.max(0, Math.round(smooth[i] * 16)))];
    px[i * 4] = c[0];
    px[i * 4 + 1] = c[1];
    px[i * 4 + 2] = c[2];
    px[i * 4 + 3] = c[3] * 255;
  }
}
