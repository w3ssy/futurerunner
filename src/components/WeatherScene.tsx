import type { RhinePayload, WeatherPayload } from '../../shared/types';
import { clockParts, cm, compass, dayName, formatLongDate, formatShortDate, formatTime, relativeAge, shortDate, temp } from '../format';
import type { SnowState } from './CityScene';
import type { LightningLevel } from './lightning';
import type { SceneTime } from '../scene';
import { LiveClock, SecondsRuler } from './SegmentClock';
import { NewYearCountdown } from './NewYearCountdown';
import { newYearState } from '../newYear';
import { RhineCapsule } from './RhineCapsule';
import { ScenePanel } from './ScenePanel';
import type { PanelId, PanelState } from '../panels';
import { RefreshIcon, SnowflakeIcon, WarningIcon, WeatherIcon } from './Icons';

interface Props {
  data: WeatherPayload | null;
  error: string | null;
  loading: boolean;
  now: number;
  snow: SnowState;
  onRefresh: () => void;
  rhine?: { data: RhinePayload | null; error: string | null };
  panel: (id: PanelId) => PanelState;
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

/**
 * Linke Spalte im Stadtfenster: Uhr, aktuelles Wetter und Rheinpegel als
 * einzeln einklappbare Felder.
 */
export function WeatherReadout({ data, error, loading, now, snow, onRefresh, rhine, panel }: Props) {
  const { hhmm, ss } = clockParts(now);
  const newYear = newYearState(now);
  const clock = panel('clock');
  const weather = panel('weather');
  const outdated = data && (data.stale || error);

  return (
    <div className="side">
      <ScenePanel
        id="scene-title"
        level={1}
        className="side-clock"
        title="Köln-Deutz"
        name="Uhr"
        panel={clock}
        meta={
          <>
            {clock.open ? null : <strong>{hhmm}</strong>}
            <span aria-hidden="true">{formatShortDate(now)}</span>
            <span className="sr-only">{formatLongDate(now)}</span>
          </>
        }
      >
        <div className="clock-row">
          <LiveClock hhmm={hhmm} iso={new Date(now).toISOString()} final={newYear?.kind === 'countdown' && newYear.seconds <= 10 ? newYear.seconds : null} />
          <p className="clock-live" aria-hidden="true">
            <span className="clock-live-dot" />
            Live
            <span className="clock-sec">{ss}</span>
          </p>
        </div>
        <SecondsRuler seconds={Number(ss)} />
        {newYear ? <NewYearCountdown state={newYear} /> : null}
      </ScenePanel>

      <ScenePanel
        id="weather-title"
        className="side-weather"
        title="Wetter"
        name="Wetter"
        panel={weather}
        meta={
          data ? (
            <>
              {weather.open ? null : (
                <strong>
                  {temp(data.current.temperature)} {data.current.label}
                </strong>
              )}
              {outdated ? (
                <span className="spanel-warn">Veraltet</span>
              ) : weather.open ? (
                <span title={`Quelle ${data.source}, Abruf ${formatTime(data.fetchedAt)}`}>
                  <span className="sr-only">Quelle {data.source}, Stand </span>
                  {formatTime(data.current.observedAt)}
                </span>
              ) : null}
            </>
          ) : null
        }
      >
        {data ? (
          <>
            <Current data={data} snow={snow} />
            {outdated ? <Outdated data={data} now={now} clientError={error} /> : null}
          </>
        ) : (
          <ErrorOrLoading error={error} loading={loading} onRefresh={onRefresh} />
        )}
      </ScenePanel>

      {rhine ? <RhineCapsule data={rhine.data} error={rhine.error} panel={panel('rhine')} /> : null}
    </div>
  );
}

function Current({ data, snow }: { data: WeatherPayload; snow: SnowState }) {
  const c = data.current;
  const rounded = Math.round(c.temperature);
  return (
    <div className="current">
      <div className="current-main">
        <p className="current-temp">
          <span className="sr-only">Temperatur </span>
          <span className="current-value">{`${rounded < 0 ? '−' : ''}${Math.abs(rounded)}`}</span>
          <span className="current-unit">°C</span>
        </p>
        <div className="current-cond">
          <WeatherIcon condition={c.condition} isDay={c.isDay} className="current-icon" />
          <p className="current-label">{c.label}</p>
        </div>
      </div>
      <dl className="current-facts">
        <div>
          <dt className="sr-only">Gefühlt</dt>
          <dd>
            {temp(c.apparentTemperature)} <span className="current-unit-tag">gefühlt</span>
          </dd>
        </div>
        <div>
          <dt className="sr-only">Wind</dt>
          <dd>
            {Math.round(c.windSpeed)} km/h {compass(c.windDirection)}
          </dd>
        </div>
        <div>
          <dt className="sr-only">Luftfeuchte</dt>
          <dd>
            {Math.round(c.humidity)} % <span className="current-unit-tag">rH</span>
          </dd>
        </div>
        {c.precipitation > 0 ? (
          <div>
            <dt className="sr-only">Niederschlag</dt>
            <dd>{c.precipitation.toLocaleString('de-DE')} mm</dd>
          </div>
        ) : null}
      </dl>
      <SnowLine data={data} state={snow} />
    </div>
  );
}

/**
 * Schnee als eigene Zeile unter den Fakten. Kommt Schnee oder schneit es, wird
 * sie eisblau mit Warnsymbol; Einzelheiten stehen im Tooltip und für Screenreader im Text.
 */
function SnowLine({ data, state }: { data: WeatherPayload; state: SnowState }) {
  const s = data.nextSnow;
  let short: string;
  let detail: string;

  if (state === 'now') {
    const todayAmount = data.days[0]?.snowfallSum ?? 0;
    short = todayAmount >= 0.1 ? `es schneit · ca. ${cm(todayAmount)}` : 'es schneit';
    detail = todayAmount >= 0.1 ? `Heute insgesamt ca. ${cm(todayAmount)} erwartet` : 'Menge laut Prognose gering';
  } else if (s) {
    const when = s.daysAhead === 0 ? 'heute' : s.daysAhead === 1 ? 'morgen' : `${dayName(s.date, data.today, false)} ${shortDate(s.date)}`;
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
    <p className="snow-line" data-state={state} title={detail}>
      {state !== 'none' ? <WarningIcon className="snow-line-icon" /> : <SnowflakeIcon className="snow-line-icon" />}
      <span className="snow-line-key">Schnee:</span> {short}
      <span className="sr-only"> ({detail})</span>
    </p>
  );
}

function Outdated({ data, now, clientError }: { data: WeatherPayload; now: number; clientError: string | null }) {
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
