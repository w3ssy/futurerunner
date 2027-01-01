/** Ablauf der Präsentation: welche Folie läuft, wann gewechselt wird, was ein Ereignis unterbricht. */

export const SLIDES = [
  { id: 'home', title: 'Lagekarte · Umgebung', ms: 45_000 },
  { id: 'country', title: 'Lagekarte · Deutschland', ms: 20_000 },
  { id: 'city', title: 'Wetter', ms: 25_000 },
  { id: 'control', title: 'Control Center', ms: 20_000 },
  { id: 'social', title: 'Social', ms: 20_000 },
  { id: 'news', title: 'Nachrichten', ms: 25_000 },
] as const;
export type SlideId = (typeof SLIDES)[number]['id'];
export const EVENT_MS = 60_000;
/** So lange nach dem letzten Auftauchen gilt ein Ereignis noch als dasselbe (Flugzeuge verlieren kurz das Signal). */
const FORGET_MS = 30 * 60_000;

/** Neue Warnung für Zuhause oder Notfall eines Flugzeugs. */
export interface MapEvent {
  key: string;
  /** Kennung auf der Karte. */
  id: string;
  title: string;
}

export interface Show {
  slide: SlideId;
  /** Beginn der laufenden Folie bzw. des Ereignisses. */
  since: number;
  /** Angehalten seit; null = läuft. */
  paused: number | null;
  /** Unterbricht die Folie und zeigt die Karte. */
  event: MapEvent | null;
  queue: readonly MapEvent[];
  /** Schon gemeldete Ereignisse mit dem Zeitpunkt, zu dem sie zuletzt vorlagen. */
  known: Readonly<Record<string, number>>;
}

export type Available = (id: SlideId) => boolean;

/** known: nach einer erneuten Anmeldung mitgeben, sonst spränge ein andauerndes Ereignis noch einmal. */
export const startShow = (now: number, known: Show['known'] = {}): Show => ({ slide: 'home', since: now, paused: null, event: null, queue: [], known });

/** Was gerade zu sehen ist: Ereignisse stehen immer auf der Karte der Umgebung. */
export const visibleSlide = (s: Show): SlideId => (s.event ? 'home' : s.slide);
export const durationOf = (s: Show): number => (s.event ? EVENT_MS : SLIDES.find((x) => x.id === s.slide)!.ms);

function neighbour(from: SlideId, dir: 1 | -1, available: Available): SlideId {
  const at = SLIDES.findIndex((s) => s.id === from);
  for (let i = 1; i < SLIDES.length; i++) {
    const { id } = SLIDES[(at + dir * i + SLIDES.length * i) % SLIDES.length];
    if (available(id)) return id;
  }
  return available(from) ? from : 'home';
}

/** Blättern; während eines Ereignisses beendet es nur dieses. */
export function step(s: Show, dir: 1 | -1, now: number, available: Available): Show {
  const base = { ...s, since: now, paused: s.paused === null ? null : now };
  if (s.event) return { ...base, event: s.queue[0] ?? null, queue: s.queue.slice(1) };
  return { ...base, slide: neighbour(s.slide, dir, available) };
}

/** Im Sekundentakt: weiterschalten, wenn die Zeit um ist oder die Folie keine Daten mehr hat. */
export function tick(s: Show, now: number, available: Available): Show {
  if (s.paused !== null) return s;
  if (now - s.since >= durationOf(s) || (!s.event && !available(s.slide))) return step(s, 1, now, available);
  return s;
}

export function togglePause(s: Show, now: number): Show {
  if (s.paused === null) return { ...s, paused: now };
  return startNext({ ...s, since: s.since + now - s.paused, paused: null }, now);
}

/** Aktuell vorliegende Ereignisse; neue springen sofort zur Karte, angehalten warten sie. */
export function report(s: Show, events: readonly MapEvent[], now: number): Show {
  const fresh = events.filter((e) => s.known[e.key] === undefined || now - s.known[e.key] > FORGET_MS);
  if (!events.length) return s;
  const known = Object.fromEntries(Object.entries(s.known).filter(([, at]) => now - at <= FORGET_MS));
  for (const e of events) known[e.key] = now;
  return startNext({ ...s, known, queue: [...s.queue, ...fresh] }, now);
}

function startNext(s: Show, now: number): Show {
  if (s.event || s.paused !== null || !s.queue.length) return s;
  return { ...s, event: s.queue[0], queue: s.queue.slice(1), since: now };
}
