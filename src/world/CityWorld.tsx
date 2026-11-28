import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { CityScene, type SnowState } from '../components/CityScene';
import { FLASH, PAUSE, type LightningLevel } from '../components/lightning';
import { introSteps, sceneOverride, timeOfDay, type SceneTime, type SceneWeather } from '../scene';
import { buildGrid, projectionOf } from './sceneMaterial';
import { colorTexture, createPlateMaterial, dataTexture, type PlateShared } from './plateMaterial';
import { Lights, Rain, Snow, Splashes, type SceneGeo } from './Effects';
import type { ScenePack } from './pack';
import { Flights, demoFlights, type FlightsInput } from './Flights';
import { Confetti, Fireworks, Garlands } from './Events';
import { eventAt, type EventState } from './calendar';
import type { FlightsPayload } from '../../shared/types';
import { deutz } from './packs/deutz';

/**
 * Die Szene als echte 3D-Welt aus fertigen, deckungsgleichen Bildebenen (scripts/build-scene3d.py):
 * Himmel, Skyline mit Rhein, Brücke, Deutz, Promenade, Überhang, Raumschiff – jede mit eigener
 * Tiefe. Hinter jeder Ebene liegt die vollständig gemalte Ebene dahinter, deshalb entstehen bei
 * Kamerabewegung keine Lücken. Das Motiv kommt aus einem Szenenpaket (pack.ts). Die Kamera schwebt sanft,
 * beim Laden fährt sie durch den Zeitraffer. Regen, Schnee, Spritzer und Lichter sind
 * echte 3D-Objekte und werden von Geländer, Brücke und Gebäuden verdeckt.
 * Bis Bild und Tiefe geladen sind, liegt die 2D-Szene darunter – in Ruhe sind beide
 * pixelgleich, der Wechsel ist unsichtbar.
 */

export interface CityWorldProps {
  time: SceneTime;
  weather: SceneWeather;
  snow: SnowState;
  rain: number;
  lightning: LightningLevel;
  flow: number;
  rhineLevelCm: number | null;
  /** Echte Flugzeuge über Köln (optional). */
  flights?: FlightsPayload | null;
  /** Wird aufgerufen, wenn der Rechner die Welt nicht flüssig schafft. */
  onPoorPerformance?: () => void;
}

const FPS = 30;
const MIN_FPS = 14;
const PERF_WINDOW_S = 12;
const FADE_MS = 2500;
const INTRO_STEP_MS = 1700;
const INTRO_FADE_MS = 1500;
/** Das Intro läuft einmal pro Seitenaufruf. */
let introPlayed = false;
/** Neon und Lichter je Tageszeit (wie scene.css). */
const TIME_OPACITY: Record<SceneTime, number> = { tag: 0.3, morgen: 0.75, abend: 0.75, nacht: 1 };

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Aktiver Hintergrund. */
const PACK: ScenePack = deutz;

export default function CityWorld(props: CityWorldProps) {
  const pack = PACK;
  const forced = sceneOverride();
  const liveTime = forced?.time ?? props.time ?? timeOfDay(Date.now(), null, null);
  const liveWeather = forced?.weather ?? props.weather;
  const liveKey = `${liveTime}-${liveWeather}`;

  // Zeitraffer beim Laden – wie die 2D-Szene, aber als Kamerafahrt
  const [intro] = useState<string[] | null>(() => (introPlayed || forced || reducedMotion() ? null : introSteps(liveTime, liveWeather)));
  const [ready, setReady] = useState(false);
  // Anlass (Weihnachtsmarkt, Silvester, Karneval, Kölner Lichter) – jede halbe Minute neu bestimmen
  const [cityEvent, setCityEvent] = useState<EventState>(() => eventAt(Date.now()));
  useEffect(() => {
    const timer = window.setInterval(() => setCityEvent(eventAt(Date.now())), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const [introIndex, setIntroIndex] = useState(0);
  const introRunning = intro !== null && introIndex <= intro.length;
  const target = intro && introIndex < intro.length && ready ? intro[introIndex] : liveKey;
  const [sceneTime, sceneWeather] = target.split('-') as [SceneTime, SceneWeather];
  const fadeMs = introRunning ? INTRO_FADE_MS : FADE_MS;

  useEffect(() => {
    if (!intro || !ready || introIndex > intro.length) return;
    introPlayed = true;
    const timer = window.setTimeout(() => setIntroIndex((i) => i + 1), introIndex === 0 ? 400 : INTRO_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [intro, ready, introIndex]);

  const raining = sceneWeather === 'regen';
  const fx = {
    target,
    fadeMs,
    sceneTime,
    rain: raining ? props.rain : 0,
    lightning: raining ? props.lightning : ('off' as LightningLevel),
    snow: props.snow === 'now' ? 1 : 0,
    flow: props.flow,
    introSteps: intro?.length ?? 0,
    preload: intro ?? [],
    weather: sceneWeather,
    flights: props.flights ?? null,
    event: cityEvent,
  };

  return (
    <div className="city city--world" data-snow={props.snow} data-time={sceneTime} data-weather={sceneWeather} aria-hidden="true">
      {/* Platzhalter bis zum ersten 3D-Bild: identischer Bildausschnitt, ohne eigenes Intro */}
      {!ready && (
        <CityScene time={liveTime} weather={liveWeather} snow={props.snow} rain={props.rain} lightning={props.lightning} flow={props.flow} intro={false} />
      )}
      <div className="city-frame city-world-frame" data-ready={ready}>
        <Canvas
          className="city-world"
          frameloop="demand"
          flat
          linear
          dpr={[1, 1.25]}
          gl={{ antialias: false, powerPreference: 'default', alpha: false }}
          camera={{ fov: pack.camera.vfov, near: 0.4, far: 3000, position: [0, 0, 0] }}
        >
          <World pack={pack} fx={fx} onReady={() => setReady(true)} onPoorPerformance={props.onPoorPerformance} />
        </Canvas>
      </div>
      <div className="city-frost" />
    </div>
  );
}

interface Fx {
  target: string;
  fadeMs: number;
  sceneTime: SceneTime;
  rain: number;
  lightning: LightningLevel;
  snow: number;
  flow: number;
  introSteps: number;
  preload: string[];
  weather: SceneWeather;
  flights: FlightsPayload | null;
  event: EventState;
}

function World({ pack, fx, onReady, onPoorPerformance }: { pack: ScenePack; fx: Fx; onReady: () => void; onPoorPerformance?: () => void }) {
  const { gl, camera, invalidate, size } = useThree();
  const proj = useMemo(() => projectionOf(pack), [pack]);
  const plates = pack.plates;
  const [assets, setAssets] = useState<{ geo: SceneGeo; alpha: THREE.Texture[]; depth: THREE.Texture[] } | null>(null);
  const textures = useRef(new Map<string, Promise<THREE.Texture[]>>());
  const pxScale = useMemo(() => ({ value: 1 }), []);
  const lightOpacity = useMemo(() => ({ value: 1 }), []);
  const rainLevel = useMemo(() => ({ value: 0 }), []);
  const nightLevel = useMemo(() => ({ value: 1 }), []);
  const contrailLevel = useMemo(() => ({ value: 0 }), []);
  const garlandLevel = useMemo(() => ({ value: 0 }), []);
  const confettiLevel = useMemo(() => ({ value: 0 }), []);
  const fireworksRate = useMemo(() => ({ value: 0 }), []);
  const flightsInput = useMemo<{ value: FlightsInput | null }>(() => ({ value: null }), []);
  const shared = useMemo<PlateShared>(
    () => ({
      water: new THREE.Vector3(pack.water?.top ?? 1e5, pack.water?.bottom ?? 1e5 + 1, 0),
      neon: { value: pack.neon ? 1 : 0 },
      flicker: { value: 0 },
      flash: { value: 0 },
      flashSpot: new THREE.Vector4(70, 12, 18, 18),
    }),
    [pack],
  );

  // Flugdaten: echte vom Server, in der Entwicklung mit ?flights=demo ausgedachte
  const demo = import.meta.env.DEV && new URLSearchParams(location.search).get('flights') === 'demo';
  useEffect(() => {
    if (demo) return;
    flightsInput.value = fx.flights ? { flights: fx.flights.flights, receivedAt: Date.now() } : null;
  }, [fx.flights, demo, flightsInput]);
  const snowLevel = useMemo(() => ({ value: 0 }), []);

  // ── Laden: Alpha und Tiefe je Ebene, daraus die Fläche für Effekte ─────────
  const assetsRef = useRef(assets);
  assetsRef.current = assets;
  useEffect(() => {
    let cancelled = false;
    const layers = plates.manifest.layers;
    Promise.all([
      Promise.all(layers.map((l) => loadImage(plates.files[l.alpha]))),
      Promise.all(layers.map((l) => loadImage(plates.files[l.depth]))),
    ]).then(([alphaImgs, depthImgs]) => {
      if (cancelled) return;
      const { width: w, height: h } = pack;
      // Effekte sitzen auf der vordersten Ebene je Pixel (deren Tiefenfläche)
      const read = (img: HTMLImageElement, cw: number, ch: number) => {
        const c = document.createElement('canvas');
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0, cw, ch);
        return ctx.getImageData(0, 0, cw, ch).data;
      };
      const hw = depthImgs[0].naturalWidth, hh = depthImgs[0].naturalHeight;
      const surface = new Float32Array(w * h);
      const layerData: Uint8ClampedArray[] = [];
      layers.forEach((_, l) => {
        const dp = read(depthImgs[l], hw, hh);
        layerData[l] = dp;
        if (l === 0) return;
        const al = read(alphaImgs[l], w, h);
        for (let y = 0; y < h; y++) {
          const dy = Math.min(hh - 1, (y * hh) / h) | 0;
          for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if (al[i * 4] < 128) continue;
            const j = (dy * hw + Math.min(hw - 1, ((x * hw) / w) | 0)) * 4;
            surface[i] = (dp[j] * 256 + dp[j + 1]) / 65535;
          }
        }
      });
      const alpha = alphaImgs.map((i) => dataTexture(i, false));
      const depth = depthImgs.map((i) => dataTexture(i, true));
      [...alpha, ...depth].forEach((t) => gl.initTexture(t));
      const layerDisp = (l: number, x: number, y: number) => {
        const dp = layerData[l];
        if (!dp) return 0;
        const xi = Math.min(hw - 1, Math.max(0, Math.round((x * hw) / w)));
        const yi = Math.min(hh - 1, Math.max(0, Math.round((y * hh) / h)));
        const j = (yi * hw + xi) * 4;
        return (dp[j] * 256 + dp[j + 1]) / 65535;
      };
      setAssets({ geo: { pack, proj, disp: surface, layerDisp }, alpha, depth });
    });
    return () => {
      cancelled = true;
    };
  }, [pack, proj, plates, gl]);

  const materials = useMemo(() => {
    if (!assets) return [];
    return plates.manifest.layers.map((l) =>
      createPlateMaterial(proj, shared, { alpha: assets.alpha[l.id], depth: assets.depth[l.id] }, {
        layer: l.id,
        sky: l.id === 0,
        water: l.id === plates.waterLayer,
        neon: l.id === plates.neonLayer && pack.neon ? pack.neon.rect : null,
        glow: l.id === plates.neonLayer && pack.neon ? pack.neon.glow : null,
      }),
    );
  }, [assets, plates, proj, shared, pack]);
  // Ebenen sind glatte Flächen: ein grobes Gitter genügt, die Kanten kommen pixelgenau aus der Maske
  const grid = useMemo(() => buildGrid(418, 256, 0.06), []);

  /** Farbbilder aller Ebenen für eine Szene (<tageszeit>-<wetter>). */
  const textureFor = (key: string) => {
    const [time, weather] = key.split('-') as [SceneTime, SceneWeather];
    const look = plates.look(time, weather);
    const variant = plates.manifest.variants[look.variant] ? look.variant : Object.keys(plates.manifest.variants)[0];
    const id = `${variant}|${look.sky ?? ''}`;
    let p = textures.current.get(id);
    if (!p) {
      const files = [...plates.manifest.variants[variant]];
      if (look.sky && plates.files[look.sky]) files[0] = look.sky;
      p = Promise.all(files.map((f) => loadImage(plates.files[f]))).then((imgs) =>
        imgs.map((img) => {
          const t = colorTexture(img);
          gl.initTexture(t);
          return t;
        }),
      );
      textures.current.set(id, p);
    }
    return p;
  };

  // ── Szenenwechsel: Überblendung A → B ──────────────────────────────────────
  const fade = useRef<{ key: string | null; start: number; ms: number; pending: string | null }>({
    key: null,
    start: 0,
    ms: 0,
    pending: null,
  });
  const fading = useRef(false);
  useEffect(() => {
    if (!materials.length) return;
    let cancelled = false;
    const f = fade.current;
    f.pending = fx.target;
    textureFor(fx.target).then((tex) => {
      if (cancelled || f.pending !== fx.target) return;
      if (!materials[0].uniforms.uColA.value) {
        materials.forEach((m, l) => (m.uniforms.uColA.value = tex[l]));
        f.key = fx.target;
        onReady();
        return;
      }
      if (f.key === fx.target) return;
      // laufende Blende abschließen, dann neue starten
      materials.forEach((m, l) => {
        if (fading.current && m.uniforms.uColB.value) m.uniforms.uColA.value = m.uniforms.uColB.value;
        m.uniforms.uColB.value = tex[l];
        m.uniforms.uMix.value = 0;
      });
      fading.current = true;
      f.key = fx.target;
      f.ms = reducedMotion() ? 0 : fx.fadeMs;
      f.start = performance.now();
    });
    return () => {
      cancelled = true;
    };
    // textureFor hängt nur an stabilen Werten
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fx.target, materials]);

  // ── Blitz ────────────────────────────────────────────────────────────────
  const flash = useRef({ start: -1, dur: 1, shape: 0 });
  useEffect(() => {
    const spots = pack.lightning ?? [];
    if (fx.lightning === 'off' || !spots.length) return;
    let timer = 0;
    let lastSpot = -1;
    const level = fx.lightning;
    const schedule = (first = false) => {
      const [min, max] = PAUSE[level];
      const wait = (first ? min * 0.5 : min) + Math.random() * (max - min);
      timer = window.setTimeout(strike, wait * 1000);
    };
    const strike = () => {
      if (!document.hidden && !reducedMotion()) {
        let i = Math.floor(Math.random() * spots.length);
        if (i === lastSpot) i = (i + 1) % spots.length;
        lastSpot = i;
        const s = spots[i];
        shared.flashSpot.set(s.x + (Math.random() - 0.5) * 4, s.y + (Math.random() - 0.5) * 4, s.w, s.h);
        flash.current = { start: performance.now(), dur: 900 + Math.random() * 700, shape: Math.floor(Math.random() * FLASH.length) };
      }
      schedule();
    };
    schedule(true);
    return () => {
      window.clearTimeout(timer);
      shared.flash.value = 0;
      flash.current.start = -1;
    };
  }, [fx.lightning, shared, pack]);

  /** Feuerwerk erhellt kurz die Wolken (weiches Wetterleuchten an der Explosionsstelle). */
  const fireworkFlash = (x: number, y: number) => {
    if (flash.current.start >= 0) return;
    shared.flashSpot.set(x, y, 16, 16);
    flash.current = { start: performance.now(), dur: 900, shape: FLASH.length - 1 };
  };

  // ── Takt und Leistungswächter ─────────────────────────────────────────────
  useEffect(() => {
    let timer = 0;
    const start = () => {
      window.clearInterval(timer);
      perf.current.reset = true;
      if (!document.hidden) timer = window.setInterval(() => invalidate(), 1000 / FPS);
    };
    start();
    document.addEventListener('visibilitychange', start);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', start);
    };
  }, [invalidate]);
  const perf = useRef({ frames: 0, since: 0, reset: true });

  // ── Kamera: Bildausschnitt wie object-fit: cover, Schweben, Intro-Fahrt ──────
  const frameEl = useRef<HTMLElement | null>(null);
  const motion = useRef({ introStart: -1, introEnd: -1, driftFrom: 0 });
  const smooth = useRef({ timeOpacity: TIME_OPACITY[fx.sceneTime], flow: 1, waterTime: 0 });
  const fxRef = useRef(fx);
  fxRef.current = fx;

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    const dt = Math.min(delta, 0.1);
    const cur = fxRef.current;

    // Leistung
    const p = perf.current;
    if (p.reset) {
      p.reset = false;
      p.frames = 0;
      p.since = t;
    } else if (t > 6) {
      p.frames++;
      if (t - p.since > PERF_WINDOW_S) {
        if (p.frames / (t - p.since) < MIN_FPS) onPoorPerformance?.();
        p.frames = 0;
        p.since = t;
      }
    }

    // Bildausschnitt
    const cam = camera as THREE.PerspectiveCamera;
    const w = size.width;
    const h = size.height;
    frameEl.current ??= gl.domElement.closest('.city-frame');
    const cs = frameEl.current ? getComputedStyle(frameEl.current) : null;
    const posX = parseFloat(cs?.getPropertyValue('--pos-x') || '0.94');
    const posY = parseFloat(cs?.getPropertyValue('--pos-y') || '0.5');
    const scale = Math.max(w / pack.width, h / pack.height) * (pack.camera.overscan ?? 1);
    const fullW = pack.width * scale;
    const fullH = pack.height * scale;
    cam.fov = pack.camera.vfov;
    cam.aspect = pack.width / pack.height;
    cam.setViewOffset(fullW, fullH, (fullW - w) * posX, (fullH - h) * posY, w, h);
    pxScale.value = scale * gl.getPixelRatio();

    // Kamerabewegung
    const m = motion.current;
    let ox = 0, oy = 0, oz = 0;
    if (!reducedMotion()) {
      if (cur.introSteps && m.introStart < 0 && materials[0]?.uniforms.uColA.value) {
        m.introStart = t;
        m.introEnd = t + (cur.introSteps * INTRO_STEP_MS + INTRO_FADE_MS + 400) / 1000;
      }
      if (m.introStart >= 0 && t < m.introEnd) {
        const k = (t - m.introStart) / (m.introEnd - m.introStart);
        const b = Math.sin(k * Math.PI);
        const e = b * b * (3 - 2 * b);
        ox = 0.12 * e;
        oy = 0.035 * e;
        oz = -0.24 * e;
        m.driftFrom = m.introEnd;
      } else {
        const td = t - m.driftFrom;
        const ramp = Math.min(1, td / 8) * pack.camera.drift;
        ox = ramp * (0.1 * Math.sin((td * 2 * Math.PI) / 47) + 0.035 * Math.sin((td * 2 * Math.PI) / 19));
        oy = ramp * 0.03 * Math.sin((td * 2 * Math.PI) / 31);
        oz = ramp * 0.12 * Math.sin((td * 2 * Math.PI) / 53);
      }
    }
    // Nur Entwicklung: ?cam=x,y,z hält die Kamera an einer festen Stelle (Kanten prüfen)
    if (import.meta.env.DEV) {
      const c = new URLSearchParams(location.search).get('cam')?.split(',').map(Number);
      if (c?.length === 3) [ox, oy, oz] = c;
    }
    cam.position.set(ox, oy, oz);
    cam.rotation.set(0, 0, 0);
    cam.updateProjectionMatrix();

    if (!materials.length) return;

    // Überblendung
    const f = fade.current;
    if (fading.current) {
      const k = f.ms > 0 ? Math.min(1, (performance.now() - f.start) / f.ms) : 1;
      const e = k * k * (3 - 2 * k);
      materials.forEach((m) => {
        m.uniforms.uMix.value = e;
        if (k >= 1) {
          m.uniforms.uColA.value = m.uniforms.uColB.value;
          m.uniforms.uColB.value = null;
          m.uniforms.uMix.value = 0;
        }
      });
      if (k >= 1) fading.current = false;
    }

    // Wasser mit Strömungstempo (wie sceneFx: weich angepasst, 0.6–1.8)
    const s = smooth.current;
    const targetFlow = Number.isFinite(cur.flow) ? Math.min(1.8, Math.max(0.6, cur.flow)) : 1;
    s.flow += (targetFlow - s.flow) * Math.min(1, dt * 0.3);
    s.waterTime += dt * s.flow;
    shared.water.z = s.waterTime;

    // Neon atmet (5,5 s hin und her), Röhrenaussetzer alle 29 s
    s.timeOpacity += (TIME_OPACITY[cur.sceneTime] - s.timeOpacity) * Math.min(1, dt / 0.7);
    const ph = (t / 5.5) % 2;
    const tri = ph < 1 ? ph : 2 - ph;
    const breathe = 0.45 + 0.55 * (tri * tri * (3 - 2 * tri));
    let flick = 0;
    if (t > 6) {
      const q = (((t - 6) / 29) % 1) * 100;
      flick = q >= 88.4 && q < 88.8 ? 0.85 : q >= 89.3 && q < 89.6 ? 0.6 : q >= 90.6 && q < 91.4 ? 0.9 : 0;
    }
    shared.neon.value = (reducedMotion() ? 0.7 : breathe) * s.timeOpacity;
    shared.flicker.value = reducedMotion() ? 0 : flick * s.timeOpacity;
    lightOpacity.value = s.timeOpacity;

    // Blitz (Keyframes aus lightning.ts, ease-out über die ganze Dauer)
    const fl = flash.current;
    if (fl.start >= 0) {
      const k = (performance.now() - fl.start) / fl.dur;
      if (k >= 1) {
        fl.start = -1;
        shared.flash.value = 0;
      } else {
        const e = 1 - Math.pow(1 - k, 1.8);
        const frames = FLASH[fl.shape];
        let v = 0;
        for (let i = 1; i < frames.length; i++) {
          const a = frames[i - 1], b = frames[i];
          const oa = a.offset as number, ob = b.offset as number;
          if (e <= ob) {
            v = (a.opacity as number) + ((b.opacity as number) - (a.opacity as number)) * ((e - oa) / (ob - oa));
            break;
          }
        }
        shared.flash.value = v;
      }
    }

    // Niederschlag weich ein- und ausblenden
    rainLevel.value += (cur.rain - rainLevel.value) * Math.min(1, dt * 0.8);
    if (rainLevel.value < 0.002 && cur.rain === 0) rainLevel.value = 0;
    snowLevel.value += (cur.snow - snowLevel.value) * Math.min(1, dt * 0.5);

    // Tag/Nacht für Flugzeuge, Kondensstreifen nur bei klarem Himmel und Tageslicht
    const nightTarget = cur.sceneTime === 'nacht' ? 1 : cur.sceneTime === 'tag' ? 0 : 0.6;
    nightLevel.value += (nightTarget - nightLevel.value) * Math.min(1, dt / 1.5);
    const trailTarget = cur.weather === 'klar' && cur.sceneTime !== 'nacht' ? 1 : 0;
    contrailLevel.value += (trailTarget - contrailLevel.value) * Math.min(1, dt / 2);
    // Anlässe
    const ev = cur.event;
    garlandLevel.value += (ev.garlands * (0.45 + 0.55 * nightLevel.value) - garlandLevel.value) * Math.min(1, dt / 1.5);
    confettiLevel.value += (ev.confetti - confettiLevel.value) * Math.min(1, dt / 2);
    fireworksRate.value = reducedMotion() ? 0 : ev.fireworks;
    if (demo && assetsRef.current && (!flightsInput.value || Date.now() - flightsInput.value.receivedAt > 240_000)) {
      flightsInput.value = { flights: demoFlights(assetsRef.current.geo), receivedAt: Date.now() };
    }
  });

  // Intro-Stationen vorladen, damit die Blenden pünktlich kommen
  useEffect(() => {
    if (materials.length) fx.preload.forEach((k) => void textureFor(k));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [materials]);

  if (!assets || !materials.length) return null;
  // in Ebenen-Reihenfolge: jede Ebene liegt vor allen mit kleinerer Nummer
  const order = plates.manifest.layers.map((l) => l.id);
  return (
    <>
      {order.map((id, k) => (
        <mesh key={id} geometry={grid} material={materials[id]} frustumCulled={false} renderOrder={k} />
      ))}
      <Lights geo={assets.geo} pxScale={pxScale} opacity={lightOpacity} />
      <Rain geo={assets.geo} level={rainLevel} />
      <Splashes geo={assets.geo} level={rainLevel} pxScale={pxScale} />
      <Snow geo={assets.geo} level={snowLevel} pxScale={pxScale} />
      <Flights geo={assets.geo} input={flightsInput} pxScale={pxScale} night={nightLevel} contrails={contrailLevel} />
      <Garlands geo={assets.geo} level={garlandLevel} glow={nightLevel} pxScale={pxScale} />
      <Fireworks geo={assets.geo} rate={fireworksRate} flash={fireworkFlash} pxScale={pxScale} />
      <Confetti geo={assets.geo} level={confettiLevel} pxScale={pxScale} />
    </>
  );
}
