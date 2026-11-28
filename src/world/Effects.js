import { jsx as _jsx } from "react/jsx-runtime";
import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { unproject } from './sceneMaterial';
/** Mischmodus „screen“ wie in CSS: 1 − (1 − Ziel)(1 − Quelle). Quelle vormultipliziert. */
function screenBlending(mat) {
    mat.blending = THREE.CustomBlending;
    mat.blendEquation = THREE.AddEquation;
    mat.blendSrc = THREE.OneMinusDstColorFactor;
    mat.blendDst = THREE.OneFactor;
    mat.transparent = true;
    mat.depthWrite = false;
    return mat;
}
/** Disparität der Szene an einem Bildpunkt (größter Wert der Umgebung = vorderstes Objekt). */
function dispNear({ disp, proj }, x, y, r = 3) {
    let m = 0;
    for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i++) {
            const xx = Math.min(proj.width - 1, Math.max(0, Math.round(x + i)));
            const yy = Math.min(proj.height - 1, Math.max(0, Math.round(y + j)));
            m = Math.max(m, disp[yy * proj.width + xx]);
        }
    }
    return m;
}
// ── Positionslichter (wie .fx-light) ──────────────────────────────────────────
const KIND = { red: 0, cyan: 1, ufo: 2, 'ufo-nav': 3 };
export function Lights({ geo, pxScale, opacity }) {
    const points = useMemo(() => {
        const lights = geo.pack.lights ?? [];
        const n = lights.length;
        /** 1 cqi der 2D-Bühne in Bildpixeln (die CSS-Maße der Lichter sind in cqi). */
        const CQI = geo.proj.width / 100;
        const pos = new Float32Array(n * 3);
        const kind = new Float32Array(n);
        const timing = new Float32Array(n * 2);
        const v = new THREE.Vector3();
        lights.forEach((l, i) => {
            unproject(geo.proj, l.x, l.y, dispNear(geo, l.x, l.y), v).multiplyScalar(0.985);
            pos.set([v.x, v.y, v.z], i * 3);
            kind[i] = KIND[l.kind];
            timing.set([l.dur, l.delay], i * 2);
        });
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        bg.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
        bg.setAttribute('aTiming', new THREE.BufferAttribute(timing, 2));
        const mat = screenBlending(new THREE.ShaderMaterial({
            uniforms: { uTime: { value: 0 }, uPx: { value: 1 }, uOpacity: { value: 1 }, uCqi: { value: CQI } },
            vertexShader: /* glsl */ `
          attribute float aKind;
          attribute vec2 aTiming;
          uniform float uTime, uPx, uCqi;
          varying float vKind, vAlpha, vSize;
          varying vec3 vGlow;
          float easeOut(float x) { return 1.0 - (1.0 - x) * (1.0 - x); }
          void main() {
            vKind = aKind;
            float p = fract(max(0.0, uTime - aTiming.y) / aTiming.x);
            if (aKind < 0.5) {
              // beacon: 0 % .12 → 5 % 1 → 16 % .12 (ease-out je Abschnitt)
              vAlpha = p < 0.05 ? mix(0.12, 1.0, easeOut(p / 0.05))
                     : p < 0.16 ? mix(1.0, 0.12, easeOut((p - 0.05) / 0.11)) : 0.12;
            } else {
              // beacon-soft: .25 ↔ .95 (ease-in-out)
              float h = p < 0.5 ? p / 0.5 : (1.0 - p) / 0.5;
              vAlpha = mix(0.25, 0.95, smoothstep(0.0, 1.0, h));
            }
            vGlow = aKind < 0.5 ? vec3(255.0, 52.0, 40.0) : aKind < 1.5 ? vec3(90.0, 215.0, 255.0)
                  : aKind < 2.5 ? vec3(255.0, 170.0, 70.0) : vec3(235.0, 245.0, 255.0);
            vGlow /= 255.0;
            // Ausdehnung: Kern + äußerer Schein (box-shadow 1.6cqi Unschärfe, 0.5cqi Ausbreitung)
            float halfW = aKind > 1.5 && aKind < 2.5 ? 0.8 : aKind > 2.5 ? 0.15 : 0.21;
            vSize = (halfW + 3.1) * 2.0 * uCqi * uPx;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = vSize;
          }`,
            fragmentShader: /* glsl */ `
          uniform float uPx, uCqi, uOpacity;
          varying float vKind, vAlpha, vSize;
          varying vec3 vGlow;
          float shadow(float d, float r, float blur) {
            // Kreis mit Radius r, gaußsch weichgezeichnet (CSS-Unschärfe = 2 σ)
            float s = max(blur * 0.5, 1e-3);
            return 0.5 - 0.5 * tanh((d - r) / s * 0.85);
          }
          void main() {
            vec2 q = (gl_PointCoord - 0.5) * vSize / uPx / uCqi; // in cqi
            float d;
            float r0;
            if (vKind > 1.5 && vKind < 2.5) {
              // Schwebegleiter: Kapsel 1.6 × 0.4 cqi
              r0 = 0.2;
              d = length(max(abs(q) - vec2(0.6, 0.0), 0.0));
            } else {
              r0 = vKind > 2.5 ? 0.15 : 0.21;
              d = length(q);
            }
            float core = 1.0 - smoothstep(r0 - 0.04, r0 + 0.04, d);
            float s1 = 0.85 * shadow(d, r0 + 0.15, 0.5);
            float s2 = 0.35 * shadow(d, r0 + 0.5, 1.6);
            float a = 1.0 - (1.0 - core) * (1.0 - s1) * (1.0 - s2);
            a *= vAlpha * uOpacity;
            if (a < 0.002) discard;
            gl_FragColor = vec4(vGlow * a, a);
          }`,
        }));
        const p = new THREE.Points(bg, mat);
        p.frustumCulled = false;
        p.renderOrder = 19;
        return p;
    }, [geo]);
    useFrame(({ clock }) => {
        const u = points.material.uniforms;
        u.uTime.value = clock.getElapsedTime();
        u.uPx.value = pxScale.value;
        u.uOpacity.value = opacity.value;
    });
    return _jsx("primitive", { object: points });
}
// ── Regen ─────────────────────────────────────────────────────────────────────
const MAX_DROPS = 1500;
/** Regenvolumen vor der Kamera (z-Tiefe in Szeneneinheiten). */
const RAIN_NEAR = 1.4;
const RAIN_FAR = 24;
function seeded() {
    let seed = 4242;
    return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}
export function Rain({ geo, level }) {
    const lines = useMemo(() => {
        /** Bildhälfte in Szeneneinheiten je Einheit Tiefe (aus der Bildkamera). */
        const HALF_W = geo.proj.width / 2 / geo.proj.focal;
        const HALF_H = geo.proj.height / 2 / geo.proj.focal;
        const rnd = seeded();
        const base = new Float32Array(MAX_DROPS * 2 * 3);
        const rate = new Float32Array(MAX_DROPS * 2);
        const end = new Float32Array(MAX_DROPS * 2);
        for (let i = 0; i < MAX_DROPS; i++) {
            // Tiefe gleichmäßig in der Fläche verteilt (mehr Tropfen in der Ferne, wie echter Regen)
            const z = RAIN_NEAR + Math.pow(rnd(), 0.75) * (RAIN_FAR - RAIN_NEAR);
            const v = [rnd() * 2.4 - 1.2, rnd() * 2.4 - 1.2, z];
            base.set(v, i * 6);
            base.set(v, i * 6 + 3);
            rate[i * 2] = rate[i * 2 + 1] = 0.8 + rnd() * 0.4;
            end[i * 2 + 1] = 1;
        }
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.BufferAttribute(base, 3));
        bg.setAttribute('aRate', new THREE.BufferAttribute(rate, 1));
        bg.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
        bg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
        const mat = new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            uniforms: { uTime: { value: 0 }, uSlant: { value: 0.08 } },
            vertexShader: /* glsl */ `
        attribute float aEnd, aRate;
        uniform float uTime, uSlant;
        varying float vNear, vEnd;
        void main() {
          float z = position.z;
          float speed = 9.5 * aRate;
          // Fall in Bildschirmkoordinaten je Tiefe: wrap über die Bildhöhe
          float fall = uTime * speed / (z * ${HALF_H.toFixed(4)});
          float ny = mod(position.y + 1.2 - fall, 2.4) - 1.2;
          float nx = position.x - fall * uSlant * 0.55;
          nx = mod(nx + 1.2, 2.4) - 1.2;
          vec3 p = vec3(nx * ${HALF_W.toFixed(4)} * z, ny * ${HALF_H.toFixed(4)} * z, -z);
          float len = 0.34 * aRate;
          p += vec3(uSlant, -1.0, 0.0) * len * aEnd;
          vNear = 1.0 - smoothstep(3.0, 8.0, z);
          vEnd = aEnd;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
            fragmentShader: /* glsl */ `
        varying float vNear, vEnd;
        void main() {
          vec4 far = vec4(170.0, 205.0, 222.0, 0.22 * 255.0) / 255.0;
          vec4 near = vec4(205.0, 230.0, 242.0, 0.32 * 255.0) / 255.0;
          vec4 c = mix(far, near, vNear);
          gl_FragColor = vec4(c.rgb, c.a * (0.55 + 0.45 * vEnd));
        }`,
        });
        const l = new THREE.LineSegments(bg, mat);
        l.frustumCulled = false;
        l.renderOrder = 20;
        return l;
    }, [geo]);
    useFrame(({ clock }) => {
        const t = clock.getElapsedTime();
        // Böen wie in sceneFx.ts: Regen schwillt an und ab und fällt dabei schräger
        const g = 0.5 + 0.5 * (0.6 * Math.sin(t * 0.13) + 0.4 * Math.sin(t * 0.052 + 1.3));
        const lv = Math.min(1, level.value * (0.5 + 0.8 * g));
        const u = lines.material.uniforms;
        u.uTime.value = t;
        u.uSlant.value = 0.04 + 0.07 * g;
        lines.visible = lv > 0.005;
        lines.geometry.setDrawRange(0, Math.round(lv * MAX_DROPS) * 2);
    });
    return _jsx("primitive", { object: lines });
}
// ── Spritzer auf Wasser und Boden (wie sceneFx.ts drawSplashes) ───────────────
const MAX_SPLASH = 96;
export function Splashes({ geo, level, pxScale }) {
    const state = useMemo(() => {
        const pos = new Float32Array(MAX_SPLASH * 3);
        const anim = new Float32Array(MAX_SPLASH * 2); // k (0–1, <0 = aus), Größe in Bildpixeln
        for (let i = 0; i < MAX_SPLASH; i++)
            anim[i * 2] = -1;
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        bg.setAttribute('aAnim', new THREE.BufferAttribute(anim, 2));
        const mat = new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            uniforms: { uPx: { value: 1 } },
            vertexShader: /* glsl */ `
        attribute vec2 aAnim;
        uniform float uPx;
        varying float vK, vR;
        void main() {
          vK = aAnim.x;
          vR = aAnim.y * (0.3 + max(aAnim.x, 0.0));
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = aAnim.x < 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
          gl_PointSize = (vR * 2.0 + 3.0) * uPx;
        }`,
            fragmentShader: /* glsl */ `
        uniform float uPx;
        varying float vK, vR;
        void main() {
          // Ellipse rx = vR, ry = 0.3 vR, Linienbreite 1 px
          vec2 q = (gl_PointCoord - 0.5) * (vR * 2.0 + 3.0);
          float e = length(vec2(q.x, q.y / 0.3));
          // Abstand zur Ellipse in Pixeln (oben/unten ist die Ellipse um 0.3 gestaucht)
          float f = mix(0.3, 1.0, abs(q.x) / max(e, 1e-3));
          float ring = 1.0 - smoothstep(0.5, 1.3, abs(e - vR) * f);
          float a = ring * 0.45 * (1.0 - vK);
          if (a < 0.003) discard;
          gl_FragColor = vec4(215.0 / 255.0, 235.0 / 255.0, 245.0 / 255.0, a);
        }`,
        });
        const pts = new THREE.Points(bg, mat);
        pts.frustumCulled = false;
        pts.renderOrder = 20;
        return { pts, pos, anim, life: new Float32Array(MAX_SPLASH), age: new Float32Array(MAX_SPLASH), debt: 0, next: 0 };
    }, []);
    const v = useMemo(() => new THREE.Vector3(), []);
    useFrame(({ clock }, dt) => {
        const s = state;
        const t = clock.getElapsedTime();
        const g = 0.5 + 0.5 * (0.6 * Math.sin(t * 0.13) + 0.4 * Math.sin(t * 0.052 + 1.3));
        const lv = Math.min(1, level.value * (0.5 + 0.8 * g));
        dt = Math.min(dt, 0.1);
        s.debt += lv * 38 * dt;
        const spawn = geo.pack.splash;
        if (!spawn)
            s.debt = 0;
        while (s.debt >= 1 && spawn) {
            s.debt -= 1;
            const { x, y, size } = spawn();
            const i = s.next;
            s.next = (s.next + 1) % MAX_SPLASH;
            const { width, height } = geo.proj;
            const xi = Math.min(width - 1, Math.max(0, Math.round(x)));
            const yi = Math.min(height - 1, Math.max(0, Math.round(y)));
            unproject(geo.proj, x, y, geo.disp[yi * width + xi], v).multiplyScalar(0.995);
            s.pos.set([v.x, v.y, v.z], i * 3);
            s.age[i] = 0;
            s.life[i] = 0.45 + Math.random() * 0.35;
            s.anim[i * 2] = 0;
            s.anim[i * 2 + 1] = size;
        }
        let any = false;
        for (let i = 0; i < MAX_SPLASH; i++) {
            if (s.anim[i * 2] < 0)
                continue;
            s.age[i] += dt;
            const k = s.age[i] / s.life[i];
            s.anim[i * 2] = k >= 1 ? -1 : k;
            any = true;
        }
        s.pts.visible = any;
        if (any) {
            s.pts.geometry.getAttribute('position').needsUpdate = true;
            s.pts.geometry.getAttribute('aAnim').needsUpdate = true;
        }
        s.pts.material.uniforms.uPx.value = pxScale.value;
    });
    return _jsx("primitive", { object: state.pts });
}
// ── Schnee ────────────────────────────────────────────────────────────────────
const MAX_FLAKES = 1800;
export function Snow({ geo, level, pxScale }) {
    const pts = useMemo(() => {
        const HALF_W = geo.proj.width / 2 / geo.proj.focal;
        const HALF_H = geo.proj.height / 2 / geo.proj.focal;
        const rnd = seeded();
        const base = new Float32Array(MAX_FLAKES * 3);
        const rr = new Float32Array(MAX_FLAKES);
        for (let i = 0; i < MAX_FLAKES; i++) {
            const z = 1.3 + Math.pow(rnd(), 0.8) * 26;
            base.set([rnd() * 2.4 - 1.2, rnd() * 2.4 - 1.2, z], i * 3);
            rr[i] = rnd();
        }
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.BufferAttribute(base, 3));
        bg.setAttribute('aRnd', new THREE.BufferAttribute(rr, 1));
        bg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
        const mat = new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            uniforms: { uTime: { value: 0 }, uPx: { value: 1 } },
            vertexShader: /* glsl */ `
        attribute float aRnd;
        uniform float uTime, uPx;
        varying float vA;
        void main() {
          float z = position.z;
          float r = aRnd;
          float fall = uTime * (0.55 + r * 0.45) / (z * ${HALF_H.toFixed(4)});
          float ny = mod(position.y + 1.2 - fall, 2.4) - 1.2;
          float sway = sin(uTime * (0.5 + r * 0.6) + r * 40.0) * 0.35 / z;
          float nx = mod(position.x + sway + uTime * 0.012 + 1.2, 2.4) - 1.2;
          vec3 p = vec3(nx * ${HALF_W.toFixed(4)} * z, ny * ${HALF_H.toFixed(4)} * z, -z);
          vA = 0.6 + 0.3 * r;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          // Flockenradius 1.5–2.4 px wie die 2D-Kachel, nah etwas größer
          gl_PointSize = clamp((1.5 + r * 0.9) * 2.0 * uPx * (4.0 / z) , 1.6, 9.0 * uPx);
        }`,
            fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.25, d) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(242.0 / 255.0, 251.0 / 255.0, 1.0, a);
        }`,
        });
        const p = new THREE.Points(bg, mat);
        p.frustumCulled = false;
        p.renderOrder = 20;
        return p;
    }, [geo]);
    useFrame(({ clock }) => {
        const u = pts.material.uniforms;
        u.uTime.value = clock.getElapsedTime();
        u.uPx.value = pxScale.value;
        pts.visible = level.value > 0.01;
        pts.geometry.setDrawRange(0, Math.round(MAX_FLAKES * Math.min(1, level.value)));
    });
    return _jsx("primitive", { object: pts });
}
