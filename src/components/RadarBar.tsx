import { frameLabel, type RadarFrame } from '../map/radar';
import { RAIN_SCALE } from '../map/rainPaint';

interface Props {
  frames: RadarFrame[];
  index: number;
  playing: boolean;
  /** Eingeklappt bleibt nur der gezeigte Zeitpunkt stehen. */
  open: boolean;
  /** Störung oder Ladezustand des gezeigten Bilds. */
  note: { text: string; failed: boolean } | null;
  onIndex: (index: number) => void;
  onPlay: (playing: boolean) => void;
  onOpen: (open: boolean) => void;
}

/** Zeitleiste des Regenradars: Messungen der letzten Stunde, dann Vorhersage. */
export function RadarBar({ frames, index, playing, open, note, onIndex, onPlay, onOpen }: Props) {
  const now = frames.findIndex((f) => f.minutes === 0);
  const label = frameLabel(frames[index]);
  return (
    <div className="lmap-box lmap-radar" data-open={open} role="group" aria-label="Regenradar">
      {open ? (
        <button type="button" className="lmap-btn" aria-label={playing ? 'Anhalten' : 'Abspielen'} title={playing ? 'Anhalten' : 'Abspielen'} onClick={() => onPlay(!playing)}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d={playing ? 'M4 3h3v10H4zM9 3h3v10H9z' : 'M4 2.5 13 8 4 13.5z'} fill="currentColor" />
          </svg>
        </button>
      ) : null}
      <div className="lmap-radar-main">
        <p className="lmap-radar-text">
          <span>
            Regen · <strong>{label}</strong>
          </span>
          {note ? <span className={note.failed ? 'spanel-warn' : 'lmap-dim'}>{note.text}</span> : null}
        </p>
        {open ? (
          <>
            <input
              type="range"
              min={0}
              max={frames.length - 1}
              value={index}
              aria-label="Zeitpunkt"
              aria-valuetext={label}
              style={{ '--now': `${(now / (frames.length - 1)) * 100}%` } as React.CSSProperties}
              onChange={(e) => onIndex(Number(e.target.value))}
            />
            <ol className="lmap-radar-scale" aria-label="Regenstärke in Millimeter je Stunde">
              {RAIN_SCALE.map(({ color, from }, i) => (
                <li key={from} style={{ borderColor: color }}>
                  {i % 3 === 0 ? from : ''}
                </li>
              ))}
              <li className="lmap-radar-unit">mm/h</li>
            </ol>
          </>
        ) : null}
      </div>
      {open ? (
        <button type="button" className="lmap-btn" disabled={index === now && !playing} onClick={() => onIndex(now)}>
          Jetzt
        </button>
      ) : null}
      <button
        type="button"
        className="lmap-radar-toggle"
        aria-expanded={open}
        aria-label={`Zeitleiste ${open ? 'einklappen' : 'ausklappen'}`}
        title={open ? 'Einklappen' : 'Ausklappen'}
        onClick={() => onOpen(!open)}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d={open ? 'M3.5 6 8 10.5 12.5 6' : 'M3.5 10.5 8 6l4.5 4.5'} fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </button>
    </div>
  );
}
