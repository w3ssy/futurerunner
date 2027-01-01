import { useEffect, useRef, useState } from 'react';
import { encode } from 'uqr';
import { api, UnauthorizedError } from '../api';

interface Props {
  onClose: () => void;
  onExpired: () => void;
}

/** Diese Adressen meinen auf dem Handy das Handy selbst. */
const LOCAL = /^(localhost|127\.|\[::1\])/.test(location.hostname);

/** QR-Code mit dem geheimen Link zur Präsentation. Nur eingehängt, solange er offen ist: Der Schlüssel bleibt nicht im Speicher. */
export function PresentationQr({ onClose, onExpired }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (dlg && !dlg.open) dlg.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    api.displayKey().then(
      ({ key }) => active && setLink(`${location.origin}/praesentation#key=${encodeURIComponent(key)}`),
      (err: unknown) => {
        if (!active) return;
        if (err instanceof UnauthorizedError) onExpired();
        else setError((err as Error).message);
      },
    );
    return () => {
      active = false;
    };
  }, [onExpired]);

  return (
    <dialog ref={ref} className="pw-dialog qr-dialog" aria-labelledby="qr-title" onClose={onClose}>
      <h2 id="qr-title" className="pw-title">
        Präsentation öffnen
      </h2>
      <p>Mit der Kamera von Handy oder Tablet scannen. Ein Passwort ist nicht nötig.</p>
      {LOCAL ? <p className="login-error">Du hast das Dashboard über „{location.hostname}“ geöffnet. Diese Adresse erreicht kein anderes Gerät.</p> : null}
      <div className="qr-code">{link ? <QrCode text={link} /> : <p role="status">{error ?? 'Lädt …'}</p>}</div>
      <p className="pw-hint">Wer den Code hat, sieht alle Daten der Präsentation, auch den Standort von Zuhause.</p>
      <div className="pw-actions">
        <button type="button" className="btn btn--primary" onClick={() => ref.current?.close()} autoFocus>
          Schließen
        </button>
      </div>
    </dialog>
  );
}

function QrCode({ text }: { text: string }) {
  // Der Rand von vier Feldern gehört zum Standard, ohne ihn erkennen ihn manche Kameras nicht
  const { data, size } = encode(text, { ecc: 'M', border: 4 });
  const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR-Code mit dem Link zur Präsentation" shapeRendering="crispEdges">
      <path fill="#fff" d={`M0 0h${size}v${size}H0z`} />
      <path fill="#000" d={path} />
    </svg>
  );
}
