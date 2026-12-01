import type {
  TvChannel,
  TvChannelStatus,
  TvLaunch,
  TvLiveBroadcast,
  TvPayload,
  TvReplay,
  TvWebcast,
  TvWebcastKind,
} from '../shared/types.js';

type Log = { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };

export interface TvOptions {
  senVideoId: string;
  nasaVideoId: string;
  /** Optional. Ohne Schlüssel bleibt AUTO bei der ISS. */
  youtubeApiKey: string | null;
  youtubeReferer?: string | null;
  ll2BaseUrl: string;
  /** Normales Abrufintervall für kommende Starts. */
  upcomingIntervalMs: number;
  /** Abrufintervall für vergangene Starts (Replay). */
  previousIntervalMs: number;
  /** Gemeinsames Budget aller Launch-Library-Anfragen pro Stunde. */
  maxLl2RequestsPerHour: number;
  /** YouTube-Prüfung außerhalb der Prüfphase. */
  youtubeIntervalMs: number;
  /** YouTube-Prüfung rund um einen Starttermin. */
  youtubeLiveIntervalMs: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: Log;
}

const HOUR = 3_600_000;
const MIN = 60_000;
/** Prüfphase: von 30 Minuten vor bis 90 Minuten nach dem Starttermin. */
export const CHECK_BEFORE_MS = 30 * MIN;
export const CHECK_AFTER_MS = 90 * MIN;
/** Ein bestätigter Livestream bleibt Kandidat, solange er läuft – höchstens 6 Stunden nach T-0. */
const LIVE_MAX_AFTER_MS = 6 * HOUR;
/** Ab dieser Verschiebung gilt ein Termin als verschoben. */
const DELAY_THRESHOLD_MS = 15 * MIN;
const LL2_RETRY_AFTER_ERROR_MS = 5 * MIN;
const LL2_BACKOFF_BASE_MS = 15 * MIN;
const LL2_BACKOFF_MAX_MS = 2 * HOUR;
const YT_RETRY_AFTER_ERROR_MS = 2 * MIN;
const YT_QUOTA_BACKOFF_MS = HOUR;
/** Ältere YouTube-Ergebnisse gelten nicht mehr als Beleg für „live“. */
const YT_LIVE_TRUST_MS = 10 * MIN;

const VIDEO_ID = /^[\w-]{11}$/;
export const isVideoId = (id: string) => VIDEO_ID.test(id);

/** Video-ID aus üblichen YouTube-Links. Kanal-Links (…/@name/live) liefern null. */
export function youtubeId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m)\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0] ?? null;
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v');
      else id = /^\/(?:live|embed|shorts|v)\/([^/?#]+)/.exec(u.pathname)?.[1] ?? null;
    }
    return id && VIDEO_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

function webcastKind(url: string, videoId: string | null): TvWebcastKind {
  if (videoId) return 'youtube';
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (host === 'x.com' || host === 'twitter.com') return 'x';
  } catch {
    /* ignorieren */
  }
  return 'other';
}

const str = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

function parseWebcast(input: unknown): TvWebcast | null {
  const o = obj(input);
  const url = str(o.url, 2000);
  if (!url) return null;
  try {
    const p = new URL(url).protocol;
    if (p !== 'https:' && p !== 'http:') return null;
  } catch {
    return null;
  }
  const videoId = youtubeId(url);
  return {
    url,
    kind: webcastKind(url, videoId),
    videoId,
    publisher: str(o.publisher, 80),
    title: str(o.title, 200),
    language: str(obj(o.language).code, 8),
    priority: Number.isFinite(o.priority) ? (o.priority as number) : 99,
  };
}

/** Prüft einen Start aus Launch Library 2.3.0 (mode=detailed) und bringt ihn ins eigene Format. */
export function parseLaunch(input: unknown, firstSeenNet: Map<string, number>): TvLaunch | null {
  const o = obj(input);
  const id = str(o.id, 64);
  const name = str(o.name, 200);
  const netMs = typeof o.net === 'string' ? Date.parse(o.net) : NaN;
  if (!id || !name || Number.isNaN(netMs)) return null;

  const st = obj(o.status);
  const status = {
    id: Number.isInteger(st.id) ? (st.id as number) : 0,
    abbrev: str(st.abbrev, 24) ?? '?',
    name: str(st.name, 60) ?? 'Unbekannt',
  };
  const pr = obj(o.net_precision);
  const precision = Number.isInteger(pr.id) ? { id: pr.id as number, name: str(pr.name, 30) ?? '' } : null;
  // Grob terminiert (Stunde oder ungenauer) oder Status TBD/TBC → geschätzt
  const estimated = (precision !== null && precision.id >= 2) || status.id === 2 || status.id === 8;

  const first = firstSeenNet.get(id);
  if (first === undefined) firstSeenNet.set(id, netMs);
  const delayed = first !== undefined && netMs - first >= DELAY_THRESHOLD_MS;

  const lsp = obj(o.launch_service_provider);
  const lspName = str(lsp.name, 80);
  const provider = lspName && lspName.length > 28 ? (str(lsp.abbrev, 24) ?? lspName) : lspName;

  const webcasts = (Array.isArray(o.vid_urls) ? o.vid_urls : [])
    .map(parseWebcast)
    .filter((w): w is TvWebcast => w !== null)
    .sort((a, b) => a.priority - b.priority);

  return {
    id,
    name,
    mission: str(obj(o.mission).name, 120),
    rocket: str(obj(obj(o.rocket).configuration).name, 80),
    provider,
    location: str(obj(obj(o.pad).location).name, 120),
    net: new Date(netMs).toISOString(),
    precision,
    estimated,
    delayed,
    previousNet: delayed ? new Date(first!).toISOString() : null,
    status,
    webcasts,
    webcastLive: o.webcast_live === true,
  };
}

interface YtStatus {
  found: boolean;
  embeddable: boolean;
  actualStart: string | null;
  actualEnd: string | null;
  title: string | null;
}

/**
 * Programm für Orbit TV. Alles serverseitig gecacht und für alle Tabs geteilt:
 *  - Launch Library: kommende Starts alle ~15 min, vergangene stündlich, gemeinsames
 *    Stundenbudget für alle Anfragen, Backoff bei 429 (Retry-After bzw. Angabe im Body).
 *  - YouTube (optional): alle bekannten Kandidaten gebündelt in einem videos.list-Aufruf,
 *    in der Prüfphase rund um einen Start jede Minute, sonst alle 15 min.
 */
export class TvService {
  private upcoming: TvLaunch[] = [];
  private previous: TvLaunch[] = [];
  private launchesAt: number | null = null;
  private ll2Failure: { at: number; reason: string } | null = null;
  private nextUpcomingAt = 0;
  private nextPreviousAt = 0;
  private ll2Requests: number[] = [];
  private ll2BackoffUntil = 0;
  private ll2Backoffs = 0;
  private readonly firstSeenNet = new Map<string, number>();

  private yt = new Map<string, YtStatus>();
  private ytCheckedAt: number | null = null;
  private ytLastAttempt = 0;
  private ytBackoffUntil = 0;
  private ytError: string | null = null;

  private inflight: Promise<void> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: TvOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  async get(): Promise<TvPayload> {
    this.inflight ??= this.refresh().finally(() => {
      this.inflight = null;
    });
    await this.inflight;
    return this.payload(this.now());
  }

  // ── Abrufe ──────────────────────────────────────────────────────────

  private async refresh(): Promise<void> {
    const now = this.now();
    if (now >= this.nextUpcomingAt) await this.fetchLaunches('upcoming');
    if (this.now() >= this.nextPreviousAt) await this.fetchLaunches('previous');
    if (this.youtubeDue(this.now())) await this.checkYoutube();
  }

  /** Gemeinsames Stundenbudget aller Launch-Library-Anfragen. */
  private takeLl2Budget(now: number): boolean {
    this.ll2Requests = this.ll2Requests.filter((t) => now - t < HOUR);
    if (this.ll2Requests.length >= this.opts.maxLl2RequestsPerHour) return false;
    this.ll2Requests.push(now);
    return true;
  }

  private async fetchLaunches(kind: 'upcoming' | 'previous'): Promise<void> {
    const now = this.now();
    const setNext = (at: number) => {
      if (kind === 'upcoming') this.nextUpcomingAt = at;
      else this.nextPreviousAt = at;
    };
    if (now < this.ll2BackoffUntil) return setNext(this.ll2BackoffUntil);
    if (!this.takeLl2Budget(now)) {
      // Budget erschöpft: erst wieder, wenn die älteste Anfrage aus dem Fenster fällt
      return setNext(this.ll2Requests[0] + HOUR);
    }

    const limit = kind === 'upcoming' ? 12 : 8;
    const url = `${this.opts.ll2BaseUrl}/launches/${kind}/?mode=detailed&limit=${limit}`;
    this.opts.log?.info({ provider: 'launch-library', endpoint: kind }, 'Externer Abruf');
    try {
      const res = await this.fetchImpl(url, {
        headers: { accept: 'application/json', 'user-agent': 'futurerunner-dashboard' },
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
      if (res.status === 429) {
        const body = await res.text().catch(() => '');
        const header = Number(res.headers.get('retry-after'));
        const fromBody = Number(/available in (\d+) seconds/i.exec(body)?.[1]);
        const hinted = (Number.isFinite(header) && header > 0 ? header : Number.isFinite(fromBody) ? fromBody : 0) * 1000;
        const backoff = Math.min(LL2_BACKOFF_MAX_MS, Math.max(hinted, LL2_BACKOFF_BASE_MS * 2 ** this.ll2Backoffs));
        this.ll2Backoffs++;
        this.ll2BackoffUntil = this.now() + backoff;
        this.nextUpcomingAt = Math.max(this.nextUpcomingAt, this.ll2BackoffUntil);
        this.nextPreviousAt = Math.max(this.nextPreviousAt, this.ll2BackoffUntil);
        this.ll2Failure = { at: this.now(), reason: 'Abruflimit der Launch Library erreicht' };
        this.opts.log?.warn({ provider: 'launch-library', backoffSeconds: Math.round(backoff / 1000) }, 'Launch Library: 429, Pause');
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = obj(await res.json());
      if (!Array.isArray(body.results)) throw new Error('Unerwartete Antwort');
      const launches = body.results
        .map((r) => parseLaunch(r, this.firstSeenNet))
        .filter((l): l is TvLaunch => l !== null);
      if (kind === 'upcoming') this.upcoming = launches;
      else this.previous = launches;
      this.launchesAt = this.now();
      this.ll2Failure = null;
      this.ll2Backoffs = 0;
      setNext(this.now() + (kind === 'upcoming' ? this.opts.upcomingIntervalMs : this.opts.previousIntervalMs));
    } catch (err) {
      this.ll2Failure = { at: this.now(), reason: 'Launch Library nicht erreichbar' };
      setNext(this.now() + LL2_RETRY_AFTER_ERROR_MS);
      this.opts.log?.warn({ provider: 'launch-library', err: String(err) }, 'Launch-Library-Abruf fehlgeschlagen');
    }
  }

  private allLaunches(): TvLaunch[] {
    const seen = new Set<string>();
    return [...this.upcoming, ...this.previous].filter((l) => !seen.has(l.id) && seen.add(l.id));
  }

  private inWindow(l: TvLaunch, now: number): boolean {
    const net = Date.parse(l.net);
    return now >= net - CHECK_BEFORE_MS && now <= net + CHECK_AFTER_MS;
  }

  private isLive(id: string, now: number): boolean {
    const s = this.yt.get(id);
    return (
      !!s &&
      s.found &&
      s.embeddable &&
      s.actualStart !== null &&
      s.actualEnd === null &&
      this.ytCheckedAt !== null &&
      now - this.ytCheckedAt <= YT_LIVE_TRUST_MS
    );
  }

  /** Starts, deren YouTube-Übertragungen gerade geprüft werden sollen. */
  private launchCandidates(now: number): TvLaunch[] {
    return this.allLaunches().filter((l) => {
      if (!l.webcasts.some((w) => w.videoId)) return false;
      if (this.inWindow(l, now)) return true;
      const net = Date.parse(l.net);
      // läuft laut letzter Prüfung noch → weiter beobachten, bis die Übertragung endet
      return now <= net + LIVE_MAX_AFTER_MS && now >= net - CHECK_BEFORE_MS && l.webcasts.some((w) => w.videoId && this.isLive(w.videoId, now));
    });
  }

  private checkPhase(now: number): boolean {
    return this.launchCandidates(now).length > 0;
  }

  private youtubeDue(now: number): boolean {
    if (!this.opts.youtubeApiKey || now < this.ytBackoffUntil) return false;
    const interval = this.checkPhase(now) ? this.opts.youtubeLiveIntervalMs : this.opts.youtubeIntervalMs;
    return now - this.ytLastAttempt >= interval;
  }

  private replayCandidates(): TvLaunch[] {
    return [...this.previous].sort((a, b) => Date.parse(b.net) - Date.parse(a.net)).slice(0, 4);
  }

  private async checkYoutube(): Promise<void> {
    const now = this.now();
    this.ytLastAttempt = now;
    const ids = new Set<string>([this.opts.senVideoId, this.opts.nasaVideoId]);
    for (const l of [...this.launchCandidates(now), ...this.replayCandidates()]) {
      for (const w of l.webcasts) if (w.videoId) ids.add(w.videoId);
    }
    const list = [...ids].slice(0, 50); // videos.list: höchstens 50 IDs je Aufruf
    const params = new URLSearchParams({
      part: 'snippet,status,liveStreamingDetails',
      id: list.join(','),
      key: this.opts.youtubeApiKey!,
      fields: 'items(id,snippet(title),status(embeddable,privacyStatus),liveStreamingDetails(actualStartTime,actualEndTime))',
    });
    this.opts.log?.info({ provider: 'youtube', videos: list.length }, 'Externer Abruf');
    try {
      const res = await this.fetchImpl(`https://www.googleapis.com/youtube/v3/videos?${params}`, {
        headers: {
          accept: 'application/json',
          ...(this.opts.youtubeReferer ? { referer: this.opts.youtubeReferer } : {}),
        },
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
      if (res.status === 403 || res.status === 429) {
        this.ytBackoffUntil = this.now() + YT_QUOTA_BACKOFF_MS;
        this.ytError = 'YouTube-Kontingent erschöpft oder Schlüssel ungültig';
        this.opts.log?.warn({ provider: 'youtube', status: res.status }, 'YouTube-Prüfung abgelehnt, Pause');
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = obj(await res.json());
      const items = Array.isArray(body.items) ? body.items : [];
      const next = new Map<string, YtStatus>();
      for (const id of list) next.set(id, { found: false, embeddable: false, actualStart: null, actualEnd: null, title: null });
      for (const raw of items) {
        const it = obj(raw);
        const id = str(it.id, 11);
        if (!id || !next.has(id)) continue;
        const st = obj(it.status);
        const live = obj(it.liveStreamingDetails);
        next.set(id, {
          found: st.privacyStatus !== 'private',
          embeddable: st.embeddable === true,
          actualStart: str(live.actualStartTime, 40),
          actualEnd: str(live.actualEndTime, 40),
          title: str(obj(it.snippet).title, 200),
        });
      }
      this.yt = next;
      this.ytCheckedAt = this.now();
      this.ytError = null;
    } catch (err) {
      this.ytBackoffUntil = this.now() + YT_RETRY_AFTER_ERROR_MS;
      this.ytError = 'YouTube-Prüfung fehlgeschlagen';
      this.opts.log?.warn({ provider: 'youtube', err: String(err) }, 'YouTube-Prüfung fehlgeschlagen');
    }
  }

  // ── Antwort ─────────────────────────────────────────────────────────

  private channel(key: 'sen' | 'nasa'): TvChannel {
    const videoId = key === 'sen' ? this.opts.senVideoId : this.opts.nasaVideoId;
    let status: TvChannelStatus = 'unknown';
    const s = this.yt.get(videoId);
    if (s && this.ytCheckedAt !== null) {
      if (!s.found || s.actualEnd) status = 'offline';
      else if (!s.embeddable) status = 'blocked';
      else if (s.actualStart) status = 'live';
    }
    return {
      key,
      name: key === 'sen' ? 'Sen' : 'NASA',
      videoId,
      watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
      channelUrl: key === 'sen' ? 'https://www.youtube.com/@Sen' : 'https://www.youtube.com/@NASA',
      status,
    };
  }

  private liveBroadcasts(now: number): TvLiveBroadcast[] {
    const out: TvLiveBroadcast[] = [];
    const candidates = this.launchCandidates(now).sort((a, b) => Date.parse(a.net) - Date.parse(b.net));
    for (const l of candidates) {
      for (const w of l.webcasts) {
        if (!w.videoId || !this.isLive(w.videoId, now) || out.some((o) => o.videoId === w.videoId)) continue;
        out.push({
          videoId: w.videoId,
          launchId: l.id,
          launchName: l.mission ?? l.name,
          title: this.yt.get(w.videoId)?.title ?? w.title,
          publisher: w.publisher,
          startedAt: this.yt.get(w.videoId)!.actualStart!,
          url: w.url,
        });
      }
    }
    return out;
  }

  private replay(now: number): TvReplay | null {
    const done = this.previous
      .filter((l) => Date.parse(l.net) <= now)
      .sort((a, b) => Date.parse(b.net) - Date.parse(a.net));
    const checked = this.ytCheckedAt !== null;
    for (const l of done) {
      for (const w of l.webcasts) {
        if (!w.videoId) continue;
        const s = this.yt.get(w.videoId);
        if (checked && s && (!s.found || !s.embeddable)) continue;
        return { launch: l, webcast: w, embeddable: checked && s ? true : null };
      }
    }
    // Kein abspielbares YouTube-Video: jüngster Start mit irgendeinem Webcast (z. B. X) als Link
    const linkOnly = done.find((l) => l.webcasts.length > 0);
    return linkOnly ? { launch: linkOnly, webcast: linkOnly.webcasts[0], embeddable: false } : null;
  }

  private payload(now: number): TvPayload {
    const upcoming = this.upcoming
      .filter((l) => Date.parse(l.net) > now - CHECK_AFTER_MS && ![3, 4, 7].includes(l.status.id))
      .sort((a, b) => Date.parse(a.net) - Date.parse(b.net));
    const next = upcoming.find((l) => Date.parse(l.net) > now) ?? null;
    const stale = this.ll2Failure !== null && (this.launchesAt === null || this.ll2Failure.at >= this.launchesAt);
    return {
      channels: [this.channel('sen'), this.channel('nasa')],
      live: this.liveBroadcasts(now),
      onAir: this.allLaunches().filter((l) => l.webcasts.length > 0 && this.inWindow(l, now)),
      next,
      upcoming: upcoming.slice(0, 5),
      replay: this.replay(now),
      youtube: {
        enabled: !!this.opts.youtubeApiKey,
        checkedAt: this.ytCheckedAt !== null ? new Date(this.ytCheckedAt).toISOString() : null,
        checkPhase: !!this.opts.youtubeApiKey && this.checkPhase(now),
        error: this.ytError,
      },
      launches: {
        fetchedAt: this.launchesAt !== null ? new Date(this.launchesAt).toISOString() : null,
        stale,
        staleReason: stale ? this.ll2Failure!.reason : null,
      },
      generatedAt: new Date(now).toISOString(),
    };
  }
}
