import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiRequestError, UnauthorizedError } from './api';
import { Dashboard } from './components/Dashboard';
import { Login } from './components/Login';
import type { SessionInfo } from '../shared/types';

const Presentation = lazy(() => import('./presentation/Presentation').then((m) => ({ default: m.Presentation })));

type Phase = { kind: 'checking'; problem?: string } | { kind: 'anon'; notice: string | null } | { kind: 'authed'; session: SessionInfo };

const PRESENTING = location.pathname.replace(/\/$/, '') === '/praesentation';
const EXPIRED = 'Sitzung abgelaufen. Bitte erneut anmelden.';
/** Ist der Server weg, meldet sich der Wandbildschirm von selbst wieder an. */
const RETRY_MS = 15_000;

export function App() {
  return PRESENTING ? <PresentationApp /> : <DashboardApp />;
}

function Boot({ children }: { children: string }) {
  return (
    <p className="boot" role="status">
      {children}
    </p>
  );
}

function DashboardApp() {
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });

  useEffect(() => {
    api
      .session()
      // Die Anmeldung per Link gilt nur für die Präsentation
      .then((s) => setPhase(s.role === 'full' ? { kind: 'authed', session: s } : { kind: 'anon', notice: null }))
      .catch((err) =>
        setPhase({ kind: 'anon', notice: err instanceof UnauthorizedError ? null : 'Server nicht erreichbar. Bitte später erneut versuchen.' }),
      );
  }, []);

  const onExpired = useCallback(() => setPhase({ kind: 'anon', notice: EXPIRED }), []);
  const onLoggedOut = useCallback(() => setPhase({ kind: 'anon', notice: 'Abgemeldet.' }), []);

  if (phase.kind === 'checking') return <Boot>Verbindung wird geprüft …</Boot>;
  if (phase.kind === 'anon') {
    return <Login notice={phase.notice} onSuccess={(s) => setPhase({ kind: 'authed', session: s })} />;
  }
  return <Dashboard session={phase.session} onExpired={onExpired} onLoggedOut={onLoggedOut} />;
}

/** Schlüssel aus dem Link; hinter „#“ erreicht er weder Server-Protokolle noch andere Seiten. */
const displayKey = () => new URLSearchParams(location.hash.slice(1)).get('key');

/** Bestehende Sitzung nutzen, sonst mit dem Schlüssel aus dem Link anmelden. */
async function connect(): Promise<SessionInfo> {
  try {
    return await api.session();
  } catch (err) {
    const key = displayKey();
    if (!(err instanceof UnauthorizedError) || !key) throw err;
    return api.displayLogin(key);
  }
}

function PresentationApp() {
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const busy = useRef(false);
  const timer = useRef(0);

  /** Läuft die Präsentation schon, bleibt sie währenddessen stehen. */
  const reconnect = useCallback((notice: string | null) => {
    if (busy.current) return;
    busy.current = true;
    const attempt = () => {
      connect().then(
        (session) => {
          busy.current = false;
          setPhase({ kind: 'authed', session });
        },
        (err: unknown) => {
          const status = err instanceof ApiRequestError ? err.status : null;
          if (status === 0 || status === 429 || (status !== null && status >= 500)) {
            const seconds = (err as ApiRequestError).body?.retryAfterSeconds ?? RETRY_MS / 1000;
            timer.current = window.setTimeout(attempt, seconds * 1000);
            // Vor dem ersten Bild den Grund nennen; eine laufende Präsentation zeigt ihn selbst
            const problem = `${(err as ApiRequestError).message.replace(/\.$/, '')}. Nächster Versuch in ${seconds < 120 ? `${seconds} Sekunden` : `${Math.ceil(seconds / 60)} Minuten`}.`;
            setPhase((p) => (p.kind === 'checking' ? { kind: 'checking', problem } : p));
            return;
          }
          // Nicht weiter probieren: Jeder falsche Schlüssel zählt auf die Login-Sperre
          busy.current = false;
          setPhase({ kind: 'anon', notice: err instanceof ApiRequestError ? err.message : notice });
        },
      );
    };
    attempt();
  }, []);

  useEffect(() => {
    reconnect(null);
    const onHash = () => location.reload();
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.clearTimeout(timer.current);
      busy.current = false;
    };
  }, [reconnect]);

  const onExpired = useCallback(() => reconnect(EXPIRED), [reconnect]);

  if (phase.kind === 'anon') return <Login notice={phase.notice} onSuccess={(session) => setPhase({ kind: 'authed', session })} />;
  const boot = <Boot>Präsentation wird geladen …</Boot>;
  if (phase.kind === 'checking') return phase.problem ? <Boot>{phase.problem}</Boot> : boot;
  return (
    <Suspense fallback={boot}>
      {/* Neue Sitzung: von vorn, damit alle Abfragen gleich wieder laufen */}
      <Presentation key={phase.session.expiresAt} session={phase.session} onExpired={onExpired} />
    </Suspense>
  );
}
