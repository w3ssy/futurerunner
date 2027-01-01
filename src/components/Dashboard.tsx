import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { usePolling, useNow } from '../hooks';
import type { SessionInfo } from '../../shared/types';
import { usePanels } from '../panels';
import { useArrange } from '../useArrange';
import { berlinToday, formatTime } from '../format';
import { sceneWeather, timeOfDay } from '../scene';
import { CityBackdrop } from './CityBackdrop';
import { WeatherReadout, lightningLevel, rainLevel, snowState } from './WeatherScene';
import { ForecastTape } from './ForecastTape';
import { KoelnTicker } from './KoelnTicker';
import { NewsFeed } from './NewsFeed';
import { ControlCenter } from './ControlCenter';
import { LiveMap } from './LiveMap';
import { OrbitTv } from './OrbitTv';
import { SignalStrip } from './SignalStrip';
import { KeyIcon, LockIcon, PowerIcon } from './Icons';
import { PasswordDialog } from './PasswordDialog';
import { MetricHistory, type MetricRef } from './MetricHistory';
import markImg from '../assets/design/futurerunner-mark.svg';

interface Props {
  expiresAt: string;
  home: SessionInfo['home'];
  onExpired: () => void;
  onLoggedOut: () => void;
}

// Abrufintervalle im Browser. Der Server cached zusätzlich (Wetter 10, News 10, Ticker 5, Rhein 15, Social 15, Control Center 5 Minuten).
// Das TV-Programm wird minütlich gelesen, kommt aber aus dem gemeinsamen Server-Cache.
const WEATHER_INTERVAL = 5 * 60_000;
const TV_INTERVAL = 60_000;
const NEWS_INTERVAL = 10 * 60_000;
const TICKER_INTERVAL = 5 * 60_000;
const RHINE_INTERVAL = 15 * 60_000;
/** Mittlerer Abfluss des Rheins in Köln (m³/s) – entspricht normalem Strömungstempo im Bild. */
const RHINE_MEAN_Q = 2100;
const SOCIAL_INTERVAL = 15 * 60_000;
/** Control Center (n8n → Notion); der Server cached zusätzlich 5 Minuten. */
const CONTROL_INTERVAL = 5 * 60_000;
/** Flugzeuge für die 3D-Szene; der Server holt nur im eigenen Takt (ohne Konto alle 4 min). */
const FLIGHTS_INTERVAL = 60_000;

export function Dashboard({ expiresAt, home, onExpired, onLoggedOut }: Props) {
  const now = useNow(1000);
  const weather = usePolling(api.weather, WEATHER_INTERVAL, onExpired);
  const news = usePolling(api.news, NEWS_INTERVAL, onExpired);
  const ticker = usePolling(api.ticker, TICKER_INTERVAL, onExpired);
  const rhine = usePolling(api.rhine, RHINE_INTERVAL, onExpired);
  const tv = usePolling(api.tv, TV_INTERVAL, onExpired);
  const social = usePolling(api.social, SOCIAL_INTERVAL, onExpired);
  const flights = usePolling(api.flights, FLIGHTS_INTERVAL, onExpired);
  const control = usePolling(api.controlCenter, CONTROL_INTERVAL, onExpired);
  const [loggingOut, setLoggingOut] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [history, setHistory] = useState<MetricRef | null>(null);
  /** Layout entsperrt: Felder lassen sich verschieben. Nach dem Laden immer gesperrt. */
  const [editing, setEditing] = useState(false);
  const panel = usePanels(editing);
  const [mapExpanded, setMapExpanded] = useState(false);
  const closeHistory = useCallback(() => setHistory(null), []);
  const mainRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLDivElement>(null);
  // Das Rhein-Feld erscheint erst mit Daten oder Fehler
  const arrange = useArrange(viewportRef, Boolean(rhine.data || rhine.error));

  // Höhe der unteren Felder für die mobile Lage des Stadtbilds (scene.css)
  useEffect(() => {
    const base = baseRef.current!;
    const ro = new ResizeObserver(() => viewportRef.current?.style.setProperty('--base-h', `${base.offsetHeight}px`));
    ro.observe(base);
    return () => ro.disconnect();
  }, []);

  const snow = snowState(weather.data);
  const rain = rainLevel(weather.data);
  const today = weather.data?.days[0];
  const sceneTime = timeOfDay(now, today?.sunrise, today?.sunset);
  const sceneKind = sceneWeather(weather.data, snow === 'now');
  const lightning = lightningLevel(weather.data, sceneTime);
  const flow = rhine.data?.dischargeM3s ? rhine.data.dischargeM3s / RHINE_MEAN_Q : 1;

  // Tageswechsel: „+X heute“ sofort neu holen, sonst bliebe die Zahl von gestern bis zum nächsten Abruf stehen
  const day = berlinToday(now);
  const shownDay = useRef(day);
  const refreshDaily = useRef<() => void>(() => {});
  refreshDaily.current = () => {
    social.refresh();
    control.refresh();
  };
  useEffect(() => {
    if (shownDay.current === day) return;
    shownDay.current = day;
    refreshDaily.current();
  }, [day]);

  // Sitzungsablauf auch ohne weiteren Request bemerken
  useEffect(() => {
    const ms = Date.parse(expiresAt) - Date.now();
    const timer = window.setTimeout(onExpired, Math.max(0, Math.min(ms, 2_147_000_000)));
    return () => window.clearTimeout(timer);
  }, [expiresAt, onExpired]);

  useEffect(() => {
    mainRef.current?.querySelector<HTMLElement>('#scene-title')?.focus({ preventScroll: true });
  }, []);

  async function logout() {
    setLoggingOut(true);
    try {
      await api.logout();
    } catch {
      /* Cookie wird serverseitig ohnehin ungültig; lokal trotzdem abmelden */
    }
    onLoggedOut();
  }

  return (
    <div className="hud" data-snow={snow}>
      <a className="skip" href="#main">
        Zum Inhalt springen
      </a>

      <header className="bar bar--top">
        <p className="brand">
          <img className="brand-mark" src={markImg} alt="" width={56} height={36} />
          <span className="brand-name">Futurerunner</span>
        </p>
        <div className="bar-actions">
          <p className="bar-session">Sitzung bis {formatTime(expiresAt)}</p>
          <button
            type="button"
            className="bar-btn bar-layout"
            onClick={() => setEditing((v) => !v)}
            aria-pressed={editing}
            aria-label="Layout anpassen"
            title={editing ? 'Layout sperren' : 'Layout entsperren und Felder verschieben'}
          >
            <LockIcon open={editing} />
            <span>Layout</span>
            <span className="switch" aria-hidden="true">
              <span className="switch-text">{editing ? 'An' : 'Aus'}</span>
            </span>
          </button>
          <span className="bar-sep" aria-hidden="true" />
          <button type="button" className="bar-btn" onClick={() => setPasswordOpen(true)} aria-haspopup="dialog">
            <KeyIcon />
            <span>Passwort</span>
          </button>
          <span className="bar-sep" aria-hidden="true" />
          <button type="button" className="bar-btn" onClick={logout} disabled={loggingOut}>
            <PowerIcon />
            <span>{loggingOut ? 'Abmelden …' : 'Abmelden'}</span>
          </button>
        </div>
      </header>

      <main id="main" ref={mainRef} className="deck">
        <div ref={viewportRef} className="viewport" data-editing={editing || undefined}>
          <div className="viewport-scene" aria-hidden="true">
            <CityBackdrop
              time={sceneTime}
              weather={sceneKind}
              snow={snow}
              rain={rain}
              lightning={lightning}
              flow={flow}
              windSpeed={weather.data?.current.windSpeed}
              windDirection={weather.data?.current.windDirection}
              temperature={weather.data?.current.temperature ?? null}
              rhineLevelCm={rhine.data?.levelCm ?? null}
              flights={flights.data}
              paused={mapExpanded}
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
            panel={panel}
          />
          {editing && arrange.custom ? (
            <button type="button" className="arrange-reset" onClick={arrange.reset}>
              Anordnung zurücksetzen
            </button>
          ) : null}
          <div className="arrange-ghost" aria-hidden="true" hidden />
          <LiveMap home={home} panel={panel('map')} expanded={mapExpanded} onExpandedChange={setMapExpanded} onExpired={onExpired} />
          {/* Untere Zone: links Köln-Ticker über der Vorschau, rechts das Control Center (je 50 %) */}
          <div ref={baseRef} className="viewport-base">
            <div className="base-feeds">
              <KoelnTicker data={ticker.data} error={ticker.error} now={now} panel={panel('ticker')} />
              <ForecastTape data={weather.data} panel={panel('forecast')} />
            </div>
            <ControlCenter data={control.data} error={control.error} loading={control.loading} now={now} onHistory={setHistory} panel={panel('control')} />
          </div>
        </div>

        <div className="rack">
          <OrbitTv data={tv.data} error={tv.error} now={now} />
          <NewsFeed data={news.data} error={news.error} loading={news.loading} now={now} />
        </div>
      </main>

      <footer className="bar bar--bottom">
        <SignalStrip data={social.data} error={social.error} onHistory={setHistory} />
      </footer>

      <PasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      {history ? <MetricHistory metric={history} today={day} onClose={closeHistory} onExpired={onExpired} /> : null}
    </div>
  );
}
