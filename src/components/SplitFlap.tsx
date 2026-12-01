import { useEffect, useRef, useState } from 'react';

/**
 * Fallblatt-Anzeige wie auf einer Abflugtafel: Jede Ziffer ist ein eigenes Plättchen,
 * dessen obere Hälfte bei jedem Schritt nach unten klappt. Beim ersten Anzeigen laufen
 * alle Ziffern durch und bleiben von links nach rechts nacheinander auf dem Zielwert
 * stehen; ändert sich die Zahl später, rollen nur die Ziffern zum neuen Wert.
 * Trennzeichen (z. B. Tausenderpunkt) stehen fest. Bei „Bewegung reduzieren“ keine Animation.
 */

const DIGITS = '0123456789';
/** Dauer eines Klapp-Schritts in ms (muss zu --flap-ms im CSS passen) */
const STEP_MS = 70;

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

export function SplitFlap({ value }: { value: string }) {
  const chars = value.split('');
  const digitCount = chars.filter((c) => DIGITS.includes(c)).length;
  let digitIndex = 0;
  return (
    <span className="flap-board">
      <span className="sr-only">{value}</span>
      {/* neue Stellenzahl (z. B. 999 → 1.000) baut die Tafel neu auf */}
      <span className="flap-row" aria-hidden="true" key={chars.length}>
        {chars.map((c, i) =>
          DIGITS.includes(c) ? (
            <FlapDigit key={i} target={c} order={digitIndex++} total={digitCount} />
          ) : (
            <span key={i} className="flap-sep">
              {c}
            </span>
          ),
        )}
      </span>
    </span>
  );
}

function FlapDigit({ target, order, total }: { target: string; order: number; total: number }) {
  const [state, setState] = useState(() => ({ cur: reducedMotion() ? target : '0', prev: '0', flips: 0 }));
  const curRef = useRef(state.cur);
  /** erst true, wenn die Stelle einmal zum Stehen gekommen ist (robust gegen doppelte Effekte im StrictMode) */
  const settled = useRef(false);

  useEffect(() => {
    if (reducedMotion()) {
      curRef.current = target;
      settled.current = true;
      setState({ cur: target, prev: target, flips: 0 });
      return;
    }
    const initial = !settled.current;
    if (!initial && curRef.current === target) return;

    // Erstes Anzeigen: mindestens eine volle Runde, jede Stelle etwas länger als die vorige.
    // Spätere Änderung: kurz anlaufen, dann zum neuen Wert.
    const minSteps = initial ? 10 + order * 4 : 2 + order;
    let steps = 0;
    let timer: number | undefined;
    const tick = () => {
      const prev = curRef.current;
      const next = DIGITS[(DIGITS.indexOf(prev) + 1) % 10];
      curRef.current = next;
      steps++;
      setState((s) => ({ cur: next, prev, flips: s.flips + 1 }));
      if (steps >= minSteps && next === target) settled.current = true;
      else timer = window.setTimeout(tick, STEP_MS);
    };
    // kleiner Versatz, damit die Tafel nicht im Gleichtakt klappert
    timer = window.setTimeout(tick, (initial ? 120 : 0) + order * 35);
    return () => window.clearTimeout(timer);
  }, [target, order, total]);

  const { cur, prev, flips } = state;
  return (
    <span className="flap">
      <span className="flap-half flap-top">
        <span>{cur}</span>
      </span>
      <span className="flap-half flap-bottom">
        <span>{flips > 0 ? prev : cur}</span>
      </span>
      {flips > 0 ? (
        <>
          <span key={`o${flips}`} className="flap-half flap-top flap-leaf-out">
            <span>{prev}</span>
          </span>
          <span key={`i${flips}`} className="flap-half flap-bottom flap-leaf-in">
            <span>{cur}</span>
          </span>
        </>
      ) : null}
    </span>
  );
}
