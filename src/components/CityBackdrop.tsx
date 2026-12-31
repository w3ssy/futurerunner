import { LivingScene } from '../scene2d/LivingScene';
import type { SnowState } from './CityScene';
import type { LightningLevel } from './lightning';
import type { SceneTime, SceneWeather } from '../scene';
import type { FlightsPayload } from '../../shared/types';

/**
 * Hintergrund des Dashboards: gestochen scharfe, lebendige 2D-Stadtszene (src/scene2d/LivingScene.tsx)
 * mit 12 Tageszeit-/Oberflächen-Platten, WebGL2-Atmosphäre & Rhein-Wasser sowie maskiertem
 * Stadtleben, Wetter, OpenSky-Flugzeugen und Kölner Anlässen.
 */

interface Props {
  time: SceneTime;
  weather: SceneWeather;
  snow: SnowState;
  rain: number;
  lightning: LightningLevel;
  flow: number;
  windSpeed?: number;
  windDirection?: number;
  temperature?: number | null;
  rhineLevelCm?: number | null;
  flights: FlightsPayload | null;
  paused?: boolean;
}

export function CityBackdrop(props: Props) {
  return (
    <LivingScene
      time={props.time}
      weather={props.weather}
      snow={props.snow}
      rain={props.rain}
      lightning={props.lightning}
      flow={props.flow}
      windSpeed={props.windSpeed}
      windDirection={props.windDirection}
      temperature={props.temperature}
      flights={props.flights}
      paused={props.paused}
    />
  );
}
