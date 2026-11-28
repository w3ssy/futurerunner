import depthUrl from '../../assets/design/scene-depth.webp';
import { LIGHTS, SCENES } from '../../components/CityScene';
import { SPOTS } from '../../components/lightning';
import { IMG_H, IMG_W, WATER_POLY, WATER_TOP, floorTop, waterBottom } from '../../components/sceneFx';
import type { ScenePack } from '../pack';

/** Köln-Deutz bei Nacht und Tag: Promenade, Rhein, Hohenzollernbrücke, Dom, Hochbahn. */
export const deutz: ScenePack = {
  id: 'deutz',
  width: IMG_W,
  height: IMG_H,
  images: SCENES,
  fallbackScene: 'nacht-bewoelkt',
  depthUrl,
  camera: { vfov: 38, near: 2.6, far: 420, drift: 1, overscan: 1.035 },
  water: WATER_POLY,
  lights: LIGHTS,
  neon: { rect: [1500, 206, 86, 330], glow: [1543, 371, 111.1, 304.9] },
  lightning: SPOTS,
  // Rheinboulevard Deutz, Blick über den Rhein auf den Dom (Dom liegt bei x ≈ 955)
  geo: { lat: 50.9372, lon: 6.9706, altM: 10, heading: 293, horizonY: 520, skyBand: [4.5, 15] },
  events: {
    garlands: [
      // zwischen den Geländerpfosten
      {
        points: [
          [0, 734], [62, 728], [240, 716], [418, 704], [615, 693], [845, 678], [970, 669],
          [1078, 663], [1185, 655], [1282, 650], [1390, 642], [1478, 638],
        ],
        sag: 10,
        spacing: 11,
      },
      // unter der Kante des Überhangs
      { points: [[0, 313], [150, 291], [300, 266], [450, 242], [600, 222], [750, 203], [900, 184]], sag: 14, spacing: 12 },
    ],
    // freier Himmel rechts vom Überhang und über der Skyline
    fireworks: { x0: 640, x1: 1460, y0: 60, y1: 290, launchY: 560 },
  },
  splash() {
    // wie sceneFx.ts: gut ein Drittel auf dem Wasser, der Rest auf der Promenade
    const x = Math.random() * IMG_W;
    if (Math.random() < 0.38 && x < 1352) {
      const yb = waterBottom(x);
      const y = WATER_TOP + 6 + Math.random() * (yb - WATER_TOP - 8);
      return { x, y, size: 2 + ((y - WATER_TOP) / (yb - WATER_TOP)) * 4 };
    }
    const top = floorTop(x);
    const y = top + Math.random() * (IMG_H - top);
    return { x, y, size: 3 + ((y - 700) / (IMG_H - 700)) * 7 };
  },
};
