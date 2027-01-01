import type { AircraftPhoto, AirspacePayload, ApiError, ControlCenterPayload, FlightsPayload, HazardsPayload, InternetPayload, NewsPayload, RadarPayload, RhinePayload, SessionInfo, SocialPayload, StatsPayload, TickerPayload, TvPayload, WeatherPayload } from '../shared/types';

/** Sitzung fehlt oder ist abgelaufen. */
export class UnauthorizedError extends Error {}

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ApiError | null,
  ) {
    super(body?.message ?? `HTTP ${status}`);
  }
}

/** Hängende Verbindungen gelten als Fehler, sonst bliebe ein alter Stand unbemerkt. */
const TIMEOUT_MS = 30_000;

/** Wie AbortSignal.timeout, das ältere Tablets nicht kennen (Safari vor 16, Chrome vor 103). */
function timeoutSignal(): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), TIMEOUT_MS);
  return controller.signal;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      signal: timeoutSignal(),
      ...init,
      headers: {
        accept: 'application/json',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    });
  } catch {
    throw new ApiRequestError(0, { error: 'network', message: 'Server nicht erreichbar' });
  }
  if (res.status === 401 && path !== '/api/login' && path !== '/api/display-login') throw new UnauthorizedError();
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) throw new ApiRequestError(res.status, body as ApiError | null);
  // Verbindung mitten in der Antwort abgerissen: nicht als leeren Stand übernehmen
  if (body === null) throw new ApiRequestError(0, { error: 'network', message: 'Server nicht erreichbar' });
  return body as T;
}

export const api = {
  session: () => call<SessionInfo>('/api/session'),
  login: (password: string) => call<SessionInfo>('/api/login', { method: 'POST', body: JSON.stringify({ password }) }),
  displayLogin: (key: string) => call<SessionInfo>('/api/display-login', { method: 'POST', body: JSON.stringify({ key }) }),
  displayKey: () => call<{ key: string }>('/api/display-key'),
  logout: () => call<void>('/api/logout', { method: 'POST' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    call<void>('/api/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) }),
  weather: () => call<WeatherPayload>('/api/weather'),
  social: () => call<SocialPayload>('/api/social'),
  news: () => call<NewsPayload>('/api/news'),
  ticker: () => call<TickerPayload>('/api/ticker'),
  rhine: () => call<RhinePayload>('/api/rhine'),
  controlCenter: () => call<ControlCenterPayload>('/api/control-center'),
  flights: () => call<FlightsPayload>('/api/flights'),
  airspace: () => call<AirspacePayload>('/api/airspace'),
  aircraftPhoto: (id: string, registration: string) => call<{ photo: AircraftPhoto | null }>(`/api/aircraft-photo/${id}/${encodeURIComponent(registration)}`),
  hazards: () => call<HazardsPayload>('/api/hazards'),
  internet: () => call<InternetPayload>('/api/internet'),
  radar: () => call<RadarPayload>('/api/radar'),
  stats: (days: number) => call<StatsPayload>(`/api/stats?days=${days}`),
  tv: () => call<TvPayload>('/api/tv'),
};
