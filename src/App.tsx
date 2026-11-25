import { useCallback, useEffect, useState } from 'react';
import { api, UnauthorizedError } from './api';
import { useTheme } from './hooks';
import { Dashboard } from './components/Dashboard';
import { Login } from './components/Login';

type Phase = { kind: 'checking' } | { kind: 'anon'; notice: string | null } | { kind: 'authed'; expiresAt: string };

export function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const [theme, toggleTheme] = useTheme();

  useEffect(() => {
    api
      .session()
      .then((s) => setPhase({ kind: 'authed', expiresAt: s.expiresAt }))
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
    return <Login notice={phase.notice} onSuccess={(s) => setPhase({ kind: 'authed', expiresAt: s.expiresAt })} />;
  }
  return (
    <Dashboard expiresAt={phase.expiresAt} theme={theme} onToggleTheme={toggleTheme} onExpired={onExpired} onLoggedOut={onLoggedOut} />
  );
}
