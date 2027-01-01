import * as THREE from 'three';
import { getCityTriplanarLuts, SHARED_CITY_TRIPLANAR_UNIFORMS } from './city-triplanar.js';

export const CONTACT_AO_EDGE_WEAR_CACHE_KEY = 'coco-contact-ao-wear-v1';

// 24 canonical city terrace elevations (in meters) derived from shared/district.json
// spanning the lower canals (-3.6 m), main plazas (1.8 m, 2.7 m, 7.2 m, 12.6 m, 18.0 m),
// intermediate landings, and upper Gothic / summit terraces (up to 29.8 m).
export const CITY_TERRACE_ELEVATIONS = Object.freeze([
  -3.6, -0.9, 0.0, 0.9, 1.8, 2.7, 4.5, 5.4, 7.2, 8.1, 9.0, 9.9, 10.8, 12.6, 15.3, 15.9, 18.0, 18.9,
  19.2, 20.25, 23.4, 23.7, 25.16, 29.8,
]);

const TERRACE_VEC4_COUNT = 6;
const TERRACE_SENTINEL = -1e4;

function packTerraceElevations(elevations) {
  const packed = [];
  const list = Array.isArray(elevations) ? elevations : CITY_TERRACE_ELEVATIONS;
  for (let i = 0; i < TERRACE_VEC4_COUNT; i++) {
    const base = i * 4;
    const x = Number.isFinite(list[base]) ? list[base] : TERRACE_SENTINEL;
    const y = Number.isFinite(list[base + 1]) ? list[base + 1] : TERRACE_SENTINEL;
    const z = Number.isFinite(list[base + 2]) ? list[base + 2] : TERRACE_SENTINEL;
    const w = Number.isFinite(list[base + 3]) ? list[base + 3] : TERRACE_SENTINEL;
    packed.push(new THREE.Vector4(x, y, z, w));
  }
  return packed;
}

export const SHARED_CONTACT_AO_TERRACE_UNIFORM = Object.freeze({
  value: packTerraceElevations(CITY_TERRACE_ELEVATIONS),
});

export function syncCityTerraceElevations(elevations = CITY_TERRACE_ELEVATIONS) {
  const list = Array.isArray(elevations) ? elevations : CITY_TERRACE_ELEVATIONS;
  const target = SHARED_CONTACT_AO_TERRACE_UNIFORM.value;
  for (let i = 0; i < TERRACE_VEC4_COUNT; i++) {
    const base = i * 4;
    target[i].set(
      Number.isFinite(list[base]) ? list[base] : TERRACE_SENTINEL,
      Number.isFinite(list[base + 1]) ? list[base + 1] : TERRACE_SENTINEL,
      Number.isFinite(list[base + 2]) ? list[base + 2] : TERRACE_SENTINEL,
      Number.isFinite(list[base + 3]) ? list[base + 3] : TERRACE_SENTINEL,
    );
  }
  return target;
}

export function isEligibleContactAoMaterial(material, { allowAccentEmissive = false } = {}) {
  if (
    !material?.isMeshStandardMaterial ||
    material.transparent ||
    material.opacity !== 1 ||
    material.alphaTest > 0
  ) {
    return false;
  }
  const ud = material.userData;
  if (
    ud?.emissiveVColor ||
    ud?.emissiveVColorShaderApplied ||
    ud?.altitudeFogEmissive ||
    ud?.gothicBatchedEmissiveApplied ||
    ud?.wizardingBatchedEmissiveApplied
  ) {
    return false;
  }
  if (
    !allowAccentEmissive &&
    material.emissiveIntensity > 0 &&
    material.emissive &&
    (material.emissive.r > 0 || material.emissive.g > 0 || material.emissive.b > 0)
  ) {
    return false;
  }
  return true;
}

const SHARED_WORLD_POS_VARYINGS = ['vCocoWorldPos', 'vTriWorldPos', 'vContactWorldPos'];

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

function hasSharedTriWorldNormal(vertexShader, fragmentShader) {
  if (typeof vertexShader !== 'string' || typeof fragmentShader !== 'string') {
    return false;
  }
  const decl = 'varying vec3 vTriWorldNormal;';
  return vertexShader.includes(decl) && fragmentShader.includes(decl);
}

const CONTACT_WORLD_POS_VERTEX_MAIN = /* glsl */ `#include <project_vertex>
vec4 cocoCawWorldPos4 = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  cocoCawWorldPos4 = batchingMatrix * cocoCawWorldPos4;
#endif
#ifdef USE_INSTANCING
  cocoCawWorldPos4 = instanceMatrix * cocoCawWorldPos4;
#endif
cocoCawWorldPos4 = modelMatrix * cocoCawWorldPos4;
vContactWorldPos = cocoCawWorldPos4.xyz;`;

const CONTACT_LOCAL_Y_VERTEX_MAIN = /* glsl */ `#include <project_vertex>
vContactLocalY = position.y;`;

function buildFragmentPars({
  needWorldPosVarying,
  useObjectBase,
  needTriNoiseLut,
  needMicroFade,
  needMacroFade,
}) {
  const lines = ['#include <common>'];
  if (needTriNoiseLut) {
    lines.push('uniform sampler2D uTriNoiseLut;');
  }
  if (needMicroFade) {
    lines.push('uniform vec2 uTriMicroFade;');
  }
  if (needMacroFade) {
    lines.push('uniform vec2 uTriMacroFade;');
  }
  lines.push('uniform float uContactAoStrength;');
  lines.push('uniform float uEdgeWearStrength;');
  lines.push(`uniform vec4 uContactTerraceYs[${TERRACE_VEC4_COUNT}];`);
  if (needWorldPosVarying) {
    lines.push('varying vec3 vContactWorldPos;');
  }
  if (useObjectBase) {
    lines.push('varying float vContactLocalY;');
  }
  lines.push(/* glsl */ `vec4 sampleContactNoiseTriplanar( sampler2D lut, vec3 wPos, vec3 blend, float scale ) {
  vec4 acc = vec4( 0.0 );
  if ( blend.x > 0.01 ) acc += texture2D( lut, wPos.zy * scale ) * blend.x;
  if ( blend.y > 0.01 ) acc += texture2D( lut, wPos.xz * scale ) * blend.y;
  if ( blend.z > 0.01 ) acc += texture2D( lut, wPos.xy * scale ) * blend.z;
  return acc;
}
float computeContactTerraceProximity( float worldY ) {
  float minDy = 1e4;
  for ( int i = 0; i < ${TERRACE_VEC4_COUNT}; i++ ) {
    vec4 dy = vec4( worldY ) - uContactTerraceYs[i];
    if ( dy.x >= -0.14 && dy.x < minDy ) minDy = dy.x;
    if ( dy.y >= -0.14 && dy.y < minDy ) minDy = dy.y;
    if ( dy.z >= -0.14 && dy.z < minDy ) minDy = dy.z;
    if ( dy.w >= -0.14 && dy.w < minDy ) minDy = dy.w;
  }
  return ( 1.0 - smoothstep( -0.08, 0.92, minDy ) ) * step( -0.14, minDy );
}`);
  return lines.join('\n');
}

function buildEdgeWearFragment(worldPosExpr, hasTriWorldNormal) {
  const smoothWorldNormalBlock = hasTriWorldNormal
    ? /* glsl */ `float cocoCawNLenSq = dot( vTriWorldNormal, vTriWorldNormal );
  vec3 cocoCawFallbackN = cross( dFdx( ${worldPosExpr} ), dFdy( ${worldPosExpr} ) );
  float cocoCawFallbackLenSq = dot( cocoCawFallbackN, cocoCawFallbackN );
  cocoCawWorldN = cocoCawNLenSq > 1e-8
    ? vTriWorldNormal * inversesqrt( cocoCawNLenSq )
    : ( cocoCawFallbackLenSq > 1e-12 ? cocoCawFallbackN * inversesqrt( cocoCawFallbackLenSq ) : vec3( 0.0, 1.0, 0.0 ) );`
    : /* glsl */ `float cocoCawVNLenSq = dot( vNormal, vNormal );
  vec3 cocoCawFallbackN = cross( dFdx( ${worldPosExpr} ), dFdy( ${worldPosExpr} ) );
  float cocoCawFallbackLenSq = dot( cocoCawFallbackN, cocoCawFallbackN );
  if ( cocoCawVNLenSq > 1e-8 ) {
    vec3 cocoCawVN = vNormal * inversesqrt( cocoCawVNLenSq );
    vec3 cocoCawWN = vec3(
      dot( viewMatrix[0].xyz, cocoCawVN ),
      dot( viewMatrix[1].xyz, cocoCawVN ),
      dot( viewMatrix[2].xyz, cocoCawVN )
    );
    float cocoCawWNLenSq = dot( cocoCawWN, cocoCawWN );
    cocoCawWorldN = cocoCawWNLenSq > 1e-8 ? cocoCawWN * inversesqrt( cocoCawWNLenSq ) : vec3( 0.0, 1.0, 0.0 );
  } else {
    cocoCawWorldN = cocoCawFallbackLenSq > 1e-12 ? cocoCawFallbackN * inversesqrt( cocoCawFallbackLenSq ) : vec3( 0.0, 1.0, 0.0 );
  }`;

  return /* glsl */ `vec3 cocoCawWorldN = vec3( 0.0, 1.0, 0.0 );
float cocoCawCamDist = length( vViewPosition );
float cocoCawMacroFade = 0.0;
if ( uContactAoStrength > 0.001 || uEdgeWearStrength > 0.001 ) {
  cocoCawMacroFade = 1.0 - smoothstep( uTriMacroFade.x, uTriMacroFade.y, cocoCawCamDist );
  #ifdef FLAT_SHADED
    vec3 cocoCawGeoN = cross( dFdx( ${worldPosExpr} ), dFdy( ${worldPosExpr} ) );
    float cocoCawGeoLenSq = dot( cocoCawGeoN, cocoCawGeoN );
    cocoCawWorldN = cocoCawGeoLenSq > 1e-12 ? cocoCawGeoN * inversesqrt( cocoCawGeoLenSq ) : vec3( 0.0, 1.0, 0.0 );
  #else
    ${smoothWorldNormalBlock}
  #endif
}
if ( uEdgeWearStrength > 0.001 ) {
  vec3 cocoCawDNx = dFdx( cocoCawWorldN );
  vec3 cocoCawDNy = dFdy( cocoCawWorldN );
  float cocoCawMicroFade = 1.0 - smoothstep( uTriMicroFade.x, uTriMicroFade.y, cocoCawCamDist );
  if ( cocoCawMicroFade > 0.001 ) {
    float cocoCawCurv = sqrt( dot( cocoCawDNx, cocoCawDNx ) + dot( cocoCawDNy, cocoCawDNy ) );
    float cocoCawEdge = smoothstep( 0.16, 0.90, clamp( cocoCawCurv, 0.0, 1.4 ) );
    if ( cocoCawEdge > 0.001 ) {
      vec3 cocoCawViewN = normalize( ( viewMatrix * vec4( cocoCawWorldN, 0.0 ) ).xyz );
      float cocoCawNdotV = abs( dot( cocoCawViewN, normalize( vViewPosition ) ) );
      float cocoCawGrazing = smoothstep( 0.14, 0.44, cocoCawNdotV );
      vec3 cocoCawBlend = pow( abs( cocoCawWorldN ), vec3( 4.0 ) );
      cocoCawBlend /= max( cocoCawBlend.x + cocoCawBlend.y + cocoCawBlend.z, 1e-5 );
      vec4 cocoCawNoise = sampleContactNoiseTriplanar( uTriNoiseLut, ${worldPosExpr}, cocoCawBlend, 0.62 );
      float cocoCawNoiseMask = smoothstep( 0.28, 0.78, cocoCawNoise.r * 0.55 + cocoCawNoise.g * 0.30 + cocoCawNoise.b * 0.15 );
      float cocoCawExpose = mix( 0.60, 1.15, clamp( cocoCawWorldN.y * 0.5 + 0.5, 0.0, 1.0 ) );
      float cocoCawWear = clamp( cocoCawEdge * cocoCawGrazing * cocoCawNoiseMask * cocoCawExpose * cocoCawMicroFade * uEdgeWearStrength, 0.0, 1.0 );
      diffuseColor.rgb = min( diffuseColor.rgb * ( 1.0 + cocoCawWear * 0.18 ) + vec3( cocoCawWear * 0.032 ), vec3( 1.0 ) );
      roughnessFactor = clamp( roughnessFactor - cocoCawWear * 0.14, 0.08, 0.98 );
    }
  }
}
#include <normal_fragment_begin>`;
}

function buildContactAoFragment(worldPosExpr, useObjectBase) {
  const groundExpr = useObjectBase
    ? /* glsl */ `float cocoCawTerraceProx = computeContactTerraceProximity( ${worldPosExpr}.y ) * cocoCawWallMask;
  float cocoCawLocalBase = ( 1.0 - smoothstep( -0.55, 0.10, vContactLocalY ) ) * cocoCawWallMask;
  float cocoCawGroundProx = max( cocoCawTerraceProx, cocoCawLocalBase * 0.88 );
  float cocoCawOccl = clamp( cocoCawGroundProx * 0.46 + cocoCawUnder * 0.34, 0.0, 0.60 );`
    : /* glsl */ `float cocoCawTerraceProx = computeContactTerraceProximity( ${worldPosExpr}.y ) * cocoCawWallMask;
  float cocoCawOccl = clamp( cocoCawTerraceProx * 0.44 + cocoCawUnder * 0.34, 0.0, 0.58 );`;

  return /* glsl */ `if ( uContactAoStrength > 0.001 && cocoCawMacroFade > 0.001 ) {
  float cocoCawWallMask = 1.0 - smoothstep( 0.45, 0.82, abs( cocoCawWorldN.y ) );
  float cocoCawUnder = smoothstep( 0.18, -0.85, cocoCawWorldN.y );
  ${groundExpr}
  float cocoCawAo = clamp( 1.0 - cocoCawOccl * uContactAoStrength * cocoCawMacroFade, 0.38, 1.0 );
  #if defined( STANDARD )
    reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( cocoCawAo, material.diffuseContribution );
    float cocoCawDotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    float cocoCawSpecAo = computeSpecularOcclusion( cocoCawDotNV, cocoCawAo, material.roughness );
    reflectedLight.indirectSpecular *= computeMultiBounceOcclusion( cocoCawSpecAo, material.specularColorBlended );
  #else
    reflectedLight.indirectDiffuse *= cocoCawAo;
  #endif
  reflectedLight.directDiffuse *= mix( 1.0, cocoCawAo, 0.52 );
}`;
}

const TOTAL_DIFFUSE_ANCHOR =
  'vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;';

/**
 * Composable runtime shader patch that injects multi-level macro contact AO
 * (terrace proximity + hemisphere underside + optional object-space base height)
 * and grazing-angle-safe procedural edge wear into an opaque MeshStandardMaterial
 * without overwriting existing onBeforeCompile or customProgramCacheKey hooks.
 */
export function applyContactAoEdgeWearShader(
  material,
  { mode = 'world-terrace', noiseLut = null, uniforms = null, allowAccentEmissive = false } = {},
) {
  if (
    !isEligibleContactAoMaterial(material, { allowAccentEmissive }) ||
    material.userData?.contactAoEdgeWearApplied
  ) {
    return material;
  }

  const useObjectBase = mode === 'object-base';
  const cacheToken = `${CONTACT_AO_EDGE_WEAR_CACHE_KEY}:${useObjectBase ? 'object-base' : 'world-terrace'}`;
  const resolvedUniforms = uniforms ?? SHARED_CITY_TRIPLANAR_UNIFORMS;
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
    if (!shader) return;

    if (shader.uniforms) {
      if (!shader.uniforms.uTriNoiseLut) {
        shader.uniforms.uTriNoiseLut = { value: noiseLut ?? getCityTriplanarLuts().noiseLut };
      }
      if (!shader.uniforms.uTriMicroFade) {
        shader.uniforms.uTriMicroFade = resolvedUniforms.uTriMicroFade;
      }
      if (!shader.uniforms.uTriMacroFade) {
        shader.uniforms.uTriMacroFade = resolvedUniforms.uTriMacroFade;
      }
      shader.uniforms.uContactAoStrength = resolvedUniforms.uContactAoStrength;
      shader.uniforms.uEdgeWearStrength = resolvedUniforms.uEdgeWearStrength;
      shader.uniforms.uContactTerraceYs = SHARED_CONTACT_AO_TERRACE_UNIFORM;
    }

    const sharedWorldPos = detectSharedWorldPosVarying(shader.vertexShader, shader.fragmentShader);
    const hasTriNormal = hasSharedTriWorldNormal(shader.vertexShader, shader.fragmentShader);
    const worldPosExpr = sharedWorldPos ?? 'vContactWorldPos';
    const needWorldPosVarying = !sharedWorldPos;

    if (typeof shader.vertexShader === 'string') {
      const vertexParsLines = ['#include <common>'];
      if (needWorldPosVarying) {
        vertexParsLines.push('varying vec3 vContactWorldPos;');
      }
      if (useObjectBase) {
        vertexParsLines.push('varying float vContactLocalY;');
      }
      if (vertexParsLines.length > 1) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <common>',
          vertexParsLines.join('\n'),
        );
      }
      if (needWorldPosVarying) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <project_vertex>',
          CONTACT_WORLD_POS_VERTEX_MAIN,
        );
      }
      if (useObjectBase) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <project_vertex>',
          CONTACT_LOCAL_Y_VERTEX_MAIN,
        );
      }
    }

    if (typeof shader.fragmentShader === 'string') {
      const fragPars = buildFragmentPars({
        needWorldPosVarying,
        useObjectBase,
        needTriNoiseLut: !shader.fragmentShader.includes('uniform sampler2D uTriNoiseLut;'),
        needMicroFade: !shader.fragmentShader.includes('uniform vec2 uTriMicroFade;'),
        needMacroFade: !shader.fragmentShader.includes('uniform vec2 uTriMacroFade;'),
      });
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', fragPars)
        .replace(
          '#include <normal_fragment_begin>',
          buildEdgeWearFragment(worldPosExpr, hasTriNormal),
        );

      const contactAoSnippet = buildContactAoFragment(worldPosExpr, useObjectBase);
      if (shader.fragmentShader.includes('#include <aomap_fragment>')) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>\n${contactAoSnippet}`,
        );
      } else if (shader.fragmentShader.includes(TOTAL_DIFFUSE_ANCHOR)) {
        shader.fragmentShader = shader.fragmentShader.replace(
          TOTAL_DIFFUSE_ANCHOR,
          `${contactAoSnippet}\n${TOTAL_DIFFUSE_ANCHOR}`,
        );
      }
    }
  };

  material.userData = {
    ...material.userData,
    contactAoEdgeWearApplied: true,
    contactAoEdgeWearMode: useObjectBase ? 'object-base' : 'world-terrace',
  };
  return material;
}
