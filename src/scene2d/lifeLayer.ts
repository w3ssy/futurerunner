import type { Flight } from '../../shared/types';
import type { EventState } from '../world/calendar';
import { META, railTopAt } from './assets';

/**
 * Lebendige 2D-Effekt- und Stadtleben-Ebene mit echter Zonen-Verdeckung über mask.webp:
 *  - Pass 1 (Himmel, hinter Dom & Skyline): echte OpenSky-Flugzeuge + Feuerwerk
 *  - Pass 2 (Mittelgrund, hinter Geländer & Deutz-Haus): Hochbahn-Zug, Brückenzug,
 *    Rheinschiff + Wasserspiegelung, ferner Regen/Schnee, Wasserspritzer
 *  - Pass 3 (Vordergrund): Dachbaken, lebendige Skyline-Fenster, naher Regen/Schnee,
 *    Promenaden-Spritzer, Karneval-Konfetti, warmes Weihnachts-Geländerlicht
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
  /** Wind: seitliche Komponente (-1..+1) und Stärke (0..1) */
  windX: number;
  windStrength: number;
  flights: Flight[] | null;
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

interface LivingWindow {
  x: number;
  y: number;
  w: number;
  h: number;
  phase: number;
  period: number;
  warm: boolean;
}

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

/** Samplen entlang des Hochbahn-Splines (u ∈ [0, 1], 0 = rechts hinter Deutz, 1 = Kurve links). */
function sampleMonorail(u: number): { x: number; y: number; scale: number; angle: number } {
  const pts = META.monorail;
  const maxIdx = pts.length - 1;
  const clamped = Math.max(0, Math.min(1, u));
  const f = clamped * maxIdx;
  const i = Math.min(maxIdx - 1, Math.floor(f));
  const t = f - i;
  const p0 = pts[Math.max(0, i - 1)];
  const p1 = pts[i];
  const p2 = pts[Math.min(maxIdx, i + 1)];
  const p3 = pts[Math.min(maxIdx, i + 2)];
  const cr = (a: number, b: number, c: number, d: number) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  const x = cr(p0[0], p1[0], p2[0], p3[0]);
  const y = cr(p0[1], p1[1], p2[1], p3[1]);
  const scale = p1[2] + (p2[2] - p1[2]) * t;
  const eps = 0.01;
  const u2 = Math.min(1, clamped + eps);
  const f2 = u2 * maxIdx;
  const j = Math.min(maxIdx - 1, Math.floor(f2));
  const t2 = f2 - j;
  const q1 = pts[j];
  const q2 = pts[Math.min(maxIdx, j + 1)];
  const dx = q1[0] + (q2[0] - q1[0]) * t2 - (p1[0] + (p2[0] - p1[0]) * t);
  const dy = q1[1] + (q2[1] - q1[1]) * t2 - (p1[1] + (p2[1] - p1[1]) * t);
  return { x, y, scale, angle: Math.atan2(dy, dx) };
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
  ];
  return spots.map(([b, km, alt, tr, v], i) => {
    const bearing = ((GEO.heading + b) * Math.PI) / 180;
    const lat = GEO.lat + (Math.cos(bearing) * km * 1000) / M_LAT;
    const lon = GEO.lon + (Math.sin(bearing) * km * 1000) / (111_320 * Math.cos((GEO.lat * Math.PI) / 180));
    return { id: `demo2d${i}`, callsign: `DEMO${i}`, lat, lon, altM: alt, speedMs: v, trackDeg: (GEO.heading + tr) % 360, verticalMs: 0, at };
  });
}

/** Dezente Skyline-Fenster, die abends/nachts ganz ruhig aufleuchten oder erlöschen. */
function buildLivingWindows(): LivingWindow[] {
  const rnd = makeSeeded(9021);
  // Handverlesene Hochhaus-Fassaden-Rechtecke in 1920×1072 (nur auf Gebäuden, nie im Himmel)
  const towers: [number, number, number, number][] = [
    [406, 485, 58, 95],   // links-mitte Büroblock
    [495, 420, 42, 145],  // linker Turm 1
    [544, 435, 38, 120],  // linker Turm 2
    [612, 345, 52, 195],  // hoher linker Hauptturm
    [820, 460, 40, 90],   // Mittel-Skyline
    [955, 385, 34, 120],  // blau-gekrönter Turm links vom Dom
    [1305, 225, 46, 140], // hoher Turm rechts vom Dom
    [1505, 165, 58, 155], // höchster Turm rechts
  ];
  const out: LivingWindow[] = [];
  for (const [tx, ty, tw, th] of towers) {
    for (let k = 0; k < 4; k++) {
      out.push({
        x: tx + 6 + rnd() * (tw - 12),
        y: ty + 8 + rnd() * (th - 16),
        w: 3.5 + rnd() * 2.5,
        h: 2.2 + rnd() * 1.8,
        phase: rnd() * 100,
        period: 16 + rnd() * 28,
        warm: rnd() > 0.25,
      });
    }
  }
  return out;
}

export interface SceneSprites {
  monorail: HTMLImageElement;
  bridgeTrain: HTMLImageElement;
  rhineBoat: HTMLImageElement;
  airplane: HTMLImageElement;
  bridgeLattice: HTMLImageElement;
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
  bridgeScratch.height = 56;
  const bctx = bridgeScratch.getContext('2d');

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

  // Feuerwerk
  let fwList: FwParticle[] = [];
  let fwDebt = 0;

  // Flüge-Sichtbarkeit
  const seenFlights = new Map<string, number>();

  // Fenster & Lichter
  const windows = buildLivingWindows();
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

  function applyMask(target: CanvasRenderingContext2D, mask: HTMLCanvasElement | null, ox: number, oy: number, s: number) {
    if (!mask) return;
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalCompositeOperation = 'destination-in';
    target.drawImage(mask, ox, oy, W * s, H * s);
    target.restore();
  }

  // ── Updates ────────────────────────────────────────────────────────────────

  function updateTraffic(dt: number) {
    // 1. Hochbahn-Zug
    if (!monorail.active) {
      monorail.cooldown -= dt;
      if (monorail.cooldown <= 0) {
        monorail.active = true;
        monorail.dir = Math.random() < 0.55 ? 1 : -1;
        monorail.u = monorail.dir === 1 ? -0.02 : 1.02;
        monorail.speed = 0.075 + Math.random() * 0.022;
      }
    } else {
      monorail.u += monorail.dir * monorail.speed * dt;
      if ((monorail.dir === 1 && monorail.u > 1.42) || (monorail.dir === -1 && monorail.u < -0.42)) {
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

      // Fotorealistisches Flugzeug-Sprite (airplane.webp schaut nach LINKS; nachts dezent, tagsüber klar)
      if (sprites?.airplane) {
        const img = sprites.airplane;
        const drawW = Math.max(14, p.size * 3.2);
        const drawH = drawW * (img.naturalHeight / img.naturalWidth);
        const bodyA = vis * (0.34 + 0.56 * (1 - night));
        c.save();
        c.globalAlpha = bodyA;
        c.translate(p.x, p.y);
        if (goingRight) {
          c.rotate(pitch);
          c.scale(-1, 1);
        } else {
          c.rotate(-pitch);
        }
        c.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
        c.restore();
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
    // monorail.webp schaut nach LINKS (Spitze links). Bei dir=1 fährt der Zug von u=0 (rechts) nach u=1 (links) → natürlich.
    // Bei dir=-1 (links → rechts) spiegeln wir die Scheiben entlang x.
    const slices = 18;
    const totalU = 0.36; // Zuglänge entlang des Splines
    const baseH = 29;    // Höhe bei scale=1 (proportional zu Trasse & Pfeilern)
    const sliceW = iw / slices;

    c.save();
    for (let k = 0; k < slices; k++) {
      // k=0 ist die Zugspitze (vorn in Fahrtrichtung)
      const frac = k / slices;
      const cu = monorail.u - monorail.dir * frac * totalU;
      if (cu < -0.02 || cu > 1.0) continue;
      const p = sampleMonorail(cu);
      // Sanft ausblenden, sobald das Segment um die ferne Linkskurve verschwindet
      const fade = Math.min(1, Math.max(0, (1.0 - cu) * 5.2));
      if (fade <= 0.02) continue;

      const dh = baseH * p.scale;
      const dw = (dh * (iw / ih)) / slices;
      // Quelle im Sprite: k=0 → Nase links (sx=0)
      const sx = k * sliceW;

      c.save();
      c.globalAlpha = fade;
      c.translate(p.x, p.y);
      c.rotate(p.angle);
      // Wenn der Zug nach links fährt (dir=1), zeigt p.angle nach links (~160°) → um 180° drehen, damit Oberseite oben bleibt!
      if (monorail.dir === 1) {
        c.rotate(Math.PI);
      } else {
        // Zug fährt nach rechts (u sinkt): Nase muss nach rechts zeigen → horizontal spiegeln
        c.rotate(Math.PI);
        c.scale(-1, 1);
      }
      // 1.5px Überlappung gegen feine Haarlinien zwischen Kurven-Scheiben; Unterkante sitzt exakt auf y=0 (Trassenoberkante)
      c.drawImage(img, sx, 0, sliceW, ih, -dw * 0.58, -dh * 0.94, dw * 1.16, dh);

      // Dezenter Scheinwerferkegel an der Zugspitze bei Nacht/Dämmerung
      if (k === 0 && night > 0.25) {
        const cone = c.createLinearGradient(-dw * 0.5, -dh * 0.35, -dw * 0.5 - 64 * p.scale, -dh * 0.2);
        cone.addColorStop(0, `rgba(255, 240, 200, ${(0.34 * night).toFixed(3)})`);
        cone.addColorStop(1, 'rgba(255, 240, 200, 0)');
        c.fillStyle = cone;
        c.beginPath();
        c.moveTo(-dw * 0.4, -dh * 0.42);
        c.lineTo(-dw * 0.4 - 64 * p.scale, -dh * 0.85);
        c.lineTo(-dw * 0.4 - 64 * p.scale, dh * 0.2);
        c.lineTo(-dw * 0.4, -dh * 0.15);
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
    const trainW = bridgeTrain.length;
    const trainH = trainW * (img.naturalHeight / img.naturalWidth);
    const cx = x0 + bridgeTrain.u * span;
    const cy = y0 + ((y1 - y0) * (cx - x0)) / span;
    const slope = Math.atan2(y1 - y0, span);

    // 1. Auf das 920×56-Brücken-Offscreen-Canvas (ab x=700, y=568) zeichnen …
    const bx0 = 700;
    const by0 = 568;
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, 920, 56);
    bctx.save();
    // Clip exakt auf die sichtbare Brückenspanne
    bctx.beginPath();
    bctx.rect(x0 - bx0, 0, span, 56);
    bctx.clip();

    bctx.translate(cx - bx0, cy - by0);
    bctx.rotate(slope);
    // bridge-train.webp schaut nach LINKS; bei dir=1 (links → rechts) spiegeln
    if (bridgeTrain.dir === 1) bctx.scale(-1, 1);
    bctx.globalAlpha = 0.82 + 0.16 * night;
    bctx.drawImage(img, -trainW * 0.5, -trainH * 0.96, trainW, trainH);
    bctx.restore();

    // 2. … und das echte Stahlfachwerk der Hohenzollernbrücke nur über den Zug legen (source-atop)!
    if (sprites.bridgeLattice) {
      bctx.save();
      bctx.globalCompositeOperation = 'source-atop';
      bctx.globalAlpha = 0.72 + 0.18 * (1 - night);
      bctx.drawImage(sprites.bridgeLattice, 0, 0);
      bctx.restore();
    }

    c.drawImage(bridgeScratch, bx0, by0);
  }

  function drawBridgeTrainWater(c: CanvasRenderingContext2D, night: number, t: number) {
    if (!bridgeTrain.active || night < 0.2) return;
    const { x0, x1 } = META.bridge;
    const span = x1 - x0;
    const cx = x0 + bridgeTrain.u * span;
    const half = bridgeTrain.length * 0.45;
    if (cx + half < x0 || cx - half > x1) return;
    const aX = Math.max(x0, cx - half);
    const bX = Math.min(x1, cx + half);
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 6; i++) {
      const wy = META.waterTop + 8 + i * 7;
      const wob = Math.sin(t * 2.6 + i * 1.3) * 4;
      const a = 0.12 * night * (1 - i / 6);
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

  function drawBeaconsAndWindows(c: CanvasRenderingContext2D, t: number, night: number) {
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

    // Lebendige Skyline-Fenster (nur bei Dämmerung/Nacht)
    if (night > 0.3) {
      for (const win of windows) {
        const wave = Math.sin(((t + win.phase) / win.period) * Math.PI * 2);
        const lit = Math.max(0, (wave - 0.2) / 0.8);
        if (lit <= 0.02) continue;
        const a = lit * 0.55 * night;
        c.fillStyle = win.warm ? `rgba(255, 206, 128, ${a.toFixed(3)})` : `rgba(185, 224, 255, ${(a * 0.75).toFixed(3)})`;
        c.fillRect(win.x, win.y, win.w, win.h);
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
    },
    clear() {
      if (ctx) ctx.clearRect(0, 0, curW, curH);
    },
    render(input) {
      if (!ctx || !sctx) return;
      ensureSize(input.width, input.height, input.dpr);
      const { s, ox, oy } = coverTransform(input.posX, input.posY);

      updateTraffic(input.dt);
      updateSplashes(input.dt, input.rain);
      if (input.event.fireworks > 0 || fwList.length > 0) {
        updateFireworks(input.dt, input.event.fireworks, input.onFireworkFlash);
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, curW, curH);

      // ── Pass 1: Himmel (hinter Skyline & Dom geclippt via skyMask) ──
      const hasSkyFx = Boolean(input.flights?.length) || fwList.length > 0;
      if (hasSkyFx) {
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.clearRect(0, 0, curW, curH);
        sctx.setTransform(s, 0, 0, s, ox, oy);
        drawFlights(sctx, input);
        drawFireworksSky(sctx);
        applyMask(sctx, skyMask, ox, oy, s);
        ctx.drawImage(scratch, 0, 0);
      }

      // ── Pass 2a: Wasserspiegelungen (Feuerwerk + Brückenzug im Rhein via waterMask) ──
      if (fwList.length > 0 || (bridgeTrain.active && input.night >= 0.2)) {
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.clearRect(0, 0, curW, curH);
        sctx.setTransform(s, 0, 0, s, ox, oy);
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
        splashes.some((p) => p.onWater);

      if (hasMidFx) {
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.clearRect(0, 0, curW, curH);
        sctx.setTransform(s, 0, 0, s, ox, oy);
        drawMonorail(sctx, input.night);
        drawBridgeTrain(sctx, input.night);
        drawRhineBoat(sctx, input.night, input.t);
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
        applyMask(sctx, notFgMask, ox, oy, s);
        ctx.drawImage(scratch, 0, 0);
      }

      // ── Pass 3: Vordergrund (Dachbaken, Fenster, naher Niederschlag, Promenaden-Spritzer, Events) ──
      ctx.setTransform(s, 0, 0, s, ox, oy);
      drawBeaconsAndWindows(ctx, input.t, input.night);
      drawGarlands(ctx, input.t, input.event.garlands, input.night);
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
