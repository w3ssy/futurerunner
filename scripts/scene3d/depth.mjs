#!/usr/bin/env node
/**
 * Tiefenschätzung für viele Bilder in einem Lauf (Modell wird nur einmal geladen).
 * Wird von scripts/build-scene3d.py aufgerufen:
 *
 *   node scripts/scene3d/depth.mjs jobs.json
 *
 * jobs.json: [{ "input": "a.png", "output": "a.bin", "size": 1008 }, …]
 * Ausgabe je Job: Rohdaten – uint32 Breite, uint32 Höhe, dann float32 Disparität (relativ, groß = nah).
 * Benötigt: npm i --no-save @huggingface/transformers sharp
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import sharp from 'sharp';
import { pipeline, RawImage } from '@huggingface/transformers';

const jobs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const model = process.env.DEPTH_MODEL ?? 'onnx-community/depth-anything-v2-large';
const estimator = await pipeline('depth-estimation', model, { dtype: 'fp32' });

let done = 0;
for (const job of jobs) {
  if (existsSync(job.output) && !process.env.DEPTH_FORCE) {
    done++;
    continue;
  }
  const { data, info } = await sharp(job.input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const image = new RawImage(new Uint8ClampedArray(data), info.width, info.height, 3);
  const size = job.size ?? 1008;
  const h = Math.round((size * Math.min(1, info.height / info.width)) / 14) * 14;
  const w = Math.round((size * Math.min(1, info.width / info.height)) / 14) * 14;
  const out = await estimator(image, { size: { height: Math.max(h, 14), width: Math.max(w, 14) } });
  const pd = out.predicted_depth;
  const [ph, pw] = pd.dims.slice(-2);
  // auf Bildgröße bringen (bilinear) – Python erwartet Pixel des Eingabebilds
  const src = Float32Array.from(pd.data);
  const dst = new Float32Array(info.width * info.height);
  for (let y = 0; y < info.height; y++) {
    const fy = Math.min(ph - 1, Math.max(0, ((y + 0.5) * ph) / info.height - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(ph - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < info.width; x++) {
      const fx = Math.min(pw - 1, Math.max(0, ((x + 0.5) * pw) / info.width - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(pw - 1, x0 + 1), tx = fx - x0;
      const a = src[y0 * pw + x0] * (1 - tx) + src[y0 * pw + x1] * tx;
      const b = src[y1 * pw + x0] * (1 - tx) + src[y1 * pw + x1] * tx;
      dst[y * info.width + x] = a * (1 - ty) + b * ty;
    }
  }
  const header = Buffer.alloc(8);
  header.writeUInt32LE(info.width, 0);
  header.writeUInt32LE(info.height, 4);
  writeFileSync(job.output, Buffer.concat([header, Buffer.from(dst.buffer)]));
  done++;
  process.stdout.write(`\r  Tiefe ${done}/${jobs.length}`);
}
process.stdout.write('\n');
