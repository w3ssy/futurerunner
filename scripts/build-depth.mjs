#!/usr/bin/env node
/**
 * Tiefenkarte eines Hintergrunds für die 3D-Welt (src/world/, siehe pack.ts).
 *
 *   npm i --no-save @huggingface/transformers sharp
 *   node scripts/build-depth.mjs [bild] [ausgabe.webp]
 *   (ohne Angaben: Deutz – src/assets/design/scene/tag-klar.webp → src/assets/design/scene-depth.webp)
 *
 * Alle Varianten eines Hintergrunds (Tageszeit, Wetter) haben denselben Bildausschnitt;
 * die Tiefe wird einmal aus einer gut ausgeleuchteten Variante geschätzt und gilt für alle.
 * Modell über DEPTH_MODEL wählbar (Standard: Depth Anything V2 Large). Ausgabe: Disparität (groß = nah)
 * mit 16 Bit in src/assets/design/scene-depth.webp (verlustfrei) – Rot = oberes, Grün = unteres Byte,
 * der Shader liest (R * 256 + G) / 65535. Blau = Hintergrundtiefe (8 Bit): nahe Kanten
 * um ERODE px zurückgenommen – daraus entsteht die Ebene, die beim Blick hinter eine
 * Kante sichtbar wird.
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { pipeline, RawImage } from '@huggingface/transformers';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = resolve(process.argv[2] ?? join(ROOT, 'src/assets/design/scene/tag-klar.webp'));
const OUT = resolve(process.argv[3] ?? join(ROOT, 'src/assets/design/scene-depth.webp'));
const model = process.env.DEPTH_MODEL ?? 'onnx-community/depth-anything-v2-large';
/** Verarbeitungsgröße (Vielfaches von 14): höher = schärfere Kanten, langsamer. */
const SIZE = Number(process.env.DEPTH_SIZE ?? 1008);
/** Radius der Hintergrund-Erosion in Bildpixeln. */
const ERODE = 14;

const { data, info } = await sharp(SRC).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const image = new RawImage(new Uint8ClampedArray(data), info.width, info.height, 3);

console.log(`Modell ${model}, Eingabe ${info.width}×${info.height}, Verarbeitung ${SIZE}px …`);
const estimator = await pipeline('depth-estimation', model, { dtype: 'fp32' });
const t0 = Date.now();
const out = await estimator(image, { size: { height: SIZE, width: Math.round((SIZE * 16) / 9 / 14) * 14 } });
const pd = out.predicted_depth;
const [h, w] = pd.dims.slice(-2);
const raw = pd.data;
console.log(`Tiefe ${w}×${h} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// Auf 0–1 normieren (robust gegen Ausreißer) und als 16 Bit in R/G speichern
const sorted = Float32Array.from(raw).sort();
const lo = sorted[Math.floor(sorted.length * 0.001)];
const hi = sorted[Math.floor(sorted.length * 0.999)];
const norm = new Float32Array(w * h);
for (let i = 0; i < w * h; i++) norm[i] = Math.min(1, Math.max(0, (raw[i] - lo) / (hi - lo)));
// zurückgenommen und weichgezeichnet: die hintere Ebene soll eine ruhige Fläche ohne Stufen sein
const back = boxBlur(minFilter(norm, w, h, ERODE), w, h, 10);
let px = Buffer.alloc(w * h * 3);
for (let i = 0; i < w * h; i++) {
  const v = Math.round(norm[i] * 65535);
  px[i * 3] = v >> 8;
  px[i * 3 + 1] = v & 255;
  px[i * 3 + 2] = Math.round(back[i] * 255);
}
let img = sharp(px, { raw: { width: w, height: h, channels: 3 } });
if (w !== info.width || h !== info.height) throw new Error(`Tiefe hat ${w}×${h}, Bild ${info.width}×${info.height}`);
await img.webp({ lossless: true, effort: 6 }).toFile(OUT);
console.log(`→ ${OUT}`);

/** Separabler Minimum-Filter (quadratisches Fenster mit Radius r). */
function minFilter(src, w, h, r) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = 1;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.min(m, src[y * w + k]);
      tmp[y * w + x] = m;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = 1;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.min(m, tmp[k * w + x]);
      out[y * w + x] = m;
    }
  }
  return out;
}

/** Separabler Box-Weichzeichner (Radius r), zweimal angewendet ≈ Gauß. */
function boxBlur(src, w, h, r) {
  let a = src;
  for (let pass = 0; pass < 2; pass++) {
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0, n = 0;
        for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) { sum += a[y * w + k]; n++; }
        tmp[y * w + x] = sum / n;
      }
    }
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        let sum = 0, n = 0;
        for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) { sum += tmp[k * w + x]; n++; }
        out[y * w + x] = sum / n;
      }
    }
    a = out;
  }
  return a;
}
