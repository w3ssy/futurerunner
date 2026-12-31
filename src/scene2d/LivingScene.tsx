import { useEffect, useRef, useState } from 'react';
import type { FlightsPayload } from '../../shared/types';
import type { SnowState } from '../components/CityScene';
import { FLASH, PAUSE, SPOTS, type LightningLevel } from '../components/lightning';
import { introSteps, sceneOverride, timeOfDay, type SceneTime, type SceneWeather } from '../scene';
import { eventAt, type EventState } from '../world/calendar';
import { lookFor, MASK_URL, META, PLATES, SPRITE_URLS } from './assets';
import { createGlRenderer, dayWeightsOf, type GlSceneRenderer } from './glRenderer';
import { createLifeLayer, demoFlights2d, type LifeLayer } from './lifeLayer';

export interface LivingSceneProps {
  time?: SceneTime;
  weather?: SceneWeather;
  snow?: SnowState;
  rain?: number;
  lightning?: LightningLevel;
  flow?: number;
  /** Windgeschwindigkeit in km/h (Open-Meteo). */
  windSpeed?: number;
  /** Windrichtung in Grad meteorologisch (woher der Wind weht). */
  windDirection?: number;
  /** Lufttemperatur in °C (Dampffahnen auf den Dächern bei Kälte). */
  temperature?: number | null;
  /** Echte Flugzeuge über Köln (optional). */
  flights?: FlightsPayload | null;
  /** Verdeckt (z. B. von der großen Karte): letztes Bild bleibt stehen, nichts wird gezeichnet. */
  paused?: boolean;
  /** Zeitraffer beim Laden erlauben. */
  intro?: boolean;
  /** Batman-Suchscheinwerfer am Nachthimmel ('auto' = gelegentlich nachts, 'on' = immer nachts, 'off' = aus). */
  batMode?: 'auto' | 'on' | 'off';
}

const FADE_MS = 2400;
const INTRO_STEP_MS = 1650;
const INTRO_FADE_MS = 1400;
const TIME_NIGHT: Record<SceneTime, number> = { tag: 0, morgen: 0.45, abend: 0.72, nacht: 1 };
const TIME_NEON: Record<SceneTime, number> = { tag: 0.1, morgen: 0.55, abend: 0.85, nacht: 1 };
const CAMERA_HEADING_DEG = 293;

let introPlayed = false;

const isReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Berechnet seitliche Windrichtung (-1..+1) und Stärke (0..1) relativ zur Kamerablickrichtung. */
function computeWind(speedKmh?: number, dirDeg?: number): { windX: number; windStrength: number } {
  const forced = import.meta.env.DEV ? new URLSearchParams(location.search).get('wind') : null;
  const speed = forced !== null && Number.isFinite(Number(forced)) ? Number(forced) : speedKmh ?? 14;
  const strength = Math.max(0, Math.min(1, speed / 50));
  if (dirDeg === undefined || !Number.isFinite(dirDeg)) {
    return { windX: 0.45, windStrength: strength };
  }
  const travelDeg = (dirDeg + 180) % 360;
  const lateral = Math.sin(((travelDeg - CAMERA_HEADING_DEG) * Math.PI) / 180);
  // Selbst bei Rücken-/Gegenwind leichter Zug, damit Wolken/Nebel nie starr stehen
  const windX = Math.abs(lateral) < 0.22 ? (lateral >= 0 ? 0.22 : -0.22) : lateral;
  return { windX, windStrength: strength };
}

/**
 * Lebendige 2D-Stadtszene (Living Matte Painting):
 * Gestochen scharfe 2D-Tageszeit-/Wetterplatten (1920×1072) + WebGL2-Atmosphäre & Wasser
 * + maskierte Stadtleben-, Wetter-, Flug- und Event-Ebenen bei voller nativer Auflösung.
 */
export function LivingScene({
  time,
  weather = 'bewoelkt',
  snow = 'none',
  rain = 0.45,
  lightning = 'off',
  flow = 1,
  windSpeed,
  windDirection,
  temperature = null,
  flights = null,
  paused = false,
  intro: allowIntro = true,
  batMode: batModeProp,
}: LivingSceneProps) {
  const batQuery = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('bat') : null;
  const batMode: 'auto' | 'on' | 'off' =
    batQuery === '1' || batQuery === 'on' ? 'on' : batQuery === '0' || batQuery === 'off' ? 'off' : (batModeProp ?? 'auto');
  const forced = sceneOverride();
  const liveTime = forced?.time ?? time ?? timeOfDay(Date.now(), null, null);
  const liveWeather = forced?.weather ?? weather;
  const liveKey = `${liveTime}-${liveWeather}`;

  const [intro] = useState<string[] | null>(() =>
    !allowIntro || introPlayed || forced || isReducedMotion() ? null : introSteps(liveTime, liveWeather),
  );
  const [introIndex, setIntroIndex] = useState(0);
  const [glReady, setGlReady] = useState(false);
  const [glFailed, setGlFailed] = useState(false);

  const [cityEvent, setCityEvent] = useState<EventState>(() => eventAt(Date.now()));
  useEffect(() => {
    const timer = window.setInterval(() => setCityEvent(eventAt(Date.now())), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const introRunning = intro !== null && introIndex <= intro.length;
  const target = intro && introIndex < intro.length && glReady ? intro[introIndex] : liveKey;
  const [sceneTime, sceneWeather] = target.split('-') as [SceneTime, SceneWeather];
  const fadeMs = introRunning ? INTRO_FADE_MS : FADE_MS;
  const targetLook = lookFor(sceneTime, sceneWeather);

  useEffect(() => {
    if (!intro || !glReady || introIndex > intro.length) return;
    introPlayed = true;
    const timer = window.setTimeout(() => setIntroIndex((i) => i + 1), introIndex === 0 ? 450 : INTRO_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [intro, glReady, introIndex]);

  const frameRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const fxCanvasRef = useRef<HTMLCanvasElement>(null);

  const rendererRef = useRef<GlSceneRenderer | null>(null);
  const lifeRef = useRef<LifeLayer | null>(null);
  const plateCache = useRef(new Map<string, Promise<HTMLImageElement>>());

  const raining = sceneWeather === 'regen';
  const effRain = raining ? rain : 0;
  const effSnow = snow === 'now' || sceneWeather === 'schnee' ? 1 : 0;
  const effLightning: LightningLevel = raining ? lightning : 'off';
  const { windX, windStrength } = computeWind(windSpeed, windDirection);

  const demoFlightsMode = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).get('flights') === 'demo';

  const latestRef = useRef({
    sceneTime,
    sceneWeather,
    look: targetLook,
    rain: effRain,
    snow: effSnow,
    flow,
    windX,
    windStrength,
    temperature,
    flights: demoFlightsMode ? demoFlights2d() : flights?.flights ?? null,
    event: cityEvent,
    fadeMs,
    batMode,
    paused,
  });
  latestRef.current = {
    sceneTime,
    sceneWeather,
    look: targetLook,
    rain: effRain,
    snow: effSnow,
    flow,
    windX,
    windStrength,
    temperature,
    flights: demoFlightsMode ? (latestRef.current.flights ?? demoFlights2d()) : flights?.flights ?? null,
    event: cityEvent,
    fadeMs,
    batMode,
    paused,
  };

  // Aktuelle Überblendung A → B
  const fadeRef = useRef<{ plateKey: string | null; pending: string | null; start: number; ms: number; active: boolean; nextImg: HTMLImageElement | null }>({
    plateKey: null,
    pending: null,
    start: 0,
    ms: 0,
    active: false,
    nextImg: null,
  });

  // Blitz & Feuerwerk-Wasserglanz
  const flashRef = useRef({ start: -1, dur: 1, shape: 0, spot: [68, 12, 18, 18] as [number, number, number, number] });
  const waterGlowRef = useRef({ x: 960, w: 120, strength: 0 });

  function getPlate(key: string): Promise<HTMLImageElement> {
    const resolved = PLATES[key] ? key : 'nacht-klar';
    let p = plateCache.current.get(resolved);
    if (!p) {
      const small = typeof window !== 'undefined' && window.innerWidth <= 780;
      const url = small ? PLATES[resolved].small : PLATES[resolved].big;
      p = loadImage(url);
      plateCache.current.set(resolved, p);
    }
    return p;
  }

  // ── 1. WebGL2 + Maske + Life-Layer initialisieren ─────────────────────────
  useEffect(() => {
    const glCanvas = glCanvasRef.current;
    const fxCanvas = fxCanvasRef.current;
    const frameEl = frameRef.current;
    if (!glCanvas || !fxCanvas || !frameEl) return;

    const renderer = createGlRenderer(glCanvas);
    if (!renderer) {
      setGlFailed(true);
      return;
    }
    rendererRef.current = renderer;
    const life = createLifeLayer(fxCanvas);
    lifeRef.current = life;

    let cancelled = false;
    let raf = 0;
    let lastNow = 0;
    let elapsed = 0;
    let readySignaled = false;

    const initPlateKey = latestRef.current.look.plateKey;
    fadeRef.current.pending = initPlateKey;

    Promise.all([loadImage(MASK_URL), getPlate(initPlateKey)])
      .then(([maskImg, plateImg]) => {
        if (cancelled) return;
        renderer.setMask(maskImg);
        life.setMask(maskImg);
        renderer.setPlateA(plateImg);
        fadeRef.current.plateKey = initPlateKey;
        readySignaled = true;
        setGlReady(true);
      })
      .catch(() => {
        if (!cancelled) setGlFailed(true);
      });

    // Fotorealistische Fahrzeug-, Katzen- & Möwen-Sprites + Brückenfachwerk asynchron nachladen
    Promise.all([
      loadImage(SPRITE_URLS.monorail),
      loadImage(SPRITE_URLS.bridgeTrain),
      loadImage(SPRITE_URLS.rhineBoat),
      loadImage(SPRITE_URLS.airplane),
      loadImage(SPRITE_URLS.bridgeLattice),
      loadImage(SPRITE_URLS.catWalk),
      loadImage(SPRITE_URLS.catStand),
      loadImage(SPRITE_URLS.catSit),
      loadImage(SPRITE_URLS.gullFly),
      loadImage(SPRITE_URLS.gullSit),
    ])
      .then(([monorail, bridgeTrain, rhineBoat, airplane, bridgeLattice, catWalk, catStand, catSit, gullFly, gullSit]) => {
        if (!cancelled)
          life.setSprites({ monorail, bridgeTrain, rhineBoat, airplane, bridgeLattice, catWalk, catStand, catSit, gullFly, gullSit });
      })
      .catch(() => undefined);

    // Sanft interpolierte Werte für weiche Wetter- & Tageszeit-Übergänge
    const smooth = {
      clouds: latestRef.current.look.clouds,
      fog: latestRef.current.look.fog,
      overcast: latestRef.current.look.overcast,
      stars: latestRef.current.look.stars,
      dayW: [...dayWeightsOf(latestRef.current.sceneTime)] as [number, number, number, number],
      night: TIME_NIGHT[latestRef.current.sceneTime],
      neon: TIME_NEON[latestRef.current.sceneTime],
      rain: latestRef.current.rain,
      snow: latestRef.current.snow,
      contrails: latestRef.current.sceneWeather === 'klar' && latestRef.current.sceneTime !== 'nacht' ? 1 : 0,
      flow: 1,
      waterTime: 0,
      windX: latestRef.current.windX,
      windStrength: latestRef.current.windStrength,
    };

    const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let boxW = frameEl.clientWidth || 1;
    let boxH = frameEl.clientHeight || 1;
    let posX = 0.88;
    let posY = 0.5;

    const readLayout = () => {
      boxW = frameEl.clientWidth || 1;
      boxH = frameEl.clientHeight || 1;
      const cs = getComputedStyle(frameEl);
      posX = parseFloat(cs.getPropertyValue('--pos-x')) || 0.88;
      posY = parseFloat(cs.getPropertyValue('--pos-y')) || 0.5;
    };
    const ro = new ResizeObserver(readLayout);
    ro.observe(frameEl);
    readLayout();

    const onFireworkFlash = (xPct: number, yPct: number, waterX: number) => {
      if (flashRef.current.start < 0) {
        flashRef.current = { start: performance.now(), dur: 820, shape: FLASH.length - 1, spot: [xPct, yPct, 16, 16] };
      }
      waterGlowRef.current = { x: waterX, w: 140, strength: 1 };
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (document.hidden || !readySignaled || latestRef.current.paused) {
        lastNow = now;
        return;
      }
      const dt = lastNow ? Math.min((now - lastNow) / 1000, 0.08) : 0.016;
      lastNow = now;
      const reduced = reducedMq.matches;
      if (!reduced) elapsed += dt;

      const cur = latestRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      // Sanfte Übergänge
      const lerpRate = reduced ? 1 : Math.min(1, dt * 1.1);
      smooth.clouds += (cur.look.clouds - smooth.clouds) * lerpRate;
      smooth.fog += (cur.look.fog - smooth.fog) * lerpRate;
      smooth.overcast += (cur.look.overcast - smooth.overcast) * lerpRate;
      smooth.stars += (cur.look.stars - smooth.stars) * lerpRate;
      const targetDw = dayWeightsOf(cur.sceneTime);
      for (let i = 0; i < 4; i++) smooth.dayW[i] += (targetDw[i] - smooth.dayW[i]) * lerpRate;
      smooth.night += (TIME_NIGHT[cur.sceneTime] - smooth.night) * lerpRate;
      smooth.neon += (TIME_NEON[cur.sceneTime] - smooth.neon) * lerpRate;
      smooth.rain += (cur.rain - smooth.rain) * Math.min(1, dt * 0.9);
      if (smooth.rain < 0.002 && cur.rain === 0) smooth.rain = 0;
      smooth.snow += (cur.snow - smooth.snow) * Math.min(1, dt * 0.6);
      if (smooth.snow < 0.002 && cur.snow === 0) smooth.snow = 0;
      const contrailTarget = cur.sceneWeather === 'klar' && cur.sceneTime !== 'nacht' ? 1 : 0;
      smooth.contrails += (contrailTarget - smooth.contrails) * Math.min(1, dt * 0.6);
      smooth.windX += (cur.windX - smooth.windX) * Math.min(1, dt * 0.5);
      smooth.windStrength += (cur.windStrength - smooth.windStrength) * Math.min(1, dt * 0.5);

      const targetFlow = Number.isFinite(cur.flow) ? Math.min(1.8, Math.max(0.6, cur.flow)) : 1;
      smooth.flow += (targetFlow - smooth.flow) * Math.min(1, dt * 0.3);
      if (!reduced) smooth.waterTime += dt * smooth.flow;

      // Platten-Überblendung A → B
      let mix = 0;
      const f = fadeRef.current;
      if (f.active) {
        const k = f.ms > 0 ? Math.min(1, (performance.now() - f.start) / f.ms) : 1;
        mix = k * k * (3 - 2 * k);
        if (k >= 1) {
          if (f.nextImg) renderer.setPlateA(f.nextImg);
          f.nextImg = null;
          f.active = false;
          mix = 0;
        }
      }

      // Neon-Atmen & seltener Röhrenaussetzer
      const ph = (elapsed / 5.5) % 2;
      const tri = ph < 1 ? ph : 2 - ph;
      const breathe = 0.45 + 0.55 * (tri * tri * (3 - 2 * tri));
      let flick = 0;
      if (!reduced && elapsed > 6) {
        const q = (((elapsed - 6) / 29) % 1) * 100;
        flick = q >= 88.4 && q < 88.8 ? 0.85 : q >= 89.3 && q < 89.6 ? 0.6 : q >= 90.6 && q < 91.4 ? 0.9 : 0;
      }

      // Blitz-Keyframes auswerten
      let flashVal = 0;
      const fl = flashRef.current;
      if (!reduced && fl.start >= 0) {
        const k = (performance.now() - fl.start) / fl.dur;
        if (k >= 1) {
          fl.start = -1;
        } else {
          const e = 1 - Math.pow(1 - k, 1.8);
          const frames = FLASH[fl.shape];
          for (let i = 1; i < frames.length; i++) {
            const a = frames[i - 1];
            const b = frames[i];
            const oa = a.offset as number;
            const ob = b.offset as number;
            if (e <= ob) {
              flashVal = (a.opacity as number) + ((b.opacity as number) - (a.opacity as number)) * ((e - oa) / (ob - oa));
              break;
            }
          }
        }
      }

      // Feuerwerk-Wasserglanz sanft abklingen lassen
      if (waterGlowRef.current.strength > 0) {
        waterGlowRef.current.strength = Math.max(0, waterGlowRef.current.strength - dt * 1.4);
      }

      // Böen-Modulation für Regen
      const gust = 0.5 + 0.5 * (0.6 * Math.sin(elapsed * 0.13) + 0.4 * Math.sin(elapsed * 0.052 + 1.3));
      const rainNow = Math.min(1, smooth.rain * (0.55 + 0.7 * gust));

      // WebGL2 zeichnen
      renderer.resize(boxW, boxH, dpr);
      renderer.render({
        mix,
        time: elapsed,
        waterTime: smooth.waterTime,
        windX: smooth.windX,
        windStrength: smooth.windStrength,
        clouds: smooth.clouds,
        fog: smooth.fog,
        overcast: smooth.overcast,
        stars: smooth.stars,
        dayWeight: smooth.dayW,
        neon: (reduced ? 0.7 : breathe) * smooth.neon,
        flicker: reduced ? 0 : flick * smooth.neon,
        flash: flashVal,
        flashSpot: fl.spot,
        waterGlow: [waterGlowRef.current.x, waterGlowRef.current.w, waterGlowRef.current.strength],
        posX,
        posY,
      });

      // Stadtleben, Wetterpartikel, Flüge & Events
      if (reduced) {
        life.clear();
      } else {
        life.render({
          t: elapsed,
          dt,
          width: boxW,
          height: boxH,
          dpr: Math.min(dpr, 1.5),
          posX,
          posY,
          night: smooth.night,
          rain: rainNow,
          snow: smooth.snow,
          contrails: smooth.contrails,
          clouds: smooth.clouds,
          fog: smooth.fog,
          batMode: cur.batMode,
          windX: smooth.windX,
          windStrength: smooth.windStrength,
          temperature: cur.temperature,
          flights: cur.flights,
          plateKey: cur.look.plateKey,
          event: cur.event,
          onFireworkFlash,
        });
      }
    };

    raf = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.dispose();
      rendererRef.current = null;
      lifeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── 2. Platten-Wechsel weich überblenden ──────────────────────────────────
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || !glReady) return;
    const f = fadeRef.current;
    const nextKey = targetLook.plateKey;
    if (f.plateKey === nextKey && !f.active) return;

    let cancelled = false;
    f.pending = nextKey;
    getPlate(nextKey).then((img) => {
      if (cancelled || f.pending !== nextKey) return;
      if (f.plateKey === nextKey) return;
      if (f.active && f.nextImg) renderer.setPlateA(f.nextImg);
      renderer.setPlateB(img);
      f.nextImg = img;
      f.plateKey = nextKey;
      f.start = performance.now();
      f.ms = isReducedMotion() ? 0 : fadeMs;
      f.active = true;
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetLook.plateKey, glReady, fadeMs]);

  // Intro-Stationen vorladen
  useEffect(() => {
    if (!intro || !glReady) return;
    for (const step of intro) {
      const [t, w] = step.split('-') as [SceneTime, SceneWeather];
      void getPlate(lookFor(t, w).plateKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intro, glReady]);

  // ── 3. Blitz-Taktgeber ────────────────────────────────────────────────────
  useEffect(() => {
    if (effLightning === 'off') return;
    let timer = 0;
    let lastSpot = -1;
    const schedule = (first = false) => {
      const [min, max] = PAUSE[effLightning];
      const wait = (first ? min * 0.45 : min) + Math.random() * (max - min);
      timer = window.setTimeout(strike, wait * 1000);
    };
    const strike = () => {
      if (!document.hidden && !isReducedMotion()) {
        let i = Math.floor(Math.random() * SPOTS.length);
        if (i === lastSpot) i = (i + 1) % SPOTS.length;
        lastSpot = i;
        const s = SPOTS[i];
        flashRef.current = {
          start: performance.now(),
          dur: 900 + Math.random() * 700,
          shape: Math.floor(Math.random() * FLASH.length),
          spot: [s.x + (Math.random() - 0.5) * 4, s.y + (Math.random() - 0.5) * 4, s.w, s.h],
        };
      }
      schedule();
    };
    schedule(true);
    return () => {
      window.clearTimeout(timer);
      flashRef.current.start = -1;
    };
  }, [effLightning]);

  const fallbackPlate = PLATES[targetLook.plateKey] ?? PLATES['nacht-klar'];

  return (
    <div className="city city--living" data-snow={snow} data-time={sceneTime} data-weather={sceneWeather} aria-hidden="true">
      <div ref={frameRef} className="city-frame city-living-frame">
        {/* Sofortiger, pixelgleicher Platzhalter & Fallback ohne WebGL2 */}
        {(!glReady || glFailed) && fallbackPlate && (
          <img
            className="city-photo"
            data-role="top"
            src={fallbackPlate.big}
            srcSet={`${fallbackPlate.small} 1024w, ${fallbackPlate.big} 1920w`}
            sizes="(max-width: 780px) 100vw, 67vw"
            width={META.width}
            height={META.height}
            alt=""
            decoding="async"
            fetchPriority="high"
          />
        )}
        {!glFailed && (
          <>
            <canvas ref={glCanvasRef} className="city-gl" data-ready={glReady} />
            <canvas ref={fxCanvasRef} className="city-life" data-ready={glReady} />
          </>
        )}
      </div>
      <div className="city-frost" />
    </div>
  );
}
