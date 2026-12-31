import type { AircraftKind } from '../../shared/types';

export const KINDS: AircraftKind[] = ['police', 'rescue', 'military', 'state', 'civil'];
export const KIND_LABEL: Record<AircraftKind, string> = { police: 'Polizei', rescue: 'Rettung', military: 'Militär', state: 'Behörde', civil: 'Zivil' };
export const KIND_COLOR: Record<AircraftKind, string> = { police: '#7f9dff', rescue: '#ffe14d', military: '#b6e07a', state: '#d7a8ff', civil: '#b9b4a6' };

/** Gefüllte Zeichen im 12er Raster, für Karte (Path2D) und Oberfläche (SVG). */
export const KIND_PATH: Record<AircraftKind, string> = {
  // Schild
  police: 'M6 0.5 11 2V6C11 9 8.8 10.8 6 11.7 3.2 10.8 1 9 1 6V2Z',
  // Kreuz
  rescue: 'M4 1H8V4H11V8H8V11H4V8H1V4H4Z',
  // Stern
  military: 'M6 0.4 7.6 4.2 11.7 4.5 8.6 7.2 9.5 11.2 6 9 2.5 11.2 3.4 7.2 0.3 4.5 4.4 4.2Z',
  // Säulenbau
  state: 'M6 0.8 11.3 3.8V5H10V9H11.3V11H0.7V9H2V5H0.7V3.8ZM3.6 5V9H5.2V5ZM6.8 5V9H8.4V5Z',
  // Flugzeug
  civil: 'M6 0.5 7 2V4.6L11.5 7.4V8.6L7 7.3V9.6L8.4 10.7V11.5L6 11 3.6 11.5V10.7L5 9.6V7.3L0.5 8.6V7.4L5 4.6V2Z',
};

/** Hubschrauber von der Seite, gleiches Raster; ersetzt bei zivilen das Flugzeug. */
export const HELICOPTER_ICON =
  'M0.5 1.2H9.5V2.2H5.6V3.6H6.5L10.4 4.6V3H11.6V6.4H10.4L7.4 7.2C7 8.6 6 9.2 5 9.2V10H7.5V11H1V10H3.8V9.2C1.8 9.2 0.6 8 0.6 6.6 0.6 4.8 2.2 3.6 4.4 3.6V2.2H0.5Z';

export const iconPath = (kind: AircraftKind, helicopter: boolean) => (helicopter && kind === 'civil' ? HELICOPTER_ICON : KIND_PATH[kind]);
