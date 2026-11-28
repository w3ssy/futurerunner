import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiRequestError } from '../api';
import type { SessionInfo } from '../../shared/types';
import { LivingScene } from '../scene2d/LivingScene';
import { BrandMark } from './Icons';

interface Props {
  notice: string | null;
  onSuccess: (session: SessionInfo) => void;
}

function mmss(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function Login({ notice, onSuccess }: Props) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!lockedUntil) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) {
        setLockedUntil(null);
        setError(null);
        inputRef.current?.focus();
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [lockedUntil]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password || busy || lockedUntil) return;
    setBusy(true);
    setError(null);
    try {
      const session = await api.login(password);
      setPassword('');
      onSuccess(session);
    } catch (err) {
      setPassword('');
      if (err instanceof ApiRequestError && err.status === 429) {
        setLockedUntil(Date.now() + (err.body?.retryAfterSeconds ?? 60) * 1000);
        setError('Zu viele Fehlversuche. Der Zugang ist vorübergehend gesperrt.');
      } else if (err instanceof ApiRequestError && err.status === 401) {
        const left = err.body?.attemptsRemaining;
        setError(`Passwort nicht korrekt.${left !== undefined ? ` Noch ${left} ${left === 1 ? 'Versuch' : 'Versuche'} bis zur Sperre.` : ''}`);
      } else if (err instanceof ApiRequestError) {
        setError(err.message);
      } else {
        setError('Anmeldung fehlgeschlagen.');
      }
      inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  const locked = lockedUntil !== null;

  return (
    <div className="login">
      <LivingScene weather="klar" />
      <main className="login-panel">
        <p className="brand">
          <BrandMark />
          <span className="brand-name">Futurerunner</span>
        </p>
        <h1 className="login-title">Zugang</h1>
        <p className="login-lead">Privates Terminal. Nur mit Passwort.</p>

        {notice ? (
          <p className="login-notice" role="status">
            {notice}
          </p>
        ) : null}

        <form onSubmit={submit} noValidate>
          {/* Verstecktes Benutzerfeld hilft Passwortmanagern bei genau einem Zugang. */}
          <input type="text" name="username" autoComplete="username" value="futurerunner" readOnly hidden />
          <label htmlFor="password" className="field-label">
            Passwort
          </label>
          <input
            ref={inputRef}
            id="password"
            name="password"
            type="password"
            className="field"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={locked}
            aria-invalid={error && !locked ? true : undefined}
            aria-describedby={error ? 'login-error' : undefined}
          />
          <button type="submit" className="btn btn--primary" disabled={busy || locked || !password}>
            {busy ? 'Prüfe …' : locked ? `Gesperrt · ${mmss(remaining)}` : 'Entsperren'}
          </button>
          <p id="login-error" className="login-error" role="alert">
            {error ? <>✕ {error}</> : null}
            {locked ? <> Erneut möglich in {mmss(remaining)} Min.</> : null}
          </p>
        </form>
      </main>
    </div>
  );
}
