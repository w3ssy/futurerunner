import type { RhinePayload } from '../../shared/types';
import { formatTime } from '../format';
import { WaveIcon } from './Icons';

interface Props {
  data: RhinePayload | null;
  error: string | null;
}

const TREND = {
  steigend: { arrow: '↗', text: 'steigend' },
  fallend: { arrow: '↘', text: 'fallend' },
  gleich: { arrow: '→', text: 'gleichbleibend' },
} as const;

const meters = (cm: number) => (cm / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Wasserstand am Pegel Köln als Kapsel neben der Schneemeldung. */
export function RhineCapsule({ data, error }: Props) {
  if (!data) {
    if (!error) return null;
    return (
      <div className="capsule plate rhine" data-state="error" role="group" aria-labelledby="rhine-title">
        <WaveIcon className="rhine-icon" />
        <div>
          <h2 id="rhine-title" className="rhine-headline">
            Rhein
          </h2>
          <p className="rhine-detail">Pegel nicht abrufbar: {error}</p>
        </div>
      </div>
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
    <div className="capsule plate rhine" data-state={state} role="group" aria-labelledby="rhine-title">
      <WaveIcon className="rhine-icon" />
      <div className="rhine-text">
        <h2 id="rhine-title" className="rhine-headline">
          <span className="rhine-name">Rhein</span>
          <span className="rhine-level">{meters(data.levelCm)} m</span>
          <span className="rhine-trend" data-trend={data.trend}>
            <span aria-hidden="true">{trend.arrow}</span> {trend.text}
          </span>
        </h2>
        {flag ? <p className="rhine-flag">{flag}</p> : null}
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
      </div>
      <Sparkline data={data} />
    </div>
  );
}

/** Verlauf der letzten 48 h als Linie; für Screenreader als Text mit Spanne. */
function Sparkline({ data }: { data: RhinePayload }) {
  const pts = data.history;
  if (pts.length < 2) return null;
  const values = pts.map((p) => p.v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 4); // flache Linien nicht künstlich aufblasen
  const mid = (min + max) / 2;
  const W = 100;
  const H = 30;
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * W).toFixed(1)},${(H / 2 - ((v - mid) / span) * (H - 6)).toFixed(1)}`)
    .join(' ');
  const last = points.split(' ').at(-1)!.split(',');
  return (
    <figure className="rhine-spark">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        <circle cx={last[0]} cy={last[1]} r="2.2" fill="currentColor" />
      </svg>
      <figcaption className="rhine-spark-label">48 h</figcaption>
      <span className="sr-only">
        Verlauf der letzten 48 Stunden zwischen {meters(min)} und {meters(max)} Metern.
      </span>
    </figure>
  );
}
