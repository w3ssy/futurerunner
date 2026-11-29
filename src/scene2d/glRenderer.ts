import type { SceneTime } from '../scene';
import { META } from './assets';
import NEON_MAP_URL from '../assets/scene2d/neon.webp';

/** Ausschnitt der Neon-Maske im Basisbild (scripts/build-neon.py), Fallback = Schild-Rechteck ohne Rand */
const NEON_TEX = ((META.neon as { tex?: [number, number, number, number] }).tex ?? META.neon.rect) as [
  number,
  number,
  number,
  number,
];

/**
 * Gestochen scharfer WebGL2-2D-Compositor für die Living-2D-Szene:
 *  - Exakte object-fit:cover-Projektion bei voller DPR (bis 2×)
 *  - Weiches Überblenden zwischen zwei Basisplatten (A → B)
 *  - Organischer Rhein-Wasser-Shader (mask.G, bis durch die Geländer-Lücken!), gesteuert
 *    durch echten Rheinabfluss und Windstärke, inkl. Blitz- und Schiffs-Spiegelungen
 *  - Dynamische, perspektivisch ziehende Wolken & Sternenfunkeln im Himmel (mask.R)
 *  - Ziehender Rheindunst / Tiefennebel hinter Geländer & Deutz-Haus (1 − mask.B)
 *  - Wetterleuchten in den Wolken + synchrone Spiegelung im Rhein
 *  - Atmendes & gelegentlich flackerndes DEUTZ-Neonschild
 */

export interface GlUniformState {
  mix: number;
  time: number;
  waterTime: number;
  windX: number;
  windStrength: number;
  clouds: number;
  fog: number;
  overcast: number;
  stars: number;
  /** 0 = Tag, 1 = Nacht; 0.35 = Morgen, 0.65 = Abend */
  dayWeight: [number, number, number, number]; // [morgen, tag, abend, nacht]
  neon: number;
  flicker: number;
  flash: number;
  flashSpot: [number, number, number, number];
  /** [x_px, width_px, strength] für Feuerwerk/Schiff-Spiegelung auf dem Wasser */
  waterGlow: [number, number, number];
  posX: number;
  posY: number;
}

const VERT = `#version 300 es
precision highp float;
out vec2 vScreenUv;
void main() {
  vec2 p = vec2((gl_VertexID & 1) * 2 - 1, ((gl_VertexID >> 1) & 1) * 2 - 1);
  vScreenUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const FRAG = `#version 300 es
precision highp float;

uniform sampler2D uTexA;
uniform sampler2D uTexB;
uniform sampler2D uMask;

uniform vec2 uRes;
uniform vec2 uImg;
uniform vec2 uPos;
uniform float uMix;
uniform float uTime;
uniform float uWaterTime;
uniform float uWindX;
uniform float uWindStrength;
uniform float uClouds;
uniform float uFog;
uniform float uOvercast;
uniform float uStars;
uniform vec4 uDayW; // morgen, tag, abend, nacht
uniform float uNeon;
uniform float uFlicker;
uniform vec4 uNeonRect;
uniform vec4 uNeonGlow;
uniform sampler2D uNeonMap;
uniform vec4 uNeonTex; // x, y, w, h (px) des Neon-Maskenausschnitts
uniform float uFlash;
uniform vec4 uFlashSpot;
uniform vec3 uWaterGlow;
uniform vec2 uWaterBand; // top, bottom (px)

in vec2 vScreenUv;
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

vec3 samplePlate(vec2 uv) {
  uv = clamp(uv, 0.0, 1.0);
  vec3 a = texture(uTexA, uv).rgb;
  return uMix > 0.001 ? mix(a, texture(uTexB, uv).rgb, uMix) : a;
}

vec3 screenBlend(vec3 b, vec3 s) {
  return 1.0 - (1.0 - b) * (1.0 - s);
}

void main() {
  // Exaktes object-fit: cover passend zu --pos-x / --pos-y
  float scale = max(uRes.x / uImg.x, uRes.y / uImg.y);
  vec2 full = uImg * scale;
  vec2 offset = (full - uRes) * uPos;
  vec2 uv = (vScreenUv * uRes + offset) / full;
  vec2 px = uv * uImg;

  vec3 mask = texture(uMask, clamp(uv, 0.0, 1.0)).rgb;
  float mSky = mask.r;
  float mWater = mask.g;
  float mFg = mask.b;

  // ── 1. Organischer Rhein-Wasser-Shader (mask.G, bis durchs Geländer) ──
  vec2 sampleUv = uv;
  if (mWater > 0.01) {
    float depth = clamp((px.y - uWaterBand.x) / max(1.0, uWaterBand.y - uWaterBand.x), 0.0, 1.0);
    float tw = uWaterTime;
    float wBoost = 1.0 + uWindStrength * 0.45;
    // Feine, organische Wellen + breite Dünung (keine 2px-Treppenstufen!)
    float n1 = noise(vec2(px.x * 0.018 - tw * 0.35 * uWindX, px.y * 0.14 - tw * 0.75));
    float n2 = noise(vec2(px.x * 0.045 + tw * 0.22, px.y * 0.28 + tw * 1.15));
    float rippleX = (sin(px.y * 0.34 - tw * 1.85 + n1 * 4.5) * 0.7 + (n2 - 0.5) * 1.4) * (0.65 + depth * 2.6) * wBoost;
    float swellX = sin(px.y * 0.055 - tw * 0.52 + px.x * 0.003) * (0.9 + depth * 2.4);
    float rippleY = (sin(px.y * 0.11 + tw * 0.8 + n1 * 2.5) * 0.45 + (n1 - 0.5) * 0.6) * (0.4 + depth * 1.15);

    vec2 candUv = (px + vec2(rippleX + swellX, rippleY)) / uImg;
    // Nur innerhalb der Wasser-Maske verschieben, damit Geländer & Pfeiler nie verwischen
    float candWater = texture(uMask, clamp(candUv, 0.0, 1.0)).g;
    float safeMix = mWater * smoothstep(0.25, 0.85, candWater);
    sampleUv = mix(uv, candUv, safeMix);
  }

  vec3 col = samplePlate(sampleUv);

  // ── 2. Dezentes Sternenfunkeln im klaren Nachthimmel ──
  if (mSky > 0.05 && uStars > 0.01 && uv.y < 0.44) {
    vec2 cell = floor(px * 0.22);
    vec2 frac = fract(px * 0.22) - 0.5;
    float rnd = hash21(cell);
    if (rnd > 0.992) {
      float d = length(frac);
      float twk = 0.55 + 0.45 * sin(uTime * (1.2 + fract(rnd * 73.1) * 2.2) + rnd * 90.0);
      float elev = smoothstep(0.44, 0.06, uv.y);
      float star = exp(-d * d * 26.0) * twk * elev * uStars * mSky;
      col += vec3(0.82, 0.9, 1.0) * star * 0.42;
    }
  }

  // ── 3. Dynamische, perspektivisch ziehende Wolken im Himmel (mask.R) ──
  if (mSky > 0.01 && uClouds > 0.01) {
    // Perspektivische Himmels-Projektion: Richtung Horizont flacher und langsamer
    float hDist = max(0.06, 0.65 - uv.y);
    vec2 skyP = vec2((uv.x - 0.5) / (hDist * 1.45), 0.72 / hDist);
    float speed = (0.018 + uWindStrength * 0.045) * uWindX;
    float c1 = fbm(skyP * vec2(1.35, 0.85) + vec2(-uTime * speed, uTime * 0.004));
    float c2 = fbm(skyP * vec2(2.7, 1.65) + vec2(-uTime * speed * 1.45 + 5.2, -uTime * 0.006));
    float cloudRaw = c1 * 0.68 + c2 * 0.32;

    float thresh = mix(0.68, 0.26, uClouds);
    float cloudDensity = smoothstep(thresh, thresh + 0.36, cloudRaw) * uClouds;
    // Sanft zum Horizont ausblenden, damit die Skyline natürlich integriert bleibt
    float horizonFade = smoothstep(0.63, 0.42, uv.y);
    float shade = smoothstep(0.32, 0.76, c2);

    // Tageszeit-Palette für Wolken (Unterseite vs. Oberseite)
    vec3 cMorgen = mix(vec3(0.46, 0.49, 0.58), vec3(0.95, 0.78, 0.68), smoothstep(0.15, 0.58, uv.y) * 0.75 + shade * 0.25);
    vec3 cTag    = mix(vec3(0.62, 0.68, 0.74), vec3(0.92, 0.94, 0.97), shade);
    vec3 cAbend  = mix(vec3(0.18, 0.22, 0.34), vec3(0.78, 0.46, 0.36), smoothstep(0.12, 0.56, uv.y) * 0.8 + shade * 0.2);
    vec3 cNacht  = mix(vec3(0.045, 0.075, 0.115), vec3(0.13, 0.19, 0.26), shade * 0.75 + smoothstep(0.15, 0.56, uv.y) * 0.25);
    vec3 cloudCol = cMorgen * uDayW.x + cTag * uDayW.y + cAbend * uDayW.z + cNacht * uDayW.w;

    // Bei Regen/Gewitter etwas dramatischer/dunkler
    cloudCol *= mix(1.0, 0.72, uOvercast);

    float alpha = cloudDensity * (0.65 + 0.35 * horizonFade) * mSky * 0.86;
    col = mix(col, cloudCol, alpha);
  }

  // ── 4. Sanfte Bewölkungs-Atmosphäre auf der fernen Skyline (hinter Vordergrund) ──
  if (uOvercast > 0.01) {
    float farArea = (1.0 - mFg) * (1.0 - mSky * 0.85);
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 coolTint = mix(col, vec3(luma) * vec3(0.86, 0.92, 0.98), 0.24 * uOvercast);
    col = mix(col, coolTint * mix(1.0, 0.92, uOvercast), farArea * 0.65);
  }

  // ── 5. Ziehender Rheindunst & Tiefennebel (hinter Geländer & Deutz-Haus!) ──
  if (uFog > 0.01) {
    float notFg = 1.0 - mFg;
    float mistSpeed = (0.014 + uWindStrength * 0.028) * uWindX;
    float nA = fbm(vec2(uv.x * 3.2 - uTime * mistSpeed, uv.y * 5.8 + 1.3));
    float nB = fbm(vec2(uv.x * 6.5 - uTime * mistSpeed * 1.6 + 8.4, uv.y * 9.5));
    float wisp = 0.55 + 0.45 * (nA * 0.65 + nB * 0.35);

    // Dichter über dem Rhein & unteren Teil der Skyline, sanfter nach oben
    float riverBand = smoothstep(0.12, 0.58, uv.y) * smoothstep(0.95, 0.62, uv.y);
    float upperVeil = smoothstep(0.0, 0.65, uv.y) * 0.45;
    float fogAmt = clamp((riverBand * 0.85 + upperVeil) * wisp * uFog, 0.0, 0.84) * notFg;

    vec3 fMorgen = vec3(0.74, 0.78, 0.83);
    vec3 fTag    = vec3(0.76, 0.81, 0.86);
    vec3 fAbend  = vec3(0.40, 0.42, 0.50);
    vec3 fNacht  = vec3(0.12, 0.18, 0.24);
    vec3 fogCol  = fMorgen * uDayW.x + fTag * uDayW.y + fAbend * uDayW.z + fNacht * uDayW.w;
    col = mix(col, fogCol, fogAmt);
  }

  // ── 6. Wetterleuchten in den Wolken + Spiegelung im Rhein ──
  if (uFlash > 0.005) {
    if (mSky > 0.01) {
      vec2 pc = uv * 100.0;
      float r1 = length((pc - uFlashSpot.xy) / uFlashSpot.zw);
      float a1 = r1 < 0.45 ? mix(1.0, 0.55, r1 / 0.45) : max(0.0, mix(0.55, 0.0, (r1 - 0.45) / 0.55));
      float r2 = length((pc - vec2(58.0, 12.0)) / vec2(48.0, 32.0));
      float m = (1.0 - (1.0 - a1) * (1.0 - max(0.0, 1.0 - r2) * 0.2)) * uFlash * mSky;
      vec3 dodge = min(vec3(1.0), col / max(vec3(1e-3), 1.0 - vec3(175.0, 150.0, 185.0) / 255.0));
      col = mix(col, dodge, m * 0.9);
      col = mix(col, screenBlend(col, vec3(235.0, 240.0, 255.0) / 255.0), 0.36 * m);
    }
    if (mWater > 0.01) {
      // Blasses Wetterleuchten-Schimmern auf dem Rhein unterhalb der Blitzstelle
      float wx = abs(uv.x * 100.0 - uFlashSpot.x) / max(12.0, uFlashSpot.z * 1.45);
      float shimmer = exp(-wx * wx * 1.6) * (0.6 + 0.4 * sin(px.y * 0.5 - uWaterTime * 3.0));
      col = screenBlend(col, vec3(0.55, 0.65, 0.82) * shimmer * uFlash * 0.28 * mWater);
    }
  }

  // ── 7. Dynamische Wasser-Spiegelung (Feuerwerk-Schimmer) ──
  if (mWater > 0.01 && uWaterGlow.z > 0.005) {
    float gx = abs(px.x - uWaterGlow.x) / max(30.0, uWaterGlow.y);
    float wave = 0.65 + 0.35 * sin(px.y * 0.42 - uWaterTime * 2.4);
    float refl = exp(-gx * gx * 1.5) * wave * uWaterGlow.z * mWater;
    col = screenBlend(col, vec3(1.0, 0.78, 0.48) * refl * 0.32);
  }

  // ── 8. DEUTZ Neonschild: glühende Röhren, Atmen + seltener Röhrenaussetzer ──
  // uNeonMap: R = Röhrenkern, G = enge Aura, B = weiter Schein (aus nacht-klar extrahiert).
  // Alles hängt an dieser weich auslaufenden Maske, daher gibt es keine Rechteckkante.
  if (uNeon > 0.01 || uFlicker > 0.005) {
    float nOn = uNeon * (1.0 - uFlicker);
    float fgSoft = mix(0.35, 1.0, smoothstep(0.1, 0.6, mFg));

    // Breiter, warmer Wandschein (elliptisch, läuft bei r = 0.8 auf null aus)
    float r = length((px - uNeonGlow.xy) / uNeonGlow.zw);
    if (r < 0.8 && nOn > 0.005) {
      vec4 c = r < 0.52
        ? mix(vec4(1.0, 0.5, 0.12, 0.26), vec4(1.0, 0.4, 0.06, 0.08), r / 0.52)
        : mix(vec4(1.0, 0.4, 0.06, 0.08), vec4(1.0, 0.4, 0.06, 0.0), (r - 0.52) / 0.28);
      col = screenBlend(col, c.rgb * c.a * nOn * fgSoft);
    }

    vec2 nq = (px - uNeonTex.xy) / uNeonTex.zw;
    if (nq.x > 0.0 && nq.y > 0.0 && nq.x < 1.0 && nq.y < 1.0) {
      vec3 nm = texture(uNeonMap, nq).rgb;

      // Aussetzer: Röhren werden zu dunklem Glas, das eingebrannte Licht an der Wand
      // verschwindet nur dort, wo es auch leuchtet
      if (uFlicker > 0.005) {
        float l = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 glass = vec3(0.085, 0.07, 0.065) + vec3(l) * 0.12;
        col = mix(col, glass, clamp(uFlicker * nm.r * 1.1, 0.0, 1.0));
        col *= 1.0 - uFlicker * clamp(nm.g * 0.55 + nm.b * 0.5, 0.0, 0.85);
      }

      if (nOn > 0.005) {
        // Leises Netzbrummen der Röhren
        float buzz = 0.965 + 0.035 * noise(vec2(uTime * 23.0, 3.7));
        float k = nOn * buzz;
        // Fast weißer, überstrahlter Kern …
        vec3 hot = vec3(1.0, 0.9, 0.72);
        col = mix(col, max(col, hot), clamp(nm.r * 0.75 * k, 0.0, 1.0));
        // … satter Orange-Saum direkt um die Röhre und ein weicher, roter Bloom
        vec3 glow = vec3(1.0, 0.5, 0.1) * pow(nm.g, 1.3) * 0.62
                  + vec3(1.0, 0.3, 0.05) * nm.b * 0.42;
        col = screenBlend(col, glow * k * fgSoft);
      }
    }
  }

  fragColor = vec4(col, 1.0);
}
`;

export interface GlSceneRenderer {
  setPlateA(img: HTMLImageElement): void;
  setPlateB(img: HTMLImageElement | null): void;
  setMask(img: HTMLImageElement): void;
  resize(width: number, height: number, dpr: number): void;
  render(state: GlUniformState): void;
  dispose(): void;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error('Shader konnte nicht angelegt werden');
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Shader-Fehler: ${log}`);
  }
  return s;
}

function makeTexture(gl: WebGL2RenderingContext, unit: number, mipmaps: boolean): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  // 1×1 Platzhalter bis echtes Bild da ist
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([5, 9, 12, 255]));
  return tex;
}

export function createGlRenderer(canvas: HTMLCanvasElement): GlSceneRenderer | null {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'default',
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;

  let prog: WebGLProgram;
  try {
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) ?? 'Link-Fehler');
    }
  } catch (err) {
    console.warn('WebGL2-Szene nicht verfügbar:', err);
    return null;
  }

  gl.useProgram(prog);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const texA = makeTexture(gl, 0, true);
  const texB = makeTexture(gl, 1, true);
  const texMask = makeTexture(gl, 2, false);
  // Neon-Maske: 1×1 schwarz, bis das Bild geladen ist (dann ohne Effekt)
  const texNeon = makeTexture(gl, 3, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  let disposed = false;
  const neonImg = new Image();
  neonImg.decoding = 'async';
  neonImg.onload = () => {
    if (!disposed) upload(3, texNeon, neonImg, false);
  };
  neonImg.src = NEON_MAP_URL;

  const u = (name: string) => gl.getUniformLocation(prog, name);
  const loc = {
    uTexA: u('uTexA'),
    uTexB: u('uTexB'),
    uMask: u('uMask'),
    uRes: u('uRes'),
    uImg: u('uImg'),
    uPos: u('uPos'),
    uMix: u('uMix'),
    uTime: u('uTime'),
    uWaterTime: u('uWaterTime'),
    uWindX: u('uWindX'),
    uWindStrength: u('uWindStrength'),
    uClouds: u('uClouds'),
    uFog: u('uFog'),
    uOvercast: u('uOvercast'),
    uStars: u('uStars'),
    uDayW: u('uDayW'),
    uNeon: u('uNeon'),
    uFlicker: u('uFlicker'),
    uNeonRect: u('uNeonRect'),
    uNeonGlow: u('uNeonGlow'),
    uNeonMap: u('uNeonMap'),
    uNeonTex: u('uNeonTex'),
    uFlash: u('uFlash'),
    uFlashSpot: u('uFlashSpot'),
    uWaterGlow: u('uWaterGlow'),
    uWaterBand: u('uWaterBand'),
  };

  gl.uniform1i(loc.uTexA, 0);
  gl.uniform1i(loc.uTexB, 1);
  gl.uniform1i(loc.uMask, 2);
  gl.uniform2f(loc.uImg, META.width, META.height);
  gl.uniform4f(loc.uNeonRect, ...META.neon.rect);
  gl.uniform4f(loc.uNeonGlow, ...META.neon.glow);
  gl.uniform1i(loc.uNeonMap, 3);
  gl.uniform4f(loc.uNeonTex, ...NEON_TEX);
  gl.uniform2f(loc.uWaterBand, META.waterTop, META.waterBottom);

  function upload(unit: number, tex: WebGLTexture, img: HTMLImageElement, mipmaps: boolean) {
    gl!.activeTexture(gl!.TEXTURE0 + unit);
    gl!.bindTexture(gl!.TEXTURE_2D, tex);
    gl!.pixelStorei(gl!.UNPACK_FLIP_Y_WEBGL, 0);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, img);
    if (mipmaps) gl!.generateMipmap(gl!.TEXTURE_2D);
  }

  let curW = 1;
  let curH = 1;

  return {
    setPlateA(img) {
      upload(0, texA, img, true);
    },
    setPlateB(img) {
      if (img) upload(1, texB, img, true);
    },
    setMask(img) {
      upload(2, texMask, img, false);
    },
    resize(width, height, dpr) {
      const w = Math.max(1, Math.round(width * dpr));
      const h = Math.max(1, Math.round(height * dpr));
      if (w === curW && h === curH) return;
      curW = w;
      curH = h;
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    },
    render(s) {
      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.uniform2f(loc.uRes, curW, curH);
      gl.uniform2f(loc.uPos, s.posX, s.posY);
      gl.uniform1f(loc.uMix, s.mix);
      gl.uniform1f(loc.uTime, s.time);
      gl.uniform1f(loc.uWaterTime, s.waterTime);
      gl.uniform1f(loc.uWindX, s.windX);
      gl.uniform1f(loc.uWindStrength, s.windStrength);
      gl.uniform1f(loc.uClouds, s.clouds);
      gl.uniform1f(loc.uFog, s.fog);
      gl.uniform1f(loc.uOvercast, s.overcast);
      gl.uniform1f(loc.uStars, s.stars);
      gl.uniform4f(loc.uDayW, s.dayWeight[0], s.dayWeight[1], s.dayWeight[2], s.dayWeight[3]);
      gl.uniform1f(loc.uNeon, s.neon);
      gl.uniform1f(loc.uFlicker, s.flicker);
      gl.uniform1f(loc.uFlash, s.flash);
      gl.uniform4f(loc.uFlashSpot, s.flashSpot[0], s.flashSpot[1], s.flashSpot[2], s.flashSpot[3]);
      gl.uniform3f(loc.uWaterGlow, s.waterGlow[0], s.waterGlow[1], s.waterGlow[2]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      disposed = true;
      neonImg.onload = null;
      gl.deleteTexture(texNeon);
      gl.deleteTexture(texA);
      gl.deleteTexture(texB);
      gl.deleteTexture(texMask);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
    },
  };
}

export function dayWeightsOf(time: SceneTime): [number, number, number, number] {
  switch (time) {
    case 'morgen':
      return [1, 0, 0, 0];
    case 'tag':
      return [0, 1, 0, 0];
    case 'abend':
      return [0, 0, 1, 0];
    case 'nacht':
      return [0, 0, 0, 1];
  }
}
