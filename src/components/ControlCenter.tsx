import type { ControlCenterPayload, ControlCenterStorage } from '../../shared/types';
import { count, formatTime, relativeAge } from '../format';
import { WarningIcon } from './Icons';
import { SplitFlap } from './SplitFlap';
import type { OpenHistory } from './MetricHistory';
import type { PanelState } from '../panels';
import { ScenePanel } from './ScenePanel';

interface Props {
  data: ControlCenterPayload | null;
  error: string | null;
  loading: boolean;
  now: number;
  onHistory: OpenHistory;
  panel: PanelState;
}

/** Ab wann ein Speicher als knapp (orange) bzw. kritisch (rot) gilt, in Prozent belegt. */
const WARN_PCT = 80;
const CRIT_PCT = 90;

const gbFmt = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
const pctFmt = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

/** „Zammad FWP“ → „FWP“: Die Quelle steht ohnehin unter „Tickets“. */
export const shortSource = (s: string) => s.replace(/^zammad\s+/i, '');

function level(pct: number | null): 'ok' | 'warn' | 'crit' | 'unknown' {
  if (pct === null) return 'unknown';
  if (pct >= CRIT_PCT) return 'crit';
  if (pct >= WARN_PCT) return 'warn';
  return 'ok';
}

/** Kennzahlen aus dem FW+ Control Center: Tasks, Tickets und Speicherauslastung. */
export function ControlCenter({ data, error, loading, now, onHistory, panel }: Props) {
  const full = data?.storage.filter((x) => ['warn', 'crit'].includes(level(x.usagePercent))) ?? [];
  const history = (id: string, label: string) => () => onHistory({ id, label });
  return (
    <ScenePanel
      id="cc-title"
      className="cc"
      title="Control Center"
      name="Control Center"
      panel={panel}
      meta={
        !data ? null : panel.open ? (
          <span title={`Stand ${formatTime(data.generatedAt)} Uhr`}>
            <span className="sr-only">Stand </span>
            {formatTime(data.generatedAt)}
          </span>
        ) : (
          <>
            {full.length ? <span className="spanel-warn">{full.map((x) => x.system).join(', ')} fast voll</span> : null}
            <span>
              <strong>{count(data.work.open)}</strong> Tasks
            </span>
            <span>
              <strong>{count(data.work.ticketsOpen)}</strong> Tickets
            </span>
          </>
        )
      }
    >
      {data?.stale ? (
        <p className="stale" role="status">
          <WarningIcon />
          <span>
            <strong>Veraltet</strong> · {data.staleReason}. Stand {formatTime(data.fetchedAt)} Uhr ({relativeAge(data.fetchedAt, now)})
          </span>
        </p>
      ) : null}

      {!data ? (
        <p className={error ? 'feed-error' : 'feed-wait'} role="status">
          {error ? `✕ ${error}` : loading ? 'Kennzahlen werden geladen …' : 'Noch keine Kennzahlen.'}
        </p>
      ) : (
        <div className="cc-body">
          <dl className="cc-kpis">
            <div className="cc-kpi">
              <dt>Tasks</dt>
              <KpiValue value={data.work.open} delta={data.dayDelta?.open ?? 0} label="Offene Tasks" onOpen={history('cc:open', 'Offene Tasks')} />
              <dd className="cc-sub">+{data.work.new7d} neu</dd>
            </div>
            <div className="cc-kpi" data-alert={data.work.ticketsOpen > 0 || undefined}>
              <dt>Tickets</dt>
              <KpiValue value={data.work.ticketsOpen} delta={data.dayDelta?.tickets ?? 0} label="Offene Tickets" onOpen={history('cc:tickets', 'Offene Tickets')} />
              <dd className="cc-sub">
                {data.work.ticketsBySource.length
                  ? data.work.ticketsBySource.map((t) => `${shortSource(t.source)} ${t.count}`).join(' · ')
                  : 'Zammad'}
              </dd>
            </div>
            <div className="cc-kpi">
              <dt>Erledigt</dt>
              <KpiValue value={data.work.done7d} delta={data.dayDelta?.done7d ?? 0} label="Erledigte Tasks" onOpen={history('cc:done7d', 'Erledigt in 7 Tagen')} />
              <dd className="cc-sub">7 Tage</dd>
            </div>
          </dl>

          {data.storage.length ? (
            <div className="cc-storage-wrap">
              <h3 className="sr-only">Speicher</h3>
              <ul className="cc-storage">
                {data.storage.map((s) => (
                  <StorageRow key={s.system} s={s} />
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </ScenePanel>
  );
}

/**
 * Kennzahl als Fallblatt (läuft beim Laden durch, rollt bei Änderungen zum neuen Wert).
 * Daneben die Änderung seit Tagesbeginn (vom Server dauerhaft festgehalten, übersteht Neuladen):
 * „+X“ oder „−X“, ohne Feuerwerk. Ein Klick öffnet den Verlauf.
 */
function KpiValue({ value, delta, label, onOpen }: { value: number; delta: number; label: string; onOpen: () => void }) {
  return (
    <dd className="cc-value">
      <button type="button" className="metric-btn" onClick={onOpen} aria-haspopup="dialog" title={`${label}: Verlauf anzeigen`}>
        <SplitFlap value={count(value)} />
        {delta !== 0 ? (
          <span className="cc-delta" data-dir={delta > 0 ? 'up' : 'down'} key={delta} title="Änderung heute">
            {delta > 0 ? '+' : '−'}
            {count(Math.abs(delta))}
            <span className="sr-only"> heute</span>
          </span>
        ) : null}
        <span className="sr-only"> – Verlauf anzeigen</span>
      </button>
    </dd>
  );
}

export function StorageRow({ s }: { s: ControlCenterStorage }) {
  const lv = level(s.usagePercent);
  const pct = s.usagePercent;
  const detail = `${gbFmt.format(s.usedGb)} von ${gbFmt.format(s.totalGb)} GB belegt, ${gbFmt.format(s.freeGb)} GB frei${
    s.updatedAt ? ` · Stand ${formatTime(s.updatedAt)}` : ''
  }`;
  return (
    <li className="cc-row" data-level={lv} title={detail}>
      <span className="cc-system">{s.system}</span>
      <span className="cc-bar" aria-hidden="true">
        {/* neuer key bei geänderten Werten: der Balken wächst erneut von 0 auf den Stand */}
        <span key={`${s.usedGb}/${s.totalGb}`} className="cc-fill" style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} />
        <span className="cc-bar-label">
          {gbFmt.format(s.usedGb)} / {gbFmt.format(s.totalGb)} GB
        </span>
      </span>
      <span className="cc-pct">
        {pct === null ? '–' : `${pctFmt.format(pct)} %`}
        {lv === 'crit' ? <span className="sr-only"> (kritisch)</span> : lv === 'warn' ? <span className="sr-only"> (knapp)</span> : null}
      </span>
      <span className="sr-only">{detail}</span>
    </li>
  );
}
