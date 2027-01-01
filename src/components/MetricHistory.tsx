import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { StatsMetric } from '../../shared/types';
import { api, UnauthorizedError } from '../api';
import { count, dayName, shortDate } from '../format';
import { addDays, daysBetween, historyView, niceTicks, type HistoryView } from '../history';

export interface MetricRef {
  /** Schlüssel in /api/stats, z. B. „cc:open“ */
  id: string;
  label: string;
}
export type OpenHistory = (metric: MetricRef) => void;

const RANGES = [7, 30, 90] as const;
type Range = (typeof RANGES)[number];
const RANGE_KEY = 'fr-history-range';

function storedRange(): Range {
  try {
    const v = Number(localStorage.getItem(RANGE_KEY));
    return RANGES.find((r) => r === v) ?? 30;
  } catch {
    return 30;
  }
}

const oneDigit = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
const signed = (n: number, fmt: (n: number) => string = count) => (n === 0 ? '±0' : `${n > 0 ? '+' : '−'}${fmt(Math.abs(n))}`);
/** Datum mit Jahr, sobald es nicht das laufende ist. */
const dateLabel = (date: string, today: string) => `${shortDate(date)}${date.slice(0, 4) === today.slice(0, 4) ? '' : date.slice(0, 4)}`;

interface Props {
  metric: MetricRef;
  today: string;
  onClose: () => void;
  onExpired: () => void;
}

/** Verlauf einer Kennzahl aus der Server-Statistik: Kurve, Änderung, Rekorde und Tabelle. */
export function MetricHistory({ metric, today, onClose, onExpired }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [range, setRange] = useState(storedRange);
  const [state, setState] = useState<{ data: StatsMetric | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });

  useEffect(() => {
    const dlg = ref.current;
    if (dlg && !dlg.open) dlg.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    // ein Tag mehr als der längste Zeitraum: liefert den Stand davor
    api
      .stats(Math.max(...RANGES) + 1)
      .then((p) => active && setState({ data: p.metrics[metric.id] ?? null, error: null, loading: false }))
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof UnauthorizedError) onExpired();
        else setState({ data: null, error: err instanceof Error ? err.message : 'Unbekannter Fehler', loading: false });
      });
    return () => {
      active = false;
    };
  }, [metric.id, onExpired]);

  function choose(r: Range) {
    setRange(r);
    try {
      localStorage.setItem(RANGE_KEY, String(r));
    } catch {
      /* Auswahl gilt dann nur für dieses Fenster */
    }
  }

  const { data, error, loading } = state;
  const view = data ? historyView(data, range, today) : null;

  return (
    <dialog
      ref={ref}
      className="pw-dialog history"
      aria-labelledby="history-title"
      onClose={onClose}
      onClick={(e) => {
        // Klick auf den Hintergrund: Ziel ist dann das <dialog> selbst
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <div className="history-inner">
        <header className="history-head">
          <h2 id="history-title" className="pw-title">
            {metric.label}
          </h2>
          <div className="history-ranges" role="group" aria-label="Zeitraum">
            {RANGES.map((r) => (
              <button key={r} type="button" className="history-range" aria-pressed={r === range} onClick={() => choose(r)}>
                {r} Tage
              </button>
            ))}
          </div>
        </header>

        {data && view ? (
          <>
            <Summary data={data} view={view} today={today} />
            {view.days.length ? (
              <>
                <Chart key={`${metric.id}:${range}`} view={view} today={today} label={metric.label} />
                <DayTable view={view} today={today} />
              </>
            ) : (
              <p className="history-empty">In den letzten {range} Tagen wurde nichts aufgezeichnet.</p>
            )}
          </>
        ) : (
          <p className="history-empty" role="status">
            {loading ? 'Verlauf wird geladen …' : error ? `✕ ${error}` : 'Für diese Kennzahl gibt es noch keine Aufzeichnung.'}
          </p>
        )}

        <footer className="history-foot">
          <p className="pw-hint">{data ? `Aufzeichnung seit ${dateLabel(data.since, today)}` : ''}</p>
          <a className="btn btn--ghost" href="/api/stats?format=csv&days=1100" download="kennzahlen.csv">
            CSV
          </a>
          <button type="button" className="btn btn--primary" onClick={() => ref.current?.close()}>
            Schließen
          </button>
        </footer>
      </div>
    </dialog>
  );
}

function Summary({ data, view, today }: { data: StatsMetric; view: HistoryView; today: string }) {
  const c = view.change;
  // auf 0 gerundete Tagesschnitte entfallen
  const perDay = c?.perDay ? Math.round(c.perDay * 10) / 10 : 0;
  return (
    <dl className="history-stats">
      <div>
        <dt>Aktuell</dt>
        <dd>{count(data.current)}</dd>
      </div>
      <div>
        <dt>Trend</dt>
        <dd>{c ? `${c.value > 0 ? '↗' : c.value < 0 ? '↘' : '→'} ${signed(c.value)}` : '–'}</dd>
        {c ? (
          <dd className="history-note">
            seit {dateLabel(c.since, today)}
            {perDay ? ` · Ø ${signed(perDay, oneDigit.format)}/Tag` : ''}
          </dd>
        ) : null}
      </div>
      <div>
        <dt>Höchststand</dt>
        <dd>{count(data.high.value)}</dd>
        <dd className="history-note">{dateLabel(data.high.date, today)}</dd>
      </div>
      <div>
        <dt>Tiefststand</dt>
        <dd>{count(data.low.value)}</dd>
        <dd className="history-note">{dateLabel(data.low.date, today)}</dd>
      </div>
    </dl>
  );
}

const PAD = { top: 14, right: 18, bottom: 28 };

interface ChartProps {
  view: HistoryView;
  today: string;
  label: string;
  height?: number;
  /** Vergrößert Schrift und Linien, z. B. für die Präsentation. */
  zoom?: number;
}

export function Chart({ view, today, label, height: H = 240, zoom = 1 }: ChartProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const clipId = useId();
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth / zoom));
    ro.observe(el);
    return () => ro.disconnect();
  }, [zoom]);

  const { days, before, from, to } = view;
  const values = [...days.map((d) => d.end), ...(before ? [before.value] : [])];
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const left = 14 + Math.max(...ticks.map((t) => count(t).length)) * 8;
  const span = daysBetween(from, to);
  const plotW = Math.max(1, width - left - PAD.right);
  const x = (date: string) => left + (daysBetween(from, date) / span) * plotW;
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);

  // Durchgezogen nur zwischen aufeinanderfolgenden Tagen; Lücken in der Aufzeichnung gestrichelt.
  const points = [...(before ? [{ date: before.date, value: before.value }] : []), ...days.map((d) => ({ date: d.date, value: d.end }))];
  let solid = '';
  let dashed = '';
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const seg = `M${x(a.date)} ${y(a.value)}L${x(b.date)} ${y(b.value)}`;
    if (daysBetween(a.date, b.date) === 1) solid += seg;
    else dashed += seg;
  }

  const labelCount = Math.min(span, width < 460 ? 3 : 6);
  const xLabels = Array.from({ length: labelCount + 1 }, (_, i) => addDays(from, Math.round((i * span) / labelCount)));
  const sel = active === null ? null : days[active];

  function onPointer(e: PointerEvent<HTMLDivElement>) {
    const px = (e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom;
    let best = 0;
    days.forEach((d, i) => {
      if (Math.abs(x(d.date) - px) < Math.abs(x(days[best].date) - px)) best = i;
    });
    setActive(best);
  }
  function onKey(e: KeyboardEvent) {
    const last = days.length - 1;
    const cur = active ?? last;
    const next = { ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(Math.max(0, Math.min(last, next)));
  }

  const lastDay = days[days.length - 1];
  return (
    <div
      ref={boxRef}
      className="history-chart"
      role="group"
      aria-label={`Kurve ${label}, mit den Pfeiltasten Tag für Tag lesbar`}
      tabIndex={0}
      onPointerMove={onPointer}
      onPointerDown={onPointer}
      onPointerLeave={() => setActive(null)}
      onFocus={(e) => e.currentTarget.matches(':focus-visible') && setActive((a) => a ?? days.length - 1)}
      onBlur={() => setActive(null)}
      onKeyDown={onKey}
    >
      {width > 0 ? (
        <svg width={width * zoom} height={H * zoom} viewBox={`0 0 ${width} ${H}`} aria-hidden="true">
          <clipPath id={clipId}>
            <rect x={left} y={0} width={plotW + PAD.right} height={H} />
          </clipPath>
          {ticks.map((t) => (
            <g key={t}>
              <path className="history-grid" d={`M${left} ${y(t)}H${left + plotW}`} />
              <text className="history-axis" x={left - 8} y={y(t)} dy="0.35em" textAnchor="end">
                {count(t)}
              </text>
            </g>
          ))}
          {xLabels.map((d, i) => (
            <text key={d} className="history-axis" x={x(d)} y={H - 6} textAnchor={i === xLabels.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'}>
              {d === today ? 'Heute' : shortDate(d)}
            </text>
          ))}
          {sel ? <path className="history-cross" d={`M${x(sel.date)} ${PAD.top}V${H - PAD.bottom}`} /> : null}
          <g clipPath={`url(#${clipId})`}>
            <path className="history-line history-line--gap" d={dashed} />
            <path className="history-line" d={solid} />
          </g>
          {/* einzelne Tage zwischen Lücken wären sonst unsichtbar */}
          {days.length <= 14 ? days.map((d) => <circle key={d.date} className="history-dot" cx={x(d.date)} cy={y(d.end)} r={3} />) : null}
          <circle className="history-dot history-dot--main" cx={x((sel ?? lastDay).date)} cy={y((sel ?? lastDay).end)} r={5} />
        </svg>
      ) : null}
      {sel ? (
        <p className="history-tip" data-side={x(sel.date) > width / 2 ? 'left' : 'right'} style={{ left: x(sel.date) * zoom, top: PAD.top * zoom }} role="status">
          <strong>{count(sel.end)}</strong>
          <span>
            {dayName(sel.date, today)}
            {sel.date === today ? '' : ` ${dateLabel(sel.date, today)}`} · {signed(sel.delta)}
          </span>
          {sel.min !== sel.max ? (
            <span>
              zwischen {count(sel.min)} und {count(sel.max)}
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

function DayTable({ view, today }: { view: HistoryView; today: string }) {
  return (
    <details className="history-table">
      <summary>Tageswerte</summary>
      <div className="history-table-scroll" tabIndex={0} role="group" aria-label="Tageswerte">
        <table>
          <thead>
            <tr>
              <th scope="col">Tag</th>
              <th scope="col">Stand</th>
              <th scope="col">Änderung</th>
              <th scope="col">Min.</th>
              <th scope="col">Max.</th>
            </tr>
          </thead>
          <tbody>
            {[...view.days].reverse().map((d) => (
              <tr key={d.date}>
                <th scope="row">{d.date === today ? 'Heute' : dateLabel(d.date, today)}</th>
                <td>{count(d.end)}</td>
                <td>{signed(d.delta)}</td>
                <td>{count(d.min)}</td>
                <td>{count(d.max)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
