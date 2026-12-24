import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TvLaunch, TvPayload, TvWebcast } from '../../shared/types';
import { countdown, countdownClock, formatTime, launchStatus, launchWhen } from '../format';
import { XPlayer } from './XPlayer';
import { YouTubePlayer } from './YouTubePlayer';
import { WarningIcon } from './Icons';
import shellImg from '../assets/design/orbit-tv-shell.webp';
import knobImg from '../assets/design/orbit-selector.webp';
import standbyImg from '../assets/design/orbit-standby.webp';
import standbySmall from '../assets/design/orbit-standby-960.webp';

type Mode = 'auto' | 'iss' | 'replay';
const MODES: { value: Mode; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'iss', label: 'ISS' },
  { value: 'replay', label: 'Replay' },
];
/** Fehlgeschlagene Videos werden so lange übersprungen, danach erneut versucht. */
const FAIL_TTL_MS = 10 * 60_000;
/** Countdown-Bildschirm in AUTO: von 60 Minuten vor bis 15 Minuten nach einem SpaceX-Termin. */
const COUNTDOWN_BEFORE_MS = 60 * 60_000;
const COUNTDOWN_AFTER_MS = 15 * 60_000;
/** Ab hier wird der nächste SpaceX-Start in der Programmanzeige hervorgehoben. */
const SOON_MS = 24 * 60 * 60_000;
const SPACEX_X_URL = 'https://x.com/SpaceX';

interface Target {
  player: 'youtube' | 'x';
  videoId: string;
  kind: 'iss' | 'live' | 'replay';
  program: string;
  sourceName: string;
  sourceUrl: string;
}

interface ExternalLink {
  key: string;
  text: string;
  url: string;
  via: string;
}

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
function useStored<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => readStored(key, allowed, fallback));
  return [
    value,
    (v: T) => {
      setValue(v);
      try {
        localStorage.setItem(key, v);
      } catch {
        /* nur für diese Sitzung */
      }
    },
  ];
}

function useReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

function hostOf(url: string): string {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '');
    return h === 'x.com' || h === 'twitter.com' ? 'X' : h;
  } catch {
    return 'Anbieter';
  }
}
const via = (w: TvWebcast) => (w.kind === 'youtube' ? `${w.publisher ?? 'YouTube'} · YouTube` : w.kind === 'x' ? `${w.publisher && w.publisher !== 'X' ? `${w.publisher} · ` : ''}X` : w.publisher ?? hostOf(w.url));
const launchTitle = (l: TvLaunch) => l.mission ?? l.name;

/** SpaceX-Start, der unmittelbar bevorsteht oder gerade läuft; nur mit minutengenauem, bestätigtem Termin. */
function imminentSpacex(data: TvPayload, now: number): TvLaunch | null {
  return (
    data.upcoming.find((l) => {
      const diff = Date.parse(l.net) - now;
      return l.spacex && !l.estimated && diff <= COUNTDOWN_BEFORE_MS && diff >= -COUNTDOWN_AFTER_MS;
    }) ?? null
  );
}

interface Props {
  data: TvPayload | null;
  error: string | null;
  now: number;
}

export function OrbitTv({ data, error, now }: Props) {
  const [mode, setMode] = useStored<Mode>('fr-tv-mode', ['auto', 'iss', 'replay'], 'auto');
  const [power, setPower] = useStored<'on' | 'off'>('fr-tv-power', ['on', 'off'], 'on');
  const [muted, setMuted] = useState(true); // startet immer stumm
  const [failed, setFailed] = useState<Record<string, number>>({});
  const [apiDown, setApiDown] = useState(false);
  const sticky = useRef<string | null>(null);
  const reducedMotion = useReducedMotion();

  const isFailed = (id: string) => failed[id] !== undefined && now - failed[id] < FAIL_TTL_MS;
  const markFailed = (id: string) => setFailed((f) => ({ ...f, [id]: Date.now() }));

  // ── Sender bestimmen ────────────────────────────────────────────────
  const external: ExternalLink[] = [];
  let target: Target | null = null;
  let upcomingLaunch: TvLaunch | null = null; // Countdown statt Video

  const issChannel = data?.channels.find((c) => c.status !== 'offline' && c.status !== 'blocked' && !isFailed(c.videoId)) ?? null;
  const issTarget: Target | null = issChannel && !apiDown
    ? {
        player: 'youtube',
        videoId: issChannel.videoId,
        kind: 'iss',
        program: `ISS live · ${issChannel.key === 'sen' ? 'Sen 4K' : 'NASA HD'}`,
        sourceName: `${issChannel.name} · YouTube`,
        sourceUrl: issChannel.watchUrl,
      }
    : null;

  // Ohne YouTube-Player bleiben X-Übertragungen und Countdown verfügbar
  if (data) {
    if (mode === 'auto') {
      const live = data.live.filter((b) => !isFailed(b.videoId) && (b.player === 'x' || !apiDown));
      const soon = imminentSpacex(data, now);
      // Vorrang: SpaceX live → Countdown zum SpaceX-Start → andere Starts live → ISS
      const spacexLive = live.filter((b) => b.spacex);
      const pool = spacexLive.length > 0 ? spacexLive : soon ? [] : live;
      // Originalstream auf X zuerst; sonst laufende Übertragung behalten, solange sie live ist
      const pick = pool.find((b) => b.player === 'x') ?? pool.find((b) => b.videoId === sticky.current) ?? pool[0] ?? null;
      if (!pick) upcomingLaunch = soon;
      sticky.current = pick?.videoId ?? null;
      target = pick
        ? {
            player: pick.player,
            videoId: pick.videoId,
            kind: 'live',
            program: `Live · ${pick.spacex ? 'SpaceX · ' : ''}${pick.launchName}`,
            sourceName: pick.player === 'x' ? `${pick.publisher ?? 'X'} · X` : `${pick.publisher ?? 'YouTube'} · YouTube`,
            sourceUrl: pick.url,
          }
        : upcomingLaunch
          ? null
          : issTarget;
      if (upcomingLaunch) {
        // Noch nicht live: Link zum Originalstream auf X
        const w = upcomingLaunch.webcasts.find((x) => x.kind === 'x') ?? upcomingLaunch.webcasts[0];
        external.push({
          key: upcomingLaunch.id,
          text: w ? 'Übertragung zum Start' : 'Noch keine Übertragung gemeldet',
          url: w?.url ?? SPACEX_X_URL,
          via: w ? via(w) : 'SpaceX · X',
        });
      }
      // Übertragungen, die hier nicht laufen (X, gesperrt, nicht bestätigt): Link zum Anbieter
      for (const l of data.onAir) {
        if ((pick && pick.launchId === l.id) || upcomingLaunch?.id === l.id) continue;
        const w = l.webcasts.find((x) => x.kind !== 'youtube') ?? l.webcasts[0];
        external.push({ key: l.id, text: `${launchTitle(l)} – Übertragungsfenster läuft`, url: w.url, via: via(w) });
      }
    } else if (mode === 'replay') {
      const r = data.replay;
      const id = r?.webcast.broadcastId ?? r?.webcast.videoId;
      const onX = !!r?.webcast.broadcastId;
      if (r && id && r.embeddable !== false && !isFailed(id) && (onX || !apiDown)) {
        target = {
          player: onX ? 'x' : 'youtube',
          videoId: id,
          kind: 'replay',
          program: `Replay · ${launchTitle(r.launch)} · ${launchWhen(r.launch.net, r.launch.precision?.id ?? null)}`,
          sourceName: via(r.webcast),
          sourceUrl: r.webcast.url,
        };
      } else {
        target = issTarget;
        if (r) external.push({ key: 'replay', text: `Replay ${launchTitle(r.launch)} ist hier nicht abspielbar`, url: r.webcast.url, via: via(r.webcast) });
      }
    } else {
      target = issTarget;
    }
  }

  function onError(videoId: string, code: number) {
    if (code === -1) setApiDown(true);
    markFailed(videoId);
  }
  function onEnded(videoId: string) {
    // Livestream beendet → nächster Sender. Ein zu Ende gespieltes Replay bleibt stehen.
    if (target?.kind !== 'replay') markFailed(videoId);
  }

  // ── Darstellung ─────────────────────────────────────────────────────
  const on = power === 'on';
  let screen: ReactNode;
  if (!on) {
    screen = <p className="tv-off">Aus</p>;
  } else if (target?.player === 'x') {
    screen = (
      <XPlayer
        key={target.videoId}
        broadcastId={target.videoId}
        title={`Orbit TV: ${target.program}`}
        autoplay={!reducedMotion}
      />
    );
  } else if (target) {
    screen = (
      <YouTubePlayer
        videoId={target.videoId}
        title={`Orbit TV: ${target.program}`}
        muted={muted}
        autoplay={!reducedMotion}
        onError={onError}
        onEnded={onEnded}
      />
    );
  } else if (upcomingLaunch) {
    screen = (
      <Standby>
        <LaunchCountdown launch={upcomingLaunch} now={now} />
      </Standby>
    );
  } else if (!data) {
    screen = (
      <Standby>
        <p className="tv-wait" role="status">
          {error ? `Programm nicht abrufbar: ${error}` : 'Programm wird geladen …'}
        </p>
      </Standby>
    );
  } else {
    screen = (
      <Standby>
        <div className="tv-nosignal" role="status">
          <p className="tv-nosignal-title">Kein Signal</p>
          <p>{apiDown ? 'YouTube-Player nicht erreichbar.' : 'Beide ISS-Sender sind gerade nicht verfügbar.'}</p>
        </div>
      </Standby>
    );
  }

  // Der X-Player regelt seinen Ton selbst, der Drehknopf erreicht ihn nicht
  const ownSound = target?.player === 'x';
  const program = !on ? 'Ausgeschaltet' : target ? target.program : upcomingLaunch ? `SpaceX · ${launchTitle(upcomingLaunch)}` : data ? 'Kein Signal' : '–';

  return (
    <section className="tv" aria-labelledby="tv-title" data-power={power} data-kind={on ? target?.kind ?? (upcomingLaunch ? 'countdown' : 'none') : 'off'}>
      {/* Gehäuse aus dem Grafikpaket (orbit-tv-shell.webp, 1374×1145). Bild, Netzschalter,
          Drehknopf und Tasten liegen als echte Elemente auf den Stellen der Grafik. */}
      <div className="tv-set">
        <div className="tv-screen" key={power}>
          {screen}
        </div>
        <img className="tv-case" src={shellImg} alt="" width={1374} height={1145} />
        <h2 id="tv-title" className="tv-title">
          Orbit TV
        </h2>

        <button
          type="button"
          className="tv-power"
          aria-pressed={on}
          onClick={() => setPower(on ? 'off' : 'on')}
          aria-label="Fernseher an"
          title={on ? 'Fernseher ausschalten' : 'Fernseher einschalten'}
        />
        <button
          type="button"
          className="tv-knob"
          aria-pressed={!muted}
          aria-label="Ton"
          title={ownSound ? 'Ton direkt im X-Player regeln' : muted ? 'Ton einschalten' : 'Ton ausschalten'}
          onClick={() => setMuted((v) => !v)}
          disabled={!on || ownSound}
        >
          <img src={knobImg} alt="" width={256} height={256} data-pos={muted ? 'off' : 'on'} />
        </button>
        <div className="tv-modes" role="group" aria-label="Senderwahl">
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              className="tv-key"
              data-mode={m.value}
              aria-pressed={mode === m.value}
              onClick={() => setMode(m.value)}
              title={m.value === 'auto' && data && !data.youtube.enabled ? 'Ohne YouTube-Schlüssel schaltet Auto nur auf X-Übertragungen um' : undefined}
            >
              <span className="tv-key-cap">{m.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="panel tv-panel">
        <div className="tv-info">
          <p className="tv-line">
            <span className="tv-field">Läuft</span>
            {on && target ? (
              <span className="tv-badge" data-kind={target.kind}>
                {target.kind === 'replay' ? '▶ Replay' : '● Live'}
              </span>
            ) : on && upcomingLaunch ? (
              <span className="tv-badge" data-kind="countdown">
                Countdown
              </span>
            ) : null}
            <span className="tv-program">{program}</span>
            {on && !upcomingLaunch ? <span className="tv-badge tv-badge--sound">{ownSound ? 'Ton im Player' : muted ? 'Ton aus' : 'Ton an'}</span> : null}
            {on && target ? (
              <a className="tv-source" href={target.sourceUrl} target="_blank" rel="noopener noreferrer">
                <span className="sr-only">Quelle: </span>
                {target.sourceName} ↗
              </a>
            ) : null}
          </p>
          {on && mode === 'auto' && data?.youtube.checkPhase && target?.kind !== 'live' ? (
            <p className="tv-hint">Prüfphase: Auto schaltet um, sobald die Übertragung live ist.</p>
          ) : null}
          {external.slice(0, 2).map((x) => (
            <p key={x.key} className="tv-external">
              <span>{x.text}</span>
              <a href={x.url} target="_blank" rel="noopener noreferrer">
                Beim Anbieter ansehen ({x.via}) ↗
              </a>
            </p>
          ))}
          <NextLaunch data={data} now={now} />
        </div>
      </div>
    </section>
  );
}

/** Illustriertes Standbild hinter Lade- und Störungsmeldungen – sichtbar als „Standbild“ gekennzeichnet. */
function Standby({ children }: { children: ReactNode }) {
  return (
    <div className="tv-standby">
      <img
        className="tv-standby-img"
        src={standbyImg}
        srcSet={`${standbySmall} 960w, ${standbyImg} 1672w`}
        sizes="(max-width: 780px) 90vw, 30vw"
        alt="Standbild: die Erde aus dem Orbit"
        width={1672}
        height={941}
        decoding="async"
      />
      <span className="tv-standby-tag">Standbild</span>
      {children}
    </div>
  );
}

/** Bildschirm kurz vor einem SpaceX-Start, bis die Übertragung bestätigt live ist. */
function LaunchCountdown({ launch, now }: { launch: TvLaunch; now: number }) {
  const before = Date.parse(launch.net) > now;
  // Abweichungen vom Status „Go“ (z. B. „Angehalten“, „Im Flug“) nennen
  const status = launch.status.id !== 1 ? launchStatus(launch.status.id, launch.status.name) : before ? 'Start in' : 'Startzeit erreicht';
  return (
    <div className="tv-launch">
      <p className="tv-launch-brand">SpaceX</p>
      <p className="tv-launch-status">{status}</p>
      <p className="tv-launch-clock" role="timer">
        {countdownClock(launch.net, now)}
      </p>
      <p className="tv-launch-name">{launchTitle(launch)}</p>
      <p className="tv-launch-meta">{[launch.rocket, launchWhen(launch.net, launch.precision?.id ?? null)].filter(Boolean).join(' · ')}</p>
    </div>
  );
}

function NextLaunch({ data, now }: { data: TvPayload | null; now: number }) {
  if (!data) return null;
  const n = data.next;
  const soon = !!n?.spacex && !n.estimated && Date.parse(n.net) - now <= SOON_MS;
  return (
    <div className="tv-next" data-soon={soon || undefined}>
      <p className="tv-line">
        <span className="tv-field">{n?.spacex ? 'Nächster SpaceX-Start' : 'Nächster Start'}</span>
        {n ? (
          <span className="tv-next-when">
            {launchWhen(n.net, n.precision?.id ?? null)}
            {n.precision && n.precision.id <= 2 ? <span className="tv-countdown"> {countdown(n.net, now)}</span> : null}
          </span>
        ) : (
          <span className="tv-next-when">{data.launches.fetchedAt ? 'Kein Start bekannt' : 'Startkalender nicht verfügbar'}</span>
        )}
      </p>
      {n ? (
        <p className="tv-next-what">
          <span className="tv-next-name">{[n.rocket, launchTitle(n), n.provider].filter(Boolean).join(' · ')}</span>
          {n.estimated ? (
            <span className="tv-tag" data-tag="estimated">
              ≈ geschätzt
            </span>
          ) : null}
          {n.delayed && n.previousNet ? (
            <span className="tv-tag" data-tag="delayed">
              ↷ verschoben, zuvor {launchWhen(n.previousNet, n.precision?.id ?? null)}
            </span>
          ) : null}
          {n.status.id !== 1 ? <span className="tv-tag">{launchStatus(n.status.id, n.status.name)}</span> : null}
        </p>
      ) : null}
      {data.launches.stale ? (
        <p className="tv-stale" role="status">
          <WarningIcon />
          <span title={data.launches.staleReason ?? undefined}>
            Startdaten veraltet{data.launches.fetchedAt ? ` · Stand ${formatTime(data.launches.fetchedAt)} Uhr` : ''}
            <span className="sr-only"> · {data.launches.staleReason}</span>
          </span>
        </p>
      ) : null}
    </div>
  );
}
