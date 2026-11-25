import type { SocialConnectionStatus, SocialMetric, SocialPayload, SocialPlatform } from '../../shared/types';
import { count, formatTime } from '../format';

const PLATFORM: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  tiktok: 'TikTok',
  x: 'X',
};

/** Status immer mit Symbol und Text, nie nur über die Farbe. */
const STATUS: Record<SocialConnectionStatus, { symbol: string; text: string }> = {
  not_connected: { symbol: '○', text: 'Nicht verbunden' },
  connected: { symbol: '●', text: 'Verbunden' },
  demo: { symbol: '◆', text: 'Demo' },
  error: { symbol: '✕', text: 'Fehler' },
};

interface Props {
  data: SocialPayload | null;
  error: string | null;
}

/** Social-Zahlen als schmale Statuszeile am unteren Rand. */
export function SignalStrip({ data, error }: Props) {
  const items = data?.items ?? placeholders();
  // Ohne Zahlen und mit gleichem Status reicht eine gemeinsame Angabe – wie im Entwurf.
  const uniform = items.every((m) => m.followers === null && m.status === items[0].status);

  return (
    <section className="signals" aria-labelledby="signals-title">
      <h2 id="signals-title" className="signals-title">
        Signale
      </h2>
      {data?.demoMode ? (
        <p className="demo-tag" role="note">
          Demo-Modus · fiktive Zahlen
        </p>
      ) : null}
      {error && !data ? (
        <p className="signals-error" role="status">
          ✕ Nicht abrufbar: {error}
        </p>
      ) : null}
      {uniform ? (
        <p className="signal-group" data-status={items[0].status}>
          <span className="signal-names">{items.map((m) => PLATFORM[m.platform]).join(' · ')}</span>
          <StatusText status={items[0].status} />
        </p>
      ) : (
        <ul className="signal-list">
          {items.map((m) => (
            <Signal key={m.platform} metric={m} />
          ))}
        </ul>
      )}
    </section>
  );
}

function StatusText({ status, time }: { status: SocialConnectionStatus; time?: string | null }) {
  const s = STATUS[status];
  return (
    <span className="signal-state">
      <span className="signal-symbol" aria-hidden="true">
        {s.symbol}
      </span>{' '}
      {s.text}
      {time ? <span className="signal-time"> {formatTime(time)}</span> : null}
    </span>
  );
}

function Signal({ metric }: { metric: SocialMetric }) {
  return (
    <li className="signal" data-status={metric.status} title={metric.account ?? undefined}>
      <span className="signal-name">{PLATFORM[metric.platform]}</span>
      {metric.followers !== null ? (
        <span className="signal-number">
          {count(metric.followers)}
          <span className="sr-only"> Follower</span>
        </span>
      ) : null}
      <StatusText status={metric.status} time={metric.timestamp} />
    </li>
  );
}

function placeholders(): SocialMetric[] {
  return (['instagram', 'tiktok', 'x'] as const).map((platform) => ({
    platform,
    account: null,
    followers: null,
    timestamp: null,
    status: 'not_connected',
    source: 'none',
    message: null,
  }));
}
