import { useState } from 'react';

interface Props {
  broadcastId: string;
  title: string;
  autoplay: boolean;
}

/**
 * Offizieller X-Player für Broadcasts (dieselbe Einbettung wie auf spacex.com).
 * Livestreams starten von selbst und stumm, Aufzeichnungen erst per Klick. Der Player hat keine
 * Steuerung von außen – Ton und Wiedergabe laufen über seine eigenen Bedienelemente.
 */
export function XPlayer({ broadcastId, title, autoplay }: Props) {
  const [started, setStarted] = useState(autoplay);
  return (
    <div className="yt">
      {started ? (
        <div className="yt-frame">
          <iframe
            src={`https://studio.x.com/embed/broadcast/${broadcastId}`}
            title={title}
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        </div>
      ) : (
        <button type="button" className="yt-play" onClick={() => setStarted(true)}>
          <span aria-hidden="true">▶</span> Abspielen
        </button>
      )}
    </div>
  );
}
