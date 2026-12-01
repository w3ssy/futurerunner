import type { SocialMetric } from '../shared/types.js';
import type { SocialProvider } from './social.js';

/**
 * Eigener Instagram-Abruf ohne API-Schlüssel, ohne Drittanbieter und ohne KI – analog zu TikTok.
 * Die öffentliche Profilseite (https://www.instagram.com/konto/) liefert für einfache Clients
 * eine Vorschau-Zeile im Tag <meta property="og:description">, z. B.
 *   „251 Followers, 575 Following, 289 Posts – See Instagram photos … (@konto)“ bzw.
 *   „251 Follower, 575 gefolgt, 289 Beiträge – Sieh dir … (@konto) an“.
 * Daraus lesen wir die Follower-Zahl. Ab vier- bis fünfstelligen Werten kürzt Instagram
 * („12.5K“, „1,2 Mio.“) – dann ist die Zahl gerundet und wird so gekennzeichnet.
 *
 * Wir melden uns ehrlich als „futurerunner“ an; Abrufschutz übernimmt CachedProvider.
 */

export interface InstagramOptions {
  /** Kontoname mit oder ohne @ */
  account: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface InstagramStats {
  account: string;
  followers: number;
  /** true, wenn Instagram die Zahl gekürzt hat (K/M) */
  rounded: boolean;
}

/** Erlaubte Instagram-Namen: Buchstaben, Ziffern, Punkt, Unterstrich, 1–30 Zeichen. */
export function normalizeInstagramAccount(raw: string): string | null {
  const handle = raw.trim().replace(/^@/, '');
  return /^[A-Za-z0-9._]{1,30}$/.test(handle) ? handle : null;
}

const USER_AGENT = 'futurerunner/0.1 (privates Dashboard)';

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

/** „251“, „1,234“, „1.234“, „12.5K“, „12,5K“, „1.2M“, „1,2 Mio.“ → Zahl */
export function parseCompactCount(raw: string): { value: number; rounded: boolean } | null {
  const m = /^(\d[\d.,]*)\s*(k|m|tsd\.?|mio\.?)?$/i.exec(raw.trim());
  if (!m) return null;
  const suffix = m[2]?.toLowerCase().replace('.', '');
  const num = m[1];
  if (!suffix) {
    // ohne Kürzel sind Punkt und Komma Tausendertrennzeichen
    if (!/^\d{1,3}([.,]\d{3})*$|^\d+$/.test(num)) return null;
    return { value: Number(num.replace(/[.,]/g, '')), rounded: false };
  }
  // mit Kürzel ist Punkt oder Komma das Dezimalzeichen
  if (!/^\d+([.,]\d+)?$/.test(num)) return null;
  const factor = suffix === 'k' || suffix === 'tsd' ? 1_000 : 1_000_000;
  return { value: Math.round(Number(num.replace(',', '.')) * factor), rounded: true };
}

/** Liest die Follower-Zahl aus dem HTML der Profilseite; null wenn nicht auffindbar. */
export function parseInstagramProfile(html: string, expectedHandle: string): InstagramStats | null {
  const tag = /<meta[^>]*property="og:description"[^>]*>/i.exec(html);
  const content = tag ? /content="([^"]*)"/i.exec(tag[0]) : null;
  if (!content) return null;
  const text = decodeEntities(content[1]);
  // Nur Werte des angefragten Kontos übernehmen
  if (!text.toLowerCase().includes(`@${expectedHandle.toLowerCase()})`)) return null;
  const m = /^\s*(\d[\d.,]*\s*(?:K|M|Tsd\.?|Mio\.?)?)\s+Followers?\b/i.exec(text);
  if (!m) return null;
  const count = parseCompactCount(m[1]);
  if (!count || !Number.isSafeInteger(count.value)) return null;
  return { account: `@${expectedHandle}`, followers: count.value, rounded: count.rounded };
}

export class InstagramProvider implements SocialProvider {
  readonly platform = 'instagram' as const;
  private readonly handle: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: InstagramOptions) {
    const handle = normalizeInstagramAccount(opts.account);
    if (!handle) throw new Error(`Ungültiger Instagram-Kontoname: "${opts.account}"`);
    this.handle = handle;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async fetchMetric(): Promise<SocialMetric> {
    const res = await this.fetchImpl(`https://www.instagram.com/${encodeURIComponent(this.handle)}/`, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/html' },
      redirect: 'follow',
      signal: AbortSignal.timeout(this.opts.timeoutMs),
    });
    if (!res.ok) throw new Error(`Instagram antwortet mit HTTP ${res.status}`);
    const stats = parseInstagramProfile(await res.text(), this.handle);
    if (!stats) throw new Error('Kontodaten nicht auf der Profilseite gefunden');
    return {
      platform: 'instagram',
      account: stats.account,
      followers: stats.followers,
      likes: null,
      timestamp: new Date(this.now()).toISOString(),
      status: 'connected',
      source: 'api',
      message: stats.rounded ? 'Von Instagram gerundet' : null,
    };
  }
}
