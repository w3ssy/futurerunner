import type { WeatherPayload } from '../../shared/types';
import { cm, dayName, shortDate, temp } from '../format';
import { DropIcon, SnowflakeIcon, WeatherIcon } from './Icons';

/** Fünf Tage als durchgehende Leiste am unteren Rand der Szene. */
export function ForecastTape({ data }: { data: WeatherPayload | null }) {
  return (
    <section className="tape plate" aria-labelledby="tape-title">
      <h2 id="tape-title" className="sr-only">
        Vorschau für fünf Tage
      </h2>
      {data ? (
        <ol className="tape-days">
          {data.days.map((d) => {
            const today = d.date === data.today;
            const snowy = d.snowfallSum >= 0.1;
            return (
              <li key={d.date} className="tape-day" data-today={today || undefined} data-snow={snowy || undefined}>
                <p className="tape-name">
                  {dayName(d.date, data.today)}
                  <span className="tape-date">{shortDate(d.date)}</span>
                </p>
                <div className="tape-main">
                  <WeatherIcon condition={d.condition} className="tape-icon" />
                  <p className="tape-temps">
                    <span className="sr-only">{d.label}. Höchstwert </span>
                    <span className="tape-max">{temp(d.tempMax)}</span>
                    <span className="sr-only"> Tiefstwert </span>
                    <span className="tape-min">{temp(d.tempMin)}</span>
                  </p>
                </div>
                <p className="tape-extra">
                  {snowy ? (
                    <span className="tape-snow">
                      <SnowflakeIcon />
                      <span className="sr-only">Schnee </span>
                      {cm(d.snowfallSum)}
                    </span>
                  ) : (
                    <span className="tape-precip" title="Niederschlagsrisiko">
                      <DropIcon />
                      <span className="sr-only">Niederschlagsrisiko </span>
                      {d.precipitationProbability !== null ? `${d.precipitationProbability} %` : '–'}
                    </span>
                  )}
                </p>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="tape-empty">Vorschau erscheint, sobald Wetterdaten vorliegen.</p>
      )}
    </section>
  );
}
