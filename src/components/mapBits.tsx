import type { AircraftKind, HazardSource } from '../../shared/types';
import { count, formatTime } from '../format';
import { KIND_NAME, WARNING_ICON, type WarningKind } from '../map/warningKinds';
import { iconPath, KIND_COLOR, KIND_LABEL } from '../map/kinds';

/* Kleine Bausteine, die Seitenleiste und Übersicht der Lagekarte gemeinsam nutzen. */

export const span = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' });

export const period = (from: string, to: string | null) =>
  to ? `${span.format(new Date(from))} bis ${span.format(new Date(to))}` : `seit ${day.format(new Date(from))}, bis auf Weiteres`;

export const away = (km: number) => (km ? ` · ${km < 1 ? 'unter 1' : count(Math.round(km))} km entfernt` : '');

export const NewBadge = () => <span className="lmap-new">Neu</span>;

/** Stand oder Störung einer Quelle. „Keine“ nur, wenn sie wirklich geantwortet hat. */
export function SourceStatus({ source, empty, none }: { source: HazardSource<unknown> | undefined; empty: boolean; none: string }) {
  const reason = source?.error;
  if (reason) return <p className="spanel-warn">{reason}{source?.fetchedAt ? ` · Stand ${formatTime(source.fetchedAt)}` : ''}</p>;
  if (!source?.fetchedAt) return <p className="lmap-dim">wird geladen …</p>;
  return empty ? <p className="lmap-dim">{none} · Stand {formatTime(source.fetchedAt)}</p> : null;
}

/** Zeichen der Warnart, dasselbe wie auf der Karte. */
export function WarningSymbol({ kind, color, active }: { kind: WarningKind; color: string; active: boolean }) {
  return (
    <svg className="lmap-symbol" viewBox="-3 -3 22 22" role="img">
      <title>{KIND_NAME[kind]}</title>
      <circle cx="8" cy="8" r="10.25" fill={active ? color : 'none'} stroke={color} strokeWidth="1.5" />
      <path d={WARNING_ICON[kind]} fill="none" stroke={active ? '#071015' : color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Zeichen für Polizei, Rettung, Militär usw.; mit title auch für Screenreader. */
export function KindIcon({ kind, helicopter = false, title = false }: { kind: AircraftKind; helicopter?: boolean; title?: boolean }) {
  return (
    <svg className="lmap-kind" viewBox="0 0 12 12" {...(title ? { role: 'img' } : { 'aria-hidden': true })}>
      {title ? <title>{helicopter ? `${KIND_LABEL[kind]}, Hubschrauber` : KIND_LABEL[kind]}</title> : null}
      <path d={iconPath(kind, helicopter)} fill={KIND_COLOR[kind]} fillRule="evenodd" />
    </svg>
  );
}
