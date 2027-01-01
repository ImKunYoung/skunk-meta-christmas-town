import * as THREE from 'three';
import { SHARED_ATMOSPHERIC_FOG_UNIFORMS } from './atmospheric-fog.js';
import { registerDirectDitherMaterial } from './direct-dithering.js';

const ATMOSPHERIC_FOG_CACHE_KEY = 'coco-atmospheric-fog-v1';

const ATMOSPHERIC_FOG_PARS_VERTEX = /* glsl */ `
#include <fog_pars_vertex>
#ifdef USE_FOG
  varying float vFogWorldY;
#endif`;

const ATMOSPHERIC_FOG_VERTEX = /* glsl */ `
#include <fog_vertex>
#ifdef USE_FOG
  vec4 fogWorldPos = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    fogWorldPos = batchingMatrix * fogWorldPos;
  #endif
  #ifdef USE_INSTANCING
    fogWorldPos = instanceMatrix * fogWorldPos;
  #endif
  fogWorldPos = modelMatrix * fogWorldPos;
  vFogWorldY = fogWorldPos.y;
#endif`;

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

const ATMOSPHERIC_FOG_PARS_FRAGMENT_SHARED = /* glsl */ `
#include <fog_pars_fragment>
#ifdef USE_FOG
  uniform float uFogHeightBase;
  uniform float uFogHeightFalloff;
  uniform vec3 uFogNearColor;
  uniform vec3 uFogHorizonColor;
  uniform float uFogDensity;
#endif`;

const ATMOSPHERIC_FOG_PARS_FRAGMENT = /* glsl */ `
#include <fog_pars_fragment>
#ifdef USE_FOG
  uniform float uFogHeightBase;
  uniform float uFogHeightFalloff;
  uniform vec3 uFogNearColor;
  uniform vec3 uFogHorizonColor;
  uniform float uFogDensity;
  varying float vFogWorldY;
#endif`;

function buildAtmosphericFogFragment(worldYExpr) {
  return /* glsl */ `
#ifdef USE_FOG
  float fogWorldY = ${worldYExpr};
  float fogHeightAbove = max( 0.0, fogWorldY - uFogHeightBase );
  float fogHeightWeight = exp( -fogHeightAbove * uFogHeightFalloff );
  float fogEffectiveDensity = uFogDensity * mix( 0.78, 1.0, fogHeightWeight );
  float fogFactor = 1.0 - exp( -fogEffectiveDensity * fogEffectiveDensity * vFogDepth * vFogDepth );
  float fogHorizonBlend = smoothstep( 45.0, 340.0, vFogDepth ) * ( 1.0 - 0.55 * fogHeightWeight );
  vec3 atmosFogColor = mix( uFogNearColor, uFogHorizonColor, clamp( fogHorizonBlend, 0.0, 1.0 ) );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, atmosFogColor, fogFactor );
#endif`;
}

const ATMOSPHERIC_FOG_FRAGMENT = buildAtmosphericFogFragment('vFogWorldY');

export function applyAtmosphericFogShader(material, fogUniforms = SHARED_ATMOSPHERIC_FOG_UNIFORMS) {
  if (!material || material.fog === false) {
    return material;
  }
  registerDirectDitherMaterial(material);
  if (material.userData?.atmosphericFogApplied) {
    return material;
  }
  const prevBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => {
    const base =
      prevCacheKey && prevCacheKey !== THREE.Material.prototype.customProgramCacheKey
        ? prevCacheKey.call(material)
        : '';
    return base ? `${base}|${ATMOSPHERIC_FOG_CACHE_KEY}` : ATMOSPHERIC_FOG_CACHE_KEY;
  };
  material.onBeforeCompile = (shader, renderer) => {
    if (prevBeforeCompile && prevBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevBeforeCompile.call(material, shader, renderer);
    }
    if (shader.uniforms) {
      shader.uniforms.uFogHeightBase = fogUniforms.uFogHeightBase;
      shader.uniforms.uFogHeightFalloff = fogUniforms.uFogHeightFalloff;
      shader.uniforms.uFogNearColor = fogUniforms.uFogNearColor;
      shader.uniforms.uFogHorizonColor = fogUniforms.uFogHorizonColor;
      shader.uniforms.uFogDensity = fogUniforms.uFogDensity;
    }
    const sharedWorldPos = detectSharedWorldPosVarying(shader.vertexShader, shader.fragmentShader);
    if (!sharedWorldPos && typeof shader.vertexShader === 'string') {
      shader.vertexShader = shader.vertexShader
        .replace('#include <fog_pars_vertex>', ATMOSPHERIC_FOG_PARS_VERTEX)
        .replace('#include <fog_vertex>', ATMOSPHERIC_FOG_VERTEX);
    }
    if (typeof shader.fragmentShader === 'string') {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <fog_pars_fragment>',
          sharedWorldPos ? ATMOSPHERIC_FOG_PARS_FRAGMENT_SHARED : ATMOSPHERIC_FOG_PARS_FRAGMENT,
        )
        .replace(
          '#include <fog_fragment>',
          sharedWorldPos
            ? buildAtmosphericFogFragment(`${sharedWorldPos}.y`)
            : ATMOSPHERIC_FOG_FRAGMENT,
        );
    }
  };
  material.userData = { ...material.userData, atmosphericFogApplied: true };
  return material;
}
