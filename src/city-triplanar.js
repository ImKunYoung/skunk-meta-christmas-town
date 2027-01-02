import * as THREE from 'three';
import { registerCityTriplanarDisposal } from './city-triplanar-lifecycle.js';
import { applyContactAoEdgeWearShader } from './contact-ao-edge-wear.js';
import { parseGraphicsPreset } from './graphics.js';

export const CITY_TRIPLANAR_LUT_SIZE = 256;
export const CITY_TRIPLANAR_CACHE_KEY = 'city-triplanar-lut-v1';
export const CITY_TRIPLANAR_MIN_ROUGHNESS = 0.5;
const DEFAULT_TRIPLANAR_FRAME_BUDGET_MS = 12;
const DEFAULT_TRIPLANAR_ROW_BAND_SIZE = 4;

const TRIPLANAR_NON_STONE_NAME_PATTERNS = [
  /^Coco \| leaf$/,
  /^Coco \| eye$/,
  /^Merged_PBR_Front_r58$/,
  /^Coco \| petal/,
];

const nextPaint = () =>
  typeof globalThis.requestAnimationFrame === 'function'
    ? new Promise((resolve) => globalThis.requestAnimationFrame(resolve))
    : new Promise((resolve) => setTimeout(resolve, 0));

export const CITY_TRIPLANAR_QUALITY = Object.freeze({
  low: Object.freeze({
    detailStrength: 0,
    normalStrength: 0,
    contactAoStrength: 0,
    edgeWearStrength: 0,
    microFadeStart: 12.0,
    microFadeEnd: 48.0,
    macroFadeStart: 60.0,
    macroFadeEnd: 240.0,
    anisotropy: 2,
  }),
  medium: Object.freeze({
    detailStrength: 0.8,
    normalStrength: 0.28,
    contactAoStrength: 0.75,
    edgeWearStrength: 0.65,
    microFadeStart: 16.0,
    microFadeEnd: 72.0,
    macroFadeStart: 85.0,
    macroFadeEnd: 340.0,
    anisotropy: 4,
  }),
  high: Object.freeze({
    detailStrength: 1.0,
    normalStrength: 0.38,
    contactAoStrength: 1.0,
    edgeWearStrength: 1.0,
    microFadeStart: 20.0,
    microFadeEnd: 95.0,
    macroFadeStart: 110.0,
    macroFadeEnd: 460.0,
    anisotropy: 8,
  }),
});

function createNeutralTriplanarNoiseLut() {
  const data = new Uint8Array([128, 128, 128, 128]);
  const texture = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = 'CocoCityTriplanarNeutralNoiseLut';
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export const NEUTRAL_CITY_TRIPLANAR_NOISE_LUT = createNeutralTriplanarNoiseLut();

export const SHARED_CITY_TRIPLANAR_UNIFORMS = Object.freeze({
  uTriNoiseLut: { value: NEUTRAL_CITY_TRIPLANAR_NOISE_LUT },
  uTriDetailStrength: { value: CITY_TRIPLANAR_QUALITY.high.detailStrength },
  uTriNormalStrength: { value: CITY_TRIPLANAR_QUALITY.high.normalStrength },
  uContactAoStrength: { value: CITY_TRIPLANAR_QUALITY.high.contactAoStrength },
  uEdgeWearStrength: { value: CITY_TRIPLANAR_QUALITY.high.edgeWearStrength },
  uTriMicroFade: {
    value: new THREE.Vector2(
      CITY_TRIPLANAR_QUALITY.high.microFadeStart,
      CITY_TRIPLANAR_QUALITY.high.microFadeEnd,
    ),
  },
  uTriMacroFade: {
    value: new THREE.Vector2(
      CITY_TRIPLANAR_QUALITY.high.macroFadeStart,
      CITY_TRIPLANAR_QUALITY.high.macroFadeEnd,
    ),
  },
});

let cachedTriplanarLuts = null;
let pendingTriplanarLutsPromise = null;
let triplanarBuildGeneration = 0;
let syncedAnisotropy = CITY_TRIPLANAR_QUALITY.medium.anisotropy;
let syncedGraphicsPreset = 'high';
let syncedSoftwareRenderer = false;

export function isTriplanarEnabledForPreset(preset = 'high', { softwareRenderer = false } = {}) {
  if (softwareRenderer) return false;
  const key = parseGraphicsPreset(preset);
  const tier = CITY_TRIPLANAR_QUALITY[key] ?? CITY_TRIPLANAR_QUALITY.high;
  return tier.detailStrength > 0.001 || tier.normalStrength > 0.001;
}

export function hasCachedCityTriplanarLuts() {
  return Boolean(cachedTriplanarLuts);
}

function hash2PeriodicFast(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function buildPeriodicNoiseGrid(period, seed) {
  const grid = new Float32Array(period * period);
  for (let y = 0; y < period; y++) {
    const row = y * period;
    for (let x = 0; x < period; x++) {
      grid[row + x] = hash2PeriodicFast(x, y, period, seed);
    }
  }
  return grid;
}

function buildPeriodicOctaveTable(size, period) {
  const mask = period - 1;
  const i0 = new Uint16Array(size);
  const i1 = new Uint16Array(size);
  const s = new Float32Array(size);
  const scale = period / size;
  for (let i = 0; i < size; i++) {
    const p = (i + 0.5) * scale;
    const idx = p | 0;
    const f = p - idx;
    i0[i] = idx & mask;
    i1[i] = (idx + 1) & mask;
    s[i] = f * f * (3 - 2 * f);
  }
  return { period, i0, i1, s };
}

function samplePeriodicOctave(grid, table, x, y) {
  const row0 = table.i0[y] * table.period;
  const row1 = table.i1[y] * table.period;
  const x0 = table.i0[x];
  const x1 = table.i1[x];
  const sx = table.s[x];
  const sy = table.s[y];
  const a = grid[row0 + x0];
  const b = grid[row0 + x1];
  const c = grid[row1 + x0];
  const d = grid[row1 + x1];
  const ab = a + (b - a) * sx;
  const cd = c + (d - c) * sx;
  return ab + (cd - ab) * sy;
}

function configureTriplanarLut(texture, name) {
  texture.name = name;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = syncedAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

function createTriplanarBuildState(size = CITY_TRIPLANAR_LUT_SIZE) {
  const texelCount = size * size;
  return {
    size,
    noiseData: new Uint8Array(texelCount * 4),
    normalData: new Uint8Array(texelCount * 4),
    heightField: new Float32Array(texelCount),
    t4: buildPeriodicOctaveTable(size, 4),
    t8: buildPeriodicOctaveTable(size, 8),
    t16: buildPeriodicOctaveTable(size, 16),
    t32: buildPeriodicOctaveTable(size, 32),
    t64: buildPeriodicOctaveTable(size, 64),
    fG0: buildPeriodicNoiseGrid(8, 11),
    fG1: buildPeriodicNoiseGrid(16, 12),
    fG2: buildPeriodicNoiseGrid(32, 13),
    fG3: buildPeriodicNoiseGrid(64, 14),
    mG0: buildPeriodicNoiseGrid(4, 47),
    mG1: buildPeriodicNoiseGrid(8, 48),
    mG2: buildPeriodicNoiseGrid(16, 49),
    gG0: buildPeriodicNoiseGrid(16, 91),
    gG1: buildPeriodicNoiseGrid(32, 92),
    gG2: buildPeriodicNoiseGrid(64, 93),
  };
}

function fillTriplanarNoiseRows(state, yStart, yEnd) {
  const {
    size,
    noiseData,
    heightField,
    t4,
    t8,
    t16,
    t32,
    t64,
    fG0,
    fG1,
    fG2,
    fG3,
    mG0,
    mG1,
    mG2,
    gG0,
    gG1,
    gG2,
  } = state;
  const fineNorm = 1 / 0.9375;
  const macroNorm = 1 / 0.875;
  const grainNorm = 1 / 0.875;

  for (let y = yStart; y < yEnd; y++) {
    const rowOffset = y * size;
    for (let x = 0; x < size; x++) {
      const idx = rowOffset + x;
      const fine =
        (0.5 * samplePeriodicOctave(fG0, t8, x, y) +
          0.25 * samplePeriodicOctave(fG1, t16, x, y) +
          0.125 * samplePeriodicOctave(fG2, t32, x, y) +
          0.0625 * samplePeriodicOctave(fG3, t64, x, y)) *
        fineNorm;
      const macro =
        (0.5 * samplePeriodicOctave(mG0, t4, x, y) +
          0.25 * samplePeriodicOctave(mG1, t8, x, y) +
          0.125 * samplePeriodicOctave(mG2, t16, x, y)) *
        macroNorm;
      const grain =
        (0.5 * samplePeriodicOctave(gG0, t16, x, y) +
          0.25 * samplePeriodicOctave(gG1, t32, x, y) +
          0.125 * samplePeriodicOctave(gG2, t64, x, y)) *
        grainNorm;
      const roughness = Math.min(1, Math.max(0, fine * 0.5 + grain * 0.35 + macro * 0.15));
      const height = fine * 0.55 + grain * 0.35 + macro * 0.1;
      heightField[idx] = height;

      const base = idx * 4;
      noiseData[base] = Math.round(fine * 255);
      noiseData[base + 1] = Math.round(macro * 255);
      noiseData[base + 2] = Math.round(grain * 255);
      noiseData[base + 3] = Math.round(roughness * 255);
    }
  }
}

function fillTriplanarNormalRows(state, yStart, yEnd) {
  const { size, normalData, heightField } = state;
  const slopeStrength = 1.1;
  for (let y = yStart; y < yEnd; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    const rowOffset = y * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const hL = heightField[rowOffset + xm];
      const hR = heightField[rowOffset + xp];
      const hD = heightField[ym * size + x];
      const hU = heightField[yp * size + x];

      let nx = (hL - hR) * slopeStrength;
      let ny = (hD - hU) * slopeStrength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const base = (rowOffset + x) * 4;
      normalData[base] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[base + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[base + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[base + 3] = Math.round(heightField[rowOffset + x] * 255);
    }
  }
}

function finalizeTriplanarLuts(state) {
  const { size, noiseData, normalData } = state;
  const noiseLut = configureTriplanarLut(
    new THREE.DataTexture(noiseData, size, size, THREE.RGBAFormat, THREE.UnsignedByteType),
    'CocoCityTriplanarNoiseLut',
  );
  const normalLut = configureTriplanarLut(
    new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat, THREE.UnsignedByteType),
    'CocoCityTriplanarNormalLut',
  );

  return Object.freeze({ noiseLut, normalLut, size });
}

function buildCityTriplanarLuts(size = CITY_TRIPLANAR_LUT_SIZE) {
  const state = createTriplanarBuildState(size);
  fillTriplanarNoiseRows(state, 0, size);
  fillTriplanarNormalRows(state, 0, size);
  return finalizeTriplanarLuts(state);
}

export function getCityTriplanarLuts() {
  if (!cachedTriplanarLuts) {
    triplanarBuildGeneration++;
    cachedTriplanarLuts = buildCityTriplanarLuts(CITY_TRIPLANAR_LUT_SIZE);
    pendingTriplanarLutsPromise = null;
  }
  SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNoiseLut.value = cachedTriplanarLuts.noiseLut;
  return cachedTriplanarLuts;
}

export function getCityTriplanarLutsAsync({
  frameBudgetMs = DEFAULT_TRIPLANAR_FRAME_BUDGET_MS,
  yieldFrame = nextPaint,
  rowBandSize = DEFAULT_TRIPLANAR_ROW_BAND_SIZE,
  sliceStart = null,
  graphicsPreset = null,
  softwareRenderer = null,
} = {}) {
  const resolvedPreset = graphicsPreset ?? syncedGraphicsPreset;
  const resolvedSoftwareRenderer =
    softwareRenderer === null ? syncedSoftwareRenderer : Boolean(softwareRenderer);
  if (
    !isTriplanarEnabledForPreset(resolvedPreset, { softwareRenderer: resolvedSoftwareRenderer })
  ) {
    return Promise.resolve(null);
  }
  if (cachedTriplanarLuts) {
    SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNoiseLut.value = cachedTriplanarLuts.noiseLut;
    return Promise.resolve(cachedTriplanarLuts);
  }
  if (pendingTriplanarLutsPromise) {
    return pendingTriplanarLutsPromise;
  }

  const budget =
    Number.isFinite(frameBudgetMs) && frameBudgetMs >= 0
      ? frameBudgetMs
      : DEFAULT_TRIPLANAR_FRAME_BUDGET_MS;
  const band =
    Number.isFinite(rowBandSize) && rowBandSize >= 1
      ? Math.floor(rowBandSize)
      : DEFAULT_TRIPLANAR_ROW_BAND_SIZE;
  const now = () => globalThis.performance?.now?.() ?? Date.now();
  const generation = ++triplanarBuildGeneration;

  const buildPromise = (async () => {
    let currentSliceStart =
      typeof sliceStart === 'number' && Number.isFinite(sliceStart) ? sliceStart : now();

    const maybeYield = async () => {
      if (now() - currentSliceStart >= budget) {
        await yieldFrame();
        currentSliceStart = now();
        if (generation !== triplanarBuildGeneration) {
          return true;
        }
      }
      return false;
    };

    if (await maybeYield()) {
      return cachedTriplanarLuts;
    }

    const size = CITY_TRIPLANAR_LUT_SIZE;
    const state = createTriplanarBuildState(size);

    for (let y = 0; y < size; y += band) {
      const yEnd = Math.min(size, y + band);
      fillTriplanarNoiseRows(state, y, yEnd);
      if (await maybeYield()) {
        return cachedTriplanarLuts;
      }
    }

    for (let y = 0; y < size; y += band) {
      const yEnd = Math.min(size, y + band);
      fillTriplanarNormalRows(state, y, yEnd);
      if (yEnd < size && (await maybeYield())) {
        return cachedTriplanarLuts;
      }
    }

    if (generation !== triplanarBuildGeneration) {
      return cachedTriplanarLuts;
    }

    cachedTriplanarLuts = finalizeTriplanarLuts(state);
    SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNoiseLut.value = cachedTriplanarLuts.noiseLut;
    return cachedTriplanarLuts;
  })();

  pendingTriplanarLutsPromise = buildPromise.finally(() => {
    if (pendingTriplanarLutsPromise === buildPromise) {
      pendingTriplanarLutsPromise = null;
    }
  });

  return pendingTriplanarLutsPromise;
}

export function disposeCityTriplanarLuts() {
  triplanarBuildGeneration++;
  pendingTriplanarLutsPromise = null;
  SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNoiseLut.value = NEUTRAL_CITY_TRIPLANAR_NOISE_LUT;
  if (!cachedTriplanarLuts) return;
  cachedTriplanarLuts.noiseLut?.dispose?.();
  cachedTriplanarLuts.normalLut?.dispose?.();
  cachedTriplanarLuts = null;
}

registerCityTriplanarDisposal(disposeCityTriplanarLuts);

export function syncCityTriplanarQuality(
  preset = 'high',
  maxAnisotropy = null,
  { softwareRenderer = false } = {},
) {
  const key = parseGraphicsPreset(preset);
  const tier = CITY_TRIPLANAR_QUALITY[key] ?? CITY_TRIPLANAR_QUALITY.high;
  syncedGraphicsPreset = key;
  syncedSoftwareRenderer = Boolean(softwareRenderer);
  if (softwareRenderer) {
    SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength.value = 0;
    SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNormalStrength.value = 0;
    SHARED_CITY_TRIPLANAR_UNIFORMS.uContactAoStrength.value = 0;
    SHARED_CITY_TRIPLANAR_UNIFORMS.uEdgeWearStrength.value = 0;
  } else {
    SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength.value = tier.detailStrength;
    SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNormalStrength.value = tier.normalStrength;
    SHARED_CITY_TRIPLANAR_UNIFORMS.uContactAoStrength.value = tier.contactAoStrength;
    SHARED_CITY_TRIPLANAR_UNIFORMS.uEdgeWearStrength.value = tier.edgeWearStrength;
  }
  SHARED_CITY_TRIPLANAR_UNIFORMS.uTriMicroFade.value.set(tier.microFadeStart, tier.microFadeEnd);
  SHARED_CITY_TRIPLANAR_UNIFORMS.uTriMacroFade.value.set(tier.macroFadeStart, tier.macroFadeEnd);

  const cap = softwareRenderer
    ? 1
    : Number.isFinite(maxAnisotropy) && maxAnisotropy >= 1
      ? maxAnisotropy
      : tier.anisotropy;
  const nextAniso = Math.max(1, Math.min(tier.anisotropy, cap));
  syncedAnisotropy = nextAniso;

  if (cachedTriplanarLuts) {
    for (const tex of [cachedTriplanarLuts.noiseLut, cachedTriplanarLuts.normalLut]) {
      if (tex.anisotropy !== nextAniso) {
        tex.anisotropy = nextAniso;
        tex.needsUpdate = true;
      }
    }
  }

  return tier;
}

export function isEligibleTriplanarMaterial(material) {
  if (
    !material?.isMeshStandardMaterial ||
    material.transparent ||
    material.opacity !== 1 ||
    material.alphaTest > 0 ||
    !Number.isFinite(material.roughness) ||
    material.roughness < CITY_TRIPLANAR_MIN_ROUGHNESS
  ) {
    return false;
  }
  const ud = material.userData;
  if (
    ud?.pbrSet ||
    ud?.pbrWorldSpaceShaderApplied ||
    ud?.pbrMacroShaderApplied ||
    ud?.organicFoliageShaderApplied ||
    ud?.emissiveVColor ||
    material.map ||
    material.normalMap
  ) {
    return false;
  }
  if (
    material.emissiveIntensity > 0 &&
    material.emissive &&
    (material.emissive.r > 0 || material.emissive.g > 0 || material.emissive.b > 0)
  ) {
    return false;
  }
  const name = typeof material.name === 'string' ? material.name : '';
  if (name) {
    for (let i = 0; i < TRIPLANAR_NON_STONE_NAME_PATTERNS.length; i++) {
      if (TRIPLANAR_NON_STONE_NAME_PATTERNS[i].test(name)) {
        return false;
      }
    }
  }
  return true;
}

const TRIPLANAR_VERTEX_PARS = /* glsl */ `#include <common>
varying vec3 vTriWorldPos;
#ifndef FLAT_SHADED
  varying vec3 vTriWorldNormal;
#endif`;

const TRIPLANAR_VERTEX_MAIN = /* glsl */ `#include <project_vertex>
vec4 triWorldPos4 = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  triWorldPos4 = batchingMatrix * triWorldPos4;
#endif
#ifdef USE_INSTANCING
  triWorldPos4 = instanceMatrix * triWorldPos4;
#endif
triWorldPos4 = modelMatrix * triWorldPos4;
vTriWorldPos = triWorldPos4.xyz;
#ifndef FLAT_SHADED
  vec3 triObjN = objectNormal;
  #ifdef USE_BATCHING
    triObjN = mat3( batchingMatrix ) * triObjN;
  #endif
  #ifdef USE_INSTANCING
    triObjN = mat3( instanceMatrix ) * triObjN;
  #endif
  vTriWorldNormal = mat3( modelMatrix ) * triObjN;
#endif`;

const TRIPLANAR_FRAGMENT_PARS = /* glsl */ `#include <common>
uniform sampler2D uTriNoiseLut;
uniform sampler2D uTriNormalLut;
uniform float uTriDetailStrength;
uniform float uTriNormalStrength;
uniform vec2 uTriMicroFade;
uniform vec2 uTriMacroFade;
varying vec3 vTriWorldPos;
#ifndef FLAT_SHADED
  varying vec3 vTriWorldNormal;
#endif
vec4 sampleTriplanarLut( sampler2D lut, vec3 wPos, vec3 blend, float scale ) {
  vec4 acc = vec4( 0.0 );
  if ( blend.x > 0.01 ) acc += texture2D( lut, wPos.zy * scale ) * blend.x;
  if ( blend.y > 0.01 ) acc += texture2D( lut, wPos.xz * scale ) * blend.y;
  if ( blend.z > 0.01 ) acc += texture2D( lut, wPos.xy * scale ) * blend.z;
  return acc;
}`;

const TRIPLANAR_COLOR_FRAGMENT = /* glsl */ `#include <color_fragment>
vec3 triWorldN = vec3( 0.0, 1.0, 0.0 );
vec3 triBlend = vec3( 0.0, 1.0, 0.0 );
float triHorizMask = 0.0;
float triMicroFade = 0.0;
float triFineScale = 0.5;
float triRoughnessDelta = 0.0;
if ( uTriDetailStrength > 0.001 ) {
  float triCamDist = length( vViewPosition );
  float triMacroFade = 1.0 - smoothstep( uTriMacroFade.x, uTriMacroFade.y, triCamDist );
  if ( triMacroFade > 0.001 ) {
    #ifdef FLAT_SHADED
      vec3 triGeoN = cross( dFdx( vTriWorldPos ), dFdy( vTriWorldPos ) );
      float triGeoLenSq = dot( triGeoN, triGeoN );
      triWorldN = triGeoLenSq > 1e-12 ? triGeoN * inversesqrt( triGeoLenSq ) : vec3( 0.0, 1.0, 0.0 );
    #else
      float triNLenSq = dot( vTriWorldNormal, vTriWorldNormal );
      vec3 triFallbackN = cross( dFdx( vTriWorldPos ), dFdy( vTriWorldPos ) );
      float triFallbackLenSq = dot( triFallbackN, triFallbackN );
      triWorldN = triNLenSq > 1e-8
        ? vTriWorldNormal * inversesqrt( triNLenSq )
        : ( triFallbackLenSq > 1e-12 ? triFallbackN * inversesqrt( triFallbackLenSq ) : vec3( 0.0, 1.0, 0.0 ) );
    #endif
    triBlend = pow( abs( triWorldN ), vec3( 4.0 ) );
    triBlend /= max( triBlend.x + triBlend.y + triBlend.z, 1e-5 );
    triHorizMask = smoothstep( 0.55, 0.85, abs( triWorldN.y ) );
    triMicroFade = 1.0 - smoothstep( uTriMicroFade.x, uTriMicroFade.y, triCamDist );
    triFineScale = mix( 0.78, 0.48, triHorizMask );
    float triMacroScale = mix( 0.16, 0.11, triHorizMask );
    vec3 triMacroPos = vec3(
      vTriWorldPos.x * 0.8660254 - vTriWorldPos.z * 0.5 + 13.7,
      vTriWorldPos.y + 7.3,
      vTriWorldPos.x * 0.5 + vTriWorldPos.z * 0.8660254 + 19.1
    );
    vec4 triMacro = sampleTriplanarLut( uTriNoiseLut, triMacroPos, triBlend, triMacroScale );
    float triAlbedoDelta = ( triMacro.g - 0.5 ) * 0.14 * triMacroFade;
    float triRoughSum = ( triMacro.a - 0.5 ) * 0.10 * triMacroFade;
    if ( triMicroFade > 0.001 ) {
      vec4 triFine = sampleTriplanarLut( uTriNoiseLut, vTriWorldPos, triBlend, triFineScale );
      float triGrain = mix( triFine.r, mix( triFine.r, triFine.b, 0.55 ), triHorizMask );
      triAlbedoDelta += ( triGrain - 0.5 ) * 0.18 * triMicroFade;
      triRoughSum += ( triFine.a - 0.5 ) * mix( 0.16, 0.24, triHorizMask ) * triMicroFade;
    }
    diffuseColor.rgb *= clamp( 1.0 + triAlbedoDelta * uTriDetailStrength, 0.82, 1.18 );
    triRoughnessDelta = triRoughSum * uTriDetailStrength;
  }
}`;

const TRIPLANAR_ROUGHNESS_AND_NORMAL_BEGIN = /* glsl */ `if ( triRoughnessDelta != 0.0 ) {
  roughnessFactor = clamp( roughnessFactor + triRoughnessDelta, 0.08, 0.98 );
}
#include <normal_fragment_begin>`;

const TRIPLANAR_MICRO_NORMAL_FRAGMENT = /* glsl */ `if ( uTriNormalStrength * triMicroFade > 0.001 ) {
  vec3 triPerturbW = vec3( 0.0 );
  if ( triBlend.x > 0.01 ) {
    vec2 triNx = texture2D( uTriNormalLut, vTriWorldPos.zy * triFineScale ).xy * 2.0 - 1.0;
    triPerturbW += vec3( 0.0, triNx.y, triNx.x ) * triBlend.x;
  }
  if ( triBlend.y > 0.01 ) {
    vec2 triNy = texture2D( uTriNormalLut, vTriWorldPos.xz * triFineScale ).xy * 2.0 - 1.0;
    triPerturbW += vec3( triNy.x, 0.0, triNy.y ) * triBlend.y;
  }
  if ( triBlend.z > 0.01 ) {
    vec2 triNz = texture2D( uTriNormalLut, vTriWorldPos.xy * triFineScale ).xy * 2.0 - 1.0;
    triPerturbW += vec3( triNz.x, triNz.y, 0.0 ) * triBlend.z;
  }
  triPerturbW -= triWorldN * dot( triPerturbW, triWorldN );
  vec3 triPerturbV = ( viewMatrix * vec4( triPerturbW, 0.0 ) ).xyz;
  float triRelief = mix( 0.72, 1.15, triHorizMask ) * uTriNormalStrength * triMicroFade;
  normal = normalize( normal + triPerturbV * triRelief );
}
#include <clearcoat_normal_fragment_begin>`;

/**
 * Patches an opaque static city MeshStandardMaterial with world-space dual-scale
 * triplanar procedural shading backed by module-cached 256x256 DataTexture LUTs.
 * Intended to run strictly after `classifyStaticMaterial` completes.
 */
export function applyCityTriplanarShader(
  material,
  { luts = null, uniforms = SHARED_CITY_TRIPLANAR_UNIFORMS } = {},
) {
  if (!isEligibleTriplanarMaterial(material) || material.userData?.cityTriplanarShaderApplied) {
    return material;
  }

  const resolvedLuts = luts ?? getCityTriplanarLuts();
  const prevBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;

  material.customProgramCacheKey = () => {
    const base =
      prevCacheKey && prevCacheKey !== THREE.Material.prototype.customProgramCacheKey
        ? prevCacheKey.call(material)
        : '';
    return base ? `${base}|${CITY_TRIPLANAR_CACHE_KEY}` : CITY_TRIPLANAR_CACHE_KEY;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (prevBeforeCompile && prevBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevBeforeCompile.call(material, shader, renderer);
    }
    if (!shader) return;
    if (shader.uniforms) {
      shader.uniforms.uTriNoiseLut = { value: resolvedLuts.noiseLut };
      shader.uniforms.uTriNormalLut = { value: resolvedLuts.normalLut };
      shader.uniforms.uTriDetailStrength = uniforms.uTriDetailStrength;
      shader.uniforms.uTriNormalStrength = uniforms.uTriNormalStrength;
      shader.uniforms.uTriMicroFade = uniforms.uTriMicroFade;
      shader.uniforms.uTriMacroFade = uniforms.uTriMacroFade;
    }
    if (typeof shader.vertexShader === 'string') {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', TRIPLANAR_VERTEX_PARS)
        .replace('#include <project_vertex>', TRIPLANAR_VERTEX_MAIN);
    }
    if (typeof shader.fragmentShader === 'string') {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', TRIPLANAR_FRAGMENT_PARS)
        .replace('#include <color_fragment>', TRIPLANAR_COLOR_FRAGMENT)
        .replace('#include <normal_fragment_begin>', TRIPLANAR_ROUGHNESS_AND_NORMAL_BEGIN)
        .replace('#include <clearcoat_normal_fragment_begin>', TRIPLANAR_MICRO_NORMAL_FRAGMENT);
    }
  };

  material.userData = {
    ...material.userData,
    cityTriplanarShaderApplied: true,
  };
  applyContactAoEdgeWearShader(material, {
    mode: 'world-terrace',
    noiseLut: resolvedLuts.noiseLut,
    uniforms,
  });
  return material;
}
