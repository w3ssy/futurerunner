import { jsx as _jsx } from "react/jsx-runtime";
import { Component, lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { CityScene } from './CityScene';
/**
 * Hintergrund des Dashboards: echte 3D-Welt (src/world/), wenn der Rechner sie schafft,
 * sonst die gemalte 2D-Stadtszene. Die 2D-Szene bleibt dauerhaft als Fallback erhalten –
 * sie überbrückt auch das Laden der 3D-Welt.
 *
 * Schalter im Dashboard (pref): 'auto' = 3D, wo der Rechner es schafft; '3d'/'2d' = vom Nutzer
 * gewählt (gespeichert). Zum Testen: ?world=3d bzw. ?world=2d hat Vorrang.
 */
const CityWorld = lazy(() => import('../world/CityWorld'));
const PREF_KEY = 'futurerunner.world.mode';
export function readWorldPref() {
    try {
        const v = localStorage.getItem(PREF_KEY);
        return v === '2d' || v === '3d' ? v : 'auto';
    }
    catch {
        return 'auto';
    }
}
export function saveWorldPref(pref) {
    try {
        if (pref === 'auto')
            localStorage.removeItem(PREF_KEY);
        else
            localStorage.setItem(PREF_KEY, pref);
        // Wer 3D ausdrücklich will, bekommt eine neue Chance, auch wenn es mal geruckelt hat
        if (pref === '3d')
            localStorage.removeItem(SLOW_KEY);
    }
    catch {
        /* ohne Speicher: gilt nur bis zum Neuladen */
    }
}
/** Hat die Welt hier schon einmal geruckelt, bleibt es eine Woche bei 2D. */
const SLOW_KEY = 'futurerunner.world.slow';
const SLOW_RETRY_MS = 7 * 24 * 3600_000;
/** 3D ist Standard, wo der Rechner es schafft; ?world=2d erzwingt die gemalte 2D-Szene. */
const DEFAULT_3D = true;
function readSlow() {
    try {
        const at = Number(localStorage.getItem(SLOW_KEY));
        return Number.isFinite(at) && at > 0 && Date.now() - at < SLOW_RETRY_MS;
    }
    catch {
        return false;
    }
}
function markSlow() {
    try {
        localStorage.setItem(SLOW_KEY, String(Date.now()));
    }
    catch {
        /* ohne Speicher: nur für diesen Seitenaufruf */
    }
}
/** Schafft dieser Rechner die 3D-Welt? */
function canRunWorld(pref) {
    if (typeof window === 'undefined')
        return false;
    const param = new URLSearchParams(window.location.search).get('world');
    if (param === '2d')
        return false;
    if (param === '3d')
        return hasWebGL2();
    if (pref === '2d')
        return false;
    if (pref === '3d')
        return hasWebGL2();
    if (!DEFAULT_3D)
        return false;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        return false;
    if (readSlow())
        return false;
    if ((navigator.hardwareConcurrency ?? 8) < 4)
        return false;
    const mem = navigator.deviceMemory;
    if (mem !== undefined && mem < 4)
        return false;
    return hasWebGL2();
}
function hasWebGL2() {
    try {
        const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
        if (!gl)
            return false;
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return true;
    }
    catch {
        return false;
    }
}
export function CityBackdrop({ pref = 'auto', onActiveChange, ...props }) {
    const [use3d, setUse3d] = useState(() => canRunWorld(pref));
    const [lastPref, setLastPref] = useState(pref);
    if (pref !== lastPref) {
        setLastPref(pref);
        setUse3d(canRunWorld(pref));
    }
    useEffect(() => onActiveChange?.(use3d), [use3d, onActiveChange]);
    const fallback = useCallback(() => {
        // Ausdrücklich gewähltes 3D (Schalter oder ?world=3d) nicht abschalten
        if (new URLSearchParams(window.location.search).get('world') !== '3d' && pref !== '3d') {
            markSlow();
            setUse3d(false);
        }
    }, [pref]);
    const failed = useCallback(() => setUse3d(false), []);
    const sceneProps = {
        time: props.time,
        weather: props.weather,
        snow: props.snow,
        rain: props.rain,
        lightning: props.lightning,
        flow: props.flow,
    };
    const scene2d = _jsx(CityScene, { ...sceneProps });
    if (!use3d)
        return scene2d;
    return (_jsx(WorldBoundary, { fallback: scene2d, onError: failed, children: _jsx(Suspense, { fallback: _jsx(CityScene, { ...sceneProps, intro: false }), children: _jsx(CityWorld, { ...props, onPoorPerformance: fallback }) }) }));
}
/** Fängt Fehler der 3D-Welt (z. B. verlorener WebGL-Kontext) und zeigt dann die 2D-Szene. */
class WorldBoundary extends Component {
    state = { failed: false };
    static getDerivedStateFromError() {
        return { failed: true };
    }
    componentDidCatch(error) {
        console.warn('3D-Welt ausgefallen, zurück zur 2D-Szene:', error);
        this.props.onError();
    }
    render() {
        return this.state.failed ? this.props.fallback : this.props.children;
    }
}
