import type { NewsPayload } from '../../shared/types';
import { count, formatTime, relativeAge } from '../format';
import { WarningIcon } from './Icons';

interface Props {
  data: NewsPayload | null;
  error: string | null;
  loading: boolean;
  now: number;
}

export function NewsFeed({ data, error, loading, now }: Props) {
  return (
    <section className="panel feed" aria-labelledby="feed-title">
      <header className="panel-head">
        <span className="slashes" aria-hidden="true" />
        <h2 id="feed-title" className="panel-title">
          Hacker News
        </h2>
        {data && !data.stale ? <p className="feed-time">Stand {formatTime(data.fetchedAt)}</p> : null}
      </header>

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
          {error ? `✕ Beiträge nicht abrufbar: ${error}` : loading ? 'Beiträge werden geladen …' : 'Noch keine Beiträge.'}
        </p>
      ) : (
        <ul className="feed-list">
          {data.items.map((item) => (
            <li key={item.id} className="feed-item">
              <span className="feed-rank">
                <span className="sr-only">Platz </span>
                {String(item.rank).padStart(2, '0')}
              </span>
              <div className="feed-body">
                <a className="feed-title" href={item.url ?? item.discussionUrl} target="_blank" rel="noopener noreferrer">
                  {item.title}
                </a>
                <p className="feed-meta">
                  <span>{item.domain ?? 'news.ycombinator.com'}</span>
                  <span>{count(item.score)} Punkte</span>
                  <a href={item.discussionUrl} target="_blank" rel="noopener noreferrer">
                    {count(item.comments)} {item.comments === 1 ? 'Kommentar' : 'Kommentare'}
                  </a>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
