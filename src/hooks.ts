import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiRequestError, UnauthorizedError } from './api';

/** Aktuelle Zeit, sekundengenau ausgerichtet. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: number;
    const tick = () => {
      setNow(Date.now());
      timer = window.setTimeout(tick, intervalMs - (Date.now() % intervalMs) + 5);
    };
    timer = window.setTimeout(tick, intervalMs - (Date.now() % intervalMs) + 5);
    return () => window.clearTimeout(timer);
  }, [intervalMs]);
  return now;
}

export interface Polled<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
}

/** Nach einem Fehler so bald erneut versuchen, auch wenn der normale Takt länger ist. */
const RETRY_MS = 30_000;

/**
 * Lädt periodisch, dazu sofort bei wiederhergestelltem Netz. Bei Fehlern bleibt der letzte Stand erhalten.
 * pauseHidden: im Hintergrund-Tab nicht abfragen, beim Zurückkehren gleich.
 * 401 → onUnauthorized (Sitzung abgelaufen).
 */
export function usePolling<T>(load: () => Promise<T>, intervalMs: number, onUnauthorized: () => void, pauseHidden = false): Polled<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** Fehlschläge in Folge, bei denen ein baldiger Versuch lohnt (Netz oder Server). */
  const [failures, setFailures] = useState(0);
  const lastRun = useRef(0);
  const unauthorized = useRef(onUnauthorized);
  unauthorized.current = onUnauthorized;

  const run = useCallback(async () => {
    lastRun.current = Date.now();
    setLoading(true);
    try {
      const result = await load();
      setData(result);
      setError(null);
      setFailures(0);
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        unauthorized.current();
        return;
      }
      setError(err instanceof ApiRequestError ? err.message : 'Unbekannter Fehler');
      if (err instanceof ApiRequestError && (err.status === 0 || err.status >= 500)) setFailures((n) => n + 1);
    } finally {
      setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    void run();
    const timer = window.setInterval(() => {
      if (!(pauseHidden && document.hidden)) void run();
    }, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRun.current > Math.min(60_000, intervalMs)) void run();
    };
    const onOnline = () => void run();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [run, intervalMs, pauseHidden]);

  useEffect(() => {
    if (!failures || intervalMs <= RETRY_MS) return;
    const timer = window.setTimeout(() => {
      if (!(pauseHidden && document.hidden)) void run();
    }, RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [failures, run, intervalMs, pauseHidden]);

  return { data, error, loading, refresh: () => void run() };
}
