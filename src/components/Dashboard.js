import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { usePolling, useNow } from '../hooks';
import { formatTime } from '../format';
import { sceneWeather, timeOfDay } from '../scene';
import { CityBackdrop, readWorldPref, saveWorldPref } from './CityBackdrop';
import { WeatherReadout, lightningLevel, rainLevel, snowState } from './WeatherScene';
import { ForecastTape } from './ForecastTape';
import { KoelnTicker } from './KoelnTicker';
import { NewsFeed } from './NewsFeed';
import { OrbitTv } from './OrbitTv';
import { SignalStrip } from './SignalStrip';
import { CubeIcon, PowerIcon, SunMoonIcon } from './Icons';
import markImg from '../assets/design/futurerunner-mark.svg';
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
export function Dashboard({ expiresAt, theme, onToggleTheme, onExpired, onLoggedOut }) {
    const now = useNow(1000);
    const weather = usePolling(api.weather, WEATHER_INTERVAL, onExpired);
    const news = usePolling(api.news, NEWS_INTERVAL, onExpired);
    const ticker = usePolling(api.ticker, TICKER_INTERVAL, onExpired);
    const rhine = usePolling(api.rhine, RHINE_INTERVAL, onExpired);
    const tv = usePolling(api.tv, TV_INTERVAL, onExpired);
    const social = usePolling(api.social, SOCIAL_INTERVAL, onExpired);
    const flights = usePolling(api.flights, FLIGHTS_INTERVAL, onExpired);
    const [loggingOut, setLoggingOut] = useState(false);
    const [worldPref, setWorldPref] = useState(readWorldPref);
    const [world3d, setWorld3d] = useState(false);
    function toggleWorld() {
        const next = world3d ? '2d' : '3d';
        saveWorldPref(next);
        setWorldPref(next);
    }
    const mainRef = useRef(null);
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
        mainRef.current?.querySelector('#scene-title')?.focus({ preventScroll: true });
    }, []);
    async function logout() {
        setLoggingOut(true);
        try {
            await api.logout();
        }
        catch {
            /* Cookie wird serverseitig ohnehin ungültig; lokal trotzdem abmelden */
        }
        onLoggedOut();
    }
    return (_jsxs("div", { className: "hud", "data-snow": snow, children: [_jsx("a", { className: "skip", href: "#main", children: "Zum Inhalt springen" }), _jsxs("header", { className: "bar bar--top", children: [_jsxs("p", { className: "brand", children: [_jsx("img", { className: "brand-mark", src: markImg, alt: "", width: 56, height: 36 }), _jsx("span", { className: "brand-name", children: "Futurerunner" })] }), _jsxs("div", { className: "bar-actions", children: [_jsxs("p", { className: "bar-session", children: ["Sitzung bis ", formatTime(expiresAt)] }), _jsxs("button", { type: "button", className: "bar-btn", onClick: onToggleTheme, "aria-pressed": theme === 'day', children: [_jsx(SunMoonIcon, { mode: "day" }), _jsx("span", { children: "Tagmodus" }), _jsx("span", { className: "switch", "aria-hidden": "true", children: _jsx("span", { className: "switch-text", children: theme === 'day' ? 'An' : 'Aus' }) })] }), _jsxs("button", { type: "button", className: "bar-btn", onClick: toggleWorld, "aria-pressed": world3d, title: "Hintergrund als 3D-Welt oder als gemalte 2D-Szene", children: [_jsx(CubeIcon, {}), _jsx("span", { children: "3D-Welt" }), _jsx("span", { className: "switch", "aria-hidden": "true", children: _jsx("span", { className: "switch-text", children: world3d ? 'An' : 'Aus' }) })] }), _jsx("span", { className: "bar-sep", "aria-hidden": "true" }), _jsxs("button", { type: "button", className: "bar-btn", onClick: logout, disabled: loggingOut, children: [_jsx(PowerIcon, {}), _jsx("span", { children: loggingOut ? 'Abmelden …' : 'Abmelden' })] })] })] }), _jsxs("main", { id: "main", ref: mainRef, className: "deck", children: [_jsxs("div", { className: "viewport", children: [_jsxs("div", { className: "viewport-scene", "aria-hidden": "true", children: [_jsx(CityBackdrop, { time: sceneTime, weather: sceneKind, snow: snow, rain: rain, lightning: lightning, flow: flow, rhineLevelCm: rhine.data?.levelCm ?? null, flights: flights.data, pref: worldPref, onActiveChange: setWorld3d }), _jsx("div", { className: "viewport-veil" })] }), _jsx(WeatherReadout, { data: weather.data, error: weather.error, loading: weather.loading, now: now, snow: snow, onRefresh: weather.refresh, rhine: { data: rhine.data, error: rhine.error } }), _jsx(KoelnTicker, { data: ticker.data, error: ticker.error, now: now }), _jsx(ForecastTape, { data: weather.data })] }), _jsxs("div", { className: "rack", children: [_jsx(OrbitTv, { data: tv.data, error: tv.error, now: now }), _jsx(NewsFeed, { data: news.data, error: news.error, loading: news.loading, now: now })] })] }), _jsx("footer", { className: "bar bar--bottom", children: _jsx(SignalStrip, { data: social.data, error: social.error }) })] }));
}
