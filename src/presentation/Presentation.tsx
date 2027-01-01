import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { SessionInfo } from '../../shared/types';
import { api } from '../api';
import { LiveMap } from '../components/LiveMap';
import { berlinHour, berlinToday, clockParts, formatLongDate } from '../format';
import { useNow, usePolling } from '../hooks';
import { CONTROL_INTERVAL, FLIGHTS_INTERVAL, NEWS_INTERVAL, RHINE_INTERVAL, SOCIAL_INTERVAL, TICKER_INTERVAL, WEATHER_INTERVAL } from '../intervals';
import type { PanelState } from '../panels';
import { WarningIcon } from '../components/Icons';
import { CitySlide } from './CitySlide';
import { ControlSlide, NewsSlide, SocialSlide } from './DataSlides';
import { durationOf, report, SLIDES, startShow, step, tick, togglePause, visibleSlide, type Available, type MapEvent, type Show, type SlideId } from './slides';
import '../styles/presentation.css';

/** Erkennt einen Ausfall oder Neustart des Servers, lange bevor die nächste Folie neue Daten bräuchte. */
const SESSION_INTERVAL = 60_000;
/** Ein Tag mehr als gezeigt: liefert den Stand davor. */
const loadStats = () => api.stats(31);
const HINT_MS = 3000;
const RELOAD_HOUR = 4;
const MAP_PANEL: PanelState = { id: 'map', open: true, movable: false, onToggle: () => {} };
const noop = () => {};
/** Überlebt die erneute Anmeldung, bei der die Präsentation von vorn beginnt. */
let knownEvents: Show['known'] = {};

interface Props {
  session: SessionInfo;
  onExpired: () => void;
}

/** Folien im Wechsel für einen Bildschirm an der Wand. */
export function Presentation({ session, onExpired }: Props) {
  const now = useNow(1000);
  const ping = usePolling(api.session, SESSION_INTERVAL, onExpired);
  const weather = usePolling(api.weather, WEATHER_INTERVAL, onExpired);
  const rhine = usePolling(api.rhine, RHINE_INTERVAL, onExpired);
  const flights = usePolling(api.flights, FLIGHTS_INTERVAL, onExpired);
  const control = usePolling(api.controlCenter, CONTROL_INTERVAL, onExpired);
  const social = usePolling(api.social, SOCIAL_INTERVAL, onExpired);
  const stats = usePolling(loadStats, SOCIAL_INTERVAL, onExpired);
  const ticker = usePolling(api.ticker, TICKER_INTERVAL, onExpired);
  const news = usePolling(api.news, NEWS_INTERVAL, onExpired);

  const has: Record<SlideId, boolean> = {
    home: true,
    country: true,
    city: weather.data !== null,
    control: control.data !== null,
    social: Boolean(social.data?.items.some((m) => m.followers !== null)),
    news: Boolean(ticker.data?.items.length || news.data?.items.length),
  };
  const hasRef = useRef(has);
  hasRef.current = has;
  const available = useCallback<Available>((id) => hasRef.current[id], []);

  const [show, setShow] = useState(() => startShow(Date.now(), knownEvents));
  useEffect(() => {
    knownEvents = show.known;
  }, [show.known]);
  useEffect(() => setShow((s) => tick(s, Date.now(), available)), [now, available]);
  const onEvents = useCallback((events: MapEvent[]) => setShow((s) => report(s, events, Date.now())), []);
  const go = useCallback((dir: 1 | -1) => setShow((s) => step(s, dir, Date.now(), available)), [available]);
  const pause = useCallback(() => setShow((s) => togglePause(s, Date.now())), []);

  useKeys(go, pause);
  useWakeLock();
  useNightlyReload();
  const hint = usePointerHint();

  const day = berlinToday(now);
  const refreshDaily = useRef(noop);
  refreshDaily.current = () => [control, social, stats].forEach((p) => p.refresh());
  const shownDay = useRef(day);
  useEffect(() => {
    if (shownDay.current === day) return;
    shownDay.current = day;
    refreshDaily.current();
  }, [day]);

  const slide = visibleSlide(show);
  const onMap = slide === 'home' || slide === 'country';
  const title = show.event?.title ?? SLIDES.find((s) => s.id === slide)!.title;

  return (
    <div className="show" data-hint={hint || undefined} data-event={show.event ? '' : undefined}>
      <header className="show-bar">
        <h1 className="show-title">
          {show.event ? <WarningIcon /> : null}
          <span>{title}</span>
        </h1>
        <div className="show-status" role="status">
          {ping.error ? (
            <p className="show-offline">
              <WarningIcon /> {ping.error}
            </p>
          ) : null}
          {show.paused === null ? null : <p>Angehalten</p>}
        </div>
        <p className="show-date">{formatLongDate(now)}</p>
        <p className="show-clock">{clockParts(now).hhmm}</p>
        <Progress key={`${slide}:${show.event?.key ?? ''}:${show.since}`} since={show.since} ms={durationOf(show)} paused={show.paused !== null} />
      </header>

      <main className="show-stage">
        {/* Bleibt immer bestehen: meldet Ereignisse auch während anderer Folien */}
        <Slide active={onMap}>
          <LiveMap
            home={session.home}
            panel={MAP_PANEL}
            expanded
            onExpandedChange={noop}
            onExpired={onExpired}
            show={{ active: onMap, view: slide === 'country' ? 'country' : 'home', event: show.event, onEvents }}
          />
        </Slide>
        <Slide active={slide === 'city'}>
          <CitySlide active={slide === 'city'} now={now} weather={weather} rhine={rhine} flights={flights.data} />
        </Slide>
        {slide === 'control' && control.data ? (
          <Slide active key="control">
            <ControlSlide data={control.data} stats={stats.data} now={now} />
          </Slide>
        ) : null}
        {slide === 'social' && social.data ? (
          <Slide active key="social">
            <SocialSlide data={social.data} stats={stats.data} now={now} />
          </Slide>
        ) : null}
        {slide === 'news' ? (
          <Slide active key="news">
            <NewsSlide ticker={ticker.data} news={news.data} now={now} />
          </Slide>
        ) : null}
      </main>

      {/* mousedown unterdrückt: Die Knöpfe sollen der Leertaste nicht den Fokus wegnehmen */}
      <nav className="show-controls" aria-label="Präsentation steuern" inert={!hint} onMouseDown={(e) => e.preventDefault()}>
        <button type="button" onClick={() => go(-1)}>
          <kbd>←</kbd> Zurück
        </button>
        <button type="button" onClick={pause}>
          <kbd>Leertaste</kbd> {show.paused === null ? 'Anhalten' : 'Fortsetzen'}
        </button>
        <button type="button" onClick={() => go(1)}>
          <kbd>→</kbd> Weiter
        </button>
        {/* iPhones können das nicht */}
        {document.fullscreenEnabled ? (
          <button type="button" onClick={toggleFullscreen}>
            <kbd>F</kbd> Vollbild
          </button>
        ) : null}
        {session.role === 'full' ? <a href="/">Zum Dashboard</a> : null}
      </nav>
    </div>
  );
}

/** Nach einer Pause läuft der Balken dort weiter, wo er stand. */
function Progress({ since, ms, paused }: { since: number; ms: number; paused: boolean }) {
  const [delay] = useState(() => Math.min(0, since - Date.now()));
  return (
    <div
      className="show-progress"
      data-paused={paused || undefined}
      style={{ '--show-ms': `${ms}ms`, animationDelay: `${delay}ms` } as CSSProperties}
      aria-hidden="true"
    />
  );
}

/** Die Folien selbst sind nur zum Ansehen. */
function Slide({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <div className="show-slide" data-active={active || undefined} aria-hidden={!active} inert>
      {children}
    </div>
  );
}

function toggleFullscreen() {
  if (!document.fullscreenEnabled) return;
  const change = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  change.catch(noop);
}

function useKeys(go: (dir: 1 | -1) => void, pause: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      // Per Tab angesteuerte Knöpfe behalten ihre Leertaste
      if (e.key === ' ' && e.target instanceof HTMLButtonElement) return;
      const action = { ' ': pause, ArrowLeft: () => go(-1), ArrowRight: () => go(1), f: toggleFullscreen, F: toggleFullscreen }[e.key];
      if (!action) return;
      e.preventDefault();
      action();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [go, pause]);
}

/** Zeiger und Knöpfe erscheinen bei Bewegung oder Tab und verschwinden wieder. */
function usePointerHint(): boolean {
  const [hint, setHint] = useState(true);
  useEffect(() => {
    let timer = 0;
    const wake = () => {
      setHint(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHint(false), HINT_MS);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') wake();
    };
    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  return hint;
}

/** Bildschirm wach halten; der Browser gibt die Sperre frei, sobald der Tab verdeckt ist. */
function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let active = true;
    const request = async () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (active) lock = next;
        else void next.release();
      } catch {
        /* z. B. Energiesparmodus: Dann gelten die Einstellungen des Geräts */
      }
    };
    void request();
    const onVisible = () => void request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
    };
  }, []);
}

/** Einmal je Nacht neu laden, damit neue Versionen ankommen; nur, wenn der Server antwortet. */
function useNightlyReload() {
  useEffect(() => {
    const loadedAt = performance.now();
    const timer = window.setInterval(() => {
      // Nach dem Neuladen ist es noch dieselbe Stunde
      if (berlinHour(Date.now()) !== RELOAD_HOUR || performance.now() - loadedAt < 3_600_000) return;
      fetch('/healthz', { cache: 'no-store' }).then((res) => res.ok && location.reload(), noop);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
}
