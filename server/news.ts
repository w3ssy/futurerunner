import type { NewsItem, NewsPayload } from '../shared/types.js';

export const NEWS_SOURCE = 'Hacker News';
const DISCUSSION_URL = 'https://news.ycombinator.com/item?id=';

export interface NewsOptions {
  /** Basis der offiziellen HN-API, z. B. https://hacker-news.firebaseio.com/v0 */
  baseUrl: string;
  cacheTtlMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  /** Anzahl der Beiträge (= Item-Abrufe pro Aktualisierung). */
  limit: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

export class NewsUnavailableError extends Error {}

const TYPES = new Set(['story', 'job', 'poll']);

/** Prüft ein HN-Item und bringt es ins eigene Format. Ungültiges → null. */
export function parseNewsItem(input: unknown, rank: number): NewsItem | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  if (!Number.isInteger(o.id) || (o.id as number) <= 0) return null;
  if (o.deleted === true || o.dead === true) return null;
  if (typeof o.type !== 'string' || !TYPES.has(o.type)) return null;
  if (typeof o.title !== 'string' || o.title.trim() === '') return null;

  // Nur http(s)-Links durchreichen – nie javascript:, data: o. Ä.
  let url: string | null = null;
  let domain: string | null = null;
  if (typeof o.url === 'string' && o.url.length <= 2000) {
    try {
      const u = new URL(o.url);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        url = u.href;
        domain = u.hostname.replace(/^www\./, '');
      }
    } catch {
      /* ungültige URL → Diskussion verlinken */
    }
  }

  const int = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : 0);
  const id = o.id as number;
  return {
    id,
    rank,
    title: o.title.trim().slice(0, 300),
    url,
    domain,
    score: int(o.score),
    comments: int(o.descendants),
    by: typeof o.by === 'string' && o.by.length <= 64 ? o.by : null,
    postedAt: Number.isInteger(o.time) ? new Date((o.time as number) * 1000).toISOString() : null,
    discussionUrl: `${DISCUSSION_URL}${id}`,
  };
}

/**
 * Top-Beiträge von Hacker News, serverseitig gecacht.
 * Gleicher Schutz wie beim Wetter: Cache-Fenster, ein gemeinsamer laufender Abruf,
 * Wartezeit nach Fehlern, letzter Stand bleibt sichtbar (als veraltet markiert).
 */
export class NewsService {
  private last: { items: NewsItem[]; at: number } | null = null;
  private lastFailure: { at: number; reason: string } | null = null;
  private inflight: Promise<void> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: NewsOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async get(): Promise<NewsPayload> {
    const now = this.now();
    const fresh = this.last !== null && now - this.last.at < this.opts.cacheTtlMs;
    const coolingDown = this.lastFailure !== null && now - this.lastFailure.at < this.opts.retryAfterFailureMs;
    if (!fresh && !coolingDown) {
      this.inflight ??= this.refresh().finally(() => {
        this.inflight = null;
      });
      await this.inflight;
    }
    if (!this.last) {
      throw new NewsUnavailableError(this.lastFailure?.reason ?? 'Hacker News nicht erreichbar');
    }
    const stale = this.lastFailure !== null && this.lastFailure.at >= this.last.at;
    return {
      source: NEWS_SOURCE,
      items: this.last.items,
      fetchedAt: new Date(this.last.at).toISOString(),
      stale,
      staleReason: stale ? this.lastFailure!.reason : null,
    };
  }

  private async json(path: string): Promise<unknown> {
    const res = await this.fetchImpl(`${this.opts.baseUrl}${path}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(this.opts.timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  private async refresh(): Promise<void> {
    this.opts.log?.info({ provider: 'hacker-news', requests: 1 + this.opts.limit }, 'Externer Abruf');
    try {
      const ids = await this.json('/topstories.json');
      if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id))) throw new Error('Unerwartete Antwort');
      const top = (ids as number[]).slice(0, this.opts.limit);
      const results = await Promise.allSettled(top.map((id) => this.json(`/item/${id}.json`)));
      const items = results
        .map((r, i) => (r.status === 'fulfilled' ? parseNewsItem(r.value, i + 1) : null))
        .filter((x): x is NewsItem => x !== null);
      if (items.length === 0) throw new Error('Keine gültigen Beiträge');
      this.last = { items, at: this.now() };
      this.lastFailure = null;
    } catch (err) {
      const reason =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
          ? 'Zeitüberschreitung bei Hacker News'
          : 'Hacker News nicht erreichbar';
      this.lastFailure = { at: this.now(), reason };
      this.opts.log?.warn({ provider: 'hacker-news', err: String(err) }, 'News-Abruf fehlgeschlagen');
    }
  }
}
