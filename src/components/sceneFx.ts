/**
 * Bewegte Effekte über dem Deutz-Bild, gezeichnet auf ein Canvas:
 * – Regen in zwei Tiefenschichten (Stärke folgt dem echten Wetter)
 * – Wellenbewegung der Lichtspiegelungen auf dem Rhein
 * – Regentropfen-Spritzer auf dem nassen Boden und dem Wasser
 *
 * Alle Motivkoordinaten beziehen sich auf das Originalbild (1672 × 941).
 * Das Canvas deckt dieselbe Fläche ab wie das <img> mit object-fit: cover;
 * die Bildposition kommt aus den CSS-Variablen --pos-x / --pos-y.
 */

export const IMG_W = 1672;
export const IMG_H = 941;

/** Wasserfläche zwischen Brückenpfeilern und Oberkante Geländer. */
const WATER_TOP = 596;
const WATER_POLY: [number, number][] = [
  [0, WATER_TOP],
  [1352, WATER_TOP],
  [1352, 646],
  [1100, 660],
  [850, 678],
  [400, 705],
  [0, 728],
];
const waterBottom = (x: number) => 728 - Math.min(x, 1352) * 0.061;
/** Oberkante des sichtbaren Bodens (hinter dem Geländer). */
const floorTop = (x: number) => Math.max(702, 872 - x * 0.124);

const FPS = 30;
const MAX_DROPS = 420;

interface Drop {
  x: number;
  y: number;
  len: number;
  speed: number;
  near: boolean;
}

interface Splash {
  x: number;
  y: number;
  age: number;
  life: number;
  size: number;
}

export interface SceneFx {
  setRain(level: number): void;
  /** Neues Hintergrundbild; die Wasserbewegung blendet in fadeMs vom alten herüber. */
  setImage(img: HTMLImageElement, fadeMs: number): void;
  /** Strömungstempo des Rheins (1 = normal), z. B. aus dem Abfluss am Pegel Köln. */
  setFlow(factor: number): void;
  stop(): void;
}

export function startSceneFx(canvas: HTMLCanvasElement, initialImg: HTMLImageElement, initialRain: number): SceneFx {
  let img = initialImg;
  let prevImg: HTMLImageElement | null = null;
  let fadeStart = 0;
  let fadeMs = 0;
  let flow = 1;
  let targetFlow = 1;
  /** Phase der Wasserbewegung – läuft mit dem Strömungstempo, nicht mit der Uhr. */
  let tw = 0;
  const ctx = canvas.getContext('2d');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let targetRain = clamp01(initialRain);
  let rain = targetRain;
  let raf = 0;
  let last = 0;
  let t = 0;
  let W = 0;
  let H = 0;
  let dpr = 1;
  // Abbildung Bildkoordinaten → Canvas-Pixel
  let s = 1;
  let ox = 0;
  let oy = 0;

  const drops: Drop[] = [];
  const splashes: Splash[] = [];
  let splashDebt = 0;

  function measure() {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = Math.max(1, Math.round(rect.width * dpr));
    H = Math.max(1, Math.round(rect.height * dpr));
    canvas.width = W;
    canvas.height = H;
    const cs = getComputedStyle(canvas);
    const px = parseFloat(cs.getPropertyValue('--pos-x')) || 0.5;
    const py = parseFloat(cs.getPropertyValue('--pos-y')) || 0.5;
    s = Math.max(W / IMG_W, H / IMG_H);
    ox = (W - IMG_W * s) * px;
    oy = (H - IMG_H * s) * py;
    drops.length = 0;
    for (let i = 0; i < MAX_DROPS; i++) drops.push(newDrop(true));
  }

  function newDrop(anywhere: boolean): Drop {
    const near = Math.random() < 0.28;
    const len = (near ? 22 + Math.random() * 22 : 9 + Math.random() * 11) * dpr;
    return {
      x: Math.random() * (W + H * 0.1),
      y: anywhere ? Math.random() * H : -len - Math.random() * H * 0.2,
      len,
      speed: H * (near ? 1.5 + Math.random() * 0.5 : 0.85 + Math.random() * 0.3),
      near,
    };
  }

  // Eigene Kopie der gerade gewählten srcset-Variante: Beim <img> meldet naturalWidth
  // eine auf die Pixeldichte umgerechnete Breite, drawImage arbeitet aber in Bitmap-Pixeln.
  const sources = new Map<string, HTMLImageElement>();
  function sourceImage(el: HTMLImageElement): HTMLImageElement | null {
    const url = el.currentSrc || el.src;
    if (!url) return null;
    let source = sources.get(url);
    if (!source) {
      if (sources.size >= 4) sources.delete(sources.keys().next().value as string);
      source = new Image();
      source.decoding = 'async';
      source.src = url;
      sources.set(url, source);
    }
    return source.complete && source.naturalWidth ? source : null;
  }

  function drawWater(now: number) {
    if (!ctx) return;
    const cur = sourceImage(img);
    if (!cur) return;
    const k = prevImg && fadeMs > 0 ? Math.min(1, (now - fadeStart) / fadeMs) : 1;
    const prev = k < 1 && prevImg ? sourceImage(prevImg) : null;
    if (k >= 1) prevImg = null;
    if (prev) {
      drawWaterFrom(prev, 1);
      drawWaterFrom(cur, k);
    } else {
      drawWaterFrom(cur, 1);
    }
  }

  function drawWaterFrom(src: HTMLImageElement, alpha: number) {
    if (!ctx) return;
    const ss = src.naturalWidth / IMG_W;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    WATER_POLY.forEach(([x, y], i) => (i ? ctx.lineTo(ox + x * s, oy + y * s) : ctx.moveTo(ox + x * s, oy + y * s)));
    ctx.closePath();
    ctx.clip();
    const bottom = 728;
    const step = 2;
    for (let y = WATER_TOP; y < bottom; y += step) {
      const depth = (y - WATER_TOP) / (bottom - WATER_TOP);
      // feine Kräuselung der Lichtspiegelungen
      const ripple = Math.sin(y * 0.45 - tw * 1.7 + Math.sin(y * 0.06 + tw * 0.45) * 2.2) * (0.5 + depth * 2.4);
      // langsame, breite Dünung: der Fluss hebt und senkt sich ganz leicht
      const swell = Math.sin(y * 0.07 - tw * 0.55) * (0.8 + depth * 2.2);
      const dy = Math.sin(tw * 0.4 + y * 0.025) * (0.4 + depth * 0.9);
      const dx = ripple + swell;
      ctx.drawImage(src, 0, (y + dy) * ss, src.naturalWidth, step * ss, ox + dx * s, oy + y * s, IMG_W * s, step * s + 0.6);
    }
    ctx.restore();
  }

  function drawRain(dt: number, level: number, slant: number) {
    if (!ctx) return;
    const active = Math.round(level * MAX_DROPS);
    if (active === 0) return;
    for (const near of [false, true]) {
      ctx.beginPath();
      for (let i = 0; i < active; i++) {
        const d = drops[i];
        if (d.near !== near) continue;
        d.y += d.speed * dt;
        d.x -= d.speed * dt * slant;
        if (d.y - d.len > H) Object.assign(d, newDrop(false));
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - d.len * slant, d.y + d.len);
      }
      ctx.lineWidth = (near ? 1.3 : 0.8) * dpr;
      ctx.strokeStyle = near ? 'rgba(205, 230, 242, 0.32)' : 'rgba(170, 205, 222, 0.22)';
      ctx.stroke();
    }
  }

  function drawSplashes(dt: number, level: number) {
    if (!ctx) return;
    splashDebt += level * 38 * dt;
    while (splashDebt >= 1) {
      splashDebt -= 1;
      const x = Math.random() * IMG_W;
      let y: number;
      let size: number;
      if (Math.random() < 0.38 && x < 1352) {
        const yb = waterBottom(x);
        y = WATER_TOP + 6 + Math.random() * (yb - WATER_TOP - 8);
        size = 2 + ((y - WATER_TOP) / (yb - WATER_TOP)) * 4;
      } else {
        const top = floorTop(x);
        y = top + Math.random() * (IMG_H - top);
        size = 3 + ((y - 700) / (IMG_H - 700)) * 7;
      }
      splashes.push({ x, y, age: 0, life: 0.45 + Math.random() * 0.35, size });
    }
    ctx.lineWidth = 1 * dpr;
    for (let i = splashes.length - 1; i >= 0; i--) {
      const p = splashes[i];
      p.age += dt;
      if (p.age >= p.life) {
        splashes.splice(i, 1);
        continue;
      }
      const k = p.age / p.life;
      const rx = p.size * (0.3 + k) * s;
      ctx.beginPath();
      ctx.ellipse(ox + p.x * s, oy + p.y * s, rx, rx * 0.3, 0, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(215, 235, 245, ${(0.45 * (1 - k)).toFixed(3)})`;
      ctx.stroke();
    }
  }

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (now - last < 1000 / FPS - 1) return;
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 1 / FPS;
    last = now;
    t += dt;
    flow += (targetFlow - flow) * Math.min(1, dt * 0.3);
    tw += dt * flow;
    rain += (targetRain - rain) * Math.min(1, dt * 0.8);
    if (!ctx) return;
    // Böen: Zwei langsame, gegeneinander verschobene Wellen (≈ 48 s und 2 min)
    // lassen den Regen mal anschwellen, mal nachlassen – und dabei schräger fallen.
    const g = 0.5 + 0.5 * (0.6 * Math.sin(t * 0.13) + 0.4 * Math.sin(t * 0.052 + 1.3));
    const level = Math.min(1, rain * (0.5 + 0.8 * g));
    const slant = 0.04 + 0.07 * g;
    ctx.clearRect(0, 0, W, H);
    drawWater(now);
    drawSplashes(dt, level);
    drawRain(dt, level, slant);
  }

  function run() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (reduced.matches || document.hidden) {
      ctx?.clearRect(0, 0, W, H);
      return;
    }
    last = 0;
    raf = requestAnimationFrame(frame);
  }

  const ro = new ResizeObserver(() => {
    measure();
  });
  ro.observe(canvas);
  measure();
  document.addEventListener('visibilitychange', run);
  reduced.addEventListener('change', run);
  run();

  return {
    setRain(level) {
      targetRain = clamp01(level);
    },
    setImage(next, ms) {
      if (next === img) return;
      prevImg = img;
      img = next;
      fadeStart = performance.now();
      fadeMs = Math.max(0, ms);
    },
    setFlow(factor) {
      targetFlow = Number.isFinite(factor) ? Math.min(1.8, Math.max(0.6, factor)) : 1;
    },
    stop() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('visibilitychange', run);
      reduced.removeEventListener('change', run);
    },
  };
}

function clamp01(n: number) {
  return Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
}
