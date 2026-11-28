import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { LightningLevel } from '../components/lightning';

/** Partikel leben in einer Box vor der Kamera (lokale Koordinaten der Kamera-Gruppe). */
const BOX = new THREE.Vector3(260, 140, 260);
const MAX_RAIN = 9000;
const MAX_SNOW = 7000;

function seeded(n: number, fill: (rnd: () => number, i: number) => void) {
  let seed = 4242;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < n; i++) fill(rnd, i);
}

/** Regen (Linien) und Schnee (Punkte), beide komplett im Shader animiert. */
export function Precipitation({ rain, snow, brightness }: { rain: number; snow: number; brightness: { value: number } }) {
  const { camera } = useThree();

  const rainObj = useMemo(() => {
    const base = new Float32Array(MAX_RAIN * 2 * 3);
    const end = new Float32Array(MAX_RAIN * 2);
    seeded(MAX_RAIN, (rnd, i) => {
      const x = rnd() * BOX.x, y = rnd() * BOX.y, z = rnd() * BOX.z;
      base.set([x, y, z, x, y, z], i * 6);
      end[i * 2 + 1] = 1;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(base, 3));
    geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uBox: { value: BOX },
        uOrigin: { value: new THREE.Vector3() },
        uAlpha: { value: 0.3 },
        uWind: { value: 0.18 },
      },
      vertexShader: /* glsl */ `
        attribute float aEnd;
        uniform float uTime, uWind;
        uniform vec3 uBox, uOrigin;
        varying float vEnd;
        void main() {
          vec3 p = position;
          float speed = 34.0 + fract(p.x * 13.1) * 10.0;
          p.y = mod(p.y - uTime * speed, uBox.y);
          p.xz = mod(p.xz - uOrigin.xz + uWind * uTime * 6.0, uBox.xz);
          vec3 w = uOrigin + vec3(p.x - uBox.x * 0.5, p.y - 20.0, p.z - uBox.z * 0.5);
          w += vec3(-uWind, 1.0, 0.0) * aEnd * 1.7;
          vEnd = aEnd;
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uAlpha;
        varying float vEnd;
        void main() {
          gl_FragColor = vec4(0.72, 0.78, 0.86, uAlpha * (0.3 + vEnd * 0.7));
          #include <colorspace_fragment>
        }`,
    });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    return lines;
  }, []);

  const snowObj = useMemo(() => {
    const pos = new Float32Array(MAX_SNOW * 3);
    seeded(MAX_SNOW, (rnd, i) => pos.set([rnd() * BOX.x, rnd() * BOX.y, rnd() * BOX.z], i * 3));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uBox: { value: BOX },
        uOrigin: { value: new THREE.Vector3() },
        uAlpha: { value: 0.9 },
        uScale: { value: 1 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime, uScale;
        uniform vec3 uBox, uOrigin;
        void main() {
          vec3 p = position;
          float ph = fract(p.x * 7.13 + p.z * 3.7) * 6.283;
          p.y = mod(p.y - uTime * (1.1 + fract(p.z) * 0.8), uBox.y);
          p.x += sin(uTime * 0.6 + ph) * 2.0;
          p.z += cos(uTime * 0.45 + ph) * 1.5;
          p.xz = mod(p.xz - uOrigin.xz, uBox.xz);
          vec3 w = uOrigin + vec3(p.x - uBox.x * 0.5, p.y - 20.0, p.z - uBox.z * 0.5);
          vec4 mv = viewMatrix * vec4(w, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(uScale * 380.0 / -mv.z, 1.5, 11.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(vec3(0.95), smoothstep(0.5, 0.1, d) * uAlpha);
          #include <colorspace_fragment>
        }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    return pts;
  }, []);

  const ahead = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ clock, gl }) => {
    const t = clock.getElapsedTime();
    // Box-Mitte etwas vor der Kamera, damit die Partikel das Bild füllen
    camera.getWorldDirection(ahead);
    ahead.y = 0;
    ahead.normalize().multiplyScalar(BOX.z * 0.45).add(camera.position);
    ahead.y = camera.position.y - BOX.y * 0.55;

    const rm = rainObj.material as THREE.ShaderMaterial;
    rainObj.visible = rain > 0.01;
    rainObj.geometry.setDrawRange(0, Math.round(MAX_RAIN * Math.min(1, rain)) * 2);
    rm.uniforms.uTime.value = t;
    rm.uniforms.uOrigin.value.copy(ahead);
    rm.uniforms.uAlpha.value = 0.12 + brightness.value * 0.3;

    const sm = snowObj.material as THREE.ShaderMaterial;
    snowObj.visible = snow > 0.01;
    snowObj.geometry.setDrawRange(0, Math.round(MAX_SNOW * Math.min(1, snow)));
    sm.uniforms.uTime.value = t;
    sm.uniforms.uOrigin.value.copy(ahead);
    sm.uniforms.uScale.value = gl.getPixelRatio();
    sm.uniforms.uAlpha.value = 0.55 + brightness.value * 0.4;
  });

  return (
    <>
      <primitive object={rainObj} />
      <primitive object={snowObj} />
    </>
  );
}

/** Pause zwischen zwei Blitzen in Sekunden (wie die 2D-Szene). */
const PAUSE: Record<Exclude<LightningLevel, 'off'>, [number, number]> = {
  often: [6, 16],
  sometimes: [25, 60],
  rare: [70, 160],
};

/** Blitz-Takt: schreibt die aktuelle Helligkeit (0–1) in flash.value. */
export function useLightning(level: LightningLevel, flash: { value: number }) {
  useEffect(() => {
    flash.value = 0;
    if (level === 'off') return;
    let timer = 0;
    let raf = 0;
    const strike = () => {
      const start = performance.now();
      const double = Math.random() < 0.45;
      const tick = () => {
        const s = (performance.now() - start) / 1000;
        const a = Math.exp(-s * 7) * (0.6 + 0.4 * Math.sin(s * 60));
        const b = double ? Math.exp(-Math.max(0, s - 0.28) * 6) * (s > 0.28 ? 1 : 0) : 0;
        flash.value = Math.max(0, Math.min(1, a + b));
        if (s < 1.4) raf = requestAnimationFrame(tick);
        else flash.value = 0;
      };
      tick();
      schedule();
    };
    const schedule = () => {
      const [min, max] = PAUSE[level];
      timer = window.setTimeout(strike, (min + Math.random() * (max - min)) * 1000);
    };
    timer = window.setTimeout(strike, 3000);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
      flash.value = 0;
    };
  }, [level, flash]);
}
