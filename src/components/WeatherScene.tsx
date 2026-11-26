import type { RhinePayload, WeatherPayload } from '../../shared/types';
import { clockParts, cm, compass, dayName, formatLongDate, formatTime, relativeAge, shortDate, temp } from '../format';
import type { SnowState } from './CityScene';
import type { LightningLevel } from './lightning';
import type { SceneTime } from '../scene';
import { LiveClock, SecondsRuler } from './SegmentClock';
import { RhineCapsule } from './RhineCapsule';
import { RefreshIcon, SnowflakeIcon, WarningIcon, WeatherIcon } from './Icons';

interface Props {
  data: WeatherPayload | null;
  error: string | null;
  loading: boolean;
  now: number;
  snow: SnowState;
  onRefresh: () => void;
  rhine?: { data: RhinePayload | null; error: string | null };
}

export function snowState(data: WeatherPayload | null): SnowState {
  if (!data) return 'none';
  if (data.current.condition === 'snow' || data.current.snowfall > 0) return 'now';
  if (data.nextSnow && data.nextSnow.daysAhead <= 4) return 'soon';
  return 'none';
}

/**
 * Regenstärke (0–1) für die Animation im Hintergrund. Das Bild zeigt ohnehin Regen,
 * darum bleibt bei trockenem Wetter ein Hauch übrig; bei Schneefall gar keiner.
 */
export function rainLevel(data: WeatherPayload | null): number {
  if (!data) return 0.45;
  const c = data.current;
  if (snowState(data) === 'now') return 0;
  const byCondition: Partial<Record<WeatherPayload['current']['condition'], number>> = {
    storm: 1,
    rain: 0.75,
    sleet: 0.55,
    drizzle: 0.4,
  };
  const fromAmount = c.precipitation > 0 ? 0.35 + c.precipitation * 0.15 : 0;
  return Math.min(1, Math.max(byCondition[c.condition] ?? 0.1, fromAmount));
}

/**
 * Wie oft es im Hintergrund hinter den Wolken blitzt: bei Gewitter oft, bei Regen am
 * Abend und in der Nacht selten, sonst nie (tagsüber würde der helle Himmel ausbrennen).
 */
export function lightningLevel(data: WeatherPayload | null, time: SceneTime): LightningLevel {
  if (!data || snowState(data) === 'now') return 'off';
  switch (data.current.condition) {
    case 'storm':
      return 'often';
    case 'rain':
    case 'sleet':
      return time === 'abend' || time === 'nacht' ? 'rare' : 'off';
    default:
      return 'off';
  }
}

/** Hauptanzeige über der Stadt: Ort, Uhr, aktuelles Wetter, Schnee, Abrufstatus. */
export function WeatherReadout({ data, error, loading, now, snow, onRefresh, rhine }: Props) {
  const { hhmm, ss } = clockParts(now);

  return (
    <section className="readout" aria-labelledby="scene-title">
      <h1 id="scene-title" className="readout-place" tabIndex={-1}>
        Köln-Deutz
      </h1>
      <p className="readout-date">{formatLongDate(now)}</p>

      <LiveClock hhmm={hhmm} iso={new Date(now).toISOString()} />
      <SecondsRuler seconds={Number(ss)} />

      {data ? (
        <>
          <Current data={data} snow={snow} />
          {rhine ? (
            <div className="capsules">
              <RhineCapsule data={rhine.data} error={rhine.error} />
            </div>
          ) : null}
          <div className="fetch">
            <FetchStatus data={data} now={now} clientError={error} />
            <button type="button" className="chip-btn" onClick={onRefresh} disabled={loading}>
              <RefreshIcon className={loading ? 'spin' : undefined} />
              <span>{loading ? 'Lädt …' : 'Aktualisieren'}</span>
            </button>
          </div>
        </>
      ) : (
        <ErrorOrLoading error={error} loading={loading} onRefresh={onRefresh} />
      )}
    </section>
  );
}

function Current({ data, snow }: { data: WeatherPayload; snow: SnowState }) {
  const c = data.current;
  const rounded = Math.round(c.temperature);
  return (
    <div className="current">
      <h2 className="sr-only">Aktuelles Wetter</h2>
      <WeatherIcon condition={c.condition} isDay={c.isDay} className="current-icon" />
      <p className="current-temp">
        <span className="sr-only">Temperatur </span>
        <span className="current-value">{`${rounded < 0 ? '−' : ''}${Math.abs(rounded)}`}</span>
        <span className="current-unit">°C</span>
      </p>
      <div className="current-text">
        <p className="current-label">{c.label}</p>
        <dl className="current-facts">
          <div>
            <dt>Gefühlt</dt>
            <dd>{temp(c.apparentTemperature)}</dd>
          </div>
          <div>
            <dt>Wind</dt>
            <dd>
              {Math.round(c.windSpeed)} km/h {compass(c.windDirection)}
            </dd>
          </div>
          <div>
            <dt>Feuchte</dt>
            <dd>{Math.round(c.humidity)} %</dd>
          </div>
          {c.precipitation > 0 ? (
            <div>
              <dt>Niederschlag</dt>
              <dd>{c.precipitation.toLocaleString('de-DE')} mm</dd>
            </div>
          ) : null}
          <SnowFact data={data} state={snow} />
        </dl>
      </div>
    </div>
  );
}

/**
 * Schnee als dezenter Eintrag in der Faktenzeile. Kommt Schnee oder schneit es,
 * wird der Eintrag eisblau mit „!“-Plakette; Einzelheiten stehen im Tooltip
 * und für Screenreader im Text.
 */
function SnowFact({ data, state }: { data: WeatherPayload; state: SnowState }) {
  const s = data.nextSnow;
  let short: string;
  let detail: string;

  if (state === 'now') {
    const todayAmount = data.days[0]?.snowfallSum ?? 0;
    short = todayAmount >= 0.1 ? `es schneit · ca. ${cm(todayAmount)}` : 'es schneit';
    detail = todayAmount >= 0.1 ? `Heute insgesamt ca. ${cm(todayAmount)} erwartet` : 'Menge laut Prognose gering';
  } else if (s) {
    const when = s.daysAhead === 0 ? 'heute' : s.daysAhead === 1 ? 'morgen' : `${dayName(s.date, data.today, true)}, ${shortDate(s.date)}`;
    short = s.amountCm !== null ? `${when} · ca. ${cm(s.amountCm)}` : when;
    const parts = [s.amountCm !== null ? `ca. ${cm(s.amountCm)} Neuschnee` : 'Menge nicht angegeben'];
    if (s.daysAhead > 1) parts.push(`in ${s.daysAhead} Tagen`);
    if (s.probability !== null) parts.push(`Niederschlagsrisiko ${s.probability} %`);
    detail = parts.join(' · ');
  } else {
    short = 'nicht in Sicht';
    detail = `Keine Schneeprognose für die nächsten ${data.snowHorizonDays} Tage`;
  }

  return (
    <div className="snow-fact" data-state={state} title={detail}>
      <dt>
        {state !== 'none' ? (
          <span className="snow-flag" aria-hidden="true">
            !
          </span>
        ) : (
          <SnowflakeIcon className="snow-fact-icon" />
        )}
        Schnee
      </dt>
      <dd>
        {short}
        <span className="sr-only"> ({detail})</span>
      </dd>
    </div>
  );
}

function FetchStatus({ data, now, clientError }: { data: WeatherPayload; now: number; clientError: string | null }) {
  if (data.stale || clientError) {
    const reason = data.stale ? data.staleReason ?? 'Anbieter nicht erreichbar' : clientError;
    return (
      <p className="stale" role="status">
        <WarningIcon />
        <span>
          <strong>Veraltet</strong> · {reason}. Letzter erfolgreicher Abruf {formatTime(data.fetchedAt)} Uhr ({relativeAge(data.fetchedAt, now)})
        </span>
      </p>
    );
  }
  return (
    <p className="fetch-status">
      Abruf {formatTime(data.fetchedAt)} · Messung {formatTime(data.current.observedAt)} · {data.source}
    </p>
  );
}

function ErrorOrLoading({ error, loading, onRefresh }: { error: string | null; loading: boolean; onRefresh: () => void }) {
  if (!error) {
    return (
      <p className="readout-wait" role="status">
        {loading ? 'Wetterdaten werden geladen …' : 'Noch keine Wetterdaten.'}
      </p>
    );
  }
  return (
    <div className="readout-error" role="alert">
      <WarningIcon className="readout-error-icon" />
      <div>
        <h2>Keine Wetterdaten verfügbar</h2>
        <p>{error}. Es liegt noch kein früherer Abruf vor, der angezeigt werden könnte.</p>
        <p>Neuer Versuch automatisch alle 5 Minuten.</p>
        <button type="button" className="btn" onClick={onRefresh} disabled={loading}>
          <RefreshIcon />
          <span>Jetzt erneut versuchen</span>
        </button>
      </div>
    </div>
  );
}
