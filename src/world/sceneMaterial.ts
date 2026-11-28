import * as THREE from 'three';
import type { ScenePack } from './pack';
import type { LayersResult } from './layers.worker';

/**
 * Das Gemälde als geschichtete 3D-Szene (Layered Depth Image): Jede Tiefenebene ist eine
 * glatte Fläche im Raum, an ihren Kanten pixelgenau maskiert. Was eine Ebene hinter näheren
 * Objekten verbirgt, ist mit ihren eigenen Farben gefüllt (layers.worker.ts). So entstehen
 * bei Kamerabewegung keine gedehnten Dreiecke und keine Schlieren.
 *
 * Aus der Ruheposition der Kamera ergibt sich exakt das Originalbild. Farben bleiben im
 * sRGB-Raum (keine Umrechnung), damit Bild und Effekte wie die 2D-Szene (CSS) aussehen.
 */

/** Höchstzahl der Tiefenebenen. */
export const MAX_LAYERS = 8;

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

export interface SceneUniforms {
  [key: string]: THREE.IUniform;
  uTexA: THREE.IUniform<THREE.Texture | null>;
  uTexB: THREE.IUniform<THREE.Texture | null>;
  uFillA: THREE.IUniform<THREE.Texture | null>;
  uFillB: THREE.IUniform<THREE.Texture | null>;
  uMix: THREE.IUniform<number>;
  uMask: THREE.IUniform<THREE.Texture>;
  uLayerDepth: THREE.IUniform<THREE.Texture>;
  uWater: THREE.IUniform<THREE.Texture>;
  uWaterSpan: THREE.IUniform<THREE.Vector2>;
  uWaterTime: THREE.IUniform<number>;
  uNeon: THREE.IUniform<number>;
  uFlicker: THREE.IUniform<number>;
  uNeonRect: THREE.IUniform<THREE.Vector4>;
  uNeonGlow: THREE.IUniform<THREE.Vector4>;
  uFlash: THREE.IUniform<number>;
  uFlashSpot: THREE.IUniform<THREE.Vector4>;
  /** Texel pro Bildschirmpixel in Ruhe (Fläche) – Maß für gedehnte Dreiecke. */
  uRestArea: THREE.IUniform<number>;
  /** Anzahl der Tiefenebenen. */
  uCount: THREE.IUniform<number>;
}

function arrayTexture(
  data: Uint8Array | Float32Array,
  w: number,
  h: number,
  depth: number,
  format: THREE.PixelFormat,
  type: THREE.TextureDataType,
  linear: boolean,
): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(data, w, h, depth);
  t.format = format;
  t.type = type;
  t.minFilter = t.magFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.NoColorSpace;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** Füllfarben einer Szene (aus layers.worker fill) als Textur-Array. */
export function fillTexture(data: Uint8Array, layers: LayersResult): THREE.DataArrayTexture {
  return arrayTexture(data, layers.hw, layers.hh, layers.count, THREE.RGBAFormat, THREE.UnsignedByteType, true);
}

/** Wasserfläche als Maske (weiß = Wasser). */
function waterTexture(pack: ScenePack): { tex: THREE.Texture; span: THREE.Vector2 } {
  const c = document.createElement('canvas');
  c.width = Math.ceil(pack.width / 2);
  c.height = Math.ceil(pack.height / 2);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, c.width, c.height);
  let top = 0, bottom = 1;
  if (pack.water?.length) {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    pack.water.forEach(([x, y], i) => (i ? ctx.lineTo(x / 2, y / 2) : ctx.moveTo(x / 2, y / 2)));
    ctx.closePath();
    ctx.fill();
    top = Math.min(...pack.water.map((p) => p[1]));
    bottom = Math.max(...pack.water.map((p) => p[1]));
  }
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  return { tex, span: new THREE.Vector2(top, bottom) };
}

export function createSceneUniforms(pack: ScenePack, layers: LayersResult): SceneUniforms {
  const water = waterTexture(pack);
  const neon = pack.neon;
  return {
    uTexA: { value: null },
    uTexB: { value: null },
    uFillA: { value: null },
    uFillB: { value: null },
    uMix: { value: 0 },
    uMask: { value: arrayTexture(layers.masks, layers.w, layers.h, layers.count, THREE.RGFormat, THREE.UnsignedByteType, true) },
    uLayerDepth: { value: arrayTexture(layers.depth, layers.hw, layers.hh, layers.count, THREE.RedFormat, THREE.FloatType, false) },
    uWater: { value: water.tex },
    uWaterSpan: { value: water.span },
    uWaterTime: { value: 0 },
    uNeon: { value: neon ? 1 : 0 },
    uFlicker: { value: 0 },
    uNeonRect: { value: new THREE.Vector4(...(neon?.rect ?? [0, 0, 0, 0])) },
    uNeonGlow: { value: new THREE.Vector4(...(neon?.glow ?? [0, 0, 1, 1])) },
    uFlash: { value: 0 },
    uFlashSpot: { value: new THREE.Vector4(70, 12, 18, 18) },
    uRestArea: { value: 1 },
    uCount: { value: layers.count },
  };
}

function shaders(p: Projection) {
  const common = /* glsl */ `
    #define IMG vec2(${p.width.toFixed(1)}, ${p.height.toFixed(1)})
    #define NEAR ${p.near.toFixed(5)}
    #define FAR ${p.far.toFixed(5)}
    #define FOCAL ${p.focal.toFixed(5)}
    precision highp sampler2DArray;
    uniform sampler2DArray uLayerDepth;
    uniform float uLayer;
    vec3 rayPoint(vec2 uv, float d) {
      float z = 1.0 / (d * (1.0 / NEAR - 1.0 / FAR) + 1.0 / FAR);
      vec2 px = uv * IMG - IMG * 0.5;
      return vec3(px.x / FOCAL * z, -px.y / FOCAL * z, -z);
    }
  `;

  const vertex = /* glsl */ `
    ${common}
    varying vec2 vUv;
    void main() {
      vUv = position.xy;
      float d = texture(uLayerDepth, vec3(clamp(vUv, 0.0, 1.0), uLayer)).r;
      gl_Position = projectionMatrix * viewMatrix * vec4(rayPoint(vUv, d), 1.0);
    }
  `;

  const fragment = /* glsl */ `
    ${common}
    uniform sampler2D uTexA, uTexB, uWater;
    uniform sampler2DArray uFillA, uFillB, uMask;
    uniform float uMix, uWaterTime, uNeon, uFlicker, uFlash, uRestArea, uCount;
    uniform vec2 uWaterSpan;
    uniform vec4 uNeonRect, uNeonGlow, uFlashSpot;
    varying vec2 vUv;

    /** Anteil des Pixels, der genau dieser Ebene gehört (volle Auflösung, geglättet). */
    float ownership(vec2 uv) {
      float here = uLayer < 0.5 ? 1.0 : texture(uMask, vec3(uv, uLayer)).r;
      float nearer = uLayer + 1.0 < uCount ? texture(uMask, vec3(uv, uLayer + 1.0)).r : 0.0;
      return clamp(here - nearer, 0.0, 1.0);
    }

    vec3 sceneColor(vec2 uv) {
      vec3 layer = vec3(uv, uLayer);
      vec3 img = texture(uTexA, uv).rgb;
      vec3 fill = texture(uFillA, layer).rgb;
      if (uMix > 0.0) {
        img = mix(img, texture(uTexB, uv).rgb, uMix);
        fill = mix(fill, texture(uFillB, layer).rgb, uMix);
      }
      // eigene Pixel: Originalbild; was nähere Objekte verdecken: Füllung aus der Ebene selbst
      return mix(fill, img, ownership(uv));
    }

    // Wasser: Streifen von 2 px verschieben sich (Wellen, Dünung) – wie sceneFx.ts
    vec2 water(vec2 px) {
      if (texture(uWater, px / IMG).r < 0.5) return px;
      float y = floor(px.y / 2.0) * 2.0;
      float depth = clamp((y - uWaterSpan.x) / (uWaterSpan.y - uWaterSpan.x), 0.0, 1.0);
      float tw = uWaterTime;
      float ripple = sin(y * 0.45 - tw * 1.7 + sin(y * 0.06 + tw * 0.45) * 2.2) * (0.5 + depth * 2.4);
      float swell = sin(y * 0.07 - tw * 0.55) * (0.8 + depth * 2.2);
      float dy = sin(tw * 0.4 + y * 0.025) * (0.4 + depth * 0.9);
      return vec2(px.x - (ripple + swell), px.y + dy);
    }

    vec3 screenBlend(vec3 base, vec3 src) { return 1.0 - (1.0 - base) * (1.0 - src); }

    // Neonschild: Schein (screen) und Röhrenaussetzer (multiply) – wie .fx-neon
    vec3 neon(vec3 col, vec2 px) {
      if (uNeon <= 0.0) return col;
      float r = length((px - uNeonGlow.xy) / uNeonGlow.zw);
      if (r < 0.75) {
        vec4 c = r < 0.55
          ? mix(vec4(1.0, 0.588, 0.157, 0.42), vec4(1.0, 0.47, 0.078, 0.12), r / 0.55)
          : mix(vec4(1.0, 0.47, 0.078, 0.12), vec4(1.0, 0.47, 0.078, 0.0), (r - 0.55) / 0.2);
        col = screenBlend(col, c.rgb * c.a * uNeon);
      }
      vec2 q = px - uNeonRect.xy;
      if (uFlicker > 0.0 && q.x > 0.0 && q.y > 0.0 && q.x < uNeonRect.z && q.y < uNeonRect.w) {
        col *= mix(vec3(1.0), vec3(14.0, 8.0, 3.0) / 255.0, 0.78 * uFlicker);
      }
      return col;
    }

    // Wetterleuchten: color-dodge + Weißschleier – wie .fx-lightning
    vec3 flash(vec3 col, vec2 uv) {
      if (uFlash <= 0.0) return col;
      vec2 pc = uv * 100.0;
      float r1 = length((pc - uFlashSpot.xy) / uFlashSpot.zw);
      float a1 = r1 < 0.45 ? mix(1.0, 0.55, r1 / 0.45) : max(0.0, mix(0.55, 0.0, (r1 - 0.45) / 0.55));
      float r2 = length((pc - vec2(62.0, 10.0)) / vec2(45.0, 32.0));
      float a2 = max(0.0, 1.0 - r2) * 0.18;
      float m = (1.0 - (1.0 - a1) * (1.0 - a2)) * uFlash;
      vec3 dodge = min(vec3(1.0), col / max(vec3(1e-3), 1.0 - vec3(175.0, 148.0, 178.0) / 255.0));
      col = mix(col, dodge, m);
      return mix(col, screenBlend(col, vec3(235.0, 238.0, 255.0) / 255.0), 0.32 * m);
    }

    void main() {
      vec2 uv = clamp(vUv, 0.0, 1.0);
      // R: Sichtbarkeit der Ebene (pixelgenaue Kante), G: muss überhaupt gezeichnet werden
      vec2 mk = texture(uMask, vec3(uv, uLayer)).rg;
      if (mk.g < 0.01) discard;
      float m = uLayer < 0.5 ? 1.0 : mk.r;
      if (m < 0.01) discard;
      // Sicherheitsnetz: falls eine Ebene doch einen Tiefensprung enthält, keine gedehnten Dreiecke
      // (nicht in der hintersten Ebene – dahinter gäbe es nichts)
      vec2 du = dFdx(vUv * IMG), dv = dFdy(vUv * IMG);
      if (uLayer > 0.5 && abs(du.x * dv.y - du.y * dv.x) < uRestArea * 0.35) discard;

      vec2 px = water(uv * IMG);
      vec3 col = sceneColor(px / IMG);
      col = neon(col, px);
      col = flash(col, uv);
      gl_FragColor = vec4(col, m);
    }
  `;
  return { vertex, fragment };
}

/** Material einer Tiefenebene (0 = fernste). Alle Ebenen teilen sich die Uniforms. */
export function createLayerMaterial(p: Projection, uniforms: SceneUniforms, layer: number): THREE.ShaderMaterial {
  const { vertex, fragment } = shaders(p);
  return new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uLayer: { value: layer } },
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: layer > 0,
    depthTest: true,
    depthWrite: true,
  });
}

/** Szenenbild als Textur: sRGB-Werte unverändert, mit Mipmaps für saubere Verkleinerung. */
export function sceneTexture(img: HTMLImageElement): THREE.Texture {
  const t = new THREE.Texture(img);
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Disparität (16 Bit aus R/G) als Float-Array in Bildgröße. */
export function readDisparity(img: HTMLImageElement, w: number, h: number): Float32Array {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = (px[i * 4] * 256 + px[i * 4 + 1]) / 65535;
  return out;
}
