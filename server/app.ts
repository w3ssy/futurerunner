import { setTimeout as sleep } from 'node:timers/promises';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import type { AppConfig } from './config.js';
import { LoginLimiter, sameSecret, SessionStore, type Session } from './auth.js';
import { hashPassword, verifyPassword } from './password.js';
import { PasswordStore } from './password-store.js';
import { join } from 'node:path';
import { WeatherService, WeatherUnavailableError } from './weather.js';
import { TvService } from './tv.js';
import { NewsService, NewsUnavailableError } from './news.js';
import { TickerService, TickerUnavailableError } from './ticker.js';
import { RhineService, RhineUnavailableError } from './rhine.js';
import { ControlCenterService, ControlCenterUnavailableError } from './controlCenter.js';
import { FlightsService, FlightsUnavailableError } from './flights.js';
import { HazardsService } from './hazards.js';
import { InternetService } from './internet.js';
import { RadarService, RadarUnavailableError } from './radar.js';
import { AircraftRegistry } from './aircraftRegistry.js';
import { AircraftPhotoService, AircraftPhotoUnavailableError } from './aircraftPhotos.js';
import { AirspaceService, AirspaceUnavailableError } from './airspace.js';
import { createSocialService, type SocialService } from './social.js';
import { recordControlCenter, recordSocial, StatsStore } from './stats.js';
import type { ApiError, SessionInfo, SessionRole, StatsPayload } from '../shared/types.js';

export const SESSION_COOKIE = 'fr_session';
/** Gleiche Untergrenze wie scripts/hash-password.mjs. */
export const MIN_PASSWORD_LENGTH = 12;

declare module 'fastify' {
  interface FastifyRequest {
    session: Session | null;
  }
}

export interface AppDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
  socialService?: SocialService;
  logger?: boolean;
}

const CSP = [
  "default-src 'self'",
  // Orbit TV: offizieller YouTube-Player (IFrame-API) im datensparsamen nocookie-Modus, X-Player für SpaceX
  "script-src 'self' https://www.youtube.com https://s.ytimg.com",
  "frame-src https://www.youtube-nocookie.com https://www.youtube.com https://studio.x.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://i.ytimg.com",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function apiError(reply: FastifyReply, status: number, body: ApiError) {
  return reply.code(status).send(body);
}

export async function buildApp(config: AppConfig, deps: AppDeps = {}) {
  const now = deps.now ?? Date.now;
  const app = Fastify({
    logger: deps.logger === false ? false : { level: config.logLevel },
    // Fastify akzeptiert zur Laufzeit auch eine Hop-Anzahl; die Typen kennen nur boolean/string.
    trustProxy: config.trustProxy as boolean | string,
    bodyLimit: 4 * 1024,
  });

  const sessions = new SessionStore(config.sessionTtlMs, now);
  const passwords = new PasswordStore(config.passwordHash, join(config.dataDir, 'password.json'), {
    now,
    onWarn: (msg) => app.log.warn(msg),
    // Passwort von außen gesetzt (set-password) → niemand bleibt mit dem alten Passwort angemeldet
    onExternalChange: () => {
      sessions.destroyAll();
      app.log.warn('Passwort wurde außerhalb der Oberfläche geändert – alle Sitzungen abgemeldet');
    },
  });
  if (passwords.resetFromEnv) {
    app.log.warn('DASHBOARD_PASSWORD_HASH wurde neu gesetzt – das zuvor gesetzte Passwort (password.json) ist verworfen');
  }
  const limiter = new LoginLimiter(config.login, now);
  const weather = new WeatherService({
    ...config.weather,
    fetchImpl: deps.fetchImpl,
    now,
    log: app.log,
  });
  const tv = new TvService({ ...config.tv, fetchImpl: deps.fetchImpl, now, log: app.log });
  const news = new NewsService({ ...config.news, fetchImpl: deps.fetchImpl, now, log: app.log });
  const ticker = new TickerService({ ...config.ticker, fetchImpl: deps.fetchImpl, now, log: app.log });
  const rhine = new RhineService({ ...config.rhine, fetchImpl: deps.fetchImpl, now, log: app.log });
  const controlCenter = config.controlCenter
    ? new ControlCenterService({ ...config.controlCenter, fetchImpl: deps.fetchImpl, now, log: app.log })
    : null;
  const flights = config.flights.enabled ? new FlightsService({ ...config.flights, fetchImpl: deps.fetchImpl, now, log: app.log }) : null;
  const registry = config.airspace.enabled
    ? new AircraftRegistry({
        file: join(config.dataDir, 'aircraft-registry.json'),
        url: config.airspace.listUrl,
        refreshMs: 7 * 86_400_000,
        retryAfterFailureMs: 3_600_000,
        timeoutMs: 30_000,
        fetchImpl: deps.fetchImpl,
        now,
        log: app.log,
      })
    : undefined;
  const airspace = config.airspace.enabled ? new AirspaceService({ ...config.airspace, registry, fetchImpl: deps.fetchImpl, now, log: app.log }) : null;
  const photos = config.airspace.enabled
    ? new AircraftPhotoService({
        url: config.airspace.photoUrl,
        registryUrl: config.airspace.photoRegistryUrl,
        cacheTtlMs: 86_400_000,
        retryAfterFailureMs: 60_000,
        timeoutMs: config.airspace.timeoutMs,
        fetchImpl: deps.fetchImpl,
        now,
        log: app.log,
      })
    : null;
  const hazards = config.hazards.enabled ? new HazardsService({ ...config.hazards, fetchImpl: deps.fetchImpl, now, log: app.log }) : null;
  const radar = config.hazards.enabled ? new RadarService({ ...config.hazards, fetchImpl: deps.fetchImpl, now, log: app.log }) : null;
  const internet = config.internet.enabled ? new InternetService({ ...config.internet, fetchImpl: deps.fetchImpl, now, log: app.log }) : null;
  const social = deps.socialService ?? createSocialService(
      config.socialDemoMode,
      { cacheTtlMs: config.social.cacheTtlMs, retryAfterFailureMs: config.social.retryAfterFailureMs, now, log: app.log },
      { tiktok: config.social.tiktok, instagram: config.social.instagram, fetchImpl: deps.fetchImpl },
    );

  const stats = new StatsStore(join(config.dataDir, 'stats'), now, (msg) => app.log.warn(msg));

  // Statistik unabhängig vom Browser: der Server fragt Control Center und Social selbst ab.
  // Die Dienste haben ihren eigenen Cache, die externen Abrufe bleiben also je Intervall begrenzt.
  const pollStats = async () => {
    try {
      if (controlCenter) recordControlCenter(stats, await controlCenter.get());
    } catch (err) {
      app.log.warn({ err: String(err) }, 'Statistik: Control Center nicht abrufbar');
    }
    try {
      recordSocial(stats, await social.get());
    } catch (err) {
      app.log.warn({ err: String(err) }, 'Statistik: Social nicht abrufbar');
    }
  };
  if (config.stats.poll) {
    let statsTimer: NodeJS.Timeout | undefined;
    let first: NodeJS.Timeout | undefined;
    app.addHook('onReady', async () => {
      first = setTimeout(() => void pollStats(), 1000);
      statsTimer = setInterval(() => void pollStats(), config.stats.pollIntervalMs);
      first.unref();
      statsTimer.unref();
    });
    app.addHook('onClose', async () => {
      clearTimeout(first);
      clearInterval(statsTimer);
    });
  }

  const sweeper = setInterval(() => {
    sessions.sweep();
    limiter.sweep();
  }, 60_000);
  sweeper.unref();
  app.addHook('onClose', async () => clearInterval(sweeper));

  await app.register(cookie, { secret: config.sessionSecret });

  app.decorateRequest('session', null);

  // Sitzung aus signiertem Cookie lesen
  app.addHook('onRequest', async (req) => {
    const raw = req.cookies[SESSION_COOKIE];
    if (!raw) return;
    passwords.current(); // per Befehl gesetztes Passwort sofort übernehmen (meldet dann alle ab)
    const unsigned = req.unsignCookie(raw);
    if (unsigned.valid && unsigned.value) req.session = sessions.get(unsigned.value);
  });

  // Sicherheits-Header für alle Antworten
  app.addHook('onSend', async (req, reply) => {
    reply.header('Content-Security-Policy', CSP);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.url.startsWith('/api/') && !reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'no-store');
  });

  app.setErrorHandler((err: { statusCode?: number; message?: string; code?: string }, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) {
      req.log.error(err, 'Unerwarteter Fehler');
      return apiError(reply, 500, { error: 'internal', message: 'Interner Fehler' });
    }
    return apiError(reply, status, { error: err.code ?? 'bad_request', message: 'Ungültige Anfrage' });
  });

  const cookieOptions = {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.cookieSecure,
    signed: true,
  };

  /** Schutz vor Cross-Site-Anfragen für zustandsändernde Endpunkte. */
  function sameOrigin(req: FastifyRequest): boolean {
    const origin = req.headers.origin;
    if (!origin) return true; // kein Browser-Cross-Site-Request (SameSite + JSON-Pflicht greifen zusätzlich)
    if (config.publicOrigin && origin === config.publicOrigin) return true;
    try {
      return new URL(origin).host === req.host;
    } catch {
      return false;
    }
  }

  const sessionInfo = (session: Session): SessionInfo => ({
    authenticated: true,
    role: session.role,
    expiresAt: new Date(session.expiresAt).toISOString(),
    displayLink: session.role === 'full' && Boolean(config.displayKey),
    home: config.home,
  });

  /** Meldet an und ersetzt eine bestehende Sitzung (gegen Session-Fixation). */
  function startSession(req: FastifyRequest, reply: FastifyReply, role: SessionRole): SessionInfo {
    if (req.session) sessions.destroy(req.session.id);
    const session = sessions.create(role);
    reply.setCookie(SESSION_COOKIE, session.id, {
      ...cookieOptions,
      maxAge: Math.floor(config.sessionTtlMs / 1000),
    });
    return sessionInfo(session);
  }

  function tooManyAttempts(reply: FastifyReply, retryAfterMs: number) {
    const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
    reply.header('Retry-After', String(retryAfterSeconds));
    return apiError(reply, 429, {
      error: 'too_many_attempts',
      message: 'Zu viele Fehlversuche. Zugang vorübergehend gesperrt.',
      retryAfterSeconds,
    });
  }

  // ── Öffentlich ─────────────────────────────────────────────────────────

  app.get('/healthz', async () => ({ status: 'ok' }));

  app.post<{ Body: { password: string } }>(
    '/api/login',
    {
      schema: {
        body: {
          type: 'object',
          required: ['password'],
          additionalProperties: false,
          properties: { password: { type: 'string', minLength: 1, maxLength: 256 } },
        },
      },
    },
    async (req, reply) => {
      if (!sameOrigin(req)) return apiError(reply, 403, { error: 'forbidden', message: 'Ungültige Herkunft' });

      const ip = req.ip;
      const decision = limiter.check(ip);
      if (!decision.allowed) return tooManyAttempts(reply, decision.retryAfterMs);

      const ok = await verifyPassword(req.body.password, passwords.current());
      if (!ok) {
        const attemptsRemaining = limiter.fail(ip);
        req.log.warn({ ip }, 'Fehlgeschlagener Login');
        await sleep(config.login.failureDelayMs + Math.floor(Math.random() * 200));
        return apiError(reply, 401, { error: 'invalid_credentials', message: 'Passwort nicht korrekt.', attemptsRemaining });
      }

      limiter.success(ip);
      return startSession(req, reply, 'full');
    },
  );

  // Wandbildschirm: Schlüssel aus dem Link gegen eine Sitzung, die nur lesen darf
  app.post<{ Body: { key: string } }>(
    '/api/display-login',
    {
      schema: {
        body: {
          type: 'object',
          required: ['key'],
          additionalProperties: false,
          properties: { key: { type: 'string', minLength: 1, maxLength: 256 } },
        },
      },
    },
    async (req, reply) => {
      if (!sameOrigin(req)) return apiError(reply, 403, { error: 'forbidden', message: 'Ungültige Herkunft' });
      if (!config.displayKey) return apiError(reply, 404, { error: 'display_disabled', message: 'Zugang per Link ist nicht eingerichtet' });
      const ip = req.ip;
      const decision = limiter.check(ip);
      if (!decision.allowed) return tooManyAttempts(reply, decision.retryAfterMs);
      if (!sameSecret(req.body.key, config.displayKey)) {
        limiter.fail(ip);
        req.log.warn({ ip }, 'Präsentation: ungültiger Schlüssel');
        await sleep(config.login.failureDelayMs + Math.floor(Math.random() * 200));
        return apiError(reply, 401, { error: 'invalid_credentials', message: 'Der Link ist nicht mehr gültig.' });
      }
      limiter.success(ip);
      return startSession(req, reply, 'display');
    },
  );

  app.post('/api/logout', async (req, reply) => {
    if (!sameOrigin(req)) return apiError(reply, 403, { error: 'forbidden', message: 'Ungültige Herkunft' });
    if (req.session) sessions.destroy(req.session.id);
    reply.clearCookie(SESSION_COOKIE, cookieOptions);
    return reply.code(204).send();
  });

  // ── Privat: alles in diesem Block verlangt eine gültige Sitzung ─────────

  await app.register(async (priv) => {
    priv.addHook('onRequest', async (req, reply) => {
      if (!req.session) {
        // Cookie nicht löschen: Eine späte Antwort auf eine alte Anfrage nähme sonst die eben neu angelegte Sitzung mit
        return apiError(reply, 401, { error: 'unauthorized', message: 'Anmeldung erforderlich' });
      }
    });

    priv.get('/api/session', async (req): Promise<SessionInfo> => sessionInfo(req.session!));

    // Für den QR-Code im Dashboard; der Wandbildschirm selbst darf den Zugang nicht weitergeben
    priv.get('/api/display-key', async (req, reply) => {
      if (req.session!.role !== 'full') return apiError(reply, 403, { error: 'forbidden', message: 'Mit diesem Zugang nicht möglich' });
      if (!config.displayKey) return apiError(reply, 404, { error: 'display_disabled', message: 'Zugang per Link ist nicht eingerichtet' });
      return { key: config.displayKey };
    });

    // Passwort ändern: aktuelles Passwort ist Pflicht (Schutz bei offen gelassener Sitzung),
    // Fehlversuche zählen auf dieselbe Sperre wie beim Login.
    priv.post<{ Body: { currentPassword: string; newPassword: string } }>(
      '/api/password',
      {
        schema: {
          body: {
            type: 'object',
            required: ['currentPassword', 'newPassword'],
            additionalProperties: false,
            properties: {
              currentPassword: { type: 'string', minLength: 1, maxLength: 256 },
              newPassword: { type: 'string', minLength: 1, maxLength: 256 },
            },
          },
        },
      },
      async (req, reply) => {
        if (!sameOrigin(req)) return apiError(reply, 403, { error: 'forbidden', message: 'Ungültige Herkunft' });
        if (req.session!.role !== 'full') return apiError(reply, 403, { error: 'forbidden', message: 'Dafür ist die Anmeldung mit Passwort nötig' });

        const ip = req.ip;
        const decision = limiter.check(ip);
        if (!decision.allowed) {
          const retryAfterSeconds = Math.ceil(decision.retryAfterMs / 1000);
          reply.header('Retry-After', String(retryAfterSeconds));
          return apiError(reply, 429, {
            error: 'too_many_attempts',
            message: 'Zu viele Fehlversuche. Vorübergehend gesperrt.',
            retryAfterSeconds,
          });
        }

        const { currentPassword, newPassword } = req.body;
        // 403 statt 401: Die Sitzung ist gültig, nur das bestätigende Passwort stimmt nicht.
        if (!(await verifyPassword(currentPassword, passwords.current()))) {
          const attemptsRemaining = limiter.fail(ip);
          req.log.warn({ ip }, 'Passwortänderung mit falschem aktuellem Passwort');
          await sleep(config.login.failureDelayMs + Math.floor(Math.random() * 200));
          return apiError(reply, 403, {
            error: 'invalid_credentials',
            message: 'Aktuelles Passwort nicht korrekt.',
            attemptsRemaining,
          });
        }
        limiter.success(ip);

        if (newPassword.length < MIN_PASSWORD_LENGTH) {
          return apiError(reply, 400, {
            error: 'password_too_short',
            message: `Das neue Passwort braucht mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`,
          });
        }
        if (newPassword === currentPassword) {
          return apiError(reply, 400, { error: 'password_unchanged', message: 'Das neue Passwort ist dasselbe wie das alte.' });
        }

        try {
          await passwords.set(await hashPassword(newPassword));
        } catch (err) {
          req.log.error(err, 'Neues Passwort konnte nicht gespeichert werden');
          return apiError(reply, 500, {
            error: 'password_not_saved',
            message: 'Neues Passwort konnte nicht gespeichert werden. Das alte gilt weiter.',
          });
        }
        sessions.destroyAllExcept(req.session!.id);
        req.log.info('Passwort geändert, andere Sitzungen abgemeldet');
        return reply.code(204).send();
      },
    );

    priv.get('/api/weather', async (_req, reply) => {
      try {
        return await weather.get();
      } catch (err) {
        if (err instanceof WeatherUnavailableError) {
          return apiError(reply, 503, { error: 'weather_unavailable', message: err.message });
        }
        throw err;
      }
    });

    priv.get('/api/news', async (_req, reply) => {
      try {
        return await news.get();
      } catch (err) {
        if (err instanceof NewsUnavailableError) {
          return apiError(reply, 503, { error: 'news_unavailable', message: err.message });
        }
        throw err;
      }
    });

    priv.get('/api/ticker', async (_req, reply) => {
      try {
        return await ticker.get();
      } catch (err) {
        if (err instanceof TickerUnavailableError) {
          return apiError(reply, 503, { error: 'ticker_unavailable', message: err.message });
        }
        throw err;
      }
    });

    priv.get('/api/rhine', async (_req, reply) => {
      try {
        return await rhine.get();
      } catch (err) {
        if (err instanceof RhineUnavailableError) {
          return apiError(reply, 503, { error: 'rhine_unavailable', message: err.message });
        }
        throw err;
      }
    });

    priv.get('/api/control-center', async (_req, reply) => {
      if (!controlCenter) {
        return apiError(reply, 404, { error: 'control_center_disabled', message: 'Control Center nicht eingerichtet' });
      }
      try {
        const p = await controlCenter.get();
        return { ...p, dayDelta: recordControlCenter(stats, p) };
      } catch (err) {
        if (err instanceof ControlCenterUnavailableError) {
          return apiError(reply, 503, { error: 'control_center_unavailable', message: err.message });
        }
        throw err;
      }
    });

    priv.get('/api/flights', async (_req, reply) => {
      if (!flights) return apiError(reply, 404, { error: 'flights_disabled', message: 'Flugverkehr ist abgeschaltet' });
      try {
        return await flights.get();
      } catch (err) {
        if (err instanceof FlightsUnavailableError) {
          return apiError(reply, 503, { error: 'flights_unavailable', message: err.message });
        }
        throw err;
      }
    });

    priv.get('/api/airspace', async (_req, reply) => {
      if (!airspace) return apiError(reply, 404, { error: 'airspace_disabled', message: 'Die Luftraumkarte ist abgeschaltet' });
      try {
        return await airspace.get();
      } catch (err) {
        if (err instanceof AirspaceUnavailableError) {
          return apiError(reply, 503, { error: 'airspace_unavailable', message: err.message });
        }
        throw err;
      }
    });

    priv.get<{ Params: { id: string; registration: string } }>('/api/aircraft-photo/:id/:registration', async (req, reply) => {
      const { id, registration } = req.params;
      if (!photos || !/^[0-9a-f]{6}$/.test(id) || registration.length > 12) return apiError(reply, 404, { error: 'not_found', message: 'Kein Foto vorhanden' });
      try {
        return { photo: await photos.get(id, registration) };
      } catch (err) {
        if (err instanceof AircraftPhotoUnavailableError) return apiError(reply, 503, { error: 'photo_unavailable', message: err.message });
        throw err;
      }
    });

    priv.get('/api/hazards', async (_req, reply) => {
      if (!hazards) return apiError(reply, 404, { error: 'hazards_disabled', message: 'Lagedaten sind abgeschaltet' });
      return hazards.get();
    });

    priv.get('/api/internet', async (_req, reply) => {
      if (!internet) return apiError(reply, 404, { error: 'internet_disabled', message: 'Internet-Ebene ist abgeschaltet' });
      return internet.get();
    });

    priv.get('/api/radar', async (_req, reply) => {
      if (!radar) return apiError(reply, 404, { error: 'hazards_disabled', message: 'Lagedaten sind abgeschaltet' });
      try {
        return await radar.get();
      } catch (err) {
        if (err instanceof RadarUnavailableError) return apiError(reply, 503, { error: 'radar_unavailable', message: err.message });
        throw err;
      }
    });

    priv.get<{ Params: { id: string } }>('/api/radar/:id', async (req, reply) => {
      try {
        const image = await radar?.image(req.params.id);
        if (!image) return apiError(reply, 404, { error: 'not_found', message: 'Radarbild nicht vorhanden' });
        // Bezugszeit und Gültigkeit stehen in der Adresse: Das Bild ändert sich nie
        return reply.header('Cache-Control', 'private, max-age=7200, immutable').type('image/png').send(image);
      } catch (err) {
        if (err instanceof RadarUnavailableError) return apiError(reply, 503, { error: 'radar_unavailable', message: err.message });
        throw err;
      }
    });

    priv.get('/api/tv', async () => tv.get());

    priv.get('/api/social', async () => {
      const p = await social.get();
      return { ...p, dayDelta: recordSocial(stats, p) };
    });

    // Verlauf der Kennzahlen für die Auswertung: ?days=90 (Standard 30), ?format=csv
    priv.get<{ Querystring: { days?: string; format?: string } }>('/api/stats', async (req, reply) => {
      const days = Math.max(1, Math.min(1100, Number.parseInt(req.query.days ?? '30', 10) || 30));
      if (req.query.format === 'csv') {
        return reply.type('text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="kennzahlen.csv"').send(`﻿${stats.csv(days)}`);
      }
      return { days, metrics: stats.series(days) } satisfies StatsPayload;
    });
  });

  // ── Frontend (Produktion) ──────────────────────────────────────────────

  if (config.staticDir) {
    await app.register(fastifyStatic, {
      root: config.staticDir,
      prefix: '/',
      index: ['index.html'],
      setHeaders(res, filePath) {
        if (/[\\/]assets[\\/]/.test(filePath)) res.header('Cache-Control', 'public, max-age=31536000, immutable');
        else res.header('Cache-Control', 'no-cache');
      },
    });
  }

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || !config.staticDir || req.method !== 'GET') {
      return apiError(reply, 404, { error: 'not_found', message: 'Nicht gefunden' });
    }
    // SPA-Fallback: die Shell enthält keine privaten Daten.
    reply.header('Cache-Control', 'no-cache');
    return reply.sendFile('index.html');
  });

  return app;
}
