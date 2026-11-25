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

/**
 * Lädt periodisch. Bei Fehlern bleibt der letzte Stand erhalten.
 * 401 → onUnauthorized (Sitzung abgelaufen).
 */
export function usePolling<T>(load: () => Promise<T>, intervalMs: number, onUnauthorized: () => void): Polled<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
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
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        unauthorized.current();
        return;
      }
      setError(err instanceof ApiRequestError ? err.message : 'Unbekannter Fehler');
    } finally {
      setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    void run();
    const timer = window.setInterval(() => void run(), intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRun.current > 60_000) void run();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [run, intervalMs]);

  return { data, error, loading, refresh: () => void run() };
}

export type Theme = 'night' | 'day';

export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return localStorage.getItem('fr-theme') === 'day' ? 'day' : 'night';
    } catch {
      return 'night';
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('fr-theme', theme);
    } catch {
      /* Speicher nicht verfügbar – Thema gilt nur für diese Sitzung */
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === 'night' ? 'day' : 'night'))];
}
