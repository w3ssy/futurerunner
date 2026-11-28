import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
/**
 * Echte Flugzeuge über Köln (OpenSky, server/flights.ts) am Himmel der Szene.
 * Jede Position wird aus Kurs, Tempo und Steigrate bis jetzt weitergerechnet, in die
 * Blickrichtung der Bildkamera (pack.geo) projiziert und weit hinten in die Szene gelegt –
 * Hochhäuser und Brücke verdecken die Flieger so wie echte Gebäude.
 * Nachts blinken Positions- und Blitzlichter, tagsüber zeigt sich eine kleine Silhouette,
 * bei klarem Himmel und Reiseflughöhe auch ein Kondensstreifen.
 */
const MAX = 48;
/** Kondensstreifen: so viele weiche Punkte je Flieger, über so viele Sekunden zurück. */
const TRAIL_PUFFS = 56;
const TRAIL_SECONDS = 70;
const MAX_TRAILS = 12;
/** Weiter als so viele Sekunden wird nicht vorausgerechnet (Daten zu alt → ausblenden). */
const MAX_AGE_S = 420;
const R_EARTH = 6_371_000;
const M_LAT = 111_132;
function hash(id) {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++)
        h = Math.imul(h ^ id.charCodeAt(i), 16777619);
    return ((h >>> 0) % 1000) / 1000;
}
/** Bildposition (px), Tiefe in der Szene und Bildgröße eines Punkts in Luftlinie zur Kamera. */
function project(geo, lat, lon, alt, out) {
    const g = geo.pack.geo;
    const { width, height, focal, far } = geo.proj;
    const dN = (lat - g.lat) * M_LAT;
    const dE = (lon - g.lon) * 111_320 * Math.cos((g.lat * Math.PI) / 180);
    const h = (g.heading * Math.PI) / 180;
    const forward = dE * Math.sin(h) + dN * Math.cos(h);
    const right = dE * Math.cos(h) - dN * Math.sin(h);
    const ground = forward * forward + right * right;
    // Erdkrümmung (mit üblicher Refraktion) lässt ferne Flieger tiefer stehen
    const up = alt - g.altM - (ground / (2 * R_EARTH)) * 0.87;
    out.forward = forward;
    if (forward < 600)
        return false;
    out.x = width / 2 + (focal * right) / forward;
    // echten Höhenwinkel weich ins sichtbare Himmelsband legen
    let el = Math.atan2(up, forward);
    if (g.skyBand) {
        const [lo, hi] = g.skyBand.map((v) => (v * Math.PI) / 180);
        el = lo + (hi - lo) * (1 - Math.exp(-Math.max(0, el) / 0.21));
    }
    out.y = g.horizonY - focal * Math.tan(el);
    // hinter der Skyline, vor dem Himmel
    out.z = Math.min(far * 0.92, Math.max(190, forward / 45));
    out.size = Math.min(14, Math.max(2.4, (focal * 36) / forward));
    return out.x > -250 && out.x < width + 250 && out.y > -250 && out.y < height;
}
/** Position nach dt Sekunden entlang Kurs und Steigrate. */
function advance(f, dt) {
    const d = f.speedMs * dt;
    const tr = (f.trackDeg * Math.PI) / 180;
    const lat = f.lat + (Math.cos(tr) * d) / M_LAT;
    const lon = f.lon + (Math.sin(tr) * d) / (111_320 * Math.cos((f.lat * Math.PI) / 180));
    const alt = Math.max(0, f.altM + f.verticalMs * dt);
    return { lat, lon, alt };
}
export function Flights({ geo, input, pxScale, night, contrails, }) {
    const state = useMemo(() => {
        const pos = new Float32Array(MAX * 3);
        const attr = new Float32Array(MAX * 3); // Größe (px), Phase, Sichtbarkeit
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        bg.setAttribute('aInfo', new THREE.BufferAttribute(attr, 3));
        bg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
        const vertex = /* glsl */ `
      attribute vec3 aInfo;
      uniform float uPx;
      varying vec3 vInfo;
      void main() {
        vInfo = aInfo;
        gl_Position = aInfo.z <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = (aInfo.x * 3.0 + 10.0) * uPx;
      }`;
        // Lichter: weißer Doppelblitz, rotes Kollisionslicht, gedämpfte Positionslichter
        const lights = new THREE.Points(bg, new THREE.ShaderMaterial({
            uniforms: { uPx: { value: 1 }, uTime: { value: 0 }, uNight: { value: 1 } },
            vertexShader: vertex,
            fragmentShader: /* glsl */ `
          uniform float uTime, uNight;
          varying vec3 vInfo;
          float glow(float d, float r) { return exp(-d * d / (r * r)); }
          void main() {
            vec2 q = (gl_PointCoord - 0.5) * (vInfo.x * 3.0 + 10.0);
            float d = length(q);
            float t = uTime + vInfo.y * 7.0;
            float s = mod(t, 1.3);
            float strobe = (s < 0.05 || (s > 0.16 && s < 0.21)) ? 1.0 : 0.0;
            float beacon = pow(max(0.0, sin(mod(t + 0.4, 1.05) / 1.05 * 3.14159)), 6.0);
            // rotes und grünes Positionslicht seitlich, je nach Größe getrennt
            float off = max(0.6, vInfo.x * 0.45);
            float nav = glow(length(q - vec2(-off, 0.0)), 1.1) + glow(length(q - vec2(off, 0.0)), 1.1);
            vec3 col = vec3(1.0) * strobe * (glow(d, 1.4 + vInfo.x * 0.2) * 1.3 + glow(d, 4.0) * 0.25)
                     + vec3(1.0, 0.18, 0.12) * beacon * (glow(d, 1.5) + glow(d, 3.5) * 0.3)
                     + mix(vec3(1.0, 0.25, 0.2), vec3(0.3, 1.0, 0.45), step(0.0, q.x)) * nav * 0.6 * uNight
                     + vec3(1.0, 0.95, 0.85) * glow(d, 1.0) * 0.55 * uNight;
            col *= vInfo.z * mix(0.55, 1.0, uNight);
            float a = max(col.r, max(col.g, col.b));
            if (a < 0.004) discard;
            gl_FragColor = vec4(col, a);
          }`,
        }));
        screen(lights.material);
        // Tagsüber: kleine dunkle Silhouette
        const body = new THREE.Points(bg, new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            uniforms: { uPx: { value: 1 }, uDay: { value: 0 } },
            vertexShader: vertex,
            fragmentShader: /* glsl */ `
          uniform float uDay;
          varying vec3 vInfo;
          void main() {
            vec2 q = (gl_PointCoord - 0.5) * (vInfo.x * 3.0 + 10.0);
            // Rumpf und Flügel als flaches Kreuz
            float fus = smoothstep(0.9, 0.3, abs(q.y)) * smoothstep(vInfo.x * 0.5 + 0.6, vInfo.x * 0.5, abs(q.x));
            float wing = smoothstep(0.8, 0.2, abs(q.x)) * smoothstep(vInfo.x * 0.45 + 0.6, vInfo.x * 0.45, abs(q.y));
            float a = max(fus, wing * 0.8) * 0.55 * uDay * vInfo.z;
            if (a < 0.01) discard;
            gl_FragColor = vec4(0.16, 0.18, 0.22, a);
          }`,
        }));
        // Kondensstreifen: weiche Punkte entlang der zurückgelegten Bahn – hinten breiter und blasser
        const trailPos = new Float32Array(MAX_TRAILS * TRAIL_PUFFS * 3);
        const trailA = new Float32Array(MAX_TRAILS * TRAIL_PUFFS * 2); // Alpha, Größe (px)
        const tg = new THREE.BufferGeometry();
        tg.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
        tg.setAttribute('aPuff', new THREE.BufferAttribute(trailA, 2));
        tg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
        const trails = new THREE.Points(tg, new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            uniforms: { uPx: { value: 1 } },
            vertexShader: /* glsl */ `
          attribute vec2 aPuff;
          uniform float uPx;
          varying float vA;
          void main() {
            vA = aPuff.x;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aPuff.y * uPx;
          }`,
            fragmentShader: /* glsl */ `
          varying float vA;
          void main() {
            float d = length(gl_PointCoord - 0.5) * 2.0;
            float a = vA * exp(-d * d * 2.5);
            if (a < 0.003) discard;
            gl_FragColor = vec4(0.97, 0.97, 1.0, a);
          }`,
        }));
        for (const o of [lights, body, trails]) {
            o.frustumCulled = false;
            o.renderOrder = 18;
        }
        return { pos, attr, bg, lights, body, trails, trailPos, trailA, tg, seen: new Map() };
    }, []);
    const tmp = useMemo(() => ({ x: 0, y: 0, z: 0, size: 0, forward: 0 }), []);
    const tmp2 = useMemo(() => ({ x: 0, y: 0, z: 0, size: 0, forward: 0 }), []);
    useFrame(({ clock }) => {
        const s = state;
        const data = input.value;
        const { width, height, focal } = geo.proj;
        const now = Date.now();
        let n = 0;
        let trails = 0;
        if (data && geo.pack.geo) {
            for (const f of data.flights) {
                if (n >= MAX)
                    break;
                const age = (now - Date.parse(f.at)) / 1000;
                if (!(age >= -5 && age < MAX_AGE_S))
                    continue;
                const p = advance(f, Math.max(0, age));
                if (!project(geo, p.lat, p.lon, p.alt, tmp))
                    continue;
                const toScene = (o, out, i) => {
                    out[i] = ((o.x - width / 2) / focal) * o.z;
                    out[i + 1] = (-(o.y - height / 2) / focal) * o.z;
                    out[i + 2] = -o.z;
                };
                toScene(tmp, s.pos, n * 3);
                // weich einblenden (neu entdeckt) und ausblenden (Daten zu alt)
                const first = s.seen.get(f.id) ?? now;
                s.seen.set(f.id, first);
                const vis = Math.min(1, (now - first) / 2500) * Math.min(1, (MAX_AGE_S - age) / 60);
                s.attr[n * 3] = tmp.size;
                s.attr[n * 3 + 1] = hash(f.id);
                s.attr[n * 3 + 2] = vis;
                if (contrails.value > 0.01 && p.alt > 7500 && f.speedMs > 120 && trails < MAX_TRAILS) {
                    // Streifen beginnt kurz hinter dem Flieger, wird nach hinten breiter und verweht
                    for (let k = 0; k < TRAIL_PUFFS; k++) {
                        const u = (k + 1) / TRAIL_PUFFS;
                        const back = advance(f, Math.max(0, age) - 2 - u * TRAIL_SECONDS);
                        const i = trails * TRAIL_PUFFS + k;
                        if (!project(geo, back.lat, back.lon, back.alt, tmp2)) {
                            s.trailA[i * 2] = 0;
                            continue;
                        }
                        toScene(tmp2, s.trailPos, i * 3);
                        s.trailA[i * 2] = 0.55 * vis * contrails.value * Math.pow(1 - u, 1.2) * Math.min(1, u * 8);
                        s.trailA[i * 2 + 1] = tmp2.size * (0.8 + u * 2.6) + 3;
                    }
                    trails++;
                }
                n++;
            }
        }
        for (let i = n; i < MAX; i++)
            s.attr[i * 3 + 2] = 0;
        s.bg.getAttribute('position').needsUpdate = true;
        s.bg.getAttribute('aInfo').needsUpdate = true;
        s.bg.setDrawRange(0, n);
        s.tg.getAttribute('position').needsUpdate = true;
        s.tg.getAttribute('aPuff').needsUpdate = true;
        s.tg.setDrawRange(0, trails * TRAIL_PUFFS);
        s.trails.material.uniforms.uPx.value = pxScale.value;
        s.trails.visible = trails > 0;
        const lu = s.lights.material.uniforms;
        lu.uPx.value = pxScale.value;
        lu.uTime.value = clock.getElapsedTime();
        lu.uNight.value = night.value;
        const bu = s.body.material.uniforms;
        bu.uPx.value = pxScale.value;
        bu.uDay.value = 1 - night.value;
        s.lights.visible = s.body.visible = n > 0;
    });
    return (_jsxs(_Fragment, { children: [_jsx("primitive", { object: state.trails }), _jsx("primitive", { object: state.body }), _jsx("primitive", { object: state.lights })] }));
}
/** Mischmodus „screen“ (wie die übrigen Lichter): Quelle vormultipliziert. */
function screen(mat) {
    mat.blending = THREE.CustomBlending;
    mat.blendEquation = THREE.AddEquation;
    mat.blendSrc = THREE.OneMinusDstColorFactor;
    mat.blendDst = THREE.OneFactor;
    mat.transparent = true;
    mat.depthWrite = false;
}
/** Nur Entwicklung: ein paar ausgedachte Flüge im Blickfeld (?flights=demo). */
export function demoFlights(geo) {
    const g = geo.pack.geo;
    if (!g)
        return [];
    const at = new Date().toISOString();
    const spots = [
        // Peilung relativ zur Blickrichtung, Entfernung km, Höhe m, Kurs relativ, Tempo
        [-12, 18, 10_600, 95, 230],
        [8, 9, 3_200, 210, 120],
        [20, 28, 11_300, 300, 240],
        [-22, 6, 1_400, 140, 85],
        [2, 40, 9_800, 20, 220],
    ];
    return spots.map(([b, km, alt, tr, v], i) => {
        const bearing = ((g.heading + b) * Math.PI) / 180;
        const lat = g.lat + (Math.cos(bearing) * km * 1000) / M_LAT;
        const lon = g.lon + (Math.sin(bearing) * km * 1000) / (111_320 * Math.cos((g.lat * Math.PI) / 180));
        return { id: `demo0${i}`, callsign: `DEMO${i}`, lat, lon, altM: alt, speedMs: v, trackDeg: (g.heading + tr) % 360, verticalMs: alt < 3000 ? -4 : 0, at };
    });
}
