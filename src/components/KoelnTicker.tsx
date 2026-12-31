import { useLayoutEffect, useRef, useState } from 'react';
import type { TickerItem, TickerPayload } from '../../shared/types';
import { formatTime } from '../format';
import type { PanelState } from '../panels';
import { PanelHead } from './ScenePanel';

interface Props {
  data: TickerPayload | null;
  error: string | null;
  now: number;
  panel: PanelState;
}

/** Laufgeschwindigkeit in CSS-Pixeln pro Sekunde – ruhig lesbar wie bei TV-Tickern. */
const SPEED = 70;
/** Meldungen jünger als das gelten als „Neu“. */
const FRESH_MS = 45 * 60_000;

type LedState = 'live' | 'stale' | 'wait' | 'error';

/**
 * Laufband im n-tv-Stil mit Kölner Lokalnachrichten (Kölner Stadt-Anzeiger) in der
 * Titelzeile des Felds; eingeklappt bleiben Name und Stand.
 * Die Liste steht zweimal hintereinander, damit das Band nahtlos endlos läuft;
 * die Kopie ist für Screenreader und Tastatur ausgeblendet. Anhalten per
 * Pausentaste, Maus oder Fokus; bei „Bewegung reduzieren“ steht das Band
 * still und lässt sich seitlich scrollen.
 */
export function KoelnTicker({ data, error, now, panel }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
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
  }, [items, panel.open]);

  const led: LedState = data ? (data.stale ? 'stale' : 'live') : error ? 'error' : 'wait';

  return (
    <section className="spanel ticker" data-panel={panel.id} data-open={panel.open} aria-labelledby="ticker-title" data-paused={paused || undefined}>
      <PanelHead
        id="ticker-title"
        name="Köln Live"
        panel={panel}
        title={
          <>
            <span className="ticker-led" data-state={led} aria-hidden="true" /> Köln <span className="ticker-badge-live">Live</span>
          </>
        }
        meta={
          <>
            {panel.open ? (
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
            ) : null}
            {data ? (
              <p className="ticker-status" data-state={led} title={data.stale && data.staleReason ? data.staleReason : undefined}>
                {data.stale ? <span className="ticker-state">Veraltet</span> : <span className="ticker-state ticker-state--live">Stand</span>}
                <time className="ticker-stand" dateTime={data.fetchedAt}>
                  {formatTime(data.fetchedAt)}
                </time>
                <a className="ticker-source" href={data.sourceUrl} target="_blank" rel="noopener noreferrer">
                  KStA
                  <span className="sr-only"> – {data.source}</span>
                </a>
              </p>
            ) : null}
          </>
        }
        actions={
          panel.open && items.length ? (
            <button
              type="button"
              className="ticker-pause"
              aria-pressed={paused}
              aria-label={paused ? 'Laufband fortsetzen' : 'Laufband anhalten'}
              title={paused ? 'Fortsetzen' : 'Anhalten'}
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? (
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4.5 2.5v11l9-5.5z" fill="currentColor" />
                </svg>
              ) : (
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 2.5h3v11H4zM9 2.5h3v11H9z" fill="currentColor" />
                </svg>
              )}
            </button>
          ) : null
        }
      />
    </section>
  );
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
