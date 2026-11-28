import * as THREE from 'three';
import type { ScenePack } from './pack';

/**
 * Projektion der Bildkamera: Ein Bildpunkt (px) mit Disparität d (0 = Himmel, 1 = ganz nah)
 * liegt auf seinem Sichtstrahl in der Entfernung 1 / (d·(1/near − 1/far) + 1/far).
 * Aus der Ruheposition der Kamera ergibt das exakt das Originalbild.
 */

export interface Projection {
  width: number;
  height: number;
  focal: number;
  near: number;
  far: number;
}

export function projectionOf(pack: ScenePack): Projection {
  const { width, height, camera } = pack;
  return {
    width,
    height,
    focal: height / 2 / Math.tan((camera.vfov * Math.PI) / 360),
    near: camera.near,
    far: camera.far,
  };
}

/** 3D-Punkt zu Bildkoordinaten (px) und Disparität. Kamera in Ruhe: Ursprung, Blick nach -z. */
export function unproject(p: Projection, ix: number, iy: number, d: number, out = new THREE.Vector3()): THREE.Vector3 {
  const z = 1 / (d * (1 / p.near - 1 / p.far) + 1 / p.far);
  return out.set(((ix - p.width / 2) / p.focal) * z, (-(iy - p.height / 2) / p.focal) * z, -z);
}

/** Gitter in Bild-UV (v nach unten), etwas größer als das Bild (Rand bei Kamerabewegung). */
export function buildGrid(cols: number, rows: number, margin = 0.06): THREE.BufferGeometry {
  const pos = new Float32Array((cols + 1) * (rows + 1) * 3);
  const idx: number[] = [];
  let k = 0;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      pos[k++] = -margin + (i / cols) * (1 + 2 * margin);
      pos[k++] = -margin + (j / rows) * (1 + 2 * margin);
      pos[k++] = 0;
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      const b = a + 1;
      const c = a + cols + 1;
      idx.push(a, c, b, b, c, c + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geo;
}
