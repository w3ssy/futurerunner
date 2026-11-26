import type { TickerItem, TickerPayload } from '../shared/types.js';

export const TICKER_SOURCE = 'Kölner Stadt-Anzeiger';
export const TICKER_SOURCE_URL = 'https://www.ksta.de/koeln';

export interface TickerOptions {
  /** RSS-Feed des Kölner Stadt-Anzeigers, Ressort Köln. */
  feedUrl: string;
  cacheTtlMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  /** Höchstzahl der Meldungen im Laufband. */
  limit: number;
  /** Ältere Meldungen fallen heraus. */
  maxAgeMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

export class TickerUnavailableError extends Error {}

/** Größere Antworten werden verworfen (der Feed hat üblicherweise ca. 0,5 MB). */
const MAX_FEED_BYTES = 4 * 1024 * 1024;

/** Ressort aus dem ersten Pfadsegment; im Ressort Köln der Stadtbezirk, wenn vorhanden. */
const SECTIONS: Record<string, string> = {
  koeln: 'Köln',
  sport: 'Sport',
  'kultur-medien': 'Kultur',
  freizeit: 'Freizeit',
  politik: 'Politik',
  wirtschaft: 'Wirtschaft',
  region: 'Region',
  'wir-helfen': 'Wir helfen',
  weihnachtsmaerkte: 'Weihnachtsmarkt',
  ratgeber: 'Ratgeber',
  panorama: 'Panorama',
  nrw: 'NRW',
};
const DISTRICTS: Record<string, string> = {
  innenstadt: 'Innenstadt',
  rodenkirchen: 'Rodenkirchen',
  lindenthal: 'Lindenthal',
  ehrenfeld: 'Ehrenfeld',
  nippes: 'Nippes',
  chorweiler: 'Chorweiler',
  porz: 'Porz',
  kalk: 'Kalk',
  muelheim: 'Mülheim',
};
/** Werbliche Rubriken gehören nicht in einen Nachrichtenticker. */
const SKIP_SECTIONS = new Set(['gewinnspiele', 'anzeige', 'service', 'abo']);
/** Verlosungen stehen teils auch im Ressort Köln („12 x 2 Tickets … gewinnen“). */
const PROMO_TITLE = /\b(gewinnen|verlosen|gewinnspiel)\b/i;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeXmlText(raw: string): string {
  const cdata = raw.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  const text = cdata ? cdata[1] : raw;
  return text
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, ent: string) => {
      if (ent[0] === '#') {
        const code = ent[1].toLowerCase() === 'x' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      }
      return ENTITIES[ent.toLowerCase()] ?? m;
    })
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function tag(block: string, name: string): string | null {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : null;
}

/** Prüft ein <item> aus dem Feed und bringt es ins eigene Format. Ungültiges → null. */
export function parseTickerItem(block: string): TickerItem | null {
  const titleRaw = tag(block, 'title');
  const linkRaw = tag(block, 'link');
  const dateRaw = tag(block, 'pubDate');
  if (!titleRaw || !linkRaw || !dateRaw) return null;

  const title = decodeXmlText(titleRaw).slice(0, 220);
  if (!title || PROMO_TITLE.test(title)) return null;

  // Nur https-Links auf ksta.de durchreichen – nie javascript:, data: oder fremde Seiten
  let url: URL;
  try {
    url = new URL(decodeXmlText(linkRaw));
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !/(^|\.)ksta\.de$/.test(url.hostname)) return null;

  const published = Date.parse(decodeXmlText(dateRaw));
  if (!Number.isFinite(published)) return null;

  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2 || SKIP_SECTIONS.has(segments[0])) return null;
  let section = SECTIONS[segments[0]] ?? 'Köln';
  if (segments[0] === 'koeln' && segments.length > 2 && DISTRICTS[segments[1]]) section = DISTRICTS[segments[1]];

  const guid = tag(block, 'guid');
  const id = (guid ? decodeXmlText(guid) : url.href).slice(0, 300);
  const paid = /<category[^>]*content-restriction[^>]*>\s*(paid|premium|plus)/i.test(block);

  return { id, title, url: url.href, section, publishedAt: new Date(published).toISOString(), paid };
}

/** Alle gültigen Meldungen aus einem RSS-Dokument, neueste zuerst, ohne Dubletten. */
export function parseTickerFeed(xml: string, now: number, maxAgeMs: number, limit: number): TickerItem[] {
  const seen = new Set<string>();
  const items: TickerItem[] = [];
  for (const m of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const item = parseTickerItem(m[1]);
    if (!item) continue;
    const t = Date.parse(item.publishedAt);
    // Zukunftsdaten (Zeitzonenfehler o. Ä.) mit kleiner Toleranz zulassen
    if (now - t > maxAgeMs || t - now > 10 * 60_000) continue;
    const key = item.title.toLowerCase();
    if (seen.has(item.id) || seen.has(key)) continue;
    seen.add(item.id);
    seen.add(key);
    items.push(item);
  }
  items.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  return items.slice(0, limit);
}

/**
 * Köln-Ticker aus dem RSS-Feed des Kölner Stadt-Anzeigers, serverseitig gecacht.
 * Gleicher Schutz wie bei Wetter und Hacker News: Cache-Fenster, ein gemeinsamer
 * laufender Abruf, Wartezeit nach Fehlern, letzter Stand bleibt sichtbar.
 */
export class TickerService {
  private last: { items: TickerItem[]; at: number } | null = null;
  private lastFailure: { at: number; reason: string } | null = null;
  private inflight: Promise<void> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: TickerOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async get(): Promise<TickerPayload> {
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
      throw new TickerUnavailableError(this.lastFailure?.reason ?? 'Kölner Stadt-Anzeiger nicht erreichbar');
    }
    const stale = this.lastFailure !== null && this.lastFailure.at >= this.last.at;
    return {
      source: TICKER_SOURCE,
      sourceUrl: TICKER_SOURCE_URL,
      items: this.last.items,
      fetchedAt: new Date(this.last.at).toISOString(),
      stale,
      staleReason: stale ? this.lastFailure!.reason : null,
    };
  }

  private async refresh(): Promise<void> {
    this.opts.log?.info({ provider: 'ksta-rss', requests: 1 }, 'Externer Abruf');
    try {
      const res = await this.fetchImpl(this.opts.feedUrl, {
        headers: { accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8', 'user-agent': 'Futurerunner-Dashboard/1.0 (RSS-Reader)' },
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const length = Number(res.headers.get('content-length'));
      if (Number.isFinite(length) && length > MAX_FEED_BYTES) throw new Error('Feed zu groß');
      const xml = await res.text();
      if (xml.length > MAX_FEED_BYTES) throw new Error('Feed zu groß');
      const items = parseTickerFeed(xml, this.now(), this.opts.maxAgeMs, this.opts.limit);
      if (items.length === 0) throw new Error('Keine gültigen Meldungen');
      this.last = { items, at: this.now() };
      this.lastFailure = null;
    } catch (err) {
      const reason =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
          ? 'Zeitüberschreitung beim Kölner Stadt-Anzeiger'
          : 'Kölner Stadt-Anzeiger nicht erreichbar';
      this.lastFailure = { at: this.now(), reason };
      this.opts.log?.warn({ provider: 'ksta-rss', err: String(err) }, 'Ticker-Abruf fehlgeschlagen');
    }
  }
}
