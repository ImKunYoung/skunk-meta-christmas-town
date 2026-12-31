import * as THREE from 'three';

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

// Horizon color blends firmament() horizon (#5a2d8c) with its #d4378e orchid-magenta glow band.
const P = {
  outdoor: [-1.5, 0.065, 0.0024, 0x251858, 0x7e3296, 0.0024],
  cave: [0, 0, 0.011, 0x123d5c, 0x123d5c, 0.011],
  tunnel: [0, 0, 0.0085, 0x3b194d, 0x3b194d, 0.0085],
  gothic_hall: [0, 0, 0.0068, 0x3a2114, 0x4f2c16, 0.0068],
};
const C = new THREE.Color();

export function createAtmosphericFogUniforms(mood) {
  const p = P[mood] || P.outdoor;
  const u = {};
  for (let i = 0; i < 5; i++) u[K[i]] = { value: i < 3 ? p[i] : new THREE.Color(p[i]) };
  return u;
}

export const SHARED_ATMOSPHERIC_FOG_UNIFORMS = createAtmosphericFogUniforms();

export function updateAtmosphericFogUniforms(u, mood, step, fog, densityOverride) {
  const p = P[mood] || P.outdoor;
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
