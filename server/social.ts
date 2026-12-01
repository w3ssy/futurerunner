import type {
  SocialConnectionStatus,
  SocialMetric,
  SocialPayload,
  SocialPlatform,
  SocialSource,
} from '../shared/types.js';
import { InstagramProvider } from './instagram.js';
import { TikTokProvider } from './tiktok.js';

export const PLATFORMS: readonly SocialPlatform[] = ['instagram', 'tiktok'];

/**
 * Schnittstelle für alle Social-Anbieter.
 * Künftige Implementierungen (z. B. Instagram Graph API, TikTok-Profilseite
 * oder ein n8n-Webhook, der Zahlen liefert) setzen nur diese Methode um
 * und geben ein SocialMetric im gemeinsamen Format zurück.
 */
export interface SocialProvider {
  readonly platform: SocialPlatform;
  fetchMetric(): Promise<SocialMetric>;
}

/** Normalbetrieb: kein Anbieter verbunden. */
export class NotConnectedProvider implements SocialProvider {
  constructor(public readonly platform: SocialPlatform) {}

  async fetchMetric(): Promise<SocialMetric> {
    return {
      platform: this.platform,
      account: null,
      followers: null,
      likes: null,
      timestamp: null,
      status: 'not_connected',
      source: 'none',
      message: 'Nicht verbunden',
    };
  }
}

const DEMO_VALUES: Record<SocialPlatform, { account: string; followers: number; likes: number | null }> = {
  instagram: { account: '@demo.konto', followers: 1284, likes: null },
  tiktok: { account: '@demo.konto', followers: 356, likes: 4210 },
};

/** Nur bei SOCIAL_DEMO_MODE=true. Werte sind fiktiv und als Demo gekennzeichnet. */
export class DemoProvider implements SocialProvider {
  constructor(
    public readonly platform: SocialPlatform,
    private readonly now: () => number = Date.now,
  ) {}

  async fetchMetric(): Promise<SocialMetric> {
    const v = DEMO_VALUES[this.platform];
    return {
      platform: this.platform,
      account: v.account,
      followers: v.followers,
      likes: v.likes,
      timestamp: new Date(this.now()).toISOString(),
      status: 'demo',
      source: 'demo',
      message: 'Demo-Daten – keine echten Zahlen',
    };
  }
}

const STATUSES: readonly SocialConnectionStatus[] = ['not_connected', 'connected', 'demo', 'error'];
const SOURCES: readonly SocialSource[] = ['none', 'demo', 'api', 'n8n'];

/**
 * Prüft fremde Eingaben (z. B. später von n8n) gegen das gemeinsame Format.
 * Gibt null zurück, wenn das Objekt nicht passt.
 */
export function parseSocialMetric(input: unknown): SocialMetric | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  if (!PLATFORMS.includes(o.platform as SocialPlatform)) return null;
  if (!STATUSES.includes(o.status as SocialConnectionStatus)) return null;
  if (!SOURCES.includes(o.source as SocialSource)) return null;
  const followers = o.followers;
  if (followers !== null && !(typeof followers === 'number' && Number.isInteger(followers) && followers >= 0)) return null;
  const likes = o.likes ?? null;
  if (likes !== null && !(typeof likes === 'number' && Number.isInteger(likes) && likes >= 0)) return null;
  const account = o.account;
  if (account !== null && (typeof account !== 'string' || account.length > 100)) return null;
  const ts = o.timestamp;
  if (ts !== null && (typeof ts !== 'string' || Number.isNaN(Date.parse(ts)))) return null;
  const message = o.message ?? null;
  if (message !== null && (typeof message !== 'string' || message.length > 200)) return null;
  return {
    platform: o.platform as SocialPlatform,
    account: account as string | null,
    followers: followers as number | null,
    likes: likes as number | null,
    timestamp: ts as string | null,
    status: o.status as SocialConnectionStatus,
    source: o.source as SocialSource,
    message: message as string | null,
  };
}

export interface CacheOptions {
  cacheTtlMs: number;
  retryAfterFailureMs: number;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

/**
 * Schutz vor zu häufigen externen Abrufen. Jeder Anbieter wird in createSocialService
 * hierin eingepackt – neue Anbieter müssen sich darum nicht selbst kümmern:
 *  - Ergebnis bleibt cacheTtlMs im Speicher
 *  - gleichzeitige Anfragen teilen sich einen laufenden Abruf
 *  - nach einem Fehler frühestens nach retryAfterFailureMs erneut versuchen
 *  - bei Fehler wird der letzte gute Wert weiter angezeigt (mit Hinweis)
 */
export class CachedProvider implements SocialProvider {
  private last: { metric: SocialMetric; at: number } | null = null;
  private lastFailureAt: number | null = null;
  private inflight: Promise<void> | null = null;
  private readonly now: () => number;

  constructor(
    private readonly inner: SocialProvider,
    private readonly opts: CacheOptions,
  ) {
    this.now = opts.now ?? Date.now;
  }

  get platform(): SocialPlatform {
    return this.inner.platform;
  }

  async fetchMetric(): Promise<SocialMetric> {
    const now = this.now();
    const fresh = this.last && now - this.last.at < this.opts.cacheTtlMs;
    const coolingDown = this.lastFailureAt !== null && now - this.lastFailureAt < this.opts.retryAfterFailureMs;
    if (!fresh && !coolingDown) {
      this.inflight ??= this.refresh().finally(() => {
        this.inflight = null;
      });
      await this.inflight;
    }
    if (this.last && this.lastFailureAt !== null && this.lastFailureAt >= this.last.at) {
      // letzter guter Wert bleibt sichtbar, der Status meldet aber den Fehler
      return { ...this.last.metric, status: 'error', message: 'Letzter Stand – aktueller Abruf fehlgeschlagen' };
    }
    if (this.last) return this.last.metric;
    throw new Error('Abruf fehlgeschlagen');
  }

  private async refresh(): Promise<void> {
    this.opts.log?.info({ provider: this.inner.platform }, 'Externer Abruf');
    try {
      this.last = { metric: await this.inner.fetchMetric(), at: this.now() };
      this.lastFailureAt = null;
    } catch (err) {
      this.lastFailureAt = this.now();
      this.opts.log?.warn({ provider: this.inner.platform, err: String(err) }, 'Social-Abruf fehlgeschlagen');
    }
  }
}

export class SocialService {
  constructor(
    private readonly providers: SocialProvider[],
    private readonly demoMode: boolean,
    private readonly now: () => number = Date.now,
  ) {}

  async get(): Promise<SocialPayload> {
    const results = await Promise.allSettled(this.providers.map((p) => p.fetchMetric()));
    const items = results.map((r, i): SocialMetric =>
      r.status === 'fulfilled'
        ? r.value
        : {
            platform: this.providers[i].platform,
            account: null,
            followers: null,
            likes: null,
            timestamp: null,
            status: 'error',
            source: 'none',
            message: 'Abruf fehlgeschlagen',
          },
    );
    return { demoMode: this.demoMode, items, generatedAt: new Date(this.now()).toISOString() };
  }
}

export interface SocialSources {
  /** Eigener TikTok-Abruf (öffentliche Profilseite); null = nicht eingerichtet */
  tiktok: { account: string; timeoutMs: number } | null;
  /** Eigener Instagram-Abruf (öffentliche Profilseite); null = nicht eingerichtet */
  instagram?: { account: string; timeoutMs: number } | null;
  fetchImpl?: typeof fetch;
}

export function createSocialService(demoMode: boolean, cache: CacheOptions, sources: SocialSources = { tiktok: null }): SocialService {
  const real = (p: SocialPlatform): SocialProvider => {
    if (p === 'tiktok' && sources.tiktok) {
      return new TikTokProvider({ ...sources.tiktok, fetchImpl: sources.fetchImpl, now: cache.now });
    }
    if (p === 'instagram' && sources.instagram) {
      return new InstagramProvider({ ...sources.instagram, fetchImpl: sources.fetchImpl, now: cache.now });
    }
    return new NotConnectedProvider(p);
  };
  const providers = PLATFORMS.map((p) => (demoMode ? new DemoProvider(p, cache.now) : real(p)));
  return new SocialService(
    providers.map((p) => new CachedProvider(p, cache)),
    demoMode,
    cache.now,
  );
}
