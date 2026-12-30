/**
 * Große Uhr aus Sieben-Segment-Ziffern. Die Anzeige ist grafisch (aria-hidden),
 * die Uhrzeit steht zusätzlich als Text für Screenreader im <time>-Element.
 * Unbeleuchtete Segmente bleiben schwach sichtbar wie bei einer echten Anzeige.
 */

const DW = 64; // Ziffernbreite
const DH = 112; // Ziffernhöhe
const T = 13; // Segmentstärke
const G = 2.2; // Fuge zwischen Segmenten
const h = T / 2;

function hseg(cy: number): string {
  const x0 = h + G;
  const x1 = DW - h - G;
  return `M${x0} ${cy}L${x0 + h} ${cy - h}H${x1 - h}L${x1} ${cy}L${x1 - h} ${cy + h}H${x0 + h}Z`;
}
function vseg(cx: number, y0: number, y1: number): string {
  const a = y0 + G;
  const b = y1 - G;
  return `M${cx} ${a}L${cx + h} ${a + h}V${b - h}L${cx} ${b}L${cx - h} ${b - h}V${a + h}Z`;
}

const MID = DH / 2;
const SEGMENTS = {
  a: hseg(h),
  b: vseg(DW - h, h, MID),
  c: vseg(DW - h, MID, DH - h),
  d: hseg(DH - h),
  e: vseg(h, MID, DH - h),
  f: vseg(h, h, MID),
  g: hseg(MID),
} as const;
type Seg = keyof typeof SEGMENTS;
const ALL = Object.keys(SEGMENTS) as Seg[];

const DIGITS: Record<string, Seg[]> = {
  '0': ['a', 'b', 'c', 'd', 'e', 'f'],
  '1': ['b', 'c'],
  '2': ['a', 'b', 'g', 'e', 'd'],
  '3': ['a', 'b', 'g', 'c', 'd'],
  '4': ['f', 'g', 'b', 'c'],
  '5': ['a', 'f', 'g', 'c', 'd'],
  '6': ['a', 'f', 'g', 'e', 'c', 'd'],
  '7': ['a', 'b', 'c'],
  '8': ALL,
  '9': ['a', 'b', 'c', 'd', 'f', 'g'],
};

function Digit({ value }: { value: string }) {
  const lit = new Set(DIGITS[value] ?? []);
  return (
    <svg className="seg-digit" viewBox={`0 0 ${DW} ${DH}`} aria-hidden="true" focusable="false">
      {ALL.map((s) => (
        <path key={s} d={SEGMENTS[s]} className={lit.has(s) ? 'seg on' : 'seg'} />
      ))}
    </svg>
  );
}

function Colon() {
  return (
    <svg className="seg-colon" viewBox={`0 0 22 ${DH}`} aria-hidden="true" focusable="false">
      <rect className="seg on" x="4" y={DH * 0.3 - 7} width="14" height="14" rx="1.5" />
      <rect className="seg on" x="4" y={DH * 0.7 - 7} width="14" height="14" rx="1.5" />
    </svg>
  );
}

/** Große Uhr als Live-Text mit kompakten Ziffern (Grafikpaket). `final`: die letzten zehn Sekunden des Jahres statt der Uhrzeit. */
export function LiveClock({ hhmm, iso, final = null }: { hhmm: string; iso: string; final?: number | null }) {
  const [hh, mm] = hhmm.split(':');
  if (final !== null) {
    return (
      <p className="clock">
        <span key={final} className="clock-text clock-final" aria-hidden="true">
          {final}
        </span>
        <span className="sr-only">{hhmm} Uhr</span>
      </p>
    );
  }
  return (
    <p className="clock">
      <time className="clock-text" dateTime={iso}>
        {hh}
        <span className="clock-colon">:</span>
        {mm}
      </time>
    </p>
  );
}

/** Alternative Sieben-Segment-Anzeige (grafisch). */
export function SegmentClock({ hhmm, iso }: { hhmm: string; iso: string }) {
  const [hh, mm] = hhmm.split(':');
  return (
    <p className="clock">
      <time dateTime={iso}>
        <span className="sr-only">{hhmm} Uhr</span>
        <span className="clock-face" aria-hidden="true">
          <Digit value={hh[0]} />
          <Digit value={hh[1]} />
          <Colon />
          <Digit value={mm[0]} />
          <Digit value={mm[1]} />
        </span>
      </time>
    </p>
  );
}

/** Skala unter der Uhr: 60 Striche, die vergangenen Sekunden leuchten. */
export function SecondsRuler({ seconds }: { seconds: number }) {
  return (
    <svg className="ruler" viewBox="0 0 600 18" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path className="ruler-base" d="M0 17.5H600" />
      {Array.from({ length: 60 }, (_, i) => {
        const x = 5 + i * 10;
        const major = i % 5 === 0;
        return <path key={i} className={i <= seconds ? 'tick lit' : 'tick'} d={`M${x} 17V${major ? 4 : 10}`} />;
      })}
    </svg>
  );
}
