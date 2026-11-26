import type { WeatherPayload } from '../shared/types';
import { berlinHour } from './format';

/** Tageszeit der Stadtszene – je eine Bildserie in src/assets/design/scene/. */
export type SceneTime = 'morgen' | 'tag' | 'abend' | 'nacht';
/** Wetterlage der Stadtszene. */
export type SceneWeather = 'klar' | 'bewoelkt' | 'nebel' | 'regen' | 'schnee';

export const SCENE_TIMES: SceneTime[] = ['morgen', 'tag', 'abend', 'nacht'];
export const SCENE_WEATHERS: SceneWeather[] = ['klar', 'bewoelkt', 'nebel', 'regen', 'schnee'];

const MIN = 60_000;

/**
 * Tageszeit aus Sonnenauf- und -untergang:
 * morgen = Aufgang −45 min … +90 min, tag = bis Untergang −75 min,
 * abend = Untergang −75 min … +60 min, sonst nacht.
 * Ohne Sonnenzeiten (z. B. Login) feste Stunden in Europe/Berlin.
 */
export function timeOfDay(now: number, sunrise: string | null | undefined, sunset: string | null | undefined): SceneTime {
  const rise = sunrise ? Date.parse(sunrise) : NaN;
  const set = sunset ? Date.parse(sunset) : NaN;
  if (Number.isFinite(rise) && Number.isFinite(set) && set > rise) {
    if (now >= rise - 45 * MIN && now < rise + 90 * MIN) return 'morgen';
    if (now >= rise + 90 * MIN && now < set - 75 * MIN) return 'tag';
    if (now >= set - 75 * MIN && now < set + 60 * MIN) return 'abend';
    return 'nacht';
  }
  const h = berlinHour(now);
  if (h >= 6 && h < 9) return 'morgen';
  if (h >= 9 && h < 16) return 'tag';
  if (h >= 16 && h < 19) return 'abend';
  return 'nacht';
}

/** Wetterlage der Szene aus dem aktuellen Wetter. Ohne Daten: bewölkt. */
export function sceneWeather(data: WeatherPayload | null, snowingNow: boolean): SceneWeather {
  if (!data) return 'bewoelkt';
  if (snowingNow) return 'schnee';
  switch (data.current.condition) {
    case 'clear':
    case 'partly':
      return 'klar';
    case 'fog':
      return 'nebel';
    case 'drizzle':
    case 'rain':
    case 'sleet':
    case 'storm':
      return 'regen';
    case 'snow':
      return 'schnee';
    default:
      return 'bewoelkt';
  }
}

/** Zum Testen: ?scene=tag-schnee erzwingt eine Szene. Ungültiges wird ignoriert. */
export function sceneOverride(): { time: SceneTime; weather: SceneWeather } | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('scene');
  if (!raw) return null;
  const [time, weather] = raw.split('-') as [SceneTime, SceneWeather];
  return SCENE_TIMES.includes(time) && SCENE_WEATHERS.includes(weather) ? { time, weather } : null;
}

/**
 * Zeitraffer beim Laden: ein voller Tag bis zur aktuellen Szene. Vier Stationen,
 * beginnend mit der Tageszeit nach der aktuellen; die letzte Station ist schon die
 * aktuelle Tageszeit. Jede Station hat ein anderes Wetter, sodass mit der aktuellen
 * Szene alle fünf Wetterlagen einmal vorkommen. Die aktuelle Szene selbst ist nicht
 * enthalten – sie folgt danach live.
 * Beispiel nacht-regen → morgen-klar, tag-bewoelkt, abend-nebel, nacht-schnee.
 */
export function introSteps(time: SceneTime, weather: SceneWeather): string[] {
  const idx = SCENE_TIMES.indexOf(time);
  const weathers = SCENE_WEATHERS.filter((w) => w !== weather);
  return weathers.map((w, i) => `${SCENE_TIMES[(idx + 1 + i) % SCENE_TIMES.length]}-${w}`);
}
