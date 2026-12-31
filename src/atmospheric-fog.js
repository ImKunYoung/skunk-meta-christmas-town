import * as THREE from 'three';
import { getZoneAtmospherePreset } from './atmosphere-presets.js';

export const ADDITIVE_FOG_FRAGMENT_GLSL = /* glsl */ `
#ifdef USE_FOG
#ifdef FOG_EXP2
float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
#else
float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
#endif
col *= (1.0 - fogFactor);
#endif
`;

const K = [
  'uFogHeightBase',
  'uFogHeightFalloff',
  'uFogDensity',
  'uFogNearColor',
  'uFogHorizonColor',
];

const C = new THREE.Color();

function fogTupleFor(mood) {
  const f = getZoneAtmospherePreset(mood).fog;
  return [f.heightBase, f.heightFalloff, f.density, f.nearColor, f.horizonColor, f.sceneDensity];
}

export function createAtmosphericFogUniforms(mood) {
  const p = fogTupleFor(mood);
  const u = {};
  for (let i = 0; i < 5; i++) u[K[i]] = { value: i < 3 ? p[i] : new THREE.Color(p[i]) };
  return u;
}

export const SHARED_ATMOSPHERIC_FOG_UNIFORMS = createAtmosphericFogUniforms();

export function updateAtmosphericFogUniforms(u, mood, step, fog, densityOverride) {
  const p = fogTupleFor(mood);
  const t = THREE.MathUtils.clamp(step || 0, 0, 1);
  const hasOverride = typeof densityOverride === 'number' && Number.isFinite(densityOverride);
  for (let i = 0; i < 5; i++) {
    const v = u[K[i]];
    const target = i === 2 && hasOverride ? densityOverride : p[i];
    if (i < 3) v.value += (target - v.value) * t;
    else v.value.lerp(C.setHex(target), t);
  }
  if (fog) {
    fog.color.lerp(C.setHex(p[3]), t);
    const fogTargetDensity = hasOverride ? densityOverride : p[5];
    fog.density += (fogTargetDensity - fog.density) * t;
  }
  return u;
}
