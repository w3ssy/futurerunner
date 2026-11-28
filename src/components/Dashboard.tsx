import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { usePolling, useNow, type Theme } from '../hooks';
import { formatTime } from '../format';
import { sceneWeather, timeOfDay } from '../scene';
import { CityBackdrop, readWorldPref, saveWorldPref, type WorldPref } from './CityBackdrop';
import { WeatherReadout, lightningLevel, rainLevel, snowState } from './WeatherScene';
import { ForecastTape } from './ForecastTape';
import { KoelnTicker } from './KoelnTicker';
import { NewsFeed } from './NewsFeed';
import { OrbitTv } from './OrbitTv';
import { SignalStrip } from './SignalStrip';
import { CubeIcon, PowerIcon, SunMoonIcon } from './Icons';
import markImg from '../assets/design/futurerunner-mark.svg';

interface Props {
  expiresAt: string;
  theme: Theme;
  onToggleTheme: () => void;
  onExpired: () => void;
  onLoggedOut: () => void;
}

// Abrufintervalle im Browser. Der Server cached zusätzlich (Wetter 10, News 10, Ticker 5, Rhein 15, Social 15 Minuten).
// Das TV-Programm wird minütlich gelesen, kommt aber aus dem gemeinsamen Server-Cache.
const WEATHER_INTERVAL = 5 * 60_000;
const TV_INTERVAL = 60_000;
const NEWS_INTERVAL = 10 * 60_000;
const TICKER_INTERVAL = 5 * 60_000;
const RHINE_INTERVAL = 15 * 60_000;
/** Mittlerer Abfluss des Rheins in Köln (m³/s) – entspricht normalem Strömungstempo im Bild. */
const RHINE_MEAN_Q = 2100;
const SOCIAL_INTERVAL = 15 * 60_000;
/** Flugzeuge für die 3D-Szene; der Server holt nur im eigenen Takt (ohne Konto alle 4 min). */
const FLIGHTS_INTERVAL = 60_000;

export function Dashboard({ expiresAt, theme, onToggleTheme, onExpired, onLoggedOut }: Props) {
  const now = useNow(1000);
  const weather = usePolling(api.weather, WEATHER_INTERVAL, onExpired);
  const news = usePolling(api.news, NEWS_INTERVAL, onExpired);
  const ticker = usePolling(api.ticker, TICKER_INTERVAL, onExpired);
  const rhine = usePolling(api.rhine, RHINE_INTERVAL, onExpired);
  const tv = usePolling(api.tv, TV_INTERVAL, onExpired);
  const social = usePolling(api.social, SOCIAL_INTERVAL, onExpired);
  const flights = usePolling(api.flights, FLIGHTS_INTERVAL, onExpired);
  const [loggingOut, setLoggingOut] = useState(false);
  const [worldPref, setWorldPref] = useState<WorldPref>(readWorldPref);
  const [world3d, setWorld3d] = useState(false);
  function toggleWorld() {
    const next: WorldPref = world3d ? '2d' : '3d';
    saveWorldPref(next);
    setWorldPref(next);
  }
  const mainRef = useRef<HTMLElement>(null);

  const snow = snowState(weather.data);
  const rain = rainLevel(weather.data);
  const today = weather.data?.days[0];
  const sceneTime = timeOfDay(now, today?.sunrise, today?.sunset);
  const sceneKind = sceneWeather(weather.data, snow === 'now');
  const lightning = lightningLevel(weather.data, sceneTime);
  const flow = rhine.data?.dischargeM3s ? rhine.data.dischargeM3s / RHINE_MEAN_Q : 1;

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
          <button type="button" className="bar-btn" onClick={onToggleTheme} aria-pressed={theme === 'day'}>
            <SunMoonIcon mode="day" />
            <span>Tagmodus</span>
            <span className="switch" aria-hidden="true">
              <span className="switch-text">{theme === 'day' ? 'An' : 'Aus'}</span>
            </span>
          </button>
          <button type="button" className="bar-btn" onClick={toggleWorld} aria-pressed={world3d} title="Hintergrund als 3D-Welt oder als gemalte 2D-Szene">
            <CubeIcon />
            <span>3D-Welt</span>
            <span className="switch" aria-hidden="true">
              <span className="switch-text">{world3d ? 'An' : 'Aus'}</span>
            </span>
          </button>
          <span className="bar-sep" aria-hidden="true" />
          <button type="button" className="bar-btn" onClick={logout} disabled={loggingOut}>
            <PowerIcon />
            <span>{loggingOut ? 'Abmelden …' : 'Abmelden'}</span>
          </button>
        </div>
      </header>

      <main id="main" ref={mainRef} className="deck">
        <div className="viewport">
          <div className="viewport-scene" aria-hidden="true">
            <CityBackdrop
              time={sceneTime}
              weather={sceneKind}
              snow={snow}
              rain={rain}
              lightning={lightning}
              flow={flow}
              rhineLevelCm={rhine.data?.levelCm ?? null}
              flights={flights.data}
              pref={worldPref}
              onActiveChange={setWorld3d}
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
          />
          <KoelnTicker data={ticker.data} error={ticker.error} now={now} />
          <ForecastTape data={weather.data} />
        </div>

        <div className="rack">
          <OrbitTv data={tv.data} error={tv.error} now={now} />
          <NewsFeed data={news.data} error={news.error} loading={news.loading} now={now} />
        </div>
      </main>

      <footer className="bar bar--bottom">
        <SignalStrip data={social.data} error={social.error} />
      </footer>
    </div>
  );
}
