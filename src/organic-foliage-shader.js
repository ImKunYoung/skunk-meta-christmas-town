import * as THREE from 'three';
import { buildFresnelRimGlsl, FRESNEL_RIM_PRESETS } from './fresnel-rim.js';
import { parseGraphicsPreset } from './graphics.js';
import { detectSharedWorldPosVarying } from './shader-world-pos.js';

export const ORGANIC_PETAL_CACHE_KEY = 'organic-petal-v1';
export const ORGANIC_FOLIAGE_CACHE_KEY = 'organic-foliage-v1';

export const ORGANIC_FOLIAGE_QUALITY = Object.freeze({
  low: Object.freeze({
    detailStrength: 0,
    normalStrength: 0,
    microFadeStart: 10.0,
    microFadeEnd: 36.0,
    macroFadeStart: 45.0,
    macroFadeEnd: 160.0,
  }),
  medium: Object.freeze({
    detailStrength: 0.8,
    normalStrength: 0.24,
    microFadeStart: 14.0,
    microFadeEnd: 56.0,
    macroFadeStart: 65.0,
    macroFadeEnd: 240.0,
  }),
  high: Object.freeze({
    detailStrength: 1.0,
    normalStrength: 0.34,
    microFadeStart: 18.0,
    microFadeEnd: 78.0,
    macroFadeStart: 85.0,
    macroFadeEnd: 320.0,
  }),
});

export const SHARED_ORGANIC_FOLIAGE_UNIFORMS = Object.freeze({
  uOrganicDetailStrength: { value: ORGANIC_FOLIAGE_QUALITY.high.detailStrength },
  uOrganicNormalStrength: { value: ORGANIC_FOLIAGE_QUALITY.high.normalStrength },
  uOrganicMicroFade: {
    value: new THREE.Vector2(
      ORGANIC_FOLIAGE_QUALITY.high.microFadeStart,
      ORGANIC_FOLIAGE_QUALITY.high.microFadeEnd,
    ),
  },
  uOrganicMacroFade: {
    value: new THREE.Vector2(
      ORGANIC_FOLIAGE_QUALITY.high.macroFadeStart,
      ORGANIC_FOLIAGE_QUALITY.high.macroFadeEnd,
    ),
  },
});

export function isOrganicFoliageDetailEnabled(preset = 'high', { softwareRenderer = false } = {}) {
  if (softwareRenderer) return false;
  const key = parseGraphicsPreset(preset);
  const tier = ORGANIC_FOLIAGE_QUALITY[key] ?? ORGANIC_FOLIAGE_QUALITY.high;
  return tier.detailStrength > 0.001 || tier.normalStrength > 0.001;
}

export function syncOrganicFoliageQuality(preset = 'high', { softwareRenderer = false } = {}) {
  const key = parseGraphicsPreset(preset);
  const tier = ORGANIC_FOLIAGE_QUALITY[key] ?? ORGANIC_FOLIAGE_QUALITY.high;
  if (softwareRenderer) {
    SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicDetailStrength.value = 0;
    SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicNormalStrength.value = 0;
  } else {
    SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicDetailStrength.value = tier.detailStrength;
    SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicNormalStrength.value = tier.normalStrength;
  }
  SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicMicroFade.value.set(
    tier.microFadeStart,
    tier.microFadeEnd,
  );
  SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicMacroFade.value.set(
    tier.macroFadeStart,
    tier.macroFadeEnd,
  );
  return tier;
}

const PETAL_MATERIAL_PATTERNS = [
  /^(?:Coco \| )?VCol_Emissive_Double_r(?:58|80)_m(?:0|100)$/,
  /^Merged_Emissive_Double_r(?:58|80)$/,
  /^Coco \| petal[0-5]$/,
];

const DEDICATED_FOLIAGE_PATTERNS = [/^Coco \| leaf$/];

const FOLIAGE_MATERIAL_PATTERNS = [
  /^(?:Coco \| )?VCol_PBR_Front_r80_m(?:0|100)$/,
  /^Merged_PBR_Front_r(?:58|80)$/,
  /^(?:Coco \| )?VCol_PBR_Front_plaster_r84_m0$/,
  ...DEDICATED_FOLIAGE_PATTERNS,
];

function isDedicatedFoliageMaterial(material) {
  const name = typeof material?.name === 'string' ? material.name : '';
  if (!name) return false;
  for (let i = 0; i < DEDICATED_FOLIAGE_PATTERNS.length; i++) {
    if (DEDICATED_FOLIAGE_PATTERNS[i].test(name)) return true;
  }
  return false;
}

/**
 * Classifies a Three.js material as `'petal'`, `'foliage'`, or `null`.
 * Explicitly excludes transparent materials and alebrije wing accents (`r42`).
 */
export function classifyOrganicMaterial(material) {
  if (!material?.isMeshStandardMaterial || material.transparent) {
    return null;
  }
  const name = typeof material.name === 'string' ? material.name : '';
  if (!name) return null;
  for (let i = 0; i < PETAL_MATERIAL_PATTERNS.length; i++) {
    if (PETAL_MATERIAL_PATTERNS[i].test(name)) return 'petal';
  }
  for (let i = 0; i < FOLIAGE_MATERIAL_PATTERNS.length; i++) {
    if (FOLIAGE_MATERIAL_PATTERNS[i].test(name)) return 'foliage';
  }
  return null;
}

function formatGlslFloat(value) {
  return Number(value).toFixed(4);
}

const ARCH_RIM = FRESNEL_RIM_PRESETS.architecture;
const ARCH_RIM_SNIPPET = buildFresnelRimGlsl(ARCH_RIM);
const ARCH_LUMA_START = formatGlslFloat(ARCH_RIM.lumaFadeStart);
const ARCH_LUMA_END = formatGlslFloat(ARCH_RIM.lumaFadeEnd);
const ARCH_MAX_RADIANCE = formatGlslFloat(ARCH_RIM.maxRadiance);
const ARCH_STRENGTH = formatGlslFloat(ARCH_RIM.strength);
const ARCH_POWER = formatGlslFloat(ARCH_RIM.power);
const [ARCH_OR_R, ARCH_OR_G, ARCH_OR_B] = ARCH_RIM.orchidColor.map(formatGlslFloat);
const [ARCH_CY_R, ARCH_CY_G, ARCH_CY_B] = ARCH_RIM.cyanColor.map(formatGlslFloat);

const ORGANIC_NOISE_GLSL = /* glsl */ `float orgHash3( vec3 p ) {
  p = fract( p * 0.1031 );
  p += dot( p, p.yzx + 33.33 );
  return fract( ( p.x + p.y ) * p.z );
}
float orgValueNoise3( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float n000 = orgHash3( i + vec3( 0.0, 0.0, 0.0 ) );
  float n100 = orgHash3( i + vec3( 1.0, 0.0, 0.0 ) );
  float n010 = orgHash3( i + vec3( 0.0, 1.0, 0.0 ) );
  float n110 = orgHash3( i + vec3( 1.0, 1.0, 0.0 ) );
  float n001 = orgHash3( i + vec3( 0.0, 0.0, 1.0 ) );
  float n101 = orgHash3( i + vec3( 1.0, 0.0, 1.0 ) );
  float n011 = orgHash3( i + vec3( 0.0, 1.0, 1.0 ) );
  float n111 = orgHash3( i + vec3( 1.0, 1.0, 1.0 ) );
  float nx00 = mix( n000, n100, f.x );
  float nx10 = mix( n010, n110, f.x );
  float nx01 = mix( n001, n101, f.x );
  float nx11 = mix( n011, n111, f.x );
  float nxy0 = mix( nx00, nx10, f.y );
  float nxy1 = mix( nx01, nx11, f.y );
  return mix( nxy0, nxy1, f.z );
}`;

const PETAL_VERTEX_PARS = /* glsl */ `#include <common>
uniform float uOrganicTime;
uniform float uOrganicSway;
varying vec3 vOrganicWorldPos;`;

const PETAL_VERTEX_MAIN = /* glsl */ `#include <project_vertex>
{
  vec4 orgWorldPos4 = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    orgWorldPos4 = batchingMatrix * orgWorldPos4;
  #endif
  #ifdef USE_INSTANCING
    orgWorldPos4 = instanceMatrix * orgWorldPos4;
  #endif
  orgWorldPos4 = modelMatrix * orgWorldPos4;
  vOrganicWorldPos = orgWorldPos4.xyz;
  float orgSwayAmp = clamp( uOrganicSway, 0.0, 1.0 );
  if ( orgSwayAmp > 0.0001 ) {
    float orgPhaseA = orgWorldPos4.x * 0.42 + orgWorldPos4.z * 0.31 + uOrganicTime * 1.45;
    float orgPhaseB = orgWorldPos4.x * 1.17 - orgWorldPos4.z * 0.93 + orgWorldPos4.y * 0.75 + uOrganicTime * 2.35;
    float orgWaveX = sin( orgPhaseA ) * 0.022 + sin( orgPhaseB ) * 0.011;
    float orgWaveZ = cos( orgPhaseA * 0.87 + 1.3 ) * 0.018 + cos( orgPhaseB * 0.91 ) * 0.009;
    float orgFlutterY = sin( orgPhaseB * 1.25 ) * 0.006;
    orgWorldPos4.xyz += vec3( orgWaveX, orgFlutterY, orgWaveZ ) * orgSwayAmp;
    mvPosition = viewMatrix * orgWorldPos4;
    gl_Position = projectionMatrix * mvPosition;
  }
}`;

const FOLIAGE_WORLD_POS_VERTEX_MAIN = /* glsl */ `{
  vec4 orgWorldPos4 = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    orgWorldPos4 = batchingMatrix * orgWorldPos4;
  #endif
  #ifdef USE_INSTANCING
    orgWorldPos4 = instanceMatrix * orgWorldPos4;
  #endif
  orgWorldPos4 = modelMatrix * orgWorldPos4;
  vOrganicWorldPos = orgWorldPos4.xyz;
}`;

const SHARED_FOLIAGE_MASK_VERTEX_MAIN = /* glsl */ `{
  #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
    vec3 orgVc = vColor.rgb;
    float orgMaxC = max( orgVc.r, max( orgVc.g, orgVc.b ) );
    float orgMinC = min( orgVc.r, min( orgVc.g, orgVc.b ) );
    float orgChroma = orgMaxC - orgMinC;
    float orgSat = orgChroma / max( orgMaxC, 1e-4 );
    float orgHueGOverR = smoothstep( 0.04, 0.10, ( orgVc.g - orgVc.r ) / max( orgChroma, 1e-4 ) );
    float orgHueGOverB = smoothstep( 0.15, 0.38, ( orgVc.g - orgVc.b ) / max( orgChroma, 1e-4 ) );
    float orgChromaGate = smoothstep( 0.05, 0.11, orgChroma ) * smoothstep( 0.38, 0.62, orgSat );
    vOrganicFoliageMask = orgHueGOverR * orgHueGOverB * orgChromaGate;
  #else
    vOrganicFoliageMask = 0.0;
  #endif
}`;

function buildFoliageVertexPars(emitWorldPos, emitMask) {
  const lines = ['#include <common>'];
  if (emitWorldPos) lines.push('varying vec3 vOrganicWorldPos;');
  if (emitMask) lines.push('varying float vOrganicFoliageMask;');
  return lines.join('\n');
}

function buildFoliageVertexMain(emitWorldPos, emitMask) {
  const parts = ['#include <project_vertex>'];
  if (emitWorldPos) parts.push(FOLIAGE_WORLD_POS_VERTEX_MAIN);
  if (emitMask) parts.push(SHARED_FOLIAGE_MASK_VERTEX_MAIN);
  return parts.join('\n');
}

function buildFragmentPars(worldPosVar, emitWorldPos, emitMask) {
  const lines = [
    '#include <common>',
    'uniform float uOrganicDetailStrength;',
    'uniform float uOrganicNormalStrength;',
    'uniform vec2 uOrganicMicroFade;',
    'uniform vec2 uOrganicMacroFade;',
  ];
  if (emitWorldPos) lines.push(`varying vec3 ${worldPosVar};`);
  if (emitMask) lines.push('varying float vOrganicFoliageMask;');
  lines.push(ORGANIC_NOISE_GLSL);
  return lines.join('\n');
}

function buildPetalColorFragment(worldPosVar) {
  return /* glsl */ `#include <color_fragment>
float orgPetalMottle = 0.5;
float orgMicroFade = 0.0;
float orgMicroHeight = 0.0;
if ( uOrganicDetailStrength > 0.001 ) {
  float orgCamDist = length( vViewPosition );
  float orgMacroFade = 1.0 - smoothstep( uOrganicMacroFade.x, uOrganicMacroFade.y, orgCamDist );
  if ( orgMacroFade > 0.001 ) {
    float orgPetalMacro = orgValueNoise3( ${worldPosVar} * 1.35 );
    float orgPetalRaw = orgPetalMacro;
    orgMicroFade = 1.0 - smoothstep( uOrganicMicroFade.x, uOrganicMicroFade.y, orgCamDist );
    if ( orgMicroFade > 0.001 ) {
      float orgPetalMicro = orgValueNoise3( ${worldPosVar} * 5.8 + vec3( 17.3, 9.1, 13.7 ) );
      orgPetalRaw = mix( orgPetalMacro, orgPetalMacro * 0.65 + orgPetalMicro * 0.35, orgMicroFade );
      orgMicroHeight = orgPetalMicro * 0.7 + orgPetalMacro * 0.3;
    }
    orgPetalMottle = mix( 0.5, orgPetalRaw, orgMacroFade * uOrganicDetailStrength );
    vec3 orgPetalTint = mix( vec3( 0.86, 0.78, 0.72 ), vec3( 1.14, 1.04, 0.88 ), orgPetalMottle );
    diffuseColor.rgb *= orgPetalTint;
  }
}`;
}

const PETAL_ROUGHNESS_FRAGMENT = /* glsl */ `#include <roughnessmap_fragment>
if ( uOrganicDetailStrength > 0.001 ) {
  roughnessFactor = clamp( roughnessFactor + ( 0.5 - orgPetalMottle ) * 0.18, 0.32, 0.92 );
}`;

const PETAL_EMISSIVE_FRAGMENT = /* glsl */ `#include <emissivemap_fragment>
if ( uOrganicDetailStrength > 0.001 ) {
  totalEmissiveRadiance *= mix( 0.90, 1.12, orgPetalMottle );
}`;

function buildMicroNormalFragment(masked) {
  const guard = masked
    ? 'orgFoliageMask > 0.001 && uOrganicNormalStrength * orgMicroFade > 0.001'
    : 'uOrganicNormalStrength * orgMicroFade > 0.001';
  const weight = masked
    ? 'uOrganicNormalStrength * orgMicroFade * orgFoliageMask * 0.45'
    : 'uOrganicNormalStrength * orgMicroFade * 0.45';
  return /* glsl */ `if ( ${guard} ) {
  vec3 orgSurfPos = -vViewPosition;
  vec3 orgDpdx = dFdx( orgSurfPos );
  vec3 orgDpdy = dFdy( orgSurfPos );
  float orgDhdx = dFdx( orgMicroHeight );
  float orgDhdy = dFdy( orgMicroHeight );
  vec3 orgR1 = cross( orgDpdy, normal );
  vec3 orgR2 = cross( normal, orgDpdx );
  float orgDet = dot( orgDpdx, orgR1 );
  if ( abs( orgDet ) > 1e-8 ) {
    vec3 orgGrad = ( orgDhdx * orgR1 + orgDhdy * orgR2 ) / orgDet;
    float orgGradLen = length( orgGrad );
    if ( orgGradLen > 1e-6 ) {
      vec3 orgPerturb = orgGrad * min( 1.0, 2.0 / orgGradLen );
      normal = normalize( normal - orgPerturb * ( ${weight} ) );
    }
  }
}
#include <clearcoat_normal_fragment_begin>`;
}

const PETAL_MICRO_NORMAL_FRAGMENT = buildMicroNormalFragment(false);
const DEDICATED_FOLIAGE_MICRO_NORMAL_FRAGMENT = buildMicroNormalFragment(false);
const SHARED_FOLIAGE_MICRO_NORMAL_FRAGMENT = buildMicroNormalFragment(true);

const PETAL_TRANSLUCENCY_FRAGMENT = /* glsl */ `{
  vec3 orgN = normalize( normal );
  vec3 orgV = normalize( vViewPosition );
  float orgNdotV = clamp( abs( dot( orgN, orgV ) ), 0.0, 1.0 );
  float orgFresnel = pow( 1.0 - orgNdotV, 2.4 );
  vec3 orgTransTint = mix( vec3( 1.0, 0.42, 0.08 ), vec3( 1.0, 0.78, 0.22 ), orgPetalMottle );
  float orgRimLuma = dot( max( outgoingLight, vec3( 0.0 ) ), vec3( 0.2126, 0.7152, 0.0722 ) );
  float orgRimShadowMask = 1.0 - smoothstep( ${ARCH_LUMA_START}, ${ARCH_LUMA_END}, orgRimLuma );
  vec3 orgRimRadiance = min( orgTransTint * ( orgFresnel * 0.28 * orgRimShadowMask ), vec3( ${ARCH_MAX_RADIANCE} ) );
  outgoingLight += orgRimRadiance;
}
#include <opaque_fragment>`;

function buildDedicatedFoliageColorFragment(worldPosVar) {
  return /* glsl */ `#include <color_fragment>
float orgLeafMottle = 0.5;
float orgMicroFade = 0.0;
float orgMicroHeight = 0.0;
if ( uOrganicDetailStrength > 0.001 ) {
  float orgCamDist = length( vViewPosition );
  float orgMacroFade = 1.0 - smoothstep( uOrganicMacroFade.x, uOrganicMacroFade.y, orgCamDist );
  if ( orgMacroFade > 0.001 ) {
    float orgLeafMacro = orgValueNoise3( ${worldPosVar} * 0.95 );
    float orgLeafRaw = orgLeafMacro;
    orgMicroFade = 1.0 - smoothstep( uOrganicMicroFade.x, uOrganicMicroFade.y, orgCamDist );
    if ( orgMicroFade > 0.001 ) {
      float orgLeafMicro = orgValueNoise3( ${worldPosVar} * 3.6 + vec3( 11.7, 5.3, 19.1 ) );
      orgLeafRaw = mix( orgLeafMacro, orgLeafMacro * 0.55 + orgLeafMicro * 0.45, orgMicroFade );
      orgMicroHeight = orgLeafMicro * 0.7 + orgLeafMacro * 0.3;
    }
    orgLeafMottle = mix( 0.5, orgLeafRaw, orgMacroFade * uOrganicDetailStrength );
    vec3 orgLeafTint = mix( vec3( 0.76, 0.84, 0.80 ), vec3( 1.12, 1.24, 1.06 ), orgLeafMottle );
    diffuseColor.rgb *= orgLeafTint;
  }
}`;
}

function buildSharedFoliageColorFragment(worldPosVar) {
  return /* glsl */ `#include <color_fragment>
float orgFoliageMask = clamp( vOrganicFoliageMask, 0.0, 1.0 );
float orgLeafMottle = 0.5;
float orgMicroFade = 0.0;
float orgMicroHeight = 0.0;
if ( orgFoliageMask > 0.001 && uOrganicDetailStrength > 0.001 ) {
  float orgCamDist = length( vViewPosition );
  float orgMacroFade = 1.0 - smoothstep( uOrganicMacroFade.x, uOrganicMacroFade.y, orgCamDist );
  if ( orgMacroFade > 0.001 ) {
    float orgLeafMacro = orgValueNoise3( ${worldPosVar} * 0.95 );
    float orgLeafRaw = orgLeafMacro;
    orgMicroFade = 1.0 - smoothstep( uOrganicMicroFade.x, uOrganicMicroFade.y, orgCamDist );
    if ( orgMicroFade > 0.001 ) {
      float orgLeafMicro = orgValueNoise3( ${worldPosVar} * 3.6 + vec3( 11.7, 5.3, 19.1 ) );
      orgLeafRaw = mix( orgLeafMacro, orgLeafMacro * 0.55 + orgLeafMicro * 0.45, orgMicroFade );
      orgMicroHeight = orgLeafMicro * 0.7 + orgLeafMacro * 0.3;
    }
    orgLeafMottle = mix( 0.5, orgLeafRaw, orgMacroFade * uOrganicDetailStrength );
    vec3 orgLeafTint = mix( vec3( 0.76, 0.84, 0.80 ), vec3( 1.12, 1.24, 1.06 ), orgLeafMottle );
    diffuseColor.rgb *= mix( vec3( 1.0 ), orgLeafTint, orgFoliageMask );
  }
}`;
}

const DEDICATED_FOLIAGE_ROUGHNESS_FRAGMENT = /* glsl */ `#include <roughnessmap_fragment>
if ( uOrganicDetailStrength > 0.001 ) {
  roughnessFactor = clamp( roughnessFactor + ( 0.5 - orgLeafMottle ) * 0.22, 0.35, 0.96 );
}`;

const SHARED_FOLIAGE_ROUGHNESS_FRAGMENT = /* glsl */ `#include <roughnessmap_fragment>
if ( orgFoliageMask > 0.001 && uOrganicDetailStrength > 0.001 ) {
  roughnessFactor = clamp( roughnessFactor + ( 0.5 - orgLeafMottle ) * 0.22 * orgFoliageMask, 0.35, 0.96 );
}`;

const DEDICATED_FOLIAGE_RIM_FRAGMENT = /* glsl */ `{
  vec3 orgN = normalize( normal );
  vec3 orgV = normalize( vViewPosition );
  float orgNdotV = clamp( dot( orgN, orgV ), 0.0, 1.0 );
  float orgFresnel = pow( 1.0 - orgNdotV, 2.8 );
  vec3 orgLeafRim = mix( vec3( 0.14, 0.52, 0.36 ), vec3( 0.34, 0.78, 0.46 ), orgLeafMottle );
  float orgRimLuma = dot( max( outgoingLight, vec3( 0.0 ) ), vec3( 0.2126, 0.7152, 0.0722 ) );
  float orgRimShadowMask = 1.0 - smoothstep( ${ARCH_LUMA_START}, ${ARCH_LUMA_END}, orgRimLuma );
  vec3 orgRimRadiance = min( orgLeafRim * ( orgFresnel * 0.22 * orgRimShadowMask ), vec3( ${ARCH_MAX_RADIANCE} ) );
  outgoingLight += orgRimRadiance;
}
#include <opaque_fragment>`;

const SHARED_FOLIAGE_RIM_FRAGMENT = /* glsl */ `{
  vec3 orgN = normalize( normal );
  vec3 orgV = normalize( vViewPosition );
  float orgNdotV = clamp( dot( orgN, orgV ), 0.0, 1.0 );
  float orgRimLuma = dot( max( outgoingLight, vec3( 0.0 ) ), vec3( 0.2126, 0.7152, 0.0722 ) );
  float orgRimShadowMask = 1.0 - smoothstep( ${ARCH_LUMA_START}, ${ARCH_LUMA_END}, orgRimLuma );
  float orgArchTerm = pow( 1.0 - orgNdotV, ${ARCH_POWER} );
  float orgArchMix = clamp( orgN.x * 0.40 + orgN.y * 0.25 + 0.50, 0.0, 1.0 );
  vec3 orgArchTint = mix( vec3( ${ARCH_OR_R}, ${ARCH_OR_G}, ${ARCH_OR_B} ), vec3( ${ARCH_CY_R}, ${ARCH_CY_G}, ${ARCH_CY_B} ), orgArchMix );
  vec3 orgArchRim = orgArchTint * ( orgArchTerm * ${ARCH_STRENGTH} );
  vec3 orgLeafRim = mix( vec3( 0.14, 0.52, 0.36 ), vec3( 0.34, 0.78, 0.46 ), orgLeafMottle ) * ( pow( 1.0 - orgNdotV, 2.8 ) * 0.22 );
  vec3 orgBlendedRim = mix( orgArchRim, orgLeafRim, orgFoliageMask );
  vec3 orgRimRadiance = min( orgBlendedRim * orgRimShadowMask, vec3( ${ARCH_MAX_RADIANCE} ) );
  outgoingLight += orgRimRadiance;
}
#include <opaque_fragment>`;

function safeReplace(source, anchor, replacement) {
  if (typeof source !== 'string' || !source.includes(anchor)) {
    return source;
  }
  return source.replace(anchor, replacement);
}

function stripPriorArchRim(fragmentShader) {
  if (typeof fragmentShader !== 'string') return fragmentShader;
  if (fragmentShader.includes(`${ARCH_RIM_SNIPPET}\n`)) {
    return fragmentShader.replace(`${ARCH_RIM_SNIPPET}\n`, '');
  }
  if (fragmentShader.includes(ARCH_RIM_SNIPPET)) {
    return fragmentShader.replace(ARCH_RIM_SNIPPET, '');
  }
  return fragmentShader;
}

function patchOrganicMaterial(material, mode, uniforms) {
  if (material.userData?.organicFoliageShaderApplied) {
    return false;
  }

  const dedicatedLeaf = mode === 'foliage' && isDedicatedFoliageMaterial(material);
  const sharedFoliage = mode === 'foliage' && !dedicatedLeaf;
  const cacheKey =
    mode === 'petal'
      ? ORGANIC_PETAL_CACHE_KEY
      : dedicatedLeaf
        ? `${ORGANIC_FOLIAGE_CACHE_KEY}:leaf`
        : `${ORGANIC_FOLIAGE_CACHE_KEY}:shared`;
  const prevBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;

  material.customProgramCacheKey = () => {
    const base =
      prevCacheKey && prevCacheKey !== THREE.Material.prototype.customProgramCacheKey
        ? prevCacheKey.call(material)
        : '';
    return base ? `${base}|${cacheKey}` : cacheKey;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (prevBeforeCompile && prevBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevBeforeCompile.call(material, shader, renderer);
    }
    if (!shader) return;

    if (shader.uniforms) {
      shader.uniforms.uOrganicTime = uniforms.uOrganicTime;
      shader.uniforms.uOrganicSway = uniforms.uOrganicSway;
      shader.uniforms.uOrganicDetailStrength =
        SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicDetailStrength;
      shader.uniforms.uOrganicNormalStrength =
        SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicNormalStrength;
      shader.uniforms.uOrganicMicroFade = SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicMicroFade;
      shader.uniforms.uOrganicMacroFade = SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicMacroFade;
    }

    if (mode === 'petal') {
      if (typeof shader.vertexShader === 'string') {
        shader.vertexShader = safeReplace(
          shader.vertexShader,
          '#include <common>',
          PETAL_VERTEX_PARS,
        );
        shader.vertexShader = safeReplace(
          shader.vertexShader,
          '#include <project_vertex>',
          PETAL_VERTEX_MAIN,
        );
      }
      if (typeof shader.fragmentShader === 'string') {
        shader.fragmentShader = stripPriorArchRim(shader.fragmentShader);
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <common>',
          buildFragmentPars('vOrganicWorldPos', true, false),
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <color_fragment>',
          buildPetalColorFragment('vOrganicWorldPos'),
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <roughnessmap_fragment>',
          PETAL_ROUGHNESS_FRAGMENT,
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <clearcoat_normal_fragment_begin>',
          PETAL_MICRO_NORMAL_FRAGMENT,
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <emissivemap_fragment>',
          PETAL_EMISSIVE_FRAGMENT,
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <opaque_fragment>',
          PETAL_TRANSLUCENCY_FRAGMENT,
        );
      }
    } else {
      const sharedWorldPos = detectSharedWorldPosVarying(
        shader.vertexShader,
        shader.fragmentShader,
      );
      const worldPosVar = sharedWorldPos ?? 'vOrganicWorldPos';
      const emitWorldPos = !sharedWorldPos;
      if ((emitWorldPos || sharedFoliage) && typeof shader.vertexShader === 'string') {
        shader.vertexShader = safeReplace(
          shader.vertexShader,
          '#include <common>',
          buildFoliageVertexPars(emitWorldPos, sharedFoliage),
        );
        shader.vertexShader = safeReplace(
          shader.vertexShader,
          '#include <project_vertex>',
          buildFoliageVertexMain(emitWorldPos, sharedFoliage),
        );
      }
      if (typeof shader.fragmentShader === 'string') {
        shader.fragmentShader = stripPriorArchRim(shader.fragmentShader);
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <common>',
          buildFragmentPars(worldPosVar, emitWorldPos, sharedFoliage),
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <color_fragment>',
          sharedFoliage
            ? buildSharedFoliageColorFragment(worldPosVar)
            : buildDedicatedFoliageColorFragment(worldPosVar),
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <roughnessmap_fragment>',
          sharedFoliage ? SHARED_FOLIAGE_ROUGHNESS_FRAGMENT : DEDICATED_FOLIAGE_ROUGHNESS_FRAGMENT,
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <clearcoat_normal_fragment_begin>',
          sharedFoliage
            ? SHARED_FOLIAGE_MICRO_NORMAL_FRAGMENT
            : DEDICATED_FOLIAGE_MICRO_NORMAL_FRAGMENT,
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <opaque_fragment>',
          sharedFoliage ? SHARED_FOLIAGE_RIM_FRAGMENT : DEDICATED_FOLIAGE_RIM_FRAGMENT,
        );
      }
    }
  };

  material.userData = {
    ...material.userData,
    organicFoliageShaderApplied: true,
    organicFoliageMode: mode,
    organicFoliageVariant: mode === 'petal' ? 'petal' : dedicatedLeaf ? 'leaf' : 'shared',
    organicFoliageCacheKey: cacheKey,
  };
  return true;
}

/**
 * Attaches procedural organic shaders (world-space mottling, derivative
 * micro-normals, coordinated Fresnel backlit translucency / rim lift, and
 * reduced-motion-aware petal breeze sway) to eligible marigold petal and
 * cypress foliage MeshStandardMaterial instances.
 * Intended to run AFTER `optimizeInstancingAsync` and BEFORE `renderer.compile`.
 */
export function applyOrganicFoliageShaders(root, existingUniforms = null) {
  const uniforms = existingUniforms ?? {
    uOrganicTime: { value: 0 },
    uOrganicSway: { value: 1 },
  };
  const visited = new Set();
  let petalCount = 0;
  let foliageCount = 0;

  const sharedUniformFields = {
    uOrganicDetailStrength: SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicDetailStrength,
    uOrganicNormalStrength: SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicNormalStrength,
    uOrganicMicroFade: SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicMicroFade,
    uOrganicMacroFade: SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicMacroFade,
  };

  if (!root || typeof root.traverse !== 'function') {
    return {
      uOrganicTime: uniforms.uOrganicTime,
      uOrganicSway: uniforms.uOrganicSway,
      ...sharedUniformFields,
      petalCount: 0,
      foliageCount: 0,
      patchedCount: 0,
    };
  }

  const visitMaterial = (material) => {
    if (!material || visited.has(material)) return;
    visited.add(material);
    const mode = classifyOrganicMaterial(material);
    if (!mode) return;
    const patched = patchOrganicMaterial(material, mode, uniforms);
    if (patched) {
      if (mode === 'petal') petalCount++;
      else foliageCount++;
    }
  };

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if (Array.isArray(obj.material)) {
      for (let i = 0; i < obj.material.length; i++) {
        visitMaterial(obj.material[i]);
      }
    } else {
      visitMaterial(obj.material);
    }
  });

  return {
    uOrganicTime: uniforms.uOrganicTime,
    uOrganicSway: uniforms.uOrganicSway,
    ...sharedUniformFields,
    petalCount,
    foliageCount,
    patchedCount: petalCount + foliageCount,
  };
}
