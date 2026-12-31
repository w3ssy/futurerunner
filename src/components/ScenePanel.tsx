import type { ReactNode } from 'react';
import type { PanelState } from '../panels';

interface HeadProps {
  id: string;
  title: ReactNode;
  /** Name für die Schaltfläche, z. B. „Wetter“. */
  name: string;
  panel: PanelState;
  /** Rechts in der Titelzeile; eingeklappt steht dort das Wichtigste. */
  meta?: ReactNode;
  /** Weitere Bedienelemente vor dem Pfeil. */
  actions?: ReactNode;
  level?: 1 | 2;
}

/** Titelzeile aller Felder im Stadtfenster; ein Klick irgendwo darauf klappt das Feld auf oder zu.
    Bei entsperrtem Layout verschiebt Ziehen das Feld (useArrange.ts). */
export function PanelHead({ id, title, name, panel, meta, actions, level = 2 }: HeadProps) {
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <header className="spanel-head">
      <Heading id={id} className="spanel-title" tabIndex={level === 1 ? -1 : undefined}>
        {title}
      </Heading>
      <div className="spanel-meta">{meta}</div>
      {actions}
      <button
        type="button"
        className="spanel-toggle"
        aria-expanded={panel.open}
        aria-label={`${name} ${panel.open ? 'einklappen' : 'ausklappen'}`}
        aria-keyshortcuts={panel.movable ? 'Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown' : undefined}
        title={`${panel.open ? 'Einklappen' : 'Ausklappen'}${panel.movable ? ' · Ziehen zum Verschieben' : ''}`}
        onClick={panel.onToggle}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </button>
    </header>
  );
}

/** Feld im Stadtfenster: gläserner Rahmen, Titelzeile, einklappbarer Inhalt. */
export function ScenePanel({ className, children, ...head }: HeadProps & { className: string; children: ReactNode }) {
  return (
    <section className={`spanel ${className}`} data-panel={head.panel.id} data-open={head.panel.open} aria-labelledby={head.id}>
      <PanelHead {...head} />
      <div className="spanel-fold" inert={!head.panel.open}>
        <div className="spanel-body">{children}</div>
      </div>
    </section>
  );
}
