/**
 * Szenenpaket: alles, was einen Hintergrund der 3D-Welt ausmacht. Ein neuer Hintergrund
 * braucht nur ein neues Paket – der Renderer (CityWorld, sceneMaterial, layers.worker)
 * ist unabhängig vom Motiv.
 *
 * Einen neuen Hintergrund bauen:
 *  1. Bild(er) im selben Ausschnitt ablegen, je Tageszeit/Wetter eins (mindestens eins).
 *  2. Tiefenkarte erzeugen: node scripts/build-depth.mjs <bild> <ausgabe.webp> (Hinweise im Skript)
 *  3. Paket anlegen (siehe packs/deutz.ts): Bildgröße, Bilder, Tiefe und optional
 *     Wasserfläche, Lichter, Neon, Blitzstellen und Flächen für Regenspritzer.
 * Ebenen, Kantenmasken und Hintergrundfüllung berechnet die Seite selbst.
 */

export interface PackLight {
  x: number;
  y: number;
  kind: 'red' | 'cyan' | 'ufo' | 'ufo-nav';
  dur: number;
  delay: number;
}

export interface ScenePack {
  id: string;
  /** Bildgröße der Vorlage in Pixeln; alle Koordinaten unten beziehen sich darauf. */
  width: number;
  height: number;
  /** Bilder je Szene (<tageszeit>-<wetter>), groß und optional klein. */
  images: Record<string, { big: string; small: string }>;
  /** Szene, falls die gewünschte fehlt. */
  fallbackScene: string;
  /** Tiefenkarte aus scripts/build-depth.mjs (R/G = 16-Bit-Disparität, groß = nah). */
  depthUrl: string;
  camera: {
    /** Vertikaler Bildwinkel der Vorlage in Grad. */
    vfov: number;
    /** Entfernung bei Disparität 1 bzw. 0 (Szeneneinheiten). */
    near: number;
    far: number;
    /** Stärke des Schwebens (1 = normal). */
    drift: number;
    /** Leichter Zoom, damit beim Schweben nie der Bildrand ins Bild kommt (1 = keiner). */
    overscan?: number;
  };
  /** Wasserfläche als Polygon: dort kräuseln sich die Spiegelungen. */
  water?: [number, number][];
  /** Positionslichter. */
  lights?: PackLight[];
  /** Neonschild: Rechteck (Röhrenaussetzer) und elliptischer Schein. */
  neon?: { rect: [number, number, number, number]; glow: [number, number, number, number] };
  /** Wetterleuchten: hellere Wolkenpartien in Prozent von Breite/Höhe. */
  lightning?: { x: number; y: number; w: number; h: number }[];
  /**
   * Wo die Bildkamera in der echten Welt steht – damit echte Flugzeuge an der richtigen
   * Stelle am Himmel erscheinen. heading: Blickrichtung der Bildmitte (Grad, 0 = Nord),
   * horizonY: Augenhöhe im Bild (px), altM: Höhe der Kamera über Grund.
   * skyBand: sichtbares Himmelsband über der Skyline in Grad über dem Horizont. Echte
   * Höhenwinkel (0–90°) werden weich in dieses Band abgebildet – echt stünden Jets in
   * Reiseflughöhe meist oberhalb des Bildausschnitts.
   */
  geo?: { lat: number; lon: number; altM: number; heading: number; horizonY: number; skyBand?: [number, number] };
  /** Anlässe: Lichterketten (Punkte, Durchhang px, Abstand der Birnchen px) und Feuerwerksbereich. */
  events?: {
    garlands?: { points: [number, number][]; sag: number; spacing: number }[];
    fireworks?: { x0: number; x1: number; y0: number; y1: number; launchY: number };
  };
  /** Zufälliger Ort für einen Regenspritzer (Bildkoordinaten, Größe in px). */
  splash?: () => { x: number; y: number; size: number };
}
