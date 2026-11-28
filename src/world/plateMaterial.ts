import * as THREE from 'three';
import type { Projection } from './sceneMaterial';

/**
 * Material einer fertigen Bildebene (scripts/build-scene3d.py): Farbe (zwei Varianten zum
 * Überblenden), Alpha mit weicher Kante und Tiefenfläche. Hinter jeder Ebene liegt die
 * vollständig gemalte Ebene dahinter – es gibt nichts zu erraten oder zu füllen.
 *
 * Farben bleiben im sRGB-Raum (keine Umrechnung), wie die 2D-Szene.
 */

export interface PlateUniforms {
  [key: string]: THREE.IUniform;
  uColA: THREE.IUniform<THREE.Texture | null>;
  uColB: THREE.IUniform<THREE.Texture | null>;
  uMix: THREE.IUniform<number>;
  uAlpha: THREE.IUniform<THREE.Texture>;
  uDepth: THREE.IUniform<THREE.Texture>;
  /** Wasser (nur auf der Ebene mit dem Fluss): Oberkante/Unterkante in px, Zeit. */
  uWater: THREE.IUniform<THREE.Vector3>;
  uNeon: THREE.IUniform<number>;
  uFlicker: THREE.IUniform<number>;
  uNeonRect: THREE.IUniform<THREE.Vector4>;
  uNeonGlow: THREE.IUniform<THREE.Vector4>;
  uFlash: THREE.IUniform<number>;
  uFlashSpot: THREE.IUniform<THREE.Vector4>;
}

/** Gemeinsame Werte aller Ebenen (Zeit, Neon, Blitz) – je Ebene eigene Texturen. */
export interface PlateShared {
  water: THREE.Vector3;
  neon: { value: number };
  flicker: { value: number };
  flash: { value: number };
  flashSpot: THREE.Vector4;
}

export function createPlateMaterial(
  p: Projection,
  shared: PlateShared,
  textures: { alpha: THREE.Texture; depth: THREE.Texture },
  opts: { layer: number; water: boolean; neon: [number, number, number, number] | null; glow: [number, number, number, number] | null; sky: boolean },
): THREE.ShaderMaterial & { uniforms: PlateUniforms } {
  const uniforms: PlateUniforms = {
    uColA: { value: null },
    uColB: { value: null },
    uMix: { value: 0 },
    uAlpha: { value: textures.alpha },
    uDepth: { value: textures.depth },
    uWater: { value: shared.water },
    uNeon: shared.neon as THREE.IUniform<number>,
    uFlicker: shared.flicker as THREE.IUniform<number>,
    uNeonRect: { value: new THREE.Vector4(...(opts.neon ?? [0, 0, 0, 0])) },
    uNeonGlow: { value: new THREE.Vector4(...(opts.glow ?? [0, 0, 1, 1])) },
    uFlash: shared.flash as THREE.IUniform<number>,
    uFlashSpot: { value: shared.flashSpot },
  };
  const defines: Record<string, string> = {};
  if (opts.water) defines.HAS_WATER = '';
  if (opts.neon) defines.HAS_NEON = '';
  if (opts.sky) defines.IS_SKY = '';
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('layers')) defines.LAYER_DEBUG = '';

  const common = /* glsl */ `
    #define IMG vec2(${p.width.toFixed(1)}, ${p.height.toFixed(1)})
    #define NEAR ${p.near.toFixed(5)}
    #define FAR ${p.far.toFixed(5)}
    #define FOCAL ${p.focal.toFixed(5)}
    #define LAYER ${opts.layer.toFixed(1)}
    uniform sampler2D uDepth;
    float dispAt(vec2 uv) {
      vec3 t = texture2D(uDepth, clamp(uv, 0.0, 1.0)).rgb;
      return (t.r * 65280.0 + t.g * 255.0) / 65535.0;
    }
    vec3 rayPoint(vec2 uv, float d) {
      float z = 1.0 / (d * (1.0 / NEAR - 1.0 / FAR) + 1.0 / FAR);
      vec2 px = uv * IMG - IMG * 0.5;
      return vec3(px.x / FOCAL * z, -px.y / FOCAL * z, -z);
    }
  `;

  const vertexShader = /* glsl */ `
    ${common}
    varying vec2 vUv;
    void main() {
      vUv = position.xy;
      vec3 p = rayPoint(vUv, dispAt(vUv));
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    ${common}
    uniform sampler2D uColA, uColB, uAlpha;
    uniform float uMix, uNeon, uFlicker, uFlash;
    uniform vec3 uWater;
    uniform vec4 uNeonRect, uNeonGlow, uFlashSpot;
    varying vec2 vUv;

    vec3 color(vec2 uv) {
      uv = clamp(uv, 0.0, 1.0);
      vec3 a = texture2D(uColA, uv).rgb;
      return uMix > 0.0 ? mix(a, texture2D(uColB, uv).rgb, uMix) : a;
    }
    vec3 screenBlend(vec3 b, vec3 s) { return 1.0 - (1.0 - b) * (1.0 - s); }

    void main() {
      vec2 uv = clamp(vUv, 0.0, 1.0);
      float a = texture2D(uAlpha, uv).r;
      if (a < 0.01) discard;
      vec2 px = uv * IMG;

      #ifdef HAS_WATER
      // Rhein: 2-px-Streifen verschieben sich (Kräuseln, Dünung) wie in der 2D-Szene
      if (px.y > uWater.x) {
        float y = floor(px.y / 2.0) * 2.0;
        float depth = clamp((y - uWater.x) / (uWater.y - uWater.x), 0.0, 1.0);
        float tw = uWater.z;
        float ripple = sin(y * 0.45 - tw * 1.7 + sin(y * 0.06 + tw * 0.45) * 2.2) * (0.5 + depth * 2.4);
        float swell = sin(y * 0.07 - tw * 0.55) * (0.8 + depth * 2.2);
        float dy = sin(tw * 0.4 + y * 0.025) * (0.4 + depth * 0.9);
        px = vec2(px.x - (ripple + swell), px.y + dy);
      }
      #endif

      vec3 col = color(px / IMG);

      #ifdef HAS_NEON
      // Neonschild: Schein (screen) und Röhrenaussetzer (multiply)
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
      #endif

      #ifdef IS_SKY
      // Wetterleuchten in den Wolken: color-dodge + Weißschleier
      if (uFlash > 0.0) {
        vec2 pc = uv * 100.0;
        float r1 = length((pc - uFlashSpot.xy) / uFlashSpot.zw);
        float a1 = r1 < 0.45 ? mix(1.0, 0.55, r1 / 0.45) : max(0.0, mix(0.55, 0.0, (r1 - 0.45) / 0.55));
        float r2 = length((pc - vec2(62.0, 10.0)) / vec2(45.0, 32.0));
        float m = (1.0 - (1.0 - a1) * (1.0 - max(0.0, 1.0 - r2) * 0.18)) * uFlash;
        vec3 dodge = min(vec3(1.0), col / max(vec3(1e-3), 1.0 - vec3(175.0, 148.0, 178.0) / 255.0));
        col = mix(col, dodge, m);
        col = mix(col, screenBlend(col, vec3(235.0, 238.0, 255.0) / 255.0), 0.32 * m);
      }
      #endif

      #ifdef LAYER_DEBUG
      col = mix(col, vec3(fract(LAYER * 0.37), fract(LAYER * 0.61 + 0.3), fract(LAYER * 0.83 + 0.6)), 0.5);
      #endif
      gl_FragColor = vec4(col, a);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    defines,
    vertexShader,
    fragmentShader,
    transparent: !opts.sky,
    depthTest: true,
    depthWrite: true,
  });
  return mat as THREE.ShaderMaterial & { uniforms: PlateUniforms };
}

/** Farbbild einer Ebene: sRGB unverändert, mit Mipmaps. */
export function colorTexture(img: HTMLImageElement): THREE.Texture {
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

/** Alpha (Graustufen, linear gefiltert) bzw. Tiefe (exakte Bytes, nicht gefiltert). */
export function dataTexture(img: HTMLImageElement, exact: boolean): THREE.Texture {
  const t = new THREE.Texture(img);
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = false;
  t.minFilter = t.magFilter = exact ? THREE.NearestFilter : THREE.LinearFilter;
  t.premultiplyAlpha = false;
  t.needsUpdate = true;
  return t;
}
