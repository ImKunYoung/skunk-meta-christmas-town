import * as THREE from 'three';

const K = [
  'uFogHeightBase',
  'uFogHeightFalloff',
  'uFogDensity',
  'uFogNearColor',
  'uFogHorizonColor',
];

// Horizon color blends firmament() horizon (#5a2d8c) with its #d4378e orchid-magenta glow band.
const P = {
  outdoor: [-1.5, 0.065, 0.0034, 0x251858, 0x7e3296, 0.0024],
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

export function updateAtmosphericFogUniforms(u, mood, step, fog) {
  const p = P[mood] || P.outdoor;
  const t = THREE.MathUtils.clamp(step || 0, 0, 1);
  for (let i = 0; i < 5; i++) {
    const v = u[K[i]];
    if (i < 3) v.value += (p[i] - v.value) * t;
    else v.value.lerp(C.setHex(p[i]), t);
  }
  if (fog) {
    fog.color.lerp(C.setHex(p[3]), t);
    fog.density += (p[5] - fog.density) * t;
  }
  return u;
}
