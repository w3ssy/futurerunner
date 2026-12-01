import { useEffect, useRef, useState } from 'react';
import type { SocialConnectionStatus, SocialMetric, SocialPayload, SocialPlatform } from '../../shared/types';
import { count, formatTime } from '../format';
import { sessionDelta } from '../sessionDelta';
import { FollowersIcon, HeartIcon, InstagramIcon, TikTokIcon } from './Icons';
import { Firework, FIREWORK_MS } from './Firework';
import { SplitFlap } from './SplitFlap';

const PLATFORM: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  tiktok: 'TikTok',
};

const LOGO: Record<SocialPlatform, typeof InstagramIcon> = {
  instagram: InstagramIcon,
  tiktok: TikTokIcon,
};

/** Plattform-Zeichen auf einer kleinen Metallplakette, wie die Tasten im Gerät. */
function Badge({ platform }: { platform: SocialPlatform }) {
  const Logo = LOGO[platform];
  return (
    <span className="signal-badge" data-platform={platform}>
      <Logo />
    </span>
  );
}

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
          <span className="signal-names">
            {items.map((m) => (
              <span key={m.platform} className="signal-names-item">
                <Badge platform={m.platform} />
                {PLATFORM[m.platform]}
              </span>
            ))}
          </span>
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
    <li className="signal" data-status={metric.status} title={[metric.account, metric.message].filter(Boolean).join(' · ') || undefined}>
      <Badge platform={metric.platform} />
      {metric.account && metric.followers !== null ? (
        <span className="signal-account">
          <span className="sr-only">{PLATFORM[metric.platform]} </span>
          {metric.account}
        </span>
      ) : (
        <span className="signal-name">{PLATFORM[metric.platform]}</span>
      )}
      {metric.followers !== null ? (
        <Figure
          id={`${metric.platform}:followers`}
          value={metric.followers}
          unit="Follower"
          Icon={FollowersIcon}
          Logo={LOGO[metric.platform]}
        />
      ) : null}
      {metric.likes !== null ? (
        <Figure id={`${metric.platform}:likes`} value={metric.likes} unit="Likes" Icon={HeartIcon} Logo={LOGO[metric.platform]} />
      ) : null}
      {/* Nur Abweichungen anzeigen – wenn alles stimmt, sprechen die Zahlen für sich */}
      {metric.status !== 'connected' ? <StatusText status={metric.status} time={metric.timestamp} /> : null}
    </li>
  );
}

/** Wartet, bis die Fallblätter den neuen Wert erreicht haben, bevor das Feuerwerk startet. */
const FIREWORK_DELAY_MS = 700;

/**
 * Kennzahl: Icon statt Wort (Wort für Screenreader und als Tooltip), Zahl als Fallblatt.
 * Steigt die Zahl, während das Dashboard offen ist: Feuerwerk über der Zahl (im Finale
 * Plattform-Logo und Zuwachs dieses Anstiegs) und „+X“ dahinter (Zuwachs seit dem Öffnen).
 */
function Figure({
  id,
  value,
  unit,
  Icon,
  Logo,
}: {
  id: string;
  value: number;
  unit: string;
  Icon: typeof FollowersIcon;
  Logo: typeof InstagramIcon;
}) {
  const gain = sessionDelta(`social:${id}`, value);

  const last = useRef(value);
  const [bursts, setBursts] = useState<{ key: number; delta: number }[]>([]);
  useEffect(() => {
    const delta = value - last.current;
    last.current = value;
    if (delta <= 0 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const key = Date.now();
    const start = window.setTimeout(() => setBursts((b) => [...b, { key, delta }]), FIREWORK_DELAY_MS);
    const end = window.setTimeout(
      () => setBursts((b) => b.filter((x) => x.key !== key)),
      FIREWORK_DELAY_MS + FIREWORK_MS,
    );
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(end);
    };
  }, [value]);

  return (
    <span className="signal-figure" title={`${count(value)} ${unit}${gain > 0 ? ` · +${count(gain)} seit dem Öffnen` : ''}`}>
      <Icon className="signal-figure-icon" />
      <span className="sr-only">{unit}: </span>
      <span className="signal-number">
        <SplitFlap value={count(value)} />
        {bursts.map((b) => (
          <Firework key={b.key} Logo={Logo} label={`+${count(b.delta)}`} Mark={Icon} delta={b.delta} />
        ))}
      </span>
      {gain > 0 ? (
        <span className="signal-gain" key={gain}>
          +{count(gain)}
          <span className="sr-only"> seit dem Öffnen</span>
        </span>
      ) : null}
    </span>
  );
}

function placeholders(): SocialMetric[] {
  return (['instagram', 'tiktok'] as const).map((platform) => ({
    platform,
    account: null,
    followers: null,
    likes: null,
    timestamp: null,
    status: 'not_connected',
    source: 'none',
    message: null,
  }));
}
