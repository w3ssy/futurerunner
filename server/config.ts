import { resolve } from 'node:path';
import { isValidPasswordHash } from './password.js';
import { normalizeInstagramAccount } from './instagram.js';
import { normalizeTikTokAccount } from './tiktok.js';

export interface AppConfig {
  isProduction: boolean;
  host: string;
  port: number;
  passwordHash: string;
  /** Verzeichnis für Laufzeitdaten (u. a. das in der Oberfläche geänderte Passwort). */
  dataDir: string;
  sessionSecret: string;
  /** Schlüssel im Link für den Wandbildschirm; null = Zugang aus. */
  displayKey: string | null;
  sessionTtlMs: number;
  cookieSecure: boolean;
  /** Fastify trustProxy: false | true | Hop-Anzahl | IP/CIDR-Liste. */
  trustProxy: boolean | number | string;
  /** Optional: öffentliche Origin hinter dem Reverse-Proxy, z. B. https://start.example.lan */
  publicOrigin: string | null;
  login: {
    maxFailuresPerIp: number;
    windowMs: number;
    lockoutMs: number;
    maxFailuresGlobal: number;
    /** Künstliche Verzögerung nach Fehlversuchen (ms). */
    failureDelayMs: number;
  };
  weather: {
    baseUrl: string;
    cacheTtlMs: number;
    retryAfterFailureMs: number;
    timeoutMs: number;
  };
  news: {
    baseUrl: string;
    cacheTtlMs: number;
    retryAfterFailureMs: number;
    timeoutMs: number;
    limit: number;
  };
  rhine: {
    baseUrl: string;
    station: string;
    cacheTtlMs: number;
    retryAfterFailureMs: number;
    timeoutMs: number;
  };
  flights: {
    enabled: boolean;
    baseUrl: string;
    tokenUrl: string;
    clientId: string | null;
    clientSecret: string | null;
    /** Ausschnitt [Süd, West, Nord, Ost]. */
    bbox: [number, number, number, number];
    cacheTtlMs: number;
    retryAfterFailureMs: number;
    timeoutMs: number;
  };
  /** Zuhause auf der Lagekarte (HOME_LAT, HOME_LON); ohne Angabe Köln-Deutz. */
  home: { lat: number; lon: number };
  /** Luftraum für die Live-Karte (adsb.fi, Reserve adsb.lol). */
  airspace: {
    enabled: boolean;
    fiUrl: string;
    lolUrl: string;
    lat: number;
    lon: number;
    radiusNm: number;
    /** Fotos der Flugzeuge (airport-data.com). */
    photoUrl: string;
    /** Verzeichnis, das Adresse und Kennzeichen vor dem Foto gegenprüft (adsbdb.com). */
    photoRegistryUrl: string;
    /** Liste der Polizei-, Rettungs- und Militärmaschinen (plane-alert-db). */
    listUrl: string;
    cacheTtlMs: number;
    retryAfterFailureMs: number;
    timeoutMs: number;
  };
  /** Weitere Kartenebenen: Regenradar, DWD- und NINA-Warnungen, Erdbeben (EMSC), Strahlung (BfS). */
  hazards: {
    enabled: boolean;
    dwdUrl: string;
    emscUrl: string;
    bfsUrl: string;
    ninaUrl: string;
    bbox: [number, number, number, number];
    retryAfterFailureMs: number;
    timeoutMs: number;
  };
  /** Internet-Ebene der Karte: Messpunkte (RIPE Atlas) und Erreichbarkeit in NRW (IODA). */
  internet: {
    enabled: boolean;
    atlasUrl: string;
    iodaUrl: string;
    lat: number;
    lon: number;
    radiusKm: number;
    retryAfterFailureMs: number;
    timeoutMs: number;
  };
  ticker: {
    feedUrl: string;
    cacheTtlMs: number;
    retryAfterFailureMs: number;
    timeoutMs: number;
    limit: number;
    maxAgeMs: number;
  };
  tv: {
    senVideoId: string;
    nasaVideoId: string;
    youtubeApiKey: string | null;
    /** Optional: Referer für Schlüssel mit HTTP-Referrer-Einschränkung (z. B. https://future.smop.fail/). */
    youtubeReferer: string | null;
    ll2BaseUrl: string;
    upcomingIntervalMs: number;
    previousIntervalMs: number;
    maxLl2RequestsPerHour: number;
    youtubeIntervalMs: number;
    youtubeLiveIntervalMs: number;
    timeoutMs: number;
  };
  /** FW+ Control Center über n8n; null = nicht eingerichtet (Panel zeigt „Nicht verbunden“). */
  controlCenter: {
    url: string;
    headerName: string;
    token: string;
    cacheTtlMs: number;
    retryAfterFailureMs: number;
    timeoutMs: number;
  } | null;
  socialDemoMode: boolean;
  /** Server holt Control Center und Social selbst und führt die Statistik, auch ohne offenen Browser. */
  stats: { poll: boolean; pollIntervalMs: number };
  social: {
    cacheTtlMs: number;
    retryAfterFailureMs: number;
    /** Eigener TikTok-Abruf; null = TIKTOK_ACCOUNT nicht gesetzt */
    tiktok: { account: string; timeoutMs: number } | null;
    /** Eigener Instagram-Abruf; null = INSTAGRAM_ACCOUNT nicht gesetzt */
    instagram: { account: string; timeoutMs: number } | null;
  };
  /** Verzeichnis mit dem gebauten Frontend (nur wenn vorhanden). */
  staticDir: string | null;
  logLevel: string;
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Ungültige Konfiguration:\n  - ${problems.join('\n  - ')}`);
  }
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function num(value: string | undefined, fallback: number, problems: string[], name: string, min = 0): number {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) {
    problems.push(`${name} muss eine Zahl ≥ ${min} sein (ist: "${value}")`);
    return fallback;
  }
  return n;
}

function parseTrustProxy(value: string | undefined): boolean | number | string {
  const v = value?.trim() ?? '';
  if (v === '' || v.toLowerCase() === 'false') return false;
  if (v.toLowerCase() === 'true') return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, staticDir: string | null = null): AppConfig {
  const problems: string[] = [];
  const isProduction = env.NODE_ENV === 'production';

  const passwordHash = env.DASHBOARD_PASSWORD_HASH?.trim() ?? '';
  if (!passwordHash) {
    problems.push('DASHBOARD_PASSWORD_HASH fehlt – erzeugen mit: npm run hash-password');
  } else if (!isValidPasswordHash(passwordHash)) {
    problems.push('DASHBOARD_PASSWORD_HASH hat kein gültiges Format (erwartet scrypt:N:r:p:salt:hash)');
  }

  const sessionSecret = env.SESSION_SECRET?.trim() ?? '';
  if (sessionSecret.length < 32) {
    problems.push('SESSION_SECRET fehlt oder ist kürzer als 32 Zeichen');
  }

  const displayKey = env.DISPLAY_KEY?.trim() || null;
  if (displayKey && !/^[\w-]{32,256}$/.test(displayKey)) {
    problems.push('DISPLAY_KEY braucht 32 bis 256 Zeichen aus A–Z, a–z, 0–9, _ und - (erzeugen mit: npm run session-secret)');
  }

  let publicOrigin: string | null = env.PUBLIC_ORIGIN?.trim() || null;
  if (publicOrigin) {
    try {
      publicOrigin = new URL(publicOrigin).origin;
    } catch {
      problems.push(`PUBLIC_ORIGIN ist keine gültige URL ("${publicOrigin}")`);
      publicOrigin = null;
    }
  }

  const config: AppConfig = {
    isProduction,
    host: env.HOST?.trim() || '0.0.0.0',
    port: num(env.PORT, 3000, problems, 'PORT', 1),
    passwordHash,
    dataDir: resolve(env.DATA_DIR?.trim() || 'data'),
    sessionSecret,
    displayKey,
    sessionTtlMs: num(env.SESSION_TTL_HOURS, 12, problems, 'SESSION_TTL_HOURS', 0.01) * 3_600_000,
    cookieSecure: bool(env.COOKIE_SECURE, isProduction),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    publicOrigin,
    login: {
      maxFailuresPerIp: num(env.LOGIN_MAX_FAILURES, 5, problems, 'LOGIN_MAX_FAILURES', 1),
      windowMs: num(env.LOGIN_WINDOW_MINUTES, 15, problems, 'LOGIN_WINDOW_MINUTES', 1) * 60_000,
      lockoutMs: num(env.LOGIN_LOCKOUT_MINUTES, 15, problems, 'LOGIN_LOCKOUT_MINUTES', 1) * 60_000,
      maxFailuresGlobal: num(env.LOGIN_MAX_FAILURES_GLOBAL, 50, problems, 'LOGIN_MAX_FAILURES_GLOBAL', 1),
      failureDelayMs: 400,
    },
    weather: {
      baseUrl: env.WEATHER_API_URL?.trim() || 'https://api.open-meteo.com/v1/forecast',
      // Untergrenzen schützen den Anbieter auch vor Fehlkonfiguration
      cacheTtlMs: num(env.WEATHER_CACHE_SECONDS, 600, problems, 'WEATHER_CACHE_SECONDS', 60) * 1000,
      retryAfterFailureMs: num(env.WEATHER_RETRY_SECONDS, 60, problems, 'WEATHER_RETRY_SECONDS', 30) * 1000,
      timeoutMs: num(env.WEATHER_TIMEOUT_SECONDS, 8, problems, 'WEATHER_TIMEOUT_SECONDS', 1) * 1000,
    },
    news: {
      baseUrl: (env.HN_API_URL?.trim() || 'https://hacker-news.firebaseio.com/v0').replace(/\/+$/, ''),
      cacheTtlMs: num(env.HN_CACHE_SECONDS, 600, problems, 'HN_CACHE_SECONDS', 120) * 1000,
      retryAfterFailureMs: num(env.HN_RETRY_SECONDS, 120, problems, 'HN_RETRY_SECONDS', 60) * 1000,
      timeoutMs: num(env.HN_TIMEOUT_SECONDS, 8, problems, 'HN_TIMEOUT_SECONDS', 1) * 1000,
      limit: Math.round(num(env.HN_ITEMS, 10, problems, 'HN_ITEMS', 1)),
    },
    rhine: {
      baseUrl: (env.RHINE_API_URL?.trim() || 'https://www.pegelonline.wsv.de/webservices/rest-api/v2').replace(/\/+$/, ''),
      station: env.RHINE_STATION?.trim() || 'KÖLN',
      // Messwerte kommen alle 15 Minuten – öfter abzurufen bringt nichts
      cacheTtlMs: num(env.RHINE_CACHE_SECONDS, 900, problems, 'RHINE_CACHE_SECONDS', 300) * 1000,
      retryAfterFailureMs: num(env.RHINE_RETRY_SECONDS, 300, problems, 'RHINE_RETRY_SECONDS', 60) * 1000,
      timeoutMs: num(env.RHINE_TIMEOUT_SECONDS, 10, problems, 'RHINE_TIMEOUT_SECONDS', 1) * 1000,
    },
    flights: {
      enabled: bool(env.FLIGHTS_ENABLED, true),
      baseUrl: (env.OPENSKY_API_URL?.trim() || 'https://opensky-network.org/api').replace(/\/+$/, ''),
      tokenUrl:
        env.OPENSKY_TOKEN_URL?.trim() || 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token',
      clientId: env.OPENSKY_CLIENT_ID?.trim() || null,
      clientSecret: env.OPENSKY_CLIENT_SECRET?.trim() || null,
      // Köln/Bonn mit Anflügen auf CGN – klein genug für 1 Credit je Abruf
      bbox: [50.78, 6.7, 51.1, 7.3],
      // Ohne Konto 400 Credits am Tag → höchstens alle 216 s; mit Konto 4000 → alle 30 s
      cacheTtlMs:
        num(
          env.FLIGHTS_CACHE_SECONDS,
          env.OPENSKY_CLIENT_ID?.trim() ? 30 : 240,
          problems,
          'FLIGHTS_CACHE_SECONDS',
          env.OPENSKY_CLIENT_ID?.trim() ? 25 : 220,
        ) * 1000,
      retryAfterFailureMs: num(env.FLIGHTS_RETRY_SECONDS, 300, problems, 'FLIGHTS_RETRY_SECONDS', 60) * 1000,
      timeoutMs: num(env.FLIGHTS_TIMEOUT_SECONDS, 10, problems, 'FLIGHTS_TIMEOUT_SECONDS', 1) * 1000,
    },
    home: { lat: num(env.HOME_LAT, 50.9375, problems, 'HOME_LAT', -90), lon: num(env.HOME_LON, 6.9736, problems, 'HOME_LON', -180) },
    airspace: {
      enabled: bool(env.AIRSPACE_ENABLED, true),
      fiUrl: (env.ADSBFI_API_URL?.trim() || 'https://opendata.adsb.fi/api/v3').replace(/\/+$/, ''),
      lolUrl: (env.ADSB_API_URL?.trim() || 'https://api.adsb.lol/v2').replace(/\/+$/, ''),
      lat: 51.2,
      lon: 10.4,
      // Mehr erlauben adsb.fi und adsb.lol je Abruf nicht; von der Landesmitte aus reicht es für ganz Deutschland
      radiusNm: 250,
      photoUrl: 'https://airport-data.com/api/ac_thumb.json',
      photoRegistryUrl: 'https://api.adsbdb.com/v0/aircraft',
      listUrl: env.AIRCRAFT_LIST_URL?.trim() || 'https://raw.githubusercontent.com/sdr-enthusiasts/plane-alert-db/main/plane-alert-db.csv',
      // etwas kürzer als der Takt der großen Karte (10 s), sonst bekommt jede zweite Abfrage den alten Stand
      cacheTtlMs: num(env.AIRSPACE_CACHE_SECONDS, 8, problems, 'AIRSPACE_CACHE_SECONDS', 5) * 1000,
      retryAfterFailureMs: num(env.AIRSPACE_RETRY_SECONDS, 60, problems, 'AIRSPACE_RETRY_SECONDS', 30) * 1000,
      timeoutMs: num(env.AIRSPACE_TIMEOUT_SECONDS, 10, problems, 'AIRSPACE_TIMEOUT_SECONDS', 1) * 1000,
    },
    hazards: {
      enabled: bool(env.HAZARDS_ENABLED, true),
      dwdUrl: env.DWD_WFS_URL?.trim() || 'https://maps.dwd.de/geoserver/dwd/ows',
      emscUrl: env.EMSC_API_URL?.trim() || 'https://www.seismicportal.eu/fdsnws/event/1/query',
      bfsUrl: env.BFS_WFS_URL?.trim() || 'https://www.imis.bfs.de/ogc/opendata/ows',
      ninaUrl: env.NINA_API_URL?.trim() || 'https://warnung.bund.de/api31',
      // wie REGION in scripts/build-map.mjs und src/map/geo.ts
      bbox: [47.2, 4.6, 55.1, 15.1],
      retryAfterFailureMs: num(env.HAZARDS_RETRY_SECONDS, 90, problems, 'HAZARDS_RETRY_SECONDS', 60) * 1000,
      timeoutMs: num(env.HAZARDS_TIMEOUT_SECONDS, 15, problems, 'HAZARDS_TIMEOUT_SECONDS', 1) * 1000,
    },
    internet: {
      enabled: bool(env.INTERNET_ENABLED, true),
      atlasUrl: (env.RIPE_ATLAS_API_URL?.trim() || 'https://atlas.ripe.net/api/v2').replace(/\/+$/, ''),
      iodaUrl: (env.IODA_API_URL?.trim() || 'https://api.ioda.inetintel.cc.gatech.edu/v2').replace(/\/+$/, ''),
      lat: 50.9375,
      lon: 6.9736,
      radiusKm: 50,
      retryAfterFailureMs: num(env.INTERNET_RETRY_SECONDS, 240, problems, 'INTERNET_RETRY_SECONDS', 60) * 1000,
      timeoutMs: num(env.INTERNET_TIMEOUT_SECONDS, 15, problems, 'INTERNET_TIMEOUT_SECONDS', 1) * 1000,
    },
    ticker: {
      feedUrl: env.TICKER_FEED_URL?.trim() || 'https://feed.ksta.de/feed/rss/koeln/index.rss',
      // Der Feed ist ca. 0,5 MB groß – nicht öfter als alle 2 Minuten holen
      cacheTtlMs: num(env.TICKER_CACHE_SECONDS, 300, problems, 'TICKER_CACHE_SECONDS', 120) * 1000,
      retryAfterFailureMs: num(env.TICKER_RETRY_SECONDS, 120, problems, 'TICKER_RETRY_SECONDS', 60) * 1000,
      timeoutMs: num(env.TICKER_TIMEOUT_SECONDS, 10, problems, 'TICKER_TIMEOUT_SECONDS', 1) * 1000,
      limit: Math.round(num(env.TICKER_ITEMS, 20, problems, 'TICKER_ITEMS', 1)),
      maxAgeMs: num(env.TICKER_MAX_AGE_HOURS, 36, problems, 'TICKER_MAX_AGE_HOURS', 1) * 3_600_000,
    },
    tv: {
      senVideoId: env.TV_SEN_VIDEO_ID?.trim() || 'fO9e9jnhYK8',
      nasaVideoId: env.TV_NASA_VIDEO_ID?.trim() || 'ROboUHfPUrU',
      youtubeApiKey: env.YOUTUBE_API_KEY?.trim() || null,
      youtubeReferer: env.YOUTUBE_REFERER?.trim() || null,
      ll2BaseUrl: (env.LL2_API_URL?.trim() || 'https://ll.thespacedevs.com/2.3.0').replace(/\/+$/, ''),
      upcomingIntervalMs: num(env.LL2_UPCOMING_SECONDS, 900, problems, 'LL2_UPCOMING_SECONDS', 600) * 1000,
      previousIntervalMs: num(env.LL2_PREVIOUS_SECONDS, 3600, problems, 'LL2_PREVIOUS_SECONDS', 1800) * 1000,
      maxLl2RequestsPerHour: Math.floor(num(env.LL2_MAX_REQUESTS_PER_HOUR, 12, problems, 'LL2_MAX_REQUESTS_PER_HOUR', 1)),
      youtubeIntervalMs: num(env.YOUTUBE_CHECK_SECONDS, 900, problems, 'YOUTUBE_CHECK_SECONDS', 300) * 1000,
      youtubeLiveIntervalMs: num(env.YOUTUBE_LIVE_CHECK_SECONDS, 60, problems, 'YOUTUBE_LIVE_CHECK_SECONDS', 30) * 1000,
      timeoutMs: num(env.TV_TIMEOUT_SECONDS, 15, problems, 'TV_TIMEOUT_SECONDS', 1) * 1000,
    },
    controlCenter:
      env.CONTROL_CENTER_URL?.trim() && env.CONTROL_CENTER_TOKEN?.trim()
        ? {
            url: env.CONTROL_CENTER_URL.trim(),
            headerName: env.CONTROL_CENTER_HEADER?.trim() || 'futurerunner',
            token: env.CONTROL_CENTER_TOKEN.trim(),
            // Notion-Abfrage über n8n dauert einige Sekunden – nicht öfter als jede Minute
            cacheTtlMs: num(env.CONTROL_CENTER_CACHE_SECONDS, 300, problems, 'CONTROL_CENTER_CACHE_SECONDS', 60) * 1000,
            retryAfterFailureMs: num(env.CONTROL_CENTER_RETRY_SECONDS, 120, problems, 'CONTROL_CENTER_RETRY_SECONDS', 30) * 1000,
            timeoutMs: num(env.CONTROL_CENTER_TIMEOUT_SECONDS, 25, problems, 'CONTROL_CENTER_TIMEOUT_SECONDS', 1) * 1000,
          }
        : null,
    socialDemoMode: bool(env.SOCIAL_DEMO_MODE, false),
    stats: {
      poll: bool(env.STATS_POLL, true),
      pollIntervalMs: num(env.STATS_POLL_SECONDS, 900, problems, 'STATS_POLL_SECONDS', 300) * 1000,
    },
    social: {
      cacheTtlMs: num(env.SOCIAL_CACHE_SECONDS, 900, problems, 'SOCIAL_CACHE_SECONDS', 300) * 1000,
      retryAfterFailureMs: num(env.SOCIAL_RETRY_SECONDS, 300, problems, 'SOCIAL_RETRY_SECONDS', 60) * 1000,
      tiktok: env.TIKTOK_ACCOUNT?.trim()
        ? {
            account: env.TIKTOK_ACCOUNT.trim(),
            timeoutMs: num(env.TIKTOK_TIMEOUT_SECONDS, 15, problems, 'TIKTOK_TIMEOUT_SECONDS', 1) * 1000,
          }
        : null,
      instagram: env.INSTAGRAM_ACCOUNT?.trim()
        ? {
            account: env.INSTAGRAM_ACCOUNT.trim(),
            timeoutMs: num(env.INSTAGRAM_TIMEOUT_SECONDS, 15, problems, 'INSTAGRAM_TIMEOUT_SECONDS', 1) * 1000,
          }
        : null,
    },
    staticDir,
    logLevel: env.LOG_LEVEL?.trim() || 'info',
  };

  for (const [name, id] of [['TV_SEN_VIDEO_ID', config.tv.senVideoId], ['TV_NASA_VIDEO_ID', config.tv.nasaVideoId]] as const) {
    if (!/^[\w-]{11}$/.test(id)) problems.push(`${name} ist keine YouTube-Video-ID (11 Zeichen, ist: "${id}")`);
  }
  if (config.social.tiktok && !normalizeTikTokAccount(config.social.tiktok.account)) {
    problems.push(`TIKTOK_ACCOUNT ist kein gültiger TikTok-Name (ist: "${config.social.tiktok.account}")`);
  }
  if (config.social.instagram && !normalizeInstagramAccount(config.social.instagram.account)) {
    problems.push(`INSTAGRAM_ACCOUNT ist kein gültiger Instagram-Name (ist: "${config.social.instagram.account}")`);
  }
  // Free-Tier der Launch Library: 15 Anfragen pro Stunde für alle Endpunkte zusammen
  if (config.tv.maxLl2RequestsPerHour > 15) problems.push('LL2_MAX_REQUESTS_PER_HOUR darf höchstens 15 sein (Limit der Launch Library)');
  if (config.news.limit > 30) problems.push('HN_ITEMS darf höchstens 30 sein (jeder Beitrag ist ein eigener Abruf)');

  try {
    if (new URL(config.ticker.feedUrl).protocol !== 'https:') problems.push('TICKER_FEED_URL muss mit https:// beginnen');
  } catch {
    problems.push(`TICKER_FEED_URL ist keine gültige URL ("${config.ticker.feedUrl}")`);
  }
  if (config.ticker.limit > 50) problems.push('TICKER_ITEMS darf höchstens 50 sein');

  if (!env.CONTROL_CENTER_URL?.trim() !== !env.CONTROL_CENTER_TOKEN?.trim()) {
    problems.push('CONTROL_CENTER_URL und CONTROL_CENTER_TOKEN nur gemeinsam setzen');
  }
  if (config.controlCenter) {
    try {
      if (new URL(config.controlCenter.url).protocol !== 'https:') problems.push('CONTROL_CENTER_URL muss mit https:// beginnen');
    } catch {
      problems.push('CONTROL_CENTER_URL ist keine gültige URL');
    }
    if (!/^[A-Za-z0-9-]+$/.test(config.controlCenter.headerName)) problems.push('CONTROL_CENTER_HEADER ist kein gültiger Header-Name');
  }

  if (!config.flights.clientId !== !config.flights.clientSecret) {
    problems.push('OPENSKY_CLIENT_ID und OPENSKY_CLIENT_SECRET nur gemeinsam setzen');
  }

  if (Boolean(env.HOME_LAT?.trim()) !== Boolean(env.HOME_LON?.trim())) problems.push('HOME_LAT und HOME_LON nur gemeinsam setzen');
  if (config.home.lat > 90 || config.home.lon > 180) problems.push('HOME_LAT darf höchstens 90, HOME_LON höchstens 180 sein');
  if (problems.length) throw new ConfigError(problems);
  return config;
}
