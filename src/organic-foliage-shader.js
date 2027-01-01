import * as THREE from 'three';

export const ORGANIC_PETAL_CACHE_KEY = 'organic-petal-v1';
export const ORGANIC_FOLIAGE_CACHE_KEY = 'organic-foliage-v1';

const PETAL_MATERIAL_PATTERNS = [
  /^(?:Coco \| )?VCol_Emissive_Double_r(?:58|80)_m(?:0|100)$/,
  /^Merged_Emissive_Double_r(?:58|80)$/,
  /^Coco \| petal[0-5]$/,
];

const FOLIAGE_MATERIAL_PATTERNS = [
  /^(?:Coco \| )?VCol_PBR_Front_r80_m(?:0|100)$/,
  /^Merged_PBR_Front_r(?:58|80)$/,
  /^(?:Coco \| )?VCol_PBR_Front_plaster_r84_m0$/,
  /^Coco \| leaf$/,
];

const SHARED_WORLD_POS_VARYINGS = ['vCocoWorldPos', 'vTriWorldPos'];

function detectSharedWorldPosVarying(vertexShader, fragmentShader) {
  if (typeof vertexShader !== 'string' || typeof fragmentShader !== 'string') {
    return null;
  }
  for (const name of SHARED_WORLD_POS_VARYINGS) {
    const decl = `varying vec3 ${name};`;
    if (vertexShader.includes(decl) && fragmentShader.includes(decl)) {
      return name;
    }
  }
  return null;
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

const FOLIAGE_VERTEX_PARS = /* glsl */ `#include <common>
varying vec3 vOrganicWorldPos;`;

const FOLIAGE_VERTEX_MAIN = /* glsl */ `#include <project_vertex>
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
}`;

function buildFragmentPars(worldPosVar, emitVarying) {
  return /* glsl */ `#include <common>
${emitVarying ? `varying vec3 ${worldPosVar};\n` : ''}${ORGANIC_NOISE_GLSL}`;
}

function buildPetalColorFragment(worldPosVar) {
  return /* glsl */ `#include <color_fragment>
float orgPetalMacro = orgValueNoise3( ${worldPosVar} * 1.35 );
float orgPetalMicro = orgValueNoise3( ${worldPosVar} * 5.8 + vec3( 17.3, 9.1, 13.7 ) );
float orgPetalMottle = orgPetalMacro * 0.65 + orgPetalMicro * 0.35;
vec3 orgPetalTint = mix( vec3( 0.86, 0.78, 0.72 ), vec3( 1.14, 1.04, 0.88 ), orgPetalMottle );
diffuseColor.rgb *= orgPetalTint;`;
}

const PETAL_ROUGHNESS_FRAGMENT = /* glsl */ `#include <roughnessmap_fragment>
roughnessFactor = clamp( roughnessFactor + ( 0.5 - orgPetalMottle ) * 0.18, 0.32, 0.92 );`;

const PETAL_EMISSIVE_FRAGMENT = /* glsl */ `#include <emissivemap_fragment>
totalEmissiveRadiance *= mix( 0.90, 1.12, orgPetalMottle );`;

const PETAL_TRANSLUCENCY_FRAGMENT = /* glsl */ `{
  vec3 orgN = normalize( normal );
  vec3 orgV = normalize( vViewPosition );
  float orgNdotV = clamp( abs( dot( orgN, orgV ) ), 0.0, 1.0 );
  float orgFresnel = pow( 1.0 - orgNdotV, 2.4 );
  vec3 orgTransTint = mix( vec3( 1.0, 0.42, 0.08 ), vec3( 1.0, 0.78, 0.22 ), orgPetalMottle );
  outgoingLight += orgTransTint * ( orgFresnel * 0.28 );
}
#include <opaque_fragment>`;

function buildFoliageColorFragment(worldPosVar) {
  return /* glsl */ `#include <color_fragment>
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  vec3 orgFoliageSrc = vColor.rgb;
#else
  vec3 orgFoliageSrc = diffuseColor.rgb;
#endif
float orgGreenOverRed = smoothstep( 0.04, 0.11, orgFoliageSrc.g - orgFoliageSrc.r );
float orgGreenOverBlue = smoothstep( 0.02, 0.06, orgFoliageSrc.g - orgFoliageSrc.b );
float orgLowRed = 1.0 - smoothstep( 0.07, 0.11, orgFoliageSrc.r );
float orgFoliageMask = orgGreenOverRed * orgGreenOverBlue * orgLowRed;
float orgLeafMottle = 0.5;
if ( orgFoliageMask > 0.001 ) {
  float orgLeafMacro = orgValueNoise3( ${worldPosVar} * 0.95 );
  float orgLeafMicro = orgValueNoise3( ${worldPosVar} * 3.6 + vec3( 11.7, 5.3, 19.1 ) );
  orgLeafMottle = orgLeafMacro * 0.55 + orgLeafMicro * 0.45;
  vec3 orgLeafTint = mix( vec3( 0.76, 0.84, 0.80 ), vec3( 1.12, 1.24, 1.06 ), orgLeafMottle );
  diffuseColor.rgb *= mix( vec3( 1.0 ), orgLeafTint, orgFoliageMask );
}`;
}

const FOLIAGE_ROUGHNESS_FRAGMENT = /* glsl */ `#include <roughnessmap_fragment>
if ( orgFoliageMask > 0.001 ) {
  roughnessFactor = clamp( roughnessFactor + ( 0.5 - orgLeafMottle ) * 0.22 * orgFoliageMask, 0.35, 0.96 );
}`;

const FOLIAGE_RIM_FRAGMENT = /* glsl */ `if ( orgFoliageMask > 0.001 ) {
  vec3 orgN = normalize( normal );
  vec3 orgV = normalize( vViewPosition );
  float orgNdotV = clamp( dot( orgN, orgV ), 0.0, 1.0 );
  float orgFresnel = pow( 1.0 - orgNdotV, 2.8 );
  vec3 orgLeafRim = mix( vec3( 0.14, 0.52, 0.36 ), vec3( 0.34, 0.78, 0.46 ), orgLeafMottle );
  outgoingLight += orgLeafRim * ( orgFresnel * 0.22 * orgFoliageMask );
}
#include <opaque_fragment>`;

function safeReplace(source, anchor, replacement) {
  if (typeof source !== 'string' || !source.includes(anchor)) {
    return source;
  }
  return source.replace(anchor, replacement);
}

function patchOrganicMaterial(material, mode, uniforms) {
  if (material.userData?.organicFoliageShaderApplied) {
    return false;
  }

  const cacheKey = mode === 'petal' ? ORGANIC_PETAL_CACHE_KEY : ORGANIC_FOLIAGE_CACHE_KEY;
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
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <common>',
          buildFragmentPars('vOrganicWorldPos', true),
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
      if (!sharedWorldPos && typeof shader.vertexShader === 'string') {
        shader.vertexShader = safeReplace(
          shader.vertexShader,
          '#include <common>',
          FOLIAGE_VERTEX_PARS,
        );
        shader.vertexShader = safeReplace(
          shader.vertexShader,
          '#include <project_vertex>',
          FOLIAGE_VERTEX_MAIN,
        );
      }
      if (typeof shader.fragmentShader === 'string') {
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <common>',
          buildFragmentPars(worldPosVar, !sharedWorldPos),
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <color_fragment>',
          buildFoliageColorFragment(worldPosVar),
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <roughnessmap_fragment>',
          FOLIAGE_ROUGHNESS_FRAGMENT,
        );
        shader.fragmentShader = safeReplace(
          shader.fragmentShader,
          '#include <opaque_fragment>',
          FOLIAGE_RIM_FRAGMENT,
        );
      }
    }
  };

  material.userData = {
    ...material.userData,
    organicFoliageShaderApplied: true,
    organicFoliageMode: mode,
    organicFoliageCacheKey: cacheKey,
  };
  return true;
}

/**
 * Attaches procedural organic shaders (world-space mottling, Fresnel backlit
 * translucency / rim lift, and reduced-motion-aware petal breeze sway) to
 * eligible marigold petal and cypress foliage MeshStandardMaterial instances.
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

  if (!root || typeof root.traverse !== 'function') {
    return {
      uOrganicTime: uniforms.uOrganicTime,
      uOrganicSway: uniforms.uOrganicSway,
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
    petalCount,
    foliageCount,
    patchedCount: petalCount + foliageCount,
  };
}
