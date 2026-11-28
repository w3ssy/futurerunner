import type { SceneTime, SceneWeather } from '../scene';

/**
 * Szenenpaket: alles, was einen Hintergrund der 3D-Welt ausmacht. Der Renderer
 * (CityWorld, plateMaterial) ist unabhängig vom Motiv.
 *
 * Einen neuen Hintergrund bauen:
 *  1. Bildsatz in deckungsgleichen Ebenen erzeugen (Master + Clean Plates ohne die vorderen
 *     Ebenen, je Tageszeit, dazu Himmel-Varianten) – Vorlage: design/assets/hintergruende2.
 *  2. python scripts/build-scene3d.py <ordner> src/assets/scene3d/<name>
 *     → je Ebene Alpha, Tiefe und Farben je Variante, plus manifest.json (Lichter, Kanten).
 *  3. Paket anlegen (siehe packs/deutz.ts): Varianten-Zuordnung, Wasser, Neon, Blitzstellen.
 */

export interface PackLight {
  x: number;
  y: number;
  kind: 'red' | 'cyan' | 'ufo' | 'ufo-nav';
  dur: number;
  delay: number;
}

/** Ausgabe von scripts/build-scene3d.py. */
export interface PlateManifest {
  width: number;
  height: number;
  layers: { id: number; name: string; depth: string; alpha: string; median: number }[];
  /** Variante → Farbdatei je Ebene. */
  variants: Record<string, string[]>;
  skies: string[];
  lights: { x: number; y: number; kind: 'red' | 'cyan' }[];
  railTop: [number, number][];
  overhangRim: [number, number][];
}

export interface ScenePack {
  id: string;
  /** Bildgröße der Vorlage in Pixeln; alle Koordinaten unten beziehen sich darauf. */
  width: number;
  height: number;
  /** Fertige Bildebenen. */
  plates: {
    manifest: PlateManifest;
    /** Dateiname → URL (aus import.meta.glob). */
    files: Record<string, string>;
    /** Welche Farbvariante und welcher Himmel zu Tageszeit/Wetter gehören (sky null = Himmel der Variante). */
    look(time: SceneTime, weather: SceneWeather): { variant: string; sky: string | null };
    /** Ebene mit dem Fluss (Wasserbewegung) und mit dem Neonschild. */
    waterLayer?: number;
    neonLayer?: number;
  };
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
  /** Wasser: Oberkante (Uferlinie) und Unterkante in px – dort kräuseln sich die Spiegelungen. */
  water?: { top: number; bottom: number };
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
    /** layer: Ebene, an der die Kette hängt (bewegt sich mit ihr); sonst Tiefe unter der Aufhängung. */
    garlands?: { points: [number, number][]; sag: number; spacing: number; layer?: number }[];
    fireworks?: { x0: number; x1: number; y0: number; y1: number; launchY: number };
  };
  /** Zufälliger Ort für einen Regenspritzer (Bildkoordinaten, Größe in px). */
  splash?: () => { x: number; y: number; size: number };
}
