import type { Flight } from '../../shared/types';
import type { EventState } from '../world/calendar';
import { META, railScaleAt, railTopAt } from './assets';
import WINDOW_MAP from '../assets/scene2d/windows.json';
import { createGulls, createSteam, type WildlifeEnv } from './wildlife';
import { createBillboard } from './billboard';

/**
 * Lebendige 2D-Effekt- und Stadtleben-Ebene mit echter Zonen-Verdeckung über mask.webp:
 *  - Pass 1 (Himmel, hinter Dom & Skyline): echte OpenSky-Flugzeuge + Feuerwerk
 *  - Pass 2 (Mittelgrund, hinter Geländer & Deutz-Haus): Hochbahn-Zug, Brückenzug,
 *    Rheinschiff + Wasserspiegelung, Werbebildschirm, Möwen, Dampffahnen, ferner Regen/Schnee, Wasserspritzer
 *  - Pass 3 (Vordergrund): Dachbaken, lebendige Skyline-Fenster, naher Regen/Schnee,
 *    Promenaden-Spritzer, Karneval-Konfetti, warmes Weihnachts-Geländerlicht,
 *    Dampf vom Deutz-Dach, seltene nahe Möwe
 */

export interface LifeFrameInput {
  t: number;
  dt: number;
  width: number;
  height: number;
  dpr: number;
  posX: number;
  posY: number;
  /** 0 = Tag, 1 = Nacht */
  night: number;
  /** 0–1 Regenstärke */
  rain: number;
  /** 0–1 Schneefall */
  snow: number;
  /** 0–1 Kondensstreifen (klar + nicht Nacht) */
  contrails: number;
  /** 0–1 dynamische Bewölkung (für Bat-Signal-Strahl) */
  clouds: number;
  /** 0–1 Nebel/Dunst */
  fog: number;
  /** Optionales Erzwingen des Batman-Suchscheinwerfers ('auto' | 'on' | 'off'). */
  batMode?: 'auto' | 'on' | 'off';
  /** Wind: seitliche Komponente (-1..+1) und Stärke (0..1) */
  windX: number;
  windStrength: number;
  /** Lufttemperatur in °C (für Dampffahnen); null = unbekannt */
  temperature: number | null;
  flights: Flight[] | null;
  /** Basisbild-Key (z. B. nacht-klar) – bestimmt, welche Fenster-Karte gilt. */
  plateKey?: string;
  event: EventState;
  onFireworkFlash?: (xPct: number, yPct: number, waterX: number) => void;
}

interface Drop {
  x: number;
  y: number;
  len: number;
  speed: number;
  near: boolean;
  alpha: number;
}

interface Flake {
  x: number;
  y: number;
  r: number;
  speed: number;
  phase: number;
  near: boolean;
  alpha: number;
}

interface Splash {
  x: number;
  y: number;
  age: number;
  life: number;
  size: number;
  onWater: boolean;
}

interface MonorailState {
  active: boolean;
  dir: 1 | -1;
  u: number;
  speed: number;
  cooldown: number;
}

interface BridgeTrainState {
  active: boolean;
  dir: 1 | -1;
  u: number;
  speed: number;
  length: number;
  cooldown: number;
}

interface BoatState {
  active: boolean;
  dir: 1 | -1;
  x: number;
  y: number;
  speed: number;
  len: number;
  cooldown: number;
}

interface CatState {
  mode: 'hidden' | 'walk' | 'stand' | 'sit';
  dir: 1 | -1;
  x: number;
  walkPhase: number;
  sitPhase: number;
  timer: number;
  stopX: number | null;
  stopsLeft: number;
  afterStand: 'sit' | 'walk';
}

interface FwParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  color: string;
  rocket: boolean;
  burst?: { pal: string[]; n: number; speed: number };
}

interface ConfettiBit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  vSpin: number;
  size: number;
  color: string;
  near: boolean;
}

type Rgb = [number, number, number];

/** Eine im Bild erkannte Fenster-Position samt Lebenszustand (an/aus, Flackern, Farbe). */
interface LivingWindow {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Fassadenfarbe ohne Licht (zum Zudecken) */
  dark: Rgb;
  /** 0 = ausgeschaltet, 1 = so wie im Bild */
  on: number;
  target: 0 | 1;
  nextAt: number;
  /** 0 = Originalfarbe, 1 = komplett umgefärbt */
  tint: number;
  tintTarget: number;
  col: Rgb;
  colTarget: Rgb;
  kind: 'normal' | 'flicker' | 'tv';
  /** Beginn und Ende eines Flacker-Schubs (nur kind = flicker) */
  burstFrom: number;
  burstTo: number;
  seed: number;
}

const WINDOW_COLORS: Rgb[] = [
  [255, 196, 120], // warmweiß
  [255, 150, 70], // orange
  [200, 228, 255], // kaltweiß
  [110, 190, 255], // blau
  [255, 90, 200], // magenta
  [150, 255, 190], // grün
  [190, 130, 255], // violett
];
const TV_COLORS: Rgb[] = [
  [90, 150, 255],
  [170, 110, 255],
  [220, 235, 255],
  [255, 100, 190],
];

const W = META.width;
const H = META.height;
const GEO = { lat: 50.9372, lon: 6.9706, altM: 10, heading: 293, horizonY: META.waterTop - 4, skyBand: [4.5, 16] as [number, number] };
const FOCAL = H / 2 / Math.tan((38 * Math.PI) / 360);
const R_EARTH = 6_371_000;
const M_LAT = 111_132;
const MAX_FLIGHT_AGE_S = 420;

const FW_PALETTES = [
  ['#ffd166', '#fff2cc'],
  ['#ff595e', '#ff9f87'],
  ['#6ee7b7', '#d1fae5'],
  ['#60a5fa', '#dbeafe'],
  ['#d88cff', '#f5d0fe'],
  ['#f8fafc', '#cbd5e1'],
];

const CONFETTI_COLORS = ['#e5242a', '#f7f7f7', '#e5242a', '#f7f7f7', '#ffd12a', '#2b8cff', '#34d36a'];

function makeSeeded(seed = 1337) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

interface MonoSample {
  s: number;
  x: number;
  y: number;
  scale: number;
  angle: number;
}

/** Bogenlängen-Tabelle des Hochbahn-Splines (echte Pixeldistanz ab rechts hinter Deutz). */
const MONO_LUT: MonoSample[] = (() => {
  const pts = META.monorail;
  const maxIdx = pts.length - 1;
  const steps = 240;
  const raw: { x: number; y: number; scale: number }[] = [];
  for (let n = 0; n <= steps; n++) {
    const f = (n / steps) * maxIdx;
    const i = Math.min(maxIdx - 1, Math.floor(f));
    const t = f - i;
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[Math.min(maxIdx, i + 1)];
    const p3 = pts[Math.min(maxIdx, i + 2)];
    const cr = (a: number, b: number, c: number, d: number) =>
      0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
    raw.push({
      x: cr(p0[0], p1[0], p2[0], p3[0]),
      y: cr(p0[1], p1[1], p2[1], p3[1]),
      scale: p1[2] + (p2[2] - p1[2]) * t,
    });
  }
  const out: MonoSample[] = [];
  let s = 0;
  for (let n = 0; n <= steps; n++) {
    if (n > 0) s += Math.hypot(raw[n].x - raw[n - 1].x, raw[n].y - raw[n - 1].y);
    const prev = raw[Math.max(0, n - 2)];
    const next = raw[Math.min(steps, n + 2)];
    out.push({
      s,
      x: raw[n].x,
      y: raw[n].y,
      scale: raw[n].scale,
      angle: Math.atan2(next.y - prev.y, next.x - prev.x),
    });
  }
  return out;
})();
const MONO_TOTAL_LEN = MONO_LUT[MONO_LUT.length - 1].s;

/** Samplen entlang des Hochbahn-Splines nach echter Pixel-Bogenlänge distPx ∈ [0, MONO_TOTAL_LEN]. */
function sampleMonorailAt(distPx: number): MonoSample {
  if (distPx <= 0) return MONO_LUT[0];
  if (distPx >= MONO_TOTAL_LEN) return MONO_LUT[MONO_LUT.length - 1];
  let lo = 0;
  let hi = MONO_LUT.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (MONO_LUT[mid].s <= distPx) lo = mid;
    else hi = mid;
  }
  const a = MONO_LUT[lo];
  const b = MONO_LUT[hi];
  const t = (distPx - a.s) / Math.max(1e-4, b.s - a.s);
  // Kürzesten Winkelübergang interpolieren
  let da = b.angle - a.angle;
  if (da > Math.PI) da -= Math.PI * 2;
  if (da < -Math.PI) da += Math.PI * 2;
  return {
    s: distPx,
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    scale: a.scale + (b.scale - a.scale) * t,
    angle: a.angle + da * t,
  };
}

function advanceFlight(f: Flight, dt: number) {
  const d = f.speedMs * dt;
  const tr = (f.trackDeg * Math.PI) / 180;
  const lat = f.lat + (Math.cos(tr) * d) / M_LAT;
  const lon = f.lon + (Math.sin(tr) * d) / (111_320 * Math.cos((f.lat * Math.PI) / 180));
  const alt = Math.max(0, f.altM + f.verticalMs * dt);
  return { lat, lon, alt };
}

function projectFlight(lat: number, lon: number, alt: number): { x: number; y: number; size: number } | null {
  const dN = (lat - GEO.lat) * M_LAT;
  const dE = (lon - GEO.lon) * 111_320 * Math.cos((GEO.lat * Math.PI) / 180);
  const h = (GEO.heading * Math.PI) / 180;
  const forward = dE * Math.sin(h) + dN * Math.cos(h);
  const right = dE * Math.cos(h) - dN * Math.sin(h);
  if (forward < 600) return null;
  const ground = forward * forward + right * right;
  const up = alt - GEO.altM - (ground / (2 * R_EARTH)) * 0.87;
  const x = W / 2 + (FOCAL * right) / forward;
  let el = Math.atan2(up, forward);
  const [lo, hi] = GEO.skyBand.map((v) => (v * Math.PI) / 180);
  el = lo + (hi - lo) * (1 - Math.exp(-Math.max(0, el) / 0.21));
  const y = GEO.horizonY - FOCAL * Math.tan(el);
  if (x < -120 || x > W + 120 || y < -80 || y > META.waterTop) return null;
  const size = Math.min(12, Math.max(2.2, (FOCAL * 36) / forward));
  return { x, y, size };
}

/** Bodenentfernung zum Standort der Kamera (m). */
function flightRange(lat: number, lon: number): number {
  const dN = (lat - GEO.lat) * M_LAT;
  const dE = (lon - GEO.lon) * 111_320 * Math.cos((GEO.lat * Math.PI) / 180);
  return Math.hypot(dN, dE);
}

const smoothstep = (a: number, b: number, v: number) => {
  const u = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/** Demo-Flüge für lokale Entwicklung (?flights=demo). */
export function demoFlights2d(): Flight[] {
  const at = new Date().toISOString();
  const spots: [number, number, number, number, number][] = [
    [-16, 16, 10_400, 92, 230],
    [6, 9, 3_000, 220, 120],
    [-26, 22, 11_200, 78, 240],
    [14, 7, 1_500, 150, 90],
    // frontal im Anflug (Landescheinwerfer) und frontal im Steigflug weg (Heckansicht)
    [3, 8, 1_900, 180, 80],
    [-9, 12, 2_600, 2, 140],
  ];
  return spots.map(([b, km, alt, tr, v], i) => {
    const bearing = ((GEO.heading + b) * Math.PI) / 180;
    const lat = GEO.lat + (Math.cos(bearing) * km * 1000) / M_LAT;
    const lon = GEO.lon + (Math.sin(bearing) * km * 1000) / (111_320 * Math.cos((GEO.lat * Math.PI) / 180));
    return { id: `demo2d${i}`, callsign: `DEMO${i}`, lat, lon, altM: alt, speedMs: v, trackDeg: (GEO.heading + tr) % 360, verticalMs: 0, at };
  });
}

/** Fenster-Karte eines Basisbildes (per scripts/build-windows.py aus dem Bild erkannt) in Lebens-Objekte wandeln. */
function buildLivingWindows(plateKey: string, rnd: () => number): LivingWindow[] {
  const map = (WINDOW_MAP as unknown as Record<string, [number, number, number, number, Rgb, Rgb][]>)[plateKey] ?? [];
  return map.map(([x, y, w, h, , dark]) => {
    const r = rnd();
    return {
      x, y, w, h, dark,
      on: 1,
      target: 1 as const,
      // verteilt starten, damit gleich Bewegung im Bild ist
      nextAt: rnd() * 40,
      tint: 0,
      tintTarget: 0,
      col: WINDOW_COLORS[0],
      colTarget: WINDOW_COLORS[0],
      kind: r < 0.09 ? ('flicker' as const) : r < 0.15 ? ('tv' as const) : ('normal' as const),
      burstFrom: 0,
      burstTo: 0,
      seed: rnd() * 1000,
    };
  });
}

export interface SceneSprites {
  monorail: HTMLImageElement;
  bridgeTrain: HTMLImageElement;
  rhineBoat: HTMLImageElement;
  airplane: HTMLImageElement;
  bridgeLattice: HTMLImageElement;
  catWalk?: HTMLImageElement;
  catStand?: HTMLImageElement;
  catSit?: HTMLImageElement;
  gullFly?: HTMLImageElement;
  gullSit?: HTMLImageElement;
}

export interface LifeLayer {
  setMask(img: HTMLImageElement): void;
  setSprites(sprites: SceneSprites): void;
  render(input: LifeFrameInput): void;
  clear(): void;
}

export function createLifeLayer(canvas: HTMLCanvasElement): LifeLayer {
  const ctx = canvas.getContext('2d');
  const scratch = document.createElement('canvas');
  const sctx = scratch.getContext('2d');
  const bridgeScratch = document.createElement('canvas');
  bridgeScratch.width = 920;
  bridgeScratch.height = 74;
  const bctx = bridgeScratch.getContext('2d');

  // Einmalig vorberechnete, extrem weiche Bat-Signal-Wolkenprojektion (null harte Kanten,
  // wie echtes Streulicht auf hohen, fernen Wolken – dezentes Easter Egg statt Aufkleber)
  const batSpot = (() => {
    const c = document.createElement('canvas');
    c.width = 240;
    c.height = 160;
    const g = c.getContext('2d');
    if (!g) return c;
    const cx = 120;
    const cy = 80;
    // 1. Sehr weiches, diffus auslaufendes Wolken-Lichtoval
    g.save();
    g.translate(cx, cy);
    g.scale(1, 0.54);
    const rad = g.createRadialGradient(0, 0, 6, 0, 0, 96);
    rad.addColorStop(0, 'rgba(218, 232, 250, 0.88)');
    rad.addColorStop(0.45, 'rgba(195, 214, 238, 0.58)');
    rad.addColorStop(0.75, 'rgba(170, 194, 224, 0.16)');
    rad.addColorStop(1, 'rgba(160, 185, 220, 0)');
    g.fillStyle = rad;
    g.beginPath();
    g.arc(0, 0, 96, 0, Math.PI * 2);
    g.fill();
    g.restore();

    // 2. Weichgezeichnete Batman-Silhouette als optischen Schatten ausstanzen (subtil & wolkenweich)
    g.save();
    g.globalCompositeOperation = 'destination-out';
    g.filter = 'blur(2.6px)';
    g.translate(cx, cy + 2);
    g.scale(0.68, 0.5);
    g.fillStyle = 'rgba(0, 0, 0, 0.78)';
    g.beginPath();
    g.moveTo(0, -18);
    g.lineTo(6, -18);
    g.lineTo(10, -33);
    g.lineTo(15, -16);
    g.bezierCurveTo(28, -14, 48, -28, 86, -24);
    g.bezierCurveTo(72, -4, 62, 6, 56, 16);
    g.bezierCurveTo(44, 6, 32, 8, 26, 20);
    g.bezierCurveTo(16, 10, 7, 16, 0, 32);
    g.bezierCurveTo(-7, 16, -16, 10, -26, 20);
    g.bezierCurveTo(-32, 8, -44, 6, -56, 16);
    g.bezierCurveTo(-62, 6, -72, -4, -86, -24);
    g.bezierCurveTo(-48, -28, -28, -14, -15, -16);
    g.lineTo(-10, -33);
    g.lineTo(-6, -18);
    g.closePath();
    g.fill();
    g.restore();
    return c;
  })();

  // Einmalig vorberechneter, rundum weicher volumetrischer Lichtstrahl (keine harten Dreieckskanten!)
  const batBeam = (() => {
    const c = document.createElement('canvas');
    c.width = 180;
    c.height = 360;
    const g = c.getContext('2d');
    if (!g) return c;
    // Weichgezeichneter Lichtkegel von unten Mitte (90, 355) nach oben Mitte (90, 20)
    g.save();
    g.filter = 'blur(14px)';
    const grad = g.createLinearGradient(90, 350, 90, 24);
    grad.addColorStop(0, 'rgba(205, 224, 248, 0.52)');
    grad.addColorStop(0.35, 'rgba(195, 216, 244, 0.28)');
    grad.addColorStop(0.78, 'rgba(185, 208, 238, 0.14)');
    grad.addColorStop(1, 'rgba(185, 208, 238, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(86, 350);
    g.lineTo(54, 28);
    g.lineTo(126, 28);
    g.lineTo(94, 350);
    g.closePath();
    g.fill();
    g.restore();
    return c;
  })();

  // Drei einmalig aus mask.webp extrahierte Alpha-Masken (halbe Auflösung reicht für weiche Kanten und spart GPU-Bandbreite)
  let skyMask: HTMLCanvasElement | null = null;
  let notFgMask: HTMLCanvasElement | null = null;
  let waterMask: HTMLCanvasElement | null = null;
  let sprites: SceneSprites | null = null;

  const rnd = makeSeeded(2026);
  const MAX_DROPS = 540;
  const MAX_FLAKES = 460;
  const MAX_CONFETTI = 240;

  const drops: Drop[] = Array.from({ length: MAX_DROPS }, () => {
    const near = rnd() < 0.34;
    return {
      x: rnd() * W,
      y: rnd() * H,
      len: near ? 28 + rnd() * 24 : 11 + rnd() * 11,
      speed: near ? 1280 + rnd() * 440 : 680 + rnd() * 280,
      near,
      alpha: near ? 0.34 : 0.2,
    };
  });

  const flakes: Flake[] = Array.from({ length: MAX_FLAKES }, () => {
    const near = rnd() < 0.36;
    return {
      x: rnd() * W,
      y: rnd() * H,
      r: near ? 2.2 + rnd() * 2.2 : 1.0 + rnd() * 1.1,
      speed: near ? 82 + rnd() * 55 : 36 + rnd() * 28,
      phase: rnd() * Math.PI * 2,
      near,
      alpha: near ? 0.85 : 0.55,
    };
  });

  const confetti: ConfettiBit[] = Array.from({ length: MAX_CONFETTI }, () => {
    const near = rnd() < 0.48;
    return {
      x: rnd() * W,
      y: rnd() * H,
      vx: (rnd() - 0.5) * 40,
      vy: near ? 95 + rnd() * 65 : 52 + rnd() * 35,
      spin: rnd() * Math.PI * 2,
      vSpin: 2 + rnd() * 5,
      size: near ? 6 + rnd() * 4 : 3.5 + rnd() * 2.5,
      color: CONFETTI_COLORS[Math.floor(rnd() * CONFETTI_COLORS.length)],
      near,
    };
  });

  const splashes: Splash[] = [];
  let splashDebt = 0;

  // Stadtleben-Zustände (starten kurz nach dem Laden, damit die Stadt spürbar lebt)
  const monorail: MonorailState = { active: false, dir: 1, u: 0, speed: 0.092, cooldown: 3.5 };
  const bridgeTrain: BridgeTrainState = { active: false, dir: 1, u: 0, speed: 0.068, length: 165, cooldown: 7.5 };
  const boat: BoatState = { active: false, dir: 1, x: -160, y: META.waterTop + 44, speed: 22, len: 165, cooldown: 6.0 };
  const cat: CatState = { mode: 'walk', dir: -1, x: 1465, walkPhase: 0, sitPhase: 0, timer: 0, stopX: 960, stopsLeft: 0, afterStand: 'sit' };

  // Möwen & Dampffahnen (src/scene2d/wildlife.ts)
  const gulls = createGulls();
  const steam = createSteam();
  // Werbebildschirm am Hochhaus links vom Dom (src/scene2d/billboard.ts)
  const billboard = createBillboard();

  // Feuerwerk
  let fwList: FwParticle[] = [];
  let fwDebt = 0;

  // Flüge-Sichtbarkeit
  const seenFlights = new Map<string, number>();

  // Fenster & Lichter
  let windows: LivingWindow[] = [];
  let windowKey = '';
  const beacons = META.lights.map((l) => ({
    ...l,
    dur: l.kind === 'red' ? 2.6 + rnd() * 1.2 : 4.0 + rnd() * 1.4,
    delay: rnd() * 3.5,
  }));

  // Weihnachtsmarkt-Lichtpunkte entlang des Handlaufs
  const garlandPts: { x: number; y: number; phase: number; warm: number }[] = [];
  for (let x = 24; x < 1540; x += 26) {
    garlandPts.push({ x, y: railTopAt(x) + 4, phase: rnd() * 30, warm: rnd() });
  }

  function extractMasks(img: HTMLImageElement) {
    const mw = Math.round(W * 0.5);
    const mh = Math.round(H * 0.5);
    const tmp = document.createElement('canvas');
    tmp.width = mw;
    tmp.height = mh;
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    if (!tctx) return;
    tctx.drawImage(img, 0, 0, mw, mh);
    const src = tctx.getImageData(0, 0, mw, mh).data;

    const makeChannel = (fn: (r: number, g: number, b: number) => number) => {
      const c = document.createElement('canvas');
      c.width = mw;
      c.height = mh;
      const cctx = c.getContext('2d')!;
      const id = cctx.createImageData(mw, mh);
      const dst = id.data;
      for (let i = 0; i < src.length; i += 4) {
        dst[i] = 255;
        dst[i + 1] = 255;
        dst[i + 2] = 255;
        dst[i + 3] = fn(src[i], src[i + 1], src[i + 2]);
      }
      cctx.putImageData(id, 0, 0);
      return c;
    };

    skyMask = makeChannel((r) => r);
    waterMask = makeChannel((_r, g) => g);
    notFgMask = makeChannel((_r, _g, b) => 255 - b);
  }

  let curW = 0;
  let curH = 0;

  function ensureSize(w: number, h: number, dpr: number) {
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (pw === curW && ph === curH) return;
    curW = pw;
    curH = ph;
    canvas.width = pw;
    canvas.height = ph;
    scratch.width = pw;
    scratch.height = ph;
  }

  /** Transformiert von Bildkoordinaten (1920×1072) exakt in Canvas-Pixel wie object-fit: cover. */
  function coverTransform(posX: number, posY: number) {
    const s = Math.max(curW / W, curH / H);
    const ox = (curW - W * s) * posX;
    const oy = (curH - H * s) * posY;
    return { s, ox, oy };
  }

  /**
   * Nebel auch über die Mittelgrund-Effekte legen (Werbebildschirm, Schiff, Bahn, Möwen …),
   * sonst stünden sie scharf vor der im Shader vernebelten Skyline. Gleiche Höhenverteilung
   * und Tageszeit-Farbe wie Abschnitt 5 in glRenderer.ts (ohne die ziehenden Schwaden,
   * dafür mit deren Mittelwert). Wirkt per source-atop nur auf bereits Gezeichnetes.
   */
  function applyMidFog(c: CanvasRenderingContext2D, fog: number, night: number) {
    if (fog <= 0.01) return;
    const smooth = (e0: number, e1: number, x: number) => {
      const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
      return t * t * (3 - 2 * t);
    };
    // Nebelfarbe wie im Shader: Tag → Morgen → Abend → Nacht
    const stops: [number, [number, number, number]][] = [
      [0, [0.76, 0.81, 0.86]],
      [0.45, [0.74, 0.78, 0.83]],
      [0.72, [0.4, 0.42, 0.5]],
      [1, [0.12, 0.18, 0.24]],
    ];
    let k = 0;
    while (k < stops.length - 2 && night > stops[k + 1][0]) k++;
    const [n0, c0] = stops[k];
    const [n1, c1] = stops[k + 1];
    const u = Math.max(0, Math.min(1, (night - n0) / (n1 - n0)));
    const rgb = c0.map((v, i) => Math.round((v + (c1[i] - v) * u) * 255));
    const g = c.createLinearGradient(0, 0, 0, H);
    for (let i = 0; i <= 20; i++) {
      const y = i / 20;
      const river = smooth(0.12, 0.58, y) * (1 - smooth(0.62, 0.95, y));
      const veil = smooth(0, 0.65, y) * 0.45;
      const amt = Math.min(0.84, (river * 0.85 + veil) * 0.8 * fog);
      g.addColorStop(y, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${amt.toFixed(3)})`);
    }
    c.save();
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = g;
    c.fillRect(-40, -40, W + 80, H + 80);
    c.restore();
  }

  function applyMask(target: CanvasRenderingContext2D, mask: HTMLCanvasElement | null, ox: number, oy: number, s: number) {
    if (!mask) return;
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalCompositeOperation = 'destination-in';
    target.drawImage(mask, ox, oy, W * s, H * s);
    target.restore();
  }

  // ── Updates ────────────────────────────────────────────────────────────────

  function catScaleAt(x: number): number {
    // Geländer läuft von links nah (x=0, scale=1.02) nach rechts fern (x=1540, scale=0.68)
    return railScaleAt(x);
  }

  /** Wählt einen neuen Lieblingsplatz auf dem Geländer (Mitte vor dem Dom oder nahe dem DEUTZ-Leuchtschild). */
  function pickCatTarget(curX: number, heavyRain: boolean): number {
    if (heavyRain) return 1475 + Math.random() * 35; // trocken und warm direkt beim DEUTZ-Gebäude
    const nearNeon = curX > 1220;
    if (nearNeon) {
      // Von rechts (DEUTZ-Schild) in die Mitte oder leicht links der Mitte schlendern
      return 640 + Math.random() * 440;
    }
    // Von der Mitte entweder ans DEUTZ-Leuchtschild (70 %) oder ein Stück weiter links/rechts in der Mitte (30 %)
    if (Math.random() < 0.72) {
      return 1340 + Math.random() * 155;
    }
    const alt = curX < 840 ? 960 + Math.random() * 200 : 520 + Math.random() * 220;
    return alt;
  }

  function updateCat(dt: number, rainLevel: number) {
    const heavyRain = rainLevel > 0.35;

    // Bei einsetzendem Starkregen: gemütlich in die geschützte Ecke beim DEUTZ-Leuchtschild umziehen
    if (heavyRain && cat.mode === 'sit' && cat.x < 1380) {
      cat.mode = 'stand';
      cat.timer = 0.7;
      cat.afterStand = 'walk';
    }

    if (cat.mode === 'walk') {
      if (cat.stopX === null) {
        cat.stopX = pickCatTarget(cat.x, heavyRain);
      }
      cat.dir = cat.stopX >= cat.x ? 1 : -1;
      const sc = catScaleAt(cat.x);
      // Gemütliches Katzenschlendern (30 px/s bei scale=1; bei Regen etwas flotter zum Schutzplatz)
      const speed = (heavyRain ? 50 : 30) * sc;
      const step = speed * dt;
      const distToTarget = Math.abs(cat.stopX - cat.x);
      if (distToTarget <= step) {
        cat.x = cat.stopX;
        cat.stopX = null;
        cat.mode = 'stand';
        cat.timer = 1.1 + Math.random() * 1.1;
        cat.afterStand = 'sit';
      } else {
        cat.x += cat.dir * step;
        // Exakte physikalische Schrittweite (5,8 px/Frame) → null Rutschen der Pfoten!
        cat.walkPhase = (cat.walkPhase + step / (5.8 * sc)) % 8;
      }
      return;
    }

    if (cat.mode === 'stand') {
      cat.timer -= dt;
      if (cat.timer <= 0) {
        if (cat.afterStand === 'sit') {
          cat.mode = 'sit';
          cat.sitPhase = 0;
          // Länger ruhig verweilen & Aussicht genießen (16–34 s, bei Regen gemütlich sitzen bleiben)
          cat.timer = heavyRain ? 28 + Math.random() * 24 : 16 + Math.random() * 18;
        } else {
          cat.stopX = pickCatTarget(cat.x, heavyRain);
          cat.dir = cat.stopX >= cat.x ? 1 : -1;
          cat.mode = 'walk';
        }
      }
      return;
    }

    if (cat.mode === 'sit') {
      cat.sitPhase += dt * 2.8;
      cat.timer -= dt;
      if (cat.timer <= 0) {
        // Bei Starkregen bleibt sie entspannt beim DEUTZ-Schild sitzen
        if (heavyRain && cat.x >= 1380) {
          cat.timer = 20 + Math.random() * 20;
          return;
        }
        cat.mode = 'stand';
        cat.timer = 0.9 + Math.random() * 0.8;
        cat.afterStand = 'walk';
      }
    }
  }

  function updateTraffic(dt: number) {
    // 1. Hochbahn-Zug (u = Bogenlängen-Anteil 0..1 entlang der Trasse, konstante reale Geschwindigkeit)
    if (!monorail.active) {
      monorail.cooldown -= dt;
      if (monorail.cooldown <= 0) {
        monorail.active = true;
        monorail.dir = Math.random() < 0.55 ? 1 : -1;
        monorail.u = monorail.dir === 1 ? -0.02 : 1.02;
        monorail.speed = 0.085 + Math.random() * 0.024;
      }
    } else {
      const headDist = Math.max(0, Math.min(MONO_TOTAL_LEN, monorail.u * MONO_TOTAL_LEN));
      const pScale = sampleMonorailAt(headDist).scale;
      // Perspektivisch etwas langsamer in der fernen Kurve (= konstante echte Zuggeschwindigkeit)
      monorail.u += monorail.dir * monorail.speed * (0.55 + 0.45 * pScale) * dt;
      if ((monorail.dir === 1 && monorail.u > 1.52) || (monorail.dir === -1 && monorail.u < -0.52)) {
        monorail.active = false;
        monorail.cooldown = 20 + Math.random() * 22;
      }
    }

    // 2. Zug auf der Hohenzollernbrücke
    if (!bridgeTrain.active) {
      bridgeTrain.cooldown -= dt;
      if (bridgeTrain.cooldown <= 0) {
        bridgeTrain.active = true;
        bridgeTrain.dir = Math.random() < 0.5 ? 1 : -1;
        bridgeTrain.u = bridgeTrain.dir === 1 ? -0.22 : 1.22;
        bridgeTrain.speed = 0.062 + Math.random() * 0.025;
        bridgeTrain.length = 152 + Math.random() * 26;
      }
    } else {
      bridgeTrain.u += bridgeTrain.dir * bridgeTrain.speed * dt;
      if ((bridgeTrain.dir === 1 && bridgeTrain.u > 1.26) || (bridgeTrain.dir === -1 && bridgeTrain.u < -0.26)) {
        bridgeTrain.active = false;
        bridgeTrain.cooldown = 18 + Math.random() * 24;
      }
    }

    // 3. Rheinschiff
    if (!boat.active) {
      boat.cooldown -= dt;
      if (boat.cooldown <= 0) {
        boat.active = true;
        boat.dir = Math.random() < 0.5 ? 1 : -1;
        boat.x = boat.dir === 1 ? -180 : 1680;
        const depth = Math.random(); // 0 = fern nahe Brücke, 1 = näher an Promenade
        boat.y = META.waterTop + 26 + depth * 42;
        boat.speed = 15 + depth * 9;
        boat.len = 128 + depth * 56;
      }
    } else {
      boat.x += boat.dir * boat.speed * dt;
      if ((boat.dir === 1 && boat.x > 1720) || (boat.dir === -1 && boat.x < -210)) {
        boat.active = false;
        boat.cooldown = 40 + Math.random() * 48;
      }
    }
  }

  function updateFireworks(dt: number, rate: number, onFlash?: (xPct: number, yPct: number, waterX: number) => void) {
    fwDebt += rate * dt;
    while (fwDebt >= 1 && fwList.length < 700) {
      fwDebt -= 1;
      const x = 340 + Math.random() * 1120;
      const topY = 95 + Math.random() * 260;
      const life = 1.05 + Math.random() * 0.45;
      const launchY = META.waterTop - 10;
      fwList.push({
        x,
        y: launchY,
        vx: (Math.random() - 0.5) * 24,
        vy: -(launchY - topY) / life - 35 * life * 0.5,
        age: 0,
        life,
        color: '#ffd9a0',
        rocket: true,
        burst: {
          pal: FW_PALETTES[Math.floor(Math.random() * FW_PALETTES.length)],
          n: 48 + Math.floor(Math.random() * 34),
          speed: 120 + Math.random() * 95,
        },
      });
    }

    const next: FwParticle[] = [];
    for (const p of fwList) {
      p.age += dt;
      if (p.age >= p.life) {
        if (p.rocket && p.burst) {
          for (let i = 0; i < p.burst.n; i++) {
            const a = Math.random() * Math.PI * 2;
            const sp = p.burst.speed * (0.45 + Math.random() * 0.55);
            next.push({
              x: p.x,
              y: p.y,
              vx: Math.cos(a) * sp,
              vy: Math.sin(a) * sp,
              age: 0,
              life: 1.2 + Math.random() * 0.9,
              color: p.burst.pal[Math.random() < 0.7 ? 0 : 1],
              rocket: false,
            });
          }
          onFlash?.((p.x / W) * 100, (p.y / H) * 100, p.x);
        }
        continue;
      }
      if (p.rocket) {
        p.vy += 35 * dt;
      } else {
        p.vx *= 1 - 0.85 * dt;
        p.vy = p.vy * (1 - 0.85 * dt) + 42 * dt;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      next.push(p);
    }
    fwList = next.slice(-800);
  }

  // ── Zeichnen: Pass 1 (Himmel hinter Skyline) ──────────────────────────────

  function drawFlights(c: CanvasRenderingContext2D, input: LifeFrameInput) {
    const list = input.flights;
    if (!list?.length) return;
    const now = Date.now();
    const { night, contrails, t } = input;
    for (const f of list) {
      const age = (now - Date.parse(f.at)) / 1000;
      if (!(age >= -5 && age < MAX_FLIGHT_AGE_S)) continue;
      const cur = advanceFlight(f, Math.max(0, age));
      const p = projectFlight(cur.lat, cur.lon, cur.alt);
      if (!p) continue;

      const first = seenFlights.get(f.id) ?? now;
      seenFlights.set(f.id, first);
      const vis = Math.min(1, (now - first) / 2500) * Math.min(1, (MAX_FLIGHT_AGE_S - age) / 60);
      if (vis <= 0.01) continue;

      // Kondensstreifen bei Tag & klarem Himmel in Reiseflughöhe
      if (contrails > 0.02 && cur.alt > 7500 && f.speedMs > 120) {
        c.save();
        c.lineCap = 'round';
        let prev = p;
        for (let k = 1; k <= 16; k++) {
          const u = k / 16;
          const back = advanceFlight(f, Math.max(0, age) - 2 - u * 65);
          const bp = projectFlight(back.lat, back.lon, back.alt);
          if (!bp) break;
          c.strokeStyle = `rgba(244, 248, 255, ${(0.28 * vis * contrails * Math.pow(1 - u, 1.3)).toFixed(3)})`;
          c.lineWidth = Math.max(1.2, p.size * (0.28 + u * 0.75));
          c.beginPath();
          c.moveTo(prev.x, prev.y);
          c.lineTo(bp.x, bp.y);
          c.stroke();
          prev = bp;
        }
        c.restore();
      }

      // Flugrichtung auf dem Bildschirm bestimmen (für Ausrichtung & Steigwinkel des Flugzeug-Sprites)
      const ahead = advanceFlight(f, Math.max(0, age) + 3);
      const ap = projectFlight(ahead.lat, ahead.lon, ahead.alt);
      const dx = ap ? ap.x - p.x : 1;
      const dy = ap ? ap.y - p.y : 0;
      const goingRight = dx >= 0;
      const pitch = Math.max(-0.22, Math.min(0.22, Math.atan2(dy, Math.abs(dx) + 0.001)));

      // Wie frontal fliegt er auf uns zu (+1) bzw. von uns weg (−1)? Aus der Änderung der Entfernung
      // je geflogener Strecke = Kosinus zwischen Kurs und Sichtlinie.
      const closing = f.speedMs > 20 ? (flightRange(cur.lat, cur.lon) - flightRange(ahead.lat, ahead.lon)) / (f.speedMs * 3) : 0;
      // Fast frontal: Seitenansicht ergäbe einen „stehenden“ Flieger → Front-/Heckansicht
      const headOn = smoothstep(0.8, 0.96, Math.abs(closing));

      // Fotorealistisches Flugzeug-Sprite (airplane.webp schaut nach LINKS; nachts dezent, tagsüber klar)
      if (sprites?.airplane) {
        const img = sprites.airplane;
        const drawW = Math.max(14, p.size * 3.2);
        const drawH = drawW * (img.naturalHeight / img.naturalWidth);
        const bodyA = vis * (0.34 + 0.56 * (1 - night));
        if (headOn < 0.99) {
          c.save();
          c.globalAlpha = bodyA * (1 - headOn);
          c.translate(p.x, p.y);
          if (goingRight) {
            c.rotate(pitch);
            c.scale(-1, 1);
          } else {
            c.rotate(-pitch);
          }
          c.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
          c.restore();
        }
        if (headOn > 0.01) {
          // Front-/Heckansicht: Tragflächen als feiner Strich, Rumpf, Leitwerk
          const span = drawW * 0.62;
          const tone = Math.round(70 + 60 * (1 - night));
          c.save();
          c.globalAlpha = bodyA * headOn;
          c.translate(p.x, p.y);
          c.rotate(Math.sin(t * 0.4 + hashId(f.id) * 9) * 0.03);
          c.strokeStyle = `rgb(${tone}, ${tone + 4}, ${tone + 10})`;
          c.fillStyle = c.strokeStyle;
          c.lineCap = 'round';
          c.lineWidth = Math.max(1, span * 0.07);
          c.beginPath();
          c.moveTo(-span * 0.5, span * 0.05);
          c.lineTo(span * 0.5, span * 0.05);
          c.moveTo(-span * 0.17, -span * 0.16);
          c.lineTo(span * 0.17, -span * 0.16);
          c.moveTo(0, -span * 0.04);
          c.lineTo(0, -span * 0.3);
          c.stroke();
          c.beginPath();
          c.arc(0, 0, Math.max(1.1, span * 0.09), 0, Math.PI * 2);
          c.fill();
          c.restore();
        }
      } else {
        const dayA = (1 - night) * 0.55 * vis;
        if (dayA > 0.02) {
          c.fillStyle = `rgba(38, 44, 52, ${dayA.toFixed(3)})`;
          c.fillRect(p.x - p.size * 0.55, p.y - 0.9, p.size * 1.1, 1.8);
        }
      }

      // Nacht-Positionslichter & Doppelblitz
      const phase = hashId(f.id) * 7;
      const ft = t + phase;
      const sm = ft % 1.3;
      const strobe = sm < 0.05 || (sm > 0.16 && sm < 0.21) ? 1 : 0;
      const beacon = Math.pow(Math.max(0, Math.sin(((ft + 0.4) % 1.05) / 1.05 * Math.PI)), 6);
      const lm = vis * (0.45 + 0.55 * night);

      if (night > 0.15) {
        c.fillStyle = `rgba(255, 244, 224, ${(0.55 * night * vis).toFixed(3)})`;
        c.beginPath();
        c.arc(p.x, p.y, 1.4, 0, Math.PI * 2);
        c.fill();
        const off = Math.max(2.2, p.size * 0.45);
        c.fillStyle = `rgba(255, 70, 55, ${(0.65 * night * vis).toFixed(3)})`;
        c.beginPath();
        c.arc(p.x - off, p.y, 1.2, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = `rgba(75, 255, 115, ${(0.65 * night * vis).toFixed(3)})`;
        c.beginPath();
        c.arc(p.x + off, p.y, 1.2, 0, Math.PI * 2);
        c.fill();
      }
      if (beacon > 0.05) {
        const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, 6);
        g.addColorStop(0, `rgba(255, 55, 40, ${(beacon * lm).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 55, 40, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(p.x, p.y, 6, 0, Math.PI * 2);
        c.fill();
      }
      // Landescheinwerfer: im Anflug (unter ~3500 m) auf uns zu – tagsüber wie nachts ein heller Punkt
      const landing = smoothstep(0.55, 0.9, closing) * smoothstep(3500, 2000, cur.alt) * vis;
      if (landing > 0.02) {
        const r = 5 + p.size * 0.9;
        const pulse = 0.92 + 0.08 * Math.sin(t * 2.3 + phase);
        const a = landing * pulse * (0.75 + 0.25 * night);
        const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        g.addColorStop(0, `rgba(255, 252, 240, ${a.toFixed(3)})`);
        g.addColorStop(0.18, `rgba(255, 246, 222, ${(a * 0.7).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 240, 210, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(p.x, p.y, r, 0, Math.PI * 2);
        c.fill();
        // gleißender Kern – hält auch gegen den hellen Taghimmel
        c.fillStyle = `rgba(255, 255, 250, ${Math.min(1, landing * pulse * 1.1).toFixed(3)})`;
        c.beginPath();
        c.arc(p.x, p.y, 1.3 + p.size * 0.12, 0, Math.PI * 2);
        c.fill();
      }
      if (strobe > 0) {
        const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, 8 + p.size * 0.5);
        g.addColorStop(0, `rgba(255, 255, 255, ${(0.95 * lm).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(p.x, p.y, 8 + p.size * 0.5, 0, Math.PI * 2);
        c.fill();
      }
    }
  }

  function drawBatSignal(c: CanvasRenderingContext2D, input: LifeFrameInput) {
    if (input.batMode === 'off') return;
    const nightAmt = Math.max(0, Math.min(1, (input.night - 0.4) / 0.55));
    if (nightAmt <= 0.01) return;

    // Zyklus: Auto = ~28 s leuchten + ~2,5 min Pause; 'on' (Vorschau/?bat=1) = kürzerer Zyklus,
    // damit man Einschwenken, Halten und Ausschwenken direkt sieht.
    const period = input.batMode === 'on' ? 38 : 180;
    const cycle = input.batMode === 'on' ? input.t % period : (input.t + 175) % period;
    const fadeInDur = 5.5;
    const holdEnd = input.batMode === 'on' ? 24 : 29;
    const fadeOutDur = 6.5;

    let duty = 0;
    let sweepX = 0;
    let sweepY = 0;
    if (cycle < fadeInDur) {
      // Einschwenken von links-unten in den Himmel (ease-out)
      const k = cycle / fadeInDur;
      const e = 1 - Math.pow(1 - k, 3);
      duty = k * k * (3 - 2 * k);
      sweepX = -82 * (1 - e);
      sweepY = 48 * (1 - e);
    } else if (cycle < holdEnd) {
      duty = 1;
    } else if (cycle < holdEnd + fadeOutDur) {
      // Ausschwenken nach rechts-unten beim Abdimmen (ease-in)
      const k = (cycle - holdEnd) / fadeOutDur;
      const e = k * k * (2 - k * 0.5);
      duty = 1 - k * k * (3 - 2 * k);
      sweepX = 88 * e;
      sweepY = 44 * e;
    } else {
      return;
    }
    if (duty <= 0.01) return;

    // Bei Wolken/Nebel/Regen etwas präsenter, aber immer dezent und atmosphärisch
    const air = 0.35 + 0.65 * Math.max(input.clouds, input.fog);
    const strength = nightAmt * duty * air;
    if (strength <= 0.01) return;

    // Fern hinter der Skyline links vom Dom
    const bx = 766;
    const by = 478;
    const cx = 862 + Math.sin(input.t * 0.14) * 16 + sweepX;
    const cy = 178 + Math.cos(input.t * 0.1) * 5 + sweepY;

    const dx = cx - bx;
    const dy = cy - by;
    const len = Math.hypot(dx, dy);
    const beamAngle = Math.atan2(dx, -dy); // Winkel relativ zur Vertikalen nach oben

    c.save();
    c.globalCompositeOperation = 'lighter';

    // 1. Komplett weicher Lichtstrahl (vorgeblurrtes Canvas, endet weich im Oval statt drüber hinauszuragen)
    c.save();
    c.translate(bx, by);
    c.rotate(beamAngle);
    c.globalAlpha = 0.34 * strength;
    c.drawImage(batBeam, -72, -len - 18, 144, len + 24);
    c.restore();

    // 2. Dezentes, fernes Bat-Signal-Oval auf den Wolken
    c.save();
    c.translate(cx, cy);
    c.rotate(beamAngle - 0.14);
    const shimmer = 0.94 + 0.06 * Math.sin(input.t * 5.2) * Math.sin(input.t * 2.1);
    c.globalAlpha = 0.32 * strength * shimmer;
    const sw = 122;
    const sh = 78;
    c.drawImage(batSpot, -sw * 0.5, -sh * 0.5, sw, sh);
    c.restore();

    c.restore();
  }

  function drawFireworksSky(c: CanvasRenderingContext2D) {
    if (!fwList.length) return;
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const p of fwList) {
      const k = p.age / p.life;
      const a = p.rocket ? 0.85 : Math.pow(1 - k, 1.5);
      const r = p.rocket ? 3.2 : 5.5;
      const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.35, p.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.globalAlpha = a;
      c.fillStyle = g;
      c.beginPath();
      c.arc(p.x, p.y, r, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  // ── Zeichnen: Pass 2 (Mittelgrund hinter Vordergrund) ─────────────────────

  function drawMonorail(c: CanvasRenderingContext2D, night: number) {
    if (!monorail.active || !sprites?.monorail) return;
    const img = sprites.monorail;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    // 28 feine Scheiben mit echter Perspektiv-Scherung (Vertical Shear statt Rotation):
    // Boden & Dach folgen exakt der Fluchtlinie der Trasse, während Türen, Fensterrahmen
    // und Wagenübergänge 100 % SENKRECHT stehen (parallel zu Hochhäusern & Pfeilern) –
    // so wirkt der Zug absolut stabil auf der Trasse statt nach vorne zu kippen!
    const slices = 28;
    const baseH = 26; // Höhe bei scale=1 (proportional zur Betontrasse)
    const sliceW = iw / slices;
    const aspect = iw / ih;
    // Unterste 12 % des Fahrwerks verschwinden sauber HINTER der vorderen Betonbrüstung der Trasse
    const visFrac = 0.88;
    const srcVisH = ih * visFrac;

    let curDist = monorail.u * MONO_TOTAL_LEN;
    c.save();
    for (let k = 0; k < slices; k++) {
      const clamped = Math.max(0, Math.min(MONO_TOTAL_LEN, curDist));
      const p = sampleMonorailAt(clamped);
      const dh = baseH * p.scale;
      const dw = (dh * aspect) / slices;
      const sliceCenter = curDist - monorail.dir * dw * 0.5;
      curDist -= monorail.dir * dw;

      if (sliceCenter < -12 || sliceCenter > MONO_TOTAL_LEN) continue;
      const sp = sampleMonorailAt(Math.max(0, Math.min(MONO_TOTAL_LEN, sliceCenter)));
      // Sanftes Ausblenden über die letzten 95 px in der fernen Linkskurve
      const remain = MONO_TOTAL_LEN - sliceCenter;
      const rawFade = Math.min(1, Math.max(0, remain / 95));
      const fade = rawFade * rawFade * (3 - 2 * rawFade);
      if (fade <= 0.015) continue;

      const sdh = baseH * sp.scale * visFrac;
      const sdw = (baseH * sp.scale * aspect) / slices;
      // Tangentensteigung m = dy/dx (von links nach rechts ansteigend → m < 0)
      const cosA = Math.cos(sp.angle + Math.PI);
      const sinA = Math.sin(sp.angle + Math.PI);
      const m = Math.max(-0.58, Math.min(0.58, sinA / (Math.abs(cosA) < 0.25 ? 0.25 : cosA)));
      const sdwX = sdw / Math.hypot(1, m);
      const dirSign = monorail.dir === 1 ? 1 : -1;
      const sx = k * sliceW;

      c.save();
      c.globalAlpha = fade;
      // Perspektiv-Scherung: x-Achse folgt der Trassen-Neigung m, y-Achse bleibt strikt vertikal!
      c.transform(dirSign, dirSign * m, 0, 1, sp.x, sp.y - 1.5 * sp.scale);
      c.drawImage(img, sx, 0, sliceW, srcVisH, -sdwX * 0.62, -sdh, sdwX * 1.24, sdh);

      // Dezenter Scheinwerferkegel an der Zugspitze (folgt der Trasse nach vorn)
      if (k === 0 && night > 0.25) {
        const cone = c.createLinearGradient(-sdwX * 0.5, -sdh * 0.3, -sdwX * 0.5 - 58 * sp.scale, -sdh * 0.15);
        cone.addColorStop(0, `rgba(255, 240, 200, ${(0.32 * night).toFixed(3)})`);
        cone.addColorStop(1, 'rgba(255, 240, 200, 0)');
        c.fillStyle = cone;
        c.beginPath();
        c.moveTo(-sdwX * 0.4, -sdh * 0.38);
        c.lineTo(-sdwX * 0.4 - 58 * sp.scale, -sdh * 0.8);
        c.lineTo(-sdwX * 0.4 - 58 * sp.scale, sdh * 0.08);
        c.lineTo(-sdwX * 0.4, -sdh * 0.12);
        c.closePath();
        c.fill();
      }
      c.restore();
    }
    c.restore();
  }

  function drawBridgeTrain(c: CanvasRenderingContext2D, night: number) {
    if (!bridgeTrain.active || !sprites?.bridgeTrain || !bctx) return;
    const img = sprites.bridgeTrain;
    const { x0, x1, y0, y1 } = META.bridge;
    const span = x1 - x0;
    const uClamped = Math.max(0, Math.min(1, bridgeTrain.u));
    // Perspektivische Größe: links hinten deutlich kleiner (0.72×), rechts vorn voll (1.0×)
    const pScale = 0.72 + 0.28 * uClamped;
    const trainW = bridgeTrain.length * pScale;
    const trainH = trainW * (img.naturalHeight / img.naturalWidth);
    const cx = x0 + bridgeTrain.u * span;
    const cy = y0 + ((y1 - y0) * (cx - x0)) / span;
    const slope = Math.atan2(y1 - y0, span);

    // 1. Auf das 920×74-Brücken-Offscreen-Canvas (ab x=700, y=568) zeichnen …
    const bx0 = 700;
    const by0 = 568;
    const bh = 74;
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, 920, bh);
    bctx.save();
    // Clip auf die Brückenspanne
    bctx.beginPath();
    bctx.rect(x0 - bx0, 0, span, bh);
    bctx.clip();

    bctx.translate(cx - bx0, cy - by0);
    bctx.rotate(slope);
    // bridge-train.webp schaut nach LINKS; bei dir=1 (links → rechts) spiegeln
    if (bridgeTrain.dir === 1) bctx.scale(-1, 1);
    bctx.globalAlpha = 0.84 + 0.14 * night;
    // Räder sitzen direkt hinter/auf dem unteren Brückenträger (-0.88 statt -0.96 → hebt nie ab!)
    bctx.drawImage(img, -trainW * 0.5, -trainH * 0.88, trainW, trainH);
    bctx.restore();

    // 2. Echtes Stahlfachwerk der Hohenzollernbrücke nur über den Zug legen (source-atop)
    if (sprites.bridgeLattice) {
      bctx.save();
      bctx.globalCompositeOperation = 'source-atop';
      bctx.globalAlpha = 0.72 + 0.18 * (1 - night);
      bctx.drawImage(sprites.bridgeLattice, 0, 0);
      bctx.restore();
    }

    // 2b. Unterer Streifen hinter dem Brückengeländer (≈ 7 px über der Zuglinie bis unten):
    //     Wagenunterteil scheint nur gedämpft durch das Geländer
    bctx.save();
    bctx.translate(cx - bx0, cy - by0);
    bctx.rotate(slope);
    bctx.globalCompositeOperation = 'destination-out';
    const railTop = -7 * pScale;
    const railGrad = bctx.createLinearGradient(0, railTop - 2, 0, railTop);
    railGrad.addColorStop(0, 'rgba(0,0,0,0)');
    railGrad.addColorStop(1, 'rgba(0,0,0,0.45)');
    bctx.fillStyle = railGrad;
    bctx.fillRect(-trainW, railTop - 2, trainW * 2, trainH);
    bctx.restore();

    // 3. Weiches Ausblenden nach hinten links (x=710..930), damit der Zug langsam in der Ferne verschwindet
    bctx.save();
    bctx.globalCompositeOperation = 'destination-in';
    const fadeGrad = bctx.createLinearGradient(x0 - bx0, 0, x0 - bx0 + 220, 0);
    fadeGrad.addColorStop(0, 'rgba(0,0,0,0)');
    fadeGrad.addColorStop(0.55, 'rgba(0,0,0,0.65)');
    fadeGrad.addColorStop(1, 'rgba(0,0,0,1)');
    bctx.fillStyle = fadeGrad;
    bctx.fillRect(0, 0, 920, bh);
    bctx.restore();

    c.drawImage(bridgeScratch, bx0, by0);
  }

  function drawBridgeTrainWater(c: CanvasRenderingContext2D, night: number, t: number) {
    if (!bridgeTrain.active || night < 0.2) return;
    const { x0, x1 } = META.bridge;
    const span = x1 - x0;
    const uClamped = Math.max(0, Math.min(1, bridgeTrain.u));
    const pScale = 0.72 + 0.28 * uClamped;
    const cx = x0 + bridgeTrain.u * span;
    const half = bridgeTrain.length * pScale * 0.45;
    if (cx + half < x0 || cx - half > x1) return;
    const leftFade = Math.min(1, Math.max(0, (cx - x0) / 220));
    if (leftFade <= 0.02) return;
    const aX = Math.max(x0, cx - half);
    const bX = Math.min(x1, cx + half);
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 6; i++) {
      const wy = META.waterTop + 8 + i * 7;
      const wob = Math.sin(t * 2.6 + i * 1.3) * 4;
      const a = 0.12 * night * leftFade * (1 - i / 6);
      c.fillStyle = `rgba(255, 198, 118, ${a.toFixed(3)})`;
      c.fillRect(aX + wob, wy, bX - aX, 2.5);
    }
    c.restore();
  }

  function drawRhineBoat(c: CanvasRenderingContext2D, night: number, t: number) {
    if (!boat.active || !sprites?.rhineBoat) return;
    const img = sprites.rhineBoat;
    const { x, y, len, dir } = boat;
    const bh = len * (img.naturalHeight / img.naturalWidth);

    c.save();
    // 1. Echte, vertikal gespiegelte & wellige Wasserspiegelung des Boot-Sprites im Rhein
    const reflStrips = 10;
    const reflH = bh * 0.56;
    const srcStripH = img.naturalHeight / reflStrips;
    const dstStripH = reflH / reflStrips;
    c.save();
    for (let i = 0; i < reflStrips; i++) {
      const frac = i / reflStrips;
      // Unterer Teil des Boots spiegelt sich direkt an der Wasserlinie, oberer weiter unten
      const sy = img.naturalHeight - (i + 1) * srcStripH;
      const dy = y + 1 + i * dstStripH;
      const wob = Math.sin(t * 2.4 + i * 1.15) * (1.5 + frac * 4.5);
      c.save();
      c.globalAlpha = (0.34 * night + 0.18 * (1 - night)) * (1 - frac * 0.85);
      c.translate(x + wob, dy + dstStripH * 0.5);
      c.scale(dir === 1 ? 1 : -1, -1);
      c.drawImage(img, 0, sy, img.naturalWidth, srcStripH, -len * 0.5, -dstStripH * 0.5, len, dstStripH + 0.6);
      c.restore();
    }
    c.restore();

    // 2. Zartes Kielwasser hinter dem Heck
    const sternX = x - dir * len * 0.48;
    const wakeGrad = c.createLinearGradient(sternX, y, sternX - dir * (len * 0.7), y);
    wakeGrad.addColorStop(0, `rgba(195, 220, 232, ${(0.22 - 0.08 * night).toFixed(3)})`);
    wakeGrad.addColorStop(1, 'rgba(195, 220, 232, 0)');
    c.strokeStyle = wakeGrad;
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(sternX, y);
    c.lineTo(sternX - dir * (len * 0.7), y + 2.5);
    c.stroke();

    // 3. Fotorealistisches Rheinschiff-Sprite (rhine-boat.webp schaut nach RECHTS)
    c.save();
    c.translate(x, y);
    if (dir === -1) c.scale(-1, 1);
    // Tagsüber minimal aufhellen, nachts exakt die originale dunkle Beleuchtung
    c.globalAlpha = 0.94;
    c.drawImage(img, -len * 0.5, -bh + 2, len, bh);
    c.restore();

    // 4. Feines Licht-Highlight am Mast/Bug bei Nacht
    if (night > 0.35) {
      const bowX = x + dir * len * 0.46;
      const g = c.createRadialGradient(bowX, y - bh * 0.34, 0, bowX, y - bh * 0.34, 6);
      g.addColorStop(0, dir === 1 ? `rgba(80, 255, 130, ${(0.55 * night).toFixed(3)})` : `rgba(255, 75, 60, ${(0.55 * night).toFixed(3)})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(bowX, y - bh * 0.34, 6, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  function drawFireworksWater(c: CanvasRenderingContext2D, t: number) {
    if (!fwList.length) return;
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const p of fwList) {
      if (p.y >= META.waterTop) continue;
      const k = p.age / p.life;
      const a = (p.rocket ? 0.3 : Math.pow(1 - k, 1.5) * 0.32);
      const ry = META.waterTop + (META.waterTop - p.y) * 0.26;
      const rx = p.x + Math.sin(ry * 0.25 + t * 3.5) * 4;
      c.globalAlpha = a;
      c.fillStyle = p.color;
      c.fillRect(rx - 4, ry - 1, 8, 2.2);
    }
    c.restore();
  }

  function updateAndDrawRain(c: CanvasRenderingContext2D, dt: number, level: number, windX: number, windStrength: number, near: boolean) {
    const active = Math.round(level * MAX_DROPS);
    if (active <= 0) return;
    // Windwinkel: leicht schräg bei Windstille, deutlich schräger bei Böen
    const slant = windX * (0.06 + windStrength * 0.24);
    c.save();
    c.beginPath();
    for (let i = 0; i < active; i++) {
      const d = drops[i];
      if (d.near !== near) continue;
      d.y += d.speed * dt;
      d.x += d.speed * dt * slant;
      if (d.y - d.len > H) {
        d.y = -d.len - Math.random() * 140;
        d.x = Math.random() * (W + 300) - 150;
      }
      if (d.x < -160) d.x += W + 320;
      if (d.x > W + 160) d.x -= W + 320;
      c.moveTo(d.x, d.y);
      c.lineTo(d.x + d.len * slant, d.y + d.len);
    }
    c.lineWidth = near ? 1.45 : 0.85;
    c.strokeStyle = near ? 'rgba(210, 232, 246, 0.34)' : 'rgba(175, 206, 224, 0.21)';
    c.stroke();
    c.restore();
  }

  function updateAndDrawSnow(c: CanvasRenderingContext2D, dt: number, t: number, level: number, windX: number, windStrength: number, near: boolean) {
    const active = Math.round(level * MAX_FLAKES);
    if (active <= 0) return;
    const drift = windX * (22 + windStrength * 115);
    c.save();
    c.fillStyle = near ? 'rgba(242, 250, 255, 0.86)' : 'rgba(220, 236, 248, 0.56)';
    for (let i = 0; i < active; i++) {
      const f = flakes[i];
      if (f.near !== near) continue;
      f.y += f.speed * dt;
      f.x += (drift + Math.sin(t * 1.1 + f.phase) * (near ? 26 : 12)) * dt;
      if (f.y > H + 12) {
        f.y = -12;
        f.x = Math.random() * W;
      }
      if (f.x < -20) f.x += W + 40;
      if (f.x > W + 20) f.x -= W + 40;
      c.beginPath();
      c.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  function updateSplashes(dt: number, rainLevel: number) {
    splashDebt += rainLevel * 46 * dt;
    while (splashDebt >= 1 && splashes.length < 110) {
      splashDebt -= 1;
      const x = Math.random() * W;
      const rt = railTopAt(x);
      if (Math.random() < 0.42 && x < 1545) {
        const y = META.waterTop + 8 + Math.random() * Math.max(12, rt - META.waterTop - 16);
        splashes.push({
          x,
          y,
          age: 0,
          life: 0.45 + Math.random() * 0.3,
          size: 2.5 + ((y - META.waterTop) / Math.max(1, rt - META.waterTop)) * 5,
          onWater: true,
        });
      } else {
        const top = rt + 75;
        const y = top + Math.random() * Math.max(10, H - top);
        splashes.push({
          x,
          y,
          age: 0,
          life: 0.35 + Math.random() * 0.25,
          size: 3 + ((y - top) / Math.max(1, H - top)) * 8,
          onWater: false,
        });
      }
    }
    for (let i = splashes.length - 1; i >= 0; i--) {
      splashes[i].age += dt;
      if (splashes[i].age >= splashes[i].life) splashes.splice(i, 1);
    }
  }

  function drawSplashes(c: CanvasRenderingContext2D, onWater: boolean) {
    if (!splashes.length) return;
    c.save();
    c.lineWidth = 1.1;
    for (const p of splashes) {
      if (p.onWater !== onWater) continue;
      const k = p.age / p.life;
      const rx = p.size * (0.35 + k);
      c.strokeStyle = `rgba(218, 238, 248, ${(0.45 * (1 - k)).toFixed(3)})`;
      c.beginPath();
      c.ellipse(p.x, p.y, rx, rx * 0.3, 0, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
  }

  function updateAndDrawConfetti(c: CanvasRenderingContext2D, dt: number, level: number, windX: number, near: boolean) {
    const active = Math.round(level * MAX_CONFETTI);
    if (active <= 0) return;
    c.save();
    for (let i = 0; i < active; i++) {
      const b = confetti[i];
      if (b.near !== near) continue;
      b.y += b.vy * dt;
      b.x += (b.vx + windX * 45) * dt;
      b.spin += b.vSpin * dt;
      if (b.y > H + 15) {
        b.y = -15;
        b.x = Math.random() * W;
      }
      if (b.x < -20) b.x += W + 40;
      if (b.x > W + 20) b.x -= W + 40;
      c.save();
      c.translate(b.x, b.y);
      c.rotate(b.spin);
      c.scale(1, 0.25 + 0.75 * Math.abs(Math.sin(b.spin * 1.4)));
      c.fillStyle = b.color;
      c.globalAlpha = near ? 0.9 : 0.65;
      c.fillRect(-b.size * 0.5, -b.size * 0.35, b.size, b.size * 0.7);
      c.restore();
    }
    c.restore();
  }

  // ── Zeichnen: Pass 3 (Lichter, Fenster, Weihnachts-Glow) ──────────────────

  function drawBeaconsAndWindows(c: CanvasRenderingContext2D, t: number, night: number, plateKey: string) {
    drawWindows(c, t, night, plateKey);
    const op = 0.2 + 0.8 * night;
    if (op <= 0.05) return;
    c.save();
    c.globalCompositeOperation = 'lighter';

    // Kuratierte Dachbaken (rot blinkend, cyan atmend)
    for (const b of beacons) {
      const p = (((t - b.delay) % b.dur) + b.dur) % b.dur / b.dur;
      let a: number;
      if (b.kind === 'red') {
        a = p < 0.06 ? 0.15 + 0.85 * (p / 0.06) : p < 0.18 ? 1 - 0.85 * ((p - 0.06) / 0.12) : 0.15;
      } else {
        const h = p < 0.5 ? p * 2 : (1 - p) * 2;
        a = 0.25 + 0.7 * (h * h * (3 - 2 * h));
      }
      a *= op;
      const rad = b.kind === 'red' ? 14 : 16;
      const g = c.createRadialGradient(b.x, b.y, 0, b.x, b.y, rad);
      if (b.kind === 'red') {
        g.addColorStop(0, `rgba(255, 75, 58, ${a.toFixed(3)})`);
        g.addColorStop(0.28, `rgba(255, 52, 40, ${(a * 0.65).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 52, 40, 0)');
      } else {
        g.addColorStop(0, `rgba(130, 228, 255, ${(a * 0.9).toFixed(3)})`);
        g.addColorStop(0.32, `rgba(90, 215, 255, ${(a * 0.45).toFixed(3)})`);
        g.addColorStop(1, 'rgba(90, 215, 255, 0)');
      }
      c.fillStyle = g;
      c.beginPath();
      c.arc(b.x, b.y, rad, 0, Math.PI * 2);
      c.fill();
    }

    c.restore();
  }

  // ── Lebendige Skyline-Fenster: einzeln zudecken, aufdecken, flackern, umfärben ──
  const smooth01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v));
  const lerpRgb = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const rgba = (c: Rgb, a: number) => `rgba(${c[0] | 0}, ${c[1] | 0}, ${c[2] | 0}, ${a.toFixed(3)})`;
  let lastWinT = 0;
  let nextWave = 0;

  function drawWindows(c: CanvasRenderingContext2D, t: number, night: number, plateKey: string) {
    const fx = smooth01((night - 0.3) / 0.4);
    if (windowKey !== plateKey) {
      windowKey = plateKey;
      windows = buildLivingWindows(plateKey, rnd);
    }
    const dt = Math.min(0.25, Math.max(0, t - lastWinT));
    lastWinT = t;
    if (fx <= 0.01 || !windows.length) return;

    // Welle: ein Fenster löst in der Nachbarschaft nacheinander Schaltvorgänge aus (Licht geht „durchs Haus")
    if (t >= nextWave) {
      nextWave = t + 12 + rnd() * 20;
      const o = windows[(rnd() * windows.length) | 0];
      const reach = 60 + rnd() * 60;
      for (const w of windows) {
        const d = Math.hypot(w.x - o.x, (w.y - o.y) * 0.8);
        if (d < reach) w.nextAt = Math.min(w.nextAt, t + d / 55 + rnd() * 0.3);
      }
    }

    c.save();
    for (const w of windows) {
      // Neuer Schaltzeitpunkt: Licht aus/an, ggf. neue Farbe oder Flacker-Schub
      if (t >= w.nextAt) {
        w.target = w.target ? 0 : 1;
        if (w.kind === 'tv') {
          w.nextAt = t + (w.target ? 18 + rnd() * 45 : 8 + rnd() * 30);
          w.tintTarget = w.target ? 1 : 0;
        } else {
          // lange an, kürzer aus – so bleibt die Skyline überwiegend hell
          w.nextAt = t + (w.target ? 15 + rnd() * 75 : 5 + rnd() * 25);
          if (w.target && rnd() < 0.4) {
            w.tintTarget = 1;
            w.colTarget = WINDOW_COLORS[(rnd() * WINDOW_COLORS.length) | 0];
          } else if (w.target && rnd() < 0.4) {
            w.tintTarget = 0;
          }
        }
        if (w.kind === 'flicker' && w.target) {
          w.burstFrom = t + 2 + rnd() * 15;
          w.burstTo = w.burstFrom + 0.7 + rnd() * 1.6;
        }
      }
      // Flacker-Schübe wiederholen sich auch bei dauerhaft brennendem Licht
      if (w.kind === 'flicker' && w.target && t > w.burstTo) {
        w.burstFrom = t + 8 + rnd() * 40;
        w.burstTo = w.burstFrom + 0.7 + rnd() * 1.6;
      }

      w.on += (w.target - w.on) * Math.min(1, dt * (w.target ? 2.4 : 1.6));
      w.tint += (w.tintTarget - w.tint) * Math.min(1, dt * 1.8);
      if (w.tint > 0.01) w.col = lerpRgb(w.col, w.colTarget, Math.min(1, dt * 2.2));

      let on = w.on;
      let col = w.col;
      if (w.kind === 'tv' && w.tint > 0.01) {
        // Fernsehlicht: weich wechselnde Blau-/Violett-Töne mit flackernder Helligkeit
        const k = (t * 0.35 + w.seed) % TV_COLORS.length;
        const i = Math.floor(k);
        col = lerpRgb(TV_COLORS[i], TV_COLORS[(i + 1) % TV_COLORS.length], smooth01(k - i));
        on *= 0.7 + 0.3 * Math.sin(t * 9 + w.seed * 3) * Math.sin(t * 2.3 + w.seed);
      } else if (w.kind === 'flicker' && t >= w.burstFrom && t <= w.burstTo) {
        // Kaputte Leuchtstoffröhre: schnelles unregelmäßiges An/Aus
        const n = Math.sin(Math.floor(t * 22) * 12.9898 + w.seed) * 43758.5453;
        on *= n - Math.floor(n) > 0.45 ? 1 : 0.05;
      }

      const coverA = Math.max(1 - on, w.tint) * fx;
      if (coverA < 0.02) continue;
      c.fillStyle = rgba(w.dark, Math.min(0.94, coverA * 0.94));
      c.fillRect(w.x - 1, w.y - 1, w.w + 2, w.h + 2);
      const glowA = w.tint * on * fx;
      if (glowA > 0.02) {
        c.fillStyle = rgba(col, 0.82 * glowA);
        c.fillRect(w.x, w.y, w.w, w.h);
      }
    }
    c.restore();
  }

  function drawCat(c: CanvasRenderingContext2D, night: number) {
    if (cat.mode === 'hidden' || !sprites?.catWalk || !sprites?.catStand || !sprites?.catSit) return;
    // Rechts sauber hinter dem Deutz-Mauerpfeiler (x ≈ 1556) ausblenden
    const deutzFade = cat.x > 1528 ? Math.max(0, Math.min(1, (1566 - cat.x) / 38)) : 1;
    if (deutzFade <= 0.01) return;

    const sc = catScaleAt(cat.x);
    // +7 px: Pfoten sitzen auf dem Handlauf statt knapp darüber zu schweben
    const y = railTopAt(Math.max(0, Math.min(1536, cat.x))) + 7 * sc;
    // Handlauf-Steigung an dieser Stelle (leicht ansteigend nach rechts)
    const yL = railTopAt(Math.max(0, cat.x - 16));
    const yR = railTopAt(Math.min(1536, cat.x + 16));
    const slope = Math.atan2(yR - yL, 32);

    const fw = 160;
    const fh = 120;
    const drawW = fw * 0.78 * sc;
    const drawH = fh * 0.78 * sc;
    // Pfoten-Bodenlinie im 160×120 Frame liegt bei y = 114 → exakt auf Handlauf setzen
    const footRatio = 114 / fh;

    c.save();
    c.globalAlpha = deutzFade;
    c.translate(cat.x, y);

    // 1. Weicher Kontaktschatten direkt auf dem Geländer-Handlauf
    c.save();
    c.rotate(slope);
    c.fillStyle = `rgba(4, 8, 12, ${(0.52 - 0.14 * (1 - night)).toFixed(3)})`;
    c.beginPath();
    c.ellipse(0, 1, (cat.mode === 'sit' ? 22 : 31) * sc, 3.4 * sc, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();

    // 2. Katze zeichnen (Sprites schauen nach RECHTS → bei dir=-1 horizontal spiegeln)
    c.save();
    // Beim Gehen leicht der sanften Handlauf-Neigung folgen (~3°), beim Sitzen aufrecht
    if (cat.mode === 'walk') c.rotate(slope * 0.75);
    if (cat.dir === -1) c.scale(-1, 1);

    let img: HTMLImageElement;
    let sx = 0;
    if (cat.mode === 'walk') {
      img = sprites.catWalk;
      sx = (Math.floor(cat.walkPhase) % 8) * fw;
    } else if (cat.mode === 'sit') {
      img = sprites.catSit;
      // Sanftes Ping-Pong-Schwanzwedeln über die 6 Sitz-Frames
      const cycle = Math.floor(cat.sitPhase) % 10;
      const idx = cycle < 6 ? cycle : 10 - cycle;
      sx = idx * fw;
    } else {
      img = sprites.catStand;
      sx = 0;
    }

    c.drawImage(img, sx, 0, fw, fh, -drawW * 0.5, -drawH * footRatio, drawW, drawH);
    c.restore();

    // 3. Warmes Streiflicht an den Geländerlampen (x≈200, x≈1055) und in der Nähe des DEUTZ-Leuchtschilds (x≈1480)
    if (night > 0.35) {
      const lampDist = Math.min(Math.abs(cat.x - 200), Math.abs(cat.x - 1055), Math.abs(cat.x - 1485));
      if (lampDist < 150) {
        const k = (1 - lampDist / 150) * night * 0.26;
        const g = c.createRadialGradient(0, -drawH * 0.25, 2, 0, -drawH * 0.25, 34 * sc);
        g.addColorStop(0, `rgba(255, 178, 78, ${k.toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 178, 78, 0)');
        c.globalCompositeOperation = 'lighter';
        c.fillStyle = g;
        c.beginPath();
        c.arc(0, -drawH * 0.25, 34 * sc, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.restore();
  }

  function drawGarlands(c: CanvasRenderingContext2D, t: number, level: number, night: number) {
    const strength = level * (0.35 + 0.65 * night);
    if (strength <= 0.02) return;
    c.save();
    // Zarte dunkle Schnur am Handlauf
    c.strokeStyle = `rgba(22, 18, 14, ${(0.35 * level).toFixed(3)})`;
    c.lineWidth = 1.2;
    c.beginPath();
    garlandPts.forEach((pt, i) => (i === 0 ? c.moveTo(pt.x, pt.y) : c.lineTo(pt.x, pt.y)));
    c.stroke();

    // Weiches, warmes Gold-Bokeh (keine harten weißen Pixel!)
    c.globalCompositeOperation = 'lighter';
    for (const pt of garlandPts) {
      const tw = 0.72 + 0.28 * Math.sin(t * 1.8 + pt.phase);
      const a = strength * tw * 0.55;
      const g = c.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, 9);
      g.addColorStop(0, `rgba(255, 226, 165, ${a.toFixed(3)})`);
      g.addColorStop(0.4, `rgba(255, 168, 72, ${(a * 0.45).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 150, 50, 0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(pt.x, pt.y, 9, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  return {
    setMask(img) {
      extractMasks(img);
    },
    setSprites(next) {
      sprites = next;
      if (next.gullFly && next.gullSit) gulls.setSprites(next.gullFly, next.gullSit);
    },
    clear() {
      if (ctx) ctx.clearRect(0, 0, curW, curH);
    },
    render(input) {
      if (!ctx || !sctx) return;
      ensureSize(input.width, input.height, input.dpr);
      const { s, ox, oy } = coverTransform(input.posX, input.posY);

      updateTraffic(input.dt);
      updateCat(input.dt, input.rain);
      updateSplashes(input.dt, input.rain);
      if (input.event.fireworks > 0 || fwList.length > 0) {
        updateFireworks(input.dt, input.event.fireworks, input.onFireworkFlash);
      }
      const wild: WildlifeEnv = {
        t: input.t,
        dt: input.dt,
        night: input.night,
        rain: input.rain,
        snow: input.snow,
        fog: input.fog,
        windX: input.windX,
        windStrength: input.windStrength,
        temperature: input.temperature,
        catX: cat.mode === 'hidden' ? null : cat.x,
      };
      gulls.update(wild);
      steam.update(wild);
      billboard.update(wild);

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, curW, curH);

      // ── Pass 1: Himmel (hinter Skyline & Dom geclippt via skyMask) ──
      const hasBat = input.batMode !== 'off' && input.night > 0.35;
      const hasSkyFx = Boolean(input.flights?.length) || fwList.length > 0 || hasBat;
      if (hasSkyFx) {
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.clearRect(0, 0, curW, curH);
        sctx.setTransform(s, 0, 0, s, ox, oy);
        if (hasBat) drawBatSignal(sctx, input);
        drawFlights(sctx, input);
        drawFireworksSky(sctx);
        applyMask(sctx, skyMask, ox, oy, s);
        ctx.drawImage(scratch, 0, 0);
      }

      // ── Pass 2a: Wasserspiegelungen (Feuerwerk + Brückenzug im Rhein via waterMask) ──
      if (fwList.length > 0 || (bridgeTrain.active && input.night >= 0.2) || (billboard.active() && input.night >= 0.2)) {
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.clearRect(0, 0, curW, curH);
        sctx.setTransform(s, 0, 0, s, ox, oy);
        billboard.drawWater(sctx, wild);
        drawFireworksWater(sctx, input.t);
        drawBridgeTrainWater(sctx, input.night, input.t);
        applyMask(sctx, waterMask, ox, oy, s);
        ctx.drawImage(scratch, 0, 0);
      }

      // ── Pass 2b: Mittelgrund hinter Geländer & Deutz-Haus (via notFgMask) ──
      const hasMidFx =
        monorail.active ||
        bridgeTrain.active ||
        boat.active ||
        input.rain > 0.01 ||
        input.snow > 0.01 ||
        input.event.confetti > 0.01 ||
        billboard.active() ||
        gulls.hasMid() ||
        steam.hasMid() ||
        splashes.some((p) => p.onWater);

      if (hasMidFx) {
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.clearRect(0, 0, curW, curH);
        sctx.setTransform(s, 0, 0, s, ox, oy);
        billboard.drawMid(sctx, wild);
        steam.drawMid(sctx, wild);
        drawMonorail(sctx, input.night);
        drawBridgeTrain(sctx, input.night);
        drawRhineBoat(sctx, input.night, input.t);
        gulls.drawMid(sctx, wild);
        if (input.rain > 0.01) {
          drawSplashes(sctx, true);
          updateAndDrawRain(sctx, input.dt, input.rain, input.windX, input.windStrength, false);
        }
        if (input.snow > 0.01) {
          updateAndDrawSnow(sctx, input.dt, input.t, input.snow, input.windX, input.windStrength, false);
        }
        if (input.event.confetti > 0.01) {
          updateAndDrawConfetti(sctx, input.dt, input.event.confetti, input.windX, false);
        }
        applyMidFog(sctx, input.fog, input.night);
        applyMask(sctx, notFgMask, ox, oy, s);
        ctx.drawImage(scratch, 0, 0);
      }

      // ── Pass 3: Vordergrund (Dachbaken, Fenster, Katze auf Geländer, naher Niederschlag, Events) ──
      ctx.setTransform(s, 0, 0, s, ox, oy);
      drawBeaconsAndWindows(ctx, input.t, input.night, input.plateKey ?? '');
      drawGarlands(ctx, input.t, input.event.garlands, input.night);
      steam.drawNear(ctx, wild);
      drawCat(ctx, input.night);
      gulls.drawNear(ctx, wild);
      if (input.rain > 0.01) {
        drawSplashes(ctx, false);
        updateAndDrawRain(ctx, input.dt, input.rain, input.windX, input.windStrength, true);
      }
      if (input.snow > 0.01) {
        updateAndDrawSnow(ctx, input.dt, input.t, input.snow, input.windX, input.windStrength, true);
      }
      if (input.event.confetti > 0.01) {
        updateAndDrawConfetti(ctx, input.dt, input.event.confetti, input.windX, true);
      }
    },
  };
}
