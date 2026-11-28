import { Component, lazy, Suspense, useCallback, useState, type ReactNode } from 'react';
import { CityScene, type SnowState } from './CityScene';
import type { LightningLevel } from './lightning';
import type { SceneTime, SceneWeather } from '../scene';
import type { FlightsPayload } from '../../shared/types';

/**
 * Hintergrund des Dashboards: echte 3D-Welt (src/world/), wenn der Rechner sie schafft,
 * sonst die gemalte 2D-Stadtszene. Die 2D-Szene bleibt dauerhaft als Fallback erhalten –
 * sie überbrückt auch das Laden der 3D-Welt.
 *
 * Steuerung zum Testen: ?world=3d erzwingt 3D, ?world=2d erzwingt 2D.
 */

const CityWorld = lazy(() => import('../world/CityWorld'));

interface Props {
  time: SceneTime;
  weather: SceneWeather;
  snow: SnowState;
  rain: number;
  lightning: LightningLevel;
  flow: number;
  rhineLevelCm: number | null;
  flights: FlightsPayload | null;
}

/** Hat die Welt hier schon einmal geruckelt, bleibt es eine Woche bei 2D. */
const SLOW_KEY = 'futurerunner.world.slow';
const SLOW_RETRY_MS = 7 * 24 * 3600_000;
/** 3D ist Standard, wo der Rechner es schafft; ?world=2d erzwingt die gemalte 2D-Szene. */
const DEFAULT_3D = true;

function readSlow(): boolean {
  try {
    const at = Number(localStorage.getItem(SLOW_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < SLOW_RETRY_MS;
  } catch {
    return false;
  }
}
function markSlow() {
  try {
    localStorage.setItem(SLOW_KEY, String(Date.now()));
  } catch {
    /* ohne Speicher: nur für diesen Seitenaufruf */
  }
}

/** Schafft dieser Rechner die 3D-Welt? */
function canRunWorld(): boolean {
  if (typeof window === 'undefined') return false;
  const param = new URLSearchParams(window.location.search).get('world');
  if (param === '2d') return false;
  if (param === '3d') return hasWebGL2();
  if (!DEFAULT_3D) return false;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (readSlow()) return false;
  if ((navigator.hardwareConcurrency ?? 8) < 4) return false;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (mem !== undefined && mem < 4) return false;
  return hasWebGL2();
}

function hasWebGL2(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function CityBackdrop(props: Props) {
  const [use3d, setUse3d] = useState(canRunWorld);
  const fallback = useCallback(() => {
    // Erzwungenes 3D (?world=3d) nicht abschalten – dann will jemand testen
    if (new URLSearchParams(window.location.search).get('world') !== '3d') {
      markSlow();
      setUse3d(false);
    }
  }, []);
  const failed = useCallback(() => setUse3d(false), []);

  const sceneProps = {
    time: props.time,
    weather: props.weather,
    snow: props.snow,
    rain: props.rain,
    lightning: props.lightning,
    flow: props.flow,
  };
  const scene2d = <CityScene {...sceneProps} />;
  if (!use3d) return scene2d;
  return (
    <WorldBoundary fallback={scene2d} onError={failed}>
      <Suspense fallback={<CityScene {...sceneProps} intro={false} />}>
        <CityWorld {...props} onPoorPerformance={fallback} />
      </Suspense>
    </WorldBoundary>
  );
}

/** Fängt Fehler der 3D-Welt (z. B. verlorener WebGL-Kontext) und zeigt dann die 2D-Szene. */
class WorldBoundary extends Component<{ fallback: ReactNode; onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn('3D-Welt ausgefallen, zurück zur 2D-Szene:', error);
    this.props.onError();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
