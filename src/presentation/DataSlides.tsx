import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ControlCenterPayload, NewsPayload, SocialMetric, SocialPayload, StatsPayload, TickerPayload } from '../../shared/types';
import { shortSource, StorageRow } from '../components/ControlCenter';
import { FollowersIcon, HeartIcon, WarningIcon } from '../components/Icons';
import { Chart } from '../components/MetricHistory';
import { Badge, GrowingNumber, LOGO, PLATFORM, STATUS } from '../components/SignalStrip';
import { SplitFlap } from '../components/SplitFlap';
import { berlinToday, count, formatTime, relativeAge } from '../format';
import { historyView } from '../history';

const DAYS = 30;
const HEADLINES = 4;
/** Achsenschrift der Kurven gegenüber dem Dashboard. */
const CHART_ZOOM = 1.5;

function Stale({ stale, reason, at, now }: { stale: boolean; reason: string | null; at: string; now: number }) {
  if (!stale) return null;
  return (
    <p className="stale">
      <WarningIcon />
      <span>
        <strong>Veraltet</strong> · {reason}. Stand {formatTime(at)} Uhr ({relativeAge(at, now)})
      </span>
    </p>
  );
}

interface TileProps {
  title: ReactNode;
  /** Name der Kurve. */
  label: string;
  value: number;
  /** Darstellung der Zahl, sonst einfache Fallblätter. */
  number?: ReactNode;
  delta: number;
  sub?: ReactNode;
  metric: string;
  stats: StatsPayload | null;
  now: number;
  alert?: boolean;
}

/** Kennzahl groß, darunter der Verlauf der letzten 30 Tage. */
function Tile({ title, label, value, number, delta, sub, metric, stats, now, alert }: TileProps) {
  const today = berlinToday(now);
  const data = stats?.metrics[metric];
  const view = data ? historyView(data, DAYS, today) : null;
  return (
    <section className="show-tile" data-alert={alert || undefined}>
      <h2 className="show-tile-title">{title}</h2>
      {/* Lange Zahlen werden kleiner, damit sie in die Kachel passen */}
      <p className="show-tile-value" style={{ '--chars': count(value).length } as CSSProperties}>
        {number ?? <SplitFlap value={count(value)} />}
      </p>
      <p className="show-tile-sub">
        {delta ? (
          <span className="show-tile-delta" data-dir={delta > 0 ? 'up' : 'down'}>
            {delta > 0 ? '+' : '−'}
            {count(Math.abs(delta))} heute
          </span>
        ) : null}
        {sub ? <span>{sub}</span> : null}
      </p>
      {view && view.days.length > 1 ? (
        <FittedChart>{(height, zoom) => <Chart view={view} today={today} label={label} height={height} zoom={zoom} />}</FittedChart>
      ) : null}
    </section>
  );
}

/** Die Kurve füllt den Rest der Kachel; Schrift und Linien wachsen mit dem Bildschirm. */
function FittedChart({ children }: { children: (height: number, zoom: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ height: number; zoom: number } | null>(null);
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => {
      const zoom = (parseFloat(getComputedStyle(document.documentElement).fontSize) / 16) * CHART_ZOOM;
      setFit({ height: Math.max(90, Math.floor(el.clientHeight / zoom)), zoom });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="show-chart">
      {fit ? children(fit.height, fit.zoom) : null}
    </div>
  );
}

export function ControlSlide({ data, stats, now }: { data: ControlCenterPayload; stats: StatsPayload | null; now: number }) {
  const { work, dayDelta } = data;
  const tickets = work.ticketsBySource.map((t) => `${shortSource(t.source)} ${t.count}`).join(' · ');
  return (
    <div className="show-data">
      <Stale stale={data.stale} reason={data.staleReason} at={data.fetchedAt} now={now} />
      <div className="show-tiles">
        <Tile title="Offene Tasks" label="Offene Tasks" value={work.open} delta={dayDelta?.open ?? 0} sub={`${count(work.new7d)} neu in 7 Tagen`} metric="cc:open" stats={stats} now={now} />
        <Tile title="Offene Tickets" label="Offene Tickets" value={work.ticketsOpen} delta={dayDelta?.tickets ?? 0} sub={work.ticketsOpen ? tickets : null} metric="cc:tickets" stats={stats} now={now} alert={work.ticketsOpen > 0} />
        <Tile title="Erledigt in 7 Tagen" label="Erledigt in 7 Tagen" value={work.done7d} delta={dayDelta?.done7d ?? 0} metric="cc:done7d" stats={stats} now={now} />
      </div>
      {data.storage.length ? (
        <section className="show-tile show-storage">
          <h2 className="show-tile-title">Speicher</h2>
          <ul className="cc-storage">
            {data.storage.map((s) => (
              <StorageRow key={s.system} s={s} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

const KINDS = [
  { kind: 'followers', unit: 'Follower', Icon: FollowersIcon },
  { kind: 'likes', unit: 'Likes', Icon: HeartIcon },
] as const;

export function SocialSlide({ data, stats, now }: { data: SocialPayload; stats: StatsPayload | null; now: number }) {
  const tile = (m: SocialMetric) =>
    KINDS.map(({ kind, unit, Icon }) => {
      const value = m[kind];
      if (value === null) return null;
      const title = (
        <>
          <Badge platform={m.platform} /> {unit}
          <span className="show-tile-account">{m.account ?? PLATFORM[m.platform]}</span>
        </>
      );
      // Nur Abweichungen nennen, wie in der Signalleiste
      const sub = m.status === 'connected' ? null : `${STATUS[m.status].symbol} ${STATUS[m.status].text}${m.timestamp ? ` · Stand ${formatTime(m.timestamp)}` : ''}`;
      return (
        <Tile
          key={`${m.platform}:${kind}`}
          title={title}
          label={`${PLATFORM[m.platform]} ${unit}`}
          value={value}
          number={<GrowingNumber value={value} Icon={Icon} Logo={LOGO[m.platform]} />}
          delta={data.dayDelta?.[`${m.platform}:${kind}`] ?? 0}
          sub={sub}
          metric={`social:${m.platform}:${kind}`}
          stats={stats}
          now={now}
        />
      );
    });
  return (
    <div className="show-data">
      {data.demoMode ? <p className="demo-tag">Demo-Modus · fiktive Zahlen</p> : null}
      <div className="show-tiles">{data.items.map(tile)}</div>
    </div>
  );
}

export function NewsSlide({ ticker, news, now }: { ticker: TickerPayload | null; news: NewsPayload | null; now: number }) {
  return (
    <div className="show-data show-news">
      {ticker?.items.length ? (
        <section className="show-tile">
          <h2 className="show-tile-title">Köln</h2>
          <Stale stale={ticker.stale} reason={ticker.staleReason} at={ticker.fetchedAt} now={now} />
          <ol className="show-headlines">
            {ticker.items.slice(0, HEADLINES).map((i) => (
              <li key={i.id}>
                <p className="show-headline">{i.title}</p>
                <p className="show-headline-meta">
                  {i.section} · {relativeAge(i.publishedAt, now)}
                </p>
              </li>
            ))}
          </ol>
          <p className="show-source">{ticker.source}</p>
        </section>
      ) : null}
      {news?.items.length ? (
        <section className="show-tile">
          <h2 className="show-tile-title">Hacker News</h2>
          <Stale stale={news.stale} reason={news.staleReason} at={news.fetchedAt} now={now} />
          <ol className="show-headlines">
            {news.items.slice(0, HEADLINES).map((i) => (
              <li key={i.id}>
                <p className="show-headline" lang="en">
                  {i.title}
                </p>
                <p className="show-headline-meta">
                  {count(i.score)} Punkte{i.domain ? ` · ${i.domain}` : ''}
                </p>
              </li>
            ))}
          </ol>
          <p className="show-source">{news.source}</p>
        </section>
      ) : null}
    </div>
  );
}
