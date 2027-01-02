import * as THREE from 'three';
import { applyContactAoEdgeWearShader } from './contact-ao-edge-wear.js';
import {
  getRuntimePbrAnisotropy,
  isRuntimeSoftwareRenderer,
  registerRuntimePbrAnisotropyListener,
} from './texture-filtering.js';

export const CITY_PBR_SETS = Object.freeze({
  plaster: Object.freeze({
    id: 'plaster',
    normalScale: 0.5,
    aoIntensity: 0.45,
    useMetalnessMap: false,
    roughnessMapMean: 0.9836,
    metalnessMapMean: 1,
  }),
  masonry: Object.freeze({
    id: 'masonry',
    normalScale: 0.48,
    aoIntensity: 0.5,
    useMetalnessMap: false,
    roughnessMapMean: 0.9001,
    metalnessMapMean: 1,
  }),
  paving: Object.freeze({
    id: 'paving',
    normalScale: 0.45,
    aoIntensity: 0.5,
    useMetalnessMap: false,
    roughnessMapMean: 0.8779,
    metalnessMapMean: 1,
  }),
  wood: Object.freeze({
    id: 'wood',
    normalScale: 0.55,
    aoIntensity: 0.48,
    useMetalnessMap: false,
    roughnessMapMean: 0.8838,
    metalnessMapMean: 1,
  }),
  metal: Object.freeze({
    id: 'metal',
    normalScale: 0.5,
    aoIntensity: 0.4,
    useMetalnessMap: true,
    roughnessMapMean: 0.9474,
    metalnessMapMean: 0.9394,
  }),
  fabric: Object.freeze({
    id: 'fabric',
    normalScale: 0.45,
    aoIntensity: 0.45,
    useMetalnessMap: false,
    roughnessMapMean: 0.9769,
    metalnessMapMean: 1,
  }),
});

const MATERIAL_NAME_PBR_FALLBACK = Object.freeze({
  'Coco | bronze': 'metal',
  'Coco | verdigris': 'metal',
  'Coco | iron': 'metal',
  'Coco | gold': 'metal',
  'Coco | wood-dark': 'wood',
  'Coco | wood-floor': 'wood',
  'Coco | carpet': 'fabric',
  'Coco | VCol_PBR_Front_plaster_r84_m0': 'plaster',
  'Coco | VCol_PBR_Front_paving_r72_m0': 'paving',
  'Coco | VCol_PBR_Front_masonry_r88_m0': 'masonry',
  'Coco | VCol_PBR_Front_plaster_r84_m100': 'plaster',
  'Coco | VCol_PBR_Front_paving_r72_m100': 'paving',
  'Coco | VCol_PBR_Front_masonry_r88_m100': 'masonry',
  'Coco | VCol_PBR_Front_plaster_r80_m0': 'plaster',
  'Coco | VCol_PBR_Front_paving_r80_m0': 'paving',
  'Coco | VCol_PBR_Front_masonry_r80_m0': 'masonry',
  'Coco | VCol_PBR_Front_plaster_r80_m100': 'plaster',
  'Coco | VCol_PBR_Front_paving_r80_m100': 'paving',
  'Coco | VCol_PBR_Front_masonry_r80_m100': 'masonry',
  'Coco | VCol_PBR_Front_r80_m0_plaster': 'plaster',
  'Coco | VCol_PBR_Front_r80_m0_paving': 'paving',
  'Coco | VCol_PBR_Front_r80_m0_masonry': 'masonry',
  'Coco | VCol_PBR_Front_r80_m100_plaster': 'plaster',
  'Coco | VCol_PBR_Front_r80_m100_paving': 'paving',
  'Coco | VCol_PBR_Front_r80_m100_masonry': 'masonry',
});

export function resolveMaterialPbrSet(material) {
  if (!material?.isMeshStandardMaterial) return null;
  const fromUserData = material.userData?.pbrSet;
  if (typeof fromUserData === 'string' && Object.hasOwn(CITY_PBR_SETS, fromUserData)) {
    return fromUserData;
  }
  const fallback = MATERIAL_NAME_PBR_FALLBACK[material.name];
  return fallback && Object.hasOwn(CITY_PBR_SETS, fallback) ? fallback : null;
}

export function clampTextureAnisotropy(requested, renderer = null) {
  const cap =
    typeof renderer?.capabilities?.getMaxAnisotropy === 'function'
      ? renderer.capabilities.getMaxAnisotropy()
      : 16;
  const safeCap = Number.isFinite(cap) && cap >= 1 ? cap : 1;
  const safeReq = Number.isFinite(requested) && requested >= 1 ? requested : 1;
  return Math.max(1, Math.min(safeReq, safeCap));
}

export function configurePbrTexture(texture, { colorSpace, anisotropy, channel = 0 } = {}) {
  if (!texture) return texture;
  texture.colorSpace = colorSpace ?? THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = Math.max(1, anisotropy ?? 1);
  texture.channel = channel;
  texture.needsUpdate = true;
  return texture;
}

const PBR_WORLD_UV_INV_SCALE = '0.5';

const PBR_WORLD_POS_PARS = /* glsl */ `#include <common>
varying vec3 vCocoWorldPos;`;

const PBR_WORLD_POS_VERTEX = /* glsl */ `#include <project_vertex>
vec4 cocoWorldPos = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  cocoWorldPos = batchingMatrix * cocoWorldPos;
#endif
#ifdef USE_INSTANCING
  cocoWorldPos = instanceMatrix * cocoWorldPos;
#endif
cocoWorldPos = modelMatrix * cocoWorldPos;
vCocoWorldPos = cocoWorldPos.xyz;`;

const PBR_WORLD_UV_PREAMBLE = /* glsl */ `vec3 cocoGeoN = cross( dFdx( vCocoWorldPos ), dFdy( vCocoWorldPos ) );
float cocoGeoLenSq = dot( cocoGeoN, cocoGeoN );
vec3 cocoWorldN = cocoGeoLenSq > 1e-12 ? cocoGeoN * inversesqrt( cocoGeoLenSq ) : vec3( 0.0, 1.0, 0.0 );
vec3 cocoAbsN = abs( cocoWorldN );
vec2 cocoWorldUv;
vec3 cocoWorldT;
vec3 cocoWorldB;
if ( cocoAbsN.y >= cocoAbsN.x && cocoAbsN.y >= cocoAbsN.z ) {
  cocoWorldUv = vec2( vCocoWorldPos.x, -vCocoWorldPos.z ) * ${PBR_WORLD_UV_INV_SCALE};
  cocoWorldT = vec3( 1.0, 0.0, 0.0 );
  cocoWorldB = vec3( 0.0, 0.0, -1.0 );
} else if ( cocoAbsN.x >= cocoAbsN.z ) {
  cocoWorldUv = vec2( -vCocoWorldPos.z, vCocoWorldPos.y ) * ${PBR_WORLD_UV_INV_SCALE};
  cocoWorldT = vec3( 0.0, 0.0, -1.0 );
  cocoWorldB = vec3( 0.0, 1.0, 0.0 );
} else {
  cocoWorldUv = vec2( vCocoWorldPos.x, vCocoWorldPos.y ) * ${PBR_WORLD_UV_INV_SCALE};
  cocoWorldT = vec3( 1.0, 0.0, 0.0 );
  cocoWorldB = vec3( 0.0, 1.0, 0.0 );
}`;

const PBR_WORLD_MAP_FRAGMENT = /* glsl */ `${PBR_WORLD_UV_PREAMBLE}
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, cocoWorldUv );
  #ifdef DECODE_VIDEO_TEXTURE
    sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
  #endif
  diffuseColor *= sampledDiffuseColor;
#endif`;

const PBR_WORLD_MAP_MACRO_FRAGMENT = /* glsl */ `${PBR_WORLD_MAP_FRAGMENT}
#ifdef USE_MAP
  float cocoMacroA = sin( cocoWorldUv.x * 0.43 + cocoWorldUv.y * 0.29 ) * cos( cocoWorldUv.x * 0.19 - cocoWorldUv.y * 0.37 );
  float cocoMacroB = sin( cocoWorldUv.x * 1.13 - cocoWorldUv.y * 0.83 ) * 0.5;
  float cocoMacroMod = 1.0 + clamp( ( cocoMacroA * 0.65 + cocoMacroB * 0.35 ) * 0.065, -0.075, 0.075 );
  diffuseColor.rgb *= cocoMacroMod;
#endif`;

const PBR_WORLD_ROUGHNESS_FRAGMENT = /* glsl */ `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = texture2D( roughnessMap, cocoWorldUv );
  roughnessFactor *= texelRoughness.g;
#endif`;

const PBR_WORLD_METALNESS_FRAGMENT = /* glsl */ `float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
  vec4 texelMetalness = texture2D( metalnessMap, cocoWorldUv );
  metalnessFactor *= texelMetalness.b;
#endif`;

const PBR_WORLD_NORMAL_MAPS_FRAGMENT = /* glsl */ `#ifdef USE_NORMALMAP_OBJECTSPACE
  normal = texture2D( normalMap, cocoWorldUv ).xyz * 2.0 - 1.0;
  #ifdef FLIP_SIDED
    normal = - normal;
  #endif
  #ifdef DOUBLE_SIDED
    normal = normal * faceDirection;
  #endif
  normal = normalize( normalMatrix * normal );
#elif defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 mapN = texture2D( normalMap, cocoWorldUv ).xyz * 2.0 - 1.0;
  #if defined( USE_PACKED_NORMALMAP )
    mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
  #endif
  mapN.xy *= normalScale;
  vec3 cocoViewT = ( viewMatrix * vec4( cocoWorldT, 0.0 ) ).xyz;
  vec3 cocoViewB = ( viewMatrix * vec4( cocoWorldB, 0.0 ) ).xyz;
  cocoViewT = cocoViewT - normal * dot( cocoViewT, normal );
  cocoViewB = cocoViewB - normal * dot( cocoViewB, normal );
  float cocoTLenSq = dot( cocoViewT, cocoViewT );
  float cocoBLenSq = dot( cocoViewB, cocoViewB );
  cocoViewT = cocoTLenSq > 1e-8 ? cocoViewT * inversesqrt( cocoTLenSq ) : vec3( 1.0, 0.0, 0.0 );
  cocoViewB = cocoBLenSq > 1e-8 ? cocoViewB * inversesqrt( cocoBLenSq ) : vec3( 0.0, 1.0, 0.0 );
  normal = normalize( mat3( cocoViewT, cocoViewB, normal ) * mapN );
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`;

const PBR_WORLD_AO_FRAGMENT = /* glsl */ `#ifdef USE_AOMAP
  float cocoPbrLuma = dot( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) );
  float cocoPbrShadowProtect = smoothstep( 0.005, 0.028, cocoPbrLuma );
  float ambientOcclusion = ( texture2D( aoMap, cocoWorldUv ).r - 1.0 ) * ( aoMapIntensity * cocoPbrShadowProtect ) + 1.0;
  #if defined( STANDARD )
    reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( ambientOcclusion, material.diffuseContribution );
  #else
    reflectedLight.indirectDiffuse *= ambientOcclusion;
  #endif
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= computeSpecularOcclusion( saturate( dot( geometryClearcoatNormal, geometryViewDir ) ), ambientOcclusion, material.clearcoatRoughness );
  #endif
  #if defined( USE_SHEEN )
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( STANDARD )
    float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    float specularOcclusion = computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
    reflectedLight.indirectSpecular *= computeMultiBounceOcclusion( specularOcclusion, material.specularColorBlended );
  #endif
#endif`;

/**
 * Projects PBR textures in world space using box-axis UVs (2.0 m/tile) and an
 * analytic axis-aligned tangent frame, eliminating vertex TEXCOORD_0 quantization
 * collapse while optionally adding subtle macro-scale albedo variation.
 */
export function applyPbrWorldSpaceShader(
  material,
  { macroVariation = true, contactAo = true } = {},
) {
  if (!material || material.userData?.pbrWorldSpaceShaderApplied) return material;
  const cacheToken = macroVariation ? 'city-pbr-macro' : 'city-pbr-world-uv';
  const prevBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => {
    const base =
      prevCacheKey && prevCacheKey !== THREE.Material.prototype.customProgramCacheKey
        ? prevCacheKey.call(material)
        : '';
    return base ? `${base}|${cacheToken}` : cacheToken;
  };
  material.onBeforeCompile = (shader, renderer) => {
    if (prevBeforeCompile && prevBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevBeforeCompile.call(material, shader, renderer);
    }
    if (typeof shader.vertexShader === 'string') {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', PBR_WORLD_POS_PARS)
        .replace('#include <project_vertex>', PBR_WORLD_POS_VERTEX);
    }
    if (typeof shader.fragmentShader === 'string') {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', PBR_WORLD_POS_PARS)
        .replace(
          '#include <map_fragment>',
          macroVariation ? PBR_WORLD_MAP_MACRO_FRAGMENT : PBR_WORLD_MAP_FRAGMENT,
        )
        .replace('#include <roughnessmap_fragment>', PBR_WORLD_ROUGHNESS_FRAGMENT)
        .replace('#include <metalnessmap_fragment>', PBR_WORLD_METALNESS_FRAGMENT)
        .replace('#include <normal_fragment_maps>', PBR_WORLD_NORMAL_MAPS_FRAGMENT)
        .replace('#include <aomap_fragment>', PBR_WORLD_AO_FRAGMENT);
    }
  };
  material.userData = {
    ...material.userData,
    pbrWorldSpaceShaderApplied: true,
    ...(macroVariation ? { pbrMacroShaderApplied: true } : {}),
  };
  if (contactAo) {
    applyContactAoEdgeWearShader(material, { mode: 'world-terrace' });
  }
  return material;
}

/**
 * Mitigates visible tiling repetition on large facades, roads, and plazas via a
 * world-space box-projected PBR shader with macro-scale UV interference modulation.
 */
export function applyPbrMacroVariationShader(material) {
  return applyPbrWorldSpaceShader(material, { macroVariation: true });
}

export const CITY_PBR_TEXTURE_SIZE = 256;

const TAU = Math.PI * 2;
const cachedPbrBuffers = new Map();

function clamp01(x) {
  return Math.max(0, Math.min(1, x));
}

function toByte(x) {
  return Math.round(clamp01(x) * 255);
}

function linearToSrgb(c) {
  const v = clamp01(c);
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
}

function hash2(ix, iy, periodX, periodY, seed) {
  const x = ((ix % periodX) + periodX) % periodX;
  const y = ((iy % periodY) + periodY) % periodY;
  const n = Math.sin((x + seed * 17.3) * 127.1 + (y + seed * 31.7) * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function createNoiseGrid(period, seed) {
  const grid = new Float32Array(period * period);
  for (let y = 0; y < period; y++) {
    const row = y * period;
    for (let x = 0; x < period; x++) {
      grid[row + x] = hash2(x, y, period, period, seed);
    }
  }
  return { period, grid };
}

function sampleNoiseGrid(layer, u, v) {
  const { period, grid } = layer;
  const px = u * period;
  const py = v * period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % period) + period) % period;
  const y0 = ((iy % period) + period) % period;
  const x1 = x0 + 1 < period ? x0 + 1 : 0;
  const y1 = y0 + 1 < period ? y0 + 1 : 0;
  const row0 = y0 * period;
  const row1 = y1 * period;
  const a = grid[row0 + x0];
  const b = grid[row0 + x1];
  const c = grid[row1 + x0];
  const d = grid[row1 + x1];
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

function createFbmSampler(basePeriod, octaves, seed) {
  const layers = [];
  let period = basePeriod;
  let norm = 0;
  let amp = 0.5;
  for (let o = 0; o < octaves; o++) {
    layers.push({ grid: createNoiseGrid(period, seed + o * 13), amp });
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  const invNorm = 1 / norm;
  return (u, v) => {
    let total = 0;
    for (let i = 0; i < layers.length; i++) {
      total += layers[i].amp * sampleNoiseGrid(layers[i].grid, u, v);
    }
    return total * invNorm;
  };
}

const PBR_SLICE_BUDGET_MS = 8;

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function yieldMainThread() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function fillNormalRow(y, size, heights, strength, normalData) {
  const ym = (y - 1 + size) % size;
  const yp = y + 1 < size ? y + 1 : 0;
  const rowM = ym * size;
  const row = y * size;
  const rowP = yp * size;
  for (let x = 0; x < size; x++) {
    const xm = (x - 1 + size) % size;
    const xp = x + 1 < size ? x + 1 : 0;
    const dx =
      (heights[rowM + xp] +
        2 * heights[row + xp] +
        heights[rowP + xp] -
        (heights[rowM + xm] + 2 * heights[row + xm] + heights[rowP + xm])) *
      strength;
    const dy =
      (heights[rowP + xm] +
        2 * heights[rowP + x] +
        heights[rowP + xp] -
        (heights[rowM + xm] + 2 * heights[rowM + x] + heights[rowM + xp])) *
      strength;
    // Top-down row layout paired with texture.flipY = true maps +V upward,
    // so upright OpenGL tangent-space normals encode ny = +dy.
    const nx = -dx;
    const ny = dy;
    const invLen = 1 / Math.hypot(nx, ny, 1);
    const base = (row + x) * 4;
    normalData[base] = toByte(nx * invLen * 0.5 + 0.5);
    normalData[base + 1] = toByte(ny * invLen * 0.5 + 0.5);
    normalData[base + 2] = toByte(invLen * 0.5 + 0.5);
    normalData[base + 3] = 255;
  }
}

function buildNormalDataFromHeights(heights, size, strength) {
  const normalData = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    fillNormalRow(y, size, heights, strength, normalData);
  }
  return normalData;
}

async function buildNormalDataFromHeightsAsync(
  heights,
  size,
  strength,
  {
    sliceBudgetMs = PBR_SLICE_BUDGET_MS,
    isCancelled = () => false,
    yieldSlice = yieldMainThread,
    sliceState = { start: nowMs() },
  } = {},
) {
  const normalData = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    if (nowMs() - sliceState.start >= sliceBudgetMs) {
      await yieldSlice();
      if (isCancelled()) return null;
      sliceState.start = nowMs();
    }
    fillNormalRow(y, size, heights, strength, normalData);
  }
  return normalData;
}

function createRecipeSampler(setId) {
  switch (setId) {
    case 'plaster': {
      const macroFbm = createFbmSampler(4, 4, 101);
      const trowelFbm = createFbmSampler(8, 3, 211);
      const grainFbm = createFbmSampler(32, 2, 307);
      return {
        normalStrength: 1.4,
        sample(u, v, out) {
          const macro = macroFbm(u, v);
          const trowel = trowelFbm(u + 0.17 * Math.sin(v * TAU * 2), v);
          const grain = grainFbm(u, v);
          const h = 0.55 * trowel + 0.3 * macro + 0.15 * grain;
          const lum = 0.955 + 0.045 * (macro * 0.6 + trowel * 0.4) - 0.015 * (1 - grain);
          const warm = 0.008 * (macro - 0.5);
          out[0] = lum + warm;
          out[1] = lum;
          out[2] = lum - warm * 0.7;
          out[3] = h;
          out[4] = 0.86 + 0.14 * h;
          out[5] = 0.9 + 0.1 * (1 - trowel * 0.5);
          out[6] = 0;
        },
      };
    }
    case 'masonry': {
      const stoneFbm = createFbmSampler(16, 3, 503);
      const microFbm = createFbmSampler(32, 2, 601);
      return {
        normalStrength: 3.2,
        sample(u, v, out) {
          const rows = 8;
          const cols = 4;
          const ry = v * rows;
          const row = Math.floor(ry);
          const fy = ry - row;
          const stagger = (row & 1) === 1 ? 0.5 : 0;
          const rx = u * cols + stagger;
          const col = Math.floor(rx);
          const fx = rx - col;
          const jy = Math.min(fy, 1 - fy);
          const jx = Math.min(fx, 1 - fx);
          const edgeY = clamp01((jy - 0.0425) / 0.0595);
          const edgeX = clamp01((jx - 0.0225) / 0.0315);
          const brickMask = edgeX * edgeY;
          const blockTint = hash2(col, row, cols, rows, 409);
          const stoneTex = stoneFbm(u, v);
          const micro = microFbm(u, v);
          const h =
            brickMask * (0.55 + 0.25 * stoneTex + 0.12 * micro + 0.08 * blockTint) +
            (1 - brickMask) * (0.12 * micro);
          const lum =
            brickMask * (0.958 + 0.028 * blockTint + 0.014 * stoneTex) +
            (1 - brickMask) * (0.865 + 0.035 * micro);
          out[0] = lum;
          out[1] = lum * 0.996;
          out[2] = lum * 0.99;
          out[3] = h;
          out[4] = 0.52 + 0.48 * brickMask * (0.88 + 0.12 * stoneTex);
          out[5] = 1 - 0.16 * brickMask * (0.6 + 0.4 * stoneTex);
          out[6] = 0;
        },
      };
    }
    case 'paving': {
      const surfaceFbm = createFbmSampler(12, 3, 809);
      const gritFbm = createFbmSampler(32, 2, 907);
      return {
        normalStrength: 3.6,
        sample(u, v, out) {
          const rows = 6;
          const cols = 6;
          const ry = v * rows;
          const row = Math.floor(ry);
          const fy = ry - row;
          const stagger = (row & 1) === 1 ? 0.5 : 0;
          const rx = u * cols + stagger;
          const col = Math.floor(rx);
          const fx = rx - col;
          const dx = Math.abs(fx - 0.5) * 2;
          const dy = Math.abs(fy - 0.5) * 2;
          const dist = (dx ** 4 + dy ** 4) ** 0.25;
          const stoneMask = clamp01((0.92 - dist) / 0.14);
          const cellVar = hash2(col, row, cols, rows, 709);
          const surface = surfaceFbm(u, v);
          const grit = gritFbm(u, v);
          const dScaled = Math.min(1, dist * 0.95);
          const pillow = Math.sqrt(Math.max(0, 1 - dScaled * dScaled));
          const h =
            stoneMask * (0.48 + 0.28 * pillow + 0.16 * surface + 0.08 * grit) +
            (1 - stoneMask) * (0.1 * grit);
          const lum =
            stoneMask * (0.962 + 0.026 * cellVar + 0.012 * surface) +
            (1 - stoneMask) * (0.875 + 0.03 * grit);
          out[0] = lum * 1.004;
          out[1] = lum;
          out[2] = lum * 0.992;
          out[3] = h;
          out[4] = 0.46 + 0.54 * stoneMask * (0.85 + 0.15 * pillow);
          out[5] = 1 - 0.2 * stoneMask * (0.55 + 0.45 * pillow);
          out[6] = 0;
        },
      };
    }
    case 'wood': {
      const warpFbm = createFbmSampler(4, 3, 1103);
      const fibersFbm = createFbmSampler(8, 3, 1217);
      const fineFbm = createFbmSampler(16, 2, 1301);
      return {
        normalStrength: 2.4,
        sample(u, v, out) {
          const planks = 6;
          const py = v * planks;
          const plankId = Math.floor(py);
          const fy = py - plankId;
          const seam = clamp01((Math.min(fy, 1 - fy) - 0.018) / 0.035);
          const plankVar = hash2(plankId, 0, planks, 1, 1013);
          const warp = warpFbm(u, v * 2) * 0.35;
          const rings = 0.5 + 0.5 * Math.sin((v * 18 + warp * 5 + plankVar * 3.1) * TAU);
          const fibers = fibersFbm(u, v * 4);
          const fine = fineFbm(u, v * 8);
          const h = seam * (0.52 + 0.24 * rings + 0.16 * fibers + 0.08 * fine) + (1 - seam) * 0.08;
          const lum =
            seam * (0.945 + 0.03 * plankVar + 0.02 * rings + 0.01 * fibers) + (1 - seam) * 0.82;
          out[0] = lum * 1.008;
          out[1] = lum * 0.997;
          out[2] = lum * 0.982;
          out[3] = h;
          out[4] = 0.5 + 0.5 * seam * (0.88 + 0.12 * rings);
          out[5] = 1 - 0.18 * seam * (0.4 + 0.6 * rings);
          out[6] = 0;
        },
      };
    }
    case 'metal': {
      const hammerFbm = createFbmSampler(8, 4, 1409);
      const brushFbm = createFbmSampler(8, 3, 1511);
      const patinaFbm = createFbmSampler(4, 3, 1601);
      return {
        normalStrength: 1.8,
        sample(u, v, out) {
          const hammer = hammerFbm(u, v);
          const brush = brushFbm(u * 4, v);
          const patina = patinaFbm(u, v);
          const h = 0.5 * hammer + 0.35 * brush + 0.15 * patina;
          const lum = 0.945 + 0.04 * hammer + 0.015 * brush - 0.018 * (1 - patina);
          out[0] = lum;
          out[1] = lum;
          out[2] = lum * 1.004;
          out[3] = h;
          out[4] = 0.78 + 0.22 * h;
          out[5] = 0.76 + 0.18 * (1 - patina * 0.7) + 0.06 * (1 - brush);
          out[6] = 0.82 + 0.18 * patina;
        },
      };
    }
    case 'fabric': {
      const softFbm = createFbmSampler(8, 3, 1709);
      return {
        normalStrength: 2.0,
        sample(u, v, out) {
          const cycles = 16;
          const warp = 0.5 + 0.5 * Math.sin(u * cycles * TAU);
          const weft = 0.5 + 0.5 * Math.sin(v * cycles * TAU);
          const blend = 0.5 + 0.5 * Math.sin(u * cycles * Math.PI) * Math.sin(v * cycles * Math.PI);
          const warpDom = warp * 0.7 + weft * 0.3;
          const weftDom = weft * 0.7 + warp * 0.3;
          const weave = warpDom + (weftDom - warpDom) * blend;
          const soft = softFbm(u, v);
          const h = 0.65 * weave + 0.35 * soft;
          const lum = 0.94 + 0.04 * weave + 0.02 * soft;
          out[0] = lum;
          out[1] = lum;
          out[2] = lum;
          out[3] = h;
          out[4] = 0.72 + 0.28 * weave;
          out[5] = 0.9 + 0.1 * (1 - soft * 0.5);
          out[6] = 0;
        },
      };
    }
    default:
      return null;
  }
}

function samplePbrRow(
  recipe,
  y,
  size,
  out,
  albedoData,
  needAlbedo,
  includePbrMaps,
  heights,
  aoValues,
  roughValues,
  metalValues,
  maxState,
) {
  const v = y / size;
  const rowOffset = y * size;
  for (let x = 0; x < size; x++) {
    const u = x / size;
    recipe.sample(u, v, out);
    const idx = rowOffset + x;
    if (needAlbedo) {
      const base = idx * 4;
      albedoData[base] = toByte(linearToSrgb(out[0]));
      albedoData[base + 1] = toByte(linearToSrgb(out[1]));
      albedoData[base + 2] = toByte(linearToSrgb(out[2]));
      albedoData[base + 3] = 255;
    }
    if (includePbrMaps) {
      heights[idx] = out[3];
      aoValues[idx] = out[4];
      roughValues[idx] = out[5];
      metalValues[idx] = out[6];
      if (out[5] > maxState.maxRough) maxState.maxRough = out[5];
      if (out[6] > maxState.maxMetal) maxState.maxMetal = out[6];
    }
  }
}

function fillOrmRow(y, size, aoValues, roughValues, metalValues, roughScale, metalScale, ormData) {
  const rowOffset = y * size;
  for (let x = 0; x < size; x++) {
    const i = rowOffset + x;
    const base = i * 4;
    ormData[base] = toByte(aoValues[i]);
    ormData[base + 1] = toByte(roughValues[i] * roughScale);
    ormData[base + 2] = toByte(metalValues[i] * metalScale);
    ormData[base + 3] = 255;
  }
}

function getOrSynthesizePbrBuffers(
  setId,
  { size = CITY_PBR_TEXTURE_SIZE, includePbrMaps = true } = {},
) {
  const cacheKey = `${setId}:${size}`;
  const cached = cachedPbrBuffers.get(cacheKey);
  if (cached && (!includePbrMaps || (cached.normalData && cached.ormData))) {
    return cached;
  }

  const recipe = createRecipeSampler(setId);
  if (!recipe) return null;

  const pixelCount = size * size;
  const albedoData = cached?.albedoData ?? new Uint8Array(pixelCount * 4);
  const needAlbedo = !cached?.albedoData;
  const heights = includePbrMaps ? new Float32Array(pixelCount) : null;
  const aoValues = includePbrMaps ? new Float32Array(pixelCount) : null;
  const roughValues = includePbrMaps ? new Float32Array(pixelCount) : null;
  const metalValues = includePbrMaps ? new Float32Array(pixelCount) : null;
  const out = new Float64Array(7);
  const maxState = { maxRough: 0, maxMetal: 0 };

  for (let y = 0; y < size; y++) {
    samplePbrRow(
      recipe,
      y,
      size,
      out,
      albedoData,
      needAlbedo,
      includePbrMaps,
      heights,
      aoValues,
      roughValues,
      metalValues,
      maxState,
    );
  }

  let normalData = cached?.normalData ?? null;
  let ormData = cached?.ormData ?? null;
  if (includePbrMaps) {
    const roughScale = maxState.maxRough > 0 ? 1 / maxState.maxRough : 1;
    const metalScale = maxState.maxMetal > 0 ? 1 / maxState.maxMetal : 1;
    ormData = new Uint8Array(pixelCount * 4);
    for (let y = 0; y < size; y++) {
      fillOrmRow(y, size, aoValues, roughValues, metalValues, roughScale, metalScale, ormData);
    }
    normalData = buildNormalDataFromHeights(heights, size, recipe.normalStrength);
  }

  const entry = { size, albedoData, normalData, ormData };
  cachedPbrBuffers.set(cacheKey, entry);
  return entry;
}

async function getOrSynthesizePbrBuffersAsync(
  setId,
  {
    size = CITY_PBR_TEXTURE_SIZE,
    includePbrMaps = true,
    sliceBudgetMs = PBR_SLICE_BUDGET_MS,
    isCancelled = () => false,
    yieldSlice = yieldMainThread,
    sliceState = { start: nowMs() },
  } = {},
) {
  if (isCancelled()) return null;
  const cacheKey = `${setId}:${size}`;
  const cached = cachedPbrBuffers.get(cacheKey);
  if (cached && (!includePbrMaps || (cached.normalData && cached.ormData))) {
    return cached;
  }

  const recipe = createRecipeSampler(setId);
  if (!recipe) return null;

  const pixelCount = size * size;
  const albedoData = cached?.albedoData ?? new Uint8Array(pixelCount * 4);
  const needAlbedo = !cached?.albedoData;
  const heights = includePbrMaps ? new Float32Array(pixelCount) : null;
  const aoValues = includePbrMaps ? new Float32Array(pixelCount) : null;
  const roughValues = includePbrMaps ? new Float32Array(pixelCount) : null;
  const metalValues = includePbrMaps ? new Float32Array(pixelCount) : null;
  const out = new Float64Array(7);
  const maxState = { maxRough: 0, maxMetal: 0 };

  for (let y = 0; y < size; y++) {
    if (nowMs() - sliceState.start >= sliceBudgetMs) {
      await yieldSlice();
      if (isCancelled()) return null;
      sliceState.start = nowMs();
    }
    samplePbrRow(
      recipe,
      y,
      size,
      out,
      albedoData,
      needAlbedo,
      includePbrMaps,
      heights,
      aoValues,
      roughValues,
      metalValues,
      maxState,
    );
  }

  let normalData = cached?.normalData ?? null;
  let ormData = cached?.ormData ?? null;
  if (includePbrMaps) {
    const roughScale = maxState.maxRough > 0 ? 1 / maxState.maxRough : 1;
    const metalScale = maxState.maxMetal > 0 ? 1 / maxState.maxMetal : 1;
    ormData = new Uint8Array(pixelCount * 4);
    for (let y = 0; y < size; y++) {
      if (nowMs() - sliceState.start >= sliceBudgetMs) {
        await yieldSlice();
        if (isCancelled()) return null;
        sliceState.start = nowMs();
      }
      fillOrmRow(y, size, aoValues, roughValues, metalValues, roughScale, metalScale, ormData);
    }
    normalData = await buildNormalDataFromHeightsAsync(heights, size, recipe.normalStrength, {
      sliceBudgetMs,
      isCancelled,
      yieldSlice,
      sliceState,
    });
    if (!normalData || isCancelled()) return null;
  }

  if (isCancelled()) return null;
  const entry = { size, albedoData, normalData, ormData };
  cachedPbrBuffers.set(cacheKey, entry);
  return entry;
}

function createPbrDataTexture(data, size) {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.flipY = true;
  return texture;
}

/**
 * Clears cached CPU-side procedural PBR buffers so subsequent synthesis calls
 * perform a full cold procedural pass (used by startup benchmarks and tests).
 */
export function clearCityPbrBufferCache() {
  cachedPbrBuffers.clear();
}

/**
 * Synthesizes (or retrieves from session cache) procedural PBR DataTextures for a city set.
 */
export function synthesizeCityPbrSet(
  setId,
  { size = CITY_PBR_TEXTURE_SIZE, includePbrMaps = true } = {},
) {
  const buffers = getOrSynthesizePbrBuffers(setId, { size, includePbrMaps });
  if (!buffers) return null;
  return {
    albedo: createPbrDataTexture(buffers.albedoData, buffers.size),
    normal: includePbrMaps ? createPbrDataTexture(buffers.normalData, buffers.size) : null,
    orm: includePbrMaps ? createPbrDataTexture(buffers.ormData, buffers.size) : null,
  };
}

/**
 * Asynchronously synthesizes (or retrieves from session cache) procedural PBR DataTextures
 * in row-chunked main-thread slices, aborting cleanly when cancelled.
 */
export async function synthesizeCityPbrSetAsync(
  setId,
  {
    size = CITY_PBR_TEXTURE_SIZE,
    includePbrMaps = true,
    sliceBudgetMs = PBR_SLICE_BUDGET_MS,
    isCancelled = () => false,
    yieldSlice = yieldMainThread,
    sliceState = { start: nowMs() },
  } = {},
) {
  const buffers = await getOrSynthesizePbrBuffersAsync(setId, {
    size,
    includePbrMaps,
    sliceBudgetMs,
    isCancelled,
    yieldSlice,
    sliceState,
  });
  if (!buffers || isCancelled()) return null;
  return {
    albedo: createPbrDataTexture(buffers.albedoData, buffers.size),
    normal: includePbrMaps ? createPbrDataTexture(buffers.normalData, buffers.size) : null,
    orm: includePbrMaps ? createPbrDataTexture(buffers.ormData, buffers.size) : null,
  };
}

export function createCityPbrManager({
  renderer = null,
  maxAnisotropy = 8,
  synthesizeSet = null,
  softwareRenderer = false,
  textureSize = CITY_PBR_TEXTURE_SIZE,
  sliceBudgetMs = PBR_SLICE_BUDGET_MS,
  yieldSlice = yieldMainThread,
  isContextLost = () => false,
} = {}) {
  const loadedSets = new Map();
  const allTextures = new Set();
  const resolveAnisotropy = (requested) =>
    softwareRenderer ? 1 : clampTextureAnisotropy(requested, renderer);
  let currentAnisotropy = resolveAnisotropy(maxAnisotropy);
  let disposed = false;
  let generation = 0;

  const generateSet = (setId, { isCancelled, sliceState }) => {
    const includePbrMaps = !softwareRenderer;
    if (typeof synthesizeSet === 'function') {
      return Promise.resolve(synthesizeSet(setId, { includePbrMaps, size: textureSize }));
    }
    return synthesizeCityPbrSetAsync(setId, {
      includePbrMaps,
      size: textureSize,
      sliceBudgetMs,
      isCancelled,
      yieldSlice,
      sliceState,
    });
  };

  async function loadSet(setId, sliceState) {
    if (disposed || isContextLost()) return null;
    if (loadedSets.has(setId)) return loadedSets.get(setId);
    const spec = CITY_PBR_SETS[setId];
    if (!spec) return null;

    const currentGen = generation;
    const isCancelled = () => disposed || currentGen !== generation || isContextLost();

    const promise = generateSet(setId, { isCancelled, sliceState })
      .then((generated) => {
        if (!generated?.albedo) {
          if (loadedSets.get(setId) === promise) loadedSets.delete(setId);
          return null;
        }
        const { albedo, normal = null, orm = null } = generated;
        if (isCancelled()) {
          albedo?.dispose?.();
          normal?.dispose?.();
          orm?.dispose?.();
          if (loadedSets.get(setId) === promise) loadedSets.delete(setId);
          return null;
        }
        configurePbrTexture(albedo, {
          colorSpace: THREE.SRGBColorSpace,
          anisotropy: currentAnisotropy,
          channel: 0,
        });
        albedo.name = `CocoPBR_${setId}_albedo`;
        allTextures.add(albedo);

        if (normal) {
          configurePbrTexture(normal, {
            colorSpace: THREE.NoColorSpace,
            anisotropy: currentAnisotropy,
            channel: 0,
          });
          normal.name = `CocoPBR_${setId}_normal`;
          allTextures.add(normal);
        }
        if (orm) {
          configurePbrTexture(orm, {
            colorSpace: THREE.NoColorSpace,
            anisotropy: currentAnisotropy,
            channel: 0,
          });
          orm.name = `CocoPBR_${setId}_orm`;
          allTextures.add(orm);
        }
        return { spec, albedo, normal, orm };
      })
      .catch(() => {
        if (loadedSets.get(setId) === promise) loadedSets.delete(setId);
        return null;
      });

    loadedSets.set(setId, promise);
    return promise;
  }

  return {
    getAnisotropy() {
      return currentAnisotropy;
    },
    getLoadedTextures() {
      return [...allTextures];
    },
    async applyToScene(root) {
      if (disposed || isContextLost() || !root) return { setsLoaded: 0, materialsBound: 0 };
      const currentGen = generation;
      const isCancelled = () => disposed || currentGen !== generation || isContextLost();
      const neededSets = new Set();
      const targetMaterials = new Set();
      root.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          const setId = resolveMaterialPbrSet(mat);
          if (setId) {
            neededSets.add(setId);
            targetMaterials.add(mat);
          }
        }
      });

      if (neededSets.size === 0) return { setsLoaded: 0, materialsBound: 0 };

      const entries = [];
      const sliceState = { start: nowMs() };
      for (const setId of neededSets) {
        if (isCancelled()) return { setsLoaded: 0, materialsBound: 0 };
        const bundle = await loadSet(setId, sliceState);
        if (isCancelled()) return { setsLoaded: 0, materialsBound: 0 };
        entries.push([setId, bundle]);
        if (nowMs() - sliceState.start >= sliceBudgetMs) {
          await yieldSlice();
          if (isCancelled()) return { setsLoaded: 0, materialsBound: 0 };
          sliceState.start = nowMs();
        }
      }
      if (isCancelled()) return { setsLoaded: 0, materialsBound: 0 };

      const resolvedBySet = new Map(entries.filter(([, bundle]) => Boolean(bundle)));
      let materialsBound = 0;

      for (const mat of targetMaterials) {
        const setId = resolveMaterialPbrSet(mat);
        const bundle = resolvedBySet.get(setId);
        if (!bundle) continue;
        const { spec, albedo, normal, orm } = bundle;
        mat.map = albedo;
        if (!softwareRenderer) {
          const baseRoughness =
            typeof mat.userData?.pbrBaseRoughness === 'number'
              ? mat.userData.pbrBaseRoughness
              : mat.roughness;
          const baseMetalness =
            typeof mat.userData?.pbrBaseMetalness === 'number'
              ? mat.userData.pbrBaseMetalness
              : mat.metalness;
          mat.normalMap = normal;
          mat.normalScale = new THREE.Vector2(spec.normalScale, spec.normalScale);
          mat.roughnessMap = orm;
          if (Number.isFinite(baseRoughness) && spec.roughnessMapMean > 0) {
            mat.roughness = Math.min(1, baseRoughness / spec.roughnessMapMean);
          }
          if (spec.useMetalnessMap) {
            mat.metalnessMap = orm;
            if (Number.isFinite(baseMetalness) && spec.metalnessMapMean > 0) {
              mat.metalness = Math.min(1, baseMetalness / spec.metalnessMapMean);
            }
          }
          mat.aoMap = orm;
          mat.aoMapIntensity = spec.aoIntensity;
          applyPbrMacroVariationShader(mat);
          mat.userData = {
            ...mat.userData,
            pbrSet: setId,
            pbrBaseRoughness: baseRoughness,
            pbrBaseMetalness: baseMetalness,
          };
        } else {
          applyPbrWorldSpaceShader(mat, { macroVariation: false });
          mat.userData = { ...mat.userData, pbrSet: setId };
        }
        mat.needsUpdate = true;
        materialsBound += 1;
      }

      return { setsLoaded: resolvedBySet.size, materialsBound };
    },
    setMaxAnisotropy(nextRequested) {
      currentAnisotropy = resolveAnisotropy(nextRequested);
      for (const tex of allTextures) {
        if (tex.anisotropy !== currentAnisotropy) {
          tex.anisotropy = currentAnisotropy;
          tex.needsUpdate = true;
        }
      }
      return currentAnisotropy;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      for (const tex of allTextures) {
        tex?.dispose?.();
      }
      allTextures.clear();
      loadedSets.clear();
    },
  };
}

const sharedRuntimeBundles = new Map();
const sharedRuntimeTextures = new Set();
let sharedRuntimeAnisotropy = getRuntimePbrAnisotropy();
let sharedRuntimeSoftwareRenderer = isRuntimeSoftwareRenderer();

export function getSharedCityPbrAnisotropy() {
  return sharedRuntimeSoftwareRenderer ? 1 : sharedRuntimeAnisotropy;
}

export function setSharedCityPbrAnisotropy(requested, renderer = null) {
  sharedRuntimeAnisotropy = clampTextureAnisotropy(requested, renderer);
  const effective = getSharedCityPbrAnisotropy();
  for (const bundle of sharedRuntimeBundles.values()) {
    const targetAniso = bundle.softwareRenderer ? 1 : effective;
    for (const tex of [bundle.albedo, bundle.normal, bundle.orm]) {
      if (tex && tex.anisotropy !== targetAniso) {
        tex.anisotropy = targetAniso;
        tex.needsUpdate = true;
      }
    }
  }
  return effective;
}

export function getSharedCityPbrSet(
  setId,
  { softwareRenderer = sharedRuntimeSoftwareRenderer, size = CITY_PBR_TEXTURE_SIZE } = {},
) {
  const spec = CITY_PBR_SETS[setId];
  if (!spec) return null;
  const isSw = Boolean(softwareRenderer);
  const key = `${setId}|${isSw ? 'sw' : 'hw'}|${size}`;
  const existing = sharedRuntimeBundles.get(key);
  if (existing) return existing;

  const generated = synthesizeCityPbrSet(setId, {
    size,
    includePbrMaps: !isSw,
  });
  if (!generated?.albedo) return null;

  const targetAniso = isSw ? 1 : getSharedCityPbrAnisotropy();
  const { albedo, normal = null, orm = null } = generated;
  configurePbrTexture(albedo, {
    colorSpace: THREE.SRGBColorSpace,
    anisotropy: targetAniso,
    channel: 0,
  });
  albedo.name = `CocoRuntimePBR_${setId}_albedo`;
  sharedRuntimeTextures.add(albedo);

  if (normal) {
    configurePbrTexture(normal, {
      colorSpace: THREE.NoColorSpace,
      anisotropy: targetAniso,
      channel: 0,
    });
    normal.name = `CocoRuntimePBR_${setId}_normal`;
    sharedRuntimeTextures.add(normal);
  }
  if (orm) {
    configurePbrTexture(orm, {
      colorSpace: THREE.NoColorSpace,
      anisotropy: targetAniso,
      channel: 0,
    });
    orm.name = `CocoRuntimePBR_${setId}_orm`;
    sharedRuntimeTextures.add(orm);
  }

  const bundle = { spec, albedo, normal, orm, softwareRenderer: isSw };
  sharedRuntimeBundles.set(key, bundle);
  return bundle;
}

export function getSharedCityPbrTextures() {
  return [...sharedRuntimeTextures];
}

export function applySharedCityPbrToMaterial(
  material,
  setId,
  {
    worldSpace = true,
    macroVariation = true,
    contactAo = true,
    preserveRoughness = false,
    softwareRenderer = sharedRuntimeSoftwareRenderer,
  } = {},
) {
  if (!material?.isMeshStandardMaterial) return material;
  const isSw = Boolean(softwareRenderer);
  const bundle = getSharedCityPbrSet(setId, { softwareRenderer: isSw });
  if (!bundle) return material;

  const { spec, albedo, normal, orm } = bundle;
  material.map = albedo;
  if (!isSw) {
    const baseRoughness =
      typeof material.userData?.pbrBaseRoughness === 'number'
        ? material.userData.pbrBaseRoughness
        : material.roughness;
    const baseMetalness =
      typeof material.userData?.pbrBaseMetalness === 'number'
        ? material.userData.pbrBaseMetalness
        : material.metalness;
    material.normalMap = normal;
    material.normalScale = new THREE.Vector2(spec.normalScale, spec.normalScale);
    material.roughnessMap = orm;
    if (!preserveRoughness && Number.isFinite(baseRoughness) && spec.roughnessMapMean > 0) {
      material.roughness = Math.min(1, baseRoughness / spec.roughnessMapMean);
    }
    if (spec.useMetalnessMap) {
      material.metalnessMap = orm;
      if (Number.isFinite(baseMetalness) && spec.metalnessMapMean > 0) {
        material.metalness = Math.min(1, baseMetalness / spec.metalnessMapMean);
      }
    }
    material.aoMap = orm;
    material.aoMapIntensity = spec.aoIntensity;
    if (worldSpace) {
      applyPbrWorldSpaceShader(material, { macroVariation, contactAo });
    }
    material.userData = {
      ...material.userData,
      pbrSet: setId,
      pbrBaseRoughness: baseRoughness,
      pbrBaseMetalness: baseMetalness,
    };
  } else {
    material.normalMap = null;
    material.roughnessMap = null;
    material.metalnessMap = null;
    material.aoMap = null;
    if (worldSpace) {
      applyPbrWorldSpaceShader(material, { macroVariation: false, contactAo });
    }
    material.userData = { ...material.userData, pbrSet: setId };
  }
  material.needsUpdate = true;
  return material;
}

export function disposeSharedCityPbrSets() {
  for (const tex of sharedRuntimeTextures) {
    tex?.dispose?.();
  }
  sharedRuntimeTextures.clear();
  sharedRuntimeBundles.clear();
}

registerRuntimePbrAnisotropyListener((anisotropy, softwareRenderer) => {
  sharedRuntimeSoftwareRenderer = Boolean(softwareRenderer);
  setSharedCityPbrAnisotropy(anisotropy);
});
