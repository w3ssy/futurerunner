import type { ControlCenterPayload, ControlCenterStorage } from '../shared/types.js';

/**
 * Kennzahlen aus dem FW+ Control Center (Notion), aufbereitet von einem n8n-Workflow
 * („API · Control Center Kennzahlen“): offene Tasks, Neu/Erledigt der letzten 7 Tage,
 * offene IT-Tickets (Zammad) je Quelle und Speicherauslastung je System.
 * Der Endpunkt ist per Header-Auth geschützt; URL und Token kommen aus der .env.
 */

export interface ControlCenterOptions {
  url: string;
  /** Name des Auth-Headers, den der n8n-Webhook erwartet */
  headerName: string;
  token: string;
  cacheTtlMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

export class ControlCenterUnavailableError extends Error {}

type Data = Omit<ControlCenterPayload, 'fetchedAt' | 'stale' | 'staleReason'>;

const MAX_STORAGE = 12;
const MAX_SOURCES = 12;

function count(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1_000_000 ? Math.round(v) : null;
}

function gb(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 10_000_000 ? v : null;
}

function isoOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function text(v: unknown, max = 60): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s && s.length <= max ? s : null;
}

/**
 * Antwort des n8n-Workflows prüfen und ins eigene Format übernehmen (schema_version 1).
 * Unplausible Einzelwerte fallen weg; fehlen Pflichtwerte, ist das Ergebnis null.
 */
export function parseKennzahlen(input: unknown): Data | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  if (o.schema_version !== 1) return null;
  const a = o.arbeit as Record<string, unknown> | undefined;
  if (!a || typeof a !== 'object') return null;

  const open = count(a.offen);
  const new7d = count(a.neu_7_tage);
  const done7d = count(a.erledigt_7_tage);
  const total = count(a.gesamt);
  const ticketsOpen = count(a.it_tickets_offen);
  if (open === null || new7d === null || done7d === null || total === null || ticketsOpen === null) return null;

  const ticketsBySource: { source: string; count: number }[] = [];
  const bySource = a.it_tickets_nach_quelle;
  if (bySource && typeof bySource === 'object' && !Array.isArray(bySource)) {
    for (const [k, v] of Object.entries(bySource as Record<string, unknown>)) {
      const source = text(k);
      const n = count(v);
      if (source && n !== null) ticketsBySource.push({ source, count: n });
      if (ticketsBySource.length >= MAX_SOURCES) break;
    }
  }

  const storage: ControlCenterStorage[] = [];
  const infra = o.infrastruktur as Record<string, unknown> | undefined;
  const list = infra && typeof infra === 'object' ? infra.speicher : null;
  if (Array.isArray(list)) {
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const s = raw as Record<string, unknown>;
      const system = text(s.system);
      const freeGb = gb(s.frei_gb);
      const usedGb = gb(s.belegt_gb);
      if (!system || freeGb === null || usedGb === null) continue;
      const totalGb = gb(s.gesamt_gb) ?? freeGb + usedGb;
      const pct = s.auslastung_prozent;
      const usagePercent =
        typeof pct === 'number' && Number.isFinite(pct) && pct >= 0 && pct <= 100
          ? pct
          : totalGb > 0
            ? Math.round((usedGb / totalGb) * 10_000) / 100
            : null;
      storage.push({ system, freeGb, usedGb, totalGb, usagePercent, updatedAt: isoOrNull(s.aktualisiert) });
      if (storage.length >= MAX_STORAGE) break;
    }
  }

  return {
    source: text(o.quelle) ?? 'FW+ Control Center',
    generatedAt: isoOrNull(o.generated_at) ?? new Date().toISOString(),
    work: { open, new7d, done7d, total, ticketsOpen, ticketsBySource },
    storage,
  };
}

/** Verständlicher Grund für einen fehlgeschlagenen Abruf (ohne Token oder URL preiszugeben). */
function reasonFor(err: unknown): string {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) return 'Zeitüberschreitung beim Control Center';
  if (err instanceof HttpError) {
    if (err.status === 401 || err.status === 403) return 'Zugang abgelehnt – Token prüfen';
    if (err.status === 404) return 'Endpunkt nicht gefunden – Workflow aktiv?';
    if (err.status === 502) return 'Notion über n8n nicht erreichbar';
    return `Control Center antwortet mit HTTP ${err.status}`;
  }
  if (err instanceof FormatError) return 'Unerwartete Antwort vom Control Center';
  return 'Control Center nicht erreichbar';
}

class HttpError extends Error {
  constructor(public readonly status: number) {
    super(`HTTP ${status}`);
  }
}
class FormatError extends Error {}

/**
 * Control-Center-Kennzahlen, serverseitig gecacht – gleicher Schutz wie bei den anderen
 * Quellen: Cache-Fenster, ein gemeinsamer laufender Abruf, Wartezeit nach Fehlern,
 * letzter Stand bleibt mit „Veraltet“ sichtbar.
 */
export class ControlCenterService {
  private last: { data: Data; at: number } | null = null;
  private lastFailure: { at: number; reason: string } | null = null;
  private inflight: Promise<void> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: ControlCenterOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async get(): Promise<ControlCenterPayload> {
    const now = this.now();
    const fresh = this.last !== null && now - this.last.at < this.opts.cacheTtlMs;
    const coolingDown = this.lastFailure !== null && now - this.lastFailure.at < this.opts.retryAfterFailureMs;
    if (!fresh && !coolingDown) {
      this.inflight ??= this.refresh().finally(() => {
        this.inflight = null;
      });
      await this.inflight;
    }
    if (!this.last) throw new ControlCenterUnavailableError(this.lastFailure?.reason ?? 'Control Center nicht erreichbar');
    const stale = this.lastFailure !== null && this.lastFailure.at >= this.last.at;
    return {
      ...this.last.data,
      fetchedAt: new Date(this.last.at).toISOString(),
      stale,
      staleReason: stale ? this.lastFailure!.reason : null,
    };
  }

  private async refresh(): Promise<void> {
    this.opts.log?.info({ provider: 'control-center', requests: 1 }, 'Externer Abruf');
    try {
      const res = await this.fetchImpl(this.opts.url, {
        headers: { accept: 'application/json', [this.opts.headerName]: this.opts.token },
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
      if (!res.ok) throw new HttpError(res.status);
      // n8n liefert bei falschem Pfad die Editor-Oberfläche (HTML) – das ist kein Treffer
      if (!(res.headers.get('content-type') ?? '').includes('json')) throw new FormatError('kein JSON');
      const data = parseKennzahlen(await res.json().catch(() => null));
      if (!data) throw new FormatError('Format');
      this.last = { at: this.now(), data };
      this.lastFailure = null;
    } catch (err) {
      const reason = reasonFor(err);
      this.lastFailure = { at: this.now(), reason };
      this.opts.log?.warn({ provider: 'control-center', err: String(err) }, 'Control-Center-Abruf fehlgeschlagen');
    }
  }
}
