import { useState, type CSSProperties } from 'react';

/**
 * Feuerwerk über einer Kennzahl wie ein echtes: Drei Raketen steigen nacheinander mit
 * Leuchtspur hoch über die Leiste, zerplatzen dort mit Blitz zu einer Kugel aus Funken,
 * die Schweife hinter sich herziehen, mit der Schwerkraft absinken und am Ende ausknistern.
 * Jede Rakete hat ihre eigene Farbe (Gold, Silber/Eis, gemischt).
 * Reines CSS, keine Bibliothek. Der Aufrufer hängt die Komponente pro Anlass mit neuem
 * key ein und nimmt sie nach FIREWORK_MS wieder heraus.
 */

/** Steigzeit einer Rakete (muss zu --rise im CSS passen) */
const RISE_MS = 1000;
/** Lebensdauer der Funken (muss zur Dauer von fw-spark im CSS passen) */
const SPARK_MS = 2400;
const LAST_DELAY_MS = 1000;
export const FIREWORK_MS = LAST_DELAY_MS + RISE_MS + SPARK_MS + 200;

const PALETTES = [
  ['var(--c-amber)', 'var(--c-amber-ink)', '#ffd27a', 'var(--cream-hi)'], // Gold
  ['var(--c-ice)', '#ffffff', 'var(--cream-hi)', 'var(--c-ice)'], // Silber/Eis
  ['var(--c-amber)', 'var(--c-ice)', 'var(--cream-hi)', 'var(--c-amber-ink)'], // gemischt
];

interface Spark {
  dx: number;
  dy: number;
  angle: number; // Flugrichtung in Grad
  color: string;
  size: number;
  len: number; // Schweiflänge
  twinkle: boolean;
}

interface Burst {
  x: number; // Platzpunkt relativ zur Zahl, px
  y: number;
  delay: number; // ms
  sparks: Spark[];
}

function makeBursts(): Burst[] {
  const spots = [
    { x: -6, y: -205, delay: 0 },
    { x: 46, y: -165, delay: 480 },
    { x: -48, y: -232, delay: LAST_DELAY_MS },
  ];
  return spots.map((s, bi) => {
    const palette = PALETTES[bi % PALETTES.length];
    const n = 36;
    const radius = 52 + Math.random() * 18;
    return {
      ...s,
      sparks: Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
        const r = radius * (0.75 + Math.random() * 0.35);
        return {
          dx: Math.cos(a) * r,
          dy: Math.sin(a) * r,
          angle: (a * 180) / Math.PI,
          color: palette[Math.floor(Math.random() * palette.length)],
          size: 2 + Math.random() * 1.4,
          len: 12 + Math.random() * 14,
          twinkle: Math.random() < 0.45,
        };
      }),
    };
  });
}

export function Firework() {
  // einmal würfeln, damit ein erneutes Rendern die Funken nicht umsortiert
  const [bursts] = useState(makeBursts);
  return (
    <span className="firework" aria-hidden="true">
      {bursts.map((b, bi) => (
        <span
          key={bi}
          className="firework-burst"
          style={{ '--bx': `${b.x}px`, '--by': `${b.y}px`, '--delay': `${b.delay}ms` } as CSSProperties}
        >
          <span className="firework-rocket" />
          <span className="firework-flash" />
          {b.sparks.map((s, si) => (
            <span
              key={si}
              className={s.twinkle ? 'firework-spark firework-spark--twinkle' : 'firework-spark'}
              style={
                {
                  '--dx': `${s.dx.toFixed(1)}px`,
                  '--dy': `${s.dy.toFixed(1)}px`,
                  '--angle': `${s.angle.toFixed(1)}deg`,
                  '--size': `${s.size.toFixed(1)}px`,
                  '--len': `${s.len.toFixed(1)}px`,
                  color: s.color,
                } as CSSProperties
              }
            />
          ))}
        </span>
      ))}
    </span>
  );
}
