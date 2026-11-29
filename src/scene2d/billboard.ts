import { META } from './assets';

/**
 * Großer Werbebildschirm am Hochhaus links vom Dom (Cyberpunk-Medienfassade) auf der
 * linken, hellen Fassade des vorderen Turms – perspektivisch an deren Kanten ausgerichtet.
 * Zeigt nacheinander die Motive aus src/assets/scene2d/ads/ (Format 2:5, auf die schmale
 * Fassade horizontal gestaucht) und wechselt mit Glitch-Übergang. Nachts mit Lichtschein,
 * farbigem Schimmer auf der Fassade und flackernder Spiegelung im Rhein; tagsüber blasser
 * mit Himmelsspiegelung. Ohne eigene Motive: Platzhalter. Koordinaten in Bildpixeln (META 1920×1072).
 */

export interface BillboardEnv {
  t: number;
  dt: number;
  /** 0 = Tag, 1 = Nacht */
  night: number;
  fog: number;
}

/**
 * Linke Fassade des vorderen Turms als perspektivisches Viereck, vermessen an den
 * Szenenbildern: Kanten links x ≈ 606 und rechts x ≈ 638,5 (senkrecht, dahinter beginnt
 * die Schattenseite); die Dachkante steigt nach rechts von y 366,7 auf 361,8 (Fluchtpunkt
 * links), die Unterkante entsprechend flacher. Der Bildschirm schließt oben bündig an die
 * Dachkante an und füllt die Fassadenbreite.
 */
interface Face {
  x0: number;
  x1: number;
  /** Ober-/Unterkante links und rechts */
  t0: number;
  t1: number;
  b0: number;
  b1: number;
}
// Oberkante bündig an der Dachkante, gemessen im Zoom der Vorschau: (606,2 | 366,7) → (638,3 | 361,8).
// Fluchtpunkt daraus (Horizont ≈ y 650) ergibt für die Unterkante ca. 2,6 px Anstieg.
const FRONT: Face = { x0: 606.6, x1: 638, t0: 367.4, t1: 362.6, b0: 500, b1: 497.4 };
/** Umriss (für Lichtschein und Spiegelung). */
const SCREEN = { x: FRONT.x0, y: FRONT.t1, w: FRONT.x1 - FRONT.x0, h: FRONT.b0 - FRONT.t1 };
/** Spalten für die perspektivische Abbildung. */
const COLS = 18;
/** Platzhalter: Anteil des Hauptinhalts (links), rechts Deko. */
const SPLIT = 0.6;
const SHOW_S = 8;
const GLITCH_S = 0.55;

const AD_FILES = import.meta.glob<string>('../assets/scene2d/ads/*.{png,jpg,jpeg,webp}', { eager: true, import: 'default' });

interface Ad {
  src: CanvasImageSource;
  /** weichgezeichnete Fassung mit transparentem Rand für den Lichtschein (siehe GLOW) */
  glow: HTMLCanvasElement;
  /** mittlere Farbe des Motivs (für den Schimmer auf der Fassade) */
  tint: [number, number, number];
}

/** Lichtschein-Leinwand: Motiv mittig (inner, 2:5), ringsum Platz zum Auslaufen. */
const GLOW = { w: 64, h: 100, ix: 20, iy: 20, iw: 24, ih: 60 };

function sizeOf(src: CanvasImageSource): { w: number; h: number } {
  if (src instanceof HTMLImageElement) return { w: src.naturalWidth || 400, h: src.naturalHeight || 1000 };
  const s = src as HTMLCanvasElement;
  return { w: s.width || 400, h: s.height || 1000 };
}

function analyse(src: CanvasImageSource): Pick<Ad, 'glow' | 'tint'> {
  const glow = document.createElement('canvas');
  glow.width = GLOW.w;
  glow.height = GLOW.h;
  const gg = glow.getContext('2d')!;
  gg.filter = 'blur(6px)';
  gg.drawImage(src, GLOW.ix, GLOW.iy, GLOW.iw, GLOW.ih);
  gg.filter = 'none';

  const probe = document.createElement('canvas');
  probe.width = 8;
  probe.height = 20;
  const g = probe.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(src, 0, 0, 8, 20);
  const d = g.getImageData(0, 0, 8, 20).data;
  let r = 0;
  let gr = 0;
  let b = 0;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i];
    gr += d[i + 1];
    b += d[i + 2];
  }
  const n = d.length / 4;
  // Farbe kräftigen, damit der Schimmer nicht grau wirkt
  const avg = [r / n, gr / n, b / n];
  const max = Math.max(...avg, 1);
  const tint = avg.map((v) => Math.round(Math.min(255, (v / max) * 255))) as [number, number, number];
  return { glow, tint };
}

/** Platzhalter-Motive (2:5), solange keine eigenen Grafiken im Ordner liegen. */
function placeholders(): CanvasImageSource[] {
  const W = 400;
  const H = 1000;
  const fx = (W * SPLIT) / 2; // Mitte der Vorderseite
  const make = (draw: (c: CanvasRenderingContext2D) => void) => {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const c = cv.getContext('2d')!;
    c.textAlign = 'center';
    // Text nie breiter als die Vorderseite (mit Rand): bei Bedarf horizontal stauchen
    const fill = c.fillText.bind(c);
    c.fillText = (text: string, x: number, y: number) => fill(text, x, y, W * SPLIT - 28);
    draw(c);
    return cv;
  };
  const font = (px: number, weight = 700) => `${weight} ${px}px 'Barlow Condensed', 'Arial Narrow', sans-serif`;
  const jp = (px: number) => `700 ${px}px 'Noto Sans JP', 'Yu Gothic', 'Meiryo', sans-serif`;
  /** Schattenseite: Leuchtbalken und senkrechte Schrift */
  const side = (c: CanvasRenderingContext2D, chars: string[], color: string, bar: string) => {
    const sx = W * SPLIT;
    c.fillStyle = bar;
    c.fillRect(sx + 6, 40, 10, H - 80);
    c.fillStyle = color;
    c.font = jp(84);
    chars.forEach((ch, i) => c.fillText(ch, sx + (W - sx) / 2 + 8, 150 + i * 120));
  };

  return [
    make((c) => {
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#12002a');
      g.addColorStop(1, '#3a0058');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      c.fillStyle = '#00f0ff';
      c.font = font(84);
      c.fillText('RHEIN', fx, 170);
      c.fillText('TAXI', fx, 250);
      c.strokeStyle = '#00f0ff';
      c.lineWidth = 10;
      c.beginPath();
      c.ellipse(fx, 440, 90, 34, 0, 0, Math.PI * 2);
      c.stroke();
      c.fillStyle = '#ff2bd6';
      c.fillRect(fx - 55, 395, 110, 26);
      c.fillStyle = '#ffffff';
      c.font = font(40, 600);
      c.fillText('ÜBER DEN', fx, 650);
      c.fillText('FLUSS', fx, 695);
      c.fillStyle = '#ff2bd6';
      c.font = font(64);
      c.fillText('90 s', fx, 820);
      side(c, ['タ', 'ク', 'シ', 'ー'], '#ff2bd6', '#00f0ff');
    }),
    make((c) => {
      c.fillStyle = '#1a0d00';
      c.fillRect(0, 0, W, H);
      c.fillStyle = '#ffb000';
      c.font = font(80);
      c.fillText('KÖLSCH', fx, 150);
      c.fillStyle = '#ff3b6b';
      c.font = font(76);
      c.fillText('2.0', fx, 230);
      c.strokeStyle = '#ffb000';
      c.lineWidth = 9;
      c.strokeRect(fx - 42, 300, 84, 300);
      c.fillStyle = 'rgba(255, 176, 0, 0.8)';
      c.fillRect(fx - 37, 370, 74, 225);
      c.fillStyle = '#fff3d6';
      c.fillRect(fx - 37, 330, 74, 40);
      c.font = font(40, 600);
      c.fillText('JETZT', fx, 720);
      c.fillText('SYNTHETISCH', fx, 765);
      side(c, ['ビ', 'ー', 'ル'], '#ffb000', '#ff3b6b');
    }),
    make((c) => {
      c.fillStyle = '#05000c';
      c.fillRect(0, 0, W, H);
      c.fillStyle = '#ff2b8a';
      c.font = jp(150);
      ['ケ', 'ル', 'ン'].forEach((ch, i) => c.fillText(ch, fx, 230 + i * 190));
      c.fillStyle = '#00e5ff';
      c.font = font(46, 600);
      c.fillText('KÖLN', fx, 860);
      c.fillText('2087', fx, 910);
      c.fillRect(W * SPLIT + 10, 60, 8, H - 120);
      c.fillStyle = '#ff2b8a';
      for (let y = 80; y < H - 80; y += 46) c.fillRect(W * SPLIT + 34, y, 90, 22);
    }),
  ];
}

/** Lichtschein so zeichnen, dass sein Motivbereich genau auf dem Bildschirm liegt. */
function drawGlow(c: CanvasRenderingContext2D, glow: HTMLCanvasElement, dx = 0, spread = 1) {
  const sx = (SCREEN.w / GLOW.iw) * spread;
  const sy = (SCREEN.h / GLOW.ih) * spread;
  const cx = SCREEN.x + SCREEN.w / 2 + dx;
  const cy = SCREEN.y + SCREEN.h / 2;
  c.drawImage(glow, cx - (GLOW.ix + GLOW.iw / 2) * sx, cy - (GLOW.iy + GLOW.ih / 2) * sy, GLOW.w * sx, GLOW.h * sy);
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

/** Punkt auf einer Fläche: u quer (0 links … 1 rechts), v hoch (0 oben … 1 unten). */
function facePoint(f: Face, u: number, v: number): [number, number] {
  return [lerp(f.x0, f.x1, u), lerp(lerp(f.t0, f.t1, u), lerp(f.b0, f.b1, u), v)];
}

/**
 * Quellbereich (sx0…sx1 × sy…sy+sh) auf eine Fläche zwischen den Höhen v0…v1 legen –
 * in schmalen Spalten, die jeweils der schrägen Ober- und Unterkante folgen.
 */
function drawOnFace(c: CanvasRenderingContext2D, src: CanvasImageSource, f: Face, cols: number, sx0: number, sx1: number, sy: number, sh: number, v0: number, v1: number, dx: number) {
  for (let i = 0; i < cols; i++) {
    const ua = i / cols;
    const ub = (i + 1) / cols;
    const um = (ua + ub) / 2;
    const [xa] = facePoint(f, ua, 0);
    const [xb] = facePoint(f, ub, 0);
    const [, ya] = facePoint(f, um, v0);
    const [, yb] = facePoint(f, um, v1);
    // +0.35 px Überlappung gegen feine Lücken zwischen den Spalten
    c.drawImage(src, lerp(sx0, sx1, ua), sy, (sx1 - sx0) / cols, sh, xa + dx, ya, xb - xa + 0.35, yb - ya);
  }
}

/**
 * Motivausschnitt (Quellzeilen sy…sy+sh, volle Breite) auf die Fassade zeichnen, zwischen
 * den Höhen v0…v1 des Bildschirms. dx verschiebt (Glitch).
 */
function drawMapped(c: CanvasRenderingContext2D, src: CanvasImageSource, sy: number, sh: number, v0 = 0, v1 = 1, dx = 0) {
  const { w: sw } = sizeOf(src);
  drawOnFace(c, src, FRONT, COLS, 0, sw, sy, sh, v0, v1, dx);
}

function facePath(c: CanvasRenderingContext2D, f: Face, grow = 0) {
  c.moveTo(f.x0 - grow, f.t0 - grow);
  c.lineTo(f.x1 + grow, f.t1 - grow);
  c.lineTo(f.x1 + grow, f.b1 + grow);
  c.lineTo(f.x0 - grow, f.b0 + grow);
  c.closePath();
}

function clipToFaces(c: CanvasRenderingContext2D) {
  c.beginPath();
  facePath(c, FRONT);
  c.clip();
}

/** Fenster-Sprossen der Fassade als feines Raster über dem Bild (Medienfassade statt Aufkleber). */
function drawMullions(c: CanvasRenderingContext2D, f: Face, cols: number, rows: number, alpha: number) {
  c.strokeStyle = `rgba(0, 0, 0, ${alpha.toFixed(3)})`;
  c.lineWidth = 0.6;
  c.beginPath();
  for (let r = 1; r < rows; r++) {
    const v = r / rows;
    c.moveTo(...facePoint(f, 0, v));
    c.lineTo(...facePoint(f, 1, v));
  }
  for (let k = 1; k < cols; k++) {
    const u = k / cols;
    c.moveTo(...facePoint(f, u, 0));
    c.lineTo(...facePoint(f, u, 1));
  }
  c.stroke();
}

export function createBillboard() {
  const ads: Ad[] = [];
  const fast = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).get('ad') === 'fast';
  const showS = fast ? 3 : SHOW_S;

  const urls = Object.entries(AD_FILES)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, url]) => url);
  if (urls.length) {
    // Reihenfolge nach Dateiname, auch wenn die Bilder unterschiedlich schnell laden
    const slots: (Ad | null)[] = urls.map(() => null);
    urls.forEach((url, i) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        slots[i] = { src: img, ...analyse(img) };
        ads.length = 0;
        for (const s of slots) if (s) ads.push(s);
      };
      img.src = url;
    });
  } else {
    for (const src of placeholders()) ads.push({ src, ...analyse(src) });
  }

  let cur = 0;
  let prev = -1;
  let shown = 0;
  let glitch = 0;
  let micro = 0;
  let microIn = 6 + Math.random() * 10;
  let seed = 1;
  let dim = 1;

  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  function update(env: BillboardEnv) {
    if (!ads.length) return;
    shown += env.dt;
    if (glitch > 0) glitch = Math.max(0, glitch - env.dt);
    if (ads.length > 1 && shown >= showS) {
      shown = 0;
      prev = cur;
      cur = (cur + 1) % ads.length;
      glitch = GLITCH_S;
    }
    if (cur >= ads.length) cur = 0;
    // Kurze Störungen zwischendurch, wie bei alten LED-Wänden
    microIn -= env.dt;
    if (microIn <= 0) {
      micro = 0.08 + Math.random() * 0.12;
      microIn = 6 + Math.random() * 12;
    }
    if (micro > 0) micro = Math.max(0, micro - env.dt);
    // Gelegentliches Helligkeitsflackern
    dim = micro > 0 ? 0.55 + Math.random() * 0.3 : 1;
    // Glitch-Muster nur 20× pro Sekunde neu würfeln, sonst flimmert es zu hektisch
    if (Math.floor(env.t * 20) !== Math.floor((env.t - env.dt) * 20)) seed = Math.floor(env.t * 20) + 7;
  }

  /** Bild mit Glitch-Streifen zeichnen: einzelne Bänder seitlich versetzt, teils noch das alte Motiv. */
  function drawGlitched(c: CanvasRenderingContext2D, a: Ad, b: Ad | null, amount: number) {
    const { w } = SCREEN;
    const bands = 9;
    c.save();
    clipToFaces(c);
    for (let i = 0; i < bands; i++) {
      const v0 = i / bands;
      const useOld = b && rnd() < amount * 0.7;
      const src = useOld ? b! : a;
      const { h: sh } = sizeOf(src.src);
      const dx = (rnd() - 0.5) * w * 0.35 * amount;
      drawMapped(c, src.src, v0 * sh, sh / bands, v0, (i + 1) / bands + 0.004, dx);
    }
    c.restore();
    // Farbversatz: zarte Kopien seitlich daneben
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = 0.35 * amount;
    drawGlow(c, a.glow, -4 * amount);
    drawGlow(c, a.glow, 4 * amount);
    c.restore();
  }

  /** Bildschirm, Rahmen, Lichtschein und Fassadenschimmer (Mittelgrund-Pass). */
  function drawMid(c: CanvasRenderingContext2D, env: BillboardEnv) {
    const a = ads[cur];
    if (!a) return;
    const { x, y, w, h } = SCREEN;
    const night = env.night;
    const haze = 1 - env.fog * 0.55;
    const [tr, tg, tb] = a.tint;
    const { h: sh } = sizeOf(a.src);

    c.save();
    // Farbiger Schimmer auf Fassade und Nachbartürmen (nur bei Dunkelheit sichtbar)
    if (night > 0.15) {
      c.globalCompositeOperation = 'lighter';
      const cx = x + w / 2;
      const cy = y + h / 2;
      const rad = h * 0.95;
      const g = c.createRadialGradient(cx, cy, h * 0.2, cx, cy, rad);
      const al = 0.3 * night * haze * dim;
      g.addColorStop(0, `rgba(${tr}, ${tg}, ${tb}, ${al.toFixed(3)})`);
      g.addColorStop(1, `rgba(${tr}, ${tg}, ${tb}, 0)`);
      c.fillStyle = g;
      c.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
      c.globalCompositeOperation = 'source-over';
    }

    // Schmaler dunkler Rahmen, der den Fassadenkanten folgt
    c.fillStyle = 'rgba(12, 14, 18, 0.9)';
    c.beginPath();
    facePath(c, FRONT, 1.1);
    c.fill();

    // Bildinhalt: tagsüber blasser (Fassade scheint leicht durch), nachts volle Leuchtkraft
    c.globalAlpha = (0.72 + night * 0.28) * dim * (0.85 + haze * 0.15);
    if (glitch > 0 || micro > 0) {
      const amount = glitch > 0 ? Math.sin((glitch / GLITCH_S) * Math.PI) : 0.6;
      drawGlitched(c, a, glitch > 0 && prev >= 0 && ads[prev] ? ads[prev] : null, amount);
    } else {
      drawMapped(c, a.src, 0, sh);
    }
    c.globalAlpha = 1;

    // Tageslicht: Himmel spiegelt sich in der Glasfront, oben stärker – nimmt dem Schwarz die Härte
    if (night < 0.9) {
      const day = 1 - night;
      const sky = c.createLinearGradient(0, SCREEN.y, 0, SCREEN.y + SCREEN.h);
      sky.addColorStop(0, `rgba(178, 200, 224, ${(0.34 * day).toFixed(3)})`);
      sky.addColorStop(1, `rgba(150, 170, 192, ${(0.16 * day).toFixed(3)})`);
      c.fillStyle = sky;
      c.beginPath();
      facePath(c, FRONT);
      c.fill();
    }

    // Fenster-Sprossen der Fassade (perspektivisch) – tagsüber deutlicher als nachts
    const mull = 0.28 - night * 0.13;
    drawMullions(c, FRONT, 8, 34, mull);

    // Leuchten: verwischte Kopie additiv über den Rand hinaus
    if (night > 0.05) {
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = (0.1 + 0.6 * night) * haze * dim;
      drawGlow(c, a.glow, 0, 1.3);
      c.globalAlpha = 0.45 * night * haze * dim;
      drawGlow(c, a.glow, 0, 1.9);
      c.globalAlpha = 0.18 * night * dim;
      drawMapped(c, a.src, 0, sh);
    }
    c.restore();
  }

  /**
   * Spiegelung im Rhein: wie die übrigen Stadtlichter im Bild eine schimmernde,
   * unterbrochene Lichtsäule ab der Uferlinie unter dem Turm (Wasser-Pass).
   */
  function drawWater(c: CanvasRenderingContext2D, env: BillboardEnv) {
    const a = ads[cur];
    if (!a || env.night < 0.2) return;
    const [r, g, b] = a.tint;
    const cx = SCREEN.x + SCREEN.w / 2;
    const top = META.waterTop + 1;
    const len = 150;
    const strength = 0.55 * env.night * dim * (1 - env.fog * 0.5);
    const t = env.t;
    c.save();
    c.globalCompositeOperation = 'lighter';
    let yy = 0;
    let row = 0;
    while (yy < len) {
      const u = yy / len;
      row++;
      // Überlagerte, nicht periodische Wellen: Striche wechseln Breite, Lage und Helligkeit, mit Lücken
      const n1 = Math.sin(yy * 0.37 - t * 2.3 + Math.sin(yy * 0.11 + t * 0.8) * 2.4);
      const n2 = Math.sin(yy * 0.83 + t * 3.1 + row * 1.7);
      const n3 = Math.sin(yy * 0.053 - t * 0.6);
      const ripple = 0.5 + 0.35 * n1 + 0.15 * n2;
      const step = 1.6 + (0.5 + 0.5 * n2) * 2.6;
      if (ripple > 0.22) {
        const half = SCREEN.w * (0.12 + 0.42 * ripple) * (1 + u * 0.6);
        const shift = n3 * (3 + u * 9) + n2 * 1.5;
        const al = strength * Math.pow(1 - u, 1.3) * ripple;
        if (al >= 0.01) {
          c.fillStyle = `rgba(${r}, ${g}, ${b}, ${al.toFixed(3)})`;
          // gelegentlich in zwei Teilstücke zerrissen
          if (n2 > 0.55) {
            const gap = half * 0.35;
            c.fillRect(cx - half + shift, top + yy, half - gap / 2, 1.4);
            c.fillRect(cx + gap / 2 + shift, top + yy, half - gap / 2, 1.4);
          } else {
            c.fillRect(cx - half + shift, top + yy, half * 2, 1.4);
          }
        }
      }
      yy += step;
    }
    c.restore();
  }

  return { update, drawMid, drawWater, active: () => ads.length > 0 };
}
