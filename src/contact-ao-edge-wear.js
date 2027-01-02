import * as THREE from 'three';
import { SHARED_CITY_TRIPLANAR_UNIFORMS } from './city-triplanar.js';
import { detectSharedWorldPosVarying, SHARED_WORLD_POS_VARYINGS } from './shader-world-pos.js';

export const CONTACT_AO_EDGE_WEAR_CACHE_KEY = 'coco-contact-ao-wear-v1';
export const CONTACT_AO_BASE_BAND_METERS = 0.65;
export const CONTACT_AO_UP_ALIGN_MIN = 0.85;
export const CONTACT_AO_UP_ALIGN_MAX = 0.96;
export const CONTACT_AO_ELEVATED_MIN_ATTEN = 0.25;

function formatGlslFloat(value) {
  const str = String(value);
  return str.includes('.') || str.includes('e') || str.includes('E') ? str : `${str}.0`;
}

// 28 canonical city terrace elevations (in meters) derived from shared/district.json
// and src/gothic-castle-modules.js spanning the lower canals (-3.6 m), main plazas
// (1.8 m, 2.7 m, 7.2 m, 12.6 m, 18.0 m), intermediate landings, and upper Gothic /
// turret / belfry terraces (29.3 m, 29.8 m, 32.9 m, 35.4 m, 45.0 m).
export const CITY_TERRACE_ELEVATIONS = Object.freeze([
  -3.6, -0.9, 0.0, 0.9, 1.8, 2.7, 4.5, 5.4, 7.2, 8.1, 9.0, 9.9, 10.8, 12.6, 15.3, 15.9, 18.0, 18.9,
  19.2, 20.25, 23.4, 23.7, 25.16, 29.3, 29.8, 32.9, 35.4, 45.0,
]);

const TERRACE_VEC4_COUNT = 7;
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

function hasSharedTriWorldNormal(vertexShader, fragmentShader) {
  if (typeof vertexShader !== 'string' || typeof fragmentShader !== 'string') {
    return false;
  }
  const decl = 'varying vec3 vTriWorldNormal;';
  return vertexShader.includes(decl) && fragmentShader.includes(decl);
}

function buildVertexMain({
  needWorldPosVarying,
  useObjectBase,
  usePrimitiveEdges,
  baseLocalY = -0.5,
}) {
  const lines = ['#include <project_vertex>'];
  if (needWorldPosVarying) {
    lines.push(/* glsl */ `vec4 cocoCawWorldPos4 = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  cocoCawWorldPos4 = batchingMatrix * cocoCawWorldPos4;
#endif
#ifdef USE_INSTANCING
  cocoCawWorldPos4 = instanceMatrix * cocoCawWorldPos4;
#endif
cocoCawWorldPos4 = modelMatrix * cocoCawWorldPos4;
vContactWorldPos = cocoCawWorldPos4.xyz;`);
  }
  if (useObjectBase || usePrimitiveEdges) {
    lines.push(/* glsl */ `mat3 cocoCawBasis = mat3( modelMatrix );
#ifdef USE_INSTANCING
  cocoCawBasis = cocoCawBasis * mat3( instanceMatrix );
#endif
#ifdef USE_BATCHING
  cocoCawBasis = cocoCawBasis * mat3( batchingMatrix );
#endif
vec3 cocoCawScale = vec3(
  length( cocoCawBasis[0] ),
  length( cocoCawBasis[1] ),
  length( cocoCawBasis[2] )
);`);
  }
  if (useObjectBase) {
    const baseOffsetExpr =
      baseLocalY === -0.5 ? 'position.y + 0.5' : `position.y - ( ${formatGlslFloat(baseLocalY)} )`;
    lines.push(/* glsl */ `float cocoCawUpLen = max( cocoCawScale.y, 1e-5 );
vContactUpAlign = abs( cocoCawBasis[1].y ) / cocoCawUpLen;
vContactBaseHeight = ( ${baseOffsetExpr} ) * cocoCawScale.y;`);
  }
  if (usePrimitiveEdges) {
    lines.push('vContactLocalPos = position;');
    lines.push('vContactBoxScale = cocoCawScale;');
    lines.push('vContactLocalN = objectNormal;');
  }
  return lines.join('\n');
}

function buildFragmentPars({
  needWorldPosVarying,
  useObjectBase,
  usePrimitiveEdges,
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
    lines.push('varying float vContactBaseHeight;');
    lines.push('varying float vContactUpAlign;');
  }
  if (usePrimitiveEdges) {
    lines.push('varying vec3 vContactLocalPos;');
    lines.push('varying vec3 vContactBoxScale;');
    lines.push('varying vec3 vContactLocalN;');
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

function buildEdgeWearFragment(worldPosExpr, hasTriWorldNormal, usePrimitiveEdges) {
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

  const primitiveEdgeSnippet = usePrimitiveEdges
    ? /* glsl */ `float cocoCawLocalNLenSq = dot( vContactLocalN, vContactLocalN );
    vec3 cocoCawAbsLocalN = cocoCawLocalNLenSq > 1e-8
      ? abs( vContactLocalN * inversesqrt( cocoCawLocalNLenSq ) )
      : vec3( 0.0, 1.0, 0.0 );
    vec3 cocoCawAbsPos = abs( vContactLocalPos );
    float cocoCawMaxCoord = max( cocoCawAbsPos.x, max( cocoCawAbsPos.y, cocoCawAbsPos.z ) );
    float cocoCawMaxAxisN = max( cocoCawAbsLocalN.x, max( cocoCawAbsLocalN.y, cocoCawAbsLocalN.z ) );
    float cocoCawIsUnitBoxFace = step( cocoCawMaxCoord, 0.515 ) * smoothstep( 0.85, 0.98, cocoCawMaxAxisN );
    vec3 cocoCawEdgeDist = max( vec3( 0.5 ) - cocoCawAbsPos, vec3( 0.0 ) ) * vContactBoxScale + step( vec3( 0.75 ), cocoCawAbsLocalN ) * 1e4;
    float cocoCawMinEdgeDist = min( cocoCawEdgeDist.x, min( cocoCawEdgeDist.y, cocoCawEdgeDist.z ) );
    float cocoCawBoxEdge = ( 1.0 - smoothstep( 0.06, 0.15, cocoCawMinEdgeDist ) ) * cocoCawIsUnitBoxFace;
    cocoCawEdge = max( cocoCawEdge, cocoCawBoxEdge );`
    : '';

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
  float cocoCawMicroFade = 1.0 - smoothstep( uTriMicroFade.x, uTriMicroFade.y, cocoCawCamDist );
  if ( cocoCawMicroFade > 0.001 ) {
    vec3 cocoCawDNx = dFdx( cocoCawWorldN );
    vec3 cocoCawDNy = dFdy( cocoCawWorldN );
    float cocoCawCurv = sqrt( dot( cocoCawDNx, cocoCawDNx ) + dot( cocoCawDNy, cocoCawDNy ) );
    float cocoCawCurvEdge = smoothstep( 0.16, 0.90, clamp( cocoCawCurv, 0.0, 1.4 ) );
    vec3 cocoCawBlend = pow( abs( cocoCawWorldN ), vec3( 4.0 ) );
    cocoCawBlend /= max( cocoCawBlend.x + cocoCawBlend.y + cocoCawBlend.z, 1e-5 );
    vec4 cocoCawNoise = sampleContactNoiseTriplanar( uTriNoiseLut, ${worldPosExpr}, cocoCawBlend, 0.62 );
    float cocoCawNoiseVal = cocoCawNoise.r * 0.55 + cocoCawNoise.g * 0.30 + cocoCawNoise.b * 0.15;
    float cocoCawNoiseMask = smoothstep( 0.28, 0.78, cocoCawNoiseVal );
    float cocoCawUpRidge = smoothstep( 0.45, 0.92, cocoCawWorldN.y );
    float cocoCawRidgeEdge = max(
      cocoCawUpRidge * mix( 0.32, 0.68, cocoCawNoiseMask ),
      smoothstep( 0.62, 0.88, cocoCawNoiseVal ) * 0.28
    );
    float cocoCawEdge = max( cocoCawCurvEdge, cocoCawRidgeEdge );
    ${primitiveEdgeSnippet}
    if ( cocoCawEdge > 0.001 ) {
      vec3 cocoCawViewN = normalize( ( viewMatrix * vec4( cocoCawWorldN, 0.0 ) ).xyz );
      float cocoCawNdotV = abs( dot( cocoCawViewN, normalize( vViewPosition ) ) );
      float cocoCawGrazing = smoothstep( 0.14, 0.44, cocoCawNdotV );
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
  const baseBand = formatGlslFloat(CONTACT_AO_BASE_BAND_METERS);
  const upMin = formatGlslFloat(CONTACT_AO_UP_ALIGN_MIN);
  const upMax = formatGlslFloat(CONTACT_AO_UP_ALIGN_MAX);
  const elevMinAtten = formatGlslFloat(CONTACT_AO_ELEVATED_MIN_ATTEN);
  const groundExpr = useObjectBase
    ? /* glsl */ `float cocoCawTerraceProx = computeContactTerraceProximity( ${worldPosExpr}.y ) * cocoCawWallMask;
  float cocoCawBaseHeight = max( vContactBaseHeight, 0.0 );
  float cocoCawUpGate = smoothstep( ${upMin}, ${upMax}, vContactUpAlign );
  float cocoCawBaseWorldY = ${worldPosExpr}.y - cocoCawBaseHeight;
  float cocoCawBaseTerraceProx = computeContactTerraceProximity( cocoCawBaseWorldY );
  float cocoCawElevAtten = mix( ${elevMinAtten}, 1.0, cocoCawBaseTerraceProx );
  float cocoCawLocalBase = ( 1.0 - smoothstep( 0.0, ${baseBand}, cocoCawBaseHeight ) ) * cocoCawUpGate * cocoCawElevAtten * cocoCawWallMask;
  float cocoCawGroundProx = max( cocoCawTerraceProx, cocoCawLocalBase * 0.88 );
  float cocoCawOccl = clamp( cocoCawGroundProx * 0.24 + cocoCawUnder * 0.14, 0.0, 0.32 );`
    : /* glsl */ `float cocoCawTerraceProx = computeContactTerraceProximity( ${worldPosExpr}.y ) * cocoCawWallMask;
  float cocoCawOccl = clamp( cocoCawTerraceProx * 0.22 + cocoCawUnder * 0.14, 0.0, 0.32 );`;

  return /* glsl */ `if ( uContactAoStrength > 0.001 && cocoCawMacroFade > 0.001 ) {
  float cocoCawWallMask = 1.0 - smoothstep( 0.45, 0.82, abs( cocoCawWorldN.y ) );
  float cocoCawUnder = 1.0 - smoothstep( -0.85, 0.18, cocoCawWorldN.y );
  ${groundExpr}
  float cocoCawAo = clamp( 1.0 - cocoCawOccl * uContactAoStrength * cocoCawMacroFade, 0.65, 1.0 );
  float cocoCawLuma = dot( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) );
  float cocoCawShadowProtect = smoothstep( 0.005, 0.028, cocoCawLuma );
  float cocoCawEffectiveAo = mix( 1.0, cocoCawAo, cocoCawShadowProtect );
  #if defined( STANDARD )
    reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( cocoCawEffectiveAo, material.diffuseContribution );
    float cocoCawDotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    float cocoCawSpecAo = computeSpecularOcclusion( cocoCawDotNV, cocoCawEffectiveAo, material.roughness );
    reflectedLight.indirectSpecular *= computeMultiBounceOcclusion( cocoCawSpecAo, material.specularColorBlended );
  #else
    reflectedLight.indirectDiffuse *= cocoCawEffectiveAo;
  #endif
}`;
}

const TOTAL_DIFFUSE_ANCHOR =
  'vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;';

/**
 * Composable runtime shader patch that injects multi-level macro contact AO
 * (terrace proximity + hemisphere underside + optional world-scale object-base height)
 * and hybrid flat-face procedural edge wear into an opaque MeshStandardMaterial
 * without overwriting existing onBeforeCompile or customProgramCacheKey hooks.
 */
export function applyContactAoEdgeWearShader(
  material,
  {
    mode = 'world-terrace',
    primitiveEdges = false,
    baseLocalY = -0.5,
    noiseLut = null,
    uniforms = null,
    allowAccentEmissive = false,
  } = {},
) {
  if (
    !isEligibleContactAoMaterial(material, { allowAccentEmissive }) ||
    material.userData?.contactAoEdgeWearApplied
  ) {
    return material;
  }

  const useObjectBase = mode === 'object-base';
  const usePrimitiveEdges = Boolean(primitiveEdges);
  const resolvedBaseLocalY = Number.isFinite(baseLocalY) ? baseLocalY : -0.5;
  const modeToken = useObjectBase ? 'object-base' : 'world-terrace';
  const baseToken = useObjectBase && resolvedBaseLocalY !== -0.5 ? `:by${resolvedBaseLocalY}` : '';
  const cacheToken = `${CONTACT_AO_EDGE_WEAR_CACHE_KEY}:${modeToken}${baseToken}${usePrimitiveEdges ? ':prim' : ''}`;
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
        shader.uniforms.uTriNoiseLut = noiseLut
          ? { value: noiseLut }
          : (resolvedUniforms.uTriNoiseLut ?? SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNoiseLut);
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

    const sharedWorldPos = detectSharedWorldPosVarying(shader.vertexShader, shader.fragmentShader, [
      ...SHARED_WORLD_POS_VARYINGS,
      'vContactWorldPos',
    ]);
    const hasTriNormal = hasSharedTriWorldNormal(shader.vertexShader, shader.fragmentShader);
    const worldPosExpr = sharedWorldPos ?? 'vContactWorldPos';
    const needWorldPosVarying = !sharedWorldPos;

    if (typeof shader.vertexShader === 'string') {
      const vertexParsLines = ['#include <common>'];
      if (needWorldPosVarying) {
        vertexParsLines.push('varying vec3 vContactWorldPos;');
      }
      if (useObjectBase) {
        vertexParsLines.push('varying float vContactBaseHeight;');
        vertexParsLines.push('varying float vContactUpAlign;');
      }
      if (usePrimitiveEdges) {
        vertexParsLines.push('varying vec3 vContactLocalPos;');
        vertexParsLines.push('varying vec3 vContactBoxScale;');
        vertexParsLines.push('varying vec3 vContactLocalN;');
      }
      if (vertexParsLines.length > 1) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <common>',
          vertexParsLines.join('\n'),
        );
      }
      if (needWorldPosVarying || useObjectBase || usePrimitiveEdges) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <project_vertex>',
          buildVertexMain({
            needWorldPosVarying,
            useObjectBase,
            usePrimitiveEdges,
            baseLocalY: resolvedBaseLocalY,
          }),
        );
      }
    }

    if (typeof shader.fragmentShader === 'string') {
      const fragPars = buildFragmentPars({
        needWorldPosVarying,
        useObjectBase,
        usePrimitiveEdges,
        needTriNoiseLut: !shader.fragmentShader.includes('uniform sampler2D uTriNoiseLut;'),
        needMicroFade: !shader.fragmentShader.includes('uniform vec2 uTriMicroFade;'),
        needMacroFade: !shader.fragmentShader.includes('uniform vec2 uTriMacroFade;'),
      });
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', fragPars)
        .replace(
          '#include <normal_fragment_begin>',
          buildEdgeWearFragment(worldPosExpr, hasTriNormal, usePrimitiveEdges),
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
    contactAoEdgeWearMode: modeToken,
    contactAoPrimitiveEdges: usePrimitiveEdges,
  };
  return material;
}
