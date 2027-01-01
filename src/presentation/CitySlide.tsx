import type { FlightsPayload, RhinePayload, WeatherPayload } from '../../shared/types';
import { CityBackdrop } from '../components/CityBackdrop';
import { ForecastTape } from '../components/ForecastTape';
import { lightningLevel, rainLevel, snowState, WeatherReadout } from '../components/WeatherScene';
import type { Polled } from '../hooks';
import { RHINE_MEAN_Q } from '../intervals';
import type { PanelId, PanelState } from '../panels';
import { sceneWeather, timeOfDay } from '../scene';

/** Hier ist immer alles aufgeklappt, egal was im Dashboard eingestellt ist. */
const open = (id: PanelId): PanelState => ({ id, open: true, movable: false, onToggle: () => {} });

interface Props {
  active: boolean;
  now: number;
  weather: Polled<WeatherPayload>;
  rhine: Polled<RhinePayload>;
  flights: FlightsPayload | null;
}

export function CitySlide({ active, now, weather, rhine, flights }: Props) {
  const snow = snowState(weather.data);
  const today = weather.data?.days[0];
  const time = timeOfDay(now, today?.sunrise, today?.sunset);
  return (
    <div className="viewport show-city">
      <div className="viewport-scene">
        <CityBackdrop
          time={time}
          weather={sceneWeather(weather.data, snow === 'now')}
          snow={snow}
          rain={rainLevel(weather.data)}
          lightning={lightningLevel(weather.data, time)}
          flow={rhine.data?.dischargeM3s ? rhine.data.dischargeM3s / RHINE_MEAN_Q : 1}
          windSpeed={weather.data?.current.windSpeed}
          windDirection={weather.data?.current.windDirection}
          temperature={weather.data?.current.temperature ?? null}
          rhineLevelCm={rhine.data?.levelCm ?? null}
          flights={flights}
          paused={!active}
        />
        <div className="viewport-veil" />
      </div>
      <WeatherReadout
        data={weather.data}
        error={weather.error}
        loading={weather.loading}
        now={now}
        snow={snow}
        onRefresh={weather.refresh}
        rhine={{ data: rhine.data, error: rhine.error }}
        panel={open}
      />
      <div className="viewport-base">
        <ForecastTape data={weather.data} panel={open('forecast')} />
      </div>
    </div>
  );
}
