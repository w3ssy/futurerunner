import { useEffect, useRef, type CSSProperties } from 'react';
import photo from '../assets/design/koeln-deutz-night.webp';
import photoSmall from '../assets/design/koeln-deutz-night-960.webp';
import { startSceneFx, type SceneFx } from './sceneFx';
import { startLightning, type Lightning, type LightningLevel } from './lightning';

export type SnowState = 'now' | 'soon' | 'none';

interface SceneProps {
  /** Schnee jetzt oder bald: dezenter Raureif am Rand, bei Schneefall fallende Flocken. */
  snow?: SnowState;
  /** Regenstärke 0–1 für die animierten Regenschichten und Spritzer. */
  rain?: number;
  /** Wie oft es hinter den Wolken blitzt. */
  lightning?: LightningLevel;
}

/**
 * Positionslichter im Bild (Originalkoordinaten 1672 × 941).
 * kind: red = Flugwarnlicht, cyan = Dachbake, ufo = Schwebegleiter über dem Dom.
 */
const LIGHTS: { x: number; y: number; kind: 'red' | 'cyan' | 'ufo' | 'ufo-nav'; dur: number; delay: number }[] = [
  { x: 1336, y: 92, kind: 'red', dur: 2.4, delay: 0 },
  { x: 1319, y: 98, kind: 'red', dur: 2.4, delay: 0.15 },
  { x: 1367, y: 98, kind: 'red', dur: 2.4, delay: 0.3 },
  { x: 1461, y: 78, kind: 'red', dur: 3.1, delay: 1.2 },
  { x: 1136, y: 172, kind: 'red', dur: 2.8, delay: 0.7 },
  { x: 1176, y: 165, kind: 'red', dur: 2.8, delay: 1.1 },
  { x: 548, y: 281, kind: 'red', dur: 3.4, delay: 0.4 },
  { x: 590, y: 281, kind: 'red', dur: 3.4, delay: 2.0 },
  { x: 528, y: 321, kind: 'red', dur: 2.6, delay: 1.6 },
  { x: 427, y: 359, kind: 'red', dur: 3.0, delay: 0.9 },
  { x: 470, y: 369, kind: 'red', dur: 3.7, delay: 2.4 },
  { x: 833, y: 312, kind: 'cyan', dur: 4.2, delay: 0.5 },
  { x: 1316, y: 170, kind: 'cyan', dur: 4.8, delay: 2.2 },
  { x: 1415, y: 176, kind: 'cyan', dur: 3.9, delay: 1.4 },
  { x: 1102, y: 306, kind: 'cyan', dur: 4.5, delay: 3.0 },
  { x: 1055, y: 238, kind: 'ufo', dur: 3.2, delay: 0 },
  { x: 1023, y: 238, kind: 'ufo-nav', dur: 1.6, delay: 0 },
  { x: 1087, y: 237, kind: 'ufo-nav', dur: 1.6, delay: 0.8 },
];

/**
 * Hintergrund: Köln-Deutz bei Nacht als Rasterbild (WebP, Original: koeln-deutz-night.png)
 * mit Bewegung: Regen, Wasserspiegelungen, Neonschild und Positionslichter.
 * Rein dekorativ – alle Informationen stehen als Text im Vordergrund.
 */
export function CityScene({ snow = 'none', rain = 0.45, lightning = 'sometimes' }: SceneProps) {
  const imgRef = useRef<HTMLImageElement>(null);
  const flashRef = useRef<HTMLDivElement>(null);
  const lightningRef = useRef<Lightning | null>(null);
  const lightningLevel = useRef(lightning);
  lightningLevel.current = lightning;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<SceneFx | null>(null);
  const rainRef = useRef(rain);
  rainRef.current = rain;

  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const fx = startSceneFx(canvas, img, rainRef.current);
    fxRef.current = fx;
    return () => {
      fx.stop();
      fxRef.current = null;
    };
  }, []);

  useEffect(() => {
    fxRef.current?.setRain(rain);
  }, [rain]);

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
    lightningRef.current?.setLevel(lightning);
  }, [lightning]);

  return (
    <div className="city" data-snow={snow} aria-hidden="true">
      <div className="city-frame">
        <img
          ref={imgRef}
          className="city-photo"
          src={photo}
          srcSet={`${photoSmall} 960w, ${photo} 1672w`}
          sizes="(max-width: 780px) 100vw, 67vw"
          width={1672}
          height={941}
          alt=""
          decoding="async"
          fetchPriority="high"
        />
        <div className="city-stage">
          <div ref={flashRef} className="fx-lightning-pair">
            <div className="fx-lightning fx-lightning--dodge" />
            <div className="fx-lightning fx-lightning--white" />
          </div>
          <div className="fx-neon" />
          {LIGHTS.map((l, i) => (
            <span
              key={i}
              className={`fx-light fx-light--${l.kind}`}
              style={{ '--x': l.x, '--y': l.y, '--dur': `${l.dur}s`, '--delay': `${l.delay}s` } as CSSProperties}
            />
          ))}
        </div>
        <canvas ref={canvasRef} className="city-fx" />
      </div>
      <div className="city-snow" />
      <div className="city-frost" />
    </div>
  );
}
