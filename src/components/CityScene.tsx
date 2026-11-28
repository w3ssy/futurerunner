import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { startSceneFx, type SceneFx } from './sceneFx';
import { startLightning, type Lightning, type LightningLevel } from './lightning';
import { introSteps, sceneOverride, timeOfDay, type SceneTime, type SceneWeather } from '../scene';

export type SnowState = 'now' | 'soon' | 'none';

interface SceneProps {
  /** Tageszeit; ohne Angabe nach Uhrzeit in Europe/Berlin. */
  time?: SceneTime;
  /** Wetterlage; ohne Angabe bewölkt. */
  weather?: SceneWeather;
  /** Schnee jetzt oder bald: dezenter Raureif am Rand, bei Schneefall fallende Flocken. */
  snow?: SnowState;
  /** Regenstärke 0–1 für Regenschichten und Spritzer (nur bei Wetterlage „regen“). */
  rain?: number;
  /** Wie oft es hinter den Wolken blitzt (nur bei Wetterlage „regen“). */
  lightning?: LightningLevel;
  /** Strömungstempo des Rheins, 1 = normal. */
  flow?: number;
  /** Zeitraffer beim Laden erlauben (aus, wenn die Szene nur kurz als Platzhalter dient). */
  intro?: boolean;
}

/** Alle Hintergründe aus scripts/build-scenes.py: <tageszeit>-<wetter>(-960).webp */
const FILES = import.meta.glob<string>('../assets/design/scene/*.webp', { eager: true, import: 'default' });
export const SCENES: Record<string, { big: string; small: string }> = {};
for (const [path, url] of Object.entries(FILES)) {
  const m = path.match(/\/([a-z]+-[a-z]+?)(-960)?\.webp$/);
  if (!m) continue;
  const entry = (SCENES[m[1]] ??= { big: '', small: '' });
  if (m[2]) entry.small = url;
  else entry.big = url;
}

/** Dauer der Überblendung zwischen zwei Szenen. */
const FADE_MS = 2500;
/** Zeitraffer beim Laden: Takt der Stationen und Überblendung dazwischen. */
const INTRO_STEP_MS = 1700;
const INTRO_FADE_MS = 1500;
/** Vorladen der Stationen dauert höchstens so lange, danach startet das Intro trotzdem. */
const INTRO_PRELOAD_MAX_MS = 4000;
/** Das Intro läuft einmal pro Seitenaufruf (nicht erneut nach dem Login). */
let introPlayed = false;

function preload(key: string): Promise<void> {
  const scene = SCENES[key];
  if (!scene) return Promise.resolve();
  const img = new Image();
  img.sizes = '(max-width: 780px) 100vw, 67vw';
  img.srcset = `${scene.small} 960w, ${scene.big} 1672w`;
  img.src = scene.big;
  return img.decode().catch(() => undefined);
}

/**
 * Positionslichter im Bild (Originalkoordinaten 1672 × 941, gemessen an nacht-klar).
 * kind: red = Flugwarnlicht, cyan = Dachbake, ufo = Schwebegleiter über dem Dom.
 */
export const LIGHTS: { x: number; y: number; kind: 'red' | 'cyan' | 'ufo' | 'ufo-nav'; dur: number; delay: number }[] = [
  { x: 1336, y: 92, kind: 'red', dur: 2.4, delay: 0 },
  { x: 1320, y: 98, kind: 'red', dur: 2.4, delay: 0.15 },
  { x: 1366, y: 100, kind: 'red', dur: 2.4, delay: 0.3 },
  { x: 1460, y: 77, kind: 'red', dur: 3.1, delay: 1.2 },
  { x: 1320, y: 158, kind: 'red', dur: 2.9, delay: 2.1 },
  { x: 1136, y: 171, kind: 'red', dur: 2.8, delay: 0.7 },
  { x: 1177, y: 168, kind: 'red', dur: 2.8, delay: 1.1 },
  { x: 547, y: 282, kind: 'red', dur: 3.4, delay: 0.4 },
  { x: 588, y: 282, kind: 'red', dur: 3.4, delay: 2.0 },
  { x: 530, y: 321, kind: 'red', dur: 2.6, delay: 1.6 },
  { x: 427, y: 359, kind: 'red', dur: 3.0, delay: 0.9 },
  { x: 470, y: 371, kind: 'red', dur: 3.7, delay: 2.4 },
  { x: 501, y: 372, kind: 'red', dur: 3.2, delay: 0.2 },
  { x: 745, y: 341, kind: 'red', dur: 3.3, delay: 1.4 },
  { x: 772, y: 340, kind: 'red', dur: 3.3, delay: 1.55 },
  { x: 722, y: 368, kind: 'red', dur: 2.7, delay: 2.7 },
  { x: 834, y: 314, kind: 'cyan', dur: 4.2, delay: 0.5 },
  { x: 1419, y: 177, kind: 'cyan', dur: 3.9, delay: 1.4 },
  { x: 1102, y: 309, kind: 'cyan', dur: 4.5, delay: 3.0 },
  { x: 1210, y: 287, kind: 'cyan', dur: 4.8, delay: 2.2 },
  { x: 1055, y: 237, kind: 'ufo', dur: 3.2, delay: 0 },
  { x: 1022, y: 238, kind: 'ufo-nav', dur: 1.6, delay: 0 },
  { x: 1087, y: 237, kind: 'ufo-nav', dur: 1.6, delay: 0.8 },
];

/**
 * Hintergrund: Köln-Deutz zur passenden Tageszeit und Wetterlage (20 Rasterbilder,
 * gleicher Bildausschnitt) mit Bewegung: Regen, Wasserspiegelungen, Neonschild,
 * Positionslichter, Wetterleuchten. Wechsel werden weich überblendet.
 * Rein dekorativ – alle Informationen stehen als Text im Vordergrund.
 */
export function CityScene({ time, weather = 'bewoelkt', snow = 'none', rain = 0.45, lightning = 'off', flow = 1, intro: allowIntro = true }: SceneProps) {
  const forced = sceneOverride();
  const liveTime = forced?.time ?? time ?? timeOfDay(Date.now(), null, null);
  const liveWeather = forced?.weather ?? weather;
  const liveKey = SCENES[`${liveTime}-${liveWeather}`] ? `${liveTime}-${liveWeather}` : 'nacht-bewoelkt';

  // Zeitraffer beim Laden: Stationen durch den Tag, dann die aktuelle Szene
  const [intro] = useState<string[] | null>(() =>
    !allowIntro || introPlayed || forced || window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? null
      : introSteps(liveTime, liveWeather).filter((k) => SCENES[k]),
  );
  const [introIndex, setIntroIndex] = useState(0);
  const [introReady, setIntroReady] = useState(false);
  const introRunning = intro !== null && introIndex <= intro.length;
  const target = intro && introIndex < intro.length ? intro[introIndex] : liveKey;
  const [sceneTime, sceneWeather] = target.split('-') as [SceneTime, SceneWeather];
  const fadeMs = introRunning ? INTRO_FADE_MS : FADE_MS;
  const raining = sceneWeather === 'regen';
  const effRain = raining ? rain : 0;
  const effLightning: LightningLevel = raining ? lightning : 'off';

  // Zwei Bildebenen: „top“ ist sichtbar, beim Wechsel blendet die andere darüber ein
  const [slots, setSlots] = useState<[string | null, string | null]>([target, null]);
  const [top, setTop] = useState<0 | 1>(0);
  const [fading, setFading] = useState(false);
  const imgA = useRef<HTMLImageElement>(null);
  const imgB = useRef<HTMLImageElement>(null);
  const imgRefs = [imgA, imgB];

  const flashRef = useRef<HTMLDivElement>(null);
  const lightningRef = useRef<Lightning | null>(null);
  const lightningLevel = useRef(effLightning);
  lightningLevel.current = effLightning;
  const waterRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<SceneFx | null>(null);
  const rainRef = useRef(effRain);
  rainRef.current = effRain;

  useEffect(() => {
    const water = waterRef.current;
    const canvas = canvasRef.current;
    const img = imgA.current;
    if (!water || !canvas || !img) return;
    const fx = startSceneFx(water, canvas, img, rainRef.current);
    fxRef.current = fx;
    return () => {
      fx.stop();
      fxRef.current = null;
    };
  }, []);

  // Szenenwechsel: neues Bild in die freie Ebene laden, nach dem Dekodieren einblenden
  useEffect(() => {
    if (slots[top] === target) return;
    const other = (1 - top) as 0 | 1;
    if (slots[other] !== target) {
      setFading(false);
      setSlots((s) => (other === 0 ? [target, s[1]] : [s[0], target]));
      return;
    }
    const img = imgRefs[other].current;
    if (!img) return;
    let cancelled = false;
    const ready = img.complete && img.naturalWidth ? Promise.resolve() : img.decode().catch(() => undefined);
    ready.then(() => {
      if (cancelled) return;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      setTop(other);
      setFading(!reduced);
      fxRef.current?.setImage(img, reduced ? 0 : fadeMs);
    });
    return () => {
      cancelled = true;
    };
    // imgRefs sind stabile Refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, slots, top, fadeMs]);

  // Intro: alle Stationen vorladen, dann im festen Takt weiterschalten
  useEffect(() => {
    if (!intro) return;
    introPlayed = true;
    let cancelled = false;
    const limit = new Promise<void>((r) => window.setTimeout(r, INTRO_PRELOAD_MAX_MS));
    Promise.race([Promise.all(intro.map(preload)), limit]).then(() => {
      if (!cancelled) setIntroReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [intro]);

  useEffect(() => {
    if (!intro || !introReady || introIndex > intro.length) return;
    const timer = window.setTimeout(() => setIntroIndex((i) => i + 1), INTRO_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [intro, introReady, introIndex]);

  useEffect(() => {
    fxRef.current?.setRain(effRain);
  }, [effRain]);

  useEffect(() => {
    fxRef.current?.setFlow(flow);
  }, [flow]);

  useEffect(() => {
    if (!flashRef.current) return;
    const l = startLightning(flashRef.current, lightningLevel.current);
    lightningRef.current = l;
    return () => {
      l.stop();
      lightningRef.current = null;
    };
  }, []);

  useEffect(() => {
    lightningRef.current?.setLevel(effLightning);
  }, [effLightning]);

  return (
    <div className="city" data-snow={snow} data-time={sceneTime} data-weather={sceneWeather} aria-hidden="true">
      <div className="city-frame" style={{ '--scene-fade': `${fadeMs}ms` } as CSSProperties}>
        {slots.map((key, i) => {
          const scene = key ? SCENES[key] : null;
          const role = i === top ? 'top' : fading ? 'under' : 'idle';
          return (
            <img
              key={i}
              ref={imgRefs[i]}
              className="city-photo"
              data-role={role}
              src={scene?.big}
              srcSet={scene ? `${scene.small} 960w, ${scene.big} 1672w` : undefined}
              sizes="(max-width: 780px) 100vw, 67vw"
              width={1672}
              height={941}
              alt=""
              decoding="async"
              fetchPriority={i === top ? 'high' : 'low'}
              onTransitionEnd={role === 'top' ? () => setFading(false) : undefined}
            />
          );
        })}
        <div className="city-stage">
          <div ref={flashRef} className="fx-lightning-pair">
            <div className="fx-lightning fx-lightning--dodge" />
            <div className="fx-lightning fx-lightning--white" />
          </div>
          <div className="fx-neon" />
          <div className="fx-lights">
            {LIGHTS.map((l, i) => (
              <span
                key={i}
                className={`fx-light fx-light--${l.kind}`}
                style={{ '--x': l.x, '--y': l.y, '--dur': `${l.dur}s`, '--delay': `${l.delay}s` } as CSSProperties}
              />
            ))}
          </div>
          {/* Wasserbewegung: nur der Rheinstreifen, über Neon und Lichtern wie zuvor */}
          <canvas ref={waterRef} className="city-water" />
        </div>
        {/* Regen und Spritzer: ganze Fläche, zeichnet nur bei Regen */}
        <canvas ref={canvasRef} className="city-fx" />
      </div>
      <div className="city-snow" />
      <div className="city-frost" />
    </div>
  );
}
