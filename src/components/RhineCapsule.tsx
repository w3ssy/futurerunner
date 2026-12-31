import type { RhinePayload } from '../../shared/types';
import { formatTime } from '../format';
import type { PanelState } from '../panels';
import { ScenePanel } from './ScenePanel';

interface Props {
  data: RhinePayload | null;
  error: string | null;
  panel: PanelState;
}

const TREND = {
  steigend: { arrow: '↗', text: 'steigend' },
  fallend: { arrow: '↘', text: 'fallend' },
  gleich: { arrow: '→', text: 'gleichbleibend' },
} as const;

const meters = (cm: number) => (cm / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Wasserstand am Pegel Köln: Pegel und Trend in der Titelzeile, darunter 48-h-Verlauf und Fakten. */
export function RhineCapsule({ data, error, panel }: Props) {
  if (!data) {
    if (!error) return null;
    return (
      <ScenePanel id="rhine-title" className="side-rhine" title="Rhein" name="Rhein" panel={panel} meta={<span className="spanel-warn">Fehler</span>}>
        <p className="rhine-detail">Pegel nicht abrufbar: {error}</p>
      </ScenePanel>
    );
  }

  const trend = TREND[data.trend];
  const flag =
    data.alert === 'mark2'
      ? 'Hochwasser · Marke II'
      : data.alert === 'mark1'
        ? 'Hochwasser · Marke I'
        : data.state === 'high'
          ? 'Hochwasser'
          : data.state === 'low'
            ? 'Niedrigwasser'
            : null;
  const state = data.alert || data.state === 'high' ? 'high' : data.state === 'low' ? 'low' : 'normal';

  const facts: string[] = [];
  if (data.waterTempC !== null) facts.push(`${data.waterTempC.toLocaleString('de-DE', { maximumFractionDigits: 1 })} °C`);
  if (data.dischargeM3s !== null) facts.push(`${Math.round(data.dischargeM3s).toLocaleString('de-DE')} m³/s`);

  return (
    <ScenePanel
      id="rhine-title"
      className="side-rhine"
      title="Rhein"
      name="Rhein"
      panel={panel}
      meta={
        <>
          {flag && !panel.open ? <span className="spanel-warn">{flag}</span> : null}
          <strong className="rhine-level" data-state={state}>
            {meters(data.levelCm)} m
          </strong>
          <span className="rhine-trend" data-trend={data.trend} title={trend.text}>
            <span aria-hidden="true">{trend.arrow}</span>
            <span className="sr-only">{trend.text}</span>
          </span>
        </>
      }
    >
      {flag ? <p className="rhine-flag">{flag}</p> : null}
      <Sparkline data={data} />
      <p className="rhine-detail">
        {facts.join(' · ')}
        {facts.length ? ' · ' : ''}
        {data.stale ? (
          <span className="rhine-stale" title={data.staleReason ?? undefined}>
            Veraltet, Stand {formatTime(data.measuredAt)}
          </span>
        ) : (
          <>Stand {formatTime(data.measuredAt)}</>
        )}
      </p>
    </ScenePanel>
  );
}

/** Verlauf der letzten 48 h als Linie über die ganze Spaltenbreite; für Screenreader als Text mit Spanne. */
function Sparkline({ data }: { data: RhinePayload }) {
  const pts = data.history;
  if (pts.length < 2) return null;
  const values = pts.map((p) => p.v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 4); // flache Linien nicht künstlich aufblasen
  const mid = (min + max) / 2;
  const W = 200;
  const H = 40;
  const xy = values.map((v, i) => [(i / (values.length - 1)) * W, H / 2 - ((v - mid) / span) * (H - 8)] as const);
  const line = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [lx, ly] = xy[xy.length - 1];
  return (
    <figure className="rhine-spark">
      <figcaption className="rhine-spark-label">48 h</figcaption>
      <div className="rhine-spark-plot" aria-hidden="true">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          <polygon className="rhine-spark-area" points={`0,${H} ${line} ${W},${H}`} />
          <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        </svg>
        {/* Punkt als HTML, damit er trotz gestreckter Grafik rund bleibt */}
        <span className="rhine-spark-dot" style={{ left: `${(lx / W) * 100}%`, top: `${(ly / H) * 100}%` }} />
      </div>
      <span className="sr-only">
        Verlauf der letzten 48 Stunden zwischen {meters(min)} und {meters(max)} Metern.
      </span>
    </figure>
  );
}
