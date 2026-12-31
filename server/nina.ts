import type { CivilWarning } from '../shared/types.js';
import { features, iso, polygonsOf, str } from './geojson.js';

/* Warnungen von warnung.bund.de, der Schnittstelle hinter der Warn-App NINA (BBK).
   Je Absender gibt es eine bundesweite Liste, Text und Fläche stehen je Warnung in eigenen
   Dateien. Die Flächen kommen zuerst: Texte werden nur für Warnungen im Kartenausschnitt geholt. */

/** Ohne `dwd`: Unwetter hat die Karte schon als eigene Ebene. */
const SENDERS = {
  mowas: 'Katastrophenschutz',
  katwarn: 'KATWARN',
  biwapp: 'BIWAPP',
  lhp: 'Hochwasserzentrale',
  police: 'Polizei',
} as const;
type Feed = keyof typeof SENDERS;
const FEEDS = Object.keys(SENDERS) as Feed[];
const PARALLEL = 6;
const LEVELS: Record<string, CivilWarning['level']> = { Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };

interface Listed {
  id: string;
  /** Kennung samt Fassung: Ändert sich die Warnung, wird sie neu geholt. */
  key: string;
  feed: Feed;
  title: string;
  level: CivilWarning['level'];
  onset: string;
  expires: string | null;
}

/** Ein Teil der Abrufe ist gescheitert; `items` enthält, was trotzdem bekannt ist. */
export class IncompleteError extends Error {
  constructor(readonly items: CivilWarning[], cause: unknown) {
    super(`unvollständig: ${String(cause)}`);
  }
}

/** Liste eines Absenders; Entwarnungen und Abgelaufenes entfallen. */
export function parseList(input: unknown, feed: Feed, now: number): Listed[] {
  if (!Array.isArray(input)) throw new Error('Unerwartetes Format');
  const out: Listed[] = [];
  for (const w of input as Record<string, unknown>[]) {
    const id = str(w?.id);
    const title = str((w?.i18nTitle as Record<string, unknown> | undefined)?.de);
    const onset = iso(w?.startDate);
    const expires = iso(w?.expiresDate);
    if (!id || !/^[\w.:-]+$/.test(id) || !title || !onset || w.type === 'Cancel') continue;
    if (expires && Date.parse(expires) <= now) continue;
    // „Unknown“ steht z. B. an Hochwasser-Vorwarnungen
    out.push({ id, key: `${id}|${w.version}|${onset}`, feed, title, level: LEVELS[String(w.severity)] ?? 1, onset, expires });
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Warntexte enthalten HTML-Umbrüche und vereinzelt weitere Auszeichnung; übrig bleibt reiner Text. */
export function plainText(html: unknown, max: number): string | null {
  const text = str(html)
    ?.replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d{1,6}|\w+);/g, (all, e: string) => {
      const code = e[0] === '#' ? Number(e.slice(1)) : NaN;
      return code <= 0x10ffff ? String.fromCodePoint(code) : ENTITIES[e] ?? all;
    })
    .replace(/[ \t\r]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max).trimEnd()} …` : text;
}

/** Text einer Warnung; null bei Übungen und Tests. */
export function parseDetail(input: unknown): (Pick<CivilWarning, 'description' | 'instruction' | 'web'> & { sender: string | null }) | null {
  const d = input as { status?: unknown; info?: unknown } | null;
  if (!d || !Array.isArray(d.info)) throw new Error('Unerwartetes Format');
  if (d.status !== 'Actual') return null;
  const infos = d.info as Record<string, unknown>[];
  const info = infos.find((i) => /^de/i.test(String(i?.language))) ?? infos[0] ?? {};
  const params = Array.isArray(info.parameter) ? (info.parameter as { valueName?: unknown; value?: unknown }[]) : [];
  const web = str(info.web);
  return {
    sender: plainText(params.find((p) => p?.valueName === 'sender_langname')?.value ?? info.senderName, 120),
    description: plainText(info.description, 2500),
    instruction: plainText(info.instruction, 1500),
    web: web && /^https?:\/\/\S+$/i.test(web) ? web : null,
  };
}

function touches(areas: number[][][], [s, w, n, e]: [number, number, number, number]): boolean {
  return areas.some(([outer]) => {
    const lat = outer.filter((_v, i) => i % 2 === 0);
    const lon = outer.filter((_v, i) => i % 2 === 1);
    return Math.min(...lat) <= n && Math.max(...lat) >= s && Math.min(...lon) <= e && Math.max(...lon) >= w;
  });
}

interface Options {
  url: string;
  bbox: [number, number, number, number];
  timeoutMs: number;
  fetchImpl: typeof fetch;
  now: () => number;
}

/** Holt alle Listen, Flächen und Texte nur für neue oder geänderte Warnungen. */
export class NinaLoader {
  /** Je Warnung in der Fassung `key`; null = außerhalb der Karte oder nur ein Test. */
  private known = new Map<string, CivilWarning | null>();
  private lists = new Map<Feed, Listed[]>();

  constructor(private readonly o: Options) {}

  async load(): Promise<CivilWarning[]> {
    // Eine Frist für alles, damit viele langsame Antworten die anderen Ebenen nicht aufhalten
    const signal = AbortSignal.timeout(this.o.timeoutMs);
    const json = async (path: string): Promise<unknown> => {
      const res = await this.o.fetchImpl(`${this.o.url}/${path}`, { headers: { accept: 'application/json' }, signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    };
    const problems: unknown[] = [];
    await Promise.all(
      FEEDS.map(async (feed) => {
        try {
          this.lists.set(feed, parseList(await json(`${feed}/mapData.json`), feed, this.o.now()));
        } catch (err) {
          // Die letzte bekannte Liste dieses Absenders gilt weiter
          problems.push(err);
        }
      }),
    );
    if (problems.length === FEEDS.length) throw problems[0];

    const all = [...this.lists.values()].flat();
    const open = all.filter((w) => !this.known.has(w.key));
    const work = async () => {
      for (let w = open.shift(); w; w = open.shift()) {
        try {
          this.known.set(w.key, await this.detail(w, json));
        } catch (err) {
          problems.push(err);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));

    const keep = new Set(all.map((w) => w.key));
    const items: CivilWarning[] = [];
    for (const w of all) {
      // Neue Fassung nicht abrufbar: lieber die alte zeigen als gar keine
      const key = this.known.has(w.key) ? w.key : [...this.known.keys()].find((k) => k.startsWith(`${w.id}|`));
      if (!key) continue;
      keep.add(key);
      const item = this.known.get(key);
      if (item) items.push(item);
    }
    for (const key of this.known.keys()) if (!keep.has(key)) this.known.delete(key);
    items.sort((a, b) => a.level - b.level || a.onset.localeCompare(b.onset));
    if (problems.length) throw new IncompleteError(items, problems[0]);
    return items;
  }

  private async detail(w: Listed, json: (path: string) => Promise<unknown>): Promise<CivilWarning | null> {
    const path = `warnings/${encodeURIComponent(w.id)}`;
    const areas = features(await json(`${path}.geojson`)).flatMap((f) => polygonsOf(f.geometry, 4));
    if (!areas.length) throw new Error(`Keine Fläche: ${w.id}`);
    if (!touches(areas, this.o.bbox)) return null;
    const text = parseDetail(await json(`${path}.json`));
    if (!text) return null;
    return { id: w.id, title: w.title, level: w.level, onset: w.onset, expires: w.expires, ...text, sender: text.sender ?? SENDERS[w.feed], areas };
  }
}
