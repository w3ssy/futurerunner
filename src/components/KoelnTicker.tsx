import { useLayoutEffect, useRef } from 'react';
import type { TickerItem, TickerPayload } from '../../shared/types';
import { formatTime } from '../format';

interface Props {
  data: TickerPayload | null;
  error: string | null;
  now: number;
}

/** Laufgeschwindigkeit in CSS-Pixeln pro Sekunde – ruhig lesbar wie bei TV-Tickern. */
const SPEED = 70;
/** Meldungen jünger als das gelten als „Neu“. */
const FRESH_MS = 45 * 60_000;

/**
 * Laufband im n-tv-Stil mit Kölner Lokalnachrichten (Kölner Stadt-Anzeiger).
 * Die Liste steht zweimal hintereinander, damit das Band nahtlos endlos läuft;
 * die Kopie ist für Screenreader und Tastatur ausgeblendet. Anhalten mit Maus
 * oder Fokus, bei „Bewegung reduzieren“ steht es still und lässt sich scrollen.
 */
export function KoelnTicker({ data, error, now }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const items = data?.items ?? [];

  // Dauer aus der tatsächlichen Breite, damit das Tempo unabhängig von der Textmenge ist
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const update = () => {
      const half = track.scrollWidth / 2;
      track.style.setProperty('--ticker-dur', `${Math.max(20, half / SPEED).toFixed(1)}s`);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(track);
    return () => ro.disconnect();
  }, [items]);

  return (
    <section className="ticker" aria-labelledby="ticker-title" data-stale={data?.stale || undefined}>
      <h2 id="ticker-title" className="ticker-label">
        <span className="ticker-dot" aria-hidden="true" />
        Köln <span className="ticker-live">Live</span>
      </h2>

      <div className="ticker-window">
        {items.length ? (
          <div ref={trackRef} className="ticker-track">
            <TickerList items={items} now={now} />
            <TickerList items={items} now={now} copy />
          </div>
        ) : (
          <p className="ticker-wait" role="status">
            {error ? `Nicht abrufbar: ${error}` : 'Meldungen werden geladen …'}
          </p>
        )}
      </div>

      {data ? (
        <a className="ticker-source" href={data.sourceUrl} target="_blank" rel="noopener noreferrer" title={tickerStatus(data)}>
          {data.stale ? <span className="ticker-stale">Veraltet · </span> : null}
          KStA
          <span className="sr-only"> – {data.source}, {tickerStatus(data)}</span>
        </a>
      ) : null}
    </section>
  );
}

function tickerStatus(data: TickerPayload) {
  const base = `Stand ${formatTime(data.fetchedAt)} Uhr`;
  return data.stale && data.staleReason ? `${base} · ${data.staleReason}` : base;
}

function TickerList({ items, now, copy = false }: { items: TickerItem[]; now: number; copy?: boolean }) {
  return (
    <ul className="ticker-list" aria-hidden={copy || undefined}>
      {items.map((item) => {
        const fresh = now - Date.parse(item.publishedAt) < FRESH_MS;
        return (
          <li key={item.id} className="ticker-item">
            {fresh ? <span className="ticker-new">Neu</span> : null}
            <time className="ticker-time" dateTime={item.publishedAt}>
              {formatTime(item.publishedAt)}
            </time>
            <span className="ticker-section">{item.section}</span>
            <a className="ticker-title" href={item.url} target="_blank" rel="noopener noreferrer" tabIndex={copy ? -1 : undefined}>
              {item.title}
            </a>
            {item.paid ? (
              <span className="ticker-plus" title="Artikel hinter der Bezahlschranke">
                KStA+
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
