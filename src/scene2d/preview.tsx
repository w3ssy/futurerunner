/**
 * Interaktive Vorschau für die neue 2D-Szene (/world-preview.html):
 * Direktes Durchschalten aller Tageszeiten, Wetterlagen, Windstärken und Kölner Events.
 * Zum Feinjustieren: Mausrad zoomt (zum Zeiger hin), Ziehen verschiebt, Doppelklick setzt
 * zurück. Unten links stehen die Bildkoordinaten (1920×1072) unter dem Zeiger; ein Klick
 * setzt eine Markierung und kopiert „x, y“ in die Zwischenablage.
 * Unten liegt die echte Signalleiste; „Feuerwerk“ lässt Follower und Likes steigen
 * (Fallblätter, Feuerwerk und „+X“ wie im Dashboard).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { LivingScene } from './LivingScene';
import { META } from './assets';
import { SCENE_TIMES, SCENE_WEATHERS, sceneOverride, type SceneTime, type SceneWeather } from '../scene';
import { demoFlights2d } from './lifeLayer';
import { SignalStrip } from '../components/SignalStrip';
import type { SocialPayload } from '../../shared/types';
import '@fontsource/michroma/latin-400.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/scene.css';
import '../styles/layout.css';
import '../styles/history.css';

/** Testwerte für die Signalleiste (Stand beim Bau, keine Live-Abfrage). */
function demoSocial(ig: number, ttFollowers: number, ttLikes: number): SocialPayload {
  const t = new Date().toISOString();
  return {
    demoMode: false,
    generatedAt: t,
    items: [
      { platform: 'instagram', account: '@daniel_westermann', followers: ig, likes: null, timestamp: t, status: 'connected', source: 'api', message: null },
      { platform: 'tiktok', account: '@catvolunteergermany', followers: ttFollowers, likes: ttLikes, timestamp: t, status: 'connected', source: 'api', message: null },
    ],
  };
}

const rnd = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));

interface View {
  z: number;
  tx: number;
  ty: number;
}

const MAX_ZOOM = 10;

/**
 * Bildkoordinate ↔ Position im (ungezoomten) Bühnen-Element. Gleiche Rechnung wie die Szene
 * selbst (object-fit: cover mit --pos-x/--pos-y am .city-living-frame).
 */
function sceneMapping(stage: HTMLElement) {
  const frame = stage.querySelector<HTMLElement>('.city-living-frame');
  if (!frame) return null;
  const cs = getComputedStyle(frame);
  const posX = parseFloat(cs.getPropertyValue('--pos-x')) || 0.88;
  const posY = parseFloat(cs.getPropertyValue('--pos-y')) || 0.5;
  const bw = frame.clientWidth || 1;
  const bh = frame.clientHeight || 1;
  const s = Math.max(bw / META.width, bh / META.height);
  // Lage des Frames innerhalb der Bühne (ohne Zoom)
  let fx = 0;
  let fy = 0;
  for (let el: HTMLElement | null = frame; el && el !== stage; el = el.offsetParent as HTMLElement | null) {
    fx += el.offsetLeft;
    fy += el.offsetTop;
  }
  const ox = fx + (bw - META.width * s) * posX;
  const oy = fy + (bh - META.height * s) * posY;
  return {
    toImage: (lx: number, ly: number) => ({ x: (lx - ox) / s, y: (ly - oy) / s }),
    toLocal: (ix: number, iy: number) => ({ x: ox + ix * s, y: oy + iy * s }),
    scale: s,
  };
}

/** Zoom- und Messbühne um die Szene. */
function ZoomStage({ children }: { children: ReactNode }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ z: 1, tx: 0, ty: 0 });
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [marks, setMarks] = useState<{ x: number; y: number }[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  // Mausrad: zum Zeiger hin zoomen (nicht passiv, damit die Seite nicht scrollt)
  useEffect(() => {
    const el = stageRef.current?.parentElement;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('[data-ui]')) return;
      e.preventDefault();
      const v = viewRef.current;
      const z = Math.min(MAX_ZOOM, Math.max(1, v.z * Math.exp(-e.deltaY * 0.0015)));
      const k = z / v.z;
      setView(clampView({ z, tx: e.clientX - (e.clientX - v.tx) * k, ty: e.clientY - (e.clientY - v.ty) * k }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  function clampView(v: View): View {
    const w = window.innerWidth;
    const h = window.innerHeight;
    return { z: v.z, tx: Math.min(0, Math.max(w - w * v.z, v.tx)), ty: Math.min(0, Math.max(h - h * v.z, v.ty)) };
  }

  function localOf(e: React.PointerEvent) {
    const v = viewRef.current;
    return { lx: (e.clientX - v.tx) / v.z, ly: (e.clientY - v.ty) / v.z };
  }

  function onPointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (d) {
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      if (d.moved) setView((v) => clampView({ z: v.z, tx: d.tx + dx, ty: d.ty + dy }));
    }
    const map = stageRef.current && sceneMapping(stageRef.current);
    if (map) {
      const { lx, ly } = localOf(e);
      setCursor(map.toImage(lx, ly));
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    // Klick ohne Ziehen: Markierung setzen und Koordinaten kopieren
    const map = stageRef.current && sceneMapping(stageRef.current);
    if (!map) return;
    const { lx, ly } = localOf(e);
    const p = map.toImage(lx, ly);
    const pt = { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
    setMarks((m) => [...m, pt].slice(-12));
    const text = `${pt.x}, ${pt.y}`;
    navigator.clipboard?.writeText(text).then(
      () => setCopied(text),
      () => setCopied(null),
    );
  }

  const map = stageRef.current ? sceneMapping(stageRef.current) : null;
  const panel: React.CSSProperties = {
    position: 'fixed',
    left: 12,
    bottom: 12,
    zIndex: 10,
    display: 'flex',
    flexWrap: 'wrap',
    gap: 10,
    alignItems: 'center',
    maxWidth: 'calc(100vw - 24px)',
    padding: '7px 12px',
    borderRadius: 8,
    background: 'rgba(5, 10, 15, 0.8)',
    border: '1px solid rgba(255,255,255,0.12)',
    color: '#d8d2c5',
    font: '600 12px/1.3 ui-monospace, Consolas, monospace',
  };
  const small: React.CSSProperties = {
    padding: '3px 8px',
    border: '1px solid rgba(255,255,255,0.2)',
    borderRadius: 4,
    background: 'rgba(6,12,18,0.72)',
    color: '#d8d2c5',
    cursor: 'pointer',
    font: 'inherit',
  };

  return (
    <>
      <div
        style={{ position: 'fixed', inset: 0, overflow: 'hidden', cursor: drag.current?.moved ? 'grabbing' : 'crosshair', touchAction: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setCursor(null)}
        onDoubleClick={() => setView({ z: 1, tx: 0, ty: 0 })}
      >
        <div
          ref={stageRef}
          style={{ position: 'absolute', inset: 0, transformOrigin: '0 0', transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.z})` }}
        >
          {children}
        </div>
        {/* Marker in Bildschirmkoordinaten (nicht mitgezoomt), damit sie scharf bleiben */}
        {map && marks.length > 0 && (
          <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 5 }}>
            {marks.map((m, i) => {
              const p = map.toLocal(m.x, m.y);
              const sx = p.x * view.z + view.tx;
              const sy = p.y * view.z + view.ty;
              return (
                <g key={i} stroke="#00ff9c" strokeWidth={1} shapeRendering="crispEdges">
                  <line x1={sx - 9} y1={sy} x2={sx - 2} y2={sy} />
                  <line x1={sx + 2} y1={sy} x2={sx + 9} y2={sy} />
                  <line x1={sx} y1={sy - 9} x2={sx} y2={sy - 2} />
                  <line x1={sx} y1={sy + 2} x2={sx} y2={sy + 9} />
                  <text
                    x={sx + 11}
                    y={sy - 5}
                    fill="#00ff9c"
                    stroke="#000"
                    strokeWidth={3}
                    paintOrder="stroke"
                    style={{ font: '600 11px ui-monospace, Consolas, monospace' }}
                  >
                    {m.x}, {m.y}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
      <div style={panel} data-ui onPointerDown={(e) => e.stopPropagation()}>
        <span>Zoom {view.z.toFixed(1)}×</span>
        <span>{cursor ? `x ${cursor.x.toFixed(1)} · y ${cursor.y.toFixed(1)}` : 'x – · y –'}</span>
        <button type="button" style={small} onClick={() => setView({ z: 1, tx: 0, ty: 0 })}>
          Zoom zurück
        </button>
        <button type="button" style={small} onClick={() => setMarks([])} disabled={!marks.length}>
          Marker löschen ({marks.length})
        </button>
        {copied && <span style={{ color: '#00ff9c' }}>kopiert: {copied}</span>}
        <span style={{ opacity: 0.6 }}>Rad = Zoom · Ziehen = Verschieben · Klick = Marker · Doppelklick = Reset</span>
      </div>
    </>
  );
}

function Preview() {
  const q = new URLSearchParams(location.search);
  const forced = sceneOverride();
  const [time, setTime] = useState<SceneTime>(forced?.time ?? 'nacht');
  const [weather, setWeather] = useState<SceneWeather>(forced?.weather ?? 'klar');
  const [windSpeed, setWindSpeed] = useState<number>(Number(q.get('wind') ?? 18));
  const [windDirection, setWindDirection] = useState<number>(Number(q.get('dir') ?? 240));
  const [temperature, setTemperature] = useState<number>(Number(q.get('temp') ?? 3));
  const [showFlights, setShowFlights] = useState(true);
  const [batMode, setBatMode] = useState<'auto' | 'on' | 'off'>('on');
  const [social, setSocial] = useState({ ig: 251, ttFollowers: 81, ttLikes: 1357 });
  /** Welche Kanäle das Feuerwerk-Test-Knopf steigen lässt. */
  const [fwOn, setFwOn] = useState({ ig: true, ttFollowers: true, ttLikes: true });
  /** Zufälliger Zuwachs auf den gewählten Kennzahlen – löst Fallblätter, Feuerwerk und „+X“ aus. */
  const fireworkTest = () =>
    setSocial((s) => ({
      ig: s.ig + (fwOn.ig ? rnd(1, 3) : 0),
      ttFollowers: s.ttFollowers + (fwOn.ttFollowers ? rnd(1, 2) : 0),
      ttLikes: s.ttLikes + (fwOn.ttLikes ? rnd(2, 12) : 0),
    }));

  const btn = (active: boolean): React.CSSProperties => ({
    padding: '5px 10px',
    border: active ? '1px solid #ff9a2e' : '1px solid rgba(255,255,255,0.2)',
    borderRadius: 4,
    background: active ? 'rgba(255,154,46,0.25)' : 'rgba(6,12,18,0.72)',
    color: active ? '#ffd08a' : '#d8d2c5',
    cursor: 'pointer',
    font: '600 12px/1 system-ui, sans-serif',
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
  });

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#05090c' }}>
      <ZoomStage>
        <LivingScene
          time={time}
          weather={weather}
          snow={weather === 'schnee' ? 'now' : 'none'}
          rain={weather === 'regen' ? 0.85 : 0}
          lightning={weather === 'regen' && (time === 'nacht' || time === 'abend') ? 'often' : 'off'}
          flow={1.1}
          windSpeed={windSpeed}
          windDirection={windDirection}
          temperature={temperature}
          flights={showFlights ? { source: 'Demo', flights: demoFlights2d(), pollSeconds: 60, fetchedAt: new Date().toISOString(), stale: false, staleReason: null } : null}
          intro={false}
          batMode={batMode}
        />
      </ZoomStage>
      <div
        data-ui
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: 12,
          left: 12,
          zIndex: 10,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'center',
          padding: '8px 12px',
          borderRadius: 8,
          background: 'rgba(5, 10, 15, 0.72)',
          backdropFilter: 'blur(8px)',
          border: '1px solid rgba(255,255,255,0.12)',
        }}
      >
        {SCENE_TIMES.map((t) => (
          <button key={t} type="button" style={btn(time === t)} onClick={() => setTime(t)}>
            {t}
          </button>
        ))}
        <span style={{ width: 1, height: 18, background: 'rgba(255,255,255,0.2)' }} />
        {SCENE_WEATHERS.map((w) => (
          <button key={w} type="button" style={btn(weather === w)} onClick={() => setWeather(w)}>
            {w}
          </button>
        ))}
        <span style={{ width: 1, height: 18, background: 'rgba(255,255,255,0.2)' }} />
        <label style={{ color: '#d8d2c5', font: '600 12px system-ui, sans-serif', display: 'flex', alignItems: 'center', gap: 6 }}>
          Wind {windSpeed} km/h
          <input type="range" min={0} max={60} value={windSpeed} onChange={(e) => setWindSpeed(Number(e.target.value))} />
        </label>
        <label style={{ color: '#d8d2c5', font: '600 12px system-ui, sans-serif', display: 'flex', alignItems: 'center', gap: 6 }}>
          Richtung {windDirection}°
          <input type="range" min={0} max={359} value={windDirection} onChange={(e) => setWindDirection(Number(e.target.value))} />
        </label>
        <label style={{ color: '#d8d2c5', font: '600 12px system-ui, sans-serif', display: 'flex', alignItems: 'center', gap: 6 }}>
          Temp {temperature} °C
          <input type="range" min={-15} max={25} value={temperature} onChange={(e) => setTemperature(Number(e.target.value))} />
        </label>
        <button type="button" style={btn(showFlights)} onClick={() => setShowFlights((v) => !v)}>
          Flüge
        </button>
        <button type="button" style={btn(batMode !== 'off')} onClick={() => setBatMode((m) => (m === 'on' ? 'off' : 'on'))}>
          Bat-Signal
        </button>
        <span style={{ width: 1, height: 18, background: 'rgba(255,255,255,0.2)' }} />
        <button type="button" style={btn(false)} onClick={fireworkTest} title="Follower und Likes steigen lassen">
          Feuerwerk
        </button>
        {(
          [
            ['ig', 'Instagram Follower'],
            ['ttFollowers', 'TikTok Follower'],
            ['ttLikes', 'TikTok Likes'],
          ] as const
        ).map(([k, label]) => (
          <label key={k} style={{ color: '#d8d2c5', font: '600 12px system-ui, sans-serif', display: 'flex', alignItems: 'center', gap: 5 }}>
            <input type="checkbox" checked={fwOn[k]} onChange={(e) => setFwOn((v) => ({ ...v, [k]: e.target.checked }))} />
            {label}
          </label>
        ))}
      </div>
      <footer
        className="bar bar--bottom"
        data-ui
        onPointerDown={(e) => e.stopPropagation()}
        style={{ position: 'fixed', left: 12, right: 12, bottom: 12, zIndex: 10 }}
      >
        <SignalStrip data={demoSocial(social.ig, social.ttFollowers, social.ttLikes)} error={null} onHistory={() => {}} />
      </footer>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
