import { META, railScaleAt, railTopAt } from './assets';

/**
 * Möwen über dem Rhein und Dampffahnen auf den Dächern – beides reagiert auf echtes Wetter:
 *  - Möwen: tagsüber viele, abends wenige, nachts keine; Querwind treibt sie ab, gegen
 *    starken Wind stehen sie fast in der Luft und drehen irgendwann um. Gelegentlich kreist
 *    eine, selten segelt eine nahe Möwe groß durchs Vordergrundbild. Ab und zu landet eine
 *    auf dem Geländer, setzt sich, ruft und fliegt wieder ab – spätestens, wenn die Katze kommt.
 *    Gezeichnet mit den Sprites aus scripts/build-gulls.py (Seitenansicht, Blick nach rechts).
 *  - Dampf: Heizungs- und Lüftungsfahnen erscheinen bei Kälte (unter ca. 10 °C, kräftiger je
 *    kälter). Bei Windstille steigen sie senkrecht, bei Wind kippen sie in Windrichtung.
 * Alle Koordinaten in Bildpixeln (META 1920×1072); der Aufrufer setzt die cover-Transformation.
 */

export interface WildlifeEnv {
  t: number;
  dt: number;
  /** 0 = Tag, 1 = Nacht */
  night: number;
  rain: number;
  snow: number;
  fog: number;
  /** seitliche Windkomponente (-1..+1, + = nach rechts) */
  windX: number;
  /** 0..1 (50 km/h = 1) */
  windStrength: number;
  /** Lufttemperatur in °C; null = unbekannt */
  temperature: number | null;
  /** x-Position der Katze auf dem Geländer (null = nicht da) – verscheucht sitzende Möwen */
  catX?: number | null;
}

const W = META.width;

// ── Möwen ───────────────────────────────────────────────────────────────────

interface Gull {
  x: number;
  y: number;
  /** Tiefe/Maßstab: 0.3 fern … 1 nah über dem Fluss, >1.5 Vordergrund */
  z: number;
  dir: 1 | -1;
  air: number;
  phase: number;
  flapHz: number;
  mode: 'flap' | 'glide';
  modeT: number;
  bob: number;
  vy: number;
  stuck: number;
  circle: { cx: number; cy: number; r: number; ang: number; omega: number; t: number } | null;
  near: boolean;
  /** Flügelstellung −0.7 (unten) … 1 (oben), pro Frame berechnet */
  f: number;
  /** Querneigung in rad (Wippen beim Gleiten, Schräglage im Kreis) */
  roll: number;
  /** sichtbarer Höhenversatz in px (sanftes Auf und Ab) */
  wave: number;
  /** Restdauer kurzer Korrekturschläge im Gleitflug (s) */
  puff: number;
  puffPhase: number;
  puffIn: number;
  seed: number;
}

type GullPose = Pick<Gull, 'x' | 'y' | 'z' | 'f' | 'roll' | 'wave'>;

/** Wie viele Möwen gerade unterwegs sein wollen (0..1). */
function gullActivity(env: WildlifeEnv): number {
  const daylight = Math.max(0, Math.min(1, (0.8 - env.night) / 0.32));
  const storm = env.windStrength > 0.75 ? 1 - (env.windStrength - 0.75) * 2.4 : 1;
  const wet = 1 - Math.min(0.7, env.rain * 0.7) - Math.min(0.5, env.snow * 0.5);
  const haze = 1 - env.fog * 0.6;
  return Math.max(0, daylight * storm * wet * haze);
}

/**
 * Möwe von vorn/hinten als gefüllte Silhouette (Maßeinheit = Spannweite):
 * Flügel mit Bug am Handgelenk, zur Spitze schmal zulaufend und leicht hängend
 * (typisches „Möwen-M“ beim Gleiten), dunkle Handschwingen, kleiner Körper mit Kopf.
 */
function drawGull(c: CanvasRenderingContext2D, g: GullPose, env: Pick<WildlifeEnv, 'night'>) {
  const S = g.z * 34; // Spannweite in Bildpixeln
  const f = g.f;

  // Handgelenk (wx, wy) und Spitze (tx, ty), rechte Seite; y nach unten positiv
  const wx = 0.22 - 0.03 * Math.max(0, f);
  const wy = -(0.07 + 0.2 * f);
  const tx = 0.5 - 0.1 * Math.abs(f);
  const ty = -(-0.05 + 0.42 * f) + 0.04 * (1 - Math.abs(f)); // beim Gleiten hängen die Spitzen
  // Flügeltiefe: innen breit, außen spitz; bei steilem Schlag perspektivisch schmaler
  const chordFull = 0.11 * (1 - 0.35 * Math.abs(f));
  const chord = chordFull;

  // Helligkeit: tagsüber sonnig weiß, morgens/abends zunehmend dunkle Silhouette, fern dunstiger
  const dusk = Math.max(0, Math.min(1, (env.night - 0.15) / 0.5));
  const haze = Math.max(0, 1 - g.z) * 0.6;
  const base = 238 - dusk * 175;
  const l = Math.round(base + (175 - base) * haze);
  const body = `rgb(${l}, ${l + 2}, ${l + 5})`;
  // Schattenseite (Unterseite/Hinterkante) – sorgt vor hellem, grauem Himmel für Kontrast
  const sl = Math.round(l * (0.66 + dusk * 0.2));
  const shade = `rgb(${sl}, ${sl + 3}, ${sl + 8})`;
  const tipL = Math.round(Math.min(l, 70 + dusk * 10));

  c.save();
  c.translate(g.x, g.y + g.wave);
  c.rotate(g.roll);
  c.scale(S, S);

  /** depth: 1 = ganzer Flügel, <1 = nur der vordere (beleuchtete) Teil */
  const wing = (side: 1 | -1, depth = 1) => {
    const chord = chordFull * depth;
    const sx = 0.035 * side;
    c.moveTo(sx, -0.02);
    // Vorderkante: gewölbt bis zum Handgelenk, dann leicht geschwungen zur Spitze
    c.quadraticCurveTo(((0.035 + wx) / 2) * side, wy - 0.045, wx * side, wy - chord * 0.35);
    c.quadraticCurveTo(((wx + tx) / 2) * side, (wy + ty) / 2 - 0.025, tx * side, ty);
    // Hinterkante zurück: außen schlank, innen tief
    c.quadraticCurveTo(((wx + tx) / 2 - 0.02) * side, (wy + ty) / 2 + chord * 0.55, (wx - 0.03) * side, wy + chord * 0.75);
    c.quadraticCurveTo(((0.035 + wx) / 2) * side, wy + chord + 0.02 * depth, sx, -0.02 + 0.055 * depth);
    c.closePath();
  };

  c.fillStyle = shade;
  c.beginPath();
  wing(1);
  wing(-1);
  c.fill();
  c.fillStyle = body;
  c.beginPath();
  wing(1, 0.5);
  wing(-1, 0.5);
  c.fill();

  // Dunkle Flügelspitzen (Handschwingen), nur wenn die Möwe groß genug ist
  if (S > 11) {
    c.fillStyle = `rgb(${tipL}, ${tipL + 2}, ${tipL + 4})`;
    c.beginPath();
    for (const side of [1, -1] as const) {
      const k = 0.62; // Anteil der Strecke Handgelenk → Spitze
      const ax = wx + (tx - wx) * k;
      const ay = wy + (ty - wy) * k;
      c.moveTo(ax * side, ay - chord * 0.3);
      c.lineTo(tx * side, ty);
      c.lineTo((ax - 0.01) * side, ay + chord * 0.4);
      c.closePath();
    }
    c.fill();
  }

  // Körper (von vorn: schmale Tropfenform) und Kopf
  c.fillStyle = body;
  c.beginPath();
  c.ellipse(0, 0.012, 0.045, 0.06, 0, 0, Math.PI * 2);
  c.moveTo(0.032, -0.045);
  c.arc(0, -0.045, 0.032, 0, Math.PI * 2);
  c.fill();

  c.restore();
}

// ── Möwen-Sprites (scripts/build-gulls.py) ──────────────────────────────────

/** gull-fly.webp: 10 Frames 230×262, nach Flügelstellung sortiert (0 = ganz unten … 9 = ganz oben). */
const FLY = { fw: 230, fh: 262, n: 10, ax: 224, ay: 144 } as const;
/** gull-sit.webp: 4 Frames 260×184 – 0 stehen, 1 ducken, 2 sitzen, 3 sitzen + rufen. Anker = Brust/Fußlinie. */
const SIT = { fw: 260, fh: 184, n: 4, ax: 214, ay: 179 } as const;
/** Flügelstellung f je Flug-Frame; Gleitflug (f ≈ 0.12) liegt ruhig auf Frame 3. */
const FLY_F = [-0.65, -0.4, 0, 0.12, 0.26, 0.4, 0.55, 0.7, 0.85, 1];
/** Schwanz → Schnabel im Sprite (px) */
const SPRITE_LEN = 204;
/** Körperlänge in Bildpixeln je Tiefe z (fliegende Möwen) */
const LEN_PER_Z = 26;
/** Vom Schnabel (Flug-Anker) zu den Füßen beim Aufsetzen, in Sprite-px (x in Blickrichtung) */
const TOUCH_DX = -16;
const TOUCH_DY = 84;

function flyFrame(f: number): number {
  let best = 0;
  for (let i = 1; i < FLY_F.length; i++) if (Math.abs(FLY_F[i] - f) < Math.abs(FLY_F[best] - f)) best = i;
  return best;
}

interface MipSheet {
  fw: number;
  fh: number;
  ax: number;
  ay: number;
  /** Stufe 0 = Original, jede weitere halb so groß (gegen Flimmern ferner, kleiner Möwen) */
  levels: { img: CanvasImageSource; s: number; fw: number; fh: number }[];
}

function buildMips(img: HTMLImageElement, meta: { fw: number; fh: number; n: number; ax: number; ay: number }): MipSheet {
  const levels: MipSheet['levels'] = [{ img, s: 1, fw: meta.fw, fh: meta.fh }];
  let prev = levels[0];
  while (prev.fw > 24) {
    const fw = Math.round(prev.fw / 2);
    const fh = Math.round(prev.fh / 2);
    const cv = document.createElement('canvas');
    cv.width = fw * meta.n;
    cv.height = fh;
    const x = cv.getContext('2d');
    if (!x) break;
    x.imageSmoothingQuality = 'high';
    for (let i = 0; i < meta.n; i++) x.drawImage(prev.img, i * prev.fw, 0, prev.fw, prev.fh, i * fw, 0, fw, fh);
    prev = { img: cv, s: fw / meta.fw, fw, fh };
    levels.push(prev);
  }
  return { fw: meta.fw, fh: meta.fh, ax: meta.ax, ay: meta.ay, levels };
}

interface Tint {
  /** 0..1 Abdunklung (Dämmerung) */
  dark: number;
  /** 0..1 Dunst (Ferne/Nebel) */
  haze: number;
  hazeRgb: [number, number, number];
}

let tintCanvas: HTMLCanvasElement | null = null;

/**
 * Zeichnet einen Sprite-Frame mit dem Anker auf (x, y). k = Zeichenmaßstab relativ zum Original,
 * dir = Blickrichtung (Sprites schauen nach rechts), rot = Drehung im Bild.
 */
function drawSpriteFrame(c: CanvasRenderingContext2D, sheet: MipSheet, frame: number, x: number, y: number, k: number, dir: 1 | -1, rot: number, tint: Tint) {
  // Feinste Stufe, die höchstens um Faktor 2 verkleinert werden muss
  let lv = sheet.levels[0];
  for (const l of sheet.levels) if (l.s >= k) lv = l;
  let src: CanvasImageSource = lv.img;
  let sx = frame * lv.fw;
  if (tint.dark > 0.01 || tint.haze > 0.01) {
    if (!tintCanvas) {
      tintCanvas = document.createElement('canvas');
      tintCanvas.width = 280;
      tintCanvas.height = 280;
    }
    const t = tintCanvas.getContext('2d');
    if (t) {
      t.globalCompositeOperation = 'source-over';
      t.clearRect(0, 0, lv.fw + 2, lv.fh + 2);
      t.drawImage(lv.img, sx, 0, lv.fw, lv.fh, 0, 0, lv.fw, lv.fh);
      t.globalCompositeOperation = 'source-atop';
      if (tint.dark > 0.01) {
        t.fillStyle = `rgba(26, 32, 46, ${tint.dark.toFixed(3)})`;
        t.fillRect(0, 0, lv.fw, lv.fh);
      }
      if (tint.haze > 0.01) {
        const [r, g, b] = tint.hazeRgb;
        t.fillStyle = `rgba(${r}, ${g}, ${b}, ${tint.haze.toFixed(3)})`;
        t.fillRect(0, 0, lv.fw, lv.fh);
      }
      src = tintCanvas;
      sx = 0;
    }
  }
  const m = k / lv.s;
  c.save();
  c.translate(x, y);
  if (rot) c.rotate(rot);
  c.scale(dir * m, m);
  c.drawImage(src, sx, 0, lv.fw, lv.fh, -sheet.ax * lv.s, -sheet.ay * lv.s, lv.fw, lv.fh);
  c.restore();
}

function gullTint(night: number, fog: number, z: number): Tint {
  const dusk = Math.max(0, Math.min(1, (night - 0.15) / 0.5));
  const haze = Math.min(0.75, Math.max(0, 1 - z) * 0.55 + fog * 0.35);
  const mix = (a: number, b: number) => Math.round(a + (b - a) * dusk);
  return { dark: dusk * 0.72, haze, hazeRgb: [mix(176, 58), mix(186, 64), mix(198, 80)] };
}

/** Nur für Formtests (Dev): einzelne Möwe zeichnen. */
export function __drawGullForTest(c: CanvasRenderingContext2D, g: GullPose, night: number) {
  drawGull(c, g, { night });
}

// ── Möwe auf dem Geländer ───────────────────────────────────────────────────

type PerchState = 'approach' | 'stand' | 'down' | 'sit' | 'call' | 'up' | 'leave';

interface Percher {
  state: PerchState;
  /** Sitzplatz: Fußpunkt auf dem Handlauf und perspektivischer Maßstab */
  px: number;
  py: number;
  sc: number;
  /** Zeichenmaßstab relativ zum Sprite */
  k: number;
  dir: 1 | -1;
  /** Flugposition (Schnabel) beim An- und Abflug */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Anflugkurve (quadratische Bézierkurve Start → Kontrollpunkt → Ziel) */
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  t: number;
  dur: number;
  /** Restzeit des aktuellen Zustands */
  sub: number;
  /** Restzeit des gesamten Sitzens */
  sitLeft: number;
  callIn: number;
  turned: boolean;
  then: 'sit' | 'leave';
  phase: number;
  f: number;
  rot: number;
}

/** Körperlänge der Geländer-Möwe in Bildpixeln bei Geländer-Maßstab 1 (Katze ≈ 125 px inkl. Schwanz) */
const PERCH_LEN = 80;

export function createGulls() {
  const gulls: Gull[] = [];
  let spawnIn = 0.6;
  const gullParam = import.meta.env.DEV && typeof location !== 'undefined' ? new URLSearchParams(location.search).get('gull') : null;
  const forceNear = gullParam === 'near';
  const forcePerch = gullParam === 'perch';
  let swoopIn = forceNear ? 2 : 25 + Math.random() * 40;
  let seeded = false;

  let flyMips: MipSheet | null = null;
  let sitMips: MipSheet | null = null;
  let percher: Percher | null = null;
  let perchIn = forcePerch ? 2 : 30 + Math.random() * 60;

  function catNear(env: WildlifeEnv, x: number, r: number): boolean {
    return env.catX != null && Math.abs(env.catX - x) < r;
  }

  function spawnPercher(env: WildlifeEnv): Percher | null {
    let px = -1;
    for (let tries = 0; tries < 10; tries++) {
      const x = 140 + Math.random() * 1300;
      if (!catNear(env, x, 420)) {
        px = x;
        break;
      }
    }
    if (px < 0) return null;
    const sc = railScaleAt(px);
    const k = (PERCH_LEN * sc) / SPRITE_LEN;
    const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
    // +10 px: Füße mitten auf der Oberseite des Handlaufs (railTop ist dessen Hinterkante)
    const py = railTopAt(px) + 10 * sc;
    // Anflug von außerhalb des Bildes, zuletzt fast waagerecht mit Bremsflug aufs Geländer
    const sx = dir > 0 ? -160 : W + 160;
    const sy = 130 + Math.random() * 190;
    const tx = px - TOUCH_DX * dir * k;
    const ty = py - TOUCH_DY * k;
    const dist = Math.hypot(tx - sx, ty - sy);
    return {
      state: 'approach',
      px,
      py,
      sc,
      k,
      dir,
      x: sx,
      y: sy,
      vx: 0,
      vy: 0,
      sx,
      sy,
      cx: sx + (tx - sx) * 0.55,
      cy: ty - 30 * sc,
      tx,
      ty,
      t: 0,
      dur: Math.max(3.5, Math.min(8, dist / 210)),
      sub: 0,
      sitLeft: 0,
      callIn: 0,
      turned: false,
      then: 'sit',
      phase: Math.random() * Math.PI * 2,
      f: 0.12,
      rot: 0,
    };
  }

  function startLeave(p: Percher, env: WildlifeEnv, fromAir = false) {
    // weg von der Katze, sonst meist in Blickrichtung
    if (env.catX != null && Math.abs(env.catX - p.px) < 450) p.dir = env.catX > p.px ? -1 : 1;
    else if (Math.random() < 0.3) p.dir = p.dir > 0 ? -1 : 1;
    if (!fromAir) {
      p.x = p.px - TOUCH_DX * p.dir * p.k;
      p.y = p.py - TOUCH_DY * p.k;
      p.vx = p.dir * 40 * p.sc;
      p.vy = -120 * p.sc;
    }
    p.state = 'leave';
    p.t = 0;
  }

  const flapF = (phase: number) => {
    const sn = Math.sin(phase);
    return sn >= 0 ? sn : sn * 0.7;
  };

  function updatePercher(env: WildlifeEnv, act: number) {
    const { dt } = env;
    if (!percher) {
      if (!flyMips || !sitMips) return;
      perchIn -= dt;
      if (perchIn > 0) return;
      const ok = forcePerch || (act > 0.45 && env.rain < 0.25 && env.snow < 0.5 && env.windStrength < 0.7);
      if (!ok) {
        perchIn = 10;
        return;
      }
      percher = spawnPercher(env);
      perchIn = percher ? (forcePerch ? 4 : 70 + Math.random() * 110) : 8;
      if (!percher) return;
    }
    const p = percher;
    const scareR = 210 * p.sc;
    const restless = env.rain > 0.4 || act < 0.15;
    p.phase += dt * Math.PI * 2 * (p.state === 'leave' && p.t < 1.4 ? 3.8 : 3);

    switch (p.state) {
      case 'approach': {
        p.t += dt;
        const tau = Math.min(1, p.t / p.dur);
        const u = 1 - Math.pow(1 - tau, 1.8);
        const a = (1 - u) * (1 - u);
        const b = 2 * (1 - u) * u;
        const cc = u * u;
        const nx = a * p.sx + b * p.cx + cc * p.tx;
        const ny = a * p.sy + b * p.cy + cc * p.ty;
        p.vx = (nx - p.x) / Math.max(dt, 1e-3);
        p.vy = (ny - p.y) / Math.max(dt, 1e-3);
        p.x = nx;
        p.y = ny;
        // erst ein paar Schläge, dann Gleiten, zum Schluss Bremsflug mit hohen Flügeln und Nase hoch
        const flare = Math.max(0, Math.min(1, (tau - 0.72) / 0.2));
        if (tau < 0.15) p.f = flapF(p.phase);
        else if (flare <= 0) p.f = 0.12 + Math.sin(p.phase * 0.15) * 0.04;
        else p.f = 0.12 + flare * (0.45 + 0.43 * Math.sin(p.phase * 1.2));
        p.rot = -p.dir * 0.2 * flare;
        if (tau < 0.9 && catNear(env, p.px, scareR * 1.6)) {
          startLeave(p, env, true);
          break;
        }
        if (tau >= 1) {
          p.state = 'stand';
          p.sub = 1.5 + Math.random() * 1.8;
          p.then = 'sit';
          p.rot = 0;
        }
        break;
      }
      case 'stand':
        p.sub -= dt;
        // vor dem Hinsetzen schaut sie sich manchmal in die andere Richtung um
        if (!p.turned && p.then === 'sit' && p.sub < 0.8) {
          if (Math.random() < 0.35) p.dir = p.dir > 0 ? -1 : 1;
          p.turned = true;
        }
        if (catNear(env, p.px, scareR)) p.then = 'leave';
        if (p.then === 'leave' && (p.sub <= 0 || catNear(env, p.px, scareR))) startLeave(p, env);
        else if (p.sub <= 0) {
          p.state = 'down';
          p.sub = 0.35;
        }
        break;
      case 'down':
        p.sub -= dt;
        if (p.sub <= 0) {
          p.state = 'sit';
          p.sitLeft = 12 + Math.random() * 22;
          p.callIn = 2.5 + Math.random() * 6;
        }
        break;
      case 'sit':
      case 'call':
        p.sitLeft -= dt;
        if (restless) p.sitLeft = Math.min(p.sitLeft, 1.2);
        if (p.state === 'call') {
          p.sub -= dt;
          if (p.sub <= 0) p.state = 'sit';
        } else {
          p.callIn -= dt;
          if (p.callIn <= 0) {
            p.state = 'call';
            p.sub = 0.45 + Math.random() * 0.5;
            // manchmal zwei Rufe kurz hintereinander
            p.callIn = Math.random() < 0.35 ? 0.35 + Math.random() * 0.3 : 4 + Math.random() * 9;
          }
        }
        if (catNear(env, p.px, scareR) || p.sitLeft <= 0) {
          p.state = 'up';
          p.sub = catNear(env, p.px, scareR) ? 0.15 : 0.35;
          p.then = 'leave';
        }
        break;
      case 'up':
        p.sub -= dt;
        if (p.sub <= 0) {
          p.state = 'stand';
          p.sub = 0.6 + Math.random();
        }
        break;
      case 'leave': {
        p.t += dt;
        const drift = env.windX * env.windStrength * 62 * 1.6;
        p.vx += (p.dir * 170 * p.sc - p.vx) * Math.min(1, dt * 1.1);
        p.vy += (-50 * p.sc - p.vy) * Math.min(1, dt * 0.8);
        p.x += (p.vx + drift) * dt;
        p.y += p.vy * dt;
        p.f = flapF(p.phase);
        p.rot += (-p.dir * Math.max(0, Math.min(0.22, -p.vy / 500)) - p.rot) * Math.min(1, dt * 4);
        if (p.x < -200 || p.x > W + 200 || p.y < -200) percher = null;
        break;
      }
    }
  }

  function drawPercher(c: CanvasRenderingContext2D, env: WildlifeEnv) {
    const p = percher;
    if (!p || !flyMips || !sitMips) return;
    const tint = gullTint(env.night, env.fog * 0.4, 2);
    if (p.state === 'approach' || p.state === 'leave') {
      drawSpriteFrame(c, flyMips, flyFrame(p.f), p.x, p.y, p.k, p.dir, p.rot, tint);
      return;
    }
    // Kontaktschatten auf dem Handlauf
    c.fillStyle = `rgba(4, 8, 12, ${(0.3 + 0.12 * env.night).toFixed(3)})`;
    c.beginPath();
    c.ellipse(p.px - p.dir * 4 * p.sc, p.py - 1 * p.sc, 17 * p.sc, 2.6 * p.sc, 0, 0, Math.PI * 2);
    c.fill();
    const frame = p.state === 'stand' ? 0 : p.state === 'down' || p.state === 'up' ? 1 : p.state === 'call' ? 3 : 2;
    drawSpriteFrame(c, sitMips, frame, p.px, p.py, p.k, p.dir, 0, tint);
  }

  /** Fliegende Möwe: Sprite (Anker = Schnabel) oder – solange die Sprites laden – die Vektor-Silhouette. */
  function drawFlying(c: CanvasRenderingContext2D, g: Gull, env: WildlifeEnv) {
    if (!flyMips) {
      drawGull(c, g, env);
      return;
    }
    const len = g.z * LEN_PER_Z * (g.near ? 1.3 : 1);
    const k = len / SPRITE_LEN;
    // Klein und mit waagerechten Flügeln liest sich die Seitenansicht wie ein Flugzeug –
    // ferne Möwen gleiten deshalb mit angehobenen Flügeln (V-Form), je kleiner, desto mehr.
    const lift = Math.max(0, Math.min(1, (24 - len) / 12)) * 0.45;
    const f = Math.min(1, g.f + lift);
    const tint = gullTint(env.night, env.fog, g.near ? 2 : g.z);
    drawSpriteFrame(c, flyMips, flyFrame(f), g.x + g.dir * len * 0.5, g.y + g.wave, k, g.dir, g.roll * 0.5, tint);
  }

  function spawn(env: WildlifeEnv, inside: boolean, near = false): Gull {
    const dir: 1 | -1 = near ? (env.windX >= 0 ? 1 : -1) : Math.random() < 0.5 ? 1 : -1;
    const z = near ? 1.7 + Math.random() * 0.6 : 0.32 + Math.random() * 0.62;
    // Ferne Möwen nahe der Skyline, nähere tiefer über dem Wasser bzw. höher im Himmel
    const y = near
      ? 140 + Math.random() * 200
      : z < 0.55
        ? 390 + Math.random() * 170
        : 300 + Math.random() * 320;
    let x: number;
    if (inside) x = 120 + Math.random() * (W - 400);
    else if (!near && dir < 0 && Math.random() < 0.3) x = 1560; // taucht hinter dem Deutz-Haus auf
    else x = dir > 0 ? -60 * z : W + 60 * z;
    return {
      x,
      y,
      z,
      dir,
      air: (near ? 150 : 46) * (0.85 + Math.random() * 0.35) * (near ? 1 : z + 0.35),
      phase: Math.random() * Math.PI * 2,
      flapHz: 2.4 + Math.random() * 0.9,
      mode: Math.random() < 0.5 ? 'flap' : 'glide',
      modeT: 0.5 + Math.random() * 2.5,
      bob: Math.random() * Math.PI * 2,
      vy: (Math.random() - 0.5) * 6 * z,
      stuck: 0,
      circle: null,
      near,
      f: 0.12,
      roll: 0,
      wave: 0,
      puff: 0,
      puffPhase: 0,
      puffIn: 0.5 + Math.random() * 2.5,
      seed: Math.random() * 100,
    };
  }

  function update(env: WildlifeEnv) {
    const { dt } = env;
    const act = gullActivity(env);
    const target = Math.round(act * 7);

    if (!seeded && act > 0.2) {
      seeded = true;
      for (let i = 0; i < Math.min(3, target); i++) gulls.push(spawn(env, true));
    }

    spawnIn -= dt;
    const midCount = gulls.reduce((n, g) => n + (g.near ? 0 : 1), 0);
    if (spawnIn <= 0) {
      if (midCount < target) gulls.push(spawn(env, false));
      spawnIn = 1.5 + Math.random() * 4.5;
    }

    swoopIn -= dt;
    if (swoopIn <= 0) {
      if (act > 0.55 && !gulls.some((g) => g.near)) gulls.push(spawn(env, false, true));
      swoopIn = forceNear ? 8 : 55 + Math.random() * 90;
    }

    // Querwind (px/s je Maßstab): bei 50 km/h deutliche Abdrift
    const drift = env.windX * env.windStrength * 62;

    for (let i = gulls.length - 1; i >= 0; i--) {
      const g = gulls[i];
      g.modeT -= dt;
      if (g.modeT <= 0) {
        // Bei Wind öfter gleiten (Möwen nutzen Aufwind), Kreisen nur bei mittleren Möwen
        const glideBias = 0.45 + env.windStrength * 0.3;
        g.mode = Math.random() < glideBias ? 'glide' : 'flap';
        g.modeT = g.mode === 'glide' ? 1.8 + Math.random() * 3.5 : 0.8 + Math.random() * 2;
        if (!g.near && !g.circle && g.z > 0.45 && Math.random() < 0.12 && g.x > 200 && g.x < W - 360) {
          const r = (45 + Math.random() * 55) * g.z;
          g.circle = { cx: g.x, cy: g.y, r, ang: g.dir > 0 ? -Math.PI / 2 : Math.PI / 2, omega: (0.55 + Math.random() * 0.35) * g.dir, t: 7 + Math.random() * 9 };
          g.mode = 'glide';
          g.modeT = g.circle.t;
        }
      }
      g.phase += dt * Math.PI * 2 * g.flapHz;
      g.bob += dt;
      g.seed += dt;

      // Flügelstellung: im Schlagflug volle Schläge, im Gleitflug ruhig mit leichtem Nachfedern
      // und gelegentlich ein, zwei flachen Korrekturschlägen
      if (g.mode === 'flap') {
        const sn = Math.sin(g.phase);
        g.f = sn >= 0 ? sn : sn * 0.7;
        g.puff = 0;
      } else {
        g.puffIn -= dt;
        if (g.puffIn <= 0 && g.puff <= 0) {
          g.puff = (1 + Math.floor(Math.random() * 2)) / (g.flapHz * 0.85);
          g.puffPhase = 0;
          g.puffIn = 1.4 + Math.random() * 3.2 - env.windStrength; // bei Wind öfter nachkorrigieren
        }
        let f = 0.12 + Math.sin(g.seed * 1.1) * 0.035 + Math.sin(g.seed * 2.9 + 1.3) * 0.02;
        if (g.puff > 0) {
          g.puff -= dt;
          g.puffPhase += dt * Math.PI * 2 * g.flapHz * 0.85;
          // flacher Schlag um die Gleitstellung, weich ein- und ausgeblendet
          const env01 = Math.sin(Math.min(Math.PI, g.puffPhase / 2));
          f += Math.sin(g.puffPhase) * 0.32 * env01;
        }
        g.f = f >= 0 ? f : f * 0.7;
      }

      // Querneigung: zwei überlagerte langsame Wellen, böiger Wind verstärkt das Wippen
      const gust = 1 + env.windStrength * 1.2;
      const wobble = (Math.sin(g.seed * 0.8) * 0.07 + Math.sin(g.seed * 2.3 + 2) * 0.035) * gust;
      const bank = g.circle ? -Math.sign(g.circle.omega) * 0.22 : 0;
      g.roll += ((g.mode === 'glide' ? wobble : wobble * 0.4) + bank - g.roll) * Math.min(1, dt * 3);

      // Sanftes Auf und Ab (sichtbarer Versatz, unabhängig von der Flugbahn)
      g.wave = (Math.sin(g.bob * 0.9) * 0.09 + Math.sin(g.bob * 2.1 + 0.7) * 0.03) * g.z * 34;

      if (g.circle) {
        const c = g.circle;
        c.t -= dt;
        c.ang += c.omega * dt;
        c.cx += drift * g.z * dt;
        const nx = c.cx + Math.cos(c.ang) * c.r;
        const ny = c.cy + Math.sin(c.ang) * c.r * 0.32;
        const dx = nx - g.x;
        if (Math.abs(dx) > 0.01) g.dir = dx > 0 ? 1 : -1;
        g.x = nx;
        g.y = ny;
        if (c.t <= 0) g.circle = null;
      } else {
        const vx = g.dir * g.air + drift * (g.near ? 1.6 : g.z);
        g.x += vx * dt;
        // Gleiten kostet Höhe, Flügelschläge holen sie zurück
        const lift = g.mode === 'flap' ? -7 : g.puff > 0 ? -4 : 3.5;
        g.y += (g.vy + lift * g.z) * dt;
        // Gegen den Wind kaum Vorankommen: irgendwann abdrehen statt ewig zu stehen
        if (Math.abs(vx) < 9 * g.z) g.stuck += dt;
        else g.stuck = Math.max(0, g.stuck - dt);
        if (g.stuck > 9) {
          g.dir = g.dir > 0 ? -1 : 1;
          g.stuck = 0;
        }
        // Höhe im sinnvollen Band halten
        const top = g.near ? 90 : 300;
        const bottom = g.near ? 420 : META.waterTop - 20;
        if (g.y < top) g.vy = Math.abs(g.vy) + 2;
        if (g.y > bottom) g.vy = -Math.abs(g.vy) - 2;
        if (Math.random() < dt * 0.15) g.vy = (Math.random() - 0.5) * 8 * g.z;
      }

      const margin = 120 * g.z;
      if (!g.circle && (g.x < -margin || g.x > W + margin)) gulls.splice(i, 1);
    }

    // Nachts / bei Sturm: kreisende Möwen ziehen weiter statt ewig zu bleiben
    if (act <= 0.05) for (const g of gulls) g.circle = null;

    updatePercher(env, act);
  }

  return {
    update,
    setSprites(fly: HTMLImageElement, sit: HTMLImageElement) {
      flyMips = buildMips(fly, FLY);
      sitMips = buildMips(sit, SIT);
    },
    /** Nur für Tests: aktuelle Möwen (Zustand lesen). */
    debugList: () => gulls as Readonly<Gull>[],
    hasMid: () => gulls.some((g) => !g.near),
    hasNear: () => percher !== null || gulls.some((g) => g.near),
    /** Möwen über dem Fluss (hinter Geländer & Deutz-Haus). */
    drawMid(c: CanvasRenderingContext2D, env: WildlifeEnv) {
      c.save();
      for (const g of gulls) if (!g.near) drawFlying(c, g, env);
      c.restore();
    },
    /** Möwe auf dem Geländer und seltene nahe Möwe vor allem anderen. */
    drawNear(c: CanvasRenderingContext2D, env: WildlifeEnv) {
      c.save();
      drawPercher(c, env);
      for (const g of gulls) if (g.near) drawFlying(c, g, env);
      c.restore();
    },
  };
}

// ── Dampffahnen ─────────────────────────────────────────────────────────────

interface SteamSource {
  x: number;
  y: number;
  /** Maßstab nach Entfernung */
  s: number;
  rate: number;
  fg: boolean;
  debt: number;
}

interface Puff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  r0: number;
  s: number;
  a: number;
  fg: boolean;
}

/** Dächer mit Heizung/Lüftung (Bildkoordinaten der Dachkante). */
const STEAM_SOURCES: Omit<SteamSource, 'debt'>[] = [
  { x: 28, y: 519, s: 0.5, rate: 7.68, fg: false },
  { x: 142, y: 514, s: 0.58, rate: 8.64, fg: false },
  { x: 252, y: 504, s: 0.66, rate: 10.08, fg: false },
  { x: 432, y: 487, s: 0.7, rate: 10.56, fg: false },
  { x: 702, y: 525, s: 0.62, rate: 9.12, fg: false },
  { x: 792, y: 496, s: 0.56, rate: 7.68, fg: false },
  { x: 948, y: 505, s: 0.56, rate: 8.16, fg: false },
  { x: 1233, y: 523, s: 0.5, rate: 6.72, fg: false },
  // Dachaufbau des Deutz-Hauses (Vordergrund, groß)
  { x: 1702, y: 80, s: 1.15, rate: 13.2, fg: true },
];

/** Wie kräftig Dampf zu sehen ist (0..1): kalt = viel, ab ca. 10 °C nichts. */
export function steamAmount(temperature: number | null, rain: number): number {
  const t = temperature ?? 6;
  const cold = Math.max(0, Math.min(1, (10 - t) / 14));
  return cold * (1 - rain * 0.4);
}

function makePuffSprite(r: number, g: number, b: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  const grad = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 1)`);
  grad.addColorStop(0.3, `rgba(${r}, ${g}, ${b}, 0.6)`);
  grad.addColorStop(0.65, `rgba(${r}, ${g}, ${b}, 0.18)`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  x.fillStyle = grad;
  x.fillRect(0, 0, 64, 64);
  return c;
}

export function createSteam() {
  const sources: SteamSource[] = STEAM_SOURCES.map((s) => ({ ...s, debt: Math.random() }));
  const puffs: Puff[] = [];
  let sprite: HTMLCanvasElement | null = null;
  let spriteKey = -1;

  function ensureSprite(night: number) {
    // Tags weiß, nachts vom Stadtlicht warm-grau angestrahlt
    const key = Math.round(night * 10);
    if (key === spriteKey && sprite) return;
    spriteKey = key;
    const n = key / 10;
    const mix = (a: number, b: number) => Math.round(a + (b - a) * n);
    sprite = makePuffSprite(mix(246, 196), mix(248, 182), mix(252, 168));
  }

  function update(env: WildlifeEnv) {
    const { dt } = env;
    const amount = steamAmount(env.temperature, env.rain);
    if (amount > 0.01) {
      for (const src of sources) {
        src.debt += src.rate * dt * (0.5 + amount * 0.5);
        while (src.debt >= 1) {
          src.debt -= 1;
          puffs.push({
            x: src.x + (Math.random() - 0.5) * 4 * src.s,
            y: src.y - 2 * src.s,
            vx: 0,
            vy: -(30 + Math.random() * 12) * src.s,
            age: 0,
            life: 4 + Math.random() * 2.6 + amount * 2,
            r0: (2.2 + Math.random() * 1.6) * src.s,
            s: src.s,
            a: amount,
            fg: src.fg,
          });
        }
      }
    }

    // Wind: senkrecht bei Flaute, flach bei Sturm. Seitengeschwindigkeit in px/s je Maßstab.
    const side = env.windX * (0.12 + env.windStrength * 1.1) * 58;
    const flatten = 1 - Math.min(0.85, env.windStrength * 1.1);
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i];
      p.age += dt;
      if (p.age >= p.life) {
        puffs.splice(i, 1);
        continue;
      }
      const target = side * p.s;
      p.vx += (target - p.vx) * Math.min(1, dt * 1.6) + Math.sin(env.t * 1.7 + p.r0 * 3 + p.age * 2.3) * 3 * p.s * dt;
      p.vy *= Math.exp(-dt * 0.22);
      p.x += p.vx * dt;
      p.y += p.vy * flatten * dt;
    }
    if (puffs.length > 900) puffs.splice(0, puffs.length - 900);
  }

  function draw(c: CanvasRenderingContext2D, env: WildlifeEnv, fg: boolean) {
    if (!puffs.length) return;
    ensureSprite(env.night);
    if (!sprite) return;
    c.save();
    // Nachts dezenter, im Nebel geht die Fahne im Dunst unter
    const base = (0.32 - env.night * 0.13) * (1 - env.fog * 0.5);
    for (const p of puffs) {
      if (p.fg !== fg) continue;
      const u = p.age / p.life;
      const r = p.r0 * (1 + p.age * 1.5);
      const alpha = base * p.a * Math.min(1, p.age * 5) * Math.pow(1 - u, 1.6);
      if (alpha < 0.004) continue;
      c.globalAlpha = alpha;
      c.drawImage(sprite, p.x - r, p.y - r, r * 2, r * 2);
    }
    c.restore();
  }

  return {
    update,
    hasMid: () => puffs.some((p) => !p.fg),
    hasNear: () => puffs.some((p) => p.fg),
    drawMid: (c: CanvasRenderingContext2D, env: WildlifeEnv) => draw(c, env, false),
    drawNear: (c: CanvasRenderingContext2D, env: WildlifeEnv) => draw(c, env, true),
  };
}
