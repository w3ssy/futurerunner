import { useState, type ComponentType, type CSSProperties } from 'react';

import type { FollowersIcon } from './Icons';

/**
 * Feuerwerk über einer Kennzahl wie ein echtes, in zwei Akten:
 * 1. Aufbau (BUILDUP_MS): viele kleine Raketen steigen gestaffelt in wechselnden Höhen
 *    auf und zerplatzen zu kleinen Funkenkugeln – zum Ende hin dichter.
 * 2. Finale: eine große Rakete steigt bis etwa zur halben Fensterhöhe, flankiert von zwei
 *    Begleitern. Im großen Knall platzen Plattform-Logo und „+N“ mit auf, hängen leuchtend
 *    am Himmel und vergehen dann in einem weißen Blitz.
 *    Rund um das Logo poppen im Finale Herzen (Likes) oder Männchen (Follower) in bunten
 *    Farben auf – je Zuwachs ein paar mehr.
 * Jeder Knall hat seine eigene Farbe (Gold, Silber/Eis, gemischt).
 * Reines CSS, keine Bibliothek. Der Aufrufer hängt die Komponente pro Anlass mit neuem
 * key ein und nimmt sie nach FIREWORK_MS wieder heraus.
 */

/** Dauer des Aufbaus mit kleinen Feuerwerken, danach knallt das Finale */
const BUILDUP_MS = 5000;
const SMALL_RISE_MS = 800;
const BIG_RISE_MS = 1200;
const SMALL_LIFE_MS = 1700;
const BIG_LIFE_MS = 2600;
/** Dauer von fw-label im CSS */
const LABEL_MS = 2200;
/** Herzen/Männchen: späteste Verzögerung nach dem Knall + Dauer von fw-mark im CSS */
const MARK_DELAY_MAX_MS = 600;
const MARK_MS = 3500;
export const FIREWORK_MS = BUILDUP_MS + Math.max(BIG_LIFE_MS, LABEL_MS, MARK_DELAY_MAX_MS + MARK_MS) + 300;

/** Höhe des Finales als Anteil der Fensterhöhe */
const TOP_SHARE = 0.5;
/** Anzahl kleiner Feuerwerke im Aufbau */
const SMALL_COUNT = 11;

const PALETTES = [
  ['var(--c-amber)', 'var(--c-amber-ink)', '#ffd27a', 'var(--cream-hi)'], // Gold
  ['var(--c-ice)', '#ffffff', 'var(--cream-hi)', 'var(--c-ice)'], // Silber/Eis
  ['var(--c-amber)', 'var(--c-ice)', 'var(--cream-hi)', 'var(--c-amber-ink)'], // gemischt
];

/** Bunte Farben der Herzen/Männchen */
const MARK_COLORS = ['#ff5c8a', '#ff9a2e', '#ffd84d', '#6ee7b7', '#5cc8ff', '#b388ff', '#ff6b5c', '#ffffff'];

interface Mark {
  x: number; // Abstand zur Logo-Mitte, px
  y: number;
  delay: number; // Verzögerung nach dem Knall, ms
  color: string;
  size: number; // Faktor
  tilt: number; // Grad
}

/** Zuwachs bestimmt die Menge: mindestens 6, höchstens 14. */
function makeMarks(delta: number): Mark[] {
  const h = typeof window === 'undefined' ? 800 : window.innerHeight;
  const n = Math.min(14, Math.max(6, 5 + delta));
  const start = Math.random() * Math.PI * 2;
  return Array.from({ length: n }, (_, i) => {
    const a = start + (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
    const r = h * (0.13 + Math.random() * 0.06);
    return {
      x: Math.cos(a) * r * 1.5,
      y: Math.sin(a) * r * 0.95,
      delay: 100 + Math.random() * (MARK_DELAY_MAX_MS - 100),
      color: MARK_COLORS[(i + Math.floor(Math.random() * 3)) % MARK_COLORS.length],
      size: 0.8 + Math.random() * 0.6,
      tilt: (Math.random() - 0.5) * 36,
    };
  });
}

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
  launch: number; // Startzeit der Rakete, ms
  rise: number; // Steigzeit, ms
  life: number; // Lebensdauer der Funken, ms
  radius: number;
  sparks: Spark[];
  finale: boolean; // großer Knall: trägt Logo und Zahl
}

function makeSparks(n: number, radius: number, palette: string[], scale: number): Spark[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
    const r = radius * (0.75 + Math.random() * 0.35);
    return {
      dx: Math.cos(a) * r,
      dy: Math.sin(a) * r,
      angle: (a * 180) / Math.PI,
      color: palette[Math.floor(Math.random() * palette.length)],
      size: (2 + Math.random() * 1.6) * scale,
      len: (12 + Math.random() * 18) * scale,
      twinkle: Math.random() < 0.45,
    };
  });
}

function makeBursts(): Burst[] {
  // Fensterhöhe als Maßstab, damit das Feuerwerk auf jedem Bildschirm gleich groß wirkt
  const h = typeof window === 'undefined' ? 800 : window.innerHeight;
  const bursts: Burst[] = [];

  // Aufbau: Knallzeitpunkte zwischen ~0,8 s und ~4,6 s, zum Ende hin dichter
  for (let i = 0; i < SMALL_COUNT; i++) {
    const t = i / (SMALL_COUNT - 1);
    const pop = SMALL_RISE_MS + Math.pow(t, 0.75) * (BUILDUP_MS - SMALL_RISE_MS - 400);
    const radius = h * (0.035 + Math.random() * 0.03);
    bursts.push({
      x: (Math.random() - 0.5) * 0.34 * h,
      y: -h * (0.14 + Math.random() * 0.2),
      launch: pop - SMALL_RISE_MS,
      rise: SMALL_RISE_MS,
      life: SMALL_LIFE_MS,
      radius,
      sparks: makeSparks(18 + Math.floor(Math.random() * 8), radius, PALETTES[i % PALETTES.length], 0.8),
      finale: false,
    });
  }

  // Finale: großer Knall in der Mitte, zwei Begleiter knallen einen Hauch früher
  const finaleLaunch = BUILDUP_MS - BIG_RISE_MS;
  const sides = [
    { x: -0.16 * h, y: -0.38 * h, offset: -120 },
    { x: 0.16 * h, y: -0.38 * h, offset: -60 },
  ];
  sides.forEach((s, i) => {
    const radius = h * 0.08;
    bursts.push({
      x: s.x,
      y: s.y,
      launch: finaleLaunch + s.offset,
      rise: BIG_RISE_MS,
      life: BIG_LIFE_MS,
      radius,
      sparks: makeSparks(30, radius, PALETTES[(i + 1) % PALETTES.length], 1),
      finale: false,
    });
  });
  const bigRadius = h * 0.15;
  bursts.push({
    x: 0,
    y: -TOP_SHARE * h,
    launch: finaleLaunch,
    rise: BIG_RISE_MS,
    life: BIG_LIFE_MS,
    radius: bigRadius,
    sparks: makeSparks(56, bigRadius, PALETTES[0], 1.15),
    finale: true,
  });
  return bursts;
}

interface Props {
  /** Plattform-Logo, platzt im Finale mit auf */
  Logo?: ComponentType<{ className?: string }>;
  /** Text im Finale, z. B. „+3“ (bereits formatiert) */
  label?: string;
  /** Symbol, das um das Logo aufpoppt (Herz bei Likes, Männchen bei Followern) */
  Mark?: typeof FollowersIcon;
  /** Zuwachs dieses Anstiegs, bestimmt die Anzahl der Symbole */
  delta?: number;
}

export function Firework({ Logo, label, Mark, delta = 1 }: Props) {
  // einmal würfeln, damit ein erneutes Rendern die Funken nicht umsortiert
  const [bursts] = useState(makeBursts);
  const [marks] = useState(() => makeMarks(delta));
  return (
    <span className="firework" aria-hidden="true">
      {bursts.map((b, bi) => (
        <span
          key={bi}
          className={b.finale ? 'firework-burst firework-burst--finale' : 'firework-burst'}
          style={
            {
              '--bx': `${b.x.toFixed(1)}px`,
              '--by': `${b.y.toFixed(1)}px`,
              '--delay': `${Math.round(b.launch)}ms`,
              '--rise': `${b.rise}ms`,
              '--life': `${b.life}ms`,
              '--flash': `${(b.radius * 1.4).toFixed(0)}px`,
              '--fall': `${(b.radius * 0.6).toFixed(0)}px`,
            } as CSSProperties
          }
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
          {b.finale && (Logo || label) ? (
            <>
              <span className="firework-label">
                {Logo ? <Logo className="firework-label-logo" /> : null}
                {label ? <span className="firework-label-text">{label}</span> : null}
              </span>
              {Mark
                ? marks.map((m, mi) => (
                    <span
                      key={mi}
                      className="firework-mark"
                      style={
                        {
                          '--mx': `${m.x.toFixed(1)}px`,
                          '--my': `${m.y.toFixed(1)}px`,
                          '--md': `${Math.round(m.delay)}ms`,
                          '--ms': m.size.toFixed(2),
                          '--mt': `${m.tilt.toFixed(0)}deg`,
                          color: m.color,
                        } as CSSProperties
                      }
                    >
                      <Mark />
                    </span>
                  ))
                : null}
              <span className="firework-whiteout" />
            </>
          ) : null}
        </span>
      ))}
    </span>
  );
}
