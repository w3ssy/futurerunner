import { jsx as _jsx } from "react/jsx-runtime";
import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
/**
 * Anlässe in der Szene: Lichterketten (Weihnachtsmarkt), Feuerwerk mit Spiegelung im
 * Rhein (Silvester, Kölner Lichter) und Konfetti (Karneval). Alles sitzt in der Tiefe
 * der Szene – Feuerwerk steigt hinter der Skyline auf und wird von Gebäuden verdeckt.
 */
function screenBlend(mat) {
    mat.blending = THREE.CustomBlending;
    mat.blendEquation = THREE.AddEquation;
    mat.blendSrc = THREE.OneMinusDstColorFactor;
    mat.blendDst = THREE.OneFactor;
    mat.transparent = true;
    mat.depthWrite = false;
    return mat;
}
function dispAt({ disp, proj }, x, y, r = 2) {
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
/** Bildpunkt und Tiefe z (Szeneneinheiten) → Szenenkoordinaten. */
function toScene(geo, x, y, z, out, i) {
    const { width, height, focal } = geo.proj;
    out[i] = ((x - width / 2) / focal) * z;
    out[i + 1] = (-(y - height / 2) / focal) * z;
    out[i + 2] = -z;
}
function zOf(geo, d) {
    const { near, far } = geo.proj;
    return 1 / (d * (1 / near - 1 / far) + 1 / far);
}
// ── Lichterketten ─────────────────────────────────────────────────────────────
export function Garlands({ geo, level, glow, pxScale }) {
    const pts = useMemo(() => {
        const lines = geo.pack.events?.garlands ?? [];
        const pos = [];
        const info = [];
        const tmp = new Float32Array(3);
        for (const { points, sag, spacing, layer } of lines) {
            for (let s = 0; s < points.length - 1; s++) {
                const [x0, y0] = points[s];
                const [x1, y1] = points[s + 1];
                const len = Math.hypot(x1 - x0, y1 - y0);
                const n = Math.max(2, Math.round(len / spacing));
                for (let k = 0; k < n; k++) {
                    const t = k / n;
                    const x = x0 + (x1 - x0) * t;
                    const y = y0 + (y1 - y0) * t + sag * 4 * t * (1 - t);
                    // Tiefe der Aufhängung (Kante/Pfosten auf der Linie und knapp darüber), nicht
                    // die des Hintergrunds unter dem Durchhang – sonst bliebe die Kette stehen
                    const ax = x0 + (x1 - x0) * t, ay = y0 + (y1 - y0) * t;
                    let d = 0;
                    if (layer !== undefined && geo.layerDisp)
                        d = geo.layerDisp(layer, ax, ay);
                    else
                        for (let dy = -24; dy <= 4; dy += 2)
                            d = Math.max(d, dispAt(geo, ax, ay + dy, 3));
                    toScene(geo, x, y, zOf(geo, d) * 0.985, tmp, 0);
                    pos.push(tmp[0], tmp[1], tmp[2]);
                    info.push(Math.random(), Math.random());
                }
            }
        }
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        bg.setAttribute('aRnd', new THREE.Float32BufferAttribute(info, 2));
        const mat = screenBlend(new THREE.ShaderMaterial({
            uniforms: { uTime: { value: 0 }, uLevel: { value: 0 }, uGlow: { value: 1 }, uPx: { value: 1 } },
            vertexShader: /* glsl */ `
          attribute vec2 aRnd;
          uniform float uPx;
          varying vec2 vRnd;
          void main() {
            vRnd = aRnd;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = 13.0 * uPx;
          }`,
            fragmentShader: /* glsl */ `
          uniform float uTime, uLevel, uGlow;
          varying vec2 vRnd;
          void main() {
            float d = length(gl_PointCoord - 0.5) * 13.0;
            // warmweiße Birnchen, einzelne funkeln
            float tw = 0.75 + 0.25 * sin(uTime * (1.5 + vRnd.x * 3.0) + vRnd.y * 40.0);
            if (vRnd.x > 0.92) tw = 0.4 + 0.6 * step(0.5, fract(uTime * 0.9 + vRnd.y));
            vec3 c = mix(vec3(1.0, 0.78, 0.45), vec3(1.0, 0.92, 0.75), vRnd.y);
            float a = (exp(-d * d / 2.2) + exp(-d * d / 16.0) * 0.35 * uGlow) * tw * uLevel;
            if (a < 0.004) discard;
            gl_FragColor = vec4(c * a, a);
          }`,
        }));
        // Ketten hängen an der vordersten Kante – nichts liegt davor, Tiefentest würde sie nur anschneiden
        mat.depthTest = false;
        const p = new THREE.Points(bg, mat);
        p.frustumCulled = false;
        p.renderOrder = 19;
        return p;
    }, [geo]);
    useFrame(({ clock }) => {
        const u = pts.material.uniforms;
        u.uTime.value = clock.getElapsedTime();
        u.uLevel.value = level.value;
        u.uGlow.value = glow.value;
        u.uPx.value = pxScale.value;
        pts.visible = level.value > 0.01;
    });
    return _jsx("primitive", { object: pts });
}
// ── Feuerwerk ─────────────────────────────────────────────────────────────────
const MAX_P = 2600;
const PALETTES = [
    [[1, 0.78, 0.35], [1, 0.95, 0.7]], // Gold
    [[1, 0.25, 0.2], [1, 0.6, 0.4]], // Rot
    [[0.35, 1, 0.5], [0.8, 1, 0.6]], // Grün
    [[0.4, 0.6, 1], [0.8, 0.9, 1]], // Blau
    [[0.85, 0.4, 1], [1, 0.7, 1]], // Violett
    [[1, 1, 1], [0.8, 0.9, 1]], // Silber
];
export function Fireworks({ geo, rate, flash, pxScale, }) {
    const state = useMemo(() => {
        const pos = new Float32Array(MAX_P * 2 * 3);
        const col = new Float32Array(MAX_P * 2 * 4);
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        bg.setAttribute('aCol', new THREE.BufferAttribute(col, 4));
        bg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
        const mat = screenBlend(new THREE.ShaderMaterial({
            uniforms: { uPx: { value: 1 } },
            vertexShader: /* glsl */ `
          attribute vec4 aCol;
          uniform float uPx;
          varying vec4 vCol;
          void main() {
            vCol = aCol;
            gl_Position = aCol.a <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = 12.0 * uPx;
          }`,
            fragmentShader: /* glsl */ `
          varying vec4 vCol;
          void main() {
            float d = length(gl_PointCoord - 0.5) * 12.0;
            float core = exp(-d * d / 2.2);
            float halo = exp(-d * d / 14.0);
            // heller Kern fast weiß, Schein in der Farbe der Rakete
            vec3 c = mix(vCol.rgb, vec3(1.0), core * 0.35) * (core * 1.6 + halo * 0.7);
            float a = min(1.0, (core * 1.6 + halo * 0.7)) * vCol.a;
            c *= vCol.a;
            if (a < 0.004) discard;
            gl_FragColor = vec4(min(c, vec3(1.0)), a);
          }`,
        }));
        const p = new THREE.Points(bg, mat);
        p.frustumCulled = false;
        p.renderOrder = 17;
        return { p, pos, col, bg, list: [], debt: 0 };
    }, []);
    useFrame((_s, delta) => {
        const s = state;
        const dt = Math.min(delta, 0.1);
        const { width, height } = geo.proj;
        const water = geo.pack.water;
        const waterTop = water ? water.top : height;
        const area = geo.pack.events?.fireworks ?? { x0: width * 0.2, x1: width * 0.9, y0: height * 0.08, y1: height * 0.35, launchY: height * 0.6 };
        // Raketen starten
        s.debt += rate.value * dt;
        while (s.debt >= 1 && s.list.length < MAX_P - 220) {
            s.debt -= 1;
            const x = area.x0 + Math.random() * (area.x1 - area.x0);
            const top = area.y0 + Math.random() * (area.y1 - area.y0);
            const t = 1.1 + Math.random() * 0.5;
            s.list.push({
                x: x + (Math.random() - 0.5) * 40,
                y: area.launchY,
                vx: (Math.random() - 0.5) * 12,
                vy: -(area.launchY - top) / t - 30 * t * 0.5,
                z: 200 + Math.random() * 80,
                age: 0,
                life: t,
                r: 1,
                g: 0.8,
                b: 0.5,
                size: 1,
                rocket: true,
                burst: { pal: Math.floor(Math.random() * PALETTES.length), n: 110 + Math.floor(Math.random() * 80), speed: 130 + Math.random() * 90 },
            });
        }
        // Simulation
        const next = [];
        for (const p of s.list) {
            p.age += dt;
            if (p.age >= p.life) {
                if (p.rocket && p.burst) {
                    const pal = PALETTES[p.burst.pal];
                    for (let i = 0; i < p.burst.n; i++) {
                        const a = Math.random() * Math.PI * 2;
                        const sp = p.burst.speed * (0.6 + Math.random() * 0.4);
                        const c = pal[Math.random() < 0.7 ? 0 : 1];
                        next.push({ x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, z: p.z, age: 0, life: 1.4 + Math.random() * 1.1, r: c[0], g: c[1], b: c[2], size: 1, rocket: false });
                    }
                    flash((p.x / width) * 100, (p.y / height) * 100, 0.35);
                }
                continue;
            }
            if (p.rocket) {
                p.vy += 30 * dt;
            }
            else {
                p.vx *= 1 - 0.75 * dt;
                p.vy = p.vy * (1 - 0.75 * dt) + 34 * dt;
            }
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            next.push(p);
        }
        s.list = next.slice(-MAX_P);
        // Puffer füllen: Funke + Spiegelung im Wasser
        let n = 0;
        for (const p of s.list) {
            const k = p.age / p.life;
            const fade = p.rocket ? 0.8 : Math.pow(1 - k, 1.6) * (k > 0.7 ? 0.6 + 0.4 * Math.sin(p.age * 40 + p.x) : 1);
            toScene(geo, p.x, p.y, p.z, s.pos, n * 3);
            s.col.set([p.r, p.g, p.b, fade], n * 4);
            n++;
            // Spiegelung: gestaucht ins Wasserband, mit Wellen versetzt, in Wassertiefe (Geländer verdeckt)
            if (water && p.y < waterTop) {
                const ry = waterTop + (waterTop - p.y) * 0.22;
                const rx = p.x + Math.sin(ry * 0.45 + p.age * 3) * 3;
                const d = dispAt(geo, rx, ry, 0);
                toScene(geo, rx, ry, zOf(geo, d) * 0.99, s.pos, n * 3);
                s.col.set([p.r, p.g, p.b, fade * 0.35], n * 4);
                n++;
            }
        }
        s.bg.setDrawRange(0, n);
        s.bg.getAttribute('position').needsUpdate = true;
        s.bg.getAttribute('aCol').needsUpdate = true;
        s.p.visible = n > 0;
        s.p.material.uniforms.uPx.value = pxScale.value;
    });
    return _jsx("primitive", { object: state.p });
}
// ── Konfetti ──────────────────────────────────────────────────────────────────
const MAX_CONFETTI = 1400;
export function Confetti({ geo, level, pxScale }) {
    const pts = useMemo(() => {
        const halfW = geo.proj.width / 2 / geo.proj.focal;
        const halfH = geo.proj.height / 2 / geo.proj.focal;
        let seed = 1111;
        const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
        const pos = new Float32Array(MAX_CONFETTI * 3);
        const info = new Float32Array(MAX_CONFETTI * 4);
        // Kölner Farben: viel Rot und Weiß, dazu bunte Schnipsel
        const colors = [[0.9, 0.12, 0.15], [0.97, 0.97, 0.97], [0.9, 0.12, 0.15], [0.97, 0.97, 0.97], [1, 0.8, 0.1], [0.15, 0.55, 1], [0.2, 0.8, 0.35]];
        for (let i = 0; i < MAX_CONFETTI; i++) {
            pos.set([rnd() * 2.4 - 1.2, rnd() * 2.4 - 1.2, 1.4 + Math.pow(rnd(), 0.9) * 18], i * 3);
            const c = colors[Math.floor(rnd() * colors.length)];
            info.set([c[0], c[1], c[2], rnd()], i * 4);
        }
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        bg.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
        bg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
        const mat = new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            uniforms: { uTime: { value: 0 }, uPx: { value: 1 } },
            vertexShader: /* glsl */ `
        attribute vec4 aInfo;
        uniform float uTime, uPx;
        varying vec4 vInfo;
        varying float vSpin;
        void main() {
          vInfo = aInfo;
          float z = position.z, r = aInfo.a;
          float fall = uTime * (0.35 + r * 0.35) / (z * ${halfH.toFixed(4)});
          float ny = mod(position.y + 1.2 - fall, 2.4) - 1.2;
          float nx = mod(position.x + sin(uTime * (0.8 + r) + r * 30.0) * 0.5 / z + 1.2, 2.4) - 1.2;
          vSpin = uTime * (2.0 + r * 4.0) + r * 20.0;
          vec3 p = vec3(nx * ${halfW.toFixed(4)} * z, ny * ${halfH.toFixed(4)} * z, -z);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(26.0 / z, 2.0, 12.0) * uPx;
        }`,
            fragmentShader: /* glsl */ `
        varying vec4 vInfo;
        varying float vSpin;
        void main() {
          // rechteckiger Schnipsel, der sich dreht und kippt
          vec2 q = gl_PointCoord - 0.5;
          float c = cos(vSpin), s = sin(vSpin);
          q = mat2(c, -s, s, c) * q;
          float tilt = abs(sin(vSpin * 1.7)) * 0.32 + 0.06;
          if (abs(q.x) > 0.4 || abs(q.y) > tilt) discard;
          float shade = 0.7 + 0.3 * sin(vSpin * 1.7);
          gl_FragColor = vec4(vInfo.rgb * shade, 0.92);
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
        pts.geometry.setDrawRange(0, Math.round(MAX_CONFETTI * Math.min(1, level.value)));
    });
    return _jsx("primitive", { object: pts });
}
