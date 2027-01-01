/**
 * Gemeinsame Datenformate für Server und Frontend.
 * Diese Datei darf nur Typen enthalten – keine Werte, keine Geheimnisse.
 */

// ── Wetter ───────────────────────────────────────────────────────────────

/** Ruhige visuelle Zustände, in die WMO-Wettercodes übersetzt werden. */
export type WeatherCondition =
  | 'clear'
  | 'partly'
  | 'cloudy'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'sleet'
  | 'snow'
  | 'storm';

export interface CurrentWeather {
  /** ISO-Zeitpunkt der Messung (mit Offset). */
  observedAt: string;
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  windSpeed: number;
  windDirection: number;
  precipitation: number;
  snowfall: number;
  weatherCode: number;
  condition: WeatherCondition;
  label: string;
  isDay: boolean;
}

export interface DayForecast {
  /** Kalenderdatum in Europe/Berlin, YYYY-MM-DD. */
  date: string;
  weatherCode: number;
  condition: WeatherCondition;
  label: string;
  tempMax: number;
  tempMin: number;
  precipitationSum: number;
  precipitationProbability: number | null;
  /** Neuschnee in cm (Open-Meteo snowfall_sum). */
  snowfallSum: number;
  sunrise: string | null;
  sunset: string | null;
}

export interface SnowOutlook {
  date: string;
  /** Erwartete Menge in cm; null, wenn nur der Wettercode Schnee meldet. */
  amountCm: number | null;
  probability: number | null;
  label: string;
  /** Tage ab heute (0 = heute). */
  daysAhead: number;
}

export interface WeatherPayload {
  location: { name: string; latitude: number; longitude: number; timezone: string };
  /** Heutiges Datum in Europe/Berlin zum Zeitpunkt der Antwort. */
  today: string;
  current: CurrentWeather;
  /** Fünf Tage ab heute. */
  days: DayForecast[];
  nextSnow: SnowOutlook | null;
  /** Wie weit die Schneesuche reicht (Tage). */
  snowHorizonDays: number;
  /** Letzter erfolgreicher Abruf beim Anbieter (ISO). */
  fetchedAt: string;
  /** true, wenn der Anbieter gerade nicht erreichbar ist und der letzte Stand gezeigt wird. */
  stale: boolean;
  staleReason: string | null;
  source: 'Open-Meteo';
}

export interface ApiError {
  error: string;
  message: string;
  retryAfterSeconds?: number;
  attemptsRemaining?: number;
}

// ── Social ───────────────────────────────────────────────────────────────

export type SocialPlatform = 'instagram' | 'tiktok';

export type SocialConnectionStatus = 'not_connected' | 'connected' | 'demo' | 'error';

/** Woher eine Kennzahl stammt. n8n und direkte APIs werden später ergänzt. */
export type SocialSource = 'none' | 'demo' | 'api' | 'n8n';

/**
 * Gemeinsames Format für alle Social-Anbieter.
 * Jeder künftige Anbieter (direkte API oder n8n-Webhook) liefert genau dieses Objekt.
 */
export interface SocialMetric {
  platform: SocialPlatform;
  /** Kontoname inkl. @, null wenn nicht verbunden. */
  account: string | null;
  followers: number | null;
  /** Gesamt-Likes des Kontos (z. B. TikTok „Herzen“), null wenn nicht verfügbar. */
  likes: number | null;
  /** Zeitpunkt, zu dem die Zahl beim Anbieter erhoben wurde (ISO), null wenn unbekannt. */
  timestamp: string | null;
  status: SocialConnectionStatus;
  source: SocialSource;
  /** Kurzer Hinweis für die Anzeige, z. B. Fehlerursache. */
  message: string | null;
}

export interface SocialPayload {
  demoMode: boolean;
  items: SocialMetric[];
  generatedAt: string;
  /** Änderung seit Tagesbeginn je Kennzahl, Schlüssel „instagram:followers“, „tiktok:likes“ … */
  dayDelta?: Record<string, number>;
}

// ── Verlauf der Kennzahlen (/api/stats) ─────────────────────────────────

/** Ein aufgezeichneter Kalendertag (Europe/Berlin). Tage ohne Aufzeichnung fehlen. */
export interface StatsDayPoint {
  date: string;
  /** Letzter Wert vor Mitternacht; nach einer Aufzeichnungspause der erste Wert des Tages. */
  start: number;
  end: number;
  min: number;
  max: number;
  delta: number;
}

/** Höchst- bzw. Tiefststand über die gesamte Aufzeichnung, mit dem ersten Tag, an dem er erreicht wurde. */
export interface StatsRecord {
  value: number;
  date: string;
}

export interface StatsMetric {
  current: number;
  /** Beginn der Aufzeichnung (YYYY-MM-DD). */
  since: string;
  high: StatsRecord;
  low: StatsRecord;
  days: StatsDayPoint[];
}

export interface StatsPayload {
  days: number;
  metrics: Record<string, StatsMetric>;
}

/** „display“: Wandbildschirm per Link, sieht nur die Präsentation. */
export type SessionRole = 'full' | 'display';

export interface SessionInfo {
  authenticated: true;
  role: SessionRole;
  expiresAt: string;
  /** Der Link zur Präsentation ist eingerichtet und diese Sitzung darf ihn sehen. */
  displayLink: boolean;
  /** Zuhause auf der Lagekarte; nur mit Sitzung, damit es nicht im öffentlichen Bundle steht. */
  home: { lat: number; lon: number };
}

/** Ein Beitrag von Hacker News im eigenen Format. */
export interface NewsItem {
  id: number;
  /** Platz in den Top Stories (1 = oben). */
  rank: number;
  title: string;
  /** Externer Link (nur http/https); null bei „Ask HN“ u. Ä. */
  url: string | null;
  domain: string | null;
  score: number;
  comments: number;
  by: string | null;
  postedAt: string | null;
  discussionUrl: string;
}

// ── Rheinpegel Köln ──────────────────────────────────────────────────────

export type RhineTrend = 'steigend' | 'fallend' | 'gleich';
/** Einordnung von PEGELONLINE (stateMnwMhw): Niedrig-, Normal-, Hochwasser. */
export type RhineState = 'low' | 'normal' | 'high' | 'unknown';
/** Kölner Hochwassermarke I (620 cm) bzw. II (830 cm) erreicht. */
export type RhineAlert = null | 'mark1' | 'mark2';

export interface RhinePoint {
  t: string;
  /** Wasserstand in cm. */
  v: number;
}

export interface RhinePayload {
  source: string;
  station: string;
  /** Wasserstand in cm am Pegel. */
  levelCm: number;
  measuredAt: string;
  trend: RhineTrend;
  /** Änderung in cm pro Stunde über die letzten 3 h; null bei zu kurzer Reihe. */
  trendCmPerHour: number | null;
  /** Stündliche Werte der letzten 48 h, älteste zuerst. */
  history: RhinePoint[];
  waterTempC: number | null;
  dischargeM3s: number | null;
  state: RhineState;
  alert: RhineAlert;
  fetchedAt: string;
  stale: boolean;
  staleReason: string | null;
}

// ── Control Center (FW+ Kennzahlen über n8n) ─────────────────────────────

export interface ControlCenterStorage {
  /** Systemname, z. B. „FWP App V3“ */
  system: string;
  freeGb: number;
  usedGb: number;
  totalGb: number;
  /** Belegt in Prozent (0–100); null, wenn die Gesamtgröße unbekannt ist */
  usagePercent: number | null;
  /** Letzte Aktualisierung des Messwerts (ISO) */
  updatedAt: string | null;
}

export interface ControlCenterPayload {
  source: string;
  /** Zeitpunkt, zu dem n8n die Werte berechnet hat (ISO) */
  generatedAt: string;
  work: {
    /** Tasks „Not started“ oder „In progress“ */
    open: number;
    /** Neu angelegt in den letzten 7 Tagen */
    new7d: number;
    /** Erledigt in den letzten 7 Tagen */
    done7d: number;
    total: number;
    /** Offene IT-Tickets (Zammad) gesamt und je Quelle */
    ticketsOpen: number;
    ticketsBySource: { source: string; count: number }[];
  };
  storage: ControlCenterStorage[];
  /** Änderung seit Tagesbeginn: „open“, „tickets“, „done7d“ */
  dayDelta?: Record<string, number>;
  fetchedAt: string;
  stale: boolean;
  staleReason: string | null;
}

// ── Flugverkehr über Köln ────────────────────────────────────────────────

export interface Flight {
  /** ICAO-24-Bit-Adresse (hex). */
  id: string;
  callsign: string | null;
  lat: number;
  lon: number;
  /** Höhe in m (geometrisch, sonst barometrisch). */
  altM: number;
  /** Geschwindigkeit über Grund in m/s. */
  speedMs: number;
  /** Kurs in Grad (0 = Nord, im Uhrzeigersinn). */
  trackDeg: number;
  /** Steig-/Sinkrate in m/s. */
  verticalMs: number;
  /** Zeitpunkt der Position. */
  at: string;
}

export interface FlightsPayload {
  source: string;
  flights: Flight[];
  /** So oft holt der Server neue Positionen (dazwischen weiterrechnen). */
  pollSeconds: number;
  fetchedAt: string;
  stale: boolean;
  staleReason: string | null;
}

// ── Köln-Ticker ──────────────────────────────────────────────────────────

export interface TickerItem {
  /** guid aus dem Feed (sonst die URL). */
  id: string;
  title: string;
  /** Artikel auf ksta.de (nur https). */
  url: string;
  /** Ressort bzw. Stadtbezirk, z. B. „Köln“, „Ehrenfeld“, „Sport“. */
  section: string;
  publishedAt: string;
  /** Hinter der Bezahlschranke (KStA+). */
  paid: boolean;
}

export interface TickerPayload {
  source: string;
  sourceUrl: string;
  items: TickerItem[];
  fetchedAt: string;
  stale: boolean;
  staleReason: string | null;
}

export interface NewsPayload {
  source: string;
  items: NewsItem[];
  fetchedAt: string;
  stale: boolean;
  staleReason: string | null;
}

// ── Orbit TV ────────────────────────────────────────────────────────────

export type TvWebcastKind = 'youtube' | 'x' | 'other';

export interface TvWebcast {
  url: string;
  kind: TvWebcastKind;
  /** Nur bei YouTube-Links mit erkennbarer Video-ID. */
  videoId: string | null;
  /** Nur bei X-Broadcasts (x.com/i/broadcasts/…). */
  broadcastId: string | null;
  publisher: string | null;
  title: string | null;
  language: string | null;
  /** Kleinere Zahl = bevorzugt (Launch Library). */
  priority: number;
}

export interface TvLaunch {
  id: string;
  name: string;
  mission: string | null;
  rocket: string | null;
  provider: string | null;
  /** Start von SpaceX – hat im Programm Vorrang. */
  spacex: boolean;
  location: string | null;
  net: string;
  /** Genauigkeit des Termins laut Launch Library: 0 Sekunde, 1 Minute, 2 Stunde, … 7 Monat. */
  precision: { id: number; name: string } | null;
  /** Termin ist nur grob bekannt oder noch unbestätigt. */
  estimated: boolean;
  /** Termin wurde seit der ersten Beobachtung nach hinten verschoben. */
  delayed: boolean;
  /** Frühester beobachteter Termin, falls verschoben. */
  previousNet: string | null;
  status: { id: number; abbrev: string; name: string };
  webcasts: TvWebcast[];
  webcastLive: boolean;
}

export type TvChannelStatus = 'unknown' | 'live' | 'offline' | 'blocked';

export interface TvChannel {
  key: 'sen' | 'nasa';
  name: string;
  videoId: string;
  watchUrl: string;
  channelUrl: string;
  /** Ergebnis der YouTube-Prüfung; ohne Schlüssel immer „unknown“. */
  status: TvChannelStatus;
}

/** Bestätigte, einbettbare Live-Übertragung zu einem Start. */
export interface TvLiveBroadcast {
  player: 'youtube' | 'x';
  /** YouTube-Video-ID bzw. X-Broadcast-ID. */
  videoId: string;
  launchId: string;
  launchName: string;
  spacex: boolean;
  title: string | null;
  publisher: string | null;
  startedAt: string;
  url: string;
}

export interface TvReplay {
  launch: TvLaunch;
  webcast: TvWebcast;
  /** true/false nach Prüfung bei YouTube bzw. X, null = ungeprüft. */
  embeddable: boolean | null;
}

export interface TvPayload {
  channels: TvChannel[];
  live: TvLiveBroadcast[];
  /** Starts, deren Übertragungsfenster gerade läuft (auch X und andere Anbieter). */
  onAir: TvLaunch[];
  /** Nächster SpaceX-Start; nur wenn keiner bekannt ist, der nächste Start überhaupt. */
  next: TvLaunch | null;
  upcoming: TvLaunch[];
  replay: TvReplay | null;
  youtube: { enabled: boolean; checkedAt: string | null; checkPhase: boolean; error: string | null };
  launches: { fetchedAt: string | null; stale: boolean; staleReason: string | null };
  generatedAt: string;
}

// ── Luftraum (Live-Karte) ────────────────────────────────────────────────

/** Wer fliegt: Polizei, Rettung (Luftrettung, Ambulanz), Militär, sonstige Behörde; alles Übrige gilt als zivil. */
export type AircraftKind = 'police' | 'rescue' | 'military' | 'state' | 'civil';

export interface Aircraft {
  /** ICAO-24-Bit-Adresse (hex). */
  id: string;
  callsign: string | null;
  /** Kennzeichen, z. B. „D-AIZC“. */
  registration: string | null;
  /** ICAO-Typkürzel, z. B. „A20N“. */
  type: string | null;
  helicopter: boolean;
  lat: number;
  lon: number;
  altM: number;
  speedMs: number;
  /** Kurs in Grad (0 = Nord, im Uhrzeigersinn). */
  trackDeg: number;
  verticalMs: number;
  kind: AircraftKind;
  /** Betreiber, soweit bekannt. */
  operator: string | null;
  /** Notfall-Transpondercode, sonst null. */
  emergency: 'hijack' | 'radio' | 'emergency' | null;
  /** Zeitpunkt der Position. */
  at: string;
}

/** Foto eines Flugzeugs; Fotograf und Link müssen genannt werden. */
export interface AircraftPhoto {
  /** Vorschaubild als data-URL. */
  image: string;
  link: string;
  photographer: string;
}

export interface AirspacePayload {
  source: string;
  /** Mittelpunkt und Umkreis der Abfrage. */
  center: { lat: number; lon: number; radiusKm: number };
  aircraft: Aircraft[];
  fetchedAt: string;
  stale: boolean;
  staleReason: string | null;
}

/** Regenradar des DWD: Zeitleiste, die Bilder liegen unter /api/radar/<id>. */
export interface RadarPayload {
  /** Neueste Messung. */
  reference: string;
  /** Grenzen der Bilder [Süd, West, Nord, Ost], Web-Mercator. */
  bounds: [number, number, number, number];
  /** minutes: Abstand zur neuesten Messung, größer 0 = Vorhersage. */
  frames: { minutes: number; at: string; id: string }[];
  fetchedAt: string;
  error: string | null;
}

// ── Lagedaten (weitere Ebenen der Live-Karte) ────────────────────────────

/** Eine Quelle mit eigenem Stand: Fällt sie aus, bleiben die anderen Ebenen nutzbar. */
export interface HazardSource<T> {
  items: T[];
  /** null = noch nie erfolgreich geholt. */
  fetchedAt: string | null;
  /** Grund des letzten Fehlschlags, sonst null. */
  error: string | null;
}

export interface WeatherWarning {
  id: string;
  /** z. B. „Windböen“ */
  event: string;
  /** DWD-Warnstufe: 1 gelb, 2 orange, 3 rot, 4 violett. */
  level: 1 | 2 | 3 | 4;
  onset: string;
  expires: string;
  description: string;
  /** Polygone → Ringe (außen, dann Löcher) → [lat, lon, lat, lon, …] */
  areas: number[][][];
}

/** Warnung des Bevölkerungsschutzes aus dem Datenbestand der Warn-App NINA. */
export interface CivilWarning {
  id: string;
  title: string;
  /** 1 Gefahreninformation, 2 Warnung, 3 Gefahr, 4 extreme Gefahr. */
  level: 1 | 2 | 3 | 4;
  onset: string;
  /** null = gilt, bis die Behörde sie aufhebt. */
  expires: string | null;
  sender: string;
  description: string | null;
  instruction: string | null;
  web: string | null;
  /** wie bei WeatherWarning */
  areas: number[][][];
}

export interface Earthquake {
  id: string;
  lat: number;
  lon: number;
  magnitude: number;
  depthKm: number | null;
  at: string;
}

export interface RadiationStation {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** Gamma-Ortsdosisleistung in µSv/h (Stundenmittel). */
  value: number;
  at: string;
}

/** Messpunkt von RIPE Atlas; der Standort ist auf etwa einen Kilometer verschleiert. */
export interface InternetProbe {
  id: string;
  lat: number;
  lon: number;
  asn: number | null;
  /** Name des Netzes, soweit bekannt. */
  network: string | null;
  /** Fest betriebener Messpunkt, meist im Rechenzentrum. */
  anchor: boolean;
  connected: boolean;
  /** Verbunden bzw. getrennt seit. */
  since: string;
}

/** Erreichbarkeit eines Bundeslands laut IODA. */
export interface RegionReach {
  name: string;
  at: string;
  /** Netzblöcke (/24), die auf Ping antworten. */
  blocks: number;
  /** Abweichung vom Mittelwert der letzten 24 Stunden. */
  changePercent: number;
}

export interface InternetPayload {
  probes: HazardSource<InternetProbe>;
  /** Höchstens ein Eintrag (Nordrhein-Westfalen). */
  region: HazardSource<RegionReach>;
}

export interface HazardsPayload {
  warnings: HazardSource<WeatherWarning>;
  nina: HazardSource<CivilWarning>;
  quakes: HazardSource<Earthquake>;
  radiation: HazardSource<RadiationStation>;
}
