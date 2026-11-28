/**
 * Zerlegt eine Szene anhand ihrer Tiefenkarte in Tiefenebenen (Layered Depth Image)
 * und füllt, was jede Ebene hinter näheren Objekten verbirgt. Läuft im Worker, damit
 * die Seite dabei nicht stockt. Motivunabhängig: braucht nur Disparität und Bild.
 *
 *  init: Kanten finden → Schwellen → Ebenen-Zugehörigkeit, Kantenmasken (volle
 *        Auflösung) und je Ebene eine glatte Tiefenfläche (halbe Auflösung)
 *  fill: je Ebene die Farben hinter Vordergrund auffüllen (halbe Auflösung)
 */

export interface LayersResult {
  type: 'layers';
  count: number;
  thresholds: number[];
  /**
   * count × w × h × 2: R = 255, wo die Ebene gezeichnet wird – ihre eigenen Pixel und, hinter
   * näheren Objekten, nur dort, wo sie die Ebene direkt daneben ist (nicht tief verborgen);
   * G = 255 für die eigenen Pixel (dort Originalbild, sonst Füllung).
   */
  masks: Uint8Array;
  /** count × hw × hh: Disparität der Ebene, unter Verdeckungen glatt fortgesetzt. */
  depth: Float32Array;
  w: number;
  h: number;
  hw: number;
  hh: number;
}

export interface FillResult {
  type: 'fill';
  id: string;
  /** count × hw × hh × 4: Füllfarbe (RGB), A ungenutzt. Welche Pixel einer Ebene gehören, entscheidet der Shader aus den Masken. */
  data: Uint8Array;
}

type Msg =
  | { type: 'init'; disp: Float32Array; w: number; h: number; maxLayers: number }
  | { type: 'fill'; id: string; bitmap: ImageBitmap };

let owner: Uint8Array | null = null;
let count = 1;
let W = 0, H = 0, HW = 0, HH = 0;

self.onmessage = (e: MessageEvent<Msg>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    const res = init(msg.disp, msg.w, msg.h, msg.maxLayers);
    (self as unknown as Worker).postMessage(res, [res.masks.buffer, res.depth.buffer]);
  } else if (msg.type === 'fill') {
    const data = fill(msg.bitmap);
    (self as unknown as Worker).postMessage({ type: 'fill', id: msg.id, data } satisfies FillResult, [data.buffer]);
  }
};

// ── Ebenen ────────────────────────────────────────────────────────────────────

/** Schwellen genau zwischen Vorder- und Hintergrund der markantesten Tiefenkanten. */
function findThresholds(d: Float32Array, w: number, h: number, max: number): number[] {
  const BINS = 512;
  const hist = new Float64Array(BINS);
  const add = (a: number, b: number) => {
    const hi = Math.max(a, b), lo = Math.min(a, b);
    // Gewicht = Disparitätssprung: proportional zur Parallaxe, also zur sichtbaren Lücke bei Kamerabewegung
    if (hi - lo > 0.012 && hi > lo * 1.2) hist[Math.min(BINS - 1, Math.floor(((hi + lo) / 2) * BINS))] += hi - lo;
  };
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      add(d[i], d[i + 1]);
      add(d[i], d[i + w]);
    }
  }
  // glätten
  const sm = new Float64Array(BINS);
  for (let i = 0; i < BINS; i++) {
    let s = 0, n = 0;
    for (let k = -4; k <= 4; k++) {
      const j = i + k;
      if (j < 0 || j >= BINS) continue;
      const wgt = Math.exp(-(k * k) / 8);
      s += hist[j] * wgt;
      n += wgt;
    }
    sm[i] = s / n;
  }
  const out: number[] = [];
  let first = 0;
  for (let n = 0; n < max - 1; n++) {
    let best = -1, bi = 0;
    for (let i = 1; i < BINS; i++) if (sm[i] > best) [best, bi] = [sm[i], i];
    if (best <= 0) break;
    if (!first) first = best;
    else if (best < first * 0.03) break;
    out.push((bi + 0.5) / BINS);
    // Nachbarschaft unterdrücken (relativ: ferne Werte liegen dichter)
    const r = Math.max(4, Math.round(bi * 0.3));
    for (let i = Math.max(0, bi - r); i <= Math.min(BINS - 1, bi + r); i++) sm[i] = 0;
  }
  // Jede Schwelle ins nächste Tal der Pixelverteilung schieben: Dort läuft keine Fläche
  // durch, sonst klafft an der Naht einer durchgehenden Fläche (Überhang, Boden) ein Spalt
  const pix = new Float64Array(BINS);
  for (let i = 0; i < w * h; i++) pix[Math.min(BINS - 1, Math.floor(d[i] * BINS))]++;
  const ps = new Float64Array(BINS);
  for (let i = 0; i < BINS; i++) {
    let s = 0;
    for (let k = -2; k <= 2; k++) s += pix[Math.min(BINS - 1, Math.max(0, i + k))];
    ps[i] = s;
  }
  const moved = out.map((t) => {
    const c = Math.floor(t * BINS);
    const r = Math.max(4, Math.round(c * 0.12));
    let best = c;
    for (let i = Math.max(1, c - r); i <= Math.min(BINS - 2, c + r); i++) if (ps[i] < ps[best]) best = i;
    return (best + 0.5) / BINS;
  });
  return [...new Set(moved)].sort((a, b) => a - b);
}

/**
 * Für jeden Pixel die Ebene des nächstgelegenen ferneren Pixels (Ebene < eigene Ebene),
 * per Abstandstransformation mit Labels (Chamfer, zwei Durchläufe) auf halber Auflösung.
 */
function behindLayers(own: Uint8Array, w: number, h: number, count: number): Uint8Array {
  const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
  const out = new Uint8Array(w * h);
  const dist = new Float32Array(hw * hh);
  const lab = new Uint8Array(hw * hh);
  const ownHalf = new Uint8Array(hw * hh);
  for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) ownHalf[y * hw + x] = own[Math.min(h - 1, y * 2) * w + Math.min(w - 1, x * 2)];
  const D = Math.SQRT2;
  for (let L = 1; L < count; L++) {
    for (let i = 0; i < hw * hh; i++) {
      if (ownHalf[i] < L) {
        dist[i] = 0;
        lab[i] = ownHalf[i];
      } else {
        dist[i] = 1e9;
        lab[i] = 0;
      }
    }
    const relax = (i: number, j: number, c: number) => {
      if (dist[j] + c < dist[i]) {
        dist[i] = dist[j] + c;
        lab[i] = lab[j];
      }
    };
    for (let y = 0; y < hh; y++) {
      for (let x = 0; x < hw; x++) {
        const i = y * hw + x;
        if (x > 0) relax(i, i - 1, 1);
        if (y > 0) {
          relax(i, i - hw, 1);
          if (x > 0) relax(i, i - hw - 1, D);
          if (x < hw - 1) relax(i, i - hw + 1, D);
        }
      }
    }
    for (let y = hh - 1; y >= 0; y--) {
      for (let x = hw - 1; x >= 0; x--) {
        const i = y * hw + x;
        if (x < hw - 1) relax(i, i + 1, 1);
        if (y < hh - 1) {
          relax(i, i + hw, 1);
          if (x < hw - 1) relax(i, i + hw + 1, D);
          if (x > 0) relax(i, i + hw - 1, D);
        }
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (own[i] === L) out[i] = lab[(y >> 1) * hw + (x >> 1)];
      }
    }
  }
  return out;
}

/** Breite des unsicheren Saums an Tiefenkanten (Bildpixel). */
const EDGE_BAND_PX = 6;

/**
 * Jeder Pixel übernimmt die vorderste Ebene im Umkreis r – samt deren Tiefe (größte
 * Disparität im Umkreis). Gibt die Disparität zurück, mit der die Ebenentiefen gebaut werden.
 */
function claimEdgeBand(own: Uint8Array, d: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmpO = new Uint8Array(w * h);
  const tmpD = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let o = 0, m = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) {
        const i = y * w + k;
        if (own[i] > o) o = own[i];
        if (d[i] > m) m = d[i];
      }
      tmpO[y * w + x] = o;
      tmpD[y * w + x] = m;
    }
  }
  const out = new Float32Array(d);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let o = 0, m = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) {
        const i = k * w + x;
        if (tmpO[i] > o) o = tmpO[i];
        if (tmpD[i] > m) m = tmpD[i];
      }
      const i = y * w + x;
      if (o > own[i]) {
        own[i] = o;
        out[i] = m;
      }
    }
  }
  return out;
}

/** Größte Verschiebung zwischen Ebenen bei Kamerabewegung (Bildpixel) – mit Reserve. */
const HIDDEN_PX = 80;

/** 1, wo im Quadrat mit Radius r alle Pixel zu Ebene ≥ k gehören (binäre Erosion über Präfixsummen). */
function erode(own: Uint8Array, w: number, h: number, k: number, r: number): Uint8Array {
  const rowOk = new Uint8Array(w * h);
  const pre = new Int32Array(Math.max(w, h) + 1);
  for (let y = 0; y < h; y++) {
    pre[0] = 0;
    for (let x = 0; x < w; x++) pre[x + 1] = pre[x] + (own[y * w + x] >= k ? 0 : 1);
    for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - r), b = Math.min(w, x + r + 1);
      rowOk[y * w + x] = pre[b] - pre[a] === 0 ? 1 : 0;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    pre[0] = 0;
    for (let y = 0; y < h; y++) pre[y + 1] = pre[y] + (rowOk[y * w + x] ? 0 : 1);
    for (let y = 0; y < h; y++) {
      const a = Math.max(0, y - r), b = Math.min(h, y + r + 1);
      out[y * w + x] = pre[b] - pre[a] === 0 ? 1 : 0;
    }
  }
  return out;
}

/**
 * Pixel, deren Ebene im Fenster (Radius r) weniger als minCount Pixel hat, gehen an die
 * Ebene, die im Fenster am häufigsten ist.
 */
function removeSlivers(own: Uint8Array, w: number, h: number, count: number, r: number, minCount: number) {
  const counts: Uint8Array[] = [];
  const integral = new Int32Array((w + 1) * (h + 1));
  for (let k = 0; k < count; k++) {
    integral.fill(0);
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += own[y * w + x] === k ? 1 : 0;
        integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + row;
      }
    }
    const c = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        c[y * w + x] = integral[y1 * (w + 1) + x1] - integral[y0 * (w + 1) + x1] - integral[y1 * (w + 1) + x0] + integral[y0 * (w + 1) + x0];
      }
    }
    counts.push(c);
  }
  for (let i = 0; i < w * h; i++) {
    if (counts[own[i]][i] >= minCount) continue;
    let best = own[i], bc = -1;
    for (let k = 0; k < count; k++) {
      if (k !== own[i] && counts[k][i] > bc) [best, bc] = [k, counts[k][i]];
    }
    own[i] = best;
  }
}

/** In Kantenzonen (großer Sprung in der Umgebung) auf den näheren Extremwert setzen. */
function snapEdges(d: Float32Array, w: number, h: number, r: number): Float32Array {
  const mn = new Float32Array(w * h), mx = new Float32Array(w * h);
  const tmn = new Float32Array(w * h), tmx = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a = 1, b = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) {
        const v = d[y * w + k];
        if (v < a) a = v;
        if (v > b) b = v;
      }
      tmn[y * w + x] = a;
      tmx[y * w + x] = b;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let a = 1, b = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) {
        if (tmn[k * w + x] < a) a = tmn[k * w + x];
        if (tmx[k * w + x] > b) b = tmx[k * w + x];
      }
      mn[y * w + x] = a;
      mx[y * w + x] = b;
    }
  }
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = mn[i], b = mx[i], v = d[i];
    out[i] = b - a > 0.04 && b > a * 1.3 ? (v - a < b - v ? a : b) : v;
  }
  return out;
}

function init(d: Float32Array, w: number, h: number, maxLayers: number): LayersResult {
  W = w;
  H = h;
  HW = Math.ceil(w / 2);
  HH = Math.ceil(h / 2);
  // Weiche Übergänge an Kanten hart einer Seite zuordnen – sonst landen Zwischenwerte
  // (z. B. am Rand dünner Geländerstäbe) in Zwischenebenen und laufen als Geister mit
  d = snapEdges(d, w, h, 6);
  const thresholds = findThresholds(d, w, h, maxLayers);
  count = thresholds.length + 1;
  owner = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    let k = 0;
    while (k < thresholds.length && d[i] > thresholds[k]) k++;
    owner[i] = k;
  }
  // Splitter (nur wenige Pixel breite Ebenenteile, z. B. ein Saum am Überhang) der
  // umgebenden Mehrheit zuschlagen – ihre Füllung würde sonst als graues Band hervorschauen
  removeSlivers(owner, w, h, count, 4, 22);
  removeSlivers(owner, w, h, count, 4, 22);
  // Saum an Tiefenkanten dem Vordergrund zuschlagen: Die Kanten der Tiefenkarte liegen
  // nicht pixelgenau auf den Farbkanten. Sonst blieben Pixel von Gebäude, Geländer oder
  // Überhang in der Hintergrundebene zurück und stünden bei Bewegung als Geisterstreifen da.
  const dLayer = claimEdgeBand(owner, d, w, h, EDGE_BAND_PX);

  // Hinter einem näheren Objekt setzt sich nur die Ebene fort, die direkt daneben sichtbar
  // ist (Ebene des nächstgelegenen ferneren Pixels) – alle anderen bleiben dort durchsichtig
  const behind = behindLayers(owner, w, h, count);
  const masks = new Uint8Array(count * w * h * 2);
  for (let k = 0; k < count; k++) {
    const off = k * w * h * 2;
    // Was die nächste Ebene mit mehr als HIDDEN_PX Abstand zum Rand bedeckt, bleibt auch bei Kamerabewegung verborgen
    const covered = k + 1 < count ? erode(owner, w, h, k + 1, HIDDEN_PX) : null;
    for (let i = 0; i < w * h; i++) {
      const own = owner[i] === k;
      const vis = k === 0 || own || (owner[i] > k && behind[i] === k);
      masks[off + i * 2] = vis && !(covered && covered[i]) ? 255 : 0;
      masks[off + i * 2 + 1] = own ? 255 : 0;
    }
  }

  const depth = new Float32Array(count * HW * HH);
  const wts = new Float32Array(HW * HH);
  const vals = new Float32Array(HW * HH);
  for (let k = 0; k < count; k++) {
    wts.fill(0);
    vals.fill(0);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (owner[i] !== k) continue;
        const j = (y >> 1) * HW + (x >> 1);
        vals[j] += dLayer[i];
        wts[j] += 1;
      }
    }
    for (let j = 0; j < vals.length; j++) if (wts[j] > 0) vals[j] /= wts[j];
    pushPull(vals, wts, HW, HH, 1);
    depth.set(vals, k * HW * HH);
  }
  return { type: 'layers', count, thresholds, masks, depth, w, h, hw: HW, hh: HH };
}

// ── Füllung ───────────────────────────────────────────────────────────────────

function fill(bitmap: ImageBitmap): Uint8Array {
  const own = owner!;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, W, H);
  bitmap.close();
  const px = ctx.getImageData(0, 0, W, H).data;

  const n = HW * HH;
  const out = new Uint8Array(count * n * 4);
  const vals = new Float32Array(n * 3);
  const wts = new Float32Array(n);
  for (let k = 0; k < count; k++) {
    vals.fill(0);
    wts.fill(0);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (own[i] !== k) continue;
        const j = (y >> 1) * HW + (x >> 1);
        vals[j * 3] += px[i * 4];
        vals[j * 3 + 1] += px[i * 4 + 1];
        vals[j * 3 + 2] += px[i * 4 + 2];
        wts[j] += 1;
      }
    }
    for (let j = 0; j < n; j++) {
      if (wts[j] > 0) {
        vals[j * 3] /= wts[j];
        vals[j * 3 + 1] /= wts[j];
        vals[j * 3 + 2] /= wts[j];
      }
    }
    pushPull(vals, wts, HW, HH, 3);
    const off = k * n * 4;
    for (let j = 0; j < n; j++) {
      out[off + j * 4] = vals[j * 3];
      out[off + j * 4 + 1] = vals[j * 3 + 1];
      out[off + j * 4 + 2] = vals[j * 3 + 2];
      out[off + j * 4 + 3] = 255;
    }
  }
  return out;
}

/**
 * Push-Pull-Füllung: Lücken (Gewicht 0) werden aus einer Pyramide gröberer Stufen
 * weich aufgefüllt. Bekannte Werte bleiben unverändert.
 */
function pushPull(vals: Float32Array, wts: Float32Array, w: number, h: number, c: number) {
  if (w <= 1 && h <= 1) return;
  const cw = Math.ceil(w / 2), ch = Math.ceil(h / 2);
  const cv = new Float32Array(cw * ch * c);
  const cwt = new Float32Array(cw * ch);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const wt = wts[i] > 0 ? 1 : 0;
      if (!wt) continue;
      const j = (y >> 1) * cw + (x >> 1);
      for (let k = 0; k < c; k++) cv[j * c + k] += vals[i * c + k];
      cwt[j] += 1;
    }
  }
  let missing = false;
  for (let j = 0; j < cw * ch; j++) {
    if (cwt[j] > 0) for (let k = 0; k < c; k++) cv[j * c + k] /= cwt[j];
    else missing = true;
  }
  if (missing) pushPull(cv, cwt, cw, ch, c);
  // Lücken bilinear aus der gröberen Stufe
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (wts[i] > 0) continue;
      const fx = Math.min(cw - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
      const fy = Math.min(ch - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1);
      const tx = fx - x0, ty = fy - y0;
      for (let k = 0; k < c; k++) {
        const a = cv[(y0 * cw + x0) * c + k], b = cv[(y0 * cw + x1) * c + k];
        const cc = cv[(y1 * cw + x0) * c + k], dd = cv[(y1 * cw + x1) * c + k];
        vals[i * c + k] = (a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + dd * tx) * ty;
      }
    }
  }
}
