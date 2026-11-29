/**
 * Interaktive Vorschau für die neue 2D-Szene (/world-preview.html):
 * Direktes Durchschalten aller Tageszeiten, Wetterlagen, Windstärken und Kölner Events.
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LivingScene } from './LivingScene';
import { SCENE_TIMES, SCENE_WEATHERS, sceneOverride, type SceneTime, type SceneWeather } from '../scene';
import { demoFlights2d } from './lifeLayer';
import '../styles/scene.css';

function Preview() {
  const q = new URLSearchParams(location.search);
  const forced = sceneOverride();
  const [time, setTime] = useState<SceneTime>(forced?.time ?? 'nacht');
  const [weather, setWeather] = useState<SceneWeather>(forced?.weather ?? 'klar');
  const [windSpeed, setWindSpeed] = useState<number>(Number(q.get('wind') ?? 18));
  const [showFlights, setShowFlights] = useState(true);
  const [batMode, setBatMode] = useState<'auto' | 'on' | 'off'>('on');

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
      <LivingScene
        time={time}
        weather={weather}
        snow={weather === 'schnee' ? 'now' : 'none'}
        rain={weather === 'regen' ? 0.85 : 0}
        lightning={weather === 'regen' && (time === 'nacht' || time === 'abend') ? 'often' : 'off'}
        flow={1.1}
        windSpeed={windSpeed}
        windDirection={240}
        flights={showFlights ? { source: 'Demo', flights: demoFlights2d(), pollSeconds: 60, fetchedAt: new Date().toISOString(), stale: false, staleReason: null } : null}
        intro={false}
        batMode={batMode}
      />
      <div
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
        <button type="button" style={btn(showFlights)} onClick={() => setShowFlights((v) => !v)}>
          Flüge
        </button>
        <button type="button" style={btn(batMode !== 'off')} onClick={() => setBatMode((m) => (m === 'on' ? 'off' : 'on'))}>
          Bat-Signal
        </button>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
