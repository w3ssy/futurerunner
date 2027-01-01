import type { AircraftPhoto } from '../shared/types.js';

export interface AircraftPhotosOptions {
  url: string;
  /** Verzeichnis ICAO-Adresse → Kennzeichen (adsbdb.com) zum Gegenprüfen. */
  registryUrl: string;
  cacheTtlMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

export class AircraftPhotoUnavailableError extends Error {}

const MAX_ENTRIES = 500;
/** Vorschaubilder haben wenige Kilobyte. */
const MAX_IMAGE_BYTES = 200_000;

/** Nur Adressen der Quelle selbst: Der Server ruft sie ab bzw. der Browser verlinkt sie. */
function ownUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !URL.canParse(v)) return null;
  const u = new URL(v);
  return u.protocol === 'https:' && (u.hostname === 'airport-data.com' || u.hostname.endsWith('.airport-data.com')) ? u.href : null;
}

/** Erstes Foto der Antwort; null, wenn Bild, Link oder Fotograf (Nennung) fehlt. */
export function parsePhoto(input: unknown): { image: string; link: string; photographer: string } | null {
  const data = (input as { data?: unknown } | null)?.data;
  const p = (Array.isArray(data) ? data[0] : null) as Record<string, unknown> | null | undefined;
  const [image, link] = [ownUrl(p?.image), ownUrl(p?.link)];
  const photographer = typeof p?.photographer === 'string' ? p.photographer.trim().slice(0, 80) : '';
  return image && link && photographer ? { image, link, photographer } : null;
}

const plain = (registration: string) => registration.replace(/[^a-z0-9]/gi, '').toUpperCase();

/** Führt das Verzeichnis die ICAO-Adresse unter diesem Kennzeichen? */
export function confirms(input: unknown, registration: string): boolean {
  const known = (input as { response?: { aircraft?: { registration?: unknown } } } | null)?.response?.aircraft?.registration;
  return typeof known === 'string' && plain(known) !== '' && plain(known) === plain(registration);
}

/**
 * Foto zum angeklickten Flugzeug von airport-data.com. Fragt nur auf Anfrage und merkt sich auch „kein Foto“.
 * Die Quelle sucht allein nach ICAO-Adresse, und die wird nach einer Abmeldung neu vergeben: Ohne Gegenprüfung
 * des Kennzeichens käme das Foto des Vorgängers.
 */
export class AircraftPhotoService {
  private readonly cache = new Map<string, { at: number; photo: AircraftPhoto | null }>();
  private readonly inflight = new Map<string, Promise<AircraftPhoto | null>>();
  /** Nach einem Fehler vorher nicht erneut fragen. */
  private nextAt = 0;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: AircraftPhotosOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  /** id: ICAO-Adresse, sechs Hex-Ziffern in Kleinbuchstaben; registration: gerade gemeldetes Kennzeichen. */
  async get(id: string, registration: string): Promise<AircraftPhoto | null> {
    const key = `${id}|${plain(registration)}`;
    const known = this.cache.get(key);
    if (known && this.now() - known.at < this.opts.cacheTtlMs) return known.photo;
    let job = this.inflight.get(key);
    if (!job) {
      if (this.now() < this.nextAt) throw new AircraftPhotoUnavailableError('Foto nicht abrufbar');
      job = this.load(id, registration, key).finally(() => this.inflight.delete(key));
      this.inflight.set(key, job);
    }
    return job;
  }

  private async load(id: string, registration: string, key: string): Promise<AircraftPhoto | null> {
    const { url, registryUrl, timeoutMs, retryAfterFailureMs, log } = this.opts;
    let provider = 'adsbdb';
    const fetchFrom = (target: string, accept: string) =>
      this.fetchImpl(target, { headers: { accept, 'user-agent': 'futurerunner-dashboard' }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    try {
      /** null = dort unbekannt */
      const ask = async (target: string): Promise<unknown> => {
        log?.info({ provider, requests: 1 }, 'Externer Abruf');
        const res = await fetchFrom(target, 'application/json');
        if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
        return res.ok ? res.json() : null;
      };
      const confirmed = confirms(await ask(`${registryUrl}/${id}`), registration);
      provider = 'airport-data';
      const found = confirmed ? parsePhoto(await ask(`${url}?m=${id}&n=1`)) : null;
      let photo: AircraftPhoto | null = null;
      if (found) {
        const img = await fetchFrom(found.image, 'image/jpeg');
        if (!img.ok || !img.headers.get('content-type')?.startsWith('image/jpeg')) throw new Error(`Bild: HTTP ${img.status}`);
        const bytes = Buffer.from(await img.arrayBuffer());
        if (bytes.length > MAX_IMAGE_BYTES) throw new Error('Bild zu groß');
        photo = { image: `data:image/jpeg;base64,${bytes.toString('base64')}`, link: found.link, photographer: found.photographer };
      }
      this.cache.delete(key);
      this.cache.set(key, { at: this.now(), photo });
      if (this.cache.size > MAX_ENTRIES) this.cache.delete(this.cache.keys().next().value!);
      return photo;
    } catch (err) {
      this.nextAt = this.now() + retryAfterFailureMs;
      log?.warn({ provider, err: String(err) }, 'Foto-Abruf fehlgeschlagen');
      throw new AircraftPhotoUnavailableError('Foto nicht abrufbar');
    }
  }
}
