import type { SocialMetric } from '../shared/types.js';
import type { SocialProvider } from './social.js';

/**
 * Eigener TikTok-Abruf ohne API-Schlüssel, ohne Drittanbieter und ohne KI:
 * Die öffentliche Profilseite (https://www.tiktok.com/@konto) bettet die Kontodaten
 * als JSON in <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"> ein. Daraus lesen wir
 * Follower (followerCount) und Likes (heartCount). Fällt dieses Skript weg, sucht ein
 * Rückfall direkt nach dem "stats"-Objekt im Quelltext.
 *
 * Abrufschutz (Cache, Bündelung, Wartezeit nach Fehler) übernimmt CachedProvider.
 */

export interface TikTokOptions {
  /** Kontoname mit oder ohne @ */
  account: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface TikTokStats {
  account: string;
  followers: number;
  likes: number;
}

/** Erlaubte TikTok-Namen: Buchstaben, Ziffern, Punkt, Unterstrich, 2–24 Zeichen. */
export function normalizeTikTokAccount(raw: string): string | null {
  const handle = raw.trim().replace(/^@/, '');
  return /^[A-Za-z0-9._]{2,24}$/.test(handle) ? handle : null;
}

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function stat(v: unknown): number | null {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** Liest Follower und Likes aus dem HTML der Profilseite; null wenn nicht auffindbar. */
export function parseTikTokProfile(html: string, expectedHandle: string): TikTokStats | null {
  const script = /<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (script) {
    try {
      const data = JSON.parse(script[1]) as Record<string, any>;
      const detail = data?.__DEFAULT_SCOPE__?.['webapp.user-detail'];
      const info = detail?.userInfo;
      const handle: unknown = info?.user?.uniqueId;
      // Nur Werte des angefragten Kontos übernehmen
      if (typeof handle === 'string' && handle.toLowerCase() === expectedHandle.toLowerCase()) {
        const followers = stat(info?.statsV2?.followerCount) ?? stat(info?.stats?.followerCount);
        const likes = stat(info?.statsV2?.heartCount) ?? stat(info?.stats?.heartCount) ?? stat(info?.stats?.heart);
        if (followers !== null && likes !== null) return { account: `@${handle}`, followers, likes };
      }
    } catch {
      // weiter mit dem Rückfall
    }
  }
  // Rückfall: erstes "stats"-Objekt mit Follower- und Like-Zahl, nur wenn der Kontoname auf der Seite steht
  if (!html.toLowerCase().includes(`"uniqueid":"${expectedHandle.toLowerCase()}"`)) return null;
  const m = /"stats":\{[^{}]*?"followerCount":(\d+)[^{}]*?"heartCount":(\d+)/.exec(html);
  if (!m) return null;
  const followers = stat(Number(m[1]));
  const likes = stat(Number(m[2]));
  return followers !== null && likes !== null ? { account: `@${expectedHandle}`, followers, likes } : null;
}

export class TikTokProvider implements SocialProvider {
  readonly platform = 'tiktok' as const;
  private readonly handle: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: TikTokOptions) {
    const handle = normalizeTikTokAccount(opts.account);
    if (!handle) throw new Error(`Ungültiger TikTok-Kontoname: "${opts.account}"`);
    this.handle = handle;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async fetchMetric(): Promise<SocialMetric> {
    const res = await this.fetchImpl(`https://www.tiktok.com/@${encodeURIComponent(this.handle)}`, {
      headers: {
        'user-agent': USER_AGENT,
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'de-DE,de;q=0.9,en;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(this.opts.timeoutMs),
    });
    if (!res.ok) throw new Error(`TikTok antwortet mit HTTP ${res.status}`);
    const stats = parseTikTokProfile(await res.text(), this.handle);
    if (!stats) throw new Error('Kontodaten nicht auf der Profilseite gefunden');
    return {
      platform: 'tiktok',
      account: stats.account,
      followers: stats.followers,
      likes: stats.likes,
      timestamp: new Date(this.now()).toISOString(),
      status: 'connected',
      source: 'api',
      message: null,
    };
  }
}
