import { jsx as _jsx } from "react/jsx-runtime";
/**
 * Nur Entwicklung: /world-preview.html zeigt die 3D-Welt ohne Login und Dashboard.
 * Parameter: ?scene=nacht-regen (Tageszeit-Wetter), ?rain=0.8, ?snow=now, ?intro=1
 * (Nicht im Produktions-Build – vite baut nur index.html.)
 */
import { createRoot } from 'react-dom/client';
import CityWorld from './CityWorld';
import { sceneOverride } from '../scene';
import '../styles/scene.css';
const q = new URLSearchParams(location.search);
const scene = sceneOverride();
const weather = scene?.weather ?? 'klar';
createRoot(document.getElementById('root')).render(_jsx(CityWorld, { time: scene?.time ?? 'tag', weather: weather, snow: q.get('snow') === 'now' || weather === 'schnee' ? 'now' : 'none', rain: Number(q.get('rain') ?? 0.6), lightning: weather === 'regen' ? 'often' : 'off', flow: 1, rhineLevelCm: q.has('level') ? Number(q.get('level')) : null }));
