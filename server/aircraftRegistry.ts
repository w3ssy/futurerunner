import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Aircraft, AircraftKind } from '../shared/types.js';

/**
 * Wer fliegt da? Polizei, Rettung, Militär und Behörden nach ICAO-Adresse.
 *
 * Grundlage ist die offene Liste plane-alert-db (ODbL). Sie wird als Ganzes geholt und in
 * <DATA_DIR>/aircraft-registry.json gespeichert, daher braucht es keine Abfrage je Flugzeug.
 * Was dort fehlt oder falsch steht, ergänzen die Regeln in `byRule`.
 */

interface Entry {
  kind: AircraftKind;
  operator: string | null;
}

interface RegistryFile {
  version: 1;
  fetchedAt: number;
  entries: Record<string, [AircraftKind, string | null]>;
}

export interface AircraftRegistryOptions {
  file: string;
  url: string;
  refreshMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  /** Weniger Einträge gelten als kaputte Antwort; die gespeicherte Liste bleibt dann. */
  minEntries?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

/** Spalten: ICAO, Kennzeichen, Betreiber, Typ, ICAO-Typ, Gruppe, Tag 1–3, Kategorie, Link (nur der Link enthält Kommas). */
export function parseRegistry(csv: string): Map<string, Entry> {
  const out = new Map<string, Entry>();
  for (const line of csv.split(/\r?\n/)) {
    const [hex, , operator, , , group, ...rest] = line.split(',');
    if (!group || !/^[0-9a-f]{6}$/i.test(hex)) continue;
    const kind = listKind(group, operator, rest.slice(0, 4).join());
    if (!kind) continue;
    // Die Liste nennt auch Landespolizeien „Bundespolizei“ (z. B. D-HNWR aus NRW)
    const name = operator.trim().slice(0, 60);
    out.set(hex.toLowerCase(), { kind, operator: !name || name === 'Bundespolizei' ? null : name });
  }
  return out;
}

function listKind(group: string, operator: string, tags: string): AircraftKind | null {
  if (group === 'Pol') return 'police';
  if (group === 'Mil') return 'military';
  if (/Flying Doctors|Air Ambo|Medical Evac/.test(tags) || /luftrettung/i.test(operator)) return 'rescue';
  return group === 'Gov' ? 'state' : null;
}

/** Funkrufnamen der Polizeihubschrauber, jeweils mit Nummer („HUMMEL6“). */
const POLICE_CALLSIGNS: Record<string, string> = {
  HUMMEL: 'Polizei Nordrhein-Westfalen',
  BUSSARD: 'Polizei Baden-Württemberg',
  IBIS: 'Polizei Hessen',
  LIBELLE: 'Polizei Hamburg',
  PHOENIX: 'Polizei Niedersachsen',
  SPERBER: 'Polizei Rheinland-Pfalz',
  BPO: 'Bundespolizei',
};

type Known = Pick<Aircraft, 'id' | 'callsign' | 'registration'>;

function byRule({ id, callsign, registration }: Known): Entry | null {
  if (registration?.startsWith('D-HNW')) return { kind: 'police', operator: POLICE_CALLSIGNS.HUMMEL };
  // Nur deutsche Hubschrauber (oder deutsche Adresse ohne Kennzeichen): Rufnamen sind frei wählbar
  if (registration ? !registration.startsWith('D-H') : !/^3[c-f]/.test(id)) return null;
  const name = /^([A-Z]+)\d{1,4}[A-Z]?$/.exec(callsign ?? '')?.[1] ?? '';
  if (Object.hasOwn(POLICE_CALLSIGNS, name)) return { kind: 'police', operator: POLICE_CALLSIGNS[name] };
  // „Christoph“: Rettungs- und Intensivhubschrauber
  return name === 'CHX' ? { kind: 'rescue', operator: null } : null;
}

export class AircraftRegistry {
  private entries = new Map<string, Entry>();
  private nextAt = 0;
  private inflight: Promise<void> | null = null;
  private readonly now: () => number;

  constructor(private readonly opts: AircraftRegistryOptions) {
    this.now = opts.now ?? Date.now;
    try {
      const saved = JSON.parse(readFileSync(opts.file, 'utf8')) as RegistryFile;
      if (saved?.version !== 1 || !Number.isFinite(saved.fetchedAt)) throw new Error('Unerwartetes Format');
      this.entries = new Map(Object.entries(saved.entries).map(([id, [kind, operator]]) => [id, { kind, operator }]));
      this.nextAt = saved.fetchedAt + opts.refreshMs;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') opts.log?.warn({ err: String(err) }, 'Flugzeugliste unlesbar, wird neu geholt');
    }
  }

  classify(a: Aircraft): Aircraft {
    const rule = byRule(a);
    const listed = this.entries.get(a.id);
    const kind = rule?.kind ?? (a.kind === 'military' && listed?.kind !== 'police' ? 'military' : listed?.kind ?? a.kind);
    return { ...a, kind, operator: rule?.operator ?? listed?.operator ?? null };
  }

  /** Holt die Liste, wenn sie fehlt oder alt ist. Wirft nie; die Karte wartet nicht darauf. */
  refreshIfDue(): Promise<void> {
    if (this.inflight) return this.inflight;
    if (this.now() < this.nextAt) return Promise.resolve();
    this.inflight = this.refresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async refresh(): Promise<void> {
    const { url, timeoutMs, refreshMs, retryAfterFailureMs, minEntries = 1000, fetchImpl = fetch, log } = this.opts;
    log?.info({ provider: 'plane-alert-db', requests: 1 }, 'Externer Abruf');
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const entries = parseRegistry(await res.text());
      if (entries.size < minEntries) throw new Error(`Nur ${entries.size} Einträge`);
      this.entries = entries;
      this.nextAt = this.now() + refreshMs;
    } catch (err) {
      this.nextAt = this.now() + retryAfterFailureMs;
      log?.warn({ provider: 'plane-alert-db', err: String(err) }, 'Flugzeugliste nicht abrufbar');
      return;
    }
    this.save();
  }

  private save() {
    const { file, log } = this.opts;
    const data: RegistryFile = {
      version: 1,
      fetchedAt: this.now(),
      entries: Object.fromEntries([...this.entries].map(([id, e]) => [id, [e.kind, e.operator]])),
    };
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(data));
      renameSync(`${file}.tmp`, file);
    } catch (err) {
      log?.warn({ err: String(err) }, 'Flugzeugliste nicht speicherbar, bleibt nur im Speicher');
    }
  }
}
