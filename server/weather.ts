import type { CurrentWeather, DayForecast, SnowOutlook, WeatherCondition, WeatherPayload } from '../shared/types.js';

export const TIMEZONE = 'Europe/Berlin';
export const LOCATION = { name: 'Köln-Deutz', latitude: 50.9375, longitude: 6.9736, timezone: TIMEZONE };
const FORECAST_DAYS = 16;
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);

// ── WMO-Wettercodes → Text und ruhige Szenenzustände ──────────────────────

const WMO: Record<number, [WeatherCondition, string]> = {
  0: ['clear', 'Klar'],
  1: ['clear', 'Überwiegend klar'],
  2: ['partly', 'Teilweise bewölkt'],
  3: ['cloudy', 'Bedeckt'],
  45: ['fog', 'Nebel'],
  48: ['fog', 'Nebel mit Reif'],
  51: ['drizzle', 'Leichter Niesel'],
  53: ['drizzle', 'Niesel'],
  55: ['drizzle', 'Dichter Niesel'],
  56: ['sleet', 'Gefrierender Niesel'],
  57: ['sleet', 'Starker gefrierender Niesel'],
  61: ['rain', 'Leichter Regen'],
  63: ['rain', 'Regen'],
  65: ['rain', 'Starker Regen'],
  66: ['sleet', 'Gefrierender Regen'],
  67: ['sleet', 'Starker gefrierender Regen'],
  71: ['snow', 'Leichter Schneefall'],
  73: ['snow', 'Schneefall'],
  75: ['snow', 'Starker Schneefall'],
  77: ['snow', 'Schneegriesel'],
  80: ['rain', 'Leichte Regenschauer'],
  81: ['rain', 'Regenschauer'],
  82: ['rain', 'Heftige Regenschauer'],
  85: ['snow', 'Leichte Schneeschauer'],
  86: ['snow', 'Starke Schneeschauer'],
  95: ['storm', 'Gewitter'],
  96: ['storm', 'Gewitter mit Hagel'],
  99: ['storm', 'Schweres Gewitter mit Hagel'],
};

export function describeCode(code: number): { condition: WeatherCondition; label: string } {
  const entry = WMO[code];
  return entry ? { condition: entry[0], label: entry[1] } : { condition: 'cloudy', label: 'Unbekannt' };
}

/** Kalenderdatum (YYYY-MM-DD) in Europe/Berlin. */
export function berlinDate(epochMs: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(epochMs);
}

// ── Open-Meteo-Antwort ────────────────────────────────────────────────────

interface OpenMeteoResponse {
  utc_offset_seconds: number;
  current: {
    time: string;
    temperature_2m: number;
    apparent_temperature: number;
    relative_humidity_2m: number;
    weather_code: number;
    wind_speed_10m: number;
    wind_direction_10m: number;
    precipitation: number;
    snowfall: number;
    is_day: number;
  };
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_sum: number[];
    precipitation_probability_max: (number | null)[];
    snowfall_sum: (number | null)[];
    sunrise: string[];
    sunset: string[];
  };
}

export function buildRequestUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set('latitude', String(LOCATION.latitude));
  url.searchParams.set('longitude', String(LOCATION.longitude));
  url.searchParams.set('timezone', TIMEZONE);
  url.searchParams.set('forecast_days', String(FORECAST_DAYS));
  url.searchParams.set('wind_speed_unit', 'kmh');
  url.searchParams.set(
    'current',
    'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,precipitation,snowfall,is_day',
  );
  url.searchParams.set(
    'daily',
    'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,snowfall_sum,sunrise,sunset',
  );
  return url.toString();
}

/** Lokale Open-Meteo-Zeit ("2026-11-25T20:45") + Offset → ISO mit Offset. */
function localToIso(local: string, offsetSeconds: number): string {
  const sign = offsetSeconds >= 0 ? '+' : '-';
  const abs = Math.abs(offsetSeconds);
  const hh = String(Math.floor(abs / 3600)).padStart(2, '0');
  const mm = String(Math.floor((abs % 3600) / 60)).padStart(2, '0');
  const withSeconds = local.length === 16 ? `${local}:00` : local;
  return `${withSeconds}${sign}${hh}:${mm}`;
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Prüft die Struktur der Anbieterantwort, bevor sie gespeichert wird. */
export function validateResponse(data: unknown): OpenMeteoResponse {
  const d = data as Partial<OpenMeteoResponse> | null;
  const c = d?.current;
  const daily = d?.daily;
  const ok =
    d &&
    isNum(d.utc_offset_seconds) &&
    c &&
    typeof c.time === 'string' &&
    isNum(c.temperature_2m) &&
    isNum(c.weather_code) &&
    daily &&
    Array.isArray(daily.time) &&
    daily.time.length >= 5 &&
    ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'snowfall_sum'].every((k) =>
      Array.isArray((daily as Record<string, unknown>)[k]),
    );
  if (!ok) throw new Error('Unerwartetes Antwortformat von Open-Meteo');
  return d as OpenMeteoResponse;
}

interface NormalizedSnapshot {
  current: CurrentWeather;
  allDays: DayForecast[];
  fetchedAt: number;
}

export function normalize(raw: OpenMeteoResponse, fetchedAt: number): NormalizedSnapshot {
  const c = raw.current;
  const off = raw.utc_offset_seconds;
  const cur = describeCode(c.weather_code);
  const current: CurrentWeather = {
    observedAt: localToIso(c.time, off),
    temperature: c.temperature_2m,
    apparentTemperature: c.apparent_temperature ?? c.temperature_2m,
    humidity: c.relative_humidity_2m ?? 0,
    windSpeed: c.wind_speed_10m ?? 0,
    windDirection: c.wind_direction_10m ?? 0,
    precipitation: c.precipitation ?? 0,
    snowfall: c.snowfall ?? 0,
    weatherCode: c.weather_code,
    condition: cur.condition,
    label: cur.label,
    isDay: c.is_day === 1,
  };

  const d = raw.daily;
  const allDays: DayForecast[] = d.time.map((date, i) => {
    const desc = describeCode(d.weather_code[i]);
    return {
      date,
      weatherCode: d.weather_code[i],
      condition: desc.condition,
      label: desc.label,
      tempMax: d.temperature_2m_max[i],
      tempMin: d.temperature_2m_min[i],
      precipitationSum: d.precipitation_sum?.[i] ?? 0,
      precipitationProbability: d.precipitation_probability_max?.[i] ?? null,
      snowfallSum: d.snowfall_sum[i] ?? 0,
      sunrise: d.sunrise?.[i] ? localToIso(d.sunrise[i], off) : null,
      sunset: d.sunset?.[i] ? localToIso(d.sunset[i], off) : null,
    };
  });

  return { current, allDays, fetchedAt };
}

function daysBetween(fromDate: string, toDate: string): number {
  return Math.round((Date.parse(`${toDate}T12:00:00Z`) - Date.parse(`${fromDate}T12:00:00Z`)) / 86_400_000);
}

export function findNextSnow(days: DayForecast[], today: string): SnowOutlook | null {
  for (const day of days) {
    if (day.date < today) continue;
    const amount = Math.round(day.snowfallSum * 10) / 10;
    if (amount >= 0.1 || SNOW_CODES.has(day.weatherCode)) {
      return {
        date: day.date,
        amountCm: amount >= 0.1 ? amount : null,
        probability: day.precipitationProbability,
        label: day.label,
        daysAhead: daysBetween(today, day.date),
      };
    }
  }
  return null;
}

/**
 * Baut die Antwort zum Zeitpunkt `now`. Die Tage werden erst hier ab „heute“
 * (Europe/Berlin) geschnitten, damit auch ein älterer Stand nach Mitternacht korrekt beginnt.
 */
export function toPayload(snap: NormalizedSnapshot, now: number, stale: boolean, staleReason: string | null): WeatherPayload {
  const today = berlinDate(now);
  const upcoming = snap.allDays.filter((day) => day.date >= today);
  return {
    location: LOCATION,
    today,
    current: snap.current,
    days: upcoming.slice(0, 5),
    nextSnow: findNextSnow(upcoming, today),
    snowHorizonDays: upcoming.length,
    fetchedAt: new Date(snap.fetchedAt).toISOString(),
    stale,
    staleReason,
    source: 'Open-Meteo',
  };
}

// ── Dienst mit kurzem Speicher-Cache ──────────────────────────────────────

export class WeatherUnavailableError extends Error {}

export interface WeatherServiceOptions {
  baseUrl: string;
  cacheTtlMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { warn: (obj: object, msg: string) => void; info: (obj: object, msg: string) => void };
}

export class WeatherService {
  private snapshot: NormalizedSnapshot | null = null;
  private lastFailure: { at: number; reason: string } | null = null;
  private inflight: Promise<void> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: WeatherServiceOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async get(): Promise<WeatherPayload> {
    const now = this.now();
    const fresh = this.snapshot && now - this.snapshot.fetchedAt < this.opts.cacheTtlMs;
    const coolingDown = this.lastFailure && now - this.lastFailure.at < this.opts.retryAfterFailureMs;

    if (!fresh && !coolingDown) {
      this.inflight ??= this.refresh().finally(() => {
        this.inflight = null;
      });
      await this.inflight;
    }

    const at = this.now();
    if (this.snapshot) {
      const isFresh = at - this.snapshot.fetchedAt < this.opts.cacheTtlMs;
      const stale = !isFresh && this.lastFailure !== null;
      return toPayload(this.snapshot, at, stale, stale ? this.lastFailure!.reason : null);
    }
    throw new WeatherUnavailableError(this.lastFailure?.reason ?? 'Noch keine Wetterdaten vorhanden');
  }

  private async refresh(): Promise<void> {
    // Jeder echte Abruf beim Anbieter wird protokolliert – so bleibt die Abrufrate nachvollziehbar.
    this.opts.log?.info({ provider: 'open-meteo' }, 'Externer Abruf');
    try {
      const res = await this.fetchImpl(buildRequestUrl(this.opts.baseUrl), {
        signal: AbortSignal.timeout(this.opts.timeoutMs),
        headers: { accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`Open-Meteo antwortet mit HTTP ${res.status}`);
      const raw = validateResponse(await res.json());
      this.snapshot = normalize(raw, this.now());
      this.lastFailure = null;
    } catch (err) {
      const reason = describeFailure(err);
      this.lastFailure = { at: this.now(), reason };
      this.opts.log?.warn({ reason }, 'Wetterabruf fehlgeschlagen');
    }
  }
}

function describeFailure(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'Zeitüberschreitung beim Wetteranbieter';
    if (err.message.startsWith('Open-Meteo') || err.message.startsWith('Unerwartetes')) return err.message;
  }
  return 'Wetteranbieter nicht erreichbar';
}
