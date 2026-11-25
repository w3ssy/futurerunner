import { useEffect, useRef, useState } from 'react';

// Minimale Typen der YouTube-IFrame-API (offizieller Player)
interface YTPlayer {
  playVideo(): void;
  mute(): void;
  unMute(): void;
  getPlayerState(): number;
  getVideoUrl(): string;
  loadVideoById(id: string): void;
  cueVideoById(id: string): void;
  destroy(): void;
}
interface YTEvent<T = unknown> {
  target: YTPlayer;
  data: T;
}
interface YTNamespace {
  Player: new (
    el: HTMLElement,
    opts: {
      host?: string;
      videoId: string;
      width?: string;
      height?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (e: YTEvent) => void;
        onStateChange?: (e: YTEvent<number>) => void;
        onError?: (e: YTEvent<number>) => void;
      };
    },
  ) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const PLAYING = 1;
const BUFFERING = 3;
const ENDED = 0;
/** So lange darf der Start dauern, bevor wir von blockiertem Autoplay ausgehen. */
const AUTOPLAY_GRACE_MS = 6000;

let apiPromise: Promise<YTNamespace> | null = null;

function loadApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiPromise ??= new Promise<YTNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT!);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      apiPromise = null;
      reject(new Error('YouTube nicht erreichbar'));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

export type PlayerState = 'loading' | 'playing' | 'blocked' | 'error';

interface Props {
  videoId: string;
  title: string;
  muted: boolean;
  autoplay: boolean;
  onError: (videoId: string, code: number) => void;
  onEnded: (videoId: string) => void;
}

/**
 * Offizieller YouTube-Player (youtube-nocookie). Der Player wird nur einmal angelegt;
 * Senderwechsel laden das neue Video in denselben Player.
 */
export function YouTubePlayer({ videoId, title, muted, autoplay, onError, onEnded }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const ready = useRef(false);
  const current = useRef(videoId);
  const callbacks = useRef({ onError, onEnded });
  callbacks.current = { onError, onEnded };
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [state, setState] = useState<PlayerState>('loading');
  const graceTimer = useRef<number | undefined>(undefined);

  function armGrace() {
    window.clearTimeout(graceTimer.current);
    if (!autoplay) {
      setState('blocked');
      return;
    }
    graceTimer.current = window.setTimeout(() => {
      const s = player.current?.getPlayerState();
      if (s !== PLAYING && s !== BUFFERING) setState((prev) => (prev === 'error' ? prev : 'blocked'));
    }, AUTOPLAY_GRACE_MS);
  }

  // Player einmalig anlegen
  useEffect(() => {
    let cancelled = false;
    loadApi()
      .then((YT) => {
        if (cancelled || !host.current) return;
        const el = document.createElement('div');
        host.current.appendChild(el);
        player.current = new YT.Player(el, {
          host: 'https://www.youtube-nocookie.com',
          videoId: current.current,
          width: '100%',
          height: '100%',
          playerVars: { autoplay: autoplay ? 1 : 0, mute: 1, playsinline: 1, rel: 0, controls: 1, iv_load_policy: 3 },
          events: {
            onReady: (e) => {
              ready.current = true;
              if (mutedRef.current) e.target.mute();
              else e.target.unMute();
              if (autoplay) e.target.playVideo();
              armGrace();
            },
            onStateChange: (e) => {
              if (e.data === PLAYING || e.data === BUFFERING) {
                window.clearTimeout(graceTimer.current);
                setState('playing');
              }
              if (e.data === PLAYING && host.current) {
                // tatsächlich laufendes Video (für Diagnose/Tests sichtbar am Element)
                const id = /[?&]v=([\w-]{11})/.exec(e.target.getVideoUrl?.() ?? '')?.[1];
                if (id) host.current.parentElement?.setAttribute('data-playing', id);
              }
              if (e.data === ENDED) callbacks.current.onEnded(current.current);
            },
            onError: (e) => {
              window.clearTimeout(graceTimer.current);
              setState('error');
              callbacks.current.onError(current.current, e.data);
            },
          },
        });
      })
      .catch(() => {
        if (cancelled) return;
        setState('error');
        callbacks.current.onError(current.current, -1);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(graceTimer.current);
      player.current?.destroy();
      player.current = null;
      ready.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Senderwechsel
  useEffect(() => {
    if (current.current === videoId) return;
    current.current = videoId;
    if (!ready.current || !player.current) return;
    setState('loading');
    if (autoplay) player.current.loadVideoById(videoId);
    else player.current.cueVideoById(videoId);
    if (mutedRef.current) player.current.mute();
    armGrace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  // Ton
  useEffect(() => {
    if (!ready.current || !player.current) return;
    if (muted) player.current.mute();
    else player.current.unMute();
  }, [muted]);

  function play() {
    if (!player.current) return;
    if (mutedRef.current) player.current.mute();
    player.current.playVideo();
    setState('loading');
    armGraceAfterClick();
  }
  function armGraceAfterClick() {
    window.clearTimeout(graceTimer.current);
    graceTimer.current = window.setTimeout(() => {
      const s = player.current?.getPlayerState();
      if (s !== PLAYING && s !== BUFFERING) setState('blocked');
    }, AUTOPLAY_GRACE_MS);
  }

  return (
    <div className="yt" data-state={state}>
      <div className="yt-frame" ref={host} title={title} />
      {state === 'blocked' ? (
        <button type="button" className="yt-play" onClick={play}>
          <span aria-hidden="true">▶</span> Abspielen
        </button>
      ) : null}
      {state === 'loading' ? (
        <p className="yt-loading" role="status">
          Signal wird gesucht …
        </p>
      ) : null}
    </div>
  );
}
