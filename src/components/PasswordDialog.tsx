import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiRequestError } from '../api';

/** Gleiche Untergrenze wie der Server (MIN_PASSWORD_LENGTH). */
const MIN_LENGTH = 12;

interface Props {
  open: boolean;
  onClose: () => void;
}

type Field = 'current' | 'next' | 'repeat';

/** Modaler Dialog zum Ändern des eigenen Passworts. */
export function PasswordDialog({ open, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const currentRef = useRef<HTMLInputElement>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: Field | null; text: string } | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setCurrent('');
      setNext('');
      setRepeat('');
      setError(null);
      setDone(false);
      dlg.showModal();
      currentRef.current?.focus();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!current) return setError({ field: 'current', text: 'Bitte das aktuelle Passwort eingeben.' });
    if (next.length < MIN_LENGTH) return setError({ field: 'next', text: `Das neue Passwort braucht mindestens ${MIN_LENGTH} Zeichen.` });
    if (next === current) return setError({ field: 'next', text: 'Das neue Passwort ist dasselbe wie das alte.' });
    if (next !== repeat) return setError({ field: 'repeat', text: 'Die Wiederholung stimmt nicht überein.' });

    setBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next);
      setCurrent('');
      setNext('');
      setRepeat('');
      setDone(true);
    } catch (err) {
      if (err instanceof ApiRequestError && err.body?.error === 'invalid_credentials') {
        const left = err.body.attemptsRemaining;
        setCurrent('');
        setError({
          field: 'current',
          text: `Aktuelles Passwort nicht korrekt.${left !== undefined ? ` Noch ${left} ${left === 1 ? 'Versuch' : 'Versuche'} bis zur Sperre.` : ''}`,
        });
        currentRef.current?.focus();
      } else if (err instanceof ApiRequestError && err.status === 429) {
        const min = Math.ceil((err.body?.retryAfterSeconds ?? 60) / 60);
        setError({ field: null, text: `Zu viele Fehlversuche. Erneut möglich in etwa ${min} Min.` });
      } else if (err instanceof ApiRequestError) {
        setError({ field: err.body?.error === 'password_too_short' || err.body?.error === 'password_unchanged' ? 'next' : null, text: err.message });
      } else {
        // UnauthorizedError: Sitzung abgelaufen – der nächste Abruf im Dashboard meldet ab
        setError({ field: null, text: 'Sitzung abgelaufen. Bitte neu anmelden.' });
      }
    } finally {
      setBusy(false);
    }
  }

  const invalid = (f: Field) => (error?.field === f ? true : undefined);

  return (
    <dialog ref={ref} className="pw-dialog" aria-labelledby="pw-title" onClose={onClose} onCancel={onClose}>
      <h2 id="pw-title" className="pw-title">
        Passwort ändern
      </h2>

      {done ? (
        <div className="pw-done">
          <p role="status">✓ Passwort geändert. Andere Geräte wurden abgemeldet, diese Sitzung bleibt aktiv.</p>
          <div className="pw-actions">
            <button type="button" className="btn btn--primary" onClick={onClose} autoFocus>
              Fertig
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          {/* Verstecktes Benutzerfeld, damit Passwortmanager den Eintrag zuordnen. */}
          <input type="text" name="username" autoComplete="username" value="futurerunner" readOnly hidden />

          <label htmlFor="pw-current" className="field-label">
            Aktuelles Passwort
          </label>
          <input
            ref={currentRef}
            id="pw-current"
            type="password"
            className="field"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            aria-invalid={invalid('current')}
            aria-describedby={error ? 'pw-error' : undefined}
          />

          <label htmlFor="pw-new" className="field-label">
            Neues Passwort
          </label>
          <input
            id="pw-new"
            type="password"
            className="field"
            autoComplete="new-password"
            minLength={MIN_LENGTH}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            aria-invalid={invalid('next')}
            aria-describedby={error ? 'pw-hint pw-error' : 'pw-hint'}
          />
          <p id="pw-hint" className="pw-hint">
            Mindestens {MIN_LENGTH} Zeichen.
          </p>

          <label htmlFor="pw-repeat" className="field-label">
            Neues Passwort wiederholen
          </label>
          <input
            id="pw-repeat"
            type="password"
            className="field"
            autoComplete="new-password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            aria-invalid={invalid('repeat')}
            aria-describedby={error ? 'pw-error' : undefined}
          />

          <p id="pw-error" className="login-error" role="alert">
            {error ? <>✕ {error.text}</> : null}
          </p>

          <div className="pw-actions">
            <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
              Abbrechen
            </button>
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? 'Speichere …' : 'Passwort ändern'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
