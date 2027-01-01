// Abrufintervalle im Browser. Der Server cached zusätzlich (Wetter 10, News 10, Ticker 5, Rhein 15, Social 15, Control Center 5 Minuten).
// Das TV-Programm wird minütlich gelesen, kommt aber aus dem gemeinsamen Server-Cache.
export const WEATHER_INTERVAL = 5 * 60_000;
export const TV_INTERVAL = 60_000;
export const NEWS_INTERVAL = 10 * 60_000;
export const TICKER_INTERVAL = 5 * 60_000;
export const RHINE_INTERVAL = 15 * 60_000;
export const SOCIAL_INTERVAL = 15 * 60_000;
/** Control Center (n8n → Notion); der Server cached zusätzlich 5 Minuten. */
export const CONTROL_INTERVAL = 5 * 60_000;
/** Flugzeuge für die 3D-Szene; der Server holt nur im eigenen Takt (ohne Konto alle 4 min). */
export const FLIGHTS_INTERVAL = 60_000;
/** Mittlerer Abfluss des Rheins in Köln (m³/s) – entspricht normalem Strömungstempo im Bild. */
export const RHINE_MEAN_Q = 2100;
