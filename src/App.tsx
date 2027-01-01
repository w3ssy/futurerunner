import { useCallback, useEffect, useState } from 'react';
import { api, UnauthorizedError } from './api';
import { Dashboard } from './components/Dashboard';
import { Login } from './components/Login';
import type { SessionInfo } from '../shared/types';

type Phase = { kind: 'checking' } | { kind: 'anon'; notice: string | null } | { kind: 'authed'; session: SessionInfo };

export function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });

  useEffect(() => {
    api
      .session()
      .then((s) => setPhase({ kind: 'authed', session: s }))
      .catch((err) =>
        setPhase({ kind: 'anon', notice: err instanceof UnauthorizedError ? null : 'Server nicht erreichbar. Bitte später erneut versuchen.' }),
      );
  }, []);

  const onExpired = useCallback(() => setPhase({ kind: 'anon', notice: 'Sitzung abgelaufen. Bitte erneut anmelden.' }), []);
  const onLoggedOut = useCallback(() => setPhase({ kind: 'anon', notice: 'Abgemeldet.' }), []);

  if (phase.kind === 'checking') {
    return (
      <p className="boot" role="status">
        Verbindung wird geprüft …
      </p>
    );
  }
  if (phase.kind === 'anon') {
    return <Login notice={phase.notice} onSuccess={(s) => setPhase({ kind: 'authed', session: s })} />;
  }
  return <Dashboard expiresAt={phase.session.expiresAt} home={phase.session.home} onExpired={onExpired} onLoggedOut={onLoggedOut} />;
}
